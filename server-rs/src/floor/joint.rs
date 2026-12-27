
use super::contact::{Contacts, IdPool, DYNAMIC_COLOR_COUNT, GRAPH_COLOR_COUNT, OVERFLOW_INDEX};
use super::island;
use super::math::*;
use super::{BodyType, Floor, Set, Softness, B2_PI, DYNAMIC_FLAG};
use std::collections::BTreeMap;

#[path = "prismatic.rs"]
mod prismatic;

/// types.h 611-622 b2JointType
pub const PRISMATIC: u32 = 5;
pub const REVOLUTE: u32 = 6;
/// b2_weldJoint (weld_joint.c; tb_joint_weld, buildpieces.rs bolts): added, not on the exact bar
pub const WELD: u32 = 7;
const AWAKE: i32 = 2;

/// joint.h b2JointEdge
#[derive(Clone, Copy, Debug)]
pub struct JEdge {
    pub body: i32,
    pub prev: i32,
    pub next: i32,
}
/// joint.h b2Joint (island id and index are island.rs's Isl::joint)
#[derive(Clone, Copy, Debug)]
pub struct Joint {
    pub id: i32,
    pub set: i32,
    pub color: i32,
    pub local: i32,
    pub edges: [JEdge; 2],
    pub ty: u32,
    pub collide: bool,
}
/// joint.h b2JointSim with the union's b2RevoluteJoint and b2PrismaticJoint (same names where both have them:
/// `impulse` is the revolute's linearImpulse and the prismatic's impulse, `target` targetAngle / targetTranslation,
/// `max_motor` maxMotorTorque / maxMotorForce, `lower`/`upper` the angles / translations; `axial_mass` revolute only)
#[derive(Clone, Copy, Debug, Default)]
pub struct JointSim {
    pub joint_id: i32,
    pub body_a: i32,
    pub body_b: i32,
    pub ty: u32,
    pub la_p: V2,
    pub la_q: Rot,
    pub lb_p: V2,
    pub lb_q: Rot,
    pub inv_mass_a: f32,
    pub inv_mass_b: f32,
    pub inv_i_a: f32,
    pub inv_i_b: f32,
    pub constraint_hertz: f32,
    pub constraint_damping_ratio: f32,
    pub constraint_softness: Softness,
    pub impulse: V2,
    pub spring_impulse: f32,
    pub motor_impulse: f32,
    pub lower_impulse: f32,
    pub upper_impulse: f32,
    pub hertz: f32,
    pub damping_ratio: f32,
    pub target: f32,
    pub max_motor: f32,
    pub motor_speed: f32,
    pub lower: f32,
    pub upper: f32,
    pub index_a: i32,
    pub index_b: i32,
    pub fa_q: Rot,
    pub fa_p: V2,
    pub fb_q: Rot,
    pub fb_p: V2,
    pub delta_center: V2,
    pub axial_mass: f32,
    /// b2WeldJoint angularImpulse (the weld's linearImpulse is `impulse`)
    pub angular_impulse: f32,
    pub spring_softness: Softness,
    pub enable_spring: bool,
    pub enable_motor: bool,
    pub enable_limit: bool,
}
/// a world's joints: b2World jointIdPool and joints, the constraint graph colours' jointSims, each body's
/// headJointKey and jointCount (b2Body; absent: -1, 0). The static, disabled and sleeping sets' jointSims are
/// island.rs's SleepSet::joints (sets 0, 1, 3 and up).
#[derive(Clone, Debug)]
pub struct Joints {
    pub ids: IdPool,
    pub joints: Vec<Option<Joint>>,
    pub colors: Vec<Vec<JointSim>>,
    pub head: BTreeMap<i32, (i32, i32)>,
}
impl Default for Joints {
    fn default() -> Joints {
        Joints { ids: IdPool::default(), joints: Vec::new(), colors: (0..GRAPH_COLOR_COUNT).map(|_| Vec::new()).collect(), head: BTreeMap::new() }
    }
}
fn head(j: &Joints, b: i32) -> (i32, i32) {
    j.head.get(&b).copied().unwrap_or((-1, 0))
}
fn cw(fl: &mut Floor, w: i32) -> &mut Contacts {
    &mut fl.worlds[w as usize].as_mut().unwrap().c
}
fn jt(fl: &Floor, w: i32, id: i32) -> Joint {
    fl.worlds[w as usize].as_ref().unwrap().c.j.joints[id as usize].unwrap()
}
fn jt_mut(c: &mut Contacts, id: i32) -> &mut Joint {
    c.j.joints[id as usize].as_mut().unwrap()
}
/// the C setIndex of a body: 0 static, 1 disabled, 2 awake, its sleeping set from 3
fn set_index(fl: &Floor, w: i32, h: i32) -> i32 {
    match fl.bodies.get(h).unwrap().set {
        Set::Static => 0,
        Set::Disabled => 1,
        Set::Awake => AWAKE,
        Set::Sleeping => fl.worlds[w as usize].as_ref().unwrap().c.isl.body.get(&h).map_or(-1, |b| b.set),
    }
}
/// joint.c 130-141 b2GetJointSim
pub fn sim_mut<'a>(c: &'a mut Contacts, j: &Joint) -> &'a mut JointSim {
    if j.set == AWAKE {
        &mut c.j.colors[j.color as usize][j.local as usize]
    } else {
        &mut c.isl.sets[j.set as usize].joints[j.local as usize]
    }
}

