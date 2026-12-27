//! server/botLineup.ts in Rust (brain_rs): fast pad lineups, the keys for this tick that bring the ball onto a boost pad
//! rolling along the shot's way, found by playing tries forward (bot-rs/src/lib.rs line_keys's port, on arguments
//! instead of the wasm module's statics). The same numbers bit for bit (harness B, map_check.rs).
#![allow(clippy::too_many_arguments)]

use super::map::{clear_at, Clearance, C_LINEUP};
use super::jsnum;

const KEY_UP: u32 = super::consts::KEY_UP as u32;
const KEY_DOWN: u32 = super::consts::KEY_DOWN as u32;
const KEY_LEFT: u32 = super::consts::KEY_LEFT as u32;
const KEY_RIGHT: u32 = super::consts::KEY_RIGHT as u32;

const DT: f64 = 1.0 / 60.0;
const KX: [f64; 9] = [0.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0, 0.0, 1.0];
const KY: [f64; 9] = [0.0, 0.0, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];
const HOLDS: [i64; 4] = [1, 4, 8, 14];
const WAY_L: [f64; 3] = [1.6, 2.6, 3.6];
const WAY_S: [f64; 5] = [-2.0, -1.0, 0.0, 1.0, 2.0];
const TH: f64 = 0.05;
const BRAKE: f64 = 0.6;
const R: f64 = 0.475;

/// botLineup.ts Lineup
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lineup {
    pub keys: u32,
    pub t: i64,
    pub err: f64,
}

#[inline]
fn key_toward(e: f64, w: f64, top: f64, th: f64) -> f64 {
    if e > th || (w >= top && e >= -th) {
        1.0
    } else if e < -th || (w <= -top && e <= th) {
        -1.0
    } else {
        0.0
    }
}

/// botLineup.ts:69 lineupTs: (px, py, vx, vy) the ball; (cx, cy) the pad; (ux, uy) the shot's way; touch: the distance
/// between middles at which the pad takes the ball; avoid: circles (x, y, r); max_t: ticks to look. Adds its tries'
/// ticks to cost[C_LINEUP].
pub fn lineup_keys(c: &Clearance, acc: f64, max: f64, damp: f64, px: f64, py: f64, vx: f64, vy: f64, cx: f64, cy: f64, ux: f64, uy: f64, touch: f64, avoid: &[f64], tol: f64, max_t: i64, cost: &mut [f64; 8]) -> Option<Lineup> {
    let mut best = f64::INFINITY;
    let mut best_err = f64::INFINITY;
    let mut bk: i64 = -1;
    let mut bt: i64 = 0;
    let nx = -uy;
    let ny = ux;
    let t2 = touch * touch;
    let top = max * 0.995;
    let brake = acc * 60.0 * BRAKE;
    let n_try = 9 * HOLDS.len() + WAY_L.len() * WAY_S.len();
    for k in 0..n_try {
        let way = k >= 9 * HOLDS.len();
        let i: i64 = if way { -1 } else { (k % 9) as i64 };
        let hold = if way { 0 } else { HOLDS[k / 9] };
        if i == 0 && hold > 4 {
            continue;
        }
        let w = if way { k - 9 * HOLDS.len() } else { 0 };
        let wl = if way { WAY_L[w / WAY_S.len()] } else { 0.0 };
        let ws = if way { WAY_S[w % WAY_S.len()] } else { 0.0 };
        let wx0 = cx - ux * wl + nx * ws;
        let wy0 = cy - uy * wl + ny * ws;
        if way && clear_at(c, wx0, wy0) < R + 0.1 {
            continue;
        }
        let lim: i64 = if best < 1e4 { jsnum::min(max_t as f64, best - 1.0) as i64 } else { max_t };
        cost[C_LINEUP] += lim as f64;
        let (kx0, ky0) = if way { (0.0, 0.0) } else { (KX[i as usize], KY[i as usize]) };
        let (hit, err, first) = line_try(c, acc, max, damp, top, brake, px, py, vx, vy, cx, cy, ux, uy, nx, ny, t2, way, wx0, wy0, wl, ws, kx0, ky0, hold, lim, avoid);
        if hit < 0 {
            continue;
        }
        let sc = if err <= tol { hit as f64 } else { 1e4 + err * 100.0 + hit as f64 };
        if sc < best {
            best = sc;
            bk = first as i64;
            bt = hit;
            best_err = err;
        }
    }
    if bk < 0 {
        return None;
    }
    Some(Lineup { keys: bk as u32, t: bt, err: best_err })
}

