//! The ball pit ('°', shared/pit.ts and pitWorld.ts) on a side-view gravity map: small pit balls of their own (dynamic
//! circles of a fixed rotation, PIT.r, light, made after the contraptions' bodies) start settled in hex-packed rows from
//! each pit's floor up (pitLayout's stacked, up to PIT.maxSide), with a rim only they meet along the pit's open sides.
//! They sleep when still under PIT.settle and start each solve from nothing (tb2's rest rule). A player's ball in a pit
//! gets its air jump back; up swims it up through the pit balls (gravity cancelled and pitSwimAccel more, up to
//! pitSwimMax), down dives (pitDiveAccel up to pitDiveMax), and at the top up jumps it out (sandJump of a jump); while it
//! does, the pit balls don't block it (the pre-solve) and the pile parts round it before the step (pitBefore). After the
//! step every pit ball all but stopped is stopped, one out of the pit for PIT.escape ticks goes back to a free home, and
//! every one is snapped to its wire state (dotSnap). They are synced as the contraptions' dots (one props slot each:
//! x and y in 128ths of a tile from the pit's corner less a margin, speeds in 256ths), sent on a change every PIT.every
//! ticks (at once on a jolt) and every PIT.keyframe ticks anyway. A blast shoves them.
use super::*;

/// pit.ts PIT
const R: f64 = 0.2;
const DENSITY: f64 = 0.5;
const FRICTION: f64 = 0.3;
const RESTITUTION: f64 = 0.2;
const DAMP_TOP: f64 = 4.5;
const DAMP_SIDE: f64 = 0.15;
const MAX_TOP: usize = 120;
const MAX_SIDE: usize = 90;
const ESCAPE: u32 = 180;
pub const KEYFRAME: u64 = 180;
pub const EVERY: u64 = 3;
const SETTLE: f64 = 0.25;
const DENSITY_SIDE: f64 = 0.3;
const FRICTION_SIDE: f64 = 0.3;
const PART_REACH: f64 = 0.3;
const PART_ACCEL: f64 = 45.0;
/// pit.ts PIT_FILLS, PIT_PER_TILE, PIT_COLORS' count
const PIT_FILLS: [f64; 3] = [0.5, 0.75, 1.0];
const PER_TILE: f64 = 4.0;
const COLORS: u32 = 7;
/// pitWorld.ts CAT_PIT, CAT_RIM; air.ts CAT_LIP, CAT_AIR
const CAT_PIT: i32 = 0x100;
const CAT_RIM: i32 = 0x80;
const MASK_PIT: i32 = 0xffff & !(0x10 | 0x4);
/// pitWorld.ts MARGIN
const MARGIN: f64 = 128.0;
/// contraptions.ts DOT_Q, DOT_QV, DOT_JOLT
const DOT_Q: f64 = 128.0;
const DOT_QV: f64 = 256.0;
pub const DOT_JOLT: f64 = 1.5;
pub const PIT_TILE: char = '°';

/// the pit's balls
pub struct PitWorld {
    pub balls: Vec<i32>,
    pub shapes: Vec<i32>,
    /// ticks each has been out of every pit
    out: Vec<u32>,
    /// the wire's origin
    pub ox: f64,
    pub oy: f64,
    /// where balls come back (the top tile of each column of pit)
    home: Vec<(i64, i64)>,
    /// the map's grid (pit tiles)
    grid: Vec<Vec<char>>,
    /// the props slot of the first pit ball, and each dot's last state sent (the jolt rule)
    pub first_slot: usize,
    pub dot_sent: Vec<Option<[i64; 4]>>,
    /// each pit ball's mass (planck's Circle.computeMass)
    pub mass: f64,
}

