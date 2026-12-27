//! Eggball and Frisbee on the page's predictor (room-wasm-9e; predict.rs is the predictor itself). Nothing a server plays
//! reads this file (Room.pred is None there).
//!
//! The page's world has no egg and no spike posts: the egg flies in a world of its own (game/eggPredict.ts), so the
//! predictor's room makes neither when its map loads (base predEgg false; room.rs build, layers.rs build_layered) and
//! the balls' world is the page's body for body. The egg's rules in the input (egg.rs egg_frozen: nobody steers in the
//! pause after a goal and the huddle; egg_pinned: Frisbee's holder held still; egg_speed_scale: the holder's and a
//! thrower's top speed) are asked of the room's egg state on a server; a predictor's room has none, so the page gives
//! the answers its own code gives (shared/eggball.ts eggFrozen, eggPinned, eggSpeedScale, from the game state and your
//! throw as client.ts stepAll's loop reads them: game/rustPredictEgg.ts), each ball each step with its keys: two bits
//! here, and the top speed's share as a mode's (predict_modes.rs scale, which infect_speed_scale returns on a
//! predictor's room).
use super::*;

/// pred_keys' bits for the egg's answers this step: the ball is Frisbee's holder, held still (eggPinned)
pub const PRED_EGG_PIN: u32 = 128;
/// nobody steers this tick (eggFrozen: the same for every ball, so each ball's record says it)
pub const PRED_EGG_FROZEN: u32 = 1 << 16;

/// the page's egg answers for the next step
#[derive(Default)]
pub struct PredEgg {
    frozen: bool,
    /// the pinned balls, by id (a bit each)
    pin: [u64; 4],
    /// the mode's big balls the page made (PredBig)
    pub big: Vec<PredBig>,
}

/// pred_keys' bits for a ball: the egg's answers kept for egg.rs's hooks
pub(crate) fn keys(r: &mut Room, id: u8, bits: u32) {
    if let Some(pr) = r.pred.as_mut() {
        let (w, b) = (id as usize >> 6, 1u64 << (id & 63));
        if bits & PRED_EGG_PIN != 0 {
            pr.egg.pin[w] |= b;
        } else {
            pr.egg.pin[w] &= !b;
        }
        pr.egg.frozen = bits & PRED_EGG_FROZEN != 0;
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a predictor's room: the page's eggFrozen for this step; None on a server
    pub(crate) fn pred_egg_frozen(&self) -> Option<bool> {
        Some(self.pred.as_ref()?.egg.frozen)
    }
    /// a predictor's room: the page's eggPinned for this ball; None on a server
    pub(crate) fn pred_egg_pinned(&self, id: u8) -> Option<bool> {
        let pr = self.pred.as_ref()?;
        Some(pr.egg.pin[id as usize >> 6] & (1u64 << (id & 63)) != 0)
    }
}

/// a mode's own big ball the page made (Rally's, Hockey's puck: client.ts ensureBall, physics.ts createPuck at 0, 0
/// with the mode's options, groupD.ts puckOpts; then disabled), as predict_state.rs makes a mars ball: the facade's calls
/// in rally.rs's order, its body and shape in the sim's books; by its id, its row after the mars balls' (no keys, no
/// power). The predictor's room makes none when its map loads (base predBig false: room.rs build, layers.rs)
pub struct PredBig {
    pub id: u8,
    pub h: i32,
    pub sh: i32,
}

impl super::predict::Pred {
    #[allow(clippy::too_many_arguments)]
    pub fn big_ball(&mut self, id: u8, r: f64, density: f64, fr: f64, rest: f64, d: f64, ad: f64, cat: u32) {
        let room = &mut self.room;
        if room.pred.as_ref().unwrap().egg.big.iter().any(|b| b.id == id) {
            return;
        }
        let w = room.sim.w;
        let mass = density * std::f64::consts::PI * r * r;
        let inertia = mass * (0.5 * r * r + 0.0);
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, d as f32, ad as f32, 1.0, 0);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_def(density as f32, fr as f32, rest as f32, cat as i32, 65535, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            (h, sh)
        };
        room.sim.add_puck(h, sh, d, fr, rest, r);
        room.sim.set_active(h, false);
        room.pred.as_mut().unwrap().egg.big.push(PredBig { id, h, sh });
        // (tsoff-6d: Boostball's big ball is the mode's, boostball.rs)
        room.pred_bb_made(h);
    }
    /// a big ball's body, by its id
    pub(crate) fn big_h(&self, id: u8) -> Option<i32> {
        self.room.pred.as_ref()?.egg.big.iter().find(|b| b.id == id).map(|b| b.h)
    }
    /// the big ball whose body this is, by id
    pub(crate) fn big_of(&self, h: i32) -> Option<u8> {
        self.room.pred.as_ref()?.egg.big.iter().find(|b| b.h == h).map(|b| b.id)
    }
    /// a big ball gone from the snapshot (reconcile: world.destroyBody)
    pub(crate) fn big_remove(&mut self, id: u8) -> bool {
        let pr = self.room.pred.as_mut().unwrap();
        let Some(k) = pr.egg.big.iter().position(|b| b.id == id) else { return false };
        let b = pr.egg.big.remove(k);
        self.room.pred_bb_gone(b.h);
        self.room.sim.destroy_ball(b.h, b.sh);
        true
    }
    /// the big balls' rows after the mars balls' (predict.rs ROW: no power, no touch speeds)
    pub(crate) fn big_rows(&mut self) {
        for b in &self.room.pred.as_ref().unwrap().egg.big {
            let s = self.room.sim.body(b.h);
            self.out.extend_from_slice(&[b.id as f64, if s.active { 1.0 } else { 0.0 }, s.px, s.py, s.angle, s.vx, s.vy, s.w]);
            self.out.extend_from_slice(&[0.0; super::predict::ROW - 8]);
        }
    }
}
