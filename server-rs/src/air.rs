//! Ramps and flying, as the TypeScript room plays them on a top-down map: shared/ramps.ts (ramp tiles are real inclined
//! planes, part of the ground), shared/air.ts (each ball's height z over the ground and its climb vz; stepAir's flight
//! after the step and the landing; setFlying's collision groups and air drag), physics.ts groundBefore (before the
//! step: rolling on a ramp, creases and steps, a step too tall as a wall, leaving the ground over a crest or a ramp's
//! high edge), the ramp lips (one straight edge per run of high edges, a wall only to what comes at it from beyond),
//! airMeet (the pre-solve's and the room's touches: balls meet only at about the same height) and the room's own parts
//! (Room.airTouches, the snapshot's air block, a ball in the air passing over everything on the floor).
//! A map with no ramp tile has no Ground: nothing here runs and nothing changes for it.
//! Not here: terrain (MapDef.terrain), kickers (free objects), Jump (MapDef.jump, hops), low walls ('_'), arenas with a
//! ceiling and gravity maps: no map tb-rooms plays has them (rotations.rs).
//! A multi-layer map (layers.rs; custom-layer-ramps): each layer's ramps are its own (ramps.ts rampGridOf per view; the
//! ground's viewOf is the ball's floor's layer, physics.ts createWorld), so every sample here is on a floor: a ball's own
//! (the room's floor for it, the world's in the pre-solve), the ground's on a map with one.
use super::{js_hypot, Room};
use crate::sim::DT;
use serde_json::Value;
use std::collections::{HashMap, HashSet};

/// ramps.ts RAMP: tiles of height per tile of ramp; spikes beside a ramp don't reach a ball this high up it
pub const RAMP_RISE: f64 = 0.5;
pub const RAMP_CLEAR: f64 = 0.3;
const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// ramps.ts RAMP_DIR, in its order: > < ^ v and the diagonals A F Z X (↖ ↗ ↙ ↘)
const CHARS: [char; 8] = ['>', '<', '^', 'v', 'A', 'F', 'Z', 'X'];
const DIRS: [(f64, f64); 8] = [(1.0, 0.0), (-1.0, 0.0), (0.0, -1.0), (0.0, 1.0), (-R2, -R2), (R2, -R2), (-R2, R2), (R2, R2)];
/// terrain.ts TERRAIN: a rolling ball's share of gravity along a slope (5/7), the steepest slope, the top speed on the
/// ground, the lift that leaves it, the slope over which the drag eases to the slope's
const ROLL: f64 = 5.0 / 7.0;
const MAX_SLOPE: f64 = 3.08;
const MAX_SPEED: f64 = 26.0;
const LIFT: f64 = 0.001;
const EASE_SLOPE: f64 = 0.15;
/// air.ts collision groups: a ball in the air (it meets walls and other balls in the air; on the ground it is CAT_BALL,
/// Room::land), a lip
pub const CAT_AIR: i32 = 0x4;
pub const CAT_LIP: i32 = 0x10;

/// one ball's height (air.ts Air: z over the ground under it, vz its climb) and whether it is in the air's collision
/// group (physics.ts airborne: the fixture's category), by its body
#[derive(Clone, Copy, Default, Debug)]
pub struct Air {
    pub z: f64,
    pub vz: f64,
    pub up: bool,
    /// in an arena with a ceiling (shell.rs): 1 while touching its curves, walls or ceiling
    pub sf: u8,
}

/// air.ts GroundSample: the terrain's height, slope and curvature (terrain.rs) plus the ramps' (rh, rx, ry: the ramps'
/// share, already added in)
#[derive(Clone, Copy, Default, Debug)]
pub struct Gs {
    pub h: f64,
    pub hx: f64,
    pub hy: f64,
    pub hxx: f64,
    pub hxy: f64,
    pub hyy: f64,
    pub rh: f64,
    pub rx: f64,
    pub ry: f64,
}

/// one layer's ramps (ramps.ts rampGridOf): each cell's arrow (index into DIRS plus one, 0 none), how many of the same
/// tile come before it along the arrow, whether it's the last (its high edge is a lip)
#[derive(Clone, Default)]
pub struct RampGrid {
    d: Vec<u8>,
    k: Vec<u16>,
    last: Vec<u8>,
}

/// the map's ramps (ramps.ts rampGridOf), the lips' shapes, every ball's height, and the numbers the flight uses
pub struct Ground {
    w: i32,
    h: i32,
    /// each floor's ramps (one on a map with one layer; layers.rs)
    rg: Vec<RampGrid>,
    /// each lip shape's line: (position · n) − c > 0 is beyond its edge
    lips: HashMap<i32, (f64, f64, f64)>,
    pub air: HashMap<i32, Air>,
    /// balls that left a ramp's high edge this tick (stepAir says 'launch' for them: highlights)
    pub(crate) launched: HashSet<i32>,
    /// Room.airMet: pairs of balls that met by height last tick
    pub met: HashSet<i64>,
    /// PHYS.airGravity, airDamping, wallRestitution; RAMP.step (PHYS.ballRadius); air tags (rules.ts 'airTags')
    pub g: f64,
    pub air_damping: f64,
    pub wall_rest: f64,
    pub step: f64,
    pub tags: bool,
    /// the map has ramp tiles (false: a flat map with Jump on, jump.rs; no groundBefore, flat stepAir)
    pub ramps: bool,
    /// an arena with a ceiling (shell.rs): balls meet in 3D, the flight is shellAir's
    pub shell: bool,
    /// smooth terrain (terrain.rs), None on most maps
    pub t: Option<crate::room::terrain::Terrain>,
    /// free kickers on a top-down map (ramps.ts kickerSample): each a one-tile ramp at its angle, (x, y, ux, uy, layer)
    /// in map order (rust-pads-2)
    pub kick: Vec<(f64, f64, f64, f64, u8)>,
}

