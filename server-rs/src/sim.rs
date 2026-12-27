//! The room's physics side, ported from src/shared/b2/world.ts (B3World: the contact book-keeping and pre-solve, the
//! bodies' cached state) and the plain-map path of src/shared/physics.ts (applyInput's top-down movement, the pre-solve
//! listener's ball-ball and plain-wall rules). JS numbers are f64 here, and every value crosses into the physics module
//! as f32 exactly where the TypeScript does, so the native module sees the same bits as tb2.wasm.
//! PROTOTYPE: only what a plain top-down map uses (walls, floor, flags, spawns). Anything else is not ported.
use crate::tb2::{self, Hooks, PS_ENABLE, PS_FRICTION, PS_KEEP_SPEC, PS_NO_WARM, PS_RESTITUTION, PS_RIGID};
use serde_json::Value;
use std::collections::HashMap;

pub const DT: f64 = 1.0 / 60.0;
pub const KEY_UP: u32 = 1;
pub const KEY_DOWN: u32 = 2;
pub const KEY_LEFT: u32 = 4;
pub const KEY_RIGHT: u32 = 8;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Ball,
    Wall,
    Other,
}

#[derive(Clone, Debug)]
pub struct ShapeInfo {
    pub body: i32,
    pub kind: Kind,
    pub ball_id: u8,
    pub friction: f64,
    pub restitution: f64,
    pub sensor: bool,
    pub fast: bool,
    pub round: bool,
    pub circle: bool,
    pub edge: Option<[f64; 10]>,
    /// a circle's radius (every circle here is a ball's, about its body's origin), a polygon's vertices
    pub radius: f64,
    pub poly: Option<Vec<(f64, f64)>>,
}

#[derive(Clone, Debug, Default)]
pub struct Body {
    pub h: i32,
    pub dynamic: bool,
    /// a kinematic body (the hazards' movers, traps.rs): while stepping its place is its speed's sum in doubles
    pub kin: bool,
    pub stat: bool,
    pub bullet: bool,
    pub px: f64,
    pub py: f64,
    pub angle: f64,
    pub vx: f64,
    pub vy: f64,
    pub w: f64,
    pub damping: f64,
    pub active: bool,
    #[cfg(all(feature = "space", floor_only))]
    /// in the air on the 3D engine (engine/, the Jump 3D rule): its floor body is disabled and the Space owns its
    /// motion, so a velocity set here is the keys' wish only (the engine reads it as air control), never the floor's
    pub air3d: bool,
}

#[derive(Clone, Debug)]
pub struct Contact {
    /// made in this order (a body's contact list in B3World is newest first)
    pub made: u64,
    pub sa: i32,
    pub sb: i32,
    pub touching: bool,
    pub enabled: bool,
    pub seen: u64,
    pub toi_prev: bool,
    pub ghost: bool,
    pub friction: f64,
    pub restitution: f64,
    pub nx: f64,
    pub ny: f64,
    pub count: usize,
    pub px: [f64; 2],
    pub py: [f64; 2],
    pub sep: [f64; 2],
    /// a one-way wall's: whether the other body is passing (decided at the contact's first pre-solve, kept till its
    /// touch ends: physics.ts owPassing)
    pub ow: Option<bool>,
    /// B3Contact.imp: its normal impulses as the last post-solve read them (abilities.rs: kept while the facade's touch
    /// lasts, even through steps Box2D's own touch doesn't)
    pub imp: [f64; 2],
}

/// What happened to touches in a step, in the order the module reported them (begin-contact, end-contact).
#[derive(Clone, Copy, Debug)]
pub enum Touch {
    Begin(i32, i32),
}

pub struct Opt {
    pub dt: f64,
    pub substeps: i32,
    pub touch_end: f64,
    pub wall_damping_ratio: f64,
    pub slop: f64,
    /// physFixLive.ts CORNER_PASS and TOI_TOUCH as the recorded room had them (off before the corner fix)
    pub phys_fix: (bool, bool),
    /// B3Options.wireAngles: a shaped ball's angle put on the wire's step after every step (shapes.rs)
    pub wire_angles: bool,
    /// the world's restitution threshold (B3Options.restitutionThreshold): Box2D drops a contact's bounce below this
    /// speed in; a bouncy wall's soft bounce takes over there (bouncy-soft, softbounce.rs)
    pub thresh: f64,
}

pub struct Sim {
    pub w: i32,
    pub shapes: HVec<Option<ShapeInfo>>,
    pub bodies: HVec<Body>,
    pub moving: Vec<i32>,
    pub contacts: HashMap<i64, Contact>,
    /// the ray cast running now: its nearest hit's fraction and point, and whether there was one
    pub ray_best: (f64, f64, f64, bool),
    pub stamp: u64,
    pub opt: Opt,
    pub ball_restitution: f64,
    /// a Bounce ball's restitution by its body (physics.ts BallPower.bounce, powers.rs): it keeps its bounce off other
    /// balls too
    pub ball_bounce: HashMap<i32, f64>,
    /// physics.ts worldBallBounce: the game's own bounce between balls (abilities' bump: Knockout, Heavyweights), 0 none
    pub world_bounce: f64,
    /// ball-stand (gravity feel 6, ballstand.rs): on a gravity map two players' balls get the pre-solve's early hit, as a
    /// ball and a wall do
    pub ball_stand: bool,
    /// wall materials (map.ts ParsedMap.mat: '=' '~' '&' '$' and MapDef.wallMat; physics.ts's pre-solve): the map's
    /// tiles and each cell's material, set by Room::build on a map that has one
    pub mats: Option<Mats>,
    /// physics.ts Extras.bounced: what a bouncy wall pushed this step, its speed out capped after it
    pub bounced: Vec<i32>,
    /// bouncy-soft (softbounce.rs): this step's bouncy-wall hits slower than the world's restitution threshold, every
    /// bouncy-wall contact of this step (key), and the ones pressed (a push between them) in the last step
    pub soft: Vec<crate::room::softbounce::Soft>,
    pub soft_keys: Vec<(i64, i32)>,
    pub soft_pressed: Vec<i64>,
    /// bouncy-soft: each body's last soft bounce (body, step, and the normal out of the wall it left), for the
    /// streak's softer repeats
    pub soft_last: Vec<(i32, u64, f64, f64)>,
    /// rubber-soft (softbounce.rs): rubber walls, and moving bouncy and rubber walls, bounce a slow hit too. A server's
    /// room always (its phys has no rubberSoft); the page's predictor as its room says (RoomInfo.rs)
    pub rubber_soft: bool,
    /// bouncy-level (softbounce.rs): a bouncy wall's bounce over 1 only on a body's first hit of an approach, not on one
    /// coming straight back from a facing bouncy or rubber wall (level then). A server's room always (no bouncyLevel in its
    /// phys); the page's predictor as its room says (RoomInfo.bl)
    pub bouncy_level: bool,
    /// bouncy-box (softbounce.rs): bouncy-level reads every face a body hit within the streak, not only the last. A
    /// server's room always; the page's predictor as its room says (RoomInfo.bl 2)
    pub bouncy_box: bool,
    /// grapple-jump (abilities.rs): a rope caught above the ball on a gravity map gives back its air jump. A server's
    /// room always (no grappleJump in its phys); the page's predictor as its room says (RoomInfo.gj)
    pub grapple_jump: bool,
    /// bouncy-level: each body's last hit on a bouncy or rubber wall (body, step, the normal into that wall, level);
    /// bouncy-box: its last on each face, the body's newest last
    pub level_last: Vec<(i32, u64, f64, f64, bool)>,
    /// sticky walls on a top-down map (sticky.rs): the pull and drag in apply_input
    pub sticky: Option<crate::sticky::StickyIx>,
    /// free magnet blocks' pull on a top-down map (freeobjs.rs), None without one
    pub magnets: Option<crate::freeobjs::Magnets>,
    /// this input's pull of the magnet walls ('+') on a top-down map, set by the room before apply_input
    /// (gpieces.rs magnet_dv): added after the keys' push and before the free magnet blocks', as applyInput does
    pub mag_dv: Option<(f64, f64)>,
    /// a multi-layer map's floors (layers.rs): each layer shape's floors, each ball's floor, each floor's materials
    pub floors: Option<Box<crate::room::layers::SimFloors>>,
    /// ramps and flying (room/air.rs): the ramp lips' lines and every ball's height, for the pre-solve; None on a map
    /// with no ramp tile
    pub ground: Option<crate::room::air::Ground>,
    /// balls in the engine's air (Body::air3d) the room moved by set_transform since the engine last read them: the one
    /// path every room-side writer of a flying ball's place goes through (a rule's teleport, a respawn, a kickoff, a
    /// trap, a portal, the page's correction). Room::j3_sweep releases each to the floor where the room put it; the
    /// page's correction takes it first (Pred::set keeps the flight: predict_j3.rs j3_fix)
    #[cfg(all(feature = "space", floor_only))]
    pub moved3d: Vec<i32>,
    /// ballRules.ts collideMode 'off' (a Race's Time trial): balls pass through each other; the touch still counts
    pub balls_pass: bool,
    /// an arena with a ceiling (shell.rs): the big ball's contacts with balls are off (its hits are worked out in 3D
    /// after the step, boostball.rs)
    pub shell: Option<crate::room::shell::Shell>,
    /// Boostball's Ram pops on (rules.ts bbDemo): the pre-solve notes each enabled ball-ball contact where one rams the
    /// other (attacker, victim), for the mode (boostball.rs)
    pub bb_ram: bool,
    pub rams: Vec<(u8, u8)>,
    /// Boostball's big ball's body (-1 none), its height this step, and the balls boosting (installBoostball's pre-solve)
    pub bb_puck: i32,
    pub bb_puck_z: f64,
    pub bb_boosting: Vec<i32>,
    /// walls of free objects with no material of their own (a one-sided band's frame, belts.rs): plain whatever tile is
    /// past the hit (physics.ts fixtureMat 0)
    pub obj_walls: Vec<i32>,
    /// the free magnet blocks' shapes (physics.ts objMag: a gravity map's grip, gravity.rs)
    pub obj_mags: Vec<i32>,
    /// walls with a sub-kind of their own and no material (a gravity map's crumbling floor, traps.rs): plain to a hit,
    /// passed by a Grapple's hook and a sticky grip
    pub sub_walls: Vec<i32>,
    /// the other shapes Node files under CAT_WALL (a body of kind 'wall' whose sub-kind keeps it from Kind::Wall: one-way
    /// walls, loops, rails, kickers, stair walls, a Sitter's box; not a hole's core, CAT_LIP): a ray cast for walls by
    /// category stops at them (cat_wall; rust-minimaps)
    pub cat_walls: Vec<i32>,
    /// a white hole's core (kind 'wall', sub 'core': a post on the lips' category, so no wall to a ray cast, but a wall
    /// to the knocks' sounds: predict.rs contacts)
    pub core_walls: Vec<i32>,
    /// a ball pit's rim edges (pit.rs): their filter category is pitWorld.ts CAT_RIM, 0x80, the same bit as Eggball's
    /// CAT_EGG_POST, so an egg's or a disc's throw ray stops at one (eggThrowStart's EGG_STOPS, egg.rs EggRay)
    pub pit_rims: Vec<i32>,
    /// doors' and button walls' shapes (sub 'door', 'bwall'): physics.ts's pre-solve returns before their materials and
    /// a gravity map's landRest, so they bounce at their own restitution
    pub quiet: Vec<i32>,
    /// the shapes of bodies of kind wall or lip (and sitters'), whose restitution retuneWorld sets (bounce.rs); balls'
    /// are every Kind::Ball shape
    pub retune: Vec<i32>,
    /// grind rails' shapes (gpieces.rs): each its start and its riding side's normal; the players' balls dropping
    /// through one this step (down held: BallPower.drop); kickers' shapes, which keep no bounce
    pub rails: Vec<(i32, f64, f64, f64, f64)>,
    pub rail_drop: Vec<i32>,
    pub kickers: Vec<i32>,
    /// the map has magnet walls ('+', gpieces.rs): a touch on one keeps a sticky wall's bounce
    pub magnet_tiles: bool,
    /// loops' arcs (gpieces.rs): each shape's lanes it's solid on (layers.ts LayerMask tracks, the ground floor); each
    /// player's ball on a lane this step
    pub loop_lm: HashMap<i32, u8>,
    pub ball_track: Vec<(i32, u8)>,
    /// walls with a material of their own whatever tile is past the hit (physics.ts fixtureMat: a drawn wall's, 0
    /// plain), by shape (drawn.rs)
    pub own_mat: HashMap<i32, u8>,
    /// one-way walls, by shape: the way through (nx, ny) and the line's c (beyond: position · n − c > 0; drawn.rs)
    pub oneway: HashMap<i32, (f64, f64, f64)>,
    /// a side-view gravity map's ramps (no ground under the balls there, ramps.ts hasRamps: room.rs): their lips, each a
    /// wall only to what comes at it from beyond the high edge, and their heights for a spike beside one (rampAbove)
    pub gramp: Option<crate::room::air::Ground>,
    /// a side-view gravity map's pull (MapDef.gravity, gravity.rs), 0 top-down: a ball landing on a plain floor keeps no
    /// bounce
    pub grav_y: f64,
    /// ballrules.rs: 2 teammates pass through each other, 3 enemies do (0: neither), by each ball's team (by ball id)
    pub pass_mode: u8,
    pub ball_team: Vec<u8>,
    pub touches: Vec<Touch>,
    /// Box movement's balls (boxy.rs): bodies whose fixture is the box, of a fixed rotation (they never turn)
    pub boxes: Vec<i32>,
    /// the shape rule's balls (shapes.rs): each body with its shape (1 to 4) and its fixtures' shapes, newest first (the
    /// facade's fixture list: the first is the player's `shape`), and each part's centroid (planck's m_centroid)
    pub shaped: Vec<(i32, u8, Vec<i32>)>,
    pub part_cents: HashMap<i32, (f64, f64)>,
    /// physics.ts worldShape for the shape rule (1 to 4; 0 none; the box is boxy.rs's world_box)
    pub shape_w: u8,
    /// balls in a cannon (cannon.rs): they touch nothing
    pub canned: Vec<i32>,
    /// the ball pit (pit.rs): its balls' bodies, and the players' balls diving or swimming through it this tick (the
    /// pit balls don't block them)
    pub pit_bodies: Vec<i32>,
    pub pit_pass: Vec<i32>,
    /// Builder run's pieces and the balls that pass through them (buildpieces.rs): None off that mode
    pub piece_pass: Option<crate::room::buildpieces::PiecePass>,
    /// a world query running now (busy_at): the body asking, and whether another moving body is there
    qbusy: Option<(i32, bool)>,
    /// contraptions' props (contraptions.rs): their shapes, materials (propMat) and the hook cast that catches a crate
    pub props: Option<Box<crate::room::contraptions::PropBook>>,
    /// physics.ts stepsOf: steps taken; touch_vel: speed (x, y), spin and place of both balls as a touch between two
    /// balls began in this step (the createWorld begin-contact listener, for poostTagOrder)
    pub steps: u64,
    pub sub_n: u32,
    /// tickrate.rs: a tick's later sub-steps keep the earlier ones' touches (a touch begun in any sub-step counts for
    /// the tick's rules); false for every other step, which starts its touches afresh
    pub keep_touches: bool,
    /// the steps count after the tick's first step: a touch's touch_vel from this step on began in this tick (equal to
    /// `steps` after every step where a tick is one step)
    pub step0: u64,
    made: u64,
    pub touch_vel: Vec<(i32, (u64, f64, f64, f64, f64, f64))>,
    /* (scratch for tb_world_step_read) */
    out: Vec<f32>,
}

