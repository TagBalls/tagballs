use serde_json::Value;

use super::bot::{Ctx, Target};
use super::consts::TICK_RATE;
use super::view::{is_diag_char, is_solid_char};
use super::jsnum;
use super::s2_rally::Puck;
use super::s2_trails::TrailsM;
use super::view::{FeatType, ParsedMap};
use super::world::{Phase, Room};

pub const MODE_BLOCK: u8 = 2;
pub const EGG_KIND: u8 = 1;
pub const DISC_KIND: u8 = 7;
pub const PUCK_KIND: u8 = 8;
pub const GRAV_KIND: u8 = 4;
pub const ITEM_KIND: u8 = 5;
pub const PROPS_KIND: u8 = 9;
pub const LOCK_KIND: u8 = 6;
/// abilBrain.ts ABIL_KIND: each ball's Thrusters heading
pub const ABIL_KIND: u8 = 10;
const EGG_BYTES: usize = 30;
const DISC_BYTES: usize = 6;

/// shared/modes.ts INFECT
const INFECT_ZOMBIE: u8 = 1;
const INFECT_HUMAN: u8 = 2;

/// the blocks after a state message's base (botBrainWire.ts decodeState's walk: each kind once, in any order; an
/// unknown kind or a short block ends it)
#[derive(Default, Debug)]
pub struct Blocks<'a> {
    /// the mode block's JSON (kind 2)
    pub mode: Option<&'a str>,
    /// the Rally ball's block (kind 8), from its kind byte
    pub puck: Option<&'a [u8]>,
    /// the egg block (kind 1), from its kind byte
    pub egg: Option<&'a [u8]>,
    /// the disc block (kind 7), from its kind byte
    pub disc: Option<&'a [u8]>,
    pub grav: Option<&'a [u8]>,
    pub items: Option<&'a str>,
    pub props: Option<&'a str>,
    /// the neutral flag's lock (kind 6): ticks from the state's tick
    pub lock: Option<u16>,
    /// each ball's Thrusters heading (kind 10, abilBrain.ts), from its kind byte
    pub abil: Option<&'a [u8]>,
    /// each ball's powerup state away from rest (kind 11, powerBrain.ts), from its kind byte (decode_power reads it)
    pub power: Option<&'a [u8]>,
    /// what the room keeps besides the balls' state (kind 12, fieldsBrain.ts), from its kind byte (fields.rs)
    pub fields: Option<&'a [u8]>,
}

/// powerBrain.ts POWER_KIND: each ball's powerup state while some ball is away from rest, the very last block
pub const POWER_KIND: u8 = 11;

/// powerBrain.ts PowerRow: one ball's fields of the powerup block (a field its mask leaves out at rest)
#[derive(Clone, Debug, Default)]
pub struct PowerRow {
    pub id: u8,
    pub m: u16,
    pub dash: u8,
    pub blink: u8,
    pub dcd: u16,
    pub oil: u8,
    pub jet: u8,
    pub sit: u8,
    pub grapple: u8,
    pub hvy: u16,
    pub hook: Option<(f64, f64, f64)>,
    pub act: u8,
    pub at: Vec<(u8, u16)>,
    pub guard: u16,
    /// AbState cd, gm, gl, gf (bit 4096)
    pub ab: Option<[u8; 4]>,
    /// AbState.hook x, y, len (bit 8192)
    pub ab_hook: Option<(f64, f64, f64)>,
}

/// powerBrain.ts decodePower: the block at o (its kind byte) and where the next starts, or None (a short block: none)
pub fn decode_power(b: &[u8], o: usize) -> Option<(Vec<PowerRow>, usize)> {
    if o + 2 > b.len() || b[o] != POWER_KIND {
        return None;
    }
    let n = b[o + 1] as usize;
    let mut p = o + 2;
    let r8 = |p: &mut usize| -> Option<u8> {
        let x = *b.get(*p)?;
        *p += 1;
        Some(x)
    };
    let r16 = |p: &mut usize| -> Option<u16> {
        let x = u16::from_le_bytes(b.get(*p..*p + 2)?.try_into().ok()?);
        *p += 2;
        Some(x)
    };
    let r64 = |p: &mut usize| -> Option<f64> {
        let x = f64::from_le_bytes(b.get(*p..*p + 8)?.try_into().ok()?);
        *p += 8;
        Some(x)
    };
    let mut rows = Vec::with_capacity(n);
    for _ in 0..n {
        let id = r8(&mut p)?;
        let m = r16(&mut p)?;
        let mut r = PowerRow { id, m, ..Default::default() };
        if m & 1 != 0 {
            r.dash = r8(&mut p)?;
        }
        if m & 2 != 0 {
            r.blink = r8(&mut p)?;
        }
        if m & 4 != 0 {
            r.dcd = r16(&mut p)?;
        }
        if m & 8 != 0 {
            r.oil = r8(&mut p)?;
        }
        if m & 16 != 0 {
            r.jet = r8(&mut p)?;
        }
        if m & 32 != 0 {
            r.sit = r8(&mut p)?;
        }
        if m & 64 != 0 {
            r.grapple = r8(&mut p)?;
        }
        if m & 128 != 0 {
            r.hvy = r16(&mut p)?;
        }
        if m & 256 != 0 {
            r.hook = Some((r64(&mut p)?, r64(&mut p)?, r64(&mut p)?));
        }
        if m & 512 != 0 {
            r.act = r8(&mut p)?;
        }
        if m & 1024 != 0 {
            let k = r8(&mut p)?;
            for _ in 0..k {
                r.at.push((r8(&mut p)?, r16(&mut p)?));
            }
        }
        if m & 2048 != 0 {
            r.guard = r16(&mut p)?;
        }
        if m & 4096 != 0 {
            r.ab = Some([r8(&mut p)?, r8(&mut p)?, r8(&mut p)?, r8(&mut p)?]);
        }
        if m & 8192 != 0 {
            r.ab_hook = Some((r64(&mut p)?, r64(&mut p)?, r64(&mut p)?));
        }
        rows.push(r);
    }
    Some((rows, p))
}

/// the powerup block's rows of a state's tail (world.rs Room.blocks), none without one
pub fn power_rows(tail: &[u8]) -> Vec<PowerRow> {
    blocks_tail(tail).power.and_then(|b| decode_power(b, 0)).map_or_else(Vec::new, |r| r.0)
}

/// The powerups whose state the brain's bots do not act on (their charges, rope or Heavy left played at rest): the
/// TypeScript brain's BRAIN_POWERS_OFF_LIVE (botBrainLive.ts, last at tag milestone/44-last-with-ts-engine), kept by
/// the test powers_off_list_kept
pub const BRAIN_POWERS_OFF_LIVE: &[&str] = &["heavy", "grapple", "jet"];
/// botBrainLive.ts BRAIN_POWERS_OFF: TB_BRAIN_POWERS_OFF=heavy,sitter (set, even empty, it replaces the list), else
/// BRAIN_POWERS_OFF_LIVE; read once a process
pub fn powers_off() -> &'static [String] {
    static OFF: std::sync::OnceLock<Vec<String>> = std::sync::OnceLock::new();
    OFF.get_or_init(|| match std::env::var("TB_BRAIN_POWERS_OFF") {
        Ok(v) => v.split(',').filter(|s| !s.is_empty()).map(str::to_string).collect(),
        Err(_) => BRAIN_POWERS_OFF_LIVE.iter().map(|s| s.to_string()).collect(),
    })
}

/// powerBrain.ts powerFromState's powerup part, every state (no block: every ball at rest), before any bot thinks: each
/// ball with a body takes its row's charges, rests, Heavy left, hook, action powerup, pickup times and guard's rest, the
/// others' fields at rest; a powerup on BRAIN_POWERS_OFF has its charges, rope or Heavy left at rest. The ability part is
/// s2b.rs state_in's (Abil::power_in), and Ledge arrows' s2_m2.rs on_state's
pub fn power_in(room: &mut Room) {
    let rows = power_rows(&room.blocks);
    let t = room.tick;
    let off_list = powers_off();
    let off = |k: &str| off_list.iter().any(|s| s == k);
    let (o_dash, o_blink, o_oil, o_jet, o_sit, o_grapple, o_heavy) = (off("dash"), off("blink"), off("oil"), off("jet"), off("sitter"), off("grapple"), off("heavy"));
    for p in room.players.iter_mut() {
        let Some(body) = p.body.as_mut() else { continue };
        // (a Map by id: a later row of the same id wins)
        let r = rows.iter().rev().find(|r| r.id == p.id);
        let pw = &mut body.pw;
        let v = |on: bool, x: Option<f64>| if on { 0.0 } else { x.unwrap_or(0.0) };
        pw.dash = v(o_dash, r.map(|r| r.dash as f64));
        pw.blink = v(o_blink, r.map(|r| r.blink as f64));
        pw.dash_cd = r.map_or(0.0, |r| r.dcd as f64);
        pw.oil = v(o_oil, r.map(|r| r.oil as f64));
        pw.jet = v(o_jet, r.map(|r| r.jet as f64));
        pw.sit = v(o_sit, r.map(|r| r.sit as f64));
        pw.grapple = v(o_grapple, r.map(|r| r.grapple as f64));
        pw.hvy = v(o_heavy, r.map(|r| r.hvy as f64));
        pw.hook = if o_grapple { None } else { r.and_then(|r| r.hook) };
        pw.act = r.map_or(0, |r| r.act as u32);
        p.pu_at.clear();
        for &(i, ago) in r.map_or(&[][..], |r| &r.at[..]) {
            let i = i as usize;
            if i < super::consts::NPU {
                match p.pu_at.iter_mut().find(|e| e.0 == i) {
                    Some(e) => e.1 = t - ago as i64,
                    None => p.pu_at.push((i, t - ago as i64)),
                }
            }
        }
        p.guard_ready = r.filter(|r| r.m & 2048 != 0).map(|r| t + r.guard as i64);
    }
}

/// where a state message's base ends (the balls and the features; botBrainWire.ts decodeState)
fn base_end(b: &[u8]) -> Option<usize> {
    if b.len() < 15 || b[0] != 1 {
        return None;
    }
    let u16_ = |o: usize| -> Option<usize> { Some(u16::from_le_bytes(b.get(o..o + 2)?.try_into().ok()?) as usize) };
    let u32_ = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    let n = b[14] as usize;
    let mut o = 15;
    for _ in 0..n {
        let mask = u32_(o + 32)?;
        o += 42 + 2 * mask.count_ones() as usize;
    }
    let nf = u16_(o)?;
    Some(o + 2 + nf * 7)
}

/// a JSON block (modeBrain.ts readJsonBlock): its text and where the next block starts
fn json_block(b: &[u8], o: usize, kind: u8) -> Option<(&str, usize)> {
    if o + 5 > b.len() || b[o] != kind {
        return None;
    }
    let n = u32::from_le_bytes(b[o + 1..o + 5].try_into().ok()?) as usize;
    if o + 5 + n > b.len() {
        return None;
    }
    // (TextDecoder: invalid bytes become U+FFFD; the room only ever writes JSON text)
    Some((std::str::from_utf8(&b[o + 5..o + 5 + n]).ok()?, o + 5 + n))
}