/// objects.ts buildObjIndex's kickers (ix.kick) on a top-down map: where, their arrow and layer, in map order (none on a
/// gravity map, whose kickers are curved launchers: gpieces.rs)
pub fn kickers_of(map: &Value) -> Vec<(f64, f64, f64, f64, u8)> {
    if crate::room::gravity::map_gravity(map) > 0.0 {
        return vec![];
    }
    let Some(ix) = crate::objects::build_obj_index(map).ok().flatten() else { return vec![] };
    ix.kick.iter().map(|&i| { let r = &ix.list[i]; (r.x, r.y, r.ux, r.uy, r.l as u8) }).collect()
}

/// Math.sign
fn js_sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v
    }
}
/// Math.max and Math.min of two numbers that aren't NaN (+0 over -0, as JavaScript)
fn js_max(a: f64, b: f64) -> f64 {
    if a > b || (a == b && a.is_sign_positive()) { a } else { b }
}
fn js_min(a: f64, b: f64) -> f64 {
    if a < b || (a == b && a.is_sign_negative()) { a } else { b }
}
fn fround(v: f64) -> f64 {
    v as f32 as f64
}

impl Ground {
    /// rampGridOf for the map's tiles; None on a map with no ramp tile (hasRamps)
    pub fn of(grid: &[Vec<char>], base: &Value) -> Option<Ground> {
        let (w, h) = (grid[0].len() as i32, grid.len() as i32);
        let (r, any) = Ground::grid_of(grid);
        any.then(|| Ground::with(w, h, vec![r], base, true))
    }
    /// a multi-layer map's ramps: every layer's rampGridOf; None when no layer has a ramp tile (hasRamps over the views)
    pub fn of_layers(grids: &[Vec<Vec<char>>], base: &Value) -> Option<Ground> {
        let (w, h) = (grids[0][0].len() as i32, grids[0].len() as i32);
        let all: Vec<(RampGrid, bool)> = grids.iter().map(|g| Ground::grid_of(g)).collect();
        let any = all.iter().any(|x| x.1);
        any.then(|| Ground::with(w, h, all.into_iter().map(|x| x.0).collect(), base, true))
    }
    /// rampGridOf for one layer's tiles, and whether it has any ramp
    fn grid_of(grid: &[Vec<char>]) -> (RampGrid, bool) {
        let (w, h) = (grid[0].len() as i32, grid.len() as i32);
        let n = (w * h) as usize;
        let (mut d, mut k, mut last) = (vec![0u8; n], vec![0u16; n], vec![0u8; n]);
        let at = |x: i32, y: i32| -> Option<char> { if x < 0 || y < 0 || y >= h || x >= grid[y as usize].len() as i32 { None } else { Some(grid[y as usize][x as usize]) } };
        let mut any = false;
        for y in 0..h {
            for x in 0..w {
                let c = grid[y as usize][x as usize];
                let Some(i) = CHARS.iter().position(|&ch| ch == c) else { continue };
                let (sx, sy) = (js_sign(DIRS[i].0) as i32, js_sign(DIRS[i].1) as i32);
                let mut run = 0;
                while run < 60 && at(x - sx * (run + 1), y - sy * (run + 1)) == Some(c) {
                    run += 1;
                }
                let j = (y * w + x) as usize;
                d[j] = i as u8 + 1;
                k[j] = run as u16;
                last[j] = if at(x + sx, y + sy) == Some(c) { 0 } else { 1 };
                any = true;
            }
        }
        (RampGrid { d, k, last }, any)
    }
    /// a flat map's air (Jump on, no ramps: jump.rs): every ball's height and the flight's numbers, no ramp
    pub fn flat(grid: &[Vec<char>], base: &Value) -> Ground {
        let (w, h) = (grid[0].len() as i32, grid.len() as i32);
        let n = (w * h) as usize;
        Ground::with(w, h, vec![RampGrid { d: vec![0; n], k: vec![0; n], last: vec![0; n] }], base, false)
    }
    /// ramps.ts hasRamps with kickers: a top-down map whose only ramps are free kickers (no ramp tile) has the ramps'
    /// ground all the same (rust-pads-2)
    pub fn kickers(grid: &[Vec<char>], base: &Value) -> Ground {
        let mut g = Ground::flat(grid, base);
        g.ramps = true;
        g
    }
    fn with(w: i32, h: i32, rg: Vec<RampGrid>, base: &Value, ramps: bool) -> Ground {
        let ph = &base["phys"];
        let num = |k: &str| ph[k].as_f64().unwrap_or_else(|| panic!("no number {k}"));
        // (air tags: rules.ts 'airTags', on unless a private game's rules turn it off)
        let rules = if base["isPrivate"].as_bool().unwrap_or(true) { &base["settings"]["rules"] } else { &Value::Null };
        let tags = rules["airTags"].as_f64().map_or(true, |v| v != 0.0);
        Ground { w, h, rg, lips: HashMap::new(), air: HashMap::new(), launched: HashSet::new(), met: HashSet::new(), g: num("airGravity"), air_damping: num("airDamping"), wall_rest: num("wallRestitution"), step: num("ballRadius"), tags, ramps, shell: false, t: None, kick: vec![] }
    }

