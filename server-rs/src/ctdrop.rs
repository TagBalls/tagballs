//! Anvil droppers (contraptions.ts family 'drop') on a top-down map, as the TypeScript room plays them: the anvil is a
//! dynamic prop of the dropper's body, held out of play in its dropper (no gravity, heavy drag), dropped on a timer
//! (every `period` s from `phase` s, by the tick alone), on its wire's button (each press) or when a ball comes under it
//! (within its reach); ANVIL_FALL ticks later it slams down where its shadow was (anvilSlam: every ball and prop under it
//! is put just outside it, moving away at ANVIL_SHOVE, a deadly one's balls pop after the step), and `regrow` s after the
//! drop it's back in the dropper. Sync slots: the anvil's (SLOT_FREE), then the dropper's phase and drop tick (SLOT_DROP).
use super::cthinge::{damping, fixtures, DynBody};
use super::ctread::{self, Fam};
use super::{CtLive, CAT_LIP, MAT_REST, METAL_DENS};
use crate::room::{js_hypot, js_round, Room};
use serde_json::Value;

/// contraptions.ts ANVIL_FALL (ticks), ANVIL_SHOVE (tiles/s)
const ANVIL_FALL: i64 = 36;
const ANVIL_SHOVE: f64 = 10.0;
/// CT.dropper.dflt.len: how far under it a ball sets a zone dropper off (a gravity map)
const DROP_LEN: f64 = 14.0;

/// buildContraptions for a dropper (top-down): its anvil's body and fixtures, no gravity, its drag, out of play
/// (a gravity map's: lighter drag, and in play, held by its gravity scale)
#[allow(clippy::too_many_arguments)]
pub(super) fn build_drop(w: i32, lv: &mut CtLive, wall_fr: f64, wall_rest: f64, slop: f64, grav: bool, shapes: &mut Vec<Value>) {
    let c = lv.c.clone();
    let dens = 0.6 * c.mass.unwrap_or(4.0) * if c.mat == 6 { METAL_DENS } else { 1.0 };
    let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => wall_fr };
    let rest = if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
    let mut b = DynBody::new(w, c.x, c.y, lv.ha, false);
    fixtures(&mut b, &lv.parts, dens, dens, fr, rest, 0xffff & !CAT_LIP, slop, shapes);
    unsafe { crate::tb2::tb_body_set_gravity_scale(b.h, 0.0) };
    let (ld, ad) = if grav { (0.05, 0.3) } else { (6.0, 6.0) };
    damping(b.h, ld, 0.0);
    damping(b.h, ld, ad);
    lv.ldamp = ld;
    if !grav {
        unsafe { crate::tb2::tb_body_enable(b.h, 0) };
    }
    lv.body = b.h;
    lv.shapes = b.shapes.clone();
    lv.cents = b.cents.clone();
    lv.mass = b.mass;
    lv.cx = b.cx;
    lv.cy = b.cy;
}

