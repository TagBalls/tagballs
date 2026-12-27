//! The predictor's egg and big-ball modes (room-wasm-9e, server-rs predict_egg.rs).
//! - `pred_big(id, r, density, friction, restitution, damping, angular_damping, cat)`: a mode's big ball the page made
//!   (Rally's, Hockey's puck: physics.ts createPuck at 0, 0 with these numbers, then disabled); its row comes back
//!   after the mars balls' rows.
//! Eggball's and Frisbee's answers ride on pred_keys' bits (predict_egg.rs PRED_EGG_PIN, PRED_EGG_FROZEN).
use super::pred;

#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_big(id: u32, r: f64, density: f64, friction: f64, restitution: f64, damping: f64, angular_damping: f64, cat: u32) {
    pred().big_ball(id as u8, r, density, friction, restitution, damping, angular_damping, cat);
}
