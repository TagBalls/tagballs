//! M3's part of scope 2, as the shared hooks reach it (s2.rs calls these): the mini-games of minis/groupK.ts (Knockout
//! as a mini, s2_mini_k.rs), groupL.ts (Heavyweights, s2_mini_l.rs) and groupM.ts (Skate rink, s2_mini_m.rs) in the
//! brain's copy, the way BrainWorld (botBrainWorld.ts) runs a mini-game around the bots' thinks: the mode's block into
//! the game once a state (modeFromState: Mini.brainIn), the countdown's end (Mini.start: brainStart), the held rule,
//! the game's botKeys in decide, a newcomer sitting a round out (Mini.joined).
//! `MiniBase` is minis/base.ts's own part of brainIn, start and joined (M1 owns the shared mini plumbing, s2_mini.rs:
//! when that lands with the same, these games switch to it).
use std::cell::RefCell;

use serde_json::Value;

use super::bot::Skill;
use super::rng::Rng;
use super::s2_mini_dg::Dg;
use super::s2_mini_k::KnockMini;
use super::s2_mini_l::Hw;
use super::world::{Phase, Room};

/// minis/base.ts Mini: the part of its state the brain's copy keeps for every game (state(), brainIn, start)
#[derive(Default, Clone, Debug)]
pub struct MiniBase {
    /// setup() has run (prepare)
    pub prepared: bool,
    /// the round is set up (from the countdown to the end)
    pub on: bool,
    /// who is out this round, in the order they went (elimination games)
    pub outs: Vec<i64>,
    /// brainPhase ('' at first: None)
    brain_phase: Option<Phase>,
}

/// what Mini.brainIn's first part asks of the game: a fresh round (brainRound), its setup (prepare)
pub struct BrainIn {
    pub fresh: bool,
    pub setup: bool,
}

impl MiniBase {
    /// Mini.brainIn up to the game's own fields (minis/base.ts:300-320): the fresh-round rule (brainPhase: the room
    /// went back to the countdown or the warmup), prepare (setup once), then the round as the state has it (on, outs).
    /// The game runs its brainRound (if fresh) and setup (if setup) in that order, then its fromData and extraIn.
    /// `ph`: the copy's phase (the state's, before the countdown's end)
    pub fn brain_in(&mut self, ph: Phase, m: &Value) -> BrainIn {
        let still = |p: Option<Phase>| matches!(p, Some(Phase::Countdown) | Some(Phase::Warmup));
        let fresh = matches!(ph, Phase::Countdown | Phase::Warmup) && self.brain_phase != Some(ph) && !still(self.brain_phase);
        self.brain_phase = Some(ph);
        let setup = !self.prepared;
        self.prepared = true;
        // (on from the countdown till the next reset: a state with anything in it, or past the warmup)
        let has = |k: &str| !m.is_null() && !m[k].is_null();
        self.on = m.is_object() && (has("hud") || has("mine") || has("pts") || has("out") || has("data") || ph != Phase::Warmup);
        self.outs = m["out"].as_array().map_or(vec![], |a| a.iter().map(|v| v.as_f64().unwrap_or(f64::NAN) as i64).collect());
        if fresh {
            cov(0);
        }
        if setup {
            cov(1);
        }
        BrainIn { fresh, setup }
    }
    /// Mini.start's own part (brainStart): prepare (setup if not yet: the returned bool), on. (Its clock for a Party or
    /// public game goes into the copy's phaseEnds, which no bot of these games reads and the next state sets again.)
    pub fn start(&mut self) -> bool {
        let setup = !self.prepared;
        self.prepared = true;
        self.on = true;
        cov(3);
        if setup {
            cov(2);
        }
        setup
    }
    /// inRound
    pub fn in_round(&self, id: u8) -> bool {
        !self.outs.contains(&(id as i64))
    }
}

