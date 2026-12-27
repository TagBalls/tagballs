//! A check for M2's mini-game ports (s2_m2.rs and the s2_mini_*.rs files) call by call: `tb-rooms brain-m2
//! <log.jsonl>...` replays each recorded game the log names into the brain's world (world.rs) and its own copy of the
//! mini (s2_m2.rs M2, fed each state as world.rs feeds it), and at every message where the TypeScript brain called the
//! botTarget of Dodgeball, Wisp, Arrows, Death arrows or Tilt maze, or Dodgeball's brainOut
//! (server-rs/tools/brain-m2-dump.ts logs each call), makes the same call here with the random where the TypeScript's
//! was, and compares the answer, the random after, the room's phase, tick and phase end, and what the mini keeps (the
//! round's outs and `on`, Dodgeball's balls, lives and shields, the flee spot, the ball claims, Arrows' circling side,
//! the Wisp before the call). The states where the TypeScript's bots held still (the end hold) must be the ones the
//! mini holds.
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::rng::Rng;
use super::s2_m2::{mini_of, M2};
use super::world::{Phase, World};

fn read_msgs(path: &str) -> Vec<(u8, Vec<u8>)> {
    let b = std::fs::read(path).expect("game");
    let u32at = |o: usize| u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]]) as usize;
    let (mut o, mut out) = (0usize, Vec::new());
    while o + 5 <= b.len() {
        o += 4;
        let nk = b[o] as usize;
        o += 1 + nk * 5;
        let m = u32at(o);
        o += 4;
        for _ in 0..m {
            let kind = b[o];
            let l = u32at(o + 1);
            o += 5;
            if kind == 2 || kind == 3 {
                out.push((kind, b[o..o + l].to_vec()));
            }
            o += l;
        }
    }
    out
}
fn f(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}
fn fo(v: &Value, b: Option<f64>) -> bool {
    match b {
        None => v.is_null(),
        Some(x) => same(f(v), x),
    }
}
fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Warmup => "warmup",
        Phase::Countdown => "countdown",
        Phase::Playing => "playing",
        Phase::Overtime => "overtime",
        Phase::Ended => "ended",
    }
}
fn same_aim(v: &Value, r: &Option<Option<Target>>) -> bool {
    match (v, r) {
        (Value::String(s), None) => s == "u",
        (Value::Null, Some(None)) => true,
        (Value::Array(a), Some(Some(t))) => same(f(&a[0]), t.x) && same(f(&a[1]), t.y) && a[2].as_bool() == Some(t.slow) && a[3].as_bool() == Some(t.direct),
        _ => false,
    }
}
fn aim_text(r: &Option<Option<Target>>) -> String {
    match r {
        None => "u".into(),
        Some(None) => "null".into(),
        Some(Some(t)) => format!("[{},{},{},{}]", t.x, t.y, t.slow, t.direct),
    }
}

