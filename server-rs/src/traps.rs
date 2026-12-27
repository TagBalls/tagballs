//! The hazards pack (shared/traps.ts buildTraps and its stages and touches, server/trapRules.ts TrapRules), top-down:
//!   ¦ laser emitter (a wall block firing a beam its way until a wall): always on, timed, wired to a button, spinning,
//!     or following the spike blocks' colors; a team laser pops only the other team
//!   ¨ spike trap: timed, triggered (stepping on it), wired, or following the colors; it pops a ball deep on it while up
//!   ¤ saw blade: round its orbit, or riding a track
//!   ÷ crumbling floor: cracks under a ball, breaks into a hole, grows back (carrier: only flag carriers break it)
//!   z with settings: a shock floor on a timer (charging up before each shock), stunning or popping the balls on it
//!   £ ¢ ¥ ¡ ¿ © spike blocks and switches (spikes.rs)
//! and the free objects of kinds laser, trap and saw (objects.rs), riding tracks (tracks.rs) where they say so.
//! Everything is a pure function of the tick and the features' state (map.ts features 'laser', 'trap', 'crumble',
//! 'track', 'spikesw', riding the 'feat' events); the room decides what's wired, set off and pressed, and pops.
//! Crushers (¬ and crusher objects: rest, a slam that speeds up, a hold, back, on a timer), platforms (solid, pushing
//! like a moving wall) and moving floors (carrying the balls on them, less over their edge) ride tracks or stay put:
//! a kinematic body each solid one (trapWorld.ts buildTrapWorld), placed before each step at its pose for the tick
//! before with the speed that takes it to this tick's (driveKinematic); a ball squeezed into one, or pressed by one
//! into a wall, pops (crush).
//! On a gravity map (shared/trapWorld.ts) every hazard plays as top-down, but: the crumbling floor is a static body per
//! patch (a box per run of tiles along a row, no material, `sub` 'crumble'), solid while it stands (crumbleSolid, before
//! each step); a ball standing on top of one sets it off (trapSteps: the cells under its bottom, touching), nothing falls
//! (you drop through the hole), and a Ground Pound's landing breaks it at once (TrapRules.smash, gravity.rs); a platform
//! carries the balls on its top and a moving floor carries no one (gravmovers.rs).
use super::spikes::{self, SpikeSys};
use super::tracks::{self, Track};
use super::*;
use serde_json::{Map, Value};
use std::collections::HashMap;
/// (the hazards on a multi-layer map, each layer's own: trapslayers.rs)
#[path = "trapslayers.rs"]
pub mod layered;

/// TRAP_DEFAULTS, in seconds (tiles, degrees a second)
const LASER_ON: f64 = 2.0;
const LASER_OFF: f64 = 2.0;
const LASER_WARN: f64 = 0.5;
const LASER_SPIN: f64 = 60.0;
const TRAP_ON: f64 = 1.2;
const TRAP_OFF: f64 = 2.0;
const TRAP_WARN: f64 = 0.6;
const TRAP_DELAY: f64 = 0.9;
const SAW_R: f64 = 1.5;
const SAW_SPIN: f64 = 90.0;
const SAW_SIZE: f64 = 0.45;
const CRUSH_LEN: f64 = 2.0;
const CRUSH_OFF: f64 = 1.5;
const CRUSH_SLAM: f64 = 0.3;
const CRUSH_ON: f64 = 0.6;
const CRUSH_BACK: f64 = 0.9;
const CRUMBLE_WARN: f64 = 0.6;
const CRUMBLE_OFF: f64 = 3.0;
const CRUMBLE_REGROW: f64 = 0.8;
/// a brittle platform's slab: the top this much of its tile (grav-brittle); and how many ticks at most its coming back
/// waits each time something is in its way
pub(crate) const BRITTLE_SLAB: f32 = 0.5;
const BRITTLE_WAIT: i64 = 6;
const SHOCK_ON: f64 = 2.0;
const SHOCK_OFF: f64 = 2.0;
const SHOCK_WARN: f64 = 1.0;
/// how far a spinning beam reaches at most; how close (ball edge to beam middle) pops
const SPIN_REACH: f64 = 10.0;
const LASER_HIT: f64 = 0.04;
/// a spike trap pops a ball this deep in its square (inset by TRAP_INSET); it retracts in TRAP_RETRACT ticks and a
/// triggered one can go again TRAP_REARM ticks after that
const TRAP_INSET: f64 = 0.1;
const TRAP_DEEP: f64 = 0.15;
const TRAP_RETRACT: f64 = 12.0;
const TRAP_REARM: f64 = 18.0;
pub(crate) const SAW_GRACE: f64 = 0.05;
const CRUSH_SLAM_MAX: f64 = 15.0;
const CRUSH_BACK_MAX: f64 = 15.0;
/// a moving floor's edge: the band over which its carry fades out (tiles)
const FLOOR_EDGE: f64 = 0.4;
/// constants.ts POWER.shockStun, shockRearm
const SHOCK_STUN: u32 = 48;
const SHOCK_REARM: u32 = 30;
/// the hazards' tile chars (TRAP_TILE_CHARS with SPIKE_SWITCH_LIVE), and the free-object kinds
pub const TRAP_TILE_CHARS: &str = "¦¨¤¬÷z£¢¥¡¿©";
pub const TRAP_OBJ_KINDS: [&str; 6] = ["laser", "trap", "saw", "crusher", "platform", "mfloor"];

/// traps.ts T: seconds to ticks
fn t(s: f64) -> i64 {
    js_round(s * 60.0) as i64
}
fn md(a: f64, b: f64) -> f64 {
    ((a % b) + b) % b
}

