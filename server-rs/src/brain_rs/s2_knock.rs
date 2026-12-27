//! Knockout's bots in the brain (S2-B): server/modes/knock.ts (brainIn, start, brainPlaysOn, spawnAt, joined, botKeys)
//! and server/knockKit.ts (the bots: the void field, the islands, the rope across, the leap, the walk out of a
//! standoff, the run-ahead of 17 ways of pressing, Grapple, Heavy and Arrows), ported to press the TypeScript bots'
//! keys bit for bit on the same state messages, and their aims (protocol.ts aimCode) for the keys' tail.
//! The mode's block (modeBrain.ts kind 2: {"s": KnockState, "x": {"r": who is in the round, "e": the edge's rings
//! gone}, "h": the end hold, "a": each ball's AbState, "w": the arrows in flight}) goes into `Knock::brain_in`.
//! What the TypeScript copy reads through its own Box2D world and trap index comes from a Rust room built on the same
//! map (crate::room::Room::from_map, never stepped, as the TypeScript copy's): hookCast is its sim's hook_cast, the
//! crumbling floor its traps index, the smooth edge and the creep its knock Arena.
//! Proof: `tb-rooms brain-knock` (knock_check.rs) on server-rs/tools/brain-knock-dump.ts's logs.
use serde_json::Value;

use super::bot::Skill;
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE};
use super::jsnum::{atan2, cos, floor, hypot, max, min, round, sign, sin};
use super::rng::Rng;
use super::view::{is_diag_char, is_solid_char};
use super::world::{Phase, Room};
use crate::room::abilities::{ability_cfg, AbCfg};
use crate::room::knock::Arena;

const SQ: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// knockKit.ts DIRS: [keys, x, y]
const DIRS: [(i64, f64, f64); 9] = [
    (0, 0.0, 0.0),
    (KEY_RIGHT, 1.0, 0.0),
    (KEY_RIGHT | KEY_DOWN, SQ, SQ),
    (KEY_DOWN, 0.0, 1.0),
    (KEY_LEFT | KEY_DOWN, -SQ, SQ),
    (KEY_LEFT, -1.0, 0.0),
    (KEY_LEFT | KEY_UP, -SQ, -SQ),
    (KEY_UP, 0.0, -1.0),
    (KEY_RIGHT | KEY_UP, SQ, -SQ),
];
/// knockKit.ts TAP
const TAP: f64 = 0.3;
/// KNOCK_LEAP_MAX
const LEAP_MAX: f64 = 2.2;
/// shared/knock.ts KNOCK (ticks)
const FALL: f64 = 24.0;
const HOLD: i64 = 90;
const CREEP_AT: i64 = 35 * 60;
const CREEP_EVERY: i64 = 3 * 60;
const CREEP_WARN: i64 = 60;
const SHRINK_AT: i64 = 20 * 60;
const SUMO_HOLD: i64 = 3 * 60;
const SUMO_CREEP_AT: i64 = 8 * 60;
const SUMO_CREEP_EVERY: i64 = 72;
/// shared/abilitySets.ts ABIL (the parts the bots read)
const GRAPPLE_METER: f64 = 180.0;
const HEAVY_ACCEL: f64 = 0.55;
const ARROW_CHARGE: f64 = 40.0;
const ARROW_SPEED_MIN: f64 = 9.0;
const ARROW_SPEED_MAX: f64 = 18.0;
/// abilities.ts GM_EMPTY, GM_RELEASE
const GM_EMPTY: i64 = 1;
const GM_RELEASE: i64 = 2;
/// constants.ts DT
const DT: f64 = 1.0 / TICK_RATE as f64;
/// PHYS.ballRadius (spawnFor reads the constant, not the room's physics)
const BALL_RADIUS: f64 = 0.475;

/// knockKit.ts LV: look ahead (s), ticks between plans, aim spread (rad), goes after others, shoots
struct Lv {
    horizon: f64,
    every: i64,
    spread: f64,
    hunt: bool,
    arrows: bool,
}
const LV: [Lv; 3] = [
    Lv { horizon: 0.5, every: 9, spread: 0.2, hunt: true, arrows: false },
    Lv { horizon: 0.7, every: 6, spread: 0.12, hunt: true, arrows: true },
    Lv { horizon: 0.9, every: 3, spread: 0.06, hunt: true, arrows: true },
];


/// (checks) how often each branch of the bots ran, for knock_check's list of what the recordings reach
pub const COV_NAMES: [&str; 26] = ["rope held across", "rope across fired", "rope across: no post (bad spot)", "leap set", "leap over the gap", "leap run-up", "walk out of a standoff", "wander path set", "to a launch spot", "away from the edge", "charge set", "back off a close foe", "round to its far side", "no foe: safest floor", "grapple hook held", "grapple rope fired", "heavy for a hit", "heavy against an arrow", "arrow drawing", "arrow let go", "arrow picked", "a run falls", "a run blocked by a post", "a charge run meets its foe", "noise draw", "round one's respawn"];
thread_local! {
    static COV: std::cell::RefCell<[u64; 26]> = const { std::cell::RefCell::new([0; 26]) };
}
#[inline]
fn cov(i: usize) {
    COV.with(|c| c.borrow_mut()[i] += 1);
}
/// the branch counts so far (and zeroed)
pub fn take_cov() -> [u64; 26] {
    COV.with(|c| std::mem::take(&mut *c.borrow_mut()))
}

/// knockKit.ts BotSt
#[derive(Clone, Debug, Default)]
pub struct BotSt {
    pub keys: i64,
    pub until: i64,
    pub draw: i64,
    pub draw_to: i64,
    pub rest: i64,
    pub rope: i64,
    pub aim: f64,
    pub charge: i64,
    pub foe: i64,
    pub x_at: i64,
    pub x_aim: f64,
    pub x_from: i64,
    pub px: f64,
    pub py: f64,
    pub p_at: i64,
    pub d_until: i64,
    pub path: Option<Vec<(f64, f64)>>,
    /// launch spots that gave no rope (a Set of "x,y": insertion order kept)
    pub bad: Vec<(i64, i64)>,
    pub leap: Option<Leap>,
}
#[derive(Clone, Debug, Default)]
pub struct Leap {
    pub rx: f64,
    pub ry: f64,
    pub bx: f64,
    pub by: f64,
    pub to: i64,
    pub go: i64,
    pub until: i64,
}

/// the parts of a ball's AbState (shared/abilities.ts) the bots read
#[derive(Clone, Debug, Default)]
pub struct Ab {
    pub hook: bool,
    pub hv: bool,
    pub fuel: f64,
    pub chg: f64,
    pub cd: f64,
    pub gm: f64,
    pub gl: f64,
    pub gf: i64,
}
/// an arrow in flight (shared/abilities.ts Arrow, from the block's "w")
#[derive(Clone, Debug)]
pub struct Arrow {
    pub id: f64,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub g: f64,
    pub at: f64,
    pub end: f64,
    pub ex: f64,
    pub ey: f64,
    pub hit: Option<f64>,
}
/// knockKit.ts fieldNow's field
struct Field {
    t: i64,
    lv: i64,
    d: Vec<f32>,
    nx: Vec<i32>,
    ny: Vec<i32>,
}
/// knockKit.ts edge(): how far from the void, and the way to it
#[derive(Clone, Copy)]
struct Edge {
    d: f64,
    ux: f64,
    uy: f64,
}

/// Knockout's mirror in the brain's copy (modes/knock.ts Knockout + its KnockKit), one per room on a Knockout map
pub struct Knock {
    /// the copy's Box2D walls, trap index and arena (a Rust room on the map, never stepped)
    arena: super::s2_mini_e::OwnRoom,
    /// every feature's state (s, u) as the states set it, over the room's whole feature list (world.rs's parse has no
    /// hazards pack, so its Room.feat stops short of the crumbling floor); feat0: the copy's starting states
    pub feat: Vec<(i64, i64)>,
    feat0: Vec<(i64, i64)>,
    // ---- KnockState (the block's "s") ----
    pub round: f64,
    pub gap: bool,
    pub start: i64,
    pub out: Vec<i64>,
    /// rounds won by player id (a JS object: ascending ids)
    pub wins: Vec<(i64, f64)>,
    pub last: bool,
    pub st_creep: Option<i64>,
    /// who is in the round and on which team (a Map: insertion order)
    pub in_round: Vec<(u8, u8)>,
    brain_ph: Option<Phase>,
    /// endHold's tick (the block's "h")
    pub end_hold: Option<i64>,
    /// each ball's AbState, by id ("a"), and the arrows ("w")
    pub abs: Vec<(u8, Ab)>,
    pub arrows: Vec<Arrow>,
    /// Player.aim of each ball (the copy's players keep theirs from tick to tick)
    pub aims: Vec<(u8, u32)>,
    // ---- KnockKit ----
    creep: i64,
    rings_done: i64,
    field: Option<Field>,
    pub bots: Vec<(u8, BotSt)>,
    vel: Vec<(u8, f64, f64)>,
    brain_at: Option<(i64, i64)>,
    comps: Option<Vec<i32>>,
    launches: Vec<((i32, i32, u64), Vec<(f64, f64)>)>,
    /// the game's abilities this state (syncAbilities: abCfgOf)
    pub cfg: Option<AbCfg>,
    /// (checks) respawns at round one's start that placed a ball without the room's clearSpot
    pub start_respawns: u64,
    /// (M3, s2_mini_k.rs: Knockout as a mini-game) the kit's void arena when the map isn't Knockout's main mode, whose
    /// Rust room has no knock arena of its own (the copy's map grid, as the TypeScript kit reads room.map)
    own_arena: Option<Arena>,
    /// creep_every_of(the map) for one tick and map (its tick, the map's address, the answer): field_now asks it on
    /// every edge read, two lookups in the map's JSON each time (most of a Knockout bot's think in the browser)
    every_memo: Option<(i64, usize, i64)>,
}

