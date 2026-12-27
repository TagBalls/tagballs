//! Contraptions as shared/contraptions.ts reads them: cleanContraption and cleanBody for every kind (so the list, its
//! ids and its CT_PROPS cut are the TypeScript's for any map, whatever this room plays of it), the kinds' specs, a
//! body's parts in its own frame (partsOf, solidPartsOf), reachOf, nearBody, turnOf and the motors' angle.
use crate::cad::{self, CadNode, FlatWall};
use crate::objects::{dcos, dsin, Pt};
use crate::room::{js_hypot, js_round};
use serde_json::{json, Value};

/// contraptions.ts CT_KINDS
pub const CT_KINDS: [&str; 13] = ["spinner", "pendulum", "turnstile", "seesaw", "flap", "slider", "crate", "tramp", "bridge", "glass", "dropper", "launcher", "catapult"];
/// contraptions.ts BRIDGE_SEGS, LAUNCH_POOL
pub const BRIDGE_SEGS: (f64, f64) = (3.0, 12.0);
pub const LAUNCH_POOL: usize = 3;
pub const RAD: f64 = std::f64::consts::PI / 180.0;

/// CtFam
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fam {
    Motor,
    Hinge,
    Slide,
    Free,
    Bridge,
    Glass,
    Drop,
    Launch,
}
/// CT[kind].fam
pub fn fam_of(kind: &str) -> Fam {
    match kind {
        "spinner" | "pendulum" => Fam::Motor,
        "turnstile" | "seesaw" | "flap" | "catapult" => Fam::Hinge,
        "slider" | "tramp" => Fam::Slide,
        "crate" => Fam::Free,
        "bridge" => Fam::Bridge,
        "glass" => Fam::Glass,
        "dropper" => Fam::Drop,
        _ => Fam::Launch,
    }
}

/// CtBody as cleanBody keeps it (every size a 64th of a tile; ox, oy the body off its anchor)
#[derive(Clone, Debug, PartialEq)]
pub enum CtBody {
    Bar { w: f64, h: f64, ox: f64, oy: f64 },
    /// n 0: two bars
    Cross { w: f64, h: f64, n: u8, ox: f64, oy: f64 },
    Disc { r: f64, ox: f64, oy: f64 },
    /// t None: the default thickness (0.25)
    Arm { len: f64, r: f64, t: Option<f64>, ox: f64, oy: f64 },
    Gear { r: f64, n: f64, ox: f64, oy: f64 },
    Cad { node: Box<CadNode>, ox: f64, oy: f64 },
}

/// one contraption as cleanContraption keeps it
#[derive(Clone, Debug, Default)]
pub struct Ct {
    pub id: String,
    pub kind: &'static str,
    pub x: f64,
    pub y: f64,
    /// degrees, clockwise on screen
    pub angle: f64,
    pub layer: u8,
    pub body: Option<CtBody>,
    /// map.ts MAT_CODE, 0 none
    pub mat: u8,
    pub speed: Option<f64>,
    pub dir_neg: bool,
    pub swing: bool,
    pub a0: Option<f64>,
    pub a1: Option<f64>,
    pub linear: bool,
    pub phase: Option<f64>,
    pub amp: Option<f64>,
    pub period: Option<f64>,
    pub gear: Option<String>,
    pub ratio: Option<f64>,
    pub wire: Option<(i64, i64)>,
    /// None: run
    pub act: Option<&'static str>,
    pub deadly: bool,
    pub crush_push: bool,
    pub pass: bool,
    pub mass: Option<f64>,
    pub damp: Option<f64>,
    pub spring: Option<f64>,
    pub lim: Option<(f64, f64)>,
    pub free: bool,
    pub tilt45: bool,
    pub len: Option<f64>,
    pub k: Option<f64>,
    pub travel: Option<f64>,
    pub ex: Option<f64>,
    pub ey: Option<f64>,
    pub segs: Option<f64>,
    pub hit: Option<f64>,
    pub regrow: Option<f64>,
    pub trig: Option<&'static str>,
    pub power: Option<f64>,
    pub life: Option<f64>,
    pub vanish: Option<&'static str>,
    /// drawn as an anvil (an anvil object's prop)
    pub anvil: bool,
    /// a setting the TypeScript reads in a way not followed here (a movable's layer that is truthy but not a whole one
    /// of the map's, ctlayers.rs obj_layer): the map stays out (a see-saw's tilt list and an act named after an
    /// Object.prototype key are followed since rs-layers4)
    pub odd: bool,
}

