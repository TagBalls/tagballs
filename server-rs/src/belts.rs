//! Floors that move you and the elastic band, as the TypeScript room plays them on a top-down map:
//! - conveyors (map.ts CONVEYOR_DIR: 6 4 8 2 and the diagonals f y l a; physics.ts buildBodies' belt cells and pushes):
//!   before the step every moving body not in the air on a belt cell gains the belt's push (its way times its speed,
//!   MapDef.conveyorSpeed's presets, kept as float32 as the TypeScript's Float32Array keeps it, times conveyorAccel); a
//!   team belt (MapDef.tileTeam) moves only that team's balls;
//! - sand (§, shared/sand.ts sandTop and physics.ts applyInput): over a sand tile a ball's top speed, acceleration and
//!   drag follow the sand's depth (MapDef.pieceOpts k: 0.6, 1 or 1.5) and anything faster bleeds off (sandSurge);
//! - the elastic band (shared/stretch.ts with objects.ts, a free object of kind 'band'): before the step each moving body
//!   pushing into a band is sprung back out (its spring, damping, its own drag lifted off the push-out, a two-sided
//!   band's hard stop); a one-sided band's frame is a static open chain closing its pocket (buildObjBodies), made right
//!   after the bumper posts, its walls of no material.
//! The bands come from the map's object index (src/objects.rs), and so do the conveyor strips (strips.rs: their push
//! joins the belts' in one sum, after the tile's); every other kind of object isn't played here.
use super::*;

const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;
/// map.ts CONVEYOR_SPEEDS, sand.ts SAND_DEPTHS
const CONVEYOR_SPEEDS: [f64; 4] = [0.5, 1.0, 1.75, 2.5];
const SAND_DEPTHS: [f64; 3] = [0.6, 1.0, 1.5];
/// stretch.ts BAND
const BAND_DEPTH: f64 = 1.5;
const BAND_CORE: f64 = 0.075;
const BAND_SPEED: f64 = 10.0;
const BAND_ZETA: f64 = 0.035;
const BAND_ZETA_SLOW: f64 = 0.3;
const BAND_SETTLE: f64 = 2.5;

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
/// Math.max and Math.min of two numbers that aren't NaN (+0 over -0, as JavaScript)
fn js_max(a: f64, b: f64) -> f64 {
    if a > b || (a == b && a.is_sign_positive()) { a } else { b }
}
fn js_min(a: f64, b: f64) -> f64 {
    if a < b || (a == b && a.is_sign_negative()) { a } else { b }
}
/// map.ts snapPreset: the nearest of the list, the first of equals
fn snap_preset(list: &[f64], v: f64) -> f64 {
    let mut b = list[0];
    for &x in list {
        if (x - v).abs() < (b - v).abs() {
            b = x;
        }
    }
    b
}

/// a band (stretch.ts BandGeo): its line, each segment's normal (left of the way it was drawn), its side (1 or -1:
/// one-sided, the side that stretches; 0 both), how deep it stretches, its spring and damping; the cells it reaches
struct Band {
    /// its place in the object index's list
    i: usize,
    pts: Vec<(f64, f64)>,
    n: Vec<(f64, f64)>,
    side: f64,
    depth: f64,
    k: f64,
    c: f64,
    /// its layer (a multi-layer map's: it holds only balls on that floor, and its frame is solid there, layers.rs)
    l: u8,
}
/// stretch.ts BandTouch
struct Touch {
    p: f64,
    ox: f64,
    oy: f64,
    rad: f64,
}