/// a hazard's settings (TrapOpt, as cleanTrapOpt keeps them)
#[derive(Clone, Debug, Default)]
#[allow(dead_code)]
pub struct Opt {
    pub dir: Option<i64>,
    pub mode: Option<String>,
    pub on: Option<f64>,
    pub off: Option<f64>,
    pub phase: Option<f64>,
    pub warn: Option<f64>,
    pub slam: Option<f64>,
    pub back: Option<f64>,
    pub regrow: Option<f64>,
    pub spin: Option<f64>,
    pub team: Option<u8>,
    pub col: Option<u8>,
    pub inv: bool,
    pub r: Option<f64>,
    pub size: Option<f64>,
    pub len: Option<f64>,
    pub carrier: bool,
    pub single: bool,
    /// a brittle platform (a crumbling tile on a gravity map, feat grav-brittle): a thin slab, back only once clear
    pub brittle: bool,
    pub track: Option<String>,
    pub at: Option<f64>,
    pub rev: bool,
    pub spd: Option<f64>,
    pub pop: bool,
}
impl Opt {
    /// from cleaned params (objects.rs clean_trap_params), plus a tile's dir
    fn of(m: &Map<String, Value>, dir: Option<i64>) -> Opt {
        let f = |k: &str| m.get(k).and_then(|v| v.as_f64());
        let b = |k: &str| m.get(k) == Some(&Value::Bool(true));
        Opt {
            dir,
            mode: m.get("mode").and_then(|v| v.as_str()).map(String::from),
            on: f("on"),
            off: f("off"),
            phase: f("phase"),
            warn: f("warn"),
            slam: f("slam"),
            back: f("back"),
            regrow: f("regrow"),
            spin: f("spin"),
            team: f("team").map(|v| v as u8),
            col: f("col").map(|v| v as u8),
            inv: b("inv"),
            r: f("r"),
            size: f("size"),
            len: f("len"),
            carrier: b("carrier"),
            single: b("single"),
            brittle: b("brittle"),
            track: m.get("track").and_then(|v| v.as_str()).map(String::from),
            at: f("at"),
            rev: b("rev"),
            spd: f("spd"),
            pop: b("pop"),
        }
    }
}
/// cleanTrapOpt of MapDef.traps["x,y"] (a layer's own isn't ported: no layers here)
fn tile_opt(map: &Value, x: i64, y: i64) -> Opt {
    let raw = &map["traps"][format!("{x},{y}")];
    let Some(o) = raw.as_object() else { return Opt::default() };
    let dir = o.get("dir").and_then(|d| d.as_f64()).filter(|d| d.fract() == 0.0 && *d >= 0.0 && *d < 8.0).map(|d| d as i64);
    Opt::of(&crate::objects::clean_trap_params(o), dir)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LaserMode {
    On,
    Timed,
    Wired,
    Spin,
    Switch,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TrapMode {
    Timed,
    Triggered,
    Wired,
    Switch,
}
/// what every hazard has (RBase)
#[derive(Clone, Debug, Default)]
pub struct Base {
    pub l: i64,
    pub x: f64,
    pub y: f64,
    pub ux: f64,
    pub uy: f64,
    pub o: Opt,
    pub feat: Option<usize>,
    pub cell: Option<i64>,
    /// riding a track: its index, start share, way and own speed
    pub track: Option<usize>,
    pub at: f64,
    pub rev: bool,
    pub spd: Option<f64>,
}
#[derive(Clone, Debug)]
pub struct Laser {
    pub b: Base,
    pub mode: LaserMode,
    pub on: i64,
    pub off: i64,
    pub phase: i64,
    pub warn: i64,
    pub angle: f64,
    pub spin: f64,
    pub team: u8,
    pub inv: bool,
    pub start: f64,
    /// a still beam's length, found once
    pub len: Option<f64>,
    pub wired: bool,
    pub sw: bool,
}
#[derive(Clone, Debug)]
pub struct Trap {
    pub b: Base,
    pub mode: TrapMode,
    pub on: i64,
    pub off: i64,
    pub phase: i64,
    pub warn: i64,
    pub inv: bool,
    pub hw: f64,
    pub hh: f64,
    pub wired: bool,
    pub sw: bool,
}
#[derive(Clone, Debug)]
pub struct Saw {
    pub b: Base,
    pub r: f64,
    pub orbit: f64,
    pub spin: f64,
    pub phase: i64,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MoverKind {
    Crusher,
    Platform,
    Mfloor,
}
/// crushers, platforms and moving floors (RMover): a box hw along u and hh across, at the pose of its tick
#[derive(Clone, Debug)]
pub struct Mover {
    pub b: Base,
    pub kind: MoverKind,
    pub hw: f64,
    pub hh: f64,
    pub solid: bool,
    /// crushers: how far, and the cycle (ticks)
    pub len: f64,
    pub rest: i64,
    pub slam: i64,
    pub hold: i64,
    pub back: i64,
    pub phase: i64,
}
#[derive(Clone, Debug)]
pub struct Shock {
    /// its layer (a multi-layer map's, trapslayers.rs)
    pub l: i64,
    pub timed: bool,
    pub on: i64,
    pub off: i64,
    pub phase: i64,
    pub warn: i64,
    pub pop: bool,
}
#[derive(Clone, Debug)]
pub struct Crumble {
    pub feat: usize,
    pub warn: i64,
    pub off: i64,
    pub regrow: i64,
    pub carrier: bool,
    /// a brittle platform (TrapOpt.brittle, grav-brittle): on a gravity map its body is the tile's top BRITTLE_SLAB and
    /// it comes back only once nothing is in its way, whole again at a round's or a run's start (brittle_reset)
    pub brittle: bool,
    /// a reset owed (brittle_reset with a ball in the gone slab's space): whole the first tick its space is clear
    pub owed: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HzKind {
    Laser,
    Trap,
    Crumble,
    Track,
    Sblock,
}

/// the map's hazards (TrapIx), and the wires TrapRules keeps; `on` false: a map with none (nothing to do)
#[derive(Clone, Debug, Default)]
pub struct Traps {
    pub on: bool,
    pub w: i64,
    pub h: i64,
    pub gravity: bool,
    pub lasers: Vec<Laser>,
    pub ptraps: Vec<Trap>,
    pub movers: Vec<Mover>,
    /// each mover's kinematic body (a solid one's), as buildTrapWorld made it
    pub mover_bodies: Vec<Option<i32>>,
    pub saws: Vec<Saw>,
    pub crumbles: Vec<Crumble>,
    pub shocks: Vec<Shock>,
    pub tracks: Vec<Track>,
    /// the crumbling patch and the shock floor with settings on each cell (y * w + x)
    pub at: HashMap<i64, usize>,
    pub shock_at: HashMap<i64, usize>,
    pub by_feat: HashMap<usize, (HzKind, usize)>,
    pub spk: Option<SpikeSys>,
    /// TrapRules.wires: each wired feature (in the order buttons first name them) and its buttons
    pub wires: Vec<(usize, Vec<usize>)>,
    /// the map has a shock floor ('z', with settings or not: shock_tick)
    pub z: bool,
    /// a gravity map: each crumbling patch's static body (buildTrapWorld)
    pub bodies: Vec<i32>,
    /// a gravity map: the balls riding a moving platform this step (gravmovers.rs)
    pub rides: Vec<super::gravmovers::Ride>,
    /// the grid the beams are cast in
    grid: Vec<Vec<char>>,
    /// a multi-layer map's: each layer's own grid (trapslayers.rs); none on a map with one
    grids: Vec<Vec<Vec<char>>>,
}

/// a ball's own hazard state: a shock floor's rearm (BallPower.lock) and the spike switch it is on (TrapRules.swOn,
/// 1 + the switch; 0 none)
#[derive(Clone, Debug, Default)]
pub struct BallHz {
    pub lock: u32,
    pub sw_on: i32,
}

/// crumbleFeatures: the patches of a grid, in the order a scan row by row first meets them, each its cells (sorted)
pub fn patches(map: &Value, grid: &[Vec<char>]) -> Vec<Vec<i64>> {
    let (h, w) = (grid.len() as i64, grid[0].len() as i64);
    let single = |x: i64, y: i64| map["traps"][format!("{x},{y}")]["single"].as_bool().unwrap_or(false);
    let at = |x: i64, y: i64| grid[y as usize].get(x as usize).copied();
    let mut seen = vec![false; (w * h) as usize];
    let mut out = vec![];
    for y in 0..h {
        for x in 0..w {
            if at(x, y) != Some('÷') || seen[(y * w + x) as usize] {
                continue;
            }
            let mut cells = vec![];
            let mut q = vec![y * w + x];
            seen[(y * w + x) as usize] = true;
            while let Some(k) = q.pop() {
                cells.push(k);
                let (cx, cy) = (k % w, k / w);
                if single(cx, cy) {
                    continue;
                }
                for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    let (nx, ny) = (cx + dx, cy + dy);
                    if nx < 0 || ny < 0 || nx >= w || ny >= h || seen[(ny * w + nx) as usize] || at(nx, ny) != Some('÷') || single(nx, ny) {
                        continue;
                    }
                    seen[(ny * w + nx) as usize] = true;
                    q.push(ny * w + nx);
                }
            }
            cells.sort();
            out.push(cells);
        }
    }
    out
}

/// buildTrapWorld's crumbling patches on a gravity map: a static body each, a box per run of tiles along a row (planck's
/// Polygon corners and skin), of no material; their handles, and each one's shape entries for the room's book
pub(crate) fn crumble_bodies(w: i32, map: &Value, grid: &[Vec<char>], ph: &Value, shapes: &mut Vec<Value>) -> (Vec<i32>, Vec<i32>) {
    let (mut bodies, mut subs) = (vec![], vec![]);
    if super::gravity::map_gravity(map) <= 0.0 {
        return (bodies, subs);
    }
    crumble_bodies_on(w, map, grid, ph, shapes, &mut bodies, &mut subs);
    (bodies, subs)
}
/// one floor's crumbling patches' bodies (def: that layer's own settings, its patches' `single` tiles), appended in the
/// features' order (a multi-layer gravity map: each layer's after the one before, layers.rs)
pub(crate) fn crumble_bodies_on(w: i32, map: &Value, grid: &[Vec<char>], ph: &Value, shapes: &mut Vec<Value>, bodies: &mut Vec<i32>, subs: &mut Vec<i32>) {
    let gw = grid[0].len() as i64;
    let (fr, rest) = (ph["wallFriction"].as_f64().unwrap_or(0.0), ph["wallRestitution"].as_f64().unwrap_or(0.0));
    for cells in patches(map, grid) {
        // (a brittle patch, by its first tile's settings as its timings are: a slab, the top BRITTLE_SLAB of each row)
        let slab = if tile_opt(map, cells[0] % gw, cells[0] / gw).brittle { BRITTLE_SLAB } else { 1.0 };
        let h = unsafe { crate::tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1) };
        let mut i = 0;
        while i < cells.len() {
            let mut j = i;
            while j + 1 < cells.len() && cells[j + 1] == cells[j] + 1 && cells[j + 1] / gw == cells[i] / gw {
                j += 1;
            }
            let (x0, y0, n) = ((cells[i] % gw) as f32, (cells[i] / gw) as f32, (j - i + 1) as f32);
            // (planck's hull: from the top right corner round)
            let pts: [f32; 8] = [x0 + n, y0, x0 + n, y0 + slab, x0, y0 + slab, x0, y0];
            let sh = unsafe {
                crate::tb2::tb_def(0.0, fr as f32, rest as f32, 1, 65535, 0, 0);
                crate::tb2::tb_shape_polygon(h, pts.as_ptr(), 4, 0.01)
            };
            let poly: Vec<[f64; 2]> = pts.chunks(2).map(|p| [p[0] as f64, p[1] as f64]).collect();
            shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "static", "bullet": false, "kind": "wall", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly }));
            subs.push(sh);
            i = j + 1;
        }
        bodies.push(h);
    }
}

