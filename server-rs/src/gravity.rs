//! Side-view gravity maps (MapDef.gravity): the world pulls down at the map's gravity (physics.ts createWorld's
//! newB3World(Vec2(0, map.gravity))), a player's ball drags at gravityDamping (createBall), and applyInput's gravity
//! path moves it: left and right at gravityAccel up to gravityMaxSpeed (Juke Juice 1.4 and 1.1 times), up jumps and
//! down presses down. Classic gravity's jumps (JumpState): the ground jump, the air jump on every fresh press in the air
//! (gone with the room's gravityStyle 'new'), letting go cuts a rise to jumpCutSpeed, and the landings of GRAV_FEEL (the
//! floor counts for `coyote` ticks after it was under you, a press `buffer` ticks early waits for it, a rebound just
//! after a landing is stopped). Sticky and slick walls grip a ball touching their side or underside (stickyGrip): a
//! grip gives the air jump back and up jumps off the wall. The gravity powerups (constants.ts GRAV_PU): Triple Jump,
//! Wall Jump, Glide, Ground Pound (poundLand after the step) and Jet Burst; their moments are the room's `gpu` events and
//! a live ball's holdings ride in the snapshot's piece block (gpWire). The pre-solve: a ball landing on a plain floor
//! keeps no bounce (GRAV_FEEL.landRest, sim.rs). Spawns: a spawn's middle give or take 0.05 sideways (pickSpawn), and a
//! taken spot moves sideways only (clearSpot).
//! Nimble (MapDef.gravityStyle 'nimble', constants.ts NIMBLE): platformer running and jumping on the same path (quick
//! starts and stops, coyote time, jump buffering, heights in tiles, a harder fall, no air jump, the ball rolling with its
//! speed on the ground, no drag).
//! Box movement (MapDef.gravityStyle 'box' or the custom rule 'boxy', boxy.rs): the same path with BOXY's numbers, a
//! wall slide and a wall jump.
//! Water and sand (gwet.rs): swimming, sinking.
//! Not here yet: checkpoints, the gravity pieces (springs, fans, low gravity, flips, rails,
//! kickers, loops, magnets, cannons), water, sand and pits on a gravity map: maps with them stay out (rotations.rs).
use super::*;

/// physics.ts GP_*: the gravity powerups held (BallPower.gp)
pub const GP_TRIPLE: u32 = 1;
pub const GP_WALL: u32 = 2;
pub const GP_GLIDE: u32 = 4;
pub const GP_POUND: u32 = 8;
/// constants.ts GRAV_FEEL
const FEEL_COYOTE: i64 = 6;
const FEEL_BUFFER: i64 = 6;
const FEEL_AIRBORNE: i64 = 3;
const FEEL_STICK: f64 = 3.0;
pub const LAND_REST: f64 = 0.0;
/// constants.ts GRAV_PU
const TRIPLE_AIR: i64 = 2;
const WALL_SIDE: f64 = 0.6;
const WALL_GRACE: i64 = 6;
const GLIDE_FALL: f64 = 2.0;
const GLIDE_BRAKE: f64 = 40.0;
const GLIDE_ACCEL: f64 = 9.0;
const GLIDE_MAX: f64 = 1.3;
const POUND_SPEED: f64 = 22.0;
const POUND_KEEP: f64 = 0.15;
const POUND_RADIUS: f64 = 3.2;
const POUND_IMPULSE: f64 = 14.0;
const POUND_LIFT: f64 = 4.0;
pub const JET_CHARGES: u32 = 3;
const JET_SPEED: f64 = 11.0;
const JET_COOLDOWN: u32 = 18;
/// constants.ts NIMBLE (MapDef.gravityStyle 'nimble': platformer running and jumping, no air jump)
const NM_RUN: f64 = 8.0;
const NM_ACCEL: f64 = 70.0;
const NM_STOP: f64 = 80.0;
const NM_AIR_ACCEL: f64 = 28.0;
const NM_AIR_STOP: f64 = 6.0;
const NM_HIGH: f64 = 4.2;
const NM_HOP: f64 = 1.1;
const NM_FALL_MUL: f64 = 1.5;
const NM_MAX_FALL: f64 = 18.0;
const NM_COYOTE: i64 = 6;
const NM_BUFFER: i64 = 7;
const NM_COOLDOWN: i64 = 8;
const TRIPLE_HIGH: f64 = 0.8;
/// abilitySets.ts ABIL.heavy.fall: Heavy's extra gravity on a gravity map
const HEAVY_FALL: f64 = 0.9;
/// constants.ts POWER.brakeDecel
const BRAKE_DECEL: f64 = super::powers::BRAKE_DECEL;
/// constants.ts KEY_*
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;
/// POWERUPS indices of the gravity powerups
pub const PU_TRIPLE: usize = 20;
pub const PU_WALLJUMP: usize = 21;
pub const PU_GLIDE: usize = 22;
pub const PU_POUND: usize = 23;
pub const PU_JET: usize = 24;

/// physics.ts JumpState (classic gravity's fields; a field TypeScript leaves undefined reads as its 0 here)
#[derive(Clone, Debug, Default)]
pub struct JumpState {
    pub cooldown: i64,
    pub air: bool,
    pub up: bool,
    pub rising: bool,
    pub gripping: bool,
    pub tri: i64,
    pub dn: bool,
    pub ws: i64,
    pub wt: i64,
    pub coy: i64,
    pub jb: i64,
    /// Nimble: ticks a jump still works off a ledge (coyote time), ticks a press waits for the ground
    pub coyote: i64,
    pub buf: i64,
    /// Box movement (boxy.rs): the side of the wall last touched in the air, ticks it still counts, ticks after a wall
    /// jump the keys don't steer
    pub bw: i64,
    pub bt: i64,
    pub bl: i64,
    pub lw: i64,
    pub af: i64,
    /// Wall jump (walljump.rs): the side of the wall last pressed into in the air and ticks it still counts; ticks
    /// pressing back toward the wall just kicked off doesn't steer and that wall's side; the last kick's side (0 after
    /// landing); ticks hung with the Wall stick since landing
    pub rw: i64,
    pub rt: i64,
    pub rl: i64,
    pub rd: i64,
    pub rk: i64,
    pub rs: i64,
    /// feel 2 (gravfeel.rs): the ground jump is still in hand (on the floor, or off it with no jump since)
    pub gn: bool,
    /// a map with its own jump count (MapDef.jumps, grav-jumps): the air jumps used since the jumps were last given
    /// back (landing, a grip, a wall touch, a spring, a rope); read only on such a map
    pub an: i64,
}

impl JumpState {
    /// the jumps given back, as landing does: the air jump, and on a map with its own count none used
    pub fn give_air(&mut self) {
        self.air = true;
        self.an = 0;
    }
}

/// MapDef.jumps (grav-jumps): jumps before landing, the ground jump included, 0 to 5, or -1 for no limit; anything else
/// (missing, a fraction, out of range): None, today's two (the ground jump and the air jump)
pub fn map_jumps(map: &Value) -> Option<i64> {
    map["jumps"].as_i64().filter(|n| (-1..=5).contains(n))
}
/// air jumps a map's count leaves after `used` (None: no limit)
pub fn count_air_left(n: i64, used: i64) -> Option<i64> {
    if n < 0 { None } else { Some((n - 1).max(0) - used).map(|k| k.max(0)) }
}

/// a player's gravity state: its JumpState (Player.jump, kept for the player's life) and its ball's gravity powers
/// (BallPower gp, jet and pounding: a new ball and resetPower start them over)
#[derive(Clone, Debug, Default)]
pub struct GBall {
    pub jump: JumpState,
    /// a sticky wall held it still this tick (physics.ts BallPower.anchor): a tether's anchor, tether.rs
    pub anchor: bool,
    pub gp: u32,
    pub jet: u32,
    /// a Ground Pound under way: its way (1 down, -1 up in a flip zone), 0 none
    pub pounding: i32,
    /// checkpoints this player has touched (feature indices, oldest first), and the one picked while popped (cps.rs)
    pub cps: Vec<usize>,
    pub cp_choice: Option<usize>,
    /// this tick's rail flags (BallPower.jumped and drop, pieces.ts): it jumped; down was held
    pub jumped: bool,
    /// (feel 9, slope-roll) the velocity this tick's input left a ball going down a slope with, for foot_after after the
    /// step; set every tick by the input, so never carried from one tick to the next (nothing for a snapshot)
    pub foot: Option<(f64, f64, f64)>,
    pub drop: bool,
    /// a loop's lane the ball is on (layers.ts track: 0 none, 1 or 2; BallPower.layer's bits 3-4), the snapshot's
    /// piece block
    pub track: u8,
}

