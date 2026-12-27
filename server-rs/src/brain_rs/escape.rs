//! botEscape.ts: grab escapes (is there a way out once the grab shield ends?), and the axis and touch times the cap
//! races, the read way and the team plan share.
use super::bot::Ctx;
use super::consts::{pu_index, PHYS};
use super::jsnum::{cos, hypot, max, min, sin};
use super::view::{FeatType, Feature};
use super::map::route_down;
use super::shots::boost_vel;
use super::world::Room;
use std::f64::consts::PI;

/// botEscape.ts:379 ESC
pub struct EscTune {
    pub dirs: f64,
    pub t: f64,
    pub react: f64,
    pub need: f64,
    pub relax: f64,
    pub floor: f64,
    pub sides: f64,
    pub r: f64,
}
pub const ESC: EscTune = EscTune { dirs: 12.0, t: 1.25, react: 0.0, need: -0.25, relax: 0.05, floor: -0.5, sides: 8.0, r: 3.6 };
/// botEscape.ts:383 CUT (routecut, per level)
pub struct CutTune {
    pub close: f64,
    pub n: f64,
    pub spare: f64,
    pub in_sight: bool,
}
pub const CUT_EXPERT: CutTune = CutTune { close: 3.0, n: 60.0, spare: 0.15, in_sight: true };
pub const CUT_ELITE: CutTune = CutTune { close: 3.5, n: 40.0, spare: 0.3, in_sight: false };
/// botEscape.ts:390 NFS (nfsack)
pub struct NfsTune {
    pub reach: f64,
    pub late: f64,
}
pub const NFS: NfsTune = NfsTune { reach: 4.0, late: 0.1 };

/// per map (Books.w3: the books go with the map): homeWay's answers by stand pair, and the boost pads and the spikes and gates
#[derive(Default)]
pub struct EscData {
    home: Vec<(usize, (f64, f64))>,
    feats: Option<(Vec<usize>, Vec<usize>)>,
}

/// botEscape.ts:394 homeWay: the way home from a flag stand (unit, 4 cells down the field to our own flag), per map
/// and stand
pub fn home_way(cx: &mut Ctx, theirs: &Feature, mine: Option<&Feature>) -> (f64, f64) {
    let m = &cx.room.map;
    let room = cx.room;
    let key = theirs.i * 4096 + mine.map(|f| f.i).unwrap_or(4095);
    if let Some(h) = cx.books.w3.esc.home.iter().find(|h| h.0 == key) {
        return h.1;
    }
    let mut out = (0.0, 0.0);
    let f = mine.and_then(|mine| cx.data.field_to(&room.map, mine.cx, mine.cy, None));
    if let Some(f) = f {
        let r = route_down(m, &f, theirs.cx, theirs.cy, 6);
        if let Some(&k) = r.get(min(r.len() as f64 - 1.0, 3.0) as usize) {
            let (k, w) = (k as i64, m.w as i64);
            let (cx0, cy0) = ((k % w) as f64 + 0.5, (k as f64 / w as f64).floor() + 0.5);
            let l = hypot(cx0 - theirs.cx, cy0 - theirs.cy);
            if l > 0.5 {
                out = ((cx0 - theirs.cx) / l, (cy0 - theirs.cy) / l);
            }
        }
    }
    cx.books.w3.esc.home.push((key, out));
    out
}

/// botEscape.ts:415 EscapeIn
pub struct EscapeIn<'a> {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub t_a: f64,
    pub t: f64,
    pub dirs: f64,
    pub hx: f64,
    pub hy: f64,
    pub react: f64,
    pub enough: Option<f64>,
    pub solid: &'a dyn Fn(f64, f64) -> bool,
    pub hazard: &'a dyn Fn(f64, f64, f64, f64) -> bool,
}
/// botEscape.ts:432 Escape (who: an index into room.players)
#[derive(Clone, Copy, Debug)]
pub struct Escape {
    pub margin: f64,
    pub ux: f64,
    pub uy: f64,
    pub who: Option<usize>,
}

