//! Mars balls (shared/constants.ts MARS_ID0, shared/marsBall.ts, room.ts loadMap and resetMars): a rally ball tile on
//! a map that isn't rally's is a heavy ball anyone can push (physics.ts createPuck), up to MARS_MAX a map in map order,
//! in snapshots after the players as MARS_ID0 + its index, back on its start spot when a game starts.
//! Where one starts (marsSpot, with lockhart-pockets' rule): on its own tile, unless walls are closer to the tile's
//! middle than its radius less SETTLE; then the nearest spot clear of walls (corner pieces as their triangles, empty
//! space as wall), in 1/16 tile steps out to 3 tiles, among the cells reachable from its tile without crossing a wall,
//! and among spots within NEAR of that one the nearest that covers no piece; nothing fits: the tile's middle.
use std::sync::OnceLock;

/// constants.ts MARS_ID0 and MARS_MAX
pub const MARS_ID0: u8 = 252;
pub const MARS_MAX: usize = 4;

/// a mars ball: its body and where it starts
#[derive(Clone, Debug)]
pub struct Mars {
    pub h: i32,
    pub x: f64,
    pub y: f64,
    /// its mass (the facade's getMass: planck's Circle.computeMass, in doubles): a Ground Pound's shove, gravity.rs
    pub mass: f64,
}

/// the map as marsSpot reads it: the tiles and the spawn areas' tiles
pub struct Grid<'a> {
    pub grid: &'a [Vec<char>],
    pub w: i32,
    pub h: i32,
    pub zones: Vec<(f64, f64)>,
}

/// room.ts loadMap's mars balls on a multi-layer map (layers.rs; Room::build has the same loop for a map with one):
/// each rally ball tile on the ground's grid in map order, up to MARS_MAX, on a map that isn't rally's, a puck
/// (physics.ts createPuck: the facade's calls) at its start spot
pub fn create_all(w: i32, map: &serde_json::Value, grid: &[Vec<char>], ph: &serde_json::Value, shapes: &mut Vec<serde_json::Value>) -> Vec<Mars> {
    let mut mars = vec![];
    if map["mode"].as_str() == Some("rally") {
        return mars;
    }
    let num = |k: &str| ph[k].as_f64().unwrap_or(0.0);
    let zones: Vec<(f64, f64)> = map["spawnZones"].as_array().map_or(vec![], |a| a.iter().map(|z| (z["x"].as_f64().unwrap_or(f64::NAN), z["y"].as_f64().unwrap_or(f64::NAN))).collect());
    let g = Grid { grid, w: grid[0].len() as i32, h: grid.len() as i32, zones };
    let (r, density, fr, rest) = (num("puckRadius"), num("puckDensity"), num("puckFriction"), num("puckRestitution"));
    let (d, ad) = (num("puckDamping"), num("angularDamping"));
    for (ty, row) in grid.iter().enumerate() {
        for (tx, &c) in row.iter().enumerate() {
            if c != 'Q' || mars.len() >= MARS_MAX {
                continue;
            }
            let (x, y) = mars_spot(&g, tx as i32, ty as i32, r);
            let mass = density * std::f64::consts::PI * r * r;
            let inertia = mass * (0.5 * r * r + 0.0);
            let (h, sh) = unsafe {
                let h = crate::tb2::tb_body_create(w, 2, x as f32, y as f32, 0.0, d as f32, ad as f32, 1.0, 0);
                crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
                crate::tb2::tb_def(density as f32, fr as f32, rest as f32, 8, 65535, 0, 18);
                let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
                crate::tb2::tb_shape_set_fast(sh, 1);
                crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
                (h, sh)
            };
            shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "puck", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
            mars.push(Mars { h, x, y, mass });
        }
    }
    mars
}

impl Grid<'_> {
    /// map.ts charAt: off the map is wall
    fn at(&self, x: i32, y: i32) -> char {
        if x < 0 || y < 0 || x >= self.w || y >= self.h {
            return '#';
        }
        self.grid[y as usize].get(x as usize).copied().unwrap_or('#')
    }
}

fn is_diag(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
/// the solid triangle of each corner piece: 7 top-left, 9 top-right, 1 bottom-left, 3 bottom-right
fn tri(c: char) -> [(f64, f64); 3] {
    match c {
        '7' => [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)],
        '9' => [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0)],
        '1' => [(0.0, 0.0), (0.0, 1.0), (1.0, 1.0)],
        _ => [(1.0, 0.0), (1.0, 1.0), (0.0, 1.0)],
    }
}