// ------------------------------------------------------------------ the constraint graph

/// constraint_graph.c 242-298 b2AssignJointColor
fn assign_color(c: &mut Contacts, a: i32, b: i32, ta: BodyType, tb: BodyType) -> usize {
    if ta == BodyType::Dynamic && tb == BodyType::Dynamic {
        for i in 0..DYNAMIC_COLOR_COUNT {
            let set = &mut c.colors[i].body_set;
            if set.contains(&a) || set.contains(&b) {
                continue;
            }
            set.insert(a);
            set.insert(b);
            return i;
        }
    } else if ta == BodyType::Dynamic {
        for i in (1..OVERFLOW_INDEX).rev() {
            let set = &mut c.colors[i].body_set;
            if set.contains(&a) {
                continue;
            }
            set.insert(a);
            return i;
        }
    } else if tb == BodyType::Dynamic {
        for i in (1..OVERFLOW_INDEX).rev() {
            let set = &mut c.colors[i].body_set;
            if set.contains(&b) {
                continue;
            }
            set.insert(b);
            return i;
        }
    }
    OVERFLOW_INDEX
}
/// constraint_graph.c 300-323 b2CreateJointInGraph / b2AddJointToGraph: the sim appended to its colour
fn add_to_graph(fl: &mut Floor, w: i32, id: i32, sim: JointSim) {
    let j = jt(fl, w, id);
    let (a, b) = (j.edges[0].body, j.edges[1].body);
    let (ta, tb) = (fl.bodies.get(a).unwrap().ty, fl.bodies.get(b).unwrap().ty);
    let c = cw(fl, w);
    let k = assign_color(c, a, b, ta, tb);
    c.j.colors[k].push(sim);
    let local = c.j.colors[k].len() as i32 - 1;
    let jm = jt_mut(c, id);
    jm.color = k as i32;
    jm.local = local;
}
/// constraint_graph.c 325-351 b2RemoveJointFromGraph
fn remove_from_graph(c: &mut Contacts, a: i32, b: i32, color: i32, local: i32) {
    let k = color as usize;
    if k != OVERFLOW_INDEX {
        c.colors[k].body_set.remove(&a);
        c.colors[k].body_set.remove(&b);
    }
    let l = local as usize;
    let last = c.j.colors[k].len() - 1;
    c.j.colors[k].swap_remove(l);
    if l != last {
        let moved = c.j.colors[k][l].joint_id;
        jt_mut(c, moved).local = local;
    }
}
/// a set's joint sim swap-removed (joint.c 868-878, solver_set.c b2TransferJoint 666-676)
fn remove_from_set(c: &mut Contacts, set: i32, local: i32) {
    let arr = &mut c.isl.sets[set as usize].joints;
    let l = local as usize;
    let last = arr.len() - 1;
    arr.swap_remove(l);
    if l != last {
        let moved = arr[l].joint_id;
        jt_mut(c, moved).local = local;
    }
}

// ------------------------------------------------------------------ create and destroy

/// joint.c 161-196 b2DestroyContactsBetweenBodies
fn destroy_contacts_between(fl: &mut Floor, w: i32, a: i32, b: i32) {
    let (ba, bb) = (fl.bodies.get(a).unwrap(), fl.bodies.get(b).unwrap());
    let (mut key, other) = if ba.contact_count < bb.contact_count { (ba.head_contact, b) } else { (bb.head_contact, a) };
    while key >= 0 {
        let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[(key >> 1) as usize].unwrap();
        let edge = (key & 1) as usize;
        key = ct.edges[edge].next;
        if ct.edges[edge ^ 1].body == other {
            super::contact::destroy_contact(fl, w, ct.id);
        }
    }
}

/// what b2CreateRevoluteJoint / b2CreatePrismaticJoint set from tb2.c's def (joint.c 604-703)
pub struct Def {
    pub ty: u32,
    pub la: (V2, Rot),
    pub lb: (V2, Rot),
    pub collide: bool,
    pub limit: bool,
    pub lo: f32,
    pub hi: f32,
    pub motor: bool,
    pub speed: f32,
    pub max_motor: f32,
}

