//! Harness B for W3's leaves: `W3_DUMP=<dump.jsonl> cargo test w3_dump -- --ignored --nocapture` replays a dump made by
//! server-rs/tools/brain-w3-dump.ts (the TypeScript functions' calls in recorded games, with their arguments, answers,
//! what they changed in place and what other files answered them) into the Rust ports, and compares every number bit
//! for bit. Prints, per function, the calls compared and the ones that differ, and the first differences.
#![cfg(test)]

use super::bot::{Books, ClearOf, Ctx};
use super::consts::{Phys, Timing, NPU, PHYS, POWERUPS, TIMING};
use super::map::BotData;
use super::view::ParsedMap;
use super::map::{Clearance, Grid};
use std::cell::RefCell;
use std::rc::Rc;
use super::world::{Ball, Body, FeatState, Level, Phase, Power, Room};
use serde_json::Value;
use std::collections::BTreeMap;

use super::w3_pending::{answered, jnum, oracle_fail, oracle_next as oracle_next2, ORACLE};
fn oracle_set(log: Vec<Value>) {
    ORACLE.with(|o| {
        let mut o = o.borrow_mut();
        o.on = true;
        o.log = log;
        o.pos = 0;
        o.fail = None;
    });
}
fn oracle_next(kind: &str) -> Option<Value> {
    oracle_next2(kind, None)
}
fn same_bits(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}
thread_local! {
    /// W2's clearance against the TS one at every point a call asked: (asked, differ, first)
    static CLEAR_CHECK: RefCell<(u64, u64, Option<String>)> = RefCell::new((0, 0, None));
}
/// the clearances a record names (id -> kind), from its arguments and its log's answers
fn clear_kinds(v: &Value, out: &mut Vec<(i64, String)>) {
    match v {
        Value::Object(o) => {
            if let (Some(id), Some(k)) = (o.get("C").and_then(|c| c.as_i64()), o.get("k").and_then(|k| k.as_str())) {
                out.push((id, k.to_string()));
            }
            for x in o.values() {
                clear_kinds(x, out);
            }
        }
        Value::Array(a) => {
            for x in a {
                clear_kinds(x, out);
            }
        }
        _ => {}
    }
}
/// a number argument as the dump writes it
fn jv(x: f64) -> Value {
    if x.is_finite() && !(x == 0.0 && x.is_sign_negative()) {
        serde_json::json!(x)
    } else {
        serde_json::json!({ "n": if x.is_nan() { "NaN" } else if x == f64::INFINITY { "Inf" } else if x == f64::NEG_INFINITY { "-Inf" } else { "-0" } })
    }
}