/// physics.ts hookCast (crates left out) on the copy's walls, the thread's tb2 hooks put back after (a room may be
/// mid-step on this thread)
pub fn cast(sim: &mut crate::sim::Sim, x0: f64, y0: f64, x1: f64, y1: f64) -> Option<(f64, f64)> {
    let h = crate::tb2::hooks_now();
    let r = sim.hook_cast(x0, y0, x1, y1);
    crate::tb2::hooks_put(h);
    r
}

/// a map of Knockout's main mode (the mini-game's knockout is not this)
pub fn is_knock(def: &Value) -> bool {
    def["mode"].as_str() == Some("knock")
}
fn is_sumo(def: &Value) -> bool {
    is_knock(def) && crate::objects::truthy(&def["sumo"])
}
fn creep_every_of(def: &Value) -> i64 {
    if is_sumo(def) {
        SUMO_CREEP_EVERY
    } else {
        CREEP_EVERY
    }
}
/// shared/knock.ts creepLevel
fn creep_level(creep: i64, t: i64, every: i64) -> i64 {
    if creep == 0 || t < creep {
        0
    } else {
        1 + floor((t - creep) as f64 / every as f64) as i64
    }
}
/// knockTeams(rules): the copy is private, so the host's rules
fn teams_of(room: &Room) -> bool {
    crate::room::rules::value(&room.rules, "knockTeams") != 0.0
}
/// playing(): every ball on a team that isn't a spare, in the players' order
fn playing(room: &Room) -> impl Iterator<Item = usize> + '_ {
    (0..room.players.len()).filter(|&i| room.players[i].team != 0 && !room.players[i].spare)
}
/// knockKit.ts keysToward: the move keys nearest a direction
fn keys_toward(dx: f64, dy: f64) -> i64 {
    let (mut best, mut bs) = (0, f64::NEG_INFINITY);
    for &(k, x, y) in &DIRS {
        if k == 0 {
            continue;
        }
        let s = x * dx + y * dy;
        if s > bs {
            bs = s;
            best = k;
        }
    }
    best
}
/// shared/abilities.ts aimCode
pub fn aim_code(rad: f64) -> u32 {
    let r = round((rad / (std::f64::consts::PI * 2.0)) * 4096.0);
    (1.0 + (((r % 4096.0) + 4096.0) % 4096.0)) as u32
}
/// shared/abilities.ts grappleReady (the meter is live: GRAPPLE_METER_LIVE)
fn grapple_ready(s: Option<&Ab>, need: f64) -> bool {
    match s {
        None => true,
        Some(s) => !(s.gl > 0.0 || (s.gf & GM_EMPTY) != 0) && (s.gf & GM_RELEASE) == 0 && s.gm >= max(1.0, need),
    }
}
/// shared/abilities.ts arrowAt
fn arrow_at(a: &Arrow, tick: f64) -> (f64, f64, f64, f64) {
    let n = tick - a.at;
    if n >= a.end - a.at {
        let m = a.end - a.at;
        let s = m * DT;
        return (a.ex, a.ey, a.vx, a.vy + a.g * s);
    }
    let s = max(0.0, n) * DT;
    (a.x + a.vx * s, a.y + a.vy * s + 0.5 * a.g * s * s, a.vx, a.vy + a.g * s)
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
/// a JS truthy number field (undefined, null, 0 and NaN false)
fn truthy_num(v: &Value) -> bool {
    v.as_f64().map_or(false, |x| x != 0.0 && !x.is_nan())
}

/// the map grid's char at (x, y) floored as JS indexes it (m.grid[y]?.[x]: None off it)
fn grid_at(m: &super::view::ParsedMap, x: f64, y: f64) -> Option<char> {
    let (cx, cy) = (floor(x), floor(y));
    if cx < 0.0 || cy < 0.0 {
        return None;
    }
    m.grid.get(cy as usize).and_then(|r| r.get(cx as usize)).copied()
}

impl Knock {
    /// the mode as the TypeScript copy's Room constructor makes it (Knockout + a fresh KnockKit) on this map
    pub fn new(room: &Room) -> Knock {
        let base: Value = {
            let mut b: Value = serde_json::from_str(include_str!("../../tests/room-base.json")).expect("room base");
            b["isPrivate"] = Value::Bool(true);
            b["settings"] = serde_json::json!({ "rules": room.rules.clone() });
            b
        };
        let arena = super::s2_mini_e::OwnRoom::from_map(&room.map.def, &base);
        let own_arena = if arena.knock.is_none() { Some(Arena::of(&room.map.grid)) } else { None };
        let feat0: Vec<(i64, i64)> = arena.feats.iter().map(|f| (f.s as i64, f.u as i64)).collect();
        Knock {
            feat: feat0.clone(),
            feat0,
            arena,
            round: 0.0,
            gap: true,
            start: 0,
            out: vec![],
            wins: vec![],
            last: false,
            st_creep: None,
            in_round: vec![],
            brain_ph: None,
            end_hold: None,
            abs: vec![],
            arrows: vec![],
            aims: vec![],
            creep: 0,
            rings_done: 0,
            field: None,
            bots: vec![],
            vel: vec![],
            brain_at: None,
            comps: None,
            launches: vec![],
            cfg: None,
            start_respawns: 0,
            own_arena,
            every_memo: None,
        }
    }
    fn ar(&self) -> &Arena {
        match self.own_arena.as_ref() {
            Some(a) => a,
            None => &self.arena.knock.as_ref().expect("a knock map").kit.arena,
        }
    }

    /// kit.reset
    fn kit_reset(&mut self) {
        self.rings_done = 0;
        self.field = None;
        self.every_memo = None;
        self.bots.clear();
        self.creep = 0;
    }

    /// kit.newRound(creep): the void creeps in from `creep`, the floor whole again (hooks.resetHazards: the crumbling
    /// floor's features back to the copy's start, in the copy and in this mirror's list)
    fn kit_new_round(&mut self, room: &mut Room, creep: i64) {
        self.creep = creep;
        self.rings_done = 0;
        self.field = None;
        self.every_memo = None;
        for c in &self.arena.traps.crumbles {
            if let (Some(f), Some(&f0)) = (self.feat.get_mut(c.feat), self.feat0.get(c.feat)) {
                *f = f0;
            }
            if let Some(f) = room.feat.get_mut(c.feat) {
                f.s = self.feat0[c.feat].0 as i32;
                f.u = self.feat0[c.feat].1;
            }
        }
    }

    // ---------- (M3) the kit as Knockout the mini-game drives it (minis/groupK.ts KnockMini, s2_mini_k.rs) ----------

    /// kit.reset (KnockMini.setup, brainRound)
    pub(crate) fn mini_reset(&mut self) {
        self.kit_reset();
    }
    /// kit.newRound(creep) (KnockMini.setup with 0, begin with the round's creep)
    pub(crate) fn mini_new_round(&mut self, room: &mut Room, creep: i64) {
        self.kit_new_round(room, creep);
    }
    /// the state's feature changes into this mirror's whole list (as s2b.rs state_in does for the main mode)
    pub(crate) fn mini_feats(&mut self, feats: &[(usize, i32, i64)]) {
        for &(i, st, u) in feats {
            if let Some(f) = self.feat.get_mut(i) {
                *f = (st as i64, u);
            }
        }
    }
    /// KnockMini.fromData: kit.creep from the data, then kit.seeVel
    pub(crate) fn mini_from_data(&mut self, room: &Room, creep: i64) {
        self.creep = creep;
        self.see_vel(room);
    }
    /// KnockMini.extraIn: kit.brainSync(e, c) (its "round" is the creep's start here)
    pub(crate) fn mini_brain_sync(&mut self, rings: i64, round: i64) {
        let k = (round, rings);
        if Some(k) != self.brain_at {
            self.field = None;
        }
        self.brain_at = Some(k);
        self.rings_done = rings;
    }
    /// kit.seeVel
    fn see_vel(&mut self, room: &Room) {
        self.vel = room.players.iter().filter(|p| p.alive && p.body.is_some()).map(|p| (p.id, p.body.as_ref().unwrap().vx, p.body.as_ref().unwrap().vy)).collect();
    }
    /// modeFromState's abilities and arrows (the block's "a" and "w") and its end hold ("h")
    pub(crate) fn mini_block_rest(&mut self, room: &Room, b: &Value) {
        self.abs_in(room, b);
        self.end_hold = b["h"].as_f64().map(|h| h as i64);
    }
    /// KnockKit.botKeys(me, foes) (`foes`: player indexes)
    pub(crate) fn mini_keys(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], sk: Option<&Skill>) -> i64 {
        self.kit_keys(room, rng, me, foes, sk)
    }

    /// modeBrain.ts modeFromState for Knockout (Knockout.brainIn, then the abilities and arrows, then the end hold),
    /// on the copy whose balls the state has just placed; then syncAbilities's cfg
    pub fn brain_in(&mut self, room: &Room, json: &str) {
        let Ok(b) = serde_json::from_str::<Value>(json) else { return };
        // ---- Knockout.brainIn ----
        let ph = room.phase;
        let still = |p: Option<Phase>| matches!(p, Some(Phase::Countdown) | Some(Phase::Warmup));
        if (ph == Phase::Countdown || ph == Phase::Warmup) && self.brain_ph != Some(ph) && !still(self.brain_ph) {
            self.kit_reset();
        }
        self.brain_ph = Some(ph);
        let st = &b["s"];
        if st["k"].as_str() == Some("knock") {
            self.round = num(&st["round"]);
            self.gap = st["phase"].as_str() == Some("gap");
            self.start = num(&st["start"]) as i64;
            self.out = st["out"].as_array().map_or(vec![], |a| a.iter().map(|v| num(v) as i64).collect());
            let mut wins: Vec<(i64, f64)> = st["wins"].as_object().map_or(vec![], |o| o.iter().filter_map(|(k, v)| Some((k.parse::<i64>().ok()?, num(v)))).collect());
            wins.sort_by_key(|w| w.0);
            self.wins = wins;
            self.last = st["last"].as_bool() == Some(true);
            self.st_creep = st["creep"].as_f64().map(|c| c as i64);
            self.creep = self.st_creep.unwrap_or(0);
        }
        let x = &b["x"];
        self.in_round = x["r"].as_array().map_or(vec![], |a| a.iter().filter_map(|r| Some((r[0].as_u64()? as u8, r[1].as_u64()? as u8))).collect());
        // (a JS Map from the rows: a repeated id keeps its first place, the last value)
        let mut ir: Vec<(u8, u8)> = vec![];
        for &(id, t) in &self.in_round {
            match ir.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1 = t,
                None => ir.push((id, t)),
            }
        }
        self.in_round = ir;
        // kit.brainSync(x.e ?? 0, st.round)
        let e = x["e"].as_f64().unwrap_or(0.0) as i64;
        let k = (self.round as i64, e);
        if Some(k) != self.brain_at {
            self.field = None;
        }
        self.brain_at = Some(k);
        self.rings_done = e;
        // kit.seeVel
        self.see_vel(room);
        // ---- the abilities and the arrows in flight ----
        self.abs_in(room, &b);
        self.end_hold = b["h"].as_f64().map(|h| h as i64);
    }

    /// powerBrain.ts powerFromState's ability part, every state while no mode block has come (Knockout on a side-view map
    /// of layers, whose room sends none: modeBrain.ts modeBrainPlays): each ball with a body that the Thrusters headings
    /// (kind 10) or the powerup block's ability part (kind 11, bits 4096 and 8192) lists has newAb's state with the
    /// block's rest, meter, wait, flags and rope; the others have none. Before, no ball had one here, while the
    /// TypeScript copy had the listed balls': its bots could press Heavy during an Arrows rest and these could not
    pub fn power_abs(&mut self, room: &Room, a: Option<&[u8]>, rows: &[super::s2_modes::PowerRow]) {
        let heads = super::s2_abil::heads_of(a);
        self.abs.clear();
        for p in room.players.iter().filter(|p| p.body.is_some()) {
            // (Maps by id: a later entry of the same id wins)
            let r = rows.iter().rev().find(|r| r.id == p.id);
            if !heads.iter().any(|e| e.0 == p.id) && !r.is_some_and(|r| r.m & (4096 | 8192) != 0) {
                continue;
            }
            let [cd, gm, gl, gf] = r.and_then(|r| r.ab).map_or([0.0, GRAPPLE_METER, 0.0, 0.0], |b| b.map(|x| x as f64));
            let hook = r.is_some_and(|r| r.ab_hook.is_some());
            self.abs.push((p.id, Ab { hook, hv: false, fuel: crate::room::abilities::THRUST_FUEL, chg: 0.0, cd, gm, gl, gf: gf as i64 }));
        }
    }

    /// modeFromState's abilities ("a": each ball's AbState) and the arrows in flight ("w")
    fn abs_in(&mut self, room: &Room, b: &Value) {
        if let Some(rows) = b["a"].as_array() {
            self.abs = rows
                .iter()
                .filter_map(|r| {
                    let s = &r[1];
                    Some((
                        r[0].as_u64()? as u8,
                        Ab {
                            hook: s["hook"].is_object(),
                            hv: s["hv"].as_bool() == Some(true),
                            fuel: num(&s["fuel"]),
                            chg: num(&s["chg"]),
                            cd: num(&s["cd"]),
                            gm: num(&s["gm"]),
                            gl: num(&s["gl"]),
                            gf: num(&s["gf"]) as i64,
                        },
                    ))
                })
                .collect();
            let snap = room.tick as f64;
            self.arrows = b["w"]
                .as_array()
                .map_or(vec![], |a| a.iter().filter_map(|r| {
                    let r = r.as_array()?;
                    if r.len() < 14 || !r.iter().all(|v| v.as_f64().map_or(false, |x| x.is_finite())) {
                        return None;
                    }
                    let v = |i: usize| r[i].as_f64().unwrap();
                    let hit = if r.len() >= 16 { Some(v(14)) } else { None };
                    Some(Arrow { id: v(1), x: v(3), y: v(4), vx: v(5), vy: v(6), g: v(7), at: v(8), end: v(9), ex: v(10), ey: v(11), hit: hit.filter(|h| !(*h > snap)) })
                }).collect());
        }
    }

    /// syncAbilities: the game's abilities as the copy plays them (roomAbilityCfg: the copy is private)
    pub fn sync(&mut self, room: &Room) {
        self.cfg = ability_cfg(&serde_json::json!({ "rules": room.rules.clone() }), &room.map.def, true);
    }

    /// Knockout.start (brainStart): BrainWorld calls it when the countdown ends on this state; newRound(0)
    pub fn start(&mut self, room: &mut Room, rng: &mut Rng) {
        let def = &room.map.def;
        let t = room.tick;
        let start = t;
        let creep = start + if is_sumo(def) { SUMO_CREEP_AT } else { CREEP_AT };
        // kit.newRound(creep) (its resetHazards: the crumbling floor whole again in the copy)
        self.kit_new_round(room, creep);
        self.round += 1.0;
        self.gap = false;
        self.start = start;
        self.out.clear();
        self.st_creep = Some(creep);
        let _ = (HOLD, SUMO_HOLD, SHRINK_AT);
        let all: Vec<usize> = playing(room).collect();
        self.in_round = all.iter().map(|&i| (room.players[i].id, room.players[i].team)).collect();
        for &i in &all {
            if !room.players[i].alive {
                // hooks.respawn(p, spawnFor(p)): back on that spot now (the room's clearSpot and unstack not run here:
                // counted, the next state places it)
                let at = spawn_for(room, i, rng);
                self.start_respawns += 1;
                cov(25);
                let p = &mut room.players[i];
                if let (Some((x, y)), Some(b)) = (at, p.body.as_mut()) {
                    b.x = x;
                    b.y = y;
                    b.vx = 0.0;
                    b.vy = 0.0;
                    p.alive = true;
                    p.carrying = -1;
                }
            }
        }
    }

    /// Knockout.brainPlaysOn (timeUp's rule)
    pub fn plays_on(&self, room: &Room) -> bool {
        let tied = if teams_of(room) {
            room.score[0] == room.score[1]
        } else {
            let (mut n, mut ids) = (0.0, 0);
            for i in playing(room) {
                let id = room.players[i].id as i64;
                let w = self.wins.iter().find(|e| e.0 == id).map_or(0.0, |e| e.1);
                if w > n {
                    n = w;
                    ids = 1;
                } else if w == n && n > 0.0 {
                    ids += 1;
                }
            }
            ids != 1
        };
        !((self.gap && !tied) || self.last)
    }

    fn in_it(&self, id: u8) -> bool {
        self.in_round.iter().any(|e| e.0 == id) && !self.out.contains(&(id as i64))
    }

    /// Knockout.joined: someone coming in mid-round sits it out (true: the copy pops it, a leave)
    pub fn joined_pops(&self, room: &Room, i: usize) -> bool {
        let counting = matches!(room.phase, Phase::Playing | Phase::Overtime);
        counting && !self.in_round.iter().any(|e| e.0 == room.players[i].id) && room.players[i].alive
    }

    /// the aim Player.aim holds for this ball (0 none)
    pub fn aim_of(&self, id: u8) -> u32 {
        self.aims.iter().find(|a| a.0 == id).map_or(0, |a| a.1)
    }
    fn set_aim(&mut self, id: u8, a: u32) {
        match self.aims.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = a,
            None => self.aims.push((id, a)),
        }
    }

    /// Knockout.botKeys: None when the game isn't counting (the ctf decide goes on), else the bot's keys
    pub fn bot_keys(&mut self, room: &Room, rng: &mut Rng, me: usize, sk: Option<&Skill>) -> Option<i64> {
        let p = &room.players[me];
        if p.body.is_none() || !matches!(room.phase, Phase::Playing | Phase::Overtime) {
            return None;
        }
        if self.gap || room.tick < self.start {
            return Some(0);
        }
        if !self.in_it(p.id) {
            return Some(0);
        }
        let teams = teams_of(room);
        let foes: Vec<usize> = playing(room)
            .filter(|&i| {
                let o = &room.players[i];
                i != me && o.alive && o.body.is_some() && self.in_it(o.id) && (!teams || o.team != p.team)
            })
            .collect();
        Some(self.kit_keys(room, rng, me, &foes, sk))
    }

    // ---------- KnockKit's bots ----------

    /// hookCast(world, x0, y0, x1, y1, layer, false): `l` the floor whose walls hold it (a multi-layer map's; the
    /// kit passes the bot's own, powerOf(me.body).layer, but launchSpot's 0)
    fn hook_cast(&mut self, l: u8, x0: f64, y0: f64, x1: f64, y1: f64) -> Option<(f64, f64)> {
        if let Some(f) = self.arena.sim.floors.as_mut() {
            f.ray = l;
        }
        cast(&mut self.arena.sim, x0, y0, x1, y1)
    }
    /// the void as the floor is now: empty space, off the map, broken crumbling floor
    fn hole_at(&self, room: &Room, x: f64, y: f64, lv: i64) -> bool {
        if self.ar().void_at(x, y, lv as u32) {
            return true;
        }
        let tr = &self.arena.traps;
        if tr.crumbles.is_empty() {
            return false;
        }
        let key = floor(y) as i64 * room.map.w as i64 + floor(x) as i64;
        let Some(&k) = tr.at.get(&key) else { return false };
        let c = &tr.crumbles[k];
        // crumbleStage(C, tick + 20, feat) < 2 is solid
        let tk = (room.tick + 20) as f64;
        let stage = match self.feat.get(c.feat) {
            Some(&(fs, fu)) if fs != 0 => {
                let d = tk - fu as f64;
                let (warn, off, regrow) = (c.warn as f64, c.off as f64, c.regrow as f64);
                if d < 0.0 {
                    0
                } else if d < warn {
                    1
                } else if c.off < 0 || d < warn + off {
                    2
                } else if d < warn + off + regrow {
                    3
                } else {
                    0
                }
            }
            _ => 0,
        };
        !(stage < 2)
    }
    fn field_now(&mut self, room: &Room) -> &Field {
        let t = room.tick;
        let def = &room.map.def;
        let at = def as *const Value as usize;
        let every = match self.every_memo {
            Some((mt, ma, e)) if mt == t && ma == at => e,
            _ => {
                let e = creep_every_of(def);
                self.every_memo = Some((t, at, e));
                e
            }
        };
        let lv = creep_level(self.creep, t + CREEP_WARN, every);
        let fresh = matches!(&self.field, Some(f) if t - f.t < 30 && f.lv == lv);
        if !fresh {
            let (w, h) = (room.map.w as i64, room.map.h as i64);
            let n = (w * h) as usize;
            let (mut d, mut nx, mut ny) = (vec![1e9f32; n], vec![0i32; n], vec![0i32; n]);
            let mut front: Vec<usize> = vec![];
            for y in 0..h {
                for x in 0..w {
                    if self.hole_at(room, x as f64 + 0.5, y as f64 + 0.5, lv) {
                        let k = (y * w + x) as usize;
                        d[k] = 0.0;
                        nx[k] = x as i32;
                        ny[k] = y as i32;
                        front.push(k);
                    }
                }
            }
            for y in 0..h {
                for x in 0..w {
                    if x != 0 && y != 0 && x < w - 1 && y < h - 1 {
                        continue;
                    }
                    let k = (y * w + x) as usize;
                    if d[k] == 0.0 {
                        continue;
                    }
                    d[k] = 1.0;
                    nx[k] = if x < 1 { -1 } else if x >= w - 1 { w as i32 } else { x as i32 };
                    ny[k] = if y < 1 { -1 } else if y >= h - 1 { h as i32 } else { y as i32 };
                    front.push(k);
                }
            }
            while !front.is_empty() {
                let mut next = vec![];
                for &k in &front {
                    let (x, y) = (k as i64 % w, k as i64 / w);
                    for dy in -1..=1i64 {
                        for dx in -1..=1i64 {
                            if dx == 0 && dy == 0 {
                                continue;
                            }
                            let (xx, yy) = (x + dx, y + dy);
                            if xx < 0 || yy < 0 || xx >= w || yy >= h {
                                continue;
                            }
                            let nk = (yy * w + xx) as usize;
                            let v = hypot((xx - nx[k] as i64) as f64, (yy - ny[k] as i64) as f64);
                            if v + 1e-6 < d[nk] as f64 {
                                d[nk] = v as f32;
                                nx[nk] = nx[k];
                                ny[nk] = ny[k];
                                next.push(nk);
                            }
                        }
                    }
                }
                front = next;
            }
            self.field = Some(Field { t, lv, d, nx, ny });
        }
        self.field.as_ref().unwrap()
    }
    /// the map's islands (comps): each floor tile's connected patch, not counting the creep or broken floor
    fn comps(&mut self, room: &Room) -> &Vec<i32> {
        if self.comps.is_none() {
            let (w, h) = (room.map.w as i64, room.map.h as i64);
            let ar = self.ar();
            let mut c = vec![0i32; (w * h) as usize];
            let mut n = 0;
            for k in 0..w * h {
                if c[k as usize] != 0 || ar.void_tile((k % w) as f64 + 0.5, floor(k as f64 / w as f64) + 0.5) {
                    continue;
                }
                n += 1;
                let mut q = vec![k];
                c[k as usize] = n;
                while let Some(j) = q.pop() {
                    let (x, y) = (j % w, floor(j as f64 / w as f64) as i64);
                    for (dx, dy) in [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)] {
                        let (xx, yy) = (x + dx, y + dy);
                        let jj = yy * w + xx;
                        if xx < 0 || yy < 0 || xx >= w || yy >= h || c[jj as usize] != 0 || ar.void_tile(xx as f64 + 0.5, yy as f64 + 0.5) {
                            continue;
                        }
                        c[jj as usize] = n;
                        q.push(jj);
                    }
                }
            }
            self.comps = Some(c);
        }
        self.comps.as_ref().unwrap()
    }
    /// comp[floor(y) * w + floor(x)] ?? 0
    fn ci(&mut self, room: &Room, x: f64, y: f64) -> i32 {
        let w = room.map.w as i64;
        let k = floor(y) as i64 * w + floor(x) as i64;
        let c = self.comps(room);
        if k < 0 || k as usize >= c.len() {
            0
        } else {
            c[k as usize]
        }
    }
    fn edge(&mut self, room: &Room, x: f64, y: f64) -> Edge {
        let (mw, mh) = (room.map.w as i64, room.map.h as i64);
        let f = self.field_now(room);
        let (cx, cy) = (floor(x), floor(y));
        if cx < 0.0 || cy < 0.0 || cx >= mw as f64 || cy >= mh as f64 {
            return Edge { d: -1.0, ux: 0.0, uy: 0.0 };
        }
        let k = (cy as i64 * mw + cx as i64) as usize;
        if f.d[k] == 0.0 {
            return Edge { d: -1.0, ux: 0.0, uy: 0.0 };
        }
        let (vx, vy) = (f.nx[k] as f64 + 0.5 - x, f.ny[k] as f64 + 0.5 - y);
        let l0 = hypot(vx, vy);
        let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
        Edge { d: max(0.0, l - 0.5), ux: vx / l, uy: vy / l }
    }
    fn vel_of(&self, id: u8) -> (f64, f64) {
        self.vel.iter().find(|v| v.0 == id).map_or((0.0, 0.0), |v| (v.1, v.2))
    }

    /// KnockKit.botKeys: a bot's keys this tick, ability keys included (and its aim on the player)
    fn kit_keys(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], sk: Option<&Skill>) -> i64 {
        let mp = &room.players[me];
        let Some(b) = mp.body.as_ref() else { return 0 };
        let my_id = mp.id;
        let t = room.tick;
        let lv: usize = match sk {
            None => 2,
            Some(s) if s.tactics >= 2 => 2,
            Some(s) if s.tactics == 1 => 1,
            _ => 0,
        };
        let big_l = &LV[lv];
        if !self.bots.iter().any(|e| e.0 == my_id) {
            let rest = t + 40 + floor(rng.random() * 60.0) as i64;
            self.bots.push((my_id, BotSt { rest, ..Default::default() }));
        }
        let (qx, qy, vx0, vy0) = (b.x, b.y, b.vx, b.vy);
        let ab: Option<Ab> = self.abs.iter().find(|e| e.0 == my_id).map(|e| e.1.clone());
        let cfg = self.cfg.clone();
        let here = self.edge(room, qx, qy);
        let mut st = std::mem::take(&mut self.bots.iter_mut().find(|e| e.0 == my_id).unwrap().1);
        self.set_aim(my_id, 0);
        let out = self.kit_keys_st(room, rng, me, foes, sk, big_l, lv, &mut st, (qx, qy, vx0, vy0), ab.as_ref(), cfg.as_ref(), here);
        self.bots.iter_mut().find(|e| e.0 == my_id).unwrap().1 = st;
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn kit_keys_st(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], sk: Option<&Skill>, big_l: &Lv, lv: usize, st: &mut BotSt, pv: (f64, f64, f64, f64), ab: Option<&Ab>, cfg: Option<&AbCfg>, here: Edge) -> i64 {
        let (qx, qy, vx0, vy0) = pv;
        let my_id = room.players[me].id;
        let t = room.tick;
        let pos = |i: usize| -> (f64, f64) {
            let b = room.players[i].body.as_ref().unwrap();
            (b.x, b.y)
        };
        let mut keys = st.keys;
        // the foe it goes after: near, and nearer its edge the better
        let (mut foe, mut fd, mut fs): (Option<usize>, f64, f64) = (None, f64::INFINITY, f64::INFINITY);
        for &o in foes {
            let (ox, oy) = pos(o);
            let dd = hypot(ox - qx, oy - qy);
            let score = dd * 0.6 + max(0.0, self.edge(room, ox, oy).d) + if room.players[o].id as i64 == st.foe { -2.0 } else { 0.0 };
            if score < fs {
                fs = score;
                fd = dd;
                foe = Some(o);
            }
        }
        if let Some(f) = foe {
            if room.players[f].id as i64 != st.foe {
                st.foe = room.players[f].id as i64;
                st.charge = 0;
            }
        }
        let has_hook = ab.map_or(false, |a| a.hook);
        // ---- a rope across to another island (where the foe is), from near our edge ----
        {
            let gk = cfg.map_or(0, |c| c.grapple) as i64;
            let mine = self.ci(room, qx, qy);
            if st.leap.is_some() {
                let lp = st.leap.clone().unwrap();
                if mine as i64 == lp.to || t > lp.until {
                    st.leap = None;
                } else if lp.go == 0 {
                    if hypot(lp.rx - qx, lp.ry - qy) < 0.8 {
                        st.leap.as_mut().unwrap().go = t;
                    } else {
                        cov(5);
                        return keys_toward(lp.rx - qx, lp.ry - qy);
                    }
                }
                if let Some(lp) = st.leap.as_ref() {
                    cov(4);
                    return keys_toward(lp.bx - qx, lp.by - qy);
                }
            }
            if st.x_at != 0 {
                let done = (mine != 0 && mine as i64 != st.x_from && here.d > 1.0) || t - st.x_at > 150 || (!has_hook && t - st.x_at > 8);
                if done {
                    st.x_at = 0;
                } else if gk != 0 {
                    cov(0);
                    self.set_aim(my_id, aim_code(st.x_aim));
                    return gk | keys_toward(cos(st.x_aim), sin(st.x_aim));
                }
            } else if gk != 0 && foe.is_some() && lv > 0 && mine != 0 && {
                let (fx, fy) = pos(foe.unwrap());
                mine != self.ci(room, fx, fy)
            } && !has_hook
                && grapple_ready(ab, GRAPPLE_METER * 0.6)
            {
                let (fx, fy) = pos(foe.unwrap());
                let theirs = self.ci(room, fx, fy);
                let a = self.cross_anchor(room, room.players[me].body.as_ref().map_or(0, |b| b.floor), qx, qy, cfg.unwrap().rope, mine, theirs);
                match a {
                    None => {
                        cov(2);
                        let k = (floor(qx) as i64, floor(qy) as i64);
                        if !st.bad.contains(&k) {
                            st.bad.push(k);
                        }
                    }
                    Some(a) => {
                        cov(1);
                        st.x_at = t;
                        st.x_aim = a;
                        st.x_from = mine as i64;
                        self.set_aim(my_id, aim_code(a));
                        return gk | keys_toward(cos(a), sin(a));
                    }
                }
            }
        }

        // ---- movement ----
        let walk = if st.path.is_some() && t < st.d_until && here.d >= 0.8 { self.walk_keys(room, st.path.as_ref().unwrap(), (qx, qy), (vx0, vy0)) } else { None };
        if walk.is_none() && st.path.is_some() {
            st.path = None;
            st.d_until = 0;
        }
        if let Some(wk) = walk {
            cov(6);
            keys = wk;
            st.keys = keys;
        } else if t >= st.until {
            let p = &room.phys;
            let heavy = ab.map_or(false, |a| a.hv);
            let accel = p.accel * if heavy { HEAVY_ACCEL } else { 1.0 };
            let (top, damp) = (p.max_speed, p.damping);
            let fq = foe.map(pos);
            let cross = match fq {
                Some((fx, fy)) => self.ci(room, qx, qy) != self.ci(room, fx, fy),
                None => false,
            };
            let (mut gx, mut gy, mut want) = (qx, qy, 0.0);
            if hypot(qx - st.px, qy - st.py) > 1.2 {
                st.px = qx;
                st.py = qy;
                st.p_at = t;
            } else if (t - st.p_at) as f64 > 1.5 * TICK_RATE as f64 && t >= st.d_until {
                let path = self.wander(room, rng, qx, qy, fq);
                if let Some(path) = path {
                    cov(7);
                    st.path = Some(path);
                    st.d_until = t + round(2.5 * TICK_RATE as f64) as i64;
                    st.charge = 0;
                }
                st.p_at = t;
            }
            let launch = if cross && cfg.map_or(false, |c| c.grapple != 0) {
                let (fx, fy) = fq.unwrap();
                let (mine, theirs) = (self.ci(room, qx, qy), self.ci(room, fx, fy));
                self.launch_spot(room, qx, qy, mine, theirs, cfg.unwrap().rope, &st.bad)
            } else {
                None
            };
            if cross && launch.is_none() && t - st.p_at > TICK_RATE && st.leap.is_none() {
                let (fx, fy) = fq.unwrap();
                let (mine, theirs) = (self.ci(room, qx, qy), self.ci(room, fx, fy));
                if let Some(g) = self.gap_to(room, qx, qy, mine, theirs) {
                    cov(3);
                    st.leap = Some(Leap { rx: g.0, ry: g.1, bx: g.2, by: g.3, to: theirs as i64, go: 0, until: t + 5 * TICK_RATE });
                    st.p_at = t;
                    return keys_toward(g.0 - qx, g.1 - qy);
                }
            }
            if let Some((lx, ly)) = launch {
                cov(8);
                gx = lx;
                gy = ly;
                want = 1.3;
            } else if here.d < 1.6 && !cross {
                cov(9);
                gx = qx - here.ux * 4.0;
                gy = qy - here.uy * 4.0;
                want = 1.4;
            } else if let (Some((fx, fy)), true) = (fq, big_l.hunt) {
                let fe = self.edge(room, fx, fy);
                let fdd = if fd == 0.0 || fd.is_nan() { 1.0 } else { fd };
                let (dx, dy) = ((fx - qx) / fdd, (fy - qy) / fdd);
                let lined = dx * fe.ux + dy * fe.uy;
                let hid = self.walled(room, qx, qy, fx, fy);
                if st.charge != 0 && (t > st.charge || fd > 10.0 || hid) {
                    st.charge = 0;
                }
                if st.charge == 0 && !hid && fd > 3.4 && fd < 10.0 && lined > 0.35 && fe.d < here.d + 1.5 {
                    cov(10);
                    st.charge = t + 70;
                }
                if st.charge != 0 {
                    gx = fx + (dx + fe.ux) * 1.5;
                    gy = fy + (dy + fe.uy) * 1.5;
                    want = 1.6;
                } else if fd < 3.4 {
                    cov(11);
                    gx = qx - dx * 3.0 - fe.ux * 1.5;
                    gy = qy - dy * 3.0 - fe.uy * 1.5;
                    want = 1.2;
                } else {
                    cov(12);
                    gx = fx - fe.ux * 4.0;
                    gy = fy - fe.uy * 4.0;
                    want = 1.0;
                }
            } else {
                cov(13);
                let mut best = here.d;
                for _ in 0..12 {
                    let a = rng.random() * std::f64::consts::PI * 2.0;
                    let r = 2.0 + rng.random() * 5.0;
                    let e = self.edge(room, qx + cos(a) * r, qy + sin(a) * r);
                    if e.d > best {
                        best = e.d;
                        gx = qx + cos(a) * r;
                        gy = qy + sin(a) * r;
                    }
                }
                want = 0.6;
            }
            let (mut best_k, mut best_s) = (keys, f64::NEG_INFINITY);
            let dt = 1.0 / 20.0;
            let meet = if st.charge != 0 { fq } else { None };
            let m = &room.map;
            let solid = |x: f64, y: f64, vx: f64, vy: f64| {
                let l0 = hypot(vx, vy);
                let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
                grid_at(m, x + (vx / l) * 0.45, y + (vy / l) * 0.45).map_or(false, is_solid_char)
            };
            let runs: Vec<(i64, f64, f64, f64)> = DIRS.iter().map(|&(k, x, y)| (k, x, y, f64::INFINITY)).chain(DIRS.iter().filter(|d| d.0 != 0).map(|&(k, x, y)| (k, x, y, TAP))).collect();
            for (k, dx, dy, press) in runs {
                let (mut x, mut y, mut vx, mut vy) = (qx, qy, vx0, vy0);
                let mut min_d = max(0.0, here.d);
                let (mut fell, mut blocked, mut void_n, mut crossed) = (-1.0, false, 0i64, false);
                let mut s = dt;
                while s <= big_l.horizon + 1e-6 {
                    let on = if s <= press + 1e-6 { 1.0 } else { 0.0 };
                    vx += dx * on * accel * dt;
                    vy += dy * on * accel * dt;
                    vx /= 1.0 + dt * damp;
                    vy /= 1.0 + dt * damp;
                    let sp = hypot(vx, vy);
                    if sp > top && on != 0.0 && (dx != 0.0 || dy != 0.0) {
                        vx *= top / sp;
                        vy *= top / sp;
                    }
                    x += vx * dt;
                    y += vy * dt;
                    if let Some((mx, my)) = meet {
                        if hypot(mx - x, my - y) < 1.0 {
                            cov(23);
                            break;
                        }
                    }
                    if solid(x, y, vx, vy) {
                        x -= vx * dt;
                        y -= vy * dt;
                        blocked = true;
                        cov(22);
                        break;
                    }
                    let e = self.edge(room, x, y);
                    if e.d < 0.0 {
                        crossed = true;
                        void_n += 1;
                        if void_n as f64 * dt * TICK_RATE as f64 >= FALL - 6.0 {
                            fell = s;
                            cov(21);
                            break;
                        }
                        s += dt;
                        continue;
                    }
                    void_n = 0;
                    min_d = min(min_d, e.d);
                    s += dt;
                }
                if fell < 0.0 && void_n != 0 {
                    fell = big_l.horizon;
                }
                let mut score = if fell >= 0.0 {
                    -100.0 + fell * 30.0
                } else {
                    (if min_d < 2.2 { (min_d - 2.2) * 6.0 } else { 0.0 }) - (if min_d < 0.8 { 10.0 } else { 0.0 }) - (if crossed { if cross { 2.0 } else { 20.0 } } else { 0.0 })
                };
                score -= hypot(gx - x, gy - y) * want + if blocked { 1.5 } else { 0.0 };
                if k == st.keys {
                    score += 0.6;
                }
                if let Some(sk) = sk.filter(|s| s.noise != 0.0) {
                    cov(24);
                    score += (rng.random() - 0.5) * sk.noise * 12.0;
                }
                if score > best_s {
                    best_s = score;
                    best_k = k;
                }
            }
            keys = best_k;
            st.keys = keys;
            st.until = t + big_l.every;
        }
        let mut out = keys;
        let Some(cfg) = cfg else { return out };

        // ---- Grapple: out over the void or about to go, a rope toward the floor ----
        let gk = cfg.grapple as i64;
        if gk != 0 {
            let outward = vx0 * here.ux + vy0 * here.uy;
            let over = self.ar().void_at(qx, qy, creep_level(self.creep, t, creep_every_of(&room.map.def)) as u32);
            let danger = (over && here.d < 0.0) || (here.d < 0.9 && here.d >= 0.0 && outward > 2.2);
            if has_hook {
                if (here.d >= 1.8 && t - st.rope > 20) || t - st.rope > 90 {
                    st.rope = 0;
                } else {
                    cov(14);
                    out |= gk;
                }
            } else if danger && lv > 0 && grapple_ready(ab, 0.0) {
                if let Some(aim) = self.anchor(room, room.players[me].body.as_ref().map_or(0, |b| b.floor), qx, qy, cfg.rope) {
                    cov(15);
                    self.set_aim(my_id, aim_code(aim));
                    out |= gk;
                    st.rope = t;
                }
            }
        }

        // ---- Heavy: on for a hit ----
        let hk = cfg.heavy as i64;
        if let (true, Some(f), Some(ab)) = (hk != 0, foe, ab) {
            let (fx, fy) = pos(f);
            let (fvx, fvy) = self.vel_of(room.players[f].id);
            let (ux, uy) = ((fx - qx) / fd, (fy - qy) / fd);
            let closing = (vx0 - fvx) * ux + (vy0 - fvy) * uy;
            let theirs = -(fvx * ux + fvy * uy);
            let left = if cfg.meter != 0.0 { min(ab.fuel, cfg.meter) } else { 999.0 };
            if fd < 2.3 && (closing > 1.2 || theirs > 2.2) && left > 4.0 {
                cov(16);
                out |= hk;
            } else if left > 20.0
                && self.arrows.iter().any(|a| {
                    a.id != my_id as f64 && a.hit.is_none() && a.end > t as f64 && a.at < (t - 1) as f64 && {
                        let (px, py, pvx, pvy) = arrow_at(a, t as f64);
                        let (dx, dy) = (qx - px, qy - py);
                        let d = hypot(dx, dy);
                        let den0 = d * hypot(pvx, pvy);
                        let den = if den0 == 0.0 || den0.is_nan() { 1.0 } else { den0 };
                        d < 5.0 && (dx * pvx + dy * pvy) / den > 0.9
                    }
                })
            {
                cov(17);
                out |= hk;
            }
        }

        // ---- Arrows: at a foe near an edge, in sight ----
        let ak = cfg.arrows as i64;
        if ak != 0 && big_l.arrows {
            if st.draw != 0 {
                let tgt = room.players.iter().position(|p| p.id as i64 == st.draw);
                match tgt.filter(|&i| room.players[i].alive && room.players[i].body.is_some()) {
                    None => st.draw = 0,
                    Some(_) if t < st.draw_to => {
                        cov(18);
                        out |= ak
                    }
                    Some(ti) => {
                        cov(19);
                        let k = min(1.0, ab.map_or(0.0, |a| a.chg) / ARROW_CHARGE);
                        let sp = ARROW_SPEED_MIN + (ARROW_SPEED_MAX - ARROW_SPEED_MIN) * k;
                        let (ox, oy) = pos(ti);
                        let (ovx, ovy) = self.vel_of(room.players[ti].id);
                        let mut tt = hypot(ox - qx, oy - qy) / sp;
                        let (ax, ay) = (ox + ovx * tt - qx, oy + ovy * tt - qy);
                        tt = hypot(ax, ay) / sp;
                        let aim = atan2(oy + ovy * tt - qy, ox + ovx * tt - qx) + (rng.random() * 2.0 - 1.0) * big_l.spread;
                        self.set_aim(my_id, aim_code(aim));
                        st.draw = 0;
                        st.rest = t + 50 + floor(rng.random() * 70.0) as i64;
                    }
                }
            } else if t >= st.rest && ab.map_or(0.0, |a| a.cd) == 0.0 && !has_hook && here.d > 1.2 {
                let (mut pick, mut pd): (Option<usize>, f64) = (None, f64::INFINITY);
                for &o in foes {
                    let (ox, oy) = pos(o);
                    let dd = hypot(ox - qx, oy - qy);
                    let oe = self.edge(room, ox, oy);
                    let den = if dd == 0.0 || dd.is_nan() { 1.0 } else { dd };
                    let lined = ((ox - qx) * oe.ux + (oy - qy) * oe.uy) / den;
                    if dd > 20.0 || dd < 2.5 || (oe.d > 4.0 && (oe.d > 9.0 || lined < 0.4)) {
                        continue;
                    }
                    if self.hook_cast(room.players[me].body.as_ref().map_or(0, |b| b.floor), qx, qy, ox, oy).is_some() {
                        continue;
                    }
                    if dd < pd {
                        pd = dd;
                        pick = Some(o);
                    }
                }
                if let Some(pk) = pick {
                    cov(20);
                    st.draw = room.players[pk].id as i64;
                    st.draw_to = t + min(ARROW_CHARGE, 12.0 + floor(pd * 1.6)) as i64;
                    out |= ak;
                }
            }
        }
        out
    }

    /// knockKit.ts walled: a post (any wall, corner pieces too) in the way of a ball rolling straight there
    fn walled(&self, room: &Room, x: f64, y: f64, tx: f64, ty: f64) -> bool {
        let m = &room.map;
        let l = hypot(tx - x, ty - y);
        if l < 0.3 {
            return false;
        }
        let (ux, uy) = ((tx - x) / l, (ty - y) / l);
        let at = |px: f64, py: f64| grid_at(m, px, py).map_or(false, |c| is_solid_char(c) || is_diag_char(c));
        let mut s = 0.25;
        while s < l {
            let (px, py) = (x + ux * s, y + uy * s);
            if at(px, py) || at(px - uy * 0.4, py + ux * 0.4) || at(px + uy * 0.4, py - ux * 0.4) {
                return true;
            }
            s += 0.25;
        }
        false
    }

    /// knockKit.ts wander: out of a standoff, a walk over open floor to a spot three to eight steps off
    fn wander(&mut self, room: &Room, rng: &mut Rng, x: f64, y: f64, foe: Option<(f64, f64)>) -> Option<Vec<(f64, f64)>> {
        let (w, h) = (room.map.w as i64, room.map.h as i64);
        self.field_now(room);
        let f = self.field.as_ref().unwrap();
        let m = &room.map;
        let open = |xx: i64, yy: i64| xx >= 0 && yy >= 0 && xx < w && yy < h && !grid_at(m, xx as f64, yy as f64).map_or(false, |c| is_solid_char(c) || is_diag_char(c)) && f.d[(yy * w + xx) as usize] as f64 >= 1.2;
        let s0 = floor(y) as i64 * w + floor(x) as i64;
        if s0 < 0 || s0 >= w * h {
            return None;
        }
        let n = (w * h) as usize;
        let (mut cost, mut from) = (vec![f32::INFINITY; n], vec![-1i64; n]);
        cost[s0 as usize] = 0.0;
        let mut q: Vec<i64> = vec![s0];
        let mut i = 0;
        while i < q.len() {
            let k = q[i];
            i += 1;
            let (xx, yy) = (k % w, k / w);
            if cost[k as usize] as f64 > 8.0 {
                continue;
            }
            for dy in -1..=1i64 {
                for dx in -1..=1i64 {
                    if (dx == 0 && dy == 0) || !open(xx + dx, yy + dy) {
                        continue;
                    }
                    if dx != 0 && dy != 0 && (!open(xx + dx, yy) || !open(xx, yy + dy)) {
                        continue;
                    }
                    let nk = (yy + dy) * w + xx + dx;
                    let c = cost[k as usize] as f64 + if dx != 0 && dy != 0 { std::f64::consts::SQRT_2 } else { 1.0 };
                    if c + 1e-6 < cost[nk as usize] as f64 {
                        cost[nk as usize] = c as f32;
                        from[nk as usize] = k;
                        q.push(nk);
                    }
                }
            }
        }
        let (mut end, mut bs) = (-1i64, f64::NEG_INFINITY);
        for &k in &q {
            let ck = cost[k as usize] as f64;
            if ck < 3.0 || ck > 8.0 {
                continue;
            }
            let (px, py) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
            let sc = min(3.0, f.d[k as usize] as f64) + foe.map_or(0.0, |(fx, fy)| min(4.0, hypot(px - fx, py - fy)) * 0.5) + rng.random() * 1.5;
            if sc > bs {
                bs = sc;
                end = k;
            }
        }
        if end < 0 {
            return None;
        }
        let mut path: Vec<(f64, f64)> = vec![];
        let mut k = end;
        while k != s0 && k >= 0 {
            path.insert(0, ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5));
            k = from[k as usize];
        }
        Some(path)
    }
    /// knockKit.ts walkKeys: the keys along a walk; None once there
    fn walk_keys(&self, room: &Room, path: &[(f64, f64)], q: (f64, f64), v: (f64, f64)) -> Option<i64> {
        let end = *path.last()?;
        let de = hypot(end.0 - q.0, end.1 - q.1);
        if de < 0.7 {
            return None;
        }
        let mut wp = path[0];
        for &w in path {
            if !self.walled(room, q.0, q.1, w.0, w.1) {
                wp = w;
            }
        }
        let (wx, wy) = (wp.0 - q.0, wp.1 - q.1);
        let wl0 = hypot(wx, wy);
        let wl = if wl0 == 0.0 || wl0.is_nan() { 1.0 } else { wl0 };
        let sp = min(3.0, 1.0 + de * 1.2);
        let (ex, ey) = ((wx / wl) * sp - v.0, (wy / wl) * sp - v.1);
        Some(if hypot(ex, ey) > 0.4 { keys_toward(ex, ey) } else { 0 })
    }
    /// knockKit.ts anchor: the angle to fire a rope at to get back onto the floor
    fn anchor(&mut self, room: &Room, l: u8, x: f64, y: f64, reach: f64) -> Option<f64> {
        let (mw, mh) = (room.map.w as i64, room.map.h as i64);
        let (mut best, mut bs) = (None, f64::NEG_INFINITY);
        let r = reach.ceil() as i64;
        let (fx, fy) = (floor(x) as i64, floor(y) as i64);
        for cy in fy - r..=fy + r {
            for cx in fx - r..=fx + r {
                if cx < 0 || cy < 0 || cx >= mw || cy >= mh || !grid_at(&room.map, cx as f64, cy as f64).map_or(false, is_solid_char) {
                    continue;
                }
                let (tx, ty) = (cx as f64 + 0.5, cy as f64 + 0.5);
                let d = hypot(tx - x, ty - y);
                if d > reach - 0.3 {
                    continue;
                }
                match self.hook_cast(l, x, y, tx, ty) {
                    Some((hx, hy)) if !(hypot(hx - tx, hy - ty) > 0.8) => {}
                    _ => continue,
                }
                let e = self.edge(room, tx, ty);
                let s = max(0.0, e.d) * 2.0 - d * 0.3;
                if s > bs {
                    bs = s;
                    best = Some(atan2(ty - y, tx - x));
                }
            }
        }
        best
    }
    /// knockKit.ts launchSpot: the nearest floor on our island from which a rope reaches a post on theirs
    fn launch_spot(&mut self, room: &Room, x: f64, y: f64, mine: i32, theirs: i32, reach: f64, bad: &[(i64, i64)]) -> Option<(f64, f64)> {
        if mine == 0 || theirs == 0 || mine == theirs {
            return None;
        }
        let key = (mine, theirs, reach.to_bits());
        if !self.launches.iter().any(|e| e.0 == key) {
            let w = room.map.w as usize;
            let comp = self.comps(room).clone();
            let ch = |k: usize| grid_at(&room.map, (k % w) as f64, (k / w) as f64).unwrap_or(' ');
            let posts: Vec<(f64, f64)> = (0..comp.len()).filter(|&k| comp[k] == theirs && is_solid_char(ch(k))).map(|k| ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5)).collect();
            let mut spots = vec![];
            for k in 0..comp.len() {
                if comp[k] != mine || is_solid_char(ch(k)) {
                    continue;
                }
                let (px, py) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                let mut any = false;
                for &(ax, ay) in &posts {
                    if hypot(ax - px, ay - py) >= reach - 1.2 {
                        continue;
                    }
                    if let Some((hx, hy)) = self.hook_cast(0, px, py, ax, ay) {
                        if hypot(hx - ax, hy - ay) <= 0.8 {
                            any = true;
                            break;
                        }
                    }
                }
                if any {
                    spots.push((px, py));
                }
            }
            self.launches.push((key, spots));
        }
        let spots = self.launches.iter().find(|e| e.0 == key).unwrap().1.clone();
        let (mut best, mut bd) = (None, f64::INFINITY);
        for p in spots {
            if bad.contains(&(floor(p.0) as i64, floor(p.1) as i64)) {
                continue;
            }
            let d = hypot(p.0 - x, p.1 - y) + if self.edge(room, p.0, p.1).d < 0.0 { 99.0 } else { 0.0 };
            if d < bd {
                bd = d;
                best = Some(p);
            }
        }
        best
    }
    /// knockKit.ts gapTo: the nearest narrow gap from our island to theirs: a run-up spot and the far side
    fn gap_to(&mut self, room: &Room, x: f64, y: f64, mine: i32, theirs: i32) -> Option<(f64, f64, f64, f64)> {
        if mine == 0 || theirs == 0 || mine == theirs {
            return None;
        }
        let w = room.map.w as i64;
        let comp = self.comps(room).clone();
        let at = |j: i64| if j < 0 || j as usize >= comp.len() { None } else { Some(comp[j as usize]) };
        let floor_k = |k: i64| !grid_at(&room.map, (k % w) as f64, floor(k as f64 / w as f64)).map_or(false, is_solid_char);
        let (mut best, mut bd) = (None, f64::INFINITY);
        for k in 0..comp.len() as i64 {
            if comp[k as usize] != mine || !floor_k(k) {
                continue;
            }
            let (ax, ay) = ((k % w) as f64 + 0.5, floor(k as f64 / w as f64) + 0.5);
            for (dx, dy) in [(3.0, 0.0), (-3.0, 0.0), (0.0, 3.0), (0.0, -3.0)] {
                let j = floor(ay + dy) as i64 * w + floor(ax + dx) as i64;
                if at(j) != Some(theirs) || !floor_k(j) {
                    continue;
                }
                let (ux, uy) = (sign(dx), sign(dy));
                let (rx, ry) = (ax - ux * 4.0, ay - uy * 4.0);
                let ri = floor(ry) as i64 * w + floor(rx) as i64;
                if at(ri) != Some(mine) || !floor_k(ri) {
                    continue;
                }
                if self.walled(room, x, y, rx, ry) || self.walled(room, rx, ry, ax + dx + ux, ay + dy + uy) {
                    continue;
                }
                if self.void_run(ax, ay, ax + dx + ux, ay + dy + uy) > LEAP_MAX {
                    continue;
                }
                let d = hypot(rx - x, ry - y);
                if d < bd {
                    bd = d;
                    best = Some((rx, ry, ax + dx + ux, ay + dy + uy));
                }
            }
        }
        best
    }
    /// knockKit.ts voidRun: how much of the straight line is over the void (tiles)
    fn void_run(&self, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
        let l = hypot(bx - ax, by - ay);
        let n = (l / 0.1).ceil();
        let mut v = 0.0;
        let mut i = 0.0;
        while i < n {
            if self.ar().void_at(ax + ((bx - ax) * (i + 0.5)) / n, ay + ((by - ay) * (i + 0.5)) / n, 0) {
                v += 1.0;
            }
            i += 1.0;
        }
        (v / n) * hypot(bx - ax, by - ay)
    }
    /// knockKit.ts crossAnchor: a post on another island (the foe's first) in reach and in clear sight
    fn cross_anchor(&mut self, room: &Room, l: u8, x: f64, y: f64, reach: f64, mine: i32, theirs: i32) -> Option<f64> {
        let (mw, mh) = (room.map.w as i64, room.map.h as i64);
        let comp = self.comps(room).clone();
        let (mut best, mut bs) = (None, f64::NEG_INFINITY);
        let r = reach.ceil() as i64;
        let (fx, fy) = (floor(x) as i64, floor(y) as i64);
        for cy in fy - r..=fy + r {
            for cx in fx - r..=fx + r {
                if cx < 0 || cy < 0 || cx >= mw || cy >= mh || !grid_at(&room.map, cx as f64, cy as f64).map_or(false, is_solid_char) {
                    continue;
                }
                let c = comp[(cy * mw + cx) as usize];
                if c == 0 || c == mine {
                    continue;
                }
                let (tx, ty) = (cx as f64 + 0.5, cy as f64 + 0.5);
                let d = hypot(tx - x, ty - y);
                if d > reach - 0.5 {
                    continue;
                }
                match self.hook_cast(l, x, y, tx, ty) {
                    Some((hx, hy)) if !(hypot(hx - tx, hy - ty) > 0.8) => {}
                    _ => continue,
                }
                let s = (if c == theirs { 5.0 } else { 0.0 }) - d * 0.4;
                if s > bs {
                    bs = s;
                    best = Some(atan2(ty - y, tx - x));
                }
            }
        }
        best
    }
}

