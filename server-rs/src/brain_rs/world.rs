//! The brain's world (src/server/botBrainWorld.ts BrainWorld) in Rust: a copy of the room on the same map, never
//! stepped. A roster (JSON) makes the copy on a new map and adds or removes balls as the TypeScript copy's
//! Room.addPlayer/removePlayer do (with their Math.random draws: a new room's salt and each orb's first powerup, each
//! spawn's pick, a live leaver's next spawn); a state (botBrainWire.ts) puts every ball where the room has it, and then
//! every bot thinks in the copy's players order, and the keys go back in the same bytes.
use serde_json::Value;

use super::bot::{Books, Bot, Ctx};
use super::consts::{Phys, Timing, NPU, PHYS, PHYS_CLASSIC, POWER, TIMING};
use super::jsnum::{floor, hypot, round};
use super::map::BotData;
use super::rng::Rng;
use super::view::{is_diag_char, is_oneway_char, is_solid_char, FeatType, ParsedMap};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Warmup,
    Countdown,
    Playing,
    Overtime,
    Ended,
}
pub const PHASES: [Phase; 5] = [Phase::Warmup, Phase::Countdown, Phase::Playing, Phase::Overtime, Phase::Ended];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Level {
    Trainee,
    Rookie,
    Regular,
    Elite,
    Expert,
}
impl Level {
    pub fn parse(s: &str) -> Option<Level> {
        Some(match s {
            "trainee" => Level::Trainee,
            "rookie" => Level::Rookie,
            "regular" => Level::Regular,
            "elite" => Level::Elite,
            "expert" => Level::Expert,
            _ => return None,
        })
    }
}

/// physics.ts BallPower as the copy has it (the room never sets more than the state says: the rest stay at a fresh
/// ball's values). The charges, rests, Heavy left, the powerup Grapple's hook and the action powerup come from each
/// state's powerup block (kind 11, powerBrain.ts powerFromState: s2_modes.rs power_in), every state, at rest without one
#[derive(Clone, Debug, Default)]
pub struct Power {
    pub team: u8,
    pub stun: f64,
    pub frozen: f64,
    pub slow: f64,
    pub act: u32,
    pub dash: f64,
    pub blink: f64,
    pub oil: f64,
    pub dash_cd: f64,
    /// Jet Burst charges (pw.jet), Sitter blocks (pw.sit), Grapple hooks (pw.grapple), Heavy ticks left (pw.hvy)
    pub jet: f64,
    pub sit: f64,
    pub grapple: f64,
    pub hvy: f64,
    pub carrier: bool,
    pub action: bool,
    pub scale: f64,
    pub density: f64,
    pub accel: f64,
    pub bounce: f64,
    pub magnet: bool,
    pub repel: bool,
    /// the powerup Grapple's hook out (pw.hook: x, y, len)
    pub hook: Option<(f64, f64, f64)>,
}

/// a ball's body (getPosition, getLinearVelocity, its fixture's radius, powerOf)
#[derive(Clone, Debug)]
pub struct Body {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub radius: f64,
    pub pw: Power,
    pub floor: u8,
}

/// room.ts Player in the brain's copy
#[derive(Clone, Debug)]
pub struct Ball {
    pub id: u8,
    pub team: u8,
    pub name: String,
    pub level: Option<Level>,
    pub alive: bool,
    pub spare: bool,
    pub air_z: f64,
    /// a flag feature's index, -1 none
    pub carrying: i32,
    pub keys: u32,
    pub portal_lock: i32,
    pub shield_until: i64,
    pub portal_ready: i64,
    pub sling_ready: Option<i64>,
    pub respawn_at: i64,
    /// each powerup's until-tick (POWERUPS order), 0 none
    pub pu: [i64; NPU],
    /// Player.puAt as the powerup block gives it (two or more Space powerups held: each one's pickup tick, by POWERUPS
    /// index); empty: every one 0
    pub pu_at: Vec<(usize, i64)>,
    /// Player.guardReady (the tick it takes a bodyguard again), None: unset
    pub guard_ready: Option<i64>,
    pub body: Option<Body>,
}
impl Ball {
    pub fn is_bot(&self) -> bool {
        self.level.is_some()
    }
    /// p.puAt[kind] ?? 0
    pub fn pu_at_of(&self, k: usize) -> i64 {
        self.pu_at.iter().find(|e| e.0 == k).map_or(0, |e| e.1)
    }
    /// p.pu[kind] > t
    #[inline]
    pub fn has_pu(&self, k: usize, t: i64) -> bool {
        self.pu[k] > t
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct FeatState {
    pub s: i32,
    pub u: i64,
}

thread_local! {
    /// prepared_for's maps: each map's data as prepare() left it, by the map's JSON, the last PREP_KEEP
    static PREPARED: std::cell::RefCell<Vec<(String, BotData)>> = const { std::cell::RefCell::new(Vec::new()) };
}
/// how many maps' prepared data a process keeps (a public line's rotation is about 24 maps, a room is on one at a time)
const PREP_KEEP: usize = 32;

/// BotData::new and prepare (prepareBotMap and the pad shots) for the copy's map: made once per map in this process
/// and copied for every room that plays it after, as a room's brain made it on its first roster with the map (8.8 ms
/// for tp-asida on the Mac, a tick's budget on a server; the copy is about a tenth of a millisecond). prepare reads only
/// the parsed map, which is the map's JSON's (ParsedMap::parse), so the copy is what preparing again would make: its
/// counters, caches and scratch as prepare left them; the parts behind an Rc (grids, clearances, fields, launches, shots,
/// hazards) are shared and never changed through (a clearance's samples are worked out once, each the same value).
/// TB_BRAIN_PREP=0: every room prepares its own, as before (a check's control).
pub fn prepared_for(room: &Room) -> BotData {
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    let fresh = || {
        let mut data = BotData::new(&room.map);
        data.prepare(room);
        data
    };
    if *OFF.get_or_init(|| std::env::var("TB_BRAIN_PREP").is_ok_and(|v| v == "0")) {
        return fresh();
    }
    let key = serde_json::to_string(&room.map.def).unwrap_or_default();
    if let Some(d) = PREPARED.with(|c| {
        let mut c = c.borrow_mut();
        let i = c.iter().position(|e| e.0 == key)?;
        // (the newest last: the oldest goes first)
        let e = c.remove(i);
        let d = e.1.clone();
        c.push(e);
        Some(d)
    }) {
        return d;
    }
    let data = fresh();
    PREPARED.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() >= PREP_KEEP {
            c.remove(0);
        }
        c.push((key, data.clone()));
    });
    data
}

/// the copy of the room
pub struct Room {
    pub tick: i64,
    pub phase: Phase,
    pub phase_ends: i64,
    pub score: [i32; 2],
    pub flag_lock: i64,
    pub feat: Vec<FeatState>,
    /// flag feature -> its carrier's id, in the order the state set them
    pub carrier: Vec<(usize, u8)>,
    pub players: Vec<Ball>,
    pub map: ParsedMap,
    pub phys: Phys,
    pub timing: Timing,
    pub settings: Value,
    pub rules: Value,
    /// Room.slingOn (a private room: the host's sling rule, else the map's own)
    pub sling_on: bool,
    /// isPrivate && guardOn(rules) (the copy is always private)
    pub guard_on: bool,
    /// Room.gateButtons: each button target (a gate, bomb, button wall...) with the buttons that set it off, in the
    /// order the constructor met them (a JavaScript Map: target first seen first)
    pub gate_buttons: Vec<(usize, Vec<usize>)>,
    /// the last state's blocks after the base and the flag lock, raw (scope 2 reads them: s2::on_state)
    pub blocks: Vec<u8>,
    /// room.mode.spawnAt answers null (no spot now: pickSpawn gives none, so a spawn makes no ball and a pop picks
    /// nothing); scope 2 sets it once a state (s2::on_state: Heavyweights in a round)
    pub mode_no_spawn: bool,
    /// room.mode.spawnAt's spots with no draw, per ball id, as the last state left the mode (s2_modes.rs on_state:
    /// Race's racers past their first line); empty for every other game
    pub mode_spots: Vec<(u8, (f64, f64))>,
    /// room.mode.spawnAt's start with no draw (dungeon.ts spawnAt: the party room's start while the run is on, the first
    /// open of a few spots beside it); scope 2 sets it once a state (s2_m3.rs state_in), None for every other game
    pub mode_start: Option<(f64, f64)>,
    /// room.egg (Eggball, Frisbee and Basketball maps): its holder's id (0 none) and phase (0 play, 1 goal, 2 kickoff), as the last
    /// egg block gave them (s2::on_state); None on every other map
    pub egg: Option<(u8, u8)>,
    /// Eggball's second half as the egg block last said (s2_egg.rs egg_sides): the map's scoreIn is turned the other way
    pub egg_sw: bool,
    /// the rules' own books (s2_rules.rs: the spare balls)
    pub b2: super::s2_rules::RulesBooks,
    /// what the room keeps besides the balls' state, as the last state's block gave it (fields.rs, brain-fields)
    pub fields: super::fields::Fields,
}

impl Room {
    /// Room.gateButtons.get(target)
    pub fn buttons_of(&self, target: usize) -> Option<&[usize]> {
        self.gate_buttons.iter().find(|g| g.0 == target).map(|g| g.1.as_slice())
    }
    /// what the action key does for this ball (shared/powers.ts actionOf(powerFlags(p.pu, p.puAt, tick, 0, 0))): the
    /// first Space powerup it holds in pickup order (spaceKindFast: the earliest puAt, a tie to the first in POWER_GROUPS'
    /// order; the copy's puAt come from the powerup block, only while two or more are held, else all 0), ACT_NONE (0)
    /// for none
    pub fn power_act(&self, p: &Ball) -> u32 {
        const SPACE: [(&str, u32); 14] = [("dash", 2), ("blink", 5), ("grapple", 8), ("brake", 3), ("swap", 6), ("oil", 7), ("sitter", 10), ("jet", 11), ("heavy", 13), ("blast", 1), ("freeze", 1), ("shock", 9), ("mine", 4), ("slowmo", 12)];
        // (their indexes worked out when the program is built: every name is a powerup)
        const SPACE_IX: [(usize, u32); 14] = {
            let mut t = [(0, 0); 14];
            let mut i = 0;
            while i < 14 {
                t[i] = (crate::room::pu_ix(SPACE[i].0), SPACE[i].1);
                i += 1;
            }
            t
        };
        let (mut best, mut b) = (0, 0);
        for (i, act) in SPACE_IX {
            if p.pu[i] > self.tick {
                let a = p.pu_at_of(i);
                if best == 0 || a < b {
                    best = act;
                    b = a;
                }
            }
        }
        best
    }
    /// what a rotating orb (MapDef.puRotate: its turn every `rot` ticks) gives now, shared/puRotate.ts rotKind with
    /// room.ts puKinds (the copy is private: the host's rules, rules.ts powerupsFor); None for an orb that doesn't turn
    pub fn rot_kind(&self, fi: usize) -> Option<usize> {
        let f = self.map.features.get(fi)?;
        let rot = f.rot.filter(|r| *r > 0.0)?;
        let allowed: Vec<usize> = crate::room::rules::powerups_for(&self.rules, &self.map.def).iter().filter_map(|k| super::consts::pu_index(k)).collect();
        let own: Vec<usize> = f.pick.iter().flatten().copied().filter(|k| allowed.contains(k)).collect();
        let list = if own.is_empty() { allowed } else { own };
        if list.is_empty() {
            return None;
        }
        let t = super::jsnum::max(0.0, self.tick as f64) + ((f.i as f64 * 7919.0) % rot);
        let step = floor(t / rot);
        Some(list[(step % list.len() as f64) as usize])
    }
    /// `p.carrying >= 0 || room.egg?.state.holder === p.id` (bot.ts: the egg's holder counts as a carrier)
    pub fn holds(&self, p: &Ball) -> bool {
        p.carrying >= 0 || self.egg.is_some_and(|e| e.0 == p.id)
    }
    pub fn pidx(&self, id: u8) -> Option<usize> {
        self.players.iter().position(|p| p.id == id)
    }
    pub fn player(&self, id: u8) -> Option<&Ball> {
        self.players.iter().find(|p| p.id == id)
    }
    pub fn carrier_of(&self, flag: usize) -> Option<u8> {
        self.carrier.iter().find(|c| c.0 == flag).map(|c| c.1)
    }
    /// Room.canSee: a cloaked enemy is seen by those the room's cloak view says see it (Player.seenBy, the state's fields
    /// block, fields.rs; before brain-fields the copy had none, so a cloaked enemy was unseen even touching)
    pub fn can_see(&self, viewer: usize, other: usize) -> bool {
        let (v, o) = (&self.players[viewer], &self.players[other]);
        const INVIS: usize = crate::room::pu_ix("invis");
        let invis = INVIS;
        !(o.pu[invis] > self.tick) || v.team == o.team || v.team == 0 || self.fields.seen_by(o.id).is_some_and(|s| s.contains(&v.id))
    }