fn num(v: &Value) -> f64 {
    match v {
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        _ => jnum(v),
    }
}
// (generated from w3consts.rs's Phys and Timing: every field from its TypeScript name)
pub fn phys_from(j: &Value) -> Phys {
    let mut p = PHYS;
    if let Some(v) = j.get("ballRadius") { p.ball_radius = num(v); }
    if let Some(v) = j.get("accel") { p.accel = num(v); }
    if let Some(v) = j.get("maxSpeed") { p.max_speed = num(v); }
    if let Some(v) = j.get("damping") { p.damping = num(v); }
    if let Some(v) = j.get("angularDamping") { p.angular_damping = num(v); }
    if let Some(v) = j.get("ballFriction") { p.ball_friction = num(v); }
    if let Some(v) = j.get("wallFriction") { p.wall_friction = num(v); }
    if let Some(v) = j.get("wallRestitution") { p.wall_restitution = num(v); }
    if let Some(v) = j.get("rubberRestitution") { p.rubber_restitution = num(v); }
    if let Some(v) = j.get("ballRestitution") { p.ball_restitution = num(v); }
    if let Some(v) = j.get("cushionRestitution") { p.cushion_restitution = num(v); }
    if let Some(v) = j.get("cushionFriction") { p.cushion_friction = num(v); }
    if let Some(v) = j.get("velocityIterations") { p.velocity_iterations = num(v); }
    if let Some(v) = j.get("positionIterations") { p.position_iterations = num(v); }
    if let Some(v) = j.get("gripAccel") { p.grip_accel = num(v); }
    if let Some(v) = j.get("gripMaxSpeed") { p.grip_max_speed = num(v); }
    if let Some(v) = j.get("speedTileMax") { p.speed_tile_max = num(v); }
    if let Some(v) = j.get("superBoost") { p.super_boost = num(v); }
    if let Some(v) = j.get("speedTileAccel") { p.speed_tile_accel = num(v); }
    if let Some(v) = j.get("boostImpulse") { p.boost_impulse = num(v); }
    if let Some(v) = j.get("boostRadius") { p.boost_radius = num(v); }
    if let Some(v) = j.get("boostTo") { p.boost_to = num(v); }
    if let Some(v) = j.get("gripSpeedTileAccel") { p.grip_speed_tile_accel = num(v); }
    if let Some(v) = j.get("bombRadius") { p.bomb_radius = num(v); }
    if let Some(v) = j.get("bombImpulse") { p.bomb_impulse = num(v); }
    if let Some(v) = j.get("bombTrigger") { p.bomb_trigger = num(v); }
    if let Some(v) = j.get("goalRadius") { p.goal_radius = num(v); }
    if let Some(v) = j.get("goalImpulse") { p.goal_impulse = num(v); }
    if let Some(v) = j.get("blastRadius") { p.blast_radius = num(v); }
    if let Some(v) = j.get("blastImpulse") { p.blast_impulse = num(v); }
    if let Some(v) = j.get("popRadius") { p.pop_radius = num(v); }
    if let Some(v) = j.get("popImpulse") { p.pop_impulse = num(v); }
    if let Some(v) = j.get("popAll") { p.pop_all = num(v); }
    if let Some(v) = j.get("portalShoveRadius") { p.portal_shove_radius = num(v); }
    if let Some(v) = j.get("portalShoveImpulse") { p.portal_shove_impulse = num(v); }
    if let Some(v) = j.get("spikeOuter") { p.spike_outer = num(v); }
    if let Some(v) = j.get("spikeInner") { p.spike_inner = num(v); }
    if let Some(v) = j.get("spikePoints") { p.spike_points = num(v); }
    if let Some(v) = j.get("gateInset") { p.gate_inset = num(v); }
    if let Some(v) = j.get("flagRadius") { p.flag_radius = num(v); }
    if let Some(v) = j.get("powerupRadius") { p.powerup_radius = num(v); }
    if let Some(v) = j.get("buttonRadius") { p.button_radius = num(v); }
    if let Some(v) = j.get("portalRadius") { p.portal_radius = num(v); }
    if let Some(v) = j.get("puckRadius") { p.puck_radius = num(v); }
    if let Some(v) = j.get("puckDensity") { p.puck_density = num(v); }
    if let Some(v) = j.get("puckDamping") { p.puck_damping = num(v); }
    if let Some(v) = j.get("puckRestitution") { p.puck_restitution = num(v); }
    if let Some(v) = j.get("puckFriction") { p.puck_friction = num(v); }
    if let Some(v) = j.get("iceAccel") { p.ice_accel = num(v); }
    if let Some(v) = j.get("iceDamping") { p.ice_damping = num(v); }
    if let Some(v) = j.get("iceSpinSpeed") { p.ice_spin_speed = num(v); }
    if let Some(v) = j.get("iceSpinGrip") { p.ice_spin_grip = num(v); }
    if let Some(v) = j.get("iceSpinTurn") { p.ice_spin_turn = num(v); }
    if let Some(v) = j.get("mudMax") { p.mud_max = num(v); }
    if let Some(v) = j.get("mudDamping") { p.mud_damping = num(v); }
    if let Some(v) = j.get("waterMax") { p.water_max = num(v); }
    if let Some(v) = j.get("waterAccel") { p.water_accel = num(v); }
    if let Some(v) = j.get("waterDamping") { p.water_damping = num(v); }
    if let Some(v) = j.get("waterSurge") { p.water_surge = num(v); }
    if let Some(v) = j.get("waterBuoy") { p.water_buoy = num(v); }
    if let Some(v) = j.get("waterSwimDamping") { p.water_swim_damping = num(v); }
    if let Some(v) = j.get("waterSwimAccel") { p.water_swim_accel = num(v); }
    if let Some(v) = j.get("waterSwimMax") { p.water_swim_max = num(v); }
    if let Some(v) = j.get("waterJumpOut") { p.water_jump_out = num(v); }
    if let Some(v) = j.get("waterPlunge") { p.water_plunge = num(v); }
    if let Some(v) = j.get("sandMax") { p.sand_max = num(v); }
    if let Some(v) = j.get("sandAccel") { p.sand_accel = num(v); }
    if let Some(v) = j.get("sandDamping") { p.sand_damping = num(v); }
    if let Some(v) = j.get("sandSurge") { p.sand_surge = num(v); }
    if let Some(v) = j.get("sandSink") { p.sand_sink = num(v); }
    if let Some(v) = j.get("sandHold") { p.sand_hold = num(v); }
    if let Some(v) = j.get("sandSinkDamp") { p.sand_sink_damp = num(v); }
    if let Some(v) = j.get("sandPlunge") { p.sand_plunge = num(v); }
    if let Some(v) = j.get("sandJump") { p.sand_jump = num(v); }
    if let Some(v) = j.get("pitSwimAccel") { p.pit_swim_accel = num(v); }
    if let Some(v) = j.get("pitSwimMax") { p.pit_swim_max = num(v); }
    if let Some(v) = j.get("pitDiveAccel") { p.pit_dive_accel = num(v); }
    if let Some(v) = j.get("pitDiveMax") { p.pit_dive_max = num(v); }
    if let Some(v) = j.get("rampMaxLift") { p.ramp_max_lift = num(v); }
    if let Some(v) = j.get("airGravity") { p.air_gravity = num(v); }
    if let Some(v) = j.get("airDamping") { p.air_damping = num(v); }
    if let Some(v) = j.get("bumperRadius") { p.bumper_radius = num(v); }
    if let Some(v) = j.get("bumperKick") { p.bumper_kick = num(v); }
    if let Some(v) = j.get("bumperCooldown") { p.bumper_cooldown = num(v); }
    if let Some(v) = j.get("conveyorAccel") { p.conveyor_accel = num(v); }
    if let Some(v) = j.get("holeRadius") { p.hole_radius = num(v); }
    if let Some(v) = j.get("holePull") { p.hole_pull = num(v); }
    if let Some(v) = j.get("holeNear") { p.hole_near = num(v); }
    if let Some(v) = j.get("holeLaw") { p.hole_law = num(v); }
    if let Some(v) = j.get("holePop") { p.hole_pop = num(v); }
    if let Some(v) = j.get("gripGravity") { p.grip_gravity = num(v); }
    if let Some(v) = j.get("gripSlideMax") { p.grip_slide_max = num(v); }
    if let Some(v) = j.get("gripStick") { p.grip_stick = num(v); }
    if let Some(v) = j.get("wallJumpSpeed") { p.wall_jump_speed = num(v); }
    if let Some(v) = j.get("wallJumpSide") { p.wall_jump_side = num(v); }
    if let Some(v) = j.get("gripLetGo") { p.grip_let_go = num(v); }
    if let Some(v) = j.get("stickyRestitution") { p.sticky_restitution = num(v); }
    if let Some(v) = j.get("stickyZone") { p.sticky_zone = num(v); }
    if let Some(v) = j.get("stickyPull") { p.sticky_pull = num(v); }
    if let Some(v) = j.get("slickPull") { p.slick_pull = num(v); }
    if let Some(v) = j.get("stickyDrag") { p.sticky_drag = num(v); }
    if let Some(v) = j.get("slickDrag") { p.slick_drag = num(v); }
    if let Some(v) = j.get("stickySnap") { p.sticky_snap = num(v); }
    if let Some(v) = j.get("checkpointRadius") { p.checkpoint_radius = num(v); }
    if let Some(v) = j.get("spawnSpread") { p.spawn_spread = num(v); }
    if let Some(v) = j.get("gravityAccel") { p.gravity_accel = num(v); }
    if let Some(v) = j.get("gravityMaxSpeed") { p.gravity_max_speed = num(v); }
    if let Some(v) = j.get("gravityDamping") { p.gravity_damping = num(v); }
    if let Some(v) = j.get("jumpSpeed") { p.jump_speed = num(v); }
    if let Some(v) = j.get("airJumpMaxRise") { p.air_jump_max_rise = num(v); }
    if let Some(v) = j.get("airJumpSpeed") { p.air_jump_speed = num(v); }
    if let Some(v) = j.get("jumpCutSpeed") { p.jump_cut_speed = num(v); }
    p
}
pub fn timing_from(j: &Value) -> Timing {
    let mut p = TIMING;
    if let Some(v) = j.get("respawnTicks") { p.respawn_ticks = num(v); }
    if let Some(v) = j.get("grabShield") { p.grab_shield = num(v); }
    if let Some(v) = j.get("gatePass") { p.gate_pass = num(v); }
    if let Some(v) = j.get("spawnWarn") { p.spawn_warn = num(v); }
    if let Some(v) = j.get("boostCooldown") { p.boost_cooldown = num(v); }
    if let Some(v) = j.get("bombCooldown") { p.bomb_cooldown = num(v); }
    if let Some(v) = j.get("powerupRespawn") { p.powerup_respawn = num(v); }
    if let Some(v) = j.get("powerupFirstSpawn") { p.powerup_first_spawn = num(v); }
    if let Some(v) = j.get("powerupDuration") { p.powerup_duration = num(v); }
    if let Some(v) = j.get("doorOpen") { p.door_open = num(v); }
    if let Some(v) = j.get("doorShut") { p.door_shut = num(v); }
    if let Some(v) = j.get("doorWarn") { p.door_warn = num(v); }
    if let Some(v) = j.get("portalCooldown") { p.portal_cooldown = num(v); }
    if let Some(v) = j.get("jumpCooldown") { p.jump_cooldown = num(v); }
    if let Some(v) = j.get("startCountdown") { p.start_countdown = num(v); }
    if let Some(v) = j.get("firstCountdown") { p.first_countdown = num(v); }
    if let Some(v) = j.get("endScreen") { p.end_screen = num(v); }
    p
}