/// the blocks of a state message
pub fn blocks(b: &[u8]) -> Blocks<'_> {
    match base_end(b) {
        Some(o) => blocks_from(b, o),
        None => Blocks::default(),
    }
}
/// the blocks of a state message's tail (the bytes after its base: world.rs Room.blocks)
pub fn blocks_tail(t: &[u8]) -> Blocks<'_> {
    blocks_from(t, 0)
}
fn blocks_from(b: &[u8], mut o: usize) -> Blocks<'_> {
    let mut out = Blocks::default();
    let mut lock = false;
    loop {
        if o >= b.len() {
            break;
        }
        let k = b[o];
        if k == LOCK_KIND && !lock && o + 3 <= b.len() {
            lock = true;
            out.lock = Some(u16::from_le_bytes([b[o + 1], b[o + 2]]));
            o += 3;
            continue;
        }
        if k == EGG_KIND && out.egg.is_none() && o + EGG_BYTES <= b.len() {
            out.egg = Some(&b[o..o + EGG_BYTES]);
            o += EGG_BYTES;
            continue;
        }
        if k == DISC_KIND && out.egg.is_some() && out.disc.is_none() && o + DISC_BYTES <= b.len() {
            out.disc = Some(&b[o..o + DISC_BYTES]);
            o += DISC_BYTES;
            continue;
        }
        if k == PUCK_KIND && out.puck.is_none() && o + 18 <= b.len() {
            let n = b[o + 17] as usize;
            if o + 18 + n * 3 <= b.len() {
                out.puck = Some(&b[o..o + 18 + n * 3]);
                o += 18 + n * 3;
                continue;
            }
        }
        if k == GRAV_KIND && out.grav.is_none() && o + 2 <= b.len() {
            let n = b[o + 1] as usize;
            let mut p = o + 2;
            let mut i = 0;
            while i < n && p + 5 <= b.len() {
                p += 5;
                i += 1;
            }
            out.grav = Some(&b[o..p]);
            o = p;
            continue;
        }
        if k == ITEM_KIND && out.items.is_none() {
            if let Some((j, next)) = json_block(b, o, ITEM_KIND) {
                out.items = Some(j);
                o = next;
                continue;
            }
        }
        if k == PROPS_KIND && out.props.is_none() {
            if let Some((j, next)) = json_block(b, o, PROPS_KIND) {
                out.props = Some(j);
                o = next;
                continue;
            }
        }
        if k == ABIL_KIND && out.abil.is_none() && o + 2 <= b.len() {
            let end = o + 2 + b[o + 1] as usize * 5;
            if end <= b.len() {
                out.abil = Some(&b[o..end]);
                o = end;
                continue;
            }
        }
        if k == POWER_KIND && out.power.is_none() {
            if let Some((_, end)) = decode_power(b, o) {
                out.power = Some(&b[o..end]);
                o = end;
                continue;
            }
        }
        if k == super::fields::FIELDS_KIND && out.fields.is_none() {
            if let Some((_, end)) = super::fields::decode_fields(b, o, 0) {
                out.fields = Some(&b[o..end]);
                o = end;
                continue;
            }
        }
        if k == MODE_BLOCK && out.mode.is_none() {
            if let Some((j, next)) = json_block(b, o, MODE_BLOCK) {
                out.mode = Some(j);
                o = next;
                continue;
            }
        }
        break;
    }
    out
}

/// the room's mode object (modes/index.ts makeMode) as far as S2-C's bots read it
#[derive(Default)]
pub enum Kind {
    /// no mode object (capture the flag, neutral flag, Eggball, Frisbee, Rally), or one S2-C does not play
    #[default]
    None,
    Hang,
    Infect(Infect),
    Race(RaceM),
    Goal(GoalM),
    Trails(Box<TrailsM>),
}

/// what the brain keeps per room for S2-C's modes (BrainWorld's modeJson and its copy's room.mode, room.puck and each
/// ball's kickAt)
#[derive(Default)]
pub struct Modes {
    pub kind: Kind,
    /// BrainWorld.modeJson: the last mode block heard, put back on every state
    pub mode_json: Option<String>,
    /// the room's end hold (modeBrain.ts "h")
    pub end_hold: Option<f64>,
    /// room.puck (a Rally map with its ball's spot)
    pub puck: Option<Puck>,
    /// Player.kickAt as the puck block gives it (balls not listed: undefined)
    pub kick_at: Vec<(u8, i64)>,
    /// room.egg (Eggball and Frisbee: the countdown's end is the brain's then too)
    pub egg: bool,
    /// Frisbee: the disc's stall clock and side (egg.state.stall, side), as the last disc block gave them
    pub disc: Option<super::s2_disc::DiscSt>,
}

/// the key c_plays sets on a mode's top-down map of one floor read as a flag map: world.rs
/// b1b3_widened takes its free objects of map.rs OBJ_KINDS (no map has it)
pub const MODE_OBJS_MARK: &str = "_brainModeObjs";

