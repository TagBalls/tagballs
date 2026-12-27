//! server/botJuke.ts in Rust (brain_rs): tick-exact jukes, the keys for this tick from playing two-press moves forward
//! 0.6 s with the ball's own physics against each enemy's reach box per tick. bot-rs/src/lib.rs's port of the kernel
//! (simStart, simRun, simEnd, bounce, throwBy, throwOn), here on a struct instead of the wasm module's statics, and the
//! search around it (jukeKeys). The same numbers bit for bit (harness B, map_check.rs).
#![allow(clippy::too_many_arguments)]

use super::map::{clear_at, Clearance, C_JUKE};
use super::shots::boosted;
use super::consts::Phys;
use super::jsnum;

const KEY_UP: u32 = super::consts::KEY_UP as u32;
const KEY_DOWN: u32 = super::consts::KEY_DOWN as u32;
const KEY_LEFT: u32 = super::consts::KEY_LEFT as u32;
const KEY_RIGHT: u32 = super::consts::KEY_RIGHT as u32;

/// botRace.ts Foe (W3's race.rs takes these two over when it lands: then `use super::race::{axis_reach, Foe}`)
#[derive(Clone, Copy, Debug)]
pub struct Foe {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub a: f64,
    pub m: f64,
}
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

const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;
const KX: [f64; 9] = [0.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0, 0.0, 1.0];
const KY: [f64; 9] = [0.0, 0.0, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];
/// botJuke.ts JK: horizon (ticks), first press's holds, ticks a move must be safe for, room past which more doesn't
/// count, the carry, the groups a stepped search plays a think
pub struct Jk {
    pub t: usize,
    pub holds: [i64; 2],
    pub safe: i64,
    pub room: f64,
    pub carry: f64,
    pub groups: usize,
}
pub const JK: Jk = Jk { t: 36, holds: [4, 10], safe: 20, room: 0.35, carry: 0.25, groups: 9 };

/// botJuke.ts Juke
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Juke {
    pub keys: u32,
    pub score: f64,
    pub safe: bool,
    pub margin: f64,
}
/// botJuke.ts JukeMem and JukeStep: bot.rs's (the Bot's fields juke_mem and juke_step)
pub use super::bot::{JukeMem, JukeStep};
fn key_of(i: usize) -> u32 {
    (if KX[i] > 0.0 {
        KEY_RIGHT
    } else if KX[i] < 0.0 {
        KEY_LEFT
    } else {
        0
    }) | (if KY[i] > 0.0 {
        KEY_DOWN
    } else if KY[i] < 0.0 {
        KEY_UP
    } else {
        0
    })
}

