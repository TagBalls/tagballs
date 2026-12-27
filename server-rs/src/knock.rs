//! Knockout (shared/knock.ts, shared/knockEdge.ts, server/knockKit.ts, server/modes/knock.ts, server/minis/groupK.ts):
//! small balls on a platform over the void. A ball whose centre stays over the void (empty space ' ', off the map, past
//! the platform's smooth edge, or a ring the void has crept in) for KNOCK.fall ticks drops out of the round; broken
//! crumbling floor drops it at once (traps.rs). Last ball on (or the last team with balls on) wins the round; first to
//! the host's rounds to win (5), or the most at the clock (a tie plays one more round). No tagging: bumps, Heavy, ropes
//! and arrows (abilities.rs, arrows.rs) do the work.
//! - Maps with crumbling floor lose their edge ring by ring from KNOCK.shrinkAt into a round, outermost first
//!   (knockKit edgeStep: each patch's distance through crumbling floor from the void).
//! - The void creeps in on every map from KNOCK.creepAt, one oval ring at a time round the arena's middle (knockCrept),
//!   so a round always ends; when everyone left would drop on the same tick, the one nearest the middle stays.
//! - Sumo (MapDef.sumo): Heavy alone, each ball on its own starting mark, the creep sooner and faster, best of 5.
//! - The mini-game (`knockout`): one round of the same rules, the frame mini.rs's (an elimination game).
//! The bots think in the bot brain: the block carries the state, who is in the round and the edge's rings gone
//! (modebrain.rs, brainx.rs; the abilities' "a" and "w" are abilities.rs ab_brain's).
//! The smooth edge (KNOCK_SMOOTH_LIVE): the floor's outline traced through the tile centres (marching squares), blurred
//! along its length the "twicing" way, each point kept within EDGE.keep of the trace, then a light blur; a point is floor
//! inside the loops (even-odd); tiles the outline doesn't touch answer from their char. Only + - * / and sqrt, as Node.
use super::*;
use serde_json::{json, Value};
use std::collections::HashMap;

/// shared/knock.ts KNOCK (ticks)
pub const HOLD: u32 = 90;
pub const GAP: u32 = 150;
pub const FALL: u32 = 24;
pub const SHRINK_AT: u32 = 20 * 60;
pub const SHRINK_EVERY: u32 = 3 * 60;
pub const CREEP_AT: u32 = 35 * 60;
pub const CREEP_EVERY: u32 = 3 * 60;
pub const FINAL_CAP: u32 = 90 * 60;
const MARGIN: f64 = 2.5;
const SUMO_HOLD: u32 = 3 * 60;
const SUMO_CREEP_AT: u32 = 8 * 60;
const SUMO_CREEP_EVERY: u32 = 72;
const SUMO_WINS: f64 = 3.0;
/// knockEdge.ts EDGE
const EDGE_PASSES: usize = 14;
const EDGE_KEEP: f64 = 0.45;
const EDGE_AFTER: usize = 3;
const EDGE_MIN_AREA: f64 = 0.3;

/// a map of the game: the main mode, or the mini-game
pub(crate) fn is_knock_def(def: &Value) -> bool {
    def["mode"].as_str() == Some("knock") || (def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("knockout"))
}
/// isSumoDef
pub(crate) fn is_sumo(def: &Value) -> bool {
    def["mode"].as_str() == Some("knock") && crate::objects::truthy(&def["sumo"])
}
fn creep_every_of(def: &Value) -> u32 {
    if is_sumo(def) { SUMO_CREEP_EVERY } else { CREEP_EVERY }
}
/// creepLevel: how many rings the void has crept in at tick t
fn creep_level(creep: u32, t: u32, every: u32) -> u32 {
    if creep == 0 || t < creep { 0 } else { 1 + (t - creep) / every }
}

