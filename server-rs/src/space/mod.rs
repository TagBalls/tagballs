use rapier3d::prelude::*;

/// one Space step per room tick (sim.rs 10), no substeps: decided (spec section 7)
pub const DT: f32 = 1.0 / 60.0;
/// walls are one tile tall with tops (plan update 09:57): decided
pub const WALL_HEIGHT: f32 = 1.0;
pub const GRAVITY: f32 = 29.353;
/// MEASURED (s02_solver_iterations, box 1 x86_64): 4, the crate's default. 600 ticks, max penetration (tiles), 10-ball
/// stack / ball on ball: 1: 0.064 / 0.0080; 2: 0.0175 / 0.0020; 4: 0.0096 / 0.0011; 8: 0.0094 / 0.0011; sideways drift 0
/// for all. 4 is the smallest under the bound measure.rs STACK_PEN_BOUND 0.01 tiles (at gravity 20; at 29.353, box 2:
/// 1: 0.113, 2: 0.0259, 4: 0.01412, 8: 0.01406 against the bound scaled to 0.01468: still 4)
pub const SOLVER_ITERATIONS: usize = 4;
/// the game's ball radius in tiles (constants.ts ballRadius 0.475; egg.rs PHYS_BALL_RADIUS)
pub const BALL_RADIUS: f32 = 0.475;
/// PLACEHOLDER for step 2: friction and restitution of the floor and the walls (one mesh: WALL_FRICTION applies to both, equal today)
pub const FLOOR_FRICTION: f32 = 0.5;
pub const WALL_FRICTION: f32 = 0.5;
pub const RESTITUTION: f32 = 0.2;
/// MEASURED (space-02, measure.rs s02_ccd): the top speed a ball is checked at for tunnelling, tiles/s: the spec's
/// 30 (section 7), above air.rs MAX_SPEED 26 (terrain top speed) and PHYS maxSpeed 6.25, equal to buildpieces.rs MAX_SPEED
pub const BALL_TOP_SPEED: f32 = 30.0;
/// MEASURED (s02_ccd, box 1 x86_64): off. Without CCD a ball held at 30, 60, 120 and 240 tiles/s did not pass the 1-tile
/// floor slab, a one-tile wall's top or its side (rapier's velocity-grown contact prediction); same with CCD on
pub const BALL_CCD: bool = false;
/// MEASURED (s02_grounded_normals_and_landing, box 1): a contact counts as ground when its normal's upward share is at
/// least this (45 degrees). Seen: floor and wall top 1.0, wall top edge 0.9989, wall side 0.0, a ball landing a quarter
/// tile off another ball's top 0.97 falling to 0.64 as it rolls off (grounded while within 45 degrees of the top)
pub const GROUNDED_NORMAL_Z: f32 = 0.7071;
/// MEASURED (s02_grounded_normals_and_landing): landed when within this of resting height (tiles) and vertical speed
pub const LAND_TOL_Z: f32 = 0.01;
pub const LAND_TOL_VZ: f32 = 0.05;
/// NOT SETTLED (U3, needs step 3's hand-over): the spec's one tile kept. s02_proxy_margin's scene (box 1) read first-contact
/// penetrations of 0.06 to 0.44 tiles with no order by margin (0, 0.25, 0.5, 1), so it measures the floor contact, not
/// the proxy; computed bound: (26 + 30) tiles/s * DT = 0.93 tiles closing a tick, under one tile
pub const PROXY_MARGIN: f32 = 1.0;
/// PLACEHOLDER, tune by feel: the ground jump's and the air jump's upward speed, tiles/s: today's side view's
/// jumpSpeed and airJumpSpeed (constants.ts 220, 225; gravity.rs 250, 251; the feel gravfeel.rs FEEL 9). The top-down
/// hop today is HOP_LIFT 6.0 (jump.rs 12) at airGravity 26
/// the ground's own group (the floor plane and the floor slabs): a ball the engine flies never touches it (the floor
/// owns a ball's x, y motion; the engine lands it as it crosses the floor's top, handover-01 A4: a slab contact on
/// touch-down held a ball back 0.126 tiles). Anything else (a loose box, the space tests' balls) still rests on it.
pub const SLAB_GROUPS: InteractionGroups = InteractionGroups::new(Group::GROUP_2, Group::ALL, InteractionTestMode::And);
/// an engine ball: meets everything but the ground
pub const AIR_BALL_GROUPS: InteractionGroups = InteractionGroups::new(Group::GROUP_1, Group::ALL.difference(Group::GROUP_2), InteractionTestMode::And);
pub const JUMP_SPEED: f32 = 6.604;
/// STARTING TUNE: the double jump's second impulse, the same as the first
pub const AIR_JUMP_SPEED: f32 = JUMP_SPEED;
/// DECIDED (round 3 brief B): the world's bottom, tiles below the floor's top (z = 0) a body's centre may fall before
/// `step` reports it out and stops simulating it (the caller's rule decides what follows)
pub const OUT_DEPTH: f32 = 4.0;
/// the ring of saves (U4, plan 245): 96 ticks
pub const RING: usize = 96;

