//! server/botMap.ts in Rust, for the bot brain (brain_rs): what bots know about a map (travel costs per tile, islands,
//! distance fields, the route search, route costs, the clearance to the walls, the room costs, pad launches, spike gaps
//! and the gap grid), every number as the TypeScript makes it: IEEE doubles in the same order, Float32Array stores
//! rounded to f32 where the TypeScript stores into one, V8's Math.hypot, sin and cos (jsnum), the same heap order with
//! ties. The TypeScript's per-map caches (WeakMaps keyed by the parsed map or its grid) are the fields of BotData, built
//! when the TypeScript builds them, since which distance fields exist steers the route search (findPath's guide).
//! Multi-layer maps (stacked grids, stairs) as botMap.ts has them; a map whose layers carry wall pieces, drawn walls,
//! traps, objects, contraptions or props is not played here (map_ok).
//! Proof: `tb-rooms brain-map <dump>...` against server-rs/tools/brain-map-dump.ts (map_check.rs).
#![allow(clippy::too_many_arguments)]

use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

use super::consts::PHYS;
use super::jsnum;
use super::view::{FeatType, Feature, ParsedMap};
use super::world::Room;

/// a distance field (botMap.ts Float32Array from dijkstra), shared
pub type Field = Rc<[f32]>;
const INF: f32 = f32::INFINITY;
/// Math.SQRT1_2 (map.ts R2)
const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;

/* straight, then diagonal (as signs) */
pub const LIP_DIRS: [[f64; 2]; 8] = [[1.0, 0.0], [-1.0, 0.0], [0.0, -1.0], [0.0, 1.0], [1.0, -1.0], [-1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]];
/// botMap.ts:24 dirIndex: LIP_DIRS's index of the signs of d, plus one (0: none)
fn dir_index(d: (f64, f64)) -> u8 {
    let (sx, sy) = (jsnum::sign(d.0), jsnum::sign(d.1));
    for (i, q) in LIP_DIRS.iter().enumerate() {
        if q[0] == sx && q[1] == sy {
            return i as u8 + 1;
        }
    }
    0
}

/* ---------- tiles (shared/map.ts, ramps.ts, constants.ts) ---------- */
/// map.ts isSolidChar (traps.ts LASER_CHAR '¦'; spike blocks and switches)
pub fn is_solid_char(c: char) -> bool {
    matches!(c, '#' | '=' | '~' | '&' | '$' | '+' | '¦' | '£' | '¢' | '¥' | '¿' | '©')
}
/// map.ts isDiagChar
pub fn is_diag_char(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
/// map.ts CONVEYOR_DIR
fn conveyor_dir(c: char) -> Option<(f64, f64)> {
    Some(match c {
        '6' => (1.0, 0.0),
        '4' => (-1.0, 0.0),
        '8' => (0.0, -1.0),
        '2' => (0.0, 1.0),
        'f' => (R2, -R2),
        'y' => (-R2, -R2),
        'l' => (R2, R2),
        'a' => (-R2, R2),
        _ => return None,
    })
}
/// map.ts ONEWAY_DIR
fn oneway_dir(c: char) -> Option<(f64, f64)> {
    Some(match c {
        'E' => (1.0, 0.0),
        'W' => (-1.0, 0.0),
        'N' => (0.0, -1.0),
        'S' => (0.0, 1.0),
        'L' => (R2, -R2),
        'H' => (-R2, -R2),
        'C' => (R2, R2),
        'M' => (-R2, R2),
        _ => return None,
    })
}
/// ramps.ts RAMP_DIR (in its key order: CHARS / DIRS)
const RAMP_CHARS: [char; 8] = ['>', '<', '^', 'v', 'A', 'F', 'Z', 'X'];
const RAMP_DIRS: [(f64, f64); 8] = [(1.0, 0.0), (-1.0, 0.0), (0.0, -1.0), (0.0, 1.0), (-R2, -R2), (R2, -R2), (-R2, R2), (R2, R2)];
fn ramp_dir(c: char) -> Option<(f64, f64)> {
    RAMP_CHARS.iter().position(|&r| r == c).map(|i| RAMP_DIRS[i])
}
/// ramps.ts RAMP.rise
const RAMP_RISE: f64 = 0.5;
const LOW_WALL: char = '_';
const MAGNET_CHAR: char = '+';
const WATER_TILE: char = '?';
const SAND_TILE: char = '§';
const PIT_TILE: char = '°';
/// pit.ts PIT_COST
const PIT_COST: f64 = 2.0;
/// map.ts CONVEYOR_SPEEDS
const CONVEYOR_SPEEDS: [f64; 4] = [0.5, 1.0, 1.75, 2.5];

/// JavaScript truthiness of a JSON value
fn truthy(v: Option<&serde_json::Value>) -> bool {
    match v {
        None | Some(serde_json::Value::Null) => false,
        Some(serde_json::Value::Bool(b)) => *b,
        Some(serde_json::Value::Number(n)) => n.as_f64().map(|x| x != 0.0 && !x.is_nan()).unwrap_or(false),
        Some(serde_json::Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}
/// a non-empty array or object under this key of the MapDef
fn has_list(def: &serde_json::Value, k: &str) -> bool {
    match def.get(k) {
        Some(serde_json::Value::Array(a)) => !a.is_empty(),
        Some(serde_json::Value::Object(o)) => !o.is_empty(),
        _ => false,
    }
}
/// map.ts snapPreset: the first of the list nearest v
fn snap_preset(list: &[f64], v: f64) -> f64 {
    let mut b = list[0];
    for &x in list {
        if (x - v).abs() < (b - v).abs() {
            b = x;
        }
    }
    b
}
/// map.ts conveyorSpeedAt
fn conveyor_speed_at(def: &serde_json::Value, x: i32, y: i32) -> f64 {
    match def.get("conveyorSpeed").and_then(|r| r.get(format!("{x},{y}"))).and_then(|v| v.as_f64()) {
        Some(v) if v.is_finite() => snap_preset(&CONVEYOR_SPEEDS, v),
        _ => 1.0,
    }
}
/// pieces.ts pieceK for a water tile (WATER_DEPTHS) and sand.ts sandDepthAt (SAND_DEPTHS: the same list): the
/// tile's depth, 1 unset
fn depth_k(def: &serde_json::Value, x: i64, y: i64) -> f64 {
    const DEPTHS: [f64; 3] = [0.6, 1.0, 1.5];
    match def.get("pieceOpts").and_then(|o| o.get(format!("{x},{y}"))).and_then(|o| o.get("k")).and_then(|k| k.as_f64()) {
        Some(v) if v.is_finite() => DEPTHS.iter().fold(DEPTHS[0], |b, &d| if (d - v).abs() < (b - v).abs() { d } else { b }),
        _ => 1.0,
    }
}
/// botMap.ts:61 beltCost
fn belt_cost(k: f64) -> f64 {
    if k == 1.0 {
        1.6
    } else {
        1.0 + 0.6 * k
    }
}

/// the free object kinds the Rust brain plays (B1b): those whose features the parse adds (spikes, holes, bumpers,
/// boosts, powerups, portals), the walls (magnet and fixed blocks), the one-way gates, conveyor strips and water pools
/// objectCosts reads, springs and fans (objectCosts too), and what no bot reads: signs, kickers, cannons, low gravity
/// and flip zones, rails, elastic bands and tilt switches (the copy's balls come off the wire wherever those put them)
pub const OBJ_KINDS: [&str; 22] = ["tilt", "sign", "gate", "block", "magnet", "spike", "bumper", "boost", "powerup", "portal", "water", "conveyor", "blackhole", "whitehole", "spring", "fan", "kicker", "cannon", "lowg", "flip", "rail", "band"];
/// the hazards pack's objects (lasers, spike traps, saws, crushers, platforms, moving floors: hazards.rs, B1b part 2)
pub const HAZ_KINDS: [&str; 6] = ["laser", "trap", "saw", "crusher", "platform", "mfloor"];
/// a map's free objects the Rust brain plays: every object an OBJ_KINDS kind on any layer (view.rs adds each one's
/// features on its own layer's view), the hazards' kinds on a map of one floor only (a movable block is a prop)
pub fn objects_ok(d: &serde_json::Value) -> bool {
    objects_ok_on(d, false)
}
/// objects_ok, with `layer_haz` the hazards' kinds on a multi-layer map too (hazards.rs, each on its floor: a top-down
/// flag game of its own, world.rs plays_on, and map_ok's preparing; brain-last2)
pub fn objects_ok_on(d: &serde_json::Value, layer_haz: bool) -> bool {
    let flat = layer_haz || !has_list(d, "layers");
    d["objects"].as_array().map_or(true, |a| {
        a.iter().all(|o| {
            o["kind"].as_str().is_some_and(|k| OBJ_KINDS.contains(&k) || (flat && HAZ_KINDS.contains(&k))) && !(o["kind"] == "block" && truthy(o["params"].get("mov")))
        })
    })
}
/// item pads beside other free objects on a map of one floor (a flag game of its own, world.rs plays_flag): botMap.ts
/// objectCosts and parseMap make nothing of an item pad (s2_rules.rs pads_only), and the pads are items.ts itemPadsOf's
/// in object order (s2_items.rs), so the rest of the objects decide as objects_ok does (brain-props)
pub fn pads_mixed_ok(d: &serde_json::Value) -> bool {
    let Some(a) = d["objects"].as_array() else { return false };
    if has_list(d, "layers") || !a.iter().any(|o| o["kind"].as_str() == Some("item")) {
        return false;
    }
    let mut rest = d.clone();
    rest["objects"] = serde_json::Value::Array(a.iter().filter(|o| o["kind"].as_str() != Some("item")).cloned().collect());
    objects_ok(&rest)
}
/// map balls (free objects of kind `ball`, shared/spares.ts mapBallsOf) beside any other free objects a flag game of its
/// own plays (world.rs plays_flag, brain-last): the copy makes them as the room does (world.rs Room::new, s2_rules.rs
/// add_spare with a home) and parseMap makes nothing of one, so the rest of the objects decide as objects_ok or
/// pads_mixed_ok take them
pub fn balls_mixed_ok(d: &serde_json::Value, layer_haz: bool) -> bool {
    let Some(a) = d["objects"].as_array() else { return false };
    if !a.iter().any(|o| o["kind"].as_str() == Some("ball")) {
        return false;
    }
    let mut rest = d.clone();
    rest["objects"] = serde_json::Value::Array(a.iter().filter(|o| o["kind"].as_str() != Some("ball")).cloned().collect());
    objects_ok_on(&rest, layer_haz) || pads_mixed_ok(&rest) || pads_layer_ok(&rest, layer_haz)
}
/// item pads beside other free objects on a top-down multi-layer map, the hazards' kinds among them each on its floor
/// (`layer_haz`: a flag game of its own, world.rs plays_on, and map_ok's preparing): the pads are nothing to the copy's
/// parse and costs, as on one floor (pads_mixed_ok), so the rest decide as objects_ok_on takes them (tsoff-7b: recorded
/// with map balls and with a layer's hazards, every level)
pub fn pads_layer_ok(d: &serde_json::Value, layer_haz: bool) -> bool {
    let Some(a) = d["objects"].as_array() else { return false };
    if !layer_haz || !has_list(d, "layers") || !a.iter().any(|o| o["kind"].as_str() == Some("item")) {
        return false;
    }
    let mut rest = d.clone();
    rest["objects"] = serde_json::Value::Array(a.iter().filter(|o| o["kind"].as_str() != Some("item")).cloned().collect());
    objects_ok_on(&rest, true)
}
/// wall pieces and drawn walls as the brain's copy reads them (view.rs: map.ts shapeGrid, traceShaped, the drawn walls in
/// the clearance): any but a movable shape, which is a prop (shared/movable.ts, contraptions.ts); B1b
pub fn shapes_ok(def: &serde_json::Value) -> bool {
    crate::cad::movables_of(def).drawn.is_empty()
}

/// Can the Rust map kernels play this map? None of what they don't port: contraptions and props, movable shapes, the
/// hazards pack off a top-down map of one floor, free objects past objects_ok. (world.rs plays() hands
/// anything else to the network brain.)
pub fn map_ok(m: &ParsedMap) -> bool {
    // (props on a top-down map of one floor: ctGridCosts reads them where the map starts them, and the kernels read the
    // map without them otherwise, s2_mini_props.rs flag_ok; brain-props)
    let bare;
    let d = if super::s2_mini_props::flag_props(&m.def) && super::s2_mini_props::flag_ok(&m.def) {
        bare = super::s2_mini_props::without_props(&m.def);
        &bare
    } else {
        &m.def
    };
    // (a gravity map's kernels are a flat map's: botMap.ts has no gravity branch)
    for k in ["contraptions", "props"] {
        if has_list(d, k) && !(k == "contraptions" && super::s2_mini_props::props_only(d)) {
            return false;
        }
    }
    // (wall pieces and drawn walls: the parse's shaped grid, outline and materials, the drawn walls in the clearance;
    // a movable shape is a prop, contraptions.ts: B1b)
    if !shapes_ok(d) {
        return false;
    }
    // (the hazards pack, hazards.rs; B1b; on a multi-layer map each hazard on its own floor, brain-last2)
    // (free objects: on a map of one floor, top-down, only the kinds objectCosts and the parse cover, OBJ_KINDS: B1b)
    // (map balls beside them, brain-last2: botMap.ts reads nothing of a ball; refusing them here left the copy
    // unprepared, so findPath ran without prepareBotMap's distance fields and took another of two even routes)
    if has_list(d, "objects") && !objects_ok_on(d, true) && !super::s2_rules::pads_with_ok(d) && !pads_mixed_ok(d) && !pads_layer_ok(d, true) && !balls_mixed_ok(d, true) {
        return false;
    }
    // (a multi-layer map: the stacked grid, stairs and portals across layers (G1), each layer's view with its own wall
    // pieces and drawn walls (B1b); a layer's objects, props or terrain are refused; its hazard tiles and their settings
    // (`traps`) are each on its own floor, hazards.rs (brain-last2)
    if let Some(ls) = d["layers"].as_array() {
        if ls.iter().any(|l| ["objects", "contraptions", "props", "terrain", "balls"].iter().any(|k| has_list(l, k))) {
            return false;
        }
    }
    true
}

/// m.grid[y]?.[x]: None off the map (undefined)
#[inline]
fn grid_at(m: &ParsedMap, x: i64, y: i64) -> Option<char> {
    if y < 0 || x < 0 {
        return None;
    }
    m.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied()
}
/// undefined, solid or a corner: a wall to a ball
#[inline]
fn wallish(c: Option<char>) -> bool {
    match c {
        None => true,
        Some(c) => is_solid_char(c) || is_diag_char(c),
    }
}

/* ---------- the grid ---------- */

/// botMap.ts Grid (one floor)
#[derive(Clone, Debug)]
pub struct Grid {
    pub w: usize,
    pub h: usize,
    /// Infinity = blocked (Float32Array)
    pub cost: Vec<f32>,
    pub lip: Vec<u8>,
    pub oneway: Vec<u8>,
    pub ramp_in: Option<Vec<u8>>,
    /// spikes and black holes: feature indices, in the map's order
    pub spikes: Vec<usize>,
    /// a gap grid's: it has a plain grid (Grid.base)
    pub base: bool,
    pub flow: Option<Vec<f32>>,
    /// a multi-layer map's stacked grid (botMap.ts Grid.S): each layer's rows from l * s, s = the map's height plus a
    /// wall row; 0 on a map with one layer (no S)
    pub s: usize,
    /// the stairs: from a cell to the cells on the next layer it rolls on to (Grid.links); None with one layer
    pub links: Option<HashMap<i64, Vec<i64>>>,
    /// the same the other way round plus every portal, for the distance fields (Grid.back)
    pub back: Option<HashMap<i64, Vec<i64>>>,
    /// steps a stair's back edge forbids, as from * cells + to (Grid.cut); None when there are none
    pub cut: Option<std::collections::HashSet<i64>>,
    /// bot_route.rs shut_for's gates and bars: every (cell, feature) of kind Gate or Bwall, in the order its scan of
    /// every cell meets them; made on first use (the map's features and cells never change once parsed)
    pub gates: std::cell::OnceCell<Vec<(usize, usize)>>,
}
/// botMap.ts:57 cutAt: a step from k to nk crosses a cut
pub fn cut_at(g: &Grid, k: i64, nk: i64) -> bool {
    g.cut.as_ref().is_some_and(|c| c.contains(&(k * g.cost.len() as i64 + nk)))
}
/// botMap.ts:367 stackCell (one layer: the plain index)
pub fn stack_cell(g: &Grid, l: i64, x: i64, y: i64) -> i64 {
    ((if g.s != 0 { l * g.s as i64 } else { 0 }) + y) * g.w as i64 + x
}
/// botMap.ts cellLayer
pub fn cell_layer(g: &Grid, k: i64) -> i64 {
    if g.s != 0 {
        k.div_euclid(g.s as i64 * g.w as i64)
    } else {
        0
    }
}
pub fn cell_x(g: &Grid, k: i64) -> i64 {
    k % g.w as i64
}
/// botMap.ts cellY: the cell's row on its own layer
pub fn cell_y(g: &Grid, k: i64) -> i64 {
    if g.s != 0 {
        (k / g.w as i64) % g.s as i64
    } else {
        k / g.w as i64
    }
}
/// botMap.ts:373 cellFeatures (a stacked cell: its layer's view's byCell)
pub fn cell_features<'a>(m: &'a ParsedMap, g: &Grid, k: i64) -> Option<&'a [usize]> {
    if k < 0 {
        return None;
    }
    if g.s == 0 {
        return m.by_cell.get(k as usize).filter(|v| !v.is_empty()).map(|v| v.as_slice());
    }
    let (l, y) = (cell_layer(g, k), cell_y(g, k));
    if y >= m.h as i64 || l as usize >= m.n_layers() {
        return None;
    }
    m.layer_view(l).by_cell.get((y * m.w as i64 + k % g.w as i64) as usize).filter(|v| !v.is_empty()).map(|v| v.as_slice())
}

#[inline]
fn add32(a: &mut f32, v: f64) {
    *a = (*a as f64 + v) as f32;
}

/// botMap.ts:77 gridOne: one layer's grid, the features on layer `layer` its own (a map with one layer: every one)
fn grid_one(m: &ParsedMap, layer: i64) -> Grid {
    let own = |f: &super::view::Feature| f.layer.unwrap_or(0) as i64 == layer;
    let (w, h) = (m.w as usize, m.h as usize);
    let mut cost = vec![0f32; w * h];
    let spikes: Vec<usize> = m.features.iter().filter(|f| f.kind == FeatType::Spike && own(f)).map(|f| f.i).collect();
    let jump = truthy(m.def.get("jump"));
    for y in 0..h {
        for x in 0..w {
            let c = m.grid[y][x];
            let k = y * w + x;
            cost[k] = if is_solid_char(c) || is_diag_char(c) {
                INF
            } else if c == LOW_WALL {
                if jump {
                    2.0
                } else {
                    INF
                }
            } else if c == 'u' {
                3.0
            } else if c == 'z' {
                4.0
            } else if c == 'i' {
                1.6
            } else if c == WATER_TILE {
                // (water.ts waterCost(waterDepthAt): slower by the water's depth)
                (1.0 / jsnum::max(0.2, 1.0 - (1.0 - PHYS.water_max) * depth_k(&m.def, x as i64, y as i64))) as f32
            } else if c == SAND_TILE {
                // (sand.ts sandCost(sandDepthAt))
                (1.0 / jsnum::max(0.2, 1.0 - (1.0 - PHYS.sand_max) * depth_k(&m.def, x as i64, y as i64))) as f32
            } else if c == PIT_TILE && layer == 0 {
                PIT_COST as f32
            } else if conveyor_dir(c).is_some() {
                belt_cost(conveyor_speed_at(&m.def, x as i32, y as i32)) as f32
            } else {
                1.0
            };
        }
    }
    for f in &m.features {
        if !own(f) {
            continue;
        }
        let k = (f.y as i64 * w as i64 + f.x as i64) as usize;
        if f.kind == FeatType::Bumper || f.kind == FeatType::Whitehole {
            cost[k] = INF;
        } else if f.kind == FeatType::Door && cost[k] != INF {
            add32(&mut cost[k], 3.0);
        }
    }
    for &si in &spikes {
        let s = &m.features[si];
        if !s.hole {
            continue;
        }
        let n = jsnum::round(s.hole_r.unwrap_or(PHYS.hole_radius)) as i64;
        for dy in -n..=n {
            for dx in -n..=n {
                let (x, y) = (s.x as i64 + dx, s.y as i64 + dy);
                if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
                    continue;
                }
                let k = (y * w as i64 + x) as usize;
                let ring = dx.abs().max(dy.abs());
                if ring > 0 && cost[k] != INF {
                    add32(&mut cost[k], if ring == 1 { 20.0 } else if ring == 2 { 8.0 } else { 2.0 });
                }
            }
        }
    }
    for &si in &spikes {
        let s = &m.features[si];
        for dy in -2i64..=2 {
            for dx in -2i64..=2 {
                let (x, y) = (s.x as i64 + dx, s.y as i64 + dy);
                if x < 0 || y < 0 || x >= w as i64 || y >= h as i64 {
                    continue;
                }
                let k = (y * w as i64 + x) as usize;
                let ring = dx.abs().max(dy.abs());
                if ring == 0 {
                    cost[k] = INF;
                } else if cost[k] != INF {
                    add32(&mut cost[k], if ring == 1 { 10.0 } else { 2.0 });
                }
            }
        }
    }
    for f in &m.features {
        if (f.kind != FeatType::Boost && f.kind != FeatType::Bomb) || !own(f) {
            continue;
        }
        let k = (f.y as i64 * w as i64 + f.x as i64) as usize;
        if cost[k] != INF {
            add32(&mut cost[k], PAD_CHARGE);
        }
    }
    for y in 0..h as i64 {
        for x in 0..w as i64 {
            let k = (y * w as i64 + x) as usize;
            if cost[k] == INF {
                continue;
            }
            let mut walls = 0.0f64;
            for (dx, dy) in [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)] {
                if wallish(grid_at(m, x + dx, y + dy)) {
                    walls += 1.0;
                }
            }
            add32(&mut cost[k], walls * 0.4);
        }
    }
    for y in 0..h as i64 {
        for x in 0..w as i64 {
            if m.grid[y as usize][x as usize] != MAGNET_CHAR {
                continue;
            }
            for dy in -2i64..=2 {
                for dx in -2i64..=2 {
                    let k = (y + dy) * w as i64 + x + dx;
                    if x + dx < 0 || y + dy < 0 || x + dx >= w as i64 || y + dy >= h as i64 || cost[k as usize] == INF {
                        continue;
                    }
                    add32(&mut cost[k as usize], if dx.abs().max(dy.abs()) == 1 { 2.0 } else { 0.5 });
                }
            }
        }
    }
    let mut lip = vec![0u8; w * h];
    // (air.ts rampLipTiles: the last tile of each ramp)
    for y in 0..h as i64 {
        for x in 0..w as i64 {
            let c = m.grid[y as usize][x as usize];
            if let Some(d) = ramp_dir(c) {
                let (sx, sy) = (jsnum::sign(d.0) as i64, jsnum::sign(d.1) as i64);
                if grid_at(m, x + sx, y + sy) != Some(c) {
                    lip[(y * w as i64 + x) as usize] = dir_index(d);
                }
            }
        }
    }
    let mut oneway = vec![0u8; w * h];
    for y in 0..h {
        for x in 0..w {
            if let Some(d) = oneway_dir(m.grid[y][x]) {
                oneway[y * w + x] = dir_index(d);
            }
        }
    }
    // (the hazards pack, hazards.rs trapGridCosts; ctGridCosts: a props game's crates and glass; objectCosts and
    // terrainCosts: B1b; botMap.ts gridFor's order)
    // (a layer's view reads the whole map's, botHazFor(m.layers[0]): brain-last2)
    super::hazards::trap_grid_costs(m.whole.as_deref().unwrap_or(&m.def), layer, &mut cost);
    super::s2_mini_props::ct_grid_costs(m, &mut cost, layer);
    let ri = ramp_grid(m, &cost);
    let of = object_costs(m, layer, &mut cost, &mut oneway);
    let tf = terrain_costs(m, &mut cost, of);
    let flow = ramp_costs(m, &cost, tf);
    Grid { w, h, cost, lip, oneway, ramp_in: ri, spikes, base: false, flow, s: 0, links: None, back: None, cut: None, gates: Default::default() }
}