    /// new Room({ isPrivate: true, map, settings: {...settings, bots: false} }) as far as the bots read it, with its
    /// constructor's draws: the salt, then each orb's first powerup in the map's order
    fn new(def: &Value, settings: &Value, rng: &mut Rng) -> Room {
        let map = ParsedMap::parse(def);
        rng.random();
        // (the mode's constructor in loadMap's makeMode, before the orbs: its own draws, s2.rs)
        for _ in 0..super::s2::ctor_draws(def) {
            rng.random();
        }
        for f in &map.features {
            if f.kind == FeatType::Powerup {
                rng.random();
            }
        }
        // (a private room's constructor starts with no rules, room.ts liveStart: setRules brings the map game's and the
        // host's, World::roster)
        let rules = serde_json::json!({});
        let n = map.features.len();
        let (sling_on, guard_on) = rule_switches(def, &rules);
        let mut gate_buttons: Vec<(usize, Vec<usize>)> = vec![];
        for f in &map.features {
            if f.kind != FeatType::Button {
                continue;
            }
            for &t in f.targets.iter().flatten() {
                match gate_buttons.iter_mut().find(|g| g.0 == t) {
                    Some(g) => g.1.push(f.i),
                    None => gate_buttons.push((t, vec![f.i])),
                }
            }
        }
        // (a map script, mapScriptRoom.ts MapScriptKeep.of: when it compiles, every gate and button wall not wired to a
        // button joins gateButtons with none, in the map's order, so the bots weigh it as a gate that may shut; the
        // script itself runs only in the room, and what it does reaches the copy as the state's features and balls)
        if let Some(src) = def["script"].as_str().filter(|s| !s.trim().is_empty()) {
            if crate::room::script::compile(src).is_ok() {
                for f in &map.features {
                    if matches!(f.kind, FeatType::Gate | FeatType::Bwall) && !gate_buttons.iter().any(|g| g.0 == f.i) {
                        gate_buttons.push((f.i, vec![]));
                    }
                }
            }
        }
        let mut room = Room {
            tick: 0,
            phase: Phase::Playing,
            phase_ends: 0,
            score: [0, 0],
            flag_lock: 0,
            feat: vec![FeatState::default(); n],
            carrier: vec![],
            players: vec![],
            map,
            phys: PHYS_CLASSIC,
            timing: TIMING,
            settings: settings.clone(),
            rules,
            sling_on,
            guard_on,
            gate_buttons,
            blocks: vec![],
            mode_no_spawn: false,
            mode_spots: vec![],
            mode_start: None,
            egg_sw: false,
            // (room.ts loadMap: Eggball, Frisbee, and Basketball's ball: miniOf(mapDef).egg 'hoop', the mini-game hoops)
            egg: if matches!(def["mode"].as_str(), Some("egg") | Some("disc")) || (def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("hoops")) { Some((0, 0)) } else { None },
            b2: Default::default(),
            fields: Default::default(),
        };
        // (loadMap's syncMapBalls, after everything above: each map ball a spare of its team (0: neutral) with the copy's
        // own freeId, spawned at its home, no draws; the roster keeps those whose ids the room's balls have)
        for (x, y, team, l) in crate::room::spares::map_balls_of(def) {
            if !super::s2_rules::add_spare(&mut room, team, Some((x, y, l)), rng) {
                break;
            }
        }
        room
    }

    /// room.ts setRules on a private room, as far as the copy keeps it: the rules cleaned (rules.ts cleanRules), the
    /// physics and timers from them (physFor, timingFor), the slingshot and guard switches read from them, and every
    /// empty orb's next pick (its draws). Not mirrored, so plays() and s2_rules refuse those rules: Mystery powerups
    /// (resendOrbs' draws, orbKind) and the spare balls (syncSpares)
    pub fn set_rules(&mut self, input: &Value, rng: &mut Rng) {
        let rules = Value::Object(crate::room::rules::clean_rules(input));
        self.phys = phys_for(&rules);
        self.timing = timing_for(&rules);
        let (sling_on, guard_on) = rule_switches(&self.map.def, &rules);
        self.sling_on = sling_on;
        self.guard_on = guard_on;
        let old = std::mem::replace(&mut self.rules, rules);
        self.set_rules_draws(rng);
        super::s2_rules::after_set_rules(self, &old, rng);
    }

    /// room.ts setRules' random draws (a private room, as the copy is): every orb empty now picks its next powerup again
    /// (chooseNext: one draw each, in the map's order)
    fn set_rules_draws(&mut self, rng: &mut Rng) {
        for f in &self.map.features {
            if f.kind == FeatType::Powerup && self.feat.get(f.i).map_or(true, |s| s.s == 0) {
                rng.random();
            }
        }
    }

    // ---- room.ts spawning, as far as it draws and places balls (pickSpawn, spawnClear, clearSpot, ballsOn,
    // unstack), one floor, top-down ----

    /// (layer: a multi-layer map's layer the spot is on: its view's tiles and features, its balls)
    pub(super) fn spawn_clear(&self, me: Option<usize>, x: f64, y: f64, balls: bool, r: f64, zones: bool, layer: u8) -> bool {
        let m = self.map.layer_view(layer as i64);
        let mut ty = floor(y - r - 0.1);
        while ty <= floor(y + r + 0.1) {
            let mut tx = floor(x - r - 0.1);
            while tx <= floor(x + r + 0.1) {
                let c = if ty < 0.0 || tx < 0.0 || ty >= m.h as f64 || tx >= m.grid[ty as usize].len() as f64 { None } else { Some(m.grid[ty as usize][tx as usize]) };
                let Some(c) = c else { return false };
                if is_solid_char(c) || is_diag_char(c) || is_oneway_char(c) {
                    return false;
                }
                if !zones && (c == '[' || c == ']') {
                    return false;
                }
                tx += 1.0;
            }
            ty += 1.0;
        }
        let (fy, fx) = (floor(y) as i64, floor(x) as i64);
        for ty in fy - 1..=fy + 1 {
            for tx in fx - 1..=fx + 1 {
                for &fi in m.cell_k(ty * m.w as i64 + tx) {
                    let f = &m.features[fi];
                    let d2 = (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy);
                    match f.kind {
                        FeatType::Spike if d2 < (r + 0.35 + PHYS.spike_outer) * (r + 0.35 + PHYS.spike_outer) => return false,
                        FeatType::Gate | FeatType::Door | FeatType::Bwall if gate_touch(x, y, r + 0.2, f.x as f64, f.y as f64) => return false,
                        FeatType::Bumper if d2 < (r + PHYS.bumper_radius + 0.3) * (r + PHYS.bumper_radius + 0.3) => return false,
                        FeatType::Whitehole if d2 < 1.5 * 1.5 => return false,
                        _ => {}
                    }
                    if f.hole && d2 < 1.7 * 1.7 {
                        return false;
                    }
                }
            }
        }
        if !balls {
            return true;
        }
        for (i, o) in self.players.iter().enumerate() {
            let Some(b) = o.body.as_ref() else { continue };
            if Some(i) != me && o.alive && b.floor == layer && dist_sq(b.x, b.y, x, y) <= (r * 2.0 + 0.1) * (r * 2.0 + 0.1) {
                return false;
            }
        }
        true
    }

    fn balls_on(&self, me: usize, x: f64, y: f64, r: f64, gap: f64, layer: u8) -> Vec<usize> {
        let mut out = vec![];
        for (i, o) in self.players.iter().enumerate() {
            let Some(b) = o.body.as_ref() else { continue };
            if i == me || !o.alive || b.floor != layer {
                continue;
            }
            if dist_sq(b.x, b.y, x, y) < (r + b.radius + gap) * (r + b.radius + gap) {
                out.push(i);
            }
        }
        out
    }

    /// room.ts pickSpawn (a map ball's home; no checkpoint or chosen spawn in the games the Rust brain plays)
    /// (a multi-layer map: the spawn's layer as the third number)
    fn pick_spawn(&self, me: usize, rng: &mut Rng) -> Option<(f64, f64, u8)> {
        // (a map ball: always its own spot, shared/spares.ts)
        if let Some(h) = self.b2.homes.iter().find(|h| h.0 == self.players[me].id) {
            return Some(h.1);
        }
        // (the new modes may say where: room.mode?.spawnAt, scope 2's s2.rs; null: no spot now)
        if self.mode_no_spawn {
            return None;
        }
        if let Some(&(_, at)) = self.mode_spots.iter().find(|s| s.0 == self.players[me].id) {
            // (race.ts spawnAt's spot has no layer: the ground)
            return Some((at.0, at.1, 0));
        }
        if let Some(st) = self.mode_start {
            // (dungeon.ts spawnAt's spot has no layer: the ground)
            let at = super::s2_mini_dg::spawn_at(self, me, st);
            return Some((at.0, at.1, 0));
        }
        if let Some(at) = super::s2::spawn_at(self, me, rng) {
            return Some((at.0, at.1, 0));
        }
        let team = self.players[me].team;
        let m = &self.map;
        let mut options: Vec<usize> = m.spawns_of(team).map(|s| s.to_vec()).unwrap_or_default();
        // (map.ts homeZoneTeam: the zone a team defends, the other side's when it scores in its own)
        let home_zone = if m.def["scoreIn"].as_str() == Some("own") { super::bot_think::other_team(team) } else { team };
        if options.is_empty() {
            options = m.features.iter().filter(|f| (f.kind == FeatType::Flag && f.team == team) || (f.kind == FeatType::Endzone && f.team == home_zone)).map(|f| f.i).collect();
        }
        // (a green or gold ball on a map without their spawns: any spawn, map.ts allSpawns: teams 1 to 4 in order)
        if options.is_empty() && team > 2 {
            options = m.spawns.iter().filter(|(t, _)| (1..=4).contains(t)).flat_map(|(_, l)| l.iter().copied()).collect();
        }
        if options.is_empty() {
            options = m.flags.clone();
        }
        // (Reach the goal maps, goal.ts goalOn, may have one team's spawns only: everyone starts there)
        let goal_on = m.def["goal"].is_object() && matches!(m.def["mode"].as_str().unwrap_or("ctf"), "ctf" | "nf");
        if options.is_empty() && goal_on {
            options = m.spawns_of(super::bot_think::other_team(team)).map(|s| s.to_vec()).unwrap_or_default();
        }
        let balls: Vec<(f64, f64, u8)> = self.players.iter().enumerate().filter(|(i, o)| *i != me && o.alive && o.body.is_some()).map(|(_, o)| (o.body.as_ref().unwrap().x, o.body.as_ref().unwrap().y, o.body.as_ref().unwrap().floor)).collect();
        let near = (PHYS.ball_radius * 2.0 + 0.1) * (PHYS.ball_radius * 2.0 + 0.1);
        let clear_of_balls = |x: f64, y: f64, l: u8| balls.iter().all(|b| b.2 != l || dist_sq(b.0, b.1, x, y) > near);
        let free: Vec<usize> = options.iter().copied().filter(|&s| clear_of_balls(m.features[s].cx, m.features[s].cy, m.features[s].layer.unwrap_or(0))).collect();
        let pool0 = if !free.is_empty() { free } else { options };
        let weight_of = |s: usize| super::jsnum::max(0.0, m.features[s].weight.unwrap_or(1.0));
        let total = pool0.iter().fold(0.0, |a, &s| a + weight_of(s));
        let mut roll = rng.random() * total;
        let pick = if total > 0.0 {
            pool0.iter().copied().find(|&s| {
                roll -= weight_of(s);
                roll < 0.0
            }).or(pool0.last().copied())
        } else {
            let k = floor(rng.random() * pool0.len() as f64);
            pool0.get(k as usize).copied().filter(|_| k >= 0.0)
        };
        let pick = &m.features[pick?];
        let pl = pick.layer.unwrap_or(0);
        // (a gravity map: the spawn point itself, a hair to either side, room.ts:2355)
        if m.gravity != 0.0 {
            return Some((pick.cx + (rng.random() - 0.5) * 0.1, pick.cy, pl));
        }
        let spread = pick.spread.unwrap_or(PHYS.spawn_spread);
        let (tx, ty, reach) = (floor(pick.cx), floor(pick.cy), floor(spread) as i64);
        let mut tiles: Vec<(f64, f64)> = vec![];
        for dy in -reach..=reach {
            for dx in -reach..=reach {
                let x = tx + dx as f64 + 0.5;
                let y = ty + dy as f64 + 0.5;
                if (x - pick.cx) * (x - pick.cx) + (y - pick.cy) * (y - pick.cy) <= spread * spread && self.spawn_clear(Some(me), x, y, true, PHYS.ball_radius, false, pl) {
                    tiles.push((x, y));
                }
            }
        }
        let open: Vec<(f64, f64)> = tiles.iter().copied().filter(|t| clear_of_balls(t.0, t.1, pl)).collect();
        let pool = if !open.is_empty() { open } else { tiles };
        if !pool.is_empty() {
            let at = pool[floor(rng.random() * pool.len() as f64) as usize];
            return Some((at.0, at.1, pl));
        }
        Some((pick.cx, pick.cy, pl))
    }

