import { Vec2 } from '../../shared/simData/geom';
import type { Shape, Vec2Value } from '../../shared/simData/geom';
import { castRay, type RayCallback } from './recRay';
/* (what page code may call on them: each class implements the leaf's interface, so a drift is a compile error) */
import type { BodyLike, BuildWorldLike, FixtureLike, JointLike } from '../../shared/simData/bodyLike';

type V = Vec2Value;
type BodyType = 'static' | 'kinematic' | 'dynamic';
type Listener = (...a: any[]) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
/* what the set path notes on a body (b2/world.ts LZ_*) */
const LZ_ON = 1, LZ_XF = 2, LZ_V = 4, LZ_W = 8;

const not = (name: string): never => {
  throw new Error(`rec world: ${name} is not carried`);
};
/* (a census's wrap: a test or a preload may set globalThis.__tbRecWrap to see every member read that is not here) */
const wrap = <T extends object>(o: T, kind: string): T => {
  const w = (globalThis as { __tbRecWrap?: <U extends object>(o: U, kind: string) => U }).__tbRecWrap;
  return w ? w(o, kind) : o;
};

interface RecBodyDef {
  type?: BodyType;
  position?: V;
  angle?: number;
  linearVelocity?: V;
  angularVelocity?: number;
  linearDamping?: number;
  angularDamping?: number;
  fixedRotation?: boolean;
  bullet?: boolean;
  gravityScale?: number;
  allowSleep?: boolean;
  awake?: boolean;
  active?: boolean;
  userData?: unknown;
}
interface RecFixtureDef {
  friction?: number;
  restitution?: number;
  density?: number;
  isSensor?: boolean;
  filterCategoryBits?: number;
  filterMaskBits?: number;
  filterGroupIndex?: number;
  userData?: unknown;
}
/* the world's options as B3World keeps them (b2/world.ts B3Options; physicsEngine.ts makes them; client.ts rpBase
   sends them to the predictor whole) */
interface RecOptions {
  dt: number;
  restitutionThreshold: number;
}

export class RecFixture implements FixtureLike {
  next: RecFixture | null = null;
  userData: unknown = null;
  friction: number;
  restitution: number;
  density: number;
  sensor: boolean;
  cat: number;
  mask: number;
  group: number;
  constructor(public body: RecBody, public shape: Shape, def: RecFixtureDef) {
    this.friction = def.friction ?? 0.2;
    this.restitution = def.restitution ?? 0;
    this.density = def.density ?? 0;
    this.sensor = !!def.isSensor;
    this.cat = def.filterCategoryBits ?? 1;
    this.mask = def.filterMaskBits ?? 0xffff;
    this.group = def.filterGroupIndex ?? 0;
    this.userData = def.userData ?? null;
    return wrap(this, 'fixture');
  }
  getBody() { return this.body; }
  getShape() { return this.shape; }
  getType() { return this.shape.getType(); }
  getNext() { return this.next; }
  getUserData() { return this.userData; }
  setUserData(u: unknown) { this.userData = u; }
  isSensor() { return this.sensor; }
  getDensity() { return this.density; }
  setDensity(d: number) { this.density = d; }
  getFriction() { return this.friction; }
  getRestitution() { return this.restitution; }
  setFriction(f: number) { this.friction = f; }
  setRestitution(r: number) { this.restitution = r; }
  getFilterCategoryBits() { return this.cat; }
  getFilterMaskBits() { return this.mask; }
  getFilterGroupIndex() { return this.group; }
  setFilterData(f: { groupIndex: number; categoryBits: number; maskBits: number }) {
    this.cat = f.categoryBits;
    this.mask = f.maskBits;
    this.group = f.groupIndex;
  }
  }