/// pit.ts pitFillAt: a tile's fill (pieceOpts k snapped), Normal by default
fn fill_at(def: &Value, x: usize, y: usize) -> f64 {
    match def["pieceOpts"][format!("{x},{y}")]["k"].as_f64() {
        Some(k) if k.is_finite() => PIT_FILLS.iter().fold(PIT_FILLS[0], |b, &v| if (v - k).abs() < (b - k).abs() { v } else { b }),
        _ => PIT_FILLS[1],
    }
}
/// pit.ts hash: a small whole-number hash (Math.imul and unsigned shifts as JavaScript does them)
fn hash(a: i64, b: i64, c: i64) -> u32 {
    let h = ((a.wrapping_mul(73856093) as i32) ^ (b.wrapping_mul(19349663) as i32) ^ (c.wrapping_mul(83492791) as i32)) as u32;
    let h = (h ^ (h >> 13)).wrapping_mul(1274126177);
    h ^ (h >> 16)
}
fn tiles(def: &Value) -> Vec<Vec<char>> {
    def["tiles"].as_array().map_or(vec![], |a| a.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect())
}
/// pit.ts pitWanted: the balls the map's pits ask for
fn wanted(def: &Value, t: &[Vec<char>]) -> usize {
    let mut n = 0.0;
    for (y, row) in t.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c == PIT_TILE {
                n += fill_at(def, x, y) * PER_TILE;
            }
        }
    }
    js_round(n) as usize
}
/// pit.ts stacked: a gravity map's pit balls settled in hex-packed rows from each pit's floor up, n of them
fn stacked(t: &[Vec<char>], n: usize) -> Vec<(f64, f64, u32)> {
    let row_h = R * 3f64.sqrt();
    let h = t.len() as i64;
    let is_p = |x: i64, y: i64| y >= 0 && y < h && x >= 0 && t[y as usize].get(x as usize) == Some(&PIT_TILE);
    let w = t.iter().map(|r| r.len()).max().unwrap_or(0) as i64;
    let mut pts: Vec<(i64, f64, f64)> = vec![];
    for x in 0..w {
        for y in 0..h {
            if !is_p(x, y) || is_p(x, y - 1) {
                continue;
            }
            let mut yb = y;
            while is_p(x, yb + 1) {
                yb += 1;
            }
            let floor = (yb + 1) as f64;
            let mut k = 0i64;
            loop {
                let cy = floor - R - k as f64 * row_h;
                if cy - R < y as f64 - 1e-9 {
                    break;
                }
                let off = if k & 1 == 1 { R } else { 0.0 };
                let mut cx = x as f64 + R + off;
                while cx < x as f64 + 1.0 + 1e-9 {
                    let skip = (cx - R < x as f64 - 1e-9 && !is_p(x - 1, cy.floor() as i64)) || (cx + R > x as f64 + 1.0 + 1e-9 && !is_p(x + 1, cy.floor() as i64)) || cx >= x as f64 + 1.0 - 1e-9;
                    if !skip {
                        pts.push((k, js_round(cx * 1e6) / 1e6, js_round(cy * 1e6) / 1e6));
                    }
                    cx += 2.0 * R;
                }
                k += 1;
            }
        }
    }
    pts.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.partial_cmp(&b.1).unwrap()).then(b.2.partial_cmp(&a.2).unwrap()));
    pts.into_iter().take(n).enumerate().map(|(i, p)| (p.1, p.2, hash(js_round(p.1 * 5.0) as i64, js_round(p.2 * 3.0) as i64, i as i64) % COLORS)).collect()
}
/// pit.ts pitLayout (gravity maps: stacked; top-down: each tile's quarter points)
fn layout(def: &Value, t: &[Vec<char>]) -> Vec<(f64, f64, u32)> {
    let want = wanted(def, t);
    let cap = if super::gravity::map_gravity(def) > 0.0 { MAX_SIDE } else { MAX_TOP };
    if super::gravity::map_gravity(def) > 0.0 {
        return stacked(t, cap.min(want));
    }
    let scale = if want > cap { cap as f64 / want as f64 } else { 1.0 };
    let mut out = vec![];
    let mut acc = 0.0;
    for (y, row) in t.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if c != PIT_TILE {
                continue;
            }
            acc += fill_at(def, x, y) * PER_TILE * scale;
            let mut n = 4usize.min((acc + 1e-9).floor() as usize);
            acc -= n as f64;
            if out.len() + n > cap {
                n = cap - out.len();
            }
            let (xi, yi) = (x as i64, y as i64);
            let hh = hash(xi, yi, 0);
            for i in 0..n as i64 {
                let q = ((i as u32).wrapping_add(hh)) % 4;
                let jx = ((hash(xi, yi, i + 1) % 61) as f64 - 30.0) / 1000.0;
                let jy = ((hash(yi, xi, i + 7) % 61) as f64 - 30.0) / 1000.0;
                out.push((x as f64 + if q & 1 != 0 { 0.75 } else { 0.25 } + jx, y as f64 + if q & 2 != 0 { 0.75 } else { 0.25 } + jy, hash(xi, yi, i + 31) % COLORS));
            }
        }
    }
    out
}
/// pit.ts pitRim: segments along rimmed pit tiles' edges open onto floor, joined into runs (a gravity map's tops open)
fn rim(def: &Value, t: &[Vec<char>]) -> Vec<[f64; 4]> {
    let h = t.len() as i64;
    let at = |x: i64, y: i64| if y >= 0 && y < h && x >= 0 { t[y as usize].get(x as usize).copied() } else { None };
    let open = |x: i64, y: i64| at(x, y).map_or(false, |c| !matches!(c, PIT_TILE | '#' | '=' | '~' | '&' | '$' | '+'));
    let rimmed = |x: i64, y: i64| at(x, y) == Some(PIT_TILE) && def["pieceOpts"][format!("{x},{y}")]["rim"] != serde_json::json!(0);
    let grav = super::gravity::map_gravity(def) > 0.0;
    let w = t.iter().map(|r| r.len()).max().unwrap_or(0) as i64;
    let mut out = vec![];
    for y in 0..=h {
        let mut run = -1i64;
        for x in 0..=w {
            let top = rimmed(x, y) && open(x, y - 1) && !grav;
            let bot = rimmed(x, y - 1) && open(x, y);
            let on = x < w && (top || bot);
            if on && run < 0 {
                run = x;
            }
            if !on && run >= 0 {
                out.push([run as f64, y as f64, x as f64, y as f64]);
                run = -1;
            }
        }
    }
    for x in 0..=w {
        let mut run = -1i64;
        for y in 0..=h {
            let on = y < h && ((rimmed(x, y) && open(x - 1, y)) || (rimmed(x - 1, y) && open(x, y)));
            if on && run < 0 {
                run = y;
            }
            if !on && run >= 0 {
                out.push([x as f64, run as f64, x as f64, y as f64]);
                run = -1;
            }
        }
    }
    out
}

