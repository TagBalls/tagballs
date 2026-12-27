//! Glass panes (contraptions.ts, the 'glass' family) as the TypeScript room plays them: a kinematic body of the pane's
//! parts (userData kind 'wall', sub 'ct': a wall to the balls, its own material or none, never the tile's), solid
//! until something dynamic meets it at its `hit` speed or more along the contact's normal (glassHit, the first
//! pre-solve listener: that contact and every later one with the pane that step go through, sim.rs), broken after the
//! step (ctAfter: out of play, back `regrow` seconds later, or never with regrow 0), whole again before a step once
//! nothing dynamic is in its way (ctBefore, glassBlocked). Its sync slot carries 0, the ticks to its regrowing, or
//! 65535; the bot brain reads its `until` (brainProps.ts "g").
use super::ctread::{self, Part};
use super::{CtLive, Fam, CAT_WALL, MAT_REST};
use crate::room::{js_round, Room};
use serde_json::{json, Value};

/// CT.glass.dflt.regrow (seconds)
const GLASS_REGROW: f64 = 5.0;

/// buildContraptions for a glass pane: createBody({ type: 'kinematic', position, angle, allowSleep: false }), then a
/// fixture per part (a polygon through planck's hull, a circle as it is): density 0, its material's friction and
/// bounce or the walls', category CAT_WALL
pub(super) fn build_glass(w: i32, lv: &mut CtLive, wall_fr: f64, wall_rest: f64, slop: f64, shapes: &mut Vec<Value>, own_mats: &mut Vec<(i32, u8)>) {
    let c = &lv.c;
    let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => wall_fr };
    let rest = if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
    let h = unsafe { crate::tb2::tb_body_create(w, 1, c.x as f32, c.y as f32, lv.ha as f32, 0.0, 0.0, 1.0, 0) };
    for p in &lv.parts {
        unsafe { crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_WALL, 0xffff, 0, 2) };
        let (sh, shape) = match p {
            Part::Poly(pts) => {
                let hull = crate::room::traps::planck_hull(pts, slop * slop);
                let flat: Vec<f32> = hull.iter().flat_map(|q| [q.0 as f32, q.1 as f32]).collect();
                let sh = unsafe { crate::tb2::tb_shape_polygon(h, flat.as_ptr(), hull.len() as i32, crate::world::SKIN as f32) };
                let poly: Vec<[f64; 2]> = hull.iter().map(|q| [q.0, q.1]).collect();
                (sh, json!({ "shape": "polygon", "radius": null, "round": false, "poly": poly }))
            }
            // (a circle off its body's origin: its centre as a one-point "poly", for the corner fix's sweep, sim.rs)
            Part::Circle(x, y, r) => {
                let sh = unsafe { crate::tb2::tb_shape_circle(h, *x as f32, *y as f32, *r as f32) };
                let round = *x == 0.0 && *y == 0.0;
                (sh, if round { json!({ "shape": "circle", "radius": r, "round": true, "poly": null }) } else { json!({ "shape": "offcircle", "radius": r, "round": true, "poly": [[x, y]] }) })
            }
            Part::Wall(_) => panic!("a glass pane's CAD body isn't played here"),
        };
        let mut o = json!({ "h": sh, "body": h, "type": "kinematic", "bullet": false, "kind": "wall", "sub": "ct", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "edge": null });
        for (k, v) in shape.as_object().unwrap() {
            o[k] = v.clone();
        }
        shapes.push(o);
        own_mats.push((sh, c.mat));
        lv.shapes.push(sh);
    }
    lv.body = h;
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ctAfter's first part: each pane hit hard enough this step (in the order hit) breaks: out of play until its
    /// regrow tick, or for good
    pub(crate) fn glass_after(&mut self) {
        let breaks = match self.sim.props.as_mut() {
            Some(b) if !b.breaks.is_empty() => std::mem::take(&mut b.breaks),
            _ => return,
        };
        let t = self.tick as i64;
        for li in breaks {
            let lv = &mut self.ct.as_mut().unwrap().list[li];
            if lv.body < 0 || lv.until != 0 {
                continue;
            }
            let s = lv.c.regrow.unwrap_or(GLASS_REGROW);
            lv.until = if s > 0.0 { t + js_round(s * 60.0) as i64 } else { -1 };
            let h = lv.body;
            self.sim.set_active(h, false);
        }
    }
    /// ctBefore (after trapsBefore): a broken pane whole again at its regrow tick once nothing dynamic is inside it
    pub(crate) fn ct_before(&mut self) {
        // (a multi-layer map: each crate's place before the step, ctlayers.rs)
        self.crate_pre();
        let Some(cw) = self.ct.as_ref() else { return };
        // (wired motors' rates, then placeMotors: ctmotor.rs)
        if cw.list.iter().any(|lv| lv.fam == Fam::Motor) {
            self.motors_before();
        }
        // (droppers: ctdrop.rs)
        if self.ct.as_ref().unwrap().list.iter().any(|lv| lv.fam == Fam::Drop || lv.fam == Fam::Launch) {
            self.drops_before();
        }
        let cw = self.ct.as_ref().unwrap();
        let t = self.tick as i64;
        let due: Vec<usize> = cw.list.iter().filter(|lv| lv.fam == Fam::Glass && lv.body >= 0 && lv.until > 0 && t >= lv.until).map(|lv| lv.i).collect();
        for li in due {
            if self.glass_blocked(li) {
                continue;
            }
            let lv = &mut self.ct.as_mut().unwrap().list[li];
            lv.until = 0;
            let h = lv.body;
            self.sim.set_active(h, true);
        }
        // (springs: hinges back to their start, slides to rest: cthinge.rs)
        self.springs_before();
    }
    /// glassBlocked: any dynamic body in play within its fixture's radius (a circle's; 0.6 for any other) and 0.05 of
    /// the pane where it stands
    fn glass_blocked(&self, li: usize) -> bool {
        let cw = self.ct.as_ref().unwrap();
        let lv = &cw.list[li];
        for b in self.sim.bodies.iter().filter(|b| b.dynamic && b.active) {
            let r = self.first_fixture_radius(b.h);
            if ctread::near_body(&lv.parts, lv.hx, lv.hy, lv.c.angle, b.px, b.py, r + 0.05) {
                return true;
            }
        }
        false
    }
    /// one of the Sitter blocks' shapes (kind 'wall', sub 'sitter' on the TypeScript side)
    pub(crate) fn sitter_shape(&self, s: i32) -> bool {
        self.sitters.iter().any(|q| q.sh == s)
    }
    /// a body's getFixtureList() (its newest fixture) as glassBlocked sizes it: a circle's radius, else 0.6
    fn first_fixture_radius(&self, h: i32) -> f64 {
        // (a contraption's body: its last shape made; any other dynamic body here has one shape)
        let own = self.ct.as_ref().and_then(|cw| cw.list.iter().find(|lv| lv.body == h)).and_then(|lv| lv.shapes.last().copied());
        let info = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
        let s = match own {
            Some(sh) => info(sh),
            None => self.sim.shapes.iter().flatten().find(|x| x.body == h),
        };
        match s {
            Some(x) if x.circle || x.poly.as_ref().map_or(false, |p| p.len() == 1) => x.radius,
            _ => 0.6,
        }
    }
}
