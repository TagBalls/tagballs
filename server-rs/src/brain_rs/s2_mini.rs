//! The mini-games in the Rust brain (scope 2, M1's shared plumbing for every mini-game file): minis/base.ts's Mini as
//! the brain's copy of the room keeps it, the copy's side of the mode (modeBrain.ts modeFromState into Mini.brainIn, the
//! countdown's end into Mini.start, the held rule, Room.addPlayer's mode.joined), and base.ts's bot helpers (openTiles,
//! fleeFrom, claimSpot, laneSpots, openNear, ahead). Each game's own fields and bot code live in its group's file
//! (s2_mini_a.rs is minis/groupA.ts, ...) as a `Game`; `make_game` finds the game by its id. Only the games a group
//! file lists in PROVEN (proven end to end against the TypeScript twin) reach plays2.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::consts::TICK_RATE;
use super::jsnum::{hypot, max, min, round};
use super::rng::Rng;
use super::view::{FeatType, ParsedMap};
use super::w3shared::{is_solid_char, tile, truthy};
use super::world::{Phase, Room};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}
pub fn pt(x: f64, y: f64) -> Pt {
    Pt { x, y }
}

/// base.ts fleeFrom's kept spot ({...best, until}) with its identity (a returned `cur` is the same object)
#[derive(Clone, Copy, Debug)]
pub struct Flee {
    pub x: f64,
    pub y: f64,
    pub until: f64,
    pub uid: u64,
}

/// minis/base.ts Mini: the fields every game shares, as the brain's copy has them
#[derive(Default)]
pub struct Core {
    /// the game's id (MiniDef.id), its round's length (MiniDef.secs) and whether it is a team game (MiniDef.teams)
    pub id: String,
    pub secs: f64,
    pub teams: bool,
    /// points by player id (a Map: insertion order)
    pub pts: Vec<(u8, f64)>,
    /// out this round, in order
    pub outs: Vec<u8>,
    pub hud: String,
    /// MiniState.mine (Null: undefined)
    pub mine: Value,
    /// MiniState.data (Null: undefined)
    pub data: Value,
    pub on: bool,
    pub prepared: bool,
    /// brainPhase ('' at first: None)
    pub brain_phase: Option<Phase>,
    /// fleeFrom's spots by player id (a Map)
    pub flee: Vec<(u8, Flee)>,
    /// openTiles' cache
    pub open: Option<Vec<Pt>>,
    /// claimSpot's store: by key, player id -> spot index (Maps)
    pub claims: Vec<(String, Vec<(u8, usize)>)>,
    /// BrainWorld.modeJson: the last mode block (put back into the mode on every state)
    pub json: Option<String>,
    /// the block's end hold ("h"): endHoldOf(room).endHold
    pub end_hold: Option<i64>,
    /// this state's held rule
    pub held: bool,
}

/// a game's own part (its class's overrides of Mini)
pub trait Game {
    /// an elimination game: a pop puts you out for the round
    fn elimination(&self) -> bool {
        false
    }
    /// modes/types.ts brainStart (a game whose begin() draws at random says false)
    fn brain_start(&self) -> bool {
        true
    }
    /// room.mode.botHops: the game's bots press Jump themselves (hopKeys, boostKeys leave their keys)
    fn bot_hops(&self) -> bool {
        false
    }
    /// brainPlaysOn: its bots play on past the clock
    fn plays_on(&self, _c: &Core, _room: &Room) -> bool {
        false
    }
    /// setup(): the game's own fresh state (once, prepare)
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {}
    /// begin(): the game's own start (Mini.start)
    fn begin(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {}
    /// brainRound(): a new round in the brain (the bots' memories the game keeps go)
    fn brain_round(&mut self, _c: &mut Core) {}
    /// fromData(m?.data): called on every block, with Null for undefined
    fn from_data(&mut self, _c: &mut Core, _room: &Room, _d: &Value) {}
    /// extraIn(x): the block's "x" when it isn't null
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, _x: &Value) {}
    /// botKeys(me): None undefined (no botKeys, or it says nothing)
    fn bot_keys(&mut self, _c: &mut Core, _cx: &mut Ctx, _bot: &Bot, _me: usize) -> Option<i64> {
        None
    }
    /// botTarget(me): None undefined, Some(None) null (hold still), Some(Some(t)) the target
    fn bot_target(&mut self, _c: &mut Core, _cx: &mut Ctx, _bot: &Bot, _me: usize) -> Option<Option<Target>> {
        None
    }
    /// spawnAt(p): Some(spot) where the game puts this ball, None for the room's own pick
    fn spawn_at(&self, _c: &Core, _room: &Room, _i: usize, _rng: &mut Rng) -> Option<(f64, f64)> {
        None
    }
    /// botKick.ts kickKeys for a game with a ball to kick (Hockey: kickBody); None: the keys as they are
    fn kick_keys(&self, _cx: &mut Ctx, _me: usize, _keys: i64) -> Option<i64> {
        None
    }
    /// contraptions.ts ctTouching for this ball as the props block left it (a game with props in its extra), else None
    fn touching(&self, _id: u8) -> Option<(f64, f64, bool)> {
        None
    }
    /// joined(p) after the base's: true when the copy pops the new ball (a leave)
    fn joined(&self, c: &Core, room: &Room, i: usize) -> bool {
        c.base_joined(self.elimination(), room, i)
    }
}