/// buildPit: the rim, then the pit balls (each a body, its user data 'pit' before its circle, so a quiet fixture: no
/// pre-solve, not fast), their homes; None on a map without a pit. The shapes go in the room's shape table.
pub fn build(w: i32, map: &Value, grid: &[Vec<char>], shapes: &mut Vec<Value>) -> Option<PitWorld> {
    build_l(w, map, grid, shapes, false)
}
/// buildPit on a world whose every contact runs the pre-solve (`layered`: a multi-layer map's, presolveAll before it,
/// physicsEngine.ts): the pit balls' shapes pre-solve and look ahead as any moving body's do (b2/world.ts quiet cleared)
pub fn build_l(w: i32, map: &Value, grid: &[Vec<char>], shapes: &mut Vec<Value>, layered: bool) -> Option<PitWorld> {
    let t = tiles(map);
    let lay = layout(map, &t);
    if lay.is_empty() {
        return None;
    }
    let side = super::gravity::map_gravity(map) > 0.0;
    let (mut x0, mut y0) = (f64::INFINITY, f64::INFINITY);
    for b in &lay {
        x0 = x0.min(b.0.floor());
        y0 = y0.min(b.1.floor());
    }
    let segs = rim(map, &t);
    if !segs.is_empty() {
        let rb = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for s in &segs {
            let sh = unsafe {
                crate::tb2::tb_def(0.0, 0.2, 0.3, CAT_RIM, CAT_PIT, 0, 0);
                crate::tb2::tb_shape_capsule(rb, s[0] as f32, s[1] as f32, s[2] as f32, s[3] as f32, crate::world::SKIN as f32)
            };
            // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
            if sh < 0 {
                continue;
            }
            shapes.push(serde_json::json!({ "h": sh, "body": rb, "type": "static", "bullet": false, "kind": "pitrim", "id": null, "friction": 0.2, "restitution": 0.3, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": null }));
        }
    }
    let (dens, fr) = if side { (DENSITY_SIDE, FRICTION_SIDE) } else { (DENSITY, FRICTION) };
    let damp = if side { DAMP_SIDE } else { DAMP_TOP };
    let mass = dens * std::f64::consts::PI * R * R;
    let mut pw = PitWorld { balls: vec![], shapes: vec![], out: vec![0; lay.len()], ox: x0 - MARGIN, oy: y0 - MARGIN, home: vec![], grid: grid.to_vec(), first_slot: 0, dot_sent: vec![], mass };
    for b in &lay {
        let (h, sh) = unsafe {
            // (fixedRotation 4, no sleep at first; then sleeping allowed, its own sleep speed and the rest rule)
            let h = crate::tb2::tb_body_create(w, 2, b.0 as f32, b.1 as f32, 0.0, damp as f32, 0.0, 1.0, 4);
            crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            crate::tb2::tb_body_set_sleep(h, 1);
            crate::tb2::tb_body_set_sleep_threshold(h, SETTLE as f32);
            crate::tb2::tb_body_set_rest_rule(h, 1);
            crate::tb2::tb_def(dens as f32, fr as f32, RESTITUTION as f32, CAT_PIT, MASK_PIT, 0, if layered { 18 } else { 16 });
            let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, R as f32);
            if layered {
                crate::tb2::tb_shape_set_fast(sh, 1);
            }
            crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, 0.0);
            (h, sh)
        };
        shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "pit", "id": null, "friction": fr, "restitution": RESTITUTION, "sensor": false, "fast": layered, "round": true, "shape": "circle", "radius": R, "edge": null }));
        pw.balls.push(h);
        pw.shapes.push(sh);
    }
    let gh = grid.len();
    for y in 0..gh {
        for x in 0..grid[y].len() {
            if grid[y][x] != PIT_TILE {
                continue;
            }
            if side && y > 0 && grid[y - 1].get(x) == Some(&PIT_TILE) {
                continue;
            }
            pw.home.push((x as i64, y as i64));
        }
    }
    pw.dot_sent = vec![None; pw.balls.len()];
    Some(pw)
}

