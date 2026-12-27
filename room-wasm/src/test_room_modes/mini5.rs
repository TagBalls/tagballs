//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/mini5.rs, so it sees
//! Gun game's own fields) a TypeScript test's write of when a ball came back, `mode.born.set(id, t)` on a TypeScript
//! room: room-wasm/src/test_room_modes.rs miniSet. The Rust room keeps the tick as u32: a time before the game (the
//! TypeScript tests' -1e9, "its safe moment long over") is 0.
use super::*;
use serde_json::Value;

/// `born` {id: tick} (the TypeScript name), on Gun game; None: it is not this file's game
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let Game::Gun(d) = &mut room.mini.as_mut()?.game else { return None };
    let Some(o) = v["born"].as_object() else { return Some(v.get("born").is_none()) };
    for (id, t) in o {
        let (Ok(id), Some(t)) = (id.parse::<u8>(), t.as_f64()) else { return Some(false) };
        super::super::mini::set(&mut d.born, id, t.max(0.0) as u32);
    }
    Some(true)
}
