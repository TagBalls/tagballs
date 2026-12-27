//! Moving platforms on a side-view gravity map (shared/trapWorld.ts trapsBefore and trapsAfter with tw.gravity, and
//! traps.ts trapHit's squeeze on one): each solid mover's kinematic body driven from its pose for the tick before to
//! this tick's (driveKinematic, as traps.rs movers_before does on a top-down map); a platform that moves carries the
//! balls standing on its top (standsOn: the face whose normal points most up, within RIDE_GAP), along its top and down
//! with it, every ball body in the world's list (newest first: the players' balls and a mini-game's foes, dungeon.rs);
//! after the step a ball that left a platform it rode keeps the platform's way, one that landed on a moving platform
//! takes its own speed relative to it (TrapRules.tick's trapHit squeezes a ball between a mover and a wall, 'crush',
//! traps.rs, as top-down). Crushers push like a moving wall and carry no one; moving floors are built and carry no one.
use super::traps::MoverKind;
use super::*;

/// RIDE_GAP: how far over a platform's top a ball still stands on it
const RIDE_GAP: f64 = 0.12;

/// a ball riding a platform this step: its body, the mover, the way it was carried (tiles a tick)
#[derive(Clone, Debug)]
pub struct Ride {
    h: i32,
    m: usize,
    dx: f64,
    dy: f64,
}

