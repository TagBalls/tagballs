//! Dungeon's and Boss fight's foes on the page's predictor (tsoff-6d; predict.rs is the predictor itself). Nothing a
//! server plays reads this file (Room.pred is None there).
//!
//! On a server the foes are the mode's own bodies (dungeon.rs dg_make_body: a ball's body, then the kind's size and
//! weight). On the page they are balls the snapshot names (ids from FOE_ID0), made as any ball (client.ts ensureBall)
//! and then fitted by the page's mode at every snapshot (client minis/dungeon.ts syncBody, shared fitFoe: the fixture
//! swapped for the kind's circle, same filter, a ball's friction and the walls' bounce), and they keep the power a new
//! ball has. So the predictor's room, where every ball the page names is a player's, is told each such ball's size
//! and weight (pred_fit, where the page's fixture changed), and powers.rs fit_ball, which makes a ball's fixture from
//! its power before every step, makes it that size and weight instead (as fitFoe: nothing where it is that already).
use super::*;

/// the balls a mode fitted on the page, by id: the fixture's radius and density
#[derive(Default)]
pub struct PredFoes {
    fit: Vec<(u8, f64, f64)>,
}

impl super::predict::Pred {
    /// a ball's fixture as the page's mode made it (pred_fit): kept, and made with the ball's next record (fit_due)
    pub fn fit(&mut self, id: u8, r: f64, dens: f64) {
        let f = &mut self.room.pred.as_mut().unwrap().foes.fit;
        f.retain(|e| e.0 != id);
        f.push((id, r, dens));
    }
    /// with a ball's record before a step (predict.rs keys, after the page's sets of that ball: the page's reconcile
    /// sets a ball, then its mode fits it, ball by ball): the fixture the page's mode gave it, in play or not; nothing
    /// where it has it (fit_ball)
    pub(crate) fn fit_due(&mut self, i: usize) {
        if self.room.pred_fit(i).is_some() {
            self.room.fit_ball(i);
        }
    }
    /// a ball gone (predict.rs remove): its fit with it
    pub(crate) fn fit_gone(&mut self, id: u8) {
        self.room.pred.as_mut().unwrap().foes.fit.retain(|e| e.0 != id);
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a predictor's room: the size and weight the page's mode gave this ball; None on a server and for any other ball
    pub(crate) fn pred_fit(&self, i: usize) -> Option<(f64, f64)> {
        let pr = self.pred.as_ref()?;
        let id = self.players[i].id;
        pr.foes.fit.iter().find(|e| e.0 == id).map(|e| (e.1, e.2))
    }
}
