//! Tracks (shared/movers.ts): paths through waypoints, straight or smoothed into a curve (a Catmull-Rom spline
//! flattened to a polyline), run as a loop or ping-pong at their speed in tiles a second. Saws, lasers, spike traps,
//! platforms and moving floors ride them (traps.rs), each at a share of the track's length from its start, all on the
//! track's clock. A wired track (a button linked to the cell of its first point) runs only while the button is held
//! (wire 'run') or stops while it's held ('stop'); its clock is its feature's state: s = 2 * B + run, u = the tick it
//! last switched, B = the ticks travelled by then.
//!
//! Every sum is the TypeScript's, in its order (+ - * /, sqrt and cad.ts's own trig), so the bits agree.
use serde_json::Value;

pub const TRACK_MAX: usize = 48;
pub const TRACK_PTS: usize = 48;
/// TRACK_SPEED: lo, hi, dflt (tiles a second)
pub const SPEED_LO: f64 = 0.25;
pub const SPEED_HI: f64 = 10.0;
pub const SPEED_DFLT: f64 = 2.0;
/// how many straight pieces each span of a smooth track is flattened into
const SMOOTH_STEPS: usize = 12;
const TICK_RATE: f64 = 60.0;

use crate::objects::{dcos, dsin, jround};

/// JavaScript's Math.max and Math.min (no NaN here; the order kept for signed zeros)
fn jmax(a: f64, b: f64) -> f64 {
    if a > b || (a == b && b == 0.0 && b.is_sign_negative()) { a } else { b }
}
fn jmin(a: f64, b: f64) -> f64 {
    if a < b || (a == b && a == 0.0 && a.is_sign_negative()) { a } else { b }
}
fn snap(v: f64) -> f64 {
    jround(v * 64.0) / 64.0
}

/// a track as saved (movers.ts Track after cleanTracks)
#[derive(Clone, Debug)]
pub struct RawTrack {
    pub id: String,
    pub pts: Vec<(f64, f64)>,
    pub looped: bool,
    pub speed: Option<f64>,
    pub smooth: bool,
    pub stop: bool,
    pub layer: i64,
}

fn id_ok(s: &str) -> bool {
    (1..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric())
}

/// cleanTracks: valid ids (unique), 2 to TRACK_PTS points inside the map, a speed in range
pub fn clean_tracks(v: &Value, w: f64, h: f64, layers: i64) -> Vec<RawTrack> {
    let Some(list) = v.as_array() else { return vec![] };
    let mut out: Vec<RawTrack> = vec![];
    let mut ids: Vec<String> = vec![];
    for raw in list {
        if out.len() >= TRACK_MAX {
            break;
        }
        let Some(t) = raw.as_object() else { continue };
        let Some(pl) = t.get("pts").and_then(|p| p.as_array()) else { continue };
        let mut pts = vec![];
        for p in pl.iter().take(TRACK_PTS) {
            let Some(a) = p.as_array() else { continue };
            let (Some(x), Some(y)) = (a.first().and_then(|x| x.as_f64()), a.get(1).and_then(|y| y.as_f64())) else { continue };
            pts.push((snap(jmax(0.0, jmin(w, x))), snap(jmax(0.0, jmin(h, y)))));
        }
        if pts.len() < 2 {
            continue;
        }
        let mut id = t.get("id").and_then(|i| i.as_str()).filter(|s| id_ok(s)).unwrap_or("").to_string();
        if id.is_empty() || ids.contains(&id) {
            let mut n = out.len();
            while ids.contains(&format!("t{n}")) {
                n += 1;
            }
            id = format!("t{n}");
        }
        ids.push(id.clone());
        let speed = t.get("speed").and_then(|s| s.as_f64()).filter(|s| *s != SPEED_DFLT).map(|s| jround(jmax(SPEED_LO, jmin(SPEED_HI, s)) * 100.0) / 100.0);
        let layer = t.get("layer").and_then(|l| l.as_f64()).filter(|l| l.fract() == 0.0 && *l > 0.0 && *l <= layers as f64).map_or(0, |l| l as i64);
        out.push(RawTrack { id, pts, looped: t.get("loop") == Some(&Value::Bool(true)), speed, smooth: t.get("smooth") == Some(&Value::Bool(true)), stop: t.get("wire").and_then(|w| w.as_str()) == Some("stop"), layer });
    }
    out
}

/// a resolved track (movers.ts RTrack)
#[derive(Clone, Debug)]
pub struct Track {
    pub i: usize,
    pub id: String,
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub cum: Vec<f64>,
    pub len: f64,
    pub looped: bool,
    pub speed: f64,
    /// wire 'stop' (else 'run')
    pub stop: bool,
    pub l: i64,
    pub feat: Option<usize>,
    pub wired: bool,
}