/// the map's gravity and the room's gravity numbers (the recording's phys)
pub struct Grav {
    /// MapDef.gravity: the world's pull, tiles/s² down
    pub g: f64,
    /// MapDef.gravityStyle 'nimble' (MoveMods.nimble)
    pub nimble: bool,
    /// Box movement (boxy.rs): the map can play it (not a mini-game or an arena with a ceiling), its own setting is
    /// it, and the world's ball shape now (physics.ts setBallShape; None till first set: the room's rule then)
    pub box_able: bool,
    pub box_map: bool,
    /// Wall jump (walljump.rs): the map's own setting leaves it on (MapDef.wallJump not false)
    pub wj_map: bool,
    /// the map's own jump count (MapDef.jumps, map_jumps; grav-jumps): None today's
    pub jumps: Option<i64>,
    pub world_box: Option<bool>,
    /// water and sand on the map: their numbers (gwet.rs)
    pub wet: super::gwet::GWet,
    pub accel: f64,
    pub max: f64,
    pub damping: f64,
    jump_speed: f64,
    air_jump_speed: f64,
    jump_cut: f64,
    wall_jump_side: f64,
    wall_jump_speed: f64,
    grip_let_go: f64,
    grip_gravity: f64,
    grip_stick: f64,
    grip_slide_max: f64,
    /// the gravity feel version 2 (gravfeel.rs: the base's phys gravityFeel 2 or more): plain floors roll at the air's
    /// pace, springs and jumps keep momentum, a fall pulls a little harder, a roll off a ledge keeps the ground jump
    pub feel2: bool,
    /// the gravity feel version 3 (gravfeel.rs HOP): rolling on a plain floor runs exactly as the air (hop vs roll)
    pub feel3: bool,
    /// the gravity feel version 4 (gravfeel.rs FAST_FALL): in the air the fall key (down; up in a flip zone) pulls
    /// harder, and held with the jump key the jump is the jump key's alone
    pub feel4: bool,
    pub feel5: bool,
    /// gravity feel 6: balls stand on balls (ballstand.rs)
    pub feel6: bool,
    /// gravity feel 7 (launch-jump, room-14c): a launch up (a boost pad, a bomb's blast) gives the jumps back
    /// (launchjump.rs); off where the phys says launchJump false (a future classic gravity preset)
    pub feel7: bool,
    /// gravity feel 8 (wall-kick-key, room-14c): a wall kick only with the key toward that wall held within GRACE ticks
    /// before the jump's press or on it (feel 5 counted the touch whatever the keys); else the press is an ordinary jump,
    /// straight up beside the wall (walljump.rs); off where the phys says wallKickKey false
    pub feel8: bool,
    /// gravity feel 9 (slope-roll, room-14c): on a plain sloped floor (gravfeel.rs floor_slope) no ground brake with no
    /// key and the spin from the speed along the slope, so a ball rolls down and gains speed; off where the phys says
    /// slopeRoll false
    pub feel9: bool,
    /// physics.ts gpNow: this tick's moments so far (air jumps, wall kicks, jets, then pounds' landings): who, what,
    /// where
    pub fx: Vec<(u8, &'static str, f64, f64)>,
    /// for compare's line: ground jumps, air jumps, wall jumps off sticky walls, ticks gripping, rebounds stopped,
    /// rises cut short, ticks gliding, pounds started
    pub counts: [u64; 8],
    /// for compare's line: wall jump's kicks, ticks hung with the Wall stick, ticks a slide capped the fall (walljump.rs)
    pub wj_counts: [u64; 3],
}

/// the map's gravity (0 or missing: top-down)
pub fn map_gravity(map: &Value) -> f64 {
    map["gravity"].as_f64().filter(|g| *g > 0.0).unwrap_or(0.0)
}

impl Grav {
    pub fn of(map: &Value, base: &Value) -> Option<Grav> {
        let g = map_gravity(map);
        if g == 0.0 {
            return None;
        }
        let ph = &base["phys"];
        Some(Grav {
            g,
            nimble: map["gravityStyle"].as_str() == Some("nimble"),
            box_able: super::boxy::box_map(map).0,
            box_map: super::boxy::box_map(map).1,
            wj_map: super::walljump::map_on(map),
            jumps: map_jumps(map),
            world_box: None,
            wet: super::gwet::GWet::of(ph),
            accel: num(ph, "gravityAccel"),
            max: num(ph, "gravityMaxSpeed"),
            damping: num(ph, "gravityDamping"),
            jump_speed: num(ph, "jumpSpeed"),
            air_jump_speed: num(ph, "airJumpSpeed"),
            jump_cut: num(ph, "jumpCutSpeed"),
            wall_jump_side: num(ph, "wallJumpSide"),
            wall_jump_speed: num(ph, "wallJumpSpeed"),
            grip_let_go: num(ph, "gripLetGo"),
            grip_gravity: num(ph, "gripGravity"),
            grip_stick: num(ph, "gripStick"),
            grip_slide_max: num(ph, "gripSlideMax"),
            feel2: super::gravfeel::feel_of(ph) >= 2 && super::boxy::box_map(map).0,
            feel3: super::gravfeel::feel_of(ph) >= 3 && super::boxy::box_map(map).0,
            feel4: super::gravfeel::feel_of(ph) >= 4 && super::boxy::box_map(map).0,
            feel5: super::gravfeel::feel_of(ph) >= 5 && super::boxy::box_map(map).0,
            feel6: super::gravfeel::feel_of(ph) >= 6 && super::boxy::box_map(map).0,
            feel7: super::gravfeel::feel_of(ph) >= 7 && super::boxy::box_map(map).0 && ph["launchJump"] != Value::Bool(false),
            feel8: super::gravfeel::feel_of(ph) >= 8 && super::boxy::box_map(map).0 && ph["wallKickKey"] != Value::Bool(false),
            feel9: super::gravfeel::feel_of(ph) >= 9 && super::boxy::box_map(map).0 && ph["slopeRoll"] != Value::Bool(false),
            fx: vec![],
            counts: [0; 8],
            wj_counts: [0; 3],
        })
    }
    /// applyInput's baseDamping on a gravity map: none for Nimble's platformer running, else gravityDamping
    pub fn base_damping(&self) -> f64 {
        if self.nimble { 0.0 } else { self.damping }
    }
    /// (and none for Box movement's either, boxy.rs)
    pub fn base_damping_box(&self, boxy: bool) -> f64 {
        if boxy { 0.0 } else { self.base_damping() }
    }
}

/// Math.sign for a number that is never NaN here
fn sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v
    }
}