export class RecBody implements BodyLike {
  next: RecBody | null = null;
  prev: RecBody | null = null;
  fixtures: RecFixture | null = null;
    userData: unknown = null;
  type: BodyType;
  pos: Vec2;
  vel: Vec2;
  angle: number;
  w: number;
  linearDamping: number;
  angularDamping: number;
  gravityScale: number;
  fixedRotation: boolean;
  bullet: boolean;
  active: boolean;
  /* times setActive changed it (game/rustPredict.ts RsPred.rec reads it, as B3Body.flips) */
  flips = 0;
  /* (the set path, RecWorld.setSeen) */
  lzR = -1;
  lzS = 0;
  awake = true;
  allowSleep: boolean;
  mass = 0;
  inertia = 0;
  cx = 0;
  cy = 0;
  customMass = false;
  destroyed = false;
  /* (Box2D-only settings made while the world is built: kept, never read) */
  sleepThreshold = -1;
  restRule = false;
  constructor(public world: RecWorld, def: RecBodyDef) {
    this.type = def.type ?? 'static';
    this.pos = Vec2(def.position?.x ?? 0, def.position?.y ?? 0);
    this.vel = Vec2(def.linearVelocity?.x ?? 0, def.linearVelocity?.y ?? 0);
    this.angle = def.angle ?? 0;
    this.w = def.angularVelocity ?? 0;
    this.linearDamping = def.linearDamping ?? 0;
    this.angularDamping = def.angularDamping ?? 0;
    this.gravityScale = def.gravityScale ?? 1;
    this.fixedRotation = !!def.fixedRotation;
    this.bullet = !!def.bullet;
    this.active = def.active ?? true;
    this.allowSleep = def.allowSleep ?? true;
    this.userData = def.userData ?? null;
    return wrap(this, 'body');
  }
  getWorld() { return this.world; }
  getNext() { return this.next; }
  getUserData() { return this.userData; }
  setUserData(u: unknown) { this.userData = u; }
  getFixtureList() { return this.fixtures; }
  getContactList() { return null; }
  getType() { return this.type; }
  isStatic() { return this.type === 'static'; }
  isDynamic() { return this.type === 'dynamic'; }
  isKinematic() { return this.type === 'kinematic'; }
  setType(t: BodyType) {
    if (t === this.type) return;
    this.type = t;
    if (t === 'dynamic') this.resetMassData();
  }
  setStatic() { this.setType('static'); }
  setDynamic() { this.setType('dynamic'); }
  setKinematic() { this.setType('kinematic'); }
  getPosition() { return this.pos; }
  getLinearVelocity() { return this.vel; }
  getAngularVelocity() { return this.w; }
  getAngle() { return this.angle; }
  getTransform() {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return { p: this.pos, q: { c, s } };
  }
  getWorldCenter() {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return Vec2(this.pos.x + c * this.cx - s * this.cy, this.pos.y + s * this.cx + c * this.cy);
  }
  getLocalCenter() { return Vec2(this.cx, this.cy); }
  getLinearVelocityFromWorldPoint(p: V) {
    const c = this.getWorldCenter();
    return Vec2(this.vel.x - this.w * (p.y - c.y), this.vel.y + this.w * (p.x - c.x));
  }
  getLinearVelocityFromLocalPoint(p: V) { return this.getLinearVelocityFromWorldPoint(this.getWorldPoint(p)); }
  getWorldPoint(p: V) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return Vec2(this.pos.x + c * p.x - s * p.y, this.pos.y + s * p.x + c * p.y);
  }
  getLocalPoint(p: V) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle), dx = p.x - this.pos.x, dy = p.y - this.pos.y;
    return Vec2(c * dx + s * dy, -s * dx + c * dy);
  }
  getWorldVector(v: V) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return Vec2(c * v.x - s * v.y, s * v.x + c * v.y);
  }
  getLocalVector(v: V) {
    const c = Math.cos(this.angle), s = Math.sin(this.angle);
    return Vec2(c * v.x + s * v.y, -s * v.x + c * v.y);
  }
  /* The setters: B3Body's, lazy or not, less the call into Box2D (a lazy world only noted the body for it; a plain one
     sent it at once; neither changed what its getters return). The same early returns, and the same set path. */
  setPosition(p: V) { this.setTransform(p, this.angle); }
  setAngle(a: number) { this.setTransform(this.pos, a); }
  setTransform(p: V, angle: number) {
    if (p.x === this.pos.x && p.y === this.pos.y && angle === this.angle) return;
    if (this.world.lazy && this.world.setHook) this.world.setSeen(this, LZ_XF);
    this.pos.x = p.x;
    this.pos.y = p.y;
    this.angle = angle;
  }
  setLinearVelocity(v: V) {
    if (this.type === 'static' || (v.x === this.vel.x && v.y === this.vel.y)) return;
    if (this.world.lazy && this.world.setHook) this.world.setSeen(this, LZ_V);
    this.vel.x = v.x;
    this.vel.y = v.y;
    if (v.x || v.y) this.awake = true;
  }
  setAngularVelocity(w: number) {
    if (this.type === 'static' || w === this.w) return;
    if (this.world.lazy && this.world.setHook) this.world.setSeen(this, LZ_W);
    this.w = this.fixedRotation ? 0 : w;
  }
  applyLinearImpulse(_imp: V, _point: V, _wake = true) { not('applyLinearImpulse'); }
  applyAngularImpulse(_imp: number, _wake = true) { not('applyAngularImpulse'); }
  applyForce(_f: V, _point: V, _wake = true) { not('applyForce'); }
  applyForceToCenter(_f: V, _wake = true) { not('applyForceToCenter'); }
  applyTorque(_t: number, _wake = true) { not('applyTorque'); }
  getLinearDamping() { return this.linearDamping; }
  getAngularDamping() { return this.angularDamping; }
  setLinearDamping(c: number) { this.linearDamping = c; }
  setAngularDamping(c: number) { this.angularDamping = c; }
  getGravityScale() { return this.gravityScale; }
  setGravityScale(g: number) { this.gravityScale = g; }
  isFixedRotation() { return this.fixedRotation; }
  setFixedRotation(on: boolean) {
    this.fixedRotation = on;
    if (on) this.w = 0;
    this.resetMassData();
  }
  isBullet() { return this.bullet; }
  setBullet(on: boolean) { this.bullet = on; }
  /* (Box2D's own word on sleep: not kept) */
  isAwake(): boolean { return not('isAwake'); }
  setAwake(on: boolean) { this.awake = on; }
  isSleepingAllowed() { return this.allowSleep; }
  setSleepThreshold(v: number) { this.sleepThreshold = v; }
  setRestRule(on: boolean) { this.restRule = on; }
  setSleepingAllowed(on: boolean) { this.allowSleep = on; }
  isActive() { return this.active; }
  isEnabled() { return this.active; }
  setEnabled(on: boolean) { this.setActive(on); }
  setActive(on: boolean) {
    if (on === this.active) return;
    if (this.world.lazy && this.world.setHook) this.world.setSeen(this, LZ_ON, on);
    this.active = on;
    this.flips++;
  }
  getMass() { return this.mass; }
  getInertia() { return this.inertia + this.mass * (this.cx * this.cx + this.cy * this.cy); }
  getMassData(out?: { mass: number; center: V; I: number }) {
    const o = out ?? { mass: 0, center: Vec2(0, 0), I: 0 };
    o.mass = this.mass;
    o.center.x = this.cx;
    o.center.y = this.cy;
    o.I = this.getInertia();
    return o;
  }
  setMassData(m: { mass: number; center: V; I: number }) {
    if (this.type !== 'dynamic') return;
    this.customMass = true;
    this.applyMass(m.mass, m.center.x, m.center.y, m.I);
  }
  /* planck's own sums (Shape.computeMass) over the fixtures, as B3Body's */
  resetMassData() {
    this.customMass = false;
    if (this.type !== 'dynamic') {
      this.mass = this.inertia = this.cx = this.cy = 0;
      return;
    }
    let mass = 0, cx = 0, cy = 0, I = 0;
    const md = { mass: 0, center: Vec2(0, 0), I: 0 };
    for (let f = this.fixtures; f; f = f.next) {
      if (!f.density) continue;
      f.shape.computeMass(md, f.density);
      mass += md.mass;
      cx += md.center.x * md.mass;
      cy += md.center.y * md.mass;
      I += md.I;
    }
    if (mass > 0) {
      cx /= mass;
      cy /= mass;
    } else {
      mass = 1;
      I = 0;
    }
    this.applyMass(mass, cx, cy, I);
  }
  private applyMass(mass: number, cx: number, cy: number, Iorigin: number) {
    let Ic = this.fixedRotation ? 0 : Iorigin - mass * (cx * cx + cy * cy);
    if (Ic < 0) Ic = 0;
    this.mass = mass;
    this.cx = cx;
    this.cy = cy;
    this.inertia = Ic;
  }
  createFixture(a: Shape | (RecFixtureDef & { shape: Shape }), b?: number | RecFixtureDef) {
    let shape: Shape, def: RecFixtureDef;
    if ((a as { shape?: Shape }).shape && !(a as Shape).getType) {
      def = a as RecFixtureDef & { shape: Shape };
      shape = (a as { shape: Shape }).shape;
    } else {
      shape = a as Shape;
      def = typeof b === 'number' ? { density: b } : b ?? {};
    }
    const f = new RecFixture(this, shape, def);
    f.next = this.fixtures;
    this.fixtures = f;
    if (this.type === 'dynamic' && !this.customMass) this.resetMassData();
    return f;
  }
  destroyFixture(f: RecFixture) {
    let p: RecFixture | null = null;
    for (let q = this.fixtures; q; p = q, q = q.next) {
      if (q !== f) continue;
      if (p) p.next = q.next;
      else this.fixtures = q.next;
      break;
    }
    if (this.type === 'dynamic' && !this.customMass) this.resetMassData();
  }
}

