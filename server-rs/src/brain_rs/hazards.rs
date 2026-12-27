//! server/botHazards.ts in Rust: what bots know about the hazards pack (lasers, spike traps, saws, crushers, platforms
//! and moving floors, crumbling floors, spike blocks), statement for statement. Every hazard is a pure function of the
//! tick and of features' state, so a bot looks ahead exactly. The hazards themselves are the room's own port (traps.rs,
//! tracks.rs, spikes.rs), read off a Rust room built on the same map and never stepped; the features' state the copy
//! has (room.feat, botHazards.ts StateFn) is copied into that room's feature list when it changes. A track's clock
//! runs on the copy's own signed state (a wired track's state goes as a signed byte on the wire, and may be below 0
//! there), which the room's u32 can't hold.
//! Per map: each hazard as a zone with the cells it can ever reach a ball in and how much of the time (the route cost,
//! trapGridCosts); per plan: hzBlock (cellDanger), the wait off a hazard (onHz); per think: segHazard, trapCircles and
//! the reflexes (hazardDodge, gravityDodge). Maps of one floor (none on a layer).
//! (brain-dungeon wrote this module first for saws, movers and crumbling floors in Dungeon and Boss fight; B1b part 2
//! merged it with lasers, spike traps, spike blocks and wired tracks for capture the flag and neutral flag maps, keeping
//! brain-dungeon's interface: bot_haz_for, ported, cov and the free functions its hooks call)
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};

use super::consts::{PHYS, TICK_RATE};
use super::jsnum;
use std::rc::Rc;

use serde_json::Value;

use super::view::{is_solid_char, ParsedMap};
use super::world::FeatState;
use crate::room::spikes;
use crate::room::traps::{LaserMode, MoverKind, TrapMode, Traps};
use crate::room::tracks;
use crate::room::Feat;

const R: f64 = PHYS.ball_radius;
const SAMPLES: usize = 48;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ZK {
    Laser,
    Trap,
    Saw,
    Mover,
    Crumble,
    Sblock,
}
/// one hazard: its kind and index into the index's list of that kind, its layer, the cells it can reach (a crumbling
/// floor's own cells), its cycle in ticks, and whether the room's state decides it (wired or triggered: live)
#[derive(Clone, Debug)]
pub struct Zone {
    pub kind: ZK,
    pub n: usize,
    pub l: i64,
    pub cells: Vec<i64>,
    pub period: f64,
    pub live: bool,
}

/// botHazards.ts BotHaz
pub struct BotHaz {
    /// the room built on the map (never stepped): its hazards index and its features, whose state is the copy's
    arena: super::s2_mini_e::OwnRoom,
    feats: RefCell<Vec<Feat>>,
    /// the copy's own (s, u) of every feature: a track's state, sent as a signed byte, may be below 0 there (its clock
    /// then runs from below 0 as the TypeScript's does), which the room's u32 can't hold
    raw: RefCell<Vec<(i64, i64)>>,

    pub w: i64,
    pub h: i64,
    pub zones: Vec<Zone>,
    /// the zones that can reach each cell, by layer * w * h + y * w + x
    pub at: HashMap<i64, Vec<usize>>,
    /// the route cost each cell gets for them, and the cells a still hazard always covers
    pub cost: HashMap<i64, f64>,
    pub wall: HashSet<i64>,
    /// each crumbling patch's cells (y * w + x), by its index in the index's crumbles
    crumble_cells: Vec<Vec<i64>>,
    /// a spike block map's grid per layer view (the reflex stops at solid tiles on the ball's own: z.views[l] ?? z.views[0])
    view: Option<Vec<Vec<Vec<char>>>>,
}

impl std::fmt::Debug for BotHaz {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "BotHaz({} zones)", self.zones.len())
    }
}

/// whether a map's hazards pack is all of the kinds brain-dungeon proved in Dungeon and Boss fight (saws, movers,
/// crumbling floors, none riding a wired track): s2_m3.rs plays keeps the other maps of those games on the network
/// brain (the flag games take every kind: world.rs plays)
pub fn ported(def: &Value) -> bool {
    let tiles_bad = def["tiles"].as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(|c| matches!(c, '¦' | '¨' | '£' | '¢' | '¥' | '¡' | '¿' | '©')))));
    if tiles_bad {
        return false;
    }
    if def["objects"].as_array().is_some_and(|l| l.iter().any(|o| matches!(o["kind"].as_str(), Some("laser") | Some("trap")))) {
        return false;
    }
    // (a wired track: anything riding it follows the room's state)
    if def["links"].as_array().is_some_and(|l| !l.is_empty()) && def["tracks"].as_array().is_some_and(|t| !t.is_empty()) {
        return false;
    }
    true
}

/// whether this map has any hazard of the pack (trapsOf non-null): a trap tile (on any layer) or a free object of a trap
/// kind
pub fn has_any(def: &Value) -> bool {
    let haz = |t: &Value| t.as_array().is_some_and(|rows| rows.iter().any(|r| r.as_str().is_some_and(|s| s.chars().any(|c| crate::room::traps::TRAP_TILE_CHARS.contains(c)))));
    let tiles = haz(&def["tiles"]) || def["layers"].as_array().is_some_and(|ls| ls.iter().any(|l| haz(&l["tiles"])));
    tiles || def["objects"].as_array().is_some_and(|l| l.iter().any(|o| o["kind"].as_str().is_some_and(|k| crate::room::traps::TRAP_OBJ_KINDS.contains(&k))))
}

thread_local! {
    /// botHazFor's cache (a WeakMap by the parsed map there): by the map's JSON, the last few
    static CACHE: RefCell<Vec<(String, Option<Rc<BotHaz>>)>> = const { RefCell::new(Vec::new()) };
}

/// botHazFor: the hazards of a map for bots, or None (a map without any, or with layers)
pub fn bot_haz_for(def: &Value) -> Option<Rc<BotHaz>> {
    // (BR_NOHZ=1, a check's control: bots that know nothing of the hazards, botHazards.ts BOT_HAZ.off)
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if *OFF.get_or_init(|| std::env::var("BR_NOHZ").is_ok_and(|v| v == "1")) {
        return None;
    }
    // (a multi-layer map: each layer's hazards on its own floor, brain-last2; botHazards.ts trapsOf(top) reads every
    // layer's tiles: has_any asks them all)
    if !has_any(def) {
        return None;
    }
    let key = serde_json::to_string(def).unwrap_or_default();
    if let Some(hit) = CACHE.with(|c| c.borrow().iter().find(|e| e.0 == key).map(|e| e.1.clone())) {
        return hit;
    }
    let out = BotHaz::of(def).map(Rc::new);
    CACHE.with(|c| {
        let mut c = c.borrow_mut();
        if c.len() >= 4 {
            c.remove(0);
        }
        c.push((key, out.clone()));
    });
    out
}

