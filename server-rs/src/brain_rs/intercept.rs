//! botIntercept.ts: intercepting a fast carrier (switch intercept; Elite and Expert): the carrier's way over the next
//! second as the physics moves it, our own per-axis reach, the first tick we can meet it; and the neutral flag guard's
//! spot (guardSpot).
use super::drive::{fits, mover_of, Mover};
use super::seen::place_vel;
use super::bot::Ctx;
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS};
use super::jsnum::{hypot, max, min, sign};
use super::view::{FeatType, ParsedMap};
use super::w3shared::boosted;
use super::map::Clearance;
use super::world::Room;

const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;
const HIST: i64 = 16;

/// botIntercept.ts:30 seen: the last HIST ticks of every ball (Float32Arrays of tick, x, y, vx, vy), per room
#[derive(Debug)]
pub struct IcSeen {
    tick: i64,
    at: Vec<(u8, Vec<f32>)>,
}
impl Default for IcSeen {
    fn default() -> IcSeen {
        IcSeen { tick: -1, at: Vec::new() }
    }
}
/// per map: padsOf, spikesOf, spikesBy's blocks, guardSpot's zone cells (by team) and their sets
#[derive(Default)]
pub struct IcData {
    pads: Option<Vec<usize>>,
    spikes: Option<Vec<usize>>,
    blocks: Option<Vec<(i64, Vec<usize>)>>,
    zones: Vec<(u8, Vec<usize>)>,
}

/// botIntercept.ts:38 recordSeen: where every ball is, once per room tick
pub fn record_seen(cx: &mut Ctx) {
    let room = cx.room;
    let t = room.tick;
    if cx.books.w3.ic.tick == t {
        return;
    }
    cx.books.w3.ic.tick = t;
    let j = ((t % HIST) * 5) as usize;
    for (pi, p) in room.players.iter().enumerate() {
        let Some(b) = p.body.as_ref() else { continue };
        if !p.alive {
            continue;
        }
        let (qx, qy) = (b.x, b.y);
        let v = place_vel(cx, pi);
        let s = &mut cx.books.w3.ic;
        let k = match s.at.iter().position(|a| a.0 == p.id) {
            Some(k) => k,
            None => {
                s.at.push((p.id, vec![-1.0; (HIST * 5) as usize]));
                s.at.len() - 1
            }
        };
        let a = &mut s.at[k].1;
        a[j] = t as f32;
        a[j + 1] = qx as f32;
        a[j + 2] = qy as f32;
        a[j + 3] = v.0 as f32;
        a[j + 4] = v.1 as f32;
    }
}

#[derive(Clone, Copy, Debug)]
struct Look {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
}
/// botIntercept.ts:59 seenNow
fn seen_now(cx: &mut Ctx, p: usize, lag: i64) -> Look {
    let room = cx.room;
    let b = room.players[p].body.as_ref().expect("a body");
    let v = place_vel(cx, p);
    let look = Look { x: b.x, y: b.y, vx: v.0, vy: v.1 };
    let id = room.players[p].id;
    let Some(a) = cx.books.w3.ic.at.iter().find(|a| a.0 == id).map(|a| &a.1) else { return look };
    if lag <= 0 {
        return look;
    }
    let t0 = room.tick - lag;
    let j = ((((t0 % HIST) + HIST) % HIST) * 5) as usize;
    if a[j] as f64 != t0 as f64 {
        return look;
    }
    let damp = 1.0 / (1.0 + room.phys.damping * DT);
    let (mut x, mut y, mut vx, mut vy) = (a[j + 1] as f64, a[j + 2] as f64, a[j + 3] as f64, a[j + 4] as f64);
    for _ in 0..lag {
        vx *= damp;
        vy *= damp;
        x += vx * DT;
        y += vy * DT;
    }
    if hypot(v.0 - vx, v.1 - vy) < IC_TUNE.jolt {
        return look;
    }
    Look { x, y, vx, vy }
}

