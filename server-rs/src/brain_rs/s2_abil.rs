//! Abilities in the brain (S2-B): server/abilities.ts abBotKeys, each bot's ability keys and aim after its think when
//! the game has abilities (a custom game's pick, Heavyweights) and its mode doesn't pick them itself (Knockout does:
//! botAbilities, s2_knock.rs). On a side-view gravity map of one layer too (B2): Grapple's swing, the arrows' drop and
//! landing Heavy, as abBotKeys plays them on the copy, whose bodies touch nothing (never stepped: isGrounded is false).
//! The timing and aim noise is abilities.ts noise(): a hash of the ball, the tick and a slot, never Math.random, so it is
//! the same in the room and the brain.
//! The ability state of each ball comes with a mode's block ("a"); on a game without one, each ball's Thrusters heading
//! comes in its own block (kind 10, abilBrain.ts) and its Arrows rest, Grapple meter and rope away from rest in the
//! powerup block (kind 11, powerBrain.ts): power_in. Before (brain-grav) a flag game's copy had none, so its bots never
//! used their Thrusters: their walk keys went out as they were, and flew them into their own back wall; before
//! brain-powers they drew Arrows during their rest and swung no rope.
use super::bot::Ctx;
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use super::jsnum::{atan2, floor, hypot, min};
use super::s2_knock::aim_code;
use super::world::{Level, Phase, Room};
use crate::room::abilities::{ability_cfg, AbCfg};

/// abilitySets.ts ABIL.arrow
const ARROW_CHARGE: f64 = 40.0;
const ARROW_SPEED_MIN: f64 = 9.0;
const ARROW_SPEED_MAX: f64 = 18.0;
/// abilitySets.ts ABIL.arrow.grav: the share of the map's gravity on an arrow in flight
const ARROW_GRAV: f64 = 0.55;
/// abilities.ts R2 (Math.SQRT1_2): Heavy lands on a foe below it within 45 degrees
const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;

/// the mini-games whose bots the Rust brain plays with abilities (the map's set or the host's pick): abBotKeys after
/// each think on the copy, every ball's ability state from the mode's block ("a"), as BrainWorld adds them for every
/// mode that doesn't pick them itself (botAbilities). Each one proven on its own recordings (brain-abil)
pub const MODE_ABIL: &[&str] = &["keepaway", "koth", "spleef", "potato", "chairs", "redlight", "survival", "simon", "freeze", "jugg", "joust", "gungame", "paint", "gold", "memory", "herd", "hockey", "curling", "bowling", "dodge", "wisp", "tilt"];

/// the map modes (s2.rs c_plays: S2-C's modes and Eggball) and Reach the goal whose bots the Rust brain plays with
/// abilities, as MODE_ABIL (a mode with no block, Eggball's room.egg: no ability state, as the TypeScript copy has none)
pub const MODE_ABIL_MODES: &[&str] = &["infect", "race", "trails", "rally", "disc", "egg"];

/// (brain-abil-kinds) the games whose bots the Rust brain plays with abilities on a map of one floor, top-down or side
/// view: abBotKeys after each think as on a flag game (its side-view Grapple, the arrows' drop, landing Heavy), each
/// ball's ability state from the mode's block ("a": Race on a gravity map, Volleyball, Cannon wars, Reach the goal on a
/// top-down map) or from the Thrusters headings and the powerup block (kinds 10 and 11: Hangout, Basketball, Reach the
/// goal on a gravity map), as BrainWorld gives it for every game. Hangout, Reach the goal, Race, Basketball, Volleyball,
/// Cannon wars (Siege): each recorded with each ability rule (brain-abil-kinds)
pub const ABIL_KINDS: &[&str] = &["hang", "goal", "race", "hoops", "volley", "cannons"];

/// the Arrows games (M2's Arrows, s2_mini_g.rs): their own Abil plays the host's ability rules (sync reads the copy's
/// rules) after each think; the gates set the rules aside on a map of one floor (brain-abil-kinds)
const ARROWS_KINDS: &[&str] = &["arrows", "deatharrows", "ledgearrows"];

/// the game's name for ABIL_KINDS (modeName: Reach the goal, a mini-game's id, else the map's mode)
fn kind_id(def: &serde_json::Value) -> Option<&str> {
    if super::s2_modes::goal_on(def) {
        return Some("goal");
    }
    super::s2_mini::mini_id(def).or_else(|| def["mode"].as_str())
}
pub fn mode_abil(def: &serde_json::Value) -> bool {
    mode_listed(def) || kind_id(def).is_some_and(|k| ABIL_KINDS.contains(&k))
}

