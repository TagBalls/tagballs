//! botDrive.ts: precise driving for Elite and Expert bots: a racing line pulled tight through the route, a speed for each
//! point on it, and a short look ahead at what each key would do. (The cost counts, botCost.ts, are left out: they only
//! matter with MOVES.budget, which is off.)
use super::bot::{ClearOf, DriveState, Line};
use super::consts::{pu_index, Phys, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS};
use super::flags::BOT_FLAGS;
use super::jsnum::{max, maxn, min};
use super::moves::MOVES;
use super::view::{FeatType, Feature, ParsedMap};
use super::w3shared::{boosted, by_cell_at, floor_at, has_sand, on_team_tile, sand_top, wet_k, Floor};
use super::map::{cell_layer, cell_x, cell_y, Clearance, Grid};
use super::world::Room;

const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;
/// the length of (a, b) as botDrive.ts hyp: sqrt(a*a + b*b), not Math.hypot
fn hyp(a: f64, b: f64) -> f64 {
    (a * a + b * b).sqrt()
}
/// `x || d`
fn or(x: f64, d: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        d
    } else {
        x
    }
}

/// botDrive.ts:30 TUNE
pub struct Tune {
    pub turn: f64,
    pub margin: f64,
}
pub const TUNE: Tune = Tune { turn: 1.0, margin: 0.15 };
const METAL_REST: f64 = 0.03;
const METAL_FRICTION: f64 = 0.3;

/// botDrive.ts:34 Mover: how this ball moves right now
#[derive(Clone, Copy, Debug)]
pub struct Mover {
    pub acc: f64,
    pub max: f64,
    pub damp: f64,
    pub bounce: f64,
    pub rubber: f64,
    pub cushion: f64,
    pub phys: Phys,
}
/// botDrive.ts:35 mover (TS default phys: PHYS)
pub fn mover(accel: f64, max: f64, damping: f64, phys: &Phys) -> Mover {
    Mover { acc: accel * DT, max, damp: 1.0 / (1.0 + damping * DT), bounce: phys.wall_restitution, rubber: phys.rubber_restitution, cushion: phys.cushion_restitution, phys: *phys }
}

const KX: [f64; 9] = [0.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0, 0.0, 1.0];
const KY: [f64; 9] = [0.0, 0.0, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];
fn keys_of(kx: f64, ky: f64) -> i64 {
    (if kx > 0.0 { KEY_RIGHT } else if kx < 0.0 { KEY_LEFT } else { 0 }) | (if ky > 0.0 { KEY_DOWN } else if ky < 0.0 { KEY_UP } else { 0 })
}
fn kx_of(k: i64) -> f64 {
    (if k & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if k & KEY_LEFT != 0 { 1.0 } else { 0.0 })
}
fn ky_of(k: i64) -> f64 {
    (if k & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if k & KEY_UP != 0 { 1.0 } else { 0.0 })
}

/// botDrive.ts:46 fits: a ball rolling straight from a to b keeps at least `rad` from every wall
pub fn fits(c: &Clearance, ax: f64, ay: f64, bx: f64, by: f64, rad: f64) -> bool {
    let (dx, dy) = (bx - ax, by - ay);
    let d = hyp(dx, dy);
    let n = max(1.0, (d / 0.3).ceil());
    let mut i = 1.0;
    while i <= n {
        let s = i / n;
        let need = if s * d < 0.4 { R + 0.02 } else { rad };
        if c.at(ax + dx * s, ay + dy * s) < need {
            return false;
        }
        i += 1.0;
    }
    true
}

pub type SegOk<'a> = &'a dyn Fn(f64, f64, f64, f64) -> bool;
pub type PtOk<'a> = &'a dyn Fn(f64, f64) -> bool;

/// botDrive.ts:62 pull: string pulling along the route's points; the indices of the corners (TS default reach = 10)
#[allow(clippy::too_many_arguments)]
pub fn pull(c: &Clearance, ax: f64, ay: f64, xs: &[f64], ys: &[f64], rad: f64, ok: Option<SegOk>, reach: f64, first: Option<PtOk>) -> Vec<usize> {
    let mut out = Vec::new();
    let n = xs.len() as i64;
    let (mut i, mut px, mut py) = (-1i64, ax, ay);
    while i < n - 1 && out.len() < 8 {
        let mut best = i + 1;
        let mut j = i + 2;
        while j < n && (j as f64) <= i as f64 + reach {
            if !fits(c, px, py, xs[j as usize], ys[j as usize], rad) || (first.is_some() && i < 0 && !(first.unwrap())(xs[j as usize], ys[j as usize])) {
                break;
            }
            best = j;
            j += 1;
        }
        while best > i + 1 && ok.is_some() && !(ok.unwrap())(px, py, xs[best as usize], ys[best as usize]) {
            best -= 1;
        }
        out.push(best as usize);
        i = best;
        px = xs[best as usize];
        py = ys[best as usize];
    }
    out
}

