#![allow(dead_code)]
#![allow(clippy::missing_safety_doc)]

mod ccd;
mod toi;
pub mod contact;
pub mod island;
pub mod math;
pub mod peek;
pub mod polygon;
pub mod manifold_poly;
mod solve;
#[cfg(test)]
pub(crate) use solve::set_lanes_as_if;
mod step;
#[cfg(all(test, feature = "tee-floor"))]
mod tests;
#[cfg(all(test, feature = "tee-floor"))]
mod fix_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod poly_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod island_tests;
pub mod tree;
pub mod overflow;
mod snap;
#[cfg(all(test, any(feature = "tee-floor", floor_only)))]
mod snap_tests;
pub mod joint;
pub mod ray;
#[cfg(all(test, feature = "tee-floor"))]
mod ray_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod overflow_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod joint_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod m4_tests;
// (the weld and the joint setters: added calls, scenes that run on the floor alone and through the tee)
#[cfg(all(test, any(feature = "tee-floor", floor_only)))]
mod weld_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod m4_review_tests;
// (a floor stop ends only its own room; the engine this build names: port M4 switch)
#[cfg(test)]
mod stop_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod toi_tests;
#[cfg(all(test, feature = "tee-floor"))]
mod m2_probes;

use math::*;
use std::cell::RefCell;
use std::os::raw::{c_float as f, c_int as i};

/// B2_MAX_WORLDS as build.rs defines it
pub const MAX_WORLDS: usize = 512;

// body.h body flags (b2BodyFlags), the ones this piece reads
pub const LOCK_LINEAR_X: u32 = 0x1;
pub const LOCK_LINEAR_Y: u32 = 0x2;
pub const LOCK_ANGULAR_Z: u32 = 0x4;
pub const ALL_LOCKS: u32 = 0x7;
pub const IS_FAST: u32 = 0x8;
pub const IS_BULLET: u32 = 0x10;
pub const IS_SPEED_CAPPED: u32 = 0x20;
pub const ALLOW_FAST_ROTATION: u32 = 0x80;
pub const ENABLE_SLEEP: u32 = 0x100;
pub const DYNAMIC_FLAG: u32 = 0x400;
pub const ENABLE_CONTACT_RECYCLING: u32 = 0x2000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum BodyType {
    Static,
    Kinematic,
    Dynamic,
}
/// Box2D's solver set a body is in (b2_staticSet 0, b2_disabledSet 1, b2_awakeSet 2, sleeping sets from 3)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Set {
    Static,
    Disabled,
    Awake,
    Sleeping,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Softness {
    pub bias_rate: f32,
    pub mass_scale: f32,
    pub impulse_scale: f32,
}

/// b2World's fields this piece reads, plus tb2.c's per-world arrays (worldFlags, worldGravity, b2_tbRigidZeta)
#[derive(Clone, Debug)]
pub struct World {
    pub gravity: V2,
    pub contact_hertz: f32,
    pub contact_damping_ratio: f32,
    pub contact_speed: f32,
    pub restitution_threshold: f32,
    pub max_linear_speed: f32,
    pub enable_sleep: bool,
    pub enable_continuous: bool,
    pub enable_warm_starting: bool,
    pub step_index: u64,
    pub inv_h: f32,
    pub inv_dt: f32,
    /// the awake set's bodies (handles) in Box2D's array order: appended on create, swap-removed on leave
    pub awake: Vec<i32>,
    /// tb2.c worldFlags, worldGravity, b2_tbRigidZeta
    pub tb_flags: i32,
    pub tb_gravity: V2,
    pub rigid_zeta: f32,
    /// the step's soft constants (b2World_Step, physics_world.c 966-968, and patch-box2d.sh's rigid line 33): made
    /// as Box2D makes them; the contact solver that reads them is the next piece
    pub contact_softness: Softness,
    pub static_softness: Softness,
    pub rigid_softness: Softness,
    pub body_count: i32,
    pub shape_count: i32,
    /// the world's contacts, pairs, id pools and constraint graph (contact.rs)
    pub c: contact::Contacts,
    /// the broad phase's proxy trees by body type (broad_phase.c 25-40: static, kinematic, dynamic; tree.rs)
    pub trees: [tree::Tree; 3],
    /// steps this world has taken (tb_world_step calls, counted from its create, as the tee numbers A's steps)
    pub steps_taken: u64,
}

/// b2Body + b2BodySim + b2BodyState in one (Box2D keeps them apart for cache reasons; the fields are the same)
#[derive(Clone, Debug)]
pub struct Body {
    pub world: i32,
    pub ty: BodyType,
    pub set: Set,
    // b2BodySim
    pub p: V2,
    pub q: Rot,
    pub center: V2,
    pub center0: V2,
    pub rotation0: Rot,
    pub local_center: V2,
    pub force: V2,
    pub torque: f32,
    pub inv_mass: f32,
    pub inv_inertia: f32,
    pub min_extent: f32,
    pub max_extent: f32,
    pub linear_damping: f32,
    pub angular_damping: f32,
    pub gravity_scale: f32,
    // b2BodyState
    pub v: V2,
    pub w: f32,
    pub dp: V2,
    pub dq: Rot,
    // b2Body
    pub mass: f32,
    pub inertia: f32,
    pub sleep_threshold: f32,
    pub sleep_time: f32,
    pub safety_factor: f32,
    /// body, sim and state flags (b2SyncBodyFlags keeps the three equal for the bits this piece reads)
    pub flags: u32,
    /// shape handles, head first (b2CreateShapeInternal puts a new shape at the head of the list)
    pub shapes: Vec<i32>,
    // tb2.c per body handle: bLin, bAng, bGs, bRest, the angle cache bQc, bQs, bQa, bQok
    pub b_lin: f32,
    pub b_ang: f32,
    pub b_gs: f32,
    pub b_rest: bool,
    pub q_cache: Option<(u32, u32, f32)>,
    /// b2Body headContactKey (contact id, -1 none) and contactCount
    pub head_contact: i32,
    pub contact_count: i32,
}

#[derive(Clone, Copy, Debug)]
pub enum Geom {
    Circle { c: V2, r: f32 },
    Capsule { c1: V2, c2: V2, r: f32 },
    Segment { p1: V2, p2: V2 },
    /// tb2.c 588-597 tb_shape_polygon: b2ComputeHull then b2MakePolygon (polygon.rs)
    Polygon(polygon::Polygon),
}

/// tb2.c's shape def (tb_def, 546-559) as Box2D's b2ShapeDef reads it
#[derive(Clone, Copy, Debug)]
pub struct Def {
    pub density: f32,
    pub friction: f32,
    pub restitution: f32,
    pub cat: u32,
    pub mask: u32,
    pub group: i32,
    pub flags: i32,
}
impl Default for Def {
    /// b2DefaultShapeDef: density 1, friction 0.6, restitution 0, default filter (types.c)
    fn default() -> Def {
        Def { density: 1.0, friction: 0.6, restitution: 0.0, cat: 1, mask: u32::MAX, group: 0, flags: 0 }
    }
}

#[derive(Clone, Debug)]
pub struct Shape {
    pub body: i32,
    pub geom: Geom,
    pub density: f32,
    pub friction: f32,
    pub restitution: f32,
    pub cat: u32,
    pub mask: u32,
    pub group: i32,
    pub flags: i32,
    pub presolve: bool,
    pub fast: bool,
    pub tangent_speed: f32,
    /// Box2D shape id (the world's shape id pool), box, leaf box, margin, proxy type (-1 none: 0 static, 1 kinematic,
    /// 2 dynamic tree), the leaf's moved mark
    pub id: i32,
    pub aabb: contact::Aabb,
    pub fat: contact::Aabb,
    pub margin: f32,
    pub proxy: i8,
    pub moved: bool,
    /// the leaf's proxy id in its type's tree (tree.rs), -1 none
    pub proxy_id: i32,
}

/// tb2.c TAB_ALLOC / TAB_FREE (55-79): LIFO free list through the free slots, else the next new index
pub struct Tab<T> {
    pub a: Vec<Option<T>>,
    free: Vec<i32>,
    /// tb2.c's `cap` (TAB_ALLOC 64-67: 256 at the first handle, doubled when the length reaches it; never shrinks)
    pub cap: usize,
}
impl<T> Default for Tab<T> {
    fn default() -> Self {
        Tab { a: Vec::new(), free: Vec::new(), cap: 0 }
    }
}
impl<T> Tab<T> {
    pub fn alloc(&mut self, x: T) -> i32 {
        if let Some(h) = self.free.pop() {
            self.a[h as usize] = Some(x);
            h
        } else {
            if self.a.len() == self.cap {
                self.cap = if self.cap != 0 { self.cap * 2 } else { 256 };
            }
            self.a.push(Some(x));
            self.a.len() as i32 - 1
        }
    }
    pub fn free(&mut self, h: i32) {
        if self.get(h).is_some() {
            self.a[h as usize] = None;
            self.free.push(h);
        }
    }
    pub fn get(&self, h: i32) -> Option<&T> {
        if h < 0 {
            return None;
        }
        self.a.get(h as usize).and_then(|x| x.as_ref())
    }
    pub fn get_mut(&mut self, h: i32) -> Option<&mut T> {
        if h < 0 {
            return None;
        }
        self.a.get_mut(h as usize).and_then(|x| x.as_mut())
    }
    pub fn live(&self) -> usize {
        self.a.iter().filter(|x| x.is_some()).count()
    }
}

