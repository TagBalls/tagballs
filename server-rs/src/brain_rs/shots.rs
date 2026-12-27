//! server/botShots.ts in Rust (brain_rs): where each boost pad throws a ball that comes onto it along each of SHOT_N
//! ways, worked out once per map (and per boost speed) by rolling the throw forward as the TypeScript does, through
//! chained pads, off walls by their material, out on spikes. The same numbers bit for bit (harness B, map_check.rs).
#![allow(clippy::too_many_arguments)]

use std::rc::Rc;

use super::map::{BotData, Clearance};
use super::consts::{Phys, PHYS};
use super::jsnum;
use super::view::{FeatType, Feature, ParsedMap};

pub const SHOT_N: usize = 128;
const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;
const MAX_T: usize = 110;
/// the most pads a build works out shots for (big-maps, room-14b): each pad is 128 aims of up to 110 steps, kept (some
/// 6 ms and 100 KB a pad); a race tower's 13,518 boosts were a minute and 1.5 GB in one think. A map within the old
/// limits (maplimits.rs V1: boosts, bombs and powerups 160 and one more every 1,500 tiles, 586 at its largest) never has
/// more, so its shots are as before; past it the pads nearest a flag, the rest none (bots do not aim off them)
const PAD_SHOTS_MAX: usize = 600;
/// (a big map, map.rs BotData.lite) the most pads a build works out shots for, the nearest a flag
const LITE_PAD_SHOTS: usize = 64;
/// contraptions.ts METAL_REST, METAL_FRICTION
const METAL_REST: f64 = 0.03;
const METAL_FRICTION: f64 = 0.3;
/// superBoostLive.ts SUPER_BOOST (on), classicTuneLive.ts CLASSIC_TUNE (on)
const SUPER_ON: bool = true;
const SUPER_MUL: f64 = 1.4;
const SUPER_BACK: f64 = 1.0;
const CLASSIC_TUNE_ON: bool = true;

/// botShots.ts PadShots: one pad's shots by direction a
#[derive(Clone, Debug)]
pub struct PadShots {
    /// the pad (feature index)
    pub pad: usize,
    /// the open run-up behind the pad along -u (Float32Array)
    pub back: Vec<f32>,
    /// ticks of flight (0: no shot that way; Int16Array)
    pub n: Vec<i16>,
    /// the ball's middle each tick (Float32Arrays of n)
    pub x: Vec<Vec<f32>>,
    pub y: Vec<Vec<f32>>,
    /// per flag (ParsedMap.flags index): the first tick the flight takes it (-1: never)
    pub flag_t: Vec<Vec<i16>>,
    /// pads it chains through, gates it rolls over: (feature index, tick) pairs flattened
    pub via: Vec<Vec<i64>>,
    /// the box round each flight (x0, y0, x1, y1; Float32Array)
    pub bx: Vec<f32>,
}

