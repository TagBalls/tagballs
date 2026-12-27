//! Party mini-games, part 15 (mini.rs is the frame): Boostball (server/minis/groupH.ts Boostball, shared/boostball.ts,
//! shared/boostballRules.ts; its arena Skyvault is an arena with a ceiling: shell.rs). The big ball is the rally
//! ball's body with BB_PUCK's size, weight and bounce (physics.ts createPuck, CAT_PUCK | CAT_AIR), made in the mode's
//! constructor (after the world, the mars balls and the egg) on the map's ball spot, else the middle, with a height of
//! its own (z, vz, sf). In the arena it rides the surface as a ball does (shellMove with its own gravity and bounces)
//! and the balls hit it in 3D after the step (bbContacts: in id order, pushed apart by their masses, the hit along the
//! line between them with its rise scaled, harder from a boosting or flying ball, a jump into it popping it up); the
//! physics' own contact between them is off (the pre-solve, sim.rs). Its centre over an end zone tile scores for the
//! other team (the scorer's point and cap, the assist), then everyone plays on CELEBRATE ticks and a kickoff puts them
//! on their kickoff spots with the ball in the middle, meters back to the start and the pads up, held still KICKOFF
//! ticks; a goal's shockwave pushes every ball away from the net. Ram pops (rules.ts bbDemo, on by default): ramming an
//! enemy hard from behind or the side pops it (the pre-solve's rammed, sim.rs), credited to the hitter. At the clock a
//! tie goes to overtime, the next goal wins. Boost's longer meter: on 2 ticks of every 7 the thrust is free
//! (bbBoostFree, boost.rs and shell.rs). Bots through the bot brain (brainx.rs): the ball, the kickoff runs, the pads
//! and each ball's meter and height ride as "x".
//! On open ground (Boostball Bowl, terrain.rs) the physics' own contact does the push: the pre-solve lets a ball and the
//! big ball meet only when their heights overlap as upright cylinders (a harder hit from a boosting or flying ball),
//! the post-solve's push gives the big ball its climb, and it rolls down slopes and takes off over a lip.
use super::mini::Game;
use super::shell::{js_hypot3, shell_move, Move, MoveBody};
use crate::sim::Kind;
use super::*;
use serde_json::json;

/// boostball.ts BB
pub const BB_RADIUS: f64 = 1.35;
const BB_DENSITY: f64 = 0.12;
pub(crate) const BB_DAMPING: f64 = 0.22;
const BB_AIR_DAMPING: f64 = 0.06;
const BB_RESTITUTION: f64 = 0.7;
const BB_HIT_BOOSTED: f64 = 1.0;
const BB_GRAVITY: f64 = 14.0;
const BB_BOUNCE: f64 = 0.55;
const BB_BOUNCE_MIN: f64 = 2.2;
const BB_HOP_KICK: f64 = 5.0;
const BB_LIFT_SHARE: f64 = 0.6;
const BB_MAX_CLIMB: f64 = 11.0;
/// BB.maxSpeed: the most it rolls on terrain; terrain.ts TERRAIN.maxSlope, roll, lift
const BB_MAX_SPEED: f64 = 26.0;
const TERRAIN_MAX_SLOPE: f64 = 3.08;
const TERRAIN_ROLL: f64 = 5.0 / 7.0;
const TERRAIN_LIFT: f64 = 0.001;
/// air.ts CAT_PUCK | CAT_AIR
const BB_CAT: i32 = 0x8 | 0x4;
/// boostballRules.ts BB_TIMES: round(2.5 * TICK_RATE), 3 * TICK_RATE
const CELEBRATE: u32 = 150;
const KICKOFF: u32 = 180;
/// groupH.ts ASSIST_SECS
const ASSIST_TICKS: u32 = 8 * 60;
/// groupH.ts RAM
const RAM_SPEED: f64 = 9.0;
const RAM_HEAD_ON: f64 = 0.4;
pub(crate) const BLAST_REACH: f64 = 30.0;
pub(crate) const BLAST_NEAR: f64 = 17.0;
pub(crate) const BLAST_CAP: f64 = 20.0;
pub(crate) const BLAST_LIFT: f64 = 12.0;
pub(crate) const BLAST_LIFT_MIN: f64 = 1.5;
pub(crate) const BLAST_CEIL_GAP: f64 = 0.5;
/// boost.ts BOOST.start
const BOOST_START: u32 = 66;

/// Boostball's own state
#[derive(Clone, Debug)]
pub struct Bb {
    pub(crate) h: i32,
    spot: (f64, f64),
    goals: [(f64, f64); 2],
    pub(crate) hold_until: u32,
    goal_at: u32,
    net: u8,
    ot: bool,
    last_touch: u8,
    /// touches in order, a run of one ball's touches one entry with its last tick (at most 8)
    touches: Vec<(u8, u32)>,
    scorer: u8,
    assist: u8,
    /// Ram pops found by the pre-solve, waiting for the next step() past the hold (attacker, victim)
    demos: Vec<(u8, u8)>,
    hud_until: u32,
    /// the bots' kickoff run: each team's end tick (BotBrain.kickWindow, a Map in its first-set order)
    kick: Vec<(u8, u32)>,
    /// the big ball's height (bbAirOf): z, vz, sf
    pub(crate) air: (f64, f64, u8),
    /// (open ground) each contact's first normal impulse as last read (key, the contact's make, impulse)
    imp: Vec<(i64, u64, f64)>,
    /// (the page's predictor, score-blast) the page's room plays the goal's shockwave (RoomInfo.sb), and the big ball
    /// was over an end zone before this step
    pred_blast: bool,
    pre_in: bool,
    /// (the page's predictor, blast-air) the page's room throws the balls up too (RoomInfo.ba); a server's room always
    pred_air: bool,
}
impl Default for Bb {
    fn default() -> Self {
        Bb { h: -1, spot: (0.0, 0.0), goals: [(0.0, 0.0); 2], hold_until: 0, goal_at: 0, net: 0, ot: false, last_touch: 0, touches: vec![], scorer: 0, assist: 0, demos: vec![], hud_until: 0, kick: vec![], air: (0.0, 0.0, 0), imp: vec![], pred_blast: false, pre_in: false, pred_air: false }
    }
}

