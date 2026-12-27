//! Light trails in the brain (modes/trails.ts, shared/trails.ts, shared/trailsFix.ts): the rounds from the mode block,
//! the trail points the brain lays itself on the sample ticks (brainIn), and the bots' keys (botKeys: each of the 8
//! ways run ahead against walls, live trails, the closing walls and the other balls' heads; the clearest wins).
use std::collections::HashMap;

use serde_json::Value;

use super::bot::Ctx;
use super::view::{is_diag_char, is_solid_char};
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE};
use super::jsnum;
use super::world::{Level, Phase, Room};

/// shared/trails.ts TRAIL
const EVERY: i64 = 3;
const HALF: f64 = 0.11;
const FRESH: f64 = 1.4;
const JUMP: f64 = 1.6;
const STAY: f64 = 15.0 * 60.0;
const TRAIL_CELL: f64 = 2.0;
/// shared/trailsFix.ts TFIX (TRAILS_FIX_LIVE is on)
const FIX: bool = true;
const MIN_SHARE: f64 = 0.5;
const CLOSE_AT: f64 = 20.0 * 60.0;
const CLOSE_FOR: f64 = 25.0 * 60.0;

const R2: f64 = std::f64::consts::FRAC_1_SQRT_2;
const DIRS: [(i64, f64, f64); 8] = [
    (KEY_RIGHT, 1.0, 0.0),
    (KEY_RIGHT | KEY_DOWN, R2, R2),
    (KEY_DOWN, 0.0, 1.0),
    (KEY_LEFT | KEY_DOWN, -R2, R2),
    (KEY_LEFT, -1.0, 0.0),
    (KEY_LEFT | KEY_UP, -R2, -R2),
    (KEY_UP, 0.0, -1.0),
    (KEY_RIGHT | KEY_UP, R2, -R2),
];

/// shared/trails.ts TrailPt
#[derive(Clone, Copy, Debug)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
    pub t: f64,
    pub brk: bool,
}

#[derive(Clone, Copy, Debug)]
pub struct Bx {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}

/// the round as the state has it (TrailsState: what the bots and brainPlaysOn read)
#[derive(Clone, Debug, Default)]
pub struct St {
    pub round: f64,
    pub go: bool,
    pub start: f64,
    pub last: bool,
}

pub struct TrailsM {
    pub st: St,
    /// each ball's points (a JavaScript Map by id: insertion order)
    pub pts: Vec<(u8, Vec<Pt>)>,
    /// bots: their keys until a tick (a Map by id)
    pub memo: Vec<(u8, (i64, i64))>,
    /// the segment grid of a tick (botKeys' cache, cleared by brainIn)
    grid: Option<(i64, SegGrid)>,
    /// the phase brainIn last saw ('' first: None)
    brain_ph: Option<Phase>,
    /// the balls' speeds as the state left them (seeVel)
    pub vel: Vec<(u8, (f64, f64))>,
    floor_b: Option<Bx>,
    /// trails.ts inRound: the ids playing at the round's start (start, newRound); joined pops a newcomer outside it
    pub in_round: Vec<u8>,
    /// the balls start's newRound(0) brings back (hooks.respawn of a ball not alive), for s2.rs to spawn in order
    pub respawn: Vec<u8>,
}

pub struct SegGrid {
    w: i64,
    cells: HashMap<i64, Vec<f64>>,
}