/// Knockout.spawnFor (not Sumo, not teams): any spawn, the one furthest from the balls on the field (one draw a spot)
fn spawn_for(room: &Room, i: usize, rng: &mut Rng) -> Option<(f64, f64)> {
    if is_sumo(&room.map.def) {
        return mark_for(room, i);
    }
    if teams_of(room) {
        return None;
    }
    let m = &room.map;
    let spots: Vec<usize> = (1..=4u8).flat_map(|t| m.spawns_of(t).map(|s| s.to_vec()).unwrap_or_default()).collect();
    if spots.is_empty() {
        return None;
    }
    let others: Vec<(f64, f64)> = playing(room).filter(|&o| o != i && room.players[o].alive && room.players[o].body.is_some()).map(|o| (room.players[o].body.as_ref().unwrap().x, room.players[o].body.as_ref().unwrap().y)).collect();
    let (mut best, mut bs) = (spots[0], f64::NEG_INFINITY);
    for &s in &spots {
        let f = &m.features[s];
        let near = if others.is_empty() { 99.0 } else { others.iter().map(|o| hypot(o.0 - f.cx, o.1 - f.cy)).fold(f64::INFINITY, min) };
        let score = min(near, 30.0) + rng.random() * 0.5;
        if near < BALL_RADIUS * 2.0 + 0.1 {
            continue;
        }
        if score > bs {
            bs = score;
            best = s;
        }
    }
    Some((m.features[best].cx, m.features[best].cy))
}
/// Knockout.markFor (Sumo): each ball on its own starting mark
fn mark_for(room: &Room, i: usize) -> Option<(f64, f64)> {
    let m = &room.map;
    let all: Vec<usize> = (1..=4u8).flat_map(|t| m.spawns_of(t).map(|s| s.to_vec()).unwrap_or_default()).collect();
    let n = if all.is_empty() { 1.0 } else { all.len() as f64 };
    let mx = all.iter().fold(0.0, |a, &s| a + m.features[s].cx) / n;
    let my = all.iter().fold(0.0, |a, &s| a + m.features[s].cy) / n;
    let near = |l: Option<&[usize]>| {
        let mut v: Vec<usize> = l.map(|s| s.to_vec()).unwrap_or_default();
        v.sort_by(|&u, &w| {
            let d = hypot(m.features[u].cx - mx, m.features[u].cy - my) - hypot(m.features[w].cx - mx, m.features[w].cy - my);
            d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal)
        });
        v
    };
    let (r, b) = (near(m.spawns_of(1)), near(m.spawns_of(2)));
    let mut list = vec![];
    for k in 0..r.len().max(b.len()) {
        if let Some(&s) = r.get(k) {
            list.push(s);
        }
        if let Some(&s) = b.get(k) {
            list.push(s);
        }
    }
    if list.is_empty() {
        return None;
    }
    let mut order: Vec<usize> = playing(room).collect();
    order.sort_by(|&x, &y| {
        let (a, b) = (&room.players[x], &room.players[y]);
        (a.team as i64 - b.team as i64).cmp(&0).then((a.id as i64 - b.id as i64).cmp(&0))
    });
    let by_team: Vec<Vec<usize>> = (1..=4u8).map(|t| order.iter().copied().filter(|&x| room.players[x].team == t).collect()).collect();
    let mut seq = vec![];
    let most = by_team.iter().map(|l| l.len()).max().unwrap_or(0);
    for k in 0..most {
        for l in &by_team {
            if let Some(&x) = l.get(k) {
                seq.push(x);
            }
        }
    }
    let at = seq.iter().position(|&x| x == i).unwrap_or(0);
    let s = &m.features[list[at % list.len()]];
    Some((s.cx, s.cy))
}
/// Knockout.spawnAt: where pickSpawn puts this ball (None: the room's own pick); Sumo's marks and spawnFor's draws
pub fn spawn_at(room: &Room, i: usize, rng: &mut Rng) -> Option<(f64, f64)> {
    if !is_knock(&room.map.def) || (teams_of(room) && !is_sumo(&room.map.def)) {
        return None;
    }
    spawn_for(room, i, rng)
}

