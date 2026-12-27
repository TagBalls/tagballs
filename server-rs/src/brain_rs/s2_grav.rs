//! Side-view gravity maps in the Rust brain (G1): what bot.ts does on them that scope 1 skipped, statement for
//! statement. decide runs as on a flag map up to its pad shot (every gravity guard of scope 1's files answers as the
//! TypeScript's), then hands its target to gravitySteer (bot.ts:997, 2575): a plan over the tiles a ball can stand on
//! (platformGraphFor, bot.ts:248), the keys along it, gravityPowers (2664) and gravityEscape (2694).
//! The copy is never stepped (botBrainWorld.ts), so what the bots read of the ground comes from the state's gravity
//! block (gravBrain.ts, kind 4: grounded, the wall side, the jump's state); every other contact read (railOn, a loop's
//! track in powerOf(body).layer) is the copy's at rest: no rail, track 0.
//! The hazards pack's gravityDodge is hazards.rs's (a map with saws, movers or crumbling floors). Not here (plays()
//! refuses those maps): free objects (piecesOf's ob, objZoneAt).
//! Multi-layer gravity maps (brain-rest-4): capture the flag and neutral flag (world.rs plays_flag) and S2-C's side-view
//! modes (s2_modes.rs c_plays marks its map with C_MODE_MARK) on a map whose layers carry no pieces (layers_ok:
//! piecesOf reads the ground's grid here, pieces.ts each layer's); plays() refuses them for every other caller (the
//! mini-games). gravScale reads the ball's floor as the TypeScript's does (a ball above the ground has no tile zones).
use super::bot::{Bot, Ctx, Target};
use super::consts::{pu_index, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS};
use super::jsnum::{hypot, max, min, sign};
use super::view::{is_diag_char, is_solid_char, FeatType, ParsedMap};
use super::w3shared::rule;
use super::world::Room;
use serde_json::Value;
use std::cmp::Ordering;
use std::collections::BinaryHeap;

/// BR_TRACE=<tick>[-<tick>][:<id>] lines for gravitySteer (as bot_decide.rs's tr!, the twin's __tr in a
/// brain-trace-tsrc.sh copy with the same lines added to gravitySteer)
fn gtracing(t: i64, id: u8) -> bool {
    static SPEC: std::sync::OnceLock<Option<(i64, i64, Option<u8>)>> = std::sync::OnceLock::new();
    SPEC.get_or_init(|| {
        let v = std::env::var("BR_TRACE").ok()?;
        let (r, id) = match v.split_once(':') {
            Some((r, i)) => (r.to_string(), i.parse().ok()),
            None => (v.clone(), None),
        };
        let (a, z) = match r.split_once('-') {
            Some((a, z)) => (a.parse().ok()?, z.parse().ok()?),
            None => (r.parse().ok()?, r.parse().ok()?),
        };
        Some((a, z, id))
    })
    .is_some_and(|(a, z, i)| t >= a && t <= z && i.map_or(true, |i| i == id))
}
macro_rules! gtr {
    ($t:expr, $id:expr, $tag:expr $(, $v:expr)*) => {
        if gtracing($t, $id) {
            let v: Vec<String> = vec![$($v),*];
            println!("TR {} {} {} {}", $t, $id, $tag, v.join(" "));
        }
    };
}
use super::bot_decide::tf;
fn ttg(t: &Target) -> String {
    format!("{},{},{},{}", tf(t.x), tf(t.y), if t.slow { 1 } else { 0 }, if t.direct { 1 } else { 0 })
}

/* ---------- the gravity block (gravBrain.ts) ---------- */

/// one ball's jump state and the room's word on its ground and walls (gravBrain.ts GROUND and Player.jump)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Ground {
    /// grounded (isGrounded in the room)
    pub g: bool,
    /// the wall it touches: -1 left, 1 right, 0 none (wallSideOf)
    pub w: i8,
    pub air: bool,
    pub up: bool,
    pub rising: bool,
    /// Triple Jump's air jumps left
    pub tri: u8,
    pub cooldown: u16,
}

/// per room (Books.s2.grav): every ball's ground as the last block said, and the map's plan data (bot.ts's WeakMaps
/// keyed by the parsed map: the copy's map lives as long as these books, world.rs roster)
#[derive(Default)]
pub struct GravBooks {
    /// by ball id (gravFromState: a ball the block doesn't list keeps what it had; a new copy of a ball has none)
    pub ground: Vec<(u8, Ground)>,
    pg: Option<PlatformGraph>,
    pieces: Option<Option<Pieces>>,
    /// how often each branch ran (G1_COV=<file>: added to that file when the books go, for the proof's coverage list)
    pub cov: [u64; COV_N],
}

/// the branches counted (G1_COV)
pub const COV_NAMES: [&str; COV_N] = ["steer", "escape_flip", "escape_flip_both_shut", "escape_flip_slow", "escape_magnet", "repath", "path_none", "spike_ahead", "spike_mid", "stuck", "stuck_reset", "hold_up", "nimble_let_go", "powers", "powers_in_air", "powers_again", "powers_glide", "powers_pound", "state_block"];
pub const COV_N: usize = 19;
impl Drop for GravBooks {
    fn drop(&mut self) {
        if self.cov.iter().all(|&c| c == 0) {
            return;
        }
        if let Ok(f) = std::env::var("G1_COV") {
            use std::io::Write;
            if let Ok(mut o) = std::fs::OpenOptions::new().create(true).append(true).open(f) {
                let line: Vec<String> = COV_NAMES.iter().zip(self.cov.iter()).map(|(n, c)| format!("{n}={c}")).collect();
                let _ = writeln!(o, "{}", line.join(" "));
            }
        }
    }
}
fn cov(b: &mut GravBooks, i: usize) {
    b.cov[i] += 1;
}

