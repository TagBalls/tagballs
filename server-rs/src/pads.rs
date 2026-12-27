use super::*;

/// instant boosts and bombs set off in a tick, room-wide, at most
pub const PAD_CAP: u32 = 24;

/// this tick's instant pads (Room.pads)
#[derive(Default, Clone, Debug)]
pub struct Pads {
    /// the tick the counts are of
    tick: u32,
    /// boosts and bombs set off this tick
    pub fired: u32,
    /// the bombs gone off this tick
    bombs: Vec<usize>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// is feature `fi` (a boost, bomb or orb) an instant pad: the map's padInstant, and no timer of its own above 0
    pub(crate) fn pad_now(&self, fi: usize) -> bool {
        matches!(self.feats[fi].rest, None | Some(0)) && self.map_def["padInstant"] == Value::Bool(true)
    }
    fn pads_now(&mut self) -> &mut Pads {
        let t = self.tick;
        let p = &mut self.pads;
        if p.tick != t {
            p.tick = t;
            p.fired = 0;
            p.bombs.clear();
        }
        p
    }
    /// may instant pad `fi` fire for ball `i` now: it has left it since its last, the cap not reached (and a bomb not
    /// gone off this tick); if so it counts, and the ball is marked as on it
    pub(crate) fn pad_take(&mut self, i: usize, fi: usize) -> bool {
        if self.players[i].pad_in.contains(&fi) {
            return false;
        }
        let bomb = self.feats[fi].kind == FeatKind::Bomb;
        let p = self.pads_now();
        if p.fired >= PAD_CAP || (bomb && p.bombs.contains(&fi)) {
            return false;
        }
        p.fired += 1;
        if bomb {
            p.bombs.push(fi);
        }
        self.players[i].pad_in.push(fi);
        true
    }
    /// a bomb set off by a button (no ball on it): the cap and once a tick, no ball marked
    pub(crate) fn pad_take_bomb(&mut self, fi: usize) -> bool {
        let p = self.pads_now();
        if p.fired >= PAD_CAP || p.bombs.contains(&fi) {
            return false;
        }
        p.fired += 1;
        p.bombs.push(fi);
        true
    }
    /// an instant bomb went off: every live ball in its trigger counts as fired, so none sets it off again till it leaves
    pub(crate) fn pad_bomb_marks(&mut self, fi: usize) {
        let (cx, cy, tr, l) = (self.feats[fi].cx, self.feats[fi].cy, self.phys.bomb_trigger, self.feats[fi].layer);
        for k in 0..self.players.len() {
            let p = &self.players[k];
            if !p.alive || p.h < 0 || p.pad_in.contains(&fi) || self.floor_of(k) != l {
                continue;
            }
            let b = self.sim.body(p.h);
            let (dx, dy) = (b.px - cx, b.py - cy);
            if dx * dx + dy * dy < tr * tr {
                self.players[k].pad_in.push(fi);
            }
        }
    }
    /// the instant pads ball `i` at (x, y), radius r, has left (tile_rules, each tick)
    pub(crate) fn pad_left(&mut self, i: usize, x: f64, y: f64, r: f64) {
        if self.players[i].pad_in.is_empty() {
            return;
        }
        let (br, tr) = (self.phys.boost_radius, self.phys.bomb_trigger);
        let feats = &self.feats;
        self.players[i].pad_in.retain(|&fi| {
            let f = &feats[fi];
            let (dx, dy) = (x - f.cx, y - f.cy);
            let reach = if f.kind == FeatKind::Bomb { tr } else { r + br };
            dx * dx + dy * dy < reach * reach
        });
    }
}
