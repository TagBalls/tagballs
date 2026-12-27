//! Black and white holes as the TypeScript room plays them on a top-down map: the tiles G and w (map.ts: a black
//! hole is a spike feature with hole, holeK and holeR; a white hole a 'whitehole' feature with holeK and holeR, each
//! one's k clamped to 0.25 to 3 and its reach snapped to HOLE_RADII from MapDef.holes) and the free objects
//! 'blackhole' and 'whitehole' (objects.ts objFeatures, after every tile's feature: freeobjs.rs).
//! - The pull (physics.ts pull, from pushes before the step, in the same sum as the belts' and strips' push: belts.rs):
//!   every hole in feature order pulls a player's ball on the ground within its reach (its own, else holeRadius), with
//!   the room's set for a black hole (Classic: holePull / max(d, holeNear)^2; TagBalls: holePull (1 - d / r) /
//!   max(d, holeNear)), and always TagBalls' numbers for a white hole, which pushes (k below 0). Only players' balls:
//!   the egg, the rally ball and every other body are not pulled.
//! - A white hole's core (createWorld's feature loop, in feature order among the bumper posts and button walls): a
//!   static circle of spikeOuter at its point, friction 0.1, restitution 0.6, CAT_LIP, kind wall with sub 'core'
//!   (sim.rs Kind::Other: the pre-solve leaves it alone, a hook doesn't hold it); retuneWorld gives it the walls'
//!   restitution at every setRules (`holes_retune`).
//! - The room (room.rs): a black hole pops like a spike (FeatKind::Spike; the set's holePop, 1 in both sets); a spawn
//!   or a Swap's landing keeps 1.5 from a white hole and 1.7 from a black hole (Room.spawnClear, `hole_block`).
//!   Bots think in the Node brain (their maps there).
use super::*;
use serde_json::{json, Value};

/// physics.ts CAT_LIP: the core's filter category
const CAT_LIP: i32 = 16;
/// the core's friction and restitution (createWorld)
const CORE_FRICTION: f64 = 0.1;
const CORE_REST: f64 = 0.6;
/// map.ts HOLE_RADII
const HOLE_RADII: [f64; 4] = [2.5, 3.5, 4.5, 5.5];

/// how a hole's pull falls off (constants.ts holeRadius, holePull, holeNear, holeLaw)
#[derive(Clone, Copy, Debug)]
struct Law {
    radius: f64,
    pull: f64,
    near: f64,
    law: f64,
}
/// PHYS's (the TagBalls set): a white hole pushes with these whatever the room's set
const WHITE: Law = Law { radius: 3.5, pull: 14.0, near: 0.6, law: 0.0 };

/// one hole (physics.ts ex.holes): its point, k (below 0 a white hole), its own reach
#[derive(Clone, Debug)]
struct Hole {
    x: f64,
    y: f64,
    k: f64,
    r: Option<f64>,
    /// its layer (a multi-layer map's: it pulls only balls on that floor, physics.ts pushes' h.fl, layers.rs)
    fl: u8,
}

/// the map's holes and their cores (Room.holes)
#[derive(Clone, Debug)]
pub struct Holes {
    list: Vec<Hole>,
    /// the room's set (base phys), for the black holes
    room: Law,
    /// the black holes' features (Feature.hole)
    black: Vec<usize>,
    /// the set's holePop: a black hole pops
    pops: bool,
    /// the cores' shapes (bumpers.rs Bumpers.cores' first numbers)
    cores: Vec<i32>,
    /// PHYS.wallRestitution as retuneWorld sets it (the rules this room plays never change it)
    wall_rest: f64,
}

/// map.ts: a G or w tile's own k and reach (MapDef.holes "x,y": k clamped to 0.25 to 3, else 1; r snapped to a preset)
pub fn tile_fields(map: &Value, x: usize, y: usize, white: bool, f: &mut Value) {
    let o = &map["holes"][format!("{x},{y}")];
    let k = o["k"].as_f64().filter(|k| k.is_finite()).map_or(1.0, |k| k.min(3.0).max(0.25));
    if !white {
        f["hole"] = json!(true);
    }
    f["holeK"] = crate::objects::jnum(k);
    if white {
        f["holePush"] = json!(true);
    }
    if let Some(r) = o["r"].as_f64().filter(|r| r.is_finite()) {
        f["holeR"] = crate::objects::jnum(crate::objects::snap_preset(&HOLE_RADII, r));
    }
}