impl Band {
    /// bandTouch: where a ball at (x, y) of radius rad is in the band; None when it isn't pushing into it
    fn touch(&self, x: f64, y: f64, rad: f64) -> Option<Touch> {
        let pts = &self.pts;
        let (mut best, mut bi, mut bt, mut bqx, mut bqy) = (f64::INFINITY, 0usize, 0.0, 0.0, 0.0);
        for i in 0..pts.len() - 1 {
            let (ax, ay, dx, dy) = (pts[i].0, pts[i].1, pts[i + 1].0 - pts[i].0, pts[i + 1].1 - pts[i].1);
            let l2 = dx * dx + dy * dy;
            let t = if l2 > 0.0 { js_max(0.0, js_min(1.0, ((x - ax) * dx + (y - ay) * dy) / l2)) } else { 0.0 };
            let (qx, qy) = (ax + dx * t, ay + dy * t);
            let d = (qx - x) * (qx - x) + (qy - y) * (qy - y);
            if d < best {
                best = d;
                bi = i;
                bt = t;
                bqx = qx;
                bqy = qy;
            }
        }
        let dist = best.sqrt();
        let last = bi == pts.len() - 2;
        let (ox, oy, p);
        if self.side != 0.0 {
            // (one-sided: its own normal, mitred at a bend, signed by the side; the ends are the frame's corners)
            if (bi == 0 && bt <= 0.0) || (last && bt >= 1.0) {
                return None;
            }
            let (mut nx, mut ny) = self.n[bi];
            if bt >= 1.0 && bi + 1 < self.n.len() {
                nx += self.n[bi + 1].0;
                ny += self.n[bi + 1].1;
            } else if bt <= 0.0 && bi > 0 {
                nx += self.n[bi - 1].0;
                ny += self.n[bi - 1].1;
            }
            let nl = js_hypot(nx, ny);
            let nl = if nl == 0.0 { 1.0 } else { nl };
            ox = (nx / nl) * self.side;
            oy = (ny / nl) * self.side;
            let d = (x - bqx) * ox + (y - bqy) * oy;
            p = rad - d;
            if p <= 0.0 || p > self.depth + rad {
                return None;
            }
        } else {
            p = rad - dist;
            if p <= 0.0 {
                return None;
            }
            if dist > 1e-6 {
                ox = (x - bqx) / dist;
                oy = (y - bqy) / dist;
            } else {
                ox = self.n[bi].0;
                oy = self.n[bi].1;
            }
        }
        Some(Touch { p, ox, oy, rad })
    }
    /// bandTick: one tick of the band on a velocity with linear damping ld
    fn tick(&self, t: &Touch, vx: f64, vy: f64, ld: f64) -> (f64, f64) {
        let dt = crate::sim::DT;
        let vn = vx * t.ox + vy * t.oy;
        let slow = js_max(0.0, 1.0 - vn.abs() / BAND_SETTLE);
        let c = self.c * (1.0 + (BAND_ZETA_SLOW / BAND_ZETA - 1.0) * slow);
        let mut n = vn * (1.0 + ld * dt) + (self.k * t.p - c * vn) * dt;
        if self.side == 0.0 {
            n = js_max(n, (t.p - js_min(self.depth, t.rad - BAND_CORE)) / dt);
        }
        (vx + t.ox * (n - vn), vy + t.oy * (n - vn))
    }
    /// bandFrame: a one-sided band's frame, its line then back BAND.depth behind it (mitred), [start, ...back, end]
    fn frame(&self) -> Vec<(f64, f64)> {
        let mut out = vec![self.pts[0]];
        for i in 0..self.pts.len() {
            let a = self.n[i.saturating_sub(1)];
            let b = self.n[i.min(self.n.len() - 1)];
            let (mut mx, mut my) = (a.0 + b.0, a.1 + b.1);
            let ml = js_hypot(mx, my);
            let ml = if ml == 0.0 { 1.0 } else { ml };
            mx /= ml;
            my /= ml;
            let cos = js_max(0.5, mx * b.0 + my * b.1);
            let s = (BAND_DEPTH / cos) * self.side;
            out.push((self.pts[i].0 - mx * s, self.pts[i].1 - my * s));
        }
        out.push(self.pts[self.pts.len() - 1]);
        out
    }
}

/// the map's belts, sand and bands, with the numbers they use
pub struct Belts {
    w: i32,
    h: i32,
    /// each cell's belt push (x, y), as float32; None on a map (a layer) with no belt; one per layer (physics.ts
    /// convL: a multi-layer map's each its own, layers.rs)
    conv: Vec<Option<Vec<f32>>>,
    /// each belt cell's team (0: everyone); None when no belt has one; one per layer
    conv_team: Vec<Option<Vec<u8>>>,
    /// each cell's sand depth (0: no sand); None on a map with no sand; one per layer (sandTop on the layer's view)
    sand: Vec<Option<Vec<f64>>>,
    bands: Vec<Band>,
    /// each one-sided band's frame shape and its band's layer (buildObjBodies' lm(r.l): layers.rs tags them)
    pub frame_l: Vec<(i32, u8)>,
    /// any conveyor strip, on any layer (physics.ts ex.ob.conv, strips.rs)
    strips: bool,
    /// the map's object index (for the bands and strips near a ball: objsNear)
    ix: Option<crate::objects::ObjIndex>,
    conveyor_accel: f64,
    /// PHYS.sandMax, sandAccel, sandDamping, sandSurge
    pub sand_phys: (f64, f64, f64, f64),
}

