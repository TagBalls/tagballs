//! Crates of any body and sticky or slick props (contraptions.ts, the 'free' family and ctStickyNear), as the
//! TypeScript room plays them. A crate whose body isn't a plain box (a cross, a disc, an arm, a gear or a CAD shape) is a
//! dynamic body of its parts, as the facade builds it: polygons through planck's hull, circles, and each closed wall
//! as triangles (its outside ear-clipped, holes filled; triangulate), so it meets walls and other props and gets its
//! mass from them. A sticky or slick prop holds a ball as a sticky wall does (stretch.ts stickyTick), its surface found
//! where its body is now (each polygon's and closed wall's edges, turned with JavaScript's cos and sin).
use super::cthinge::{damping, DynBody};
use super::ctread::Part;
use super::{poly_centroid, CtLive, CAT_LIP, MAT_REST, METAL_DENS};
use crate::room::js_hypot;
use serde_json::Value;

/// stretch.ts PULL_MAX
const PULL_MAX: f64 = 0.92;
/// the crate's default drag (CT.crate.dflt.damp)
const CRATE_DAMP: f64 = 1.5;

/// planck's Polygon of these points (planck's hull: at most 12, near ones welded; fewer than 3 left, or a hull of fewer
/// than 3, is planck's 1 × 1 box about the origin); its vertices and centroid
pub fn hull_or_box(v: &[(f64, f64)], slop2: f64) -> (Vec<(f64, f64)>, (f64, f64)) {
    let unit = || (vec![(1.0, -1.0), (1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0)], (0.0, 0.0));
    if v.len() < 3 {
        return unit();
    }
    let mut ps: Vec<(f64, f64)> = vec![];
    for &p in v.iter().take(12) {
        if ps.iter().all(|q| (p.0 - q.0) * (p.0 - q.0) + (p.1 - q.1) * (p.1 - q.1) >= 0.25 * slop2) {
            ps.push(p);
        }
    }
    let n = ps.len();
    if n < 3 {
        return unit();
    }
    let mut i0 = 0;
    let mut x0 = ps[0].0;
    for i in 1..n {
        let x = ps[i].0;
        if x > x0 || (x == x0 && ps[i].1 < ps[i0].1) {
            i0 = i;
            x0 = x;
        }
    }
    let mut hull: Vec<usize> = vec![];
    let mut ih = i0;
    loop {
        hull.push(ih);
        let mut ie = 0;
        for j in 1..n {
            if ie == ih {
                ie = j;
                continue;
            }
            let h = *hull.last().unwrap();
            let (rx, ry) = (ps[ie].0 - ps[h].0, ps[ie].1 - ps[h].1);
            let (vx, vy) = (ps[j].0 - ps[h].0, ps[j].1 - ps[h].1);
            let c = rx * vy - ry * vx;
            if c < 0.0 {
                ie = j;
            }
            if c == 0.0 && vx * vx + vy * vy > rx * rx + ry * ry {
                ie = j;
            }
        }
        ih = ie;
        if ie == i0 || hull.len() > n {
            break;
        }
    }
    if hull.len() < 3 {
        return unit();
    }
    let out: Vec<(f64, f64)> = hull.iter().map(|&i| ps[i]).collect();
    let c = poly_centroid(&out);
    (out, c)
}

/// triangulate: a simple polygon's triangles (ear clipping in its own winding; slivers dropped)
pub fn triangulate(ring: &[(f64, f64)]) -> Vec<[(f64, f64); 3]> {
    let mut pts: Vec<(f64, f64)> = ring.to_vec();
    if pts.len() > 2 && pts[0] == pts[pts.len() - 1] {
        pts.pop();
    }
    if pts.len() < 3 {
        return vec![];
    }
    let sgn = if super::cthinge::ring_mass(&pts).0 < 0.0 { -1.0 } else { 1.0 };
    let cross = |a: (f64, f64), b: (f64, f64), c: (f64, f64)| ((b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0)) * sgn;
    let in_tri = |p, a, b, c| cross(a, b, p) >= 0.0 && cross(b, c, p) >= 0.0 && cross(c, a, p) >= 0.0;
    let mut out = vec![];
    let mut guard = (pts.len() * pts.len()) as i64;
    while pts.len() > 3 && guard > 0 {
        guard -= 1;
        let n = pts.len();
        let mut cut: Option<usize> = None;
        for i in 0..n {
            let (ia, ic) = ((i + n - 1) % n, (i + 1) % n);
            let (a, b, c) = (pts[ia], pts[i], pts[ic]);
            if cross(a, b, c) <= 1e-12 {
                continue;
            }
            // (every other point, by its place in the list: a copy of a point elsewhere still counts)
            let ok = (0..n).all(|j| j == ia || j == i || j == ic || !in_tri(pts[j], a, b, c));
            if ok {
                cut = Some(i);
                break;
            }
        }
        let Some(i) = cut else { break };
        let n = pts.len();
        let (a, b, c) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
        if cross(a, b, c).abs() > 1e-4 {
            out.push([a, b, c]);
        }
        pts.remove(i);
    }
    if pts.len() == 3 && cross(pts[0], pts[1], pts[2]).abs() > 1e-4 {
        out.push([pts[0], pts[1], pts[2]]);
    }
    out
}