/// mapLayers.ts stairsOf: every stair with a layer to lead to, as a way up from layer l to l + 1 (x, y, dx, dy, l)
pub fn stairs_of(m: &ParsedMap) -> Vec<(i64, i64, i64, i64, i64)> {
    let n = m.n_layers() as i64;
    let up = |c: char| match c {
        '}' => Some((1, 0)),
        '{' => Some((-1, 0)),
        '!' => Some((0, -1)),
        ';' => Some((0, 1)),
        _ => None,
    };
    let down = |c: char| match c {
        '»' => Some((1, 0)),
        '«' => Some((-1, 0)),
        '¯' => Some((0, -1)),
        '¸' => Some((0, 1)),
        _ => None,
    };
    let mut out = vec![];
    for l in 0..n {
        let v = m.layer_view(l);
        for y in 0..v.h as i64 {
            for x in 0..v.w as i64 {
                let c = v.grid[y as usize][x as usize];
                if l + 1 < n {
                    if let Some(d) = up(c) {
                        out.push((x, y, d.0, d.1, l));
                    }
                }
                if l > 0 {
                    if let Some(d) = down(c) {
                        out.push((x, y, -d.0, -d.1, l - 1));
                    }
                }
            }
        }
    }
    out
}

/// botMap.ts:279 noteStairWalls: layer l's stair back edges (mapLayers.ts stairWalls), as x1, y1, x2, y2 segments for
/// its clearance; none on a map with one layer
pub fn stair_segs(m: &ParsedMap, l: i64) -> Vec<f64> {
    let mut out = vec![];
    if !m.is_layered() {
        return out;
    }
    for (sx, sy, dx, dy, sl) in stairs_of(m) {
        if sl != l || m.is_plane(sl) || m.is_plane(sl + 1) {
            continue;
        }
        let (ex, ey) = (-dy as f64, dx as f64);
        let (bx, by) = (sx as f64 + 0.5 + dx as f64 * 0.5, sy as f64 + 0.5 + dy as f64 * 0.5);
        out.extend_from_slice(&[bx - ex * 0.5, by - ey * 0.5, bx + ex * 0.5, by + ey * 0.5]);
    }
    out
}

/// botMap.ts:296 stackedGrid: every layer's own grid stacked (Grid.s), the stairs as links and, for the fields, the
/// portals too (the stair walls' clearance segments are the clearance's: noteStairWalls)
fn stacked_grid(m: &ParsedMap) -> Grid {
    let (ww, hh, nl) = (m.w as usize, m.h as usize, m.n_layers());
    let s = hh + 1;
    let n = ww * s * nl;
    let mut cost = vec![INF; n];
    let mut lip = vec![0u8; n];
    let mut oneway = vec![0u8; n];
    let mut ramp_in: Option<Vec<u8>> = None;
    let mut spikes = vec![];
    for l in 0..nl {
        let v = m.layer_view(l as i64);
        let mut g = grid_one(v, l as i64);
        for f in &m.features {
            if f.kind == FeatType::Portal && f.to.is_some() && f.layer.unwrap_or(0) as usize == l {
                let k = f.y as usize * ww + f.x as usize;
                if g.cost[k] != INF {
                    add32(&mut g.cost[k], 12.0);
                }
            }
        }
        let solid = |x: i64, y: i64| wallish(grid_at(v, x, y));
        for y in 0..v.h as i64 {
            for x in 0..ww as i64 {
                let k = (y * ww as i64 + x) as usize;
                if g.cost[k] == INF || solid(x, y) {
                    continue;
                }
                for (dx, dy) in [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)] {
                    if solid(x + dx, y + dy) && (solid(x - dx, y - dy) || solid(x - 2 * dx, y - 2 * dy)) {
                        add32(&mut g.cost[k], -0.4);
                    }
                }
            }
        }
        let o = l * s * ww;
        cost[o..o + g.cost.len()].copy_from_slice(&g.cost);
        lip[o..o + g.lip.len()].copy_from_slice(&g.lip);
        oneway[o..o + g.oneway.len()].copy_from_slice(&g.oneway);
        if let Some(r) = &g.ramp_in {
            ramp_in.get_or_insert_with(|| vec![0u8; n])[o..o + r.len()].copy_from_slice(r);
        }
        spikes.extend(g.spikes.iter().copied());
    }
    let at = |l: i64, x: i64, y: i64| -> i64 {
        if x < 0 || y < 0 || x >= ww as i64 || y >= hh as i64 || l < 0 || l >= nl as i64 {
            -1
        } else {
            (l * s as i64 + y) * ww as i64 + x
        }
    };
    let mut links: HashMap<i64, Vec<i64>> = HashMap::new();
    let mut back: HashMap<i64, Vec<i64>> = HashMap::new();
    let add = |map: &mut HashMap<i64, Vec<i64>>, a: i64, b: i64, cost: &[f32]| {
        if a < 0 || b < 0 || cost[a as usize] == INF || cost[b as usize] == INF {
            return;
        }
        let list = map.entry(a).or_default();
        if !list.contains(&b) {
            list.push(b);
        }
    };
    let mut cut = std::collections::HashSet::new();
    let nn = n as i64;
    let mut cut_both = |a: i64, b: i64| {
        if a < 0 || b < 0 {
            return;
        }
        cut.insert(a * nn + b);
        cut.insert(b * nn + a);
    };
    for (sx, sy, dx, dy, sl) in stairs_of(m) {
        let before = at(sl, sx - dx, sy - dy);
        let past = at(sl + 1, sx + dx, sy + dy);
        let lo = at(sl, sx, sy);
        let top = at(sl + 1, sx, sy);
        if lo < 0 || top < 0 || cost[lo as usize] == INF || cost[top as usize] == INF {
            continue;
        }
        add(&mut links, before, past, &cost);
        add(&mut back, past, before, &cost);
        add(&mut links, past, before, &cost);
        add(&mut back, before, past, &cost);
        if !m.is_plane(sl) && !m.is_plane(sl + 1) {
            let (ex, ey, bx, by) = (-dy, dx, sx + dx, sy + dy);
            for k in [-1i64, 0, 1] {
                cut_both(lo, at(sl, bx + ex * k, by + ey * k));
                if k == 0 {
                    continue;
                }
                cut_both(at(sl, sx + ex * k, sy + ey * k), at(sl, bx, by));
                cut_both(at(sl, sx + ex * k, sy + ey * k), at(sl, bx + ex * k, by + ey * k));
            }
        }
    }
    for f in &m.features {
        if f.kind != FeatType::Portal {
            continue;
        }
        let from = at(f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64);
        if !f.exits.is_empty() {
            for e in &f.exits {
                add(&mut back, at(e.to_layer.unwrap_or(0) as i64, e.to.0 as i64, e.to.1 as i64), from, &cost);
            }
        } else if let Some(to) = f.to {
            add(&mut back, at(f.to_layer.unwrap_or(0) as i64, to.0 as i64, to.1 as i64), from, &cost);
        }
    }
    Grid { w: ww, h: s * nl, cost, lip, oneway, ramp_in, spikes, base: false, flow: None, s, links: Some(links), back: Some(back), cut: if cut.is_empty() { None } else { Some(cut) }, gates: Default::default() }
}

