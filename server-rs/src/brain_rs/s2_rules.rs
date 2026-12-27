//! Host rules in the brain's copy (scope 2, S2-A). The copy takes the host's rules as room.ts setRules does
//! (botBrainWorld.ts roster: on the first roster and on every later one that carries settings): cleanRules, physFor,
//! timingFor, every empty orb's next pick (one Math.random each: world.rs set_rules_draws), the mystery orbs sent again
//! (resendOrbs: more draws), the spare balls (syncSpares). A rule the Rust brain may play with is one whose effect on
//! the copy is nothing the bots read, or is mirrored already:
//! - selfPop (your own Pop key: the room's; no bot reads it),
//! - puFirst, puRespawn, respawn (timingFor's powerupFirstSpawn, powerupRespawn, respawnTicks: the copy is never stepped
//!   and no bot reads those timers; the state carries the orbs and the respawns),
//! - pu_<kind> (the powerups allowed: pickPowerup draws once whatever the list; the orbs' kinds come with the state and
//!   room.orbKind reads them; bots never read the list).
//! - physics, accel, topSpeed, bounce, boostPower, superBoost, boostRespawn, bombRespawn, puLength (physFor and
//!   timingFor: world.rs Room::set_rules takes them as setRules does, on every roster that carries settings).
//! - abilities and its settings (abRope, abReel, abFuel, abDeadly, abArrowFx, abHp) on a map of one floor, top-down or
//!   side-view (B2): abilities.ts roomAbilityCfg reads them through the Rust room's ability_cfg (s2_abil.rs sync), and
//!   the bots' ability keys and aims after their think are s2_abil.rs's; on a top-down multi-layer map too, each sight
//!   line cast on the ball's own floor (brain-abil); on a side-view one too.
//! - items (the map's item pads on or off: ItemKeeper.on, s2_items.rs).
//!
//! - the room's own rules, every other mode's rules, Mystery powerups and Spare balls (ROOM_ONLY, below; B2).
//!
//! - jump, jumpHeight and boost (the host's Jump, Jump height and Boost: botHop.ts hopKeys reads room.hopOn and hopLift's
//!   height, botBoost.ts boostKeys room.boostKeep.on, each the rule, else the map's: w3shared.rs hop_on, boost_on and
//!   hop.rs air_secs read the copy's rules; on flag games only, brain-rest-3's recordings).
use serde_json::Value;

use super::consts::{pu_index, NPU, POWERUPS};
use super::rng::Rng;
use super::view::FeatType;
use super::world::{Ball, Room};

/// the rule keys the copy may carry on any map it plays (above)
const OK: [&str; 17] = ["selfPop", "puFirst", "puRespawn", "respawn", "physics", "accel", "topSpeed", "bounce", "boostPower", "superBoost", "boostRespawn", "bombRespawn", "puLength", "items", "jump", "jumpHeight", "boost"];

/// rules whose effect on the copy no bot reads, or which the copy mirrors (B2): the room's own rules (Team sling and
/// Bodyguards are world.rs Room.sling_on and guard_on, set again on every setRules; Shuffle, Clutch time, Overtime and
/// its Juke Juice and respawns, Win by hold time, Lives, Free for all, Tethers, Carriers pop on touch, Ball collisions,
/// Tagging, Air tags, Choose your spawn, the look of the game (next powerup shown, minimap, chat bubbles, flag marks,
/// event lines), the ball's shape and Box movement, Wall jump: the copy is never stepped and bot.ts reads none of them
/// on a flag map; Extra powerups: pickPowerup draws once whatever the list; Powerup pickup: w3shared.rs pu_roll_in);
/// every other mode's own rules (no effect on a flag game: teamCountFor is 2 outside Knockout, Light trails and Paint);
/// Mystery powerups (orbKind sees nothing; resendOrbs' picks: after_set_rules) and Spare balls (syncSpares:
/// after_set_rules)
const ROOM_ONLY: [&str; 46] = [
    "sling", "guard", "shuffle", "clutch", "overtime", "otJuke", "otRespawn", "holdWin", "lives", "ffa", "tether", "kiss", "collide", "tagging", "airTags", "spawnPick", "puPreview", "minimap", "chatBubbles", "flagMarks", "eventMsgs", "respawnTimers", "shape", "boxy", "wallJump", "extraPu", "puPickup",
    "teams", "knockTeams", "miniTeams", "raceLaps", "raceStyle", "raceTeams", "infectSlow", "infectHold", "trailSecs", "trailWins", "knockWins", "hwWins", "hwTeams", "discStall", "bbDemo", "spleefRegrow",
    "puMystery", "spares",
    /* (Stomp: the room's touch rule; s2_grav.rs stomp_aim reads it from the room, the copy is never stepped) */
    "stomp",
];

