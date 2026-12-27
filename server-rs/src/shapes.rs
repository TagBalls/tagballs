//! Ball shapes (shared/shapes.ts; a custom game's rule 'shape': Ball, Cube, Football, Triangle, Star). Everyone in the
//! game plays that shape: each ball's body is the shape's convex parts (physics.ts shapeFixtures: planck Polygons at the
//! ball's radius r, scaled to a circle's area so the mass is a ball's), turning freely with SHAPE_SPIN_DAMP of angular
//! drag. Everything that measures a ball by distance keeps r (every part's ShapeInfo radius is r); touches between
//! balls are the parts' contacts (a star can begin two with one ball in a step: counted once, room.rs). Not on the
//! mini-games' maps or an arena with a ceiling, and the box (boxy.rs) wins over it on a gravity map (shapes.ts
//! shapeFor). The facade's calls are kept one for one: each part's createFixture (tb_def, tb_shape_polygon with planck's
//! hull and skin, the moving flag, then resetMassData over the fixtures so far, newest first), then setAngularDamping;
//! fitBall destroys every fixture (resetMassData over the ones left after each) before it builds again. The world's
//! shape (worldShape) is Sim.shape_w, set with the box's (boxy.rs set_ball_shape) when a map's world is made and before
//! every step. The snapshot's shape block carries each live shaped ball's angle (boxy.rs shape_block).
use super::*;
use serde_json::Value;

/// shapes.ts SHAPE_SPIN_DAMP
pub const SHAPE_SPIN_DAMP: f64 = 1.6;
/// shapes.ts SHAPES[1..=4].parts: each part's points in radii, as shapes.ts def() scales them (printed by
/// `npx tsx` of SHAPES[i].parts, every digit, -0 kept; the test below checks the areas)
const PARTS: [&[&[(f64, f64)]]; 4] = [
    &[&[(-0.8862269254527579, -0.8862269254527579), (0.8862269254527579, -0.8862269254527579), (0.8862269254527579, 0.8862269254527579), (-0.8862269254527579, 0.8862269254527579)]],
    &[&[(-2.619575110118378e-16, 0.8642607702427545), (0.7130151354502725, 0.6481955776820658), (1.2349784411654763, 0.216065192560689), (1.4260302709005448, -0.0), (1.2349784411654767, -0.21606519256068857), (0.7130151354502725, -0.6481955776820658), (8.731917033727925e-17, -0.8642607702427545)], &[(8.731917033727925e-17, -0.8642607702427545), (-0.7130151354502721, -0.648195577682066), (-1.2349784411654767, -0.21606519256068857), (-1.4260302709005448, -1.296183544942443e-32), (-1.234978441165477, 0.2160651925606884), (-0.7130151354502731, 0.6481955776820656), (-2.619575110118378e-16, 0.8642607702427545)]],
    &[&[(9.522365497949421e-17, -1.555120301556214), (1.3467736870885985, 0.7775601507781068), (-1.346773687088598, 0.7775601507781076)]],
    &[&[(0.0, 0.0), (-0.42971872550430673, -0.5914570846720426), (8.95316205484981e-17, -1.4621623248569873), (0.4297187255043067, -0.5914570846720427)], &[(0.0, 0.0), (0.4297187255043067, -0.5914570846720427), (1.3905990069365088, -0.45183300691559164), (0.6952995034682544, 0.22591650345779582)], &[(0.0, 0.0), (0.6952995034682544, 0.22591650345779582), (0.8594374510086134, 1.1829141693440854), (4.476581027424905e-17, 0.7310811624284936)], &[(0.0, 0.0), (4.476581027424905e-17, 0.7310811624284936), (-0.8594374510086131, 1.1829141693440854), (-0.6952995034682544, 0.2259165034577959)], &[(0.0, 0.0), (-0.6952995034682544, 0.2259165034577959), (-1.390599006936509, -0.4518330069155915), (-0.42971872550430673, -0.5914570846720426)]],
];

