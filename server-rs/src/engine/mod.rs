use crate::space::{self, Space};
use crate::tb2;
use rapier3d::prelude::*;

pub const FALL_DEPTH: f32 = 1.0;

static ALL3D: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);
/// TRIAL ONLY: the all-3D switch (0 unread, 1 off, 2 on)
pub fn all3d() -> bool {
    use std::sync::atomic::Ordering::Relaxed;
    let v = ALL3D.load(Relaxed);
    if v == 0 {
        let e = std::env::var("TB_ALL3D");
        let m = match e.as_deref() { Ok("1") => 2, Ok("lock") => 3, _ => 1 };
        ALL3D.store(m, Relaxed);
        return m >= 2;
    }
    v >= 2
}
/// TRIAL ONLY: the lock variant (TB_ALL3D=lock): a ball on the ground has its height and its tilt locked (Rapier's
/// locked axes), lifted on the take-off tick and set again on landing; no slab contact
pub fn all3d_lock() -> bool {
    all3d();
    ALL3D.load(std::sync::atomic::Ordering::Relaxed) == 3
}
/// TRIAL ONLY: 0 today, 1 all3d, 2 lock
pub fn set_all3d_mode(m: u8) {
    ALL3D.store(m + 1, std::sync::atomic::Ordering::Relaxed);
}
/// TRIAL ONLY: set the all-3D switch (tests, the page's module)
pub fn set_all3d(on: bool) {
    ALL3D.store(if on { 2 } else { 1 }, std::sync::atomic::Ordering::Relaxed);
}
/// TRIAL ONLY: a Space ball counts as on the ground (all-3D) with its bottom this near the floor's top
pub const ALL3D_GROUND: f32 = 0.02;

static A3CUT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(u32::MAX);
pub fn a3cut() -> u32 {
    use std::sync::atomic::Ordering::Relaxed;
    let v = A3CUT.load(Relaxed);
    if v == u32::MAX {
        let m = std::env::var("TB_A3CUT").ok().and_then(|s| s.parse().ok()).unwrap_or(0);
        A3CUT.store(m, Relaxed);
        return m;
    }
    v
}
pub fn set_a3cut(v: u32) {
    A3CUT.store(v, std::sync::atomic::Ordering::Relaxed);
}
static A3SLOTS: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(u32::MAX);
pub fn a3slots() -> u32 {
    use std::sync::atomic::Ordering::Relaxed;
    let v = A3SLOTS.load(Relaxed);
    if v == u32::MAX {
        let m = std::env::var("TB_A3SLOTS").ok().and_then(|s| s.parse().ok()).unwrap_or(32);
        A3SLOTS.store(m, Relaxed);
        return m;
    }
    v
}
pub fn set_a3slots(v: u32) {
    A3SLOTS.store(v, std::sync::atomic::Ordering::Relaxed);
}
/// a slot's parked place (out of play, disabled): apart from the map and from each other
fn park_at(id: usize) -> Vector {
    Vector::new(-1000.0 - 4.0 * id as f32, -1000.0, space::BALL_RADIUS)
}
/// TRIAL ONLY: timed sections (tests): 0 save, 1 load, 2 Space step, 3 floor step, 4 broad, 5 narrow, 6 solver,
/// 7 islands, 8 ccd, 9 user changes, 10 contact pairs (all), 11 pairs touching, 12 Space steps
#[cfg(test)]
pub mod prof {
    thread_local! { pub static T: std::cell::RefCell<[f64; 13]> = const { std::cell::RefCell::new([0.0; 13]) }; }
    pub fn add(i: usize, v: f64) {
        T.with(|t| t.borrow_mut()[i] += v);
    }
    pub fn take() -> [f64; 13] {
        T.with(|t| std::mem::take(&mut *t.borrow_mut()))
    }
}
#[cfg(test)]
macro_rules! timed {
    ($i:expr, $e:expr) => {{
        let t0 = std::time::Instant::now();
        let r = $e;
        prof::add($i, t0.elapsed().as_secs_f64() * 1e6);
        r
    }};
}
#[cfg(not(test))]
macro_rules! timed {
    ($i:expr, $e:expr) => {{
        $e
    }};
}
/// TRIAL ONLY (cut 8): the body set's key (handles, collider count)
fn body_key(w: &PhysicsWorld) -> u64 {
    let mut k = w.colliders.len() as u64;
    for (h, _) in w.bodies.iter() {
        let (i, g) = h.into_raw_parts();
        k = k.wrapping_mul(1099511628211).wrapping_add(((i as u64) << 32) | g as u64);
    }
    k
}

/// why a ball left the floor
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Why {
    Jump,
    Edge,
}

/// one ball in the air (Space-owned)
#[derive(Clone, Debug)]
pub struct Air {
    /// the floor body's handle (kept while disabled)
    pub h: i32,
    pub rb: RigidBodyHandle,
    /// the floor's angle when it left (the floor's own, given back on landing)
    pub angle: f32,
    /// air jumps used this flight: 0 only after a landing
    pub air_jumps_used: u8,
    pub why: Why,
}

/// one ball's input this tick
#[derive(Clone, Copy, Debug, Default)]
pub struct BallIn {
    pub h: i32,
    /// the Jump key is down (held counts on the floor)
    pub jump: bool,
    /// it was up on the tick before (an air jump needs a fresh press)
    pub fresh: bool,
    /// the keys' velocity change this tick (tiles/s), as the floor applies it to a floor ball: in the air the Space
    /// ball gets the same (air control 100 percent)
    pub dvx: f32,
    pub dvy: f32,
    /// the ball is in today's hop flight (jump.rs: begun while the rule was off): the hop flies it to its landing
    ///, so the engine neither grants it a jump nor takes it at an edge
    pub hop: bool,
}

