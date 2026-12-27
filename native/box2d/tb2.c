/* TagBalls' thin C layer over Box2D v3 (docs/WASM-PHYSICS.md). Built to WebAssembly by native/box2d/build.sh.

   Everything crosses the JS boundary as ints and floats: bodies, shapes and joints are small integer handles into the
   tables below, never Box2D's id structs. State is read in bulk (tb_read_bodies writes every listed body into one
   float array), so a step costs one call to read back, not several per body.

   Pre-solve: Box2D calls tb_presolve for every touching contact that has pre-solve on. It hands the manifold to JS
   (tb_js_presolve, an import) through the scratch buffer, and JS answers with flags: enable, and per-contact friction,
   restitution and tangent speed overrides, which are written straight into the contact's solver data for this step.
   That keeps planck's per-contact setFriction / setRestitution / setEnabled semantics. */
#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <emscripten/emscripten.h>
#include "box2d/box2d.h"
#include "contact.h"
#include "body.h"
#include "physics_world.h"
#include "shape.h"
#include "solver_set.h"

#define EXPORT EMSCRIPTEN_KEEPALIVE

/* JS imports (module "env") */
extern int tb_js_presolve(int world, int shapeA, int shapeB);
extern int tb_js_precont(int world, int shapeA, int shapeB, float px, float py, float nx, float ny);
extern float tb_js_ray(int shape, float px, float py, float nx, float ny, float fraction);
extern int tb_js_query(int shape);

/* ---------- handle tables ---------- */
/* (live: the handles in use, for tb_counts) */
typedef struct { b2BodyId *a; int n, cap; int freeHead; int live; } BodyTab;
typedef struct { b2ShapeId *a; int n, cap; int freeHead; int live; } ShapeTab;
typedef struct { b2JointId *a; int n, cap; int freeHead; int live; } JointTab;
static BodyTab bodies = { 0, 0, 0, -1, 0 };
static ShapeTab shapes = { 0, 0, 0, -1, 0 };
static JointTab joints = { 0, 0, 0, -1, 0 };
/* (Box2D's B2_MAX_WORLDS, set by build.sh: worlds a test makes and never frees wait for the finalizer) */
#define MAX_WORLDS B2_MAX_WORLDS
static b2WorldId worlds[MAX_WORLDS];
static int worldUsed[MAX_WORLDS];
/* per body handle: planck's damping and gravity scale (world flag 2 applies them; Box2D's own are then 0), and its
   world */
static float *bLin, *bAng, *bGs;
/* (the rest rule, tb_body_set_rest_rule) */
static unsigned char *bRest;
/* (tb_read_bodies: each body's last rotation read, as bits, and its angle; bQok says it's set) */
static uint32_t *bQc, *bQs;
static float *bQa;
static unsigned char *bQok;
static int *bWorld;
static int bCap;

/* Free slots keep the next free index in their index1 field (negated), so a handle is reused only after its object is
   gone. */
#define TAB_ALLOC(T, tab, id)                                                                        \
  do {                                                                                               \
    int h_;                                                                                          \
    if (tab.freeHead >= 0) {                                                                         \
      h_ = tab.freeHead;                                                                             \
      tab.freeHead = -tab.a[h_].index1 - 1;                                                          \
    } else {                                                                                         \
      if (tab.n == tab.cap) {                                                                        \
        tab.cap = tab.cap ? tab.cap * 2 : 256;                                                       \
        tab.a = (T *)realloc(tab.a, sizeof(T) * tab.cap);                                           \
      }                                                                                              \
      h_ = tab.n++;                                                                                  \
    }                                                                                                \
    tab.a[h_] = id;                                                                                  \
    tab.live++;                                                                                      \
    out_ = h_;                                                                                       \
  } while (0)
#define TAB_FREE(tab, h)                                                                             \
  do {                                                                                               \
    tab.a[h].index1 = -(tab.freeHead + 1);                                                           \
    tab.freeHead = h;                                                                                \
    tab.live--;                                                                                      \
  } while (0)

/* Angles to and from Box2D's rotations with the C library's own trig: Box2D's b2MakeRot and b2Rot_GetAngle are fast
   approximations (about 1e-3 rad off), so an angle set and read back moved; planck keeps the angle itself. */
#include <math.h>
static b2Rot rotOf(float a) { return (b2Rot){ cosf(a), sinf(a) }; }
static float angleOf(b2Rot q) { return atan2f(q.s, q.c); }

static int shapeHandleOf(b2ShapeId s) { return (int)(intptr_t)b2Shape_GetUserData(s) - 1; }

/* Straight to Box2D's own arrays, as its getters do after checking the id (b2Body_GetTransform, GetLinearVelocity,
   GetAngularVelocity, b2Shape_GetBody, GetUserData): one world lookup instead of one per getter, and no checks (the
   handles are live: tb2 frees them with their objects). The same values to the bit; a body read was three calls into
   the API, each finding its world and body again (about a fifth of the wasm's time on a map with a hundred moving
   bodies). */
static inline b2Shape *tbShape(b2World *world, b2ShapeId s) { return world->shapes.data + (s.index1 - 1); }
static inline b2BodySim *tbSimOf(b2World *world, b2Body *body) { return world->solverSets.data[body->setIndex].bodySims.data + body->localIndex; }
/* the world position of a shape's body (b2Body_GetPosition(b2Shape_GetBody(s))) */
static inline b2Pos tbShapeBodyPos(b2World *world, b2ShapeId s) { return tbSimOf(world, world->bodies.data + tbShape(world, s)->bodyId)->transform.p; }
static inline int tbShapeHandle(b2World *world, b2ShapeId s) { return (int)(intptr_t)tbShape(world, s)->userData - 1; }

/* ---------- scratch: manifold to JS, overrides back ---------- */
/* [0] nx [1] ny [2] count [3] p0x [4] p0y [5] sep0 [6] p1x [7] p1y [8] sep1 [9] friction [10] restitution
   [11] tangent speed. JS reads 0..8 and writes 9..11 with the matching flag bits. */
static float scratch[64];
EXPORT float *tb_scratch(void) { return scratch; }

#define PS_ENABLE 1
#define PS_FRICTION 2
#define PS_RESTITUTION 4
#define PS_TANGENT 8

/* World flags. 1: planck's contacts. Box2D v3 also solves speculative points (separation > 0, just before shapes
   meet), which stops a ball right at a wall in the tick it reaches it; planck has none, so the ball sinks in for a
   tick and bounces the tick after. With this flag the speculative points of a pair that isn't touching yet are dropped
   before the solver (JS keeps them for a touching pair, PS_KEEP_SPEC, so a resting ball stays steady). 2: planck's
   integration: damping and gravity are applied once per step, before it (tb_world_step_read), as planck does, instead
   of in every substep, so a ball in free flight moves exactly as in planck whatever the substeps. */
static int worldFlags[MAX_WORLDS];
static b2Vec2 worldGravity[MAX_WORLDS];
EXPORT void tb_world_set_flags(int w, int flags) {
  worldFlags[w] = flags;
  b2World_SetGravity(worlds[w], (flags & 2) ? (b2Vec2){ 0, 0 } : worldGravity[w]);
}
#define PS_KEEP_SPEC 16
/* PS_RIGID: solve this contact with the world's rigid softness (patch-box2d.sh "Rigid walls"): JS asks for it for a
   player's ball (or puck, or prop) against a static body, so walls hold it as planck's do, where Box2D's soft contact
   would let it sink in (a ball rolling round a loop sank 0.07 tiles into the track) */
#define PS_RIGID 32
extern float b2_tbRigidZeta[B2_MAX_WORLDS];
EXPORT void tb_world_set_rigid_damping(int w, float zeta) { b2_tbRigidZeta[worlds[w].index1 - 1] = zeta; }
/* (no warm start for this contact this step: b2_tbRecolor zeroes the impulses carried from the last step) */
#define PS_NO_WARM 64
/* PS_NORMAL: an early hit (b2/world.ts presolve, planck's continuous rule) solved as at the moment it touches: JS hands
   the normal there (scratch 12, 13, from shape A to B), the contact point (14, 15, world) and the separation along that
   normal now (16), and they replace the manifold's single point for this step. Box2D's manifold is this moment's, so
   at a corner or a round post its normal is the one from where the ball is, not where it meets the corner, and the
   bounce went off at another angle (4 to 10 degrees on a post). */
#define PS_NORMAL 128
/* (0x40000000 is TB_SIM_RIGID, patch-box2d.sh) */
#define TB_SIM_NOWARM 0x20000000u