/// joint.c 213-400 b2CreateJoint, then the type's own part (604-650 prismatic, 653-702 revolute); the joint id
pub fn create(fl: &mut Floor, w: i32, a: i32, b: i32, d: &Def) -> i32 {
    if !d.collide {
        destroy_contacts_between(fl, w, a, b);
    }
    let (sa, sb) = (set_index(fl, w, a), set_index(fl, w, b));
    let max_set = if sa > sb { sa } else { sb };
    let (ta, tb) = (fl.bodies.get(a).unwrap().ty, fl.bodies.get(b).unwrap().ty);
    let c = cw(fl, w);
    let id = c.j.ids.alloc();
    if id as usize == c.j.joints.len() {
        c.j.joints.push(None);
    }
    // 245-276 the edges, each at the head of its body's list
    let (ha, na) = head(&c.j, a);
    let key_a = id << 1;
    if ha != -1 {
        jt_mut(c, ha >> 1).edges[(ha & 1) as usize].prev = key_a;
    }
    c.j.head.insert(a, (key_a, na + 1));
    let (hb, nb) = head(&c.j, b);
    let key_b = (id << 1) | 1;
    if hb != -1 {
        jt_mut(c, hb >> 1).edges[(hb & 1) as usize].prev = key_b;
    }
    c.j.head.insert(b, (key_b, nb + 1));
    c.j.joints[id as usize] = Some(Joint {
        id,
        set: -1,
        color: -1,
        local: -1,
        edges: [JEdge { body: a, prev: -1, next: ha }, JEdge { body: b, prev: -1, next: hb }],
        ty: d.ty,
        collide: d.collide,
    });
    let sim0 = JointSim { joint_id: id, body_a: a, body_b: b, ..JointSim::default() };
    // 278-361 the sim's set
    if sa == 1 || sb == 1 {
        fl.unimplemented("joint on a disabled body");
        put_in_set(cw(fl, w), id, 1, sim0);
    } else if ta != BodyType::Dynamic && tb != BodyType::Dynamic {
        put_in_set(cw(fl, w), id, 0, sim0);
    } else if sa == AWAKE || sb == AWAKE {
        if max_set >= 3 {
            island::wake_set(fl, w, max_set);
        }
        jt_mut(cw(fl, w), id).set = AWAKE;
        add_to_graph(fl, w, id, sim0);
    } else {
        if sa != sb && sa >= 3 && sb >= 3 {
            fl.unimplemented("joint between two sleeping sets");
        }
        put_in_set(cw(fl, w), id, max_set, sim0);
    }
    let c = cw(fl, w);
    let j = *c.j.joints[id as usize].as_ref().unwrap();
    let s = sim_mut(c, &j);
    s.la_p = d.la.0;
    s.la_q = d.la.1;
    s.lb_p = d.lb.0;
    s.lb_q = d.lb.1;
    s.ty = d.ty;
    // joint.c 23-34 b2DefaultJointDef: constraintHertz 60, constraintDampingRatio 2 (this checkout)
    s.constraint_hertz = 60.0;
    s.constraint_damping_ratio = 2.0;
    s.constraint_softness = Softness { bias_rate: 0.0, mass_scale: 1.0, impulse_scale: 0.0 };
    // the type's part: the union zeroed (b2RevoluteJoint empty = { 0 } / (b2PrismaticJoint){ 0 }), then the def
    s.impulse = V2_ZERO;
    s.spring_impulse = 0.0;
    s.motor_impulse = 0.0;
    s.lower_impulse = 0.0;
    s.upper_impulse = 0.0;
    s.index_a = 0;
    s.index_b = 0;
    s.fa_q = Rot::default();
    s.fa_p = V2_ZERO;
    s.fb_q = Rot::default();
    s.fb_p = V2_ZERO;
    s.delta_center = V2_ZERO;
    s.axial_mass = 0.0;
    s.angular_impulse = 0.0;
    s.spring_softness = Softness::default();
    s.hertz = 0.0;
    s.damping_ratio = 0.0;
    s.max_motor = d.max_motor;
    s.motor_speed = d.speed;
    s.enable_spring = false;
    s.enable_limit = d.limit;
    s.enable_motor = d.motor;
    let lower = min_f(d.lo, d.hi);
    let upper = max_f(d.lo, d.hi);
    if d.ty == REVOLUTE {
        // 682-688 (targetAngle 0 clamped to [-pi, pi] is 0)
        s.target = clamp_f(0.0, -B2_PI, B2_PI);
        s.lower = clamp_f(lower, -0.99 * B2_PI, 0.99 * B2_PI);
        s.upper = clamp_f(upper, -0.99 * B2_PI, 0.99 * B2_PI);
    } else {
        s.target = 0.0;
        s.lower = lower;
        s.upper = upper;
    }
    // 389-393: into the island graph (not for the static or disabled set)
    if j.set > 1 {
        link_joint(fl, w, id);
    }
    id
}
fn put_in_set(c: &mut Contacts, id: i32, set: i32, sim: JointSim) {
    let local = c.isl.sets[set as usize].joints.len() as i32;
    c.isl.sets[set as usize].joints.push(sim);
    let j = jt_mut(c, id);
    j.set = set;
    j.local = local;
}
/// b2ClampFloat (math_functions.h): `a < lower ? lower : ( a > upper ? upper : a )`
pub fn clamp_f(a: f32, lower: f32, upper: f32) -> f32 {
    if a < lower {
        lower
    } else if a > upper {
        upper
    } else {
        a
    }
}
/// island.c 283-309 b2LinkJoint
fn link_joint(fl: &mut Floor, w: i32, id: i32) {
    let j = jt(fl, w, id);
    let (a, b) = (j.edges[0].body, j.edges[1].body);
    let (sa, sb) = (set_index(fl, w, a), set_index(fl, w, b));
    if sa == AWAKE && sb >= 3 {
        island::wake_set(fl, w, sb);
    } else if sb == AWAKE && sa >= 3 {
        island::wake_set(fl, w, sa);
    }
    let isl = &mut cw(fl, w).isl;
    let (ia, ib) = (isl.of_body(a).0, isl.of_body(b).0);
    let fin = island::merge_islands(isl, ia, ib);
    island::add_joint_to_island(isl, fin, id, a, b);
}