/// botEscape.ts:435 axisTime: seconds for a ball to cover d (>= 0) along one axis from speed v0, accel a, top speed vm
pub fn axis_time(d: f64, v0: f64, a: f64, vm: f64) -> f64 {
    if d <= 0.0 {
        return 0.0;
    }
    if v0 >= vm {
        return d / v0;
    }
    let t1 = (vm - v0) / a;
    let d1 = v0 * t1 + 0.5 * a * t1 * t1;
    if d <= d1 {
        return (-v0 + max(0.0, v0 * v0 + 2.0 * a * d).sqrt()) / a;
    }
    t1 + (d - d1) / vm
}

/// botEscape.ts:444 touchTime: seconds for a foe at (qx, qy) moving (vx, vy) to touch a ball at (px, py)
#[allow(clippy::too_many_arguments)]
pub fn touch_time(qx: f64, qy: f64, vx: f64, vy: f64, px: f64, py: f64, a: f64, vm: f64) -> f64 {
    let (mut dx, mut dy) = (px - qx, py - qy);
    let d = hypot(dx, dy);
    let c = PHYS.ball_radius * 2.0;
    if d <= c {
        return 0.0;
    }
    let k = (d - c) / d;
    dx *= k;
    dy *= k;
    let tx = axis_time(dx.abs(), if dx >= 0.0 { vx } else { -vx }, a, vm);
    let ty = axis_time(dy.abs(), if dy >= 0.0 { vy } else { -vy }, a, vm);
    max(tx, ty)
}

/// botEscape.ts:456 featsOf: the map's boost pads, and its spikes and gates (feature indices, map order)
fn feats_of(cx: &mut Ctx) -> (Vec<usize>, Vec<usize>) {
    if cx.books.w3.esc.feats.is_none() {
        let fs = &cx.room.map.features;
        let pads = fs.iter().filter(|f| f.kind == FeatType::Boost).map(|f| f.i).collect();
        let haz = fs.iter().filter(|f| f.kind == FeatType::Spike || f.kind == FeatType::Gate).map(|f| f.i).collect();
        cx.books.w3.esc.feats = Some((pads, haz));
    }
    cx.books.w3.esc.feats.clone().unwrap()
}

struct FoeE {
    p: usize,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    a: f64,
    vm: f64,
    late: f64,
    pads: Vec<(f64, f64, f64)>,
}

