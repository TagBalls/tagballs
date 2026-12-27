//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/mini4.rs, so it sees Survival
//! waves', Simon says' and Joust's own fields) a TypeScript test's write of the game's state, as `mode.d = {wave, hits}` or
//! `m.cmd = ...; m.simon = ...; m.from = ...; m.moved.clear(); m.d = {...m.d, phase: 'say', until, text}` on a
//! TypeScript room: room-wasm/src/test_room_modes.rs miniSet. Then the game's own publish (its data in the state, as
//! the TypeScript test wrote `d`). No rule here.
use super::*;
use serde_json::Value;

fn arr<const N: usize>(v: &Value) -> Option<[f64; N]> {
    let a = v.as_array()?;
    if a.len() != N {
        return None;
    }
    let mut o = [0.0; N];
    for (k, x) in a.iter().enumerate() {
        o[k] = x.as_f64()?;
    }
    Some(o)
}

/// mini.rs set (a Map's set), here by another name: this file's own `set` is the act
fn set_born(v: &mut Vec<(u8, u32)>, id: u8, n: u32) {
    super::super::mini::set(v, id, n)
}

/// the fields named (the TypeScript names), on the game on; None: it is neither of this file's games
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let u = |k: &str| v[k].as_u64().map(|x| x as u32);
    match &mut room.mini.as_mut()?.game {
        Game::Survival(d) => {
            if let Some(x) = u("wave") {
                d.wave = x;
            }
            if let Some(x) = u("nextWave") {
                d.next_wave = x;
            }
            if let Some(hs) = v["hits"].as_array() {
                let mut out = vec![];
                for h in hs {
                    let (c, b) = (arr::<3>(&h["c"]), arr::<5>(&h["b"]));
                    if c.is_none() && b.is_none() {
                        return Some(false);
                    }
                    out.push(Hit { c, b, at: h["at"].as_u64()? as u32, from: h["from"].as_u64().unwrap_or(0) as u32 });
                }
                d.hits = out;
            }
            room.survival_publish();
            Some(true)
        }
        // (Joust: `mode.born.set(id, t)`, when a ball came back; a time before the game, -1e9, is 0: the tick is u32)
        Game::Joust(d) => {
            let Some(o) = v["born"].as_object() else { return Some(v.get("born").is_none()) };
            for (id, t) in o {
                let (Ok(id), Some(t)) = (id.parse::<u8>(), t.as_f64()) else { return Some(false) };
                set_born(&mut d.born, id, t.max(0.0) as u32);
            }
            Some(true)
        }
        Game::Simon(d) => {
            if !v["cmd"].is_null() {
                d.cmd = match v["cmd"]["k"].as_str() {
                    Some("still") => Cmd::Still,
                    Some("wall") => Cmd::Wall,
                    Some("zone") => {
                        let c = v["cmd"]["c"].as_str().and_then(|s| s.chars().next());
                        let Some(z) = ZONES.iter().find(|z| Some(z.0) == c) else { return Some(false) };
                        Cmd::Zone(z.0, z.1)
                    }
                    _ => return Some(false),
                };
            }
            if let Some(x) = v["simon"].as_bool() {
                d.simon = x;
            }
            if let Some(x) = u("from") {
                d.from = x;
            }
            if let Some(m) = v["moved"].as_array() {
                d.moved = m.iter().filter_map(|x| x.as_u64().map(|n| n as u8)).collect();
            }
            // (the state's `d`: phase say or pause, its end, the line)
            if let Some(p) = v["phase"].as_str() {
                d.say = match p {
                    "say" => true,
                    "pause" => false,
                    _ => return Some(false),
                };
            }
            if let Some(x) = u("until") {
                d.until = x;
            }
            if let Some(x) = v["text"].as_str() {
                d.text = x.to_string();
            }
            if let Some(x) = u("n") {
                d.n = x;
            }
            room.simon_publish();
            Some(true)
        }
        _ => None,
    }
}