static void tb_presolve(b2ShapeId a, b2ShapeId b, b2Manifold *m, void *ctx) {
  int w = (int)(intptr_t)ctx;
  b2World *world = b2GetWorld(a.world0);
  b2Pos pa = tbShapeBodyPos(world, a);
  scratch[0] = m->normal.x;
  scratch[1] = m->normal.y;
  scratch[2] = (float)m->pointCount;
  for (int i = 0; i < m->pointCount && i < 2; i++) {
    scratch[3 + i * 3] = pa.x + m->points[i].anchorA.x;
    scratch[4 + i * 3] = pa.y + m->points[i].anchorA.y;
    scratch[5 + i * 3] = m->points[i].separation;
  }
  int f = tb_js_presolve(w, tbShapeHandle(world, a), tbShapeHandle(world, b));
  b2ContactSim *cs = (b2ContactSim *)((char *)m - offsetof(b2ContactSim, manifold));
  if (f & PS_FRICTION) cs->friction = scratch[9];
  if (f & PS_RESTITUTION) cs->restitution = scratch[10];
  if (f & PS_TANGENT) cs->tangentSpeed = scratch[11];
  if (f & PS_RIGID) cs->simFlags |= TB_SIM_RIGID;
  else cs->simFlags &= ~TB_SIM_RIGID;
  if (f & PS_NO_WARM) cs->simFlags |= TB_SIM_NOWARM;
  if ((f & PS_NORMAL) && (f & PS_ENABLE) && m->pointCount > 0) {
    b2Vec2 p = { scratch[14], scratch[15] };
    b2Shape *sa = tbShape(world, a), *sb = tbShape(world, b);
    b2Pos ca = tbSimOf(world, world->bodies.data + sa->bodyId)->center, cb = tbSimOf(world, world->bodies.data + sb->bodyId)->center;
    b2ManifoldPoint *mp = m->points;
    m->normal = (b2Vec2){ scratch[12], scratch[13] };
    m->pointCount = 1;
    mp->anchorA = (b2Vec2){ p.x - ca.x, p.y - ca.y };
    mp->anchorB = (b2Vec2){ p.x - cb.x, p.y - cb.y };
    mp->separation = scratch[16];
    mp->baseSeparation = scratch[16];
  }
  if (!(f & PS_ENABLE)) m->pointCount = 0;
  else if ((worldFlags[w] & 1) && !(f & PS_KEEP_SPEC)) {
    int k = 0;
    for (int i = 0; i < m->pointCount; i++) {
      if (m->points[i].separation > 0.0f) continue;
      if (k != i) m->points[k] = m->points[i];
      k++;
    }
    m->pointCount = k;
  }
}

static bool tb_precont(b2ShapeId a, b2ShapeId b, b2Pos p, b2Vec2 n, void *ctx) {
  return tb_js_precont((int)(intptr_t)ctx, shapeHandleOf(a), shapeHandleOf(b), p.x, p.y, n.x, n.y) != 0;
}

/* (b2_tbRecolor, at the end: which tb2 world a Box2D world is) */
static void tbMapWorld(int b2index, int w);
static int tbOfB2[MAX_WORLDS]; /* (declared ahead: tb_shape_world; defined with the hooks below) */
static void tbRcFree(int w);

/* ---------- world ---------- */
EXPORT void tb_set_length_units(float u) { b2SetLengthUnitsPerMeter(u); }

EXPORT int tb_world_create(float gx, float gy, float hertz, float damping, float pushMax, float restThreshold,
                           float maxSpeed, int sleep, int continuous) {
  int w = -1;
  for (int i = 0; i < MAX_WORLDS; i++) if (!worldUsed[i]) { w = i; break; }
  if (w < 0) return -1;
  b2WorldDef d = b2DefaultWorldDef();
  d.gravity = (b2Vec2){ gx, gy };
  d.contactHertz = hertz;
  d.contactDampingRatio = damping;
  d.contactSpeed = pushMax;
  d.restitutionThreshold = restThreshold;
  d.maximumLinearSpeed = maxSpeed;
  d.enableSleep = sleep != 0;
  d.enableContinuous = continuous != 0;
  d.workerCount = 1;
  worlds[w] = b2CreateWorld(&d);
  worldUsed[w] = 1;
  b2_tbRigidZeta[worlds[w].index1 - 1] = 0.0f;
  worldFlags[w] = 0;
  tbMapWorld(worlds[w].index1 - 1, w);
  worldGravity[w] = (b2Vec2){ gx, gy };
  b2World_SetPreSolveCallback(worlds[w], tb_presolve, tb_precont, (void *)(intptr_t)w);
  return w;
}
/* (frees the world's handle slots too, so rooms and predictions that come and go don't grow the tables) */
EXPORT void tb_world_destroy(int w) {
  if (w < 0 || w >= MAX_WORLDS || !worldUsed[w]) return;
  uint16_t wi = worlds[w].index1;
  for (int h = 0; h < shapes.n; h++)
    if (shapes.a[h].index1 > 0 && b2Shape_IsValid(shapes.a[h]) && b2Shape_GetWorld(shapes.a[h]).index1 == wi) TAB_FREE(shapes, h);
  for (int h = 0; h < joints.n; h++)
    if (joints.a[h].index1 > 0 && b2Joint_IsValid(joints.a[h]) && b2Joint_GetWorld(joints.a[h]).index1 == wi) TAB_FREE(joints, h);
  for (int h = 0; h < bodies.n; h++)
    if (bodies.a[h].index1 > 0 && bWorld[h] == w) TAB_FREE(bodies, h);
  tbMapWorld(worlds[w].index1 - 1, -1);
  tbRcFree(w);
  b2DestroyWorld(worlds[w]);
  worldUsed[w] = 0;
}
/* The handle tables' sizes, for /healthz's tb2 and the memory test: [0] worlds in use, then bodies, shapes and joints
   each as handles in use, table length (the highest handle made + 1) and capacity, [10] the per-body arrays' capacity */
EXPORT void tb_counts(int *out) {
  int nw = 0;
  for (int i = 0; i < MAX_WORLDS; i++) nw += worldUsed[i] != 0;
  out[0] = nw;
  out[1] = bodies.live, out[2] = bodies.n, out[3] = bodies.cap;
  out[4] = shapes.live, out[5] = shapes.n, out[6] = shapes.cap;
  out[7] = joints.live, out[8] = joints.n, out[9] = joints.cap;
  out[10] = bCap;
}
EXPORT void tb_world_step(int w, float dt, int substeps) { b2World_Step(worlds[w], dt, substeps); }
EXPORT void tb_read_bodies(const int *hs, int n, float *out);
/* One call per tick: the step (with planck's damping and gravity inside it, b2_tbIntegrate, world flag 2) and every
   listed body's state read back into out (tb_read_bodies). */
EXPORT void tb_world_step_read(int w, float dt, int substeps, const int *hs, int n, float *out) {
  b2World_Step(worlds[w], dt, substeps);
  tb_read_bodies(hs, n, out);
}
EXPORT void tb_world_set_gravity(int w, float gx, float gy) {
  worldGravity[w] = (b2Vec2){ gx, gy };
  if (!(worldFlags[w] & 2)) b2World_SetGravity(worlds[w], worldGravity[w]);
}
EXPORT void tb_world_tuning(int w, float hertz, float damping, float pushMax) { b2World_SetContactTuning(worlds[w], hertz, damping, pushMax); }
EXPORT void tb_world_warm_starting(int w, int on) { b2World_EnableWarmStarting(worlds[w], on != 0); }
EXPORT void tb_world_restitution_threshold(int w, float v) { b2World_SetRestitutionThreshold(worlds[w], v); }
/* counters for the benchmark: [0] bodies [1] shapes [2] contacts [3] awake contacts */
EXPORT void tb_world_counters(int w, int *out) {
  b2Counters c = b2World_GetCounters(worlds[w]);
  out[0] = c.bodyCount;
  out[1] = c.shapeCount;
  out[2] = c.contactCount;
  out[3] = c.awakeContactCount;
}

/* ---------- bodies ---------- */
static void bodyParams(int h, float lin, float ang, float gs) {
  if (h >= bCap) {
    int c = bCap ? bCap : 256;
    while (c <= h) c *= 2;
    bLin = (float *)realloc(bLin, sizeof(float) * c);
    bRest = (unsigned char *)realloc(bRest, (size_t)c);
    bAng = (float *)realloc(bAng, sizeof(float) * c);
    bGs = (float *)realloc(bGs, sizeof(float) * c);
    bWorld = (int *)realloc(bWorld, sizeof(int) * c);
    bQc = (uint32_t *)realloc(bQc, sizeof(uint32_t) * c);
    bQs = (uint32_t *)realloc(bQs, sizeof(uint32_t) * c);
    bQa = (float *)realloc(bQa, sizeof(float) * c);
    bQok = (unsigned char *)realloc(bQok, (size_t)c);
    bCap = c;
  }
  bLin[h] = lin;
  bAng[h] = ang;
  bGs[h] = gs;
}

EXPORT int tb_body_create(int w, int type, float x, float y, float angle, float linDamp, float angDamp,
                          float gravityScale, int flags) {
  b2BodyDef d = b2DefaultBodyDef();
  d.type = type == 2 ? b2_dynamicBody : type == 1 ? b2_kinematicBody : b2_staticBody;
  d.position = (b2Pos){ x, y };
  d.rotation = rotOf(angle);
  int pi = (worldFlags[w] & 2) != 0;
  d.linearDamping = pi ? 0 : linDamp;
  d.angularDamping = pi ? 0 : angDamp;
  d.gravityScale = gravityScale;
  d.enableSleep = (flags & 1) != 0;
  d.isBullet = (flags & 2) != 0;
  d.motionLocks.angularZ = (flags & 4) != 0;
  d.isAwake = (flags & 8) == 0;
  d.isEnabled = (flags & 16) == 0;
  /* (contact recycling reuses a manifold without calling pre-solve; the game's listeners need every step's) */
  d.enableContactRecycling = (flags & 32) != 0;
  b2BodyId id = b2CreateBody(worlds[w], &d);
  /* (a body Box2D refuses, its null id: a place, damping or gravity scale that is not finite or is under 0. No handle,
     -1, as a refused shape (finishShape); every call below does nothing with a handle under 0, a shape or joint asked
     on it is refused too, and a read answers zeros) */
  if (B2_IS_NULL(id)) return -1;
  int out_;
  TAB_ALLOC(b2BodyId, bodies, id);
  b2Body_SetUserData(id, (void *)(intptr_t)(out_ + 1));
  bodyParams(out_, linDamp, angDamp, gravityScale);
  bRest[out_] = 0;
  bQok[out_] = 0;
  bWorld[out_] = w;
  return out_;
}
static void tbFreeBodyParts(b2BodyId b) {
  b2ShapeId one[16];
  int ns = b2Body_GetShapeCount(b);
  b2ShapeId *ss = ns <= 16 ? one : (b2ShapeId *)malloc(sizeof(b2ShapeId) * (size_t)ns);
  ns = b2Body_GetShapes(b, ss, ns);
  for (int i = 0; i < ns; i++) {
    int s = shapeHandleOf(ss[i]);
    if (s >= 0 && s < shapes.n && B2_ID_EQUALS(shapes.a[s], ss[i])) TAB_FREE(shapes, s);
  }
  if (ss != one) free(ss);
  int nj = b2Body_GetJointCount(b);
  if (nj <= 0) return;
  b2JointId *js = (b2JointId *)malloc(sizeof(b2JointId) * (size_t)nj);
  nj = b2Body_GetJoints(b, js, nj);
  for (int i = 0; i < nj; i++)
    for (int j = 0; j < joints.n; j++)
      if (B2_ID_EQUALS(joints.a[j], js[i])) {
        TAB_FREE(joints, j);
        break;
      }
  free(js);
}
EXPORT void tb_body_destroy(int h) {
  /* (a handle already free: nothing; tb2.rs destroy_body checks the world too) */
  if (h < 0 || h >= bodies.n || bodies.a[h].index1 <= 0) return;
  tbFreeBodyParts(bodies.a[h]);
  b2DestroyBody(bodies.a[h]);
  TAB_FREE(bodies, h);
}
/* x, y, angle, vx, vy, w per body. A body's angle is atan2f of its rotation; one whose rotation is the same as at its
   last read (to the bit: every ball that doesn't turn, every resting pit ball) gets the angle worked out then, the same
   float, without atan2f again (it was a tenth of the wasm's time with a hundred bodies). */