/// the map from its MapDef with W1's parse, and whether its features are the TypeScript's (type, place, team, in order)
fn map_of(v: &Value) -> (ParsedMap, Option<String>) {
    let m = ParsedMap::parse(&v["def"]);
    let tf = v["features"].as_array().cloned().unwrap_or_default();
    let mut bad = None;
    if tf.len() != m.features.len() {
        bad = Some(format!("{} features, TS {}", m.features.len(), tf.len()));
    } else {
        for (f, t) in m.features.iter().zip(&tf) {
            let same = f.cx.to_bits() == num(&t["cx"]).to_bits() && f.cy.to_bits() == num(&t["cy"]).to_bits() && f.team as f64 == t["team"].as_f64().unwrap_or(0.0) && f.hole == t["hole"].as_bool().unwrap_or(false) && f.pair.map(|p| p as f64) == t.get("pair").and_then(|p| p.as_f64());
            if !same {
                bad = Some(format!("feature {} differs: {t}", f.i));
                break;
            }
        }
    }
    let grid: Vec<String> = m.grid.iter().map(|r| r.iter().collect()).collect();
    let tg: Vec<String> = v["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().to_string()).collect();
    if bad.is_none() && grid != tg {
        bad = Some("grid differs".into());
    }
    (m, bad)
}
/// the room as the snapshot has it (W1's world::Room), and each ball's skill tactics and boost meter (what the Bot and
/// the room answer)
fn room_of(v: &Value, map: &ParsedMap, last: &mut (Value, Value, Value)) -> (Room, Vec<(f64, f64)>) {
    if v.get("phys").is_some() {
        *last = (v["phys"].clone(), v["timing"].clone(), v["rules"].clone());
    }
    let mut extra = Vec::new();
    let players = v["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let mut pu = [0i64; NPU];
            if let Some(o) = p["pu"].as_object() {
                for (k, x) in o {
                    if let Some(i) = POWERUPS.iter().position(|n| n == k) {
                        pu[i] = num(x) as i64;
                    }
                }
            }
            let b = &p["body"];
            let body = if b.is_null() {
                None
            } else {
                let pw = Power { stun: num(&b["pw"]["stun"]), frozen: num(&b["pw"]["frozen"]), act: b["pw"]["act"].as_u64().unwrap_or(0) as u32, dash_cd: num(&b["pw"]["dashCd"]), accel: num(&b["pw"]["accel"]), ..Power::default() };
                Some(Body { x: num(&b["x"]), y: num(&b["y"]), vx: num(&b["vx"]), vy: num(&b["vy"]), radius: num(&b["r"]), floor: b["fl"].as_u64().unwrap_or(0) as u8, pw })
            };
            extra.push((p["tactics"].as_f64().unwrap_or(0.0), if b.is_null() { 0.0 } else { num(&b["boostM"]) }));
            Ball {
                id: p["id"].as_u64().unwrap() as u8,
                team: p["team"].as_u64().unwrap() as u8,
                name: String::new(),
                level: if p["tactics"].is_null() { None } else { Some(Level::Expert) },
                alive: p["alive"].as_bool().unwrap(),
                spare: p["spare"].as_bool().unwrap_or(false),
                air_z: num(&p["airZ"]),
                carrying: p["carrying"].as_i64().unwrap_or(-1) as i32,
                keys: p["keys"].as_u64().unwrap_or(0) as u32,
                portal_lock: p["portalLock"].as_i64().unwrap_or(0) as i32,
                shield_until: p["shieldUntil"].as_f64().unwrap_or(0.0) as i64,
                portal_ready: p["portalReady"].as_f64().unwrap_or(0.0) as i64,
                sling_ready: None,
                respawn_at: 0,
                pu,
                pu_at: vec![],
                guard_ready: None,
                body,
            }
        })
        .collect();
    let rules = if last.2.is_object() { last.2.clone() } else { Value::Null };
    let room = Room {
        tick: v["tick"].as_i64().unwrap(),
        phase: match v["phase"].as_str() {
            Some("warmup") => Phase::Warmup,
            Some("countdown") => Phase::Countdown,
            Some("overtime") => Phase::Overtime,
            Some("ended") => Phase::Ended,
            _ => Phase::Playing,
        },
        phase_ends: v["phaseEnds"].as_i64().unwrap_or(0),
        score: [v["score"][0].as_i64().unwrap_or(0) as i32, v["score"][1].as_i64().unwrap_or(0) as i32],
        flag_lock: v["flagLock"].as_i64().unwrap_or(0),
        feat: v["feat"].as_array().unwrap().iter().map(|s| FeatState { s: s[0].as_i64().unwrap_or(0) as i32, u: num(&s[1]) as i64 }).collect(),
        carrier: v["carrier"].as_array().unwrap().iter().map(|c| (c[0].as_u64().unwrap() as usize, c[1].as_u64().unwrap() as u8)).collect(),
        players,
        map: map.clone(),
        phys: phys_from(&last.0),
        timing: if last.1.is_object() { timing_from(&last.1) } else { TIMING },
        settings: Value::Null,
        rules,
        // (sling and guard: not read by W3's code; the buttons by gate as world.rs Room::new makes them)
        sling_on: false,
        guard_on: false,
        blocks: vec![],
        mode_no_spawn: false,
        mode_spots: vec![],
        mode_start: None,
        egg_sw: false,
        egg: None,
        b2: Default::default(),
        fields: Default::default(),
        gate_buttons: {
            let mut gb: Vec<(usize, Vec<usize>)> = vec![];
            for f in map.features.iter().filter(|f| f.kind == super::view::FeatType::Button) {
                for &t in f.targets.iter().flatten() {
                    match gb.iter_mut().find(|g| g.0 == t) {
                        Some(g) => g.1.push(f.i),
                        None => gb.push((t, vec![f.i])),
                    }
                }
            }
            gb
        },
    };
    (room, extra)
}

/// the comparison of one call: the first difference found, if any
#[derive(Default)]
struct Cmp {
    diff: Option<String>,
}
impl Cmp {
    fn f(&mut self, what: &str, rs: f64, ts: &Value) {
        let t = num(ts);
        if self.diff.is_none() && !(rs.to_bits() == t.to_bits() || (rs.is_nan() && t.is_nan())) {
            self.diff = Some(format!("{what}: rust {rs:?} ts {t:?}"));
        }
    }
    fn b(&mut self, what: &str, rs: bool, ts: &Value) {
        if self.diff.is_none() && Some(rs) != ts.as_bool() {
            self.diff = Some(format!("{what}: rust {rs} ts {ts}"));
        }
    }
    fn fs(&mut self, what: &str, rs: &[f64], ts: &Value) {
        let a = ts.as_array().cloned().or_else(|| ts.get("v").and_then(|v| v.as_array().cloned())).unwrap_or_default();
        if self.diff.is_none() && a.len() != rs.len() {
            self.diff = Some(format!("{what}: rust {} values ts {}", rs.len(), a.len()));
            return;
        }
        for (i, x) in rs.iter().enumerate() {
            self.f(&format!("{what}[{i}]"), *x, &a[i]);
        }
    }
    fn fail(&mut self, msg: String) {
        if self.diff.is_none() {
            self.diff = Some(msg);
        }
    }
}

fn ta_f32(v: &Value) -> Vec<f32> {
    v["v"].as_array().map(|a| a.iter().map(|x| num(x) as f32).collect()).unwrap_or_default()
}
fn arr_f64(v: &Value) -> Vec<f64> {
    v.as_array().map(|a| a.iter().map(num).collect()).unwrap_or_default()
}
fn arr_i32(v: &Value) -> Vec<i32> {
    v.as_array().map(|a| a.iter().map(|x| num(x) as i32).collect()).unwrap_or_default()
}
fn undef(v: Option<&Value>) -> bool {
    match v {
        None => true,
        Some(v) => v.get("u").is_some(),
    }
}
fn opt_num(a: &[Value], i: usize, d: f64) -> f64 {
    if undef(a.get(i)) {
        d
    } else {
        num(&a[i])
    }
}
/// the map's clearance the TS argument was (BotData's plain one or the one with spikes)
fn clear(data: &mut BotData, m: &ParsedMap, v: &Value) -> Option<Rc<Clearance>> {
    v.get("C")?;
    if v["k"] == "spike" {
        data.spike_clearance(m)
    } else {
        data.clearance(m)
    }
}
fn mover_of_json(v: &Value, room: Option<&Room>) -> super::drive::Mover {
    let phys = if v["phys"].get("PH").is_some() { room.map(|r| r.phys).unwrap_or(PHYS) } else { phys_from(&v["phys"]) };
    super::drive::Mover { acc: num(&v["acc"]), max: num(&v["max"]), damp: num(&v["damp"]), bounce: num(&v["bounce"]), rubber: num(&v["rubber"]), cushion: num(&v["cushion"]), phys }
}
fn phys_arg(v: &Value, room: Option<&Room>) -> Phys {
    if v.get("PH").is_some() {
        room.map(|r| r.phys).unwrap_or(PHYS)
    } else {
        phys_from(v)
    }
}
fn line_of(data: &mut BotData, m: &ParsedMap, v: &Value) -> Option<(super::bot::Line, Rc<Clearance>)> {
    if v.is_null() || v.get("u").is_some() {
        return None;
    }
    let cof = if v["c"]["k"] == "spike" { ClearOf::Spikes(0) } else { ClearOf::Plain(0) };
    Some((super::bot::Line { x: arr_f64(&v["x"]), y: arr_f64(&v["y"]), v: arr_f64(&v["v"]), s: arr_f64(&v["s"]), c: cof }, clear(data, m, &v["c"])?))
}
fn grid_of(data: &mut BotData, m: &ParsedMap) -> Rc<Grid> {
    data.grid(m)
}
fn pidx(v: &Value) -> usize {
    v["P"].as_u64().expect("a player") as usize
}
/// a callback answered from the log (its id checked, its arguments checked)
fn cb_bool(id: i64, args: &[f64]) -> bool {
    match oracle_next("fn") {
        Some(e) => {
            if e[1].as_i64() != Some(id) {
                oracle_fail(format!("callback {id} called where TS called {}", e[1]));
            }
            let ta = e[2].as_array().cloned().unwrap_or_default();
            for (i, a) in args.iter().enumerate() {
                let t = ta.get(i).map(num).unwrap_or(f64::NAN);
                if !(a.to_bits() == t.to_bits() || (a.is_nan() && t.is_nan())) {
                    oracle_fail(format!("callback {id} argument {i}: {a:?} where TS gave {t:?}"));
                }
            }
            e[3].as_bool().unwrap_or(false)
        }
        None => false,
    }
}
fn fn_id(v: &Value) -> Option<i64> {
    v.get("fn").and_then(|f| f.as_i64())
}
fn line_cmp(c: &mut Cmp, l: &super::bot::Line, r: &Value) {
    c.fs("x", &l.x, &r["x"]);
    c.fs("y", &l.y, &r["y"]);
    c.fs("v", &l.v, &r["v"]);
    c.fs("s", &l.s, &r["s"]);
}
fn roll_cmp(c: &mut Cmp, o: &super::drive::Roll, r: &Value) {
    c.f("pop", o.pop, &r["pop"]);
    c.f("prog", o.prog, &r["prog"]);
    c.f("off", o.off, &r["off"]);
    c.f("room", o.room, &r["room"]);
    c.f("impact", o.impact, &r["impact"]);
    c.b("held", o.held, &r["held"]);
    c.f("carry", o.carry, &r["carry"]);
    c.f("x", o.x, &r["x"]);
    c.f("y", o.y, &r["y"]);
    c.f("vx", o.vx, &r["vx"]);
    c.f("vy", o.vy, &r["vy"]);
}