/// the JSON blocks after a state's base (botBrainWire.ts decodeState): the mode's (2), the items' (5), the crates' (9);
/// `rest`: a block kind this reader doesn't know came first (an egg, a disc, a rally ball, the gravity block)
#[derive(Default, Debug)]
pub struct Blocks {
    pub mode: Option<String>,
    pub items: Option<String>,
    pub props: Option<String>,
    pub rest: Option<u8>,
}
pub fn blocks_of(b: &[u8]) -> Blocks {
    let out = Blocks::default();
    let u16_ = |o: usize| -> Option<usize> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize) };
    let u32_ = |o: usize| -> Option<usize> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as usize) };
    let Some(&n) = b.get(14) else { return out };
    let mut o = 15usize;
    for _ in 0..n {
        let Some(mask) = u32_(o + 32) else { return out };
        o += 42 + 2 * (mask as u32).count_ones() as usize;
    }
    let Some(nf) = u16_(o) else { return out };
    o += 2 + nf * 7;
    tail_blocks(b.get(o..).unwrap_or(&[]))
}
/// a whole state message's blocks after the base (as world.rs Room.blocks keeps them; a flag lock first is read past)
pub fn tail_of(b: &[u8]) -> &[u8] {
    let u16_ = |o: usize| -> Option<usize> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize) };
    let u32_ = |o: usize| -> Option<usize> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as usize) };
    let Some(&n) = b.get(14) else { return &[] };
    let mut o = 15usize;
    for _ in 0..n {
        let Some(mask) = u32_(o + 32) else { return &[] };
        o += 42 + 2 * (mask as u32).count_ones() as usize;
    }
    let Some(nf) = u16_(o) else { return &[] };
    o += 2 + nf * 7;
    b.get(o..).unwrap_or(&[])
}
/// the same from the blocks after the base (world.rs Room.blocks: the state's raw tail)
pub fn tail_blocks(b: &[u8]) -> Blocks {
    let mut out = Blocks::default();
    let u32_ = |o: usize| -> Option<usize> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as usize) };
    let mut o = 0usize;
    let mut lock = false;
    while o < b.len() {
        let k = b[o];
        if k == 6 && !lock && o + 3 <= b.len() {
            lock = true;
            o += 3;
            continue;
        }
        if matches!(k, 2 | 5 | 9) {
            let Some(l) = u32_(o + 1) else { return out };
            let Some(s) = b.get(o + 5..o + 5 + l) else { return out };
            let s = String::from_utf8_lossy(s).to_string();
            let slot = match k {
                2 => &mut out.mode,
                5 => &mut out.items,
                _ => &mut out.props,
            };
            if slot.is_some() {
                out.rest = Some(k);
                return out;
            }
            *slot = Some(s);
            o += 5 + l;
            continue;
        }
        out.rest = Some(k);
        return out;
    }
    out
}

/// botBrainWire.ts encodeKeys with the mode's output: the aims (modeBrain.ts {"aim":[[id, code], ...]}) after an empty
/// passes count
pub fn encode_with_aims(tick: u32, keys: &[(u8, u32)], aims: &[(u8, u32)]) -> Vec<u8> {
    let mut out = super::world::encode_keys(tick, keys);
    if !aims.is_empty() {
        let rows: Vec<String> = aims.iter().map(|(id, a)| format!("[{id},{a}]")).collect();
        let json = format!("{{\"aim\":[{}]}}", rows.join(","));
        out.push(0);
        out.push(3);
        out.extend_from_slice(&(json.len() as u32).to_le_bytes());
        out.extend_from_slice(json.as_bytes());
    }
    out
}
