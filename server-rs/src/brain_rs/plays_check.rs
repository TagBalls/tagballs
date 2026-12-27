//! `tb-rooms brain-plays <log.jsonl>...`: bot_plays.rs (W4) on the TypeScript's logged calls
//! (server-rs/tools/brain-plays-dump.ts): each recorded game the log names is replayed into the brain's world (world.rs),
//! and at every message where the TypeScript called puClaim, puGuard, attack, grabSafety, defend, padBlock, clearTarget
//! or escortFor, the same call is made here on a Bot with the fields as they were (and the other bots' level, job, chase
//! slot and cutAt), the distance fields made by then, placeSee noted where the TypeScript noted it; the answer and every
//! Bot field the plays write are compared. Prints the calls per function, the differences, and which branches of
//! bot_plays.rs the calls reached (bot_plays::COV).
use serde_json::Value;

use super::bot::{Assignment, Bot, Ctx, Job, Shot, ShotKind, Skill, Target, Xy};
use super::bot_plays::{ClearPlan, GuardPlan, PuOpt, COV, COV_NAMES};
use super::bot_route::BotPub;
use super::rng::Rng;
use super::world::{Level, World};
use std::sync::atomic::Ordering;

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
/// a number as the dump writes it (NaN, infinities and -0 as {n})
fn f(v: &Value) -> f64 {
    match v {
        Value::Bool(b) => *b as i32 as f64,
        _ => v.as_f64().unwrap_or_else(|| match v["n"].as_str() {
            Some("Inf") => f64::INFINITY,
            Some("-Inf") => f64::NEG_INFINITY,
            Some("-0") => -0.0,
            _ => f64::NAN,
        }),
    }
}
fn same(a: f64, b: f64) -> bool {
    a.to_bits() == b.to_bits() || (a.is_nan() && b.is_nan())
}
fn job_of(v: &Value) -> Option<Assignment> {
    if v.is_null() {
        return None;
    }
    let job = match v["job"].as_str().unwrap_or("") {
        "carry" => Job::Carry,
        "attack" => Job::Attack,
        "defend" => Job::Defend,
        "chase" => Job::Chase,
        "regrab" => Job::Regrab,
        "escort" => Job::Escort,
        "button" => Job::Button,
        _ => Job::Anti,
    };
    Some(Assignment { job, slot: f(&v["slot"]) as i32, btn: v["btn"].as_u64().map(|b| b as usize), mark: v["mark"].as_u64().map(|m| m as u8) })
}
fn skill_of(v: &Value) -> Skill {
    let a = |i: usize| f(&v[i]);
    Skill { think: [a(0) as i64, a(1) as i64], thresh: a(2), lead: a(3), dodge: a(4), slip: a(5), noise: a(6), tactics: a(7) as i32, react: a(8), juke: a(9) as i32, juke_steps: a(10) as i32 }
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
fn target_of(v: &Value) -> Option<Target> {
    let a = v.as_array()?;
    Some(Target { x: f(&a[0]), y: f(&a[1]), slow: a[2].as_bool().unwrap(), direct: a[3].as_bool().unwrap(), l: (!a[4].is_null()).then(|| f(&a[4])), lined: a[5].as_bool().unwrap(), uid: 0 })
}
fn target_same(v: &Value, t: &Option<Target>) -> bool {
    match (target_of(v), t) {
        (None, None) => true,
        (Some(a), Some(b)) => same(a.x, b.x) && same(a.y, b.y) && a.slow == b.slow && a.direct == b.direct && a.lined == b.lined && a.l.map(f64::to_bits) == b.l.map(f64::to_bits),
        _ => false,
    }
}
/// a bot with the dumped fields
fn bot_from(st: &Value) -> Bot {
    let mut b = Bot::new(st["level"].as_str().and_then(Level::parse).unwrap_or(Level::Expert));
    b.safe_until = f(&st["safeUntil"]) as i64;
    b.job = job_of(&st["job"]);
    b.noise_x = f(&st["noise"][0]);
    b.noise_y = f(&st["noise"][1]);
    b.hover = st["hover"].as_array().map(|h| Xy { x: f(&h[0]), y: f(&h[1]) });
    b.hover_at = f(&st["hoverAt"]) as i64;
    b.guard_plan = st["guardPlan"].as_array().map(|g| GuardPlan { orb: f(&g[0]) as usize, fi: f(&g[1]) as usize, ux: f(&g[2]), uy: f(&g[3]), until: f(&g[4]) as i64 });
    b.clear_plan = st["clearPlan"].as_array().map(|g| ClearPlan { fi: f(&g[0]) as usize, ux: f(&g[1]), uy: f(&g[2]), until: f(&g[3]) as i64 });
    b.grab_wait = f(&st["grabWait"]);
    b.waited = f(&st["waited"]);
    b.ret_at = f(&st["retAt"]) as i64;
    let ng = f(&st["noGrab"]);
    b.no_grab = (ng >= 0.0).then_some(ng as usize);
    b.shot = shot_of(&st["shot"]);
    b.shot_keys = st["shotKeys"].as_i64().unwrap_or(0);
    b.shot_at = st["shotAt"].as_i64().unwrap_or(0);
    b.shot_target = target_of(&st["shotTarget"]);
    b.shot_next = st["shotNext"].as_i64().unwrap_or(0);
    b.cut_at = st["cutAt"].as_array().map(|a| (f(&a[0]), f(&a[1]), a[2].as_i64().unwrap()));
    b
}
/// the fields the plays write, as the dump has them, against the bot's: the names that differ
fn after_diff(a: &Value, b: &Bot) -> Vec<&'static str> {
    let mut d = vec![];
    let hover_ok = match (a["hover"].as_array(), b.hover) {
        (None, None) => true,
        (Some(h), Some(x)) => same(f(&h[0]), x.x) && same(f(&h[1]), x.y),
        _ => false,
    };
    if !hover_ok || f(&a["hoverAt"]) as i64 != b.hover_at {
        d.push("hover");
    }
    let gp = a["guardPlan"].as_array().map(|g| GuardPlan { orb: f(&g[0]) as usize, fi: f(&g[1]) as usize, ux: f(&g[2]), uy: f(&g[3]), until: f(&g[4]) as i64 });
    if gp != b.guard_plan {
        d.push("guardPlan");
    }
    let cp = a["clearPlan"].as_array().map(|g| ClearPlan { fi: f(&g[0]) as usize, ux: f(&g[1]), uy: f(&g[2]), until: f(&g[3]) as i64 });
    if cp != b.clear_plan {
        d.push("clearPlan");
    }
    if !same(f(&a["grabWait"]), b.grab_wait) {
        d.push("grabWait");
    }
    if !same(f(&a["waited"]), b.waited) {
        d.push("waited");
    }
    if f(&a["noGrab"]) as i64 != b.no_grab.map_or(-1, |g| g as i64) {
        d.push("noGrab");
    }
    let shot_ok = match (shot_of(&a["shot"]), &b.shot) {
        (None, None) => true,
        (Some(x), Some(y)) => x.pi == y.pi && same(x.a, y.a) && x.kind == y.kind && x.until == y.until && x.fly == y.fly && x.lined == y.lined && x.round == y.round && x.go == y.go,
        _ => false,
    };
    if !shot_ok || a["shotKeys"].as_i64().unwrap_or(0) != b.shot_keys || a["shotAt"].as_i64().unwrap_or(0) != b.shot_at || !target_same(&a["shotTarget"], &b.shot_target) || a["shotNext"].as_i64().unwrap_or(0) != b.shot_next {
        d.push("shot");
    }
    d
}

