//! Box movement on side-view gravity maps (shared/boxy.ts): a map setting (MapDef.gravityStyle 'box') and a custom
//! game's rule ('boxy': 0 the map's, 1 on, 2 off). Everyone plays a small box that never rolls (shapes.ts SHAPE_BOX: the
//! Cube's outline at the ball's area, physics.ts shapeFixtures: no friction, angular drag SHAPE_SPIN_DAMP, a fixed
//! rotation), moved by applyInput's Nimble path with BOXY's numbers, a wall slide and a wall jump (gravity.rs
//! grav_input asks box_* here). The pre-solve: a box meets plain walls dead, no bounce (sim.rs). The snapshot carries
//! the shape block (SNAP_SHAPE_MARK: the shape, then each live box's id and angle, always 0). Room.shapeNow (the world's
//! shape, physics.ts setBallShape) is set when a map's world is made and before every step; createBall and fitBall
//! build a ball as it says (fit_ball rebuilds one that differs, so a rule change in play turns every ball over).
use super::*;
use crate::sim::KEY_LEFT;
use crate::sim::KEY_RIGHT;

/// shapes.ts SHAPE_BOX (SHAPE_COUNT: past the shape rule's picks)
pub const SHAPE_BOX: u8 = 5;
/// shapes.ts SNAP_SHAPE_MARK
pub const SNAP_SHAPE_MARK: u8 = 0xbd;
/// shapes.ts SHAPE_SPIN_DAMP: a shaped ball's angular drag
const SHAPE_SPIN_DAMP: f64 = 1.6;
/// boxy.ts BOXY
pub(crate) const BX_RUN: f64 = 9.0;
pub(crate) const BX_ACCEL: f64 = 110.0;
pub(crate) const BX_STOP: f64 = 120.0;
pub(crate) const BX_AIR_ACCEL: f64 = 50.0;
pub(crate) const BX_AIR_STOP: f64 = 14.0;
pub(crate) const BX_HIGH: f64 = 4.5;
pub(crate) const BX_HOP: f64 = 1.2;
const BX_APEX_BAND: f64 = 4.0;
const BX_APEX_MUL: f64 = 0.6;
pub(crate) const BX_FALL_MUL: f64 = 1.7;
pub(crate) const BX_MAX_FALL: f64 = 17.0;
pub(crate) const BX_COYOTE: i64 = 7;
pub(crate) const BX_BUFFER: i64 = 7;
pub(crate) const BX_COOLDOWN: i64 = 6;
const BX_WALL_SLIDE: f64 = 3.5;
const BX_WALL_KICK: f64 = 6.5;
const BX_WALL_HIGH: f64 = 2.6;
const BX_WALL_GRACE: i64 = 5;
const BX_WALL_LOCK: i64 = 8;

/// boxy.ts boxyOn's map half: a gravity map that's not a mini-game or an arena with a ceiling can play boxes, and
/// whether its own setting is Box movement
pub fn box_map(map: &Value) -> (bool, bool) {
    let able = super::gravity::map_gravity(map) > 0.0 && map["mode"].as_str() != Some("mini") && !crate::objects::truthy(&map["shell"]);
    (able, map["gravityStyle"].as_str() == Some("box"))
}

/// physics.ts boxApexV: the speed under which the top of a held jump floats, at gravity g
fn apex_v(g: f64) -> f64 {
    BX_APEX_BAND * (g / 11.0).sqrt()
}
/// a held jump's speed up for a height (BOXY.high, wallHigh), less the float's share so it still tops out there
pub(crate) fn jump_v(g: f64, high: f64) -> f64 {
    let a = apex_v(g);
    (2.0 * g * high - a * a * (1.0 / BX_APEX_MUL - 1.0)).sqrt()
}