struct OraclePlanner;
impl super::read::Planner for OraclePlanner {
    fn plan_as(&mut self, _cx: &mut Ctx, _e: usize) -> Option<Vec<i32>> {
        let e = oracle_next("planAs")?;
        if e[2].is_null() {
            None
        } else {
            Some(arr_i32(&e[2]))
        }
    }
}

/// one call: runs the Rust port on the record's arguments and compares (None: a function the harness doesn't know)
fn run(rec: &Value, room: Option<&Room>, extra: &[(f64, f64)], data: &mut BotData, books: &mut Books) -> Option<Cmp> {
    use super::*;
    let f = rec["f"].as_str().unwrap();
    let a: Vec<Value> = rec["a"].as_array().cloned().unwrap_or_default();
    let r = &rec["r"];
    let post = rec["p"].as_array().cloned().unwrap_or_default();
    let mut c = Cmp::default();
    let mut rng = super::rng::Rng::new(1);
    oracle_set(rec["l"].as_array().cloned().unwrap_or_default());
    let n = |i: usize| num(&a[i]);
    let m: &ParsedMap = &room?.map;
    if rec.get("bot").is_some() {
        run_bot(rec, room?, data, books, &mut c)?;
        return Some(finish(rec, m, data, c));
    }
    macro_rules! cx {
        () => {
            Ctx { room: room.expect("a room"), data, books, rng: &mut rng, bots: &[], bots_after: &[] }
        };
    }
    match f {
        "axisReach" => c.f("r", race::axis_reach(n(0), n(1), n(2), n(3)), r),
        "firstTouch" => {
            let fo = &a[3];
            let foe = race::Foe { x: num(&fo["x"]), y: num(&fo["y"]), vx: num(&fo["vx"]), vy: num(&fo["vy"]), a: num(&fo["a"]), m: num(&fo["m"]) };
            c.f("r", race::first_touch(&ta_f32(&a[0]), &ta_f32(&a[1]), n(2), &foe, n(4), opt_num(&a, 5, 0.0), opt_num(&a, 6, 0.0), opt_num(&a, 7, 0.0)), r)
        }
        "raceTo" => {
            let (mut xs, mut ys) = (ta_f32(&a[10]), ta_f32(&a[11]));
            let avoid = if undef(a.get(12)) { vec![] } else { arr_f64(&a[12]) };
            let cl = clear(data, m, &a[0]);
            let v = race::race_to(cl.as_deref(), &mover_of_json(&a[1], room), n(2), n(3), n(4), n(5), n(6), n(7), n(8), n(9), &mut xs, &mut ys, &avoid);
            c.f("r", v, r);
            let xs: Vec<f64> = xs.iter().map(|&x| x as f64).collect();
            let ys: Vec<f64> = ys.iter().map(|&x| x as f64).collect();
            c.fs("xs", &xs, &post[10]);
            c.fs("ys", &ys, &post[11]);
        }
        "raceKeys" => c.f("r", race::race_keys(&mover_of_json(&a[0], room), n(1), n(2), n(3), n(4), n(5), n(6)) as f64, r),
        "driveKeys" => c.f("r", time::drive_keys(&phys_arg(&a[0], room), n(1), n(2), n(3), n(4), n(5), n(6), n(7), n(8), a[9].as_bool().unwrap(), a.get(10).and_then(|v| v.as_bool()).unwrap_or(false)) as f64, r),
        "stepVel" => {
            let v = time::step_vel(&phys_arg(&a[0], room), n(1) as i64, n(2), n(3));
            c.fs("r", &[v.0, v.1], r);
        }
        "travelTime" => {
            let pts: Vec<time::Pt> = a[5].as_array().unwrap().iter().map(|p| time::Pt { x: num(&p["x"]), y: num(&p["y"]) }).collect();
            let mut at = if undef(a.get(7)) { None } else { Some(ta_f32(&a[7])) };
            let v = time::travel_time(&phys_arg(&a[0], room), n(1), n(2), n(3), n(4), &pts, a.get(6).and_then(|v| v.as_bool()).unwrap_or(false), at.as_deref_mut());
            c.f("r", v, r);
            if let Some(at) = at {
                c.fs("at", &at.iter().map(|&x| x as f64).collect::<Vec<_>>(), &post[7]);
            }
        }
        "routePoints" => {
            let v = time::route_points(n(0) as i32, &arr_i32(&a[1]), if undef(a.get(2)) { 3 } else { n(2) as usize });
            let flat: Vec<f64> = v.iter().flat_map(|p| [p.x, p.y]).collect();
            let tf: Vec<Value> = r.as_array().unwrap().iter().flat_map(|p| [p["x"].clone(), p["y"].clone()]).collect();
            c.fs("r", &flat, &Value::Array(tf));
        }
        "axisTime" => c.f("r", escape::axis_time(n(0), n(1), n(2), n(3)), r),
        "touchTime" => c.f("r", escape::touch_time(n(0), n(1), n(2), n(3), n(4), n(5), n(6), n(7)), r),
        "homeWay" => {
            let rm = room.expect("a room");
            let theirs = rm.map.features[a[1]["F"].as_u64().unwrap() as usize].clone();
            let mine = a[2].get("F").map(|i| rm.map.features[i.as_u64().unwrap() as usize].clone());
            let v = escape::home_way(&mut cx!(), &theirs, mine.as_ref());
            c.f("x", v.0, &r["x"]);
            c.f("y", v.1, &r["y"]);
        }
        "escapeFrom" => {
            let o = &a[2];
            let (sid, hid) = (fn_id(&o["solid"]).unwrap_or(-1), fn_id(&o["hazard"]).unwrap_or(-1));
            let solid = move |x: f64, y: f64| cb_bool(sid, &[x, y]);
            let hazard = move |x: f64, y: f64, dx: f64, dy: f64| cb_bool(hid, &[x, y, dx, dy]);
            let ei = escape::EscapeIn {
                x: num(&o["x"]),
                y: num(&o["y"]),
                vx: num(&o["vx"]),
                vy: num(&o["vy"]),
                t_a: num(&o["tA"]),
                t: num(&o["T"]),
                dirs: num(&o["dirs"]),
                hx: num(&o["hx"]),
                hy: num(&o["hy"]),
                react: num(&o["react"]),
                enough: if undef(o.get("enough")) { None } else { Some(num(&o["enough"])) },
                solid: &solid,
                hazard: &hazard,
            };
            let v = escape::escape_from(&mut cx!(), pidx(&a[1]), &ei);
            c.f("margin", v.margin, &r["margin"]);
            c.f("ux", v.ux, &r["ux"]);
            c.f("uy", v.uy, &r["uy"]);
            let tw = r["who"].get("P").and_then(|p| p.as_u64()).map(|p| p as usize);
            if v.who != tw {
                c.fail(format!("who: rust {:?} ts {:?}", v.who, tw));
            }
        }
        "fits" => c.b("r", drive::fits(&*clear(data, m, &a[0])?, n(1), n(2), n(3), n(4), n(5)), r),
        "pull" => {
            let ok_id = fn_id(a.get(6).unwrap_or(&Value::Null));
            let first_id = fn_id(a.get(8).unwrap_or(&Value::Null));
            let ok = move |ax: f64, ay: f64, bx: f64, by: f64| cb_bool(ok_id.unwrap(), &[ax, ay, bx, by]);
            let first = move |bx: f64, by: f64| cb_bool(first_id.unwrap(), &[bx, by]);
            let v = drive::pull(&*clear(data, m, &a[0])?, n(1), n(2), &arr_f64(&a[3]), &arr_f64(&a[4]), n(5), ok_id.map(|_| &ok as drive::SegOk), opt_num(&a, 7, 10.0), first_id.map(|_| &first as drive::PtOk));
            c.fs("r", &v.iter().map(|&x| x as f64).collect::<Vec<_>>(), r);
        }
        "makeLine" => {
            let sim_id = fn_id(a.get(7).unwrap_or(&Value::Null));
            let sim = move |x: f64, y: f64| cb_bool(sim_id.unwrap(), &[x, y]);
            let v = drive::make_line(&*clear(data, m, &a[0])?, ClearOf::Plain(0), &mover_of_json(&a[1], room), n(2), n(3), &arr_f64(&a[4]), &arr_f64(&a[5]), n(6), sim_id.map(|_| &sim as drive::PtOk), opt_num(&a, 8, 0.0), opt_num(&a, 9, 0.0));
            line_cmp(&mut c, &v, r);
        }
        "lineWant" => {
            let (l, lc) = line_of(data, m, &a[0])?;
            let v = drive::line_want(&l, &lc, &mover_of_json(&a[1], room), n(2), n(3), n(4), n(5), n(6));
            c.f("x", v.0, &r["x"]);
            c.f("y", v.1, &r["y"]);
            if !v.2.is_nan() {
                c.f("seg", v.2, &r["seg"]);
            }
        }
        "keysToward" => c.f("r", drive::keys_toward(n(0), n(1), n(2), n(3), n(4), opt_num(&a, 5, f64::INFINITY)) as f64, r),
        "rollout" | "safeKeys" => {
            let l = line_of(data, m, &a[9]);
            let want = (num(&a[11]["x"]), num(&a[11]["y"]));
            let args = (clear(data, m, &a[0])?, mover_of_json(&a[1], room));
            if f == "rollout" {
                let v = drive::rollout(&args.0, &args.1, n(2), n(3), n(4), n(5), n(6) as i64, n(7), n(8), l.as_ref().map(|l| (&l.0, &*l.1)), n(10), want, &arr_f64(&a[12]), n(13));
                roll_cmp(&mut c, &v, r);
            } else {
                let wall = a.get(14).and_then(|v| v.as_bool()).unwrap_or(false);
                let v = drive::safe_keys(&args.0, &args.1, n(2), n(3), n(4), n(5), n(6) as i64, n(7), n(8), l.as_ref().map(|l| (&l.0, &*l.1)), n(10), want, &arr_f64(&a[12]), n(13), wall);
                c.f("r", v as f64, r);
            }
        }
        "moverOf" => {
            let v = drive::mover_of(room?, pidx(&a[1]), 0);
            for (k, x) in [("acc", v.acc), ("max", v.max), ("damp", v.damp), ("bounce", v.bounce), ("rubber", v.rubber), ("cushion", v.cushion)] {
                c.f(k, x, &r[k]);
            }
        }
        "routeLine" => {
            let st0 = &a[0];
            let mut st = super::bot::DriveState { corners: arr_f64(&st0["corners"]), ..Default::default() };
            let g = grid_of(data, m);
            let goal = if a[8].is_null() || a[8].get("u").is_some() { None } else { Some((num(&a[8]["x"]), num(&a[8]["y"]))) };
            let ok_id = fn_id(&a[11]).unwrap_or(-1);
            let ok = move |ax: f64, ay: f64, bx: f64, by: f64| cb_bool(ok_id, &[ax, ay, bx, by]);
            let gap_id = fn_id(a.get(15).unwrap_or(&Value::Null));
            let gap = move |x: f64, y: f64| cb_bool(gap_id.unwrap(), &[x, y]);
            let v = drive::route_line(&mut st, &g, &arr_i32(&a[2]), n(3) as i64, &*clear(data, m, &a[4])?, if a[4]["k"] == "spike" { ClearOf::Spikes(0) } else { ClearOf::Plain(0) }, &mover_of_json(&a[5], room), n(6), n(7), goal, n(9), n(10), &ok, a.get(12).and_then(|v| v.as_bool()).unwrap_or(false), opt_num(&a, 13, 0.0), opt_num(&a, 14, 0.0), gap_id.map(|_| &gap as drive::PtOk));
            match (&v, r.is_null()) {
                (Some(l), false) => line_cmp(&mut c, l, r),
                (None, true) => {}
                _ => c.fail(format!("line: rust {} ts {}", v.is_some(), !r.is_null())),
            }
            if v.is_some() {
                c.fs("corners", &st.corners, &post[0]["corners"]);
            }
        }
        "driftFits" => c.b("r", drive::drift_fits(&*clear(data, m, &a[0])?, &mover_of_json(&a[1], room), n(2), n(3), n(4), n(5), n(6), n(7), opt_num(&a, 8, f64::NAN), opt_num(&a, 9, f64::NAN)), r),
        "layerChangeAhead" => c.b("r", drive::layer_change_ahead(&grid_of(data, m), &arr_i32(&a[1]), n(2) as i64, n(3) as usize), r),
        "hazardsNear" => {
            let rm = room?;
            let spikes: Vec<drive::SpikeAt> = a[6]
                .as_array()
                .unwrap()
                .iter()
                .map(|s| match s.get("F") {
                    Some(i) => {
                        let f = &rm.map.features[i.as_u64().unwrap() as usize];
                        (f.cx, f.cy, f.hole)
                    }
                    None => (num(&s["cx"]), num(&s["cy"]), s["hole"].as_bool().unwrap_or(false)),
                })
                .collect();
            let pads = a.get(7).and_then(|v| v.as_bool()).unwrap_or(false);
            let g = if undef(a.get(8)) { None } else { Some(grid_of(data, m)) };
            let path = if undef(a.get(9)) { vec![] } else { arr_i32(&a[9]) };
            let mut out = Vec::new();
            drive::hazards_near(rm, pidx(&a[1]), &rm.map, n(3) as i64, n(4), n(5), &spikes, pads, g.as_ref().map(|g| (&**g, path.as_slice())), &mut out);
            c.fs("r", &out, r);
        }
        "laneClear" => c.b("r", boost::lane_clear(room?, n(1), n(2), n(3), n(4), n(5)), r),
        "keysWay" => {
            let v = boost::keys_way(n(0) as i64);
            match v {
                Some(v) => c.fs("r", &[v.0, v.1], r),
                None => {
                    if !r.is_null() {
                        c.fail("r: rust null".into());
                    }
                }
            }
        }
        "boostKeys" => {
            let rm = room?;
            let me = pidx(&a[1]);
            c.f("r", boost::boost_keys(rm, me, n(2) as i64, extra[me].0, extra[me].1) as f64, r)
        }
        "placeSee" => {
            let mut x = cx!();
            seen::place_see(&mut x);
            if rec.get("mark").is_none() {
                let s = &x.books.w3.seen;
                c.f("tick", s.tick as f64, &r["tick"]);
                let tb = r["balls"]["map"].as_array().cloned().unwrap_or_default();
                if tb.len() != s.balls.len() {
                    c.fail(format!("balls: rust {} ts {}", s.balls.len(), tb.len()));
                } else {
                    for (i, (id, b)) in s.balls.iter().enumerate() {
                        c.f("id", *id as f64, &tb[i][0]);
                        c.f("x", b.x, &tb[i][1]["x"]);
                        c.f("y", b.y, &tb[i][1]["y"]);
                        c.f("vx", b.vx, &tb[i][1]["vx"]);
                        c.f("vy", b.vy, &tb[i][1]["vy"]);
                    }
                }
            }
        }
        "placeVel" => {
            let v = seen::place_vel(&mut cx!(), pidx(&a[1]));
            c.f("x", v.0, &r["x"]);
            c.f("y", v.1, &r["y"]);
        }
        "placeAhead" => {
            let v = seen::place_ahead(&mut cx!(), pidx(&a[1]), opt_num(&a, 2, 0.0));
            c.f("x", v.0, &r["x"]);
            c.f("y", v.1, &r["y"]);
        }
        "capMargin" => c.f("r", cap::cap_margin(&mut cx!(), pidx(&a[1]), (num(&a[2]["x"]), num(&a[2]["y"])), pidx(&a[3])), r),
        "orbWait" => {
            let t = &a[2];
            let tgt = if t.is_null() || t.get("u").is_some() { None } else { Some((num(&t["x"]), num(&t["y"]))) };
            let v = orbwait::orb_wait(room?, pidx(&a[1]), tgt);
            if tgt.is_none() {
                if !r.is_null() && r.get("u").is_none() {
                    c.fail("rust: no target".into());
                }
            } else {
                let mut o = t.clone();
                if let Some((x, y, slow, direct)) = v {
                    o["x"] = jv(x);
                    o["y"] = jv(y);
                    o["slow"] = Value::Bool(slow);
                    if let Some(d) = direct {
                        o["direct"] = Value::Bool(d);
                    }
                }
                c.f("x", num(&o["x"]), &r["x"]);
                c.f("y", num(&o["y"]), &r["y"]);
                if o.get("slow") != r.get("slow") || o.get("direct") != r.get("direct") {
                    c.fail(format!("slow/direct: rust {:?} {:?} ts {:?} {:?}", o.get("slow"), o.get("direct"), r.get("slow"), r.get("direct")));
                }
            }
        }
        "hopKeys" => {
            let me = pidx(&a[1]);
            let t = extra[me].0;
            c.f("r", hop::hop_keys(&mut cx!(), me, n(2) as i64, t) as f64, r)
        }
        "readWay" | "peekWay" => {
            let e = pidx(&a[1]);
            let v = if f == "readWay" {
                let mid = fn_id(&a[2]).unwrap_or(-1);
                let mut make = move || -> Box<dyn read::Planner> {
                    if let Some(x) = oracle_next("fn") {
                        if x[1].as_i64() != Some(mid) {
                            oracle_fail("make: another callback".into());
                        }
                    }
                    Box::new(OraclePlanner)
                };
                let mut spent = |_cx: &mut Ctx, t: i64| -> f64 {
                    match oracle_next("or") {
                        Some(x) if x[1] == "searchSpent" => {
                            if x[2][1].as_f64() != Some(t as f64) {
                                oracle_fail(format!("searchSpent({t}) where TS asked {}", x[2][1]));
                            }
                            num(&x[3])
                        }
                        _ => f64::NAN,
                    }
                };
                read::read_way(&mut cx!(), e, &mut make, &mut spent)
            } else {
                read::peek_way(&cx!(), e, if undef(a.get(2)) { 60 } else { n(2) as i64 })
            };
            match (&v, r.is_null()) {
                (Some(w), false) => {
                    c.fs("x", &w.x.iter().map(|&x| x as f64).collect::<Vec<_>>(), &r["x"]);
                    c.fs("y", &w.y.iter().map(|&x| x as f64).collect::<Vec<_>>(), &r["y"]);
                    c.fs("t", &w.t.iter().map(|&x| x as f64).collect::<Vec<_>>(), &r["t"]);
                    c.f("at", w.at as f64, &r["at"]);
                }
                (None, true) => {}
                _ => c.fail(format!("way: rust {} ts {}", v.is_some(), !r.is_null())),
            }
        }
        "portalWait" => {
            let rm = room?;
            c.f("r", read::portal_wait(rm, pidx(&a[1]), &rm.map.features[a[2]["F"].as_u64()? as usize]), r)
        }
        "recordSeen" => intercept::record_seen(&mut cx!()),
        "interceptFor" => {
            let v = intercept::intercept_for(&mut cx!(), pidx(&a[1]), a[2].as_bool().unwrap(), a[3].as_str() == Some("nf"));
            match (&v, r.is_null()) {
                (Some(ic), false) => {
                    c.f("keys", ic.keys as f64, &r["keys"]);
                    c.f("x", ic.x, &r["x"]);
                    c.f("y", ic.y, &r["y"]);
                    c.f("k", ic.k as f64, &r["k"]);
                    c.f("e", ic.e as f64, &r["e"]["P"]);
                }
                (None, true) => {}
                _ => c.fail(format!("intercept: rust {} ts {}", v.is_some(), !r.is_null())),
            }
        }
        "guardSpot" => {
            let sp = &a[1]["icSpot"];
            let mut ic = if sp.is_object() && sp.get("u").is_none() { Some((num(&sp["x"]), num(&sp["y"]), num(&sp["t"]) as i64)) } else { None };
            let v = intercept::guard_spot(&mut cx!(), &mut ic, n(2), n(3), n(4) as u8, &ta_f32(&a[5]), (num(&a[6]["x"]), num(&a[6]["y"])));
            match (&v, r.is_null()) {
                (Some(s), false) => {
                    c.f("x", s.0, &r["x"]);
                    c.f("y", s.1, &r["y"]);
                }
                (None, true) => {}
                _ => c.fail(format!("spot: rust {} ts {}", v.is_some(), !r.is_null())),
            }
            let ps = &post[1]["icSpot"];
            if let Some(s) = ic {
                c.f("icSpot.x", s.0, &ps["x"]);
                c.f("icSpot.t", s.2 as f64, &ps["t"]);
            }
        }
        _ => return None,
    }
    Some(finish(rec, m, data, c))
}

