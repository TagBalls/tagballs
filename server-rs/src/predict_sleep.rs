//! A ball at rest in a predictor opened mid-map (pred-b13; room-wasm `pred_sleep`). Nothing a server plays reads this
//! file: only a predictor's room (Room.pred) gets here, and only when the page asks.
//!
//! A snapshot gives a ball's place, speed and spin, not the impulses Box2D carries in its contacts from step to step
//! (the warm start). A ball wedged between walls closer than its size (Lockhart's Mars balls in their pockets, up to
//! 0.22 tiles into three walls) rests there on those impulses, friction's among them, and more than one set of them
//! holds a ball in such a place. A predictor made at the map's start settled with the room and has the room's; one made
//! mid-map starts from none, moves the ball 0.02 to 0.05 tiles in its first step, and after every snapshot's reset
//! again: put back each time, its impulses settle on another set than the room's, one that does not hold the ball still.
//!
//! So the page says which balls the snapshots show at rest (client.ts marsRest), and the predictor puts each to sleep
//! once the step's sets are in (Box2D's own sleep: b2Body_SetAwake). A sleeping body keeps its place; a body touching it
//! wakes it in that step's collision, as Box2D wakes any sleeper, and it then moves by the step's own solve. Its row
//! keeps the speed and spin it was set with (Box2D answers zero for a sleeper), so a snapshot that says the same again
//! changes nothing and it sleeps on; a set that changes anything wakes it first, and the page asks again if it is
//! still at rest. A ball touching another moving body is left awake: Box2D would put that one to sleep with it.
use super::*;
use crate::tb2;

#[derive(Default)]
pub struct PredSleep {
    /// asked for since the last step: the balls to put to sleep once the step's sets are in
    ask: Vec<u8>,
    /// asleep by pred_sleep: the body, and the speed and spin it was set with
    held: Vec<(i32, f64, f64, f64)>,
}

impl super::predict::Pred {
    fn sleep_h(&self, id: u8) -> Option<i32> {
        self.room.players.iter().find(|p| p.id == id).map(|p| p.h).or_else(|| self.mars_h(id)).or_else(|| self.big_h(id)).filter(|&h| h >= 0)
    }
    /// the page's word for a ball: at rest (asleep from the next step, once its sets are in) or not (awake now)
    pub fn sleep(&mut self, id: u8, on: bool) {
        self.sleep.ask.retain(|&x| x != id);
        if on {
            self.sleep.ask.push(id);
        } else if let Some(h) = self.sleep_h(id) {
            self.sleep_wake(h);
        }
    }
    /// is this ball asleep by pred_sleep (tests)
    pub fn asleep(&self, id: u8) -> bool {
        self.sleep_h(id).is_some_and(|h| self.sleep.held.iter().any(|x| x.0 == h))
    }
    /// a set of this body that changes anything wakes it first (predict.rs set)
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn sleep_set(&mut self, h: i32, on: bool, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64) {
        if self.sleep.held.is_empty() {
            return;
        }
        let b = self.room.sim.body(h);
        if on != b.active || x != b.px || y != b.py || a != b.angle || vx != b.vx || vy != b.vy || w != b.w {
            self.sleep_wake(h);
        }
    }
    /// a body gone (predict.rs remove): no longer held
    pub(crate) fn sleep_gone(&mut self, id: u8) {
        self.sleep.ask.retain(|&x| x != id);
        if let Some(h) = self.sleep_h(id) {
            self.sleep.held.retain(|x| x.0 != h);
        }
    }
    /// a held body awake again, Box2D's speed and spin the ones its row has (a woken body's are zero)
    fn sleep_wake(&mut self, h: i32) {
        let Some(k) = self.sleep.held.iter().position(|x| x.0 == h) else { return };
        self.sleep.held.remove(k);
        let b = self.room.sim.body(h);
        let (vx, vy, w) = (b.vx, b.vy, b.w);
        unsafe {
            tb2::tb_body_set_awake(h, 1);
            tb2::tb_body_set_velocity(h, vx as f32, vy as f32);
            tb2::tb_body_set_angular_velocity(h, w as f32);
        }
    }
    /// before a step, the sets in: each ball asked for goes to sleep, unless it touches another moving body
    pub(crate) fn sleep_before(&mut self) {
        if self.sleep.ask.is_empty() {
            return;
        }
        for id in std::mem::take(&mut self.sleep.ask) {
            let Some(h) = self.sleep_h(id) else { continue };
            let sim = &self.room.sim;
            if self.sleep.held.iter().any(|x| x.0 == h) || !sim.body(h).active {
                continue;
            }
            let body_of = |s: i32| sim.shapes.get(s as usize).and_then(|x| x.as_ref()).map(|x| x.body);
            let moving = |s: i32| body_of(s).is_some_and(|o| o != h && !sim.body(o).stat);
            if sim.contacts.values().any(|c| c.touching && ((body_of(c.sa) == Some(h) && moving(c.sb)) || (body_of(c.sb) == Some(h) && moving(c.sa)))) {
                continue;
            }
            let b = sim.body(h);
            let keep = (h, b.vx, b.vy, b.w);
            unsafe { tb2::tb_body_set_awake(h, 0) };
            if unsafe { tb2::tb_body_is_awake(h) } == 0 {
                self.sleep.held.push(keep);
            }
        }
        // (a player's ball Box2D took to sleep with it, a touch the books did not have: awake again as it was)
        for i in 0..self.room.players.len() {
            let h = self.room.players[i].h;
            if h < 0 || !self.room.sim.body(h).active || self.sleep.held.iter().any(|x| x.0 == h) || unsafe { tb2::tb_body_is_awake(h) } != 0 {
                continue;
            }
            let b = self.room.sim.body(h);
            let (vx, vy, w) = (b.vx, b.vy, b.w);
            unsafe {
                tb2::tb_body_set_awake(h, 1);
                tb2::tb_body_set_velocity(h, vx as f32, vy as f32);
                tb2::tb_body_set_angular_velocity(h, w as f32);
            }
            let held = &mut self.sleep.held;
            held.retain(|x| unsafe { tb2::tb_body_is_awake(x.0) } == 0);
        }
    }
    /// after a step: a ball still asleep keeps the speed and spin it was set with in its row; one a touch woke is held
    /// no more
    pub(crate) fn sleep_after(&mut self) {
        if self.sleep.held.is_empty() {
            return;
        }
        let sim = &mut self.room.sim;
        self.sleep.held.retain(|&(h, vx, vy, w)| {
            if unsafe { tb2::tb_body_is_awake(h) } != 0 {
                return false;
            }
            let b = &mut sim.bodies[h as usize];
            b.vx = vx;
            b.vy = vy;
            b.w = w;
            true
        });
    }
}