/// (checks) how often each branch of M3's games ran, for m3_check's list of what the recordings reach
pub const COV_NAMES: [&str; 24] = [
    "mini: fresh round (brainRound)", "mini: setup at a block", "mini: setup at start", "mini: start (countdown's end)",
    "mini: joined pops (out mid-round)", "mini: held", "knockout: out of the round (undefined)", "knockout: countdown or off (0)",
    "heavyweights: countdown or off (0)", "heavyweights: not in the round (0)", "heavyweights: before go (0)", "heavyweights: brace draw",
    "heavyweights: braced", "heavyweights: ours (a hit landing)", "heavyweights: slam", "heavyweights: replan",
    "heavyweights: goal: the line coming (highest ledge)", "heavyweights: goal: no foe", "heavyweights: goal: foe in the air", "heavyweights: tactic over",
    "heavyweights: tactic back", "heavyweights: charge", "heavyweights: goal: another ledge", "skate: countdown (0)",
];
thread_local! {
    static COV: std::cell::RefCell<[u64; 24]> = const { std::cell::RefCell::new([0; 24]) };
}
#[inline]
pub fn cov(i: usize) {
    COV.with(|c| c.borrow_mut()[i] += 1);
}
/// the branch counts so far (and zeroed)
pub fn take_cov() -> [u64; 24] {
    COV.with(|c| std::mem::take(&mut *c.borrow_mut()))
}

/// Mini.playing(): everyone on a team (spare balls aren't anyone), in the players' order
pub fn playing(room: &Room) -> impl Iterator<Item = usize> + '_ {
    (0..room.players.len()).filter(|&i| room.players[i].team != 0 && !room.players[i].spare)
}
/// Mini.live(): playing, alive and with a body
pub fn live(room: &Room) -> impl Iterator<Item = usize> + '_ {
    playing(room).filter(|&i| room.players[i].alive && room.players[i].body.is_some())
}

/// one of M3's games, made with the map (the copy's Room makes its mode then)
pub enum Game {
    Skate,
    Knock(Box<KnockMini>),
    Hw(Box<Hw>),
    /// Dungeon and Boss fight (s2_mini_dg.rs)
    Dg(Box<Dg>),
}

/// M3's per-room books (inside s2::S2Books; they go with the map, as world.rs's Books do)
#[derive(Default)]
pub struct M3Books {
    pub game: Option<Game>,
    /// the mode's block last heard (BrainWorld.modeJson) and its end hold ("h"), for the held rule
    json: Option<String>,
    end_hold: Option<i64>,
    /// this state: the field holds still (BrainWorld's `held`)
    pub held: bool,
    /// Skate rink's abilities (a custom map's pick: abBotKeys after each think, syncAbilities once a state)
    pub abil: super::s2_abil::Abil,
    /// what the copy's Room told the game of in a roster (Mini.joined: true, left: false, by id, in order), from
    /// world.rs through s2::joined and s2::left, which read the books only: taken in at the next state, before anything
    /// reads them
    joins: RefCell<Vec<(bool, u8)>>,
}

/// which of M3's games this map plays (modeName: mapDef.mini of a mini-game; a goal map is Reach the goal, goal.ts
/// goalOn: a flag map's goal only, so a mini-game's map with Reach the goal's setting plays its game as without it,
/// both rooms and the brain; brain-ports-e-s2, the probe's bpe-<game>-<f|l|g>-keygoal maps)
pub fn game_of(def: &Value) -> Option<&'static str> {
    if def["mode"].as_str() != Some("mini") || super::s2_modes::goal_on(def) {
        return None;
    }
    match def["mini"].as_str() {
        Some("knockout") => Some("knockout"),
        Some("heavyweights") => Some("heavyweights"),
        Some("skate") => Some("skate"),
        Some("dungeon") => Some("dungeon"),
        Some("bossfight") => Some("bossfight"),
        _ => None,
    }
}

/// the host rules every one of these games takes (brain-rules-minis): the Sandbox's (shared/sandbox.ts sandboxRules:
/// physics, the powerup timers, the respawn, every powerup allowed, Extra powerups). The copy takes them as setRules
/// does (world.rs set_rules: physFor, timingFor, each empty orb's next pick); the bots read them only through room.phys
/// (heavyBot.ts, knockKit.ts, botPowers.ts) and the orbs the state brings, as on a flag map
const SANDBOX_RULES: [&str; 5] = ["physics", "puFirst", "puRespawn", "respawn", "extraPu"];

