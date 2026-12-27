//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/knock.rs, so it sees
//! Knockout's own fields) a TypeScript test's write of the round wins and the round (`mode.wins[id] = n`):
//! room-wasm/src/test_room_modes.rs knockSet. No rule here.
use super::*;
use serde_json::Value;

/// `wins` {id: n} and `round`; false: no Knockout game, or a value that isn't one
pub(crate) fn set(room: &mut Room, v: &Value) -> bool {
    let Some(m) = room.knock.as_mut() else { return false };
    if let Some(o) = v["wins"].as_object() {
        for (id, n) in o {
            let (Ok(id), Some(n)) = (id.parse::<u8>(), n.as_u64()) else { return false };
            m.wins.insert(id, n as u32);
        }
    }
    if let Some(r) = v["round"].as_u64() {
        m.round = r as u32;
    }
    true
}