/* a joint as made from planck's joint description (geom.ts RevoluteJoint, PrismaticJoint): its bodies and description;
   the motor as B3Joint keeps it (off until set, whatever the description says) */
class RecJoint implements JointLike {
  next: RecJoint | null = null;
  userData: unknown = null;
  private motor = { on: false, speed: 0, max: 0 };
  /* (the limits set after it is made: kept, never read) */
  limits: [number, number] | null = null;
  constructor(public world: RecWorld, public kind: 'revolute' | 'prismatic', public a: RecBody, public b: RecBody, public src: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    return wrap(this, 'joint');
  }
  getType() { return this.kind === 'revolute' ? 'revolute-joint' : 'prismatic-joint'; }
  getBodyA() { return this.a; }
  getBodyB() { return this.b; }
  getNext() { return this.next; }
  getUserData() { return this.userData; }
  setUserData(u: unknown) { this.userData = u; }
  getJointAngle(): number { return not('getJointAngle'); }
  getJointTranslation(): number { return not('getJointTranslation'); }
  enableMotor(on: boolean) { this.motor.on = on; }
  setMotorSpeed(s: number) { this.motor.speed = s; }
  getMotorSpeed() { return this.motor.speed; }
  setMaxMotorTorque(t: number) { this.motor.max = t; }
  setMaxMotorForce(t: number) { this.motor.max = t; }
  isMotorEnabled() { return this.motor.on; }
  }