/// resolveTrack: the polyline (a loop's ends at its first point again) and the distance along it at each point
pub fn resolve_track(t: &RawTrack, i: usize) -> Track {
    let p = &t.pts;
    let n = p.len();
    let (mut xs, mut ys) = (vec![], vec![]);
    if t.smooth && n >= 3 {
        let at = |k: i64| -> (f64, f64) { if t.looped { p[(((k % n as i64) + n as i64) % n as i64) as usize] } else { p[k.max(0).min(n as i64 - 1) as usize] } };
        let spans = if t.looped { n } else { n - 1 };
        for s in 0..spans as i64 {
            let (p0, p1, p2, p3) = (at(s - 1), at(s), at(s + 1), at(s + 2));
            for j in 0..SMOOTH_STEPS {
                let u = j as f64 / SMOOTH_STEPS as f64;
                let u2 = u * u;
                let u3 = u2 * u;
                let f = |a: f64, b: f64, c: f64, d: f64| 0.5 * (2.0 * b + (-a + c) * u + (2.0 * a - 5.0 * b + 4.0 * c - d) * u2 + (-a + 3.0 * b - 3.0 * c + d) * u3);
                xs.push(f(p0.0, p1.0, p2.0, p3.0));
                ys.push(f(p0.1, p1.1, p2.1, p3.1));
            }
        }
        let last = if t.looped { p[0] } else { p[n - 1] };
        xs.push(last.0);
        ys.push(last.1);
    } else {
        xs = p.iter().map(|q| q.0).collect();
        ys = p.iter().map(|q| q.1).collect();
        if t.looped {
            xs.push(p[0].0);
            ys.push(p[0].1);
        }
    }
    let mut cum = vec![0.0];
    for k in 1..xs.len() {
        let (dx, dy) = (xs[k] - xs[k - 1], ys[k] - ys[k - 1]);
        cum.push(cum[k - 1] + (dx * dx + dy * dy).sqrt());
    }
    let len = *cum.last().unwrap();
    Track { i, id: t.id.clone(), xs, ys, cum, len, looped: t.looped, speed: t.speed.unwrap_or(SPEED_DFLT), stop: t.stop, l: t.layer, feat: None, wired: false }
}

/// trackClock: ticks travelled by `tick` (the tick itself, unless wired: then its feature's state)
pub fn track_clock(rt: &Track, tick: f64, st: Option<(u32, u32)>) -> f64 {
    if !rt.wired {
        return tick;
    }
    let (s, u) = st.unwrap_or((rt.stop as u32, 0));
    let run = s & 1;
    let base = (s - run) as f64 / 2.0;
    if run != 0 { base + (tick - u as f64) } else { base }
}
/// trackSwitch: the state a wired track switches to at `tick`, running or not, keeping where it got to
pub fn track_switch(rt: &Track, tick: u32, st: Option<(u32, u32)>, run: bool) -> (u32, u32) {
    let base = jmax(0.0, jround(track_clock(rt, tick as f64, st)));
    ((base * 2.0) as u32 + run as u32, tick)
}
/// trackRunning
pub fn track_running(rt: &Track, st: Option<(u32, u32)>) -> bool {
    !rt.wired || (st.map_or(rt.stop as u32, |x| x.0) & 1) == 1
}
/// pathAt: the point a distance s along the track (a loop wraps; ping-pong goes there and back)
pub fn path_at(rt: &Track, s: f64) -> (f64, f64) {
    let l = rt.len;
    if !(l > 1e-9) {
        return (rt.xs[0], rt.ys[0]);
    }
    let d = if rt.looped {
        ((s % l) + l) % l
    } else {
        let q = ((s % (2.0 * l)) + 2.0 * l) % (2.0 * l);
        if q > l { 2.0 * l - q } else { q }
    };
    let c = &rt.cum;
    let (mut lo, mut hi) = (0usize, c.len() - 1);
    while hi - lo > 1 {
        let m = (lo + hi) >> 1;
        if c[m] <= d {
            lo = m;
        } else {
            hi = m;
        }
    }
    let seg = c[hi] - c[lo];
    let k = if seg > 1e-12 { (d - c[lo]) / seg } else { 0.0 };
    (rt.xs[lo] + (rt.xs[hi] - rt.xs[lo]) * k, rt.ys[lo] + (rt.ys[hi] - rt.ys[lo]) * k)
}
/// riderDist: how far along its path a rider has come by `tick`
pub fn rider_dist(rt: &Track, at: f64, tick: f64, st: Option<(u32, u32)>, rev: bool, spd: Option<f64>) -> f64 {
    ((if rev { -1.0 } else { 1.0 }) * spd.unwrap_or(rt.speed) * track_clock(rt, tick, st)) / TICK_RATE + at * rt.len
}
/// riderAt: where a rider is at `tick`
pub fn rider_at(rt: &Track, at: f64, tick: f64, st: Option<(u32, u32)>, rev: bool, spd: Option<f64>) -> (f64, f64) {
    path_at(rt, rider_dist(rt, at, tick, st, rev, spd))
}

/// circleBoxDepth: how deep a circle (centre in the box's frame, radius r) is in a box of half sizes hw, hh (below 0:
/// apart)
pub fn circle_box_depth(px: f64, py: f64, hw: f64, hh: f64, r: f64) -> f64 {
    let qx = jmax(-hw, jmin(hw, px));
    let qy = jmax(-hh, jmin(hh, py));
    let (dx, dy) = (px - qx, py - qy);
    if dx == 0.0 && dy == 0.0 {
        return r + jmin(hw - px.abs(), hh - py.abs());
    }
    r - (dx * dx + dy * dy).sqrt()
}
/// a ball squeezed into a solid mover by more than this (tiles) pops
pub const CRUSH_DEPTH: f64 = 0.16;
/// unitOf: a unit vector for an angle in degrees, with cad.ts's own trig (right angles exact)
pub fn unit_of(deg: f64) -> (f64, f64) {
    let a = (deg * std::f64::consts::PI) / 180.0;
    (jround(dcos(a) * 1e12) / 1e12, jround(dsin(a) * 1e12) / 1e12)
}
