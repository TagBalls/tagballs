//! A check for bot_snipe.rs before harness A can run it: `tb-rooms brain-snipe <log.jsonl>...` replays each recorded
//! game the log names into the brain's world (world.rs) and, at every message where the TypeScript brain called snipe,
//! snipe2, snipeRun, snipeStep or bombTrap (server-rs/tools/brain-snipe-dump.ts logs each call: its arguments, the Bot
//! fields it reads, the carrier's way and bot.ts's module grid SNH when a queued lineup reads them, the distance fields
//! made by then), makes the same call here on a Bot set to those fields and compares the answer and everything it
//! wrote: the shot, its keys and target, snipeAt, snipePlan, the whole snipe queue, the way (a hash of snipeCx/Cy and
//! snipeBox), SNH (whether it changed, and its hash) and how many times snipeMeet ran. placeSee is noted at the messages
//! where the TypeScript noted it.
use serde_json::Value;

use super::bot::{Bot, Ctx, Shot, ShotKind, SnipeQ, Target};
use super::bot_snipe::{SnipePlan, COVER, COVER_NAMES};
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
/// a logged number: finite as a number, else its String() ("Infinity", "-Infinity", "NaN")
fn f(v: &Value) -> f64 {
    match v {
        Value::String(s) => match s.as_str() {
            "Infinity" => f64::INFINITY,
            "-Infinity" => f64::NEG_INFINITY,
            _ => f64::NAN,
        },
        _ => v.as_f64().unwrap_or(f64::NAN),
    }
}
fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0 && a.is_sign_negative() == b.is_sign_negative()) || (a.is_nan() && b.is_nan())
}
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
fn plan_of(v: &Value) -> Option<SnipePlan> {
    let a = v.as_array()?;
    Some(SnipePlan { fi: a[0].as_u64().unwrap() as usize, ux: f(&a[1]), uy: f(&a[2]), until: a[3].as_i64().unwrap() })
}
fn ints(v: &Value) -> Vec<i32> {
    v.as_array().unwrap().iter().map(|x| x.as_i64().unwrap() as i32).collect()
}
fn q_of(v: &Value) -> SnipeQ {
    SnipeQ {
        n: v[0].as_i64().unwrap() as i32,
        ci: v[1].as_i64().unwrap() as i32,
        tried: v[2].as_i64().unwrap() as i32,
        bt: f(&v[3]),
        found: v[4].as_bool().unwrap(),
        at: v[5].as_i64().unwrap(),
        t_run: f(&v[6]),
        pi: ints(&v[7]),
        a: ints(&v[8]),
        bpi: v[9].as_i64().unwrap() as i32,
        ba: v[10].as_i64().unwrap() as i32,
        btag: f(&v[11]),
        bgo: f(&v[12]),
    }
}
fn q_same(a: &SnipeQ, b: &SnipeQ) -> bool {
    a.n == b.n && a.ci == b.ci && a.tried == b.tried && same(a.bt, b.bt) && a.found == b.found && a.at == b.at && same(a.t_run, b.t_run) && a.pi == b.pi && a.a == b.a && a.bpi == b.bpi && a.ba == b.ba && same(a.btag, b.btag) && same(a.bgo, b.bgo)
}
/// FNV-1a over 32-bit words, as brain-snipe-dump.ts
fn fnv(h: u32, x: i32) -> u32 {
    (h ^ x as u32).wrapping_mul(16777619)
}
fn way_hash(b: &Bot) -> u32 {
    let mut h = 2166136261u32;
    for w in [&b.snipe_cx[..], &b.snipe_cy[..], &b.snipe_box[..]] {
        for x in w {
            h = fnv(h, x.to_bits() as i32);
        }
    }
    h
}
fn snh_hash(s: &super::bot_snipe::Snh) -> u32 {
    let mut h = 2166136261u32;
    h = fnv(h, s.gw as i32);
    h = fnv(h, s.gh as i32);
    h = fnv(h, s.on as i32);
    if s.on {
        for i in 0..(s.gw * s.gh) as usize {
            h = fnv(h, s.head[i]);
        }
    }
    for &x in &s.next {
        h = fnv(h, x);
    }
    h
}