/// the shockwave's push (score-blast, BLAST_*) on a ball at (x, y) going (vx, vy), from `o`; `out`: the way out where
/// the ball is on `o` itself. Its new velocity, or None out of reach
pub(crate) fn blast_push(ball: (f64, f64, f64, f64), o: (f64, f64), out: (f64, f64)) -> Option<(f64, f64)> {
    let (x, y, vx, vy) = ball;
    let (dx, dy) = (x - o.0, y - o.1);
    let d = js_hypot(dx, dy);
    if d >= BLAST_REACH {
        return None;
    }
    let (nx, ny) = if d > 1e-4 { (dx / d, dy / d) } else { out };
    let floor = BLAST_NEAR * (1.0 - d / BLAST_REACH);
    let along = vx * nx + vy * ny;
    let away = along.max(floor);
    let (mut ux, mut uy) = (vx - nx * along + nx * away, vy - ny * along + ny * away);
    let sp = js_hypot(ux, uy);
    let most = BLAST_CAP.max(js_hypot(vx, vy));
    if sp > most {
        ux *= most / sp;
        uy *= most / sp;
    }
    Some((ux, uy))
}
/// (blast-air, BLAST_LIFT*) the shockwave's lift on a ball `d` tiles (plan) from the net's middle: the climb it raises the
/// ball's to, cut where `room` (an arena: how far under its ceiling, less BLAST_CEIL_GAP, the ball's bottom can rise;
/// None: open sky) and gravity `g` say the throw would top out higher; None out of reach or under BLAST_LIFT_MIN
pub(crate) fn blast_lift(d: f64, room: Option<f64>, g: f64) -> Option<f64> {
    if !(d < BLAST_REACH) {
        return None;
    }
    let mut up = BLAST_LIFT * (1.0 - d / BLAST_REACH);
    if let Some(room) = room {
        up = up.min((2.0 * g * (room - BLAST_CEIL_GAP).max(0.0)).sqrt());
    }
    (up >= BLAST_LIFT_MIN).then_some(up)
}

/// is this map Boostball's (bbBoostFree's map test, airTagsOn's)
pub(crate) fn bb_map(map: &Value) -> bool {
    map["mode"].as_str() == Some("mini") && map["mini"].as_str() == Some("boostball")
}
/// boostballRules.ts bbBoostFree: in Boostball the meter isn't spent on ticks 3 and 6 of every 7 (BB_BOOST_LONG)
pub(crate) fn bb_boost_free(map: &Value, tick: u32) -> bool {
    bb_map(map) && (tick % 7 == 3 || tick % 7 == 6)
}
/// boostballRules.ts bbSpot: the map's ball spot (Mode pieces), else the middle
fn bb_spot(map: &Value, w: usize, h: usize) -> (f64, f64) {
    let m = map["marks"].as_array().and_then(|a| a.iter().find(|m| m["k"].as_str() == Some("ball")).map(|m| (m["x"].as_f64().unwrap_or(f64::NAN), m["y"].as_f64().unwrap_or(f64::NAN))));
    m.unwrap_or((w as f64 / 2.0, h as f64 / 2.0))
}