/// botShots.ts:44 shotDir
pub fn shot_dir(a: usize) -> (f64, f64) {
    let th = (a as f64 / SHOT_N as f64) * std::f64::consts::PI * 2.0;
    (crate::jsmath::cos(th), crate::jsmath::sin(th))
}
/// botShots.ts:51 exitSpeed
pub fn exit_speed(p: &Phys) -> f64 {
    if p.boost_to > 0.0 {
        p.boost_to
    } else {
        p.max_speed + p.boost_impulse
    }
}
/// physics.ts boosted: the velocity a pad gives a ball coming at (vx, vy) along (ux, uy)
pub fn boosted(vx: f64, vy: f64, ux: f64, uy: f64, team_tile: bool, p: &Phys) -> (f64, f64) {
    if p.boost_to > 0.0 {
        let m = jsnum::hypot(ux, uy);
        if m < 1e-6 {
            return (vx, vy);
        }
        let mut to = p.boost_to;
        if p.super_boost != 0.0 {
            let along = (vx * ux + vy * uy) / m;
            let extra = jsnum::min(along, p.speed_tile_max) - p.max_speed;
            if extra > 0.5 && (team_tile || along <= p.speed_tile_max + 0.5) {
                to += extra;
            }
            if SUPER_ON && team_tile {
                to += p.boost_to * (SUPER_MUL - 1.0);
            }
        }
        if CLASSIC_TUNE_ON {
            to *= m / jsnum::max(ux.abs(), uy.abs());
        }
        return ((ux / m) * to, (uy / m) * to);
    }
    let along = vx * ux + vy * uy;
    let tile_top = if p.super_boost != 0.0 { p.speed_tile_max } else { p.max_speed };
    let carried = if along > tile_top + 0.5 { p.max_speed } else { jsnum::max(p.max_speed, jsnum::min(along, tile_top + 0.5)) };
    let bonus = if SUPER_ON && team_tile && p.super_boost != 0.0 { (p.max_speed + p.boost_impulse) * (SUPER_MUL - 1.0) } else { 0.0 };
    let cap = jsnum::max(if team_tile && p.super_boost != 0.0 { p.speed_tile_max } else { 0.0 }, carried) + p.boost_impulse + bonus;
    let add = jsnum::max(0.0, jsnum::min(p.boost_impulse + bonus, cap - along));
    (vx + ux * add, vy + uy * add)
}
/// botShots.ts:55 boostVel
pub fn boost_vel(p: &Phys, ux: f64, uy: f64, vin: f64, team_tile: bool) -> (f64, f64) {
    boosted(ux * vin, uy * vin, ux, uy, team_tile, p)
}
/// physics.ts onTeamTile (one floor): does a ball at (x, y) touch a speed tile of the team (or a neutral one)? By the
/// map's flat cell index, as the TypeScript reads it (a column off either side reads the row's neighbour)
pub fn on_team_tile(m: &ParsedMap, x: f64, y: f64, team: u8) -> bool {
    let r = PHYS.ball_radius;
    for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
        for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
            let idx = cy * m.w as i64 + cx;
            if idx < 0 || idx as usize >= m.by_cell.len() {
                continue;
            }
            if !m.by_cell[idx as usize].iter().any(|&i| {
                let f = &m.features[i];
                f.kind == FeatType::Speed && (f.team == team || f.team == 0)
            }) {
                continue;
            }
            let (cxf, cyf) = (cx as f64, cy as f64);
            let nx = jsnum::max(cxf, jsnum::min(x, cxf + 1.0));
            let ny = jsnum::max(cyf, jsnum::min(y, cyf + 1.0));
            if (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r {
                return true;
            }
        }
    }
    false
}
/// physics.ts boostOnTeamTile
pub fn boost_on_team_tile(m: &ParsedMap, x: f64, y: f64, ux: f64, uy: f64, team: u8) -> bool {
    if on_team_tile(m, x, y, team) {
        return true;
    }
    SUPER_ON && on_team_tile(m, x - ux * SUPER_BACK, y - uy * SUPER_BACK, team)
}

impl BotData {
    /// botShots.ts:62 superTeam: the team when its tiles give super boosts onto a pad with shots here, else 0
    fn super_team(&mut self, m: &ParsedMap, p: &Phys, team: u8) -> u8 {
        if team == 0 || !SUPER_ON || p.super_boost == 0.0 {
            return 0;
        }
        let key = (team, p.boost_radius.to_bits());
        let yes = match self.super_cache.get(&key) {
            Some(&v) => v,
            None => {
                let touch = p.boost_radius + R;
                // (no speed tile of the team or neutral on the map: no boost is on one, the same answer at once)
                let tiles = m.features.iter().any(|f| f.kind == FeatType::Speed && (f.team == team || f.team == 0));
                let v = tiles && m.features.iter().any(|f| {
                    f.kind == FeatType::Boost
                        && f.layer.unwrap_or(0) == 0
                        && f.dir.is_none()
                        && (f.team == 0 || f.team == team)
                        && (0..SHOT_N).any(|a| {
                            let (ux, uy) = shot_dir(a);
                            boost_on_team_tile(m, f.cx - ux * touch, f.cy - uy * touch, ux, uy, team)
                        })
                });
                self.super_cache.insert(key, v);
                v
            }
        };
        if yes {
            team
        } else {
            0
        }
    }
    /// botShots.ts:78 padShotsFor: team the shooter's, all: every pad on the ground (not only those by a flag). Cached
    /// by the boost speed, Classic's diagonal tune, the super team and all, as the TypeScript (so physics that differ
    /// only past the boost speed share the first one's shots).
    pub fn pad_shots_for(&mut self, m: &ParsedMap, p: &Phys, team: u8, all: bool) -> Option<Rc<Vec<PadShots>>> {
        let st = self.super_team(m, p, team);
        let es = exit_speed(p);
        let es = if es == 0.0 { 0.0 } else { es };
        let key = (es.to_bits(), CLASSIC_TUNE_ON && p.boost_to > 0.0, st, all);
        if let Some(hit) = self.shots.get(&key) {
            return hit.clone();
        }
        // (none on gravity or multi-layer maps)
        let c = if m.gravity != 0.0 || m.is_layered() { None } else { self.clearance(m) };
        let out = c.map(|c| Rc::new(build(self, m, &c, p, st, all)));
        self.shots.insert(key, out.clone());
        out
    }
}