pub fn run(paths: &[String]) {
    let mut by: std::collections::BTreeMap<String, (u64, u64)> = Default::default();
    let (mut games, mut off, mut meets) = (0u64, 0u64, 0u64);
    let mut first: Vec<String> = vec![];
    let mut why: std::collections::BTreeMap<String, u64> = Default::default();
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
                    let b0 = &c["before"];
                    let mut bot = Bot::new(b0["level"].as_str().and_then(Level::parse).unwrap_or(Level::Expert));
                    bot.shot = shot_of(&b0["shot"]);
                    bot.shot_keys = b0["shotKeys"].as_i64().unwrap_or(0);
                    bot.shot_at = b0["shotAt"].as_i64().unwrap_or(0);
                    bot.shot_target = b0["shotTarget"].as_array().map(|a| Target { x: f(&a[0]), y: f(&a[1]), slow: a[2].as_bool().unwrap(), direct: a[3].as_bool().unwrap(), ..Target::default() });
                    bot.shot_next = b0["shotNext"].as_i64().unwrap_or(0);
                    bot.safe_until = b0["safeUntil"].as_i64().unwrap_or(0);
                    bot.snipe_at = b0["snipeAt"].as_i64().unwrap_or(0);
                    bot.snipe_plan = plan_of(&b0["snipePlan"]);
                    bot.snipe_q = q_of(&b0["q"]);
                    if let Some(w) = b0["cx"].as_array() {
                        bot.snipe_cx = w.iter().map(|x| f(x) as f32).collect();
                        bot.snipe_cy = b0["cy"].as_array().unwrap().iter().map(|x| f(x) as f32).collect();
                        let bx: Vec<f32> = b0["box"].as_array().unwrap().iter().map(|x| f(x) as f32).collect();
                        bot.snipe_box = [bx[0], bx[1], bx[2], bx[3]];
                        let s = &b0["snh"];
                        let snh = &mut cx.books.w5.snh;
                        snh.gw = s["gw"].as_i64().unwrap();
                        snh.gh = s["gh"].as_i64().unwrap();
                        snh.on = s["on"].as_bool().unwrap();
                        for (j, v) in ints(&s["head"]).into_iter().enumerate() {
                            snh.head[j] = v;
                        }
                        snh.next = ints(&s["next"]);
                    }
                    let way_ok0 = way_hash(&bot) as u64 == b0["way"].as_u64().unwrap() || b0["cx"].is_null();
                    let h0 = snh_hash(&cx.books.w5.snh);
                    let w0 = way_hash(&bot);
                    let c0 = cx.data.cost[7];
                    let a = &c["args"];
                    let name = c["fn"].as_str().unwrap().to_string();
                    let e = || a[0].as_u64().unwrap() as usize;
                    let res = match name.as_str() {
                        "snipe" => bot.snipe(&mut cx, me, e()),
                        "snipe2" => bot.snipe2(&mut cx, me, e()),
                        "snipeRun" => bot.snipe_run(&mut cx, me),
                        "snipeStep" => bot.snipe_step(&mut cx, me),
                        "bombTrap" => bot.bomb_trap(&mut cx, me, e()),
                        _ => None,
                    };
                    let n_meets = cx.data.cost[7] - c0;
                    meets += n_meets as u64;
                    let h1 = snh_hash(&cx.books.w5.snh);
                    let af = &c["after"];
                    let ts_changed = c["snh0"] != c["snh1"];
                    let checks = [
                        ("answer", target_same(&c["res"], &res)),
                        ("shot", shot_same(&af["shot"], &bot.shot)),
                        ("shotKeys", af["shotKeys"].as_i64().unwrap_or(0) == bot.shot_keys),
                        ("shotAt", af["shotAt"].as_i64().unwrap_or(0) == bot.shot_at),
                        ("shotTarget", target_same(&af["shotTarget"], &bot.shot_target)),
                        ("shotNext", af["shotNext"].as_i64().unwrap_or(0) == bot.shot_next),
                        ("snipeAt", af["snipeAt"].as_i64().unwrap_or(0) == bot.snipe_at),
                        ("snipePlan", plan_of(&af["snipePlan"]) == bot.snipe_plan),
                        ("snipeQ", q_same(&q_of(&af["q"]), &bot.snipe_q)),
                        ("way in", way_ok0),
                        // (the way and SNH: left as they were when the TypeScript left them, else what it made)
                        // (a way made again the same as before reads unchanged in the log: either is right)
                        ("way", af["way"].as_u64() == Some(way_hash(&bot) as u64) || (b0["way"] == af["way"] && w0 == way_hash(&bot))),
                        ("SNH", if ts_changed { c["snh1"].as_u64() == Some(h1 as u64) } else { h0 == h1 }),
                        ("meets", same(f(&c["meets"]), n_meets)),
                    ];
                    let wrong: Vec<&str> = checks.iter().filter(|c| !c.1).map(|c| c.0).collect();
                    let ent = by.entry(name.clone()).or_default();
                    ent.0 += 1;
                    for w in &wrong {
                        *why.entry(format!("{name} {w}")).or_default() += 1;
                    }
                    if !wrong.is_empty() {
                        ent.1 += 1;
                        if first.len() < 10 {
                            first.push(format!("{game} msg {mi} {name} bot {}: {} (TS {} / Rust {:?}; TS after {} / Rust shot {:?} q n {} ci {} found {} btag {} meets {})", c["id"], wrong.join(" "), c["res"], res.map(|t| (t.x, t.y, t.slow, t.direct)), c["after"], bot.shot, bot.snipe_q.n, bot.snipe_q.ci, bot.snipe_q.found, bot.snipe_q.btag, n_meets));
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
    println!("BRAIN_SNIPE games {games} calls {n} different {bad} (and {off} in games the Rust brain hands back); snipeMeet ran {meets} times");
    for (k, (n, b)) in &by {
        println!("  {k:<10} {n:>8} calls {b:>5} different");
    }
    for (k, n) in &why {
        println!("  wrong: {k} {n}");
    }
    println!("  branches reached (Rust counts, calls nested in others counted again):");
    for (k, name) in COVER_NAMES.iter().enumerate() {
        println!("    {:<32} {}", name, COVER[k].load(std::sync::atomic::Ordering::Relaxed));
    }
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 {
        std::process::exit(1);
    }
}