/// s2.rs c_plays: S2-C's modes (s2_modes.rs, s2_trails.rs, s2_rally.rs, s2_disc.rs) and Eggball (s2_egg.rs): Infection, Light trails,
/// Hangout, Rally, Frisbee, Eggball, and Reach the goal (a flag map with def.goal); on a map scope 1 takes as a
/// flag map once the mode is set aside (plays() as ctf, the mode's own Rally spot 'Q' and egg spot 'e' allowed, the
/// goal); Eggball and Frisbee on a map whose walls s2_egg.rs builds
pub fn c_plays(def: &Value, settings: &Value, levels: &[&str]) -> bool {
    let mode = def["mode"].as_str().unwrap_or("ctf");
    // (Race's own rules, and Light trails' team count, set aside for the gates below: s2_rules.rs race_gate_settings,
    // TRAILS_OWN; tsoff-7b)
    let race_s = match mode {
        "race" => super::s2_rules::race_gate_settings(def, settings),
        "trails" => super::s2_rules::own_gate_settings(def, settings, &super::s2_rules::TRAILS_OWN),
        _ => None,
    };
    let settings = race_s.as_ref().unwrap_or(settings);
    let goal = goal_on(def);
    // (a multi-layer map, brain-rest-4's recordings: top-down, every mode (Eggball and Frisbee since brain-last: s2_egg.rs
    // EggWalls on a room of every floor's walls), a layer's wall pieces and drawn walls included; side-view, Infection, Race, Light trails,
    // Hangout and Rally with no pieces on a layer (world.rs plays_on asks s2_grav.rs layers_ok for a map marked here);
    // Reach the goal on a side-view one since tsoff-7, below)
    let layered = def["layers"].as_array().is_some_and(|l| !l.is_empty());
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    // (Race: its spawnAt's spots reach world.rs pickSpawn through Room.mode_spots)
    if !goal && !matches!(mode, "infect" | "race" | "trails" | "hang" | "rally" | "disc" | "egg") {
        return false;
    }
    let mut e_ct = false;
    let six = matches!(mode, "infect" | "race" | "trails" | "rally" | "disc" | "egg");
    let ct_aside = six && super::s2_mini_props::flag_ok(def) && crate::room::contraptions::read_contraptions(def).is_ok();
    if matches!(mode, "egg" | "disc") {
        // (the walls s2_egg.rs builds are a Frisbee map's too: ask it with the mode read as Eggball)
        // (brain-ports-d-03d..03h: without what round 3 reads as a flag game's of its own, mode_bare: EggWalls is a Rust
        // room's world of such a map, s2_egg.rs objs_world, every body where the copy's has it)
        let mut e = mode_bare(def);
        e["mode"] = Value::from("egg");
        // (brain-ports-a: on a side-view map too, as Basketball's egg is (s2_m2.rs hoops_map_ok): the walls are the same
        // tiles, one-way tiles, doors and spike posts, and no loop, rail or kicker tile, which pieces.ts builds as walls)
        if grav {
            e["gravity"] = Value::from(0);
            if grav_pieces_walls(&e) {
                return false;
            }
        }
        // (brain-ports-d-02b: and every contraption kind, on a top-down map, a side-view map of one floor and a side-view
        // map of layers: EggWalls casts on a Rust room's world of the map there (objs_world, is_layered), never stepped, the
        // copy's as buildContraptions makes it, each body where the map starts it as in the copy, which propsIn moves only
        // for crates (CAT_PROP) and glass panes (walls() sets each where the block puts it); motors, hinges, sliders,
        // trampolines, bridges, droppers' anvils and launchers' guns are walls to the ray where the map starts them in both.
        // ctx-, ctxg-, ctxl-, ctxlg-egg and -disc, every level, leaves and joins)
        if ct_aside {
            if let Some(o) = e.as_object_mut() {
                e_ct = o.remove("contraptions").is_some();
            }
        }
        if !super::s2_egg::egg_map_ok(&e) {
            return false;
        }
    }
    let mut d = def.clone();
    d["mode"] = Value::from("ctf");
    if let Some(o) = d.as_object_mut() {
        o.remove("goal");
        // (what world.rs plays_mode refuses on a mode's map that these modes' recordings prove, each for the mode its
        // recordings play (brain-rest-3): Reach the goal's courses with their own game settings (bots off by the map's
        // game; its rules stay mode_refuses', rules_now), Hangout on smooth terrain (Shape park), Race with elastic
        // bands (Race switchback))
        if goal {
            o.remove("game");
        }
        if mode == "hang" {
            o.remove("terrain");
            // (and the built-in Hangout maps' Jump, Boost and arena ceiling (Skate rink) and hazard tiles (Lab: Jumping):
            // brain-last's recordings, every level; a Hangout bot reads none through plays_mode's flag-map checks)
            for k in ["jump", "boost", "boostInf", "shell"] {
                o.remove(k);
            }
            // (tsoff-7: and the built-in Hangout maps' crates, their pieces' settings and elastic bands (Hangout, Park, Arena,
            // the side-view Park), its pits and cannons below: a Hangout bot stands about, reading none of them; h7-*, every
            // level, leaves and joins)
            {
                o.remove("contraptions");
                o.remove("pieceOpts");
                if let Some(objs) = o.get_mut("objects").and_then(|l| l.as_array_mut()) {
                    objs.retain(|x| x["kind"].as_str() != Some("band"));
                }
            }
        }
        if goal || matches!(mode, "infect" | "race" | "trails" | "rally" | "disc" | "egg") {
            o.remove("jump");
        }
        if goal || matches!(mode, "infect" | "race" | "trails" | "rally" | "disc" | "egg") {
            o.remove("boost");
            o.remove("boostInf");
            // (brain-ports-d-01c: and rotating orbs, the ground's and each layer's (below): the copy turns them as a flag
            // game's (Room::rot_kind, view.rs LAYER_FIELDS), no bot of these modes reads more of them than a flag bot does;
            // rot-*, every level, leaves and joins)
            o.remove("puRotate");
        }
        if grav && layered && (matches!(mode, "infect" | "race") || (matches!(mode, "trails" | "rally") && ct_aside) || (matches!(mode, "egg" | "disc") && e_ct)) {
            o.remove("contraptions");
        }
        if mode == "race" {
            if let Some(objs) = o.get_mut("objects").and_then(|l| l.as_array_mut()) {
                objs.retain(|x| x["kind"].as_str() != Some("band"));
            }
        }
        if layered {
            if let Some(ls) = o.get_mut("layers").and_then(|l| l.as_array_mut()) {
                for l in ls.iter_mut().filter_map(|l| l.as_object_mut()) {
                    l.remove("shapes");
                    l.remove("drawn");
                    if goal || matches!(mode, "infect" | "race" | "trails" | "rally" | "disc" | "egg") {
                        l.remove("puRotate");
                    }
                }
            }
            if grav {
                o.insert(super::s2_grav::C_MODE_MARK.to_string(), Value::Bool(true));
                // (brain-ports-e-s1: a layer's springs, fans, gravity zones, loops, rails and kickers in the six modes and
                // Hangout, as a flag game of its own takes them there (s2_grav.rs pieces_of merges every layer's as
                // piecesBase does, brain-last): their bots steer on the same graph)
                if six || mode == "hang" {
                    o.insert(super::s2_grav::LAYER_PIECES_MARK.to_string(), Value::Bool(true));
                }
            }
        }
    }
    if let Some(rows) = d["tiles"].as_array_mut() {
        for r in rows.iter_mut() {
            if let Some(t) = r.as_str() {
                *r = Value::from(if mode == "hang" && !layered { t.replace(['Q', 'e', '¦', '¨', '¤', '¬', '÷', '£', '¢', '¥', '¡', '¿', '©', '°', 'V'], ".") } else { t.replace(['Q', 'e'], ".") });
            }
        }
    }
    // (brain-port-a: and on a layer of a top-down map. The room's egg and Rally ball start at the first spot in the
    // features (parseLayered's order, a layer's too) and the brain's copy reads each from its block every state; a
    // layer's 'Q' on any other mode's map is no Mars ball (room.ts loadMap: the ground's only), a floor cell to botMap as
    // view.rs parses it, and a target's floor at a spot's centre is that feature's layer (botMap.ts fieldTo, map.rs).
    // A side-view map of layers keeps them out: no recording)
    if layered && !grav {
        for l in d["layers"].as_array_mut().into_iter().flatten() {
            for r in l["tiles"].as_array_mut().into_iter().flatten() {
                if let Some(t) = r.as_str() {
                    *r = Value::from(t.replace(['Q', 'e'], "."));
                }
            }
        }
    }
    let props_aside = super::s2_mini_props::flag_props(def) && super::s2_mini_props::flag_ok(def) && crate::room::contraptions::read_contraptions(def).is_ok_and(|l| l.iter().all(|c| c.kind == "crate" || six || goal));
    if !layered {
        if props_aside {
            d = super::s2_mini_props::without_props(&d);
        }
        d[MODE_OBJS_MARK] = Value::Bool(true);
    } else if !grav && (six || goal) && props_aside {
        d = super::s2_mini_props::without_props(&d);
    }
    let objs: &[Value] = def["objects"].as_array().map_or(&[], |a| &a[..]);
    if !layered && objs.iter().any(|o| o["kind"].as_str() == Some("ball")) && !super::s2_rules::mode_refuses(def, &serde_json::json!({})) {
        if let Some(o) = d["objects"].as_array_mut() {
            o.retain(|o| o["kind"].as_str() != Some("ball"));
        }
    }
    // (brain-port-b: Race on a map of layers with free objects, map balls, item pads, props or hazards on its floors,
    // top-down or side view: race_layers)
    if mode == "race" && layered && race_layers(def, &d, settings, levels) {
        return true;
    }
    if goal && layered && grav {
        let mut d0 = def.clone();
        let s0 = super::s2_abil::strip_b2(def, &mut d0, settings);
        // (brain-ports-e-s1: and its item pads, on the ground or a layer: s2_items.rs plays them on any map)
        if let Some(o) = d0["objects"].as_array_mut() {
            o.retain(|o| o["kind"].as_str() != Some("item"));
        }
        let mut d = d;
        d["abilities"] = Value::Null;
        return !super::s2_rules::mode_refuses(&d0, &s0) && super::world::plays_flag(&d, &s0, levels);
    }
    // (tsoff-7b: Rookie and Trainee through brain-abil's gate too, recorded at both levels on the modes' maps with
    // abilities, item pads and MODE_MAPS' pieces; a game either gate plays is played, so none the rest gate played is
    // refused)
    let low = levels.iter().any(|l| !matches!(*l, "regular" | "elite" | "expert"));
    let rest = (goal && !def["game"].is_null())
        || (mode == "hang" && !def["terrain"].is_null())
        || (mode == "race" && !super::s2_abil::mode_maps(def) && def["objects"].as_array().is_some_and(|a| a.iter().any(|x| x["kind"].as_str() == Some("band"))));
    // (brain-abil-kinds: the abilities, the map's and the host's, set aside where s2b.rs plays them, s2_abil.rs mode_abil:
    // Reach the goal's courses with their own game, Hangout on terrain, Race with bands, Rookie and Trainee)
    let mut def_ab = def.clone();
    let ab_s = super::s2_abil::strip_ab(def, &mut def_ab, settings);
    let (gdef, gset) = match &ab_s {
        Some(s) => (&def_ab, s),
        None => (def, settings),
    };
    let rest_gate = |d: &Value| {
        let mut d = d.clone();
        if ab_s.is_some() {
            d["abilities"] = Value::Null;
        }
        !super::s2_rules::mode_refuses(gdef, gset) && super::world::plays_mode(&d, gset, levels)
    };
    let hang_haz = (mode == "hang" && layered && grav && hang_hazards(def)).then(|| d.clone());
    let hang_x = (mode == "hang" && hang_more(def)).then(|| d.clone());
    // (brain-ports-d-03b..03h: and the six modes, Reach the goal and Hangout, R3_CATS: their bots are the mode's target over the
    // plain bot code (or the flag bots' with the goal), which reads each of these as a flag game's of its own does
    // (plays_flag), the copy being the whole room on the map)
    let mode_x = ((goal || six || mode == "hang") && mode_more(def)).then(|| d.clone());
    let mut d0 = def.clone();
    let s0 = super::s2_abil::strip_b2(def, &mut d0, settings);
    // (brain-ports-e-s1: and the item pads of a map of layers or a side-view map, which strip_b2 keeps there: s2_items.rs
    // plays them on any map, as BrainWorld runs itemBotKeys after every think of a game with pads; for this path only)
    let mut d0 = d0;
    if (goal || six || mode == "hang") && R3_CATS.contains(&"obj") && (layered || grav || mode == "hang") {
        if let Some(o) = d0["objects"].as_array_mut() {
            o.retain(|o| o["kind"].as_str() != Some("item"));
        }
    }
    // (with its abilities, the map's and the host's, set aside as on the other maps: s2b.rs plays them; brain-ports-c-11)
    let flag = |mut dh: Value| {
        dh["abilities"] = Value::Null;
        !super::s2_rules::mode_refuses(&d0, &s0) && super::world::plays_flag(&dh, &s0, levels)
    };
    let extra = |hx: Option<Value>, hh: Option<Value>, mx: Option<Value>| {
        hh.is_some_and(flag) || hx.is_some_and(|dh| flag(dh) && c_plays(&hang_bare(def), settings, levels)) || mx.is_some_and(|dm| flag(dm) && c_plays(&mode_bare(def), settings, levels))
    };
    // (brain-ports-d-03i: Hangout on terrain went to the rest gate alone, which refuses the hazards pack: the paths below too)
    if rest {
        return rest_gate(&d) || (R3_CATS.contains(&"rest") && extra(hang_x, hang_haz, mode_x));
    }
    if low && rest_gate(&d) {
        return true;
    }
    if !super::s2_rules::mode_refuses(&d0, &s0) && super::s2_abil::mode_gate(def, &mut d, settings, levels) {
        return true;
    }
    extra(hang_x, hang_haz, mode_x)
}

/// (brain-ports-d-03b..03h) what round 3 reads in a mode's map as a flag game of its own, each its own patch: `scr` a
/// script and the map's own game, `haz` the hazards pack, `lay` map balls on a map of layers and free objects on a layer,
/// `shp` wall pieces and drawn walls, `spot` the ball and egg spot on a side-view map's layer, `loop` loop, rail and
/// kicker tiles (Eggball's and Frisbee's side-view maps: EggWalls a Rust room's world of the map), `rest` the same paths
/// for a map the rest gate judges (Hangout on terrain, Reach the goal's courses with their own game)
/// (brain-ports-e-s1) and `obj` every free object of a map of layers (on the ground too), map balls beside the map's
/// abilities or item pads, item pads on a side-view map, Hangout's and a course's with its own game (s2_items.rs plays
/// them on any map); `pit` cannon and ball pit tiles on a top-down map; `ter` smooth terrain on the ground. bpe-*,
/// elite, leaves and joins
pub const R3_CATS: &[&str] = &["scr", "haz", "lay", "shp", "spot", "loop", "rest", "obj", "pit", "ter"];

/// (brain-ports-d-03b..) a six-mode or Reach the goal map with what mode_bare sets aside
fn mode_more(def: &Value) -> bool {
    mode_bare(def) != *def
}

