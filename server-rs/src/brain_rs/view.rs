//! The map as the TypeScript bots read it: shared/map.ts parseMap's ParsedMap (grid, features in parseMap's order with
//! their fields, byCell, flags, spawns, wall materials, wall pieces and drawn walls), for the maps the Rust brain plays
//! (world.rs plays). Field names follow the TypeScript's in
//! snake_case.
use serde_json::Value;

use super::consts::{pu_index, TEAM_BLUE, TEAM_RED, TICK_RATE};
use super::jsnum::round;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FeatType {
    Spike,
    Boost,
    Flag,
    Spawn,
    Bomb,
    Powerup,
    Button,
    Gate,
    Speed,
    Endzone,
    Portal,
    Rally,
    Egg,
    Bumper,
    Door,
    Checkpoint,
    Exit,
    Bwall,
    Whitehole,
    Swappad,
    Laser,
    Trap,
    Crumble,
    Track,
    Spikesw,
}

/// GateState, and Team for Feature.gate_pressed's 'team' (a press turns it the presser's color)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gate {
    Off,
    All,
    Red,
    Blue,
    Team,
}

/// a portal's one-way trip (Feature.exits)
#[derive(Clone, Debug, PartialEq)]
pub struct Exit {
    pub to: (i32, i32),
    pub w: f64,
    pub pair: Option<usize>,
    pub to_layer: Option<u8>,
}

/// shared/map.ts Feature
#[derive(Clone, Debug, PartialEq)]
pub struct Feature {
    pub i: usize,
    pub kind: FeatType,
    pub x: i32,
    pub y: i32,
    pub cx: f64,
    pub cy: f64,
    pub team: u8,
    pub gate_default: Option<Gate>,
    /// gatePressed (every gate tile's is 'team': Gate::Team)
    pub gate_pressed: Option<Gate>,
    pub targets: Option<Vec<usize>>,
    pub spread: Option<f64>,
    pub weight: Option<f64>,
    pub hold: Option<f64>,
    pub to: Option<(i32, i32)>,
    pub pair: Option<usize>,
    pub exit: bool,
    pub two_way: bool,
    pub rest: Option<f64>,
    pub pick: Option<Vec<usize>>,
    pub rot: Option<f64>,
    pub hole: bool,
    pub hole_k: Option<f64>,
    pub hole_push: bool,
    pub hole_r: Option<f64>,
    pub kick: Option<f64>,
    pub phase: Option<f64>,
    pub shut_first: Option<bool>,
    pub diag: Option<char>,
    pub exits: Vec<Exit>,
    pub layer: Option<u8>,
    pub to_layer: Option<u8>,
    /// a free boost with an arrow (params.aim): the unit vector it launches along (Feature.dir, B1b)
    pub dir: Option<(f64, f64)>,
    /// a free portal: the exact point it sends you to, its pair's (Feature.toAt, B1b)
    pub to_at: Option<(f64, f64)>,
}

impl Feature {
    fn new(i: usize, kind: FeatType, x: i32, y: i32, team: u8) -> Feature {
        Feature {
            i,
            kind,
            x,
            y,
            cx: x as f64 + 0.5,
            cy: y as f64 + 0.5,
            team,
            gate_default: None,
            gate_pressed: None,
            targets: None,
            spread: None,
            weight: None,
            hold: None,
            to: None,
            pair: None,
            exit: false,
            two_way: false,
            rest: None,
            pick: None,
            rot: None,
            hole: false,
            hole_k: None,
            hole_push: false,
            hole_r: None,
            kick: None,
            phase: None,
            shut_first: None,
            diag: None,
            exits: vec![],
            layer: None,
            to_layer: None,
            dir: None,
            to_at: None,
        }
    }
}

/// shared/map.ts ParsedMap (one floor)
#[derive(Clone, Debug)]
pub struct ParsedMap {
    pub id: String,
    pub w: i32,
    pub h: i32,
    /// grid[y][x]
    pub grid: Vec<Vec<char>>,
    pub features: Vec<Feature>,
    /// w * h, each cell's feature indices (empty: the TypeScript's undefined)
    pub by_cell: Vec<Vec<usize>>,
    /// the flags' feature indices, in order
    pub flags: Vec<usize>,
    /// each team's spawn features, team ascending (JavaScript's key order for { 1: [], 2: [] })
    pub spawns: Vec<(u8, Vec<usize>)>,
    pub gravity: f64,
    pub mat: Vec<u8>,
    pub def: Value,
    /// the walls' outline (map.ts traceWalls: parseMap's loops, in its order; W2's clearance is built from it)
    pub loops: Vec<Vec<(f64, f64)>>,
    /// a multi-layer map's views above the ground (mapLayers.ts m.layers less the ground itself: layer l is
    /// layers[l - 1]); each view has its own grid, byCell, materials, loops and def, and the whole map's features,
    /// flags and spawns. Empty on a map with one layer (TypeScript: no m.layers)
    pub layers: Vec<ParsedMap>,
    /// which layers are planes (bit l: layer l)
    pub planes: u32,
    /// the free objects (map.ts m.objIx: shared/objects.ts buildObjIndex, the room's own port, objects.rs), None on a
    /// map without any (B1b)
    pub objs: Option<std::sync::Arc<crate::objects::ObjIndex>>,
    /// the drawn walls that are valid (map.ts m.drawn: resolveDrawn over fixedDrawn, cad.ts FlatWall; botMap.ts
    /// buildClearance reads them), empty on a map with neither wall pieces nor drawn walls (B1b)
    pub drawn: std::sync::Arc<Vec<crate::cad::FlatWall>>,
    /// which layer this view is (0: the ground, or a map of one floor), for what reads the free objects on a view's own
    /// layer (physics.ts floorAt's pools; B1b)
    pub lnum: i64,
    /// a layer view's whole map (botMap.ts gridOne reads the contraptions off `m.layers[0]`, the ground, whose def is
    /// the whole map's: a layer's own def has no layers, so its contraptions would read as the ground's); None on the
    /// ground or a map of one floor (brain-props)
    pub whole: Option<std::sync::Arc<Value>>,
    /// s2.rs mini_capped(&def), worked out once at parse (def's "mode" and "mini" never change after it): Bot::skill
    /// asks on every call
    pub mini_cap: bool,
    /// drive.rs hazards_near's boosts, bombs and gates by cell (hz_cells_of), made on first use (cells and features
    /// never change once parsed)
    pub hz_cells: std::sync::OnceLock<Vec<(i32, i32, u32)>>,
    /// bot_shots.rs fast_lineup's ground boosts and bombs (feature indices in the map's order), made on first use
    pub pads0: std::sync::OnceLock<Vec<u32>>,
}

