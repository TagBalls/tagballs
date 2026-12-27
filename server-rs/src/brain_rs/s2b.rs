//! S2-B's part of scope 2, as the shared hooks reach it (s2.rs, S2-A's, calls these): Knockout's main mode
//! (s2_knock.rs) and item pads (s2_items.rs) in the brain's copy, the way BrainWorld (botBrainWorld.ts) runs them around
//! the bots' thinks: the blocks into the copy once a state, the mode's keys in decide, the item keys after a think, the
//! aims on the keys' tail.
use super::bot::{Ctx, Skill};
use super::rng::Rng;
use super::s2_abil::Abil;
use super::s2_items::Items;
use super::s2_knock::{is_knock, tail_blocks, Knock};
use super::world::{Level, Phase, Room};

/// S2-B's per-room books (inside s2::S2Books; they go with the map, as world.rs's Books do)
#[derive(Default)]
pub struct S2bBooks {
    /// Knockout's mirror (made on the first state on a Knockout map of one floor)
    pub knock: Option<Box<Knock>>,
    /// the mode's block last heard (BrainWorld.modeJson)
    pub mode_json: Option<String>,
    /// the item pads and each ball's item (BrainWorld.itemsJson in it)
    pub items: Items,
    /// this state: whether the field holds still (BrainWorld's `held`), and the state's phase end (the countdown's end as
    /// the bots read it, for the item keys)
    pub held: bool,
    pub phase_ends: i64,
    /// a flag game's abilities (abBotKeys after each think; Knockout picks its own)
    pub abil: Abil,
}

impl S2bBooks {
    /// a ball gone from the copy (world.rs roster): the bots' item and ability memories are the Player object's
    /// (WeakMaps), so a ball made again under its id starts with none
    pub fn forget(&mut self, id: u8) {
        self.items.forget(id);
        self.abil.forget(id);
    }
}

fn flag_game(def: &serde_json::Value) -> bool {
    matches!(def["mode"].as_str().unwrap_or("ctf"), "ctf" | "nf")
}

/// the free objects a top-down Knockout map may carry: the kinds its recordings prove (b7's knock set, the corpus's
/// gap-knock-objs, kick2-knock, pads-knock, gap12-items-knock; item pads and map balls as before; brain-rest-5's on
/// a sumo ring and a floor: cannons, springs, fans, low gravity and flip zones, rails, the hazards pack's objects (saws,
/// platforms, moving floors, crushers, lasers, spike traps), movable blocks and anvils)
pub(crate) const KNOCK_OBJS: [&str; 31] = [
    "sign", "gate", "block", "magnet", "spike", "bumper", "boost", "powerup", "portal", "water", "conveyor", "blackhole", "whitehole", "band", "kicker", "item", "tilt", "ball",
    "cannon", "spring", "fan", "lowg", "flip", "rail", "saw", "platform", "mfloor", "crusher", "laser", "trap", "anvil",
];

/// a Knockout map the Rust brain plays: Knockout's main mode on one floor (layers: not yet), top-down or on a gravity
/// map (knockKit.ts has no gravity branch), with free objects of the kinds recorded (KNOCK_OBJS: the
/// kit's sight lines meet them in s2_knock.rs's Rust room on the map; the orbs they add are ParsedMap's features,
/// view.rs add_objects, and draw with the tiles'); a gravity map with nothing else the recordings lack (the hazards
/// pack, wall pieces, drawn walls, contraptions, props, terrain, item pads by rule)
pub fn plays(def: &serde_json::Value) -> bool {
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    let layers: &[serde_json::Value] = def["layers"].as_array().map_or(&[], |a| &a[..]);
    if !is_knock(def) {
        return false;
    }
    // (a side-view layered map, brain-last-1: layers of tiles only, without pieces or hazard tiles (lgrav-knock); the
    // kit's sight lines on the bot's own floor, s2_knock.rs hook_cast)
    if grav && !layers.is_empty() {
        let tiles_only = layers.iter().all(|l| l.as_object().is_some_and(|o| o.keys().all(|k| crate::room::layers::LAYER_KEYS.contains(&k.as_str()) || k == "drawn")));
        if !tiles_only {
            return false;
        }
    }
    let objs_ok = def["objects"].as_array().map_or(true, |l| l.iter().all(|o| o["kind"].as_str().is_some_and(|k| KNOCK_OBJS.contains(&k))));
    if !objs_ok {
        return false;
    }
    if grav {
        if ["props", "balls", "items"].iter().any(|k| super::w3shared::truthy(&def[*k])) {
            return false;
        }
    }
    true
}

