//! A mode's own balls on the predictor (tsoff-6d, server-rs predict_foes.rs).
//! - `pred_fit(id, r, dens)`: the ball's fixture as the page's mode made it (Dungeon's and Boss fight's foes: shared
//!   fitFoe), its radius and density; r 0: a ball's own again.
use super::pred;

#[no_mangle]
pub extern "C" fn pred_fit(id: u32, r: f64, dens: f64) {
    pred().fit(id as u8, r, dens);
}