/// an Arrows game (ARROWS_KINDS), on any map
fn arrows_abil(def: &serde_json::Value) -> bool {
    super::s2_mini::mini_id(def).is_some_and(|k| ARROWS_KINDS.contains(&k))
}

/// the settings without the host's ability rules (AB_RULES) where the Rust brain plays them (mode_abil, arrows_abil),
/// and the map read as a flag map (`d2`) without its own abilities there; for gates that judge the rest as before
/// (s2_modes.rs c_plays' rest gate, s2_mini.rs Cannon wars). None: nothing set aside
pub fn strip_ab(def: &serde_json::Value, d2: &mut serde_json::Value, settings: &serde_json::Value) -> Option<serde_json::Value> {
    if !(mode_abil(def) || arrows_abil(def)) {
        return None;
    }
    d2["abilities"] = serde_json::Value::Null;
    let mut s = settings.clone();
    if let Some(r) = s["rules"].as_object_mut() {
        r.retain(|k, _| !AB_RULES.contains(&k.as_str()));
    }
    Some(s)
}

/// a mode's map whose item pads s2b.rs plays (botItems.ts itemBotKeys after each think, as BrainWorld adds them for every
/// game with pads: the same games as MODE_ABIL and MODE_ABIL_MODES; top-down, one floor), mixed with the free objects a
/// mode's map may carry (world.rs plays_mode)
pub fn mode_items(def: &serde_json::Value) -> bool {
    mode_listed(def) && flat(def)
}

fn mode_listed(def: &serde_json::Value) -> bool {
    super::s2_mini::mini_id(def).is_some_and(|id| MODE_ABIL.contains(&id)) || super::s2_modes::goal_on(def) || def["mode"].as_str().is_some_and(|m| MODE_ABIL_MODES.contains(&m))
}
fn flat(def: &serde_json::Value) -> bool {
    def["gravity"].as_f64().unwrap_or(0.0) == 0.0 && def["layers"].as_array().map_or(true, |l| l.is_empty())
}

/// the abilities' host rules (abilitySets.ts abilityCfg reads each)
pub const AB_RULES: [&str; 7] = ["abilities", "abRope", "abReel", "abFuel", "abDeadly", "abArrowFx", "abHp"];

/// a mode's map read as a flag map (`d2`) and its settings with what s2b.rs plays set aside, for the gates that read
/// goes through (s2_rules.rs mode_refuses, world.rs plays_mode): the abilities (the map's set, the host's ability rules)
/// when mode_abil, the item pads and the Item pads rule when mode_items; `def`: the map as it is
pub fn strip_b2(def: &serde_json::Value, d2: &mut serde_json::Value, settings: &serde_json::Value) -> serde_json::Value {
    let mut s = settings.clone();
    if mode_abil(def) || arrows_abil(def) {
        d2["abilities"] = serde_json::Value::Null;
        if let Some(r) = s["rules"].as_object_mut() {
            r.retain(|k, _| !AB_RULES.contains(&k.as_str()));
        }
    }
    if mode_items(def) {
        if let Some(o) = d2["objects"].as_array_mut() {
            o.retain(|o| o["kind"].as_str() != Some("item"));
        }
        if let Some(r) = s["rules"].as_object_mut() {
            r.remove("items");
        }
    }
    s
}

pub const MODE_MAPS: &[&str] = &["keepaway", "koth", "potato", "redlight", "survival", "simon", "freeze", "jugg", "joust", "gungame", "paint", "gold", "memory", "herd", "dodge", "wisp", "race", "trails", "rally", "hockey", "bowling", "hoops", "chairs", "curling", "tilt", "arrows", "deatharrows"];
/// the games MODE_MAPS opens on a side-view map of one floor: Basketball (gravBrain.ts GRAV_MINIS; its
/// bots steer on s2_grav.rs's graph of the map, which reads the free objects as a side-view flag map's)
const MODE_MAPS_GRAV: &[&str] = &["hoops"];

fn one_floor(def: &serde_json::Value) -> bool {
    def["layers"].as_array().map_or(true, |l| l.is_empty())
}