/// (brain-ports-d-03b..) the map without what R3_CATS reads (Reach the goal keeps its own game: the rest gate's)
fn mode_bare(def: &Value) -> Value {
    let on = |c: &str| R3_CATS.contains(&c);
    let goal = goal_on(def);
    let layered = def["layers"].as_array().is_some_and(|l| !l.is_empty());
    let grav = def["gravity"].as_f64().unwrap_or(0.0) != 0.0;
    let mut d = def.clone();
    let haz_tile = |c: char| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©');
    let piece = |c: char| matches!(c, 'q' | 's' | '/' | ',');
    let swap = |v: &mut Value, f: &dyn Fn(char) -> bool| {
        if let Some(rows) = v["tiles"].as_array_mut() {
            for r in rows.iter_mut() {
                if let Some(t) = r.as_str().filter(|t| t.chars().any(f)) {
                    *r = Value::from(t.chars().map(|c| if f(c) { '.' } else { c }).collect::<String>());
                }
            }
        }
    };
    if on("scr") {
        if let Some(o) = d.as_object_mut() {
            o.remove("script");
            if !goal {
                o.remove("game");
            }
        }
    }
    if on("haz") {
        if let Some(o) = d.as_object_mut() {
            o.remove("traps");
            o.remove("tracks");
        }
        swap(&mut d, &haz_tile);
        for l in d["layers"].as_array_mut().into_iter().flatten() {
            if let Some(o) = l.as_object_mut() {
                o.remove("traps");
            }
            swap(l, &haz_tile);
        }
        if let Some(a) = d["objects"].as_array_mut() {
            a.retain(|x| !x["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k)));
        }
    }
    if on("lay") && layered {
        if let Some(a) = d["objects"].as_array_mut() {
            a.retain(|x| x["kind"].as_str() != Some("ball") && x["layer"].as_f64().unwrap_or(0.0) == 0.0);
        }
    }
    if on("obj") {
        if let Some(a) = d["objects"].as_array_mut() {
            a.retain(|x| !layered && x["kind"].as_str() != Some("ball") && !((grav || def["mode"].as_str() == Some("hang") || (goal && !def["game"].is_null())) && x["kind"].as_str() == Some("item")));
        }
    }
    if on("pit") && !grav {
        swap(&mut d, &|c: char| matches!(c, 'V' | '°'));
        for l in d["layers"].as_array_mut().into_iter().flatten() {
            swap(l, &|c: char| matches!(c, 'V' | '°'));
        }
    }
    if on("ter") {
        if let Some(o) = d.as_object_mut() {
            o.remove("terrain");
        }
    }
    if on("shp") {
        if let Some(o) = d.as_object_mut() {
            o.remove("shapes");
            o.remove("drawn");
        }
    }
    if on("spot") && layered && grav {
        for l in d["layers"].as_array_mut().into_iter().flatten() {
            swap(l, &|c: char| matches!(c, 'Q' | 'e'));
        }
    }
    if on("loop") && grav && matches!(def["mode"].as_str(), Some("egg" | "disc")) {
        swap(&mut d, &piece);
        for l in d["layers"].as_array_mut().into_iter().flatten() {
            swap(l, &piece);
        }
    }
    d
}

/// a Hangout map with what its line in c_plays reads as a flag game's of its own: the hazards pack (its
/// settings, tiles or objects, a track, on the ground or a layer), map balls, rotating orbs (on the ground or a layer), a
/// script, the map's own game
fn hang_more(def: &Value) -> bool {
    hang_bare(def) != *def
}

/// the Hangout map without what hang_more reads: no traps or rotating orbs (ground and layers), no
/// track, the hazard tiles a floor, no hazard object or map ball, no script, no game of its own
fn hang_bare(def: &Value) -> Value {
    let mut d = def.clone();
    let tile = |c: char| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©');
    let floor = |v: &mut Value| {
        if let Some(o) = v.as_object_mut() {
            o.remove("traps");
            o.remove("puRotate");
            if let Some(rows) = o.get_mut("tiles").and_then(|r| r.as_array_mut()) {
                for r in rows.iter_mut() {
                    if let Some(t) = r.as_str().filter(|t| t.chars().any(tile)) {
                        *r = Value::from(t.chars().map(|c| if tile(c) { '.' } else { c }).collect::<String>());
                    }
                }
            }
        }
    };
    floor(&mut d);
    for l in d["layers"].as_array_mut().into_iter().flatten() {
        floor(l);
    }
    if let Some(o) = d.as_object_mut() {
        for k in ["tracks", "script", "game"] {
            o.remove(k);
        }
        if let Some(a) = o.get_mut("objects").and_then(|a| a.as_array_mut()) {
            a.retain(|x| !x["kind"].as_str().is_some_and(|k| k == "ball" || super::map::HAZ_KINDS.contains(&k)));
        }
    }
    d
}

/// a Hangout map with the hazards pack (its settings, tiles or objects, a track) on the ground or a
/// layer, and none of what c_plays' Hangout line leaves out (map balls, rotating orbs, a script, its own game)
fn hang_hazards(def: &Value) -> bool {
    let some = |v: &Value| match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    let layers: &[Value] = def["layers"].as_array().map_or(&[], |a| &a[..]);
    let tile = |c: char| matches!(c, '¦' | '¨' | '¤' | '¬' | '÷' | '£' | '¢' | '¥' | '¡' | '¿' | '©');
    let haz = std::iter::once(def).chain(layers.iter()).any(|v| some(&v["traps"]) || v["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(tile)))))
        || some(&def["tracks"])
        || def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str().is_some_and(|k| super::map::HAZ_KINDS.contains(&k))));
    let not = def["objects"].as_array().is_some_and(|a| a.iter().any(|o| o["kind"].as_str() == Some("ball")))
        || ["puRotate", "script", "game"].iter().any(|k| some(&def[*k]))
        || layers.iter().any(|l| some(&l["puRotate"]));
    haz && !not
}

/// map balls on a mini-game's map of one floor, top-down or side view: set aside on `d`, the map the
/// gates judge, as c_plays sets a mode's aside (the copy makes them as the room does, world.rs Room::new syncMapBalls;
/// the games' live() and playing() skip a spare); not beside the map's own abilities or item pads, nor what mode_refuses
/// refuses
pub fn balls_aside(def: &Value, d: &mut Value, settings: &Value) {
    let objs: &[Value] = def["objects"].as_array().map_or(&[], |a| &a[..]);
    let layered = def["layers"].as_array().is_some_and(|l| !l.is_empty());
    let _ = settings;
    if !layered && objs.iter().any(|o| o["kind"].as_str() == Some("ball")) && !super::s2_rules::mode_refuses(def, &serde_json::json!({})) {
        if let Some(o) = d["objects"].as_array_mut() {
            o.retain(|o| o["kind"].as_str() != Some("ball"));
        }
    }
}

/// a side-view map's tiles that pieces.ts builds as walls (loops, rails, kickers): the egg's ray casts (s2_egg.rs EggWalls)
/// don't have them, on the ground or a layer
fn grav_pieces_walls(def: &Value) -> bool {
    let rows = |d: &Value| d["tiles"].as_array().into_iter().flatten().any(|r| r.as_str().is_some_and(|t| t.contains(['q', 's', '/', ','])));
    rows(def) || def["layers"].as_array().into_iter().flatten().any(rows)
}

/// the key race_layers sets on its copy of the map (world.rs plays_on and merge_unproven read it; no map has it): a side-view
/// map of layers read as a top-down one is for the hazards, item pads and map balls on its floors, and props there too
pub const RACE_LAYERS_MARK: &str = "_brainRaceLayers";

/// (brain-port-b) Race on a map of layers whose floors carry what a flag game of its own plays there (free objects on any
/// floor, map balls, a layer's hazards, item pads, movable blocks and anvils): Race's bots read none of it themselves
/// (race.ts botTarget is the next line's middle, spawnAt the line's), so they route on the copy's map as a flag game's
/// bots do (world.rs plays_flag on `d`, the map c_plays read as a flag map), and on a side-view one too (RACE_LAYERS_MARK:
/// hazards, pads and props on its floors, as on a top-down one). Item pads as s2_abil.rs strip_b2 sets them aside for a
/// mode's map of one floor (botItems.ts itemBotKeys after each think, s2b.rs). Not: the map's own settings (Jump, Boost,
/// rotating orbs, a script, its own game; a layer's rotating orbs), crates and a `props` list, and the host rules
/// mode_refuses and plays() refuse. Recorded at every level, leaves and joins (lrace-pieces, lrace-free, lrace-haz,
/// lgrav-race-pieces, lgrav-race-free; rs-layer-band's 18)
fn race_layers(def: &Value, d: &Value, settings: &Value, levels: &[&str]) -> bool {
    let some = |v: &Value| match v {
        Value::Null => false,
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
        Value::Bool(b) => *b,
        _ => true,
    };
    if ["jump", "boost", "puRotate", "script", "game", "contraptions", "props"].iter().any(|k| some(&d[*k])) {
        return false;
    }
    if d["layers"].as_array().is_some_and(|ls| ls.iter().any(|l| some(&l["puRotate"]))) {
        return false;
    }
    let mut nopads = def.clone();
    if let Some(o) = nopads["objects"].as_array_mut() {
        o.retain(|o| o["kind"].as_str() != Some("item"));
    }
    let mut d = d.clone();
    let settings = &super::s2_abil::strip_b2(def, &mut nopads, settings);
    d["abilities"] = Value::Null;
    d[RACE_LAYERS_MARK] = Value::Bool(true);
    !super::s2_rules::mode_refuses(&nopads, settings) && super::world::plays_flag(&d, settings, levels)
}

/// shared/goal.ts goalOn (GOAL_LIVE is on)
pub fn goal_on(def: &Value) -> bool {
    let mode = def["mode"].as_str().unwrap_or("ctf");
    super::w3shared::truthy(&def["goal"]) && (mode == "ctf" || mode == "nf")
}

impl Modes {
    /// the copy's mode for a new map (new Room: makeMode, the Rally ball at the map's rally spot)
    pub fn new(map: &ParsedMap, settings: &Value) -> Modes {
        let def = &map.def;
        let mode = def["mode"].as_str().unwrap_or("ctf");
        let rules = &settings["rules"];
        let kind = if goal_on(def) {
            Kind::Goal(GoalM::new(def))
        } else {
            match mode {
                "hang" => Kind::Hang,
                "infect" => Kind::Infect(Infect::default()),
                "race" => Kind::Race(RaceM::new(def)),
                "trails" => Kind::Trails(Box::new(TrailsM::new(rules))),
                _ => Kind::None,
            }
        };
        let puck = if mode == "rally" { map.features.iter().find(|f| f.kind == FeatType::Rally).map(|f| Puck { x: f.cx, y: f.cy, vx: 0.0, vy: 0.0 }) } else { None };
        Modes { kind, mode_json: None, end_hold: None, puck, kick_at: vec![], egg: mode == "egg" || mode == "disc", disc: None }
    }
    /// room.mode exists
    pub fn has_mode(&self) -> bool {
        !matches!(self.kind, Kind::None)
    }
    /// Player.kickAt
    pub fn kick_at(&self, id: u8) -> Option<i64> {
        self.kick_at.iter().find(|k| k.0 == id).map(|k| k.1)
    }
}

/// botBrainWorld.ts onMessage from the egg to `held`, for S2-C's modes: a Frisbee disc's stall and side (eggBrain.ts
/// eggFromState: with the egg block only; the egg itself is S2-A's, Books.s2.egg), the Rally ball and kick clocks
/// (rallyBrain.ts puckFromState), the mode block (kept, and put into the mode: modeFromState), the countdown's end as
/// the room's bots see it (with the mode's start() where it has brainStart). Call it with the room as the state's base
/// left it (room.tick = the state's tick + 1, phase and phaseEnds the state's). Answers `held`: the room's field holds
/// still (a mode's game over, or its clock out): no bot thinks this state.
pub fn on_state(md: &mut Modes, room: &mut Room, bl: &Blocks) -> bool {
    let s_tick = room.tick - 1;
    let (s_phase, s_ends) = (room.phase, room.phase_ends);
    let (mode_json, puck) = (bl.mode, bl.puck);
    if let (Some(_), Some(d), true) = (bl.egg, bl.disc, md.egg && room.map.def["mode"] == "disc") {
        if let Some(st) = super::s2_disc::disc_block(d, s_tick) {
            md.disc = Some(st);
        }
    }
    if let (Some(b), true) = (puck, md.puck.is_some()) {
        let f = |o: usize| f32::from_le_bytes(b[o..o + 4].try_into().unwrap()) as f64;
        md.puck = Some(Puck { x: f(1), y: f(5), vx: f(9), vy: f(13) });
        let n = b[17] as usize;
        let mut at: Vec<(u8, i64)> = vec![];
        for k in 0..n {
            let id = b[18 + k * 3];
            let since = u16::from_le_bytes([b[19 + k * 3], b[20 + k * 3]]) as i64;
            // (a JavaScript Map from the list: a repeated id keeps its first place and its last value)
            match at.iter_mut().find(|a| a.0 == id) {
                Some(a) => a.1 = s_tick - since,
                None => at.push((id, s_tick - since)),
            }
        }
        md.kick_at = room.players.iter().filter_map(|p| at.iter().find(|a| a.0 == p.id).copied()).collect();
    }
    if let Some(j) = mode_json {
        md.mode_json = Some(j.to_string());
    }
    if md.mode_json.is_some() && brain_in_kind(&md.kind) {
        let b: Value = serde_json::from_str(md.mode_json.as_deref().unwrap()).unwrap_or(Value::Null);
        let s = if b["s"].is_null() { None } else { Some(&b["s"]) };
        let x = &b["x"];
        match &mut md.kind {
            Kind::Infect(m) => m.brain_in(s),
            Kind::Race(m) => m.brain_in(s),
            Kind::Goal(m) => m.brain_in(s, x, room),
            Kind::Trails(m) => m.brain_in(s, x, room),
            Kind::None | Kind::Hang => {}
        }
        md.end_hold = b["h"].as_f64();
    }
    if md.egg || md.has_mode() {
        if room.phase == Phase::Countdown && room.tick >= room.phase_ends {
            room.phase = Phase::Playing;
            match &mut md.kind {
                Kind::Infect(_) => infect_start(room),
                Kind::Race(m) => m.start(room),
                Kind::Goal(m) => m.start(room),
                Kind::Trails(m) => m.start(room),
                Kind::None | Kind::Hang => {}
            }
        }
    }
    // (Race's spawnAt, for world.rs pickSpawn: each run's spot as this state leaves it; a ball that leaves or comes
    // back before the next state spawns there with no draw)
    room.mode_spots = match &md.kind {
        Kind::Race(m) => m.runs.iter().filter_map(|r| m.spawn_at(room, r.id).map(|at| (r.id, at))).collect(),
        _ => vec![],
    };
    let plays_on = match &md.kind {
        Kind::Trails(m) => m.brain_plays_on(room),
        _ => false,
    };
    md.has_mode() && ((s_phase == Phase::Ended && md.end_hold.map_or(true, |at| room.tick as f64 >= at)) || (s_phase == Phase::Playing && s_ends > 0 && room.tick >= s_ends && !plays_on))
}

fn brain_in_kind(k: &Kind) -> bool {
    matches!(k, Kind::Infect(_) | Kind::Race(_) | Kind::Goal(_) | Kind::Trails(_))
}

/// room.mode?.botTarget?.(me): None = undefined (the bot picks its own), Some(None) = null (hold still), Some(Some(t))
pub fn mode_aim(cx: &mut Ctx, md: &mut Modes, me: usize) -> Option<Option<Target>> {
    match &mut md.kind {
        Kind::Infect(m) => m.bot_target(cx, me),
        Kind::Race(m) => m.bot_target(cx, me),
        Kind::Goal(m) => m.bot_target(cx, me),
        _ => None,
    }
}

/// a target as a TS object literal makes it (a fresh identity)
fn tgt(cx: &mut Ctx, x: f64, y: f64, slow: bool, direct: bool) -> Target {
    Target { x, y, slow, direct, l: None, lined: false, uid: cx.books.uid() }
}

/// room.ts playing(): every ball on a team, spares aside (players' order)
fn playing(room: &Room) -> impl Iterator<Item = usize> + '_ {
    room.players.iter().enumerate().filter(|(_, p)| p.team != 0 && !p.spare).map(|(i, _)| i)
}

// ---------------------------------------------------------------- Infection (modes/infection.ts)

#[derive(Clone, Copy, Debug)]
pub struct Flee {
    pub x: f64,
    pub y: f64,
    pub until: f64,
}
#[derive(Default)]
pub struct Infect {
    /// the game is set up (brainIn: the state is there)
    pub on: bool,
    /// hold to turn (the state's `hold`, infect.rs): a zombie on its target stays on it
    pub hold: bool,
    /// bots: where each one is running to, and until when (a JavaScript Map by id)
    pub flee: Vec<(u8, Flee)>,
    /// openTiles' cache
    open: Option<Vec<(f64, f64)>>,
}

/// Infection.start in the brain: count() (the score: zombies, survivors)
fn infect_start(room: &mut Room) {
    let all: Vec<usize> = playing(room).collect();
    let z = all.iter().filter(|&&i| room.players[i].team == INFECT_ZOMBIE).count() as i32;
    room.score = [z, all.len() as i32 - z];
}

impl Infect {
    /// infection.ts:44 brainIn (the bots read only whether the game is on; st's `first` and `at` are not read by them)
    fn brain_in(&mut self, st: Option<&Value>) {
        self.on = st.is_some();
        self.hold = st.map_or(false, |s| s.get("hold").is_some());
    }

    /// infection.ts:212 openTiles: every floor tile with floor all round it and no spike on it
    fn open_tiles(&mut self, m: &ParsedMap) -> &[(f64, f64)] {
        if self.open.is_none() {
            let mut out = vec![];
            for y in 1..m.h - 1 {
                for x in 1..m.w - 1 {
                    let mut ok = true;
                    'n: for dy in -1..=1 {
                        for dx in -1..=1 {
                            if is_solid_char(m.char_at(x + dx, y + dy)) {
                                ok = false;
                                break 'n;
                            }
                        }
                    }
                    if ok && !m.cell(x, y).iter().any(|&i| m.features[i].kind == FeatType::Spike) {
                        out.push((x as f64 + 0.5, y as f64 + 0.5));
                    }
                }
            }
            self.open = Some(out);
        }
        self.open.as_deref().unwrap()
    }

    /// infection.ts:190 botTarget
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        let Some(mb) = mp.body.as_ref() else { return None };
        if !self.on {
            return None;
        }
        if room.phase == Phase::Countdown {
            return Some(None);
        }
        let pos = (mb.x, mb.y);
        let all: Vec<usize> = playing(room).filter(|&i| i != me && room.players[i].alive && room.players[i].body.is_some()).collect();
        if mp.team == INFECT_ZOMBIE {
            let (mut best, mut bd) = (None, f64::INFINITY);
            for &i in all.iter().filter(|&&i| room.players[i].team == INFECT_HUMAN) {
                let q = room.players[i].body.as_ref().unwrap();
                let d = jsnum::hypot(q.x - pos.0, q.y - pos.1);
                if d < bd {
                    bd = d;
                    best = Some(i);
                }
            }
            let Some(best) = best else { return Some(None) };
            let (qx, qy) = { let q = room.players[best].body.as_ref().unwrap(); (q.x, q.y) };
            let v = super::seen::place_vel(cx, best);
            // (hold to turn: within a ball's width keep steering at where it is going, sitting on it)
            if self.hold && bd < 1.0 {
                return Some(Some(tgt(cx, qx + v.0 * 0.1, qy + v.1 * 0.1, false, true)));
            }
            let lead = jsnum::min(0.6, bd / 12.0);
            return Some(Some(tgt(cx, qx + v.0 * lead, qy + v.1 * lead, false, bd < 3.0)));
        }
        let mut zs: Vec<(f64, f64)> = vec![];
        for &i in all.iter().filter(|&&i| cx.room.players[i].team == INFECT_ZOMBIE) {
            let (qx, qy) = { let q = cx.room.players[i].body.as_ref().unwrap(); (q.x, q.y) };
            let v = super::seen::place_vel(cx, i);
            zs.push((qx + v.0 * 0.3, qy + v.1 * 0.3));
        }
        if zs.is_empty() {
            return Some(None);
        }
        let dists = |x: f64, y: f64| -> f64 { jsnum::minn(&zs.iter().map(|z| jsnum::hypot(z.0 - x, z.1 - y)).collect::<Vec<_>>()) };
        let near = dists(pos.0, pos.1);
        let t = cx.room.tick;
        let cur = self.flee.iter().find(|f| f.0 == mp.id).map(|f| f.1);
        let cur_safe = match cur {
            Some(c) => dists(c.x, c.y),
            None => 0.0,
        };
        if let Some(c) = cur {
            if (t as f64) < c.until && jsnum::hypot(c.x - pos.0, c.y - pos.1) > 1.2 && (near > 5.0 || cur_safe > near + 2.0) {
                return Some(Some(tgt(cx, c.x, c.y, false, false)));
            }
        }
        let id = mp.id;
        let spots = self.open_tiles(&room.map);
        let (mut best, mut bs) = (None::<(f64, f64)>, f64::NEG_INFINITY);
        let mut i = 0;
        while i < 48 && !spots.is_empty() {
            let s = spots[(cx.rng.random() * spots.len() as f64).floor() as usize];
            let safe = dists(s.0, s.1);
            let trip = jsnum::hypot(s.0 - pos.0, s.1 - pos.1);
            let mut through = f64::INFINITY;
            for z in &zs {
                let tt = trip * trip;
                let den = if tt == 0.0 || tt.is_nan() { 1.0 } else { tt };
                let k = jsnum::max(0.0, jsnum::min(1.0, ((z.0 - pos.0) * (s.0 - pos.0) + (z.1 - pos.1) * (s.1 - pos.1)) / den));
                through = jsnum::min(through, jsnum::hypot(pos.0 + (s.0 - pos.0) * k - z.0, pos.1 + (s.1 - pos.1) * k - z.1));
            }
            let score = jsnum::min(safe, 14.0) - trip * 0.15 + jsnum::min(through, 4.0) * 1.2;
            if score > bs {
                bs = score;
                best = Some(s);
            }
            i += 1;
        }
        let Some(best) = best else { return Some(None) };
        let until = t as f64 + jsnum::round(TICK_RATE as f64 * (0.8 + cx.rng.random() * 0.6));
        let next = Flee { x: best.0, y: best.1, until };
        match self.flee.iter_mut().find(|f| f.0 == id) {
            Some(f) => f.1 = next,
            None => self.flee.push((id, next)),
        }
        Some(Some(tgt(cx, best.0, best.1, false, false)))
    }
}