const RULES_ALL: [&str; 41] = [
    "puPreview", "minimap", "chatBubbles", "flagMarks", "eventMsgs", "respawnTimers", "selfPop", "spawnPick", "overtime", "otRespawn", "otJuke",
    "clutch", "holdWin", "lives", "shuffle", "tagging", "collide", "kiss", "airTags", "tether", "wallJump", "shape", "boxy",
    "accel", "topSpeed", "bounce", "boostPower", "superBoost", "boostRespawn", "bombRespawn", "puLength",
    "puMystery", "puPickup", "items", "jump", "jumpHeight", "boost", "sling", "guard", "spares", "ffa",
];
/// the abilities' rules (abilityCfg): Knockout's kit and Skate rink's abilities read them through the room's own
/// ability_cfg (s2_knock.rs, s2_abil.rs sync); Heavyweights' bots press their own Ability 1 (botAbilities: no abBotKeys);
/// Dungeon's and Boss fight's take abBotKeys after the think, as Skate rink's (brain-rules-minis 3: s2_abil.rs Abil on
/// the M3 books)
const AB_RULES: [&str; 7] = ["abilities", "abRope", "abReel", "abFuel", "abDeadly", "abArrowFx", "abHp"];

/// the host rules each game may carry: setRules on them changes nothing its bots read but what the mirror reads
/// (Heavyweights: teams, rounds to win), the Sandbox's and the rest above
fn rules_ok(g: &str, k: &str) -> bool {
    (g == "heavyweights" && matches!(k, "hwTeams" | "hwWins"))
        || SANDBOX_RULES.contains(&k)
        || k.starts_with("pu_")
        || RULES_ALL.contains(&k)
        || AB_RULES.contains(&k)
}

/// a game's host rules all taken (rules_ok); every ability set in Dungeon and Boss fight too, Thrusters and Arrows
/// included, since both rooms' foes take no abilities and arrows meet them in both (rs-parity3-35; brain-rules-minis 4)
fn rules_all_ok(g: &str, r: &serde_json::Map<String, Value>) -> bool {
    r.keys().all(|k| rules_ok(g, k))
}

