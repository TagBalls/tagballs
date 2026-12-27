//! Boostball's big ball on the predictor (tsoff-6d, server-rs boostball.rs "the page's predictor").
//! - `pred_bb_on()`: 1 when the big ball the page made (pred_big) is Boostball's in the predictor's room.
//! - `pred_bb(z, vz, damping)`: its height and drag as the page has them, before a step, where they changed.
//! - `pred_bb_out()`: after a step, its height (z, vz: two f64s at room_out).
//! - `pred_bb_goal(on, goal)` (score-blast): at each snapshot, the room plays the goal's shockwave (RoomInfo.sb: 1) and
//!   the goal's tick in the mode data (0: none); pred_bb_step then pushes the balls where the room's goes off.
//!   `on` is bits (blast-air): 1 the shockwave (RoomInfo.sb), 2 it throws the balls up too (RoomInfo.ba); a page from
//!   before blast-air sends 0 or 1, so its predictor pushes along the floor only, as its rooms do.
use super::{out, pred};

#[no_mangle]
pub extern "C" fn pred_bb_goal(on: u32, goal: u32) {
    pred().room.pred_bb_goal((on & 1) != 0, (on & 2) != 0, goal);
}

#[no_mangle]
pub extern "C" fn pred_bb_on() -> u32 {
    pred().room.pred_bb_on() as u32
}
#[no_mangle]
pub extern "C" fn pred_bb(z: f64, vz: f64, damping: f64) {
    pred().room.pred_bb_in(z, vz, damping);
}
#[no_mangle]
pub extern "C" fn pred_bb_out() -> u32 {
    let (z, vz) = pred().room.pred_bb_out();
    out([z, vz].iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