/// physics.ts stickyGrip's answer: a sticky wall holds (hold) or a slick one lets you slide, its normal from the ball
#[derive(Clone, Copy)]
struct Grip {
    hold: bool,
    nx: f64,
    ny: f64,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// rules.ts physFor's gravity numbers: the base's gravityAccel and gravityMaxSpeed scaled by the rules' Acceleration
    /// and Top speed (a custom game's; a public room's rules are none, so the base's own)
    pub(crate) fn grav_retune(&mut self) {
        let r = self.settings["rules"].clone();
        let (a, s) = (super::rules::value(&r, "accel") / 100.0, super::rules::value(&r, "topSpeed") / 100.0);
        let ph = &self.next.base["phys"];
        let (ga, gm) = (num(ph, "gravityAccel"), num(ph, "gravityMaxSpeed"));
        if let Some(g) = self.grav.as_mut() {
            g.accel = ga * a;
            g.max = gm * s;
        }
    }
    /// MoveMods.airJump: classic gravity's air jump, unless the room's gravity style is 'new'
    fn air_jump_on(&self) -> bool {
        self.settings["gravityStyle"].as_str() != Some("new")
    }
    /// a body's contacts as B3Body.getContactList walks them: newest first
    pub(crate) fn contacts_of(&self, h: i32) -> Vec<(i32, bool, crate::sim::Contact)> {
        let mut v: Vec<(i32, bool, crate::sim::Contact)> = self
            .sim
            .contacts
            .values()
            .filter_map(|c| {
                let (ba, bb) = (self.sim.shapes.get(c.sa as usize)?.as_ref()?.body, self.sim.shapes.get(c.sb as usize)?.as_ref()?.body);
                if ba == h {
                    Some((c.sb, true, c.clone()))
                } else if bb == h {
                    Some((c.sa, false, c.clone()))
                } else {
                    None
                }
            })
            .collect();
        v.sort_by(|a, b| b.2.made.cmp(&a.2.made));
        v
    }
    /// a body's contacts as its input reads them: the world's own, or on the page's predictor in the first replayed
    /// step the ones kept from the step before (predict_grav.rs pred_contacts; never on a server)
    pub(crate) fn contacts_in(&self, h: i32) -> Vec<(i32, bool, crate::sim::Contact)> {
        self.pred_contacts(h).unwrap_or_else(|| self.contacts_of(h))
    }
    /// physics.ts isGrounded: touching something below (the contact's normal from the ball more than 0.55 down; f −1 in a
    /// flip zone: up)
    pub(crate) fn is_grounded(&self, h: i32, f: f64) -> bool {
        // (the page's predictor: its own word for the first replayed step's footing, predict_grav.rs)
        self.pred_grounded(h, f).unwrap_or_else(|| self.is_grounded_now(h, f))
    }
    /// (the world's contacts as they are)
    pub(crate) fn is_grounded_now(&self, h: i32, f: f64) -> bool {
        self.contacts_of(h).iter().any(|(_, a, c)| c.touching && c.enabled && c.count > 0 && (if *a { c.ny } else { -c.ny }) * f > 0.55)
    }
    /// (the same over the contacts the step reads: contacts_in)
    pub(crate) fn is_grounded_in(&self, h: i32, f: f64) -> bool {
        self.contacts_in(h).iter().any(|(_, a, c)| c.touching && c.enabled && c.count > 0 && (if *a { c.ny } else { -c.ny }) * f > 0.55)
    }
    /// pieces.ts loopNormal: the first loop arc the ball touches (newest contact first, touching and solid): the contact's
    /// normal from the ball into the track
    fn loop_normal(&self, h: i32) -> Option<(f64, f64)> {
        for (o, a, c) in self.contacts_in(h) {
            if !c.touching || !c.enabled || c.count == 0 || !self.sim.loop_lm.contains_key(&o) {
                continue;
            }
            let s = if a { 1.0 } else { -1.0 };
            return Some((c.nx * s, c.ny * s));
        }
        None
    }
    /// physics.ts wallSideOf: the side of a wall it touches (-1 left, 1 right, 0 none), anything but a moving body
    pub(crate) fn wall_side_of(&self, h: i32) -> f64 {
        if let Some(s) = self.pred_wall_side(h) {
            return s;
        }
        for (o, a, c) in self.contacts_of(h) {
            if !c.touching || !c.enabled {
                continue;
            }
            let Some(os) = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()) else { continue };
            // (walls and anything static, and props and crates; not other balls)
            if self.sim.bodies[os.body as usize].dynamic && !self.sim.props.as_ref().map_or(false, |p| p.touch.contains_key(&o)) {
                continue;
            }
            if c.count == 0 {
                continue;
            }
            let s = if a { 1.0 } else { -1.0 };
            if c.ny.abs() < WALL_SIDE {
                // (an ice wall tile, wall-ice: nothing to kick off, slide down or hang on; another wall it touches still
                // counts)
                if self.ice_tile(h, o, os, &c, s) {
                    continue;
                }
                return sign(c.nx * s);
            }
        }
        0.0
    }
    /// whether a contact of ball body `h` is with an ice wall tile (MapDef.wallMat 'ice' on a wall or corner, Mats code 5;
    /// wall-ice): the tile's own walls only, never a wall with a material or sub-kind of its own (a drawn or free ice
    /// wall keeps its old rule), a door, a crumbling floor or a moving body. Maps before wall-ice have no tile of code 5.
    fn ice_tile(&self, h: i32, o: i32, os: &crate::sim::ShapeInfo, c: &crate::sim::Contact, s: f64) -> bool {
        if os.kind != Kind::Wall || self.sim.own_mat.contains_key(&o) || self.sim.sub_walls.contains(&o) || self.sim.quiet.contains(&o) || self.sim.obj_walls.contains(&o) || self.sim.bodies[os.body as usize].kin || self.sim.bodies[os.body as usize].dynamic {
            return false;
        }
        // (a multi-layer map: the tile on the ball's own floor, as the pre-solve reads it, layers.rs)
        let Some(m) = self.sim.floors.as_ref().and_then(|fl| fl.mats_of(h)).or(self.sim.mats.as_ref()) else { return false };
        m.hit(c.px[0], c.py[0], c.nx * s, c.ny * s) == 5
    }
    /// physics.ts stickyGrip: the sticky or slick wall a ball touches on its side or underside (a flat top is floor)
    fn sticky_grip(&self, h: i32, f: f64) -> Option<Grip> {
        // (no wall materials and no props: nothing grips)
        let mats = self.sim.mats.as_ref();
        if mats.is_none() && self.sim.props.as_ref().map_or(true, |p| p.mats.is_empty()) {
            return None;
        }
        for (o, a, c) in self.contacts_in(h) {
            if !c.touching || !c.enabled {
                continue;
            }
            let Some(os) = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()) else { continue };
            // (a wall with a sub-kind, a crumbling floor, never grips; a free object's wall is of no material; a
            // contraption, dynamic or kinematic, grips by its own material, fixtureMat: 0 plain)
            let ct = self.sim.props.as_ref().map_or(false, |p| p.touch.contains_key(&o));
            if (os.kind != Kind::Wall || self.sim.sub_walls.contains(&o)) && !ct {
                continue;
            }
            // (nor a wall with a sub-kind of its own: a door or a button wall (sim.rs quiet), a hazard's crusher or
            // platform (a kinematic body), `ud.sub`; on a multi-layer map one up on a layer would read the ground's tile
            // under it, custom-layer-gravity)
            if !ct && (self.sim.quiet.contains(&o) || self.sim.bodies[os.body as usize].kin) {
                continue;
            }
            if self.sim.obj_walls.contains(&o) {
                continue;
            }
            if c.count == 0 {
                continue;
            }
            let s = if a { 1.0 } else { -1.0 };
            let (nx, ny) = (c.nx * s, c.ny * s);
            if ny * f > 0.9 {
                continue;
            }
            // (a free magnet block grips like a slick sticky wall; a fixed block by its own material, fixtureMat)
            if self.sim.obj_mags.contains(&o) {
                return Some(Grip { hold: false, nx, ny });
            }
            let mt = if ct { self.sim.props.as_ref().and_then(|p| p.mats.get(&o)).or(self.sim.own_mat.get(&o)).copied().unwrap_or(0) } else { self.sim.own_mat.get(&o).copied().unwrap_or_else(|| mats.map_or(0, |m| m.hit(c.px[0], c.py[0], nx, ny))) };
            if mt == 3 || mt == 4 {
                return Some(Grip { hold: mt == 3, nx, ny });
            }
            // (a magnet wall grips like a slick sticky one on a gravity map, pieces.ts)
            // (the ground's magnets, for a ball on the ground only: a multi-layer map's, layers.rs)
            if mt == 0 && self.sim.magnet_tiles && self.players.iter().find(|p| p.h == h).map_or(0, |p| p.pw.fl.floor) == 0 && mats.and_then(|m| m.char_hit(c.px[0], c.py[0], nx, ny)) == Some('+') {
                return Some(Grip { hold: false, nx, ny });
            }
        }
        None
    }
    /// physics.ts gpFx: a gravity powerup's moment, where the ball is
    fn gp_fx(&mut self, i: usize, k: &'static str) {
        let (id, h) = (self.players[i].id, self.players[i].h);
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        if let Some(g) = self.grav.as_mut() {
            g.fx.push((id, k, x, y));
        }
    }
    /// room.ts powerTick's gravity part: the gravity powerups held, a pound let go with its powerup, Jet Burst ending
    /// with its last charge
    pub(crate) fn grav_power_tick(&mut self, i: usize) {
        let t = self.tick;
        let p = &mut self.players[i];
        p.gj.gp = (if p.pu[PU_TRIPLE] > t { GP_TRIPLE } else { 0 }) | (if p.pu[PU_WALLJUMP] > t { GP_WALL } else { 0 }) | (if p.pu[PU_GLIDE] > t { GP_GLIDE } else { 0 }) | (if p.pu[PU_POUND] > t { GP_POUND } else { 0 });
        if p.gj.gp & GP_POUND == 0 {
            p.gj.pounding = 0;
        }
        if p.pu[PU_JET] > t && p.gj.jet == 0 {
            p.pu[PU_JET] = 0;
            let id = p.id;
            self.events.push(Event::PuEnd { id, kind: PU_JET });
        } else if p.pu[PU_JET] <= t {
            p.gj.jet = 0;
        }
    }
    /// applyInput frozen solid on a gravity map: no jump goes on, and up is noted
    pub(crate) fn grav_frozen(&mut self, i: usize, keys: u32) {
        self.players[i].gj.jumped = false;
        self.players[i].gj.drop = false;
        let h = self.players[i].h;
        self.sim.pit_pass.retain(|&b| b != h);
        let j = &mut self.players[i].gj.jump;
        j.rising = false;
        j.up = keys & KEY_UP != 0;
    }
    /// physics.ts applyInput's gravity path (classic gravity), after its accel, top speed and drag were worked out
    /// (`accel` and `max`: the gravity numbers with Juke Juice, ice or mud, a mode's share and Slow-mo; `damping`: the
    /// drag for the floor under it); `jet`: a fresh Space with a Jet Burst to spend
    /// applyInput's Heavy on a gravity map: the step's extra fall, ABIL.heavy.fall of gravity
    pub(crate) fn grav_heavy_fall(&mut self, i: usize) {
        let h = self.players[i].h;
        let g = self.grav.as_ref().unwrap().g;
        let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
        self.sim.set_velocity(h, vx, vy + g * HEAVY_FALL * sim::DT);
    }
    pub(crate) fn grav_input(&mut self, i: usize, keys: u32, accel: f64, max: f64, damping: f64, slowed: bool, jet: bool, brake: bool, plain: bool) {
        let h = self.players[i].h;
        self.players[i].gj.jumped = false;
        self.players[i].gj.drop = false;
        // (applyInput: no pit diving yet this tick, pit.rs)
        self.sim.pit_pass.retain(|&b| b != h);
        if self.sim.bodies[h as usize].damping != damping {
            self.sim.bodies[h as usize].damping = damping;
            unsafe { crate::tb2::tb_body_set_damping(h, damping as f32, self.ang_damping_of(h) as f32) };
        }
        let (v0x, v0y) = (self.sim.body(h).vx, self.sim.body(h).vy);
        let (mut vx, mut vy) = (v0x, v0y);
        let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        let step = accel * sim::DT;
        // (Box movement: Nimble's path with BOXY's numbers, boxy.rs)
        let bx = self.boxy_now();
        let nim = self.grav.as_ref().unwrap().nimble || bx;
        let (nm_run, nm_accel, nm_stop, nm_air_accel, nm_air_stop) = if bx { (boxy::BX_RUN, boxy::BX_ACCEL, boxy::BX_STOP, boxy::BX_AIR_ACCEL, boxy::BX_AIR_STOP) } else { (NM_RUN, NM_ACCEL, NM_STOP, NM_AIR_ACCEL, NM_AIR_STOP) };
        // (Wall jump, walljump.rs: just after a kick, pressing back toward its wall doesn't steer)
        let wj = self.wall_jump_now();
        let wj_lock = { let j = &self.players[i].gj.jump; wj && j.rl > 0 && dx != 0.0 && dx == j.rd as f64 };
        let (nm_high, nm_hop, nm_fall_mul, nm_max_fall, nm_coyote, nm_buffer, nm_cooldown) = if bx { (boxy::BX_HIGH, boxy::BX_HOP, boxy::BX_FALL_MUL, boxy::BX_MAX_FALL, boxy::BX_COYOTE, boxy::BX_BUFFER, boxy::BX_COOLDOWN) } else { (NM_HIGH, NM_HOP, NM_FALL_MUL, NM_MAX_FALL, NM_COYOTE, NM_BUFFER, NM_COOLDOWN) };
        // (on a loop's track, gpieces.rs: left and right push along it, so holding the way you came in carries you round)
        let ln = if dx != 0.0 && self.pieces.as_ref().map_or(false, |p| !p.loops.is_empty()) { self.loop_normal(h) } else { None };
        if let Some((lx, ly)) = ln {
            let (tx, ty) = (ly, -lx);
            if (vx * tx + vy * ty) * dx < max {
                vx += dx * tx * step;
                vy += dx * ty * step;
            }
        } else if !nim && !wj_lock && dx != 0.0 && vx * dx < max {
            vx += dx * step;
        }
        // (the gravity pieces, gpieces.rs: this spot's share of the map's gravity; in a flip zone (f -1) it points up, so
        // the sums below are mirrored: the ceiling is the floor and down the jump key)
        let gk = { let b = self.sim.body(h); self.grav_scale_on(b.px, b.py, self.floor_of(i)) };
        let f = if gk < 0.0 { -1.0 } else { 1.0 };
        // (feel 4, classic gravity only, gravfeel.rs FAST_FALL: the fall key (down; up in a flip zone) held with the
        // jump key is the jump key alone, so a jump with down held is the same jump; ff_key: the fall key is held)
        let fv4 = self.grav.as_ref().unwrap().feel4 && !nim;
        let ff_key = fv4 && keys & (if f > 0.0 { KEY_DOWN } else { KEY_UP }) != 0;
        let jy = if fv4 && keys & KEY_UP != 0 && keys & KEY_DOWN != 0 { -1.0 } else { dy * f };
        // (water and sand here, gwet.rs: water wins where both are; sd, how far the sand holds the ball)
        let (wq, sq) = self.grav_wet(i, f);
        let sd = sq.map_or(0.0, |q| q.sd);
        let sand_jump = self.grav.as_ref().unwrap().wet.sand_jump;
        let soft = if sd >= 0.5 && !self.is_grounded_in(h, f) { sand_jump } else { 1.0 };
        let (g, air_jump) = { let gr = self.grav.as_ref().unwrap(); (gr.g, self.air_jump_on()) };
        // (grav-jumps: the map's own jump count, classic gravity only; it wins over the room's gravityStyle 'new', so
        // Triple Jump's share below is one air jump on such a map)
        let jn = if nim { None } else { self.grav.as_ref().unwrap().jumps };
        let air_jump = air_jump || jn.is_some();
        // (the gravity feel version 2, classic gravity only: Nimble and Box movement keep their own, gravfeel.rs)
        let fv2 = self.grav.as_ref().unwrap().feel2 && !nim;
        let fv2_any = self.grav.as_ref().unwrap().feel2;
        let fv5 = self.grav.as_ref().unwrap().feel5;
        let fv8 = self.grav.as_ref().unwrap().feel8 && !walljump::kick_key_off();
        let (let_go, jump_speed, air_jump_speed, jump_cut, wj_side, wj_speed, grip_gravity, grip_stick, grip_slide_max) = {
            let gr = self.grav.as_ref().unwrap();
            (gr.grip_let_go, gr.jump_speed, gr.air_jump_speed, gr.jump_cut, gr.wall_jump_side, gr.wall_jump_speed, gr.grip_gravity, gr.grip_stick, gr.grip_slide_max)
        };
        let mut grip = self.sticky_grip(h, f);
        if grip.map_or(false, |gp| v0x * gp.nx + v0y * gp.ny < -let_go) {
            grip = None;
        }
        if grip.map_or(false, |gp| (dx != 0.0 && dx * gp.nx < -0.3) || jy > 0.0) {
            grip = None;
        }
        // Nimble: on the ground quick to top speed and quick to stop (a turn brakes and pushes at once), a little control
        // in the air; top speed and grip a share of the usual (Juke Juice, ice, mud, a mode's, Slow-mo)
        let mut nim_ground = false;
        // (Box: the side of a wall it touches in the air, -1 left, 1 right, 0 none: the wall slide and wall jump)
        let mut box_side = 0.0;
        if nim {
            nim_ground = self.is_grounded(h, f);
            if bx && !nim_ground {
                box_side = self.wall_side_of(h);
            }
            // (just after a Box wall jump the keys don't steer, so the kick carries you off the wall; on a loop's track the
            // push along it is the steering, gpieces.rs)
            if ln.is_none() && !(bx && self.players[i].gj.jump.bl > 0) && !wj_lock {
                let (g_max, g_accel) = { let gr = self.grav.as_ref().unwrap(); (gr.max, gr.accel) };
                let top = nm_run * (max / g_max);
                let k = (accel / g_accel).min(1.6).max(0.15);
                let go = (if nim_ground { nm_accel } else { nm_air_accel }) * k * sim::DT;
                let halt = (if nim_ground { nm_stop } else { nm_air_stop }) * k * sim::DT;
                if dx != 0.0 {
                    let along = vx * dx;
                    if along < 0.0 {
                        vx += dx * (-along).min(halt) + dx * go;
                    } else if along < top {
                        vx = dx * top.min(along + go);
                    } else {
                        vx = dx * top.max(along - nm_air_stop * sim::DT);
                    }
                } else if vx != 0.0 {
                    // (feel 9, slope-roll: Nimble's and Box's brake with no key is off on a sloped floor, as the usual
                    // style's ground brake)
                    let (keep_brake, _, up_brake, _) = super::gravfeel::slope_parts();
                    let on_slope = nim_ground && self.grav.as_ref().unwrap().feel9 && !super::gravfeel::slope_off() && !keep_brake && !(up_brake && vy * f < 0.0) && self.floor_slope(h, f).is_some();
                    if !on_slope {
                        vx -= sign(vx) * vx.abs().min(halt);
                    }
                }
            }
        }
        // Wall jump: the side of a wall it touches in the air (as Wall Jump and Box read it); on the ground, the side of
        // one it touches (a fast hit's grace, walljump.rs FAST)
        let mut wall_s = 0.0;
        let mut wall_g = 0.0;
        if wj {
            let gr = if nim { nim_ground } else { self.is_grounded(h, f) };
            if !gr {
                wall_s = if bx { box_side } else { self.wall_side_of(h) };
            } else if !bx {
                wall_g = self.wall_side_of(h);
            }
        }
        // Jet Burst: up at jetSpeed at least, ending any Ground Pound
        if jet {
            if vy * f > -JET_SPEED {
                vy = -f * JET_SPEED;
            }
            let p = &mut self.players[i];
            p.gj.jet = p.gj.jet.saturating_sub(1);
            p.dash_cd = JET_COOLDOWN;
            p.gj.pounding = 0;
            p.gj.jump.rising = false;
            self.gp_fx(i, "jet");
        }
        // (in a ball pit, pit.rs)
        let (bpx, bpy) = (self.sim.body(h).px, self.sim.body(h).py);
        // (the pit is the ground's: a ball up on a layer is never in it, pitHere's !floorOf)
        let in_pit = self.floor_of(i) == 0 && self.in_pit(bpx, bpy);
        // (sand that holds you up is ground too, gwet.rs)
        // (riding a free rail counts as ground for jumping off it: pieces.ts onObjRail)
        let on_rail = f > 0.0 && self.pieces.as_ref().and_then(|p| p.ob.as_ref()).map_or(false, |ix| { let b = self.sim.body(h); super::gpieces::on_obj_rail(ix, b.px, b.py, self.radius_of(i), self.floor_of(i) as i64) });
        let grounded = self.is_grounded(h, f) || on_rail || sd >= 0.5;
        let side = if self.players[i].gj.gp & GP_WALL != 0 && !grounded { self.wall_side_of(h) } else { 0.0 };
        let gpw = self.players[i].gj.gp;
        let pounding = self.players[i].gj.pounding;
        let mut jumped = false;
        let mut fx: Option<&'static str> = None;
        let mut pound_start = false;
        let mut cnt = [0u64; 8];
        let mut wjc = [0u64; 3];
        if grip.is_some() {
            cnt[3] += 1;
        }
        // (the page's predictor steps other balls with no JumpState, as applyInput with none: predict_grav.rs)
        let no_jump = self.pred_no_jump(i);
        let mut landed = false;
        'jump: {
            if no_jump {
                break 'jump;
            }
            let j = &mut self.players[i].gj.jump;
            if j.cooldown > 0 {
                j.cooldown -= 1;
            }
            // (a ball pit gives your air jump back: jump again and again to swim up through it, pit.rs)
            if in_pit {
                j.give_air();
            }
            if grounded {
                j.give_air();
            }
            if grip.is_some() {
                j.give_air();
            }
            j.gripping = grip.is_some();
            let press = jy < 0.0 && !j.up;
            if gpw & GP_TRIPLE == 0 {
                j.tri = 0;
            } else if grounded || grip.is_some() {
                j.tri = TRIPLE_AIR - if air_jump && !nim { 1 } else { 0 };
            }
            // (with wall jump the powerup is a Wall stick, walljump.rs)
            if gpw & GP_WALL != 0 && !wj {
                if side != 0.0 {
                    j.ws = side as i64;
                    j.wt = WALL_GRACE;
                } else if j.wt > 0 {
                    j.wt = if grounded { 0 } else { j.wt - 1 };
                }
            } else {
                j.wt = 0;
            }
            let wall_n = if gpw & GP_WALL != 0 && !wj && press && !grounded && grip.is_none() && j.cooldown == 0 && pounding == 0 && j.wt > 0 { j.ws } else { 0 };
            // classic gravity's landings (GRAV_FEEL; not Nimble's)
            let classic = !nim;
            let mut footing = grounded;
            if classic {
                if grounded && !j.rising && vy * f > -FEEL_STICK {
                    if j.af >= FEEL_AIRBORNE {
                        j.lw = FEEL_COYOTE;
                        landed = true;
                    }
                    j.coy = FEEL_COYOTE;
                    j.af = 0;
                } else {
                    j.af += 1;
                    if j.coy > 0 {
                        j.coy -= 1;
                    }
                }
                footing = (grounded && vy * f > -FEEL_STICK) || (j.coy > 0 && !j.rising);
                // (feel 2: on the floor the ground jump is in hand till a jump, a kick or a spring takes you up, so a
                // roll off a ledge keeps it past coyote time)
                if fv2 && footing {
                    j.gn = true;
                }
                if press {
                    j.jb = FEEL_BUFFER + 1;
                }
                if j.lw > 0 {
                    j.lw -= 1;
                    if !j.rising && vy * f < 0.0 && vy * f > -FEEL_STICK {
                        vy = 0.0;
                        cnt[4] += 1;
                    }
                }
            }
            // Box movement: the wall it touches in the air counts for wallGrace ticks after; a fresh up kicks off it
            // (unless a ground jump still works: coyote time)
            let box_wall_n = if bx { boxy::box_wall(j, box_side, grounded, press, grip.is_some(), pounding != 0) } else { 0 };
            // Wall jump: a wall pressed into in the air counts for GRACE ticks after; a fresh up then kicks off it, unless
            // a ground jump still works. A wall touched in the air gives the jumps back as landing does (the air jump,
            // Triple Jump's), so the same wall may be kicked off again and again (walljump.rs refresh; the first rule: no
            // jumps back, and without the Wall stick a kick needs the other side's wall or a landing since the last)
            let wj_refresh = walljump::refresh();
            let mut wj_n = 0;
            if wj {
                if grounded || grip.is_some() {
                    j.rk = 0;
                    j.rs = 0;
                }
                if wj_refresh && wall_s != 0.0 {
                    j.give_air();
                    if gpw & GP_TRIPLE != 0 {
                        j.tri = TRIPLE_AIR - if air_jump && !nim { 1 } else { 0 };
                    }
                }
                // (a wall hit at FAST or more with the key toward it, on the ground or in the air: rw twice its side, and
                // within GRACE ticks it kicks even where a ground jump works. On the ground the grace counts from the hit,
                // touching or not; in the air it holds while touching and a ground jump still works (the hop off the
                // floor a hit gives), else it is the plain grace. With no grace rw is the side the ball ran toward at FAST
                // or more, below)
                // (feel 5: whatever the keys, so a wall touched with no key, or pressing away, kicks the same, GRACE ticks
                // from the last touch. Before: only ticks with the key toward the wall; a ball with no key bounces off in
                // a tick or two and never counted)
                let hit = if wall_s != 0.0 { wall_s } else { wall_g } as i64;
                let ground_jump = if nim { j.coyote > 0 } else { footing };
                // (feel 8, wall-kick-key: only ticks with the key toward the wall count again, as before feel 5, so a kick
                // needs that key within GRACE ticks before the press or on it; pressing away or no key on the press itself
                // is fine. A test's KICK_AT_PRESS_TRY: the key on the press tick only, the clip page's other option)
                let at_press = fv8 && walljump::kick_at_press();
                let any_key = fv5 && (!fv8 || at_press);
                let grace = walljump::GRACE;
                if hit != 0 && (any_key || dx == hit as f64) && j.rt == 0 && j.rw == hit {
                    j.rw = 2 * hit;
                    j.rt = grace;
                } else if hit != 0 && (any_key || dx == hit as f64) && j.rt > 0 && j.rw == 2 * hit {
                    if wall_s == 0.0 {
                        j.rt -= 1;
                    } else {
                        j.rw = if ground_jump { 2 } else { 1 } * hit;
                        j.rt = grace;
                    }
                } else if wall_s != 0.0 && (any_key || dx == wall_s) {
                    j.rw = wall_s as i64;
                    j.rt = grace;
                } else if j.rt > 0 {
                    j.rt = if grounded && j.rw.abs() != 2 { 0 } else { j.rt - 1 };
                }
                if j.rl > 0 {
                    j.rl = if grounded { 0 } else { j.rl - 1 };
                }
                // (feel 8: with no such tick in the grace the press falls through to an ordinary jump, straight up beside
                // the wall; the jumps a touch gives back are as before. KICK_AT_PRESS_TRY: the key on this tick instead)
                let toward = !at_press || dx == j.rw.signum() as f64;
                if !bx && press && grip.is_none() && j.cooldown == 0 && pounding == 0 && j.rt > 0 && (j.rw.abs() == 2 || (!grounded && !ground_jump)) && (wj_refresh || gpw & GP_WALL != 0 || j.rw.signum() != j.rk) && toward {
                    wj_n = j.rw.signum();
                }
            }
            if let Some(gp) = grip.filter(|gp| press && j.cooldown == 0 && gp.nx.abs() > 0.5) {
                // a wall jump: up and away from the wall, and the wall lets go for a moment (feel 2: a faster way
                // out or up is kept)
                (vx, vy) = if fv2 { super::gravfeel::kick_keep(-sign(gp.nx), wj_side, wj_speed, vx, vy, f) } else { (-sign(gp.nx) * wj_side, -f * wj_speed) };
                j.gn = false;
                j.cooldown = 12;
                j.rising = true;
                j.gripping = false;
                grip = None;
                jumped = true;
                cnt[2] += 1;
            } else if wall_n != 0 {
                // Wall Jump: off the wall you touch, as off a sticky wall
                j.wt = 0;
                (vx, vy) = if fv2 { super::gravfeel::kick_keep(-(wall_n as f64), wj_side, wj_speed, vx, vy, f) } else { (-(wall_n as f64) * wj_side, -f * wj_speed) };
                j.gn = false;
                j.cooldown = 12;
                j.rising = true;
                jumped = true;
                fx = Some("wall");
            } else if box_wall_n != 0 {
                (vx, vy) = boxy::box_wall_jump(j, box_wall_n, (g * gk).abs(), f);
                jumped = true;
            } else if wj_n != 0 {
                // a wall jump: away from the wall and up HIGH tiles, held like a jump; pressing back toward it rests
                let gg = (g * gk).abs();
                (vx, vy) = if fv2_any { super::gravfeel::kick_keep(-(wj_n as f64), walljump::KICK, (2.0 * gg * walljump::HIGH).sqrt(), vx, vy, f) } else { (-(wj_n as f64) * walljump::KICK, -f * (2.0 * gg * walljump::HIGH).sqrt()) };
                j.gn = false;
                j.rt = 0;
                j.rl = walljump::LOCK;
                j.rd = wj_n;
                j.rk = wj_n;
                j.buf = 0;
                // (and a kick gives the jumps back, a wall left a few ticks ago included)
                if wj_refresh {
                    j.give_air();
                    if gpw & GP_TRIPLE != 0 {
                        j.tri = TRIPLE_AIR - if air_jump && !nim { 1 } else { 0 };
                    }
                }
                j.cooldown = walljump::COOLDOWN;
                j.rising = true;
                jumped = true;
                fx = Some("wall");
                wjc[0] += 1;
            } else if nim {
                // Nimble: coyote time and jump buffering, a fresh press each jump; heights in tiles at any gravity
                if grounded && !j.rising {
                    j.coyote = nm_coyote;
                } else if j.coyote > 0 {
                    j.coyote -= 1;
                }
                if press {
                    j.buf = nm_buffer;
                } else if j.buf > 0 {
                    j.buf -= 1;
                }
                if j.buf > 0 && j.coyote > 0 && j.cooldown == 0 {
                    // (Box: less speed for the float at the top, so a held jump still tops out at BOXY.high)
                    vy = if bx { -f * boxy::jump_v((g * gk).abs(), nm_high) } else { -f * (2.0 * (g * gk).abs() * nm_high).sqrt() } * soft;
                    j.coyote = 0;
                    j.buf = 0;
                    j.cooldown = nm_cooldown;
                    j.rising = true;
                    jumped = true;
                    cnt[0] += 1;
                } else if press && j.coyote <= 0 && j.tri > 0 && j.cooldown == 0 {
                    // Triple Jump in the air: a little lower than a full jump
                    vy = -f * (2.0 * (g * gk).abs() * nm_high * TRIPLE_HIGH).sqrt();
                    j.tri -= 1;
                    j.buf = 0;
                    j.cooldown = nm_cooldown;
                    j.rising = true;
                    jumped = true;
                    fx = Some("air");
                    cnt[1] += 1;
                }
            } else if (classic && (jy < 0.0 || j.jb > 0)) && j.cooldown == 0 && footing && jn != Some(0) {
                // (feel 2: a faster rise is kept, and isn't the jump's to cut short)
                let up = -vy * f;
                vy = if fv2 { -f * (jump_speed * soft).max(up) } else { -f * jump_speed * soft };
                j.cooldown = 12;
                j.rising = !fv2 || up < jump_speed * soft;
                j.gn = false;
                jumped = true;
                cnt[0] += 1;
            } else if fv2 && press && !footing && j.gn && jn != Some(0) {
                // feel 2: off a ledge with no jump, the ground jump still in hand: a full jump, the air jump kept
                let up = -vy * f;
                if up < jump_speed * soft {
                    vy = -f * jump_speed * soft;
                    j.rising = true;
                    j.gn = false;
                    jumped = true;
                    cnt[0] += 1;
                }
            } else if fv2 && press && !footing && ((air_jump && j.air && jn.map_or(true, |n| count_air_left(n, j.an) != Some(0))) || j.tri > 0) && -vy * f >= air_jump_speed {
                // feel 2: rising faster than the air jump would send you: the press does nothing and the jump is kept
            } else if press && !footing && ((air_jump && j.air && jn.map_or(true, |n| count_air_left(n, j.an) != Some(0))) || j.tri > 0) {
                // the air jump, then Triple Jump's: a full jump's speed up from wherever you are, or a faster rise kept
                vy = -f * air_jump_speed.max(-vy * f);
                if air_jump && j.air && jn.map_or(true, |n| count_air_left(n, j.an) != Some(0)) {
                    // (grav-jumps: one of the map's air jumps used; the air jump stays while any is left)
                    if let Some(n) = jn {
                        j.an += 1;
                        j.air = count_air_left(n, j.an) != Some(0);
                    } else {
                        j.air = false;
                    }
                } else {
                    j.tri -= 1;
                    fx = Some("air");
                }
                j.rising = true;
                jumped = true;
                cnt[1] += 1;
            }
            // a jump done uses up the waiting press and the floor's grace
            if classic {
                if jumped {
                    j.jb = 0;
                    j.coy = 0;
                    j.lw = 0;
                } else if !press && j.jb > 0 {
                    j.jb -= 1;
                }
            }
            // (Wall jump with no grace: the side it was running toward at FAST or more this tick, for a hit next tick)
            if wj && !bx && j.rt == 0 {
                j.rw = if v0x >= walljump::FAST { 1 } else if v0x <= -walljump::FAST { -1 } else { 0 };
            }
            // let go while still rising fast and the jump ends early (Nimble: you keep a hop's speed)
            if j.rising {
                let cut = if nim { (2.0 * (g * gk).abs() * nm_hop).sqrt() } else { jump_cut };
                if vy * f >= 0.0 {
                    j.rising = false;
                } else if jy >= 0.0 && vy * f < -cut {
                    vy = -f * cut;
                    j.rising = false;
                    cnt[5] += 1;
                }
            }
            j.up = jy < 0.0;
            // (grav-jumps: the air jump is there only while the map's count leaves one, so a 0 or 1 jump map shows none)
            if let Some(n) = jn {
                if count_air_left(n, j.an) == Some(0) {
                    j.air = false;
                }
            }
            // Ground Pound: a fresh down in the air slams you down
            if gpw & GP_POUND != 0 && jy > 0.0 && !j.dn && !grounded && grip.is_none() && pounding == 0 && wq.is_none() {
                pound_start = true;
                j.rising = false;
                cnt[7] += 1;
            }
            j.dn = jy > 0.0;
        }
        if let Some(k) = fx {
            self.gp_fx(i, k);
        }
        if pound_start {
            self.players[i].gj.pounding = f as i32;
        }
        // a Ground Pound under way: straight down at poundSpeed, no steering (poundLand ends it on landing)
        let pounding = self.players[i].gj.pounding;
        if pounding != 0 {
            let pd = pounding as f64;
            if vy * pd < POUND_SPEED {
                vy = pd * POUND_SPEED;
            }
            vx = if pound_start { v0x * POUND_KEEP } else { v0x };
        }
        // (feel 4, gravfeel.rs FAST_FALL: in the air the fall key held pulls FAST_FALL times gravity, rising or falling,
        // in place of the push below and FALL_MUL; the extra only up to FF_MAX falling, then FALL_MUL's as without it)
        let ff = ff_key && !grounded && grip.is_none() && pounding == 0 && wq.is_none() && sq.is_none() && !in_pit;
        let ffa = ff && vy * f < super::gravfeel::FF_MAX;
        if ffa {
            vy = f * (vy * f + (g * gk).abs() * (super::gravfeel::fast_fall() - 1.0) * sim::DT).min(super::gravfeel::FF_MAX);
        }
        // (feel 2: a fall with the jump key let go pulls a little harder than the rise, gravfeel.rs FALL_MUL; held, the
        // arc and its reach are as before)
        if fv2 && !ffa && !grounded && jy >= 0.0 && vy * f > 0.0 && grip.is_none() && pounding == 0 && wq.is_none() && sq.is_none() && !in_pit {
            vy += f * (g * gk).abs() * (super::gravfeel::FALL_MUL - 1.0) * sim::DT;
        }
        let rising = self.players[i].gj.jump.rising;
        // Glide: holding up while falling, the fall eases off and you steer farther
        if gpw & GP_GLIDE != 0 && !ff && jy < 0.0 && !rising && pounding == 0 && grip.is_none() && wq.is_none() && vy * f > GLIDE_FALL {
            vy = f * GLIDE_FALL.max(vy * f - GLIDE_BRAKE * sim::DT);
            cnt[6] += 1;
            let top = max * GLIDE_MAX;
            if dx != 0.0 && vx * dx < top {
                vx += dx * (GLIDE_ACCEL * sim::DT).min(top - vx * dx);
            }
        }
        self.players[i].gj.anchor = grip.map_or(false, |g| g.hold);
        if let Some(gp) = grip {
            // gravity mostly or wholly cancelled, and a press into the wall so an underside holds you too
            let gy = g * gk;
            let ga = gy.abs();
            if gp.hold || vy * f > 0.0 {
                vy -= gy * (if gp.hold { 1.0 } else { 1.0 - grip_gravity }) * sim::DT;
            }
            vx += gp.nx * ga * grip_stick * sim::DT;
            vy += gp.ny * ga * grip_stick * sim::DT;
            if gp.hold && gp.nx.abs() > 0.5 {
                vy = -gy * sim::DT;
                self.sim.set_angular_velocity(h, 0.0);
            } else if !gp.hold && vy * f > grip_slide_max {
                vy = f * grip_slide_max;
            }
        }
        if jy > 0.0 && !ff && vy * f < max * 1.6 {
            vy += f * step;
        }
        // water: it floats you and you swim, up with your top out jumps out; sand, unless rising: it holds you up (gwet.rs)
        if let Some(q) = wq {
            let gw = &self.grav.as_ref().unwrap().wet;
            let mut none = JumpState { cooldown: 1, ..Default::default() };
            let (v, out) = gwet::water_swim(gw, q, if no_jump { &mut none } else { &mut self.players[i].gj.jump }, vy, g * gk, f, jy, jump_speed);
            vy = v;
            jumped |= out;
        }
        let rising = self.players[i].gj.jump.rising;
        if let Some(q) = sq.filter(|_| !rising) {
            vy = gwet::sand_hold(&self.grav.as_ref().unwrap().wet, q, vy, g * gk, f);
        }
        // a ball pit: up swims you up through the pit balls, down dives, and either way they part round you this step;
        // at its top up jumps you out (pit.rs)
        if jy != 0.0 && in_pit {
            self.sim.pit_pass.push(h);
            let top_out = !self.in_pit(bpx, bpy - f * 0.6);
            let gw = &self.grav.as_ref().unwrap().wet;
            let mut none = JumpState { cooldown: 1, ..Default::default() };
            let (v, out) = gwet::pit_swim(gw, if no_jump { &mut none } else { &mut self.players[i].gj.jump }, vy, g * gk, f, jy, top_out, jump_speed);
            vy = v;
            jumped |= out;
        }
        let rising = self.players[i].gj.jump.rising;
        if nim {
            // Nimble: falling pulls harder up to a top falling speed; on the ground the ball rolls with its speed
            if vy * f > 0.0 && grip.is_none() && pounding == 0 && wq.is_none() && sq.is_none() {
                vy += f * (g * gk).abs() * (nm_fall_mul - 1.0) * sim::DT;
                if vy * f > nm_max_fall {
                    vy = f * nm_max_fall;
                }
            }
            // (Box: a little float at the top of a held jump, and a wall slide; a box never turns)
            if bx && grip.is_none() && pounding == 0 && wq.is_none() && sq.is_none() {
                vy = boxy::box_fall(vy, (g * gk).abs(), f, jy < 0.0, nim_ground, box_side, keys);
            }
            if nim_ground && !rising && !bx {
                let r = self.radius_of(i);
                self.sim.set_angular_velocity(h, (f * vx) / r);
            }
        }
        // Wall jump (walljump.rs): pressing into a wall in the air, a slide no faster than SLIDE; with the Wall stick
        // (the Wall Jump powerup) a hang, up to STICK_MAX ticks between landings (Box movement slides its own way)
        if wall_s != 0.0 && dx == wall_s && grip.is_none() && wq.is_none() && sq.is_none() && pounding == 0 {
            let j = &mut self.players[i].gj.jump;
            if gpw & GP_WALL != 0 && !no_jump && !j.rising && j.rs < walljump::STICK_MAX {
                vy = -g * gk * sim::DT;
                j.rs += 1;
                self.sim.set_angular_velocity(h, 0.0);
                wjc[1] += 1;
            } else if !bx && vy * f > walljump::SLIDE {
                vy = f * walljump::SLIDE;
                wjc[2] += 1;
            }
        }
        // magnet walls (gpieces.rs): pulled toward the nearest face in reach, unless pressing away from it
        if self.pieces.as_ref().map_or(false, |p| p.mag.is_some()) {
            (vx, vy) = self.magnet_pull(i, dx, dy, (g * gk).abs(), vx, vy);
        }
        // free magnet blocks (freeobjs.rs), the same pull, on the ball's own layer (physics.ts objMagnetNear's
        // floorOf(pw.layer): a multi-layer map's, custom-layer-grav-objects)
        if let Some(m) = self.sim.magnets.as_ref() {
            let b = self.sim.body(h);
            (vx, vy) = m.pull_g(b.px, b.py, self.radius_of(i), self.players[i].pw.fl.floor, dx, dy, vx, vy, (g * gk).abs(), crate::sim::DT);
        }
        // water and sand hold back anything faster than you swim or roll there (gwet.rs)
        if !rising && (wq.is_some() || sq.is_some()) {
            (vx, vy) = gwet::wet_surge(&self.grav.as_ref().unwrap().wet, wq, sq, vx, vy, max);
        }
        // slowed: speed over the slowed top bleeds off, sideways only
        if slowed && !rising {
            let cut = POWER_SLOW_BLEED * sim::DT;
            if vx.abs() > max {
                vx -= sign(vx) * cut.min(vx.abs() - max);
            }
        }
        // Brakes: holding the action key slows you hard, sideways only on a gravity map
        if brake {
            let sp = vx.abs();
            if sp > 1e-6 {
                vx *= (sp - BRAKE_DECEL * sim::DT).max(0.0) / sp;
            }
        }
        if let Some(g) = self.grav.as_mut() {
            for (a, b) in g.counts.iter_mut().zip(cnt) {
                *a += b;
            }
            for (a, b) in g.wj_counts.iter_mut().zip(wjc) {
                *a += b;
            }
        }
        // (feel 2: on a plain floor the ball rolls with its speed, so the floor takes none of a push or a landing, and
        // with no key it brakes; in the air touching nothing it spins as it would roll, so it lands rolling)
        let mut same_drag = false;
        if fv2 && plain && grip.is_none() && pounding == 0 && ln.is_none() && !self.players[i].gj.anchor {
            let r = self.radius_of(i);
            let floor = grounded && self.plain_floor(h, f);
            // (feel 3, gravfeel.rs HOP: a landing adds no speed over the top: the floor's grip moved some spin into the
            // speed; taken back, down to the top speed, as the roll the ball's turn about the floor gives)
            if floor && landed && self.grav.as_ref().unwrap().feel3 && vx.abs() > max {
                let u = (2.0 * vx + f * self.sim.body(h).w * r) / 3.0;
                if u * vx > 0.0 && u.abs() < vx.abs() {
                    vx = sign(vx) * u.abs().max(max);
                }
            }
            // (feel 9, slope-roll: on a sloped floor no brake with no key, and the spin from the speed along the slope)
            let slope = if floor && self.grav.as_ref().unwrap().feel9 && !super::gravfeel::slope_off() { self.floor_slope(h, f) } else { None };
            let (keep_brake, keep_spin, up_brake, _) = super::gravfeel::slope_parts();
            if !jumped && floor {
                if dx == 0.0 && !brake && vx != 0.0 && (slope.is_none() || keep_brake || (up_brake && vy * f < 0.0)) {
                    vx -= sign(vx) * vx.abs().min(super::gravfeel::GROUND_STOP * sim::DT);
                }
                match slope {
                    Some((nx, ny)) if !keep_spin => {
                        let vt = (vx * ny - vy * nx).abs();
                        self.sim.set_angular_velocity(h, (f * sign(vx) * vt) / r);
                    }
                    _ => self.sim.set_angular_velocity(h, (f * vx) / r),
                }
            } else if !grounded && !self.touching_any(h) {
                self.sim.set_angular_velocity(h, (f * vx) / r);
                same_drag = true;
            }
            same_drag |= floor;
        }
        // (feel 3, gravfeel.rs HOP: on a plain floor the spin drags as the speed does, so rolling runs as the air)
        if fv2 && self.grav.as_ref().unwrap().feel3 {
            let ang = if same_drag { self.sim.bodies[h as usize].damping } else { self.ang_damping_of(h) };
            unsafe { crate::tb2::tb_body_set_damping(h, self.sim.bodies[h as usize].damping as f32, ang as f32) };
        }
        // (feel 9, slope-roll: going down a slope, the way is noted; at its foot, after the step, the speed is turned along
        // the flatter floor, not lost in the corner (foot_after); every gravity style)
        self.players[i].gj.foot = if !jumped && self.grav.as_ref().unwrap().feel9 && !super::gravfeel::slope_off() && !super::gravfeel::slope_parts().3 { self.slope_way(h, f, vx, vy).map(|(a, b)| (a, b, f)) } else { None };
        // (the rail flags for the pieces before the step: gpieces.rs, sim.rs)
        self.players[i].gj.jumped = jumped;
        self.players[i].gj.drop = dy > 0.0;
        if vx != v0x || vy != v0y {
            self.sim.set_velocity(h, vx, vy);
        }
    }
    /// physics.ts poundLand, after the step: a Ground Pound whose fall was stopped lands; every other ball near is shoved
    /// away and up (the egg and the big balls by an impulse), and the moment is kept
    /// slope-roll's foot after the step (feel 9, gravfeel.rs foot_after): each ball the input saw going down a slope
    pub(crate) fn slope_foot_after(&mut self) {
        for i in 0..self.players.len() {
            let Some((wx, wy, f)) = self.players[i].gj.foot.take() else { continue };
            let h = self.players[i].h;
            if h < 0 || !self.players[i].alive {
                continue;
            }
            if let Some((vx, vy)) = self.foot_after(h, f, (wx, wy)) {
                self.sim.set_velocity(h, vx, vy);
            }
        }
    }
    pub(crate) fn pound_land(&mut self) {
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        for &k in &order {
            let p = &self.players[k];
            if p.gj.pounding == 0 || !p.alive {
                continue;
            }
            let h = p.h;
            let dir = p.gj.pounding as f64;
            if self.sim.body(h).vy * dir > POUND_SPEED * 0.5 && p.frozen == 0 && p.stun == 0 {
                continue;
            }
            self.players[k].gj.pounding = 0;
            if self.players[k].frozen > 0 || self.players[k].stun > 0 {
                continue;
            }
            let (cx, cy) = (self.sim.body(h).px, self.sim.body(h).py);
            let r = POUND_RADIUS;
            // (every other moving body, newest first: the balls, then the egg and the mars balls and Rally's)
            for &o in &order {
                if o == k {
                    continue;
                }
                let q = &self.players[o];
                // (physics.ts airborne: a ball off the floor of an arena with a ceiling is still pounded, rust-gaps-10)
                // (a multi-layer map: only balls on the pounder's floor, layersMeet: layers.rs)
                if !q.alive || q.frozen > 0 || self.airborne(o) || q.pw.cn.can != 0 || !self.floors_meet(o, k) {
                    continue;
                }
                let oh = q.h;
                let (ox, oy) = (self.sim.body(oh).px, self.sim.body(oh).py);
                let (dx, dy) = (ox - cx, oy - cy);
                let d = js_hypot(dx, dy);
                if d >= r {
                    continue;
                }
                let kk = POUND_IMPULSE * (1.0 - d / r);
                let (ux, uy) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -dir) };
                let (ix, iy) = (ux * kk, uy * kk - dir * POUND_LIFT * (1.0 - d / r));
                let (vx, vy) = (self.sim.body(oh).vx, self.sim.body(oh).vy);
                self.sim.set_velocity(oh, vx + ix, vy + iy);
            }
            // (a ball pit's balls get it as an impulse of 0.6 of their mass, pit.rs)
            if let Some(pw) = self.pit.as_ref() {
                let (balls, m) = (pw.balls.clone(), pw.mass);
                for oh in balls {
                    let b = self.sim.body(oh);
                    let (ox, oy) = (b.px, b.py);
                    let (dx, dy) = (ox - cx, oy - cy);
                    let d = js_hypot(dx, dy);
                    if !b.active || d >= r {
                        continue;
                    }
                    let kk = POUND_IMPULSE * (1.0 - d / r);
                    let (ux, uy) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -dir) };
                    let (ix, iy) = (ux * kk, uy * kk - dir * POUND_LIFT * (1.0 - d / r));
                    self.sim.apply_impulse(oh, ix * m * 0.6, iy * m * 0.6, ox, oy);
                }
            }
            // (and the props, crates and cannonballs: the same, as an impulse of 0.6 of their mass, contraptions.rs)
            for (oh, m) in self.ct_dyn_bodies() {
                let b = self.sim.body(oh);
                let (ox, oy) = (b.px, b.py);
                let (dx, dy) = (ox - cx, oy - cy);
                let d = js_hypot(dx, dy);
                if !b.active || !b.dynamic || d >= r {
                    continue;
                }
                let kk = POUND_IMPULSE * (1.0 - d / r);
                let (ux, uy) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -dir) };
                let (ix, iy) = (ux * kk, uy * kk - dir * POUND_LIFT * (1.0 - d / r));
                self.sim.apply_impulse(oh, ix * m * 0.6, iy * m * 0.6, ox, oy);
            }
            // (the egg, the mars balls and Rally's big ball: bodies with no ball power, so the same as an impulse of 0.6 of
            // their mass, physics.ts poundLand's `else`)
            let others: Vec<(i32, f64)> = self.eggs.egg.iter().map(|e| (e.h, e.mass)).chain(self.mars.iter().map(|m| (m.h, m.mass))).chain(self.rally.puck.iter().map(|p| (p.h, p.mass))).collect();
            for (oh, m) in others {
                let b = self.sim.body(oh);
                let (ox, oy) = (b.px, b.py);
                let (dx, dy) = (ox - cx, oy - cy);
                let d = js_hypot(dx, dy);
                if !b.active || !b.dynamic || d >= r {
                    continue;
                }
                let kk = POUND_IMPULSE * (1.0 - d / r);
                let (ux, uy) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -dir) };
                let (ix, iy) = (ux * kk, uy * kk - dir * POUND_LIFT * (1.0 - d / r));
                self.sim.apply_impulse(oh, ix * m * 0.6, iy * m * 0.6, ox, oy);
            }
            let id = self.players[k].id;
            if let Some(g) = self.grav.as_mut() {
                g.fx.push((id, "pound", cx, cy));
            }
        }
    }
    /// room.ts after the step: the gravity powerups' moments, everyone told (gpDone)
    pub(crate) fn grav_events(&mut self) {
        let Some(g) = self.grav.as_mut() else { return };
        let fx = std::mem::take(&mut g.fx);
        self.pred_gp_fx(&fx);
        let r2 = |v: f64| js_round(v * 100.0) / 100.0;
        for (id, what, x, y) in fx {
            self.events.push(Event::Gpu { id, what, x: r2(x), y: r2(y) });
            // (a pound breaks the crumbling floor under it at once, traps.rs; on the pounder's floor, floorOfBody:
            // custom-layer-grav-hazards)
            if let Some(i) = self.idx(id).filter(|&i| what == "pound" && self.players[i].h >= 0) {
                let (r, l) = (self.radius_of(i), self.floor_of(i) as i64);
                self.crumble_smash(x, y, r, l);
            }
        }
    }
    /// the snapshot's gravity powerups for a live ball (room.ts broadcastTick: gpWire of the ones held, Jet Burst's
    /// charges, a pound under way and Triple Jump's air jumps left, with classic gravity's air jump while it's there);
    /// 0 none
    pub(crate) fn gp_wire(&self, i: usize) -> u16 {
        let p = &self.players[i];
        let b = &p.gj;
        // (on any map, as room.ts broadcastTick: a top-down ball given one in a sandbox shows it)
        if !p.alive || (b.gp == 0 && b.jet == 0 && b.pounding == 0) {
            return 0;
        }
        let nim = self.grav.as_ref().map_or(false, |g| g.nimble) || self.boxy_now();
        let jn = if nim { None } else { self.grav.as_ref().and_then(|g| g.jumps) };
        let own = match jn {
            // (grav-jumps: the map's air jumps left, no limit shown as 3)
            Some(n) if b.jump.air => count_air_left(n, b.jump.an).unwrap_or(3),
            Some(_) => 0,
            None => if b.jump.air && self.air_jump_on() { 1 } else { 0 },
        };
        let air_left = b.jump.tri + if b.gp & GP_TRIPLE != 0 && !nim { own } else { 0 };
        let w = (b.gp & 15) | if b.pounding != 0 { 16 } else { 0 } | if b.pounding < 0 { 512 } else { 0 } | ((b.jet.min(3) & 3) << 5) | (((air_left.clamp(0, 3)) as u32 & 3) << 7);
        w as u16
    }
    /// room.ts pickSpawn on a gravity map: the spawn's middle, give or take 0.05 sideways
    pub(crate) fn grav_spot(&mut self, cx: f64, cy: f64) -> (f64, f64) {
        (cx + (self.random() - 0.5) * 0.1, cy)
    }
}