/// the games of M3's the Rust brain plays (s2::plays2): Skate rink and Knockout on a top-down map of one floor,
/// Heavyweights on its side-view gravity map of one floor (the gravity block, no mode block); bots of the levels
/// decide has (a bot out of Knockout's round runs the flag decide). Not on maps with drawn walls (world.rs's parse
/// lacks them), Knockout with the free objects Knockout's main mode takes (s2b.rs KNOCK_OBJS, brain-rest-6's recordings; Skate with abilities: s2_abil.rs's abBotKeys after the think), no item pads by rule, and host rules only those the list says
/// a side-view map's layers as Boss fight takes them (brain-last2): tiles only (no traps settings, objects or other
/// keys), of the hazard tiles only crumbling floor (hazards.rs reads each patch on its layer), no pieces (s2_grav.rs
/// layers_ok)
fn grav_layers_ok(def: &Value) -> bool {
    let Some(layers) = def["layers"].as_array() else { return true };
    let tiles_only = layers.iter().all(|l| l.as_object().is_some_and(|o| o.keys().all(|k| LAYER_KEYS.contains(&k.as_str()))));
    let haz = layers.iter().any(|l| l["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(|c| c != '÷' && crate::room::traps::TRAP_TILE_CHARS.contains(c))))));
    tiles_only && !haz && super::s2_grav::layers_ok(def)
}

/// (tsoff-7) Heavyweights on a side-view map of layers of tiles only (no other keys on a layer): its bots read the
/// slabs on their floor as on one (lmini-heavy, a layer of every tile kind, every level, leaves and joins, its rules)
fn grav_layers_tiles(def: &Value) -> bool {
    def["layers"].as_array().is_some_and(|ls| ls.iter().all(|l| l.as_object().is_some_and(|o| o.keys().all(|k| LAYER_KEYS.contains(&k.as_str())))))
}

const LAYER_KEYS: &[&str] = &["kind", "name", "tiles", "traps", "puRotate", "shapes", "wallMat", "tileTeam", "pieceOpts", "tileRest", "spawnOpts", "puPick", "bumperKick", "buttonHold", "conveyorSpeed", "drawn", "holes", "portalRest"];

/// (brain-ports-e-s2) the free objects Dungeon and Boss fight take on a map of one floor besides the hazards pack's
/// moving ones: map.rs OBJ_KINDS, lasers and spike traps (hazards.rs), anvils and item pads
const DG_MORE_OBJS: [&str; 26] = [
    "tilt", "sign", "gate", "block", "magnet", "spike", "bumper", "boost", "powerup", "portal", "water", "conveyor", "blackhole", "whitehole", "spring", "fan", "kicker", "cannon", "lowg", "flip", "rail", "band",
    "laser", "trap", "anvil", "item",
];

pub fn plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    let Some(g) = game_of(def) else { return false };
    let truthy = |k: &str| super::w3shared::truthy(&def[k]);
    // (Dungeon and Boss fight: their bots run decide under botTarget's aim, s2_mini_dg.rs, with the hazards pack,
    // hazards.rs: saws, platforms and crumbling floors riding their tracks or orbits; Dungeon top-down, Boss fight on its
    // side-view map. Not with free objects of other kinds, which the copy's parse leaves out, nor with what scope 1's
    // map code doesn't take)
    if matches!(g, "dungeon" | "bossfight") {
        let gravity = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
        // (brain-ports-e-s2: on a map of one floor every other free object kind too, the probe's bpe-dungeon-f-obj*,
        // bpe-bossfight-<f|g>-obj* maps: the copy's parse reads them (view.rs build_obj_index, B1b), its decide and the
        // Rust room of the map its sight lines meet them as a flag game's; a moving block is a prop, as objects_ok's)
        let one = !truthy("layers");
        let more = |o: &Value| one && o["kind"].as_str().is_some_and(|k| DG_MORE_OBJS.contains(&k)) && !(o["kind"] == "block" && super::w3shared::truthy(&o["params"]["mov"]));
        let objs_ok = def["objects"].as_array().map_or(true, |l| l.iter().all(|o| matches!(o["kind"].as_str(), Some("saw") | Some("crusher") | Some("platform") | Some("mfloor")) || (o["kind"] == "ball" && one) || more(o)));
        let layers_ok = !truthy("layers") || (g == "bossfight" && gravity && grav_layers_ok(def)) || !gravity;
        // (an arena with a ceiling (shell): no bot reads it, and sees() casts on a Rust room of the map, whose walls the
        // shell leaves touching nothing as createWorld's mask 0 does (shell.rs walls_off); brain-ports-c-10)
        let bare = layers_ok && ["items", "drawn", "shapes", "contraptions", "props", "terrain", "balls", "abilities", "script", "jump", "boost", "puRotate"].iter().all(|k| !truthy(k));
        let rules = settings["rules"].as_object().map_or(true, |r| rules_all_ok(g, r));
        // (brain-ports-e-s2: lasers and spike traps free on a map of one floor: the hazards pack reads them, hazards.rs, as a
        // flag game's; the hazard tiles and wired tracks ported() refuses stay refused)
        let ported = if one {
            let mut d = def.clone();
            if let Some(l) = d["objects"].as_array_mut() {
                l.retain(|o| !matches!(o["kind"].as_str(), Some("laser") | Some("trap")));
            }
            super::hazards::ported(&d)
        } else {
            super::hazards::ported(def)
        };
        return bare && objs_ok && rules && ported && (gravity == (g == "bossfight") || g == "bossfight") && levels.iter().all(|l| super::world::level_ok(l));
    }
    let gravity = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    let layers = def["layers"].as_array().is_some_and(|l| !l.is_empty()) && !(g == "knockout" && !gravity) && !(g == "heavyweights" && gravity && grav_layers_tiles(def)) && !(g == "skate" && !gravity);
    if layers || truthy("items") || truthy("drawn") {
        return false;
    }
    if g == "knockout" && !def["objects"].as_array().map_or(true, |l| l.iter().all(|o| o["kind"].as_str().is_some_and(|k| super::s2b::KNOCK_OBJS.contains(&k)))) {
        return false;
    }
    if settings["rules"].as_object().is_some_and(|r| !rules_all_ok(g, r)) {
        return false;
    }
    let map_ok = match g {
        "heavyweights" => true,
        _ => !gravity,
    };
    map_ok && levels.iter().all(|l| super::world::level_ok(l))
}

/// a state's blocks after the base (world.rs Room.blocks, botBrainWire.ts decodeState: any order, each once): the
/// mode's JSON (2) and the gravity block (4: per ball id, flags, Triple Jump's air jumps, the jump's cooldown)
#[derive(Default)]
pub struct Tail {
    pub mode: Option<String>,
    pub grav: Option<Vec<(u8, u8, u8, u16)>>,
}
pub fn tail_of(b: &[u8]) -> Tail {
    let mut out = Tail::default();
    let u32_ = |o: usize| -> Option<usize> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?) as usize) };
    let mut o = 0usize;
    let (mut lock, mut items, mut props) = (false, false, false);
    while o < b.len() {
        let k = b[o];
        if k == 6 && !lock && o + 3 <= b.len() {
            lock = true;
            o += 3;
            continue;
        }
        if k == 4 && out.grav.is_none() && o + 2 <= b.len() {
            let n = b[o + 1] as usize;
            let mut p = o + 2;
            let mut balls = vec![];
            for _ in 0..n {
                if p + 5 > b.len() {
                    break;
                }
                balls.push((b[p], b[p + 1], b[p + 2], u16::from_le_bytes([b[p + 3], b[p + 4]])));
                p += 5;
            }
            out.grav = Some(balls);
            o = p;
            continue;
        }
        let json = |o: usize| -> Option<(String, usize)> {
            let l = u32_(o + 1)?;
            let s = b.get(o + 5..o + 5 + l)?;
            Some((String::from_utf8_lossy(s).to_string(), o + 5 + l))
        };
        if (k == 5 && !items) || (k == 9 && !props) {
            let Some((_, next)) = json(o) else { break };
            if k == 5 {
                items = true;
            } else {
                props = true;
            }
            o = next;
            continue;
        }
        if k == 2 && out.mode.is_none() {
            let Some((s, next)) = json(o) else { break };
            out.mode = Some(s);
            o = next;
            continue;
        }
        break;
    }
    out
}