    /// physics.ts buildBodies' ramp lips on their body (the one made after the walls): the diagonal ramps' crests one by
    /// one, then one straight edge per run of high edges along the same line, as B3World.buildShapes makes an edge (its
    /// def, a capsule of planck's skin); each shape's table entry for the room's world
    /// the ramps gone from under the balls, their lips kept and the tiles still read by ramps.ts rampAbove (an arena
    /// with a ceiling, shell.rs)
    pub fn drop_ramps(&mut self) {
        self.ramps = false;
    }
    pub fn build_lips(&mut self, body: i32, fr: f64, rest: f64, shapes: &mut Vec<Value>) {
        self.build_lips_l(0, body, fr, rest, shapes)
    }
    /// build_lips for one layer's ramps (layers.rs: each layer's lips on its own lips body, before its low walls)
    pub fn build_lips_l(&mut self, fl: usize, body: i32, fr: f64, rest: f64, shapes: &mut Vec<Value>) {
        let Some(rg) = self.rg.get(fl) else { return };
        let (d, last) = (rg.d.clone(), rg.last.clone());
        let mut edge = |lips: &mut HashMap<i32, (f64, f64, f64)>, a: (f64, f64), b: (f64, f64), line: (f64, f64, f64)| {
            let h = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, CAT_LIP, 65535, 0, 0);
                crate::tb2::tb_shape_capsule(body, a.0 as f32, a.1 as f32, b.0 as f32, b.1 as f32, crate::world::SKIN as f32)
            };
            // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
            if h < 0 {
                return;
            }
            lips.insert(h, line);
            shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "lip", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "edge", "radius": null, "edge": [a.0, a.1, b.0, b.1, 0, 0, 0, 0, 0, 0] }));
        };
        // (rampLipTiles: row by row, each ramp tile the next tile along whose arrow isn't the same ramp)
        let mut runs: Vec<((f64, f64), f64, Vec<i32>)> = vec![];
        for y in 0..self.h {
            for x in 0..self.w {
                let j = (y * self.w + x) as usize;
                if d[j] == 0 || last[j] == 0 {
                    continue;
                }
                let dd = DIRS[d[j] as usize - 1];
                if dd.0 != 0.0 && dd.1 != 0.0 {
                    // (a diagonal ramp's crest: the line across its far corner, half a tile out from the middle)
                    let (cx, cy, sx, sy) = (x as f64 + 0.5, y as f64 + 0.5, js_sign(dd.0), js_sign(dd.1));
                    let s = std::f64::consts::SQRT_2 * 0.5 - 0.5;
                    edge(&mut self.lips, (cx + sx * 0.5, cy + sy * s), (cx + sx * s, cy + sy * 0.5), (dd.0, dd.1, cx * dd.0 + cy * dd.1 + 0.5));
                    continue;
                }
                // (the edge on the high side of the tile: x + 1 for '>', y for '^', ...)
                let line = if dd.0 != 0.0 { x as f64 + if dd.0 > 0.0 { 1.0 } else { 0.0 } } else { y as f64 + if dd.1 > 0.0 { 1.0 } else { 0.0 } };
                let along = if dd.0 != 0.0 { y } else { x };
                match runs.iter_mut().find(|r| r.0 == dd && r.1 == line) {
                    Some(r) => r.2.push(along),
                    None => runs.push((dd, line, vec![along])),
                }
            }
        }
        for (dd, line, mut at) in runs {
            at.sort();
            let mut i = 0;
            while i < at.len() {
                let mut j = i;
                while j + 1 < at.len() && at[j + 1] == at[j] + 1 {
                    j += 1;
                }
                let (a, b) = (at[i] as f64, (at[j] + 1) as f64);
                let (p, q) = if dd.0 != 0.0 { ((line, a), (line, b)) } else { ((a, line), (b, line)) };
                // (beyond the edge: (position · n) − c > 0; c = line × (n.x || n.y))
                let c = line * if dd.0 != 0.0 { dd.0 } else { dd.1 };
                edge(&mut self.lips, p, q, (dd.0, dd.1, c));
                i = j + 1;
            }
        }
    }

    pub fn lip(&self, shape: i32) -> Option<(f64, f64, f64)> {
        self.lips.get(&shape).copied()
    }
    pub fn air_of(&self, h: i32) -> Air {
        self.air.get(&h).copied().unwrap_or_default()
    }

    /// air.ts groundOfWorld: a ground of its own (terrain or ramps), as opposed to a flat map's air for hops or an arena
    pub fn real(&self) -> bool {
        self.ramps || self.t.is_some()
    }
    /// air.ts sampleGround: the terrain's sample (terrain.rs), then ramps.ts rampSample (its kickers too on a top-down
    /// map) added in (the ground's ramps)
    pub fn sample(&self, x: f64, y: f64) -> Gs {
        self.sample_l(0, x, y)
    }
    /// sampleGround on floor fl's view (layers.rs)
    pub fn sample_l(&self, fl: u8, x: f64, y: f64) -> Gs {
        let mut out = match &self.t {
            Some(t) => {
                let s = t.sample(x, y);
                Gs { h: s.h, hx: s.hx, hy: s.hy, hxx: s.hxx, hxy: s.hxy, hyy: s.hyy, ..Default::default() }
            }
            None => Gs::default(),
        };
        if !self.ramps {
            return out;
        }
        let (rh, rx, ry) = self.ramp_sample(fl, x, y);
        out.rh = rh;
        out.rx = rx;
        out.ry = ry;
        out.h += rh;
        out.hx += rx;
        out.hy += ry;
        out
    }
    /// ramps.ts rampSample: the ramp tile under (x, y), then the free kickers there (kickerSample: a one-tile ramp at its
    /// angle, the higher one where two overlap)
    fn ramp_sample(&self, fl: u8, x: f64, y: f64) -> (f64, f64, f64) {
        let (mut rh, mut rx, mut ry) = self.tile_sample(fl, x, y);
        // (objsNear: none off the map; then each kicker on the view's layer whose tile (x, y) is in, in map order)
        let (cx, cy) = (x.floor(), y.floor());
        if !self.kick.is_empty() && cx >= 0.0 && cy >= 0.0 && cx < self.w as f64 && cy < self.h as f64 {
            for &(kx, ky, ux, uy, l) in &self.kick {
                if l != fl {
                    continue;
                }
                // (objLocal)
                let (dx, dy) = (x - kx, y - ky);
                let (a, b) = (dx * ux + dy * uy, -dx * uy + dy * ux);
                if a < -0.5 || a >= 0.5 || b < -0.5 || b > 0.5 {
                    continue;
                }
                let h = RAMP_RISE * (a + 0.5);
                if h <= rh {
                    continue;
                }
                rh = h;
                rx = RAMP_RISE * ux;
                ry = RAMP_RISE * uy;
            }
        }
        (rh, rx, ry)
    }
    /// ramps.ts rampSample's ramp tile (tileSample)
    fn tile_sample(&self, fl: u8, x: f64, y: f64) -> (f64, f64, f64) {
        let (mut rh, mut rx, mut ry) = (0.0, 0.0, 0.0);
        let Some(g) = self.rg.get(fl as usize) else { return (rh, rx, ry) };
        let (cx, cy) = (x.floor(), y.floor());
        if cx >= 0.0 && cy >= 0.0 && cx < self.w as f64 && cy < self.h as f64 {
            let i = (cy as i32 * self.w + cx as i32) as usize;
            let di = g.d[i];
            if di != 0 {
                let dd = DIRS[di as usize - 1];
                let (k, last, fx, fy) = (g.k[i] as f64, g.last[i] != 0, x - cx, y - cy);
                let r = RAMP_RISE;
                if dd.0 != 0.0 && dd.1 != 0.0 {
                    let p = (fx - 0.5) * dd.0 + (fy - 0.5) * dd.1;
                    if p > 0.5 {
                        rh = if last { 0.0 } else { r * (k + 1.0) };
                    } else if p < -0.5 {
                        rh = r * k;
                    } else {
                        rh = r * (k + p + 0.5);
                        rx = r * dd.0;
                        ry = r * dd.1;
                    }
                } else {
                    let u = if dd.0 > 0.0 { fx } else if dd.0 < 0.0 { 1.0 - fx } else if dd.1 > 0.0 { fy } else { 1.0 - fy };
                    rh = r * (k + u);
                    rx = r * dd.0;
                    ry = r * dd.1;
                }
            }
        }
        (rh, rx, ry)
    }
    /// air.ts slopeAt: the sample with its slope capped at TERRAIN.maxSlope
    /// (on floor fl, layers.rs)
    pub(crate) fn slope_l(&self, fl: u8, x: f64, y: f64) -> Gs {
        let mut s = self.sample_l(fl, x, y);
        let g2 = s.hx * s.hx + s.hy * s.hy;
        if g2 > MAX_SLOPE * MAX_SLOPE {
            let k = MAX_SLOPE / g2.sqrt();
            s.hx *= k;
            s.hy *= k;
        }
        s
    }
    /// air.ts heightOf: the ball's height over the ground plus the ground's (on its floor fl)
    pub fn height(&self, h: i32, fl: u8, x: f64, y: f64) -> f64 {
        self.air_of(h).z + self.sample_l(fl, x, y).h
    }
    /// physics.ts airMeet for two balls (body, position, radius, floor): both on the ground at about the same height, or
    /// both in the air at about the same height with air tags on
    pub fn meet(&self, a: (i32, f64, f64, f64, u8), b: (i32, f64, f64, f64, u8)) -> bool {
        // (an arena with a ceiling, shell.rs: they meet when they overlap in 3D, wherever they are)
        if self.shell {
            let rr = a.3 + b.3;
            let dh = self.air_of(a.0).z + a.3 - self.air_of(b.0).z - b.3;
            let (dx, dy) = (a.1 - b.1, a.2 - b.2);
            return dx * dx + dy * dy + dh * dh < rr * rr;
        }
        let (fa, fb) = (self.air_of(a.0).up, self.air_of(b.0).up);
        if !fa && !fb {
            return (self.height(a.0, a.4, a.1, a.2) - self.height(b.0, b.4, b.1, b.2)).abs() < a.3 + b.3;
        }
        if fa != fb || !self.tags {
            return false;
        }
        (self.height(a.0, a.4, a.1, a.2) - self.height(b.0, b.4, b.1, b.2)).abs() < a.3 + b.3
    }
    /// ramps.ts rampAbove: a ball at (x, y) up a ramp, over a floor thing at (fx, fy) beside it (on the ball's floor's
    /// view, fl)
    pub fn above(&self, fl: u8, x: f64, y: f64, fx: f64, fy: f64) -> bool {
        // (rampAbove reads the view's ramps and kickers, ground or not: an arena with a ceiling has no ramp ground but
        // its kickers still lift a ball over a spike, rust-pads-2, and its ramp tiles still do, rust-gaps-10)
        if !self.ramps {
            return self.ramp_sample(fl, x, y).0 - self.ramp_sample(fl, fx, fy).0 >= RAMP_CLEAR;
        }
        self.sample_l(fl, x, y).rh - self.sample_l(fl, fx, fy).rh >= RAMP_CLEAR
    }
}

