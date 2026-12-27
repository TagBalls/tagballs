//! botTime.ts: how long a ball takes to roll a line of points, playing the game's own movement rules tick by tick on
//! a point (open floor), with the keys a good driver holds. Shared by the route planner and the read way.
use super::consts::{Phys, DT, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use super::jsnum::{hypot, max, min, round};

/// botTime.ts:116 TIME
pub struct TimeTune {
    pub pass: f64,
    pub reach: f64,
    pub max_sec: f64,
    pub th: f64,
}
pub const TIME: TimeTune = TimeTune { pass: 0.75, reach: 0.5, max_sec: 12.0, th: 0.2 };

/// a point (the routes' cell middles)
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

/// botTime.ts:130 driveKeys: the keys a driver holds at (x, y) moving (vx, vy) toward point (tx, ty) with (nx, ny) the
/// point after it, or NaN none
#[allow(clippy::too_many_arguments)]
pub fn drive_keys(p: &Phys, x: f64, y: f64, vx: f64, vy: f64, tx: f64, ty: f64, nx: f64, ny: f64, last: bool, stop: bool) -> i64 {
    let (dx, dy) = (tx - x, ty - y);
    let d0 = hypot(dx, dy);
    let d = if d0 == 0.0 || d0.is_nan() { 1e-6 } else { d0 };
    let mut want = p.max_speed;
    if last && stop {
        want = min(p.max_speed, (2.0 * p.accel * max(0.0, d)).sqrt() + 0.5);
    } else if !nx.is_nan() {
        let (ex, ey) = (nx - tx, ny - ty);
        let el0 = hypot(ex, ey);
        let el = if el0 == 0.0 || el0.is_nan() { 1e-6 } else { el0 };
        let cos = (dx * ex + dy * ey) / (d * el);
        if cos < 0.3 {
            want = min(p.max_speed, (2.0 * p.accel * max(0.0, d)).sqrt() + p.max_speed * max(0.0, cos + 0.3));
        }
    }
    let (wx, wy) = ((dx / d) * want, (dy / d) * want);
    let (ex, ey) = (wx - vx, wy - vy);
    let top = p.max_speed * 0.995;
    let hx = if wx >= top { KEY_RIGHT } else if wx <= -top { KEY_LEFT } else { 0 };
    let hy = if wy >= top { KEY_DOWN } else if wy <= -top { KEY_UP } else { 0 };
    let kx = if hx != 0 { hx } else if ex > TIME.th { KEY_RIGHT } else if ex < -TIME.th { KEY_LEFT } else { 0 };
    let ky = if hy != 0 { hy } else if ey > TIME.th { KEY_DOWN } else if ey < -TIME.th { KEY_UP } else { 0 };
    kx | ky
}

/// botTime.ts:150 stepVel: one tick of the game's movement on a point (open floor): the velocity after the keys
pub fn step_vel(p: &Phys, keys: i64, vx: f64, vy: f64) -> (f64, f64) {
    let ax = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let ay = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
    let step = p.accel * DT;
    let (mut vx, mut vy) = (vx, vy);
    if ax != 0.0 && vx * ax < p.max_speed {
        vx += ax * step;
    }
    if ay != 0.0 && vy * ay < p.max_speed {
        vy += ay * step;
    }
    let k = 1.0 / (1.0 + DT * p.damping);
    (vx * k, vy * k)
}

/// botTime.ts:163 travelTime: seconds for a ball at (x, y) moving (vx, vy) to roll through `pts` to the last one (NaN:
/// TIME.max_sec or more); stop: coming to a stop there. With `at` (a Float32Array in the TS), the second each point is
/// passed is written into it (NaN for points not reached).
#[allow(clippy::too_many_arguments)]
pub fn travel_time(p: &Phys, x: f64, y: f64, vx: f64, vy: f64, pts: &[Pt], stop: bool, mut at: Option<&mut [f32]>) -> f64 {
    if pts.is_empty() {
        return 0.0;
    }
    let put = |at: &mut Option<&mut [f32]>, j: usize, v: f64| {
        if let Some(a) = at.as_deref_mut() {
            if j < a.len() {
                a[j] = v as f32;
            }
        }
    };
    for j in 0..pts.len() {
        put(&mut at, j, f64::NAN);
    }
    let (mut x, mut y, mut vx, mut vy) = (x, y, vx, vy);
    let step = p.accel * DT;
    let damp = 1.0 / (1.0 + DT * p.damping);
    let mut i = 0usize;
    let n_max = round(TIME.max_sec / DT);
    let mut n = 0.0f64;
    while n < n_max {
        while i + 1 < pts.len() {
            let (pp, q) = (pts[i], pts[i + 1]);
            let (ax, ay, bx, by_, cx, cy) = (pp.x - x, pp.y - y, q.x - x, q.y - y, q.x - pp.x, q.y - pp.y);
            let near = ax * ax + ay * ay < TIME.pass * TIME.pass;
            let by = bx * bx + by_ * by_ < cx * cx + cy * cy;
            if near || by {
                put(&mut at, i, n * DT);
                i += 1;
            } else {
                break;
            }
        }
        let pp = pts[i];
        let last = i == pts.len() - 1;
        let (ex, ey) = (pp.x - x, pp.y - y);
        if last && ex * ex + ey * ey < TIME.reach * TIME.reach {
            put(&mut at, i, n * DT);
            return n * DT;
        }
        let (qx, qy) = if last { (f64::NAN, f64::NAN) } else { (pts[i + 1].x, pts[i + 1].y) };
        let keys = drive_keys(p, x, y, vx, vy, pp.x, pp.y, qx, qy, last, stop);
        let kx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        let ky = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        if kx != 0.0 && vx * kx < p.max_speed {
            vx += kx * step;
        }
        if ky != 0.0 && vy * ky < p.max_speed {
            vy += ky * step;
        }
        vx *= damp;
        vy *= damp;
        x += vx * DT;
        y += vy * DT;
        n += 1.0;
    }
    f64::NAN
}

/// botTime.ts:200 routePoints: a route of cells (index = y * w + x) as points: the cell middles, every `every`th one and
/// the corners where it turns (TS default every = 3)
pub fn route_points(w: i32, cells: &[i32], every: usize) -> Vec<Pt> {
    let mut out = Vec::new();
    let (mut pdx, mut pdy) = (0i32, 0i32);
    // (cells are non-negative: % and | 0 as in the TS)
    let xy = |k: i32| (k % w, ((k as f64) / (w as f64)) as i32);
    for i in 0..cells.len() {
        let k = cells[i];
        let (x, y) = xy(k);
        let last = i == cells.len() - 1;
        if i > 0 {
            let pk = cells[i - 1];
            let (px, py) = xy(pk);
            let (ddx, ddy) = (x - px, y - py);
            let turn = i > 1 && (ddx != pdx || ddy != pdy);
            pdx = ddx;
            pdy = ddy;
            if !(turn || last || i % every == 0) {
                continue;
            }
            if turn && !last {
                out.push(Pt { x: px as f64 + 0.5, y: py as f64 + 0.5 });
                continue;
            }
        }
        out.push(Pt { x: x as f64 + 0.5, y: y as f64 + 0.5 });
    }
    out
}
