//! The shared helpers W3's leaves call (shared/map.ts, physics.ts, water.ts, sand.ts, pieces.ts), on a one-floor
//! top-down map without objects (world.rs plays() refuses the rest): layerView(map, 0) is the map itself, and a pool
//! object is never there. (If W1's view grows the same helpers, these go.)
use super::consts::{Phys, PHYS};
use super::jsnum::{hypot, max, min};
use super::view::{FeatType, ParsedMap};
use super::world::Room;
use serde_json::Value;

pub const LOW_WALL: char = '_';
pub const WATER_TILE: char = '?';
pub const SAND_TILE: char = '\u{a7}';

/// m.grid[y]?.[x]: None off the grid (TS undefined)
pub fn tile(m: &ParsedMap, x: i64, y: i64) -> Option<char> {
    if x < 0 || y < 0 {
        return None;
    }
    m.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied()
}
/// map.ts isSolidChar of grid[y]?.[x] (None, TS undefined: solid)
pub fn is_solid_char(c: Option<char>) -> bool {
    c.map_or(true, super::view::is_solid_char)
}
/// map.ts isDiagChar
pub fn is_diag_char(c: Option<char>) -> bool {
    c.is_some_and(super::view::is_diag_char)
}
/// JavaScript truthiness of a JSON value
pub fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|x| x != 0.0 && !x.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
/// rules.ts ruleValue(rules, k) for the copy (a private room: the host's rules), `def` its default
pub fn rule(room: &Room, k: &str, def: f64) -> f64 {
    room.rules.get(k).and_then(|v| v.as_f64()).unwrap_or(def)
}
/// room.ts puRollIn (shared/puEnterLive.ts: PU_ENTER on; Powerup pickup "Over it" turns it off)
pub fn pu_roll_in(room: &Room) -> bool {
    !room.rules.get("puPickup").is_some_and(truthy)
}
/// room.ts hopOn (shared/air.ts hopOn: the Jump rule, else the map's; never on gravity maps)
pub fn hop_on(room: &Room) -> bool {
    if room.map.gravity != 0.0 {
        return false;
    }
    let v = rule(room, "jump", 0.0);
    if v == 1.0 {
        true
    } else if v == 2.0 {
        false
    } else {
        truthy(&room.map.def["jump"])
    }
}
/// room.boostKeep.on (shared/boost.ts boostOn: BOOST_RUN on; the Boost rule, else the map's; never on gravity maps)
pub fn boost_on(room: &Room) -> bool {
    if room.map.gravity != 0.0 {
        return false;
    }
    let v = rule(room, "boost", 0.0);
    if v == 1.0 {
        true
    } else if v == 2.0 {
        false
    } else {
        truthy(&room.map.def["boost"])
    }
}
/// m.byCell[k] for any k (TS: undefined off the array; a cell index past a row's end reads the next row's, as there)
pub fn by_cell_at(m: &ParsedMap, k: i64) -> &[usize] {
    if k < 0 || k as usize >= m.by_cell.len() {
        return &[];
    }
    &m.by_cell[k as usize]
}