/// once a state, after its balls are placed and before any bot thinks (BrainWorld.onMessage): the gravity block (gravFromState),
/// the mode's block into the game (modeFromState), the countdown's end (Mini.start, brainStart), the held rule.
/// `tail`: the state's blocks after the base; `phase`, `phase_ends`: the state's own (BrainWorld reads s.phase)
#[allow(clippy::too_many_arguments)]
pub fn state_in(b: &mut M3Books, room: &mut Room, tail: &[u8], tick: u32, phase: Phase, phase_ends: i64, feats: &[(usize, i32, i64)], _rng: &mut Rng) {
    b.held = false;
    let Some(g) = game_of(&room.map.def) else { return };
    if b.game.is_none() {
        b.game = Some(match g {
            "knockout" => Game::Knock(Box::new(KnockMini::new(room))),
            "heavyweights" => Game::Hw(Box::new(Hw::new(room))),
            "dungeon" | "bossfight" => Game::Dg(Box::new(Dg::new(room))),
            _ => Game::Skate,
        });
    }
    let t = tail_of(tail);
    // (Mini.joined and left for the roster's comings and goings, as the copy's Room told the game then)
    let joins = std::mem::take(&mut *b.joins.borrow_mut());
    let game = b.game.as_mut().unwrap();
    for (join, id) in joins {
        match (&mut *game, join) {
            (Game::Knock(k), true) => k.joined(id),
            (Game::Hw(h), true) => h.joined(id),
            (Game::Hw(h), false) => h.left(id),
            _ => {}
        }
    }
    if let Game::Knock(k) = game {
        k.feats(feats);
    }
    if let (Game::Hw(h), Some(gr)) = (&mut *game, t.grav.as_ref()) {
        h.grav_in(room, gr);
    }
    if let Some(m) = t.mode {
        b.json = Some(m);
    }
    if let Some(v) = b.json.as_deref().and_then(|j| serde_json::from_str::<Value>(j).ok()) {
        match game {
            Game::Knock(k) => k.brain_in(room, &v),
            Game::Dg(d) => {
                d.brain_in(room, &v);
                // (brain-rules-minis 3: the host's abilities, modeFromState's ability states as Skate rink's)
                if v.get("a").is_some() {
                    b.abil.ab_in(&v);
                }
            }
            // (brain-hw: a room that sends Heavyweights' block, modebrain.rs GRAV_BLOCK_MINIS)
            Game::Hw(h) => h.brain_in(room, &v),
            // (modeFromState: each ball's ability state, when the block has it)
            Game::Skate => {
                if v.get("a").is_some() {
                    b.abil.ab_in(&v);
                }
            }
        }
        b.end_hold = v["h"].as_f64().map(|h| h as i64);
    }
    if b.json.is_none() {
        // (no mode block heard: powerBrain.ts powerFromState, each ball's ability state from the Thrusters headings (kind
        // 10) and the powerup block's ability part (kind 11), every state; a ball neither lists has none)
        let (a, rows) = (super::s2_modes::blocks_tail(tail).abil, super::s2_modes::power_rows(tail));
        match game {
            Game::Knock(k) => k.power_abs(room, a, &rows),
            Game::Hw(h) => h.power_fuel(room, a, &rows),
            Game::Skate => b.abil.power_in(room, a, &rows),
            Game::Dg(_) => {}
        }
    }
    // (a mode's game: the tick the room's bots think at, and the countdown's end as they see it)
    room.tick = tick as i64 + 1;
    if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
        room.phase = Phase::Playing;
        match game {
            Game::Knock(k) => k.start(room),
            Game::Hw(h) => h.start(room),
            // (Dungeon's brainStart is false: the run's start is the room's)
            Game::Dg(_) | Game::Skate => {}
        }
    }
    if let Game::Knock(k) = game {
        k.sync(room);
    }
    // (Skate rink: syncAbilities, the game's abilities: the map's own or the host's pick; Dungeon and Boss fight: the
    // host's pick, brain-rules-minis 3)
    if matches!(game, Game::Skate | Game::Dg(_)) {
        b.abil.sync(room);
    }
    // (HeavyMini.spawnAt: null while a round is on, counting, after the first go: the copy's spawns and pops pick no spot)
    room.mode_no_spawn = matches!(game, Game::Hw(h) if h.round_on(room));
    // (Dungeon.spawnAt: the party room's start while the run is on; a pop or a newcomer's spawn draws nothing then)
    room.mode_start = match game {
        Game::Dg(d) => d.spawn_start(),
        _ => None,
    };
    // (no game of these plays on at the buzzer: no brainPlaysOn)
    b.held = (phase == Phase::Ended && b.end_hold.map_or(true, |h| room.tick >= h)) || (phase == Phase::Playing && phase_ends > 0 && room.tick >= phase_ends);
    if b.held {
        cov(5);
    }
}