/// contraptions.ts dotState: a dot's state as the wire has it, from the origin
pub fn dot_state(b: &crate::sim::Body, ox: f64, oy: f64) -> [i64; 4] {
    let c = |v: f64, lo: f64, hi: f64| js_round(v).max(lo).min(hi) as i64;
    [c((b.px - ox) * DOT_Q, 0.0, 65535.0), c((b.py - oy) * DOT_Q, 0.0, 65535.0), c(b.vx * DOT_QV, -32768.0, 32767.0), c(b.vy * DOT_QV, -32768.0, 32767.0)]
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// pit.ts inPit on the ground: (x, y) over a pit tile
    pub(crate) fn in_pit(&self, x: f64, y: f64) -> bool {
        let Some(pw) = self.pit.as_ref() else { return false };
        let (cx, cy) = (x.floor(), y.floor());
        cx >= 0.0 && cy >= 0.0 && pw.grid.get(cy as usize).and_then(|r| r.get(cx as usize)) == Some(&PIT_TILE)
    }
    /// pitBefore (gravity maps): the pile parts round each player's ball diving or swimming through it this tick
    pub(crate) fn pit_before(&mut self) {
        let Some(pw) = self.pit.as_ref() else { return };
        if self.grav.is_none() {
            return;
        }
        // (pitDivers: the world's body list order, newest first; active and not in the air)
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| { let p = &self.players[k]; p.h >= 0 && self.sim.pit_pass.contains(&p.h) && self.sim.body(p.h).active && !self.airborne(k) }).collect();
        if order.is_empty() {
            return;
        }
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        let balls = pw.balls.clone();
        for k in order {
            let h = self.players[k].h;
            let (qx, qy) = (self.sim.body(h).px, self.sim.body(h).py);
            if !self.in_pit(qx, qy) && !self.in_pit(qx, qy + 0.6) {
                continue;
            }
            let near = self.radius_of(k) + R;
            for (i, &b) in balls.iter().enumerate() {
                let s = self.sim.body(b);
                let (dx, dy) = (s.px - qx, s.py - qy);
                if dx.abs() > near + PART_REACH || dy.abs() > near + PART_REACH {
                    continue;
                }
                let d = (dx * dx + dy * dy).sqrt();
                if d >= near + PART_REACH {
                    continue;
                }
                let w = f64::min(1.0, (near + PART_REACH - d) / PART_REACH);
                let side = if dx > 1e-6 { 1.0 } else if dx < -1e-6 { -1.0 } else if i & 1 == 1 { 1.0 } else { -1.0 };
                let (vx, vy) = (s.vx, s.vy);
                self.sim.set_velocity(b, vx + side * PART_ACCEL * w * sim::DT, vy);
            }
        }
    }
    /// pitAfter (the authority): near-still pit balls stop, one out of the pit too long goes home, every one snapped to
    /// its wire state
    pub(crate) fn pit_after(&mut self) {
        let Some(pw) = self.pit.as_ref() else { return };
        let (ox, oy, n) = (pw.ox, pw.oy, pw.balls.len());
        let t = self.tick;
        for i in 0..n {
            let b = self.pit.as_ref().unwrap().balls[i];
            let (vx, vy) = (self.sim.body(b).vx, self.sim.body(b).vy);
            if vx.abs() + vy.abs() < SETTLE && (vx != 0.0 || vy != 0.0) {
                self.sim.set_velocity(b, 0.0, 0.0);
            }
            let (px, py) = (self.sim.body(b).px, self.sim.body(b).py);
            if self.pred.is_some() {
                // (pitAfter's `auth`: only the authority counts a ball out of its pit and sends it home; a predictor's
                // room hears of it, predict_props.rs)
            } else if self.in_pit(px, py) {
                self.pit.as_mut().unwrap().out[i] = 0;
            } else {
                let pw = self.pit.as_mut().unwrap();
                pw.out[i] += 1;
                if pw.out[i] >= ESCAPE {
                    pw.out[i] = 0;
                    self.pit_home(i, t);
                }
            }
            // (dotSnap: put exactly where the wire says)
            let v = dot_state(self.sim.body(b), ox, oy);
            let (x, y, vx, vy) = (ox + v[0] as f64 / DOT_Q, oy + v[1] as f64 / DOT_Q, v[2] as f64 / DOT_QV, v[3] as f64 / DOT_QV);
            let bb = self.sim.body(b);
            if bb.px != x || bb.py != y {
                self.sim.set_transform(b, x, y, 0.0);
            }
            self.sim.set_velocity(b, vx, vy);
        }
    }
    /// home: back to the first home (from one picked by the ball and the tick) with room for it, awake
    fn pit_home(&mut self, i: usize, t: u32) {
        let pw = self.pit.as_ref().unwrap();
        let n = pw.home.len() as i64;
        if n == 0 {
            return;
        }
        let start = (i as i64 * 7919 + t as i64 * 104729) % n;
        let b = pw.balls[i];
        let homes = pw.home.clone();
        for k in 0..n {
            let (hx, hy) = homes[((start + k) % n) as usize];
            let x = hx as f64 + 0.5;
            let y = hy as f64 + if self.grav.is_some() { R + 0.05 } else { 0.5 };
            if self.sim.busy_at(b, x, y, R + 0.02) {
                continue;
            }
            self.sim.set_transform(b, x, y, 0.0);
            self.sim.set_velocity(b, 0.0, 0.0);
            unsafe { crate::tb2::tb_body_set_awake(b, 1) };
            return;
        }
    }
    /// pitBlast: a blast shoves the pit balls too
    pub(crate) fn pit_blast(&mut self, x: f64, y: f64, radius: f64, strength: f64) {
        let Some(pw) = self.pit.as_ref() else { return };
        for b in pw.balls.clone() {
            let s = self.sim.body(b);
            let (dx, dy) = (s.px - x, s.py - y);
            let d = js_hypot(dx, dy);
            if d > radius {
                continue;
            }
            let k = strength * (1.0 - d / radius);
            let (nx, ny) = if d > 1e-4 { (dx / d, dy / d) } else { (0.0, -1.0) };
            let (vx, vy) = (s.vx, s.vy);
            self.sim.set_velocity(b, vx + nx * k, vy + ny * k);
        }
    }
}