/// joint.c 790-892 b2DestroyJointInternal
pub fn destroy(fl: &mut Floor, w: i32, id: i32) {
    let j = jt(fl, w, id);
    let c = cw(fl, w);
    for k in 0..2 {
        let e = j.edges[k];
        if e.prev != -1 {
            jt_mut(c, e.prev >> 1).edges[(e.prev & 1) as usize].next = e.next;
        }
        if e.next != -1 {
            jt_mut(c, e.next >> 1).edges[(e.next & 1) as usize].prev = e.prev;
        }
        let key = (id << 1) | k as i32;
        let (h, n) = head(&c.j, e.body);
        c.j.head.insert(e.body, (if h == key { e.next } else { h }, n - 1));
    }
    if c.isl.joint_of(id).island != -1 {
        island::unlink_joint(&mut c.isl, id);
    }
    if j.set == AWAKE {
        remove_from_graph(c, j.edges[0].body, j.edges[1].body, j.color, j.local);
    } else {
        remove_from_set(c, j.set, j.local);
    }
    c.j.joints[id as usize] = None;
    c.j.ids.free_id(id);
    island::wake_body(fl, j.edges[0].body);
    island::wake_body(fl, j.edges[1].body);
}
/// body.c 358-370 (b2DestroyBody): the body's joints destroyed, head first; their ids, in that order
pub fn body_joints(fl: &Floor, w: i32, h: i32) -> Vec<i32> {
    let c = &fl.worlds[w as usize].as_ref().unwrap().c;
    let mut out = Vec::new();
    let mut key = head(&c.j, h).0;
    while key != -1 {
        out.push(key >> 1);
        key = c.j.joints[(key >> 1) as usize].unwrap().edges[(key & 1) as usize].next;
    }
    out
}
pub fn joint_count(fl: &Floor, w: i32, h: i32) -> i32 {
    head(&fl.worlds[w as usize].as_ref().unwrap().c.j, h).1
}
/// body.c 2140-2173 b2ShouldBodiesCollide's joint part (the type test is the caller's)
pub fn joints_allow(fl: &Floor, w: i32, a: i32, b: i32) -> bool {
    let j = &fl.worlds[w as usize].as_ref().unwrap().c.j;
    let (ha, na) = head(j, a);
    let (hb, nb) = head(j, b);
    let (mut key, other) = if na < nb { (ha, b) } else { (hb, a) };
    while key != -1 {
        let jt = j.joints[(key >> 1) as usize].unwrap();
        let e = (key & 1) as usize;
        if !jt.collide && jt.edges[e ^ 1].body == other {
            return false;
        }
        key = jt.edges[e].next;
    }
    true
}

// ------------------------------------------------------------------ sleep and wake (solver_set.c)

/// solver_set.c 378-421 (b2TrySleepIsland): the island's joints out of the graph into sleeping set s, island order
pub fn sleep_joints(c: &mut Contacts, links: &[island::JLink], s: i32) {
    for link in links {
        let j = *c.j.joints[link.joint as usize].as_ref().unwrap();
        let sim = c.j.colors[j.color as usize][j.local as usize];
        if j.color as usize != OVERFLOW_INDEX {
            c.colors[j.color as usize].body_set.remove(&j.edges[0].body);
            c.colors[j.color as usize].body_set.remove(&j.edges[1].body);
        }
        let sleep_index = c.isl.sets[s as usize].joints.len() as i32;
        c.isl.sets[s as usize].joints.push(sim);
        let k = j.color as usize;
        let l = j.local as usize;
        let last = c.j.colors[k].len() - 1;
        c.j.colors[k].swap_remove(l);
        if l != last {
            let moved = c.j.colors[k][l].joint_id;
            jt_mut(c, moved).local = j.local;
        }
        let jm = jt_mut(c, link.joint);
        jm.set = s;
        jm.color = -1;
        jm.local = sleep_index;
    }
}
/// solver_set.c 145-157 (b2WakeSolverSet): a waking set's joints into the graph, in the set's order
pub fn wake_joints(fl: &mut Floor, w: i32, sims: &[JointSim]) {
    for sim in sims {
        jt_mut(cw(fl, w), sim.joint_id).set = AWAKE;
        add_to_graph(fl, w, sim.joint_id, *sim);
    }
}

// ------------------------------------------------------------------ the solver

