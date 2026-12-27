//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/boostball.rs, so it
//! sees Boostball's own fields) a TypeScript test's write of the game (`mode.lastTouch = id`, `mode.holdUntil = t`,
//! `mode.kickoff()`, the room's own kickoff): room-wasm/src/test_room_modes.rs miniSet.
use super::*;
use serde_json::Value;

/// the fields named (the TypeScript names), on Boostball; None: it is not this file's game
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let Game::Bb(d) = &mut room.mini.as_mut()?.game else { return None };
    if let Some(x) = v["lastTouch"].as_u64() {
        d.last_touch = x as u8;
    }
    if let Some(x) = v["holdUntil"].as_u64() {
        d.hold_until = x as u32;
    }
    if v["kickoff"] == true {
        room.bb_kickoff();
    }
    Some(true)
}

/// the big ball's radius as made (BB_RADIUS)
pub(crate) fn radius() -> f64 {
    BB_RADIUS
}