/// the map's bands from the object index (src/objects.rs: objects.ts readObjects, resolveObj and railPoints): each
/// band's line, normals, side, depth, spring and damping (stretch.ts bandGeo)
fn read_bands(ix: &crate::objects::ObjIndex) -> Vec<Band> {
    let mut out = vec![];
    for &bi in &ix.band {
        let r = &ix.list[bi];
        let pts = r.pts.clone();
        if pts.len() < 2 {
            continue;
        }
        let mut n = vec![];
        for i in 0..pts.len() - 1 {
            let (dx, dy) = (pts[i + 1].0 - pts[i].0, pts[i + 1].1 - pts[i].1);
            let l = js_hypot(dx, dy);
            let l = if l == 0.0 { 1.0 } else { l };
            n.push((dy / l, -dx / l));
        }
        let side = match r.o.param("side").as_f64() { Some(s) if s == 1.0 || s == -1.0 => s, _ => 0.0 };
        let depth = if side != 0.0 { BAND_DEPTH } else { 0.475 - BAND_CORE };
        let k = r.o.param("k").as_f64().unwrap_or(1.0);
        let kk = ((BAND_SPEED * k) / depth).powi(2);
        out.push(Band { i: bi, pts, n, side, depth, k: kk, c: 2.0 * BAND_ZETA * kk.sqrt(), l: r.l as u8 });
    }
    out
}