pub struct Ctx {
    pub h: f32,
    pub inv_h: f32,
    pub warm: bool,
}
/// b2BodyState as a joint reads it; `dynamic`: written back (b2_dynamicFlag); a body not awake is the identity state
#[derive(Clone, Copy)]
struct St {
    v: V2,
    w: f32,
    dp: V2,
    dq: Rot,
    dynamic: bool,
}
const DUMMY: St = St { v: V2_ZERO, w: 0.0, dp: V2_ZERO, dq: ROT_IDENTITY, dynamic: false };
fn state(fl: &Floor, h: i32, index: i32) -> St {
    if index == -1 {
        return DUMMY;
    }
    let b = fl.bodies.get(h).unwrap();
    St { v: b.v, w: b.w, dp: b.dp, dq: b.dq, dynamic: b.flags & DYNAMIC_FLAG != 0 }
}
fn put(fl: &mut Floor, h: i32, st: &St, v: V2, w: f32) {
    if st.dynamic {
        let b = fl.bodies.get_mut(h).unwrap();
        b.v = v;
        b.w = w;
    }
}
/// b2MulSub: a - s * b
fn mul_sub(a: V2, s: f32, b: V2) -> V2 {
    v2(a.x - s * b.x, a.y - s * b.y)
}
/// b2InvMulRot (math_functions.h 419-429)
fn inv_mul_rot(a: Rot, b: Rot) -> Rot {
    Rot { s: a.c * b.s - a.s * b.c, c: a.c * b.c + a.s * b.s }
}
/// b2Solve22 (math_functions.h 648-658), K given as cx.x, cy.x, cx.y, cy.y
fn solve22(a11: f32, a12: f32, a21: f32, a22: f32, b: V2) -> V2 {
    let mut det = a11 * a22 - a12 * a21;
    if det != 0.0 {
        det = 1.0 / det;
    }
    v2(det * (a22 * b.x - a12 * b.y), det * (a11 * b.y - a21 * b.x))
}
/// b2Atan2 (math_functions.c 96-136), b2Rot_GetAngle
pub fn atan2_b2(y: f32, x: f32) -> f32 {
    if x == 0.0 && y == 0.0 {
        return 0.0;
    }
    let ax = abs_f(x);
    let ay = abs_f(y);
    let mx = max_f(ay, ax);
    let mn = min_f(ay, ax);
    let a = mn / mx;
    let s = a * a;
    let c = s * a;
    let q = s * s;
    let mut r = 0.024840285f32 * q + 0.18681418f32;
    let t = -0.094097948f32 * q - 0.33213072f32;
    r = r * s + t;
    r = r * c + a;
    if ay > ax {
        r = 1.57079637f32 - r;
    }
    if x < 0.0 {
        r = 3.14159274f32 - r;
    }
    if y < 0.0 {
        r = -r;
    }
    r
}

/// the colours' joint sims taken out for the step's solve (put back by `put_back` before the finalize)
pub fn take(fl: &mut Floor, w: i32) -> Vec<Vec<JointSim>> {
    cw(fl, w).j.colors.iter_mut().map(std::mem::take).collect()
}
pub fn put_back(fl: &mut Floor, w: i32, cols: Vec<Vec<JointSim>>) {
    cw(fl, w).j.colors = cols;
}
/// the body's index in the awake set (bodies' localIndex there), or -1 when it is not awake
fn awake_index(fl: &Floor, w: i32, h: i32) -> i32 {
    if fl.bodies.get(h).unwrap().set != Set::Awake {
        return -1;
    }
    fl.worlds[w as usize].as_ref().unwrap().awake.iter().position(|&x| x == h).map_or(-1, |k| k as i32)
}

/// b2GetJointSimCheckType: joint `id`'s sim wherever it lives (graph colour or solver set)
pub fn sim_of(fl: &mut Floor, w: i32, id: i32) -> &mut JointSim {
    let j = jt(fl, w, id);
    sim_mut(cw(fl, w), &j)
}

/// joint.c 1486-1532 b2PrepareJoint, for every sim of `sims` in order
pub fn prepare(fl: &Floor, w: i32, sims: &mut [JointSim], ctx: &Ctx) {
    for s in sims.iter_mut() {
        let hertz = min_f(s.constraint_hertz, 0.25 * ctx.inv_h);
        s.constraint_softness = super::step::make_soft(hertz, s.constraint_damping_ratio, ctx.h);
        let (ba, bb) = (fl.bodies.get(s.body_a).unwrap(), fl.bodies.get(s.body_b).unwrap());
        // revolute_joint.c 246-310, prismatic_joint.c 306-362 (the same steps; axialMass revolute only)
        let (m_a, i_a, m_b, i_b) = (ba.inv_mass, ba.inv_inertia, bb.inv_mass, bb.inv_inertia);
        s.inv_mass_a = m_a;
        s.inv_mass_b = m_b;
        s.inv_i_a = i_a;
        s.inv_i_b = i_b;
        s.index_a = awake_index(fl, w, s.body_a);
        s.index_b = awake_index(fl, w, s.body_b);
        s.fa_q = mul_rot(ba.q, s.la_q);
        s.fa_p = rotate_vector(ba.q, sub(s.la_p, ba.local_center));
        s.fb_q = mul_rot(bb.q, s.lb_q);
        s.fb_p = rotate_vector(bb.q, sub(s.lb_p, bb.local_center));
        s.delta_center = sub_pos(bb.center, ba.center);
        if s.ty == REVOLUTE || s.ty == WELD {
            let k = i_a + i_b;
            s.axial_mass = if k > 0.0 { 1.0 / k } else { 0.0 };
        }
        s.spring_softness = super::step::make_soft(s.hertz, s.damping_ratio, ctx.h);
        if !ctx.warm {
            s.impulse = V2_ZERO;
            s.spring_impulse = 0.0;
            s.motor_impulse = 0.0;
            s.lower_impulse = 0.0;
            s.upper_impulse = 0.0;
            s.angular_impulse = 0.0;
        }
    }
}
/// joint.c 1534-1576 b2WarmStartJoint, every sim in order
pub fn warm_start(fl: &mut Floor, sims: &[JointSim]) {
    for s in sims {
        if s.ty == REVOLUTE {
            warm_revolute(fl, s);
        } else if s.ty == WELD {
            warm_weld(fl, s);
        } else {
            prismatic::warm(fl, s);
        }
    }
}
/// joint.c 1578-1620 b2SolveJoint, every sim in order
pub fn solve(fl: &mut Floor, sims: &mut [JointSim], ctx: &Ctx, use_bias: bool) {
    for s in sims.iter_mut() {
        if s.ty == REVOLUTE {
            solve_revolute(fl, s, ctx, use_bias);
        } else if s.ty == WELD {
            solve_weld(fl, s, use_bias);
        } else {
            prismatic::solve(fl, s, ctx, use_bias);
        }
    }
}

