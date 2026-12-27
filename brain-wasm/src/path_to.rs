use crate::brain_rs::map::{cell_layer, cell_x, cell_y, dijkstra, map_ok, stack_cell, BotData, Grid};
use crate::brain_rs::view::ParsedMap;
use std::rc::Rc;

/// the biggest map tb.pathTo answers on (cells), as LeagueSide's
const MAX_CELLS: i64 = 60_000;
/// the maps whose grids are kept for new pathers (a League match's two sides share one)
const MAPS_KEPT: usize = 4;

struct MapGrid {
    text: Vec<u8>,
    map: ParsedMap,
    grid: Rc<Grid>,
}

struct Pather {
    kept: usize,
    per_think: u32,
    map: Option<Rc<MapGrid>>,
    /// the fields by target cell, least recently used first (a JavaScript Map's order: a hit moves to the end)
    fields: Vec<(i64, Vec<f32>)>,
    new_fields: u32,
}

static mut PATHERS: Vec<Option<Pather>> = Vec::new();
static mut MAPS: Vec<Rc<MapGrid>> = Vec::new();
static mut BUF: Vec<u8> = Vec::new();
static mut OUT: [f64; 4] = [0.0; 4];

fn pather(h: u32) -> Option<&'static mut Pather> {
    unsafe { PATHERS.get_mut((h as usize).wrapping_sub(1)).and_then(|p| p.as_mut()) }
}

#[no_mangle]
pub extern "C" fn path_new(kept: u32, per_think: u32) -> u32 {
    crate::hook();
    let p = Pather { kept: kept as usize, per_think, map: None, fields: vec![], new_fields: 0 };
    unsafe {
        if let Some(i) = PATHERS.iter().position(|p| p.is_none()) {
            PATHERS[i] = Some(p);
            return i as u32 + 1;
        }
        PATHERS.push(Some(p));
        PATHERS.len() as u32
    }
}

#[no_mangle]
pub extern "C" fn path_free(h: u32) {
    unsafe {
        if let Some(p) = PATHERS.get_mut((h as usize).wrapping_sub(1)) {
            *p = None;
        }
    }
}

#[no_mangle]
pub extern "C" fn path_buf(n: usize) -> *mut u8 {
    unsafe {
        BUF.clear();
        BUF.resize(n, 0);
        BUF.as_mut_ptr()
    }
}

#[no_mangle]
pub extern "C" fn path_out() -> *const f64 {
    unsafe { OUT.as_ptr() }
}

/// whether Rust makes this map's grid as botMap.ts does: brain_rs map_ok, and no props or contraptions at all (the
/// brain reads a props map's grid by its own rules)
fn takes(m: &ParsedMap) -> bool {
    let some = |k: &str| match &m.def[k] {
        serde_json::Value::Null => false,
        serde_json::Value::Array(a) => !a.is_empty(),
        serde_json::Value::Object(o) => !o.is_empty(),
        serde_json::Value::Bool(b) => *b,
        _ => true,
    };
    !some("props") && !some("contraptions") && map_ok(m)
}

#[no_mangle]
pub extern "C" fn path_map(h: u32, n: usize) -> i32 {
    let Some(p) = pather(h) else { return 0 };
    let text = unsafe { &BUF[..n.min(BUF.len())] };
    if p.map.as_ref().is_some_and(|m| m.text == text) {
        return 1;
    }
    p.fields.clear();
    p.map = None;
    let shared = unsafe { MAPS.iter().find(|m| m.text == text).cloned() };
    let mg = match shared {
        Some(mg) => mg,
        None => {
            let Ok(def) = serde_json::from_slice::<serde_json::Value>(text) else { return 0 };
            if !def.is_object() {
                return 0;
            }
            let map = ParsedMap::parse(&def);
            if !takes(&map) {
                return 0;
            }
            let grid = BotData::new(&map).grid(&map);
            let mg = Rc::new(MapGrid { text: text.to_vec(), map, grid });
            unsafe {
                if MAPS.len() >= MAPS_KEPT {
                    MAPS.remove(0);
                }
                MAPS.push(mg.clone());
            }
            mg
        }
    };
    p.map = Some(mg);
    1
}