pub(crate) fn fin(v: &Value) -> Option<f64> {
    v.as_f64().filter(|x| x.is_finite())
}
pub(crate) fn snap64(v: f64) -> f64 {
    js_round(v * 64.0) / 64.0
}
pub(crate) fn r2(v: f64) -> f64 {
    js_round(v * 100.0) / 100.0
}
fn ang_n(a: f64) -> f64 {
    let r = js_round((((a % 360.0) + 360.0) % 360.0) * 100.0) / 100.0;
    if r >= 360.0 { 0.0 } else { r }
}
fn clamp_n(v: &Value, lo: f64, hi: f64, d: f64) -> f64 {
    fin(v).map_or(d, |x| lo.max(hi.min(x)))
}
/// a material name's MAT_CODE (cad.ts CAD_MATS order, from 1), 0 none
pub(crate) fn mat_code(v: &Value) -> u8 {
    v.as_str().and_then(|s| cad::CAD_MATS.iter().position(|m| m.as_str() == s)).map_or(0, |k| k as u8 + 1)
}
fn id_ok(s: &str) -> bool {
    (1..=12).contains(&s.len()) && s.chars().all(|c| c.is_ascii_alphanumeric())
}
fn yes(v: &Value) -> bool {
    v.as_f64() == Some(1.0) || *v == json!(true)
}
/// (`o.act in WIRE_ACTS`: an Object.prototype name passes that test too)
const PROTO: [&str; 12] = ["constructor", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable", "toLocaleString", "toString", "valueOf", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__"];
/// Number(v) of a JSON value: an array through its text (String([x]) is x's own, [] and [null] are '', two or more
/// hold a comma, a true or an object is no number)
fn js_number_of(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => f64::from(u8::from(*b)),
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => crate::room::chat::js_number(s),
        Value::Array(a) => match a.as_slice() {
            [] | [Value::Null] => 0.0,
            [x @ (Value::Number(_) | Value::String(_) | Value::Array(_))] => js_number_of(x),
            _ => f64::NAN,
        },
        Value::Object(_) => f64::NAN,
    }
}
fn is_int(v: &Value) -> Option<i64> {
    v.as_f64().filter(|x| x.is_finite() && x.fract() == 0.0).map(|x| x as i64)
}

/// cleanBody (cleanStyle none: a CAD body keeps no style)
pub fn clean_body(v: &Value) -> Option<CtBody> {
    if !v.is_object() {
        return None;
    }
    let l = |k: &str, lo: f64, hi: f64, d: f64| snap64(clamp_n(&v[k], lo, hi, d));
    let (ox, oy) = (l("ox", -40.0, 40.0, 0.0), l("oy", -40.0, 40.0, 0.0));
    match v["k"].as_str() {
        Some("bar") => Some(CtBody::Bar { w: l("w", 0.1, 40.0, 4.0), h: l("h", 0.1, 40.0, 0.5), ox, oy }),
        Some("cross") => {
            let n = js_round(clamp_n(&v["n"], 2.0, 6.0, 2.0));
            Some(CtBody::Cross { w: l("w", 0.2, 40.0, 4.0), h: l("h", 0.1, 10.0, 0.4), n: if n == 2.0 { 0 } else { n as u8 }, ox, oy })
        }
        Some("disc") => Some(CtBody::Disc { r: l("r", 0.1, 20.0, 0.6), ox, oy }),
        Some("arm") => Some(CtBody::Arm { len: l("len", 0.5, 30.0, 4.0), r: l("r", 0.1, 6.0, 0.8), t: Some(l("t", 0.05, 2.0, 0.25)), ox, oy }),
        Some("gear") => Some(CtBody::Gear { r: l("r", 0.5, 20.0, 2.0), n: js_round(clamp_n(&v["n"], 4.0, 40.0, 10.0)), ox, oy }),
        Some("cad") => cad::clean_cad(&v["node"], &mut 0, 0).map(|node| CtBody::Cad { node: Box::new(node), ox, oy }),
        _ => None,
    }
}