/// shared/trails.ts trailLifeAt
fn life_at(start: f64, life: f64, t: f64) -> f64 {
    life + jsnum::max(0.0, t - start - STAY)
}
/// shared/trails.ts trailSampleTick
fn sample_tick(t: f64, start: f64) -> bool {
    t >= start && jsnum::rem(t - start, EVERY as f64) == 0.0
}
/// shared/trails.ts trailAdd
fn trail_add(list: &mut Vec<Pt>, x: f64, y: f64, t: f64) {
    let (fx, fy) = (jsnum::f32r(x), jsnum::f32r(y));
    let brk = match list.last() {
        None => true,
        Some(l) => jsnum::hypot(fx - l.x, fy - l.y) > JUMP,
    };
    list.push(Pt { x: fx, y: fy, t, brk });
}
/// shared/trails.ts trailPurge (keep 0)
fn trail_purge(list: &mut Vec<Pt>, t: f64, life: f64) {
    let mut n = 0i64;
    while n < list.len() as i64 - 1 && list[n as usize + 1].t + life <= t {
        n += 1;
    }
    if n > 0 {
        list.drain(0..n as usize);
    }
}
/// the segment a -> b exists and is still solid at t
fn live(a: &Pt, b: &Pt, t: f64, life: f64) -> bool {
    !b.brk && a.t + life > t
}
/// shared/trails.ts segDist2
fn seg_dist2(x: f64, y: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let l2 = dx * dx + dy * dy;
    let mut k = if l2 > 0.0 { ((x - ax) * dx + (y - ay) * dy) / l2 } else { 0.0 };
    k = if k < 0.0 {
        0.0
    } else if k > 1.0 {
        1.0
    } else {
        k
    };
    let (ex, ey) = (ax + dx * k - x, ay + dy * k - y);
    ex * ex + ey * ey
}
/// shared/trails.ts segGrid
fn seg_grid(owners: &[(u8, Vec<Pt>)], t: f64, life: f64, map_w: f64) -> SegGrid {
    let w = (map_w / TRAIL_CELL).ceil() as i64 + 1;
    let mut cells: HashMap<i64, Vec<f64>> = HashMap::new();
    for (owner, s) in owners {
        for i in 1..s.len() {
            let (a, b) = (&s[i - 1], &s[i]);
            if !live(a, b, t, life) {
                continue;
            }
            let x0 = (jsnum::min(a.x, b.x) / TRAIL_CELL).floor() as i64;
            let x1 = (jsnum::max(a.x, b.x) / TRAIL_CELL).floor() as i64;
            let y0 = (jsnum::min(a.y, b.y) / TRAIL_CELL).floor() as i64;
            let y1 = (jsnum::max(a.y, b.y) / TRAIL_CELL).floor() as i64;
            for cy in y0..=y1 {
                for cx in x0..=x1 {
                    cells.entry(cy * w + cx).or_default().extend_from_slice(&[a.x, a.y, b.x, b.y, *owner as f64, b.t]);
                }
            }
        }
    }
    SegGrid { w, cells }
}
/// shared/trails.ts nearSeg
fn near_seg(g: &SegGrid, x: f64, y: f64, reach: f64, skip_owner: f64, skip_after: f64) -> bool {
    let r2 = reach * reach;
    let cx0 = ((x - reach) / TRAIL_CELL).floor();
    let cx1 = ((x + reach) / TRAIL_CELL).floor();
    let cy0 = ((y - reach) / TRAIL_CELL).floor();
    let cy1 = ((y + reach) / TRAIL_CELL).floor();
    if !(cx0.is_finite() && cx1.is_finite() && cy0.is_finite() && cy1.is_finite()) {
        return false;
    }
    let mut cy = cy0 as i64;
    while cy <= cy1 as i64 {
        let mut cx = cx0 as i64;
        while cx <= cx1 as i64 {
            if let Some(l) = g.cells.get(&(cy * g.w + cx)) {
                let mut i = 0;
                while i < l.len() {
                    if !(l[i + 4] == skip_owner && l[i + 5] > skip_after) && seg_dist2(x, y, l[i], l[i + 1], l[i + 2], l[i + 3]) < r2 {
                        return true;
                    }
                    i += 6;
                }
            }
            cx += 1;
        }
        cy += 1;
    }
    false
}
/// shared/trailsFix.ts floorBox
fn floor_box(room: &Room) -> Bx {
    let m = &room.map;
    let (mut x0, mut y0, mut x1, mut y1) = (m.w, m.h, 0, 0);
    for y in 0..m.h {
        for x in 0..m.w {
            let c = m.char_at(x, y);
            if is_solid_char(c) || is_diag_char(c) {
                continue;
            }
            x0 = x0.min(x);
            y0 = y0.min(y);
            x1 = x1.max(x + 1);
            y1 = y1.max(y + 1);
        }
    }
    if x1 > x0 {
        Bx { x0: x0 as f64, y0: y0 as f64, x1: x1 as f64, y1: y1 as f64 }
    } else {
        Bx { x0: 0.0, y0: 0.0, x1: m.w as f64, y1: m.h as f64 }
    }
}
/// shared/trailsFix.ts safeBox
fn safe_box(b: Bx, start: f64, t: f64) -> Option<Bx> {
    if t - start < CLOSE_AT {
        return None;
    }
    let kc = (t - start - CLOSE_AT) / CLOSE_FOR;
    let closed = if kc <= 0.0 {
        0.0
    } else if kc >= 1.0 {
        1.0
    } else {
        kc
    };
    let k = 1.0 - closed;
    let (cx, cy) = ((b.x0 + b.x1) / 2.0, (b.y0 + b.y1) / 2.0);
    let (hw, hh) = (((b.x1 - b.x0) / 2.0) * k, ((b.y1 - b.y0) / 2.0) * k);
    Some(Bx { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh })
}
fn out_of_box(b: &Bx, x: f64, y: f64, r: f64) -> bool {
    x - r < b.x0 || x + r > b.x1 || y - r < b.y0 || y + r > b.y1
}
/// room.ts counting()
fn counting(room: &Room) -> bool {
    matches!(room.phase, Phase::Playing | Phase::Overtime)
}
/// trailTicks(rules): the trail's life
fn life_of(room: &Room) -> f64 {
    jsnum::round(crate::room::rules::value(&room.rules, "trailSecs") * TICK_RATE as f64)
}
/// room.nTeams for Light trails (fourTeams.ts teamCountFor; the copy is private)
fn n_teams(room: &Room) -> usize {
    if !room.rules.is_object() {
        return 2;
    }
    let v = crate::room::rules::value(&room.rules, "teams");
    if v >= 4.0 {
        4
    } else if v == 3.0 {
        3
    } else {
        2
    }
}