/// ramps.ts rampGridOf + rampTile: the ramp tile at a cell (its arrow, how many of the same tile come before it)
fn ramp_tile(m: &ParsedMap, x: i64, y: i64) -> Option<((f64, f64), i64)> {
    let c = grid_at(m, x, y)?;
    let i = RAMP_CHARS.iter().position(|&r| r == c)?;
    let d = RAMP_DIRS[i];
    let (sx, sy) = (jsnum::sign(d.0) as i64, jsnum::sign(d.1) as i64);
    let mut k = 0i64;
    while k < 60 && grid_at(m, x - sx * (k + 1), y - sy * (k + 1)) == Some(c) {
        k += 1;
    }
    Some((d, k))
}
/// botMap.ts:168 rampGrid
fn ramp_grid(m: &ParsedMap, cost: &[f32]) -> Option<Vec<u8>> {
    let (w, h) = (m.w as i64, m.h as i64);
    let mut out: Option<Vec<u8>> = None;
    for y in 0..h {
        for x in 0..w {
            let Some((d, k)) = ramp_tile(m, x, y) else { continue };
            if k < 1 || cost[(y * w + x) as usize] == INF {
                continue;
            }
            out.get_or_insert_with(|| vec![0u8; (w * h) as usize])[(y * w + x) as usize] = dir_index(d);
        }
    }
    out
}
/// terrain.ts TERRAIN.maxSlope
const TERRAIN_MAX_SLOPE: f64 = 3.08;
/// botMap.ts:194 terrainCosts: on smooth terrain (shared/terrain.ts, the room's own port terrain.rs) a slope is a push
/// downhill kept in flow, the steepest of 3 x 3 points in each open cell, and steep ground costs a little whichever way;
/// nothing on a map without terrain (B1b)
fn terrain_costs(m: &ParsedMap, cost: &mut [f32], flow_in: Option<Vec<f32>>) -> Option<Vec<f32>> {
    // (BR_NOTERR=1, a check's control: bots that know nothing of the slopes)
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if *OFF.get_or_init(|| std::env::var("BR_NOTERR").is_ok_and(|v| v == "1")) {
        return flow_in;
    }
    let Some(t) = crate::room::terrain::terrain_of(&m.def) else { return flow_in };
    let (w, h) = (m.w as usize, m.h as usize);
    let mut flow = flow_in;
    for y in 0..h {
        for x in 0..w {
            let k = y * w + x;
            if cost[k] == INF {
                continue;
            }
            let (mut s, mut g0, mut g1) = (0.0f64, 0.0f64, 0.0f64);
            for j in 0..3 {
                for i in 0..3 {
                    let q = t.sample(x as f64 + 0.17 + i as f64 * 0.33, y as f64 + 0.17 + j as f64 * 0.33);
                    let sq = jsnum::hypot(q.hx, q.hy);
                    if sq > s {
                        s = sq;
                        g0 = q.hx;
                        g1 = q.hy;
                    }
                }
            }
            if s < 0.02 {
                continue;
            }
            let fl = flow.get_or_insert_with(|| vec![0f32; w * h * 2]);
            let push = (0.9 * s + 5.0 * jsnum::max(0.0, s - 0.2)) / s;
            fl[k * 2] = (fl[k * 2] as f64 - g0 * push) as f32;
            fl[k * 2 + 1] = (fl[k * 2 + 1] as f64 - g1 * push) as f32;
            cost[k] = (cost[k] as f64 + 0.35 * jsnum::min(s, TERRAIN_MAX_SLOPE)) as f32;
        }
    }
    flow
}
/// botMap.ts:179 rampCosts (flow from terrainCosts and objectCosts before it)
fn ramp_costs(m: &ParsedMap, cost: &[f32], flow_in: Option<Vec<f32>>) -> Option<Vec<f32>> {
    let (w, h) = (m.w as i64, m.h as i64);
    let mut flow: Option<Vec<f32>> = flow_in;
    for y in 0..h {
        for x in 0..w {
            let k = (y * w + x) as usize;
            let Some((d, _)) = ramp_tile(m, x, y) else { continue };
            if cost[k] == INF {
                continue;
            }
            let fl = flow.get_or_insert_with(|| vec![0f32; (w * h * 2) as usize]);
            fl[k * 2] = (fl[k * 2] as f64 - d.0 * RAMP_RISE) as f32;
            fl[k * 2 + 1] = (fl[k * 2 + 1] as f64 - d.1 * RAMP_RISE) as f32;
        }
    }
    flow
}
/// shared/objects.ts objWaterAt: the depth of the deepest water pool (x, y) on layer l is in, 0 when none
pub fn obj_water_at(ix: &crate::objects::ObjIndex, x: f64, y: f64, l: i64) -> f64 {
    if ix.water.is_empty() {
        return 0.0;
    }
    let Some(near) = ix.near(x, y, l) else { return 0.0 };
    let mut k = 0.0;
    for &i in near {
        let r = &ix.list[i];
        if r.kind == "water" && r.k > k && r.contains(x, y) {
            k = r.k;
        }
    }
    k
}
/// shared/objects.ts objWallCells: the cells a magnet block or fixed block covers (its middle inside it) and the cells
/// an elastic band's line crosses (a one-sided band's pocket behind it too), on layer l; None when there are none
pub fn obj_wall_cells(ix: &crate::objects::ObjIndex, l: i64) -> Option<std::collections::HashSet<usize>> {
    if ix.magnet.is_empty() && ix.band.is_empty() && ix.block.is_empty() {
        return None;
    }
    let mut out = std::collections::HashSet::new();
    for &bi in &ix.band {
        let r = &ix.list[bi];
        if r.l != l {
            continue;
        }
        let sv = r.o.param("side").as_f64();
        let side = if sv == Some(1.0) || sv == Some(-1.0) { sv.unwrap() } else { 0.0 };
        for k in 0..r.pts.len().saturating_sub(1) {
            let ((ax, ay), (bx, by)) = (r.pts[k], r.pts[k + 1]);
            let len = jsnum::hypot(bx - ax, by - ay);
            if len < 1e-9 {
                continue;
            }
            let (nx, ny) = ((by - ay) / len * side, -(bx - ax) / len * side);
            let n = (len / 0.1).ceil() as i64;
            for i in 0..=n {
                let (px, py) = (ax + ((bx - ax) * i as f64) / n as f64, ay + ((by - ay) * i as f64) / n as f64);
                for j in 0..=(if side != 0.0 { 3 } else { 0 }) {
                    let (qx, qy) = (px - nx * j as f64 * 0.5, py - ny * j as f64 * 0.5);
                    let (cx, cy) = (qx.floor(), qy.floor());
                    if cx >= 0.0 && cy >= 0.0 && cx < ix.w as f64 && cy < ix.h as f64 {
                        out.insert((cy as i64 * ix.w + cx as i64) as usize);
                    }
                }
            }
        }
    }
    for &bi in ix.magnet.iter().chain(ix.block.iter()) {
        let r = &ix.list[bi];
        if r.l != l {
            continue;
        }
        let pts = r.corners(0.0);
        let (mut x0, mut x1, mut y0, mut y1) = (pts[0].0, pts[0].0, pts[0].1, pts[0].1);
        for p in &pts[1..] {
            x0 = jsnum::min(x0, p.0);
            x1 = jsnum::max(x1, p.0);
            y0 = jsnum::min(y0, p.1);
            y1 = jsnum::max(y1, p.1);
        }
        let (ya, yb) = ((y0.floor() as i64).max(0), (y1.floor() as i64).min(ix.h - 1));
        let (xa, xb) = ((x0.floor() as i64).max(0), (x1.floor() as i64).min(ix.w - 1));
        for y in ya..=yb {
            for x in xa..=xb {
                if r.contains(x as f64 + 0.5, y as f64 + 0.5) {
                    out.insert((y * ix.w + x) as usize);
                }
            }
        }
    }
    if out.is_empty() {
        None
    } else {
        Some(out)
    }
}
/// botMap.ts:222 objectCosts: free objects on one layer's grid: magnet blocks, fixed blocks and bands are wall;
/// conveyor strips and fans cost a little and keep their push (flow); a spring's cell costs a lot; a water pool costs
/// what a water tile of its depth would (dry plain floor only); a one-way gate marks the cells along it one-way
fn object_costs(m: &ParsedMap, layer: i64, cost: &mut [f32], oneway: &mut [u8]) -> Option<Vec<f32>> {
    let ix = m.objs.as_deref()?;
    let (w, h) = (m.w as i64, m.h as i64);
    if let Some(walls) = obj_wall_cells(ix, layer) {
        for k in walls {
            cost[k] = INF;
        }
    }
    let mut flow: Option<Vec<f32>> = None;
    for y in 0..h {
        for x in 0..w {
            let k = (y * w + x) as usize;
            if cost[k] == INF {
                continue;
            }
            let (px, py) = (x as f64 + 0.5, y as f64 + 0.5);
            let Some(near) = ix.near(px, py, layer) else { continue };
            let (mut ux, mut uy) = if ix.conv.is_empty() { (0.0, 0.0) } else { crate::strips::conveyor_at(ix, px, py, layer, 0) };
            for &i in near {
                let r = &ix.list[i];
                if !r.contains(px, py) {
                    continue;
                }
                if r.kind == "fan" {
                    ux += r.ux * r.k;
                    uy += r.uy * r.k;
                } else if r.kind == "spring" {
                    add32(&mut cost[k], 6.0);
                }
            }
            if !ix.water.is_empty() && cost[k] == 1.0 {
                let d = obj_water_at(ix, px, py, layer);
                if d != 0.0 {
                    cost[k] = (1.0 / jsnum::max(0.2, 1.0 - (1.0 - PHYS.water_max) * d)) as f32;
                }
            }
            let p = jsnum::hypot(ux, uy);
            if p < 1e-6 {
                continue;
            }
            let fl = flow.get_or_insert_with(|| vec![0f32; (w * h * 2) as usize]);
            fl[k * 2] = ux as f32;
            fl[k * 2 + 1] = uy as f32;
            add32(&mut cost[k], 0.3 * p);
        }
    }
    for &gi in &ix.gate {
        let r = &ix.list[gi];
        if r.l != layer {
            continue;
        }
        let d = dir_index((jsnum::round(r.ux * 2.4) / 2.4, jsnum::round(r.uy * 2.4) / 2.4));
        // (every cell whose middle is within 0.75 of the line, along its length: a band two cells thick)
        let ext = r.h / 2.0 + 0.5;
        let (x0, x1, y0, y1) = ((r.x - ext - 1.0).floor() as i64, (r.x + ext + 1.0).ceil() as i64, (r.y - ext - 1.0).floor() as i64, (r.y + ext + 1.0).ceil() as i64);
        if d == 0 {
            continue;
        }
        for y in y0.max(0)..=y1.min(h - 1) {
            for x in x0.max(0)..=x1.min(w - 1) {
                let (dx, dy) = (x as f64 + 0.5 - r.x, y as f64 + 0.5 - r.y);
                let (across, along) = (dx * r.ux + dy * r.uy, -dx * r.uy + dy * r.ux);
                let k = (y * w + x) as usize;
                if across.abs() < 0.75 && along.abs() < r.h / 2.0 + 0.25 && cost[k] != INF {
                    oneway[k] = d;
                }
            }
        }
    }
    flow
}
/// botMap.ts:269 against
#[inline]
fn against(flow: &[f32], k: usize, dx: f64, dy: f64) -> f64 {
    let fx = flow[k * 2] as f64;
    let fy = flow[k * 2 + 1] as f64;
    if fx == 0.0 && fy == 0.0 {
        return 0.0;
    }
    let dot = (dx * fx + dy * fy) / (if dx != 0.0 && dy != 0.0 { 1.414 } else { 1.0 });
    if dot < 0.0 {
        -dot * 2.5
    } else {
        0.0
    }
}

/* ---------- the heap (botMap.ts TypedHeap: the same order, ties included) ---------- */
#[derive(Default, Clone)]
struct Heap {
    f: Vec<f64>,
    k: Vec<i32>,
    n: usize,
    top: f64,
}
impl Heap {
    #[inline]
    fn push(&mut self, f: f64, k: i32) {
        if self.n == self.k.len() {
            self.f.push(0.0);
            self.k.push(0);
        }
        let mut i = self.n;
        self.n += 1;
        while i > 0 {
            let p = (i - 1) >> 1;
            if self.f[p] <= f {
                break;
            }
            self.f[i] = self.f[p];
            self.k[i] = self.k[p];
            i = p;
        }
        self.f[i] = f;
        self.k[i] = k;
    }
    #[inline]
    fn pop(&mut self) -> i32 {
        let k = self.k[0];
        self.top = self.f[0];
        self.n -= 1;
        let n = self.n;
        let lf = self.f[n];
        let lk = self.k[n];
        if n > 0 {
            let mut i = 0usize;
            loop {
                let l = i * 2 + 1;
                let r = l + 1;
                let mut m = usize::MAX;
                let mut mf = lf;
                if l < n && self.f[l] < mf {
                    m = l;
                    mf = self.f[l];
                }
                if r < n && self.f[r] < mf {
                    m = r;
                }
                if m == usize::MAX {
                    break;
                }
                self.f[i] = self.f[m];
                self.k[i] = self.k[m];
                i = m;
            }
            self.f[i] = lf;
            self.k[i] = lk;
        }
        k
    }
}

/* ---------- launches ---------- */

/// botMap.ts Launch: where a pad throws a ball rolling over it each of 8 ways (index (dx+1)*3+(dy+1)), how far, and
/// (padroute, bot.ts) its flight time in tiles
#[derive(Clone, Debug, PartialEq)]
pub struct Launch {
    pub land: [i32; 9],
    pub len: [f32; 9],
    pub tc: Option<[f32; 9]>,
}
pub const PAD_CHARGE: f64 = 5.0;
pub struct LaunchTune {
    pub turn: f64,
    pub fly: f64,
}
pub const LAUNCH_TUNE: LaunchTune = LaunchTune { turn: 2.5, fly: 0.35 };

/// botMap.ts:433 launchesFor
fn launches_for(m: &ParsedMap, g: &Grid, keep: Option<&std::collections::HashSet<usize>>) -> Vec<(usize, Launch)> {
    let (w, h) = (m.w as i64, m.h as i64);
    let solid = |x: f64, y: f64| wallish(grid_at(m, x.floor() as i64, y.floor() as i64));
    // (the spikes by cell as one index over the map, each cell's in the spikes' order: a hash map here was most of a
    // build on a map of many pads among spikes, 13,518 boosts in 3.8 s; the same spikes, so the same launches)
    let by_cell = SpikeCells::new(m, &g.spikes);
    // (a cell with no spike within two cells answers no at once: the same answer, without the 25 lookups)
    let spiky = by_cell.near_mask(w, h);
    let near = |x: f64, y: f64| -> bool {
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        if cx >= 0 && cy >= 0 && cx < w && cy < h && !spiky[(cy * w + cx) as usize] {
            return false;
        }
        for yy in cy - 2..=cy + 2 {
            for xx in cx - 2..=cx + 2 {
                if xx < 0 || yy < 0 || xx >= w || yy >= h {
                    continue;
                }
                {
                    let list = by_cell.at(yy * w + xx);
                    for &si in list {
                        let s = &m.features[si];
                        if (s.cx - x).abs() < 1.3 && (s.cy - y).abs() < 1.3 && jsnum::hypot(s.cx - x, s.cy - y) < PHYS.ball_radius + PHYS.spike_outer + 0.35 {
                            return true;
                        }
                    }
                }
            }
        }
        false
    };
    let ray = |x0: f64, y0: f64, ux: f64, uy: f64| -> f64 {
        let mut len = 0.0;
        let mut s = 0.25;
        while s <= 12.0 {
            let x = x0 + ux * s;
            let y = y0 + uy * s;
            if solid(x + ux * PHYS.ball_radius, y + uy * PHYS.ball_radius) {
                break;
            }
            if near(x, y) {
                return -1.0;
            }
            len = s;
            s += 0.25;
        }
        len
    };
    // (the eight ways and the two side rays' turn, worked out once: the same values each pad worked out again)
    let (ca, sa) = (crate::jsmath::cos(0.3), crate::jsmath::sin(0.3));
    let ways: Vec<(i64, i64, f64)> = (-1i64..=1).flat_map(|dx| (-1i64..=1).map(move |dy| (dx, dy))).filter(|&(dx, dy)| dx != 0 || dy != 0).map(|(dx, dy)| (dx, dy, jsnum::hypot(dx as f64, dy as f64))).collect();
    let mut out: Vec<(usize, Launch)> = Vec::new();
    // (where each cell's launch is in `out`: a scan of `out` per pad was quadratic in the pads)
    let mut at: HashMap<usize, usize> = HashMap::new();
    for f in &m.features {
        if f.kind != FeatType::Boost || f.layer.unwrap_or(0) != 0 || keep.is_some_and(|k| !k.contains(&f.i)) {
            continue;
        }
        let mut land = [-1i32; 9];
        let mut len = [0f32; 9];
        for &(dx, dy, l) in &ways {
            {
                let ux = dx as f64 / l;
                let uy = dy as f64 / l;
                let sides = [(ux * ca - uy * sa, ux * sa + uy * ca), (ux * ca + uy * sa, -ux * sa + uy * ca)];
                let main = ray(f.cx, f.cy, ux, uy);
                if main < 4.0 || sides.iter().any(|&(sx, sy)| ray(f.cx, f.cy, sx, sy) < 0.0) {
                    continue;
                }
                let back = jsnum::max(2.0, main - 1.5);
                let lx = (f.cx + ux * back).floor() as i64;
                let ly = (f.cy + uy * back).floor() as i64;
                let k = ly * w + lx;
                if lx < 0 || ly < 0 || lx >= w || ly >= h || g.cost[k as usize] == INF {
                    continue;
                }
                let i = ((dx + 1) * 3 + (dy + 1)) as usize;
                land[i] = k as i32;
                len[i] = back as f32;
            }
        }
        let key = (f.y as i64 * w + f.x as i64) as usize;
        let launch = Launch { land, len, tc: None };
        if let Some(&i) = at.get(&key) {
            out[i].1 = launch;
        } else {
            at.insert(key, out.len());
            out.push((key, launch));
        }
    }
    out
}

/// the spikes by cell over the whole map (a compressed index: each cell's run in the spikes' order)
pub(crate) struct SpikeCells {
    start: Vec<u32>,
    list: Vec<usize>,
    /// a spike keyed off the map (a free one past an edge): looked up by its key, as the hash map did
    off: HashMap<i64, Vec<usize>>,
}
impl SpikeCells {
    pub(crate) fn new(m: &ParsedMap, spikes: &[usize]) -> SpikeCells {
        let (w, h) = (m.w as i64, m.h as i64);
        let n = (w * h).max(0) as usize;
        // (keyed as the hash map was, row times width plus column, so a spike past a row's end keys as it did)
        let key = |si: usize| -> i64 {
            let s = &m.features[si];
            s.cy.floor() as i64 * w + s.cx.floor() as i64
        };
        let cell = |si: usize| -> Option<usize> {
            let k = key(si);
            (k >= 0 && k < w * h).then_some(k as usize)
        };
        let mut start = vec![0u32; n + 1];
        let mut off: HashMap<i64, Vec<usize>> = HashMap::new();
        for &si in spikes {
            match cell(si) {
                Some(k) => start[k + 1] += 1,
                None => off.entry(key(si)).or_default().push(si),
            }
        }
        for k in 0..n {
            start[k + 1] += start[k];
        }
        let mut fill = start.clone();
        let mut list = vec![0usize; start[n] as usize];
        for &si in spikes {
            if let Some(k) = cell(si) {
                list[fill[k] as usize] = si;
                fill[k] += 1;
            }
        }
        SpikeCells { start, list, off }
    }
    /// each cell of a w by h map: whether a cell within two (in the map) has a spike keyed to it
    pub(crate) fn near_mask(&self, w: i64, h: i64) -> Vec<bool> {
        let n = (w * h).max(0) as usize;
        let mut out = vec![false; n];
        for k in 0..n.min(self.start.len().saturating_sub(1)) {
            if self.start[k + 1] == self.start[k] {
                continue;
            }
            let (kx, ky) = (k as i64 % w, k as i64 / w);
            for yy in (ky - 2).max(0)..=(ky + 2).min(h - 1) {
                for xx in (kx - 2).max(0)..=(kx + 2).min(w - 1) {
                    out[(yy * w + xx) as usize] = true;
                }
            }
        }
        out
    }
    /// the spikes keyed k
    pub(crate) fn at(&self, k: i64) -> &[usize] {
        if k < 0 || k as usize + 1 >= self.start.len() {
            return self.off.get(&k).map_or(&[], |v| v.as_slice());
        }
        &self.list[self.start[k as usize] as usize..self.start[k as usize + 1] as usize]
    }
}

/* ---------- the route search ---------- */