/// a mode's map whose map pieces MODE_MAPS opens (top-down, one floor; MODE_MAPS_GRAV on a side-view one)
pub fn mode_maps(def: &serde_json::Value) -> bool {
    let id = super::s2_mini::mini_id(def).or_else(|| if super::s2_modes::goal_on(def) { Some("goal") } else { def["mode"].as_str() });
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    (id.is_some_and(|m| MODE_MAPS.contains(&m)) && flat(def)) || (grav && one_floor(def) && id.is_some_and(|m| MODE_MAPS_GRAV.contains(&m)))
}

/// the gate a mode's map read as a flag map (`d2`) goes through (s2.rs c_plays, s2_mini.rs plays, Spleef, s2_m2.rs
/// plays): what s2b.rs plays set aside (strip_b2), then world.rs plays_mode, or for MODE_MAPS plays() itself with only the
/// B2 refusals (s2_rules.rs mode_refuses); `def`: the map as it is
pub fn mode_gate(def: &serde_json::Value, d2: &mut serde_json::Value, settings: &serde_json::Value, levels: &[&str]) -> bool {
    let s2 = strip_b2(def, d2, settings);
    if mode_maps(def) {
        !super::s2_rules::mode_refuses(d2, &s2) && super::world::plays(d2, &s2, levels)
    } else {
        super::world::plays_mode(d2, &s2, levels)
    }
}

/// abilities.ts noise: a number in [0, 1) from three integers
pub fn noise(a: f64, b: f64, c: f64) -> f64 {
    let i = |x: f64| super::jsnum::i32of(x) as u32;
    let mut h = i(a).wrapping_mul(0x9e3779b1) ^ i(b).wrapping_mul(0x85ebca77) ^ i(c).wrapping_mul(0xc2b2ae3d);
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846ca68b);
    (h ^ (h >> 16)) as f64 / 4294967296.0
}

/// abilities.ts BotAb (per player)
#[derive(Clone, Debug, Default)]
struct BotAb {
    hook_at: i64,
    draw_for: i64,
    drawn: i64,
    rest_until: i64,
    /// the last tick its ball was off the ground (Thrusters feel 2: it sits RESTOCK ticks after landing to refuel)
    air: i64,
}
/// ticks a bot sits after landing with Thrusters' fuel (feel 2): an empty tank back to full on the ground
const RESTOCK: i64 = 90;

/// the game's abilities in the copy (syncAbilities), the walls a sight line meets (a Rust room on the map, never
/// stepped: hookCast), and each bot's ability memory and aim
#[derive(Default)]
pub struct Abil {
    pub cfg: Option<AbCfg>,
    walls: Option<super::s2_mini_e::OwnRoom>,
    bots: Vec<(u8, BotAb)>,
    pub aims: Vec<(u8, u32)>,
    /// each ball's shot rest (its ability state's cd) when a mode's block carries the state ("a": the Arrows
    /// mini-games, s2_mini_g.rs); a flag game's copy has none: 0
    pub cds: Vec<(u8, f64)>,
    /// each ball that has an ability state in the mode's block ("a") and its Thrusters heading (th): a game whose block
    /// carries it (Skate rink, s2_m3.rs); in a game without a mode block, each ball the Thrusters headings (kind 10) or
    /// the powerup block's ability part (kind 11) lists (power_in); the Arrows games none (Ledge arrows: power_in, s2_m2.rs)
    pub ths: Vec<(u8, f64)>,
    /// each ball whose Grapple is away from rest: its meter, wait and flags (AbState gm, gl, gf) and its rope (AbState.hook
    /// x, y, len); a ball not listed has a full meter and no rope (newAb)
    pub ropes: Vec<(u8, Rope)>,
}

/// abilBrain.ts decodeAbil: the Thrusters headings block (kind 10, `a` from its kind byte: u8 10, u8 n, then u8 id, f32 th
/// a ball), each ball's id and heading in order; none: empty
pub fn heads_of(a: Option<&[u8]>) -> Vec<(u8, f64)> {
    a.map_or_else(Vec::new, |a| {
        let n = a.get(1).map_or(0, |&n| n as usize);
        (0..n)
            .filter_map(|i| {
                let o = 2 + i * 5;
                let th = f32::from_le_bytes(a.get(o + 1..o + 5)?.try_into().ok()?) as f64;
                Some((a[o], th))
            })
            .collect()
    })
}