/// the juke's kernel state (botJuke.ts module state: boxes, HZ, PT, ST, STI, their copies, SIM, BS)
struct Sim<'a> {
    c: &'a Clearance,
    p: &'a Phys,
    /// each foe's reach box a tick (x0, x1, y0, y1), rounded to f32 as botJuke.ts's Float32Array and kept as f64; tick
    /// by tick, each tick's row foe by foe (botJuke.ts keeps them foe by foe: the same numbers, read in the same order)
    boxes: Vec<f64>,
    hz: Vec<f64>,
    pt: Vec<f64>,
    st: [f64; 5],
    sti: [i32; 5],
    st0: [f64; 5],
    sti0: [i32; 5],
    sim: [f64; 8],
    cost: f64,
    /// a touch's distance (2 R + 0.03)
    touch: f64,
}
impl Sim<'_> {
    fn start(&mut self, px: f64, py: f64, vx: f64, vy: f64) {
        // (st[4]: the least squared gap to a foe's box so far; end() turns it into the margin, sqrt(least) - touch
        // capped at 99, the same number as the least of each tick's sqrt(gap) - touch: sqrt and the subtraction are
        // monotone, so one sqrt a move instead of one a foe a tick)
        self.st = [px, py, vx, vy, f64::INFINITY];
        self.sti = [0; 5];
    }
    fn save(&mut self) {
        self.st0 = self.st;
        self.sti0 = self.sti;
    }
    fn restore(&mut self) {
        self.st = self.st0;
        self.sti = self.sti0;
    }
    /// botJuke.ts:344 bounce: a wall hit (room < 0: how far into it)
    fn bounce(&self, bs: &mut [f64; 4], room: f64) {
        let c = self.c;
        let p = self.p;
        let (mut x, mut y, mut u, mut v) = (bs[0], bs[1], bs[2], bs[3]);
        let mut wx = clear_at(c, x + 0.05, y) - clear_at(c, x - 0.05, y);
        let mut wy = clear_at(c, x, y + 0.05) - clear_at(c, x, y - 0.05);
        let wl = (wx * wx + wy * wy).sqrt();
        if wl <= 1e-6 {
            return;
        }
        wx /= wl;
        wy /= wl;
        x -= wx * room;
        y -= wy * room;
        let vn = -(u * wx + v * wy);
        if vn > 0.0 {
            let mt = c.mat(x - wx * (R + 0.1), y - wy * (R + 0.1));
            if mt == 3 || mt == 4 {
                u = 0.0;
                v = 0.0;
            } else {
                let e = if mt == 1 {
                    p.rubber_restitution
                } else if mt == 2 {
                    p.cushion_restitution
                } else {
                    p.wall_restitution
                };
                u += (1.0 + e) * vn * wx;
                v += (1.0 + e) * vn * wy;
                let mu = if mt == 1 {
                    0.1
                } else if mt == 2 {
                    p.cushion_friction
                } else {
                    p.wall_friction
                };
                let along = u * wx + v * wy;
                let tx = u - along * wx;
                let ty = v - along * wy;
                let tl = (tx * tx + ty * ty).sqrt();
                if tl > 1e-6 {
                    let kk = jsnum::min(mu * (1.0 + e) * vn, tl / 3.0) / tl;
                    u -= tx * kk;
                    v -= ty * kk;
                }
            }
        }
        *bs = [x, y, u, v];
    }
    /// botJuke.ts:366 throwBy
    fn throw_by(&self, u: f64, v: f64) -> (f64, f64) {
        let s = (u * u + v * v).sqrt();
        if s <= 1e-3 {
            return (u, v);
        }
        boosted(u, v, u / s, v / s, false, self.p)
    }
    /// botJuke.ts:279 simRun: ticks k0..k1 pressing key ii (nothing once caught or popped)
    fn run(&mut self, acc: f64, max: f64, damp: f64, k0: i64, k1: i64, ii: usize, _t: i64, nf: usize, touch: f64, nh: usize, inside: i32, from: i64, np: usize) {
        if self.sti[0] != 0 || self.sti[1] != 0 {
            return;
        }
        self.cost += (k1 - k0 + 1) as f64;
        let t2 = touch * touch;
        let kx = KX[ii];
        let ky = KY[ii];
        let mut caught: i32 = 0;
        let mut popped: i32 = 0;
        let mut pads: i32 = self.sti[2];
        let mut stay: i32 = self.sti[3];
        let mut tripped: i32 = self.sti[4];
        let mut md2 = self.st[4];
        let mut k = k0;
        while k <= k1 {
            let (mut x, mut y, mut u, mut v) = (self.st[0], self.st[1], self.st[2], self.st[3]);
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
            let room = clear_at(self.c, x, y) - R;
            if room < 0.0 {
                let mut bs = [x, y, u, v];
                self.bounce(&mut bs, room);
                x = bs[0];
                y = bs[1];
                u = bs[2];
                v = bs[3];
            }
            if tripped == 0 {
                let mut q = 0;
                while q < np {
                    let dx = x - self.pt[q];
                    let dy = y - self.pt[q + 1];
                    if dx * dx + dy * dy < self.pt[q + 2] * self.pt[q + 2] {
                        x = self.pt[q + 3];
                        y = self.pt[q + 4];
                        tripped = 1;
                        break;
                    }
                    q += 5;
                }
            }
            self.st[0] = x;
            self.st[1] = y;
            self.st[2] = u;
            self.st[3] = v;
            if (k & 1) == 1 || k < 4 {
                let mut h = 0usize;
                while h < nh {
                    let dx = x - self.hz[h];
                    let dy = y - self.hz[h + 1];
                    if dx * dx + dy * dy >= self.hz[h + 2] * self.hz[h + 2] {
                        h += 4;
                        continue;
                    }
                    let bit: i32 = 1i32.wrapping_shl(((h >> 2) & 31) as u32);
                    if self.hz[h + 3] == 1.0 {
                        if (pads & bit) == 0 {
                            pads |= bit;
                            let r = self.throw_by(self.st[2], self.st[3]);
                            self.st[2] = r.0;
                            self.st[3] = r.1;
                        }
                        h += 4;
                        continue;
                    }
                    if (inside & bit) != 0 {
                        stay += 1;
                        h += 4;
                        continue;
                    }
                    popped = 1;
                    break;
                }
            }
            if popped == 1 {
                break;
            }
            if k < from {
                k += 1;
                continue;
            }
            // (this tick's boxes, foe by foe: one row a tick)
            let row = (k - 1) as usize * nf * 4;
            for bx in self.boxes[row..row + nf * 4].chunks_exact(4) {
                let (b0, b1, b2, b3) = (bx[0], bx[1], bx[2], bx[3]);
                let ox = if x < b0 {
                    b0 - x
                } else if x > b1 {
                    x - b1
                } else {
                    0.0
                };
                let oy = if y < b2 {
                    b2 - y
                } else if y > b3 {
                    y - b3
                } else {
                    0.0
                };
                let d2 = ox * ox + oy * oy;
                if d2 < t2 {
                    caught = k as i32;
                    break;
                }
                if d2 < md2 {
                    md2 = d2;
                }
            }
            if caught != 0 {
                break;
            }
            k += 1;
        }
        self.st[4] = md2;
        self.sti = [caught, popped, pads, stay, tripped];
    }
    /// botJuke.ts:335 simEnd (and throwOn: a pad's throw run on past the horizon)
    fn end(&mut self, max: f64, damp: f64, nh: usize, inside: i32) {
        let m = self.st[4].sqrt() - self.touch;
        let margin = if m < 99.0 { m } else { 99.0 };
        self.sim = [self.st[0], self.st[1], self.st[2], self.st[3], margin, self.sti[0] as f64, self.sti[1] as f64, self.sti[3] as f64];
        if self.sti[2] != 0 && self.sti[1] == 0 && self.sti[0] == 0 {
            let (mut x, mut y, mut u, mut v) = (self.sim[0], self.sim[1], self.sim[2], self.sim[3]);
            let mut k = 0;
            while k < 50 && u * u + v * v > max * max {
                u *= damp;
                v *= damp;
                x += u * DT;
                y += v * DT;
                if clear_at(self.c, x, y) < R - 0.05 {
                    return;
                }
                let mut h = 0usize;
                while h < nh {
                    if self.hz[h + 3] == 1.0 || (inside & 1i32.wrapping_shl(((h >> 2) & 31) as u32)) != 0 {
                        h += 4;
                        continue;
                    }
                    let dx = x - self.hz[h];
                    let dy = y - self.hz[h + 1];
                    if dx * dx + dy * dy < self.hz[h + 2] * self.hz[h + 2] {
                        self.sim[6] = 1.0;
                        return;
                    }
                    h += 4;
                }
                k += 1;
            }
        }
    }
    fn mv(&mut self, acc: f64, max: f64, damp: f64, px: f64, py: f64, vx: f64, vy: f64, i: usize, i2: usize, hold: i64, t_: i64, nf: usize, touch: f64, nh: usize, inside: i32, from: i64, np: usize) {
        self.start(px, py, vx, vy);
        self.run(acc, max, damp, 1, hold, i, t_, nf, touch, nh, inside, from, np);
        self.run(acc, max, damp, hold + 1, t_, i2, t_, nf, touch, nh, inside, from, np);
        self.end(max, damp, nh, inside);
    }
}