    /// room.ts clearSpot
    fn clear_spot(&self, me: usize, x: f64, y: f64, layer: u8) -> (f64, f64) {
        let r = self.players[me].body.as_ref().map_or(PHYS.ball_radius, |b| b.radius);
        if self.balls_on(me, x, y, r, SPOT_GAP, layer).is_empty() {
            return (x, y);
        }
        let mut tries: Vec<(f64, f64, f64)> = vec![];
        let n = round(SPOT_REACH * 4.0) as i64;
        for j in -n..=n {
            for i in -n..=n {
                let d = hypot(i as f64, j as f64) / 4.0;
                if d > 0.0 && d <= SPOT_REACH {
                    tries.push((x + i as f64 / 4.0, y + j as f64 / 4.0, d));
                }
            }
        }
        tries.sort_by(|a, b| (a.2 - b.2).partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal));
        for (tx, ty, _) in tries {
            if self.spawn_clear(Some(me), tx, ty, false, r, false, layer) && self.balls_on(me, tx, ty, r, SPOT_GAP, layer).is_empty() {
                return (tx, ty);
            }
        }
        (x, y)
    }

    /// room.ts unstack (getPosition is the body's own point: it moves as the ball is stepped out)
    fn unstack(&mut self, me: usize) {
        let Some(b) = self.players[me].body.as_ref() else { return };
        let r0 = b.radius;
        let layer = b.floor;
        let list = self.balls_on(me, b.x, b.y, r0, 0.0, layer);
        for o in list {
            let (cx, cy) = {
                let b = self.players[me].body.as_ref().unwrap();
                (b.x, b.y)
            };
            let ob = self.players[o].body.as_ref().unwrap();
            let (qx, qy, r) = (ob.x, ob.y, ob.radius);
            let (mut dx, mut dy) = (qx - cx, qy - cy);
            let mut d = hypot(dx, dy);
            if d < 1e-4 {
                dx = 1.0;
                dy = 0.0;
                d = 1.0;
            }
            let need = r0 + r + 0.02;
            let (ox, oy) = (cx + (dx / d) * need, cy + (dy / d) * need);
            if self.spawn_clear(Some(o), ox, oy, false, r, true, layer) {
                let ob = self.players[o].body.as_mut().unwrap();
                ob.x = ox;
                ob.y = oy;
                continue;
            }
            let (px, py) = (qx - (dx / d) * need, qy - (dy / d) * need);
            if self.spawn_clear(Some(me), px, py, false, r0, false, layer) {
                let b = self.players[me].body.as_mut().unwrap();
                b.x = px;
                b.y = py;
            }
        }
    }

    /// room.ts spawn as the copy's addPlayer runs it
    pub(super) fn spawn(&mut self, me: usize, rng: &mut Rng) {
        let Some(at) = self.pick_spawn(me, rng) else { return };
        let (x, y) = self.clear_spot(me, at.0, at.1, at.2);
        let team = self.players[me].team;
        let radius = self.phys.ball_radius;
        let p = &mut self.players[me];
        p.body = Some(Body { x, y, vx: 0.0, vy: 0.0, radius, pw: Power { team, scale: 1.0, density: 1.0, accel: 1.0, ..Power::default() }, floor: at.2 });
        self.unstack(me);
        let p = &mut self.players[me];
        p.alive = true;
        p.carrying = -1;
    }

    /// a mode's hooks.respawn with no wait (room.ts: a live ball goes off first, then spawn: nextSpawn null, so pickSpawn)
    pub fn respawn(&mut self, me: usize, rng: &mut Rng) {
        let p = &mut self.players[me];
        p.alive = false;
        p.respawn_at = 0;
        // (clearPowerups)
        p.pu = [0; NPU];
        self.spawn(me, rng);
    }

    /// Room.addPlayer for a roster ball (its own id and team; a bot or a person)
    fn add_player(&mut self, id: u8, team: u8, name: &str, level: Option<Level>, rng: &mut Rng) {
        self.players.push(Ball { id, team, name: name.to_string(), level, alive: false, spare: false, air_z: 0.0, carrying: -1, keys: 0, portal_lock: -1, shield_until: 0, portal_ready: 0, sling_ready: None, respawn_at: 0, pu: [0; NPU], pu_at: vec![], guard_ready: None, body: None });
        let me = self.players.len() - 1;
        if team != 0 {
            self.spawn(me, rng);
        }
    }

    /// Room.removePlayer: a live ball pops first, and a pop picks the leaver's next spawn
    pub(super) fn remove_player(&mut self, me: usize, rng: &mut Rng) {
        if self.players[me].alive && self.players[me].team != 0 {
            let _ = self.pick_spawn(me, rng);
            // (eggball.ts onPop on a leave: a holder leaving outside play hands the egg to a random player, handOn's
            // one draw; in play it drops where they were)
            if self.egg.is_some_and(|(h, ph)| h == self.players[me].id && ph != 0) {
                rng.random();
            }
        }
        let id = self.players[me].id;
        self.b2.homes.retain(|h| h.0 != id);
        self.players.remove(me);
    }
}

/// rules.ts physFor: the set (physicsBase: PHYS with the physics rule on, else PHYS_CLASSIC), scaled by the sliders when
/// any is in the (cleaned) rules
fn phys_for(r: &Value) -> Phys {
    use crate::room::rules::value;
    let p = if value(r, "physics") != 0.0 { PHYS } else { PHYS_CLASSIC };
    let has = |k: &str| r.as_object().is_some_and(|o| o.contains_key(k));
    if !["accel", "topSpeed", "bounce", "boostPower", "superBoost"].iter().any(|k| has(k)) {
        return p;
    }
    let (a, s, b, bp) = (value(r, "accel") / 100.0, value(r, "topSpeed") / 100.0, value(r, "bounce") / 100.0, value(r, "boostPower") / 100.0);
    Phys {
        accel: p.accel * a,
        grip_accel: p.grip_accel * a,
        speed_tile_accel: p.speed_tile_accel * a,
        grip_speed_tile_accel: p.grip_speed_tile_accel * a,
        gravity_accel: p.gravity_accel * a,
        max_speed: p.max_speed * s,
        grip_max_speed: p.grip_max_speed * s,
        speed_tile_max: p.speed_tile_max * s,
        gravity_max_speed: p.gravity_max_speed * s,
        wall_restitution: super::jsnum::min(1.0, p.wall_restitution * b),
        ball_restitution: super::jsnum::min(1.0, p.ball_restitution * b),
        boost_impulse: p.boost_impulse * bp,
        boost_to: p.boost_to * bp,
        super_boost: if value(r, "superBoost") != 0.0 { p.super_boost } else { 0.0 },
        ..p
    }
}

/// rules.ts timingFor: the timers in ticks (Math.round of seconds times TICK_RATE) when any is in the (cleaned) rules
fn timing_for(r: &Value) -> Timing {
    use crate::room::rules::value;
    let has = |k: &str| r.as_object().is_some_and(|o| o.contains_key(k));
    if !["boostRespawn", "bombRespawn", "puLength", "puRespawn", "puFirst", "respawn"].iter().any(|k| has(k)) {
        return TIMING;
    }
    let t = |k: &str| round(value(r, k) * super::consts::TICK_RATE as f64);
    Timing {
        boost_cooldown: t("boostRespawn"),
        bomb_cooldown: t("bombRespawn"),
        powerup_duration: t("puLength"),
        powerup_respawn: t("puRespawn"),
        powerup_first_spawn: t("puFirst"),
        respawn_ticks: t("respawn"),
        ..TIMING
    }
}

/// the room's slingshot and guard switches as the rules give them (room.ts slingOn: the rule, else the map's; guardOn)
fn rule_switches(def: &Value, rules: &Value) -> (bool, bool) {
    let rule = |k: &str| rules[k].as_f64();
    let sling_on = match rule("sling") {
        Some(v) if v == 1.0 => false,
        Some(v) if v == 2.0 => true,
        _ => def["sling"] == true,
    };
    let guard_on = rule("guard").map_or(false, |v| v != 0.0);
    (sling_on, guard_on)
}

const SPOT_REACH: f64 = 2.0;
const SPOT_GAP: f64 = 0.05;

#[inline]
fn dist_sq(px: f64, py: f64, x: f64, y: f64) -> f64 {
    let (dx, dy) = (px - x, py - y);
    dx * dx + dy * dy
}
/// shared/hazards.ts gateTouch without a corner
fn gate_touch(x: f64, y: f64, r: f64, tx: f64, ty: f64) -> bool {
    let rr = r - PHYS.gate_inset;
    let nx = super::jsnum::max(tx, super::jsnum::min(x, tx + 1.0));
    let ny = super::jsnum::max(ty, super::jsnum::min(y, ty + 1.0));
    let (dx, dy) = (x - nx, y - ny);
    dx * dx + dy * dy < rr * rr
}

/// whether the Rust brain plays this roster's game: capture the flag or neutral flag on a one-floor top-down map with
/// none of what it doesn't think about yet, no host rules, and bots of levels it has (else the network brain)
pub fn plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    plays_on(def, settings, levels, false)
}

/// plays() for a flag game of its own (plays_any): with the map's own settings in OWN_SETTINGS too (B1a, proven on flag
/// games; the mini-games that ask plays() for their maps keep refusing them until their own recordings say otherwise)
pub fn plays_flag(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    plays_on(def, settings, levels, true)
}

/// plays() for a mode's map read as a flag map (s2.rs c_plays, s2_mini.rs plays, Spleef, s2_m2.rs plays): without
/// what batch 3 proved on flag games only (B2's abilities, item pads and host rules past s2_rules.rs OK_BEFORE: s2_rules
/// mode_refuses; B1b part 2's hazards pack: its settings, tiles and objects, as plays() refused them before), as no
/// recording proves a mode's bots with them (the TypeScript bots press ability keys in a mini-game the copy's mode
/// never adds: f-ka-abilities-eli)
pub fn plays_mode(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    let haz_tile = |c: char| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©');
    let tiles = def["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(haz_tile))));
    let objs = def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k))));
    let traps = match &def["traps"] {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    !super::s2_rules::mode_refuses(def, settings) && !tiles && !objs && !traps && !b1b3_widened(def) && plays(def, settings, levels)
}

/// the free object kinds plays() took before B1b part 3 (map.rs OBJ_KINDS then); a mode's map keeps to them
const MODE_OBJ_KINDS: [&str; 13] = ["sign", "gate", "block", "magnet", "spike", "bumper", "boost", "powerup", "portal", "water", "conveyor", "blackhole", "whitehole"];

/// what B1b part 3 proved on flag games only, refused for a mode's map as plays() refused it before (batch 4): wall
/// pieces and drawn walls (on the map or a layer), smooth terrain, cannons and pits on a top-down map, free objects past
/// MODE_OBJ_KINDS, on a layer, on a layered map or on a gravity map (item pads alone stay with s2_rules takes)
fn b1b3_widened(def: &Value) -> bool {
    let some = |v: &Value| match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    if some(&def["shapes"]) || some(&def["drawn"]) || some(&def["terrain"]) {
        return true;
    }
    let layers: &[Value] = def["layers"].as_array().map_or(&[], |a| &a[..]);
    if layers.iter().any(|l| some(&l["shapes"]) || some(&l["drawn"]) || some(&l["objects"])) {
        return true;
    }
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    if !grav && def["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.contains(['V', '°'])))) {
        return true;
    }
    if some(&def["objects"]) && !super::s2_rules::takes(def, "objects") {
        // (a props game's top-down map of layers, s2_mini_props.rs PROPS_LAYERS_MARK: the same kinds, each on its floor)
        let pl = def[super::s2_mini_props::PROPS_LAYERS_MARK] == true;
        let mo = def[super::s2_modes::MODE_OBJS_MARK] == true;
        let old_ok = (layers.is_empty() || pl)
            && (!grav || mo)
            && def["objects"].as_array().map_or(true, |a| {
                a.iter().all(|o| {
                    o["kind"].as_str().is_some_and(|k| MODE_OBJ_KINDS.contains(&k) || super::map::HAZ_KINDS.contains(&k) || (mo && super::map::OBJ_KINDS.contains(&k)))
                        && (pl || mo || o["layer"].as_f64().unwrap_or(0.0) == 0.0)
                        && !(o["kind"] == "block" && super::w3shared::truthy(&o["params"]["mov"]))
                })
            });
        if !old_ok {
            return true;
        }
    }
    false
}