/// one room's mini-game as the brain's copy keeps it
pub struct Mini {
    pub c: Core,
    pub g: Box<dyn Game>,
}

/// the games' makers (minis/index.ts MINI_MAKERS), group by group
fn make_game(id: &str) -> Option<Box<dyn Game>> {
    super::s2_mini_a::make(id).or_else(|| super::s2_mini_b::make(id)).or_else(|| super::s2_mini_c::make(id)).or_else(|| super::s2_mini_d::make(id)).or_else(|| super::s2_mini_core::make(id))
}
/// the games proven end to end, group by group (only these reach plays2)
fn proven(id: &str) -> bool {
    super::s2_mini_a::PROVEN.contains(&id) || super::s2_mini_b::PROVEN.contains(&id) || super::s2_mini_c::PROVEN.contains(&id) || super::s2_mini_d::PROVEN.contains(&id) || super::s2_mini_core::PROVEN.contains(&id)
}
/// MiniDef's secs and teams (shared/minis/*.ts), for the games made here
fn def_of(id: &str) -> Option<(f64, bool)> {
    Some(match id {
        "keepaway" => (60.0, false),
        "koth" => (90.0, false),
        "spleef" => (60.0, false),
        "potato" => (60.0, false),
        "chairs" => (65.0, false),
        "redlight" => (60.0, false),
        "survival" => (100.0, false),
        "simon" => (110.0, false),
        "freeze" => (60.0, true),
        "jugg" => (100.0, false),
        "joust" => (90.0, false),
        "gungame" => (120.0, false),
        "paint" => (50.0, true),
        "gold" => (60.0, true),
        "herd" => (90.0, true),
        "memory" => (75.0, false),
        "hockey" => (90.0, true),
        "curling" => (90.0, true),
        "bowling" => (90.0, false),
        "cannons" => (120.0, true),
        _ => return None,
    })
}

/// the mini-game's id of a map (modeName: mapDef.mini of a mini-game; a goal map is Reach the goal)
pub fn mini_id(def: &Value) -> Option<&str> {
    if def["mode"].as_str() != Some("mini") {
        return None;
    }
    def["mini"].as_str().filter(|m| !m.is_empty())
}

/// the mini-games played on a map's crates and glass
const PROPS_GAMES: &[&str] = &["herd", "curling", "bowling", "cannons"];

/// whether the Rust brain plays this mini-game (s2.rs plays2): a game proven end to end, on a map scope 1's map code
/// takes (world.rs plays: one floor, top-down, none of what it refuses; the mode's own pieces are marks), with no host
/// rules beyond those the copy needs nothing for, and Regular, Elite or Expert bots (an Expert plays Elite in a
/// mini-game: a room's roster says elite then)
pub fn plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    let Some(id) = mini_id(def) else { return false };
    if !proven(id) || def_of(id).is_none() {
        return false;
    }
    // (Paint the floor's 3 and 4 teams set aside for the gates below: s2_rules.rs PAINT_OWN, tsoff-7b)
    let paint_s = if id == "paint" { super::s2_rules::own_gate_settings(def, settings, &super::s2_rules::PAINT_OWN) } else { None };
    let settings = paint_s.as_ref().unwrap_or(settings);
    let mut d2 = def.clone();
    d2["mode"] = Value::from("ctf");
    d2["mini"] = Value::Null;
    d2["goal"] = Value::Null;
    // (Jump: hopKeys (W3's hop.rs) runs on these maps; harness A on the games proves it with the rest)
    d2["jump"] = Value::Null;
    if id == "paint" {
        for r in d2["tiles"].as_array_mut().into_iter().flatten() {
            if let Some(t) = r.as_str() {
                *r = Value::from(t.replace(['Q', 'e'], "."));
            }
        }
    }
    // (the props games' crates and glass: s2_mini_props.rs props_only says what scope 1 reads of them)
    if PROPS_GAMES.contains(&id) && super::s2_mini_props::props_only(def) {
        d2["contraptions"] = Value::Null;
        // (on a top-down map of layers, its free objects each on its own floor: world.rs b1b3_widened; brain-port-c)
        if super::s2_mini_props::props_layers(def) {
            d2[super::s2_mini_props::PROPS_LAYERS_MARK] = Value::Bool(true);
        }
    }
    let d_flag = d2.clone();
    super::s2_modes::balls_aside(def, &mut d2, settings);
    haz_aside(id, def, &mut d2, settings);
    if id == "cannons" { let s = super::s2_abil::strip_ab(def, &mut d2, settings); return super::s2_mini_props::cannons_ok(&d2, s.as_ref().unwrap_or(settings), levels) || flag_read(id, def, d_flag, settings, levels); }
    // (abilities and item pads: played by s2b.rs for the games s2_abil.rs MODE_ABIL lists)
    (super::s2_abil::mode_gate(def, &mut d2, settings, levels) && levels.iter().all(|l| super::world::level_ok(l))) || flag_read(id, def, d_flag, settings, levels)
}