pub struct Floor {
    pub worlds: Vec<Option<World>>,
    pub bodies: Tab<Body>,
    pub shapes: Tab<Shape>,
    /// tb2.c's joint handles: (world, Box2D joint id)
    pub joints: Tab<(i32, i32)>,
    /// tb2.c's bCap (bodyParams 273-285: the per-body arrays' capacity, 256 doubled past the highest body handle)
    pub b_cap: usize,
    pub def: Def,
    /// calls (and step parts) this piece does not do, by name, in first-seen order
    pub unimpl: Vec<(&'static str, u64)>,
    /// where each name in `unimpl` was first counted, same order: (world, that world's step), the step being the one
    /// in progress when counted inside a step, else the world's last step (world -1: before any step)
    pub unimpl_first: Vec<(i32, u64)>,
    /// what A runs another way than the floor where the results read the same (measured), by name: printed in the
    /// tee's summary as `floor: note`, never making a run unclean
    pub notes: Vec<(&'static str, u64)>,
    /// capsules and segments made on dynamic bodies on this thread (make_shape): the one contact kind the floor lacks is
    /// capsule against capsule or segment, and every wall is one, so a map whose build counts any is refused before anyone
    /// joins (custom.rs floor_gap, a dry run of Room::build); one made after a world's first step stops its room
    pub moving_walls: u64,
    /// of those, the ones made after their world's first step (counted in both builds; the floor-only build also stops
    /// the room there, the compare build only counts: its linked engine has the contact, so the tee's fuzz making
    /// capsules on moving bodies mid-run is in scope there and its report stays clean)
    pub moving_walls_late: u64,
    /// true while custom.rs runs its dry build: a stop then raises `dry_stops`, not the live FLOOR_STOPS, and does not
    /// unwind (the build goes on; the dry build reads `dry_stops` after it to refuse the map)
    pub dry: bool,
    /// stops met during dry builds on this thread
    pub dry_stops: u64,
    /// live stops on this thread (the ones FLOOR_STOPS counts; for tests, as FLOOR_STOPS is process-wide)
    pub live_stops: u64,
    /// the world stepping now, or stepped last, and its step number (world_step sets it)
    pub cur_step: (i32, u64),
    /// test-only planted faults (tests.rs): 0 none
    pub fault: u32,
    /// fault 1: the first step at which the planted change gave other bits than the true code (0: not yet)
    pub fault_first_step: u64,
    pub steps: u64,
    /// the continuous path's coverage (ccd.rs) and the step it last counted
    pub ccd: ccd::CcdCounts,
    pub ccd_step: (i32, u64),
    /// test only, TB_FLOOR_SNAPTEST=<k>[,1] (step.rs snap_check): every k-th step of each world is preceded by a
    /// snapshot, two steps of drift and two restores; 1 plants a fault (the restore loses the warm-start impulses). 0 off
    pub snaptest: (u32, u32),
    pub snaptest_busy: bool,
}
fn snaptest_env() -> (u32, u32) {
    let Ok(v) = std::env::var("TB_FLOOR_SNAPTEST") else { return (0, 0) };
    let mut it = v.split(',').map(|x| x.trim().parse::<u32>().unwrap_or(0));
    (it.next().unwrap_or(0), it.next().unwrap_or(0))
}
impl Default for Floor {
    fn default() -> Floor {
        Floor {
            worlds: (0..MAX_WORLDS).map(|_| None).collect(),
            bodies: Tab::default(),
            shapes: Tab::default(),
            joints: Tab::default(),
            b_cap: 0,
            def: Def::default(),
            unimpl: Vec::new(),
            unimpl_first: Vec::new(),
            notes: Vec::new(),
            moving_walls: 0,
            moving_walls_late: 0,
            dry: false,
            dry_stops: 0,
            live_stops: 0,
            cur_step: (-1, 0),
            fault: 0,
            fault_first_step: 0,
            steps: 0,
            ccd: ccd::CcdCounts::default(),
            ccd_step: (-1, 0),
            snaptest: snaptest_env(),
            snaptest_busy: false,
        }
    }
}
/// b2_lengthUnitsPerMeter (core.c: one float for the whole process, 1.0 until tb_set_length_units), as f32 bits; kept
/// process-wide like the C's, not per thread like FLOOR, so a thread that never set it reads what A's engine reads
static LENGTH_UNITS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0x3f80_0000);
pub fn length_units() -> f32 {
    f32::from_bits(LENGTH_UNITS.load(std::sync::atomic::Ordering::Relaxed))
}
/// floor stops since the start (each ended one room: panics.rs in_room), for /healthz `floorStops`
static FLOOR_STOPS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
pub fn stop_count() -> u64 {
    FLOOR_STOPS.load(std::sync::atomic::Ordering::Relaxed)
}
/// this thread's count of capsules and segments made on dynamic bodies (Floor::moving_walls)
pub fn moving_walls() -> u64 {
    with(|fl| fl.moving_walls)
}
/// this thread's count of those made after their world's first step (Floor::moving_walls_late)
pub fn moving_walls_late() -> u64 {
    with(|fl| fl.moving_walls_late)
}
/// run `f` as a dry build: returns its result and the stops met inside it (Floor::dry)
pub fn dry_run<R>(f: impl FnOnce() -> R) -> (R, u64) {
    let (was, before) = with(|fl| (std::mem::replace(&mut fl.dry, true), fl.dry_stops));
    struct Reset(bool);
    impl Drop for Reset {
        fn drop(&mut self) {
            if floor_alive() {
                let w = self.0;
                with(|fl| fl.dry = w);
            }
        }
    }
    let g = Reset(was);
    let r = f();
    drop(g);
    (r, with(|fl| fl.dry_stops) - before)
}
impl Floor {
    pub fn unimplemented(&mut self, name: &'static str) {
        // (a dry build's stop: counted apart from the live counter, no unwinding, so the page's module, where a panic
        // aborts, reaches the verdict too)
        if self.dry {
            self.dry_stops += 1;
            return;
        }
        #[cfg(floor_only)]
        {
            FLOOR_STOPS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            self.live_stops += 1;
        }
        // (floor-only, M4 surface item 8: no engine to compare with or fall back on, so a call or path the floor lacks
        // stops the room loudly here, never a silent nothing)
        #[cfg(floor_only)]
        panic!("floor-only: `{name}` is not in the floor (no C engine in this build; world {} step {})", self.cur_step.0, self.cur_step.1);
        match self.unimpl.iter_mut().find(|(n, _)| *n == name) {
            Some(e) => e.1 += 1,
            None => {
                self.unimpl.push((name, 1));
                self.unimpl_first.push(self.cur_step);
            }
        }
    }
    pub fn note(&mut self, name: &'static str) {
        match self.notes.iter_mut().find(|(n, _)| *n == name) {
            Some(e) => e.1 += 1,
            None => self.notes.push((name, 1)),
        }
    }
    /// B2_HUGE, constants.h 22 (single precision)
    pub fn huge(&self) -> f32 {
        (100.0f32 * 1000.0f32) * length_units()
    }
    /// B2_LINEAR_SLOP, constants.h 42
    pub fn linear_slop(&self) -> f32 {
        0.005f32 * length_units()
    }
}

thread_local! {
    static FLOOR: RefCell<Floor> = RefCell::new(Floor::default());
}
thread_local! {
    /// tb2.c 95-104's scratch (the pre-solve I/O: [0..9] the manifold to the room, [9..] its overrides back), owned by
    /// the floor (M4 surface item 3): this thread's, as the floor is; the C one stays A's. A room on the floor alone
    /// (M4 item 8) reads and writes this one through tb2::scratch.
    static SCRATCH: std::cell::UnsafeCell<[f32; 64]> = const { std::cell::UnsafeCell::new([0.0; 64]) };
}
/// the floor's scratch (as tb2.c's tb_scratch: one buffer for the thread's life; the floor writes it only inside its
/// pre-solve call, the room between calls)
pub fn scratch() -> &'static mut [f32] {
    SCRATCH.with(|s| unsafe { &mut *s.get() })
}
pub unsafe fn tb_scratch() -> *mut f {
    scratch().as_mut_ptr()
}
pub fn with<R>(f: impl FnOnce(&mut Floor) -> R) -> R {
    FLOOR.with(|x| f(&mut x.borrow_mut()))
}
fn floor_alive() -> bool {
    FLOOR.try_with(|_| ()).is_ok()
}
/// the calls counted as not implemented, by name (the tee's summary prints them)
pub fn unimplemented_counts() -> Vec<(&'static str, u64)> {
    with(|fl| fl.unimpl.clone())
}
/// the notes by name (`Floor::notes`; the tee's summary prints them)
pub fn note_counts() -> Vec<(&'static str, u64)> {
    with(|fl| fl.notes.clone())
}
/// where each counted name was first met, as (name, world, step) (see `Floor::unimpl_first`)
pub fn unimplemented_first() -> Vec<(&'static str, i32, u64)> {
    with(|fl| fl.unimpl.iter().zip(&fl.unimpl_first).map(|(u, f)| (u.0, f.0, f.1)).collect())
}
/// the continuous path's coverage on this thread's floor: (bodies swept, steps with a sweep, time of impact calls,
/// impacts kept, pre-continuous calls)
pub fn ccd_counts() -> (u64, u64, u64, u64, u64) {
    with(|fl| (fl.ccd.swept, fl.ccd.steps, fl.ccd.toi_calls, fl.ccd.impacts, fl.ccd.precont_calls))
}
/// test-only: plant fault k (0 clears); answers the first step the fault changed a value (0: none yet)
pub fn plant_fault(k: u32) {
    with(|fl| {
        fl.fault = k;
        fl.fault_first_step = 0;
    })
}
/// test-only: the overflow colour's contacts now, over every world: (contacts, of them with two points)
pub fn overflow_now() -> (usize, usize) {
    with(|fl| {
        let mut n = (0, 0);
        for wd in fl.worlds.iter().flatten() {
            let ov = &wd.c.colors[contact::OVERFLOW_INDEX].sims;
            n.0 += ov.len();
            n.1 += ov.iter().filter(|s| s.manifold.point_count > 1).count();
        }
        n
    })
}
pub fn fault_first_step() -> u64 {
    with(|fl| fl.fault_first_step)
}

// ------------------------------------------------------------------ the calls, by tb2.rs's names

pub unsafe fn tb_set_length_units(u: f) {
    LENGTH_UNITS.store(u.to_bits(), std::sync::atomic::Ordering::Relaxed)
}
/// tb2.c 546-559
pub unsafe fn tb_def(density: f, friction: f, restitution: f, cat: i, mask: i, group: i, flags: i) {
    with(|fl| fl.def = Def { density, friction, restitution, cat: cat as u32, mask: mask as u32, group, flags })
}