/// botEscape.ts:462 escapeFrom
pub fn escape_from(cx: &mut Ctx, me: usize, o: &EscapeIn) -> Escape {
    let room: &Room = cx.room;
    let (t, p) = (room.tick, &room.phys);
    let (a_, vm) = (p.accel, p.max_speed);
    let mb = room.players[me].body.as_ref().expect("a body");
    let fl = mb.floor;
    let shield = room.timing.grab_shield / 60.0;
    let grip = pu_index("grip").unwrap();
    let (pads_all, haz_all) = feats_of(cx);
    let mut foes: Vec<FoeE> = Vec::new();
    for (ei, e) in room.players.iter().enumerate() {
        let Some(eb) = e.body.as_ref() else { continue };
        if e.team == room.players[me].team || !e.alive || e.air_z > 0.0 || eb.floor != fl {
            continue;
        }
        let (qx, qy) = (eb.x, eb.y);
        if (qx - o.x).abs() > 12.0 || (qy - o.y).abs() > 12.0 {
            continue;
        }
        let v = super::seen::place_vel(cx, ei);
        let gr = e.pu[grip] > t;
        let (ea, evm) = if gr { (p.grip_accel, p.grip_max_speed) } else { (a_, vm) };
        let mut pads = Vec::new();
        for &fi in &pads_all {
            let f = &room.map.features[fi];
            if (f.team != 0 && f.team != e.team) || f.layer.unwrap_or(0) != fl {
                continue;
            }
            let pd = hypot(f.cx - qx, f.cy - qy);
            if pd > 3.0 || pd < 0.3 {
                continue;
            }
            let st = room.feat[f.i];
            let tp = touch_time(qx, qy, v.0, v.1, f.cx, f.cy, ea, evm) + PHYS.ball_radius * 2.0 / evm;
            if st.s == 0 && (st.u - t) as f64 > (o.t_a + tp) * 60.0 {
                continue;
            }
            pads.push((f.cx, f.cy, tp));
        }
        foes.push(FoeE { p: ei, x: qx, y: qy, vx: v.0, vy: v.1, a: ea, vm: evm, late: o.react + max(eb.pw.frozen, eb.pw.stun) / 60.0, pads });
    }
    if foes.is_empty() {
        return Escape { margin: f64::INFINITY, ux: o.hx, uy: o.hy, who: None };
    }
    let dt = 0.1;
    let n = (o.t / dt).ceil();
    let far = o.t * vm * 1.6 + 2.0;
    let haz: Vec<(f64, f64)> = haz_all.iter().map(|&i| &room.map.features[i]).filter(|f| (f.cx - o.x).abs() < far && (f.cy - o.y).abs() < far).map(|f| (f.cx, f.cy)).collect();
    let my_a = if room.players[me].pu[grip] > t { p.grip_accel } else { a_ };
    let mut best = Escape { margin: f64::NEG_INFINITY, ux: 0.0, uy: 0.0, who: None };
    let home = o.hx != 0.0 || o.hy != 0.0;
    let mut i = 0.0f64;
    while i < o.dirs {
        let ang = (i * PI * 2.0) / o.dirs;
        let (ux, uy) = (cos(ang), sin(ang));
        i += 1.0;
        if home && ux * o.hx + uy * o.hy < -0.35 {
            continue;
        }
        let kx = if ux > 0.38 { 1.0 } else if ux < -0.38 { -1.0 } else { 0.0 };
        let ky = if uy > 0.38 { 1.0 } else if uy < -0.38 { -1.0 } else { 0.0 };
        let (mut px, mut py, mut vx, mut vy, mut m) = (o.x, o.y, o.vx, o.vy, f64::INFINITY);
        let mut who: Option<usize> = None;
        let mut s = 1.0f64;
        while s <= n {
            if kx != 0.0 && vx * kx < vm {
                vx += kx * my_a * dt;
            } else if kx == 0.0 {
                vx *= 1.0 - p.damping * dt;
            }
            if ky != 0.0 && vy * ky < vm {
                vy += ky * my_a * dt;
            } else if ky == 0.0 {
                vy *= 1.0 - p.damping * dt;
            }
            let (ax, ay) = (px, py);
            if (o.solid)(px + vx * dt, py) {
                vx = 0.0;
            } else {
                px += vx * dt;
            }
            if (o.solid)(px, py + vy * dt) {
                vy = 0.0;
            } else {
                py += vy * dt;
            }
            if !haz.is_empty() && haz.iter().any(|f| (f.0 - px).abs() < 1.8 && (f.1 - py).abs() < 1.8) && (o.hazard)(ax, ay, px - ax, py - ay) {
                m = -1.0;
                break;
            }
            let tau = s * dt;
            s += 1.0;
            if tau < shield {
                continue;
            }
            let tc = o.t_a + tau;
            for f in &foes {
                let mut tf = touch_time(f.x, f.y, f.vx, f.vy, px, py, f.a, f.vm);
                for pd in &f.pads {
                    let (ix, iy) = (pd.0 - f.x, pd.1 - f.y);
                    let il = nz(hypot(ix, iy));
                    let (ox, oy) = (px - pd.0, py - pd.1);
                    let ol = nz(hypot(ox, oy));
                    if (ix * ox + iy * oy) / (il * ol) < 0.82 {
                        continue;
                    }
                    let bv = boost_vel(p, ox / ol, oy / ol, p.max_speed, false);
                    let vb = hypot(bv.0, bv.1);
                    tf = min(tf, pd.2 + max(0.0, ol - PHYS.ball_radius * 2.0) / vb);
                }
                let mm = tf + f.late - tc;
                if mm < m {
                    m = mm;
                    who = Some(f.p);
                }
            }
            if m < best.margin {
                break;
            }
        }
        if m > best.margin {
            best = Escape { margin: m, ux, uy, who };
        }
        if let Some(e) = o.enough {
            if best.margin >= e {
                break;
            }
        }
    }
    best
}

/// `x || 1`
fn nz(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
