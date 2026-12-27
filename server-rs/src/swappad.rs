use super::{Event, Room};

/// constants.ts TEAM_MECH.pad
const PAD_RADIUS: f64 = 0.25;
const PAD_REST: u32 = 90;
/// constants.ts POWER.swapSafe
const SWAP_SAFE: u32 = 18;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// tileRules' pad lock: let go once the ball is off the pad it landed on
    pub(crate) fn pad_lock_off(&mut self, i: usize, x: f64, y: f64, r: f64) {
        let Some(lp) = self.players[i].pw.pad_lock else { return };
        let f = &self.feats[lp];
        let (dx, dy) = (x - f.cx, y - f.cy);
        if dx * dx + dy * dy >= (r + PAD_RADIUS) * (r + PAD_RADIUS) {
            self.players[i].pw.pad_lock = None;
        }
    }
    /// tileRules' 'swappad' case for ball i on pad fi (its centre at x, y, radius r): true when it traded places
    pub(crate) fn pad_rule(&mut self, i: usize, fi: usize, x: f64, y: f64, r: f64) -> bool {
        let f = &self.feats[fi];
        let Some(pi) = f.pair else { return false };
        let (dx, dy) = (x - f.cx, y - f.cy);
        if f.s == 0 || self.feats[pi].s == 0 || self.players[i].pw.pad_lock == Some(fi) || self.players[i].frozen > 0 || dx * dx + dy * dy >= (r + PAD_RADIUS) * (r + PAD_RADIUS) {
            return false;
        }
        self.pad_swap(i, fi, pi)
    }
    /// Room.slingable: alive, with a body, not flying, frozen or in a cannon
    fn pad_slingable(&self, k: usize) -> bool {
        let q = &self.players[k];
        q.alive && q.h >= 0 && !self.flying(k) && q.frozen == 0 && !self.in_cannon(k)
    }
    /// Room.padSwap
    fn pad_swap(&mut self, i: usize, fi: usize, pi: usize) -> bool {
        let (pcx, pcy, pl) = (self.feats[pi].cx, self.feats[pi].cy, self.feats[pi].layer);
        let mut o: Option<usize> = None;
        let mut bd = f64::INFINITY;
        for k in 0..self.players.len() {
            if k == i || self.players[k].team == 0 || !self.pad_slingable(k) || self.floor_of(k) != pl {
                continue;
            }
            let b = self.sim.body(self.players[k].h);
            let d = (b.px - pcx) * (b.px - pcx) + (b.py - pcy) * (b.py - pcy);
            let rr = self.radius_of(k) + PAD_RADIUS;
            if d < rr * rr && d < bd {
                bd = d;
                o = Some(k);
            }
        }
        let Some(o) = o else { return false };
        let (ax, ay) = { let b = self.sim.body(self.players[i].h); (b.px, b.py) };
        let (bx, by) = { let b = self.sim.body(self.players[o].h); (b.px, b.py) };
        let (Some(mine), Some(theirs)) = (self.swap_spot(i, bx, by), self.swap_spot(o, ax, ay)) else { return false };
        let t = self.tick;
        let (hp, ho) = (self.players[i].h, self.players[o].h);
        self.sim.set_transform(hp, mine.0, mine.1, 0.0);
        self.sim.set_transform(ho, theirs.0, theirs.1, 0.0);
        for (q, at, pad) in [(i, mine, pi), (o, theirs, fi)] {
            let p = &mut self.players[q];
            p.ppx = at.0;
            p.ppy = at.1;
            p.swap_safe = t + SWAP_SAFE;
            p.pw.portal_ready = p.pw.portal_ready.max(t + 30);
            p.pw.pad_lock = Some(pad);
        }
        self.set_feat(fi, 0, t + PAD_REST);
        self.set_feat(pi, 0, t + PAD_REST);
        let (a, b) = (self.players[i].id, self.players[o].id);
        self.events.push(Event::SwapPad { a, b, ax: mine.0, ay: mine.1, bx: theirs.0, by: theirs.1, pads: (fi, pi) });
        true
    }
}