/// tb2.c 197-221 with b2DefaultWorldDef (types.c 13-29) and b2CreateWorld
pub unsafe fn tb_world_create(gx: f, gy: f, hertz: f, damping: f, push_max: f, rest_threshold: f, max_speed: f, sleep: i, continuous: i) -> i {
    with(|fl| {
        let Some(w) = fl.worlds.iter().position(|x| x.is_none()) else { return -1 };
        let z = Softness { bias_rate: 0.0, mass_scale: 0.0, impulse_scale: 0.0 };
        fl.worlds[w] = Some(World {
            gravity: v2(gx, gy),
            contact_hertz: hertz,
            contact_damping_ratio: damping,
            contact_speed: push_max,
            restitution_threshold: rest_threshold,
            max_linear_speed: max_speed,
            enable_sleep: sleep != 0,
            enable_continuous: continuous != 0,
            enable_warm_starting: true,
            step_index: 0,
            steps_taken: 0,
            inv_h: 0.0,
            inv_dt: 0.0,
            awake: Vec::new(),
            tb_flags: 0,
            tb_gravity: v2(gx, gy),
            rigid_zeta: 0.0,
            contact_softness: z,
            static_softness: z,
            rigid_softness: z,
            body_count: 0,
            shape_count: 0,
            c: contact::Contacts::default(),
            trees: [tree::Tree::new(16), tree::Tree::new(16), tree::Tree::new(16)],
        });
        w as i
    })
}
/// tb2.c 222-236: the world's handles freed (shapes, then bodies, in handle order, as tb2.c's loops)
pub unsafe fn tb_world_destroy(w: i) {
    if !floor_alive() {
        return;
    }
    with(|fl| {
        if w < 0 || w as usize >= MAX_WORLDS || fl.worlds[w as usize].is_none() {
            return;
        }
        let n = fl.shapes.a.len() as i32;
        for h in 0..n {
            let mine = fl.shapes.get(h).is_some_and(|s| fl.bodies.get(s.body).is_some_and(|b| b.world == w));
            if mine {
                fl.shapes.free(h);
            }
        }
        let n = fl.bodies.a.len() as i32;
        for h in 0..n {
            if fl.bodies.get(h).is_some_and(|b| b.world == w) {
                fl.bodies.free(h);
            }
        }
        // tb2.c 227-228: the world's joint handles, in handle order
        let n = fl.joints.a.len() as i32;
        for h in 0..n {
            if fl.joints.get(h).is_some_and(|j| j.0 == w) {
                fl.joints.free(h);
            }
        }
        fl.worlds[w as usize] = None;
    })
}
fn world_mut(fl: &mut Floor, w: i) -> Option<&mut World> {
    if w < 0 || w as usize >= MAX_WORLDS {
        return None;
    }
    fl.worlds[w as usize].as_mut()
}
/// tb2.c 119-122: flag 2 puts Box2D's gravity at 0 (tb2.c's integration applies the world's)
pub unsafe fn tb_world_set_flags(w: i, flags: i) {
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.tb_flags = flags;
            // (b2World_SetGravity's check, physics_world.c 3095: a kept invalid gravity leaves Box2D's as it was)
            let g = if flags & 2 != 0 { v2(0.0, 0.0) } else { wd.tb_gravity };
            if valid(g.x) && valid(g.y) {
                wd.gravity = g;
            }
        }
    })
}
/// tb2.c 129
pub unsafe fn tb_world_set_rigid_damping(w: i, zeta: f) {
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.rigid_zeta = zeta;
        }
    })
}
/// tb2.c 255-258
pub unsafe fn tb_world_set_gravity(w: i, gx: f, gy: f) {
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.tb_gravity = v2(gx, gy);
            // physics_world.c 3095 B2_CHECK_INPUT b2IsValidVec2 (tb2.c keeps worldGravity either way)
            if wd.tb_flags & 2 == 0 && valid(gx) && valid(gy) {
                wd.gravity = wd.tb_gravity;
            }
        }
    })
}
/// b2ClampFloat, math_functions.h
fn clamp_f(a: f, lo: f, hi: f) -> f {
    if a < lo { lo } else if a > hi { hi } else { a }
}
/// tb2.c 259, b2World_SetContactTuning (physics_world.c 1928-1946): B2_CHECK_INPUT b2IsValidFloat on each (1930-1932),
/// then each clamped to [0, FLT_MAX]
pub unsafe fn tb_world_tuning(w: i, hertz: f, damping: f, push_max: f) {
    if !(valid(hertz) && valid(damping) && valid(push_max)) {
        return;
    }
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.contact_hertz = clamp_f(hertz, 0.0, f::MAX);
            wd.contact_damping_ratio = clamp_f(damping, 0.0, f::MAX);
            wd.contact_speed = clamp_f(push_max, 0.0, f::MAX);
        }
    })
}
/// tb2.c 261, b2World_SetRestitutionThreshold (physics_world.c 1842-1856): B2_CHECK_INPUT b2IsValidFloat (1844),
/// then clamped to [0, FLT_MAX]
pub unsafe fn tb_world_restitution_threshold(w: i, v: f) {
    if !valid(v) {
        return;
    }
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.restitution_threshold = clamp_f(v, 0.0, f::MAX);
        }
    })
}
pub unsafe fn tb_world_warm_starting(w: i, on: i) {
    with(|fl| {
        if let Some(wd) = world_mut(fl, w) {
            wd.enable_warm_starting = on != 0;
        }
    })
}
/// tb2.c 263-270 (b2World_GetCounters: bodies and shapes by their id pools; no contacts in this piece)
pub unsafe fn tb_world_counters(w: i, out: *mut i) {
    let (b, s) = with(|fl| world_mut(fl, w).map_or((0, 0), |wd| (wd.body_count, wd.shape_count)));
    let (c2, c3) = with(|fl| world_mut(fl, w).map_or((0, 0), |wd| contact::counters(&wd.c)));
    let o = std::slice::from_raw_parts_mut(out, 4);
    o[0] = b;
    o[1] = s;
    o[2] = c2;
    o[3] = c3;
}
pub unsafe fn tb_world_step(w: i, dt: f, substeps: i) {
    // physics_world.c 886 B2_CHECK_INPUT b2IsValidFloat( timeStep ): the step does nothing
    if !valid(dt) {
        return;
    }
    with(|fl| step::world_step(fl, w, dt, substeps))
}
pub unsafe fn tb_world_step_read(w: i, dt: f, substeps: i, hs: *const i, n: i, out: *mut f) {
    tb_world_step(w, dt, substeps);
    tb_read_bodies(hs, n, out);
}
/// tb2.c 754 (snap.rs: the floor's own format, not Box2D's bytes): the snapshot's size; written into buf when buf is
/// given and cap holds it all. 0 for no such world
pub unsafe fn tb_world_snapshot(w: i, buf: *mut u8, cap: i) -> i {
    let Some(v) = with(|fl| snap::write(fl, w)) else { return 0 };
    if !buf.is_null() && cap >= 0 && v.len() <= cap as usize {
        std::ptr::copy_nonoverlapping(v.as_ptr(), buf, v.len());
    }
    v.len() as i
}
/// tb2.c 756-764 (snap.rs): 1 if it took, 0 with nothing changed
pub unsafe fn tb_world_restore(w: i, buf: *const u8, n: i) -> i {
    if buf.is_null() || n < 0 {
        return 0;
    }
    let b = std::slice::from_raw_parts(buf, n as usize);
    with(|fl| snap::restore(fl, w, b))
}
/// tb2.c 651-654 (ray.rs)
pub unsafe fn tb_world_raycast(w: i, x: f, y: f, dx: f, dy: f, cat: i, mask: i) {
    with(|fl| ray::world_raycast(fl, w, x, y, dx, dy, cat, mask));
}
/// tb2.c 659-663 (ray.rs)
pub unsafe fn tb_world_query(w: i, x0: f, y0: f, x1: f, y1: f, cat: i, mask: i) {
    with(|fl| ray::world_query(fl, w, x0, y0, x1, y1, cat, mask));
}

/// tb2.c 236-247 tb_counts (M4 surface item 2): [0] worlds in use, then bodies, shapes and joints each as handles in
/// use, table length (the highest handle made + 1) and capacity, [10] the per-body arrays' capacity
pub fn counts_of(fl: &Floor) -> [i32; 11] {
    let nw = fl.worlds.iter().filter(|w| w.is_some()).count() as i32;
    let t = |live: usize, n: usize, cap: usize| [live as i32, n as i32, cap as i32];
    let (b, s, j) = (t(fl.bodies.live(), fl.bodies.a.len(), fl.bodies.cap), t(fl.shapes.live(), fl.shapes.a.len(), fl.shapes.cap), t(fl.joints.live(), fl.joints.a.len(), fl.joints.cap));
    let mut o = [nw, b[0], b[1], b[2], s[0], s[1], s[2], j[0], j[1], j[2], fl.b_cap as i32];
    if fl.fault == 18 {
        // planted fault 18 (tests): the shapes' in-use count one high
        o[4] += 1;
    }
    o
}
pub unsafe fn tb_counts(out: *mut i) {
    let c = with(|fl| counts_of(fl));
    std::slice::from_raw_parts_mut(out, 11).copy_from_slice(&c);
}

// ------------------------------------------------------------------ bodies

