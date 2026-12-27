//! Motors (contraptions.ts family A: spinner, pendulum and gears) as the TypeScript room plays them: a kinematic body of
//! the motor's solid parts (polygons, circles, and a gear's or CAD body's walls as chains, each with its own material
//! or the motor's), its angle a pure function of its clock (motorDegAt, cad.ts dsin and dcos), a follower turning
//! with its leader at a ratio. Before each step every motor is put where the tick before has it, turning at the speed
//! that brings it to this tick's angle (placeMotors, driveKinematic). A motor wired to a button keeps a clock m(t) =
//! m0 + rate (t - t0) the room sets from the button (run, stop, reverse or toggle), sent in its sync slot when it
//! changes. After the step a ball touching a deadly motor pops, and so does one squeezed into a motor, or by it into a
//! wall, deeper than the hazards' crushers allow (ctPops, unless the motor only pushes).
use super::ctread::{self, Ct, Fam, Part, RAD};
use super::{CtLive, CtWorld, CAT_WALL, MAT_REST};
use crate::room::{js_hypot, Room};
use serde_json::{json, Value};

/// movers.ts CRUSH_DEPTH
const CRUSH_DEPTH: f64 = 0.16;
const TAU: f64 = std::f64::consts::PI * 2.0;

/// a motor's clock: m(t) = m0 + rate (t - t0) ticks
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Clock {
    pub t0: f64,
    pub m0: f64,
    pub rate: f64,
}
pub fn clock_at(k: &Clock, t: f64) -> f64 {
    k.m0 + k.rate * (t - k.t0)
}
fn frac(v: f64) -> f64 {
    v - v.floor()
}
/// motorDegAt: a motor's angle (degrees) at clock m
pub fn motor_deg_at(c: &Ct, m: f64) -> f64 {
    let ph = c.phase.unwrap_or(0.0);
    if c.kind == "pendulum" {
        let (amp, per) = (c.amp.unwrap_or(60.0), c.period.unwrap_or(2.4));
        return c.angle + amp * crate::objects::dsin(TAU * (m / (60.0 * per) + ph / 360.0));
    }
    let sp = c.speed.unwrap_or(90.0);
    if c.swing {
        let (a0, a1) = (c.a0.unwrap_or(-45.0), c.a1.unwrap_or(45.0));
        let span = { let s = (a1 - a0).abs(); if s == 0.0 { 1.0 } else { s } };
        let u = frac((m * sp) / (60.0 * 2.0 * span) + ph / 360.0);
        let tri = if u < 0.5 { 2.0 * u } else { 2.0 - 2.0 * u };
        let e = if c.linear { tri } else { (1.0 - crate::objects::dcos(std::f64::consts::PI * tri)) / 2.0 };
        return c.angle + a0 + (a1 - a0) * e;
    }
    c.angle + ph + ((if c.dir_neg { -1.0 } else { 1.0 }) * sp * m) / 60.0
}

impl CtWorld {
    /// ctMotorDeg: a motor's angle in degrees at tick t, a follower by its leader
    pub fn motor_deg(&self, i: usize, t: f64, depth: u32) -> f64 {
        let lv = &self.list[i];
        let c = &lv.c;
        if let (Some(l), true) = (lv.lead, depth < 12) {
            let lc = &self.list[l].c;
            return c.angle + c.phase.unwrap_or(0.0) + c.ratio.unwrap_or(-1.0) * (self.motor_deg(l, t, depth + 1) - lc.angle);
        }
        motor_deg_at(c, lv.clock.map_or(t, |k| clock_at(&k, t)))
    }
    /// placeMotors: each motor's pose (angle in radians, spin) for the step to tick t
    pub fn motor_pose(&self, i: usize, t: f64) -> (f64, f64) {
        let (a0, a1) = (self.motor_deg(i, t - 1.0, 0), self.motor_deg(i, t, 0));
        let mut d = a1 - a0;
        d -= 360.0 * crate::room::js_round(d / 360.0);
        let w = a0 - 360.0 * (a0 / 360.0).floor();
        // (driveKinematic: setTransform at a0, angular velocity ((a1 - a0) RAD) / DT with a1 = w + d)
        (w * RAD, (((w + d) - w) * RAD) / crate::sim::DT)
    }
    /// the gears' leaders (a chain works; a loop is broken where it closes), in list order
    pub(super) fn gear_leads(&mut self) {
        for i in 0..self.list.len() {
            if self.list[i].fam != Fam::Motor {
                continue;
            }
            let Some(g) = self.list[i].c.gear.clone() else { continue };
            let Some(j) = self.list.iter().position(|q| q.c.id == g) else { continue };
            if self.list[j].fam != Fam::Motor {
                continue;
            }
            let (mut k, mut n) = (Some(j), 0);
            while let Some(kk) = k {
                if kk == i {
                    break;
                }
                let go = n < 12;
                n += 1;
                if !go {
                    break;
                }
                k = self.list[kk].lead;
            }
            if k == Some(i) {
                continue;
            }
            self.list[i].lead = Some(j);
        }
    }
}

