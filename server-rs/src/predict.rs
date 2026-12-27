//! The page's predictor on the room (W7 of the one engine; room-wasm `pred_*`): the world a page predicts its own ball
//! in, stepped by the room's own code (Room::step_move: each ball's input, the world's befores, step and afters, the
//! power ticks, the air), in place of game/client.ts's TypeScript world (shared/physics applyInput, stepWorld,
//! stepAir). No game rules run here: no touches, pops, grabs, caps, respawns, timers, events or messages. The page
//! keeps its own guesses (its pops, grabs, caps, boost pads, bombs) and tells the predictor what they changed.
//!
//! The world is made as the page's is: the room from its map (Room::from_map, with nobody in it: the map's walls and
//! pieces as physics.ts createWorld makes them, which the TypeScript room's and the page's worlds share), then each
//! ball as the page first hears of it (client.ts ensureBall: physics.ts createBall at 0, 0, then disabled), in that
//! order. Each change the page makes to a ball (a snapshot's place and speed, its own guesses) is the same Box2D call on
//! this world, so both worlds stay the same bytes as long as the steps are the same code. Nothing a server plays reads
//! this file: Room.players on a server is never a predictor's.
use super::*;
use super::moves::{Mine, MINE_TRIGGER};
use crate::snapdec;
/// map kinds: ground, ramps, hops, flights (W9m)
#[path = "predict_maps.rs"]
pub mod maps;
/// gravity maps: the jumps, the gravity powers, the footing (W9v)
#[path = "predict_grav.rs"]
pub mod grav;
/// floors and tracks (W9v)
#[path = "predict_layers.rs"]
pub mod layers;

/// (batch 6 merge) the predictor sets' kinds of game (Pred::kinds)
pub const K_W9: u32 = 1;
pub const K_M: u32 = 2;
pub const K_V: u32 = 4;
pub const K_G: u32 = 8;
pub const K_E: u32 = 16;
/// (tsoff-6b) props: contraptions and the ball pit (predict_props.rs); its own bit so a late module's log, which
/// carries no prop, leaves these maps alone (client.ts rpLate)
pub const K_P: u32 = 32;
/// (batch 6 merge) pairs of kinds no set's base had together, so no rs-pred-test game proved them: W9 and W9g were cut
/// on W8, W9m on W8, W9v on W9m, W9e on W9, W9m and W9g together
const UNPROVEN: [(u32, u32, &str); 6] = [
    (K_W9, K_M, "unproven: W9 with W9m"),
    (K_W9, K_G, "unproven: W9 with W9g"),
    (K_W9, K_V, "unproven: W9 with W9v"),
    (K_M, K_G, "unproven: W9m with W9g"),
    (K_G, K_V, "unproven: W9g with W9v"),
    (K_E, K_V, "unproven: W9e with W9v"),
];
/// (batch 6 merge) the predictor refuses a game whose kinds no rs-pred-test game proves together (the page keeps the
/// TypeScript predictor), but those the merged rs-pred-test plays: Race on ground alone (race-ringside, room-wasm-9e-3).
/// `lifted` (tsoff-6): the pairs the page says are proven since, bit i for UNPROVEN's row i (the base's `predPairs`,
/// from shared/rustSimLive.ts RP_PAIRS: each pair's switch is the page's, off in one step there)
fn merge_unproven(k: u32, race_ground: bool, lifted: u32) -> Option<&'static str> {
    for (i, (a, b, why)) in UNPROVEN.into_iter().enumerate() {
        if lifted & (1 << i) != 0 {
            continue;
        }
        if k & a != 0 && k & b != 0 {
            if race_ground && (a, b) == (K_M, K_G) {
                continue;
            }
            return Some(why);
        }
    }
    None
}

pub struct Pred {
    pub room: Room,
    /// the balls' rows after the last step or set (read by the page: room-wasm pred_out)
    pub out: Vec<f64>,
    /// what else the last step did, for the page's world (room-wasm pred_ext): the oil it laid (the count, then x, y,
    /// until, by, trail 1/0, the team it spares, each: physics.ts slicksLaid), the blinks (the count, then id, x0, y0,
    /// x1, y1: blinksDone), the mines that went off (the count, then each one's number)
    pub ext: Vec<f64>,
    /// per ball (by player index) the page's bits for the next step: carries a flag (1), Juke Juice (2), BallPower's
    /// carrier (4)
    bits: Vec<u32>,
    /// the mars balls the page made, by id, in Room.mars's order (predict_state.rs)
    pub(crate) mars_ids: Vec<u8>,
    /// the merge gate's pairs the page lifted (the base's `predPairs`: merge_unproven)
    lifted: u32,
    /// the map made balls of its own (kind `ball`): not played yet (unfit "map balls")
    map_balls: bool,
    /// the kinds the page switched on past the lists here (the base's `predKinds`: predict_modes.rs unfit)
    kinds_on: Vec<String>,
    /// the props as last sent either way (predict_props.rs)
    pub(crate) props: super::predict_props::PredProps,
    /// the balls the page put to sleep (predict_sleep.rs)
    pub(crate) sleep: super::predict_sleep::PredSleep,
    pub sub_keys: Vec<(u8, u32, u32)>,
    pub sub_sets: Vec<(u8, u32, [f64; 4])>,
    pub sub_out: Vec<f64>,
}

/// a ball's numbers in Pred.sub_out
pub const SUB_ROW: usize = 5;