#[cfg(test)]
mod tests {
    use super::super::predict::{Pred, ROW};
    use serde_json::{json, Value};

    fn open() -> Pred {
        let map: Value = serde_json::from_str(include_str!("../maps/objects-ctf.json")).unwrap();
        let base = crate::room::base::game(&json!({ "map": map }));
        let mut p = Pred::open(&map, &base);
        p.mars_ball(252, 0.975, 2.0, 0.5, 0.6, 0.5042016806722689, 0.5042016806722689);
        p.set(252, true, 10.0, 8.0, 0.0, 3e-8, -2e-8, 5e-8);
        p
    }
    fn row(p: &Pred, id: f64) -> Vec<f64> {
        p.out.chunks_exact(ROW).find(|r| r[0] == id).unwrap().to_vec()
    }

    /// a ball put to sleep stays where it is, its row keeps the speed and spin it was set with, and the same set again
    /// leaves it asleep; a set that changes its place wakes it
    #[test]
    fn pred_sleep_holds_and_wakes_on_a_set() {
        let mut p = open();
        p.sleep(252, true);
        assert!(!p.asleep(252), "asleep from the next step, not before");
        for t in 1..=5 {
            p.step(t, 1);
            assert!(p.asleep(252));
            p.set(252, true, 10.0, 8.0, 0.0, 3e-8, -2e-8, 5e-8);
        }
        let r = row(&p, 252.0);
        assert_eq!((r[1], r[2], r[3], r[5], r[6], r[7]), (1.0, 10.0, 8.0, 3e-8, -2e-8, 5e-8));
        p.set(252, true, 10.5, 8.0, 0.0, 3e-8, -2e-8, 5e-8);
        assert!(!p.asleep(252));
        p.step(6, 1);
        assert!(!p.asleep(252));
        // (and off by the page's word)
        p.sleep(252, true);
        p.step(7, 1);
        assert!(p.asleep(252));
        p.sleep(252, false);
        assert!(!p.asleep(252));
    }

    /// a ball rolling into a sleeping one wakes it in the step they touch, and it moves; with nothing asked, the same
    /// ball in the same world is never asleep (the control)
    #[test]
    fn pred_sleep_wakes_on_a_touch() {
        for ask in [true, false] {
            let mut p = open();
            if ask {
                p.sleep(252, true);
            }
            p.ball(1, 1);
            p.set(1, true, 7.5, 8.0, 0.0, 6.0, 0.0, 0.0);
            let (mut slept, mut woke) = (0, 0);
            for t in 1..=60 {
                p.step(t, 1);
                if p.asleep(252) {
                    slept += 1;
                } else if slept > 0 && woke == 0 {
                    woke = t;
                }
            }
            let r = row(&p, 252.0);
            if ask {
                assert!(slept > 3 && woke > 0, "slept {slept} steps, woke at {woke}");
                assert!(r[2] > 10.01, "the touch moved it: x {}", r[2]);
            } else {
                assert_eq!(slept, 0);
                assert!(r[2] > 10.01);
            }
        }
    }
}
