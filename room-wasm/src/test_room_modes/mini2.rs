//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/mini2.rs, so it sees Musical
//! chairs' own fields) a TypeScript test's write of the game's state, as `mode.d = {...d, until}` on a TypeScript room:
//! room-wasm/src/test_room_modes.rs miniSet. No rule here: fields set, nothing run.
use super::*;
use serde_json::Value;

/// the fields named (the TypeScript names), on the game on; None: it is not this file's game
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    match &mut room.mini.as_mut()?.game {
        Game::Chairs(c) => {
            if let Some(p) = v["phase"].as_str() {
                c.phase = match p {
                    "music" => MUSIC,
                    "stop" => STOP,
                    "gap" => GAP,
                    _ => return Some(false),
                };
            }
            if let Some(x) = v["until"].as_u64() {
                c.until = x as u32;
            }
            Some(true)
        }
        _ => None,
    }
}
