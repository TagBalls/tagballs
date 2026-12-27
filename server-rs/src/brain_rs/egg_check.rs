//! A check for s2_egg.rs: `tb-rooms brain-egg <log.jsonl>...` replays each recorded game the log names into the brain's
//! world (world.rs: the copy's balls as each state message leaves them, on an Eggball map too, which plays() hands
//! back) and, at every message where the TypeScript brain called eggBot.ts eggTarget or eggBotThrow
//! (server-rs/tools/brain-egg-dump.ts logs each call: its arguments, the egg as the copy had it, every ball's bot role,
//! eggBot.ts's caches before and after), decodes the egg from that state message here, sets the caches as they were,
//! makes the same call and compares the answer and the caches after. placeSee is noted where the TypeScript noted it.
use serde_json::Value;

use super::bot::{Ctx, Role};
use super::rng::Rng;
use super::s2_egg::{egg_block, egg_bot_throw, egg_target};
use super::world::World;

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
fn role_of(v: &Value) -> Option<Role> {
    match v.as_str() {
        Some("defense") => Some(Role::Defense),
        Some(_) => Some(Role::Offense),
        None => None,
    }
}
/// the eggBot.ts caches as the log has them, for ball `id`
fn set_caches(b: &mut super::s2_egg::EggBooks, c: &Value, id: u8) {
    b.held = c["held"].as_array().map(|a| (a[0].as_i64().unwrap(), [f(&a[1]), f(&a[2]), f(&a[3])]));
    b.lines = c["lines"].as_array().map(|a| (a[0].as_i64().unwrap(), a[1].as_u64().unwrap() as u8, a[2].as_array().unwrap().iter().map(|k| k.as_i64().unwrap()).collect()));
    b.step.retain(|e| e.0 != id);
    if let Some(a) = c["step"].as_array() {
        b.step.push((id, (a[0].as_i64().unwrap(), a[1].as_array().map(|p| (f(&p[0]), f(&p[1]))))));
    }
    b.hold.retain(|e| e.0 != id);
    if let Some(a) = c["hold"].as_array() {
        b.hold.push((id, (a[0].as_i64().unwrap(), a[1].as_i64().unwrap())));
    }
    b.tile.retain(|e| e.0 != id);
    if let Some(k) = c["tile"].as_i64() {
        b.tile.push((id, k));
    }
    b.looked.retain(|e| e.0 != id);
    if let Some(k) = c["looked"].as_i64() {
        b.looked.push((id, k));
    }
}
/// the caches here as the log writes them, for ball `id`
fn caches_json(b: &super::s2_egg::EggBooks, id: u8) -> Value {
    let get = |v: &Vec<(u8, i64)>| v.iter().find(|e| e.0 == id).map(|e| e.1);
    serde_json::json!({
        "held": b.held.map(|h| vec![h.0 as f64, h.1[0], h.1[1], h.1[2]]),
        "lines": b.lines.as_ref().map(|l| serde_json::json!([l.0, l.1, l.2])),
        "step": b.step.iter().find(|e| e.0 == id).map(|e| serde_json::json!([e.1 .0, e.1 .1.map(|p| vec![p.0, p.1])])),
        "hold": b.hold.iter().find(|e| e.0 == id).map(|e| vec![e.1 .0, e.1 .1]),
        "tile": get(&b.tile),
        "looked": get(&b.looked),
    })
}
/// two logged values the same, numbers by their bits
fn json_same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => same(x.as_f64().unwrap(), y.as_f64().unwrap()),
        (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| json_same(p, q)),
        (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).is_some_and(|w| json_same(v, w))),
        _ => a == b,
    }
}