/// tb2.c 292-324 (the def as tb2.c fills it) and b2CreateBody (body.c 173-330)
pub unsafe fn tb_body_create(w: i, ty: i, x: f, y: f, angle: f, lin: f, ang: f, gs: f, flags: i) -> i {
    with(|fl| {
        let huge = fl.huge();
        let lu = length_units();
        let Some(wd) = world_mut(fl, w) else { return -1 };
        let ty = if ty == 2 { BodyType::Dynamic } else if ty == 1 { BodyType::Kinematic } else { BodyType::Static };
        let q = rot_of(angle);
        let pi = wd.tb_flags & 2 != 0;
        let (d_lin, d_ang) = if pi { (0.0, 0.0) } else { (lin, ang) };
        let enable_sleep = flags & 1 != 0;
        let is_bullet = flags & 2 != 0;
        let lock_z = flags & 4 != 0;
        let def_awake = flags & 8 == 0;
        let enabled = flags & 16 == 0;
        let recycling = flags & 32 != 0;
        // (b2CreateBody's input checks: a place, rotation, damping or gravity scale not finite, or a damping under 0,
        // and Box2D answers its null id; tb2.c then gives no handle)
        let ok = valid(x) && valid(y) && valid(q.c) && valid(q.s) && valid(d_lin) && d_lin >= 0.0 && valid(d_ang) && d_ang >= 0.0 && valid(gs);
        if !ok {
            return -1;
        }
        // body.c 181-205
        let is_awake = (def_awake || !enable_sleep) && enabled;
        let set = if !enabled {
            Set::Disabled
        } else if ty == BodyType::Static {
            Set::Static
        } else if is_awake {
            Set::Awake
        } else {
            Set::Sleeping
        };
        // body.c 212-235: lock flags, then the sim's flags
        let mut fl_bits = if lock_z { LOCK_ANGULAR_Z } else { 0 };
        fl_bits |= if is_bullet { IS_BULLET } else { 0 };
        fl_bits |= if ty == BodyType::Dynamic { DYNAMIC_FLAG } else { 0 };
        fl_bits |= if enable_sleep { ENABLE_SLEEP } else { 0 };
        fl_bits |= if recycling { ENABLE_CONTACT_RECYCLING } else { 0 };
        let p = v2(x, y);
        let b = Body {
            world: w,
            ty,
            set,
            p,
            q,
            center: p,
            center0: p,
            rotation0: q,
            local_center: V2_ZERO,
            force: V2_ZERO,
            torque: 0.0,
            inv_mass: 0.0,
            inv_inertia: 0.0,
            min_extent: huge,
            max_extent: 0.0,
            linear_damping: d_lin,
            angular_damping: d_ang,
            gravity_scale: gs,
            v: V2_ZERO,
            w: 0.0,
            dp: V2_ZERO,
            dq: ROT_IDENTITY,
            mass: 0.0,
            inertia: 0.0,
            // b2DefaultBodyDef (types.c 39): 0.05 * length units; safety factor 0.5
            sleep_threshold: 0.05f32 * lu,
            sleep_time: 0.0,
            safety_factor: 0.5,
            flags: fl_bits,
            shapes: Vec::new(),
            b_lin: lin,
            b_ang: ang,
            b_gs: gs,
            b_rest: false,
            q_cache: None,
            head_contact: -1,
            contact_count: 0,
        };
        wd.body_count += 1;
        let h = fl.bodies.alloc(b);
        // tb2.c bodyParams 273-285
        if h as usize >= fl.b_cap {
            let mut c = if fl.b_cap != 0 { fl.b_cap } else { 256 };
            while c <= h as usize {
                c *= 2;
            }
            fl.b_cap = c;
        }
        if set == Set::Awake {
            fl.worlds[w as usize].as_mut().unwrap().awake.push(h);
            // body.c 318-322: an enabled dynamic or kinematic body gets an island
            island::create_island_for_body(fl, w as i32, 2, h);
        }
        if set == Set::Sleeping {
            fl.unimplemented("body created asleep");
        }
        h
    })
}
fn leave_awake(fl: &mut Floor, h: i32) {
    let Some(b) = fl.bodies.get(h) else { return };
    if b.set != Set::Awake {
        return;
    }
    let w = b.world as usize;
    if let Some(wd) = fl.worlds[w].as_mut() {
        if let Some(k) = wd.awake.iter().position(|&x| x == h) {
            wd.awake.swap_remove(k);
        }
    }
}
/// tb2.c 348-354: the body's shapes go with it (tbFreeBodyParts), then the body
pub unsafe fn tb_body_destroy(h: i) {
    if !floor_alive() {
        return;
    }
    with(|fl| {
        let Some(b) = fl.bodies.get(h) else { return };
        let (w, shapes) = (b.world, b.shapes.clone());
        // body.c 358-370: its joints first, head first (each wakes both bodies); tb2.c tbFreeBodyParts frees their
        // handles in that order
        for id in joint::body_joints(fl, w, h) {
            if let Some(jh) = (0..fl.joints.a.len() as i32).find(|&k| fl.joints.get(k) == Some(&(w, id))) {
                fl.joints.free(jh);
            }
            joint::destroy(fl, w, id);
        }
        // b2DestroyBody (body.c): its contacts, then each shape head first: proxy, shape id
        contact::destroy_body_contacts(fl, h);
        for s in shapes {
            contact::destroy_proxy(fl, s);
            let id = fl.shapes.get(s).unwrap().id;
            if let Some(wd) = world_mut(fl, w) {
                wd.c.shape_ids.free_id(id);
                wd.c.shape_of[id as usize] = -1;
                if let Ok(k) = wd.c.handles.binary_search(&s) {
                    wd.c.handles.remove(k);
                }
            }
            fl.shapes.free(s);
            if let Some(wd) = world_mut(fl, w) {
                wd.shape_count -= 1;
            }
        }
        // body.c 404-421: out of its island, then its set
        island::destroy_body(fl, h);
        leave_awake(fl, h);
        if let Some(wd) = world_mut(fl, w) {
            wd.body_count -= 1;
        }
        fl.bodies.free(h);
    })
}
pub unsafe fn tb_body_world(h: i) -> i {
    with(|fl| fl.bodies.get(h).map_or(-1, |b| b.world))
}
pub unsafe fn tb_shape_world(h: i) -> i {
    with(|fl| fl.shapes.get(h).and_then(|s| fl.bodies.get(s.body)).map_or(-1, |b| b.world))
}
/// tb2.c 358-396: x, y, angle (atan2f, cached by the rotation's bits), and the velocities of an awake body, else zeros
pub unsafe fn tb_read_bodies(hs: *const i, n: i, out: *mut f) {
    if n <= 0 {
        return;
    }
    let hs = std::slice::from_raw_parts(hs, n as usize);
    let out = std::slice::from_raw_parts_mut(out, n as usize * 6);
    with(|fl| {
        for (k, &h) in hs.iter().enumerate() {
            let o = &mut out[k * 6..k * 6 + 6];
            let Some(b) = fl.bodies.get_mut(h) else {
                o.fill(0.0);
                continue;
            };
            o[0] = b.p.x;
            o[1] = b.p.y;
            let (c, s) = (b.q.c.to_bits(), b.q.s.to_bits());
            o[2] = match b.q_cache {
                Some((qc, qs, a)) if qc == c && qs == s => a,
                _ => {
                    let a = angle_of(b.q);
                    b.q_cache = Some((c, s, a));
                    a
                }
            };
            if b.set == Set::Awake {
                o[3] = b.v.x;
                o[4] = b.v.y;
                o[5] = b.w;
            } else {
                o[3] = 0.0;
                o[4] = 0.0;
                o[5] = 0.0;
            }
        }
    })
}
pub unsafe fn tb_body_read(h: i, out: *mut f) {
    tb_read_bodies(&h, 1, out)
}
fn body_mut(fl: &mut Floor, h: i) -> Option<&mut Body> {
    fl.bodies.get_mut(h)
}
/// b2WakeBody (island.rs)
fn wake(fl: &mut Floor, h: i32) {
    island::wake_body(fl, h);
}
/// tb2.c 400-404, b2Body_SetTransform (body.c 730-772; the fat boxes are the broad phase's, a later piece) and
/// tbRefreshSleeping (tb2.c, a sleeping body only)
pub unsafe fn tb_body_set_transform(h: i, x: f, y: f, angle: f) {
    with(|fl| {
        let q = rot_of(angle);
        // body.c 732-733 B2_CHECK_INPUT b2IsValidPos, b2IsValidRot (math_functions.c 40-53: NaN, infinity, then
        // math_functions.h 334-339 b2IsNormalizedRot): an invalid rotation makes the call do nothing (core.h 153-160)
        if !(valid(x) && valid(y) && valid(q.c) && valid(q.s)) {
            return;
        }
        let qq = q.s * q.s + q.c * q.c;
        if !(1.0f32 - 0.0006f32 < qq && qq < 1.0f32 + 0.0006f32) {
            return;
        }
        let Some(b) = body_mut(fl, h) else { return };
        b.p = v2(x, y);
        b.q = q;
        b.center = transform_world_point(b.p, b.q, b.local_center);
        b.rotation0 = b.q;
        b.center0 = b.center;
        contact::refresh_body_boxes(fl, h, true);
        // tb2.c 403 tbRefreshSleeping
        island::refresh_sleeping(fl, h);
    })
}
/// tb2.c 420-423, b2Body_SetLinearVelocity (body.c 808-835)
pub unsafe fn tb_body_set_velocity(h: i, vx: f, vy: f) {
    // body.c 810 B2_CHECK_INPUT b2IsValidVec2
    if !(valid(vx) && valid(vy)) {
        return;
    }
    with(|fl| {
        let Some(b) = fl.bodies.get(h) else { return };
        if b.ty == BodyType::Static {
            return;
        }
        let v = v2(vx, vy);
        if length_sq(v) > 0.0 {
            wake(fl, h);
        }
        let b = body_mut(fl, h).unwrap();
        if b.set != Set::Awake {
            return;
        }
        b.v = v;
    })
}
/// tb2.c 424-427, b2Body_SetAngularVelocity (body.c 837-860)
pub unsafe fn tb_body_set_angular_velocity(h: i, w: f) {
    // body.c 839 B2_CHECK_INPUT b2IsValidFloat
    if !valid(w) {
        return;
    }
    with(|fl| {
        let Some(b) = fl.bodies.get(h) else { return };
        if b.ty == BodyType::Static || b.flags & LOCK_ANGULAR_Z != 0 {
            return;
        }
        if w != 0.0 {
            wake(fl, h);
        }
        let b = body_mut(fl, h).unwrap();
        if b.set != Set::Awake {
            return;
        }
        b.w = w;
    })
}
/// the common head of body.c's appliers (960-1136): dynamic and not disabled; wake if asked; the body if awake
fn applier(fl: &mut Floor, h: i32, wake_it: bool) -> Option<&mut Body> {
    let b = fl.bodies.get(h)?;
    if b.ty != BodyType::Dynamic || b.set == Set::Disabled {
        return None;
    }
    if wake_it && b.set == Set::Sleeping {
        wake(fl, h);
    }
    let b = fl.bodies.get_mut(h)?;
    if b.set == Set::Awake { Some(b) } else { None }
}
/// b2LimitVelocity, body.c 25-32
fn limit_velocity(b: &mut Body, max_linear_speed: f32) {
    let v2_ = length_sq(b.v);
    if v2_ > max_linear_speed * max_linear_speed {
        b.v = mul_sv(max_linear_speed / v2_.sqrt(), b.v);
    }
}
fn max_speed_of(fl: &Floor, h: i32) -> f32 {
    let w = fl.bodies.get(h).map_or(-1, |b| b.world);
    if w < 0 { 0.0 } else { fl.worlds[w as usize].as_ref().map_or(0.0, |x| x.max_linear_speed) }
}
/// tb2.c 428-431, b2Body_ApplyLinearImpulse (body.c 1047-1077)
pub unsafe fn tb_body_apply_impulse(h: i, ix: f, iy: f, px: f, py: f, wake: i) {
    // body.c 1049-1050 B2_CHECK_INPUT b2IsValidVec2 (impulse), b2IsValidPos (point)
    if !(valid(ix) && valid(iy) && valid(px) && valid(py)) {
        return;
    }
    with(|fl| {
        let ms = max_speed_of(fl, h);
        let Some(b) = applier(fl, h, wake != 0) else { return };
        let impulse = v2(ix, iy);
        b.v = mul_add(b.v, b.inv_mass, impulse);
        b.w += b.inv_inertia * cross(sub_pos(v2(px, py), b.center), impulse);
        limit_velocity(b, ms);
    })
}
/// tb2.c 432-435, b2Body_ApplyForce (body.c 960-985)
pub unsafe fn tb_body_apply_force(h: i, fx: f, fy: f, px: f, py: f, wake: i) {
    // body.c 962-963 B2_CHECK_INPUT b2IsValidVec2 (force), b2IsValidPos (point)
    if !(valid(fx) && valid(fy) && valid(px) && valid(py)) {
        return;
    }
    with(|fl| {
        let Some(b) = applier(fl, h, wake != 0) else { return };
        let force = v2(fx, fy);
        b.force = add(b.force, force);
        b.torque += cross(sub_pos(v2(px, py), b.center), force);
    })
}
/// tb2.c 436-439, b2Body_ApplyForceToCenter (body.c 987-1010)
pub unsafe fn tb_body_apply_force_center(h: i, fx: f, fy: f, wake: i) {
    // body.c 989 B2_CHECK_INPUT b2IsValidVec2
    if !(valid(fx) && valid(fy)) {
        return;
    }
    with(|fl| {
        let Some(b) = applier(fl, h, wake != 0) else { return };
        b.force = add(b.force, v2(fx, fy));
    })
}
/// tb2.c 440-443, b2Body_ApplyTorque (body.c 1012-1033)
pub unsafe fn tb_body_apply_torque(h: i, t: f, wake: i) {
    // body.c 1014 B2_CHECK_INPUT b2IsValidFloat
    if !valid(t) {
        return;
    }
    with(|fl| {
        let Some(b) = applier(fl, h, wake != 0) else { return };
        b.torque += t;
    })
}
/// tb2.c 444-447, b2Body_ApplyAngularImpulse (body.c 1109-1136)
pub unsafe fn tb_body_apply_angular_impulse(h: i, t: f, wake: i) {
    // body.c 1111 B2_CHECK_INPUT b2IsValidFloat
    if !valid(t) {
        return;
    }
    with(|fl| {
        let Some(b) = applier(fl, h, wake != 0) else { return };
        b.w += b.inv_inertia * t;
    })
}
/// tb2.c 448-455, b2Body_SetLinearDamping and SetAngularDamping (body.c 1527-1560)
pub unsafe fn tb_body_set_damping(h: i, lin: f, ang: f) {
    with(|fl| {
        let w = fl.bodies.get(h).map_or(-1, |b| b.world);
        let pi = world_mut(fl, w).is_some_and(|wd| wd.tb_flags & 2 != 0);
        let Some(b) = body_mut(fl, h) else { return };
        b.b_lin = lin;
        b.b_ang = ang;
        if pi {
            return;
        }
        // body.c 1529 and 1554 B2_CHECK_INPUT, each setter alone (tb2.c calls both; bLin, bAng set above first)
        if valid(lin) && lin >= 0.0 {
            b.linear_damping = lin;
        }
        if valid(ang) && ang >= 0.0 {
            b.angular_damping = ang;
        }
    })
}
/// tb2.c 456-460, b2Body_SetGravityScale (body.c 1577-1593)
pub unsafe fn tb_body_set_gravity_scale(h: i, g: f) {
    with(|fl| {
        let Some(b) = body_mut(fl, h) else { return };
        b.b_gs = g;
        // body.c 1580 B2_CHECK_INPUT b2IsValidFloat (tb2.c sets bGs first)
        if valid(g) {
            b.gravity_scale = g;
        }
    })
}
pub unsafe fn tb_body_set_type(h: i, _ty: i) {
    with(|fl| {
        if fl.bodies.get(h).is_some() {
            fl.unimplemented("tb_body_set_type");
        }
    })
}
/// tb2.c tb_body_enable: b2Body_Enable (body.c 1834-1900) and b2Body_Disable (body.c 1763-1832)
pub unsafe fn tb_body_enable(h: i, on: i) {
    with(|fl| {
        let Some(b) = fl.bodies.get(h) else { return };
        let (set, ty, w, shapes) = (b.set, b.ty, b.world, b.shapes.clone());
        if joint::joint_count(fl, w, h) > 0 {
            fl.unimplemented("enable or disable a body with joints");
        }
        if on == 0 {
            if set == Set::Disabled {
                return;
            }
            // contacts (waking the other bodies: none sleep in this piece), island (none), proxies, then the sim goes
            // to the disabled set (b2TransferBody: swap-removed from the awake set; the state is dropped)
            contact::destroy_body_contacts(fl, h);
            if fl.bodies.get(h).unwrap().set == Set::Sleeping {
                fl.unimplemented("disable a sleeping body");
            }
            for s in &shapes {
                contact::destroy_proxy(fl, *s);
            }
            // body.c 1810 b2RemoveBodyFromIsland
            island::disable_body(fl, h);
            leave_awake(fl, h);
            fl.bodies.get_mut(h).unwrap().set = Set::Disabled;
        } else {
            if set != Set::Disabled {
                return;
            }
            // b2TransferBody into the static or the awake set: an awake body gets b2_identityBodyState, appended
            let to = if ty == BodyType::Static { Set::Static } else { Set::Awake };
            let b = fl.bodies.get_mut(h).unwrap();
            b.set = to;
            if to == Set::Awake {
                b.v = V2_ZERO;
                b.w = 0.0;
                b.dp = V2_ZERO;
                b.dq = ROT_IDENTITY;
                world_mut(fl, w).unwrap().awake.push(h);
            }
            // the shapes' proxies, forcePairCreation true, in the body's list order (head first)
            for s in &shapes {
                contact::create_proxy(fl, *s, true);
            }
            // body.c 1870-1873
            if to == Set::Awake {
                island::create_island_for_body(fl, w, 2, h);
            }
        }
    })
}
/// tb2.c 405-408 tb_body_is_awake, b2Body_IsAwake (body.c): 1 when the body's solver set is the awake set
pub unsafe fn tb_body_is_awake(h: i) -> i {
    if h < 0 {
        return 0;
    }
    with(|fl| fl.bodies.get(h).map_or(0, |b| (b.set == Set::Awake) as i))
}
pub unsafe fn tb_body_set_awake(h: i, on: i) {
    with(|fl| {
        // tb2.c 470-473, b2Body_SetAwake (island.rs)
        island::set_awake(fl, h, on != 0);
    })
}
/// tb2.c 410-414, b2Body_SetSleepThreshold (body.c 1690-1703)
pub unsafe fn tb_body_set_sleep_threshold(h: i, v: f) {
    with(|fl| {
        // body.c 1692 B2_CHECK_INPUT valid and >= 0
        if !(valid(v) && v >= 0.0) {
            return;
        }
        if let Some(b) = body_mut(fl, h) {
            b.sleep_threshold = v;
        }
    })
}
/// tb2.c 416-419 (read by tb2.c's recolor, a later piece)
pub unsafe fn tb_body_set_rest_rule(h: i, on: i) {
    with(|fl| {
        if let Some(b) = body_mut(fl, h) {
            b.b_rest = on != 0;
        }
    })
}
/// tb2.c 474-477, b2Body_SetBullet: the flag (continuous is a later piece; step.rs counts a fast bullet)
pub unsafe fn tb_body_set_bullet(h: i, on: i) {
    with(|fl| {
        if let Some(b) = body_mut(fl, h) {
            b.flags = if on != 0 { b.flags | IS_BULLET } else { b.flags & !IS_BULLET };
        }
    })
}
/// tb2.c 478-481, b2Body_EnableContactRecycling: the flag (read by the contacts, a later piece)
pub unsafe fn tb_body_set_recycling(h: i, on: i) {
    with(|fl| {
        if let Some(b) = body_mut(fl, h) {
            b.flags = if on != 0 { b.flags | ENABLE_CONTACT_RECYCLING } else { b.flags & !ENABLE_CONTACT_RECYCLING };
        }
    })
}
/// tb2.c 482-485, b2Body_EnableSleeping (body.c 1733-1758)
pub unsafe fn tb_body_set_sleep(h: i, on: i) {
    with(|fl| {
        let Some(b) = body_mut(fl, h) else { return };
        let flag = b.flags & ENABLE_SLEEP == ENABLE_SLEEP;
        if (on != 0) == flag {
            return;
        }
        b.flags = if on != 0 { b.flags | ENABLE_SLEEP } else { b.flags & !ENABLE_SLEEP };
        if on == 0 {
            wake(fl, h);
        }
    })
}
/// tb2.c 486-492, b2Body_SetMotionLocks (body.c 1925-1972): angular lock only, as tb2.c asks
pub unsafe fn tb_body_set_fixed_rotation(h: i, on: i) {
    with(|fl| {
        let Some(b) = body_mut(fl, h) else { return };
        let new_flags = (b.flags & (LOCK_LINEAR_X | LOCK_LINEAR_Y)) | if on != 0 { LOCK_ANGULAR_Z } else { 0 };
        if b.flags & ALL_LOCKS != new_flags {
            b.flags &= !ALL_LOCKS;
            b.flags |= new_flags;
            if b.set == Set::Awake {
                if new_flags & LOCK_LINEAR_X != 0 {
                    b.v.x = 0.0;
                }
                if new_flags & LOCK_LINEAR_Y != 0 {
                    b.v.y = 0.0;
                }
                if new_flags & LOCK_ANGULAR_Z != 0 {
                    b.w = 0.0;
                }
            }
            update_mass(fl, h);
        }
    })
}
/// tb2.c 504-508, b2Body_SetMassData (body.c 1430-1480)
pub unsafe fn tb_body_set_mass(h: i, mass: f, cx: f, cy: f, inertia: f) {
    // body.c 1432-1434 B2_CHECK_INPUT: the call does nothing
    if !(valid(mass) && mass >= 0.0) || !(valid(inertia) && inertia >= 0.0) || !(valid(cx) && valid(cy)) {
        return;
    }
    with(|fl| {
        let huge = fl.huge();
        let Some(b) = fl.bodies.get_mut(h) else { return };
        b.mass = mass;
        b.inertia = inertia;
        b.local_center = v2(cx, cy);
        let old_center = b.center;
        let center = transform_world_point(b.p, b.q, b.local_center);
        b.center = center;
        b.center0 = center;
        if b.set == Set::Awake {
            let delta_linear = cross_sv(b.w, sub_pos(b.center, old_center));
            b.v = add(b.v, delta_linear);
        }
        b.inv_mass = if b.mass > 0.0 { 1.0 / b.mass } else { 0.0 };
        b.inv_inertia = if b.inertia > 0.0 { 1.0 / b.inertia } else { 0.0 };
        b.min_extent = huge;
        b.max_extent = 0.0;
        let lc = b.local_center;
        let shapes = b.shapes.clone();
        let mut ext = Vec::new();
        for s in shapes {
            if let Some(sh) = fl.shapes.get(s) {
                ext.push(shape_extent(sh, lc));
            }
        }
        let b = fl.bodies.get_mut(h).unwrap();
        for (mn, mx) in ext {
            b.min_extent = min_f(b.min_extent, mn);
            b.max_extent = max_f(b.max_extent, mx);
        }
        // body.c 1495-1499: a fixed rotation body (b2_fixedRotation is b2_lockAngularZ, body.h 62) keeps no inertia.
        // (1490-1493 clear each contact's b2_simRelativeTransformValid: the floor's contacts keep no such flag)
        if b.flags & LOCK_ANGULAR_Z != 0 {
            b.inertia = 0.0;
            b.inv_inertia = 0.0;
        }
    })
}
pub unsafe fn tb_body_reset_mass(h: i) {
    with(|fl| update_mass(fl, h))
}
pub unsafe fn tb_body_mass(h: i, out: *mut f) {
    let o = std::slice::from_raw_parts_mut(out, 4);
    with(|fl| match fl.bodies.get(h) {
        Some(b) => {
            o[0] = b.mass;
            o[1] = b.local_center.x;
            o[2] = b.local_center.y;
            o[3] = b.inertia;
        }
        None => o.fill(0.0),
    })
}
/// tb2.c 517-543 (cap at most 256 contacts)
pub unsafe fn tb_body_contacts(h: i, out: *mut f, cap: i) -> i {
    if h < 0 || cap <= 0 {
        return 0;
    }
    let v = with(|fl| contact::body_contacts(fl, h, (if cap > 256 { 256 } else { cap }) as usize));
    std::slice::from_raw_parts_mut(out, v.len()).copy_from_slice(&v);
    (v.len() / 13) as i
}
/// tb2.c 775-794 (cap at most 256 contacts)
pub unsafe fn tb_body_warm_save(h: i, out: *mut f, cap: i) -> i {
    if h < 0 || cap <= 0 {
        return 0;
    }
    let v = with(|fl| contact::body_warm(fl, h, (if cap > 256 { 256 } else { cap }) as usize));
    std::slice::from_raw_parts_mut(out, v.len()).copy_from_slice(&v);
    (v.len() / 9) as i
}
/// tb2.c 799-847 (M4 surface item 4; at most 256 records; a count under 0 reads as none: tb2.c's memset would be
/// handed a huge size there, so no caller passes one)
pub unsafe fn tb_body_warm_load(h: i, recs: *const f, n: i) {
    if h < 0 {
        return;
    }
    let n = if n > 256 { 256 } else if n < 0 { 0 } else { n };
    let r: &[f32] = if n > 0 { std::slice::from_raw_parts(recs, n as usize * 9) } else { &[] };
    with(|fl| contact::body_warm_load(fl, h, r));
}