/// the mini's fields against the log's `pre` / `post` (brain-m2-dump.ts keep)
fn kept(g: &M2, id: u8, k: &Value, what: &str, wrong: &mut Vec<String>) {
    let (base, side) = match g {
        M2::Dodge(d) => (&d.base, None),
        M2::Wisp(w) => (&w.base, None),
        M2::Arrows(a) => (&a.base, Some(&a.side)),
        M2::Tilt(t) => (&t.base, None),
        M2::Volley(v) => (&v.base, None),
        M2::Hoops(h) => (&h.base, None),
    };
    if k["on"].as_bool() != Some(base.on) {
        wrong.push(format!("{what} on TS {} Rust {}", k["on"], base.on));
    }
    let outs: Vec<u8> = k["outs"].as_array().into_iter().flatten().filter_map(|v| v.as_u64()).map(|v| v as u8).collect();
    if outs != base.outs {
        wrong.push(format!("{what} outs TS {:?} Rust {:?}", outs, base.outs));
    }
    let fl = base.flee.iter().find(|e| e.0 == id).map(|e| e.1);
    let ok = match (k["flee"].as_array(), fl) {
        (None, None) => true,
        (Some(a), Some(fl)) => same(f(&a[0]), fl.x) && same(f(&a[1]), fl.y) && same(f(&a[2]), fl.until),
        _ => false,
    };
    if !ok {
        wrong.push(format!("{what} flee TS {} Rust {fl:?}", k["flee"]));
    }
    if let M2::Dodge(d) = g {
        let tb: Vec<&Value> = k["balls"].as_array().into_iter().flatten().collect();
        let ok = tb.len() == d.balls.len()
            && tb.iter().zip(&d.balls).all(|(a, b)| {
                a[0].as_u64() == Some(b.s as u64)
                    && same(f(&a[1]), b.x)
                    && same(f(&a[2]), b.y)
                    && same(f(&a[3]), b.h.unwrap_or(0.0))
                    && same(f(&a[4]), b.t.unwrap_or(0.0))
                    && same(f(&a[5]), b.team.unwrap_or(0.0))
                    && same(f(&a[6]), b.at)
                    && fo(&a[7], b.dx)
                    && fo(&a[8], b.dy)
                    && fo(&a[9], b.max)
            });
        if !ok {
            wrong.push(format!("{what} balls TS {} Rust {:?}", k["balls"], d.balls));
        }
        let pairs = |v: &Value| -> Vec<(u8, f64)> { v.as_array().into_iter().flatten().map(|r| (r[0].as_u64().unwrap_or(0) as u8, f(&r[1]))).collect() };
        let mut th = pairs(&k["hp"]);
        let mut rh = d.hp.clone();
        th.sort_by_key(|e| e.0);
        rh.sort_by_key(|e| e.0);
        if th.len() != rh.len() || th.iter().zip(&rh).any(|(a, b)| a.0 != b.0 || !same(a.1, b.1)) {
            wrong.push(format!("{what} hp TS {} Rust {:?}", k["hp"], d.hp));
        }
        let mut ts = pairs(&k["safe"]);
        let mut rs = d.safe.clone();
        ts.sort_by_key(|e| e.0);
        rs.sort_by_key(|e| e.0);
        if ts.len() != rs.len() || ts.iter().zip(&rs).any(|(a, b)| a.0 != b.0 || !same(a.1, b.1)) {
            wrong.push(format!("{what} safe TS {} Rust {:?}", k["safe"], d.safe));
        }
        // (the claims by key, each id -> spot index; the TypeScript Map's order is not read, so compared sorted)
        let mut tc: Vec<(String, Vec<(u8, usize)>)> = k["claims"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|c| (c[0].as_str().unwrap_or("").to_string(), c[1].as_array().into_iter().flatten().map(|e| (e[0].as_u64().unwrap_or(0) as u8, e[1].as_u64().unwrap_or(0) as usize)).collect()))
            .collect();
        let mut rc = d.base.claims.clone();
        for c in tc.iter_mut().chain(rc.iter_mut()) {
            c.1.sort();
        }
        tc.sort();
        rc.sort();
        if tc != rc {
            wrong.push(format!("{what} claims TS {} Rust {:?}", k["claims"], d.base.claims));
        }
    }
    if let Some(side) = side {
        let s = side.iter().find(|e| e.0 == id).map(|e| e.1);
        if !fo(&k["side"], s) {
            wrong.push(format!("{what} side TS {} Rust {s:?}", k["side"]));
        }
    }
}

#[derive(Default)]
struct Count {
    calls: u64,
    bad: u64,
    off: u64,
    off_bad: u64,
}