// ---------------------------------------------------------------- Race (modes/race.ts)

#[derive(Clone, Debug)]
pub struct Run {
    pub id: u8,
    pub cp: usize,
    pub done: bool,
    /// the run's lap (1 at the start; spawnAt reads it)
    pub lap: i64,
}
pub struct RaceM {
    lines: Vec<[f64; 4]>,
    /// st.go and st.runs (what the bots read)
    go: f64,
    pub runs: Vec<Run>,
}

/// shared/race.ts firstCp
fn first_cp(lines: &[[f64; 4]]) -> usize {
    if lines.len() > 1 {
        1
    } else {
        0
    }
}
/// shared/race.ts nextCp
fn next_cp(lines: &[[f64; 4]], cp: usize) -> usize {
    if cp == 0 {
        first_cp(lines)
    } else if cp + 1 >= lines.len() {
        0
    } else {
        cp + 1
    }
}
fn mid(l: &[f64; 4]) -> (f64, f64) {
    ((l[0] + l[2]) / 2.0, (l[1] + l[3]) / 2.0)
}
/// shared/race.ts crossWay: the way across line i the course runs (from the line before it)
fn cross_way(lines: &[[f64; 4]], i: usize) -> Option<(f64, f64)> {
    let l = &lines[i];
    let len = super::jsnum::hypot(l[2] - l[0], l[3] - l[1]);
    if len == 0.0 || len.is_nan() || lines.len() < 2 {
        return None;
    }
    let (nx, ny) = (-(l[3] - l[1]) / len, (l[2] - l[0]) / len);
    let prev = &lines[(i + lines.len() - 1) % lines.len()];
    let ((mx, my), (px, py)) = (mid(l), mid(prev));
    let d = (px - mx) * nx + (py - my) * ny;
    if d.abs() < 0.5 {
        return None;
    }
    Some(if d > 0.0 { (-nx, -ny) } else { (nx, ny) })
}
/// shared/race.ts forwardAt
fn forward_at(lines: &[[f64; 4]], i: usize) -> (f64, f64) {
    let a = mid(&lines[i]);
    let b = mid(lines.get(next_cp(lines, i)).unwrap_or(&lines[i]));
    let l = super::jsnum::hypot(b.0 - a.0, b.1 - a.1);
    if l > 1e-6 {
        ((b.0 - a.0) / l, (b.1 - a.1) / l)
    } else {
        (1.0, 0.0)
    }
}