fn seg_dist2(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let t = (((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)).min(1.0).max(0.0);
    let (u, v) = (px - ax - t * dx, py - ay - t * dy);
    u * u + v * v
}

/// marsBall.ts circleHitsWall: does a circle of radius r at (x, y) touch a wall?
pub fn circle_hits_wall(m: &Grid, x: f64, y: f64, r: f64) -> bool {
    for cy in (y - r).floor() as i32..=(y + r).floor() as i32 {
        for cx in (x - r).floor() as i32..=(x + r).floor() as i32 {
            let c = m.at(cx, cy);
            if is_diag(c) {
                let t = tri(c);
                let (a, b, d) = ((cx as f64 + t[0].0, cy as f64 + t[0].1), (cx as f64 + t[1].0, cy as f64 + t[1].1), (cx as f64 + t[2].0, cy as f64 + t[2].1));
                let s = |p: (f64, f64), q: (f64, f64)| (q.0 - p.0) * (y - p.1) - (q.1 - p.1) * (x - p.0);
                let (s1, s2, s3) = (s(a, b), s(b, d), s(d, a));
                if (s1 >= 0.0 && s2 >= 0.0 && s3 >= 0.0) || (s1 <= 0.0 && s2 <= 0.0 && s3 <= 0.0) {
                    return true;
                }
                if seg_dist2(x, y, a.0, a.1, b.0, b.1).min(seg_dist2(x, y, b.0, b.1, d.0, d.1)).min(seg_dist2(x, y, d.0, d.1, a.0, a.1)) < r * r {
                    return true;
                }
                continue;
            }
            if !crate::mapgrid::is_solid(c) && c != ' ' {
                continue;
            }
            let (nx, ny) = ((cx as f64).max(x.min(cx as f64 + 1.0)), (cy as f64).max(y.min(cy as f64 + 1.0)));
            if (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r {
                return true;
            }
        }
    }
    false
}

/// pieces a mars ball would rather not start on
const PIECES: [char; 12] = ['o', 'm', 'n', 'p', 'r', 'b', 'R', 'B', 'Y', '@', '%', 'x'];

/// marsBall.ts circleCoversPiece: does a circle of radius r at (x, y) cover a piece (a tile, or a spawn area's tile)?
pub fn circle_covers_piece(m: &Grid, x: f64, y: f64, r: f64) -> bool {
    let touches = |cx: f64, cy: f64| {
        let (nx, ny) = (cx.max(x.min(cx + 1.0)), cy.max(y.min(cy + 1.0)));
        (x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r
    };
    for cy in (y - r).floor() as i32..=(y + r).floor() as i32 {
        for cx in (x - r).floor() as i32..=(x + r).floor() as i32 {
            if PIECES.contains(&m.at(cx, cy)) && touches(cx as f64, cy as f64) {
                return true;
            }
        }
    }
    m.zones.iter().any(|&(zx, zy)| touches(zx.floor(), zy.floor()))
}

/// marsBall.ts NEAR, STEP, REACH, SETTLE
const NEAR: f64 = 0.25;
const STEP: f64 = 1.0 / 16.0;
const REACH: f64 = 3.0;
const SETTLE: f64 = 0.5;

/// the offsets searched, nearest first (ties by row, then column)
fn offsets() -> &'static [(f64, f64)] {
    static OFFS: OnceLock<Vec<(f64, f64)>> = OnceLock::new();
    OFFS.get_or_init(|| {
        let n = crate::room::js_round(REACH / STEP) as i64;
        let mut out: Vec<(i64, i64, i64)> = vec![];
        for j in -n..=n {
            for i in -n..=n {
                if i * i + j * j <= n * n {
                    out.push((i, j, i * i + j * j));
                }
            }
        }
        out.sort_by(|a, b| a.2.cmp(&b.2).then(a.1.cmp(&b.1)).then(a.0.cmp(&b.0)));
        out.into_iter().map(|(i, j, _)| (i as f64 * STEP, j as f64 * STEP)).collect()
    })
}

/// marsBall.ts regionOf: the cells reachable from (tx, ty) without crossing a wall (corner pieces open), out to
/// REACH tiles each way (a cell's key: y * w + x)
fn region_of(m: &Grid, tx: i32, ty: i32) -> std::collections::HashSet<i64> {
    let key = |x: i32, y: i32| y as i64 * m.w as i64 + x as i64;
    let mut out = std::collections::HashSet::from([key(tx, ty)]);
    let mut q = vec![(tx, ty)];
    let span = REACH.ceil() as i32 + 1;
    while let Some((x, y)) = q.pop() {
        for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
            let (nx, ny) = (x + dx, y + dy);
            let k = key(nx, ny);
            if (nx - tx).abs() > span || (ny - ty).abs() > span || out.contains(&k) {
                continue;
            }
            let c = m.at(nx, ny);
            if c == ' ' || (crate::mapgrid::is_solid(c) && !is_diag(c)) {
                continue;
            }
            out.insert(k);
            q.push((nx, ny));
        }
    }
    out
}

/// marsBall.ts marsSpot: where a mars ball of radius r on the tile (tx, ty) starts
pub fn mars_spot(m: &Grid, tx: i32, ty: i32, r: f64) -> (f64, f64) {
    let (x0, y0) = (tx as f64 + 0.5, ty as f64 + 0.5);
    if !circle_hits_wall(m, x0, y0, (r - SETTLE).max(0.0)) {
        return (x0, y0);
    }
    let region = region_of(m, tx, ty);
    // (a hair of room, so it starts clear of the wall's skin)
    let rr = r + 0.01;
    let mut first: Option<(f64, f64)> = None;
    let mut d0 = 0.0;
    for &(dx, dy) in offsets() {
        let d = crate::room::js_hypot(dx, dy);
        if first.is_some() && d > d0 + NEAR {
            break;
        }
        let (x, y) = (x0 + dx, y0 + dy);
        if !region.contains(&((y.floor() as i64) * m.w as i64 + x.floor() as i64)) || circle_hits_wall(m, x, y, rr) {
            continue;
        }
        if !circle_covers_piece(m, x, y, r) {
            return (x, y);
        }
        if first.is_none() {
            first = Some((x, y));
            d0 = d;
        }
    }
    first.unwrap_or((x0, y0))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn grid(rows: &[&str]) -> Vec<Vec<char>> {
        rows.iter().map(|r| r.chars().collect()).collect()
    }
    #[test]
    fn open_tile_stays() {
        let g = grid(&["#######", "#.....#", "#.....#", "#..Q..#", "#.....#", "#.....#", "#######"]);
        let m = Grid { grid: &g, w: 7, h: 7, zones: vec![] };
        assert_eq!(mars_spot(&m, 3, 3, 0.975), (3.5, 3.5));
    }
    #[test]
    fn a_tile_too_tight_moves_within_its_room() {
        // (a ball of 2.2 on a tile 1.5 from a wall: deeper than SETTLE, so it moves to the nearest spot clear of the
        // walls in its own room (x 1 to 7), never through the wall into the other one)
        let mut rows = vec!["##############".to_string()];
        for _ in 0..7 {
            rows.push("#......#.....#".to_string());
        }
        rows.push("##############".to_string());
        let g = grid(&rows.iter().map(|s| s.as_str()).collect::<Vec<_>>());
        let m = Grid { grid: &g, w: 14, h: 9, zones: vec![] };
        // (the TypeScript's answers, marsBall.ts with lockhart-pockets' rule, for these two)
        assert_eq!(mars_spot(&m, 5, 4, 2.2), (4.75, 4.5));
        // (a piece under every spot within NEAR of the nearest: the nearest, piece and all)
        let mut g2 = g.clone();
        g2[4][3] = 'o';
        let m2 = Grid { grid: &g2, w: 14, h: 9, zones: vec![] };
        assert_eq!(mars_spot(&m2, 5, 4, 2.2), (4.75, 4.5));
        assert!(circle_covers_piece(&m2, 4.75, 4.5, 2.2));
        // (the offsets: nearest first, 7,213 of them within 3 tiles)
        assert_eq!(offsets().len(), 7213);
        assert_eq!(offsets()[0], (0.0, 0.0));
        assert_eq!(offsets()[1], (0.0, -0.0625));
    }
}

/// `tb-rooms marsspot <file>` (tools/mars-dump.ts): every start spot the TypeScript worked out, worked out here too
pub fn check(path: &str) {
    let js: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).expect("file")).expect("json");
    let (mut n, mut same) = (0, 0);
    for m in js["maps"].as_array().unwrap() {
        let grid: Vec<Vec<char>> = m["grid"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        let zones = m["zones"].as_array().unwrap().iter().map(|z| (z["x"].as_f64().unwrap_or(f64::NAN), z["y"].as_f64().unwrap_or(f64::NAN))).collect();
        let g = Grid { grid: &grid, w: m["w"].as_i64().unwrap() as i32, h: m["h"].as_i64().unwrap() as i32, zones };
        for c in m["cases"].as_array().unwrap() {
            let v: Vec<f64> = c.as_array().unwrap().iter().map(|x| x.as_f64().unwrap()).collect();
            let got = mars_spot(&g, v[0] as i32, v[1] as i32, v[2]);
            n += 1;
            if got == (v[3], v[4]) {
                same += 1;
            } else if n - same <= 5 {
                say!("{} ({}, {}) r {}: rs {:?} ts ({}, {})", m["id"], v[0], v[1], v[2], got, v[3], v[4]);
            }
        }
    }
    say!("mars start spots: {same} of {n} identical");
}