/// weld_joint.c b2WarmStartWeldJoint (linearImpulse is `impulse`)
fn warm_weld(fl: &mut Floor, j: &JointSim) {
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let r_a = rotate_vector(sa.dq, j.fa_p);
    let r_b = rotate_vector(sb.dq, j.fb_p);
    if sa.dynamic {
        let v = mul_sub(sa.v, m_a, j.impulse);
        let w = sa.w - i_a * (cross(r_a, j.impulse) + j.angular_impulse);
        put(fl, j.body_a, &sa, v, w);
    }
    if sb.dynamic {
        let v = mul_add(sb.v, m_b, j.impulse);
        let w = sb.w + i_b * (cross(r_b, j.impulse) + j.angular_impulse);
        put(fl, j.body_b, &sb, v, w);
    }
}
/// weld_joint.c b2SolveWeldJoint (B2_WELD_BLOCK_SOLVE 0: the angular constraint, then the linear one). tb2.c sets
/// linearHertz and angularHertz 0, so both springs are the joint's constraintSoftness (b2PrepareWeldJoint)
fn solve_weld(fl: &mut Floor, j: &mut JointSim, use_bias: bool) {
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let (mut v_a, mut w_a, mut v_b, mut w_b) = (sa.v, sa.w, sb.v, sb.w);
    let soft = j.constraint_softness;
    {
        let q_a = mul_rot(sa.dq, j.fa_q);
        let q_b = mul_rot(sb.dq, j.fb_q);
        let rel_q = inv_mul_rot(q_a, q_b);
        let joint_angle = atan2_b2(rel_q.s, rel_q.c);
        let (mut bias, mut mass_scale, mut impulse_scale) = (0.0f32, 1.0f32, 0.0f32);
        if use_bias {
            bias = soft.bias_rate * joint_angle;
            mass_scale = soft.mass_scale;
            impulse_scale = soft.impulse_scale;
        }
        let cdot = w_b - w_a;
        let impulse = -mass_scale * j.axial_mass * (cdot + bias) - impulse_scale * j.angular_impulse;
        j.angular_impulse += impulse;
        w_a -= i_a * impulse;
        w_b += i_b * impulse;
    }
    {
        let r_a = rotate_vector(sa.dq, j.fa_p);
        let r_b = rotate_vector(sb.dq, j.fb_p);
        let (mut bias, mut mass_scale, mut impulse_scale) = (V2_ZERO, 1.0f32, 0.0f32);
        if use_bias {
            let c = add(add(sub(sb.dp, sa.dp), sub(r_b, r_a)), j.delta_center);
            bias = v2(soft.bias_rate * c.x, soft.bias_rate * c.y);
            mass_scale = soft.mass_scale;
            impulse_scale = soft.impulse_scale;
        }
        let cdot = sub(add(v_b, cross_sv(w_b, r_b)), add(v_a, cross_sv(w_a, r_a)));
        let k11 = m_a + m_b + r_a.y * r_a.y * i_a + r_b.y * r_b.y * i_b;
        let k12 = -r_a.y * r_a.x * i_a - r_b.y * r_b.x * i_b;
        let k22 = m_a + m_b + r_a.x * r_a.x * i_a + r_b.x * r_b.x * i_b;
        let b = solve22(k11, k12, k12, k22, add(cdot, bias));
        let impulse = v2(-mass_scale * b.x - impulse_scale * j.impulse.x, -mass_scale * b.y - impulse_scale * j.impulse.y);
        j.impulse = add(j.impulse, impulse);
        v_a = mul_sub(v_a, m_a, impulse);
        w_a -= i_a * cross(r_a, impulse);
        v_b = mul_add(v_b, m_b, impulse);
        w_b += i_b * cross(r_b, impulse);
    }
    put(fl, j.body_a, &sa, v_a, w_a);
    put(fl, j.body_b, &sb, v_b, w_b);
}