pub fn run(paths: &[String]) {
    let names = ["dodge", "wisp", "arrows", "deatharrows", "tilt", "out"];
    let mut cnt: Vec<Count> = names.iter().map(|_| Count::default()).collect();
    let (mut games, mut states, mut held_n, mut held_bad) = (0u64, 0u64, 0u64, 0u64);
    let mut cov: Vec<(&str, u64)> = vec![];
    let note = |cov: &mut Vec<(&str, u64)>, k: &'static str| match cov.iter_mut().find(|c| c.0 == k) {
        Some(c) => c.1 += 1,
        None => cov.push((k, 1)),
    };
    let (mut first, mut off_first): (Vec<String>, Vec<String>) = (vec![], vec![]);
    let mut roster_bad = 0u64;
    for p in paths {
        let text = std::fs::read_to_string(p).expect("log");
        let lines: Vec<Value> = text.lines().filter(|l| !l.is_empty()).map(|l| serde_json::from_str(l).expect("json")).collect();
        let mut i = 0;
        while i < lines.len() {
            if lines[i]["k"] != "game" {
                i += 1;
                continue;
            }
            let game = lines[i]["f"].as_str().unwrap().to_string();
            games += 1;
            i += 1;
            let msgs = read_msgs(&game);
            let mut world = World::new(super::rng::REC_SEED);
            let mut map_id = String::new();
            let mut shape_ok = false;
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if i >= lines.len() || lines[i]["k"] == "game" || lines[i]["k"] == "end" {
                    break;
                }
                // (the world's own bots don't think here: its mini mirror (Books.s2.m2) takes every state as world.rs
                // feeds it, and the calls are made below as the TypeScript's were)
                if *kind == 3 {
                    world.ok = false;
                }
                // (a roster's own draws: the world's random as the TypeScript's was before it; the world's bots don't
                // think here, so its random is not the TypeScript's between rosters)
                let r0 = lines.get(i).filter(|l| l["k"] == "roster" && l["msg"].as_u64() == Some(mi as u64)).and_then(|l| l["rng0"].as_u64());
                if let (true, Some(r0)) = (*kind == 2, r0) {
                    world.rng.seed = r0 as u32;
                }
                world.on_message(*kind == 2, d);
                let held = *kind == 3 && super::s2::held(&world.books);
                if *kind == 2 {
                    let m: Value = serde_json::from_slice(d).unwrap_or(Value::Null);
                    let def = &m["map"];
                    if def.is_object() && def["id"].as_str().unwrap_or("") != map_id {
                        map_id = def["id"].as_str().unwrap_or("").to_string();
                        let mut settings = m["settings"].clone();
                        if !settings.is_object() {
                            settings = serde_json::json!({});
                        }
                        let levels: Vec<&str> = m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect();
                        shape_ok = super::s2_m2::plays(def, &settings, &levels);
                    }
                } else if world.room.as_ref().is_some_and(|r| mini_of(&r.map.def).is_some()) {
                    states += 1;
                }
                let mut here: Vec<&Value> = vec![];
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["k"] != "end" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    here.push(&lines[i]);
                    i += 1;
                }
                // (the brain's random after a roster: the draws the copy makes, Wisp's seed among them)
                for r in here.iter().filter(|l| l["k"] == "roster") {
                    if shape_ok && r["rng"].as_u64() != Some(world.rng.seed as u64) {
                        roster_bad += 1;
                        if first.len() < 12 {
                            first.push(format!("{game} msg {mi}: random after the roster TS {} Rust {}", r["rng"], world.rng.seed));
                        }
                    }
                }
                if *kind == 3 && world.books.s2.m2.is_some() {
                    if let Some(room) = world.room.as_ref() {
                        let could = room.players.iter().filter(|p| p.is_bot() && p.team != 0 && p.alive && p.body.is_some()).count();
                        let ts_held = here.iter().any(|l| l["k"] == "held");
                        held_n += ts_held as u64;
                        if shape_ok && ts_held != (held && could > 0) {
                            held_bad += 1;
                            if first.len() < 12 {
                                first.push(format!("{game} msg {mi} tick {}: held TS {ts_held} Rust {}", room.tick, held && could > 0));
                            }
                        }
                    }
                }
                let (Some(room), Some(data)) = (world.room.as_ref(), world.data.as_mut()) else { continue };
                let Some(mut g) = world.books.s2.m2.take() else { continue };
                let gg = &mut g;
                let mut rng = Rng::new(0);
                if here.iter().any(|l| l["k"] == "seen") {
                    let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                    super::seen::place_see(&mut cx);
                }
                for c in here.iter().filter(|l| l["k"] == "call" || l["k"] == "out") {
                    let fname = if c["k"] == "out" { "out" } else { c["fn"].as_str().unwrap() };
                    let fi = names.iter().position(|n| *n == fname).unwrap();
                    if shape_ok {
                        cnt[fi].calls += 1;
                    } else {
                        cnt[fi].off += 1;
                    }
                    let mut wrong: Vec<String> = vec![];
                    rng.seed = c["rng0"].as_u64().unwrap_or(0) as u32;
                    if c["tick"].as_i64() != Some(room.tick) {
                        wrong.push(format!("tick TS {} Rust {}", c["tick"], room.tick));
                    }
                    let mut id = 0u8;
                    if fname == "out" {
                        let r = {
                            let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                            gg.brain_out(&mut cx)
                        };
                        let ts = match c["res"].as_array() {
                            None => None,
                            Some(rows) => {
                                let t: Vec<(u8, f64, f64)> = rows.iter().map(|r| (r[0].as_u64().unwrap_or(0) as u8, f(&r[1]), f(&r[2]))).collect();
                                let j = super::s2_mini_e::throws_json(&t);
                                Some(j[1..j.len() - 1].to_string())
                            }
                        };
                        if ts != r {
                            wrong.push(format!("throws TS {ts:?} Rust {r:?}"));
                        }
                        note(&mut cov, if r.is_some() { "dodge throws" } else { "dodge no throw" });
                    } else {
                        let me = c["me"].as_u64().unwrap() as usize;
                        if room.players.get(me).map(|p| p.id as u64) != c["id"].as_u64() {
                            wrong.push("id".into());
                        }
                        id = room.players[me].id;
                        if c["ph"].as_str() != Some(phase_name(room.phase)) {
                            wrong.push(format!("phase TS {} Rust {}", c["ph"], phase_name(room.phase)));
                        }
                        if c["pe"].as_i64() != Some(room.phase_ends) {
                            wrong.push(format!("phaseEnds TS {} Rust {}", c["pe"], room.phase_ends));
                        }
                        kept(gg, id, &c["pre"], "before", &mut wrong);
                        if let (M2::Wisp(w), Some(a)) = (&*gg, c["wisp"].as_array()) {
                            let s = w.s;
                            if !(same(f(&a[0]), s.x) && same(f(&a[1]), s.y) && same(f(&a[2]), s.vx) && same(f(&a[3]), s.vy) && same(f(&a[4]), s.gone)) {
                                wrong.push(format!("wisp TS {} Rust {s:?}", c["wisp"]));
                            }
                        }
                        let r = {
                            let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                            gg.mode_aim(&mut cx, me)
                        };
                        if !same_aim(&c["res"], &r) {
                            wrong.push(format!("aim TS {} Rust {}", c["res"], aim_text(&r)));
                        }
                        kept(gg, id, &c["post"], "after", &mut wrong);
                        note(&mut cov, match (&r, fname) {
                            (None, _) => "undefined",
                            (Some(None), _) => "null",
                            (_, "dodge") if c["rng0"] != c["rng1"] => "dodge flee",
                            (_, "dodge") => "dodge spot",
                            (_, "wisp") => "wisp",
                            (_, "tilt") => "tilt goal",
                            (_, _) if c["rng0"] != c["rng1"] => "arrows flee",
                            _ => "arrows circle",
                        });
                    }
                    if c["rng1"].as_u64() != Some(rng.seed as u64) {
                        wrong.push(format!("random after TS {} Rust {}", c["rng1"], rng.seed));
                    }
                    if wrong.is_empty() {
                        continue;
                    }
                    if shape_ok {
                        cnt[fi].bad += 1;
                        if first.len() < 12 {
                            first.push(format!("{game} msg {mi} tick {} {fname} bot {id}: {}", room.tick, wrong.join("; ")));
                        }
                    } else {
                        cnt[fi].off_bad += 1;
                        if off_first.len() < 4 {
                            off_first.push(format!("{game} msg {mi} tick {} {fname} bot {id}: {}", room.tick, wrong.join("; ")));
                        }
                    }
                }
                world.books.s2.m2 = Some(g);
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    let (calls, bad, off, off_bad) = cnt.iter().fold((0, 0, 0, 0), |a, c| (a.0 + c.calls, a.1 + c.bad, a.2 + c.off, a.3 + c.off_bad));
    println!("BRAIN_M2 games {games} states {states} calls {calls} different {bad}; end holds {held_n} (wrong {held_bad}); rosters' random wrong {roster_bad}; and {off} calls on maps the Rust brain refuses, {off_bad} different there");
    for (n, c) in names.iter().zip(&cnt) {
        println!("  {n}: {} calls, {} different (refused maps: {} calls, {} different)", c.calls, c.bad, c.off, c.off_bad);
    }
    cov.sort_by(|a, b| a.0.cmp(b.0));
    println!("  covered: {}", cov.iter().map(|c| format!("{} {}", c.0, c.1)).collect::<Vec<_>>().join(", "));
    let never: Vec<&str> = super::m2_pending::COV_NAMES.iter().filter(|(i, _)| super::m2_pending::COV[*i].load(std::sync::atomic::Ordering::Relaxed) == 0).map(|(_, n)| *n).collect();
    println!("  branches no call reached: {}", if never.is_empty() { "none".to_string() } else { never.join("; ") });
    for l in &first {
        println!("  first: {l}");
    }
    for l in &off_first {
        println!("  first on a refused map: {l}");
    }
    if bad > 0 || held_bad > 0 || roster_bad > 0 {
        std::process::exit(1);
    }
}
