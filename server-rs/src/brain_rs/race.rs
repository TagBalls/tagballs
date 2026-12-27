//! botRace.ts: exact races between our ball and the enemy balls (botMoves.ts capgo, juke), for Elite and Expert
//! carriers. Our side played tick by tick with its own physics (drive.rs Mover); their side the box of places each
//! axis can reach. (The cost counts, botCost.ts, are left out: they only matter with MOVES.budget, which is off.)
use super::drive::Mover;
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use super::jsnum::{hypot, max, maxn, min};
use super::map::Clearance;

const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;

/// botRace.ts:23 axisReach: the furthest an axis gets the + way in t seconds from speed v (accel a up to top speed m)
pub fn axis_reach(v: f64, t: f64, a: f64, m: f64) -> f64 {
    if v >= m {
        return v * t;
    }
    let t1 = (m - v) / a;
    if t <= t1 {
        return v * t + 0.5 * a * t * t;
    }
    v * t1 + 0.5 * a * t1 * t1 + m * (t - t1)
}

/// botRace.ts:30 Foe
#[derive(Clone, Copy, Debug)]
pub struct Foe {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub a: f64,
    pub m: f64,
}

/// a Float32Array read: NaN past the end (and at a fractional index, as JS's undefined)
fn at32(a: &[f32], i: f64) -> f64 {
    if i >= 0.0 && i.fract() == 0.0 && (i as usize) < a.len() {
        a[i as usize] as f64
    } else {
        f64::NAN
    }
}

/// botRace.ts:35 firstTouch: the first tick (1-based, of xs/ys: our ball's middle each tick) that foe f can touch us
/// (within rad), or 0: never within n ticks. delay: seconds they roll on before they react; lead: ticks of head start;
/// from: ticks before which a touch doesn't count. (TS defaults: delay 0, lead 0, from 0.)
#[allow(clippy::too_many_arguments)]
pub fn first_touch(xs: &[f32], ys: &[f32], n: f64, f: &Foe, rad: f64, delay: f64, lead: f64, from: f64) -> f64 {
    let r2 = rad * rad;
    let mut k = max(1.0, from);
    while k <= n {
        let t = (k + lead) * DT;
        let (mut cx, mut cy, mut tt) = (f.x, f.y, t);
        if delay > 0.0 {
            let d = min(t, delay);
            cx += f.vx * d;
            cy += f.vy * d;
            tt = t - d;
        }
        let hx = cx + if tt > 0.0 { axis_reach(f.vx, tt, f.a, f.m) } else { 0.0 };
        let lx = cx - if tt > 0.0 { axis_reach(-f.vx, tt, f.a, f.m) } else { 0.0 };
        let hy = cy + if tt > 0.0 { axis_reach(f.vy, tt, f.a, f.m) } else { 0.0 };
        let ly = cy - if tt > 0.0 { axis_reach(-f.vy, tt, f.a, f.m) } else { 0.0 };
        let (px, py) = (at32(xs, k - 1.0), at32(ys, k - 1.0));
        let ox = if px < lx { lx - px } else if px > hx { px - hx } else { 0.0 };
        let oy = if py < ly { ly - py } else if py > hy { py - hy } else { 0.0 };
        if ox * ox + oy * oy < r2 {
            return k;
        }
        k += 1.0;
    }
    0.0
}

/// botRace.ts:54 raceTo: our ball from (px, py) at (vx, vy), steering straight for (tx, ty) at full speed (keys every
/// other tick, an axis wanted at top speed held): its middle each tick into xs/ys (stored as f32; past their end
/// dropped), up to max_t ticks. Returns the tick it comes within `reach` of the spot (0: not in time, or it met a wall,
/// or a circle in `avoid`: x, y, r).
#[allow(clippy::too_many_arguments)]
pub fn race_to(c: Option<&Clearance>, mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, tx: f64, ty: f64, reach: f64, max_t: f64, xs: &mut [f32], ys: &mut [f32], avoid: &[f64]) -> f64 {
    let (mut kx, mut ky) = (0.0f64, 0.0f64);
    let top = mv.max * 0.995;
    let r2 = reach * reach;
    let (acc, mx, damp) = (mv.acc, mv.max, mv.damp);
    let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
    let mut t = 1.0f64;
    while t <= max_t {
        if (t as i64) & 1 == 1 {
            let (dx, dy) = (tx - x, ty - y);
            let d0 = (dx * dx + dy * dy).sqrt();
            let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
            let s = mx / maxn(&[(dx / d).abs(), (dy / d).abs(), 0.05]);
            let (wx, wy) = ((dx / d) * s, (dy / d) * s);
            let (ex, ey) = (wx - u, wy - v);
            kx = if ex > 0.2 || (wx >= top && ex >= -0.2) { 1.0 } else if ex < -0.2 || (wx <= -top && ex <= 0.2) { -1.0 } else { 0.0 };
            ky = if ey > 0.2 || (wy >= top && ey >= -0.2) { 1.0 } else if ey < -0.2 || (wy <= -top && ey <= 0.2) { -1.0 } else { 0.0 };
        }
        if kx != 0.0 && u * kx < mx {
            u += kx * acc;
        }
        if ky != 0.0 && v * ky < mx {
            v += ky * acc;
        }
        u *= damp;
        v *= damp;
        x += u * DT;
        y += v * DT;
        let i = (t - 1.0) as usize;
        if i < xs.len() {
            xs[i] = x as f32;
        }
        if i < ys.len() {
            ys[i] = y as f32;
        }
        if (x - tx) * (x - tx) + (y - ty) * (y - ty) < r2 {
            return t;
        }
        if let Some(c) = c {
            if c.at(x, y) < R + 0.02 {
                return 0.0;
            }
        }
        let mut j = 0;
        while j < avoid.len() {
            let (ax, ay) = (x - avoid[j], y - avoid.get(j + 1).copied().unwrap_or(f64::NAN));
            let ar = avoid.get(j + 2).copied().unwrap_or(f64::NAN);
            if ax * ax + ay * ay < ar * ar {
                return 0.0;
            }
            j += 3;
        }
        t += 1.0;
    }
    0.0
}

/// botRace.ts:91 raceKeys: the keys raceTo presses first from this state
pub fn race_keys(mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, tx: f64, ty: f64) -> i64 {
    let top = mv.max * 0.995;
    let (dx, dy) = (tx - px, ty - py);
    let d0 = hypot(dx, dy);
    let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
    let s = mv.max / maxn(&[(dx / d).abs(), (dy / d).abs(), 0.05]);
    let (wx, wy) = ((dx / d) * s, (dy / d) * s);
    let (ex, ey) = (wx - vx, wy - vy);
    (if ex > 0.2 || (wx >= top && ex >= -0.2) { KEY_RIGHT } else if ex < -0.2 || (wx <= -top && ex <= 0.2) { KEY_LEFT } else { 0 })
        | (if ey > 0.2 || (wy >= top && ey >= -0.2) { KEY_DOWN } else if ey < -0.2 || (wy <= -top && ey <= 0.2) { KEY_UP } else { 0 })
}
