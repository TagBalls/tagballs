//! A check for s2_boostball.rs: `tb-rooms brain-bb <log.jsonl>...` replays each recorded game the log names into the
//! brain's world (world.rs: the copy's balls as each state message leaves them; the world's own bots and mirror run too,
//! with draws of their own) and keeps one Boostball mirror (s2_boostball::Bb) running through the whole game from the states' own
//! mode blocks: nothing is set from the log. At every state it works out which bots reach BotBrain.keys (alive, not held,
//! past the countdown and a kickoff's hold) and compares that with the bots the TypeScript called it for
//! (server-rs/tools/brain-bb-dump.ts logs each call), then for each call compares what the call reads (the level, the
//! mode's hold and goal, the big ball, the goals, the kickoff windows, the pads up, the seen balls, the bot's meter and
//! height, the field box, the copy's balls), makes the call with the TypeScript's own Math.random values (the count
//! must match), and compares the keys and the BotBrain's books after (which run here on their own from the start).
use serde_json::Value;

use super::s2_boostball::{blocks_at, is_bb, mode_json_in, Bb, COVER, COVER_NAMES};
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
/// a logged number against ours: the same bits, or 0 and -0 (JSON writes -0 as 0), or null for what JSON can't write
fn same(v: &Value, b: f64) -> bool {
    match v.as_f64() {
        Some(a) => a.to_bits() == b.to_bits() || (a == 0.0 && b == 0.0),
        None => v.is_null() && !b.is_finite(),
    }
}
fn same_vec(v: &Value, b: &[f64]) -> bool {
    v.as_array().is_some_and(|a| a.len() == b.len() && a.iter().zip(b).all(|(x, y)| same(x, *y)))
}
fn same_rows(v: &Value, rows: &[Vec<f64>]) -> bool {
    v.as_array().is_some_and(|a| a.len() == rows.len() && a.iter().zip(rows).all(|(x, y)| same_vec(x, y)))
}
/// the BotBrain's books for ball `id` as the log writes them
fn books(bb: &Bb, id: u8) -> (Option<Vec<f64>>, Vec<Vec<f64>>, Vec<Vec<f64>>, Vec<Vec<f64>>) {
    (
        bb.st.iter().find(|e| e.0 == id).map(|e| e.1.to_vec()),
        bb.attacker.iter().map(|e| vec![e.0 as f64, e.1 as f64]).collect(),
        bb.keeper.iter().map(|e| vec![e.0 as f64, e.1 as f64]).collect(),
        bb.kick_window.iter().map(|e| vec![e.0, e.1]).collect(),
    )
}
fn books_same(v: &Value, bb: &Bb, id: u8) -> bool {
    let (st, att, keep, kw) = books(bb, id);
    let st_ok = match (&st, v["st"].is_null()) {
        (None, true) => true,
        (Some(s), false) => same_vec(&v["st"], s),
        _ => false,
    };
    st_ok && same_rows(&v["att"], &att) && same_rows(&v["keep"], &keep) && same_rows(&v["kw"], &kw)
}
fn books_text(bb: &Bb, id: u8) -> String {
    format!("{:?}", books(bb, id))
}

