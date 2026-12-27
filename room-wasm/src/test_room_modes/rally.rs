//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/rally.rs, so it sees Rally's own
//! fields) the big ball's last touch, `room.puckToucher` on a TypeScript room: room-wasm/src/test_room_modes.rs puck.
use super::*;

/// the id of the ball that touched the big ball last (0: none since the kick-off)
pub(crate) fn toucher(r: &Rally) -> u8 {
    r.toucher
}

/// the big ball's radius as made (PUCK_RADIUS)
pub(crate) fn radius() -> f64 {
    PUCK_RADIUS
}

/// the ball in play's own radius (Puck.r: the big ball's, or Rally (small ball)'s), else the big ball's
pub(crate) fn radius_now(r: &Rally) -> f64 {
    r.puck.as_ref().map_or(PUCK_RADIUS, |p| p.r)
}

/// each player's kick clocks as the room keeps them (Player.kickAt, kickTap, kickChg: Rally.kicks, by id; chg -1:
/// spent until Space is let go)
pub(crate) fn kicks(r: &Rally) -> serde_json::Value {
    serde_json::Value::Object(r.kicks.iter().map(|k| (k.0.to_string(), serde_json::json!({ "at": k.1, "tap": k.2, "chg": k.3 }))).collect())
}
