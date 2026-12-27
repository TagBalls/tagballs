//! Harness B for team.rs and powers.rs: the JSON lines server-rs/tools/brain-w4/dump.ts writes (every botTeam / botPowers call the
//! TypeScript brain made on a recorded game, the room as it read it, its state before and after, its answer and what
//! it asked of other modules) are played through the Rust functions one call at a time, from the TS state before
//! each call, and the answer and the state after are compared exactly.
//! Run: server-rs/tools/brain-w4/run.sh <work dir> <list of games> (or W4_DUMPS="<file.jsonl> ..." cargo test
//! w4_harness -- --ignored --nocapture on dumps made by its dump.ts)
use super::bot::{Assignment, Books, Ctx, Job, Target};
use super::consts::{pu_index, NPU, PHYS, TIMING};
use super::map::{BotData, Field};
use super::powers::{power_keys, power_target, pu_value, PowerState};
use super::rng::Rng;
use super::team::{job_from_name, team_job, BtnHold, Chase, OMap, Plan};
use super::view::ParsedMap;
use super::w4deps::{jf, ASKS};
use super::world::{Ball, Body, FeatState, Level, Phase, Power, Room};
use serde_json::Value;
use std::collections::HashMap;
use std::io::BufRead;
use std::cell::RefCell;

fn hexf32(s: &str) -> Vec<f32> {
    let b: Vec<u8> = (0..s.len()).step_by(2).map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap()).collect();
    b.chunks(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
}
fn i(v: &Value) -> i64 {
    jnum(v) as i64
}
fn job_of(v: &Value) -> Option<Job> {
    v.as_str().and_then(job_from_name)
}
fn asg(v: &Value) -> Assignment {
    Assignment { job: job_of(&v["job"]).unwrap(), slot: i(&v["slot"]) as i32, btn: v.get("btn").filter(|b| !b.is_null()).map(|b| i(b) as usize), mark: v.get("mark").filter(|b| !b.is_null()).map(|b| i(b) as u8) }
}
fn plan(v: &Value) -> Option<Plan> {
    if v.is_null() {
        return None;
    }
    Some(Plan {
        at: i(&v["at"]),
        key: v["key"].as_str().unwrap().to_string(),
        key_seen: i(&v["keySeen"]),
        want_d: i(&v["wantD"]) as i32,
        pend_d: i(&v["pendD"]) as i32,
        pend_since: i(&v["pendSince"]),
        jobs: OMap(v["jobs"].as_array().unwrap().iter().map(|e| (i(&e[0]) as u8, asg(&e[1]))).collect()),
        btn: if v["btn"].is_null() { None } else { Some(BtnHold { i: i(&v["btn"]["i"]) as usize, holder: i(&v["btn"]["holder"]) as u8, since: i(&v["btn"]["since"]) }) },
        btn_at: i(&v["btnAt"]),
        btn_key: v["btnKey"].as_str().unwrap().to_string(),
        btn_best: (v["btnBest"]["b"].as_i64().map(|b| b as usize), jnum(&v["btnBest"]["v"])),
        chase: if v["chase"].is_null() {
            None
        } else {
            let c = &v["chase"];
            Some(Chase { cid: i(&c["cid"]) as u8, since: i(&c["since"]), n: i(&c["n"]) as i32, n_at: i(&c["nAt"]), ic: jnum(&c["ic"]), ic_at: i(&c["icAt"]), ic_was: jnum(&c["icWas"]) })
        },
        marks: OMap(v["marks"].as_array().unwrap().iter().map(|e| (i(&e[0]) as u8, (i(&e[1]["e"]) as u8, i(&e[1]["at"])))).collect()),
        anti_left: i(&v["antiLeft"]),
    })
}
fn truthy(v: &Value) -> bool {
    match v {
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Null => false,
        _ => true,
    }
}
fn target(v: &Value) -> Option<Target> {
    if v.is_null() {
        return None;
    }
    Some(Target { x: jnum(&v["x"]), y: jnum(&v["y"]), slow: truthy(&v["slow"]), direct: truthy(&v["direct"]), ..Target::default() })
}
/// a state with its target's identity left out (the TS's object identity is the caller's business)
fn norm(mut s: PowerState) -> PowerState {
    if let Some(t) = &mut s.target {
        *t = Target { x: t.x, y: t.y, slow: t.slow, direct: t.direct, ..Target::default() };
    }
    s.last.sort();
    s
}
fn tnorm(t: Option<Target>) -> Option<Target> {
    t.map(|t| Target { x: t.x, y: t.y, slow: t.slow, direct: t.direct, ..Target::default() })
}
fn pstate(v: &Value) -> PowerState {
    if v.is_null() {
        return PowerState::default();
    }
    let mut last: Vec<(u32, i64)> = v["last"].as_object().unwrap().iter().map(|(k, t)| (k.parse().unwrap(), i(t))).collect();
    last.sort();
    PowerState {
        target: target(&v["target"]),
        held: v["held"].as_bool().unwrap(),
        brake_until: i(&v["brakeUntil"]),
        last,
        look_at: i(&v["lookAt"]),
        hook_at: i(&v["hookAt"]),
        aim_next: i(&v["aimNext"]) as i32,
        aim_best: i(&v["aimBest"]) as i32,
        aim_at: i(&v["aimAt"]),
    }
}
fn level(v: &Value) -> Option<Level> {
    Some(match v.as_str()? {
        "trainee" => Level::Trainee,
        "rookie" => Level::Rookie,
        "regular" => Level::Regular,
        "elite" => Level::Elite,
        _ => Level::Expert,
    })
}