fn f(v: &Value, k: &str) -> f64 {
    v.get(k).and_then(|x| x.as_f64()).unwrap_or_else(|| panic!("no number {k}"))
}

/// (room-563) a Sim owns its Box2D world: dropping it destroys the world (tb2.c tb_world_destroy, its handles given
/// back). tb2.c has B2_MAX_WORLDS (512) world slots and a full table made the next world on slot -1, out of bounds in
/// tb2.c's tables, so every room after a few hundred dropped without their worlds destroyed played differently.
impl Drop for Sim {
    fn drop(&mut self) {
        self.free_world();
    }
}

impl Sim {
    /// destroys this room's world now and forgets it (w -1): a second call and the drop do nothing, so a slot used
    /// again by a newer room is never destroyed through an old one
    pub fn free_world(&mut self) {
        if self.w >= 0 {
            unsafe { tb2::tb_world_destroy(self.w) };
            self.w = -1;
        }
    }
    /// the next place in the contacts' made order (the course solver's put-back of a ball's contacts, room-wasm solve.rs)
    pub fn next_made(&mut self) -> u64 {
        self.made += 1;
        self.made
    }
    /// a stair's back edge (a multi-layer map's, layers.rs): a wall of material 0 to the pre-solve
    pub(crate) fn stair_wall(&self, s: i32) -> bool {
        self.floors.as_ref().map_or(false, |f| f.stairs.contains(&s))
    }
    /// The world after setup (built by replaying the TypeScript room's setup calls), described by the room's
    /// shape table (tools/trace-record.ts GAME=...).
    pub fn from_setup(w: i32, js: &Value, remap: Option<&crate::setup::Remap>) -> Sim {
        let body_of = |h: i32| remap.map(|m| m.bodies[&h]).unwrap_or(h);
        let mut shapes = HVec::new(no_shape);
        let mut bodies: HVec<Body> = HVec::new(empty_body);
        let mut quiet = vec![];
        let mut retune = vec![];
        let mut cat_walls = vec![];
        let mut core_walls = vec![];
        let mut pit_rims = vec![];
        for s in js["shapes"].as_array().unwrap() {
            if s.is_null() {
                continue;
            }
            let old = s["h"].as_i64().unwrap() as i32;
            // (a shape Box2D refused, tb2.c finishShape's -1: no shape in the books; its body's kind still is)
            if old < 0 {
                let body = body_of(s["body"].as_i64().unwrap() as i32);
                bodies.grow_to(body as usize + 1);
                let ty = s["type"].as_str().unwrap();
                let b = &mut bodies[body as usize];
                b.dynamic = ty == "dynamic";
                b.kin = ty == "kinematic";
                b.stat = ty == "static";
                b.bullet = s["bullet"].as_bool().unwrap();
                b.active = true;
                continue;
            }
            let hnew = remap.map(|m| m.shapes[&old]).unwrap_or(old) as usize;
            shapes.grow_to(hnew + 1);
            let body = body_of(s["body"].as_i64().unwrap() as i32);
            let kind = match s["kind"].as_str() {
                Some("ball") => Kind::Ball,
                // (a wall a hook holds: no sub-kind, or a door or button wall)
                // (and a contraption's kinematic body, sub 'ct': a glass pane, contraptions.rs; a hook passes it, not being static)
                Some("wall") if matches!(s["sub"].as_str(), None | Some("door") | Some("bwall") | Some("mover") | Some("ct")) => Kind::Wall,
                _ => Kind::Other,
            };
            if s["kind"].as_str() == Some("wall") && matches!(s["sub"].as_str(), Some("door") | Some("bwall")) {
                quiet.push(hnew as i32);
            }
            if s["kind"].as_str() == Some("wall") && kind != Kind::Wall && s["sub"].as_str() != Some("core") {
                cat_walls.push(hnew as i32);
            }
            if s["kind"].as_str() == Some("wall") && s["sub"].as_str() == Some("core") {
                core_walls.push(hnew as i32);
            }
            if s["kind"].as_str() == Some("pitrim") {
                pit_rims.push(hnew as i32);
            }
            // (bodies of kind wall or lip: retuneWorld sets their restitution, bounce.rs)
            if matches!(s["kind"].as_str(), Some("wall") | Some("lip")) {
                retune.push(hnew as i32);
            }
            let edge = s["edge"].as_array().map(|a| {
                let mut e = [0f64; 10];
                for (i, x) in a.iter().enumerate() {
                    e[i] = x.as_f64().unwrap();
                }
                e
            });
            shapes[hnew] = Some(ShapeInfo {
                body,
                kind,
                ball_id: s["id"].as_u64().unwrap_or(0) as u8,
                friction: f(s, "friction"),
                restitution: f(s, "restitution"),
                sensor: s["sensor"].as_bool().unwrap(),
                fast: s["fast"].as_bool().unwrap(),
                round: s["round"].as_bool().unwrap(),
                circle: s["shape"].as_str() == Some("circle"),
                edge,
                radius: s["radius"].as_f64().unwrap_or(0.0),
                // (a polygon's corners in its body's frame, for the corner fix's sweep: bwalls.rs and a gravity map's crumbling floor, traps.rs, give them)
                poly: s["poly"].as_array().map(|a| a.iter().map(|p| (p[0].as_f64().unwrap_or(0.0), p[1].as_f64().unwrap_or(0.0))).collect()),
            });
            bodies.grow_to(body as usize + 1);
            let ty = s["type"].as_str().unwrap();
            let b = &mut bodies[body as usize];
            b.dynamic = ty == "dynamic";
            b.kin = ty == "kinematic";
            b.stat = ty == "static";
            b.bullet = s["bullet"].as_bool().unwrap();
            b.active = true;
        }
        let o = &js["opt"];
        let mut sim = Sim {
            w,
            shapes,
            moving: bodies.iter().filter(|b| b.active && !b.stat).map(|b| b.h).collect(),
            bodies,
            contacts: HashMap::new(),
            ray_best: (1.0, 0.0, 0.0, false),
            stamp: 0,
            opt: Opt { dt: f(o, "dt"), substeps: o["substeps"].as_i64().unwrap() as i32, touch_end: f(o, "touchEnd"), wall_damping_ratio: f(o, "wallDampingRatio"), slop: f(js, "planckSlop"), phys_fix: (js["physFix"]["CORNER_PASS"].as_bool().unwrap_or(false), js["physFix"]["TOI_TOUCH"].as_bool().unwrap_or(false)), wire_angles: o["wireAngles"].as_bool().unwrap_or(true), thresh: o["restitutionThreshold"].as_f64().unwrap_or(0.0) },
            ball_restitution: f(&js["phys"], "ballRestitution"),
            ball_bounce: HashMap::new(),
            #[cfg(all(feature = "space", floor_only))]
            moved3d: Vec::new(),
            world_bounce: 0.0,
            ball_stand: false,
            shell: None,
            bb_ram: false,
            rams: vec![],
            bb_puck: -1,
            bb_puck_z: 0.0,
            bb_boosting: vec![],
            mats: None,
            bounced: vec![],
            soft: vec![],
            soft_keys: vec![],
            soft_pressed: vec![],
            soft_last: vec![],
            rubber_soft: crate::room::softbounce::rubber_soft_of(&js["phys"]),
            bouncy_level: crate::room::softbounce::bouncy_level_of(&js["phys"]),
            bouncy_box: crate::room::softbounce::bouncy_box_of(&js["phys"]),
            grapple_jump: crate::room::abilities::grapple_jump_of(&js["phys"]),
            level_last: vec![],
            sticky: None,
            magnets: None,
            mag_dv: None,
            floors: None,
            ground: None,
            balls_pass: false,
            obj_walls: vec![],
            obj_mags: vec![],
            sub_walls: vec![],
            cat_walls,
            core_walls,
            pit_rims,
            quiet,
            retune,
            rails: vec![],
            rail_drop: vec![],
            kickers: vec![],
            magnet_tiles: false,
            loop_lm: HashMap::new(),
            ball_track: vec![],
            own_mat: HashMap::new(),
            oneway: HashMap::new(),
            gramp: None,
            grav_y: 0.0,
            pass_mode: 0,
            ball_team: vec![],
            touches: vec![],
            boxes: vec![],
            shaped: vec![],
            part_cents: HashMap::new(),
            shape_w: 0,
            canned: vec![],
            pit_bodies: vec![],
            pit_pass: vec![],
            piece_pass: None,
            qbusy: None,
            props: None,
            steps: 0,
            sub_n: 1,
            keep_touches: false,
            step0: 0,
            made: 0,
            touch_vel: vec![],
            out: vec![0f32; 4096],
        };
        sim.read_all();
        sim
    }
    /// a ball made after the setup (room.rs create_ball): its body and shape in the books, as made
    #[allow(clippy::too_many_arguments)]
    pub fn add_ball(&mut self, h: i32, sh: i32, id: u8, x: f64, y: f64, damping: f64, friction: f64, restitution: f64, radius: f64) {
        self.bodies.grow_to(h as usize + 1);
        self.bodies[h as usize] = Body { h, dynamic: true, kin: false, stat: false, bullet: false, px: x, py: y, angle: 0.0, vx: 0.0, vy: 0.0, w: 0.0, damping, active: true, #[cfg(all(feature = "space", floor_only))] air3d: false };
        self.shapes.grow_to(sh as usize + 1);
        self.shapes[sh as usize] = Some(ShapeInfo { body: h, kind: Kind::Ball, ball_id: id, friction, restitution, sensor: false, fast: true, round: true, circle: true, edge: None, radius, poly: None });
        self.moving.push(h);
    }
    /// a big ball made after the setup (the Rust predictor's mars ball, predict_state.rs; physics.ts createPuck): its
    /// body and shape in the books as mars.rs's setup has them (kind 'puck': neither ball nor wall), as made
    pub fn add_puck(&mut self, h: i32, sh: i32, damping: f64, friction: f64, restitution: f64, radius: f64) {
        self.bodies.grow_to(h as usize + 1);
        self.bodies[h as usize] = Body { h, dynamic: true, kin: false, stat: false, bullet: false, px: 0.0, py: 0.0, angle: 0.0, vx: 0.0, vy: 0.0, w: 0.0, damping, active: true, #[cfg(all(feature = "space", floor_only))] air3d: false };
        self.shapes.grow_to(sh as usize + 1);
        self.shapes[sh as usize] = Some(ShapeInfo { body: h, kind: Kind::Other, ball_id: 0, friction, restitution, sensor: false, fast: true, round: true, circle: true, edge: None, radius, poly: None });
        self.moving.push(h);
    }
    /// B3World.createBody({ type: 'static', position }) and a Box fixture on it (a Sitter's block, shared/sitter.ts):
    /// the facade's calls (tb_body_create, tb_def, tb_shape_polygon with planck's Box corners and skin); its handles
    pub fn add_static_box(&mut self, x: f64, y: f64, half: f64, friction: f64, restitution: f64) -> (i32, i32) {
        let hf = half as f32;
        let pts: [f32; 8] = [-hf, -hf, hf, -hf, hf, hf, -hf, hf];
        let (h, sh) = unsafe {
            let h = tb2::tb_body_create(self.w, 0, x as f32, y as f32, 0.0, 0.0, 0.0, 1.0, 1);
            tb2::tb_def(0.0, friction as f32, restitution as f32, 1, 65535, 0, 0);
            // (planckSkin: 2 × planck's Settings.linearSlop, 0.005; not the world's scaled slop)
            let sh = tb2::tb_shape_polygon(h, pts.as_ptr(), 4, 0.01);
            (h, sh)
        };
        self.bodies.grow_to(h as usize + 1);
        self.bodies[h as usize] = Body { h, dynamic: false, kin: false, stat: true, bullet: false, px: x, py: y, angle: 0.0, vx: 0.0, vy: 0.0, w: 0.0, damping: 0.0, active: true, #[cfg(all(feature = "space", floor_only))] air3d: false };
        self.shapes.grow_to(sh as usize + 1);
        // (kind 'wall', sub 'sitter': a wall to the balls, not to a Grapple's hook)
        self.shapes[sh as usize] = Some(ShapeInfo { body: h, kind: Kind::Other, ball_id: 0, friction, restitution, sensor: false, fast: false, round: false, circle: false, edge: None, radius: 0.0, poly: Some(vec![(-half, -half), (half, -half), (half, half), (-half, half)]) });
        self.cat_walls.push(sh);
        (h, sh)
    }
    /// a fixture whose filter category has CAT_WALL and isn't a sensor (`fx.getFilterCategoryBits() & CAT_WALL &&
    /// !fx.isSensor()`, the wall ray casts of dodge.ts, dungeon.ts and eggball.ts): every body of kind 'wall' (one-way
    /// walls, loops, rails, kickers, stair walls and a Sitter's box too) but a hole's core
    pub fn cat_wall(&self, s: i32) -> bool {
        self.shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(false, |x| !x.sensor && (x.kind == Kind::Wall || self.cat_walls.contains(&s) || self.sub_walls.contains(&s)))
    }
    /// B3World.destroyBody for a static body with one shape: its contacts dropped, the shape forgotten, the body gone
    pub fn destroy_static(&mut self, h: i32, sh: i32) {
        self.contacts.retain(|_, c| c.sa != sh && c.sb != sh);
        if let Some(s) = self.shapes.get_mut(sh as usize) {
            *s = None;
        }
        self.cat_walls.retain(|&x| x != sh);
        self.retune.retain(|&x| x != sh);
        unsafe { tb2::destroy_body(self.w, h) };
        self.bodies[h as usize].active = false;
    }
    /// physics.ts hookCast: the first wall a hook meets from (x0, y0) to (x1, y1), through the facade's rayCast
    pub fn hook_cast(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) -> Option<(f64, f64)> {
        self.ray_best = (1.0, 0.0, 0.0, false);
        let me: *mut Sim = self;
        tb2::set_hooks(me as *mut dyn Hooks);
        unsafe { tb2::tb_world_raycast(self.w, x0 as f32, y0 as f32, (x1 - x0) as f32, (y1 - y0) as f32, -1, -1) };
        tb2::rethrow();
        // (the callback wrote through the hooks pointer, which the compiler can't see through `self`: read it back so)
        let (_, x, y, hit) = unsafe { std::ptr::read_volatile(&(*me).ray_best) };
        hit.then_some((x, y))
    }
    /// physics.ts hookCast with crates (a Grapple's): the first wall or crate a hook meets, and the crate's
    /// contraption index when it's one
    pub fn hook_cast_props(&mut self, x0: f64, y0: f64, x1: f64, y1: f64) -> Option<(f64, f64, Option<usize>)> {
        if let Some(b) = self.props.as_mut() {
            b.ray = true;
            b.ray_ct = None;
        }
        let hit = self.hook_cast(x0, y0, x1, y1);
        // (written by the ray callback through the hooks pointer: read back so)
        let ct = self.props.as_mut().and_then(|b| {
            b.ray = false;
            unsafe { std::ptr::read_volatile(&b.ray_ct) }
        });
        hit.map(|(x, y)| (x, y, ct))
    }
    /// B3Body.applyLinearImpulse: the impulse at a point, then the body read back (B3World.readOne)
    pub fn apply_impulse(&mut self, h: i32, ix: f64, iy: f64, px: f64, py: f64) {
        if !self.bodies[h as usize].dynamic {
            return;
        }
        unsafe {
            tb2::tb_body_apply_impulse(h, ix as f32, iy as f32, px as f32, py as f32, 1);
            tb2::tb_body_read(h, self.out.as_mut_ptr());
        }
        self.store(h, 0, false);
    }
    /// B3World.destroyBody for a ball: its contacts dropped, its shape forgotten, out of the moving bodies, gone
    pub fn destroy_ball(&mut self, h: i32, sh: i32) {
        // (a shaped ball's every part, shapes.rs)
        let all = self.ball_shapes(h, sh);
        // (no longer the engine's ball in the air: Room::j3_sweep drops its flight)
        #[cfg(all(feature = "space", floor_only))]
        if let Some(b) = self.bodies.get_mut(h as usize) {
            b.air3d = false;
        }
        self.contacts.retain(|_, c| !all.contains(&c.sa) && !all.contains(&c.sb));
        for &x in &all {
            if let Some(s) = self.shapes.get_mut(x as usize) {
                *s = None;
            }
            self.part_cents.remove(&x);
        }
        self.shaped.retain(|x| x.0 != h);
        self.moving.retain(|&m| m != h);
        self.boxes.retain(|&b| b != h);
        self.canned.retain(|&b| b != h);
        unsafe { tb2::destroy_body(self.w, h) };
        self.bodies[h as usize].active = false;
    }
    /// pitWorld.ts busy: another moving body within the box of half-size r round (x, y) (B3World.queryAABB)
    pub fn busy_at(&mut self, me: i32, x: f64, y: f64, r: f64) -> bool {
        self.qbusy = Some((me, false));
        let sp: *mut Sim = self;
        tb2::set_hooks(sp as *mut dyn Hooks);
        unsafe { tb2::tb_world_query(self.w, (x - r) as f32, (y - r) as f32, (x + r) as f32, (y + r) as f32, -1, -1) };
        tb2::rethrow();
        // (written through the hooks pointer: read back so)
        let q = unsafe { std::ptr::read_volatile(&(*sp).qbusy) };
        self.qbusy = None;
        q.map_or(false, |q| q.1)
    }
    /// the balls a ball's shape touches now, its newest contact first (Body.getContactList)
    /// a ball's fixtures' shapes, newest first: its one shape, or a shaped ball's parts (shapes.rs)
    pub fn ball_shapes(&self, h: i32, sh: i32) -> Vec<i32> {
        self.shaped.iter().find(|x| x.0 == h).map_or_else(|| vec![sh], |x| x.2.clone())
    }
    pub fn touching_balls(&self, shape: i32) -> Vec<u8> {
        // (the body's contact list: every part of a shaped ball, shapes.rs)
        let h = self.shapes.get(shape as usize).and_then(|s| s.as_ref()).map_or(-1, |s| s.body);
        let all = self.ball_shapes(h, shape);
        let mut v: Vec<(u64, u8)> = self.contacts.values().filter(|c| c.touching && (all.contains(&c.sa) || all.contains(&c.sb))).filter_map(|c| {
            let o = if all.contains(&c.sa) { c.sb } else { c.sa };
            let s = self.shapes[o as usize].as_ref()?;
            (s.kind == Kind::Ball).then_some((c.made, s.ball_id))
        }).collect();
        v.sort_by(|a, b| b.0.cmp(&a.0));
        v.into_iter().map(|x| x.1).collect()
    }
    pub fn body(&self, h: i32) -> &Body {
        &self.bodies[h as usize]
    }
    /// every moving body's state, in one call (B3World.readAll / store)
    pub fn read_all(&mut self) {
        let n = self.moving.len();
        unsafe { tb2::tb_read_bodies(self.moving.as_ptr(), n as i32, self.out.as_mut_ptr()) };
        for i in 0..n {
            self.store(self.moving[i], i * 6, false);
        }
    }
    fn store(&mut self, h: i32, o: usize, stepping: bool) {
        let fo = &self.out;
        let dt = self.opt.dt;
        let b = &mut self.bodies[h as usize];
        // (B3World.store: a kinematic body moves by its own speed only, its state planck's sum in doubles)
        if b.kin && stepping {
            b.px += b.vx * dt;
            b.py += b.vy * dt;
            b.angle += b.w * dt;
            return;
        }
        b.px = fo[o] as f64;
        b.py = fo[o + 1] as f64;
        b.angle += wrap_pi(fo[o + 2] as f64 - b.angle);
        b.vx = fo[o + 3] as f64;
        b.vy = fo[o + 4] as f64;
        b.w = fo[o + 5] as f64;
    }
    /// B3Body.setLinearVelocity: only when it changes; the number is kept as given (a double), the module gets it as f32
    pub fn set_velocity(&mut self, h: i32, vx: f64, vy: f64) {
        let b = &mut self.bodies[h as usize];
        if b.stat || (vx == b.vx && vy == b.vy) {
            return;
        }
        b.vx = vx;
        b.vy = vy;
        #[cfg(all(feature = "space", floor_only))]
        if b.air3d {
            return;
        }
        unsafe { tb2::tb_body_set_velocity(h, vx as f32, vy as f32) };
    }
    pub fn set_transform(&mut self, h: i32, x: f64, y: f64, angle: f64) {
        let b = &mut self.bodies[h as usize];
        if x == b.px && y == b.py && angle == b.angle {
            return;
        }
        b.px = x;
        b.py = y;
        b.angle = angle;
        #[cfg(all(feature = "space", floor_only))]
        if b.air3d && !self.moved3d.contains(&h) {
            self.moved3d.push(h);
        }
        unsafe { tb2::tb_body_set_transform(h, x as f32, y as f32, angle as f32) };
    }
    pub fn set_angular_velocity(&mut self, h: i32, w: f64) {
        let b = &mut self.bodies[h as usize];
        if b.stat || w == b.w {
            return;
        }
        // (B3Body.setAngularVelocity: a body of a fixed rotation, a box, keeps 0: boxy.rs)
        b.w = if self.boxes.contains(&h) { 0.0 } else { w };
        unsafe { tb2::tb_body_set_angular_velocity(h, b.w as f32) };
    }
    pub fn set_active(&mut self, h: i32, on: bool) {
        let b = &mut self.bodies[h as usize];
        if b.active == on {
            return;
        }
        b.active = on;
        // (B3Body.setActive(false): the world drops the body's contacts at once, as planck ends a disabled body's
        // touches; a gravity map reads them for the floor under a ball, gravity.rs)
        if !on {
            let shapes = &self.shapes;
            self.contacts.retain(|_, c| [c.sa, c.sb].iter().all(|&s| shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(true, |x| x.body != h)));
        }
        unsafe { tb2::tb_body_enable(h, on as i32) };
    }
    /// B3World.step: the step with its callbacks to us, every moving body read back, the touches not seen ended
    pub fn step(&mut self) {
        let _sw = crate::sendprof::t(crate::sendprof::ST_WORLD);
        self.steps += 1;
        self.stamp += 1;
        if !self.keep_touches {
            self.touches.clear();
            self.step0 = self.steps;
        }
        let me: *mut Sim = self;
        tb2::set_hooks(me as *mut dyn Hooks);
        let n = self.moving.len();
        let out = self.out.as_mut_ptr();
        let sf = crate::sendprof::t(crate::sendprof::ST_FFI);
        unsafe { tb2::tb_world_step_read(self.w, self.opt.dt as f32, self.opt.substeps, self.moving.as_ptr(), n as i32, out) };
        drop(sf);
        #[cfg(feature = "send-prof")]
        self.prof_b2(n);
        // (a callback's panic, held at the C edge: raised here, the room closes; panics.rs)
        tb2::rethrow();
        let sr = crate::sendprof::t(crate::sendprof::ST_READ);
        for i in 0..n {
            self.store(self.moving[i], i * 6, true);
        }
        drop(sr);
        // (B3World.wireAngles: every shaped ball's angle on the wire's step, shapes.rs)
        if self.opt.wire_angles && !self.shaped.is_empty() {
            for i in 0..n {
                let h = self.moving[i];
                if !self.shaped.iter().any(|x| x.0 == h) || !self.bodies[h as usize].active {
                    continue;
                }
                let b = &mut self.bodies[h as usize];
                let q = crate::room::shapes::on_wire(b.angle);
                b.angle += wrap_pi(q - b.angle);
                unsafe { tb2::tb_body_set_transform(h, b.px as f32, b.py as f32, q as f32) };
            }
        }
        let stamp = self.stamp;
        self.contacts.retain(|_, c| c.seen == stamp);
        // (bouncy-soft: the slow bouncy-wall hits bounced, softbounce.rs)
        if !self.soft_keys.is_empty() || !self.soft_pressed.is_empty() {
            self.soft_after();
        }
        // (physics.ts stepWorld: whatever a bouncy wall pushed this step leaves at BOUNCY.exitMax at most)
        if !self.bounced.is_empty() {
            for h in std::mem::take(&mut self.bounced) {
                let b = &self.bodies[h as usize];
                let (vx, vy) = (b.vx, b.vy);
                let sp = crate::room::js_hypot(vx, vy);
                if sp > BOUNCY_EXIT_MAX {
                    self.set_velocity(h, (vx * BOUNCY_EXIT_MAX) / sp, (vy * BOUNCY_EXIT_MAX) / sp);
                }
            }
        }
    }
    /// send-prof builds: Box2D's profile of the step just made and the world's sizes into the b2_* and n_* rows (b2prof.c)
    #[cfg(feature = "send-prof")]
    fn prof_b2(&self, moving: usize) {
        extern "C" {
            fn tb_prof_b2(w: i32, prof: *mut f32, cnt: *mut i32);
        }
        use crate::sendprof as sp;
        let (mut p, mut c, mut tc) = ([0f32; 23], [0i32; 9], [0i32; 4]);
        unsafe {
            tb_prof_b2(self.w, p.as_mut_ptr(), c.as_mut_ptr());
            tb2::tb_world_counters(self.w, tc.as_mut_ptr());
        }
        // (b2Profile's fields in order: on x86_64 send-prof builds its "ms" are time stamp counter ticks / 1e6, build.rs)
        let rows = [sp::B2_STEP, sp::B2_PAIRS, sp::B2_COLLIDE, sp::B2_SOLVE, sp::B2_SETUP, sp::B2_CONSTR, sp::B2_PREP, sp::B2_INTV, sp::B2_WARM, sp::B2_IMP, sp::B2_INTP, sp::B2_RELAX, sp::B2_REST, sp::B2_STORE, sp::B2_SPLIT, sp::B2_TRANS];
        for (k, &r) in rows.iter().enumerate() {
            sp::add(r, 1, (p[k] as f64 * 1e6) as u64, 0);
        }
        // (sensorHits 16, jointEvents 17, hitEvents 18 left out)
        for (k, r) in [(19, sp::B2_REFIT), (20, sp::B2_BULLETS), (21, sp::B2_SLEEP), (22, sp::B2_SENSORS)] {
            sp::add(r, 1, (p[k] as f64 * 1e6) as u64, 0);
        }
        for (k, r) in [(0, sp::N_BODIES), (1, sp::N_SHAPES), (2, sp::N_CONTACTS), (3, sp::N_AWAKE), (4, sp::N_ISLANDS), (5, sp::N_STATIC), (6, sp::N_AWAKE_BODIES), (7, sp::N_TREE), (8, sp::N_SIMD)] {
            sp::add(r, 1, 0, c[k].max(0) as u64);
        }
        sp::add(sp::N_MOVING, 1, 0, moving as u64);
        sp::add(sp::B2_MISMATCH, 1, 0, (c[0] != tc[0] || c[1] != tc[1]) as u64);
    }
    /// ball-stand: two players' balls on a gravity map that meet (not passing through by the collisions rule, a floor
    /// of their own, a cannon, a pit dive or a Builder run)
    fn stand_pair(&self, sa: i32, fa: &ShapeInfo, sb: i32, fb: &ShapeInfo) -> bool {
        if self.grav_y == 0.0 || fa.kind != Kind::Ball || fb.kind != Kind::Ball || fa.ball_id == 0 || fb.ball_id == 0 || fa.sensor || fb.sensor || self.balls_pass || self.ground.is_some() {
            return false;
        }
        if self.pass_mode != 0 {
            let (ta, tb) = (self.ball_team.get(fa.ball_id as usize).copied().unwrap_or(0), self.ball_team.get(fb.ball_id as usize).copied().unwrap_or(0));
            if if self.pass_mode == 2 { ta == tb } else { ta != tb } {
                return false;
            }
        }
        let (a, b) = (fa.body, fb.body);
        !(self.canned.contains(&a) || self.canned.contains(&b) || self.pit_pass.contains(&a) || self.pit_pass.contains(&b))
            && !self.piece_pass.as_ref().map_or(false, |pp| !pp.balls.is_empty() && pp.pass(a, b))
            && !self.floors.as_ref().map_or(false, |fl| fl.parted(sa, fa, sb, fb, &self.bodies))
    }
    fn ghost_skip(&self, e: &[f64; 10], edge_body: i32, other: &ShapeInfo, other_shape: i32) -> bool {
        if e[8] == 0.0 && e[9] == 0.0 {
            return false;
        }
        let ob = &self.bodies[other.body as usize];
        // (a circle's centre is its body's position: balls are circles about their centre; a prop's polygon its
        // centroid where its body has it, contraptions.rs)
        let (mut qx, mut qy) = (ob.px, ob.py);
        // (a box's polygon, boxy.rs: its centroid is its middle, exactly 0, and it never turns)
        if !other.circle && !self.boxes.contains(&other.body) {
            // (a circle off its body's origin, a contraption's: its centre, its one-point "poly")
            let off = other.poly.as_ref().filter(|v| v.len() == 1).map(|v| v[0]);
            // (a shaped ball's part: its centroid, shapes.rs)
            let Some((lx, ly)) = off.or_else(|| self.props.as_ref().and_then(|b| b.centroids.get(&other_shape).copied())).or_else(|| self.part_cents.get(&other_shape).copied()) else { return false };
            let (c, s) = (crate::jsmath::cos(ob.angle), crate::jsmath::sin(ob.angle));
            qx = ob.px + c * lx - s * ly;
            qy = ob.py + s * lx + c * ly;
        }
        let (wx, wy) = (qx, qy);
        let eb = &self.bodies[edge_body as usize];
        if eb.angle != 0.0 || eb.px != 0.0 || eb.py != 0.0 {
            // (JavaScript's Math.cos and Math.sin: a motor's chains turn, contraptions.rs)
            let (s, c) = (crate::jsmath::sin(eb.angle), crate::jsmath::cos(eb.angle));
            let (dx, dy) = (wx - eb.px, wy - eb.py);
            qx = c * dx + s * dy;
            qy = -s * dx + c * dy;
        }
        let (ax, ay, bx, by) = (e[0], e[1], e[2], e[3]);
        let (ex, ey) = (bx - ax, by - ay);
        if ex * (qx - ax) + ey * (qy - ay) <= 0.0 {
            return e[8] == 1.0 && (ax - e[4]) * (ax - qx) + (ay - e[5]) * (ay - qy) > 0.0;
        }
        if ex * (bx - qx) + ey * (by - qy) <= 0.0 {
            return e[9] == 1.0 && (e[6] - bx) * (qx - bx) + (e[7] - by) * (qy - by) > 0.0;
        }
        false
    }
}

/// a map's wall materials for the pre-solve (map.ts ParsedMap.mat with its grid: MAT_CODE 1 rubber, 2 cushion, 3 sticky,
/// 4 slick, 6 metal, 7 bouncy)
pub struct Mats {
    pub w: i32,
    pub h: i32,
    pub grid: Vec<Vec<char>>,
    pub mat: Vec<u8>,
    /// PHYS.rubberRestitution; cushionRestitution, cushionFriction; stickyRestitution
    pub rubber: f64,
    pub cushion: (f64, f64),
    pub sticky: f64,
    /// map.ts bouncyOf(def): the map's bounce (1 to 2)
    pub bouncy: f64,
}
/// contraptions.ts METAL_REST, METAL_FRICTION; map.ts BOUNCY.exitMax
const METAL_REST: f64 = 0.03;
const METAL_FRICTION: f64 = 0.3;
pub const BOUNCY_EXIT_MAX: f64 = 50.0;
impl Mats {
    /// physics.ts matHit: the material of the solid or corner tile a hair past (px, py) along the normal (a hit right
    /// on a corner where two tiles meet: a hair to either side), else plain
    pub fn hit(&self, px: f64, py: f64, nx: f64, ny: f64) -> u8 {
        for t in [0.0, 0.03, -0.03] {
            let (x, y) = ((px + nx * 0.02 - ny * t).floor(), (py + ny * 0.02 + nx * t).floor());
            if x < 0.0 || y < 0.0 || x >= self.w as f64 || y >= self.h as f64 {
                continue;
            }
            let (x, y) = (x as usize, y as usize);
            let c = self.grid[y][x];
            if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') {
                return self.mat[y * self.w as usize + x];
            }
        }
        0
    }
    /// physics.ts wallCharHit: the solid or corner tile's char a hair past (px, py) along the normal, as hit finds it
    pub fn char_hit(&self, px: f64, py: f64, nx: f64, ny: f64) -> Option<char> {
        for t in [0.0, 0.03, -0.03] {
            let (x, y) = ((px + nx * 0.02 - ny * t).floor(), (py + ny * 0.02 + nx * t).floor());
            if x < 0.0 || y < 0.0 || x >= self.w as f64 || y >= self.h as f64 {
                continue;
            }
            let c = self.grid[y as usize][x as usize];
            if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') {
                return Some(c);
            }
        }
        None
    }
}

pub fn wrap_pi(a: f64) -> f64 {
    let two_pi = 2.0 * std::f64::consts::PI;
    a - two_pi * ((a + std::f64::consts::PI) / two_pi).floor()
}

impl Hooks for Sim {
    /// B3World.presolve, with physics.ts createWorld's pre-solve listener for the contacts a plain map has
    fn presolve(&mut self, _w: i32, sa: i32, sb: i32) -> i32 {
        let (fa, fb) = match (self.shapes.get(sa as usize).cloned().flatten(), self.shapes.get(sb as usize).cloned().flatten()) {
            (Some(a), Some(b)) => (a, b),
            _ => return PS_ENABLE,
        };
        let s = tb2::scratch();
        let key = sa as i64 * 1048576 + sb as i64;
        let ghost = fa.edge.map(|e| self.ghost_skip(&e, fa.body, &fb, sb)).unwrap_or(false) || fb.edge.map(|e| self.ghost_skip(&e, fb.body, &fa, sa)).unwrap_or(false);
        let (va, vb) = { let a = &self.bodies[fa.body as usize]; let b = &self.bodies[fb.body as usize]; ((a.vx, a.vy, a.dynamic, a.bullet, a.stat), (b.vx, b.vy, b.dynamic, b.bullet, b.stat)) };
        // (the corner fix's sweep, physFixLive.ts CORNER_PASS and TOI_TOUCH: cornerhit.rs; its inputs here, the
        // facade's cached state of both bodies)
        let fix = self.opt.phys_fix;
        let pair = if fix.0 || fix.1 { corner_pair(&fa, &fb, &self.bodies) } else { None };
        // (ball-stand, gravity feel 6: two players' balls that meet take the early hit below, ballstand.rs)
        let stand = self.ball_stand && self.stand_pair(sa, &fa, sb, &fb);
        let stamp = self.stamp;
        let opt_dt = self.opt.dt;
        let slop = self.opt.slop;
        let touch_end = self.opt.touch_end;
        self.made += 1;
        let made = self.made;
        let c = self.contacts.entry(key).or_insert_with(|| Contact {
            made,
            sa,
            sb,
            touching: false,
            enabled: true,
            seen: 0,
            toi_prev: false,
            ghost: false,
            friction: (fa.friction * fb.friction).sqrt(),
            restitution: fa.restitution.max(fb.restitution),
            nx: 0.0,
            ny: 0.0,
            count: 0,
            px: [0.0; 2],
            py: [0.0; 2],
            sep: [0.0; 2],
            ow: None,
            imp: [0.0; 2],
        });
        c.nx = s[0] as f64;
        c.ny = s[1] as f64;
        c.ghost = ghost;
        let n = if ghost { 0 } else { s[2] as usize };
        c.count = n;
        let mut min_sep = f64::INFINITY;
        for i in 0..n {
            c.px[i] = s[3 + i * 3] as f64;
            c.py[i] = s[4 + i * 3] as f64;
            let sp = s[5 + i * 3] as f64;
            c.sep[i] = sp;
            if sp < min_sep {
                min_sep = sp;
            }
        }
        c.seen = stamp;
        let mut near = min_sep <= 0.0;
        let mut toi = false;
        if !near && n > 0 && (!va.2 || !vb.2 || va.3 || vb.3 || (stand && crate::room::ballstand::early())) {
            let approach = (va.0 - vb.0) * c.nx + (va.1 - vb.1) * c.ny;
            if min_sep - approach * opt_dt < -3.0 * slop {
                near = true;
                toi = true;
            }
        }
        let mut sw = None;
        if toi {
            if let Some((ball_is_a, r, ball, ob, ref core)) = pair {
                let w = crate::cornerhit::sweep(r, ball, ob, &core.as_core(), opt_dt, -3.0 * slop);
                if fix.0 && w.min >= -3.0 * slop {
                    near = false;
                    toi = false;
                }
                sw = Some((ball_is_a, w));
            }
        }
        // (TOI_TOUCH: an early hit taken as at the moment it touches: the record's point then, and where the normal
        // there isn't this moment's, the solver gets it with the point between the surfaces and the separation now)
        let mut touch_normal = false;
        if toi && fix.1 {
            if let Some((ball_is_a, w)) = sw.as_ref().filter(|x| x.1.t > 0.0) {
                let (nx, ny) = if *ball_is_a { (-w.nx, -w.ny) } else { (w.nx, w.ny) };
                touch_normal = (nx * c.ny - ny * c.nx).abs() > 1e-4 || nx * c.nx + ny * c.ny < 0.0;
                if touch_normal {
                    c.nx = nx;
                    c.ny = ny;
                    s[12] = nx as f32;
                    s[13] = ny as f32;
                    s[14] = w.px as f32;
                    s[15] = w.py as f32;
                    s[16] = w.sep_now as f32;
                }
                c.count = 1;
                c.px[0] = w.tx;
                c.py[0] = w.ty;
                c.sep[0] = -3.0 * slop;
            }
        }
        let mut touch = min_sep <= 0.0 || toi;
        if !touch && n > 0 && min_sep <= touch_end {
            touch = ((va.0 - vb.0) * c.nx + (va.1 - vb.1) * c.ny) * opt_dt <= touch_end;
        }
        let mut begun = false;
        if touch != c.touching {
            c.touching = touch;
            begun = touch;
            // (end-contact: a one-way wall's decision goes with the touch)
            if !touch {
                c.ow = None;
            }
        }
        let no_warm = c.toi_prev;
        c.toi_prev = toi;
        if begun {
            self.touches.push(Touch::Begin(sa, sb));
            if fa.kind == Kind::Ball && fb.kind == Kind::Ball {
                for h in [fa.body, fb.body] {
                    let b = &self.bodies[h as usize];
                    self.touch_vel.push((h, (self.steps, b.vx, b.vy, b.w, b.px, b.py)));
                }
            }
        }
        // (a stair's back edge: a wall to the material branch below, layers.rs)
        let (st_a, st_b) = (self.stair_wall(sa), self.stair_wall(sb));
        let c = self.contacts.get_mut(&key).unwrap();
        if ghost {
            return 0;
        }
        if !near {
            return PS_ENABLE;
        }
        c.enabled = true;
        // (contraptions.ts glassHit, the first listener: a hard enough hit goes through a glass pane and breaks it after
        // the step, contraptions.rs)
        if let Some(b) = self.props.as_mut().filter(|b| !b.kin.is_empty() && !fa.sensor && !fb.sensor) {
            if b.glass_hit(sa, sb, (va.0, va.1, va.2), (vb.0, vb.1, vb.2), c.nx, c.ny, c.count) {
                c.enabled = false;
            }
        }
        // (contraptions.ts propMat, registered before the world's own listener: a dynamic prop's material)
        if let Some(b) = self.props.as_ref().filter(|b| !b.mats.is_empty() && !fa.sensor && !fb.sensor) {
            b.prop_mat(sa, sb, &mut c.friction, &mut c.restitution);
        }
        // (a ball in a cannon touches nothing: the pre-solve's layers rule, cannon.rs; a ball diving or swimming through a
        // gravity pit passes its balls, pit.rs)
        let pit_pass = !self.pit_pass.is_empty() && ((self.pit_pass.contains(&fa.body) && self.pit_bodies.contains(&fb.body)) || (self.pit_pass.contains(&fb.body) && self.pit_bodies.contains(&fa.body)));
        // (Builder run: an unstuck runner or the Builder passes through every piece, buildpieces.rs)
        let piece_pass = self.piece_pass.as_ref().map_or(false, |pp| !pp.balls.is_empty() && pp.pass(fa.body, fb.body));
        if pit_pass || piece_pass || (!self.canned.is_empty() && (self.canned.contains(&fa.body) || self.canned.contains(&fb.body))) {
            c.enabled = false;
        } else if !fa.sensor && !fb.sensor {
            // physics.ts createWorld's pre-solve listener: two balls bounce at the game's ball restitution (no Bounce
            // powerup, nobody in the air, no mini-game pass-through); a plain wall's material changes nothing
            // (a ramp's lip, room/air.rs: it stops only what comes at it from beyond the high edge)
            let lip = self.ground.as_ref().and_then(|g| g.lip(sa).map(|l| (l, fb.body)).or_else(|| g.lip(sb).map(|l| (l, fa.body))))
                .or_else(|| self.gramp.as_ref().and_then(|g| g.lip(sa).map(|l| (l, fb.body)).or_else(|| g.lip(sb).map(|l| (l, fa.body)))));
            // (a one-way wall, drawn.rs: beyond it (position · n − c > 0) when the touch starts, a wall; this side, passing
            // till the touch ends)
            let ow = self.oneway.get(&sa).map(|l| (*l, fb.body)).or_else(|| self.oneway.get(&sb).map(|l| (*l, fa.body)));
            // (a multi-layer map, first: balls on different floors pass, and a wall of another floor lets a ball through:
            // layers.rs)
            // (grind rails, gpieces.rs: solid only to a player's ball meeting one from above, decided when the touch
            // starts as for a one-way wall, never to one dropping through or to anything else; no friction, no bounce)
            let rail = self.rails.iter().find(|r| r.0 == sa || r.0 == sb).copied();
            // (a loop's arc, physics.ts's layers part: solid for a player's ball only on the lanes its mask has; no bounce)
            let lp = self.loop_lm.get(&sa).map(|m| (*m, &fb)).or_else(|| self.loop_lm.get(&sb).map(|m| (*m, &fa)));
            if self.floors.as_ref().map_or(false, |fl| fl.parted(sa, &fa, sb, &fb, &self.bodies)) {
                c.enabled = false;
            } else if let Some((mask, ball)) = lp {
                let t = if ball.kind == Kind::Ball && ball.ball_id != 0 { Some(self.ball_track.iter().find(|x| x.0 == ball.body).map_or(0, |x| x.1)) } else { None };
                if t.map_or(false, |t| (mask >> t) & 1 == 0) {
                    c.enabled = false;
                } else {
                    c.restitution = 0.0;
                }
            } else if let Some((rs, ax, ay, nx, ny)) = rail {
                let ball = if rs == sa { &fb } else { &fa };
                if ball.kind != Kind::Ball || ball.ball_id == 0 || self.rail_drop.contains(&ball.body) {
                    c.ow = Some(true);
                    c.enabled = false;
                } else {
                    let o = &self.bodies[ball.body as usize];
                    let passing = *c.ow.get_or_insert((o.px - ax) * nx + (o.py - ay) * ny < ball.radius * 0.5);
                    if passing {
                        c.enabled = false;
                    } else {
                        c.friction = 0.0;
                        c.restitution = 0.0;
                    }
                }
            } else if self.kickers.contains(&sa) || self.kickers.contains(&sb) {
                // (a kicker's curve: no bounce, so speed in carries round it)
                c.restitution = 0.0;
            } else if let Some(((nx, ny, line), ob)) = ow {
                let o = &self.bodies[ob as usize];
                let passing = *c.ow.get_or_insert(o.px * nx + o.py * ny - line <= 0.0);
                if passing {
                    c.enabled = false;
                }
            } else if self.quiet.contains(&sa) || self.quiet.contains(&sb) {
                // (a door or a button wall: physics.ts's pre-solve returns at once, no material, no landRest)
            } else if let Some(((nx, ny, line), ob)) = lip {
                let o = &self.bodies[ob as usize];
                if o.px * nx + o.py * ny - line <= 0.0 {
                    c.enabled = false;
                }
            } else if fa.kind == Kind::Ball && fb.kind == Kind::Ball && !self.ground.as_ref().map_or(true, |g| { let (a, b) = (&self.bodies[fa.body as usize], &self.bodies[fb.body as usize]); let fl = |h: i32| self.floors.as_ref().map_or(0, |f| f.ball.get(&h).copied().unwrap_or(0)); g.meet((fa.body, a.px, a.py, fa.radius, fl(fa.body)), (fb.body, b.px, b.py, fb.radius, fl(fb.body))) }) {
                // (air tags, physics.ts airMeet: balls meet only at about the same height)
                c.enabled = false;
            } else if fa.kind == Kind::Ball && fb.kind == Kind::Ball && (self.balls_pass || (self.pass_mode != 0 && { let (ta, tb) = (self.ball_team.get(fa.ball_id as usize).copied().unwrap_or(0), self.ball_team.get(fb.ball_id as usize).copied().unwrap_or(0)); if self.pass_mode == 2 { ta == tb } else { ta != tb } })) {
                // (passing through: the contact stays, so the touch counts, it pushes nothing)
                c.enabled = false;
            } else if fa.kind == Kind::Ball && fb.kind == Kind::Ball {
                let bounce = |h: i32| self.ball_bounce.get(&h).copied().unwrap_or(0.0);
                c.restitution = self.ball_restitution.max(self.world_bounce).max(bounce(fa.body)).max(bounce(fb.body));
            } else if (fa.kind == Kind::Wall || fb.kind == Kind::Wall || st_a || st_b) && c.count > 0 {
                // (a wall's material: the tile just past the contact point, along the normal from the other body into
                // the wall, half the gap on: physics.ts matHit. The point is the contact's world manifold as
                // B3Contact.getWorldManifold gives it: the book above, after the early hit's fix (a TOI_TOUCH hit: the
                // point where it touches, -3 slop apart), not the module's)
                // (a stair's back edge too, a wall of material 0 (sim.rs own_mat): a gravity map's landing rule reads it,
                // layers.rs)
                let wa = fa.kind == Kind::Wall || st_a;
                let wall_shape = if wa { sa } else { sb };
                let own = self.own_mat.get(&wall_shape).copied();
                let plain = own.is_none() && (self.obj_walls.contains(&wall_shape) || self.sub_walls.contains(&wall_shape));
                let sg = if wa { -1.0 } else { 1.0 };
                let (nx, ny) = (c.nx * sg, c.ny * sg);
                let gap = c.sep[0].max(0.0) / 2.0;
                let mt = match own {
                    Some(m) => m,
                    None if plain => 0,
                    // (a multi-layer map: the tile on the ball's own floor, layers.rs)
                    None => self.floors.as_ref().and_then(|fl| fl.mats_of(if wa { fb.body } else { fa.body })).or(self.mats.as_ref()).map_or(0, |m| m.hit(c.px[0] + nx * gap, c.py[0] + ny * gap, nx, ny)),
                };
                // (a multi-layer map: the tile on the ball's own floor, physics.ts mv; the ground's magnets decide that any
                // pull, layers.rs)
                let mag_mats = if self.magnet_tiles { self.floors.as_ref().and_then(|fl| fl.mats_of(if wa { fb.body } else { fa.body })).or(self.mats.as_ref()) } else { None };
                if mt == 0 && self.magnet_tiles && !plain && mag_mats.and_then(|m| m.char_hit(c.px[0], c.py[0], nx, ny)) == Some('+') {
                    // (a magnet wall, pieces.ts: you land on it and stay, as on a sticky one)
                    c.restitution = self.mats.as_ref().unwrap().sticky;
                } else if mt == 0 && self.boxes.contains(&if wa { fb.body } else { fa.body }) {
                    // (Box movement, boxy.rs: a box lands and meets plain walls dead, no bounce)
                    c.restitution = 0.0;
                } else if mt == 0 && self.grav_y != 0.0 && (fa.kind == Kind::Ball || fb.kind == Kind::Ball) {
                    // (gravity maps: a player's ball landing on a plain floor, the wall under it along its gravity, keeps
                    // no bounce: GRAV_FEEL.landRest; every ball's gravity scale is 1 on the maps played)
                    if ny * self.grav_y.signum() > 0.55 {
                        c.restitution = crate::room::gravity::LAND_REST;
                    }
                }
                let mut soft_e: Option<f64> = None;
                let mut level_hit: Option<(i32, f64, bool)> = None;
                // (bouncy-level: a bouncy hit coming straight back from a facing bouncy or rubber wall bounces at 1, no gain;
                // every bouncy and rubber hit remembered, softbounce.rs)
                if self.bouncy_level && (mt == 1 || mt == 7) && self.mats.is_some() && !plain {
                    let (dynamic, mover, wh) = if wa { (vb.2, fb.body, fa.body) } else { (va.2, fa.body, fb.body) };
                    if dynamic && !self.bodies[wh as usize].dynamic {
                        let bv = if wa { vb } else { va };
                        let wall = &self.bodies[wh as usize];
                        let (wx, wy) = if wall.kin { crate::room::softbounce::wall_vel(wall, c.px[0], c.py[0]) } else { (0.0, 0.0) };
                        let vin = (bv.0 - wx) * nx + (bv.1 - wy) * ny;
                        level_hit = Some((mover, vin, crate::room::softbounce::level_of(&self.level_last, mover, self.steps, nx, ny, self.bouncy_box, self.sub_n.max(1) as u64)));
                    }
                }
                if let Some(m) = self.mats.as_ref().filter(|_| !plain) {
                    match mt {
                        1 => {
                            c.restitution = m.rubber;
                            c.friction = 0.1;
                            // (rubber-soft: a slow hit bounces at the rubber's own bounce, as a bouncy wall's)
                            if self.rubber_soft {
                                soft_e = Some(m.rubber);
                            }
                        }
                        2 => {
                            // (cushion: the hit is soaked up; what's along the wall carries on)
                            c.restitution = m.cushion.0;
                            c.friction = m.cushion.1;
                        }
                        // (sticky and slick: hardly any bounce; on a top-down map the pull is sticky.rs's)
                        3 | 4 => c.restitution = m.sticky,
                        // (ice, drawn walls only: you skate along it; contraptions.ts ICE_FRICTION)
                        5 => c.friction = 0.01,
                        6 => {
                            // (metal: a hard, dead hit; smooth, so what's along it carries on)
                            c.restitution = METAL_REST;
                            c.friction = METAL_FRICTION;
                        }
                        7 => {
                            // (bouncy: back out faster than it came in, the map's bounce; the speed out capped after the
                            // step)
                            c.restitution = m.bouncy;
                            c.friction = 0.1;
                            let mover = if wa { fb.body } else { fa.body };
                            let dynamic = if wa { vb.2 } else { va.2 };
                            if dynamic && !self.bounced.contains(&mover) {
                                self.bounced.push(mover);
                            }
                            if level_hit.map_or(false, |h| h.2) {
                                c.restitution = c.restitution.min(1.0);
                            }
                            soft_e = Some(c.restitution);
                        }
                        _ => {}
                    }
                }
                if let Some((b, vin, level)) = level_hit {
                    crate::room::softbounce::level_note(&mut self.level_last, b, self.steps, vin, nx, ny, level, self.bouncy_box, self.sub_n.max(1) as u64);
                }
                // (bouncy-soft: a round body coming at a still wall slower than the world's restitution threshold, where
                // Box2D drops the bounce: softbounce.rs bounces it after the step. rubber-soft: rubber walls too, and a
                // moving (kinematic) wall, the speed in then the ball's against the wall's own at the contact point)
                if let Some(e) = soft_e {
                    let mover = if wa { fb.body } else { fa.body };
                    let dynamic = if wa { vb.2 } else { va.2 };
                    let (ball, wh) = if wa { (&fb, fa.body) } else { (&fa, fb.body) };
                    let wall = &self.bodies[wh as usize];
                    if dynamic && !wall.dynamic && (!wall.kin || self.rubber_soft) && ball.circle {
                        let bv = if wa { vb } else { va };
                        let rv = if wall.kin {
                            let (wx, wy) = crate::room::softbounce::wall_vel(wall, c.px[0], c.py[0]);
                            (bv.0 - wx, bv.1 - wy)
                        } else {
                            (bv.0, bv.1)
                        };
                        let moving = if wall.kin { wh } else { -1 };
                        let key = sa as i64 * 1048576 + sb as i64;
                        if !self.soft_keys.iter().any(|k| k.0 == key) {
                            self.soft_keys.push((key, mover));
                        }
                        if let Some(mut s) = crate::room::softbounce::Soft::of(key, mover, rv, (nx, ny), e, self.opt.thresh) {
                            s.wall = moving;
                            s.r = ball.radius;
                            self.soft.push(s);
                        }
                    }
                }
            }
        }
        if !fa.sensor && !fb.sensor {
            // (installBoostball's pre-solve: in an arena with a ceiling a ball and the big ball don't meet in the physics,
            // shell.rs; then Boostball's own: a ram between two balls that meet, boostball.rs)
            if self.bb_puck >= 0 && ((fa.body == self.bb_puck && fb.kind == Kind::Ball) || (fb.body == self.bb_puck && fa.kind == Kind::Ball)) {
                if self.shell.is_some() {
                    c.enabled = false;
                } else {
                    // (open ground: they meet only when their heights overlap, as upright cylinders; a boosting or flying
                    // ball hits harder)
                    let (pk, bl) = if fa.body == self.bb_puck { (&fa, &fb) } else { (&fb, &fa) };
                    let r = crate::room::boostball::BB_RADIUS;
                    let (pb, bb) = (&self.bodies[pk.body as usize], &self.bodies[bl.body as usize]);
                    let g = self.ground.as_ref();
                    let gq = g.and_then(|g| g.t.as_ref()).map_or(0.0, |t| t.sample(pb.px, pb.py).h);
                    let hc = gq + self.bb_puck_z + r;
                    let air = g.map_or_else(Default::default, |g| g.air_of(bl.body));
                    let hp = air.z + g.map_or(0.0, |g| g.sample(bb.px, bb.py).h) + bl.radius;
                    if hc - r >= hp + bl.radius || hp - bl.radius >= hc + r {
                        c.enabled = false;
                    } else if self.bb_boosting.contains(&bl.body) || air.z > 0.0 {
                        c.restitution = 1.0;
                    }
                }
            } else if self.bb_ram && c.enabled && fa.kind == Kind::Ball && fb.kind == Kind::Ball && fa.ball_id != 0 && fb.ball_id != 0 {
                let of = |sh: &ShapeInfo| {
                    let b = &self.bodies[sh.body as usize];
                    let a = self.ground.as_ref().map_or_else(Default::default, |g| g.air_of(sh.body));
                    (b.px, b.py, b.vx, b.vy, a.z, a.vz, sh.radius)
                };
                let (ba, bb) = (of(&fa), of(&fb));
                if crate::room::boostball::rammed(ba, bb) {
                    self.rams.push((fa.ball_id, fb.ball_id));
                }
                if crate::room::boostball::rammed(bb, ba) {
                    self.rams.push((fb.ball_id, fa.ball_id));
                }
            }
        }
        s[9] = c.friction as f32;
        s[10] = c.restitution as f32;
        let rigid = self.opt.wall_damping_ratio > 0.0 && ((fa.fast && fa.round && vb.4) || (fb.fast && fb.round && va.4));
        let ret = (if c.enabled { PS_ENABLE } else { 0 }) | PS_FRICTION | PS_RESTITUTION | PS_KEEP_SPEC | if rigid { PS_RIGID } else { 0 } | if no_warm { PS_NO_WARM } else { 0 } | if touch_normal { tb2::PS_NORMAL } else { 0 };
        if std::env::var("SHOW_PS").ok().and_then(|v| v.parse::<u64>().ok()) == Some(self.steps) {
            warn_line!("ps {sa} {sb} n {n} ret {ret} s9-11 {} {} {} s12-16 {:?} toi {toi} near {near}", s[9], s[10], s[11], if touch_normal { s[12..17].to_vec() } else { vec![] });
        }
        ret
    }
    fn precont(&mut self, _w: i32, a: i32, b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        match self.contacts.get(&(a as i64 * 1048576 + b as i64)) {
            Some(c) => c.enabled && !c.ghost,
            None => true,
        }
    }
    /// physics.ts hookCast's callback: the nearest static wall a hook holds (sensors, moving bodies and other
    /// static pieces passed through), clipping the ray there
    fn ray(&mut self, s: i32, px: f32, py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        let Some(si) = self.shapes.get(s as usize).cloned().flatten() else { return -1.0 };
        if self.sub_walls.contains(&s) {
            return -1.0;
        }
        // (a crate holds a Grapple's hook too, contraptions.rs)
        // (on the hook's floor only, a multi-layer map's: hookCast's ctFloorOf, ctlayers.rs)
        let prop = self.props.as_ref().filter(|b| b.ray).and_then(|b| b.shapes.get(&s).copied()).filter(|_| self.floors.as_ref().map_or(true, |fl| fl.props.get(&si.body).copied().unwrap_or(0) == fl.ray));
        if si.sensor || (prop.is_none() && (!self.bodies[si.body as usize].stat || si.kind != Kind::Wall)) {
            return -1.0;
        }
        // (a multi-layer map: only the hook's floor's walls hold it, layers.rs)
        if self.floors.as_ref().map_or(false, |fl| fl.ray_passes(s)) {
            return -1.0;
        }
        if (fr as f64) < self.ray_best.0 {
            self.ray_best = (fr as f64, px as f64, py as f64, true);
            if let Some(b) = self.props.as_mut().filter(|b| b.ray) {
                b.ray_ct = prop;
            }
        }
        fr
    }
    fn query(&mut self, s: i32) -> bool {
        // (busy_at: any moving body but the one asking stops the query)
        let Some((me, _)) = self.qbusy else { return false };
        let Some(b) = self.shapes.get(s as usize).and_then(|x| x.as_ref()).map(|x| x.body) else { return true };
        if b == me || !self.bodies[b as usize].dynamic {
            return true;
        }
        self.qbusy = Some((me, true));
        false
    }
}

/// the core a sweep meets, owned (cornerhit.rs Core borrows it)
pub enum CoreOwned {
    Circle(f64),
    Circle3(f64, f64, f64),
    Segment([f64; 4]),
    Polygon(Vec<(f64, f64)>),
}
impl CoreOwned {
    fn as_core(&self) -> crate::cornerhit::Core<'_> {
        match self {
            CoreOwned::Circle(r) => crate::cornerhit::Core::Circle(0.0, 0.0, *r),
            CoreOwned::Circle3(x, y, r) => crate::cornerhit::Core::Circle(*x, *y, *r),
            CoreOwned::Segment(e) => crate::cornerhit::Core::Segment(*e),
            CoreOwned::Polygon(v) => crate::cornerhit::Core::Polygon(v),
        }
    }
}
/// world.ts sweep's choice of the pair: the ball (a circle about its body's origin: fixture A if it is one, else B),
/// the other (a circle too, or a body that doesn't turn) and the other's core; None where a straight sweep isn't the
/// motion
fn corner_pair(fa: &ShapeInfo, fb: &ShapeInfo, bodies: &HVec<Body>) -> Option<(bool, f64, crate::cornerhit::BodyAt, crate::cornerhit::BodyAt, CoreOwned)> {
    let ball_is_a = fa.circle;
    let (ball, other) = if ball_is_a { (fa, fb) } else if fb.circle { (fb, fa) } else { return None };
    let ob = &bodies[other.body as usize];
    if !other.circle && ob.w != 0.0 {
        return None;
    }
    let core = if other.circle {
        CoreOwned::Circle(other.radius)
    } else if let Some(e) = other.edge {
        CoreOwned::Segment([e[0], e[1], e[2], e[3]])
    } else if let Some(v) = other.poly.as_ref().filter(|v| v.len() == 1) {
        // (a circle off its body's origin, a contraption's: its centre, ctglass.rs)
        CoreOwned::Circle3(v[0].0, v[0].1, other.radius)
    } else if let Some(v) = &other.poly {
        CoreOwned::Polygon(v.clone())
    } else {
        return None;
    };
    let bb = &bodies[ball.body as usize];
    let at = |b: &Body| crate::cornerhit::BodyAt { px: b.px, py: b.py, angle: b.angle, vx: b.vx, vy: b.vy };
    Some((ball_is_a, ball.radius, at(bb), at(ob), core))
}

