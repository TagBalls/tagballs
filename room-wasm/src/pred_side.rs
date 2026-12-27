//! The side predictors' parts the predictor plays (room-wasm-9e, server-rs predict_side.rs).
//! - `pred_boost_on()`: 1 when the game has Boost (the predictor's room's rule).
//! - `pred_boost(id, m, on)`: a ball's Boost meter as the page's world has it (units) and whether it boosted.
//! - `pred_boost_rows()`: after a step, every ball's boost row (predict_side.rs BOOST_ROW f64s each: id, the meter,
//!   boosted 1/0) at room_out, their count of f64s; none without Boost.
use super::{out, pred};

#[no_mangle]
pub extern "C" fn pred_boost_on() -> u32 {
    pred().room.boost_on() as u32
}
#[no_mangle]
pub extern "C" fn pred_boost(id: u32, m: u32, on: u32) {
    pred().boost(id as u8, m, on != 0);
}
#[no_mangle]
pub extern "C" fn pred_boost_rows() -> u32 {
    out(pred().boost_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