/// the checks after a call: W2's clearance at the points the TS asked, and every log answer asked for
fn finish(rec: &Value, m: &ParsedMap, data: &mut BotData, mut c: Cmp) -> Cmp {
    // (W2's clearance at every point the TS one was asked: after the call, so the samples the call made are made)
    let mut kinds = Vec::new();
    clear_kinds(&rec["a"], &mut kinds);
    clear_kinds(&rec["l"], &mut kinds);
    for e in rec["l"].as_array().into_iter().flatten() {
        if e[0] != "at" {
            continue;
        }
        let Some(k) = kinds.iter().find(|k| Some(k.0) == e[1].as_i64()).map(|k| k.1.clone()) else { continue };
        let real = if k == "spike" { data.spike_clearance(m) } else { data.clearance(m) };
        let Some(real) = real else { continue };
        let (x, y, ts) = (jnum(&e[2]), jnum(&e[3]), jnum(&e[4]));
        let rs = real.at(x, y);
        CLEAR_CHECK.with(|cc| {
            let mut cc = cc.borrow_mut();
            cc.0 += 1;
            if !same_bits(rs, ts) {
                cc.1 += 1;
                if cc.2.is_none() {
                    cc.2 = Some(format!("{k} clearance at({x:?}, {y:?}): W2 {rs:?} TS {ts:?} (map {})", m.id));
                }
            }
        });
    }
    // (every answer the TS call got from other files was asked for, in order)
    ORACLE.with(|o| {
        let o = o.borrow();
        if let Some(fl) = &o.fail {
            c.fail(format!("oracle: {fl}"));
        } else if let Some(e) = o.log[o.pos..].iter().find(|e| !answered(e)) {
            c.fail(format!("oracle: an answer never asked for: {e}"));
        }
    });
    c
}

