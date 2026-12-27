//! Free objects (MapDef.objects, shared/objects.ts) beyond the hazards' (traps.rs), item pads (items.rs) and elastic
//! bands (belts.rs), on a top-down capture the flag or neutral flag map, on the ground, as the TypeScript room plays
//! them. The index is objects.rs's (buildObjIndex, bit for bit).
//! - Features (map.ts addObjects): spikes, bumpers, boosts (a team's, and with params.aim one way only: `dir`), powerup
//!   orbs (params.pick) and portals (paired by params.to both ways, each sending you to its pair's exact point: `toAt`),
//!   after every tile's feature, the crumbling floor and the spawn areas, before the hazards'. Each is at its exact
//!   point and listed in every cell within OBJ_TOUCH of it (room.rs by_cell), so tileRules meets it once a tick (`once`).
//! - Bodies (physics.ts buildBodies' feature loop, then buildObjBodies): a free bumper's post after every tile post and
//!   button wall, with its own kick (bumpers.rs); then the one-way gates (a body of edges, each passable going its arrow's
//!   way by the one-way walls' rule: sim.rs oneway), the magnet blocks (a body of planck polygons, the sticky walls'
//!   bounce: physics.ts objMag) and the fixed wall blocks (a body of planck polygons, each its own material: sim.rs
//!   own_mat), before a one-sided band's frame.
//! - Each tick: the magnets' pull in applyInput (objMagnetNear, pieces.ts magnetAccel; before the sticky walls'), the
//!   sticky and slick blocks' edges in the sticky index (stretch.ts stickyIndex, after the drawn walls'), and blinkClear's
//!   objects (no landing in a magnet block or on a free bumper).
//! - Signs are looks only (the page shows them).
//! - Conveyor strips push in physics.ts pushes beside the tile belts (strips.rs, belts.rs); black and white holes are
//!   features here (a black hole a spike that pulls) and pull there (holes.rs), a white hole's core made in the posts'
//!   loop.
//!   Not here: movable blocks and anvils (contraptions' props), every other kind.
use crate::objects::{build_obj_index, truthy, ObjIndex, RObj, MAGNET_REACH, OBJ_TOUCH};
use serde_json::{json, Value};

/// the kinds played here (rotations.rs objects_ok)
/// (water pools: wading, water.rs; conveyor strips: strips.rs; black and white holes: holes.rs)
pub const PLAYED: [&str; 13] = ["sign", "gate", "block", "magnet", "spike", "bumper", "boost", "powerup", "portal", "water", "conveyor", "blackhole", "whitehole"];

/// one raw object of a kind played here: a block only a fixed one (movable.ts movablesOf: params.mov truthy is a prop)
pub fn played(o: &Value) -> bool {
    let Some(k) = o["kind"].as_str() else { return false };
    PLAYED.contains(&k) && !(k == "block" && truthy(&o["params"]["mov"]))
}
/// the maps they're played on: capture the flag and neutral flag (not Reach the goal: goal.rs), top-down (the caller)
pub fn map_ok(def: &Value) -> bool {
    matches!(def["mode"].as_str(), Some("ctf") | Some("nf")) && !crate::room::goal::goal_on(def)
}

/// the map's object index (None: no objects, or one Node's buildObjIndex reads otherwise: rotations.rs keeps it out)
pub fn index(map: &Value) -> Option<ObjIndex> {
    build_obj_index(map).ok().flatten()
}