impl GravBooks {
    /// groundedNow / wallSideNow / me.jump for a ball (the copy's body with no contacts: not grounded, no wall)
    pub fn of(&self, id: u8) -> Ground {
        self.ground.iter().find(|g| g.0 == id).map(|g| g.1).unwrap_or_default()
    }
    /// piecesOf(map) as far as bots read it (cached per map, as pieces.ts)
    pub fn pieces(&mut self, m: &ParsedMap) -> Option<&Pieces> {
        self.pieces.get_or_insert_with(|| pieces_of(m)).as_ref()
    }
    /// platformGraphFor(map) (botPrep builds it at the roster; nothing it does draws or spends search budget)
    pub fn graph(&mut self, m: &ParsedMap) -> &PlatformGraph {
        if self.pg.is_none() {
            let p = self.pieces(m).cloned();
            self.pg = Some(PlatformGraph::new(m, p.as_ref()));
        }
        self.pg.as_ref().unwrap()
    }
}

pub const GRAV_KIND: u8 = 4;

/// botBrainWorld.ts `if (s.grav) gravFromState(room, s.grav)`: the state's gravity block into the books. `grav` is the
/// block from its kind byte (s2_modes::blocks_tail's grav)
pub fn state_in(books: &mut GravBooks, room: &Room, grav: Option<&[u8]>) {
    let Some(b) = grav else { return };
    if b.len() < 2 || b[0] != GRAV_KIND {
        return;
    }
    cov(books, 18);
    let n = b[1] as usize;
    let mut p = 2;
    for _ in 0..n {
        if p + 5 > b.len() {
            break;
        }
        let (id, fl, tri, cd) = (b[p], b[p + 1], b[p + 2], u16::from_le_bytes([b[p + 3], b[p + 4]]));
        p += 5;
        if !room.player(id).is_some_and(|q| q.body.is_some()) {
            continue;
        }
        let g = Ground { g: fl & 1 != 0, w: if fl & 2 != 0 { -1 } else if fl & 4 != 0 { 1 } else { 0 }, air: fl & 8 != 0, up: fl & 16 != 0, rising: fl & 32 != 0, tri, cooldown: cd };
        match books.ground.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = g,
            None => books.ground.push((id, g)),
        }
    }
}

/* ---------- the map's motion pieces (shared/pieces.ts piecesOf, the parts bots read) ---------- */

/// pieces.ts Pieces for one floor with no free objects: loops, springs, fans and kickers by cell, the zones' gravity
/// share per cell (gz, Float32Array) and the magnets' pull per cell (mag)
#[derive(Clone, Debug, Default)]
pub struct Pieces {
    /// (x, y, size, boost)
    pub loops: Vec<(i64, i64, i64, bool)>,
    pub springs: Vec<(i64, i64)>,
    pub fans: Vec<(i64, i64)>,
    pub kickers: Vec<(i64, i64)>,
    pub rails: usize,
    pub w: i64,
    pub gz: Option<Vec<f32>>,
    pub mag: Option<Vec<f32>>,
    /// cannons (pieces.ts makes them on any map; bots don't read them, only whether there are pieces)
    pub cannons: usize,
    /// the free objects when any of them moves balls (pieces.ts piecesOf's res.ob: springs, fans, zones, kickers,
    /// cannons, magnets, rails on a gravity map); gravScale reads their zones (B1b)
    pub ob: Option<std::sync::Arc<crate::objects::ObjIndex>>,
}

const LOOP_SIZES: [i64; 2] = [7, 9];
const LOWG_SHARES: [f64; 4] = [0.2, 0.35, 0.5, 0.7];
const MAGNET_PULLS: [f64; 4] = [0.5, 1.0, 1.5, 2.0];
/// pieces.ts PIECE.lowG, PIECE.magnetReach
const LOW_G: f64 = 0.35;
const MAGNET_REACH: f64 = 2.0;
const PIECE_CHARS: &str = "qsV50:|/,+";

/// pieces.ts snapTo (reduce: the first of the nearest)
fn snap_to(list: &[f64], v: f64) -> f64 {
    list.iter().fold(list[0], |b, &x| if (x - v).abs() < (b - v).abs() { x } else { b })
}
fn opt<'a>(def: &'a Value, x: i64, y: i64) -> Option<&'a Value> {
    def.get("pieceOpts").and_then(|o| o.get(format!("{x},{y}")))
}
/// pieces.ts pieceK for the zone and magnet tiles
fn piece_k(def: &Value, x: i64, y: i64, c: char) -> f64 {
    let k = opt(def, x, y).and_then(|o| o.get("k")).and_then(|k| k.as_f64()).filter(|k| k.is_finite());
    match c {
        ':' => k.map_or(LOW_G, |k| snap_to(&LOWG_SHARES, k)),
        '+' => k.map_or(1.0, |k| snap_to(&MAGNET_PULLS, k)),
        _ => 1.0,
    }
}

/// the key s2_modes.rs c_plays sets on its copy of a side-view layered map (world.rs plays_on reads it; no map has it)
pub const C_MODE_MARK: &str = "_brainCMode";
/// (tsoff-7) with C_MODE_MARK: a layer's pieces taken too (layers_ok not asked): M2's side-view mini-games on a map of
/// layers (s2_m2.rs plays)
pub const LAYER_PIECES_MARK: &str = "_brainLayerPieces";

