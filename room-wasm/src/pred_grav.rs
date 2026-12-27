//! The predictor on gravity maps and on floors (W9v; server-rs predict_grav.rs, predict_layers.rs).
//! - `pred_grav(id, gp, jet, pounding)`: a ball's gravity powers as the page's world has them.
//! - `pred_jump(id)` (buffer: 26 f64s, predict_grav.rs JUMP's order): the page's own ball and its JumpState going into
//!   the next step. `pred_ground_hint(id, on, down, up, side)`: the page's word for that ball's footing in the next
//!   step's input, or none.
//! - `pred_grav_mode(others_jump)`: other balls run the jump rules too (1; 2: their up and down as held taken from the
//!   keys at each reconcile) or step with none (0, the default);
//!   `pred_jump_rewind(tick)`: at a reconcile, the others' jump states as they were after that tick's step.
//! - `pred_grav_rows()`: after a step, every ball's gravity row (GRAV_ROW f64s each: id, gp, jet, pounding, on the
//!   ground down and up, a wall's side, its JumpState) at room_out, their count of f64s; none on a top-down map.
//!   `pred_grav_row()` the row's length. `pred_grav_fx()`: the step's gravity moments (id, what, x, y each), taken.
//! - `pred_layer(id, layer)`: a ball's layer (floor | track << 3) as the page has it; `pred_layer_rows()`: after a step
//!   every ball's (id, layer) on a map with floors or a gravity map.
use super::{buf_f64, out, pred};

#[no_mangle]
pub extern "C" fn pred_grav(id: u32, gp: u32, jet: u32, pounding: i32) {
    pred().grav(id as u8, gp, jet, pounding);
}
#[no_mangle]
pub extern "C" fn pred_jump(id: u32) {
    pred().jump(id as u8, &buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_ground_hint(id: u32, on: u32, down: u32, up: u32, side: f64) {
    pred().ground_hint(id as u8, on != 0, down != 0, up != 0, side);
}
#[no_mangle]
pub extern "C" fn pred_grav_mode(others_jump: u32) {
    pred().grav_mode(others_jump != 0, others_jump == 2);
}
#[no_mangle]
pub extern "C" fn pred_jump_rewind(tick: u32) {
    pred().jump_rewind(tick);
}
#[no_mangle]
pub extern "C" fn pred_grav_rows() -> u32 {
    out(pred().grav_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_grav_row() -> u32 {
    crate::room::predict::grav::GRAV_ROW as u32
}
#[no_mangle]
pub extern "C" fn pred_grav_fx() -> u32 {
    out(pred().grav_fx().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
#[no_mangle]
pub extern "C" fn pred_layer(id: u32, layer: u32) {
    pred().layer(id as u8, layer);
}
#[no_mangle]
pub extern "C" fn pred_layer_rows() -> u32 {
    out(pred().layer_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
