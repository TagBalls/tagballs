//! The side predictors' parts the page's predictor plays (room-wasm-9e; predict.rs is the predictor itself). Nothing a
//! server plays reads this file (Room.pred is None there).
//!
//! Boost (boost.rs): the room's input spends a ball's meter (boost_input: boostStep after applyInput, in the air where
//! it never runs out, an arena's shell_keys), so the predictor's balls carry the page's meters: each ball's meter as the
//! page's world has it (boost.ts boostOf: a snapshot's boost block, a pad the page's own afterAir took; with the flag
//! whether it boosted, which a step that doesn't reach boostStep keeps) goes in where it
//! changed since the predictor's last word, and after each step every ball's meter and whether it boosted come back
//! (game/rustPredictSide.ts). The pads stay the page's (game/boostPredict.ts afterAir after the step, as the room's
//! boost_pads runs after its air step, outside step_move).
//!
//! Item pads (items.rs): the page plays your Item key's turn itself before each step (client.ts stepAll's itemStep on
//! the page's world: a dash's or a blink's move, a hover's lift, a bomb's push on the others, its use spent), and nobody
//! else's (theirs wait for the server), so a predictor's room runs no items_step: what the page's item did to a ball
//! reaches the predictor as any change the page makes (its place and speed, its air: predict_maps.rs, its power). A blink
//! the item made on the page joins the step's own blinks (physics.ts predAfter), as stepWorld hands both on.
use super::*;

/// a boost row (pred_boost_rows): id, the meter (units), boosted this step (1/0)
pub const BOOST_ROW: usize = 3;

impl super::predict::Pred {
    /// a ball's Boost meter as the page's world has it (boost.ts BoostState: setBoost's units, and whether it boosted: a
    /// step that doesn't reach boostStep for a ball keeps the flag, which a snapshot's setBoost clears on the page)
    pub fn boost(&mut self, id: u8, m: u32, on: bool) {
        if let Some(p) = self.room.players.iter_mut().find(|p| p.id == id) {
            p.pw.boost = m;
            p.pw.boost_on = on;
        }
    }
    /// every ball's Boost meter after the last step (BOOST_ROW numbers each); none without Boost
    pub fn boost_rows(&mut self) -> Vec<f64> {
        if !self.room.boost_on() {
            return vec![];
        }
        let mut o = Vec::with_capacity(self.room.players.len() * BOOST_ROW);
        for p in &self.room.players {
            o.extend_from_slice(&[p.id as f64, p.pw.boost as f64, p.pw.boost_on as u8 as f64]);
        }
        o
    }
}