/// a multi-layer gravity map whose layers carry none of the pieces pieces_of reads (a layer's cannon tiles only: no bot
/// reads a cannon; brain-rest-4's recordings with them, lgrav-wet, identical): world.rs plays_on for a map c_plays marked
/// (a flag game of its own takes a layer's pieces since brain-last: pieces_of merges them as piecesBase does)
pub fn layers_ok(def: &Value) -> bool {
    def["layers"].as_array().map_or(true, |ls| {
        ls.iter().all(|l| l["tiles"].as_array().map_or(true, |rows| rows.iter().all(|r| r.as_str().map_or(true, |t| !t.chars().any(|c| c != 'V' && PIECE_CHARS.contains(c))))))
    })
}

/// pieces.ts piecesOf: piecesBase (on a multi-layer map every layer's loops, cannons, springs and fans, which bot.ts
/// reads on the ground's grid whatever their layer, and the ground's gravity pieces: rails, kickers, zones and magnets;
/// brain-last), then the free objects of the ground's view when any moves balls
pub fn pieces_of(m: &ParsedMap) -> Option<Pieces> {
    let mut out = if !m.layers.is_empty() {
        let mut all = Pieces { w: m.w as i64, ..Default::default() };
        for v in std::iter::once(m).chain(m.layers.iter()) {
            let p = pieces_layer(v);
            all.loops.extend(p.loops);
            all.cannons += p.cannons;
            all.springs.extend(p.springs);
            all.fans.extend(p.fans);
        }
        let g0 = pieces_layer(m);
        (all.rails, all.kickers, all.gz, all.mag) = (g0.rails, g0.kickers, g0.gz, g0.mag);
        all
    } else {
        pieces_layer(m)
    };
    let gravity_pieces = out.rails > 0 || !out.kickers.is_empty() || out.gz.is_some() || out.mag.is_some();
    let base = !out.loops.is_empty() || out.cannons > 0 || !out.springs.is_empty() || !out.fans.is_empty() || gravity_pieces;
    // (free objects join in when any of them moves balls: their cannons after every tile cannon, the index kept)
    let ob = m.objs.as_ref().filter(|ix| !ix.spring.is_empty() || !ix.wind.is_empty() || !ix.zone.is_empty() || !ix.kick.is_empty() || !ix.cannon.is_empty() || !ix.magnet.is_empty() || (!ix.rail.is_empty() && m.gravity > 0.0));
    if let Some(ix) = ob {
        out.cannons += ix.cannon.len();
        out.ob = Some(ix.clone());
        return Some(out);
    }
    if base {
        Some(out)
    } else {
        None
    }
}

/// pieces.ts piecesOfLayer: one floor's tile pieces (the layer's own view on a multi-layer map)
fn pieces_layer(m: &ParsedMap) -> Pieces {
    let (w, h) = (m.w as i64, m.h as i64);
    let mut out = Pieces { w, ..Default::default() };
    let g = m.gravity > 0.0;
    for y in 0..h {
        for x in 0..w {
            let c = m.grid[y as usize][x as usize];
            if !PIECE_CHARS.contains(c) {
                continue;
            }
            if c == '+' {
                out.mag.get_or_insert_with(|| vec![0.0; (w * h) as usize])[(y * w + x) as usize] = piece_k(&m.def, x, y, c) as f32;
                continue;
            }
            if matches!(c, ':' | '|' | '/' | ',') {
                if g {
                    match c {
                        ':' | '|' => {
                            let gz = out.gz.get_or_insert_with(|| vec![1.0; (w * h) as usize]);
                            gz[(y * w + x) as usize] = if c == '|' { -1.0 } else { piece_k(&m.def, x, y, c) as f32 };
                        }
                        ',' => out.kickers.push((x, y)),
                        _ => out.rails += 1,
                    }
                }
                continue;
            }
            if (c == 'q' || c == 's') && g {
                let size = opt(&m.def, x, y).and_then(|o| o.get("size")).and_then(|s| s.as_f64()).filter(|s| *s != 0.0 && LOOP_SIZES.iter().any(|&l| l as f64 == *s)).map_or(LOOP_SIZES[0], |s| s as i64);
                out.loops.push((x, y, size, c == 'q'));
            } else if c == 'V' {
                out.cannons += 1;
            } else if c == '5' {
                out.springs.push((x, y));
            } else if c == '0' {
                out.fans.push((x, y));
            }
        }
    }
    out
}

/// pieces.ts loopCells
fn loop_cells(x: i64, y: i64, size: i64) -> (i64, i64, i64, i64) {
    let h = (size - 1) / 2;
    (x - h, x + h, y - size + 1, y)
}

/// pieces.ts gravScale (fl: the ball's floor, floorOf(powerOf(body).layer): the tile zones are the ground's, so none
/// above it); where no tile zone says otherwise, the free zones on the ball's floor (objects.ts objZoneAt, B1b)
fn grav_scale(p: &Pieces, x: f64, y: f64, fl: u8) -> f64 {
    let oz = p.ob.as_deref().filter(|ix| !ix.zone.is_empty());
    let free = |l: i64| oz.map_or(1.0, |ix| obj_zone_at(ix, x, y, l));
    let Some(gz) = p.gz.as_ref().filter(|_| fl == 0) else { return free(fl as i64) };
    let (cx, cy, w) = (x.floor(), y.floor(), p.w as f64);
    if cx < 0.0 || cy < 0.0 || cx >= w {
        return free(0);
    }
    let i = (cy * w + cx) as usize;
    match gz.get(i) {
        None => free(0),
        Some(&k) if k == 1.0 => free(0),
        Some(&k) => k as f64,
    }
}
/// objects.ts objZoneAt: gravity's share at (x, y) on layer l: the first free zone it's in (a flip zone -1), else 1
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

