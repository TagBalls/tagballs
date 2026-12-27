// Ours (the floor's own snapshot format; not Box2D's bytes). The state it carries is the Box2D v3.2.0 port's (MIT
// License, Copyright (c) 2023 Erin Catto; floor/LICENSE-box2d.txt).
//! A world's whole floor state as bytes and back (M4 surface item 9; tb2.c tb_world_snapshot and tb_world_restore on the
//! C engine): the world (its options, awake list, id pools, contacts with their warm-start impulses and graph colors,
//! islands and sleeping sets, joints and their colors, the three trees with their free lists, the pair set), then each
//! of its bodies and shapes at its handle, then its joint handles. Between steps only, as the C's.
//!
//! Every stored struct is written field by field through `st!`, which destructures it with no `..`: a field added to
//! one of them later is a compile error here until it is stored too. Floats go as their bits.
//!
//! A restore takes only into the world the snapshot was made in, with the same bodies, shapes and joints alive at the
//! same handles (the handle tables and their free lists are the thread's, shared by every world, as tb2.c's; the C's
//! restore leaves them alone too). Anything else, or bytes that do not read whole, returns 0 and changes nothing.

use super::contact::{Aabb, Color, Contact, ContactSim, Contacts, Edge, IdPool, Manifold, ManifoldPoint};
use super::island::{BodyIsl, CIsl, Island, Isl, JLink, Link, SleepSet};
use super::joint::{JEdge, Joint, JointSim, Joints};
use super::math::{Rot, V2};
use super::polygon::Polygon;
use super::tree::{Node, Proxy as TProxy, Tree};
use super::{Body, BodyType, Floor, Geom, Set, Shape, Softness, World};
use std::cell::Cell;
use std::collections::{BTreeMap, BTreeSet};

/// "TBFS" then the format's version
const MAGIC: u32 = 0x5346_4254;
const VERSION: u32 = 1;