/// botMap.ts ExtraBase: the plan's dangers (extra) on lo..hi, the wall-room costs (base) elsewhere
pub struct ExtraBase<'a> {
    pub base: &'a [f32],
    pub lo: i64,
    pub hi: i64,
}
/// botMap.ts Shut: cells walled off for one search's reachability check, and the key naming them
#[derive(Clone, Debug)]
pub struct Shut {
    pub key: String,
    pub cells: Vec<i64>,
}
/// botMap.ts SEARCH_BUDGET, SEARCH_MAX
pub const SEARCH_BUDGET: f64 = 6000.0;
const SEARCH_MAX: usize = 30000;
const WARP_MAX: usize = 256;
const LAND_MAX: usize = 2048;
/// BOT_FLAGS.portalguide (botFlags.ts: off)
const PORTAL_GUIDE: bool = false;

/// botMap.ts Work: findPath's working memory, stamped per search (plus the cell lookups of a search's portals and pads)
#[derive(Clone)]
struct Work {
    cap: usize,
    gen: u32,
    seen: Vec<u32>,
    g: Vec<f32>,
    from: Vec<i32>,
    shut: Vec<u32>,
    ask: Vec<u32>,
    ok: Vec<u8>,
    heap: Heap,
    jump_at: Vec<i32>,
    launch_at: Vec<i32>,
    warp_x: [i32; WARP_MAX],
    warp_y: [i32; WARP_MAX],
    warp_a: [f64; WARP_MAX],
    land_w: Vec<i32>,
    land_k: Vec<i32>,
    land_c: Vec<f64>,
}
impl Work {
    fn new() -> Work {
        Work {
            cap: 0,
            gen: 0,
            seen: Vec::new(),
            g: Vec::new(),
            from: Vec::new(),
            shut: Vec::new(),
            ask: Vec::new(),
            ok: Vec::new(),
            heap: Heap::default(),
            jump_at: Vec::new(),
            launch_at: Vec::new(),
            warp_x: [0; WARP_MAX],
            warp_y: [0; WARP_MAX],
            warp_a: [0.0; WARP_MAX],
            land_w: Vec::new(),
            land_k: Vec::new(),
            land_c: Vec::new(),
        }
    }
    /// botMap.ts growWork
    fn grow(&mut self, n: usize) {
        self.cap = n;
        self.gen = 0;
        self.seen = vec![0; n];
        self.g = vec![0.0; n];
        self.from = vec![0; n];
        self.shut = vec![0; n];
        self.ask = vec![0; n];
        self.ok = vec![0; n];
        self.jump_at = vec![-1; n];
        self.launch_at = vec![-1; n];
    }
    /// botMap.ts nextGen
    fn next_gen(&mut self) -> u32 {
        if self.gen >= 0xfffffff0 {
            self.gen = 0;
            self.seen.iter_mut().for_each(|v| *v = 0);
            self.shut.iter_mut().for_each(|v| *v = 0);
            self.ask.iter_mut().for_each(|v| *v = 0);
        }
        self.gen += 1;
        self.gen
    }
}

/// botMap.ts:882 octile
#[inline]
fn octile(k: usize, gw: usize, tx: f64, ty: f64) -> f64 {
    let dx = ((k % gw) as f64 - tx).abs();
    let dy = ((k / gw) as f64 - ty).abs();
    jsnum::max(dx, dy) + 0.414 * jsnum::min(dx, dy)
}
/// botMap.ts:807 fieldGuide
#[inline]
fn field_guide(hf: &[f32], k: usize, gw: usize, tx: f64, ty: f64) -> f64 {
    let o = octile(k, gw, tx, ty);
    let v = hf[k] as f64;
    if v > o && v != f64::INFINITY {
        v
    } else {
        o
    }
}
/// botMap.ts:869 guideAt
#[inline]
fn guide_at(w: &Work, hf: Option<&[f32]>, nw: i64, k: usize, gw: usize, tx: f64, ty: f64) -> f64 {
    let mut h = match hf {
        Some(f) => field_guide(f, k, gw, tx, ty),
        None => octile(k, gw, tx, ty),
    };
    if nw > 0 {
        let x = (k % gw) as i32;
        let y = (k / gw) as i32;
        for i in 0..nw as usize {
            let dx = (x - w.warp_x[i]).abs() as f64;
            let dy = (y - w.warp_y[i]).abs() as f64;
            let v = jsnum::max(dx, dy) + 0.414 * jsnum::min(dx, dy) + w.warp_a[i];
            if v < h {
                h = v;
            }
        }
    }
    h
}
/// botMap.ts:816 warpsFor: into the Work's WARP arrays; -1 when there are too many
fn warps_for(w: &mut Work, hf: Option<&[f32]>, gw: usize, tx: f64, ty: f64, jumps: Option<&[(usize, usize)]>, launches: Option<&[(usize, Launch)]>) -> i64 {
    let mut n = 0usize;
    let rest = |k: usize| -> f64 {
        match hf {
            Some(f) => f[k] as f64,
            None => octile(k, gw, tx, ty),
        }
    };
    macro_rules! put {
        ($k:expr, $a:expr) => {{
            let a: f64 = $a;
            if a == f64::INFINITY {
                true
            } else if n >= WARP_MAX {
                false
            } else {
                let k: usize = $k;
                w.warp_x[n] = (k % gw) as i32;
                w.warp_y[n] = (k / gw) as i32;
                w.warp_a[n] = a;
                n += 1;
                true
            }
        }};
    }
    let chain = PORTAL_GUIDE;
    w.land_w.clear();
    w.land_k.clear();
    w.land_c.clear();
    if let Some(j) = jumps {
        for &(k, to) in j {
            let at = n;
            if !put!(k, 1.5 + rest(to)) {
                return -1;
            }
            if chain && n > at && w.land_w.len() < LAND_MAX {
                w.land_w.push(at as i32);
                w.land_k.push(to as i32);
                w.land_c.push(1.5);
            }
        }
    }
    if let Some(ls) = launches {
        for (k, l) in ls {
            let mut a = f64::INFINITY;
            for i in 0..9 {
                if l.land[i] >= 0 {
                    a = jsnum::min(a, (if l.tc.is_some() { 0.0 } else { 1.0 + l.len[i] as f64 * 0.3 }) + rest(l.land[i] as usize));
                }
            }
            let at = n;
            if !put!(*k, a) {
                return -1;
            }
            if chain && n > at {
                for i in 0..9 {
                    if l.land[i] >= 0 && w.land_w.len() < LAND_MAX {
                        w.land_w.push(at as i32);
                        w.land_k.push(l.land[i]);
                        w.land_c.push(if l.tc.is_some() { 0.0 } else { 1.0 + l.len[i] as f64 * 0.3 });
                    }
                }
            }
        }
    }
    let nl = w.land_w.len();
    if chain && n > 1 && n <= 48 && nl < LAND_MAX {
        for _round in 0..6 {
            let mut changed = false;
            for li in 0..nl {
                let wi = w.land_w[li] as usize;
                let k = w.land_k[li] as usize;
                let x = (k % gw) as i32;
                let y = (k / gw) as i32;
                let mut best = w.warp_a[wi];
                for j in 0..n {
                    if j == wi {
                        continue;
                    }
                    let dx = (x - w.warp_x[j]).abs() as f64;
                    let dy = (y - w.warp_y[j]).abs() as f64;
                    let v = w.land_c[li] + jsnum::max(dx, dy) + 0.414 * jsnum::min(dx, dy) + w.warp_a[j];
                    if v < best - 1e-6 {
                        best = v;
                    }
                }
                if best < w.warp_a[wi] {
                    w.warp_a[wi] = best;
                    changed = true;
                }
            }
            if !changed {
                break;
            }
        }
    }
    n as i64
}

/// botMap.ts:887 openAt: floor and not blocked right now (`blocked` asked once per cell per search)
#[inline]
fn open_at(w: &mut Work, gen: u32, cost: &[f32], blocked: &mut dyn FnMut(usize) -> bool, k: usize) -> bool {
    if cost[k] == INF {
        return false;
    }
    if w.ask[k] == gen {
        return w.ok[k] == 1;
    }
    w.ask[k] = gen;
    let o = !blocked(k);
    w.ok[k] = if o { 1 } else { 0 };
    o
}

/// one search's inputs (findPath's arguments past the grid)
struct Search<'a> {
    start: usize,
    goal: usize,
    tx: f64,
    ty: f64,
    extra: Option<&'a [f32]>,
    jumps: Option<&'a [(usize, usize)]>,
    launches: Option<&'a [(usize, Launch)]>,
    hf: Option<&'a [f32]>,
    xb: Option<&'a ExtraBase<'a>>,
    trip: bool,
}

/// botMap.ts:635 search: A* (or Dijkstra with portals or pads about) on the stamped Work; also the cells popped
fn search(w: &mut Work, g: &Grid, n_cells: usize, s: &Search, blocked: &mut dyn FnMut(usize) -> bool, perf_on: bool, pops: &mut f64) -> Option<Vec<usize>> {
    let (xb_b, xb_lo, xb_hi) = match s.xb {
        Some(x) => (Some(x.base), x.lo, x.hi),
        None => (None, 0, -1),
    };
    let gen = w.next_gen();
    let (gw, gh) = (g.w, g.h);
    let cost = &g.cost[..];
    w.heap.n = 0;
    let has_j = s.jumps.map(|j| !j.is_empty()).unwrap_or(false);
    let has_l = s.launches.map(|l| !l.is_empty()).unwrap_or(false);
    // (stairs, multi-layer maps: no estimate, botMap.ts findPath)
    let plain = !has_j && !has_l && g.links.is_none();
    let nw = if perf_on && !plain && g.links.is_none() { warps_for(w, s.hf, gw, s.tx, s.ty, s.jumps, s.launches) } else { -1 };
    let guided = nw >= 0 || (plain && s.hf.is_some());
    let use_h = plain || guided;
    // (the portals and pads by cell, for this search)
    if let Some(j) = s.jumps {
        for &(k, to) in j {
            w.jump_at[k] = to as i32;
        }
    }
    if let Some(ls) = s.launches {
        for (i, (k, _)) in ls.iter().enumerate() {
            w.launch_at[*k] = i as i32;
        }
    }
    let trip_on = s.trip && has_j;
    let start = s.start;
    w.seen[start] = gen;
    w.g[start] = 0.0;
    w.from[start] = -1;
    let h0 = if use_h {
        if guided {
            guide_at(w, s.hf, nw, start, gw, s.tx, s.ty)
        } else {
            octile(start, gw, s.tx, s.ty)
        }
    } else {
        0.0
    };
    w.heap.push(h0, start as i32);
    let mut iter: usize = 0;
    let cap = if plain { 6000 } else { (n_cells * 2).min(SEARCH_MAX) };
    macro_rules! relax_to {
        ($k:expr, $to:expr, $c:expr) => {{
            let k: usize = $k;
            let to: usize = $to;
            if !(w.shut[to] == gen || !open_at(w, gen, cost, blocked, to)) {
                let ng = w.g[k] as f64 + $c;
                if if w.seen[to] == gen { ng < w.g[to] as f64 } else { ng < f64::INFINITY } {
                    w.seen[to] = gen;
                    w.g[to] = ng as f32;
                    w.from[to] = k as i32;
                    let hh = if use_h { ng + (if guided { guide_at(w, s.hf, nw, to, gw, s.tx, s.ty) } else { octile(to, gw, s.tx, s.ty) }) } else { ng };
                    w.heap.push(hh, to as i32);
                }
            }
        }};
    }
    while w.heap.n > 0 {
        let go = iter < cap;
        iter += 1;
        if !go {
            break;
        }
        let k = w.heap.pop() as usize;
        if k == s.goal {
            break;
        }
        if w.shut[k] == gen {
            continue;
        }
        w.shut[k] = gen;
        let x = k % gw;
        let y = k / gw;
        let gk = w.g[k] as f64;
        let fk = w.from[k];
        let trip = trip_on && k != start && w.jump_at[k] >= 0 && !(fk >= 0 && (((fk as usize % gw) as i64 - x as i64).abs() > 1 || ((fk as usize / gw) as i64 - y as i64).abs() > 1));
        if !trip {
            for dyi in -1i64..=1 {
                let ny = y as i64 + dyi;
                if ny < 0 || ny >= gh as i64 {
                    continue;
                }
                let ny = ny as usize;
                for dxi in -1i64..=1 {
                    if dxi == 0 && dyi == 0 {
                        continue;
                    }
                    let nx = x as i64 + dxi;
                    if nx < 0 || nx >= gw as i64 {
                        continue;
                    }
                    let nx = nx as usize;
                    let nk = ny * gw + nx;
                    if w.shut[nk] == gen || !open_at(w, gen, cost, blocked, nk) {
                        continue;
                    }
                    if cut_at(g, k as i64, nk as i64) {
                        continue;
                    }
                    let (dx, dy) = (dxi as f64, dyi as f64);
                    let lw = if g.lip[nk] != 0 { g.lip[nk] } else { g.oneway[nk] };
                    if lw != 0 {
                        let d = LIP_DIRS[(lw - 1) as usize];
                        if dx * d[0] + dy * d[1] < 0.0 {
                            continue;
                        }
                    }
                    if let Some(ri) = &g.ramp_in {
                        if ri[nk] != 0 && ri[k] != ri[nk] {
                            let d = LIP_DIRS[(ri[nk] - 1) as usize];
                            if dx * d[0] + dy * d[1] <= 0.0 {
                                continue;
                            }
                        }
                    }
                    let diag = dxi != 0 && dyi != 0;
                    if diag && (!open_at(w, gen, cost, blocked, y * gw + nx) || !open_at(w, gen, cost, blocked, ny * gw + x)) {
                        continue;
                    }
                    let ex = match s.extra {
                        Some(e) => {
                            if let Some(b) = xb_b {
                                if (nk as i64) < xb_lo || (nk as i64) > xb_hi {
                                    b[nk] as f64
                                } else {
                                    e[nk] as f64
                                }
                            } else {
                                e[nk] as f64
                            }
                        }
                        None => 0.0,
                    };
                    let fl = match &g.flow {
                        Some(f) => against(f, nk, dx, dy),
                        None => 0.0,
                    };
                    let ng = gk + (if diag { 1.414 } else { 1.0 }) * (cost[nk] as f64 + ex + fl);
                    if if w.seen[nk] == gen { ng < w.g[nk] as f64 } else { ng < f64::INFINITY } {
                        w.seen[nk] = gen;
                        w.g[nk] = ng as f32;
                        w.from[nk] = k as i32;
                        let hh = if use_h { ng + (if guided { guide_at(w, s.hf, nw, nk, gw, s.tx, s.ty) } else { octile(nk, gw, s.tx, s.ty) }) } else { ng };
                        w.heap.push(hh, nk as i32);
                    }
                }
            }
        }
        if s.jumps.is_some() {
            let to = w.jump_at[k];
            if to >= 0 {
                relax_to!(k, to as usize, 1.5);
            }
        }
        // (stairs, multi-layer maps: on to the next layer)
        if let Some(st) = g.links.as_ref().and_then(|l| l.get(&(k as i64))) {
            for &n in st {
                relax_to!(k, n as usize, 2.2 * cost[n as usize] as f64);
            }
        }
        if let Some(ls) = s.launches {
            let li = w.launch_at[k];
            let pk = w.from[k];
            if li >= 0 && pk >= 0 {
                let pad = &ls[li as usize].1;
                let pk = pk as usize;
                let ddx = x as i64 - (pk % gw) as i64;
                let ddy = y as i64 - (pk / gw) as i64;
                if ddx.abs() <= 1 && ddy.abs() <= 1 {
                    let i = ((ddx + 1) * 3 + (ddy + 1)) as usize;
                    if pad.land[i] >= 0 {
                        let mut c = 1.0 + pad.len[i] as f64 * 0.3;
                        if let Some(tc) = &pad.tc {
                            c = jsnum::max(0.0, tc[i] as f64 - PAD_CHARGE);
                            let ppk = w.from[pk];
                            if ppk >= 0 {
                                let ppk = ppk as usize;
                                let ax = ((pk % gw) as i64 - (ppk % gw) as i64) as f64;
                                let ay = ((pk / gw) as i64 - (ppk / gw) as i64) as f64;
                                let (fdx, fdy) = (ddx as f64, ddy as f64);
                                let h1 = jsnum::hypot(ax, ay);
                                let h2 = jsnum::hypot(fdx, fdy);
                                let h1 = if h1 == 0.0 || h1.is_nan() { 1.0 } else { h1 };
                                let h2 = if h2 == 0.0 || h2.is_nan() { 1.0 } else { h2 };
                                let cs = (ax * fdx + ay * fdy) / (h1 * h2);
                                c += (1.0 - cs) * LAUNCH_TUNE.turn;
                            }
                            if let Some(e) = s.extra {
                                let lk = pad.land[i] as i64;
                                let (lx, ly) = ((lk % gw as i64) as f64, (lk / gw as i64) as f64);
                                let (xf, yf) = (x as f64, y as f64);
                                let n = jsnum::max((lx - xf).abs(), (ly - yf).abs());
                                let mut st = 1.0;
                                while st <= n {
                                    let ek = jsnum::round(yf + ((ly - yf) * st) / n) * gw as f64 + jsnum::round(xf + ((lx - xf) * st) / n);
                                    let ek = ek as i64;
                                    let v = if let Some(b) = xb_b {
                                        if ek < xb_lo || ek > xb_hi {
                                            b.get(ek as usize).map(|&v| v as f64).unwrap_or(f64::NAN)
                                        } else {
                                            e.get(ek as usize).map(|&v| v as f64).unwrap_or(f64::NAN)
                                        }
                                    } else {
                                        e.get(ek as usize).map(|&v| v as f64).unwrap_or(f64::NAN)
                                    };
                                    c += v * LAUNCH_TUNE.fly;
                                    st += 1.0;
                                }
                            }
                        }
                        relax_to!(k, pad.land[i] as usize, c);
                    }
                }
            }
        }
    }
    if let Some(j) = s.jumps {
        for &(k, _) in j {
            w.jump_at[k] = -1;
        }
    }
    if let Some(ls) = s.launches {
        for (k, _) in ls {
            w.launch_at[*k] = -1;
        }
    }
    *pops += iter as f64;
    if w.seen[s.goal] != gen || w.from[s.goal] < 0 {
        return None;
    }
    let mut path = Vec::new();
    let mut k = s.goal as i64;
    while k != start as i64 && k >= 0 {
        path.push(k as usize);
        k = w.from[k as usize] as i64;
    }
    path.reverse();
    Some(path)
}