/// the predictor's own part of its room (Room.pred): what the page's world has that the room keeps another way
#[derive(Default)]
pub struct PredRoom {
    /// the balls whose BallPower.carrier is set (the last snapshot's flag: a blink never takes one past a gate)
    pub carrier: Vec<u8>,
    /// the mines as the page's world has them (physics.ts setMines, MineState): each with the tick it went off, if it
    /// has (a replay of that tick throws the balls again; one gone off before isn't looked at again)
    pub mines: Vec<(Mine, Option<u32>)>,
    /// the mines that went off in the last step, by number
    pub fired: Vec<u32>,
    /// Sitter blocks as the page's world has them (sitter.ts setSitters, in the order made): number (the page's own drop
    /// is a negative one), body, shape, the tick it goes
    pub sitters: Vec<(f64, i32, i32, u32)>,
    /// the air for the page (predict_maps.rs)
    pub air: maps::PredAir,
    /// gravity maps (predict_grav.rs), and the layer rows after the last step (predict_layers.rs)
    pub grav: grav::PredGrav,
    /// the bouncy-wall memory by tick, put back before a replay (predict_soft.rs)
    pub soft: super::predict_soft::PredSoft,
    /// what each step leaves for the next (warm starts, the facade's contacts, the posts' kicks) by tick, put back before a
    /// replay (predict_back.rs)
    pub back: super::predict_back::PredBack,
    pub layer_rows: Vec<f64>,
    /// the page's mode answers for each ball (predict_modes.rs)
    pub modes: super::predict_modes::PredModes,
    /// the page's egg answers (predict_egg.rs)
    pub egg: super::predict_egg::PredEgg,
    /// the balls the page's mode fitted (predict_foes.rs)
    pub foes: super::predict_foes::PredFoes,
    /// the Jump 3D engine by tick, loaded before a replay (predict_j3.rs)
    #[cfg(all(feature = "space", floor_only))]
    pub j3: super::predict_j3::PredJ3,
}

/// a ball's row in `out`: id, enabled (1/0), x, y, angle, vx, vy, w, the power ticks its input reads (stunned, slowed,
/// frozen: each counts down in the step), then whether a touch with another ball began in the step (1/0) and the ball's
/// speed, spin and place as it began (sim.rs touch_vel, physics.ts touchVel: the room's tag order, poostTagOrder, reads
/// them after the step); then its power as the step left it (physics.ts BallPower): act, dash, dashCd, blink, oil,
/// oily, lock, hvy, hvOn, action (1/0), grapple, a hook out (1/0) and its x, y, len, end
pub const ROW: usize = 33;
/// pred_pw's flag bits: hvOn, action, magnet, repel
pub const PW_HV_ON: u32 = 1;
pub const PW_ACTION: u32 = 2;
pub const PW_MAGNET: u32 = 4;
pub const PW_REPEL: u32 = 8;