/// once a state, after its balls are placed and before any bot thinks (BrainWorld.onMessage): the mode's block into
/// Knockout's mirror (modeFromState), the items' block (itemsFromState), the countdown's end (Knockout.start, brainStart),
/// the game's abilities (syncAbilities); and the held rule. `tail`: the state's blocks after the base (world.rs
/// Room.blocks); `phase`, `phase_ends`: the state's own (BrainWorld reads s.phase, not the copy's)
pub fn state_in(b: &mut S2bBooks, room: &mut Room, tail: &[u8], tick: u32, phase: Phase, phase_ends: i64, feats: &[(usize, i32, i64)], rng: &mut Rng) {
    let blocks = tail_blocks(tail);
    b.held = false;
    b.phase_ends = phase_ends;
    if let Some(m) = blocks.mode {
        b.mode_json = Some(m);
    }
    if plays(&room.map.def) {
        if b.knock.is_none() {
            b.knock = Some(Box::new(Knock::new(room)));
        }
        let k = b.knock.as_mut().unwrap();
        for &(i, st, u) in feats {
            if let Some(f) = k.feat.get_mut(i) {
                *f = (st as i64, u);
            }
        }
        if let Some(j) = b.mode_json.as_deref() {
            k.brain_in(room, j);
        } else {
            // (no mode block heard: Knockout on a side-view map of layers; each ball's ability state from kinds 10 and 11)
            k.power_abs(room, super::s2_modes::blocks_tail(tail).abil, &super::s2_modes::power_rows(tail));
        }
    }
    if let Some(j) = blocks.items {
        b.items.json = Some(j);
    }
    b.items.items_in(room);
    let mode_abil = super::s2_abil::mode_abil(&room.map.def);
    if mode_abil || flag_game(&room.map.def) {
        b.abil.sync(room);
        if b.mode_json.is_none() {
            // (a game without a mode block (a flag game, Eggball): every state, each ball's ability state from the
            // Thrusters headings (kind 10) and the powerup block's ability part (kind 11), powerBrain.ts powerFromState;
            // a ball neither lists has none)
            b.abil.power_in(room, super::s2_modes::blocks_tail(tail).abil, &super::s2_modes::power_rows(tail));
        } else if mode_abil {
            // (a mode's game: modeFromState puts every ball's ability state from the block ("a") on the copy's balls)
            let v: serde_json::Value = serde_json::from_str(b.mode_json.as_deref().unwrap()).unwrap_or(serde_json::Value::Null);
            if v["a"].is_array() {
                b.abil.ab_in(&v);
            }
        }
    }
    let Some(k) = b.knock.as_mut() else { return };
    // (a mode's game: the tick the room's bots think at, and the countdown's end as they see it)
    room.tick = tick as i64 + 1;
    if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
        room.phase = Phase::Playing;
        k.start(room, rng);
    }
    k.sync(room);
    b.held = (phase == Phase::Ended && k.end_hold.map_or(true, |h| room.tick >= h)) || (phase == Phase::Playing && phase_ends > 0 && room.tick >= phase_ends && !k.plays_on(room));
}

/// decide's room.mode?.botKeys for Knockout (None: no mode keys here); `sk`: the thinking bot's skill
pub fn knock_keys(b: &mut S2bBooks, room: &Room, rng: &mut Rng, me: usize, sk: &Skill) -> Option<i64> {
    b.knock.as_mut()?.bot_keys(room, rng, me, Some(sk))
}