/// revolute_joint.c 312-344 b2WarmStartRevoluteJoint
fn warm_revolute(fl: &mut Floor, j: &JointSim) {
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let r_a = rotate_vector(sa.dq, j.fa_p);
    let r_b = rotate_vector(sb.dq, j.fb_p);
    let axial_impulse = j.spring_impulse + j.motor_impulse + j.lower_impulse - j.upper_impulse;
    if sa.dynamic {
        let v = mul_sub(sa.v, m_a, j.impulse);
        let w = sa.w - i_a * (cross(r_a, j.impulse) + axial_impulse);
        put(fl, j.body_a, &sa, v, w);
    }
    if sb.dynamic {
        let v = mul_add(sb.v, m_b, j.impulse);
        let w = sb.w + i_b * (cross(r_b, j.impulse) + axial_impulse);
        put(fl, j.body_b, &sb, v, w);
    }
}

/// revolute_joint.c 346-530 b2SolveRevoluteJoint (the spring: never enabled through tb2.c)
fn solve_revolute(fl: &mut Floor, j: &mut JointSim, ctx: &Ctx, use_bias: bool) {
    let fault = fl.fault;
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let (mut v_a, mut w_a, mut v_b, mut w_b) = (sa.v, sa.w, sb.v, sb.w);
    let q_a = mul_rot(sa.dq, j.fa_q);
    let q_b = mul_rot(sb.dq, j.fb_q);
    let rel_q = inv_mul_rot(q_a, q_b);
    let r_a = rotate_vector(sa.dq, j.fa_p);
    let r_b = rotate_vector(sb.dq, j.fb_p);
    let linear_cdot = sub(add(v_b, cross_sv(w_b, r_b)), add(v_a, cross_sv(w_a, r_a)));
    let mut angular_cdot = w_b - w_a;
    let mut axial_impulse = 0.0f32;
    let k = i_a + i_b;
    let fixed_rotation = k == 0.0;
    // 389-403 the spring: enableSpring is never set through tb2.c (b2DefaultRevoluteJointDef false)
    if j.enable_motor && !fixed_rotation {
        let cdot = angular_cdot - j.motor_speed;
        let old_impulse = j.motor_impulse;
        let max_impulse = ctx.h * j.max_motor;
        let impulse = clamp_f(-j.axial_mass * cdot, -max_impulse - old_impulse, max_impulse - old_impulse);
        j.motor_impulse = old_impulse + impulse;
        angular_cdot += k * impulse;
        axial_impulse += impulse;
    }
    if j.enable_limit && !fixed_rotation {
        let joint_angle = atan2_b2(rel_q.s, rel_q.c);
        {
            let c = joint_angle - j.lower;
            let (mut bias, mut mass_scale, mut impulse_scale) = (0.0f32, 1.0f32, 0.0f32);
            if c > 0.0 {
                bias = c * ctx.inv_h;
            } else if use_bias {
                bias = j.constraint_softness.bias_rate * c;
                mass_scale = j.constraint_softness.mass_scale;
                impulse_scale = j.constraint_softness.impulse_scale;
            }
            let cdot = angular_cdot;
            let old_impulse = j.lower_impulse;
            let impulse = max_f(-mass_scale * j.axial_mass * (cdot + bias) - impulse_scale * old_impulse, -old_impulse);
            j.lower_impulse = old_impulse + impulse;
            angular_cdot += k * impulse;
            axial_impulse += impulse;
        }
        {
            let c = j.upper - joint_angle;
            let (mut bias, mut mass_scale, mut impulse_scale) = (0.0f32, 1.0f32, 0.0f32);
            if c > 0.0 {
                bias = c * ctx.inv_h;
            } else if use_bias {
                bias = j.constraint_softness.bias_rate * c;
                mass_scale = j.constraint_softness.mass_scale;
                impulse_scale = j.constraint_softness.impulse_scale;
            }
            let cdot = -angular_cdot;
            let old_impulse = j.upper_impulse;
            let impulse = max_f(-mass_scale * j.axial_mass * (cdot + bias) - impulse_scale * old_impulse, -old_impulse);
            j.upper_impulse = old_impulse + impulse;
            axial_impulse -= impulse;
        }
    }
    // 477-519 the point-to-point constraint
    {
        let cdot = mul_add(linear_cdot, axial_impulse, add(cross_sv(i_a, r_a), cross_sv(i_b, r_b)));
        let mut bias = V2_ZERO;
        let mut mass_scale = 1.0f32;
        let mut impulse_scale = 0.0f32;
        if use_bias {
            let dc_a = sa.dp;
            let dc_b = sb.dp;
            let separation = add(add(sub(dc_b, dc_a), sub(r_b, r_a)), j.delta_center);
            bias = mul_sv(j.constraint_softness.bias_rate, separation);
            mass_scale = j.constraint_softness.mass_scale;
            impulse_scale = j.constraint_softness.impulse_scale;
        }
        let mut kxx = m_a + m_b + r_a.y * r_a.y * i_a + r_b.y * r_b.y * i_b;
        if fault == 15 {
            // planted fault 15 (tests only): B's term of the first diagonal grouped the other way
            kxx = m_a + m_b + r_a.y * r_a.y * i_a + r_b.y * (r_b.y * i_b);
        }
        let kyx = -r_a.y * r_a.x * i_a - r_b.y * r_b.x * i_b;
        let kyy = m_a + m_b + r_a.x * r_a.x * i_a + r_b.x * r_b.x * i_b;
        let b = solve22(kxx, kyx, kyx, kyy, add(cdot, bias));
        let impulse = v2(-mass_scale * b.x - impulse_scale * j.impulse.x, -mass_scale * b.y - impulse_scale * j.impulse.y);
        j.impulse.x += impulse.x;
        j.impulse.y += impulse.y;
        v_a = mul_sub(v_a, m_a, impulse);
        w_a -= i_a * (cross(r_a, impulse) + axial_impulse);
        v_b = mul_add(v_b, m_b, impulse);
        w_b += i_b * (cross(r_b, impulse) + axial_impulse);
    }
    put(fl, j.body_a, &sa, v_a, w_a);
    put(fl, j.body_b, &sb, v_b, w_b);
}

