//! A check for bot_route.rs before harness A can run it (decide is W1's): `tb-rooms brain-route <log.jsonl>...` replays
//! each recorded game the log names into the brain's world (world.rs, the copy as the state messages leave it) and, at
//! every message where the TypeScript brain called Bot.planRoute (server-rs/tools/brain-route-dump.ts logs each call:
//! its inputs, the Bot's fields it reads, the other bots' holdBtn, button job and role, the distance fields made by
//! then, the random it drew), makes the same call here and compares what it set: the route, its target, repath (less
//! the random's share), the wait spot, the button held, openroute's votes, heelsAt, capSure, and the cells its searches
//! popped. placeSee is noted at the messages where the TypeScript noted it.
use serde_json::Value;

use super::bot::{Bot, Ctx, Role, Shot, ShotKind, Target, Xy};
use super::bot_route::{BotPub, PlanIn};
use super::map::C_SEARCH;
use super::rng::Rng;
use super::world::{Level, World};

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
    a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0 && a.is_sign_negative() == b.is_sign_negative())
}

pub fn run(paths: &[String]) {
    let (mut calls, mut bad, mut games, mut off) = (0u64, 0u64, 0u64, 0u64);
    // (what the calls covered: a wait spot set, a button taken, openroute's votes moved or a way kept, no way, carriers)
    let (mut n_wait, mut n_btn, mut n_votes, mut n_none, mut n_carry, mut n_launch) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    let mut first: Vec<String> = vec![];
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
            let mut world = World::new(0x51ed270b);
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if i >= lines.len() || lines[i]["k"] == "game" {
                    break;
                }
                world.on_message(*kind == 2, d);
                // (the log's lines for this message: the calls in order, then whether placeSee noted the tick)
                let mut here: Vec<&Value> = vec![];
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    here.push(&lines[i]);
                    i += 1;
                }
                if here.is_empty() {
                    continue;
                }
                if !world.ok {
                    off += here.iter().filter(|l| l["k"] == "call").count() as u64;
                    continue;
                }
                let (Some(room), Some(data)) = (world.room.as_ref(), world.data.as_mut()) else { continue };
                let mut rng = Rng::new(12345);
                let seen = here.iter().any(|l| l["k"] == "seen");
                let mut cx = Ctx { room, data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                if seen {
                    super::seen::place_see(&mut cx);
                }
                for c in here.iter().filter(|l| l["k"] == "call") {
                    calls += 1;
                    let me = c["me"].as_u64().unwrap() as usize;
                    let m = &cx.room.map;
                    // the distance fields made by then
                    for k in c["fk"].as_array().unwrap() {
                        let k = k.as_i64().unwrap();
                        if k >= 0 {
                            cx.data.field_to(m, (k % m.w as i64) as f64 + 0.5, (k / m.w as i64) as f64 + 0.5, None);
                        } else {
                            cx.data.field_to_zone(m, (-1 - k) as u8);
                        }
                    }
                    for pb in c["pubs"].as_array().unwrap() {
                        let o = |i: usize| pb[i].as_i64().unwrap();
                        cx.books.w2.note(o(0) as u8, BotPub { hold_btn: (o(1) >= 0).then(|| o(1) as usize), job_btn: (o(2) >= 0).then(|| o(2) as usize), offense: pb[3].as_bool().unwrap(), ..BotPub::default() });
                    }
                    let b0 = &c["before"];
                    let mut bot = Bot::new(Level::Expert);
                    bot.path = b0["path"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect();
                    bot.path_target = b0["pathTarget"].as_i64().unwrap() as i32;
                    bot.or_votes = f(&b0["orVotes"]);
                    bot.heels_at = b0["heelsAt"].as_i64().unwrap();
                    bot.cap_sure = f(&b0["capSure"]);
                    bot.kiss = b0["kiss"].as_bool().unwrap();
                    bot.no_grab = (b0["noGrab"].as_i64().unwrap() >= 0).then(|| b0["noGrab"].as_i64().unwrap() as usize);
                    bot.shot = b0["shot"].as_array().map(|s| Shot { pi: s[0].as_i64().unwrap() as i32, a: 0.0, kind: ShotKind::Grab, until: 0, fly: s[1].as_i64().unwrap(), lined: false, round: 0, go: 0 });
                    bot.role = if b0["role"] == "offense" { Role::Offense } else { Role::Defense };
                    bot.hold_btn = (b0["holdBtn"].as_i64().unwrap() >= 0).then(|| b0["holdBtn"].as_i64().unwrap() as usize);
                    bot.hold_until = b0["holdUntil"].as_i64().unwrap();
                    let mm = |i: usize| c["m"][i].as_i64().unwrap();
                    let tg = &c["target"];
                    let target = Target { x: f(&tg[0]), y: f(&tg[1]), direct: tg[2].as_bool().unwrap(), ..Target::default() };
                    let pi = PlanIn { tactics: f(&c["sk"][0]), dodge: f(&c["sk"][1]), pos: (f(&c["pos"][0]), f(&c["pos"][1])), vel: (f(&c["vel"][0]), f(&c["vel"][1])), target: &target, mx: mm(0), my: mm(1), tx: mm(2), ty: mm(3), tl: 0, tk: mm(4), here0: mm(5) };
                    let id_ok = cx.room.players.get(me).map(|p| p.id as u64) == c["id"].as_u64();
                    let c0 = cx.data.cost[C_SEARCH];
                    let mut rng2 = Rng::new(777);
                    let r_rs = {
                        let mut probe = Rng::new(777);
                        probe.random()
                    };
                    let mut cx2 = Ctx { room: cx.room, data: &mut *cx.data, books: &mut *cx.books, rng: &mut rng2, bots: &[], bots_after: &[] };
                    bot.plan_route(&mut cx2, me, c["t"].as_i64().unwrap(), &pi);
                    let pops = cx.data.cost[C_SEARCH] - c0;
                    let a = &c["after"];
                    let drawn = c["drawn"].as_array().unwrap();
                    let r_ts = drawn.first().map(f).unwrap_or(f64::NAN);
                    let path_ts: Vec<i32> = a["path"].as_array().unwrap().iter().map(|v| v.as_i64().unwrap() as i32).collect();
                    let wait_ok = match (a["waitAt"].as_array(), bot.wait_at) {
                        (None, None) => true,
                        (Some(w), Some(Xy { x, y })) => same(f(&w[0]), x) && same(f(&w[1]), y),
                        _ => false,
                    };
                    let checks = [
                        ("id", id_ok),
                        ("draws", drawn.len() == 1),
                        ("path", path_ts == bot.path),
                        ("pathTarget", a["pathTarget"].as_i64() == Some(bot.path_target as i64)),
                        ("repath", a["repath"].as_i64().unwrap() - (r_ts * 6.0).floor() as i64 == bot.repath - (r_rs * 6.0).floor() as i64),
                        ("waitAt", wait_ok),
                        ("holdBtn", a["holdBtn"].as_i64().unwrap() == bot.hold_btn.map_or(-1, |b| b as i64)),
                        ("holdUntil", a["holdUntil"].as_i64() == Some(bot.hold_until)),
                        ("orVotes", same(f(&a["orVotes"]), bot.or_votes)),
                        ("heelsAt", a["heelsAt"].as_i64() == Some(bot.heels_at)),
                        ("capSure", same(f(&a["capSure"]), bot.cap_sure)),
                        ("pops", same(f(&c["pops"]), pops)),
                    ];
                    n_wait += a["waitAt"].is_array() as u64;
                    n_btn += (a["holdBtn"] != b0["holdBtn"]) as u64;
                    n_votes += (a["orVotes"] != b0["orVotes"]) as u64;
                    n_none += path_ts.is_empty() as u64;
                    let carrying = cx.room.players[me].carrying >= 0;
                    n_carry += carrying as u64;
                    n_launch += (carrying && pi.tactics >= 2.0) as u64;
                    let wrong: Vec<&str> = checks.iter().filter(|c| !c.1).map(|c| c.0).collect();
                    if !wrong.is_empty() {
                        bad += 1;
                        if first.len() < 10 {
                            first.push(format!("{game} msg {mi} tick {} bot {}: {} (TS path {} cells, Rust {}; TS pops {}, Rust {pops})", c["t"], c["id"], wrong.join(" "), path_ts.len(), bot.path.len(), c["pops"]));
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    println!("BRAIN_ROUTE games {games} planRoute calls {calls} different {bad} (and {off} calls in games the Rust brain hands back: host rules or levels it has not)");
    println!("  covered: wait spots {n_wait}, buttons taken {n_btn}, openroute votes moved {n_votes}, no way {n_none}, carriers {n_carry} (pads and bombs costed {n_launch})");
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 {
        std::process::exit(1);
    }
}

/* ---------- `tb-rooms brain-calls <log.jsonl>...`: bot_shots.rs and bot_route.rs's route cuts on the TypeScript's
   logged calls (server-rs/tools/brain-calls-dump.ts), each redone on the world at its message with the Bot's fields as
   they were, compared: the answer and the Bot fields it writes ---------- */

fn shot_of(v: &Value) -> Option<Shot> {
    let s = v.as_array()?;
    Some(Shot {
        pi: s[0].as_i64().unwrap() as i32,
        a: f(&s[1]),
        kind: match s[2].as_str() {
            Some("snipe") => ShotKind::Snipe,
            Some("test") => ShotKind::Test,
            _ => ShotKind::Grab,
        },
        until: s[3].as_i64().unwrap(),
        fly: s[4].as_i64().unwrap(),
        lined: s[5].as_bool().unwrap(),
        round: s[6].as_i64().unwrap() as i32,
        go: s[7].as_i64().unwrap_or(0),
    })
}
fn shot_same(v: &Value, s: &Option<Shot>) -> bool {
    match (shot_of(v), s) {
        (None, None) => true,
        (Some(a), Some(b)) => a.pi == b.pi && same(a.a, b.a) && a.kind == b.kind && a.until == b.until && a.fly == b.fly && a.lined == b.lined && a.round == b.round && a.go == b.go,
        _ => false,
    }
}
fn target_same(v: &Value, t: &Option<Target>) -> bool {
    match (v.as_array(), t) {
        (None, None) => true,
        (Some(a), Some(t)) => same(f(&a[0]), t.x) && same(f(&a[1]), t.y) && a[2].as_bool() == Some(t.slow) && a[3].as_bool() == Some(t.direct),
        _ => false,
    }
}
fn way_of(v: &Value) -> super::read::ReadWay {
    let arr = |k: &str| v[k].as_array().unwrap().iter().map(|x| f(x) as f32).collect::<Vec<f32>>();
    super::read::ReadWay { x: arr("x"), y: arr("y"), t: arr("t"), n: v["n"].as_u64().unwrap() as usize, at: 0 }
}

pub fn run_calls(paths: &[String]) {
    let mut by: std::collections::BTreeMap<String, (u64, u64)> = Default::default();
    let (mut games, mut off) = (0u64, 0u64);
    let mut first: Vec<String> = vec![];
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
            let mut world = World::new(0x51ed270b);
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if i >= lines.len() || lines[i]["k"] == "game" {
                    break;
                }
                world.on_message(*kind == 2, d);
                let mut here: Vec<&Value> = vec![];
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    here.push(&lines[i]);
                    i += 1;
                }
                if here.is_empty() {
                    continue;
                }
                if !world.ok {
                    off += here.iter().filter(|l| l["k"] == "call").count() as u64;
                    continue;
                }
                let (Some(room), Some(data)) = (world.room.as_ref(), world.data.as_mut()) else { continue };
                let mut rng = Rng::new(12345);
                let mut cx = Ctx { room, data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                if here.iter().any(|l| l["k"] == "seen") {
                    super::seen::place_see(&mut cx);
                }
                for c in here.iter().filter(|l| l["k"] == "call") {
                    let me = c["me"].as_u64().unwrap() as usize;
                    let m = &cx.room.map;
                    for k in c["fk"].as_array().unwrap() {
                        let k = k.as_i64().unwrap();
                        if k >= 0 {
                            cx.data.field_to(m, (k % m.w as i64) as f64 + 0.5, (k / m.w as i64) as f64 + 0.5, None);
                        } else {
                            cx.data.field_to_zone(m, (-1 - k) as u8);
                        }
                    }
                    for pb in c["pubs"].as_array().unwrap() {
                        let slot = pb[1].as_i64().unwrap();
                        let cut = pb[2].as_array().map(|a| (f(&a[0]), f(&a[1]), a[2].as_i64().unwrap()));
                        cx.books.w2.note(pb[0].as_u64().unwrap() as u8, BotPub { chase_slot: (slot >= 0).then_some(slot as i32), cut_at: cut, ..BotPub::default() });
                    }
                    let b0 = &c["before"];
                    let mut bot = Bot::new(b0["level"].as_str().and_then(Level::parse).unwrap_or(Level::Expert));
                    bot.shot = shot_of(&b0["shot"]);
                    bot.shot_keys = b0["shotKeys"].as_i64().unwrap_or(0);
                    bot.shot_at = b0["shotAt"].as_i64().unwrap_or(0);
                    bot.shot_target = b0["shotTarget"].as_array().map(|a| Target { x: f(&a[0]), y: f(&a[1]), slow: a[2].as_bool().unwrap(), direct: a[3].as_bool().unwrap(), ..Target::default() });
                    bot.shot_next = b0["shotNext"].as_i64().unwrap_or(0);
                    bot.safe_until = b0["safeUntil"].as_i64().unwrap_or(0);
                    bot.cut_at = b0["cutAt"].as_array().map(|a| (f(&a[0]), f(&a[1]), a[2].as_i64().unwrap()));
                    let a = &c["args"];
                    let name = c["fn"].as_str().unwrap().to_string();
                    let res_ok = match name.as_str() {
                        "shotStep" => target_same(&c["res"], &bot.shot_step(&mut cx, me)),
                        "shotGrab" => {
                            let en: Vec<usize> = a[1].as_array().unwrap().iter().map(|v| v.as_u64().unwrap() as usize).collect();
                            target_same(&c["res"], &bot.shot_grab(&mut cx, me, a[0].as_u64().unwrap() as usize, &en))
                        }
                        "boostGrab" => target_same(&c["res"], &Bot::boost_grab(&mut cx, me, a[0].as_u64().unwrap() as usize)),
                        "fastLineup" => {
                            let l = Bot::fast_lineup(&mut cx, me, a[0].as_u64().unwrap() as usize, f(&a[1]), f(&a[2]), f(&a[3]), (f(&a[4]), f(&a[5])), (f(&a[6]), f(&a[7])), f(&a[8]));
                            match (c["res"].as_array(), l) {
                                (None, None) => true,
                                (Some(r), Some(l)) => r[0].as_u64() == Some(l.keys as u64) && r[1].as_i64() == Some(l.t) && same(f(&r[2]), l.err),
                                _ => false,
                            }
                        }
                        "routeCut" => {
                            let theirs = a[2].as_u64().unwrap() as usize;
                            let fd: Vec<f32> = match a[3].as_str() {
                                None => {
                                    let th = &cx.room.map.features[theirs];
                                    cx.data.field_to(&cx.room.map, th.cx, th.cy, None).map(|f| f.to_vec()).unwrap_or_default()
                                }
                                Some(b) => super::map_check::f32s_pub(b),
                            };
                            target_same(&c["res"], &Bot::route_cut(&mut cx, me, f(&a[0]) as i32, a[1].as_u64().unwrap() as usize, &fd, theirs))
                        }
                        "cutOnWay" => target_same(&c["res"], &Bot::cut_on_way(&mut cx, me, f(&a[0]) as i32, a[1].as_u64().unwrap() as usize, &way_of(&a[2]))),
                        "pastMateCut" => c["res"].as_u64() == Some(Bot::past_mate_cut(cx.room, &cx.books.w2, me, &way_of(&a[0])) as u64),
                        "mateChasing" => c["res"].as_bool() == Some(Bot::mate_chasing(cx.room, &cx.books.w2, me, a[0].as_i64().unwrap() as i32)),
                        _ => true,
                    };
                    let af = &c["after"];
                    let after_ok = shot_same(&af["shot"], &bot.shot) && af["shotKeys"].as_i64().unwrap_or(0) == bot.shot_keys && af["shotAt"].as_i64().unwrap_or(0) == bot.shot_at && target_same(&af["shotTarget"], &bot.shot_target) && af["shotNext"].as_i64().unwrap_or(0) == bot.shot_next;
                    let e = by.entry(name.clone()).or_default();
                    e.0 += 1;
                    if !(res_ok && after_ok) {
                        e.1 += 1;
                        if first.len() < 10 {
                            first.push(format!("{game} msg {mi} {name} bot {}: answer {res_ok} fields {after_ok}: TS {} {} / Rust shot {:?} keys {} target {:?}", c["id"], c["res"], c["after"], bot.shot, bot.shot_keys, bot.shot_target.map(|t| (t.x, t.y, t.slow, t.direct))));
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    let (n, bad): (u64, u64) = by.values().fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
    println!("BRAIN_CALLS games {games} calls {n} different {bad} (and {off} in games the Rust brain hands back)");
    for (k, (n, b)) in &by {
        println!("  {k:<12} {n:>8} calls {b:>5} different");
    }
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 {
        std::process::exit(1);
    }
}