/// decide's room.mode?.botKeys for M3's games: None when this isn't one of them, Some(None) undefined (decide goes on)
/// `ground`: groundedNow for this ball (the gravity block's word: Boss fight's lavaKeys)
pub fn mode_keys(b: &mut M3Books, room: &Room, rng: &mut Rng, me: usize, sk: &Skill, ground: bool) -> Option<Option<i64>> {
    let d0 = rng.draws;
    let k = match b.game.as_mut()? {
        Game::Skate => super::s2_mini_m::bot_keys(room, me),
        Game::Knock(k) => k.bot_keys(room, rng, me, sk),
        Game::Hw(h) => h.bot_keys(room, rng, me, sk, ground),
        Game::Dg(d) => d.bot_keys(room, me, ground),
    };
    // (the call-log check, m3_check.rs, notes each call; nothing otherwise)
    super::m3_check::note((me, room.players[me].id, room.tick, rng.draws - d0, k));
    Some(k)
}

/// Room.addPlayer's mode.joined (minis/base.ts Mini.joined): an elimination game on in mid-round puts the newcomer out
/// (it waits for the next round) and pops it if alive (a leave: true, the copy picks its spawn again)
pub fn joined(b: &M3Books, room: &Room, i: usize) -> bool {
    let Some(g) = game_of(&room.map.def) else { return false };
    // (not elimination games)
    if matches!(g, "skate" | "dungeon" | "bossfight") {
        return false;
    }
    // (the game is made with the copy: before its first state, it is off)
    let on = match b.game.as_ref() {
        Some(Game::Knock(k)) => k.base.on,
        Some(Game::Hw(h)) => h.base.on,
        _ => false,
    };
    let counting = matches!(room.phase, Phase::Playing | Phase::Overtime);
    if !(on && counting && room.phase != Phase::Countdown) {
        return false;
    }
    let p = &room.players[i];
    b.joins.borrow_mut().push((true, p.id));
    cov(4);
    p.alive
}

/// Room.removePlayer's mode.left for a ball on a team (Heavyweights: its round entry goes)
pub fn left(b: &M3Books, room: &Room, i: usize) {
    let p = &room.players[i];
    if p.team != 0 && game_of(&room.map.def) == Some("heavyweights") && b.game.is_some() {
        b.joins.borrow_mut().push((false, p.id));
    }
}

/// the aim this live bot holds after its think (BrainWorld's aims, abilities on), None when not one of M3's games
pub fn aim_after(b: &M3Books, room: &Room, i: usize) -> Option<u32> {
    match b.game.as_ref()? {
        Game::Knock(k) => Some(k.aim_of(room, room.players[i].id)),
        Game::Skate | Game::Dg(_) if b.abil.cfg.is_some() => Some(b.abil.aim_of(room.players[i].id)),
        _ => Some(0),
    }
}