/// map.ts addObjects: the objects' features (objFeatures, in map order) at their exact points, then the portal pairs
/// both ways (to the pair's cell, its exact point, the pair, twoWay; the pair an exit)
pub fn add_features(ix: Option<&ObjIndex>, features: &mut Vec<Value>, w: i64, h: i64) {
    let Some(ix) = ix else { return };
    let mut of: Vec<(usize, usize)> = vec![];
    for (oi, ty, team, extra) in ix.features() {
        let r = &ix.list[oi];
        let fi = features.len();
        let mut f = json!({ "i": fi, "type": ty, "x": (w - 1).min(r.x.floor() as i64), "y": (h - 1).min(r.y.floor() as i64), "cx": r.x, "cy": r.y, "team": team, "obj": oi });
        if let Value::Object(e) = extra {
            for (k, v) in e {
                f[k.as_str()] = v;
            }
        }
        // (on its own layer: a multi-layer map's, layers.rs; an object past the map's layers was never read)
        if r.l != 0 {
            f["layer"] = json!(r.l);
        }
        features.push(f);
        of.push((oi, fi));
    }
    let at = |oi: usize| of.iter().find(|p| p.0 == oi).map(|p| p.1);
    for (a, b) in ix.portal_pairs() {
        let (Some(fa), Some(fb)) = (at(a), at(b)) else { continue };
        for (p, q) in [(fa, fb), (fb, fa)] {
            let (qx, qy, qcx, qcy) = (features[q]["x"].clone(), features[q]["y"].clone(), features[q]["cx"].clone(), features[q]["cy"].clone());
            features[p]["to"] = json!([qx, qy]);
            features[p]["toAt"] = json!([qcx, qcy]);
            if let Some(l) = features[q]["layer"].as_i64() {
                features[p]["toLayer"] = json!(l);
            }
            features[p]["pair"] = json!(q);
            features[p]["twoWay"] = json!(true);
            features[q]["exit"] = json!(true);
        }
    }
}

/// the cells a feature is listed in (parseMap's byCell): its own, or an object's every cell within OBJ_TOUCH of its point
pub fn cells(f: &Value, x: i32, y: i32, w: i32, h: i32) -> Vec<usize> {
    if f["obj"].is_null() {
        return vec![(y * w + x) as usize];
    }
    let (cx, cy) = (f["cx"].as_f64().unwrap_or(0.0), f["cy"].as_f64().unwrap_or(0.0));
    let mut out = vec![];
    let (y0, y1) = (0f64.max((cy - OBJ_TOUCH).floor()) as i32, ((h - 1) as f64).min((cy + OBJ_TOUCH).floor()) as i32);
    let (x0, x1) = (0f64.max((cx - OBJ_TOUCH).floor()) as i32, ((w - 1) as f64).min((cx + OBJ_TOUCH).floor()) as i32);
    for yy in y0..=y1 {
        for xx in x0..=x1 {
            out.push((yy * w + xx) as usize);
        }
    }
    out
}

/// the room's free objects (Room.fo): which features are objects', a portal's landing, a boost's way, and the objects
/// a blink can't land on
#[derive(Clone, Debug, Default)]
pub struct FreeObjs {
    /// any feature an object's (map.objFeats): tileRules counts each once
    pub any: bool,
    obj: Vec<bool>,
    to_at: Vec<Option<(f64, f64)>>,
    dir: Vec<Option<(f64, f64)>>,
    /// blinkClear: the magnet blocks (point, frame, size) and the bumpers' points
    magnets: Vec<(f64, f64, f64, f64, f64, f64)>,
    bumpers: Vec<(f64, f64)>,
    /// the map has free objects (portal-sit leaves such maps the exit shove: portalsit.rs)
    pub objs: bool,
}
impl FreeObjs {
    /// from the room's features (an object's has `obj`) and its map's objects
    pub fn of(features: &Value, map: &Value) -> FreeObjs {
        let list = features.as_array().map_or(&[][..], |a| a.as_slice());
        let pt = |v: &Value| v.as_array().filter(|a| a.len() == 2).map(|a| (a[0].as_f64().unwrap_or(0.0), a[1].as_f64().unwrap_or(0.0)));
        let mut fo = FreeObjs {
            obj: list.iter().map(|f| !f["obj"].is_null()).collect(),
            to_at: list.iter().map(|f| pt(&f["toAt"])).collect(),
            dir: list.iter().map(|f| pt(&f["dir"])).collect(),
            ..Default::default()
        };
        fo.any = fo.obj.iter().any(|&o| o);
        if let Some(ix) = index(map) {
            fo.objs = !ix.list.is_empty();
            // (a boost's arrow as the object's frame, not as the feature's JSON: an arrow pointing up is (-0, -1) there,
            // and the launch keeps that zero's sign, as a Node room's does; JSON has no -0)
            for (fi, f) in list.iter().enumerate() {
                if let (Some(_), Some(r)) = (fo.dir[fi], f["obj"].as_u64().and_then(|oi| ix.list.get(oi as usize))) {
                    fo.dir[fi] = Some((r.ux, r.uy));
                }
            }
            for r in &ix.list {
                match r.kind {
                    "magnet" => fo.magnets.push((r.x, r.y, r.ux, r.uy, r.w, r.h)),
                    "bumper" | "whitehole" => fo.bumpers.push((r.x, r.y)),
                    _ => {}
                }
            }
        }
        fo
    }
    /// an object's feature (listed in several cells)
    pub fn obj(&self, fi: usize) -> bool {
        self.obj.get(fi).copied().unwrap_or(false)
    }
    /// a free portal: the exact point it sends you to (its pair's)
    pub fn to_at(&self, fi: usize) -> Option<(f64, f64)> {
        self.to_at.get(fi).copied().flatten()
    }
    /// a free boost with an arrow: the one way it launches
    pub fn dir(&self, fi: usize) -> Option<(f64, f64)> {
        self.dir.get(fi).copied().flatten()
    }
    /// physics.ts blinkClear's objects: not in a free magnet block, nor on a free bumper (or white hole)
    pub fn blink_clear(&self, x: f64, y: f64, r: f64) -> bool {
        for &(ox, oy, ux, uy, w, h) in &self.magnets {
            let (dx, dy) = (x - ox, y - oy);
            let (a, b) = (dx * ux + dy * uy, -dx * uy + dy * ux);
            if a.abs() < w / 2.0 + r && b.abs() < h / 2.0 + r {
                return false;
            }
        }
        for &(ox, oy) in &self.bumpers {
            if (ox - x) * (ox - x) + (oy - y) * (oy - y) < (r + 0.4) * (r + 0.4) {
                return false;
            }
        }
        true
    }
}