impl Pred {
    /// the predictor's world from the map and the game's base (room_open's shape); nobody in it
    pub fn open(map: &Value, base: &Value) -> Pred {
        Pred::open_with(map, base, false)
    }
    /// (pred-rs) `egg`: with the egg and its posts, as the room makes them on a server: the egg's own world
    /// (predict_obj.rs), never the balls'
    pub fn open_with(map: &Value, base: &Value, egg: bool) -> Pred {
        let mut b = base.clone();
        // (nobody joins: the page adds each ball as it hears of it)
        b["players"] = Value::Array(vec![]);
        // (and no bots fill the seats: from_map's fill to `fillTo`)
        b["fillTo"] = 0.into();
        // (and no mars balls at their spots: the page makes its own later, predict_state.rs)
        b["predMars"] = false.into();
        // (nor the egg and its posts: the page's egg flies in a world of its own, predict_egg.rs)
        b["predEgg"] = egg.into();
        // (nor a mode's big ball: Rally's, Hockey's puck; the page makes its own, predict_egg.rs)
        b["predBig"] = false.into();
        // (nor the map's own balls, kind `ball`: spares the page hears of in the snapshot as of any ball and makes at
        // 0, 0 in that order; made here first they had other body ids than the page's world's. tsoff-6)
        b["predBalls"] = false.into();
        let mut room = Room::from_map(map, &b, &[]).expect("map engine");
        room.phase = PHASE_PLAYING;
        room.no_rated = true;
        room.pred = Some(Box::default());
        // (tsoff-6c: the world's ball shape before anybody's ball is made, as the page's world has it from its first
        // snapshot on (client.ts reconcile: setBallShape, then the balls). A room sets it when a map's world is made
        // and before every step; the predictor's balls are made before its first step, so they were circles in a game
        // of cubes: rs-pred-test k-harbor-cube, the two worlds' shapes at the first step)
        room.set_ball_shape();
        super::predict_modes::open(&mut room);
        // (nobody in it: were anyone made with the room, the page would make that ball twice; refused by name, where
        // this was an assert whose panic the page read as "failed: unreachable": incident rs-pred-map-balls)
        let map_balls = !room.players.is_empty();
        let mut p = Pred { room, out: vec![], ext: vec![], bits: vec![], mars_ids: vec![], lifted: base["predPairs"].as_u64().unwrap_or(0) as u32, map_balls, kinds_on: base["predKinds"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()), props: Default::default(), sleep: Default::default(), sub_keys: vec![], sub_sets: vec![], sub_out: vec![] };
        p.state_open();
        // (a Rapier 3D room's world now, before the first tick, as the server made its own at the room's making:
        // Room::j3_make)
        p.room.j3_make();
        p
    }
    /// what this game needs that the predictor doesn't do yet (the page then keeps the TypeScript predictor), or None
    pub fn unfit(&mut self) -> Option<&'static str> {
        if self.map_balls {
            return Some("map balls");
        }
        let r = &mut self.room;
        if let Some(why) = super::predict_modes::unfit(r, &self.kinds_on) {
            return Some(why);
        }
        // (tsoff-6: each of these map kinds is played once the page switches it on by name, shared/rustSimLive.ts
        // RP_KINDS, after its proof)
        let on = |k: &str| self.kinds_on.iter().any(|x| x == k);
        // (a map's own balls, kind `ball`: the page makes them, predBalls above)
        if !super::spares::map_balls_of(r.map_def()).is_empty() && !on("balls") {
            return Some("map balls");
        }
        if (r.ct.is_some() || r.pit.is_some()) && !on("props") {
            return Some("props");
        }
        // (a gravity map's water and sand keep nothing of a ball's: the input reads where it is, gwet.rs)
        if (r.belts.is_some() || r.water.is_some()) && r.grav.is_none() && !on("belts") {
            return Some("belts");
        }
        // (W9: timed doors follow the clock, button walls the page's feature states: predict_state.rs)
        // (room-wasm-9e: Boost's meters both ways, predict_side.rs)
        // (room-wasm-9e: item pads, the page's own itemStep before the step: predict_side.rs)
        // (Box movement, `boxy`, apart from the host's shapes, `shape`: the box maps play frame for frame; a cube,
        // football, triangle or star does not yet, rs-pred-test k-harbor-cube and the others)
        if r.shape_now() != 0 && !on(if r.boxy_now() { "boxy" } else { "shape" }) {
            return Some("ball shape");
        }
        // (tsoff-6: a big ball where the map moves balls by more than their input. The page's TypeScript predictor
        // plays the floor's timed tilt, the pieces (fans, springs, zones, loops, rails, kickers), a gravity map's own
        // and the floors' stairs on every body the page ever asked the power of (physics.ts tiltPushWay, pieces.ts
        // piecesBefore: `state(b)`), a Mars ball and a mode's big ball among them; the room plays them on the players
        // alone, and so does this predictor. So the two predictors part where such a ball meets one: rs-pred-test
        // pt-ltilt-ctf (the tilt, from the first step) and pt-grav-rally-objs (a fan under Rally's ball). There is no
        // proof of equal frames to lift these on, so they stay with the TypeScript predictor until it is gone. A mode's
        // big ball on a top-down map with pieces was played before this and still is.)
        let mode = r.map_def["mode"].as_str().unwrap_or("ctf");
        let mars_tiles = mode != "rally" && r.map_def["tiles"].as_array().is_some_and(|rows| rows.iter().any(|x| x.as_str().is_some_and(|t| t.contains('Q'))));
        let mode_big = mode == "rally" || (mode == "mini" && r.map_def["mini"].as_str() == Some("hockey"));
        let floors = r.grav.is_some() || r.layers.is_some();
        // (a Mars ball on a top-down map with floors and none of those is played: the layered test maps with Mars
        // balls give the TypeScript predictor's frames, floors-ltile-ctf and five more)
        // (tsoff-6b: lifted by the kind `big`, once rs-pred-test showed which predictor the room agrees with: on these
        // games the Rust predictor is never the only one off the room's snapshots, the TypeScript one is (`truth`))
        if mars_tiles && (r.grav.is_some() || r.pieces.is_some() || r.map_def["tilt"].is_object()) && !on("big") {
            return Some("a Mars ball with pieces, the tilt or gravity");
        }
        if mode_big && floors && !on("big") {
            return Some("a big ball with gravity or floors");
        }
        // (W9: the hazards pack's moving walls and floors and crumbling floors follow the page's trap state:
        // predict_state.rs)
        let k = self.kinds();
        let r = &mut self.room;
        // (Race on ground alone, as race-ringside plays it: no arena, pieces, cannons, Jump, abilities or host rules)
        let race_ground = r.map_def["mode"].as_str() == Some("race")
            && r.sim.ground.is_some()
            && r.sim.shell.is_none()
            && r.pieces.is_none()
            && r.cannons.is_empty()
            && !r.jump_on()
            && r.pz.ab.is_none()
            && !(r.is_private && r.settings["rules"].as_object().is_some_and(|o| !o.is_empty()));
        merge_unproven(k, race_ground, self.lifted)
    }
    /// (batch 6 merge) the kinds of game in this map and game, by the predictor set that opened each: K_W9 (W9: a Mars
    /// ball, timed doors or button walls, moving traps), K_M (W9m: ground and flights, Jump, an arena, pieces or
    /// cannons), K_V (W9v: gravity, floors), K_G (W9g: a mode past the flag games, abilities, a custom game's rules),
    /// K_E (W9e: Eggball, Frisbee, Rally, Hockey, Boost, item pads); the page reads them (pred_kinds) for Light netcode
    pub fn kinds(&mut self) -> u32 {
        let r = &mut self.room;
        let mode = r.map_def["mode"].as_str().unwrap_or("ctf").to_string();
        let mini = r.map_def["mini"].as_str().unwrap_or("").to_string();
        let mars = mode != "rally" && r.map_def["tiles"].as_array().is_some_and(|rows| rows.iter().any(|x| x.as_str().is_some_and(|t| t.contains('Q'))));
        let egg = matches!(mode.as_str(), "egg" | "disc" | "rally") || (mode == "mini" && mini == "hockey");
        let rules = r.is_private && r.settings["rules"].as_object().is_some_and(|o| !o.is_empty());
        let mut k = 0;
        if mars || !r.bwalls.is_empty() || !r.doors.feats.is_empty() || !r.traps.movers.is_empty() || !r.traps.crumbles.is_empty() {
            k |= K_W9;
        }
        // (ramps' or kickers' ground, terrain: W9m's; the flat air a Hover pad's lift needs is W9e's item pads)
        let ground = r.sim.ground.as_ref().is_some_and(|g| g.real() || g.t.is_some());
        if ground || r.sim.shell.is_some() || r.pieces.is_some() || !r.cannons.is_empty() || r.jump_on() {
            k |= K_M;
        }
        if r.grav.is_some() || r.layers.is_some() {
            k |= K_V;
        }
        if (!matches!(mode.as_str(), "ctf" | "nf") && !egg) || r.pz.ab.is_some() || rules {
            k |= K_G;
        }
        if egg || r.boost_on() || r.items_on() {
            k |= K_E;
        }
        if r.ct.is_some() || r.pit.is_some() {
            k |= K_P;
        }
        k
    }
    fn idx(&self, id: u8) -> Option<usize> {
        self.room.players.iter().position(|p| p.id == id)
    }
    /// a ball the page hears of (client.ts ensureBall): made at 0, 0 and disabled; a known one keeps its body
    pub fn ball(&mut self, id: u8, team: u8) {
        if let Some(i) = self.idx(id) {
            self.room.players[i].team = team;
            return;
        }
        let p = self.room.blank_player(id, "", None, team, false);
        self.room.players.push(p);
        self.bits.push(0);
        let i = self.room.players.len() - 1;
        self.room.create_ball(i, 0.0, 0.0);
        let h = self.room.players[i].h;
        self.room.sim.set_active(h, false);
    }
    /// a ball gone from the snapshot (client.ts reconcile: world.destroyBody)
    pub fn remove(&mut self, id: u8) {
        self.sleep_gone(id);
        if self.mars_remove(id) || self.big_remove(id) {
            return;
        }
        let Some(i) = self.idx(id) else { return };
        let (h, sh) = (self.room.players[i].h, self.room.players[i].shape);
        if h >= 0 {
            self.room.sim.destroy_ball(h, sh);
        }
        self.room.players.remove(i);
        self.bits.remove(i);
        self.fit_gone(id);
    }
    /// a ball as the page's world has it now (a snapshot set by reconcile, or one of its guesses): enabled or not, its
    /// place and speed; the facade's calls (setActive, setTransform, setLinearVelocity, setAngularVelocity), each a
    /// no-op where nothing changed, as B3Body's are, so only what the page changed reaches Box2D
    #[allow(clippy::too_many_arguments)]
    pub fn set(&mut self, id: u8, on: bool, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64) {
        let Some(h) = self.idx(id).map(|i| self.room.players[i].h).or_else(|| self.mars_h(id)).or_else(|| self.big_h(id)) else { return };
        // (a ball the page put to sleep wakes when a set changes anything: predict_sleep.rs)
        self.sleep_set(h, on, x, y, a, vx, vy, w);
        #[cfg(all(feature = "space", floor_only))]
        let was_air = self.room.sim.bodies.get(h as usize).is_some_and(|b| b.air3d);
        self.room.sim.set_active(h, on);
        self.room.sim.set_transform(h, x, y, a);
        self.room.sim.set_velocity(h, vx, vy);
        self.room.sim.set_angular_velocity(h, w);
        #[cfg(all(feature = "space", floor_only))]
        self.j3_set(h, was_air);
    }
    /// what a ball steps with next: its keys (the aim above bit 16 as the wire has it), and the page's bits (1 carries
    /// a flag, 2 Juke Juice; from bit 8 its team, when not 0)
    pub fn keys(&mut self, id: u8, keys: u32, bits: u32) {
        let Some(i) = self.idx(id) else { return };
        self.fit_due(i);
        self.room.players[i].keys = keys;
        self.bits[i] = bits;
        super::predict_modes::keys(&mut self.room, id, bits);
        super::predict_egg::keys(&mut self.room, id, bits);
        let team = (bits >> 8) as u8;
        if team != 0 {
            self.room.players[i].team = team;
        }
    }
    /// the power ticks a ball's input reads (physics.ts BallPower stun, slow, frozen; syncPower sets them from a
    /// snapshot, the page's guesses from a Shock, a Slow-mo or a Freeze Bomb it sets off)
    pub fn power(&mut self, id: u8, stun: u32, slow: u32, frozen: u32) {
        let Some(i) = self.idx(id) else { return };
        let p = &mut self.room.players[i];
        p.stun = stun;
        p.slow = slow;
        p.frozen = frozen;
    }
    /// a ball's power as the page's world has it now (physics.ts BallPower: syncPower's from a snapshot, or the page's
    /// own Space turn), the fields the room's input and step read; the fixture made to match its size, mass and bounce
    /// when they changed (physics.ts fitBall, as syncPower calls it)
    /// Rocket's gauge and Spin dash's charge as the page's snapshot gives them (SNAP_SR_MARK's row past the id,
    /// spinrocket.rs sr_wire)
    pub fn pw_sr(&mut self, id: u8, fuel: u32, chg: u32, bits: u32) {
        let Some(i) = self.idx(id) else { return };
        self.room.players[i].pw.sr = super::spinrocket::SrState { fuel, chg: chg & 127, dir: if chg & 128 != 0 { -1 } else { 1 }, charges: bits & 3, burn: bits & 4 != 0, rest: (bits >> 3) & 31 };
    }
    #[allow(clippy::too_many_arguments)]
    pub fn pw(&mut self, id: u8, act: u32, dash: u32, dash_cd: u32, blink: u32, oil: u32, oily: u32, lock: u32, hvy: u32, flags: u32, scale: f64, density: f64, accel: f64, bounce: f64, grapple: u32) {
        let Some(i) = self.idx(id) else { return };
        let p = &mut self.room.players[i];
        p.pw.act = act;
        p.dash = dash;
        p.dash_cd = dash_cd;
        p.pw.blink = blink;
        p.oil = oil;
        p.oily = oily;
        p.hz.lock = lock;
        p.pw.hvy = hvy;
        p.action = flags & PW_ACTION != 0;
        p.pw.magnet = flags & PW_MAGNET != 0;
        p.pw.repel = flags & PW_REPEL != 0;
        p.pw.accel = accel;
        p.grapple = grapple;
        let hv = flags & PW_HV_ON != 0;
        let refit = p.pw.hv_on != hv || p.pw.scale != scale || p.pw.density != density || p.pw.bounce != bounce;
        p.pw.hv_on = hv;
        p.pw.scale = scale;
        p.pw.density = density;
        p.pw.bounce = bounce;
        if refit {
            let h = p.h;
            self.room.sync_bounce(h, bounce);
            self.room.fit_ball(i);
        }
    }
    /// a ball's Grapple hook as the page's world has it (setHooks from the game state, or its own press): none, or x, y,
    /// the rope's length and the tick it lets go
    pub fn hook(&mut self, id: u8, on: bool, x: f64, y: f64, len: f64, end: u32) {
        let Some(i) = self.idx(id) else { return };
        self.room.players[i].hook = on.then_some((x, y, len, end));
    }
    /// the page's world's mines (physics.ts setMines): n, team, x, y, arm, die, layer, the tick it went off (-1 none), each
    pub fn mines(&mut self, list: &[f64]) {
        let pr = self.room.pred.as_mut().unwrap();
        pr.mines = list.chunks_exact(8).map(|m| (Mine { n: m[0] as u32, id: 0, team: m[1] as u8, x: m[2], y: m[3], arm: m[4] as u32, die: m[5] as u32, l: m[6] as u8 }, (m[7] >= 0.0).then_some(m[7] as u32))).collect();
    }
    /// the page's world's Sitter blocks (sitter.ts setSitters): exactly these (n, x, y, die each), the gone ones' bodies
    /// destroyed in the order they were made, then the new ones made in the list's order, each a static box with the
    /// page's PHYS wall friction and restitution
    pub fn sitters(&mut self, list: &[f64], friction: f64, restitution: f64) {
        let r = &mut self.room;
        let mut have = std::mem::take(&mut r.pred.as_mut().unwrap().sitters);
        have.retain(|&(n, h, sh, _)| {
            let keep = list.chunks_exact(4).any(|s| s[0] == n);
            if !keep {
                r.sim.destroy_static(h, sh);
            }
            keep
        });
        for s in list.chunks_exact(4) {
            if have.iter().any(|x| x.0 == s[0]) {
                continue;
            }
            let (h, sh) = r.sim.add_static_box(s[1], s[2], SITTER_HALF, friction, restitution);
            have.push((s[0], h, sh, s[3] as u32));
        }
        r.pred.as_mut().unwrap().sitters = have;
    }
    /// the page's world's tethers (physics.ts setTethers from the game state): ball id pairs, a b a b ...
    pub fn tethers(&mut self, flat: &[u8]) {
        let r = &mut self.room;
        r.tth.flat = flat.to_vec();
        r.tth.gen = r.next.map_gen;
    }
    /// the page's world's team slings due (physics.ts setSlings from the game state): id, at, nx, ny each
    pub fn slings(&mut self, list: &[f64]) {
        let r = &mut self.room;
        r.tm.slings = list.chunks_exact(4).map(|s| super::teammech::Sling { id: s[0] as u8, by: 0, at: s[1] as u32, nx: s[2], ny: s[3] }).collect();
        r.tm.sling_gen = r.next.map_gen;
    }
    /// the page's world's tilt (physics.ts setTiltSwitch, the game state's tiltSw): none, or the tilt with the one before
    /// it (pa 0: none)
    #[allow(clippy::too_many_arguments)]
    pub fn tilt(&mut self, on: bool, x: f64, y: f64, a: f64, from: u32, to: u32, px: f64, py: f64, pa: f64, pto: u32) {
        self.room.pz.tilt.now = on.then(|| super::tiltsw::TiltNow { x, y, a, from, to, pad: 0, by: 0, prev: (pa != 0.0).then_some((px, py, pa, pto)) });
    }
    /// oil the page's world was told of (physics.ts addOil: a server's 'oil' event): a tile wet until `until`
    pub fn oil(&mut self, x: i64, y: i64, until: u32, by: u8, tr: bool, t: u8) {
        let r = &mut self.room;
        if x < 0 || y < 0 || x >= r.w as i64 || y >= r.h as i64 {
            return;
        }
        r.oil.insert(y * r.w as i64 + x, (until, by, tr, t));
    }
    /// a snapshot as the page received it (wire 1, after its expanders), set as reconcile sets it with nothing guessed:
    /// balls not in it go, each in it is made if new, enabled if alive and put where it says; its flags give each
    /// ball's bits, and the keys it held become its keys for the next step. The balls' teams come from `ball`. Returns
    /// the snapshot's tick, or None
    pub fn snap(&mut self, frame: &[u8]) -> Option<u32> {
        let s = snapdec::decode(frame)?;
        let gone: Vec<u8> = self.room.players.iter().map(|p| p.id).filter(|id| !s.balls.iter().any(|b| b.id == *id)).collect();
        for id in gone {
            self.remove(id);
        }
        for b in &s.balls {
            if self.idx(b.id).is_none() {
                self.ball(b.id, 0);
            }
            // (reconcile: a ball that isn't alive is disabled where it was)
            let alive = b.flags & snapdec::BF_ALIVE != 0;
            if alive {
                self.set(b.id, true, b.x as f64, b.y as f64, 0.0, b.vx as f64, b.vy as f64, b.w as f64);
            } else if let Some(i) = self.idx(b.id) {
                let h = self.room.players[i].h;
                self.room.sim.set_active(h, false);
            }
            let carry = b.flags & (snapdec::BF_RED_FLAG | snapdec::BF_BLUE_FLAG | snapdec::BF_NEUTRAL_FLAG) != 0;
            let grip = b.flags & snapdec::BF_GRIP != 0;
            self.keys(b.id, (b.keys & 31) as u32 | (b.xk as u32) << 7, carry as u32 | (grip as u32) << 1 | (carry as u32) << 2);
            // (syncPower: the action key as held then, so the next press is fresh only if it was let go)
            if let Some(i) = self.idx(b.id) {
                self.room.players[i].action = b.keys & 16 != 0;
            }
            // (syncPower: stunned and frozen from the extra block, else the flag's 1; slowed from the Slow-mo block)
            let (frozen, stun) = b.ext.map_or((0, 0), |e| (e[0] as u32, e[1] as u32));
            let stun = if b.ext.is_some() { stun } else { (b.flags & snapdec::BF_STUN != 0) as u32 };
            let frozen = if frozen != 0 { frozen } else { (b.flags & snapdec::BF_FROZEN != 0) as u32 };
            let slow = s.tags.iter().find(|t| t.0 == snapdec::SNAP_SLOW_MARK).and_then(|&(_, at, n)| frame[at..at + n].chunks_exact(3).find(|c| c[0] == b.id).map(|c| c[1] as u32)).unwrap_or(0);
            self.power(b.id, stun, slow, frozen);
        }
        // (Builder run's pieces block: each record set on its piece, predict_props.rs)
        if let Some(&(_, at, n)) = s.tags.iter().find(|t| t.0 == super::buildpieces::SNAP_PIECE_MARK) {
            self.room.bp_take(&frame[at..at + n]);
        }
        Some(s.tick)
    }
    /// one tick (`tick`: the room's tick this step plays, client.ts seq + seqTick; `phase`: the game's phase as the
    /// page has it), then the balls' rows
    pub fn step(&mut self, tick: u32, phase: u8) {
        // (the balls the page says are at rest, now that the step's sets are in: predict_sleep.rs)
        self.sleep_before();
        let r = &mut self.room;
        r.tick = tick;
        r.phase = phase;
        let pr = r.pred.as_mut().unwrap();
        pr.carrier.clear();
        for (i, p) in r.players.iter_mut().enumerate() {
            // (a ball steps when its body is enabled: client.ts stepAll's isActive)
            p.alive = p.h >= 0 && r.sim.body(p.h).active;
            p.carrying = if self.bits[i] & 1 != 0 { 0 } else { -1 };
            p.pu[PU_GRIP] = if self.bits[i] & 2 != 0 { tick + 1 } else { 0 };
            if self.bits[i] & 4 != 0 {
                pr.carrier.push(p.id);
            }
        }
        self.grav_before(tick);
        self.soft_rewind(tick);
        self.back_rewind(tick);
        #[cfg(all(feature = "space", floor_only))]
        self.j3_rewind(tick);
        #[cfg(all(feature = "space", floor_only))]
        self.j3_fix();
        let r = &mut self.room;
        super::predict_modes::step_before(r);
        // (score-blast: where Boostball's big ball is before the step, boostball.rs pred_bb_before)
        r.pred_bb_before();
        if r.sim.sub_n > 1 {
            // (a test room's n sub-steps, as its server runs them: the first with the tick's head, each later one on the
            // ball's keys for it (the page's own, read before each sub-step), then the afters: tickrate.rs)
            let n = r.sim.sub_n;
            let mid = r.step_move_pre(None, &[], false);
            r.sim.step();
            crate::tickrate::first_done(r, mid);
            self.sub_out.clear();
            sub_rows(&self.room, &mut self.sub_out);
            let r = &mut self.room;
            let mut mid = None;
            for k in 1..n {
                for &(id, at, keys) in &self.sub_keys {
                    if at == k {
                        if let Some(p) = r.players.iter_mut().find(|p| p.id == id) {
                            p.keys = keys;
                        }
                    }
                }
                // (a between-ticks message: the ball where the room had it after k sub-steps, angle and spin kept)
                for &(id, at, v) in &self.sub_sets {
                    if at == k {
                        if let Some(p) = r.players.iter().find(|p| p.id == id && p.h >= 0) {
                            let (h, a) = (p.h, r.sim.body(p.h).angle);
                            r.sim.set_transform(h, v[0], v[1], a);
                            r.sim.set_velocity(h, v[2], v[3]);
                        }
                    }
                }
                mid = r.sub_world();
                sub_rows(r, &mut self.sub_out);
            }
            self.sub_keys.clear();
            self.sub_sets.clear();
            let r = &mut self.room;
            r.step_move_post(mid.expect("a tick's last sub-step"));
        } else {
            self.sub_keys.clear();
            self.sub_sets.clear();
            r.step_move(None, &[], false);
        }
        let r = &mut self.room;
        // (what the page's world shows of the step: the oil laid, the blinks, the mines gone off)
        self.ext.clear();
        let at = self.ext.len();
        self.ext.push(0.0);
        for e in &r.events {
            if let Event::Oil { id, x, y, until, tr, t } = *e {
                self.ext.extend_from_slice(&[x as f64, y as f64, until as f64, id as f64, tr as u8 as f64, t as f64]);
                self.ext[at] += 1.0;
            }
        }
        self.ext.push(r.pz.blinks.len() as f64);
        for b in std::mem::take(&mut r.pz.blinks) {
            self.ext.extend_from_slice(&[b.id as f64, b.x0, b.y0, b.x1, b.y1]);
        }
        let fired = &r.pred.as_ref().unwrap().fired;
        self.ext.push(fired.len() as f64);
        self.ext.extend(fired.iter().map(|&n| n as f64));
        // (nothing the touches would read: they don't run here)
        r.events.clear();
        r.contacts.clear();
        r.drops.clear();
        self.sleep_after();
        self.air_after();
        self.can_after();
        self.grav_after(tick);
        self.soft_keep(tick);
        self.back_keep(tick);
        #[cfg(all(feature = "space", floor_only))]
        self.j3_keep(tick);
        self.layers_after();
        self.read();
        self.room.touch_vel.clear();
    }
    /// the balls each ball touches after the last step, as a body's contact list in B3World has them (the newest
    /// touch first: Contact.made): each ball's id, the count, then the ids (client.ts's tag guesses read them)
    pub fn touches(&self) -> Vec<u8> {
        let sim = &self.room.sim;
        let ball = |s: i32| sim.shapes.get(s as usize).and_then(|x| x.as_ref()).filter(|x| x.kind == crate::sim::Kind::Ball).map(|x| x.ball_id);
        let mut pairs: Vec<(u64, u8, u8)> = sim.contacts.values().filter(|c| c.touching).filter_map(|c| Some((c.made, ball(c.sa)?, ball(c.sb)?))).collect();
        pairs.sort_unstable_by(|a, b| b.0.cmp(&a.0));
        let mut o = Vec::with_capacity(2 * self.room.players.len() + 2 * pairs.len());
        for p in &self.room.players {
            o.push(p.id);
            let at = o.len();
            o.push(0);
            for &(_, a, b) in &pairs {
                if a == p.id || b == p.id {
                    o.push(if a == p.id { b } else { a });
                    o[at] += 1;
                }
            }
        }
        o
    }
    /// the world's touching contacts after the last step that have a ball in them, as the world's contact list has them
    /// (newest first): for each, its two sides (0 a ball, 1 a wall or a Sitter block, 2 anything else) and their ball ids
    /// (a wall's: its own material's code and 1, or 0),
    /// the normal from the first to the second, the point count and the first point, and where the body of a side that
    /// is neither ball nor wall is, its speed, and 1 when a metal prop is in it (client.ts clanks: the knocks' sounds;
    /// physics.ts getWorldManifold's normal and points)
    pub fn contacts(&self) -> Vec<f64> {
        let sim = &self.room.sim;
        let sit = &self.room.pred.as_ref().unwrap().sitters;
        let own = |s: i32| sim.own_mat.get(&s).map_or(0.0, |&m| m as f64 + 1.0);
        let side = |s: i32| -> Option<(f64, f64)> {
            let x = sim.shapes.get(s as usize)?.as_ref()?;
            Some(match x.kind {
                crate::sim::Kind::Ball => (0.0, x.ball_id as f64),
                // (tsoff-6: a wall's second number is its own material's code and 1, 0 when it has none: a drawn wall's
                // or block's, sim.rs own_mat, which clanks() reads before the tile's; the knocks said "wall" for a
                // drawn metal wall: rs-pred-test pt-litem-nf)
                crate::sim::Kind::Wall => (1.0, own(s)),
                _ if sit.iter().any(|b| b.2 == s) => (1.0, 0.0),
                // (a mars ball: a ball by its id, as the page's userData has it: predict_state.rs)
                _ if self.mars_of(x.body).is_some() => (0.0, self.mars_of(x.body).unwrap_or(0) as f64),
                // (a wall with a sub-kind is a wall to clanks() too: a one-way floor, a loop, a rail, a kicker, a stair's wall)
                _ if sim.cat_walls.contains(&s) => (1.0, own(s)),
                // (tsoff-6b: a white hole's core is a wall to clanks() too, of the tile's material: the knock said "ball")
                _ if sim.core_walls.contains(&s) => (1.0, 0.0),
                // (a mode's big ball: a ball by its id, as the page's world has its body and speed: predict_egg.rs)
                _ if self.big_of(x.body).is_some() => (0.0, self.big_of(x.body).unwrap_or(0) as f64),
                _ => (2.0, 0.0),
            })
        };
        let mut list: Vec<&crate::sim::Contact> = sim.contacts.values().filter(|c| c.touching && c.enabled).collect();
        list.sort_unstable_by(|a, b| b.made.cmp(&a.made));
        let mut o = vec![];
        for c in list {
            let (Some(a), Some(b)) = (side(c.sa), side(c.sb)) else { continue };
            if a.0 != 0.0 && b.0 != 0.0 {
                continue;
            }
            let other = if a.0 == 2.0 { c.sa } else if b.0 == 2.0 { c.sb } else { -1 };
            // (tsoff-6b: and how fast it moves, a prop's or a pit ball's, which clanks() reads for how hard they met; and
            // whether either side is a metal prop's shape, its clank: contraptions.rs PropBook.mats, code 6)
            let (ox, oy, ovx, ovy) = if other >= 0 { let bd = sim.body(sim.shapes[other as usize].as_ref().unwrap().body); (bd.px, bd.py, bd.vx, bd.vy) } else { (0.0, 0.0, 0.0, 0.0) };
            let metal = sim.props.as_ref().is_some_and(|pb| [c.sa, c.sb].iter().any(|s| pb.mats.get(s) == Some(&6)));
            o.extend_from_slice(&[a.0, a.1, b.0, b.1, c.nx, c.ny, c.count as f64, c.px[0], c.py[0], ox, oy, ovx, ovy, metal as u8 as f64]);
        }
        // (rroom-knock: a Rapier 3D room's balls are in its 3D world, their floor bodies off, so the floor has none of
        // their touches and your own ball never knocked; the 3D world's are added in the same numbers)
        #[cfg(all(feature = "space", floor_only))]
        self.j3_contacts(&mut o);
        o
    }
    /// tag-met (room.rs touch_met, kept by the room's own step here): balls `a` and `b`'s notes as their touch began
    /// last, while they have not come apart: a's vx, vy, w, x, y, then b's; none when they have no such meeting (the
    /// page's poostTagOrder `met`, client.ts with RoomInfo.tm)
    pub fn met(&self, a: u32, b: u32) -> Vec<f64> {
        let h = |id: u32| self.room.players.iter().find(|p| p.id as u32 == id && p.h >= 0).map(|p| p.h);
        let (Some(ha), Some(hb)) = (h(a), h(b)) else { return vec![] };
        self.room.touch_met(ha, hb).map_or(vec![], |(x, y)| vec![x.1, x.2, x.3, x.4, x.5, y.1, y.2, y.3, y.4, y.5])
    }
    pub fn subs(&mut self, n: u32, full: bool) {
        if n > 1 && crate::tickrate::subs(&self.room) != n {
            crate::tickrate::set_world(&mut self.room, crate::tickrate::Ask { n, full, snaps_sub: false });
        }
    }
    /// every ball's row (ROW numbers each), the Box2D state as the world has it
    pub fn read(&mut self) {
        self.out.clear();
        // (a touch begun in this tick's step; a test room's sub-steps, tickrate.rs: in any of them, as room.rs's tag
        // shove reads it (step0..=steps). step0 is steps where a tick is one step)
        let n = self.room.sim.step0;
        for p in &self.room.players {
            let b = self.room.sim.body(p.h);
            self.out.extend_from_slice(&[p.id as f64, if b.active { 1.0 } else { 0.0 }, b.px, b.py, b.angle, b.vx, b.vy, b.w, p.stun as f64, p.slow as f64, p.frozen as f64]);
            match self.room.touch_vel.get(&p.h).filter(|t| t.0 >= n) {
                Some(&(_, vx, vy, w, px, py)) => self.out.extend_from_slice(&[1.0, vx, vy, w, px, py]),
                None => self.out.extend_from_slice(&[0.0; 6]),
            }
            let (hk, hx, hy, hl, he) = p.hook.map_or((0.0, 0.0, 0.0, 0.0, 0.0), |(x, y, l, e)| (1.0, x, y, l, e as f64));
            self.out.extend_from_slice(&[p.pw.act as f64, p.dash as f64, p.dash_cd as f64, p.pw.blink as f64, p.oil as f64, p.oily as f64, p.hz.lock as f64, p.pw.hvy as f64, p.pw.hv_on as u8 as f64, p.action as u8 as f64, p.grapple as f64, hk, hx, hy, hl, he]);
        }
        self.mars_rows();
        self.big_rows();
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// sitter.ts sittersTick, before the step: each of the page's blocks solid until its tick to go
    pub(crate) fn pred_sitters_tick(&mut self) {
        let t = self.tick;
        let list: Vec<(i32, u32)> = self.pred.as_ref().unwrap().sitters.iter().map(|s| (s.1, s.3)).collect();
        for (h, die) in list {
            self.sim.set_active(h, t < die);
        }
    }
    /// physics.ts mineTicks after the step, as the page's world plays it: an armed mine not gone off goes off when a ball
    /// of another team on the floor comes within reach of it, or by itself at its time, and is marked with the tick; a
    /// mine marked with this tick (a replay of it) throws the balls near again, one marked with another doesn't
    pub(crate) fn pred_mine_ticks(&mut self) {
        let t = self.tick;
        self.pred.as_mut().unwrap().fired.clear();
        if self.pred.as_ref().unwrap().mines.is_empty() {
            return;
        }
        // (the world's body list: newest first)
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        for mi in 0..self.pred.as_ref().unwrap().mines.len() {
            let (m, fired) = self.pred.as_ref().unwrap().mines[mi].clone();
            if fired.is_some_and(|f| f != t) {
                continue;
            }
            if fired.is_none() {
                let mut go = t >= m.die;
                if !go && t >= m.arm {
                    go = order.iter().any(|&k| {
                        let p = &self.players[k];
                        if !self.sim.body(p.h).active || self.airborne(k) || p.team == 0 || p.team == m.team || p.pw.fl.floor != m.l {
                            return false;
                        }
                        let b = self.sim.body(p.h);
                        (b.px - m.x) * (b.px - m.x) + (b.py - m.y) * (b.py - m.y) < MINE_TRIGGER * MINE_TRIGGER
                    });
                }
                if !go {
                    continue;
                }
                let pr = self.pred.as_mut().unwrap();
                pr.mines[mi].1 = Some(t);
                pr.fired.push(m.n);
            }
            let (br, bi) = (self.phys.bomb_radius, self.phys.bomb_impulse);
            for &k in &order {
                let h = self.players[k].h;
                if !self.sim.body(h).active || self.airborne(k) || self.players[k].frozen > 0 || self.players[k].pw.fl.floor != m.l {
                    continue;
                }
                let (qx, qy, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
                let (dx, dy) = (qx - m.x, qy - m.y);
                let d = js_hypot(dx, dy);
                if d > br {
                    continue;
                }
                let kk = bi * (1.0 - d / br);
                self.sim.set_velocity(h, vx + (if d > 1e-4 { dx / d } else { 0.0 }) * kk, vy + (if d > 1e-4 { dy / d } else { -1.0 }) * kk);
                self.ab_knock(k, kk);
            }
        }
    }
}

#[cfg(test)]
mod merge_tests {
    use super::*;
    /// (batch 6 merge) each set's kinds alone and the pairs its base had are played; the pairs no base had are refused,
    /// but Race on ground alone
    #[test]
    fn merge_unproven_pairs() {
        for k in [0, K_W9, K_M, K_V, K_G, K_E, K_M | K_V, K_W9 | K_E, K_M | K_E, K_G | K_E, K_W9 | K_M | K_G | K_E] {
            let refused = merge_unproven(k, false, 0).is_some();
            let want = UNPROVEN.iter().any(|(a, b, _)| k & a != 0 && k & b != 0);
            assert_eq!(refused, want, "kinds {k}");
        }
        assert_eq!(merge_unproven(K_W9 | K_M, false, 0), Some("unproven: W9 with W9m"));
        assert_eq!(merge_unproven(K_G | K_V, false, 0), Some("unproven: W9g with W9v"));
        assert_eq!(merge_unproven(K_E | K_V, false, 0), Some("unproven: W9e with W9v"));
        assert_eq!(merge_unproven(K_M | K_G, false, 0), Some("unproven: W9m with W9g"));
        assert_eq!(merge_unproven(K_M | K_G, true, 0), None);
        assert_eq!(merge_unproven(K_M | K_G | K_W9, true, 0), Some("unproven: W9 with W9m"));
        assert!(merge_unproven(K_M | K_V, false, 0).is_none() && merge_unproven(K_W9 | K_M | K_G | K_E, false, 0).is_some());
        // (tsoff-6: a lifted pair is played, the others still refused, each by its own bit)
        for (i, (a, b, why)) in UNPROVEN.into_iter().enumerate() {
            assert_eq!(merge_unproven(a | b, false, 0), Some(why));
            assert_eq!(merge_unproven(a | b, false, 1 << i), None);
            assert_eq!(merge_unproven(a | b, false, !(1u32 << i)), Some(why));
        }
        assert_eq!(merge_unproven(K_W9 | K_M | K_V, false, 1), Some("unproven: W9 with W9v"));
        assert_eq!(merge_unproven(K_W9 | K_M | K_V, false, 1 | 4), None);
    }
}

fn sub_rows(r: &Room, o: &mut Vec<f64>) {
    for p in &r.players {
        let b = r.sim.body(p.h);
        o.extend_from_slice(&[p.id as f64, b.px, b.py, b.vx, b.vy]);
    }
}
