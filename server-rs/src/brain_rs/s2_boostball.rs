//! Boostball's bots in the Rust brain (scope 2, S2-A): minis/groupH.ts statement for statement. The mini steers its
//! bots outright (decide returns room.mode.botKeys(me) before anything else), so this is self-contained: Boostball.botKeys
//! (groupH.ts:361), BotBrain.keys (421), role (599), steer (643), calmBall (660), padThreat (677), keysWay (699),
//! clampField/fieldBox (706), pushTarget (730), aimAt (751), seenOf (775), nearestPad (779), and the brain copy's side of
//! the mode (minis/base.ts brainIn, Boostball.fromData and extraIn, the countdown's end: Mini.start and Boostball.begin)
//! from the state's mode block (kind 2, modeBrain.ts). The Boostball object's fields, its BotBrain's maps (st, attacker,
//! keeper, kickWindow), the boost pads (BoostKeeper), the balls' meters and heights and BB_SEEN are one per room here:
//! `Bb` (made from the map; the network brain's copy keeps them in the room's mode object). Math.random goes through the
//! `rnd` handed in (the brain's stream). Proof: `tb-rooms brain-bb` (bb_check.rs) on the TypeScript's logged calls
//! (tools/brain-bb-dump.ts). Not wired to a room yet.
use serde_json::Value;

use super::bot::Skill;
use super::consts::{KEY_BOOST, KEY_DOWN, KEY_JUMP, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, TICK_RATE};
use super::jsnum::{hypot, max, min};
use super::view::{FeatType, ParsedMap};
use super::world::{Phase, Room};

/// groupH.ts LV: one level's play
#[derive(Clone, Copy, Debug)]
pub struct Lv {
    pub think: i64,
    pub noise: f64,
    pub lead: f64,
    pub roles: i32,
    pub boost: i32,
    pub jump: i32,
}
/// by level: trainee, rookie, regular, elite, expert
pub const LV: [Lv; 5] = [
    Lv { think: 18, noise: 1.6, lead: 0.0, roles: 0, boost: 0, jump: 0 },
    Lv { think: 10, noise: 1.0, lead: 0.0, roles: 0, boost: 0, jump: 0 },
    Lv { think: 4, noise: 0.4, lead: 0.2, roles: 1, boost: 2, jump: 1 },
    Lv { think: 3, noise: 0.15, lead: 0.35, roles: 2, boost: 2, jump: 2 },
    Lv { think: 2, noise: 0.0, lead: 0.45, roles: 2, boost: 3, jump: 3 },
];
/// shared/boostballRules.ts BB_RADIUS + PHYS.ballRadius
fn reach() -> f64 {
    BB_RADIUS + PHYS.ball_radius
}
const BB_RADIUS: f64 = 1.35;
/// groupH.ts KEEP
const KEEP_MIN: f64 = 3.5;
const KEEP_NEAR: f64 = 6.0;
const KEEP_FAR: f64 = 10.0;
const KEEP_CLEAR: f64 = 12.0;
const KEEP_SWAP: f64 = 3.0;
/// groupH.ts KEEP.tie: distances to our goal this close (1 mm) count as equal, the lower id nearer
const KEEP_TIE: f64 = 0.001;

/// groupH.ts role's keeper candidate: the mate nearest our goal ((distance, id) in the mates' order), distances within
/// KEEP_TIE counting as equal and the lower id nearer, so float32 positions off the wire pick the room's keeper
fn keeper_near(d: &[(f64, u8)]) -> usize {
    let mut near = 0;
    for i in 0..d.len() {
        let x = d[i].0 - d[near].0;
        if x < -KEEP_TIE || (x.abs() <= KEEP_TIE && d[i].1 < d[near].1) {
            near = i;
        }
    }
    near
}
/// groupH.ts BB_TRY {teams 3, calm, pad, diag false}
const TRY_TEAMS: i64 = 3;
const TRY_CALM: bool = true;
const TRY_PAD: bool = true;
const TRY_DIAG: bool = false;
/// BB_CALM {ball 2, enemy 2.5, far 20, slack 1.6}, BB_PAD {near 11, enemy 10}
const CALM_BALL: f64 = 2.0;
const CALM_ENEMY: f64 = 2.5;
const CALM_FAR: f64 = 20.0;
const CALM_SLACK: f64 = 1.6;
const PAD_NEAR: f64 = 11.0;
const PAD_ENEMY: f64 = 10.0;
/// shared/boostballPlusLive.ts BB_KEEPER_LIVE (on)
const KEEPER_LIVE: bool = true;
/// shared/boost.ts BOOST.full, BOOST.start
const BOOST_FULL: f64 = 200.0;
const BOOST_START: f64 = 66.0;
/// shared/minis/index.ts MINI_BOT_MAX: Boostball has no botMax of its own, so its bots play at Elite at most
const MINI_CAP: i32 = 2;