/// the objects' bodies (physics.ts): each free bumper's post, in feature order after the tile posts and button walls
/// (buildBodies' feature loop, bumpers.rs); then buildObjBodies' one-way gates, magnet blocks and fixed wall blocks, a
/// static body each kind that has any. Each gate's edge goes in `oneway` (its way and line), each block's polygon in
/// `own` with its material (a magnet's: 3, the sticky walls' bounce and nothing else, as physics.ts objMag gives it).
/// (and the magnet blocks' shapes in `mags`: physics.ts objMag, a gravity map's grip, gravity.rs sticky_grip)
pub(crate) fn bodies(w: i32, ix: Option<&ObjIndex>, base: &Value, bumpers: &mut crate::bumpers::Bumpers, shapes: &mut Vec<Value>, oneway: &mut Vec<(i32, (f64, f64, f64))>, own: &mut Vec<(i32, u8)>, mags: &mut Vec<i32>) {
    bumpers_on(w, ix, base, 0, bumpers, shapes);
    obj_bodies(w, ix, base, shapes, oneway, own, mags);
}
/// each free bumper's post on layer l, in feature order (buildBodies' feature loop: a multi-layer map's layer l after its
/// tile posts and button walls, layers.rs), with its own kick
pub(crate) fn bumpers_on(w: i32, ix: Option<&ObjIndex>, base: &Value, l: i64, bumpers: &mut crate::bumpers::Bumpers, shapes: &mut Vec<Value>) {
    let Some(ix) = ix else { return };
    let ph = &base["phys"];
    // (the bumpers' and white holes' features in objFeatures' order: the list's; a white hole's core, holes.rs)
    for r in ix.list.iter().filter(|r| (r.kind == "bumper" || r.kind == "whitehole") && r.l == l) {
        if r.kind == "whitehole" {
            bumpers.add_core(w, r.x, r.y, ph, shapes);
            continue;
        }
        let k = r.o.param("k").as_f64().unwrap_or(1.0);
        // (each post's kick by its place: a tile post's 1)
        bumpers.ks.resize(bumpers.posts.len(), 1.0);
        bumpers.add_at(w, r.x, r.y, k, shapes);
    }
}
/// buildObjBodies: the one-way gates, magnet blocks and fixed wall blocks of every layer (each solid on its own floor on
/// a multi-layer map: the caller tags the shapes by their objects' layers, the list this gives back)
pub(crate) fn obj_bodies(w: i32, ix: Option<&ObjIndex>, base: &Value, shapes: &mut Vec<Value>, oneway: &mut Vec<(i32, (f64, f64, f64))>, own: &mut Vec<(i32, u8)>, mags: &mut Vec<i32>) -> Vec<(i32, i64)> {
    let mut lm = vec![];
    let Some(ix) = ix else { return lm };
    let ph = &base["phys"];
    let (fr, rest) = (ph["wallFriction"].as_f64().unwrap_or(0.0), ph["wallRestitution"].as_f64().unwrap_or(0.0));
    let slop = base["planckSlop"].as_f64().unwrap_or(0.005);
    let on = |l: &Vec<usize>| -> Vec<&RObj> { l.iter().map(|&i| &ix.list[i]).collect() };
    let gates = on(&ix.gate);
    if !gates.is_empty() {
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for r in gates {
            let (a, b) = (r.at(0.0, -r.h / 2.0), r.at(0.0, r.h / 2.0));
            let h = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                crate::tb2::tb_shape_capsule(body, a.0 as f32, a.1 as f32, b.0 as f32, b.1 as f32, crate::world::SKIN as f32)
            };
            // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
            if h < 0 {
                continue;
            }
            shapes.push(json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "oneway", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": [a.0, a.1, b.0, b.1, 0, 0, 0, 0, 0, 0] }));
            // (passable going its way, u: beyond is position · u − c > 0)
            oneway.push((h, (r.ux, r.uy, r.x * r.ux + r.y * r.uy)));
            lm.push((h, r.l));
        }
    }
    let boxes = |list: Vec<&RObj>, mat: &dyn Fn(&RObj) -> u8, mag: bool, shapes: &mut Vec<Value>, own: &mut Vec<(i32, u8)>, lm: &mut Vec<(i32, i64)>, mags: &mut Vec<i32>| {
        if list.is_empty() {
            return;
        }
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for r in list {
            // (new Polygon(objCorners(r)): planck's hull of the corners)
            let pts = crate::room::traps::planck_hull(&r.corners(0.0), slop * slop);
            let flat: Vec<f32> = pts.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
            let h = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                crate::tb2::tb_shape_polygon(body, flat.as_ptr(), pts.len() as i32, crate::world::SKIN as f32)
            };
            let poly: Vec<[f64; 2]> = pts.iter().map(|p| [p.0, p.1]).collect();
            shapes.push(json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly }));
            own.push((h, mat(r)));
            // (a magnet block, physics.ts objMag: a gravity map's grip reads it, gravity.rs sticky_grip)
            if mag {
                mags.push(h);
            }
            lm.push((h, r.l));
        }
    };
    boxes(on(&ix.magnet), &|_| 3, true, shapes, own, &mut lm, mags);
    boxes(on(&ix.block), &block_mat, false, shapes, own, &mut lm, mags);
    lm
}
/// a fixed block's material code (cad.ts MAT_CODE of params.mat, 0 plain)
fn block_mat(r: &RObj) -> u8 {
    match r.o.param("mat").as_str() {
        Some("rubber") => 1,
        Some("cushion") => 2,
        Some("sticky") => 3,
        Some("slick") => 4,
        Some("ice") => 5,
        Some("metal") => 6,
        _ => 0,
    }
}