/// cleanContraption: None for one dropped (not an object, an unknown kind, off the map, a bridge without its far end)
pub fn clean(o: &Value, w: f64, h: f64, layers: usize) -> Option<Ct> {
    if !o.is_object() {
        return None;
    }
    let kind = *CT_KINDS.iter().find(|k| o["kind"].as_str() == Some(**k))?;
    let (x, y) = (fin(&o["x"])?, fin(&o["y"])?);
    if x < 0.0 || y < 0.0 || x > w || y > h {
        return None;
    }
    let fam = fam_of(kind);
    let mut c = Ct { id: o["id"].as_str().filter(|s| id_ok(s)).unwrap_or("").to_string(), kind, x: snap64(x), y: snap64(y), angle: fin(&o["angle"]).map_or(0.0, ang_n), ..Default::default() };
    let body = clean_body(&o["body"]);
    if kind != "bridge" {
        c.body = body.clone();
    }
    let num = |k: &str, lo: f64, hi: f64| fin(&o[k]).map(|v| r2(lo.max(hi.min(v))));
    c.mat = mat_code(&o["mat"]);
    match fam {
        Fam::Motor => {
            c.speed = num("speed", 1.0, 1440.0);
            c.dir_neg = o["dir"].as_f64() == Some(-1.0);
            c.swing = o["mode"] == "swing";
            c.a0 = num("a0", -360.0, 360.0);
            c.a1 = num("a1", -360.0, 360.0);
            c.linear = o["ease"] == "linear";
            c.phase = num("phase", -360.0, 360.0);
            c.amp = num("amp", 1.0, 179.0);
            c.period = num("period", 0.2, 30.0);
            c.gear = o["gear"].as_str().filter(|g| id_ok(g) && *g != c.id).map(String::from);
            c.ratio = num("ratio", -16.0, 16.0);
            c.deadly = yes(&o["deadly"]);
            c.crush_push = o["crush"] == "push";
            c.pass = yes(&o["pass"]);
        }
        Fam::Hinge => {
            c.damp = num("damp", 0.0, 20.0);
            c.spring = num("spring", 0.0, 60.0);
            c.mass = num("mass", 0.1, 10.0);
            // (Number(o.tilt) === 45: a number, its text, or a list holding just one of those)
            c.tilt45 = kind == "seesaw" && js_number_of(&o["tilt"]) == 45.0;
            if yes(&o["free"]) {
                c.free = true;
            } else if let Some(l) = o["lim"].as_array() {
                if let (Some(a), Some(b)) = (l.first().and_then(fin), l.get(1).and_then(fin)) {
                    let (a, b) = ((-179f64).max(179f64.min(a)), (-179f64).max(179f64.min(b)));
                    c.lim = Some((r2(a.min(b)), r2(a.max(b))));
                }
            }
        }
        Fam::Slide => {
            c.damp = num("damp", 0.0, 20.0);
            c.spring = num("spring", 0.0, 60.0);
            c.mass = num("mass", 0.1, 10.0);
            c.len = num("len", 0.5, 60.0);
            c.k = num("k", 0.5, 40.0);
            c.travel = num("travel", 0.1, 4.0);
        }
        Fam::Free => {
            c.damp = num("damp", 0.0, 20.0);
            c.mass = num("mass", 0.1, 10.0);
        }
        Fam::Bridge => {
            let (ex, ey) = (fin(&o["ex"])?, fin(&o["ey"])?);
            if ex < 0.0 || ey < 0.0 || ex > w || ey > h {
                return None;
            }
            let (ex, ey) = (snap64(ex), snap64(ey));
            if js_hypot(ex - c.x, ey - c.y) < 1.0 {
                return None;
            }
            c.ex = Some(ex);
            c.ey = Some(ey);
            c.segs = fin(&o["segs"]).map(|s| js_round(BRIDGE_SEGS.0.max(BRIDGE_SEGS.1.min(s))));
            c.mass = num("mass", 0.1, 10.0);
            c.len = num("len", 1.0, 1.5);
            if let Some(CtBody::Bar { h, .. }) = body {
                c.body = Some(CtBody::Bar { w: 1.0, h: 0.1f64.max(1f64.min(h)), ox: 0.0, oy: 0.0 });
            }
        }
        Fam::Glass => {
            c.hit = num("hit", 1.0, 60.0);
            c.regrow = num("regrow", 0.0, 120.0);
        }
        Fam::Drop => {
            c.trig = ["button", "zone", "timer"].into_iter().find(|t| o["trig"] == *t);
            c.period = num("period", 0.5, 60.0);
            c.phase = num("phase", 0.0, 60.0);
            c.regrow = num("regrow", 0.5, 60.0);
            c.mass = num("mass", 0.5, 20.0);
            c.len = num("len", 1.0, 40.0);
            c.deadly = yes(&o["deadly"]);
        }
        Fam::Launch => {
            c.power = num("power", 2.0, 40.0);
            c.period = num("period", 0.3, 60.0);
            c.phase = num("phase", 0.0, 60.0);
            c.life = num("life", 0.5, 20.0);
            c.mass = num("mass", 0.5, 20.0);
            c.vanish = ["wall", "time"].into_iter().find(|t| o["vanish"] == *t);
            c.trig = ["button", "timer"].into_iter().find(|t| o["trig"] == *t);
        }
    }
    if let Some(l) = is_int(&o["layer"]).filter(|l| *l > 0 && *l as usize <= layers) {
        c.layer = l as u8;
    }
    if matches!(fam, Fam::Motor | Fam::Drop | Fam::Launch) {
        if let Some(wv) = o["wire"].as_array() {
            if let (Some(bx), Some(by)) = (wv.first().and_then(is_int), wv.get(1).and_then(is_int)) {
                if bx >= 0 && by >= 0 && (bx as f64) < w && (by as f64) < h {
                    c.wire = Some((bx, by));
                    // (an Object.prototype name is kept as the act: no rule of ctBefore's names it, so its clock runs
                    // only while `on`, which no press turns: the motor stays where it starts, ctmotor.rs)
                    c.act = ["stop", "reverse", "toggle"].into_iter().chain(PROTO).find(|a| o["act"] == *a);
                }
            }
        }
    }
    Some(c)
}

