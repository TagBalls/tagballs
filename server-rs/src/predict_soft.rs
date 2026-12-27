//! Bouncy walls at a crawl in the page's predictor. Nothing a server plays reads this
//! file: only a predictor's room (Room.pred) gets here.
//!
//! A slow hit on a bouncy wall reads two things from the steps before (softbounce.rs): which bouncy contacts were
//! pressed in the last step (a ball resting on one never bounces), and each body's last soft bounce (a repeat within
//! the streak leaves at half). A room plays every tick once, so they are always the tick before's. The page's predictor
//! plays a tick again after every snapshot: the balls are put back where the snapshot has them, a few ticks ago, and the
//! ticks since are replayed. The memory was not put back with them, so the replay of a slow hit the page had already
//! predicted read that very hit as the one before: a repeat at half the speed out, where the room bounced it in full,
//! and the ball snapped back for a round trip on every slow hit. And the world's step counter, which dates the last
//! bounce, counts the replayed steps too, so a streak ran out several times sooner than the room's.
//!
//! So the memory is kept after every step by the step's tick (`soft_keep`), each bounce as its age in steps, and a step
//! that does not follow the last one played (a replay's first, or one past a gap) starts from the memory of the tick
//! before it (`soft_rewind`): the steps a replay plays read what the room's own read at those ticks.
use super::softbounce::SoftMem;
use std::collections::VecDeque;

/// how many ticks of the memory are kept (as predict_grav.rs's: over any replay's length)
const HIST: usize = 96;

#[derive(Default)]
pub struct PredSoft {
    /// the tick of the last step played
    last: Option<u32>,
    /// the memory after each step, by the step's tick, oldest first; none while there has been nothing to remember
    hist: VecDeque<(u32, SoftMem)>,
}

#[cfg(test)]
thread_local! {
    /// the test's control: nothing put back (as before)
    pub static NO_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

impl super::predict::Pred {
    /// before the step of `tick`: where it does not follow the last step played, the bouncy-wall memory as it was after
    /// the tick before it (the newest kept at or before that one, that much older; none kept: nothing remembered)
    pub(crate) fn soft_rewind(&mut self, tick: u32) {
        let r = &mut self.room;
        let s = &mut r.pred.as_mut().unwrap().soft;
        let Some(last) = s.last else { return };
        if tick == last.wrapping_add(1) {
            return;
        }
        #[cfg(test)]
        if NO_BACK.with(|o| o.get()) {
            return;
        }
        while s.hist.back().map_or(false, |x| x.0 >= tick) {
            s.hist.pop_back();
        }
        match s.hist.back() {
            Some((t, m)) => r.sim.soft_put(m, (tick - 1 - t) as u64),
            None => r.sim.soft_put(&SoftMem::default(), 0),
        }
    }
    /// after the step of `tick`: the memory kept
    pub(crate) fn soft_keep(&mut self, tick: u32) {
        let r = &mut self.room;
        let m = r.sim.soft_mem();
        let s = &mut r.pred.as_mut().unwrap().soft;
        s.last = Some(tick);
        while s.hist.back().map_or(false, |x| x.0 >= tick) {
            s.hist.pop_back();
        }
        if s.hist.is_empty() && m == SoftMem::default() {
            return;
        }
        s.hist.push_back((tick, m));
        while s.hist.len() > HIST {
            s.hist.pop_front();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::predict::Pred;
    use super::super::softbounce::tests::{lab, lab_map, place, R, WALL};

    const T0: u32 = 1000;
    const N: usize = 150;
    type St = [u64; 6];

    fn bits(b: &crate::sim::Body) -> St {
        [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
    }
    fn fl(s: &St) -> [f64; 6] {
        s.map(f64::from_bits)
    }
    /// the room (a server's own steps): the ball sent at the bouncy right wall at `speed` from 0.25 tiles off, no key;
    /// its state before the first step and after each of N
    fn room_run(speed: f64) -> Vec<St> {
        let (mut room, i) = lab("bouncy", false, false);
        place(&mut room, i, WALL - R - 0.25, 7.5, speed, 0.0);
        let h = room.players[i].h;
        room.sim.set_angular_velocity(h, 0.0);
        let mut out = vec![bits(room.sim.body(h))];
        for _ in 0..N {
            room.players[i].keys = 0;
            room.step();
            out.push(bits(room.sim.body(h)));
        }
        out
    }
    fn open() -> Pred {
        let (map, base) = lab_map("bouncy", false, false);
        let mut p = Pred::open(&map, &base);
        p.ball(1, 1);
        p
    }
    fn put(p: &mut Pred, s: &St) {
        let v = fl(s);
        p.set(1, true, v[0], v[1], v[2], v[3], v[4], v[5]);
        p.keys(1, 0, 0);
    }
    fn at(p: &Pred) -> St {
        bits(p.room.sim.body(p.room.players[0].h))
    }
    /// the page: after each tick t the ball put back where the room had it `lag` ticks before, and the ticks since
    /// replayed (as the page does on every snapshot); the first tick whose replayed end is not the room's, to the bit
    fn page_run(srv: &[St], lag: usize) -> Option<usize> {
        let mut p = open();
        for t in 1..=N {
            let k0 = t.saturating_sub(lag).max(1);
            put(&mut p, &srv[k0 - 1]);
            for k in k0..=t {
                p.step(T0 + k as u32, 1);
            }
            if at(&p) != srv[t] {
                return Some(t);
            }
        }
        None
    }

    /// the predictor's own steps are the room's: the same ball in the same box, stepped straight through, is the same
    /// to the bit at every tick (what the replay check below stands on)
    #[test]
    fn pred_soft_straight_is_the_room() {
        for speed in [1.0, 2.0, 4.0] {
            let srv = room_run(speed);
            let mut p = open();
            put(&mut p, &srv[0]);
            for t in 1..=N {
                p.step(T0 + t as u32, 1);
                assert_eq!(at(&p), srv[t], "speed {speed} tick {t}: predictor {:?} room {:?}", fl(&at(&p)), fl(&srv[t]));
            }
        }
    }

    #[test]
    fn pred_soft_hit_replays_as_the_room() {
        for speed in [0.5, 1.0, 2.0] {
            let srv = room_run(speed);
            // (the room did bounce it softly: a plain wall gives back under 0.06, Box2D's own bounce 2.5 or more)
            let out = srv.iter().map(|s| -f64::from_bits(s[3])).fold(0.0, f64::max);
            assert!(out > 0.3 && out < 2.5, "speed {speed}: the room's bounce {out}");
            for lag in [1, 2, 4, 6, 8] {
                assert_eq!(page_run(&srv, lag), None, "speed {speed} lag {lag}: the replay left the room's path");
                super::NO_BACK.with(|o| o.set(true));
                let off = page_run(&srv, lag);
                super::NO_BACK.with(|o| o.set(false));
                assert!(off.is_some(), "speed {speed} lag {lag}: the control saw nothing");
            }
        }
    }
}
