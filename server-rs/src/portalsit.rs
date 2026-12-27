use super::{gate_touch, FeatKind, Room};
use std::sync::OnceLock;

#[cfg(test)]
thread_local! {
    /// a test's control: portal-sit-2 off on this thread
    pub(crate) static STILL_OFF_TRY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
#[cfg(test)]
thread_local! {
    /// a test's control: portal-sit-2's back-side window off on this thread (the speed rule kept)
    pub(crate) static SIT_WINDOW_OFF_TRY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
/// portal-sit-2's window: how long (ticks) the arrival on a back side and its sitter cannot tag each other
pub const SIT_WINDOW: u32 = 30;
/// the window ends early once the two centres are more than this far apart (tiles)
pub const SIT_WINDOW_APART: f64 = 2.0;
/// portal-sit-2 off (the control: the arriving ball keeps all its speed, as 13s): PORTAL_SIT_STILL_OFF=1
pub(crate) fn still_off() -> bool {
    #[cfg(test)]
    if STILL_OFF_TRY.with(|c| c.get()) {
        return true;
    }
    static OFF: OnceLock<bool> = OnceLock::new();
    *OFF.get_or_init(|| std::env::var("PORTAL_SIT_STILL_OFF").as_deref() == Ok("1"))
}
/// the speed (vx, vy) a ball keeps coming out on side (ux, uy) of the sitter (the side's unit axis, away from it): its
/// part toward the sitter dropped, the rest kept (portal-sit-2)
pub(crate) fn sit_speed(vx: f64, vy: f64, ux: f64, uy: f64) -> (f64, f64) {
    let along = vx * ux + vy * uy;
    if along >= 0.0 || still_off() {
        (vx, vy)
    } else {
        (vx - along * ux, vy - along * uy)
    }
}

/// the gap left between the arriving ball and the sitter (tiles)
pub const SIT_GAP: f64 = 0.05;
/// a moving body that is not a player's ball (a puck, a crate) this near the spot blocks it (tiles)
const SIT_BODY_NEAR: f64 = 2.5;
/// a mine this near the spot blocks it (tiles)
const SIT_MINE_NEAR: f64 = 1.5;

/// the four sides tried, in order, for a ball that went in along (ax, ay) (screen axes: y grows down)
pub(crate) fn sit_sides(ax: f64, ay: f64) -> [(f64, f64); 4] {
    let (up, down, left, right) = ((0.0, -1.0), (0.0, 1.0), (-1.0, 0.0), (1.0, 0.0));
    if ax.abs() > ay.abs() {
        let (m, o) = if ax > 0.0 { (right, left) } else { (left, right) };
        if ay > 0.0 { [m, down, up, o] } else { [m, up, down, o] }
    } else if ay != 0.0 {
        let (m, o) = if ay > 0.0 { (down, up) } else { (up, down) };
        if ax > 0.0 { [m, right, left, o] } else { [m, left, right, o] }
    } else {
        [up, left, right, down]
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a ball sitting on the exit at (x, y) on layer l covering it completely, the first in player order
    pub(crate) fn exit_sitter(&self, i: usize, x: f64, y: f64, l: u8) -> Option<usize> {
        let pr = self.phys.portal_radius;
        (0..self.players.len()).find(|&o| {
            let p = &self.players[o];
            if o == i || !p.alive || p.h < 0 || !self.sim.body(p.h).active || p.pw.fl.floor != l || self.flying(o) || self.in_cannon(o) {
                return false;
            }
            let rs = self.radius_of(o);
            let b = self.sim.body(p.h);
            let (dx, dy) = (b.px - x, b.py - y);
            rs > pr && dx * dx + dy * dy <= (rs - pr) * (rs - pr)
        })
    }
    /// a map whose solid things under the balls are its tiles and features only (else the exit shove as before); the
    /// room says RoomInfo `sit: 2` only where this holds (session.rs), so the page guesses no other map
    pub(crate) fn sit_map_ok(&self) -> bool {
        self.layers.is_none() && self.ct.is_none() && self.pit.is_none() && self.pieces.is_none() && self.grav.is_none() && self.sim.ground.is_none() && self.mars.is_empty() && self.eggs.egg.is_none() && self.cannons.is_empty() && !self.fo.objs
    }
    /// a ball of radius r at (x, y) on layer l fits there with nothing in the way (`exit`: the exit portal itself)
    fn sit_clear(&self, i: usize, x: f64, y: f64, r: f64, l: u8, exit: Option<usize>) -> bool {
        if x - r < 0.0 || y - r < 0.0 || x + r > self.w as f64 || y + r > self.h as f64 {
            return false;
        }
        let (grid, by_cell) = (self.grid_on(l), self.cells_on(l));
        for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                // (only the tiles the disc itself overlaps)
                let nx = (cx as f64).max(x.min((cx + 1) as f64));
                let ny = (cy as f64).max(y.min((cy + 1) as f64));
                if (x - nx) * (x - nx) + (y - ny) * (y - ny) >= r * r {
                    continue;
                }
                if self.solid_at_z(cx, cy, true, l) || matches!(grid[cy as usize][cx as usize], ' ' | '*' | 'G' | 'd' | 'D') {
                    return false;
                }
                for &fi in &by_cell[(cy * self.w as i64 + cx) as usize] {
                    if Some(fi) == exit {
                        continue;
                    }
                    let f = &self.feats[fi];
                    match f.kind {
                        FeatKind::Spawn | FeatKind::Speed | FeatKind::Endzone | FeatKind::Exit | FeatKind::Checkpoint => {}
                        // (a gate fills its tile but a diagonal one, which only its triangle)
                        FeatKind::Gate if !gate_touch(x, y, r, f.x, f.y, f.diag, self.phys.gate_inset) => {}
                        _ => return false,
                    }
                }
            }
        }
        // (what reaches past its own tile: a bomb's trigger, a hole's pull, a mine)
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        for ty in fy - 1..=fy + 1 {
            for tx in fx - 1..=fx + 1 {
                if tx < 0 || ty < 0 || tx >= self.w as i64 || ty >= self.h as i64 {
                    continue;
                }
                for &fi in &by_cell[(ty * self.w as i64 + tx) as usize] {
                    let f = &self.feats[fi];
                    let (dx, dy) = (x - f.cx, y - f.cy);
                    let reach = self.phys.bomb_trigger + SIT_GAP;
                    if f.kind == FeatKind::Bomb && dx * dx + dy * dy < reach * reach {
                        return false;
                    }
                }
            }
        }
        if self.holes.is_some() && (0..self.feats.len()).any(|fi| self.hole_block(fi, x, y)) {
            return false;
        }
        if self.pz.mines.iter().any(|m| m.l == l && (m.x - x) * (m.x - x) + (m.y - y) * (m.y - y) < SIT_MINE_NEAR * SIT_MINE_NEAR) {
            return false;
        }
        if self.deadly_on(l).map_or(false, |d| d.touch(x, y, r + 0.04)) {
            return false;
        }
        // (no other ball, alive or not, while its body is in the world)
        for (o, p) in self.players.iter().enumerate() {
            if o == i || p.h < 0 || !self.sim.body(p.h).active {
                continue;
            }
            let b = self.sim.body(p.h);
            let lim = r + self.radius_of(o) + SIT_GAP / 2.0;
            if (b.px - x) * (b.px - x) + (b.py - y) * (b.py - y) < lim * lim {
                return false;
            }
        }
        for (h, b) in self.sim.bodies.iter_h() {
            if !b.active || !(b.dynamic || b.kin) || self.players.iter().any(|p| p.h == h as i32) {
                continue;
            }
            if (b.px - x) * (b.px - x) + (b.py - y) * (b.py - y) < SIT_BODY_NEAR * SIT_BODY_NEAR {
                return false;
            }
        }
        true
    }
    /// where ball i comes out beside exit (tx, ty) on layer l that ball `s` covers, going in along (ax, ay), the side's
    /// axis (away from the sitter) and its place in sit_sides order (2 and 3: the back sides); None: every side blocked
    pub(crate) fn sit_spot(&self, i: usize, s: usize, tx: f64, ty: f64, l: u8, ax: f64, ay: f64, exit: Option<usize>) -> Option<(f64, f64, f64, f64, usize)> {
        let (r, rs) = (self.radius_of(i), self.radius_of(s));
        let d = r + rs + SIT_GAP;
        let b = self.sim.body(self.players[s].h);
        let (sx, sy) = (b.px, b.py);
        sit_sides(ax, ay).into_iter().enumerate().map(|(k, (ux, uy))| if ux != 0.0 { (sx + ux * d, ty, ux, uy, k) } else { (tx, sy + uy * d, ux, uy, k) }).find(|&(x, y, _, _, _)| self.sit_clear(i, x, y, r, l, exit))
    }
    /// portal-sit at a portal's exit (tx, ty) on layer l, ball i having gone in at (x, y) by the portal at (ex, ey):
    /// the spot beside the exit when a ball covers it, the side clear and the map plain, the side's axis (away from the
    /// sitter: sit_speed), the sitter and the side's place in sit_sides order; None: the exit as before
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn portal_sit(&self, i: usize, x: f64, y: f64, ex: f64, ey: f64, tx: f64, ty: f64, l: u8, exit: Option<usize>) -> Option<(f64, f64, f64, f64, usize, usize)> {
        if self.phys.portal_shove_radius <= 0.0 || !self.sit_map_ok() {
            return None;
        }
        let s = self.exit_sitter(i, tx, ty, l)?;
        let p = &self.players[i];
        let b = self.sim.body(p.h);
        // (the way it went in: its velocity; at rest, the way it last moved, else from it to the entrance's middle)
        let (mut ax, mut ay) = (b.vx, b.vy);
        if ax * ax + ay * ay < 1e-6 {
            (ax, ay) = (x - p.ppx, y - p.ppy);
        }
        if ax * ax + ay * ay < 1e-12 {
            (ax, ay) = (ex - x, ey - y);
        }
        self.sit_spot(i, s, tx, ty, l, ax, ay, exit).map(|(x, y, ux, uy, k)| (x, y, ux, uy, s, k))
    }
    /// portal-sit-2's window: ball i landed beside sitter s on side k of sit_sides at this tick; on a back side (k 2 or
    /// 3) the two cannot tag each other for SIT_WINDOW ticks (one window per arrival, a newer trip's replaces it)
    pub(crate) fn sit_window_open(&mut self, i: usize, s: usize, k: usize) {
        #[cfg(test)]
        if SIT_WINDOW_OFF_TRY.with(|c| c.get()) {
            return;
        }
        if k < 2 || still_off() {
            return;
        }
        let (a, b) = (self.players[i].id, self.players[s].id);
        self.sit_window.retain(|w| w.0 != a);
        self.sit_window.push((a, b, self.tick + SIT_WINDOW));
    }
    /// the window between balls a and b (ids, either order) holds this tick
    pub(crate) fn sit_window_holds(&self, a: u8, b: u8) -> bool {
        self.sit_window.iter().any(|w| ((w.0 == a && w.1 == b) || (w.0 == b && w.1 == a)) && self.tick < w.2)
    }
    /// each tick before the touches: a window ends at its tick (the two still touching: a touch now, as a grab shield
    /// running out), or early once either is gone, popped or out of the world, or their centres are over 2 tiles apart
    pub(crate) fn sit_window_tick(&mut self) {
        if self.sit_window.is_empty() {
            return;
        }
        let mut ws = std::mem::take(&mut self.sit_window);
        let mut now: Vec<(u8, u8)> = vec![];
        ws.retain(|&(a, b, until)| {
            let (Some(ia), Some(ib)) = (self.idx(a), self.idx(b)) else { return false };
            let (pa, pb) = (&self.players[ia], &self.players[ib]);
            if !pa.alive || !pb.alive || pa.h < 0 || pb.h < 0 || !self.sim.body(pa.h).active || !self.sim.body(pb.h).active {
                return false;
            }
            let (ba, bb) = (self.sim.body(pa.h), self.sim.body(pb.h));
            let (dx, dy) = (ba.px - bb.px, ba.py - bb.py);
            if dx * dx + dy * dy > SIT_WINDOW_APART * SIT_WINDOW_APART {
                return false;
            }
            if self.tick >= until {
                if self.sim.touching_balls(pa.shape).contains(&b) && !self.contacts.iter().any(|&(x, y)| (x == a && y == b) || (x == b && y == a)) {
                    now.push((a, b));
                }
                return false;
            }
            true
        });
        self.sit_window = ws;
        self.contacts.extend(now);
    }
}