/// a white hole's core at (cx, cy): its own static body, a circle of spikeOuter (createWorld's feature loop); its
/// shape's and body's handles
pub fn core(w: i32, cx: f64, cy: f64, ph: &Value, shapes: &mut Vec<Value>) -> (i32, i32) {
    let r = ph["spikeOuter"].as_f64().unwrap_or(0.345);
    let (h, sh) = unsafe {
        let h = crate::tb2::tb_body_create(w, 0, cx as f32, cy as f32, 0.0, 0.0, 0.0, 1.0, 1);
        crate::tb2::tb_def(0.0, CORE_FRICTION as f32, CORE_REST as f32, CAT_LIP, 65535, 0, 0);
        (h, crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32))
    };
    shapes.push(json!({ "h": sh, "body": h, "type": "static", "bullet": false, "kind": "wall", "sub": "core", "id": null, "friction": CORE_FRICTION, "restitution": CORE_REST, "sensor": false, "fast": false, "round": true, "shape": "circle", "radius": r, "edge": null }));
    (sh, h)
}

/// the room's holes from its features (physics.ts createWorld: ex.holes in feature order), None when it has none
pub fn create(features: &Value, ph: &Value, cores: Vec<i32>) -> Option<Holes> {
    let mut list = vec![];
    let mut black = vec![];
    for (fi, f) in features.as_array().map_or(&[][..], |a| a.as_slice()).iter().enumerate() {
        let k = f["holeK"].as_f64().unwrap_or(1.0);
        let at = |k: f64| Hole { x: f["cx"].as_f64().unwrap_or(0.0), y: f["cy"].as_f64().unwrap_or(0.0), k, r: f["holeR"].as_f64(), fl: f["layer"].as_u64().unwrap_or(0) as u8 };
        match f["type"].as_str() {
            Some("spike") if f["hole"].as_bool() == Some(true) => {
                list.push(at(k));
                black.push(fi);
            }
            Some("whitehole") => list.push(at(-k)),
            _ => {}
        }
    }
    if list.is_empty() {
        return None;
    }
    let n = |k: &str| ph[k].as_f64().unwrap_or_else(|| panic!("no number {k}"));
    let room = Law { radius: n("holeRadius"), pull: n("holePull"), near: n("holeNear"), law: n("holeLaw") };
    Some(Holes { list, room, black, pops: n("holePop") != 0.0, cores, wall_rest: n("wallRestitution") })
}