static float tbAngleOf(int h, b2Rot q) {
  uint32_t c, s;
  memcpy(&c, &q.c, 4);
  memcpy(&s, &q.s, 4);
  if (bQok[h] && bQc[h] == c && bQs[h] == s) return bQa[h];
  float a = angleOf(q);
  bQc[h] = c;
  bQs[h] = s;
  bQa[h] = a;
  bQok[h] = 1;
  return a;
}
EXPORT void tb_read_bodies(const int *hs, int n, float *out) {
  for (int i = 0; i < n; i++) {
    int h = hs[i];
    if (h < 0) {
      out[0] = out[1] = out[2] = out[3] = out[4] = out[5] = 0.0f;
      out += 6;
      continue;
    }
    b2BodyId id = bodies.a[h];
    b2World *world = b2GetWorld(id.world0);
    b2Body *body = world->bodies.data + (id.index1 - 1);
    b2SolverSet *set = world->solverSets.data + body->setIndex;
    b2Transform t = set->bodySims.data[body->localIndex].transform;
    out[0] = t.p.x;
    out[1] = t.p.y;
    out[2] = tbAngleOf(h, t.q);
    /* (a body that isn't awake has no state: Box2D's getters answer zero) */
    if (body->setIndex == b2_awakeSet) {
      b2BodyState *st = set->bodyStates.data + body->localIndex;
      out[3] = st->linearVelocity.x;
      out[4] = st->linearVelocity.y;
      out[5] = st->angularVelocity;
    } else out[3] = out[4] = out[5] = 0.0f;
    out += 6;
  }
}
EXPORT void tb_body_read(int h, float *out) { tb_read_bodies(&h, 1, out); }
/* (Box2D's: a sleeping body moved stays asleep where it's put. The game snaps every pit ball's place to the wire after
   each step, which must not wake a pile that just fell asleep; what means to move a sleeping ball wakes it itself.) */
static void tbRefreshSleeping(b2BodyId id);
EXPORT void tb_body_set_transform(int h, float x, float y, float angle) {
  if (h < 0) return;
  b2Body_SetTransform(bodies.a[h], (b2Pos){ x, y }, rotOf(angle));
  tbRefreshSleeping(bodies.a[h]);
}
EXPORT int tb_body_is_awake(int h) {
  if (h < 0) return 0;
  return b2Body_IsAwake(bodies.a[h]) ? 1 : 0;
}
/* the speed under which a body counts as still for sleeping (Box2D's own is 0.125 tiles/s) */
EXPORT void tb_body_set_sleep_threshold(int h, float v) {
  if (h < 0) return;
  b2Body_SetSleepThreshold(bodies.a[h], v);
}
/* The rest rule (the pit's balls): a touching contact between two still bodies, one of them under this rule (no
   velocity at all) and the other under it or static, starts every step's solve from nothing (b2_tbRecolor). */
EXPORT void tb_body_set_rest_rule(int h, int on) {
  if (h < 0) return;
  bRest[h] = on ? 1 : 0;
}
EXPORT void tb_body_set_velocity(int h, float vx, float vy) {
  if (h < 0) return;
  b2Body_SetLinearVelocity(bodies.a[h], (b2Vec2){ vx, vy });
}
EXPORT void tb_body_set_angular_velocity(int h, float w) {
  if (h < 0) return;
  b2Body_SetAngularVelocity(bodies.a[h], w);
}
EXPORT void tb_body_apply_impulse(int h, float ix, float iy, float px, float py, int wake) {
  if (h < 0) return;
  b2Body_ApplyLinearImpulse(bodies.a[h], (b2Vec2){ ix, iy }, (b2Pos){ px, py }, wake != 0);
}
EXPORT void tb_body_apply_force(int h, float fx, float fy, float px, float py, int wake) {
  if (h < 0) return;
  b2Body_ApplyForce(bodies.a[h], (b2Vec2){ fx, fy }, (b2Pos){ px, py }, wake != 0);
}
EXPORT void tb_body_apply_force_center(int h, float fx, float fy, int wake) {
  if (h < 0) return;
  b2Body_ApplyForceToCenter(bodies.a[h], (b2Vec2){ fx, fy }, wake != 0);
}
EXPORT void tb_body_apply_torque(int h, float t, int wake) {
  if (h < 0) return;
  b2Body_ApplyTorque(bodies.a[h], t, wake != 0);
}
EXPORT void tb_body_apply_angular_impulse(int h, float t, int wake) {
  if (h < 0) return;
  b2Body_ApplyAngularImpulse(bodies.a[h], t, wake != 0);
}
EXPORT void tb_body_set_damping(int h, float lin, float ang) {
  if (h < 0) return;
  bLin[h] = lin;
  bAng[h] = ang;
  if (worldFlags[bWorld[h]] & 2) return;
  b2Body_SetLinearDamping(bodies.a[h], lin);
  b2Body_SetAngularDamping(bodies.a[h], ang);
}
EXPORT void tb_body_set_gravity_scale(int h, float g) {
  if (h < 0) return;
  bGs[h] = g;
  b2Body_SetGravityScale(bodies.a[h], g);
}
EXPORT void tb_body_set_type(int h, int type) {
  if (h < 0) return;
  b2Body_SetType(bodies.a[h], type == 2 ? b2_dynamicBody : type == 1 ? b2_kinematicBody : b2_staticBody);
}
EXPORT void tb_body_enable(int h, int on) {
  if (h < 0) return;
  if (on) b2Body_Enable(bodies.a[h]);
  else b2Body_Disable(bodies.a[h]);
}
EXPORT void tb_body_set_awake(int h, int on) {
  if (h < 0) return;
  b2Body_SetAwake(bodies.a[h], on != 0);
}
EXPORT void tb_body_set_bullet(int h, int on) {
  if (h < 0) return;
  b2Body_SetBullet(bodies.a[h], on != 0);
}
EXPORT void tb_body_set_recycling(int h, int on) {
  if (h < 0) return;
  b2Body_EnableContactRecycling(bodies.a[h], on != 0);
}
EXPORT void tb_body_set_sleep(int h, int on) {
  if (h < 0) return;
  b2Body_EnableSleeping(bodies.a[h], on != 0);
}
EXPORT void tb_body_set_fixed_rotation(int h, int on) {
  if (h < 0) return;
  b2MotionLocks l = b2Body_GetMotionLocks(bodies.a[h]);
  l.angularZ = on != 0;
  b2Body_SetMotionLocks(bodies.a[h], l);
}
/* mass, center x, center y (local), rotational inertia about the center */
EXPORT void tb_body_mass(int h, float *out) {
  if (h < 0) {
    out[0] = out[1] = out[2] = out[3] = 0.0f;
    return;
  }
  b2MassData m = b2Body_GetMassData(bodies.a[h]);
  out[0] = m.mass;
  out[1] = m.center.x;
  out[2] = m.center.y;
  out[3] = m.rotationalInertia;
}
EXPORT void tb_body_set_mass(int h, float mass, float cx, float cy, float inertia) {
  if (h < 0) return;
  b2MassData m = { mass, { cx, cy }, inertia };
  b2Body_SetMassData(bodies.a[h], m);
}
EXPORT void tb_body_reset_mass(int h) {
  if (h < 0) return;
  b2Body_UpdateMassFromShapes(bodies.a[h]);
}

/* Touching contacts of a body, after a step: 13 floats each: shapeA, shapeB, nx, ny, count, p0x, p0y, sep0, imp0,
   p1x, p1y, sep1, imp1 (impulses: the step's total normal impulse at each point). Returns how many. */
static b2ContactData cdata[256];
EXPORT int tb_body_contacts(int h, float *out, int cap) {
  if (h < 0) return 0;
  b2BodyId id = bodies.a[h];
  if (cap > 256) cap = 256;
  int n = b2Body_GetContactData(id, cdata, cap);
  for (int i = 0; i < n; i++) {
    b2ContactData *c = cdata + i;
    b2Pos pa = tbShapeBodyPos(b2GetWorld(c->shapeIdA.world0), c->shapeIdA);
    float *o = out + i * 13;
    o[0] = (float)shapeHandleOf(c->shapeIdA);
    o[1] = (float)shapeHandleOf(c->shapeIdB);
    o[2] = c->manifold.normal.x;
    o[3] = c->manifold.normal.y;
    o[4] = (float)c->manifold.pointCount;
    for (int k = 0; k < 2; k++) {
      b2ManifoldPoint *p = c->manifold.points + k;
      o[5 + k * 4] = pa.x + p->anchorA.x;
      o[6 + k * 4] = pa.y + p->anchorA.y;
      o[7 + k * 4] = p->separation;
      o[8 + k * 4] = p->totalNormalImpulse;
    }
  }
  return n;
}