/// the box's corners at radius r (shapes.ts cube(): the square scaled to the ball's area, times r, physics.ts
/// shapeFixtures), as planck's Polygon keeps them (its hull from the rightmost point)
pub fn box_hull(r: f64) -> Vec<(f64, f64)> {
    let sq: [(f64, f64); 4] = [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)];
    let mut s = 0.0;
    for i in 0..4 {
        let ((x0, y0), (x1, y1)) = (sq[i], sq[(i + 1) % 4]);
        s += x0 * y1 - x1 * y0;
    }
    let k = (std::f64::consts::PI / (s.abs() / 2.0)).sqrt();
    let pts: Vec<(f64, f64)> = sq.iter().map(|&(x, y)| ((x * k) * r, (y * k) * r)).collect();
    super::traps::planck_hull(&pts, 0.005 * 0.005)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.boxyNow (boxy.ts boxyOn): the host's rule in a custom game, else the map's setting; gravity maps only
    pub(crate) fn boxy_now(&self) -> bool {
        let Some(g) = self.grav.as_ref() else { return false };
        if !g.box_able {
            return false;
        }
        let v = if self.is_private { super::rules::value(&self.settings["rules"], "boxy") } else { 0.0 };
        if v == 1.0 {
            true
        } else if v == 2.0 {
            false
        } else {
            g.box_map
        }
    }
    /// the world's ball shape (physics.ts worldShape, set by setBallShape): what createBall and fitBall build. Until
    /// first set, the room constructor's: a private game starts with no rules (room.ts), so the map's own
    pub(crate) fn world_box(&self) -> bool {
        self.grav.as_ref().map_or(false, |g| g.world_box.unwrap_or(g.box_able && g.box_map))
    }
    /// setBallShape(world, shapeNow): when a new map's world is made (nextgame.rs) and before every step
    pub(crate) fn set_ball_shape(&mut self) {
        let b = self.boxy_now();
        if let Some(g) = self.grav.as_mut() {
            g.world_box = Some(b);
        }
        // (the shape rule's, shapes.rs)
        self.sim.shape_w = self.shape_rule_now();
    }
    /// physics.ts shapeFixtures for SHAPE_BOX on a ball's body h with no fixture: the box's polygon (no friction), its
    /// mass unless the body's mass is the room's own (iced: planck's customMass; fixed: the body turns no more already),
    /// the shaped ball's angular drag (lin: its linear drag, sent with it), then a fixed rotation (setFixedRotation: its
    /// mass again, planck's own, no turning). (shape handle, mass)
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn box_fixture(h: i32, r: f64, dens: f64, rest: f64, cat: i32, mask: i32, custom_mass: bool, lin: f64, fixed: bool) -> (i32, f64) {
        let hull = box_hull(r);
        let flat: Vec<f32> = hull.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
        let (m, _, _, i_) = super::contraptions::poly_mass(&hull, dens);
        let sh = unsafe {
            crate::tb2::tb_def(dens as f32, 0.0, rest as f32, cat, mask, 0, 18);
            let sh = crate::tb2::tb_shape_polygon(h, flat.as_ptr(), hull.len() as i32, crate::world::SKIN as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            if !custom_mass {
                crate::tb2::tb_body_set_mass(h, m as f32, 0.0, 0.0, if fixed { 0.0 } else { i_ as f32 });
            }
            crate::tb2::tb_body_set_damping(h, lin as f32, SHAPE_SPIN_DAMP as f32);
            crate::tb2::tb_body_set_fixed_rotation(h, 1);
            crate::tb2::tb_body_set_mass(h, m as f32, 0.0, 0.0, 0.0);
            sh
        };
        (sh, m)
    }
    /// room.rs create_ball's box, on the body just made (createBall: planck's empty mass on it): the box's fixture, the
    /// body and its shape in the books; (shape, mass)
    pub(crate) fn create_box(&mut self, h: i32, id: u8, x: f64, y: f64, d: f64, rest: f64) -> (i32, f64) {
        let r = self.ball_radius;
        let (sh, m) = Self::box_fixture(h, r, 1.0, rest, 2, 65535, false, d, false);
        self.sim.add_ball(h, sh, id, x, y, d, 0.0, rest, r);
        self.sim.shapes[sh as usize] = Some(self.box_info(h, id, rest, r));
        self.sim.boxes.push(h);
        (sh, m)
    }
    pub(crate) fn box_info(&self, h: i32, id: u8, rest: f64, r: f64) -> crate::sim::ShapeInfo {
        crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Ball, ball_id: id, friction: 0.0, restitution: rest, sensor: false, fast: true, round: false, circle: false, edge: None, radius: r, poly: Some(box_hull(r)) }
    }
    /// fitBall where the world's shape or the body's is the box: every fixture off (the mass back to planck's empty
    /// body's unless iced), then the box (shapeFixtures) or the ball's circle again (its drag, a free rotation); true when
    /// it was this path (the plain circle's rebuild is powers.rs fit_ball's)
    pub(crate) fn fit_box(&mut self, i: usize, r: f64, dens: f64, rest: f64, cat: i32, mask: i32) -> bool {
        let (h, old, iced, id) = { let p = &self.players[i]; (p.h, p.shape, p.iced, p.id) };
        let want = self.world_box();
        let has = self.sim.boxes.contains(&h);
        // (a box becoming a shape, or a shape the box: shapes.rs fit_shape)
        if (!want && (!has || self.sim.shape_w != 0)) || self.shape_of_body(h) != 0 {
            return false;
        }
        self.sim.contacts.retain(|_, c| c.sa != old && c.sb != old);
        self.sim.shapes[old as usize] = None;
        unsafe {
            unsafe { crate::tb2::destroy_shape(self.sim.w, old, 0) };
            if !iced {
                crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            }
        }
        let fric = self.phys.ball_friction;
        if want {
            let lin = self.sim.bodies[h as usize].damping;
            let (sh, m) = Self::box_fixture(h, r, dens, rest, cat, mask, iced, lin, has);
            if self.sim.bodies[h as usize].angle != 0.0 {
                let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
                self.sim.set_transform(h, x, y, 0.0);
            }
            if !has {
                self.sim.boxes.push(h);
            }
            self.sim.bodies[h as usize].w = 0.0;
            self.sim.shapes.grow_to(sh as usize + 1);
            self.sim.shapes[sh as usize] = Some(self.box_info(h, id, rest, r));
            let p = &mut self.players[i];
            p.shape = sh;
            p.group = 0;
            p.pw.fix_dens = dens;
            p.base_mass = m;
            p.base_inertia = 0.0;
            // (setFixedRotation's resetMassData: planck's own mass, iced or not)
            p.mass = m;
            p.inertia = 0.0;
            p.iced = false;
            return true;
        }
        // (back to the ball: planck's Circle.computeMass, its drag, and a free rotation)
        let mass = dens * std::f64::consts::PI * r * r;
        let inertia = mass * (0.5 * r * r + 0.0);
        let lin = self.sim.bodies[h as usize].damping;
        let sh = unsafe {
            crate::tb2::tb_def(dens as f32, fric as f32, rest as f32, cat, mask, 0, 18);
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            if !iced {
                crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            }
            crate::tb2::tb_body_set_damping(h, lin as f32, self.phys.angular_damping as f32);
            crate::tb2::tb_body_set_fixed_rotation(h, 0);
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
            sh
        };
        self.sim.boxes.retain(|&b| b != h);
        self.sim.shapes.grow_to(sh as usize + 1);
        self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Ball, ball_id: id, friction: fric, restitution: rest, sensor: false, fast: true, round: true, circle: true, edge: None, radius: r, poly: None });
        let p = &mut self.players[i];
        p.shape = sh;
        p.group = 0;
        p.pw.fix_dens = dens;
        p.base_mass = mass;
        p.base_inertia = inertia;
        p.mass = mass;
        p.inertia = inertia;
        p.iced = false;
        true
    }
    /// a ball's angular drag as its body has it (a box's SHAPE_SPIN_DAMP)
    pub(crate) fn ang_damping_of(&self, h: i32) -> f64 {
        // (and a shaped ball's, shapes.rs)
        self.ball_ang_damping(h)
    }
    /// room.ts shapeTag: the snapshot's shape block (the shape, then each live box's id and angle), None without one
    pub(crate) fn shape_block(&self) -> Option<Vec<u8>> {
        // (the box, or the shape rule's shape: shapes.rs)
        let shape = self.shape_now();
        if shape == 0 {
            return None;
        }
        let mut b = vec![shape];
        for p in self.players.iter().filter(|p| p.alive && p.h >= 0 && (self.sim.boxes.contains(&p.h) || self.shape_of_body(p.h) != 0)) {
            // (shapes.ts angleWire: a box's angle is always 0)
            let a = self.sim.body(p.h).angle;
            let tn = 65536.0 / (2.0 * std::f64::consts::PI);
            let n = (((js_round(a * tn) as i64) % 65536) + 65536) % 65536;
            b.push(p.id);
            b.push((n & 0xff) as u8);
            b.push((n >> 8) as u8);
        }
        (b.len() > 1).then_some(b)
    }
}