/// the dynamic bodies a contraption adds (propCount)
pub fn prop_count(c: &Ct) -> usize {
    match fam_of(c.kind) {
        Fam::Hinge | Fam::Slide | Fam::Free | Fam::Drop => 1,
        Fam::Launch => LAUNCH_POOL,
        Fam::Bridge => c.segs.unwrap_or(8.0) as usize,
        _ => 0,
    }
}

/// CT[kind].body
pub fn default_body(kind: &str) -> CtBody {
    let bar = |w: f64, h: f64, ox: f64| CtBody::Bar { w, h, ox, oy: 0.0 };
    match kind {
        "spinner" => bar(5.0, 0.5, 0.0),
        "pendulum" => CtBody::Arm { len: 4.0, r: 0.8, t: Some(0.25), ox: 0.0, oy: 0.0 },
        "turnstile" => CtBody::Cross { w: 4.0, h: 0.4, n: 0, ox: 0.0, oy: 0.0 },
        "seesaw" => bar(8.0, 0.4, 0.0),
        "flap" => bar(2.5, 0.3, 1.25),
        "slider" => bar(1.6, 1.6, 0.0),
        "crate" => bar(0.96, 0.96, 0.0),
        "tramp" => bar(3.0, 0.35, 0.0),
        "bridge" => bar(1.0, 0.3, 0.0),
        "dropper" => bar(1.4, 0.9, 0.0),
        "launcher" => CtBody::Disc { r: 0.45, ox: 0.0, oy: 0.0 },
        "catapult" => {
            let node = cad::clean_cad(&json!({ "path": [["M", -2, -0.18], ["L", 4.7, -0.18], ["L", 4.7, -0.8], ["L", 5, -0.8], ["L", 5, 0.18], ["L", -2, 0.18], ["Z"]] }), &mut 0, 0).expect("the catapult's body");
            CtBody::Cad { node: Box::new(node), ox: 0.0, oy: 0.0 }
        }
        _ => bar(3.0, 0.4, 0.0),
    }
}
pub fn body_of(c: &Ct) -> CtBody {
    c.body.clone().unwrap_or_else(|| default_body(c.kind))
}