/// botLineup.ts:110 lineTry: one try played forward (the touch tick or -1, its error in degrees, its first keys)
fn line_try(c: &Clearance, acc: f64, max: f64, damp: f64, top: f64, brake: f64, px: f64, py: f64, vx: f64, vy: f64, cx: f64, cy: f64, ux: f64, uy: f64, nx: f64, ny: f64, t2: f64, way: bool, wx0: f64, wy0: f64, wl: f64, ws: f64, kx0: f64, ky0: f64, hold: i64, lim: i64, avoid: &[f64]) -> (i64, f64, u32) {
    let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
    let (mut kx, mut ky) = (kx0, ky0);
    let mut hit: i64 = -1;
    let mut err = 0.5f64;
    let mut first: u32 = 0;
    let mut to_way = way;
    let mut behind = (px - cx) * ux + (py - cy) * uy < -0.2;
    let mut t: i64 = 1;
    while t <= lim {
        if to_way {
            let rx = x - cx;
            let ry = y - cy;
            if (x - wx0) * (x - wx0) + (y - wy0) * (y - wy0) < 0.8 || (rx * ux + ry * uy < -wl + 0.5 && (rx * nx + ry * ny - ws).abs() < 1.0) {
                to_way = false;
            }
        }
        if to_way && (t == 1 || t % 2 == 1) {
            let dx = wx0 - x;
            let dy = wy0 - y;
            let d0 = (dx * dx + dy * dy).sqrt();
            let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
            let s = max / jsnum::max(jsnum::max((dx / d).abs(), (dy / d).abs()), 0.05);
            let wx = (dx / d) * s;
            let wy = (dy / d) * s;
            kx = key_toward(wx - u, wx, top, 0.2);
            ky = key_toward(wy - v, wy, top, 0.2);
        } else if !to_way && t > hold && (t - hold) % 2 == 1 {
            let rx = x - cx;
            let ry = y - cy;
            let off = rx * nx + ry * ny;
            let va = u * ux + v * uy;
            let room = jsnum::max(0.0, off.abs() - 0.2);
            let sg = if off > 0.0 {
                -1.0
            } else if off < 0.0 {
                1.0
            } else {
                0.0
            };
            let side = sg * jsnum::min(2.5, (2.0 * brake * room).sqrt());
            let a = jsnum::max(va + 1.5, max);
            let wx = ux * a + nx * side;
            let wy = uy * a + ny * side;
            kx = key_toward(wx - u, wx, top, TH);
            ky = key_toward(wy - v, wy, top, TH);
        }
        if t == 1 {
            first = (if kx > 0.0 {
                KEY_RIGHT
            } else if kx < 0.0 {
                KEY_LEFT
            } else {
                0
            }) | (if ky > 0.0 {
                KEY_DOWN
            } else if ky < 0.0 {
                KEY_UP
            } else {
                0
            });
        }
        if kx != 0.0 && u * kx < max {
            u += kx * acc;
        }
        if ky != 0.0 && v * ky < max {
            v += ky * acc;
        }
        u *= damp;
        v *= damp;
        x += u * DT;
        y += v * DT;
        let rx = x - cx;
        let ry = y - cy;
        if rx * rx + ry * ry < t2 {
            let s = (u * u + v * v).sqrt();
            if s < 0.5 {
                break;
            }
            let along = (u * ux + v * uy) / s;
            err = (jsnum::acos(jsnum::max(-1.0, jsnum::min(1.0, along))) * 180.0) / std::f64::consts::PI;
            hit = t;
            break;
        }
        let al = rx * ux + ry * uy;
        if al < -0.2 {
            behind = true;
        } else if behind && al > 0.2 {
            break;
        }
        if ((t & 1) == 1 || t < 6) && clear_at(c, x, y) < R + 0.03 {
            break;
        }
        let mut bad = false;
        let mut j = 0usize;
        while j < avoid.len() {
            let dx = x - avoid[j];
            let dy = y - avoid.get(j + 1).copied().unwrap_or(f64::NAN);
            let r = avoid.get(j + 2).copied().unwrap_or(f64::NAN);
            if dx * dx + dy * dy < r * r {
                bad = true;
                break;
            }
            j += 3;
        }
        if bad {
            break;
        }
        t += 1;
    }
    (hit, err, first)
}