impl TrailsM {
    pub fn new(_rules: &Value) -> TrailsM {
        TrailsM { st: St::default(), pts: vec![], memo: vec![], grid: None, brain_ph: None, vel: vec![], floor_b: None, in_round: vec![], respawn: vec![] }
    }

    /// trails.ts:149 brainIn
    pub fn brain_in(&mut self, st: Option<&Value>, extra: &Value, room: &Room) {
        let ph = room.phase;
        let lobby = |p: Option<Phase>| matches!(p, Some(Phase::Countdown) | Some(Phase::Warmup));
        if lobby(Some(ph)) && self.brain_ph != Some(ph) && !lobby(self.brain_ph) {
            self.pts.clear();
            self.memo.clear();
        }
        self.brain_ph = Some(ph);
        if let Some(s) = st.filter(|s| s["k"] == "trails") {
            let round = s["round"].as_f64().unwrap_or(f64::NAN);
            if round != self.st.round {
                self.pts.clear();
            }
            self.st = St { round, go: s["phase"] == "go", start: s["start"].as_f64().unwrap_or(f64::NAN), last: super::w3shared::truthy(&s["last"]) };
        }
        self.pts.retain(|(id, _)| room.player(*id).is_some());
        let t = (room.tick - 1) as f64;
        let laid_t = extra["t"].as_f64();
        if counting(room) && self.st.go && sample_tick(t, self.st.start) && laid_t == Some(t) {
            let life = life_at(self.st.start, life_of(room), t);
            let ids: Vec<f64> = extra["a"].as_array().map(|a| a.iter().filter_map(|x| x.as_f64()).collect()).unwrap_or_default();
            for p in room.players.iter().filter(|p| p.team != 0 && !p.spare) {
                let Some(b) = p.body.as_ref() else { continue };
                if !p.alive || !ids.contains(&(p.id as f64)) {
                    continue;
                }
                let li = match self.pts.iter().position(|e| e.0 == p.id) {
                    Some(i) => i,
                    None => {
                        self.pts.push((p.id, vec![]));
                        self.pts.len() - 1
                    }
                };
                let l = &mut self.pts[li].1;
                trail_add(l, b.x, b.y, t);
                trail_purge(l, t, life);
            }
        }
        self.grid = None;
        self.see_vel(room);
    }