pub fn run(paths: &[String]) {
    let mut by: std::collections::BTreeMap<String, (u64, u64)> = Default::default();
    let mut why: std::collections::BTreeMap<String, u64> = Default::default();
    let (mut games, mut passes, mut targets, mut off) = (0u64, 0u64, 0u64, 0u64);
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
                let (Some(room), Some(data)) = (world.room.as_ref(), world.data.as_mut()) else { continue };
                let mut rng = Rng::new(12345);
                let mut cx = Ctx { room, data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                if here.iter().any(|l| l["k"] == "seen") {
                    super::seen::place_see(&mut cx);
                }
                let egg = if *kind == 3 { egg_block(d) } else { None };
                // (an Eggball map this port doesn't build the walls of: counted apart, not compared)
                if !super::s2_egg::egg_map_ok(&cx.room.map.def) {
                    off += here.iter().filter(|l| l["k"] == "call").count() as u64;
                    continue;
                }
                for c in here.iter().filter(|l| l["k"] == "call") {
                    let me = c["me"].as_u64().unwrap() as usize;
                    let id = c["id"].as_u64().unwrap() as u8;
                    cx.books.egg.egg = egg;
                    set_caches(&mut cx.books.egg, &c["before"], id);
                    let roles: Vec<(u8, Option<Role>)> = c["roles"].as_array().unwrap().iter().map(|r| (r[0].as_u64().unwrap() as u8, role_of(&r[1]))).collect();
                    let rf = |id: u8| roles.iter().find(|r| r.0 == id).and_then(|r| r.1);
                    let name = c["fn"].as_str().unwrap().to_string();
                    // (the egg decoded here against the copy's egg in the log: phase, holder, thrower, clocks, kick, place)
                    let eg = &c["egg"];
                    let egg_ok = match (egg, eg.as_array()) {
                        (Some(e), Some(a)) => {
                            let ph = ["play", "goal", "kickoff"][e.phase as usize];
                            a[0].as_str() == Some(ph) && a[1].as_u64() == Some(e.holder as u64) && a[2].as_u64() == Some(e.thrower as u64) && a[3].as_i64() == Some(e.thrown_at) && a[4].as_i64() == Some(e.until) && a[5].as_u64() == Some(e.kick as u64) && a[6].as_bool() == Some(e.active) && same(f(&a[7]), e.x) && same(f(&a[8]), e.y) && same(f(&a[9]), e.vx) && same(f(&a[10]), e.vy)
                        }
                        (None, None) => true,
                        _ => false,
                    };
                    let tick_ok = c["tick"].as_i64() == Some(cx.room.tick);
                    let id_ok = cx.room.players.get(me).map(|p| p.id) == Some(id);
                    let res_ok = match name.as_str() {
                        "eggTarget" => {
                            targets += 1;
                            let r = egg_target(&mut cx, me, role_of(&c["role"]).unwrap_or(Role::Offense), &rf);
                            match (c["res"].as_array(), r) {
                                (None, None) => true,
                                (Some(a), Some(t)) => same(f(&a[0]), t.x) && same(f(&a[1]), t.y) && a[2].as_bool() == Some(t.slow),
                                _ => false,
                            }
                        }
                        "eggBotThrow" => {
                            let r = egg_bot_throw(&mut cx, me, c["tac"].as_i64().unwrap_or(0) as i32, &rf);
                            passes += r.is_some() as u64;
                            match (c["res"].as_array(), r) {
                                (None, None) => true,
                                (Some(a), Some(d)) => same(f(&a[0]), d.0) && same(f(&a[1]), d.1),
                                _ => false,
                            }
                        }
                        _ => true,
                    };
                    let after_ok = json_same(&caches_json(&cx.books.egg, id), &c["after"]);
                    let checks = [("egg", egg_ok), ("tick", tick_ok), ("id", id_ok), ("answer", res_ok), ("caches", after_ok)];
                    let wrong: Vec<&str> = checks.iter().filter(|c| !c.1).map(|c| c.0).collect();
                    let e = by.entry(name.clone()).or_default();
                    e.0 += 1;
                    for w in &wrong {
                        *why.entry(format!("{name} {w}")).or_default() += 1;
                    }
                    if !wrong.is_empty() {
                        let d = &cx.room.map.def;
                        let feats: Vec<&str> = ["layers", "shapes", "drawn", "objects", "traps", "contraptions", "props", "balls", "terrain", "gravity", "items"].into_iter().filter(|k| !d[*k].is_null() && d[*k] != Value::Bool(false) && d[*k] != serde_json::json!([]) && d[*k] != serde_json::json!({}) && d[*k] != serde_json::json!(0)).collect();
                        *why.entry(format!("map {} [{}]", d["id"].as_str().unwrap_or("?"), feats.join(","))).or_default() += 1;
                        e.1 += 1;
                        if first.len() < 10 {
                            first.push(format!("{game} msg {mi} {name} bot {id}: {} (TS {} after {}; Rust after {})", wrong.join(" "), c["res"], c["after"], caches_json(&cx.books.egg, id)));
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
    println!("BRAIN_EGG games {games} calls {n} different {bad} (eggTarget {targets}, passes thrown {passes}; {off} calls on maps this port leaves to the network brain: layers, free objects, pieces, drawn walls, a ceiling, terrain)");
    for (k, (n, b)) in &by {
        println!("  {k:<12} {n:>8} calls {b:>5} different");
    }
    for (k, n) in &why {
        println!("  wrong: {k} {n}");
    }
    println!("  branches reached (Rust counts):");
    for (k, name) in super::s2_egg::COVER_NAMES.iter().enumerate() {
        println!("    {:<36} {}", name, super::s2_egg::COVER[k].load(std::sync::atomic::Ordering::Relaxed));
    }
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 {
        std::process::exit(1);
    }
}
