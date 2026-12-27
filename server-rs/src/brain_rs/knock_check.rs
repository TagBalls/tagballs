//! A check for s2_knock.rs call for call: `tb-rooms brain-knock <log.jsonl>...`
//! replays each recorded game the log names (server-rs/tools/brain-knock-dump.ts) into the brain's world (world.rs:
//! rosters and the states' balls) and plays Knockout's part as BrainWorld does: the mode's block into the mirror
//! (Knock::brain_in), the countdown's end (start), the abilities, the end hold, and every bot's Knockout.botKeys. Each
//! call starts from the brain random's state the TypeScript call started from (so the ctf decide's countdown draws need
//! not be here) and is compared: its answer (none while the game isn't counting), the aim, the bot's KnockKit memory,
//! the random's state after and the draws. Then every state's whole answer (keys, and the aims on the tail) is compared
//! with the TypeScript brain's bytes; a bot whose think the TypeScript answered other than its botKeys is counted apart.
use std::collections::HashMap;

use serde_json::Value;

use super::rng::{Rng, REC_SEED};
use super::bot::Ctx;
use super::s2_knock::{encode_with_aims, is_knock, BotSt};
use super::s2b::{after_think, aim_after, knock_keys};
use super::world::{decode_state, World};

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
    a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0) || (a.is_nan() && b.is_nan())
}
/// the bot's KnockKit memory against the logged one (brain-knock-dump.ts stOf); the first field that differs
fn st_diff(v: &Value, s: &BotSt) -> Option<&'static str> {
    let a = v.as_array()?;
    let ints: [(usize, i64, &'static str); 13] = [(0, s.keys, "keys"), (1, s.until, "until"), (2, s.draw, "draw"), (3, s.draw_to, "drawTo"), (4, s.rest, "rest"), (5, s.rope, "rope"), (7, s.charge, "charge"), (8, s.foe, "foe"), (9, s.x_at, "xAt"), (11, s.x_from, "xFrom"), (14, s.p_at, "pAt"), (15, s.d_until, "dUntil"), (0, s.keys, "keys")];
    for (i, x, name) in ints {
        if f(&a[i]) != x as f64 {
            return Some(name);
        }
    }
    for (i, x, name) in [(6, s.aim, "aim"), (10, s.x_aim, "xAim"), (12, s.px, "px"), (13, s.py, "py")] {
        if !same(f(&a[i]), x) {
            return Some(name);
        }
    }
    let path: Option<Vec<(f64, f64)>> = a[16].as_array().map(|p| p.iter().map(|q| (f(&q[0]), f(&q[1]))).collect());
    if path.as_ref().map(|p| p.len()) != s.path.as_ref().map(|p| p.len()) || path.iter().flatten().zip(s.path.iter().flatten()).any(|(x, y)| !same(x.0, y.0) || !same(x.1, y.1)) {
        return Some("path");
    }
    let mut bad: Vec<String> = s.bad.iter().map(|(x, y)| format!("{x},{y}")).collect();
    bad.sort();
    let tb: Vec<String> = a[17].as_array().map_or(vec![], |l| l.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect());
    if bad != tb {
        return Some("bad");
    }
    match (a[18].as_array(), s.leap.as_ref()) {
        (None, None) => {}
        (Some(l), Some(p)) => {
            let r = [p.rx, p.ry, p.bx, p.by, p.to as f64, p.go as f64, p.until as f64];
            if l.iter().zip(r).any(|(x, y)| !same(f(x), y)) {
                return Some("leap");
            }
        }
        _ => return Some("leap"),
    }
    None
}

#[derive(Default)]
struct Tally {
    calls: u64,
    counted: u64,
    bad_calls: u64,
    states: u64,
    bad_states: u64,
    other_think: u64,
    missing: u64,
    aims: u64,
    items: u64,
}

thread_local! {
    /// BRAIN_KNOCK_ITEMS=1: also games on other maps with item pads (the item keys only; their thinks are the TS's)
    static ITEMS_TOO: bool = std::env::var("BRAIN_KNOCK_ITEMS").is_ok();
}

pub fn run(paths: &[String]) {
    let mut all = Tally::default();
    let mut games = 0;
    let mut starts_all = 0u64;
    for path in paths {
        let text = std::fs::read_to_string(path).expect("log");
        // the log by game: calls by (msg, id), thinks by (msg, id), answers by msg
        let mut cur: Option<(String, HashMap<(u64, u8), Value>, HashMap<(u64, u8), i64>, HashMap<u64, Value>)> = None;
        let mut per_game = vec![];
        for line in text.lines() {
            let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
            match v["k"].as_str() {
                Some("game") => {
                    if let Some(g) = cur.take() {
                        per_game.push(g);
                    }
                    cur = Some((v["path"].as_str().unwrap_or("").to_string(), HashMap::new(), HashMap::new(), HashMap::new()));
                }
                Some("call") => {
                    let g = cur.as_mut().unwrap();
                    g.1.insert((v["msg"].as_u64().unwrap(), v["id"].as_u64().unwrap() as u8), v);
                }
                Some("think") => {
                    let g = cur.as_mut().unwrap();
                    g.2.insert((v["msg"].as_u64().unwrap(), v["id"].as_u64().unwrap() as u8), v["keys"].as_i64().unwrap_or(0));
                }
                Some("ans") => {
                    let g = cur.as_mut().unwrap();
                    g.3.insert(v["msg"].as_u64().unwrap(), v);
                }
                _ => {}
            }
        }
        if let Some(g) = cur.take() {
            per_game.push(g);
        }
        for (game, calls, thinks, answers) in per_game {
            games += 1;
            let mut t = Tally::default();
            let mut first = String::new();
            let mut w = World::new(REC_SEED);
            w.rng = Rng::new(REC_SEED);
            let mut starts_seen = 0u64;
            let mut knock_map = false;
            let mut flag_map = false;
            let mut map_id = String::new();
            let mut unplayed = String::new();
            for (msg, (kind, d)) in read_msgs(&game).into_iter().enumerate() {
                let msg = msg as u64;
                if kind == 2 {
                    w.on_message(true, &d);
                    // (the world's own thinks off: every bot's call is made here, from the logged random state; the
                    // world's hooks still read each state into its Books.s2b, which the calls here use)
                    w.ok = false;
                    if let Some(room) = w.room.as_ref() {
                        if room.map.id != map_id {
                            map_id = room.map.id.clone();
                            // (Books go with the map: world.rs roster)
                            starts_seen = 0;
                            let def = &room.map.def;
                            let flat = def["gravity"].as_f64().unwrap_or(0.0) == 0.0 && def["layers"].as_array().map_or(true, |l| l.is_empty());
                            knock_map = (is_knock(def) && flat) || ITEMS_TOO.with(|x| *x);
                            flag_map = matches!(def["mode"].as_str().unwrap_or("ctf"), "ctf" | "nf");
                            if is_knock(def) && !flat {
                                unplayed = format!(" (map {} not played: gravity or layers)", room.map.id);
                            }
                        }
                    }
                    continue;
                }
                let Some(s) = decode_state(&d) else { continue };
                w.on_message(false, &d);
                t.states += 1;
                let Some(want) = answers.get(&msg) else { continue };
                if !knock_map {
                    continue;
                }
                // (the world's hooks read the state into its Books.s2b: s2::on_state, s2b::state_in)
                let mut knock = std::mem::take(&mut w.books.s2b);
                let now = knock.knock.as_ref().map_or(0, |k| k.start_respawns);
                starts_all += now - starts_seen;
                starts_seen = now;
                let held = knock.held;
                let room = w.room.as_ref().unwrap();
                let mut keys: Vec<(u8, u32)> = vec![];
                let mut aims: Vec<(u8, u32)> = vec![];
                for i in 0..room.players.len() {
                    let p = &room.players[i];
                    if !p.is_bot() || p.team == 0 {
                        continue;
                    }
                    let live = p.alive && p.body.is_some() && !held;
                    let mut kk = 0i64;
                    if live {
                        let id = p.id;
                        let call = if knock.knock.is_some() { calls.get(&(msg, id)) } else { None };
                        if let Some(c) = call {
                            w.rng.seed = c["s0"].as_u64().unwrap() as u32;
                        } else if knock.knock.is_some() {
                            t.missing += 1;
                        }
                        let d0 = w.rng.draws;
                        let sk = *w.bots.iter().find(|b| b.0 == id).map(|b| b.1.skill(room)).unwrap_or(&super::bot::SKILL_EXPERT);
                        let r = knock_keys(&mut knock, room, &mut w.rng, i, &sk);
                        if let (Some(c), Some(k)) = (call, knock.knock.as_ref()) {
                            t.calls += 1;
                            if r.is_some() {
                                t.counted += 1;
                            }
                            let res = c["res"].as_i64();
                            let mut why = String::new();
                            if res != r {
                                why = format!("answer rs {r:?} ts {res:?}");
                            } else if c["aim"].as_u64().unwrap_or(0) as u32 != k.aim_of(id) {
                                why = format!("aim rs {} ts {}", k.aim_of(id), c["aim"]);
                            } else if w.rng.seed != c["s1"].as_u64().unwrap() as u32 || w.rng.draws - d0 != c["n"].as_u64().unwrap() {
                                why = format!("random: rs {} draws, ts {}", w.rng.draws - d0, c["n"]);
                            } else if let Some(st) = k.bots.iter().find(|b| b.0 == id).map(|b| &b.1) {
                                if let Some(fd) = st_diff(&c["st"], st) {
                                    why = format!("kit memory {fd}: ts {}", c["st"]);
                                }
                            } else if !c["st"].is_null() {
                                why = "kit memory missing".into();
                            }
                            if !why.is_empty() {
                                t.bad_calls += 1;
                                if first.is_empty() {
                                    first = format!("msg {msg} tick {} bot {id}: {why}", s.tick);
                                }
                            }
                        }
                        kk = r.unwrap_or(0);
                        // (the think's other parts: the TypeScript's think answered this; counted when it isn't botKeys's)
                        if let Some(&tk) = thinks.get(&(msg, id)) {
                            if call.is_none() {
                                kk = tk;
                            } else if Some(tk) != call.and_then(|c| c["res"].as_i64()).or(Some(0)) {
                                t.other_think += 1;
                                kk = tk;
                            }
                        }
                    }
                    // (item pads: the bot's item keys after its think, as BrainWorld adds them; decide's placeSee first)
                    if live && (knock.items.json.is_some() || knock.abil.cfg.is_some()) {
                        let lv = w.bots.iter().find(|b| b.0 == p.id).map_or(super::world::Level::Expert, |b| b.1.level);
                        let mut cx = Ctx { room, data: w.data.as_mut().unwrap(), books: &mut w.books, rng: &mut w.rng, bots: &w.bots, bots_after: &[] };
                        super::seen::place_see(&mut cx);
                        let k2 = after_think(&mut knock, &mut cx, i, kk, lv);
                        if k2 != kk {
                            t.items += 1;
                        }
                        kk = k2;
                    }
                    keys.push((p.id, kk as u32));
                    if live {
                        let a = aim_after(&knock, room, i);
                        if a != 0 {
                            aims.push((p.id, a));
                        }
                    }
                }
                t.aims += aims.len() as u64;
                let ours = encode_with_aims(s.tick, &keys, &aims);
                let mut hex: String = ours.iter().map(|x| format!("{x:02x}")).collect();
                // (another mode's game, for its item keys: the keys alone, its tail is that mode's)
                let mut theirs = want["hex"].as_str().unwrap_or("").to_string();
                if knock.knock.is_none() && !flag_map {
                    let n = (6 + 3 * keys.len()) * 2;
                    hex.truncate(n);
                    theirs.truncate(n);
                }
                if theirs != hex {
                    t.bad_states += 1;
                    if first.is_empty() {
                        first = format!("msg {msg} tick {}: answer rs {hex} ts {}", s.tick, want["hex"]);
                    }
                }
                if let Some(s1) = want["s1"].as_u64() {
                    w.rng.seed = s1 as u32;
                }
                w.books.s2b = knock;
            }
            println!(
                "{} {game} states {} calls {} counting {} callsDiffer {} answersDiffer {} missing {} thinkNotBotKeys {} aims {} itemOrAbilityKeys {}{}{}",
                if t.bad_calls + t.bad_states + t.missing == 0 { "same" } else { "DIFF" },
                t.states, t.calls, t.counted, t.bad_calls, t.bad_states, t.missing, t.other_think, t.aims, t.items, unplayed,
                if first.is_empty() { String::new() } else { format!(" first {}", &first[..first.len().min(400)]) }
            );
            all.states += t.states;
            all.calls += t.calls;
            all.counted += t.counted;
            all.bad_calls += t.bad_calls;
            all.bad_states += t.bad_states;
            all.missing += t.missing;
            all.other_think += t.other_think;
            all.aims += t.aims;
            all.items += t.items;
        }
    }
    let c = super::s2_knock::take_cov();
    let line: Vec<String> = super::s2_knock::COV_NAMES.iter().zip(c).map(|(n, k)| format!("{n} {k}")).collect();
    println!("BRANCHES {}", line.join(", "));
    println!(
        "BRAIN_KNOCK games {games} states {} calls {} counting {} callsDiffer {} answersDiffer {} missing {} thinkNotBotKeys {} aims {} itemOrAbilityKeys {} startRespawns {starts_all}",
        all.states, all.calls, all.counted, all.bad_calls, all.bad_states, all.missing, all.other_think, all.aims, all.items
    );
}