pub fn run(paths: &[String]) {
    let mut why: std::collections::BTreeMap<String, u64> = Default::default();
    let (mut games, mut calls, mut bad, mut draws, mut states, mut gate_bad) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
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
            let mut bb: Option<Bb> = None;
            let mut map_id = String::new();
            // (the log's calls stop where the dump stopped: STATES)
            let last_msg = lines[i..].iter().take_while(|l| l["k"] != "game").filter_map(|l| l["msg"].as_u64()).max();
            for (mi, (kind, d)) in msgs.iter().enumerate() {
                if last_msg.is_none_or(|m| mi as u64 > m) {
                    break;
                }
                world.on_message(*kind == 2, d);
                let mut here: Vec<&Value> = vec![];
                while i < lines.len() && lines[i]["k"] != "game" && lines[i]["msg"].as_u64() == Some(mi as u64) {
                    here.push(&lines[i]);
                    i += 1;
                }
                if *kind != 3 {
                    continue;
                }
                let Some(room) = world.room.as_mut() else { continue };
                let id = room.map.def["id"].as_str().unwrap_or("").to_string();
                if id != map_id || bb.is_none() {
                    map_id = id;
                    bb = if is_bb(&room.map.def) { Some(Bb::new(&room.map)) } else { None };
                }
                let Some(bb) = bb.as_mut() else {
                    if !here.is_empty() {
                        *why.entry("calls on a map that is not Boostball".into()).or_default() += here.len() as u64;
                        bad += here.len() as u64;
                    }
                    continue;
                };
                let Some(sm) = decode_state(d) else { continue };
                states += 1;
                let tail = blocks_at(d).map_or(&[][..], |o| &d[o..]);
                let json = mode_json_in(tail);
                // (the world's own mirror (s2.rs on_state: it plays Boostball now) ended the countdown on the copy already:
                // the state's phase back, so this mirror sees the countdown's end and runs Boostball.begin's kickoff
                // windows as BrainWorld does)
                room.phase = sm.phase;
                bb.on_state(room, json, tail);
                let room = world.room.as_ref().unwrap();
                // (who reaches BotBrain.keys this state: BrainWorld's loop, decide, Boostball.botKeys)
                let held = bb.held(sm.phase, sm.phase_ends, room.tick);
                let past = room.phase != super::world::Phase::Countdown && (room.tick as f64) >= bb.hold_until;
                let want: Vec<usize> = (0..room.players.len()).filter(|&k| {
                    let q = &room.players[k];
                    q.is_bot() && q.team != 0 && q.alive && q.body.is_some() && !held && past
                }).collect();
                let got: Vec<usize> = here.iter().filter_map(|c| c["me"].as_u64().map(|m| m as usize)).collect();
                if want != got {
                    gate_bad += 1;
                    if first.len() < 12 {
                        first.push(format!("{game} msg {mi} tick {}: Rust calls {want:?}, TS {got:?} (hold {}, phase {:?}, held {held})", room.tick, bb.hold_until, room.phase));
                    }
                }
                for c in &here {
                    let me = c["me"].as_u64().unwrap() as usize;
                    let id = c["id"].as_u64().unwrap() as u8;
                    calls += 1;
                    let mut wrong: Vec<&str> = vec![];
                    if room.players.get(me).map(|q| q.id) != Some(id) {
                        wrong.push("id");
                        bad += 1;
                        *why.entry("id".into()).or_default() += 1;
                        continue;
                    }
                    let Some(bot) = world.bots.iter().find(|b| b.0 == id) else {
                        bad += 1;
                        *why.entry("no bot".into()).or_default() += 1;
                        continue;
                    };
                    let sk = bot.1.skill(room);
                    if c["tick"].as_i64() != Some(room.tick) {
                        wrong.push("tick");
                    }
                    if c["lv"].as_u64() != Some(Bb::level(sk) as u64) {
                        wrong.push("level");
                    }
                    if c["cel"].as_bool() != Some(bb.goal_at > 0.0) || !same(&c["hold"], bb.hold_until) || !same(&c["goal"], bb.goal_at) {
                        wrong.push("hold/goal");
                    }
                    if !same_vec(&c["ball"], &bb.ball) {
                        wrong.push("ball");
                    }
                    if c.get("goals").is_some() && !same_vec(&c["goals"], &bb.goals_vec()) {
                        wrong.push("goals");
                    }
                    // (the seen balls and the pads up: logged on a message's first call)
                    let first_call = c.get("pads").is_some();
                    let seen_ok = !first_call || match (&bb.seen, c["seen"].is_null()) {
                        (None, true) => true,
                        (Some(s), false) => same_rows(&c["seen"], &s.iter().map(|e| vec![e.0 as f64, e.1, e.2, e.3]).collect::<Vec<_>>()),
                        _ => false,
                    };
                    if !seen_ok {
                        wrong.push("seen");
                    }
                    if first_call && !same_rows(&c["pads"], &bb.pads_up(room.tick).iter().map(|p| vec![p.0, p.1]).collect::<Vec<_>>()) {
                        wrong.push("pads");
                    }
                    if !same(&c["m"], bb.meter(id)) {
                        wrong.push("meter");
                    }
                    let (z, vz, sf) = bb.air(room, me);
                    let a = &c["air"];
                    if !same(&a[0], z) || !same(&a[1], vz) || !(if a[2].is_null() { sf == 0.0 } else { same(&a[2], sf) }) {
                        wrong.push("air");
                    }
                    if !c["box"].is_null() && !same_vec(&c["box"], &[bb.field.0, bb.field.1, bb.field.2, bb.field.3]) {
                        wrong.push("field box");
                    }
                    if let Some(pl) = c["pl"].as_array() {
                        let ours: Vec<Vec<f64>> = room.players.iter().map(|q| {
                            let mut r = vec![q.id as f64, q.team as f64, q.alive as u8 as f64, q.spare as u8 as f64, q.body.is_some() as u8 as f64];
                            if let Some(b) = q.body.as_ref() {
                                r.extend([b.x, b.y, b.vx, b.vy]);
                            }
                            r
                        }).collect();
                        if pl.len() != ours.len() || !pl.iter().zip(&ours).all(|(x, y)| same_vec(x, y)) {
                            wrong.push("balls");
                        }
                    }
                    if c.get("before").is_some() && !books_same(&c["before"], bb, id) {
                        wrong.push("books before");
                    }
                    let logged: Vec<f64> = c["draws"].as_array().into_iter().flatten().map(|v| v.as_f64().unwrap_or(f64::NAN)).collect();
                    let mut di = 0usize;
                    let r = {
                        let mut rnd = || {
                            let v = logged.get(di).copied().unwrap_or(f64::NAN);
                            di += 1;
                            v
                        };
                        bb.bot_keys(room, me, sk, &mut rnd)
                    };
                    draws += di as u64;
                    if di != logged.len() {
                        wrong.push("draws");
                    }
                    if !r.is_some_and(|k| same(&c["res"], k as f64)) {
                        wrong.push("answer");
                    }
                    if !books_same(&c["after"], bb, id) {
                        wrong.push("books after");
                    }
                    if !wrong.is_empty() {
                        bad += 1;
                        for w in &wrong {
                            *why.entry((*w).to_string()).or_default() += 1;
                        }
                        if first.len() < 12 {
                            first.push(format!("{game} msg {mi} bot {id}: {} (TS {} draws {} after {}; Rust {:?} draws {di} after {})", wrong.join(" "), c["res"], logged.len(), c["after"], r, books_text(bb, id)));
                        }
                    }
                }
            }
            while i < lines.len() && lines[i]["k"] != "game" {
                i += 1;
            }
        }
    }
    println!("BRAIN_BB games {games} states {states} calls {calls} different {bad} (draws {draws}); states whose callers differ {gate_bad}");
    for (k, n) in &why {
        println!("  wrong: {k} {n}");
    }
    println!("  branches reached (Rust counts):");
    for (k, name) in COVER_NAMES.iter().enumerate() {
        println!("    {:<40} {}", name, COVER[k].load(std::sync::atomic::Ordering::Relaxed));
    }
    for l in &first {
        println!("  first: {l}");
    }
    if bad > 0 || gate_bad > 0 {
        std::process::exit(1);
    }
}