/// W1's parse of the MapDef against the TS parse, on every field team.rs and powers.rs read
fn parsed_map(v: &Value, rest: &mut Vec<String>) -> ParsedMap {
    let m = ParsedMap::parse(&v["def"]);
    let id = v["id"].as_str().unwrap_or("?");
    let mut bad = |what: String| rest.push(format!("map {id}: {what}"));
    if m.w != i(&v["w"]) as i32 || m.h != i(&v["h"]) as i32 {
        bad("size".into());
    }
    let grid: Vec<Vec<char>> = v["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
    if m.grid != grid {
        bad("grid".into());
    }
    let fs = v["features"].as_array().unwrap();
    if fs.len() != m.features.len() {
        bad(format!("{} features, TS {}", m.features.len(), fs.len()));
    }
    for (f, t) in m.features.iter().zip(fs) {
        let kind = format!("{:?}", f.kind).to_lowercase();
        let gd = f.gate_default.map(|g| format!("{g:?}").to_lowercase());
        let ok = f.i == i(&t["i"]) as usize
            && kind == t["type"].as_str().unwrap().to_lowercase()
            && f.x == i(&t["x"]) as i32
            && f.y == i(&t["y"]) as i32
            && f.cx.to_bits() == jnum(&t["cx"]).to_bits()
            && f.cy.to_bits() == jnum(&t["cy"]).to_bits()
            && f.team == i(&t["team"]) as u8
            && f.targets == t["targets"].as_array().map(|a| a.iter().map(|x| i(x) as usize).collect())
            && gd.as_deref() == t["gateDefault"].as_str()
            && (f.gate_pressed == Some(super::view::Gate::Team)) == (t["gatePressed"].as_str() == Some("team"))
            && f.hole == t["hole"].as_bool().unwrap_or(false)
            && f.layer.map(|l| l as i64) == t["layer"].as_i64();
        if !ok {
            bad(format!("feature {} {:?} vs {}", f.i, f, t));
            break;
        }
    }
    let bc: Vec<Vec<usize>> = v["byCell"].as_array().unwrap().iter().map(|c| c.as_array().map(|a| a.iter().map(|x| i(x) as usize).collect()).unwrap_or_default()).collect();
    if m.by_cell != bc {
        bad("byCell".into());
    }
    let fl: Vec<usize> = v["flags"].as_array().unwrap().iter().map(|x| i(x) as usize).collect();
    if m.flags != fl {
        bad("flags".into());
    }
    if m.gravity.to_bits() != jnum(&v["gravity"]).to_bits() {
        bad("gravity".into());
    }
    m
}
fn room_of(r: &Value, map: ParsedMap, rest: &mut Vec<String>) -> Room {
    let phase = match r["phase"].as_str().unwrap() {
        "warmup" => Phase::Warmup,
        "countdown" => Phase::Countdown,
        "overtime" => Phase::Overtime,
        "ended" => Phase::Ended,
        _ => Phase::Playing,
    };
    let players = r["players"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| {
            let mut pu = [0i64; NPU];
            for (k, v) in p["pu"].as_object().unwrap() {
                pu[pu_index(k).unwrap()] = i(v);
            }
            let body = if p["body"].is_null() {
                None
            } else {
                let b = &p["body"];
                let pw = &p["pw"];
                for k in ["can", "dash", "blink", "oil", "dashCd", "jet", "sit", "hvy", "grapple"] {
                    if jnum(&pw[k]) != 0.0 {
                        rest.push(format!("ball {} has {k} {}", p["id"], pw[k]));
                    }
                }
                if !pw["hook"].is_null() {
                    rest.push(format!("ball {} has a hook", p["id"]));
                }
                Some(Body { x: jnum(&b["x"]), y: jnum(&b["y"]), vx: jnum(&b["vx"]), vy: jnum(&b["vy"]), radius: jnum(&b["r"]), pw: Power { frozen: jnum(&pw["frozen"]), dash: jnum(&pw["dash"]), blink: jnum(&pw["blink"]), oil: jnum(&pw["oil"]), dash_cd: jnum(&pw["dashCd"]), ..Power::default() }, floor: 0 })
            };
            Ball {
                name: String::new(),
                spare: false,
                keys: 0,
                portal_lock: 0,
                shield_until: 0,
                portal_ready: 0,
                respawn_at: 0,
                id: i(&p["id"]) as u8,
                team: i(&p["team"]) as u8,
                level: level(&p["bot"]),
                alive: p["alive"].as_bool().unwrap(),
                air_z: jnum(&p["airz"]),
                carrying: i(&p["carrying"]) as i32,
                sling_ready: p["slingReady"].as_i64(),
                pu,
                pu_at: vec![],
                guard_ready: None,
                body,
            }
        })
        .collect();
    let room_chk = (r["slingOn"].as_bool().unwrap(), r["isPrivate"].as_bool().unwrap() && r["guard"].as_bool().unwrap());
    if r["sitters"].as_i64() != Some(0) || !r["mines"].as_array().unwrap().is_empty() || !r["guardOf"].as_array().unwrap().is_empty() {
        rest.push(format!("tick {}: sitters, mines or guards in the copy", r["tick"]));
    }
    let room = Room {
        tick: i(&r["tick"]),
        phase,
        phase_ends: i(&r["phaseEnds"]),
        score: [i(&r["score"][0]) as i32, i(&r["score"][1]) as i32],
        flag_lock: i(&r["flagLock"]),
        feat: r["feat"].as_array().unwrap().iter().map(|s| FeatState { s: i(s) as i32, u: 0 }).collect(),
        carrier: r["carrier"].as_array().unwrap().iter().map(|e| (i(&e[0]) as usize, i(&e[1]) as u8)).collect(),
        players,
        map,
        phys: if r["rules"]["physics"].as_f64().unwrap_or(0.0) != 0.0 { PHYS } else { super::consts::PHYS_CLASSIC },
        timing: TIMING,
        settings: Value::Null,
        rules: if r["rules"].is_null() { serde_json::json!({}) } else { r["rules"].clone() },
        sling_on: room_chk.0,
        guard_on: room_chk.1,
        blocks: vec![],
        mode_no_spawn: false,
        mode_spots: vec![],
        mode_start: None,
        egg_sw: false,
        egg: None,
        b2: Default::default(),
        fields: Default::default(),
        gate_buttons: r["gateButtons"].as_array().unwrap().iter().map(|e| (i(&e[0]) as usize, e[1].as_array().unwrap().iter().map(|x| i(x) as usize).collect())).collect(),
    };
    let ph = &r["phys"];
    if [room.phys.max_speed, room.phys.accel, room.phys.grip_accel, room.phys.gravity_max_speed]
        .iter()
        .zip([&ph["maxSpeed"], &ph["accel"], &ph["gripAccel"], &ph["gravityMaxSpeed"]])
        .any(|(a, b)| a.to_bits() != jnum(b).to_bits())
    {
        rest.push(format!("tick {}: physics differ from world.rs's", r["tick"]));
    }
    room
}

#[derive(Default)]
struct Tally {
    calls: HashMap<&'static str, u64>,
    bad: HashMap<&'static str, u64>,
    firsts: Vec<String>,
    /// calls whose answer did something: a hint given, Space pressed or let go, a job other than the fallback
    live: HashMap<&'static str, u64>,
    rest: Vec<String>,
    skipped: Vec<String>,
    ruled: u64,
}
impl Tally {
    fn fail(&mut self, k: &'static str, msg: String) {
        *self.bad.entry(k).or_default() += 1;
        if self.firsts.len() < 12 {
            self.firsts.push(msg);
        }
    }
}

/// JSON numbers from the TS log (non-finite and -0 as strings) as f64
fn jnum(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap(),
        Value::String(s) => match s.as_str() {
            "Inf" => f64::INFINITY,
            "-Inf" => f64::NEG_INFINITY,
            "-0" => -0.0,
            _ => f64::NAN,
        },
        _ => f64::NAN,
    }
}
/// two log values the same (numbers bit for bit)
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same(p, q)),
        (Value::Null, Value::Null) => true,
        (Value::Bool(x), Value::Bool(y)) => x == y,
        (Value::Null, _) | (_, Value::Null) | (Value::Bool(_), _) | (_, Value::Bool(_)) => false,
        _ => {
            let (x, y) = (jnum(a), jnum(b));
            x.to_bits() == y.to_bits() || (x.is_nan() && y.is_nan())
        }
    }
}
/* the bot code's callbacks (bot.ts `smart`, a mate's job) answered from the log, in order */
thread_local! {
    static CB: RefCell<(Vec<Value>, usize, Option<String>)> = const { RefCell::new((Vec::new(), 0, None)) };
}
fn cb(tag: &str, id: u8) -> Value {
    CB.with(|c| {
        let mut c = c.borrow_mut();
        let e = c.0.get(c.1).cloned().unwrap_or(Value::Null);
        c.1 += 1;
        if (e[0] != tag || i(&e[1]) as u8 != id) && c.2.is_none() {
            c.2 = Some(format!("callback {tag}({id}), TS {e}"));
        }
        e
    })
}
fn same_field(f: &Option<Field>, want: Option<&Vec<f32>>) -> bool {
    match (f, want) {
        (None, None) => true,
        (Some(f), Some(w)) => f.len() == w.len() && f.iter().zip(w).all(|(a, b)| a.to_bits() == b.to_bits()),
        _ => false,
    }
}