/// (botDrive.ts:83 Line is bot.rs Line: its `c` says which of the map's clearances it was drawn on; the functions here
/// that read a line's clearance take that clearance as well, resolved by the caller from BotData)

/// botDrive.ts:87 turnSpeed
#[allow(clippy::too_many_arguments)]
fn turn_speed(c: &Clearance, mv: &Mover, x: f64, y: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let cos = ax * bx + ay * by;
    if cos > 0.97 {
        return f64::INFINITY;
    }
    let sin = max(0.0, 1.0 - cos * cos).sqrt();
    let (mut ox, mut oy) = (ax - cos * bx, ay - cos * by);
    if cos < 0.0 {
        ox = ax;
        oy = ay;
    }
    let ol = or(hyp(ox, oy), 1.0);
    ox /= ol;
    oy /= ol;
    let mut room = 0.0;
    let mut s = 0.25;
    while s <= 2.5 {
        if c.at(x + ox * s, y + oy * s) < R + 0.05 {
            break;
        }
        room = s;
        s += 0.25;
    }
    let brake = mv.acc * 60.0;
    let v = ((2.0 * brake * max(0.12, room)).sqrt() + 0.6) * TUNE.turn;
    if cos >= 0.0 {
        v / max(0.2, sin)
    } else {
        v
    }
}

/// botDrive.ts:112 makeLine (cof: which clearance `c` is; sim: where a ball's momentum is checked, nowhere when None;
/// TS defaults vx = vy = 0)
#[allow(clippy::too_many_arguments)]
pub fn make_line(c: &Clearance, cof: ClearOf, mv: &Mover, px: f64, py: f64, xs: &[f64], ys: &[f64], end_v: f64, sim: Option<PtOk>, vx: f64, vy: f64) -> Line {
    let mut x = vec![px];
    x.extend_from_slice(xs);
    let mut y = vec![py];
    y.extend_from_slice(ys);
    let n = x.len();
    let mut s = vec![0.0];
    let mut v = vec![f64::INFINITY];
    for i in 1..n {
        s.push(s[i - 1] + hyp(x[i] - x[i - 1], y[i] - y[i - 1]));
    }
    for i in 1..n.saturating_sub(1) {
        let (al, bl) = (or(s[i] - s[i - 1], 1.0), or(s[i + 1] - s[i], 1.0));
        let (ax, ay, bx, by) = ((x[i] - x[i - 1]) / al, (y[i] - y[i - 1]) / al, (x[i + 1] - x[i]) / bl, (y[i + 1] - y[i]) / bl);
        let mut vt = turn_speed(c, mv, x[i], y[i], ax, ay, bx, by);
        if let Some(sim) = sim {
            if ax * bx + ay * by < 0.97 && c.at(x[i], y[i]) < R + 1.2 && sim(x[i], y[i]) {
                let (mx, my) = if i + 2 < n { (x[i + 2], y[i + 2]) } else { (f64::NAN, f64::NAN) };
                vt = min(vt, sim_turn_speed(c, mv, x[i], y[i], ax, ay, x[i + 1], y[i + 1], mx, my, mv.max * 1.42));
            }
        }
        v.push(vt);
    }
    if n > 1 {
        v.push(end_v);
    }
    let sp = hyp(vx, vy);
    if let Some(sim) = sim {
        if n > 1
            && sp > 1.5
            && (c.at(px, py) < R + 1.5 || c.at(x[1], y[1]) < R + 1.2 || (n > 2 && c.at(x[2], y[2]) < R + 1.2))
            && (sim(px, py) || sim(x[1], y[1]) || (n > 2 && sim(x[2], y[2])))
        {
            let (mx, my) = if n > 2 { (x[2], y[2]) } else { (f64::NAN, f64::NAN) };
            v[0] = sim_turn_speed(c, mv, px, py, vx / sp, vy / sp, x[1], y[1], mx, my, mv.max * 1.42);
        }
    }
    Line { x, y, v, s, c: cof }
}

/// botDrive.ts:131 along: where (px, py) is along the line: (seg, s, off)
fn along(l: &Line, px: f64, py: f64, seg: f64) -> (f64, f64, f64) {
    let (mut best, mut bs, mut bt) = (f64::INFINITY, seg, 0.0);
    let n = l.x.len() as f64;
    let mut i = max(0.0, seg);
    while i < n - 1.0 && i <= seg + 3.0 {
        let k = i as usize;
        let (ax, ay, dx, dy) = (l.x[k], l.y[k], l.x[k + 1] - l.x[k], l.y[k + 1] - l.y[k]);
        let l2 = dx * dx + dy * dy;
        let mut t = if l2 > 0.0 { ((px - ax) * dx + (py - ay) * dy) / l2 } else { 0.0 };
        t = if t < 0.0 { 0.0 } else if t > 1.0 { 1.0 } else { t };
        let (qx, qy) = (ax + dx * t - px, ay + dy * t - py);
        let d2 = qx * qx + qy * qy;
        if d2 < best - 1e-9 {
            best = d2;
            bs = i;
            bt = t;
        }
        i += 1.0;
    }
    let sat = |j: f64| if j >= 0.0 && (j as usize) < l.s.len() && j.fract() == 0.0 { l.s[j as usize] } else { f64::NAN };
    (bs, sat(bs) + bt * or(sat(bs + 1.0) - sat(bs), 0.0), best.sqrt())
}

