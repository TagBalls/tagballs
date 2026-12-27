//! Springs ('5') and fans ('0'), on any map (shared/pieces.ts piecesOfLayer and piecesBefore): before the step, each
//! player's ball on the ground in a spring's or a fan's reach. A spring on a gravity map launches straight up at
//! PIECE.springSpeed times its strength (pieceOpts k: SPRING_KICKS) when the ball is in its tile and not already rising
//! at half that; turned (pieceOpts dir) or on a top-down map it sets the speed along its way (springAlong, springTop on a
//! top-down map). A fan on a gravity map lifts the column above it up to its reach or the first wall (fanAccel, weaker
//! higher up, with drag, while rising slower than fanMaxRise); turned or top-down its tiles along its way to its reach or
//! a wall (windAlong: the lift turned that way on a gravity map, wind top-down). Springs then fans, each in the map's
//! order.
use super::*;

/// pieces.ts PIECE
const SPRING_SPEED: f64 = 20.0;
const SPRING_TOP: f64 = 16.0;
const FAN_REACH: i32 = 6;
const FAN_ACCEL: f64 = 26.0;
const FAN_TOP: f64 = 0.4;
const FAN_MAX_RISE: f64 = 7.0;
const FAN_DRAG: f64 = 2.5;
const WIND_ACCEL: f64 = 5.0;
const WIND_MAX: f64 = 9.0;
const SPRING_KICKS: [f64; 4] = [0.75, 1.0, 1.2, 1.4];
/// pieces.ts PIECE.lowG and LOWG_SHARES: a low-gravity zone's share of the map's gravity
const LOW_G: f64 = 0.35;
const LOWG_SHARES: [f64; 4] = [0.2, 0.35, 0.5, 0.7];
/// pieces.ts PIECE: a grind rail's drag (RAIL_DRAGS), the speed along it a ball just above it is pulled on at, how
/// near; its length's default and longest; RAIL_ON and RAIL_LEAVE: on it, and moving away from it fast enough to leave
const RAIL_DRAGS: [f64; 4] = [0.0, 0.04, 0.15, 0.4];
/// pieces.ts MAGNET_PULLS, PIECE.magnetReach and magnetG: a magnet wall's own pull, its reach, its share of gravity
const MAGNET_PULLS: [f64; 4] = [0.5, 1.0, 1.5, 2.0];
const MAGNET_REACH: f64 = 2.0;
const MAGNET_G: f64 = 1.6;
const MAGNET_TOP: f64 = 6.0;
const RAIL_DRAG: f64 = 0.04;
const RAIL_MIN: f64 = 3.0;
const RAIL_SNAP: f64 = 0.15;
const RAIL_LEN: i64 = 4;
const RAIL_LEN_MAX: i64 = 16;
const RAIL_ON: f64 = 0.04;
const RAIL_LEAVE: f64 = 1.5;
/// pieces.ts RAIL_DIRS, KICK_DIRS: a rail's ways (flat, down, up), a kicker's launch (eighths of a turn)
const RAIL_DIRS: [i64; 3] = [0, 1, 7];
const KICK_DIRS: [i64; 4] = [7, 5, 1, 3];
/// PIECE.kickR, kickLip (degrees); KICK_MIN: the speed into it that launches
const KICK_R: f64 = std::f64::consts::SQRT_2;
const KICK_LIP: f64 = 45.0;
const KICK_MIN: f64 = 2.0;
/// physics.ts CAT_WALL
const CAT_WALL: i32 = 1;
/// pieces.ts LOOP_SIZES (a loop's size in tiles: 7 unless set), PIECE.loopK and loopKickMin (a booster's push), and
/// layers.ts's tracks (a loop's crossing lanes) and ALL_TRACKS
const LOOP_SIZES: [f64; 2] = [7.0, 9.0];
const LOOP_K: f64 = 7.5;
const LOOP_KICK_MIN: f64 = 1.0;
const TRACK_A: u8 = 1;
const TRACK_B: u8 = 2;
const ALL_TRACKS: u8 = 0xf;
/// PHYS.ballRadius (a booster reads the constant)
const BALL_R: f64 = 0.475;
const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// pieces.ts EIGHTH and EIGHTH_STEP: eighths of a turn from right, clockwise
const EIGHTH: [(f64, f64); 8] = [(1.0, 0.0), (R2, R2), (0.0, 1.0), (-R2, R2), (-1.0, 0.0), (-R2, -R2), (0.0, -1.0), (R2, -R2)];
const EIGHTH_STEP: [(i32, i32); 8] = [(1, 0), (1, 1), (0, 1), (-1, 1), (-1, 0), (-1, -1), (0, -1), (1, -1)];

/// a spring: its tile, its strength, and its way when that isn't straight up on a gravity map
#[derive(Clone, Debug)]
pub struct Spring {
    x: f64,
    y: f64,
    k: f64,
    way: Option<(f64, f64)>,
    /// its layer (pieces.ts fl: a multi-layer map's, layers.rs; 0 the ground)
    fl: u8,
}
/// a fan: its tile, the top of its column (straight up on a gravity map), or its way and its zone's length
#[derive(Clone, Debug)]
pub struct Fan {
    x: f64,
    y: f64,
    top: f64,
    way: Option<(f64, f64, f64)>,
    /// its layer (pieces.ts fl)
    fl: u8,
}
/// a grind rail (pieces.ts RailPiece): from (ax, ay) along (ux, uy) for len, to (bx, by); (nx, ny) its riding side
#[derive(Clone, Debug)]
pub struct Rail {
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    ux: f64,
    uy: f64,
    nx: f64,
    ny: f64,
    len: f64,
    drag: f64,
}
/// a loop-de-loop (pieces.ts LoopPiece): its middle and radius, the floor it stands on, a booster at its foot
#[derive(Clone, Debug)]
pub struct Loop {
    cx: f64,
    cy: f64,
    r: f64,
    floor_y: f64,
    boost: bool,
    /// its layer (a multi-layer gravity map's, LoopPiece.fl; 0 the ground)
    fl: u8,
}
/// a kicker: its tile and its launch's way (KICK_DIRS)
#[derive(Clone, Debug)]
pub struct Kicker {
    x: f64,
    y: f64,
    dir: i64,
}
#[derive(Default)]
pub struct Pieces {
    pub rails: Vec<Rail>,
    pub kickers: Vec<Kicker>,
    pub loops: Vec<Loop>,
    /// magnet walls ('+'): each cell's own pull (0 none), and the map's solid cells for magnetNear's open-face test
    pub mag: Option<Vec<f32>>,
    solid: Vec<bool>,
    mh: usize,
    /// ticks a rail held a ball, kicks (compare's line)
    pub rail_counts: [u64; 2],
    /// ball-ticks on a loop's lane, booster pushes (compare's line)
    pub loop_counts: [u64; 2],
    pub springs: Vec<Spring>,
    pub fans: Vec<Fan>,
    /// the map's gravity (springs and fans act on it as up)
    g: f64,
    /// for compare's line: springs that launched, ticks a fan pushed, ticks a gravity zone pulled
    pub counts: [u64; 3],
    /// a gravity map's zones (':' low gravity, '|' flip): each cell's share of the map's gravity, as the TypeScript's
    /// Float32Array keeps it (1 none, -1 a flip); None with no zone; the map's width
    pub gz: Option<Vec<f32>>,
    pub w: usize,
    /// a gravity map's free springs, fans, kickers, zones and rails (objects.ts; pieces.ts piecesOf's `ob`), when it has
    /// any
    pub ob: Option<crate::objects::ObjIndex>,
}

