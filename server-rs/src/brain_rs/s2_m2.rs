//! M2's mini-games in the brain's copy, one entry point per BrainWorld hook (s2.rs calls these): Dodgeball (groupE,
//! s2_mini_e.rs), Tilt maze (groupF, s2_mini_f.rs), Arrows and Death arrows (groupG, s2_mini_g.rs), Wisp (groupI,
//! s2_mini_i.rs), and Volleyball and Basketball (groupF, s2_mini_f.rs) on their side-view maps (gravBrain.ts GRAV_MINIS),
//! their own bot code on what the copy knows (Volleyball's ball from its block, modeBrain.ts volleyBlock; Basketball's:
//! room.egg, from the state's egg block).
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::s2_mini_e::{throws_json, Dodge};
use super::s2_mini_f::{Hoops, Tilt, Volley};
use super::s2_mini_g::Arrows;
use super::s2_mini_i::Wisp;
use super::world::{Level, Phase, Room};

/// the map's mini-game, when it is one of M2's
pub fn mini_of(def: &Value) -> Option<&str> {
    if def["mode"].as_str() != Some("mini") {
        return None;
    }
    def["mini"].as_str().filter(|m| matches!(*m, "dodge" | "wisp" | "arrows" | "deatharrows" | "tilt" | "volley" | "ledgearrows" | "hoops"))
}

/// a game of M2's the Rust brain plays: a top-down map of one floor that the copy's parse reads as the TypeScript's
/// (world.rs plays() with the mini's own pieces allowed: the Arrows games' abilities, Tilt maze's tilt), with its bots
/// of the levels decide has
pub fn plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    let Some(m) = mini_of(def) else { return false };
    // (Volleyball, Ledge arrows and Basketball on a side-view map of one layer, gravBrain.ts gravBrainPlays; the rest
    // top-down. tsoff-7: those three top-down too, a map with its gravity taken off, of one floor or of layers
    // (gravBrain.ts flatGravMiniPlays, gravbrain.rs flat_grav_mini): their games' top-down bot code, as the TypeScript
    // copy runs it there)
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    if grav && !matches!(m, "volley" | "ledgearrows" | "hoops") {
        return false;
    }
    if m == "hoops" && !hoops_map_ok(def) {
        return false;
    }
    let mut d2 = def.clone();
    d2["mode"] = Value::from("ctf");
    d2["mini"] = Value::Null;
    d2["goal"] = Value::Null;
    // (Basketball: the ball's spot 'e' is the egg's, room.egg)
    if m == "hoops" {
        if let Some(rows) = d2["tiles"].as_array_mut() {
            for r in rows.iter_mut() {
                if let Some(t) = r.as_str() {
                    *r = Value::from(t.replace('e', "."));
                }
            }
        }
        // (and a layer's, tsoff-7)
        {
            for l in d2["layers"].as_array_mut().into_iter().flatten() {
                for r in l["tiles"].as_array_mut().into_iter().flatten() {
                    if let Some(t) = r.as_str() {
                        *r = Value::from(t.replace('e', "."));
                    }
                }
            }
        }
    }
    if matches!(m, "arrows" | "deatharrows" | "ledgearrows") {
        d2["abilities"] = Value::Null;
    }
    if m == "volley" {
        if let Some(o) = d2.as_object_mut() {
            for k in ["jump", "boost", "puRotate"] {
                o.remove(k);
            }
        }
    }
    // (tsoff-7: a side-view map of layers, gravbrain.rs grav_mini_bots: the copy on its floors as a side-view mode's
    // (world.rs plays_on, s2_modes.rs C_MODE_MARK), a layer's pieces too, which pieces_of merges as piecesBase does)
    if grav && def["layers"].as_array().is_some_and(|l| !l.is_empty()) {
        d2[super::s2_grav::C_MODE_MARK] = Value::Bool(true);
        d2[super::s2_grav::LAYER_PIECES_MARK] = Value::Bool(true);
    }
    let d0 = d2.clone();
    super::s2_modes::balls_aside(&d0, &mut d2, settings);
    super::s2_mini::haz_aside(m, def, &mut d2, settings);
    // (abilities and item pads in Dodgeball, Wisp and Tilt maze: s2b.rs plays them, s2_abil.rs MODE_ABIL)
    // (brain-ports-d-08a: Basketball as a flag game of its own reads its map, s2_mini.rs flag_read: a layer's hazards and
    // map balls, item pads; every game of M2's since brain-ports-d-10b)
    super::s2_abil::mode_gate(def, &mut d2, settings, levels) || super::s2_mini::flag_read(m, def, d0, settings, levels)
}

