//! A check for M3's mini-games (s2_m3.rs: Knockout as a mini, Heavyweights, Skate rink): `tb-rooms brain-m3
//! <log.jsonl>...` replays each recorded game the log names into the brain's world (world.rs, with every scope 2 hook
//! as a room has them: nothing is set from the log) and notes every call of the game's botKeys the bots' thinks make
//! (s2_m3::mode_keys), then compares them message by message with the TypeScript's
//! (server-rs/tools/brain-m3-dump.ts logs each call of the copy's room.mode.botKeys): the same bots in the same order,
//! each with the same answer (undefined as null) and the same number of Math.random draws. A game the Rust brain
//! hands back (world::plays_any refuses it) is counted apart, but for Dungeon and Boss fight (not played yet: their
//! maps are scope 1's to open), whose mirror runs anyway: each logged botKeys and botTarget call is made on it
//! directly, in the log's order, and its answer compared (the strike and the aim draw nothing).
use serde_json::Value;

use super::world::World;

/// (one call as the log writes it: the bot's index in room.players, its id, the tick, the draws, the answer)
pub type Call = (usize, u8, i64, u64, Option<i64>);
thread_local! {
    static CALLS: std::cell::RefCell<Option<Vec<Call>>> = const { std::cell::RefCell::new(None) };
}
/// s2_m3::mode_keys notes each call here while a check runs
pub fn note(c: Call) {
    CALLS.with(|v| {
        if let Some(l) = v.borrow_mut().as_mut() {
            l.push(c);
        }
    });
}
fn take() -> Vec<Call> {
    CALLS.with(|v| v.borrow_mut().as_mut().map(std::mem::take).unwrap_or_default())
}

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

/// a logged number against ours: the same bits, or 0 and -0 (JSON writes -0 as 0)
fn same_num(v: &Value, b: f64) -> bool {
    v.as_f64().is_some_and(|a| a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0))
}
/// the log's lines of message `mi` from `at` on (botKeys and botTarget calls, in order)
fn lines_of<'a>(lines: &'a [Value], mi: u64, at: &mut usize) -> Vec<&'a Value> {
    let mut out = vec![];
    let mut k = *at;
    while k < lines.len() && lines[k]["k"] != "game" && lines[k]["msg"].as_u64() == Some(mi) {
        if lines[k]["k"] == "call" || lines[k]["k"] == "tgt" {
            out.push(&lines[k]);
        }
        k += 1;
    }
    *at = k;
    out
}

fn ts_call(v: &Value) -> Call {
    (v["me"].as_u64().unwrap_or(u64::MAX) as usize, v["id"].as_u64().unwrap_or(0) as u8, v["tick"].as_i64().unwrap_or(-1), v["d"].as_u64().unwrap_or(0), v["r"].as_i64())
}

pub fn run(paths: &[String]) {
    CALLS.with(|v| *v.borrow_mut() = Some(vec![]));
    let (mut games, mut calls, mut same, mut bad, mut apart, mut draws) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    let (mut dg_calls, mut dg_same, mut dg_bad) = (0u64, 0u64, 0u64);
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
            let mut world = World::new(super::rng::REC_SEED);
            let last_msg = lines[i..].iter().take_while(|l| l["k"] != "game").filter_map(|l| l["msg"].as_u64()).max();
            let mut game_bad = 0u64;
            let (mut dg_at, mut tgts) = (i, 0u64);
            take();
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if last_msg.is_none_or(|m| mi as u64 > m) {
                    break;
                }
                world.on_message(*kind == 2, d);
                let ours = take();
                let mut theirs: Vec<Call> = vec![];
                dg_at = i;
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    if lines[i]["k"] == "call" {
                        theirs.push(ts_call(&lines[i]));
                    }
                    if lines[i]["k"] == "tgt" {
                        tgts += 1;
                    }
                    i += 1;
                }
                if theirs.is_empty() && ours.is_empty() && tgts == 0 {
                    continue;
                }
                tgts = 0;
                // (a game the Rust brain doesn't play: its bots think on the network brain; Dungeon's mirror is asked directly)
                if !world.ok {
                    let room = world.room.as_ref();
                    let dg = room.is_some_and(|r| super::s2_mini_dg::is_dg(&r.map.def));
                    if !dg {
                        apart += theirs.len() as u64;
                        continue;
                    }
                    let room = room.unwrap();
                    let calls_here: Vec<&Value> = lines_of(&lines, mi as u64, &mut dg_at);
                    for c in calls_here {
                        let me = c["me"].as_u64().unwrap_or(u64::MAX) as usize;
                        if me >= room.players.len() {
                            dg_bad += 1;
                            continue;
                        }
                        dg_calls += 1;
                        let ok = if c["k"] == "call" {
                            let r = super::s2_m3::dg_keys(&mut world.books.s2.m3, room, me, world.books.s2.grav.of(room.players[me].id).g).flatten();
                            let ok = c["r"].as_i64() == r;
                            if !ok && first.len() < 16 {
                                first.push(format!("{game} msg {mi}: Dungeon botKeys TS {} Rust {r:?} (me {me})", c["r"]));
                            }
                            ok
                        } else {
                            let r = super::s2_m3::mode_aim(&world.books.s2.m3, room, me);
                            let ok = match (&c["r"], r) {
                                (Value::String(u), None) => u == "u",
                                (Value::Null, Some(None)) => true,
                                (Value::Array(a), Some(Some((x, y, d)))) => a.len() == 3 && same_num(&a[0], x) && same_num(&a[1], y) && a[2].as_bool() == Some(d),
                                _ => false,
                            };
                            if !ok && first.len() < 16 {
                                first.push(format!("{game} msg {mi}: Dungeon botTarget TS {} Rust {r:?} (me {me})", c["r"]));
                            }
                            ok
                        };
                        if ok {
                            dg_same += 1;
                        } else {
                            dg_bad += 1;
                            game_bad += 1;
                        }
                    }
                    continue;
                }
                calls += theirs.len() as u64;
                for k in 0..theirs.len().max(ours.len()) {
                    match (theirs.get(k), ours.get(k)) {
                        (Some(t), Some(o)) if t == o => {
                            same += 1;
                            draws += t.3;
                        }
                        (t, o) => {
                            bad += 1;
                            game_bad += 1;
                            if first.len() < 16 && game_bad <= 3 {
                                first.push(format!("{game} msg {mi}: TS {t:?} Rust {o:?} (me, id, tick, draws, keys)"));
                            }
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
            println!("{} {game} bad {game_bad}", if game_bad == 0 { "same" } else { "DIFF" });
        }
    }
    for f in &first {
        println!("  {f}");
    }
    let c = super::s2_m3::take_cov();
    let kc = super::s2_knock::take_cov();
    println!("branches reached (M3's games):");
    for (n, v) in super::s2_m3::COV_NAMES.iter().zip(c.iter()) {
        println!("  {v:>9} {n}");
    }
    println!("the Knockout kit's branches (s2_knock.rs, on the mini's games):");
    for (n, v) in super::s2_knock::COV_NAMES.iter().zip(kc.iter()) {
        println!("  {v:>9} {n}");
    }
    println!("BRAIN_M3 games {games} calls {calls} same {same} differ {bad} draws {draws} handed-back {apart}");
    println!("BRAIN_M3_DUNGEON calls {dg_calls} same {dg_same} differ {dg_bad} (botKeys and botTarget on the mirror, unwired)");
}