/// pieces.ts magnetNear (the ground layer): (nx, ny, gap)
fn magnet_near(p: &Pieces, m: &ParsedMap, x: f64, y: f64, r: f64) -> Option<(f64, f64, f64)> {
    let mag = p.mag.as_ref()?;
    let rr = MAGNET_REACH + r;
    let (mut best, mut bx, mut by, mut bk) = (rr, 0.0, 0.0, 0.0f32);
    let solid = |x: f64, y: f64| {
        let c = m.char_at(x as i32, y as i32);
        is_solid_char(c) || is_diag_char(c)
    };
    let (w, h) = (m.w as f64, m.h as f64);
    let mut cy = (y - rr).floor();
    while cy <= (y + rr).floor() {
        let mut cx = (x - rr).floor();
        while cx <= (x + rr).floor() {
            if !(cx < 0.0 || cy < 0.0 || cx >= w || cy >= h) {
                let k = mag[(cy * w + cx) as usize];
                if k != 0.0 {
                    let qx = max(cx, min(x, cx + 1.0));
                    let qy = max(cy, min(y, cy + 1.0));
                    let d = hypot(qx - x, qy - y);
                    if !(d >= best || d < 1e-6) && !solid((qx + ((x - qx) / d) * 0.01).floor(), (qy + ((y - qy) / d) * 0.01).floor()) {
                        best = d;
                        bx = (qx - x) / d;
                        by = (qy - y) / d;
                        bk = k;
                    }
                }
            }
            cx += 1.0;
        }
        cy += 1.0;
    }
    if bk != 0.0 {
        Some((bx, by, max(0.0, best - r)))
    } else {
        None
    }
}

/* ---------- bot.ts platformGraphFor ---------- */

/// bot.ts PlatformGraph: the tiles a ball can stand on, with walks, drops and jumps between them
pub struct PlatformGraph {
    w: i64,
    h: i64,
    /// edges by stand cell, in the TypeScript Map's insertion order (row by row); None: not a stand cell
    edges: Vec<Option<Vec<(i64, f64)>>>,
}

/// a heap entry ordered as bot.ts path's `open.sort((a, b) => a[0] - b[0]); open.shift()` picks: the least distance,
/// and among equal ones the first pushed (V8's sort is stable, and every pushed entry sorts after the older ones)
struct Open {
    d: f64,
    seq: u64,
    n: i64,
}
impl PartialEq for Open {
    fn eq(&self, o: &Self) -> bool {
        self.cmp(o) == Ordering::Equal
    }
}
impl Eq for Open {}
impl PartialOrd for Open {
    fn partial_cmp(&self, o: &Self) -> Option<Ordering> {
        Some(self.cmp(o))
    }
}
impl Ord for Open {
    fn cmp(&self, o: &Self) -> Ordering {
        // (a max-heap: reversed)
        o.d.total_cmp(&self.d).then(o.seq.cmp(&self.seq))
    }
}