/// the map settings plays_flag takes, each proven on recorded flag games: Jump (hop.rs), Boost (boost.rs), rotating orbs
/// (Room::rot_kind), a script (Room::new's gates) and the map's own game (rules_now)
const OWN_SETTINGS: &[&str] = &["jump", "boost", "puRotate", "script", "game"];

/// (batch 6 merge) a flag game that needs widenings of two sets together, which no recording proves: a map's props
/// (brain-props, flag games of their own) with the host's or the map game's Jump, Jump height or Boost (brain-rest-2,
/// rules_now), with abilities or item pads on a multi-layer map (brain-abil-4) or on a gravity map with layers
/// (brain-rest-4: the merged harness found 8 games, gct-lgrav-*, played by none of the sets alone); Jump, Jump height or Boost with item
/// pads beside other free objects (brain-abil-1, s2_rules.rs pads_with_ok) or with abilities or item pads on a
/// multi-layer map (brain-abil-4)
/// merge_unproven for brain_rs/why.rs (the inventory reads which refusals are the merge gate's)
pub fn merge_unproven_pub(def: &Value, settings: &Value, own: bool) -> bool {
    merge_unproven(def, settings, own)
}
fn merge_unproven(def: &Value, settings: &Value, own: bool) -> bool {
    let rules = rules_now(def, settings);
    let hop = ["jump", "jumpHeight", "boost"].iter().any(|k| !rules[*k].is_null());
    let layered = def["layers"].as_array().is_some_and(|l| !l.is_empty());
    let objs: &[Value] = def["objects"].as_array().map_or(&[], |a| &a[..]);
    let pads = objs.iter().any(|o| o["kind"].as_str() == Some("item"));
    let mixed = pads && objs.iter().any(|o| o["kind"].as_str() != Some("item"));
    let ab = def["abilities"].as_object().is_some_and(|o| !o.is_empty()) || super::s2_abil::AB_RULES.iter().any(|k| !rules[*k].is_null());
    let props = own && super::s2_mini_props::flag_props(def);
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    // (batch 7b: brain-last2's map balls and a top-down layered map's hazards were recorded without brain-abil-4's
    // abilities and item pads on layers, and brain-abil-4's games without them)
    let balls = own && objs.iter().any(|o| o["kind"].as_str() == Some("ball"));
    let lhaz = own && !grav && layered && layer_hazards(def);
    // (tsoff-7b: lifted for a flag game of its own, each recorded together at every level: Jump, Jump height or Boost
    // with item pads beside other free objects, or with abilities or item pads on a top-down multi-layer map; map balls
    // or a layer's hazards with abilities or item pads on a top-down multi-layer map. plays() and the modes' maps keep
    // refusing the first two, which no recording proves there; a side-view map with abilities or pads stays plays_on's
    // (s2_rules.rs takes))
    let _ = (balls, lhaz);
    // (Race on a side-view map of layers with props on its floors: s2_modes.rs race_layers, brain-port-b)
    let race = def[super::s2_modes::RACE_LAYERS_MARK] == true;
    let _ = (props, grav, race);
    !own && hop && (mixed || (layered && (ab || pads)))
}

/// a multi-layer map with what plays_on refused on one before brain-last2-3: the hazards pack's settings (traps), its
/// tiles on any floor, or its objects
fn layer_hazards(def: &Value) -> bool {
    let tile = |c: char| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©');
    let layers: &[Value] = def["layers"].as_array().map_or(&[], |a| &a[..]);
    std::iter::once(def).chain(layers.iter()).any(|v| {
        (match &v["traps"] {
            Value::Null => false,
            Value::Array(a) => !a.is_empty(),
            Value::Object(o) => !o.is_empty(),
            Value::Bool(b) => *b,
            _ => true,
        }) || v["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(tile))))
    }) || def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k))))
}