/// the abilities' rules (abilitySets.ts abilityCfg reads each): played on any map a flag game plays (b2_map)
const AB_RULES: [&str; 7] = ["abilities", "abRope", "abReel", "abFuel", "abDeadly", "abArrowFx", "abHp"];

/// a map whose abilities and item pads the copy plays: one floor, top-down or side-view, a top-down map of several
/// layers, and a side-view map of several layers: s2_abil.rs casts each sight line on the ball's own
/// floor (the Rust room's ray_floor), s2_items.rs's pads are each on its layer
fn b2_map(def: &Value) -> bool {
    let _ = def;
    true
}

/// whether the Rust brain plays with these host rules on this map (an empty or missing set: yes)
pub fn rules_ok(def: &Value, rules: &Value) -> bool {
    match rules.as_object() {
        None => true,
        Some(r) => r.keys().all(|k| OK.contains(&k.as_str()) || ROOM_ONLY.contains(&k.as_str()) || k.starts_with("pu_") || (AB_RULES.contains(&k.as_str()) && b2_map(def))),
    }
}

/// the host rules the Rust brain played before B2 (and plays in every mode s2.rs c_plays sends through world.rs plays)
const OK_BEFORE: [&str; 13] = ["selfPop", "puFirst", "puRespawn", "respawn", "physics", "accel", "topSpeed", "bounce", "boostPower", "superBoost", "boostRespawn", "bombRespawn", "puLength"];

/// s2.rs c_plays asks world.rs plays about a mode's map with its mode read as capture the flag: what only a flag game
/// takes since B2 (abilities, item pads, the rules past OK_BEFORE, the host's or the map game's) stays refused there, as
/// no recording proves a mode's bots with them (the ability and item keys after the think, s2b.rs, are a flag game's)
pub fn mode_refuses(def: &Value, settings: &Value) -> bool {
    let abilities = def["abilities"].as_object().is_some_and(|o| !o.is_empty());
    let pads = def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str() == Some("item")));
    let rules = super::world::rules_now(def, settings);
    abilities || pads || rules.as_object().is_some_and(|r| r.keys().any(|k| !OK_BEFORE.contains(&k.as_str()) && !k.starts_with("pu_") && !MODE_RULES.contains(&k.as_str())))
}

/// (tsoff-7) the host rules past OK_BEFORE a mode's map takes (each read by the copy as set_rules sets it, or nothing its
/// bots read): the look of the game, Jump, Jump height, Boost and Wall jump, the touch rules, the game's own (overtime,
/// clutch, hold time, lives, free for all, sling, bodyguards, spares), the powerup rules, item pads off, and the modes'
/// own (Infection's slow zombies and hold to turn, read by the bots from the mode's block, Light trails' length, rounds and teams, Frisbee's throw clock, Spleef's regrowth, Race's
/// laps, style and teams); recorded on every mode and mini-game this file gates (tsoff-7 c7-*, r7-*, b7-*). Not: the
/// abilities' rules (AB_RULES: s2_abil.rs strip_b2 takes them where proven) and Paint's teams (miniTeams: the copy's
/// teams differ, c7-mini-gallery-own)
const MODE_RULES: [&str; 44] = [
    "puPreview", "minimap", "chatBubbles", "flagMarks", "eventMsgs", "respawnTimers", "shuffle", "spawnPick",
    "jump", "jumpHeight", "boost", "wallJump",
    "airTags", "collide", "tagging", "kiss", "tether",
    "overtime", "otRespawn", "otJuke", "clutch", "holdWin", "lives", "ffa", "sling", "guard", "spares",
    "extraPu", "puPickup", "puMystery", "shape", "boxy", "items",
    "infectSlow", "infectHold", "trailSecs", "trailWins", "teams", "discStall", "spleefRegrow", "raceLaps", "raceStyle", "raceTeams",
    "stomp",
];