impl PlatformGraph {
    /// bot.ts:248 platformGraphFor
    pub fn new(m: &ParsedMap, pieces: Option<&Pieces>) -> PlatformGraph {
        let (w, h) = (m.w as i64, m.h as i64);
        let n = (w * h) as usize;
        let mut block = vec![0u8; n];
        let mut loop_way = vec![0u8; n];
        let by_cell = |x: i64, y: i64| -> &[usize] {
            let i = y * w + x;
            if i < 0 || i as usize >= m.by_cell.len() {
                &[]
            } else {
                &m.by_cell[i as usize]
            }
        };
        let pad_at = |x: i64, y: i64| by_cell(x, y).iter().any(|&i| m.features[i].kind == FeatType::Boost && m.features[i].team == 0);
        let set = |a: &mut Vec<u8>, x: i64, y: i64, v: u8| {
            let i = y * w + x;
            if i >= 0 && (i as usize) < a.len() {
                a[i as usize] = v;
            }
        };
        if let Some(p) = pieces {
            for &(lx, ly, size, boost) in &p.loops {
                let (x0, x1, y0, y1) = loop_cells(lx, ly, size);
                let mut way = 3u8;
                if !boost {
                    way = 0;
                    for d in 1..=8 {
                        if pad_at(x0 - d, y1) {
                            way |= 1;
                        }
                        if pad_at(x1 + d, y1) {
                            way |= 2;
                        }
                    }
                }
                for y in 0.max(y0)..=y1 {
                    for x in 0.max(x0)..=(w - 1).min(x1) {
                        if y < y1 || way == 0 {
                            set(&mut block, x, y, 1);
                        } else {
                            set(&mut loop_way, x, y, way);
                        }
                    }
                }
            }
            if let Some(gz) = &p.gz {
                for k in 0..n {
                    if gz[k] < 0.0 {
                        block[k] = 1;
                    }
                }
            }
            for &(kx, ky) in &p.kickers {
                set(&mut block, kx, ky, 1);
            }
        }
        let solid = |x: i64, y: i64| -> bool {
            if x < 0 || y < 0 || x >= w || y >= h {
                return true;
            }
            let c = m.grid[y as usize][x as usize];
            is_solid_char(c) || is_diag_char(c) || block[(y * w + x) as usize] == 1
        };
        let mut spike_near = vec![0u8; n];
        if let Some(p) = pieces {
            for &(x, y) in p.springs.iter().chain(p.fans.iter()) {
                let i = (y * w + x) as usize;
                if spike_near[i] == 0 {
                    spike_near[i] = 1;
                }
            }
        }
        for f in &m.features {
            if f.kind != FeatType::Spike {
                continue;
            }
            for dy in -1..=1i64 {
                for dx in -1..=1i64 {
                    let (x, y) = (f.x as i64 + dx, f.y as i64 + dy);
                    if x >= 0 && y >= 0 && x < w && y < h {
                        spike_near[(y * w + x) as usize] = if dx == 0 && dy == 0 { 2 } else { 1 };
                    }
                }
            }
        }
        // (lava walls, wall-ice: a spike block (£) whose MapDef.wallMat is 'lava' pops a ball on every side, as the room's
        // spike block does; its top and the cells beside it are no place to stand, like a floor spike's own cell. A map
        // without lava is unchanged)
        if let Some(wm) = m.def["wallMat"].as_object() {
            for (k, v) in wm {
                let Some((xs, ys)) = k.split_once(',').filter(|_| v.as_str() == Some("lava")) else { continue };
                let (Ok(lx), Ok(ly)) = (xs.parse::<i64>(), ys.parse::<i64>()) else { continue };
                if lx < 0 || ly < 0 || lx >= w || ly >= h || m.grid[ly as usize][lx as usize] != '£' {
                    continue;
                }
                for dy in -1..=1i64 {
                    for dx in -1..=1i64 {
                        let (x, y) = (lx + dx, ly + dy);
                        if x >= 0 && y >= 0 && x < w && y < h {
                            let c = &mut spike_near[(y * w + x) as usize];
                            *c = if dx == 0 || dy == 0 { 2 } else { (*c).max(1) };
                        }
                    }
                }
            }
        }
        let stand = |x: i64, y: i64| !solid(x, y) && solid(x, y + 1) && spike_near[(y * w + x) as usize] != 2;
        let k = |x: i64, y: i64| y * w + x;
        let drop = |x: i64, y: i64| -> i64 {
            let mut yy = y;
            while yy < h - 1 && !solid(x, yy + 1) {
                yy += 1;
            }
            if stand(x, yy) {
                yy
            } else {
                -1
            }
        };
        let risk = |kk: i64| if spike_near[kk as usize] != 0 { 6.0 } else { 0.0 };
        let mut edges: Vec<Option<Vec<(i64, f64)>>> = vec![None; n];
        for y in 0..h {
            for x in 0..w {
                if !stand(x, y) {
                    continue;
                }
                let mut out: Vec<(i64, f64)> = vec![];
                for sx in [-1i64, 1] {
                    let nx = x + sx;
                    if solid(nx, y) {
                        continue;
                    }
                    // (a plain loop's bottom row only the way a boost sends you)
                    let lw = loop_way[(y * w + nx) as usize];
                    if lw != 0 && lw & (if sx > 0 { 1 } else { 2 }) == 0 {
                        continue;
                    }
                    if stand(nx, y) {
                        out.push((k(nx, y), 1.0 + risk(k(nx, y))));
                    } else {
                        let ny = drop(nx, y);
                        if ny >= 0 {
                            out.push((k(nx, ny), 1.0 + (ny - y) as f64 * 0.4 + risk(k(nx, ny))));
                        }
                    }
                }
                // (jumps: straight up then across, needing clear air on the way)
                for up in 0..=3i64 {
                    if up > 0 && solid(x, y - up) {
                        break;
                    }
                    for ax in -4..=4i64 {
                        if up == 0 && ax.abs() < 2 {
                            continue;
                        }
                        if up > 0 && ax.abs() > 3 {
                            continue;
                        }
                        let (tx, ty) = (x + ax, y - up);
                        if solid(tx, ty) || !stand(tx, ty) {
                            continue;
                        }
                        let mut clear = true;
                        let top = y.min(ty) - 1;
                        let mut i = x.min(tx);
                        while i <= x.max(tx) && clear {
                            if solid(i, top) || solid(i, ty) {
                                clear = false;
                            }
                            i += 1;
                        }
                        if clear {
                            out.push((k(tx, ty), 2.0 + up as f64 + ax.abs() as f64 * 0.3 + risk(k(tx, ty))));
                        }
                    }
                }
                edges[(y * w + x) as usize] = Some(out);
            }
        }
        PlatformGraph { w, h, edges }
    }

    fn has(&self, k: i64) -> bool {
        k >= 0 && (k as usize) < self.edges.len() && self.edges[k as usize].is_some()
    }

    /// nearestStand(x, y): the first stand cell in rings round (x, y), -1 none
    pub fn nearest_stand(&self, x: i64, y: i64) -> i64 {
        for r in 0..8i64 {
            for dy in -r..=r + 2 {
                for dx in -r..=r {
                    let (xx, yy) = (x + dx, y + dy);
                    if xx >= 0 && yy >= 0 && xx < self.w && yy < self.h && self.has(yy * self.w + xx) {
                        return yy * self.w + xx;
                    }
                }
            }
        }
        -1
    }