/// a ball's Grapple ability state (AbState gm, gl, gf, hook)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rope {
    pub gm: f64,
    pub gl: f64,
    pub gf: u32,
    pub hook: Option<(f64, f64, f64)>,
}
/// abilitySets.ts ABIL.grapple.meter (a full meter)
const GRAPPLE_METER: f64 = 180.0;
/// simData/abilities.ts GM_EMPTY, GM_RELEASE
const GM_EMPTY: u32 = 1;
const GM_RELEASE: u32 = 2;
/// abilities.ts BOT_SWING: the Grapple meter a bot wants before a new swing
const BOT_SWING: f64 = 40.0;
impl Rope {
    /// abilities.ts grappleReady(s, need) (GRAPPLE_METER_RUN on): a new rope would hold now, with at least `need` ticks
    /// of meter (no state: ready)
    fn ready(s: Option<&Rope>, need: f64) -> bool {
        match s {
            None => true,
            Some(s) => !(s.gl > 0.0 || s.gf & GM_EMPTY != 0) && s.gf & GM_RELEASE == 0 && s.gm >= super::jsnum::max(1.0, need),
        }
    }
}

impl Abil {
    /// syncAbilities (roomAbilityCfg: the copy is private, so the host's rules)
    pub fn sync(&mut self, room: &Room) {
        // (abilities.ts botAb is a WeakMap by the Player object: a bot that left, or whose seat a person took, is a new
        // Player when it comes back, with no memory)
        self.bots.retain(|b| room.players.iter().any(|p| p.id == b.0 && p.is_bot()));
        self.cfg = ability_cfg(&serde_json::json!({ "rules": room.rules.clone() }), &room.map.def, true);
        if self.cfg.is_some() && self.walls.is_none() {
            let mut b: serde_json::Value = serde_json::from_str(include_str!("../../tests/room-base.json")).expect("room base");
            b["isPrivate"] = serde_json::Value::Bool(true);
            b["settings"] = serde_json::json!({ "rules": room.rules.clone() });
            self.walls = Some(super::s2_mini_e::OwnRoom::from_map(&room.map.def, &b));
        }
    }
    /// modeFromState's ability part ("a": each ball's ability state, or none): the shot's rest, the heading and the
    /// Grapple's meter and rope
    pub fn ab_in(&mut self, b: &serde_json::Value) {
        let rows = b["a"].as_array().map_or(&[][..], |a| &a[..]);
        self.cds = rows.iter().filter_map(|r| Some((r[0].as_f64()? as u8, r[1]["cd"].as_f64().unwrap_or(0.0)))).collect();
        self.ths = rows.iter().filter_map(|r| Some((r[0].as_f64()? as u8, r[1]["th"].as_f64().unwrap_or(0.0)))).collect();
        self.ropes = rows
            .iter()
            .filter_map(|r| {
                let s = &r[1];
                let h = &s["hook"];
                let hook = h["x"].as_f64().and_then(|x| Some((x, h["y"].as_f64()?, h["len"].as_f64()?)));
                Some((r[0].as_f64()? as u8, Rope { gm: s["gm"].as_f64().unwrap_or(GRAPPLE_METER), gl: s["gl"].as_f64().unwrap_or(0.0), gf: s["gf"].as_f64().unwrap_or(0.0) as u32, hook }))
            })
            .collect();
    }
    /// powerBrain.ts powerFromState's ability part, every state of a game without a mode block: each ball (with a body)
    /// the Thrusters headings list (kind 10, `a` from its kind byte: u8 10, u8 n, then u8 id, f32 th a ball) or the
    /// powerup block's ability part lists (kind 11, bits 4096 and 8192) has an ability state, its heading the headings'
    /// (else 0), its rest, meter and rope the powerup block's (else at rest); the others have none. Before (brain-powers)
    /// only the headings came, and every ball's Arrows rest, Grapple meter and rope were at rest
    pub fn power_in(&mut self, room: &Room, a: Option<&[u8]>, rows: &[super::s2_modes::PowerRow]) {
        let heads = heads_of(a);
        self.ths.clear();
        self.cds.clear();
        self.ropes.clear();
        for p in room.players.iter().filter(|p| p.body.is_some()) {
            // (Maps by id: a later entry of the same id wins)
            let h = heads.iter().rev().find(|e| e.0 == p.id).map(|e| e.1);
            let r = rows.iter().rev().find(|r| r.id == p.id);
            let listed = r.is_some_and(|r| r.m & (4096 | 8192) != 0);
            if h.is_none() && !listed {
                continue;
            }
            self.ths.push((p.id, h.unwrap_or(0.0)));
            let ab = r.and_then(|r| r.ab);
            let hook = r.and_then(|r| r.ab_hook);
            if let Some([cd, ..]) = ab {
                self.cds.push((p.id, cd as f64));
            }
            if ab.is_some() || hook.is_some() {
                let [_, gm, gl, gf] = ab.unwrap_or([0, GRAPPLE_METER as u8, 0, 0]);
                self.ropes.push((p.id, Rope { gm: gm as f64, gl: gl as f64, gf: gf as u32, hook }));
            }
        }
    }
    fn rope_of(&self, id: u8) -> Option<&Rope> {
        self.ropes.iter().find(|e| e.0 == id).map(|e| &e.1)
    }
    /// abilities.ts botAb is a WeakMap by the Player object: a ball that goes from the copy has no memory when it comes
    /// back under its id
    pub fn forget(&mut self, id: u8) {
        self.bots.retain(|b| b.0 != id);
    }
    pub fn aim_of(&self, id: u8) -> u32 {
        self.aims.iter().find(|a| a.0 == id).map_or(0, |a| a.1)
    }
    fn set_aim(&mut self, id: u8, a: u32) {
        match self.aims.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = a,
            None => self.aims.push((id, a)),
        }
    }

    /// abilities.ts abBotKeys (a top-down map, or a gravity map of one layer; the mode doesn't pick them: the caller checks
    /// botAbilities). `lv`: botLevelOf
    pub fn bot_keys(&mut self, cx: &mut Ctx, me: usize, keys: i64, lv: Level) -> i64 {
        let Some(cfg) = self.cfg.clone() else { return keys };
        let room: &Room = cx.room;
        let p = &room.players[me];
        let Some(b) = p.body.as_ref() else { return keys };
        if !p.alive {
            return keys;
        }
        let id = p.id;
        let t = room.tick;
        if !self.bots.iter().any(|e| e.0 == id) {
            let r = t + 60 + floor(noise(id as f64, t as f64, 1.0) * 60.0) as i64;
            self.bots.push((id, BotAb { rest_until: r, ..Default::default() }));
        }
        let (qx, qy, vx, vy) = (b.x, b.y, b.vx, b.vy);
        if room.phase == Phase::Countdown {
            let r = t + 60 + floor(noise(id as f64, t as f64, 2.0) * 60.0) as i64;
            self.bots.iter_mut().find(|e| e.0 == id).unwrap().1.rest_until = r;
        }
        let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        self.set_aim(id, 0);
        let mut out = keys;
        // the nearest ball it may hit, in sight
        let (mut foe, mut fd): (Option<usize>, f64) = (None, f64::INFINITY);
        let reach = if cfg.arrows != 0 { 36.0 } else { 15.0 };
        // (hookCast on the ball's layer, pw.layer: on a multi-layer map a wall holds the line only on its own floors, as
        // the Rust room's ray_floor sets it)
        if let Some(f) = self.walls.as_mut().and_then(|w| w.sim.floors.as_mut()) {
            f.ray = b.floor;
        }
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if oi == me || !o.alive || o.team == 0 || !(cfg.ffa || o.team != p.team) || !room.can_see(me, oi) {
                continue;
            }
            let d = hypot(ob.x - qx, ob.y - qy);
            if d < fd && d < reach && super::s2_knock::cast(&mut self.walls.as_mut().unwrap().sim, qx, qy, ob.x, ob.y).is_none() {
                fd = d;
                foe = Some(oi);
            }
        }
        let gravity = room.map.gravity != 0.0;
        // Grapple (gravity maps): falling while going somewhere, hook a ceiling ahead and swing; let go past the hook on
        // the way up, or after a while. On the meter: a new rope only with a swing's worth left, and let go before it runs
        // dry. The ground is the gravity block's (groundedNow: the copy's ball, never stepped, touches nothing; brain-hw);
        // its rope and meter are the room's (power_in, ab_in), none listed: no rope, a full meter
        let gk = cfg.grapple as i64;
        if gk != 0 && gravity {
            let ground = cx.books.s2.grav.of(id).g;
            let s = self.rope_of(id).copied();
            if let Some((hx, _, _)) = s.and_then(|s| s.hook) {
                // ((dx || Math.sign(v.x) || 1): a 0 or -0 or NaN sign falls through)
                let sv = super::jsnum::sign(vx);
                let way = if dx != 0.0 { dx } else if sv != 0.0 && !sv.is_nan() { sv } else { 1.0 };
                let past = (qx - hx) * way > 0.8 && vy < 0.0;
                let at = self.bots.iter().find(|e| e.0 == id).unwrap().1.hook_at;
                let (long, landed) = (t - at > 100, t - at > 20 && ground);
                if !(past || long || landed || !Rope::ready(s.as_ref(), 4.0)) {
                    out |= gk;
                }
            } else if !ground && vy > 1.0 && (dx != 0.0 || vx.abs() > 1.0) && Rope::ready(s.as_ref(), BOT_SWING) {
                let way = if dx != 0.0 { dx } else { super::jsnum::sign(vx) };
                self.set_aim(id, aim_code(atan2(-0.82, way * 0.57)));
                out |= gk;
                self.bots.iter_mut().find(|e| e.0 == id).unwrap().1.hook_at = t;
            }
        }
        // Arrows: draw at the nearest foe in sight, let go aimed where it'll be (and over the drop, on gravity maps)
        let ak = cfg.arrows as i64;
        if ak != 0 {
            let st = self.bots.iter().find(|e| e.0 == id).unwrap().1.clone();
            let mut st = st;
            if st.draw_for != 0 && foe.is_some() {
                st.drawn += 1;
                if st.drawn < st.draw_for {
                    out |= ak;
                } else {
                    let f = foe.unwrap();
                    let k = min(1.0, st.drawn as f64 / ARROW_CHARGE);
                    let sp = ARROW_SPEED_MIN + (ARROW_SPEED_MAX - ARROW_SPEED_MIN) * k;
                    let ob = room.players[f].body.as_ref().unwrap();
                    let (ox, oy) = (ob.x, ob.y);
                    let ov = super::seen::place_vel(cx, f);
                    let mut tt = fd / sp;
                    let (ax, mut ay) = (ox + ov.0 * tt - qx, oy + ov.1 * tt - qy);
                    tt = hypot(ax, ay) / sp;
                    if gravity {
                        ay -= 0.5 * room.map.gravity * ARROW_GRAV * tt * tt;
                    }
                    let spread = (match lv {
                        Level::Expert => 0.1,
                        Level::Elite => 0.16,
                        Level::Regular => 0.24,
                        _ => 0.32,
                    }) + fd * 0.006;
                    self.set_aim(id, aim_code(atan2(ay, ax) + (noise(id as f64, t as f64, 3.0) * 2.0 - 1.0) * spread));
                    st.draw_for = 0;
                    st.rest_until = t + 60 + floor(noise(id as f64, t as f64, 4.0) * 70.0) as i64;
                }
            } else if st.draw_for != 0 {
                st.draw_for = 0;
            } else if foe.is_some() && t >= st.rest_until && self.cds.iter().find(|e| e.0 == id).map_or(0.0, |e| e.1) == 0.0 {
                // ((s?.cd ?? 0) === 0: a flag game's rest from the powerup block, power_in; a ball with no state: 0)
                st.draw_for = min(ARROW_CHARGE, 10.0 + floor(fd * 2.5)) as i64;
                st.drawn = 0;
                out |= ak;
            }
            self.bots.iter_mut().find(|e| e.0 == id).unwrap().1 = st;
        }
        // Heavy: ram a foe it's closing on, or land on one from above
        let hk = cfg.heavy as i64;
        if let (true, Some(f)) = (hk != 0, foe) {
            let ob = room.players[f].body.as_ref().unwrap();
            let (ux, uy) = ((ob.x - qx) / fd, (ob.y - qy) / fd);
            let closing = vx * ux + vy * uy;
            if (fd < 2.4 && closing > 1.5) || (gravity && uy > R2 && fd < 4.0 && vy > 1.0) {
                out |= hk;
            }
        }
        // Thrusters: the brain's left, right and up become a heading to hold and lift (abBotKeys reads s.th only with s:
        // a ball with no ability state, its first tick after a spawn, or any ball in a room that sends no headings, does
        // nothing here)
        if let (true, Some(th)) = (cfg.thrusters(), self.ths.iter().find(|e| e.0 == id).map(|e| e.1)) {
            out &= !(KEY_LEFT | KEY_RIGHT | KEY_UP | KEY_DOWN);
            if gravity {
                // fly for the flag it wants (the enemy's, or home with it), else the way its brain says; tilt that way,
                // and climb till the way ahead is clear (over a wall), else hold height
                let goal = room.map.flags.iter().map(|&i| &room.map.features[i]).find(|f| if p.carrying >= 0 { f.team == p.team } else { f.team != p.team });
                let gx = goal.map_or(0.0, |f| f.cx - qx);
                let dx = if goal.is_some() && gx.abs() > 1.0 { super::jsnum::sign(gx) } else { dx };
                if crate::room::thrustfeel::server_feel() >= 2 {
                    // (feel 2, thrustfeel.rs: the keys are the way it goes; with fuel on, a landing waits for a full
                    // tank: Up held on the ground burns what the ground gives back)
                    let ground = cx.books.s2.grav.of(id).g;
                    let st = &mut self.bots.iter_mut().find(|e| e.0 == id).unwrap().1;
                    if !ground {
                        st.air = t;
                    }
                    if cfg.fuel && ground && st.air > 0 && t - st.air < RESTOCK {
                        return out;
                    }
                    return out | crate::room::thrustfeel::fly2(&room.map.def, (qx, qy, vx, vy), goal.map(|f| (f.cx, f.cy)), dx, keys & KEY_UP != 0);
                }
                let mut climb = 0.0;
                if dx != 0.0 {
                    for k in 0..=30 {
                        let y = qy - k as f64;
                        if super::s2_knock::cast(&mut self.walls.as_mut().unwrap().sim, qx, y, qx + dx * 9.0, y).is_none() {
                            break;
                        }
                        climb = k as f64 + 1.5;
                    }
                }
                // (climbing, it leans back against its sideways speed so it doesn't drift into the wall)
                let aim = if climb != 0.0 { super::jsnum::max(-0.4, min(0.4, -vx * 0.12)) } else { dx * 0.45 };
                let lift = keys & KEY_UP != 0 || climb > 0.0 || vy > 0.5;
                if th < aim - 0.15 {
                    out |= KEY_LEFT;
                } else if th > aim + 0.15 {
                    out |= KEY_RIGHT;
                } else if lift || (dx != 0.0 && t % 24 < 7) {
                    out |= KEY_UP;
                }
            } else {
                // top-down: turn to face the way it wants, then push
                let dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
                if dx != 0.0 || dy != 0.0 {
                    let mut e = atan2(dx, -dy) - th;
                    while e > std::f64::consts::PI {
                        e -= std::f64::consts::PI * 2.0;
                    }
                    while e < -std::f64::consts::PI {
                        e += std::f64::consts::PI * 2.0;
                    }
                    out |= if e > 0.25 { KEY_LEFT } else if e < -0.25 { KEY_RIGHT } else { KEY_UP };
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    fn courtyard() -> serde_json::Value {
        let t = json!(["########", "#1....3#", "#......#", "#7....9#", "########"]);
        json!({ "id": "c", "mode": "mini", "mini": "keepaway", "tiles": t })
    }

    #[test]
    fn modes_take_b2() {
        let s = json!({ "rules": {} });
        let lv = ["elite"];
        let plain = courtyard();
        assert!(super::super::s2_mini::plays(&plain, &s, &lv));
        let mut ab = plain.clone();
        ab["abilities"] = json!({ "set": "grapple+arrows" });
        assert!(super::mode_abil(&ab) && super::super::s2_mini::plays(&ab, &s, &lv));
        assert!(super::super::s2_mini::plays(&plain, &json!({ "rules": { "abilities": 6, "abDeadly": 2 } }), &lv));
        let mut pads = plain.clone();
        pads["objects"] = json!([{ "kind": "item", "x": 2.5, "y": 2.5, "params": { "it": "dash" } }, { "kind": "bumper", "x": 4.5, "y": 2.5 }]);
        assert!(super::super::s2_mini::plays(&pads, &json!({ "rules": { "items": 0 } }), &lv));
        // (an object kind past a mode's old list stays refused until MODE_MAPS opens the game's map pieces)
        let mut odd = pads.clone();
        odd["objects"][1]["kind"] = json!("anvil");
        assert!(!super::super::s2_mini::plays(&odd, &s, &lv));
        let mut grav = ab.clone();
        grav["gravity"] = json!(11);
        assert!(super::mode_abil(&grav));
        let mut layered = ab.clone();
        layered["layers"] = json!([{ "tiles": plain["tiles"].clone() }]);
        assert!(super::mode_abil(&layered) && super::super::s2_mini::plays(&layered, &json!({ "rules": { "abilities": 6, "abDeadly": 2 } }), &lv));
        // (Cannon wars since brain-abil-kinds, ABIL_KINDS; Dungeon not)
        let mut cannons = ab.clone();
        cannons["mini"] = json!("cannons");
        assert!(super::mode_abil(&cannons));
        let mut dungeon = ab.clone();
        dungeon["mini"] = json!("dungeon");
        assert!(!super::mode_abil(&dungeon));
    }

    /// (brain-abil-kinds) ABIL_KINDS and the Arrows games play with the host's ability rules on a map of one floor,
    /// top-down or side-view, where they play without; a layered map too
    #[test]
    fn kinds_take_ability_rules() {
        let rd = |f: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let none = json!({ "rules": {} });
        let lv = ["elite"];
        let any = |d: &serde_json::Value, s: &serde_json::Value| super::super::world::plays_any(d, s, &lv);
        let sets = [json!({ "rules": { "abilities": 7, "abRope": 2, "abReel": 2 } }), json!({ "rules": { "abilities": 9, "abDeadly": 2, "abFuel": 2 } }), json!({ "rules": { "abArrowFx": 2, "abHp": 3 } }), json!({ "rules": { "abilities": 1 } })];
        let mut n = 0;
        for (f, grav) in [("bi-hangout.json", None), ("bi-hang-cave.json", None), ("bi-hangout-rink.json", None), ("bi-hang-arena.json", None), ("gap5-flat-volley.json", None), ("gap5-flat-volley.json", Some(11)), ("gap5-flat-hoops.json", Some(11)), ("gap5-flat-ledges.json", None), ("gap5-flat-ledges.json", Some(11)), ("gap2-marks-goal.json", None), ("gap2-marks-goal-grav.json", None)] {
            let mut d = rd(f);
            if let Some(g) = grav {
                d["gravity"] = json!(g);
            }
            assert!(any(&d, &none), "{f} {grav:?} plays without rules");
            for s in &sets {
                assert!(any(&d, s), "{f} {grav:?} {s}");
                n += 1;
            }
            // (its own game: the Reach the goal courses' rest gate)
            if super::super::s2_modes::goal_on(&d) {
                d["game"] = json!({ "bots": false });
                assert!(any(&d, &sets[0]), "{f} with its game");
            }
        }
        assert_eq!(n, 44);
        for f in ["lhang-tile.json", "lgrav-hang.json", "lmini-volley.json", "lflat-ledges.json", "lggoal-ctf.json"] {
            let l = rd(f);
            assert!(any(&l, &none) && sets.iter().all(|s| any(&l, s)), "{f}");
        }
    }

    /// MODE_MAPS: a listed game's map with the hazards pack's tiles and free objects past a mode's old list plays; a
    /// game not listed keeps refusing them
    #[test]
    fn modes_take_map_pieces() {
        let s = json!({ "rules": {} });
        let lv = ["elite"];
        let mut haz = courtyard();
        haz["tiles"][2] = json!("#..¦...#");
        haz["objects"] = json!([{ "kind": "spring", "x": 4.5, "y": 2.5 }, { "kind": "saw", "x": 2.5, "y": 2.5 }]);
        assert!(super::mode_maps(&haz) && super::super::s2_mini::plays(&haz, &s, &lv));
        let mut layered = haz.clone();
        layered["layers"] = json!([{ "tiles": haz["tiles"].clone() }]);
        assert!(!super::mode_maps(&layered));
        // (brain-ports-d-08b)
        let rd = |f: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        for f in ["mxo-chairs", "mxo-curling", "mxo-tilt", "mxo-arrows", "mxo-deatharrows"] {
            let d = rd(f);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::mode_maps(&d) && super::super::world::plays_any(&d, &s, &[l]), "{f} {l}");
            }
        }
    }
}