/// botShots.ts:128 buildG (all at once)
fn build(data: &mut BotData, m: &ParsedMap, c: &Clearance, p: &Phys, team: u8, all: bool) -> Vec<PadShots> {
    let g = data.grid(m);
    let damp = 1.0 / (1.0 + p.damping * DT);
    let stop = p.max_speed * 1.15;
    let touch_pad = p.boost_radius + R;
    let spike_r = R + PHYS.spike_outer + 0.12;
    let (w, h) = (m.w as i64, m.h as i64);
    let solid = |x: f64, y: f64| -> bool {
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        if fx < 0 || fy < 0 {
            return true;
        }
        match m.grid.get(fy as usize).and_then(|r| r.get(fx as usize)) {
            None => true,
            Some(&ch) => super::map::is_solid_char(ch) || super::map::is_diag_char(ch),
        }
    };
    // (one index over the map, not a hash map: the same spikes a key, map.rs SpikeCells)
    let spike_at = super::map::SpikeCells::new(m, &g.spikes);
    let mut near = vec![0u8; (w * h) as usize];
    let mut mark = |fx: f64, fy: f64, r: f64, bit: u8| {
        let y0 = jsnum::max(0.0, (fy - r).floor()) as i64;
        let y1 = jsnum::min(h as f64 - 1.0, (fy + r).floor()) as i64;
        let x0 = jsnum::max(0.0, (fx - r).floor()) as i64;
        let x1 = jsnum::min(w as f64 - 1.0, (fx + r).floor()) as i64;
        for yy in y0..=y1 {
            for xx in x0..=x1 {
                near[(yy * w + xx) as usize] |= bit;
            }
        }
    };
    for &si in &g.spikes {
        let s = &m.features[si];
        mark(s.cx, s.cy, spike_r + 0.3 + (if s.hole { 0.9 } else { 0.0 }), 1);
    }
    for hf in &m.features {
        if hf.layer.unwrap_or(0) == 0 && matches!(hf.kind, FeatType::Boost | FeatType::Gate | FeatType::Bomb | FeatType::Portal) {
            mark(hf.cx, hf.cy, 1.5, 2);
        }
    }
    let at = |x: f64, y: f64| -> u8 {
        if x < 0.0 || y < 0.0 || x >= w as f64 || y >= h as f64 {
            0
        } else {
            near[(y.floor() as i64 * w + x.floor() as i64) as usize]
        }
    };
    let spiked = |x: f64, y: f64, extra: f64| -> bool {
        if at(x, y) & 1 == 0 {
            return false;
        }
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        for yy in cy - 2..=cy + 2 {
            for xx in cx - 2..=cx + 2 {
                {
                    let l = spike_at.at(yy * w + xx);
                    for &si in l {
                        let s = &m.features[si];
                        let r = spike_r + extra + (if s.hole { 0.9 } else { 0.0 });
                        let (a, b) = (s.cx - x, s.cy - y);
                        if a * a + b * b < r * r {
                            return true;
                        }
                    }
                }
            }
        }
        false
    };
    let flags: Vec<&Feature> = m.flags.iter().map(|&i| &m.features[i]).collect();
    let mut out: Vec<PadShots> = Vec::new();
    let mut xs = [0f32; MAX_T];
    let mut ys = [0f32; MAX_T];
    let mut used: Vec<usize> = Vec::new();
    let pad_in = |f: &Feature| f.kind == FeatType::Boost && f.layer.unwrap_or(0) == 0 && f.dir.is_none() && (all || flags.iter().any(|fl| jsnum::hypot(fl.cx - f.cx, fl.cy - f.cy) < 14.0));
    // (over PAD_SHOTS_MAX: the nearest a flag, then the first in the map's order; the build's order stays the map's)
    let keep: Option<std::collections::HashSet<usize>> = {
        let mut c: Vec<(f64, usize)> = m.features.iter().filter(|f| pad_in(f)).map(|f| (flags.iter().map(|fl| jsnum::hypot(fl.cx - f.cx, fl.cy - f.cy)).fold(f64::INFINITY, f64::min), f.i)).collect();
        let most = if data.lite { LITE_PAD_SHOTS } else { PAD_SHOTS_MAX };
        (c.len() > most).then(|| {
            c.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
            c.into_iter().take(most).map(|x| x.1).collect()
        })
    };
    for f in &m.features {
        // (an aimed free boost has no shots: f.dir, B1b)
        if !pad_in(f) || keep.as_ref().map_or(false, |k| !k.contains(&f.i)) {
            continue;
        }
        let mut sh = PadShots { pad: f.i, back: vec![0.0; SHOT_N], n: vec![0; SHOT_N], x: Vec::with_capacity(SHOT_N), y: Vec::with_capacity(SHOT_N), flag_t: vec![vec![-1i16; SHOT_N]; flags.len()], via: Vec::with_capacity(SHOT_N), bx: vec![0.0; SHOT_N * 4] };
        for a in 0..SHOT_N {
            let (ux, uy) = shot_dir(a);
            let mut back = 0.0f64;
            let mut s = touch_pad;
            while s <= 4.01 {
                let x = f.cx - ux * s;
                let y = f.cy - uy * s;
                if c.at(x, y) < R + 0.04 || spiked(x, y, 0.15) || solid(x, y) {
                    break;
                }
                back = s;
                s += 0.25;
            }
            sh.back[a] = back as f32;
            let mut via: Vec<i64> = Vec::new();
            let mut px = f.cx - ux * touch_pad;
            let mut py = f.cy - uy * touch_pad;
            let (mut vx, mut vy) = boost_vel(p, ux, uy, p.max_speed, team > 0 && boost_on_team_tile(m, px, py, ux, uy, team));
            let mut n = 0usize;
            let mut ok = back >= 1.0;
            used.clear();
            used.push(f.i);
            let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
            let mut t = 1usize;
            while ok && t <= MAX_T {
                vx *= damp;
                vy *= damp;
                let sub = jsnum::max(1.0, ((vx * vx + vy * vy).sqrt() * DT / 0.1).ceil());
                let mut held = false;
                let mut k = 0.0;
                while k < sub && !held {
                    px += (vx * DT) / sub;
                    py += (vy * DT) / sub;
                    k += 1.0;
                    let room = c.at(px, py) - R;
                    if room >= 0.0 {
                        continue;
                    }
                    let mut gx = c.at(px + 0.05, py) - c.at(px - 0.05, py);
                    let mut gy = c.at(px, py + 0.05) - c.at(px, py - 0.05);
                    let gl = (gx * gx + gy * gy).sqrt();
                    if gl < 1e-6 {
                        continue;
                    }
                    gx /= gl;
                    gy /= gl;
                    px -= gx * room;
                    py -= gy * room;
                    let vn = -(vx * gx + vy * gy);
                    if vn <= 0.0 {
                        continue;
                    }
                    let mt = c.mat(px - gx * (R + 0.1), py - gy * (R + 0.1));
                    if mt == 3 || mt == 4 {
                        held = true;
                        continue;
                    }
                    let e = if mt == 1 {
                        p.rubber_restitution
                    } else if mt == 2 {
                        p.cushion_restitution
                    } else if mt == 6 {
                        METAL_REST
                    } else {
                        p.wall_restitution
                    };
                    vx += (1.0 + e) * vn * gx;
                    vy += (1.0 + e) * vn * gy;
                    let mu = if mt == 1 {
                        0.1
                    } else if mt == 2 {
                        p.cushion_friction
                    } else if mt == 6 {
                        METAL_FRICTION
                    } else {
                        p.wall_friction
                    };
                    let vt = vx * gx + vy * gy;
                    let tx = vx - vt * gx;
                    let ty = vy - vt * gy;
                    let tl = (tx * tx + ty * ty).sqrt();
                    if tl > 1e-6 {
                        let kk = jsnum::min(mu * (1.0 + e) * vn, tl / 3.0) / tl;
                        vx -= tx * kk;
                        vy -= ty * kk;
                    }
                }
                if held {
                    xs[t - 1] = px as f32;
                    ys[t - 1] = py as f32;
                    n = t;
                    break;
                }
                if spiked(px, py, 0.0) {
                    ok = false;
                    break;
                }
                let mut end = false;
                let (cx, cy) = (px.floor() as i64, py.floor() as i64);
                if at(px, py) & 2 != 0 {
                    let mut yy = cy - 1;
                    while yy <= cy + 1 && !end {
                        let mut xx = cx - 1;
                        while xx <= cx + 1 && !end {
                            if !(xx < 0 || yy < 0 || xx >= w || yy >= h) {
                                for &i in &m.by_cell[(yy * w + xx) as usize] {
                                    let hf = &m.features[i];
                                    if hf.layer.unwrap_or(0) != 0 {
                                        continue;
                                    }
                                    let (a, b) = (hf.cx - px, hf.cy - py);
                                    let d2 = a * a + b * b;
                                    if hf.kind == FeatType::Boost && !used.contains(&i) && d2 < touch_pad * touch_pad {
                                        used.push(i);
                                        via.push(i as i64);
                                        via.push(t as i64);
                                        let sp0 = jsnum::hypot(vx, vy);
                                        let sp = if sp0 == 0.0 || sp0.is_nan() { 1.0 } else { sp0 };
                                        let tt = team > 0 && boost_on_team_tile(m, px, py, vx / sp, vy / sp, team);
                                        let r = boosted(vx, vy, vx / sp, vy / sp, tt, p);
                                        vx = r.0;
                                        vy = r.1;
                                    } else if hf.kind == FeatType::Gate && !used.contains(&i) && d2 < 1.3 * 1.3 {
                                        used.push(i);
                                        via.push(i as i64);
                                        via.push(t as i64);
                                    } else if (hf.kind == FeatType::Bomb && d2 < (PHYS.bomb_trigger + 0.2) * (PHYS.bomb_trigger + 0.2)) || (hf.kind == FeatType::Portal && d2 < 0.9 * 0.9) {
                                        end = true;
                                    }
                                }
                            }
                            xx += 1;
                        }
                        yy += 1;
                    }
                }
                xs[t - 1] = px as f32;
                ys[t - 1] = py as f32;
                n = t;
                if px < x0 {
                    x0 = px;
                }
                if px > x1 {
                    x1 = px;
                }
                if py < y0 {
                    y0 = py;
                }
                if py > y1 {
                    y1 = py;
                }
                if end || vx * vx + vy * vy < stop * stop {
                    break;
                }
                t += 1;
            }
            if !ok || n < 4 {
                n = 0;
            }
            sh.n[a] = n as i16;
            sh.x.push(xs[..n].to_vec());
            sh.y.push(ys[..n].to_vec());
            sh.via.push(if n > 0 { via } else { Vec::new() });
            sh.bx[a * 4] = x0 as f32;
            sh.bx[a * 4 + 1] = y0 as f32;
            sh.bx[a * 4 + 2] = x1 as f32;
            sh.bx[a * 4 + 3] = y1 as f32;
            if n > 0 {
                let r = R + PHYS.flag_radius - 0.12;
                for (j, fl) in flags.iter().enumerate() {
                    for t in 0..n {
                        let (a2, b2) = (xs[t] as f64 - fl.cx, ys[t] as f64 - fl.cy);
                        if a2 * a2 + b2 * b2 < r * r {
                            sh.flag_t[j][a] = (t + 1) as i16;
                            break;
                        }
                    }
                }
            }
        }
        out.push(sh);
    }
    out
}

/// botShots.ts:274 flightNear: the first tick (from 1) a flight comes within r of (x, y), up to tick up_to; -1 never
pub fn flight_near(s: &PadShots, a: usize, x: f64, y: f64, r: f64, up_to: i64) -> i64 {
    let n = (s.n[a] as i64).min(up_to);
    if n <= 0 {
        return -1;
    }
    let b = a * 4;
    if x < s.bx[b] as f64 - r || x > s.bx[b + 2] as f64 + r || y < s.bx[b + 1] as f64 - r || y > s.bx[b + 3] as f64 + r {
        return -1;
    }
    let (xs, ys, r2) = (&s.x[a], &s.y[a], r * r);
    for t in 0..n as usize {
        let (dx, dy) = (xs[t] as f64 - x, ys[t] as f64 - y);
        if dx * dx + dy * dy < r2 {
            return t as i64 + 1;
        }
    }
    -1
}