/// a hand-over out of the floor, as copied (for tests and measurements)
#[derive(Clone, Copy, Debug)]
pub struct Leave {
    pub h: i32,
    pub why: Why,
    pub tick: u64,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub w: f32,
}

pub struct Engine {
    pub space: Space,
    grid: Vec<Vec<char>>,
    /// the Jump rule as it plays this tick; `set_rule` takes effect from the next tick (plan 2.5, invariant 12)
    pub rule: bool,
    next_rule: Option<bool>,
    pub double_jump: bool,
    /// the horizontal drag in the air: today's hop's (Room::j3_air_damping, air.ts airDamping), applied once a tick as
    /// the floor's b2_tbIntegrate applies a drag (v = v / (1 + DT d), f32); the Space body's own is 0 (air control 100
    /// percent, unchanged)
    pub damping: f32,
    /// TRIAL ONLY (all3d): every ball in the Space, never landed; its drag on the ground is `roll_damping` (the floor's)
    pub all3d: bool,
    pub lock: bool,
    pub roll_damping: f32,
    pub spin_damping: f32,
    /// TRIAL (cut 8): the last full snapshot and its body set's key
    last_full: std::sync::Mutex<Option<(u64, std::sync::Arc<crate::space::Snapshot>)>>,
    /// airborne balls, in floor handle order
    pub air: Vec<Air>,
    /// balls let go this tick but by a landing (release, forget): the Space body is kept, disabled (no contacts, no
    /// forces), so this tick's air_state still reads where it ended (a pop's depth); removed at the next tick's start
    parked: Vec<Air>,
    pub tick: u64,
    /// Space steps taken (0 while nobody is in the air: A5)
    pub space_steps: u64,
    /// this tick: each ball's integrations (floor step plus Space step), and its key applications
    pub integrated: Vec<(i32, u8)>,
    pub keys_applied: Vec<(i32, u8)>,
    /// this tick's leaves and landings, and balls fallen below FALL_DEPTH (still Space-owned)
    pub leaves: Vec<Leave>,
    leaves_prev: Vec<i32>,
    pub lands: Vec<i32>,
    pub fell: Vec<i32>,
    /// granted jumps this tick (ground and air), by handle
    pub jumps: Vec<(i32, bool)>,
    /// the room's side: handles whose jump was asked this tick (filled before the tick) and last tick (fresh press)
    pub asked: Vec<i32>,
    pub held: Vec<i32>,
    /// tests' planted faults (each must be caught): 1 skips an airborne ball's keys on its first Space tick, 2 lands a
    /// tick late, 3 steps a ball in the Space on the tick it left (both parts move it)
    #[cfg(test)]
    pub plant: u8,
    #[cfg(test)]
    late: Vec<i32>,
    /// TRIAL (canonical world): slot id -> its body (empty: off, cut 128 or not all3d); a fresh body's pose (rotation 1)
    pub slots: Vec<RigidBodyHandle>,
    pose0: Option<Pose>,
    /// the room's (floor handle, player id) of every ball, set before a tick and before a page's correction
    pub ids: Vec<(i32, u8)>,
    /// bodies made outside the slots (a handle with no id, an id past the slots): must stay 0
    pub noncanon: u64,
    /// (a room where every ball is in the Space on a map without a ground: the ball pairs touching last tick, by id, so
    /// a touch counts once as it begins, as the floor's begin events count it; Room::j3_touches)
    pub met3d: Vec<(u8, u8)>,
}

/// an engine's state between ticks (Engine::save)
#[derive(Clone)]
pub struct Saved {
    space: std::sync::Arc<crate::space::Snapshot>,
    /// (cut 8) the body set's key and each body's pose, speeds, locks, sleep
    key: u64,
    bods: Vec<(RigidBodyHandle, Pose, Vector, AngVector, LockedAxes, bool, bool, RigidBodyActivation)>,
    rule: bool,
    next_rule: Option<bool>,
    double_jump: bool,
    air: Vec<Air>,
    parked: Vec<Air>,
    tick: u64,
    space_steps: u64,
    leaves: Vec<Leave>,
    asked: Vec<i32>,
    held: Vec<i32>,
    /// (rapier-room) the pairs touching at this tick (met3d): a rewind across a touch's start must not count it twice
    met3d: Vec<(u8, u8)>,
}

/// the floor's state of a body as f32 bits: x, y, angle, vx, vy, w
pub fn read(h: i32) -> [f32; 6] {
    let mut o = [0f32; 6];
    unsafe { tb2::tb_body_read(h, o.as_mut_ptr()) };
    o
}

