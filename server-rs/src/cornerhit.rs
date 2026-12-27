//! The facade's early-hit sweep (src/shared/b2/world.ts `sweep`, shared/physFixLive.ts CORNER_PASS and TOI_TOUCH;
//! item 2), ported on its own so the rule lives in one place. A round
//! shape (a circle about its body's origin, the ball) moving in a straight line by the pair's relative velocity over
//! dt, against the other shape's core: a point, a segment, a convex polygon. Doubles throughout, distances with V8's
//! Math.hypot (`js_hypot`), so the room decides as the TypeScript room and prediction do.
use crate::room::js_hypot;

/// the other shape's core, in its body's frame
pub enum Core<'a> {
    /// a circle's centre and radius
    Circle(f64, f64, f64),
    /// an edge's or a chain edge's segment (x1, y1, x2, y2); its radius is planck's skin
    Segment([f64; 4]),
    /// a convex polygon's vertices; its radius is planck's skin
    Polygon(&'a [(f64, f64)]),
}

/// a body as the facade caches it: position, angle, velocity and spin
#[derive(Clone, Copy)]
pub struct BodyAt {
    pub px: f64,
    pub py: f64,
    pub angle: f64,
    pub vx: f64,
    pub vy: f64,
}

/// world.ts Sweep: the least separation over the step; the first moment (t in 0..1, -1 none) the separation reaches
/// the target, the outward normal there (world, from the other shape to the ball), the separation along it now, the
/// point between the surfaces now and the point at that moment (world)
pub struct Sweep {
    pub min: f64,
    pub t: f64,
    pub nx: f64,
    pub ny: f64,
    pub sep_now: f64,
    pub px: f64,
    pub py: f64,
    pub tx: f64,
    pub ty: f64,
}

/// planck's skin for edges and polygons (2 x Settings.linearSlop), as buildShapes gives Box2D
pub const PLANCK_SKIN: f64 = 0.01;