/// buildContraptions for a motor: createBody({ type: 'kinematic', position, angle, allowSleep: false }), then a
/// fixture per solid part, as glass's (ctglass.rs), a wall part a chain (and one per hole) of its own material or the
/// motor's
pub(super) fn build_motor(w: i32, lv: &mut CtLive, wall_fr: f64, wall_rest: f64, slop: f64, shapes: &mut Vec<Value>, own_mats: &mut Vec<(i32, u8)>) {
    let c = &lv.c;
    let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => wall_fr };
    let rest = if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
    let h = unsafe { crate::tb2::tb_body_create(w, 1, c.x as f32, c.y as f32, lv.ha as f32, 0.0, 0.0, 1.0, 0) };
    let base = || json!({ "body": h, "type": "kinematic", "bullet": false, "kind": "wall", "sub": "ct", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "edge": null, "radius": null, "poly": null, "round": false });
    for p in &lv.parts {
        match p {
            Part::Poly(pts) => {
                unsafe { crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_WALL, 0xffff, 0, 2) };
                let hull = crate::room::traps::planck_hull(pts, slop * slop);
                let flat: Vec<f32> = hull.iter().flat_map(|q| [q.0 as f32, q.1 as f32]).collect();
                let sh = unsafe { crate::tb2::tb_shape_polygon(h, flat.as_ptr(), hull.len() as i32, crate::world::SKIN as f32) };
                let mut o = base();
                o["h"] = json!(sh);
                o["shape"] = json!("polygon");
                o["poly"] = json!(hull.iter().map(|q| [q.0, q.1]).collect::<Vec<_>>());
                shapes.push(o);
                own_mats.push((sh, c.mat));
                lv.shapes.push(sh);
            }
            Part::Circle(x, y, r) => {
                unsafe { crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_WALL, 0xffff, 0, 2) };
                let sh = unsafe { crate::tb2::tb_shape_circle(h, *x as f32, *y as f32, *r as f32) };
                let mut o = base();
                o["h"] = json!(sh);
                o["radius"] = json!(r);
                o["round"] = json!(true);
                // (a circle off its body's origin: its centre as a one-point "poly", for the corner fix's sweep and the
                // ghost-edge rule, sim.rs)
                if *x == 0.0 && *y == 0.0 {
                    o["shape"] = json!("circle");
                    o["round"] = json!(true);
                } else {
                    o["shape"] = json!("offcircle");
                    o["poly"] = json!([[x, y]]);
                }
                shapes.push(o);
                own_mats.push((sh, c.mat));
                lv.shapes.push(sh);
            }
            Part::Wall(wl) => {
                let mat = wl.mat.map_or(c.mat, |m| m as u8 + 1);
                let mut rings: Vec<(&[(f64, f64)], bool)> = vec![(&wl.pts, wl.closed)];
                for hole in wl.holes.as_deref().unwrap_or(&[]) {
                    rings.push((hole, true));
                }
                for (pts, closed) in rings {
                    let (calls, edges) = crate::world::chain_calls(h as f64, pts, closed, fr, rest);
                    let mut k = 0;
                    for cl in &calls {
                        let a = &cl.a;
                        unsafe {
                            match cl.name {
                                // (a kinematic body's shapes run the pre-solve: flags 2)
                                "tb_def" => crate::tb2::tb_def(0.0, a[1] as f32, a[2] as f32, a[3] as i32, a[4] as i32, a[5] as i32, 2),
                                "tb_shape_capsule" => {
                                    let sh = crate::tb2::tb_shape_capsule(h, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32);
                                    // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                                    if sh < 0 {
                                        k += 1;
                                        continue;
                                    }
                                    let mut o = base();
                                    o["h"] = json!(sh);
                                    o["shape"] = json!("chain");
                                    o["edge"] = json!(edges[k].to_vec());
                                    shapes.push(o);
                                    own_mats.push((sh, mat));
                                    lv.shapes.push(sh);
                                    k += 1;
                                }
                                _ => unreachable!(),
                            }
                        }
                    }
                }
            }
        }
    }
    lv.body = h;
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ctBefore's motors: the room's wired motors read their buttons (each press of a toggle flips it), a clock whose
    /// rate changes carries on from where it was at t - 1; then placeMotors
    pub(crate) fn motors_before(&mut self) {
        let t = self.tick as f64;
        // (a predictor's room is no authority: its wired motors' clocks are the page's word, contraptions.ts ctBefore's
        // `cw.auth`; predict_props.rs)
        let n = if self.pred.is_some() { 0 } else { self.ct.as_ref().map_or(0, |c| c.list.len()) };
        for i in 0..n {
            let (btn, act) = {
                let lv = &self.ct.as_ref().unwrap().list[i];
                match (lv.clock, lv.btn) {
                    (Some(_), Some(b)) => (b, lv.c.act.unwrap_or("run")),
                    _ => continue,
                }
            };
            let pressed = self.feats.get(btn).map_or(false, |f| f.s != 0);
            let lv = &mut self.ct.as_mut().unwrap().list[i];
            if act == "toggle" {
                if pressed && !lv.btn_was {
                    lv.on = !lv.on;
                }
                lv.btn_was = pressed;
            }
            let rate = match act {
                "run" => if pressed { 1.0 } else { 0.0 },
                "stop" => if pressed { 0.0 } else { 1.0 },
                "reverse" => if pressed { -1.0 } else { 1.0 },
                _ => if lv.on { 1.0 } else { 0.0 },
            };
            let k = lv.clock.unwrap();
            if rate != k.rate {
                lv.clock = Some(Clock { t0: t - 1.0, m0: clock_at(&k, t - 1.0), rate });
            }
        }
        self.place_motors();
    }
    /// placeMotors for this tick (driveKinematic: the pose, no linear speed, the spin)
    fn place_motors(&mut self) {
        let t = self.tick as f64;
        let Some(cw) = self.ct.as_ref() else { return };
        let poses: Vec<(i32, f64, f64, f64, f64)> = cw.list.iter().filter(|lv| lv.fam == Fam::Motor && lv.body >= 0).map(|lv| {
            let (a, w) = cw.motor_pose(lv.i, t);
            (lv.body, lv.hx, lv.hy, a, w)
        }).collect();
        for (h, x, y, a, w) in poses {
            self.sim.set_transform(h, x, y, a);
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, w);
        }
    }
    /// ctPops' motors (after the step): each motor's touching contacts (its newest first) with a live ball: a deadly
    /// motor pops it; else, unless it only pushes, a ball deeper into it than CRUSH_DEPTH, or pressed by it that deep
    /// into a wall, pops ('spike', nobody's)
    pub(crate) fn motor_pops(&mut self) {
        let Some(cw) = self.ct.as_mut() else { return };
        // (a predictor's room pops nobody: ctPops is the room's after stepWorld, never the page's; predict_props.rs)
        if self.pred.is_some() {
            cw.anvil_pops.clear();
            return;
        }
        // (first the balls an anvil popped as it slammed down: ctdrop.rs)
        let mut out: Vec<u8> = std::mem::take(&mut cw.anvil_pops);
        let cw = self.ct.as_ref().unwrap();
        let info = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
        let depth = |c: &crate::sim::Contact| (0..c.count).fold(0f64, |d, i| d.max(-c.sep[i]));
        let of_body = |h: i32| -> Vec<&crate::sim::Contact> {
            let mut v: Vec<&crate::sim::Contact> = self.sim.contacts.values().filter(|c| info(c.sa).map_or(false, |x| x.body == h) || info(c.sb).map_or(false, |x| x.body == h)).collect();
            v.sort_by(|a, b| b.made.cmp(&a.made));
            v
        };
        // (a deadly anvil falling onto a ball, at 3 tiles/s or more: a gravity map's, ctPops)
        if cw.grav > 0.0 {
            for lv in cw.list.iter().filter(|lv| lv.fam == Fam::Drop && lv.c.deadly && lv.drop.0 == 1 && lv.body >= 0) {
                let b = self.sim.body(lv.body);
                if js_hypot(b.vx, b.vy) < 3.0 {
                    continue;
                }
                for ct in of_body(lv.body) {
                    if !ct.touching || !ct.enabled {
                        continue;
                    }
                    let mine = info(ct.sa).map_or(false, |x| x.body == lv.body);
                    let Some(ball) = info(if mine { ct.sb } else { ct.sa }) else { continue };
                    if ball.kind == crate::sim::Kind::Ball && ball.ball_id != 0 {
                        out.push(ball.ball_id);
                    }
                }
            }
        }
        for lv in cw.list.iter().filter(|lv| lv.fam == Fam::Motor && lv.body >= 0) {
            for ct in of_body(lv.body) {
                if !ct.touching || !ct.enabled {
                    continue;
                }
                let mine = info(ct.sa).map_or(false, |x| x.body == lv.body);
                let Some(ball) = info(if mine { ct.sb } else { ct.sa }) else { continue };
                if ball.kind != crate::sim::Kind::Ball || !self.sim.body(ball.body).active {
                    continue;
                }
                if lv.c.deadly {
                    out.push(ball.ball_id);
                    continue;
                }
                if lv.c.crush_push {
                    continue;
                }
                let mut deep = depth(ct) > CRUSH_DEPTH;
                if !deep {
                    for c2 in of_body(ball.body) {
                        if std::ptr::eq(c2, ct) || !c2.touching || !c2.enabled {
                            continue;
                        }
                        let me = info(c2.sa).map_or(false, |x| x.body == ball.body);
                        let os = if me { c2.sb } else { c2.sa };
                        let Some(o) = info(os) else { continue };
                        if self.sim.body(o.body).dynamic {
                            continue;
                        }
                        if self.ts_wall(os, o) && depth(c2) > CRUSH_DEPTH {
                            deep = true;
                            break;
                        }
                    }
                }
                if deep {
                    out.push(ball.ball_id);
                }
            }
        }
        for id in out {
            if let Some(i) = self.players.iter().position(|p| p.id == id) {
                if self.players[i].alive {
                    self.pop(i, None, "spike", None);
                }
            }
        }
    }
    /// a shape whose body the TypeScript room tags kind 'wall' (any sub-kind: plain walls, doors, button walls, movers,
    /// contraptions' motors and glass, one-way walls, crumbling floor, a Sitter's block; and stair walls, loops, rails,
    /// kickers and a hole's core, sim.rs cat_walls and core_walls)
    pub(crate) fn ts_wall(&self, s: i32, o: &crate::sim::ShapeInfo) -> bool {
        o.kind == crate::sim::Kind::Wall || self.sim.oneway.contains_key(&s) || self.sim.sub_walls.contains(&s) || self.sitter_shape(s) || self.sim.cat_walls.contains(&s) || self.sim.core_walls.contains(&s)
    }
}