/// botIntercept.ts:76 padsOf: boost pads and bombs on the ground
fn pads_of(cx: &mut Ctx) -> Vec<usize> {
    let m = &cx.room.map;
    cx.books.w3.icd.pads.get_or_insert_with(|| m.features.iter().filter(|f| (f.kind == FeatType::Boost || f.kind == FeatType::Bomb) && f.layer.unwrap_or(0) == 0).map(|f| f.i).collect()).clone()
}
/// botIntercept.ts:94 spikesBy: the ground's spikes within r (a box) of (x, y), by 8-tile block
fn spikes_by(cx: &mut Ctx, x: f64, y: f64, r: f64) -> Vec<usize> {
    let m: &ParsedMap = &cx.room.map;
    let ic = &mut cx.books.w3.icd;
    if ic.spikes.is_none() {
        ic.spikes = Some(m.features.iter().filter(|f| f.kind == FeatType::Spike && f.layer.unwrap_or(0) == 0).map(|f| f.i).collect());
    }
    if ic.blocks.is_none() {
        let mut b: Vec<(i64, Vec<usize>)> = Vec::new();
        for &s in ic.spikes.as_ref().unwrap() {
            let f = &m.features[s];
            let k = (f.cy / 8.0).floor() as i64 * 4096 + (f.cx / 8.0).floor() as i64;
            match b.iter_mut().find(|e| e.0 == k) {
                Some(e) => e.1.push(s),
                None => b.push((k, vec![s])),
            }
        }
        ic.blocks = Some(b);
    }
    let b = ic.blocks.as_ref().unwrap();
    let mut out = Vec::new();
    let mut by = ((y - r) / 8.0).floor();
    while by <= ((y + r) / 8.0).floor() {
        let mut bx = ((x - r) / 8.0).floor();
        while bx <= ((x + r) / 8.0).floor() {
            let key = (by * 4096.0 + bx) as i64;
            if let Some(l) = b.iter().find(|e| e.0 == key) {
                for &s in &l.1 {
                    let f = &m.features[s];
                    if (f.cx - x).abs() < r && (f.cy - y).abs() < r {
                        out.push(s);
                    }
                }
            }
            bx += 1.0;
        }
        by += 1.0;
    }
    out
}

/// botIntercept.ts:118 wayOf's outputs (the module's PX, PY Float32Arrays and thrownAt)
struct Way {
    px: [f32; 121],
    py: [f32; 121],
    thrown_at: i64,
}
/// botIntercept.ts:121 wayOf: the carrier's way over `n` ticks: positions in px/py; returns n, or the tick before a pop
#[allow(clippy::too_many_arguments)]
fn way_of(cx: &mut Ctx, c: &Clearance, mv: &Mover, team: u8, x: f64, y: f64, vx: f64, vy: f64, n: i64, pads: bool, w: &mut Way) -> i64 {
    let room: &Room = cx.room;
    let (mut x, mut y, mut vx, mut vy) = (x, y, vx, vy);
    w.px[0] = x as f32;
    w.py[0] = y as f32;
    let kx = if vx.abs() > 0.5 { sign(vx) } else { 0.0 };
    let ky = if vy.abs() > 0.5 { sign(vy) } else { 0.0 };
    let near: Vec<usize> = if pads {
        pads_of(cx)
            .into_iter()
            .filter(|&i| {
                let f = &room.map.features[i];
                room.feat.get(f.i).is_some_and(|s| s.s != 0) && (f.cx - x).abs() < 26.0 && (f.cy - y).abs() < 26.0 && !(f.kind == FeatType::Boost && f.team != 0 && f.team != team)
            })
            .collect()
    } else {
        Vec::new()
    };
    let mut used: u32 = 0;
    w.thrown_at = -1;
    let sp = spikes_by(cx, x, y, min(26.0, (hypot(vx, vy) + 2.0 + if near.is_empty() { 0.0 } else { PHYS.bomb_impulse }) * n as f64 * DT + 1.0));
    let pop_r = R + PHYS.spike_outer;
    for k in 1..=n {
        if kx != 0.0 && vx * kx < mv.max {
            vx += kx * mv.acc;
        }
        if ky != 0.0 && vy * ky < mv.max {
            vy += ky * mv.acc;
        }
        vx *= mv.damp;
        vy *= mv.damp;
        x += vx * DT;
        y += vy * DT;
        let room0 = c.at(x, y) - R;
        if room0 < 0.0 {
            let mut gx = c.at(x + 0.05, y) - c.at(x - 0.05, y);
            let mut gy = c.at(x, y + 0.05) - c.at(x, y - 0.05);
            let gl = hypot(gx, gy);
            if gl > 1e-6 {
                gx /= gl;
                gy /= gl;
                x -= gx * room0;
                y -= gy * room0;
                let vn = -(vx * gx + vy * gy);
                if vn > 0.0 {
                    vx += (1.0 + mv.bounce) * vn * gx;
                    vy += (1.0 + mv.bounce) * vn * gy;
                }
            }
        }
        for (i, &fi) in near.iter().enumerate() {
            let bit = 1u32 << (i & 31);
            if used & bit != 0 {
                continue;
            }
            let f = &room.map.features[fi];
            let (dx, dy) = (x - f.cx, y - f.cy);
            let d2 = dx * dx + dy * dy;
            if f.kind == FeatType::Boost {
                let r = room.phys.boost_radius + R;
                if d2 < r * r {
                    used |= bit;
                    let s = hypot(vx, vy);
                    if s > 1e-3 {
                        (vx, vy) = boosted(vx, vy, vx / s, vy / s, &room.phys);
                    }
                    if w.thrown_at < 0 {
                        w.thrown_at = k;
                    }
                }
            } else if d2 < PHYS.bomb_trigger * PHYS.bomb_trigger {
                used |= bit;
                let d0 = d2.sqrt();
                let d = if d0 == 0.0 || d0.is_nan() { 1e-3 } else { d0 };
                let k2 = PHYS.bomb_impulse * (1.0 - d / PHYS.bomb_radius);
                vx += (dx / d) * k2;
                vy += (dy / d) * k2;
                if w.thrown_at < 0 {
                    w.thrown_at = k;
                }
            }
        }
        w.px[k as usize] = x as f32;
        w.py[k as usize] = y as f32;
        for &s in &sp {
            let f = &room.map.features[s];
            if (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy) < pop_r * pop_r {
                return k - 1;
            }
        }
    }
    n
}