impl Holes {
    /// retuneWorld's ex.P: a black hole pulls by the room's set from now on (physset.rs; holePop is 1 in both)
    pub fn set_law(&mut self, ph: &Value) {
        let n = |k: &str, d: f64| ph[k].as_f64().unwrap_or(d);
        self.room = Law { radius: n("holeRadius", self.room.radius), pull: n("holePull", self.room.pull), near: n("holeNear", self.room.near), law: n("holeLaw", self.room.law) };
        self.pops = n("holePop", if self.pops { 1.0 } else { 0.0 }) != 0.0;
    }
    /// physics.ts pull for every hole in turn on the ball's floor fl: the pull on a ball at (x, y), added to acc
    /// (tiles/s²)
    pub fn pull(&self, x: f64, y: f64, fl: u8, acc: &mut (f64, f64)) {
        for h in self.list.iter().filter(|h| h.fl == fl) {
            let q = if h.k < 0.0 { &WHITE } else { &self.room };
            let r = h.r.unwrap_or(q.radius);
            let (dx, dy) = (h.x - x, h.y - y);
            if dx.abs() >= r || dy.abs() >= r {
                continue;
            }
            let d = js_hypot(dx, dy);
            if d >= r || d < 1e-6 {
                continue;
            }
            let m = d.max(q.near);
            let a = if q.law != 0.0 { (h.k * q.pull) / (m * m) } else { (h.k * q.pull * (1.0 - d / r)) / m };
            acc.0 += (dx / d) * a;
            acc.1 += (dy / d) * a;
        }
    }
    /// is feature fi a black hole (Feature.hole)?
    pub(crate) fn is_black(&self, fi: usize) -> bool {
        self.black.binary_search(&fi).is_ok()
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// tileRules' spike: a black hole pops only when the set's holePop says so (both sets: 1)
    pub(crate) fn spike_pops(&self, fi: usize) -> bool {
        self.holes.as_ref().map_or(true, |h| h.pops || !h.is_black(fi))
    }
    /// Room.spawnClear's holes: within 1.5 of a white hole's point, or 1.7 of a black hole's
    pub(crate) fn hole_block(&self, fi: usize, x: f64, y: f64) -> bool {
        let Some(h) = self.holes.as_ref() else { return false };
        let f = &self.feats[fi];
        let d = (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy);
        (f.kind == FeatKind::Whitehole && d < 1.5 * 1.5) || (h.is_black(fi) && d < 1.7 * 1.7)
    }
    /// retuneWorld at setRules: the white holes' cores take the walls' restitution (every other wall shape has it
    /// already: the rules this room plays never change it), and each of their contacts' restitution is mixed again
    /// (the larger of its two shapes')
    pub(crate) fn holes_retune(&mut self) {
        let Some(h) = self.holes.as_ref() else { return };
        let (cores, rest) = (h.cores.clone(), h.wall_rest);
        for &sh in &cores {
            if let Some(Some(s)) = self.sim.shapes.get_mut(sh as usize) {
                s.restitution = rest;
            }
        }
        let shapes = &self.sim.shapes;
        for c in self.sim.contacts.values_mut() {
            if cores.contains(&c.sa) || cores.contains(&c.sb) {
                let r = |s: i32| shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(0.0, |x| x.restitution);
                c.restitution = r(c.sa).max(r(c.sb));
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// the white holes' numbers are PHYS's (constants.ts)
    #[test]
    fn white_hole_law_is_phys() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/constants.ts")).unwrap();
        let start = src.find("export const PHYS = {").unwrap();
        let block = &src[start..start + src[start..].find("\n};").unwrap()];
        for line in ["  holeRadius: 3.5,", "  holePull: 14,", "  holeNear: 0.6,", "  holeLaw: 0,", "  holePop: 1,"] {
            assert!(block.contains(line), "{line}");
        }
        assert_eq!((WHITE.radius, WHITE.pull, WHITE.near, WHITE.law), (3.5, 14.0, 0.6, 0.0));
        let map = serde_json::json!({ "holes": { "3,4": { "k": 9, "r": 4.9 }, "5,5": { "k": 0.5 } } });
        let mut f = serde_json::json!({});
        tile_fields(&map, 3, 4, false, &mut f);
        assert_eq!(f.to_string(), r#"{"hole":true,"holeK":3,"holeR":4.5}"#);
        let mut f = serde_json::json!({});
        tile_fields(&map, 5, 5, true, &mut f);
        assert_eq!(f.to_string(), r#"{"holeK":0.5,"holePush":true}"#);
        // (the test maps play, in public and custom games)
        for text in [include_str!("../maps/holes-ctf.json"), include_str!("../maps/holes-nf.json")] {
            let def: Value = serde_json::from_str(text).unwrap();
            assert!(crate::room::rotations::playable(&def) && crate::room::custom::map_problem(&def).is_none());
            let mut d = def.clone();
            // (one on a layer the map doesn't have is dropped, objects.ts cleanObject: it plays since rust-gaps-2)
            d["objects"].as_array_mut().unwrap().push(json!({ "kind": "whitehole", "x": 9, "y": 9, "layer": 1 }));
            assert!(crate::room::rotations::playable(&d));
        }
    }
}