impl Engine {
    pub fn set_classic(&mut self, on: bool) {
        if self.space.classic != on {
            self.space.set_classic(on);
        }
    }
    pub fn new(grid: Vec<Vec<char>>, damping: f32) -> Engine {
        Engine::new_with(grid, damping, false)
    }
    pub fn new_with(grid: Vec<Vec<char>>, damping: f32, onespace: bool) -> Engine {
        let (mut space, _) = Space::from_grid(&grid);
        let all3d = onespace || all3d();
        let lock = onespace || all3d_lock();
        // (TRIAL all3d: the balls roll on the Space's own slab, its friction and restitution; lock: no slab)
        if !all3d || lock {
            space.ground_apart();
        }
        space.lock_walls = lock;
        // (TRIAL cut 32: lock, the floor plane and slabs out of the Space altogether)
        if lock && a3cut() & 32 != 0 {
            let gone: Vec<ColliderHandle> = space.w.colliders.iter().filter(|(_, c)| c.parent().is_none() && (c.user_data == 1 || c.user_data == 3)).map(|(h, _)| h).collect();
            for h in gone {
                space.w.remove_collider(h);
            }
        }
        // (TRIAL canonical world: every slot's body and collider now, after the walls, in slot order, disabled)
        let (mut slots, mut pose0) = (vec![], None);
        if all3d && a3cut() & 128 == 0 {
            for id in 0..=a3slots() as usize {
                let rb = RigidBodyBuilder::dynamic().translation(park_at(id)).can_sleep(a3cut() & 16 == 0).enabled(false);
                let h = space.w.bodies.insert(rb);
                let c = ColliderBuilder::ball(space::BALL_RADIUS).density(1.0).friction(space::FLOOR_FRICTION).restitution(space::RESTITUTION).collision_groups(space::AIR_BALL_GROUPS).active_hooks(space.ball_hooks());
                let c = space.ball_collider(c);
                space.w.colliders.insert_with_parent(c, h, &mut space.w.bodies);
                pose0.get_or_insert(*space.w.bodies[h].position());
                slots.push(h);
            }
        }
        let mut e = Engine { space, grid, rule: false, next_rule: None, double_jump: true, damping, all3d, lock, roll_damping: damping, spin_damping: 0.0, last_full: std::sync::Mutex::new(None), air: vec![], parked: vec![], tick: 0, space_steps: 0, integrated: vec![], keys_applied: vec![], leaves: vec![], leaves_prev: vec![], lands: vec![], fell: vec![], jumps: vec![], asked: vec![], held: vec![], #[cfg(test)] plant: 0, #[cfg(test)] late: vec![], slots, pose0, ids: vec![], noncanon: 0, met3d: vec![] };
        e.touch();
        e
    }

    /// TRIAL canonical world: every slot body into Rapier's modified set, in slot order (a no-op for one already there),
    /// so the next step's user changes run in slot order whatever order this tick's writes came in
    fn touch(&mut self) {
        for &s in &self.slots {
            let _ = self.space.w.bodies.get_mut(s);
        }
    }
    /// the slot body for floor handle h (its player's id), None: no slots, or no id known (counted)
    fn slot_of(&mut self, h: i32) -> Option<RigidBodyHandle> {
        if self.slots.is_empty() {
            return None;
        }
        let s = self.ids.iter().find(|x| x.0 == h).and_then(|x| self.slots.get(x.1 as usize).copied());
        if s.is_none() {
            self.noncanon += 1;
        }
        s
    }
    /// a body out of play: a slot is disabled at its parked place, every state reset; any other body is removed
    fn drop_body(&mut self, rb: RigidBodyHandle) {
        let Some(id) = self.slots.iter().position(|&s| s == rb) else {
            self.space.w.remove_body_with_colliders(rb, true);
            return;
        };
        let p0 = self.pose0.unwrap();
        let b = &mut self.space.w.bodies[rb];
        b.set_locked_axes(LockedAxes::empty(), false);
        b.set_position(p0, false);
        b.set_translation(park_at(id), false);
        b.set_linvel(Vector::new(0.0, 0.0, 0.0), false);
        b.set_angvel(Vector::new(0.0, 0.0, 0.0), false);
        b.reset_forces(false);
        b.reset_torques(false);
        b.set_enabled(false);
    }
    /// an airborne ball's sort key: its slot (canonical world), else its floor handle
    fn akey(&self, a: &Air) -> i64 {
        if self.slots.is_empty() { a.h as i64 } else { a.rb.into_raw_parts().0 as i64 }
    }
    fn air_insert(&mut self, a: Air) {
        let ka = self.akey(&a);
        let k = self.air.iter().position(|x| self.akey(x) > ka).unwrap_or(self.air.len());
        self.air.insert(k, a);
    }

    /// everything a later tick reads (the Space's own snapshot, the flights, the rule, the jump keys): the page's
    /// predictor keeps one a tick and loads it to replay (invariant 7)
    pub fn save(&self) -> Saved {
        timed!(0, self.save_())
    }
    fn save_(&self) -> Saved {
        let cut8 = a3cut() & 8 != 0;
        let key = if cut8 { body_key(&self.space.w) } else { 0 };
        let space = if cut8 {
            let mut lf = self.last_full.lock().unwrap();
            match lf.as_ref() {
                Some((k, s)) if *k == key => s.clone(),
                _ => {
                    let s = std::sync::Arc::new(self.space.save());
                    *lf = Some((key, s.clone()));
                    s
                }
            }
        } else {
            std::sync::Arc::new(self.space.save())
        };
        let bods = if cut8 { self.space.w.bodies.iter().map(|(h, b)| (h, *b.position(), b.linvel(), b.angvel(), b.locked_axes(), b.is_sleeping(), b.is_enabled(), b.activation().clone())).collect() } else { vec![] };
        Saved {
            space,
            key,
            bods,
            rule: self.rule,
            next_rule: self.next_rule,
            double_jump: self.double_jump,
            air: self.air.clone(),
            parked: self.parked.clone(),
            tick: self.tick,
            space_steps: self.space_steps,
            leaves: self.leaves.clone(),
            asked: self.asked.clone(),
            held: self.held.clone(),
            met3d: self.met3d.clone(),
        }
    }
    pub fn load(&mut self, s: &Saved) {
        timed!(1, self.load_(s))
    }
    fn load_(&mut self, s: &Saved) {
        let cut = a3cut();
        if cut & 8 != 0 {
            if body_key(&self.space.w) != s.key {
                self.space = Space::restore(&s.space);
            }
            for (h, p, v, w, l, sl, en, act) in &s.bods {
                let (h, p, v, w, l, sl) = (*h, *p, *v, *w, *l, *sl);
                let rb = &mut self.space.w.bodies[h];
                rb.set_enabled(*en);
                rb.set_locked_axes(l, false);
                rb.set_position(p, true);
                rb.set_linvel(v, true);
                rb.set_angvel(w, true);
                *rb.activation_mut() = act.clone();
                if sl {
                    rb.sleep();
                }
            }
        } else if cut & 2 != 0 {
            self.space.restore_into(&s.space);
        } else {
            self.space = Space::restore(&s.space);
        }
        (self.rule, self.next_rule, self.double_jump) = (s.rule, s.next_rule, s.double_jump);
        self.air = s.air.clone();
        self.parked = s.parked.clone();
        (self.tick, self.space_steps) = (s.tick, s.space_steps);
        self.leaves = s.leaves.clone();
        self.asked = s.asked.clone();
        self.held = s.held.clone();
        self.met3d = s.met3d.clone();
    }

    /// flip the rule; it plays from the next tick
    pub fn set_rule(&mut self, on: bool) {
        self.next_rule = Some(on);
    }
    /// the rule as it plays this whole tick (the room reads its setting once, before the tick's inputs: every part
    /// of the tick, the jump requests, the engine and today's hop, sees the same value)
    pub fn rule_now(&mut self, on: bool) {
        (self.rule, self.next_rule) = (on, None);
    }

    pub fn airborne(&self, h: i32) -> Option<&Air> {
        self.air.iter().find(|a| a.h == h)
    }

    /// a floor tile under (x, y): anything but the outside ' ' or off the grid
    pub fn over_floor(&self, x: f32, y: f32) -> bool {
        if !(x >= 0.0 && y >= 0.0) {
            return false;
        }
        let (tx, ty) = (x as usize, y as usize);
        self.grid.get(ty).and_then(|r| r.get(tx)).is_some_and(|&c| c != ' ')
    }

    /// one tick; `floor_step` is the floor's world step (step 3)
    pub fn tick(&mut self, balls: &[BallIn], floor_step: impl FnOnce()) {
        if let Some(r) = self.next_rule.take() {
            self.rule = r;
        }
        self.tick += 1;
        for a in std::mem::take(&mut self.parked) {
            self.drop_body(a.rb);
        }
        self.leaves_prev = self.leaves.iter().map(|l| l.h).collect();
        self.leaves.clear();
        self.lands.clear();
        self.fell.clear();
        self.jumps.clear();
        // (a ball gone from the room's list (popped, left) is dropped from the Space: the room disabled or removed its
        // floor body itself, and enables it again at its respawn)
        let mut k = 0;
        while k < self.air.len() {
            if balls.iter().any(|b| b.h == self.air[k].h) {
                k += 1;
            } else {
                let a = self.air.remove(k);
                self.drop_body(a.rb);
            }
        }
        self.integrated = balls.iter().map(|b| (b.h, 0)).collect();
        self.keys_applied = balls.iter().map(|b| (b.h, 0)).collect();
        // 1. inputs
        let mut grant = vec![];
        for b in balls {
            if let Some(k) = self.air.iter().position(|a| a.h == b.h) {
                let a = &mut self.air[k];
                let disc = self.space.disc_spin();
                let rb = &mut self.space.w.bodies[a.rb];
                let v = rb.linvel();
                let mut vz = v.z;
                // (TRIAL all3d: a ball on the ground jumps as a floor ball does, its air jump given back)
                let grounded = if self.lock { rb.locked_axes().contains(LockedAxes::TRANSLATION_LOCKED_Z) } else { self.all3d && rb.translation().z - space::BALL_RADIUS <= ALL3D_GROUND && v.z.abs() <= 0.5 };
                if grounded {
                    a.air_jumps_used = 0;
                    if self.rule && b.jump {
                        if self.lock {
                            rb.set_locked_axes(LockedAxes::empty(), true);
                        }
                        vz = space::JUMP_SPEED;
                        self.jumps.push((b.h, false));
                    }
                }
                if !grounded && self.double_jump && b.jump && b.fresh && a.air_jumps_used == 0 {
                    a.air_jumps_used = 1;
                    vz = space::AIR_JUMP_SPEED;
                    self.jumps.push((b.h, true));
                }
                // (the air's drag, once a tick before the move as the floor's b2_tbIntegrate applies a body's drag, on the
                // level axes only; the Space's own damping (0) would come after the move)
                let d = 1.0f32 / (1.0f32 + space::DT * if grounded { self.roll_damping } else { self.damping });
                #[allow(unused_mut)]
                let (mut dvx, mut dvy) = (b.dvx, b.dvy);
                #[cfg(test)]
                if self.plant == 1 && self.leaves_prev.contains(&b.h) {
                    (dvx, dvy) = (0.0, 0.0);
                }
                rb.set_linvel(Vector::new((v.x + dvx) * d, (v.y + dvy) * d, vz), true);
                if disc && grounded {
                    let w = rb.angvel();
                    rb.set_angvel(Vector::new(w.x, w.y, w.z * (1.0f32 / (1.0f32 + space::DT * self.spin_damping))), true);
                }
                bump(&mut self.keys_applied, b.h);
            } else {
                // (the floor ball's keys are the caller's, applied before the floor step)
                bump(&mut self.keys_applied, b.h);
                if self.rule && b.jump && !b.hop {
                    grant.push(b.h);
                    self.jumps.push((b.h, false));
                }
            }
        }
        // 3. the floor step
        for b in balls {
            if self.airborne(b.h).is_none() {
                bump(&mut self.integrated, b.h);
            }
        }
        timed!(3, floor_step());
        // 4. leave (by jump, or past the end of the floor), in handle order
        let mut arrive = vec![];
        let mut hs: Vec<i32> = balls.iter().filter(|b| !b.hop).map(|b| b.h).filter(|&h| self.airborne(h).is_none()).collect();
        hs.sort_unstable();
        for h in hs {
            let why = if grant.contains(&h) {
                Why::Jump
            } else {
                let s = read(h);
                if self.all3d || (self.rule && !self.over_floor(s[0], s[1])) { Why::Edge } else { continue }
            };
            arrive.push((h, why, read(h)));
            unsafe { tb2::tb_body_enable(h, 0) };
        }
        #[cfg(test)]
        if self.plant == 3 {
            for (h, why, s) in std::mem::take(&mut arrive) {
                let vz = if why == Why::Jump { space::JUMP_SPEED } else { 0.0 };
                let rb = self.add(h, s[0], s[1], space::BALL_RADIUS, s[3], s[4], s[5], vz);
                self.leaves.push(Leave { h, why, tick: self.tick, x: s[0], y: s[1], vx: s[3], vy: s[4], w: s[5] });
                self.air_insert(Air { h, rb, angle: s[2], air_jumps_used: 0, why });
            }
        }
        // 6. the Space step: only with somebody already in the air
        if !self.air.is_empty() {
            for a in &self.air {
                bump(&mut self.integrated, a.h);
            }
            // (TRIAL cut 1: two solver iterations while every Space ball is locked)
            let flat = self.lock && a3cut() & 1 != 0 && self.air.iter().all(|a| self.space.w.bodies[a.rb].locked_axes().contains(LockedAxes::TRANSLATION_LOCKED_Z));
            self.space.w.integration_parameters.num_solver_iterations = if flat { 2 } else { space::SOLVER_ITERATIONS };
            // (TRIAL all3d-trial-3 cut 64: no contact warm start in lock, server and page alike: a rewind then has no
            // impulses to carry; set each step, as a restore makes fresh parameters)
            self.space.w.integration_parameters.warmstart_coefficient = if self.lock && a3cut() & 64 != 0 { 0.0 } else { 1.0 };
            #[cfg(all(test, feature = "a3prof"))]
            self.space.w.physics_pipeline.counters.enable();
            timed!(2, self.space.step());
            #[cfg(test)]
            {
                #[cfg(feature = "a3prof")]
                {
                    let c = &self.space.w.physics_pipeline.counters;
                    let us = |t: &rapier3d::counters::Timer| t.time().as_secs_f64() * 1e6;
                    prof::add(4, us(&c.cd.broad_phase_time) + us(&c.cd.final_broad_phase_time));
                    prof::add(5, us(&c.cd.narrow_phase_time));
                    prof::add(6, us(&c.stages.solver_time));
                    prof::add(7, us(&c.stages.island_construction_time));
                    prof::add(8, us(&c.stages.ccd_time));
                    prof::add(9, us(&c.stages.user_changes));
                }
                let np = &self.space.w.narrow_phase;
                prof::add(10, np.contact_pairs().count() as f64);
                prof::add(11, np.contact_pairs().filter(|p| p.has_any_active_contact()).count() as f64);
                prof::add(12, 1.0);
            }
            self.space_steps += 1;
        }
        // (arrivals join after this tick's Space step: the floor moved them this tick)
        // TRIAL all3d-trial-3 (confirmed by control, a3diag): the room's ball list is in its own player order, which
        // differs between the server and the page (server id 1 got body 15, the page's body 0), and a body's arena
        // index orders Rapier's solver: page and server differed from the first contact. Join in floor-handle order,
        // which both sides share (handles differ, their order does not)
        // (TRIAL canonical world: the step drained Rapier's modified set; every slot back in it in slot order before any
        // write of this tick's arrivals and landings or the page's corrections)
        if !self.slots.is_empty() {
            self.touch();
        }
        if self.all3d {
            let ids = self.ids.clone();
            arrive.sort_by_key(|a| ids.iter().find(|x| x.0 == a.0).map_or(1000 + a.0, |x| x.1 as i32));
        }
        for (h, why, s) in arrive {
            let vz = if why == Why::Jump { space::JUMP_SPEED } else { 0.0 };
            let rb = self.add(h, s[0], s[1], space::BALL_RADIUS, s[3], s[4], s[5], vz);
            self.leaves.push(Leave { h, why, tick: self.tick, x: s[0], y: s[1], vx: s[3], vy: s[4], w: s[5] });
            self.air_insert(Air { h, rb, angle: s[2], air_jumps_used: 0, why });
        }
        // 8. land, in handle order (this tick's arrivals included: they are at the floor and rising, or over the outside)
        let mut k = 0;
        while k < self.air.len() {
            let a = &self.air[k];
            let rb = &self.space.w.bodies[a.rb];
            let (t, v) = (rb.translation(), rb.linvel());
            #[cfg(test)]
            let held = self.late.contains(&a.h);
            #[cfg(not(test))]
            let held = false;
            // (TRIAL lock: a landing locks the same body again, on the floor's top, no vertical speed)
            if self.lock && !self.space.w.bodies[a.rb].locked_axes().contains(LockedAxes::TRANSLATION_LOCKED_Z) && lands(t.z, v.z) && self.over_floor(t.x, t.y) {
                let rb = &mut self.space.w.bodies[a.rb];
                rb.set_translation(Vector::new(t.x, t.y, space::BALL_RADIUS), true);
                rb.set_linvel(Vector::new(v.x, v.y, 0.0), true);
                let w = rb.angvel();
                rb.set_angvel(Vector::new(0.0, 0.0, w.z), true);
                rb.set_locked_axes(LockedAxes::TRANSLATION_LOCKED_Z | LockedAxes::ROTATION_LOCKED_X | LockedAxes::ROTATION_LOCKED_Y, true);
                // (all3d-trial-2, finding 3b: NOT a landing for the room. Pushed to `lands`, Room::space_tick read the
                // disabled floor body (never moved under all3d: speed 0) into the ball and the ball stopped dead on
                // every landing (dv 2.720 and 3.747, the same with the second ball away). The ball stays the Space's)
            }
            if !self.all3d && (lands(t.z, v.z) || held) && self.over_floor(t.x, t.y) {
                #[cfg(test)]
                if self.plant == 2 && !self.late.contains(&a.h) {
                    self.late.push(a.h);
                    k += 1;
                    continue;
                }
                self.land(k);
                continue;
            }
            if t.z < -FALL_DEPTH {
                self.fell.push(a.h);
            }
            k += 1;
        }
        // (the disabled floor body of each ball in the air follows it, so a read of the floor's place (a pop's flag
        // drop, the room's read of every body) finds it where it flies; nothing integrates it there)
        for a in &self.air {
            let t = self.space.w.bodies[a.rb].translation();
            place(a.h, t.x, t.y);
        }
        #[cfg(debug_assertions)]
        self.check_owners(balls);
    }

    /// an airborne ball's Space state: x, y, vx, vy, w (about the vertical), z (its centre over the floor's top), vz
    pub fn air_state(&self, h: i32) -> Option<[f32; 7]> {
        let a = self.airborne(h).or_else(|| self.parked.iter().find(|a| a.h == h))?;
        let rb = &self.space.w.bodies[a.rb];
        let (t, v, w) = (rb.translation(), rb.linvel(), rb.angvel());
        Some([t.x, t.y, v.x, v.y, w.z, t.z, v.z])
    }

    #[allow(clippy::too_many_arguments)]
    fn add(&mut self, h: i32, x: f32, y: f32, z: f32, vx: f32, vy: f32, w: f32, vz: f32) -> RigidBodyHandle {
        // (TRIAL canonical world: the ball's slot body, enabled and given every state a fresh body has)
        if let Some(s) = self.slot_of(h) {
            let locked = self.lock && vz == 0.0 && (z - space::BALL_RADIUS).abs() < ALL3D_GROUND;
            let p0 = self.pose0.unwrap();
            self.parked.retain(|p| p.rb != s);
            let b = &mut self.space.w.bodies[s];
            b.set_enabled(true);
            b.set_locked_axes(if locked { LockedAxes::TRANSLATION_LOCKED_Z | LockedAxes::ROTATION_LOCKED_X | LockedAxes::ROTATION_LOCKED_Y } else { LockedAxes::empty() }, false);
            b.set_position(p0, false);
            b.set_translation(Vector::new(x, y, z), false);
            b.set_linvel(Vector::new(vx, vy, vz), false);
            b.set_angvel(Vector::new(0.0, 0.0, w), false);
            b.reset_forces(false);
            b.reset_torques(false);
            *b.activation_mut() = RigidBodyActivation::active();
            b.wake_up(true);
            return s;
        }
        let rb = RigidBodyBuilder::dynamic()
            .translation(Vector::new(x, y, z))
            .linvel(Vector::new(vx, vy, vz))
            .angvel(Vector::new(0.0, 0.0, w))
            .can_sleep(a3cut() & 16 == 0);
        // (TRIAL lock: a ball joins on the ground locked)
        let rb = if self.lock && vz == 0.0 && (z - space::BALL_RADIUS).abs() < ALL3D_GROUND { rb.locked_axes(LockedAxes::TRANSLATION_LOCKED_Z | LockedAxes::ROTATION_LOCKED_X | LockedAxes::ROTATION_LOCKED_Y) } else { rb };
        let h = self.space.w.bodies.insert(rb);
        let c = ColliderBuilder::ball(space::BALL_RADIUS).density(1.0).friction(space::FLOOR_FRICTION).restitution(space::RESTITUTION).collision_groups(space::AIR_BALL_GROUPS).active_hooks(self.space.ball_hooks());
        let c = self.space.ball_collider(c);
        self.space.w.colliders.insert_with_parent(c, h, &mut self.space.w.bodies);
        h
    }

    /// step 8 for air[k]: back to the floor
    fn land(&mut self, k: usize) {
        let a = self.air.remove(k);
        self.give_back(&a, true);
        self.drop_body(a.rb);
        self.lands.push(a.h);
    }

    /// the floor owns the ball again: its floor body where the Space ball is, with its level speed and spin (vz and
    /// the level-axis spin dropped), enabled, when `enable` (a ball the room has switched off stays off and where the
    /// room put it, enabled by its respawn); the caller drops (a landing) or parks the Space body
    fn give_back(&mut self, a: &Air, enable: bool) {
        let rb = &self.space.w.bodies[a.rb];
        let (t, v, w) = (rb.translation(), rb.linvel(), rb.angvel());
        // (a ball the room switched off is left where the room put it: a pop's spot)
        unsafe {
            if enable {
                place(a.h, t.x, t.y);
                tb2::tb_body_enable(a.h, 1);
                tb2::tb_body_set_velocity(a.h, v.x, v.y);
                tb2::tb_body_set_angular_velocity(a.h, w.z);
            }
        }
    }

    /// every way a ball stops being in the air but a landing (popped by anything, gone, respawned, the room's reset):
    /// the floor owns it again (give_back), its flight's air jump and its jump keys forgotten. False: not in the air
    /// (its jump keys forgotten all the same)
    pub fn release(&mut self, h: i32, enable: bool) -> bool {
        self.asked.retain(|&x| x != h);
        self.held.retain(|&x| x != h);
        let Some(k) = self.air.iter().position(|a| a.h == h) else { return false };
        let a = self.air.remove(k);
        self.give_back(&a, enable);
        self.park(a);
        true
    }

    /// the page's correction of a ball in the air (the server's snapshot, predict_j3.rs j3_fix): the Space body put at
    /// (x, y) with level speed (vx, vy) and spin w, its bottom's height and climb when given, still flying (the air
    /// jump its flight has used is the page's own unless the server told it: `aj`, the snapshot's air jumps block, j3aj).
    /// False: not in the air
    #[allow(clippy::too_many_arguments)]
    pub fn put(&mut self, h: i32, x: f32, y: f32, vx: f32, vy: f32, w: f32, zv: Option<(f64, f64)>, aj: Option<u8>) -> bool {
        let Some(k) = self.air.iter().position(|a| a.h == h) else { return false };
        if let Some(n) = aj {
            self.air[k].air_jumps_used = n;
        }
        let rb = &mut self.space.w.bodies[self.air[k].rb];
        let (t, v) = (rb.translation(), rb.linvel());
        // (the height as the room reads it, Room::space_tick: the bottom, a hair over 0 at least; one the Space body
        // already reads as is kept to the bit, else the centre whose bottom reads as sent: centre_of)
        let (mut z, mut vz) = (t.z, v.z);
        if let Some((zb, vzs)) = zv {
            if ((t.z - space::BALL_RADIUS) as f64).max(1e-6) != zb {
                z = centre_of(zb);
            }
            if v.z as f64 != vzs {
                vz = vzs as f32;
            }
        }
        rb.set_translation(Vector::new(x, y, z), true);
        rb.set_linvel(Vector::new(vx, vy, vz), true);
        let av = rb.angvel();
        rb.set_angvel(Vector::new(av.x, av.y, w), true);
        true
    }
    pub fn place_now(&mut self, h: i32) -> bool {
        if !self.all3d || self.airborne(h).is_some() || !floor_enabled(h) {
            return false;
        }
        let s = read(h);
        unsafe { tb2::tb_body_enable(h, 0) };
        let rb = self.add(h, s[0], s[1], space::BALL_RADIUS, s[3], s[4], s[5], 0.0);
        self.air_insert(Air { h, rb, angle: s[2], air_jumps_used: 0, why: Why::Edge });
        true
    }
    /// the page's correction of a ball the server flies and the page has on the floor (a jump the page never saw:
    /// another player's, one it missed, a page that joined mid-flight; predict_j3.rs j3_fix): it leaves the floor
    /// (disabled there, handle kept) and flies in the Space from the server's place, level speed, spin, bottom's
    /// height and climb, with the air jump the flight has used as they tell it: `aj` when the server sent it (the
    /// snapshot's air jumps block, j3aj), else the energy guess. A ball already in the air is put
    #[allow(clippy::too_many_arguments)]
    pub fn enter(&mut self, h: i32, x: f32, y: f32, angle: f32, vx: f32, vy: f32, w: f32, zb: f64, vz: f64, aj: Option<u8>) {
        if self.put(h, x, y, vx, vy, w, Some((zb, vz)), aj) {
            return;
        }
        unsafe { tb2::tb_body_enable(h, 0) };
        place(h, x, y);
        let z = centre_of(zb);
        let rb = self.add(h, x, y, z, vx, vy, w, vz as f32);
        self.air_insert(Air { h, rb, angle, air_jumps_used: aj.unwrap_or_else(|| entered_air_jumps(z, vz as f32)), why: Why::Jump });
    }
    /// the page's correction of a ball the page flies and the server has on the floor (predict_j3.rs j3_fix): out of
    /// the air at once, its Space body dropped as a landing drops it; the caller gives the floor body the server's
    /// place and speed and enables it. False: not in the air
    pub fn drop_to_floor(&mut self, h: i32) -> bool {
        self.asked.retain(|&x| x != h);
        let Some(k) = self.air.iter().position(|a| a.h == h) else { return false };
        let a = self.air.remove(k);
        self.drop_body(a.rb);
        true
    }
    /// a ball whose floor body is gone (destroyed, or its handle given to a new ball): the Space body parked, the
    /// floor not touched
    pub fn forget(&mut self, h: i32) {
        self.asked.retain(|&x| x != h);
        self.held.retain(|&x| x != h);
        if let Some(k) = self.air.iter().position(|a| a.h == h) {
            let a = self.air.remove(k);
            self.park(a);
        }
    }
    /// kept to the next tick's start, out of play (Engine::parked)
    fn park(&mut self, a: Air) {
        if let Some(rb) = self.space.w.bodies.get_mut(a.rb) {
            rb.set_enabled(false);
        }
        self.parked.retain(|p| p.h != a.h);
        self.parked.push(a);
    }

    /// leave then land at once, nothing stepped between (invariant 3's zero airtime)
    pub fn leave_and_land_now(&mut self, h: i32) {
        let s = read(h);
        unsafe { tb2::tb_body_enable(h, 0) };
        let rb = self.add(h, s[0], s[1], space::BALL_RADIUS, s[3], s[4], s[5], 0.0);
        self.air.push(Air { h, rb, angle: s[2], air_jumps_used: 0, why: Why::Jump });
        let k = self.air.len() - 1;
        self.land(k);
    }

    /// invariant 2: every ball integrated exactly once this tick; no ball both enabled in the floor and in the air
    pub fn check_owners(&self, balls: &[BallIn]) {
        for &(h, n) in &self.integrated {
            assert_eq!(n, 1, "ball {h} integrated {n} times in tick {}", self.tick);
        }
        for b in balls {
            let flying = self.airborne(b.h).is_some();
            let enabled = floor_enabled(b.h);
            assert!(flying != enabled, "ball {} owned by {} parts in tick {}", b.h, if flying { 2 } else { 0 }, self.tick);
        }
    }
}

/// the Space centre's height whose bottom the room reads as `zb` (Room::space_tick: (centre - radius) as f64, a hair
/// over 0 at least): the one f32 that gives those bits back (centre - radius is one-to-one on f32 centres over the
/// radius), else the nearest; a bottom read as the hair (at or under the floor's top: an edge fall) is the floor's top
pub fn centre_of(zb: f64) -> f32 {
    let r = space::BALL_RADIUS;
    if zb <= 1e-6 {
        return r;
    }
    let f = zb as f32 + r;
    for d in [0i32, 1, -1, 2, -2] {
        let c = f32::from_bits((f.to_bits() as i32 + d) as u32);
        if ((c - r) as f64).max(1e-6) == zb {
            return c;
        }
    }
    f
}

/// the air jump a flight the page never saw has used, for the page's engine (Engine::enter): the energy guess
/// (air_jump_used). Measured by jump3d_matrix_air_jump (box 1, worker 23): the guess was right in all 8 cells (air jump
/// none, 2, 6 or 10 ticks after take-off, own and other ball, a press after the correction); taking it as used made
/// the page differ from the server in the cells tried. Not measured: an air jump within 1 or 2 ticks of an edge leave,
/// which the guess's own note says reads as none (the side that can show a jump the server refuses)
fn entered_air_jumps(z: f32, vz: f32) -> u8 {
    #[cfg(test)]
    if CONSERVATIVE.with(|g| g.get()) {
        return 1;
    }
    air_jump_used(z, vz)
}
#[cfg(test)]
thread_local! {
    /// test only: Engine::enter takes the air jump as used (the measurement's other side)
    pub static CONSERVATIVE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// the air jump a flight the page never saw has used (0 or 1), from its centre's height and climb: the flight's
/// energy (vz^2 + 2 g (z - radius), which the Space's gravity steps keep to within a few tiles^2/s^2 over a flight) is
/// a ground jump's or an edge leave's with none; anything else had its air jump. Not on the wire: an air jump within
/// 0.01 tiles of the take-off height, or within 0.05 under the floor after an edge leave, reads as none
pub fn air_jump_used(z: f32, vz: f32) -> u8 {
    let e = vz * vz + 2.0 * space::GRAVITY * (z - space::BALL_RADIUS);
    let j2 = space::JUMP_SPEED * space::JUMP_SPEED;
    let near = |x: f32| e > x - 3.0 && e < x + 0.5;
    (!(near(j2) || near(0.0))) as u8
}

/// step 8's height test: the bottom at or under the floor's top, not rising, and it crossed the top this tick (it was
/// at or over it before this tick's move: a ball fallen past an edge that drifts back under the floor stays falling).
/// The Space ball never touches the slab (space::SLAB_GROUPS), so the landing tick's x, y are the free flight's.
pub fn lands(z: f32, vz: f32) -> bool {
    let bottom = z - space::BALL_RADIUS;
    bottom <= space::LAND_TOL_Z && vz <= space::LAND_TOL_VZ && bottom - vz * space::DT >= -space::LAND_TOL_Z
}

fn bump(v: &mut [(i32, u8)], h: i32) {
    if let Some(e) = v.iter_mut().find(|e| e.0 == h) {
        e.1 += 1;
    }
}

/// moves a disabled floor body to (x, y) keeping its own rotation bits (tb_body_set_transform takes an angle, and the
/// angle's round trip through a rotation can move the last bit: zero airtime must give back the same bits); the
/// enable that follows makes its proxies there
fn place(h: i32, x: f32, y: f32) {
    use crate::floor::math::{transform_world_point, v2};
    crate::floor::with(|fl| {
        let Some(b) = fl.bodies.get_mut(h) else { return };
        debug_assert!(b.set == crate::floor::Set::Disabled);
        b.p = v2(x, y);
        b.center = transform_world_point(b.p, b.q, b.local_center);
        b.rotation0 = b.q;
        b.center0 = b.center;
    })
}

/// the floor body is enabled (not in the disabled set)
pub fn floor_enabled(h: i32) -> bool {
    crate::floor::with(|fl| fl.bodies.get(h).is_some_and(|b| b.set != crate::floor::Set::Disabled))
}

#[cfg(test)]
mod tests;