/// a Basketball map whose throws the brain flies as the TypeScript copy does: s2_egg.rs's walls (the tiles' walls,
/// one-way tiles, doors, button walls and spike posts) are all its world has that stops the ball, so no loops, rails or
/// kickers (pieces.ts builds those as walls), and none of what egg_map_ok refuses
fn hoops_map_ok(def: &Value) -> bool {
    if super::s2_egg::room_walls(def) {
        return true;
    }
    let mut e = def.clone();
    e["mode"] = Value::from("egg");
    e["gravity"] = Value::from(0);
    if def["layers"].as_array().map_or(true, |l| l.is_empty()) {
        if let Some(a) = e["objects"].as_array_mut() {
            a.retain(|o| !o["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k)));
        }
    }
    let rows = def["tiles"].as_array().map_or(&[][..], |r| &r[..]);
    // (layers too since tsoff-7: egg_map_ok takes them since brain-last; lmini-hoops, lflat-hoops)
    super::s2_egg::egg_map_ok(&e) && !rows.iter().any(|r| r.as_str().is_some_and(|t| t.contains(['q', 's', '/', ','])))
}

/// Math.random draws the mode's constructor makes in `new Room` (room.ts loadMap's makeMode, after the salt and before
/// the orbs' first picks): Wisp's seed
pub fn ctor_draws(def: &Value) -> usize {
    usize::from(mini_of(def) == Some("wisp"))
}

/// one of M2's games as the brain's copy keeps its mode object
pub enum M2 {
    Dodge(Box<Dodge>),
    Wisp(Box<Wisp>),
    Arrows(Box<Arrows>),
    Tilt(Box<Tilt>),
    Volley(Box<Volley>),
    Hoops(Box<Hoops>),
}

impl M2 {
    /// the mode the copy's Room makes on this map (None: not one of M2's)
    pub fn new(room: &Room) -> Option<M2> {
        Some(match mini_of(&room.map.def)? {
            "dodge" => M2::Dodge(Box::new(Dodge::new(room))),
            "wisp" => M2::Wisp(Box::new(Wisp::new(room))),
            "arrows" | "deatharrows" | "ledgearrows" => M2::Arrows(Box::new(Arrows::new(room))),
            "volley" => M2::Volley(Box::new(Volley::new(room))),
            "hoops" => M2::Hoops(Box::default()),
            _ => M2::Tilt(Box::default()),
        })
    }
    fn base(&mut self) -> &mut super::m2_pending::MiniBase {
        match self {
            M2::Dodge(g) => &mut g.base,
            M2::Wisp(g) => &mut g.base,
            M2::Arrows(g) => &mut g.base,
            M2::Tilt(g) => &mut g.base,
            M2::Volley(g) => &mut g.base,
            M2::Hoops(g) => &mut g.base,
        }
    }
    fn base_ref(&self) -> &super::m2_pending::MiniBase {
        match self {
            M2::Dodge(g) => &g.base,
            M2::Wisp(g) => &g.base,
            M2::Arrows(g) => &g.base,
            M2::Tilt(g) => &g.base,
            M2::Volley(g) => &g.base,
            M2::Hoops(g) => &g.base,
        }
    }

    /// BrainWorld.onMessage's mode part for one state, after the balls are placed: the block kept (`json`: this state's,
    /// None when it has none: the last one stands) and put back into the mode (modeFromState: brainIn, the abilities'
    /// state, the end hold), the tick the room's bots think at, the countdown's end (Mini.start and the game's begin),
    /// syncAbilities; then BrainWorld's held rule on the state's own phase and phase end. `tail`: the state's blocks
    pub fn on_state(&mut self, room: &mut Room, json: Option<&str>, tail: &[u8], tick: u32, phase: Phase, phase_ends: i64, rng: &mut super::rng::Rng) -> bool {
        if let Some(j) = json {
            self.base().json = Some(j.to_string());
        }
        // (powerBrain.ts powerFromState: no mode block heard (Ledge arrows on its side-view map, whose room sends none),
        // each ball's ability state from the Thrusters headings (kind 10) and the powerup block's ability part (kind 11),
        // every state; a ball neither lists has none. Before, Ledge arrows' bots drew during their Arrows rest)
        if let (true, M2::Arrows(g)) = (self.base_ref().json.is_none(), &mut *self) {
            g.abil.power_in(room, super::s2_modes::blocks_tail(tail).abil, &super::s2_modes::power_rows(tail));
        }
        let b: Option<Value> = self.base_ref().json.as_deref().and_then(|j| serde_json::from_str(j).ok());
        if let Some(b) = &b {
            match self {
                M2::Dodge(g) => g.brain_in(room, b),
                M2::Wisp(g) => g.brain_in(room, b),
                M2::Arrows(g) => g.brain_in(room, b),
                M2::Tilt(g) => g.brain_in(room, b),
                // (Volleyball's block, brain-volley: the rally's data and the ball)
                M2::Volley(g) => g.brain_in(room, b, rng),
                // (no block: Basketball's ball is the egg)
                M2::Hoops(_) => {}
            }
            self.base().end_hold = b["h"].as_f64();
        }
        room.tick = tick as i64 + 1;
        if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
            room.phase = Phase::Playing;
            match self {
                M2::Wisp(g) => g.start(room),
                M2::Dodge(g) => {
                    let _ = g.base.start(room, 60.0);
                }
                M2::Arrows(g) => {
                    let _ = g.base.start(room, 90.0_f64.min(arrows_secs(&room.map.def)));
                }
                M2::Tilt(g) => {
                    let _ = g.base.start(room, 100.0);
                }
                M2::Volley(g) => g.start(room, rng),
                M2::Hoops(g) => {
                    let _ = g.base.start(room, 90.0);
                }
            }
        }
        if let M2::Arrows(g) = self {
            g.sync(room);
        }
        self.base_ref().held(phase, phase_ends, room.tick)
    }

    /// room.mode.botTarget(me)
    pub fn mode_aim(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        match self {
            M2::Dodge(g) => g.bot_target(cx, me),
            M2::Wisp(g) => g.bot_target(cx, me),
            M2::Arrows(g) => g.bot_target(cx, me),
            M2::Tilt(g) => g.bot_target(cx, me),
            M2::Volley(g) => g.bot_target(cx, me),
            M2::Hoops(g) => g.bot_target(cx, me),
        }
    }

    /// after a live bot's think: the game's abilities (abBotKeys: the Arrows games)
    pub fn after_think(&mut self, cx: &mut Ctx, me: usize, keys: i64, lv: Level) -> i64 {
        match self {
            M2::Arrows(g) => g.abil.bot_keys(cx, me, keys, lv),
            _ => keys,
        }
    }
    /// the aim a live bot holds after its think, 0 none
    pub fn aim_of(&self, id: u8) -> u32 {
        match self {
            M2::Arrows(g) if g.abil.cfg.is_some() => g.abil.aim_of(id),
            _ => 0,
        }
    }

    /// room.mode.brainOut(), after every bot's keys, as its JSON fields (without the braces) for the keys' tail; None:
    /// nothing
    pub fn brain_out(&self, cx: &mut Ctx) -> Option<String> {
        match self {
            M2::Dodge(g) => {
                let lvl = |id: u8| cx_level(cx.room, id);
                let lv: Vec<(u8, Option<Level>)> = cx.room.players.iter().map(|p| (p.id, lvl(p.id))).collect();
                let t = g.brain_out(cx, &|id| lv.iter().find(|e| e.0 == id).and_then(|e| e.1))?;
                let j = throws_json(&t);
                Some(j[1..j.len() - 1].to_string())
            }
            _ => None,
        }
    }

    /// Room.addPlayer's mode.joined (minis/base.ts): someone mid-round of an elimination game waits for the next one,
    /// popped (a leave: pickSpawn again) when alive
    pub fn joined(&self, room: &Room, i: usize) -> bool {
        let elim = matches!(self, M2::Dodge(_) | M2::Arrows(_));
        let pop = elim && self.base_ref().on && matches!(room.phase, Phase::Playing | Phase::Overtime) && room.players[i].alive;
        if pop {
            super::m2_pending::cov(53);
        }
        pop
    }
}

impl M2 {
    /// Mini.joined's outNow, in the copy: someone mid-round of an elimination game is out this round. On a map whose
    /// room sends no block of the mode (a side-view one, modeBrain.ts modeBrainPlays) the copy's list is all there is;
    /// with a block, the next state's list stands, as in the TypeScript (tsoff-7)
    pub fn joined_out(&mut self, room: &Room, i: usize) {
        let elim = matches!(self, M2::Dodge(_) | M2::Arrows(_));
        if elim && self.base_ref().on && matches!(room.phase, Phase::Playing | Phase::Overtime) {
            let id = room.players[i].id;
            let b = self.base();
            if !b.outs.contains(&id) {
                b.outs.push(id);
            }
        }
    }
}

/// botLevelOf for a bot in a mini-game (Elite at most), None for a person
fn cx_level(room: &Room, id: u8) -> Option<Level> {
    let l = room.player(id)?.level?;
    Some(if l == Level::Expert { Level::Elite } else { l })
}

/// MiniDef.secs of the Arrows games: Arrows 90 (ARROWS_TILT_LIVE), Death arrows 60, Ledge arrows 75
fn arrows_secs(def: &Value) -> f64 {
    match def["mini"].as_str() {
        Some("deatharrows") => 60.0,
        Some("ledgearrows") => 75.0,
        _ => 90.0,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    /// (tsoff-7) the 14 gate shapes of custom maps (the site's census sent them to the TypeScript room): the Rust brain
    /// plays each at every level, as harness A and C prove on their recordings; the gravity minis and the side-view
    /// goal courses of layers stay refused with a layer that is not tiles only or with Paint's teams beside
    #[test]
    fn gate_shapes_played() {
        let levels = ["trainee", "rookie", "regular", "elite", "expert"];
        for f in ["lmini-heavy", "lmini-hoops", "lmini-ledges", "lmini-volley", "gct-lgrav-infect", "gct-lgrav-knock", "gct-lgrav-race", "lflat-hoops", "lflat-ledges", "lflat-volley", "lggoal-coins", "lggoal-ctf", "lggoal-first", "umini-skate-tils", "gap5-flat-hoops", "gap5-flat-ledges", "gap5-flat-volley"] {
            let p = format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"));
            let def: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
            for l in levels {
                assert!(super::super::world::plays_any(&def, &json!({}), &[l]), "{f} at {l}");
            }
        }
        // (Heavyweights on layers: tiles only)
        let p = format!("{}/maps/lmini-heavy.json", env!("CARGO_MANIFEST_DIR"));
        let mut def: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        def["layers"][0]["objects"] = json!([{ "kind": "sign", "x": 3.5, "y": 3.5 }]);
        assert!(!super::super::world::plays_any(&def, &json!({}), &["elite"]));
        let p = format!("{}/maps/umini-volley-keys.json", env!("CARGO_MANIFEST_DIR"));
        let vk: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        for l in levels {
            assert!(super::plays(&vk, &json!({}), &[l]), "umini-volley-keys at {l}");
        }
        // (brain-ports-d-08c: on its map of layers too)
        let p = format!("{}/maps/mvl-volley.json", env!("CARGO_MANIFEST_DIR"));
        let lv: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
        for l in levels {
            assert!(super::plays(&lv, &json!({}), &[l]), "mvl-volley at {l}");
        }
        // (brain-ports-d-10b: every game of M2's reads its map as a flag game of its own, s2_mini.rs flag_read)
        for g in ["dodge", "wisp", "arrows", "deatharrows", "tilt", "volley", "ledgearrows"] {
            for f in [format!("r3f-{g}"), format!("r3l-{g}")] {
                let p = format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"));
                let d: Value = serde_json::from_str(&std::fs::read_to_string(&p).unwrap()).unwrap();
                for l in levels {
                    assert!(super::super::world::plays_any(&d, &json!({}), &[l]), "{f} at {l}");
                }
            }
        }
        // (the rest of M2's games stay top-down only)
        assert!(!super::plays(&json!({ "mode": "mini", "mini": "dodge", "gravity": 11, "tiles": ["#####", "#...#", "#####"] }), &json!({}), &["elite"]));
    }
}