/// botDrive.ts:151 lineWant: the velocity to want at (px, py) moving at (vx, vy): (x, y, seg; NaN: as it was). lc: the
/// line's clearance (l.c resolved)
#[allow(clippy::too_many_arguments)]
pub fn line_want(l: &Line, lc: &Clearance, mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, seg: f64) -> (f64, f64, f64) {
    let n = l.x.len();
    if n < 2 {
        // (out.x = out.y = 0; out.seg as it was: the caller's)
        return (0.0, 0.0, f64::NAN);
    }
    let (aseg, a_s, aoff) = along(l, px, py, seg);
    let sp = hyp(vx, vy);
    let look = max(0.35, min(0.45 + 0.13 * sp - 0.5 * aoff, 0.3 + 2.5 * (lc.at(px, py) - R)));
    let end = l.s[n - 1];
    let at = min(end, a_s + look);
    let mut i = aseg as usize;
    while i < n - 2 && l.s[i + 1] < at {
        i += 1;
    }
    let sl = or(l.s[i + 1] - l.s[i], 1.0);
    let t = min(1.0, (at - l.s[i]) / sl);
    let (lx, ly) = (l.x[i] + (l.x[i + 1] - l.x[i]) * t, l.y[i] + (l.y[i + 1] - l.y[i]) * t);
    let (mut dx, mut dy) = (lx - px, ly - py);
    let mut dl = hyp(dx, dy);
    if dl < 1e-3 {
        dx = l.x[i + 1] - l.x[i];
        dy = l.y[i + 1] - l.y[i];
        dl = or(hyp(dx, dy), 1.0);
    }
    dx /= dl;
    dy /= dl;
    let mut v = mv.max / maxn(&[dx.abs(), dy.abs(), 0.05]);
    let on = vx * dx + vy * dy;
    if on > v {
        v = on;
    }
    let brake = mv.acc * 60.0 * 1.05;
    let drag = if BOT_FLAGS.linebrake { (1.0 / mv.damp - 1.0) * 60.0 } else { 0.0 };
    if l.v[0] != f64::INFINITY {
        let cap = (l.v[0] * l.v[0] + 2.0 * (brake + drag * l.v[0]) * a_s).sqrt();
        if cap < v {
            v = cap;
        }
    }
    for j in (aseg as usize + 1)..n {
        let d = l.s[j] - a_s;
        if d > 14.0 {
            break;
        }
        let lim = l.v[j];
        if lim == f64::INFINITY {
            continue;
        }
        let cap = (lim * lim + 2.0 * (brake + drag * lim) * max(0.0, d)).sqrt();
        if cap < v {
            v = cap;
        }
    }
    (dx * v, dy * v, aseg)
}

/// botDrive.ts:199 keysToward: the keys that push (vx, vy) toward (wx, wy) (TS default top = Infinity)
pub fn keys_toward(vx: f64, vy: f64, wx: f64, wy: f64, th: f64, top: f64) -> i64 {
    let (ex, ey, t) = (wx - vx, wy - vy, top * 0.995);
    (if ex > th || (wx >= t && ex >= -th) { KEY_RIGHT } else if ex < -th || (wx <= -t && ex <= th) { KEY_LEFT } else { 0 })
        | (if ey > th || (wy >= t && ey >= -th) { KEY_DOWN } else if ey < -th || (wy <= -t && ey <= th) { KEY_UP } else { 0 })
}
/// botDrive.ts:204 satTop
pub fn sat_top(mv: &Mover) -> f64 {
    if MOVES.sat {
        mv.max
    } else {
        f64::INFINITY
    }
}

/// botDrive.ts:215 Roll
#[derive(Clone, Copy, Debug, Default)]
pub struct Roll {
    pub pop: f64,
    pub prog: f64,
    pub off: f64,
    pub room: f64,
    pub impact: f64,
    pub held: bool,
    pub carry: f64,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
}
pub const HZ_POP: f64 = 0.0;
pub const HZ_BOOST: f64 = 1.0;
pub const HZ_BOMB: f64 = 2.0;
pub const HZ_AT: f64 = 16.0;
const IMPACT: f64 = 3.0;
const CLEAR_BIG: f64 = 99.0;