/// botJuke.ts:63 jukeKeys: (acc, max, damp) the Mover's; (gx, gy) the way we want to go; hz: x, y, r, kind circles (0
/// pop, 1 pad, 2 bomb); from: ticks before which a touch doesn't count; portals: x, y, reach, exit x, exit y; prog: how far
/// from home a spot is; mem, step: the bot's juke memory and stepped search; risk: what being at a spot costs. Adds its
/// ticks to cost[C_JUKE].
pub fn juke_keys(c: &Clearance, acc: f64, max: f64, damp: f64, p: &Phys, px: f64, py: f64, vx: f64, vy: f64, gx: f64, gy: f64, foes: &[Foe], hz: &[f64], from: i64, portals: &[f64], prog: Option<&dyn Fn(f64, f64) -> f64>, mut mem: Option<&mut JukeMem>, tick: i64, mut step: Option<&mut JukeStep>, risk: Option<&dyn Fn(f64, f64) -> f64>, cost: &mut [f64; 8]) -> Option<Juke> {
    if foes.is_empty() {
        return None;
    }
    let t_ = JK.t as i64;
    let nf = foes.len();
    let touch = 2.0 * R + 0.03;
    let mut boxes = vec![0f64; nf * JK.t * 4];
    for (f, o) in foes.iter().enumerate() {
        for k in 1..=JK.t {
            let t = k as f64 * DT;
            let j = ((k - 1) * nf + f) * 4;
            boxes[j] = (o.x - axis_reach(-o.vx, t, o.a, o.m)) as f32 as f64;
            boxes[j + 1] = (o.x + axis_reach(o.vx, t, o.a, o.m)) as f32 as f64;
            boxes[j + 2] = (o.y - axis_reach(-o.vy, t, o.a, o.m)) as f32 as f64;
            boxes[j + 3] = (o.y + axis_reach(o.vy, t, o.a, o.m)) as f32 as f64;
        }
    }
    let mut inside: i32 = 0;
    let mut h = 0;
    while h < hz.len() && h < 124 {
        let (a, b) = (px - hz[h], py - hz[h + 1]);
        if hz[h + 3] != 1.0 && a * a + b * b < hz[h + 2] * hz[h + 2] {
            inside |= 1i32 << (h >> 2);
        }
        h += 4;
    }
    let np = portals.len();
    let mut hzv: Vec<f64> = hz.to_vec();
    let mut nh = hz.len();
    if np == 0 && nh <= 128 {
        let reach = (jsnum::max((vx * vx + vy * vy).sqrt(), max * std::f64::consts::SQRT_2) + 0.05) * t_ as f64 * DT + 0.05;
        let mut pad = false;
        let mut h = 0;
        while h < nh && !pad {
            if hz[h + 3] != 1.0 {
                h += 4;
                continue;
            }
            let (a, b) = (px - hz[h], py - hz[h + 1]);
            let d = (a * a + b * b).sqrt() - hz[h + 2];
            if d <= reach {
                pad = true;
            }
            h += 4;
        }
        if !pad {
            let mut m = 0;
            let mut ins: i32 = 0;
            let mut h = 0;
            while h < nh {
                let (a, b) = (px - hz[h], py - hz[h + 1]);
                let d = (a * a + b * b).sqrt() - hz[h + 2];
                if d > reach {
                    h += 4;
                    continue;
                }
                hzv[m] = hz[h];
                hzv[m + 1] = hz[h + 1];
                hzv[m + 2] = hz[h + 2];
                hzv[m + 3] = hz[h + 3];
                if inside & 1i32.wrapping_shl((h >> 2) as u32 & 31) != 0 {
                    ins |= 1i32.wrapping_shl((m >> 2) as u32 & 31);
                }
                m += 4;
                h += 4;
            }
            nh = m;
            inside = ins;
        }
    }
    let mut s = Sim { c, p, boxes, hz: hzv, pt: portals.to_vec(), st: [0.0; 5], sti: [0; 5], st0: [0.0; 5], sti0: [0; 5], sim: [0.0; 8], cost: 0.0, touch };
    if let Some(mm) = mem.as_deref_mut() {
        if mm.at >= 0 && !mm.kept && tick - mm.at <= 6 {
            let hh = mm.hold as i64 - (tick - mm.at);
            let i = if hh > 0 { mm.i } else { mm.i2 } as usize;
            s.mv(acc, max, damp, px, py, vx, vy, i, mm.i2 as usize, hh.max(0), t_, nf, touch, nh, inside, from, np);
            let caught = s.sim[5];
            if s.sim[6] == 0.0 && s.sim[7] == 0.0 && (caught == 0.0 || caught > JK.safe as f64) {
                mm.kept = true;
                cost[C_JUKE] += s.cost;
                return Some(Juke { keys: key_of(i), score: 0.0, safe: true, margin: s.sim[4] });
            }
        }
    }
    let mut best = f64::NEG_INFINITY;
    let mut bk: i64 = -1;
    let (mut b_safe, mut b_margin, mut bi, mut bi2, mut bh, mut bg) = (false, 0.0f64, 0i64, 0i64, 0i64, 0i64);
    let p0 = prog.map(|f| f(px, py)).unwrap_or(0.0);
    let r0 = risk.map(|f| f(px, py)).unwrap_or(0.0);
    let holds = JK.holds;
    let g_all = holds.len() * 9;
    let n = if step.is_some() { g_all.min(JK.groups) } else { g_all };
    let g0 = step.as_deref().map(|st| (st.cur as i64).rem_euclid(g_all as i64) as usize).unwrap_or(0);
    let last: i64 = match step.as_deref() {
        Some(st) if st.at >= 0 && tick - st.at <= 6 && (st.g as i64) < g_all as i64 => st.g as i64,
        _ => -1,
    };
    let mut q: i64 = if last >= 0 { -1 } else { 0 };
    while q < n as i64 {
        let gi = if q < 0 { last as usize } else { (g0 + q as usize) % g_all };
        if q >= 0 && gi as i64 == last {
            q += 1;
            continue;
        }
        let hi = gi / 9;
        let i = gi - hi * 9;
        let hold = holds[hi];
        s.start(px, py, vx, vy);
        s.run(acc, max, damp, 1, hold, i, t_, nf, touch, nh, inside, from, np);
        s.save();
        for i2 in 0..9usize {
            if i2 == i && hi != 0 {
                continue;
            }
            s.restore();
            s.run(acc, max, damp, hold + 1, t_, i2, t_, nf, touch, nh, inside, from, np);
            s.end(max, damp, nh, inside);
            let (x, y, u, v, min_m, caught, popped, stay) = (s.sim[0], s.sim[1], s.sim[2], s.sim[3], s.sim[4], s.sim[5], s.sim[6], s.sim[7]);
            let sc: f64;
            let mut safe = false;
            if popped != 0.0 {
                sc = -1e4;
            } else if stay != 0.0 {
                sc = -500.0 - stay * 10.0;
            } else if caught != 0.0 && caught <= JK.safe as f64 {
                sc = -1000.0 + caught;
            } else {
                safe = true;
                let pe = match prog {
                    Some(f) if p0 < 1e6 => f(x, y),
                    _ => f64::INFINITY,
                };
                let along = if pe < 1e6 { p0 - pe } else { (x - px) * gx + (y - py) * gy };
                let mut v2 = along + JK.carry * (u * gx + v * gy) + 0.6 * jsnum::min(min_m, JK.room);
                if let Some(rf) = risk {
                    let dr = rf(x, y) - r0;
                    if dr > 0.0 {
                        v2 -= dr;
                    }
                }
                if caught != 0.0 {
                    v2 -= ((t_ as f64 - caught) / (t_ - JK.safe) as f64) * 6.0;
                }
                sc = v2;
            }
            if sc > best {
                best = sc;
                bk = key_of(i) as i64;
                b_safe = safe;
                b_margin = min_m;
                bi = i as i64;
                bi2 = i2 as i64;
                bh = hold;
                bg = gi as i64;
            }
        }
        q += 1;
    }
    cost[C_JUKE] += s.cost;
    if let Some(mm) = mem.as_deref_mut() {
        mm.i = bi as i32;
        mm.i2 = bi2 as i32;
        mm.hold = bh as i32;
        mm.at = tick;
        mm.kept = false;
    }
    if let Some(st) = step.as_deref_mut() {
        st.cur = ((g0 + n) % g_all) as i32;
        st.g = if bk < 0 { -1 } else { bg as i32 };
        st.at = tick;
    }
    if bk < 0 {
        return None;
    }
    Some(Juke { keys: bk as u32, score: best, safe: b_safe, margin: b_margin })
}