/// physics.ts onTeamTile (floor 0)
pub fn on_team_tile(m: &ParsedMap, x: f64, y: f64, team: u8) -> bool {
    let r = PHYS.ball_radius;
    let mut cy = (y - r).floor();
    while cy <= (y + r).floor() {
        let mut cx = (x - r).floor();
        while cx <= (x + r).floor() {
            let cell = by_cell_at(m, (cy as i64) * m.w as i64 + cx as i64);
            let hit = cell.iter().any(|&i| {
                let f = &m.features[i];
                f.kind == FeatType::Speed && (f.team == team || f.team == 0)
            });
            if hit {
                let (nx, ny) = (max(cx, min(x, cx + 1.0)), max(cy, min(y, cy + 1.0)));
                if (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r {
                    return true;
                }
            }
            cx += 1.0;
        }
        cy += 1.0;
    }
    false
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Floor {
    None,
    Ice,
    Mud,
    Water,
}
/// physics.ts floorAt (floor 0; water tiles only: no pool objects here)
pub fn floor_at(m: &ParsedMap, x: f64, y: f64) -> Floor {
    match tile(m, x.floor() as i64, y.floor() as i64) {
        Some('i') => Floor::Ice,
        Some('u') => Floor::Mud,
        Some(WATER_TILE) => Floor::Water,
        // (a water pool object over it: wetTop, B1b)
        _ if pool_k(m, x, y) != 0.0 => Floor::Water,
        _ => Floor::None,
    }
}
/// objects.ts objWaterAt on the map's pools (on the view's own layer), 0 without any
fn pool_k(m: &ParsedMap, x: f64, y: f64) -> f64 {
    m.objs.as_deref().map_or(0.0, |ix| super::map::obj_water_at(ix, x, y, m.lnum))
}
/// a piece's k (pieces.ts pieceK / sand.ts sandDepthAt): MapDef.pieceOpts["x,y"].k snapped to `list`, 1 when unset
fn piece_k(m: &ParsedMap, x: i64, y: i64, list: &[f64]) -> f64 {
    let k = &m.def["pieceOpts"][format!("{x},{y}")]["k"];
    match k.as_f64() {
        Some(v) if v.is_finite() => list.iter().fold(list[0], |b, &x| if (x - v).abs() < (b - v).abs() { x } else { b }),
        _ => 1.0,
    }
}
/// water.ts wetTop's k (the water's depth; 1 dry)
pub fn wet_k(m: &ParsedMap, x: f64, y: f64) -> f64 {
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    if tile(m, cx, cy) == Some(WATER_TILE) {
        piece_k(m, cx, cy, &[0.6, 1.0, 1.5])
    } else {
        match pool_k(m, x, y) {
            k if k != 0.0 => k,
            _ => 1.0,
        }
    }
}
/// sand.ts hasSand
pub fn has_sand(m: &ParsedMap) -> bool {
    m.grid.iter().any(|r| r.contains(&SAND_TILE))
}
/// sand.ts sandTop: (sunk, k)
pub fn sand_top(m: &ParsedMap, x: f64, y: f64) -> (f64, f64) {
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    if tile(m, cx, cy) == Some(SAND_TILE) {
        (1.0, piece_k(m, cx, cy, &[0.6, 1.0, 1.5]))
    } else {
        (0.0, 1.0)
    }
}

/// physics.ts boosted with teamTile false (the bots' look aheads): a boost along (ux, uy) (CLASSIC_TUNE on)
pub fn boosted(vx: f64, vy: f64, ux: f64, uy: f64, phys: &Phys) -> (f64, f64) {
    let truthy = |v: f64| v != 0.0 && !v.is_nan();
    if phys.boost_to > 0.0 {
        let m = hypot(ux, uy);
        if m < 1e-6 {
            return (vx, vy);
        }
        let mut to = phys.boost_to;
        if truthy(phys.super_boost) {
            let along = (vx * ux + vy * uy) / m;
            let extra = min(along, phys.speed_tile_max) - phys.max_speed;
            if extra > 0.5 && along <= phys.speed_tile_max + 0.5 {
                to += extra;
            }
        }
        to *= m / max(ux.abs(), uy.abs());
        return ((ux / m) * to, (uy / m) * to);
    }
    let along = vx * ux + vy * uy;
    let tile_top = if truthy(phys.super_boost) { phys.speed_tile_max } else { phys.max_speed };
    let carried = if along > tile_top + 0.5 { phys.max_speed } else { max(phys.max_speed, min(along, tile_top + 0.5)) };
    let cap = max(0.0, carried) + phys.boost_impulse;
    let add = max(0.0, min(phys.boost_impulse, cap - along));
    (vx + ux * add, vy + uy * add)
}