/// pieces.ts snapTo: the nearest of the list (the first of equals)
fn snap_to(list: &[f64], v: f64) -> f64 {
    let mut b = list[0];
    for &x in list {
        if (x - v).abs() < (b - v).abs() {
            b = x;
        }
    }
    b
}
/// pieces.ts solidAt: a wall tile or a corner, or off the map
fn solid_at(grid: &[Vec<char>], x: i32, y: i32) -> bool {
    if x < 0 || y < 0 || y as usize >= grid.len() || x as usize >= grid[y as usize].len() {
        return true;
    }
    let c = grid[y as usize][x as usize];
    crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3')
}

/// a multi-layer map's pieces (pieces.ts piecesBase): every layer's springs and fans, each from its own tiles and
/// pieceOpts (layers.rs layer_def) and tagged with its layer, the ground's first; the gravity pieces and magnet walls the
/// ground's only (a magnet tile upstairs is a plain wall); None when there are none
pub fn create_layers(map: &Value, defs: &[Value], grids: &[Vec<Vec<char>>]) -> Option<Pieces> {
    let mut all = create(&defs[0], &grids[0]).unwrap_or_default();
    // (the free springs, fans, kickers, zones and rails of every layer, each tagged with its own: piecesOf's `ob` is the
    // whole map's, objIndexOf; layer_def leaves the objects out of each view, custom-layer-pieces)
    let g = crate::room::gravity::map_gravity(map);
    // (the map's gravity, pieces.ts PieceWorld.g, also when the ground has no piece tiles of its own: the free zones,
    // springs, fans, kickers and rails pull and push by it; a ground of none left it 0, custom-layer-grav-objects)
    all.g = g;
    all.ob = crate::objects::build_obj_index(map).ok().flatten().filter(|ix| !ix.spring.is_empty() || !ix.wind.is_empty() || !ix.zone.is_empty() || !ix.kick.is_empty() || (!ix.rail.is_empty() && g > 0.0));
    if all.ob.is_some() && all.w == 0 {
        all.w = grids[0][0].len();
    }
    for l in 1..defs.len() {
        let Some(p) = create(&defs[l], &grids[l]) else { continue };
        // (a gravity map's loops, each on its layer, after the ground's: custom-layer-gravity)
        all.loops.extend(p.loops.into_iter().map(|lp| Loop { fl: l as u8, ..lp }));
        all.springs.extend(p.springs.into_iter().map(|s| Spring { fl: l as u8, ..s }));
        all.fans.extend(p.fans.into_iter().map(|f| Fan { fl: l as u8, ..f }));
    }
    (!all.springs.is_empty() || !all.fans.is_empty() || all.gz.is_some() || !all.rails.is_empty() || !all.kickers.is_empty() || all.mag.is_some() || !all.loops.is_empty() || all.ob.is_some()).then_some(all)
}

