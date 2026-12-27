//! Harness A: `tb-rooms brain-diff [REF=<dir>] <game>...` plays every roster and state a recording's room sent its
//! brain (kinds 2 and 3) into the Rust brain, with the recorder's brain random, and compares each answer with the
//! keys the recording holds (kind 4), or with the TypeScript twin's answers (REF=<dir>: <dir>/<the game's whole path, every other character _>.keys, as
//! server-rs/tools/brain-diff.ts KEYS_OUT writes them, for recordings made with older bot code). Prints per game the
//! states, the bot-ticks, how many answers differ and the first one, the draws (on rosters and in all), and the Rust
//! brain's time per state; then the totals. ONLY=played: count only states of games world::plays takes.
//! MAPS=<dir>: also compare the parsed maps with the TypeScript's (<dir>/<map id>.json, brain-diff.ts MAPS_OUT).
use std::time::Instant;

use super::rng::{Rng, REC_SEED};
use super::world::World;

struct Msgs {
    /// (tick, kind, data) in the recording's order
    list: Vec<(u32, u8, Vec<u8>)>,
}

fn read_game(path: &str) -> Option<Msgs> {
    let b = std::fs::read(path).ok()?;
    let mut o = 0usize;
    let mut list = vec![];
    let u32_ = |o: usize| -> Option<u32> { Some(u32::from_le_bytes(b.get(o..o + 4)?.try_into().ok()?)) };
    while o + 4 <= b.len() {
        let t = u32_(o)?;
        o += 4;
        let nk = *b.get(o)? as usize;
        o += 1 + nk * 5;
        let m = u32_(o)?;
        o += 4;
        for _ in 0..m {
            let kind = *b.get(o)?;
            let l = u32_(o + 1)? as usize;
            o += 5;
            let d = b.get(o..o + l)?.to_vec();
            o += l;
            if kind == 2 || kind == 3 || kind == 4 {
                list.push((t, kind, d));
            }
        }
    }
    Some(Msgs { list })
}

fn read_keys(path: &str) -> Option<Vec<Vec<u8>>> {
    let b = std::fs::read(path).ok()?;
    let mut o = 0;
    let mut out = vec![];
    while o + 4 <= b.len() {
        let n = u32::from_le_bytes(b[o..o + 4].try_into().ok()?) as usize;
        o += 4;
        out.push(b.get(o..o + n)?.to_vec());
        o += n;
    }
    Some(out)
}