pub fn run(paths: &[String]) {
    let mut by: std::collections::BTreeMap<String, (u64, u64, u64)> = Default::default();
    let (mut games, mut off, mut drew) = (0u64, 0u64, 0u64);
    let mut first: Vec<String> = vec![];
    for c in COV.iter() {
        c.store(0, Ordering::Relaxed);
    }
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
                let books = &mut world.books;
                if here.iter().any(|l| l["k"] == "seen") {
                    let mut rng = Rng::new(12345);
                    let mut cx = Ctx { room, data: &mut *data, books: &mut *books, rng: &mut rng, bots: &[], bots_after: &[] };
                    super::seen::place_see(&mut cx);
                }
                for c in here.iter().filter(|l| l["k"] == "call") {
                    let me = c["me"].as_u64().unwrap() as usize;
                    let m = &room.map;
                    for k in c["fk"].as_array().unwrap() {
                        let k = k.as_i64().unwrap();
                        if k >= 0 {
                            data.field_to(m, (k % m.w as i64) as f64 + 0.5, (k / m.w as i64) as f64 + 0.5, None);
                        } else {
                            data.field_to_zone(m, (-1 - k) as u8);
                        }
                    }
                    let mut others: Vec<(u8, Bot)> = vec![];
                    for pb in c["pubs"].as_array().unwrap() {
                        let id = pb[0].as_u64().unwrap() as u8;
                        let mut ob = Bot::new(pb[1].as_str().and_then(Level::parse).unwrap_or(Level::Expert));
                        ob.safe_until = f(&pb[2]) as i64;
                        ob.job = job_of(&pb[3]);
                        let slot = f(&pb[4]) as i64;
                        ob.cut_at = pb[5].as_array().map(|a| (f(&a[0]), f(&a[1]), a[2].as_i64().unwrap()));
                        books.w2.note(id, BotPub { chase_slot: (slot >= 0).then_some(slot as i32), cut_at: ob.cut_at, ..BotPub::default() });
                        others.push((id, ob));
                    }
                    let mut bot = bot_from(&c["before"]);
                    let mut rng = Rng::new(777);
                    let mut cx = Ctx { room, data: &mut *data, books: &mut *books, rng: &mut rng, bots: &others, bots_after: &[] };
                    let a = &c["args"];
                    let name = c["fn"].as_str().unwrap().to_string();
                    let ix = |v: &Value| v.as_u64().unwrap() as usize;
                    let list = |v: &Value| v.as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as usize).collect::<Vec<usize>>();
                    // a field argument: null, our flag's field ('mine'), or its values
                    let field_arg = |cx: &mut Ctx, v: &Value, mine: usize| -> Option<super::map::Field> {
                        match v {
                            Value::Null => None,
                            Value::String(s) if s == "mine" => {
                                let f = &cx.room.map.features[mine];
                                cx.data.field_to(&cx.room.map, f.cx, f.cy, None)
                            }
                            Value::String(s) => Some(super::map_check::f32s_pub(s).into()),
                            _ => None,
                        }
                    };
                    let res: Option<Target> = match name.as_str() {
                        "puClaim" => {
                            let o = &a[4];
                            let opt = if o.is_null() { PuOpt::default() } else { PuOpt { worth: (!o[0].is_null()).then(|| f(&o[0])), max_d: (!o[1].is_null()).then(|| f(&o[1])), safe: o[2].as_bool().unwrap(), chase: o[3].as_bool().unwrap() } };
                            let via = a[2].as_array().map(|v| (f(&v[0]), f(&v[1])));
                            let back = a[3].as_array().map(|v| ((f(&v[0]), f(&v[1])), f(&v[2])));
                            bot.pu_claim(&mut cx, me, &skill_of(&a[0]), f(&a[1]), via, back, opt)
                        }
                        "puGuard" => bot.pu_guard(&mut cx, me, ix(&a[0])),
                        "attack" => Some(bot.attack(&mut cx, me, &skill_of(&a[0]), &job_of(&a[1]).unwrap(), ix(&a[2]), &list(&a[3]))),
                        "grabSafety" => bot.grab_safety(&mut cx, me, &skill_of(&a[0]), &job_of(&a[1]).unwrap(), ix(&a[2]), &list(&a[3])),
                        "defend" => {
                            let dm = field_arg(&mut cx, &a[5], ix(&a[2]));
                            Some(bot.defend(&mut cx, me, &skill_of(&a[0]), &job_of(&a[1]).unwrap(), ix(&a[2]), ix(&a[3]), &list(&a[4]), dm.as_ref()))
                        }
                        "padBlock" => bot.pad_block(&mut cx, me, ix(&a[0]), &list(&a[1])),
                        "clearTarget" => {
                            let dm = field_arg(&mut cx, &a[1], ix(&a[0]));
                            bot.clear_target(&mut cx, me, ix(&a[0]), dm.as_ref(), a[2].as_bool().unwrap())
                        }
                        "escortFor" => {
                            let dm = field_arg(&mut cx, &a[4], ix(&a[5])).expect("escortFor's field");
                            Some(bot.escort_for(&mut cx, me, &skill_of(&a[0]), &job_of(&a[1]).unwrap(), ix(&a[2]), &list(&a[3]), &dm, ix(&a[5])))
                        }
                        _ => None,
                    };
                    let res_ok = target_same(&c["res"], &res);
                    let wrong = after_diff(&c["after"], &bot);
                    let id_ok = room.players.get(me).map(|p| p.id as u64) == c["id"].as_u64();
                    let e = by.entry(name.clone()).or_default();
                    e.0 += 1;
                    if c["drawn"].as_u64().unwrap_or(0) > 0 {
                        e.2 += 1;
                        drew += 1;
                    }
                    if !(res_ok && wrong.is_empty() && id_ok) {
                        e.1 += 1;
                        if first.len() < 12 {
                            first.push(format!("{game} msg {mi} {name} bot {}: answer {res_ok} fields {wrong:?} id {id_ok}: TS {} / Rust {:?}", c["id"], c["res"], res.map(|t| (t.x, t.y, t.slow, t.direct, t.l, t.lined))));
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    let (n, bad) = by.values().fold((0, 0), |a, b| (a.0 + b.0, a.1 + b.1));
    println!("BRAIN_PLAYS games {games} calls {n} different {bad} (and {off} in games the Rust brain hands back; {drew} calls drew a random)");
    for (k, (n, b, _)) in &by {
        println!("  {k:<12} {n:>8} calls {b:>5} different");
    }
    let unreached: Vec<&str> = COV_NAMES.iter().enumerate().filter(|(i, _)| COV[*i].load(Ordering::Relaxed) == 0).map(|(_, n)| *n).collect();
    println!("  branches reached {} of {}; not reached: {}", COV_NAMES.len() - unreached.len(), COV_NAMES.len(), if unreached.is_empty() { "none".into() } else { unreached.join(", ") });
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 || drew > 0 {
        std::process::exit(1);
    }
}
