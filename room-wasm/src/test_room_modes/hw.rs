//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/hw.rs, so it sees
//! Heavyweights' own fields) a TypeScript test's write of the round (`mode.d.rise = 1e9; mode.data = { ...mode.d }`) and
//! its call of the mode's own newRound(hold): room-wasm/src/test_room_modes.rs miniSet and hwNewRound.
use super::*;
use serde_json::Value;

/// `rise` (the tick the line starts to rise; 1e9 and up: never), then the mode's own publish of its data (as the
/// TypeScript test's `mode.data = { ...mode.d }`); None: it is not Heavyweights
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let Game::Hw(_) = &room.mini.as_ref()?.game else { return None };
    if let Some(x) = v["rise"].as_f64() {
        room.hw().rise = x.max(0.0).min(u32::MAX as f64) as u32;
    }
    room.hw_publish();
    Some(true)
}

/// newRound(hold): the mode's own (hold: HW.hold when not given); false: not Heavyweights
pub(crate) fn new_round(room: &mut Room, hold: Option<u32>) -> bool {
    if room.hw_ref().is_none() {
        return false;
    }
    room.hw_new_round(hold.unwrap_or(HOLD));
    true
}