/// (BR_HZCOV=1, a check's knob: how often each of the pack's answers that change a bot's keys or route ran, a line on
/// stderr at each power of two of a count)
pub const COV_NAMES: [&str; 6] = ["hzBlock shut", "segHazard true", "trapCircles circle", "hazardDodge keys", "gravityDodge keys", "onHz wait moved"];
static COV: [std::sync::atomic::AtomicU64; 6] = [const { std::sync::atomic::AtomicU64::new(0) }; 6];
pub fn cov(i: usize) {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    if !*ON.get_or_init(|| std::env::var("BR_HZCOV").is_ok_and(|v| v == "1")) {
        return;
    }
    let n = COV[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    if n.is_power_of_two() {
        eprintln!("HZCOV {} {}", COV_NAMES[i], n);
    }
}

fn cyc(n: f64) -> f64 {
    jsnum::max(1.0, jsnum::round(n))
}

impl BotHaz {
    /// botHazFor's build: None for a map whose index has no hazards (or one the room's feature list doesn't line up
    /// with the copy's)
    fn of(def: &Value) -> Option<BotHaz> {
        let pm = ParsedMap::parse(def);
        let m = &pm;
        let base: serde_json::Value = {
            let mut b: serde_json::Value = serde_json::from_str(include_str!("../../tests/room-base.json")).ok()?;
            b["isPrivate"] = serde_json::Value::Bool(true);
            b
        };
        let arena = super::s2_mini_e::OwnRoom::from_map(&m.def, &base);
        if !arena.traps.on || arena.feats.len() != m.features.len() {
            return None;
        }
        let tr = &arena.traps;
        let (w, h) = (m.w as i64, m.h as i64);
        // (a multi-layer map, brain-last2: each patch's layer and tiles from the room's index, keyed l * w * h + y * w + x
        // there (trapslayers.rs; botHazards.ts reads RCrumble.l and .cells, y * w + x, ascending as a patch's flood)
        let layered = m.is_layered();
        let mut crumble_l: Vec<i64> = vec![0; tr.crumbles.len()];
        let crumble_cells: Vec<Vec<i64>> = if tr.crumbles.is_empty() {
            vec![]
        } else if layered {
            let mut out: Vec<Vec<i64>> = vec![vec![]; tr.crumbles.len()];
            let mut keys: Vec<(&i64, &usize)> = tr.at.iter().filter(|(_, &n)| n < out.len()).collect();
            keys.sort();
            for (&k, &n) in keys {
                crumble_l[n] = k / (w * h);
                out[n].push(k % (w * h));
            }
            out
        } else {
            crate::room::traps::patches(&m.def, &m.grid)
        };
        let track_period = |b: &crate::room::traps::Base| -> f64 {
            match b.track {
                Some(k) => {
                    let t = &tr.tracks[k];
                    let sp = b.spd.unwrap_or(t.speed);
                    if sp > 0.0 {
                        cyc(((if t.looped { 1.0 } else { 2.0 }) * t.len * TICK_RATE as f64) / sp)
                    } else {
                        1.0
                    }
                }
                None => 1.0,
            }
        };
        let track_wired = |b: &crate::room::traps::Base| b.track.is_some_and(|k| tr.tracks[k].wired);
        let mut zones: Vec<Zone> = vec![];
        for (n, l) in tr.lasers.iter().enumerate() {
            let live = l.wired || track_wired(&l.b);
            let period = match l.mode {
                LaserMode::Timed => (l.on + l.off) as f64,
                LaserMode::Spin => cyc((360.0 / jsnum::max(1.0, l.spin.abs())) * TICK_RATE as f64),
                _ => track_period(&l.b),
            };
            let tp = if l.b.track.is_some() { track_period(&l.b) } else { 1.0 };
            zones.push(Zone { kind: ZK::Laser, n, l: l.b.l, cells: vec![], period: jsnum::max(period, tp), live });
        }
        for (n, p) in tr.ptraps.iter().enumerate() {
            let timed = p.mode == TrapMode::Timed;
            let period = if timed { (p.off + p.warn + p.on + 12) as f64 } else { track_period(&p.b) };
            zones.push(Zone { kind: ZK::Trap, n, l: p.b.l, cells: vec![], period, live: !timed || track_wired(&p.b) });
        }
        for (n, s) in tr.saws.iter().enumerate() {
            let period = if s.b.track.is_some() {
                track_period(&s.b)
            } else if s.orbit > 0.0 {
                cyc((360.0 / jsnum::max(1.0, s.spin.abs())) * TICK_RATE as f64)
            } else {
                1.0
            };
            zones.push(Zone { kind: ZK::Saw, n, l: s.b.l, cells: vec![], period, live: track_wired(&s.b) });
        }
        for (n, mv) in tr.movers.iter().enumerate() {
            if !mv.solid {
                continue;
            }
            let period = if mv.kind == MoverKind::Crusher { (mv.rest + mv.slam + mv.hold + mv.back) as f64 } else { track_period(&mv.b) };
            zones.push(Zone { kind: ZK::Mover, n, l: mv.b.l, cells: vec![], period, live: track_wired(&mv.b) });
        }
        for (n, _) in tr.crumbles.iter().enumerate() {
            zones.push(Zone { kind: ZK::Crumble, n, l: crumble_l[n], cells: crumble_cells.get(n).cloned().unwrap_or_default(), period: 1.0, live: true });
        }
        if let Some(spk) = tr.spk.as_ref() {
            for (n, b) in spk.blocks.iter().enumerate() {
                let period = match spk.timer {
                    Some((blue, green, _)) if b.col != 0 => (blue + green) as f64,
                    _ => 1.0,
                };
                zones.push(Zone { kind: ZK::Sblock, n, l: b.l, cells: vec![], period, live: b.col != 0 && spk.pressable });
            }
        }
        let view = if tr.spk.as_ref().is_some_and(|s| !s.blocks.is_empty()) { Some(std::iter::once(m).chain(m.layers.iter()).map(|v| v.grid.clone()).collect()) } else { None };
        let feats = RefCell::new(arena.feats.clone());
        let raw = RefCell::new(arena.feats.iter().map(|f| (f.s as i64, f.u as i64)).collect());
        let mut z = BotHaz { arena, feats, raw, w, h, zones, at: HashMap::new(), cost: HashMap::new(), wall: HashSet::new(), crumble_cells, view };
        z.build_cells();
        Some(z)
    }

    /// the room's own hazards index for this map (Spleef reads its crumbling patches: s2_mini_core.rs)
    pub fn tr(&self) -> &Traps {
        &self.arena.traps
    }

    /// the copy's feature state into the room's list (once a tick: bots' thinks don't change it)
    /// the copy's feature state (room.feat) into the room's list, where it changed (bots' thinks don't change it)
    fn sync_st(&self, st: &[FeatState]) {
        let changed = { self.raw.borrow().iter().zip(st.iter()).any(|(r, s)| r.0 != s.s as i64 || r.1 != s.u) };
        if !changed {
            return;
        }
        let mut fs = self.feats.borrow_mut();
        let mut raw = self.raw.borrow_mut();
        for ((f, r), s) in fs.iter_mut().zip(raw.iter_mut()).zip(st.iter()) {
            f.s = s.s as u32;
            f.u = s.u as u32;
            *r = (s.s as i64, s.u);
        }
    }
    /// RCrumble.cells: patch n's tiles (y * w + x), ascending
    pub fn crumble_cells_of(&self, n: usize) -> &[i64] {
        &self.crumble_cells[n]
    }

    /// botHazards.ts build: each zone's cells, sampled over its cycle (a live one as if on: no state)
    fn build_cells(&mut self) {
        let (w, h) = (self.w, self.h);
        let mut at: HashMap<i64, Vec<usize>> = HashMap::new();
        let mut cost: HashMap<i64, f64> = HashMap::new();
        let mut wall: HashSet<i64> = HashSet::new();
        let add_cell = |at: &mut HashMap<i64, Vec<usize>>, cost: &mut HashMap<i64, f64>, k: i64, id: usize, c: f64| {
            let list = at.entry(k).or_default();
            if !list.contains(&id) {
                list.push(id);
            }
            *cost.entry(k).or_insert(0.0) += c;
        };
        let mut cells_of: Vec<Vec<i64>> = vec![vec![]; self.zones.len()];
        for id in 0..self.zones.len() {
            let zone = self.zones[id].clone();
            let base = zone.l * w * h;
            if zone.kind == ZK::Crumble {
                let xs: Vec<i64> = zone.cells.iter().map(|k| k % w).collect();
                let ys: Vec<i64> = zone.cells.iter().map(|k| k / w).collect();
                let span = (xs.iter().max().unwrap_or(&0) - xs.iter().min().unwrap_or(&0)).min(ys.iter().max().unwrap_or(&0) - ys.iter().min().unwrap_or(&0)) + 1;
                let cross_t = (span as f64 * TICK_RATE as f64) / 4.0;
                let warn = self.tr().crumbles[zone.n].warn as f64;
                let c = if self.tr().gravity { 0.0 } else if cross_t > warn * 0.6 { 8.0 } else { 2.0 };
                for &k in &zone.cells {
                    add_cell(&mut at, &mut cost, base + k, id, c);
                }
                cells_of[id] = zone.cells.clone();
                continue;
            }
            let mut hits: Vec<(i64, u32)> = vec![];
            let mut hit_ix: HashMap<i64, usize> = HashMap::new();
            let mut core: HashSet<i64> = HashSet::new();
            let n = if zone.period <= 1.0 { 1 } else { SAMPLES };
            for s in 0..n {
                let t = ((s as f64 * zone.period) / n as f64).floor();
                for k in self.cells_near(&zone, t, true) {
                    let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                    if !self.zone_hits(&zone, t, x, y, true, 0.3, 0, false, zone.live) {
                        continue;
                    }
                    match hit_ix.get(&k) {
                        Some(&i) => hits[i].1 += 1,
                        None => {
                            hit_ix.insert(k, hits.len());
                            hits.push((k, 1));
                        }
                    }
                    if self.zone_hits(&zone, t, x, y, true, 0.0, 0, false, zone.live) {
                        core.insert(k);
                    }
                }
            }
            for (k, c) in hits {
                cells_of[id].push(k);
                let duty = c as f64 / n as f64;
                let laser_team = zone.kind == ZK::Laser && self.tr().lasers[zone.n].team != 0;
                if duty >= 0.999 && !zone.live && zone.kind != ZK::Trap && !laser_team && (zone.kind != ZK::Sblock || core.contains(&k)) {
                    wall.insert(base + k);
                }
                add_cell(&mut at, &mut cost, base + k, id, if zone.live { if core.contains(&k) { 8.0 } else { 1.5 } } else { 1.0 + duty * 8.0 });
            }
        }
        for (z, c) in self.zones.iter_mut().zip(cells_of) {
            z.cells = c;
        }
        self.at = at;
        self.cost = cost;
        self.wall = wall;
    }

    /// the room's stage functions' feature list: none, the sampling's (no state), else the copy's
    fn with_fs<T>(&self, none: bool, f: impl FnOnce(&[Feat]) -> T) -> T {
        if none {
            f(&[])
        } else {
            f(&self.feats.borrow())
        }
    }
    /// a feature's state as the room has it (none: the sampling's "no state")
    fn st_of(&self, fs: &[Feat], i: Option<usize>) -> Option<(u32, u32)> {
        i.and_then(|i| fs.get(i)).map(|f| (f.s, f.u))
    }
    /// trackClock on the copy's own state (none: no state, the sampling's)
    fn clock(&self, k: usize, tick: f64, none: bool) -> f64 {
        let rt = &self.tr().tracks[k];
        if !rt.wired {
            return tick;
        }
        let st = if none { None } else { rt.feat.and_then(|f| self.raw.borrow().get(f).copied()) };
        let (s, u) = st.unwrap_or((rt.stop as i64, 0));
        let run = s & 1;
        let base = (s - run) as f64 / 2.0;
        if run != 0 {
            base + (tick - u as f64)
        } else {
            base
        }
    }
    /// posOf: where a hazard riding a track is at a tick (riderAt), else its own point
    fn pos_of(&self, b: &crate::room::traps::Base, t: f64, none: bool) -> (f64, f64) {
        match b.track {
            None => (b.x, b.y),
            Some(k) => {
                let rt = &self.tr().tracks[k];
                let d = ((if b.rev { -1.0 } else { 1.0 }) * b.spd.unwrap_or(rt.speed) * self.clock(k, t, none)) / 60.0 + b.at * rt.len;
                tracks::path_at(rt, d)
            }
        }
    }
    /// moverAt: a mover's middle at a tick (a crusher out along its way by crusherOut)
    fn mover_at(&self, n: usize, t: f64, none: bool) -> (f64, f64) {
        let m = &self.tr().movers[n];
        let (x, y) = self.pos_of(&m.b, t, none);
        if m.kind != MoverKind::Crusher {
            return (x, y);
        }
        let cyc = 1.max(m.rest + m.slam + m.hold + m.back) as f64;
        let k = (((t + m.phase as f64) % cyc) + cyc) % cyc;
        let (rest, slam, hold, back) = (m.rest as f64, m.slam as f64, m.hold as f64, m.back as f64);
        let out = if k < rest {
            0.0
        } else if k < rest + slam {
            let e = (k - rest) / slam;
            e * e
        } else if k < rest + slam + hold {
            1.0
        } else {
            1.0 - (k - rest - slam - hold) / back
        };
        let e = out * m.len;
        (x + m.b.ux * e, y + m.b.uy * e)
    }
    /// sawAt: a saw's middle at a tick
    fn saw_at(&self, n: usize, t: f64, none: bool) -> (f64, f64) {
        let s = &self.tr().saws[n];
        if s.b.track.is_some() {
            return self.pos_of(&s.b, t, none);
        }
        self.tr().saw_at(n, t, &[])
    }
    /// laserBeam: a laser riding a wired track whose sent state is below 0 has its track's entry put, for this call, as
    /// a running state with the same clock at this tick (the room's u32 holds that)
    fn laser_beam(&self, n: usize, t: f64, none: bool) -> (f64, f64, f64, f64) {
        let tr = self.tr();
        let l = &tr.lasers[n];
        if !none {
            if let Some(f) = l.b.track.filter(|&k| tr.tracks[k].wired).and_then(|k| tr.tracks[k].feat) {
                if self.raw.borrow().get(f).is_some_and(|r| r.0 < 0) {
                    let c = self.clock(l.b.track.unwrap(), t, false);
                    let mut fs = self.feats.borrow_mut();
                    let keep = (fs[f].s, fs[f].u);
                    fs[f].s = 1;
                    fs[f].u = (t - c) as u32;
                    drop(fs);
                    let out = tr.laser_beam(n, t, &self.feats.borrow());
                    let mut fs = self.feats.borrow_mut();
                    fs[f].s = keep.0;
                    fs[f].u = keep.1;
                    return out;
                }
            }
        }
        if none {
            tr.laser_beam(n, t, &[])
        } else {
            tr.laser_beam(n, t, &self.feats.borrow())
        }
    }
    fn crumble_stage(&self, n: usize, t: f64, fs: &[Feat]) -> u8 {
        let c = &self.tr().crumbles[n];
        let Some(f) = fs.get(c.feat) else { return 0 };
        if f.s == 0 {
            return 0;
        }
        let d = t - f.u as f64;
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

    /// the cells round where a zone is at tick t that it might hit (a bounding box with a margin)
    fn cells_near(&self, zone: &Zone, t: f64, none: bool) -> Vec<i64> {
        let pad = R + 1.0;
        let tr = self.tr();
        let (x0, y0, x1, y1) = match zone.kind {
            ZK::Laser => {
                let (ax, ay, bx, by) = self.laser_beam(zone.n, t, none);
                (jsnum::min(ax, bx) - pad, jsnum::min(ay, by) - pad, jsnum::max(ax, bx) + pad, jsnum::max(ay, by) + pad)
            }
            ZK::Trap => {
                let p = &tr.ptraps[zone.n];
                let (px, py) = self.pos_of(&p.b, t, none);
                let e = jsnum::max(p.hw, p.hh) * 1.42 + pad;
                (px - e, py - e, px + e, py + e)
            }
            ZK::Saw => {
                let (px, py) = self.saw_at(zone.n, t, none);
                let e = tr.saws[zone.n].r + pad;
                (px - e, py - e, px + e, py + e)
            }
            ZK::Mover => {
                let mv = &tr.movers[zone.n];
                let (px, py) = self.mover_at(zone.n, t, none);
                let e = jsnum::max(mv.hw, mv.hh) * 1.42 + pad;
                (px - e, py - e, px + e, py + e)
            }
            ZK::Sblock => {
                let b = &tr.spk.as_ref().unwrap().blocks[zone.n];
                (b.x as f64 - pad, b.y as f64 - pad, b.x as f64 + 1.0 + pad, b.y as f64 + 1.0 + pad)
            }
            ZK::Crumble => return zone.cells.clone(),
        };
        let mut out = vec![];
        let (ya, yb) = (jsnum::max(0.0, y0.floor()) as i64, jsnum::min((self.h - 1) as f64, y1.floor()) as i64);
        let (xa, xb) = (jsnum::max(0.0, x0.floor()) as i64, jsnum::min((self.w - 1) as f64, x1.floor()) as i64);
        for y in ya..=yb {
            for x in xa..=xb {
                out.push(y * self.w + x);
            }
        }
        out
    }

    /// zoneHits: does the zone hit a ball centred at (x, y) at tick t? none: no state (the sampling's); margin: how much
    /// nearer than a touch still counts; strict: only what really pops; force: as if it were on
    pub fn zone_hits(&self, zone: &Zone, t: f64, x: f64, y: f64, none: bool, margin: f64, team: u8, strict: bool, force: bool) -> bool {
        let tr = self.tr();
        // (the room's stage functions on the state as the room's u32 holds it: only a track's clock needs its sign)
        let fsb = || self.feats.borrow();
        match zone.kind {
            ZK::Laser => {
                let l = &tr.lasers[zone.n];
                if (l.team != 0 && l.team == team) || (!force && self.with_fs(none, |fs| tr.laser_stage(zone.n, t, fs)) < (if strict { 2 } else { 1 })) {
                    return false;
                }
                let (x0, y0, x1, y1) = self.laser_beam(zone.n, t, none);
                let d = R + 0.06 + margin;
                seg_dist2(x, y, x0, y0, x1, y1) < d * d
            }
            ZK::Trap => {
                let p = &tr.ptraps[zone.n];
                let s = if force { 2 } else { self.with_fs(none, |fs| tr.trap_stage(zone.n, t, fs)) };
                if s != 2 && (strict || s != 1) {
                    return false;
                }
                let (px, py) = self.pos_of(&p.b, t, none);
                let (dx, dy) = (x - px, y - py);
                tracks::circle_box_depth(dx * p.b.ux + dy * p.b.uy, -dx * p.b.uy + dy * p.b.ux, p.hw - 0.1, p.hh - 0.1, R) > 0.15 - margin
            }
            ZK::Saw => {
                let (sx, sy) = self.saw_at(zone.n, t, none);
                let d = R + tr.saws[zone.n].r + margin;
                (x - sx) * (x - sx) + (y - sy) * (y - sy) < d * d
            }
            ZK::Mover => {
                let mv = &tr.movers[zone.n];
                if !mv.solid {
                    return false;
                }
                for dt in [0.0, 15.0] {
                    let (mx, my) = self.mover_at(zone.n, t + dt, none);
                    let (dx, dy) = (x - mx, y - my);
                    if tracks::circle_box_depth(dx * mv.b.ux + dy * mv.b.uy, -dx * mv.b.uy + dy * mv.b.ux, mv.hw, mv.hh, R) > -margin {
                        return true;
                    }
                }
                false
            }
            ZK::Crumble => {
                if tr.gravity {
                    return false;
                }
                if self.with_fs(none, |fs| self.crumble_stage(zone.n, t, fs)) < 2 {
                    return false;
                }
                zone.cells.contains(&(y.floor() as i64 * self.w + x.floor() as i64))
            }
            ZK::Sblock => {
                let sys = tr.spk.as_ref().unwrap();
                let b = &sys.blocks[zone.n];
                if !force {
                    let st = if sys.feat >= 0 && !none { self.st_of(&fsb(), Some(sys.feat as usize)) } else { None };
                    let s = spikes::block_stage(sys, b, t, st, &|k| if none { None } else { self.st_of(&fsb(), Some(k)) });
                    if s != 2 && (strict || s != 1) {
                        return false;
                    }
                }
                let d = R + spikes::SPIKE_HIT + margin + 0.1;
                spikes::box_gap2(b.x as f64, b.y as f64, x, y) < d * d
            }
        }
    }

    /// cellDanger: is the cell (x, y) on layer l dangerous at any tick from t0 to t1 (sampled every few ticks)?
    pub fn cell_danger(&self, l: i64, x: i64, y: i64, t0: f64, t1: f64, team: u8) -> bool {
        let Some(ids) = self.at.get(&(l * self.w * self.h + y * self.w + x)) else { return false };
        for &id in ids {
            let zone = &self.zones[id];
            let mut t = t0.floor();
            while t <= t1 {
                if self.zone_hits(zone, t, x as f64 + 0.5, y as f64 + 0.5, false, 0.35, team, false, false) {
                    return true;
                }
                t += 4.0;
            }
            if self.zone_hits(zone, t1.floor(), x as f64 + 0.5, y as f64 + 0.5, false, 0.35, team, false, false) {
                return true;
            }
        }
        false
    }
    /// pointDanger: is a point dangerous at tick t (the reflex's test, a little wider than a touch)?
    pub fn point_danger(&self, l: i64, x: f64, y: f64, t: f64, margin: f64, team: u8, strict: bool) -> bool {
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        for yy in cy - 1..=cy + 1 {
            for xx in cx - 1..=cx + 1 {
                if xx < 0 || yy < 0 || xx >= self.w || yy >= self.h {
                    continue;
                }
                let Some(ids) = self.at.get(&(l * self.w * self.h + yy * self.w + xx)) else { continue };
                for &id in ids {
                    if self.zone_hits(&self.zones[id], t, x, y, false, margin, team, strict, false) {
                        return true;
                    }
                }
            }
        }
        false
    }
    /// hazardsAround: does any hazard reach near (x, y) on layer l (within r cells)?
    pub fn hazards_around(&self, l: i64, x: f64, y: f64, r: i64) -> bool {
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        for yy in cy - r..=cy + r {
            for xx in cx - r..=cx + r {
                if xx >= 0 && yy >= 0 && xx < self.w && yy < self.h && self.at.contains_key(&(l * self.w * self.h + yy * self.w + xx)) {
                    return true;
                }
            }
        }
        false
    }
    /// is the cell (stacked index, one floor) one a hazard reaches? (bot.ts onHz)
    pub fn on_hz(&self, l: i64, x: i64, y: i64) -> bool {
        self.at.contains_key(&(l * self.w * self.h + y * self.w + x))
    }

    /// trapGridCosts: a still hazard that's always there is wall; anywhere else a hazard reaches costs by its duty
    pub fn grid_costs(&self, layer: i64, cost: &mut [f32]) {
        let base = layer * self.w * self.h;
        for (&k, &c) in &self.cost {
            if k < base || k >= base + self.w * self.h {
                continue;
            }
            let i = (k - base) as usize;
            if cost[i] == f32::INFINITY {
                continue;
            }
            cost[i] = if self.wall.contains(&k) { f32::INFINITY } else { (cost[i] as f64 + c) as f32 };
        }
    }

    /// trapCircles: what of the hazards near (px, py) pops now or within a moment, as circles (x, y, radius, kind 0)
    pub fn trap_circles(&self, l: i64, team: u8, px: f64, py: f64, t: f64, out: &mut Vec<f64>) {
        let near = |x: f64, y: f64| (x - px).abs() < 7.0 && (y - py).abs() < 7.0;
        let fsb = || self.feats.borrow();
        let tr = self.tr();
        for zone in &self.zones {
            if zone.l != l {
                continue;
            }
            match zone.kind {
                ZK::Laser => {
                    let ll = &tr.lasers[zone.n];
                    if (ll.team != 0 && ll.team == team) || (tr.laser_stage(zone.n, t, &fsb()) == 0 && tr.laser_stage(zone.n, t + 20.0, &fsb()) == 0) {
                        continue;
                    }
                    let (x0, y0, x1, y1) = self.laser_beam(zone.n, t, false);
                    let len = jsnum::hypot(x1 - x0, y1 - y0);
                    let n = (len / 0.4).ceil();
                    let mut i = 0.0;
                    while i <= n {
                        let d = jsnum::max(1.0, n);
                        let (x, y) = (x0 + ((x1 - x0) * i) / d, y0 + ((y1 - y0) * i) / d);
                        if near(x, y) {
                            out.extend_from_slice(&[x, y, R + 0.26, 0.0]);
                        }
                        i += 1.0;
                    }
                }
                ZK::Trap => {
                    let (s0, s1) = (tr.trap_stage(zone.n, t, &fsb()), tr.trap_stage(zone.n, t + 20.0, &fsb()));
                    if s0 != 1 && s0 != 2 && s1 != 1 && s1 != 2 {
                        continue;
                    }
                    let p = &tr.ptraps[zone.n];
                    let (x, y) = self.pos_of(&p.b, t, false);
                    if near(x, y) {
                        out.extend_from_slice(&[x, y, R + jsnum::min(p.hw, p.hh) - 0.1, 0.0]);
                    }
                }
                ZK::Saw => {
                    for dt in [0.0, 12.0, 24.0, 36.0] {
                        let (x, y) = self.saw_at(zone.n, t + dt, false);
                        if near(x, y) {
                            out.extend_from_slice(&[x, y, R + tr.saws[zone.n].r + 0.1, 0.0]);
                        }
                    }
                }
                ZK::Mover => {
                    let m = &tr.movers[zone.n];
                    if !m.solid {
                        continue;
                    }
                    for dt in [0.0, 20.0] {
                        let (x, y) = self.mover_at(zone.n, t + dt, false);
                        if !near(x, y) {
                            continue;
                        }
                        let long = m.hw >= m.hh;
                        let (half, r) = (jsnum::max(m.hw, m.hh), jsnum::min(m.hw, m.hh));
                        let (ux, uy) = if long { (m.b.ux, m.b.uy) } else { (-m.b.uy, m.b.ux) };
                        let mut s = -half + r;
                        while s <= half - r + 1e-6 {
                            out.extend_from_slice(&[x + ux * s, y + uy * s, R * 0.6 + r, 0.0]);
                            s += jsnum::max(0.3, r);
                        }
                    }
                }
                ZK::Sblock => {
                    let sys = tr.spk.as_ref().unwrap();
                    let b = &sys.blocks[zone.n];
                    let st = if sys.feat >= 0 { self.st_of(&fsb(), Some(sys.feat as usize)) } else { None };
                    let fs = |k: usize| self.st_of(&fsb(), Some(k));
                    let (s0, s1) = (spikes::block_stage(sys, b, t, st, &fs), spikes::block_stage(sys, b, t + 20.0, st, &fs));
                    if s0 != 1 && s0 != 2 && s1 != 1 && s1 != 2 {
                        continue;
                    }
                    let (x, y) = (b.x as f64 + 0.5, b.y as f64 + 0.5);
                    if near(x, y) {
                        out.extend_from_slice(&[x, y, 0.5 + R + 0.08, 0.0]);
                    }
                }
                ZK::Crumble => {
                    if tr.gravity {
                        continue;
                    }
                    if self.crumble_stage(zone.n, t, &fsb()) == 0 {
                        continue;
                    }
                    for &k in &zone.cells {
                        let (x, y) = ((k % self.w) as f64 + 0.5, (k / self.w) as f64 + 0.5);
                        if near(x, y) {
                            out.extend_from_slice(&[x, y, 0.5 + R * 0.4, 0.0]);
                        }
                    }
                }
            }
        }
    }

    /// segHazard: does a straight run from a to b cross a hazard's cells that are dangerous within `ahead` ticks, or a
    /// crumbling floor at all?
    pub fn seg_hazard(&self, l: i64, team: u8, ax: f64, ay: f64, bx: f64, by: f64, t: f64, ahead: f64) -> bool {
        let len = jsnum::hypot(bx - ax, by - ay);
        let n = jsnum::max(1.0, (len / 0.3).ceil());
        let base = l * self.w * self.h;
        let mut i = 0.0;
        while i <= n {
            let (x, y) = (ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
            i += 1.0;
            let (cx, cy) = (x.floor() as i64, y.floor() as i64);
            if cx < 0 || cy < 0 || cx >= self.w || cy >= self.h {
                continue;
            }
            let Some(ids) = self.at.get(&(base + cy * self.w + cx)) else { continue };
            for &id in ids {
                let zone = &self.zones[id];
                if zone.kind == ZK::Crumble {
                    return true;
                }
                let mut dt = 0.0;
                while dt <= ahead {
                    if self.zone_hits(zone, t + dt, x, y, false, 0.25, team, false, false) {
                        return true;
                    }
                    dt += 6.0;
                }
            }
        }
        false
    }

    /// hazardDodge: rolling on as we are (and as the keys we mean to press would take us), does a hazard hit us within
    /// the next `ahead` ticks? Then the way to press, of the eight and none, that stays clear longest and goes most
    /// our way: (x, y, brake); None when nothing's coming
    pub fn hazard_dodge(&self, l: i64, team: u8, px: f64, py: f64, vx: f64, vy: f64, t: f64, want_x: f64, want_y: f64, accel: f64, top: f64, keys: Option<i64>, ahead0: f64) -> Option<(f64, f64, bool)> {
        let sp0 = jsnum::hypot(vx, vy);
        if !self.hazards_around(l, px, py, jsnum::min(8.0, 3.0 + sp0.ceil()) as i64) {
            return None;
        }
        let mut ahead = jsnum::max(ahead0, jsnum::min(110.0, jsnum::round((sp0 / accel) * TICK_RATE as f64) + 12.0));
        let tr = self.tr();
        let fsb = || self.feats.borrow();
        // (what we'd set off ourselves: triggered traps and crumbling floors near us that are ready, with their warning)
        let mut sets: Vec<(usize, f64)> = vec![];
        let (w, base, cx0, cy0) = (self.w, l * self.w * self.h, px.floor() as i64, py.floor() as i64);
        for yy in cy0 - 3..=cy0 + 3 {
            for xx in cx0 - 3..=cx0 + 3 {
                if xx < 0 || yy < 0 || xx >= w || yy >= self.h {
                    continue;
                }
                let Some(ids) = self.at.get(&(base + yy * w + xx)) else { continue };
                for &id in ids {
                    if sets.iter().any(|q| q.0 == id) {
                        continue;
                    }
                    let zone = &self.zones[id];
                    if zone.kind == ZK::Trap && tr.ptraps[zone.n].mode == TrapMode::Triggered && tr.trap_stage(zone.n, t, &fsb()) == 0 {
                        sets.push((id, tr.ptraps[zone.n].warn as f64));
                    } else if zone.kind == ZK::Crumble && !tr.gravity && self.crumble_stage(zone.n, t, &fsb()) == 0 {
                        sets.push((id, tr.crumbles[zone.n].warn as f64));
                    }
                }
            }
        }
        let on_it = |id: usize, x: f64, y: f64| -> bool {
            let zone = &self.zones[id];
            if zone.kind == ZK::Crumble {
                return zone.cells.contains(&(y.floor() as i64 * w + x.floor() as i64));
            }
            if zone.kind != ZK::Trap {
                return false;
            }
            let p = &tr.ptraps[zone.n];
            let (qx, qy) = self.pos_of(&p.b, t, false);
            let (dx, dy) = (x - qx, y - qy);
            tracks::circle_box_depth(dx * p.b.ux + dy * p.b.uy, -dx * p.b.uy + dy * p.b.ux, p.hw - 0.1, p.hh - 0.1, R) > 0.05
        };
        if !sets.is_empty() {
            ahead = jsnum::max(ahead, 84.0);
        }
        let view = self.view.as_ref();
        let blocked = |x: f64, y: f64| -> bool {
            let r = R - 0.03;
            let vs = view.unwrap();
            let v = usize::try_from(l).ok().and_then(|l| vs.get(l)).unwrap_or(&vs[0]);
            for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
                for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                    let c = if cx < 0 || cy < 0 || cx >= w || cy >= self.h { '#' } else { v[cy as usize][cx as usize] };
                    if is_solid_char(c) && spikes::box_gap2(cx as f64, cy as f64, x, y) < r * r {
                        return true;
                    }
                }
            }
            false
        };
        let dt = 1.0 / TICK_RATE as f64;
        let first_hit = |ax: f64, ay: f64| -> f64 {
            let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
            let mut since = vec![-1.0f64; sets.len()];
            let mut i = 1.0;
            while i <= ahead {
                u += ax * accel * dt;
                v += ay * accel * dt;
                let s = jsnum::hypot(u, v);
                if s > top {
                    u *= top / s;
                    v *= top / s;
                }
                if view.is_some() {
                    if blocked(x + u * dt, y) {
                        u = 0.0;
                    }
                    if blocked(x + u * dt, y + v * dt) {
                        v = 0.0;
                    }
                }
                x += u * dt;
                y += v * dt;
                if (i as i64) % 2 != 0 {
                    i += 1.0;
                    continue;
                }
                if self.point_danger(l, x, y, t + i, 0.12, team, true) {
                    return i;
                }
                for j in 0..sets.len() {
                    if !on_it(sets[j].0, x, y) {
                        continue;
                    }
                    if since[j] < 0.0 {
                        since[j] = i;
                    } else if i - since[j] >= sets[j].1 - 6.0 {
                        return i;
                    }
                }
                i += 1.0;
            }
            f64::INFINITY
        };
        let wl = {
            let h = jsnum::hypot(want_x, want_y);
            if h == 0.0 || h.is_nan() {
                1.0
            } else {
                h
            }
        };
        let mine = match keys {
            Some(k) => {
                let kx = (if k & 8 != 0 { 1.0 } else { 0.0 }) - (if k & 4 != 0 { 1.0 } else { 0.0 });
                let ky = (if k & 2 != 0 { 1.0 } else { 0.0 }) - (if k & 1 != 0 { 1.0 } else { 0.0 });
                let kl = {
                    let h = jsnum::hypot(kx, ky);
                    if h == 0.0 {
                        1.0
                    } else {
                        h
                    }
                };
                first_hit(kx / kl, ky / kl)
            }
            None => jsnum::min(first_hit(want_x / wl, want_y / wl), first_hit(0.0, 0.0)),
        };
        if mine == f64::INFINITY {
            return None;
        }
        let mut best: Option<(f64, f64, bool)> = None;
        let mut best_score = f64::NEG_INFINITY;
        let opts: [(f64, f64); 9] = [(0.0, 0.0), (1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0), (0.707, 0.707), (-0.707, 0.707), (0.707, -0.707), (-0.707, -0.707)];
        // (spike block maps: already too close to one, every way hits at once: the way out is the one clear soonest)
        if view.is_some() && self.point_danger(l, px, py, t, 0.12, team, true) {
            for (ax, ay) in opts {
                let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
                let mut out = 60.0;
                for i in 1..=40 {
                    u += ax * accel / TICK_RATE as f64;
                    v += ay * accel / TICK_RATE as f64;
                    if blocked(x + u / TICK_RATE as f64, y) {
                        u = 0.0;
                    }
                    if blocked(x + u / TICK_RATE as f64, y + v / TICK_RATE as f64) {
                        v = 0.0;
                    }
                    x += u / TICK_RATE as f64;
                    y += v / TICK_RATE as f64;
                    if !self.point_danger(l, x, y, t + i as f64, 0.12, team, true) {
                        out = i as f64;
                        break;
                    }
                }
                let score = -out + ((ax * want_x + ay * want_y) / wl) * 0.5;
                if score > best_score {
                    best_score = score;
                    best = Some((ax, ay, ax == 0.0 && ay == 0.0));
                }
            }
            return best;
        }
        for (ax, ay) in opts {
            let brake = ax == 0.0 && ay == 0.0;
            let sp = jsnum::hypot(vx, vy);
            let (bx, by) = if brake && sp > 0.3 { (-vx / sp, -vy / sp) } else { (ax, ay) };
            let h = first_hit(bx, by);
            let along = (bx * want_x + by * want_y) / wl;
            let score = (if h == f64::INFINITY { 1000.0 } else { h }) + along * 6.0;
            if score > best_score {
                best_score = score;
                best = Some((bx, by, brake));
            }
        }
        best
    }
}

/// keysFor: the keys for a way to press (a unit vector)
pub fn keys_for(x: f64, y: f64) -> i64 {
    (if x > 0.3 { 8 } else if x < -0.3 { 4 } else { 0 }) | (if y > 0.3 { 2 } else if y < -0.3 { 1 } else { 0 })
}

/// traps.ts segDist2
fn seg_dist2(px: f64, py: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (ex, ey) = (bx - ax, by - ay);
    let l2 = ex * ex + ey * ey;
    let k = if l2 > 0.0 { jsnum::max(0.0, jsnum::min(1.0, ((px - ax) * ex + (py - ay) * ey) / l2)) } else { 0.0 };
    let (qx, qy) = (ax + ex * k - px, ay + ey * k - py);
    qx * qx + qy * qy
}

/* ---------- the free functions brain-dungeon's hooks call (st: the copy's room.feat) ---------- */

/// cellDanger
pub fn cell_danger(z: &BotHaz, l: i64, x: i64, y: i64, t0: f64, t1: f64, st: &[FeatState], team: u8) -> bool {
    z.sync_st(st);
    z.cell_danger(l, x, y, t0, t1, team)
}
/// pointDanger
pub fn point_danger(z: &BotHaz, l: i64, x: f64, y: f64, t: f64, st: &[FeatState], margin: f64, team: u8, strict: bool) -> bool {
    z.sync_st(st);
    z.point_danger(l, x, y, t, margin, team, strict)
}
/// hazardsAround
pub fn hazards_around(z: &BotHaz, l: i64, x: f64, y: f64, r: i64) -> bool {
    z.hazards_around(l, x, y, r)
}
/// whether any hazard's cells include this one (hz.at.has: planRoute's onHz)
pub fn on_hz(z: &BotHaz, l: i64, x: i64, y: i64) -> bool {
    z.on_hz(l, x, y)
}
/// hazardDodge (ahead: its default, 42)
pub fn hazard_dodge(z: &BotHaz, l: i64, team: u8, px: f64, py: f64, vx: f64, vy: f64, t: f64, st: &[FeatState], want_x: f64, want_y: f64, accel: f64, top: f64, keys: Option<i64>) -> Option<(f64, f64, bool)> {
    z.sync_st(st);
    let out = z.hazard_dodge(l, team, px, py, vx, vy, t, want_x, want_y, accel, top, keys, 42.0);
    if out.is_some() {
        cov(3);
    }
    out
}
/// trapGridCosts on the map's hazards (botHazFor's)
pub fn trap_grid_costs(def: &Value, layer: i64, cost: &mut [f32]) {
    if let Some(z) = bot_haz_for(def) {
        z.grid_costs(layer, cost);
    }
}
/// trapCircles
pub fn trap_circles(z: &BotHaz, l: i64, team: u8, px: f64, py: f64, t: f64, st: &[FeatState], out: &mut Vec<f64>) {
    z.sync_st(st);
    let n0 = out.len();
    z.trap_circles(l, team, px, py, t, out);
    if out.len() > n0 {
        cov(2);
    }
}
/// segHazard (ahead: its default, 60)
pub fn seg_hazard(z: &BotHaz, l: i64, team: u8, ax: f64, ay: f64, bx: f64, by: f64, t: f64, st: &[FeatState]) -> bool {
    z.sync_st(st);
    let hit = z.seg_hazard(l, team, ax, ay, bx, by, t, 60.0);
    if hit {
        cov(1);
    }
    hit
}
/// crumbleStage of patch n at tick t with the room's feature states (Spleef reads it too)
pub fn crumble_stage_of(z: &BotHaz, n: usize, t: f64, st: &[FeatState]) -> u8 {
    z.sync_st(st);
    z.crumble_stage(n, t, &z.feats.borrow())
}

/// gravityDodge: the reflex for the keys a gravity bot means to press (left, right, jump): better keys, or -1 to keep
/// them. `solid`: the ball's layer's tile at a point is solid or diagonal (or off the map)
#[allow(clippy::too_many_arguments)]
pub fn gravity_dodge(z: &BotHaz, gravity: f64, l: i64, team: u8, px: f64, py: f64, vx: f64, vy: f64, t: f64, st: &[FeatState], keys: i64, gravity_accel: f64, gravity_max_speed: f64, jump_speed: f64, solid: &dyn Fn(f64, f64) -> bool) -> i64 {
    if !hazards_around(z, l, px, py, 6) {
        return -1;
    }
    let g = if gravity == 0.0 || gravity.is_nan() { 10.0 } else { gravity };
    let dt = 1.0 / (TICK_RATE as f64);
    let ahead = jsnum::max(54.0, jsnum::min(100.0, jsnum::round((vx.abs() / gravity_accel) * (TICK_RATE as f64)) + 18.0));
    let grounded = |x: f64, y: f64| solid(x, y + R + 0.08) || solid(x - R * 0.7, y + R + 0.08) || solid(x + R * 0.7, y + R + 0.08);
    let run = |k: i64| -> f64 {
        let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
        let dir = (if k & 8 != 0 { 1.0 } else { 0.0 }) - (if k & 4 != 0 { 1.0 } else { 0.0 });
        let mut jumped = false;
        let mut i = 1.0;
        while i <= ahead {
            if dir != 0.0 {
                u = jsnum::max(-gravity_max_speed, jsnum::min(gravity_max_speed, u + dir * gravity_accel * dt));
            }
            if k & 1 != 0 && !jumped && grounded(x, y) {
                v = -jump_speed;
                jumped = true;
            }
            v += g * dt;
            let (mut nx, mut ny) = (x + u * dt, y + v * dt);
            if solid(nx + jsnum::sign(u) * R, ny) {
                u = 0.0;
                nx = x;
            }
            if v > 0.0 && solid(nx, ny + R) {
                v = 0.0;
                ny = (ny + R).floor() - R - 0.001;
            } else if v < 0.0 && solid(nx, ny - R) {
                v = 0.0;
                ny = y;
            }
            x = nx;
            y = ny;
            if (i as i64) % 2 == 0 && point_danger(z, l, x, y, t + i, st, 0.12, team, true) {
                return i;
            }
            i += 1.0;
        }
        f64::INFINITY
    };
    let mine = run(keys);
    if mine == f64::INFINITY {
        return -1;
    }
    cov(4);
    let (mut best, mut bs) = (keys, mine);
    for k in [0, 4, 8, 1, 5, 9] {
        let h = run(k);
        let s = h + if (k & 12) == (keys & 12) { 0.5 } else { 0.0 };
        if s > bs {
            bs = s;
            best = k;
        }
    }
    best
}

#[cfg(test)]
mod layer_tests {
    /// brain-last2: a multi-layer map's hazards for bots, each on its own floor (lmini-boss-grav: crumbling floor on
    /// its plane layer, a platform on the ground)
    #[test]
    fn layered_hazards() {
        let s = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/maps/lmini-boss-grav.json")).unwrap();
        let def: serde_json::Value = serde_json::from_str(&s).unwrap();
        let z = super::bot_haz_for(&def).expect("hazards on a layered map");
        let cr: Vec<&super::Zone> = z.zones.iter().filter(|z| z.kind == super::ZK::Crumble).collect();
        assert!(cr.iter().any(|c| c.l == 0) && cr.iter().any(|c| c.l == 1) && cr.iter().all(|c| !c.cells.is_empty()), "{:?}", z.zones);
        assert!(z.zones.iter().any(|z| z.kind == super::ZK::Mover && z.l == 0));
        let (w, h) = (z.w, z.h);
        assert!(cr.iter().all(|c| c.cells.iter().all(|&k| z.on_hz(c.l, k % w, k / w) && k < w * h)));
        // (the brain's parse lines up with the room's: each track's feature once, after every layer's tiles)
        let pm = super::ParsedMap::parse(&def);
        assert_eq!(pm.features.iter().filter(|f| f.kind == super::super::view::FeatType::Track).count(), 1);
        assert_eq!(pm.features.last().map(|f| f.kind), Some(super::super::view::FeatType::Track));
    }
}