/// (brain-ports-d-08a) the games whose maps flag_read opens: Hockey, Bowling (s2_mini.rs plays) and Basketball (s2_m2.rs
/// plays, after hoops_map_ok); since brain-ports-d-10a every game s2_mini.rs plays but Cannon wars (its own gate, cannon
/// tiles), and since -10b every game of s2_m2.rs's
const FLAG_READ: &[&str] = &[
    "hockey", "bowling", "hoops",
    "keepaway", "koth", "potato", "redlight", "survival", "simon", "freeze", "jugg", "joust", "gungame", "paint", "gold", "memory", "herd", "chairs", "curling",
    "dodge", "wisp", "arrows", "deatharrows", "tilt", "volley", "ledgearrows",
    "cannons",
];
/// the FLAG_READ games played on a side-view map (gravBrain.ts GRAV_MINIS)
const FLAG_READ_GRAV: &[&str] = &["hoops", "volley", "ledgearrows"];

/// (brain-ports-d-08a) a FLAG_READ game's map (`d`, read as a flag map before its map balls and props are set aside) as a
/// flag game of its own takes it (world.rs plays_flag, its abilities and one floor's item pads set aside as mode_gate does):
/// on a map of layers too, with a layer's hazards, map balls (the copy's spares as the room's, the games' live() skips
/// them), props and contraptions past crates (a mini-game's room sends no props block, so the copy's stay where the map
/// starts them, ctGridCosts reads them there, as haz_aside's), item pads in Basketball (botItems.ts itemBotKeys after each
/// think, s2b.rs, for every game with pads). mhl-rink, mhl-alley, mhl-hoops, mhc-rink, mhc-alley, mhp-hoops, mhp-flat.
/// Since brain-ports-d-10a/-10b every game of FLAG_READ, and the map's own Boost, rotating orbs (the ground's and a
/// layer's), own game and smooth terrain too: the copy plays them as a flag game's (boost.rs, Room::rot_kind, rules_now);
/// r3f-<game> and r3l-<game> for each. Not a script or drawn walls (no recording), cannon or pit tiles, a top-down game on a
/// gravity map (the room seats no bots there)
pub fn flag_read(id: &str, def: &Value, mut d: Value, settings: &Value, levels: &[&str]) -> bool {
    if !FLAG_READ.contains(&id) {
        return false;
    }
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    if grav && !FLAG_READ_GRAV.contains(&id) {
        return false;
    }
    let s = super::s2_abil::strip_b2(def, &mut d, settings);
    super::world::plays_flag(&d, &s, levels)
}

/// the games whose maps take every object kind with their props and map balls set aside: Hockey,
/// Bowling (s2_mini.rs plays) and Basketball (s2_m2.rs plays)
pub const HAZ_GAMES: &[&str] = &["hockey", "bowling", "hoops"];

pub fn haz_aside(id: &str, def: &Value, d: &mut Value, _settings: &Value) {
    if !HAZ_GAMES.contains(&id) || def["layers"].as_array().is_some_and(|l| !l.is_empty()) {
        return;
    }
    if super::s2_mini_props::flag_props(d) && super::s2_mini_props::flag_ok(d) && crate::room::contraptions::read_contraptions(d).is_ok_and(|l| l.iter().all(|c| c.kind == "crate")) {
        *d = super::s2_mini_props::without_props(d);
    }
    if let Some(o) = d["objects"].as_array_mut() {
        o.retain(|o| o["kind"].as_str() != Some("ball"));
    }
}

impl Mini {
    /// the mode object of a new copy on this map (makeMode), or None when no mini-game file has it
    pub fn new(def: &Value) -> Option<Mini> {
        let id = mini_id(def)?;
        let (secs, teams) = def_of(id)?;
        let g = make_game(id)?;
        Some(Mini { c: Core { id: id.to_string(), secs, teams, ..Default::default() }, g })
    }

    /// Mini.prepare: setup() once
    fn prepare(&mut self, room: &Room, rng: &mut Rng) {
        if self.c.prepared {
            return;
        }
        self.c.prepared = true;
        self.g.setup(&mut self.c, room, rng);
    }