/// botIntercept.ts:173 headOn
fn head_on(s: &Look, pos: (f64, f64), mx: f64) -> bool {
    let (rx, ry) = (pos.0 - s.x, pos.1 - s.y);
    let sp = hypot(s.vx, s.vy);
    let d0 = hypot(rx, ry);
    let d = if d0 == 0.0 || d0.is_nan() { 1.0 } else { d0 };
    sp > mx * 0.8 && (rx * s.vx + ry * s.vy) / (sp * d) > 0.82
}

/// botIntercept.ts:179 padAhead
fn pad_ahead(cx: &mut Ctx, team: u8, x: f64, y: f64, ux: f64, uy: f64) -> bool {
    let room = cx.room;
    for i in pads_of(cx) {
        let f = &room.map.features[i];
        let (rx, ry) = (f.cx - x, f.cy - y);
        if rx * rx + ry * ry > 16.0 || !room.feat.get(f.i).is_some_and(|s| s.s != 0) || (f.kind == FeatType::Boost && f.team != 0 && f.team != team) {
            continue;
        }
        let a = rx * ux + ry * uy;
        if a > 0.0 && (rx * uy - ry * ux).abs() < 1.2 {
            return true;
        }
    }
    false
}

/// botIntercept.ts:192 reach's arrays (XH, XL, YH, YL, XC, YC: Float32Array(121))
struct Reach {
    xh: [f32; 121],
    xl: [f32; 121],
    yh: [f32; 121],
    yl: [f32; 121],
    xc: [f32; 121],
    yc: [f32; 121],
}
/// botIntercept.ts:193 reach: our reach after k ticks, each axis alone
fn reach(mv: &Mover, x: f64, y: f64, vx: f64, vy: f64, n: i64, r: &mut Reach) {
    let (mut a, mut b, mut cpos, mut va, mut vb, mut vc) = (x, x, x, vx, vx, vx);
    let (mut e, mut f, mut g, mut ve, mut vf, mut vg) = (y, y, y, vy, vy, vy);
    r.xh[0] = x as f32;
    r.xl[0] = x as f32;
    r.xc[0] = x as f32;
    r.yh[0] = y as f32;
    r.yl[0] = y as f32;
    r.yc[0] = y as f32;
    for k in 1..=n as usize {
        if va < mv.max {
            va += mv.acc;
        }
        if -vb < mv.max {
            vb -= mv.acc;
        }
        if ve < mv.max {
            ve += mv.acc;
        }
        if -vf < mv.max {
            vf -= mv.acc;
        }
        va *= mv.damp;
        vb *= mv.damp;
        vc *= mv.damp;
        ve *= mv.damp;
        vf *= mv.damp;
        vg *= mv.damp;
        a += va * DT;
        b += vb * DT;
        cpos += vc * DT;
        e += ve * DT;
        f += vf * DT;
        g += vg * DT;
        r.xh[k] = a as f32;
        r.xl[k] = b as f32;
        r.xc[k] = cpos as f32;
        r.yh[k] = e as f32;
        r.yl[k] = f as f32;
        r.yc[k] = g as f32;
    }
}