/// a Skill from the dump (bot.ts Skill object)
fn skill_of(v: &Value) -> super::bot::Skill {
    super::bot::Skill {
        think: [jnum(&v["think"][0]) as i64, jnum(&v["think"][1]) as i64],
        thresh: jnum(&v["thresh"]),
        lead: jnum(&v["lead"]),
        dodge: jnum(&v["dodge"]),
        slip: jnum(&v["slip"]),
        noise: jnum(&v["noise"]),
        tactics: jnum(&v["tactics"]) as i32,
        react: jnum(&v["react"]),
        juke: jnum(&v["juke"]) as i32,
        juke_steps: jnum(&v["jukeSteps"]) as i32,
    }
}
fn cmp_target(c: &mut Cmp, rs: Option<&super::bot::Target>, ts: &Value) {
    let tnull = ts.is_null() || ts.get("u").is_some();
    match (rs, tnull) {
        (None, true) => {}
        (Some(t), false) => {
            c.f("x", t.x, &ts["x"]);
            c.f("y", t.y, &ts["y"]);
            let truthy = |v: &Value| v.as_bool().unwrap_or(false);
            if t.slow != truthy(&ts["slow"]) || t.direct != truthy(&ts["direct"]) || t.lined != truthy(&ts["lined"]) {
                c.fail(format!("slow/direct/lined: rust {} {} {} ts {} {} {}", t.slow, t.direct, t.lined, ts["slow"], ts["direct"], ts["lined"]));
            }
            let tl = ts.get("l").filter(|l| l.get("u").is_none()).map(jnum);
            if t.l.map(|x| x.to_bits()) != tl.map(|x| x.to_bits()) {
                c.fail(format!("l: rust {:?} ts {:?}", t.l, tl));
            }
        }
        _ => c.fail(format!("target: rust {:?} ts {}", rs.map(|t| (t.x, t.y)), ts)),
    }
}
/// the Bot's fields after the call against the TS's
fn cmp_state(c: &mut Cmp, b: &super::bot::Bot, st: &Value) {
    c.f("waited", b.waited, &st["waited"]);
    match (&b.hover, st["hover"].is_null()) {
        (None, true) => {}
        (Some(h), false) => {
            c.f("hover.x", h.x, &st["hover"]["x"]);
            c.f("hover.y", h.y, &st["hover"]["y"]);
            c.f("hoverAt", b.hover_at as f64, &st["hoverAt"]);
        }
        _ => c.fail(format!("hover: rust {:?} ts {}", b.hover, st["hover"])),
    }
    c.b("theirHeld", b.their_held, &st["theirHeld"]);
    c.f("theirScore", b.their_score as f64, &st["theirScore"]);
    c.f("retAt", b.ret_at as f64, &st["retAt"]);
    c.f("pgDone", b.pg_done as f64, &st["pgDone"]);
    c.b("kiss", b.kiss, &st["kiss"]);
    c.b("sack", b.sack, &st["sack"]);
    c.b("clear", b.clear, &st["clear"]);
    c.f("noGrab", b.no_grab.map_or(-1.0, |v| v as f64), &st["noGrab"]);
    match (b.cut_at, st["cutAt"].is_null()) {
        (None, true) => {}
        (Some(ca), false) => {
            c.f("cutAt.x", ca.0, &st["cutAt"]["x"]);
            c.f("cutAt.t", ca.2 as f64, &st["cutAt"]["t"]);
        }
        _ => c.fail(format!("cutAt: rust {:?} ts {}", b.cut_at, st["cutAt"])),
    }
    match (b.ic_spot, st["icSpot"].is_null()) {
        (None, true) => {}
        (Some(s), false) => {
            c.f("icSpot.x", s.0, &st["icSpot"]["x"]);
            c.f("icSpot.t", s.2 as f64, &st["icSpot"]["t"]);
        }
        _ => c.fail(format!("icSpot: rust {:?} ts {}", b.ic_spot, st["icSpot"])),
    }
    if let (Some(sw), false) = (&b.shade_way, st["shadeWay"].is_null()) {
        c.f("shadeWay.cell", sw.cell as f64, &st["shadeWay"]["cell"]);
        c.fs("shadeWay.route", &sw.route.iter().map(|&k| k as f64).collect::<Vec<_>>(), &st["shadeWay"]["route"]);
    }
}