/// physics.ts rampStep: the ramps' rise from sample A to sample B (vx, vy)·dt on, past what their slopes on either side
/// explain: a step up (above 0) or down (below)
fn ramp_step(a: &Gs, b: &Gs, vx: f64, vy: f64, dt: f64) -> f64 {
    let (p, c, dr) = ((a.rx * vx + a.ry * vy) * dt, (b.rx * vx + b.ry * vy) * dt, b.rh - a.rh);
    dr - js_min(js_max(dr, js_min(p, c)), js_max(p, c))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a ball in the air (air.ts flying: its height over the ground above 0)
    pub(crate) fn flying(&self, i: usize) -> bool {
        let h = self.players[i].h;
        h >= 0 && self.sim.ground.as_ref().map_or(false, |g| g.air_of(h).z > 0.0)
    }
    /// physics.ts airborne: in the air's collision group
    pub(crate) fn airborne(&self, i: usize) -> bool {
        let h = self.players[i].h;
        h >= 0 && self.sim.ground.as_ref().map_or(false, |g| g.air_of(h).up)
    }
    /// physics.ts ballsMeet's airMeet for two players' balls (true on a map without ramps)
    pub(crate) fn balls_meet(&self, ia: usize, ib: usize) -> bool {
        // (a ball in a cannon meets nobody, cannon.rs)
        if self.in_cannon(ia) || self.in_cannon(ib) {
            return false;
        }
        // (layersMeet: only on the same floor, layers.rs)
        if !self.floors_meet(ia, ib) {
            return false;
        }
        self.air_meet(ia, ib)
    }
    /// physics.ts airMeet alone: Room.airTouches asks only it, so a pair with a ball in a cannon (or on another floor)
    /// that overlaps and is level stays met there and meets nobody anew when it fires (or changes floor: that has its
    /// own touches, floor_touches); asking balls_meet there made a ball fired into one it overlapped tag it on a map
    /// with ramps or air tags, which the TypeScript room never does
    pub(crate) fn air_meet(&self, ia: usize, ib: usize) -> bool {
        let Some(g) = self.sim.ground.as_ref() else { return true };
        let (ha, hb) = (self.players[ia].h, self.players[ib].h);
        if ha < 0 || hb < 0 {
            return true;
        }
        let (a, b) = (self.sim.body(ha), self.sim.body(hb));
        g.meet((ha, a.px, a.py, self.radius_of(ia), self.floor_of(ia)), (hb, b.px, b.py, self.radius_of(ib), self.floor_of(ib)))
    }
    /// ramps.ts rampAbove for a spike at (fx, fy) (on the ball's floor fl's view)
    pub(crate) fn ramp_above(&self, fl: u8, x: f64, y: f64, fx: f64, fy: f64) -> bool {
        self.sim.ground.as_ref().or(self.sim.gramp.as_ref()).map_or(false, |g| g.above(fl, x, y, fx, fy))
    }
    /// air.ts land's height: back on the ground (setFlying(false) is Room::land's)
    pub(crate) fn air_land(&mut self, h: i32) {
        if let Some(g) = self.sim.ground.as_mut() {
            g.air.insert(h, Air::default());
        }
    }
    /// air.ts takeOff: up at the climb it had, a hair over the ground, in the air's collision group with air drag
    fn take_off(&mut self, g: &mut Ground, k: usize, vz: f64, ramp: bool) {
        let (h, shape) = (self.players[k].h, self.players[k].shape);
        // (a shaped ball's every part and its angular drag, shapes.rs)
        let ang = self.ball_ang_damping(h);
        let parts = self.sim.ball_shapes(h, shape);
        // (in an arena with a ceiling setFlying changes only the drag, shell.rs)
        // (and air.ts takeOff leaves sf as it was: a ball riding an arena's ceiling over a park can take off too)
        let sf = g.air_of(h).sf;
        g.air.insert(h, Air { z: 1e-6, vz, up: !g.shell, sf });
        if ramp {
            g.launched.insert(h);
        }
        let ad = g.air_damping;
        unsafe {
            if !g.shell {
                for &s in &parts {
                    crate::tb2::tb_shape_set_filter(s, CAT_AIR, CAT_WALL_AIR, 0);
                }
            }
            crate::tb2::tb_body_set_damping(h, ad as f32, ang as f32);
        }
        self.sim.bodies[h as usize].damping = ad;
    }

    /// physics.ts groundBefore on a map with ramps (no terrain): each ball with powers, in the world's order (newest
    /// first), alive, not frozen solid
    pub(crate) fn ground_before(&mut self) {
        // (the ground out of the world while this runs, so the world's bodies can be set; back at the end)
        let Some(mut g) = self.sim.ground.take() else { return };
        // (physics.ts runs groundBefore only on a map with ground: none on a flat Jump map)
        if !g.real() {
            self.sim.ground = Some(g);
            return;
        }
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        for k in order {
            let h = self.players[k].h;
            // (nor a ball in a cannon, cannon.rs)
            if !self.sim.bodies[h as usize].active || self.players[k].frozen > 0 || self.players[k].pw.cn.can != 0 {
                continue;
            }
            let gr = g.g;
            let air = g.air_of(h);
            let (qx, qy) = (self.sim.bodies[h as usize].px, self.sim.bodies[h as usize].py);
            let (mut vx, mut vy) = (self.sim.bodies[h as usize].vx, self.sim.bodies[h as usize].vy);
            let mut changed = false;
            // (the ramps of the ball's own floor, layers.rs)
            let fl = self.players[k].pw.fl.floor;
            let mut ts = g.sample_l(fl, qx, qy);
            // (a step up too tall to roll onto: what's into it goes, with a wall's bounce; stepNormal: which way it faces)
            let wall = |vx: &mut f64, vy: &mut f64, changed: &mut bool, h0: f64, j: f64| {
                let lim = js_max(0.02, j * 0.5);
                let (dx, dy) = (*vx * DT, *vy * DT);
                let mut nx = if g.sample_l(fl, qx + dx, qy).h - h0 > lim { js_sign(dx) } else { 0.0 };
                let mut ny = if g.sample_l(fl, qx, qy + dy).h - h0 > lim { js_sign(dy) } else { 0.0 };
                if nx == 0.0 && ny == 0.0 {
                    nx = dx;
                    ny = dy;
                }
                let l = js_hypot(nx, ny);
                let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
                let (nx, ny) = (nx / l, ny / l);
                let vn = *vx * nx + *vy * ny;
                if vn <= 0.0 {
                    return;
                }
                *vx -= (1.0 + g.wall_rest) * vn * nx;
                *vy -= (1.0 + g.wall_rest) * vn * ny;
                *changed = true;
            };
            // (in the air: in an arena with a ceiling Air.up stays false, so its height says it; a ball over a park in
            // the air flies on and is not held to the ground under it, shell.rs)
            let flying = air.up || (g.shell && air.z > 0.0 && !glue_old());
            if flying && !g.ramps {
                continue;
            }
            if flying {
                // (in the air: into a ramp's face, its side or its lip from beyond, more than RAMP.step over the ball)
                if vx != 0.0 || vy != 0.0 {
                    let hb = ts.h + air.z + air.vz * DT - 0.5 * gr * DT * DT;
                    let j = g.sample_l(fl, qx + vx * DT, qy + vy * DT).h - hb;
                    if j > g.step {
                        wall(&mut vx, &mut vy, &mut changed, hb, j);
                    }
                    if changed {
                        self.sim.set_velocity(h, vx, vy);
                    }
                }
                continue;
            }
            let mut tn: Gs;
            if g.ramps && (vx != 0.0 || vy != 0.0) {
                // (since the last step, looking back: a crease, or a step rolled up; read as a snapshot carries them)
                let (fx, fy, fvx, fvy, back) = (fround(qx), fround(qy), fround(vx), fround(vy), DT * 1.002);
                ts = g.sample_l(fl, fx, fy);
                tn = g.sample_l(fl, fx - fvx * back, fy - fvy * back);
                let mut j = ramp_step(&tn, &ts, fvx, fvy, back);
                if j > 1e-6 {
                    let sp2 = vx * vx + vy * vy;
                    let k = js_max(0.0, 1.0 - (2.0 * ROLL * gr * j) / sp2).sqrt();
                    vx *= k;
                    vy *= k;
                    changed = true;
                } else if j > -1e-6 {
                    let (ex, ey) = (ts.rx - tn.rx, ts.ry - tn.ry);
                    let e2 = ex * ex + ey * ey;
                    if e2 > 1e-12 && ex * vx + ey * vy > 0.0 {
                        let el = e2.sqrt();
                        let (nx, ny) = (ex / el, ey / el);
                        let s1 = ts.hx * nx + ts.hy * ny;
                        let s0 = s1 - el;
                        let dvn = (vx * nx + vy * ny) * (((1.0 + s0 * s0) / (1.0 + s1 * s1)).sqrt() - 1.0);
                        vx += dvn * nx;
                        vy += dvn * ny;
                        changed = true;
                    }
                }
                // (ahead: a step too tall, or one it hasn't the speed to roll up, is a wall)
                if vx != 0.0 || vy != 0.0 {
                    let (gx, gy) = (fround(vx), fround(vy));
                    tn = g.sample_l(fl, fx + gx * DT, fy + gy * DT);
                    j = ramp_step(&ts, &tn, gx, gy, DT);
                    if j > g.step || (j > 1e-6 && vx * vx + vy * vy <= 2.0 * ROLL * gr * j) {
                        wall(&mut vx, &mut vy, &mut changed, ts.h, j);
                    }
                }
            }
            let (mut hx, mut hy) = (ts.hx, ts.hy);
            if hx == 0.0 && hy == 0.0 && ts.hxx == 0.0 && ts.hxy == 0.0 && ts.hyy == 0.0 && !(ts.rh > 0.0) {
                if changed {
                    self.sim.set_velocity(h, vx, vy);
                }
                continue;
            }
            let s2 = hx * hx + hy * hy;
            if s2 > MAX_SLOPE * MAX_SLOPE {
                let k = MAX_SLOPE / s2.sqrt();
                hx *= k;
                hy *= k;
            }
            let climb = hx * vx + hy * vy;
            // (over a crest, a lip or a ramp's edge: the arc after one step against the ground there)
            let sp2 = vx * vx + vy * vy;
            if sp2 > 1.0 || (ts.rh > 0.0 && sp2 > 1e-4) {
                tn = g.sample_l(fl, qx + vx * DT, qy + vy * DT);
                let over = ts.h + climb * DT - 0.5 * gr * DT * DT - tn.h;
                if over > LIFT {
                    if changed {
                        self.sim.set_velocity(h, vx, vy);
                    }
                    // (off a ramp's high edge going up it: a launch, for the highlights)
                    let ramp = ts.rh > 0.1 && tn.rh < ts.rh - 0.1 && climb > 0.5;
                    self.take_off(&mut g, k, climb, ramp);
                    continue;
                }
            }
            // (gravity along the slope, rolling; the terrain's curvature)
            let curv = vx * vx * ts.hxx + 2.0 * vx * vy * ts.hxy + vy * vy * ts.hyy;
            let kk = ((ROLL * gr + curv) / (1.0 + hx * hx + hy * hy)) * DT;
            vx -= hx * kk;
            vy -= hy * kk;
            let sq = vx * vx + vy * vy;
            if sq > MAX_SPEED * MAX_SPEED {
                let c = MAX_SPEED / sq.sqrt();
                vx *= c;
                vy *= c;
            }
            self.sim.set_velocity(h, vx, vy);
            // (the drag eases from the floor's to the slope's over the first TERRAIN.easeSlope of slope)
            if self.sim.bodies[h as usize].damping == self.phys.damping {
                let e = (s2.sqrt() / EASE_SLOPE).min(1.0);
                let td = 0.12 / (1.0 - 0.12 * DT);
                let d = self.phys.damping + (td - self.phys.damping) * e;
                unsafe { crate::tb2::tb_body_set_damping(h, d as f32, self.ball_ang_damping(h) as f32) };
                self.sim.bodies[h as usize].damping = d;
            }
        }
        self.sim.ground = Some(g);
    }

    /// after the step (Room.stepTick): each live ball's flight (air.ts stepAir on a map with ground: the exact arc
    /// for the step from where it was, its height over the ground where it is now, a landing that keeps the flow), a
    /// launch noted for the highlights; then Room.airTouches
    pub(crate) fn air_after_step(&mut self) {
        if self.sim.ground.is_none() {
            // (a room where every ball is in the 3D engine, on a map without a ground (no jump, terrain or ramps): the
            // floor's balls are off, so its step reports no touches; the engine's are the room's ball touches)
            if self.j3_live() {
                self.j3_touches();
            }
            return;
        }
        // (an arena with a ceiling: shellAir for every live ball, then Room.airTouches, shell.rs)
        if self.sim.ground.as_ref().unwrap().shell {
            for i in 0..self.players.len() {
                if self.players[i].alive && self.players[i].h >= 0 {
                    self.shell_air(i);
                }
            }
            // (Room.airTouches: on a park's terrain every live ball, else those in the air)
            return if self.sim.ground.as_ref().unwrap().real() { self.air_touches() } else { self.jump_touches() };
        }
        // (a flat Jump map: air.ts stepAir's flat flight, jump.rs)
        if !self.sim.ground.as_ref().unwrap().real() {
            // (the Jump 3D engine, once the rule has been on: it flies and lands its own balls (room.rs space_tick),
            // whatever the rule now; today's hop flight flies only a hop begun while the rule was off, to its landing
            //, then the touches)
            if self.j3_live() {
                if self.j3_hops_left() {
                    self.jump_after_step();
                }
                return self.j3_touches();
            }
            return self.jump_after_step();
        }
        let t = self.tick;
        for i in 0..self.players.len() {
            if !self.players[i].alive || self.players[i].h < 0 {
                continue;
            }
            let gr = self.sim.ground.as_ref().unwrap().g;
            if self.step_air_ground(i, gr) {
                let id = self.players[i].id;
                self.highlights.launch(id, t);
            }
        }
        self.air_touches();
    }

    /// air.ts stepAirGround for one live ball (g: the fall's gravity: the air's, an arena's over a park): the exact arc
    /// for the step from where it was, its height over the ground where it is now, a landing that keeps the flow.
    /// Whether it launched off a ramp this tick (for the highlights)
    pub(crate) fn step_air_ground(&mut self, i: usize, gr: f64) -> bool {
        let h = self.players[i].h;
        let (px, py) = (self.players[i].ppx, self.players[i].ppy);
        // (on the ball's own floor, layers.rs)
        let fl = self.players[i].pw.fl.floor;
        let g = self.sim.ground.as_mut().unwrap();
        let went = g.launched.remove(&h);
        let mut a = g.air_of(h);
        if !(a.z > 0.0) {
            return false;
        }
        let h1 = g.sample_l(fl, px, py).h + a.z + a.vz * DT - 0.5 * gr * DT * DT;
        a.vz -= gr * DT;
        let (qx, qy) = (self.sim.bodies[h as usize].px, self.sim.bodies[h as usize].py);
        let s = g.slope_l(fl, qx, qy);
        a.z = h1 - s.h;
        if a.z > 0.0 {
            g.air.insert(h, a);
            return went;
        }
        g.air.insert(h, a);
        let (v0x, v0y) = (self.sim.bodies[h as usize].vx, self.sim.bodies[h as usize].vy);
        let s2 = 1.0 + s.hx * s.hx + s.hy * s.hy;
        let k = (a.vz - s.hx * v0x - s.hy * v0y) / s2;
        let (mut vx, mut vy) = (v0x, v0y);
        if k < 0.0 {
            vx += k * s.hx;
            vy += k * s.hy;
        }
        let sp = js_hypot(vx, vy);
        if sp > MAX_SPEED {
            vx *= MAX_SPEED / sp;
            vy *= MAX_SPEED / sp;
        }
        self.land(i);
        if vx != v0x || vy != v0y {
            self.sim.set_velocity(h, vx, vy);
        }
        false
    }

    /// Room.airTouches: two balls already overlapping that come to the same height meet now (their contact began while
    /// one was higher, so it never counted), once; on a map with ramps every live ball, in the air or not
    fn air_touches(&mut self) {
        let was = std::mem::take(&mut self.sim.ground.as_mut().unwrap().met);
        let mut now = HashSet::new();
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.alive || p.h < 0 {
                continue;
            }
            let id = p.id;
            for o in self.sim.touching_balls(p.shape) {
                if o <= id {
                    continue;
                }
                let Some(j) = self.idx(o) else { continue };
                if !self.players[j].alive || self.players[j].h < 0 || !self.air_meet(i, j) {
                    continue;
                }
                let key = id as i64 * 1048576 + o as i64;
                now.insert(key);
                if !was.contains(&key) && !self.contacts.iter().any(|&(a, b)| (a == id && b == o) || (a == o && b == id)) {
                    self.contacts.push((id, o));
                }
            }
        }
        self.sim.ground.as_mut().unwrap().met = now;
    }
}