/// after a live bot's think on a state the field doesn't hold on (BrainWorld's order): a flag game's ability keys and
/// aim (abBotKeys), then the item keys (botItems.ts itemBotKeys, while the game has item pads). `b` is taken out of the
/// books for the call (the Ctx holds them); `lv`: botLevelOf
pub fn after_think(b: &mut S2bBooks, cx: &mut Ctx, me: usize, keys: i64, lv: Level) -> i64 {
    let mut k = keys;
    // (botLevelOf: a mini-game plays an Expert at Elite)
    let alv = if lv == Level::Expert && super::s2_mini::mini_id(&cx.room.map.def).is_some() { Level::Elite } else { lv };
    if b.knock.is_none() && b.abil.cfg.is_some() {
        k = b.abil.bot_keys(cx, me, k, alv);
    }
    if b.items.json.is_some() && b.items.on(cx.room) {
        // (the countdown's end as the room's bots see it: a flag room's copy keeps the state's phase, so only here)
        let ph = if cx.room.phase == Phase::Countdown && cx.room.tick >= b.phase_ends { Phase::Playing } else { cx.room.phase };
        k = b.items.bot_keys(cx, me, k, alv, ph);
    }
    k
}

/// the aim this live bot holds after its think (BrainWorld's aims, abilities on), 0 none
pub fn aim_after(b: &S2bBooks, room: &Room, i: usize) -> u32 {
    match b.knock.as_ref() {
        Some(k) if k.cfg.is_some() => k.aim_of(room.players[i].id),
        Some(_) => 0,
        None if b.abil.cfg.is_some() => b.abil.aim_of(room.players[i].id),
        None => 0,
    }
}

/// Room.addPlayer's mode.joined: true when the copy pops this new ball (a leave: pickSpawn again). Knockout's mode is
/// there from the copy's making (its round empty until a state's block says who is in it), and the copy starts playing
pub fn joined(b: &S2bBooks, room: &Room, i: usize) -> bool {
    let p = &room.players[i];
    plays(&room.map.def) && matches!(room.phase, Phase::Playing | Phase::Overtime) && p.alive && !b.knock.as_ref().map_or(false, |k| k.in_round.iter().any(|e| e.0 == p.id))
}

/// Room.pickSpawn's mode.spawnAt (Knockout: spawnFor, one draw a spawn spot; Sumo's marks); None: the room's own pick
pub fn spawn_at(room: &Room, i: usize, rng: &mut Rng) -> Option<(f64, f64)> {
    if !plays(&room.map.def) {
        return None;
    }
    super::s2_knock::spawn_at(room, i, rng)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    #[test]
    fn knock_gravity_balls_and_crumble() {
        let base = json!({ "id": "k", "mode": "knock", "gravity": 1, "tiles": ["#########", "#1.....3#", "#.......#", "#########"] });
        assert!(super::plays(&base));
        let mut ball = base.clone();
        ball["objects"] = json!([{ "kind": "ball", "x": 4.5, "y": 2.5 }]);
        assert!(super::plays(&ball));
        let mut crumble = base.clone();
        crumble["tiles"][2] = json!("#.÷÷÷÷÷.#");
        crumble["traps"] = json!({ "2,2": { "single": true, "carrier": true, "off": -1, "warn": 1 } });
        assert!(super::plays(&crumble));
        let mut laser = base.clone();
        laser["tiles"][2] = json!("#..¦....#");
        assert!(super::plays(&laser));
        let layered = |d: &serde_json::Value| {
            let mut l = d.clone();
            l["layers"] = json!([{ "tiles": base["tiles"].clone() }]);
            l
        };
        assert!(super::plays(&layered(&base)));
        assert!(super::plays(&layered(&crumble)));
        assert!(super::plays(&layered(&laser)));
        let rd = |f: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        for f in ["kgh-tiles", "kgh-erosion", "kgl-crumble", "kgl-haz", "kgo-objs", "kxl-objs", "kxg-objs", "kxg-pieces", "kxgl-keys"] {
            assert!(super::plays(&rd(f)), "{f}");
        }
    }
}