/// room.mode?.botTarget for M3's games (Dungeon's and Boss fight's, through s2::mode_aim): None when not one of them or
/// undefined, Some(None) null, Some(Some(x, y, direct))
pub fn mode_aim(b: &M3Books, room: &Room, me: usize) -> Option<Option<super::s2_mini_dg::Aim>> {
    match b.game.as_ref()? {
        Game::Dg(d) => d.bot_target(room, me),
        _ => None,
    }
}
/// room.mode?.botSpace?.(me): Dungeon's bots steered out of the lava this tick keep their own Space (botPowers)
pub fn bot_space(b: &M3Books, id: u8) -> bool {
    matches!(b.game.as_ref(), Some(Game::Dg(d)) if d.bot_space(id))
}
/// (the check) Dungeon's botKeys on its own, for a game the Rust brain hands back
pub fn dg_keys(b: &mut M3Books, room: &Room, me: usize, ground: bool) -> Option<Option<i64>> {
    match b.game.as_mut()? {
        Game::Dg(d) => Some(d.bot_keys(room, me, ground)),
        _ => None,
    }
}

/// after a live bot's think: Skate rink's, Dungeon's and Boss fight's abilities (abBotKeys; the mode picks none itself).
/// `lv`: botLevelOf (the mini cap: Elite at most)
pub fn after_think(b: &mut M3Books, cx: &mut super::bot::Ctx, me: usize, keys: i64, lv: super::world::Level) -> i64 {
    if matches!(b.game, Some(Game::Skate | Game::Dg(_))) && b.abil.cfg.is_some() {
        return b.abil.bot_keys(cx, me, keys, lv);
    }
    keys
}