/// the map's belts, sand and bands (None when it has none); a one-sided band's frame made now on its own static body,
/// each edge's table entry for the room's world; the frame's shapes (no wall material)
pub(crate) fn create(w: i32, map: &Value, grid: &[Vec<char>], ph: &Value, shapes: &mut Vec<Value>) -> Option<(Belts, Vec<i32>)> {
    create_layers(w, map, &[map.clone()], &[grid.to_vec()], ph, shapes)
}
/// one layer's belts and sand (buildBodies on its view: its own conveyorSpeed, tileTeam and pieceOpts)
type Cells = (Option<Vec<f32>>, Option<Vec<u8>>, Option<Vec<f64>>);
fn cells_of(map: &Value, grid: &[Vec<char>]) -> Cells {
    let (gw, gh) = (grid[0].len() as i32, grid.len() as i32);
    let n = (gw * gh) as usize;
    let (mut conv, mut conv_team, mut sand): Cells = (None, None, None);
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            let i = y * gw as usize + x;
            if let Some((dx, dy)) = conveyor_dir(c) {
                let key = format!("{x},{y}");
                // (conveyorSpeedAt: the cell's preset, else 1)
                let sp = map["conveyorSpeed"][&key].as_f64().filter(|v| v.is_finite()).map_or(1.0, |v| snap_preset(&CONVEYOR_SPEEDS, v));
                let cv = conv.get_or_insert_with(|| vec![0f32; n * 2]);
                cv[i * 2] = (dx * sp) as f32;
                cv[i * 2 + 1] = (dy * sp) as f32;
                let tt = map["tileTeam"][&key].as_u64().filter(|t| (1..=4).contains(t)).unwrap_or(0) as u8;
                if tt != 0 {
                    conv_team.get_or_insert_with(|| vec![0u8; n])[i] = tt;
                }
            }
            if c == '§' {
                // (sandDepthAt: MapDef.pieceOpts k snapped, else 1)
                let k = map["pieceOpts"][format!("{x},{y}")]["k"].as_f64().filter(|v| v.is_finite()).map_or(1.0, |v| snap_preset(&SAND_DEPTHS, v));
                sand.get_or_insert_with(|| vec![0.0; n])[i] = k;
            }
        }
    }
    (conv, conv_team, sand)
}
/// the belts, sand, bands and strips of a map: `defs` and `grids` each layer's view (one on a map with one layer, the
/// map itself), the bands and strips from the whole map's object index
pub(crate) fn create_layers(w: i32, map: &Value, defs: &[Value], grids: &[Vec<Vec<char>>], ph: &Value, shapes: &mut Vec<Value>) -> Option<(Belts, Vec<i32>)> {
    let (gw, gh) = (grids[0][0].len() as i32, grids[0].len() as i32);
    let num = |k: &str| ph[k].as_f64().unwrap_or_else(|| panic!("no number {k}"));
    let (mut conv, mut conv_team, mut sand) = (vec![], vec![], vec![]);
    for (d, g) in defs.iter().zip(grids) {
        let (c, t, s) = cells_of(d, g);
        conv.push(c);
        conv_team.push(t);
        sand.push(s);
    }
    // (the object index; a map it refuses has no bands here, and rotations.rs keeps such maps out)
    let ix = crate::objects::build_obj_index(map).ok().flatten();
    let bands = ix.as_ref().map_or(vec![], read_bands);
    let strips = ix.as_ref().map_or(false, crate::strips::any);
    if conv.iter().all(|c| c.is_none()) && sand.iter().all(|s| s.is_none()) && bands.is_empty() && !strips {
        return None;
    }
    // (buildObjBodies: the one-sided bands' frames on one static body, each an open chain of plain walls)
    let mut frame_shapes = vec![];
    let mut frame_l: Vec<(i32, u8)> = vec![];
    if bands.iter().any(|b| b.side != 0.0) {
        let (fr, rest) = (num("wallFriction"), num("wallRestitution"));
        let body = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        for b in bands.iter().filter(|b| b.side != 0.0) {
            let v = b.frame();
            unsafe { crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0) };
            let count = v.len();
            for i in 0..count - 1 {
                let (p, q) = (v[i], v[i + 1]);
                if p == q {
                    continue;
                }
                let h = unsafe {
                    crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                    crate::tb2::tb_shape_capsule(body, p.0 as f32, p.1 as f32, q.0 as f32, q.1 as f32, crate::world::SKIN as f32)
                };
                // (no shape: Box2D refuses an edge shorter than its slop, tb2.c finishShape; skipped as the facade's buildShapes does)
                if h < 0 {
                    continue;
                }
                // (planck's open chain: a neighbour before all but the first edge, after all but the last)
                let (v0, h0) = if i > 0 { (v[i - 1], 1.0) } else { ((0.0, 0.0), 0.0) };
                let (v3, h3) = if i + 2 < count { (v[i + 2], 1.0) } else { ((0.0, 0.0), 0.0) };
                shapes.push(serde_json::json!({ "h": h, "body": body, "type": "static", "bullet": false, "kind": "wall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "chain", "radius": null, "edge": [p.0, p.1, q.0, q.1, v0.0, v0.1, v3.0, v3.1, h0, h3] }));
                frame_shapes.push(h);
                frame_l.push((h, b.l));
            }
        }
    }
    let sand_phys = (num("sandMax"), num("sandAccel"), num("sandDamping"), num("sandSurge"));
    Some((Belts { w: gw, h: gh, conv, conv_team, sand, bands, frame_l, strips, ix, conveyor_accel: num("conveyorAccel"), sand_phys }, frame_shapes))
}

impl Belts {
    /// sandTop: the sand's depth under (x, y) on layer l, None out of sand
    pub fn sand_at(&self, x: f64, y: f64, l: u8) -> Option<f64> {
        let s = self.sand.get(l as usize).or(self.sand.first())?.as_ref()?;
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= self.w as f64 || cy >= self.h as f64 {
            return None;
        }
        let k = s[(cy as i32 * self.w + cx as i32) as usize];
        (k > 0.0).then_some(k)
    }
}

/// planck's Settings.polygonRadius (2 linear slops): a polygon's and an edge's radius, b2/geom.ts
const POLYGON_RADIUS: f64 = 0.01;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// stepWorld's pushes (the belts) and bands, before the step: every moving body, a belt's only when it's on the
    /// ground; the frozen balls still after them (iceStill: `held`)
    pub(crate) fn belts_before_step(&mut self, held: &[(i32, f64, f64, f64)]) {
        // (and the holes' pull, in the same sum: holes.rs)
        if self.belts.is_none() && self.holes.is_none() {
            return;
        }
        // (the world's moving bodies: the players' balls with their team, radius and floor, then the rest, on the ground)
        let mut bodies: Vec<(i32, u8, f64, bool)> = vec![];
        let mut floors: Vec<u8> = vec![];
        for (k, p) in self.players.iter().enumerate() {
            if p.h >= 0 && self.sim.bodies[p.h as usize].active {
                // (a ball in a cannon is out of reach too, cannon.rs)
                let up = self.sim.ground.as_ref().map_or(false, |g| g.air_of(p.h).up) || self.in_cannon(k);
                // (the ball's own radius: Shrink and Grow, powers.rs)
                bodies.push((p.h, p.team, self.radius_of(k), up));
                floors.push(self.floor_of(k));
            }
        }
        // (the players' balls come first: only they fall in a hole, physics.ts pushes' kind 'ball')
        let balls = bodies.len();
        // (a foe is a ball too, createBall's kind 'ball' with its power: the holes pull it and it takes the belts of its
        // own floor, dungeon.rs; off the floor's things in the air like any ball)
        let foes: Vec<(i32, u8)> = if self.dg_on() { self.dg_foe_floors() } else { vec![] };
        let mut foe_at: Vec<usize> = vec![];
        for &h in &self.sim.moving {
            let bd = &self.sim.bodies[h as usize];
            if !bd.dynamic || !bd.active || bodies.iter().any(|x| x.0 == h) {
                continue;
            }
            if let Some(&(_, fl)) = foes.iter().find(|f| f.0 == h) {
                while floors.len() < bodies.len() {
                    floors.push(0);
                }
                floors.push(fl);
                foe_at.push(bodies.len());
                let r = self.sim.shapes.iter().flatten().filter(|s| s.body == h).last().map_or(0.0, |s| if s.circle { s.radius } else { POLYGON_RADIUS });
                bodies.push((h, 0, r, self.sim.ground.as_ref().map_or(false, |g| g.air_of(h).up)));
                continue;
            }
            // (radiusOf: its newest fixture's radius, the facade's list putting each new one first: a circle's own, a
            // polygon's or a chain's planck skin, polygonRadius)
            let r = self.sim.shapes.iter().flatten().filter(|s| s.body == h).last().map_or(0.0, |s| if s.circle { s.radius } else { POLYGON_RADIUS });
            // (Boostball's big ball: its category always has CAT_AIR, boostball.ts BB_PUCK, so physics.ts pushes'
            // airborne() passes it over every belt and hole; rust-minimaps: a user's Boostball map with a conveyor)
            bodies.push((h, 0, r, h == self.sim.bb_puck));
        }
        let mut sets: Vec<(i32, f64, f64)> = vec![];
        let b = self.belts.as_ref();
        let holes = self.holes.as_ref();
        if b.map_or(false, |b| b.conv.iter().any(|c| c.is_some()) || b.strips) || holes.is_some() {
            for (bi, &(h, team, _, up)) in bodies.iter().enumerate() {
                if up {
                    continue;
                }
                let bd = &self.sim.bodies[h as usize];
                let (mut ax, mut ay) = (0.0, 0.0);
                // (the belts and strips on the ball's own layer: physics.ts pushes, layers.rs)
                let fl = floors.get(bi).copied().unwrap_or(0);
                if let Some((b, cv)) = b.and_then(|b| b.conv.get(fl as usize).and_then(|c| c.as_ref()).map(|cv| (b, cv))) {
                    let (cx, cy) = (bd.px.floor(), bd.py.floor());
                    if cx >= 0.0 && cy >= 0.0 && cx < b.w as f64 && cy < b.h as f64 {
                        let k = (cy as i32 * b.w + cx as i32) as usize;
                        let tt = b.conv_team.get(fl as usize).and_then(|t| t.as_ref()).map_or(0, |t| t[k]);
                        if tt == 0 || tt == team {
                            ax += cv[k * 2] as f64 * b.conveyor_accel;
                            ay += cv[k * 2 + 1] as f64 * b.conveyor_accel;
                        }
                    }
                }
                // (free conveyor strips, each one the ball's centre is on, after the tile's: strips.rs)
                if let Some(b) = b.filter(|b| b.strips) {
                    let (ox, oy) = crate::strips::conveyor_at(b.ix.as_ref().unwrap(), bd.px, bd.py, fl as i64, team);
                    ax += ox * b.conveyor_accel;
                    ay += oy * b.conveyor_accel;
                }
                // (the holes: a player's ball only)
                if let Some(hs) = holes.filter(|_| bi < balls || foe_at.contains(&bi)) {
                    let mut acc = (ax, ay);
                    hs.pull(bd.px, bd.py, fl, &mut acc);
                    (ax, ay) = acc;
                }
                if ax != 0.0 || ay != 0.0 {
                    sets.push((h, bd.vx + ax * crate::sim::DT, bd.vy + ay * crate::sim::DT));
                }
            }
        }
        for (h, vx, vy) in sets.drain(..) {
            self.sim.set_velocity(h, vx, vy);
        }
        if let Some(b) = self.belts.as_ref().filter(|b| !b.bands.is_empty()) {
            for (bi, &(h, _, rad, _)) in bodies.iter().enumerate() {
                // (a ball in a cannon is out of a band's reach, cannon.rs)
                if self.sim.canned.contains(&h) {
                    continue;
                }
                let (px, py) = (self.sim.bodies[h as usize].px, self.sim.bodies[h as usize].py);
                // (bandsNear: the bands among the objects near it on its own floor, in the index's order, each once)
                let fl = floors.get(bi).copied().unwrap_or(0) as i64;
                let Some(near) = b.ix.as_ref().and_then(|ix| ix.near(px, py, fl)) else { continue };
                let mut seen: Vec<usize> = vec![];
                for &oi in near {
                    if seen.contains(&oi) {
                        continue;
                    }
                    seen.push(oi);
                    let Some(band) = b.bands.iter().find(|band| band.i == oi) else { continue };
                    let Some(t) = band.touch(px, py, rad) else { continue };
                    let bd = &self.sim.bodies[h as usize];
                    let (vx, vy) = band.tick(&t, bd.vx, bd.vy, bd.damping);
                    self.sim.set_velocity(h, vx, vy);
                }
            }
        }
        for &(h, ..) in held {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
    /// sandTop under a ball on layer l (its own layer's view: layers.rs), for applyInput
    pub(crate) fn sand_at(&self, x: f64, y: f64, l: u8) -> Option<f64> {
        self.belts.as_ref().and_then(|b| b.sand_at(x, y, l))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// A one-sided band's frame with a bend: its back line bunches up inside the bend, and Box2D refuses a capsule
    /// whose ends are within its linear slop (0.005 length units, 0.0125 tiles). Such a segment gets no shape and no
    /// handle (tb2.c finishShape, incident tb2-null-shape: it got a handle, and the write through Box2D's null id
    /// went into memory before another world's shapes). belts-ctf's b4 is such a band; the room opens at tick 0 with
    /// every other frame segment a live shape in the books.
    #[test]
    fn bent_one_sided_band_frame() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/belts-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "A", "team": 1 }]);
        let room = Room::from_map(&map, &base, &[1]).expect("map engine");
        let belts = room.belts.as_ref().unwrap();
        let slop = 0.005f32 * 2.5;
        let (mut all, mut short) = (0, 0);
        for b in belts.bands.iter().filter(|b| b.side != 0.0) {
            let v = b.frame();
            for i in 0..v.len() - 1 {
                let (p, q) = (v[i], v[i + 1]);
                if p == q {
                    continue;
                }
                all += 1;
                let (dx, dy) = (q.0 as f32 - p.0 as f32, q.1 as f32 - p.1 as f32);
                if dx * dx + dy * dy <= slop * slop {
                    short += 1;
                }
            }
        }
        assert!(short > 0, "belts-ctf has a frame segment Box2D refuses (of {all})");
        assert_eq!(belts.frame_l.len(), all - short, "a shape for every segment Box2D takes, none for the {short} it refuses");
        for &(h, _) in &belts.frame_l {
            assert!(h >= 0 && room.sim.shapes.get(h as usize).map_or(false, |s| s.is_some()), "frame shape {h} is in the books");
        }
    }
}