/// shapes.ts shapeFor's rule half (the box is boxy.rs's): the host's shape, but the ball on a mini-game's map or an
/// arena with a ceiling
pub fn shape_rule(rules: &Value, def: &Value) -> u8 {
    let v = super::rules::value(rules, "shape");
    if v < 1.0 || v >= 5.0 || def["mode"].as_str() == Some("mini") || crate::objects::truthy(&def["shell"]) {
        return 0;
    }
    v as u8
}

/// world.ts onWire: an angle as a snapshot carries it (shapes.ts angleWire then angleOfWire: 65536ths of a turn, in
/// (-pi, pi])
pub fn on_wire(a: f64) -> f64 {
    let turn = 65536.0 / (2.0 * std::f64::consts::PI);
    let q = ((crate::room::js_round(a * turn) % 65536.0 + 65536.0) % 65536.0) / turn;
    if q > std::f64::consts::PI { q - 2.0 * std::f64::consts::PI } else { q }
}

/// a shape's parts at radius r: planck's Polygon of each (its hull, linearSlop's merge), in creation order
pub fn parts_at(shape: u8, r: f64) -> Vec<Vec<(f64, f64)>> {
    PARTS[shape as usize - 1].iter().map(|p| {
        let pts: Vec<(f64, f64)> = p.iter().map(|&(x, y)| (x * r, y * r)).collect();
        super::traps::planck_hull(&pts, 0.005 * 0.005)
    }).collect()
}

