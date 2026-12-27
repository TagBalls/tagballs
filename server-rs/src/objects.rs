//! shared/objects.ts's per-map object index, ported: MapDef.objects read as the game reads them (readObjects:
//! cleanObject and cleanParams, ids made unique, at most OBJ_MAX, map balls past MAP_BALL_MAX and rails past the map's
//! point budget left out), each one resolved (resolveObj: its frame from cad.ts's own trigonometry, size, layer and
//! strength) and filed by what it does (buildObjIndex), with the cells each area object, rail and band touches.
//! Also the geometry the physics reads (objBox, objAt, objLocal, objCorners, inObj, railPoints with cad.ts
//! flattenPath), the features objects add (objFeatures) and portal pairs (objPortalPairs).
//!
//! Every number is computed as the TypeScript computes it (only + - * /, sqrt, floor and ceil, Math.round's halves,
//! cad.ts's Taylor-series dsin, dcos and datan), so the points are the same bits; `objix_dump` (tools/objix-dump.ts)
//! checks the whole index against Node's for every built-in map with objects and a few thousand generated ones.
//!
//! Movable drawn shapes count toward MOVABLE_MAX first (cad.rs movables_of, with cad.ts resolveNode's closed test), so
//! the blocks past the cap stay walls here as on Node.
//! The hazards' and tilt switches' params are cleaned here (traps.ts cleanTrapParams, tiltSwitch.ts cleanTiltParams)
//! so the index reads them as Node does; what they do is their porters'.
// (the room reads it as each piece lands: rust-race's band first)
#![allow(dead_code)]
use serde_json::{Map, Value};
use std::collections::HashMap;

/// OBJ_KINDS, in order, with each kind's OBJ row as the game reads it: its footprint (r), whether its angle counts
/// (turn) and its size (default w and h, smallest, largest, fixed w)
pub struct Spec {
    pub kind: &'static str,
    pub r: f64,
    pub turn: bool,
    pub size: Option<Size>,
}
#[derive(Clone, Copy)]
pub struct Size {
    pub w: f64,
    pub h: f64,
    pub lo: (f64, f64),
    pub hi: (f64, f64),
    pub fix_w: bool,
}
const fn sz(w: f64, h: f64, lo: (f64, f64), hi: (f64, f64)) -> Option<Size> {
    Some(Size { w, h, lo, hi, fix_w: false })
}
const fn sp(kind: &'static str, r: f64, turn: bool, size: Option<Size>) -> Spec {
    Spec { kind, r, turn, size }
}
pub const SPECS: [Spec; 31] = [
    sp("conveyor", 0.0, true, sz(3.0, 1.0, (0.5, 0.5), (40.0, 8.0))),
    sp("boost", 0.36, true, None),
    sp("spring", 0.4, true, None),
    sp("fan", 0.0, true, sz(6.0, 1.0, (1.0, 0.5), (30.0, 10.0))),
    sp("bumper", 0.36, false, None),
    sp("blackhole", 0.4, false, None),
    sp("whitehole", 0.4, false, None),
    sp("spike", 0.345, false, None),
    sp("portal", 0.45, false, None),
    sp("kicker", 0.0, true, None),
    sp("cannon", 0.6, true, None),
    sp("gate", 0.0, true, Some(Size { w: 0.0, h: 2.0, lo: (0.0, 0.5), hi: (0.0, 40.0), fix_w: true })),
    sp("magnet", 0.0, true, sz(1.0, 1.0, (0.25, 0.25), (12.0, 12.0))),
    sp("sign", 0.0, false, None),
    sp("powerup", 0.4, false, None),
    sp("lowg", 0.0, true, sz(4.0, 3.0, (0.5, 0.5), (60.0, 60.0))),
    sp("flip", 0.0, true, sz(4.0, 3.0, (0.5, 0.5), (60.0, 60.0))),
    sp("water", 0.0, true, sz(4.0, 3.0, (0.5, 0.5), (60.0, 60.0))),
    sp("rail", 0.0, true, sz(1.0, 0.0, (0.5, 0.0), (30.0, 0.0))),
    sp("band", 0.0, true, sz(3.0, 0.0, (0.5, 0.0), (30.0, 0.0))),
    sp("laser", 0.3, true, None),
    sp("trap", 0.0, true, sz(1.0, 1.0, (0.5, 0.5), (8.0, 8.0))),
    sp("saw", 0.45, false, None),
    sp("crusher", 0.0, true, sz(1.0, 1.0, (0.25, 0.25), (8.0, 8.0))),
    sp("platform", 0.0, true, sz(3.0, 0.5, (0.25, 0.25), (16.0, 8.0))),
    sp("mfloor", 0.0, true, sz(3.0, 2.0, (0.5, 0.5), (16.0, 16.0))),
    sp("block", 0.0, true, sz(2.0, 1.0, (0.25, 0.25), (20.0, 20.0))),
    sp("ball", 0.475, false, None),
    sp("anvil", 0.0, true, sz(1.6, 0.9, (0.6, 0.35), (6.0, 4.0))),
    sp("item", 0.4, false, None),
    sp("tilt", 0.45, true, None),
];
pub fn spec(kind: &str) -> Option<&'static Spec> {
    SPECS.iter().find(|s| s.kind == kind)
}

pub const OBJ_MAX: usize = 400;
pub const MAP_BALL_MAX: usize = 16;
pub const RAIL_MAX_CMDS: usize = 300;
pub const RAIL_MAX_PTS: usize = 400;
pub const RAIL_MAP_PTS: usize = 4000;
pub const OBJ_GRID: f64 = 64.0;
/// map.ts MAX_LAYERS, SIGN_MAX and the presets cleanParams snaps to
pub const MAX_LAYERS: i64 = 4;
const SIGN_MAX: usize = 140;
const CONVEYOR_SPEEDS: [f64; 4] = [0.5, 1.0, 1.75, 2.5];
const BUMPER_KICKS: [f64; 4] = [0.6, 1.0, 1.4, 1.8];
const HOLE_RADII: [f64; 4] = [2.5, 3.5, 4.5, 5.5];
const FAN_PUSHES: [f64; 4] = [0.5, 1.0, 1.5, 2.0];
pub const BAND_STIFF: [f64; 4] = [0.6, 1.0, 1.5, 2.4];
const LOWG: [f64; 4] = [0.2, 0.35, 0.5, 0.7];
const SPRING: [f64; 4] = [0.75, 1.0, 1.2, 1.4];
const MAGNET: [f64; 4] = [0.5, 1.0, 1.5, 2.0];
const DEPTH: [f64; 3] = [0.6, 1.0, 1.5];
const RAIL_K: [f64; 4] = [0.0, 0.04, 0.15, 0.4];
/// constants.ts POWERUPS (room.rs)
use crate::room::POWERUPS;
pub const MAGNET_REACH: f64 = 2.0;
pub const BAND_REACH_TWO: f64 = 1.1;
pub const BAND_REACH_ONE: f64 = 2.7;
pub const OBJ_TOUCH: f64 = 0.9;
/// movable.ts MOVABLE_MAX
pub const MOVABLE_MAX: usize = 40;