/// a Bot method of bot_targets.rs: a Bot with the TS one's fields, the call, its answer and the fields after
fn run_bot(rec: &Value, room: &Room, data: &mut BotData, books: &mut Books, c: &mut Cmp) -> Option<()> {
    use super::bot::Bot;
    let f = rec["f"].as_str().unwrap();
    let a: Vec<Value> = rec["a"].as_array().cloned().unwrap_or_default();
    let r = &rec["r"];
    let mut rng = super::rng::Rng::new(1);
    let mut cx = Ctx { room, data, books, rng: &mut rng, bots: &[], bots_after: &[] };
    let mut bot = Bot::new(super::world::Level::Expert);
    super::w3_pending::bot_state_set(&mut bot, &rec["st"], &mut cx);
    let me = a.get(1).and_then(|v| v.get("P")).and_then(|p| p.as_u64()).map(|p| p as usize);
    let sk_at = |i: usize| skill_of(&a[i]);
    match f {
        "pickTarget" | "smartTarget" | "nfTarget" | "gateTap" | "hunt" => {
            let (me, sk) = (me?, sk_at(2));
            let t = match f {
                "pickTarget" => bot.pick_target(&mut cx, me, &sk),
                "smartTarget" => bot.smart_target(&mut cx, me, &sk),
                "nfTarget" => bot.nf_target(&mut cx, me, &sk),
                "gateTap" => bot.gate_tap(&mut cx, me, &sk),
                _ => bot.hunt(&mut cx, me, &sk),
            };
            cmp_target(c, t.as_ref(), r);
        }
        "predict" => {
            let p = a[2]["P"].as_u64()? as usize;
            let t = bot.predict(&mut cx, me?, p, &sk_at(3));
            cmp_target(c, Some(&t), r);
        }
        "enemyCarrierNear" => c.b("r", bot.enemy_carrier_near(&mut cx, me?, jnum(&a[2])), r),
        "orbLaneClear" => {
            let t = bot.orb_lane_clear(&mut cx, me?);
            cmp_target(c, t.as_ref(), r);
        }
        "clearCap" => c.b("r", bot.clear_cap(&mut cx, me?, &sk_at(2)), r),
        "capGo" => c.f("r", bot.cap_go(&mut cx, me?, &sk_at(2)) as f64, r),
        "capGoNF" => c.f("r", bot.cap_go_nf(&mut cx, me?, &sk_at(2)) as f64, r),
        "yieldsOrb" => {
            let fe = room.map.features[a[2]["F"].as_u64()? as usize].clone();
            c.b("r", bot.yields_orb(&mut cx, me?, &fe, jnum(&a[3])), r)
        }
        "travel" => {
            let fe = room.map.features[a[1]["F"].as_u64()? as usize].clone();
            c.f("r", Bot::travel(&mut cx, &fe, jnum(&a[2]), jnum(&a[3]), a.get(4).and_then(|v| v.as_f64()).unwrap_or(0.0) as i64), r)
        }
        "offCapSpot" => {
            let fe = room.map.features[a[2]["F"].as_u64()? as usize].clone();
            let tgt = super::w3_pending::target_of(&mut cx, &a[3])?;
            let t = super::bot_targets::off_cap_spot(&mut bot, &mut cx, me?, &fe, &tgt);
            cmp_target(c, t.as_ref(), r);
        }
        "hoverSpot" => {
            let fe = room.map.features[a[2]["F"].as_u64()? as usize].clone();
            let t = bot.hover_spot(&mut cx, me?, &fe);
            cmp_target(c, Some(&t), r);
        }
        "powerupNear" => {
            let t = bot.powerup_near(&mut cx, me?, &sk_at(2), jnum(&a[3]));
            cmp_target(c, t.as_ref(), r);
        }
        _ => return None,
    }
    cmp_state(c, &bot, &rec["sta"]);
    Some(())
}