#[cfg(test)]
thread_local!(static GLUE_OLD: std::cell::Cell<bool> = std::cell::Cell::new(false));
/// (tests: the control, a ball in the air over a park held to the ground as before ramp-launch)
fn glue_old() -> bool {
    #[cfg(test)]
    return GLUE_OLD.with(|c| c.get());
    #[cfg(not(test))]
    false
}

/// air.ts setFlying(true)'s mask: walls and other balls in the air
pub const CAT_WALL_AIR: i32 = 0x1 | CAT_AIR;

#[cfg(test)]
mod tests {
    use super::*;
    /// ramp-launch: on the rink's park (an arena with a ceiling) a ball fast over the rollers leaves each crest and
    /// flies; before, every tick in the air ran the ground's rolling and take-off again and held it to the hills. Slow
    /// balls still roll over without leaving. Each run: (ticks in the air, highest z) along the rollers, no keys.
    fn rink_run(speed: f64, y: f64, old: bool) -> (u32, f64) {
        GLUE_OLD.with(|c| c.set(old));
        let map: Value = serde_json::from_str(include_str!("../maps/bi-hangout-rink.json")).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = serde_json::json!(1);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.phase = crate::room::PHASE_PLAYING;
        // (the ball in play first)
        for _ in 0..600 {
            if room.players[0].h >= 0 && room.players[0].alive {
                break;
            }
            room.step();
        }
        assert!(room.players[0].h >= 0, "no ball");
        let h = room.players[0].h;
        room.sim.set_transform(h, 22.0, y, 0.0);
        room.sim.set_velocity(h, speed, 0.0);
        let (mut air, mut top) = (0, 0f64);
        for _ in 0..90 {
            room.step();
            let z = room.sim.ground.as_ref().unwrap().air_of(h).z;
            if z > 0.02 {
                air += 1;
            }
            top = top.max(z);
            if room.sim.body(h).px > 60.0 {
                break;
            }
        }
        GLUE_OLD.with(|c| c.set(false));
        (air, top)
    }
    #[test]
    fn rink_crests_launch() {
        let mut rows = vec![];
        for v in [3.0, 6.0, 9.0, 12.0, 15.0, 18.0] {
            let (a0, z0) = rink_run(v, 37.0, true);
            let (a1, z1) = rink_run(v, 37.0, false);
            rows.push(format!("{v:>4} | {a0:>3} {z0:.3} | {a1:>3} {z1:.3}"));
        }
        eprintln!("speed | before: air ticks, top z | after: air ticks, top z\n{}", rows.join("\n"));
        // (fast: more time in the air and higher than before; slow: on the ground both ways)
        let (a0, z0) = rink_run(15.0, 37.0, true);
        let (a1, z1) = rink_run(15.0, 37.0, false);
        assert!(a1 > a0 && z1 > z0, "{a0} {z0} {a1} {z1}");
        assert_eq!(rink_run(3.0, 37.0, false).0, 0);
        // (control: the flat floor beside the park, no air either way)
        assert_eq!((rink_run(15.0, 10.5, true), rink_run(15.0, 10.5, false)), ((0, 0.0), (0, 0.0)));
    }
    #[test]
    fn kicker_ramps() {
        // (ramps.ts kickerSample: a one-tile ramp at its angle, rising RAMP.rise over its tile toward its arrow; the higher
        // one where two overlap; nothing off the map)
        let map = serde_json::json!({ "mode": "ctf", "tiles": ["######", "#....#", "#....#", "######"], "objects": [{ "id": "k", "kind": "kicker", "x": 2.5, "y": 1.5, "angle": 0 }, { "id": "j", "kind": "kicker", "x": 2.5, "y": 1.5, "angle": 180 }, { "id": "d", "kind": "kicker", "x": 3.5, "y": 2.5, "angle": 90 }] });
        let base = serde_json::json!({ "phys": { "airGravity": 20, "airDamping": 0.1, "wallRestitution": 0.5, "ballRadius": 0.5 } });
        let grid: Vec<Vec<char>> = map["tiles"].as_array().unwrap().iter().map(|r| r.as_str().unwrap().chars().collect()).collect();
        assert!(Ground::of(&grid, &base).is_none());
        let mut g = Ground::kickers(&grid, &base);
        g.kick = kickers_of(&map);
        assert_eq!(g.kick.len(), 3);
        assert!(g.real());
        // (on the first two: the higher of the two, the first one's slope where they tie at the middle)
        let s = g.sample(2.5, 1.5);
        assert_eq!((s.rh, s.rx, s.ry), (0.25, 0.5, 0.0));
        let s = g.sample(2.2, 1.5);
        assert!((s.rh - 0.4).abs() < 1e-9 && s.rx == -0.5);
        let s = g.sample(3.5, 2.9);
        assert!((s.rh - 0.45).abs() < 1e-9 && s.ry == 0.5 && s.rx == 0.0);
        // (past its far edge, flat floor)
        assert_eq!(g.sample(3.0, 1.5).rh, 0.0);
        assert_eq!(g.sample(-1.0, 1.5).rh, 0.0);
        // (a spike beside it doesn't reach a ball up it)
        assert!(g.above(0, 2.9, 1.5, 4.5, 1.5));
        // (none on a gravity map)
        let mut gm = map.clone();
        gm["gravity"] = serde_json::json!(10);
        assert!(kickers_of(&gm).is_empty());
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_air.rs"] pub(crate) mod test_air;