/// what a Space is made of, kept apart so tests can count it
#[derive(Default, Debug, Clone, PartialEq)]
pub struct Built {
    /// floor tiles built (a diagonal tile's open half counts as one)
    pub floor_tiles: usize,
    /// wall tiles built: square solid tiles and diagonal (half) tiles of the map
    pub wall_tiles: usize,
    pub diag_tiles: usize,
    /// static colliders: wall cuboids, diagonal prisms, floor slabs and the two planes
    pub colliders: usize,
    /// what the floor has and the Space does not build yet, each with a count and the step that brings it
    pub left_out: Vec<LeftOut>,
}

/// a part of a map's static geometry the floor has and the Space leaves out on purpose: counted, never dropped silently
#[derive(Debug, Clone, PartialEq)]
pub struct LeftOut {
    pub kind: &'static str,
    pub count: usize,
    pub brings: &'static str,
}

pub struct Space {
    pub w: PhysicsWorld,
    pub walls: Vec<ColliderHandle>,
    /// bodies reported out (below OUT_DEPTH), in the order reported; disabled until the caller brings them back
    pub out: Vec<RigidBodyHandle>,
    pub tick: u64,
    /// the balls' support planes' contact filter (none in a Space built by hand: tests' controls)
    pub support: Option<std::sync::Arc<geometry::Support>>,
    pub classic: bool,
    pub lock_walls: bool,
}

/// today's restitution threshold (base.rs OPT `restitutionThreshold` 2.5 tiles/s; floor/solve.rs: a point bounces only
/// when its relative normal velocity is below minus this)
pub const CLASSIC_THRESHOLD: f32 = 2.5;

pub fn classic_ball_mass() -> MassProperties {
    let r = BALL_RADIUS;
    let m = 4.0 / 3.0 * std::f32::consts::PI * r * r * r;
    let s = 0.4 * m * r * r;
    MassProperties::new(Vector::ZERO, m, Vector::new(s, s, 0.5 * m * r * r))
}

/// ball_spin's body (also the loop in respin, which holds the set mutably): a field already as wanted is not written
fn spin_into(c: &mut Collider, hooks: ActiveHooks, disc: bool) {
    let a = (c.active_hooks() - ActiveHooks::MODIFY_SOLVER_CONTACTS) | hooks;
    if c.active_hooks() != a {
        c.set_active_hooks(a);
    }
    if disc {
        if c.mass_properties() != classic_ball_mass() {
            c.set_mass_properties(classic_ball_mass());
        }
    } else {
        c.set_density(1.0);
    }
}

/// the hooks a step runs with: the support planes' filter, and with classic walls the threshold
struct Hooks<'a> {
    support: Option<&'a geometry::Support>,
    classic: bool,
    lock_walls: bool,
}