impl RaceM {
    fn new(def: &Value) -> RaceM {
        let lines = def["race"]["lines"]
            .as_array()
            .map(|a| a.iter().map(|l| [0, 1, 2, 3].map(|k| l[k].as_f64().unwrap_or(f64::NAN))).collect())
            .unwrap_or_default();
        RaceM { lines, go: 0.0, runs: vec![] }
    }
    /// race.ts:95 brainIn
    fn brain_in(&mut self, st: Option<&Value>) {
        match st {
            Some(s) if s["k"] == "race" && super::w3shared::truthy(&s["go"]) => {
                self.go = s["go"].as_f64().unwrap_or(0.0);
                self.runs = s["runs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|r| Run { id: r["id"].as_u64().unwrap_or(0) as u8, cp: r["cp"].as_u64().unwrap_or(0) as usize, done: super::w3shared::truthy(&r["done"]), lap: r["lap"].as_i64().unwrap_or(1) })
                    .collect();
            }
            _ => {
                self.go = 0.0;
                self.runs.clear();
            }
        }
    }
    /// race.ts:72 start (in the brain): the gun now, a fresh run for everyone playing, the orbs emptied unless it's a
    /// race with powerups
    fn start(&mut self, room: &mut Room) {
        self.go = room.tick as f64;
        let cp = first_cp(&self.lines);
        self.runs = playing(room).map(|i| Run { id: room.players[i].id, cp, done: false, lap: 1 }).collect();
        if crate::room::rules::value(&room.rules, "raceStyle") != 1.0 {
            for (i, f) in room.map.features.iter().enumerate() {
                if f.kind == FeatType::Powerup {
                    if let Some(s) = room.feat.get_mut(i) {
                        *s = super::world::FeatState { s: 0, u: 0 };
                    }
                }
            }
        }
    }
    /// race.ts:155 spawnAt: a racer past its first line comes back just past the last line it crossed, a spot with no
    /// random draw (pickSpawn's own draws are skipped). The copy takes the first spot it tries (k = 0, a little past the
    /// line's middle); which spot does not change a draw, and the next state places the ball.
    fn spawn_at(&self, room: &Room, id: u8) -> Option<(f64, f64)> {
        if self.go == 0.0 || self.go.is_nan() || !matches!(room.phase, Phase::Playing | Phase::Overtime) {
            return None;
        }
        let lines = &self.lines;
        let r = self.runs.iter().find(|r| r.id == id)?;
        if r.done || lines.is_empty() {
            return None;
        }
        let first = first_cp(lines);
        if r.lap == 1 && r.cp == first {
            return None;
        }
        let prev = if r.cp == first { 0 } else if r.cp == 0 { lines.len() - 1 } else { r.cp - 1 };
        let (fx, fy) = cross_way(lines, prev).unwrap_or_else(|| forward_at(lines, prev));
        let (mx, my) = mid(&lines[prev]);
        Some((mx + fx * 0.8, my + fy * 0.8))
    }
    /// race.ts:221 botTarget
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        let Some(mb) = mp.body.as_ref() else { return None };
        if self.lines.is_empty() {
            return None;
        }
        if room.phase == Phase::Countdown || room.phase == Phase::Ended {
            return Some(None);
        }
        let r = self.runs.iter().find(|r| r.id == mp.id);
        if r.is_some_and(|r| r.done) {
            return Some(None);
        }
        let cp = r.map_or(first_cp(&self.lines), |r| r.cp);
        let (mx, my) = mid(&self.lines[cp]);
        let d = jsnum::hypot(mx - mb.x, my - mb.y);
        if d < 3.0 {
            let (nx, ny) = mid(&self.lines[next_cp(&self.lines, cp)]);
            let k = (3.0 - d) / 3.0;
            return Some(Some(tgt(cx, mx + (nx - mx) * 0.35 * k, my + (ny - my) * 0.35 * k, false, false)));
        }
        Some(Some(tgt(cx, mx, my, false, false)))
    }
}

// ---------------------------------------------------------------- Reach the goal (modes/goal.ts)

pub struct GoalM {
    /// shared/goal.ts goalBoxes: (x0, y0, x1, y1)
    boxes: Vec<[f64; 4]>,
    coins: Vec<(f64, f64)>,
    /// st.clear, st.go, st.runs (each run's id and coins taken, `c`)
    clear: Option<String>,
    go: f64,
    pub runs: Vec<(u8, Option<Vec<f64>>)>,
    def_clear: Option<String>,
    pub ends_at: f64,
    /// a JavaScript Map by id: back to the start at that tick
    pub again: Vec<(u8, f64)>,
}

impl GoalM {
    fn new(def: &Value) -> GoalM {
        let marks = def["marks"].as_array().cloned().unwrap_or_default();
        let num = |v: &Value, d: f64| if v.is_null() { d } else { v.as_f64().unwrap_or(f64::NAN) };
        let mut boxes = vec![];
        let mut coins = vec![];
        for m in &marks {
            if m["k"] == "goal" {
                let (w, h) = (num(&m["w"], 1.0), num(&m["h"], 1.0));
                let (x, y) = (num(&m["x"], f64::NAN), num(&m["y"], f64::NAN));
                boxes.push([x - w / 2.0, y - h / 2.0, x + w / 2.0, y + h / 2.0]);
            } else if m["k"] == "coin" {
                coins.push((num(&m["x"], f64::NAN), num(&m["y"], f64::NAN)));
            }
        }
        let def_clear = def["goal"]["clear"].as_str().map(|s| s.to_string());
        GoalM { boxes, coins, clear: def_clear.clone(), go: 0.0, runs: vec![], def_clear, ends_at: 0.0, again: vec![] }
    }
    /// goal.ts:91 brainIn
    fn brain_in(&mut self, st: Option<&Value>, extra: &Value, _room: &Room) {
        match st {
            Some(s) if s["k"] == "goal" && super::w3shared::truthy(&s["go"]) => {
                self.go = s["go"].as_f64().unwrap_or(0.0);
                self.clear = s["clear"].as_str().map(|c| c.to_string());
                self.runs = s["runs"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|r| (r["id"].as_u64().unwrap_or(0) as u8, r["c"].as_array().map(|c| c.iter().map(|x| x.as_f64().unwrap_or(f64::NAN)).collect())))
                    .collect();
            }
            _ => {
                self.go = 0.0;
                self.clear = self.def_clear.clone();
                self.runs.clear();
            }
        }
        self.ends_at = extra["e"].as_f64().unwrap_or(0.0);
        self.again.clear();
        for a in extra["a"].as_array().into_iter().flatten() {
            let id = a[0].as_u64().unwrap_or(0) as u8;
            let at = a[1].as_f64().unwrap_or(f64::NAN);
            match self.again.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = at,
                None => self.again.push((id, at)),
            }
        }
    }
    /// goal.ts:111 start (in the brain): reset, the gun now, a fresh run for everyone playing (the 'nopu' clear takes
    /// their powerups: hooks.powerup(p, k, 0))
    fn start(&mut self, room: &mut Room) {
        self.ends_at = 0.0;
        self.again.clear();
        self.clear = self.def_clear.clone();
        self.go = room.tick as f64;
        let ids: Vec<usize> = playing(room).collect();
        self.runs = ids.iter().map(|&i| (room.players[i].id, None)).collect();
        if self.clear.as_deref() == Some("nopu") {
            let t = room.tick;
            for &i in &ids {
                for k in 0..super::consts::NPU {
                    if room.players[i].pu[k] > t {
                        room.players[i].pu[k] = 0;
                    }
                }
            }
        }
    }
    /// goal.ts:131 spawned and :144 joined, in the brain (Room.addPlayer's spawn): a newcomer on a team gets a fresh run
    /// once the gun has gone. Its coins are none either way (the copy never takes one: afterStep is the room's), so a
    /// run made again keeps only its place in the list, as newRun's does
    pub fn spawned(&mut self, room: &Room, i: usize) {
        let p = &room.players[i];
        if self.go == 0.0 || self.go.is_nan() || p.team == 0 || p.spare || self.runs.iter().any(|r| r.0 == p.id) {
            return;
        }
        self.runs.push((p.id, None));
    }
    /// goal.ts:297 botTarget
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        let Some(mb) = mp.body.as_ref() else { return None };
        if self.boxes.is_empty() {
            return None;
        }
        if room.phase == Phase::Countdown || room.phase == Phase::Ended || self.ends_at != 0.0 && !self.ends_at.is_nan() || self.again.iter().any(|a| a.0 == mp.id) {
            return Some(None);
        }
        let (qx, qy) = (mb.x, mb.y);
        let r = self.runs.iter().find(|r| r.0 == mp.id);
        if self.clear.as_deref() == Some("coins") {
            if let Some(r) = r {
                let (mut best, mut bd) = (None, f64::INFINITY);
                for (i, c) in self.coins.iter().enumerate() {
                    if r.1.as_ref().is_some_and(|taken| taken.iter().any(|&k| k == i as f64)) {
                        continue;
                    }
                    let d = jsnum::hypot(c.0 - qx, c.1 - qy);
                    if d < bd {
                        bd = d;
                        best = Some(*c);
                    }
                }
                if let Some(c) = best {
                    return Some(Some(tgt(cx, c.0, c.1, false, false)));
                }
            }
        }
        // (shared/goal.ts nearestGoal)
        let (mut best, mut bd) = (None, f64::INFINITY);
        for b in &self.boxes {
            let (mx, my) = ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0);
            let d = jsnum::hypot(mx - qx, my - qy);
            if d < bd {
                bd = d;
                best = Some((mx, my));
            }
        }
        Some(best.map(|b| tgt(cx, b.0, b.1, false, false)))
    }
}

#[allow(unused)]
fn solid_cell(m: &ParsedMap, x: f64, y: f64) -> bool {
    if !x.is_finite() || !y.is_finite() {
        return true;
    }
    let c = m.char_at(x.floor() as i32, y.floor() as i32);
    is_solid_char(c) || is_diag_char(c)
}