#[test]
#[ignore]
fn w3_dump() {
    let Ok(path) = std::env::var("W3_DUMP") else {
        eprintln!("W3_DUMP=<dump.jsonl> (server-rs/tools/brain-w3-dump.ts)");
        return;
    };
    let text = std::fs::read_to_string(&path).expect("the dump");
    std::panic::set_hook(Box::new(|_| {}));
    let new_books = Books::default;
    let mut data = BotData::new(&ParsedMap::parse(&serde_json::json!({})));
    let mut books = new_books();
    // (BotData.prepare as BrainWorld's roster does it, on the map's first room)
    let mut prepared = true;
    let mut maps: BTreeMap<i64, ParsedMap> = BTreeMap::new();
    let mut room: Option<Room> = None;
    let mut extra: Vec<(f64, f64)> = Vec::new();
    // (maps W1's parse doesn't make as the TypeScript does: their calls are skipped and counted)
    let mut map_bad: BTreeMap<i64, String> = BTreeMap::new();
    let mut cur_map = -1i64;
    // (maps world::plays refuses: compared, but their differences counted apart: W2's BotData isn't prepared for them,
    // so a clearance sample can be worked out at another moment than the TS's)
    let mut unplayed: std::collections::BTreeSet<i64> = Default::default();
    let mut snap_id = -1i64;
    let mut last_ph = (Value::Null, Value::Null, Value::Null);
    let mut counts: BTreeMap<String, (u64, u64)> = BTreeMap::new();
    let mut firsts: Vec<String> = Vec::new();
    let mut unknown: BTreeMap<String, u64> = BTreeMap::new();
    let mut game = String::new();
    for line in text.lines() {
        let v: Value = serde_json::from_str(line).expect("a JSON line");
        if let Some(g) = v.get("game") {
            game = g.as_str().unwrap_or("").into();
            books = new_books();
            maps.clear();
            room = None;
            continue;
        }
        if let Some(fl) = v.get("flags").filter(|_| v.get("moves").is_some()) {
            // (the switches as the TypeScript has them)
            for (k, x) in super::flags::flag_list() {
                let e = counts.entry("BOT_FLAGS".into()).or_default();
                e.0 += 1;
                if fl[k].as_bool() != Some(x) {
                    e.1 += 1;
                    firsts.push(format!("BOT_FLAGS.{k}: rust {x} ts {}", fl[k]));
                }
            }
            let mv = &v["moves"];
            for (k, x) in super::moves::move_list() {
                let e = counts.entry("MOVES".into()).or_default();
                e.0 += 1;
                if mv[k].as_bool() != Some(x) {
                    e.1 += 1;
                    firsts.push(format!("MOVES.{k}: rust {x} ts {}", mv[k]));
                }
            }
            let n = fl.as_object().map(|o| o.len()).unwrap_or(0) + mv.as_object().map(|o| o.len()).unwrap_or(0);
            if n != super::flags::flag_list().len() + super::moves::move_list().len() {
                firsts.push(format!("switches: ts has {n}"));
                counts.entry("BOT_FLAGS".into()).or_default().1 += 1;
            }
            continue;
        }
        if v.get("room").is_some() {
            books = new_books();
            continue;
        }
        if let Some(id) = v.get("map").filter(|_| v.get("grid").is_some()) {
            let (m, bad) = map_of(&v);
            // (a map world::plays refuses, where W1's parse needn't be the TypeScript's: its calls are skipped)
            let played = super::world::plays(&v["def"], &serde_json::json!({}), &[]);
            let e = counts.entry(if played { "mapParse" } else { "mapParse (not played)" }.into()).or_default();
            e.0 += 1;
            if let Some(b) = bad {
                if played {
                    e.1 += 1;
                    firsts.push(format!("{game} map {}: {b}", v["id"]));
                }
                map_bad.insert(id.as_i64().unwrap(), b);
            }
            data = BotData::new(&m);
            prepared = false;
            if !played {
                unplayed.insert(id.as_i64().unwrap());
            }
            maps.insert(id.as_i64().unwrap(), m);
            continue;
        }
        if let Some(id) = v.get("snap") {
            cur_map = v["map"].as_i64().unwrap();
            let m = &maps[&cur_map];
            let (rm, ex) = room_of(&v, m, &mut last_ph);
            // (the room's own answers W3 reads from the copy: canSee, puRollIn, hopOn, boostKeep.on)
            let e = counts.entry("roomReads".into()).or_default();
            e.0 += 1;
            let mut bad = String::new();
            for (i, row) in v["canSee"].as_array().unwrap().iter().enumerate() {
                for (j, b) in row.as_array().unwrap().iter().enumerate() {
                    if b.as_bool() != Some(rm.can_see(i, j)) {
                        bad = format!("canSee({i}, {j})");
                    }
                }
            }
            for (k, x) in [("puRollIn", super::w3shared::pu_roll_in(&rm)), ("hopOn", super::w3shared::hop_on(&rm)), ("boostOn", super::w3shared::boost_on(&rm))] {
                if v[k].as_bool() != Some(x) {
                    bad = format!("{k}: rust {x}");
                }
            }
            if !bad.is_empty() {
                e.1 += 1;
                if firsts.len() < 12 {
                    firsts.push(format!("{game} tick {}: {bad}", rm.tick));
                }
            }
            if !prepared {
                data.prepare(&rm);
                prepared = true;
            }
            room = Some(rm);
            extra = ex;
            snap_id = id.as_i64().unwrap();
            continue;
        }
        let Some(f) = v.get("f").and_then(|f| f.as_str()) else { continue };
        if v["s"].as_i64() != Some(snap_id) {
            panic!("a call on snap {} after snap {snap_id}", v["s"]);
        }
        if map_bad.contains_key(&cur_map) {
            *unknown.entry(format!("{f} (map parse differs)")).or_default() += 1;
            continue;
        }
        let got = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| run(&v, room.as_ref(), &extra, &mut data, &mut books)));
        let got = match got {
            Ok(g) => g,
            Err(e) => {
                let msg = e.downcast_ref::<String>().cloned().or_else(|| e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
                Some(Cmp { diff: Some(format!("panicked: {msg} (args {})", &v["a"].to_string().chars().take(300).collect::<String>())) })
            }
        };
        match got {
            None => *unknown.entry(f.into()).or_default() += 1,
            Some(c) => {
                let e = counts.entry(if unplayed.contains(&cur_map) { format!("{f} (not played)") } else { f.into() }).or_default();
                e.0 += 1;
                if let Some(d) = c.diff {
                    e.1 += 1;
                    if e.1 <= 3 && firsts.len() < 60 && !unplayed.contains(&cur_map) {
                        firsts.push(format!("{game} tick {} {f}: {d}", room.as_ref().map(|r| r.tick).unwrap_or(-1)));
                    }
                }
            }
        }
    }
    let (mut all, mut bad) = (0, 0);
    for (f, (n, d)) in &counts {
        println!("{f:<30} {n:>9} calls {d:>7} differ");
        if !f.ends_with("(not played)") {
            all += n;
            bad += d;
        }
    }
    for (f, n) in &unknown {
        println!("{f:<22} {n:>9} calls (not compared)");
    }
    for d in &firsts {
        println!("  {d}");
    }
    CLEAR_CHECK.with(|cc| {
        let cc = cc.borrow();
        println!("W2 clearance at the points the TS asked: {} asked, {} differ {}", cc.0, cc.1, cc.2.clone().unwrap_or_default());
    });
    println!("W3CHECK {{\"calls\":{all},\"differ\":{bad}}}");
    assert_eq!(bad, 0, "calls that differ");
}