/// a contact between a ball locked to the play plane and a wall (a side without a dynamic body, normal within 45
/// degrees of level): the ball's handle and the normal from the ball toward the wall, level and unit
fn locked_wall(bodies: &RigidBodySet, b1: Option<RigidBodyHandle>, b2: Option<RigidBodyHandle>, n: Vector) -> Option<(RigidBodyHandle, Vector)> {
    let dynamic = |b: Option<RigidBodyHandle>| b.is_some_and(|h| bodies[h].is_dynamic());
    let (h, n) = match (dynamic(b1), dynamic(b2)) {
        (true, false) => (b1?, n),
        (false, true) => (b2?, -n),
        _ => return None,
    };
    if !bodies[h].locked_axes().contains(LockedAxes::TRANSLATION_LOCKED_Z) || n.z.abs() >= GROUNDED_NORMAL_Z {
        return None;
    }
    let l = (n.x * n.x + n.y * n.y).sqrt();
    if l <= 0.0 {
        return None;
    }
    Some((h, Vector::new(n.x / l, n.y / l, 0.0)))
}

impl PhysicsHooks for Hooks<'_> {
    fn filter_contact_pair(&self, ctx: &PairFilterContext) -> Option<SolverFlags> {
        match self.support {
            Some(s) => s.filter_contact_pair(ctx),
            None => Some(SolverFlags::COMPUTE_RIGID_IMPULSES),
        }
    }
    fn modify_solver_contacts(&self, ctx: &mut ContactModificationContext) {
        if self.lock_walls {
            let n = ctx.rigid().map(|m| *m.normal);
            if let Some(n) = n {
                if locked_wall(ctx.bodies, ctx.rigid_body1, ctx.rigid_body2, n).is_some() {
                    if let Some(m) = ctx.rigid_mut() {
                        *m.friction = 0.0;
                    }
                }
            }
        }
        if !self.classic {
            return;
        }
        let vel = |b: Option<RigidBodyHandle>, p: Vector| b.map_or(Vector::ZERO, |h| ctx.bodies[h].velocity_at_point(p));
        let (b1, b2) = (ctx.rigid_body1, ctx.rigid_body2);
        let Some(m) = ctx.rigid() else { return };
        let n = *m.normal;
        // (the fastest approach of the manifold's points; a ball has one)
        let mut approach = 0.0f32;
        for c in m.solver_contacts.iter() {
            approach = approach.max((vel(b1, c.anchor1) - vel(b2, c.anchor2)).dot(n));
        }
        if approach <= CLASSIC_THRESHOLD {
            if let Some(m) = ctx.rigid_mut() {
                *m.restitution = 0.0;
            }
        }
    }
}

/// the parts of a PhysicsWorld that carry state, cloned in process (no serde: spec section 7 "serde off if the ring
/// clones in process"); the pipelines are rebuilt empty on restore
#[derive(Clone)]
pub struct Snapshot {
    islands: IslandManager,
    broad_phase: BroadPhaseBvh,
    narrow_phase: NarrowPhase,
    bodies: RigidBodySet,
    colliders: ColliderSet,
    impulse_joints: ImpulseJointSet,
    multibody_joints: MultibodyJointSet,
    ccd_solver: CCDSolver,
    walls: Vec<ColliderHandle>,
    out: Vec<RigidBodyHandle>,
    tick: u64,
    support: Option<std::sync::Arc<geometry::Support>>,
    classic: bool,
    lock_walls: bool,
}

/// a tile's grid from a map's `tiles` rows
pub fn grid_of(map: &serde_json::Value) -> Vec<Vec<char>> {
    map["tiles"].as_array().expect("tiles").iter().map(|r| r.as_str().expect("row").chars().collect()).collect()
}

impl Space {
    pub fn empty() -> Space {
        let mut w = PhysicsWorld::new();
        w.gravity = Vector::new(0.0, 0.0, -GRAVITY);
        w.integration_parameters.dt = DT;
        w.integration_parameters.num_solver_iterations = SOLVER_ITERATIONS;
        Space { w, walls: vec![], out: vec![], tick: 0, support: None, classic: false, lock_walls: false }
    }

    /// the Space of a map's tiles (layer 0)
    pub fn from_grid(grid: &[Vec<char>]) -> (Space, Built) {
        geometry::build(grid)
    }

    /// the Space of a map: its tiles, and its other static parts counted in Built::left_out
    pub fn from_map(map: &serde_json::Value) -> (Space, Built) {
        let (s, mut built) = Space::from_grid(&grid_of(map));
        built.left_out.extend(left_out_fields(map));
        (s, built)
    }