/// the map's grid as the game reads it, with the per-map smooth edge and oval
#[derive(Clone, Debug, Default)]
pub struct Arena {
    w: i64,
    h: i64,
    grid: Vec<Vec<char>>,
    /// knockEdge: per tile 1 where the outline passes; per row the outline's segments crossing it
    edge: Vec<u8>,
    rows: Vec<Vec<f64>>,
    /// knockArena (with KNOCK.margin) and knockOval (cx, cy, ax, ay, rings)
    arena: Option<(f64, f64, f64, f64)>,
    oval: Option<(f64, f64, f64, f64, f64)>,
}
fn void_char(c: Option<char>) -> bool {
    c == Some(' ')
}
impl Arena {
    pub fn of(grid: &[Vec<char>]) -> Arena {
        let h = grid.len() as i64;
        let w = grid.iter().map(|r| r.len()).max().unwrap_or(0) as i64;
        let mut a = Arena { w, h, grid: grid.to_vec(), ..Default::default() };
        a.arena = a.find_arena();
        a.oval = a.arena.map(|(x0, y0, x1, y1)| {
            let k = MARGIN;
            let (x0, x1, y0, y1) = (x0 + k, x1 - k, y0 + k, y1 - k);
            let ax = 1f64.max((x1 - x0) / 2.0);
            let ay = 1f64.max((y1 - y0) / 2.0);
            ((x0 + x1) / 2.0, (y0 + y1) / 2.0, ax, ay, ax.min(ay).ceil())
        });
        a.build_edge();
        a
    }
    fn at(&self, x: i64, y: i64) -> Option<char> {
        if x < 0 || y < 0 {
            return None;
        }
        self.grid.get(y as usize).and_then(|r| r.get(x as usize)).copied()
    }
    /// knockVoid: empty space, or off the map
    pub fn void_tile(&self, x: f64, y: f64) -> bool {
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        if cx < 0 || cy < 0 || cx >= self.w || cy >= self.h {
            return true;
        }
        void_char(self.at(cx, cy))
    }
    /// knockArena: every tile that isn't void, with KNOCK.margin round it
    fn find_arena(&self) -> Option<(f64, f64, f64, f64)> {
        let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
        for y in 0..self.h {
            for x in 0..self.w {
                if void_char(self.at(x, y)) {
                    continue;
                }
                let (fx, fy) = (x as f64, y as f64);
                if fx < x0 {
                    x0 = fx;
                }
                if fy < y0 {
                    y0 = fy;
                }
                if fx + 1.0 > x1 {
                    x1 = fx + 1.0;
                }
                if fy + 1.0 > y1 {
                    y1 = fy + 1.0;
                }
            }
        }
        if !x0.is_finite() {
            return None;
        }
        Some((x0 - MARGIN, y0 - MARGIN, x1 + MARGIN, y1 + MARGIN))
    }
    /// the arena box's middle (else the map's)
    pub(crate) fn middle(&self) -> (f64, f64) {
        match self.arena {
            Some((x0, y0, x1, y1)) => ((x0 + x1) / 2.0, (y0 + y1) / 2.0),
            None => (self.w as f64 / 2.0, self.h as f64 / 2.0),
        }
    }
    fn solid(&self, x: i64, y: i64) -> bool {
        x >= 0 && y >= 0 && x < self.w && y < self.h && !void_char(self.at(x, y))
    }
    /// knockEdge.ts trace: the outline through the tile centres, in half tiles, chained into loops
    fn trace(&self) -> Vec<Vec<f64>> {
        let mut segs: Vec<[i64; 4]> = vec![];
        for j in -1..self.h {
            for i in -1..self.w {
                let (tl, tr, br, bl) = (self.solid(i, j), self.solid(i + 1, j), self.solid(i + 1, j + 1), self.solid(i, j + 1));
                let t = [2 * i + 2, 2 * j + 1];
                let r = [2 * i + 3, 2 * j + 2];
                let b = [2 * i + 2, 2 * j + 3];
                let l = [2 * i + 1, 2 * j + 2];
                if tl && br && !tr && !bl {
                    segs.push([t[0], t[1], l[0], l[1]]);
                    segs.push([r[0], r[1], b[0], b[1]]);
                    continue;
                }
                if tr && bl && !tl && !br {
                    segs.push([t[0], t[1], r[0], r[1]]);
                    segs.push([l[0], l[1], b[0], b[1]]);
                    continue;
                }
                let mut cut: Vec<[i64; 2]> = vec![];
                if tl != tr {
                    cut.push(t);
                }
                if tr != br {
                    cut.push(r);
                }
                if br != bl {
                    cut.push(b);
                }
                if bl != tl {
                    cut.push(l);
                }
                if cut.len() == 2 {
                    segs.push([cut[0][0], cut[0][1], cut[1][0], cut[1][1]]);
                }
            }
        }
        let key = |x: i64, y: i64| (y + 4) * 65536 + (x + 4);
        let mut at: HashMap<i64, Vec<usize>> = HashMap::new();
        for (n, s) in segs.iter().enumerate() {
            for k in [key(s[0], s[1]), key(s[2], s[3])] {
                at.entry(k).or_default().push(n);
            }
        }
        let mut used = vec![false; segs.len()];
        let mut loops = vec![];
        for n0 in 0..segs.len() {
            if used[n0] {
                continue;
            }
            let mut pts: Vec<f64> = vec![];
            let (mut n, mut x, mut y) = (n0, segs[n0][0], segs[n0][1]);
            loop {
                used[n] = true;
                pts.push(x as f64 / 2.0);
                pts.push(y as f64 / 2.0);
                let s = segs[n];
                let (nx, ny) = if s[0] == x && s[1] == y { (s[2], s[3]) } else { (s[0], s[1]) };
                let next = at.get(&key(nx, ny)).and_then(|l| l.iter().copied().find(|&k| !used[k]));
                x = nx;
                y = ny;
                match next {
                    Some(k) => n = k,
                    None => break,
                }
            }
            if pts.len() >= 6 {
                loops.push(pts);
            }
        }
        loops
    }
    /// knockEdge: the smooth loops, the tiles they pass through, each row's segments
    fn build_edge(&mut self) {
        let (w, h) = (self.w, self.h);
        let mut edge = vec![0u8; (w * h) as usize];
        let mut rows: Vec<Vec<f64>> = vec![vec![]; h as usize];
        let mark = |edge: &mut Vec<u8>, ax: f64, ay: f64, bx: f64, by: f64| {
            let x0 = 0f64.max(ax.min(bx).floor()) as i64;
            let x1 = ((w - 1) as f64).min(ax.max(bx).floor()) as i64;
            let y0 = 0f64.max(ay.min(by).floor()) as i64;
            let y1 = ((h - 1) as f64).min(ay.max(by).floor()) as i64;
            for y in y0..=y1 {
                for x in x0..=x1 {
                    edge[(y * w + x) as usize] = 1;
                }
            }
        };
        for raw in self.trace() {
            let q = smooth(&raw);
            let n = q.len() / 2;
            for i in 0..n {
                let j = (i + 1) % n;
                mark(&mut edge, raw[i * 2], raw[i * 2 + 1], raw[j * 2], raw[j * 2 + 1]);
                mark(&mut edge, q[i * 2], q[i * 2 + 1], q[j * 2], q[j * 2 + 1]);
            }
            if area(&q) < EDGE_MIN_AREA {
                continue;
            }
            for i in 0..n {
                let j = (i + 1) % n;
                let (ax, ay, bx, by) = (q[i * 2], q[i * 2 + 1], q[j * 2], q[j * 2 + 1]);
                let y0 = 0f64.max(ay.min(by).floor()) as i64;
                let y1 = ((h - 1) as f64).min(ay.max(by).floor()) as i64;
                for y in y0..=y1 {
                    rows[y as usize].extend_from_slice(&[ax, ay, bx, by]);
                }
            }
        }
        self.edge = edge;
        self.rows = rows;
    }
    /// knockOffEdge: off the map, or outside the smooth loops
    fn off_edge(&self, x: f64, y: f64) -> bool {
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        if cx < 0 || cy < 0 || cx >= self.w || cy >= self.h {
            return true;
        }
        if self.edge[(cy * self.w + cx) as usize] == 0 {
            return void_char(self.at(cx, cy));
        }
        let r = &self.rows[cy as usize];
        let mut inside = false;
        let mut i = 0;
        while i < r.len() {
            let (ay, by) = (r[i + 1], r[i + 3]);
            if (ay > y) != (by > y) {
                let (ax, bx) = (r[i], r[i + 2]);
                if ax + ((y - ay) * (bx - ax)) / (by - ay) > x {
                    inside = !inside;
                }
            }
            i += 4;
        }
        !inside
    }
    /// knockCrept: the void has crept in to here
    fn crept(&self, x: f64, y: f64, level: u32) -> bool {
        let Some((cx, cy, ax, ay, rings)) = self.oval else { return false };
        if level == 0 {
            return false;
        }
        let (dx, dy) = ((x - cx) / ax, (y - cy) / ay);
        (1.0 - (dx * dx + dy * dy).sqrt()) * rings < level as f64
    }
    /// knockVoidAt (smooth): over the void here, counting the rings it has crept in
    pub fn void_at(&self, x: f64, y: f64, level: u32) -> bool {
        self.off_edge(x, y) || self.crept(x, y, level)
    }
}
/// one blur of a closed loop
fn blur(p: &[f64]) -> Vec<f64> {
    let n = p.len() / 2;
    let mut out = vec![0.0; p.len()];
    for i in 0..n {
        let (a, b, c) = (((i + n - 1) % n) * 2, i * 2, ((i + 1) % n) * 2);
        out[b] = (p[a] + 2.0 * p[b] + p[c]) / 4.0;
        out[b + 1] = (p[a + 1] + 2.0 * p[b + 1] + p[c + 1]) / 4.0;
    }
    out
}
fn blur_n(p: &[f64], k: usize) -> Vec<f64> {
    let mut q = p.to_vec();
    for _ in 0..k {
        q = blur(&q);
    }
    q
}
fn area(p: &[f64]) -> f64 {
    let n = p.len() / 2;
    let mut s = 0.0;
    for i in 0..n {
        let j = (i + 1) % n;
        s += p[i * 2] * p[j * 2 + 1] - p[j * 2] * p[i * 2 + 1];
    }
    s.abs() / 2.0
}
/// smooth: S = blur^k, then 2S - S(S), each point within EDGE.keep of the trace, then a light blur
fn smooth(p: &[f64]) -> Vec<f64> {
    let s = blur_n(p, EDGE_PASSES);
    let ss = blur_n(&s, EDGE_PASSES);
    let mut out = vec![0.0; p.len()];
    let mut i = 0;
    while i < p.len() {
        let mut dx = 2.0 * s[i] - ss[i] - p[i];
        let mut dy = 2.0 * s[i + 1] - ss[i + 1] - p[i + 1];
        let d2 = dx * dx + dy * dy;
        if d2 > EDGE_KEEP * EDGE_KEEP {
            let k = EDGE_KEEP / d2.sqrt();
            dx *= k;
            dy *= k;
        }
        out[i] = p[i] + dx;
        out[i + 1] = p[i + 1] + dy;
        i += 2;
    }
    blur_n(&out, EDGE_AFTER)
}