/// botDrive.ts:216 rollout (l: the line and its clearance)
#[allow(clippy::too_many_arguments)]
pub fn rollout(c: &Clearance, mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, first: i64, hold: f64, ticks: f64, l: Option<(&Line, &Clearance)>, seg: f64, want: (f64, f64), hz: &[f64], th: f64) -> Roll {
    let (mut kx, mut ky) = (kx_of(first), ky_of(first));
    let mut seg = seg;
    let (mut pop, mut held, mut done, mut near_hit, mut used_pads) = (-1.0f64, false, -1.0f64, false, 0u32);
    let n = l.map(|l| l.0.x.len()).unwrap_or(0);
    let (ex, ey) = l.map(|l| (l.0.x[n - 1], l.0.y[n - 1])).unwrap_or((0.0, 0.0));
    let (mut px, mut py, mut vx, mut vy) = (px, py, vx, vy);
    let (mut min_room, mut err, mut impact, mut room) = (CLEAR_BIG, 0.0f64, 0.0f64, 1.0f64);
    let hzv = |i: usize| hz.get(i).copied().unwrap_or(f64::NAN);
    let mut t = 1.0f64;
    while t <= ticks {
        if t > hold && (t - hold) % 3.0 == 1.0 {
            let (mut wx, mut wy) = want;
            if let Some((l, lc)) = l {
                let w = line_want(l, lc, mv, px, py, vx, vy, seg);
                wx = w.0;
                wy = w.1;
                if !w.2.is_nan() {
                    seg = w.2;
                }
            }
            let k = keys_toward(vx, vy, wx, wy, th, sat_top(mv));
            kx = kx_of(k);
            ky = ky_of(k);
        }
        if kx != 0.0 && vx * kx < mv.max {
            vx += kx * mv.acc;
        }
        if ky != 0.0 && vy * ky < mv.max {
            vy += ky * mv.acc;
        }
        vx *= mv.damp;
        vy *= mv.damp;
        px += vx * DT;
        py += vy * DT;
        if l.is_none() {
            err += (vx - want.0).abs() + (vy - want.1).abs();
        }
        if room < 0.6 || (t as i64) & 1 != 0 || t == ticks {
            room = c.at(px, py) - R;
            if room < min_room {
                min_room = room;
            }
            if room < 0.05 {
                let mut gx = c.at(px + 0.05, py) - c.at(px - 0.05, py);
                let mut gy = c.at(px, py + 0.05) - c.at(px, py - 0.05);
                let gl = hyp(gx, gy);
                if gl > 1e-6 {
                    gx /= gl;
                    gy /= gl;
                    let vn = -(vx * gx + vy * gy);
                    if room >= 0.0 {
                        if vn > 0.4 && !near_hit {
                            impact += vn * vn * IMPACT * 0.5;
                            near_hit = true;
                        }
                    } else {
                        px -= gx * room;
                        py -= gy * room;
                        if vn > 0.0 {
                            let mt = c.mat(px - gx * (R + 0.1), py - gy * (R + 0.1));
                            if mt == 3 || mt == 4 {
                                held = true;
                                vx = 0.0;
                                vy = 0.0;
                                impact += 4.0;
                            } else {
                                let e = if mt == 1 { mv.rubber } else if mt == 2 { mv.cushion } else if mt == 6 { METAL_REST } else { mv.bounce };
                                vx += (1.0 + e) * vn * gx;
                                vy += (1.0 + e) * vn * gy;
                                let mu = if mt == 1 { 0.1 } else if mt == 2 { mv.phys.cushion_friction } else if mt == 6 { METAL_FRICTION } else { mv.phys.wall_friction };
                                let (tx, ty) = (vx - (vx * gx + vy * gy) * gx, vy - (vx * gx + vy * gy) * gy);
                                let tl = hyp(tx, ty);
                                if tl > 1e-6 {
                                    let k = min(mu * (1.0 + e) * vn, tl / 3.0) / tl;
                                    vx -= tx * k;
                                    vy -= ty * k;
                                }
                                impact += (1.0 - e * e) * (vn * vn * IMPACT * (if near_hit { 0.5 } else { 1.0 }) + (if vn > 0.4 { 2.0 } else { 0.0 }));
                            }
                        }
                    }
                }
            } else {
                near_hit = false;
            }
            let mut i = 0usize;
            while i < hz.len() {
                let (dx, dy) = (px - hzv(i), py - hzv(i + 1));
                let hr = hzv(i + 2);
                if dx * dx + dy * dy >= hr * hr {
                    i += 4;
                    continue;
                }
                let kind = hzv(i + 3);
                if kind >= HZ_AT {
                    if (t - (kind - HZ_AT)).abs() > 2.0 {
                        i += 4;
                        continue;
                    }
                    pop = t;
                    break;
                }
                if kind == HZ_POP {
                    pop = t;
                    break;
                }
                if kind == HZ_BOMB {
                    impact += 30.0;
                    pop = t;
                    break;
                }
                let bit = 1u32 << ((i >> 2) & 31);
                if kind == HZ_BOOST && used_pads & bit == 0 {
                    used_pads |= bit;
                    let sp = hyp(vx, vy);
                    if sp > 1e-3 {
                        (vx, vy) = boosted(vx, vy, vx / sp, vy / sp, &mv.phys);
                    }
                    if throw_pops(c, mv, hz, px, py, vx, vy) {
                        pop = t;
                        break;
                    }
                }
                i += 4;
            }
            if pop >= 0.0 {
                break;
            }
            if l.is_some() && (px - ex) * (px - ex) + (py - ey) * (py - ey) < 0.36 {
                done = t;
                break;
            }
        }
        if pop >= 0.0 {
            break;
        }
        t += 1.0;
    }
    let (fx, fy, fvx, fvy) = (px, py, vx, vy);
    let (mut off, mut carry) = (0.0, 0.0);
    let prog = if let Some((l, _)) = l {
        if done >= 0.0 {
            l.s[n - 1] + (ticks - done) * DT * 4.0
        } else {
            let a = along(l, fx, fy, seg);
            off = a.2;
            let i = min(n as f64 - 2.0, a.0) as usize;
            let (dx, dy) = (l.x[i + 1] - l.x[i], l.y[i + 1] - l.y[i]);
            let dl = or(hyp(dx, dy), 1.0);
            carry = (fvx * dx + fvy * dy) / dl;
            a.1
        }
    } else {
        -err * DT
    };
    Roll { pop, prog, off, room: min_room, impact, held, carry, x: fx, y: fy, vx: fvx, vy: fvy }
}