/// world.ts sweep for a ball of radius r (at `ball`) against `other` (its body at `ob`, not turning over the step)
pub fn sweep(r: f64, ball: BodyAt, ob: BodyAt, core: &Core, dt: f64, target: f64) -> Sweep {
    let vx = (ball.vx - ob.vx) * dt;
    let vy = (ball.vy - ob.vy) * dt;
    // (the sweep in the other body's frame: V8's Math.cos and Math.sin of a static body's angle 0 are 1 and 0)
    let (c, s) = if ob.angle == 0.0 { (1.0, 0.0) } else { (ob.angle.cos(), ob.angle.sin()) };
    let (wx, wy) = (ball.px - ob.px, ball.py - ob.py);
    let (px, py) = (c * wx + s * wy, -s * wx + c * wy);
    let (dx, dy) = (c * vx + s * vy, -s * vx + c * vy);
    let mut big_r = PLANCK_SKIN;
    let mut pts: Vec<f64> = vec![];
    // each face: a (x, y), e (x, y), and 1 when it's a polygon's (its outward normal counts)
    let mut faces: Vec<f64> = vec![];
    let polygon = matches!(core, Core::Polygon(_));
    match core {
        Core::Circle(cx, cy, cr) => {
            big_r = *cr;
            pts.extend([*cx, *cy]);
        }
        Core::Segment(e) => {
            pts.extend([e[0], e[1], e[2], e[3]]);
            faces.extend([e[0], e[1], e[2] - e[0], e[3] - e[1], 0.0]);
        }
        Core::Polygon(v) => {
            for i in 0..v.len() {
                let (a, b) = (v[i], v[(i + 1) % v.len()]);
                pts.extend([a.0, a.1]);
                faces.extend([a.0, a.1, b.0 - a.0, b.1 - a.1, 1.0]);
            }
        }
    }
    let d = r + big_r;
    // the least core distance over the path
    let mut min = f64::INFINITY;
    for i in (0..pts.len()).step_by(2) {
        min = min.min(seg_point(px, py, dx, dy, pts[i], pts[i + 1]));
    }
    for i in (0..faces.len()).step_by(5) {
        min = min.min(seg_seg(px, py, dx, dy, faces[i], faces[i + 1], faces[i + 2], faces[i + 3]));
    }
    if polygon {
        let mut inside = true;
        for i in (0..faces.len()).step_by(5) {
            if faces[i + 2] * (py - faces[i + 1]) - faces[i + 3] * (px - faces[i]) < 0.0 {
                inside = false;
            }
        }
        if inside {
            min = 0.0;
        }
    }
    let mut out = Sweep { min: min - d, t: -1.0, nx: 0.0, ny: 0.0, sep_now: 0.0, px: 0.0, py: 0.0, tx: 0.0, ty: 0.0 };
    // the first moment the separation reaches target: each point and each face (its line, the foot inside it)
    let dt_ = d + target;
    let (mut best, mut mx, mut my, mut qx, mut qy, mut face) = (f64::INFINITY, 0.0, 0.0, 0.0, 0.0, false);
    let l = dx * dx + dy * dy;
    for i in (0..pts.len()).step_by(2) {
        let (ex, ey) = (px - pts[i], py - pts[i + 1]);
        let b = ex * dx + ey * dy;
        let cc = ex * ex + ey * ey - dt_ * dt_;
        if cc <= 0.0 || l == 0.0 {
            continue;
        }
        let disc = b * b - l * cc;
        if disc < 0.0 {
            continue;
        }
        let tt = (-b - disc.sqrt()) / l;
        if tt >= 0.0 && tt <= 1.0 && tt < best {
            best = tt;
            qx = pts[i];
            qy = pts[i + 1];
            face = false;
        }
    }
    for i in (0..faces.len()).step_by(5) {
        let (ax, ay, ex, ey) = (faces[i], faces[i + 1], faces[i + 2], faces[i + 3]);
        let el = js_hypot(ex, ey);
        if el == 0.0 {
            continue;
        }
        // (the face's normal on the ball's side now: a polygon's outward one, a segment's either)
        let (mut nx, mut ny) = (ey / el, -ex / el);
        let s0 = (px - ax) * nx + (py - ay) * ny;
        if s0 < 0.0 {
            if faces[i + 4] != 0.0 {
                continue;
            }
            nx = -nx;
            ny = -ny;
        }
        let (s0b, vn) = (s0.abs(), dx * nx + dy * ny);
        if s0b <= dt_ || vn >= 0.0 {
            continue;
        }
        let tt = (dt_ - s0b) / vn;
        if tt < 0.0 || tt > 1.0 || tt >= best {
            continue;
        }
        let u = ((px + tt * dx - ax) * ex + (py + tt * dy - ay) * ey) / (el * el);
        if u < 0.0 || u > 1.0 {
            continue;
        }
        best = tt;
        mx = nx;
        my = ny;
        qx = ax;
        qy = ay;
        face = true;
    }
    if best == f64::INFINITY {
        return out;
    }
    let (cx, cy) = (px + best * dx, py + best * dy);
    if !face {
        let l = js_hypot(cx - qx, cy - qy);
        mx = (cx - qx) / l;
        my = (cy - qy) / l;
    }
    let sep_now = (px - qx) * mx + (py - qy) * my - d;
    // back to the world frame
    let (wnx, wny) = (c * mx - s * my, s * mx + c * my);
    out.t = best;
    out.nx = wnx;
    out.ny = wny;
    out.sep_now = sep_now;
    out.px = ball.px - wnx * (r + sep_now / 2.0);
    out.py = ball.py - wny * (r + sep_now / 2.0);
    out.tx = ball.px + vx * best - wnx * (r + target / 2.0);
    out.ty = ball.py + vy * best - wny * (r + target / 2.0);
    out
}

/// the least distance from the segment p + t d (t in 0..1) to the point q
fn seg_point(px: f64, py: f64, dx: f64, dy: f64, qx: f64, qy: f64) -> f64 {
    let l = dx * dx + dy * dy;
    let mut t = if l > 0.0 { ((qx - px) * dx + (qy - py) * dy) / l } else { 0.0 };
    t = if t < 0.0 { 0.0 } else if t > 1.0 { 1.0 } else { t };
    js_hypot(px + t * dx - qx, py + t * dy - qy)
}

/// the least distance between the segments p + t d and a + u e: 0 when they cross, else the least of each end's
/// distance to the other segment
fn seg_seg(px: f64, py: f64, dx: f64, dy: f64, ax: f64, ay: f64, ex: f64, ey: f64) -> f64 {
    let den = dx * ey - dy * ex;
    if den != 0.0 {
        let t = ((ax - px) * ey - (ay - py) * ex) / den;
        let u = ((ax - px) * dy - (ay - py) * dx) / den;
        if t >= 0.0 && t <= 1.0 && u >= 0.0 && u <= 1.0 {
            return 0.0;
        }
    }
    seg_point(px, py, dx, dy, ax, ay).min(seg_point(px, py, dx, dy, ax + ex, ay + ey)).min(seg_point(ax, ay, ex, ey, px, py)).min(seg_point(ax, ay, ex, ey, px + dx, py + dy))
}