/// a Race map's own rules (tsoff-7b: the daily lap's Race with one lap, the League's race, trial and run divisions):
/// laps, style and team scoring reach the bots only through the mode's block (race.ts brainIn takes the room's runs;
/// botTarget reads the runs and the phase), the style's empty orbs through the state's features (RaceM::start mirrors
/// the copy's own), and ball collisions are the room's (the copy is never stepped; no bot reads collideMode)
pub const RACE_OWN: [&str; 4] = ["raceLaps", "raceStyle", "raceTeams", "collide"];

/// s2_modes.rs c_plays on a Race map: the host's rules without the race's own (RACE_OWN) for the gates that read a
/// mode's map as a flag map (mode_refuses, world.rs plays and plays_mode), which judge the rest as before; None when
/// nothing is set aside, or when setting them aside would leave no host rules on a map with its own game (the copy's
/// rules would be the host's, rules_now would read the map game's)
pub fn race_gate_settings(def: &Value, settings: &Value) -> Option<Value> {
    own_gate_settings(def, settings, &RACE_OWN)
}

/// Light trails' team count (fourTeams.ts teamCountFor: 3 or 4 teams; s2_trails.rs n_teams reads the copy's rules as the
/// room does, and the bots read the teams only through the balls and the mode's block), tsoff-7b
pub const TRAILS_OWN: [&str; 1] = ["teams"];
/// Paint the floor's team count (teamCountFor's miniTeams; the copy's Paint reads each ball's team), tsoff-7b
pub const PAINT_OWN: [&str; 1] = ["miniTeams"];