/// buildContraptions for a crate whose body isn't a plain box: its fixtures (a closed wall's triangles), its drag
pub(super) fn build_free(w: i32, lv: &mut CtLive, wall_rest: f64, slop: f64, grav: bool, shapes: &mut Vec<Value>) {
    let c = lv.c.clone();
    let metal = c.mat == 6;
    let dens = 0.6 * c.mass.unwrap_or(1.0) * if metal { METAL_DENS } else { 1.0 };
    let fr = match c.mat { 5 => 0.0, 1 => 0.1, 6 => 0.12, _ => 0.2 };
    let rest = if c.mat != 0 { MAT_REST[c.mat as usize - 1] } else { wall_rest };
    let mask = 0xffff & !CAT_LIP;
    let mut b = DynBody::new(w, c.x, c.y, lv.ha, false);
    for p in &lv.parts {
        match p {
            Part::Poly(pts) => {
                let (hull, cen) = hull_or_box(pts, slop * slop);
                b.poly(&hull, cen, dens, fr, rest, mask, shapes);
            }
            Part::Circle(x, y, r) => {
                b.circle(*x, *y, *r, dens, fr, rest, mask, shapes);
            }
            Part::Wall(wl) => {
                if !wl.closed {
                    continue;
                }
                for t in triangulate(&wl.pts) {
                    let (hull, cen) = hull_or_box(&t, slop * slop);
                    b.poly(&hull, cen, dens, fr, rest, mask, shapes);
                }
            }
        }
    }
    let drag = c.damp.unwrap_or(CRATE_DAMP) * if c.mat == 5 { 0.15 } else if metal { 1.4 } else { 1.0 };
    // (a gravity map's: a little air instead of the floor's drag)
    let (ld, ad) = if grav { (0.1, 0.3) } else { (drag, drag * 1.5) };
    damping(b.h, ld, 0.0);
    damping(b.h, ld, ad);
    lv.ldamp = ld;
    lv.body = b.h;
    lv.shapes = b.shapes.clone();
    lv.cents = b.cents.clone();
    lv.centroid = lv.cents.first().map_or((0.0, 0.0), |q| q.1);
    lv.mass = b.mass;
    lv.cx = b.cx;
    lv.cy = b.cy;
}

/// a sticky or slick prop as the pre-solve's book keeps it: its body, its closed rings in its own frame, its reach,
/// whether it holds (sticky) or slides (slick)
#[derive(Clone, Debug)]
pub struct StickyProp {
    pub body: i32,
    pub rings: Vec<Vec<(f64, f64)>>,
    pub reach: f64,
    pub hold: bool,
}
/// PHYS's sticky numbers for the props' pull
#[derive(Clone, Copy, Debug, Default)]
pub struct StickyNums {
    pub zone: f64,
    pub pull: f64,
    pub slick_pull: f64,
    pub drag: f64,
    pub slick_drag: f64,
    pub snap: f64,
}
/// the rings ctStickyNear walks: each polygon's, each closed wall's outside and holes (no circles)
pub fn sticky_rings(parts: &[Part]) -> Vec<Vec<(f64, f64)>> {
    let mut out = vec![];
    for p in parts {
        match p {
            Part::Poly(v) => out.push(v.clone()),
            Part::Wall(w) if w.closed => {
                out.push(w.pts.clone());
                out.extend(w.holes.iter().flatten().cloned());
            }
            _ => {}
        }
    }
    out
}
/// ctStickyTick on a ball at (x, y), radius rad, velocity (vx, vy): the nearest sticky prop surface in the zone (each
/// in play, the bodies as cached), then stickyTick's pull, drag and snap
#[allow(clippy::too_many_arguments)]
pub fn sticky_tick(props: &[StickyProp], bodies: &crate::sim::HVec<crate::sim::Body>, p: &StickyNums, x: f64, y: f64, rad: f64, vx: f64, vy: f64, accel: f64, dt: f64) -> Option<(f64, f64)> {
    let mut best = rad + p.zone;
    let mut bn: Option<(f64, f64, f64, bool)> = None;
    for sp in props {
        let b = &bodies[sp.body as usize];
        if !b.active {
            continue;
        }
        if js_hypot(b.px - x, b.py - y) > sp.reach + best {
            continue;
        }
        let (co, si) = (crate::jsmath::cos(b.angle), crate::jsmath::sin(b.angle));
        for ring in &sp.rings {
            let n = ring.len();
            for i in 0..n {
                let (u, v) = (ring[i], ring[(i + 1) % n]);
                let (ax, ay) = (b.px + u.0 * co - u.1 * si, b.py + u.0 * si + u.1 * co);
                let (dx, dy) = (b.px + v.0 * co - v.1 * si - ax, b.py + v.0 * si + v.1 * co - ay);
                let l2 = dx * dx + dy * dy;
                let t = if l2 > 0.0 { 0f64.max(1f64.min(((x - ax) * dx + (y - ay) * dy) / l2)) } else { 0.0 };
                let (qx, qy) = (ax + dx * t, ay + dy * t);
                let d = ((qx - x) * (qx - x) + (qy - y) * (qy - y)).sqrt();
                if d < best && d > 1e-6 {
                    best = d;
                    bn = Some((d - rad, (qx - x) / d, (qy - y) / d, sp.hold));
                }
            }
        }
    }
    let (gap, nx, ny, hold) = bn?;
    let w = if gap >= p.zone { 0.0 } else { let f = 1.0 - gap.max(0.0) / p.zone; f * f };
    let pull = PULL_MAX.min(if hold { p.pull } else { p.slick_pull }) * accel * w * dt;
    let (mut vx, mut vy) = (vx + nx * pull, vy + ny * pull);
    let (tx, ty) = (-ny, nx);
    let vt = vx * tx + vy * ty;
    let drag = (if hold { p.drag } else { p.slick_drag }) * w;
    let dv = vt / (1.0 + drag * dt) - vt;
    vx += tx * dv;
    vy += ty * dv;
    let away = -(vx * nx + vy * ny);
    if p.snap > 0.0 && away > 0.2 && gap < p.zone && gap + away * dt >= p.zone {
        vx -= nx * p.snap;
        vy -= ny * p.snap;
    }
    Some((vx, vy))
}