/// the map's springs and fans (piecesOfLayer), None when it has neither
pub fn create(map: &Value, grid: &[Vec<char>]) -> Option<Pieces> {
    let g = super::gravity::map_gravity(map);
    let mut out = Pieces { g, ..Default::default() };
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c != '5' && c != '0' && c != ':' && c != '|' && c != '/' && c != ',' && c != '+' && c != 'q' && c != 's' {
                continue;
            }
            // (a loop-de-loop, gravity maps only: the tile is its bottom middle; q with a booster, s plain)
            if c == 'q' || c == 's' {
                if g > 0.0 {
                    let o = &map["pieceOpts"][format!("{x},{y}")];
                    let size = o["size"].as_f64().filter(|s| LOOP_SIZES.contains(s)).unwrap_or(LOOP_SIZES[0]);
                    let (r, floor_y) = (size / 2.0, y as f64 + 1.0);
                    out.loops.push(Loop { cx: x as f64 + 0.5, cy: floor_y - r, r, floor_y, boost: c == 'q', fl: 0 });
                }
                continue;
            }
            let o = &map["pieceOpts"][format!("{x},{y}")];
            // (a magnet wall, any map: its pull, pieces.ts pieceK)
            if c == '+' {
                let (w, h) = (grid[0].len(), grid.len());
                out.w = w;
                out.mh = h;
                let k = o["k"].as_f64().filter(|k| k.is_finite()).map_or(1.0, |k| snap_to(&MAGNET_PULLS, k));
                out.mag.get_or_insert_with(|| vec![0.0; w * h])[y * w + x] = k as f32;
                continue;
            }
            // (a grind rail and a kicker: gravity maps only, in the scan's order: pieces.ts gravityPiece)
            if c == '/' || c == ',' {
                if g <= 0.0 {
                    continue;
                }
                let int = |v: &Value| v.as_f64().filter(|d| d.fract() == 0.0).map(|d| d as i64);
                if c == ',' {
                    let dir = int(&o["dir"]).filter(|d| KICK_DIRS.contains(d)).unwrap_or(KICK_DIRS[0]);
                    out.kickers.push(Kicker { x: x as f64, y: y as f64, dir });
                    continue;
                }
                let (w, h) = (grid[0].len() as i64, grid.len() as i64);
                let (xi, yi) = (x as i64, y as i64);
                let dir = int(&o["dir"]).filter(|d| RAIL_DIRS.contains(d)).unwrap_or(RAIL_DIRS[0]);
                let want = int(&o["len"]).filter(|l| *l >= 1).map_or(RAIL_LEN, |l| l.min(RAIL_LEN_MAX));
                let dy = if dir == 1 { 1 } else if dir == 7 { -1 } else { 0 };
                let len = 1.max(want.min(w - xi).min(if dy > 0 { h - yi } else if dy < 0 { yi + 1 } else { want }));
                let ax = x as f64;
                let ay = if dy > 0 { y as f64 } else if dy < 0 { y as f64 + 1.0 } else { y as f64 + 0.5 };
                let (bx, by) = (ax + len as f64, ay + (dy * len) as f64);
                let l = js_hypot(bx - ax, by - ay);
                let (ux, uy) = ((bx - ax) / l, (by - ay) / l);
                let drag = o["k"].as_f64().filter(|k| k.is_finite()).map_or(RAIL_DRAG, |k| snap_to(&RAIL_DRAGS, k));
                out.rails.push(Rail { ax, ay, bx, by, ux, uy, nx: uy, ny: -ux, len: l, drag });
                continue;
            }
            if c == ':' || c == '|' {
                // (gravity maps only: elsewhere plain floor)
                if g > 0.0 {
                    let (w, h) = (grid[0].len(), grid.len());
                    out.w = w;
                    let k = if c == '|' { -1.0 } else { o["k"].as_f64().filter(|k| k.is_finite()).map_or(LOW_G, |k| snap_to(&LOWG_SHARES, k)) };
                    out.gz.get_or_insert_with(|| vec![1.0; w * h])[y * w + x] = k as f32;
                }
                continue;
            }
            let dir = o["dir"].as_f64().filter(|d| d.fract() == 0.0 && (0.0..8.0).contains(d)).map(|d| d as usize);
            let turned = g <= 0.0 || dir.map_or(false, |d| d != 6);
            let d = dir.unwrap_or(6);
            if c == '5' {
                let k = o["k"].as_f64().filter(|k| k.is_finite()).map_or(1.0, |k| snap_to(&SPRING_KICKS, k));
                out.springs.push(Spring { x: x as f64, y: y as f64, k, way: turned.then(|| EIGHTH[d]), fl: 0 });
            } else {
                let (xi, yi) = (x as i32, y as i32);
                let mut top = yi;
                while top > yi - FAN_REACH + 1 && !solid_at(grid, xi, top - 1) {
                    top -= 1;
                }
                let way = turned.then(|| {
                    let e = EIGHTH_STEP[d];
                    let mut n = 1;
                    while n < FAN_REACH && !solid_at(grid, xi + e.0 * n, yi + e.1 * n) {
                        n += 1;
                    }
                    let len = n as f64 * if e.0 != 0 && e.1 != 0 { std::f64::consts::SQRT_2 } else { 1.0 };
                    (EIGHTH[d].0, EIGHTH[d].1, len)
                });
                out.fans.push(Fan { x: x as f64, y: y as f64, top: top as f64, way, fl: 0 });
            }
        }
    }
    if out.mag.is_some() {
        out.solid = grid.iter().flat_map(|r| r.iter().map(|&c| crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3'))).collect();
    }
    // (free springs, fans, kickers, zones and rails: piecesOf's `ob`; on a top-down map too since rust-gaps-2, its springs
    // and fans pushing there, kickers, zones and rails doing nothing)
    out.ob = crate::objects::build_obj_index(map).ok().flatten().filter(|ix| !ix.spring.is_empty() || !ix.wind.is_empty() || !ix.zone.is_empty() || !ix.kick.is_empty() || (!ix.rail.is_empty() && g > 0.0));
    if out.ob.is_some() && out.w == 0 {
        out.w = grid[0].len();
    }
    (!out.springs.is_empty() || !out.fans.is_empty() || out.gz.is_some() || !out.rails.is_empty() || !out.kickers.is_empty() || out.mag.is_some() || !out.loops.is_empty() || out.ob.is_some()).then_some(out)
}

/// objects.ts objZoneAt: gravity's share at (x, y) on the ground: the first free zone it's in (a flip zone -1), else 1
fn obj_zone_at(ix: &crate::objects::ObjIndex, x: f64, y: f64, l: i64) -> f64 {
    let Some(near) = ix.near(x, y, l) else { return 1.0 };
    for &i in near {
        let r = &ix.list[i];
        if (r.kind == "lowg" || r.kind == "flip") && r.contains(x, y) {
            return r.k;
        }
    }
    1.0
}
/// pieces.ts kickFrame: a free kicker's forward (flipped, the other way) and its up
fn kick_frame(r: &crate::objects::RObj) -> (f64, f64, f64, f64) {
    let fl = r.o.param("flip") == &Value::Bool(true);
    (if fl { -r.ux } else { r.ux }, if fl { -r.uy } else { r.uy }, r.uy, -r.ux)
}
/// pieces.ts objKickerPts: a free kicker's curve on the map (the tile kicker's in its frame, our own trig), and the
/// ghost ends along its floor
fn obj_kicker_pts(r: &crate::objects::RObj) -> (Vec<(f64, f64)>, (f64, f64), (f64, f64)) {
    let (fx, fy, nx, ny) = kick_frame(r);
    let lip = (KICK_LIP * std::f64::consts::PI) / 180.0;
    let at = |u: f64, w: f64| (r.x + fx * (u - 0.5) - nx * (w - 0.5), r.y + fy * (u - 0.5) - ny * (w - 0.5));
    let mut pts = vec![];
    for i in 0..=8 {
        let t = (lip * i as f64) / 8.0;
        pts.push(at(f64::min(1.0, KICK_R * crate::objects::dsin(t)), 1.0 - KICK_R * (1.0 - crate::objects::dcos(t))));
    }
    pts.push(at(1.0, 1.0));
    (pts, at(-1.0, 1.0), at(2.0, 1.0))
}
/// pieces.ts objKick: a free kicker's launch in its own frame, on (vx, vy)
fn obj_kick(r: &crate::objects::RObj, a: f64, bb: f64, vx: f64, vy: f64) -> (f64, f64) {
    let (fx, fy, nx, ny) = kick_frame(r);
    let lip = (KICK_LIP * std::f64::consts::PI) / 180.0;
    let (lc, ls) = (crate::objects::dcos(lip), crate::objects::dsin(lip));
    let u = (if r.o.param("flip") == &Value::Bool(true) { -a } else { a }) + 0.5;
    let w = bb + 0.5;
    if !(0.35..=1.05).contains(&u) || !(-0.1..=0.6).contains(&w) {
        return (vx, vy);
    }
    let (vf, vd) = (vx * fx + vy * fy, -(vx * nx + vy * ny));
    if vf < KICK_MIN || -vd >= vf * (ls / lc) {
        return (vx, vy);
    }
    let sp = (vf * vf + vd * vd).sqrt();
    (fx * sp * lc + nx * sp * ls, fy * sp * lc + ny * sp * ls)
}
/// pieces.ts RAIL_BAND: a free rail holds a ball whose underside is this near it
const RAIL_BAND: f64 = 0.15;
/// pieces.ts objRails: a ball on a free rail (its underside on it, or crossed onto it from above this tick) held to its
/// line, moving along it at the speed its energy gives; the new place, velocity and drag, or None
fn obj_rails(ix: &crate::objects::ObjIndex, qx: f64, qy: f64, vx: f64, vy: f64, rr: f64, g: f64, l: i64) -> Option<(f64, f64, f64, f64, f64)> {
    // (the free rails on the ball's own layer, objsNear's)
    let near = ix.near(qx, qy, l)?;
    let (px, py) = (qx - vx * sim::DT, qy - vy * sim::DT);
    // (x, y, tx, ty, nx, ny, d, drag, i, k, t)
    let mut hits: Vec<(f64, f64, f64, f64, f64, f64, f64, f64, usize, usize, f64)> = vec![];
    for &i in near {
        let r = &ix.list[i];
        if r.kind != "rail" {
            continue;
        }
        let pts = &r.pts;
        for k in 0..pts.len().saturating_sub(1) {
            let ((ax, ay), (bx, by)) = (pts[k], pts[k + 1]);
            let (dx, dy) = (bx - ax, by - ay);
            let l2 = dx * dx + dy * dy;
            if l2 < 1e-12 {
                continue;
            }
            let t = ((qx - ax) * dx + (qy - ay) * dy) / l2;
            let l = l2.sqrt();
            let (tx, ty) = (dx / l, dy / l);
            if (k == 0 && t < 0.0) || (k == pts.len() - 2 && t > 1.0) || t * l < -0.3 || (t - 1.0) * l > 0.3 {
                continue;
            }
            let (mut nx, mut ny) = (ty, -tx);
            if ny > 0.0 {
                nx = -nx;
                ny = -ny;
            }
            let tc = f64::max(0.0, f64::min(1.0, t));
            let (cx, cy) = (ax + dx * tc, ay + dy * tc);
            let hgt = (qx - cx) * nx + (qy - cy) * ny - rr;
            let was = (px - cx) * nx + (py - cy) * ny - rr;
            if hgt > RAIL_BAND || hgt < -rr || (hgt < -RAIL_BAND && was < -0.02) {
                continue;
            }
            let vt = (vx * tx + vy * ty).abs();
            if vx * nx + vy * ny > RAIL_LEAVE + 0.9 * vt {
                continue;
            }
            hits.push((cx, cy, tx, ty, nx, ny, (qx - cx) * (qx - cx) + (qy - cy) * (qy - cy), r.k, i, k, t));
        }
    }
    if hits.is_empty() {
        return None;
    }
    // (the nearest step; at a joint, the one ahead the way it's going)
    let mut best = hits[0];
    for h in &hits[1..] {
        if h.6 < best.6 {
            best = *h;
        }
    }
    let fwd = vx * best.2 + vy * best.3 >= 0.0;
    for h in &hits {
        if h.8 != best.8 || (h.9 as i64 - best.9 as i64).abs() != 1 {
            continue;
        }
        if if fwd { h.9 > best.9 && (h.10 >= -0.05 || best.10 > 1.0) } else { h.9 < best.9 && (h.10 <= 1.05 || best.10 < 0.0) } {
            best = *h;
        }
    }
    let gy = g * sim::DT;
    let sp0 = (vx * vx + (vy - gy) * (vy - gy)).sqrt();
    let at = (best.0 + best.4 * rr, best.1 + best.5 * rr);
    let e = sp0 * sp0 + 2.0 * g * (at.1 - py);
    let dir = if vx * best.2 + vy * best.3 >= 0.0 { 1.0 } else { -1.0 };
    let mut sp = dir * f64::max(sp0 - gy, f64::min(sp0 + gy, f64::max(0.0, e).sqrt()));
    if sp.abs() < gy {
        sp = dir * sp0 + gy * best.3;
    }
    Some((at.0, at.1, best.2 * sp, best.3 * sp, best.7))
}
/// pieces.ts onObjRail: a ball at (x, y) of radius rr riding a free rail (jumping off one: its ground)
pub(crate) fn on_obj_rail(ix: &crate::objects::ObjIndex, x: f64, y: f64, rr: f64, l: i64) -> bool {
    if ix.rail.is_empty() {
        return false;
    }
    let Some(near) = ix.near(x, y, l) else { return false };
    for &i in near {
        let r = &ix.list[i];
        if r.kind != "rail" {
            continue;
        }
        let pts = &r.pts;
        for k in 0..pts.len().saturating_sub(1) {
            let ((ax, ay), (bx, by)) = (pts[k], pts[k + 1]);
            let (dx, dy) = (bx - ax, by - ay);
            let l2 = dx * dx + dy * dy;
            if l2 < 1e-12 {
                continue;
            }
            let t = ((x - ax) * dx + (y - ay) * dy) / l2;
            if !(0.0..=1.0).contains(&t) {
                continue;
            }
            let l = l2.sqrt();
            let (mut nx, mut ny) = (dy / l, -dx / l);
            if ny > 0.0 {
                nx = -nx;
                ny = -ny;
            }
            let h = (x - ax - dx * t) * nx + (y - ay - dy * t) * ny - rr;
            if h.abs() <= RAIL_BAND {
                return true;
            }
        }
    }
    false
}

impl Pieces {
    /// pieces.ts solidAt: a wall tile or a corner, or off the map
    fn solid(&self, x: f64, y: f64) -> bool {
        if x < 0.0 || y < 0.0 || x >= self.w as f64 || y >= self.mh as f64 {
            return true;
        }
        self.solid[y as usize * self.w + x as usize]
    }
    /// pieces.ts magnetNear: the nearest magnet wall face in reach of a ball at (x, y) of radius r whose face looks onto
    /// open floor: the unit normal toward it, the gap from the ball's surface, its pull
    fn magnet_near(&self, x: f64, y: f64, r: f64) -> Option<(f64, f64, f64, f64)> {
        let mag = self.mag.as_ref()?;
        let big = MAGNET_REACH + r;
        let (mut best, mut bx, mut by, mut bk) = (big, 0.0, 0.0, 0.0f64);
        let (cy0, cy1, cx0, cx1) = ((y - big).floor() as i64, (y + big).floor() as i64, (x - big).floor() as i64, (x + big).floor() as i64);
        for cy in cy0..=cy1 {
            for cx in cx0..=cx1 {
                if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.mh as i64 {
                    continue;
                }
                let k = mag[cy as usize * self.w + cx as usize];
                if k == 0.0 {
                    continue;
                }
                let (fx, fy) = (cx as f64, cy as f64);
                let qx = fx.max(x.min(fx + 1.0));
                let qy = fy.max(y.min(fy + 1.0));
                let d = js_hypot(qx - x, qy - y);
                if d >= best || d < 1e-6 {
                    continue;
                }
                if self.solid((qx + ((x - qx) / d) * 0.01).floor(), (qy + ((y - qy) / d) * 0.01).floor()) {
                    continue;
                }
                best = d;
                bx = (qx - x) / d;
                by = (qy - y) / d;
                bk = k as f64;
            }
        }
        (bk != 0.0).then(|| (bx, by, (best - r).max(0.0), bk))
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// applyInput's magnet walls: pulled toward the nearest face in reach unless pressing away from it (dx, dy the keys'
    /// way; G the gravity's size here, 0 top-down); the velocity after
    pub(crate) fn magnet_pull(&self, i: usize, dx: f64, dy: f64, g: f64, vx: f64, vy: f64) -> (f64, f64) {
        match self.magnet_dv(i, dx, dy, g) {
            Some((ax, ay)) => (vx + ax, vy + ay),
            None => (vx, vy),
        }
    }
    /// magnet_pull's change to the velocity (nx·a·DT, ny·a·DT), None when no magnet wall pulls (a top-down map's
    /// sim.rs apply_input adds it, sim.mag_dv set by room.rs)
    pub(crate) fn magnet_dv(&self, i: usize, dx: f64, dy: f64, g: f64) -> Option<(f64, f64)> {
        let Some(pc) = self.pieces.as_ref().filter(|p| p.mag.is_some()) else { return None };
        // (the ground's magnet walls pull a ball on the ground only: a multi-layer map's, physics.ts !floorOf)
        if self.floor_of(i) != 0 {
            return None;
        }
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let Some((nx, ny, gap, k)) = pc.magnet_near(x, y, self.radius_of(i)) else { return None };
        if (dx != 0.0 || dy != 0.0) && (dx * nx + dy * ny) / js_hypot(dx, dy) < -0.3 {
            return None;
        }
        let a = (1.0 - (gap / MAGNET_REACH).powi(2)).max(0.0) * k * if g > 0.0 { MAGNET_G * g } else { MAGNET_TOP };
        Some((nx * a * sim::DT, ny * a * sim::DT))
    }
}

/// pieces.ts kickerPts: a kicker's outline (the arc from its foot to the lip, then the lip's back down) and the ghost
/// points beyond each end along its floor
fn kicker_pts(k: &Kicker) -> (Vec<(f64, f64)>, (f64, f64), (f64, f64)) {
    let lip = (KICK_LIP * std::f64::consts::PI) / 180.0;
    let right = k.dir == 7 || k.dir == 1;
    let ceil = k.dir == 1 || k.dir == 3;
    let at = |u: f64, v: f64| (k.x + if right { u } else { 1.0 - u }, k.y + if ceil { 1.0 - v } else { v });
    let steps = 8.0;
    let mut pts = vec![];
    for i in 0..=8 {
        let t = (lip * i as f64) / steps;
        pts.push(at((KICK_R * crate::jsmath::sin(t)).min(1.0), 1.0 - KICK_R * (1.0 - crate::jsmath::cos(t))));
    }
    pts.push(at(1.0, 1.0));
    (pts, at(-1.0, 1.0), at(2.0, 1.0))
}

/// pieces.ts buildGravityPieces: the rails' edges on one static body, then the kickers' chains on another (a chain's
/// edges as B3World makes them: capsules of planck's skin, each with its neighbours); the rails' shapes with their start
/// and riding side, and the kickers' shapes, for the pre-solve (sim.rs)
pub fn bodies(w: i32, pc: Option<&Pieces>, shapes: &mut Vec<Value>, loop_lm: &mut Vec<(i32, u8)>) -> (Vec<(i32, f64, f64, f64, f64)>, Vec<i32>) {
    let (mut rails, mut kicks) = (vec![], vec![]);
    let Some(pc) = pc else { return (rails, kicks) };
    let skin = crate::world::SKIN as f32;
    // (buildPieces: each loop's body first, its top half solid on every track, its two lower quarters each on one, each
    // arc a chain running out onto the floor at its ghost end)
    for l in &pc.loops {
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        let (cx, cy, r) = (l.cx, l.cy, l.r);
        let n = 10f64.max(((r * std::f64::consts::PI) / 2.0 / 0.16).ceil());
        let at = |deg: f64| (cx + r * crate::jsmath::cos((deg * std::f64::consts::PI) / 180.0), cy + r * crate::jsmath::sin((deg * std::f64::consts::PI) / 180.0));
        let step = 90.0 / n;
        let mut arc = |a0: f64, a1: f64, tracks: u8, prev: (f64, f64), next: (f64, f64)| {
            let k = js_round((n * (a1 - a0).abs()) / 90.0);
            let v: Vec<(f64, f64)> = (0..=k as i64).map(|i| at(a0 + ((a1 - a0) * i as f64) / k)).collect();
            unsafe { crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0) };
            let count = v.len();
            for i in 0..count - 1 {
                let (p, q) = (v[i], v[i + 1]);
                if p == q {
                    continue;
                }
                let h = unsafe {
                    crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0);
                    crate::tb2::tb_shape_capsule(body, p.0 as f32, p.1 as f32, q.0 as f32, q.1 as f32, skin)
                };
                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                if h < 0 {
                    continue;
                }
                let v0 = if i > 0 { v[i - 1] } else { prev };
                let v3 = if i + 2 < count { v[i + 2] } else { next };
                shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "loop", "fl": l.fl, "id": null, "friction": 0.0, "restitution": 0.0, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": [p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, 1.0, 1.0] }));
                loop_lm.push((h, tracks));
            }
        };
        arc(180.0, 360.0, ALL_TRACKS, at(180.0 - step), at(360.0 + step));
        arc(0.0, 90.0, 1 << TRACK_A, at(-step), (cx - 1.0, l.floor_y));
        arc(180.0, 90.0, 1 << TRACK_B, at(180.0 + step), (cx + 1.0, l.floor_y));
    }
    if !pc.rails.is_empty() {
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for r in &pc.rails {
            let h = unsafe {
                crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0);
                crate::tb2::tb_shape_capsule(body, r.ax as f32, r.ay as f32, r.bx as f32, r.by as f32, skin)
            };
            // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
            if h < 0 {
                continue;
            }
            shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "rail", "id": null, "friction": 0.0, "restitution": 0.0, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": [r.ax, r.ay, r.bx, r.by, 0, 0, 0, 0, 0, 0] }));
            rails.push((h, r.ax, r.ay, r.nx, r.ny));
        }
    }
    if !pc.kickers.is_empty() {
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for k in &pc.kickers {
            let (v, prev, next) = kicker_pts(k);
            unsafe { crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0) };
            let count = v.len();
            for i in 0..count - 1 {
                let (p, q) = (v[i], v[i + 1]);
                if p == q {
                    continue;
                }
                let h = unsafe {
                    crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0);
                    crate::tb2::tb_shape_capsule(body, p.0 as f32, p.1 as f32, q.0 as f32, q.1 as f32, skin)
                };
                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                if h < 0 {
                    continue;
                }
                // (its ghost points: the one before the first edge and after the last, set; the edges' own between)
                let v0 = if i > 0 { v[i - 1] } else { prev };
                let v3 = if i + 2 < count { v[i + 2] } else { next };
                shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "kicker", "id": null, "friction": 0.0, "restitution": 0.0, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": [p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, 1.0, 1.0] }));
                kicks.push(h);
            }
        }
    }
    // (buildObjKickers: the free kickers' curves on a body of their own, gravity maps only)
    if let Some(ix) = pc.ob.as_ref().filter(|ix| !ix.kick.is_empty() && pc.g > 0.0) {
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for &ri in &ix.kick {
            let (v, prev, next) = obj_kicker_pts(&ix.list[ri]);
            // (its layer: a multi-layer map's curve solid on that floor only, layers.rs build_layered's lm)
            let fl = ix.list[ri].l;
            unsafe { crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0) };
            let count = v.len();
            for i in 0..count - 1 {
                let (p, q) = (v[i], v[i + 1]);
                if p == q {
                    continue;
                }
                let h = unsafe {
                    crate::tb2::tb_def(0.0, 0.0, 0.0, CAT_WALL, 65535, 0, 0);
                    crate::tb2::tb_shape_capsule(body, p.0 as f32, p.1 as f32, q.0 as f32, q.1 as f32, skin)
                };
                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                if h < 0 {
                    continue;
                }
                let v0 = if i > 0 { v[i - 1] } else { prev };
                let v3 = if i + 2 < count { v[i + 2] } else { next };
                shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "sub": "kicker", "id": null, "friction": 0.0, "restitution": 0.0, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": [p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, 1.0, 1.0], "fl": fl }));
                kicks.push(h);
            }
        }
    }
    (rails, kicks)
}