/// which branches the checks reached (bb_check.rs prints them)
pub static COVER: [std::sync::atomic::AtomicU64; 40] = [const { std::sync::atomic::AtomicU64::new(0) }; 40];
pub const COVER_NAMES: [&str; 40] = [
    "stuck: an unstick picked (2 draws)", "on a wall: jump", "on a wall: keys off", "between thinks (keys kept)",
    "noise drawn (2 draws)", "unsticking", "celebrating", "attack: leaning, backs off",
    "attack: backing off", "attack: push at aimAt", "attack: push at the goal (Regular)", "keep: clear",
    "keep: calm go", "keep: stand (the ball)", "keep: stand (a pad)", "defend: clear (dead: keeper live)",
    "defend: step up (dead: keeper live)", "support: our pad first", "support: fetch boost", "support: far post",
    "support: wait", "push: lined up", "push: round it", "push: to the spot behind",
    "boost: far", "boost: hit", "boost: kickoff", "jump (Elite)",
    "jump (Regular, drew)", "Regular jump draw missed", "calm: no enemy", "calm",
    "pad threat", "pad threat, ours", "role: keeper kept", "role: attacker kept",
    "role: one ball", "role: no roles", "countdown's end: start", "held (end hold or clock)",
];
fn cover(i: usize) {
    COVER[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}

/// BotBrain.st: one bot's memory
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct St {
    pub keys: i64,
    pub next: i64,
    pub jump_at: i64,
    pub stuck_at: i64,
    pub sx: f64,
    pub sy: f64,
    pub unstick: i64,
    pub ux: f64,
    pub uy: f64,
    pub nx: f64,
    pub ny: f64,
    pub back_until: i64,
    pub lean: i64,
    pub wall_jump: i64,
}
impl St {
    /// the log's field order (brain-bb-dump.ts ST)
    pub fn to_vec(&self) -> Vec<f64> {
        vec![self.keys as f64, self.next as f64, self.jump_at as f64, self.stuck_at as f64, self.sx, self.sy, self.unstick as f64, self.ux, self.uy, self.nx, self.ny, self.back_until as f64, self.lean as f64, self.wall_jump as f64]
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Role {
    Attack,
    Defend,
    Support,
    Keep,
}
#[derive(Clone, Copy, Debug)]
struct Pt {
    x: f64,
    y: f64,
}
fn pt(x: f64, y: f64) -> Pt {
    Pt { x, y }
}
/// `Math.hypot(..) || 1`
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// a ball's own height and meter as the copy keeps them (Player.air, boostOf(body)): what extraIn last set
#[derive(Clone, Copy, Debug)]
struct BallX {
    id: u8,
    m: f64,
    vz: f64,
    /// air.sf (0: undefined)
    sf: f64,
}

/// one room's Boostball: the mode object of the brain's copy (Boostball's fields, its BotBrain, the room's BoostKeeper
/// pads, the balls' meters and heights, BB_SEEN), built from the map
pub struct Bb {
    spot: Pt,
    /// bbGoals: red's, blue's
    goals: [Pt; 2],
    /// fieldBox (x0, y0, x1, y1)
    pub field: (f64, f64, f64, f64),
    /// boostPadsOf: small ones, then big ones (x, y)
    pads: Vec<Pt>,
    /// BoostKeeper.back: the tick each pad is up again (0 up)
    back: Vec<f64>,
    pub hold_until: f64,
    pub goal_at: f64,
    /// the big ball: x, y, vx, vy and its height z, vz (bbAirOf)
    pub ball: [f64; 6],
    /// BotBrain.kickWindow (a Map: team -> tick)
    pub kick_window: Vec<(f64, f64)>,
    /// BotBrain.st by ball id (a Map: insertion order)
    pub st: Vec<(u8, St)>,
    /// BotBrain.attacker and keeper, by team
    pub attacker: Vec<(u8, u8)>,
    pub keeper: Vec<(u8, u8)>,
    /// BB_SEEN: (id, vx, vy, z) for each live ball as extraIn last saw it; None: never set
    pub seen: Option<Vec<(u8, f64, f64, f64)>>,
    balls: Vec<BallX>,
    /// this state's heights (air.z) of the balls extraIn set
    zs: Vec<(u8, f64)>,
    /// BrainWorld.modeJson: the last mode block's JSON (put back on every state)
    json: Option<Value>,
    /// the block's end hold ("h"), endHoldOf(room).endHold
    end_hold: Option<f64>,
    /// the game's abilities (a map's pick: abBotKeys after each think, syncAbilities once a state, each ball's ability
    /// state from the block's "a")
    pub abil: super::s2_abil::Abil,
}

/// whether this map's game is Boostball (modeName: mapDef.mini of a mini-game; a goal map is Reach the goal, goal.ts
/// goalOn: a flag map's only, so a Boostball map with Reach the goal's setting is Boostball; brain-ports-e-s2)
pub fn is_bb(def: &Value) -> bool {
    def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("boostball") && !super::s2_modes::goal_on(def)
}

/// shared/minis/marks.ts marksOf(def, k): (x, y) of each mark of that kind, in order
fn marks_of(def: &Value, k: &str) -> Vec<Pt> {
    def["marks"].as_array().into_iter().flatten().filter(|m| m["k"].as_str() == Some(k)).map(|m| pt(m["x"].as_f64().unwrap_or(f64::NAN), m["y"].as_f64().unwrap_or(f64::NAN))).collect()
}

impl Bb {
    /// the Boostball object as the copy's Room makes it (constructor: bbSpot, bbGoals; the room's BoostKeeper pads)
    pub fn new(m: &ParsedMap) -> Bb {
        let def = &m.def;
        // (bbSpot: the map's ball mark, else the middle)
        let spot = marks_of(def, "ball").first().copied().unwrap_or(pt(m.w as f64 / 2.0, m.h as f64 / 2.0));
        // (bbGoals: the middle of each team's end zone tiles)
        let mid = |team: u8| -> Pt {
            let zs: Vec<&super::view::Feature> = m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == team).collect();
            if zs.is_empty() {
                return pt(if team == 1 { 2.0 } else { m.w as f64 - 2.0 }, m.h as f64 / 2.0);
            }
            let (mut sx, mut sy) = (0.0, 0.0);
            for f in &zs {
                sx += f.cx;
            }
            for f in &zs {
                sy += f.cy;
            }
            pt(sx / zs.len() as f64, sy / zs.len() as f64)
        };
        let goals = [mid(1), mid(2)];
        // (fieldBox: the open floor's box)
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for y in 0..m.h {
            for x in 0..m.w {
                if m.grid[y as usize][x as usize] != '.' {
                    continue;
                }
                x0 = min(x0, x as f64);
                y0 = min(y0, y as f64);
                x1 = max(x1, (x + 1) as f64);
                y1 = max(y1, (y + 1) as f64);
            }
        }
        let mut pads = marks_of(def, "boost");
        pads.extend(marks_of(def, "boostbig"));
        let back = vec![0.0; pads.len()];
        Bb {
            spot,
            goals,
            field: (x0, y0, x1, y1),
            pads,
            back,
            hold_until: 0.0,
            goal_at: 0.0,
            ball: [spot.x, spot.y, 0.0, 0.0, 0.0, 0.0],
            kick_window: vec![],
            st: vec![],
            attacker: vec![],
            keeper: vec![],
            seen: None,
            balls: vec![],
            zs: vec![],
            json: None,
            end_hold: None,
            abil: super::s2_abil::Abil::default(),
        }
    }

    /// the goals as the log writes them (red x, y, blue x, y)
    pub fn goals_vec(&self) -> [f64; 4] {
        [self.goals[0].x, self.goals[0].y, self.goals[1].x, self.goals[1].y]
    }
    /// BoostKeeper.padsUp: the pads up at this tick, in order
    pub fn pads_up(&self, tick: i64) -> Vec<(f64, f64)> {
        self.pads.iter().enumerate().filter(|(i, _)| self.back.get(*i).copied().unwrap_or(0.0) <= tick as f64).map(|(_, p)| (p.x, p.y)).collect()
    }
    /// boostOf(body).m of ball `id`
    pub fn meter(&self, id: u8) -> f64 {
        self.balls.iter().find(|b| b.id == id).map_or(BOOST_START, |b| b.m)
    }
    /// the ball's air as the copy has it: z (the state's flag, or what extraIn set), vz, sf (0: none)
    pub fn air(&self, room: &Room, i: usize) -> (f64, f64, f64) {
        let p = &room.players[i];
        let z = self.zs.iter().find(|e| e.0 == p.id).map_or(p.air_z, |e| e.1);
        let (vz, sf) = self.balls.iter().find(|b| b.id == p.id).map_or((0.0, 0.0), |b| (b.vz, b.sf));
        (z, vz, sf)
    }
    fn ballx(&mut self, id: u8) -> &mut BallX {
        if let Some(k) = self.balls.iter().position(|b| b.id == id) {
            return &mut self.balls[k];
        }
        self.balls.push(BallX { id, m: BOOST_START, vz: 0.0, sf: 0.0 });
        self.balls.last_mut().unwrap()
    }

    /// BrainWorld.onMessage's mode part for one state, after the balls are placed: the block kept (`json`: this state's
    /// mode block, None when it has none: the last one stands), put back into the mode (modeFromState: Mini.brainIn,
    /// fromData, extraIn), then the countdown's end as the room's bots see it (room.phase to playing, Mini.start:
    /// Boostball.begin)
    pub fn on_state(&mut self, room: &mut Room, json: Option<&str>, tail: &[u8]) {
        // (a ball that left: its height and meter go with its object; the bots' memories (st) stay, by id)
        self.balls.retain(|b| room.players.iter().any(|p| p.id == b.id));
        self.zs.clear();
        if let Some(j) = json {
            self.json = serde_json::from_str(j).ok();
        }
        if let Some(b) = self.json.take() {
            self.brain_in(room, &b);
            // (modeFromState: each ball's ability state, when the block has it)
            if b.get("a").is_some() {
                self.abil.ab_in(&b);
            }
            self.end_hold = b["h"].as_f64();
            self.json = Some(b);
        } else {
            // (no mode block heard: powerBrain.ts powerFromState, each ball's ability state from kinds 10 and 11)
            self.abil.power_in(room, super::s2_modes::blocks_tail(tail).abil, &super::s2_modes::power_rows(tail));
        }
        if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
            cover(38);
            room.phase = Phase::Playing;
            // (Mini.start: setup ran already in brainIn's prepare; Boostball.begin: the ball on its spot, the kickoff runs)
            self.ball = [self.spot.x, self.spot.y, 0.0, 0.0, 0.0, 0.0];
            for team in [1.0, 2.0] {
                let until = (room.tick + 75) as f64;
                match self.kick_window.iter_mut().find(|e| e.0 == team) {
                    Some(e) => e.1 = until,
                    None => self.kick_window.push((team, until)),
                }
            }
        }
        // (syncAbilities: the game's abilities, the map's own)
        self.abil.sync(room);
    }

    /// modeFromState: Mini.brainIn(b.s, b.x)
    fn brain_in(&mut self, room: &Room, b: &Value) {
        // (fromData)
        let data = &b["s"]["data"];
        self.hold_until = data["hold"].as_f64().unwrap_or(0.0);
        self.goal_at = data["goal"].as_f64().unwrap_or(0.0);
        let x = &b["x"];
        if x.is_null() {
            return;
        }
        // (extraIn)
        if let Some(bb) = x["b"].as_array().filter(|a| a.len() == 6) {
            for (k, v) in bb.iter().enumerate() {
                self.ball[k] = v.as_f64().unwrap_or(f64::NAN);
            }
        }
        self.kick_window.clear();
        for r in x["k"].as_array().into_iter().flatten() {
            let (team, until) = (r[0].as_f64().unwrap_or(f64::NAN), r[1].as_f64().unwrap_or(f64::NAN));
            match self.kick_window.iter_mut().find(|e| e.0 == team) {
                Some(e) => e.1 = until,
                None => self.kick_window.push((team, until)),
            }
        }
        // (BoostKeeper.brainSet: the room's pads, when the list is this map's)
        if let Some(pd) = x["pd"].as_array().filter(|a| a.len() == self.back.len()) {
            self.back = pd.iter().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect();
        }
        let rows: Vec<&Vec<Value>> = x["m"].as_array().into_iter().flatten().filter_map(|r| r.as_array()).collect();
        for p in &room.players {
            // (a Map by id: the last row of an id)
            let Some(r) = rows.iter().rev().find(|r| r.first().and_then(|v| v.as_u64()) == Some(p.id as u64)) else { continue };
            if p.body.is_none() {
                continue;
            }
            let num = |k: usize| r.get(k).and_then(|v| v.as_f64()).unwrap_or(f64::NAN);
            let (m, z, vz, sf) = (num(1), num(2), num(3), num(4));
            let bx = self.ballx(p.id);
            bx.m = m;
            bx.vz = vz;
            bx.sf = if sf == 0.0 || sf.is_nan() { 0.0 } else { sf };
            self.zs.push((p.id, z));
        }
        // (seeBalls)
        let mut seen = vec![];
        for (i, p) in room.players.iter().enumerate() {
            let Some(body) = p.body.as_ref().filter(|_| p.alive) else { continue };
            let z = self.air(room, i).0;
            seen.push((p.id, body.vx, body.vy, z));
        }
        self.seen = Some(seen);
    }

    /// BrainWorld's `held` for a mode's room: the game over (past the block's end hold), or the clock run out in play
    pub fn held(&self, state_phase: Phase, state_phase_ends: i64, tick: i64) -> bool {
        let h = (state_phase == Phase::Ended && self.end_hold.is_none_or(|at| tick as f64 >= at)) || (state_phase == Phase::Playing && state_phase_ends > 0 && tick >= state_phase_ends);
        if h {
            cover(39);
        }
        h
    }

    /// Boostball.botKeys(me): None is undefined (no body or popped: decide goes on), Some(0) through the countdown and a
    /// kickoff's hold, else BotBrain.keys. `level`: the bot's own level index (0 trainee .. 4 expert) after
    /// Bot.skill's rule (safeUntil); the mini's cap is applied here (botLevelOf: miniBotLevel).
    pub fn bot_keys(&mut self, room: &Room, me: usize, sk: &Skill, rnd: &mut dyn FnMut() -> f64) -> Option<i64> {
        let p = &room.players[me];
        if p.body.is_none() || !p.alive {
            return None;
        }
        if room.phase == Phase::Countdown || (room.tick as f64) < self.hold_until {
            return Some(0);
        }
        Some(self.keys(room, me, sk, self.goal_at > 0.0, rnd))
    }

    /// the LV row for this bot: BotBrain.level (by tactics, react), after botLevelOf's mini cap (Elite at most)
    pub fn level(sk: &Skill) -> usize {
        // (botLevelOf's miniBotLevel: an Expert plays Elite's skill here, tactics 2)
        let tactics = sk.tactics.min(MINI_CAP);
        if tactics >= 3 {
            4
        } else if tactics == 2 {
            3
        } else if tactics == 1 {
            2
        } else if sk.react >= 60.0 {
            0
        } else {
            1
        }
    }

    /// BotBrain.keys (groupH.ts:421)
    pub fn keys(&mut self, room: &Room, me: usize, sk: &Skill, celebrating: bool, rnd: &mut dyn FnMut() -> f64) -> i64 {
        let lv = LV[Bb::level(sk)];
        let id = room.players[me].id;
        let mut s = match self.st.iter().find(|e| e.0 == id) {
            Some(e) => e.1,
            None => {
                let s = St { keys: 0, next: 0, jump_at: -1_000_000_000, stuck_at: room.tick, sx: 0.0, sy: 0.0, unstick: 0, ux: 0.0, uy: 0.0, nx: 0.0, ny: 0.0, back_until: 0, lean: 0, wall_jump: -1_000_000_000 };
                self.st.push((id, s));
                s
            }
        };
        let k = self.keys_on(room, me, lv, &mut s, celebrating, rnd);
        if let Some(e) = self.st.iter_mut().find(|e| e.0 == id) {
            e.1 = s;
        }
        k
    }

    fn keys_on(&mut self, room: &Room, me: usize, lv: Lv, s: &mut St, celebrating: bool, rnd: &mut dyn FnMut() -> f64) -> i64 {
        let t = room.tick;
        let mp = &room.players[me];
        let body = mp.body.as_ref().unwrap();
        let q = pt(body.x, body.y);
        let (g1, g2) = (self.goals[0], self.goals[1]);
        // (stuck: hardly moved for 1.5 s: head off toward the middle for a moment)
        if hypot(q.x - s.sx, q.y - s.sy) > 0.6 {
            s.sx = q.x;
            s.sy = q.y;
            s.stuck_at = t;
        } else if (t - s.stuck_at) as f64 > 1.5 * TICK_RATE as f64 && s.unstick == 0 {
            cover(0);
            s.unstick = t + 40;
            let (mx, my) = ((g1.x + g2.x) / 2.0, (g1.y + g2.y) / 2.0);
            s.ux = q.x + (mx - q.x) * 0.3 + (rnd() - 0.5) * 6.0;
            s.uy = q.y + (my - q.y) * 0.3 + (rnd() - 0.5) * 6.0;
            s.stuck_at = t;
        }
        if s.unstick != 0 && t >= s.unstick {
            s.unstick = 0;
        }
        let (az, _, asf) = self.air(room, me);
        // (up a wall or on the ceiling: push off and come down)
        if asf != 0.0 && az > 1.6 {
            s.next = 0;
            if t - s.wall_jump > 20 {
                cover(1);
                s.wall_jump = t;
                s.keys = KEY_JUMP;
                return s.keys;
            }
            cover(2);
            s.keys = 0;
            return 0;
        }
        if t < s.next {
            cover(3);
            return s.keys & !KEY_JUMP;
        }
        s.next = t + lv.think;
        if lv.noise != 0.0 {
            cover(4);
            s.nx = (rnd() - 0.5) * 2.0 * lv.noise;
            s.ny = (rnd() - 0.5) * 2.0 * lv.noise;
        }
        if s.unstick != 0 {
            cover(5);
            s.keys = steer(q, (body.vx, body.vy), s.ux, s.uy, false, false);
            return s.keys;
        }
        let bp = pt(self.ball[0], self.ball[1]);
        let bv = pt(self.ball[2], self.ball[3]);
        let bz = self.ball[4];
        let lead = lv.lead * min(1.5, hypot(bp.x - q.x, bp.y - q.y) / 8.0);
        let b = self.clamp_field(pt(bp.x + bv.x * lead, bp.y + bv.y * lead), reach());
        let my_team = mp.team;
        let (enemy, own) = if my_team == 1 { (g2, g1) } else { (g1, g2) };
        let role = self.role(room, me, lv, b, enemy, own);
        let mut target: Pt;
        let mut direct = false;
        let mut lined = false;
        let smart = lv.roles >= 2 && (TRY_TEAMS & my_team as i64) != 0;
        let calm = if smart && TRY_CALM { self.calm_ball(room, me, bp, bv) } else { None };
        let pad_in = if smart && TRY_PAD && matches!(role, Role::Keep | Role::Defend | Role::Support) { self.pad_threat(room, me, own) } else { None };
        if celebrating {
            cover(6);
            target = pt(own.x + (b.x - own.x) * 0.4, own.y);
        } else if role == Role::Attack {
            let d_ball = hypot(bp.x - q.x, bp.y - q.y);
            if d_ball < reach() + 0.35 && hypot(bv.x, bv.y) < 1.2 && hypot(body.vx, body.vy) < 2.2 {
                s.lean += lv.think;
            } else {
                s.lean = 0;
            }
            if s.back_until == 0 && s.lean > 24 {
                cover(7);
                s.back_until = t + 30 + lv.think * 2;
                s.lean = 0;
            }
            if s.back_until != 0 && t >= s.back_until {
                s.back_until = 0;
            }
            if s.back_until != 0 {
                cover(8);
                let (ux, uy) = (enemy.x - b.x, enemy.y - b.y);
                let ul = or1(hypot(ux, uy));
                target = pt(b.x - (ux / ul) * (reach() + 3.5), b.y - (uy / ul) * (reach() + 3.5));
                direct = true;
            } else {
                let goal = if lv.roles >= 2 {
                    cover(9);
                    self.aim_at(room, me, b, enemy)
                } else {
                    cover(10);
                    enemy
                };
                let r = push_target(q, b, goal);
                target = r.0;
                direct = r.1;
                lined = r.2;
            }
        } else if role == Role::Keep {
            let d_ball = hypot(b.x - own.x, b.y - own.y);
            let d_me = hypot(q.x - own.x, q.y - own.y);
            let len = hypot(enemy.x - own.x, enemy.y - own.y);
            let (ex, ey) = (enemy.x - b.x, enemy.y - b.y);
            let el = or1(hypot(ex, ey));
            let behind_it = ((b.x - q.x) * ex + (b.y - q.y) * ey) / el > 0.3;
            let calm_go = calm.is_some() && behind_it && d_ball < CALM_FAR && hypot(bp.x - q.x, bp.y - q.y) / 6.25 <= calm.unwrap() + CALM_SLACK;
            if (d_ball < KEEP_CLEAR && d_me < d_ball - 0.3 && behind_it) || calm_go {
                cover(if d_ball < KEEP_CLEAR && d_me < d_ball - 0.3 && behind_it { 11 } else { 12 });
                let r = push_target(q, b, enemy);
                target = r.0;
                direct = r.1;
                lined = r.2;
            } else {
                let (rf, ref_is_b) = match pad_in {
                    Some(pd) if hypot(pd.0.x - own.x, pd.0.y - own.y) < d_ball => (pd.0, false),
                    _ => (b, true),
                };
                cover(if ref_is_b { 13 } else { 14 });
                let d_ref = hypot(rf.x - own.x, rf.y - own.y);
                let out = if d_ref > len * 0.6 { min(KEEP_FAR, d_ref * 0.3) } else { max(KEEP_MIN, min(KEEP_NEAR, d_ref * (if ref_is_b { 0.3 } else { 0.5 }))) };
                let k = out / or1(d_ref);
                target = pt(own.x + (rf.x - own.x) * k, own.y + (rf.y - own.y) * k);
                direct = hypot(target.x - q.x, target.y - q.y) > 6.0;
            }
        } else if role == Role::Defend {
            let d_ball = hypot(b.x - own.x, b.y - own.y);
            let d_me = hypot(q.x - own.x, q.y - own.y);
            let len = hypot(enemy.x - own.x, enemy.y - own.y);
            if (d_ball < len * 0.35 && d_me < d_ball) || (calm.is_some() && d_me < d_ball && d_ball < len * 0.6 && hypot(bp.x - q.x, bp.y - q.y) / 6.25 <= calm.unwrap() + CALM_SLACK) {
                cover(15);
                let r = push_target(q, b, enemy);
                target = r.0;
                direct = r.1;
                lined = r.2;
            } else {
                cover(16);
                let k = min(if lv.roles >= 2 { 18.0 } else { 9.0 }, d_ball * (if lv.roles >= 2 { 0.5 } else { 0.45 })) / or1(d_ball);
                target = pt(own.x + (b.x - own.x) * k, own.y + (b.y - own.y) * k);
            }
        } else if let Some((pd, true)) = pad_in {
            cover(17);
            target = pd;
            direct = true;
        } else {
            let pad = if lv.boost >= 2 && self.meter(mp.id) < BOOST_FULL * 0.4 { self.nearest_pad(room.tick, q, 16.0) } else { None };
            if let Some(pd) = pad {
                cover(18);
                target = pd;
            } else {
                let (ux, uy) = (own.x - b.x, own.y - b.y);
                let ul = or1(hypot(ux, uy));
                let side = if (q.x - b.x) * -uy + (q.y - b.y) * ux >= 0.0 { 1.0 } else { -1.0 };
                let back = if lv.roles >= 2 { 9.0 } else { 5.0 };
                let wide = if lv.roles >= 2 { 5.0 } else { 3.0 };
                let their_half = hypot(b.x - enemy.x, b.y - enemy.y) < hypot(b.x - own.x, b.y - own.y);
                if lv.roles >= 2 && their_half {
                    cover(19);
                    let (gx, gy) = (enemy.x - b.x, enemy.y - b.y);
                    let gl = or1(hypot(gx, gy));
                    let sd = if (q.x - b.x) * -gy + (q.y - b.y) * gx >= 0.0 { 1.0 } else { -1.0 };
                    target = pt(b.x + (gx / gl) * min(10.0, gl * 0.55) + (-gy / gl) * sd * 6.0, b.y + (gy / gl) * min(10.0, gl * 0.55) + (gx / gl) * sd * 6.0);
                } else {
                    cover(20);
                    target = pt(b.x + (ux / ul) * back + (-uy / ul) * side * wide, b.y + (uy / ul) * back + (ux / ul) * side * wide);
                }
            }
        }
        target = self.clamp_field(pt(target.x + s.nx, target.y + s.ny), 1.0);
        let mut keys = steer(q, (body.vx, body.vy), target.x, target.y, !direct, smart && TRY_DIAG);
        // (boost: a clear run far from where we're going, or into a lined-up hit)
        let (vx, vy) = (body.vx, body.vy);
        let sp = hypot(vx, vy);
        let d_t = hypot(target.x - q.x, target.y - q.y);
        let way = keys_way(keys);
        let along = match way {
            Some(w) if sp > 1.0 => (vx * w.0 + vy * w.1) / sp,
            _ => 0.0,
        };
        let flying = az > 0.0;
        if !flying && self.meter(mp.id) > 0.0 && along > 0.75 {
            let far = lv.boost >= 1 && d_t > 14.0 && role != Role::Defend;
            let hit = lv.boost >= 2 && lined && d_t < 9.0;
            let kw = self.kick_window.iter().find(|e| e.0 == my_team as f64).map_or(0.0, |e| e.1);
            let kick = lv.boost >= 3 && role == Role::Attack && hypot(bp.x - q.x, bp.y - q.y) > 4.0 && (room.tick as f64) < kw;
            if far || hit || kick {
                cover(if far { 24 } else if hit { 25 } else { 26 });
                keys |= KEY_BOOST;
            }
        }
        // (jump: at a ball up in the air close by)
        if lv.jump != 0 && !flying && t - s.jump_at > 40 {
            let dh = hypot(bp.x - q.x, bp.y - q.y);
            let high = bz > 0.35 && dh < reach() + 1.2 && bz < 2.6;
            if high {
                let go = lv.jump >= 2 || {
                    let r = rnd() < 0.4;
                    cover(if r { 28 } else { 29 });
                    r
                };
                if go {
                    if lv.jump >= 2 {
                        cover(27);
                    }
                    keys |= KEY_JUMP;
                    s.jump_at = t;
                }
            }
        }
        s.keys = keys;
        keys
    }

    /// BotBrain.role (groupH.ts:599)
    fn role(&mut self, room: &Room, me: usize, lv: Lv, b: Pt, enemy: Pt, own: Pt) -> Role {
        if lv.roles == 0 {
            cover(37);
            return Role::Attack;
        }
        let team = room.players[me].team;
        let mates: Vec<usize> = (0..room.players.len()).filter(|&i| {
            let p = &room.players[i];
            p.team == team && p.alive && p.body.is_some() && !p.spare
        }).collect();
        if mates.len() < 2 {
            cover(36);
            return Role::Attack;
        }
        let pos = |i: usize| {
            let b = room.players[i].body.as_ref().unwrap();
            pt(b.x, b.y)
        };
        let mut keeper: Option<usize> = None;
        if KEEPER_LIVE {
            let d_own = |i: usize| {
                let q = pos(i);
                hypot(q.x - own.x, q.y - own.y)
            };
            let near = mates[keeper_near(&mates.iter().map(|&p| (d_own(p), room.players[p].id)).collect::<Vec<_>>())];
            let was = self.keeper.iter().find(|e| e.0 == team).map(|e| e.1);
            let cur_k = mates.iter().copied().find(|&p| Some(room.players[p].id) == was);
            let k = match cur_k {
                Some(c) if d_own(c) < d_own(near) + KEEP_SWAP => {
                    cover(34);
                    c
                }
                _ => near,
            };
            let kid = room.players[k].id;
            match self.keeper.iter_mut().find(|e| e.0 == team) {
                Some(e) => e.1 = kid,
                None => self.keeper.push((team, kid)),
            }
            keeper = Some(k);
            if k == me {
                return Role::Keep;
            }
        }
        let pool: Vec<usize> = match keeper {
            Some(k) => mates.iter().copied().filter(|&p| p != k).collect(),
            None => mates.clone(),
        };
        let (ux, uy) = (enemy.x - b.x, enemy.y - b.y);
        let ul = or1(hypot(ux, uy));
        let cost = |i: usize| {
            let q = pos(i);
            let along = ((b.x - q.x) * ux + (b.y - q.y) * uy) / ul;
            hypot(b.x - (ux / ul) * (reach() + 1.2) - q.x, b.y - (uy / ul) * (reach() + 1.2) - q.y) + (if along < 0.0 { 6.0 } else { 0.0 })
        };
        let mut best = pool[0];
        for &p in &pool {
            if cost(p) < cost(best) {
                best = p;
            }
        }
        let was = self.attacker.iter().find(|e| e.0 == team).map(|e| e.1);
        let cur = pool.iter().copied().find(|&p| Some(room.players[p].id) == was);
        let att = match cur {
            Some(c) if cost(c) < cost(best) + 3.0 => {
                cover(35);
                c
            }
            _ => best,
        };
        let aid = room.players[att].id;
        match self.attacker.iter_mut().find(|e| e.0 == team) {
            Some(e) => e.1 = aid,
            None => self.attacker.push((team, aid)),
        }
        if att == me {
            return Role::Attack;
        }
        if keeper.is_some() {
            return Role::Support;
        }
        let rest: Vec<usize> = mates.iter().copied().filter(|&p| p != att).collect();
        let d_own = |i: usize| {
            let q = pos(i);
            hypot(q.x - own.x, q.y - own.y)
        };
        let mut back = rest[0];
        for &p in &rest {
            if d_own(p) < d_own(back) {
                back = p;
            }
        }
        if back == me {
            if lv.roles >= 2 {
                return Role::Defend;
            }
            let in_our_half = hypot(b.x - own.x, b.y - own.y) < hypot(b.x - enemy.x, b.y - enemy.y);
            return if in_our_half { Role::Defend } else { Role::Support };
        }
        Role::Support
    }

    /// calmBall (groupH.ts:660): the enemy nearest the ball's time to it, or None when it isn't calm
    fn calm_ball(&self, room: &Room, me: usize, bp: Pt, bv: Pt) -> Option<f64> {
        if hypot(bv.x, bv.y) > CALM_BALL {
            return None;
        }
        let team = room.players[me].team;
        let (mut near, mut nd) = (None, f64::INFINITY);
        for (i, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == team || !o.alive || o.spare {
                continue;
            }
            let d = hypot(ob.x - bp.x, ob.y - bp.y);
            if d < nd {
                nd = d;
                near = Some(i);
            }
        }
        let Some(near) = near else {
            cover(30);
            return Some(f64::INFINITY);
        };
        let v = self.seen_of(room.players[near].id);
        if hypot(v.0, v.1) > CALM_ENEMY || v.2 > 0.0 {
            return None;
        }
        cover(31);
        Some(max(0.0, nd - reach()) / 6.25)
    }

    /// padThreat (groupH.ts:677): the pad by our goal an enemy is heading for, and whether we'd get there first
    fn pad_threat(&self, room: &Room, me: usize, own: Pt) -> Option<(Pt, bool)> {
        let mb = room.players[me].body.as_ref().unwrap();
        let q = pt(mb.x, mb.y);
        let team = room.players[me].team;
        let mut best: Option<(Pt, bool)> = None;
        let mut bd = f64::INFINITY;
        for (px, py) in self.pads_up(room.tick) {
            let dg = hypot(px - own.x, py - own.y);
            if dg > PAD_NEAR || dg >= bd {
                continue;
            }
            let mut et = f64::INFINITY;
            for o in &room.players {
                let Some(ob) = o.body.as_ref() else { continue };
                if o.team == team || !o.alive || o.spare {
                    continue;
                }
                let v = self.seen_of(o.id);
                let (dx, dy) = (px - ob.x, py - ob.y);
                let d = hypot(dx, dy);
                if d > PAD_ENEMY {
                    continue;
                }
                if d > 2.5 && (v.0 * dx + v.1 * dy) / or1d(d) < 2.0 {
                    continue;
                }
                et = min(et, d / 6.25);
            }
            if et == f64::INFINITY {
                continue;
            }
            bd = dg;
            best = Some((pt(px, py), hypot(px - q.x, py - q.y) / 6.25 + 0.2 < et));
        }
        if let Some(b) = best {
            cover(if b.1 { 33 } else { 32 });
        }
        best
    }

    /// seenOf: a ball's speed and height as the last extraIn saw it; at rest when it wasn't seen
    fn seen_of(&self, id: u8) -> (f64, f64, f64) {
        self.seen.as_ref().and_then(|s| s.iter().find(|e| e.0 == id)).map_or((0.0, 0.0, 0.0), |e| (e.1, e.2, e.3))
    }

    /// nearestPad (groupH.ts:779)
    fn nearest_pad(&self, tick: i64, q: Pt, within: f64) -> Option<Pt> {
        let (mut best, mut bd) = (None, within);
        for (px, py) in self.pads_up(tick) {
            let d = hypot(px - q.x, py - q.y);
            if d < bd {
                bd = d;
                best = Some(pt(px, py));
            }
        }
        best
    }

    /// clampField: a point kept `pad` tiles inside the field box
    fn clamp_field(&self, p: Pt, pad: f64) -> Pt {
        let (x0, y0, x1, y1) = self.field;
        pt(max(x0 + pad, min(x1 - pad, p.x)), max(y0 + pad, min(y1 - pad, p.y)))
    }

    /// aimAt (groupH.ts:751): of the goal's middle and a spot each side, the one whose line from the ball passes
    /// furthest from their balls
    fn aim_at(&self, room: &Room, me: usize, ball: Pt, goal: Pt) -> Pt {
        let (ux, uy) = (goal.x - ball.x, goal.y - ball.y);
        let ul = or1(hypot(ux, uy));
        let (nx, ny) = (-uy / ul, ux / ul);
        let team = room.players[me].team;
        let (mut best, mut bs) = (goal, f64::NEG_INFINITY);
        for k in [0.0, -2.6, 2.6] {
            let a = pt(goal.x + nx * k, goal.y + ny * k);
            let (ax, ay) = (a.x - ball.x, a.y - ball.y);
            let al = or1(hypot(ax, ay));
            let mut clear = 8.0;
            for o in &room.players {
                let Some(ob) = o.body.as_ref() else { continue };
                if o.team == team || !o.alive {
                    continue;
                }
                let t = ((ob.x - ball.x) * ax + (ob.y - ball.y) * ay) / (al * al);
                if t < 0.0 || t > 1.0 {
                    continue;
                }
                clear = min(clear, hypot(ball.x + ax * t - ob.x, ball.y + ay * t - ob.y));
            }
            let sc = clear - abs(k) * 0.15;
            if sc > bs {
                bs = sc;
                best = a;
            }
        }
        best
    }
}
/// Math.abs
fn abs(x: f64) -> f64 {
    x.abs()
}
/// `(d || 1)`
fn or1d(d: f64) -> f64 {
    or1(d)
}

/// steer (groupH.ts:643): keys toward (tx, ty), the velocity we want there (slowing on arrival unless direct) less
/// the one we have
fn steer(q: Pt, v: (f64, f64), tx: f64, ty: f64, arrive: bool, diag: bool) -> i64 {
    let (dx, dy) = (tx - q.x, ty - q.y);
    let d = {
        let h = hypot(dx, dy);
        if h == 0.0 || h.is_nan() {
            1e-6
        } else {
            h
        }
    };
    let want = if arrive { min(9.0, d * 2.4) } else { 9.0 };
    let ex = (dx / d) * want - v.0;
    let ey = (dy / d) * want - v.1;
    let th = 0.6;
    if diag {
        if hypot(ex, ey) < th {
            return 0;
        }
        let (ax, ay) = (abs(ex), abs(ey));
        return (if ax >= ay * 0.414 { if ex > 0.0 { KEY_RIGHT } else { KEY_LEFT } } else { 0 }) | (if ay >= ax * 0.414 { if ey > 0.0 { KEY_DOWN } else { KEY_UP } } else { 0 });
    }
    (if ex > th { KEY_RIGHT } else if ex < -th { KEY_LEFT } else { 0 }) | (if ey > th { KEY_DOWN } else if ey < -th { KEY_UP } else { 0 })
}

/// keysWay (groupH.ts:699)
fn keys_way(keys: i64) -> Option<(f64, f64)> {
    let x = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let y = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
    if x == 0.0 && y == 0.0 {
        return None;
    }
    let l = hypot(x, y);
    Some((x / l, y / l))
}

/// pushTarget (groupH.ts:730): come round behind the ball, then drive through it; (point, direct, lined)
fn push_target(q: Pt, ball: Pt, goal: Pt) -> (Pt, bool, bool) {
    let (gx, gy) = (goal.x - ball.x, goal.y - ball.y);
    let gl = or1(hypot(gx, gy));
    let (ux, uy) = (gx / gl, gy / gl);
    let along = (ball.x - q.x) * ux + (ball.y - q.y) * uy;
    let off_s = (q.x - ball.x) * -uy + (q.y - ball.y) * ux;
    let off = abs(off_s);
    if along > 0.4 && off < reach() * 0.5 + along * 0.22 {
        cover(21);
        return (pt(ball.x + ux * 1.5 + uy * off_s * 0.9, ball.y + uy * 1.5 - ux * off_s * 0.9), true, true);
    }
    let back = reach() + 2.6;
    let (bx, by) = (ball.x - ux * back, ball.y - uy * back);
    if along < 0.4 && off < reach() + 1.2 {
        cover(22);
        let side = if off_s >= 0.0 { 1.0 } else { -1.0 };
        return (pt(bx - uy * side * (reach() + 1.6), by + ux * side * (reach() + 1.6)), true, false);
    }
    cover(23);
    (pt(bx, by), hypot(bx - q.x, by - q.y) > 2.0, false)
}

/// the mode block's JSON in a state's blocks after the base (botBrainWire.ts decodeState's loop: a flag lock, the egg,
/// a disc, the rally ball, gravity, items, crates, the mode's), or None
pub fn mode_json_in(blocks: &[u8]) -> Option<&str> {
    let b = blocks;
    let u32_ = |o: usize| -> Option<usize> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as usize) };
    let mut o = 0;
    while o < b.len() {
        match b[o] {
            2 => {
                let n = u32_(o + 1)?;
                return std::str::from_utf8(b.get(o + 5..o + 5 + n)?).ok();
            }
            6 => o += 3,
            1 => o += 30,
            7 => o += 6,
            5 | 9 => o += 5 + u32_(o + 1)?,
            4 => o += 2 + *b.get(o + 1)? as usize * 5,
            8 => o += 18 + *b.get(o + 17)? as usize * 3,
            _ => return None,
        }
    }
    None
}
/// where a state message's blocks start (after the balls and the features)
pub fn blocks_at(b: &[u8]) -> Option<usize> {
    if b.len() < 15 || b[0] != 1 {
        return None;
    }
    let u16_ = |o: usize| -> Option<usize> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize) };
    let u32_ = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let mut o = 15;
    for _ in 0..b[14] as usize {
        let mask = u32_(o + 32)?;
        o += 42 + 2 * mask.count_ones() as usize;
    }
    let nf = u16_(o)?;
    Some(o + 2 + nf * 7)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// two bots exactly as far from their goal (a kickoff on the Bowl): the room sees the tie at full precision, the
    /// brain float32 positions off the wire; both pick the lower id now, while nearest-only (main's rule) parted
    #[test]
    fn keeper_tie_same_at_any_precision() {
        let own = (32.0_f64, 18.0_f64);
        // (mirror spots about the goal's line: equal distances at full precision)
        let a = (24.37_f64, 11.113_f64);
        let b = (24.37_f64, 24.887_f64);
        let d = |p: (f64, f64)| hypot(p.0 - own.0, p.1 - own.1);
        let f = |p: (f64, f64)| (p.0 as f32 as f64, p.1 as f32 as f64);
        let full = [(d(a), 7u8), (d(b), 3u8)];
        let wire = [(d(f(a)), 7u8), (d(f(b)), 3u8)];
        assert_eq!(keeper_near(&full), 1);
        assert_eq!(keeper_near(&wire), 1);
        // (a real gap still wins whatever the ids)
        assert_eq!(keeper_near(&[(5.0, 9), (5.01, 1)]), 0);
        assert_eq!(keeper_near(&[(5.01, 1), (5.0, 9)]), 1);
        // (main's rule, the first strictly nearest: full and wire precision can part on such a tie)
        let old = |v: &[(f64, u8)]| (0..v.len()).fold(0, |n, i| if v[i].0 < v[n].0 { i } else { n });
        let near_pair = [(10.0, 7u8), (10.0 + 1e-7, 3u8)];
        let near_pair_wire = [(10.0 + 1e-7, 7u8), (10.0, 3u8)];
        assert_ne!(near_pair[old(&near_pair)].1, near_pair_wire[old(&near_pair_wire)].1);
        assert_eq!(near_pair[keeper_near(&near_pair)].1, near_pair_wire[keeper_near(&near_pair_wire)].1);
    }
}