/// buildTraps' mover(): a crusher's cycle from its settings (its quickest slam and pull back capped)
fn mover(b: Base, kind: MoverKind, hw: f64, hh: f64) -> Mover {
    let o = &b.o;
    let len = if kind == MoverKind::Crusher { o.len.unwrap_or(CRUSH_LEN) } else { 0.0 };
    let slam = 3.max(t(o.slam.unwrap_or(CRUSH_SLAM))).max(((2.0 * len * 60.0) / CRUSH_SLAM_MAX).ceil() as i64);
    let back = 3.max(t(o.back.unwrap_or(CRUSH_BACK))).max(((len * 60.0) / CRUSH_BACK_MAX).ceil() as i64);
    Mover { kind, hw, hh, solid: kind != MoverKind::Mfloor, len, rest: 0.max(t(o.off.unwrap_or(CRUSH_OFF))), slam, hold: 0.max(t(o.on.unwrap_or(CRUSH_ON))), back, phase: t(o.phase.unwrap_or(0.0)), b }
}
/// the map's tracks and movers in buildTraps' order (the ¬ tiles row by row, then the objects), without their features
pub(crate) fn movers_of(map: &Value, grid: &[Vec<char>]) -> (Vec<Track>, Vec<Mover>) {
    let tracks: Vec<Track> = raw_tracks(map, grid).iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)).collect();
    let mut out = vec![];
    let (w, h) = map_wh(grid);
    for y in 0..h {
        for x in 0..w {
            if grid.get(y as usize).and_then(|r| r.get(x as usize)) != Some(&'¬') {
                continue;
            }
            let o = tile_opt(map, x, y);
            let (ux, uy) = tracks::unit_of((o.dir.unwrap_or(2) * 45) as f64);
            out.push(mover(Base { l: 0, x: x as f64 + 0.5, y: y as f64 + 0.5, ux, uy, o, cell: Some(y * w + x), ..Default::default() }, MoverKind::Crusher, 0.49, 0.49));
        }
    }
    for (_, o) in hazard_objects(map) {
        let kind = match o.kind {
            "crusher" => MoverKind::Crusher,
            "platform" => MoverKind::Platform,
            "mfloor" => MoverKind::Mfloor,
            _ => continue,
        };
        if o.layer != 0 {
            continue;
        }
        let p = Opt::of(&o.params, None);
        let (ux, uy) = tracks::unit_of(o.angle);
        let track = p.track.as_ref().and_then(|id| tracks.iter().position(|t| &t.id == id));
        let (dw, dh) = match kind {
            MoverKind::Crusher => (1.0, 1.0),
            MoverKind::Platform => (3.0, 0.5),
            MoverKind::Mfloor => (3.0, 2.0),
        };
        let (hw, hh) = (o.w.unwrap_or(dw) / 2.0, o.h.unwrap_or(dh) / 2.0);
        out.push(mover(Base { l: 0, x: o.x, y: o.y, ux, uy, track, at: p.at.unwrap_or(0.0), rev: p.rev, spd: p.spd, o: p, feat: None, cell: None }, kind, hw, hh));
    }
    (tracks, out)
}
/// a rider's point at a tick from a track's state (posOf)
fn ride_at(tracks: &[Track], b: &Base, tk: f64, st: Option<(u32, u32)>) -> (f64, f64) {
    match b.track {
        None => (b.x, b.y),
        Some(k) => tracks::rider_at(&tracks[k], b.at, tk, st, b.rev, b.spd),
    }
}
/// crusherOut: a crusher's reach, 0 (home) to 1 (all the way): rest, a slam that speeds up, a hold, back
fn crusher_out(m: &Mover, tk: f64) -> f64 {
    let cyc = 1.max(m.rest + m.slam + m.hold + m.back) as f64;
    let k = md(tk + m.phase as f64, cyc);
    let (rest, slam, hold, back) = (m.rest as f64, m.slam as f64, m.hold as f64, m.back as f64);
    if k < rest {
        return 0.0;
    }
    if k < rest + slam {
        let e = (k - rest) / slam;
        return e * e;
    }
    if k < rest + slam + hold {
        return 1.0;
    }
    1.0 - (k - rest - slam - hold) / back
}
/// moverAt: a mover's middle at a tick
fn mover_at(tracks: &[Track], m: &Mover, tk: f64, st: Option<(u32, u32)>) -> (f64, f64) {
    let (x, y) = ride_at(tracks, &m.b, tk, st);
    if m.kind == MoverKind::Crusher {
        let e = crusher_out(m, tk) * m.len;
        return (x + m.b.ux * e, y + m.b.uy * e);
    }
    (x, y)
}
/// planck's Polygon set: its points (no near-duplicates) wrapped into a hull from the rightmost (lowest of equals)
pub(crate) fn planck_hull(v: &[(f64, f64)], slop2: f64) -> Vec<(f64, f64)> {
    let mut ps: Vec<(f64, f64)> = vec![];
    for &p in v.iter().take(12) {
        if ps.iter().all(|q| (p.0 - q.0) * (p.0 - q.0) + (p.1 - q.1) * (p.1 - q.1) >= 0.25 * slop2) {
            ps.push(p);
        }
    }
    let n = ps.len();
    assert!(n >= 3, "a degenerate mover");
    let mut i0 = 0;
    let mut x0 = ps[0].0;
    for i in 1..n {
        let x = ps[i].0;
        if x > x0 || (x == x0 && ps[i].1 < ps[i0].1) {
            i0 = i;
            x0 = x;
        }
    }
    let mut hull: Vec<usize> = vec![];
    let mut ih = i0;
    loop {
        hull.push(ih);
        let m = *hull.last().unwrap();
        let mut ie = 0;
        for j in 1..n {
            if ie == ih {
                ie = j;
                continue;
            }
            let (rx, ry) = (ps[ie].0 - ps[m].0, ps[ie].1 - ps[m].1);
            let (vx, vy) = (ps[j].0 - ps[m].0, ps[j].1 - ps[m].1);
            let c = rx * vy - ry * vx;
            if c < 0.0 {
                ie = j;
            }
            if c == 0.0 && vx * vx + vy * vy > rx * rx + ry * ry {
                ie = j;
            }
        }
        ih = ie;
        if ie == i0 {
            break;
        }
    }
    assert!(hull.len() >= 3, "a degenerate mover");
    hull.into_iter().map(|i| ps[i]).collect()
}
/// boxCorners: a box's corners, clockwise (across: u turned a quarter clockwise on screen)
fn box_corners(x: f64, y: f64, ux: f64, uy: f64, hw: f64, hh: f64) -> [(f64, f64); 4] {
    let p = |a: f64, b: f64| (x + ux * a - uy * b, y + uy * a + ux * b);
    [p(-hw, -hh), p(hw, -hh), p(hw, hh), p(-hw, hh)]
}
/// buildTrapWorld's movers (made before the crumbling patches' bodies): a kinematic body each solid one at its pose for
/// tick 0, never asleep, its box a polygon of no friction (a ball on a platform is carried, not dragged) and the walls'
/// bounce, a wall to everything (CAT_WALL); its shape entries for the room's book (sub 'mover')
pub(crate) fn mover_bodies(w: i32, map: &Value, grid: &[Vec<char>], ph: &Value, slop: f64, shapes: &mut Vec<Value>) {
    let (tracks, movers) = movers_of(map, grid);
    let rest = ph["wallRestitution"].as_f64().unwrap_or(0.0);
    for m in &movers {
        if !m.solid {
            continue;
        }
        let (x, y) = mover_at(&tracks, m, 0.0, None);
        let pts = planck_hull(&box_corners(0.0, 0.0, m.b.ux, m.b.uy, m.hw, m.hh), slop * slop);
        let flat: Vec<f32> = pts.iter().flat_map(|p| [p.0 as f32, p.1 as f32]).collect();
        let (h, sh) = unsafe {
            let h = crate::tb2::tb_body_create(w, 1, x as f32, y as f32, 0.0, 0.0, 0.0, 1.0, 0);
            crate::tb2::tb_def(0.0, 0.0, rest as f32, 1, 65535, 0, 2);
            (h, crate::tb2::tb_shape_polygon(h, flat.as_ptr(), pts.len() as i32, 0.01))
        };
        let poly: Vec<[f64; 2]> = pts.iter().map(|p| [p.0, p.1]).collect();
        shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "kinematic", "bullet": false, "kind": "wall", "sub": "mover", "id": null, "friction": 0.0, "restitution": rest, "sensor": false, "fast": false, "round": false, "shape": "polygon", "radius": null, "edge": null, "poly": poly, "at": [x, y] }));
    }
}

fn grid_of(map: &Value) -> Vec<Vec<char>> {
    map["tiles"].as_array().map_or(vec![], |rows| rows.iter().map(|r| r.as_str().unwrap_or("").chars().collect()).collect())
}
fn has_tile(map: &Value, grid: &[Vec<char>]) -> bool {
    grid.iter().enumerate().any(|(y, row)| row.iter().enumerate().any(|(x, &c)| TRAP_TILE_CHARS.contains(c) && (c != 'z' || shock_set(map, x as i64, y as i64))))
}
/// a shock floor counts only with settings (any entry): a plain one is the always-on stun floor
fn shock_set(map: &Value, x: i64, y: i64) -> bool {
    crate::objects::truthy(&map["traps"][format!("{x},{y}")])
}
/// the map's hazard objects (objects.ts readObjects, in its order) with their list index
fn hazard_objects(map: &Value) -> Vec<(usize, crate::objects::MapObject)> {
    crate::objects::read_objects(map).into_iter().enumerate().filter(|(_, o)| TRAP_OBJ_KINDS.contains(&o.kind)).collect()
}
fn map_wh(grid: &[Vec<char>]) -> (i64, i64) {
    (grid.iter().map(|r| r.len()).max().unwrap_or(0) as i64, grid.len() as i64)
}
fn raw_tracks(map: &Value, grid: &[Vec<char>]) -> Vec<tracks::RawTrack> {
    let (w, h) = map_wh(grid);
    tracks::clean_tracks(&map["tracks"], w as f64, h as f64, 0)
}
fn laser_mode(o: &Opt) -> LaserMode {
    match o.mode.as_deref() {
        Some("timed") => LaserMode::Timed,
        Some("wired") => LaserMode::Wired,
        Some("spin") => LaserMode::Spin,
        Some("switch") => LaserMode::Switch,
        _ => LaserMode::On,
    }
}
fn trap_mode(o: &Opt) -> TrapMode {
    match o.mode.as_deref() {
        Some("triggered") => TrapMode::Triggered,
        Some("wired") => TrapMode::Wired,
        Some("switch") => TrapMode::Switch,
        _ => TrapMode::Timed,
    }
}
/// a free object's feature cell (min(w - 1, floor(x)))
fn obj_cell(o: &crate::objects::MapObject, w: i64, h: i64) -> (i64, i64) {
    ((w - 1).min(o.x.floor() as i64), (h - 1).min(o.y.floor() as i64))
}

/// Room::build's side of buildTraps (map.ts parseMap, single layer): the features the hazards add after every other
/// one (hazard objects' lasers and traps, one per track, the buttons linked to them, the spike blocks' on/off state
/// last), in parseMap's order. The tile lasers and traps came with the tile scan.
pub fn add_features(map: &Value, grid: &[Vec<char>], features: &mut Vec<Value>) {
    let objs = hazard_objects(map);
    let raws = raw_tracks(map, grid);
    if !has_tile(map, grid) && objs.is_empty() && raws.is_empty() {
        return;
    }
    let (w, h) = map_wh(grid);
    let mut add = |features: &mut Vec<Value>, ty: &str, x: i64, y: i64, extra: Option<(f64, f64, usize)>| -> usize {
        let i = features.len();
        let mut f = serde_json::json!({ "i": i, "type": ty, "x": x, "y": y, "cx": x as f64 + 0.5, "cy": y as f64 + 0.5, "team": 0 });
        if let Some((cx, cy, obj)) = extra {
            f["cx"] = serde_json::json!(cx);
            f["cy"] = serde_json::json!(cy);
            f["obj"] = serde_json::json!(obj);
        }
        features.push(f);
        i
    };
    let mut mine: Vec<usize> = vec![];
    for (i, o) in &objs {
        if o.layer != 0 {
            continue;
        }
        let (cx, cy) = obj_cell(o, w, h);
        if o.kind == "laser" || o.kind == "trap" {
            mine.push(add(features, o.kind, cx, cy, Some((o.x, o.y, *i))));
        }
    }
    for rt in raws.iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)) {
        let (x, y) = ((w - 1).min(rt.xs[0].floor() as i64), (h - 1).min(rt.ys[0].floor() as i64));
        mine.push(add(features, "track", x, y, None));
    }
    // (buttons linked to these: MapDef.links by cell, the first button on the button's cell)
    for lk in map["links"].as_array().cloned().unwrap_or_default() {
        let (bx, by) = (lk["button"][0].as_i64(), lk["button"][1].as_i64());
        let Some(b) = features.iter().position(|f| f["type"] == "button" && f["x"].as_i64() == bx && f["y"].as_i64() == by) else { continue };
        for c in lk["targets"].as_array().cloned().unwrap_or_default() {
            for &fi in &mine {
                let f = &features[fi];
                if f["x"].as_i64() == c[0].as_i64() && f["y"].as_i64() == c[1].as_i64() && c[2].as_i64().unwrap_or(0) == 0 {
                    let list = features[b]["targets"].as_array_mut().unwrap();
                    if !list.iter().any(|v| v.as_u64() == Some(fi as u64)) {
                        list.push(serde_json::json!(fi));
                    }
                }
            }
        }
    }
    // (the spike blocks' and switches' on/off state, last: also when a laser or spike trap follows it)
    let mode_switch = |o: &Opt| o.mode.as_deref() == Some("switch");
    let need = grid.iter().enumerate().any(|(y, row)| row.iter().enumerate().any(|(x, &c)| (c == '¦' || c == '¨') && mode_switch(&tile_opt(map, x as i64, y as i64))))
        || objs.iter().any(|(_, o)| (o.kind == "laser" || o.kind == "trap") && o.layer == 0 && mode_switch(&Opt::of(&o.params, None)));
    let opts = |_l: i64, x: i64, y: i64| {
        let o = tile_opt(map, x, y);
        spikes::Opt { on: o.on, off: o.off, phase: o.phase, warn: o.warn, mode: o.mode.clone(), inv: o.inv, feat: None }
    };
    let mut made = None;
    let mut addf = |x: i64, y: i64, _l: i64| -> i64 {
        made = Some((x, y));
        -1
    };
    let _ = spikes::build(&[&grid.to_vec()], w, h, &opts, need, &mut addf);
    if let Some((x, y)) = made {
        add(features, "spikesw", x, y, None);
    }
    // (a wired yellow spike block's own feature, after every other one, its buttons linked as the hazards' are)
    for (x, y) in spikes::wired_cells(&[&grid.to_vec()], w, h, &|_l, x, y| tile_opt(map, x, y).mode).into_iter().map(|(_, x, y)| (x, y)) {
        let fi = add(features, "sblock", x, y, None);
        spikes::link_feature(map, features, fi, x, y, 0);
    }
}