    /// base.ts brainIn(st, extra): the block's state and extra into the game
    pub fn brain_in(&mut self, room: &Room, st: &Value, extra: &Value, rng: &mut Rng) {
        let ph = room.phase;
        let bp = self.c.brain_phase;
        let fresh = matches!(ph, Phase::Countdown | Phase::Warmup) && bp != Some(ph) && bp != Some(Phase::Countdown) && bp != Some(Phase::Warmup);
        self.c.brain_phase = Some(ph);
        if fresh {
            self.c.flee.clear();
            self.g.brain_round(&mut self.c);
        }
        self.prepare(room, rng);
        let m = st.as_object();
        self.c.on = m.is_some_and(|m| ["hud", "mine", "pts", "out", "data"].iter().any(|k| m.contains_key(*k)) || room.phase != Phase::Warmup);
        // (Object.entries of a JS object: integer keys ascending)
        let mut pts: Vec<(u8, f64)> = m.and_then(|m| m.get("pts")).and_then(|v| v.as_object()).map_or(vec![], |o| o.iter().map(|(k, v)| (k.parse::<u8>().unwrap_or(0), v.as_f64().unwrap_or(f64::NAN))).collect());
        pts.sort_by_key(|e| e.0);
        self.c.pts = pts;
        self.c.outs = m.and_then(|m| m.get("out")).and_then(|v| v.as_array()).map_or(vec![], |a| a.iter().map(|x| x.as_u64().unwrap_or(0) as u8).collect());
        self.c.hud = m.and_then(|m| m.get("hud")).and_then(|v| v.as_str()).unwrap_or("").to_string();
        self.c.mine = m.and_then(|m| m.get("mine")).cloned().unwrap_or(Value::Null);
        self.c.data = m.and_then(|m| m.get("data")).cloned().unwrap_or(Value::Null);
        let d = self.c.data.clone();
        self.g.from_data(&mut self.c, room, &d);
        if !extra.is_null() {
            self.g.extra_in(&mut self.c, room, extra);
        }
    }

    /// Mini.start: the round on, the game's own length in Party mode, in a public game or a custom game left at the
    /// default time (the copy is private: Party or the default time), then begin()
    pub fn start(&mut self, room: &mut Room, rng: &mut Rng) {
        self.prepare(room, rng);
        self.c.on = true;
        let s = &room.settings;
        let tl = s["timeLimitMin"].as_f64().unwrap_or(6.0);
        if room.phase_ends > 0 && (truthy(&s["party"]) || tl == 6.0) {
            room.phase_ends = room.tick + (self.c.secs * TICK_RATE as f64) as i64;
        }
        self.g.begin(&mut self.c, room, rng);
    }

    /// once a state (BrainWorld.onMessage, after the balls are placed): the mode's block (modeFromState, kept as
    /// modeJson), the countdown's end as the room's bots see it (start, when brainStart), and the held rule from the
    /// state's own phase and phase end
    pub fn on_state(&mut self, room: &mut Room, block: Option<String>, phase: Phase, phase_ends: i64, rng: &mut Rng) {
        if block.is_some() {
            self.c.json = block;
        }
        if let Some(j) = self.c.json.clone() {
            let b: Value = serde_json::from_str(&j).unwrap_or(Value::Null);
            let st = if b["s"].is_null() { Value::Null } else { b["s"].clone() };
            self.brain_in(room, &st, &b["x"], rng);
            self.c.end_hold = b["h"].as_f64().map(|h| h as i64);
        }
        if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
            room.phase = Phase::Playing;
            if self.g.brain_start() {
                self.start(room, rng);
            }
        }
        self.c.held = (phase == Phase::Ended && self.c.end_hold.map_or(true, |h| room.tick >= h)) || (phase == Phase::Playing && phase_ends > 0 && room.tick >= phase_ends && !self.g.plays_on(&self.c, room));
    }
}

impl Core {
    /// inRound: not out this round
    pub fn in_round(&self, id: u8) -> bool {
        !self.outs.contains(&id)
    }
    /// playing(): every ball on a team, spares aside (indices into room.players, its order)
    pub fn playing(&self, room: &Room) -> Vec<usize> {
        room.players.iter().enumerate().filter(|(_, p)| p.team != 0 && !p.spare).map(|(i, _)| i).collect()
    }
    /// live(): playing, alive and with a body
    pub fn live(&self, room: &Room) -> Vec<usize> {
        room.players.iter().enumerate().filter(|(_, p)| p.team != 0 && !p.spare && p.alive && p.body.is_some()).map(|(i, _)| i).collect()
    }
    /// pts.get(id) ?? 0
    pub fn pts_of(&self, id: u8) -> f64 {
        self.pts.iter().find(|e| e.0 == id).map_or(0.0, |e| e.1)
    }
    /// counting(): the room's phase is playing or overtime
    pub fn counting(room: &Room) -> bool {
        matches!(room.phase, Phase::Playing | Phase::Overtime)
    }
    /// base.ts joined: someone in mid-round of an elimination game waits for the next one (out now, which the next
    /// state's block says again; popped, a leave, when alive: the caller does the pop)
    pub fn base_joined(&self, elimination: bool, room: &Room, i: usize) -> bool {
        elimination && self.on && Core::counting(room) && room.phase != Phase::Countdown && room.players[i].alive
    }