pub const NEUTRAL_SPEED: char = '±';
/// map.ts MAX_LAYERS (the ground included) and LAYER_FIELDS (a layer's own per-tile settings)
pub const MAX_LAYERS: usize = 4;
const LAYER_FIELDS: [&str; 17] = ["signs", "holes", "conveyorSpeed", "tileTeam", "bumperKick", "wallMat", "pieceOpts", "shapes", "drawn", "wallStyle", "portalRest", "tileRest", "puPick", "puRotate", "buttonHold", "spawnOpts", "traps"];
pub const LASER_CHAR: char = '¦';
pub const TRAP_CHAR: char = '¨';
pub const SAW_CHAR: char = '¤';
pub const CRUSHER_CHAR: char = '¬';
pub const CRUMBLE_CHAR: char = '÷';
pub const BUMPER_KICKS: [f64; 4] = [0.6, 1.0, 1.4, 1.8];
pub const HOLE_RADII: [f64; 4] = [2.5, 3.5, 4.5, 5.5];

/// shared/map.ts isSolidChar
pub fn is_solid_char(c: char) -> bool {
    matches!(c, '#' | '=' | '~' | '&' | '$' | '+' | LASER_CHAR | '£' | '¢' | '¥' | '¿' | '©')
}
/// isDiagChar
pub fn is_diag_char(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
/// ONEWAY_DIR has it
pub fn is_oneway_char(c: char) -> bool {
    matches!(c, 'E' | 'W' | 'N' | 'S' | 'L' | 'H' | 'C' | 'M')
}

fn num_at(v: &Value, x: i32, y: i32) -> Option<f64> {
    v.get(format!("{x},{y}")).and_then(|n| n.as_f64()).filter(|n| n.is_finite())
}
fn snap_preset(list: &[f64], v: f64) -> f64 {
    list.iter().fold(list[0], |b, &x| if (x - v).abs() < (b - v).abs() { x } else { b })
}
/// tileTeamAt
pub fn tile_team_at(def: &Value, x: i32, y: i32) -> u8 {
    match def["tileTeam"].get(format!("{x},{y}")).and_then(|t| t.as_f64()) {
        Some(t) if t == 1.0 || t == 2.0 || t == 3.0 || t == 4.0 => t as u8,
        _ => 0,
    }
}
fn mat_code(m: &str) -> u8 {
    match m {
        "rubber" => 1,
        "cushion" => 2,
        "sticky" => 3,
        "slick" => 4,
        "ice" => 5,
        "metal" => 6,
        "bouncy" => 7,
        _ => 0,
    }
}
/// matOf (as a MAT_CODE)
fn mat_of(def: &Value, c: char, x: i32, y: i32) -> u8 {
    match c {
        '=' => return 1,
        '~' => return 2,
        '&' => return 3,
        '$' => return 4,
        _ => {}
    }
    if c == '#' || is_diag_char(c) {
        if let Some(m) = def["wallMat"].get(format!("{x},{y}")).and_then(|m| m.as_str()) {
            return mat_code(m);
        }
    }
    0
}
fn cell_of(v: &Value) -> Option<(i32, i32, i32)> {
    let a = v.as_array()?;
    let n = |i: usize| a.get(i).and_then(|x| x.as_f64());
    Some((n(0)? as i32, n(1)? as i32, n(2).unwrap_or(0.0) as i32))
}

impl ParsedMap {
    /// charAt: '#' outside
    #[inline]
    pub fn char_at(&self, x: i32, y: i32) -> char {
        if x < 0 || y < 0 || x >= self.w || y >= self.h {
            return '#';
        }
        self.grid[y as usize][x as usize]
    }
    #[inline]
    pub fn feat(&self, i: usize) -> &Feature {
        &self.features[i]
    }
    /// the cell's feature indices (none outside)
    #[inline]
    pub fn cell(&self, x: i32, y: i32) -> &[usize] {
        if x < 0 || y < 0 || x >= self.w || y >= self.h {
            return &[];
        }
        &self.by_cell[(y * self.w + x) as usize]
    }
    /// by_cell at a raw index (TypeScript byCell[k]; none outside, as undefined)
    #[inline]
    pub fn cell_k(&self, k: i64) -> &[usize] {
        if k < 0 || k as usize >= self.by_cell.len() {
            return &[];
        }
        &self.by_cell[k as usize]
    }
    /// map.spawns[team] (none: undefined)
    pub fn spawns_of(&self, team: u8) -> Option<&[usize]> {
        self.spawns.iter().find(|s| s.0 == team).map(|s| s.1.as_slice())
    }

    /// shared/map.ts parseMap (world.rs plays says which maps)
    pub fn parse(def: &Value) -> ParsedMap {
        Self::parse_sub(def, false)
    }
    /// parseMap(def, sub): `sub`, a layer's view of a multi-layer map, leaves out the hazards' own features, which
    /// parseLayered adds last for every layer (brain-last2: each view added its own, so a track's feature came once per
    /// layer, after the ground's tiles, and every layer's feature index after it was one more than the room's)
    fn parse_sub(def: &Value, sub: bool) -> ParsedMap {
        if def["layers"].as_array().is_some_and(|a| !a.is_empty()) {
            return Self::parse_layered(def);
        }
        let rows: Vec<Vec<char>> = def["tiles"].as_array().map(|a| a.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect()).unwrap_or_default();
        let h = rows.len() as i32;
        let w = rows.iter().map(|r| r.len() as i32).max().unwrap_or(i32::MIN.max(0));
        let mut grid: Vec<Vec<char>> = rows
            .into_iter()
            .map(|mut r| {
                while (r.len() as i32) < w {
                    r.push('#');
                }
                r
            })
            .collect();
        // (wall pieces and drawn walls: their cells read as wall to everything that goes by the grid, map.ts shapeGrid,
        // the room's own port: wallpieces.rs; B1b)
        // (BR_NOSHAPE=1, a check's control: a copy that knows nothing of them)
        static NOSHAPE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        let off = *NOSHAPE.get_or_init(|| std::env::var("BR_NOSHAPE").is_ok_and(|v| v == "1"));
        let shaped = if w > 0 && h > 0 && !off { crate::wallpieces::shape_grid(def, &mut grid) } else { None };
        let mut m = ParsedMap {
            id: def["id"].as_str().unwrap_or("").to_string(),
            w,
            h,
            grid,
            features: vec![],
            by_cell: vec![vec![]; (w.max(0) * h.max(0)) as usize],
            flags: vec![],
            spawns: vec![],
            gravity: def["gravity"].as_f64().unwrap_or(0.0),
            mat: vec![0; (w.max(0) * h.max(0)) as usize],
            def: def.clone(),
            loops: vec![],
            layers: vec![],
            planes: 0,
            objs: None,
            drawn: Default::default(),
            lnum: 0,
            whole: None,
            mini_cap: super::s2::mini_capped(def),
            hz_cells: Default::default(),
            pads0: Default::default(),
        };
        let tile_rest_at = |x: i32, y: i32, f: &mut Feature| {
            if let Some(r) = num_at(&def["tileRest"], x, y) {
                f.rest = Some(if r < 0.0 { -1.0 } else { round(r.min(600.0) * TICK_RATE as f64) });
            }
        };
        for y in 0..h {
            for x in 0..w {
                let c = m.grid[y as usize][x as usize];
                use FeatType::*;
                let (kind, team) = match c {
                    '*' | 'G' => (Spike, 0),
                    'w' => (Whitehole, 0),
                    'O' => (Bumper, 0),
                    'c' => (Checkpoint, 0),
                    'P' => (Exit, 0),
                    'd' | 'D' => (Bwall, 0),
                    't' | 'T' => (Door, 0),
                    'o' => (Boost, 0),
                    'm' => (Boost, TEAM_RED as u8),
                    'n' => (Boost, TEAM_BLUE as u8),
                    'R' => (Flag, TEAM_RED as u8),
                    'B' => (Flag, TEAM_BLUE as u8),
                    'Y' => (Flag, 0),
                    'r' => (Spawn, TEAM_RED as u8),
                    'b' => (Spawn, TEAM_BLUE as u8),
                    '@' => (Bomb, 0),
                    '%' => (Powerup, 0),
                    'x' => (Button, 0),
                    'g' | 'k' | 'U' | 'I' | 'J' | 'K' => (Gate, 0),
                    'h' => (Gate, TEAM_RED as u8),
                    'j' => (Gate, TEAM_BLUE as u8),
                    '(' => (Speed, TEAM_RED as u8),
                    ')' => (Speed, TEAM_BLUE as u8),
                    NEUTRAL_SPEED => (Speed, 0),
                    '[' => (Endzone, TEAM_RED as u8),
                    ']' => (Endzone, TEAM_BLUE as u8),
                    'p' => (Portal, 0),
                    'Q' => (Rally, 0),
                    'e' => (Egg, 0),
                    '-' => (Swappad, 0),
                    LASER_CHAR => (Laser, 0),
                    TRAP_CHAR => (Trap, 0),
                    _ => continue,
                };
                let mut f = Feature::new(m.features.len(), kind, x, y, team);
                match c {
                    'G' | 'w' => {
                        let o = def["holes"].get(format!("{x},{y}"));
                        let k = o.and_then(|o| o["k"].as_f64()).filter(|k| k.is_finite()).map_or(1.0, |k| k.min(3.0).max(0.25));
                        if c == 'G' {
                            f.hole = true;
                        } else {
                            f.hole_push = true;
                        }
                        f.hole_k = Some(k);
                        if let Some(r) = o.and_then(|o| o["r"].as_f64()).filter(|r| r.is_finite()) {
                            f.hole_r = Some(snap_preset(&HOLE_RADII, r));
                        }
                    }
                    'O' => f.kick = num_at(&def["bumperKick"], x, y).map(|v| snap_preset(&BUMPER_KICKS, v)),
                    'd' => f.shut_first = Some(true),
                    'D' => f.shut_first = Some(false),
                    't' => f.phase = Some(0.0),
                    'T' => f.phase = Some(1.0),
                    'o' | 'm' | 'n' | '@' => tile_rest_at(x, y, &mut f),
                    '%' => {
                        tile_rest_at(x, y, &mut f);
                        let key = format!("{x},{y}");
                        let own: Vec<&str> = def["puPick"][&key].as_array().map(|a| a.iter().filter_map(|k| k.as_str()).collect()).unwrap_or_default();
                        let src: Vec<&str> = if !own.is_empty() { own } else { def["puPickAll"].as_array().map(|a| a.iter().filter_map(|k| k.as_str()).collect()).unwrap_or_default() };
                        let mut list: Vec<usize> = vec![];
                        for k in src {
                            if let Some(i) = pu_index(k) {
                                if !list.contains(&i) {
                                    list.push(i);
                                }
                            }
                        }
                        if let Some(r) = num_at(&def["puRotate"], x, y).filter(|r| *r >= 5.0) {
                            f.rot = Some(round(r.min(30.0) * TICK_RATE as f64));
                        }
                        if !list.is_empty() {
                            f.pick = Some(list);
                        }
                    }
                    'x' => {
                        f.targets = Some(vec![]);
                        let key = format!("{x},{y}");
                        let s = def["buttonHold"].get(&key).and_then(|v| v.as_f64()).or_else(|| def["buttonHoldAll"].as_f64());
                        if let Some(s) = s.filter(|s| s.is_finite() && *s != 0.0) {
                            f.hold = Some(if s < 0.0 { -1.0 } else { round(s.min(600.0) * TICK_RATE as f64) });
                        }
                    }
                    'r' | 'b' => {
                        let mut o = def["spawnAll"].as_object().cloned().unwrap_or_default();
                        if let Some(own) = def["spawnOpts"].get(format!("{x},{y}")).and_then(|v| v.as_object()) {
                            for (k, v) in own {
                                o.insert(k.clone(), v.clone());
                            }
                        }
                        if let Some(r) = o.get("r").and_then(|v| v.as_f64()).filter(|v| v.is_finite()) {
                            f.spread = Some(r.min(30.0).max(0.0));
                        }
                        if let Some(wt) = o.get("w").and_then(|v| v.as_f64()).filter(|v| v.is_finite()) {
                            f.weight = Some(wt.min(100.0).max(0.0));
                        }
                    }
                    'g' | 'k' | 'h' | 'j' | 'U' | 'I' | 'J' | 'K' => {
                        f.gate_default = Some(match c {
                            'k' => self::Gate::All,
                            'h' => self::Gate::Red,
                            'j' => self::Gate::Blue,
                            _ => self::Gate::Off,
                        });
                        f.gate_pressed = Some(self::Gate::Team);
                        f.diag = match c {
                            'U' => Some('7'),
                            'I' => Some('9'),
                            'J' => Some('1'),
                            'K' => Some('3'),
                            _ => None,
                        };
                    }
                    'p' => {
                        let key = format!("{x},{y}");
                        if let Some(r) = def["portalRest"].get(&key).and_then(|v| v.as_f64()).or_else(|| def["portalRestAll"].as_f64()).filter(|r| *r >= 0.0) {
                            f.rest = Some(round(r.min(600.0) * TICK_RATE as f64));
                        }
                        // (a team portal: TEAM_PORTALS on)
                        f.team = tile_team_at(def, x, y);
                    }
                    _ => {}
                }
                m.add(f);
            }
        }
        // (crumbling floor patches, after every tile's: map.ts crumbleFeatures, the room's own port, traps.rs patches)
        if m.grid.iter().any(|r| r.contains(&CRUMBLE_CHAR)) {
            for cells in crate::room::traps::patches(def, &m.grid) {
                let (x, y) = ((cells[0] % w as i64) as i32, (cells[0] / w as i64) as i32);
                let f = Feature::new(m.features.len(), FeatType::Crumble, x, y, 0);
                m.add(f);
            }
        }
        m.resolve_links();
        if let Some(zs) = def["spawnZones"].as_array() {
            for z in zs {
                let team = z["team"].as_f64().unwrap_or(0.0);
                let (zx, zy) = (z["x"].as_f64().unwrap_or(-1.0), z["y"].as_f64().unwrap_or(-1.0));
                if (team == 1.0 || team == 2.0) && zx >= 0.0 && zy >= 0.0 && zx < w as f64 && zy < h as f64 {
                    let r = z["r"].as_f64().filter(|r| !r.is_nan()).unwrap_or(0.0);
                    let mut f = Feature::new(m.features.len(), FeatType::Spawn, zx as i32, zy as i32, team as u8);
                    f.spread = Some(r.min(20.0).max(0.0));
                    m.add(f);
                }
            }
        }
        // (free objects' features, after every tile's: map.ts addObjects, B1b)
        if def["objects"].as_array().is_some_and(|a| !a.is_empty()) {
            if let Ok(Some(ix)) = crate::objects::build_obj_index(def) {
                m.add_objects(&ix);
                m.objs = Some(std::sync::Arc::new(ix));
            }
        }
        // (the hazards' features, after every other: buildTraps, the room's own port, traps.rs add_features; B1b)
        if !sub {
            m.add_hazards(def);
        }
        m.spawns = vec![(1, vec![]), (2, vec![])];
        for f in &m.features {
            if f.kind == FeatType::Spawn {
                match m.spawns.iter_mut().find(|s| s.0 == f.team) {
                    Some(s) => s.1.push(f.i),
                    None => m.spawns.push((f.team, vec![f.i])),
                }
            }
        }
        m.spawns.sort_by_key(|s| s.0);
        m.flags = m.features.iter().filter(|f| f.kind == FeatType::Flag).map(|f| f.i).collect();
        for y in 0..h {
            for x in 0..w {
                m.mat[(y * w + x) as usize] = mat_of(def, m.grid[y as usize][x as usize], x, y);
            }
        }
        // (a piece's or drawn wall's material is its own on the cells it covers; the outline round the pieces' own
        // shapes, map.ts traceShaped)
        match shaped {
            Some(s) => {
                crate::wallpieces::piece_mats(&s, w as usize, &mut m.mat);
                m.loops = crate::wallpieces::trace_shaped(&m.grid, &s);
                m.drawn = std::sync::Arc::new(s.drawn);
            }
            None => m.loops = crate::mapgrid::trace_walls(&m.grid, w, h).into_iter().map(|lp| lp.into_iter().map(|p| (p.0 as f64, p.1 as f64)).collect()).collect(),
        }
        m
    }

    /// map.ts addObjects: the objects' features (spikes, holes, bumpers, boosts, powerups, portals) at their exact
    /// points, each listed in its own layer's byCell (views[r.l]: the ground is this map, a layer one of its views; none
    /// past the last) in every cell within OBJ_TOUCH of it (no team tile rule), and their portals paired
    fn add_objects(&mut self, ix: &crate::objects::ObjIndex) {
        use crate::objects::OBJ_TOUCH;
        let mut of: Vec<(usize, usize)> = vec![];
        for (oi, ty, team, extra) in ix.features() {
            let r = &ix.list[oi];
            if r.l < 0 || (r.l > 0 && self.layers.get(r.l as usize - 1).is_none()) {
                continue;
            }
            let kind = match ty {
                "spike" => FeatType::Spike,
                "whitehole" => FeatType::Whitehole,
                "bumper" => FeatType::Bumper,
                "boost" => FeatType::Boost,
                "powerup" => FeatType::Powerup,
                _ => FeatType::Portal,
            };
            let (x, y) = ((r.x.floor() as i32).min(self.w - 1), (r.y.floor() as i32).min(self.h - 1));
            let mut f = Feature::new(self.features.len(), kind, x, y, team as u8);
            f.cx = r.x;
            f.cy = r.y;
            f.hole = extra["hole"] == true;
            f.hole_push = extra["holePush"] == true;
            f.hole_k = extra["holeK"].as_f64();
            f.hole_r = extra["holeR"].as_f64();
            f.kick = extra["kick"].as_f64();
            if let Some(d) = extra["dir"].as_array() {
                f.dir = Some((d[0].as_f64().unwrap_or(0.0), d[1].as_f64().unwrap_or(0.0)));
            }
            if let Some(a) = extra["pick"].as_array() {
                f.pick = Some(a.iter().filter_map(|k| k.as_str().and_then(pu_index)).collect());
            }
            if r.l != 0 {
                f.layer = Some(r.l as u8);
            }
            let i = f.i;
            self.features.push(f);
            of.push((oi, i));
            let cy0 = (r.y - OBJ_TOUCH).floor().max(0.0) as i32;
            let cy1 = ((r.y + OBJ_TOUCH).floor() as i32).min(self.h - 1);
            let cx0 = (r.x - OBJ_TOUCH).floor().max(0.0) as i32;
            let cx1 = ((r.x + OBJ_TOUCH).floor() as i32).min(self.w - 1);
            let w = self.w;
            let by_cell = if r.l == 0 { &mut self.by_cell } else { &mut self.layers[r.l as usize - 1].by_cell };
            for cy in cy0..=cy1 {
                for cx in cx0..=cx1 {
                    by_cell[(cy * w + cx) as usize].push(i);
                }
            }
        }
        let fi = |o: usize| of.iter().find(|p| p.0 == o).map(|p| p.1);
        for (a, b) in ix.portal_pairs() {
            let (Some(fa), Some(fb)) = (fi(a), fi(b)) else { continue };
            for (p, q) in [(fa, fb), (fb, fa)] {
                let (qx, qy, ql, qcx, qcy) = (self.features[q].x, self.features[q].y, self.features[q].layer, self.features[q].cx, self.features[q].cy);
                let fp = &mut self.features[p];
                fp.to = Some((qx, qy));
                fp.to_at = Some((qcx, qcy));
                if ql.is_some_and(|l| l != 0) {
                    fp.to_layer = ql;
                }
                fp.pair = Some(q);
                fp.two_way = true;
                self.features[q].exit = true;
            }
        }
    }

    /// buildTraps' features (one floor): hazard objects' lasers and spike traps at their points, one per track, the
    /// buttons' links to them, the spike blocks' on/off state last (traps.rs add_features on the features so far)
    fn add_hazards(&mut self, def: &Value) {
        let mut js: Vec<Value> = self
            .features
            .iter()
            .map(|f| serde_json::json!({ "type": format!("{:?}", f.kind).to_lowercase(), "x": f.x, "y": f.y, "targets": f.targets.clone().unwrap_or_default() }))
            .collect();
        let n0 = js.len();
        crate::room::traps::add_features(def, &self.grid, &mut js);
        if js.len() == n0 {
            return;
        }
        for (i, j) in js.iter().enumerate() {
            if i < n0 {
                if self.features[i].kind == FeatType::Button {
                    self.features[i].targets = Some(j["targets"].as_array().map(|a| a.iter().filter_map(|v| v.as_u64().map(|v| v as usize)).collect()).unwrap_or_default());
                }
                continue;
            }
            let kind = match j["type"].as_str() {
                Some("laser") => FeatType::Laser,
                Some("trap") => FeatType::Trap,
                Some("track") => FeatType::Track,
                _ => FeatType::Spikesw,
            };
            let mut f = Feature::new(self.features.len(), kind, j["x"].as_i64().unwrap_or(0) as i32, j["y"].as_i64().unwrap_or(0) as i32, 0);
            f.cx = j["cx"].as_f64().unwrap_or(f.cx);
            f.cy = j["cy"].as_f64().unwrap_or(f.cy);
            self.add(f);
        }
    }

    /// parseLayered's buildTraps features (brain-last2): hazard objects' lasers and spike traps, one per track, each on
    /// its layer, the buttons' links to them by [x, y, layer], the spike blocks' on/off state last (trapslayers.rs
    /// add_features on the features so far); each in its layer's view's cells
    fn add_hazards_layered(&mut self, def: &Value) {
        let mut js: Vec<Value> = self
            .features
            .iter()
            .map(|f| {
                let mut j = serde_json::json!({ "type": format!("{:?}", f.kind).to_lowercase(), "x": f.x, "y": f.y, "targets": f.targets.clone().unwrap_or_default() });
                if let Some(l) = f.layer.filter(|&l| l != 0) {
                    j["layer"] = serde_json::json!(l);
                }
                j
            })
            .collect();
        let n0 = js.len();
        crate::room::traps::layered::add_features(def, &mut js);
        if js.len() == n0 {
            return;
        }
        for (i, j) in js.iter().enumerate() {
            if i < n0 {
                if self.features[i].kind == FeatType::Button {
                    self.features[i].targets = Some(j["targets"].as_array().map(|a| a.iter().filter_map(|v| v.as_u64().map(|v| v as usize)).collect()).unwrap_or_default());
                }
                continue;
            }
            let kind = match j["type"].as_str() {
                Some("laser") => FeatType::Laser,
                Some("trap") => FeatType::Trap,
                Some("track") => FeatType::Track,
                _ => FeatType::Spikesw,
            };
            let l = j["layer"].as_u64().unwrap_or(0) as u8;
            let mut f = Feature::new(self.features.len(), kind, j["x"].as_i64().unwrap_or(0) as i32, j["y"].as_i64().unwrap_or(0) as i32, 0);
            f.cx = j["cx"].as_f64().unwrap_or(f.cx);
            f.cy = j["cy"].as_f64().unwrap_or(f.cy);
            let k = (f.y * self.w + f.x) as usize;
            if l != 0 {
                f.layer = Some(l);
                if let Some(v) = self.layers.get_mut(l as usize - 1) {
                    v.by_cell[k].push(f.i);
                }
            } else {
                self.by_cell[k].push(f.i);
            }
            self.features.push(f);
        }
    }

    /// parseMap's add: a team tile made green's or gold's (tileTeam 3 or 4) for team features but flags and gates
    fn add(&mut self, mut f: Feature) {
        if f.team != 0 && f.kind != FeatType::Flag && f.kind != FeatType::Gate {
            let tt = tile_team_at(&self.def, f.x, f.y);
            if tt != 0 {
                f.team = tt;
            }
        }
        let k = (f.y * self.w + f.x) as usize;
        self.by_cell[k].push(f.i);
        self.features.push(f);
    }

    fn at(&self, c: (i32, i32, i32), kind: FeatType) -> Option<usize> {
        if c.0 < 0 || c.1 < 0 || c.0 >= self.w || c.1 >= self.h {
            return None;
        }
        // (a multi-layer map: the cell on its layer's view, none past the last; one layer reads the ground)
        let v = if self.layers.is_empty() || c.2 == 0 {
            self
        } else if c.2 < 0 {
            return None;
        } else {
            self.layers.get(c.2 as usize - 1)?
        };
        v.by_cell[(c.1 * self.w + c.0) as usize].iter().copied().find(|&i| self.features[i].kind == kind)
    }

    /// mapLayers.ts isLayered
    pub fn is_layered(&self) -> bool {
        !self.layers.is_empty()
    }
    /// mapLayers.ts layerView: layer l's view (the map itself for the ground or a layer it doesn't have)
    pub fn layer_view(&self, l: i64) -> &ParsedMap {
        if l > 0 {
            if let Some(v) = self.layers.get(l as usize - 1) {
                return v;
            }
        }
        self
    }
    /// how many layers (the ground included)
    pub fn n_layers(&self) -> usize {
        1 + self.layers.len()
    }
    /// mapLayers.ts isPlaneLayer
    pub fn is_plane(&self, l: i64) -> bool {
        (0..32).contains(&l) && (self.planes >> l) & 1 == 1
    }

    /// map.ts layerDef: the map as layer l sees it (its tiles and per-tile settings, the map's own rules, no links,
    /// portals, one-way trips or objects)
    fn layer_def(def: &Value, l: usize) -> Value {
        let mut base = def.clone();
        if let Some(o) = base.as_object_mut() {
            for k in ["layers", "links", "portals", "oneWay", "oneWayWeight", "objects"] {
                o.remove(k);
            }
        }
        if l == 0 {
            return base;
        }
        let tiles = def["tiles"].as_array().cloned().unwrap_or_default();
        let h = tiles.len();
        let w = tiles.iter().map(|r| r.as_str().map_or(0, |s| s.chars().count())).max().unwrap_or(0);
        let lay = &def["layers"][l - 1];
        let rows = lay["tiles"].as_array().cloned().unwrap_or_default();
        let mut fit: Vec<Value> = vec![];
        for y in 0..h {
            let r: String = rows.get(y).and_then(|v| v.as_str()).map(|s| s.chars().take(w).collect()).unwrap_or_default();
            let n = r.chars().count();
            fit.push(Value::String(if n < w { format!("{r}{}", "#".repeat(w - n)) } else { r }));
        }
        let o = base.as_object_mut().unwrap();
        o.remove("spawnZones");
        o.insert("tiles".into(), Value::Array(fit));
        for k in LAYER_FIELDS {
            match lay.get(k) {
                Some(v) if !v.is_null() => {
                    o.insert(k.into(), v.clone());
                }
                _ => {
                    o.remove(k);
                }
            }
        }
        base
    }

    /// map.ts parseLayered: each layer parsed on its own, its features added to one list (tagged with their layer),
    /// then buttons and portals joined across layers; the ground's view is the map itself
    fn parse_layered(def: &Value) -> ParsedMap {
        let n = def["layers"].as_array().map_or(0, |a| a.len()).min(MAX_LAYERS - 1);
        let mut ground = Self::parse_sub(&Self::layer_def(def, 0), true);
        ground.def = def.clone();
        ground.mini_cap = super::s2::mini_capped(def);
        let mut views: Vec<ParsedMap> = vec![];
        let mut planes = 0u32;
        for l in 1..=n {
            let mut v = Self::parse_sub(&Self::layer_def(def, l), true);
            v.lnum = l as i64;
            let off = ground.features.len();
            for mut f in v.features.drain(..) {
                f.i += off;
                f.layer = Some(l as u8);
                ground.features.push(f);
            }
            for c in v.by_cell.iter_mut() {
                for i in c.iter_mut() {
                    *i += off;
                }
            }
            views.push(v);
            if def["layers"][l - 1]["kind"].as_str() == Some("plane") {
                planes |= 1 << l;
            }
        }
        // (each layer's view reads the contraptions off the whole map, brain-props; and the hazards, botHazFor's
        // m.layers[0], brain-last2)
        if def["contraptions"].as_array().is_some_and(|a| !a.is_empty()) || crate::room::contraptions::has_props(def) || super::hazards::has_any(def) {
            let whole = std::sync::Arc::new(def.clone());
            for v in views.iter_mut() {
                v.whole = Some(whole.clone());
            }
        }
        ground.layers = views;
        ground.planes = planes;
        ground.resolve_links();
        // (free objects, each on its own layer, after every layer's tiles; every view reads the ground's index, objects.ts
        // objIndexOf; B1b)
        if def["objects"].as_array().is_some_and(|a| !a.is_empty()) {
            if let Ok(Some(ix)) = crate::objects::build_obj_index(def) {
                ground.add_objects(&ix);
                let ix = std::sync::Arc::new(ix);
                ground.objs = Some(ix.clone());
                for v in ground.layers.iter_mut() {
                    v.objs = Some(ix.clone());
                }
            }
        }
        // (the hazards, every layer's, last: map.ts parseLayered's buildTraps, the room's own port, trapslayers.rs)
        ground.add_hazards_layered(def);
        let mut spawns: Vec<(u8, Vec<usize>)> = vec![(1, vec![]), (2, vec![])];
        for f in &ground.features {
            if f.kind == FeatType::Spawn {
                match spawns.iter_mut().find(|s| s.0 == f.team) {
                    Some(s) => s.1.push(f.i),
                    None => spawns.push((f.team, vec![f.i])),
                }
            }
        }
        spawns.sort_by_key(|s| s.0);
        ground.spawns = spawns;
        ground.flags = ground.features.iter().filter(|f| f.kind == FeatType::Flag).map(|f| f.i).collect();
        let (features, flags, sp) = (ground.features.clone(), ground.flags.clone(), ground.spawns.clone());
        for v in ground.layers.iter_mut() {
            v.features = features.clone();
            v.flags = flags.clone();
            v.spawns = sp.clone();
            v.planes = planes;
        }
        ground
    }

    fn send(&mut self, from: usize, to: (i32, i32, i32)) {
        self.features[from].to = Some((to.0, to.1));
        self.features[from].to_layer = if to.2 != 0 { Some(to.2 as u8) } else { None };
        let dest = self.at(to, FeatType::Portal);
        self.features[from].pair = dest;
        if let Some(d) = dest {
            self.features[d].exit = true;
        }
    }

    /// map.ts resolveLinks
    fn resolve_links(&mut self) {
        let def = self.def.clone();
        for l in def["links"].as_array().into_iter().flatten() {
            let Some(b) = cell_of(&l["button"]).and_then(|c| self.at(c, FeatType::Button)) else { continue };
            for t in l["targets"].as_array().into_iter().flatten() {
                let Some(c) = cell_of(t) else { continue };
                let g = self.at(c, FeatType::Gate).or_else(|| self.at(c, FeatType::Bomb)).or_else(|| self.at(c, FeatType::Bwall)).or_else(|| self.at(c, FeatType::Laser)).or_else(|| self.at(c, FeatType::Trap));
                if let Some(g) = g {
                    let ts = self.features[b].targets.get_or_insert_with(Vec::new);
                    if !ts.contains(&g) {
                        ts.push(g);
                    }
                }
            }
        }
        for p in def["portals"].as_array().into_iter().flatten() {
            let (Some(a), Some(b)) = (cell_of(&p[0]), cell_of(&p[1])) else { continue };
            let pa = self.at(a, FeatType::Portal);
            let pb = self.at(b, FeatType::Portal);
            if let (Some(pa), Some(pb)) = (pa, pb) {
                if pa != pb {
                    self.send(pa, b);
                    self.send(pb, a);
                    self.features[pa].two_way = true;
                    self.features[pb].two_way = true;
                }
            }
            let sa = self.at(a, FeatType::Swappad);
            let sb = self.at(b, FeatType::Swappad);
            if let (Some(sa), Some(sb)) = (sa, sb) {
                if sa != sb {
                    self.features[sa].pair = Some(sb);
                    self.features[sb].pair = Some(sa);
                }
            }
        }
        // (one-way trips grouped by portal, in the order each portal first appears: a JavaScript Map)
        let mut trips: Vec<(usize, Vec<((i32, i32, i32), f64)>)> = vec![];
        for p in def["oneWay"].as_array().into_iter().flatten() {
            let (Some(a), Some(b)) = (cell_of(&p[0]), cell_of(&p[1])) else { continue };
            let pa = self.at(a, FeatType::Portal);
            let inside = b.0 >= 0 && b.1 >= 0 && b.0 < self.w && b.1 < self.h;
            let Some(pa) = pa else { continue };
            if !inside || (a.0 == b.0 && a.1 == b.1 && a.2 == b.2) {
                continue;
            }
            let pos = match trips.iter().position(|t| t.0 == pa) {
                Some(i) => i,
                None => {
                    trips.push((pa, vec![]));
                    trips.len() - 1
                }
            };
            if trips[pos].1.iter().any(|t| t.0 == b) {
                continue;
            }
            let ck = |c: (i32, i32, i32)| if c.2 != 0 { format!("{},{}:{}", c.0, c.1, c.2) } else { format!("{},{}", c.0, c.1) };
            let key = format!("{}>{}", ck(a), ck(b));
            let wt = def["oneWayWeight"].get(&key).and_then(|v| v.as_f64()).filter(|v| *v > 0.0 && v.is_finite()).unwrap_or(1.0);
            trips[pos].1.push((b, wt));
        }
        for (pa, list) in trips {
            if list.len() == 1 {
                self.send(pa, list[0].0);
                continue;
            }
            let mut exits = vec![];
            for t in &list {
                let dest = self.at(t.0, FeatType::Portal);
                if let Some(d) = dest {
                    self.features[d].exit = true;
                }
                exits.push(Exit { to: (t.0 .0, t.0 .1), w: t.1, pair: dest, to_layer: if t.0 .2 != 0 { Some(t.0 .2 as u8) } else { None } });
            }
            self.features[pa].exits = exits;
            let best = list.iter().fold(list[0], |b, t| if t.1 > b.1 { *t } else { b });
            self.send(pa, best.0);
        }
        for i in 0..self.features.len() {
            if self.features[i].two_way {
                let ok = matches!(self.features[i].pair, Some(p) if self.features[p].pair == Some(i));
                if !ok {
                    self.features[i].two_way = false;
                }
            }
        }
    }
}