/// buildTraps from the room's features (Room::from_setup): every hazard resolved, its feature found where parseMap put
/// it (a tile's on its cell, an object's by `obj`, the tracks' in order, the on/off state's by type), the wired ones
/// by the buttons' targets; and TrapRules' wires
pub(crate) fn index(map: &Value, features: &Value, _w: i64) -> Traps {
    // (a multi-layer map's hazards are every layer's: trapslayers.rs)
    if super::layers::layered(map) {
        return layered::index(map, features);
    }
    let grid = grid_of(map);
    let mut tr = Traps::default();
    let Some(feats) = features.as_array() else { return tr };
    if grid.is_empty() {
        return tr;
    }
    tr.z = grid.iter().any(|r| r.contains(&'z'));
    tr.gravity = super::gravity::map_gravity(map) > 0.0;
    let objs = hazard_objects(map);
    let raws = raw_tracks(map, &grid);
    if !has_tile(map, &grid) && objs.is_empty() && raws.is_empty() {
        return tr;
    }
    let (w, h) = map_wh(&grid);
    tr.on = true;
    tr.w = w;
    tr.h = h;
    tr.tracks = raws.iter().enumerate().map(|(i, r)| tracks::resolve_track(r, i)).collect();
    let ride = |tracks: &[Track], o: &Opt| o.track.as_ref().and_then(|id| tracks.iter().position(|t| &t.id == id));
    let tile_feat = |ty: &str, x: i64, y: i64| feats.iter().position(|f| f["type"] == ty && f["x"].as_i64() == Some(x) && f["y"].as_i64() == Some(y) && f["obj"].is_null());
    let laser = |n: usize, b: Base, deg: f64, start: f64| -> Laser {
        let _ = n;
        let o = &b.o;
        let mode = laser_mode(o);
        let on = 1.max(t(o.on.unwrap_or(LASER_ON)));
        let off = 1.max(t(o.off.unwrap_or(LASER_OFF)));
        Laser { mode, on, off, phase: t(o.phase.unwrap_or(0.0)), warn: off.min(t(o.warn.unwrap_or(LASER_WARN))), angle: deg, spin: o.spin.unwrap_or(LASER_SPIN), team: o.team.unwrap_or(0), inv: o.inv, start, len: None, wired: false, sw: false, b }
    };
    let trap = |b: Base, hw: f64, hh: f64| -> Trap {
        let o = &b.o;
        let mode = trap_mode(o);
        let warn = t(o.warn.unwrap_or(if mode == TrapMode::Triggered { TRAP_DELAY } else { TRAP_WARN }));
        Trap { mode, on: 1.max(t(o.on.unwrap_or(TRAP_ON))), off: 0.max(t(o.off.unwrap_or(TRAP_OFF))), phase: t(o.phase.unwrap_or(0.0)), warn, inv: o.inv, hw, hh, wired: false, sw: false, b }
    };
    let saw = |b: Base| -> Saw {
        let o = &b.o;
        Saw { r: o.size.unwrap_or(SAW_SIZE), orbit: if b.track.is_some() { 0.0 } else { o.r.unwrap_or(SAW_R) }, spin: o.spin.unwrap_or(SAW_SPIN), phase: t(o.phase.unwrap_or(0.0)), b }
    };
    // tiles (the ground's only), row by row
    for y in 0..h {
        for x in 0..w {
            let Some(&c) = grid.get(y as usize).and_then(|r| r.get(x as usize)) else { continue };
            if !TRAP_TILE_CHARS.contains(c) || c == '÷' {
                continue;
            }
            let o = tile_opt(map, x, y);
            let (cx, cy, cell) = (x as f64 + 0.5, y as f64 + 0.5, Some(y * w + x));
            match c {
                '¦' => {
                    let deg = (o.dir.unwrap_or(0) * 45) as f64;
                    let (ux, uy) = tracks::unit_of(deg);
                    let b = Base { l: 0, x: cx, y: cy, ux, uy, o, cell, feat: tile_feat("laser", x, y), ..Default::default() };
                    tr.lasers.push(laser(tr.lasers.len(), b, deg, 0.0));
                }
                '¨' => {
                    let b = Base { l: 0, x: cx, y: cy, ux: 1.0, uy: 0.0, o, cell, feat: tile_feat("trap", x, y), ..Default::default() };
                    tr.ptraps.push(trap(b, 0.5, 0.5));
                }
                '¤' => {
                    let track = ride(&tr.tracks, &o);
                    let b = Base { l: 0, x: cx, y: cy, ux: 1.0, uy: 0.0, track, at: o.at.unwrap_or(0.0), rev: o.rev, spd: o.spd, o, cell, ..Default::default() };
                    tr.saws.push(saw(b));
                }
                '¬' => {}
                'z' if shock_set(map, x, y) => {
                    let off = 1.max(t(o.off.unwrap_or(SHOCK_OFF)));
                    tr.shock_at.insert(y * w + x, tr.shocks.len());
                    tr.shocks.push(Shock { l: 0, timed: o.mode.as_deref() == Some("timed"), on: 1.max(t(o.on.unwrap_or(SHOCK_ON))), off, phase: t(o.phase.unwrap_or(0.0)), warn: off.min(t(o.warn.unwrap_or(SHOCK_WARN))), pop: o.pop });
                }
                _ => {}
            }
        }
    }
    // crumbling floor patches (their features came with the tiles)
    for f in feats {
        if f["type"].as_str() != Some("crumble") {
            continue;
        }
        let Some(cells) = f["cells"].as_array() else { continue };
        let o = tile_opt(map, f["x"].as_i64().unwrap_or(0), f["y"].as_i64().unwrap_or(0));
        let off = o.off.unwrap_or(CRUMBLE_OFF);
        let c = Crumble { feat: f["i"].as_u64().unwrap_or(0) as usize, warn: 1.max(t(o.warn.unwrap_or(CRUMBLE_WARN))), off: if off < 0.0 { -1 } else { 1.max(t(off)) }, regrow: t(o.regrow.unwrap_or(CRUMBLE_REGROW)), carrier: o.carrier, brittle: o.brittle, owed: false };
        let n = tr.crumbles.len();
        tr.by_feat.insert(c.feat, (HzKind::Crumble, n));
        for k in cells {
            tr.at.insert(k.as_i64().unwrap_or(0), n);
        }
        tr.crumbles.push(c);
    }
    for (n, l) in tr.lasers.iter().enumerate() {
        if let Some(f) = l.b.feat {
            tr.by_feat.insert(f, (HzKind::Laser, n));
        }
    }
    for (n, p) in tr.ptraps.iter().enumerate() {
        if let Some(f) = p.b.feat {
            tr.by_feat.insert(f, (HzKind::Trap, n));
        }
    }
    // free objects
    for (i, o) in &objs {
        if o.layer != 0 {
            continue;
        }
        let p = Opt::of(&o.params, None);
        let (ux, uy) = tracks::unit_of(o.angle);
        let track = ride(&tr.tracks, &p);
        let feat = feats.iter().position(|f| f["obj"].as_u64() == Some(*i as u64) && f["type"] == o.kind);
        let base = Base { l: 0, x: o.x, y: o.y, ux, uy, track, at: p.at.unwrap_or(0.0), rev: p.rev, spd: p.spd, o: p, feat, cell: None };
        match o.kind {
            "laser" => {
                let n = tr.lasers.len();
                tr.lasers.push(laser(n, base, o.angle, 0.3));
                if let Some(f) = feat {
                    tr.by_feat.insert(f, (HzKind::Laser, n));
                }
            }
            "trap" => {
                let n = tr.ptraps.len();
                tr.ptraps.push(trap(base, o.w.unwrap_or(1.0) / 2.0, o.h.unwrap_or(1.0) / 2.0));
                if let Some(f) = feat {
                    tr.by_feat.insert(f, (HzKind::Trap, n));
                }
            }
            "saw" => tr.saws.push(saw(base)),
            _ => {}
        }
    }
    // crushers, platforms and moving floors (movers_of: the same order)
    tr.movers = movers_of(map, &grid).1;
    // tracks: a feature each, in order
    let track_feats: Vec<usize> = feats.iter().enumerate().filter(|(_, f)| f["type"] == "track").map(|(i, _)| i).collect();
    for (k, rt) in tr.tracks.iter_mut().enumerate() {
        rt.feat = track_feats.get(k).copied();
        if let Some(f) = rt.feat {
            tr.by_feat.insert(f, (HzKind::Track, k));
        }
    }
    // which are wired: a button has them as a target
    let mut wired: Vec<usize> = vec![];
    for f in feats {
        if f["type"] == "button" {
            for t in f["targets"].as_array().into_iter().flatten() {
                if let Some(t) = t.as_u64() {
                    wired.push(t as usize);
                }
            }
        }
    }
    for l in tr.lasers.iter_mut() {
        l.wired = l.b.feat.map_or(false, |f| wired.contains(&f));
    }
    for p in tr.ptraps.iter_mut() {
        p.wired = p.b.feat.map_or(false, |f| wired.contains(&f));
    }
    for rt in tr.tracks.iter_mut() {
        rt.wired = rt.feat.map_or(false, |f| wired.contains(&f));
    }
    // spike blocks and switches (their on/off feature: the 'spikesw' one)
    let need = tr.lasers.iter().any(|l| l.mode == LaserMode::Switch) || tr.ptraps.iter().any(|p| p.mode == TrapMode::Switch);
    let sw_feat = feats.iter().position(|f| f["type"] == "spikesw").map_or(-1, |i| i as i64);
    let opts = |l: i64, x: i64, y: i64| {
        let o = tile_opt(map, x, y);
        spikes::Opt { on: o.on, off: o.off, phase: o.phase, warn: o.warn, mode: o.mode.clone(), inv: o.inv, feat: spikes::block_feat(feats, x, y, l) }
    };
    let mut addf = |_x: i64, _y: i64, _l: i64| sw_feat;
    tr.spk = spikes::build(&[&grid], w, h, &opts, need, &mut addf);
    // (a wired yellow block follows its buttons through its own feature, as a wired laser does)
    for b in tr.spk.iter().flat_map(|s| s.blocks.iter()) {
        if let (spikes::BMode::Wired { .. }, Some(f)) = (&b.mode, b.feat) {
            tr.by_feat.insert(f, (HzKind::Sblock, b.n));
        }
    }
    if tr.spk.is_some() {
        for l in tr.lasers.iter_mut() {
            l.sw = l.mode == LaserMode::Switch;
        }
        for p in tr.ptraps.iter_mut() {
            p.sw = p.mode == TrapMode::Switch;
        }
    }
    // TrapRules: the buttons of each wired feature
    for f in feats {
        if f["type"] != "button" {
            continue;
        }
        let bi = f["i"].as_u64().unwrap_or(0) as usize;
        for t in f["targets"].as_array().into_iter().flatten() {
            let Some(t) = t.as_u64().map(|t| t as usize) else { continue };
            if !tr.by_feat.contains_key(&t) {
                continue;
            }
            match tr.wires.iter_mut().find(|w| w.0 == t) {
                Some(w) => w.1.push(bi),
                None => tr.wires.push((t, vec![bi])),
            }
        }
    }
    // (a still beam's length, once: laserBeam's cache)
    tr.grid = grid;
    for k in 0..tr.lasers.len() {
        let l = &tr.lasers[k];
        if l.mode != LaserMode::Spin && l.b.track.is_none() {
            let (ux, uy) = (l.b.ux, l.b.uy);
            let (x0, y0) = tr.beam_start(k, l.b.x, l.b.y, ux, uy);
            let len = cast_wall(&tr.grid, w, h, x0, y0, ux, uy, crate::room::js_hypot(w as f64, h as f64) + 2.0, l.b.cell.unwrap_or(-1));
            tr.lasers[k].len = Some(len);
        }
    }
    tr
}