    /// openTiles(ok): open floor tiles (no wall within a tile, no spike), for running to; cached without `ok`
    pub fn open_tiles(&mut self, m: &ParsedMap, ok: Option<&dyn Fn(i64, i64) -> bool>) -> Vec<Pt> {
        if ok.is_none() {
            if let Some(o) = &self.open {
                return o.clone();
            }
        }
        let mut out = vec![];
        for y in 1..(m.h as i64 - 1) {
            for x in 1..(m.w as i64 - 1) {
                let mut good = true;
                'n: for dy in -1..=1 {
                    for dx in -1..=1 {
                        if is_solid_char(Some(tile(m, x + dx, y + dy).unwrap_or('#'))) {
                            good = false;
                            break 'n;
                        }
                    }
                }
                if good && !m.by_cell.get((y * m.w as i64 + x) as usize).is_some_and(|l| l.iter().any(|&i| m.features[i].kind == FeatType::Spike)) {
                    out.push(pt(x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        if let Some(ok) = ok {
            return out.into_iter().filter(|p| ok(p.x.floor() as i64, p.y.floor() as i64)).collect();
        }
        self.open = Some(out.clone());
        out
    }

    /// fleeFrom(me, chasers, spots): a spot to run to, far from these chasers and not past one of them; kept a moment
    /// unless one closes in (null: None)
    pub fn flee_from(&mut self, cx: &mut Ctx, me: usize, chasers: &[Pt], spots: &[Pt]) -> Option<Target> {
        let room = cx.room;
        let p = &room.players[me];
        let b = p.body.as_ref()?;
        if chasers.is_empty() || spots.is_empty() {
            return None;
        }
        let (px, py) = (b.x, b.y);
        let near = chasers.iter().fold(f64::INFINITY, |a, z| min(a, hypot(z.x - px, z.y - py)));
        let t = room.tick as f64;
        if let Some(cur) = self.flee.iter().find(|e| e.0 == p.id).map(|e| e.1) {
            if t < cur.until && hypot(cur.x - px, cur.y - py) > 1.2 && near > 4.0 {
                cov("flee: kept");
                return Some(Target { x: cur.x, y: cur.y, slow: false, direct: false, l: None, lined: false, uid: cur.uid });
            }
        }
        let mut best: Option<Pt> = None;
        let mut bs = f64::NEG_INFINITY;
        for _ in 0..40 {
            let s = spots[(cx.rng.random() * spots.len() as f64).floor() as usize];
            let safe = chasers.iter().fold(f64::INFINITY, |a, z| min(a, hypot(z.x - s.x, z.y - s.y)));
            let trip = hypot(s.x - px, s.y - py);
            let mut through = f64::INFINITY;
            for z in chasers {
                let tt = trip * trip;
                let k = max(0.0, min(1.0, ((z.x - px) * (s.x - px) + (z.y - py) * (s.y - py)) / if tt == 0.0 || tt.is_nan() { 1.0 } else { tt }));
                through = min(through, hypot(px + (s.x - px) * k - z.x, py + (s.y - py) * k - z.y));
            }
            let score = min(safe, 12.0) - trip * 0.15 + min(through, 4.0) * 1.2;
            if score > bs {
                bs = score;
                best = Some(s);
            }
        }
        let Some(best) = best else {
            cov("flee: none (every score NaN)");
            return None;
        };
        cov("flee: new spot");
        let until = t + round(TICK_RATE as f64 * (0.7 + cx.rng.random() * 0.6));
        let uid = cx.books.uid();
        let next = Flee { x: best.x, y: best.y, until, uid };
        match self.flee.iter_mut().find(|e| e.0 == p.id) {
            Some(e) => e.1 = next,
            None => self.flee.push((p.id, next)),
        }
        Some(Target { x: best.x, y: best.y, slow: false, direct: false, l: None, lined: false, uid })
    }

    /// claimSpot (base.ts): each of `group` gets one of `spots`; `me`'s spot (pulled off a wall), or None
    pub fn claim(&mut self, room: &Room, key: &str, me: usize, group: &[usize], spots: &[Pt], keep: f64) -> Option<Pt> {
        let mb = room.players[me].body.as_ref()?;
        if spots.is_empty() {
            return None;
        }
        let was: Vec<(u8, usize)> = self.claims.iter().find(|e| e.0 == key).map_or(vec![], |e| e.1.clone());
        let at = |i: usize| {
            let b = room.players[i].body.as_ref().unwrap();
            (b.x, b.y)
        };
        let d = |i: usize, j: usize| {
            let q = at(i);
            hypot(spots[j].x - q.0, spots[j].y - q.1)
        };
        let was_of = |id: u8| was.iter().find(|e| e.0 == id).map(|e| e.1);
        let mut taken: Vec<usize> = vec![];
        let mut got: Vec<(u8, usize)> = vec![];
        let live: Vec<usize> = group.iter().copied().filter(|&i| room.players[i].body.is_some()).collect();
        let held = |i: usize| match was_of(room.players[i].id) {
            Some(j) if j < spots.len() => d(i, j),
            _ => f64::INFINITY,
        };
        let mut order = live.clone();
        // (sort by held(a) - held(b) || a.id - b.id: Infinity - Infinity is NaN, which || takes as 0)
        super::team::js_sort(&mut order, |a, b| {
            let h = held(a) - held(b);
            if h != 0.0 && !h.is_nan() {
                h
            } else {
                room.players[a].id as f64 - room.players[b].id as f64
            }
        });
        for &i in &order {
            let Some(j) = was_of(room.players[i].id) else { continue };
            if j >= spots.len() || taken.contains(&j) {
                continue;
            }
            let mut best = f64::INFINITY;
            for k in 0..spots.len() {
                if !taken.contains(&k) && k != j {
                    best = min(best, d(i, k));
                }
            }
            if d(i, j) <= best + keep {
                taken.push(j);
                got.push((room.players[i].id, j));
            }
        }
        let mut pairs: Vec<(f64, u8, usize)> = vec![];
        for &i in &live {
            if got.iter().any(|g| g.0 == room.players[i].id) {
                continue;
            }
            for j in 0..spots.len() {
                if !taken.contains(&j) {
                    pairs.push((d(i, j), room.players[i].id, j));
                }
            }
        }
        super::team::js_sort(&mut pairs, |a, b| {
            let x = a.0 - b.0;
            if x != 0.0 && !x.is_nan() {
                return x;
            }
            let y = a.1 as f64 - b.1 as f64;
            if y != 0.0 {
                return y;
            }
            a.2 as f64 - b.2 as f64
        });
        for &(_, id, j) in &pairs {
            if !got.iter().any(|g| g.0 == id) && !taken.contains(&j) {
                got.push((id, j));
                taken.push(j);
            }
        }
        let me_id = room.players[me].id;
        let mine = got.iter().find(|g| g.0 == me_id).map(|g| g.1);
        match self.claims.iter_mut().find(|e| e.0 == key) {
            Some(e) => e.1 = got,
            None => self.claims.push((key.to_string(), got)),
        }
        let Some(i) = mine else {
            cov("claim: none left");
            return None;
        };
        cov("claim: a spot");
        Some(open_near(&room.map, spots[i], pt(mb.x, mb.y)))
    }

    /// ahead(p, secs): where a ball will be a moment from now (botSeen.ts placeAhead)
    pub fn ahead(cx: &mut Ctx, p: usize, secs: f64) -> Pt {
        let (x, y) = super::seen::place_ahead(cx, p, secs);
        pt(x, y)
    }
}

/// laneSpots options
pub struct LaneOpts {
    pub ahead: f64,
    pub gap: f64,
    pub stagger: f64,
    pub skip_center: bool,
}
/// laneSpots (base.ts)
pub fn lane_spots(from: Pt, to: Pt, n: usize, o: &LaneOpts) -> Vec<Pt> {
    let (dx, dy) = (to.x - from.x, to.y - from.y);
    let l0 = hypot(dx, dy);
    let l = if l0 == 0.0 || l0.is_nan() { 1.0 } else { l0 };
    let (ux, uy) = (dx / l, dy / l);
    let mut out = vec![];
    for k in 0..n {
        let i = if o.skip_center { k + 1 } else { k } as f64;
        let half = (i / 2.0).ceil();
        let lane = if i == 0.0 { 0.0 } else { (if i % 2.0 != 0.0 { 1.0 } else { -1.0 }) * half };
        let along = min(l, o.ahead + o.stagger * half);
        out.push(pt(from.x + ux * along - uy * lane * o.gap, from.y + uy * along + ux * lane * o.gap));
    }
    out
}
/// openNear (base.ts): the spot, or the first open one on the way back toward `back`
pub fn open_near(m: &ParsedMap, p: Pt, back: Pt) -> Pt {
    let (w, h) = (m.w as f64, m.h as f64);
    let free = |x: f64, y: f64| x > 0.6 && y > 0.6 && x < w - 0.6 && y < h - 0.6 && !is_solid_char(Some(tile(m, x.floor() as i64, y.floor() as i64).unwrap_or('#')));
    for k in 0..=10 {
        let kk = k as f64;
        let x = p.x + ((back.x - p.x) * kk) / 10.0;
        let y = p.y + ((back.y - p.y) * kk) / 10.0;
        if free(x, y) {
            return pt(x, y);
        }
    }
    back
}

/// a target as a TS object literal makes it (a fresh identity)
pub fn tgt(cx: &mut Ctx, x: f64, y: f64, slow: bool, direct: bool) -> Target {
    Target { x, y, slow, direct, l: None, lined: false, uid: cx.books.uid() }
}

/// the reaction time of this bot (groupA.ts reactOf: p.bot?.skill(room).react ?? 12)
pub fn react_of(cx: &Ctx, bot: &Bot, me: usize) -> f64 {
    let p = &cx.room.players[me];
    if !p.is_bot() {
        return 12.0;
    }
    bot.skill(cx.room).react
}

// ---------------------------------------------------------------- the hooks (s2.rs calls these)

/// the mode block's JSON in a state's blocks (kind 2), if this state carries one
pub fn mode_json_in(blocks: &[u8]) -> Option<String> {
    super::s2_knock::tail_blocks(blocks).mode
}

/// once a state (s2::on_state): the mini-game's mirror, made with the map's first state
pub fn on_state(m: &mut Option<Mini>, room: &mut Room, blocks: &[u8], phase: Phase, phase_ends: i64, rng: &mut Rng) {
    if m.is_none() {
        *m = Mini::new(&room.map.def);
    }
    let Some(mini) = m.as_mut() else { return };
    mini.on_state(room, mode_json_in(blocks), phase, phase_ends, rng);
}

/// the state's held rule for a mini-game
pub fn held(m: &Option<Mini>) -> bool {
    m.as_ref().is_some_and(|m| m.c.held)
}

/// which branches the recordings reach (MINI_COVER=<file>: each marker's count, appended at exit; off otherwise)
static COVER: std::sync::Mutex<Vec<(&'static str, u64)>> = std::sync::Mutex::new(Vec::new());
extern "C" {
    fn atexit(f: extern "C" fn()) -> i32;
}
extern "C" fn cover_dump() {
    use std::io::Write;
    let Ok(p) = std::env::var("MINI_COVER") else { return };
    let Ok(c) = COVER.lock() else { return };
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
        for (k, n) in c.iter() {
            let _ = writeln!(f, "{k} {n}");
        }
    }
}
/// a branch reached (the checks' coverage; nothing without MINI_COVER)
pub fn cov(k: &'static str) {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let on = *ON.get_or_init(|| {
        let on = std::env::var("MINI_COVER").is_ok();
        if on {
            unsafe {
                atexit(cover_dump);
            }
        }
        on
    });
    if !on {
        return;
    }
    if let Ok(mut c) = COVER.lock() {
        match c.iter_mut().find(|e| e.0 == k) {
            Some(e) => e.1 += 1,
            None => c.push((k, 1)),
        }
    }
}

/// a call log for the proof (MINI_LOG=<file>: one line a call, as brain-mini-dump.ts writes the TypeScript's)
fn log_call(room: &Room, me: usize, f: &str, r0: u32, r1: u32, res: String) {
    use std::io::Write;
    thread_local! { static LOG: std::cell::RefCell<Option<std::fs::File>> = std::cell::RefCell::new(std::env::var("MINI_LOG").ok().and_then(|p| std::fs::OpenOptions::new().create(true).append(true).open(p).ok())); }
    LOG.with(|l| {
        if let Some(f2) = l.borrow_mut().as_mut() {
            let _ = writeln!(f2, "{} {} {} {} {} {}", room.tick, room.players[me].id, f, r0, r1, res);
        }
    });
}
fn log_on() -> bool {
    thread_local! { static ON: bool = std::env::var("MINI_LOG").is_ok(); }
    ON.with(|o| *o)
}
/// a target as the log writes it ('u', null, x y slow direct)
pub fn aim_text(r: &Option<Option<Target>>) -> String {
    match r {
        None => "u".into(),
        Some(None) => "null".into(),
        Some(Some(t)) => format!("{:016x} {:016x} {} {}", t.x.to_bits(), t.y.to_bits(), t.slow as u8, t.direct as u8),
    }
}

/// decide's room.mode?.botKeys for a mini-game: None when this room has no mini-game mirror (another mode's hook
/// answers), Some(None) when its game says nothing (undefined)
pub fn mode_keys(bot: &Bot, cx: &mut Ctx, me: usize) -> Option<Option<i64>> {
    let mut m = cx.books.s2.mini.take()?;
    let r0 = cx.rng.seed;
    let r = m.g.bot_keys(&mut m.c, cx, bot, me);
    if log_on() {
        log_call(cx.room, me, "keys", r0, cx.rng.seed, r.map_or("u".into(), |k| k.to_string()));
    }
    cx.books.s2.mini = Some(m);
    Some(r)
}

/// decide's room.mode?.botTarget for a mini-game: None when this room has no mini-game mirror
pub fn mode_aim(bot: &Bot, cx: &mut Ctx, me: usize) -> Option<Option<Option<Target>>> {
    let mut m = cx.books.s2.mini.take()?;
    let r0 = cx.rng.seed;
    let r = m.g.bot_target(&mut m.c, cx, bot, me);
    if log_on() {
        log_call(cx.room, me, "aim", r0, cx.rng.seed, aim_text(&r));
    }
    cx.books.s2.mini = Some(m);
    Some(r)
}

/// think's kickKeys (the last of think's steps) for a mini-game with a ball to kick
pub fn kick_keys(cx: &mut Ctx, me: usize, keys: i64) -> i64 {
    let Some(m) = cx.books.s2.mini.take() else { return keys };
    let r = m.g.kick_keys(cx, me, keys);
    cx.books.s2.mini = Some(m);
    r.unwrap_or(keys)
}

/// bot.ts ctUnstick's ctTouching(body): the prop this ball touches as the mini-game's props block says (None: none, or
/// no mini-game)
pub fn touching(cx: &Ctx, id: u8) -> Option<(f64, f64, bool)> {
    cx.books.s2.mini.as_ref()?.g.touching(id)
}

/// Room.pickSpawn's mode.spawnAt for a mini-game whose spawnAt answers every playing ball (Bowling: laneFor, then
/// spotOf), so the room's own pick never runs and draws nothing; None for a spectator, a spare or any other game. (The
/// copy's room has no mirror here: the spot stands in as spotOf's for a ball without a lane, the field's middle. Every
/// ball's place is the next state's, before any bot thinks.)
pub fn room_spawn_at(room: &Room, i: usize) -> Option<(f64, f64)> {
    let id = mini_id(&room.map.def)?;
    if id != "bowling" || !proven(id) {
        return None;
    }
    let p = &room.players[i];
    if p.team == 0 || p.spare {
        return None;
    }
    Some((room.map.w as f64 / 2.0, room.map.h as f64 / 2.0))
}

/// Room.addPlayer's mode.joined: true when the copy pops this new ball (a leave: pickSpawn again)
pub fn joined(m: &Option<Mini>, room: &Room, i: usize) -> bool {
    m.as_ref().is_some_and(|mini| mini.g.joined(&mini.c, room, i))
}

/// Room.pickSpawn's mode.spawnAt
pub fn spawn_at(m: &Option<Mini>, room: &Room, i: usize, rng: &mut Rng) -> Option<(f64, f64)> {
    let mini = m.as_ref()?;
    mini.g.spawn_at(&mini.c, room, i, rng)
}

/// room.mode.botHops of a mini-game made here (a game's constant: its map says which)
pub fn bot_hops(def: &Value) -> bool {
    mini_id(def).and_then(make_game).is_some_and(|g| g.bot_hops())
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    /// Hockey, Bowling and Basketball with every object kind (the hazards pack, props, map balls,
    /// item pads in Hockey) play at every level, with the host's ability rules and the items rule too; with the map's
    /// own abilities beside the map balls, and a game not listed (Keep away with an anvil), they keep refusing
    #[test]
    fn haz_games_play() {
        const S2_MINI_R3: &[&str] = &["keepaway", "koth", "potato", "redlight", "survival", "simon", "freeze", "jugg", "joust", "gungame", "paint", "gold", "memory", "herd", "chairs", "curling", "hockey", "bowling"];
        let rd = |f: &str| -> Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let none = json!({});
        for f in ["umini-hockey-objs", "umini-bowling-objn", "umini-hoops-objn"] {
            let d = rd(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&d, &none, &[l]), "{f} at {l}");
            }
            assert!(super::super::world::plays_any(&d, &json!({ "rules": { "items": 0 } }), &["elite"]), "{f} items rule");
            assert!(super::super::world::plays_any(&d, &json!({ "rules": { "abilities": 7, "abRope": 2 } }), &["elite"]), "{f} ability rule");
            let mut ab = d.clone();
            ab["abilities"] = json!({ "set": "grapple+arrows" });
            assert!(super::super::world::plays_any(&ab, &none, &["elite"]), "{f} own abilities");
        }
        for f in ["hab-rink", "hab-alley", "hab-hoops", "hab-rink-objs", "hab-alley-objs", "hab-hoops-objs", "hft-objn", "hft-haz"] {
            let d = rd(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&d, &none, &[l]), "{f} at {l}");
            }
            assert!(super::super::world::plays_any(&d, &json!({ "rules": { "abilities": 7, "abRope": 2 } }), &["elite"]), "{f} ability rule");
        }
        // (brain-ports-d-08a: on maps of layers with a layer's hazards, map balls and props; contraptions past crates;
        // item pads in Basketball)
        for f in ["mhl-rink", "mhl-alley", "mhl-hoops", "mhc-rink", "mhc-alley", "mhp-hoops", "mhp-flat"] {
            let d = rd(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&d, &none, &[l]), "{f} at {l}");
            }
        }
        // (brain-ports-d-10a: every game s2_mini.rs plays but Cannon wars, on its one-floor map with contraptions, own Boost,
        // orbs, game, wall pieces and terrain, and on its map of layers with objects, the hazards pack and layer settings)
        for g in S2_MINI_R3 {
            for f in [format!("r3f-{g}"), format!("r3l-{g}")] {
                let d = rd(&f);
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&d, &none, &[l]), "{f} at {l}");
                }
            }
        }
        // (Keep-away on the same map: played since brain-ports-d-10a, its map read as a flag game of its own)
        let mut ka = rd("umini-hockey-objs");
        ka["mini"] = json!("keepaway");
        assert!(super::super::world::plays_any(&ka, &none, &["elite"]));
    }
}