// ------------------------------------------------------------------ mass

/// b2ComputeShapeMass for the shapes of this piece: geometry.c 221-229 (circle), 235-262 (capsule); a segment has none
fn shape_mass(s: &Shape) -> (f32, V2, f32) {
    let density = s.density;
    match s.geom {
        Geom::Circle { c, r } => {
            let rr = r * r;
            let mass = density * B2_PI * rr;
            (mass, c, mass * 0.5 * rr)
        }
        Geom::Capsule { c1, c2, r } => {
            let radius = r;
            let rr = radius * radius;
            let p1 = c1;
            let p2 = c2;
            let length = length(sub(p2, p1));
            let ll = length * length;
            let circle_mass = density * (B2_PI * radius * radius);
            let box_mass = density * (2.0 * radius * length);
            let mass = circle_mass + box_mass;
            let center = v2(0.5 * (p1.x + p2.x), 0.5 * (p1.y + p2.y));
            let lc = 4.0 * radius / (3.0 * B2_PI);
            let h = 0.5 * length;
            let circle_inertia = circle_mass * (0.5 * rr + h * h + 2.0 * h * lc);
            let box_inertia = box_mass * (4.0 * rr + ll) / 12.0;
            // (about the capsule's own centre: b2UpdateBodyMassData adds the shift, body.c)
            (mass, center, circle_inertia + box_inertia)
        }
        Geom::Polygon(ref p) => polygon::polygon_mass(p, density),
        Geom::Segment { .. } => (0.0, V2_ZERO, 0.0),
    }
}
/// B2_PI, math_types.h 90 (3.14159265359f: the same f32 as std's PI)
pub const B2_PI: f32 = 3.14159265359;

