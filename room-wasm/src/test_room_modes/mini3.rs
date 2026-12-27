//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/mini3.rs, so it sees Hot potato's
//! and Red light's own fields) a TypeScript test's write of the game's state, as `mode.fuse = t` or `mode.d = {...d,
//! light, until}` on a TypeScript room: room-wasm/src/test_room_modes.rs miniSet. No rule here: fields set, nothing run.
use super::*;
use serde_json::Value;

/// the fields named (the TypeScript names), on the game on; None: it is neither of this file's games
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let u = |k: &str| v[k].as_u64().map(|x| x as u32);
    let ids = |k: &str| v[k].as_array().map(|a| a.iter().filter_map(|x| x.as_u64().map(|n| n as u8)).collect::<Vec<u8>>());
    match &mut room.mini.as_mut()?.game {
        Game::Potato(p) => {
            if let Some(x) = u("h") {
                p.h = x as u8;
            }
            if let Some(x) = u("back") {
                p.back = x as u8;
            }
            if let Some(x) = u("backUntil") {
                p.back_until = x;
            }
            if let Some(x) = u("warn") {
                p.warn = x;
            }
            if let Some(x) = u("fuse") {
                p.fuse = x;
            }
            if let Some(x) = u("nextAt") {
                p.next_at = x;
            }
            Some(true)
        }
        Game::Red(r) => {
            if let Some(l) = v["light"].as_str() {
                r.light = match l {
                    "green" => GREEN,
                    "yellow" => YELLOW,
                    "red" => RED,
                    _ => return Some(false),
                };
            }
            if let Some(x) = u("until") {
                r.until = x;
            }
            if let Some(x) = ids("home") {
                r.home = x;
            }
            if let Some(x) = u("redAt") {
                r.red_at = x;
            }
            Some(true)
        }
        _ => None,
    }
}