    /// the engine's Space: the ground (the floor plane, user_data 1, and the floor slabs, user_data 3: geometry.rs)
    /// joins SLAB_GROUPS so an engine ball (AIR_BALL_GROUPS) never touches it; walls, tops and faces are unchanged
    pub fn ground_apart(&mut self) {
        for (_, c) in self.w.colliders.iter_mut() {
            if c.parent().is_none() && (c.user_data == 1 || c.user_data == 3) {
                c.set_collision_groups(SLAB_GROUPS);
            }
        }
    }

    pub fn add_ball(&mut self, p: [f32; 3], v: [f32; 3]) -> RigidBodyHandle {
        let rb = RigidBodyBuilder::dynamic().translation(Vector::new(p[0], p[1], p[2])).linvel(Vector::new(v[0], v[1], v[2])).soft_ccd_prediction(geometry::BALL_SOFT_CCD);
        let h = self.w.bodies.insert(rb);
        let c = ColliderBuilder::ball(BALL_RADIUS).density(1.0).friction(FLOOR_FRICTION).restitution(RESTITUTION).active_hooks(self.ball_hooks());
        let c = self.ball_collider(c);
        self.w.colliders.insert_with_parent(c, h, &mut self.w.bodies);
        h
    }

    /// a ball collider's hooks: with classic walls every contact of a ball goes through the threshold (a pair runs the
    /// hook when either collider asks); off: none, as before
    pub fn ball_hooks(&self) -> ActiveHooks {
        if self.classic || self.lock_walls { ActiveHooks::MODIFY_SOLVER_CONTACTS } else { ActiveHooks::empty() }
    }
    /// classic walls on or off; every ball already in gets the setting's hooks and spin (ball_spin)
    pub fn set_classic(&mut self, on: bool) {
        self.classic = on;
        self.respin();
    }
    /// every ball collider in the Space to the current rules through ball_spin (set_classic, snapshot restore)
    pub fn respin(&mut self) {
        let (hooks, disc) = (self.ball_hooks(), self.disc_spin());
        for (_, c) in self.w.colliders.iter_mut() {
            if c.parent().is_some() && c.shape().as_ball().is_some() {
                spin_into(c, hooks, disc);
            }
        }
    }
    pub fn disc_spin(&self) -> bool {
        self.classic || self.lock_walls
    }
    pub fn ball_spin(&self, c: &mut Collider) {
        spin_into(c, self.ball_hooks(), self.disc_spin());
    }
    /// a new ball collider, built, with ball_spin applied
    pub fn ball_collider(&self, c: ColliderBuilder) -> Collider {
        let mut c = c.build();
        self.ball_spin(&mut c);
        c
    }

    pub fn add_box(&mut self, p: [f32; 3], half: f32) -> RigidBodyHandle {
        let h = self.w.bodies.insert(RigidBodyBuilder::dynamic().translation(Vector::new(p[0], p[1], p[2])));
        let c = ColliderBuilder::cuboid(half, half, half).density(1.0).friction(FLOOR_FRICTION).restitution(RESTITUTION);
        self.w.colliders.insert_with_parent(c, h, &mut self.w.bodies);
        h
    }