/* ---------- islands ---------- */

/// botMap.ts:989 islandsOf (and shutIslands with `wall`): the floor cells that reach each other with every gate open, numbered
fn islands_of(g: &Grid, wall: Option<&dyn Fn(usize) -> bool>) -> Vec<i32> {
    let n = g.w * g.h;
    let mut lab = vec![-1i32; n];
    let mut stack = vec![0usize; n.max(1)];
    let open = |k: usize| g.cost[k] != INF && !wall.map(|f| f(k)).unwrap_or(false);
    let mut c = 0i32;
    for s in 0..n {
        if !open(s) || lab[s] >= 0 {
            continue;
        }
        let mut top = 0usize;
        stack[top] = s;
        top += 1;
        lab[s] = c;
        while top > 0 {
            top -= 1;
            let k = stack[top];
            let x = k % g.w;
            for d in 0..4 {
                let nk: i64 = match d {
                    0 => {
                        if x > 0 {
                            k as i64 - 1
                        } else {
                            -1
                        }
                    }
                    1 => {
                        if x < g.w - 1 {
                            k as i64 + 1
                        } else {
                            -1
                        }
                    }
                    2 => k as i64 - g.w as i64,
                    _ => k as i64 + g.w as i64,
                };
                if nk >= 0 && (nk as usize) < n && lab[nk as usize] < 0 && open(nk as usize) {
                    lab[nk as usize] = c;
                    stack[top] = nk as usize;
                    top += 1;
                }
            }
            // (stairs, multi-layer maps)
            if let Some(st) = g.links.as_ref().and_then(|l| l.get(&(k as i64))) {
                for &nk in st {
                    let nk = nk as usize;
                    if lab[nk] < 0 && open(nk) {
                        lab[nk] = c;
                        stack[top] = nk;
                        top += 1;
                    }
                }
            }
        }
        c += 1;
    }
    lab
}
/// botMap.ts:1018 mayReach: could the search get from start to goal at all (islands, joined by the given portals and pads)
fn may_reach(g: &Grid, start: usize, goal: usize, jumps: Option<&[(usize, usize)]>, launches: Option<&[(usize, Launch)]>, lab: &[i32]) -> bool {
    let gl = lab[goal];
    let mut first: Vec<i32> = Vec::new();
    if lab[start] >= 0 {
        first.push(lab[start]);
    } else {
        let (x, y) = ((start % g.w) as i64, (start / g.w) as i64);
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                let (nx, ny) = (x + dx, y + dy);
                if nx >= 0 && ny >= 0 && nx < g.w as i64 && ny < g.h as i64 && lab[(ny * g.w as i64 + nx) as usize] >= 0 {
                    first.push(lab[(ny * g.w as i64 + nx) as usize]);
                }
            }
        }
        // (and where the start cell's stairs lead, multi-layer maps)
        if let Some(st) = g.links.as_ref().and_then(|l| l.get(&(start as i64))) {
            for &nk in st {
                if lab[nk as usize] >= 0 {
                    first.push(lab[nk as usize]);
                }
            }
        }
        if let Some(j) = jget(jumps, start) {
            if lab[j] >= 0 {
                first.push(lab[j]);
            }
        }
    }
    if first.contains(&gl) {
        return true;
    }
    let has_j = jumps.map(|j| !j.is_empty()).unwrap_or(false);
    let has_l = launches.map(|l| !l.is_empty()).unwrap_or(false);
    if !has_j && !has_l {
        return false;
    }
    // (join the islands each portal and pad links: any union-find answers the same)
    let mut up: HashMap<i32, i32> = HashMap::new();
    fn find(up: &mut HashMap<i32, i32>, a: i32) -> i32 {
        let mut r = a;
        while let Some(&p) = up.get(&r) {
            if p == r {
                break;
            }
            r = p;
        }
        if r != a {
            up.insert(a, r);
        }
        r
    }
    let join = |up: &mut HashMap<i32, i32>, a: i32, b: i32| {
        if a < 0 || b < 0 {
            return;
        }
        let ra = find(up, a);
        let rb = find(up, b);
        if ra != rb {
            up.insert(ra, rb);
        }
    };
    if let Some(j) = jumps {
        for &(k, to) in j {
            join(&mut up, lab[k], lab[to]);
        }
    }
    if let Some(ls) = launches {
        for (k, l) in ls {
            for i in 0..9 {
                if l.land[i] >= 0 {
                    join(&mut up, lab[*k], lab[l.land[i] as usize]);
                }
            }
        }
    }
    let rg = find(&mut up, gl);
    first.iter().any(|&a| find(&mut up, a) == rg)
}
/// a TS Map<number, number>'s get (the last write of a key wins)
fn jget(jumps: Option<&[(usize, usize)]>, k: usize) -> Option<usize> {
    jumps.and_then(|j| j.iter().rev().find(|e| e.0 == k).map(|e| e.1))
}

/* ---------- distance fields ---------- */
const FIELD_MAX: i64 = 60000;
/// the most pads, bombs and powerups prepare_map makes a field to ahead (big-maps; the old limits allow 586)
const PAD_FIELDS_MAX: usize = 600;
/// (a big map, BotData.lite) the pads, bombs and powerups prepare_map makes a field to ahead, the nearest a flag
const LITE_PAD_FIELDS: usize = 32;
/// (a big map) the most fields kept, those made ahead included (a field is a float a cell, at most FIELD_MAX cells)
const LITE_FIELDS_MAX: usize = 128;
/// (a big map) the fields a state's thinks may make between them; past it, or past LITE_FIELDS_MAX, field_to answers
/// None, and a bot judges that target by the straight line (field_at), as on a map over FIELD_MAX
const LITE_NEW_A_STATE: u32 = 1;
/// (a big map) the boosts a ball's launch is worked out for (launches_for), the nearest a flag
const LITE_LAUNCHES: usize = 1024;

/// the features `which` takes, `most` of them nearest a flag (ties by index), when there are more; None: all of them
pub(crate) fn nearest_flag(m: &ParsedMap, which: impl Fn(&Feature) -> bool, most: usize) -> Option<std::collections::HashSet<usize>> {
    let flags: Vec<(f64, f64)> = m.features.iter().filter(|f| f.kind == FeatType::Flag).map(|f| (f.cx, f.cy)).collect();
    let mut c: Vec<(f64, usize)> = m.features.iter().filter(|f| which(f)).map(|f| (flags.iter().map(|q| jsnum::hypot(q.0 - f.cx, q.1 - f.cy)).fold(f64::INFINITY, f64::min), f.i)).collect();
    (c.len() > most).then(|| {
        c.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
        c.into_iter().take(most).map(|x| x.1).collect()
    })
}

/// botMap.ts:1135 dijkstraTs: out from `sources`, `blocked` cells walls too; each sum rounded as the field stores it
pub fn dijkstra(g: &Grid, sources: &[f64], blocked: Option<&[u8]>) -> Vec<f32> {
    let n = g.w * g.h;
    let mut dist = vec![INF; n];
    let mut done = vec![0u8; n];
    let mut heap = Heap::default();
    for &s in sources {
        if s.is_finite() && s.trunc() == s && s >= 0.0 && s < n as f64 {
            dist[s as usize] = 0.0;
            heap.push(0.0, s as i32);
        }
    }
    let open = |k: usize| g.cost[k] != INF && !blocked.map(|b| b[k] != 0).unwrap_or(false);
    let mut work = 0usize;
    while heap.n > 0 {
        let go = work < n * 9;
        work += 1;
        if !go {
            break;
        }
        let k = heap.pop() as usize;
        let d = heap.top;
        if done[k] != 0 || d > dist[k] as f64 {
            continue;
        }
        done[k] = 1;
        let (x, y) = ((k % g.w) as i64, (k / g.w) as i64);
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let (nx, ny) = (x + dx, y + dy);
                if nx < 0 || ny < 0 || nx >= g.w as i64 || ny >= g.h as i64 {
                    continue;
                }
                let nk = (ny * g.w as i64 + nx) as usize;
                if done[nk] != 0 || !open(nk) {
                    continue;
                }
                if cut_at(g, nk as i64, k as i64) {
                    continue;
                }
                let diag = dx != 0 && dy != 0;
                if diag && (!open((y * g.w as i64 + nx) as usize) || !open((ny * g.w as i64 + x) as usize)) {
                    continue;
                }
                if g.oneway[k] != 0 {
                    let o = LIP_DIRS[(g.oneway[k] - 1) as usize];
                    if dx as f64 * o[0] + dy as f64 * o[1] > 0.0 {
                        continue;
                    }
                }
                let fl = match &g.flow {
                    Some(f) => against(f, nk, -(dx as f64), -(dy as f64)),
                    None => 0.0,
                };
                let nd = (d + (if diag { 1.414 } else { 1.0 }) * (g.cost[nk] as f64 + fl)) as f32;
                if nd < dist[nk] {
                    dist[nk] = nd;
                    heap.push(nd as f64, nk as i32);
                }
            }
        }
        // (stairs and portals into this cell, multi-layer maps: their far end is this close too)
        if let Some(bk) = g.back.as_ref().and_then(|b| b.get(&(k as i64))) {
            for &nk in bk {
                let nk = nk as usize;
                if done[nk] != 0 || !open(nk) {
                    continue;
                }
                let nd = (d + 2.2 * g.cost[nk] as f64) as f32;
                if nd < dist[nk] {
                    dist[nk] = nd;
                    heap.push(nd as f64, nk as i32);
                }
            }
        }
    }
    dist
}

/// botMap.ts:1187 fieldAt: the field's value at a point, or the straight line when there's none (or it's Infinity)
pub fn field_at(m: &ParsedMap, f: Option<&[f32]>, x: f64, y: f64, tx: f64, ty: f64, l: i64) -> f64 {
    if let Some(f) = f {
        let cx = jsnum::max(0.0, jsnum::min(m.w as f64 - 1.0, x.floor()));
        let cy = jsnum::max(0.0, jsnum::min(m.h as f64 - 1.0, y.floor()));
        // (l: the point's layer on a multi-layer map's stacked field, stackCell)
        let row = if l != 0 && m.is_layered() { l as f64 * (m.h as f64 + 1.0) + cy } else { cy };
        let v = f[(row * m.w as f64 + cx) as usize] as f64;
        if v != f64::INFINITY {
            return v;
        }
    }
    jsnum::hypot(tx - x, ty - y)
}
/// botMap.ts:1199 routeDownInto: the way downhill on a field, into `out`; how many
pub fn route_down_into(m: &ParsedMap, f: &[f32], x: f64, y: f64, n: i64, out: &mut [i32]) -> usize {
    let w = m.w as i64;
    let mut k = (jsnum::max(0.0, jsnum::min(m.h as f64 - 1.0, y.floor())) * w as f64 + jsnum::max(0.0, jsnum::min(w as f64 - 1.0, x.floor()))) as i64;
    let mut c = 0usize;
    let mut i = 0i64;
    while i < n && c < out.len() {
        let (cx, cy) = (k % w, k / w);
        let mut best = k;
        let mut bv = f[k as usize];
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let (nx, ny) = (cx + dx, cy + dy);
                if nx < 0 || ny < 0 || nx >= w || ny >= m.h as i64 {
                    continue;
                }
                let nk = ny * w + nx;
                if f[nk as usize] < bv {
                    bv = f[nk as usize];
                    best = nk;
                }
            }
        }
        if best == k {
            break;
        }
        out[c] = best as i32;
        c += 1;
        k = best;
        i += 1;
    }
    c
}
/// botMap.ts:1218 routeDown
pub fn route_down(m: &ParsedMap, f: &[f32], x: f64, y: f64, n: i64) -> Vec<usize> {
    let w = m.w as i64;
    let mut out = Vec::new();
    let mut k = (jsnum::max(0.0, jsnum::min(m.h as f64 - 1.0, y.floor())) * w as f64 + jsnum::max(0.0, jsnum::min(w as f64 - 1.0, x.floor()))) as i64;
    for _ in 0..n.max(0) {
        let (cx, cy) = (k % w, k / w);
        let mut best = k;
        let mut bv = f[k as usize];
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let (nx, ny) = (cx + dx, cy + dy);
                if nx < 0 || ny < 0 || nx >= w || ny >= m.h as i64 {
                    continue;
                }
                let nk = ny * w + nx;
                if f[nk as usize] < bv {
                    bv = f[nk as usize];
                    best = nk;
                }
            }
        }
        if best == k {
            break;
        }
        out.push(best as usize);
        k = best;
    }
    out
}

/* ---------- clearance ---------- */
pub const CLEAR_CAP: f64 = 2.5;
const CLEAR_RES: f64 = 4.0;
const CLEAR_MAX: i64 = 30000;
/// botMap.ts SPIKE_PAD.pad
const SPIKE_PAD: f64 = 0.15;

