//! The predictor's map kinds (W9m, server-rs predict_maps.rs): each ball's height, collision group, drag and Jump key
//! from the page, and back after each step with what the step did for its sounds.
//! - `pred_air(id, z, vz, sf, up, damping, jump_key, aj)`: a ball's height as the page's world has it (each a no-op
//!   where nothing changed), and the air jumps its 3D engine flight has used as the server said (j3aj; -1 unknown: the
//!   predictor keeps its own, or the energy guess for a flight it enters).
//! - `pred_can(id, can, aim, chg, cin, rest, from, cturn, ck0)`, `pred_can_rows()`, `pred_can_row()`: the same for a
//!   ball's cannon state on a map with cannons. `pred_can_aim(n, aim)`: a cannon's kept aim (cannon-keep).
//! - `pred_air_rows()`: after a step, every ball's air row (predict_maps.rs AIR_ROW f64s each: id, z, vz, sf, up,
//!   damping, jump key, what (1 a launch, 2 a landing), the climb going into the flight, hopped, air jumps used) at room_out, their count
//!   of f64s; none on a map without ground. `pred_air_row()` the row's length.
use super::{out, pred};

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_air(id: u32, z: f64, vz: f64, sf: u32, up: u32, damping: f64, jump_key: u32, aj: f64) {
    pred().air(id as u8, z, vz, sf as u8, up != 0, damping, jump_key != 0);
    // (a float: a caller passing 7 arguments gives NaN, unknown, never 0)
    if aj >= 0.0 {
        pred().air_aj(id as u8, aj as u8);
    }
}
#[no_mangle]
pub extern "C" fn pred_air_rows() -> u32 {
    out(pred().air_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_air_row() -> u32 {
    crate::room::predict::maps::AIR_ROW as u32
}
/// cannons: a ball's cannon state as the page has it (pieces.ts PieceState's cannon part)
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_can(id: u32, can: u32, aim: f64, chg: f64, cin: f64, rest: f64, from: u32, cturn: f64, ck0: u32) {
    pred().can(id as u8, can, aim as i64, chg as i64, cin as i64, rest as i64, from, cturn as i64, ck0);
}
/// cannon-keep: cannon `n`'s kept aim as the page has it (the snapshot's cannon aim block; a cannon not in it, its first
/// aim), where the next ball in starts
#[no_mangle]
pub extern "C" fn pred_can_aim(n: u32, aim: f64) {
    pred().can_aim(n, aim as i64);
}
/// after a step on a map with cannons: every ball's cannon row (predict_maps.rs CAN_ROW f64s each) at room_out, their
/// count of f64s; `pred_can_row()` the row's length
#[no_mangle]
pub extern "C" fn pred_can_rows() -> u32 {
    out(pred().can_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_can_row() -> u32 {
    crate::room::predict::maps::CAN_ROW as u32
}
