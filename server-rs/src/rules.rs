//! A custom game's rules (shared/rules.ts cleanRules, physFor, timingFor, powerupsFor; room.ts setRules): the host's
//! advanced settings, kept as only the values that differ from the defaults. The ones this room plays: the physics set
//! (Classic or TagBalls, physset.rs), acceleration,
//! top speed, boost power and super boosts (the Classic set scaled, as physFor), the boost, bomb, powerup and respawn
//! timers (timingFor), overtime, Juke Juice in overtime, longer respawns in overtime, carriers popping on touch, the next
//! powerup shown, Pop yourself, Choose your spawn, Lives (lives.rs), and the powerups a game gives (extra powerups and
//! each kind's switch) while every kind it then gives is one this room plays. Any other rule, or a value of these that would give a kind it doesn't, changes nothing
//! (custom.rs tells the host it needs a Backup game).
use super::*;
use serde_json::{json, Map, Value};

const U_PCT: u8 = 0;
const U_SEC: u8 = 1;
const U_ON: u8 = 2;
const U_PICK: u8 = 3;
/// rules.ts RULE_DEFS (key, unit, default, min, max, step), in its order (with the live switches as on main: four teams,
/// Boostball rams, arrows tilt); the test below reads rules.ts and fails if they differ
pub const RULE_DEFS: [(&str, u8, f64, f64, f64, f64); 98] = [
    ("raceLaps", U_PICK, 3.0, 1.0, 20.0, 1.0),
    ("raceStyle", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("raceTeams", U_ON, 0.0, 0.0, 1.0, 1.0),
    // (a gravity race on a Reach the goal map: goal.rs)
    ("gravRace", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("spleefRegrow", U_PICK, 0.0, 0.0, 20.0, 5.0),
    ("infectSlow", U_ON, 0.0, 0.0, 1.0, 1.0),
    // (Infection's hold to turn: Off, 0.5 s, 1 s, 2 s, infect.rs)
    ("infectHold", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("trailSecs", U_SEC, 4.0, 1.0, 15.0, 0.5),
    ("trailWins", U_PICK, 5.0, 1.0, 15.0, 1.0),
    ("knockWins", U_PICK, 5.0, 1.0, 15.0, 1.0),
    ("knockTeams", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("teams", U_PICK, 2.0, 2.0, 4.0, 1.0),
    ("miniTeams", U_PICK, 2.0, 2.0, 4.0, 1.0),
    ("hwWins", U_PICK, 3.0, 1.0, 15.0, 1.0),
    ("hwTeams", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("discStall", U_SEC, 3.0, 1.0, 10.0, 0.5),
    ("bbDemo", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("eggAnswer", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("physics", U_PICK, 0.0, 0.0, 1.0, 1.0),
    ("accel", U_PCT, 100.0, 50.0, 200.0, 5.0),
    ("topSpeed", U_PCT, 100.0, 50.0, 200.0, 5.0),
    ("bounce", U_PCT, 100.0, 0.0, 400.0, 10.0),
    ("jump", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("jumpHeight", U_PCT, 100.0, 50.0, 300.0, 10.0),
    ("airTags", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("doubleJump", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("classicWalls", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("boost", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("shape", U_PICK, 0.0, 0.0, 4.0, 1.0),
    ("boxy", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("wallJump", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("boostPower", U_PCT, 100.0, 25.0, 250.0, 5.0),
    ("superBoost", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("boostRespawn", U_SEC, 10.0, 1.0, 60.0, 1.0),
    ("bombRespawn", U_SEC, 30.0, 1.0, 120.0, 1.0),
    ("puLength", U_SEC, 20.0, 5.0, 60.0, 1.0),
    ("puRespawn", U_SEC, 60.0, 5.0, 180.0, 5.0),
    ("puFirst", U_SEC, 60.0, 0.0, 180.0, 5.0),
    ("puPreview", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("puMystery", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("puPickup", U_PICK, 0.0, 0.0, 1.0, 1.0),
    ("items", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_swap", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_blink", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("extraPu", U_PICK, 1.0, 0.0, 2.0, 1.0),
    ("pu_freeze", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_invis", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_shrink", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_grow", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_light", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_dash", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_magnet", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_repel", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_bouncy", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_brake", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_oil", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_mine", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("pu_grapple", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_shock", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_sitter", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_triple", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_walljump", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_glide", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_pound", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_jet", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_slowmo", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("pu_heavy", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("respawn", U_SEC, 3.0, 0.0, 10.0, 0.5),
    ("otRespawn", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("spawnPick", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("lives", U_PICK, 0.0, 0.0, 9.0, 1.0),
    ("overtime", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("clutch", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("otJuke", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("kiss", U_ON, 1.0, 0.0, 1.0, 1.0),
    ("collide", U_PICK, 0.0, 0.0, 4.0, 1.0),
    ("tagging", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("stomp", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("ffa", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("selfPop", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("holdWin", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("tether", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("sling", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("guard", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("shuffle", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("abilities", U_PICK, 0.0, 0.0, 9.0, 1.0),
    ("abRope", U_PICK, 1.0, 0.0, 2.0, 1.0),
    ("abReel", U_PICK, 1.0, 0.0, 2.0, 1.0),
    ("abFuel", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("abDeadly", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("abArrowFx", U_PICK, 0.0, 0.0, 3.0, 1.0),
    ("abHp", U_PICK, 0.0, 0.0, 6.0, 1.0),
    ("spares", U_PICK, 0.0, 0.0, 8.0, 1.0),
    ("minimap", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("chatBubbles", U_PICK, 0.0, 0.0, 2.0, 1.0),
    ("flagMarks", U_ON, 0.0, 0.0, 1.0, 1.0),
    ("eventMsgs", U_ON, 0.0, 0.0, 1.0, 1.0),
    // (Respawn timers: Allowed, Off for everyone; nothing in the room reads it, the clients do: client/game/respawnTimers.ts)
    ("respawnTimers", U_PICK, 0.0, 0.0, 1.0, 1.0),
];
/// the rules this room plays (the pu_ switches are checked by what they give: playable; collide and tagging: ballrules.rs)
/// (and the abilities' rules: abilities.rs, arrows.rs; Boost: boost.rs; item pads: items.rs; spare balls: spares.rs; Knockout's: knock.rs)
/// (and the looks: Minimap, Chat bubbles, Flag indicators, Game event messages, Respawn timers; nothing in the room reads them, the
/// clients do, from the room's settings; and Free for all, Bodyguards and Shuffle storm: teammech.rs; Bounciness: bounce.rs;
/// Powerup pickup and Mystery powerups: purules.rs; Team sling: teammech.rs; Tethers: tether.rs)
const PLAYED: &[&str] = &[
    "physics", "shape", "boxy", "knockWins", "knockTeams", "miniTeams", "teams", "holdWin", "accel", "topSpeed", "boostPower", "superBoost", "boostRespawn", "bombRespawn", "puLength", "puRespawn", "puFirst", "respawn", "otRespawn", "overtime", "otJuke", "kiss", "puPreview", "extraPu", "collide", "tagging", "selfPop", "spawnPick", "lives", "abilities", "abRope", "abReel", "abFuel", "abDeadly", "abArrowFx", "abHp", "boost", "items", "spares", "spleefRegrow", "hwWins", "hwTeams", "minimap", "chatBubbles", "flagMarks", "eventMsgs", "respawnTimers",
    // (rust-tiles-3: the modes' own rules, read live as on the Node room: race.rs, infect.rs, trails.rs, egg.rs
    // (Frisbee's stall), moderules.rs; boostball.rs (Ram pops, read every tick))
    "raceLaps",
    "raceStyle",
    "raceTeams",
    // (a gravity race: goal.rs)
    "gravRace",
    "infectSlow",
    // (hold to turn: infect.rs)
    "infectHold",
    "trailSecs",
    "trailWins",
    "discStall",
    "bbDemo",
    // (Eggball overtime's answer: eggot.rs)
    "eggAnswer",
    // (rust-tiles-3: Jump, Jump height and Air tags on a top-down map, jump.rs and air.rs; on a gravity map they do
    // nothing, grav_noop)
    "jump",
    "jumpHeight",
    "airTags",
    // (the Jump 3D rule's one jump in the air, engine/: on by default)
    "doubleJump",
    "classicWalls",
    "ffa",
    "guard",
    "shuffle",
    "bounce",
    "puMystery",
    "puPickup",
    "sling",
    "tether",
    // (clutch time: clutch.rs)
    "clutch",
    // (Wall jump: Map default, On, Off, read live, walljump.rs)
    "wallJump",
    // (Stomp: Map default, Off, Pop, Bounce only, read live, stomp.rs; gravity maps only, nothing on a top-down one)
    "stomp",
];
/// constants.ts CLASSIC_POWERUPS, OPT_IN_POWERUPS, GRAVITY_POWERUPS
const CLASSIC_PU: [&str; 3] = ["grip", "blast", "hunter"];
const OPT_IN_PU: [&str; 2] = ["swap", "blink"];
/// Rocket and Spin dash: only where a map's own pool places them (spinrocket.rs), whatever the extras and switches
const MAP_ONLY_PU: [&str; 2] = ["rocket", "spin"];
const GRAVITY_PU: [&str; 5] = ["triple", "walljump", "glide", "pound", "jet"];

/// Math.round
fn round(x: f64) -> f64 {
    (x + 0.5).floor()
}
/// a JSON number as JS writes it (an integer without a fraction)
fn jnum(v: f64) -> Value {
    if v.fract() == 0.0 && v.abs() < 9e15 { json!(v as i64) } else { json!(v) }
}

/// rules.ts cleanRules: known keys only, clamped to their range, snapped to their step, only the ones that differ
/// from the default
pub fn clean_rules(input: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    let Some(src) = input.as_object() else { return out };
    for &(key, unit, def, min, max, step) in RULE_DEFS.iter() {
        let raw = src.get(key).unwrap_or(&Value::Null);
        let mut v = match raw {
            Value::Bool(b) => if *b { 1.0 } else { 0.0 },
            Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
            Value::String(s) if !s.trim().is_empty() => s.trim().parse::<f64>().unwrap_or(f64::NAN),
            _ => f64::NAN,
        };
        if !v.is_finite() {
            continue;
        }
        if unit == U_ON {
            v = if v != 0.0 { 1.0 } else { 0.0 };
        } else {
            v = v.min(max).max(min);
            v = max.min(round((min + round((v - min) / step) * step) * 1000.0) / 1000.0);
        }
        if v != def {
            out.insert(key.to_string(), jnum(v));
        }
    }
    out
}
/// ruleValue: the rule's value, or its default
pub fn value(r: &Value, key: &str) -> f64 {
    r[key].as_f64().unwrap_or_else(|| RULE_DEFS.iter().find(|d| d.0 == key).map_or(0.0, |d| d.2))
}
pub fn on(r: &Value, key: &str) -> bool {
    value(r, key) != 0.0
}

/// rules.ts powerupsFor(rules, gravity, def.powerups) with mapPowerups.ts cleanMapPowerups (a custom game: rules given;
/// the gravity powerups only on a gravity map, gravity.rs, and kept there whatever extras says)
pub fn powerups_for(r: &Value, def: &Value) -> Vec<&'static str> {
    let grav = super::gravity::map_gravity(def) > 0.0;
    let extras = match value(r, "extraPu") as i64 { 1 => true, 0 => on(r, "physics"), _ => false };
    let extra = |k: &str| !CLASSIC_PU.contains(&k) && !OPT_IN_PU.contains(&k) && !MAP_ONLY_PU.contains(&k);
    let pool: Vec<&str> = def["powerups"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str()).collect());
    let pool: Vec<&'static str> = POWERUPS.iter().copied().filter(|k| pool.contains(k)).collect();
    if !pool.is_empty() {
        let set = |k: &str| r.get(format!("pu_{k}")).and_then(|v| v.as_f64());
        let fits = |k: &str| grav || !GRAVITY_PU.contains(&k);
        let xtra = |k: &str| extra(k) && !GRAVITY_PU.contains(&k);
        let mine = |k: &str| MAP_ONLY_PU.contains(&k) && pool.contains(&k) && set(k) != Some(0.0);
        let list: Vec<&'static str> = POWERUPS.iter().copied().filter(|k| mine(k) || (!MAP_ONLY_PU.contains(k) && ((pool.contains(k) && fits(k) && set(k) != Some(0.0) && (extras || !xtra(k))) || (set(k) == Some(1.0) && fits(k) && (extras || !xtra(k)))))).collect();
        if !list.is_empty() {
            return list;
        }
        return powerups_for(r, &json!({ "gravity": def["gravity"] }));
    }
    let opt: Vec<&'static str> = OPT_IN_PU.iter().copied().filter(|k| on(r, &format!("pu_{k}"))).collect();
    let mut out: Vec<&'static str> = CLASSIC_PU.to_vec();
    if extras {
        out.extend(POWERUPS.iter().copied().filter(|k| extra(k) && on(r, &format!("pu_{k}")) && (grav || !GRAVITY_PU.contains(k))));
    } else if grav {
        out.extend(GRAVITY_PU.iter().copied().filter(|k| on(r, &format!("pu_{k}"))));
    }
    out.extend(opt);
    out
}

/// whether this room plays these rules on this map (None) or why not
pub fn rules_problem(r: &Map<String, Value>, def: &Value) -> Option<String> {
    // (Jump, Jump height and Air tags do nothing on a gravity map: air.ts hopOn and airTagsOn never on one)
    let grav_noop = |k: &str| super::gravity::map_gravity(def) > 0.0 && matches!(k, "jump" | "jumpHeight" | "airTags" | "doubleJump");
    if let Some(k) = r.keys().find(|k| !PLAYED.contains(&k.as_str()) && !k.starts_with("pu_") && !grav_noop(k)) {
        return Some(k.clone());
    }
    let v = Value::Object(r.clone());
    let grav = super::gravity::map_gravity(def) > 0.0;
    // (abilities on a multi-layer map: each rope's and arrow's casts on its ball's floor, an arrow hitting only balls on
    // its floor, custom-layer-abilities: abilities.rs, arrows.rs)
    // (a multi-layer map: only the powerups layers.rs plays)
    if let Some(k) = powerups_for(&v, def).into_iter().find(|k| (!rotations::PLAYED_PU.contains(k) && !(grav && GRAVITY_PU.contains(k))) || !super::layers::pu_ok(def, k)) {
        return Some(format!("pu_{k}"));
    }
    None
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Choose your spawn (room.ts spawnPickOn): a custom game with the rule on
    pub(crate) fn spawn_pick_on(&self) -> bool {
        self.is_private && on(&self.settings["rules"], "spawnPick")
    }
    /// Room.pickSpawnPoint: while popped, the ball comes back at the team spawn it picked (its feature index), shown to
    /// everyone as a spawn spot; not in a game that places balls itself (Race, Eggball, a mini-game), nor for a map ball
    pub(crate) fn pick_spawn_point(&mut self, i: usize, fi: f64) {
        let p = &self.players[i];
        if p.alive || p.team == 0 || p.ext.home.is_some() || !self.spawn_pick_on() || p.spawn_choice.map_or(false, |c| c as f64 == fi) || self.tick >= p.respawn_at {
            return;
        }
        let team = p.team as usize;
        let Some(&fi) = self.spawn_fi[team].iter().find(|&&x| x as f64 == fi) else { return };
        // (a gravity map with checkpoints reached comes back at those, cps.rs)
        if self.race.is_some() || self.eggs.egg.is_some() || self.mini.is_some() || (self.grav.is_some() && self.checkpoints_count(i) > 0) {
            return;
        }
        self.players[i].spawn_choice = Some(fi);
        let at = self.pick_spawn(i);
        self.players[i].next_spawn = at;
        if let Some((x, y)) = at {
            self.events.push(Event::SpawnAt { id: self.players[i].id, x, y, l: self.spot_l(i), at: None, why: None });
        }
    }
    pub(crate) fn classic_walls(&self) -> bool {
        #[cfg(all(feature = "space", floor_only))]
        let marked = crate::expgate::onespace(self) || crate::engine::all3d();
        #[cfg(not(all(feature = "space", floor_only)))]
        let marked = crate::expgate::onespace(self);
        self.is_private && marked && on(&self.settings["rules"], "classicWalls")
    }
    /// Pop yourself (shared/selfPop.ts): a custom game with the rule on; not in the countdown or once it's over
    pub(crate) fn self_pop(&mut self, i: usize) {
        let p = &self.players[i];
        if self.is_private && on(&self.settings["rules"], "selfPop") && p.alive && p.team != 0 && !p.spare && self.phase != PHASE_COUNTDOWN && self.phase != PHASE_ENDED {
            self.pop(i, None, "self", None);
        }
    }
    /// room.ts setRules for the rules this room plays: physics and timers retuned from the base's Classic set (physFor,
    /// timingFor), the powerups it gives, every empty orb picking its next one again; a change in play makes the game
    /// custom to its end
    pub(crate) fn set_rules(&mut self, mut rules: Map<String, Value>) {
        // (a Rapier 3D room keeps today's hop off whatever the host sets, expgate.rs from_setup)
        if crate::expgate::onespace(self) {
            rules.insert("jump".into(), json!(2));
        }
        let was = self.settings["rules"].clone();
        let was_mystery = self.pz.mystery;
        let now = Value::Object(rules);
        if was != now && self.counting_now() {
            self.admin.rules_touched = true;
        }
        self.settings["rules"] = now;
        // (classic walls: the 3D room's world takes the rule at once; the page's predictor reopens on a rules change)
        #[cfg(all(feature = "space", floor_only))]
        {
            let c = self.classic_walls();
            if let Some(e) = self.eng.as_mut() {
                e.set_classic(c);
            }
        }
        self.rules_retune();
        // (retuneWorld: the white holes' cores take the walls' restitution, holes.rs)
        self.holes_retune();
        // (and every wall's, lip's and ball's, the contacts' and the world's own: Bounciness, bounce.rs)
        self.bounce_retune();
        let kinds: Vec<usize> = powerups_for(&self.settings["rules"], &self.map_def).iter().map(|k| pu_index(k)).collect();
        self.pu_kinds = kinds;
        self.pu_next.clear();
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind == FeatKind::Powerup && self.feats[fi].s == 0 {
                self.choose_next(fi);
            }
        }
        // (Powerup pickup, Mystery turned on or off: purules.rs)
        self.pr.shown.clear();
        self.pu_rules_set(was_mystery);
        // (the host's spare balls, spares.rs)
        self.sync_spares();
        // (the modes' own rules, read live as the Node room's modes do: moderules.rs)
        self.mode_rules_live();
    }
    /// physFor and timingFor from the set's numbers (the base's Classic, or TagBalls over it: physset.rs; a map change
    /// builds from the base again: custom_sync, and the holes take the set again, nextgame.rs)
    pub(crate) fn rules_retune(&mut self) {
        let r = self.settings["rules"].clone();
        // (the set: Classic, the base's, or TagBalls over it, physset.rs)
        let ph = &self.phys_base();
        let tm = &self.next.base["timing"];
        let p = |k: &str| ph[k].as_f64().unwrap_or(0.0);
        let (a, s, bp) = (value(&r, "accel") / 100.0, value(&r, "topSpeed") / 100.0, value(&r, "boostPower") / 100.0);
        self.accel = p("accel") * a;
        self.phys.grip_accel = p("gripAccel") * a;
        self.phys.speed_tile_accel = p("speedTileAccel") * a;
        self.phys.grip_speed_tile_accel = p("gripSpeedTileAccel") * a;
        self.max_speed = p("maxSpeed") * s;
        self.phys.max_speed = p("maxSpeed") * s;
        self.phys.grip_max_speed = p("gripMaxSpeed") * s;
        self.phys.speed_tile_max = p("speedTileMax") * s;
        self.phys.boost_to = p("boostTo") * bp;
        self.phys.boost_impulse = p("boostImpulse") * bp;
        // (the set's own numbers, physset.rs)
        self.phys.pop_radius = p("popRadius");
        self.phys.pop_impulse = p("popImpulse");
        self.phys.pop_all = p("popAll") != 0.0;
        self.phys.boost_radius = p("boostRadius");
        self.phys.portal_radius = p("portalRadius");
        self.phys.portal_shove_radius = p("portalShoveRadius");
        self.phys.portal_shove_impulse = p("portalShoveImpulse");
        // (ex.P: the black holes pull by the set's law, holes.rs)
        if let Some(h) = self.holes.as_mut() {
            h.set_law(ph);
        }
        self.phys.super_boost = on(&r, "superBoost") && p("superBoost") != 0.0;
        // (Bounciness: the walls' and balls' restitution, bounce.rs)
        (self.phys.wall_restitution, self.phys.ball_restitution) = super::bounce::restitution_for(&r, ph);
        // (timingFor: the base's timers, or every one from the rules once any is set, each its rule's value or default)
        let any = ["boostRespawn", "bombRespawn", "puLength", "puRespawn", "puFirst", "respawn"].iter().any(|k| r.get(*k).is_some());
        let td = |k: &str, rule: &str| if any { round(value(&r, rule) * 60.0) as u32 } else { tm[k].as_u64().unwrap_or(0) as u32 };
        self.phys.boost_cooldown = td("boostCooldown", "boostRespawn");
        self.phys.bomb_cooldown = td("bombCooldown", "bombRespawn");
        self.phys.powerup_duration = td("powerupDuration", "puLength");
        self.phys.powerup_respawn = td("powerupRespawn", "puRespawn");
        self.phys.powerup_first = td("powerupFirstSpawn", "puFirst");
        self.phys.respawn_ticks = td("respawnTicks", "respawn");
        // (a gravity map's own acceleration and top speed scale the same, gravity.rs)
        self.grav_retune();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// (rust-minimaps-2) a recording's private room on a map with its own game (MapDef.game): the constructor's
    /// takeMapGame sets the map's rules, then the host's rules as the recording holds them stay (zero values too), as the
    /// recorder sets them straight onto settings.rules after the constructor; Ram pops off with bbDemo 0
    #[test]
    fn host_rules_on_a_map_game() {
        let map0: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/umini-boostball-flgs.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let room_with = |game: Value, host: Value| {
            let mut map = map0.clone();
            map["game"] = game;
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = json!(true);
            base["settings"] = json!({ "rules": host });
            base["players"] = json!([{ "name": "A", "team": 1 }]);
            base["fillTo"] = json!(1);
            let mut room = crate::room::Room::from_map(&map, &base, &[1]).expect("map engine");
            room.step();
            room
        };
        // (an empty game block: the host's rules kept, a zero value included)
        let r = room_with(json!({}), json!({ "bbDemo": 0 }));
        assert_eq!(r.settings["rules"], json!({ "bbDemo": 0 }));
        assert!(!r.sim.bb_ram);
        let r = room_with(json!({ "teamSize": 3 }), json!({}));
        assert_eq!(r.settings["rules"], json!({}));
        assert!(r.sim.bb_ram);
        // (the map's own rules and the host's: the host's are the settings; without the host's, the map's own)
        let r = room_with(json!({ "rules": { "respawn": 2 } }), json!({ "bbDemo": 0, "selfPop": 1 }));
        assert_eq!(r.settings["rules"], json!({ "bbDemo": 0, "selfPop": 1 }));
        assert!(!r.sim.bb_ram);
        let r = room_with(json!({ "rules": { "respawn": 2 } }), json!({ "respawn": 2 }));
        assert_eq!(r.settings["rules"], json!({ "respawn": 2 }));
    }
    #[test]
    fn cleaned_as_rules_ts() {
        let c = clean_rules(&json!({ "accel": 147, "topSpeed": "120", "kiss": false, "overtime": true, "respawn": 2.26, "nope": 3, "bounce": 100, "puLength": 999 }));
        assert_eq!(Value::Object(c), json!({ "accel": 145, "topSpeed": 120, "respawn": 2.5, "puLength": 60, "kiss": 0 }));
        // (the defaults: three classic kinds and the extras on by default)
        assert_eq!(powerups_for(&json!({}), &json!({})), vec!["grip", "blast", "hunter", "freeze", "dash", "oil", "grapple", "shock", "sitter", "slowmo"]);
        assert_eq!(powerups_for(&json!({ "extraPu": 2 }), &json!({})), vec!["grip", "blast", "hunter"]);
        assert_eq!(powerups_for(&json!({ "pu_oil": 0, "pu_swap": 1 }), &json!({})), vec!["grip", "blast", "hunter", "freeze", "dash", "grapple", "shock", "sitter", "slowmo", "swap"]);
        // (every flat-map kind plays since the extra powerups' port, powers.rs: Swap switched on is played)
        assert!(rules_problem(&clean_rules(&json!({ "pu_swap": 1, "pu_invis": 1, "pu_heavy": 1 })), &json!({})).is_none());
        assert!(rules_problem(&clean_rules(&json!({ "accel": 150, "pu_oil": 0, "kiss": 0 })), &json!({})).is_none());
        assert!(rules_problem(&clean_rules(&json!({ "bounce": 150 })), &json!({})).is_none());
        // (Lives, Pop yourself, Choose your spawn and spare balls are played)
        assert!(rules_problem(&clean_rules(&json!({ "lives": 3, "selfPop": 1, "spawnPick": 1, "spares": 2 })), &json!({})).is_none());
        // (Free for all, Bodyguards, Shuffle storm: teammech.rs)
        assert!(rules_problem(&clean_rules(&json!({ "ffa": 1, "guard": 1, "shuffle": 1 })), &json!({})).is_none());
        // (the looks: every value of each)
        for v in [1, 2] {
            assert!(rules_problem(&clean_rules(&json!({ "minimap": v, "chatBubbles": v, "flagMarks": 1, "eventMsgs": 1 })), &json!({})).is_none());
        }
        // (Clutch time off: clutch.rs)
        assert!(rules_problem(&clean_rules(&json!({ "clutch": 0 })), &json!({})).is_none());
        assert!(clean_rules(&json!({ "clutch": 1 })).is_empty());
        // (Eggball overtime's answer off: eggot.rs)
        assert!(rules_problem(&clean_rules(&json!({ "eggAnswer": 0 })), &json!({})).is_none());
        assert!(clean_rules(&json!({ "eggAnswer": 1 })).is_empty() && on(&json!({}), "eggAnswer"));
        // (Respawn timers: Off for everyone kept and played, nothing in play reads it; Allowed is the default, left out)
        assert_eq!(Value::Object(clean_rules(&json!({ "respawnTimers": 1 }))), json!({ "respawnTimers": 1 }));
        assert!(clean_rules(&json!({ "respawnTimers": 0 })).is_empty());
        assert!(rules_problem(&clean_rules(&json!({ "respawnTimers": 1 })), &json!({})).is_none());
    }
    /// RULE_DEFS as rules.ts has them (its RULE_DEFS lines read from the file)
    #[test]
    fn double_jump_on_by_default() {
        assert!(on(&json!({}), "doubleJump"), "on with no key");
        assert!(!on(&json!({ "doubleJump": 0 }), "doubleJump"));
        assert_eq!(clean_rules(&json!({ "doubleJump": 1 })).len(), 0, "the default is not kept");
    }
    #[test]
    fn rule_defs_match_rules_ts() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/rules.ts")).unwrap();
        for k in ["accel", "topSpeed", "boostPower", "respawn", "puLength", "kiss", "overtime", "otJuke", "extraPu"] {
            assert!(src.contains(&format!("key: '{k}'")), "{k} missing from rules.ts");
        }
        assert!(src.contains("{ key: 'accel', group: 'Movement', label: 'Acceleration', def: 100, min: 50, max: 200, step: 5, unit: '%' }"));
        assert!(src.contains("{ key: 'respawn', group: 'Respawns', label: 'Respawn delay', def: sec(TIMING.respawnTicks), min: 0, max: 10, step: 0.5, unit: 's' }"));
    }
}