pub struct Rd<'a> {
    b: &'a [u8],
    at: usize,
}
impl<'a> Rd<'a> {
    fn take(&mut self, n: usize) -> Option<&'a [u8]> {
        let s = self.b.get(self.at..self.at.checked_add(n)?)?;
        self.at += n;
        Some(s)
    }
}
pub trait Sn: Sized {
    fn put(&self, o: &mut Vec<u8>);
    fn get(r: &mut Rd) -> Option<Self>;
}
macro_rules! prim {
    ($($t:ty),*) => {$(
        impl Sn for $t {
            fn put(&self, o: &mut Vec<u8>) {
                o.extend_from_slice(&self.to_le_bytes());
            }
            fn get(r: &mut Rd) -> Option<Self> {
                Some(<$t>::from_le_bytes(r.take(std::mem::size_of::<$t>())?.try_into().ok()?))
            }
        }
    )*};
}
prim!(i8, u8, u16, i32, u32, u64);
impl Sn for f32 {
    fn put(&self, o: &mut Vec<u8>) {
        self.to_bits().put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some(f32::from_bits(u32::get(r)?))
    }
}
impl Sn for bool {
    fn put(&self, o: &mut Vec<u8>) {
        (*self as u8).put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        match u8::get(r)? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }
}
impl Sn for usize {
    fn put(&self, o: &mut Vec<u8>) {
        (*self as u64).put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        usize::try_from(u64::get(r)?).ok()
    }
}
impl Sn for Cell<u32> {
    fn put(&self, o: &mut Vec<u8>) {
        self.get().put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some(Cell::new(u32::get(r)?))
    }
}
/// a length, read back no larger than the bytes left could hold (one byte an element at least), so a bad length
/// cannot ask for a huge allocation
fn len(r: &mut Rd) -> Option<usize> {
    let n = u32::get(r)? as usize;
    (n <= r.b.len() - r.at).then_some(n)
}
impl<T: Sn> Sn for Vec<T> {
    fn put(&self, o: &mut Vec<u8>) {
        (self.len() as u32).put(o);
        for x in self {
            x.put(o);
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        let n = len(r)?;
        let mut v = Vec::with_capacity(n);
        for _ in 0..n {
            v.push(T::get(r)?);
        }
        Some(v)
    }
}
impl<T: Sn> Sn for Option<T> {
    fn put(&self, o: &mut Vec<u8>) {
        match self {
            None => 0u8.put(o),
            Some(x) => {
                1u8.put(o);
                x.put(o);
            }
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        match u8::get(r)? {
            0 => Some(None),
            1 => Some(Some(T::get(r)?)),
            _ => None,
        }
    }
}
impl<T: Sn, const N: usize> Sn for [T; N] {
    fn put(&self, o: &mut Vec<u8>) {
        for x in self {
            x.put(o);
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        let mut v = Vec::with_capacity(N);
        for _ in 0..N {
            v.push(T::get(r)?);
        }
        v.try_into().ok()
    }
}
impl<A: Sn, B: Sn> Sn for (A, B) {
    fn put(&self, o: &mut Vec<u8>) {
        self.0.put(o);
        self.1.put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some((A::get(r)?, B::get(r)?))
    }
}
impl<A: Sn, B: Sn, C: Sn> Sn for (A, B, C) {
    fn put(&self, o: &mut Vec<u8>) {
        self.0.put(o);
        self.1.put(o);
        self.2.put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some((A::get(r)?, B::get(r)?, C::get(r)?))
    }
}
/// a set or map in its own (ascending) order; read back, each key must be above the last
impl<T: Sn + Ord> Sn for BTreeSet<T> {
    fn put(&self, o: &mut Vec<u8>) {
        (self.len() as u32).put(o);
        for x in self {
            x.put(o);
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        let n = len(r)?;
        let mut s = BTreeSet::new();
        for _ in 0..n {
            let x = T::get(r)?;
            if s.last().is_some_and(|l| *l >= x) {
                return None;
            }
            s.insert(x);
        }
        Some(s)
    }
}
impl<K: Sn + Ord, V: Sn> Sn for BTreeMap<K, V> {
    fn put(&self, o: &mut Vec<u8>) {
        (self.len() as u32).put(o);
        for (k, v) in self {
            k.put(o);
            v.put(o);
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        let n = len(r)?;
        let mut m = BTreeMap::new();
        for _ in 0..n {
            let k = K::get(r)?;
            if m.last_key_value().is_some_and(|(l, _)| *l >= k) {
                return None;
            }
            let v = V::get(r)?;
            m.insert(k, v);
        }
        Some(m)
    }
}
/// a struct, every field in its declared order (destructured with no `..`: a field missed is a compile error)
macro_rules! st {
    ($($t:ident { $($f:ident),* $(,)? })*) => {$(
        impl Sn for $t {
            fn put(&self, o: &mut Vec<u8>) {
                let $t { $($f),* } = self;
                $( $f.put(o); )*
            }
            fn get(r: &mut Rd) -> Option<Self> {
                $( let $f = Sn::get(r)?; )*
                Some($t { $($f),* })
            }
        }
    )*};
}
st! {
    V2 { x, y }
    Rot { c, s }
    Softness { bias_rate, mass_scale, impulse_scale }
    Aabb { lx, ly, ux, uy }
    IdPool { free, next }
    ManifoldPoint { anchor_a, anchor_b, separation, normal_impulse, tangent_impulse, total_normal_impulse, normal_velocity, base_separation, id, persisted }
    Manifold { normal, rolling_impulse, points, point_count }
    ContactSim { contact_id, body_a, body_b, shape_a, shape_b, inv_mass_a, inv_i_a, inv_mass_b, inv_i_b, manifold, friction, restitution, rolling_resistance, tangent_speed, sim_flags, cached_qa, cached_qb, cached_pose }
    Edge { body, prev, next }
    Contact { id, set, color, local, shape_a, shape_b, flags, edges }
    Color { sims, body_set }
    Link { contact, a, b }
    JLink { joint, a, b }
    Island { set, local, id, remove_count, bodies, contacts, joints }
    SleepSet { bodies, contacts, islands, joints }
    BodyIsl { island, index, set }
    CIsl { island, index, set }
    Isl { island_ids, islands, awake, set_ids, sets, body, contact, joint, split }
    JEdge { body, prev, next }
    Joint { id, set, color, local, edges, ty, collide }
    JointSim { joint_id, body_a, body_b, ty, la_p, la_q, lb_p, lb_q, inv_mass_a, inv_mass_b, inv_i_a, inv_i_b, constraint_hertz, constraint_damping_ratio, constraint_softness, impulse, spring_impulse, motor_impulse, lower_impulse, upper_impulse, hertz, damping_ratio, target, max_motor, motor_speed, lower, upper, index_a, index_b, fa_q, fa_p, fb_q, fb_p, delta_center, axial_mass, angular_impulse, spring_softness, enable_spring, enable_motor, enable_limit }
    Joints { ids, joints, colors, head }
    Contacts { shape_ids, contact_ids, shape_of, handles, moved_hint, contacts, colors, awake_sims, disabled_sims, pairs, rc_ids, isl, j }
    Node { aabb, flag_index, height }
    TProxy { user_data, category_bits, node, next }
    Tree { nodes, parents, proxies, node_end, pair_free_list, proxy_count, proxy_free_list, dfs_ordered, fault, fault_hits }
    Polygon { vertices, normals, centroid, radius, count }
    World { gravity, contact_hertz, contact_damping_ratio, contact_speed, restitution_threshold, max_linear_speed, enable_sleep, enable_continuous, enable_warm_starting, step_index, inv_h, inv_dt, awake, tb_flags, tb_gravity, rigid_zeta, contact_softness, static_softness, rigid_softness, body_count, shape_count, c, trees, steps_taken }
    Body { world, ty, set, p, q, center, center0, rotation0, local_center, force, torque, inv_mass, inv_inertia, min_extent, max_extent, linear_damping, angular_damping, gravity_scale, v, w, dp, dq, mass, inertia, sleep_threshold, sleep_time, safety_factor, flags, shapes, b_lin, b_ang, b_gs, b_rest, q_cache, head_contact, contact_count }
    Shape { body, geom, density, friction, restitution, cat, mask, group, flags, presolve, fast, tangent_speed, id, aabb, fat, margin, proxy, moved, proxy_id }
}
impl Sn for BodyType {
    fn put(&self, o: &mut Vec<u8>) {
        (*self as u8).put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some(match u8::get(r)? {
            0 => BodyType::Static,
            1 => BodyType::Kinematic,
            2 => BodyType::Dynamic,
            _ => return None,
        })
    }
}
impl Sn for Set {
    fn put(&self, o: &mut Vec<u8>) {
        (*self as u8).put(o);
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some(match u8::get(r)? {
            0 => Set::Static,
            1 => Set::Disabled,
            2 => Set::Awake,
            3 => Set::Sleeping,
            _ => return None,
        })
    }
}
impl Sn for Geom {
    fn put(&self, o: &mut Vec<u8>) {
        match self {
            Geom::Circle { c, r } => {
                0u8.put(o);
                c.put(o);
                r.put(o);
            }
            Geom::Capsule { c1, c2, r } => {
                1u8.put(o);
                c1.put(o);
                c2.put(o);
                r.put(o);
            }
            Geom::Segment { p1, p2 } => {
                2u8.put(o);
                p1.put(o);
                p2.put(o);
            }
            Geom::Polygon(p) => {
                3u8.put(o);
                p.put(o);
            }
        }
    }
    fn get(r: &mut Rd) -> Option<Self> {
        Some(match u8::get(r)? {
            0 => Geom::Circle { c: Sn::get(r)?, r: Sn::get(r)? },
            1 => Geom::Capsule { c1: Sn::get(r)?, c2: Sn::get(r)?, r: Sn::get(r)? },
            2 => Geom::Segment { p1: Sn::get(r)?, p2: Sn::get(r)? },
            3 => Geom::Polygon(Sn::get(r)?),
            _ => return None,
        })
    }
}

/// what a snapshot holds: the world's index, the world, its bodies, shapes and joint handles (handle order)
struct Snap {
    w: i32,
    world: World,
    bodies: Vec<(i32, Body)>,
    shapes: Vec<(i32, Shape)>,
    joints: Vec<(i32, (i32, i32))>,
}
fn handles<T>(t: &super::Tab<T>, mine: impl Fn(&T) -> bool) -> Vec<i32> {
    (0..t.a.len() as i32).filter(|&h| t.get(h).is_some_and(&mine)).collect()
}
/// world w's snapshot bytes, or None for no such world
pub fn write(fl: &Floor, w: i32) -> Option<Vec<u8>> {
    let world = fl.worlds.get(usize::try_from(w).ok()?)?.as_ref()?;
    let mut o = Vec::new();
    MAGIC.put(&mut o);
    VERSION.put(&mut o);
    w.put(&mut o);
    world.put(&mut o);
    let bs = handles(&fl.bodies, |b| b.world == w);
    (bs.len() as u32).put(&mut o);
    for h in bs {
        h.put(&mut o);
        fl.bodies.get(h).unwrap().put(&mut o);
    }
    let ss = handles(&fl.shapes, |s| fl.bodies.get(s.body).is_some_and(|b| b.world == w));
    (ss.len() as u32).put(&mut o);
    for h in ss {
        h.put(&mut o);
        fl.shapes.get(h).unwrap().put(&mut o);
    }
    let js = handles(&fl.joints, |j| j.0 == w);
    (js.len() as u32).put(&mut o);
    for h in js {
        h.put(&mut o);
        fl.joints.get(h).unwrap().put(&mut o);
    }
    Some(o)
}
fn read(b: &[u8]) -> Option<Snap> {
    let mut r = Rd { b, at: 0 };
    if u32::get(&mut r)? != MAGIC || u32::get(&mut r)? != VERSION {
        return None;
    }
    let w = i32::get(&mut r)?;
    let world = World::get(&mut r)?;
    let bodies = Vec::get(&mut r)?;
    let shapes = Vec::get(&mut r)?;
    let joints = Vec::get(&mut r)?;
    (r.at == b.len()).then_some(Snap { w, world, bodies, shapes, joints })
}
/// put world w back as the bytes have it: 1, or 0 with nothing changed (bytes that do not read whole, another world's
/// snapshot, or another set of bodies, shapes or joints alive in the world now than then)
pub fn restore(fl: &mut Floor, w: i32, b: &[u8]) -> i32 {
    if b.len() < 4 || b[..4] != MAGIC.to_le_bytes() {
        // (bytes of another format: Box2D's, from a trace recorded on the C engine or the tee's A; the floor cannot read
        // them, loud under floor-only, counted under the tee)
        fl.unimplemented("tb_world_restore of bytes not the floor's");
        return 0;
    }
    let Some(s) = read(b) else { return 0 };
    if s.w != w || fl.worlds.get(w as usize).map_or(true, |x| x.is_none()) {
        return 0;
    }
    let same = |now: Vec<i32>, then: Vec<i32>| now == then;
    if !same(handles(&fl.bodies, |b| b.world == w), s.bodies.iter().map(|x| x.0).collect())
        || !same(handles(&fl.shapes, |x| fl.bodies.get(x.body).is_some_and(|b| b.world == w)), s.shapes.iter().map(|x| x.0).collect())
        || !same(handles(&fl.joints, |j| j.0 == w), s.joints.iter().map(|x| x.0).collect())
        || s.bodies.iter().any(|(_, b)| b.world != w)
        || s.joints.iter().any(|(h, j)| fl.joints.get(*h) != Some(j))
    {
        return 0;
    }
    fl.worlds[w as usize] = Some(s.world);
    for (h, b) in s.bodies {
        *fl.bodies.get_mut(h).unwrap() = b;
    }
    for (h, x) in s.shapes {
        *fl.shapes.get_mut(h).unwrap() = x;
    }
    1
}
