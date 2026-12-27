//! A ball at rest in a predictor opened mid-map (pred-b13; server-rs predict_sleep.rs).
//! - `pred_sleep(id, on)`: the page's word for a ball the snapshots show at rest. on 1: put to sleep (Box2D's own
//!   sleep) before the next step, once that step's sets are in; it keeps its place, its row keeps the speed and spin it
//!   was set with, a body touching it wakes it in that step, and a set that changes anything wakes it first. on 0: awake
//!   now. A ball touching another moving body is left awake.
//! - `pred_asleep(id)`: 1 while the ball sleeps by `pred_sleep` (tests).
use super::pred;

#[no_mangle]
pub extern "C" fn pred_sleep(id: u32, on: u32) {
    pred().sleep(id as u8, on != 0);
}
#[no_mangle]
pub extern "C" fn pred_asleep(id: u32) -> u32 {
    pred().asleep(id as u8) as u32
}