/// the solid triangle of each wall corner, in its tile
fn diag_tri(c: char) -> Option<[(f64, f64); 3]> {
    match c {
        '7' => Some([(0.0, 0.0), (1.0, 0.0), (0.0, 1.0)]),
        '9' => Some([(0.0, 0.0), (1.0, 0.0), (1.0, 1.0)]),
        '3' => Some([(1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        '1' => Some([(0.0, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        _ => None,
    }
}
/// where along a ray (x0, y0) + t (dx, dy) it crosses the segment a-b
#[allow(clippy::too_many_arguments)]
fn ray_seg(x0: f64, y0: f64, dx: f64, dy: f64, ax: f64, ay: f64, bx: f64, by: f64) -> Option<f64> {
    let (ex, ey) = (bx - ax, by - ay);
    let den = dx * ey - dy * ex;
    if den.abs() < 1e-12 {
        return None;
    }
    let (qx, qy) = (ax - x0, ay - y0);
    let t = (qx * ey - qy * ex) / den;
    let s = (qx * dy - qy * dx) / den;
    (t >= 0.0 && s >= -1e-9 && s <= 1.0 + 1e-9).then_some(t)
}
/// castWall: how far a ray goes before it meets a wall (solid tiles, corners' slopes, the map's edge), at most max;
/// `skip` a cell it ignores (its own)
#[allow(clippy::too_many_arguments)]
fn cast_wall(grid: &[Vec<char>], w: i64, h: i64, x0: f64, y0: f64, dx: f64, dy: f64, max: f64, skip: i64) -> f64 {
    let (mut cx, mut cy) = (x0.floor() as i64, y0.floor() as i64);
    let sx: i64 = if dx > 0.0 { 1 } else if dx < 0.0 { -1 } else { 0 };
    let sy: i64 = if dy > 0.0 { 1 } else if dy < 0.0 { -1 } else { 0 };
    let tdx = if sx != 0 { (1.0 / dx).abs() } else { f64::INFINITY };
    let tdy = if sy != 0 { (1.0 / dy).abs() } else { f64::INFINITY };
    let mut tx = if sx > 0 { (cx as f64 + 1.0 - x0) * tdx } else if sx < 0 { (x0 - cx as f64) * tdx } else { f64::INFINITY };
    let mut ty = if sy > 0 { (cy as f64 + 1.0 - y0) * tdy } else if sy < 0 { (y0 - cy as f64) * tdy } else { f64::INFINITY };
    let mut t0 = 0.0f64;
    for _ in 0..8192 {
        if cx < 0 || cy < 0 || cx >= w || cy >= h {
            return t0.min(max);
        }
        if cy * w + cx != skip {
            let c = grid.get(cy as usize).and_then(|r| r.get(cx as usize)).copied();
            // (map.ts isSolidChar: a missing cell is wall)
            if c.map_or(true, crate::mapgrid::is_solid) {
                return t0.min(max);
            }
            if let Some(tri) = c.and_then(diag_tri) {
                let mut best = f64::INFINITY;
                for i in 0..3 {
                    let (ax, ay) = (cx as f64 + tri[i].0, cy as f64 + tri[i].1);
                    let (bx, by) = (cx as f64 + tri[(i + 1) % 3].0, cy as f64 + tri[(i + 1) % 3].1);
                    if let Some(th) = ray_seg(x0, y0, dx, dy, ax, ay, bx, by) {
                        if th >= t0 - 1e-9 && th < best {
                            best = th;
                        }
                    }
                }
                if best < f64::INFINITY {
                    return best.min(max);
                }
            }
        }
        let tn = tx.min(ty);
        if tn >= max {
            return max;
        }
        if tx < ty {
            cx += sx;
            t0 = tx;
            tx += tdx;
        } else {
            cy += sy;
            t0 = ty;
            ty += tdy;
        }
    }
    max
}
/// segDist2: the squared distance from a point to the segment a-b
fn seg_dist2(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (ex, ey) = (bx - ax, by - ay);
    let l2 = ex * ex + ey * ey;
    let k = if l2 > 0.0 { 0f64.max(1f64.min(((px - ax) * ex + (py - ay) * ey) / l2)) } else { 0.0 };
    let (qx, qy) = (ax + ex * k - px, ay + ey * k - py);
    qx * qx + qy * qy
}
/// local: a point in a box's frame (a along u, b across)
fn local(x: f64, y: f64, ux: f64, uy: f64, px: f64, py: f64) -> (f64, f64) {
    let (dx, dy) = (px - x, py - y);
    (dx * ux + dy * uy, -dx * uy + dy * ux)
}

/// a ball as the hazards see it (BallQ)
#[derive(Clone, Copy)]
pub struct BallQ {
    pub x: f64,
    pub y: f64,
    pub r: f64,
    pub team: u8,
    pub carrier: bool,
}
/// what trapHit found: the cause, and the shape to find the first touch with
pub enum Hit {
    Seg(f64, f64, f64, f64, f64),
    Block(f64, f64, f64),
    Circle(f64, f64, f64),
    OnTrap(usize, f64),
    Shock(usize),
    None,
}

impl Traps {
    /// the movers' bodies from the room's book (shapes of sub 'mover', in the order made: buildTrapWorld's, each solid
    /// mover's in turn), each body's cached place its pose for tick 0 in doubles (B3Body keeps createBody's position)
    pub(crate) fn place_movers(&mut self, sim: &mut crate::sim::Sim, js: &Value) {
        if self.movers.is_empty() {
            return;
        }
        let mut hs: Vec<i32> = vec![];
        for s in js["shapes"].as_array().into_iter().flatten() {
            if s["sub"].as_str() == Some("mover") {
                let b = s["body"].as_i64().unwrap_or(-1) as i32;
                if !hs.contains(&b) {
                    hs.push(b);
                }
            }
        }
        let mut k = 0;
        self.mover_bodies = vec![None; self.movers.len()];
        for i in 0..self.movers.len() {
            if !self.movers[i].solid {
                continue;
            }
            let Some(&h) = hs.get(k) else { panic!("a mover without its body") };
            k += 1;
            self.mover_bodies[i] = Some(h);
            let (x, y) = mover_at(&self.tracks, &self.movers[i], 0.0, None);
            let b = &mut sim.bodies[h as usize];
            b.px = x;
            b.py = y;
            b.angle = 0.0;
            b.vx = 0.0;
            b.vy = 0.0;
            b.w = 0.0;
        }
    }
    /// a mover's middle at a tick, with its track's state
    pub(crate) fn mover_pose(&self, i: usize, tk: f64, feats: &[Feat]) -> (f64, f64) {
        let m = &self.movers[i];
        let st = m.b.track.and_then(|k| self.track_st(feats, k));
        mover_at(&self.tracks, m, tk, st)
    }
    /// wallDepth: how deep a ball is in the solid tiles round it (the map's edge counts)
    fn wall_depth(&self, l: i64, x: f64, y: f64, r: f64) -> f64 {
        let grid = self.grid_l(l);
        let mut best = 0f64;
        for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                let c = if cx < 0 || cy < 0 { None } else { grid.get(cy as usize).and_then(|row| row.get(cx as usize)).copied() };
                if !c.map_or(true, crate::mapgrid::is_solid) {
                    continue;
                }
                best = best.max(tracks::circle_box_depth(x - cx as f64 - 0.5, y - cy as f64 - 0.5, 0.5, 0.5, r));
            }
        }
        best
    }
    /// the grid of layer l (a multi-layer map's view, layerView; the map's own on a map with one)
    fn grid_l(&self, l: i64) -> &[Vec<char>] {
        match self.grids.get(l as usize) {
            Some(g) if l > 0 => g,
            _ => &self.grid,
        }
    }
    /// a feature's state (s, u) as the room has it
    fn st(feats: &[Feat], i: usize) -> Option<(u32, u32)> {
        feats.get(i).map(|f| (f.s, f.u))
    }
    fn track_st(&self, feats: &[Feat], k: usize) -> Option<(u32, u32)> {
        self.tracks[k].feat.and_then(|f| Self::st(feats, f))
    }
    /// posOf: where a hazard riding a track is at a tick (else its own point)
    fn pos_of(&self, b: &Base, tk: f64, feats: &[Feat]) -> (f64, f64) {
        match b.track {
            None => (b.x, b.y),
            Some(k) => tracks::rider_at(&self.tracks[k], b.at, tk, self.track_st(feats, k), b.rev, b.spd),
        }
    }
    /// laserStage: 0 off, 1 flickering (safe), 2 on
    pub fn laser_stage(&self, n: usize, tk: f64, feats: &[Feat]) -> u8 {
        let l = &self.lasers[n];
        match l.mode {
            LaserMode::Timed => {
                let cyc = (l.on + l.off) as f64;
                let k = md(tk + l.phase as f64, cyc);
                if k < l.on as f64 { 2 } else if k >= cyc - l.warn as f64 { 1 } else { 0 }
            }
            LaserMode::Wired => {
                let s = if l.wired { l.b.feat.and_then(|f| Self::st(feats, f)) } else { None };
                let held = s.map_or(false, |s| s.0 == 1);
                if if l.inv { !held } else { held } {
                    return 0;
                }
                if s.map_or(false, |s| s.1 > 0 && tk - (s.1 as f64) < l.warn as f64) { 1 } else { 2 }
            }
            LaserMode::Switch => {
                let Some(sys) = self.spk.as_ref().filter(|_| l.sw) else { return 2 };
                let (out, since) = spikes::spike_color(sys, tk, Self::sw_st(sys, feats));
                let s = spikes::color_stage(l.b.o.col.unwrap_or(1), l.warn as f64, out, since, tk);
                if s == 2 { 2 } else if s == 1 { 1 } else { 0 }
            }
            _ => 2,
        }
    }
    fn sw_st(sys: &SpikeSys, feats: &[Feat]) -> Option<(u32, u32)> {
        if sys.feat >= 0 { Self::st(feats, sys.feat as usize) } else { None }
    }
    /// laserDir: a spinning one turns
    fn laser_dir(&self, n: usize, tk: f64) -> (f64, f64) {
        let l = &self.lasers[n];
        if l.mode != LaserMode::Spin {
            return (l.b.ux, l.b.uy);
        }
        tracks::unit_of(md(l.angle + (l.spin * tk) / 60.0, 360.0))
    }
    /// where a beam leaves its emitter: a tile's from its edge (its corner, at a diagonal), just into the next cell
    fn beam_start(&self, n: usize, px: f64, py: f64, ux: f64, uy: f64) -> (f64, f64) {
        let l = &self.lasers[n];
        let out = if l.b.cell.is_some() { 0.5 / ux.abs().max(uy.abs()) + 1e-4 } else { l.start };
        (px + ux * out, py + uy * out)
    }
    /// laserBeam: from its emitter to the first wall
    pub fn laser_beam(&self, n: usize, tk: f64, feats: &[Feat]) -> (f64, f64, f64, f64) {
        let (ux, uy) = self.laser_dir(n, tk);
        let l = &self.lasers[n];
        let (px, py) = self.pos_of(&l.b, tk, feats);
        let (x0, y0) = self.beam_start(n, px, py, ux, uy);
        if let Some(len) = l.len {
            return (x0, y0, x0 + ux * len, y0 + uy * len);
        }
        let max = if l.mode == LaserMode::Spin { SPIN_REACH } else { crate::room::js_hypot(self.w as f64, self.h as f64) + 2.0 };
        let len = cast_wall(self.grid_l(l.b.l), self.w, self.h, x0, y0, ux, uy, max, l.b.cell.unwrap_or(-1));
        (x0, y0, x0 + ux * len, y0 + uy * len)
    }
    /// trapStage: 0 down (safe), 1 peeking (safe), 2 up (pops), 3 going down (safe)
    pub fn trap_stage(&self, n: usize, tk: f64, feats: &[Feat]) -> u8 {
        let p = &self.ptraps[n];
        let (on, off, warn) = (p.on as f64, p.off as f64, p.warn as f64);
        if p.mode == TrapMode::Timed {
            let cyc = off + warn + on + TRAP_RETRACT;
            let k = md(tk + p.phase as f64, cyc);
            return if k < off { 0 } else if k < off + warn { 1 } else if k < off + warn + on { 2 } else { 3 };
        }
        if p.mode == TrapMode::Switch {
            let Some(sys) = self.spk.as_ref().filter(|_| p.sw) else { return 0 };
            let (out, since) = spikes::spike_color(sys, tk, Self::sw_st(sys, feats));
            let d = tk - since;
            if p.b.o.col.unwrap_or(1) == out {
                return if d < warn { 1 } else { 2 };
            }
            return if d < TRAP_RETRACT { 3 } else { 0 };
        }
        let s = p.b.feat.and_then(|f| Self::st(feats, f));
        if p.mode == TrapMode::Triggered {
            let Some(s) = s.filter(|s| s.0 != 0) else { return 0 };
            let d = tk - s.1 as f64;
            return if d < 0.0 { 0 } else if d < warn { 1 } else if d < warn + on { 2 } else if d < warn + on + TRAP_RETRACT { 3 } else { 0 };
        }
        // (wired: up while the button's held; inv: down while it's held)
        let held = p.wired && s.map_or(false, |s| s.0 == 1);
        let up = if p.inv { !held } else { held };
        let d = match s {
            Some(s) if s.1 > 0 => tk - s.1 as f64,
            _ => f64::INFINITY,
        };
        if up {
            return if d < warn { 1 } else { 2 };
        }
        if d < TRAP_RETRACT { 3 } else { 0 }
    }
    /// trapReady: can a triggered trap be set off now?
    fn trap_ready(&self, n: usize, tk: f64, feats: &[Feat]) -> bool {
        let p = &self.ptraps[n];
        let Some(f) = p.b.feat.filter(|_| p.mode == TrapMode::Triggered) else { return false };
        match Self::st(feats, f) {
            Some(s) if s.0 != 0 => tk - s.1 as f64 >= p.warn as f64 + p.on as f64 + TRAP_RETRACT + TRAP_REARM,
            _ => true,
        }
    }
    /// shockStage: 0 off, 1 charging up (safe), 2 on; a timed one starts on
    pub fn shock_stage(&self, n: usize, tk: f64) -> u8 {
        let s = &self.shocks[n];
        if !s.timed {
            return 2;
        }
        let cyc = (s.on + s.off) as f64;
        let k = md(tk + s.phase as f64, cyc);
        if k < s.on as f64 { 2 } else if k >= cyc - s.warn as f64 { 1 } else { 0 }
    }
    /// shockUnder: the shock floor with settings under a point, if any
    pub fn shock_under(&self, l: i64, x: f64, y: f64) -> Option<usize> {
        if self.shocks.is_empty() {
            return None;
        }
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        if cx < 0 || cy < 0 || cx >= self.w || cy >= self.h {
            return None;
        }
        self.shock_at.get(&(l * self.w * self.h + cy * self.w + cx)).copied()
    }
    /// sawAt: a saw's middle at a tick
    pub fn saw_at(&self, n: usize, tk: f64, feats: &[Feat]) -> (f64, f64) {
        let s = &self.saws[n];
        if s.b.track.is_some() {
            return self.pos_of(&s.b, tk, feats);
        }
        if !(s.orbit > 0.0) {
            return (s.b.x, s.b.y);
        }
        let (cx, cy) = tracks::unit_of(md((s.spin * (tk + s.phase as f64)) / 60.0, 360.0));
        (s.b.x + cx * s.orbit, s.b.y + cy * s.orbit)
    }
    fn on_trap(&self, n: usize, tk: f64, feats: &[Feat], px: f64, py: f64, r: f64) -> bool {
        let p = &self.ptraps[n];
        let (x, y) = self.pos_of(&p.b, tk, feats);
        let (a, c) = local(x, y, p.b.ux, p.b.uy, px, py);
        tracks::circle_box_depth(a, c, p.hw - TRAP_INSET, p.hh - TRAP_INSET, r) > TRAP_DEEP
    }
    fn centre_on(&self, n: usize, tk: f64, feats: &[Feat], px: f64, py: f64) -> bool {
        let p = &self.ptraps[n];
        let (x, y) = self.pos_of(&p.b, tk, feats);
        let (a, c) = local(x, y, p.b.ux, p.b.uy, px, py);
        a.abs() <= p.hw && c.abs() <= p.hh
    }
    /// crumbleStage: 0 whole, 1 cracked, 2 broken, 3 growing back
    pub fn crumble_stage_at(&self, n: usize, tk: f64, feats: &[Feat]) -> u8 {
        let c = &self.crumbles[n];
        let f = &feats[c.feat];
        if f.s == 0 {
            return 0;
        }
        let d = tk - f.u as f64;
        let (warn, off, regrow) = (c.warn as f64, c.off as f64, c.regrow as f64);
        if d < 0.0 {
            0
        } else if d < warn {
            1
        } else if c.off < 0 || d < warn + off {
            2
        } else if d < warn + off + regrow {
            3
        } else {
            0
        }
    }
    /// trapHit: what pops this ball at tick t, if anything (top-down: the movers aren't built)
    pub fn trap_hit(&self, tk: f64, feats: &[Feat], b: BallQ) -> Option<(&'static str, Hit)> {
        self.trap_hit_on(tk, feats, b, 0)
    }
    /// trapHit for a ball on layer bl (BallQ.l: a multi-layer map's floor), only that layer's hazards
    pub fn trap_hit_on(&self, tk: f64, feats: &[Feat], b: BallQ, bl: i64) -> Option<(&'static str, Hit)> {
        // (squeezed into a crusher or a platform, or pressed by one into a wall)
        for i in 0..self.movers.len() {
            let m = &self.movers[i];
            if !m.solid || m.b.l != bl {
                continue;
            }
            let (x, y) = self.mover_pose(i, tk, feats);
            let (a, c) = local(x, y, m.b.ux, m.b.uy, b.x, b.y);
            let d = tracks::circle_box_depth(a, c, m.hw, m.hh, b.r);
            if d > tracks::CRUSH_DEPTH || (d > 0.02 && d + self.wall_depth(bl, b.x, b.y, b.r) > tracks::CRUSH_DEPTH) {
                return Some(("crush", Hit::None));
            }
        }
        for n in 0..self.lasers.len() {
            let l = &self.lasers[n];
            if l.b.l != bl || (l.team != 0 && l.team == b.team) || self.laser_stage(n, tk, feats) != 2 {
                continue;
            }
            let (x0, y0, x1, y1) = self.laser_beam(n, tk, feats);
            let rr = (b.r + LASER_HIT) * (b.r + LASER_HIT);
            if seg_dist2(b.x, b.y, x0, y0, x1, y1) < rr {
                return Some(("laser", Hit::Seg(x0, y0, x1, y1, rr)));
            }
        }
        if let Some(sys) = self.spk.as_ref().filter(|s| !s.blocks.is_empty()) {
            if let Some((k, _)) = spikes::block_hit(sys, tk, Self::sw_st(sys, feats), &|k| Self::st(feats, k), b.x, b.y, b.r, bl) {
                let bl = &sys.blocks[k];
                return Some(("spike", Hit::Block(bl.x as f64, bl.y as f64, (b.r + spikes::SPIKE_HIT) * (b.r + spikes::SPIKE_HIT))));
            }
        }
        for n in 0..self.saws.len() {
            if self.saws[n].b.l != bl {
                continue;
            }
            let (x, y) = self.saw_at(n, tk, feats);
            let rr = (b.r + self.saws[n].r - SAW_GRACE) * (b.r + self.saws[n].r - SAW_GRACE);
            if (b.x - x) * (b.x - x) + (b.y - y) * (b.y - y) < rr {
                return Some(("saw", Hit::Circle(x, y, rr)));
            }
        }
        for n in 0..self.ptraps.len() {
            if self.ptraps[n].b.l != bl || self.trap_stage(n, tk, feats) != 2 || !self.on_trap(n, tk, feats, b.x, b.y, b.r) {
                continue;
            }
            return Some(("trap", Hit::OnTrap(n, b.r)));
        }
        if let Some(k) = self.shock_under(bl, b.x, b.y) {
            if self.shocks[k].pop && self.shock_stage(k, tk) == 2 {
                return Some(("shock", Hit::Shock(k)));
            }
        }
        if !self.gravity && !self.crumbles.is_empty() {
            let (cx, cy) = (b.x.floor() as i64, b.y.floor() as i64);
            if cx >= 0 && cy >= 0 && cx < self.w {
                if let Some(&k) = self.at.get(&(bl * self.w * self.h + cy * self.w + cx)) {
                    if self.crumble_stage_at(k, tk, feats) >= 2 {
                        return Some(("fall", Hit::None));
                    }
                }
            }
        }
        None
    }
    /// the touch test of a hit at another point of the ball's path (firstTouch's)
    pub fn hit_test(&self, h: &Hit, tk: f64, feats: &[Feat], px: f64, py: f64) -> bool {
        match *h {
            Hit::Seg(x0, y0, x1, y1, rr) => seg_dist2(px, py, x0, y0, x1, y1) < rr,
            Hit::Block(bx, by, rr) => {
                let dx = (bx - px).max(0.0).max(px - bx - 1.0);
                let dy = (by - py).max(0.0).max(py - by - 1.0);
                dx * dx + dy * dy < rr
            }
            Hit::Circle(x, y, rr) => (px - x) * (px - x) + (py - y) * (py - y) < rr,
            Hit::OnTrap(n, r) => self.on_trap(n, tk, feats, px, py, r),
            Hit::Shock(k) => self.shock_under(self.shocks[k].l, px, py) == Some(k),
            Hit::None => false,
        }
    }
    /// trapSteps: the features this ball sets off at tick t (triggered traps its centre is on, the crumbling patch under
    /// its centre), ready ones only
    /// (bl: the ball's layer, BallQ.l: that layer's traps and crumbling floor)
    pub fn trap_steps(&self, tk: f64, feats: &[Feat], b: BallQ, bl: i64) -> Vec<usize> {
        let mut out = vec![];
        for n in 0..self.ptraps.len() {
            let p = &self.ptraps[n];
            let Some(f) = p.b.feat else { continue };
            if p.mode != TrapMode::Triggered || p.b.l != bl || !self.trap_ready(n, tk, feats) || !self.centre_on(n, tk, feats, b.x, b.y) {
                continue;
            }
            out.push(f);
        }
        if self.crumbles.is_empty() {
            return out;
        }
        let (w, base) = (self.w, bl * self.w * self.h);
        let mut look = |cx: i64, cy: i64, out: &mut Vec<usize>| {
            if cx < 0 || cy < 0 || cx >= w || cy >= self.h {
                return;
            }
            let Some(&k) = self.at.get(&(base + cy * w + cx)) else { return };
            let c = &self.crumbles[k];
            if (c.carrier && !b.carrier) || self.crumble_stage_at(k, tk, feats) != 0 || out.contains(&c.feat) {
                return;
            }
            // (set off later than this tick: a replay of an earlier tick doesn't set it off again)
            let s0 = &feats[c.feat];
            if s0.s != 0 && tk < s0.u as f64 {
                return;
            }
            if self.gravity {
                let (fx, fy) = (cx as f64, cy as f64);
                let nx = fx.max(b.x.min(fx + 1.0));
                let ny = fy.max(b.y.min(fy + 1.0));
                if b.y >= fy || (b.x - nx) * (b.x - nx) + (b.y - ny) * (b.y - ny) > (b.r + 0.06) * (b.r + 0.06) {
                    return;
                }
                // (a brittle platform: its top only, the touch within 45 degrees of straight down, so a ball by its side
                // or dropping past its edge through the next tile's hole never sets it off: grav-brittle)
                if c.brittle && fy - b.y < (b.x - nx).abs() {
                    return;
                }
            }
            out.push(c.feat);
        };
        if self.gravity {
            let (cx, cy) = (b.x.floor() as i64, (b.y + b.r + 0.03).floor() as i64);
            for x in cx - 1..=cx + 1 {
                look(x, cy, &mut out);
            }
        } else {
            look(b.x.floor() as i64, b.y.floor() as i64, &mut out);
        }
        out
    }
}

impl FeatKind {
    /// TRAP_FEATS: the hazards' feature types (the room keeps their state itself: no cool-down)
    pub(crate) fn hazard(self) -> bool {
        matches!(self, FeatKind::Crumble | FeatKind::Laser | FeatKind::Trap | FeatKind::Track | FeatKind::Spikesw | FeatKind::Sblock)
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// crumbleStage: 0 whole, 1 cracked, 2 broken, 3 growing back
    pub(crate) fn crumble_stage(&self, n: usize, now: u32) -> u8 {
        self.traps.crumble_stage_at(n, now as f64, &self.feats)
    }
    /// trapFeatInit: the state a hazard's feature starts a game in (a wired track that stops while held: running)
    pub(crate) fn trap_feat_init(&self, fi: usize) -> (u32, u32) {
        match self.traps.by_feat.get(&fi) {
            Some(&(HzKind::Track, k)) => {
                let rt = &self.traps.tracks[k];
                ((rt.wired && rt.stop) as u32, 0)
            }
            _ => (0, 0),
        }
    }
    /// TrapRules.tick, after the step and the buttons: wired hazards follow their buttons, then each ball (in the
    /// room's order) presses spike switches, sets off what it rolls onto and pops on what pops it
    pub(crate) fn traps_tick(&mut self) {
        if !self.traps.on {
            return;
        }
        let t = self.tick;
        for k in 0..self.traps.wires.len() {
            let (fi, held) = {
                let (fi, ref buttons) = self.traps.wires[k];
                (fi, buttons.iter().any(|&b| self.feats.get(b).map_or(false, |f| f.s == 1)))
            };
            let cur = (self.feats[fi].s, self.feats[fi].u);
            match self.traps.by_feat.get(&fi).copied() {
                Some((HzKind::Track, n)) => {
                    let rt = &self.traps.tracks[n];
                    let run = if rt.stop { !held } else { held };
                    if tracks::track_running(rt, Some(cur)) != run {
                        let (s, u) = tracks::track_switch(rt, t, Some(cur), run);
                        self.set_feat(fi, s, u);
                    }
                }
                Some((HzKind::Laser, _)) | Some((HzKind::Trap, _)) | Some((HzKind::Sblock, _)) => {
                    let s = held as u32;
                    if cur.0 != s {
                        self.set_feat(fi, s, t);
                    }
                }
                _ => {}
            }
        }
        // (a gravity map the same: trap_steps sets off a crumbling patch a ball stands on top of, and trap_hit pops on
        // every hazard but a broken floor, which is a hole to drop through)
        let spk_any = self.traps.spk.as_ref().map_or(false, |s| !s.switches.is_empty() || !s.blocks.is_empty());
        let tk = t as f64;
        for i in 0..self.players.len() {
            if spk_any && self.spike_rules(i, t) {
                continue;
            }
            let h = self.players[i].h;
            // (in a cannon nothing on the floor reaches it, trapRules.ts: cannon.rs)
            if !self.players[i].alive || h < 0 || self.flying(i) || self.in_cannon(i) {
                continue;
            }
            let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
            let b = BallQ { x, y, r: self.radius_of(i), team: self.players[i].team, carrier: self.players[i].carrying >= 0 };
            // (its floor's hazards only: floorOfBody, the ground on a map with one)
            let bl = self.floor_of(i) as i64;
            for fi in self.traps.trap_steps(tk, &self.feats, b, bl) {
                self.set_feat(fi, 1, t);
            }
            let Some((cause, hit)) = self.traps.trap_hit_on(tk, &self.feats, b, bl) else { continue };
            let at = match hit {
                Hit::None => None,
                ref h => {
                    let (x0, y0) = (self.players[i].ppx, self.players[i].ppy);
                    let (tr, feats) = (&self.traps, &self.feats);
                    Some(first_touch(x0, y0, x, y, |a, c| tr.hit_test(h, tk, feats, a, c)))
                }
            };
            // (a mode that runs its own saws, as it does spikes: Dungeon's, dungeon.rs)
            if cause == "saw" && self.dg_own_hazards() {
                continue;
            }
            self.pop(i, None, cause, at);
        }
    }
    /// TrapRules.spikes: the spike switches this ball presses, and (in the air, which trapHit leaves out) the spike
    /// blocks that pop it; true: popped
    fn spike_rules(&mut self, i: usize, t: u32) -> bool {
        let h = self.players[i].h;
        if !self.players[i].alive || h < 0 || self.in_cannon(i) {
            self.players[i].hz.sw_on = 0;
            return false;
        }
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let r = self.radius_of(i);
        let air = self.flying(i);
        let fl = self.floor_of(i) as i64;
        let dy = y - self.players[i].ppy;
        let (vx, vy) = (self.players[i].pvx, self.players[i].pvy);
        let sys = self.traps.spk.as_ref().unwrap();
        if sys.pressable {
            let gravity = self.traps.gravity;
            let on = sys.switches.iter().find(|s| s.l == fl && spikes::switch_touch(s, gravity, x, y, r, air, dy, vx, vy)).map_or(-1, |s| s.n as i32);
            let was = self.players[i].hz.sw_on - 1;
            self.players[i].hz.sw_on = on + 1;
            if on >= 0 && on != was {
                let f = sys.feat as usize;
                let cur = (self.feats[f].s, self.feats[f].u);
                if cur.1 == 0 || t - cur.1 >= spikes::SW_REST {
                    self.set_feat(f, spikes::swapped_by(cur.0, on as usize), t);
                }
            }
        }
        let sys = self.traps.spk.as_ref().unwrap();
        if !air || sys.blocks.is_empty() {
            return false;
        }
        let feats = &self.feats;
        if spikes::block_hit(sys, t as f64, Traps::sw_st(sys, feats), &|k| Traps::st(feats, k), x, y, r, fl).is_none() {
            return false;
        }
        self.pop(i, None, "spike", None);
        true
    }
    /// physics.ts powerTicks' shock floor, after the step: a ball rolling on a shock floor ('z': a plain one, or one with
    /// settings while it's on and doesn't pop) is paralyzed unless it was on one too recently (it has to be off for
    /// shockRearm ticks first); in the air the rearm counts down
    pub(crate) fn shock_tick(&mut self) {
        for i in 0..self.players.len() {
            let h = self.players[i].h;
            if !self.players[i].alive || h < 0 {
                continue;
            }
            // (physics.ts airborne: in the air's collision group; in an arena with a ceiling a ball off the floor stays out
            // of it, so a shock floor under one riding the walls or flying still paralyzes, as on the Node room)
            if self.airborne(i) {
                if self.players[i].hz.lock > 0 {
                    self.players[i].hz.lock -= 1;
                }
                continue;
            }
            let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
            let (cx, cy) = (x.floor(), y.floor());
            // (the tile on the ball's own floor, layerView)
            let fl = self.floor_of(i);
            let z = cx >= 0.0 && cy >= 0.0 && self.grid_on(fl).get(cy as usize).and_then(|r| r.get(cx as usize)) == Some(&'z');
            let sh = if z { self.traps.shock_under(fl as i64, x, y) } else { None };
            let p = &mut self.players[i];
            if z && sh.map_or(true, |k| !self.traps.shocks[k].pop && self.traps.shock_stage(k, self.tick as f64) == 2) {
                if p.hz.lock == 0 {
                    p.stun = p.stun.max(SHOCK_STUN);
                }
                p.hz.lock = SHOCK_REARM;
            } else if p.hz.lock > 0 {
                p.hz.lock -= 1;
            }
        }
    }
    /// trapWorld.ts trapsBefore on a gravity map: each patch's body solid while it stands, at the tick the step ends at
    pub(crate) fn traps_before(&mut self) {
        if !self.traps.movers.is_empty() && !self.traps.gravity {
            self.movers_before();
        }
        if !self.traps.gravity {
            return;
        }
        let t = self.tick;
        for n in 0..self.traps.bodies.len() {
            let stage = self.crumble_stage(n, t);
            let mut solid = !matches!(stage, 2 | 3);
            let h = self.traps.bodies[n];
            // (a brittle platform set off and due back, its crack and its time gone over: only into a clear space,
            // grav-brittle)
            // (a reset owed, brittle_reset: whole the first tick nothing is in the space, never round a ball)
            if self.traps.crumbles.get(n).is_some_and(|c| c.owed) {
                let fi = self.traps.crumbles[n].feat;
                if self.feats[fi].s == 0 {
                    self.traps.crumbles[n].owed = false;
                } else if self.brittle_blocked(h) {
                    solid = false;
                } else {
                    self.traps.crumbles[n].owed = false;
                    self.set_feat(fi, 0, 0);
                    solid = true;
                }
            } else if stage == 0 && self.traps.crumbles.get(n).is_some_and(|c| c.brittle) && self.feats[self.traps.crumbles[n].feat].s != 0 {
                solid = self.brittle_back(n, h);
            }
            self.sim.set_active(h, solid);
        }
        // (and the movers, a platform carrying who stands on it: gravmovers.rs)
        if !self.traps.movers.is_empty() {
            self.grav_movers_before();
        }
    }
    /// trapWorld.ts trapsBefore's movers, top-down: each solid one's body placed at its pose for the tick before with
    /// the speed that takes it to this tick's (driveKinematic); a moving floor that moves carries the balls on it (all
    /// of a ball well inside it, less over its edge), the world's balls newest first, none up in the air
    fn movers_before(&mut self) {
        let t = self.tick as f64;
        let mut balls: Option<Vec<usize>> = None;
        for i in 0..self.traps.movers.len() {
            let (x0, y0) = self.traps.mover_pose(i, t - 1.0, &self.feats);
            let (x1, y1) = self.traps.mover_pose(i, t, &self.feats);
            if let Some(h) = self.traps.mover_bodies.get(i).copied().flatten() {
                self.sim.set_transform(h, x0, y0, 0.0);
                self.sim.set_velocity(h, (x1 - x0) / crate::sim::DT, (y1 - y0) / crate::sim::DT);
                self.sim.set_angular_velocity(h, 0.0);
            }
            let (dx, dy) = (x1 - x0, y1 - y0);
            if dx == 0.0 && dy == 0.0 {
                continue;
            }
            let m = &self.traps.movers[i];
            if m.kind != MoverKind::Mfloor {
                continue;
            }
            let (ux, uy, hw, hh, ml) = (m.b.ux, m.b.uy, m.hw, m.hh, m.b.l);
            let list = balls.get_or_insert_with(|| {
                let mut v: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].alive && self.players[k].h >= 0).collect();
                v.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
                v
            }).clone();
            for k in list {
                // (rideless: in the air's collision group (physics.ts airborne: in an arena with a ceiling a ball riding the
                // walls is never in it, so a moving floor carries it) or a cannon; or on another floor)
                if self.airborne(k) || self.j3_takeoff(k) || self.in_cannon(k) || self.floor_of(k) as i64 != ml {
                    continue;
                }
                let h = self.players[k].h;
                let (px, py, ang) = (self.sim.body(h).px, self.sim.body(h).py, self.sim.body(h).angle);
                let (a, c) = local(x0, y0, ux, uy, px, py);
                let ka = 1f64.min(0f64.max((hw - a.abs()) / FLOOR_EDGE + 0.5));
                let kc = 1f64.min(0f64.max((hh - c.abs()) / FLOOR_EDGE + 0.5));
                let kk = ka * kc;
                if kk <= 0.0 {
                    continue;
                }
                self.sim.set_transform(h, px + dx * kk, py + dy * kk, ang);
            }
        }
    }
    /// TrapRules.smash (a Ground Pound landing): the crumbling floor under the ball breaks at once, set off as long ago as
    /// its crack lasts (l: the ball's floor, that layer's patches: `base = l * w * h`)
    pub(crate) fn crumble_smash(&mut self, x: f64, y: f64, r: f64, l: i64) {
        if self.traps.crumbles.is_empty() {
            return;
        }
        let t = self.tick;
        let (w, hh) = (self.w as i64, self.h as i64);
        let base = l * w * hh;
        let (cy, cx) = ((y + r + 0.08).floor() as i64, x.floor() as i64);
        for xx in cx - 1..=cx + 1 {
            if xx < 0 || cy < 0 || xx >= w || cy >= hh {
                continue;
            }
            let Some(&n) = self.traps.at.get(&(base + cy * w + xx)) else { continue };
            if (x - (xx as f64 + 0.5)).abs() > 0.5 + r {
                continue;
            }
            if self.crumble_stage(n, t) >= 2 {
                continue;
            }
            let (fi, warn) = (self.traps.crumbles[n].feat, self.traps.crumbles[n].warn);
            self.set_feat(fi, 1, (t as i64 - warn) as u32);
        }
    }
    /// a brittle platform set off and due back (stage 0 again): back, its feature whole and ready, when nothing dynamic
    /// is in the slab's way (a body overlapping it by more than 0.02); else it waits, gone for up to BRITTLE_WAIT ticks
    /// more (its set-off tick moved on, so the page, a joiner and the predictor read the same stage), and is asked again
    fn brittle_back(&mut self, n: usize, h: i32) -> bool {
        let (fi, warn, off, regrow) = { let c = &self.traps.crumbles[n]; (c.feat, c.warn, c.off, c.regrow) };
        let t = self.tick as i64;
        // (never back; or set off later than this tick, a replay's: as it stands)
        if off < 0 || t < self.feats[fi].u as i64 {
            return off >= 0;
        }
        if self.brittle_blocked(h) {
            let wait = BRITTLE_WAIT.min(off + regrow);
            self.set_feat(fi, 1, (t - (warn + off + regrow) + wait).max(0) as u32);
            return false;
        }
        self.set_feat(fi, 0, 0);
        true
    }
    /// something dynamic in play inside a brittle platform's slab (its shapes' boxes, the slab's whole rows)
    fn brittle_blocked(&self, h: i32) -> bool {
        let boxes: Vec<(f64, f64, f64, f64)> = self.sim.shapes.iter().flatten().filter(|s| s.body == h).filter_map(|s| s.poly.as_ref()).map(|p| {
            let (mut x0, mut y0, mut x1, mut y1) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            for q in p {
                (x0, y0, x1, y1) = (x0.min(q.0), y0.min(q.1), x1.max(q.0), y1.max(q.1));
            }
            (x0, y0, x1, y1)
        }).collect();
        for b in self.sim.bodies.iter().filter(|b| b.dynamic && b.active) {
            let r = self.sim.shapes.iter().flatten().find(|s| s.body == b.h).map_or(0.5, |s| if s.circle { s.radius } else { 0.5 });
            for &(x0, y0, x1, y1) in &boxes {
                let (nx, ny) = (b.px.clamp(x0, x1), b.py.clamp(y0, y1));
                let (dx, dy) = (b.px - nx, b.py - ny);
                if dx * dx + dy * dy < (r - 0.02) * (r - 0.02) {
                    return true;
                }
            }
        }
        false
    }
    /// every brittle platform whole and ready (a round's start, a run started over with only its team on the field); a
    /// slab that is gone with something in its space keeps the clear-space rule: it is owed, whole the first tick its
    /// space is clear (traps_before), never round a ball
    pub(crate) fn brittle_reset(&mut self) {
        let t = self.tick;
        for n in 0..self.traps.crumbles.len() {
            if !self.traps.crumbles[n].brittle {
                continue;
            }
            let fi = self.traps.crumbles[n].feat;
            // (gone: set off and past its crack, or due back and waiting; a cracking slab is still solid)
            let gone = self.feats[fi].s != 0 && self.crumble_stage(n, t) != 1;
            let h = self.traps.bodies.get(n).copied();
            if gone && self.traps.gravity && h.is_some_and(|h| self.brittle_blocked(h)) {
                self.traps.crumbles[n].owed = true;
            } else {
                self.traps.crumbles[n].owed = false;
                self.set_feat(fi, 0, 0);
            }
        }
    }
    /// ModeHooks.resetHazards: every hazard's feature as a game starts it
    pub(crate) fn reset_hazards(&mut self) {
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind.hazard() {
                let (s, u) = self.trap_feat_init(fi);
                self.set_feat(fi, s, u);
            }
        }
    }
}