/// botMap.ts Clearance: the distance to the nearest wall surface, sampled every quarter tile, each sample worked out the
/// first time it's asked for (as the TypeScript: that first answer is the sample's double, later ones read it back as
/// stored, rounded to f32; a filled clearance only ever answers stored samples)
pub struct Clearance {
    grid: Vec<Cell<f32>>,
    pub sw: usize,
    pub gw: f64,
    pub gh: f64,
    w: usize,
    h: usize,
    seg: Vec<f64>,
    circ: Vec<f64>,
    ns: usize,
    lists: Vec<Vec<i32>>,
    mat: Vec<u8>,
}
impl Clearance {
    /// botMap.ts:1428 buildClearance (one floor; spikes: those to draw as round walls, spikeClearanceFor)
    /// buildClearance on view `m` of layer `l` (stair: that view's stair back edges, noteStairWalls)
    fn build(m: &ParsedMap, l: i64, spikes: Option<&[usize]>, stair: &[f64]) -> Clearance {
        let (w, h) = (m.w as usize, m.h as usize);
        let (wf, hf) = (m.w as f64, m.h as f64);
        let mut seg: Vec<f64> = Vec::new();
        for lp in &m.loops {
            let n = lp.len();
            for i in 0..n {
                let a = lp[i];
                let b = lp[(i + 1) % n];
                seg.extend_from_slice(&[a.0, a.1, b.0, b.1]);
            }
        }
        // (a stair's back edge on its low floor)
        seg.extend_from_slice(stair);
        // (drawn walls and their holes: a closed one's outline all round, an open line's segments; a ghost or a one-way
        // line is none, B1b)
        for d in m.drawn.iter() {
            if d.ghost || (d.ow != 0 && !d.closed) {
                continue;
            }
            let mut add = |pts: &[(f64, f64)], closed: bool| {
                let n = pts.len();
                for i in 0..(if closed { n } else { n.saturating_sub(1) }) {
                    let (a, b) = (pts[i], pts[(i + 1) % n]);
                    seg.extend_from_slice(&[a.0, a.1, b.0, b.1]);
                }
            };
            add(&d.pts, d.closed);
            for hole in d.holes.iter().flatten() {
                add(hole, true);
            }
        }
        let mut circ: Vec<f64> = Vec::new();
        for f in &m.features {
            if f.layer.unwrap_or(0) as i64 != l {
                continue;
            }
            if f.kind == FeatType::Bumper {
                circ.extend_from_slice(&[f.cx, f.cy, PHYS.bumper_radius]);
            } else if f.kind == FeatType::Whitehole {
                circ.extend_from_slice(&[f.cx, f.cy, PHYS.spike_outer]);
            } else if spikes.map(|s| s.contains(&f.i)).unwrap_or(false) {
                circ.extend_from_slice(&[f.cx, f.cy, PHYS.spike_outer + SPIKE_PAD]);
            }
        }
        let mut lists: Vec<Vec<i32>> = vec![Vec::new(); w * h];
        let ns = seg.len() / 4;
        let mut put = |id: usize, x0: f64, y0: f64, x1: f64, y1: f64| {
            let cx0 = jsnum::max(0.0, (jsnum::min(x0, x1) - CLEAR_CAP).floor());
            let cx1 = jsnum::min(wf - 1.0, (jsnum::max(x0, x1) + CLEAR_CAP).floor());
            let cy0 = jsnum::max(0.0, (jsnum::min(y0, y1) - CLEAR_CAP).floor());
            let cy1 = jsnum::min(hf - 1.0, (jsnum::max(y0, y1) + CLEAR_CAP).floor());
            let mut y = cy0;
            while y <= cy1 {
                let mut x = cx0;
                while x <= cx1 {
                    lists[(y * wf + x) as usize].push(id as i32);
                    x += 1.0;
                }
                y += 1.0;
            }
        };
        for i in 0..ns {
            put(i, seg[i * 4], seg[i * 4 + 1], seg[i * 4 + 2], seg[i * 4 + 3]);
        }
        for i in 0..circ.len() / 3 {
            put(ns + i, circ[i * 3], circ[i * 3 + 1], circ[i * 3], circ[i * 3 + 1]);
        }
        let sw = w * 4 + 1;
        let sh = h * 4 + 1;
        Clearance { grid: (0..sw * sh).map(|_| Cell::new(-1.0)).collect(), sw, gw: wf, gh: hf, w, h, seg, circ, ns, lists, mat: m.mat.clone() }
    }
    fn exact(&self, px: f64, py: f64) -> f64 {
        let (wf, hf) = (self.gw, self.gh);
        if px < 0.0 || py < 0.0 || px > wf || py > hf {
            return 0.0;
        }
        let li = jsnum::min(hf - 1.0, py.floor()) * wf + jsnum::min(wf - 1.0, px.floor());
        let list = &self.lists[li as usize];
        let mut best = CLEAR_CAP * CLEAR_CAP;
        for &id in list {
            let id = id as usize;
            if id >= self.ns {
                let q = (id - self.ns) * 3;
                let dx = px - self.circ[q];
                let dy = py - self.circ[q + 1];
                let d = jsnum::max(0.0, (dx * dx + dy * dy).sqrt() - self.circ[q + 2]);
                if d * d < best {
                    best = d * d;
                }
                continue;
            }
            let q = id * 4;
            let (ax, ay) = (self.seg[q], self.seg[q + 1]);
            let bx = self.seg[q + 2] - ax;
            let by = self.seg[q + 3] - ay;
            let l2 = bx * bx + by * by;
            let mut t = if l2 > 0.0 { ((px - ax) * bx + (py - ay) * by) / l2 } else { 0.0 };
            t = if t < 0.0 {
                0.0
            } else if t > 1.0 {
                1.0
            } else {
                t
            };
            let dx = px - ax - bx * t;
            let dy = py - ay - by * t;
            let d2 = dx * dx + dy * dy;
            if d2 < best {
                best = d2;
            }
        }
        best.sqrt()
    }
    #[inline]
    fn sample(&self, i: usize, j: usize) -> f64 {
        let c = &self.grid[j * self.sw + i];
        let v = c.get();
        if v < 0.0 {
            let e = self.exact(i as f64 / CLEAR_RES, j as f64 / CLEAR_RES);
            c.set(e as f32);
            return e;
        }
        v as f64
    }
    /// every sample now (prepareBotMap)
    pub fn fill(&self) {
        let sh = self.h * 4 + 1;
        for j in 0..sh {
            for i in 0..self.sw {
                self.sample(i, j);
            }
        }
    }
    /// Clearance.at and clearAt (the same figure): blended between the four samples round the point; 0 off the map
    #[inline]
    pub fn at(&self, x: f64, y: f64) -> f64 {
        if !(x >= 0.0 && y >= 0.0 && x < self.gw && y < self.gh) {
            return 0.0;
        }
        let sx = x * CLEAR_RES;
        let sy = y * CLEAR_RES;
        let i = sx as i32 as usize;
        let j = sy as i32 as usize;
        let u = sx - i as f64;
        let v = sy - j as f64;
        // (the four samples read at once, one bounds check, when all are worked out already: the same f32s and the same
        // blend as below; any not worked out yet goes the way below, each sample in the same order)
        let k = j * self.sw + i;
        if let Some(g) = self.grid.get(k..k + self.sw + 2) {
            let (a, b, c, d) = (g[0].get(), g[1].get(), g[self.sw].get(), g[self.sw + 1].get());
            if a >= 0.0 && b >= 0.0 && c >= 0.0 && d >= 0.0 {
                let (a, b, c, d) = (a as f64, b as f64, c as f64, d as f64);
                return (a * (1.0 - u) + b * u) * (1.0 - v) + (c * (1.0 - u) + d * u) * v;
            }
        }
        let a = self.sample(i, j);
        let b = self.sample(i + 1, j);
        let c = self.sample(i, j + 1);
        let d = self.sample(i + 1, j + 1);
        (a * (1.0 - u) + b * u) * (1.0 - v) + (c * (1.0 - u) + d * u) * v
    }
    /// the wall material of the tile at a point (map.ts MAT_CODE); 0 off the map
    #[inline]
    pub fn mat(&self, x: f64, y: f64) -> i32 {
        if !(x >= 0.0 && y >= 0.0 && x < self.gw && y < self.gh) {
            return 0;
        }
        self.mat.get(y.floor() as usize * self.w + x.floor() as usize).copied().unwrap_or(0) as i32
    }
    /// the samples as they stand (-1: not worked out yet)
    pub fn samples(&self) -> Vec<f32> {
        self.grid.iter().map(|c| c.get()).collect()
    }
}
/// botMap.ts:1389 clearAt
#[inline]
pub fn clear_at(c: &Clearance, x: f64, y: f64) -> f64 {
    c.at(x, y)
}

/* ---------- spike gaps ---------- */
/// botMap.ts SpikeGap
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SpikeGap {
    pub x: f64,
    pub y: f64,
    pub l: i64,
    pub w: f64,
}
/// botMap.ts SpikeGaps (spikes: feature indices, in the order the Set took them)
pub struct SpikeGaps {
    pub list: Vec<SpikeGap>,
    by: HashMap<i64, Vec<usize>>,
    big_w: i64,
    lh: i64,
    pub spikes: Vec<usize>,
}
pub const GAP_REACH: f64 = 1.8;
/// botMap.ts:1652 spikeGapsFor
fn spike_gaps_for(m: &ParsedMap) -> SpikeGaps {
    let sp: Vec<usize> = m.features.iter().filter(|f| f.kind == FeatType::Spike && !f.hole).map(|f| f.i).collect();
    let (w, h) = (m.w as i64, m.h as i64);
    let key = |l: i64, x: i64, y: i64| (l * (h + 8) + y) * (w + 8) + x;
    let mut cell: HashMap<i64, Vec<usize>> = HashMap::new();
    for &si in &sp {
        let s = &m.features[si];
        cell.entry(key(s.layer.unwrap_or(0) as i64, s.cx.floor() as i64, s.cy.floor() as i64)).or_default().push(si);
    }
    let near = |l: i64, x: f64, y: f64, r: f64| -> Vec<usize> {
        let mut out = Vec::new();
        let (y0, y1, x0, x1) = ((y - r).floor() as i64, (y + r).floor() as i64, (x - r).floor() as i64, (x + r).floor() as i64);
        for yy in y0..=y1 {
            for xx in x0..=x1 {
                if let Some(b) = cell.get(&key(l, xx, yy)) {
                    for &si in b {
                        let s = &m.features[si];
                        if jsnum::hypot(s.cx - x, s.cy - y) <= r {
                            out.push(si);
                        }
                    }
                }
            }
        }
        out
    };
    let mut out = SpikeGaps { list: Vec::new(), by: HashMap::new(), big_w: w + 8, lh: (h + 8) * (w + 8), spikes: Vec::new() };
    for &ai in &sp {
        let a = &m.features[ai];
        let l = a.layer.unwrap_or(0) as i64;
        for bi in near(l, a.cx, a.cy, 4.5) {
            let b = &m.features[bi];
            if bi == ai || b.cx < a.cx || (b.cx == a.cx && b.cy <= a.cy) {
                continue;
            }
            let wd = jsnum::hypot(b.cx - a.cx, b.cy - a.cy);
            if wd < 1.9 {
                continue;
            }
            let x = (a.cx + b.cx) / 2.0;
            let y = (a.cy + b.cy) / 2.0;
            if near(l, x, y, wd / 2.0 - 0.05).iter().any(|&s| s != ai && s != bi) {
                continue;
            }
            let gp = SpikeGap { x, y, l, w: wd };
            if !out.spikes.contains(&ai) {
                out.spikes.push(ai);
            }
            if !out.spikes.contains(&bi) {
                out.spikes.push(bi);
            }
            let idx = out.list.len();
            out.list.push(gp);
            let k = l * out.lh + y.floor() as i64 * out.big_w + x.floor() as i64;
            out.by.entry(k).or_default().push(idx);
        }
    }
    out
}
/// botMap.ts:1693 nearGap: a gap's middle within r of (x, y) on layer l
pub fn near_gap(gs: &SpikeGaps, l: i64, x: f64, y: f64, r: f64) -> Option<SpikeGap> {
    if gs.list.is_empty() {
        return None;
    }
    for yy in (y - r).floor() as i64..=(y + r).floor() as i64 {
        for xx in (x - r).floor() as i64..=(x + r).floor() as i64 {
            if xx < 0 || yy < 0 || xx >= gs.big_w {
                continue;
            }
            if let Some(b) = gs.by.get(&(l * gs.lh + yy * gs.big_w + xx)) {
                for &i in b {
                    let gp = gs.list[i];
                    if jsnum::hypot(gp.x - x, gp.y - y) <= r {
                        return Some(gp);
                    }
                }
            }
        }
    }
    None
}

/* ---------- a plan's scratch ---------- */
/// botMap.ts PlanScratch: a plan's extra cost per cell and per-cell memo, reused plan after plan
#[derive(Clone)]
pub struct PlanScratch {
    pub cost: Vec<f32>,
    lo: i64,
    hi: i64,
    at: Vec<u32>,
    val: Vec<i8>,
    gen: u32,
    n: i64,
}
impl PlanScratch {
    pub fn new(n: usize) -> PlanScratch {
        PlanScratch { cost: vec![0.0; n], lo: n as i64, hi: -1, at: vec![0; n], val: vec![0; n], gen: 0, n: n as i64 }
    }
    pub fn begin(&mut self) {
        if self.hi >= self.lo {
            for v in &mut self.cost[self.lo as usize..=self.hi as usize] {
                *v = 0.0;
            }
        }
        self.lo = self.n;
        self.hi = -1;
        self.gen += 1;
        if self.gen >= 0xfffffff0 {
            self.gen = 1;
            self.at.iter_mut().for_each(|v| *v = 0);
        }
    }
    pub fn add(&mut self, k: usize, v: f64) {
        add32(&mut self.cost[k], v);
        if (k as i64) < self.lo {
            self.lo = k as i64;
        }
        if (k as i64) > self.hi {
            self.hi = k as i64;
        }
    }
    pub fn first(&self) -> i64 {
        self.lo
    }
    pub fn last(&self) -> i64 {
        self.hi
    }
    pub fn touch_all(&mut self) {
        self.lo = 0;
        self.hi = self.n - 1;
    }
    /// -1 until set this plan
    pub fn memo(&self, k: usize) -> i32 {
        if self.at[k] == self.gen {
            self.val[k] as i32
        } else {
            -1
        }
    }
    /// (an Int8Array store: wraps)
    pub fn set_memo(&mut self, k: usize, v: i32) {
        self.at[k] = self.gen;
        self.val[k] = v as i8;
    }
}

/* ---------- the per-map data (botMap.ts's WeakMap caches, botShots.ts's) ---------- */

/// Everything bots work out per map, kept as long as the TypeScript keeps it (its parsed map: one per roster's map in
/// the brain's copy). Built when the TypeScript builds it: prepare() is prepareBotMap, the rest on first ask.
/// (Clone: a room's data starts as a copy of the map's prepared data, prepared_for; the Rc parts are shared, never
/// changed through)
#[derive(Clone)]
pub struct BotData {
    /// W4: botTeam.ts btnCache, botPowers.ts spikeGrids and chokeMaps (team.rs)
    pub w4: super::team::W4Data,
    w: usize,
    h: usize,
    grid: Option<Rc<Grid>>,
    /// gapGridFor: None (not yet), Some(None) the plain grid itself, Some(Some(g)) its own
    gap: Option<Option<Rc<Grid>>>,
    islands: Option<Rc<Vec<i32>>>,
    clear: Option<Option<Rc<Clearance>>>,
    spike_clear: Option<Option<Rc<Clearance>>>,
    /// a multi-layer map's layers above the ground: each view's clearance and spike clearance (clearanceFor(view, l))
    clear_l: Vec<Option<Option<Rc<Clearance>>>>,
    spike_clear_l: Vec<Option<Option<Rc<Clearance>>>>,
    clear_cost: Option<Option<Field>>,
    launches: Option<Rc<Vec<(usize, Launch)>>>,
    /// fieldTo's and fieldToZone's (key: the cell, or -1 - team), and the order they were made in
    fields: HashMap<i64, Field>,
    pub field_order: Vec<i64>,
    gap_fields: HashMap<usize, Field>,
    spike_gaps: Option<Rc<SpikeGaps>>,
    shut_cache: HashMap<String, Rc<Vec<i32>>>,
    mask_cache: HashMap<Vec<u32>, Rc<Vec<i32>>>,
    scratch: Option<PlanScratch>,
    gap_scratch: Option<PlanScratch>,
    /// bot.ts Bot.throws (bombThrows)
    throws: Option<Rc<Vec<(usize, Launch)>>>,
    work: Work,
    rc_work: Work,
    prepared: bool,
    /// botShots.ts caches (shots.rs)
    pub(crate) shots: HashMap<(u64, bool, u8, bool), Option<Rc<Vec<super::shots::PadShots>>>>,
    pub(crate) super_cache: HashMap<(u8, u64), bool>,
    /// botMap.ts searchPops: the cells route searches took off the open list (bot.ts searchSpent reads it per room)
    pub search_pops: f64,
    /// botCost.ts COST (C_SEARCH here; the juke and lineup add theirs through their own argument)
    pub cost: [f64; 8],
    /// perfLive.ts PERF_ON (on)
    pub perf_on: bool,
    /// botHazFor(map): the hazards pack for bots (hazards.rs), None on a map without any
    pub hz: Option<Rc<super::hazards::BotHaz>>,
    /// a big map (big-maps, room-14b, lite_map): the bots plan cheaper on it: fields ahead to the flags and
    /// LITE_PAD_FIELDS pads, pad shots for shots.rs LITE_PAD_SHOTS, at most LITE_NEW_A_STATE new fields a state and
    /// LITE_FIELDS_MAX in all. False on every map within the old limits' size and pieces, which plan as before
    pub lite: bool,
    /// (lite) the new fields this state may still make (World sets it each state: new_state)
    lite_left: u32,
}

/// a big map for the bots (BotData.lite): over the old limits' (maplimits.rs V1) side, area, wall sides or pieces, or
/// their boosts, bombs and powerups for its size. A map over only V1's holes, gates, bumpers, portals or lists (which
/// played before big-maps as a custom game, custom-soft-limits) is not
pub fn lite_map(def: &serde_json::Value) -> bool {
    use crate::maplimits::{map_limit_problem_with, Limits, V1};
    let lim = Limits { active: usize::MAX, portals: usize::MAX, list: usize::MAX, ..V1 };
    map_limit_problem_with(def, &lim).is_some()
}
pub const C_SEARCH: usize = 0;
pub const C_JUKE: usize = 1;
pub const C_LINEUP: usize = 3;

/// (an empty one: for code that makes the data before it has a map, as W1's first BotData did)
impl Default for BotData {
    fn default() -> BotData {
        BotData::new(&ParsedMap::parse(&serde_json::json!({ "tiles": [] })))
    }
}

