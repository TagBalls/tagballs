//! Cannonball launchers (contraptions.ts family 'launch') on a top-down map, as the TypeScript room plays them: LAUNCH_POOL
//! cannonballs each (a bullet body, a circle of the launcher's disc radius, heavy, a little drag, out of play until fired),
//! fired along the launcher's arrow at `power` tiles a second every `period` s from `phase` s (by the tick alone) or on
//! each press of its wire's button: the first one not out, else the one out longest, put just past the launcher's rim.
//! One is gone after `life` s, or (vanish 'wall', the default top-down) after a step in which it began touching a static
//! wall (shotWall, any 'wall' sub-kind). Sync slots: one per cannonball (SLOT_SHOT: out or not, the tick it was fired,
//! place and speed).
use super::cthinge::{damping, DynBody};
use super::ctread::{self, CtBody};
use super::{CtLive, CAT_LIP};
use crate::room::{js_round, Room};
use serde_json::Value;

/// contraptions.ts LAUNCH_POOL
pub const LAUNCH_POOL: usize = 3;

/// a launcher's cannonball radius (its disc's, else 0.45)
fn ball_r(lv: &CtLive) -> f64 {
    match ctread::body_of(&lv.c) {
        CtBody::Disc { r, .. } => r,
        _ => 0.45,
    }
}

/// buildLauncher (top-down): its cannonballs, each a dynamic bullet body at the anchor with one circle, out of play
pub(super) fn build_launcher(w: i32, lv: &mut CtLive, grav: bool, shapes: &mut Vec<Value>) {
    let c = lv.c.clone();
    let r = ball_r(lv);
    let dens = 0.6 * c.mass.unwrap_or(8.0);
    for _ in 0..LAUNCH_POOL {
        let mut b = DynBody::new(w, c.x, c.y, 0.0, true);
        b.circle(0.0, 0.0, r, dens, 0.2, 0.5, 0xffff & !CAT_LIP, shapes);
        // (none on a gravity map)
        damping(b.h, if grav { 0.0 } else { 0.15 }, 0.0);
        lv.bdamp = if grav { 0.0 } else { 0.15 };
        unsafe { crate::tb2::tb_body_enable(b.h, 0) };
        lv.shots.push(b.h);
        lv.bmass.push(b.mass);
        lv.bcent.push((b.cx, b.cy));
        lv.shot_at.push(0);
        lv.shapes.extend(b.shapes.iter().copied());
    }
}

/// everyTick: every `period` s from `phase` s, by the tick alone
fn every_tick(t: i64, period: f64, phase: f64) -> bool {
    let p = 1i64.max(js_round(period * 60.0) as i64);
    (((t - js_round(phase * 60.0) as i64) % p) + p) % p == 0
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// dropsAndShots for launcher i (ctBefore, in list order with the droppers): cannonballs past their life gone, then
    /// one fired when its timer or button says
    pub(crate) fn shots_before(&mut self, i: usize) {
        let t = self.tick as i64;
        let (life, timer, btn, shots, at) = {
            let lv = &self.ct.as_ref().unwrap().list[i];
            let trig = lv.c.trig.unwrap_or(if lv.c.wire.is_some() { "button" } else { "timer" });
            (js_round(lv.c.life.unwrap_or(4.0) * 60.0) as i64, trig == "timer", lv.btn, lv.shots.clone(), lv.shot_at.clone())
        };
        for k in 0..shots.len() {
            if at[k] != 0 && t - at[k] >= life {
                self.ct.as_mut().unwrap().list[i].shot_at[k] = 0;
                self.sim.set_active(shots[k], false);
            }
        }
        let fire = if timer {
            let c = &self.ct.as_ref().unwrap().list[i].c;
            every_tick(t, c.period.unwrap_or(3.0), c.phase.unwrap_or(0.0))
        } else if let Some(b) = btn {
            let pr = self.feats.get(b).map_or(false, |f| f.s != 0);
            let lv = &mut self.ct.as_mut().unwrap().list[i];
            let go = pr && !lv.btn_was;
            lv.btn_was = pr;
            go
        } else {
            false
        };
        if !fire {
            return;
        }
        let lv = &self.ct.as_ref().unwrap().list[i];
        let at = &lv.shot_at;
        // (the first one not out, else the one out longest)
        let k = at.iter().position(|a| *a == 0).unwrap_or_else(|| {
            let lo = *at.iter().min().unwrap();
            at.iter().position(|a| *a == lo).unwrap()
        });
        let (ux, uy) = ctread::turn_of(lv.c.angle);
        let go = ball_r(lv) + 0.6;
        let pw = lv.c.power.unwrap_or(14.0);
        let (h, hx, hy) = (lv.shots[k], lv.hx, lv.hy);
        self.sim.set_active(h, true);
        self.sim.set_transform(h, hx + ux * go, hy + uy * go, 0.0);
        self.sim.set_velocity(h, ux * pw, uy * pw);
        self.sim.set_angular_velocity(h, 0.0);
        self.ct.as_mut().unwrap().list[i].shot_at[k] = t;
    }
    /// ctAfter's cannonballs: one that began touching a static wall this step is gone (vanish 'wall': shotWall)
    pub(crate) fn shots_after(&mut self) {
        let Some(cw) = self.ct.as_ref() else { return };
        if !cw.list.iter().any(|lv| !lv.shots.is_empty()) {
            return;
        }
        let info = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
        // (each launcher's hits, in the order the touches began; the set of shots hit)
        let mut hit: Vec<(usize, usize)> = vec![];
        for tc in &self.sim.touches {
            let crate::sim::Touch::Begin(sa, sb) = *tc;
            for (s, o) in [(sa, sb), (sb, sa)] {
                let Some(si) = info(s) else { continue };
                let Some((li, k)) = cw.list.iter().find_map(|lv| lv.shots.iter().position(|&h| h == si.body).map(|k| (lv.i, k))) else { continue };
                // (the default: 'wall' top-down, 'time' on a gravity map)
                if cw.list[li].c.vanish.unwrap_or(if cw.grav > 0.0 { "time" } else { "wall" }) != "wall" {
                    continue;
                }
                let Some(oi) = info(o) else { continue };
                if self.sim.body(oi.body).stat && self.ts_wall(o, oi) && !hit.contains(&(li, k)) {
                    hit.push((li, k));
                }
            }
        }
        for (li, k) in hit {
            let h = self.ct.as_ref().unwrap().list[li].shots[k];
            self.sim.set_active(h, false);
            self.ct.as_mut().unwrap().list[li].shot_at[k] = 0;
        }
    }
}