struct Level {
    lag: i64,
    n: i64,
    slack: f64,
}
const LEVEL_EXPERT: Level = Level { lag: 5, n: 60, slack: 0.15 };
const LEVEL_ELITE: Level = Level { lag: 9, n: 48, slack: 0.3 };
/// botIntercept.ts:219 IC_TUNE
pub struct IcTune {
    pub fast: f64,
    pub close: i64,
    pub contact: f64,
    pub tol: f64,
    pub jolt: f64,
}
pub const IC_TUNE: IcTune = IcTune { fast: 1.5, close: 20, contact: 2.0 * R - 0.12, tol: 0.08, jolt: 4.0 };

/// botIntercept.ts:221 Intercept (e: an index into room.players)
#[derive(Clone, Copy, Debug)]
pub struct Intercept {
    pub keys: i64,
    pub x: f64,
    pub y: f64,
    pub k: i64,
    pub e: usize,
}

/// botIntercept.ts:225 interceptFor (nf: mode 'nf', else 'ctf')
pub fn intercept_for(cx: &mut Ctx, me: usize, expert: bool, nf: bool) -> Option<Intercept> {
    let l = if expert { LEVEL_EXPERT } else { LEVEL_ELITE };
    let room = cx.room;
    let m = &room.map;
    let mb = room.players[me].body.as_ref()?;
    if m.gravity != 0.0 {
        return None;
    }
    if mb.floor != 0 {
        return None;
    }
    let c = cx.data.clearance(m)?;
    let t = room.tick;
    let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
    let my_team = room.players[me].team;
    let flag = m.flags.iter().map(|&i| &m.features[i]).find(|f| if nf { f.team == 0 } else { f.team == my_team })?;
    let cid = room.carrier_of(flag.i);
    let home = cid.is_none() && !nf;
    let mut best: Option<Intercept> = None;
    let mut mv_me: Option<Mover> = None;
    let mut w = Way { px: [0.0; 121], py: [0.0; 121], thrown_at: -1 };
    let mut rc = Reach { xh: [0.0; 121], xl: [0.0; 121], yh: [0.0; 121], yl: [0.0; 121], xc: [0.0; 121], yc: [0.0; 121] };
    for (ei, e) in room.players.iter().enumerate() {
        let Some(eb) = e.body.as_ref() else { continue };
        if e.team == my_team || !e.alive || eb.floor != 0 || !room.can_see(me, ei) {
            continue;
        }
        let carrier = cid == Some(e.id);
        if !carrier && !home {
            continue;
        }
        let (q0x, q0y) = (eb.x, eb.y);
        if (q0x - pos.0).abs() > 28.0 || (q0y - pos.1).abs() > 28.0 {
            continue;
        }
        let s = seen_now(cx, ei, l.lag);
        let sp = hypot(s.vx, s.vy);
        let mut fast = sp > room.phys.max_speed * IC_TUNE.fast;
        if !fast && !(expert && sp >= 2.0 && pad_ahead(cx, e.team, s.x, s.y, s.vx / sp, s.vy / sp)) && (!carrier || (q0x - pos.0) * (q0x - pos.0) + (q0y - pos.1) * (q0y - pos.1) > 36.0 || !head_on(&s, pos, room.phys.max_speed)) {
            continue;
        }
        if !carrier && (flag.cx - s.x) * s.vx + (flag.cy - s.y) * s.vy <= 0.0 {
            continue;
        }
        let mv_e = mover_of(room, ei, 0);
        let n = way_of(cx, &c, &mv_e, e.team, s.x, s.y, s.vx, s.vy, l.n, expert, &mut w);
        if w.thrown_at >= 0 && (w.thrown_at as f64) < l.n as f64 / 2.0 {
            fast = true;
        }
        if !carrier && !fast {
            continue;
        }
        let mut from = if carrier { max(0.0, (e.shield_until - t) as f64) } else { -1.0 };
        if !carrier {
            let gr = PHYS.flag_radius + R;
            for k in 1..=n as usize {
                let (dx, dy) = (w.px[k] as f64 - flag.cx, w.py[k] as f64 - flag.cy);
                if dx * dx + dy * dy < gr * gr {
                    from = k as f64 + room.timing.grab_shield + 2.0;
                    break;
                }
            }
            if from < 0.0 {
                continue;
            }
        }
        if mv_me.is_none() {
            let mm = mover_of(room, me, 0);
            reach(&mm, pos.0, pos.1, vel.0, vel.1, l.n, &mut rc);
            mv_me = Some(mm);
        }
        let cr = IC_TUNE.contact - l.slack;
        let mut hit: i64 = -1;
        let mut k = max(1.0, from);
        while k <= n as f64 {
            let ku = k as usize;
            let (x, y) = (w.px[ku] as f64, w.py[ku] as f64);
            if x < rc.xl[ku] as f64 - cr || x > rc.xh[ku] as f64 + cr || y < rc.yl[ku] as f64 - cr || y > rc.yh[ku] as f64 + cr {
                k += 1.0;
                continue;
            }
            hit = ku as i64;
            break;
        }
        if hit < 0 {
            continue;
        }
        if !fast && hit > IC_TUNE.close {
            continue;
        }
        let h = hit as usize;
        let (tx, ty) = (w.px[h] as f64, w.py[h] as f64);
        if !fits(&c, pos.0, pos.1, tx, ty, R + 0.02) {
            continue;
        }
        if best.is_some_and(|b| b.k <= hit) {
            continue;
        }
        let (ex, ey) = (tx - rc.xc[h] as f64, ty - rc.yc[h] as f64);
        let mut keys = (if ex > IC_TUNE.tol { KEY_RIGHT } else if ex < -IC_TUNE.tol { KEY_LEFT } else { 0 }) | (if ey > IC_TUNE.tol { KEY_DOWN } else if ey < -IC_TUNE.tol { KEY_UP } else { 0 });
        if from > 1.0 {
            let mut k = 1.0;
            while k < min(from, n as f64) {
                let ku = k as usize;
                let (dx, dy) = (w.px[ku] as f64 - rc.xc[ku] as f64, w.py[ku] as f64 - rc.yc[ku] as f64);
                if dx * dx + dy * dy < (2.0 * R + 0.2) * (2.0 * R + 0.2) {
                    let k1 = min(n as f64, k + 1.0) as usize;
                    let (vx, vy) = (w.px[k1] as f64 - w.px[ku] as f64, w.py[k1] as f64 - w.py[ku] as f64);
                    let vl0 = hypot(vx, vy);
                    let vl = if vl0 == 0.0 || vl0.is_nan() { 1.0 } else { vl0 };
                    let side = if (pos.0 - w.px[ku] as f64) * -vy + (pos.1 - w.py[ku] as f64) * vx >= 0.0 { 1.0 } else { -1.0 };
                    let (ax, ay) = ((-vy / vl) * side, (vx / vl) * side);
                    keys = (if ax > 0.38 { KEY_RIGHT } else if ax < -0.38 { KEY_LEFT } else { 0 }) | (if ay > 0.38 { KEY_DOWN } else if ay < -0.38 { KEY_UP } else { 0 });
                    break;
                }
                k += 1.0;
            }
        }
        best = Some(Intercept { keys, x: tx, y: ty, k: hit, e: ei });
    }
    best
}