/// botDrive.ts:330 throwPops
#[allow(clippy::too_many_arguments)]
fn throw_pops(c: &Clearance, mv: &Mover, hz: &[f64], px: f64, py: f64, vx: f64, vy: f64) -> bool {
    let sp = hyp(vx, vy);
    if sp < 1e-3 {
        return false;
    }
    let (ux, uy) = (vx / sp, vy / sp);
    let run = min(9.0, (sp * DT) / max(0.005, 1.0 - mv.damp));
    let mut s = 0.3;
    while s <= run {
        let (x, y) = (px + ux * s, py + uy * s);
        if c.at(x, y) - R < -0.1 {
            return false;
        }
        let mut i = 0;
        while i < hz.len() {
            if hz.get(i + 3).copied().unwrap_or(f64::NAN) != HZ_POP {
                i += 4;
                continue;
            }
            let (dx, dy) = (x - hz[i], y - hz[i + 1]);
            if dx * dx + dy * dy < hz[i + 2] * hz[i + 2] {
                return true;
            }
            i += 4;
        }
        s += 0.3;
    }
    false
}

/// botDrive.ts:359 scoreOf
fn score_of(r: &Roll) -> f64 {
    (if r.pop >= 0.0 { -1000.0 + r.pop * 4.0 } else { 0.0 }) + r.prog + 0.25 * r.carry - 0.8 * max(0.0, r.off - 0.3) - r.impact + 1.5 * min(0.12, r.room)
}

/// botDrive.ts:365 safeKeys (TS default wall_ok = false)
#[allow(clippy::too_many_arguments)]
pub fn safe_keys(c: &Clearance, mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, keys: i64, hold: f64, ticks: f64, l: Option<(&Line, &Clearance)>, seg: f64, want: (f64, f64), hz: &[f64], th: f64, wall_ok: bool) -> i64 {
    let base = rollout(c, mv, px, py, vx, vy, keys, hold, ticks, l, seg, want, hz, th);
    if base.pop < 0.0 && !base.held && (base.impact < 0.15 || wall_ok) {
        return keys;
    }
    let (mut best, mut bs) = (keys, score_of(&base) + 0.05);
    for i in 0..9 {
        let k = keys_of(KX[i], KY[i]);
        if k == keys {
            continue;
        }
        let sc = score_of(&rollout(c, mv, px, py, vx, vy, k, hold, ticks, l, seg, want, hz, th));
        if sc > bs + 1e-6 {
            bs = sc;
            best = k;
        }
    }
    best
}