    /// locked-ball wall friction after the step (see `lock_walls`): for each locked ball's wall contact of this tick, an
    /// impulse along the wall against the contact point's sliding speed (the ball's speed along the wall plus spin times
    /// radius), at most WALL_FRICTION (0.5, the combined coefficient Rapier would use) times the normal impulse the
    /// solver gave the contact, shared between speed and spin about the vertical by the ball's inertia about it. With
    /// classic walls the bound is today's: the normal impulse without its bounce (floor/solve.rs, Box2D's friction sees
    /// the normal impulse before restitution is applied), the reported one over 1 + the restitution the contact used
    fn wall_friction(&mut self) {
        let classic = self.classic;
        let mut hits: Vec<(RigidBodyHandle, Vector, f32)> = vec![];
        for p in self.w.narrow_phase.contact_pairs() {
            let PairContacts::Rigid(r) = &p.contacts else { continue };
            for m in &r.manifolds {
                let Some((h, n)) = locked_wall(&self.w.bodies, m.data.rigid_body1, m.data.rigid_body2, m.data.normal) else { continue };
                let mut jn: f32 = m.points.iter().map(|c| c.data.impulse).sum();
                if classic {
                    jn /= 1.0 + m.data.restitution;
                }
                if jn > 0.0 {
                    hits.push((h, n, jn));
                }
            }
        }
        for (h, n, jn) in hits {
            let rb = &mut self.w.bodies[h];
            let inv_m = 1.0 / rb.mass();
            let inv_iz = rb.mass_properties().effective_world_inv_inertia.m33;
            let t = Vector::new(-n.y, n.x, 0.0);
            let (v, w) = (rb.linvel(), rb.angvel());
            // contact point velocity along the wall: v.t + (w x r n).t = v.t + w.z r (n.x t.y - n.y t.x) = v.t + w.z r
            let s = v.dot(t) + w.z * BALL_RADIUS;
            let k = inv_m + BALL_RADIUS * BALL_RADIUS * inv_iz;
            let lim = WALL_FRICTION * jn;
            let j = (-s / k).clamp(-lim, lim);
            rb.set_linvel(v + t * (j * inv_m), true);
            rb.set_angvel(Vector::new(w.x, w.y, w.z + BALL_RADIUS * j * inv_iz), true);
        }
    }

    /// one tick; returns the bodies newly out this tick (centre below -OUT_DEPTH), in body arena order, and stops
    /// simulating them (disabled) until `bring_back` or removal
    pub fn step(&mut self) -> Vec<RigidBodyHandle> {
        if self.classic || self.lock_walls {
            let sp = self.support.clone();
            self.w.step_with_events(&Hooks { support: sp.as_deref(), classic: self.classic, lock_walls: self.lock_walls }, &());
            if self.lock_walls {
                self.wall_friction();
            }
        } else {
            match self.support.clone() {
                Some(sp) => self.w.step_with_events(&*sp, &()),
                None => self.w.step(),
            }
        }
        self.tick += 1;
        let mut now = vec![];
        for (h, rb) in self.w.bodies.iter() {
            if rb.is_enabled() && rb.is_dynamic() && rb.translation().z < -OUT_DEPTH {
                now.push(h);
            }
        }
        for &h in &now {
            self.w.bodies[h].set_enabled(false);
        }
        self.out.extend_from_slice(&now);
        now
    }

    pub fn bring_back(&mut self, h: RigidBodyHandle, p: [f32; 3], v: [f32; 3]) {
        self.out.retain(|&o| o != h);
        let rb = &mut self.w.bodies[h];
        rb.set_enabled(true);
        rb.set_rotation(*RigidBodyBuilder::dynamic().build().rotation(), true);
        rb.reset_forces(true);
        rb.reset_torques(true);
        rb.set_translation(Vector::new(p[0], p[1], p[2]), true);
        rb.set_linvel(Vector::new(v[0], v[1], v[2]), true);
        rb.set_angvel(Vector::new(0.0, 0.0, 0.0), true);
    }

    /// FNV-1a over the raw f32 bits of every body (position, rotation, linear and angular velocity, asleep) and every
    /// collider's pose, in arena order (no HashMap), and the tick
    pub fn hash(&self) -> u64 {
        let mut h = Fnv::new();
        h.u64(self.tick);
        for (_, rb) in self.w.bodies.iter() {
            let t = rb.translation();
            let q = rb.rotation().to_array();
            let v = rb.linvel();
            let a = rb.angvel();
            for x in [t.x, t.y, t.z, q[0], q[1], q[2], q[3], v.x, v.y, v.z, a.x, a.y, a.z] {
                h.f32(x);
            }
            h.u64(rb.is_sleeping() as u64 | (rb.is_enabled() as u64) << 1);
        }
        for (_, co) in self.w.colliders.iter() {
            let t = co.translation();
            let q = co.rotation().to_array();
            for x in [t.x, t.y, t.z, q[0], q[1], q[2], q[3]] {
                h.f32(x);
            }
        }
        h.0
    }