fn run_file(path: &str, t: &mut Tally) {
    let f = std::io::BufReader::new(std::fs::File::open(path).unwrap());
    let mut objs: HashMap<i64, Value> = HashMap::new();
    let mut fields: HashMap<i64, Vec<f32>> = HashMap::new();
    let mut map: Option<ParsedMap> = None;
    let mut room: Option<Room> = None;
    let mut data: Option<BotData> = None;
    let mut books = Books::default();
    let mut rng = Rng::new(super::rng::REC_SEED);
    let mut skip = false;
    let mut rules_on = false;
    for line in f.lines() {
        let line = line.unwrap();
        let v: Value = serde_json::from_str(&line).unwrap();
        if let Some(m) = v.get("map") {
            /* (a map world.rs plays() refuses stays on the network brain: not checked) */
            skip = !super::world::plays(&m["def"], &serde_json::json!({}), &[]);
            room = None;
            if skip {
                t.skipped.push(format!("{path}: {}", m["id"]));
                continue;
            }
            let pm = parsed_map(m, &mut t.rest);
            let mut d = BotData::new(&pm);
            /* (W2's grid against the TS gridFor: walls and spikes) */
            let g = d.grid(&pm);
            let inf: String = g.cost.iter().map(|c| if *c == f32::INFINITY { '1' } else { '0' }).collect();
            let sp: Vec<i64> = m["spikes"].as_array().unwrap().iter().map(i).collect();
            if inf != m["inf"].as_str().unwrap() || g.spikes.iter().map(|&s| s as i64).collect::<Vec<_>>() != sp {
                t.rest.push(format!("map {}: gridFor differs", m["id"]));
            }
            data = Some(d);
            map = Some(pm);
            books = Books::default();
            continue;
        }
        if skip {
            continue;
        }
        if let Some(id) = v.get("obj") {
            let id = i(id);
            if let Some(h) = v.get("f32") {
                fields.insert(id, hexf32(h.as_str().unwrap()));
            } else {
                objs.insert(id, v.clone());
            }
            continue;
        }
        if let Some(r) = v.get("room") {
            /* (host rules: plays() keeps the game on the network brain; its calls are counted, not checked) */
            rules_on = r["rules"].as_object().is_some_and(|o| !o.is_empty());
            if rules_on {
                continue;
            }
            let pm = room.take().map(|r| r.map).unwrap_or_else(|| map.clone().unwrap());
            room = Some(room_of(r, pm, &mut t.rest));
            /* (botSeen.ts: the first live bot to decide notes every ball once a tick, before any of these calls) */
            let mut cx = Ctx { room: room.as_ref().unwrap(), data: data.as_mut().unwrap(), books: &mut books, rng: &mut rng, bots: &[], bots_after: &[] };
            super::seen::place_see(&mut cx);
            continue;
        }
        if rules_on {
            t.ruled += 1;
            continue;
        }
        let room = room.as_ref().unwrap();
        let data = data.as_mut().unwrap();
        let kind: &'static str = match v["k"].as_str().unwrap() {
            "team" => "team",
            "pt" => "powerTarget",
            "pk" => "powerKeys",
            _ => "puValue",
        };
        *t.calls.entry(kind).or_default() += 1;
        let me_id = i(&v["me"]) as u8;
        let me = room.pidx(me_id).unwrap();
        let tick = room.tick;
        let log: Vec<Value> = v.get("log").and_then(|l| l.as_array()).cloned().unwrap_or_default();
        let mut msg: Option<String> = None;
        /* room.canSee and spaceAct: W1's world.rs, against each TS answer */
        for e in &log {
            if e[0] == "cs" {
                let (a, b) = (room.pidx(i(&e[1]) as u8).unwrap(), room.pidx(i(&e[2]) as u8).unwrap());
                if room.can_see(a, b) != e[3].as_bool().unwrap() {
                    msg = Some(format!("can_see({}, {}) TS {}", e[1], e[2], e[3]));
                }
            } else if e[0] == "act" {
                let p = room.pidx(i(&e[1]) as u8).unwrap();
                if room.power_act(&room.players[p]) as i64 != i(&e[2]) {
                    msg = Some(format!("power_act({}) TS {}", e[1], e[2]));
                }
            }
        }
        /* the TS asks of W2/W3's helpers, as the Rust must make them (arguments only) */
        let want: Vec<Value> = log
            .iter()
            .filter(|e| matches!(e[0].as_str(), Some("ft" | "fz" | "rc" | "ps" | "pv")))
            .map(|e| {
                let a = e.as_array().unwrap();
                let n = match e[0].as_str().unwrap() {
                    "ft" => 4,
                    "fz" => 2,
                    "rc" => 4,
                    "ps" => 3,
                    _ => 2,
                };
                Value::Array(a[..n].to_vec())
            })
            .collect();
        let cbs: Vec<Value> = log.iter().filter(|e| matches!(e[0].as_str(), Some("sm" | "job"))).cloned().collect();
        CB.with(|c| *c.borrow_mut() = (cbs, 0, None));
        ASKS.with(|a| a.borrow_mut().clear());
        {
            let mut cx = Ctx { room, data: &mut *data, books: &mut books, rng: &mut rng, bots: &[], bots_after: &[] };
            match kind {
                "team" => {
                    let team = room.players[me].team;
                    cx.books.w4.plans.retain(|e| e.0 != team);
                    if let Some(p) = plan(&v["before"]) {
                        cx.books.w4.plans.push((team, p));
                    }
                    let smart = |b: &Ball| -> bool { cb("sm", b.id)[2].as_bool().unwrap_or(false) };
                    let out = team_job(&mut cx, me, &smart, jnum(&v["react"]), v["judge"].as_bool().unwrap());
                    let want = asg(&v["out"]);
                    if v["before"] != v["after"] {
                        *t.live.entry(kind).or_default() += 1;
                    }
                    let after = plan(&v["after"]).unwrap();
                    let got = &cx.books.w4.plans.iter().find(|e| e.0 == team).unwrap().1;
                    if out != want {
                        msg = Some(format!("out {out:?} want {want:?}"));
                    } else if *got != after {
                        msg = Some(format!("plan\n  rust {got:?}\n  ts   {after:?}"));
                    }
                }
                "powerTarget" => {
                    let mut st = pstate(&v["before"]);
                    let tin = target(&v["target"]);
                    let out = power_target(&mut cx, &mut st, me, i(&v["tac"]) as i32, job_of(&v["job"]), tin);
                    if out.is_some() {
                        *t.live.entry(kind).or_default() += 1;
                    }
                    let res = tnorm(out.or(tin));
                    let st = norm(st);
                    let want = target(&v["out"]);
                    let after = pstate(&v["after"]);
                    if res != want {
                        msg = Some(format!("out {res:?} want {want:?}"));
                    } else if st != after {
                        msg = Some(format!("state\n  rust {st:?}\n  ts   {after:?}"));
                    }
                }
                "powerKeys" => {
                    let mut st = pstate(&v["before"]);
                    let job_of_mate = |p: usize| -> Option<(Job, i32)> {
                        let e = cb("job", room.players[p].id);
                        e[2].as_str().and_then(job_from_name).map(|j| (j, i(&e[3]) as i32))
                    };
                    let out = power_keys(&mut cx, &mut st, me, i(&v["tac"]) as i32, job_of(&v["job"]), &job_of_mate, i(&v["keys"]) as u32);
                    let want = i(&v["out"]) as u32;
                    if want != i(&v["keys"]) as u32 {
                        *t.live.entry(kind).or_default() += 1;
                    }
                    let st = norm(st);
                    let after = if v["after"].is_null() { st.clone() } else { pstate(&v["after"]) };
                    if out != want {
                        msg = Some(format!("keys {out} want {want}"));
                    } else if st != after {
                        msg = Some(format!("state\n  rust {st:?}\n  ts   {after:?}"));
                    }
                }
                _ => {
                    let out = pu_value(i(&v["tac"]) as i32, i(&v["carrying"]) >= 0, job_of(&v["job"]), v["kind"].as_str().unwrap(), job_of(&v["as"]));
                    if out.to_bits() != jnum(&v["out"]).to_bits() {
                        msg = Some(format!("puValue {out} want {}", v["out"]));
                    }
                }
            }
        }
        let asks = ASKS.with(|a| std::mem::take(&mut *a.borrow_mut()));
        let cb_err = CB.with(|c| {
            let c = c.borrow();
            c.2.clone().or(if c.1 != c.0.len() { Some(format!("callbacks: Rust {}, TS {}", c.1, c.0.len())) } else { None })
        });
        if msg.is_none() {
            msg = cb_err;
        }
        if msg.is_none() && !(asks.len() == want.len() && asks.iter().zip(&want).all(|(a, b)| same(a, b))) {
            let k = asks.iter().zip(&want).position(|(a, b)| !same(a, b)).unwrap_or(asks.len().min(want.len()));
            msg = Some(format!("asks differ at {k}: Rust {:?} TS {:?} ({} vs {})", asks.get(k), want.get(k), asks.len(), want.len()));
        }
        /* each answer W2/W3 gave against the TS's (replayed here: the caches and SEEN make it the same answer) */
        if msg.is_none() {
            let m = map.as_ref().unwrap();
            let mut cx = Ctx { room, data: &mut *data, books: &mut books, rng: &mut rng, bots: &[], bots_after: &[] };
            for e in &log {
                let bad = match e[0].as_str().unwrap() {
                    "ft" => !same_field(&cx.data.field_to(m, jnum(&e[1]), jnum(&e[2]), e[3].as_i64().map(|l| l as u8)), e[4].as_i64().and_then(|id| fields.get(&id))),
                    "fz" => !same_field(&cx.data.field_to_zone(m, i(&e[1]) as u8), e[2].as_i64().and_then(|id| fields.get(&id))),
                    "rc" => {
                        let g = cx.data.grid(m);
                        let mut b = vec![0u8; g.w * g.h];
                        for k in e[3].as_array().unwrap() {
                            b[i(k) as usize] = 1;
                        }
                        cx.data.route_cost(m, false, i(&e[1]), i(&e[2]), &b).to_bits() != jnum(&e[4]).to_bits()
                    }
                    "ps" => {
                        let got = cx.data.pad_shots_for(m, &room.phys, i(&e[1]) as u8, e[2].as_bool().unwrap());
                        let want = e[3].as_i64().and_then(|id| objs.get(&id));
                        match (got, want) {
                            (None, None) => false,
                            (Some(g), Some(w)) => {
                                let w = w["shots"].as_array().unwrap();
                                g.len() != w.len()
                                    || g.iter().zip(w).any(|(p, q)| {
                                        p.pad as i64 != i(&q["pad"])
                                            || p.n.iter().map(|&x| x as i64).collect::<Vec<_>>() != q["n"].as_array().unwrap().iter().map(i).collect::<Vec<_>>()
                                            || p.flag_t.iter().map(|a| a.iter().map(|&x| x as i64).collect::<Vec<_>>()).collect::<Vec<_>>()
                                                != q["flagT"].as_array().unwrap().iter().map(|a| a.as_array().unwrap().iter().map(i).collect::<Vec<_>>()).collect::<Vec<_>>()
                                    })
                            }
                            _ => true,
                        }
                    }
                    "pv" => {
                        let p = room.pidx(i(&e[1]) as u8).unwrap();
                        let v = super::seen::place_vel(&mut cx, p);
                        !(same(&jf(v.0), &e[2]) && same(&jf(v.1), &e[3]))
                    }
                    _ => false,
                };
                if bad {
                    msg = Some(format!("W2/W3 answer differs: {e}"));
                    break;
                }
            }
        }
        if let Some(m) = msg {
            t.fail(kind, format!("{path} tick {tick} {kind} ball {me_id}: {m}"));
        }
    }
}

#[test]
#[ignore]
fn w4_harness() {
    let files = std::env::var("W4_DUMPS").expect("W4_DUMPS");
    let mut t = Tally::default();
    for f in files.split_whitespace() {
        run_file(f, &mut t);
    }
    let mut ks: Vec<_> = t.calls.keys().copied().collect();
    ks.sort();
    for k in &ks {
        println!("{k}: {} calls, {} differ, {} acted", t.calls[k], t.bad.get(k).copied().unwrap_or(0), t.live.get(k).copied().unwrap_or(0));
    }
    if t.ruled > 0 {
        println!("calls under host rules (network brain), not checked: {}", t.ruled);
    }
    for s in &t.skipped {
        println!("map not played by the Rust brain, skipped: {s}");
    }
    t.rest.sort();
    t.rest.dedup();
    for r in t.rest.iter().take(10) {
        println!("copy not at rest: {r}");
    }
    for m in &t.firsts {
        println!("{m}");
    }
    assert!(t.bad.values().all(|&n| n == 0) && t.rest.is_empty());
}