    /// path(from, to): the cells after `from` up to `to`, or None
    pub fn path(&self, from: i64, to: i64) -> Option<Vec<i64>> {
        // (dist and prev are JS Maps; a missing key reads as Infinity / undefined)
        let n = self.edges.len();
        let mut dist = vec![f64::INFINITY; n];
        let mut prev = vec![-1i64; n];
        let at = |k: i64| k as usize;
        dist[at(from)] = 0.0;
        let mut open = BinaryHeap::new();
        let mut seq = 0u64;
        open.push(Open { d: 0.0, seq, n: from });
        while let Some(Open { d, n: node, .. }) = open.pop() {
            if node == to {
                break;
            }
            if d > dist[at(node)] {
                continue;
            }
            if let Some(es) = &self.edges[at(node)] {
                for &(nn, c) in es {
                    let nd = d + c;
                    if nd < dist[at(nn)] {
                        dist[at(nn)] = nd;
                        prev[at(nn)] = node;
                        seq += 1;
                        open.push(Open { d: nd, seq, n: nn });
                    }
                }
            }
        }
        if prev[at(to)] < 0 && from != to {
            return None;
        }
        let mut out = vec![];
        let mut c = to;
        while c != from {
            out.push(c);
            c = prev[at(c)];
        }
        out.reverse();
        Some(out)
    }
}

/* ---------- bot.ts gravitySteer, gravityPowers, gravityEscape ---------- */

/// the gravity fields of bot.ts's Bot that scope 1's Bot doesn't have (Bot.s2.grav); stuck, gProg and heldUp are Bot's
#[derive(Clone, Debug)]
pub struct GravBot {
    pub g_path: Vec<i64>,
    pub loop_slow: i64,
    pub loop_out: i64,
    pub loop_key: i64,
    pub g_goal: i64,
    pub g_repath: i64,
    pub held_down: bool,
    pub flip_slow: i64,
}
impl Default for GravBot {
    fn default() -> Self {
        GravBot { g_path: vec![], loop_slow: 0, loop_out: 0, loop_key: 0, g_goal: -1, g_repath: 0, held_down: false, flip_slow: 0 }
    }
}

/// room.boxyNow (shared/boxy.ts boxyOn: the copy is private, so the host's rule, else the map's)
fn boxy_now(room: &Room) -> bool {
    let d = &room.map.def;
    if d["gravity"].as_f64().unwrap_or(0.0) == 0.0 || d["mode"].as_str() == Some("mini") || super::w3shared::truthy(&d["shell"]) {
        return false;
    }
    let v = rule(room, "boxy", 0.0);
    if v == 1.0 {
        return true;
    }
    if v == 2.0 {
        return false;
    }
    d["gravityStyle"].as_str() == Some("box")
}

/// Stomp (server-rs stomp.rs): on in this game (the host's pick, else the map's own), and a gravity map
fn stomp_on_here(room: &Room) -> bool {
    if room.map.gravity == 0.0 {
        return false;
    }
    match rule(room, "stomp", 0.0) as i64 {
        2 | 3 => true,
        1 => false,
        _ => matches!(room.map.def["stomp"].as_i64(), Some(1) | Some(2)),
    }
}
/// a falling bot just above an enemy, below and ahead within 2 tiles: that enemy's x, to land on its head
fn stomp_aim(room: &Room, me: usize, pos: (f64, f64), vel: (f64, f64)) -> Option<f64> {
    if vel.1 < 1.0 || !stomp_on_here(room) {
        return None;
    }
    let mp = &room.players[me];
    let ffa = rule(room, "ffa", 0.0) != 0.0;
    let mut best: Option<(f64, f64)> = None;
    for (k, p) in room.players.iter().enumerate() {
        if k == me || !p.alive || (p.team == mp.team && !ffa) {
            continue;
        }
        let Some(b) = p.body.as_ref() else { continue };
        let (dx, dy) = (b.x - pos.0, b.y - pos.1);
        if dy < 0.3 || dy > 2.0 || dx.abs() > 2.0 || (dx * vel.0 < 0.0 && dx.abs() > 0.5) {
            continue;
        }
        let d = dx * dx + dy * dy;
        if best.map_or(true, |(bd, _)| d < bd) {
            best = Some((d, b.x));
        }
    }
    best.map(|(_, x)| x)
}

/// a feature list at byCell[i] (JS: undefined outside the array)
fn cell_has_spike(m: &ParsedMap, i: i64) -> bool {
    i >= 0 && (i as usize) < m.by_cell.len() && m.by_cell[i as usize].iter().any(|&f| m.features[f].kind == FeatType::Spike)
}