/// stretch.ts stickyIndex's blocks: each fixed sticky or slick block's four edges round its corners, [ax, ay, bx, by,
/// its code] (sticky.rs, after the drawn walls')
pub fn sticky_edges(ix: Option<&ObjIndex>) -> Vec<[f64; 5]> {
    let mut out = vec![];
    let Some(ix) = ix else { return out };
    for r in ix.block.iter().map(|&i| &ix.list[i]).filter(|r| r.l == 0) {
        let mt = match r.o.param("mat").as_str() {
            Some("sticky") => 3.0,
            Some("slick") => 4.0,
            _ => continue,
        };
        let c = r.corners(0.0);
        for i in 0..4 {
            let (a, b) = (c[i], c[(i + 1) % 4]);
            out.push([a.0, a.1, b.0, b.1, mt]);
        }
    }
    out
}

/// the magnet blocks' pull (physics.ts applyInput: objMagnetNear, pieces.ts magnetAccel on a top-down map), with each
/// cell's magnets in map order (the index's cells, magnets only)
pub struct Magnets {
    w: i64,
    h: i64,
    list: Vec<(f64, f64, f64, f64, f64, f64, f64)>,
    cells: std::collections::HashMap<i64, Vec<usize>>,
}
/// pieces.ts PIECE.magnetReach and magnetTop
const MAGNET_PULL_REACH: f64 = 2.0;
const MAGNET_TOP: f64 = 6.0;
/// PIECE.magnetG: a gravity map's pull, a share of its gravity
const MAGNET_G: f64 = 1.6;
impl Magnets {
    /// None on a map with no magnet block (on any layer: the index's cells are keyed by layer)
    pub fn of(ix: Option<&ObjIndex>) -> Option<Magnets> {
        let ix = ix?;
        let mut m = Magnets { w: ix.w, h: ix.h, list: vec![], cells: Default::default() };
        let mut at: Vec<(usize, usize)> = vec![];
        for &i in &ix.magnet {
            let r = &ix.list[i];
            at.push((i, m.list.len()));
            m.list.push((r.x, r.y, r.ux, r.uy, r.w, r.h, r.k));
        }
        if m.list.is_empty() {
            return None;
        }
        for (key, l) in &ix.cells {
            let own: Vec<usize> = l.iter().filter_map(|i| at.iter().find(|p| p.0 == *i).map(|p| p.1)).collect();
            if !own.is_empty() {
                m.cells.insert(*key, own);
            }
        }
        Some(m)
    }
    /// objMagnetNear: the nearest magnet in reach of a ball at (x, y) of radius rad: the unit normal toward it, the gap
    /// from the ball's surface, its pull
    fn near(&self, x: f64, y: f64, rad: f64, l: i64) -> Option<(f64, f64, f64, f64)> {
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= self.w as f64 || cy >= self.h as f64 {
            return None;
        }
        // (objsNear on the ball's own layer)
        let near = self.cells.get(&(l * self.w * self.h + cy as i64 * self.w + cx as i64))?;
        let (mut best, mut bx, mut by, mut bk) = (MAGNET_REACH + rad, 0.0, 0.0, 0.0);
        for &k in near {
            let (ox, oy, ux, uy, w, h, kk) = self.list[k];
            let (dx, dy) = (x - ox, y - oy);
            let (a, b) = (dx * ux + dy * uy, -dx * uy + dy * ux);
            let ca = js_max(-w / 2.0, js_min(w / 2.0, a));
            let cb = js_max(-h / 2.0, js_min(h / 2.0, b));
            let (qx, qy) = (ox + ux * ca - uy * cb, oy + uy * ca + ux * cb);
            let d = ((qx - x) * (qx - x) + (qy - y) * (qy - y)).sqrt();
            if d >= best || d < 1e-6 {
                continue;
            }
            best = d;
            bx = (qx - x) / d;
            by = (qy - y) / d;
            bk = kk;
        }
        if bk == 0.0 {
            return None;
        }
        Some((bx, by, js_max(0.0, best - rad), bk))
    }
    /// applyInput's free magnets: pulled toward the nearest face in reach, unless pressing away from it (dx, dy the
    /// keys' way; l the ball's floor); the velocity after
    pub fn pull(&self, x: f64, y: f64, rad: f64, l: u8, dx: f64, dy: f64, vx: f64, vy: f64) -> (f64, f64) {
        self.pull_g(x, y, rad, l, dx, dy, vx, vy, 0.0, crate::sim::DT)
    }
    pub fn pull_g(&self, x: f64, y: f64, rad: f64, l: u8, dx: f64, dy: f64, vx: f64, vy: f64, gg: f64, dt: f64) -> (f64, f64) {
        let Some((nx, ny, gap, k)) = self.near(x, y, rad, l as i64) else { return (vx, vy) };
        if (dx != 0.0 || dy != 0.0) && (dx * nx + dy * ny) / crate::room::js_hypot(dx, dy) < -0.3 {
            return (vx, vy);
        }
        let g = gap / MAGNET_PULL_REACH;
        let a = js_max(0.0, 1.0 - g * g) * k * if gg > 0.0 { MAGNET_G * gg } else { MAGNET_TOP };
        (vx + nx * a * dt, vy + ny * a * dt)
    }
}
/// Math.max and Math.min of two numbers that aren't NaN (a zero's sign as JavaScript gives it)
fn js_max(a: f64, b: f64) -> f64 {
    if a > b || (a == b && b == 0.0 && a.is_sign_positive()) { a } else { b }
}
fn js_min(a: f64, b: f64) -> f64 {
    if a < b || (a == b && b == 0.0 && a.is_sign_negative()) { a } else { b }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn freeobjs_gate_and_features() {
        // (the kinds played, a movable block not)
        assert!(played(&json!({ "kind": "gate" })) && played(&json!({ "kind": "block", "params": { "mat": "ice" } })));
        assert!(!played(&json!({ "kind": "block", "params": { "mov": 2 } })) && !played(&json!({ "kind": "spring" })) && !played(&json!({ "kind": "fan" })));
        let def = json!({ "mode": "ctf", "tiles": ["##########", "#........#", "#........#", "#........#", "##########"], "objects": [
            { "id": "a", "kind": "portal", "x": 2.5, "y": 2.25, "params": { "to": "b" } },
            { "id": "s", "kind": "spike", "x": 4, "y": 2 },
            { "id": "b", "kind": "portal", "x": 7.75, "y": 3 },
            { "id": "bo", "kind": "boost", "x": 5, "y": 3, "angle": 90, "params": { "aim": true, "team": 2 } },
            { "id": "m", "kind": "magnet", "x": 6, "y": 1.5, "w": 2 }
        ] });
        assert!(map_ok(&def));
        let ix = index(&def);
        let mut features = vec![json!({ "i": 0, "type": "flag", "x": 1, "y": 1 })];
        add_features(ix.as_ref(), &mut features, 10, 5);
        let ty: Vec<&str> = features.iter().map(|f| f["type"].as_str().unwrap()).collect();
        assert_eq!(ty, ["flag", "portal", "spike", "portal", "boost"]);
        assert_eq!(features[1]["toAt"], json!([7.75, 3.0]));
        assert_eq!(features[1]["to"], json!([7, 3]));
        assert_eq!(features[3]["pair"], json!(1));
        assert_eq!((features[4]["dir"][0].as_f64(), features[4]["dir"][1].as_f64()), (Some(0.0), Some(1.0)));
        assert_eq!(features[4]["team"], json!(2));
        // (listed in every cell within OBJ_TOUCH: x 1.6 to 3.4, y 1.35 to 3.15)
        assert_eq!(cells(&features[1], 2, 2, 10, 5).len(), 9);
        assert_eq!(cells(&features[0], 1, 1, 10, 5), vec![11]);
        let fo = FreeObjs::of(&json!(features), &def);
        assert!(fo.any && fo.obj(2) && !fo.obj(0));
        assert_eq!(fo.to_at(3), Some((2.5, 2.25)));
        assert!(!fo.blink_clear(6.0, 1.5, 0.475) && fo.blink_clear(3.0, 3.0, 0.475));
        // (a magnet pulls a ball beside it up toward its face)
        let m = Magnets::of(ix.as_ref()).unwrap();
        let (vx, vy) = m.pull(6.0, 2.8, 0.475, 0, 0.0, 0.0, 0.0, 0.0);
        assert!(vx == 0.0 && vy < 0.0);
        // (pressing away lets go)
        assert_eq!(m.pull(6.0, 2.8, 0.475, 0, 0.0, 1.0, 0.0, 0.0), (0.0, 0.0));
        // (the test maps play, in public and custom games; a movable block, an object off the ground or another mode's
        // map keeps one out)
        for text in [include_str!("../maps/objects-ctf.json"), include_str!("../maps/objects-nf.json")] {
            let def: Value = serde_json::from_str(text).unwrap();
            assert!(crate::room::rotations::playable(&def) && crate::room::custom::map_problem(&def).is_none());
            // (a top-down spring and an object on a layer the map doesn't have play since rust-gaps-2, a kicker since
            // rust-pads-2)
            for bad in [json!({ "kind": "block", "x": 9, "y": 9, "params": { "mov": 1 } }), json!({ "kind": "anvil", "x": 9, "y": 9 })] {
                let mut d = def.clone();
                d["objects"].as_array_mut().unwrap().push(bad.clone());
                assert!(!crate::room::rotations::playable(&d), "{bad}");
            }
            let mut d = def.clone();
            d["objects"].as_array_mut().unwrap().push(json!({ "kind": "kicker", "x": 9, "y": 9 }));
            assert!(crate::room::rotations::playable(&d));
            // (another mode's map plays them too since rust-gaps-1, map balls since rust-gaps-3)
            let mut d = def.clone();
            d["mode"] = json!("infect");
            assert!(crate::room::rotations::mode_playable(&d));
            d["objects"].as_array_mut().unwrap().push(json!({ "id": "o", "kind": "ball", "x": 9, "y": 9 }));
            assert!(crate::room::rotations::mode_playable(&d));
        }
    }
}
