//! Hinges and slides (contraptions.ts families 'hinge' and 'slide': turnstile, see-saw, swinging door, catapult;
//! sliding block, trampoline) and rope bridges, as the TypeScript room plays them: dynamic bodies of their parts
//! (polygons through planck's hull, circles, a CAD body's walls as chains with the mass of its area), each fixture's
//! mass summed again after it as the facade's resetMassData does, pinned to the contraptions' ground body by a
//! revolute joint at the anchor (its angle limits its own, its kind's, or a see-saw's reach to the floor: seesawReach)
//! or a prismatic joint along its rail (a slider along its angle from the anchor to len, a trampoline along its face's
//! normal), every call as the facade (b2/world.ts createJoint, geom.ts RevoluteJoint and PrismaticJoint) makes it.
//! Before each step a hinge's spring pulls it back to its start and a slide's (a trampoline's stiff damped one) to its
//! rest; after it, a sprung prop away from rest isn't stopped. A rope bridge: planks in a sag between its two ends, each
//! pinned to the last, the first and last to the ground.
use super::ctread::{self, Fam, Part, RAD};
use super::{poly_centroid, poly_mass, CtLive, BALL_MASS, CAT_LIP, CAT_PROP, CAT_WALL, MAT_REST, METAL_DENS};
use crate::jsmath::{cos as jcos, sin as jsin};
use crate::room::Room;
use serde_json::{json, Value};

/// the trampoline's spring per unit of k (32 balls' mass)
const TRAMP_K: f64 = 32.0 * BALL_MASS;
/// contraptions.ts SEESAW_TIP
const TIP_MIN: f64 = 20.0;
const TIP_MAX: f64 = 60.0;
const TIP_PAD: f64 = 1.25;

/// a ring's signed area, first moments and second moment about the origin (contraptions.ts ringMass)
pub fn ring_mass(r: &[(f64, f64)]) -> (f64, f64, f64, f64) {
    let (mut a, mut cx, mut cy, mut i_) = (0.0, 0.0, 0.0, 0.0);
    let n = r.len();
    for i in 0..n {
        let (p, q) = (r[i], r[(i + 1) % n]);
        let cr = p.0 * q.1 - q.0 * p.1;
        a += cr / 2.0;
        cx += ((p.0 + q.0) * cr) / 6.0;
        cy += ((p.1 + q.1) * cr) / 6.0;
        i_ += (cr * (p.0 * p.0 + p.0 * q.0 + q.0 * q.0 + p.1 * p.1 + p.1 * q.1 + q.1 * q.1)) / 12.0;
    }
    (a, cx, cy, i_)
}