/// botDrive.ts:381 moverOf (floor 0: a one-floor map)
/// (fl: the ball's layer on a multi-layer map: its view's tiles, as physics.ts floorAt and onTeamTile read them)
pub fn mover_of(room: &Room, me: usize, fl: i64) -> Mover {
    let lv = room.map.layer_view(fl);
    let p = &room.phys;
    let pl = &room.players[me];
    let b = pl.body.as_ref().expect("a body");
    let (qx, qy) = (b.x, b.y);
    let grip = pl.pu[pu_index("grip").unwrap()] > room.tick;
    let (mut acc, mut mx, mut damp) = if grip { (p.grip_accel, p.grip_max_speed, p.damping) } else { (p.accel, p.max_speed, p.damping) };
    if pl.carrying < 0 && on_team_tile(lv, qx, qy, pl.team) {
        acc = max(acc, if grip { p.grip_speed_tile_accel } else { p.speed_tile_accel });
        mx = max(mx, p.speed_tile_max);
    }
    match floor_at(lv, qx, qy) {
        Floor::Ice => {
            acc *= p.ice_accel;
            damp = p.ice_damping;
        }
        Floor::Mud => {
            mx *= p.mud_max;
            damp = p.mud_damping;
        }
        Floor::Water => {
            let k = wet_k(lv, qx, qy);
            mx *= max(0.2, 1.0 - (1.0 - p.water_max) * k);
            acc *= max(0.2, 1.0 - (1.0 - p.water_accel) * k);
            damp = p.damping + (p.water_damping - p.damping) * k;
        }
        Floor::None => {
            if room.map.gravity == 0.0 && has_sand(&room.map) {
                let (sunk, k) = sand_top(lv, qx, qy);
                if sunk > 0.0 {
                    mx *= max(0.2, 1.0 - (1.0 - p.sand_max) * k);
                    acc *= max(0.2, 1.0 - (1.0 - p.sand_accel) * k);
                    damp = p.damping + (p.sand_damping - p.damping) * k;
                }
            }
        }
    }
    if b.pw.accel != 1.0 {
        acc *= b.pw.accel;
    }
    mover(acc, mx, damp, p)
}

/// botDrive.ts:550 layerChangeAhead: the next n steps of the route leave our layer (multi-layer maps)
pub fn layer_change_ahead(g: &Grid, path: &[i32], fl: i64, n: usize) -> bool {
    if g.s == 0 {
        return false;
    }
    path.iter().take(n).any(|&k| cell_layer(g, k as i64) != fl)
}

/// (botDrive.ts:413 DriveState is bot.rs DriveState: corners are cell indices, kept as f64 there)

/// botDrive.ts:434 routeLine (TS defaults: centre false, vx = vy = 0, gapAt none)
#[allow(clippy::too_many_arguments)]
pub fn route_line(st: &mut DriveState, g: &Grid, path: &[i32], fl: i64, c: &Clearance, cof: ClearOf, mv: &Mover, px: f64, py: f64, goal: Option<(f64, f64)>, end_v: f64, rad: f64, ok: SegOk, centre: bool, vx: f64, vy: f64, gap_at: Option<PtOk>) -> Option<Line> {
    if path.is_empty() {
        return None;
    }
    let (mut ids, mut xs, mut ys) = (Vec::new(), Vec::new(), Vec::new());
    let (mut prev, mut whole) = (-1i32, true);
    for (i, &n) in path.iter().enumerate() {
        // (g.links: a stacked grid's stairs; a one-floor grid has none)
        let (n, pv) = (n as i64, prev as i64);
        if cell_layer(g, n) != fl || (prev >= 0 && (max((cell_x(g, n) - cell_x(g, pv)).abs() as f64, (cell_y(g, n) - cell_y(g, pv)).abs() as f64) > 1.0 || g.links.as_ref().and_then(|l| l.get(&pv)).is_some_and(|l| l.contains(&n)))) {
            whole = false;
            break;
        }
        if i >= 24 {
            whole = false;
            break;
        }
        ids.push(n as i32);
        xs.push(cell_x(g, n) as f64 + 0.5);
        ys.push(cell_y(g, n) as f64 + 0.5);
        prev = n as i32;
    }
    if ids.is_empty() {
        return None;
    }
    if let Some(goal) = goal {
        let last = xs.len() - 1;
        if whole && (goal.0 - xs[last]).abs() <= 1.0 && (goal.1 - ys[last]).abs() <= 1.0 {
            xs[last] = goal.0;
            ys[last] = goal.1;
        }
    }
    let mut cs: Option<Vec<usize>> = None;
    if !st.corners.is_empty() {
        let mut j = 0usize;
        let mut kept: Vec<usize> = Vec::new();
        for &k in &st.corners {
            let at = ids.iter().skip(j).position(|&x| x as f64 == k).map(|p| p + j);
            match at {
                None => {
                    if kept.is_empty() {
                        continue;
                    }
                    kept.clear();
                    break;
                }
                Some(at) => {
                    kept.push(at);
                    j = at;
                }
            }
        }
        if !kept.is_empty() && *kept.last().unwrap() == ids.len() - 1 {
            cs = Some(kept);
        }
    }
    if let Some(cs0) = cs.as_mut() {
        let mut n = 0;
        while n < 2 && cs0.len() > 1 && fits(c, px, py, xs[cs0[1]], ys[cs0[1]], rad) && ok(px, py, xs[cs0[1]], ys[cs0[1]]) && (!centre || drift_fits(c, mv, px, py, vx, vy, xs[cs0[1]], ys[cs0[1]], f64::NAN, f64::NAN)) {
            cs0.remove(0);
            n += 1;
        }
        if !fits(c, px, py, xs[cs0[0]], ys[cs0[0]], R + 0.02) {
            cs = None;
        }
    }
    let cs = match cs {
        Some(cs) => cs,
        None => {
            let drift = |bx: f64, by: f64| drift_fits(c, mv, px, py, vx, vy, bx, by, f64::NAN, f64::NAN);
            pull(c, px, py, &xs, &ys, rad, Some(ok), 10.0, if centre { Some(&drift) } else { None })
        }
    };
    st.path = Some(path.to_vec());
    st.corners = cs.iter().map(|&i| ids[i] as f64).collect();
    let mut lx: Vec<f64> = cs.iter().map(|&i| xs[i]).collect();
    let mut ly: Vec<f64> = cs.iter().map(|&i| ys[i]).collect();
    if centre {
        centre_corners(c, px, py, &mut lx, &mut ly);
    }
    let any = |_x: f64, _y: f64| true;
    let sim: Option<PtOk> = if centre { Some(gap_at.unwrap_or(&any)) } else { None };
    Some(make_line(c, cof, mv, px, py, &lx, &ly, if whole { end_v } else { f64::INFINITY }, sim, vx, vy))
}