#[cfg(test)]
mod tests {
    #[test]
    fn map_balls_play() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        let ball = |team: u8| serde_json::json!({ "kind": "ball", "x": 3.5, "y": 2.5, "params": { "team": team } });
        let t = serde_json::json!(["#########", "#.......#", "#.r...b.#", "#.......#", "#########"]);
        let paint = serde_json::json!({ "id": "pb", "mode": "mini", "mini": "paint", "tiles": t, "objects": [ball(0), ball(1)] });
        for l in ["trainee", "rookie", "regular", "elite", "expert"] {
            for n in ["gap3-egg-balls", "gap3-disc-balls"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
            assert!(super::super::world::plays_any(&paint, &s, &[l]), "paint {l}");
        }
        for r in [serde_json::json!({ "rules": { "abilities": 1 } }), serde_json::json!({ "rules": { "items": 0 } })] {
            assert!(super::super::world::plays_any(&map("gap3-egg-balls"), &r, &["elite"]), "{r}");
            assert!(super::super::world::plays_any(&paint, &r, &["elite"]), "paint {r}");
        }
        let mut lay = paint.clone();
        lay["layers"] = serde_json::json!([{ "kind": "floor", "name": "Up", "tiles": t }]);
        // (Paint the floor's map balls on a map of layers: played since brain-ports-d-10a, s2_mini.rs flag_read)
        assert!(super::super::world::plays_any(&lay, &s, &["elite"]));
        assert!(super::super::s2_egg::egg_map_ok(&map("gap3-egg-balls")));
    }