/// b2ComputeShapeExtent, shape.c 923-945 (min, max)
fn shape_extent(s: &Shape, local_center: V2) -> (f32, f32) {
    match s.geom {
        Geom::Capsule { c1, c2, r } => {
            let a = sub(c1, local_center);
            let b = sub(c2, local_center);
            (r, max_f(length_sq(a), length_sq(b)).sqrt() + r)
        }
        Geom::Circle { c, r } => (r, length(sub(c, local_center)) + r),
        // shape.c: a segment's extent (min 0, max the farther end)
        Geom::Segment { p1, p2 } => {
            let a = sub(p1, local_center);
            let b = sub(p2, local_center);
            (0.0, max_f(length_sq(a), length_sq(b)).sqrt())
        }
        Geom::Polygon(ref p) => polygon::polygon_extent(p, local_center, (100.0f32 * 1000.0f32) * length_units()),
    }
}

/// b2UpdateBodyMassData, body.c 527-665
fn update_mass(fl: &mut Floor, h: i32) {
    let huge = fl.huge();
    let Some(b) = fl.bodies.get(h) else { return };
    // (a static body reads none of its shapes below: no copy of them, which made building a map's walls, one static
    // body with many shapes, a copy of every shape so far at each new one)
    let shapes: Vec<Shape> = if b.ty == BodyType::Static { Vec::new() } else { b.shapes.iter().filter_map(|&s| fl.shapes.get(s).cloned()).collect() };
    let b = fl.bodies.get_mut(h).unwrap();
    b.mass = 0.0;
    b.inertia = 0.0;
    b.inv_mass = 0.0;
    b.inv_inertia = 0.0;
    b.local_center = V2_ZERO;
    b.min_extent = huge;
    b.max_extent = 0.0;
    if b.ty != BodyType::Dynamic {
        b.center = b.p;
        b.center0 = b.center;
        if b.ty == BodyType::Kinematic {
            for s in &shapes {
                let (mn, mx) = shape_extent(s, V2_ZERO);
                b.min_extent = min_f(b.min_extent, mn);
                b.max_extent = max_f(b.max_extent, mx);
            }
        }
        return;
    }
    let mut masses: Vec<(f32, V2, f32)> = Vec::with_capacity(shapes.len());
    let mut local_center = V2_ZERO;
    for s in &shapes {
        if s.density == 0.0 {
            masses.push((0.0, V2_ZERO, 0.0));
            continue;
        }
        let md = shape_mass(s);
        b.mass += md.0;
        local_center = mul_add(local_center, md.0, md.1);
        masses.push(md);
    }
    if b.mass > 0.0 {
        b.inv_mass = 1.0 / b.mass;
        local_center = mul_sv(b.inv_mass, local_center);
    }
    for md in &masses {
        if md.0 == 0.0 {
            continue;
        }
        let offset = sub(local_center, md.1);
        let inertia = md.2 + md.0 * dot(offset, offset);
        b.inertia += inertia;
    }
    if b.inertia > 0.0 && b.flags & LOCK_ANGULAR_Z == 0 {
        b.inv_inertia = 1.0 / b.inertia;
    } else {
        b.inertia = 0.0;
        b.inv_inertia = 0.0;
    }
    let old_center = b.center;
    b.local_center = local_center;
    b.center = transform_world_point(b.p, b.q, b.local_center);
    b.center0 = b.center;
    if b.set == Set::Awake {
        let delta_linear = cross_sv(b.w, sub_pos(b.center, old_center));
        b.v = add(b.v, delta_linear);
    }
    for s in &shapes {
        let (mn, mx) = shape_extent(s, local_center);
        b.min_extent = min_f(b.min_extent, mn);
        b.max_extent = max_f(b.max_extent, mx);
    }
}

// ------------------------------------------------------------------ shapes