/// botIntercept.ts:328 guardSpot: the neutral flag guard's spot (ic_spot: the bot's icSpot: x, y, t)
#[allow(clippy::too_many_arguments)]
pub fn guard_spot(cx: &mut Ctx, ic_spot: &mut Option<(f64, f64, i64)>, ex: f64, ey: f64, zone_team: u8, field: &[f32], route: (f64, f64)) -> Option<(f64, f64)> {
    let room = cx.room;
    let m = &room.map;
    let c = cx.data.clearance(m)?;
    if m.gravity != 0.0 {
        return None;
    }
    let zone: Vec<usize> = match cx.books.w3.icd.zones.iter().find(|z| z.0 == zone_team) {
        Some(z) => z.1.clone(),
        None => {
            let z: Vec<usize> = m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == zone_team && f.layer.unwrap_or(0) == 0).map(|f| f.i).collect();
            cx.books.w3.icd.zones.push((zone_team, z.clone()));
            z
        }
    };
    if zone.is_empty() {
        return None;
    }
    let mut l: Vec<f64> = Vec::new();
    let step = max(1.0, (zone.len() as f64 / 24.0).floor()) as usize;
    let mut i = 0;
    while i < zone.len() {
        let z = &m.features[zone[i]];
        i += step;
        if hypot(z.cx - ex, z.cy - ey) > 30.0 {
            continue;
        }
        if fits(&c, ex, ey, z.cx, z.cy, R + 0.05) {
            l.extend_from_slice(&[z.cx, z.cy, 1.0]);
        }
    }
    l.extend_from_slice(&[route.0, route.1, 2.0]);
    if l.len() < 9 {
        return None;
    }
    let in_zone: Vec<i64> = zone.iter().map(|&i| m.features[i].y as i64 * m.w as i64 + m.features[i].x as i64).collect();
    let (mut bx, mut by, mut bs) = (route.0, route.1, -1.0f64);
    let prev = ic_spot.filter(|s| room.tick - s.2 < 30);
    let score = |x: f64, y: f64| {
        let mut s = 0.0;
        let mut i = 0;
        while i < l.len() {
            let (zx, zy) = (l[i] - ex, l[i + 1] - ey);
            let l20 = zx * zx + zy * zy;
            let l2 = if l20 == 0.0 || l20.is_nan() { 1.0 } else { l20 };
            let u = max(0.0, min(1.0, ((x - ex) * zx + (y - ey) * zy) / l2));
            let d = hypot(ex + zx * u - x, ey + zy * u - y);
            if d < 1.4 {
                s += l[i + 2] * (1.0 - d / 2.8);
            }
            i += 3;
        }
        s - 0.03 * hypot(x - route.0, y - route.1)
    };
    let (x0, y0) = (route.0.floor() as i64, route.1.floor() as i64);
    for y in (y0 - 7)..=(y0 + 7) {
        for x in (x0 - 7)..=(x0 + 7) {
            if x < 0 || y < 0 || x >= m.w as i64 || y >= m.h as i64 {
                continue;
            }
            let k = y * m.w as i64 + x;
            let f = field.get(k as usize).map(|&v| v as f64).unwrap_or(f64::NAN);
            if !(f >= 1.5 && f <= 6.0) || in_zone.contains(&k) {
                continue;
            }
            let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
            if c.at(px, py) < R + 0.15 {
                continue;
            }
            if hypot(px - ex, py - ey) < 4.0 {
                continue;
            }
            let mut bad = false;
            for s in spikes_by(cx, px, py, 2.0) {
                let sf = &m.features[s];
                if hypot(sf.cx - px, sf.cy - py) < R + PHYS.spike_outer + 0.6 {
                    bad = true;
                    break;
                }
            }
            if bad {
                continue;
            }
            let s = score(px, py);
            if s > bs {
                bs = s;
                bx = px;
                by = py;
            }
        }
    }
    if bs < 0.0 {
        return None;
    }
    if let Some(pv) = prev {
        let old = score(pv.0, pv.1);
        if old >= bs * 0.9 {
            bx = pv.0;
            by = pv.1;
        }
    }
    *ic_spot = Some((bx, by, room.tick));
    Some((bx, by))
}
