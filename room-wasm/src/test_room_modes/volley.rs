//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/volley.rs, so it sees
//! Volleyball's own fields) a TypeScript test's write of the game (`mode.wait = false` and the serve):
//! room-wasm/src/test_room_modes.rs miniSet.
use super::*;
use serde_json::Value;

/// the fields named (`wait`, `serve`, `pause`), on Volleyball; None: it is not this file's game
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let Game::Volley(d) = &mut room.mini.as_mut()?.game else { return None };
    if let Some(x) = v["wait"].as_bool() {
        d.wait = x;
    }
    if let Some(x) = v["serve"].as_u64() {
        d.serve = x as u8;
    }
    if let Some(x) = v["pause"].as_u64() {
        d.pause = x as u32;
    }
    Some(true)
}