/// tb2.c 566-600 finishShape and b2CreateShape's input checks; the shape goes at the head of its body's list
/// (b2CreateShapeInternal), and the body's mass is updated unless the def says not (tb_def flag 16)
fn make_shape(fl: &mut Floor, b: i32, geom: Geom, ok: bool) -> i32 {
    let Some(body) = fl.bodies.get(b) else { return -1 };
    let w = body.world;
    let moving_wall = body.ty == BodyType::Dynamic && matches!(geom, Geom::Capsule { .. } | Geom::Segment { .. });
    let d = fl.def;
    if !ok || !valid(d.density) || d.density < 0.0 || !valid(d.friction) || d.friction < 0.0 || !valid(d.restitution) || d.restitution < 0.0 {
        return -1;
    }
    let s = Shape {
        body: b,
        geom,
        density: d.density,
        friction: d.friction,
        restitution: d.restitution,
        cat: d.cat,
        mask: d.mask,
        group: d.group,
        flags: d.flags,
        presolve: d.flags & 2 != 0,
        fast: false,
        tangent_speed: 0.0,
        id: -1,
        aabb: contact::Aabb::default(),
        fat: contact::Aabb::default(),
        margin: contact::shape_margin(&geom, length_units()),
        proxy: -1,
        moved: false,
        proxy_id: -1,
    };
    let enabled = body.set != Set::Disabled;
    let h = fl.shapes.alloc(s);
    fl.bodies.get_mut(b).unwrap().shapes.insert(0, h);
    let wd = world_mut(fl, w).unwrap();
    wd.shape_count += 1;
    let id = wd.c.shape_ids.alloc();
    if wd.c.shape_of.len() <= id as usize {
        wd.c.shape_of.resize(id as usize + 1, -1);
    }
    wd.c.shape_of[id as usize] = h;
    let k = wd.c.handles.partition_point(|&x| x < h);
    wd.c.handles.insert(k, h);
    fl.shapes.get_mut(h).unwrap().id = id;
    // b2CreateShapeInternal (shape.c 174): a proxy unless the body is disabled, forcePairCreation =
    // def->invokeContactCreation || isSensor, and b2DefaultShapeDef (types.c 68) sets invokeContactCreation (tb2.c
    // 547 keeps it): a new static shape's leaf is marked too
    if enabled {
        contact::create_proxy(fl, h, true);
    }
    if d.flags & 16 == 0 {
        update_mass(fl, b);
    }
    if d.flags & 1 != 0 {
        fl.unimplemented("sensor shape");
    }
    // (every shape of every body comes through here and a body's type never changes (tb_body_set_type stops), so this
    // sees each capsule or segment a moving body will ever carry: the build's are counted for floor_gap's dry run; one
    // made after its world stepped was not in that dry run, so it stops its room here, before any contact can need it.
    // A kinematic one is never counted: Box2D pairs a kinematic body only with a dynamic one, and a dynamic wall is
    // already refused, so a kinematic capsule only ever meets circles and polygons)
    if moving_wall {
        fl.moving_walls += 1;
        if world_mut(fl, w).map_or(false, |wd| wd.steps_taken > 0) {
            fl.moving_walls_late += 1;
            // (floor-only: no engine has that contact, so the room stops here; the compare build links one that does)
            #[cfg(floor_only)]
            fl.unimplemented("a capsule or segment made on a moving body during play");
        }
    }
    h
}
pub unsafe fn tb_shape_circle(b: i, cx: f, cy: f, r: f) -> i {
    with(|fl| make_shape(fl, b, Geom::Circle { c: v2(cx, cy), r }, valid(cx) && valid(cy) && valid(r) && r >= 0.0))
}
/// shape.c 311-327: two ends within the linear slop: no shape
pub unsafe fn tb_shape_capsule(b: i, x1: f, y1: f, x2: f, y2: f, r: f) -> i {
    with(|fl| {
        let slop = fl.linear_slop();
        let (c1, c2) = (v2(x1, y1), v2(x2, y2));
        let d = sub(c2, c1);
        let ok = valid(x1) && valid(y1) && valid(x2) && valid(y2) && valid(r) && r >= 0.0 && length_sq(d) > slop * slop;
        make_shape(fl, b, Geom::Capsule { c1, c2, r }, ok)
    })
}
pub unsafe fn tb_shape_segment(b: i, x1: f, y1: f, x2: f, y2: f) -> i {
    with(|fl| {
        let slop = fl.linear_slop();
        let (p1, p2) = (v2(x1, y1), v2(x2, y2));
        let ok = valid(x1) && valid(y1) && valid(x2) && valid(y2) && length_sq(sub(p2, p1)) > slop * slop;
        make_shape(fl, b, Geom::Segment { p1, p2 }, ok)
    })
}
/// tb2.c 588-597 tb_shape_polygon: at most B2_MAX_POLYGON_VERTICES points, b2ComputeHull, -1 on an empty hull, then
/// b2MakePolygon(hull, radius) and b2CreatePolygonShape (shape.c 329-333, b2IsValidPolygon 238-266)
pub unsafe fn tb_shape_polygon(b: i, pts: *const f, n: i, radius: f) -> i {
    if b < 0 {
        return -1;
    }
    let n = if n > polygon::MAX_POLYGON_VERTICES as i { polygon::MAX_POLYGON_VERTICES as i } else { n };
    let mut p = [V2_ZERO; polygon::MAX_POLYGON_VERTICES];
    for i in 0..(if n > 0 { n as usize } else { 0 }) {
        p[i] = v2(*pts.add(i * 2), *pts.add(i * 2 + 1));
    }
    with(|fl| {
        let hull = polygon::compute_hull(&p[..(if n > 0 { n as usize } else { 0 })], fl.linear_slop());
        if hull.count == 0 {
            return -1;
        }
        let poly = polygon::make_polygon(&hull, radius);
        let vv = |q: V2| valid(q.x) && valid(q.y);
        let mut ok = poly.count >= 1 && poly.count <= polygon::MAX_POLYGON_VERTICES && valid(poly.radius) && poly.radius >= 0.0;
        ok = ok && vv(poly.centroid);
        for i in 0..poly.count {
            ok = ok && vv(poly.vertices[i]) && vv(poly.normals[i]);
        }
        make_shape(fl, b, Geom::Polygon(poly), ok)
    })
}
/// tb2.c 608-613, b2DestroyShape (shape.c): off its body's list; the body's mass updated if asked
pub unsafe fn tb_shape_destroy(h: i, update_mass_: i) {
    if !floor_alive() {
        return;
    }
    with(|fl| {
        let Some(s) = fl.shapes.get(h) else { return };
        let (b, id) = (s.body, s.id);
        let w = fl.bodies.get(b).map_or(-1, |x| x.world);
        // b2DestroyShape: the shape's contacts, then b2DestroyShapeInternal: unlink, proxy, shape id
        contact::destroy_shape_contacts(fl, b, id);
        if let Some(body) = fl.bodies.get_mut(b) {
            body.shapes.retain(|&x| x != h);
        }
        contact::destroy_proxy(fl, h);
        fl.shapes.free(h);
        if let Some(wd) = world_mut(fl, w) {
            wd.shape_count -= 1;
            wd.c.shape_ids.free_id(id);
            wd.c.shape_of[id as usize] = -1;
            if let Ok(k) = wd.c.handles.binary_search(&h) {
                wd.c.handles.remove(k);
            }
        }
        if update_mass_ != 0 {
            update_mass(fl, b);
        }
    })
}
fn shape_mut(fl: &mut Floor, h: i) -> Option<&mut Shape> {
    fl.shapes.get_mut(h)
}
/// tb2.c 614-618 (read by the contacts, a later piece)
pub unsafe fn tb_shape_set_material(h: i, friction: f, restitution: f) {
    with(|fl| {
        if let Some(s) = shape_mut(fl, h) {
            // shape.c 1304 and 1328 B2_CHECK_INPUT b2IsValidFloat and >= 0, each call alone
            if valid(friction) && friction >= 0.0 {
                s.friction = friction;
            }
            if valid(restitution) && restitution >= 0.0 {
                s.restitution = restitution;
            }
        }
    })
}
pub unsafe fn tb_shape_set_filter(h: i, cat: i, mask: i, group: i) {
    with(|fl| {
        // b2Shape_SetFilter (shape.c 1446-1469): nothing when unchanged, else b2ResetProxy (the leaf made anew when
        // the category changed)
        let Some(s) = shape_mut(fl, h) else { return };
        if s.cat == cat as u32 && s.mask == mask as u32 && s.group == group {
            return;
        }
        let destroy = s.cat != cat as u32;
        s.cat = cat as u32;
        s.mask = mask as u32;
        s.group = group;
        contact::reset_proxy(fl, h, destroy);
    })
}
/// tb2.c 624-627, b2Shape_SetDensity (shape.c 1267-1293)
pub unsafe fn tb_shape_set_density(h: i, d: f, update_mass_: i) {
    with(|fl| {
        // shape.c 1269 B2_CHECK_INPUT b2IsValidFloat( density ) && density >= 0
        if !(valid(d) && d >= 0.0) {
            return;
        }
        let Some(s) = shape_mut(fl, h) else { return };
        if d == s.density {
            return;
        }
        s.density = d;
        let b = s.body;
        if update_mass_ != 0 {
            update_mass(fl, b);
        }
    })
}
pub unsafe fn tb_shape_set_presolve(h: i, on: i) {
    with(|fl| {
        if let Some(s) = shape_mut(fl, h) {
            s.presolve = on != 0;
        }
    })
}
pub unsafe fn tb_shape_set_fast(h: i, on: i) {
    with(|fl| {
        if let Some(s) = shape_mut(fl, h) {
            s.fast = on != 0;
        }
    })
}
pub unsafe fn tb_shape_set_tangent_speed(h: i, sp: f) {
    with(|fl| {
        if let Some(s) = shape_mut(fl, h) {
            s.tangent_speed = sp;
        }
    })
}

// ------------------------------------------------------------------ joints (joint.rs)