/// race_gate_settings for any mode's own rules `own`: the host's rules without them, None when there are none to set
/// aside or when that would leave no host rules on a map with its own game
pub fn own_gate_settings(def: &Value, settings: &Value, own: &[&str]) -> Option<Value> {
    let r = settings["rules"].as_object()?;
    if !r.keys().any(|k| own.contains(&k.as_str())) {
        return None;
    }
    let mut s = settings.clone();
    let rest: serde_json::Map<String, Value> = r.iter().filter(|(k, _)| !own.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    if rest.is_empty() && super::w3shared::truthy(&def["game"]) {
        return None;
    }
    s["rules"] = Value::Object(rest);
    Some(s)
}

/// world.rs plays' map keys a flag game of the Rust brain's may carry after all (B2): the map's own abilities on a
/// map of one floor (s2_abil.rs), and free objects with item pads among them, the rest of kinds map.rs objects_ok takes
/// (s2_items.rs: items.ts itemPadsOf reads them; the copy's parse makes nothing else of an item object; pads_with_ok)
pub fn takes(def: &Value, k: &str) -> bool {
    match k {
        "abilities" => b2_map(def),
        "objects" => b2_map(def) && pads_with_ok(def),
        _ => false,
    }
}

/// the map has item pads, and its other free objects are all of kinds map.rs objects_ok takes (item pads mixed with
/// other free objects: an item pad is nothing to the copy's parse and costs, pads_only, so the rest are the map's as
/// objects_ok reads them)
pub fn pads_with_ok(def: &Value) -> bool {
    let Some(a) = def["objects"].as_array() else { return false };
    if !a.iter().any(|o| o["kind"].as_str() == Some("item")) {
        return false;
    }
    let mut d = def.clone();
    if let Some(o) = d["objects"].as_array_mut() {
        o.retain(|o| o["kind"].as_str() != Some("item"));
    }
    super::map::objects_ok(&d)
}

/// every free object of the map is an item pad: botMap.ts objectCosts makes nothing of one (no wall, cost, push, water
/// or gate) and parseMap no feature, so map.rs map_ok's kernels are the map's without them
pub fn pads_only(def: &Value) -> bool {
    def["objects"].as_array().is_some_and(|a| a.iter().all(|o| o["kind"].as_str() == Some("item")))
}

/// what the copy keeps for the rules' own effects (world.rs Room.b2)
#[derive(Default, Clone, Debug)]
pub struct RulesBooks {
    /// Room.spareN: how many spare balls the copy had after its last syncSpares
    pub spare_n: usize,
    /// the id BrainWorld's roster last gave a ball it added (`r.freeId = () => w.id`, which stays on the copy: a later
    /// syncSpares' addSpare takes it); None before any
    pub free_id: Option<u8>,
    /// map balls (Player.home, shared/spares.ts mapBallsOf): each one's id and its own spot (x, y, layer), which
    /// pickSpawn always gives it; gone with the ball (removePlayer, a Map's set on its id)
    pub homes: Vec<(u8, (f64, f64, u8))>,
}

/// puMystery.ts puMysteryOn: the host's pick, else the map's own (room.ts puMystery; the copy is private)
pub fn mystery_of(rules: &Value, def: &Value) -> bool {
    match crate::room::rules::value(rules, "puMystery") as i64 {
        1 => false,
        2 => true,
        _ => def["puMystery"] == Value::Bool(true),
    }
}
/// room.ts puMystery on the copy (bot_plays_w1.rs orb_kind)
pub fn mystery(room: &Room) -> bool {
    mystery_of(&room.rules, &room.map.def)
}

/// room.ts pickPowerup: at random from the orb's own kinds the game allows, else from all it allows (one draw); the
/// index in POWERUPS, None when it allows none
fn pick_powerup(room: &Room, fi: usize, rng: &mut Rng) -> Option<usize> {
    let allowed = crate::room::rules::powerups_for(&room.rules, &room.map.def);
    let own: Vec<&str> = room.map.features[fi].pick.as_deref().unwrap_or(&[]).iter().map(|&i| POWERUPS[i]).filter(|k| allowed.contains(k)).collect();
    let from: Vec<&str> = if own.is_empty() { allowed.clone() } else { own };
    let k = (rng.random() * from.len() as f64).floor() as usize;
    from.get(k).and_then(|k| pu_index(k))
}

/// what room.ts setRules does after the orbs' fresh picks (world.rs set_rules calls it with the rules it had): Mystery
/// coming on or going off sends every orb that's up again, picked again first when it came on (resendOrbs); then the
/// spare balls (syncSpares)
pub fn after_set_rules(room: &mut Room, old: &Value, rng: &mut Rng) {
    let now = mystery(room);
    if now != mystery_of(old, &room.map.def) && now {
        for fi in 0..room.map.features.len() {
            if room.map.features[fi].kind != FeatType::Powerup || room.feat.get(fi).map_or(true, |s| s.s == 0) {
                continue;
            }
            room.feat[fi].s = pick_powerup(room, fi, rng).map_or(0, |i| i as i32 + 1);
        }
    }
    sync_spares(room, rng);
}

/// spares.ts SPARE_MAX
const SPARE_MAX: f64 = 8.0;

/// room.ts syncSpares on the copy (private): each of red and blue keeps the host's number of spare balls (the ones it
/// has past that go, those carrying last, then the highest id first; new ones come with addSpare: the copy's freeId and a
/// spawn, its draws). The state's flags say which balls are spares from then on.
fn sync_spares(room: &mut Room, rng: &mut Rng) {
    let want = crate::room::rules::value(&room.rules, "spares").round().clamp(0.0, SPARE_MAX) as usize;
    if want == 0 && room.b2.spare_n == 0 {
        return;
    }
    for team in [1u8, 2] {
        // (a map ball isn't one of the host's: `!p.home`)
        let mut mine: Vec<(bool, u8)> = room.players.iter().filter(|p| p.spare && p.team == team && !room.b2.homes.iter().any(|h| h.0 == p.id)).map(|p| (p.carrying >= 0, p.id)).collect();
        mine.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
        for &(_, id) in mine.iter().take(mine.len().saturating_sub(want)) {
            if let Some(i) = room.pidx(id) {
                room.remove_player(i, rng);
            }
        }
        for _ in mine.len()..want {
            if !add_spare(room, team, None, rng) {
                break;
            }
        }
    }
    room.b2.spare_n = room.players.iter().filter(|p| p.spare).count();
}

/// room.ts addSpare: the copy's freeId (its own, or the roster's last id once BrainWorld set it: a Map's set on that id
/// puts the spare in that ball's place), a spare of no bot, spawned (a map ball at its home, `home`)
pub(crate) fn add_spare(room: &mut Room, team: u8, home: Option<(f64, f64, u8)>, rng: &mut Rng) -> bool {
    let id = match room.b2.free_id {
        Some(id) => id,
        None => match (1u8..250).find(|i| room.pidx(*i).is_none()) {
            Some(i) => i,
            None => return false,
        },
    };
    let ball = Ball { id, team, name: "Spare".to_string(), level: None, alive: false, spare: true, air_z: 0.0, carrying: -1, keys: 0, portal_lock: -1, shield_until: 0, portal_ready: 0, sling_ready: None, respawn_at: 0, pu: [0; NPU], pu_at: vec![], guard_ready: None, body: None };
    room.b2.homes.retain(|h| h.0 != id);
    if let Some(h) = home {
        room.b2.homes.push((id, h));
    }
    let me = match room.pidx(id) {
        Some(i) => {
            room.players[i] = ball;
            i
        }
        None => {
            room.players.push(ball);
            room.players.len() - 1
        }
    };
    room.spawn(me, rng);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// abilities and item pads on a flag map of one floor (B2): the map's own set, the host's ability rules, item pads
    /// as the only free objects; not on a multi-layer map, nor with other free objects
    #[test]
    fn b2_maps_and_rules() {
        let t = || json!(["#####", "#. .#", "#####"]);
        let flat = json!({ "id": "f", "mode": "ctf", "tiles": t() });
        let grav = json!({ "id": "g", "mode": "ctf", "tiles": t(), "gravity": 11 });
        let layered = json!({ "id": "l", "mode": "ctf", "tiles": t(), "layers": [{ "tiles": t() }] });
        assert!(takes(&json!({ "id": "a", "tiles": t(), "abilities": { "set": "arrows" } }), "abilities"));
        assert!(takes(&grav, "abilities"));
        assert!(takes(&layered, "abilities"));
        let lgrav = json!({ "id": "lg", "mode": "ctf", "tiles": t(), "gravity": 11, "layers": [{ "tiles": t() }] });
        assert!(takes(&lgrav, "abilities") && rules_ok(&lgrav, &json!({ "abilities": 6 })));
        let pads = json!({ "id": "p", "tiles": t(), "objects": [{ "kind": "item", "x": 1.5, "y": 1.5, "params": { "it": "dash" } }] });
        assert!(takes(&pads, "objects") && pads_only(&pads));
        let mixed = json!({ "id": "p", "tiles": t(), "objects": [{ "kind": "item", "x": 1.5, "y": 1.5 }, { "kind": "spring", "x": 2.5, "y": 1.5 }] });
        assert!(takes(&mixed, "objects") && !pads_only(&mixed));
        let odd = json!({ "id": "p", "tiles": t(), "objects": [{ "kind": "item", "x": 1.5, "y": 1.5 }, { "kind": "anvil", "x": 2.5, "y": 1.5 }] });
        assert!(!takes(&odd, "objects"));
        let none = json!({ "id": "p", "tiles": t(), "objects": [{ "kind": "spring", "x": 2.5, "y": 1.5 }] });
        assert!(!takes(&none, "objects"));
        assert!(!takes(&flat, "shapes"));
        assert!(rules_ok(&flat, &json!({ "abilities": 6, "abDeadly": 2, "items": 0 })));
        assert!(rules_ok(&grav, &json!({ "abilities": 4 })));
        assert!(rules_ok(&layered, &json!({ "abilities": 6 })));
    }

    /// the modes pack's rules (infectHold, stomp): the brain plays a flag map and a mode's map with them set (without
    /// them in ROOM_ONLY and MODE_RULES it refused the game and its bots stood still)
    #[test]
    fn modes_pack_rules_play() {
        let grav = json!({ "id": "g", "mode": "ctf", "tiles": ["#####", "#. .#", "#####"], "gravity": 11 });
        for k in ["infectHold", "stomp"] {
            assert!(rules_ok(&grav, &json!({ k: 2 })), "{k}: rules_ok");
            assert!(!mode_refuses(&grav, &json!({ "rules": { k: 2 } })), "{k}: mode_refuses");
        }
    }

    /// puMysteryOn: the host's pick over the map's own
    #[test]
    fn mystery_pick() {
        let plain = json!({ "tiles": [] });
        let mys = json!({ "tiles": [], "puMystery": true });
        assert!(!mystery_of(&json!({}), &plain));
        assert!(mystery_of(&json!({}), &mys));
        assert!(mystery_of(&json!({ "puMystery": 2 }), &plain));
        assert!(!mystery_of(&json!({ "puMystery": 1 }), &mys));
    }
}
