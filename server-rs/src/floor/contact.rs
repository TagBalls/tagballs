
use super::math::*;
use super::{BodyType, Floor, Geom, Set};
use std::collections::BTreeSet;

// contact.h 19-48
pub const C_TOUCHING: u32 = 0x1;
pub const C_ENABLE_EVENTS: u32 = 0x4;
pub const C_RECYCLE: u32 = 0x8;
pub const S_TOUCHING: u32 = 0x10000;
pub const S_DISJOINT: u32 = 0x20000;
pub const S_STARTED: u32 = 0x40000;
pub const S_STOPPED: u32 = 0x80000;
pub const S_PRESOLVE: u32 = 0x200000;
pub const S_REL_VALID: u32 = 0x400000;
/// constants.h (patch-box2d.sh) TB_SIM_RIGID, tb2.c TB_SIM_NOWARM
pub const TB_SIM_RIGID: u32 = 0x40000000;
pub const TB_SIM_NOWARM: u32 = 0x20000000;
/// constants.h 37, constraint_graph.h 20
pub const GRAPH_COLOR_COUNT: usize = 24;
pub const OVERFLOW_INDEX: usize = GRAPH_COLOR_COUNT - 1;
pub const DYNAMIC_COLOR_COUNT: usize = GRAPH_COLOR_COUNT - 4;
/// constants.h 71
const RECYCLE_COS_ANGLE: f32 = 0.98;
/// tb2.c 31-35, 124, 129-137, 140
const PS_ENABLE: i32 = 1;
const PS_FRICTION: i32 = 2;
const PS_RESTITUTION: i32 = 4;
const PS_TANGENT: i32 = 8;
const PS_KEEP_SPEC: i32 = 16;
const PS_RIGID: i32 = 32;
const PS_NO_WARM: i32 = 64;
const PS_NORMAL: i32 = 128;
/// build.rs TB_SPEC_FAST
pub const TB_SPEC_FAST: f32 = 32.0;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Aabb {
    pub lx: f32,
    pub ly: f32,
    pub ux: f32,
    pub uy: f32,
}
/// math_functions.h 661-669
pub fn aabb_contains(a: &Aabb, b: &Aabb) -> bool {
    a.lx <= b.lx && a.ly <= b.ly && b.ux <= a.ux && b.uy <= a.uy
}
/// math_functions.h 699-703 (simd.h b2OverlapV, the same test)
pub fn aabb_overlaps(a: &Aabb, b: &Aabb) -> bool {
    !(b.lx > a.ux || b.ly > a.uy || a.lx > b.ux || a.ly > b.uy)
}