/// local: a point in a box's frame (a along u, b across)
fn local(x: f64, y: f64, ux: f64, uy: f64, px: f64, py: f64) -> (f64, f64) {
    let (dx, dy) = (px - x, py - y);
    (dx * ux + dy * uy, -dx * uy + dy * ux)
}
/// standsOn: is a ball (centre px, py, radius r) on top of a mover (box ux, uy, hw, hh) at (x, y): that face's normal
fn stands_on(ux: f64, uy: f64, hw: f64, hh: f64, x: f64, y: f64, px: f64, py: f64, r: f64, slack: f64) -> Option<(f64, f64)> {
    let (a, c) = local(x, y, ux, uy, px, py);
    let (ua, vb) = (-uy, -ux);
    if ua.abs() >= vb.abs() {
        let s = if ua >= 0.0 { 1.0 } else { -1.0 };
        let d = s * a - hw - r;
        if d < -0.12 || d > slack || c.abs() > hh + r * 0.5 {
            return None;
        }
        return Some((s * ux, s * uy));
    }
    let s = if vb >= 0.0 { 1.0 } else { -1.0 };
    let d = s * c - hh - r;
    if d < -0.12 || d > slack || a.abs() > hw + r * 0.5 {
        return None;
    }
    Some((-s * uy, s * ux))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ballsOf: every active ball body, the world's list's order (newest first): (body, radius, floor: floorOfBody, a
    /// multi-layer map's, custom-layer-grav-hazards; a mini-game's foes on the ground)
    fn gm_balls(&self, skip_air: bool) -> Vec<(i32, f64, i64)> {
        let mut v: Vec<(i64, i32, f64, i64)> = vec![];
        for k in 0..self.players.len() {
            let h = self.players[k].h;
            // (rideless: in the air or a cannon, cannon.rs)
            if h < 0 || !self.sim.bodies[h as usize].active || (skip_air && (self.airborne(k) || self.in_cannon(k))) {
                continue;
            }
            v.push((self.players[k].born, h, self.radius_of(k), self.floor_of(k) as i64));
        }
        for (born, h, r) in self.dg_bodies() {
            v.push((born, h, r, 0));
        }
        v.sort_by(|a, b| b.0.cmp(&a.0));
        v.into_iter().map(|x| (x.1, x.2, x.3)).collect()
    }
    /// trapsBefore's movers on a gravity map (a platform carries only the balls on its own floor: `floorOf(b) !== m.l`)
    pub(crate) fn grav_movers_before(&mut self) {
        let t = self.tick as f64;
        let mut balls: Option<Vec<(i32, f64, i64)>> = None;
        let mut list: Vec<Ride> = vec![];
        for i in 0..self.traps.movers.len() {
            let (x0, y0) = self.traps.mover_pose(i, t - 1.0, &self.feats);
            let (x1, y1) = self.traps.mover_pose(i, t, &self.feats);
            if let Some(h) = self.traps.mover_bodies.get(i).copied().flatten() {
                self.sim.set_transform(h, x0, y0, 0.0);
                self.sim.set_velocity(h, (x1 - x0) / crate::sim::DT, (y1 - y0) / crate::sim::DT);
                self.sim.set_angular_velocity(h, 0.0);
            }
            let (dx, dy) = (x1 - x0, y1 - y0);
            if dx == 0.0 && dy == 0.0 {
                continue;
            }
            let m = &self.traps.movers[i];
            if m.kind != MoverKind::Platform {
                continue;
            }
            let (ux, uy, hw, hh, ml) = (m.b.ux, m.b.uy, m.hw, m.hh, m.b.l);
            let bl = balls.get_or_insert_with(|| self.gm_balls(true)).clone();
            for (h, r, fl) in bl {
                if fl != ml {
                    continue;
                }
                let (px, py, ang) = { let b = self.sim.body(h); (b.px, b.py, b.angle) };
                let Some(n) = stands_on(ux, uy, hw, hh, x0, y0, px, py, r, RIDE_GAP) else { continue };
                let dn = dx * n.0 + dy * n.1;
                let (cx, cy) = if dn > 0.0 { (dx - dn * n.0, dy - dn * n.1) } else { (dx, dy) };
                list.push(Ride { h, m: i, dx: cx, dy: cy });
                self.sim.set_transform(h, px + cx, py + cy, ang);
            }
        }
        self.traps.rides = list;
    }
    /// trapsAfter on a gravity map
    pub(crate) fn grav_movers_after(&mut self) {
        let t = self.tick as f64;
        let was = std::mem::take(&mut self.traps.rides);
        let mut riding: Vec<i32> = vec![];
        for r in &was {
            riding.push(r.h);
            let (x1, y1) = self.traps.mover_pose(r.m, t, &self.feats);
            let m = &self.traps.movers[r.m];
            let (px, py) = { let b = self.sim.body(r.h); (b.px, b.py) };
            let rad = self.gm_radius(r.h);
            if stands_on(m.b.ux, m.b.uy, m.hw, m.hh, x1, y1, px, py, rad, RIDE_GAP).is_some() {
                continue;
            }
            let (vx, vy) = (self.sim.body(r.h).vx, self.sim.body(r.h).vy);
            self.sim.set_velocity(r.h, vx + r.dx * 60.0, vy + r.dy * 60.0);
        }
        let mut balls: Option<Vec<(i32, f64, i64)>> = None;
        for i in 0..self.traps.movers.len() {
            let m = &self.traps.movers[i];
            if m.kind != MoverKind::Platform {
                continue;
            }
            let (ux, uy, hw, hh, l) = (m.b.ux, m.b.uy, m.hw, m.hh, m.b.l);
            let (x1, y1) = self.traps.mover_pose(i, t, &self.feats);
            let (x2, y2) = self.traps.mover_pose(i, t + 1.0, &self.feats);
            let (dx, dy) = (x2 - x1, y2 - y1);
            if dx == 0.0 && dy == 0.0 {
                continue;
            }
            let bl = balls.get_or_insert_with(|| self.gm_balls(true)).clone();
            for (h, r, fl) in bl {
                if riding.contains(&h) || fl != l {
                    continue;
                }
                let (px, py) = { let b = self.sim.body(h); (b.px, b.py) };
                let Some(n) = stands_on(ux, uy, hw, hh, x1, y1, px, py, r, RIDE_GAP) else { continue };
                let dn = dx * n.0 + dy * n.1;
                let (cx, cy) = if dn > 0.0 { (dx - dn * n.0, dy - dn * n.1) } else { (dx, dy) };
                let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
                self.sim.set_velocity(h, vx - cx * 60.0, vy - cy * 60.0);
            }
        }
    }
    /// a ball body's radius (trapWorld.ts radiusOf: its fixture's)
    fn gm_radius(&self, h: i32) -> f64 {
        if let Some(k) = self.players.iter().position(|p| p.h == h) {
            return self.radius_of(k);
        }
        self.dg_bodies().into_iter().find(|b| b.1 == h).map_or(0.475, |b| b.2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stands_on_top() {
        // (a flat platform 3 wide at y 11.2: a ball resting on it, one beside it, one under it)
        assert_eq!(stands_on(1.0, 0.0, 1.5, 0.2, 14.0, 11.2, 14.5, 11.2 - 0.2 - 0.475, 0.475, RIDE_GAP), Some((0.0, -1.0)));
        assert!(stands_on(1.0, 0.0, 1.5, 0.2, 14.0, 11.2, 17.0, 10.5, 0.475, RIDE_GAP).is_none());
        assert!(stands_on(1.0, 0.0, 1.5, 0.2, 14.0, 11.2, 14.0, 11.9, 0.475, RIDE_GAP).is_none());
    }
}