#[no_mangle]
pub extern "C" fn path_think(h: u32) {
    if let Some(p) = pather(h) {
        p.new_fields = 0;
    }
}

#[no_mangle]
pub extern "C" fn path_to(h: u32, x: f64, y: f64, ax: f64, ay: f64, al: f64) -> i32 {
    let Some(p) = pather(h) else { return 0 };
    match to(p, x, y, ax, ay, al as i64) {
        Some(r) => {
            unsafe { OUT = r };
            1
        }
        None => 0,
    }
}

/// LeagueSide.pathTo (leagueBot.ts), its steps in its order. x, y finite (the sandbox's glue refuses others); al a
/// layer the map has (pathTo.ts makes it so)
fn to(p: &mut Pather, x: f64, y: f64, ax: f64, ay: f64, al: i64) -> Option<[f64; 4]> {
    let mg = p.map.clone()?;
    let (m, g) = (&mg.map, &*mg.grid);
    let (w, h) = (m.w as i64, m.h as i64);
    if w * h > MAX_CELLS {
        return None;
    }
    let (tx, ty) = (x.floor(), y.floor());
    if !(tx >= 0.0 && ty >= 0.0 && tx < w as f64 && ty < h as f64) {
        return None;
    }
    let (tx, ty) = (tx as i64, ty as i64);
    let tl = if g.s != 0 { m.features.iter().find(|f| f.cx.floor() == tx as f64 && f.cy.floor() == ty as f64).and_then(|f| f.layer).map_or(al, |l| l as i64) } else { 0 };
    let k = stack_cell(g, tl, tx, ty);
    if k < 0 || k as usize >= g.cost.len() || g.cost[k as usize] == f32::INFINITY {
        return None;
    }
    let at = match p.fields.iter().position(|e| e.0 == k) {
        Some(i) => {
            let e = p.fields.remove(i);
            p.fields.push(e);
            p.fields.len() - 1
        }
        None => {
            if p.new_fields >= p.per_think {
                return None;
            }
            p.new_fields += 1;
            p.fields.push((k, dijkstra(g, &[k as f64], None)));
            if p.fields.len() > p.kept {
                p.fields.remove(0);
            }
            p.fields.len() - 1
        }
    };
    let f = &p.fields[at].1;
    // (Math.floor then clamped: an infinite place clamps to the edge, as Math.min/max do)
    let cx = (ax.floor()).min(w as f64 - 1.0).max(0.0) as i64;
    let cy = (ay.floor()).min(h as f64 - 1.0).max(0.0) as i64;
    let here = stack_cell(g, al, cx, cy);
    let d = f[here as usize];
    if d == f32::INFINITY {
        return None;
    }
    let steps = downhill(g, f, here, 3);
    let wk = steps.last().copied().unwrap_or(k);
    Some([cell_x(g, wk) as f64 + 0.5, cell_y(g, wk) as f64 + 0.5, d as f64, cell_layer(g, wk) as f64])
}

/// leagueBot.ts downhill: from cell k down the field up to n cells, its eight neighbours on the stacked rows then the
/// stairs' links, the first strictly lower in that order winning
fn downhill(g: &Grid, f: &[f32], mut k: i64, n: usize) -> Vec<i64> {
    let mut out = vec![];
    let gw = g.w as i64;
    let hh = g.cost.len() as i64 / gw;
    for _ in 0..n {
        let (cx, cy) = (k % gw, k / gw);
        let (mut best, mut bv) = (k, f[k as usize]);
        for dy in -1i64..=1 {
            for dx in -1i64..=1 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let (nx, ny) = (cx + dx, cy + dy);
                if nx < 0 || ny < 0 || nx >= gw || ny >= hh {
                    continue;
                }
                let nk = ny * gw + nx;
                if f[nk as usize] < bv {
                    bv = f[nk as usize];
                    best = nk;
                }
            }
        }
        if let Some(ls) = g.links.as_ref().and_then(|l| l.get(&k)) {
            for &nk in ls {
                if f[nk as usize] < bv {
                    bv = f[nk as usize];
                    best = nk;
                }
            }
        }
        if best == k {
            break;
        }
        out.push(best);
        k = best;
    }
    out
}
