//! A check for S2-C's ports before harness A can run them (decide is W1's): `tb-rooms brain-modes <log.jsonl>...`
//! replays each recorded game the log names into the brain's world (world.rs) and S2-C's mode mirror (s2_modes.rs
//! on_state: the mode block, the Rally ball, the countdown's end, the end hold) and, at every message where the
//! TypeScript brain called Infection's, Race's or Reach the goal's botTarget, Light trails' botKeys, pickTarget on a
//! Rally map or kickKeys (server-rs/tools/brain-modes-dump.ts logs each call), makes the same call here with the
//! random where the TypeScript's was, and compares the answer, the random after, the room's phase and what the mode
//! keeps (Infection's flee spot, Light trails' memo and trail points, the Rally ball, kickAt). The states where the
//! TypeScript's bots held still (the end hold) must be the ones on_state holds.
use serde_json::Value;

use super::bot::{Bot, Ctx, Role, Target};
use super::rng::Rng;
use super::s2_modes::{self, Kind, Modes};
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
fn phase_name(p: Phase) -> &'static str {
    match p {
        Phase::Warmup => "warmup",
        Phase::Countdown => "countdown",
        Phase::Playing => "playing",
        Phase::Overtime => "overtime",
        Phase::Ended => "ended",
    }
}
/// a logged target ('u': undefined, null, [x, y, slow, direct]) against a Rust answer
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
/// FNV-1a over 32-bit words, as brain-modes-dump.ts
fn fnv(h: u32, x: u32) -> u32 {
    (h ^ x).wrapping_mul(16777619)
}
fn pts_hash(m: &Modes) -> u32 {
    let mut h = 2166136261u32;
    if let Kind::Trails(t) = &m.kind {
        for (id, l) in &t.pts {
            h = fnv(h, *id as u32);
            h = fnv(h, l.len() as u32);
            for p in l {
                h = fnv(h, (p.x as f32).to_bits());
                h = fnv(h, (p.y as f32).to_bits());
                h = fnv(h, super::jsnum::i32of(p.t) as u32);
                h = fnv(h, p.brk as u32);
            }
        }
    }
    h
}

#[derive(Default)]
struct Count {
    calls: u64,
    bad: u64,
    /// on maps the Rust brain refuses for other reasons (objects, gravity, layers...: the copy's parse and spawns are
    /// not the TypeScript's there)
    off: u64,
    off_bad: u64,
}