/// physics.ts applyInput, the top-down path: each axis gains a step of acceleration while it's under top speed that
/// way; drag is set only when it differs from the floor's (ang: the ball's angular drag, sent with it); bleed > 0 (an
/// enemy's Slow-mo): speed over top speed loses up to that much a tick, per axis
/// ice: Some((spin speed, spin grip)) on ice (oil): braking or turning hard at speed, the ball skids off sideways
/// surge > 0 (sand, belts.rs): speed over top speed bleeds off that share, per axis
/// brake: Brakes with Space held (powers.rs); radius: the ball's own (Shrink and Grow change it)
#[allow(clippy::too_many_arguments)]
pub fn apply_input(sim: &mut Sim, h: i32, keys: u32, accel: f64, max: f64, damping: f64, ang: f64, bleed: f64, ice: Option<(f64, f64)>, surge: f64, brake: bool, radius: f64) {
    let (v0x, v0y) = (sim.bodies[h as usize].vx, sim.bodies[h as usize].vy);
    let (mut vx, mut vy) = (v0x, v0y);
    let mag_dv = sim.mag_dv.take();
    let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
    // (a test room at n sub-steps a tick, tickrate.rs: the sub-step's damping, set every input so it holds whatever set
    // it last; the per-step amounts below are 1/n of a tick's)
    let dt = if sim.sub_n > 1 {
        let n = sim.sub_n;
        sim.bodies[h as usize].damping = damping;
        unsafe { tb2::tb_body_set_damping(h, sub_damping(damping, n) as f32, sub_damping(ang, n) as f32) };
        DT / n as f64
    } else {
        if sim.bodies[h as usize].damping != damping {
            sim.bodies[h as usize].damping = damping;
            unsafe { tb2::tb_body_set_damping(h, damping as f32, ang as f32) };
        }
        DT
    };
    let (bleed, surge) = if sim.sub_n > 1 { (bleed / sim.sub_n as f64, surge / sim.sub_n as f64) } else { (bleed, surge) };
    // (n sub-steps: each adds the share of a tick's push that, damped as each sub-step damps it, leaves the ball as fast
    // as one 60 Hz step's push damped once: k / (ks + ks^2 + .. + ks^n), k = 1 / (1 + d / 60), ks = k^(1/n); 1/n with
    // no damping. Where a tick is one step: accel * DT as before)
    let step = if sim.sub_n > 1 {
        let k = 1.0 / (1.0 + damping / 60.0);
        let ks = k.powf(1.0 / sim.sub_n as f64);
        let sum: f64 = (1..=sim.sub_n as i32).map(|j| ks.powi(j)).sum();
        accel * DT * k / sum
    } else {
        accel * dt
    };
    if dx != 0.0 && vx * dx < max {
        vx += dx * step;
    }
    if dy != 0.0 && vy * dy < max {
        vy += dy * step;
    }
    // (magnet walls on a top-down map: the room's pull for this ball, gpieces.rs magnet_dv)
    if let Some((ax, ay)) = mag_dv {
        vx += ax;
        vy += ay;
    }
    // (free magnet blocks: pulled toward the nearest face in reach, unless pressing away: freeobjs.rs)
    // (on the ball's own floor: layers.rs)
    if let Some(m) = sim.magnets.as_ref() {
        let b = &sim.bodies[h as usize];
        let l = sim.floors.as_ref().map_or(0, |f| f.ball.get(&h).copied().unwrap_or(0));
        // (dt: DT, or a test room's sub-step, so a tick's pull is the same at every rate)
        (vx, vy) = m.pull_g(b.px, b.py, radius, l, dx, dy, vx, vy, 0.0, dt);
    }
    // (sticky walls on a top-down map: the pull back to one and the drag along it, where the ball is now: sticky.rs)
    // (a multi-layer map: the sticky walls of the ball's own floor, layers.rs)
    let sx = match sim.floors.as_ref() { Some(f) => f.sticky_of(h), None => sim.sticky.as_ref() };
    if let Some(sx) = sx {
        let b = &sim.bodies[h as usize];
        if let Some((x, y)) = sx.tick(b.px, b.py, radius, vx, vy, accel, dt) {
            vx = x;
            vy = y;
        }
    }
    // (sticky and slick contraptions and movable props, where they are this tick: contraptions.rs ctfree.rs)
    // (only a ball on the ground, a multi-layer map's: applyInput's `!floorOf(pw.layer)`, ctlayers.rs)
    let ground = sim.floors.as_ref().map_or(true, |f| f.ball.get(&h).copied().unwrap_or(0) == 0);
    if let Some(pb) = sim.props.as_ref().filter(|pb| ground && !pb.sticky_props.is_empty()) {
        let b = &sim.bodies[h as usize];
        if let Some((x, y)) = crate::room::contraptions::ctfree::sticky_tick(&pb.sticky_props, &sim.bodies, &pb.sticky_nums, b.px, b.py, radius, vx, vy, accel, dt) {
            vx = x;
            vy = y;
        }
    }
    if surge > 0.0 {
        if vx.abs() > max {
            vx -= vx.signum() * (vx.abs() - max) * surge;
        }
        if vy.abs() > max {
            vy -= vy.signum() * (vy.abs() - max) * surge;
        }
    }
    if let Some((spin, grip)) = ice {
        let sp = crate::room::js_hypot(v0x, v0y);
        let (ax, ay) = (vx - v0x, vy - v0y);
        let al = crate::room::js_hypot(ax, ay);
        if sp > spin && al > 0.0 && (ax * v0x + ay * v0y) / (sp * al) < -0.2 {
            let cr = v0x * ay - v0y * ax;
            let side = if cr > 0.0 { 1.0 } else if cr < 0.0 { -1.0 } else { 1.0 };
            // (JavaScript's Math.cos and Math.sin of ±0.32, to the bit)
            let c = f64::from_bits(0x3fee6022f49bce9b);
            let s = f64::from_bits(0x3fd421dbc890bb3a) * side;
            vx = v0x + (ax * c - ay * s) * grip;
            vy = v0y + (ax * s + ay * c) * grip;
        }
    }
    if bleed > 0.0 {
        if vx.abs() > max {
            vx -= vx.signum() * bleed.min(vx.abs() - max);
        }
        if vy.abs() > max {
            vy -= vy.signum() * bleed.min(vy.abs() - max);
        }
    }
    // (Brakes: slowed hard, whatever the keys, physics.ts applyInput's last word)
    if brake {
        let sp = crate::room::js_hypot(vx, vy);
        if sp > 1e-6 {
            let k = (sp - crate::room::powers::BRAKE_DECEL * dt).max(0.0) / sp;
            vx *= k;
            vy *= k;
        }
    }
    if vx != v0x || vy != v0y {
        sim.set_velocity(h, vx, vy);
    }
}