/* ---------- shapes ---------- */
/* The next shape's def, set by tb_def before each tb_shape_* call. flags: 1 sensor, 2 pre-solve, 4 contact events,
   8 sensor events (as a visitor), 16 don't update the body's mass. */
static b2ShapeDef sdef;
EXPORT void tb_def(float density, float friction, float restitution, int cat, int mask, int group, int flags) {
  sdef = b2DefaultShapeDef();
  sdef.density = density;
  sdef.material.friction = friction;
  sdef.material.restitution = restitution;
  sdef.filter.categoryBits = (uint64_t)(uint32_t)cat;
  sdef.filter.maskBits = (uint64_t)(uint32_t)mask;
  sdef.filter.groupIndex = group;
  sdef.isSensor = (flags & 1) != 0;
  sdef.enablePreSolveEvents = (flags & 2) != 0;
  sdef.enableContactEvents = (flags & 4) != 0;
  sdef.enableSensorEvents = (flags & 8) != 0;
  sdef.updateBodyMass = (flags & 16) == 0;
}
static int finishShape(b2ShapeId s) {
  if (B2_IS_NULL(s)) return -1;
  int out_;
  TAB_ALLOC(b2ShapeId, shapes, s);
  b2Shape_SetUserData(s, (void *)(intptr_t)(out_ + 1));
  return out_;
}
EXPORT int tb_shape_circle(int b, float cx, float cy, float r) {
  if (b < 0) return -1;
  b2Circle c = { { cx, cy }, r };
  return finishShape(b2CreateCircleShape(bodies.a[b], &sdef, &c));
}
EXPORT int tb_shape_capsule(int b, float x1, float y1, float x2, float y2, float r) {
  if (b < 0) return -1;
  b2Capsule c = { { x1, y1 }, { x2, y2 }, r };
  return finishShape(b2CreateCapsuleShape(bodies.a[b], &sdef, &c));
}
EXPORT int tb_shape_segment(int b, float x1, float y1, float x2, float y2) {
  if (b < 0) return -1;
  b2Segment s = { { x1, y1 }, { x2, y2 } };
  return finishShape(b2CreateSegmentShape(bodies.a[b], &sdef, &s));
}
/* a convex polygon from n points (x, y pairs, body frame) rounded by radius; -1 when the hull fails */
EXPORT int tb_shape_polygon(int b, const float *pts, int n, float radius) {
  if (b < 0) return -1;
  b2Vec2 p[B2_MAX_POLYGON_VERTICES];
  if (n > B2_MAX_POLYGON_VERTICES) n = B2_MAX_POLYGON_VERTICES;
  for (int i = 0; i < n; i++) p[i] = (b2Vec2){ pts[i * 2], pts[i * 2 + 1] };
  b2Hull hull = b2ComputeHull(p, n);
  if (hull.count == 0) return -1;
  b2Polygon poly = b2MakePolygon(&hull, radius);
  return finishShape(b2CreatePolygonShape(bodies.a[b], &sdef, &poly));
}
/* (h < 0: the "no shape" a tb_shape_* call answered; nothing to do in any of these) */
/* The tb world a live handle's object is in, -1 for a free handle: tb2.rs's destroys check it, so a stale handle (freed
   and taken since by another room's object) is never destroyed. */
EXPORT int tb_body_world(int h) { return h < 0 || h >= bodies.n || bodies.a[h].index1 <= 0 ? -1 : bWorld[h]; }
EXPORT int tb_shape_world(int h) {
  if (h < 0 || h >= shapes.n || shapes.a[h].index1 <= 0 || !b2Shape_IsValid(shapes.a[h])) return -1;
  int b = b2Shape_GetWorld(shapes.a[h]).index1 - 1;
  return b >= 0 && b < MAX_WORLDS ? tbOfB2[b] : -1;
}
EXPORT void tb_shape_destroy(int h, int updateMass) {
  /* (a handle already free: its body went first, tbFreeBodyParts) */
  if (h < 0 || shapes.a[h].index1 <= 0) return;
  b2DestroyShape(shapes.a[h], updateMass != 0);
  TAB_FREE(shapes, h);
}
EXPORT void tb_shape_set_material(int h, float friction, float restitution) {
  if (h < 0) return;
  b2Shape_SetFriction(shapes.a[h], friction);
  b2Shape_SetRestitution(shapes.a[h], restitution);
}
EXPORT void tb_shape_set_filter(int h, int cat, int mask, int group) {
  if (h < 0) return;
  b2Filter f = { (uint64_t)(uint32_t)cat, (uint64_t)(uint32_t)mask, group };
  b2Shape_SetFilter(shapes.a[h], f);
}
EXPORT void tb_shape_set_density(int h, float d, int updateMass) {
  if (h < 0) return;
  b2Shape_SetDensity(shapes.a[h], d, updateMass != 0);
}
EXPORT void tb_shape_set_presolve(int h, int on) {
  if (h < 0) return;
  b2Shape_EnablePreSolveEvents(shapes.a[h], on != 0);
}
/* a shape that looks further ahead for contacts (patch-box2d.sh: players' balls and other moving things) */
EXPORT void tb_shape_set_fast(int h, int on) {
  if (h < 0) return;
  b2SurfaceMaterial m = b2Shape_GetSurfaceMaterial(shapes.a[h]);
  m.userMaterialId = on ? 1 : 0;
  b2Shape_SetSurfaceMaterial(shapes.a[h], &m);
}
EXPORT void tb_shape_set_tangent_speed(int h, float s) {
  if (h < 0) return;
  b2SurfaceMaterial m = b2Shape_GetSurfaceMaterial(shapes.a[h]);
  m.tangentSpeed = s;
  b2Shape_SetSurfaceMaterial(shapes.a[h], &m);
}

/* ---------- queries ---------- */
static float rayFn(b2ShapeId s, b2Pos p, b2Vec2 n, float fraction, void *ctx) {
  (void)ctx;
  return tb_js_ray(shapeHandleOf(s), p.x, p.y, n.x, n.y, fraction);
}
EXPORT void tb_world_raycast(int w, float x, float y, float dx, float dy, int cat, int mask) {
  b2QueryFilter f = { (uint64_t)(uint32_t)cat, (uint64_t)(uint32_t)mask };
  b2World_CastRay(worlds[w], (b2Pos){ x, y }, (b2Vec2){ dx, dy }, f, rayFn, 0);
}
static bool queryFn(b2ShapeId s, void *ctx) {
  (void)ctx;
  return tb_js_query(shapeHandleOf(s)) != 0;
}
EXPORT void tb_world_query(int w, float x0, float y0, float x1, float y1, int cat, int mask) {
  b2QueryFilter f = { (uint64_t)(uint32_t)cat, (uint64_t)(uint32_t)mask };
  b2AABB box = { { x0, y0 }, { x1, y1 } };
  b2World_OverlapAABB(worlds[w], (b2Pos){ 0, 0 }, box, f, queryFn, 0);
}

/* ---------- joints ---------- */
/* (a joint Box2D refuses, its null id: no handle, -1, as a shape; the calls below do nothing with it) */
static int finishJoint(b2JointId j) {
  if (B2_IS_NULL(j)) return -1;
  int out_;
  TAB_ALLOC(b2JointId, joints, j);
  return out_;
}
/* frames: each body's local anchor (and axis angle for prismatic), as planck's world anchor turned local by JS */
EXPORT int tb_joint_revolute(int a, int b, float ax, float ay, float bx, float by, float refAngle, int limit, float lo,
                             float hi, int motor, float speed, float maxTorque, int collide) {
  if (a < 0 || b < 0) return -1;
  b2RevoluteJointDef d = b2DefaultRevoluteJointDef();
  d.base.bodyIdA = bodies.a[a];
  d.base.bodyIdB = bodies.a[b];
  d.base.localFrameA.p = (b2Vec2){ ax, ay };
  d.base.localFrameB.p = (b2Vec2){ bx, by };
  d.base.localFrameB.q = rotOf(-refAngle);
  d.base.collideConnected = collide != 0;
  d.enableLimit = limit != 0;
  d.lowerAngle = lo;
  d.upperAngle = hi;
  d.enableMotor = motor != 0;
  d.motorSpeed = speed;
  d.maxMotorTorque = maxTorque;
  return finishJoint(b2CreateRevoluteJoint(b2Body_GetWorld(bodies.a[a]), &d));
}
EXPORT int tb_joint_prismatic(int a, int b, float ax, float ay, float bx, float by, float axisAngle, float refAngle,
                              int limit, float lo, float hi, int motor, float speed, float maxForce, int collide) {
  if (a < 0 || b < 0) return -1;
  b2PrismaticJointDef d = b2DefaultPrismaticJointDef();
  d.base.bodyIdA = bodies.a[a];
  d.base.bodyIdB = bodies.a[b];
  d.base.localFrameA.p = (b2Vec2){ ax, ay };
  d.base.localFrameA.q = rotOf(axisAngle);
  d.base.localFrameB.p = (b2Vec2){ bx, by };
  d.base.localFrameB.q = rotOf(axisAngle - refAngle);
  d.base.collideConnected = collide != 0;
  d.enableLimit = limit != 0;
  d.lowerTranslation = lo;
  d.upperTranslation = hi;
  d.enableMotor = motor != 0;
  d.motorSpeed = speed;
  d.maxMotorForce = maxForce;
  return finishJoint(b2CreatePrismaticJoint(b2Body_GetWorld(bodies.a[a]), &d));
}
/* (Builder run, builder.rs: a Bolt on another piece) a rigid weld, both stiffnesses 0 (Box2D's "as stiff as it can"),
   frames as tb_joint_revolute's: each body's local anchor and B's reference angle */