/// the motors' first poses (buildContraptions' placeMotors(cw, 0), its calls made right after the contraptions' bodies)
pub(super) fn place_first(cw: &mut CtWorld) {
    for i in 0..cw.list.len() {
        if cw.list[i].fam != Fam::Motor || cw.list[i].body < 0 {
            continue;
        }
        let (a, w) = cw.motor_pose(i, 0.0);
        let lv = &mut cw.list[i];
        // (the facade's cached state from createBody: the anchor, the start angle, still; each call only on a change)
        unsafe {
            if a != lv.ha {
                crate::tb2::tb_body_set_transform(lv.body, lv.hx as f32, lv.hy as f32, a as f32);
            }
            if w != 0.0 {
                crate::tb2::tb_body_set_angular_velocity(lv.body, w as f32);
            }
        }
        lv.pose0 = Some((a, w));
    }
}

/// a motor's wired button: the first button feature on its wire's cell
pub(super) fn wire_button(feats: &[crate::room::Feat], wire: (i64, i64)) -> Option<usize> {
    feats.iter().position(|f| f.kind == crate::room::FeatKind::Button && f.x as i64 == wire.0 && f.y as i64 == wire.1)
}
/// a motor's clock as built: rate 1 for stop and reverse (it runs till pressed), 0 for run and toggle
pub(super) fn first_clock(c: &Ct) -> Option<Clock> {
    c.wire.map(|_| Clock { t0: 0.0, m0: 0.0, rate: if matches!(c.act, Some("stop") | Some("reverse")) { 1.0 } else { 0.0 } })
}
#[allow(dead_code)]
fn _uses(_: &ctread::CtBody) {}