/// B3Body.resetMassData over fixtures (newest first): planck's sums, the centre, and the inertia about it (0 with a
/// fixed rotation); no fixtures: planck's empty body's (mass 1)
fn reset_mass(polys: &[&Vec<(f64, f64)>], dens: f64, fixed: bool) -> (f64, f64, f64, f64) {
    let (mut mass, mut cx, mut cy, mut i_) = (0.0, 0.0, 0.0, 0.0);
    for v in polys {
        if dens == 0.0 {
            continue;
        }
        let (m, x, y, ii) = super::contraptions::poly_mass(v, dens);
        mass += m;
        cx += x * m;
        cy += y * m;
        i_ += ii;
    }
    if mass > 0.0 {
        cx /= mass;
        cy /= mass;
    } else {
        mass = 1.0;
        i_ = 0.0;
    }
    let mut ic = if fixed { 0.0 } else { i_ - mass * (cx * cx + cy * cy) };
    if ic < 0.0 {
        ic = 0.0;
    }
    (mass, cx, cy, ic)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.shapeNow's rule half: the shape the host picked for this game's balls (0: the ball, or the box's game)
    pub(crate) fn shape_rule_now(&self) -> u8 {
        if !self.is_private || self.boxy_now() {
            return 0;
        }
        shape_rule(&self.settings["rules"], &self.map_def)
    }
    /// Room.shapeNow: the box (boxy.rs), the host's shape, or 0
    pub(crate) fn shape_now(&self) -> u8 {
        if self.boxy_now() { super::boxy::SHAPE_BOX } else { self.shape_rule_now() }
    }
    /// the shape this ball's body was built as (bodyShape; 0 a circle or the box)
    pub(crate) fn shape_of_body(&self, h: i32) -> u8 {
        self.sim.shaped.iter().find(|x| x.0 == h).map_or(0, |x| x.1)
    }
    /// a ball's angular drag as its body has it: a shaped ball's or a box's SHAPE_SPIN_DAMP, else the room's
    pub(crate) fn ball_ang_damping(&self, h: i32) -> f64 {
        if self.sim.boxes.contains(&h) || self.shape_of_body(h) != 0 {
            SHAPE_SPIN_DAMP
        } else {
            self.phys.angular_damping
        }
    }
    /// physics.ts shapeFixtures for a shape on body h with no fixture: each part's createFixture in turn (the mass after
    /// each unless custom), then setAngularDamping (lin: its linear drag, sent with it), and a body of a fixed rotation (a
    /// box before) turns again (setFixedRotation(false): planck's mass again). The parts' shapes newest first, and the
    /// mass and inertia it ends with
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn shape_fixtures(&mut self, h: i32, id: u8, shape: u8, r: f64, dens: f64, fric: f64, rest: f64, cat: i32, mask: i32, custom_mass: bool, lin: f64, fixed: bool) -> (Vec<i32>, f64, f64) {
        let polys = parts_at(shape, r);
        let mut made: Vec<i32> = vec![];
        let mut last = (1.0, 0.0, 0.0, 0.0);
        for (k, v) in polys.iter().enumerate() {
            let flat: Vec<f32> = v.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
            let sh = unsafe {
                crate::tb2::tb_def(dens as f32, fric as f32, rest as f32, cat, mask, 0, 18);
                let sh = crate::tb2::tb_shape_polygon(h, flat.as_ptr(), v.len() as i32, crate::world::SKIN as f32);
                crate::tb2::tb_shape_set_fast(sh, 1);
                sh
            };
            made.insert(0, sh);
            // (resetMassData over the fixtures so far, newest first)
            let so_far: Vec<&Vec<(f64, f64)>> = polys[..=k].iter().rev().collect();
            last = reset_mass(&so_far, dens, fixed);
            if !custom_mass {
                unsafe { crate::tb2::tb_body_set_mass(h, last.0 as f32, last.1 as f32, last.2 as f32, last.3 as f32) };
            }
            self.sim.shapes.grow_to(sh as usize + 1);
            self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Ball, ball_id: id, friction: fric, restitution: rest, sensor: false, fast: true, round: false, circle: false, edge: None, radius: r, poly: Some(v.clone()) });
            self.sim.part_cents.insert(sh, super::contraptions::poly_centroid(v));
        }
        unsafe { crate::tb2::tb_body_set_damping(h, lin as f32, SHAPE_SPIN_DAMP as f32) };
        if fixed {
            // (setFixedRotation(false): resetMassData, planck's own whatever the mass was)
            let all: Vec<&Vec<(f64, f64)>> = polys.iter().rev().collect();
            last = reset_mass(&all, dens, false);
            unsafe {
                crate::tb2::tb_body_set_fixed_rotation(h, 0);
                crate::tb2::tb_body_set_mass(h, last.0 as f32, last.1 as f32, last.2 as f32, last.3 as f32);
            }
        }
        self.sim.shaped.retain(|x| x.0 != h);
        self.sim.shaped.push((h, shape, made.clone()));
        (made, last.0, last.3)
    }
    /// fitBall where the world's shape or the body's is a shape (not the box: boxy.rs fit_box): every fixture off
    /// (resetMassData over the ones left after each, unless iced), then the shape's parts, or the ball's circle again
    /// (its drag, and a free rotation); true when it was this path
    pub(crate) fn fit_shape(&mut self, i: usize, r: f64, dens: f64, rest: f64, cat: i32, mask: i32) -> bool {
        let (h, head, iced, id) = { let p = &self.players[i]; (p.h, p.shape, p.iced, p.id) };
        let want_box = self.world_box();
        let want = if want_box { 0 } else { self.sim.shape_w };
        let has = self.shape_of_body(h);
        let boxed = self.sim.boxes.contains(&h);
        if (want == 0 && has == 0) || (want_box && has == 0) {
            return false;
        }
        let fric = self.phys.ball_friction;
        let old = self.sim.ball_shapes(h, head);
        // (destroyFixture each, newest first: its contacts and shape gone, then planck's mass over what's left)
        let old_polys: Vec<Vec<(f64, f64)>> = old.iter().map(|&s| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref()).and_then(|x| x.poly.clone()).unwrap_or_default()).collect();
        let fdens = self.players[i].pw.fix_dens;
        for (k, &s) in old.iter().enumerate() {
            self.sim.contacts.retain(|_, c| c.sa != s && c.sb != s);
            self.sim.shapes[s as usize] = None;
            self.sim.part_cents.remove(&s);
            let left: Vec<&Vec<(f64, f64)>> = old_polys[k + 1..].iter().collect();
            let m = reset_mass(&left, fdens, boxed);
            unsafe {
                crate::tb2::destroy_shape(self.sim.w, s, 0);
                if !iced {
                    crate::tb2::tb_body_set_mass(h, m.0 as f32, m.1 as f32, m.2 as f32, m.3 as f32);
                }
            }
        }
        self.sim.shaped.retain(|x| x.0 != h);
        let lin = self.sim.bodies[h as usize].damping;
        let (sh, mass, inertia) = if want_box {
            // (a shape becoming the box, boxy.rs fit_box's: the box's fixture, no turning)
            let (sh, m) = Self::box_fixture(h, r, dens, rest, cat, mask, iced, lin, false);
            if self.sim.bodies[h as usize].angle != 0.0 {
                let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
                self.sim.set_transform(h, x, y, 0.0);
            }
            self.sim.boxes.push(h);
            self.sim.bodies[h as usize].w = 0.0;
            self.sim.shapes.grow_to(sh as usize + 1);
            self.sim.shapes[sh as usize] = Some(self.box_info(h, id, rest, r));
            let p = &mut self.players[i];
            (p.shape, p.group, p.pw.fix_dens, p.base_mass, p.base_inertia, p.mass, p.inertia, p.iced) = (sh, 0, dens, m, 0.0, m, 0.0, false);
            return true;
        } else if want != 0 {
            let (made, m, ii) = self.shape_fixtures(h, id, want, r, dens, fric, rest, cat, mask, iced, lin, boxed);
            if boxed {
                self.sim.boxes.retain(|&b| b != h);
            }
            (made[0], m, ii)
        } else {
            // (back to the ball: planck's Circle.computeMass, the room's angular drag, a free rotation)
            let mass = dens * std::f64::consts::PI * r * r;
            let inertia = mass * (0.5 * r * r + 0.0);
            let sh = unsafe {
                crate::tb2::tb_def(dens as f32, fric as f32, rest as f32, cat, mask, 0, 18);
                let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
                crate::tb2::tb_shape_set_fast(sh, 1);
                if !iced {
                    crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
                }
                crate::tb2::tb_body_set_damping(h, lin as f32, self.phys.angular_damping as f32);
                sh
            };
            self.sim.shapes.grow_to(sh as usize + 1);
            self.sim.shapes[sh as usize] = Some(crate::sim::ShapeInfo { body: h, kind: crate::sim::Kind::Ball, ball_id: id, friction: fric, restitution: rest, sensor: false, fast: true, round: true, circle: true, edge: None, radius: r, poly: None });
            (sh, mass, inertia)
        };
        let p = &mut self.players[i];
        p.shape = sh;
        p.group = 0;
        p.pw.fix_dens = dens;
        p.base_mass = mass;
        p.base_inertia = inertia;
        // (setFixedRotation's resetMassData, a box before: planck's own mass, iced or not)
        if !iced || boxed {
            p.mass = mass;
            p.inertia = inertia;
        }
        if boxed {
            p.iced = false;
        }
        true
    }
    /// setFlying / land for a ball: every fixture's filter, newest first (a shaped ball's every part)
    pub(crate) fn ball_filter(&self, i: usize, cat: i32, mask: i32, group: i32) {
        let p = &self.players[i];
        for s in self.sim.ball_shapes(p.h, p.shape) {
            unsafe { crate::tb2::tb_shape_set_filter(s, cat, mask, group) };
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// every shape's parts add up to a ball's area (shapes.ts def: π in radii), and the parts are planck polygons
    #[test]
    fn shapes_have_a_balls_area() {
        for shape in 1..=4u8 {
            let polys = parts_at(shape, 1.0);
            let area: f64 = polys.iter().map(|v| super::super::contraptions::poly_mass(v, 1.0).0).sum();
            assert!((area - std::f64::consts::PI).abs() < 1e-9, "shape {shape}: {area}");
            assert!(polys.iter().all(|v| v.len() >= 3 && v.len() <= 8));
        }
        assert_eq!(parts_at(2, 1.0).len(), 2);
        assert_eq!(parts_at(4, 1.0).len(), 5);
        assert_eq!(shape_rule(&serde_json::json!({ "shape": 4 }), &serde_json::json!({ "mode": "ctf" })), 4);
        assert_eq!(shape_rule(&serde_json::json!({ "shape": 4 }), &serde_json::json!({ "mode": "mini" })), 0);
    }
}