// ------------------------------------------------------------------ the tee's compare (tb2.c tb_tee_joint_state)

/// the words tb2.c tb_tee_joint_state writes, in order
pub const JN: usize = 54;
pub const JNAMES: [&str; JN] = [
    "type", "setIndex", "colorIndex", "localIndex", "collideConnected",
    "localFrameA.p.x", "localFrameA.p.y", "localFrameA.q.c", "localFrameA.q.s",
    "localFrameB.p.x", "localFrameB.p.y", "localFrameB.q.c", "localFrameB.q.s",
    "invMassA", "invMassB", "invIA", "invIB", "constraintHertz", "constraintDampingRatio",
    "constraintSoftness.biasRate", "constraintSoftness.massScale", "constraintSoftness.impulseScale",
    "impulse.x", "impulse.y", "springImpulse", "motorImpulse", "lowerImpulse", "upperImpulse",
    "hertz", "dampingRatio", "target", "maxMotor", "motorSpeed", "lower", "upper", "indexA", "indexB",
    "frameA.q.c", "frameA.q.s", "frameA.p.x", "frameA.p.y", "frameB.q.c", "frameB.q.s", "frameB.p.x", "frameB.p.y",
    "deltaCenter.x", "deltaCenter.y", "axialMass",
    "springSoftness.biasRate", "springSoftness.massScale", "springSoftness.impulseScale",
    "enableSpring", "enableMotor", "enableLimit",
];
/// joint (w, id)'s words as tb2.c tb_tee_joint_state writes Box2D's
pub fn peek(fl: &Floor, w: i32, id: i32) -> [u32; JN] {
    let c = &fl.worlds[w as usize].as_ref().unwrap().c;
    let j = c.j.joints[id as usize].unwrap();
    let s = if j.set == AWAKE { c.j.colors[j.color as usize][j.local as usize] } else { c.isl.sets[j.set as usize].joints[j.local as usize] };
    let f = |x: f32| x.to_bits();
    let set = if j.set < 3 { j.set } else { 3 };
    let mut o = [
        s.ty, set as u32, j.color as u32, j.local as u32, j.collide as u32,
        f(s.la_p.x), f(s.la_p.y), f(s.la_q.c), f(s.la_q.s), f(s.lb_p.x), f(s.lb_p.y), f(s.lb_q.c), f(s.lb_q.s),
        f(s.inv_mass_a), f(s.inv_mass_b), f(s.inv_i_a), f(s.inv_i_b), f(s.constraint_hertz), f(s.constraint_damping_ratio),
        f(s.constraint_softness.bias_rate), f(s.constraint_softness.mass_scale), f(s.constraint_softness.impulse_scale),
        f(s.impulse.x), f(s.impulse.y), f(s.spring_impulse), f(s.motor_impulse), f(s.lower_impulse), f(s.upper_impulse),
        f(s.hertz), f(s.damping_ratio), f(s.target), f(s.max_motor), f(s.motor_speed), f(s.lower), f(s.upper),
        s.index_a as u32, s.index_b as u32,
        f(s.fa_q.c), f(s.fa_q.s), f(s.fa_p.x), f(s.fa_p.y), f(s.fb_q.c), f(s.fb_q.s), f(s.fb_p.x), f(s.fb_p.y),
        f(s.delta_center.x), f(s.delta_center.y), f(s.axial_mass),
        f(s.spring_softness.bias_rate), f(s.spring_softness.mass_scale), f(s.spring_softness.impulse_scale),
        s.enable_spring as u32, s.enable_motor as u32, s.enable_limit as u32,
    ];
    if s.ty == WELD {
        // (tb2.c's weld words: angularImpulse as springImpulse, linear and angular hertz and damping ratio 0 (tb_joint_weld),
        // the angular spring as springSoftness: hertz 0, so constraintSoftness, as solve_weld uses)
        let (z, cs) = (0.0f32.to_bits(), s.constraint_softness);
        o[24] = f(s.angular_impulse);
        for k in [25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 51, 52, 53] {
            o[k] = z;
        }
        (o[48], o[49], o[50]) = (f(cs.bias_rate), f(cs.mass_scale), f(cs.impulse_scale));
    }
    o
}