/// applyInput's Box part of the jump state (the wall it touched in the air, the keys' rest after a wall jump), before
/// the jumps are decided: the side a fresh up kicks off now (0 none)
#[allow(clippy::too_many_arguments)]
pub(crate) fn box_wall(j: &mut super::gravity::JumpState, side: f64, grounded: bool, press: bool, grip: bool, pounding: bool) -> i64 {
    if side != 0.0 && !grounded {
        j.bw = side as i64;
        j.bt = BX_WALL_GRACE;
    } else if j.bt > 0 {
        j.bt = if grounded { 0 } else { j.bt - 1 };
    }
    if j.bl > 0 {
        j.bl = if grounded { 0 } else { j.bl - 1 };
    }
    if press && !grounded && !grip && j.cooldown == 0 && !pounding && j.bt > 0 && j.coyote <= 0 {
        j.bw
    } else {
        0
    }
}
/// the Box wall jump: away from the wall and up, held like a jump; the keys rest for wallLock ticks. (vx, vy)
pub(crate) fn box_wall_jump(j: &mut super::gravity::JumpState, n: i64, g: f64, f: f64) -> (f64, f64) {
    let vx = -(n as f64) * BX_WALL_KICK;
    let vy = -f * jump_v(g, BX_WALL_HIGH);
    j.bt = 0;
    j.bl = BX_WALL_LOCK;
    j.buf = 0;
    j.cooldown = BX_COOLDOWN;
    j.rising = true;
    (vx, vy)
}
/// the Box's last word on the fall: a little float at the top of a held jump, and a wall slide pressing into a wall in
/// the air (keys: this tick's; side: the wall it touches in the air)
pub(crate) fn box_fall(vy: f64, g: f64, f: f64, up: bool, ground: bool, side: f64, keys: u32) -> f64 {
    let mut vy = vy;
    if up && !ground && vy.abs() < apex_v(g) {
        vy -= f * g * (1.0 - BX_APEX_MUL) * crate::sim::DT;
    }
    let dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    if side != 0.0 && dx == side && vy * f > BX_WALL_SLIDE {
        vy = f * BX_WALL_SLIDE;
    }
    vy
}

#[cfg(test)]
mod tests {
    use super::*;
    /// the box's corners and mass as planck has them (geom.ts Polygon and computeMass of shapes.ts SHAPE_BOX at
    /// PHYS.ballRadius 0.475, printed by a tsx run)
    #[test]
    fn box_as_planck() {
        let h = box_hull(0.475);
        assert_eq!(h, vec![(0.42095778959006, -0.42095778959006), (0.42095778959006, 0.42095778959006), (-0.42095778959006, 0.42095778959006), (-0.42095778959006, -0.42095778959006)]);
        let (m, cx, cy, i) = crate::room::contraptions::poly_mass(&h, 1.0);
        assert_eq!((m, cx, cy, i), (0.708821842466197, 0.0, 0.0, 0.08373806739286235));
    }
}