fn plays_on(def: &Value, settings: &Value, levels: &[&str], own: bool) -> bool {
    let mode = def["mode"].as_str().unwrap_or("ctf");
    if mode != "ctf" && mode != "nf" {
        return false;
    }
    // (batch 6 merge: brain-props, brain-rest and brain-abil each widened what a flag game takes, each proven on its own
    // recordings without the others'; a game needing one set's widening and another's together stays the network
    // brain's until a recording proves it: merge_unproven)
    if merge_unproven(def, settings, own) {
        return false;
    }
    // (props on a flag game of its own: the map without them, s2_mini_props.rs flag_ok, brain-props)
    if own && super::s2_mini_props::flag_props(def) {
        return super::s2_mini_props::flag_ok(def) && plays_on(&super::s2_mini_props::without_props(def), settings, levels, own);
    }
    // (a gravity map: one floor, no mode, gravBrain.ts gravBrainPlays; G1's s2_grav.rs steers its bots)
    let some = |k: &str| match &def[k] {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    for k in ["contraptions", "props", "balls", "items", "abilities"] {
        if some(k) && !super::s2_rules::takes(def, k) {
            return false;
        }
    }
    // (wall pieces and drawn walls: map.rs shapes_ok, B1b)
    if !super::map::shapes_ok(def) { return false; }
    // (free objects: the kinds map.rs objects_ok takes, top-down, on any layer: B1b; item pads only, B2; map balls beside
    // any of those on a flag game of its own, brain-last2: map.rs balls_mixed_ok)
    // (hazard objects on a top-down multi-layer map: a flag game of its own, each on its floor, brain-last2)
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    let layer_haz = own;
    // (item pads beside map balls or a layer's hazards on a top-down multi-layer map: map.rs pads_layer_ok, tsoff-7b)
    if some("objects") && !super::map::objects_ok_on(def, layer_haz) && !super::s2_rules::takes(def, "objects") && !(own && (super::map::pads_mixed_ok(def) || super::map::pads_layer_ok(def, layer_haz) || super::map::balls_mixed_ok(def, layer_haz))) {
        return false;
    }
    // (a map's own settings: a flag game of its own plays those in OWN_SETTINGS, B1a; plays() refuses them all)
    if ["jump", "boost", "puRotate", "script", "game"].iter().any(|k| some(k) && !(own && OWN_SETTINGS.contains(k))) {
        return false;
    }
    // (goal: a flag map won by reaching the goal is a mode, Reach the goal, scope 2; goal.ts goalOn reads it as JavaScript
    // does, so `goal: {}` is one too, its goals in the marks)
    if super::w3shared::truthy(&def["goal"]) {
        return false;
    }
    // (a multi-layer map: played on the stacked grid (G1), except where a layer carries what view.rs doesn't parse on a
    // layer's view: objects, contraptions, props; a layer's hazard tiles and their settings on its own floor, hazards.rs
    // (brain-last2))
    let layers: &[Value] = def["layers"].as_array().map_or(&[], |a| &a[..]);
    let lsome = |l: &Value, k: &str| match &l[k] {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    // (a layer's rotating orbs: its view takes the layer's puRotate as parseLayered's layerDef does (view.rs LAYER_FIELDS),
    // Room::rot_kind reads each orb's own; a flag game of its own, as the ground's (OWN_SETTINGS), tsoff-7b)
    if layers.iter().any(|l| ["objects", "contraptions", "props", "balls", "terrain"].iter().any(|k| lsome(l, k)) || (!own && lsome(l, "puRotate"))) {
        return false;
    }
    // (cannons and pits, on any map: no bot reads a cannon, and the copy's balls are never in one; a pit is a floor tile
    // to botMap (PIT_COST on the ground); G1's harness A on the gravity corpus, B1b's top-down and on layers)
    // (a multi-layer gravity map: a flag game's or a side-view mode's s2_modes.rs c_plays marked, with no pieces on a
    // layer, s2_grav.rs layers_ok (brain-rest-4); the mini-games' stay the network brain's)
    // (a flag game's with a layer's pieces too, brain-last: s2_grav.rs pieces_of merges every layer's as piecesBase does)
    if grav && !layers.is_empty() && !(own || (def[super::s2_grav::C_MODE_MARK] == true && (super::s2_grav::layers_ok(def) || def[super::s2_grav::LAYER_PIECES_MARK] == true))) {
        return false;
    }
    // (the hazards pack, its tiles, settings and objects, top-down or gravity: hazards.rs, B1b; on a top-down map with
    // layers each on its own floor for a flag game of its own, brain-last2; a side-view one with layers, and a public
    // flag game's or a mode's map (plays, plays_mode: Spleef strips only the ground's crumbling floor), keep them out)
    let flat = layers.is_empty() || layer_haz;
    // (a rally ball tile on a flag map: a Mars ball (room.ts loadMap, mars.rs), a puck in the room's world the bots never
    // read (the copy's stays where the map puts it; no state carries it); its tile a floor with a feature, as view.rs
    // parses it; and an egg spot 'e', a floor tile to the flag bots, which read no egg there. A flag game of its own on
    // any map, layers and gravity too: tsoff-7b's recordings (tp-lockhart, the league's Showcase, mars, mix, ltile); a
    // mode's map read as a flag map keeps them out)
    let hazard = |c: char| (!flat && matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©')) || (!own && matches!(c, 'e' | 'Q'));
    if some("traps") && !flat {
        return false;
    }
    if def["tiles"].as_array().map_or(true, |rows| rows.iter().any(|r| r.as_str().map_or(true, |s| s.chars().any(hazard)))) {
        return false;
    }
    if layers.iter().any(|l| l["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(hazard))))) {
        return false;
    }
    // (host rules: only those the copy needs nothing for, s2_rules.rs; the copy's rules are the host's when there are any,
    // else the map's own game's, which room.ts takeMapGame sets in the copy's constructor: rules_now)
    if !super::s2_rules::rules_ok(def, &rules_now(def, settings)) {
        return false;
    }
    levels.iter().all(|l| level_ok(l))
}

/// the rules the brain's copy plays with after a roster with these settings (botBrainWorld.ts roster): a new Room on a
/// map with its own game takes that game's rules (room.ts takeMapGame: mapGameSettings, cleanRules), then the host's
/// replace them when the roster carries any. (The game's other settings, the time, caps, team size and bot level, are
/// nothing the bots read: each bot's level is the roster's.)
pub fn rules_now(def: &Value, settings: &Value) -> Value {
    if settings["rules"].as_object().is_some_and(|r| !r.is_empty()) {
        return settings["rules"].clone();
    }
    if super::w3shared::truthy(&def["game"]) {
        return Value::Object(crate::room::rules::clean_rules(&def["game"]["rules"]));
    }
    settings["rules"].clone()
}

/// the bot levels decide plays (bot.ts SKILL): Trainee and Rookie too, with their slip draws (bot.ts:1379) and the
/// trainee's defence (bot.ts:940); anything else (an unknown level) goes to the network brain
pub fn level_ok(l: &str) -> bool {
    matches!(l, "trainee" | "rookie" | "regular" | "elite" | "expert")
}

/// a roster message (JSON) that carries a map the Rust brain plays, with its bots' levels: the same test the roster
/// itself makes (plays_any: scope 1, and the scope 2 games proven end to end, s2::plays2), so a room the network brain
/// took for one game comes back in process for the next one it plays
/// roster_plays for a host: with the degrade on (degrade.rs) every roster with a map is this brain's
pub fn roster_takes(s: &str, degrade: bool) -> bool {
    if degrade {
        return serde_json::from_str::<Value>(s).is_ok_and(|m| m["map"].is_object());
    }
    roster_plays(s)
}

/// a state message for a test: the base with these balls (id, x, y, alive), no features, no blocks
#[cfg(test)]
pub fn encode_state_for_test(tick: u32, balls: &[(u8, f32, f32, bool)]) -> Vec<u8> {
    let mut b = vec![1u8];
    b.extend_from_slice(&tick.to_le_bytes());
    b.push(0);
    b.extend_from_slice(&0i32.to_le_bytes());
    b.extend_from_slice(&[0; 4]);
    b.push(balls.len() as u8);
    for &(id, x, y, alive) in balls {
        let mut m = [0u8; 42];
        m[0] = id;
        m[1] = alive as u8;
        m[2..4].copy_from_slice(&(-1i16).to_le_bytes());
        m[4..8].copy_from_slice(&x.to_le_bytes());
        m[8..12].copy_from_slice(&y.to_le_bytes());
        b.extend_from_slice(&m);
    }
    b.extend_from_slice(&0u16.to_le_bytes());
    b
}

pub fn roster_plays(s: &str) -> bool {
    let Ok(m) = serde_json::from_str::<Value>(s) else { return false };
    if !m["map"].is_object() {
        return false;
    }
    let levels: Vec<&str> = m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect();
    let mut settings = m["settings"].clone();
    if !settings.is_object() {
        settings = serde_json::json!({});
    }
    plays_any(&m["map"], &settings, &levels)
}

/// the brain for one room
pub struct World {
    pub room: Option<Room>,
    pub bots: Vec<(u8, Bot)>,
    pub data: Option<BotData>,
    pub books: Books,
    pub rng: Rng,
    map_id: String,
    /// whether the last map's game is one the Rust brain plays (else it answers nothing)
    pub ok: bool,
    /// (degrade.rs) a host that wants a refused game played worse rather than refused sets this after new(); off, the
    /// World is as it was (the harnesses, the goldens, the bench)
    pub degrade_on: bool,
    /// this map's degrade when the gate refused it: its reason, and whether the room has been told (degrade_take)
    pub degrade: Option<(String, bool)>,
    /// the floor brain, while this map is played with no copy (degrade.rs step 3, or after this room's brain panicked)
    pub floor: Option<super::degrade::Floor>,
    /// a host's order after a panic: the floor for the map in play, whatever the gate says, until another map comes
    pub floor_for: Option<String>,
    /// a copy made from a nearer map (degrade.rs step 2): its bots may have nothing to do there (the thing they play
    /// with taken off), so a bot that presses nothing and has not moved for IDLE ticks of play takes the floor's keys
    /// for DRIVE ticks; (id, x, y, since, floor until)
    backstop: Option<(super::degrade::Floor, Vec<(u8, f32, f32, u32, u32)>)>,
    /// whether the backstop drives idle bots (a nearer map's copy) or only stands by for a panic (the rules step)
    drive_idle: bool,
}

impl World {
    pub fn new(seed: u32) -> World {
        World { room: None, bots: vec![], data: None, books: Books::default(), rng: Rng::new(seed), map_id: String::new(), ok: false, degrade_on: false, degrade: None, floor: None, floor_for: None, backstop: None, drive_idle: false }
    }

    /// a message from the room (text: a roster; binary: a state); a state answers with the bots' keys
    pub fn on_message(&mut self, text: bool, d: &[u8]) -> Option<Vec<u8>> {
        if text {
            let m: Value = serde_json::from_slice(d).ok()?;
            if m["t"] == "roster" {
                self.roster(&m);
            }
            return None;
        }
        self.state(d)
    }

    fn roster(&mut self, m: &Value) {
        let def = &m["map"];
        let levels: Vec<&str> = m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect();
        if def.is_object() && (def["id"].as_str().unwrap_or("") != self.map_id || self.room.is_none()) {
            let mut settings = m["settings"].clone();
            if !settings.is_object() {
                settings = serde_json::json!({});
            }
            settings["bots"] = Value::Bool(false);
            self.ok = plays_any(def, &settings, &levels);
            // (degrade.rs: a game the gate refuses, on a host that asked: the copy from the plan's map and rules, or
            // the floor with no copy; a game the gate plays never comes here)
            let id = def["id"].as_str().unwrap_or("");
            if self.floor_for.as_deref().is_some_and(|m| m != id) {
                self.floor_for = None;
            }
            self.degrade = None;
            self.floor = None;
            self.backstop = None;
            let mut plan_def = None;
            if self.degrade_on && (!self.ok || self.floor_for.is_some()) {
                let p = if self.floor_for.is_some() {
                    super::degrade::Plan { step: super::degrade::Step::Floor, reason: "floor:panic".to_string(), def: Value::Null, settings: Value::Null }
                } else {
                    super::degrade::plan(def, &settings, &levels)
                };
                self.ok = true;
                // (a nearer map's copy can read the room's blocks past what it holds, e.g. Bowling's pins by index: a
                // panic there is caught and the floor takes over, state(); where a panic can't be caught, the page's
                // module, such a game is the floor's from the start)
                let p = if p.step == super::degrade::Step::Map && !super::degrade::CATCHES {
                    super::degrade::Plan { step: super::degrade::Step::Floor, reason: format!("floor:{}", p.reason), ..p }
                } else {
                    p
                };
                self.degrade = Some((p.reason.clone(), false));
                if p.step == super::degrade::Step::Floor {
                    self.room = None;
                    self.bots.clear();
                    self.books = Books::default();
                    self.data = None;
                    self.map_id = id.to_string();
                    let mut f = super::degrade::Floor::default();
                    f.roster(m, def);
                    self.floor = Some(f);
                    return;
                }
                // (the floor beside the copy: for a bot of a nearer map's copy with nothing to do, and for the state
                // after which this copy's think panicked, state())
                let mut f = super::degrade::Floor::default();
                f.roster(m, def);
                self.backstop = Some((f, vec![]));
                self.drive_idle = p.step == super::degrade::Step::Map;
                settings = p.settings;
                plan_def = Some(p.def);
            }
            let def = plan_def.as_ref().unwrap_or(def);
            self.room = Some(Room::new(def, &settings, &mut self.rng));
            // (room.ts takeMapGame: a private room on a map with its own game settings takes them with setRules, its
            // draws; only scope 2 plays such maps, s2.rs)
            if super::w3shared::truthy(&def["game"]) {
                let g = def["game"]["rules"].clone();
                self.room.as_mut().unwrap().set_rules(&g, &mut self.rng);
            }
            // (botBrainWorld.ts: the host's rules taken as the room's setRules does, when there are any)
            if settings["rules"].as_object().is_some_and(|r| !r.is_empty()) {
                self.room.as_mut().unwrap().set_rules(&settings["rules"], &mut self.rng);
            }
            self.map_id = def["id"].as_str().unwrap_or("").to_string();
            self.bots.clear();
            self.books = Books::default();
            let room = self.room.as_ref().unwrap();
            self.data = Some(prepared_for(room));
        } else if let (Some(room), true) = (self.room.as_mut(), m["settings"].is_object()) {
            // (botBrainWorld.ts calls setRules on every roster that carries settings: m.settings.rules ?? {})
            // (degrade.rs: on a host that asked, the rules the gate plays on the copy's map; the same value when it
            // plays them all)
            if self.degrade_on {
                let (kept, out) = super::degrade::keep_rules(&room.map.def, &m["settings"]["rules"], &levels);
                if !out.is_empty() && self.degrade.is_none() {
                    self.degrade = Some((format!("rules:{}", out.join(",")), false));
                }
                room.set_rules(&kept, &mut self.rng);
            } else {
                room.set_rules(&m["settings"]["rules"], &mut self.rng);
            }
        }
        if let Some(f) = self.floor.as_mut() {
            f.roster(m, &Value::Null);
            return;
        }
        if let Some((f, _)) = self.backstop.as_mut() {
            f.roster(m, &Value::Null);
        }
        let Some(room) = self.room.as_mut() else { return };
        // (host rules now, or a bot of a level the Rust brain doesn't have: the network brain from here)
        let mut now = room.settings.clone();
        now["rules"] = room.rules.clone();
        if !plays_any(&room.map.def, &now, &levels) {
            if self.degrade_on {
                // (a level the brain hasn't, or rules the copy's map has of its own that no longer play: the floor
                // from here, degrade.rs)
                if self.degrade.is_none() {
                    self.degrade = Some(("floor:roster".to_string(), false));
                }
                let mut f = super::degrade::Floor::default();
                f.roster(m, &room.map.def);
                self.floor = Some(f);
                self.room = None;
                self.bots.clear();
                self.data = None;
                return;
            }
            self.ok = false;
        }
        // (the roster's balls by id, the first place of each id kept, the last entry's values: a JavaScript Map)
        let mut want: Vec<(u8, &Value)> = vec![];
        for b in m["balls"].as_array().into_iter().flatten() {
            let id = b["id"].as_u64().unwrap_or(0) as u8;
            match want.iter_mut().find(|w| w.0 == id) {
                Some(w) => w.1 = b,
                None => want.push((id, b)),
            }
        }
        let mut i = 0;
        while i < room.players.len() {
            let p = &room.players[i];
            let w = want.iter().find(|w| w.0 == p.id).map(|w| w.1);
            // (a neutral map ball the room sends in its fields block, fields.rs: not on the roster, kept)
            if w.is_none() && p.team == 0 && room.b2.homes.iter().any(|h| h.0 == p.id) && room.fields.neutral.iter().any(|n| n.id == p.id) {
                i += 1;
                continue;
            }
            match w {
                Some(w) if w["bot"].is_string() == p.is_bot() => {
                    let team = w["team"].as_u64().unwrap_or(0) as u8;
                    if team != p.team {
                        let p = &mut room.players[i];
                        p.team = team;
                        if let Some(b) = p.body.as_mut() {
                            b.pw.team = team;
                        }
                    }
                    i += 1;
                }
                _ => {
                    let id = p.id;
                    // (room.mode?.left, before the ball goes; scope 2's s2.rs)
                    super::s2::left(&self.books, room, i);
                    room.remove_player(i, &mut self.rng);
                    self.bots.retain(|b| b.0 != id);
                    // (botHop.ts's last press is the Player's own, a WeakMap: a ball made again under this id has none)
                    self.books.w3.hops.retain(|h| h.0 != id);
                    self.books.s2b.forget(id);
                }
            }
        }
        for (id, w) in &want {
            let level = w["bot"].as_str().and_then(Level::parse);
            if room.pidx(*id).is_none() {
                room.add_player(*id, w["team"].as_u64().unwrap_or(0) as u8, w["name"].as_str().unwrap_or(""), level, &mut self.rng);
                room.b2.free_id = Some(*id);
                // (room.mode?.joined: a mode that sits a newcomer out pops it, a leave: pickSpawn again; scope 2's s2.rs)
                let i = room.players.len() - 1;
                // (a mode that puts a newcomer on a side of its own: Infection's zombies; scope 2's s2.rs)
                super::s2::join_team(&self.books, room, i);
                // (what spawn's mode.spawned and mode.joined keep in the copy's mode: Reach the goal's runs, an elimination
                // game's outs; tsoff-7)
                super::s2::joined_own(&mut self.books, room, i);
                if super::s2::joined(&self.books, room, i) {
                    room.players[i].alive = false;
                    let _ = room.pick_spawn(i, &mut self.rng);
                }
                if let Some(l) = level {
                    let bot = Bot::new(l);
                    // (what the other bots read of it, bot_route.rs W2Books: as the TypeScript's new Bot stands)
                    self.books.w2.note(*id, bot.pub_info());
                    self.bots.push((*id, bot));
                }
            }
            if let (Some(l), Some(i)) = (level, room.pidx(*id)) {
                room.players[i].level = Some(l);
                if let Some(b) = self.bots.iter_mut().find(|b| b.0 == *id) {
                    b.1.level = l;
                }
            }
        }
        // (botBrainWorld.ts roster: the copy takes the room's order, the roster's: the bots think in it, and the cap of
        // full thinks a tick, the team jobs and the claims follow it; a stable sort, balls the roster lacks last. Only
        // the order changes: World.bots, Ctx.bots and the books are by id)
        let at = |id: u8| want.iter().position(|w| w.0 == id).unwrap_or(usize::MAX);
        if room.players.windows(2).any(|p| at(p[0].id) > at(p[1].id)) {
            room.players.sort_by_key(|p| at(p.id));
        }
    }

    /// the degrade's reason, once a map, for the room's line and its counter (degrade.rs); None when the gate plays the
    /// game or the room has been told
    pub fn degrade_take(&mut self) -> Option<String> {
        match self.degrade.as_mut() {
            Some((why, told)) if !*told => {
                *told = true;
                Some(why.clone())
            }
            _ => None,
        }
    }

    /// a host's order after this room's brain panicked: a World with no copy for the map in play (degrade.rs floor)
    pub fn new_floor(seed: u32, map_id: &str) -> World {
        let mut w = World::new(seed);
        w.degrade_on = true;
        w.floor_for = Some(map_id.to_string());
        w
    }

    /// a state: the bots' keys. A degraded copy's think that panics (degrade.rs) costs the room that copy, not its
    /// bots: the floor from this state on, until the next map
    fn state(&mut self, d: &[u8]) -> Option<Vec<u8>> {
        if self.degrade.is_none() || self.floor.is_some() || !super::degrade::CATCHES {
            return self.state_in(d);
        }
        match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| self.state_in(d))) {
            Ok(a) => a,
            Err(_) => {
                self.floor = Some(self.backstop.take().map(|b| b.0).unwrap_or_default());
                self.room = None;
                self.bots.clear();
                self.data = None;
                self.books = Books::default();
                self.degrade = Some((super::degrade::PANIC_COPY.to_string(), false));
                self.state_in(d)
            }
        }
    }

    fn state_in(&mut self, d: &[u8]) -> Option<Vec<u8>> {
        let mut s = decode_state(d)?;
        if let Some(f) = self.floor.as_mut() {
            let keys = f.keys(&s, &mut self.rng);
            return Some(super::s2::encode_out(s.tick, &keys, &[], &[], None));
        }
        let room = self.room.as_mut()?;
        room.tick = s.tick as i64 + 1;
        room.phase = s.phase;
        room.phase_ends = s.phase_ends;
        room.score = s.score;
        room.flag_lock = s.flag_lock.unwrap_or(0);
        room.blocks = std::mem::take(&mut s.blocks);
        for &(i, st, u) in &s.feats {
            if let Some(f) = room.feat.get_mut(i) {
                f.s = st;
                f.u = u;
            }
        }
        room.carrier.clear();
        let t = s.tick as i64;
        let layered = room.map.is_layered();
        for b in &s.balls {
            let Some(pi) = room.pidx(b.id) else { continue };
            let p = &mut room.players[pi];
            p.alive = b.flags & 1 != 0;
            p.spare = b.flags & 2 != 0;
            p.air_z = if b.flags & 4 != 0 { 1.0 } else { 0.0 };
            p.carrying = b.carrying;
            if b.carrying >= 0 {
                let id = p.id;
                match room.carrier.iter_mut().find(|c| c.0 == b.carrying as usize) {
                    Some(c) => c.1 = id,
                    None => room.carrier.push((b.carrying as usize, id)),
                }
            }
            let p = &mut room.players[pi];
            p.keys = b.keys;
            p.portal_lock = b.portal_lock;
            p.shield_until = if b.shield != 0 { t + b.shield as i64 } else { 0 };
            p.portal_ready = if b.portal != 0 { t + b.portal as i64 } else { 0 };
            p.sling_ready = if b.sling != 0 { Some(t + b.sling as i64) } else { None };
            p.respawn_at = if b.respawn != 0 { t + b.respawn as i64 } else { 0 };
            p.pu = [0; NPU];
            for &(k, r) in &b.pu {
                if k < NPU {
                    p.pu[k] = t + r as i64;
                }
            }
            let phys_r = room.phys.ball_radius;
            if let Some(body) = p.body.as_mut() {
                // (powers.ts powerFlags + applyPowerFlags, keeping act, magnet, repel and carrier; fitBall's radius)
                let has = |name: &str| b.pu.iter().any(|&(k, _)| Some(k) == super::consts::pu_index(name));
                let (shrink, grow, light, bouncy) = (has("shrink"), has("grow"), has("light"), has("bouncy"));
                body.pw.scale = if shrink { POWER.shrink_scale } else if grow { POWER.grow_scale } else { 1.0 };
                body.pw.density = (if shrink { 1.0 / (POWER.shrink_scale * POWER.shrink_scale) } else { 1.0 }) * (if light { POWER.light_density } else { 1.0 });
                body.pw.accel = if light { POWER.light_accel } else { 1.0 };
                body.pw.bounce = if bouncy { POWER.bouncy_restitution } else { 0.0 };
                body.radius = phys_r * body.pw.scale;
                body.pw.frozen = if b.fz != 0 { b.fz as f64 } else if b.bf != 0 { 1.0 } else { 0.0 };
                body.pw.stun = b.st as f64;
                body.pw.action = b.flags & 8 != 0;
                body.x = b.x as f64;
                body.y = b.y as f64;
                body.vx = b.vx as f64;
                body.vy = b.vy as f64;
                // (a multi-layer map: the ball on its floor, as the room has it, botBrainWorld.ts setFloor; a map with
                // one layer keeps each ball as it is)
                if layered {
                    body.floor = b.fl;
                }
            }
        }
        // (scope 2: the blocks read once a state, before any bot thinks; first each ball's powerup state, every state, as
        // BrainWorld's powerFromState before the mode's block: before, every ball held no charges, rest, rope, Heavy left
        // or action powerup in the copy and its bots never used Dash, Blink, Oil, Jet, Sitter, Grapple or Heavy)
        if let Some(room) = self.room.as_mut() {
            super::s2_modes::power_in(room);
            super::fields::fields_in(room, s.tick as i64, &mut self.rng);
            super::s2::on_state(&mut self.books, room, s.tick, s.phase, s.phase_ends, &s.feats, &mut self.rng);
        }
        // (a mode's game whose field holds still this state: its bots don't think, BrainWorld's `held`)
        let held = super::s2::held(&self.books);
        let mut aims: Vec<(u8, u32)> = vec![];
        let mut keys: Vec<(u8, u32)> = vec![];
        let ok = self.ok;
        let room = self.room.as_ref()?;
        let data = self.data.as_mut()?;
        // (a big map: the fields this state's thinks may make between them, map.rs LITE_NEW_A_STATE)
        data.new_state();
        for pi in 0..room.players.len() {
            let p = &room.players[pi];
            if !p.is_bot() || p.team == 0 {
                continue;
            }
            let Some(bi) = self.bots.iter().position(|b| b.0 == p.id) else { continue };
            let live = ok && p.alive && p.body.is_some() && !held;
            let k = if live {
                // (the thinking bot borrowed in place while it thinks: the others, before and after it in the list, are
                // read through cx.bots and cx.bots_after; no 2 KB Bot moved out and back)
                let (before, rest) = self.bots.split_at_mut(bi);
                let ((id, bot), after) = rest.split_first_mut().unwrap();
                let id = *id;
                let k = {
                    let mut cx = Ctx { room, data, books: &mut self.books, rng: &mut self.rng, bots: before, bots_after: after };
                    let k = bot.think(&mut cx, pi);
                    // (what BrainWorld adds after a think: abilities, item keys; scope 2's s2.rs)
                    super::s2::after_think(bot, &mut cx, pi, k as i64) as u32
                };
                self.books.w2.note(id, bot.pub_info());
                k
            } else {
                0
            };
            keys.push((p.id, k));
            // (the aim it holds, for the keys' tail: abilities)
            if live {
                let a = super::s2::aim_after(&self.books, room, pi);
                if a != 0 {
                    aims.push((p.id, a));
                }
            }
        }
        // (degrade.rs step 2: a bot of the nearer map's copy with nothing to do never stands for good)
        if let (Some((f, idle)), true) = (self.backstop.as_mut(), self.drive_idle) {
            let fk = f.keys(&s, &mut self.rng);
            for (id, k) in keys.iter_mut() {
                let Some(b) = s.balls.iter().find(|b| b.id == *id) else { continue };
                let i = match idle.iter().position(|e| e.0 == *id) {
                    Some(i) => i,
                    None => {
                        idle.push((*id, b.x, b.y, s.tick, 0));
                        idle.len() - 1
                    }
                };
                let e = &mut idle[i];
                let playing = matches!(s.phase, Phase::Playing | Phase::Overtime) && b.flags & 1 != 0;
                if !playing {
                    *e = (*id, b.x, b.y, s.tick, 0);
                } else if s.tick < e.4 {
                    if *k == 0 {
                        *k = fk.iter().find(|x| x.0 == *id).map_or(0, |x| x.1);
                    }
                    (e.1, e.2, e.3) = (b.x, b.y, s.tick);
                } else if (b.x - e.1).abs() + (b.y - e.2).abs() > 0.35 {
                    (e.1, e.2, e.3) = (b.x, b.y, s.tick);
                } else if *k == 0 && s.tick.wrapping_sub(e.3) >= super::degrade::IDLE {
                    e.4 = s.tick + super::degrade::DRIVE;
                    *k = fk.iter().find(|x| x.0 == *id).map_or(0, |x| x.1);
                }
            }
        }
        // (Eggball and Frisbee: the holder bot's pass after every bot's keys, as the room decides it; s2.rs)
        let passes = super::s2::passes(&mut self.books, room, data, &mut self.rng, &self.bots);
        // (the mode's own output after every bot's keys: room.mode?.brainOut, s2.rs)
        let out = super::s2::brain_out(&mut self.books, room, data, &mut self.rng, &self.bots);
        Some(super::s2::encode_out(s.tick, &keys, &passes, &aims, out.as_deref()))
    }
}

/// whether the Rust brain plays this game: scope 1 (plays) or scope 2 (s2::plays2); the host's physics and timers come
/// into the copy with Room::set_rules
pub fn plays_any(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    plays_flag(def, settings, levels) || super::s2::plays2(def, settings, levels)
}

/// a state message (botBrainWire.ts decodeState: the base and the flag lock; the rest of the blocks kept raw)
pub struct StateMsg {
    pub tick: u32,
    pub phase: Phase,
    pub phase_ends: i64,
    pub score: [i32; 2],
    pub balls: Vec<BallMsg>,
    pub feats: Vec<(usize, i32, i64)>,
    pub flag_lock: Option<i64>,
    /// block kinds after the base (a game the Rust brain doesn't play has some)
    pub blocks: Vec<u8>,
}
pub struct BallMsg {
    pub id: u8,
    pub flags: u8,
    pub carrying: i32,
    pub x: f32,
    pub y: f32,
    pub vx: f32,
    pub vy: f32,
    pub keys: u32,
    pub portal_lock: i32,
    pub shield: u16,
    pub portal: u16,
    pub sling: u16,
    pub respawn: u16,
    pub pu: Vec<(usize, u16)>,
    pub bf: u8,
    pub fl: u8,
    pub fz: u16,
    pub st: u16,
}

pub fn decode_state(b: &[u8]) -> Option<StateMsg> {
    if b.len() < 15 || b[0] != 1 {
        return None;
    }
    let u16_ = |o: usize| -> Option<u16> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?)) };
    let i16_ = |o: usize| -> Option<i16> { Some(i16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?)) };
    let u32_ = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let i32_ = |o: usize| -> Option<i32> { Some(i32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let f32_ = |o: usize| -> Option<f32> { Some(f32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let tick = u32_(1)?;
    let phase = *PHASES.get(b[5] as usize).unwrap_or(&Phase::Playing);
    let phase_ends = tick as i64 + i32_(6)? as i64;
    let score = [i16_(10)? as i32, i16_(12)? as i32];
    let n = b[14] as usize;
    let mut o = 15;
    let mut balls = vec![];
    for _ in 0..n {
        let mask = u32_(o + 32)?;
        let mut m = BallMsg {
            id: *b.get(o)?,
            flags: *b.get(o + 1)?,
            carrying: i16_(o + 2)? as i32,
            x: f32_(o + 4)?,
            y: f32_(o + 8)?,
            vx: f32_(o + 12)?,
            vy: f32_(o + 16)?,
            keys: u16_(o + 20)? as u32,
            portal_lock: i16_(o + 22)? as i32,
            shield: u16_(o + 24)?,
            portal: u16_(o + 26)?,
            sling: u16_(o + 28)?,
            respawn: u16_(o + 30)?,
            pu: vec![],
            bf: *b.get(o + 36)?,
            fl: *b.get(o + 37)?,
            fz: u16_(o + 38)?,
            st: u16_(o + 40)?,
        };
        o += 42;
        for i in 0..32 {
            if mask & (1 << i) != 0 {
                m.pu.push((i, u16_(o)?));
                o += 2;
            }
        }
        balls.push(m);
    }
    let nf = u16_(o)? as usize;
    o += 2;
    let mut feats = vec![];
    for _ in 0..nf {
        feats.push((u16_(o)? as usize, *b.get(o + 2)? as i8 as i32, tick as i64 + i32_(o + 3)? as i64));
        o += 7;
    }
    let mut flag_lock = None;
    let mut blocks = vec![];
    while o < b.len() {
        let k = b[o];
        if k == 6 && flag_lock.is_none() && o + 3 <= b.len() {
            flag_lock = Some(tick as i64 + u16_(o + 1)? as i64);
            o += 3;
            continue;
        }
        let _ = k;
        blocks.extend_from_slice(&b[o..]);
        break;
    }
    // (botBrainWire.ts decodeState: the blocks in any order, each once; the lock comes after a gravity map's block, so a
    // lock later in the tail is the state's too)
    if flag_lock.is_none() {
        flag_lock = super::s2_modes::blocks_tail(&blocks).lock.map(|l| tick as i64 + l as i64);
    }
    Some(StateMsg { tick, phase, phase_ends, score, balls, feats, flag_lock, blocks })
}

/// botBrainWire.ts encodeKeys (no passes, no mode output)
pub fn encode_keys(tick: u32, keys: &[(u8, u32)]) -> Vec<u8> {
    let mut out = Vec::with_capacity(6 + keys.len() * 3);
    out.push(2);
    out.extend_from_slice(&tick.to_le_bytes());
    out.push(keys.len() as u8);
    for &(id, k) in keys {
        out.push(id);
        out.extend_from_slice(&((k & 0xffff) as u16).to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    /// (batch 6 merge) combinations of brain-props', brain-rest's and brain-abil's widenings that no recording proves
    #[test]
    fn merge_unproven_combinations() {
        let t = || serde_json::json!(["#######", "#.....#", "#.....#", "#######"]);
        let flag = |extra: serde_json::Value| {
            let mut d = serde_json::json!({ "id": "m", "mode": "ctf", "tiles": t() });
            for (k, v) in extra.as_object().unwrap() {
                d[k] = v.clone();
            }
            d
        };
        let none = serde_json::json!({});
        let hop = serde_json::json!({ "rules": { "jump": 1 } });
        let abr = serde_json::json!({ "rules": { "abilities": 6 } });
        let pad = serde_json::json!({ "kind": "item", "x": 1.5, "y": 1.5 });
        let spring = serde_json::json!({ "kind": "spring", "x": 3.5, "y": 1.5 });
        let crate_ = serde_json::json!({ "contraptions": [{ "id": "c", "kind": "crate", "x": 2.5, "y": 2.5, "angle": 0 }] });
        let layer = serde_json::json!({ "layers": [{ "tiles": t() }] });
        // (each widening alone: not refused here)
        assert!(!merge_unproven(&flag(serde_json::json!({ "objects": [pad.clone(), spring.clone()] })), &none, true));
        assert!(!merge_unproven(&flag(serde_json::json!({})), &hop, true));
        assert!(!merge_unproven(&flag(layer.clone()), &abr, true));
        // (two sets' together: refused, but in a flag game of its own (tsoff-7b's recordings))
        assert!(merge_unproven(&flag(serde_json::json!({ "objects": [pad.clone(), spring.clone()] })), &hop, false));
        assert!(!merge_unproven(&flag(serde_json::json!({ "objects": [pad.clone(), spring.clone()] })), &hop, true));
        assert!(merge_unproven(&flag(layer.clone()), &serde_json::json!({ "rules": { "jump": 1, "abilities": 6 } }), false));
        assert!(!merge_unproven(&flag(layer.clone()), &serde_json::json!({ "rules": { "jump": 1, "abilities": 6 } }), true));
        let mut lp = flag(layer.clone());
        lp["objects"] = serde_json::json!([pad.clone()]);
        assert!(merge_unproven(&lp, &hop, false));
        assert!(!merge_unproven(&lp, &hop, true));
        assert!(super::super::s2_mini_props::flag_props(&flag(crate_.clone())));
        assert!(!merge_unproven(&flag(crate_.clone()), &hop, true));
        assert!(!merge_unproven(&flag(crate_.clone()), &abr, true));
        let mut lc = flag(crate_.clone());
        lc["layers"] = layer["layers"].clone();
        assert!(!merge_unproven(&lc, &abr, true));
        assert!(plays_any(&lc, &serde_json::json!({ "rules": { "abilities": 6, "jump": 1, "sling": 2, "spares": 3 } }), &["expert"]));
        // (props in a game not of its own: the props branch never runs, plays() refuses them as before)
        assert!(!merge_unproven(&lc, &abr, false));
        let mut lg = lc.clone();
        lg["gravity"] = Value::from(11.0);
        assert!(!merge_unproven(&lg, &none, true));
        assert!(!merge_unproven(&lg, &none, false));
        // (the map game's own Jump counts as the host's: rules_now)
        let mut own_game = flag(serde_json::json!({ "objects": [pad.clone(), spring.clone()] }));
        own_game["game"] = serde_json::json!({ "rules": { "boost": 1 } });
        assert!(merge_unproven(&own_game, &none, false));
        // (map balls or a layer's hazards with abilities or item pads on a top-down layered map: refused by batch 7b,
        // lifted by tsoff-7b's recordings of them together)
        let ball = serde_json::json!({ "kind": "ball", "x": 2.5, "y": 1.5, "params": { "team": 0 } });
        let mut lb = flag(layer.clone());
        lb["objects"] = serde_json::json!([ball.clone()]);
        assert!(!merge_unproven(&lb, &none, true));
        assert!(!merge_unproven(&lb, &abr, true));
        let mut lbp = lb.clone();
        lbp["objects"] = serde_json::json!([ball.clone(), pad.clone()]);
        assert!(!merge_unproven(&lbp, &none, true));
        assert!(!merge_unproven(&flag(serde_json::json!({ "objects": [ball, pad.clone()] })), &abr, true));
        let mut lh = flag(layer.clone());
        lh["layers"][0]["tiles"] = serde_json::json!(["#######", "#..÷..#", "#.....#", "#######"]);
        assert!(!merge_unproven(&lh, &none, true));
        assert!(!merge_unproven(&lh, &abr, true));
        let mut lt = flag(layer.clone());
        lt["traps"] = serde_json::json!({ "spikeUp": 30 });
        assert!(!merge_unproven(&lt, &abr, true) && !merge_unproven(&lt, &abr, false));
        let mut lo = flag(layer);
        lo["objects"] = serde_json::json!([{ "kind": "saw", "x": 2.5, "y": 1.5 }, pad]);
        assert!(!merge_unproven(&lo, &none, true));
        assert!(!merge_unproven(&flag(serde_json::json!({ "tiles": ["#######", "#..÷..#", "#.....#", "#######"] })), &abr, true));
    }

    fn roster(map: Value, rules: Value, bot: &str) -> String {
        serde_json::json!({ "t": "roster", "map": map, "settings": { "rules": rules }, "balls": [{ "id": 1, "team": 1, "name": "a", "bot": bot }] }).to_string()
    }

    /// roster_plays answers as the roster's own test (plays_any): flag and Knockout maps, host rules the copy takes
    /// (physics sliders: Room::set_rules) and one it does not (Jump)
    #[test]
    fn roster_plays_scope2() {
        let flag = serde_json::json!({ "id": "f", "mode": "ctf", "tiles": ["#####", "#. .#", "#####"] });
        let knock = serde_json::json!({ "id": "k", "mode": "knock", "tiles": ["#####", "#. .#", "#####"] });
        assert!(roster_plays(&roster(flag.clone(), serde_json::json!({}), "expert")));
        assert!(roster_plays(&roster(flag.clone(), serde_json::json!({ "jump": 1, "jumpHeight": 200, "boost": 1 }), "expert")));
        assert!(!roster_plays(&roster(flag.clone(), serde_json::json!({ "notARule": 1 }), "expert")));
        assert!(roster_plays(&roster(flag, serde_json::json!({ "bounce": 120 }), "expert")));
        assert!(roster_plays(&roster(knock.clone(), serde_json::json!({}), "elite")));
        assert!(roster_plays(&roster(knock.clone(), serde_json::json!({ "knockTeams": 1, "knockWins": 3 }), "elite")));
        assert!(roster_plays(&roster(knock.clone(), serde_json::json!({ "topSpeed": 120 }), "elite")));
        assert!(roster_plays(&roster(knock.clone(), serde_json::json!({ "puRespawn": 20 }), "elite")));
        assert!(roster_plays(&roster(knock.clone(), serde_json::json!({}), "rookie")));
        assert!(!roster_plays(&roster(knock.clone(), serde_json::json!({}), "master")));
        let no_map = serde_json::json!({ "t": "roster", "balls": [] }).to_string();
        assert!(!roster_plays(&no_map));
    }

    /// plays_flag() on a flag map with its own settings (B1a), each played as its recordings prove; plays() itself, which
    /// the mini-games ask, keeps refusing them; a goal of {} is Reach the goal's; a layer's rotating orbs stay refused
    /// a mode's map read as a flag map (plays_mode) refuses what batch 3 proved on flag games only; a Knockout map
    /// (s2b.rs plays) takes the free objects its recordings prove, a gravity one only grav-knock-objs' kinds
    #[test]
    fn plays_mode_and_knock_objects() {
        let t = || serde_json::json!(["#####", "#. .#", "#####"]);
        let s = serde_json::json!({});
        let flag = serde_json::json!({ "id": "f", "mode": "ctf", "tiles": t() });
        assert!(plays_mode(&flag, &s, &["elite"]));
        let mut ab = flag.clone();
        ab["abilities"] = serde_json::json!({ "set": "grapple+arrows" });
        assert!(plays(&ab, &s, &["elite"]));
        assert!(!plays_mode(&ab, &s, &["elite"]));
        let mut saw = flag.clone();
        saw["objects"] = serde_json::json!([{ "kind": "saw", "x": 2.5, "y": 1.5 }]);
        assert!(!plays_mode(&saw, &s, &["elite"]));
        // (item pads off, since tsoff-7: s2_rules.rs MODE_RULES; the abilities' rules stay refused)
        assert!(plays_mode(&flag, &serde_json::json!({ "rules": { "items": 0 } }), &["elite"]));
        assert!(!plays_mode(&flag, &serde_json::json!({ "rules": { "abRope": 2 } }), &["elite"]));
        let knock = |grav: f64, kind: &str| serde_json::json!({ "id": "k", "mode": "knock", "tiles": t(), "gravity": grav, "objects": [{ "kind": kind, "x": 2.5, "y": 1.5 }] });
        assert!(super::super::s2b::plays(&knock(0.0, "band")));
        assert!(super::super::s2b::plays(&knock(0.0, "cannon")));
        assert!(super::super::s2b::plays(&knock(0.0, "saw")));
        assert!(!super::super::s2b::plays(&knock(0.0, "notAKind")));
        assert!(super::super::s2b::plays(&knock(1.0, "fan")));
        assert!(super::super::s2b::plays(&knock(1.0, "water")));
        // (B1b part 3's widenings: plays() takes them on a flag map, plays_mode keeps refusing them; batch 4)
        let wid = |k: &str, v: Value| {
            let mut d = flag.clone();
            d[k] = v;
            d
        };
        for (k, v) in [
            ("shapes", serde_json::json!({ "1,1": "pillar2:0:rubber" })),
            ("drawn", serde_json::json!([{ "pts": [[1, 1], [2, 1]] }])),
            ("objects", serde_json::json!([{ "kind": "spring", "x": 2.5, "y": 1.5 }])),
            ("objects", serde_json::json!([{ "kind": "tilt", "x": 2.5, "y": 1.5 }])),
            ("tiles", serde_json::json!(["#####", "#.V.#", "#####"])),
        ] {
            let d = wid(k, v);
            assert!(plays(&d, &s, &["elite"]), "{k}");
            assert!(!plays_mode(&d, &s, &["elite"]), "{k}");
        }
        let mut lob = wid("layers", serde_json::json!([{ "tiles": t() }]));
        assert!(plays_mode(&lob, &s, &["elite"]));
        lob["objects"] = serde_json::json!([{ "kind": "sign", "x": 2.5, "y": 1.5, "layer": 1 }]);
        assert!(plays(&lob, &s, &["elite"]));
        assert!(!plays_mode(&lob, &s, &["elite"]));
        let mut gob = wid("objects", serde_json::json!([{ "kind": "sign", "x": 2.5, "y": 1.5 }]));
        assert!(plays_mode(&gob, &s, &["elite"]));
        gob["gravity"] = Value::from(1.0);
        assert!(plays(&gob, &s, &["elite"]));
        assert!(!plays_mode(&gob, &s, &["elite"]));
        let mut mov = knock(0.0, "block");
        mov["objects"][0]["params"] = serde_json::json!({ "mov": 1 });
        assert!(super::super::s2b::plays(&mov));
        mov["gravity"] = Value::from(1.0);
        assert!(super::super::s2b::plays(&mov));
    }

    /// brain-last: Knockout on a side-view layered map (layers of tiles only, no pieces, hazard tiles or free objects);
    /// map balls on a flag game of its own (plays_flag), never plays() or a mode's map; the copy's map balls at home
    #[test]
    fn knock_layers_and_map_balls() {
        let t = || serde_json::json!(["#######", "#.r.b.#", "#.....#", "#######"]);
        let s = serde_json::json!({});
        let lk = serde_json::json!({ "id": "lk", "mode": "knock", "gravity": 11, "tiles": t(), "layers": [{ "kind": "floor", "name": "Back", "tiles": t() }] });
        assert!(super::super::s2b::plays(&lk));
        let mut haz = lk.clone();
        haz["layers"][0]["tiles"] = serde_json::json!(["#######", "#.r.b.#", "#..÷..#", "#######"]);
        assert!(super::super::s2b::plays(&haz));
        let mut more = lk.clone();
        more["layers"][0]["traps"] = serde_json::json!([{ "x": 2, "y": 2 }]);
        assert!(super::super::s2b::plays(&more));
        let mut objs = lk.clone();
        objs["objects"] = serde_json::json!([{ "kind": "sign", "x": 2.5, "y": 2.5 }]);
        assert!(super::super::s2b::plays(&objs));
        let ball = |team: u8| serde_json::json!({ "kind": "ball", "x": 3.5, "y": 2.5, "params": { "team": team } });
        let flag = serde_json::json!({ "id": "mb", "mode": "ctf", "tiles": t(), "objects": [ball(0), ball(1), { "kind": "spike", "x": 5.5, "y": 2.5 }] });
        assert!(plays_flag(&flag, &s, &["expert"]));
        assert!(!plays(&flag, &s, &["expert"]));
        assert!(!plays_mode(&flag, &s, &["expert"]));
        let mut bad = flag.clone();
        bad["objects"][2]["kind"] = Value::from("notAKind");
        assert!(!plays_flag(&bad, &s, &["expert"]));
        let mut rng = Rng::new(7);
        let room = Room::new(&flag, &s, &mut rng);
        assert_eq!(room.players.iter().map(|p| (p.id, p.team, p.spare)).collect::<Vec<_>>(), vec![(1, 0, true), (2, 1, true)]);
        assert!(room.players[0].body.as_ref().is_some_and(|b| (b.x, b.y) == (3.5, 2.5)) && room.players[1].body.is_some());
        assert_eq!(room.b2.homes.iter().map(|h| h.0).collect::<Vec<_>>(), vec![1, 2]);
    }

    #[test]
    fn plays_settings() {
        let t = || serde_json::json!(["#####", "#. .#", "#####"]);
        let s = serde_json::json!({});
        let with = |k: &str, v: Value| {
            let mut d = serde_json::json!({ "id": "s", "mode": "ctf", "tiles": t() });
            d[k] = v;
            d
        };
        assert!(plays_flag(&with("jump", Value::Bool(true)), &s, &["expert"]));
        assert!(!plays(&with("jump", Value::Bool(true)), &s, &["expert"]));
        assert!(!plays_flag(&with("goal", serde_json::json!({})), &s, &["expert"]));
        let lay = serde_json::json!({ "id": "l", "mode": "ctf", "tiles": t(), "layers": [{ "tiles": t(), "puRotate": { "2,1": 5 } }] });
        assert!(plays_flag(&lay, &s, &["elite"]));
        assert!(!plays(&lay, &s, &["elite"]));
        assert!(plays_flag(&with("boost", Value::Bool(true)), &s, &["elite"]));
        assert!(plays_flag(&with("puRotate", serde_json::json!({ "2,1": 5 })), &s, &["expert"]));
        assert!(plays_flag(&with("script", serde_json::json!("on start {\n  say(\"hi\")\n}")), &s, &["expert"]));
        // (the map's own game: its rules unless the host's replace them)
        assert!(plays_flag(&with("game", serde_json::json!({ "timeLimitMin": 4, "rules": { "bounce": 150 } })), &s, &["expert"]));
        assert!(!plays(&with("game", serde_json::json!({ "rules": { "bounce": 150 } })), &s, &["expert"]));
        let myst = with("game", serde_json::json!({ "rules": { "jump": 1 } }));
        assert!(plays_flag(&myst, &s, &["expert"]));
        // (the host's Jump, Jump height and Boost: a mode's map too since tsoff-7, s2_rules.rs MODE_RULES; Paint's teams not)
        assert!(plays_mode(&with("tiles", t()), &serde_json::json!({ "rules": { "jump": 1 } }), &["expert"]));
        assert!(!plays_mode(&with("tiles", t()), &serde_json::json!({ "rules": { "miniTeams": 4 } }), &["expert"]));
        assert!(plays_flag(&myst, &serde_json::json!({ "rules": { "topSpeed": 120 } }), &["expert"]));
        assert_eq!(rules_now(&myst, &s), serde_json::json!({ "jump": 1 }));
        assert_eq!(rules_now(&with("game", serde_json::json!({ "bots": false })), &s), serde_json::json!({}));
    }

    /// a rotating orb's kind as puRotate.ts rotKind gives it (rot 300 ticks, feature index 0: the first step at tick 0)
    #[test]
    fn mars_tiles() {
        // (a rally ball tile on a flag map: a Mars ball, and an egg spot; a flag game of its own plays them on any map,
        // layers and gravity too; a mode's map read as a flag map (plays) keeps them out, tsoff-7b)
        let s = serde_json::json!({});
        let flat = serde_json::json!({ "id": "q", "mode": "nf", "tiles": ["######", "#.Q.Y#", "######"] });
        assert!(plays_flag(&flat, &s, &["regular"]));
        assert!(plays_flag(&flat, &s, &["trainee"]));
        assert!(!plays(&flat, &s, &["regular"]));
        let mut grav = flat.clone();
        grav["gravity"] = serde_json::json!(10);
        assert!(plays_flag(&grav, &s, &["elite"]));
        let mut lay = flat.clone();
        lay["layers"] = serde_json::json!([{ "kind": "floor", "name": "Up", "tiles": ["######", "#....#", "######"] }]);
        assert!(plays_flag(&lay, &s, &["elite"]));
        let mut egg = flat.clone();
        egg["tiles"] = serde_json::json!(["######", "#.e.Y#", "######"]);
        assert!(plays_flag(&egg, &s, &["elite"]) && !plays(&egg, &s, &["elite"]));
        // (a map's props list: refused, bot-brain-rs-test's REFUSED game)
        let mut props = flat.clone();
        props["props"] = serde_json::json!([{ "id": "p", "kind": "crate", "x": 2.5, "y": 1.5 }]);
        assert!(!plays_flag(&props, &s, &["elite"]));
    }

    #[test]
    fn rot_kind_steps() {
        let def = serde_json::json!({ "id": "r", "mode": "ctf", "tiles": ["#####", "#.%.#", "#####"], "puRotate": { "2,1": 5 }, "puPick": { "2,1": ["grip", "dash", "swap"] } });
        let mut rng = Rng::new(1);
        let mut room = Room::new(&def, &serde_json::json!({}), &mut rng);
        let fi = room.map.features.iter().position(|f| f.kind == FeatType::Powerup).unwrap();
        let rot = room.map.features[fi].rot.unwrap();
        assert_eq!(rot, 300.0);
        let off = (fi as f64 * 7919.0) % rot;
        let at = |room: &mut Room, t: i64| {
            room.tick = t;
            room.rot_kind(fi).map(|k| super::super::consts::POWERUPS[k])
        };
        // (swap isn't allowed by default: grip and dash turn)
        let first = floor(off / rot) as usize % 2;
        assert_eq!(at(&mut room, 0), Some(["grip", "dash"][first]));
        assert_eq!(at(&mut room, (rot - off) as i64), Some(["grip", "dash"][(first + 1) % 2]));
        room.feat[fi].s = 1;
        assert_eq!(super::super::bot_plays_w1::orb_kind(&room, fi), Some(["grip", "dash"][(first + 1) % 2]));
    }

    /// a map script that compiles puts the unwired gates in gateButtons with no buttons (mapScriptRoom.ts)
    #[test]
    fn script_gates() {
        let tiles = serde_json::json!(["#######", "#.g.x.#", "#######"]);
        let mut rng = Rng::new(1);
        let plain = Room::new(&serde_json::json!({ "id": "a", "tiles": tiles }), &serde_json::json!({}), &mut rng);
        let scripted = Room::new(&serde_json::json!({ "id": "b", "tiles": tiles, "script": "on start {\n  say(\"hi\")\n}" }), &serde_json::json!({}), &mut rng);
        let broken = Room::new(&serde_json::json!({ "id": "c", "tiles": tiles, "script": "on start {\n  say(\n}" }), &serde_json::json!({}), &mut rng);
        assert!(plain.gate_buttons.is_empty());
        assert_eq!(scripted.gate_buttons.len(), 1);
        assert!(scripted.gate_buttons[0].1.is_empty());
        assert!(broken.gate_buttons.is_empty());
    }

    /// plays() on multi-layer maps: a flag map whose layers carry tiles, wall pieces or drawn walls is played; a layer's
    /// movable shape or hazard tiles, and a layered gravity map, are not (the network brain plays those)
    #[test]
    fn plays_layers() {
        let t = || serde_json::json!(["#####", "#. .#", "#####"]);
        let flag = |layer: Value, grav: f64| serde_json::json!({ "id": "l", "mode": "ctf", "tiles": t(), "gravity": grav, "layers": [layer] });
        let s = serde_json::json!({});
        assert!(plays(&flag(serde_json::json!({ "tiles": t() }), 0.0), &s, &["expert"]));
        assert!(plays(&serde_json::json!({ "id": "l", "mode": "nf", "tiles": t(), "layers": [{ "tiles": t() }] }), &s, &["rookie"]));
        assert!(plays(&flag(serde_json::json!({ "tiles": t(), "shapes": { "1,1": "pillar2:0:rubber" } }), 0.0), &s, &["expert"]));
        assert!(plays(&flag(serde_json::json!({ "tiles": t(), "drawn": [{ "pts": [[1, 1], [2, 1]] }] }), 0.0), &s, &["expert"]));
        assert!(!plays(&flag(serde_json::json!({ "tiles": t(), "drawn": [{ "pts": [[1, 1], [3, 1], [3, 2], [1, 2]], "closed": true, "mov": 1 }] }), 0.0), &s, &["expert"]));
        assert!(!plays(&flag(serde_json::json!({ "tiles": ["#####", "#.Q.#", "#####"] }), 0.0), &s, &["expert"]));
        assert!(!plays(&flag(serde_json::json!({ "tiles": t() }), 1.0), &s, &["expert"]));
        assert!(plays(&serde_json::json!({ "id": "g", "mode": "ctf", "tiles": t(), "gravity": 1.0 }), &s, &["expert"]));
    }

    /// the neutral flag's lock wherever it comes in the blocks (botBrainWire.ts decodeState): a gravity map's room sends
    /// its gravity block first and the lock after it (botBrainLink.ts, brain.rs lock_block)
    #[test]
    fn state_lock_after_grav() {
        let state = |tail: &[u8]| {
            let mut b = vec![1u8];
            b.extend_from_slice(&1000u32.to_le_bytes());
            b.push(0);
            b.extend_from_slice(&0i32.to_le_bytes());
            b.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0]);
            b.extend_from_slice(tail);
            b
        };
        let grav = [4u8, 0];
        let lock = [6u8, 44, 1];
        let s = decode_state(&state(&[&grav[..], &lock[..]].concat())).unwrap();
        assert_eq!(s.flag_lock, Some(1300));
        assert!(super::super::s2_modes::blocks_tail(&s.blocks).grav.is_some());
        let s = decode_state(&state(&[&lock[..], &grav[..]].concat())).unwrap();
        assert_eq!(s.flag_lock, Some(1300));
        assert!(super::super::s2_modes::blocks_tail(&s.blocks).grav.is_some());
        assert_eq!(decode_state(&state(&grav)).unwrap().flag_lock, None);
    }

    /// (brain-boss-leave) Dungeon.spawnAt in the copy (dungeon.ts:266): while the run is on, a pop on a leave and a
    /// newcomer's spawn take the party room's start and draw nothing; before the run the room's own pick draws (two on a
    /// side-view map: the spawn's roll and its jitter)
    #[test]
    fn dungeon_spawn_at_draws_nothing() {
        let def = serde_json::json!({ "id": "t-boss", "mode": "mini", "mini": "bossfight", "gravity": 1, "tiles": ["############", "#..........#", "#..........#", "#.r........#", "############"] });
        let mut rng = Rng::new(1);
        let mut room = Room::new(&def, &serde_json::json!({}), &mut rng);
        room.phase = Phase::Playing;
        for id in 1..=3 {
            room.add_player(id, 1, "p", None, &mut rng);
        }
        let d0 = rng.draws;
        room.remove_player(room.pidx(3).unwrap(), &mut rng);
        assert_eq!(rng.draws - d0, 2, "before the run: the room's pick");
        let mut books = super::super::s2_m3::M3Books::default();
        let blk = br#"{"s":{"data":{}},"x":{"r":0}}"#;
        let mut tail = vec![2u8];
        tail.extend_from_slice(&(blk.len() as u32).to_le_bytes());
        tail.extend_from_slice(blk);
        super::super::s2_m3::state_in(&mut books, &mut room, &tail, 10, Phase::Playing, 0, &[], &mut rng);
        let st = room.mode_start.expect("the run is on: spawnAt's start");
        let sp = room.map.spawns_of(1).unwrap()[0];
        assert_eq!(st, (room.map.features[sp].cx, room.map.features[sp].cy));
        let d0 = rng.draws;
        room.remove_player(room.pidx(2).unwrap(), &mut rng);
        room.add_player(4, 1, "p", None, &mut rng);
        assert_eq!(rng.draws, d0, "the run on: no draw on a leave or a join");
        assert!(room.players[room.pidx(4).unwrap()].body.is_some(), "spawned");
    }
}