/// tickrate.rs: the damping `d'` that, applied once a sub-step (1 / (1 + d' / (60 n)), b2_tbIntegrate), slows a body
/// over n sub-steps exactly as `d` does over one 60 Hz step (1 / (1 + d / 60)): d' = 60 n ((1 + d / 60)^(1/n) - 1)
pub fn sub_damping(d: f64, n: u32) -> f64 {
    let n = n as f64;
    60.0 * n * ((1.0 + d / 60.0).powf(1.0 / n) - 1.0)
}

/// A table by tb2.c handle (Sim's shapes and bodies). tb2.c's handles are process-wide (one table for every world), so
/// a room made after others has handles in the thousands; a plain Vec indexed by handle gave room i about i rooms' worth
/// of empty slots, the bench's memory growing with the square of its rooms. Here the slots are in pages
/// of 64, made when a slot in them is first written, from the first page this room uses: a room holds only the pages
/// its own handles fall in. Reads and writes are as Vec's (the same panic past len); a slot never written reads as
/// `make(its index)`, as the Vec's filler was, except in a page never made, which reads as `make(0)` (no handle of this
/// world is there). iter and iter_h skip pages never made: only for lists that pass over empty slots (no shape, a body
/// that is not active or dynamic). The browser's module (wasm32: one room and its guesses, a few worlds) keeps the
/// plain Vec behind the same calls, so its code and size are as before.
#[cfg(not(target_arch = "wasm32"))]
#[derive(Clone, Debug)]
pub struct HVec<T: Clone> {
    first: usize,
    pages: Vec<Option<Box<[T]>>>,
    len: usize,
    empty: T,
    make: fn(usize) -> T,
}
#[cfg(not(target_arch = "wasm32"))]
const HV_SHIFT: usize = 6;
#[cfg(not(target_arch = "wasm32"))]
const HV_PAGE: usize = 1 << HV_SHIFT;
#[cfg(not(target_arch = "wasm32"))]
impl<T: Clone> HVec<T> {
    pub fn new(make: fn(usize) -> T) -> Self {
        HVec { first: 0, pages: vec![], len: 0, empty: make(0), make }
    }
    #[inline]
    pub fn len(&self) -> usize {
        self.len
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
    /// Vec's `while v.len() < n { v.push(filler) }`: the length only, nothing made
    #[inline]
    pub fn grow_to(&mut self, n: usize) {
        if self.len < n {
            self.len = n;
        }
    }
    #[inline]
    fn slot(&self, h: usize) -> &T {
        match self.pages.get((h >> HV_SHIFT).wrapping_sub(self.first)) {
            Some(Some(p)) => &p[h & (HV_PAGE - 1)],
            _ => &self.empty,
        }
    }
    #[cold]
    fn make_page(&mut self, p: usize) {
        if self.pages.is_empty() {
            self.first = p;
        } else if p < self.first {
            let mut v: Vec<Option<Box<[T]>>> = (p..self.first).map(|_| None).collect();
            v.append(&mut self.pages);
            self.pages = v;
            self.first = p;
        }
        let i = p - self.first;
        if self.pages.len() <= i {
            self.pages.resize_with(i + 1, || None);
        }
        let make = self.make;
        self.pages[i] = Some((p * HV_PAGE..(p + 1) * HV_PAGE).map(make).collect());
    }
    #[inline]
    pub fn get(&self, h: usize) -> Option<&T> {
        (h < self.len).then(|| self.slot(h))
    }
    #[inline]
    pub fn get_mut(&mut self, h: usize) -> Option<&mut T> {
        (h < self.len).then(|| &mut self[h])
    }
    /// every slot of the pages made, by handle, under len
    pub fn iter_h(&self) -> impl Iterator<Item = (usize, &T)> + '_ {
        let (first, len) = (self.first, self.len);
        self.pages.iter().enumerate().filter_map(move |(i, p)| p.as_ref().map(|p| (first + i, p))).flat_map(move |(pi, p)| p.iter().enumerate().map(move |(j, x)| (pi * HV_PAGE + j, x))).take_while(move |(h, _)| *h < len)
    }
    pub fn iter_h_mut(&mut self) -> impl Iterator<Item = (usize, &mut T)> + '_ {
        let (first, len) = (self.first, self.len);
        self.pages.iter_mut().enumerate().filter_map(move |(i, p)| p.as_mut().map(|p| (first + i, p))).flat_map(move |(pi, p)| p.iter_mut().enumerate().map(move |(j, x)| (pi * HV_PAGE + j, x))).take_while(move |(h, _)| *h < len)
    }
    pub fn iter(&self) -> impl Iterator<Item = &T> + '_ {
        self.iter_h().map(|x| x.1)
    }
    pub fn iter_mut(&mut self) -> impl Iterator<Item = &mut T> + '_ {
        self.iter_h_mut().map(|x| x.1)
    }
}
#[cfg(not(target_arch = "wasm32"))]
impl<T: Clone> std::ops::Index<usize> for HVec<T> {
    type Output = T;
    #[inline]
    fn index(&self, h: usize) -> &T {
        if h >= self.len {
            panic!("index out of bounds: the len is {} but the index is {}", self.len, h);
        }
        self.slot(h)
    }
}
#[cfg(not(target_arch = "wasm32"))]
impl<T: Clone> std::ops::IndexMut<usize> for HVec<T> {
    #[inline]
    fn index_mut(&mut self, h: usize) -> &mut T {
        if h >= self.len {
            panic!("index out of bounds: the len is {} but the index is {}", self.len, h);
        }
        let p = h >> HV_SHIFT;
        if !matches!(self.pages.get(p.wrapping_sub(self.first)), Some(Some(_))) {
            self.make_page(p);
        }
        &mut self.pages[p - self.first].as_mut().unwrap()[h & (HV_PAGE - 1)]
    }
}
/// (wasm32: the plain Vec, as before, behind HVec's calls)
#[cfg(target_arch = "wasm32")]
#[derive(Clone, Debug)]
pub struct HVec<T: Clone> {
    v: Vec<T>,
    make: fn(usize) -> T,
}
#[cfg(target_arch = "wasm32")]
impl<T: Clone> HVec<T> {
    pub fn new(make: fn(usize) -> T) -> Self {
        HVec { v: vec![], make }
    }
    #[inline]
    pub fn len(&self) -> usize {
        self.v.len()
    }
    #[inline]
    pub fn is_empty(&self) -> bool {
        self.v.is_empty()
    }
    #[inline]
    pub fn grow_to(&mut self, n: usize) {
        while self.v.len() < n {
            let x = (self.make)(self.v.len());
            self.v.push(x);
        }
    }
    #[inline]
    pub fn get(&self, h: usize) -> Option<&T> {
        self.v.get(h)
    }
    #[inline]
    pub fn get_mut(&mut self, h: usize) -> Option<&mut T> {
        self.v.get_mut(h)
    }
    pub fn iter_h(&self) -> impl Iterator<Item = (usize, &T)> + '_ {
        self.v.iter().enumerate()
    }
    pub fn iter_h_mut(&mut self) -> impl Iterator<Item = (usize, &mut T)> + '_ {
        self.v.iter_mut().enumerate()
    }
    pub fn iter(&self) -> std::slice::Iter<'_, T> {
        self.v.iter()
    }
    pub fn iter_mut(&mut self) -> std::slice::IterMut<'_, T> {
        self.v.iter_mut()
    }
}
#[cfg(target_arch = "wasm32")]
impl<T: Clone> std::ops::Index<usize> for HVec<T> {
    type Output = T;
    #[inline]
    fn index(&self, h: usize) -> &T {
        &self.v[h]
    }
}
#[cfg(target_arch = "wasm32")]
impl<T: Clone> std::ops::IndexMut<usize> for HVec<T> {
    #[inline]
    fn index_mut(&mut self, h: usize) -> &mut T {
        &mut self.v[h]
    }
}
/// Sim's tables' fillers, as the Vec pushes had them
pub fn no_shape(_: usize) -> Option<ShapeInfo> {
    None
}
pub fn empty_body(h: usize) -> Body {
    Body { h: h as i32, ..Default::default() }
}