/// botDrive.ts:482 driftFits (TS defaults cx = cy = NaN)
#[allow(clippy::too_many_arguments)]
pub fn drift_fits(c: &Clearance, mv: &Mover, px: f64, py: f64, vx: f64, vy: f64, bx: f64, by: f64, cx: f64, cy: f64) -> bool {
    let (mut tx, mut ty, mut ux, mut uy) = (bx, by, bx - px, by - py);
    let mut len = hyp(ux, uy);
    let mut leg = 0;
    let two = !cx.is_nan();
    let (mut vx, mut vy) = (vx, vy);
    if len < 0.3 {
        if !two {
            return true;
        }
        leg = 1;
        tx = cx;
        ty = cy;
        ux = cx - bx;
        uy = cy - by;
        len = or(hyp(ux, uy), 1.0);
    }
    ux /= len;
    uy /= len;
    let sp = hyp(vx, vy);
    if sp < 1.0 || (!two && (vx * uy - vy * ux).abs() < 0.5) {
        return true;
    }
    let (acc2, damp2) = (mv.acc * 2.0, mv.damp * mv.damp);
    let (mut x, mut y) = (px, py);
    for _ in 0..45 {
        let (mut dx, mut dy) = (tx - x, ty - y);
        let mut d = hyp(dx, dy);
        if d < 0.35 || dx * ux + dy * uy < 0.0 {
            if leg != 0 || !two {
                return true;
            }
            leg = 1;
            tx = cx;
            ty = cy;
            ux = cx - bx;
            uy = cy - by;
            let l2 = or(hyp(ux, uy), 1.0);
            ux /= l2;
            uy /= l2;
            dx = tx - x;
            dy = ty - y;
            d = or(hyp(dx, dy), 1.0);
        }
        let top = mv.max / maxn(&[(dx / d).abs(), (dy / d).abs(), 0.05]);
        let k = keys_toward(vx, vy, (dx / d) * top, (dy / d) * top, 0.2, sat_top(mv));
        let (kx, ky) = (kx_of(k), ky_of(k));
        if kx != 0.0 && vx * kx < mv.max {
            vx += kx * acc2;
        }
        if ky != 0.0 && vy * ky < mv.max {
            vy += ky * acc2;
        }
        vx *= damp2;
        vy *= damp2;
        x += vx * DT * 2.0;
        y += vy * DT * 2.0;
        if c.at(x, y) < R + 0.05 {
            return false;
        }
    }
    true
}