/// Math.round, any sign (halves up; -0 where JavaScript gives it)
pub fn jround(v: f64) -> f64 {
    let f = v.floor();
    let r = if v - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && (v < 0.0 || (v == 0.0 && v.is_sign_negative())) { -0.0 } else { r }
}
/// JavaScript's Math.max/min (NaN if either is; max(-0, 0) is 0)
fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b || (a == b && b == 0.0 && b.is_sign_negative()) {
        a
    } else {
        b
    }
}
fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b || (a == b && a == 0.0 && a.is_sign_negative()) {
        a
    } else {
        b
    }
}
/// map.ts snapPreset: the nearest of the list (the first of equals)
pub fn snap_preset(list: &[f64], v: f64) -> f64 {
    list.iter().fold(list[0], |b, &x| if (x - v).abs() < (b - v).abs() { x } else { b })
}
/// JavaScript truthiness of a JSON value
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map_or(false, |x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
/// `typeof v === 'number'` (JSON numbers are always finite)
fn num_of(v: &Value) -> Option<f64> {
    v.as_f64()
}
/// a string's length in UTF-16 units (JavaScript's .length)
pub fn js_len(s: &str) -> usize {
    s.encode_utf16().count()
}

// ---------- cad.ts: its grid, trigonometry and path flattening ----------

pub const CAD_GRID: f64 = 1024.0;
pub const CAD_MAX_CMDS: usize = 600;
pub const CAD_MAX_PTS: usize = 512;
pub const WORK_PTS: usize = CAD_MAX_PTS * 6;
pub const CAD_TOL: f64 = 0.004;
pub const CAD_MAX_TURN: f64 = 0.08;
pub const CAD_MIN_STEP: f64 = 0.02;
pub fn snap_cad(v: f64) -> f64 {
    jround(v * CAD_GRID) / CAD_GRID
}
pub fn snap_b(v: f64) -> f64 {
    jround(v * 65536.0) / 65536.0
}
pub const PI: f64 = 3.141592653589793;
pub const HALF_PI: f64 = 1.5707963267948966;
const HP1: f64 = 1.5707963267341256;
const HP2: f64 = 6.077100506506192e-11;
#[rustfmt::skip]
fn sin_poly(r: f64) -> f64 {
    let r2 = r * r;
    r * (1.0 + r2 * (-1.0 / 6.0 + r2 * (1.0 / 120.0 + r2 * (-1.0 / 5040.0 + r2 * (1.0 / 362880.0 + r2 * (-1.0 / 39916800.0 + r2 * (1.0 / 6227020800.0 + r2 * (-1.0 / 1307674368000.0))))))))
}
#[rustfmt::skip]
fn cos_poly(r: f64) -> f64 {
    let r2 = r * r;
    1.0 + r2 * (-1.0 / 2.0 + r2 * (1.0 / 24.0 + r2 * (-1.0 / 720.0 + r2 * (1.0 / 40320.0 + r2 * (-1.0 / 3628800.0 + r2 * (1.0 / 479001600.0 + r2 * (-1.0 / 87178291200.0 + r2 / 20922789888000.0)))))))
}
fn quarter(x: f64) -> (f64, f64) {
    let k = jround(x / HALF_PI);
    let r = x - k * HP1 - k * HP2;
    (r, ((k % 4.0) + 4.0) % 4.0)
}
/// cad.ts dsin
pub fn dsin(x: f64) -> f64 {
    let (r, q) = quarter(x);
    if q == 0.0 { sin_poly(r) } else if q == 1.0 { cos_poly(r) } else if q == 2.0 { -sin_poly(r) } else { -cos_poly(r) }
}
/// cad.ts dcos
pub fn dcos(x: f64) -> f64 {
    let (r, q) = quarter(x);
    if q == 0.0 { cos_poly(r) } else if q == 1.0 { -sin_poly(r) } else if q == 2.0 { -cos_poly(r) } else { sin_poly(r) }
}
const TAN_PI_12: f64 = 0.2679491924311227;
pub const SQRT3: f64 = 1.7320508075688772;
fn atan_small(x: f64) -> f64 {
    let x2 = x * x;
    let (mut s, mut p) = (0.0, x);
    for n in 0..16 {
        s += (if n % 2 == 1 { -p } else { p }) / (2 * n + 1) as f64;
        p *= x2;
    }
    s
}
/// cad.ts datan
pub fn datan(x: f64) -> f64 {
    if x.is_nan() {
        return x;
    }
    if x < 0.0 {
        return -datan(-x);
    }
    if x > 1.0 {
        return HALF_PI - datan(1.0 / x);
    }
    if x > TAN_PI_12 {
        return PI / 6.0 + atan_small((x * SQRT3 - 1.0) / (x + SQRT3));
    }
    atan_small(x)
}
/// cad.ts datan2
pub fn datan2(y: f64, x: f64) -> f64 {
    if x > 0.0 {
        return datan(y / x);
    }
    if x < 0.0 {
        return if y >= 0.0 { datan(y / x) + PI } else { datan(y / x) - PI };
    }
    if y > 0.0 { HALF_PI } else if y < 0.0 { -HALF_PI } else { 0.0 }
}
pub type Pt = (f64, f64);
pub fn sq(a: Pt, b: Pt) -> f64 {
    (b.0 - a.0) * (b.0 - a.0) + (b.1 - a.1) * (b.1 - a.1)
}
pub fn qp(x: f64, y: f64) -> Pt {
    (snap_cad(x), snap_cad(y))
}
/// cad.ts push: p added unless within CAD_MIN_STEP of the last point (a NaN distance isn't far enough either)
pub fn push_pt(out: &mut Vec<Pt>, p: Pt) {
    match out.last() {
        Some(&l) if !(sq(l, p) >= CAD_MIN_STEP * CAD_MIN_STEP) => {}
        _ => out.push(p),
    }
}
/// cad.ts arcPoints: a circular arc from p to q with bulge b, p left out, q included
pub fn arc_points(p: Pt, q: Pt, b: f64) -> Vec<Pt> {
    let (dx, dy) = (q.0 - p.0, q.1 - p.1);
    let d = (dx * dx + dy * dy).sqrt();
    if b.abs() < 1e-6 || d < 1e-9 {
        return vec![q];
    }
    let th = 4.0 * datan(b);
    let c = d / 2.0;
    let s = c * b;
    let off = (s * s - c * c) / (2.0 * s);
    let (nx, ny) = (dy / d, -dx / d);
    let (cx, cy) = ((p.0 + q.0) / 2.0 + nx * off, (p.1 + q.1) / 2.0 + ny * off);
    let r = ((c * c + s * s) / (2.0 * s)).abs();
    let step = jmin(CAD_MAX_TURN, ((8.0 * CAD_TOL) / jmax(r, 0.05)).sqrt());
    let n = jmax(if th.abs() > 0.3 { 2.0 } else { 1.0 }, jmin(128.0, (th.abs() / step - 1e-9).ceil()));
    let (vx, vy) = (p.0 - cx, p.1 - cy);
    let mut out = vec![];
    let mut k = 1.0;
    while k < n {
        let a = (th * k) / n;
        let (co, si) = (dcos(a), dsin(a));
        out.push(qp(cx + vx * co - vy * si, cy + vx * si + vy * co));
        k += 1.0;
    }
    out.push(qp(q.0, q.1));
    out
}
/// cad.ts bezierPoints: a cubic Bézier from p, p left out
pub fn bezier_points(p: Pt, c1: Pt, c2: Pt, q: Pt) -> Vec<Pt> {
    let (ax, ay) = (p.0 - 2.0 * c1.0 + c2.0, p.1 - 2.0 * c1.1 + c2.1);
    let (bx, by) = (c1.0 - 2.0 * c2.0 + q.0, c1.1 - 2.0 * c2.1 + q.1);
    let l = jmax(ax * ax + ay * ay, bx * bx + by * by).sqrt();
    let mut legs: Vec<Pt> = vec![];
    for (u, v) in [(p, c1), (c1, c2), (c2, q)] {
        if sq(u, v) > 1e-12 {
            legs.push((v.0 - u.0, v.1 - u.1));
        }
    }
    let mut turn = 0.0;
    for i in 0..legs.len().saturating_sub(1) {
        let (a, b) = (legs[i], legs[i + 1]);
        turn += datan2(a.0 * b.1 - a.1 * b.0, a.0 * b.0 + a.1 * b.1).abs();
    }
    let n = jmax(1.0, jmin(96.0, (jmax(((3.0 * l) / (4.0 * CAD_TOL)).sqrt(), turn / CAD_MAX_TURN) - 1e-9).ceil()));
    let mut out = vec![];
    let mut k = 1.0;
    while k < n {
        let t = k / n;
        let u = 1.0 - t;
        let (w0, w1, w2, w3) = (u * u * u, 3.0 * u * u * t, 3.0 * u * t * t, t * t * t);
        out.push(qp(w0 * p.0 + w1 * c1.0 + w2 * c2.0 + w3 * q.0, w0 * p.1 + w1 * c1.1 + w2 * c2.1 + w3 * q.1));
        k += 1.0;
    }
    out.push(qp(q.0, q.1));
    out
}
/// a CAD path command (cad.ts PathCmd), cleaned
#[derive(Clone, Debug, PartialEq)]
pub enum Cmd {
    M(f64, f64),
    L(f64, f64),
    C(f64, f64, f64, f64, f64, f64),
    A(f64, f64, f64),
    Z,
}
impl Cmd {
    pub fn to_json(&self) -> Value {
        match *self {
            Cmd::M(x, y) => serde_json::json!(["M", jnum(x), jnum(y)]),
            Cmd::L(x, y) => serde_json::json!(["L", jnum(x), jnum(y)]),
            Cmd::C(a, b, c, d, e, f) => serde_json::json!(["C", jnum(a), jnum(b), jnum(c), jnum(d), jnum(e), jnum(f)]),
            Cmd::A(x, y, b) => serde_json::json!(["A", jnum(x), jnum(y), jnum(b)]),
            Cmd::Z => serde_json::json!(["Z"]),
        }
    }
}
/// a subpath as points (cad.ts flattenPath's Sub); ci: the command each edge came from, in the order cad.ts pushes
/// (and pops) a subpath's per-edge materials and trims, so `em[ci[i]]` is its em[i] (cad.rs)
pub struct Sub {
    pub pts: Vec<Pt>,
    pub closed: bool,
    pub ci: Vec<usize>,
}
/// cad.ts flattenPath (each edge's command index in place of its material and trim)
pub fn flatten_path(cmds: &[Cmd]) -> Vec<Sub> {
    let mut out: Vec<Sub> = vec![];
    let mut cur: Option<Sub> = None;
    let mut at: Pt = (0.0, 0.0);
    let mut total = 0usize;
    fn end(cur: &mut Option<Sub>, out: &mut Vec<Sub>) {
        if let Some(c) = cur.take() {
            if c.pts.len() > 1 {
                out.push(c);
            }
        }
    }
    let add = |cur: &mut Option<Sub>, total: &mut usize, at: Pt, pts: Vec<Pt>, ci: usize| {
        *total += pts.len();
        if *total > WORK_PTS {
            return;
        }
        let c = cur.get_or_insert_with(|| Sub { pts: vec![qp(at.0, at.1)], closed: false, ci: vec![] });
        for p in pts {
            let n = c.pts.len();
            push_pt(&mut c.pts, p);
            if c.pts.len() > n {
                c.ci.push(ci);
            }
        }
    };
    for (ci, c) in cmds.iter().enumerate() {
        match *c {
            Cmd::M(x, y) => {
                end(&mut cur, &mut out);
                at = (x, y);
                cur = Some(Sub { pts: vec![qp(x, y)], closed: false, ci: vec![] });
            }
            Cmd::L(x, y) => {
                add(&mut cur, &mut total, at, vec![qp(x, y)], ci);
                at = (x, y);
            }
            Cmd::C(a, b, c2, d, e, f) => {
                add(&mut cur, &mut total, at, bezier_points(at, (a, b), (c2, d), (e, f)), ci);
                at = (e, f);
            }
            Cmd::A(x, y, b) => {
                add(&mut cur, &mut total, at, arc_points(at, (x, y), b), ci);
                at = (x, y);
            }
            Cmd::Z => {
                if let Some(s) = cur.as_mut() {
                    /* the closing edge is the Z's; a point back on the start is dropped */
                    if s.pts.len() > 1 && sq(s.pts[0], *s.pts.last().unwrap()) < CAD_MIN_STEP * CAD_MIN_STEP {
                        s.pts.pop();
                        s.ci.pop();
                    }
                    s.ci.push(ci);
                    s.closed = s.pts.len() >= 3;
                    at = s.pts[0];
                    end(&mut cur, &mut out);
                }
            }
        }
    }
    end(&mut cur, &mut out);
    out
}
/// cad.ts fin: a finite number clamped, else nothing
fn fin(v: &Value, lo: f64, hi: f64) -> Option<f64> {
    v.as_f64().map(|n| jmax(lo, jmin(hi, n)))
}
/// cad.ts cleanCmd
fn clean_cmd(c: &Value) -> Option<Cmd> {
    let a = c.as_array()?;
    let n = |i: usize| a.get(i).and_then(|v| fin(v, -100.0, 1100.0));
    match a.first()?.as_str()? {
        "M" | "L" => {
            let (x, y) = (snap_cad(n(1)?), snap_cad(n(2)?));
            Some(if a[0] == "M" { Cmd::M(x, y) } else { Cmd::L(x, y) })
        }
        "C" => {
            let v: Vec<f64> = (1..=6).map(n).collect::<Option<Vec<f64>>>()?.into_iter().map(snap_cad).collect();
            Some(Cmd::C(v[0], v[1], v[2], v[3], v[4], v[5]))
        }
        "A" => {
            let (x, y) = (n(1)?, n(2)?);
            let b = a.get(3).and_then(|v| fin(v, -64.0, 64.0))?;
            Some(Cmd::A(snap_cad(x), snap_cad(y), snap_b(b)))
        }
        "Z" => Some(Cmd::Z),
        _ => None,
    }
}
/// cad.ts cleanPath
pub fn clean_path(v: &Value) -> Option<Vec<Cmd>> {
    let list = v.as_array()?;
    let mut out: Vec<Cmd> = vec![];
    for raw in list.iter().take(CAD_MAX_CMDS) {
        let c = clean_cmd(raw)?;
        let is_m = matches!(c, Cmd::M(..));
        if out.is_empty() && !is_m {
            return None;
        }
        if matches!(out.last(), Some(Cmd::Z)) && !is_m {
            return None;
        }
        if is_m && matches!(out.last(), Some(Cmd::M(..))) {
            out.pop();
        }
        out.push(c);
    }
    while matches!(out.last(), Some(Cmd::M(..))) {
        out.pop();
    }
    if out.len() >= 2 { Some(out) } else { None }
}

// ---------- reading the objects ----------

/// one object as the game reads it (objects.ts MapObject after cleanObject)
#[derive(Clone, Debug)]
pub struct MapObject {
    pub id: String,
    pub kind: &'static str,
    pub x: f64,
    pub y: f64,
    pub angle: f64,
    pub layer: i64,
    pub w: Option<f64>,
    pub h: Option<f64>,
    /// its params as cleanParams keeps them (a rail's or band's path as cleaned commands in `path`)
    pub params: Map<String, Value>,
    pub path: Option<Vec<Cmd>>,
}
impl MapObject {
    pub fn param(&self, k: &str) -> &Value {
        self.params.get(k).unwrap_or(&Value::Null)
    }
}
fn snap_pos(v: f64) -> f64 {
    jround(v * OBJ_GRID) / OBJ_GRID
}
fn snap_ang(a: f64) -> f64 {
    let r = jround((((a % 360.0) + 360.0) % 360.0) * 100.0) / 100.0;
    if r >= 360.0 { 0.0 } else { r }
}
/// JavaScript's \s (and String.prototype.trim's set)
fn js_space(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// cleanParams' sign text: spaces folded, controls and bidi marks out, trimmed, SIGN_MAX UTF-16 units
fn clean_sign(s: &str) -> String {
    let mut folded = String::new();
    let mut in_space = false;
    for c in s.chars() {
        if js_space(c) {
            if !in_space {
                folded.push(' ');
            }
            in_space = true;
        } else {
            folded.push(c);
            in_space = false;
        }
    }
    let kept: String = folded.chars().filter(|&c| !matches!(c, '\u{0}'..='\u{1f}' | '\u{7f}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}')).collect();
    let t = kept.trim_matches(js_space);
    let mut out = String::new();
    let mut n = 0;
    for c in t.chars() {
        n += c.len_utf16();
        if n > SIGN_MAX {
            break;
        }
        out.push(c);
    }
    out
}
/// traps.ts cleanTrapOpt less `dir` (cleanTrapParams: a hazard object's settings; SPIKE_SWITCH_LIVE on)
pub fn clean_trap_params(o: &Map<String, Value>) -> Map<String, Value> {
    let mut e = Map::new();
    let g = |k: &str| o.get(k).unwrap_or(&Value::Null);
    let secs = |v: &Value, lo: f64, hi: f64| v.as_f64().map(|v| jround(jmax(lo, jmin(hi, v)) * 20.0) / 20.0);
    if let Some(m) = g("mode").as_str().filter(|m| ["on", "timed", "wired", "spin", "switch", "triggered", "hit"].contains(m)) {
        e.insert("mode".into(), Value::String(m.into()));
    }
    for k in ["on", "phase", "warn", "slam", "back"] {
        if let Some(v) = secs(g(k), 0.0, 30.0) {
            e.insert(k.into(), jnum(v));
        }
    }
    if let Some(off) = g("off").as_f64() {
        e.insert("off".into(), jnum(if off < 0.0 { -1.0 } else { secs(g("off"), 0.0, 30.0).unwrap() }));
    }
    if let Some(v) = secs(g("regrow"), 0.0, 30.0) {
        e.insert("regrow".into(), jnum(v));
    }
    if let Some(v) = g("spin").as_f64() {
        e.insert("spin".into(), jnum(jround(jmax(-720.0, jmin(720.0, v)))));
    }
    if let Some(t) = g("team").as_f64().filter(|t| [1.0, 2.0, 3.0, 4.0].contains(t)) {
        e.insert("team".into(), jnum(t));
    }
    if let Some(c) = g("col").as_f64().filter(|c| *c == 1.0 || *c == 2.0) {
        e.insert("col".into(), jnum(c));
    }
    if g("inv") == &Value::Bool(true) {
        e.insert("inv".into(), Value::Bool(true));
    }
    if let Some(v) = g("r").as_f64() {
        e.insert("r".into(), jnum(jround(jmax(0.0, jmin(8.0, v)) * 64.0) / 64.0));
    }
    if let Some(v) = g("size").as_f64() {
        e.insert("size".into(), jnum(jround(jmax(0.2, jmin(1.5, v)) * 64.0) / 64.0));
    }
    if let Some(v) = g("len").as_f64() {
        let n = if v.fract() == 0.0 && (1.0..=8.0).contains(&v) { v } else { jround(jmax(0.25, jmin(8.0, v)) * 4.0) / 4.0 };
        e.insert("len".into(), jnum(n));
    }
    // (brittle: a crumbling tile played as a brittle platform on a gravity map, traps.rs, feat grav-brittle)
    for k in ["carrier", "single", "brittle"] {
        if g(k) == &Value::Bool(true) {
            e.insert(k.into(), Value::Bool(true));
        }
    }
    if let Some(t) = g("track").as_str().filter(|s| (1..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric())) {
        e.insert("track".into(), Value::String(t.into()));
    }
    if let Some(v) = g("at").as_f64() {
        e.insert("at".into(), jnum(jround(jmax(0.0, jmin(1.0, v)) * 1000.0) / 1000.0));
    }
    for k in ["rev", "pop"] {
        if g(k) == &Value::Bool(true) {
            e.insert(k.into(), Value::Bool(true));
        }
    }
    if let Some(v) = g("spd").as_f64() {
        e.insert("spd".into(), jnum(jround(jmax(0.25, jmin(10.0, v)) * 100.0) / 100.0));
    }
    e
}
/// tiltSwitch.ts cleanTiltParams
pub fn clean_tilt_params(q: &Map<String, Value>) -> Map<String, Value> {
    let mut out = Map::new();
    let g = |k: &str| q.get(k).unwrap_or(&Value::Null);
    if let Some(k) = g("k").as_f64() {
        let s = [0.5, 1.0, 1.5, 2.0].iter().fold(1.0, |b: f64, &v| if (v - k).abs() < (b - k).abs() { v } else { b });
        if s != 1.0 {
            out.insert("k".into(), jnum(s));
        }
    }
    if let Some(v) = g("secs").as_f64() {
        let v = jmax(0.0, jmin(30.0, jround(v)));
        if v != 6.0 {
            out.insert("secs".into(), jnum(v));
        }
    }
    if let Some(v) = g("cd").as_f64() {
        let v = jmax(0.0, jmin(30.0, jround(v)));
        if v != 2.0 {
            out.insert("cd".into(), jnum(v));
        }
    }
    if let Some(w) = g("way").as_str().filter(|w| *w == "cycle" || *w == "roll") {
        out.insert("way".into(), Value::String(w.into()));
    }
    out
}
/// a number as JSON writes it (a whole one without a fraction, -0 as 0, as JavaScript's JSON.stringify has it)
pub fn jnum(v: f64) -> Value {
    if v.fract() == 0.0 && v.abs() < 9007199254740992.0 {
        Value::from(v as i64)
    } else {
        serde_json::json!(v)
    }
}
/// objects.ts cleanParams (the hazards' and tilt switches' kept as given: see the top)
fn clean_params(kind: &str, p: &Value) -> (Map<String, Value>, Option<Vec<Cmd>>) {
    let mut out = Map::new();
    let mut path = None;
    let Some(q) = p.as_object() else { return (out, None) };
    let get = |k: &str| q.get(k).unwrap_or(&Value::Null);
    let num = |out: &mut Map<String, Value>, k: &str, list: &[f64], dflt: f64| {
        if let Some(v) = num_of(get(k)) {
            let v = snap_preset(list, v);
            if v != dflt {
                out.insert(k.into(), jnum(v));
            }
        }
    };
    let team = |n: &Value, most: f64| n.as_f64().filter(|t| *t >= 1.0 && *t <= most && t.fract() == 0.0);
    match kind {
        "conveyor" => {
            num(&mut out, "speed", &CONVEYOR_SPEEDS, 1.0);
            if let Some(t) = team(get("team"), 4.0) {
                out.insert("team".into(), serde_json::json!(t as i64));
            }
        }
        "boost" => {
            if let Some(t) = team(get("team"), 2.0) {
                out.insert("team".into(), serde_json::json!(t as i64));
            }
            if get("aim") == &Value::Bool(true) {
                out.insert("aim".into(), Value::Bool(true));
            }
        }
        "ball" => {
            if let Some(t) = team(get("team"), 2.0) {
                out.insert("team".into(), serde_json::json!(t as i64));
            }
        }
        "spring" => num(&mut out, "k", &SPRING, 1.0),
        "fan" => num(&mut out, "k", &FAN_PUSHES, 1.0),
        "bumper" => num(&mut out, "k", &BUMPER_KICKS, 1.0),
        "blackhole" | "whitehole" => {
            if let Some(k) = num_of(get("k")).filter(|k| *k != 1.0) {
                out.insert("k".into(), jnum(jround(jmax(0.25, jmin(3.0, k)) * 100.0) / 100.0));
            }
            if let Some(r) = num_of(get("r")) {
                let s = snap_preset(&HOLE_RADII, r);
                if s != 3.5 {
                    out.insert("r".into(), jnum(s));
                }
            }
        }
        "portal" => {
            if let Some(to) = get("to").as_str().filter(|s| (1..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric())) {
                out.insert("to".into(), Value::String(to.into()));
            }
        }
        "kicker" => {
            if get("flip") == &Value::Bool(true) {
                out.insert("flip".into(), Value::Bool(true));
            }
        }
        "rail" | "band" => {
            if kind == "rail" {
                num(&mut out, "k", &RAIL_K, 0.04);
            } else {
                num(&mut out, "k", &BAND_STIFF, 1.0);
            }
            if kind == "rail" && get("post") == &Value::Bool(true) {
                out.insert("post".into(), Value::Bool(true));
            }
            if kind == "band" {
                if let Some(s) = get("side").as_f64().filter(|s| *s == 1.0 || *s == -1.0) {
                    out.insert("side".into(), serde_json::json!(s as i64));
                }
            }
            let cleaned = get("path").as_array().filter(|a| a.len() <= RAIL_MAX_CMDS).and_then(|_| clean_path(get("path")));
            if let Some(cmds) = cleaned {
                let one = matches!(cmds[0], Cmd::M(..)) && !cmds.iter().enumerate().any(|(i, c)| (i > 0 && matches!(c, Cmd::M(..))) || matches!(c, Cmd::Z));
                if one {
                    let n = flatten_path(&cmds).first().map_or(0, |s| s.pts.len());
                    if (2..=RAIL_MAX_PTS).contains(&n) {
                        out.insert("path".into(), Value::Array(cmds.iter().map(Cmd::to_json).collect()));
                        path = Some(cmds);
                    }
                }
            }
        }
        "magnet" => num(&mut out, "k", &MAGNET, 1.0),
        "block" => {
            if let Some(m) = get("mat").as_str().filter(|m| ["rubber", "cushion", "sticky", "slick", "ice", "metal"].contains(m)) {
                out.insert("mat".into(), Value::String(m.into()));
            }
            if let Some(m) = get("mov").as_f64().filter(|m| *m == 1.0 || *m == 2.0 || *m == 3.0) {
                out.insert("mov".into(), serde_json::json!(m as i64));
            }
        }
        "lowg" => num(&mut out, "k", &LOWG, 0.35),
        "water" => num(&mut out, "k", &DEPTH, 1.0),
        "sign" => {
            if let Some(t) = get("text").as_str() {
                let t = clean_sign(t);
                if !t.is_empty() {
                    out.insert("text".into(), Value::String(t));
                }
            }
        }
        "powerup" => {
            if let Some(a) = get("pick").as_array() {
                let mut list: Vec<Value> = vec![];
                for k in a {
                    if let Some(s) = k.as_str().filter(|s| POWERUPS.contains(s)) {
                        if !list.iter().any(|x| x.as_str() == Some(s)) {
                            list.push(Value::String(s.into()));
                        }
                    }
                }
                if !list.is_empty() {
                    out.insert("pick".into(), Value::Array(list));
                }
            }
        }
        "item" => {
            if let Some(it) = get("it").as_str().filter(|s| ["dash", "blink", "hover", "bomb", "mine", "tilt"].contains(s)) {
                out.insert("it".into(), Value::String(it.into()));
            }
            if let Some(n) = num_of(get("n")) {
                let n = jmax(0.0, jmin(9.0, jround(n)));
                if n != 3.0 {
                    out.insert("n".into(), serde_json::json!(n as i64));
                }
            }
            if let Some(re) = num_of(get("re")) {
                let re = jmax(0.0, jmin(30.0, jround(re)));
                if re != 10.0 {
                    out.insert("re".into(), serde_json::json!(re as i64));
                }
            }
        }
        "laser" | "trap" | "saw" | "crusher" | "platform" | "mfloor" => out = clean_trap_params(q),
        "tilt" => out = clean_tilt_params(q),
        _ => {}
    }
    (out, path)
}
/// the map's size as objects.ts reads it: rows, and the longest row in UTF-16 units
pub fn map_size(def: &Value) -> (f64, f64) {
    let rows = def["tiles"].as_array().cloned().unwrap_or_default();
    let w = rows.iter().map(|r| r.as_str().map_or(0, js_len)).max().unwrap_or(0);
    (w as f64, rows.len() as f64)
}
/// objects.ts cleanObject
pub fn clean_object(v: &Value, w: f64, h: f64, layers: i64) -> Option<MapObject> {
    let o = v.as_object()?;
    let sp = spec(o.get("kind")?.as_str()?)?;
    let (x, y) = (o.get("x")?.as_f64()?, o.get("y")?.as_f64()?);
    if x < 0.0 || y < 0.0 || x > w || y > h {
        return None;
    }
    let id = o.get("id").and_then(|v| v.as_str()).filter(|s| (1..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or("").to_string();
    let angle = if sp.turn { o.get("angle").and_then(|a| a.as_f64()).map_or(0.0, snap_ang) } else { 0.0 };
    let mut out = MapObject { id, kind: sp.kind, x: snap_pos(x), y: snap_pos(y), angle, layer: 0, w: None, h: None, params: Map::new(), path: None };
    if let Some(l) = o.get("layer").and_then(|l| l.as_f64()).filter(|l| l.fract() == 0.0 && *l > 0.0) {
        if l > layers.min(MAX_LAYERS - 1) as f64 {
            return None;
        }
        out.layer = l as i64;
    }
    if let Some(s) = sp.size {
        let cl = |n: Option<&Value>, lo: f64, hi: f64, d: f64| n.and_then(|n| n.as_f64()).map_or(d, |n| jmax(lo, jmin(hi, snap_pos(n))));
        let ww = if s.fix_w { s.w } else { cl(o.get("w"), s.lo.0, s.hi.0, s.w) };
        let hh = cl(o.get("h"), s.lo.1, s.hi.1, s.h);
        if ww != s.w {
            out.w = Some(ww);
        }
        if hh != s.h {
            out.h = Some(hh);
        }
    }
    let (params, path) = clean_params(sp.kind, o.get("params").unwrap_or(&Value::Null));
    out.params = params;
    out.path = path;
    Some(out)
}

/// an object resolved (objects.ts RObj): its frame (u along its arrow), size, layer, strength; a rail's or band's
/// points (railPoints) already worked out
#[derive(Clone, Debug)]
pub struct RObj {
    pub i: usize,
    pub o: MapObject,
    pub kind: &'static str,
    pub x: f64,
    pub y: f64,
    pub ux: f64,
    pub uy: f64,
    pub w: f64,
    pub h: f64,
    pub l: i64,
    pub k: f64,
    pub pts: Vec<Pt>,
}
fn tidy(v: f64) -> f64 {
    jround(v * 1e12) / 1e12
}
/// objects.ts frameOf
pub fn frame_of(angle: f64) -> (f64, f64) {
    let a = angle * (PI / 180.0);
    (tidy(dcos(a)), tidy(dsin(a)))
}
/// objects.ts resolveObj (with railPoints for a rail or band)
pub fn resolve_obj(o: &MapObject, i: usize) -> RObj {
    let sp = spec(o.kind).unwrap();
    let (ux, uy) = frame_of(o.angle);
    let num = |k: &str, d: f64| o.params.get(k).and_then(|v| v.as_f64()).unwrap_or(d);
    let k = match o.kind {
        "conveyor" => num("speed", 1.0),
        "lowg" => num("k", 0.35),
        "flip" => -1.0,
        "rail" => num("k", 0.04),
        _ => num("k", 1.0),
    };
    let w = o.w.or(sp.size.map(|s| s.w)).unwrap_or(1.0);
    let h = o.h.or(sp.size.map(|s| s.h)).unwrap_or(1.0);
    let mut r = RObj { i, o: o.clone(), kind: o.kind, x: o.x, y: o.y, ux, uy, w, h, l: o.layer, k, pts: vec![] };
    if o.kind == "rail" || o.kind == "band" {
        r.pts = rail_points(&r);
    }
    r
}
/// objects.ts railPoints: a rail's or band's line on the map, snapped to the CAD grid, no zero-length steps
fn rail_points(r: &RObj) -> Vec<Pt> {
    let pts: Vec<Pt> = match &r.o.path {
        Some(path) => {
            let raw = flatten_path(path).into_iter().next().map_or(vec![], |s| s.pts);
            raw.into_iter().map(|(a, b)| (snap_cad(r.x + r.ux * a - r.uy * b), snap_cad(r.y + r.uy * a + r.ux * b))).collect()
        }
        None => vec![(r.x, r.y), (snap_cad(r.x + r.ux * r.w), snap_cad(r.y + r.uy * r.w))],
    };
    let mut out: Vec<Pt> = vec![];
    for p in pts {
        match out.last() {
            Some(l) if (p.0 - l.0).abs() + (p.1 - l.1).abs() <= 1e-6 => {}
            _ => out.push(p),
        }
    }
    out
}
impl RObj {
    /// objects.ts objBox: where its effect is in its own frame, [a0, a1, b0, b1]
    pub fn bx(&self) -> [f64; 4] {
        match self.kind {
            "fan" => [-0.5, self.w - 0.5, -self.h / 2.0, self.h / 2.0],
            "spring" => [-0.5, 0.5, -0.45, 0.45],
            "kicker" => [-0.5, 0.5, -0.5, 0.5],
            "gate" => [-0.05, 0.05, -self.h / 2.0, self.h / 2.0],
            "rail" | "band" => [0.0, self.w, -0.08, 0.08],
            "conveyor" | "magnet" | "block" | "anvil" | "lowg" | "flip" | "water" => [-self.w / 2.0, self.w / 2.0, -self.h / 2.0, self.h / 2.0],
            _ => {
                let s = jmax(spec(self.kind).unwrap().r, 0.3);
                [-s, s, -s, s]
            }
        }
    }
    /// objects.ts objAt
    pub fn at(&self, a: f64, b: f64) -> Pt {
        (self.x + self.ux * a - self.uy * b, self.y + self.uy * a + self.ux * b)
    }
    /// objects.ts objLocal
    pub fn local(&self, x: f64, y: f64) -> Pt {
        let (dx, dy) = (x - self.x, y - self.y);
        (dx * self.ux + dy * self.uy, -dx * self.uy + dy * self.ux)
    }
    /// objects.ts objCorners, clockwise
    pub fn corners(&self, pad: f64) -> [Pt; 4] {
        let [a0, a1, b0, b1] = self.bx();
        [self.at(a0 - pad, b0 - pad), self.at(a1 + pad, b0 - pad), self.at(a1 + pad, b1 + pad), self.at(a0 - pad, b1 + pad)]
    }
    /// objects.ts inObj
    pub fn contains(&self, x: f64, y: f64) -> bool {
        let (dx, dy) = (x - self.x, y - self.y);
        let (a, b) = (dx * self.ux + dy * self.uy, -dx * self.uy + dy * self.ux);
        let bx = self.bx();
        a >= bx[0] && a <= bx[1] && b >= bx[2] && b <= bx[3]
    }
}

/// the per-map index (objects.ts ObjIndex): every list holds indices into `list`, in map order
#[derive(Default, Debug)]
pub struct ObjIndex {
    pub w: i64,
    pub h: i64,
    pub list: Vec<RObj>,
    pub conv: Vec<usize>,
    pub wind: Vec<usize>,
    pub spring: Vec<usize>,
    pub zone: Vec<usize>,
    pub kick: Vec<usize>,
    pub magnet: Vec<usize>,
    pub block: Vec<usize>,
    pub gate: Vec<usize>,
    pub cannon: Vec<usize>,
    pub sign: Vec<usize>,
    pub rail: Vec<usize>,
    pub water: Vec<usize>,
    /// elastic bands (shared/stretch.ts)
    pub band: Vec<usize>,
    /// the area objects (and rails and bands) touching each cell, by layer * w * h + y * w + x, in the order Node's
    /// Map met the keys (`cell_keys`)
    pub cells: HashMap<i64, Vec<usize>>,
    pub cell_keys: Vec<i64>,
}

/// why the index can't be read as Node reads it
pub type Refused = &'static str;

/// movable.ts movablesOf's objects: the ids of the first MOVABLE_MAX movable blocks and anvils, in map order (cad.rs
/// movables_of, drawn shapes counted first: a map's movable drawn shapes push its blocks past the cap sooner)
fn movable_ids(def: &Value) -> Result<Vec<String>, Refused> {
    let m = crate::cad::movables_of(def);
    // (String(o.id): an id that isn't a string never matches a cleaned one, which always is)
    Ok(m.objs.iter().filter_map(|v| v.as_str().map(String::from)).collect())
}

/// objects.ts readObjects
pub fn read_objects(def: &Value) -> Vec<MapObject> {
    let Some(raw) = def["objects"].as_array().filter(|a| !a.is_empty()) else { return vec![] };
    let (w, h) = map_size(def);
    let layers = def["layers"].as_array().map_or(0, |a| a.len() as i64);
    let mut out: Vec<MapObject> = vec![];
    let mut ids: Vec<String> = vec![];
    let (mut rail_pts, mut balls) = (0usize, 0usize);
    for v in raw {
        if out.len() >= OBJ_MAX {
            break;
        }
        let Some(mut o) = clean_object(v, w, h, layers) else { continue };
        if o.kind == "ball" {
            balls += 1;
            if balls > MAP_BALL_MAX {
                continue;
            }
        }
        if o.kind == "rail" || o.kind == "band" {
            let n = resolve_obj(&o, 0).pts.len();
            if rail_pts + n > RAIL_MAP_PTS {
                continue;
            }
            rail_pts += n;
        }
        if o.id.is_empty() || ids.contains(&o.id) {
            let mut n = out.len();
            while ids.contains(&format!("o{n}")) {
                n += 1;
            }
            o.id = format!("o{n}");
        }
        ids.push(o.id.clone());
        out.push(o);
    }
    out
}

/// objects.ts buildObjIndex: None for a map without objects
pub fn build_obj_index(def: &Value) -> Result<Option<ObjIndex>, Refused> {
    let objs = read_objects(def);
    if objs.is_empty() {
        return Ok(None);
    }
    let movable = movable_ids(def)?;
    let (w, h) = map_size(def);
    let (w, h) = (w as i64, h as i64);
    let mut ix = ObjIndex { w, h, ..Default::default() };
    let file = |ix: &mut ObjIndex, k: i64, i: usize| match ix.cells.get_mut(&k) {
        Some(l) => l.push(i),
        None => {
            ix.cells.insert(k, vec![i]);
            ix.cell_keys.push(k);
        }
    };
    for (i, o) in objs.iter().enumerate() {
        let r = resolve_obj(o, i);
        match r.kind {
            "conveyor" => ix.conv.push(i),
            "fan" => ix.wind.push(i),
            "spring" => ix.spring.push(i),
            "lowg" | "flip" => ix.zone.push(i),
            "kicker" => ix.kick.push(i),
            "magnet" => ix.magnet.push(i),
            "gate" => ix.gate.push(i),
            "cannon" => ix.cannon.push(i),
            "rail" => ix.rail.push(i),
            "sign" => ix.sign.push(i),
            "water" => ix.water.push(i),
            "band" => ix.band.push(i),
            _ => {}
        }
        if r.kind == "block" && !movable.contains(&o.id) {
            ix.block.push(i);
        }
        let (fw, fh) = (w as f64, h as f64);
        if r.kind == "rail" || r.kind == "band" {
            let rr = if r.kind == "rail" { 1.5 } else if truthy(r.o.param("side")) { BAND_REACH_ONE } else { BAND_REACH_TWO };
            let mut add: Vec<i64> = vec![];
            for k in 0..r.pts.len().saturating_sub(1) {
                let ((ax, ay), (bx, by)) = (r.pts[k], r.pts[k + 1]);
                let y0 = jmax(0.0, (jmin(ay, by) - rr).floor());
                let y1 = jmin(fh - 1.0, (jmax(ay, by) + rr).floor());
                let x0 = jmax(0.0, (jmin(ax, bx) - rr).floor());
                let x1 = jmin(fw - 1.0, (jmax(ax, bx) + rr).floor());
                let mut y = y0;
                while y <= y1 {
                    let mut x = x0;
                    while x <= x1 {
                        let key = r.l * w * h + y as i64 * w + x as i64;
                        if !add.contains(&key) {
                            add.push(key);
                        }
                        x += 1.0;
                    }
                    y += 1.0;
                }
            }
            for key in add {
                file(&mut ix, key, i);
            }
            ix.list.push(r);
            continue;
        }
        if matches!(r.kind, "conveyor" | "fan" | "spring" | "lowg" | "flip" | "kicker" | "magnet" | "water") {
            let pts = r.corners(if r.kind == "magnet" { MAGNET_REACH + 0.5 } else { 0.02 });
            let (mut xmin, mut xmax, mut ymin, mut ymax) = (pts[0].0, pts[0].0, pts[0].1, pts[0].1);
            for p in &pts[1..] {
                xmin = jmin(xmin, p.0);
                xmax = jmax(xmax, p.0);
                ymin = jmin(ymin, p.1);
                ymax = jmax(ymax, p.1);
            }
            let (x0, x1) = (jmax(0.0, xmin.floor()), jmin(fw - 1.0, xmax.floor()));
            let (y0, y1) = (jmax(0.0, ymin.floor()), jmin(fh - 1.0, ymax.floor()));
            let mut y = y0;
            while y <= y1 {
                let mut x = x0;
                while x <= x1 {
                    file(&mut ix, r.l * w * h + y as i64 * w + x as i64, i);
                    x += 1.0;
                }
                y += 1.0;
            }
        }
        ix.list.push(r);
    }
    Ok(Some(ix))
}

impl ObjIndex {
    /// objects.ts objsNear: the area objects near (x, y) on layer l, in map order
    pub fn near(&self, x: f64, y: f64, l: i64) -> Option<&Vec<usize>> {
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= self.w as f64 || cy >= self.h as f64 {
            return None;
        }
        self.cells.get(&(l * self.w * self.h + cy as i64 * self.w + cx as i64))
    }
    /// objects.ts objFeatures: the features objects add, in map order: (object, type, team, extra fields)
    pub fn features(&self) -> Vec<(usize, &'static str, i64, Value)> {
        let mut out = vec![];
        for r in &self.list {
            let p = &r.o.params;
            let k = p.get("k").and_then(|v| v.as_f64()).unwrap_or(1.0);
            let mut hr = Map::new();
            if let Some(v) = p.get("r").filter(|v| v.is_number()) {
                hr.insert("holeR".into(), v.clone());
            }
            match r.kind {
                "spike" => out.push((r.i, "spike", 0, serde_json::json!({}))),
                "blackhole" => {
                    let mut e = Map::new();
                    e.insert("hole".into(), Value::Bool(true));
                    e.insert("holeK".into(), jnum(k));
                    e.extend(hr);
                    out.push((r.i, "spike", 0, Value::Object(e)));
                }
                "whitehole" => {
                    let mut e = Map::new();
                    e.insert("holeK".into(), jnum(k));
                    e.insert("holePush".into(), Value::Bool(true));
                    e.extend(hr);
                    out.push((r.i, "whitehole", 0, Value::Object(e)));
                }
                "bumper" => out.push((r.i, "bumper", 0, if k == 1.0 { serde_json::json!({}) } else { serde_json::json!({ "kick": jnum(k) }) })),
                "boost" => {
                    let t = p.get("team").and_then(|t| t.as_i64()).filter(|t| *t == 1 || *t == 2).unwrap_or(0);
                    let e = if p.get("aim").map_or(false, truthy) { serde_json::json!({ "dir": [jnum(r.ux), jnum(r.uy)] }) } else { serde_json::json!({}) };
                    out.push((r.i, "boost", t, e));
                }
                "powerup" => {
                    let e = match p.get("pick").and_then(|v| v.as_array()).filter(|a| !a.is_empty()) {
                        Some(a) => serde_json::json!({ "pick": a }),
                        None => serde_json::json!({}),
                    };
                    out.push((r.i, "powerup", 0, e));
                }
                "portal" => out.push((r.i, "portal", 0, serde_json::json!({}))),
                _ => {}
            }
        }
        out
    }
    /// objects.ts objPortalPairs: portal objects paired by params.to, the first pairing of each winning
    pub fn portal_pairs(&self) -> Vec<(usize, usize)> {
        let mut by_id: HashMap<&str, usize> = HashMap::new();
        for r in self.list.iter().filter(|r| r.kind == "portal") {
            // (new Map(entries): a later portal with the same id wins; ids are unique after readObjects anyway)
            by_id.insert(r.o.id.as_str(), r.i);
        }
        let mut taken: Vec<usize> = vec![];
        let mut out = vec![];
        for r in &self.list {
            if r.kind != "portal" || taken.contains(&r.i) {
                continue;
            }
            let Some(j) = r.o.param("to").as_str().and_then(|to| by_id.get(to).copied()) else { continue };
            if j == r.i || taken.contains(&j) {
                continue;
            }
            taken.push(r.i);
            taken.push(j);
            out.push((r.i, j));
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn reads_and_files() {
        let def = json!({ "tiles": ["##########", "#........#", "#........#", "#........#", "##########"], "objects": [
            { "id": "a", "kind": "conveyor", "x": 2.3, "y": 2, "angle": 90.004, "w": 2, "params": { "speed": 1.8, "team": 2 } },
            { "id": "a", "kind": "band", "x": 1, "y": 1, "angle": 0, "w": 3, "params": { "side": 1, "k": 1.4 } },
            { "kind": "portal", "x": 3, "y": 3, "params": { "to": "p2" } },
            { "id": "p2", "kind": "portal", "x": 6, "y": 3 },
            { "id": "zz", "kind": "nope", "x": 1, "y": 1 },
            { "id": "out", "kind": "spike", "x": 11, "y": 1 },
            { "id": "b", "kind": "block", "x": 5, "y": 2, "params": { "mov": 2 } },
            { "id": "c", "kind": "block", "x": 7, "y": 2, "params": { "mat": "ice" } }
        ] });
        let ix = build_obj_index(&def).unwrap().unwrap();
        let ids: Vec<&str> = ix.list.iter().map(|r| r.o.id.as_str()).collect();
        assert_eq!(ids, ["a", "o1", "o2", "p2", "b", "c"]);
        assert_eq!(ix.list[0].angle_check(), 90.0);
        assert_eq!((ix.list[0].ux, ix.list[0].uy), (0.0, 1.0));
        assert_eq!(ix.list[0].k, 1.75);
        assert_eq!(ix.conv, [0]);
        assert_eq!(ix.band, [1]);
        assert_eq!(ix.list[1].pts, vec![(1.0, 1.0), (4.0, 1.0)]);
        assert_eq!(ix.list[1].k, 1.5);
        assert_eq!(ix.block, [5]);
        assert_eq!(ix.portal_pairs(), vec![(2, 3)]);
        assert!(ix.near(4.5, 1.2, 0).map_or(false, |l| l.contains(&1)));
        // (a movable drawn shape counts first: 40 of them leave block b past the cap, a wall like c)
        let mut d2 = def.clone();
        d2["drawn"] = json!([{ "mov": 2, "pts": [[1, 1], [3, 1], [3, 3]], "closed": true }]);
        assert_eq!(build_obj_index(&d2).unwrap().unwrap().block, [5]);
        d2["drawn"] = Value::Array(vec![json!({ "mov": 2, "pts": [[1, 1], [3, 1], [3, 3]], "closed": true }); crate::cad::MOVABLE_MAX]);
        assert_eq!(build_obj_index(&d2).unwrap().unwrap().block, [4, 5]);
        // (a band drawn as a path: an arc, flattened to the CAD grid)
        let rows = vec!["#".repeat(20); 20];
        let arc = json!({ "tiles": rows, "objects": [{ "id": "q", "kind": "band", "x": 5, "y": 5, "angle": 30, "params": { "path": [["M", 0, 0], ["A", 4, 0, 0.5]] } }] });
        let ix = build_obj_index(&arc).unwrap().unwrap();
        assert!(ix.list[0].pts.len() > 3 && ix.list[0].pts.iter().all(|p| (p.0 * 1024.0).fract() == 0.0));
        assert_eq!(dsin(0.0), 0.0);
        assert_eq!(dcos(PI), -1.0);
    }
    impl RObj {
        fn angle_check(&self) -> f64 {
            self.o.angle
        }
    }
}

/// TB_OBJIX_DUMP=<file> (tools/objix-dump.ts): each map's index as Node built it, one JSON line per map, every number
/// as its bits; the Rust index must be the same, field for field
#[cfg(test)]
mod dump {
    use super::*;
    fn bits(v: &Value) -> f64 {
        f64::from_bits(u64::from_str_radix(v.as_str().unwrap(), 16).unwrap())
    }
    fn same(a: f64, b: &Value) -> bool {
        a.to_bits() == bits(b).to_bits()
    }
    #[test]
    fn objix_dump() {
        let Ok(path) = std::env::var("TB_OBJIX_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad) = (0, 0);
        for line in text.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            n += 1;
            let name = case["name"].as_str().unwrap_or("?").to_string();
            let mut why: Vec<String> = vec![];
            match (build_obj_index(&case["def"]), &case["ix"]) {
                (Err(e), want) => {
                    if !want["refused"].as_bool().unwrap_or(false) {
                        why.push(format!("refused: {e}"));
                    }
                }
                (Ok(None), want) => {
                    if !want.is_null() {
                        why.push("no index".into());
                    }
                }
                (Ok(Some(ix)), want) => {
                    if want.is_null() || want["refused"].as_bool().unwrap_or(false) {
                        why.push("an index Node hasn't".into());
                    } else {
                        let list = want["list"].as_array().unwrap();
                        if list.len() != ix.list.len() {
                            why.push(format!("{} objects, Node {}", ix.list.len(), list.len()));
                        }
                        for (r, o) in ix.list.iter().zip(list) {
                            let f = [("x", r.x), ("y", r.y), ("ux", r.ux), ("uy", r.uy), ("w", r.w), ("h", r.h), ("k", r.k)];
                            for (k, v) in f {
                                if !same(v, &o[k]) {
                                    why.push(format!("object {} {k} {v:e} Node {:e}", r.i, bits(&o[k])));
                                }
                            }
                            if r.o.id != o["id"].as_str().unwrap() || r.kind != o["kind"].as_str().unwrap() || r.l != o["l"].as_i64().unwrap() {
                                why.push(format!("object {} id/kind/layer {} {} {}", r.i, r.o.id, r.kind, r.l));
                            }
                            if Value::Object(r.o.params.clone()) != o["params"] {
                                why.push(format!("object {} params {} Node {}", r.i, Value::Object(r.o.params.clone()), o["params"]));
                            }
                            let pts = o["pts"].as_array().cloned().unwrap_or_default();
                            if pts.len() != r.pts.len() || r.pts.iter().zip(&pts).any(|(p, q)| !same(p.0, &q[0]) || !same(p.1, &q[1])) {
                                why.push(format!("object {} points ({} Node {})", r.i, r.pts.len(), pts.len()));
                            }
                        }
                        for (k, l) in [("conv", &ix.conv), ("wind", &ix.wind), ("spring", &ix.spring), ("zone", &ix.zone), ("kick", &ix.kick), ("magnet", &ix.magnet), ("block", &ix.block), ("gate", &ix.gate), ("cannon", &ix.cannon), ("sign", &ix.sign), ("rail", &ix.rail), ("water", &ix.water), ("band", &ix.band)] {
                            if serde_json::json!(l) != want[k] {
                                why.push(format!("list {k} {:?} Node {}", l, want[k]));
                            }
                        }
                        let cells: Vec<Value> = ix.cell_keys.iter().map(|k| serde_json::json!([k, ix.cells[k]])).collect();
                        if Value::Array(cells) != want["cells"] {
                            why.push("cells".into());
                        }
                        let feats: Vec<Value> = ix.features().into_iter().map(|(i, t, team, e)| serde_json::json!([i, t, team, e])).collect();
                        if Value::Array(feats) != want["feats"] {
                            why.push("features".into());
                        }
                        let pairs: Vec<Value> = ix.portal_pairs().into_iter().map(|(a, b)| serde_json::json!([a, b])).collect();
                        if Value::Array(pairs) != want["pairs"] {
                            why.push("portal pairs".into());
                        }
                    }
                }
            }
            if !why.is_empty() {
                if bad < 8 {
                    warn_line!("{name}: {}", why.iter().take(4).cloned().collect::<Vec<_>>().join("; "));
                }
                bad += 1;
            }
        }
        warn_line!("objix dump: {} of {n} maps the same", n - bad);
        assert_eq!(bad, 0);
    }
}
