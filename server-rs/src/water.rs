//! Water ('?' tiles and water pool objects: shared/water.ts) on a top-down map, as physics.ts applyInput wades it:
//! a ball whose center is over a water tile, or inside a pool object, is in water (wetTop: wet 1, the depth k of the
//! tile, MapDef.pieceOpts k snapped to WATER_DEPTHS, or of the deepest pool there). In water, before sand and the
//! floor's ice or mud: top speed and acceleration fall by waterMax and waterAccel times the depth, drag eases toward
//! waterDamping, and anything faster than top speed bleeds off at waterSurge per second times the depth. The floor
//! there reads as water (physics.ts floorAt), so the other team's oil isn't ice on it; and water washes an oily ball
//! clean (oilyTick). A map without water never builds any of this. Gravity maps' swimming is gwet.rs's. On a multi-layer
//! map (layers.rs) a ball wades in the water of its own layer: that layer's water tiles (at its own pieceOpts' depths)
//! and the pools on it; the oil's rules (no slick on water, water washing a ball clean) read the ground's, as physics.ts
//! layOil and oilyTick read ex.map.
use super::Room;
use crate::objects::ObjIndex;
use serde_json::Value;

/// pieces.ts WATER_DEPTHS
const WATER_DEPTHS: [f64; 3] = [0.6, 1.0, 1.5];
pub const WATER_TILE: char = '?';

pub struct Water {
    w: i64,
    h: i64,
    /// each water tile's depth by cell (0: no water tile), the ground's
    depth: Vec<f64>,
    /// a multi-layer map's: each layer's own (the ground's again first; its own pieceOpts' depths, layers.rs)
    layers: Vec<Vec<f64>>,
    /// the map's pool objects (objects.ts: the index's water list), when it has any
    pools: Option<ObjIndex>,
    /// PHYS.waterMax, waterAccel, waterDamping, waterSurge
    pub phys: (f64, f64, f64, f64),
}

/// pieces.ts pieceK for a water tile: its own depth (pieceOpts k, snapped), else 1
fn depth_at(def: &Value, x: usize, y: usize) -> f64 {
    match def["pieceOpts"][format!("{x},{y}")]["k"].as_f64() {
        Some(k) => WATER_DEPTHS.iter().fold(WATER_DEPTHS[0], |b, &v| if (v - k).abs() < (b - k).abs() { v } else { b }),
        None => 1.0,
    }
}

/// a grid's water tiles' depths (its own map's pieceOpts), and whether it has any
fn depths(def: &Value, grid: &[Vec<char>], w: i64, h: i64) -> (Vec<f64>, bool) {
    let mut depth = vec![0.0; (w * h) as usize];
    let mut any = false;
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c == WATER_TILE {
                depth[y * w as usize + x] = depth_at(def, x, y);
                any = true;
            }
        }
    }
    (depth, any)
}

/// water.ts hasWater: water tiles on the (shaped) grid, or pool objects; None without either
pub fn create(map: &Value, grid: &[Vec<char>], ph: &Value) -> Option<Water> {
    let h = grid.len() as i64;
    let w = grid.first().map_or(0, |r| r.len()) as i64;
    let (depth, any) = depths(map, grid, w, h);
    let pools = crate::objects::build_obj_index(map).ok().flatten().filter(|ix| !ix.water.is_empty());
    if !any && pools.is_none() {
        return None;
    }
    let num = |k: &str| ph[k].as_f64().unwrap_or(0.0);
    Some(Water { w, h, depth, layers: vec![], pools, phys: (num("waterMax"), num("waterAccel"), num("waterDamping"), num("waterSurge")) })
}

/// a multi-layer map's water (hasWater: a water tile on any layer, or a pool on any): each layer's tiles at the depths
/// its own view reads (waterDepthAt on the layer's MapDef, layers.rs layer_def), the pools by layer
pub fn create_layered(defs: &[Value], grids: &[Vec<Vec<char>>], map: &Value, ph: &Value) -> Option<Water> {
    let h = grids[0].len() as i64;
    let w = grids[0].first().map_or(0, |r| r.len()) as i64;
    let mut any = false;
    let mut layers = vec![];
    for (d, g) in defs.iter().zip(grids) {
        let (depth, a) = depths(d, g, w, h);
        any |= a;
        layers.push(depth);
    }
    let pools = crate::objects::build_obj_index(map).ok().flatten().filter(|ix| !ix.water.is_empty());
    if !any && pools.is_none() {
        return None;
    }
    let num = |k: &str| ph[k].as_f64().unwrap_or(0.0);
    Some(Water { w, h, depth: layers[0].clone(), layers, pools, phys: (num("waterMax"), num("waterAccel"), num("waterDamping"), num("waterSurge")) })
}

impl Water {
    /// pool objects on the map (wetSide's sampled path, gwet.rs)
    pub fn has_pools(&self) -> bool {
        self.pools.is_some()
    }
    /// water.ts wetTop: the depth of the water at (x, y) (a tile under the center, else the deepest pool there), None
    /// when dry
    /// (grid: layer l's view, the ground's on a map with one)
    pub fn wet_top(&self, grid: &[Vec<char>], x: f64, y: f64, l: u8) -> Option<f64> {
        let (cx, cy) = (x.floor(), y.floor());
        if cx >= 0.0 && cy >= 0.0 && cx < self.w as f64 && cy < self.h as f64 && grid[cy as usize][cx as usize] == WATER_TILE {
            let depth = self.layers.get(l as usize).unwrap_or(&self.depth);
            return Some(depth[(cy as i64 * self.w + cx as i64) as usize]);
        }
        // (objects.ts objWaterAt, on layer l)
        let ix = self.pools.as_ref()?;
        let near = ix.near(x, y, l as i64)?;
        let mut k = 0.0;
        for &i in near {
            let r = &ix.list[i];
            if r.kind == "water" && r.k > k && r.contains(x, y) {
                k = r.k;
            }
        }
        (k != 0.0).then_some(k)
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// how wet a ball at (x, y) is, as the depth it wades in (None: dry or no water on the map): on the ground (a
    /// multi-layer map's oil reads the ground's water, as physics.ts layOil and oilyTick do)
    pub(crate) fn water_depth_at(&self, x: f64, y: f64) -> Option<f64> {
        self.water.as_ref().and_then(|w| w.wet_top(&self.grid, x, y, 0))
    }
    /// the same on layer l (physics.ts waterHere and floorAt: wetTop on the ball's own layer view)
    pub(crate) fn water_depth_on(&self, x: f64, y: f64, l: u8) -> Option<f64> {
        self.water.as_ref().and_then(|w| w.wet_top(self.grid_on(l), x, y, l))
    }
}