/// pieces.ts springAlong: the speed along (ux, uy) becomes `up` when it's under half of it (across it is kept)
fn spring_along(ux: f64, uy: f64, up: f64, vx: f64, vy: f64) -> (f64, f64) {
    let along = vx * ux + vy * uy;
    if along >= up * 0.5 {
        return (vx, vy);
    }
    (vx + ux * (up - along), vy + uy * (up - along))
}
/// pieces.ts windAlong: a fan's push along (ux, uy), d of the way along its zone
fn wind_along(ux: f64, uy: f64, d: f64, k: f64, gravity: bool, vx: f64, vy: f64) -> (f64, f64) {
    let along = vx * ux + vy * uy;
    if gravity {
        if along > FAN_MAX_RISE {
            return (vx, vy);
        }
        let a = (FAN_ACCEL * k * (1.0 - (1.0 - FAN_TOP) * d) - along * FAN_DRAG) * sim::DT;
        return (vx + ux * a, vy + uy * a);
    }
    if along >= WIND_MAX {
        return (vx, vy);
    }
    let a = WIND_ACCEL * k * (1.0 - (1.0 - FAN_TOP) * d) * sim::DT;
    (vx + ux * a, vy + uy * a)
}

/// a body springs_fans_before moves: a player's ball (k its index) or a foe's (k usize::MAX)
struct Who {
    k: usize,
    h: i32,
    born: i64,
    fl: u8,
    rad: f64,
    drop: bool,
    jumped: bool,
    can: bool,
    track: u8,
    air: bool,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// pieces.ts gravScale: the gravity at a point as a share of the map's (1, a low-gravity zone's share, -1 a flip)
    pub(crate) fn grav_scale(&self, x: f64, y: f64) -> f64 {
        self.grav_scale_on(x, y, 0)
    }
    /// gravScale for a ball on floor `fl`: off the ground no tile zone reaches it, only its own floor's free zones
    /// (a multi-layer map's, custom-layer-gravity)
    pub(crate) fn grav_scale_on(&self, x: f64, y: f64, fl: u8) -> f64 {
        let Some(pc) = self.pieces.as_ref() else { return 1.0 };
        // (free zones, objects.ts: where no tile zone says otherwise, each on its own layer)
        let oz = |x: f64, y: f64| pc.ob.as_ref().filter(|ix| !ix.zone.is_empty()).map_or(1.0, |ix| obj_zone_at(ix, x, y, fl as i64));
        if fl != 0 {
            return oz(x, y);
        }
        let Some(gz) = pc.gz.as_ref() else { return oz(x, y) };
        let w = pc.w;
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= w as f64 {
            return oz(x, y);
        }
        match gz.get(cy as usize * w + cx as usize) {
            Some(&k) if k != 1.0 => k as f64,
            _ => oz(x, y),
        }
    }
    /// physics.ts piecesBefore's springs and fans: each live player's ball on the ground (the world's body list, newest
    /// first), springs then fans in the map's order
    /// (then the frozen balls still again: iceStill, after the pieces)
    pub(crate) fn springs_fans_before(&mut self, held: &[(i32, f64, f64, f64)]) {
        let Some(pc) = self.pieces.as_ref() else { return };
        let mut cnt = [0u64; 3];
        let zones = pc.gz.is_some() || pc.ob.as_ref().map_or(false, |ix| !ix.zone.is_empty());
        let mut moved: Vec<(i32, f64, f64, f64)> = vec![];
        let gravity = pc.g > 0.0;
        // (every body with a power: the players' balls, and a foe's ball, createBall: dungeon.rs; a foe has no lane, no
        // cannon and no grind-rail drop or jump)
        let mut order: Vec<Who> = (0..self.players.len())
            .filter(|&k| self.players[k].h >= 0 && self.sim.bodies[self.players[k].h as usize].active)
            .map(|k| {
                let p = &self.players[k];
                Who { k, h: p.h, born: p.born, fl: p.pw.fl.floor, rad: self.radius_of(k), drop: p.gj.drop, jumped: p.gj.jumped, can: p.pw.cn.can != 0, track: p.gj.track, air: self.airborne(k) }
            })
            .collect();
        if self.dg_on() {
            let ff = self.dg_foe_floors();
            for (born, h, r) in self.dg_bodies() {
                let fl = ff.iter().find(|f| f.0 == h).map_or(0, |f| f.1);
                let air = self.sim.ground.as_ref().map_or(false, |g| g.air_of(h).up);
                order.push(Who { k: usize::MAX, h, born, fl, rad: r, drop: false, jumped: false, can: false, track: 0, air });
            }
        }
        order.sort_by(|a, b| b.born.cmp(&a.born));
        let mut sets: Vec<(i32, f64, f64)> = vec![];
        let mut drags: Vec<(i32, f64)> = vec![];
        let mut rc = [0u64; 2];
        // (the balls dropping through a grind rail this step: down held, physics.ts's pre-solve reads BallPower.drop)
        if !pc.rails.is_empty() {
            self.sim.rail_drop = self.players.iter().filter(|p| p.h >= 0 && p.gj.drop).map(|p| p.h).collect();
        }
        let mut tracks: Vec<(usize, u8)> = vec![];
        let mut lc = [0u64; 2];
        // (the players' balls a spring launched this tick: gravity feel 2's spring rules after, gravfeel.rs)
        let mut sprung: Vec<usize> = vec![];
        for w in order {
            let k = w.k;
            // (a ball in a cannon: nothing here, cannon.rs)
            if w.can {
                continue;
            }
            let h = w.h;
            let b = self.sim.body(h);
            let (qx, qy) = (b.px, b.py);
            let (mut vx, mut vy) = (b.vx, b.vy);
            // (the loops' zones: inside one a ball takes the lane its rule gives, out of every one its lane drops back to
            // none: layers.ts zoneLayer)
            if !pc.loops.is_empty() {
                let mut t = w.track;
                let mut in_any = false;
                let bf = w.fl;
                for l in &pc.loops {
                    if qx < l.cx - l.r - 0.6 || qx > l.cx + l.r + 0.6 || qy < l.cy - l.r - 0.6 || qy > l.floor_y + 0.1 {
                        continue;
                    }
                    in_any = true;
                    // (a loop on another floor: the ball goes by under or over it, its lane kept)
                    if l.fl != bf {
                        continue;
                    }
                    let (dx, dy) = (qx - l.cx, qy - l.cy);
                    t = if dx * dx + dy * dy >= l.r * l.r {
                        if dx < 0.0 { TRACK_A } else { TRACK_B }
                    } else if dy < 0.0 {
                        if dx < 0.0 { TRACK_B } else { TRACK_A }
                    } else if t != 0 {
                        t
                    } else if dx < 0.0 {
                        TRACK_A
                    } else {
                        TRACK_B
                    };
                }
                if k != usize::MAX {
                    tracks.push((k, if in_any { t } else { 0 }));
                }
            }
            // (gravityBefore: a zone's gravity, as a push on the map's own, in the air too)
            let gk = self.grav_scale_on(qx, qy, w.fl);
            if zones && gk != 1.0 {
                vy += pc.g * (gk - 1.0) * sim::DT;
                cnt[2] += 1;
            }
            // (gravityBefore: a ball on a free rail held to it, objRails: put on its line, moving along it)
            if let Some(ix) = pc.ob.as_ref().filter(|ix| !ix.rail.is_empty() && pc.g > 0.0) {
                if gk > 0.0 && !w.drop && !w.jumped {
                    if let Some((x, y, nvx, nvy, drag)) = obj_rails(ix, qx, qy, vx, vy, w.rad, pc.g * gk, w.fl as i64) {
                        moved.push((h, x, y, b.angle));
                        vx = nvx;
                        vy = nvy;
                        drags.push((h, drag));
                        rc[0] += 1;
                    }
                }
            }
            // (gravityBefore: a kicker's launch, then a ball on a grind rail kept on it, or a fast one just above it
            // pulled on: pieces.ts kick and the rails; the ground's, so a ball on the ground only: a multi-layer map's)
            let ground = w.fl == 0;
            for kk in pc.kickers.iter().filter(|_| ground) {
                if qx < kk.x - 0.1 || qx > kk.x + 1.1 || qy < kk.y - 0.2 || qy > kk.y + 1.2 {
                    continue;
                }
                let right = kk.dir == 7 || kk.dir == 1;
                let ceil = kk.dir == 1 || kk.dir == 3;
                let u = if right { qx - kk.x } else { kk.x + 1.0 - qx };
                let w = if ceil { kk.y + 1.0 - qy } else { qy - kk.y };
                if !(0.35..=1.05).contains(&u) || !(-0.1..=0.6).contains(&w) {
                    continue;
                }
                let fx = if right { vx } else { -vx };
                let fy = if ceil { -vy } else { vy };
                if fx < KICK_MIN {
                    continue;
                }
                let lip = (KICK_LIP * std::f64::consts::PI) / 180.0;
                // (Math.tan(lip) as V8 gives it for this angle, a hair under 1)
                let tan = f64::from_bits(0x3fefffffffffffff);
                if -fy >= fx * tan {
                    continue;
                }
                let sp = js_hypot(fx, fy);
                let (nx, ny) = (sp * crate::jsmath::cos(lip), -sp * crate::jsmath::sin(lip));
                vx = if right { nx } else { -nx };
                vy = if ceil { -ny } else { ny };
                rc[1] += 1;
                break;
            }
            if ground && !pc.rails.is_empty() && gk > 0.0 && !w.drop && !w.jumped {
                let rad = w.rad;
                for r in &pc.rails {
                    let t = (qx - r.ax) * r.ux + (qy - r.ay) * r.uy;
                    if t < 0.0 || t > r.len {
                        continue;
                    }
                    // (how far its underside is above the rail, and how fast it's moving away from it)
                    let hh = (qx - r.ax) * r.nx + (qy - r.ay) * r.ny - rad;
                    let vn = vx * r.nx + vy * r.ny;
                    if hh < -RAIL_ON || hh > RAIL_SNAP {
                        continue;
                    }
                    let want;
                    if hh <= RAIL_ON {
                        // (on it: nothing away from it; a ball shooting up through it, or jumping off, goes on)
                        if vn > RAIL_LEAVE {
                            continue;
                        }
                        want = vn.min(0.0);
                        drags.push((h, r.drag));
                    } else {
                        // (just above it, going along it fast and not away: down onto it this tick)
                        if (vx * r.ux + vy * r.uy).abs() < RAIL_MIN || vn > 0.5 {
                            continue;
                        }
                        want = vn.min(-hh / sim::DT);
                    }
                    if want != vn {
                        vx += r.nx * (want - vn);
                        vy += r.ny * (want - vn);
                    }
                    rc[0] += 1;
                    break;
                }
            }
            // (pieces.ts piecesBefore: airborne(b), the air's collision group, not the height: in an arena with a ceiling a
            // ball off the floor keeps its category, so the springs and fans still push it, shell.rs; rust-minimaps)
            if w.air {
                if vx != b.vx || vy != b.vy {
                    sets.push((h, vx, vy));
                }
                continue;
            }
            // (a loop's booster: a ball at its foot going either way at least loopKickMin gets the speed to make it round)
            for l in &pc.loops {
                if !l.boost || l.fl != w.fl || (qx - l.cx).abs() > 0.5 || qy < l.floor_y - 1.0 || qy > l.floor_y || vx.abs() < LOOP_KICK_MIN {
                    continue;
                }
                let kk = (LOOP_K * pc.g * (l.r - BALL_R)).sqrt();
                if vx.abs() < kk {
                    vx = vx.signum() * kk;
                    lc[1] += 1;
                }
            }
            // (only the pieces on the ball's own floor: layers.rs)
            let fl = w.fl;
            for sp in &pc.springs {
                if sp.fl != fl {
                    continue;
                }
                if let Some((ux, uy)) = sp.way {
                    let (dx, dy) = (qx - sp.x - 0.5, qy - sp.y - 0.5);
                    let (a, bb) = (dx * ux + dy * uy, -dx * uy + dy * ux);
                    if !(-0.5..=0.5).contains(&a) || !(-0.45..=0.45).contains(&bb) {
                        continue;
                    }
                    let was = (vx, vy);
                    (vx, vy) = spring_along(ux, uy, (if gravity { SPRING_SPEED } else { SPRING_TOP }) * sp.k, vx, vy);
                    cnt[0] += (was != (vx, vy)) as u64;
                    if was != (vx, vy) && k != usize::MAX {
                        sprung.push(k);
                    }
                    continue;
                }
                let up = SPRING_SPEED * sp.k;
                if qx < sp.x + 0.05 || qx > sp.x + 0.95 || qy < sp.y || qy > sp.y + 1.0 || vy < -up * 0.5 {
                    continue;
                }
                vy = -up;
                cnt[0] += 1;
                if k != usize::MAX {
                    sprung.push(k);
                }
            }
            for f in &pc.fans {
                if f.fl != fl {
                    continue;
                }
                if let Some((ux, uy, len)) = f.way {
                    let (dx, dy) = (qx - f.x - 0.5, qy - f.y - 0.5);
                    let (a, bb) = (dx * ux + dy * uy, -dx * uy + dy * ux);
                    if a < -0.5 || a > len - 0.5 || !(-0.5..=0.5).contains(&bb) {
                        continue;
                    }
                    (vx, vy) = wind_along(ux, uy, ((a + 0.5) / FAN_REACH as f64).min(1.0), 1.0, gravity, vx, vy);
                    cnt[1] += 1;
                    continue;
                }
                if qx < f.x || qx > f.x + 1.0 || qy < f.top || qy > f.y + 1.0 || vy < -FAN_MAX_RISE {
                    continue;
                }
                let d = ((f.y + 1.0 - qy) / FAN_REACH as f64).min(1.0);
                vy -= (FAN_ACCEL * (1.0 - (1.0 - FAN_TOP) * d) + vy * FAN_DRAG) * sim::DT;
                cnt[1] += 1;
            }
            // (the free springs, fans and kickers near the ball, in map order: pieces.ts objBefore)
            if let Some(ix) = pc.ob.as_ref().filter(|ix| !ix.spring.is_empty() || !ix.wind.is_empty() || (!ix.kick.is_empty() && gravity)) {
                if let Some(near) = ix.near(qx, qy, w.fl as i64) {
                    for &ri in near {
                        let r = &ix.list[ri];
                        if r.kind != "spring" && r.kind != "fan" && !(r.kind == "kicker" && gravity) {
                            continue;
                        }
                        let (a, bb) = r.local(qx, qy);
                        if r.kind == "spring" {
                            if !(-0.5..=0.5).contains(&a) || !(-0.45..=0.45).contains(&bb) {
                                continue;
                            }
                            let was = (vx, vy);
                            (vx, vy) = spring_along(r.ux, r.uy, (if gravity { SPRING_SPEED } else { SPRING_TOP }) * r.k, vx, vy);
                            cnt[0] += (was != (vx, vy)) as u64;
                            if was != (vx, vy) && k != usize::MAX {
                                sprung.push(k);
                            }
                        } else if r.kind == "fan" {
                            if a < -0.5 || a > r.w - 0.5 || bb < -r.h / 2.0 || bb > r.h / 2.0 {
                                continue;
                            }
                            (vx, vy) = wind_along(r.ux, r.uy, ((a + 0.5) / r.w).min(1.0), r.k, gravity, vx, vy);
                            cnt[1] += 1;
                        } else {
                            let was = (vx, vy);
                            (vx, vy) = obj_kick(r, a, bb, vx, vy);
                            rc[1] += (was != (vx, vy)) as u64;
                        }
                    }
                }
            }
            if vx != b.vx || vy != b.vy {
                sets.push((h, vx, vy));
            }
        }
        // (a ball a free rail put on its line: there before its velocity, objRails' setTransform)
        for (h, x, y, a) in moved {
            self.sim.set_transform(h, x, y, a);
        }
        for (h, vx, vy) in sets {
            self.sim.set_velocity(h, vx, vy);
        }
        if gravity && !sprung.is_empty() && self.grav.as_ref().map_or(false, |g| g.feel2) {
            for k in sprung {
                super::gravfeel::sprung(&mut self.players[k].gj.jump);
            }
        }
        // (each ball's lane for the loops' arcs in this step's pre-solve, sim.rs)
        if !tracks.is_empty() {
            for (k, t) in tracks {
                self.players[k].gj.track = t;
                lc[0] += (t != 0) as u64;
            }
            self.sim.ball_track = self.players.iter().filter(|p| p.h >= 0 && p.gj.track != 0).map(|p| (p.h, p.gj.track)).collect();
        }
        // (a ball on a rail drags only at the rail's own drag this step: setLinearDamping)
        for (h, d) in drags {
            if self.sim.bodies[h as usize].damping != d {
                self.sim.bodies[h as usize].damping = d;
                unsafe { crate::tb2::tb_body_set_damping(h, d as f32, self.ball_ang_damping(h) as f32) };
            }
        }
        if let Some(pc) = self.pieces.as_mut() {
            pc.rail_counts[0] += rc[0];
            pc.rail_counts[1] += rc[1];
            pc.loop_counts[0] += lc[0];
            pc.loop_counts[1] += lc[1];
            pc.counts[0] += cnt[0];
            pc.counts[1] += cnt[1];
            pc.counts[2] += cnt[2];
        }
        for &(h, ..) in held {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
}