/// id_pool.c b2AllocId / b2FreeId: the last freed first, else the next new id
#[derive(Clone, Debug, Default)]
pub struct IdPool {
    pub free: Vec<i32>,
    pub next: i32,
}
impl IdPool {
    pub fn alloc(&mut self) -> i32 {
        if let Some(id) = self.free.pop() {
            return id;
        }
        self.next += 1;
        self.next - 1
    }
    pub fn free_id(&mut self, id: i32) {
        self.free.push(id);
    }
    /// b2GetIdCount
    pub fn count(&self) -> i32 {
        self.next - self.free.len() as i32
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct ManifoldPoint {
    pub anchor_a: V2,
    pub anchor_b: V2,
    pub separation: f32,
    pub normal_impulse: f32,
    pub tangent_impulse: f32,
    pub total_normal_impulse: f32,
    pub normal_velocity: f32,
    pub base_separation: f32,
    pub id: u16,
    pub persisted: bool,
}
#[derive(Clone, Copy, Debug, Default)]
pub struct Manifold {
    pub normal: V2,
    pub rolling_impulse: f32,
    pub points: [ManifoldPoint; 2],
    pub point_count: i32,
}
/// b2ContactSim (contact.h), bodies by tb2 handle
#[derive(Clone, Copy, Debug, Default)]
pub struct ContactSim {
    pub contact_id: i32,
    pub body_a: i32,
    pub body_b: i32,
    pub shape_a: i32,
    pub shape_b: i32,
    pub inv_mass_a: f32,
    pub inv_i_a: f32,
    pub inv_mass_b: f32,
    pub inv_i_b: f32,
    pub manifold: Manifold,
    pub friction: f32,
    pub restitution: f32,
    pub rolling_resistance: f32,
    pub tangent_speed: f32,
    pub sim_flags: u32,
    pub cached_qa: Rot,
    pub cached_qb: Rot,
    pub cached_pose: (V2, Rot),
}
#[derive(Clone, Copy, Debug)]
pub struct Edge {
    pub body: i32,
    pub prev: i32,
    pub next: i32,
}
/// b2Contact (contact.h): set Awake or Disabled, color -1 when not in the graph
#[derive(Clone, Copy, Debug)]
pub struct Contact {
    pub id: i32,
    pub set: Set,
    pub color: i32,
    pub local: i32,
    pub shape_a: i32,
    pub shape_b: i32,
    pub flags: u32,
    pub edges: [Edge; 2],
}
#[derive(Clone, Debug, Default)]
pub struct Color {
    pub sims: Vec<ContactSim>,
    pub body_set: BTreeSet<i32>,
}
/// a world's contact state (b2World's id pools, contacts, constraint graph, awake and disabled contact sims, pair set)
/// and tb2.c's recolor memory (tbRc)
#[derive(Clone, Debug)]
pub struct Contacts {
    pub shape_ids: IdPool,
    pub contact_ids: IdPool,
    /// Box2D shape id -> tb2 shape handle (-1 free)
    pub shape_of: Vec<i32>,
    /// the world's shape handles, ascending (update_pairs walks them in the order a scan of the whole handle table gave
    /// them, without visiting other worlds' shapes)
    pub handles: Vec<i32>,
    pub moved_hint: bool,
    pub contacts: Vec<Option<Contact>>,
    pub colors: Vec<Color>,
    pub awake_sims: Vec<ContactSim>,
    pub disabled_sims: Vec<ContactSim>,
    pub pairs: BTreeSet<u64>,
    pub rc_ids: Vec<i32>,
    /// islands and sleeping sets (island.rs)
    pub isl: super::island::Isl,
    /// joints (joint.rs)
    pub j: super::joint::Joints,
}
impl Default for Contacts {
    fn default() -> Self {
        Contacts {
            shape_ids: IdPool::default(),
            contact_ids: IdPool::default(),
            shape_of: Vec::new(),
            handles: Vec::new(),
            moved_hint: false,
            contacts: Vec::new(),
            colors: (0..GRAPH_COLOR_COUNT).map(|_| Color::default()).collect(),
            awake_sims: Vec::new(),
            disabled_sims: Vec::new(),
            pairs: BTreeSet::new(),
            rc_ids: Vec::new(),
            isl: super::island::Isl::default(),
            j: super::joint::Joints::default(),
        }
    }
}
/// table.h 11
pub fn pair_key(k1: i32, k2: i32) -> u64 {
    if k1 < k2 {
        (k1 as u64) << 32 | k2 as u64
    } else {
        (k2 as u64) << 32 | k1 as u64
    }
}

// ------------------------------------------------------------------ shape boxes and proxies

pub(super) fn spec_of(fl: &Floor, s: &super::Shape) -> f32 {
    // constants.h 65 TB_SPEC_OF
    (if s.fast { TB_SPEC_FAST } else { 4.0 }) * fl.linear_slop()
}
/// geometry.c 397-439, 485-505 (single precision world: b2RoundDownFloat and b2RoundUpFloat are plain conversions)
pub fn fat_shape_aabb(g: &Geom, p: V2, q: Rot, extra: f32) -> Aabb {
    let tp = |l: V2| transform_world_point(p, q, l);
    match *g {
        Geom::Circle { c, r } => {
            let c = tp(c);
            let rr = r as f64 + extra as f64;
            Aabb { lx: (c.x as f64 - rr) as f32, ly: (c.y as f64 - rr) as f32, ux: (c.x as f64 + rr) as f32, uy: (c.y as f64 + rr) as f32 }
        }
        Geom::Capsule { c1, c2, r } => {
            let (v1, v2) = (tp(c1), tp(c2));
            let rr = r as f64 + extra as f64;
            fat_span(v1, v2, rr)
        }
        Geom::Segment { p1, p2 } => {
            let (v1, v2) = (tp(p1), tp(p2));
            fat_span(v1, v2, extra as f64)
        }
        Geom::Polygon(ref poly) => {
            let (lx, ly, ux, uy) = super::polygon::polygon_fat_aabb(poly, p, q, extra);
            Aabb { lx, ly, ux, uy }
        }
    }
}
fn fat_span(v1: V2, v2: V2, e: f64) -> Aabb {
    Aabb {
        lx: ((if v1.x < v2.x { v1.x } else { v2.x }) as f64 - e) as f32,
        ly: ((if v1.y < v2.y { v1.y } else { v2.y }) as f64 - e) as f32,
        ux: ((if v1.x > v2.x { v1.x } else { v2.x }) as f64 + e) as f32,
        uy: ((if v1.y > v2.y { v1.y } else { v2.y }) as f64 + e) as f32,
    }
}
/// shape.c 46-82 b2ComputeShapeMargin
pub fn shape_margin(g: &Geom, length_units: f32) -> f32 {
    let dist = |a: V2, b: V2| {
        let (dx, dy) = (b.x - a.x, b.y - a.y);
        (dx * dx + dy * dy).sqrt()
    };
    let margin = match *g {
        Geom::Capsule { c1, c2, r } => 0.5 * dist(c2, c1) + r,
        Geom::Circle { r, .. } => r,
        Geom::Segment { p1, p2 } => 0.5 * dist(p1, p2),
        Geom::Polygon(ref poly) => super::polygon::polygon_margin(poly),
    };
    min_f(0.05 * length_units, 0.125 * margin)
}
fn body_type_index(t: BodyType) -> i8 {
    match t {
        BodyType::Static => 0,
        BodyType::Kinematic => 1,
        BodyType::Dynamic => 2,
    }
}
/// shape.c 88-98 b2UpdateShapeAABBs
fn update_shape_aabbs(fl: &mut Floor, h: i32, proxy_type: i8) {
    let s = fl.shapes.get(h).unwrap();
    let b = fl.bodies.get(s.body).unwrap();
    let aabb = fat_shape_aabb(&s.geom, b.p, b.q, spec_of(fl, s));
    let margin = if proxy_type == 0 { 4.0 * fl.linear_slop() } else { s.margin };
    let s = fl.shapes.get_mut(h).unwrap();
    s.aabb = aabb;
    s.fat = Aabb { lx: aabb.lx - margin, ly: aabb.ly - margin, ux: aabb.ux + margin, uy: aabb.uy + margin };
}
/// the shape's world may now hold a moved mark (Contacts.moved_hint); every `moved = true` is followed by this
pub fn mark_moved(fl: &mut Floor, h: i32) {
    let Some(w) = fl.shapes.get(h).and_then(|s| fl.bodies.get(s.body)).map(|b| b.world) else { return };
    if let Some(Some(wd)) = fl.worlds.get_mut(w as usize) {
        wd.c.moved_hint = true;
    }
}
/// shape.c 1131-1142 b2CreateShapeProxy, broad_phase.c 54-61 (a static proxy is marked only when forced)
pub fn create_proxy(fl: &mut Floor, h: i32, force: bool) {
    let ty = fl.bodies.get(fl.shapes.get(h).unwrap().body).unwrap().ty;
    let t = body_type_index(ty);
    update_shape_aabbs(fl, h, t);
    let s = fl.shapes.get_mut(h).unwrap();
    s.proxy = t;
    s.moved = t != 0 || force;
    if t != 0 || force {
        mark_moved(fl, h);
    }
    super::tree::on_create(fl, h, force);
}
/// shape.c 1144-1150
pub fn destroy_proxy(fl: &mut Floor, h: i32) {
    if fl.shapes.get(h).is_some() {
        super::tree::on_destroy(fl, h);
    }
    if let Some(s) = fl.shapes.get_mut(h) {
        s.proxy = -1;
        s.moved = false;
    }
}
/// body.c 750-779 (b2Body_SetTransform's boxes, patch-box2d.sh: a static leaf moves, others enlarge in place) and
/// solver.c 703-747 (b2FinalizeBodiesTask's, b2BroadPhase_MarkProxyMoved): both mark the leaf moved
/// (`set_transform`: body.c's static MoveProxy or EnlargeProxy; else finalize's b2BroadPhase_MarkProxyMoved)
pub fn refresh_body_boxes(fl: &mut Floor, b: i32, set_transform: bool) {
    let Some(body) = fl.bodies.get(b) else { return };
    let (p, q) = (body.p, body.q);
    for h in body.shapes.clone() {
        let s = fl.shapes.get(h).unwrap();
        let aabb = fat_shape_aabb(&s.geom, p, q, spec_of(fl, s));
        let s = fl.shapes.get_mut(h).unwrap();
        s.aabb = aabb;
        if !aabb_contains(&s.fat, &aabb) {
            let m = s.margin;
            s.fat = Aabb { lx: aabb.lx - m, ly: aabb.ly - m, ux: aabb.ux + m, uy: aabb.uy + m };
            if s.proxy >= 0 {
                s.moved = true;
                let st = s.proxy == 0;
                mark_moved(fl, h);
                match (set_transform, st) {
                    (true, true) => super::tree::on_move(fl, h),
                    (true, false) => super::tree::on_enlarge(fl, h, false),
                    _ => super::tree::on_mark_moved(fl, h),
                }
            }
        }
    }
}
/// shape.c b2ResetProxy (b2Shape_SetFilter, shape.c 1458-1469)
pub fn reset_proxy(fl: &mut Floor, h: i32, destroy: bool) {
    let s = fl.shapes.get(h).unwrap();
    let (b, id) = (s.body, s.id);
    destroy_shape_contacts(fl, b, id);
    let s = fl.shapes.get(h).unwrap();
    let t = if s.proxy >= 0 { s.proxy } else { body_type_index(fl.bodies.get(b).unwrap().ty) };
    let had = s.proxy >= 0;
    update_shape_aabbs(fl, h, t);
    if had {
        // (destroy and create with forcePairCreation, or MoveProxy: either way a marked leaf)
        fl.shapes.get_mut(h).unwrap().moved = true;
        mark_moved(fl, h);
        if destroy {
            // shape.c 1427-1431: destroy, then create with forcePairCreation
            super::tree::on_destroy(fl, h);
            fl.shapes.get_mut(h).unwrap().proxy = t;
            super::tree::on_create(fl, h, true);
        } else {
            super::tree::on_move(fl, h);
        }
    }
}

// ------------------------------------------------------------------ contacts: create, destroy

fn cw(fl: &mut Floor, w: i32) -> &mut Contacts {
    &mut fl.worlds[w as usize].as_mut().unwrap().c
}
fn shape_handle(fl: &Floor, w: i32, id: i32) -> i32 {
    fl.worlds[w as usize].as_ref().unwrap().c.shape_of[id as usize]
}
/// the manifold function a pair has, and whether its order is the registry's (contact.c 174-214)
fn registry(a: &Geom, b: &Geom) -> Option<bool> {
    use Geom::*;
    match (a, b) {
        (Circle { .. }, Circle { .. }) => Some(true),
        (Circle { .. }, Capsule { .. }) | (Circle { .. }, Segment { .. }) | (Circle { .. }, Polygon(..)) => Some(false),
        (Capsule { .. }, Circle { .. }) | (Capsule { .. }, Capsule { .. }) => Some(true),
        // (contact.c 191: [capsule][polygon] is b2PolygonAndCapsuleManifold, primary false)
        (Capsule { .. }, Segment { .. }) | (Capsule { .. }, Polygon(..)) => Some(false),
        (Segment { .. }, Circle { .. }) | (Segment { .. }, Capsule { .. }) | (Segment { .. }, Polygon(..)) => Some(true),
        (Segment { .. }, Segment { .. }) => None,
        (Polygon(..), Segment { .. }) => Some(false),
        (Polygon(..), _) => Some(true),
    }
}
/// contact.c 222-393 b2CreateContact
fn create_contact(fl: &mut Floor, w: i32, ha: i32, hb: i32) {
    let (ga, gb) = (fl.shapes.get(ha).unwrap().geom, fl.shapes.get(hb).unwrap().geom);
    match registry(&ga, &gb) {
        None => return,
        Some(false) => return create_contact(fl, w, hb, ha),
        Some(true) => {}
    }
    let (sa, sb) = (fl.shapes.get(ha).unwrap().clone(), fl.shapes.get(hb).unwrap().clone());
    let (ba, bb) = (fl.bodies.get(sa.body).unwrap(), fl.bodies.get(sb.body).unwrap());
    let set = if ba.set == Set::Awake || bb.set == Set::Awake { Set::Awake } else { Set::Disabled };
    let recycle = ba.flags & super::ENABLE_CONTACT_RECYCLING != 0 && bb.flags & super::ENABLE_CONTACT_RECYCLING != 0;
    let (head_a, head_b) = (ba.head_contact, bb.head_contact);
    // contact.c 250-260: with no awake body (a sleeping one moved next to another sleeping or static one) it lives in
    // the disabled set until a wake moves it (island.rs wake_set)
    let c = cw(fl, w);
    let id = c.contact_ids.alloc();
    if id as usize == c.contacts.len() {
        c.contacts.push(None);
    }
    let mut flags = 0;
    if recycle {
        flags |= C_RECYCLE;
    }
    if sa.flags & 4 != 0 || sb.flags & 4 != 0 {
        flags |= C_ENABLE_EVENTS;
    }
    let local = if set == Set::Awake { c.awake_sims.len() } else { c.disabled_sims.len() } as i32;
    let key_a = id << 1;
    let key_b = (id << 1) | 1;
    c.contacts[id as usize] = Some(Contact {
        id,
        set,
        color: -1,
        local,
        shape_a: sa.id,
        shape_b: sb.id,
        flags,
        edges: [Edge { body: sa.body, prev: -1, next: head_a }, Edge { body: sb.body, prev: -1, next: head_b }],
    });
    if head_a >= 0 {
        c.contacts[(head_a >> 1) as usize].as_mut().unwrap().edges[(head_a & 1) as usize].prev = key_a;
    }
    fl.bodies.get_mut(sa.body).unwrap().head_contact = key_a;
    fl.bodies.get_mut(sa.body).unwrap().contact_count += 1;
    // (body B's head read after A's link: the same body never has both edges)
    let head_b = fl.bodies.get(sb.body).unwrap().head_contact;
    let c = cw(fl, w);
    c.contacts[id as usize].as_mut().unwrap().edges[1].next = head_b;
    if head_b >= 0 {
        c.contacts[(head_b >> 1) as usize].as_mut().unwrap().edges[(head_b & 1) as usize].prev = key_b;
    }
    fl.bodies.get_mut(sb.body).unwrap().head_contact = key_b;
    fl.bodies.get_mut(sb.body).unwrap().contact_count += 1;
    let mut sim = ContactSim {
        contact_id: id,
        body_a: sa.body,
        body_b: sb.body,
        shape_a: sa.id,
        shape_b: sb.id,
        friction: (sa.friction * sb.friction).sqrt(),
        restitution: max_f(sa.restitution, sb.restitution),
        tangent_speed: 0.0,
        sim_flags: flags,
        cached_qa: ROT_IDENTITY,
        cached_qb: ROT_IDENTITY,
        cached_pose: (V2_ZERO, ROT_IDENTITY),
        ..Default::default()
    };
    if sa.presolve || sb.presolve {
        sim.sim_flags |= S_PRESOLVE;
    }
    let c = cw(fl, w);
    c.pairs.insert(pair_key(sa.id, sb.id));
    if set == Set::Awake {
        c.awake_sims.push(sim);
    } else {
        c.disabled_sims.push(sim);
    }
}
/// swap-remove from a sim array, fixing the moved contact's local index (physics_world.c 652-663)
pub(crate) fn remove_sim(c: &mut Contacts, which: i32, local: i32) {
    let arr = match which {
        -2 => &mut c.awake_sims,
        -3 => &mut c.disabled_sims,
        k => &mut c.colors[k as usize].sims,
    };
    let l = local as usize;
    let last = arr.len() - 1;
    arr.swap_remove(l);
    if l != last {
        let moved = arr[l].contact_id;
        c.contacts[moved as usize].as_mut().unwrap().local = local;
    }
}
/// constraint_graph.c 210-232
pub(crate) fn remove_from_graph(c: &mut Contacts, ba: i32, bb: i32, color: i32, local: i32) {
    if color as usize != OVERFLOW_INDEX {
        c.colors[color as usize].body_set.remove(&ba);
        c.colors[color as usize].body_set.remove(&bb);
    }
    remove_sim(c, color, local);
}
/// contact.c 395-524 b2DestroyContact (events and islands aside; waking a sleeping body is counted where it matters)
pub fn destroy_contact(fl: &mut Floor, w: i32, id: i32) {
    let c = cw(fl, w);
    let ct = c.contacts[id as usize].unwrap();
    c.pairs.remove(&pair_key(ct.shape_a, ct.shape_b));
    for k in 0..2 {
        let e = ct.edges[k];
        if e.prev >= 0 {
            c.contacts[(e.prev >> 1) as usize].as_mut().unwrap().edges[(e.prev & 1) as usize].next = e.next;
        }
        if e.next >= 0 {
            c.contacts[(e.next >> 1) as usize].as_mut().unwrap().edges[(e.next & 1) as usize].prev = e.prev;
        }
    }
    // contact.c 484-488: out of its island first
    super::island::destroy_contact(c, id);
    if ct.color >= 0 {
        remove_from_graph(c, ct.edges[0].body, ct.edges[1].body, ct.color, ct.local);
    } else if ct.set == Set::Sleeping {
        super::island::remove_sleeping_sim(c, id, ct.local);
    } else {
        remove_sim(c, if ct.set == Set::Awake { -2 } else { -3 }, ct.local);
    }
    c.contacts[id as usize] = None;
    c.contact_ids.free_id(id);
    for k in 0..2 {
        let key = (id << 1) | k as i32;
        let b = fl.bodies.get_mut(ct.edges[k].body).unwrap();
        if b.head_contact == key {
            b.head_contact = ct.edges[k].next;
        }
        b.contact_count -= 1;
    }
    // contact.c 519-523: a touching contact's bodies woken
    if ct.flags & C_TOUCHING != 0 {
        for k in 0..2 {
            super::island::wake_body(fl, ct.edges[k].body);
        }
    }
}
/// body.c 156-169 b2DestroyBodyContacts
pub fn destroy_body_contacts(fl: &mut Floor, b: i32) {
    let w = fl.bodies.get(b).unwrap().world;
    let mut key = fl.bodies.get(b).unwrap().head_contact;
    while key >= 0 {
        let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[(key >> 1) as usize].unwrap();
        let next = ct.edges[(key & 1) as usize].next;
        destroy_contact(fl, w, key >> 1);
        key = next;
    }
}
/// shape.c b2DestroyShapeInternal's contact loop (and b2ResetProxy's)
pub fn destroy_shape_contacts(fl: &mut Floor, b: i32, shape_id: i32) {
    let w = fl.bodies.get(b).unwrap().world;
    let mut key = fl.bodies.get(b).unwrap().head_contact;
    while key >= 0 {
        let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[(key >> 1) as usize].unwrap();
        let next = ct.edges[(key & 1) as usize].next;
        if ct.shape_a == shape_id || ct.shape_b == shape_id {
            destroy_contact(fl, w, key >> 1);
        }
        key = next;
    }
}

// ------------------------------------------------------------------ the broad phase's pairs

/// broad_phase.c 594-683 b2UpdateBroadPhasePairs with b2FlushCandidatePairs' filter (140-249); see the module notes
pub fn update_pairs(fl: &mut Floor, w: i32) {
    let mut dynamic: Vec<i32> = Vec::new();
    let mut others: Vec<i32> = Vec::new();
    // (no shape of the world carries the mark: nothing to walk)
    if !fl.worlds[w as usize].as_ref().unwrap().c.moved_hint {
        return;
    }
    fl.worlds[w as usize].as_mut().unwrap().c.moved_hint = false;
    // (the moved shapes, as indices into dynamic and others)
    let mut moved_dyn: Vec<usize> = Vec::new();
    let mut moved_oth: Vec<usize> = Vec::new();
    for &h in &fl.worlds[w as usize].as_ref().unwrap().c.handles {
        let Some(s) = fl.shapes.get(h) else { continue };
        if s.proxy < 0 || fl.bodies.get(s.body).map_or(true, |b| b.world != w) {
            continue;
        }
        if s.proxy == 2 {
            if s.moved {
                moved_dyn.push(dynamic.len());
            }
            dynamic.push(h as i32);
        } else {
            if s.moved {
                moved_oth.push(others.len());
            }
            others.push(h as i32);
        }
    }
    if moved_dyn.is_empty() && moved_oth.is_empty() {
        return;
    }
    let mut cands: Vec<(i32, i32)> = Vec::new();
    for &i in &moved_dyn {
        let d = dynamic[i];
        let sd = fl.shapes.get(d).unwrap();
        for &o in &others {
            if aabb_overlaps(&sd.fat, &fl.shapes.get(o).unwrap().fat) {
                cands.push((d, o));
            }
        }
        for (j, &o) in dynamic.iter().enumerate() {
            let so = fl.shapes.get(o).unwrap();
            // (a pair of two moved dynamic shapes is taken from the earlier one's side)
            if j == i || (so.moved && j < i) {
                continue;
            }
            if aabb_overlaps(&sd.fat, &so.fat) {
                cands.push(if i < j { (d, o) } else { (o, d) });
            }
        }
    }
    for &k in &moved_oth {
        let o = others[k];
        let so = fl.shapes.get(o).unwrap();
        for &d in &dynamic {
            let sd = fl.shapes.get(d).unwrap();
            // (a moved dynamic shape's pairs with every other shape are taken above)
            if !sd.moved && aabb_overlaps(&sd.fat, &so.fat) {
                cands.push((d, o));
            }
        }
    }
    let mut keys: Vec<u64> = Vec::new();
    {
        let c = &fl.worlds[w as usize].as_ref().unwrap().c;
        for &(x, y) in &cands {
            let (sx, sy) = (fl.shapes.get(x).unwrap(), fl.shapes.get(y).unwrap());
            let key = pair_key(sx.id, sy.id);
            if c.pairs.contains(&key) || sx.body == sy.body || sx.flags & 1 != 0 || sy.flags & 1 != 0 {
                continue;
            }
            // shape.h 118-126 b2ShouldShapesCollide
            let ok = if sx.group == sy.group && sx.group != 0 { sx.group > 0 } else { sx.mask & sy.cat != 0 && sx.cat & sy.mask != 0 };
            if !ok || registry(&sx.geom, &sy.geom).is_none() {
                continue;
            }
            // body.c 2140-2173 b2ShouldBodiesCollide: a dynamic body, and no joint between them that keeps them apart
            let (bx, by) = (fl.bodies.get(sx.body).unwrap(), fl.bodies.get(sy.body).unwrap());
            if bx.ty != BodyType::Dynamic && by.ty != BodyType::Dynamic {
                continue;
            }
            if !super::joint::joints_allow(fl, w, sx.body, sy.body) {
                continue;
            }
            keys.push(key);
        }
    }
    // (b2RadixSortKeys: ascending; the floor's planted fault 4 creates them in the opposite order)
    insertion_sort_u64(&mut keys);
    if fl.fault == 4 {
        keys.reverse();
    }
    // (only the moved shapes carry the mark)
    for h in moved_dyn.iter().map(|&i| dynamic[i]).chain(moved_oth.iter().map(|&k| others[k])) {
        fl.shapes.get_mut(h).unwrap().moved = false;
    }
    for key in keys {
        let (ia, ib) = ((key >> 32) as i32, (key & 0xFFFF_FFFF) as i32);
        let (ha, hb) = (shape_handle(fl, w, ia), shape_handle(fl, w, ib));
        create_contact(fl, w, ha, hb);
    }
}
fn insertion_sort_u64(v: &mut [u64]) {
    for i in 1..v.len() {
        let t = v[i];
        let mut j = i;
        while j > 0 && v[j - 1] > t {
            v[j] = v[j - 1];
            j -= 1;
        }
        v[j] = t;
    }
}

// ------------------------------------------------------------------ narrow phase

/// manifold.c 72-117 b2CollideCapsuleAndCircle (and 1100-1104: a segment is a capsule of radius 0)
fn collide_capsule_circle(p1: V2, p2: V2, ra: f32, cb: V2, rb: f32, xq: Rot, xp: V2, spec: f32, fault: u32) -> Option<(V2, V2, f32)> {
    let pb = v2((xq.c * cb.x - xq.s * cb.y) + xp.x, (xq.s * cb.x + xq.c * cb.y) + xp.y);
    let e = sub(p2, p1);
    let s1 = dot(sub(pb, p1), e);
    let s2 = dot(sub(p2, pb), e);
    let pa = if s1 < 0.0 {
        p1
    } else if s2 < 0.0 {
        p2
    } else {
        let s = s1 / dot(e, e);
        mul_add(p1, s, e)
    };
    let d = sub(pb, pa);
    // math_functions.h 263-276 b2GetLengthAndNormalize
    let ls = d.x * d.x + d.y * d.y;
    let (distance, normal) = if ls > 1000.0 * f32::MIN_POSITIVE {
        let l = ls.sqrt();
        let s = 1.0 / l;
        (l, v2(s * d.x, s * d.y))
    } else {
        (0.0, V2_ZERO)
    };
    let mut separation = distance - ra - rb;
    if fault == 3 {
        // planted fault 3 (tests only): the radii summed first
        separation = distance - (ra + rb);
    }
    if separation > spec {
        return None;
    }
    let ca = mul_add(pa, ra, normal);
    let cbb = mul_add(pb, -rb, normal);
    // b2Lerp( cA, cB, 0.5 )
    let point = v2((1.0 - 0.5) * ca.x + 0.5 * cbb.x, (1.0 - 0.5) * ca.y + 0.5 * cbb.y);
    Some((normal, point, separation))
}

/// manifold.c 40-69 b2CollideCircles (this checkout: a local manifold in A's frame, xf = B relative to A)
fn collide_circles(ca: V2, ra: f32, cb: V2, rb: f32, xq: Rot, xp: V2, spec: f32, fault: u32) -> Option<(V2, V2, f32)> {
    let point_a = ca;
    // math_functions.h b2TransformPoint
    let point_b = v2((xq.c * cb.x - xq.s * cb.y) + xp.x, (xq.s * cb.x + xq.c * cb.y) + xp.y);
    let d = sub(point_b, point_a);
    // math_functions.h 263-276 b2GetLengthAndNormalize
    let ls = d.x * d.x + d.y * d.y;
    let (distance, normal) = if ls > 1000.0 * f32::MIN_POSITIVE {
        let l = ls.sqrt();
        let s = 1.0 / l;
        (l, v2(s * d.x, s * d.y))
    } else {
        (0.0, V2_ZERO)
    };
    let mut separation = distance - ra - rb;
    if fault == 5 {
        // planted fault 5 (tests only): the radii summed first in the circle-circle manifold
        separation = distance - (ra + rb);
    }
    if separation > spec {
        return None;
    }
    let c_a = mul_add(point_a, ra, normal);
    let c_b = mul_add(point_b, -rb, normal);
    // b2Lerp( cA, cB, 0.5 )
    let point = v2((1.0 - 0.5) * c_a.x + 0.5 * c_b.x, (1.0 - 0.5) * c_a.y + 0.5 * c_b.y);
    Some((normal, point, separation))
}

/// contact.c 542-700 b2UpdateContact, with tb2.c 141-183 tb_presolve where Box2D calls it
pub(crate) fn update_contact(fl: &mut Floor, w: i32, sim: &mut ContactSim, ta: (V2, Rot), off_a: V2, tb: (V2, Rot), off_b: V2) -> bool {
    let old = sim.manifold;
    let (ha, hb) = (shape_handle(fl, w, sim.shape_a), shape_handle(fl, w, sim.shape_b));
    let (sa, sb) = (fl.shapes.get(ha).unwrap().clone(), fl.shapes.get(hb).unwrap().clone());
    // math_functions.h 583-590 b2InvMulWorldTransforms
    let xq = Rot { s: ta.1.c * tb.1.s - ta.1.s * tb.1.c, c: ta.1.c * tb.1.c + ta.1.s * tb.1.s };
    let d = v2(tb.0.x - ta.0.x, tb.0.y - ta.0.y);
    let xp = v2(ta.1.c * d.x + ta.1.s * d.y, -ta.1.s * d.x + ta.1.c * d.y);
    // patch-box2d.sh: b2_tbSpecScale per pair
    let spec = (if sa.fast || sb.fast { TB_SPEC_FAST } else { 4.0 }) * fl.linear_slop();
    // (a polygon pair answers a whole local manifold: polygon.rs)
    let mut poly_local: Option<super::polygon::LocalManifold> = None;
    let local = match (sa.geom, sb.geom) {
        (Geom::Polygon(ref pa), Geom::Circle { c, r: rb }) => {
            poly_local = Some(super::polygon::collide_polygon_circle(pa, c, rb, xq, xp, spec, fl.fault));
            None
        }
        (Geom::Polygon(ref pa), Geom::Polygon(ref pb)) => {
            poly_local = Some(super::manifold_poly::collide_polygons(pa, pb, xq, xp, spec, fl.linear_slop()));
            None
        }
        (Geom::Polygon(ref pa), Geom::Capsule { c1, c2, r }) => {
            poly_local = Some(super::manifold_poly::collide_polygon_capsule(pa, c1, c2, r, xq, xp, spec, fl.linear_slop()));
            None
        }
        (Geom::Segment { p1, p2 }, Geom::Polygon(ref pb)) => {
            poly_local = Some(super::manifold_poly::collide_segment_polygon(p1, p2, pb, xq, xp, spec, fl.linear_slop()));
            None
        }
        (Geom::Capsule { c1, c2, r }, Geom::Circle { c, r: rb }) => collide_capsule_circle(c1, c2, r, c, rb, xq, xp, spec, fl.fault),
        (Geom::Segment { p1, p2 }, Geom::Circle { c, r: rb }) => collide_capsule_circle(p1, p2, 0.0, c, rb, xq, xp, spec, fl.fault),
        (Geom::Circle { c: ca, r: ra }, Geom::Circle { c, r: rb }) => collide_circles(ca, ra, c, rb, xq, xp, spec, fl.fault),
        _ => {
            fl.unimplemented("manifold other than circle against circle, capsule or segment");
            None
        }
    };
    sim.manifold = Manifold::default();
    if let Some(lm) = poly_local {
        // contact.c 558-570, every point of the local manifold
        sim.manifold.normal = rotate_vector(ta.1, lm.normal);
        sim.manifold.point_count = lm.count;
        let origin_delta = sub_pos(ta.0, tb.0);
        for i in 0..lm.count as usize {
            let mp = &mut sim.manifold.points[i];
            mp.anchor_a = rotate_vector(ta.1, lm.points[i].point);
            mp.anchor_b = add(mp.anchor_a, origin_delta);
            mp.separation = lm.points[i].separation;
            mp.id = lm.points[i].id;
        }
    }
    if let Some((n, p, sep)) = local {
        sim.manifold.normal = rotate_vector(ta.1, n);
        sim.manifold.point_count = 1;
        let origin_delta = sub_pos(ta.0, tb.0);
        let mp = &mut sim.manifold.points[0];
        mp.anchor_a = rotate_vector(ta.1, p);
        mp.anchor_b = add(mp.anchor_a, origin_delta);
        mp.separation = sep;
        mp.id = 0;
    }
    sim.friction = (sa.friction * sb.friction).sqrt();
    sim.restitution = max_f(sa.restitution, sb.restitution);
    sim.rolling_resistance = 0.0;
    sim.tangent_speed = sa.tangent_speed + sb.tangent_speed;
    let mut point_count = sim.manifold.point_count;
    let mut touching = point_count > 0;
    if touching && sim.sim_flags & S_PRESOLVE != 0 {
        presolve(fl, w, ha, hb, sim);
        point_count = sim.manifold.point_count;
        touching = point_count > 0;
        if !touching {
            sim.sim_flags &= !S_REL_VALID;
        }
    }
    if point_count > 0 {
        sim.manifold.rolling_impulse = old.rolling_impulse;
        for i in 0..point_count as usize {
            let mp2 = &mut sim.manifold.points[i];
            mp2.anchor_a = sub(mp2.anchor_a, off_a);
            mp2.anchor_b = sub(mp2.anchor_b, off_b);
            mp2.normal_impulse = 0.0;
            mp2.tangent_impulse = 0.0;
            mp2.total_normal_impulse = 0.0;
            mp2.normal_velocity = 0.0;
            mp2.persisted = false;
            for j in 0..old.point_count as usize {
                let mp1 = old.points[j];
                if mp1.id == mp2.id {
                    mp2.normal_impulse = mp1.normal_impulse;
                    mp2.tangent_impulse = mp1.tangent_impulse;
                    mp2.persisted = true;
                    break;
                }
            }
        }
    }
    if touching {
        sim.sim_flags |= S_TOUCHING;
    } else {
        sim.sim_flags &= !S_TOUCHING;
    }
    touching
}

/// tb2.c 141-183 tb_presolve: the manifold to the room's hook through the scratch, its answer into the contact
fn presolve(fl: &mut Floor, w: i32, ha: i32, hb: i32, sim: &mut ContactSim) {
    let ba = fl.shapes.get(ha).unwrap().body;
    let bbh = fl.shapes.get(hb).unwrap().body;
    let pa = fl.bodies.get(ba).unwrap().p;
    // (the floor's own scratch, M4 surface item 3: tb2.c's static one is A's)
    let scratch = super::scratch();
    let m = &mut sim.manifold;
    scratch[0] = m.normal.x;
    scratch[1] = m.normal.y;
    scratch[2] = m.point_count as f32;
    let mut i = 0;
    while i < m.point_count as usize && i < 2 {
        scratch[3 + i * 3] = pa.x + m.points[i].anchor_a.x;
        scratch[4 + i * 3] = pa.y + m.points[i].anchor_a.y;
        scratch[5 + i * 3] = m.points[i].separation;
        if fl.fault == 19 && i == 0 {
            // planted fault 19 (tests): the first point's separation not written into the floor's scratch
            scratch[5] = 0.0;
        }
        i += 1;
    }
    // (step.rs snap_check's drift steps, test only: the room is not asked, the contact kept as it is)
    let f = if fl.snaptest_busy { PS_ENABLE } else { crate::tb2::tb_js_presolve(w, ha, hb) };
    if f & PS_FRICTION != 0 {
        sim.friction = scratch[9];
    }
    if f & PS_RESTITUTION != 0 {
        sim.restitution = scratch[10];
    }
    if f & PS_TANGENT != 0 {
        sim.tangent_speed = scratch[11];
    }
    if f & PS_RIGID != 0 {
        sim.sim_flags |= TB_SIM_RIGID;
    } else {
        sim.sim_flags &= !TB_SIM_RIGID;
    }
    if f & PS_NO_WARM != 0 {
        sim.sim_flags |= TB_SIM_NOWARM;
    }
    let m = &mut sim.manifold;
    if f & PS_NORMAL != 0 && f & PS_ENABLE != 0 && m.point_count > 0 {
        let p = v2(scratch[14], scratch[15]);
        let ca = fl.bodies.get(ba).unwrap().center;
        let cb = fl.bodies.get(bbh).unwrap().center;
        m.normal = v2(scratch[12], scratch[13]);
        m.point_count = 1;
        let mp = &mut m.points[0];
        mp.anchor_a = v2(p.x - ca.x, p.y - ca.y);
        mp.anchor_b = v2(p.x - cb.x, p.y - cb.y);
        mp.separation = scratch[16];
        mp.base_separation = scratch[16];
    }
    let flags = fl.worlds[w as usize].as_ref().unwrap().tb_flags;
    if f & PS_ENABLE == 0 {
        m.point_count = 0;
    } else if flags & 1 != 0 && f & PS_KEEP_SPEC == 0 {
        let mut k = 0;
        for i in 0..m.point_count as usize {
            if m.points[i].separation > 0.0 {
                continue;
            }
            if k != i {
                m.points[k] = m.points[i];
            }
            k += 1;
        }
        m.point_count = k as i32;
    }
}

/// where a contact's sim lives: a colour (0..24), -2 the awake set's array
fn sim_ref(c: &mut Contacts, color: i32, local: i32) -> &mut ContactSim {
    if color >= 0 {
        &mut c.colors[color as usize].sims[local as usize]
    } else {
        &mut c.awake_sims[local as usize]
    }
}

/// physics_world.c 668-884 b2Collide with b2CollideTask (457-639): every graph contact by colour, then the awake
/// non-touching ones, in array order; then the state changes in contact id order
pub fn collide(fl: &mut Floor, w: i32) {
    let order: Vec<(i32, i32)> = {
        let c = &fl.worlds[w as usize].as_ref().unwrap().c;
        let mut o = Vec::new();
        for (k, col) in c.colors.iter().enumerate() {
            for i in 0..col.sims.len() {
                o.push((k as i32, i as i32));
            }
        }
        for i in 0..c.awake_sims.len() {
            o.push((-2, i as i32));
        }
        o
    };
    if order.is_empty() {
        return;
    }
    let ncap = fl.worlds[w as usize].as_ref().unwrap().c.contacts.len();
    let mut changed = vec![false; ncap];
    let recycle_distance = 10.0 * fl.linear_slop();
    let speculative = 4.0 * fl.linear_slop();
    let recycle_non_touching = min_f(recycle_distance, speculative);
    for (color, local) in order {
        let mut sim = *sim_ref(cw(fl, w), color, local);
        let (ha, hb) = (shape_handle(fl, w, sim.shape_a), shape_handle(fl, w, sim.shape_b));
        let (sa, sb) = (fl.shapes.get(ha).unwrap(), fl.shapes.get(hb).unwrap());
        if !aabb_overlaps(&sa.fat, &sb.fat) {
            sim.sim_flags |= S_DISJOINT;
            sim.sim_flags &= !S_TOUCHING;
            changed[sim.contact_id as usize] = true;
            *sim_ref(cw(fl, w), color, local) = sim;
            continue;
        }
        let was_touching = sim.sim_flags & S_TOUCHING != 0;
        let (ba, bb) = (fl.bodies.get(sa.body).unwrap(), fl.bodies.get(sb.body).unwrap());
        let ta = (ba.p, ba.q);
        let tb = (bb.p, bb.q);
        sim.inv_mass_a = ba.inv_mass;
        sim.inv_i_a = ba.inv_inertia;
        sim.inv_mass_b = bb.inv_mass;
        sim.inv_i_b = bb.inv_inertia;
        let (static_a, static_b) = (ba.set == Set::Static, bb.set == Set::Static);
        let (ext_a, ext_b) = (ba.max_extent, bb.max_extent);
        let (center_a, center_b) = (ba.center, bb.center);
        let (lc_a, lc_b) = (ba.local_center, bb.local_center);
        if recycle_distance > 0.0 && sim.sim_flags & S_REL_VALID != 0 && sim.sim_flags & C_RECYCLE != 0 {
            // physics_world.c 541-581
            let (cqa, cqb) = (sim.cached_qa, sim.cached_qb);
            let xfc = sim.cached_pose;
            let xq = Rot { s: ta.1.c * tb.1.s - ta.1.s * tb.1.c, c: ta.1.c * tb.1.c + ta.1.s * tb.1.s };
            let d = v2(tb.0.x - ta.0.x, tb.0.y - ta.0.y);
            let xp = v2(ta.1.c * d.x + ta.1.s * d.y, -ta.1.s * d.x + ta.1.c * d.y);
            let cos_a = ta.1.c * cqa.c + ta.1.s * cqa.s;
            let cos_b = tb.1.c * cqb.c + tb.1.s * cqb.s;
            let min_cos = min_f(cos_a, cos_b);
            let max_extent = max_f(if static_a { 0.0 } else { ext_a }, if static_b { 0.0 } else { ext_b });
            let (dx, dy) = (xfc.0.x - xp.x, xfc.0.y - xp.y);
            let distance = (dx * dx + dy * dy).sqrt();
            let qr_s = xq.c * xfc.1.s - xq.s * xfc.1.c;
            let tolerance = if was_touching { recycle_distance } else { recycle_non_touching };
            if min_cos > RECYCLE_COS_ANGLE && distance + max_extent * abs_f(qr_s) < tolerance {
                let dqa = mul_rot(ta.1, Rot { c: cqa.c, s: -cqa.s });
                let dqb = mul_rot(tb.1, Rot { c: cqb.c, s: -cqb.s });
                let normal = sim.manifold.normal;
                let dc = sub_pos(center_b, center_a);
                for i in 0..sim.manifold.point_count as usize {
                    let mp = &mut sim.manifold.points[i];
                    let ra = rotate_vector(dqa, mp.anchor_a);
                    let rb = rotate_vector(dqb, mp.anchor_b);
                    let dp = add(dc, sub(rb, ra));
                    mp.separation = mp.base_separation + dot(dp, normal);
                    mp.normal_velocity = 0.0;
                    mp.persisted = true;
                }
                *sim_ref(cw(fl, w), color, local) = sim;
                continue;
            }
        }
        sim.cached_qa = ta.1;
        sim.cached_qb = tb.1;
        let xq = Rot { s: ta.1.c * tb.1.s - ta.1.s * tb.1.c, c: ta.1.c * tb.1.c + ta.1.s * tb.1.s };
        let d = v2(tb.0.x - ta.0.x, tb.0.y - ta.0.y);
        sim.cached_pose = (v2(ta.1.c * d.x + ta.1.s * d.y, -ta.1.s * d.x + ta.1.c * d.y), xq);
        sim.sim_flags |= S_REL_VALID;
        let off_a = rotate_vector(ta.1, lc_a);
        let off_b = rotate_vector(tb.1, lc_b);
        let touching = update_contact(fl, w, &mut sim, ta, off_a, tb, off_b);
        if touching && !was_touching {
            sim.sim_flags |= S_STARTED;
            changed[sim.contact_id as usize] = true;
        } else if !touching && was_touching {
            sim.sim_flags |= S_STOPPED;
            changed[sim.contact_id as usize] = true;
        }
        if touching {
            for i in 0..sim.manifold.point_count as usize {
                sim.manifold.points[i].base_separation = sim.manifold.points[i].separation;
            }
        }
        *sim_ref(cw(fl, w), color, local) = sim;
    }
    for id in 0..ncap {
        if !changed[id] {
            continue;
        }
        let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[id].unwrap();
        let (color, local) = (ct.color, ct.local);
        let sim = *sim_ref(cw(fl, w), if color >= 0 { color } else { -2 }, local);
        if sim.sim_flags & S_DISJOINT != 0 {
            destroy_contact(fl, w, id as i32);
        } else if sim.sim_flags & S_STARTED != 0 {
            let c = cw(fl, w);
            c.contacts[id].as_mut().unwrap().flags |= C_TOUCHING;
            // physics_world.c 818-821: link first (it may wake a sleeping body; the awake sims only grow)
            super::island::link_contact(fl, w, id as i32);
            let c = cw(fl, w);
            let mut s = c.awake_sims[local as usize];
            s.sim_flags &= !S_STARTED;
            c.awake_sims[local as usize] = s;
            add_to_graph(fl, w, s);
            remove_sim(cw(fl, w), -2, local);
        } else if sim.sim_flags & S_STOPPED != 0 {
            let c = cw(fl, w);
            let mut s = sim;
            s.sim_flags &= !S_STOPPED;
            c.contacts[id].as_mut().unwrap().flags &= !C_TOUCHING;
            // physics_world.c 865
            super::island::unlink_contact(&mut c.isl, id as i32);
            let ctm = c.contacts[id].as_mut().unwrap();
            // b2AddNonTouchingContact (physics_world.c 641-650)
            ctm.color = -1;
            ctm.local = c.awake_sims.len() as i32;
            c.awake_sims.push(s);
            remove_from_graph(c, ct.edges[0].body, ct.edges[1].body, color, local);
        }
    }
}

/// constraint_graph.c 92-208 b2AddContactToGraph (B2_FORCE_OVERFLOW 0)
pub fn add_to_graph(fl: &mut Floor, w: i32, sim: ContactSim) {
    let id = sim.contact_id;
    let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[id as usize].unwrap();
    let (ia, ib) = (ct.edges[0].body, ct.edges[1].body);
    let (ba, bb) = (fl.bodies.get(ia).unwrap(), fl.bodies.get(ib).unwrap());
    let (ta, tb) = (ba.ty, bb.ty);
    let (ma, ja, mb, jb) = (ba.inv_mass, ba.inv_inertia, bb.inv_mass, bb.inv_inertia);
    // planted fault 6 (tests only): a dynamic pair's colour skips the body-set test, so every dynamic pair lands in
    // colour 0 and contacts sharing a body share a colour (the solve order changes)
    let fault6 = fl.fault == 6;
    // planted fault 14 (tests only): the colour-or-overflow decision one colour short for a dynamic pair (19 colours,
    // not B2_DYNAMIC_COLOR_COUNT 20): a pair whose first free colour is 19 goes to overflow
    let dynamic_colors = if fl.fault == 14 { DYNAMIC_COLOR_COUNT - 1 } else { DYNAMIC_COLOR_COUNT };
    // planted fault 17 (tests only): a static body's id also set in the colour's body set (Box2D sets the moving one's
    // alone, constraint_graph.c); no pair reads a static body's bit, so the bits stay the same: only the graph compare
    // (graph_peek) can see it
    let fault17 = fl.fault == 17;
    let c = cw(fl, w);
    let mut color = OVERFLOW_INDEX;
    if ta == BodyType::Dynamic && tb == BodyType::Dynamic {
        for i in 0..dynamic_colors {
            let set = &mut c.colors[i].body_set;
            if !fault6 && (set.contains(&ia) || set.contains(&ib)) {
                continue;
            }
            set.insert(ia);
            set.insert(ib);
            color = i;
            break;
        }
    } else if ta == BodyType::Dynamic || tb == BodyType::Dynamic {
        let x = if ta == BodyType::Dynamic { ia } else { ib };
        let mut i = OVERFLOW_INDEX - 1;
        while i >= 1 {
            let set = &mut c.colors[i].body_set;
            if !set.contains(&x) {
                set.insert(x);
                if fault17 {
                    set.insert(if ta == BodyType::Dynamic { ib } else { ia });
                }
                color = i;
                break;
            }
            i -= 1;
        }
    }
    let ctm = c.contacts[id as usize].as_mut().unwrap();
    ctm.color = color as i32;
    ctm.local = c.colors[color].sims.len() as i32;
    let mut s = sim;
    if ta == BodyType::Static {
        s.inv_mass_a = 0.0;
        s.inv_i_a = 0.0;
    } else {
        s.inv_mass_a = ma;
        s.inv_i_a = ja;
    }
    if tb == BodyType::Static {
        s.inv_mass_b = 0.0;
        s.inv_i_b = 0.0;
    } else {
        s.inv_mass_b = mb;
        s.inv_i_b = jb;
    }
    c.colors[color].sims.push(s);
}

/// tb2.c 917-926 tbStill
fn still(fl: &Floor, b: i32, flagged: &mut bool) -> bool {
    let body = fl.bodies.get(b).unwrap();
    if body.ty == BodyType::Static {
        return true;
    }
    if !body.b_rest {
        return false;
    }
    *flagged = true;
    if body.set != Set::Awake {
        return true;
    }
    body.v.x == 0.0 && body.v.y == 0.0 && body.w == 0.0
}
#[derive(Clone, Copy)]
struct Key {
    x: f64,
    y: f64,
    nx: f32,
    ny: f32,
    s: f32,
    n: i32,
    cid: i32,
    i: usize,
}
/// tb2.c 891-901 rcCmp (> 0: a after b)
fn rc_after(a: &Key, b: &Key) -> bool {
    if a.x != b.x {
        return !(a.x < b.x);
    }
    if a.y != b.y {
        return !(a.y < b.y);
    }
    if a.nx != b.nx {
        return !(a.nx < b.nx);
    }
    if a.ny != b.ny {
        return !(a.ny < b.ny);
    }
    if a.s != b.s {
        return !(a.s < b.s);
    }
    if a.n != b.n {
        return a.n - b.n > 0;
    }
    a.cid - b.cid > 0
}
/// tb2.c 927-1023 b2_tbRecolor
pub fn recolor(fl: &mut Floor, w: i32) {
    let flags = fl.worlds[w as usize].as_ref().unwrap().tb_flags;
    let mut n = 0;
    for k in 0..GRAPH_COLOR_COUNT {
        let len = fl.worlds[w as usize].as_ref().unwrap().c.colors[k].sims.len();
        n += len;
        for i in 0..len {
            let s = fl.worlds[w as usize].as_ref().unwrap().c.colors[k].sims[i];
            let mut cold = s.sim_flags & TB_SIM_NOWARM != 0;
            if !cold {
                let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[s.contact_id as usize].unwrap();
                let mut flagged = false;
                cold = still(fl, ct.edges[0].body, &mut flagged) && still(fl, ct.edges[1].body, &mut flagged) && flagged;
            }
            if !cold {
                continue;
            }
            let s = &mut cw(fl, w).colors[k].sims[i];
            s.sim_flags &= !TB_SIM_NOWARM;
            for j in 0..s.manifold.point_count as usize {
                s.manifold.points[j].normal_impulse = 0.0;
                s.manifold.points[j].tangent_impulse = 0.0;
            }
            s.manifold.rolling_impulse = 0.0;
        }
    }
    if flags & 4 == 0 || n == 0 {
        return;
    }
    let mut keys: Vec<Key> = Vec::new();
    let mut sims: Vec<ContactSim> = Vec::new();
    for k in 0..GRAPH_COLOR_COUNT {
        let list = std::mem::take(&mut cw(fl, w).colors[k].sims);
        for s in list {
            let ct = fl.worlds[w as usize].as_ref().unwrap().c.contacts[s.contact_id as usize].unwrap();
            if k != OVERFLOW_INDEX {
                let set = &mut cw(fl, w).colors[k].body_set;
                set.remove(&ct.edges[0].body);
                set.remove(&ct.edges[1].body);
            }
            let center = fl.bodies.get(ct.edges[0].body).unwrap().center;
            let m = &s.manifold;
            keys.push(Key {
                x: center.x as f64 + m.points[0].anchor_a.x as f64,
                y: center.y as f64 + m.points[0].anchor_a.y as f64,
                nx: m.normal.x,
                ny: m.normal.y,
                s: m.points[0].separation,
                n: m.point_count,
                cid: s.contact_id,
                i: sims.len(),
            });
            sims.push(s);
        }
    }
    let n = keys.len();
    let cmax = fl.worlds[w as usize].as_ref().unwrap().c.contacts.len();
    let mut at = vec![-1i32; cmax];
    for (i, k) in keys.iter().enumerate() {
        at[k.cid as usize] = i as i32;
    }
    let mut order: Vec<usize> = Vec::with_capacity(n);
    for &cid in &fl.worlds[w as usize].as_ref().unwrap().c.rc_ids {
        if cid < 0 || cid as usize >= cmax || at[cid as usize] < 0 {
            continue;
        }
        order.push(at[cid as usize] as usize);
        at[cid as usize] = -1;
    }
    for i in 0..n {
        if at[keys[i].cid as usize] < 0 {
            continue;
        }
        order.push(i);
        at[keys[i].cid as usize] = -1;
    }
    let mut sorted: Vec<Key> = order.iter().map(|&o| keys[o]).collect();
    for i in 1..n {
        let t = sorted[i];
        let mut j = i as isize - 1;
        while j >= 0 && rc_after(&sorted[j as usize], &t) {
            sorted[(j + 1) as usize] = sorted[j as usize];
            j -= 1;
        }
        sorted[(j + 1) as usize] = t;
    }
    cw(fl, w).rc_ids = sorted.iter().map(|k| k.cid).collect();
    for k in &sorted {
        add_to_graph(fl, w, sims[k.i]);
    }
}

// ------------------------------------------------------------------ reads

fn contact_sim_of(c: &Contacts, ct: &Contact) -> ContactSim {
    if ct.set == Set::Awake && ct.color >= 0 {
        c.colors[ct.color as usize].sims[ct.local as usize]
    } else if ct.set == Set::Awake {
        c.awake_sims[ct.local as usize]
    } else if ct.set == Set::Sleeping {
        super::island::sleeping_sim(c, ct.id, ct.local)
    } else {
        c.disabled_sims[ct.local as usize]
    }
}
/// body.c b2Body_GetContactData's walk: the body's touching contacts, head first
fn touching_of(fl: &Floor, b: i32) -> Vec<(Contact, ContactSim)> {
    let Some(body) = fl.bodies.get(b) else { return Vec::new() };
    let Some(wd) = fl.worlds[body.world as usize].as_ref() else { return Vec::new() };
    let mut out = Vec::new();
    let mut key = body.head_contact;
    while key >= 0 {
        let ct = wd.c.contacts[(key >> 1) as usize].unwrap();
        if ct.flags & C_TOUCHING != 0 {
            out.push((ct, contact_sim_of(&wd.c, &ct)));
        }
        key = ct.edges[(key & 1) as usize].next;
    }
    out
}
/// tb2.c 517-543 tb_body_contacts: 13 floats a touching contact
pub fn body_contacts(fl: &Floor, b: i32, cap: usize) -> Vec<f32> {
    let mut out = Vec::new();
    let Some(body) = fl.bodies.get(b) else { return out };
    let w = body.world;
    let c = &fl.worlds[w as usize].as_ref().unwrap().c;
    for (ct, s) in touching_of(fl, b).into_iter().take(cap) {
        let ha = c.shape_of[ct.shape_a as usize];
        let hb = c.shape_of[ct.shape_b as usize];
        let pa = fl.bodies.get(fl.shapes.get(ha).unwrap().body).unwrap().p;
        let m = &s.manifold;
        out.extend_from_slice(&[ha as f32, hb as f32, m.normal.x, m.normal.y, m.point_count as f32]);
        for k in 0..2 {
            let p = &m.points[k];
            out.extend_from_slice(&[pa.x + p.anchor_a.x, pa.y + p.anchor_a.y, p.separation, p.total_normal_impulse]);
        }
    }
    out
}
/// tb2.c 775-794 tb_body_warm_save: 9 floats a touching contact
pub fn body_warm(fl: &Floor, b: i32, cap: usize) -> Vec<f32> {
    let mut out = Vec::new();
    let Some(body) = fl.bodies.get(b) else { return out };
    let c = &fl.worlds[body.world as usize].as_ref().unwrap().c;
    for (ct, s) in touching_of(fl, b).into_iter().take(cap) {
        let m = &s.manifold;
        out.extend_from_slice(&[c.shape_of[ct.shape_a as usize] as f32, c.shape_of[ct.shape_b as usize] as f32]);
        out.push((if m.point_count < 2 { m.point_count } else { 2 }) as f32);
        for k in 0..2 {
            let on = (k as i32) < m.point_count;
            let p = &m.points[k];
            out.push(if on { p.id as f32 } else { 0.0 });
            out.push(if on { p.normal_impulse } else { 0.0 });
            out.push(if on { p.tangent_impulse } else { 0.0 });
        }
    }
    out
}
/// b2GetContactSim (contact.c 590-606): the graph colour's sim of an awake touching contact, else its set's array
fn sim_mut<'a>(c: &'a mut Contacts, ct: &Contact) -> &'a mut ContactSim {
    if ct.set == Set::Awake && ct.color >= 0 {
        &mut c.colors[ct.color as usize].sims[ct.local as usize]
    } else if ct.set == Set::Awake {
        &mut c.awake_sims[ct.local as usize]
    } else if ct.set == Set::Sleeping {
        let set = c.isl.contact_of(ct.id).set as usize;
        &mut c.isl.sets[set].contacts[ct.local as usize]
    } else {
        &mut c.disabled_sims[ct.local as usize]
    }
}
/// a record's points into a contact's manifold (tb2.c 817-822, 840-845): its point count, then each point's id and
/// normal and tangent impulses (the rest of each point as it was)
fn warm_points(fault: u32, m: &mut Manifold, r: &[f32]) {
    m.point_count = r[2] as i32;
    let n = r[2] as i32;
    let mut k = 0;
    while k < n && k < 2 {
        // (planted fault 20, tests: a two-point record's impulses put on each other's point)
        let o = if fault == 20 && n == 2 { 1 - k } else { k } as usize;
        m.points[k as usize].id = r[3 + k as usize * 3] as u16;
        m.points[k as usize].normal_impulse = r[4 + o * 3];
        m.points[k as usize].tangent_impulse = r[5 + o * 3];
        k += 1;
    }
}
/// tb2.c 799-847 tb_body_warm_load (M4 surface item 4): body b's warm start put back from records as body_warm wrote
/// them (at most 256): each of its contacts, head first, takes the first unused record of its shape pair (handles, in
/// the contact's order) as its old manifold's points, or none (it starts cold); then each unused record whose pair has
/// no contact makes one now (b2CreateContact, as the broad phase would at the next step) and gives it its points
pub fn body_warm_load(fl: &mut Floor, b: i32, recs: &[f32]) {
    let Some(body) = fl.bodies.get(b) else { return };
    let w = body.world;
    let n = recs.len() / 9;
    let fault = fl.fault;
    let mut used = vec![false; n];
    let mut key = body.head_contact;
    while key >= 0 {
        let c = cw(fl, w);
        let ct = c.contacts[(key >> 1) as usize].unwrap();
        key = ct.edges[(key & 1) as usize].next;
        let (ha, hb) = (c.shape_of[ct.shape_a as usize], c.shape_of[ct.shape_b as usize]);
        let mut r: Option<&[f32]> = None;
        for i in 0..n {
            if !used[i] && recs[i * 9] as i32 == ha && recs[i * 9 + 1] as i32 == hb {
                r = Some(&recs[i * 9..i * 9 + 9]);
                used[i] = true;
                break;
            }
        }
        let m = &mut sim_mut(c, &ct).manifold;
        match r {
            Some(r) => warm_points(fault, m, r),
            None => m.point_count = 0,
        }
    }
    for i in 0..n {
        if used[i] {
            continue;
        }
        let r = &recs[i * 9..i * 9 + 9];
        let (ha, hb) = (r[0] as i32, r[1] as i32);
        let (Some(sa), Some(sb)) = (fl.shapes.get(ha), fl.shapes.get(hb)) else { continue };
        let (sa, sb) = (sa.clone(), sb.clone());
        let (ba, bb) = (fl.bodies.get(sa.body).unwrap(), fl.bodies.get(sb.body).unwrap());
        if ba.world != w || bb.world != w {
            // (tb2.c reads both shapes in body b's world by their Box2D index: a shape of another world is no case
            // it can do; counted, never run silently)
            fl.unimplemented("warm load: a shape of another world");
            continue;
        }
        // shape.h 118-126 b2ShouldShapesCollide; a sensor (sensorIndex) never has a contact
        let collide = if sa.group == sb.group && sa.group != 0 { sa.group > 0 } else { sa.mask & sb.cat != 0 && sa.cat & sb.mask != 0 };
        if sa.flags & 1 != 0 || sb.flags & 1 != 0 || !collide {
            continue;
        }
        if ba.set == Set::Disabled || bb.set == Set::Disabled || (ba.set == Set::Static && bb.set == Set::Static) {
            continue;
        }
        if cw(fl, w).pairs.contains(&pair_key(sa.id, sb.id)) {
            continue;
        }
        if fault == 21 {
            // planted fault 21 (tests): the missing contact not made
            continue;
        }
        create_contact(fl, w, ha, hb);
        let head = fl.bodies.get(sa.body).unwrap().head_contact;
        if head < 0 {
            continue;
        }
        let c = cw(fl, w);
        let ct = c.contacts[(head >> 1) as usize].unwrap();
        if ct.shape_a != sa.id || ct.shape_b != sb.id {
            continue;
        }
        warm_points(fault, &mut sim_mut(c, &ct).manifold, r);
    }
}
/// physics_world.c b2World_GetCounters: contacts by their id pool; awake contacts the graph's and the awake set's
pub fn counters(c: &Contacts) -> (i32, i32) {
    let awake: usize = c.colors.iter().map(|x| x.sims.len()).sum::<usize>() + c.awake_sims.len();
    (c.contact_ids.count(), awake as i32)
}

/// world wb's constraint graph as tb2.c tb_tee_graph_peek writes A's (TB_TEE_PEEK builds): the live contact count, per
/// live contact in id order its id, set (the sleeping sets as one), colour and local index, then per graph colour the
/// count and ids of its body set, low to high
pub fn graph_peek(fl: &Floor, wb: i32) -> Vec<u32> {
    let c = &fl.worlds[wb as usize].as_ref().unwrap().c;
    let live: Vec<&Contact> = c.contacts.iter().flatten().collect();
    let mut o = Vec::with_capacity(1 + live.len() * 4 + GRAPH_COLOR_COUNT * 4);
    o.push(live.len() as u32);
    for x in live {
        let set = match x.set {
            Set::Static => 0,
            Set::Disabled => 1,
            Set::Awake => 2,
            Set::Sleeping => 3,
        };
        o.extend_from_slice(&[x.id as u32, set, x.color as u32, x.local as u32]);
    }
    for k in &c.colors {
        o.push(k.body_set.len() as u32);
        o.extend(k.body_set.iter().map(|&b| b as u32));
    }
    o
}