    /// TRIAL ONLY (all3d-trial-3): microseconds per clone of each part of a save, median of `reps`, and counts
    #[cfg(test)]
    pub fn clone_split(&self, reps: usize) -> String {
        use std::time::Instant;
        let w = &self.w;
        let mut t = vec![vec![]; 6];
        for _ in 0..reps {
            let a = Instant::now();
            let x = w.islands.clone();
            t[0].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
            let a = Instant::now();
            let x = w.broad_phase.clone();
            t[1].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
            let a = Instant::now();
            let x = w.narrow_phase.clone();
            t[2].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
            let a = Instant::now();
            let x = w.bodies.clone();
            t[3].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
            let a = Instant::now();
            let x = w.colliders.clone();
            t[4].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
            let a = Instant::now();
            let x = self.save();
            t[5].push(a.elapsed().as_secs_f64() * 1e6);
            drop(x);
        }
        let m: Vec<String> = t.iter_mut().map(|v| { v.sort_by(|a, b| a.partial_cmp(b).unwrap()); format!("{:.2}", v[v.len() / 2]) }).collect();
        let stat = w.colliders.iter().filter(|(_, c)| c.parent().is_none()).count();
        format!("islands {} broad {} narrow {} bodies {} colliders {} whole {} | colliders {} static {stat} bodies {} pairs {}", m[0], m[1], m[2], m[3], m[4], m[5], w.colliders.len(), w.bodies.len(), w.narrow_phase.contact_pairs().count())
    }
    pub fn save(&self) -> Snapshot {
        let w = &self.w;
        Snapshot {
            islands: w.islands.clone(),
            broad_phase: w.broad_phase.clone(),
            narrow_phase: w.narrow_phase.clone(),
            bodies: w.bodies.clone(),
            colliders: w.colliders.clone(),
            impulse_joints: w.impulse_joints.clone(),
            multibody_joints: w.multibody_joints.clone(),
            ccd_solver: w.ccd_solver.clone(),
            walls: self.walls.clone(),
            out: self.out.clone(),
            tick: self.tick,
            support: self.support.clone(),
            classic: self.classic,
            lock_walls: self.lock_walls,
        }
    }

    /// a fresh Space (new pipelines) holding the snapshot's state
    /// TRIAL ONLY (all3d-trial-2, cut 2): the snapshot's state into this Space, its pipelines and parameters kept
    pub fn restore_into(&mut self, s: &Snapshot) {
        let w = &mut self.w;
        w.islands.clone_from(&s.islands);
        w.broad_phase.clone_from(&s.broad_phase);
        w.narrow_phase.clone_from(&s.narrow_phase);
        w.bodies.clone_from(&s.bodies);
        w.colliders.clone_from(&s.colliders);
        w.impulse_joints.clone_from(&s.impulse_joints);
        w.multibody_joints.clone_from(&s.multibody_joints);
        w.ccd_solver.clone_from(&s.ccd_solver);
        self.walls.clone_from(&s.walls);
        self.out.clone_from(&s.out);
        self.tick = s.tick;
        self.support.clone_from(&s.support);
        self.classic = s.classic;
        self.lock_walls = s.lock_walls;
        self.respin();
    }
    pub fn restore(s: &Snapshot) -> Space {
        let mut sp = Space::empty();
        let w = &mut sp.w;
        w.islands = s.islands.clone();
        w.broad_phase = s.broad_phase.clone();
        w.narrow_phase = s.narrow_phase.clone();
        w.bodies = s.bodies.clone();
        w.colliders = s.colliders.clone();
        w.impulse_joints = s.impulse_joints.clone();
        w.multibody_joints = s.multibody_joints.clone();
        w.ccd_solver = s.ccd_solver.clone();
        sp.walls = s.walls.clone();
        sp.out = s.out.clone();
        sp.tick = s.tick;
        sp.support = s.support.clone();
        sp.classic = s.classic;
        sp.lock_walls = s.lock_walls;
        sp.respin();
        sp
    }
}