    /// trails.ts:136 seeVel
    fn see_vel(&mut self, room: &Room) {
        self.vel.clear();
        for p in &room.players {
            if let (true, Some(b)) = (p.alive, p.body.as_ref()) {
                match self.vel.iter_mut().find(|v| v.0 == p.id) {
                    Some(v) => v.1 = (b.vx, b.vy),
                    None => self.vel.push((p.id, (b.vx, b.vy))),
                }
            }
        }
    }

    /// trails.ts:91 start in the brain: newRound(0) (round one: everyone is on a spawn from the countdown already)
    pub fn start(&mut self, room: &mut Room) {
        self.st.round += 1.0;
        self.st.go = true;
        self.st.start = room.tick as f64;
        self.pts.clear();
        // (newRound: everyone playing is in the round; one not alive comes back now, hooks.respawn: spawn's draws)
        let playing = || room.players.iter().filter(|p| p.team != 0 && !p.spare);
        self.in_round = playing().map(|p| p.id).collect();
        self.respawn = playing().filter(|p| !p.alive).map(|p| p.id).collect();
    }

    /// trails.ts:330 joined: someone coming in mid-round sits it out (a pop, a leave), true when it pops
    pub fn joined(in_round: Option<&[u8]>, room: &Room, i: usize) -> bool {
        let p = &room.players[i];
        matches!(room.phase, Phase::Playing | Phase::Overtime) && !in_round.unwrap_or(&[]).contains(&p.id) && p.alive
    }

    /// trails.ts:182 brainPlaysOn (as timeUp decides it)
    pub fn brain_plays_on(&self, room: &Room) -> bool {
        // (fourTeams.ts leadingTeam: the copy's green and gold points are 0)
        let n = n_teams(room);
        let mut ranked: Vec<(u8, i32)> = (1..=n as u8).map(|t| (t, if t <= 2 { room.score[t as usize - 1] } else { 0 })).collect();
        ranked.sort_by(|a, b| (b.1 - a.1).cmp(&0).then((a.0 as i32 - b.0 as i32).cmp(&0)));
        let leading = !ranked.is_empty() && (ranked.len() < 2 || ranked[0].1 > ranked[1].1);
        let tied = !leading;
        !((!self.st.go && !tied) || self.st.last)
    }