    /// brain-port-a: the egg spot or the Rally ball tile on a layer of a top-down map plays in every mode that takes the
    /// tile on the ground (the seven test maps, and their ground twins as before); the spot and ball start where the
    /// room puts them; side view stays out
    #[test]
    fn layer_spot_plays() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        for n in ["ldisc-up", "legg-up", "lhang-tile", "linf-tile", "lrally-up", "ltra-tile", "lgoal-coins", "ldisc-tile", "legg-tile", "lrally-tile"] {
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
        }
        // (the Rally ball's start: its spot on the layer, as room.ts finds it)
        let def = map("lrally-up");
        let pm = super::ParsedMap::parse(&def);
        let md = super::Modes::new(&pm, &s);
        let p = md.puck.expect("puck");
        assert_eq!((p.x, p.y), (31.5, 8.5));
        // (side view: plays since brain-ports-d-03g, a spot on a side-view map's layer)
        let mut g = map("lrally-up");
        g["gravity"] = serde_json::json!(10);
        assert!(super::c_plays(&g, &s, &["elite"]));
    }

    #[test]
    fn mode_contraptions_play() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        for n in ["motors-ctf", "hinges-ctf"] {
            for m in ["infect", "trails"] {
                let mut d = map(n);
                d["mode"] = serde_json::json!(m);
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&d, &s, &[l]), "{n} {m} {l}");
                }
            }
        }
        let mut d = map("glass-ctf");
        d["mode"] = serde_json::json!("infect");
        assert!(super::super::world::plays_any(&d, &s, &["elite"]), "glass");
        let mut d = map("motors-ctf");
        d["mode"] = serde_json::json!("egg");
        assert!(super::super::world::plays_any(&d, &s, &["elite"]), "Eggball's motors");
        let mut n = 0;
        for m in ["inf", "race", "tra", "rally", "disc", "egg"] {
            for k in ["ctx", "ctxg", "ctxl", "ctxlg"] {
                let d = map(&format!("{k}-{m}"));
                assert!(crate::room::contraptions::read_contraptions(&d).is_ok_and(|l| l.len() >= 16), "{k}-{m}");
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&d, &s, &[l]), "{k}-{m} {l}");
                }
                // (a `props` list beside them: refused, as a flag game's)
                let mut p = d.clone();
                p["props"] = serde_json::json!([{ "kind": "crate" }]);
                assert!(!super::super::world::plays_any(&p, &s, &["elite"]), "{k}-{m} props");
                n += 1;
            }
        }
        assert_eq!(n, 24);
        let mut d = map("motors-ctf");
        d["goal"] = serde_json::json!({});
        // (Reach the goal's motors play since brain-ports-d-03c)
        assert!(super::super::world::plays_any(&d, &s, &["elite"]), "Reach the goal's motors");
    }

    #[test]
    fn hang_hazards_layers_play() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        for n in ["lgrav-haz-hang", "lgrav-hang", "gct-lgrav-hang"] {
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
        }
        let d = map("lgrav-haz-hang");
        assert!(super::super::world::plays_any(&d, &serde_json::json!({ "rules": { "lives": 3, "jump": 2, "collide": 4, "pu_swap": 1 } }), &["elite"]));
        // (with the host's ability rules too since brain-ports-c-11)
        assert!(super::super::world::plays_any(&d, &serde_json::json!({ "rules": { "abilities": 1 } }), &["elite"]));
        let mut d2 = d.clone();
        d2["objects"].as_array_mut().unwrap().push(serde_json::json!({ "id": "nb", "kind": "ball", "x": 30.5, "y": 20.5, "angle": 0 }));
        assert!(super::super::world::plays_any(&d2, &s, &["elite"]), "map balls");
    }

    #[test]
    fn hang_more_plays() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        let mut n = 0;
        for k in ["td", "tl", "sv", "sl"] {
            for w in ["bal", "scr"] {
                let f = format!("hng-{k}-{w}");
                let d = map(&f);
                assert!(super::hang_more(&d), "{f}");
                assert!(!super::hang_more(&super::hang_bare(&d)), "{f} bare");
                assert!(super::c_plays(&super::hang_bare(&d), &s, &["elite"]), "{f} bare plays");
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&d, &s, &[l]), "{f} {l}");
                }
                assert!(super::super::world::plays_any(&d, &serde_json::json!({ "rules": { "lives": 3, "collide": 4, "pu_swap": 1 } }), &["elite"]), "{f} rules");
                assert!(!super::super::world::plays_any(&d, &serde_json::json!({ "rules": { "noSuchRule": 1 } }), &["elite"]), "{f} unknown rule");
                n += 1;
            }
        }
        assert_eq!(n, 8);
    }

    /// brain-ports-a: Eggball and Frisbee on side-view maps, one floor and layers, every level; a loop, rail or kicker
    /// tile, the abilities, free objects and crates still refused (their flat twins refuse the last two too)
    #[test]
    fn grav_egg_disc_plays() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        for n in ["grav-egg", "grav-mix-egg", "lgrav-egg", "lgrav-keys-egg", "lgrav-pit-egg", "lgrav-push-egg", "grav-disc", "lgrav-disc"] {
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
            assert!(super::super::world::plays_any(&map(n), &serde_json::json!({ "rules": { "respawn": 10, "accel": 200, "pu_swap": 1, "lives": 9 } }), &["elite"]), "{n} rules");
            assert!(super::super::world::plays_any(&map(n), &serde_json::json!({ "rules": { "abilities": 5 } }), &["elite"]), "{n} abilities");
        }
        // (a loop tile on the ground or a layer: pieces.ts walls the egg's casts don't have)
        for (n, lay) in [("grav-egg", false), ("lgrav-disc", true)] {
            let mut d = map(n);
            let rows = if lay { &mut d["layers"][0]["tiles"] } else { &mut d["tiles"] };
            let r1 = rows[1].as_str().unwrap().to_string();
            let i = r1.find('.').expect("a floor tile");
            rows[1] = serde_json::Value::from(format!("{}s{}", &r1[..i], &r1[i + 1..]));
            // (since brain-ports-d-03h: EggWalls a Rust room's world of the map, with the loop's walls)
            assert!(super::super::world::plays_any(&d, &s, &["elite"]), "{n} loop tile");
        }
        for n in ["grav-egg-objs", "grav-disc-objs", "gap3-egg-grav-balls", "gct-lgrav-egg"] {
            for l in ["rookie", "elite", "expert"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
        }
        let mut d = map("gct-lgrav-egg");
        d["mode"] = serde_json::json!("disc");
        assert!(super::super::world::plays_any(&d, &s, &["elite"]), "gct-lgrav-egg as Frisbee");
        d["contraptions"].as_array_mut().unwrap().push(serde_json::json!({ "id": "t9", "kind": "tramp", "x": 20.5, "y": 22.5, "angle": 0 }));
        assert!(super::super::world::plays_any(&d, &s, &["elite"]), "a trampoline");
        // (a top-down Eggball map with gravity switched on in the editor)
        let mut d = map("grav-egg");
        d["gravity"] = serde_json::json!(0);
        assert!(super::super::world::plays_any(&d, &s, &["elite"]));
        d["gravity"] = serde_json::json!(1);
        assert!(super::super::world::plays_any(&d, &s, &["elite"]));
    }

    /// a state message with no balls and no features, then the flag lock, the Rally ball and a mode block
    #[test]
    fn blocks_walk() {
        let mut b = vec![1u8];
        b.extend_from_slice(&100u32.to_le_bytes());
        b.push(2);
        b.extend_from_slice(&0i32.to_le_bytes());
        b.extend_from_slice(&[0, 0, 0, 0, 0]);
        b.extend_from_slice(&0u16.to_le_bytes());
        b.extend_from_slice(&[super::LOCK_KIND, 5, 0]);
        b.push(super::PUCK_KIND);
        for v in [1.5f32, 2.5, 0.0, -1.0] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b.extend_from_slice(&[1, 7, 3, 0]);
        let j = br#"{"s":null,"x":null}"#;
        b.push(super::MODE_BLOCK);
        b.extend_from_slice(&(j.len() as u32).to_le_bytes());
        b.extend_from_slice(j);
        let bl = super::blocks(&b);
        assert_eq!(bl.mode, Some(r#"{"s":null,"x":null}"#));
        assert_eq!(bl.puck.map(|p| p.len()), Some(21));
        assert!(bl.egg.is_none() && bl.grav.is_none());
        // (a block cut short ends the walk)
        let bl = super::blocks(&b[..b.len() - 1]);
        assert!(bl.mode.is_none() && bl.puck.is_some());
    }

    /// Race with its own rules (tsoff-7b): the daily lap's one lap, the League's race, trial and run, and every level
    #[test]
    fn race_own_rules() {
        let def = serde_json::json!({ "id": "rc", "mode": "race", "tiles": ["#######", "#.....#", "#.....#", "#######"], "race": { "lines": [[3.5, 1, 3.5, 3]] } });
        let s = |r: serde_json::Value| serde_json::json!({ "rules": r });
        assert!(super::c_plays(&def, &s(serde_json::json!({})), &["elite"]));
        assert!(super::c_plays(&def, &s(serde_json::json!({ "raceLaps": 1 })), &["elite"]));
        assert!(super::c_plays(&def, &s(serde_json::json!({ "raceStyle": 2, "raceTeams": 1 })), &["regular"]));
        assert!(super::c_plays(&def, &s(serde_json::json!({ "raceLaps": 1, "raceStyle": 0, "raceTeams": 1, "collide": 0 })), &["rookie", "trainee"]));
        // (a rule no mode's map takes (tsoff-7 MODE_RULES: Heavyweights' teams) stays refused, beside them too)
        assert!(!super::c_plays(&def, &s(serde_json::json!({ "raceLaps": 1, "hwTeams": 3 })), &["elite"]));
        let mut inf = def.clone();
        inf["mode"] = serde_json::json!("infect");
        // (on a map with its own game, only race rules from the host: refused as before, rules_now)
        let mut g = def.clone();
        g["game"] = serde_json::json!({ "rules": { "jump": 1 } });
        assert!(super::super::s2_rules::race_gate_settings(&g, &s(serde_json::json!({ "raceLaps": 1 }))).is_none());
        // (Light trails' 3 and 4 teams: played; on a Race or an Infection map, teams stays refused)
        let mut tr = def.clone();
        tr["mode"] = serde_json::json!("trails");
        tr.as_object_mut().unwrap().remove("race");
        assert!(super::c_plays(&tr, &s(serde_json::json!({ "teams": 4 })), &["regular"]));
        assert!(super::c_plays(&tr, &s(serde_json::json!({ "teams": 3 })), &["rookie"]));
        assert!(!super::c_plays(&tr, &s(serde_json::json!({ "teams": 4, "hwTeams": 3 })), &["regular"]));
        assert!(!super::c_plays(&inf, &s(serde_json::json!({ "hwTeams": 3 })), &["elite"]));
    }

    /// (brain-port-b) Race on a map of layers with free objects, map balls, item pads, props or hazards on its floors:
    /// the five test maps at every level; crates on a top-down one, the map's own Jump, and the same objects in another
    /// mode stay refused
    #[test]
    fn race_layers_maps() {
        let read = |m: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{m}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let none = serde_json::json!({ "rules": {} });
        for m in ["lrace-pieces", "lrace-free", "lrace-haz", "lgrav-race-pieces", "lgrav-race-free"] {
            let def = read(m);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} {l}");
            }
            assert!(super::super::world::plays_any(&def, &serde_json::json!({ "rules": { "raceLaps": 2, "raceStyle": 1, "puRespawn": 20 } }), &["elite"]), "{m} race rules");
            let mut j = def.clone();
            j["jump"] = serde_json::json!(true);
            assert!(super::super::world::plays_any(&j, &none, &["elite"]), "{m} own Jump");
            let mut inf = def.clone();
            inf["mode"] = serde_json::json!("infect");
            // (as Infection too since brain-ports-e-s1: every free object of a map of layers, a layer's pieces on a side-view
            // one, read as a flag game of its own; bpe-infect-l-obj*, bpe-infect-G-*)
            assert!(super::super::world::plays_any(&inf, &none, &["elite"]), "{m} as Infection");
        }
        let mut c = read("lrace-free");
        c["contraptions"] = serde_json::json!([{ "id": "c1", "kind": "crate", "x": 5, "y": 5 }]);
        assert!(super::super::world::plays_any(&c, &none, &["elite"]), "crates on a top-down map of layers");
        c["props"] = serde_json::json!([{ "kind": "crate" }]);
        assert!(!super::super::world::plays_any(&c, &none, &["elite"]), "a props list on a top-down map of layers");
    }

    #[test]
    fn own_jump_in_modes() {
        let read = |m: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{m}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let none = serde_json::json!({ "rules": {} });
        for m in ["gap2-jump-race", "gap2-jump-trails", "gap2-jump-disc", "gap2-jump-infect", "gap2-jump-egg", "gap2-jump-rally"] {
            let def = read(m);
            assert_eq!(def["jump"], serde_json::json!(true), "{m}");
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} {l}");
            }
            let mut b = def.clone();
            b["boost"] = serde_json::json!(true);
            assert!(super::super::world::plays_any(&b, &none, &["elite"]), "{m} own Boost");
        }
        for m in ["lrace-free", "linf-tile", "ltra-tile", "lrally-tile", "ldisc-tile", "legg-tile", "grav-infect", "grav-race-objs", "grav-trails", "grav-rally", "grav-disc", "grav-egg", "lgrav-infect", "lgrav-race", "lgrav-trails", "lgrav-rally", "lgrav-disc", "lgrav-egg"] {
            let mut def = read(m);
            def["jump"] = serde_json::json!(true);
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} own Jump {l}");
            }
        }
    }

    /// a map's own Boost (and Boost that never runs out) in the six modes and Reach the goal, top-down
    /// and side view, one floor and layers: the bst-* test maps at every level (their own Boost the only refusal before),
    /// and with the host's Boost and Jump rules; the base map of each played too
    #[test]
    fn own_boost_in_modes() {
        let read = |m: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{m}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let none = serde_json::json!({ "rules": {} });
        let hop = serde_json::json!({ "rules": { "boost": 1, "jump": 2 } });
        let mut n = 0;
        for s in ["inf", "race", "tra", "rally", "disc", "egg", "goal"] {
            for k in ["", "l", "g", "lg"] {
                let m = format!("bst-{k}{s}");
                let def = read(&m);
                assert_eq!(def["boost"], serde_json::json!(true), "{m}");
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} {l}");
                }
                assert!(super::super::world::plays_any(&def, &hop, &["elite"]), "{m} with the host's Boost");
                let mut b = def.clone();
                b.as_object_mut().unwrap().remove("boost");
                b.as_object_mut().unwrap().remove("boostInf");
                assert!(super::super::world::plays_any(&b, &none, &["elite"]), "{m} without Boost");
                n += 1;
            }
        }
        assert_eq!(n, 28);
        assert_eq!(read("bst-inf")["boostInf"], serde_json::json!(true));
        // (brain-ports-d-01c: rotating orbs, the ground's and a layer's, the rot-* twins, every level)
        for s in ["inf", "race", "tra", "rally", "disc", "egg", "goal"] {
            for k in ["", "l", "g", "lg"] {
                let m = format!("rot-{k}{s}");
                let def = read(&m);
                assert!(def["puRotate"].as_object().is_some_and(|o| o.len() == 2), "{m}");
                for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                    assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} {l}");
                }
            }
        }
        // (brain-ports-d-01b: Reach the goal's own Jump, the jmp-*goal twins, every level)
        for k in ["", "l", "g", "lg"] {
            let m = format!("jmp-{k}goal");
            let def = read(&m);
            assert_eq!(def["jump"], serde_json::json!(true), "{m}");
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &none, &[l]), "{m} {l}");
            }
        }
    }

    /// (brain-ports-d-03b..03i) the r3* test maps: each plays at every level, the map without what it adds played before,
    /// and a host rule no mode's map takes still refused
    #[test]
    fn r3_shapes_play() {
        let dir = format!("{}/maps", env!("CARGO_MANIFEST_DIR"));
        let s = serde_json::json!({});
        let mut n = 0;
        let mut names: Vec<String> = std::fs::read_dir(&dir).unwrap().filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|f| f.starts_with("r3") && !f.starts_with("r3f-") && !f.starts_with("r3l-") && f.ends_with(".json")).collect();
        // (r3f-* and r3l-* are brain-ports-d-10a's mini-game maps, r3l-arrows and r3l-deatharrows refused by design)
        names.sort();
        for f in names {
            let def: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/{f}")).unwrap()).unwrap();
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&def, &s, &[l]), "{f} {l}");
            }
            if !f.starts_with("r3ct") {
                let bare = if def["mode"] == "hang" { super::hang_bare(&super::mode_bare(&def)) } else { super::mode_bare(&def) };
                assert!(bare != def, "{f} adds nothing");
                assert!(super::super::world::plays_any(&bare, &s, &["elite"]), "{f} bare");
            }
            assert!(!super::super::world::plays_any(&def, &serde_json::json!({ "rules": { "noSuchRule": 1 } }), &["elite"]), "{f} unknown rule");
            n += 1;
        }
        // (the r3* maps each patch adds: 118 on the last)
        assert!(n > 0);
    }

    /// BRAIN_POWERS_OFF_LIVE is the list the TypeScript brain played live (botBrainLive.ts line 46 at tag
    /// milestone/44-last-with-ts-engine: ['heavy', 'grapple', 'jet']); the file went with the old engine, so the list is
    /// kept here
    #[test]
    fn powers_off_list_kept() {
        assert_eq!(super::BRAIN_POWERS_OFF_LIVE, &["heavy", "grapple", "jet"], "the bots' powers-off list changed");
    }

    /// decode_power reads every field of powerBrain.ts's layout and power_in puts a row on its ball, the others at rest
    #[test]
    fn power_block_rows() {
        let mut b = vec![11u8, 1, 7];
        b.extend_from_slice(&(1u16 | 4 | 128 | 256 | 1024 | 2048 | 4096).to_le_bytes());
        b.push(2);
        b.extend_from_slice(&30u16.to_le_bytes());
        b.extend_from_slice(&150u16.to_le_bytes());
        for v in [3.5f64, 4.5, 2.0] {
            b.extend_from_slice(&v.to_le_bytes());
        }
        b.extend_from_slice(&[2, 8, 5, 0, 15, 9, 0]);
        b.extend_from_slice(&40u16.to_le_bytes());
        b.extend_from_slice(&[6, 120, 0, 2]);
        let (rows, end) = super::decode_power(&b, 0).expect("rows");
        assert_eq!(end, b.len());
        let r = &rows[0];
        assert_eq!((r.id, r.dash, r.dcd, r.hvy, r.hook, r.at.clone(), r.guard, r.ab), (7, 2, 30, 150, Some((3.5, 4.5, 2.0)), vec![(8, 5), (15, 9)], 40, Some([6, 120, 0, 2])));
        // (a short block: none)
        assert!(super::decode_power(&b[..b.len() - 1], 0).is_none());
        assert!(super::blocks_tail(&b).power.is_some());
    }

    #[test]
    fn mode_objects_play() {
        let map = |n: &str| -> serde_json::Value {
            let p = format!("{}/maps/{n}.json", env!("CARGO_MANIFEST_DIR"));
            serde_json::from_str(&std::fs::read_to_string(&p).expect("map")).expect("json")
        };
        let s = serde_json::json!({});
        let flat = ["kick2-disc", "kick2-infect", "kick2-egg", "kick2-goal", "gap8-cannons-egg", "gap8-cannons-infect", "pads-disc", "pads-egg", "pads-infect", "pads-goal", "gap-infect-objs", "gap-goal-objs", "disc-crates", "egg-crates", "rally-crates", "gap-race-objs", "gap10-race-timed-objs", "gap-disc-objs", "gap-egg-objs", "gap2-pieces-egg", "gap2-pieces-infect", "umini-paint-flags",
            /* (side view, one floor: brain-ports-b-06b) */ "gap-goal-grav-objs", "gap5-goal-grav-props", "grav-infect-objs", "grav-race-objs", "grav-trails-objs", "gap-race-grav-props", "grav-hang-objs", "grav-rally-objs", "gap2-stairs-infect-grav", "gap3-goal-grav-balls", "gap3-race-grav-balls", "gap3-trails-grav-balls", "gap3-infect-grav-balls"];
        for n in flat {
            for l in ["trainee", "rookie", "regular", "elite", "expert"] {
                assert!(super::super::world::plays_any(&map(n), &s, &[l]), "{n} {l}");
            }
        }
        assert!(super::super::s2_egg::egg_map_ok(&map("egg-crates")) && super::super::s2_egg::egg_map_ok(&map("kick2-egg")));
    }
}