/// everyTick: every `period` s from `phase` s, by the tick alone
fn every_tick(t: i64, period: f64, phase: f64) -> bool {
    let p = 1i64.max(js_round(period * 60.0) as i64);
    (((t - js_round(phase * 60.0) as i64) % p) + p) % p == 0
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// dropsAndShots for droppers (ctBefore, after the motors): what drops now, anvils held, slammed down or back home
    pub(crate) fn drops_before(&mut self) {
        let t = self.tick as i64;
        let n = self.ct.as_ref().map_or(0, |c| c.list.len());
        let grav = self.ct.as_ref().map_or(false, |c| c.grav > 0.0);
        for i in 0..n {
            let (fam, regrow, trig, btn) = {
                let lv = &self.ct.as_ref().unwrap().list[i];
                (lv.fam, js_round(lv.c.regrow.unwrap_or(4.0) * 60.0) as i64, lv.c.trig.unwrap_or("timer"), lv.btn)
            };
            if fam == Fam::Launch {
                self.shots_before(i);
                continue;
            }
            if fam != Fam::Drop {
                continue;
            }
            {
                let lv = &mut self.ct.as_mut().unwrap().list[i];
                if lv.drop.0 != 0 && t >= lv.drop.1 + regrow {
                    lv.drop.0 = 0;
                }
            }
            if self.ct.as_ref().unwrap().list[i].drop.0 == 0 {
                let go = match trig {
                    "timer" => {
                        let c = &self.ct.as_ref().unwrap().list[i].c;
                        every_tick(t, c.period.unwrap_or(4.0), c.phase.unwrap_or(0.0))
                    }
                    "zone" => self.ball_under(i, grav),
                    _ => match btn {
                        Some(b) => {
                            let pr = self.feats.get(b).map_or(false, |f| f.s != 0);
                            let lv = &mut self.ct.as_mut().unwrap().list[i];
                            let go = pr && !lv.btn_was;
                            lv.btn_was = pr;
                            go
                        }
                        None => false,
                    },
                };
                if go {
                    self.ct.as_mut().unwrap().list[i].drop = (1, t);
                }
            }
            let (h, hx, hy, ha, ph, t0) = {
                let lv = &self.ct.as_ref().unwrap().list[i];
                (lv.body, lv.hx, lv.hy, lv.ha, lv.drop.0, lv.drop.1)
            };
            if ph == 0 {
                // (held: in the dropper, still; top-down out of play, on a gravity map its gravity off)
                self.sim.set_transform(h, hx, hy, ha);
                self.sim.set_velocity(h, 0.0, 0.0);
                self.sim.set_angular_velocity(h, 0.0);
                if grav {
                    self.ct_set_gscale(h, 0.0);
                } else if self.sim.body(h).active {
                    self.sim.set_active(h, false);
                }
            } else if ph == 1 && t == t0 && grav {
                // (let go: it falls, with a small push down to start)
                self.ct_set_gscale(h, 1.0);
                self.sim.set_velocity(h, 0.0, 3.0);
            } else if ph == 1 && !grav && t >= t0 + ANVIL_FALL {
                // (down it comes, a block where its shadow was)
                self.ct.as_mut().unwrap().list[i].drop.0 = 2;
                self.sim.set_transform(h, hx, hy, ha);
                self.sim.set_velocity(h, 0.0, 0.0);
                self.sim.set_active(h, true);
                self.anvil_slam(i);
            }
        }
    }
    /// ballUnder: a ball in play within the dropper's reach × 0.7 + 0.8 of where it lands (top-down), or under it
    /// within its `len` tiles (a gravity map)
    fn ball_under(&self, i: usize, grav: bool) -> bool {
        let lv = &self.ct.as_ref().unwrap().list[i];
        let half = lv.reach * 0.7 + 0.3;
        let len = lv.c.len.unwrap_or(DROP_LEN);
        self.sim.shapes.iter().flatten().filter(|s| s.kind == crate::sim::Kind::Ball).any(|s| {
            let b = self.sim.body(s.body);
            b.active && b.dynamic && if grav { (b.px - lv.hx).abs() < half && b.py > lv.hy && b.py < lv.hy + len } else { js_hypot(b.px - lv.hx, b.py - lv.hy) < half + 0.5 }
        })
    }
    /// anvilSlam: every dynamic body in play under the anvil (within its fixture's radius: a circle's, else 0.5) put
    /// just outside it along the way from its middle, moving away at ANVIL_SHOVE; a deadly anvil's balls pop after the
    /// step (the world's body list: the newest ball first)
    fn anvil_slam(&mut self, i: usize) {
        let (h, hx, hy, deg, deadly, parts) = {
            let lv = &self.ct.as_ref().unwrap().list[i];
            (lv.body, lv.hx, lv.hy, lv.c.angle, lv.c.deadly, lv.parts.clone())
        };
        // (the balls by their bodies, newest first, then every other dynamic body)
        let mut balls: Vec<(i64, i32, u8)> = self.players.iter().filter(|p| p.h >= 0).map(|p| (p.born, p.h, p.id)).collect();
        balls.sort_by(|a, b| b.0.cmp(&a.0));
        let mut list: Vec<(i32, Option<u8>)> = balls.iter().map(|b| (b.1, Some(b.2))).collect();
        for b in self.sim.bodies.iter() {
            if b.dynamic && !list.iter().any(|q| q.0 == b.h) {
                list.push((b.h, None));
            }
        }
        for (bh, ball) in list {
            let b = self.sim.body(bh);
            if !b.dynamic || !b.active || bh == h {
                continue;
            }
            let (px, py, ang) = (b.px, b.py, b.angle);
            let r = self.slam_radius(bh);
            if !ctread::near_body(&parts, hx, hy, deg, px, py, r) {
                continue;
            }
            if let (true, Some(id)) = (deadly, ball) {
                self.ct.as_mut().unwrap().anvil_pops.push(id);
            }
            let (mut dx, mut dy) = (px - hx, py - hy);
            let dl = js_hypot(dx, dy);
            if dl < 1e-6 {
                (dx, dy) = (1.0, 0.0);
            } else {
                (dx, dy) = (dx / dl, dy / dl);
            }
            let mut k = 0;
            while k < 40 && ctread::near_body(&parts, hx, hy, deg, px + dx * k as f64 * 0.1, py + dy * k as f64 * 0.1, r + 0.02) {
                k += 1;
            }
            self.sim.set_transform(bh, px + dx * k as f64 * 0.1, py + dy * k as f64 * 0.1, ang);
            self.sim.set_velocity(bh, dx * ANVIL_SHOVE, dy * ANVIL_SHOVE);
        }
    }
    /// a body's newest fixture as anvilSlam sizes it: a circle's radius, else 0.5
    fn slam_radius(&self, h: i32) -> f64 {
        let own = self.ct.as_ref().and_then(|cw| cw.list.iter().find(|lv| lv.body == h || lv.planks.contains(&h))).map(|lv| if lv.planks.is_empty() { lv.shapes.last().copied() } else { None });
        let info = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
        let s = match own {
            Some(Some(sh)) => info(sh),
            _ => self.sim.shapes.iter().flatten().find(|x| x.body == h),
        };
        match s {
            Some(x) if x.circle || x.poly.as_ref().map_or(false, |p| p.len() == 1) => x.radius,
            _ => 0.5,
        }
    }
}