/// a tile's wall shape in the Space
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Cell {
    Open,
    /// an empty tile ' ': no floor, no wall
    Empty,
    Full,
    /// a diagonal tile: the solid half is the triangle mapgrid's tile_outline gives ('7' top left, '9' top right,
    /// '3' bottom right, '1' bottom left)
    Diag(char),
}

pub fn cell_of(c: char) -> Cell {
    if crate::mapgrid::is_solid(c) {
        Cell::Full
    } else if matches!(c, '7' | '9' | '1' | '3') {
        Cell::Diag(c)
    } else if c == ' ' {
        Cell::Empty
    } else {
        Cell::Open
    }
}

/// the map's tiles; outside the map is empty (round 3: no ring, a ball can fall off the map's edge)
pub fn cell_at(grid: &[Vec<char>], x: i32, y: i32) -> Cell {
    if x < 0 || y < 0 {
        return Cell::Empty;
    }
    grid.get(y as usize).and_then(|r| r.get(x as usize)).map_or(Cell::Empty, |&c| cell_of(c))
}

/// tile kinds the floor has that the Space leaves out on purpose (B in the round 2 brief)
pub fn left_out_tiles(grid: &[Vec<char>]) -> Vec<LeftOut> {
    let n = |f: &dyn Fn(char) -> bool| grid.iter().flatten().filter(|&&c| f(c)).count();
    let mut out = vec![];
    for (kind, count, brings) in [
        ("one-way tiles (E W N S L H C M)", n(&|c| matches!(c, 'E' | 'W' | 'N' | 'S' | 'L' | 'H' | 'C' | 'M')), "handover-01: passing one way is a rule on the ball's direction, not a static solid"),
        ("gate tiles (g k h j U I J K)", n(&|c| matches!(c, 'g' | 'k' | 'h' | 'j' | 'U' | 'I' | 'J' | 'K')), "M3 (plan table row 9): a gate opens and shuts, a collider switched each tick"),
        ("button walls and doors (d D t T)", n(&|c| matches!(c, 'd' | 'D' | 't' | 'T')), "M3 (plan table rows 9 and 10)"),
    ] {
        if count > 0 {
            out.push(LeftOut { kind, count, brings });
        }
    }
    out
}

/// map fields with static or moving geometry the Space leaves out on purpose: the count of entries in each
pub fn left_out_fields(map: &serde_json::Value) -> Vec<LeftOut> {
    let mut out = vec![];
    for (key, kind, brings) in [
        ("oneWay", "drawn one-way lines", "handover-01, with the one-way tiles"),
        ("drawn", "drawn walls and shapes", "M3 (plan table row 9, static polygons)"),
        ("traps", "moving walls (traps)", "M3 (plan table row 10, kinematic movers)"),
        ("contraptions", "contraptions (glass, motors, hinges)", "M3 (row 10: glass, motors) and M6 (row 17: loose and hinged parts)"),
        ("layers", "layers above the first", "not planned yet: the Space builds layer 0 only"),
    ] {
        let v = &map[key];
        let count = v.as_array().map(|a| a.len()).or_else(|| v.as_object().map(|o| o.len())).unwrap_or(0);
        if count > 0 {
            out.push(LeftOut { kind, count, brings });
        }
    }
    out
}

pub struct Fnv(pub u64);
impl Fnv {
    pub fn new() -> Fnv {
        Fnv(0xcbf2_9ce4_8422_2325)
    }
    pub fn u64(&mut self, x: u64) {
        for b in x.to_le_bytes() {
            self.0 ^= b as u64;
            self.0 = self.0.wrapping_mul(0x100_0000_01b3);
        }
    }
    pub fn f32(&mut self, x: f32) {
        for b in x.to_bits().to_le_bytes() {
            self.0 ^= b as u64;
            self.0 = self.0.wrapping_mul(0x100_0000_01b3);
        }
    }
}

pub mod scene;
pub mod geometry;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod measure;
#[cfg(test)]
mod floor_tests;
#[cfg(test)]
mod geometry_tests;
#[cfg(test)]
pub mod review3_probe;
#[cfg(test)]
pub mod review4_probe;
#[cfg(test)]
mod round6_tests;