/// KnockKit's server side (the void, the crumbling edge; the bots are the brain's)
#[derive(Clone, Debug, Default)]
pub struct Kit {
    /// ticks each ball's centre has been over the void
    over: Vec<(u8, u32)>,
    /// the crumbling edge's features ring by ring, outermost first (None: not worked out yet)
    rings: Option<Vec<Vec<usize>>>,
    pub(crate) rings_done: usize,
    pub(crate) creep: u32,
    pub arena: Arena,
}

/// Knockout, the main mode (KnockState and its books)
#[derive(Clone, Debug, Default)]
pub struct Knock {
    round: u32,
    gap: bool,
    start: u32,
    until: u32,
    out: Vec<u8>,
    /// rounds won by player (a JS object of integer keys: written in id order)
    wins: std::collections::BTreeMap<u8, u32>,
    won: Option<u8>,
    won_team: Option<u8>,
    last: bool,
    /// the round's edge and creep ticks (None before the first round: not in the state)
    edge: Option<u32>,
    creep: Option<u32>,
    /// who was in this round and on which team (a Map: its insertion order)
    in_round: Vec<(u8, u8)>,
    pub kit: Kit,
}

pub(crate) fn create(map: &Value, grid: &[Vec<char>]) -> Option<Knock> {
    if map["mode"].as_str() != Some("knock") {
        return None;
    }
    Some(Knock { gap: true, kit: Kit { arena: Arena::of(grid), ..Default::default() }, ..Default::default() })
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn knock_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// playing(): everyone on a team, not a spare (a map ball, spares.rs: rust-gaps-3)
    fn knock_playing(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&k| self.players[k].team != 0 && !self.players[k].spare).collect()
    }
    fn knock_rules(&self) -> Value {
        if self.is_private { self.settings["rules"].clone() } else { Value::Null }
    }
    pub(crate) fn knock_teams(&self) -> bool {
        rules::value(&self.knock_rules(), "knockTeams") != 0.0
    }
    fn knock_sumo(&self) -> bool {
        is_sumo(&self.map_def)
    }

    // ---------- the kit ----------

    /// the kit of the game here: the mode's, or the mini-game's
    fn kit_mut(&mut self) -> &mut Kit {
        if let Some(k) = self.knock.as_mut() {
            return &mut k.kit;
        }
        match &mut self.mini.as_mut().unwrap().game {
            super::mini::Game::Knockout(k) => &mut k.kit,
            _ => unreachable!(),
        }
    }
    fn kit_ref(&self) -> &Kit {
        if let Some(k) = self.knock.as_ref() {
            return &k.kit;
        }
        match &self.mini.as_ref().unwrap().game {
            super::mini::Game::Knockout(k) => &k.kit,
            _ => unreachable!(),
        }
    }
    /// kit.reset
    fn kit_reset(&mut self) {
        let k = self.kit_mut();
        k.over.clear();
        k.rings_done = 0;
        k.creep = 0;
    }
    /// kit.newRound: the floor whole again; the void creeps in from `creep`
    fn kit_new_round(&mut self, creep: u32) {
        let k = self.kit_mut();
        k.creep = creep;
        k.over.clear();
        k.rings_done = 0;
        self.reset_hazards();
    }
    /// Jump 3D (room.rs space_tick): a ball the engine let fall off the floor's edge, one tile under, drops out of the
    /// round by this mode's own ring-out (the "fall" pop at its spot, as fallStep does) when the mode has one and the
    /// ball is in the round; false: the caller pops it as a spike
    #[cfg(feature = "space")]
    pub(crate) fn kit_ring_out(&mut self, i: usize) -> bool {
        let id = self.players[i].id;
        let in_it = if self.knock.is_some() {
            self.knock_in_it(id)
        } else if matches!(self.mini.as_ref().map(|m| &m.game), Some(super::mini::Game::Knockout(_))) {
            self.mini_in_round(id)
        } else {
            return false;
        };
        let (team, spare, alive, h) = { let p = &self.players[i]; (p.team, p.spare, p.alive, p.h) };
        if team == 0 || spare || !alive || h < 0 || !in_it {
            return false;
        }
        self.kit_mut().over.retain(|e| e.0 != id);
        let b = self.sim.body(h);
        let at = (b.px, b.py);
        self.pop(i, None, "fall", Some(at));
        true
    }
    /// kit.fallStep: each tick of a live round, a ball whose centre stays over the void drops out
    fn kit_fall_step(&mut self, in_it: &dyn Fn(&Room, usize) -> bool) {
        let every = creep_every_of(&self.map_def);
        let lv = creep_level(self.kit_ref().creep, self.tick, every);
        let mut drop: Vec<usize> = vec![];
        let mut over = std::mem::take(&mut self.kit_mut().over);
        for i in 0..self.players.len() {
            let p = &self.players[i];
            let id = p.id;
            // (spare balls aren't anyone: none drops into the void, knockKit.ts fallStep)
            if p.team == 0 || p.spare || !p.alive || p.h < 0 || !in_it(self, i) {
                over.retain(|e| e.0 != id);
                continue;
            }
            if self.flying(i) {
                continue;
            }
            let (x, y) = (self.sim.body(p.h).px, self.sim.body(p.h).py);
            if !self.kit_ref().arena.void_at(x, y, lv) {
                over.retain(|e| e.0 != id);
                continue;
            }
            let n = super::mini::get(&over, id).unwrap_or(0) + 1;
            super::mini::set(&mut over, id, n);
            if n >= FALL {
                drop.push(i);
            }
        }
        let left = (0..self.players.len()).filter(|&i| { let p = &self.players[i]; p.team != 0 && !p.spare && p.alive && p.h >= 0 && in_it(self, i) }).count();
        // (everyone left would drop together: the one nearest the middle stays)
        if drop.len() >= 2 && drop.len() == left {
            let (cx, cy) = self.kit_ref().arena.middle();
            let d = |r: &Room, i: usize| { let b = r.sim.body(r.players[i].h); js_hypot(b.px - cx, b.py - cy) };
            drop.sort_by(|&a, &b| d(self, a).partial_cmp(&d(self, b)).unwrap_or(std::cmp::Ordering::Equal));
            super::mini::set(&mut over, self.players[drop[0]].id, 0);
            drop.remove(0);
        }
        for &i in &drop {
            let id = self.players[i].id;
            over.retain(|e| e.0 != id);
        }
        self.kit_mut().over = over;
        for i in drop {
            let b = self.sim.body(self.players[i].h);
            let at = (b.px, b.py);
            self.pop(i, None, "fall", Some(at));
        }
    }
    /// kit.ringsOf: the crumbling edge's features ring by ring (each patch's distance through crumbling floor from the
    /// void), outermost first
    fn kit_rings(&mut self) -> Vec<Vec<usize>> {
        if let Some(r) = self.kit_ref().rings.clone() {
            return r;
        }
        let (w, h) = (self.w as i64, self.h as i64);
        let mut feat_at: Vec<(i64, usize)> = vec![];
        let mut feat_idx: HashMap<i64, usize> = HashMap::new();
        // (the crumbles in order, each's cells in order: a Map's insertion order)
        for (n, c) in self.traps.crumbles.iter().enumerate() {
            let mut cells: Vec<i64> = self.traps.at.iter().filter(|(&k, &v)| v == n && k < w * h).map(|(&k, _)| k).collect();
            cells.sort();
            for k in cells {
                if !feat_idx.contains_key(&k) {
                    feat_idx.insert(k, feat_at.len());
                    feat_at.push((k, c.feat));
                }
            }
        }
        let arena = &self.kit_ref().arena;
        let mut dist: Vec<(i64, usize)> = vec![];
        let mut seen: HashMap<i64, usize> = HashMap::new();
        let mut front: Vec<i64> = vec![];
        for &(k, _) in &feat_at {
            let (x, y) = (k % w, k / w);
            if [(1, 0), (-1, 0), (0, 1), (0, -1)].iter().any(|&(dx, dy)| arena.void_tile((x + dx) as f64, (y + dy) as f64)) {
                seen.insert(k, 0);
                dist.push((k, 0));
                front.push(k);
            }
        }
        while !front.is_empty() {
            let mut next = vec![];
            for &k in &front {
                let (x, y, d) = (k % w, k / w, seen[&k]);
                for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    let (nx, ny) = (x + dx, y + dy);
                    if nx < 0 || ny < 0 || nx >= w || ny >= h {
                        continue;
                    }
                    let nk = ny * w + nx;
                    if !feat_idx.contains_key(&nk) || seen.contains_key(&nk) {
                        continue;
                    }
                    seen.insert(nk, d + 1);
                    dist.push((nk, d + 1));
                    next.push(nk);
                }
            }
            front = next;
        }
        let mut rings: Vec<Vec<usize>> = vec![];
        for (k, d) in dist {
            let f = feat_at[feat_idx[&k]].1;
            while rings.len() <= d {
                rings.push(vec![]);
            }
            if !rings[d].contains(&f) {
                rings[d].push(f);
            }
        }
        rings.retain(|r| !r.is_empty());
        self.kit_mut().rings = Some(rings.clone());
        rings
    }
    /// kit.edgeStep: the edge's next ring goes at its time (from `from`, the tick the edge starts)
    fn kit_edge_step(&mut self, from: u32) -> bool {
        let rings = self.kit_rings();
        let done = self.kit_ref().rings_done;
        if rings.is_empty() || from == 0 || done >= rings.len() {
            return false;
        }
        let t = self.tick;
        if t < from + done as u32 * SHRINK_EVERY {
            return false;
        }
        for &f in &rings[done] {
            self.set_feat(f, 1, t);
        }
        self.kit_mut().rings_done += 1;
        true
    }
    fn kit_has_edge(&mut self) -> bool {
        !self.kit_rings().is_empty()
    }

    // ---------- the main mode ----------

    /// state(): KnockState as the state message carries it (its keys in the order Node's object has them)
    /// knock_state written straight as text under "mode" (statemsg.rs state_write); false: no Knockout here
    pub(crate) fn knock_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::JsonWrite;
        let Some(m) = self.knock.as_ref() else { return false };
        s.obj("mode", |v| {
            v.set("k", "knock");
            v.set("round", &m.round);
            v.set("phase", if m.gap { "gap" } else { "go" });
            v.set("start", &m.start);
            v.set("until", &m.until);
            v.set("out", &m.out);
            super::statemsg::num_keys(v.key("wins"), m.wins.iter().map(|(id, n)| (*id as u64, n)), |o, n| n.json_write(o));
            if let Some(w) = m.won {
                v.set("won", &w);
            }
            if let Some(w) = m.won_team {
                v.set("wonTeam", &w);
            }
            if let Some(e) = m.edge {
                v.set("edge", &e);
            }
            if let Some(c) = m.creep {
                v.set("creep", &c);
            }
            if m.last {
                v.set("last", &true);
            }
            if self.knock_teams() {
                v.set("teams", &true);
            }
            if self.knock_sumo() {
                v.set("sumo", &true);
            }
        });
        true
    }
    pub(crate) fn knock_state(&self) -> Option<Value> {
        let m = self.knock.as_ref()?;
        let mut v = json!({ "k": "knock", "round": m.round, "phase": if m.gap { "gap" } else { "go" }, "start": m.start, "until": m.until, "out": m.out, "wins": wins_json(&m.wins) });
        if let Some(w) = m.won {
            v["won"] = json!(w);
        }
        if let Some(w) = m.won_team {
            v["wonTeam"] = json!(w);
        }
        if let Some(e) = m.edge {
            v["edge"] = json!(e);
        }
        if let Some(c) = m.creep {
            v["creep"] = json!(c);
        }
        if m.last {
            v["last"] = json!(true);
        }
        if self.knock_teams() {
            v["teams"] = json!(true);
        }
        if self.knock_sumo() {
            v["sumo"] = json!(true);
        }
        Some(v)
    }
    /// result(): the end screen's `mode`
    pub(crate) fn knock_result(&self) -> Option<Value> {
        let m = self.knock.as_ref()?;
        Some(json!({ "k": "knock", "rounds": m.round, "wins": wins_json(&m.wins), "teams": self.knock_teams() }))
    }
    /// reset(): a fresh game, the floor whole again
    pub(crate) fn knock_reset(&mut self) {
        let Some(m) = self.knock.as_mut() else { return };
        let kit = std::mem::take(&mut m.kit);
        *m = Knock { gap: true, kit, ..Default::default() };
        self.kit_reset();
        self.kit_new_round(0);
    }
    /// start(): the countdown is the first round's hold
    pub(crate) fn knock_start(&mut self) {
        if self.knock.is_some() {
            self.knock_new_round(0);
        }
    }
    /// hold(p): before go, and in the pause after a round
    pub(crate) fn knock_hold(&self, i: usize) -> bool {
        if let Some(v) = self.pred_mode(i, predict_modes::PRED_HOLD) {
            return v;
        }
        self.knock.as_ref().map_or(false, |m| self.knock_counting() && (m.gap || self.tick < m.start) && self.players[i].team != 0)
    }
    fn knock_new_round(&mut self, hold: u32) {
        let t = self.tick;
        let start = t + hold;
        let creep = start + if self.knock_sumo() { SUMO_CREEP_AT } else { CREEP_AT };
        self.kit_new_round(creep);
        let edge = if self.kit_has_edge() { start + SHRINK_AT } else { 0 };
        let all = self.knock_playing();
        let in_round: Vec<(u8, u8)> = all.iter().map(|&k| (self.players[k].id, self.players[k].team)).collect();
        {
            let m = self.knock.as_mut().unwrap();
            m.round += 1;
            m.gap = false;
            m.start = start;
            m.until = 0;
            m.out.clear();
            m.won = None;
            m.won_team = None;
            m.edge = Some(edge);
            m.creep = Some(creep);
            m.in_round = in_round;
        }
        // (round one: everyone is on a spawn from the countdown already)
        for k in all {
            if hold > 0 || !self.players[k].alive {
                let at = self.knock_spawn_for(k);
                self.mode_respawn_at(k, at);
            }
        }
    }
    /// spawnAt(p): everyone for themselves, any spawn, the one furthest from the others; teams: the room's own pick
    pub(crate) fn knock_spawn_at(&mut self, i: usize) -> Option<Option<(f64, f64)>> {
        self.knock.as_ref()?;
        if self.knock_teams() && !self.knock_sumo() {
            return None;
        }
        self.knock_spawn_for(i).map(Some)
    }
    /// allSpawns: every team's spawns, red's first
    fn knock_all_spawns(&self) -> Vec<(f64, f64)> {
        (1..=4).flat_map(|t| self.spawns.get(t).cloned().unwrap_or_default().into_iter().map(|s| (s.0, s.1))).collect()
    }
    fn knock_spawn_for(&mut self, i: usize) -> Option<(f64, f64)> {
        if self.knock_sumo() {
            return self.knock_mark_for(i);
        }
        if self.knock_teams() {
            return None;
        }
        let spots = self.knock_all_spawns();
        if spots.is_empty() {
            return None;
        }
        let others: Vec<(f64, f64)> = self.knock_playing().into_iter().filter(|&k| k != i && self.players[k].alive && self.players[k].h >= 0).map(|k| { let b = self.sim.body(self.players[k].h); (b.px, b.py) }).collect();
        let (mut best, mut bs) = (spots[0], f64::NEG_INFINITY);
        for s in spots {
            let near = if others.is_empty() { 99.0 } else { others.iter().map(|o| js_hypot(o.0 - s.0, o.1 - s.1)).fold(f64::INFINITY, f64::min) };
            let score = near.min(30.0) + self.random() * 0.5;
            if near < self.phys.ball_radius * 2.0 + 0.1 {
                continue;
            }
            if score > bs {
                bs = score;
                best = s;
            }
        }
        Some(best)
    }
    /// Sumo: each ball on its own starting mark, the same every round
    fn knock_mark_for(&self, i: usize) -> Option<(f64, f64)> {
        let all = self.knock_all_spawns();
        let n = all.len().max(1) as f64;
        let mx = all.iter().fold(0.0, |a, s| a + s.0) / n;
        let my = all.iter().fold(0.0, |a, s| a + s.1) / n;
        let near = |l: Vec<(f64, f64, f64)>| {
            let mut v: Vec<(f64, f64)> = l.into_iter().map(|s| (s.0, s.1)).collect();
            v.sort_by(|u, w| js_hypot(u.0 - mx, u.1 - my).partial_cmp(&js_hypot(w.0 - mx, w.1 - my)).unwrap_or(std::cmp::Ordering::Equal));
            v
        };
        let r = near(self.spawns.get(1).cloned().unwrap_or_default());
        let b = near(self.spawns.get(2).cloned().unwrap_or_default());
        let mut list = vec![];
        for k in 0..r.len().max(b.len()) {
            if let Some(&s) = r.get(k) {
                list.push(s);
            }
            if let Some(&s) = b.get(k) {
                list.push(s);
            }
        }
        if list.is_empty() {
            return None;
        }
        let mut order = self.knock_playing();
        order.sort_by(|&x, &y| self.players[x].team.cmp(&self.players[y].team).then(self.players[x].id.cmp(&self.players[y].id)));
        let by_team: Vec<Vec<usize>> = (1..=4u8).map(|t| order.iter().copied().filter(|&x| self.players[x].team == t).collect()).collect();
        let most = by_team.iter().map(|l| l.len()).max().unwrap_or(0);
        let mut seq = vec![];
        for k in 0..most {
            for l in &by_team {
                if let Some(&x) = l.get(k) {
                    seq.push(x);
                }
            }
        }
        let at = seq.iter().position(|&x| x == i).unwrap_or(0);
        Some(list[at % list.len()])
    }
    fn knock_in_it(&self, id: u8) -> bool {
        self.knock.as_ref().map_or(false, |m| m.in_round.iter().any(|e| e.0 == id) && !m.out.contains(&id))
    }
    /// afterStep: a new round after the pause; in a round, the void, the edge and the round's end
    pub(crate) fn knock_after_step(&mut self) {
        if self.knock.is_none() || !self.knock_counting() {
            return;
        }
        let t = self.tick;
        let (gap, until, start, edge) = { let m = self.knock.as_ref().unwrap(); (m.gap, m.until, m.start, m.edge.unwrap_or(0)) };
        if gap {
            if t >= until {
                let hold = if self.knock_sumo() { SUMO_HOLD } else { HOLD };
                self.knock_new_round(hold);
            }
            return;
        }
        if t < start {
            return;
        }
        self.kit_fall_step(&|r: &Room, i: usize| r.knock_in_it(r.players[i].id));
        if edge != 0 {
            self.kit_edge_step(edge);
        }
        self.knock_check_round();
    }
    /// onPop(p): out of this round
    pub(crate) fn knock_on_pop(&mut self, i: usize, cause: &str) {
        let Some(m) = self.knock.as_ref() else { return };
        let id = self.players[i].id;
        if !self.knock_counting() || m.gap || cause == "leave" || !self.knock_in_it(id) {
            return;
        }
        self.knock.as_mut().unwrap().out.push(id);
        self.events.push(Event::Mode { what: "crash", id, by: None, n: None });
    }
    fn knock_check_round(&mut self) {
        let (in_round, out) = { let m = self.knock.as_ref().unwrap(); (m.in_round.clone(), m.out.clone()) };
        let in_it: Vec<usize> = self.knock_playing().into_iter().filter(|&k| in_round.iter().any(|e| e.0 == self.players[k].id)).collect();
        let alive: Vec<usize> = in_it.iter().copied().filter(|&k| self.players[k].alive && !out.contains(&self.players[k].id)).collect();
        let mut teams_at_start: Vec<u8> = in_round.iter().map(|e| e.1).collect();
        teams_at_start.sort();
        teams_at_start.dedup();
        // (a Set in the order first met)
        let mut alive_teams: Vec<u8> = vec![];
        for &k in &alive {
            if !alive_teams.contains(&self.players[k].team) {
                alive_teams.push(self.players[k].team);
            }
        }
        let teams = self.knock_teams();
        let over = if in_it.is_empty() {
            true
        } else if teams && teams_at_start.len() >= 2 {
            alive_teams.len() <= 1
        } else if in_round.len() >= 2 {
            alive.len() <= 1
        } else {
            alive.is_empty()
        };
        if !over {
            return;
        }
        let t = self.tick;
        {
            let m = self.knock.as_mut().unwrap();
            m.gap = true;
            m.until = t + GAP;
        }
        if teams {
            let team = if alive_teams.len() == 1 { alive_teams[0] } else { 0 };
            self.knock.as_mut().unwrap().won_team = Some(team);
            if team != 0 {
                self.st_scored(team, 1);
                self.bump_score(team, 1);
                for &k in &alive {
                    let id = self.players[k].id;
                    *self.knock.as_mut().unwrap().wins.entry(id).or_insert(0) += 1;
                    self.players[k].ext.stats.captures += 1;
                }
            }
            let first = alive.first().map_or(0, |&k| self.players[k].id);
            self.events.push(Event::Mode { what: "round", id: first, by: None, n: Some(team as i64) });
        } else {
            let w = if alive.len() == 1 { Some(alive[0]) } else { None };
            let id = w.map_or(0, |k| self.players[k].id);
            self.knock.as_mut().unwrap().won = Some(id);
            if let Some(k) = w {
                *self.knock.as_mut().unwrap().wins.entry(id).or_insert(0) += 1;
                self.players[k].ext.stats.captures += 1;
            }
            let team = w.map_or(0, |k| self.players[k].team);
            self.events.push(Event::Mode { what: "round", id, by: None, n: Some(team as i64) });
        }
        if self.knock_decided() {
            self.knock_end();
        }
    }
    /// knockWins: Sumo best of 5 unless the host picked
    fn knock_need(&self) -> u32 {
        let r = self.knock_rules();
        if self.knock_sumo() && r["knockWins"].is_null() {
            return SUMO_WINS as u32;
        }
        rules::value(&r, "knockWins") as u32
    }
    /// the most rounds won, and who has that many (playing now)
    fn knock_leaders(&self) -> (u32, Vec<u8>) {
        let m = self.knock.as_ref().unwrap();
        let (mut n, mut ids) = (0, vec![]);
        for k in self.knock_playing() {
            let id = self.players[k].id;
            let w = m.wins.get(&id).copied().unwrap_or(0);
            if w > n {
                n = w;
                ids = vec![id];
            } else if w == n && n > 0 {
                ids.push(id);
            }
        }
        (n, ids)
    }
    fn knock_decided(&self) -> bool {
        let need = self.knock_need();
        let last = self.knock.as_ref().unwrap().last;
        if self.knock_teams() {
            let top = self.teams_ranked().first().map_or(0, |t| t.1);
            return top >= need || (last && self.leading_team() != 0);
        }
        let (n, ids) = self.knock_leaders();
        (n >= need && ids.len() == 1) || (last && ids.len() == 1)
    }
    fn knock_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.knock_counting() {
            self.end_game();
        }
    }
    /// timeUp(): between rounds it ends now unless tied; in a round, that round is the last (a tie plays on)
    pub(crate) fn knock_time_up(&mut self) -> bool {
        let Some(m) = self.knock.as_ref() else { return false };
        let tied = if self.knock_teams() { self.leading_team() == 0 } else { self.knock_leaders().1.len() != 1 };
        if (m.gap && !tied) || m.last {
            self.knock_end();
            return true;
        }
        self.knock.as_mut().unwrap().last = true;
        self.phase_ends = self.tick + FINAL_CAP;
        self.system(if tied { "Time. Tied: the next round decides it." } else { "Time. Final round." }, None);
        true
    }
    /// mayRespawn(): out balls wait for the next round
    pub(crate) fn knock_may_respawn(&self) -> bool {
        self.knock.is_none() || !self.knock_counting()
    }
    /// joined(p): someone coming in mid-round sits it out
    pub(crate) fn knock_joined(&mut self, id: u8) {
        if self.knock.is_none() || !self.knock_counting() {
            return;
        }
        let Some(i) = self.idx(id) else { return };
        if !self.knock.as_ref().unwrap().in_round.iter().any(|e| e.0 == id) && self.players[i].alive {
            self.pop(i, None, "leave", None);
        }
    }
    /// winner(): teams, the score's; else the one leader's team, nobody on a tie
    pub(crate) fn knock_winner(&self) -> Option<u8> {
        self.knock.as_ref()?;
        if self.knock_teams() {
            return None;
        }
        let (_, ids) = self.knock_leaders();
        if ids.len() != 1 {
            return Some(0);
        }
        Some(self.idx(ids[0]).map_or(0, |k| self.players[k].team))
    }
    /// (the bot brain) Knockout.brainExtra: who is in this round, and the edge's rings gone, keys sorted
    pub(crate) fn knock_brain_x(&self) -> Option<String> {
        let m = self.knock.as_ref()?;
        let r: Vec<String> = m.in_round.iter().map(|e| format!("[{},{}]", e.0, e.1)).collect();
        Some(format!("{{\"e\":{},\"r\":[{}]}}", m.kit.rings_done, r.join(",")))
    }

    // ---------- the mini-game ----------

    /// setup(): the floor whole, no data, the HUD's line
    pub(crate) fn knockout_setup(&mut self) {
        self.kit_reset();
        self.kit_new_round(0);
        let m = self.mini.as_mut().unwrap();
        m.data = None;
        m.hud = "Last ball on".into();
    }
    /// begin(): the void creeps in from KNOCK.creepAt, the edge from shrinkAt
    pub(crate) fn knockout_begin(&mut self) {
        let t = self.tick;
        self.kit_new_round(t + CREEP_AT);
        let edge_at = if self.kit_has_edge() { t + SHRINK_AT } else { 0 };
        let creep = self.kit_ref().creep;
        if let super::mini::Game::Knockout(k) = &mut self.mini.as_mut().unwrap().game {
            k.edge_at = edge_at;
        }
        self.mini.as_mut().unwrap().data = Some(json!({ "creep": creep }));
    }
    pub(crate) fn knockout_step(&mut self) {
        self.kit_fall_step(&|r: &Room, i: usize| r.mini_in_round(r.players[i].id));
        let edge_at = match &self.mini.as_ref().unwrap().game {
            super::mini::Game::Knockout(k) => k.edge_at,
            _ => 0,
        };
        if edge_at != 0 {
            self.kit_edge_step(edge_at);
        }
        if self.tick % 15 != 0 {
            return;
        }
        let left = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
        self.mini.as_mut().unwrap().hud = format!("{left} left");
    }
    /// (the bot brain) KnockMini.botExtra: the edge's rings gone and the creep's start, keys sorted
    pub(crate) fn knockout_brain_x(&self) -> String {
        let k = self.kit_ref();
        format!("{{\"c\":{},\"e\":{}}}", k.creep, k.rings_done)
    }
}

/// the mini-game's own: its kit and when its edge starts
#[derive(Clone, Debug, Default)]
pub struct KnockMini {
    pub(crate) kit: Kit,
    pub(crate) edge_at: u32,
}
impl KnockMini {
    pub(crate) fn of(grid: &[Vec<char>]) -> KnockMini {
        KnockMini { kit: Kit { arena: Arena::of(grid), ..Default::default() }, edge_at: 0 }
    }
}

/// a JS object of integer keys, as JSON.stringify writes it: in key order
fn wins_json(w: &std::collections::BTreeMap<u8, u32>) -> Value {
    let mut m = serde_json::Map::new();
    for (id, n) in w {
        m.insert(id.to_string(), json!(n));
    }
    Value::Object(m)
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/knock.rs"] pub(crate) mod test_set;