/// a dynamic body as the facade builds it: the body, then each fixture with the mass summed again after it
pub(super) struct DynBody {
    pub h: i32,
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    /// each fixture's mass data (mass, centre x, centre y, inertia about the origin), None with no density
    md: Vec<Option<(f64, f64, f64, f64)>>,
    custom: bool,
    pub mass: f64,
    pub cx: f64,
    pub cy: f64,
    pub shapes: Vec<i32>,
    /// each polygon's centroid (planck's m_centroid), by shape
    pub cents: Vec<(i32, (f64, f64))>,
    /// a bullet (a launcher's cannonball): the pre-solve's continuous rule takes it against dynamic bodies too
    pub bullet: bool,
}
impl DynBody {
    /// createBody({ type: 'dynamic', position, angle, allowSleep: false, bullet }) and its resetMassData (mass 1)
    pub fn new(w: i32, x: f64, y: f64, angle: f64, bullet: bool) -> DynBody {
        let h = unsafe { crate::tb2::tb_body_create(w, 2, x as f32, y as f32, angle as f32, 0.0, 0.0, 1.0, if bullet { 2 } else { 0 }) };
        unsafe { crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0) };
        DynBody { h, x, y, angle, md: vec![], custom: false, mass: 1.0, cx: 0.0, cy: 0.0, shapes: vec![], cents: vec![], bullet }
    }
    /// resetMassData over the fixtures (newest first), then applyMass; nothing once the mass was set
    fn reset_mass(&mut self) {
        if self.custom {
            return;
        }
        let (mut m, mut cx, mut cy, mut i_) = (0.0, 0.0, 0.0, 0.0);
        for d in self.md.iter().rev().flatten() {
            m += d.0;
            cx += d.1 * d.0;
            cy += d.2 * d.0;
            i_ += d.3;
        }
        if m > 0.0 {
            cx /= m;
            cy /= m;
        } else {
            m = 1.0;
            i_ = 0.0;
        }
        self.apply_mass(m, cx, cy, i_);
    }
    fn apply_mass(&mut self, m: f64, cx: f64, cy: f64, i_origin: f64) {
        let ic = (i_origin - m * (cx * cx + cy * cy)).max(0.0);
        self.mass = m;
        self.cx = cx;
        self.cy = cy;
        unsafe { crate::tb2::tb_body_set_mass(self.h, m as f32, cx as f32, cy as f32, ic as f32) };
    }
    /// setMassData
    pub fn set_mass_data(&mut self, m: f64, cx: f64, cy: f64, i_origin: f64) {
        self.custom = true;
        self.apply_mass(m, cx, cy, i_origin);
    }
    fn row(&self, sh: i32, fr: f64, rest: f64) -> Value {
        json!({ "h": sh, "body": self.h, "type": "dynamic", "bullet": self.bullet, "kind": "prop", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": false, "edge": null, "radius": null, "poly": null })
    }
    /// a polygon fixture of these vertices as they are (after planck's hull, or a Box's)
    pub fn poly(&mut self, v: &[(f64, f64)], centroid: (f64, f64), dens: f64, fr: f64, rest: f64, mask: i32, shapes: &mut Vec<Value>) -> i32 {
        let flat: Vec<f32> = v.iter().flat_map(|q| [q.0 as f32, q.1 as f32]).collect();
        let sh = unsafe {
            crate::tb2::tb_def(dens as f32, fr as f32, rest as f32, CAT_PROP, mask, 0, 18);
            crate::tb2::tb_shape_polygon(self.h, flat.as_ptr(), v.len() as i32, crate::world::SKIN as f32)
        };
        // (a polygon Box2D won't make, a sliver: no shape, as the facade's buildShapes skips it, its mass still planck's)
        if sh >= 0 {
            unsafe { crate::tb2::tb_shape_set_fast(sh, 1) };
            let mut o = self.row(sh, fr, rest);
            o["shape"] = json!("polygon");
            o["poly"] = json!(v.iter().map(|q| [q.0, q.1]).collect::<Vec<_>>());
            shapes.push(o);
            self.shapes.push(sh);
            self.cents.push((sh, centroid));
        }
        self.md.push((dens != 0.0).then(|| poly_mass(v, dens)));
        self.reset_mass();
        sh
    }
    /// a circle fixture
    pub fn circle(&mut self, x: f64, y: f64, r: f64, dens: f64, fr: f64, rest: f64, mask: i32, shapes: &mut Vec<Value>) -> i32 {
        let sh = unsafe {
            crate::tb2::tb_def(dens as f32, fr as f32, rest as f32, CAT_PROP, mask, 0, 18);
            let sh = crate::tb2::tb_shape_circle(self.h, x as f32, y as f32, r as f32);
            crate::tb2::tb_shape_set_fast(sh, 1);
            sh
        };
        let mut o = self.row(sh, fr, rest);
        o["radius"] = json!(r);
        // (round: any circle, the facade's B3Fixture.round, for the rigid wall hit)
        o["round"] = json!(true);
        if x == 0.0 && y == 0.0 {
            o["shape"] = json!("circle");
            o["round"] = json!(true);
        } else {
            o["shape"] = json!("offcircle");
            o["poly"] = json!([[x, y]]);
        }
        shapes.push(o);
        self.shapes.push(sh);
        self.md.push((dens != 0.0).then(|| {
            let m = dens * std::f64::consts::PI * r * r;
            (m, x, y, m * (0.5 * r * r + (x * x + y * y)))
        }));
        self.reset_mass();
        sh
    }
    /// a chain fixture (density 0), its edges as capsules
    pub fn chain(&mut self, pts: &[(f64, f64)], closed: bool, fr: f64, rest: f64, mask: i32, shapes: &mut Vec<Value>) {
        let (calls, edges) = crate::world::chain_calls(self.h as f64, pts, closed, fr, rest);
        let mut k = 0;
        for cl in &calls {
            let a = &cl.a;
            unsafe {
                match cl.name {
                    "tb_def" => crate::tb2::tb_def(0.0, a[1] as f32, a[2] as f32, CAT_PROP, mask, 0, 18),
                    "tb_shape_capsule" => {
                        let sh = crate::tb2::tb_shape_capsule(self.h, a[1] as f32, a[2] as f32, a[3] as f32, a[4] as f32, a[5] as f32);
                        if sh < 0 {
                            k += 1;
                            continue;
                        }
                        crate::tb2::tb_shape_set_fast(sh, 1);
                        let mut o = self.row(sh, fr, rest);
                        o["shape"] = json!("chain");
                        o["edge"] = json!(edges[k].to_vec());
                        shapes.push(o);
                        self.shapes.push(sh);
                        k += 1;
                    }
                    _ => unreachable!(),
                }
            }
        }
        self.md.push(None);
        self.reset_mass();
    }
    /// getLocalPoint of a world point, from the cached place (JavaScript's cos and sin)
    pub fn local(&self, px: f64, py: f64) -> (f64, f64) {
        local_of(self.x, self.y, self.angle, px, py)
    }
}
fn local_of(x: f64, y: f64, angle: f64, px: f64, py: f64) -> (f64, f64) {
    let (c, s) = (jcos(angle), jsin(angle));
    let (dx, dy) = (px - x, py - y);
    (c * dx + s * dy, -s * dx + c * dy)
}
/// setLinearDamping / setAngularDamping: the facade sends both each time
pub(super) fn damping(h: i32, lin: f64, ang: f64) {
    unsafe { crate::tb2::tb_body_set_damping(h, lin as f32, ang as f32) };
}
/// RevoluteJoint(def, a, b, anchor) through createJoint (a: the ground at the origin, or a body's cached place)
#[allow(clippy::too_many_arguments)]
fn revolute(a: (i32, f64, f64, f64), b: (i32, f64, f64, f64), ax: f64, ay: f64, lim: Option<(f64, f64)>) {
    let la = local_of(a.1, a.2, a.3, ax, ay);
    let lb = local_of(b.1, b.2, b.3, ax, ay);
    let rf = b.3 - a.3;
    let (on, lo, hi) = lim.map_or((0, 0.0, 0.0), |l| (1, l.0, l.1));
    unsafe { crate::tb2::tb_joint_revolute(a.0, b.0, la.0 as f32, la.1 as f32, lb.0 as f32, lb.1 as f32, rf as f32, on, lo as f32, hi as f32, 0, 0.0, 0.0, 0) };
}

/// wallAt: a solid tile (drawn walls' cells too), a wall corner's slope, or off the map
fn wall_at(grid: &[Vec<char>], x: f64, y: f64) -> bool {
    let (cx, cy) = (x.floor(), y.floor());
    let (w, h) = (grid.first().map_or(0, |r| r.len()) as f64, grid.len() as f64);
    if cx < 0.0 || cy < 0.0 || cx >= w || cy >= h {
        return true;
    }
    let Some(&ch) = grid[cy as usize].get(cx as usize) else { return false };
    if crate::mapgrid::is_solid(ch) {
        return true;
    }
    let (fx, fy) = (x - cx, y - cy);
    match ch {
        '7' => fx + fy < 1.0,
        '9' => fx > fy,
        '3' => fx + fy > 1.0,
        '1' => fy > fx,
        _ => false,
    }
}
/// seesawReach: how far a hinged body turns each way from its start before it meets a wall, in quarter degrees, at most
/// `max`; its outline sampled every 0.2 tiles, points already in a wall at the start left out
fn seesaw_reach(grid: &[Vec<char>], c: &ctread::Ct, max: f64) -> (f64, f64) {
    let mut pts: Vec<(f64, f64)> = vec![];
    for p in ctread::solid_parts_of(c) {
        let (ring, closed): (Vec<(f64, f64)>, bool) = match &p {
            Part::Circle(x, y, r) => {
                for i in 0..16 {
                    let a = (i as f64 * std::f64::consts::PI) / 8.0;
                    pts.push((x + r * crate::objects::dcos(a), y + r * crate::objects::dsin(a)));
                }
                continue;
            }
            Part::Poly(v) => (v.clone(), true),
            Part::Wall(w) => (w.pts.clone(), w.closed),
        };
        let n = ring.len();
        for i in 0..n - if closed { 0 } else { 1 } {
            let (a, b) = (ring[i], ring[(i + 1) % n]);
            let k = 1f64.max((crate::room::js_hypot(b.0 - a.0, b.1 - a.1) / 0.2).ceil()) as usize;
            for j in 0..k {
                pts.push((a.0 + ((b.0 - a.0) * j as f64) / k as f64, a.1 + ((b.1 - a.1) * j as f64) / k as f64));
            }
        }
        if !closed && n > 0 {
            pts.push(ring[n - 1]);
        }
    }
    let at = |deg: f64, q: (f64, f64)| {
        let (co, si) = ctread::turn_of(deg);
        (c.x + q.0 * co - q.1 * si, c.y + q.0 * si + q.1 * co)
    };
    let live: Vec<(f64, f64)> = pts.into_iter().filter(|q| { let p = at(c.angle, *q); !wall_at(grid, p.0, p.1) }).collect();
    let mut out = (-max, max);
    for side in [-1.0, 1.0] {
        let mut k = 1.0;
        while k <= max * 4.0 {
            let deg = c.angle + (side * k) / 4.0;
            if live.iter().any(|q| { let p = at(deg, *q); wall_at(grid, p.0, p.1) }) {
                let v = (side * (k - 1.0)) / 4.0;
                if side < 0.0 { out.0 = v } else { out.1 = v }
                break;
            }
            k += 1.0;
        }
    }
    out
}
/// a hinge's angle limits in degrees from its start, None turning freely (ctLim, a see-saw's seesawLim)
fn hinge_lim(grid: &[Vec<char>], c: &ctread::Ct) -> Option<(f64, f64)> {
    if c.free {
        return None;
    }
    if let Some(l) = c.lim {
        return Some(l);
    }
    match c.kind {
        "seesaw" => {
            let max = if c.tilt45 { 45.0 } else { TIP_MAX };
            let (lo, hi) = seesaw_reach(grid, c, max);
            if lo > -TIP_MIN && hi < TIP_MIN {
                return Some((-TIP_MIN, TIP_MIN));
            }
            let pad = |r: f64| if r.abs() >= max { r } else { (if r > 0.0 { 1.0 } else if r < 0.0 { -1.0 } else { r }) * 0f64.max(r.abs() - TIP_PAD) };
            Some((pad(lo), pad(hi)))
        }
        "flap" => Some((-90.0, 90.0)),
        "catapult" => Some((-40.0, 18.0)),
        _ => None,
    }
}

/// the fixtures of a dynamic prop's parts (buildContraptions' loop): polygons through planck's hull, circles, a wall
/// part as chains (and one per hole) with no density, and then, if it has any closed wall, the mass of its area
/// (setMassData, its inertia about the anchor); fd: the fixtures' density, dens the area's
#[allow(clippy::too_many_arguments)]
pub(super) fn fixtures(b: &mut DynBody, parts: &[Part], dens: f64, fd: f64, fr: f64, rest: f64, mask: i32, slop: f64, shapes: &mut Vec<Value>) {
    let (mut area, mut mx, mut my, mut inertia) = (0.0, 0.0, 0.0, 0.0);
    for p in parts {
        match p {
            Part::Poly(pts) => {
                let hull = crate::room::traps::planck_hull(pts, slop * slop);
                let cen = poly_centroid(&hull);
                b.poly(&hull, cen, fd, fr, rest, mask, shapes);
            }
            Part::Circle(x, y, r) => {
                b.circle(*x, *y, *r, fd, fr, rest, mask, shapes);
            }
            Part::Wall(wl) => {
                b.chain(&wl.pts, wl.closed, fr, rest, mask, shapes);
                for hl in wl.holes.as_deref().unwrap_or(&[]) {
                    b.chain(hl, true, fr, rest, mask, shapes);
                }
                if wl.closed {
                    // (each wall by its outside's winding, so holes take away)
                    let sw = if ring_mass(&wl.pts).0 < 0.0 { -1.0 } else { 1.0 };
                    for ring in std::iter::once(&wl.pts).chain(wl.holes.iter().flatten()) {
                        let (a, x, y, i_) = ring_mass(ring);
                        area += a * sw;
                        mx += x * sw;
                        my += y * sw;
                        inertia += i_ * sw;
                    }
                }
            }
        }
    }
    if area > 1e-6 {
        b.set_mass_data(area * dens, mx / area, my / area, inertia * dens);
    }
}
/// buildContraptions for a hinge or a slide: its body and fixtures, its mass, its joint to the ground, its damping
#[allow(clippy::too_many_arguments)]
pub(super) fn build_jointed(w: i32, lv: &mut CtLive, ground: i32, wall_fr: f64, wall_rest: f64, grid: &[Vec<char>], slop: f64, shapes: &mut Vec<Value>) {
    let c = lv.c.clone();
    let fam = lv.fam;
    let base = if fam == Fam::Hinge { 0.35 } else { 0.6 };
    let dens = base * c.mass.unwrap_or(if c.kind == "catapult" { 0.6 } else { 1.0 }) * if c.mat == 6 { METAL_DENS } else { 1.0 };
    let mask = if c.kind == "slider" { 0xffff & !CAT_LIP } else { 0xffff & !(CAT_WALL | CAT_LIP) };
    let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => wall_fr };
    let rest = if c.kind == "tramp" { 0.5 } else if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
    let fd = if c.kind == "tramp" { dens * 0.3 } else { dens };
    let mut b = DynBody::new(w, c.x, c.y, lv.ha, false);
    fixtures(&mut b, &lv.parts, dens, fd, fr, rest, mask, slop, shapes);
    if fam == Fam::Hinge {
        let lim = hinge_lim(grid, &c);
        revolute((ground, 0.0, 0.0, 0.0), (b.h, b.x, b.y, b.angle), c.x, c.y, lim.map(|l| (l.0 * RAD, l.1 * RAD)));
        let dmp = c.damp.unwrap_or(match c.kind { "turnstile" => 1.0, "seesaw" => 0.5, "flap" => 2.0, "catapult" => 0.1, _ => 0.0 });
        damping(b.h, 0.0, dmp);
        damping(b.h, dmp, dmp);
        lv.ldamp = dmp;
    } else {
        let (co, si) = ctread::turn_of(c.angle);
        let (ux, uy) = if c.kind == "tramp" { (si, -co) } else { (co, si) };
        lv.ux = ux;
        lv.uy = uy;
        let (lo, hi) = if c.kind == "tramp" { (-c.travel.unwrap_or(0.6), 0.15) } else { (0.0, c.len.unwrap_or(6.0)) };
        let la = local_of(0.0, 0.0, 0.0, c.x, c.y);
        let lb = b.local(c.x, c.y);
        // (the axis in the ground's frame, normalized as planck's Vec2.normalize, its angle Math.atan2)
        let (gx, gy) = local_vec(ux, uy);
        let len = (gx * gx + gy * gy).sqrt();
        let (nx, ny) = if len < f64::EPSILON { (gx, gy) } else { let inv = 1.0 / len; (gx * inv, gy * inv) };
        unsafe { crate::tb2::tb_joint_prismatic(ground, b.h, la.0 as f32, la.1 as f32, lb.0 as f32, lb.1 as f32, ny.atan2(nx) as f32, b.angle as f32, 1, lo as f32, hi as f32, 0, 0.0, 0.0, 0) };
        let d = c.damp.unwrap_or(if c.kind == "slider" { 1.0 } else { 0.0 });
        damping(b.h, d, 0.0);
        lv.ldamp = d;
    }
    lv.body = b.h;
    lv.shapes = b.shapes.clone();
    lv.cents = b.cents.clone();
    lv.mass = b.mass;
    lv.cx = b.cx;
    lv.cy = b.cy;
}
/// the ground's getLocalVector (its angle 0: cos 1, sin 0)
fn local_vec(x: f64, y: f64) -> (f64, f64) {
    let (c, s) = (jcos(0.0), jsin(0.0));
    (c * x + s * y, -s * x + c * y)
}