impl Bot {
    /// bot.ts:2575 gravitySteer: plan over tiles you can stand on (walk, drop, jump up to 3), then steer along the plan
    pub fn gravity_steer(&mut self, cx: &mut Ctx, me: usize, target: &Target) -> i64 {
        let room: &Room = cx.room;
        let map = &room.map;
        let mp = &room.players[me];
        let b = mp.body.as_ref().unwrap();
        let pos = (b.x, b.y);
        let vel = (b.vx, b.vy);
        // (stuck in a loop: layers.ts trackOf(powerOf(body).layer) is the copy's at rest, track 0, so never)
        let tr = 0;
        if self.s2.grav.loop_out > 0 {
            self.s2.grav.loop_out -= 1;
            return self.s2.grav.loop_key;
        }
        if tr == 0 {
            self.s2.grav.loop_slow = 0;
        }
        cov(&mut cx.books.s2.grav, 0);
        let esc = self.gravity_escape(cx, me, target);
        gtr!(cx.room.tick, mp.id, "gesc", tf(esc as f64), ttg(target), tf(pos.0), tf(pos.1), tf(vel.0), tf(vel.1));
        if esc >= 0 {
            return esc;
        }
        let room: &Room = cx.room;
        let (here, goal) = {
            let pg = cx.books.s2.grav.graph(map);
            (pg.nearest_stand(pos.0.floor() as i64, pos.1.floor() as i64), pg.nearest_stand(target.x.floor() as i64, target.y.floor() as i64))
        };
        let gb = &mut self.s2.grav;
        if here >= 0 && goal >= 0 && (room.tick >= gb.g_repath || goal != gb.g_goal || gb.g_path.is_empty()) {
            let pa = cx.books.s2.grav.graph(map).path(here, goal);
            cov(&mut cx.books.s2.grav, 5);
            if pa.is_none() {
                cov(&mut cx.books.s2.grav, 6);
            }
            gb.g_path = pa.unwrap_or_default();
            gb.g_goal = goal;
            gb.g_repath = room.tick + 20;
        }
        while gb.g_path.len() > 1 && gb.g_path[0] == here {
            gb.g_path.remove(0);
        }
        gtr!(room.tick, mp.id, "gnode", tf(here as f64), tf(goal as f64), tf(gb.g_path.len() as f64), gb.g_path.first().map_or("null".into(), |&k| tf(k as f64)), tf(gb.g_repath as f64), tf(gb.g_goal as f64));
        let (mut tx, mut ty) = (target.x, target.y);
        if let Some(&k) = gb.g_path.first() {
            tx = (k % map.w as i64) as f64 + 0.5;
            ty = (k / map.w as i64) as f64 + 0.5;
        }
        gtr!(room.tick, mp.id, "gt", tf(tx), tf(ty));
        let mut keys = 0i64;
        let dx = tx - pos.0;
        // (aim to arrive under control: brake when close and moving fast)
        let want = max(-1.0, min(1.0, dx / 1.2)) * room.phys.gravity_max_speed;
        if want - vel.0 > 0.6 {
            keys |= KEY_RIGHT;
        } else if want - vel.0 < -0.6 {
            keys |= KEY_LEFT;
        }
        if ty < pos.1 - 0.6 && dx.abs() < 3.2 {
            keys |= KEY_UP;
        }
        // (hop anything nasty just ahead on our row)
        let vx_or = if vel.0 == 0.0 || vel.0.is_nan() { dx } else { vel.0 };
        let dir = sign(vx_or);
        let row = pos.1.floor();
        let w = map.w as f64;
        for ahead in [1.0, 2.0] {
            if cell_has_spike(map, (row * w + (pos.0 + dir * ahead).floor()) as i64) {
                cov(&mut cx.books.s2.grav, 7);
                keys |= KEY_UP;
            }
        }
        if dx.abs() > 1.5 && (ty - pos.1).abs() < 0.6 && cell_has_spike(map, (row * w + (pos.0 + sign(dx)).floor()) as i64) {
            cov(&mut cx.books.s2.grav, 8);
            keys |= KEY_UP;
        }
        // (on a grind rail: railOn(body) is the copy's at rest, no rail, so never)
        // (or rocking on the spot, pressing on against a push it can't beat)
        if (pos.0 - self.g_prog.0).abs() > 1.0 || room.tick - self.g_prog.2 > 600 {
            self.g_prog = (pos.0, pos.1, room.tick);
        }
        let nowhere = hypot(target.x - pos.0, target.y - pos.1) > 2.0 && room.tick - self.g_prog.2 > 90;
        let slow = hypot(vel.0, vel.1) < 0.4 || nowhere;
        self.stuck = if slow { self.stuck + 1.0 } else { 0.0 };
        if self.stuck > 30.0 {
            cov(&mut cx.books.s2.grav, 9);
            keys |= KEY_UP;
            self.s2.grav.g_path.clear();
            if self.stuck > 60.0 {
                cov(&mut cx.books.s2.grav, 10);
                self.stuck = 0.0;
            }
        }
        gtr!(room.tick, mp.id, "gk1", tf(keys as f64), tf(self.stuck), tf(self.g_prog.2 as f64), if self.held_up { "1".into() } else { "0".into() });
        // (the hazards pack, botHazards.ts gravityDodge: hazards.rs, on the ball's floor's view)
        if let Some(z) = cx.data.hz.as_deref() {
            let fl = b.floor as i64;
            let lvw = map.layer_view(fl);
            let solid = |x: f64, y: f64| -> bool {
                let (cx_, cy_) = (x.floor(), y.floor());
                let c = if cx_ < 0.0 || cy_ < 0.0 { None } else { lvw.grid.get(cy_ as usize).and_then(|r| r.get(cx_ as usize)).copied() };
                c.map_or(true, |c| is_solid_char(c) || is_diag_char(c))
            };
            let p = &room.phys;
            let k2 = super::hazards::gravity_dodge(z, map.gravity, fl, mp.team, pos.0, pos.1, vel.0, vel.1, room.tick as f64, &room.feat, keys, p.gravity_accel, p.gravity_max_speed, p.jump_speed, &solid);
            if k2 >= 0 {
                keys = k2;
            }
        }
        // (Stomp, stomp.rs: falling just above an enemy, steer onto its head instead)
        if let Some(ex) = stomp_aim(room, me, pos, vel) {
            keys &= !(KEY_LEFT | KEY_RIGHT | KEY_UP);
            let d = ex - pos.0;
            if d > 0.15 {
                keys |= KEY_RIGHT;
            } else if d < -0.15 {
                keys |= KEY_LEFT;
            }
        }
        // (a jump is only full height while up is held, so once we jump, hold it to the top)
        if self.held_up && vel.1 < 0.0 {
            cov(&mut cx.books.s2.grav, 11);
            keys |= KEY_UP;
        } else if self.held_up && keys & KEY_UP != 0 && (map.def["gravityStyle"].as_str() == Some("nimble") || boxy_now(room)) {
            cov(&mut cx.books.s2.grav, 12);
            keys &= !KEY_UP;
        }
        gtr!(room.tick, mp.id, "gk2", tf(keys as f64));
        keys = self.gravity_powers(cx, me, target, tx, ty, keys);
        self.held_up = keys & KEY_UP != 0;
        keys
    }