/// the constructor's createPuck on a Boostball map, BB_PUCK: the body on the ball spot. (h, spot)
pub(crate) fn create(w: i32, map: &Value, gw: usize, gh: usize, ph: &Value, shapes: &mut Vec<Value>) -> Option<(i32, (f64, f64))> {
    if !bb_map(map) {
        return None;
    }
    let (x, y) = bb_spot(map, gw, gh);
    let (r, fr, ad) = (BB_RADIUS, num(ph, "puckFriction"), num(ph, "angularDamping"));
    let mass = BB_DENSITY * std::f64::consts::PI * r * r;
    let inertia = mass * (0.5 * r * r + 0.0);
    let (h, sh) = unsafe {
        let h = crate::tb2::tb_body_create(w, 2, x as f32, y as f32, 0.0, BB_DAMPING as f32, ad as f32, 1.0, 0);
        crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
        crate::tb2::tb_def(BB_DENSITY as f32, fr as f32, BB_RESTITUTION as f32, BB_CAT, 65535, 0, 18);
        let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
        crate::tb2::tb_shape_set_fast(sh, 1);
        crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
        (h, sh)
    };
    shapes.push(json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "puck", "id": null, "friction": fr, "restitution": BB_RESTITUTION, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
    Some((h, (x, y)))
}
/// (score-blast) a predictor's room on a Boostball map: no body (-1: the page makes it, pred_bb_made), the ball's spot, so
/// bb_take sets the spot and the goals the shockwave pushes from as a room's
pub(crate) fn pred_spot(base: &Value, map: &Value, gw: usize, gh: usize) -> Option<(i32, (f64, f64))> {
    (base["predBig"].as_bool() == Some(false) && bb_map(map)).then(|| (-1, bb_spot(map, gw, gh)))
}
fn num(v: &Value, k: &str) -> f64 {
    v[k].as_f64().unwrap_or_else(|| panic!("no {k}"))
}

/// groupH.ts rammed: the attacker's own speed into the other (in 3D in an arena with a ceiling) at least RAM.speed,
/// the other coming back at it at most RAM.headOn of that. Each: (x, y, vx, vy, z, vz, r)
pub(crate) fn rammed(a: (f64, f64, f64, f64, f64, f64, f64), v: (f64, f64, f64, f64, f64, f64, f64)) -> bool {
    let (dx, dy) = (v.0 - a.0, v.1 - a.1);
    let dz = v.4.max(0.0) + v.6 - a.4.max(0.0) - a.6;
    let d = { let d = js_hypot3(dx, dy, dz); if d == 0.0 || d.is_nan() { 1.0 } else { d } };
    let into = (a.2 * dx + a.3 * dy + a.5 * dz) / d;
    let back = -(v.2 * dx + v.3 * dy + v.5 * dz) / d;
    into >= RAM_SPEED && back <= into * RAM_HEAD_ON
}

/// boostballRules.ts bbKickoffSpots: by team, two in front either side of the line to the ball, one further back, one
/// by the goal, mirrored for the other team
fn kickoff_spots(goals: &[(f64, f64); 2], ball: (f64, f64), team: u8) -> [(f64, f64); 4] {
    let g = goals[team as usize - 1];
    let (ux, uy) = (ball.0 - g.0, ball.1 - g.1);
    let l = { let l = js_hypot(ux, uy); if l == 0.0 { 1.0 } else { l } };
    let (ux, uy) = (ux / l, uy / l);
    let (nx, ny) = (-uy, ux);
    let k = if team == 1 { 1.0 } else { -1.0 };
    let spot = |back: f64, side: f64| (ball.0 - ux * back + nx * side * k, ball.1 - uy * back + ny * side * k);
    [spot(7.0, 3.5), spot(7.0, -3.5), spot(13.0, 0.0), spot(19f64.min(l - 3.0), 2.0)]
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn bb_ref(&self) -> Option<&Bb> {
        match &self.mini.as_ref()?.game {
            Game::Bb(d) => Some(d),
            _ => None,
        }
    }
    fn bb(&mut self) -> &mut Bb {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Bb(d) => d,
            _ => unreachable!(),
        }
    }
    /// the built room takes the ball made with its world, its spot and the goals (bbGoals: the middle of each team's
    /// end zone tiles, else 2 tiles in from its end)
    pub(crate) fn bb_take(&mut self, puck: Option<(i32, (f64, f64))>) {
        let Some((h, spot)) = puck else { return };
        if self.bb_ref().is_none() {
            return;
        }
        let mid = |team: u8| {
            let zs: Vec<&Feat> = self.feats.iter().filter(|f| f.kind == FeatKind::Endzone && f.team == team).collect();
            if zs.is_empty() {
                return (if team == 1 { 2.0 } else { self.w as f64 - 2.0 }, self.h as f64 / 2.0);
            }
            (zs.iter().fold(0.0, |a, f| a + f.cx) / zs.len() as f64, zs.iter().fold(0.0, |a, f| a + f.cy) / zs.len() as f64)
        };
        let goals = [mid(1), mid(2)];
        let d = self.bb();
        d.h = h;
        d.spot = spot;
        d.goals = goals;
    }
    /// hold(p): everyone holds still through a kickoff
    pub(crate) fn bb_hold(&self) -> bool {
        self.bb_ref().map_or(false, |d| self.tick < d.hold_until)
    }
    /// bigAir(): the big ball's height for the arena's block
    pub(crate) fn bb_big_air(&self) -> Option<(f64, f64, u8)> {
        self.bb_ref().filter(|d| d.h >= 0).map(|d| (d.air.0, d.air.1, d.air.2))
    }
    /// snaps(): the big ball's record, in the air (BF_AIR with z and vz) while it's up
    pub(crate) fn bb_snap(&self) -> Option<((f64, f64, f64, f64, f64), Option<(f64, f64)>)> {
        let d = self.bb_ref().filter(|d| d.h >= 0)?;
        let b = self.sim.body(d.h);
        Some(((b.px, b.py, b.vx, b.vy, b.w), (d.air.0 > 0.0).then_some((d.air.0, d.air.1))))
    }
    /// Room.heldTick: the big ball still too (its height left as it is)
    pub(crate) fn bb_still(&mut self) {
        if let Some(h) = self.bb_ref().map(|d| d.h).filter(|&h| h >= 0) {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
    /// bbPlace and place(): the ball on its spot, still, on the floor, nobody's touch
    fn bb_place(&mut self) {
        let d = self.bb_ref().unwrap();
        let (h, (x, y)) = (d.h, d.spot);
        if h >= 0 {
            self.sim.set_transform(h, x, y, 0.0);
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
        let d = self.bb();
        d.air = (0.0, 0.0, 0);
        d.last_touch = 0;
        d.touches.clear();
    }
    /// touched(id): the last toucher, and the touches' list
    fn bb_touched(&mut self, id: u8) {
        let t = self.tick;
        let d = self.bb();
        d.last_touch = id;
        match d.touches.last_mut() {
            Some(l) if l.0 == id => l.1 = t,
            _ => {
                d.touches.push((id, t));
                if d.touches.len() > 8 {
                    d.touches.remove(0);
                }
            }
        }
    }
    /// assistFor(by): the teammate who touched it last before the scorer, within ASSIST_SECS, no enemy touch between
    fn bb_assist_for(&self, by: usize) -> u8 {
        let d = self.bb_ref().unwrap();
        let byid = self.players[by].id;
        for &(id, tick) in d.touches.iter().rev() {
            if id == byid {
                continue;
            }
            if self.tick - tick > ASSIST_TICKS {
                return 0;
            }
            return self.idx(id).filter(|&k| self.players[k].team == self.players[by].team).map_or(0, |k| self.players[k].id);
        }
        0
    }
    /// sync(): the data the page and prediction read
    fn bb_sync(&mut self) {
        let d = self.bb_ref().unwrap();
        let mut v = json!({ "hold": d.hold_until, "ot": if d.ot { 1 } else { 0 }, "spot": [super::mini::jn(d.spot.0), super::mini::jn(d.spot.1)], "goal": d.goal_at, "net": d.net });
        if d.goal_at != 0 {
            v["by"] = json!(d.scorer);
            v["as"] = json!(d.assist);
        }
        self.mini.as_mut().unwrap().data = Some(v);
    }
    /// setup()
    pub(crate) fn bb_setup(&mut self) {
        self.bb_place();
        let d = self.bb();
        d.hold_until = 0;
        d.goal_at = 0;
        d.ot = false;
        self.mini.as_mut().unwrap().hud.clear();
        self.bb_sync();
    }
    /// noteKickoff(team, until)
    fn bb_note_kickoff(&mut self, team: u8, until: u32) {
        let d = self.bb();
        match d.kick.iter_mut().find(|k| k.0 == team) {
            Some(k) => k.1 = until,
            None => d.kick.push((team, until)),
        }
    }
    /// begin(): the ball on its spot, the attackers' kickoff runs
    pub(crate) fn bb_begin(&mut self) {
        self.bb_place();
        let t = self.tick + 75;
        self.bb_note_kickoff(1, t);
        self.bb_note_kickoff(2, t);
    }
    /// kickoffSpots(): everyone on a kickoff spot (popped balls back at once), meters back to the start
    pub(crate) fn bb_kickoff_spots(&mut self) {
        let d = self.bb_ref().unwrap();
        let (goals, spot) = (d.goals, d.spot);
        for team in [1u8, 2] {
            let spots = kickoff_spots(&goals, spot, team);
            let mut mine: Vec<usize> = self.mini_playing().into_iter().filter(|&k| self.players[k].team == team).collect();
            mine.sort_by_key(|&k| self.players[k].id);
            for (i, &k) in mine.iter().enumerate() {
                let s = spots[i % spots.len()];
                let at = (s.0 + (i / spots.len()) as f64 * 0.6, s.1);
                let h = self.players[k].h;
                if !self.players[k].alive || h < 0 {
                    self.mode_respawn_at(k, Some(at));
                } else {
                    self.sim.set_transform(h, at.0, at.1, 0.0);
                    self.sim.set_velocity(h, 0.0, 0.0);
                    self.sim.set_angular_velocity(h, 0.0);
                    self.players[k].ppx = at.0;
                    self.players[k].ppy = at.1;
                    let a = self.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(h));
                    if a.z > 0.0 || a.sf != 0 {
                        self.shell_land(k);
                    }
                }
                if self.players[k].h >= 0 {
                    // (setBoost: the start's meter, not boosting)
                    self.players[k].pw.boost = BOOST_START;
                    self.players[k].pw.boost_on = false;
                }
            }
        }
    }
    /// kickoff(): the ball in the middle, everyone on their spots, pads up, held still
    fn bb_kickoff(&mut self) {
        self.bb().goal_at = 0;
        self.bb_place();
        self.bb_kickoff_spots();
        self.boost_reset();
        let hold = self.tick + KICKOFF;
        self.bb().hold_until = hold;
        self.bb_note_kickoff(1, hold + 75);
        self.bb_note_kickoff(2, hold + 75);
        self.bb_sync();
    }
    /// afterStep()'s rules, every tick: the ball's height (held on its spot through a countdown or a kickoff), the
    /// hits after the step in the arena; then the frame's step while the round is live (mini.rs)
    pub(crate) fn bb_after_rules(&mut self) {
        // (the Ram pops the step's pre-solve found, kept for step())
        let rams = std::mem::take(&mut self.sim.rams);
        self.bb().demos.extend(rams);
        if self.phase == PHASE_COUNTDOWN || self.tick < self.bb_ref().unwrap().hold_until {
            self.bb_place();
            return;
        }
        if self.bb_ref().unwrap().h < 0 {
            return;
        }
        let hit = self.bb_step();
        for id in hit {
            self.bb_touched(id);
        }
    }
    /// bbStep: one tick of the big ball's height after the step (in the arena: shellMove, then the hits); the ids that
    /// touched it
    pub(crate) fn bb_step(&mut self) -> Vec<u8> {
        let h = self.bb_ref().unwrap().h;
        let Some(s) = self.sim.shell.clone() else {
            // (open ground: its own fall and bounce; on terrain, the Bowl, it rolls down slopes and takes off over a lip)
            let (mut z, mut vz) = { let d = self.bb_ref().unwrap(); (d.air.0, d.air.1) };
            let terr = self.sim.ground.as_ref().and_then(|g| g.t.clone());
            if z <= 0.0 && terr.is_some() {
                let t = terr.unwrap();
                let (qx, qy, vx0, vy0) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
                let s0 = t.sample(qx, qy);
                let (mut hx, mut hy) = (s0.hx, s0.hy);
                let s2 = hx * hx + hy * hy;
                if s2 > TERRAIN_MAX_SLOPE * TERRAIN_MAX_SLOPE {
                    let k = TERRAIN_MAX_SLOPE / s2.sqrt();
                    hx *= k;
                    hy *= k;
                }
                let climb = hx * vx0 + hy * vy0;
                let h0 = s0.h;
                let dt = crate::sim::DT;
                let hn = t.sample(qx + vx0 * dt, qy + vy0 * dt).h;
                if vx0 * vx0 + vy0 * vy0 > 1.0 && h0 + climb * dt - 0.5 * BB_GRAVITY * dt * dt - hn > TERRAIN_LIFT {
                    vz = climb;
                    z = 1e-6;
                } else if hx != 0.0 || hy != 0.0 {
                    let s1 = t.sample(qx, qy);
                    let curv = vx0 * vx0 * s1.hxx + 2.0 * vx0 * vy0 * s1.hxy + vy0 * vy0 * s1.hyy;
                    let k = ((TERRAIN_ROLL * BB_GRAVITY + curv) / (1.0 + hx * hx + hy * hy)) * dt;
                    let (mut vx, mut vy) = (vx0 - hx * k, vy0 - hy * k);
                    let sp = js_hypot(vx, vy);
                    if sp > BB_MAX_SPEED {
                        vx *= BB_MAX_SPEED / sp;
                        vy *= BB_MAX_SPEED / sp;
                    }
                    self.sim.set_velocity(h, vx, vy);
                }
            } else if z > 0.0 {
                vz -= BB_GRAVITY * crate::sim::DT;
                z += vz * crate::sim::DT;
                if z <= 0.0 {
                    if -vz > BB_BOUNCE_MIN {
                        vz = -vz * BB_BOUNCE;
                        z = 1e-6;
                    } else {
                        z = 0.0;
                        vz = 0.0;
                    }
                }
            }
            let d = self.bb();
            d.air.0 = z;
            d.air.1 = vz;
            self.bb_damping(h);
            return vec![];
        };
        let a = self.bb_ref().unwrap().air;
        let st = self.sim.body(h);
        let mut mb = MoveBody { x: st.px, y: st.py, vx: st.vx, vy: st.vy, damping: st.damping, z: a.0, vz: a.1, sf: a.2 };
        shell_move(&s, &mut mb, BB_RADIUS, &Move { g: BB_GRAVITY, floor_e: BB_BOUNCE, floor_min: BB_BOUNCE_MIN, wall_e: 0.6, stick: None });
        let angle = self.sim.body(h).angle;
        self.sim.set_transform(h, mb.x, mb.y, angle);
        self.sim.set_velocity(h, mb.vx, mb.vy);
        self.bb().air = (mb.z, mb.vz, mb.sf);
        let hit = self.bb_contacts(h);
        self.bb_damping(h);
        hit
    }
    /// the ball's drag: the air's while it's up, the floor's on it
    fn bb_damping(&mut self, h: i32) {
        let d = if self.bb_ref().unwrap().air.0 > 0.0 { BB_AIR_DAMPING } else { BB_DAMPING };
        if self.sim.bodies[h as usize].damping != d {
            self.sim.bodies[h as usize].damping = d;
            unsafe { crate::tb2::tb_body_set_damping(h, d as f32, self.phys.angular_damping as f32) };
        }
    }
    /// bbContacts: every ball overlapping the big ball in 3D, in id order: pushed apart by their masses along the line
    /// between them (a ball on the floor only across it), and the hit if they're closing
    fn bb_contacts(&mut self, ph: i32) -> Vec<u8> {
        let mut list: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0 && self.sim.bodies[self.players[k].h as usize].active).collect();
        list.sort_by_key(|&k| self.players[k].id);
        let mut hit = vec![];
        let mb = BB_DENSITY * std::f64::consts::PI * BB_RADIUS * BB_RADIUS;
        for k in list {
            let bh = self.players[k].h;
            let mut pa = self.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(bh));
            let r = self.radius_of(k);
            let mut a = self.bb_ref().unwrap().air;
            let (qx, qy) = (self.sim.body(ph).px, self.sim.body(ph).py);
            let (px, py) = (self.sim.body(bh).px, self.sim.body(bh).py);
            let (hc, hp) = (a.0 + BB_RADIUS, pa.z + r);
            let (mut dx, mut dy, mut dz) = (qx - px, qy - py, hc - hp);
            let d = js_hypot3(dx, dy, dz);
            let rr = BB_RADIUS + r;
            if d >= rr || d < 1e-6 {
                continue;
            }
            dx /= d;
            dy /= d;
            dz /= d;
            hit.push(self.players[k].id);
            let mp = self.players[k].mass;
            let grounded = pa.z <= 0.0;
            let (over, kb, kp) = (rr - d, mp / (mb + mp), mb / (mb + mp));
            let (bx, by, nbx, nby) = (qx + dx * over * kb, qy + dy * over * kb, px - dx * over * kp, py - dy * over * kp);
            let (mut bz, mut pz) = (hc + dz * over * kb, hp - dz * over * kp);
            if grounded {
                bz += hp - pz;
                pz = hp;
            }
            if bz < BB_RADIUS {
                bz = BB_RADIUS;
            }
            let pang = self.sim.body(ph).angle;
            self.sim.set_transform(ph, bx, by, pang);
            let bang = self.sim.body(bh).angle;
            self.sim.set_transform(bh, nbx, nby, bang);
            if bz > BB_RADIUS + 1e-9 {
                a.0 = bz - BB_RADIUS;
            }
            if !grounded {
                pa.z = (pz - r).max(1e-6);
            }
            let (mut nx, mut ny, mut nz) = (dx, dy, dz * BB_LIFT_SHARE);
            let nl = js_hypot3(nx, ny, nz);
            nx /= nl;
            ny /= nl;
            nz /= nl;
            let (vbx, vby) = (self.sim.body(ph).vx, self.sim.body(ph).vy);
            let (vpx, vpy) = (self.sim.body(bh).vx, self.sim.body(bh).vy);
            let vn = (vbx - vpx) * nx + (vby - vpy) * ny + (a.1 - if grounded { 0.0 } else { pa.vz }) * nz;
            if vn >= 0.0 {
                self.bb().air = a;
                if !grounded {
                    self.sim.ground.as_mut().unwrap().air.insert(bh, pa);
                }
                continue;
            }
            let e = if self.players[k].pw.boost_on || !grounded { BB_HIT_BOOSTED } else { BB_RESTITUTION };
            let j = (-(1.0 + e) * vn) / (1.0 / mb + 1.0 / mp);
            let mut cz = a.1 + (j / mb) * nz;
            if pa.z > 0.0 && pa.sf == 0 && dz > -0.1 {
                cz = cz.max(pa.vz.max(0.0) + BB_HOP_KICK);
            }
            self.sim.set_velocity(ph, vbx + (j / mb) * nx, vby + (j / mb) * ny);
            a.1 = (-BB_MAX_CLIMB * 2.0).max(BB_MAX_CLIMB.min(cz));
            if a.1 > 0.0 && a.0 <= 0.0 {
                a.0 = 1e-6;
            }
            self.sim.set_velocity(bh, vpx - (j / mp) * nx, vpy - (j / mp) * ny);
            if !grounded {
                pa.vz -= (j / mp) * nz;
            }
            self.bb().air = a;
            if !grounded {
                self.sim.ground.as_mut().unwrap().air.insert(bh, pa);
            }
        }
        hit
    }
    /// before the step: what installBoostball's pre-solve reads off the room (the big ball's height, who is boosting)
    pub(crate) fn bb_before_step(&mut self) {
        let Some(d) = self.bb_ref() else {
            self.sim.bb_puck_z = 0.0;
            return;
        };
        self.sim.bb_puck_z = d.air.0;
        self.sim.bb_boosting = self.players.iter().filter(|p| p.h >= 0 && p.pw.boost_on).map(|p| p.h).collect();
    }
    /// installBoostball's post-solve and Boostball's own, after the step (open ground only: in an arena the contacts
    /// are off): each touching contact between the big ball and a ball, in the world's contact list's order (newest
    /// first): the climb its push gives the big ball (a hit under its middle lifts it; a ball in the air hitting it, at
    /// least that ball's climb and BB.hopKick), then the last toucher
    pub(crate) fn bb_post_solve(&mut self) {
        let Some(ph) = self.bb_ref().map(|d| d.h).filter(|&h| h >= 0) else { return };
        if self.sim.shell.is_some() {
            return;
        }
        let mut list: Vec<(u64, i64, i32, i32)> = self.sim.contacts.iter().filter(|(_, c)| c.touching && c.enabled).filter_map(|(&key, c)| {
            let (a, b) = (self.sim.shapes.get(c.sa as usize)?.as_ref()?, self.sim.shapes.get(c.sb as usize)?.as_ref()?);
            if a.body == ph && b.kind == Kind::Ball {
                Some((c.made, key, c.sb, b.body))
            } else if b.body == ph && a.kind == Kind::Ball {
                Some((c.made, key, c.sa, a.body))
            } else {
                None
            }
        }).collect();
        if list.is_empty() {
            return;
        }
        list.sort_by(|x, y| y.0.cmp(&x.0));
        // (the contacts' normal impulses this step, as the facade reads them: b2Body_GetContactData lists only what the
        // physics counts as touching; a contact the facade still counts touching keeps the impulses it last read)
        // (the facade reads a body's contacts once a step for the moving body of each contact it counts touching: a
        // contact of the big ball is read when the big ball or its ball is one of those)
        let read: std::collections::HashSet<i32> = self.sim.contacts.values().filter(|c| c.touching && c.enabled).filter_map(|c| {
            let a = self.sim.shapes.get(c.sa as usize)?.as_ref()?;
            let b = self.sim.shapes.get(c.sb as usize)?.as_ref()?;
            Some(if self.sim.bodies[a.body as usize].dynamic { a.body } else { b.body })
        }).collect();
        let mut imp = std::mem::take(&mut self.bb().imp);
        imp.retain(|e| self.sim.contacts.get(&e.0).map_or(false, |c| c.made == e.1));
        self.bb().imp = imp;
        let mut buf = vec![0f32; 64 * 13];
        let n = unsafe { crate::tb2::tb_body_contacts(ph, buf.as_mut_ptr(), 64) } as usize;
        for c in 0..n {
            let o = &buf[c * 13..c * 13 + 13];
            let key = o[0] as i64 * 1048576 + o[1] as i64;
            let Some(ct) = self.sim.contacts.get(&key) else { continue };
            let made = ct.made;
            let other = [ct.sa, ct.sb].into_iter().filter_map(|x| self.sim.shapes.get(x as usize).and_then(|s| s.as_ref()).map(|s| s.body)).find(|&b| b != ph);
            if !read.contains(&ph) && !other.map_or(false, |b| read.contains(&b)) {
                continue;
            }
            self.bb().imp.retain(|e| e.0 != key);
            self.bb().imp.push((key, made, o[8] as f64));
        }
        let mb = BB_DENSITY * std::f64::consts::PI * BB_RADIUS * BB_RADIUS;
        for (_, key, sh, bh) in list {
            let count = self.sim.contacts.get(&key).map_or(0, |c| c.count);
            let made = self.sim.contacts.get(&key).map_or(0, |c| c.made);
            let j = if count > 0 { self.bb_ref().unwrap().imp.iter().find(|e| e.0 == key && e.1 == made).map_or(0.0, |e| e.2) } else { 0.0 };
            let k = self.players.iter().position(|p| p.h == bh);
            if j > 0.0 {
                let r = self.sim.shapes[sh as usize].as_ref().unwrap().radius;
                let pa = self.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(bh));
                let (qx, qy) = (self.sim.body(ph).px, self.sim.body(ph).py);
                let (px, py) = (self.sim.body(bh).px, self.sim.body(bh).py);
                let a = self.bb_ref().unwrap().air;
                let gq = self.sim.ground.as_ref().and_then(|g| g.t.as_ref()).map_or(0.0, |t| t.sample(qx, qy).h);
                let hc = gq + a.0 + BB_RADIUS;
                let hp = pa.z + self.sim.ground.as_ref().map_or(0.0, |g| g.sample(px, py).h) + r;
                let dh = js_hypot(qx - px, qy - py).max(0.3);
                let dv = j / mb;
                let mut climb = (((hc - hp) / dh) * dv * BB_LIFT_SHARE).max(0.0);
                if pa.z > 0.0 {
                    climb = climb.max(pa.vz.max(0.0) + BB_HOP_KICK);
                }
                climb = BB_MAX_CLIMB.min(climb);
                let d = self.bb();
                if climb > d.air.1 && climb > 0.5 {
                    d.air.1 = climb;
                    if d.air.0 <= 0.0 {
                        d.air.0 = 1e-6;
                    }
                }
            }
            if let Some(k) = k {
                let id = self.players[k].id;
                if id != 0 {
                    self.bb_touched(id);
                }
            }
        }
    }
    /// step(): the HUD line's end, the kickoff after a goal, the hold's count, Ram pops, then a goal
    pub(crate) fn bb_step_rules(&mut self) {
        let t = self.tick;
        let d = self.bb_ref().unwrap().clone();
        let ot_line = if d.ot { "Overtime: next goal wins" } else { "" };
        if !self.mini.as_ref().unwrap().hud.is_empty() && d.hud_until != 0 && t >= d.hud_until {
            self.mini.as_mut().unwrap().hud = ot_line.to_string();
            self.bb().hud_until = 0;
        }
        if d.goal_at != 0 && t >= d.goal_at + CELEBRATE {
            self.bb_kickoff();
        }
        let hold = self.bb_ref().unwrap().hold_until;
        if t < hold {
            let left = (hold - t + 59) / 60;
            self.mini.as_mut().unwrap().hud = format!("Kickoff in {left}");
            return;
        } else if self.mini.as_ref().unwrap().hud.starts_with("Kickoff") {
            let ot = self.bb_ref().unwrap().ot;
            self.mini.as_mut().unwrap().hud = (if ot { "Overtime: next goal wins" } else { "" }).to_string();
        }
        // (Ram pops; none from a goal to its kickoff: the shockwave throws balls into each other, score-blast)
        let demos = std::mem::take(&mut self.bb().demos);
        let thrown = self.bb_ref().unwrap().goal_at != 0;
        for (a, v) in demos {
            if thrown {
                break;
            }
            let (Some(ai), Some(vi)) = (self.idx(a), self.idx(v)) else { continue };
            if !self.players[vi].alive || self.players[ai].team == self.players[vi].team {
                continue;
            }
            self.pop(vi, Some(ai), "tag", None);
        }
        if self.bb_ref().unwrap().goal_at != 0 {
            return;
        }
        // (a goal: the ball's centre over an end zone tile)
        let Some(fteam) = self.bb_zone() else { return };
        let team = match fteam { 1 => 2, 2 => 1, _ => 0 };
        self.bb().net = fteam;
        let last = self.bb_ref().unwrap().last_touch;
        let by = if last != 0 { self.idx(last) } else { None };
        let mine = by.filter(|&k| self.players[k].team == team);
        if let Some(k) = mine {
            let id = self.players[k].id;
            self.mini_add(id, 1);
            self.players[k].ext.stats.captures += 1;
        }
        let scorer = by.map_or(0, |k| self.players[k].id);
        let assist = mine.map_or(0, |k| self.bb_assist_for(k));
        let d = self.bb();
        d.scorer = scorer;
        d.assist = assist;
        // (hooks.points: the stats tracker, the score)
        self.st_scored(team, 1);
        if team == 1 || team == 2 {
            self.score[(team - 1) as usize] += 1;
        }
        self.events.push(Event::Cap { id: mine.map_or(0, |k| self.players[k].id), team });
        self.bb_goal_blast(team);
        let who = match mine {
            Some(k) => format!("{} scores", self.players[k].name),
            None => format!("{} scores", if team == 1 { "Red" } else { "Blue" }),
        };
        self.system(&format!("{who}."), None);
        self.mini.as_mut().unwrap().hud = who;
        let d = self.bb();
        d.hud_until = t + CELEBRATE;
        d.goal_at = t;
        let ot = d.ot;
        self.bb_sync();
        if ot {
            self.mini_end();
        }
    }
    /// the end zone under the big ball's centre (an end zone tile): its team, or None (no big ball)
    fn bb_zone(&self) -> Option<u8> {
        let h = self.bb_ref()?.h;
        if h < 0 {
            return None;
        }
        let (qx, qy) = (self.sim.body(h).px, self.sim.body(h).py);
        let (cx, cy) = (qx.floor() as i64, qy.floor() as i64);
        let cell = cy * self.w as i64 + cx;
        let f = if cell >= 0 { self.by_cell.get(cell as usize).and_then(|c| c.iter().copied().find(|&i| self.feats[i].kind == FeatKind::Endzone)) } else { None };
        f.map(|fi| self.feats[fi].team)
    }
    /// the shockwave from net `net`'s middle (score-blast: blast_push) on every live ball, the scorer's too, in the
    /// players' order; the ids it moved (a room and the page's predictor alike)
    fn bb_blast_push(&mut self, net: u8) -> Vec<u8> {
        let d = self.bb_ref().unwrap();
        let o = d.goals[net as usize - 1];
        // (a ball on the net's middle itself goes toward the ball's spot)
        let (sx, sy) = (d.spot.0 - o.0, d.spot.1 - o.1);
        let sl = js_hypot(sx, sy);
        let out = if sl > 1e-4 { (sx / sl, sy / sl) } else { (0.0, -1.0) };
        let mut moved = vec![];
        #[cfg(test)]
        if NO_BLAST.with(|o| o.get()) {
            return moved;
        }
        let lift = self.bb_lifts();
        for k in 0..self.players.len() {
            let h = self.players[k].h;
            if !self.players[k].alive || h < 0 {
                continue;
            }
            let b = self.sim.body(h);
            let (bx, by) = (b.px, b.py);
            if let Some((ux, uy)) = blast_push((b.px, b.py, b.vx, b.vy), o, out) {
                self.sim.set_velocity(h, ux, uy);
                // (blast-air: and up, by the same distance)
                if lift {
                    self.bb_lift(k, js_hypot(bx - o.0, by - o.1));
                }
                moved.push(self.players[k].id);
            }
        }
        moved
    }
    /// (blast-air) the shockwave throws the balls up too: a server's room always; the page's predictor as its room says
    /// (RoomInfo.ba, pred_bb_goal)
    fn bb_lifts(&self) -> bool {
        #[cfg(test)]
        if NO_LIFT.with(|o| o.get()) {
            return false;
        }
        self.pred.is_none() || self.bb_ref().is_some_and(|d| d.pred_air)
    }
    /// (blast-air) the shockwave's lift on player k's ball, `d` tiles from the net's middle, after its push (blast_lift):
    /// in the air its climb is raised to the lift (never lowered); on the floor it takes off at the lift, on terrain on
    /// top of the ground's own climb under it (as a hop adds it, jump.rs start_hop). In an arena the cut for its ceiling
    /// is from the ball's own height. Nothing without air (no Ground: no heights on the map), nor for a ball in a cannon
    fn bb_lift(&mut self, k: usize, d: f64) {
        let h = self.players[k].h;
        if self.in_cannon(k) {
            return;
        }
        let (a, shell, gr, gvz) = {
            let Some(g) = self.sim.ground.as_ref() else { return };
            let a = g.air_of(h);
            let b = self.sim.body(h);
            let fl = self.players[k].pw.fl.floor;
            let gvz = if g.real() && !g.shell && !(a.z > 0.0) { let s = g.slope_l(fl, b.px, b.py); s.hx * b.vx + s.hy * b.vy } else { 0.0 };
            (a, g.shell, g.g, gvz)
        };
        let room = if shell { self.sim.shell.as_ref().map(|s| s.h - 2.0 * self.radius_of(k) - a.z.max(0.0) - self.ground_under(h)) } else { None };
        let g = if shell { super::shell::GRAVITY } else { gr };
        let Some(up) = blast_lift(d, room, g) else { return };
        if a.z > 0.0 {
            if up > a.vz {
                self.sim.ground.as_mut().unwrap().air.insert(h, air::Air { vz: up, ..a });
            }
            return;
        }
        self.bb_lift_off(k, gvz + up);
    }
    /// (blast-air) a ball on the floor thrown up at climb `vz`: a hair over the floor, in the air's collision group with
    /// the air's drag, its arena surface flag as it was (as a hop takes off, jump.rs start_hop; in an arena with a
    /// ceiling setFlying changes only the drag: every ball keeps meeting every other, shell.rs)
    fn bb_lift_off(&mut self, k: usize, vz: f64) {
        let (h, shape) = (self.players[k].h, self.players[k].shape);
        let (parts, ang) = (self.sim.ball_shapes(h, shape), self.ball_ang_damping(h));
        let Some(g) = self.sim.ground.as_mut() else { return };
        let shell = g.shell;
        let sf = g.air_of(h).sf;
        g.air.insert(h, air::Air { z: 1e-6, vz, up: !shell, sf });
        let ad = g.air_damping;
        unsafe {
            if !shell {
                for &s in &parts {
                    crate::tb2::tb_shape_set_filter(s, air::CAT_AIR, air::CAT_WALL_AIR, 0);
                }
            }
            crate::tb2::tb_body_set_damping(h, ad as f32, ang as f32);
        }
        self.sim.bodies[h as usize].damping = ad;
    }
    /// (RoomInfo.ba, session.rs) a Boostball room whose shockwave throws the balls up (blast-air): where the room has air
    pub(crate) fn bb_blast_air_room(&self) -> bool {
        self.bb_ref().is_some() && self.sim.ground.is_some() && self.bb_lifts()
    }
    /// goalBlast(team): the shockwave from the net's middle (bb_blast_push), and the ring's event out to its reach
    fn bb_goal_blast(&mut self, team: u8) {
        let net = self.bb_ref().unwrap().net;
        if net != 1 && net != 2 {
            return;
        }
        let o = self.bb_ref().unwrap().goals[net as usize - 1];
        self.bb_blast_push(net);
        let r2 = |v: f64| js_round_any(v * 100.0) / 100.0;
        self.events.push(Event::BbBlast { x: r2(o.0), y: r2(o.1), r: BLAST_REACH, team });
    }
    /// (RoomInfo.sb, session.rs) a Boostball room plays the goal's shockwave (score-blast): the page predicts it
    pub(crate) fn bb_blast_room(&self) -> bool {
        self.bb_ref().is_some()
    }
    /// timeUp(): a tie with someone on each side goes to overtime, the next goal wins; else the game ends
    pub(crate) fn bb_time_up(&mut self) {
        let [r, b] = self.score;
        let all = self.mini_playing();
        let both = all.iter().any(|&k| self.players[k].team == 1) && all.iter().any(|&k| self.players[k].team == 2);
        if r != b || !both || self.bb_ref().unwrap().ot {
            self.mini_end();
            return;
        }
        self.bb().ot = true;
        self.phase = PHASE_OVERTIME;
        self.phase_ends = 0;
        self.system("Overtime. Next goal wins.", None);
        self.mini.as_mut().unwrap().hud = "Overtime: next goal wins".into();
        self.bb_kickoff();
    }
    /// the shell's land for a ball put on the floor: its height 0 and the floor's drag (setFlying(false) in the arena)
    fn shell_land(&mut self, k: usize) {
        let h = self.players[k].h;
        if let Some(g) = self.sim.ground.as_mut() {
            g.air.insert(h, Default::default());
        }
        let d = super::shell::PHYS_DAMPING;
        self.sim.bodies[h as usize].damping = d;
        unsafe { crate::tb2::tb_body_set_damping(h, d as f32, self.phys.angular_damping as f32) };
    }
    /// (the bot brain) botExtra: the big ball after the step, each team's kickoff run, the pads, every live ball's meter
    /// and height
    pub(crate) fn bb_brain_x(&self) -> String {
        let d = self.bb_ref().unwrap();
        let (x, y, vx, vy) = if d.h >= 0 { let b = self.sim.body(d.h); (b.px, b.py, b.vx, b.vy) } else { (0.0, 0.0, 0.0, 0.0) };
        let k: Vec<Value> = d.kick.iter().map(|&(t, u)| json!([t, u])).collect();
        let m: Vec<Value> = self.players.iter().filter(|p| p.alive && p.h >= 0).map(|p| {
            let a = self.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(p.h));
            json!([p.id, p.pw.boost, super::mini::jn(a.z), super::mini::jn(a.vz), a.sf])
        }).collect();
        let pd = self.boost_pads_json().unwrap_or(Value::Null);
        let v = json!({ "b": [super::mini::jn(x), super::mini::jn(y), super::mini::jn(vx), super::mini::jn(vy), super::mini::jn(d.air.0), super::mini::jn(d.air.1)], "k": k, "pd": pd, "m": m });
        super::runs::canon_json(&v)
    }
}

