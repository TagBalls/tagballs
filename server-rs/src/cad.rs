//! shared/cad.ts's drawn walls (MapDef.drawn, each entry a CadNode) resolved to flat walls exactly as the TypeScript
//! does, with wallShapes.ts's drawn-wall checks and cells and movable.ts's choice of movable shapes: cleanCad (with
//! wallShapes.ts cleanStyle for styles and trims), paths, every primitive, boolean and plain groups, every modifier,
//! Clipper (clipper.rs) driven as cad.ts drives clipper-lib, the size and shape checks, the cells under a wall and the
//! deadly-edge index. Only + - * / and sqrt, cad.ts's own dsin, dcos, datan and datan2 (objects.rs) and Clipper's
//! integer booleans, so every point is the same bits. `cad_dump` (tools/cad-dump.ts) checks it against Node.
//!
//! What it takes: a node as cleanCad keeps it (`clean_cad`). wallShapes.ts resolveDrawn, cadBudget and movable.ts
//! resolve the map's raw entry where this resolves its cleaned copy: the same thing for every map the server holds
//! (cleanDrawn stores cleaned nodes, cleanCad gives them back unchanged), not for hand-made JSON that was never cleaned.
//! A legacy wall ({ pts }) is kept as given, its mat only when it names a material and its style only when a string.
//! The cache (a speed-up only) and the editor-only fields (name, text, nt, lock, hide) are left out.
//! Where cad.ts would throw (a Clipper error, a coordinate past Clipper's loRange of 46341 tiles, where clipper-lib
//! switches to Int128 and clipper.rs doesn't) the shape resolves to no walls, as cad.ts's try/catch does; and where
//! clipper-lib would loop forever (an open line with a point repeated back to back, from a legacy wall's own points or
//! a simplify that keeps both ends of a line that comes back to its start) this gives no walls instead of hanging.
//! Clipper's points are doubles (clipper.rs IntPoint), as clipper-lib's are: a -0 (Math.round of a tiny negative on
//! the way in, Clipper's Round on the way out) and a NaN (a fillet on a spike that turns right back divides 0 by 0, in
//! cad.ts too) go through as they do in Node. `cad_dump` counts a difference in the sign of a zero apart.
#![allow(dead_code)]
use crate::clipper::{self, dtan, ClipType, Clipper, ClipperOffset, EndType, IntPoint, JoinType, PolyFillType, PolyNode, PolyType};
use crate::objects::{arc_points, bezier_points, clean_path, datan, datan2, dcos, dsin, flatten_path, jround, push_pt, qp, snap_b, snap_cad, sq, truthy, Cmd, Pt};
use crate::objects::{CAD_GRID, CAD_MAX_PTS, CAD_MIN_STEP, CAD_TOL, HALF_PI, PI, SQRT3, WORK_PTS};
use serde_json::{json, Value};
use std::collections::HashMap;

pub const CAD_MAP_PTS: usize = 4000;
pub const CAD_MAX_NODES: usize = 400;
pub const CAD_MAX_DEPTH: usize = 6;
pub const CAD_MIN_AREA: f64 = 0.02;
pub const CAD_MIN_WIDTH: f64 = 0.03;
pub const CAD_GAP: f64 = 0.95;
/// wallShapes.ts DRAWN_MAX_PTS, DRAWN_MAX, DRAWN_MIN_SEG
pub const DRAWN_MAX_PTS: usize = 64;
pub const DRAWN_MAX: usize = 100;
pub const DRAWN_MIN_SEG: f64 = 0.1;
/// movable.ts MOVABLE_MAX
pub const MOVABLE_MAX: usize = 40;
const RAD: f64 = PI / 180.0;
const MIN_TURN_COS: f64 = 0.9396926207859084;
const KAPPA: f64 = 0.5522847498307936;

// ---------- JavaScript's numbers ----------

/// Math.max(a, b)
fn mx(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a > b {
        a
    } else if b > a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        b
    } else {
        a
    }
}
/// Math.min(a, b)
fn mn(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        f64::NAN
    } else if a < b {
        a
    } else if b < a {
        b
    } else if a == 0.0 && a.is_sign_negative() {
        a
    } else {
        b
    }
}
fn mn3(a: f64, b: f64, c: f64) -> f64 {
    mn(mn(a, b), c)
}
/// Math.sign
fn sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v
    }
}
/// a number's truthiness
fn tr(v: f64) -> bool {
    v != 0.0 && !v.is_nan()
}
fn snap_deg(v: f64) -> f64 {
    jround(v * 100.0) / 100.0
}
/// JavaScript's white space and line terminators (String.prototype.trim)
fn js_ws(c: char) -> bool {
    matches!(c, '\t' | '\n' | '\u{b}' | '\u{c}' | '\r' | ' ' | '\u{a0}' | '\u{1680}' | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}' | '\u{205f}' | '\u{3000}' | '\u{feff}')
}
/// Number(string)
pub fn js_str_num(s: &str) -> f64 {
    let t = s.trim_matches(js_ws);
    if t.is_empty() {
        return 0.0;
    }
    for (p, radix) in [("0x", 16), ("0X", 16), ("0o", 8), ("0O", 8), ("0b", 2), ("0B", 2)] {
        if let Some(d) = t.strip_prefix(p) {
            if d.is_empty() || !d.chars().all(|c| c.is_digit(radix)) {
                return f64::NAN;
            }
            return d.chars().fold(0.0, |a, c| a * radix as f64 + c.to_digit(radix).unwrap() as f64);
        }
    }
    let body = t.strip_prefix(['+', '-']).unwrap_or(t);
    if body == "Infinity" {
        return if t.starts_with('-') { f64::NEG_INFINITY } else { f64::INFINITY };
    }
    /* digits [. digits] [e [sign] digits], at least one digit before the exponent */
    let b = body.as_bytes();
    let mut i = 0;
    let mut digits = 0;
    while i < b.len() && b[i].is_ascii_digit() {
        i += 1;
        digits += 1;
    }
    if i < b.len() && b[i] == b'.' {
        i += 1;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
            digits += 1;
        }
    }
    if digits == 0 {
        return f64::NAN;
    }
    if i < b.len() && (b[i] == b'e' || b[i] == b'E') {
        i += 1;
        if i < b.len() && (b[i] == b'+' || b[i] == b'-') {
            i += 1;
        }
        let s0 = i;
        while i < b.len() && b[i].is_ascii_digit() {
            i += 1;
        }
        if i == s0 {
            return f64::NAN;
        }
    }
    if i != b.len() {
        return f64::NAN;
    }
    t.parse::<f64>().unwrap_or(f64::NAN)
}
/// Number(v) of a JSON value
pub fn js_num(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => js_str_num(s),
        /* an array goes through its string: [] is 0, [x] is x's, more is NaN */
        Value::Array(a) => match a.len() {
            0 => 0.0,
            1 => match &a[0] {
                Value::Number(n) => {
                    let x = n.as_f64().unwrap_or(f64::NAN);
                    if x == 0.0 {
                        0.0
                    } else {
                        x
                    }
                }
                Value::Bool(_) | Value::Object(_) => f64::NAN,
                other => js_num(other),
            },
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}
/// cad.ts fin: a number clamped, or nothing
fn fin(v: &Value, lo: f64, hi: f64) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite()).map(|n| mx(lo, mn(hi, n)))
}

// ---------- the data ----------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mat {
    Rubber,
    Cushion,
    Sticky,
    Slick,
    Ice,
    Metal,
    Bouncy,
}
/// cad.ts CAD_MATS, in order
pub const CAD_MATS: [Mat; 7] = [Mat::Rubber, Mat::Cushion, Mat::Sticky, Mat::Slick, Mat::Ice, Mat::Metal, Mat::Bouncy];
impl Mat {
    pub fn as_str(self) -> &'static str {
        match self {
            Mat::Rubber => "rubber",
            Mat::Cushion => "cushion",
            Mat::Sticky => "sticky",
            Mat::Slick => "slick",
            Mat::Ice => "ice",
            Mat::Metal => "metal",
            Mat::Bouncy => "bouncy",
        }
    }
    pub fn parse(v: &Value) -> Option<Mat> {
        let s = v.as_str()?;
        CAD_MATS.iter().copied().find(|m| m.as_str() == s)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PrimKind {
    Rect,
    Circle,
    Ellipse,
    Ngon,
    Star,
    Ring,
    Capsule,
    Arcband,
    Tri,
    Spiral,
    Arc,
    Scurve,
    Wave,
    Zigzag,
    Qpipe,
    Funnel,
    Chevron,
    Cross,
    Lwall,
    Twall,
    Tear,
    Heart,
    Bolt,
    Hexes,
    Gear,
    Arrow,
    Gapring,
}
use PrimKind as K;
const KIND_NAMES: [(PrimKind, &str); 27] = [
    (K::Rect, "rect"),
    (K::Circle, "circle"),
    (K::Ellipse, "ellipse"),
    (K::Ngon, "ngon"),
    (K::Star, "star"),
    (K::Ring, "ring"),
    (K::Capsule, "capsule"),
    (K::Arcband, "arcband"),
    (K::Tri, "tri"),
    (K::Spiral, "spiral"),
    (K::Arc, "arc"),
    (K::Scurve, "scurve"),
    (K::Wave, "wave"),
    (K::Zigzag, "zigzag"),
    (K::Qpipe, "qpipe"),
    (K::Funnel, "funnel"),
    (K::Chevron, "chevron"),
    (K::Cross, "cross"),
    (K::Lwall, "lwall"),
    (K::Twall, "twall"),
    (K::Tear, "tear"),
    (K::Heart, "heart"),
    (K::Bolt, "bolt"),
    (K::Hexes, "hexes"),
    (K::Gear, "gear"),
    (K::Arrow, "arrow"),
    (K::Gapring, "gapring"),
];
impl PrimKind {
    pub fn as_str(self) -> &'static str {
        KIND_NAMES.iter().find(|k| k.0 == self).unwrap().1
    }
    pub fn parse(s: &str) -> Option<PrimKind> {
        KIND_NAMES.iter().find(|k| k.1 == s).map(|k| k.0)
    }
}
/// cad.ts NZ_KINDS: kinds whose parts overlap and join
fn nz_kind(k: PrimKind) -> bool {
    matches!(k, K::Zigzag | K::Chevron | K::Cross | K::Lwall | K::Twall | K::Hexes)
}

/// a primitive's number fields (cad.ts Prim, cc apart)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Key {
    W,
    H,
    R,
    N,
    Ir,
    T,
    A,
    Cr,
    Rot,
    S,
    E,
    G,
}
const KEY_NAMES: [(Key, &str); 12] = [
    (Key::W, "w"),
    (Key::H, "h"),
    (Key::R, "r"),
    (Key::N, "n"),
    (Key::Ir, "ir"),
    (Key::T, "t"),
    (Key::A, "a"),
    (Key::Cr, "cr"),
    (Key::Rot, "rot"),
    (Key::S, "s"),
    (Key::E, "e"),
    (Key::G, "g"),
];
/// cad.ts PRIM_DEFAULTS
fn prim_default(k: PrimKind, key: Key) -> Option<f64> {
    use Key::*;
    let d: &[(Key, f64)] = match k {
        K::Rect => &[(W, 4.0), (H, 2.0), (Cr, 0.0)],
        K::Circle => &[(R, 1.5)],
        K::Ellipse => &[(W, 4.0), (H, 2.5)],
        K::Ngon => &[(N, 6.0), (R, 1.5), (Cr, 0.0)],
        K::Star => &[(N, 5.0), (R, 2.0), (Ir, 0.45), (Cr, 0.0)],
        K::Ring => &[(R, 2.5), (T, 0.6)],
        K::Capsule => &[(W, 4.0), (H, 1.0)],
        K::Arcband => &[(R, 3.0), (T, 0.6), (A, 120.0)],
        K::Tri => &[(R, 1.6), (Cr, 0.35)],
        K::Spiral => &[(R, 4.0), (Ir, 0.15), (N, 2.0), (T, 0.5)],
        K::Arc => &[(R, 2.5), (T, 0.5), (S, 180.0), (A, 180.0), (E, 0.0)],
        K::Scurve => &[(W, 6.0), (H, 3.0), (T, 0.5), (E, 0.0)],
        K::Wave => &[(W, 8.0), (H, 1.5), (N, 4.0), (T, 0.4), (E, 0.0)],
        K::Zigzag => &[(W, 8.0), (H, 2.0), (N, 4.0), (T, 0.4)],
        K::Qpipe => &[(W, 1.5), (H, 3.0), (R, 1.0), (T, 0.5)],
        K::Funnel => &[(W, 6.0), (H, 4.0), (G, 1.5), (T, 0.4)],
        K::Chevron => &[(W, 4.0), (H, 2.5), (T, 0.5)],
        K::Cross => &[(W, 4.0), (H, 4.0), (T, 0.6)],
        K::Lwall => &[(W, 4.0), (H, 4.0), (T, 0.6)],
        K::Twall => &[(W, 5.0), (H, 3.0), (T, 0.6)],
        K::Tear => &[(R, 1.2), (H, 4.0)],
        K::Heart => &[(W, 4.0), (H, 3.6)],
        K::Bolt => &[(W, 3.0), (H, 5.0), (Cr, 0.0)],
        K::Hexes => &[(R, 1.0), (N, 1.0), (G, 0.3), (Cr, 0.0)],
        K::Gear => &[(R, 2.5), (N, 10.0), (Ir, 0.75), (G, 0.0)],
        K::Arrow => &[(W, 5.0), (H, 2.5), (T, 1.0), (Cr, 0.0)],
        K::Gapring => &[(R, 3.0), (T, 0.5), (N, 4.0), (G, 1.5), (E, 1.0)],
    };
    d.iter().find(|e| e.0 == key).map(|e| e.1)
}