/// buildBridge: the planks in a sag (len: the rope over the gap, 1 to 1.5), each a Box from its first end, pinned to
/// the last (the first to the ground at the anchor, the last to the ground at the far end)
#[allow(clippy::too_many_arguments)]
pub(super) fn build_bridge(w: i32, lv: &mut CtLive, ground: i32, wall_fr: f64, shapes: &mut Vec<Value>) {
    let c = lv.c.clone();
    let n = c.segs.unwrap_or(8.0) as usize;
    let (ax, ay, bx, by) = (c.x, c.y, c.ex.unwrap(), c.ey.unwrap());
    let (dx, dy) = (bx - ax, by - ay);
    let l = (dx * dx + dy * dy).sqrt();
    let slack = c.len.unwrap_or(1.04) - 1.0;
    let depth = l * ((0f64.max(slack) * 3.0) / 8.0).sqrt();
    let (nx, ny) = (-dy / l, dx / l);
    let sd = if ny >= 0.0 { 1.0 } else { -1.0 };
    let pts: Vec<(f64, f64)> = (0..=n).map(|k| {
        let t = k as f64 / n as f64;
        let d = 4.0 * depth * t * (1.0 - t) * sd;
        (ax + dx * t + nx * d, ay + dy * t + ny * d)
    }).collect();
    let th = match &c.body { Some(ctread::CtBody::Bar { h, .. }) => *h, _ => 0.3 };
    let dens = 0.5 * c.mass.unwrap_or(1.0);
    let mask = 0xffff & !(CAT_WALL | CAT_LIP);
    let mut prev = (ground, 0.0, 0.0, 0.0);
    for k in 0..n {
        let (p, q) = (pts[k], pts[k + 1]);
        let (ex, ey) = (q.0 - p.0, q.1 - p.1);
        let len = (ex * ex + ey * ey).sqrt();
        let a = ey.atan2(ex);
        let mut b = DynBody::new(w, p.0, p.1, a, false);
        // (planck's Box(len / 2, th / 2, (len / 2, 0), 0): its corners turned by 0 about its centre)
        let (hx, hy, cx) = (len / 2.0, th / 2.0, len / 2.0);
        let v: Vec<(f64, f64)> = [(hx, -hy), (hx, hy), (-hx, hy), (-hx, -hy)].iter().map(|&(x, y)| (1.0 * x - 0.0 * y + cx, 0.0 * x + 1.0 * y + 0.0)).collect();
        b.poly(&v, (cx, 0.0), dens, wall_fr, 0.05, mask, shapes);
        damping(b.h, 0.0, 2.0);
        damping(b.h, 0.4, 2.0);
        lv.bdamp = 0.4;
        revolute(prev, (b.h, b.x, b.y, b.angle), p.0, p.1, None);
        lv.planks.push(b.h);
        lv.bmass.push(b.mass);
        lv.bcent.push((b.cx, b.cy));
        lv.plank0.push((b.x, b.y, b.angle));
        lv.chords.push(len);
        lv.shapes.extend(b.shapes.iter().copied());
        lv.cents.extend(b.cents.iter().copied());
        prev = (b.h, b.x, b.y, b.angle);
    }
    revolute(prev, (ground, 0.0, 0.0, 0.0), bx, by, None);
    lv.hx = ax;
    lv.hy = ay;
    lv.ha = 0.0;
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ctBefore's springs: a hinge's back to its start angle (spring × a ball's mass of torque per radian), a slide's to
    /// its rest (a trampoline's: stiff, lightly damped, holding up its own weight)
    pub(crate) fn springs_before(&mut self) {
        let Some(cw) = self.ct.as_ref() else { return };
        let grav = self.sim.grav_y;
        let mut torques: Vec<(i32, f64)> = vec![];
        let mut forces: Vec<(i32, f64, f64)> = vec![];
        for lv in cw.list.iter().filter(|lv| lv.body >= 0) {
            let b = self.sim.body(lv.body);
            let c = &lv.c;
            if lv.fam == Fam::Hinge && c.spring.map_or(false, |s| s != 0.0) {
                let da = b.angle - lv.ha;
                torques.push((lv.body, -c.spring.unwrap() * BALL_MASS * da));
            } else if lv.fam == Fam::Slide {
                let s = (b.px - lv.hx) * lv.ux + (b.py - lv.hy) * lv.uy;
                let mut f = 0.0;
                if c.kind == "tramp" {
                    let k = c.k.unwrap_or(6.0) * TRAMP_K;
                    let vs = b.vx * lv.ux + b.vy * lv.uy;
                    f = -k * s - 2.0 * 0.08 * (k * (lv.mass + BALL_MASS)).sqrt() * vs + grav * lv.mass * 0f64.max(-lv.uy);
                } else if let Some(sp) = c.spring.filter(|s| *s != 0.0) {
                    f = -sp * s * BALL_MASS;
                }
                if f != 0.0 {
                    forces.push((lv.body, lv.ux * f, lv.uy * f));
                }
            }
        }
        // (in list order; neither reads anything back)
        for (h, t) in torques {
            unsafe { crate::tb2::tb_body_apply_torque(h, t as f32, 1) };
        }
        for (h, fx, fy) in forces {
            unsafe { crate::tb2::tb_body_apply_force_center(h, fx as f32, fy as f32, 1) };
        }
    }
}
/// springy: a sprung prop away from its rest (ctAfter leaves it moving)
pub(super) fn springy(lv: &CtLive, px: f64, py: f64, angle: f64) -> bool {
    match lv.fam {
        Fam::Hinge => lv.c.spring.map_or(false, |s| s != 0.0) && (angle - lv.ha).abs() > 0.004,
        Fam::Slide => (lv.c.kind == "tramp" || lv.c.spring.map_or(false, |s| s != 0.0)) && ((px - lv.hx) * lv.ux + (py - lv.hy) * lv.uy).abs() > 0.003,
        _ => false,
    }
}