/// room.mode.botHops: Skate rink's bots press Jump and Boost themselves
pub fn bot_hops(def: &Value) -> bool {
    game_of(def) == Some("skate")
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    #[test]
    fn mini_layers_play() {
        for m in [include_str!("../../maps/lmini-dungeon.json"), include_str!("../../maps/lmini-dungeon-floor.json"), include_str!("../../maps/lshell-boost.json"), include_str!("../../maps/lshell-bowl.json"), include_str!("../../maps/lshell-skate.json")] {
            let def: Value = serde_json::from_str(m).unwrap();
            for l in ["trainee", "rookie", "regular", "elite"] {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{} {l}", def["id"]);
            }
        }
        let mut side: Value = serde_json::from_str(include_str!("../../maps/lshell-skate.json")).unwrap();
        side["gravity"] = json!(11);
        assert!(!super::plays(&side, &json!({}), &["elite"]));
    }

    /// brain-ports-d-09b: the Knockout mini-game on a top-down map of layers with free objects, every level
    #[test]
    fn knockout_mini_layer_objects_play() {
        let def: Value = serde_json::from_str(include_str!("../../maps/kmi-lobjs.json")).unwrap();
        for l in ["trainee", "rookie", "regular", "elite", "expert"] {
            assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{l}");
        }
    }

    #[test]
    fn goal_setting_and_dungeon_objects_play() {
        for m in [include_str!("../../maps/lmini-dungeon.json"), include_str!("../../maps/lshell-skate.json"), include_str!("../../maps/kmi-lobjs.json")] {
            let mut def: Value = serde_json::from_str(m).unwrap();
            def["goal"] = json!({ "time": 60, "clear": "coins" });
            assert!(super::super::world::plays_any(&def, &json!({}), &["elite"]), "{}", def["id"]);
        }
        let mut dg: Value = serde_json::from_str(include_str!("../../maps/lmini-dungeon.json")).unwrap();
        dg["layers"] = Value::Null;
        for k in ["spring", "laser", "trap", "anvil", "item", "block"] {
            dg["objects"] = json!([{ "kind": k, "x": 5.5, "y": 5.5 }]);
            assert!(super::plays(&dg, &json!({}), &["elite"]), "{k}");
        }
        dg["objects"] = json!([{ "kind": "block", "x": 5.5, "y": 5.5, "params": { "mov": 1 } }]);
        assert!(!super::plays(&dg, &json!({}), &["elite"]));
    }

    /// brain-ports-d-10c: Boss fight and Heavyweights on a side-view map of layers with a layer's settings, every level
    #[test]
    fn grav_layer_settings_play() {
        for m in [include_str!("../../maps/r3h-bossl.json"), include_str!("../../maps/r3h-heavyl.json")] {
            let def: Value = serde_json::from_str(m).unwrap();
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{} {l}", def["id"]);
            }
        }
    }

    /// brain-ports-c-10: Dungeon and Boss fight with an arena ceiling (shell), every level
    #[test]
    fn shell_dungeon_boss_play() {
        for m in [include_str!("../../maps/lmini-dungeon-floor.json"), include_str!("../../maps/gap12-flat-boss.json"), include_str!("../../maps/lmini-boss-grav.json")] {
            let mut def: Value = serde_json::from_str(m).unwrap();
            assert!(super::super::world::plays_any(&def, &json!({}), &["elite"]), "{}", def["id"]);
            def["shell"] = json!({ "x0": 1, "y0": 1, "x1": 20, "y1": 16, "r": 5, "h": 12, "lo": 4, "hi": 4 });
            for l in ["trainee", "rookie", "regular", "elite"] {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{} shell {l}", def["id"]);
            }
        }
    }

    /// brain-rules-minis: the Sandbox's rules (both physics) on every game of these, Boostball's too; a rule past them
    /// stays refused
    #[test]
    fn sandbox_rules() {
        let maps = [
            include_str!("../../maps/umini-heavyweights-tiles.json"),
            include_str!("../../maps/lmini-knockout.json"),
            include_str!("../../maps/umini-skate-tils.json"),
            include_str!("../../maps/umini-dungeon-own.json"),
            include_str!("../../maps/lmini-boss-grav.json"),
            include_str!("../../maps/umini-boostball-flgs.json"),
        ];
        let sandbox = |p: i64| json!({ "rules": { "physics": p, "puFirst": 0, "puRespawn": 10, "respawn": 1, "extraPu": 2, "pu_swap": 1, "pu_heavy": 1, "pu_mine": 1 } });
        for text in maps {
            let def: Value = serde_json::from_str(text).unwrap();
            let id = def["id"].as_str().unwrap_or("").to_string();
            for l in ["trainee", "rookie", "regular", "elite"] {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{id} {l} plain");
                assert!(super::super::world::plays_any(&def, &sandbox(0), &[l]), "{id} {l} sandbox 0");
                assert!(super::super::world::plays_any(&def, &sandbox(1), &[l]), "{id} {l} sandbox 1");
            }
            // (brain-rules-minis 2 and 3: the rest, the abilities' rules; another mode's rule stays refused)
            let all = json!({ "rules": { "ffa": 1, "jump": 1, "lives": 3, "puMystery": 2, "items": 0, "shape": 4, "tether": 3 } });
            assert!(super::super::world::plays_any(&def, &all, &["elite"]), "{id} rest");
            assert!(super::super::world::plays_any(&def, &json!({ "rules": { "spares": 2 } }), &["elite"]), "{id} spares");
            assert!(super::super::world::plays_any(&def, &json!({ "rules": { "abilities": 4, "abRope": 2 } }), &["elite"]), "{id} abilities");
            // (every ability set, Dungeon's and Boss fight's too, with the arrows' and Thrusters' settings, brain-rules-minis 4)
            for a in [5, 6, 7, 8, 9] {
                let r = json!({ "rules": { "abilities": a, "abFuel": 2, "abDeadly": 2, "abArrowFx": 3, "abHp": 6 } });
                assert!(super::super::world::plays_any(&def, &r, &["elite"]), "{id} abilities {a}");
            }
            assert!(!super::super::world::plays_any(&def, &json!({ "rules": { "raceLaps": 2 } }), &["elite"]), "{id} raceLaps");
        }
    }

    #[test]
    fn minis_off_gravity_play() {
        for m in [include_str!("../../maps/gap12-flat-boss.json"), include_str!("../../maps/gap12-flat-boss-bots.json"), include_str!("../../maps/gap5-flat-hw.json")] {
            let def: Value = serde_json::from_str(m).unwrap();
            for l in ["trainee", "rookie", "regular", "elite"] {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{} {l}", def["id"]);
            }
        }
        let mut dg: Value = serde_json::from_str(include_str!("../../maps/lmini-dungeon.json")).unwrap();
        dg["gravity"] = json!(11);
        assert!(!super::plays(&dg, &json!({}), &["elite"]));
    }
}