pub fn run(paths: &[String]) {
    let names = ["infect", "race", "goal", "trails", "rally", "kick", "disc", "pass"];
    let mut cnt: Vec<Count> = names.iter().map(|_| Count::default()).collect();
    let (mut games, mut states, mut held_n, mut held_bad, mut off_calls, mut lent) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    // (what the calls covered)
    let mut cov: Vec<(&str, u64)> = vec![];
    let note = |cov: &mut Vec<(&str, u64)>, k: &'static str| match cov.iter_mut().find(|c| c.0 == k) {
        Some(c) => c.1 += 1,
        None => cov.push((k, 1)),
    };
    let mut first: Vec<String> = vec![];
    let mut off_first: Vec<String> = vec![];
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
            let mut md = Modes::default();
            let mut map_id = String::new();
            // (the map is one the Rust brain would take with its mode allowed: one floor, top-down, nothing it refuses)
            let mut shape_ok = false;
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if i >= lines.len() || lines[i]["k"] == "game" || lines[i]["k"] == "end" {
                    break;
                }
                world.on_message(*kind == 2, d);
                let mut held = false;
                if *kind == 2 {
                    let m: Value = serde_json::from_slice(d).unwrap_or(Value::Null);
                    let def = &m["map"];
                    if def.is_object() && (def["id"].as_str().unwrap_or("") != map_id || world.room.is_none()) {
                        map_id = def["id"].as_str().unwrap_or("").to_string();
                        let mut settings = m["settings"].clone();
                        if !settings.is_object() {
                            settings = serde_json::json!({});
                        }
                        md = Modes::new(&world.room.as_ref().unwrap().map, &settings);
                        let mut d2 = def.clone();
                        d2["mode"] = Value::from("ctf");
                        d2["goal"] = Value::Null;
                        // (the Rally ball's spot (Q) and the egg's (e) are the mode's own there, not a map ball)
                        let own = match def["mode"].as_str() {
                            Some("rally") => Some('Q'),
                            Some("egg") | Some("disc") => Some('e'),
                            _ => None,
                        };
                        if let (Some(c), Some(rows)) = (own, def["tiles"].as_array()) {
                            d2["tiles"] = Value::Array(rows.iter().map(|r| Value::from(r.as_str().unwrap_or("").replace(c, "."))).collect());
                        }
                        let levels: Vec<&str> = m["balls"].as_array().into_iter().flatten().filter_map(|b| b["bot"].as_str()).collect();
                        // (a map's shell (rounded outer walls) is not in view.rs's parse yet, though plays() lets it by)
                        shape_ok = super::world::plays(&d2, &settings, &levels) && def["shell"].is_null();
                    }
                } else if let Some(room) = world.room.as_mut() {
                    states += 1;
                    // (harness only: a ball the copy found no spawn for has no body in world.rs, so the state's place
                    // never reaches it; the TypeScript's copy always has one. On Reach the goal maps with one team's
                    // spawns, room.ts pickSpawn's goalOn fallback (everyone starts on the other team's spawns) is not in
                    // world.rs pick_spawn yet: lend such a ball a body where the state puts it)
                    if let Some(s) = super::world::decode_state(d) {
                        for b in &s.balls {
                            let Some(p) = room.players.iter_mut().find(|p| p.id == b.id) else { continue };
                            if p.team == 0 || p.body.is_some() {
                                continue;
                            }
                            lent += 1;
                            let pw = super::world::Power { team: p.team, scale: 1.0, density: 1.0, accel: 1.0, frozen: if b.fz != 0 { b.fz as f64 } else if b.bf != 0 { 1.0 } else { 0.0 }, stun: b.st as f64, action: b.flags & 8 != 0, ..Default::default() };
                            p.body = Some(super::world::Body { x: b.x as f64, y: b.y as f64, vx: b.vx as f64, vy: b.vy as f64, radius: room.phys.ball_radius, pw, floor: 0 });
                        }
                    }
                    let bl = s2_modes::blocks(d);
                    held = s2_modes::on_state(&mut md, room, &bl);
                    // (the egg as S2-A's hook keeps it: Books.s2.egg)
                    if let Some(e) = super::s2_egg::egg_block(d) {
                        world.books.egg.egg = Some(e);
                    }
                }
                let mut here: Vec<&Value> = vec![];
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["k"] != "end" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    here.push(&lines[i]);
                    i += 1;
                }
                if *kind == 3 {
                    if let Some(room) = world.room.as_ref() {
                        let could = room.players.iter().filter(|p| p.is_bot() && p.team != 0 && p.alive && p.body.is_some()).count();
                        let ts_held = here.iter().any(|l| l["k"] == "held");
                        held_n += ts_held as u64;
                        if ts_held != (held && could > 0) {
                            held_bad += 1;
                            if first.len() < 12 {
                                first.push(format!("{game} msg {mi} tick {}: held TS {ts_held} Rust {}", room.tick, held && could > 0));
                            }
                        }
                    }
                }
                let (Some(room), Some(data)) = (world.room.as_ref(), world.data.as_mut()) else { continue };
                let mut rng = Rng::new(0);
                // (placeSee noted this tick: every message where it did, calls or not, as the speeds it reads come
                // from the places it noted last)
                if here.iter().any(|l| l["k"] == "seen") {
                    let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                    super::seen::place_see(&mut cx);
                }
                if here.iter().all(|l| l["k"] != "call") {
                    continue;
                }
                for c in here.iter().filter(|l| l["k"] == "call") {
                    let me = c["me"].as_u64().unwrap() as usize;
                    let fname = c["fn"].as_str().unwrap();
                    let fi = names.iter().position(|n| *n == fname).unwrap();
                    if shape_ok {
                        cnt[fi].calls += 1;
                    } else {
                        cnt[fi].off += 1;
                        off_calls += 1;
                    }
                    let mut wrong: Vec<String> = vec![];
                    if room.players.get(me).map(|p| p.id as u64) != c["id"].as_u64() {
                        wrong.push("id".into());
                    }
                    if c["ph"].as_str() != Some(phase_name(room.phase)) {
                        wrong.push(format!("phase TS {} Rust {}", c["ph"], phase_name(room.phase)));
                    }
                    rng.seed = c["rng0"].as_u64().unwrap_or(0) as u32;
                    let id = room.players[me].id;
                    match fname {
                        "infect" | "race" | "goal" => {
                            let r = {
                                let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                                s2_modes::mode_aim(&mut cx, &mut md, me)
                            };
                            if !same_aim(&c["res"], &r) {
                                let kn = match &md.kind {
                                    Kind::None => "none",
                                    Kind::Hang => "hang",
                                    Kind::Infect(_) => "infect",
                                    Kind::Race(_) => "race",
                                    Kind::Goal(_) => "goal",
                                    Kind::Trails(_) => "trails",
                                };
                                wrong.push(format!("aim TS {} Rust {} (mode {kn}, body {})", c["res"], aim_text(&r), room.players[me].body.is_some()));
                            }
                            note(&mut cov, match (&r, fname) {
                                (None, _) => "aim undefined",
                                (Some(None), _) => "aim null",
                                (_, "infect") if room.players[me].team == 1 => "infect zombie chase",
                                (_, "infect") if c["rng0"] == c["rng1"] => "infect survivor keeps its spot",
                                (_, "infect") => "infect survivor new spot",
                                (_, "race") => "race line",
                                _ => "goal coin or box",
                            });
                            if fname == "infect" {
                                let fl = match &md.kind {
                                    Kind::Infect(m) => m.flee.iter().find(|e| e.0 == id).map(|e| e.1),
                                    _ => None,
                                };
                                let ok = match (c["flee"].as_array(), fl) {
                                    (None, None) => true,
                                    (Some(a), Some(fl)) => same(f(&a[0]), fl.x) && same(f(&a[1]), fl.y) && same(f(&a[2]), fl.until),
                                    _ => false,
                                };
                                if !ok {
                                    wrong.push(format!("flee TS {} Rust {fl:?}", c["flee"]));
                                }
                            }
                        }
                        "trails" => {
                            let h0 = pts_hash(&md);
                            if c["pts"].as_u64() != Some(h0 as u64) {
                                wrong.push("trail points before".into());
                            }
                            let r = {
                                let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                                match &mut md.kind {
                                    Kind::Trails(t) => t.bot_keys(&mut cx, me),
                                    _ => None,
                                }
                            };
                            let ok = match (&c["res"], r) {
                                (Value::String(s), None) => s == "u",
                                (v, Some(k)) => v.as_i64() == Some(k),
                                _ => false,
                            };
                            if !ok {
                                wrong.push(format!("keys TS {} Rust {r:?}", c["res"]));
                            }
                            let memo = match &md.kind {
                                Kind::Trails(t) => t.memo.iter().find(|e| e.0 == id).map(|e| e.1),
                                _ => None,
                            };
                            let mok = match (c["memo"].as_array(), memo) {
                                (None, None) => true,
                                (Some(a), Some(m)) => a[0].as_i64() == Some(m.0) && a[1].as_i64() == Some(m.1),
                                _ => false,
                            };
                            if !mok {
                                wrong.push(format!("memo TS {} Rust {memo:?}", c["memo"]));
                            }
                            note(&mut cov, if r.is_none() { "trails undefined" } else if c["rng0"] != c["rng1"] { "trails run ahead with noise" } else if r == Some(0) { "trails held (gap or before go)" } else { "trails keys" });
                        }
                        "rally" => {
                            // (the bots' roles as the TypeScript's had them; the thinking bot out of the list)
                            for r in c["roles"].as_array().into_iter().flatten() {
                                let rid = r[0].as_u64().unwrap() as u8;
                                let role = if r[1] == "defense" { Role::Defense } else { Role::Offense };
                                if let Some(b) = world.bots.iter_mut().find(|b| b.0 == rid) {
                                    b.1.role = role;
                                }
                            }
                            let bi = world.bots.iter().position(|b| b.0 == id);
                            let (bid, bot) = match bi {
                                Some(bi) => world.bots.remove(bi),
                                None => (id, Bot::new(room.players[me].level.unwrap_or(super::world::Level::Expert))),
                            };
                            let pk = c["puck"].as_array();
                            let pok = match (pk, md.puck) {
                                (Some(a), Some(p)) => same(f(&a[0]), p.x) && same(f(&a[1]), p.y) && same(f(&a[2]), p.vx) && same(f(&a[3]), p.vy),
                                (None, None) => true,
                                _ => false,
                            };
                            if !pok {
                                wrong.push(format!("puck TS {} Rust {:?}", c["puck"], md.puck));
                            }
                            let r = {
                                let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &world.bots, bots_after: &[] };
                                super::s2_rally::rally_target(&bot, &mut cx, &md, me)
                            };
                            let r2 = Some(r);
                            if !same_aim(&c["res"], &r2) {
                                wrong.push(format!("aim TS {} Rust {}", c["res"], aim_text(&r2)));
                            }
                            note(&mut cov, if bot.role == Role::Defense { "rally defense" } else if r2.as_ref().is_some_and(|t| t.as_ref().is_some_and(|t| t.slow)) { "rally spread wide" } else { "rally pusher" });
                            match bi {
                                Some(bi) => world.bots.insert(bi, (bid, bot)),
                                None => {}
                            }
                        }
                        "disc" | "pass" => {
                            // (the disc as the copy has it: S2-A's egg block and the disc block)
                            let e = &c["egg"];
                            let ok = match (world.books.egg.egg, md.disc) {
                                (Some(g), Some(dk)) => {
                                    let ph = match e[0].as_str() {
                                        Some("goal") => 1,
                                        Some("kickoff") => 2,
                                        _ => 0,
                                    };
                                    g.phase == ph && e[1].as_u64() == Some(g.holder as u64) && e[2].as_u64() == Some(dk.side as u64) && e[3].as_i64() == dk.stall && same(f(&e[4]), g.x) && same(f(&e[5]), g.y) && same(f(&e[6]), g.vx) && same(f(&e[7]), g.vy)
                                }
                                _ => e.is_null(),
                            };
                            if !ok {
                                wrong.push(format!("disc TS {e} Rust {:?} {:?}", world.books.egg.egg, md.disc));
                            }
                            if fname == "disc" {
                                let role = if c["role"] == "defense" { Role::Defense } else { Role::Offense };
                                let r = {
                                    let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                                    super::s2_disc::disc_target(&mut cx, &md, me, role)
                                };
                                let r2 = Some(r);
                                if !same_aim(&c["res"], &r2) {
                                    wrong.push(format!("aim TS {} Rust {}", c["res"], aim_text(&r2)));
                                }
                                note(&mut cov, if r2.as_ref().is_some_and(|t| t.is_none()) { "disc holder (null)" } else if r2.as_ref().is_some_and(|t| t.as_ref().is_some_and(|t| t.slow)) { "disc slow (after a goal, or loose and not ours)" } else { "disc spot" });
                            } else {
                                let r = {
                                    let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                                    super::s2_disc::disc_pass(&mut cx, &md, me)
                                };
                                let ok = match (c["res"].as_array(), r) {
                                    (None, None) => true,
                                    (Some(a), Some(d)) => same(f(&a[0]), d.0) && same(f(&a[1]), d.1),
                                    _ => false,
                                };
                                if !ok {
                                    wrong.push(format!("pass TS {} Rust {r:?}", c["res"]));
                                }
                                note(&mut cov, if r.is_some() { "disc pass thrown" } else { "disc pass waits" });
                            }
                        }
                        "kick" => {
                            let keys = c["keys"].as_i64().unwrap();
                            let ka = md.kick_at(id);
                            if c["kickAt"].as_i64() != ka {
                                wrong.push(format!("kickAt TS {} Rust {ka:?}", c["kickAt"]));
                            }
                            let r = {
                                let mut cx = Ctx { room, data: &mut *data, books: &mut world.books, rng: &mut rng, bots: &[], bots_after: &[] };
                                super::s2_rally::kick_keys(&mut cx, &md, me, keys)
                            };
                            if c["res"].as_i64() != Some(r) {
                                wrong.push(format!("kick TS {} Rust {r}", c["res"]));
                            }
                            note(&mut cov, if r == keys { "kick unchanged" } else if r & 16 != 0 { "kick pressed" } else { "kick let go" });
                        }
                        _ => {}
                    }
                    if fname != "kick" && fname != "disc" && fname != "pass" && c["rng1"].as_u64() != Some(rng.seed as u64) {
                        wrong.push(format!("random after TS {} Rust {}", c["rng1"], rng.seed));
                    }
                    if !wrong.is_empty() && !shape_ok {
                        cnt[fi].off_bad += 1;
                        if off_first.len() < 4 {
                            off_first.push(format!("{game} msg {mi} tick {} {fname} bot {id}: {}", room.tick, wrong.join("; ")));
                        }
                    } else if !wrong.is_empty() {
                        cnt[fi].bad += 1;
                        if first.len() < 12 {
                            first.push(format!("{game} msg {mi} tick {} {fname} bot {id}: {}", room.tick, wrong.join("; ")));
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    let (calls, bad, off_bad): (u64, u64, u64) = cnt.iter().fold((0, 0, 0), |a, c| (a.0 + c.calls, a.1 + c.bad, a.2 + c.off_bad));
    println!("BRAIN_MODES games {games} states {states} calls {calls} different {bad}; end holds {held_n} (wrong {held_bad}); and {off_calls} calls on maps the Rust brain refuses for other reasons, {off_bad} different there; {lent} bodies lent");
    for (n, c) in names.iter().zip(&cnt) {
        println!("  {n}: {} calls, {} different (refused maps: {} calls, {} different)", c.calls, c.bad, c.off, c.off_bad);
    }
    cov.sort_by(|a, b| a.0.cmp(b.0));
    println!("  covered: {}", cov.iter().map(|c| format!("{} {}", c.0, c.1)).collect::<Vec<_>>().join(", "));
    for l in &first {
        println!("  first: {l}");
    }
    for l in &off_first {
        println!("  first on a refused map: {l}");
    }
    if bad > 0 || held_bad > 0 {
        std::process::exit(1);
    }
}