EXPORT int tb_joint_weld(int a, int b, float ax, float ay, float bx, float by, float refAngle, int collide) {
  if (a < 0 || b < 0) return -1;
  b2WeldJointDef d = b2DefaultWeldJointDef();
  d.base.bodyIdA = bodies.a[a];
  d.base.bodyIdB = bodies.a[b];
  d.base.localFrameA.p = (b2Vec2){ ax, ay };
  d.base.localFrameB.p = (b2Vec2){ bx, by };
  d.base.localFrameB.q = rotOf(-refAngle);
  d.base.collideConnected = collide != 0;
  d.linearHertz = 0.0f;
  d.angularHertz = 0.0f;
  return finishJoint(b2CreateWeldJoint(b2Body_GetWorld(bodies.a[a]), &d));
}
EXPORT void tb_joint_destroy(int h) {
  if (h < 0 || joints.a[h].index1 <= 0) return;
  b2DestroyJoint(joints.a[h]);
  TAB_FREE(joints, h);
}
EXPORT float tb_revolute_angle(int h) { return h < 0 ? 0.0f : b2RevoluteJoint_GetCurrentAngle(joints.a[h]); }
EXPORT void tb_revolute_motor(int h, int on, float speed, float maxTorque) {
  if (h < 0) return;
  b2RevoluteJoint_EnableMotor(joints.a[h], on != 0);
  b2RevoluteJoint_SetTargetMotorSpeed(joints.a[h], speed);
  b2RevoluteJoint_SetMaxMotorTorque(joints.a[h], maxTorque);
}
EXPORT void tb_revolute_limits(int h, int on, float lo, float hi) {
  if (h < 0) return;
  b2RevoluteJoint_EnableLimit(joints.a[h], on != 0);
  b2RevoluteJoint_SetLimits(joints.a[h], lo, hi);
}
EXPORT float tb_prismatic_translation(int h) { return h < 0 ? 0.0f : b2PrismaticJoint_GetCurrentTranslation(joints.a[h]); }
EXPORT void tb_prismatic_motor(int h, int on, float speed, float maxForce) {
  if (h < 0) return;
  b2PrismaticJoint_EnableMotor(joints.a[h], on != 0);
  b2PrismaticJoint_SetTargetMotorSpeed(joints.a[h], speed);
  b2PrismaticJoint_SetMaxMotorForce(joints.a[h], maxForce);
}

/* ---------- snapshots (Box2D 3.2, experimental) ---------- */
/* The world's whole simulation state as bytes, for exact rollback (the map-run solver, prediction, the learning bots'
   simulator). Call with buf 0 to get the size. Between steps only. */
EXPORT int tb_world_snapshot(int w, uint8_t *buf, int cap) { return b2World_GetSnapshot(worlds[w], buf, cap); }
/* Puts a snapshot back. Box2D clears user data on restore, so every handle of this world is written back. 1 if it took. */
EXPORT int tb_world_restore(int w, const uint8_t *buf, int n) {
  if (!b2World_RestoreFromSnapshot(worlds[w], buf, n)) return 0;
  uint16_t wi = worlds[w].index1;
  for (int h = 0; h < bodies.n; h++)
    if (bodies.a[h].index1 > 0 && bWorld[h] == w && b2Body_IsValid(bodies.a[h])) b2Body_SetUserData(bodies.a[h], (void *)(intptr_t)(h + 1));
  for (int h = 0; h < shapes.n; h++)
    if (shapes.a[h].index1 > 0 && b2Shape_IsValid(shapes.a[h]) && b2Shape_GetWorld(shapes.a[h]).index1 == wi) b2Shape_SetUserData(shapes.a[h], (void *)(intptr_t)(h + 1));
  return 1;
}

/* ---------- one body's warm start (the map-run solver) ---------- */
/* The solver (server/runSolver.ts) keeps thousands of states of one ball and puts them back, in its own world or a
   twin built the same way. A whole-world snapshot is about 63 KB; what the ball's next step depends on beyond its
   transform and velocity is its contacts' warm start: each manifold point's id and impulses, which Box2D carries into
   the next solve. tb_body_warm_save writes 9 floats per touching contact of body h: shape A and B handles, point count,
   then id, normal impulse and tangent impulse for 2 points. Returns how many (at most cap). */
#include "body.h"
#include "physics_world.h"
#include "shape.h"
#define TB_WARM 9
EXPORT int tb_body_warm_save(int h, float *out, int cap) {
  if (h < 0) return 0;
  if (cap > 256) cap = 256;
  int n = b2Body_GetContactData(bodies.a[h], cdata, cap);
  for (int i = 0; i < n; i++) {
    b2Manifold *m = &cdata[i].manifold;
    float *o = out + i * TB_WARM;
    o[0] = (float)shapeHandleOf(cdata[i].shapeIdA);
    o[1] = (float)shapeHandleOf(cdata[i].shapeIdB);
    o[2] = (float)(m->pointCount < 2 ? m->pointCount : 2);
    for (int k = 0; k < 2; k++) {
      o[3 + k * 3] = k < m->pointCount ? (float)m->points[k].id : 0.0f;
      o[4 + k * 3] = k < m->pointCount ? m->points[k].normalImpulse : 0.0f;
      o[5 + k * 3] = k < m->pointCount ? m->points[k].tangentImpulse : 0.0f;
    }
  }
  return n;
}
/* Puts body h's warm start back (records as tb_body_warm_save wrote them, shape handles of this world), between
   steps, after its transform is set: each of its contacts in the records gets those points as its old manifold, so the
   next step's narrow phase matches ids and starts the solve from those impulses, as it would have; a contact the
   records lack starts cold (no old points); a record with no contact yet makes it now (as the broad phase would at the
   next step, just with its warm start). */
EXPORT void tb_body_warm_load(int h, const float *recs, int n) {
  if (h < 0) return;
  b2BodyId id = bodies.a[h];
  b2World *world = b2GetWorldFromId(b2Body_GetWorld(id));
  b2Body *body = b2GetBodyFullId(world, id);
  uint8_t used[256];
  if (n > 256) n = 256;
  memset(used, 0, (size_t)n);
  int key = body->headContactKey;
  while (key != B2_NULL_INDEX) {
    b2Contact *c = b2Array_Get(world->contacts, key >> 1);
    key = c->edges[key & 1].nextKey;
    b2ContactSim *cs = b2GetContactSim(world, c);
    b2Shape *sa = b2Array_Get(world->shapes, c->shapeIdA), *sb = b2Array_Get(world->shapes, c->shapeIdB);
    int ha = (int)(intptr_t)sa->userData - 1, hb = (int)(intptr_t)sb->userData - 1;
    const float *r = 0;
    for (int i = 0; i < n; i++)
      if (!used[i] && (int)recs[i * TB_WARM] == ha && (int)recs[i * TB_WARM + 1] == hb) { r = recs + i * TB_WARM; used[i] = 1; break; }
    cs->manifold.pointCount = r ? (int)r[2] : 0;
    for (int k = 0; r && k < (int)r[2]; k++) {
      cs->manifold.points[k].id = (uint16_t)r[3 + k * 3];
      cs->manifold.points[k].normalImpulse = r[4 + k * 3];
      cs->manifold.points[k].tangentImpulse = r[5 + k * 3];
    }
  }
  for (int i = 0; i < n; i++) {
    if (used[i]) continue;
    const float *r = recs + i * TB_WARM;
    int ha = (int)r[0], hb = (int)r[1];
    if (ha < 0 || hb < 0 || ha >= shapes.n || hb >= shapes.n || !b2Shape_IsValid(shapes.a[ha]) || !b2Shape_IsValid(shapes.a[hb])) continue;
    b2Shape *sa = b2Array_Get(world->shapes, shapes.a[ha].index1 - 1), *sb = b2Array_Get(world->shapes, shapes.a[hb].index1 - 1);
    if (sa->sensorIndex != B2_NULL_INDEX || sb->sensorIndex != B2_NULL_INDEX || !b2ShouldShapesCollide(sa->filter, sb->filter)) continue;
    b2Body *ba = b2Array_Get(world->bodies, sa->bodyId), *bb = b2Array_Get(world->bodies, sb->bodyId);
    if (ba->setIndex == b2_disabledSet || bb->setIndex == b2_disabledSet || (ba->setIndex == b2_staticSet && bb->setIndex == b2_staticSet)) continue;
    uint64_t pairKey = B2_SHAPE_PAIR_KEY(sa->id, sb->id);
    if (b2ContainsKey(&world->broadPhase.pairSet, pairKey)) continue;
    b2CreateContact(world, sa, sb);
    if (ba->headContactKey == B2_NULL_INDEX) continue;
    b2Contact *c = b2Array_Get(world->contacts, ba->headContactKey >> 1);
    if (c->shapeIdA != sa->id || c->shapeIdB != sb->id) continue;
    b2ContactSim *cs = b2GetContactSim(world, c);
    cs->manifold.pointCount = (int)r[2];
    for (int k = 0; k < (int)r[2]; k++) {
      cs->manifold.points[k].id = (uint16_t)r[3 + k * 3];
      cs->manifold.points[k].normalImpulse = r[4 + k * 3];
      cs->manifold.points[k].tangentImpulse = r[5 + k * 3];
    }
  }
}