    /// bot.ts:2664 gravityPowers: Triple Jump, Wall Jump, Glide, Ground Pound
    fn gravity_powers(&mut self, cx: &mut Ctx, me: usize, target: &Target, _tx: f64, ty: f64, mut keys: i64) -> i64 {
        let room: &Room = cx.room;
        let t = room.tick;
        let mp = &room.players[me];
        let pu = |k: &str| mp.pu[pu_index(k).unwrap()];
        if !(pu("triple") > t || pu("walljump") > t || pu("glide") > t || pu("pound") > t) {
            return keys;
        }
        let b = mp.body.as_ref().unwrap();
        let (pos, vel) = ((b.x, b.y), (b.vx, b.vy));
        cov(&mut cx.books.s2.grav, 13);
        // (the room's word on the ground and walls: gravBrain.ts)
        let gr = cx.books.s2.grav.of(mp.id);
        let in_air = !gr.g;
        if !in_air {
            return keys;
        }
        cov(&mut cx.books.s2.grav, 14);
        let above = min(ty, target.y) < pos.1 - 0.8;
        let again = (pu("triple") > t && gr.tri > 0) || (pu("walljump") > t && gr.w != 0);
        if above && again && vel.1 > -1.5 {
            cov(&mut cx.books.s2.grav, 15);
            keys = if self.held_up { keys & !KEY_UP } else { keys | KEY_UP };
        } else if pu("glide") > t && vel.1 > 0.5 && (target.x - pos.0).abs() > max(1.5, (target.y - pos.1) * 0.3) {
            cov(&mut cx.books.s2.grav, 16);
            keys |= KEY_UP;
        }
        if pu("pound") > t && keys & KEY_UP == 0 {
            for o in &room.players {
                let Some(q) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive {
                    continue;
                }
                if (q.x - pos.0).abs() < 1.2 && q.y - pos.1 > 0.8 && q.y - pos.1 < 6.0 {
                    cx.books.s2.grav.cov[17] += 1;
                    keys = if self.s2.grav.held_down { keys & !KEY_DOWN } else { keys | KEY_DOWN };
                    break;
                }
            }
        }
        self.s2.grav.held_down = keys & KEY_DOWN != 0;
        keys
    }

    /// bot.ts:2694 gravityEscape: out of a flip zone sideways, off a magnet overhead; -1 nothing to do
    fn gravity_escape(&mut self, cx: &mut Ctx, me: usize, target: &Target) -> i64 {
        let room: &Room = cx.room;
        let map = &room.map;
        let Some(p) = cx.books.s2.grav.pieces(map) else { return -1 };
        if p.gz.is_none() && p.mag.is_none() {
            return -1;
        }
        let b = room.players[me].body.as_ref().unwrap();
        let (pos, vel) = ((b.x, b.y), (b.vx, b.vy));
        // (powerOf(body).layer: the ball's floor, a multi-layer map's as the state has it; track 0 in the copy)
        let fl = b.floor;
        if grav_scale(p, pos.0, pos.1, fl) < 0.0 {
            let row = pos.1.floor();
            let cxx = pos.0.floor();
            let side = |s: f64| -> i64 {
                let mut d = 1i64;
                while d < map.w as i64 {
                    let x = cxx + s * d as f64;
                    let c = if row < 0.0 || x < 0.0 || row >= map.h as f64 || x >= map.w as f64 { None } else { Some(map.grid[row as usize][x as usize]) };
                    match c {
                        None => return -1,
                        Some(c) if is_solid_char(c) || is_diag_char(c) => return -1,
                        _ => {}
                    }
                    if grav_scale(p, x + 0.5, row + 0.5, fl) >= 0.0 {
                        return d;
                    }
                    d += 1;
                }
                -1
            };
            let (l, r) = (side(-1.0), side(1.0));
            let sg = sign(target.x - pos.0);
            let toward = if sg == 0.0 || sg.is_nan() { 1.0 } else { sg };
            let dir = if l < 0 && r < 0 {
                toward
            } else if l < 0 {
                1.0
            } else if r < 0 {
                -1.0
            } else {
                toward
            };
            let gb = &mut self.s2.grav;
            gb.flip_slow = if hypot(vel.0, vel.1) < 0.6 { gb.flip_slow + 1 } else { 0 };
            let fs = gb.flip_slow;
            let c = &mut cx.books.s2.grav;
            cov(c, 1);
            if l < 0 && r < 0 {
                cov(c, 2);
            }
            if fs > 30 {
                cov(c, 3);
            }
            // (down is the jump key in a flip zone)
            return (if dir < 0.0 { KEY_LEFT } else { KEY_RIGHT }) | if (l < 0 && r < 0) || fs > 30 { KEY_DOWN } else { 0 };
        }
        self.s2.grav.flip_slow = 0;
        if let Some((_nx, ny, gap)) = magnet_near(p, map, pos.0, pos.1, PHYS.ball_radius) {
            if gap < 0.8 && ny < -0.6 && target.y > pos.1 - 1.0 {
                cov(&mut cx.books.s2.grav, 4);
                return KEY_DOWN | if target.x > pos.0 + 0.5 { KEY_RIGHT } else if target.x < pos.0 - 0.5 { KEY_LEFT } else { 0 };
            }
        }
        -1
    }
}