impl BotData {
    pub fn new(m: &ParsedMap) -> BotData {
        BotData {
            w4: Default::default(),
            w: m.w as usize,
            h: m.h as usize,
            grid: None,
            gap: None,
            islands: None,
            clear: None,
            spike_clear: None,
            clear_l: vec![],
            spike_clear_l: vec![],
            clear_cost: None,
            launches: None,
            fields: HashMap::new(),
            field_order: Vec::new(),
            gap_fields: HashMap::new(),
            spike_gaps: None,
            shut_cache: HashMap::new(),
            mask_cache: HashMap::new(),
            scratch: None,
            gap_scratch: None,
            throws: None,
            work: Work::new(),
            rc_work: Work::new(),
            prepared: false,
            shots: HashMap::new(),
            super_cache: HashMap::new(),
            search_pops: 0.0,
            cost: [0.0; 8],
            perf_on: true,
            hz: super::hazards::bot_haz_for(&m.def),
            lite: lite_map(&m.def),
            lite_left: LITE_NEW_A_STATE,
        }
    }
    /// a new state: the fields its thinks may make between them on a big map (lite)
    pub fn new_state(&mut self) {
        self.lite_left = LITE_NEW_A_STATE;
    }
    /// gridFor
    pub fn grid(&mut self, m: &ParsedMap) -> Rc<Grid> {
        if self.grid.is_none() {
            self.grid = Some(Rc::new(if m.is_layered() { stacked_grid(m) } else { grid_one(m, 0) }));
        }
        self.grid.clone().unwrap()
    }
    /// islandsOf (a gap grid's are its plain grid's)
    pub fn islands(&mut self, m: &ParsedMap) -> Rc<Vec<i32>> {
        if self.islands.is_none() {
            let g = self.grid(m);
            self.islands = Some(Rc::new(islands_of(&g, None)));
        }
        self.islands.clone().unwrap()
    }
    /// clearanceFor (null on a map of more than CLEAR_MAX cells)
    pub fn clearance(&mut self, m: &ParsedMap) -> Option<Rc<Clearance>> {
        if self.clear.is_none() {
            let stair = stair_segs(m, 0);
            self.clear = Some(if m.w as i64 * m.h as i64 > CLEAR_MAX { None } else { Some(Rc::new(Clearance::build(m, 0, None, &stair))) });
        }
        self.clear.clone().unwrap()
    }
    /// clearanceFor(layerView(m, l), l): a layer's own (the ground's is clearance())
    pub fn clearance_l(&mut self, m: &ParsedMap, l: i64) -> Option<Rc<Clearance>> {
        if l <= 0 || l as usize >= m.n_layers() {
            return self.clearance(m);
        }
        let i = l as usize - 1;
        if self.clear_l.len() <= i {
            self.clear_l.resize(i + 1, None);
        }
        if self.clear_l[i].is_none() {
            let v = m.layer_view(l);
            let stair = stair_segs(m, l);
            self.clear_l[i] = Some(if v.w as i64 * v.h as i64 > CLEAR_MAX { None } else { Some(Rc::new(Clearance::build(v, l, None, &stair))) });
        }
        self.clear_l[i].clone().unwrap()
    }
    /// spikeClearanceFor(layerView(m, l), l)
    pub fn spike_clearance_l(&mut self, m: &ParsedMap, l: i64) -> Option<Rc<Clearance>> {
        if l <= 0 || l as usize >= m.n_layers() {
            return self.spike_clearance(m);
        }
        let i = l as usize - 1;
        if self.spike_clear_l.len() <= i {
            self.spike_clear_l.resize(i + 1, None);
        }
        if self.spike_clear_l[i].is_none() {
            let v = m.layer_view(l);
            let mut c = None;
            if v.w as i64 * v.h as i64 <= CLEAR_MAX {
                let gs = self.spike_gaps(m);
                c = if m.features.iter().any(|f| gs.spikes.contains(&f.i) && f.layer.unwrap_or(0) as i64 == l) {
                    let stair = stair_segs(m, l);
                    Some(Rc::new(Clearance::build(v, l, Some(&gs.spikes), &stair)))
                } else {
                    self.clearance_l(m, l)
                };
            }
            self.spike_clear_l[i] = Some(c);
        }
        self.spike_clear_l[i].clone().unwrap()
    }
    /// spikeClearanceFor: the clearance with the spikes either side of a gap as round walls (the plain one without any)
    pub fn spike_clearance(&mut self, m: &ParsedMap) -> Option<Rc<Clearance>> {
        if self.spike_clear.is_none() {
            let mut c = None;
            if m.w as i64 * m.h as i64 <= CLEAR_MAX {
                let gs = self.spike_gaps(m);
                c = if m.features.iter().any(|f| gs.spikes.contains(&f.i) && f.layer.unwrap_or(0) == 0) { Some(Rc::new(Clearance::build(m, 0, Some(&gs.spikes), &stair_segs(m, 0)))) } else { self.clearance(m) };
            }
            self.spike_clear = Some(c);
        }
        self.spike_clear.clone().unwrap()
    }
    /// clearCostFor (a multi-layer map: each layer's own walls, in the stacked grid's cells; a stair's cells and those
    /// round it free on both its layers)
    pub fn clear_cost(&mut self, m: &ParsedMap) -> Option<Field> {
        if let Some(c) = &self.clear_cost {
            return c.clone();
        }
        let g = self.grid(m);
        let (w, h) = (self.w, self.h);
        let nl = if g.s != 0 { m.n_layers() } else { 1 };
        let mut out: Option<Vec<f32>> = Some(vec![0f32; g.w * g.h]);
        for l in 0..nl as i64 {
            let v = m.layer_view(l);
            let Some(c) = self.clearance_l(m, l) else {
                out = None;
                break;
            };
            let o = out.as_mut().unwrap();
            let mut room = vec![-1f32; w * h];
            for y in 0..h {
                for x in 0..w {
                    if g.cost[stack_cell(&g, l, x as i64, y as i64) as usize] != INF {
                        room[y * w + x] = c.at(x as f64 + 0.5, y as f64 + 0.5) as f32;
                    }
                }
            }
            for y in 0..h as i64 {
                for x in 0..w as i64 {
                    let k = stack_cell(&g, l, x, y) as usize;
                    let r = room[(y * w as i64 + x) as usize] as f64;
                    if r < 0.0 {
                        continue;
                    }
                    let mut best = r;
                    for dy in -2i64..=2 {
                        for dx in -2i64..=2 {
                            let (xx, yy) = (x + dx, y + dy);
                            if xx >= 0 && yy >= 0 && xx < w as i64 && yy < h as i64 && room[(yy * w as i64 + xx) as usize] as f64 > best {
                                best = room[(yy * w as i64 + xx) as usize] as f64;
                            }
                        }
                    }
                    let mut walls = 0.0f64;
                    for (dx, dy) in [(1i64, 0i64), (-1, 0), (0, 1), (0, -1)] {
                        if wallish(grid_at(v, x + dx, y + dy)) {
                            walls += 1.0;
                        }
                    }
                    o[k] = (jsnum::max(walls * 0.4, jsnum::max(0.0, jsnum::min(best, 1.1) - r) * 1.8) - walls * 0.4) as f32;
                }
            }
        }
        // (a stair is a doorway taken square on: no charge for the tight way onto it, on either layer)
        if let (Some(o), true) = (out.as_mut(), g.s != 0) {
            for (sx, sy, _, _, sl) in stairs_of(m) {
                for l in [sl, sl + 1] {
                    for dy in -2i64..=2 {
                        for dx in -2i64..=2 {
                            let (xx, yy) = (sx + dx, sy + dy);
                            if xx >= 0 && yy >= 0 && xx < m.w as i64 && yy < m.h as i64 {
                                o[stack_cell(&g, l, xx, yy) as usize] = 0.0;
                            }
                        }
                    }
                }
            }
        }
        let out = out.map(Field::from);
        self.clear_cost = Some(out.clone());
        out
    }
    /// launchesFor
    pub fn launches(&mut self, m: &ParsedMap) -> Rc<Vec<(usize, Launch)>> {
        if self.launches.is_none() {
            let g = self.grid(m);
            // (a big map: the boosts nearest a flag only, LITE_LAUNCHES; a bot routes by the others as by any floor)
            let keep = self.lite.then(|| nearest_flag(m, |f| f.kind == FeatType::Boost && f.layer.unwrap_or(0) == 0, LITE_LAUNCHES)).flatten();
            self.launches = Some(Rc::new(launches_for(m, &g, keep.as_ref())));
        }
        self.launches.clone().unwrap()
    }
    /// spikeGapsFor
    pub fn spike_gaps(&mut self, m: &ParsedMap) -> Rc<SpikeGaps> {
        if self.spike_gaps.is_none() {
            self.spike_gaps = Some(Rc::new(spike_gaps_for(m)));
        }
        self.spike_gaps.clone().unwrap()
    }
    /// gapGridFor: the grid with the spikes costed as a precise ball meets them (the plain grid on a map without spikes)
    pub fn gap_grid(&mut self, m: &ParsedMap) -> Rc<Grid> {
        if self.gap.is_none() {
            let g = self.grid(m);
            let mut out = None;
            if g.spikes.iter().any(|&s| !m.features[s].hole) && m.w as i64 * m.h as i64 <= CLEAR_MAX {
                let mut cost = g.cost.clone();
                let w = self.w as i64;
                let h = self.h as i64;
                let pop = PHYS.ball_radius + PHYS.spike_outer;
                // (each layer's own spikes on a multi-layer map, in the stacked grid's cells)
                for l in 0..m.n_layers() as i64 {
                let list: Vec<usize> = g.spikes.iter().copied().filter(|&s| m.features[s].layer.unwrap_or(0) as i64 == l || g.s == 0).collect();
                let list = &list;
                if !list.is_empty() {
                    let mut by: HashMap<i64, Vec<usize>> = HashMap::new();
                    let mut old_keys: Vec<i64> = Vec::new();
                    let mut old: HashMap<i64, f64> = HashMap::new();
                    let mut hole: std::collections::HashSet<i64> = std::collections::HashSet::new();
                    for &si in list {
                        let s = &m.features[si];
                        by.entry(s.y as i64 * w + s.x as i64).or_default().push(si);
                        for dy in -2i64..=2 {
                            for dx in -2i64..=2 {
                                let (x, y) = (s.x as i64 + dx, s.y as i64 + dy);
                                if x < 0 || y < 0 || x >= w || y >= h {
                                    continue;
                                }
                                let k = y * w + x;
                                let ring = dx.abs().max(dy.abs());
                                if ring == 0 {
                                    continue;
                                }
                                let e = old.entry(k).or_insert_with(|| {
                                    old_keys.push(k);
                                    0.0
                                });
                                *e += if ring == 1 { 10.0 } else { 2.0 };
                                if s.hole {
                                    hole.insert(k);
                                }
                            }
                        }
                    }
                    let gaps = self.spike_gaps(m);
                    let mut near: Vec<f64> = Vec::new();
                    for &k in &old_keys {
                        let was = old[&k];
                        if hole.contains(&k) {
                            continue;
                        }
                        let sk = stack_cell(&g, l, k % w, k / w) as usize;
                        if cost[sk] == INF {
                            continue;
                        }
                        let cx = (k % w) as f64 + 0.5;
                        let cy = (k / w) as f64 + 0.5;
                        if near_gap(&gaps, l, cx, cy, GAP_REACH).is_none() {
                            continue;
                        }
                        near.clear();
                        for yy in cy.floor() as i64 - 2..=cy.floor() as i64 + 2 {
                            for xx in cx.floor() as i64 - 2..=cx.floor() as i64 + 2 {
                                if xx >= 0 && yy >= 0 && xx < w && yy < h {
                                    if let Some(b) = by.get(&(yy * w + xx)) {
                                        for &si in b {
                                            near.push(m.features[si].cx);
                                            near.push(m.features[si].cy);
                                        }
                                    }
                                }
                            }
                        }
                        let mut best = -9.0f64;
                        let mut oy = -0.4f64;
                        while oy <= 0.401 {
                            let mut ox = -0.4f64;
                            while ox <= 0.401 {
                                let px = cx + ox;
                                let py = cy + oy;
                                let mut d2 = 81.0f64;
                                let mut i = 0;
                                while i < near.len() {
                                    let a = near[i] - px;
                                    let b = near[i + 1] - py;
                                    d2 = jsnum::min(d2, a * a + b * b);
                                    i += 2;
                                }
                                let r = d2.sqrt() - pop;
                                if r > best {
                                    best = r;
                                }
                                ox += 0.2;
                            }
                            oy += 0.2;
                        }
                        let now = if best >= 0.9 {
                            0.0
                        } else if best <= 0.2 {
                            12.0
                        } else {
                            let q = (0.9 - best) / 0.7;
                            12.0 * (q * q)
                        };
                        add32(&mut cost[sk], now - was);
                    }
                }
                }
                let mut gg = (*g).clone();
                gg.cost = cost;
                gg.base = true;
                out = Some(Rc::new(gg));
            }
            self.gap = Some(out);
        }
        match self.gap.clone().unwrap() {
            Some(g) => g,
            None => self.grid(m),
        }
    }
    /// fieldTo: the travel cost from every cell to the cell of (x, y), made once per cell; None on a map too big, off
    /// the map or in a wall
    pub fn field_to(&mut self, m: &ParsedMap, x: f64, y: f64, l: Option<u8>) -> Option<Field> {
        if m.w as i64 * m.h as i64 > FIELD_MAX {
            return None;
        }
        let (cx, cy) = (x.floor(), y.floor());
        if !cx.is_finite() || !cy.is_finite() || cx < 0.0 || cy < 0.0 || cx >= m.w as f64 || cy >= m.h as f64 {
            return None;
        }
        let g = self.grid(m);
        // (a multi-layer map: the cell on layer l, or the layer of the feature at that exact point, else the ground)
        let k = if g.s != 0 {
            let l = match l {
                Some(l) => l as i64,
                None => m.features.iter().find(|f| f.cx == x && f.cy == y).and_then(|f| f.layer).unwrap_or(0) as i64,
            };
            stack_cell(&g, l, cx as i64, cy as i64)
        } else {
            (cy * m.w as f64 + cx) as i64
        };
        if g.cost[k as usize] == INF {
            return None;
        }
        if let Some(f) = self.fields.get(&k) {
            return Some(f.clone());
        }
        // (a big map: a few new fields a state and LITE_FIELDS_MAX in all; past them none, judged by the straight line)
        if self.lite {
            if self.lite_left == 0 || self.fields.len() >= LITE_FIELDS_MAX {
                return None;
            }
            self.lite_left -= 1;
        }
        let f: Field = Field::from(dijkstra(&g, &[k as f64], None));
        self.fields.insert(k, f.clone());
        self.field_order.push(k);
        Some(f)
    }
    /// fieldToZone: from every cell to the nearest end zone tile of a team
    pub fn field_to_zone(&mut self, m: &ParsedMap, team: u8) -> Option<Field> {
        if m.w as i64 * m.h as i64 > FIELD_MAX {
            return None;
        }
        let key = -1 - team as i64;
        if let Some(f) = self.fields.get(&key) {
            return Some(f.clone());
        }
        let g = self.grid(m);
        let src: Vec<f64> = m.features.iter().filter(|z| z.kind == FeatType::Endzone && z.team == team).map(|z| stack_cell(&g, z.layer.unwrap_or(0) as i64, z.x as i64, z.y as i64) as f64).collect();
        let f: Field = Field::from(dijkstra(&g, &src, None));
        self.fields.insert(key, f.clone());
        self.field_order.push(key);
        Some(f)
    }
    /// the field made to a cell, if one was (gridFields.get(grid).get(k))
    pub fn field_made(&self, k: i64) -> Option<Field> {
        self.fields.get(&k).cloned()
    }
    /// botMap.ts:1705 gapField: the gap grid's own field to a goal the plain grid has one to
    fn gap_field(&mut self, m: &ParsedMap, goal: usize) -> Option<Field> {
        if !self.fields.contains_key(&(goal as i64)) {
            return None;
        }
        if let Some(f) = self.gap_fields.get(&goal) {
            return Some(f.clone());
        }
        let gg = self.gap_grid(m);
        let f: Field = Field::from(dijkstra(&gg, &[goal as f64], None));
        self.gap_fields.insert(goal, f.clone());
        Some(f)
    }
    /// the gap grid's fields made (cell order of making is not kept: tests read them by cell)
    pub fn gap_field_made(&self, k: usize) -> Option<Field> {
        self.gap_fields.get(&k).cloned()
    }
    /// planScratch(gridFor(m)) or of the gap grid (a gap grid that is the plain grid shares its scratch)
    pub fn plan_scratch(&mut self, m: &ParsedMap, gap: bool) -> &mut PlanScratch {
        let n = self.grid(m).cost.len();
        let own_gap = gap && {
            self.gap_grid(m);
            matches!(self.gap, Some(Some(_)))
        };
        if own_gap {
            self.gap_scratch.get_or_insert_with(|| PlanScratch::new(n))
        } else {
            self.scratch.get_or_insert_with(|| PlanScratch::new(n))
        }
    }
    /// the plan scratch taken out while a plan uses it beside a search (put back with put_scratch): the same object
    pub fn take_scratch(&mut self, m: &ParsedMap, gap: bool) -> PlanScratch {
        let n = self.grid(m).cost.len();
        let own_gap = gap && {
            self.gap_grid(m);
            matches!(self.gap, Some(Some(_)))
        };
        let slot = if own_gap { &mut self.gap_scratch } else { &mut self.scratch };
        slot.take().unwrap_or_else(|| PlanScratch::new(n))
    }
    pub fn put_scratch(&mut self, m: &ParsedMap, gap: bool, ps: PlanScratch) {
        let own_gap = gap && {
            self.gap_grid(m);
            matches!(self.gap, Some(Some(_)))
        };
        if own_gap {
            self.gap_scratch = Some(ps);
        } else {
            self.scratch = Some(ps);
        }
    }
    /// bot.ts:3544 bombThrows: where each bomb throws a ball coming at it each of 8 ways (as launches), once per map
    pub fn bomb_throws(&mut self, m: &ParsedMap) -> Rc<Vec<(usize, Launch)>> {
        if let Some(t) = &self.throws {
            return t.clone();
        }
        let g = self.grid(m);
        let (w, h) = (m.w as i64, m.h as i64);
        let r = PHYS.ball_radius + PHYS.spike_outer + 0.4;
        let mut near: HashMap<i64, Vec<usize>> = HashMap::new();
        let cell_of = |x: f64, y: f64| y.floor() as i64 * 100_003 + x.floor() as i64;
        for &si in &g.spikes {
            let sp = &m.features[si];
            near.entry(cell_of(sp.cx, sp.cy)).or_default().push(si);
        }
        let mut out: Vec<(usize, Launch)> = Vec::new();
        for f in &m.features {
            if f.kind != FeatType::Bomb || f.layer.unwrap_or(0) != 0 {
                continue;
            }
            let mut land = [-1i32; 9];
            let mut len = [0f32; 9];
            for dx in -1i64..=1 {
                for dy in -1i64..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let l = jsnum::hypot(dx as f64, dy as f64);
                    let ux = -(dx as f64) / l;
                    let uy = -(dy as f64) / l;
                    let (mut run, mut bad) = (0.0f64, false);
                    let mut s = 0.25;
                    while s <= 10.0 {
                        let x = f.cx + ux * s;
                        let y = f.cy + uy * s;
                        if wallish(grid_at(m, (x + ux * PHYS.ball_radius).floor() as i64, (y + uy * PHYS.ball_radius).floor() as i64)) {
                            break;
                        }
                        if !near.is_empty() {
                            let mut cy = (y - r).floor() as i64;
                            while cy <= (y + r).floor() as i64 && !bad {
                                let mut cx = (x - r).floor() as i64;
                                while cx <= (x + r).floor() as i64 && !bad {
                                    if let Some(list) = near.get(&(cy * 100_003 + cx)) {
                                        for &si in list {
                                            let sp = &m.features[si];
                                            if jsnum::hypot(sp.cx - x, sp.cy - y) < r {
                                                bad = true;
                                            }
                                        }
                                    }
                                    cx += 1;
                                }
                                cy += 1;
                            }
                        }
                        if bad {
                            break;
                        }
                        run = s;
                        s += 0.25;
                    }
                    if bad || run < 4.0 {
                        continue;
                    }
                    let back = jsnum::max(2.0, run - 1.5);
                    let lx = (f.cx + ux * back).floor() as i64;
                    let ly = (f.cy + uy * back).floor() as i64;
                    let k = ly * w + lx;
                    if lx < 0 || ly < 0 || lx >= w || ly >= h || g.cost[k as usize] == INF {
                        continue;
                    }
                    let i = ((dx + 1) * 3 + (dy + 1)) as usize;
                    land[i] = k as i32;
                    len[i] = back as f32;
                }
            }
            let key = (f.y as i64 * w + f.x as i64) as usize;
            let launch = Launch { land, len, tc: None };
            if let Some(e) = out.iter_mut().find(|e| e.0 == key) {
                e.1 = launch;
            } else {
                out.push((key, launch));
            }
        }
        let out = Rc::new(out);
        self.throws = Some(out.clone());
        out
    }
    /// botMap.ts:1059 shutIslands: islands with a search's shut cells walled too, cached by key (64 at most, then
    /// forgotten: as the TypeScript, which changes nothing but the work)
    fn shut_islands(&mut self, m: &ParsedMap, shut: &Shut) -> Rc<Vec<i32>> {
        if let Some(l) = self.shut_cache.get(&shut.key) {
            return l.clone();
        }
        if self.shut_cache.len() >= 64 {
            self.shut_cache.clear();
        }
        let g = self.grid(m);
        let n = g.w * g.h;
        let mut wall = vec![0u8; n];
        for &k in &shut.cells {
            if k >= 0 && (k as usize) < n {
                wall[k as usize] = 1;
            }
        }
        let lab = Rc::new(islands_of(&g, Some(&|k: usize| wall[k] != 0)));
        self.shut_cache.insert(shut.key.clone(), lab.clone());
        lab
    }
    /// findPath: A* over tiles with 8-way moves on the plain grid or (gap) the gap grid; jumps: portals ready now (cell
    /// to cell, TS Map order), launches: pads ready for us; None: no way
    pub fn find_path(&mut self, m: &ParsedMap, gap: bool, sx: i64, sy: i64, tx: i64, ty: i64, blocked: &mut dyn FnMut(usize) -> bool, extra: Option<&[f32]>, jumps: Option<&[(usize, usize)]>, launches: Option<&[(usize, Launch)]>, shut: Option<&Shut>, xb: Option<&ExtraBase>, trip: bool) -> Option<Vec<usize>> {
        let g = if gap { self.gap_grid(m) } else { self.grid(m) };
        let is_gap = g.base;
        let n = g.w * g.h;
        let start = sy * g.w as i64 + sx;
        let goal = ty * g.w as i64 + tx;
        if start == goal {
            return Some(vec![goal as usize]);
        }
        if goal < 0 || goal as usize >= n || start < 0 || start as usize >= n {
            return None;
        }
        let (start, goal) = (start as usize, goal as usize);
        if g.cost[goal] == INF || blocked(goal) {
            return None;
        }
        let lab = self.islands(m);
        if !may_reach(&g, start, goal, jumps, launches, &lab) {
            return None;
        }
        if let Some(sh) = shut {
            if !sh.cells.is_empty() {
                let sl = self.shut_islands(m, sh);
                if !may_reach(&g, start, goal, jumps, launches, &sl) {
                    return None;
                }
            }
        }
        let hf: Option<Field> = if self.perf_on {
            if is_gap {
                match self.gap_fields.get(&goal) {
                    Some(f) => Some(f.clone()),
                    None => self.gap_field(m, goal),
                }
            } else {
                self.fields.get(&(goal as i64)).cloned()
            }
        } else {
            None
        };
        if self.work.cap < n {
            self.work.grow(n);
        }
        let s = Search { start, goal, tx: tx as f64, ty: ty as f64, extra, jumps, launches, hf: hf.as_deref(), xb, trip };
        let mut pops = 0.0;
        let out = search(&mut self.work, &g, n, &s, blocked, self.perf_on, &mut pops);
        self.search_pops += pops;
        self.cost[C_SEARCH] += pops;
        out
    }
    /// botMap.ts:1239 routeCost: the cost of the best way between two cells with `blocked` cells as walls (A*;
    /// Infinity: no way), on the plain grid or the gap grid
    pub fn route_cost(&mut self, m: &ParsedMap, gap: bool, from: i64, to: i64, blocked: &[u8]) -> f64 {
        let g = if gap { self.gap_grid(m) } else { self.grid(m) };
        let n = g.w * g.h;
        if from < 0 || to < 0 || from as usize >= n || to as usize >= n {
            return f64::INFINITY;
        }
        if from == to {
            return 0.0;
        }
        let (from, to) = (from as usize, to as usize);
        let lab = self.islands(m);
        if g.cost[to] == INF || !may_reach(&g, from, to, None, None, &lab) {
            return f64::INFINITY;
        }
        if blocked[to] != 0 || !self.mask_reach(m, &g, from, to, blocked) {
            return f64::INFINITY;
        }
        let (tx, ty) = ((to % g.w) as f64, (to / g.w) as f64);
        let (gw, gh) = (g.w, g.h);
        let w = &mut self.rc_work;
        if w.cap < n {
            w.grow(n);
        }
        let gen = w.next_gen();
        w.heap.n = 0;
        let open = |k: usize| g.cost[k] != INF && blocked[k] == 0;
        macro_rules! g_at {
            ($k:expr) => {
                if w.seen[$k] == gen {
                    w.g[$k] as f64
                } else {
                    f64::INFINITY
                }
            };
        }
        w.seen[from] = gen;
        w.g[from] = 0.0;
        w.heap.push(octile(from, gw, tx, ty), from as i32);
        let mut iter = 0;
        while w.heap.n > 0 {
            let go = iter < 8000;
            iter += 1;
            if !go {
                break;
            }
            let k = w.heap.pop() as usize;
            if k == to {
                return g_at!(to);
            }
            let d = g_at!(k);
            if w.heap.top - octile(k, gw, tx, ty) > d + 1e-3 {
                continue;
            }
            let (x, y) = ((k % gw) as i64, (k / gw) as i64);
            for dy in -1i64..=1 {
                for dx in -1i64..=1 {
                    if dx == 0 && dy == 0 {
                        continue;
                    }
                    let (nx, ny) = (x + dx, y + dy);
                    if nx < 0 || ny < 0 || nx >= gw as i64 || ny >= gh as i64 {
                        continue;
                    }
                    let nk = (ny * gw as i64 + nx) as usize;
                    if !open(nk) {
                        continue;
                    }
                    if cut_at(&g, k as i64, nk as i64) {
                        continue;
                    }
                    let diag = dx != 0 && dy != 0;
                    if diag && (!open((y * gw as i64 + nx) as usize) || !open((ny * gw as i64 + x) as usize)) {
                        continue;
                    }
                    if g.oneway[nk] != 0 {
                        let o = LIP_DIRS[(g.oneway[nk] - 1) as usize];
                        if dx as f64 * o[0] + dy as f64 * o[1] < 0.0 {
                            continue;
                        }
                    }
                    let nd = d + (if diag { 1.414 } else { 1.0 }) * g.cost[nk] as f64;
                    if nd < g_at!(nk) {
                        w.seen[nk] = gen;
                        w.g[nk] = nd as f32;
                        w.heap.push(nd + octile(nk, gw, tx, ty), nk as i32);
                    }
                }
            }
            // (stairs, multi-layer maps)
            if let Some(st) = g.links.as_ref().and_then(|l| l.get(&(k as i64))) {
                for &nk in st {
                    let nk = nk as usize;
                    if !open(nk) {
                        continue;
                    }
                    let nd = d + 2.2 * g.cost[nk] as f64;
                    if nd < g_at!(nk) {
                        w.seen[nk] = gen;
                        w.g[nk] = nd as f32;
                        w.heap.push(nd + octile(nk, gw, tx, ty), nk as i32);
                    }
                }
            }
        }
        g_at!(to)
    }
    /// botMap.ts:1303 maskReach
    fn mask_reach(&mut self, _m: &ParsedMap, g: &Grid, from: usize, to: usize, blocked: &[u8]) -> bool {
        let n = g.w * g.h;
        let key: Vec<u32> = (0..n).filter(|&k| blocked[k] != 0 && g.cost[k] != INF).map(|k| k as u32).collect();
        if key.is_empty() {
            return true;
        }
        let lab = match self.mask_cache.get(&key) {
            Some(l) => l.clone(),
            None => {
                if self.mask_cache.len() >= 64 {
                    self.mask_cache.clear();
                }
                let l = Rc::new(islands_of(g, Some(&|k: usize| blocked[k] != 0)));
                self.mask_cache.insert(key, l.clone());
                l
            }
        };
        let gl = lab[to];
        if lab[from] >= 0 {
            return lab[from] == gl;
        }
        let (x, y) = ((from % g.w) as i64, (from / g.w) as i64);
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                let (nx, ny) = (x + dx, y + dy);
                if nx >= 0 && ny >= 0 && nx < g.w as i64 && ny < g.h as i64 && lab[(ny * g.w as i64 + nx) as usize] == gl {
                    return true;
                }
            }
        }
        // (or up its stairs)
        g.links.as_ref().and_then(|l| l.get(&(from as i64))).is_some_and(|st| st.iter().any(|&nk| lab[nk as usize] == gl))
    }
    /// botPrep.ts prepareBots, in its order: prepareBotMap, then the Classic pad shots for both teams, by a flag and all
    /// (the bomb throws are bot.ts's, cached the same either way: built on first ask). Nothing on a map map_ok refuses
    /// (the network brain plays it).
    pub fn prepare(&mut self, room: &Room) {
        let m = &room.map;
        if !map_ok(m) {
            return;
        }
        self.prepare_map(m);
        let pc = super::consts::PHYS_CLASSIC;
        for t in [1u8, 2] {
            self.pad_shots_for(m, &pc, t, false);
        }
        for t in [1u8, 2] {
            self.pad_shots_for(m, &pc, t, true);
        }
    }
    /// botMap.ts:1720 prepareBotMap: the grid and its islands, the room cost, the clearance (every sample), the pad
    /// launches, the fields to every flag, powerup, pad and bomb, the gap grid's fields to the flags, the end zones'
    pub fn prepare_map(&mut self, m: &ParsedMap) {
        if self.prepared {
            return;
        }
        self.prepared = true;
        let g = self.grid(m);
        self.islands(m);
        self.clear_cost(m);
        for l in 0..(if g.s != 0 { m.n_layers() } else { 1 }) as i64 {
            if let Some(c) = self.clearance_l(m, l) {
                c.fill();
            }
        }
        self.launches(m);
        // (a big map, lite: the fields made ahead are not limited by the state's few new ones, only by LITE_FIELDS_MAX)
        let left = self.lite_left;
        if self.lite {
            self.lite_left = u32::MAX;
        }
        // (big-maps, room-14b: a field is a Dijkstra pass over the map and a float a cell, kept; 16,376 pads on 200 by
        // 120 were 81 s and 1.5 GB in one think. The flags' always; pads, bombs and powerups past PAD_FIELDS_MAX only
        // the nearest a flag, the rest made when a bot asks. A map within the old limits (maplimits.rs V1: 586 at most)
        // never has more, so its fields are made as before)
        let pad = |f: &Feature| matches!(f.kind, FeatType::Powerup | FeatType::Boost | FeatType::Bomb);
        let keep: Option<std::collections::HashSet<usize>> = {
            let flags: Vec<(f64, f64)> = m.features.iter().filter(|f| f.kind == FeatType::Flag).map(|f| (f.cx, f.cy)).collect();
            let mut c: Vec<(f64, usize)> = m.features.iter().filter(|f| pad(f)).map(|f| (flags.iter().map(|q| jsnum::hypot(q.0 - f.cx, q.1 - f.cy)).fold(f64::INFINITY, f64::min), f.i)).collect();
            let most = if self.lite { LITE_PAD_FIELDS } else { PAD_FIELDS_MAX };
            (c.len() > most).then(|| {
                c.sort_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)));
                c.into_iter().take(most).map(|x| x.1).collect()
            })
        };
        for f in &m.features {
            if f.kind == FeatType::Flag || (pad(f) && keep.as_ref().map_or(true, |k| k.contains(&f.i))) {
                self.field_to(m, f.cx, f.cy, Some(f.layer.unwrap_or(0)));
            }
        }
        let gg = self.gap_grid(m);
        if gg.base {
            for f in &m.features {
                if f.kind == FeatType::Flag {
                    let k = stack_cell(&g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64) as usize;
                    if g.cost[k] != INF && self.fields.contains_key(&(k as i64)) {
                        self.gap_field(m, k);
                    }
                }
            }
        }
        if m.features.iter().any(|f| f.kind == FeatType::Endzone) {
            for team in [1u8, 2] {
                self.field_to_zone(m, team);
            }
        }
        self.lite_left = left;
    }
}