/* ---------- memory for JS ---------- */
EXPORT void *tb_alloc(int bytes) { return malloc((size_t)bytes); }
EXPORT void tb_free(void *p) { free(p); }

/* ---------- a solve order from the state alone (world flag 4) ----------
   Box2D colors its touching contacts (the constraint graph) greedily in the order they begin touching, by contact id,
   and keeps each one's color while it touches. Colors are solved one after another, so a body touching two things (a
   Football's two pieces on a wall, a ball in a corner, a prop on a hinge and the floor) gets them in an order that
   comes from the world's history: prediction's world, put back to a snapshot, has other contact ids and other touch
   start times than the server's, so it solved the same state in another order and came out a little different (a
   Football's spin off a wall, then up to 16 px). With this flag, after each step's collision (patch-box2d.sh calls
   b2_tbRecolor between b2Collide and b2Solve) every touching contact with pre-solve on is taken out of the graph and
   put back sorted by its first contact point, normal and depth: the same state gives the same colors, whatever came
   before. */
#include "physics_world.h"
#include "body.h"
#include "solver_set.h"
typedef struct { double x, y; float nx, ny, s; int n, cid, i; } TbKey;
static TbKey *rcKey, *rcSorted;
static b2ContactSim *rcSim;
static int *rcOrder;
static int rcCap;
static int tbOfB2[MAX_WORLDS];
/* The sort's memory, per world: last step's sorted contact ids, and a scratch table by contact id. Most contacts last
   from step to step and their order by place hardly changes, so sorting from last step's order with an insertion sort
   costs about n compares a step; qsort from the graph's order was n log n (20% of a loaded sandpit-gravity tick). */
typedef struct { int *ids, n, cap, *at, atCap; } TbRc;
static TbRc tbRc[MAX_WORLDS];
static void tbRcFree(int w) {
  free(tbRc[w].ids);
  free(tbRc[w].at);
  memset(&tbRc[w], 0, sizeof(TbRc));
}
static int rcCmp(const void *pa, const void *pb) {
  const TbKey *a = (const TbKey *)pa, *b = (const TbKey *)pb;
  if (a->x != b->x) return a->x < b->x ? -1 : 1;
  if (a->y != b->y) return a->y < b->y ? -1 : 1;
  if (a->nx != b->nx) return a->nx < b->nx ? -1 : 1;
  if (a->ny != b->ny) return a->ny < b->ny ? -1 : 1;
  if (a->s != b->s) return a->s < b->s ? -1 : 1;
  if (a->n != b->n) return a->n - b->n;
  return a->cid - b->cid;
}
/* The rest rule's test of one body of a contact: still is a static body, or a body under the rule with no velocity
   (as the game left it before the step: pitAfter stops a pit ball under PIT.settle). *flagged notes a body under the
   rule, so two static bodies, or a wall and a player's ball, never count. */
static int tbStill(b2World *world, b2SolverSet *awake, int bodyId, int *flagged) {
  b2Body *b = world->bodies.data + bodyId;
  if (b->type == b2_staticBody) return 1;
  int h = (int)(intptr_t)b->userData - 1;
  if (h < 0 || !bRest[h]) return 0;
  *flagged = 1;
  if (b->setIndex != b2_awakeSet) return 1;
  b2BodyState *st = awake->bodyStates.data + b->localIndex;
  return st->linearVelocity.x == 0.0f && st->linearVelocity.y == 0.0f && st->angularVelocity == 0.0f;
}
void b2_tbRecolor(b2World *world) {
  int w = tbOfB2[world->worldId];
  if (w < 0) return;
  b2ConstraintGraph *g = &world->constraintGraph;
  b2SolverSet *awake = world->solverSets.data + b2_awakeSet;
  int n = 0;
  /* PS_NO_WARM: the impulses Box2D just carried over from the last step (they're matched after pre-solve) go.
     So do a resting contact's under the rest rule (tb_body_set_rest_rule, the pit's balls): a resting pile's
     warm-start impulses never settle (they wander in their last bits every step, the pile itself still to the bit), so
     a pile that fell asleep (its impulses frozen as they were) and one that stayed awake would solve a ball's touch
     differently; starting from nothing, both solve the same state alike (sleep-exact-test.ts clientWakes). */
  for (int c = 0; c < B2_GRAPH_COLOR_COUNT; c++) {
    b2GraphColor *color = g->colors + c;
    n += color->contactSims.count;
    for (int i = 0; i < color->contactSims.count; i++) {
      b2ContactSim *s = color->contactSims.data + i;
      int cold = (s->simFlags & TB_SIM_NOWARM) != 0;
      if (!cold) {
        b2Contact *ct = world->contacts.data + s->contactId;
        int flagged = 0;
        cold = tbStill(world, awake, ct->edges[0].bodyId, &flagged) && tbStill(world, awake, ct->edges[1].bodyId, &flagged) && flagged;
#ifdef TB_DEBUG_COLD_ALL
        /* (an experiment: every contact of a body under the rule starts from nothing, still or not) */
        cold = flagged;
#endif
      }
      if (!cold) continue;
      s->simFlags &= ~TB_SIM_NOWARM;
      for (int j = 0; j < s->manifold.pointCount; j++) {
        s->manifold.points[j].normalImpulse = 0.0f;
        s->manifold.points[j].tangentImpulse = 0.0f;
      }
      s->manifold.rollingImpulse = 0.0f;
    }
  }
  if (!(worldFlags[w] & 4) || !n) return;
  if (n > rcCap) {
    rcCap = n * 2;
    rcKey = (TbKey *)realloc(rcKey, sizeof(TbKey) * rcCap);
    rcSorted = (TbKey *)realloc(rcSorted, sizeof(TbKey) * rcCap);
    rcOrder = (int *)realloc(rcOrder, sizeof(int) * rcCap);
    rcSim = (b2ContactSim *)realloc(rcSim, sizeof(b2ContactSim) * rcCap);
  }
  int k = 0;
  for (int c = 0; c < B2_GRAPH_COLOR_COUNT; c++) {
    b2GraphColor *color = g->colors + c;
    for (int i = 0; i < color->contactSims.count; i++) {
      b2ContactSim *s = color->contactSims.data + i;
      b2Contact *ct = world->contacts.data + s->contactId;
      if (c != B2_OVERFLOW_INDEX) {
        b2ClearBit(&color->bodySet, ct->edges[0].bodyId);
        b2ClearBit(&color->bodySet, ct->edges[1].bodyId);
      }
      rcSim[k] = *s;
      b2Body *ba = world->bodies.data + ct->edges[0].bodyId;
      b2BodySim *sa = b2GetBodySim(world, ba);
      const b2Manifold *m = &s->manifold;
      TbKey *key = rcKey + k;
      key->x = (double)sa->center.x + (double)m->points[0].anchorA.x;
      key->y = (double)sa->center.y + (double)m->points[0].anchorA.y;
      key->nx = m->normal.x;
      key->ny = m->normal.y;
      key->s = m->points[0].separation;
      key->n = m->pointCount;
      key->cid = s->contactId;
      key->i = k;
      k++;
    }
    color->contactSims.count = 0;
  }
  n = k;
  /* the order to start the sort from: last step's, for the contacts still here, then the new ones */
  TbRc *rc = tbRc + w;
  int cmax = world->contacts.count;
  if (cmax > rc->atCap) {
    int c = rc->atCap ? rc->atCap : 256;
    while (c < cmax) c *= 2;
    rc->at = (int *)realloc(rc->at, sizeof(int) * c);
    for (int i = rc->atCap; i < c; i++) rc->at[i] = -1;
    rc->atCap = c;
  }
  for (int i = 0; i < n; i++) rc->at[rcKey[i].cid] = i;
  int m = 0;
  for (int j = 0; j < rc->n; j++) {
    int cid = rc->ids[j];
    if (cid < 0 || cid >= rc->atCap || rc->at[cid] < 0) continue;
    rcOrder[m++] = rc->at[cid];
    rc->at[cid] = -1;
  }
  for (int i = 0; i < n; i++) {
    if (rc->at[rcKey[i].cid] < 0) continue;
    rcOrder[m++] = i;
    rc->at[rcKey[i].cid] = -1;
  }
  for (int i = 0; i < n; i++) rcSorted[i] = rcKey[rcOrder[i]];
  for (int i = 1; i < n; i++) {
    TbKey t = rcSorted[i];
    int j = i - 1;
    while (j >= 0 && rcCmp(rcSorted + j, &t) > 0) {
      rcSorted[j + 1] = rcSorted[j];
      j--;
    }
    rcSorted[j + 1] = t;
  }
  if (n > rc->cap) {
    rc->cap = n * 2;
    rc->ids = (int *)realloc(rc->ids, sizeof(int) * rc->cap);
  }
  rc->n = n;
  for (int i = 0; i < n; i++) {
    rc->ids[i] = rcSorted[i].cid;
    b2ContactSim *s = rcSim + rcSorted[i].i;
    b2AddContactToGraph(world, s, world->contacts.data + s->contactId);
  }
}
/* Planck's integration (world flag 2): every awake dynamic body gets the whole step's gravity and damping once, planck's
   way (v = (v + dt g) / (1 + dt c)), instead of Box2D's share in each substep, so free flight matches planck to the bit
   (parity-test.ts). patch-box2d.sh calls this between the step's collision and its solve, with b2_tbRecolor, rather
   than before the step: the collision is what wakes a sleeping pile a ball has just touched (b2LinkContact), and a pile
   woken here then gets this step's gravity like a pile that was awake all along. Before the step, the woken pile missed
   its step of gravity and a prediction whose pile slept at other ticks than the server's came out different
   (sleep-exact-test.ts clientWakes on the gravity pits). Props keep Box2D's own integration (b2/world.ts subGravity). */