/// a keys message's (id, keys) list (botBrainWire.ts encodeKeys: 2, tick, n, then id and u16 keys each)
pub fn keys_of(b: &[u8]) -> Vec<(u8, u16)> {
    let n = b.get(5).copied().unwrap_or(0) as usize;
    (0..n).filter_map(|i| Some((*b.get(6 + i * 3)?, u16::from_le_bytes([*b.get(7 + i * 3)?, *b.get(8 + i * 3)?])))).collect()
}
/// the bots whose keys differ between two answers: (id, rust, ts) each (a missing answer: every bot of the other)
pub fn bot_diffs(rs: Option<&[u8]>, ts: Option<&[u8]>) -> Vec<(u8, i32, i32)> {
    let (a, b) = (rs.map(keys_of).unwrap_or_default(), ts.map(keys_of).unwrap_or_default());
    let mut out = vec![];
    for &(id, k) in &a {
        let o = b.iter().find(|e| e.0 == id).map_or(-1, |e| e.1 as i32);
        if o != k as i32 {
            out.push((id, k as i32, o));
        }
    }
    for &(id, k) in &b {
        if !a.iter().any(|e| e.0 == id) {
            out.push((id, -1, k as i32));
        }
    }
    out
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// the parsed map against the TypeScript's dump (brain-diff.ts MAPS_OUT): features, byCell, flags, spawns, materials
fn map_check(dir: &str, m: &super::view::ParsedMap) -> Option<String> {
    let path = format!("{dir}/{}.json", m.id);
    let Ok(s) = std::fs::read_to_string(&path) else { return Some(format!("no dump {path}")) };
    let ts: serde_json::Value = serde_json::from_str(&s).ok()?;
    if ts["w"].as_i64() != Some(m.w as i64) || ts["h"].as_i64() != Some(m.h as i64) {
        return Some("size".into());
    }
    let feats = ts["features"].as_array()?;
    if feats.len() != m.features.len() {
        return Some(format!("features {} against {}", m.features.len(), feats.len()));
    }
    for (f, t) in m.features.iter().zip(feats) {
        let name = format!("{:?}", f.kind).to_lowercase();
        let mut bad = t["type"].as_str() != Some(&name) || t["x"].as_i64() != Some(f.x as i64) || t["y"].as_i64() != Some(f.y as i64) || t["team"].as_u64() != Some(f.team as u64);
        // (a free object's feature sits at its exact point: B1b)
        bad |= t["cx"].as_f64() != Some(f.cx) || t["cy"].as_f64() != Some(f.cy) || t["hole"].as_bool().unwrap_or(false) != f.hole || t["holePush"].as_bool().unwrap_or(false) != f.hole_push;
        let opt_f = |v: &serde_json::Value, o: Option<f64>| v.as_f64() == o;
        bad |= !opt_f(&t["spread"], f.spread) || !opt_f(&t["weight"], f.weight) || !opt_f(&t["hold"], f.hold) || !opt_f(&t["rest"], f.rest) || !opt_f(&t["rot"], f.rot) || !opt_f(&t["kick"], f.kick) || !opt_f(&t["holeK"], f.hole_k) || !opt_f(&t["holeR"], f.hole_r) || !opt_f(&t["phase"], f.phase);
        bad |= t["pair"].as_u64().map(|v| v as usize) != f.pair || t["exit"].as_bool().unwrap_or(false) != f.exit || t["twoWay"].as_bool().unwrap_or(false) != f.two_way;
        bad |= t["to"].as_array().map(|a| (a[0].as_i64().unwrap_or(-9) as i32, a[1].as_i64().unwrap_or(-9) as i32)) != f.to;
        bad |= t["targets"].as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap_or(0) as usize).collect::<Vec<_>>()) != f.targets;
        bad |= t["exits"].as_array().map_or(0, |a| a.len()) != f.exits.len();
        let gp = match t["gatePressed"].as_str() {
            Some("team") => Some(super::view::Gate::Team),
            Some("off") => Some(super::view::Gate::Off),
            Some("all") => Some(super::view::Gate::All),
            Some("red") => Some(super::view::Gate::Red),
            Some("blue") => Some(super::view::Gate::Blue),
            _ => None,
        };
        bad |= gp != f.gate_pressed;
        bad |= t["shutFirst"].as_bool() != f.shut_first || t["diag"].as_str().and_then(|s| s.chars().next()) != f.diag;
        if bad {
            return Some(format!("feature {}: rs {:?} ts {}", f.i, f, t));
        }
    }
    let mat: Vec<u8> = ts["mat"].as_array()?.iter().map(|v| v.as_u64().unwrap_or(0) as u8).collect();
    if mat != m.mat {
        return Some("materials".into());
    }
    let loops: Vec<Vec<(f64, f64)>> = ts["loops"].as_array()?.iter().map(|l| l.as_array().map(|a| a.iter().map(|p| (p["x"].as_f64().unwrap_or(f64::NAN), p["y"].as_f64().unwrap_or(f64::NAN))).collect()).unwrap_or_default()).collect();
    if loops != m.loops {
        return Some(format!("loops ({} against {})", m.loops.len(), loops.len()));
    }
    let flags: Vec<usize> = ts["flags"].as_array()?.iter().map(|v| v.as_u64().unwrap_or(0) as usize).collect();
    if flags != m.flags {
        return Some("flags".into());
    }
    for (team, list) in &m.spawns {
        let t: Vec<usize> = ts["spawns"][team.to_string()].as_array().map(|a| a.iter().map(|v| v.as_u64().unwrap_or(0) as usize).collect()).unwrap_or_default();
        if &t != list {
            return Some(format!("spawns {team}"));
        }
    }
    None
}