    /// trails.ts:366 botKeys: None = undefined (not the mode's to steer)
    pub fn bot_keys(&mut self, cx: &mut Ctx, me: usize) -> Option<i64> {
        let room = cx.room;
        let mp = &room.players[me];
        let mb = mp.body.as_ref()?;
        if !counting(room) {
            return None;
        }
        let t = room.tick;
        let tf = t as f64;
        if !self.st.go || tf < self.st.start {
            return Some(0);
        }
        let memo = self.memo.iter().find(|m| m.0 == mp.id).map(|m| m.1);
        if let Some((k, until)) = memo {
            if t < until {
                return Some(k);
            }
        }
        let (horizon, every, noise) = match mp.level {
            Some(Level::Expert) => (1.5, 3, 0.0),
            Some(Level::Elite) => (1.2, 4, 0.05),
            Some(Level::Regular) => (0.9, 6, 0.15),
            _ => (0.6, 9, 0.3),
        };
        if !self.grid.as_ref().is_some_and(|g| g.0 == t) {
            let life = life_at(self.st.start, life_of(room), tf);
            self.grid = Some((t, seg_grid(&self.pts, tf, life, room.map.w as f64)));
        }
        let g = &self.grid.as_ref().unwrap().1;
        let (qx, qy, vx0, vy0) = (mb.x, mb.y, mb.vx, mb.vy);
        let r = mb.radius;
        let reach = r + HALF + 0.12;
        let m = &room.map;
        let solid = |x: f64, y: f64| -> bool {
            // (m.grid[Math.floor(y)]?.[Math.floor(x)]: undefined outside the rows, NaN included)
            let (fx, fy) = (x.floor(), y.floor());
            if !(fx >= 0.0 && fy >= 0.0) {
                return true;
            }
            let c = m.grid.get(fy as usize).and_then(|row| row.get(fx as usize)).copied();
            match c {
                None => true,
                Some(c) => is_solid_char(c) || is_diag_char(c),
            }
        };
        let wall = |x: f64, y: f64| solid(x + r * 0.8, y) || solid(x - r * 0.8, y) || solid(x, y + r * 0.8) || solid(x, y - r * 0.8);
        let min = if FIX { room.phys.max_speed * MIN_SHARE } else { 0.0 };
        if self.floor_b.is_none() {
            self.floor_b = Some(floor_box(room));
        }
        let fb = self.floor_b.unwrap();
        let start = self.st.start;
        let box_at = |s: f64| if FIX { safe_box(fb, start, tf + jsnum::round(s * TICK_RATE as f64)) } else { None };
        let out_at = |x: f64, y: f64, s: f64| box_at(s).is_some_and(|b| out_of_box(&b, x, y, r + 0.35));
        let mut fresh_after = f64::INFINITY;
        if let Some((_, mine)) = self.pts.iter().find(|e| e.0 == mp.id).filter(|e| !e.1.is_empty()) {
            let n = mine.len();
            let mut acc = jsnum::hypot(qx - mine[n - 1].x, qy - mine[n - 1].y);
            let mut i = n - 1;
            while i > 0 && acc < FRESH + 0.4 {
                acc += jsnum::hypot(mine[i].x - mine[i - 1].x, mine[i].y - mine[i - 1].y);
                i -= 1;
            }
            fresh_after = mine[i].t;
        }
        let (accel, top) = (room.phys.accel, room.phys.max_speed);
        let others: Vec<(f64, f64, f64, f64)> = room
            .players
            .iter()
            .enumerate()
            .filter(|(i, p)| p.team != 0 && !p.spare && *i != me && p.alive && p.body.is_some())
            .map(|(_, p)| {
                let b = p.body.as_ref().unwrap();
                let v = self.vel.iter().find(|v| v.0 == p.id).map_or((0.0, 0.0), |v| v.1);
                (b.x, b.y, v.0, v.1)
            })
            .collect();
        let me_id = mp.id as f64;
        let memo_k = memo.map(|m| m.0);
        let (mut best_k, mut best_s) = (memo_k.unwrap_or(0), f64::NEG_INFINITY);
        for (k, dx, dy) in DIRS {
            let (mut x, mut y, mut vx, mut vy, mut clear) = (qx, qy, vx0, vy0, horizon);
            let dt = 0.06;
            let mut s = dt;
            while s <= horizon + 1e-6 {
                vx += dx * accel * dt;
                vy += dy * accel * dt;
                let sp = jsnum::hypot(vx, vy);
                if sp > top {
                    vx *= top / sp;
                    vy *= top / sp;
                } else if sp < min && sp > 1e-6 {
                    vx *= min / sp;
                    vy *= min / sp;
                }
                x += vx * dt;
                y += vy * dt;
                let mut bad = wall(x, y) || near_seg(g, x, y, reach, me_id, fresh_after) || out_at(x, y, s);
                if !bad {
                    for o in &others {
                        if jsnum::hypot(o.0 + o.2 * s - x, o.1 + o.3 * s - y) < r * 2.2 {
                            bad = true;
                        }
                    }
                }
                if bad {
                    clear = s - dt;
                    break;
                }
                s += dt;
            }
            let mut roomy = 0;
            for (ox, oy) in [(1.5, 0.0), (-1.5, 0.0), (0.0, 1.5), (0.0, -1.5)] {
                if !wall(x + ox, y + oy) && !near_seg(g, x + ox, y + oy, reach, me_id, fresh_after) && !out_at(x + ox, y + oy, horizon) {
                    roomy += 1;
                }
            }
            let mut score = clear * 10.0 + roomy as f64 * 0.6 + if Some(k) == memo_k { 0.8 } else { 0.0 };
            if noise != 0.0 {
                score += (cx.rng.random() - 0.5) * noise * 10.0;
            }
            if score > best_s {
                best_s = score;
                best_k = k;
            }
        }
        let id = mp.id;
        match self.memo.iter_mut().find(|m| m.0 == id) {
            Some(m) => m.1 = (best_k, t + every),
            None => self.memo.push((id, (best_k, t + every))),
        }
        Some(best_k)
    }
}