fn new_joint(a: i, b: i, d: &joint::Def) -> i {
    with(|fl| {
        if a < 0 || b < 0 || fl.bodies.get(a).is_none() || fl.bodies.get(b).is_none() {
            return -1;
        }
        let w = fl.bodies.get(a).unwrap().world;
        let id = joint::create(fl, w, a, b, d);
        fl.joints.alloc((w, id))
    })
}
/// tb2.c 674-691 tb_joint_revolute: localFrameA.p, localFrameB.p and .q = rotOf(-refAngle)
#[allow(clippy::too_many_arguments)]
pub unsafe fn tb_joint_revolute(a: i, b: i, ax: f, ay: f, bx: f, by: f, r: f, l: i, lo: f, hi: f, m: i, s: f, t: f, c: i) -> i {
    let d = joint::Def {
        ty: joint::REVOLUTE,
        la: (v2(ax, ay), ROT_IDENTITY),
        lb: (v2(bx, by), rot_of(-r)),
        collide: c != 0,
        limit: l != 0,
        lo,
        hi,
        motor: m != 0,
        speed: s,
        max_motor: t,
    };
    new_joint(a, b, &d)
}
/// tb2.c 692-710 tb_joint_prismatic: localFrameA.q = rotOf(axisAngle), localFrameB.q = rotOf(axisAngle - refAngle)
#[allow(clippy::too_many_arguments)]
pub unsafe fn tb_joint_prismatic(a: i, b: i, ax: f, ay: f, bx: f, by: f, aa: f, r: f, l: i, lo: f, hi: f, m: i, s: f, t: f, c: i) -> i {
    let d = joint::Def {
        ty: joint::PRISMATIC,
        la: (v2(ax, ay), rot_of(aa)),
        lb: (v2(bx, by), rot_of(aa - r)),
        collide: c != 0,
        limit: l != 0,
        lo,
        hi,
        motor: m != 0,
        speed: s,
        max_motor: t,
    };
    new_joint(a, b, &d)
}
/// tb2.c 713-724 tb_joint_weld: localFrameA.p, localFrameB.p and .q = rotOf(-refAngle), linearHertz and angularHertz 0
/// (added, not on the exact bar: weld_joint.c ported, compared with the C build in no recorded game yet)
#[allow(clippy::too_many_arguments)]
pub unsafe fn tb_joint_weld(a: i, b: i, ax: f, ay: f, bx: f, by: f, r: f, c: i) -> i {
    let d = joint::Def {
        ty: joint::WELD,
        la: (v2(ax, ay), ROT_IDENTITY),
        lb: (v2(bx, by), rot_of(-r)),
        collide: c != 0,
        limit: false,
        lo: 0.0,
        hi: 0.0,
        motor: false,
        speed: 0.0,
        max_motor: 0.0,
    };
    new_joint(a, b, &d)
}
/// tb2.c 726-730 tb_joint_destroy: b2DestroyJoint, then the handle freed
pub unsafe fn tb_joint_destroy(h: i) {
    if !floor_alive() {
        return;
    }
    with(|fl| {
        let Some(&(w, id)) = fl.joints.get(h) else { return };
        joint::destroy(fl, w, id);
        fl.joints.free(h);
    })
}
/// joint handle h's sim, if h is a joint of type `ty` (b2GetJointSimCheckType)
fn joint_sim(fl: &mut Floor, h: i, ty: u32) -> Option<&mut joint::JointSim> {
    let &(w, id) = fl.joints.get(h)?;
    let s = joint::sim_of(fl, w, id);
    (s.ty == ty).then_some(s)
}
/// tb2.c 732-737: revolute_joint.c b2RevoluteJoint_EnableMotor (a change zeroes motorImpulse),
/// _SetTargetMotorSpeed, _SetMaxMotorTorque; no wake (added, not on the exact bar)
pub unsafe fn tb_revolute_motor(h: i, on: i, speed: f, max: f) {
    with(|fl| {
        if let Some(s) = joint_sim(fl, h, joint::REVOLUTE) {
            if s.enable_motor != (on != 0) {
                s.enable_motor = on != 0;
                s.motor_impulse = 0.0;
            }
            s.motor_speed = speed;
            s.max_motor = max;
        }
    })
}
/// tb2.c 738-742: b2RevoluteJoint_EnableLimit (a change zeroes lower and upper impulse), _SetLimits (min, max, each
/// clamped to 0.99 pi)
pub unsafe fn tb_revolute_limits(h: i, on: i, lo: f, hi: f) {
    with(|fl| {
        if let Some(s) = joint_sim(fl, h, joint::REVOLUTE) {
            if s.enable_limit != (on != 0) {
                s.enable_limit = on != 0;
                s.lower_impulse = 0.0;
                s.upper_impulse = 0.0;
            }
            let (l, u) = (min_f(lo, hi), max_f(lo, hi));
            s.lower = joint::clamp_f(l, -0.99 * B2_PI, 0.99 * B2_PI);
            s.upper = joint::clamp_f(u, -0.99 * B2_PI, 0.99 * B2_PI);
        }
    })
}
/// tb2.c 744-749: prismatic_joint.c b2PrismaticJoint_EnableMotor (a change zeroes motorImpulse), _SetTargetMotorSpeed,
/// _SetMaxMotorForce
pub unsafe fn tb_prismatic_motor(h: i, on: i, speed: f, max: f) {
    with(|fl| {
        if let Some(s) = joint_sim(fl, h, joint::PRISMATIC) {
            if s.enable_motor != (on != 0) {
                s.enable_motor = on != 0;
                s.motor_impulse = 0.0;
            }
            s.motor_speed = speed;
            s.max_motor = max;
        }
    })
}
/// tb2.c 731: revolute_joint.c b2RevoluteJoint_GetCurrentAngle: b2RelativeAngle of the two frames' world rotations
pub unsafe fn tb_revolute_angle(h: i) -> f {
    with(|fl| {
        let Some(&(w, id)) = fl.joints.get(h) else { return 0.0 };
        let s = *joint::sim_of(fl, w, id);
        let (qa, qb) = (fl.bodies.get(s.body_a).unwrap().q, fl.bodies.get(s.body_b).unwrap().q);
        let (a, b) = (mul_rot(qa, s.la_q), mul_rot(qb, s.lb_q));
        joint::atan2_b2(a.c * b.s - a.s * b.c, a.c * b.c + a.s * b.s)
    })
}
/// tb2.c 743: prismatic_joint.c b2PrismaticJoint_GetCurrentTranslation, relative to body A's origin
pub unsafe fn tb_prismatic_translation(h: i) -> f {
    with(|fl| {
        let Some(&(w, id)) = fl.joints.get(h) else { return 0.0 };
        let s = *joint::sim_of(fl, w, id);
        let (ba, bb) = (fl.bodies.get(s.body_a).unwrap(), fl.bodies.get(s.body_b).unwrap());
        let axis = rotate_vector(ba.q, rotate_vector(s.la_q, v2(1.0, 0.0)));
        let pa = rotate_vector(ba.q, s.la_p);
        let pb = add(rotate_vector(bb.q, s.lb_p), sub(bb.p, ba.p));
        dot(sub(pb, pa), axis)
    })
}
/// tee-floor compare: joint handle h's words (joint.rs JNAMES), None for no joint
pub fn joint_state(h: i) -> Option<[u32; joint::JN]> {
    with(|fl| fl.joints.get(h).copied().map(|(w, id)| joint::peek(fl, w, id)))
}
/// the tee's broad-phase compare (B's side of A's world w is wb): the three trees as tree.rs peek writes them, the
/// shapes' boxes (tree.rs shapes_peek) and the floor's own copies' first fault (tree.rs shadow_fault)
/// Box2D's overflow colour (B2_OVERFLOW_INDEX), for the tee's overflow counter
pub const OVERFLOW_COLOR: usize = contact::OVERFLOW_INDEX;
/// world wb's constraint graph words (contact.rs graph_peek), for the tee's compare with tb2.c tb_tee_graph_peek
pub fn graph_peek(wb: i) -> Vec<u32> {
    with(|fl| contact::graph_peek(fl, wb))
}
pub fn broad_phase_peek(wb: i) -> ([Vec<u32>; 3], Vec<u32>, Option<String>) {
    with(|fl| {
        let tr = &fl.worlds[wb as usize].as_ref().unwrap().trees;
        ([tr[0].peek(), tr[1].peek(), tr[2].peek()], tree::shapes_peek(fl, wb), tree::shadow_fault(fl, wb))
    })
}

#[cfg(all(test, any(feature = "tee-floor", floor_only)))]
mod late_wall_tests {
    use super::*;
    unsafe fn world_with_late_capsule() -> i {
        let w = tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        let b = tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
        tb_shape_circle(b, 0.0, 0.0, 0.5);
        tb_world_step(w, 1.0 / 60.0, 4);
        tb_shape_capsule(b, -1.0, 0.0, 1.0, 0.0, 0.1);
        w
    }
    fn counts() -> (u64, u64, u64, usize) {
        with(|fl| (fl.moving_walls_late, fl.live_stops, fl.dry_stops, fl.unimpl.len()))
    }
    #[test]
    fn late_capsule_on_a_moving_body() {
        let (late0, live0, dry0, un0) = counts();
        let r = std::panic::catch_unwind(|| unsafe { world_with_late_capsule() });
        let (late, live, dry, un) = counts();
        assert_eq!(late, late0 + 1, "counted in both builds");
        assert_eq!(dry, dry0);
        if cfg!(floor_only) {
            assert!(r.is_err(), "floor-only: the room stops");
            assert_eq!(live, live0 + 1, "floor-only: a live stop for floorStops");
        } else {
            assert_eq!((live, un), (live0, un0), "compare build: no stop, nothing unimplemented (report clean)");
            unsafe { tb_world_destroy(r.unwrap()) };
        }
    }
    #[test]
    fn a_stop_in_a_dry_build_neither_unwinds_nor_counts_live() {
        let (_, live0, _, un0) = counts();
        let (w, stops) = dry_run(|| unsafe { world_with_late_capsule() });
        unsafe { tb_world_destroy(w) };
        let (_, live, _, un) = counts();
        assert_eq!(stops, if cfg!(floor_only) { 1 } else { 0 });
        assert_eq!((live, un), (live0, un0), "no live stop, nothing in the report");
        assert!(!with(|fl| fl.dry), "dry flag reset");
    }
}

#[cfg(all(test, any(feature = "tee-floor", floor_only)))]
mod exit_tests {
    use std::cell::Cell;
    use std::sync::atomic::{AtomicU8, Ordering};
    /// 0 not dropped yet, 1 the late destroy returned, 2 it panicked
    static SEEN: AtomicU8 = AtomicU8::new(0);
    struct Holder(Cell<i32>);
    impl Drop for Holder {
        fn drop(&mut self) {
            let w = self.0.get();
            if w < 0 {
                return;
            }
            let ok = std::panic::catch_unwind(|| unsafe { super::tb_world_destroy(w) }).is_ok();
            SEEN.store(if ok { 1 } else { 2 }, Ordering::SeqCst);
        }
    }
    thread_local! {
        static HELD: Holder = const { Holder(Cell::new(-1)) };
    }
    #[test]
    fn a_world_dropped_after_the_floor_at_thread_exit_is_let_go() {
        std::thread::spawn(|| {
            // HELD first: thread-local destructors run in reverse order of first use, so FLOOR goes before HELD
            HELD.with(|h| h.0.set(-1));
            let w = unsafe { super::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0) };
            assert!(w >= 0);
            HELD.with(|h| h.0.set(w));
        })
        .join()
        .unwrap();
        assert_eq!(SEEN.load(Ordering::SeqCst), 1, "the world's late destroy (1 returned, 2 panicked, 0 never ran)");
    }
}