export class RecWorld implements BuildWorldLike {
  /* (a record world: tests and the census tell it from a Box2D one by this) */
  readonly rec = true;
  dead = false;
  /* (B3World's: the kinds whose own contacts skip the pre-solve rules; physicsEngine.ts presolveAll clears it) */
  quiet = new Set(['pit']);
  /* lazy: B3World.setLazy's flag, which the set path below goes by (no module to write to either way) */
  lazy = false;
    readonly opt: RecOptions;
  gravity: Vec2;
  bodyList: RecBody | null = null;
  jointList: RecJoint | null = null;
  bodyCount = 0;
  listeners: Record<string, Listener[]> = {};
  constructor(gravity: V, opt: RecOptions) {
    this.opt = opt;
    this.gravity = Vec2(gravity.x ?? 0, gravity.y ?? 0);
    return wrap(this, 'world');
  }
  /* physicsEngine.ts setWorldMaker's maker (tests: the engine's createWorld making records, to compare with the page's) */
  static make(gravity: V, opt: RecOptions): RecWorld {
    return new RecWorld(gravity, opt);
  }
  destroy() {
    this.dead = true;
  }
  on(name: string, fn: Listener) {
    (this.listeners[name] ??= []).push(fn);
    return this;
  }
  off(name: string, fn: Listener) {
    const l = this.listeners[name];
    if (l) {
      const i = l.indexOf(fn);
      if (i >= 0) l.splice(i, 1);
    }
    return this;
  }
  private emit(name: string, a?: unknown, b?: unknown) {
    const l = this.listeners[name];
    if (l) for (let i = 0; i < l.length; i++) l[i](a, b);
  }
  /* The set path, B3World's line for line (b2/world.ts setHook; game/rustPredict.ts RsPred.sets): while lazy, the
     second set of the same kind on one body in a round (or its coming into play after another set) calls `setHook`
     first, so the predictor's world gets both states in order, and a new round starts. A predictor step ends the
     round (setRound). */
  setHook: (() => void) | null = null;
  private lzRound = 0;
  setRound() { this.lzRound++; }
  setSeen(b: RecBody, f: number, enabling = false) {
    if (b.lzR === this.lzRound) {
      if (b.lzS & f || (enabling && b.lzS)) {
        this.lzRound++;
        this.setHook!();
        b.lzR = this.lzRound;
        b.lzS = f;
      } else b.lzS |= f;
    } else {
      b.lzR = this.lzRound;
      b.lzS = f;
    }
  }
  setLazy(on: boolean) {
    this.lazy = on;
  }
  getGravity() { return this.gravity; }
  setGravity(g: V) {
    this.gravity.x = g.x;
    this.gravity.y = g.y;
  }
  getBodyList() { return this.bodyList; }
  getJointList() { return this.jointList; }
  /* (never a contact: nothing steps this world) */
  getContactList() { return null; }
  getBodyCount() { return this.bodyCount; }
  isLocked() { return false; }
      createBody(def: RecBodyDef = {}) {
    const type = def.type ?? 'static';
    const b = new RecBody(this, def);
    b.next = this.bodyList;
    if (this.bodyList) this.bodyList.prev = b;
    this.bodyList = b;
    this.bodyCount++;
    if (type === 'dynamic') b.resetMassData();
    return b;
  }
      destroyBody(b: RecBody) {
    if (b.destroyed) return;
    for (let j = this.jointList, p: RecJoint | null = null; j; ) {
      const nx = j.next;
      if (j.a === b || j.b === b) {
        if (p) p.next = nx;
        else this.jointList = nx;
      } else p = j;
      j = nx;
    }
    b.destroyed = true;
    if (b.prev) b.prev.next = b.next;
    else this.bodyList = b.next;
    if (b.next) b.next.prev = b.prev;
    this.bodyCount--;
    this.emit('remove-body', b);
  }
  createJoint(j: any) { // eslint-disable-line @typescript-eslint/no-explicit-any
    const a = j.m_bodyA as RecBody, b = j.m_bodyB as RecBody;
    let kind: 'revolute' | 'prismatic';
    if (j.getType?.() === 'prismatic-joint') kind = 'prismatic';
    else if (j.getType?.() === 'revolute-joint') kind = 'revolute';
    else throw new Error(`B3World: ${j.getType?.()} joints aren't ported yet`);
    const jt = new RecJoint(this, kind, a, b, j);
    jt.next = this.jointList;
    this.jointList = jt;
    return jt;
  }
    /* (Box2D only) */
  step(_dt: number, _vi?: number, _pi?: number) { not('step'); }
  /* Box2D's ray cast over the records (recRay.ts): your Dodgeball throw's and Dungeon bolt's start and reach */
  rayCast(p1: V, p2: V, cb: RayCallback) { castRay(this.bodyList, p1, p2, cb); }
  queryAABB(_aabb: unknown, _cb: unknown) { not('queryAABB'); }
  snapshot(): Uint8Array { return not('snapshot'); }
  restore(_img: Uint8Array): boolean { return not('restore'); }
  saveContacts(_b: RecBody): never { return not('saveContacts'); }
  loadContacts(_b: RecBody, _recs: unknown) { not('loadContacts'); }
  counters(): never { return not('counters'); }
  readAll() { not('readAll'); }
  readOne(_b: RecBody) { not('readOne'); }
}