/// Math.round for any sign: halves toward +Infinity
fn js_round_any(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rams_and_spots() {
        // (from behind at 10 tiles/s into a still ball: a ram; head on, both at 10: neither)
        assert!(rammed((0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 0.475), (0.9, 0.0, 0.0, 0.0, 0.0, 0.0, 0.475)));
        assert!(!rammed((0.0, 0.0, 10.0, 0.0, 0.0, 0.0, 0.475), (0.9, 0.0, -10.0, 0.0, 0.0, 0.0, 0.475)));
        let s = kickoff_spots(&[(4.0, 18.0), (60.0, 18.0)], (32.0, 18.0), 1);
        assert_eq!(s[0], (25.0, 21.5));
        assert_eq!(s[3], (13.0, 20.0));
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/boostball.rs"] pub(crate) mod test_set;
#[cfg(test)] #[path = "boostball_blast_test.rs"] mod blast_test;
#[cfg(all(test, feature = "space", floor_only))] #[path = "jump3d_kickoff_test.rs"] mod j3_kickoff_test;
#[cfg(test)]
thread_local! {
    /// (score-blast's tests) controls: no shockwave at all; the predictor's goal on the big ball being over an end zone
    /// whether or not it was before the step
    pub(crate) static NO_BLAST: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    pub(crate) static PRED_LEVEL: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// a layered map's predictor room without the ball's spot and goals (layers.rs, as before
    /// the fix: goals at the map's corner)
    pub(crate) static LAYER_NO_SPOT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    /// (blast-air's control) the shockwave pushes along the floor only, as before blast-air
    pub(crate) static NO_LIFT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

// ---- the page's predictor (tsoff-6d; predict.rs is the predictor itself): nothing below runs on a server ----
//
// The page makes the big ball itself (client.ts ensureBall, physics.ts createPuck with BB_PUCK: predict_egg.rs big_ball)
// and keeps its height: the page's mode sets it at each snapshot and steps it after each step (client minis/groupH.ts
// reconcile and afterStep: shared bbStep, in an arena shellMove and bbContacts on the page's bodies, whose moves reach
// the predictor as any change the page makes). What the physics' own step reads and writes of it is here, as
// installBoostball's listeners on the page's world: the pre-solve (sim.rs: in an arena no contact between a ball and
// the big ball; on open ground only where their heights overlap, harder from a boosting or flying ball) reads the big
// ball's height, and the post-solve (bb_post_solve) gives it its climb. So the big ball's height and drag go in before
// each step where the page changed them (pred_bb) and its height comes back after it (pred_bb_out).
#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a predictor's room on a Boostball map: the big ball the page made is the mode's
    pub(crate) fn pred_bb_made(&mut self, h: i32) {
        if self.pred.is_none() || self.bb_ref().is_none() {
            return;
        }
        self.bb().h = h;
        self.sim.bb_puck = h;
    }
    /// it went from the snapshot (predict_egg.rs big_remove)
    pub(crate) fn pred_bb_gone(&mut self, h: i32) {
        if self.pred.is_some() && self.bb_ref().is_some_and(|d| d.h == h) {
            let d = self.bb();
            d.h = -1;
            d.imp.clear();
            self.sim.bb_puck = -1;
        }
    }
    /// 1 when the big ball the page made is Boostball's here
    pub(crate) fn pred_bb_on(&self) -> bool {
        self.pred.is_some() && self.bb_ref().is_some_and(|d| d.h >= 0)
    }
    /// the big ball's height (z, vz) and drag as the page has them before a step (bbAirOf, the body's linear damping)
    pub(crate) fn pred_bb_in(&mut self, z: f64, vz: f64, damping: f64) {
        if !self.pred_bb_on() {
            return;
        }
        let h = self.bb_ref().unwrap().h;
        let d = self.bb();
        d.air.0 = z;
        d.air.1 = vz;
        if self.sim.bodies[h as usize].damping != damping {
            self.sim.bodies[h as usize].damping = damping;
            unsafe { crate::tb2::tb_body_set_damping(h, damping as f32, self.phys.angular_damping as f32) };
        }
    }
    /// its height after the step (the post-solve's climb)
    pub(crate) fn pred_bb_out(&self) -> (f64, f64) {
        self.bb_ref().map_or((0.0, 0.0), |d| (d.air.0, d.air.1))
    }
    /// (pred-rs: the room's bb_step in place of the page's bbStep, predict_obj.rs) an arena's surface flag as the page
    /// has it (bbPlace's 0), which the page kept to itself while it stepped the height
    pub(crate) fn pred_bb_sf(&mut self, sf: u8) {
        if self.pred_bb_on() {
            self.bb().air.2 = sf;
        }
    }
    /// its height and an arena's surface flag, and its body
    pub(crate) fn pred_bb_air(&self) -> (f64, f64, u8) {
        self.bb_ref().map_or((0.0, 0.0, 0), |d| d.air)
    }
    pub(crate) fn pred_bb_h(&self) -> i32 {
        self.bb_ref().map_or(-1, |d| d.h)
    }
    /// (score-blast) the page's word at each snapshot: its room plays the goal's shockwave (RoomInfo.sb), whether that
    /// throws the balls up too (blast-air, RoomInfo.ba), and the goal's tick it has (the mode data's `goal`, 0: none)
    pub(crate) fn pred_bb_goal(&mut self, on: bool, air: bool, goal: u32) {
        if self.pred.is_some() && self.bb_ref().is_some() {
            let d = self.bb();
            d.pred_blast = on;
            d.pred_air = air;
            d.goal_at = goal;
        }
    }
    /// (score-blast) before each step, the page's sets in: whether the big ball is over an end zone
    pub(crate) fn pred_bb_before(&mut self) {
        if self.pred_bb_on() && self.bb_ref().unwrap().pred_blast {
            let z = self.bb_zone().is_some();
            self.bb().pre_in = z;
        }
    }
    /// (score-blast) after the room's bb_step on a predictor (predict_obj.rs bb_step): the goal's shockwave where the room's
    /// goes off, on the tick the big ball comes over an end zone in a live round (a big ball over one when the step began
    /// had scored in the room already, which pushed the balls the page then set), unless a goal it knows of (the page's
    /// word, or its own guess) is still being played out. No point, no event: the room's alone. The ids it moved
    pub(crate) fn pred_bb_blast(&mut self) -> Vec<u8> {
        if !self.pred_bb_on() || !self.mini_counting() {
            return vec![];
        }
        let (on, pre, at) = { let d = self.bb_ref().unwrap(); (d.pred_blast, d.pre_in, d.goal_at) };
        #[cfg(test)]
        let pre = pre && !PRED_LEVEL.with(|o| o.get());
        let t = self.tick;
        if !on || pre || (at != 0 && t > at && t <= at + CELEBRATE + KICKOFF) {
            return vec![];
        }
        let Some(net) = self.bb_zone().filter(|&n| n == 1 || n == 2) else { return vec![] };
        self.bb().goal_at = t;
        self.bb_blast_push(net)
    }
}