void b2_tbIntegrate(b2World *world, float dt) {
  int w = tbOfB2[world->worldId];
  if (w < 0 || !(worldFlags[w] & 2)) return;
  b2Vec2 g = worldGravity[w];
  b2SolverSet *awake = world->solverSets.data + b2_awakeSet;
  int n = awake->bodySims.count;
  for (int i = 0; i < n; i++) {
    b2Body *body = world->bodies.data + awake->bodySims.data[i].bodyId;
    if (body->type != b2_dynamicBody) continue;
    int h = (int)(intptr_t)body->userData - 1;
    if (h < 0) continue;
    b2BodyState *st = awake->bodyStates.data + i;
    float k = 1.0f / (1.0f + dt * bLin[h]);
    st->linearVelocity.x = (st->linearVelocity.x + dt * g.x * bGs[h]) * k;
    st->linearVelocity.y = (st->linearVelocity.y + dt * g.y * bGs[h]) * k;
    if (bAng[h] != 0.0f) st->angularVelocity = st->angularVelocity / (1.0f + dt * bAng[h]);
  }
}
/* A sleeping body moved (b2Body_SetTransform: prediction putting a pile back to the server's places, the pit's snap to
   the wire on a pile that fell asleep in this very step): its touching contacts, kept in its sleeping set, still hold
   the manifolds of its old place. The step that wakes it solves from them (the wake comes in the step's collision,
   after the awake contacts were updated), so a woken pile would differ from one that stayed awake, whose manifolds the
   collision recomputed from the new places (bench-world-ab DIVERGE=1 on the gravity pits, prediction's pattern). So
   recompute them now, as the collision does. An awake body needs nothing: the next step recomputes its manifolds. Only
   pit balls sleep, and they have no pre-solve, so no callback runs from here. */
static void tbRefreshSleeping(b2BodyId id) {
  b2World *world = b2GetWorldFromId(b2Body_GetWorld(id));
  b2Body *body = b2GetBodyFullId(world, id);
  if (body->setIndex < b2_firstSleepingSet) return;
  int key = body->headContactKey;
  while (key != B2_NULL_INDEX) {
    b2Contact *c = b2Array_Get(world->contacts, key >> 1);
    key = c->edges[key & 1].nextKey;
    if (c->setIndex != body->setIndex) continue;
    b2ContactSim *cs = b2GetContactSim(world, c);
    b2Shape *sa = b2Array_Get(world->shapes, c->shapeIdA), *sb = b2Array_Get(world->shapes, c->shapeIdB);
    b2Body *ba = b2Array_Get(world->bodies, c->edges[0].bodyId), *bb = b2Array_Get(world->bodies, c->edges[1].bodyId);
    b2BodySim *ma = b2GetBodySim(world, ba), *mb = b2GetBodySim(world, bb);
    b2Vec2 oa = b2RotateVector(ma->transform.q, ma->localCenter), ob = b2RotateVector(mb->transform.q, mb->localCenter);
    b2ContactSim was = *cs;
    bool touching = b2UpdateContact(world, cs, sa, ma->transform, oa, sb, mb->transform, ob);
    if (touching) {
      for (int i = 0; i < cs->manifold.pointCount; i++) cs->manifold.points[i].baseSeparation = cs->manifold.points[i].separation;
      continue;
    }
    /* Moved out of a touch (tsoff-6c, incident tb2-sleeping-untouch). A sleeping set holds touching contacts only: the
       update above cleared the sim's touching flag and its points while the contact stayed in the set, still touching
       by its own flag, and the next wake put a contact without points into the solver's colors; when that pair met
       again Box2D added it to the colors a second time and its arrays went bad: "memory access out of bounds" some
       seconds later (Eggball on a layered gravity map with a pit, prediction putting a sleeping pile back each
       snapshot). So the contact is left as it was and the body's pile is woken instead: the next step's collision
       sees the touch end from where the body is now and takes the contact out of the colors, the islands and the
       touch events as for any awake body, and the ball falls from where it was put. The rest of the body's contacts
       are awake now too and need nothing here. */
    *cs = was;
    b2WakeBody(world, body);
    return;
  }
}
static void tbMapWorld(int b2index, int w) {
  if (b2index >= 0 && b2index < MAX_WORLDS) tbOfB2[b2index] = w;
}

#ifdef TB_TEE_PEEK
/* tee-floor builds only (server-rs/build.rs defines TB_TEE_PEEK with the crate's tee-floor feature; never in tb2.wasm,
   room_rs.wasm or a server build): body h's state as Box2D stores it, raw 32-bit words, for src/tb2tee.rs's compare
   with the floor (src/floor/peek.rs writes the same 46 words in the same order; tb2tee.rs STATE_NAMES names them).
   The rotation is the stored cosine and sine, never an angle. A body with no state (not awake) gives 0 for the state's
   words, as Box2D's getters answer. Flags: the bits that persist across steps (and the sim's isFast, which its next
   finalize reads); the transient ones (isSpeedCapped, hadTimeOfImpact), enlargeBulletBounds and dirtyMass are left out
   (peek.rs says why). Returns the word count, 0 for no body. */
#define TB_PEEK_N 46
EXPORT int tb_tee_body_state(int h, uint32_t *out) {
  if (h < 0) return 0;
  b2BodyId id = bodies.a[h];
  b2World *world = b2GetWorld(id.world0);
  b2Body *body = world->bodies.data + (id.index1 - 1);
  b2BodySim *sim = tbSimOf(world, body);
  b2BodyState *st = body->setIndex == b2_awakeSet ? world->solverSets.data[b2_awakeSet].bodyStates.data + body->localIndex : NULL;
  const uint32_t keep = b2_lockLinearX | b2_lockLinearY | b2_lockAngularZ | b2_isBullet | b2_allowFastRotation |
                        b2_dynamicFlag | b2_enableSleep | b2_bodyEnableContactRecycling;
  int n = 0;
#define TBW(x) do { float v_ = (x); memcpy(out + n, &v_, 4); n++; } while (0)
#define TBU(x) do { out[n] = (uint32_t)(x); n++; } while (0)
  TBW(sim->transform.p.x); TBW(sim->transform.p.y); TBW(sim->transform.q.c); TBW(sim->transform.q.s);
  TBW(sim->center.x); TBW(sim->center.y); TBW(sim->center0.x); TBW(sim->center0.y);
  TBW(sim->rotation0.c); TBW(sim->rotation0.s); TBW(sim->localCenter.x); TBW(sim->localCenter.y);
  TBW(sim->force.x); TBW(sim->force.y); TBW(sim->torque); TBW(sim->invMass); TBW(sim->invInertia);
  TBW(sim->minExtent); TBW(sim->maxExtent); TBW(sim->linearDamping); TBW(sim->angularDamping); TBW(sim->gravityScale);
  if (st) {
    TBW(st->linearVelocity.x); TBW(st->linearVelocity.y); TBW(st->angularVelocity);
    TBW(st->deltaPosition.x); TBW(st->deltaPosition.y); TBW(st->deltaRotation.c); TBW(st->deltaRotation.s);
    TBU(st->flags & keep);
  } else {
    for (int k = 0; k < 8; k++) TBU(0);
  }
  TBW(body->mass); TBW(body->inertia); TBW(body->sleepThreshold); TBW(body->sleepTime); TBW(body->safetyFactor);
  TBU(body->flags & keep); TBU(sim->flags & (keep | b2_isFast));
  TBU(body->type); TBU(body->setIndex < b2_firstSleepingSet ? body->setIndex : b2_firstSleepingSet);
  TBU(body->shapeCount); TBU(body->headContactKey); TBU(body->contactCount);
  TBW(bLin[h]); TBW(bAng[h]); TBW(bGs[h]); TBU(bRest[h]);
#undef TBW
#undef TBU
  return n == TB_PEEK_N ? n : -n;
}
/* joint handle h's state as Box2D stores it (b2Joint's set, colour, local index and collideConnected, then its b2JointSim
   with the revolute's or prismatic's part), raw 32-bit words, for src/tb2tee.rs's compare with the floor
   (src/floor/joint.rs peek writes the same 54 words; JNAMES names them). The sleeping sets read as 3. A prismatic
   joint has no axialMass: 0. Returns the word count, 0 for no joint. */