/// botDrive.ts:518 simTurnSpeed
#[allow(clippy::too_many_arguments)]
fn sim_turn_speed(c: &Clearance, mv: &Mover, x: f64, y: f64, ax: f64, ay: f64, nx: f64, ny: f64, mx: f64, my: f64, top: f64) -> f64 {
    if drift_fits(c, mv, x, y, ax * top, ay * top, nx, ny, mx, my) {
        return f64::INFINITY;
    }
    let (mut lo, mut hi) = (0.8, top);
    for _ in 0..4 {
        let mid = (lo + hi) / 2.0;
        if drift_fits(c, mv, x, y, ax * mid, ay * mid, nx, ny, mx, my) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    lo
}

/// botDrive.ts:529 centreCorners
fn centre_corners(c: &Clearance, px: f64, py: f64, lx: &mut [f64], ly: &mut [f64]) {
    let n = lx.len();
    for j in 0..n.saturating_sub(1) {
        let (x, y) = (lx[j], ly[j]);
        let r0 = c.at(x, y);
        if r0 >= R + 0.6 {
            continue;
        }
        let (ax, ay) = if j > 0 { (lx[j - 1], ly[j - 1]) } else { (px, py) };
        let (mut best, mut bx, mut by) = (r0 + 0.02, x, y);
        let mut oy = -0.45;
        while oy <= 0.451 {
            let mut ox = -0.45;
            while ox <= 0.451 {
                let r = c.at(x + ox, y + oy);
                if r > best && fits(c, ax, ay, x + ox, y + oy, R + 0.02) && fits(c, x + ox, y + oy, lx[j + 1], ly[j + 1], R + 0.02) {
                    best = r;
                    bx = x + ox;
                    by = y + oy;
                }
                ox += 0.15;
            }
            oy += 0.15;
        }
        lx[j] = bx;
        ly[j] = by;
    }
}

/// a spike (or black hole) for hazardsNear: (cx, cy, hole)
pub type SpikeAt = (f64, f64, bool);

/// botDrive.ts:562 hazardsNear (floor 0; lv: the map): spikes, black holes and closed gates near (px, py), and pads that
/// are up (and bombs with `pads`, except one on the next stretch of the route), as x, y, reach, kind into `out`
#[allow(clippy::too_many_arguments)]
/// hazards_near's cells: every (y, x, feature) of a layer's by_cell lists whose feature is a boost, bomb or gate, in the
/// order a row-by-row scan of the cells meets them (`features`: the room map's, which by_cell indexes)
pub fn hz_cells_of(lv: &ParsedMap, features: &[Feature]) -> Vec<(i32, i32, u32)> {
    let mut out = vec![];
    for y in 0..lv.h.max(0) {
        for x in 0..lv.w.max(0) {
            for &i in by_cell_at(lv, y as i64 * lv.w as i64 + x as i64) {
                if matches!(features[i].kind, FeatType::Boost | FeatType::Bomb | FeatType::Gate) {
                    out.push((y, x, i as u32));
                }
            }
        }
    }
    out
}

pub fn hazards_near(room: &Room, me: usize, lv: &ParsedMap, fl: i64, px: f64, py: f64, spikes: &[SpikeAt], pads: bool, gp: Option<(&Grid, &[i32])>, out: &mut Vec<f64>) {
    out.clear();
    for s in spikes {
        if (s.0 - px).abs() > 7.0 || (s.1 - py).abs() > 7.0 {
            continue;
        }
        out.extend_from_slice(&[s.0, s.1, R + PHYS.spike_outer + if s.2 { 0.5 } else { 0.04 }, HZ_POP]);
    }
    let team = room.players[me].team;
    let (x0, y0) = (px.floor() as i64, py.floor() as i64);
    // (the 13 x 13 cells round the ball, row by row: only boosts, bombs and gates add anything, so the layer's list of
    // those (ParsedMap.hz_cells, in that same scan order) is read instead of every cell's list)
    let cells = lv.hz_cells.get_or_init(|| hz_cells_of(lv, &room.map.features));
    for &(cy, cx, i) in cells.iter() {
        let (y, x) = (cy as i64, cx as i64);
        if y < y0 - 6 || y > y0 + 6 || x < x0 - 6 || x > x0 + 6 {
            continue;
        }
        let i = i as usize;
        let f = &room.map.features[i];
        let up = room.feat[i].s != 0;
        if (f.kind == FeatType::Boost || (pads && f.kind == FeatType::Bomb)) && up {
            if f.kind == FeatType::Boost && f.team != 0 && f.team != team {
                continue;
            }
            if f.kind == FeatType::Bomb {
                if let Some((g, path)) = gp {
                    let mut on = false;
                    let mut j = 0;
                    while j < path.len() && j < 12 && !on {
                        let k = path[j] as i64;
                        on = cell_x(g, k) == f.x as i64 && cell_y(g, k) == f.y as i64 && cell_layer(g, k) == fl;
                        j += 1;
                    }
                    if on {
                        continue;
                    }
                }
            }
            if f.kind == FeatType::Boost {
                out.extend_from_slice(&[f.cx, f.cy, room.phys.boost_radius + R, HZ_BOOST]);
            } else {
                out.extend_from_slice(&[f.cx, f.cy, PHYS.bomb_trigger + 0.05, HZ_BOMB]);
            }
            continue;
        }
        if f.kind != FeatType::Gate {
            continue;
        }
        let s = room.feat[i].s;
        if s == 1 || (s == 2 && team != 1) || (s == 3 && team != 2) {
            out.extend_from_slice(&[f.cx, f.cy, R + 0.5, HZ_POP]);
        }
    }
}