/// a body's part in its own frame (contraptions.ts Part)
#[derive(Clone, Debug)]
pub enum Part {
    Poly(Vec<Pt>),
    Circle(f64, f64, f64),
    Wall(FlatWall),
}

/// turnOf: a turn by deg degrees as (cos, sin) from our own trig, right angles exact
pub fn turn_of(deg: f64) -> (f64, f64) {
    let tidy = |v: f64| js_round(v * 1e12) / 1e12;
    (tidy(dcos(deg * RAD)), tidy(dsin(deg * RAD)))
}
fn rot(p: Pt, c: f64, s: f64) -> Pt {
    (p.0 * c - p.1 * s, p.0 * s + p.1 * c)
}
fn bx(cx: f64, cy: f64, hw: f64, hh: f64, c: f64, s: f64) -> Vec<Pt> {
    [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh)].iter().map(|&p| rot(p, c, s)).map(|p| (p.0 + cx, p.1 + cy)).collect()
}
/// partsOf
pub fn parts_of(b: &CtBody) -> Vec<Part> {
    match b {
        CtBody::Bar { w, h, ox, oy } => vec![Part::Poly(bx(*ox, *oy, w / 2.0, h / 2.0, 1.0, 0.0))],
        CtBody::Cross { w, h, n, ox, oy } => {
            let n = if *n == 0 { 2 } else { *n };
            (0..n).map(|i| {
                let (co, si) = turn_of((180.0 / n as f64) * i as f64);
                Part::Poly(bx(*ox, *oy, w / 2.0, h / 2.0, co, si))
            }).collect()
        }
        CtBody::Disc { r, ox, oy } => vec![Part::Circle(*ox, *oy, *r)],
        CtBody::Arm { len, r, t, ox, oy } => {
            let t = t.unwrap_or(0.25);
            vec![Part::Poly(bx(ox + len / 2.0, *oy, len / 2.0, t / 2.0, 1.0, 0.0)), Part::Circle(ox + len, *oy, *r)]
        }
        CtBody::Gear { r, n, ox, oy } => {
            let node = cad::clean_cad(&json!({ "prim": { "k": "gear", "x": ox, "y": oy, "r": r, "n": n, "ir": 0.78 } }), &mut 0, 0);
            node.map_or(vec![], |nd| cad::resolve_node(&nd, 1000.0, 1000.0, 0).into_iter().filter(|w| !w.ghost).map(Part::Wall).collect())
        }
        CtBody::Cad { node, ox, oy } => cad::resolve_node(node, 1000.0, 1000.0, 0)
            .into_iter()
            .filter(|w| !w.ghost)
            .map(|mut w| {
                if *ox != 0.0 || *oy != 0.0 {
                    let sh = |p: &Pt| (p.0 + ox, p.1 + oy);
                    w.pts = w.pts.iter().map(sh).collect();
                    w.holes = w.holes.map(|hs| hs.iter().map(|h| h.iter().map(sh).collect()).collect());
                }
                Part::Wall(w)
            })
            .collect(),
    }
}
/// solidPartsOf: all of them, but a motor's arm set pass-through keeps only its weight
pub fn solid_parts_of(c: &Ct) -> Vec<Part> {
    let b = body_of(c);
    let parts = parts_of(&b);
    if c.pass && matches!(b, CtBody::Arm { .. }) && fam_of(c.kind) == Fam::Motor {
        parts.into_iter().filter(|p| matches!(p, Part::Circle(..))).collect()
    } else {
        parts
    }
}
/// reachOf: how far the body reaches from its anchor
pub fn reach_of(parts: &[Part]) -> f64 {
    let mut r = 0f64;
    for p in parts {
        match p {
            Part::Circle(x, y, pr) => r = r.max(js_hypot(*x, *y) + pr),
            Part::Poly(pts) => pts.iter().for_each(|q| r = r.max(js_hypot(q.0, q.1))),
            Part::Wall(w) => w.pts.iter().for_each(|q| r = r.max(js_hypot(q.0, q.1))),
        }
    }
    r
}
fn in_rings(rings: &[&Vec<Pt>], x: f64, y: f64) -> bool {
    let mut inside = false;
    for ring in rings {
        let n = ring.len();
        if n == 0 {
            continue;
        }
        let mut j = n - 1;
        for i in 0..n {
            let (a, b) = (ring[i], ring[j]);
            if (a.1 > y) != (b.1 > y) && x < ((b.0 - a.0) * (y - a.1)) / (b.1 - a.1) + a.0 {
                inside = !inside;
            }
            j = i;
        }
    }
    inside
}
fn dist_to_path(pts: &[Pt], closed: bool, x: f64, y: f64) -> f64 {
    let mut best = f64::INFINITY;
    let n = pts.len();
    let mut i = 0;
    while i + if closed { 0 } else { 1 } < n {
        let (a, b) = (pts[i], pts[(i + 1) % n]);
        let (dx, dy) = (b.0 - a.0, b.1 - a.1);
        let l2 = dx * dx + dy * dy;
        let t = if l2 != 0.0 { 0f64.max(1f64.min(((x - a.0) * dx + (y - a.1) * dy) / l2)) } else { 0.0 };
        best = best.min(js_hypot(a.0 + dx * t - x, a.1 + dy * t - y));
        i += 1;
    }
    best
}
/// nearBody: is (px, py) within r of the body at (x, y) turned deg?
pub fn near_body(parts: &[Part], x: f64, y: f64, deg: f64, px: f64, py: f64, r: f64) -> bool {
    let (c, s) = turn_of(-deg);
    let (lx, ly) = ((px - x) * c - (py - y) * s, (px - x) * s + (py - y) * c);
    for p in parts {
        match p {
            Part::Circle(cx, cy, pr) => {
                if (lx - cx).powi(2) + (ly - cy).powi(2) <= (pr + r).powi(2) {
                    return true;
                }
            }
            Part::Poly(pts) => {
                if in_rings(&[pts], lx, ly) || (r > 0.0 && dist_to_path(pts, true, lx, ly) <= r) {
                    return true;
                }
            }
            Part::Wall(w) => {
                let mut rings: Vec<&Vec<Pt>> = vec![];
                if w.closed {
                    rings.push(&w.pts);
                    rings.extend(w.holes.iter().flatten());
                }
                if (!rings.is_empty() && in_rings(&rings, lx, ly)) || (r > 0.0 && dist_to_path(&w.pts, w.closed, lx, ly) <= r) {
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cleaned_as_contraptions_ts() {
        let c = clean(&json!({ "id": "g1", "kind": "glass", "x": 3.3, "y": 2, "angle": -30, "body": { "k": "bar", "w": 3.01, "h": 0.4, "ox": 0 }, "hit": 4.444, "regrow": 0 }), 10.0, 10.0, 0).unwrap();
        assert_eq!((c.x, c.angle, c.hit, c.regrow), (3.296875, 330.0, Some(4.44), Some(0.0)));
        assert_eq!(c.body, Some(CtBody::Bar { w: 3.015625, h: 0.40625, ox: 0.0, oy: 0.0 }));
        assert!(clean(&json!({ "kind": "bridge", "x": 1, "y": 1, "ex": 1.5, "ey": 1 }), 10.0, 10.0, 0).is_none());
        let m = clean(&json!({ "id": "m", "kind": "spinner", "x": 1, "y": 1, "gear": "m", "wire": [2, 3.0], "act": "run", "deadly": true }), 10.0, 10.0, 0).unwrap();
        assert_eq!((m.gear.clone(), m.wire, m.act, m.deadly), (None, Some((2, 3)), None, true));
        let p = parts_of(&CtBody::Cross { w: 4.0, h: 0.4, n: 0, ox: 0.0, oy: 0.0 });
        assert_eq!(p.len(), 2);
        assert!((reach_of(&p) - js_hypot(2.0, 0.2)).abs() < 1e-12);
        assert!(near_body(&parts_of(&default_body("glass")), 5.0, 5.0, 90.0, 5.0, 6.4, 0.0));
        assert!(!near_body(&parts_of(&default_body("glass")), 5.0, 5.0, 0.0, 5.0, 6.4, 0.0));
    }
}