#[cfg(test)]
mod pads_tests {
    /// item pads beside other free objects (brain-props): a flag game of its own plays them on a map of one floor, when
    /// the rest of the objects are kinds objects_ok takes; plays() and the modes keep refusing them
    #[test]
    fn pads_mixed() {
        use super::super::world::{plays, plays_any, plays_mode};
        let s = serde_json::json!({});
        let d = |objs: serde_json::Value, layers: bool| {
            let mut m = serde_json::json!({ "id": "p", "mode": "ctf", "tiles": ["##########", "#r......b#", "#........#", "##########"], "objects": objs });
            if layers {
                m["layers"] = serde_json::json!([{ "tiles": ["##########", "#........#", "#........#", "##########"] }]);
            }
            m
        };
        let item = serde_json::json!({ "id": "i", "kind": "item", "x": 2.5, "y": 2.5, "params": { "it": "dash" } });
        let spike = serde_json::json!({ "id": "s", "kind": "spike", "x": 5.5, "y": 2.5 });
        let ball = serde_json::json!({ "id": "b", "kind": "ball", "x": 6.5, "y": 2.5 });
        let mixed = d(serde_json::json!([item.clone(), spike.clone()]), false);
        assert!(super::pads_mixed_ok(&mixed));
        assert!(plays_any(&mixed, &s, &["expert"]));
        // (plays() takes them too since brain-abil-1: s2_rules.rs takes, pads_with_ok)
        assert!(plays(&mixed, &s, &["expert"]));
        assert!(!plays_mode(&mixed, &s, &["expert"]));
        assert!(!super::pads_mixed_ok(&d(serde_json::json!([item.clone(), ball]), false)));
        assert!(!super::pads_mixed_ok(&d(serde_json::json!([item, spike.clone()]), true)));
        assert!(!super::pads_mixed_ok(&d(serde_json::json!([spike]), false)));
        // (tsoff-7b: on a top-down multi-layer map for a flag game of its own, beside map balls or the hazards' kinds)
        let saw = serde_json::json!({ "id": "w", "kind": "saw", "x": 4.5, "y": 2.5 });
        let lhaz = d(serde_json::json!([item.clone(), spike.clone(), saw.clone()]), true);
        assert!(super::pads_layer_ok(&lhaz, true) && !super::pads_layer_ok(&lhaz, false));
        assert!(plays_any(&lhaz, &s, &["regular"]) && !plays(&lhaz, &s, &["regular"]));
        let lball = d(serde_json::json!([item.clone(), spike.clone(), { "id": "b2", "kind": "ball", "x": 6.5, "y": 1.5 }]), true);
        assert!(super::balls_mixed_ok(&lball, true) && !super::balls_mixed_ok(&lball, false));
        assert!(plays_any(&lball, &s, &["rookie"]) && !plays(&lball, &s, &["rookie"]));
        assert!(!super::pads_layer_ok(&d(serde_json::json!([item, { "id": "a", "kind": "anvil", "x": 4.5, "y": 2.5 }]), true), true));
        assert!(!super::pads_layer_ok(&d(serde_json::json!([saw]), true), true));
    }
}

#[cfg(test)]
mod lite_tests {
    use super::*;
    /// big-maps (room-14b): the bots plan cheaper only on a map over the old limits' size or pieces; a map within them,
    /// or over only their gates, holes, bumpers or portals (custom-soft-limits played those before), plans as before
    #[test]
    fn lite_only_past_the_old_size_or_pieces() {
        let m = |tiles: Vec<String>| serde_json::json!({ "id": "l", "mode": "ctf", "tiles": tiles });
        let row = |w: usize, mid: &str| format!("#{mid}{}#", ".".repeat(w - 2 - mid.chars().count()));
        let plain = m(vec!["#".repeat(40), row(40, "rRbB"), "#".repeat(40)]);
        assert!(!lite_map(&plain));
        // (1,301 wide: over V1's side)
        assert!(lite_map(&m(vec!["#".repeat(1301), row(1301, "rRbB"), "#".repeat(1301)])));
        // (200 boosts on 40 by 3: over V1's 160 and one every 1,500 tiles)
        assert!(lite_map(&m(vec!["#".repeat(210), row(210, &format!("rRbB{}", "@".repeat(200))), "#".repeat(210)])));
        // (160 boosts: within it)
        assert!(!lite_map(&m(vec!["#".repeat(210), row(210, &format!("rRbB{}", "@".repeat(160))), "#".repeat(210)])));
        // (500 gates or 100 portals: over V1's soft limits for them only)
        assert!(!lite_map(&m(vec!["#".repeat(510), row(510, &format!("rRbB{}", "G".repeat(500))), "#".repeat(510)])));
        assert!(!lite_map(&m(vec!["#".repeat(110), row(110, &format!("rRbB{}", "p".repeat(100))), "#".repeat(110)])));
        let d = BotData::new(&ParsedMap::parse(&plain));
        assert!(!d.lite);
    }
}