#include "joint.h"
#define TB_JPEEK_N 54
EXPORT int tb_tee_joint_state(int h, uint32_t *out) {
  if (h < 0 || h >= joints.n || joints.a[h].index1 <= 0) return 0;
  b2JointId id = joints.a[h];
  b2World *world = b2GetWorld(id.world0);
  b2Joint *joint = world->joints.data + (id.index1 - 1);
  b2JointSim *s = b2GetJointSim(world, joint);
  int n = 0;
#define TBW(x) do { float v_ = (x); memcpy(out + n, &v_, 4); n++; } while (0)
#define TBU(x) do { out[n] = (uint32_t)(x); n++; } while (0)
  TBU(s->type); TBU(joint->setIndex < b2_firstSleepingSet ? joint->setIndex : b2_firstSleepingSet);
  TBU(joint->colorIndex); TBU(joint->localIndex); TBU(joint->collideConnected);
  TBW(s->localFrameA.p.x); TBW(s->localFrameA.p.y); TBW(s->localFrameA.q.c); TBW(s->localFrameA.q.s);
  TBW(s->localFrameB.p.x); TBW(s->localFrameB.p.y); TBW(s->localFrameB.q.c); TBW(s->localFrameB.q.s);
  TBW(s->invMassA); TBW(s->invMassB); TBW(s->invIA); TBW(s->invIB); TBW(s->constraintHertz); TBW(s->constraintDampingRatio);
  TBW(s->constraintSoftness.biasRate); TBW(s->constraintSoftness.massScale); TBW(s->constraintSoftness.impulseScale);
  if (s->type == b2_revoluteJoint) {
    b2RevoluteJoint *r = &s->revoluteJoint;
    TBW(r->linearImpulse.x); TBW(r->linearImpulse.y); TBW(r->springImpulse); TBW(r->motorImpulse); TBW(r->lowerImpulse);
    TBW(r->upperImpulse); TBW(r->hertz); TBW(r->dampingRatio); TBW(r->targetAngle); TBW(r->maxMotorTorque);
    TBW(r->motorSpeed); TBW(r->lowerAngle); TBW(r->upperAngle); TBU(r->indexA); TBU(r->indexB);
    TBW(r->frameA.q.c); TBW(r->frameA.q.s); TBW(r->frameA.p.x); TBW(r->frameA.p.y);
    TBW(r->frameB.q.c); TBW(r->frameB.q.s); TBW(r->frameB.p.x); TBW(r->frameB.p.y);
    TBW(r->deltaCenter.x); TBW(r->deltaCenter.y); TBW(r->axialMass);
    TBW(r->springSoftness.biasRate); TBW(r->springSoftness.massScale); TBW(r->springSoftness.impulseScale);
    TBU(r->enableSpring); TBU(r->enableMotor); TBU(r->enableLimit);
  } else if (s->type == b2_prismaticJoint) {
    b2PrismaticJoint *r = &s->prismaticJoint;
    TBW(r->impulse.x); TBW(r->impulse.y); TBW(r->springImpulse); TBW(r->motorImpulse); TBW(r->lowerImpulse);
    TBW(r->upperImpulse); TBW(r->hertz); TBW(r->dampingRatio); TBW(r->targetTranslation); TBW(r->maxMotorForce);
    TBW(r->motorSpeed); TBW(r->lowerTranslation); TBW(r->upperTranslation); TBU(r->indexA); TBU(r->indexB);
    TBW(r->frameA.q.c); TBW(r->frameA.q.s); TBW(r->frameA.p.x); TBW(r->frameA.p.y);
    TBW(r->frameB.q.c); TBW(r->frameB.q.s); TBW(r->frameB.p.x); TBW(r->frameB.p.y);
    TBW(r->deltaCenter.x); TBW(r->deltaCenter.y); TBW(0.0f);
    TBW(r->springSoftness.biasRate); TBW(r->springSoftness.massScale); TBW(r->springSoftness.impulseScale);
    TBU(r->enableSpring); TBU(r->enableMotor); TBU(r->enableLimit);
  } else if (s->type == b2_weldJoint) {
    /* (the weld's words in the same 54: linearImpulse as impulse, angularImpulse as springImpulse, linear and angular
       hertz and damping ratio as hertz, dampingRatio, lower, upper, angularSpring as springSoftness; the rest 0) */
    b2WeldJoint *r = &s->weldJoint;
    TBW(r->linearImpulse.x); TBW(r->linearImpulse.y); TBW(r->angularImpulse); TBW(0.0f); TBW(0.0f);
    TBW(0.0f); TBW(r->linearHertz); TBW(r->linearDampingRatio); TBW(0.0f); TBW(0.0f);
    TBW(0.0f); TBW(r->angularHertz); TBW(r->angularDampingRatio); TBU(r->indexA); TBU(r->indexB);
    TBW(r->frameA.q.c); TBW(r->frameA.q.s); TBW(r->frameA.p.x); TBW(r->frameA.p.y);
    TBW(r->frameB.q.c); TBW(r->frameB.q.s); TBW(r->frameB.p.x); TBW(r->frameB.p.y);
    TBW(r->deltaCenter.x); TBW(r->deltaCenter.y); TBW(r->axialMass);
    TBW(r->angularSpring.biasRate); TBW(r->angularSpring.massScale); TBW(r->angularSpring.impulseScale);
    TBU(0); TBU(0); TBU(0);
  }
#undef TBW
#undef TBU
  return n == TB_JPEEK_N ? n : -n;
}
/* world w's proxy tree of body type t (0 static, 1 kinematic, 2 dynamic) as Box2D stores it, for the floor's tree
   compare (src/floor/tree.rs Tree::peek writes the same words): node end, proxy count, pair free list, proxy free list,
   dfs ordered, then per node below the end its flagIndex, height (a leaf's shape index), box words and parent. Returns
   the word count (0 when it would pass cap). */
#include "dynamic_tree.h"
EXPORT int tb_tee_tree_peek(int w, int t, uint32_t *out, int cap) {
  b2World *world = b2GetWorldFromId(worlds[w]);
  const b2DynamicTree *tr = world->broadPhase.trees + t;
  int n = 5 + 7 * tr->nodeEnd;
  if (n > cap) return 0;
  out[0] = (uint32_t)tr->nodeEnd; out[1] = (uint32_t)tr->proxyCount; out[2] = (uint32_t)tr->pairFreeList;
  out[3] = (uint32_t)tr->proxyFreeList; out[4] = tr->dfsOrdered ? 1u : 0u;
  for (int i = 0; i < tr->nodeEnd; i++) {
    const b2TreeNode *nd = tr->nodes + i;
    uint32_t *o = out + 5 + 7 * i;
    o[0] = nd->flagIndex; o[1] = (uint32_t)nd->height;
    memcpy(o + 2, &nd->aabb, 16);
    o[6] = (uint32_t)tr->parents[i];
  }
  return n;
}
/* world w's shapes' broad-phase state beside the trees, for the floor's compare (src/floor/tree.rs shapes_peek writes
   the same words): per live shape in id order 12 words: id, proxyKey, then for a shape with a proxy its aabb (the box
   b2SolveContinuous and the finalize store), world->fatAABBs[id] (read by b2UpdateContact's overlap test,
   physics_world.c 504, and by every finalize's contains test), its proxy's category bits (low word; tb2.c's
   filters are 32-bit) and leaf node, else 10 zero words (a shape without a proxy recomputes both boxes when its proxy is made).
   The moved marks live in the trees' flagIndex words (tb_tee_tree_peek). Returns the word count, -1 past cap. */
EXPORT int tb_tee_shapes_peek(int w, uint32_t *out, int cap) {
  b2World *world = b2GetWorldFromId(worlds[w]);
  int n = 0;
  for (int i = 0; i < world->shapes.count; i++) {
    const b2Shape *s = world->shapes.data + i;
    if (s->id != i) continue;
    if (n + 12 > cap) return -1;
    out[n++] = (uint32_t)i; out[n++] = (uint32_t)s->proxyKey;
    if (s->proxyKey == B2_NULL_INDEX) {
      for (int k = 0; k < 10; k++) out[n++] = 0;
      continue;
    }
    memcpy(out + n, &s->aabb, 16); n += 4;
    memcpy(out + n, world->fatAABBs.data + i, 16); n += 4;
    const b2DynamicTree *tr = world->broadPhase.trees + B2_PROXY_TYPE(s->proxyKey);
    out[n++] = (uint32_t)tr->proxies[B2_PROXY_ID(s->proxyKey)].categoryBits;
    out[n++] = (uint32_t)tr->proxies[B2_PROXY_ID(s->proxyKey)].node;
  }
  return n;
}
/* world w's constraint graph as stored (review floor-m3-01 R1 should-fix 3): the live contact count, then per live
   contact in id order its id, setIndex (the sleeping sets as one, as tb_tee_body_state), colorIndex and localIndex;
   then per graph colour its bodySet's set bits as a count and each body's tb2 handle (-1 for an id no live handle
   has), low to high by body id (the floor's sets hold its own handles: tb2tee.rs maps A's to B's and sorts both).
   The word count, -1 past cap. */
EXPORT int tb_tee_graph_peek(int w, uint32_t *out, int cap) {
  b2World *world = b2GetWorldFromId(worlds[w]);
  int n = 1, live = 0;
  if (cap < 1) return -1;
  for (int i = 0; i < world->contacts.count; i++) {
    const b2Contact *c = world->contacts.data + i;
    if (c->contactId != i) continue;
    if (n + 4 > cap) return -1;
    out[n++] = (uint32_t)i;
    out[n++] = (uint32_t)(c->setIndex < b2_firstSleepingSet ? c->setIndex : b2_firstSleepingSet);
    out[n++] = (uint32_t)c->colorIndex; out[n++] = (uint32_t)c->localIndex;
    live++;
  }
  out[0] = (uint32_t)live;
  int nb = world->bodies.count;
  int *ih = (int *)malloc(sizeof(int) * (nb > 0 ? nb : 1));
  for (int b = 0; b < nb; b++) ih[b] = -1;
  for (int h = 0; h < bodies.n; h++) {
    b2BodyId id = bodies.a[h];
    /* (a freed handle's slot may hold a free-list link, not an id: only an index1 in 1..nb is read) */
    if (id.index1 < 1 || id.index1 > nb || id.world0 != world->worldId) continue;
    if (world->bodies.data[id.index1 - 1].generation == id.generation) ih[id.index1 - 1] = h;
  }
  for (int k = 0; k < B2_GRAPH_COLOR_COUNT; k++) {
    const b2BitSet *bs = &world->constraintGraph.colors[k].bodySet;
    int at = n++;
    if (n > cap) { free(ih); return -1; }
    uint32_t m = 0;
    for (uint32_t b = 0; b < bs->blockCount; b++) {
      uint64_t word = bs->bits[b];
      for (int j = 0; j < 64; j++) {
        if (word & ((uint64_t)1 << j)) {
          uint32_t bid = b * 64 + (uint32_t)j;
          if (n + 1 > cap) { free(ih); return -1; }
          out[n++] = (uint32_t)(bid < (uint32_t)nb ? ih[bid] : -1); m++;
        }
      }
    }
    out[at] = m;
  }
  free(ih);
  return n;
}
#endif