pub fn run(args: &[String]) {
    let refdir = std::env::var("REF").ok();
    let maps = std::env::var("MAPS").ok();
    let only = std::env::var("ONLY").map_or(false, |v| v == "played");
    let (mut g_all, mut g_same, mut st_all, mut bt_all, mut bad_all, mut ns_all) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u128);
    let mut bbad_all = 0u64;
    for path in args {
        let Some(g) = read_game(path) else {
            println!("UNREADABLE {path}");
            continue;
        };
        let full = std::fs::canonicalize(path).map(|p| p.to_string_lossy().to_string()).unwrap_or(path.clone());
        let name: String = full.chars().map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '_' }).collect();
        let reference = refdir.as_ref().map(|d| read_keys(&format!("{d}/{name}.keys")));
        if let Some(None) = reference {
            println!("NOREF {path}");
            continue;
        }
        let reference = reference.flatten();
        let mut w = World::new(REC_SEED);
        w.rng = Rng::new(REC_SEED);
        let (mut states, mut bot_ticks, mut bad, mut roster_draws, mut answers) = (0u64, 0u64, 0u64, 0u64, 0usize);
        let mut bbad = 0u64;
        let mut first = String::new();
        let mut pending: Option<Option<Vec<u8>>> = None;
        let mut ns = 0u128;
        let mut played = true;
        let mut map_note = String::new();
        for (t, kind, d) in &g.list {
            match kind {
                2 | 3 => {
                    let d0 = w.rng.draws;
                    let t0 = Instant::now();
                    let out = w.on_message(*kind == 2, d);
                    if *kind == 2 {
                        roster_draws += w.rng.draws - d0;
                        if std::env::var("ROSTER").is_ok() {
                            println!("  roster tick {t} draws {}", w.rng.draws - d0);
                            if let Some(room) = w.room.as_ref().filter(|_| std::env::var("ROSTER").as_deref() == Ok("2")) {
                                for p in &room.players {
                                    println!("    {} {:?}", p.id, p.body.as_ref().map(|b| (b.x, b.y)));
                                }
                            }
                        }
                        played &= w.ok;
                        if let (Some(dir), Some(room), true) = (maps.as_ref(), w.room.as_ref(), map_note.is_empty()) {
                            if let Some(e) = map_check(dir, &room.map) {
                                map_note = format!(" MAP {}: {e}", room.map.id);
                            }
                        }
                        continue;
                    }
                    ns += t0.elapsed().as_nanos();
                    states += 1;
                    if let Some(o) = &out {
                        bot_ticks += o[5] as u64;
                    }
                    if let Some(r) = &reference {
                        let want = r.get(answers).cloned();
                        if out.is_some() {
                            answers += 1;
                        }
                        if out != want {
                            bad += 1;
                            let bd = bot_diffs(out.as_deref(), want.as_deref());
                            bbad += bd.len() as u64;
                            if first.is_empty() {
                                let who: Vec<String> = bd.iter().map(|(id, r, w)| format!("bot {id} rs {r} ts {w}")).collect();
                                let st = super::world::decode_state(d).map_or(-1, |s| s.tick as i64);
                                first = format!("tick {t} (state {st}, think tick {}): {} (rs {} ts {})", st + 1, who.join(", "), out.as_deref().map(hex).unwrap_or("none".into()), want.as_deref().map(hex).unwrap_or("none".into()));
                            }
                        }
                    } else {
                        pending = Some(out);
                    }
                }
                4 => {
                    if let Some(out) = pending.take() {
                        if out.as_deref() != Some(d.as_slice()) {
                            bad += 1;
                            if first.is_empty() {
                                first = format!("tick {t}: rs {} recorded {}", out.as_deref().map(hex).unwrap_or("none".into()), hex(d));
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        if only && !played {
            println!("SKIP {path} (a game the Rust brain doesn't play)");
            continue;
        }
        g_all += 1;
        st_all += states;
        bt_all += bot_ticks;
        bad_all += bad;
        bbad_all += bbad;
        ns_all += ns;
        if bad == 0 {
            g_same += 1;
        }
        let ms = if states > 0 { ns as f64 / 1e6 / states as f64 } else { 0.0 };
        println!("{} {path} states {states} botTicks {bot_ticks} differ {bad} botsDiffer {bbad} draws {} rosterDraws {roster_draws} played {played} msPerState {ms:.4}{map_note}{}", if bad == 0 { "same" } else { "DIFF" }, w.rng.draws, if first.is_empty() { String::new() } else { format!(" first {}", &first[..first.len().min(300)]) });
    }
    let ms = if st_all > 0 { ns_all as f64 / 1e6 / st_all as f64 } else { 0.0 };
    println!("BRAIN_DIFF_RS games {g_all} same {g_same} states {st_all} botTicks {bt_all} differ {bad_all} botTicksDiffer {bbad_all} msPerState {ms:.4}");
}

/// `tb-rooms brain-math <file>`: jsnum's acos, exp and hypot against Node's on every record of
/// tools/brain-math-dump.ts's file; prints the differences (none expected)
pub fn math(path: &str) {
    let b = std::fs::read(path).expect("dump");
    let v: Vec<f64> = b.chunks_exact(8).map(|c| f64::from_le_bytes(c.try_into().unwrap())).collect();
    let (mut n, mut bad) = (0u64, [0u64; 3]);
    for r in v.chunks_exact(5) {
        n += 1;
        let (a, bb) = (r[0], r[1]);
        let got = [super::jsnum::acos(a), super::jsnum::exp(a * 40.0 - 20.0), super::jsnum::hypot(a * 30.0, bb * 30.0)];
        for k in 0..3 {
            if got[k].to_bits() != r[2 + k].to_bits() {
                if bad[k] < 3 {
                    println!("{} arg {a:e}: rs {:e} node {:e}", ["acos", "exp", "hypot"][k], got[k], r[2 + k]);
                }
                bad[k] += 1;
            }
        }
    }
    println!("BRAIN_MATH records {n} acos differ {} exp differ {} hypot differ {}", bad[0], bad[1], bad[2]);
}