/// cad.ts Prim (cleaned): its kind, centre, the number fields it sets and its corner radii
#[derive(Clone, Debug, PartialEq)]
pub struct Prim {
    pub k: PrimKind,
    pub x: f64,
    pub y: f64,
    pub f: [Option<f64>; 12],
    pub cc: Option<Vec<f64>>,
}
impl Prim {
    pub fn get(&self, key: Key) -> Option<f64> {
        self.f[key as usize]
    }
    /// cad.ts primVal: the field, else the kind's default, else 0
    pub fn val(&self, key: Key) -> f64 {
        match self.get(key) {
            Some(v) if v.is_finite() => v,
            _ => prim_default(self.k, key).unwrap_or(0.0),
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Axis {
    X,
    Y,
    XY,
    R,
}
/// cad.ts Mod (cleaned)
#[derive(Clone, Debug, PartialEq)]
pub enum Mod {
    Offset { d: f64 },
    Outline { t: f64 },
    Fillet { r: f64, per: Vec<(f64, f64)>, fit: bool, sq: bool },
    Chamfer { d: f64 },
    Smooth { n: f64 },
    Simplify { e: f64 },
    Mirror { ax: Axis },
    Array { n: f64, dx: f64, dy: f64 },
    Radial { n: f64, cx: f64, cy: f64, a: Option<f64> },
}
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Op {
    Union,
    Sub,
    And,
    Xor,
    Clip,
}
/// cad.ts CadNode as cleanCad keeps it (editor-only fields left out)
#[derive(Clone, Debug, PartialEq, Default)]
pub struct CadNode {
    pub pts: Option<Vec<Pt>>,
    pub closed: bool,
    pub path: Option<Vec<Cmd>>,
    /// per-command material (None: the shape's own) and trim (looks only)
    pub em: Option<Vec<Option<Mat>>>,
    pub et: Option<Vec<Option<String>>>,
    pub nz: bool,
    pub prim: Option<Prim>,
    pub kids: Option<Vec<CadNode>>,
    pub op: Option<Op>,
    pub mods: Vec<Mod>,
    pub mat: Option<Mat>,
    pub style: Option<String>,
    /// 1 or -1, 0 none
    pub ow: i8,
    pub deadly: bool,
    pub ghost: bool,
    /// 1, 2 or 3 (top level only), 0 none
    pub mov: u8,
}

/// cad.ts FlatWall: a closed wall (pts its outside, holes inside) or an open line
#[derive(Clone, Debug, PartialEq, Default)]
pub struct FlatWall {
    pub pts: Vec<Pt>,
    pub closed: bool,
    pub holes: Option<Vec<Vec<Pt>>>,
    pub mat: Option<Mat>,
    pub style: Option<String>,
    /// per-edge material along pts (edge i from pts[i]), when a path set some
    pub em: Option<Vec<Option<Mat>>>,
    pub et: Option<Vec<Option<String>>>,
    /// 1 or -1, 0 none (lines only)
    pub ow: i8,
    pub deadly: bool,
    pub ghost: bool,
    /// from a CAD node (not an old drawn wall), and which top-level entry
    pub cad: bool,
    pub src: Option<usize>,
}
impl FlatWall {
    /// the wall as cad.ts's object would be as JSON, every number through `num`
    pub fn to_json(&self, num: &dyn Fn(f64) -> Value) -> Value {
        let ring = |r: &Vec<Pt>| Value::Array(r.iter().map(|p| json!([num(p.0), num(p.1)])).collect());
        let mut o = serde_json::Map::new();
        o.insert("pts".into(), ring(&self.pts));
        if self.closed {
            o.insert("closed".into(), json!(true));
        }
        if let Some(h) = &self.holes {
            o.insert("holes".into(), Value::Array(h.iter().map(ring).collect()));
        }
        if let Some(m) = self.mat {
            o.insert("mat".into(), json!(m.as_str()));
        }
        if let Some(s) = &self.style {
            o.insert("style".into(), json!(s));
        }
        if let Some(em) = &self.em {
            o.insert("em".into(), Value::Array(em.iter().map(|m| m.map_or(json!(0), |m| json!(m.as_str()))).collect()));
        }
        if let Some(et) = &self.et {
            o.insert("et".into(), Value::Array(et.iter().map(|m| m.as_ref().map_or(json!(0), |m| json!(m))).collect()));
        }
        if self.ow != 0 {
            o.insert("ow".into(), json!(self.ow));
        }
        if self.deadly {
            o.insert("deadly".into(), json!(true));
        }
        if self.ghost {
            o.insert("ghost".into(), json!(true));
        }
        if self.cad {
            o.insert("cad".into(), json!(true));
        }
        if let Some(s) = self.src {
            o.insert("src".into(), json!(s));
        }
        Value::Object(o)
    }
}

// ---------- wall styles (wallShapes.ts parseTrim, trimStr, parseStyle, styleStr, cleanStyle) ----------

const TEX_IDS: [&str; 8] = ["brick", "stone", "metal", "hedge", "ice", "wood", "slab", "marble"];
const TRIM_IDS: [&str; 13] = ["bevel", "rivets", "stripe", "neon", "rail", "hazard", "moss", "brickcap", "glow", "rope", "studs", "pipe", "gold"];
const WALL_SIDES: [char; 5] = ['n', 'e', 's', 'w', 'd'];
#[derive(Clone, Debug, PartialEq)]
struct TrimSpec {
    id: &'static str,
    w: Option<f64>,
    c: Option<String>,
    on: Option<char>,
}
fn parse_trim(v: &str) -> Option<TrimSpec> {
    let mut parts = v.split(':');
    let id = parts.next().unwrap_or("");
    let (w, c, on) = (parts.next(), parts.next(), parts.next());
    let id = *TRIM_IDS.iter().find(|t| **t == id)?;
    let mut o = TrimSpec { id, w: None, c: None, on: None };
    if let Some(w) = w.filter(|w| !w.is_empty()) {
        let n = js_str_num(w);
        if n.is_finite() && n >= 0.02 && n <= 0.6 {
            o.w = Some(jround(n * 100.0) / 100.0);
        }
    }
    if let Some(c) = c.filter(|c| !c.is_empty()) {
        let hex = c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit());
        if hex || c == "t" {
            o.c = Some(c.to_ascii_lowercase());
        }
    }
    if let Some(on) = on {
        if on.len() == 1 && "oinsew".contains(on) {
            o.on = on.chars().next();
        }
    }
    Some(o)
}
fn trim_str(t: Option<&TrimSpec>) -> Option<String> {
    let t = t?;
    let mut parts = vec![t.id.to_string(), t.w.map_or(String::new(), |w| format!("{w}")), t.c.clone().unwrap_or_default(), t.on.map_or(String::new(), |c| c.to_string())];
    while parts.len() > 1 && parts.last().unwrap().is_empty() {
        parts.pop();
    }
    Some(parts.join(":"))
}
struct Style {
    tex: Option<&'static str>,
    spec: Option<TrimSpec>,
    /// each side's trim (None: '-'), in the order they were last set
    edges: Option<HashMap<char, Option<TrimSpec>>>,
}
fn parse_style(v: &Value) -> Style {
    let mut out = Style { tex: None, spec: None, edges: None };
    let Some(v) = v.as_str() else { return out };
    let mut sides = v.split('|');
    let main = sides.next().unwrap_or("");
    let mut ab = main.split('+');
    let a = ab.next().unwrap_or("");
    let b = ab.next().unwrap_or("");
    out.spec = parse_trim(b);
    out.tex = TEX_IDS.iter().copied().find(|t| *t == a);
    for sd in sides {
        let mut ch = sd.chars();
        let (Some(k), Some('=')) = (ch.next(), ch.next()) else { continue };
        if !"neswd".contains(k) {
            continue;
        }
        let rest = &sd[2..];
        if rest.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
            continue;
        }
        let t = if rest == "-" { None } else { parse_trim(rest) };
        if t.is_none() && rest != "-" {
            continue;
        }
        out.edges.get_or_insert_with(HashMap::new).insert(k, t);
    }
    out
}
fn style_str(tex: Option<&str>, trim: Option<String>, edges: &Option<HashMap<char, Option<TrimSpec>>>) -> Option<String> {
    let t = trim_str(parse_trim(trim.as_deref().unwrap_or("")).as_ref());
    let mut e = String::new();
    for sd in WALL_SIDES {
        let Some(x) = edges.as_ref().and_then(|m| m.get(&sd)) else { continue };
        let ts = match x {
            None => Some("-".to_string()),
            Some(x) => trim_str(Some(x)),
        };
        if let Some(ts) = ts.filter(|s| !s.is_empty()) {
            e += &format!("|{sd}={ts}");
        }
    }
    let t = t.filter(|s| !s.is_empty());
    let tex = tex.filter(|s| !s.is_empty());
    let head = if tex.is_some() || t.is_some() {
        format!("{}{}", tex.filter(|x| TEX_IDS.contains(x)).unwrap_or(""), t.map_or(String::new(), |t| format!("+{t}")))
    } else {
        String::new()
    };
    if !head.is_empty() || !e.is_empty() {
        Some(head + &e)
    } else {
        None
    }
}
/// wallShapes.ts cleanStyle
pub fn clean_style(v: &Value) -> Option<String> {
    let s = parse_style(v);
    style_str(s.tex, trim_str(s.spec.as_ref()), &s.edges)
}

// ---------- cleaning (cad.ts cleanCad: what the server keeps) ----------

fn cleanc(v: &Value) -> Option<f64> {
    fin(v, -100.0, 1100.0)
}
fn clean_prim(v: &Value) -> Option<Prim> {
    let r = v.as_object()?;
    let k = PrimKind::parse(r.get("k")?.as_str()?)?;
    let x = cleanc(r.get("x")?)?;
    let y = cleanc(r.get("y")?)?;
    let mut p = Prim { k, x: snap_cad(x), y: snap_cad(y), f: [None; 12], cc: None };
    let g = |key: &str| r.get(key).unwrap_or(&Value::Null);
    let mut set = |key: Key, lo: f64, hi: f64, snap: &dyn Fn(f64) -> f64| {
        let name = KEY_NAMES[key as usize].1;
        if let Some(n) = fin(g(name), lo, hi) {
            p.f[key as usize] = Some(snap(n));
        }
    };
    set(Key::W, 0.1, 500.0, &snap_cad);
    set(Key::H, 0.1, 500.0, &snap_cad);
    set(Key::R, 0.05, 250.0, &snap_cad);
    set(Key::T, 0.0, 50.0, &snap_cad);
    set(Key::Cr, 0.0, 100.0, &snap_cad);
    set(Key::Ir, 0.05, 0.95, &snap_b);
    set(Key::A, 1.0, if k == K::Arc { 360.0 } else { 359.0 }, &snap_deg);
    set(Key::Rot, -360.0, 360.0, &snap_deg);
    let (nlo, nhi) = match k {
        K::Spiral => (0.25, 8.0),
        K::Wave | K::Zigzag => (1.0, 32.0),
        K::Hexes => (0.0, 3.0),
        K::Gapring => (1.0, 16.0),
        K::Gear => (4.0, 48.0),
        _ => (3.0, 64.0),
    };
    if k == K::Spiral {
        set(Key::N, nlo, nhi, &|n| jround(n * 100.0) / 100.0);
    } else {
        set(Key::N, nlo, nhi, &jround);
    }
    set(Key::S, -360.0, 360.0, &snap_deg);
    set(Key::G, 0.0, 100.0, &snap_cad);
    set(Key::E, 0.0, 1.0, &jround);
    if p.f[Key::E as usize] == Some(0.0) {
        p.f[Key::E as usize] = None;
    }
    if let Some(cc) = r.get("cc").and_then(|v| v.as_array()) {
        let cc: Vec<f64> = cc.iter().take(128).map(|v| snap_cad(fin(v, 0.0, 100.0).unwrap_or(0.0))).collect();
        if !cc.is_empty() {
            p.cc = Some(cc);
        }
    }
    Some(p)
}
fn clean_mod(v: &Value) -> Option<Mod> {
    let m = v.as_object()?;
    let g = |k: &str| m.get(k).unwrap_or(&Value::Null);
    let d = |k: &str, lo: f64, hi: f64| fin(g(k), lo, hi).map(snap_cad);
    match g("k").as_str()? {
        "offset" => Some(Mod::Offset { d: d("d", -20.0, 20.0)? }),
        "outline" => Some(Mod::Outline { t: d("t", 0.05, 20.0)? }),
        "fillet" => {
            let r = d("r", 0.0, 50.0)?;
            let mut per = vec![];
            if let Some(list) = g("per").as_array() {
                for q in list.iter().take(128) {
                    let Some(q) = q.as_array() else { continue };
                    let i = q.first().and_then(|v| v.as_f64());
                    let Some(i) = i.filter(|i| i.is_finite() && i.fract() == 0.0 && *i >= 0.0 && *i < 4096.0) else { continue };
                    let q1 = q.get(1).unwrap_or(&Value::Null);
                    if fin(q1, 0.0, 50.0).is_some() {
                        per.push((i, snap_cad(q1.as_f64().unwrap())));
                    }
                }
            }
            Some(Mod::Fillet { r, per, fit: truthy(g("fit")), sq: truthy(g("sq")) })
        }
        "chamfer" => Some(Mod::Chamfer { d: d("d", 0.01, 50.0)? }),
        "smooth" => Some(Mod::Smooth { n: jround(fin(g("n"), 1.0, 4.0)?) }),
        "simplify" => Some(Mod::Simplify { e: d("e", 0.005, 2.0)? }),
        "mirror" => Some(Mod::Mirror {
            ax: match g("ax").as_str()? {
                "x" => Axis::X,
                "y" => Axis::Y,
                "xy" => Axis::XY,
                "r" => Axis::R,
                _ => return None,
            },
        }),
        "array" => {
            let (n, dx, dy) = (fin(g("n"), 1.0, 64.0), d("dx", -500.0, 500.0), d("dy", -500.0, 500.0));
            Some(Mod::Array { n: jround(n?), dx: dx?, dy: dy? })
        }
        "radial" => {
            let (n, cx, cy, a) = (fin(g("n"), 1.0, 64.0), cleanc(g("cx")), cleanc(g("cy")), fin(g("a"), 1.0, 360.0));
            Some(Mod::Radial { n: jround(n?), cx: snap_cad(cx?), cy: snap_cad(cy?), a: a.filter(|a| *a < 360.0).map(snap_deg) })
        }
        _ => None,
    }
}
/// cad.ts cleanCad: a node as the server keeps it, or None. `budget` counts nodes across a map (start it at 0).
pub fn clean_cad(raw: &Value, budget: &mut usize, depth: usize) -> Option<CadNode> {
    /* (an array is an object to JavaScript: it uses up a node, then has no shape) */
    if !matches!(raw, Value::Object(_) | Value::Array(_)) || depth > CAD_MAX_DEPTH {
        return None;
    }
    *budget += 1;
    if *budget > CAD_MAX_NODES {
        return None;
    }
    let r = raw.as_object()?;
    let g = |k: &str| r.get(k).unwrap_or(&Value::Null);
    let mut o = CadNode::default();
    if let Some(list) = g("pts").as_array() {
        let mut pts = vec![];
        for p in list.iter().take(65) {
            let a = p.as_array()?;
            let n = |i: usize| a.get(i).map_or(f64::NAN, js_num);
            let q = (jround(n(0) * 256.0) / 256.0, jround(n(1) * 256.0) / 256.0);
            if !q.0.is_finite() || !q.1.is_finite() {
                return None;
            }
            pts.push(q);
        }
        o.pts = Some(pts);
        o.closed = truthy(g("closed"));
    } else if let Some(pv) = r.get("path") {
        let p = clean_path(pv)?;
        if let Some(em) = g("em").as_array() {
            let em: Vec<Option<Mat>> = (0..p.len()).map(|i| em.get(i).and_then(Mat::parse)).collect();
            if em.iter().any(|m| m.is_some()) {
                o.em = Some(em);
            }
        }
        if let Some(et) = g("et").as_array() {
            let et: Vec<Option<String>> = (0..p.len())
                .map(|i| match et.get(i) {
                    Some(Value::String(v)) if v == "-" => Some("-".to_string()),
                    Some(Value::String(v)) => clean_style(&Value::String(format!("+{v}"))).and_then(|c| c.strip_prefix('+').map(|s| s.to_string())),
                    _ => None,
                })
                .collect();
            /* (an empty trim is 0 to JavaScript) */
            let et: Vec<Option<String>> = et.into_iter().map(|t| t.filter(|s| !s.is_empty())).collect();
            if et.iter().any(|m| m.is_some()) {
                o.et = Some(et);
            }
        }
        o.nz = truthy(g("nz"));
        o.path = Some(p);
    } else if let Some(pv) = r.get("prim") {
        o.prim = Some(clean_prim(pv)?);
    } else if let Some(list) = g("kids").as_array() {
        let kids: Vec<CadNode> = list.iter().take(64).map(|k| clean_cad(k, budget, depth + 1)).collect::<Vec<_>>().into_iter().flatten().collect();
        if kids.is_empty() {
            return None;
        }
        o.op = match g("op").as_str() {
            Some("union") => Some(Op::Union),
            Some("sub") => Some(Op::Sub),
            Some("and") => Some(Op::And),
            Some("xor") => Some(Op::Xor),
            Some("clip") if kids.len() >= 2 => Some(Op::Clip),
            _ => None,
        };
        o.kids = Some(kids);
    } else {
        return None;
    }
    if let Some(list) = g("mods").as_array() {
        o.mods = list.iter().take(8).filter_map(clean_mod).collect();
    }
    o.mat = Mat::parse(g("mat"));
    o.style = clean_style(g("style"));
    o.ow = match g("ow").as_f64() {
        Some(v) if v == 1.0 => 1,
        Some(v) if v == -1.0 => -1,
        _ => 0,
    };
    o.deadly = truthy(g("deadly"));
    o.ghost = truthy(g("ghost"));
    if depth == 0 {
        if let Some(m) = g("mov").as_f64().filter(|m| *m == 1.0 || *m == 2.0 || *m == 3.0) {
            o.mov = m as u8;
        }
    }
    Some(o)
}
/// a primitive as cleanCad writes it
fn prim_json(p: &Prim) -> Value {
    let mut o = serde_json::Map::new();
    o.insert("k".into(), json!(p.k.as_str()));
    o.insert("x".into(), json!(p.x));
    o.insert("y".into(), json!(p.y));
    for (k, name) in KEY_NAMES {
        if let Some(v) = p.get(k) {
            o.insert(name.into(), json!(v));
        }
    }
    if let Some(cc) = &p.cc {
        o.insert("cc".into(), json!(cc));
    }
    Value::Object(o)
}
fn mod_json(m: &Mod) -> Value {
    match m {
        Mod::Offset { d } => json!({ "k": "offset", "d": d }),
        Mod::Outline { t } => json!({ "k": "outline", "t": t }),
        Mod::Fillet { r, per, fit, sq } => {
            let mut o = json!({ "k": "fillet", "r": r });
            if !per.is_empty() {
                o["per"] = json!(per.iter().map(|(i, r)| json!([i, r])).collect::<Vec<_>>());
            }
            if *fit {
                o["fit"] = json!(1);
            }
            if *sq {
                o["sq"] = json!(1);
            }
            o
        }
        Mod::Chamfer { d } => json!({ "k": "chamfer", "d": d }),
        Mod::Smooth { n } => json!({ "k": "smooth", "n": n }),
        Mod::Simplify { e } => json!({ "k": "simplify", "e": e }),
        Mod::Mirror { ax } => json!({ "k": "mirror", "ax": match ax { Axis::X => "x", Axis::Y => "y", Axis::XY => "xy", Axis::R => "r" } }),
        Mod::Array { n, dx, dy } => json!({ "k": "array", "n": n, "dx": dx, "dy": dy }),
        Mod::Radial { n, cx, cy, a } => {
            let mut o = json!({ "k": "radial", "n": n, "cx": cx, "cy": cy });
            if let Some(a) = a {
                o["a"] = json!(a);
            }
            o
        }
    }
}
impl CadNode {
    /// the node as cleanCad's object would be as JSON (editor-only fields left out)
    pub fn to_json(&self) -> Value {
        let mut o = serde_json::Map::new();
        if let Some(pts) = &self.pts {
            o.insert("pts".into(), json!(pts.iter().map(|p| json!([p.0, p.1])).collect::<Vec<_>>()));
            if self.closed {
                o.insert("closed".into(), json!(true));
            }
        }
        if let Some(path) = &self.path {
            o.insert("path".into(), Value::Array(path.iter().map(|c| c.to_json()).collect()));
            if let Some(em) = &self.em {
                o.insert("em".into(), Value::Array(em.iter().map(|m| m.map_or(json!(0), |m| json!(m.as_str()))).collect()));
            }
            if let Some(et) = &self.et {
                o.insert("et".into(), Value::Array(et.iter().map(|m| m.as_ref().map_or(json!(0), |m| json!(m))).collect()));
            }
            if self.nz {
                o.insert("nz".into(), json!(1));
            }
        }
        if let Some(p) = &self.prim {
            o.insert("prim".into(), prim_json(p));
        }
        if let Some(kids) = &self.kids {
            o.insert("kids".into(), Value::Array(kids.iter().map(|k| k.to_json()).collect()));
            if let Some(op) = self.op {
                o.insert("op".into(), json!(match op { Op::Union => "union", Op::Sub => "sub", Op::And => "and", Op::Xor => "xor", Op::Clip => "clip" }));
            }
        }
        if !self.mods.is_empty() {
            o.insert("mods".into(), Value::Array(self.mods.iter().map(mod_json).collect()));
        }
        if let Some(m) = self.mat {
            o.insert("mat".into(), json!(m.as_str()));
        }
        if let Some(s) = &self.style {
            o.insert("style".into(), json!(s));
        }
        if self.ow != 0 {
            o.insert("ow".into(), json!(self.ow));
        }
        if self.deadly {
            o.insert("deadly".into(), json!(1));
        }
        if self.ghost {
            o.insert("ghost".into(), json!(1));
        }
        if self.mov != 0 {
            o.insert("mov".into(), json!(self.mov));
        }
        Value::Object(o)
    }
}
/// cad.ts nodeCount
pub fn node_count(n: &CadNode) -> usize {
    1 + n.kids.as_ref().map_or(0, |k| k.iter().map(node_count).sum())
}
/// cad.ts isLegacy: an old drawn wall, left as it was
pub fn is_legacy(n: &CadNode) -> bool {
    n.pts.is_some() && n.mods.is_empty() && n.ow == 0 && !n.deadly && !n.ghost
}
/// cad.ts isCad
pub fn is_cad(n: &CadNode) -> bool {
    !is_legacy(n)
}
/// cad.ts isCad of a raw entry (JavaScript truthiness of each field)
pub fn is_cad_raw(v: &Value) -> bool {
    let mods = match &v["mods"] {
        Value::Array(a) => !a.is_empty(),
        Value::String(s) => !s.is_empty(),
        Value::Object(o) => o.get("length").map_or(false, truthy),
        _ => false,
    };
    let legacy = v["pts"].is_array() && !mods && !truthy(&v["ow"]) && !truthy(&v["deadly"]) && !truthy(&v["ghost"]);
    !legacy
}

// ---------- small geometry ----------

/// cad.ts ringArea2: twice the signed area, positive clockwise on screen
pub fn ring_area2(r: &[Pt]) -> f64 {
    let mut s = 0.0;
    for i in 0..r.len() {
        let (a, b) = (r[i], r[(i + 1) % r.len()]);
        s += a.0 * b.1 - b.0 * a.1;
    }
    s
}
fn perimeter(r: &[Pt], closed: bool) -> f64 {
    let n = r.len();
    let m = if closed { n } else { n.saturating_sub(1) };
    let mut s = 0.0;
    for i in 0..m {
        let (a, b) = (r[i], r[(i + 1) % n]);
        s += ((b.0 - a.0) * (b.0 - a.0) + (b.1 - a.1) * (b.1 - a.1)).sqrt();
    }
    s
}
fn close_ring(r: &mut Vec<Pt>) {
    while r.len() > 2 && sq(r[0], *r.last().unwrap()) < CAD_MIN_STEP * CAD_MIN_STEP {
        r.pop();
    }
}
fn segs_meet(a: Pt, b: Pt, c: Pt, d: Pt) -> bool {
    let o = |p: Pt, q: Pt, r: Pt| sign((q.0 - p.0) * (r.1 - p.1) - (q.1 - p.1) * (r.0 - p.0));
    let on = |p: Pt, q: Pt, r: Pt| mn(p.0, q.0) <= r.0 && r.0 <= mx(p.0, q.0) && mn(p.1, q.1) <= r.1 && r.1 <= mx(p.1, q.1);
    let (o1, o2, o3, o4) = (o(a, b, c), o(a, b, d), o(c, d, a), o(c, d, b));
    if o1 != o2 && o3 != o4 {
        return true;
    }
    (o1 == 0.0 && on(a, b, c)) || (o2 == 0.0 && on(a, b, d)) || (o3 == 0.0 && on(c, d, a)) || (o4 == 0.0 && on(c, d, b))
}
/// cad.ts selfCrosses: does a ring (closed) or line cross itself?
pub fn self_crosses(pts: &[Pt], closed: bool) -> bool {
    let n = pts.len();
    let segs = if closed { n as i64 } else { n as i64 - 1 };
    if segs < 3 {
        return false;
    }
    let bk = 2.0;
    let mut cells: HashMap<i64, Vec<usize>> = HashMap::new();
    for i in 0..segs as usize {
        let (a, b) = (pts[i], pts[(i + 1) % n]);
        let (x0, x1) = ((mn(a.0, b.0) / bk).floor(), (mx(a.0, b.0) / bk).floor());
        let (y0, y1) = ((mn(a.1, b.1) / bk).floor(), (mx(a.1, b.1) / bk).floor());
        let mut y = y0;
        while y <= y1 {
            let mut x = x0;
            while x <= x1 {
                let k = ((y + 1000.0) * 4096.0 + x + 1000.0) as i64;
                match cells.get_mut(&k) {
                    Some(list) => {
                        for &j in list.iter() {
                            if j + 1 == i || (closed && j == 0 && i == segs as usize - 1) {
                                continue;
                            }
                            if segs_meet(pts[j], pts[(j + 1) % n], a, b) {
                                return true;
                            }
                        }
                        list.push(i);
                    }
                    None => {
                        cells.insert(k, vec![i]);
                    }
                }
                x += 1.0;
            }
            y += 1.0;
        }
    }
    false
}

// ---------- flattening (objects.rs flatten_path, with each edge's material and trim) ----------

struct Sub {
    pts: Vec<Pt>,
    closed: bool,
    em: Option<Vec<Option<Mat>>>,
    et: Option<Vec<Option<String>>>,
}
fn flatten(cmds: &[Cmd], em: Option<&Vec<Option<Mat>>>, et: Option<&Vec<Option<String>>>) -> Vec<Sub> {
    flatten_path(cmds)
        .into_iter()
        .map(|s| Sub {
            em: em.map(|em| s.ci.iter().map(|&c| em.get(c).copied().flatten()).collect()),
            et: et.map(|et| s.ci.iter().map(|&c| et.get(c).cloned().flatten()).collect()),
            pts: s.pts,
            closed: s.closed,
        })
        .collect()
}

// ---------- primitives as paths ----------

#[derive(Clone, Copy)]
enum Xf {
    Id,
    Fx(f64),
    Fy(f64),
    Fr(f64, f64),
    Shift(f64, f64),
    Rot(f64, f64, f64, f64),
}
impl Xf {
    /// cad.ts rotAbout
    fn rot_about(x: f64, y: f64, deg: f64) -> Xf {
        if !tr(deg) {
            return Xf::Id;
        }
        Xf::Rot(x, y, dcos(deg * RAD), dsin(deg * RAD))
    }
    fn at(self, p: Pt) -> Pt {
        match self {
            Xf::Id => p,
            Xf::Fx(w) => (w - p.0, p.1),
            Xf::Fy(h) => (p.0, h - p.1),
            Xf::Fr(w, h) => (w - p.0, h - p.1),
            Xf::Shift(dx, dy) => (p.0 + dx, p.1 + dy),
            Xf::Rot(x, y, co, si) => (x + (p.0 - x) * co - (p.1 - y) * si, y + (p.0 - x) * si + (p.1 - y) * co),
        }
    }
}
fn rounded_poly(pts: &[Pt], radius: &dyn Fn(usize) -> f64) -> Vec<Cmd> {
    let n = pts.len();
    let corners: Vec<Option<(Pt, Pt, f64)>> = (0..n)
        .map(|i| {
            let (a, p, b) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
            let r = radius(i);
            if !(r > 0.0) {
                return None;
            }
            let (lin, lout) = (sq(a, p).sqrt(), sq(p, b).sqrt());
            let (ux, uy, vx, vy) = ((p.0 - a.0) / lin, (p.1 - a.1) / lin, (b.0 - p.0) / lout, (b.1 - p.1) / lout);
            let (cr, dt) = (ux * vy - uy * vx, ux * vx + uy * vy);
            if cr.abs() < 1e-9 {
                return None;
            }
            let t2 = cr.abs() / (1.0 + dt);
            let t = mn(r * t2, 0.5 * mn(lin, lout) - 1e-6);
            let bulge = (t2 / (1.0 + (1.0 + t2 * t2).sqrt())) * sign(cr);
            Some(((p.0 - ux * t, p.1 - uy * t), (p.0 + vx * t, p.1 + vy * t), bulge))
        })
        .collect();
    let mut cmds = vec![];
    for i in 0..n {
        let s = corners[i].map_or(pts[i], |c| c.0);
        cmds.push(if i == 0 { Cmd::M(snap_cad(s.0), snap_cad(s.1)) } else { Cmd::L(snap_cad(s.0), snap_cad(s.1)) });
        if let Some(c) = corners[i] {
            cmds.push(Cmd::A(snap_cad(c.1 .0), snap_cad(c.1 .1), snap_b(c.2)));
        }
    }
    cmds.push(Cmd::Z);
    cmds
}
fn poly_path(pts: &[Pt]) -> Vec<Cmd> {
    let mut c: Vec<Cmd> = pts.iter().enumerate().map(|(i, p)| if i > 0 { Cmd::L(snap_cad(p.0), snap_cad(p.1)) } else { Cmd::M(snap_cad(p.0), snap_cad(p.1)) }).collect();
    c.push(Cmd::Z);
    c
}
fn circle_path(x: f64, y: f64, r: f64, reverse: bool) -> Vec<Cmd> {
    let b = if reverse { -1.0 } else { 1.0 };
    vec![Cmd::M(snap_cad(x + r), snap_cad(y)), Cmd::A(snap_cad(x - r), snap_cad(y), b), Cmd::A(snap_cad(x + r), snap_cad(y), b), Cmd::Z]
}
fn ellipse_path(x: f64, y: f64, rx: f64, ry: f64) -> Vec<Cmd> {
    let (kx, ky) = (rx * KAPPA, ry * KAPPA);
    let s = snap_cad;
    vec![
        Cmd::M(s(x + rx), s(y)),
        Cmd::C(s(x + rx), s(y + ky), s(x + kx), s(y + ry), s(x), s(y + ry)),
        Cmd::C(s(x - kx), s(y + ry), s(x - rx), s(y + ky), s(x - rx), s(y)),
        Cmd::C(s(x - rx), s(y - ky), s(x - kx), s(y - ry), s(x), s(y - ry)),
        Cmd::C(s(x + kx), s(y - ry), s(x + rx), s(y - ky), s(x + rx), s(y)),
        Cmd::Z,
    ]
}
/// cad.ts curveThrough
pub fn curve_through(pts: &[Pt], closed: bool) -> Vec<Cmd> {
    let n = pts.len() as i64;
    if n < 2 {
        return vec![];
    }
    let at = |i: i64| if closed { pts[(((i % n) + n) % n) as usize] } else { pts[i.clamp(0, n - 1) as usize] };
    let s = snap_cad;
    let mut cmds = vec![Cmd::M(s(pts[0].0), s(pts[0].1))];
    let spans = if closed { n } else { n - 1 };
    for i in 0..spans {
        let (p0, p1, p2, p3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        cmds.push(Cmd::C(s(p1.0 + (p2.0 - p0.0) / 6.0), s(p1.1 + (p2.1 - p0.1) / 6.0), s(p2.0 - (p3.0 - p1.0) / 6.0), s(p2.1 - (p3.1 - p1.1) / 6.0), s(p2.0), s(p2.1)));
    }
    if closed {
        cmds.push(Cmd::Z);
    }
    cmds
}
fn seg_heads(p: Pt, q: Pt, b: f64) -> (Pt, Pt) {
    let (dx, dy) = (q.0 - p.0, q.1 - p.1);
    let d0 = (dx * dx + dy * dy).sqrt();
    let d = if tr(d0) { d0 } else { 1.0 };
    let (ux, uy) = (dx / d, dy / d);
    if !tr(b) {
        return ((ux, uy), (ux, uy));
    }
    let b2 = b * b;
    let c = (1.0 - b2) / (1.0 + b2);
    let s = (2.0 * b) / (1.0 + b2);
    ((ux * c + uy * s, -ux * s + uy * c), (ux * c - uy * s, ux * s + uy * c))
}
/// cad.ts strokePath: a wall t thick along lines and arcs, round or flat ends
pub fn stroke_path(pts: &[Pt], bulges: &[f64], t: f64, flat: bool) -> Vec<Cmd> {
    let (h, s, n) = (t / 2.0, snap_cad, bulges.len());
    if n < 1 {
        return vec![];
    }
    let (mut l, mut r): (Vec<(Pt, Pt)>, Vec<(Pt, Pt)>) = (vec![], vec![]);
    for i in 0..n {
        let (a, b) = seg_heads(pts[i], pts[i + 1], bulges[i]);
        l.push(((pts[i].0 + a.1 * h, pts[i].1 - a.0 * h), (pts[i + 1].0 + b.1 * h, pts[i + 1].1 - b.0 * h)));
        r.push(((pts[i].0 - a.1 * h, pts[i].1 + a.0 * h), (pts[i + 1].0 - b.1 * h, pts[i + 1].1 + b.0 * h)));
    }
    let seg = |to: Pt, b: f64| if tr(b) { Cmd::A(s(to.0), s(to.1), snap_b(b)) } else { Cmd::L(s(to.0), s(to.1)) };
    let mut cmds = vec![Cmd::M(s(l[0].0 .0), s(l[0].0 .1))];
    for i in 0..n {
        if i > 0 && sq(l[i].0, l[i - 1].1) > 1e-12 {
            cmds.push(seg(l[i].0, 0.0));
        }
        cmds.push(seg(l[i].1, bulges[i]));
    }
    cmds.push(seg(r[n - 1].1, if flat { 0.0 } else { 1.0 }));
    for i in (0..n).rev() {
        if i < n - 1 && sq(r[i].1, r[i + 1].0) > 1e-12 {
            cmds.push(seg(r[i].1, 0.0));
        }
        cmds.push(seg(r[i].0, -bulges[i]));
    }
    if !flat {
        cmds.push(seg(l[0].0, 1.0));
    }
    cmds.push(Cmd::Z);
    cmds
}
fn arc_wall_path(x: f64, y: f64, r: f64, t: f64, a0: f64, sweep: f64, flat: bool) -> Result<Vec<Cmd>, ()> {
    let k = mx(1.0, (sweep / 90.0 - 1e-9).ceil());
    /* ([...Array(k)] throws on a length that isn't a whole number) */
    if !(k >= 0.0 && k.fract() == 0.0 && k < 4294967296.0) {
        return Err(());
    }
    let step = (sweep / k) * RAD;
    let mut pts = vec![];
    let mut j = 0.0;
    while j <= k {
        let a = a0 * RAD + step * j;
        pts.push((x + r * dcos(a), y + r * dsin(a)));
        j += 1.0;
    }
    let bulges = vec![dtan(step / 4.0); k as usize];
    Ok(stroke_path(&pts, &bulges, t, flat))
}
fn ring_path(x: f64, y: f64, r: f64, t: f64) -> Vec<Cmd> {
    let mut c = circle_path(x, y, r + t / 2.0, false);
    c.extend(circle_path(x, y, mx(0.02, r - t / 2.0), true));
    c
}
fn legs_path(runs: &[Vec<Pt>], t: f64) -> Vec<Cmd> {
    let mut out = vec![];
    for run in runs {
        for i in 1..run.len() {
            out.extend(stroke_path(&[run[i - 1], run[i]], &[0.0], t, false));
        }
    }
    out
}
const HEART: [[f64; 6]; 6] = [
    [0.05, -0.45, 0.25, -0.5, 0.38, -0.45],
    [0.55, -0.38, 0.55, -0.12, 0.45, 0.02],
    [0.35, 0.17, 0.1, 0.33, 0.0, 0.5],
    [-0.1, 0.33, -0.35, 0.17, -0.45, 0.02],
    [-0.55, -0.12, -0.55, -0.38, -0.38, -0.45],
    [-0.25, -0.5, -0.05, -0.45, 0.0, -0.25],
];
const BOLT: [Pt; 7] = [(0.08, -0.5), (0.42, -0.5), (0.12, -0.07), (0.38, -0.07), (-0.32, 0.5), (-0.06, 0.07), (-0.34, 0.07)];
fn poly_of(p: &Prim) -> Vec<Pt> {
    let v = |k| p.val(k);
    if p.k == K::Bolt {
        let (w, h) = (mx(0.3, v(Key::W)), mx(0.3, v(Key::H)));
        return BOLT.iter().map(|&(u, q)| (p.x + u * w, p.y + q * h)).collect();
    }
    let w = mx(0.6, v(Key::W));
    let hh = mx(0.3, v(Key::H));
    let t = mx(0.1, mn(hh - 0.05, v(Key::T)));
    let l = mn(w * 0.45, hh * 0.9);
    let (x, y) = (p.x, p.y);
    vec![(x - w / 2.0, y - t / 2.0), (x + w / 2.0 - l, y - t / 2.0), (x + w / 2.0 - l, y - hh / 2.0), (x + w / 2.0, y), (x + w / 2.0 - l, y + hh / 2.0), (x + w / 2.0 - l, y + t / 2.0), (x - w / 2.0, y + t / 2.0)]
}
/// corners rounded per corner (cc, over cr) or all by cr, else sharp
fn corners_path(pts: &[Pt], cr: f64, cc: &Option<Vec<f64>>) -> Vec<Cmd> {
    match cc {
        Some(cc) => rounded_poly(pts, &|i| cc.get(i).copied().unwrap_or(cr)),
        None if cr > 0.0 => rounded_poly(pts, &|_| cr),
        None => poly_path(pts),
    }
}
/// cad.ts primPath: a primitive as a path
pub fn prim_path(p: &Prim) -> Result<Vec<Cmd>, ()> {
    let v = |k| p.val(k);
    let (x, y, rot) = (p.x, p.y, v(Key::Rot));
    let s = snap_cad;
    let cmds: Vec<Cmd> = match p.k {
        K::Rect => {
            let (w, h) = (mx(0.1, v(Key::W)), mx(0.1, v(Key::H)));
            let cr = mn3(v(Key::Cr), w / 2.0, h / 2.0);
            let pts = [(x - w / 2.0, y - h / 2.0), (x + w / 2.0, y - h / 2.0), (x + w / 2.0, y + h / 2.0), (x - w / 2.0, y + h / 2.0)];
            match &p.cc {
                Some(cc) => rounded_poly(&pts, &|i| mn3(cc.get(i).copied().unwrap_or(cr), w / 2.0, h / 2.0)),
                None => rounded_poly(&pts, &|_| cr),
            }
        }
        K::Circle => circle_path(x, y, mx(0.05, v(Key::R)), false),
        K::Ellipse => ellipse_path(x, y, mx(0.05, v(Key::W) / 2.0), mx(0.05, v(Key::H) / 2.0)),
        K::Ngon | K::Tri | K::Star => {
            let star = p.k == K::Star;
            let n = if p.k == K::Tri { 3.0 } else { mx(3.0, mn(64.0, jround(v(Key::N)))) };
            let r = mx(0.05, v(Key::R));
            let ir = mx(0.05, mn(0.95, v(Key::Ir))) * r;
            let k = if star { 2.0 * n } else { n };
            let mut pts = vec![];
            let mut i = 0.0;
            while i < k {
                let a = -HALF_PI + (2.0 * PI * i) / k;
                let rr = if star && i % 2.0 == 1.0 { ir } else { r };
                pts.push((x + rr * dcos(a), y + rr * dsin(a)));
                i += 1.0;
            }
            corners_path(&pts, v(Key::Cr), &p.cc)
        }
        K::Ring => {
            let r = mx(0.1, v(Key::R));
            let t = mx(0.05, mn(r - 0.05, v(Key::T)));
            let mut c = circle_path(x, y, r, false);
            c.extend(circle_path(x, y, r - t, true));
            c
        }
        K::Capsule => {
            let w = mx(0.2, v(Key::W));
            let h = mx(0.1, mn(w, v(Key::H)));
            let r = h / 2.0;
            vec![
                Cmd::M(s(x - w / 2.0 + r), s(y - r)),
                Cmd::L(s(x + w / 2.0 - r), s(y - r)),
                Cmd::A(s(x + w / 2.0 - r), s(y + r), 1.0),
                Cmd::L(s(x - w / 2.0 + r), s(y + r)),
                Cmd::A(s(x - w / 2.0 + r), s(y - r), 1.0),
                Cmd::Z,
            ]
        }
        K::Arcband => {
            let r = mx(0.2, v(Key::R));
            let t = mx(0.05, mn(2.0 * r - 0.1, v(Key::T)));
            let a = mx(1.0, mn(359.0, v(Key::A))) * RAD;
            let (ro, ri, a0, a1) = (r + t / 2.0, r - t / 2.0, -a / 2.0, a / 2.0);
            let b = snap_b(dtan(a / 4.0));
            vec![
                Cmd::M(s(x + ro * dcos(a0)), s(y + ro * dsin(a0))),
                Cmd::A(s(x + ro * dcos(a1)), s(y + ro * dsin(a1)), b),
                Cmd::L(s(x + ri * dcos(a1)), s(y + ri * dsin(a1))),
                Cmd::A(s(x + ri * dcos(a0)), s(y + ri * dsin(a0)), -b),
                Cmd::Z,
            ]
        }
        K::Spiral => {
            let r = mx(0.3, v(Key::R));
            let r0 = mx(0.0, mn(0.9, v(Key::Ir))) * r;
            let turns = mx(0.25, mn(8.0, v(Key::N)));
            let t = mx(0.0, v(Key::T));
            let k = mx(3.0, (turns * 12.0).ceil());
            let rad = |i: f64| r0 + ((r - r0) * i) / k;
            let ang = |i: f64| (2.0 * PI * turns * i) / k;
            let side = |o: Option<f64>| -> Vec<Pt> {
                let mut v = vec![];
                let mut i = 0.0;
                while i <= k {
                    let rr = match o {
                        Some(o) => rad(i) + o,
                        None => rad(i),
                    };
                    v.push((x + rr * dcos(ang(i)), y + rr * dsin(ang(i))));
                    i += 1.0;
                }
                v
            };
            if t <= 0.0 {
                curve_through(&side(None), false)
            } else {
                let outer = curve_through(&side(Some(t / 2.0)), false);
                let mut back = side(Some(-t / 2.0));
                back.reverse();
                let inner = curve_through(&back, false);
                let (Cmd::M(ix, iy), Cmd::M(ox, oy)) = (inner[0].clone(), outer[0].clone()) else { return Err(()) };
                let mut c = outer;
                c.push(Cmd::A(ix, iy, 1.0));
                c.extend(inner[1..].iter().cloned());
                c.push(Cmd::A(ox, oy, 1.0));
                c.push(Cmd::Z);
                c
            }
        }
        K::Arc => {
            let r = mx(0.2, v(Key::R));
            let t = mx(0.05, mn(2.0 * r - 0.1, v(Key::T)));
            let flat = v(Key::E) >= 1.0;
            let most = if flat { 359.5 } else { 360.0 - (2.0 * datan(t / 2.0 / r)) / RAD - 1.0 };
            let a = mx(1.0, mn(360.0, v(Key::A)));
            if a >= 359.99 {
                ring_path(x, y, r, t)
            } else {
                arc_wall_path(x, y, r, t, v(Key::S), mn(a, most), flat)?
            }
        }
        K::Scurve => {
            let w = mx(0.5, v(Key::W));
            let h = mx(-4.0 * w, mn(4.0 * w, v(Key::H)));
            let q = h / w;
            let b = q / (1.0 + (1.0 + q * q).sqrt());
            let big_r = if b.abs() < 1e-9 { f64::INFINITY } else { ((w * w + h * h).sqrt() / 4.0) * (1.0 + b * b) / (2.0 * b.abs()) };
            let t = mx(0.05, mn(1.8 * big_r, v(Key::T)));
            stroke_path(&[(x - w / 2.0, y - h / 2.0), (x, y), (x + w / 2.0, y + h / 2.0)], &[b, -b], t, v(Key::E) >= 1.0)
        }
        K::Wave => {
            let n = mx(1.0, mn(32.0, jround(v(Key::N))));
            let w = mx(0.5, v(Key::W));
            let c = w / n;
            let b = mx(-1.0, mn(1.0, v(Key::H) / c));
            let big_r = if b.abs() < 1e-9 { f64::INFINITY } else { (c / 2.0) * (1.0 + b * b) / (2.0 * b.abs()) };
            let t = mx(0.05, mn(1.8 * big_r, v(Key::T)));
            let nn = n as usize;
            let pts: Vec<Pt> = (0..=nn).map(|i| (x - w / 2.0 + c * i as f64, y)).collect();
            let bulges: Vec<f64> = (0..nn).map(|i| if i % 2 == 1 { -b } else { b }).collect();
            stroke_path(&pts, &bulges, t, v(Key::E) >= 1.0)
        }
        K::Zigzag => {
            let n = mx(1.0, mn(32.0, jround(v(Key::N))));
            let w = mx(0.5, v(Key::W));
            let h = v(Key::H);
            let t = mx(0.05, v(Key::T));
            let run: Vec<Pt> = (0..=n as usize).map(|i| (x - w / 2.0 + (w * i as f64) / n, y + if i % 2 == 1 { h / 2.0 } else { -h / 2.0 })).collect();
            legs_path(&[run], t)
        }
        K::Chevron => {
            let (w, h, t) = (mx(0.3, v(Key::W)), v(Key::H), mx(0.05, v(Key::T)));
            legs_path(&[vec![(x - w / 2.0, y + h / 2.0), (x, y - h / 2.0), (x + w / 2.0, y + h / 2.0)]], t)
        }
        K::Cross => {
            let (w, h, t) = (mx(0.3, v(Key::W)), mx(0.3, v(Key::H)), mx(0.05, v(Key::T)));
            legs_path(&[vec![(x - w / 2.0, y), (x + w / 2.0, y)], vec![(x, y - h / 2.0), (x, y + h / 2.0)]], t)
        }
        K::Lwall => {
            let (w, h, t) = (mx(0.3, v(Key::W)), mx(0.3, v(Key::H)), mx(0.05, v(Key::T)));
            legs_path(&[vec![(x - w / 2.0, y - h / 2.0), (x - w / 2.0, y + h / 2.0), (x + w / 2.0, y + h / 2.0)]], t)
        }
        K::Twall => {
            let (w, h, t) = (mx(0.3, v(Key::W)), mx(0.3, v(Key::H)), mx(0.05, v(Key::T)));
            legs_path(&[vec![(x - w / 2.0, y - h / 2.0), (x + w / 2.0, y - h / 2.0)], vec![(x, y - h / 2.0), (x, y + h / 2.0)]], t)
        }
        K::Funnel => {
            let (w, h, t) = (mx(0.5, v(Key::W)), mx(0.3, v(Key::H)), mx(0.05, v(Key::T)));
            let g = mx(0.0, mn(w - t, v(Key::G)));
            let nx = g / 2.0 + t / 2.0;
            let mut c = stroke_path(&[(x - w / 2.0, y - h / 2.0), (x - nx, y + h / 2.0)], &[0.0], t, false);
            c.extend(stroke_path(&[(x + nx, y + h / 2.0), (x + w / 2.0, y - h / 2.0)], &[0.0], t, false));
            c
        }
        K::Qpipe => {
            let w = mx(0.2, v(Key::W));
            let h = mx(0.2, v(Key::H));
            let t = mx(0.0, mn(h - 0.1, v(Key::T)));
            let r = mx(0.1, mn3(w, h - t, v(Key::R)));
            let (bx, by, top) = (x - w / 2.0, y - h / 2.0, h - t - r);
            let mut c = vec![Cmd::M(s(bx), s(by))];
            if w - r > 0.02 {
                c.push(Cmd::L(s(bx + w - r), s(by)));
            }
            if top > 0.02 {
                c.push(Cmd::L(s(bx + w - r), s(by + top)));
            }
            c.push(Cmd::A(s(bx + w), s(by + h - t), -snap_b(dtan(HALF_PI / 4.0))));
            if t > 0.02 {
                c.push(Cmd::L(s(bx + w), s(by + h)));
            }
            c.push(Cmd::L(s(bx), s(by + h)));
            c.push(Cmd::Z);
            c
        }
        K::Tear => {
            let r = mx(0.1, v(Key::R));
            let len = mx(2.0 * r + 0.1, v(Key::H));
            let c = (x, y + len / 2.0 - r);
            let d = len - r;
            let co = r / d;
            let si = (1.0 - co * co).sqrt();
            let al = datan2(si, co);
            let b = snap_b(dtan((PI - al) / 4.0));
            vec![Cmd::M(s(x), s(y - len / 2.0)), Cmd::L(s(c.0 + r * si), s(c.1 - r * co)), Cmd::A(s(x), s(c.1 + r), b), Cmd::A(s(c.0 - r * si), s(c.1 - r * co), b), Cmd::Z]
        }
        K::Heart => {
            let (w, h) = (mx(0.3, v(Key::W)), mx(0.3, v(Key::H)));
            let fx = |u: f64| s(x + u * w);
            let fy = |u: f64| s(y + u * h);
            let mut c = vec![Cmd::M(fx(0.0), fy(-0.25))];
            for q in HEART {
                c.push(Cmd::C(fx(q[0]), fy(q[1]), fx(q[2]), fy(q[3]), fx(q[4]), fy(q[5])));
            }
            c.push(Cmd::Z);
            c
        }
        K::Bolt | K::Arrow => corners_path(&poly_of(p), v(Key::Cr), &p.cc),
        K::Hexes => {
            let r = mx(0.1, v(Key::R));
            let rings = mx(0.0, mn(3.0, jround(v(Key::N))));
            let g = mx(0.0, v(Key::G));
            let cr = v(Key::Cr);
            let d = SQRT3 * r + g;
            let mut c = vec![];
            let mut q = -rings;
            while q <= rings {
                let mut rr = mx(-rings, -q - rings);
                while rr <= mn(rings, -q + rings) {
                    let cx = x + d * (q + rr / 2.0);
                    let cy = y + d * (SQRT3 / 2.0) * rr;
                    let hex: Vec<Pt> = (0..6).map(|i| (cx + r * dcos(-HALF_PI + (PI * i as f64) / 3.0), cy + r * dsin(-HALF_PI + (PI * i as f64) / 3.0))).collect();
                    c.extend(if cr > 0.0 { rounded_poly(&hex, &|_| cr) } else { poly_path(&hex) });
                    rr += 1.0;
                }
                q += 1.0;
            }
            c
        }
        K::Gear => {
            let n = mx(4.0, mn(48.0, jround(v(Key::N))));
            let r = mx(0.3, v(Key::R));
            let rr = mx(0.1, mn(0.95, v(Key::Ir))) * r;
            let pitch = (2.0 * PI) / n;
            let at = |rad: f64, a: f64| (s(x + rad * dcos(a)), s(y + rad * dsin(a)));
            let mut c = vec![];
            let mut i = 0.0;
            while i < n {
                let cc = -HALF_PI + pitch * i;
                let p0 = at(rr, cc - pitch * 0.25);
                c.push(if i != 0.0 { Cmd::L(p0.0, p0.1) } else { Cmd::M(p0.0, p0.1) });
                let p1 = at(r, cc - pitch * 0.17);
                c.push(Cmd::L(p1.0, p1.1));
                let p2 = at(r, cc + pitch * 0.17);
                c.push(Cmd::A(p2.0, p2.1, snap_b(dtan((pitch * 0.34) / 4.0))));
                let p3 = at(rr, cc + pitch * 0.25);
                c.push(Cmd::L(p3.0, p3.1));
                let p4 = at(rr, cc + pitch * 0.75);
                c.push(Cmd::A(p4.0, p4.1, snap_b(dtan((pitch * 0.5) / 4.0))));
                i += 1.0;
            }
            c.push(Cmd::Z);
            let hole = mn(rr - 0.2, v(Key::G));
            if hole > 0.05 {
                c.extend(circle_path(x, y, hole, true));
            }
            c
        }
        K::Gapring => {
            let r = mx(0.3, v(Key::R));
            let t = mx(0.05, mn(2.0 * r - 0.1, v(Key::T)));
            let n = mx(1.0, mn(16.0, jround(v(Key::N))));
            let flat = v(Key::E) >= 1.0;
            let gap = (mx(0.0, v(Key::G)) / r) / RAD + if flat { 0.0 } else { (t / r) / RAD };
            let each = 360.0 / n - gap;
            if gap <= 0.01 {
                ring_path(x, y, r, t)
            } else {
                let mut c = vec![];
                let mut i = 0.0;
                while i < n {
                    c.extend(arc_wall_path(x, y, r, t, -90.0 + (360.0 / n) * i + gap / 2.0, mx(1.0, each), flat)?);
                    i += 1.0;
                }
                c
            }
        }
    };
    if !tr(rot) {
        return Ok(cmds);
    }
    let f = Xf::rot_about(x, y, rot);
    Ok(map_cmds(&cmds, &|q| {
        let r = f.at(q);
        (snap_cad(r.0), snap_cad(r.1))
    }))
}
/// cad.ts mapCmds (bulges kept)
fn map_cmds(cmds: &[Cmd], f: &dyn Fn(Pt) -> Pt) -> Vec<Cmd> {
    cmds.iter()
        .map(|c| match *c {
            Cmd::M(x, y) => {
                let p = f((x, y));
                Cmd::M(p.0, p.1)
            }
            Cmd::L(x, y) => {
                let p = f((x, y));
                Cmd::L(p.0, p.1)
            }
            Cmd::C(a, b, c2, d, e, g) => {
                let (p, q, r) = (f((a, b)), f((c2, d)), f((e, g)));
                Cmd::C(p.0, p.1, q.0, q.1, r.0, r.1)
            }
            Cmd::A(x, y, b) => {
                let p = f((x, y));
                Cmd::A(p.0, p.1, b)
            }
            Cmd::Z => Cmd::Z,
        })
        .collect()
}

// ---------- Clipper, as cad.ts drives clipper-lib ----------

type Res<T> = Result<T, ()>;
#[derive(Clone, Debug, Default)]
struct Poly {
    rings: Vec<Vec<Pt>>,
    em: Option<Vec<Option<Mat>>>,
    et: Option<Vec<Option<String>>>,
}
#[derive(Clone, Debug, Default)]
struct Line {
    pts: Vec<Pt>,
    em: Option<Vec<Option<Mat>>>,
    et: Option<Vec<Option<String>>>,
}
#[derive(Clone, Debug, Default)]
struct Geo {
    polys: Vec<Poly>,
    lines: Vec<Line>,
}
fn ring(r: Vec<Pt>) -> Poly {
    Poly { rings: vec![r], em: None, et: None }
}
fn line(pts: Vec<Pt>) -> Line {
    Line { pts, em: None, et: None }
}
fn rings_of(polys: &[Poly]) -> Vec<Vec<Pt>> {
    polys.iter().flat_map(|p| p.rings.iter().cloned()).collect()
}
fn geo_pts(g: &Geo) -> usize {
    g.polys.iter().map(|p| p.rings.iter().map(|r| r.len()).sum::<usize>()).sum::<usize>() + g.lines.iter().map(|l| l.pts.len()).sum::<usize>()
}
/// cad.ts toI (a NaN goes in as NaN, as clipper-lib takes it)
fn to_i(r: &[Pt]) -> Res<Vec<IntPoint>> {
    Ok(r.iter().map(|p| IntPoint::new(jround(p.0 * CAD_GRID), jround(p.1 * CAD_GRID))).collect())
}
fn from_i(p: IntPoint) -> Pt {
    (p.x / CAD_GRID, p.y / CAD_GRID)
}
fn tidy(c: &[IntPoint], hole: bool) -> Option<Vec<Pt>> {
    let cleaned = clipper::clean_polygon(c, 1.5);
    if cleaned.len() < 3 {
        return None;
    }
    let mut r = vec![];
    for p in cleaned {
        push_pt(&mut r, from_i(p));
    }
    close_ring(&mut r);
    if r.len() < 3 {
        return None;
    }
    let a = ring_area2(&r).abs() / 2.0;
    if a < CAD_MIN_AREA || (2.0 * a) / perimeter(&r, true) < CAD_MIN_WIDTH {
        return None;
    }
    if (ring_area2(&r) > 0.0) == hole {
        r.reverse();
    }
    Some(r)
}
/// cad.ts treePolys: outsides clockwise, holes the other way, slivers dropped (islands in holes before their parent)
fn tree_polys(childs: &[PolyNode], out: &mut Vec<Poly>) {
    for ch in childs {
        if ch.is_open {
            continue;
        }
        let outer = tidy(&ch.contour, false);
        let mut holes = vec![];
        for h in &ch.childs {
            if let Some(hr) = tidy(&h.contour, true) {
                holes.push(hr);
            }
            tree_polys(&h.childs, out);
        }
        if let Some(o) = outer {
            let mut rings = vec![o];
            rings.extend(holes);
            out.push(Poly { rings, em: None, et: None });
        }
    }
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum Bool {
    Union,
    Sub,
    And,
    Xor,
}
fn clip(op: Bool, subj: &[Vec<Pt>], clip_rings: &[Vec<Pt>], eo: bool) -> Res<Vec<Poly>> {
    if subj.is_empty() && op != Bool::Union && op != Bool::Xor {
        return Ok(vec![]);
    }
    let total: usize = subj.iter().map(|r| r.len()).sum::<usize>() + clip_rings.iter().map(|r| r.len()).sum::<usize>();
    if total > WORK_PTS * 2 {
        return Ok(subj.iter().map(|r| ring(r.clone())).collect());
    }
    let mut c = Clipper::new(true);
    for r in subj {
        if r.len() >= 3 {
            c.add_path(&to_i(r)?, PolyType::Subject, true).map_err(|_| ())?;
        }
    }
    for r in clip_rings {
        if r.len() >= 3 {
            c.add_path(&to_i(r)?, PolyType::Clip, true).map_err(|_| ())?;
        }
    }
    let ct = match op {
        Bool::Union => ClipType::Union,
        Bool::Sub => ClipType::Difference,
        Bool::And => ClipType::Intersection,
        Bool::Xor => ClipType::Xor,
    };
    let f = if eo { PolyFillType::EvenOdd } else { PolyFillType::NonZero };
    let tree = c.execute(ct, f, f).map_err(|_| ())?;
    let mut out = vec![];
    tree_polys(&tree.childs, &mut out);
    Ok(out)
}
fn clip_lines(op: Bool, lines: &[Line], rings: &[Vec<Pt>]) -> Res<Vec<Line>> {
    if lines.is_empty() {
        return Ok(vec![]);
    }
    if rings.is_empty() {
        return Ok(if op == Bool::Sub { lines.iter().map(|l| line(l.pts.clone())).collect() } else { vec![] });
    }
    let mut c = Clipper::new(false);
    for l in lines {
        let p = to_i(&l.pts)?;
        /* clipper-lib never ends on an open path with a point twice in a row */
        if p.windows(2).any(|w| w[0] == w[1]) {
            return Err(());
        }
        c.add_path(&p, PolyType::Subject, false).map_err(|_| ())?;
    }
    for r in rings {
        c.add_path(&to_i(r)?, PolyType::Clip, true).map_err(|_| ())?;
    }
    let ct = if op == Bool::Sub { ClipType::Difference } else { ClipType::Intersection };
    let tree = c.execute(ct, PolyFillType::NonZero, PolyFillType::NonZero).map_err(|_| ())?;
    let mut out = vec![];
    for p in clipper::open_paths_from_poly_tree(&tree) {
        let mut pts = vec![];
        for q in p {
            push_pt(&mut pts, from_i(q));
        }
        if pts.len() > 1 && perimeter(&pts, false) >= 0.1 {
            out.push(line(pts));
        }
    }
    Ok(out)
}
fn offset_geo(g: &Geo, d: f64, with_lines: bool) -> Res<Vec<Poly>> {
    if d.abs() < 1e-6 {
        return clip(Bool::Union, &rings_of(&g.polys), &[], false);
    }
    let mut co = ClipperOffset::new(2.0, CAD_TOL * CAD_GRID);
    let rings = rings_of(&g.polys);
    if !rings.is_empty() {
        let paths: Vec<Vec<IntPoint>> = rings.iter().map(|r| to_i(r)).collect::<Res<_>>()?;
        co.add_paths(&paths, JoinType::Round, EndType::ClosedPolygon);
    }
    if with_lines && d > 0.0 {
        for l in &g.lines {
            co.add_path(&to_i(&l.pts)?, JoinType::Round, EndType::OpenRound);
        }
    }
    let tree = co.execute(d * CAD_GRID).map_err(|_| ())?;
    let mut out = vec![];
    tree_polys(&tree.childs, &mut out);
    Ok(out)
}

// ---------- modifiers ----------

fn map_geo(g: &Geo, f: Xf, flips: bool) -> Geo {
    let m = |p: &Pt| {
        let q = f.at(*p);
        (snap_cad(q.0), snap_cad(q.1))
    };
    Geo {
        polys: g
            .polys
            .iter()
            .map(|p| Poly {
                rings: p
                    .rings
                    .iter()
                    .map(|r| {
                        let mut v: Vec<Pt> = r.iter().map(m).collect();
                        if flips {
                            v.reverse();
                        }
                        v
                    })
                    .collect(),
                em: None,
                et: None,
            })
            .collect(),
        lines: g.lines.iter().map(|l| line(l.pts.iter().map(m).collect())).collect(),
    }
}
fn copies(g: &Geo, xs: &[(Xf, bool)]) -> Res<Geo> {
    if geo_pts(g) * xs.len() > WORK_PTS {
        let mut polys = g.polys.clone();
        polys.extend(g.polys.iter().cloned());
        let mut lines = g.lines.clone();
        lines.extend(g.lines.iter().cloned());
        return Ok(Geo { polys, lines });
    }
    let all: Vec<Geo> = xs.iter().map(|&(f, flips)| map_geo(g, f, flips)).collect();
    let rings: Vec<Vec<Pt>> = all.iter().flat_map(|a| rings_of(&a.polys)).collect();
    Ok(Geo { polys: clip(Bool::Union, &rings, &[], false)?, lines: all.into_iter().flat_map(|a| a.lines).collect() })
}
/// cad.ts eachCorner: each sharp corner of each ring, then each line, through `f` (its replacement points, or None)
fn each_corner(g: &Geo, f: &mut dyn FnMut(&[Pt], usize, bool, usize) -> Option<Vec<Pt>>) -> Geo {
    let mut k = 0usize;
    let mut one = |pts: &[Pt], closed: bool| -> Vec<Pt> {
        let n = pts.len();
        let mut out = vec![];
        for i in 0..n {
            if !closed && (i == 0 || i == n - 1) {
                push_pt(&mut out, pts[i]);
                continue;
            }
            let (a, p, b) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
            let (lin, lout) = (sq(a, p).sqrt(), sq(p, b).sqrt());
            let dt = if tr(lin) && tr(lout) { ((p.0 - a.0) * (b.0 - p.0) + (p.1 - a.1) * (b.1 - p.1)) / (lin * lout) } else { 1.0 };
            let rep = if dt <= MIN_TURN_COS {
                let r = f(pts, i, closed, k);
                k += 1;
                r
            } else {
                None
            };
            match rep {
                Some(rep) => {
                    for q in rep {
                        push_pt(&mut out, q);
                    }
                }
                None => push_pt(&mut out, p),
            }
        }
        if closed {
            close_ring(&mut out);
        }
        out
    };
    let polys = g.polys.iter().map(|p| Poly { rings: p.rings.iter().map(|r| one(r, true)).collect(), em: None, et: None }).collect();
    let lines = g.lines.iter().map(|l| line(one(&l.pts, false))).collect();
    Geo { polys, lines }
}
fn corner_pts(pts: &[Pt], i: usize, r: f64, chamfer: bool) -> Option<Vec<Pt>> {
    let n = pts.len();
    let (a, p, b) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
    let (lin, lout) = (sq(a, p).sqrt(), sq(p, b).sqrt());
    let (ux, uy, vx, vy) = ((p.0 - a.0) / lin, (p.1 - a.1) / lin, (b.0 - p.0) / lout, (b.1 - p.1) / lout);
    let (cr, dt) = (ux * vy - uy * vx, ux * vx + uy * vy);
    let t2 = cr.abs() / (1.0 + dt);
    let lim = 0.45 * mn(lin, lout);
    let t = mn(if chamfer { r } else { r * t2 }, lim);
    if !(t > 0.01) {
        return None;
    }
    let pa = qp(p.0 - ux * t, p.1 - uy * t);
    let pb = qp(p.0 + vx * t, p.1 + vy * t);
    if chamfer {
        return Some(vec![pa, pb]);
    }
    let bulge = (t2 / (1.0 + (1.0 + t2 * t2).sqrt())) * sign(cr);
    let mut out = vec![pa];
    out.extend(arc_points(pa, pb, bulge));
    Some(out)
}
fn chaikin(pts: &[Pt], closed: bool) -> Res<Vec<Pt>> {
    let n = pts.len();
    let mut out = vec![];
    if !closed {
        /* (a line with no points: cad.ts makes one of two undefined points) */
        let first = *pts.first().ok_or(())?;
        push_pt(&mut out, first);
    }
    let m = if closed { n } else { n - 1 };
    for i in 0..m {
        let (a, b) = (pts[i], pts[(i + 1) % n]);
        push_pt(&mut out, qp(0.75 * a.0 + 0.25 * b.0, 0.75 * a.1 + 0.25 * b.1));
        push_pt(&mut out, qp(0.25 * a.0 + 0.75 * b.0, 0.25 * a.1 + 0.75 * b.1));
    }
    if !closed {
        push_pt(&mut out, pts[n - 1]);
    }
    if closed {
        close_ring(&mut out);
    }
    Ok(out)
}
fn dp(pts: &[Pt], eps: f64) -> Vec<Pt> {
    if pts.len() < 3 {
        return pts.to_vec();
    }
    let mut keep = vec![false; pts.len()];
    keep[0] = true;
    keep[pts.len() - 1] = true;
    let mut stack = vec![(0usize, pts.len() - 1)];
    while let Some((i, j)) = stack.pop() {
        let (a, b) = (pts[i], pts[j]);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let l = (dx * dx + dy * dy).sqrt();
        let (mut best, mut far) = (None, eps);
        for k in i + 1..j {
            let p = pts[k];
            let dist = if l < 1e-9 { sq(a, p).sqrt() } else { (dy * (p.0 - a.0) - dx * (p.1 - a.1)).abs() / l };
            if dist > far {
                far = dist;
                best = Some(k);
            }
        }
        if let Some(b) = best {
            keep[b] = true;
            stack.push((i, b));
            stack.push((b, j));
        }
    }
    pts.iter().zip(keep).filter(|(_, k)| *k).map(|(p, _)| *p).collect()
}
fn simplify_ring(r: &[Pt], e: f64) -> Vec<Pt> {
    if r.is_empty() {
        return vec![];
    }
    let (mut far, mut fi) = (0.0, 0usize);
    for i in 1..r.len() {
        let d = sq(r[0], r[i]);
        if d > far {
            far = d;
            fi = i;
        }
    }
    let a = dp(&r[..fi + 1], e);
    let mut tail = r[fi..].to_vec();
    tail.push(r[0]);
    let b = dp(&tail, e);
    let mut out = a[..a.len().saturating_sub(1)].to_vec();
    out.extend_from_slice(&b[..b.len().saturating_sub(1)]);
    out
}
struct CornerPlan {
    i: usize,
    u: Pt,
    v: Pt,
    t2: f64,
    t: f64,
    sgn: f64,
}
fn plan_corners(pts: &[Pt], closed: bool, r_of: &dyn Fn(usize) -> f64, k0: usize, sqr: bool) -> (Vec<CornerPlan>, usize) {
    let n = pts.len();
    let mut plan: Vec<CornerPlan> = vec![];
    let mut tt = vec![0.0f64; n];
    let mut at = vec![-1i64; n];
    let mut k = k0;
    for i in 0..n {
        if !closed && (i == 0 || i == n - 1) {
            continue;
        }
        let (a, p, b) = (pts[(i + n - 1) % n], pts[i], pts[(i + 1) % n]);
        let (lin, lout) = (sq(a, p).sqrt(), sq(p, b).sqrt());
        if !tr(lin) || !tr(lout) {
            continue;
        }
        let (ux, uy, vx, vy) = ((p.0 - a.0) / lin, (p.1 - a.1) / lin, (b.0 - p.0) / lout, (b.1 - p.1) / lout);
        let dt = ux * vx + uy * vy;
        if dt > MIN_TURN_COS {
            continue;
        }
        let cr = ux * vy - uy * vx;
        let t2 = cr.abs() / (1.0 + dt);
        let want = mx(0.0, r_of(k));
        tt[i] = want * t2 * if sqr { 1.5 } else { 1.0 };
        at[i] = plan.len() as i64;
        plan.push(CornerPlan { i, u: (ux, uy), v: (vx, vy), t2, t: tt[i], sgn: sign(cr) });
        k += 1;
    }
    let segs = if closed { n } else { n.saturating_sub(1) };
    for e in 0..segs {
        let (a, b) = (e, (e + 1) % n);
        let need = tt[a] + tt[b];
        if !tr(need) {
            continue;
        }
        let len = sq(pts[a], pts[b]).sqrt() * 0.999;
        if need <= len {
            continue;
        }
        let f = len / need;
        if at[a] >= 0 {
            let c = &mut plan[at[a] as usize];
            c.t = mn(c.t, tt[a] * f);
        }
        if at[b] >= 0 {
            let c = &mut plan[at[b] as usize];
            c.t = mn(c.t, tt[b] * f);
        }
    }
    (plan, k)
}
fn fillet_ring(pts: &[Pt], closed: bool, plan: &[CornerPlan], sqr: bool) -> Vec<Pt> {
    let by: HashMap<usize, &CornerPlan> = plan.iter().map(|c| (c.i, c)).collect();
    let mut out = vec![];
    for (i, &p) in pts.iter().enumerate() {
        let c = match by.get(&i) {
            Some(c) if !(c.t < 0.005) => c,
            _ => {
                push_pt(&mut out, p);
                continue;
            }
        };
        let a = qp(p.0 - c.u.0 * c.t, p.1 - c.u.1 * c.t);
        let b = qp(p.0 + c.v.0 * c.t, p.1 + c.v.1 * c.t);
        push_pt(&mut out, a);
        let more = if sqr {
            bezier_points(a, (a.0 + (p.0 - a.0) * 0.72, a.1 + (p.1 - a.1) * 0.72), (b.0 + (p.0 - b.0) * 0.72, b.1 + (p.1 - b.1) * 0.72), b)
        } else {
            arc_points(a, b, (c.t2 / (1.0 + (1.0 + c.t2 * c.t2).sqrt())) * c.sgn)
        };
        for q in more {
            push_pt(&mut out, q);
        }
    }
    if closed {
        close_ring(&mut out);
    }
    out
}
/// a fillet's `per` as cad.ts's Map (the last pair for a corner wins)
fn per_map(per: &[(f64, f64)]) -> HashMap<usize, f64> {
    per.iter().map(|&(i, r)| (i as usize, r)).collect()
}
fn fillet_fit(g: &Geo, r: f64, per: &[(f64, f64)], sqr: bool) -> Geo {
    let pm = per_map(per);
    let r_of = |k: usize| pm.get(&k).copied().unwrap_or(r);
    let mut k = 0;
    let mut one = |pts: &[Pt], closed: bool| {
        let (plan, next) = plan_corners(pts, closed, &r_of, k, sqr);
        k = next;
        fillet_ring(pts, closed, &plan, sqr)
    };
    let polys = g.polys.iter().map(|p| Poly { rings: p.rings.iter().map(|r| one(r, true)).collect(), em: None, et: None }).collect();
    let lines = g.lines.iter().map(|l| line(one(&l.pts, false))).collect();
    Geo { polys, lines }
}

#[derive(Clone, Copy)]
struct Ctx {
    w: f64,
    h: f64,
}
fn apply_mod(g: Geo, m: &Mod, ctx: Ctx) -> Res<Geo> {
    Ok(match m {
        Mod::Offset { d } => {
            let polys = offset_geo(&g, *d, true)?;
            Geo { polys, lines: if *d > 0.0 { vec![] } else { g.lines } }
        }
        Mod::Outline { t } => {
            let inner = offset_geo(&Geo { polys: g.polys.clone(), lines: vec![] }, -t, false)?;
            let band = if !g.polys.is_empty() { clip(Bool::Sub, &rings_of(&g.polys), &rings_of(&inner), false)? } else { vec![] };
            let thick = if !g.lines.is_empty() { offset_geo(&Geo { polys: vec![], lines: g.lines.clone() }, t / 2.0, true)? } else { vec![] };
            let polys = if !thick.is_empty() {
                let mut rs = rings_of(&band);
                rs.extend(rings_of(&thick));
                clip(Bool::Union, &rs, &[], false)?
            } else {
                band
            };
            Geo { polys, lines: vec![] }
        }
        Mod::Fillet { r, per, fit, sq } => {
            if *fit || *sq {
                return Ok(fillet_fit(&g, *r, per, *sq));
            }
            let pm = per_map(per);
            each_corner(&g, &mut |pts, i, _closed, k| {
                let rr = pm.get(&k).copied().unwrap_or(*r);
                if rr > 0.0 {
                    corner_pts(pts, i, rr, false)
                } else {
                    None
                }
            })
        }
        Mod::Chamfer { d } => each_corner(&g, &mut |pts, i, _closed, _k| corner_pts(pts, i, *d, true)),
        Mod::Smooth { n } => {
            let mut out = g;
            let mut i = 0.0;
            while i < *n {
                let mut next = Geo::default();
                for p in &out.polys {
                    next.polys.push(Poly { rings: p.rings.iter().map(|r| chaikin(r, true)).collect::<Res<_>>()?, em: None, et: None });
                }
                for l in &out.lines {
                    next.lines.push(line(chaikin(&l.pts, false)?));
                }
                if geo_pts(&next) > CAD_MAX_PTS {
                    break;
                }
                out = next;
                i += 1.0;
            }
            out
        }
        Mod::Simplify { e } => Geo {
            polys: g
                .polys
                .iter()
                .map(|p| Poly { rings: p.rings.iter().map(|r| simplify_ring(r, *e)).filter(|r| r.len() >= 3).collect(), em: None, et: None })
                .filter(|p| !p.rings.is_empty())
                .collect(),
            lines: g.lines.iter().map(|l| line(dp(&l.pts, *e))).collect(),
        },
        Mod::Mirror { ax } => {
            let (fx, fy, fr) = ((Xf::Fx(ctx.w), true), (Xf::Fy(ctx.h), true), (Xf::Fr(ctx.w, ctx.h), false));
            let id = (Xf::Id, false);
            let xs: Vec<(Xf, bool)> = match ax {
                Axis::X => vec![id, fx],
                Axis::Y => vec![id, fy],
                Axis::R => vec![id, fr],
                Axis::XY => vec![id, fx, fy, fr],
            };
            copies(&g, &xs)?
        }
        Mod::Array { n, dx, dy } => {
            let xs: Vec<(Xf, bool)> = (0..mx(1.0, *n) as usize).map(|i| (Xf::Shift(dx * i as f64, dy * i as f64), false)).collect();
            copies(&g, &xs)?
        }
        Mod::Radial { n, cx, cy, a } => {
            let a = a.unwrap_or(360.0);
            let step = if a >= 360.0 { 360.0 / n } else { a / mx(1.0, n - 1.0) };
            let xs: Vec<(Xf, bool)> = (0..mx(1.0, *n) as usize).map(|i| (Xf::rot_about(*cx, *cy, step * i as f64), false)).collect();
            copies(&g, &xs)?
        }
    })
}

// ---------- resolving ----------

fn base_geo(n: &CadNode, ctx: Ctx) -> Res<Geo> {
    if let Some(pts) = &n.pts {
        return Ok(if n.closed { Geo { polys: vec![ring(pts.clone())], lines: vec![] } } else { Geo { polys: vec![], lines: vec![line(pts.clone())] } });
    }
    if n.path.is_some() || n.prim.is_some() {
        let subs = match &n.path {
            Some(p) => flatten(p, n.em.as_ref(), n.et.as_ref()),
            None => flatten(&prim_path(n.prim.as_ref().unwrap())?, None, None),
        };
        let (closed, open): (Vec<Sub>, Vec<Sub>) = subs.into_iter().partition(|s| s.closed);
        let lines = open.into_iter().map(|s| Line { pts: s.pts, em: s.em, et: s.et }).collect();
        let nz = n.nz || n.prim.as_ref().map_or(false, |p| nz_kind(p.k));
        let polys = if closed.len() == 1 {
            let s = closed.into_iter().next().unwrap();
            vec![Poly { rings: vec![s.pts], em: s.em, et: s.et }]
        } else if !closed.is_empty() {
            let rs: Vec<Vec<Pt>> = closed.into_iter().map(|s| s.pts).collect();
            clip(Bool::Union, &rs, &[], !nz)?
        } else {
            vec![]
        };
        return Ok(Geo { polys, lines });
    }
    let Some(kids) = &n.kids else { return Ok(Geo::default()) };
    if n.op == Some(Op::Clip) {
        let mask = rings_of(&node_geo(&kids[0], ctx)?.polys);
        let gs: Vec<Geo> = kids[1..].iter().map(|k| node_geo(k, ctx)).collect::<Res<_>>()?;
        let all: Vec<Vec<Pt>> = gs.iter().flat_map(|g| rings_of(&g.polys)).collect();
        let u = rings_of(&clip(Bool::Union, &all, &[], false)?);
        let lines: Vec<Line> = gs.iter().flat_map(|g| g.lines.iter().cloned()).collect();
        return Ok(Geo { polys: clip(Bool::And, &u, &mask, false)?, lines: clip_lines(Bool::And, &lines, &mask)? });
    }
    let gs: Vec<Geo> = kids.iter().map(|k| node_geo(k, ctx)).collect::<Res<_>>()?;
    let all_lines = |gs: &[Geo]| -> Vec<Line> { gs.iter().flat_map(|g| g.lines.iter().cloned()).collect() };
    let all_rings = |gs: &[Geo]| -> Vec<Vec<Pt>> { gs.iter().flat_map(|g| rings_of(&g.polys)).collect() };
    let first_polys = || gs.first().map_or(vec![], |g| g.polys.clone());
    Ok(match n.op {
        None => Geo { polys: if gs.len() > 1 { clip(Bool::Union, &all_rings(&gs), &[], false)? } else { first_polys() }, lines: all_lines(&gs) },
        Some(Op::Union) => Geo { polys: clip(Bool::Union, &all_rings(&gs), &[], false)?, lines: all_lines(&gs) },
        Some(Op::Sub) => {
            let cut = all_rings(&gs[1..]);
            let cut_u = rings_of(&clip(Bool::Union, &cut, &[], false)?);
            let first_lines = gs.first().map_or(vec![], |g| g.lines.clone());
            Geo { polys: clip(Bool::Sub, &rings_of(&first_polys()), &cut_u, false)?, lines: clip_lines(Bool::Sub, &first_lines, &cut_u)? }
        }
        Some(Op::And) => {
            let mut acc = first_polys();
            for g in &gs[1..] {
                acc = clip(Bool::And, &rings_of(&acc), &rings_of(&g.polys), false)?;
            }
            let lines = if gs.len() > 1 { clip_lines(Bool::And, &gs[0].lines, &rings_of(&acc))? } else { gs.first().map_or(vec![], |g| g.lines.clone()) };
            Geo { polys: acc, lines }
        }
        Some(Op::Xor) | Some(Op::Clip) => {
            let mut acc = first_polys();
            for g in &gs[1..] {
                acc = clip(Bool::Xor, &rings_of(&acc), &rings_of(&g.polys), false)?;
            }
            Geo { polys: acc, lines: vec![] }
        }
    })
}
fn node_geo(n: &CadNode, ctx: Ctx) -> Res<Geo> {
    let mut g = base_geo(n, ctx)?;
    for m in &n.mods {
        if geo_pts(&g) > WORK_PTS {
            break;
        }
        g = apply_mod(g, m, ctx)?;
    }
    Ok(g)
}
#[derive(Clone, Default)]
struct Attrs {
    mat: Option<Mat>,
    style: Option<String>,
    ow: i8,
    deadly: bool,
    ghost: bool,
}
impl Attrs {
    fn of(w: &FlatWall) -> Attrs {
        Attrs { mat: w.mat, style: w.style.clone(), ow: w.ow, deadly: w.deadly, ghost: w.ghost }
    }
}
fn walls_of(g: &Geo, a: &Attrs, src: usize) -> Vec<FlatWall> {
    let base = || FlatWall { mat: a.mat, style: a.style.clone(), deadly: a.deadly, ghost: a.ghost, cad: true, src: Some(src), ..Default::default() };
    let mut out = vec![];
    for p in &g.polys {
        let mut w = base();
        w.pts = p.rings[0].clone();
        w.closed = true;
        if p.rings.len() > 1 {
            w.holes = Some(p.rings[1..].to_vec());
        }
        if p.em.as_ref().map_or(false, |e| e.iter().any(|m| m.is_some())) {
            w.em = p.em.clone();
        }
        if p.et.as_ref().map_or(false, |e| e.iter().any(|m| m.is_some())) {
            w.et = p.et.clone();
        }
        out.push(w);
    }
    for l in &g.lines {
        if l.pts.len() < 2 {
            continue;
        }
        let mut w = base();
        w.pts = l.pts.clone();
        w.ow = a.ow;
        if l.em.as_ref().map_or(false, |e| e.iter().any(|m| m.is_some())) {
            w.em = l.em.clone();
        }
        if l.et.as_ref().map_or(false, |e| e.iter().any(|m| m.is_some())) {
            w.et = l.et.clone();
        }
        out.push(w);
    }
    out
}
fn wall_geo(w: &FlatWall) -> Geo {
    if w.closed {
        let mut rings = vec![w.pts.clone()];
        rings.extend(w.holes.iter().flatten().cloned());
        Geo { polys: vec![Poly { rings, em: None, et: None }], lines: vec![] }
    } else {
        Geo { polys: vec![], lines: vec![line(w.pts.clone())] }
    }
}
fn node_walls(n: &CadNode, inh: &Attrs, ctx: Ctx, src: usize) -> Res<Vec<FlatWall>> {
    let a = Attrs {
        mat: n.mat.or(inh.mat),
        style: n.style.clone().or_else(|| inh.style.clone()),
        ow: if n.ow != 0 { n.ow } else { inh.ow },
        deadly: n.deadly || inh.deadly,
        ghost: n.ghost || inh.ghost,
    };
    if let Some(kids) = &n.kids {
        if n.op == Some(Op::Clip) {
            /* a clip group: each shape after the first cut to the first, keeping its own material and look */
            let mask = rings_of(&node_geo(&kids[0], ctx)?.polys);
            let mut out = vec![];
            for k in &kids[1..] {
                for w in node_walls(k, &a, ctx, src)? {
                    let mut g = if w.closed {
                        let mut rs = vec![w.pts.clone()];
                        rs.extend(w.holes.iter().flatten().cloned());
                        Geo { polys: clip(Bool::And, &rs, &mask, false)?, lines: vec![] }
                    } else {
                        Geo { polys: vec![], lines: clip_lines(Bool::And, &[line(w.pts.clone())], &mask)? }
                    };
                    for m in &n.mods {
                        g = apply_mod(g, m, ctx)?;
                    }
                    out.extend(walls_of(&g, &Attrs::of(&w), src));
                }
            }
            return Ok(out);
        }
        if n.op.is_none() {
            /* a plain group: each child its own wall, the group's modifiers on each */
            let mut out = vec![];
            for k in kids {
                for w in node_walls(k, &a, ctx, src)? {
                    if n.mods.is_empty() {
                        out.push(w);
                        continue;
                    }
                    let mut g = wall_geo(&w);
                    for m in &n.mods {
                        g = apply_mod(g, m, ctx)?;
                    }
                    out.extend(walls_of(&g, &Attrs::of(&w), src));
                }
            }
            return Ok(out);
        }
    }
    Ok(walls_of(&node_geo(n, ctx)?, &a, src))
}
/// cad.ts resolveNode: one top-level entry of MapDef.drawn (cleaned) as walls on a w × h map; src its index. An old
/// drawn wall comes back as itself; a shape cad.ts would throw on comes back as none.
pub fn resolve_node(n: &CadNode, w: f64, h: f64, src: usize) -> Vec<FlatWall> {
    if is_legacy(n) {
        return vec![FlatWall { pts: n.pts.clone().unwrap(), closed: n.closed, mat: n.mat, style: n.style.clone(), ..Default::default() }];
    }
    node_walls(n, &Attrs::default(), Ctx { w, h }, src).unwrap_or_default()
}
/// cad.ts wallPts
pub fn wall_pts(ws: &[FlatWall]) -> usize {
    ws.iter().map(|w| w.pts.len() + w.holes.as_ref().map_or(0, |h| h.iter().map(|r| r.len()).sum())).sum()
}

// ---------- cells under a wall ----------

fn seg_box(a: Pt, b: Pt, x0: f64, y0: f64, x1: f64, y1: f64) -> bool {
    let (mut t0, mut t1) = (0.0f64, 1.0f64);
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let mut c = |p: f64, q: f64| -> bool {
        if p == 0.0 {
            return q >= 0.0;
        }
        let r = q / p;
        if p < 0.0 {
            if r > t1 {
                return false;
            }
            if r > t0 {
                t0 = r;
            }
        } else {
            if r < t0 {
                return false;
            }
            if r < t1 {
                t1 = r;
            }
        }
        true
    };
    c(-dx, a.0 - x0) && c(dx, x1 - a.0) && c(-dy, a.1 - y0) && c(dy, y1 - a.1)
}
/// cad.ts insideWall: inside a closed wall (even-odd over its outside and holes)
pub fn inside_wall(w: &FlatWall, x: f64, y: f64) -> bool {
    let mut inside = false;
    for r in std::iter::once(&w.pts).chain(w.holes.iter().flatten()) {
        let n = r.len();
        if n == 0 {
            continue;
        }
        let mut b = n - 1;
        for a in 0..n {
            let (pa, pb) = (r[a], r[b]);
            if (pa.1 > y) != (pb.1 > y) && x < ((pb.0 - pa.0) * (y - pa.1)) / (pb.1 - pa.1) + pa.0 {
                inside = !inside;
            }
            b = a;
        }
    }
    inside
}
/// cad.ts cadCells: the cells (y * w + x) a CAD wall covers
pub fn cad_cells(f: &FlatWall, w: usize, h: usize) -> Vec<usize> {
    let mut hit = vec![false; w * h];
    let (wf, hf) = (w as f64, h as f64);
    let rings: Vec<&Vec<Pt>> = if f.closed { std::iter::once(&f.pts).chain(f.holes.iter().flatten()).collect() } else { vec![&f.pts] };
    for r in rings {
        let n = r.len();
        let segs = if f.closed { n } else { n.saturating_sub(1) };
        for i in 0..segs {
            let (a, b) = (r[i], r[(i + 1) % n]);
            let mut y = mx(0.0, mn(a.1, b.1).floor() - 1.0);
            while y <= mn(hf - 1.0, mx(a.1, b.1).floor()) {
                let mut x = mx(0.0, mn(a.0, b.0).floor() - 1.0);
                while x <= mn(wf - 1.0, mx(a.0, b.0).floor()) {
                    let k = y as usize * w + x as usize;
                    if !hit[k] && seg_box(a, b, x, y, x + 1.0, y + 1.0) {
                        hit[k] = true;
                    }
                    x += 1.0;
                }
                y += 1.0;
            }
        }
    }
    if f.closed {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for p in &f.pts {
            x0 = mn(x0, p.0);
            y0 = mn(y0, p.1);
            x1 = mx(x1, p.0);
            y1 = mx(y1, p.1);
        }
        let mut y = mx(0.0, y0.floor());
        while y <= mn(hf - 1.0, y1.floor()) {
            let mut x = mx(0.0, x0.floor());
            while x <= mn(wf - 1.0, x1.floor()) {
                let k = y as usize * w + x as usize;
                if !hit[k] && inside_wall(f, x + 0.5, y + 0.5) {
                    hit[k] = true;
                }
                x += 1.0;
            }
            y += 1.0;
        }
    }
    hit.iter().enumerate().filter(|(_, h)| **h).map(|(k, _)| k).collect()
}
/// wallShapes.ts boxArea: a polygon's area inside a box
pub fn box_area(poly: &[Pt], x0: f64, y0: f64, x1: f64, y1: f64) -> f64 {
    let mut pts = poly.to_vec();
    let cut = |pts: &mut Vec<Pt>, inside: &dyn Fn(Pt) -> bool, cross: &dyn Fn(Pt, Pt) -> Pt| {
        let mut out = vec![];
        for i in 0..pts.len() {
            let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
            let (ia, ib) = (inside(a), inside(b));
            if ia {
                out.push(a);
            }
            if ia != ib {
                out.push(cross(a, b));
            }
        }
        *pts = out;
    };
    let at_x = |x: f64| move |a: Pt, b: Pt| (x, a.1 + ((b.1 - a.1) * (x - a.0)) / (b.0 - a.0));
    let at_y = |y: f64| move |a: Pt, b: Pt| (a.0 + ((b.0 - a.0) * (y - a.1)) / (b.1 - a.1), y);
    cut(&mut pts, &|p| p.0 >= x0, &at_x(x0));
    if !pts.is_empty() {
        cut(&mut pts, &|p| p.0 <= x1, &at_x(x1));
    }
    if !pts.is_empty() {
        cut(&mut pts, &|p| p.1 >= y0, &at_y(y0));
    }
    if !pts.is_empty() {
        cut(&mut pts, &|p| p.1 <= y1, &at_y(y1));
    }
    if pts.len() < 3 {
        0.0
    } else {
        ring_area2(&pts).abs() / 2.0
    }
}
/// wallShapes.ts drawnCells: the cells a wall covers (a CAD wall's by cadCells, an old drawn wall's by its area)
pub fn drawn_cells(d: &FlatWall, w: usize, h: usize) -> Vec<usize> {
    if d.cad {
        return cad_cells(d, w, h);
    }
    let n = d.pts.len();
    if n < 2 {
        return vec![];
    }
    let (wf, hf) = (w as f64, h as f64);
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in &d.pts {
        x0 = mn(x0, p.0);
        y0 = mn(y0, p.1);
        x1 = mx(x1, p.0);
        y1 = mx(y1, p.1);
    }
    let segs = if d.closed { n } else { n - 1 };
    let pts = &d.pts;
    let mut out = vec![];
    let mut y = mx(0.0, y0.floor() - 1.0);
    while y <= mn(hf - 1.0, y1.floor()) {
        let mut x = mx(0.0, x0.floor() - 1.0);
        while x <= mn(wf - 1.0, x1.floor()) {
            let mut hit = d.closed && box_area(pts, x, y, x + 1.0, y + 1.0) > 1e-6;
            let mut i = 0;
            while i < segs && !hit {
                hit = seg_box(pts[i], pts[(i + 1) % n], x, y, x + 1.0, y + 1.0);
                i += 1;
            }
            if hit {
                out.push(y as usize * w + x as usize);
            }
            x += 1.0;
        }
        y += 1.0;
    }
    out
}

// ---------- checking ----------

/// a flag, spawn or end zone tile under any of these cells?
fn covers_marks(cells: &[usize], w: usize, tiles: &[String]) -> bool {
    cells.iter().any(|&k| tiles.get(k / w).and_then(|row| row.encode_utf16().nth(k % w)).map_or(false, |c| "RBYrb[]".encode_utf16().any(|m| m == c)))
}
/// cad.ts wallsProblem: why these walls can't go on a w × h map, or None
pub fn walls_problem(ws: &[FlatWall], w: usize, h: usize, tiles: Option<&[String]>) -> Option<String> {
    if ws.is_empty() {
        return Some("Nothing is left of it.".into());
    }
    let n = wall_pts(ws);
    if n > CAD_MAX_PTS {
        return Some(format!("Too many points once curves are flattened ({n}, {CAD_MAX_PTS} at most). Simplify it."));
    }
    let (wf, hf) = (w as f64, h as f64);
    for f in ws {
        for r in std::iter::once(&f.pts).chain(f.holes.iter().flatten()) {
            for p in r {
                if !(p.0 >= 0.0 && p.1 >= 0.0 && p.0 <= wf && p.1 <= hf) {
                    return Some("It goes past the edge of the map.".into());
                }
            }
            if self_crosses(r, f.closed) {
                return Some("It crosses itself.".into());
            }
        }
        if f.closed {
            let a = ring_area2(&f.pts).abs() / 2.0 - f.holes.iter().flatten().fold(0.0, |s, r| s + ring_area2(r).abs() / 2.0);
            if a < 0.05 {
                return Some("The shape is too thin.".into());
            }
        } else if perimeter(&f.pts, false) < 0.1 {
            return Some("The line is too short.".into());
        }
    }
    if let Some(tiles) = tiles {
        for f in ws {
            if f.ghost {
                continue;
            }
            if covers_marks(&cad_cells(f, w, h), w, tiles) {
                return Some("It covers a flag, spawn or end zone.".into());
            }
        }
    }
    None
}
/// wallShapes.ts polyProblem of an old drawn wall's points (already numbers)
fn poly_problem_pts(pts: &[Pt], closed: bool, w: usize, h: usize, tiles: Option<&[String]>) -> Option<String> {
    let n = pts.len();
    let segs = if closed { n } else { n - 1 };
    for i in 0..segs {
        let (a, b) = (pts[i], pts[(i + 1) % n]);
        if crate::room::js_hypot(b.0 - a.0, b.1 - a.1) < DRAWN_MIN_SEG {
            return Some("Two points are too close together.".into());
        }
    }
    for i in 0..segs {
        for j in i + 1..segs {
            if j == i + 1 || (closed && i == 0 && j == segs - 1) {
                continue;
            }
            if segs_meet(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]) {
                return Some("It crosses itself.".into());
            }
        }
    }
    if closed && ring_area2(pts).abs() / 2.0 < 0.05 {
        return Some("The shape is too thin.".into());
    }
    if let Some(tiles) = tiles {
        let d = FlatWall { pts: pts.to_vec(), closed, ..Default::default() };
        if covers_marks(&drawn_cells(&d, w, h), w, tiles) {
            return Some("It covers a flag, spawn or end zone.".into());
        }
    }
    None
}
/// wallShapes.ts polyProblem: an old drawn wall (raw JSON) on a w × h map; its points when it is fine
fn poly_problem(d: &Value, w: usize, h: usize, tiles: Option<&[String]>) -> Result<Vec<Pt>, String> {
    let Some(list) = d.get("pts").and_then(|p| p.as_array()) else { return Err("Not a shape.".into()) };
    let closed = truthy(&d["closed"]);
    let n = list.len();
    if n < if closed { 3 } else { 2 } {
        return Err(if closed { "A shape needs at least 3 points." } else { "A line needs at least 2 points." }.into());
    }
    if n > DRAWN_MAX_PTS {
        return Err(format!("Too many points ({DRAWN_MAX_PTS} at most)."));
    }
    let mut pts = vec![];
    for p in list {
        let (Some(x), Some(y)) = (p.as_array().and_then(|a| a.first()).and_then(|v| v.as_f64()), p.as_array().and_then(|a| a.get(1)).and_then(|v| v.as_f64())) else {
            return Err("Not a shape.".into());
        };
        if x < 0.0 || y < 0.0 || x > w as f64 || y > h as f64 {
            return Err("It goes past the edge of the map.".into());
        }
        pts.push((x, y));
    }
    match poly_problem_pts(&pts, closed, w, h, tiles) {
        Some(why) => Err(why),
        None => Ok(pts),
    }
}
/// wallShapes.ts cadProblem: a CAD shape (raw JSON) on a w × h map; its cleaned node when it is fine
pub fn cad_problem(d: &Value, w: usize, h: usize, tiles: Option<&[String]>) -> Result<CadNode, String> {
    let Some(c) = clean_cad(d, &mut 0, 0) else { return Err("Not a shape.".into()) };
    if node_count(&c) > CAD_MAX_NODES {
        return Err(format!("Too many parts ({CAD_MAX_NODES} at most)."));
    }
    if let Some(pts) = &c.pts {
        let n = pts.len();
        if n < if c.closed { 3 } else { 2 } {
            return Err(if c.closed { "A shape needs at least 3 points." } else { "A line needs at least 2 points." }.into());
        }
        if n > DRAWN_MAX_PTS {
            return Err(format!("Too many points ({DRAWN_MAX_PTS} at most)."));
        }
        if pts.iter().any(|p| p.0 < 0.0 || p.1 < 0.0 || p.0 > w as f64 || p.1 > h as f64) {
            return Err("It goes past the edge of the map.".into());
        }
        if let Some(why) = poly_problem_pts(pts, c.closed, w, h, None) {
            return Err(why);
        }
    }
    match walls_problem(&resolve_node(&c, w as f64, h as f64, 0), w, h, tiles) {
        Some(why) => Err(why),
        None => Ok(c),
    }
}
/// a drawn entry that passed its checks: a CAD shape (cleaned) or an old drawn wall's points
enum Checked {
    Cad(CadNode),
    Legacy(Vec<Pt>),
}
fn check_drawn(d: &Value, w: usize, h: usize, tiles: Option<&[String]>) -> Result<Checked, String> {
    if d.is_object() && is_cad_raw(d) {
        return cad_problem(d, w, h, tiles).map(Checked::Cad);
    }
    if !d.is_object() && !d.is_array() && !truthy(d) {
        return Err("Not a shape.".into());
    }
    poly_problem(d, w, h, tiles).map(Checked::Legacy)
}
/// wallShapes.ts drawnProblem: why a drawn entry (raw JSON) can't go on a w × h map, or None
pub fn drawn_problem(d: &Value, w: usize, h: usize, tiles: Option<&[String]>) -> Option<String> {
    check_drawn(d, w, h, tiles).err()
}
fn legacy_wall(d: &Value, pts: Vec<Pt>) -> FlatWall {
    FlatWall { pts, closed: truthy(&d["closed"]), mat: Mat::parse(&d["mat"]), style: d["style"].as_str().filter(|s| !s.is_empty()).map(|s| s.to_string()), ..Default::default() }
}
/// wallShapes.ts resolveDrawn: the walls MapDef.drawn (raw JSON) resolves to on a w × h map
pub fn resolve_drawn(list: &Value, w: usize, h: usize) -> Vec<FlatWall> {
    let Some(list) = list.as_array() else { return vec![] };
    let mut out = vec![];
    let mut flat = 0;
    for (i, d) in list.iter().take(DRAWN_MAX).enumerate() {
        if !d.is_object() && !d.is_array() {
            continue;
        }
        match check_drawn(d, w, h, None) {
            Err(_) => continue,
            Ok(Checked::Legacy(pts)) => out.push(legacy_wall(d, pts)),
            Ok(Checked::Cad(c)) => {
                let ws = resolve_node(&c, w as f64, h as f64, i);
                let n = wall_pts(&ws);
                if flat + n > CAD_MAP_PTS {
                    continue;
                }
                flat += n;
                out.extend(ws);
            }
        }
    }
    out
}
/// wallShapes.ts cadBudget: flattened points of a drawn list's CAD shapes
pub fn cad_budget(list: &Value, w: usize, h: usize) -> usize {
    let Some(list) = list.as_array() else { return 0 };
    list.iter().filter(|d| d.is_object() && is_cad_raw(d)).map(|d| clean_cad(d, &mut 0, 0).map_or(0, |c| wall_pts(&resolve_node(&c, w as f64, h as f64, 0)))).sum()
}

// ---------- deadly edges (room.ts pops a ball that touches one) ----------

/// cad.ts deadlyIndex: a map's deadly edges bucketed by tile
pub struct DeadlyIndex(HashMap<i64, Vec<[f64; 4]>>);
impl DeadlyIndex {
    /// None when no wall is deadly (cad.ts hasDeadly)
    pub fn build(walls: &[FlatWall]) -> Option<DeadlyIndex> {
        let mut idx: Option<HashMap<i64, Vec<[f64; 4]>>> = None;
        for w in walls {
            if !w.deadly || w.ghost {
                continue;
            }
            let idx = idx.get_or_insert_with(HashMap::new);
            let rings: Vec<&Vec<Pt>> = if w.closed { std::iter::once(&w.pts).chain(w.holes.iter().flatten()).collect() } else { vec![&w.pts] };
            for r in rings {
                let n = r.len();
                let segs = if w.closed { n } else { n.saturating_sub(1) };
                for i in 0..segs {
                    let (a, b) = (r[i], r[(i + 1) % n]);
                    let mut y = mn(a.1, b.1).floor() - 1.0;
                    while y <= mx(a.1, b.1).floor() + 1.0 {
                        let mut x = mn(a.0, b.0).floor() - 1.0;
                        while x <= mx(a.0, b.0).floor() + 1.0 {
                            idx.entry((y * 4096.0 + x) as i64).or_default().push([a.0, a.1, b.0, b.1]);
                            x += 1.0;
                        }
                        y += 1.0;
                    }
                }
            }
        }
        idx.map(DeadlyIndex)
    }
    /// cad.ts deadlyTouch: is a ball of radius r at (x, y) touching a deadly wall?
    pub fn touch(&self, x: f64, y: f64, r: f64) -> bool {
        let Some(list) = self.0.get(&((y.floor() * 4096.0 + x.floor()) as i64)) else { return false };
        list.iter().any(|&[ax, ay, bx, by]| {
            let (dx, dy) = (bx - ax, by - ay);
            let l = dx * dx + dy * dy;
            let l2 = if tr(l) { l } else { 1.0 };
            let t = mx(0.0, mn(1.0, ((x - ax) * dx + (y - ay) * dy) / l2));
            let (ex, ey) = (ax + dx * t - x, ay + dy * t - y);
            ex * ex + ey * ey <= r * r
        })
    }
}

// ---------- movable shapes (movable.ts) ----------

/// movable.ts Movables: drawn shapes as (layer, index), blocks and anvils by id, how many more were asked for
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Movables {
    pub drawn: Vec<(usize, usize)>,
    pub objs: Vec<Value>,
    pub over: usize,
}
/// a map's size as movable.ts reads it: rows, and the longest row in UTF-16 units
fn tiles_size(def: &Value) -> (usize, usize) {
    let rows = def["tiles"].as_array().map_or(&[][..], |v| &v[..]);
    (rows.iter().map(|r| r.as_str().map_or(0, crate::objects::js_len)).max().unwrap_or(0), rows.len())
}
fn closed_shape(n: &Value, w: usize, h: usize) -> bool {
    if !is_cad_raw(n) {
        return truthy(&n["closed"]);
    }
    clean_cad(n, &mut 0, 0).map_or(false, |c| resolve_node(&c, w as f64, h as f64, 0).iter().any(|f| f.closed && !f.ghost))
}
/// movable.ts movablesOf: the map's movable drawn shapes and blocks, the first MOVABLE_MAX of them
pub fn movables_of(def: &Value) -> Movables {
    let (w, h) = tiles_size(def);
    let mut out = Movables::default();
    let mut lists: Vec<&Value> = vec![&def["drawn"]];
    if let Some(ls) = def["layers"].as_array() {
        lists.extend(ls.iter().map(|l| &l["drawn"]));
    }
    for (l, list) in lists.into_iter().enumerate() {
        for (i, n) in list.as_array().map_or(&[][..], |v| &v[..]).iter().enumerate() {
            if !n.is_object() || !truthy(&n["mov"]) || truthy(&n["ghost"]) || truthy(&n["ow"]) {
                continue;
            }
            if !closed_shape(n, w, h) {
                continue;
            }
            if out.drawn.len() + out.objs.len() >= MOVABLE_MAX {
                out.over += 1;
            } else {
                out.drawn.push((l, i));
            }
        }
    }
    for o in def["objects"].as_array().map_or(&[][..], |v| &v[..]) {
        if !truthy(o) || !(o["kind"] == "anvil" || (o["kind"] == "block" && truthy(&o["params"]["mov"]))) {
            continue;
        }
        if out.drawn.len() + out.objs.len() >= MOVABLE_MAX {
            out.over += 1;
        } else {
            out.objs.push(o["id"].clone());
        }
    }
    out
}
/// movable.ts fixedDrawnOf: layer l's drawn list with its movable shapes nulled (Null when the layer has no list)
pub fn fixed_drawn_of(def: &Value, l: usize) -> Value {
    let list = if l > 0 { def["layers"].get(l - 1).map_or(&Value::Null, |x| &x["drawn"]) } else { &def["drawn"] };
    let Some(items) = list.as_array() else { return list.clone() };
    if !items.iter().any(|n| truthy(&n["mov"])) {
        return list.clone();
    }
    let mv: Vec<usize> = movables_of(def).drawn.iter().filter(|d| d.0 == l).map(|d| d.1).collect();
    Value::Array(items.iter().enumerate().map(|(i, n)| if mv.contains(&i) { Value::Null } else { n.clone() }).collect())
}


// ---------- moving shapes (cad.ts transformNode) ----------

/// cad.ts Affine: p → (a x + c y + e, b x + d y + f)
pub type Affine = [f64; 6];
/// cad.ts translate
pub fn translate(dx: f64, dy: f64) -> Affine {
    [1.0, 0.0, 0.0, 1.0, dx, dy]
}
fn affine_at(m: &Affine, p: Pt) -> Pt {
    (m[0] * p.0 + m[2] * p.1 + m[4], m[1] * p.0 + m[3] * p.1 + m[5])
}
fn is_similar(m: &Affine) -> bool {
    (m[0] * m[0] + m[1] * m[1] - (m[2] * m[2] + m[3] * m[3])).abs() < 1e-9 && (m[0] * m[2] + m[1] * m[3]).abs() < 1e-9
}
fn det_of(m: &Affine) -> f64 {
    m[0] * m[3] - m[1] * m[2]
}
/// cad.ts SYM_AX: how a kind is mirror-symmetric in its own frame (b both axes, x its own x axis, y its own y axis)
fn sym_ax(k: PrimKind) -> Option<char> {
    match k {
        K::Rect | K::Circle | K::Ellipse | K::Ring | K::Capsule | K::Cross | K::Hexes => Some('b'),
        K::Ngon | K::Tri | K::Star | K::Heart | K::Chevron | K::Funnel | K::Tear | K::Twall | K::Gear | K::Gapring => Some('y'),
        K::Arcband | K::Arrow => Some('x'),
        _ => None,
    }
}
/// cad.ts WH_KINDS: kinds sized by w and h along their own axes
fn wh_kind(k: PrimKind) -> bool {
    matches!(k, K::Rect | K::Ellipse | K::Capsule | K::Cross | K::Lwall | K::Twall | K::Arrow | K::Chevron | K::Funnel | K::Scurve | K::Wave | K::Zigzag | K::Qpipe | K::Bolt | K::Heart)
}
fn norm_deg(d: f64) -> f64 {
    snap_deg((((d % 360.0) + 540.0) % 360.0) - 180.0)
}
/// cad.ts mapCmds with its flip (a mirror turns each arc's bulge the other way)
fn map_cmds_flip(cmds: &[Cmd], f: &dyn Fn(Pt) -> Pt, flip: bool) -> Vec<Cmd> {
    map_cmds(cmds, f).into_iter().zip(cmds.iter()).map(|(c, o)| match (c, o) {
        (Cmd::A(x, y, _), Cmd::A(_, _, b)) => Cmd::A(x, y, if flip { -b } else { *b }),
        (c, _) => c,
    }).collect()
}
/// the parts an arc becomes as cubics (arcsToCubics, cubicsWith)
fn arc_parts(b: f64) -> usize {
    1f64.max(((4.0 * datan(b)).abs() / HALF_PI - 1e-9).ceil()) as usize
}
/// cad.ts arcsToCubics: a cubic Bézier in place of each quarter or less of every arc
pub fn arcs_to_cubics(cmds: &[Cmd]) -> Vec<Cmd> {
    let mut out = vec![];
    let (mut at, mut start) = ((0.0, 0.0), (0.0, 0.0));
    for c in cmds {
        if let Cmd::A(x, y, b) = *c {
            let th = 4.0 * datan(b);
            let parts = arc_parts(b);
            let (dx, dy) = (x - at.0, y - at.1);
            let d = (dx * dx + dy * dy).sqrt();
            let half = d / 2.0;
            let s = half * b;
            let off = (s * s - half * half) / (2.0 * s);
            let (cx, cy) = ((at.0 + x) / 2.0 + (dy / d) * off, (at.1 + y) / 2.0 + (-dx / d) * off);
            let k = (4.0 / 3.0) * dtan(th / parts as f64 / 4.0);
            let (mut vx, mut vy) = (at.0 - cx, at.1 - cy);
            for i in 0..parts {
                let a = th / parts as f64;
                let (co, si) = (dcos(a), dsin(a));
                let (wx, wy) = (vx * co - vy * si, vx * si + vy * co);
                let end = if i == parts - 1 { (x, y) } else { (cx + wx, cy + wy) };
                out.push(Cmd::C(snap_cad(cx + vx - vy * k), snap_cad(cy + vy + vx * k), snap_cad(cx + wx + wy * k), snap_cad(cy + wy - wx * k), snap_cad(end.0), snap_cad(end.1)));
                vx = wx;
                vy = wy;
            }
            at = (x, y);
            continue;
        }
        out.push(c.clone());
        match *c {
            Cmd::M(x, y) => {
                at = (x, y);
                start = at;
            }
            Cmd::L(x, y) => at = (x, y),
            Cmd::C(_, _, _, _, x, y) => at = (x, y),
            Cmd::Z => at = start,
            Cmd::A(..) => {}
        }
    }
    out
}
/// cad.ts transformNode: a node moved, turned, scaled, stretched, sheared or mirrored (primitives kept as primitives
/// where they can be, else paths that look the same; modifiers' positions along); Err where cad.ts would throw
pub fn transform_node(n: &CadNode, m: &Affine) -> Result<CadNode, ()> {
    if let Some(pts) = &n.pts {
        // (migrate: an old drawn wall as a path)
        let mut path: Vec<Cmd> = pts.iter().enumerate().map(|(i, p)| if i > 0 { Cmd::L(p.0, p.1) } else { Cmd::M(p.0, p.1) }).collect();
        if n.closed {
            path.push(Cmd::Z);
        }
        let mg = CadNode { pts: None, closed: false, path: Some(path), ..n.clone() };
        return transform_node(&mg, m);
    }
    let sim = is_similar(m);
    let det = det_of(m);
    let flip = det < 0.0;
    let scale = det.abs().sqrt();
    let sn = |p: Pt| {
        let q = affine_at(m, p);
        (snap_cad(q.0), snap_cad(q.1))
    };
    let mut out = n.clone();
    if let Some(path) = &n.path {
        if sim {
            out.path = Some(map_cmds_flip(path, &sn, flip));
        } else {
            let c = arcs_to_cubics(path);
            let spread = |len: usize| -> Option<Vec<usize>> {
                let mut idx = vec![];
                for (i, cm) in path.iter().enumerate() {
                    let parts = if let Cmd::A(_, _, b) = cm { arc_parts(*b) } else { 1 };
                    for _ in 0..parts {
                        idx.push(i);
                    }
                }
                (idx.len() == len).then_some(idx)
            };
            if let Some(em) = &n.em {
                out.em = spread(c.len()).map(|ix| ix.iter().map(|&i| em.get(i).copied().flatten()).collect());
            }
            if let Some(et) = &n.et {
                out.et = spread(c.len()).map(|ix| ix.iter().map(|&i| et.get(i).cloned().flatten()).collect());
            }
            out.path = Some(map_cmds(&c, &sn));
        }
    }
    if let Some(p) = &n.prim {
        let k = p.k;
        let ax = sym_ax(k);
        let c = sn((p.x, p.y));
        let turn = datan2(m[1], m[0]) / RAD;
        let rot = p.val(Key::Rot);
        let set_rot = |np: &mut Prim, d: f64| {
            let r = norm_deg(d);
            np.f[Key::Rot as usize] = if tr(r) { Some(r) } else { None };
        };
        let th = rot * RAD;
        let (co, si) = (dcos(th), dsin(th));
        let c1 = (m[0] * co + m[2] * si, m[1] * co + m[3] * si);
        let c2 = (-m[0] * si + m[2] * co, -m[1] * si + m[3] * co);
        let (l1, l2) = ((c1.0 * c1.0 + c1.1 * c1.1).sqrt(), (c2.0 * c2.0 + c2.1 * c2.1).sqrt());
        let orth = (c1.0 * c2.0 + c1.1 * c2.1).abs() < 1e-9 * 1f64.max(l1 * l2);
        if sim && (!flip || ax.is_some() || k == K::Arc) && !(flip && p.cc.is_some()) {
            let mut np = Prim { x: c.0, y: c.1, ..p.clone() };
            if k == K::Arc {
                let s0 = p.val(Key::S) + rot;
                let a = p.val(Key::A);
                np.f[Key::S as usize] = Some(norm_deg(if flip { turn - s0 - a } else { s0 + turn }));
                np.f[Key::Rot as usize] = None;
            } else {
                set_rot(&mut np, if flip { if ax == Some('x') { turn - rot } else { turn - rot + 180.0 } } else { rot + turn });
            }
            for key in [Key::W, Key::H, Key::R, Key::T, Key::Cr, Key::G] {
                if let Some(v) = p.get(key) {
                    np.f[key as usize] = Some(snap_cad(v * scale));
                }
            }
            if scale != 1.0 {
                for key in [Key::W, Key::H, Key::R, Key::T, Key::Cr, Key::G] {
                    if p.get(key).is_none() {
                        if let Some(d) = prim_default(k, key) {
                            np.f[key as usize] = Some(snap_cad(d * scale));
                        }
                    }
                }
            }
            if let Some(cc) = &p.cc {
                np.cc = Some(cc.iter().map(|r| snap_cad(r * scale)).collect());
            }
            out.prim = Some(np);
        } else if !sim && (k == K::Circle || k == K::Ellipse) && !(k == K::Ellipse && orth && (!flip || ax.is_some())) {
            let a = if k == K::Circle { 0.05f64.max(p.val(Key::R)) } else { 0.05f64.max(p.val(Key::W) / 2.0) };
            let b = if k == K::Circle { a } else { 0.05f64.max(p.val(Key::H) / 2.0) };
            let pp = a * a * c1.0 * c1.0 + b * b * c2.0 * c2.0;
            let q = a * a * c1.0 * c1.1 + b * b * c2.0 * c2.1;
            let ss = a * a * c1.1 * c1.1 + b * b * c2.1 * c2.1;
            let d = (((pp - ss) / 2.0) * ((pp - ss) / 2.0) + q * q).sqrt();
            let s1 = ((pp + ss) / 2.0 + d).sqrt();
            let s2 = 0f64.max((pp + ss) / 2.0 - d).sqrt();
            let mut np = Prim { k: K::Ellipse, x: c.0, y: c.1, f: [None; 12], cc: None };
            np.f[Key::W as usize] = Some(snap_cad(2.0 * s1));
            np.f[Key::H as usize] = Some(snap_cad(0.1f64.max(2.0 * s2)));
            set_rot(&mut np, (0.5 * datan2(2.0 * q, pp - ss)) / RAD);
            out.prim = Some(np);
        } else if !sim && wh_kind(k) && orth && (!flip || ax.is_some()) && !(flip && p.cc.is_some()) {
            let dt = c1.0 * c2.1 - c1.1 * c2.0;
            let mut np = Prim { x: c.0, y: c.1, ..p.clone() };
            np.f[Key::W as usize] = Some(snap_cad(p.val(Key::W) * l1));
            np.f[Key::H as usize] = Some(snap_cad(p.val(Key::H) * l2));
            set_rot(&mut np, datan2(c1.1, c1.0) / RAD + if dt < 0.0 && ax == Some('y') { 180.0 } else { 0.0 });
            out.prim = Some(np);
        } else {
            out.prim = None;
            let cmds = prim_path(p)?;
            out.path = Some(if sim { map_cmds_flip(&cmds, &sn, flip) } else { map_cmds(&arcs_to_cubics(&cmds), &sn) });
            if nz_kind(k) {
                out.nz = true;
            }
        }
    }
    if let Some(kids) = &n.kids {
        out.kids = Some(kids.iter().map(|k| transform_node(k, m)).collect::<Result<Vec<_>, ()>>()?);
    }
    out.mods = n.mods.iter().map(|md| match md {
        Mod::Array { n, dx, dy } => {
            let (a, o) = (affine_at(m, (*dx, *dy)), affine_at(m, (0.0, 0.0)));
            Mod::Array { n: *n, dx: snap_cad(a.0 - o.0), dy: snap_cad(a.1 - o.1) }
        }
        Mod::Radial { n, cx, cy, a } => {
            let c = sn((*cx, *cy));
            Mod::Radial { n: *n, cx: c.0, cy: c.1, a: *a }
        }
        Mod::Offset { d } => Mod::Offset { d: snap_cad(d * scale) },
        Mod::Outline { t } => Mod::Outline { t: snap_cad(t * scale) },
        Mod::Chamfer { d } => Mod::Chamfer { d: snap_cad(d * scale) },
        Mod::Fillet { r, per, fit, sq } => Mod::Fillet { r: snap_cad(r * scale), per: per.iter().map(|(i, r)| (*i, snap_cad(r * scale))).collect(), fit: *fit, sq: *sq },
        md => md.clone(),
    }).collect();
    if flip && n.ow != 0 {
        out.ow = -n.ow;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn hex(v: f64) -> Value {
        json!(format!("{:016x}", v.to_bits()))
    }
    /// JSON values equal, numbers by value
    fn same_json(a: &Value, b: &Value) -> bool {
        match (a, b) {
            (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
            (Value::Array(x), Value::Array(y)) => x.len() == y.len() && x.iter().zip(y).all(|(p, q)| same_json(p, q)),
            (Value::Object(x), Value::Object(y)) => x.len() == y.len() && x.iter().all(|(k, v)| y.get(k).map_or(false, |w| same_json(v, w))),
            _ => a == b,
        }
    }
    fn walls_json(ws: &[FlatWall]) -> Value {
        Value::Array(ws.iter().map(|w| w.to_json(&hex)).collect())
    }
    fn tiles_of(v: &Value) -> Option<Vec<String>> {
        v.as_array().map(|a| a.iter().map(|s| s.as_str().unwrap_or("").to_string()).collect())
    }
    fn usz(v: &Value) -> usize {
        v.as_u64().unwrap() as usize
    }
    /// what this port says for one dump case, in the dump's own shape
    fn answer(case: &Value) -> Value {
        let (w, h) = (usz(&case["w"]), usz(&case["h"]));
        let tiles = tiles_of(&case["tiles"]);
        if case["t"] == "n" {
            let raw = &case["raw"];
            let c = clean_cad(raw, &mut 0, 0);
            /* resolved from the cleaned node as JSON, as the server holds it */
            let held = &case["want"]["clean"];
            let hc = clean_cad(held, &mut 0, 0);
            let walls = hc.as_ref().map(|c| resolve_node(c, w as f64, h as f64, usz(&case["src"])));
            let cells: Value = walls.as_ref().map_or(Value::Null, |ws| json!(ws.iter().map(|f| drawn_cells(f, w, h)).collect::<Vec<_>>()));
            let deadly: Value = match (&walls, DeadlyIndex::build(walls.as_deref().unwrap_or(&[]))) {
                (_, Some(ix)) => json!(case["q"].as_array().unwrap().iter().map(|q| ix.touch(q[0].as_f64().unwrap(), q[1].as_f64().unwrap(), q[2].as_f64().unwrap())).collect::<Vec<_>>()),
                _ => Value::Null,
            };
            json!({
                "clean": c.as_ref().map_or(Value::Null, |c| c.to_json()),
                "count": c.as_ref().map_or(Value::Null, |c| json!(node_count(c))),
                "cad": json!(is_cad_raw(raw)),
                "walls": walls.as_ref().map_or(Value::Null, |ws| walls_json(ws)),
                "cells": cells,
                "deadly": deadly,
                "prob": drawn_problem(raw, w, h, None),
                "probT": drawn_problem(raw, w, h, tiles.as_deref()),
                "budget": cad_budget(&json!([held]), w, h),
            })
        } else {
            let def = &case["def"];
            let mv = movables_of(def);
            let nl = 1 + def["layers"].as_array().map_or(0, |l| l.len());
            let layers: Vec<Value> = (0..nl)
                .map(|l| {
                    let list = fixed_drawn_of(def, l);
                    let walls = resolve_drawn(&list, w, h);
                    let deadly = DeadlyIndex::build(&walls).map_or(Value::Null, |ix| json!(case["q"].as_array().unwrap().iter().map(|q| ix.touch(q[0].as_f64().unwrap(), q[1].as_f64().unwrap(), q[2].as_f64().unwrap())).collect::<Vec<_>>()));
                    let nulls: Vec<usize> = list.as_array().map_or(vec![], |a| a.iter().enumerate().filter(|(_, n)| n.is_null()).map(|(i, _)| i).collect());
                    json!({
                        "nulls": nulls,
                        "walls": walls_json(&walls),
                        "cells": walls.iter().map(|f| drawn_cells(f, w, h)).collect::<Vec<_>>(),
                        "budget": cad_budget(&list, w, h),
                        "deadly": deadly,
                    })
                })
                .collect();
            json!({ "mov": { "drawn": mv.drawn.iter().map(|d| json!([d.0, d.1])).collect::<Vec<_>>(), "objs": mv.objs, "over": mv.over }, "layers": layers })
        }
    }
    /// where two answers part, as a short path
    fn first_diff(a: &Value, b: &Value, at: String, out: &mut Vec<String>) {
        if out.len() >= 4 || same_json(a, b) {
            return;
        }
        match (a, b) {
            (Value::Array(x), Value::Array(y)) if x.len() == y.len() => {
                for (i, (p, q)) in x.iter().zip(y).enumerate() {
                    first_diff(p, q, format!("{at}[{i}]"), out);
                }
            }
            (Value::Object(x), Value::Object(y)) => {
                for k in x.keys().chain(y.keys().filter(|k| !x.contains_key(*k))) {
                    first_diff(x.get(k).unwrap_or(&Value::Null), y.get(k).unwrap_or(&Value::Null), format!("{at}.{k}"), out);
                }
            }
            _ => {
                let s = |v: &Value| {
                    let t = v.to_string();
                    if t.len() > 300 {
                        format!("{}...", &t[..300])
                    } else {
                        t
                    }
                };
                out.push(format!("{at}: rust {} node {}", s(a), s(b)));
            }
        }
    }
    #[test]
    fn cad_dump() {
        let Ok(path) = std::env::var("TB_CAD_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad, mut zero) = (0, 0, 0);
        let mut kinds: std::collections::BTreeMap<String, (usize, usize)> = Default::default();
        /* a -0 point coordinate read as +0 (clipper.rs's IntPoint is i64: see the top) */
        fn unsign(v: &Value) -> Value {
            match v {
                Value::String(s) if s == "8000000000000000" => json!("0000000000000000"),
                Value::Array(a) => Value::Array(a.iter().map(unsign).collect()),
                Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (k.clone(), unsign(v))).collect()),
                _ => v.clone(),
            }
        }
        for line in text.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            n += 1;
            let got = answer(&case);
            let want = &case["want"];
            let tally = kinds.entry(case["kind"].as_str().unwrap_or("?").to_string()).or_default();
            tally.0 += 1;
            if !same_json(&got, want) && same_json(&unsign(&got), &unsign(want)) {
                zero += 1;
                if zero <= 3 {
                    let mut why = vec![];
                    first_diff(&got, want, String::new(), &mut why);
                    eprintln!("case {} ({}) differs only in the sign of a zero: {}", case["name"], case["kind"], why.join("; "));
                }
            } else if !same_json(&got, want) {
                bad += 1;
                tally.1 += 1;
                if bad <= 12 {
                    let mut why = vec![];
                    first_diff(&got, want, String::new(), &mut why);
                    let input = if case["t"] == "n" { case["raw"].to_string() } else { case["name"].to_string() };
                    eprintln!("case {} ({}): {}\n  input {}", case["name"], case["kind"], why.join("\n  "), &input[..input.len().min(600)]);
                }
            }
        }
        for (k, (t, b)) in &kinds {
            eprintln!("{k}: {} of {t} identical", t - b);
        }
        eprintln!("cad dump: {} of {n} cases identical to Node, {zero} more identical but for the sign of a zero, {bad} differ", n - bad - zero);
        assert!(n > 0 && bad == 0, "{bad} of {n} cases differ");
        assert!(zero == 0 || std::env::var("TB_CAD_ZERO_SIGN_OK").is_ok(), "{zero} cases differ in the sign of a zero (TB_CAD_ZERO_SIGN_OK=1 to accept)");
    }
    /// cad.ts transformNode against Node (tools/xform-dump.ts): the moved node and its walls
    #[test]
    fn xform_dump() {
        let Ok(path) = std::env::var("TB_XFORM_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad) = (0, 0);
        let mut kinds: std::collections::BTreeMap<String, (usize, usize)> = Default::default();
        for line in text.lines() {
            let case: Value = serde_json::from_str(line).unwrap();
            n += 1;
            let node = clean_cad(&case["node"], &mut 0, 0).expect("a cleaned node");
            let m: Vec<f64> = case["m"].as_array().unwrap().iter().map(|v| v.as_f64().unwrap()).collect();
            let m: Affine = [m[0], m[1], m[2], m[3], m[4], m[5]];
            let got = match transform_node(&node, &m) {
                Ok(t) => json!({ "node": t.to_json(), "walls": walls_json(&resolve_node(&t, 1000.0, 1000.0, 0)) }),
                Err(()) => json!({ "node": null, "walls": null }),
            };
            let tally = kinds.entry(case["kind"].as_str().unwrap_or("?").to_string()).or_default();
            tally.0 += 1;
            if !same_json(&got, &case["want"]) {
                bad += 1;
                tally.1 += 1;
                if bad <= 10 {
                    let mut why = vec![];
                    first_diff(&got, &case["want"], String::new(), &mut why);
                    eprintln!("case {} ({}): {}", case["name"], case["kind"], why.join("\n  "));
                }
            }
        }
        for (k, (t, b)) in &kinds {
            eprintln!("{k}: {} of {t} identical", t - b);
        }
        eprintln!("xform dump: {} of {n} cases identical to Node, {bad} differ", n - bad);
        assert!(n > 0 && bad == 0, "{bad} of {n} cases differ");
    }
    #[test]
    fn styles() {
        for (s, want) in [("brick", Some("brick")), ("+bevel", Some("+bevel")), ("slab+rivets:0.333:#ABCDEF:n|n=-|q=bevel|e=glow:9", Some("slab+rivets:0.33:#abcdef:n|n=-|e=glow")), ("nope", None), ("+neon: .1e0", Some("+neon:0.1"))] {
            assert_eq!(clean_style(&json!(s)).as_deref(), want, "{s}");
        }
        assert!(js_str_num("0x1f") == 31.0 && js_str_num(" 1e-1 ") == 0.1 && js_str_num("inf").is_nan() && js_str_num("") == 0.0 && js_str_num(".5") == 0.5);
    }
}
