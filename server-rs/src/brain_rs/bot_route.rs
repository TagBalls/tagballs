//! bot.ts's route planning in Rust (brain_rs): planRoute (decide's plan: the dangers, portals, pads and bombs, the
//! search, the neutral flag zone's other tiles, openroute's keep-the-way-we-are-on, the wait at a shut gate), planAs
//! (botRead.ts's Planner), zoneAlt, shutFor, threatShut, notPastShut and timed (padroute), and the gate functions
//! (gateKept, gateThreat, gateComing, gateFear, gateSpot, touchesGate, gateWith, gateSpan, gateExit, gateWindow,
//! mateComing, enemyNear, buttonFor, isOpener, capPoint). The same numbers and the same order of `blocked` calls as the
//! TypeScript (its memos included), top-down, multi-layer maps on the stacked grid (portalWait, targetLayer), the hazards
//! pack's hzBlock and the wait off a hazard's cells (hazards.rs, on a map with saws, movers or crumbling floors); no
//! Sitter blocks (the brain's copy has none). Proof: harness A on the corpus once decide (W1) calls it.
#![allow(clippy::too_many_arguments)]

use std::cell::RefCell;
use std::collections::HashMap;

use super::bot_fns::{portal_takes, solid_at};
use super::bot::{Bot, Ctx, Job, Role, Target, Xy};
use super::cap::{cap_threat, CAP_RACE};
use super::consts::{pu_index, Phys, PHYS, TEAM_BLUE, TEAM_RED};
use super::escape::touch_time;
use super::flags::BOT_FLAGS;
use super::jsnum;
use super::map::{cell_features, cell_layer, cell_x, cell_y, field_at, stack_cell, ExtraBase, Grid, Launch, Shut, C_SEARCH};
const INF: f32 = f32::INFINITY;
use super::moves::MOVES;
use super::escape::{CUT_ELITE, CUT_EXPERT};
use super::read::{Planner, ReadWay, READ};
use super::seen::place_vel;
use super::shots::boost_vel;
use super::time::{route_points, travel_time, TIME};
use super::view::{FeatType, Feature, Gate, ParsedMap};
use super::world::{Ball, Room};

/// botCost.ts C_PLAN
const C_PLAN: usize = 6;
/// bot.ts DOOR_MARGIN, OPEN_R, PORTAL_BERTH, SPAWN_FEAR, OR_HYST, GATE_THREAT, GATE_FEAR(_SHUT), PORTAL_HOLD
const DOOR_MARGIN: f64 = 45.0;
const OPEN_R: f64 = 5.0;
const PORTAL_BERTH: f64 = 2.0;
const SPAWN_FEAR_TICKS: i64 = 90;
const SPAWN_FEAR_R: f64 = 3.0;
const SPAWN_FEAR_W: f64 = 1.0;
const OR_HYST_K: f64 = 0.3;
const OR_HYST_MOM: f64 = 1.0;
const OR_HYST_PRED: f64 = 0.2;
const OR_HYST_VOTES: f64 = 2.0;
const GATE_THREAT_SLACK: f64 = 0.15;
const GATE_FEAR: f64 = 14.0;
pub const GATE_FEAR_SHUT: f64 = 5.0;
pub const PORTAL_HOLD: f64 = 0.6;

fn pu(name: &str) -> usize {
    pu_index(name).expect("powerup")
}
/// bot.ts:189 hyp2 (no Math.hypot: sqrt of the sum)
#[inline]
pub fn hyp2(a: f64, b: f64) -> f64 {
    (a * a + b * b).sqrt()
}
/// bot.ts:190 clampF
#[inline]
fn clamp_f(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}
/// bot.ts:6102 clampI
#[inline]
/// `x || 1`
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
fn clamp_i(v: i64, a: i64, b: i64) -> i64 {
    a.max(b.min(v))
}
/// shared otherTeam
fn other_team(t: u8) -> u8 {
    if t == TEAM_RED as u8 {
        TEAM_BLUE as u8
    } else if t == TEAM_BLUE as u8 {
        TEAM_RED as u8
    } else {
        0
    }
}
/// map.ts goalZoneTeam: the zone a team scores in (MapDef.scoreIn 'own': its own)
pub fn goal_zone_team(def: &serde_json::Value, team: u8) -> u8 {
    if def["scoreIn"].as_str() == Some("own") {
        team
    } else {
        other_team(team)
    }
}
/// map.ts doorOpenAt / doorChangeIn (TIMING's door times: 3 s each)
fn door_open_at(tick: i64, phase: f64) -> bool {
    let (open, shut) = (180i64, 180i64);
    let cycle = open + shut;
    let k = ((tick + if phase != 0.0 { open } else { 0 }) % cycle + cycle) % cycle;
    k < open
}
fn door_change_in(tick: i64, phase: f64) -> i64 {
    let (open, shut) = (180i64, 180i64);
    let cycle = open + shut;
    let k = ((tick + if phase != 0.0 { open } else { 0 }) % cycle + cycle) % cycle;
    if k < open {
        open - k
    } else {
        cycle - k
    }
}
/// bot.ts:6220 gateBlocks
#[inline]
pub fn gate_blocks(s: i64, team: u8) -> bool {
    s == 1 || (s == 2 && team as i64 != TEAM_RED) || (s == 3 && team as i64 != TEAM_BLUE)
}
/// bot.ts GATE_CODE
fn gate_code(g: Option<Gate>) -> i64 {
    match g.unwrap_or(Gate::Off) {
        Gate::Off => 0,
        Gate::All => 1,
        Gate::Red => 2,
        Gate::Blue => 3,
        // (GATE_CODE has no 'team': ?? 0)
        Gate::Team => 0,
    }
}
/// bot.ts:6296 featuresOf (one type, in the map's order)
fn features_of(m: &ParsedMap, t: FeatType) -> impl Iterator<Item = &Feature> {
    m.features.iter().filter(move |f| f.kind == t)
}
/// a ball's place (Box2D getPosition: the wire's f32 values)
#[inline]
fn pos_of(p: &Ball) -> (f64, f64) {
    let b = p.body.as_ref().unwrap();
    (b.x, b.y)
}
#[inline]
fn floor_of(p: &Ball) -> u8 {
    p.body.as_ref().map_or(0, |b| b.floor)
}

/* ---------- what one bot reads of the others (TS: p.bot, p.bot.keepsButton, p.bot.role) ---------- */

/// a bot's fields the others read: holdBtn, its button job, its role
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BotPub {
    pub hold_btn: Option<usize>,
    pub job_btn: Option<usize>,
    pub offense: bool,
    /// its job when it's 'chase': the slot (mateChasing, pastMateCut)
    pub chase_slot: Option<i32>,
    /// bot.ts cutAt (pastMateCut)
    pub cut_at: Option<(f64, f64, i64)>,
}
impl BotPub {
    /// bot.ts:815 keepsButton
    pub fn keeps_button(&self, fi: usize) -> bool {
        self.hold_btn == Some(fi) || self.job_btn == Some(fi)
    }
}
/// W2's per-room books (bot.rs Books.w2): each bot's BotPub as of its last think (world.rs notes it at the bot's
/// making and after each of its thinks, so a bot reads the others as the TypeScript's Bot objects stand then)
#[derive(Default)]
pub struct W2Books {
    pub pubs: Vec<(u8, BotPub)>,
}
impl W2Books {
    pub fn note(&mut self, id: u8, p: BotPub) {
        match self.pubs.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = p,
            None => self.pubs.push((id, p)),
        }
    }
    pub fn of(&self, id: u8) -> Option<BotPub> {
        self.pubs.iter().find(|e| e.0 == id).map(|e| e.1)
    }
}
impl Bot {
    /// what the other bots read of this one
    pub fn pub_info(&self) -> BotPub {
        BotPub {
            hold_btn: self.hold_btn,
            job_btn: self.job.as_ref().filter(|j| j.job == Job::Button).and_then(|j| j.btn),
            offense: self.role == Role::Offense,
            chase_slot: self.job.as_ref().filter(|j| j.job == Job::Chase).map(|j| j.slot),
            cut_at: self.cut_at,
        }
    }
}

/* ---------- the gates ---------- */

/// bot.ts:6524 gateWith: a gate's state with a ball of `team` on one of its buttons too (and the balls on them now)
pub fn gate_with(room: &Room, gb: &[(usize, Vec<usize>)], gate: &Feature, team: u8) -> i64 {
    let reach = PHYS.ball_radius + PHYS.button_radius;
    let mut red = if team as i64 == TEAM_RED { 1 } else { 0 };
    let mut blue = if team as i64 == TEAM_BLUE { 1 } else { 0 };
    for &bi in btns_of(gb, gate.i) {
        if room.feat[bi].s == 0 {
            continue;
        }
        let b = &room.map.features[bi];
        for p in &room.players {
            if !p.alive || p.body.is_none() {
                continue;
            }
            let q = pos_of(p);
            if jsnum::hypot(q.0 - b.cx, q.1 - b.cy) >= reach {
                continue;
            }
            if p.team as i64 == TEAM_RED {
                red += 1;
            } else if p.team as i64 == TEAM_BLUE {
                blue += 1;
            }
        }
    }
    let pr = gate.gate_pressed.unwrap_or(Gate::Off);
    let def = gate.gate_default;
    if pr == Gate::Team {
        if red > 0 && blue == 0 {
            2
        } else if blue > 0 && red == 0 {
            3
        } else {
            gate_code(def)
        }
    } else {
        gate_code(Some(pr))
    }
}
fn btns_of(gb: &[(usize, Vec<usize>)], gi: usize) -> &[usize] {
    gb.iter().find(|e| e.0 == gi).map_or(&[], |e| e.1.as_slice())
}

/// bot.ts:6334 gateKept: a gate open to us now stays open while we go through (its own state, a held button: a
/// person or a bot keeping it, a timer that lasts; the brain's copy keeps no button timers of its own)
pub fn gate_kept(room: &Room, w2: &W2Books, gb: &[(usize, Vec<usize>)], me: usize, gate: &Feature, pos: (f64, f64)) -> bool {
    let mt = room.players[me].team;
    if !gate_blocks(gate_code(gate.gate_default), mt) {
        return true;
    }
    let eta = (jsnum::hypot(gate.cx - pos.0, gate.cy - pos.1) / room.phys.max_speed) * 60.0 + 30.0;
    let reach = PHYS.ball_radius + PHYS.button_radius;
    for &bi in btns_of(gb, gate.i) {
        if room.feat[bi].s == 0 {
            continue;
        }
        let b = &room.map.features[bi];
        if let Some(h) = b.hold {
            if h < 0.0 {
                return true;
            }
        }
        let (mut mine, mut anyone) = (false, false);
        for (pi, p) in room.players.iter().enumerate() {
            if !p.alive || p.body.is_none() {
                continue;
            }
            let q = pos_of(p);
            if jsnum::hypot(q.0 - b.cx, q.1 - b.cy) >= reach {
                continue;
            }
            anyone = true;
            if p.team != mt {
                continue;
            }
            if pi == me {
                mine = true;
            } else if !p.is_bot() || w2.of(p.id).is_some_and(|o| o.keeps_button(bi)) {
                return true;
            }
        }
        match b.hold {
            Some(h) if h > 0.0 => {
                // (room.buttonHolds: never set in the brain's copy, which is never stepped)
                if (if mine { h } else { 0.0 }) > eta {
                    return true;
                }
            }
            _ => {
                if !anyone {
                    return true;
                }
            }
        }
    }
    false
}

/// bot.ts:6363 gateThreat: an open gate an enemy can shut on us before we're through it
pub fn gate_threat(room: &Room, gb: &[(usize, Vec<usize>)], me: usize, gate: &Feature, pos: (f64, f64), vel: (f64, f64)) -> bool {
    let mt = room.players[me].team;
    let enemy = if mt as i64 == TEAM_RED { TEAM_BLUE as u8 } else { TEAM_RED as u8 };
    if !gate_blocks(gate_with(room, gb, gate, enemy), mt) {
        return false;
    }
    let ours = (jsnum::hypot(gate.cx - pos.0, gate.cy - pos.1) + 1.2) / jsnum::max(room.phys.max_speed, jsnum::hypot(vel.0, vel.1)) + GATE_THREAT_SLACK;
    let reach = PHYS.ball_radius + PHYS.button_radius;
    let run = room.phys.max_speed * 1.2;
    for &bi in btns_of(gb, gate.i) {
        let b = &room.map.features[bi];
        for (oi, o) in room.players.iter().enumerate() {
            if o.team != enemy || !o.alive || o.body.is_none() || !room.can_see(me, oi) {
                continue;
            }
            let q = pos_of(o);
            if jsnum::max(0.0, jsnum::hypot(q.0 - b.cx, q.1 - b.cy) - reach) / run < ours {
                return true;
            }
        }
    }
    false
}

/// bot.ts:6394 gateComing: a gate shut to us that a teammate bot keeping its button opens before we get there
pub fn gate_coming(room: &Room, w2: &W2Books, gb: &[(usize, Vec<usize>)], me: usize, gate: &Feature, pos: (f64, f64)) -> bool {
    let mt = room.players[me].team;
    if gate_blocks(gate_with(room, gb, gate, mt), mt) {
        return false;
    }
    let v = room.phys.max_speed;
    let mine = jsnum::hypot(gate.cx - pos.0, gate.cy - pos.1) / v;
    for &bi in btns_of(gb, gate.i) {
        let b = &room.map.features[bi];
        for (pi, p) in room.players.iter().enumerate() {
            if pi == me || p.team != mt || !p.alive || p.body.is_none() || !p.is_bot() || !w2.of(p.id).is_some_and(|o| o.keeps_button(bi)) {
                continue;
            }
            let q = pos_of(p);
            if jsnum::hypot(q.0 - b.cx, q.1 - b.cy) / v + 0.5 < mine {
                return true;
            }
        }
    }
    false
}

/// bot.ts:6419 gateFear: what a gate on our way costs because an enemy could shut it on us (gatefear)
pub fn gate_fear(cx: &mut Ctx, gb: &[(usize, Vec<usize>)], me: usize, gate: &Feature, btns: &[usize], pos: (f64, f64), carrying: bool) -> f64 {
    let room = cx.room;
    let mt = room.players[me].team;
    let d = jsnum::hypot(gate.cx - pos.0, gate.cy - pos.1);
    if d > 14.0 {
        return if btns.iter().any(|&bi| enemy_near(room, mt, &room.map.features[bi], 2.5)) { 12.0 } else { 0.0 };
    }
    if !gate_blocks(gate_with(room, gb, gate, other_team(mt)), mt) {
        return 0.0;
    }
    let p = &room.phys;
    let mine = d / p.max_speed + 0.35;
    let fl = floor_of(&room.players[me]);
    for &bi in btns {
        let b = &room.map.features[bi];
        for oi in 0..room.players.len() {
            let o = &room.players[oi];
            if o.team == mt || o.team == 0 || !o.alive || o.body.is_none() || floor_of(o) != fl || !room.can_see(me, oi) {
                continue;
            }
            let q = pos_of(o);
            if (q.0 - b.cx).abs() > 10.0 || (q.1 - b.cy).abs() > 10.0 {
                continue;
            }
            let grip = o.pu[pu("grip")] > room.tick;
            let v = place_vel(cx, oi);
            let p = &cx.room.phys;
            if touch_time(q.0, q.1, v.0, v.1, b.cx, b.cy, if grip { p.grip_accel } else { p.accel }, p.max_speed) <= mine {
                return if carrying { GATE_FEAR * 2.0 } else { GATE_FEAR };
            }
        }
    }
    0.0
}

/// hazards.ts gateTouch: does a ball of radius r at (x, y) touch the gate tile (tx, ty) (a corner gate: its triangle)
pub fn gate_touch(x: f64, y: f64, r: f64, tx: f64, ty: f64, diag: Option<char>) -> bool {
    let rr = r - PHYS.gate_inset;
    let nx = jsnum::max(tx, jsnum::min(x, tx + 1.0));
    let ny = jsnum::max(ty, jsnum::min(y, ty + 1.0));
    let (dx, dy) = (x - nx, y - ny);
    if dx * dx + dy * dy >= rr * rr {
        return false;
    }
    let tri: [[f64; 2]; 3] = match diag {
        None => return true,
        Some('7') => [[0.0, 0.0], [1.0, 0.0], [0.0, 1.0]],
        Some('9') => [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0]],
        Some('3') => [[1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        Some('1') => [[0.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        Some(_) => return true,
    };
    let (px, py) = (x - tx, y - ty);
    let mut inside = true;
    for i in 0..3 {
        let (a, b) = (tri[i], tri[(i + 1) % 3]);
        let (ex, ey) = (b[0] - a[0], b[1] - a[1]);
        if ex * (py - a[1]) - ey * (px - a[0]) < 0.0 {
            inside = false;
        }
        let l2 = ex * ex + ey * ey;
        let k = jsnum::max(0.0, jsnum::min(1.0, ((px - a[0]) * ex + (py - a[1]) * ey) / l2));
        let (qx, qy) = (a[0] + ex * k - px, a[1] + ey * k - py);
        if qx * qx + qy * qy < rr * rr {
            return true;
        }
    }
    inside
}

/// bot.ts:6509 touchesGate: would a ball at (x, y) on floor fl touch any gate
pub fn touches_gate(m: &ParsedMap, x: f64, y: f64, r: f64, fl: u8) -> bool {
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    for yy in cy - 1..=cy + 1 {
        for xx in cx - 1..=cx + 1 {
            if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                continue;
            }
            for &i in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                let f = &m.features[i];
                if f.kind == FeatType::Gate && f.layer.unwrap_or(0) == fl && gate_touch(x, y, r, f.x as f64, f.y as f64, f.diag) {
                    return true;
                }
            }
        }
    }
    false
}

/// bot.ts:6446 gateSpot: a spot to go to that touches a gate deadly to us now, or one an enemy can make deadly before we
/// leave it, moved to the nearest open cell within 3 tiles that touches none (kept as it is when there's none)
pub fn gate_spot(cx: &mut Ctx, me: usize, at: Target) -> Target {
    let room = cx.room;
    let m = &room.map;
    let r = PHYS.ball_radius + 0.25;
    let fl = floor_of(&room.players[me]);
    if !touches_gate(m, at.x, at.y, r, fl) {
        return at;
    }
    let gb: &[(usize, Vec<usize>)] = &room.gate_buttons;
    let pos = pos_of(&room.players[me]);
    let arrive = jsnum::hypot(at.x - pos.0, at.y - pos.1) / room.phys.max_speed;
    let mt = room.players[me].team;
    let enemy = other_team(mt);
    let memo: RefCell<HashMap<usize, bool>> = RefCell::new(HashMap::new());
    // (bad needs placeVel, so the Ctx: a function over it rather than a closure that holds it)
    fn bad(cx: &mut Ctx, gb: &[(usize, Vec<usize>)], memo: &RefCell<HashMap<usize, bool>>, me: usize, fl: u8, enemy: u8, arrive: f64, fi: usize) -> bool {
        if let Some(&v) = memo.borrow().get(&fi) {
            return v;
        }
        let room = cx.room;
        let mt = room.players[me].team;
        let f = &room.map.features[fi];
        let mut v = false;
        if gate_blocks(room.feat[fi].s as i64, mt) {
            v = true;
        } else if gate_blocks(gate_with(room, gb, f, enemy), mt) {
            'outer: for &bi in btns_of(gb, fi) {
                let b = &room.map.features[bi];
                for oi in 0..room.players.len() {
                    let o = &room.players[oi];
                    if o.team == mt || o.team == 0 || !o.alive || o.body.is_none() || floor_of(o) != fl || !room.can_see(me, oi) {
                        continue;
                    }
                    let q = pos_of(o);
                    if (q.0 - b.cx).abs() > 12.0 || (q.1 - b.cy).abs() > 12.0 {
                        continue;
                    }
                    let grip = o.pu[pu("grip")] > room.tick;
                    let ov = place_vel(cx, oi);
                    let p = &cx.room.phys;
                    if touch_time(q.0, q.1, ov.0, ov.1, b.cx, b.cy, if grip { p.grip_accel } else { p.accel }, p.max_speed) <= arrive + 1.0 {
                        v = true;
                        break 'outer;
                    }
                }
            }
        }
        memo.borrow_mut().insert(fi, v);
        v
    }
    let in_bad = |cx: &mut Ctx, x: f64, y: f64| -> bool {
        let (ccx, ccy) = (x.floor() as i64, y.floor() as i64);
        for yy in ccy - 1..=ccy + 1 {
            for xx in ccx - 1..=ccx + 1 {
                if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                    continue;
                }
                for &i in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                    let f = &m.features[i];
                    if f.kind != FeatType::Gate || f.layer.unwrap_or(0) != fl || !gate_touch(x, y, r, f.x as f64, f.y as f64, f.diag) {
                        continue;
                    }
                    if bad(cx, gb, &memo, me, fl, enemy, arrive, i) {
                        return true;
                    }
                }
            }
        }
        false
    };
    if !in_bad(cx, at.x, at.y) {
        return at;
    }
    let (w, h) = (m.w as f64, m.h as f64);
    let mut best: Option<Target> = None;
    let mut best_n = 0;
    let mut bs = f64::INFINITY;
    let (tx, ty) = (at.x.floor(), at.y.floor());
    for dy in -3i64..=3 {
        for dx in -3i64..=3 {
            let x = tx + dx as f64 + 0.5;
            let y = ty + dy as f64 + 0.5;
            if x < 0.0 || y < 0.0 || x >= w || y >= h || solid_at(m, x, y) {
                continue;
            }
            let (ax, ay) = (x - at.x, y - at.y);
            let da2 = ax * ax + ay * ay;
            if da2 > 3.2 * 3.2 {
                continue;
            }
            let (px, py) = (x - pos.0, y - pos.1);
            let s = da2.sqrt() + 0.1 * (px * px + py * py).sqrt();
            if s >= bs || in_bad(cx, x, y) {
                continue;
            }
            bs = s;
            best = Some(Target { x, y, slow: true, ..Target::default() });
            best_n += 1;
        }
    }
    // (a new Target: its own identity)
    match best {
        Some(mut b) if best_n > 0 => {
            b.uid = cx.books.uid();
            b
        }
        _ => at,
    }
}

/// bot.ts:6559 gateSpan: the [in, out] seconds a ball at (x, y) rolling at (vx, vy) is within GATE_HALF of (cx, cy) on
/// both axes, out at most t1; None when never (or never again)
fn gate_span(x: f64, vx: f64, cx: f64, y: f64, vy: f64, cy: f64, t1: f64) -> Option<(f64, f64)> {
    let half = 0.5 + PHYS.ball_radius - 0.05;
    let (mut t0, mut t1) = (0.0f64, t1);
    for k in 0..2 {
        let (p, vv, c) = if k == 1 { (y, vy, cy) } else { (x, vx, cx) };
        let lo = c - half - p;
        let hi = c + half - p;
        if vv.abs() < 1e-3 {
            if lo > 0.0 || hi < 0.0 {
                return None;
            }
            continue;
        }
        let (mut a, mut b) = (lo / vv, hi / vv);
        if a > b {
            std::mem::swap(&mut a, &mut b);
        }
        t0 = jsnum::max(t0, a);
        t1 = jsnum::min(t1, b);
    }
    if t0 > t1 || t1 <= 0.0 {
        return None;
    }
    Some((t0, t1))
}
/// bot.ts:6585 gateExit: ticks until a ball rolling on is out of this gate (in it now or rolling into it within
/// `within` seconds; -1 neither)
pub fn gate_exit(cx: &mut Ctx, o: usize, gate: &Feature, within: f64) -> i64 {
    let q = pos_of(&cx.room.players[o]);
    let vl = place_vel(cx, o);
    match gate_span(q.0, vl.0, gate.cx, q.1, vl.1, gate.cy, within) {
        None => -1,
        Some((_, t1)) => jsnum::round(t1 * 60.0) as i64,
    }
}
/// bot.ts:6611 gateWindow: the ticks from now a ball rolling on is in this gate and out of it again
pub fn gate_window(cx: &mut Ctx, o: usize, gate: &Feature, within: f64) -> Option<(i64, i64)> {
    let q = pos_of(&cx.room.players[o]);
    let vl = place_vel(cx, o);
    let (t0, t1) = gate_span(q.0, vl.0, gate.cx, q.1, vl.1, gate.cy, within + 1.0)?;
    if t0 > within {
        return None;
    }
    Some((jsnum::round(t0 * 60.0) as i64, jsnum::round(t1 * 60.0) as i64))
}

/// bot.ts:6634 mateComing: a teammate (not us, not on a button) within r of a gate this button drives
pub fn mate_coming(room: &Room, me: usize, btn: &Feature, r: f64) -> bool {
    let reach = PHYS.ball_radius + PHYS.button_radius + 0.3;
    let mt = room.players[me].team;
    for (pi, p) in room.players.iter().enumerate() {
        if pi == me || p.team != mt || !p.alive || p.body.is_none() {
            continue;
        }
        let q = pos_of(p);
        if room.map.features.iter().any(|f| f.kind == FeatType::Button && (q.0 - f.cx).abs() < reach && (q.1 - f.cy).abs() < reach && jsnum::hypot(q.0 - f.cx, q.1 - f.cy) < reach) {
            continue;
        }
        for &ti in btn.targets.as_deref().unwrap_or(&[]) {
            let gt = &room.map.features[ti];
            if gt.kind == FeatType::Gate && jsnum::hypot(q.0 - gt.cx, q.1 - gt.cy) < r {
                return true;
            }
        }
    }
    false
}
/// bot.ts:6649 enemyNear: an enemy of `team` within r (box) of a feature
pub fn enemy_near(room: &Room, team: u8, f: &Feature, r: f64) -> bool {
    room.players.iter().any(|o| {
        if o.team == team || !o.alive || o.body.is_none() {
            return false;
        }
        let q = pos_of(o);
        (q.0 - f.cx).abs() < r && (q.1 - f.cy).abs() < r
    })
}

/// bot.ts:494 shutFor: the cells shut to a team right now by gates and button walls (in cell order; key: "k," each)
pub fn shut_for(room: &Room, g: &Grid, team: u8) -> Shut {
    let m = &room.map;
    let mut cells: Vec<i64> = Vec::new();
    let mut key = String::new();
    // (every cell of the grid, a stacked grid's by its layer's view: cellFeatures; its gates and bars listed once a grid,
    // Grid.gates, in the same order)
    let list = g.gates.get_or_init(|| gates_of(m, g));
    debug_assert!(*list == gates_of(m, g), "Grid.gates is stale");
    for &(k, i) in list {
        let f = &m.features[i];
        let s = room.feat[i].s as i64;
        let shut = if f.kind == FeatType::Bwall { s != 0 } else { gate_blocks(s, team) };
        if shut {
            cells.push(k as i64);
            use std::fmt::Write;
            let _ = write!(key, "{k},");
        }
    }
    Shut { key, cells }
}
/// shut_for's scan: every (cell, feature) of kind Gate or Bwall, cell by cell
fn gates_of(m: &ParsedMap, g: &Grid) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    for k in 0..(g.w * g.h) as usize {
        for &i in cell_features(m, g, k as i64).unwrap_or(&[]) {
            let f = &m.features[i];
            if f.kind == FeatType::Gate || f.kind == FeatType::Bwall {
                out.push((k, i));
            }
        }
    }
    out
}
/// bot.ts:6379 threatShut: shutFor's cells plus the gates open to us that an enemy can shut first
fn threat_shut(room: &Room, g: &Grid, gb: &[(usize, Vec<usize>)], me: usize, shut: Shut, pos: (f64, f64), vel: (f64, f64)) -> Shut {
    let mt = room.players[me].team;
    let mut cells: Option<Vec<i64>> = None;
    let mut key = shut.key.clone();
    for (gi, _) in gb {
        let f = &room.map.features[*gi];
        if f.kind != FeatType::Gate || gate_blocks(room.feat[*gi].s as i64, mt) || !gate_threat(room, gb, me, f, pos, vel) {
            continue;
        }
        let k = stack_cell(g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64);
        cells.get_or_insert_with(|| shut.cells.clone()).push(k);
        key.push_str(&format!("t{k},"));
    }
    match cells {
        Some(c) => Shut { key, cells: c },
        None => shut,
    }
}
/// bot.ts:6116 notPastShut: a launch less the ways whose flight crosses a shut cell
fn not_past_shut(l: &Launch, pad: usize, w: i64, shut: &Shut) -> Launch {
    if shut.cells.is_empty() {
        return l.clone();
    }
    let (x, y) = (pad as i64 % w, pad as i64 / w);
    let mut out = l.clone();
    for i in 0..9 {
        let lk = l.land[i] as i64;
        if lk < 0 {
            continue;
        }
        let (lx, ly) = (lk % w, lk / w);
        let n = (lx - x).abs().max((ly - y).abs());
        for s in 1..=n {
            let c = jsnum::round(y as f64 + ((ly - y) as f64 * s as f64) / n as f64) * w as f64 + jsnum::round(x as f64 + ((lx - x) as f64 * s as f64) / n as f64);
            if !shut.cells.contains(&(c as i64)) {
                continue;
            }
            out.land[i] = -1;
            break;
        }
    }
    out
}
/// bot.ts:6140 timed (padroute): a launch costed by its flight time for this physics
fn timed(l: &Launch, p: &Phys, bomb: bool) -> Launch {
    let b = p.damping;
    let mut tc = [0f32; 9];
    for (i, t) in tc.iter_mut().enumerate() {
        let dx = (i / 3) as f64 - 1.0;
        let dy = (i % 3) as f64 - 1.0;
        let dl0 = jsnum::hypot(dx, dy);
        let dl = if dl0 == 0.0 || dl0.is_nan() { 1.0 } else { dl0 };
        let v0 = if bomb {
            PHYS.bomb_impulse * (1.0 - PHYS.bomb_trigger / PHYS.bomb_radius) - p.max_speed
        } else {
            let v = boost_vel(p, dx / dl, dy / dl, p.max_speed, false);
            jsnum::hypot(v.0, v.1)
        };
        let r = 1.0 - (l.len[i] as f64 * b) / v0;
        *t = ((if r > 0.05 { -crate::jsmath::log(r) / b } else { 6.0 }) * p.max_speed + 1.0) as f32;
    }
    Launch { land: l.land, len: l.len, tc: Some(tc) }
}
/// a TS Map's set (insertion order; a key set again keeps its place)
fn omap_set<V>(m: &mut Vec<(usize, V)>, k: usize, v: V) {
    match m.iter_mut().find(|e| e.0 == k) {
        Some(e) => e.1 = v,
        None => m.push((k, v)),
    }
}

/// bot.ts:6794 capPoint: within CAP_RACE.near of a cap point in sight, the point
fn cap_point(room: &Room, me: usize, target: &Target, pos: (f64, f64)) -> Option<(f64, f64)> {
    let m = &room.map;
    if jsnum::hypot(target.x - pos.0, target.y - pos.1) > CAP_RACE.near {
        return None;
    }
    let mt = room.players[me].team;
    let ok = if m.def["mode"].as_str() == Some("nf") {
        let zt = goal_zone_team(&m.def, mt);
        let k = target.y.floor() as i64 * m.w as i64 + target.x.floor() as i64;
        k >= 0 && (k as usize) < m.by_cell.len() && m.by_cell[k as usize].iter().any(|&i| m.features[i].kind == FeatType::Endzone && m.features[i].team == zt)
    } else {
        m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mt).is_some_and(|h| jsnum::hypot(h.cx - target.x, h.cy - target.y) < 0.6)
    };
    if !ok {
        return None;
    }
    let n = jsnum::max(1.0, (jsnum::hypot(target.x - pos.0, target.y - pos.1) / 0.4).ceil()) as i64;
    // (on our own layer's view)
    let lv = m.layer_view(floor_of(&room.players[me]) as i64);
    for i in 1..n {
        if solid_at(lv, pos.0 + ((target.x - pos.0) * i as f64) / n as f64, pos.1 + ((target.y - pos.1) * i as f64) / n as f64) {
            return None;
        }
    }
    Some((target.x, target.y))
}

/// planRoute's inputs past the Bot, the room and the ball (decide's locals)
pub struct PlanIn<'a> {
    /// the Skill's tactics and dodge (bot.ts SKILL)
    pub tactics: f64,
    pub dodge: f64,
    pub pos: (f64, f64),
    pub vel: (f64, f64),
    pub target: &'a Target,
    pub mx: i64,
    pub my: i64,
    pub tx: i64,
    pub ty: i64,
    pub tk: i64,
    /// the target's layer (multi-layer maps: targetLayer; 0 on one floor)
    pub tl: i64,
    pub here0: i64,
}

impl Bot {
    /// bot.ts:1805 planRoute: decide's route plan; sets path, path_target, repath, wait_at (and hold_btn when at the
    /// button to hold). One random draw (the repath jitter), as the TypeScript's.
    #[allow(unused_assignments)]
    pub fn plan_route(&mut self, cx: &mut Ctx, me: usize, t: i64, pi: &PlanIn) {
        cx.data.cost[C_PLAN] += 1.0;
        let room = cx.room;
        let m = &room.map;
        let w = m.w as i64;
        let h = m.h as i64;
        let mut ps = cx.data.take_scratch(m, false);
        ps.begin();
        let g = cx.data.grid(m);
        let pl = &room.players[me];
        let mt = pl.team;
        let fl = floor_of(pl);
        let (pos, vel) = (pi.pos, pi.vel);
        // (Sitter blocks, shared/sitter.ts: a cell one covers well is shut while it's there; the room's blocks from the
        // fields block, fields.rs)
        let mut sit_cells: Vec<i64> = Vec::new();
        for sb in &room.fields.sitters {
            if sb.die <= t {
                continue;
            }
            let hh = super::powers::SITTER_HALF;
            let mut yy = (sb.y - hh).floor() as i64;
            while yy <= (sb.y + hh).floor() as i64 {
                let mut xx = (sb.x - hh).floor() as i64;
                while xx <= (sb.x + hh).floor() as i64 {
                    if !(xx < 0 || yy < 0 || xx >= w || yy >= h) {
                        let ox = (sb.x + hh).min(xx as f64 + 1.0) - (sb.x - hh).max(xx as f64);
                        let oy = (sb.y + hh).min(yy as f64 + 1.0) - (sb.y - hh).max(yy as f64);
                        if ox > 0.2 && oy > 0.2 {
                            sit_cells.push(stack_cell(&g, sb.l as i64, xx, yy));
                        }
                    }
                    xx += 1;
                }
                yy += 1;
            }
        }
        let gb: &[(usize, Vec<usize>)] = &room.gate_buttons;
        let ng: i64 = self.no_grab.map_or(-1, |i| {
            let f = &m.features[i];
            stack_cell(&g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64)
        });
        let threat_on = MOVES.gatethreat && pi.tactics >= 2.0 && pl.carrying >= 0 && !gb.is_empty();
        let x3 = pi.tactics >= 3.0;
        // (gatefear: gates an enemy can shut on us within GATE_FEAR_SHUT tiles are shut to us)
        let mut fear_shut: Vec<i64> = Vec::new();
        if BOT_FLAGS.gatefear && x3 && !gb.is_empty() {
            for (gi, btns) in gb {
                let gf = &m.features[*gi];
                if gf.kind != FeatType::Gate || hyp2(gf.cx - pos.0, gf.cy - pos.1) > GATE_FEAR_SHUT {
                    continue;
                }
                if gate_fear(cx, gb, me, gf, btns, pos, true) > 0.0 {
                    fear_shut.push(stack_cell(&g, gf.layer.unwrap_or(0) as i64, gf.x as i64, gf.y as i64));
                }
            }
        }
        let carrying = room.holds(pl);
        let hunter = pl.pu[pu("hunter")] > t;
        let mut danger = false;
        macro_rules! add_danger {
            ($ox:expr, $oy:expr, $r:expr, $wt:expr, $l:expr) => {{
                let (opx, opy, r, wt): (f64, f64, f64, f64) = ($ox, $oy, $r, $wt);
                let dl: i64 = $l;
                danger = true;
                let (ox, oy, ri) = (opx.floor() as i64, opy.floor() as i64, r.ceil() as i64);
                for yy in oy - ri..=oy + ri {
                    for xx in ox - ri..=ox + ri {
                        if xx < 0 || yy < 0 || xx >= w || yy >= h {
                            continue;
                        }
                        let d = hyp2(xx as f64 + 0.5 - opx, yy as f64 + 0.5 - opy);
                        if d < r {
                            ps.add(stack_cell(&g, dl, xx, yy) as usize, (r - d) * wt);
                        }
                    }
                }
            }};
        }
        let open_route = BOT_FLAGS.openroute && carrying && !self.kiss && pi.tactics >= 2.0;
        macro_rules! add_danger_sq {
            ($ox:expr, $oy:expr, $r:expr, $wt:expr, $l:expr) => {{
                let (opx, opy, r, wt): (f64, f64, f64, f64) = ($ox, $oy, $r, $wt);
                let dl: i64 = $l;
                danger = true;
                let (x0, y0, ri) = (opx.floor() as i64, opy.floor() as i64, r.ceil() as i64);
                for yy in y0 - ri..=y0 + ri {
                    for xx in x0 - ri..=x0 + ri {
                        if xx < 0 || yy < 0 || xx >= w || yy >= h {
                            continue;
                        }
                        let d = hyp2(xx as f64 + 0.5 - opx, yy as f64 + 0.5 - opy);
                        if d < r {
                            ps.add(stack_cell(&g, dl, xx, yy) as usize, ((r - d) * (r - d) * wt) / r);
                        }
                    }
                }
            }};
        }
        let cap_at = if carrying && BOT_FLAGS.capsure && x3 { cap_point(room, me, pi.target, pos) } else { None };
        for oi in 0..room.players.len() {
            let o = &room.players[oi];
            if o.team == mt || !o.alive || o.body.is_none() || !room.can_see(me, oi) {
                continue;
            }
            let op = pos_of(o);
            let ol = floor_of(o);
            if let Some(ca) = cap_at {
                if ol == fl && !cap_threat(cx, me, ca, oi) {
                    self.cap_sure += 1.0;
                    continue;
                }
            }
            let o = &room.players[oi];
            if open_route {
                let ov = place_vel(cx, oi);
                add_danger_sq!(op.0, op.1, OPEN_R, 3.0 * pi.dodge, ol as i64);
                add_danger_sq!(clamp_f(op.0 + ov.0 * OR_HYST_PRED, 0.5, w as f64 - 0.5), clamp_f(op.1 + ov.1 * OR_HYST_PRED, 0.5, h as f64 - 0.5), OPEN_R, 3.0 * pi.dodge, ol as i64);
            } else if carrying && !self.kiss {
                add_danger!(op.0, op.1, 3.2, 6.0 * pi.dodge, ol as i64);
            }
            if pi.tactics >= 1.0 && !hunter && o.pu[pu("hunter")] > t && !(o.carrying >= 0 && !carrying) {
                add_danger!(op.0, op.1, 4.5, 8.0, ol as i64);
            }
            if pi.tactics >= 2.0 && carrying && (o.pu[pu("blast")] > t || o.pu[pu("freeze")] > t || o.pu[pu("shock")] > t || o.pu[pu("slowmo")] > t) {
                add_danger!(op.0, op.1, 4.0, 3.0, ol as i64);
            }
        }
        if carrying && BOT_FLAGS.spawnfear && pi.tactics >= 1.0 {
            let due = spawn_due(room, me, t);
            if due > 0.0 {
                let mut tw = 0.0;
                for f in features_of(m, FeatType::Spawn) {
                    if f.team != 0 && f.team != mt {
                        tw += f.weight.unwrap_or(1.0);
                    }
                }
                let wt = ((if open_route { 3.0 } else { 6.0 }) * pi.dodge * jsnum::min(2.0, due) * SPAWN_FEAR_W) / jsnum::max(1.0, tw);
                for f in features_of(m, FeatType::Spawn) {
                    if f.team == mt || f.team == 0 {
                        continue;
                    }
                    let r = SPAWN_FEAR_R + f.spread.unwrap_or(0.0);
                    let wf = wt * f.weight.unwrap_or(1.0);
                    if open_route {
                        add_danger_sq!(f.cx, f.cy, r, wf, f.layer.unwrap_or(0) as i64);
                    } else {
                        add_danger!(f.cx, f.cy, r, wf, f.layer.unwrap_or(0) as i64);
                    }
                }
            }
        }
        if open_route && danger {
            let sp = hyp2(vel.0, vel.1);
            if sp > 2.0 {
                let k_ = ((sp * sp) / room.phys.accel) * OR_HYST_MOM;
                for yy in pi.my - 3..=pi.my + 3 {
                    for xx in pi.mx - 3..=pi.mx + 3 {
                        if xx < 0 || yy < 0 || xx >= w || yy >= h {
                            continue;
                        }
                        let (rx, ry) = (xx as f64 + 0.5 - pos.0, yy as f64 + 0.5 - pos.1);
                        let d = hyp2(rx, ry);
                        if !(1.0..=2.5).contains(&d) {
                            continue;
                        }
                        let c = (rx * vel.0 + ry * vel.1) / (d * sp);
                        if c < -0.2 {
                            ps.add(stack_cell(&g, fl as i64, xx, yy) as usize, -c * k_);
                        }
                    }
                }
            }
        }
        if pi.tactics >= 2.0 && !pi.target.direct {
            for f in features_of(m, FeatType::Bomb) {
                if room.feat[f.i].s == 0 {
                    continue;
                }
                danger = true;
                // (bots-bombs calm: a margin, not a wall; the look-ahead still keeps a real touch off)
                let ring = if super::flags::bb(super::flags::BB_CALM) { 1.0 } else { 3.0 };
                for yy in f.y as i64 - 1..=f.y as i64 + 1 {
                    for xx in f.x as i64 - 1..=f.x as i64 + 1 {
                        if (xx != f.x as i64 || yy != f.y as i64) && xx >= 0 && yy >= 0 && xx < w && yy < h {
                            ps.add(stack_cell(&g, f.layer.unwrap_or(0) as i64, xx, yy) as usize, ring);
                        }
                    }
                }
            }
        }
        if let Some(shot) = self.shot.as_ref().filter(|s| s.fly < 0) {
            let shots = cx.data.pad_shots_for(m, &room.phys, mt, false);
            let pf = shots.as_ref().and_then(|l| if shot.pi >= 0 { l.get(shot.pi as usize) } else { None }).map(|s| s.pad);
            if let Some(pfi) = pf {
                let pf = &m.features[pfi];
                danger = true;
                for yy in pf.y as i64 - 1..=pf.y as i64 + 1 {
                    for xx in pf.x as i64 - 1..=pf.x as i64 + 1 {
                        if xx >= 0 && yy >= 0 && xx < w && yy < h {
                            ps.add((yy * w + xx) as usize, if xx == pf.x as i64 && yy == pf.y as i64 { 40.0 } else { 4.0 });
                        }
                    }
                }
            }
        }
        // (the blocked memos: gatehold's and gatekept's by gate (-1 - i and i), gatethreat's)
        // (this plan's memos by feature index, 0 not asked yet, 1 false, 2 true: gate_coming's at `nf + i`, gate_kept's at
        // `i`; gate_threat's)
        let nf = m.features.len();
        let kept_memo: RefCell<Vec<u8>> = RefCell::new(vec![0; 2 * nf]);
        let threat_memo: RefCell<Vec<u8>> = RefCell::new(vec![0; nf]);
        let w2 = &cx.books.w2;
        let blocked0 = |k: usize| -> bool {
            if sit_cells.contains(&(k as i64)) {
                return true;
            }
            if fear_shut.contains(&(k as i64)) {
                return true;
            }
            if k as i64 == ng {
                return true;
            }
            for &i in cell_features(m, &g, k as i64).unwrap_or(&[]) {
                let f = &m.features[i];
                if f.kind == FeatType::Door {
                    let ph = f.phase.unwrap_or(0.0);
                    if !door_open_at(t, ph) || (door_change_in(t, ph) as f64) < DOOR_MARGIN {
                        return true;
                    }
                    continue;
                }
                if f.kind == FeatType::Bwall {
                    if room.feat[i].s != 0 {
                        return true;
                    }
                    continue;
                }
                if f.kind != FeatType::Gate {
                    continue;
                }
                let s = room.feat[i].s as i64;
                if gate_blocks(s, mt) {
                    if !BOT_FLAGS.gatehold {
                        return true;
                    }
                    let v = kept_memo.borrow()[nf + i];
                    let v = match v {
                        0 => {
                            let v = gate_coming(room, w2, gb, me, f, pos);
                            kept_memo.borrow_mut()[nf + i] = 1 + v as u8;
                            v
                        }
                        v => v == 2,
                    };
                    if !v {
                        return true;
                    }
                    continue;
                }
                if threat_on {
                    let v = threat_memo.borrow()[i];
                    let v = match v {
                        0 => {
                            let v = gate_threat(room, gb, me, f, pos, vel);
                            threat_memo.borrow_mut()[i] = 1 + v as u8;
                            v
                        }
                        v => v == 2,
                    };
                    if v {
                        return true;
                    }
                }
                let v = kept_memo.borrow()[i];
                let v = match v {
                    0 => {
                        let v = gate_kept(room, w2, gb, me, f, pos);
                        kept_memo.borrow_mut()[i] = 1 + v as u8;
                        v
                    }
                    v => v == 2,
                };
                if !v {
                    return true;
                }
            }
            false
        };
        // (the hazards pack, hazards.rs: a hazard cell is shut while it would be dangerous about when we'd get there,
        // within 2.5 s: hzBlock, its memo this plan's)
        let hz = cx.data.hz.clone();
        // (by cell: 0 not asked yet, 1 false, 2 true)
        let hz_memo: RefCell<Vec<u8>> = RefCell::new(Vec::new());
        let blocked1 = |k: usize| -> bool {
            if blocked0(k) {
                return true;
            }
            let Some(z) = hz.as_deref() else { return false };
            if let Some(&v) = hz_memo.borrow().get(k).filter(|&&v| v != 0) {
                return v == 2;
            }
            let (l, x, y) = (cell_layer(&g, k as i64), cell_x(&g, k as i64), cell_y(&g, k as i64));
            let eta = (hyp2(x as f64 + 0.5 - pos.0, y as f64 + 0.5 - pos.1) / jsnum::max(3.0, jsnum::min(6.0, hyp2(vel.0, vel.1)))) * 60.0;
            let v = y < h && eta <= 150.0 && super::hazards::cell_danger(z, l, x, y, t as f64 + eta * 0.7 - 10.0, t as f64 + eta * 1.3 + 30.0, &room.feat, mt);
            {
                let mut mm = hz_memo.borrow_mut();
                if mm.len() <= k {
                    mm.resize((g.w * g.h).max(k + 1), 0);
                }
                mm[k] = 1 + v as u8;
            }
            v
        };
        let blocked = &blocked1;
        if pi.tactics >= 2.0 {
            let fear = BOT_FLAGS.gatefear && x3;
            for (gi, btns) in gb {
                let gf = &m.features[*gi];
                let gk = stack_cell(&g, gf.layer.unwrap_or(0) as i64, gf.x as i64, gf.y as i64) as usize;
                if gf.kind != FeatType::Gate || blocked(gk) {
                    continue;
                }
                if fear {
                    // (gatefear is off, botFlags.ts; gate_fear needs the Ctx, which `blocked` holds a part of here)
                    continue;
                }
                if !btns.iter().any(|&bi| enemy_near(room, mt, &m.features[bi], 2.5)) {
                    continue;
                }
                danger = true;
                ps.add(gk, 12.0);
            }
        }
        let mut jumps: Option<Vec<(usize, usize)>> = None;
        if BOT_FLAGS.portaleta && pi.tactics >= 2.0 {
            for f in features_of(m, FeatType::Portal) {
                let Some(to) = f.to else { continue };
                if f.i as i32 == pl.portal_lock || !portal_takes(f, mt) {
                    continue;
                }
                if super::read::portal_wait(room, me, f) > hyp2(f.cx - pos.0, f.cy - pos.1) / (room.phys.max_speed * 1.15) + PORTAL_HOLD {
                    continue;
                }
                omap_set(jumps.get_or_insert_with(Vec::new), stack_cell(&g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64) as usize, stack_cell(&g, f.to_layer.unwrap_or(0) as i64, to.0 as i64, to.1 as i64) as usize);
            }
        } else if pl.portal_ready <= t {
            for f in features_of(m, FeatType::Portal) {
                let Some(to) = f.to else { continue };
                if f.i as i32 == pl.portal_lock || room.feat[f.i].s == 0 || f.pair.is_some_and(|p| room.feat[p].s == 0) || !portal_takes(f, mt) {
                    continue;
                }
                omap_set(jumps.get_or_insert_with(Vec::new), stack_cell(&g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64) as usize, stack_cell(&g, f.to_layer.unwrap_or(0) as i64, to.0 as i64, to.1 as i64) as usize);
            }
        }
        if let Some(j) = &jumps {
            for &(k, _) in j {
                let (l, x, y) = (cell_layer(&g, k as i64), cell_x(&g, k as i64), cell_y(&g, k as i64));
                for dy in -1i64..=1 {
                    for dx in -1i64..=1 {
                        if (dx == 0 && dy == 0) || x + dx < 0 || y + dy < 0 || x + dx >= w || y + dy >= h {
                            continue;
                        }
                        let nk = stack_cell(&g, l, x + dx, y + dy) as usize;
                        if j.iter().any(|e| e.0 == nk) {
                            continue;
                        }
                        danger = true;
                        ps.add(nk, PORTAL_BERTH);
                    }
                }
            }
        }
        let mut launches: Option<Vec<(usize, Launch)>> = None;
        // (not on multi-layer maps: pads there are only rolled over)
        // (bots-bombs, flags.rs bb: boosts for anyone from Regular up, bombs from Elite up, not only a carrier)
        let carry2 = pi.tactics >= 2.0 && pl.carrying >= 0;
        let bb_boost = pl.carrying < 0 && pi.tactics >= 1.0 && super::flags::bb(super::flags::BB_BOOST);
        let bb_bomb = pl.carrying < 0 && pi.tactics >= 2.0 && super::flags::bb(super::flags::BB_LAUNCH);
        if m.gravity == 0.0 && g.s == 0 && (carry2 || bb_boost || bb_bomb) {
            let shut0 = shut_for(room, &g, mt);
            let shut = if MOVES.gatethreat && !gb.is_empty() { threat_shut(room, &g, gb, me, shut0, pos, vel) } else { shut0 };
            let ls = if carry2 || bb_boost { cx.data.launches(m) } else { std::rc::Rc::new(Vec::new()) };
            for (cell, l) in ls.iter() {
                let Some(fi) = m.by_cell[*cell].iter().copied().find(|&i| m.features[i].kind == FeatType::Boost) else { continue };
                let f = &m.features[fi];
                if f.team != 0 && f.team != mt {
                    continue;
                }
                let st = &room.feat[fi];
                let eta = (hyp2(f.cx - pos.0, f.cy - pos.1) / room.phys.max_speed) * 60.0;
                if st.s == 0 && !(x3 && ((st.u - t) as f64) < eta) {
                    continue;
                }
                // (bots-bombs: a non-carrier's jump costed by its flight time, the pad's charge given back)
                let l2 = if BOT_FLAGS.padroute || !carry2 { timed(l, &room.phys, false) } else { l.clone() };
                omap_set(launches.get_or_insert_with(Vec::new), *cell, not_past_shut(&l2, *cell, w, &shut));
            }
            let bt = if carry2 || bb_bomb { cx.data.bomb_throws(m) } else { std::rc::Rc::new(Vec::new()) };
            for (cell, l) in bt.iter() {
                let fi = m.by_cell[*cell].iter().copied().find(|&i| m.features[i].kind == FeatType::Bomb);
                if let Some(fi) = fi {
                    if room.feat[fi].s != 0 && (carry2 || super::bombs::launch_ok(room, me, fi)) {
                        let l2 = if BOT_FLAGS.padroute || !carry2 { timed(l, &room.phys, true) } else { l.clone() };
                        omap_set(launches.get_or_insert_with(Vec::new), *cell, not_past_shut(&l2, *cell, w, &shut));
                    }
                }
            }
        }
        let roomy = if pi.tactics >= 2.0 && m.gravity == 0.0 { cx.data.clear_cost(m) } else { None };
        // (ROOMY: the wall-room costs added on the stretch the dangers wrote; elsewhere read alone: xb)
        let mut xb_range: Option<(i64, i64)> = None;
        let mut extra_is_roomy = false;
        if let Some(r) = &roomy {
            if danger {
                let (lo, hi) = (ps.first(), ps.last());
                let mut i = lo;
                while i <= hi {
                    let iu = i as usize;
                    ps.cost[iu] = (ps.cost[iu] as f64 + r[iu] as f64) as f32;
                    i += 1;
                }
                xb_range = Some((lo, hi));
            } else {
                extra_is_roomy = true;
            }
        }
        let has_extra = danger || extra_is_roomy;
        let danger_arr: Option<&[f32]> = if danger { Some(&ps.cost[..]) } else if extra_is_roomy { roomy.as_deref() } else { None };
        let danger_at = |k: usize| -> f64 {
            match danger_arr {
                None => 0.0,
                Some(d) => match (xb_range, &roomy) {
                    (Some((lo, hi)), Some(r)) if (k as i64) < lo || (k as i64) > hi => r[k] as f64,
                    _ => d[k] as f64,
                },
            }
        };
        let xb = match (xb_range, &roomy) {
            (Some((lo, hi)), Some(r)) => Some(super::map::ExtraBase { base: &r[..], lo, hi }),
            _ => None,
        };
        // (spikegap's chased carrier and traffic: heelsAt; the gap grid itself is off, botFlags.ts spikegap)
        if carrying && room.players.iter().any(|o| o.team != mt && o.alive && o.body.is_some() && hyp2(o.body.as_ref().unwrap().x - pos.0, o.body.as_ref().unwrap().y - pos.1) < 4.0) {
            self.heels_at = t;
        }
        if !carrying {
            for (oi, o) in room.players.iter().enumerate() {
                if oi == me || !o.alive || o.body.is_none() || (o.carrying >= 0 && o.team != mt) {
                    continue;
                }
                let q = pos_of(o);
                if (q.0 - pos.0).abs() < 3.0 && (q.1 - pos.1).abs() < 3.0 && hyp2(q.0 - pos.0, q.1 - pos.1) < 3.0 {
                    self.heels_at = t;
                    break;
                }
            }
        }
        let gap = BOT_FLAGS.spikegap && roomy.is_some() && {
            let heels = t - self.heels_at < if carrying { 180 } else { 60 };
            let sg = cx.data.spike_gaps(m);
            !(heels && super::map::near_gap(&sg, fl as i64, pos.0, pos.1, super::map::GAP_REACH + 2.0).is_none())
        };
        let pg = if gap { cx.data.gap_grid(m) } else { cx.data.grid(m) };
        // (the start's and the target's rows on the stacked grid)
        let sx = clamp_i(pi.mx, 0, w - 1);
        let sy = clamp_i(pi.my, 0, h - 1) + if g.s != 0 { fl as i64 * g.s as i64 } else { 0 };
        let ty_s = pi.ty + if g.s != 0 { pi.tl * g.s as i64 } else { 0 };
        let shut_now = shut_for(room, &g, mt);
        let trip = true;
        let mut bl = |k: usize| blocked(k);
        let mut path = cx.data.find_path(m, gap, sx, sy, pi.tx, ty_s, &mut bl, if has_extra { danger_arr } else { None }, jumps.as_deref(), launches.as_deref(), Some(&shut_now), xb.as_ref(), trip);
        let cost_of = |p: &[usize]| -> f64 {
            let mut c = 0.0;
            let (mut px, mut py) = (pi.mx, pi.my);
            for &k in p {
                let (x, y) = (cell_x(&g, k as i64), cell_y(&g, k as i64));
                c += (if x != px && y != py { 1.414 } else { 1.0 }) * (pg.cost[k] as f64 + danger_at(k));
                px = x;
                py = y;
            }
            c
        };
        // nfzone: the zone's other tiles near us
        if path.is_some() && carrying && m.def["mode"].as_str() == Some("nf") && pi.tactics >= 1.0 && g.s == 0 && danger_arr.is_some() {
            let zt = goal_zone_team(&m.def, mt);
            let zf = cx.data.field_to_zone(m, zt);
            if let Some(zf) = zf.filter(|zf| zf[(sy * w + sx) as usize] as f64 <= 8.0) {
                let _ = zf;
                let d_arr = danger_arr.unwrap();
                let (tx0, ty0) = (pi.tk % w, pi.tk / w);
                let (mut c1, mut s1, mut c2, mut s2) = (-1i64, f64::INFINITY, -1i64, f64::INFINITY);
                for f in features_of(m, FeatType::Endzone) {
                    if f.team != zt {
                        continue;
                    }
                    let k = f.y as i64 * w + f.x as i64;
                    if (f.x as i64 - tx0).abs() + (f.y as i64 - ty0).abs() < 2 || pg.cost[k as usize] == f32::INFINITY || blocked(k as usize) {
                        continue;
                    }
                    let d = jsnum::hypot((f.x as i64 - sx) as f64, (f.y as i64 - sy) as f64);
                    if d > 10.0 {
                        continue;
                    }
                    let sc = d + d_arr[k as usize] as f64 * 0.5;
                    if sc < s1 {
                        if c1 >= 0 && ((c1 % w) - f.x as i64).abs() + ((c1 / w) - f.y as i64).abs() >= 2 {
                            c2 = c1;
                            s2 = s1;
                        }
                        c1 = k;
                        s1 = sc;
                    } else if sc < s2 && ((c1 % w) - f.x as i64).abs() + ((c1 / w) - f.y as i64).abs() >= 2 {
                        c2 = k;
                        s2 = sc;
                    }
                }
                let mut best: Option<Vec<usize>> = None;
                let mut bc = cost_of(path.as_deref().unwrap());
                for k in [c1, c2] {
                    if k < 0 {
                        continue;
                    }
                    let shut_z = shut_for(room, &g, mt);
                    let mut bl = |k: usize| blocked(k);
                    let p = cx.data.find_path(m, gap, sx, sy, k % w, k / w, &mut bl, Some(d_arr), jumps.as_deref(), launches.as_deref(), Some(&shut_z), xb.as_ref(), trip);
                    let Some(p) = p else { continue };
                    let c = cost_of(&p);
                    if c < bc - 1.0 {
                        bc = c;
                        best = Some(p);
                    }
                }
                if best.is_some() {
                    path = best;
                }
            }
        }
        // openroute: keep the way we're on unless the new one is clearly better
        if (open_route || (carrying && !self.kiss && pi.tactics >= 1.0 && BOT_FLAGS.reghyst)) && path.as_ref().is_some_and(|p| p.len() > 1) && self.path.len() > 1 && self.path_target as i64 == pi.tk {
            let p_new = path.clone().unwrap();
            let from = self.path.iter().position(|&k| k as i64 == pi.here0).unwrap_or(0);
            let old: Vec<usize> = self.path[from..].iter().map(|&k| k as usize).collect();
            let k0 = old[0] as i64;
            let near = (cell_x(&g, k0) - pi.mx).abs().max((cell_y(&g, k0) - pi.my).abs()) <= 1 && cell_layer(&g, k0) == fl as i64;
            let nn = p_new.len().min(20);
            let mut by = 0usize;
            for &k in &p_new[..nn] {
                let (x, y, l) = (cell_x(&g, k as i64), cell_y(&g, k as i64), cell_layer(&g, k as i64));
                let mut hit = false;
                let mut dy = -1i64;
                while dy <= 1 && !hit {
                    let mut dx = -1i64;
                    while dx <= 1 && !hit {
                        let (xx, yy) = (x + dx, y + dy);
                        hit = xx >= 0 && yy >= 0 && xx < w && yy < h && old.contains(&(stack_cell(&g, l, xx, yy) as usize));
                        dx += 1;
                    }
                    dy += 1;
                }
                if hit {
                    by += 1;
                }
            }
            let shared = by as f64 >= nn as f64 * 0.8;
            let via_gate = |p: &[usize]| p.iter().any(|&k| cell_features(m, &g, k as i64).unwrap_or(&[]).iter().any(|&i| m.features[i].kind == FeatType::Gate));
            if BOT_FLAGS.gatehold && near && !shared && via_gate(&p_new) && !via_gate(&old) {
                self.or_votes = 0.0;
            } else if near && !shared && !old.iter().any(|&k| pg.cost[k] == f32::INFINITY || blocked(k)) {
                let timed_on = BOT_FLAGS.timeroute && x3 && m.gravity == 0.0 && g.s == 0;
                let time_of = |p: &[usize]| -> f64 {
                    let ph = &room.phys;
                    let cells: Vec<i32> = p.iter().map(|&k| k as i32).collect();
                    let roll = travel_time(ph, pos.0, pos.1, vel.0, vel.1, &route_points(w as i32, &cells, 3), false, None);
                    let mut extra = 0.0;
                    let (mut px, mut py) = (pi.mx, pi.my);
                    for &k in p {
                        let (x, y) = (cell_x(&g, k as i64), cell_y(&g, k as i64));
                        extra += (if x != px && y != py { 1.414 } else { 1.0 }) * (pg.cost[k] as f64 - 1.0 + danger_at(k));
                        px = x;
                        py = y;
                    }
                    (if roll.is_nan() { TIME.max_sec } else { roll }) + extra / ph.max_speed
                };
                let co = if timed_on { time_of(&old) } else { cost_of(&old) };
                let cn = if timed_on { time_of(&p_new) } else { cost_of(&p_new) };
                let margin = if timed_on { 3.0 / room.phys.max_speed } else { 3.0 };
                if cn > co - margin - OR_HYST_K * co {
                    path = Some(old);
                    self.or_votes = 0.0;
                } else {
                    self.or_votes += 1.0;
                    if self.or_votes < OR_HYST_VOTES {
                        path = Some(old);
                    } else {
                        self.or_votes = 0.0;
                    }
                }
            } else {
                self.or_votes = 0.0;
            }
        }
        self.wait_at = None;
        if path.is_none() && g.s != 0 {
            let mut bl = |k: usize| blocked(k);
            path = self.portal_wait_route(room, &mut *cx.data, me, &g, sx, sy, pi.tx, ty_s, &mut bl, if has_extra { danger_arr } else { None }, xb.as_ref());
        }
        if path.is_none() {
            // a closed gate in the way: one attacker holds its button, the rest wait outside
            let mut never = |_k: usize| false;
            let open = cx.data.find_path(m, false, sx, sy, pi.tx, ty_s, &mut never, None, None, None, None, None, false);
            let cut = open.as_ref().and_then(|o| o.iter().position(|&k| blocked(k)));
            if let (Some(open), Some(cut)) = (open, cut) {
                let gate_cell = open[cut];
                let button = button_for(m, gate_cell);
                let opener = self.is_opener(room, &cx.books.w2, me);
                let gate_team = cell_features(m, &g, gate_cell as i64).unwrap_or(&[]).iter().map(|&i| &m.features[i]).find(|f| f.kind == FeatType::Gate).map_or(0, |f| f.team);
                if let Some(bi) = button {
                    let b = &m.features[bi];
                    if opener && gate_team != mt && (mate_coming(room, me, b, 10.0) || b.hold.is_some_and(|h| h != 0.0)) {
                        let mut bl = |k: usize| blocked(k);
                        let by = b.y as i64 + if g.s != 0 { b.layer.unwrap_or(0) as i64 * g.s as i64 } else { 0 };
                        path = cx.data.find_path(m, false, sx, sy, b.x as i64, by, &mut bl, None, None, None, None, None, false);
                        if path.is_some() {
                            self.wait_at = Some(Xy { x: b.cx, y: b.cy });
                        }
                        if hyp2(pos.0 - b.cx, pos.1 - b.cy) < 0.7 {
                            self.hold_btn = Some(bi);
                            self.hold_until = t + 20 * 60;
                        }
                    }
                }
                if self.wait_at.is_none() {
                    let mut p: Vec<usize> = open[..1.max(cut.saturating_sub(2)).min(open.len())].to_vec();
                    // (never wait on a hazard's cells: back off till clear of them, or to the nearest clear cell round us)
                    if let Some(z) = hz.as_deref() {
                        let on_hz = |k: usize| super::hazards::on_hz(z, cell_layer(&g, k as i64), cell_x(&g, k as i64), cell_y(&g, k as i64));
                        while p.len() > 1 && on_hz(*p.last().unwrap()) {
                            p.pop();
                        }
                        let mut k = *p.last().unwrap();
                        if on_hz(k) {
                            super::hazards::cov(5);
                            let (mx, my) = (pi.mx, pi.my);
                            let mut bd = f64::INFINITY;
                            for yy in my - 3..=my + 3 {
                                for xx in mx - 3..=mx + 3 {
                                    if xx < 0 || yy < 0 || xx >= w || yy >= h {
                                        continue;
                                    }
                                    let kk = stack_cell(&g, fl as i64, xx, yy) as usize;
                                    let dd = hyp2(xx as f64 + 0.5 - pos.0, yy as f64 + 0.5 - pos.1);
                                    if g.cost[kk] != INF && !on_hz(kk) && dd < bd {
                                        bd = dd;
                                        k = kk;
                                    }
                                }
                            }
                            p = vec![k];
                        }
                    }
                    let k = *p.last().unwrap();
                    self.wait_at = Some(Xy { x: cell_x(&g, k as i64) as f64 + 0.5, y: cell_y(&g, k as i64) as f64 + 0.5 });
                    path = Some(p);
                }
            }
        }
        let _ = g;
        self.path = path.map(|p| p.into_iter().map(|k| k as i32).collect()).unwrap_or_default();
        self.path_target = pi.tk as i32;
        let jitter = (cx.rng.random() * 6.0).floor() as i64;
        self.repath = t + if pl.carrying >= 0 { 6 } else { 12 } + jitter;
        cx.data.put_scratch(m, false, ps);
    }

    /// bot.ts:2496 portalWait: multi-layer maps: no way to the target's layer right now (its portal resting, or the one
    /// we came out of): go and wait on it, or step off the one we came out of. Sets wait_at; None when no portal leads
    /// there at all
    fn portal_wait_route(&mut self, room: &Room, data: &mut super::map::BotData, me: usize, g: &Grid, sx: i64, sy: i64, tx: i64, ty: i64, blocked: &mut dyn FnMut(usize) -> bool, danger: Option<&[f32]>, xb: Option<&ExtraBase>) -> Option<Vec<usize>> {
        let m = &room.map;
        let pl = &room.players[me];
        let mut all: Vec<(usize, usize)> = Vec::new();
        for f in features_of(m, FeatType::Portal) {
            let Some(to) = f.to else { continue };
            if !portal_takes(f, pl.team) {
                continue;
            }
            omap_set(&mut all, stack_cell(g, f.layer.unwrap_or(0) as i64, f.x as i64, f.y as i64) as usize, stack_cell(g, f.to_layer.unwrap_or(0) as i64, to.0 as i64, to.1 as i64) as usize);
        }
        if all.is_empty() {
            return None;
        }
        let p = data.find_path(m, false, sx, sy, tx, ty, blocked, danger, Some(&all), None, None, xb, false)?;
        let start = (sy * g.w as i64 + sx) as usize;
        let get = |k: usize| all.iter().find(|e| e.0 == k).map(|e| e.1);
        // (the portal on the way: the cell before the first trip)
        let (mut prev, mut at) = (start, -1i64);
        for (i, &k) in p.iter().enumerate() {
            if get(prev) == Some(k) {
                at = i as i64 - 1;
                break;
            }
            prev = k;
        }
        if prev == start && at < 0 && get(start) != p.first().copied() {
            return Some(p);
        }
        let pk = if at >= 0 { p[at as usize] } else { start };
        let lock = if pl.portal_lock >= 0 { m.features.get(pl.portal_lock as usize) } else { None };
        if let Some(lk) = lock.filter(|lk| stack_cell(g, lk.layer.unwrap_or(0) as i64, lk.x as i64, lk.y as i64) == pk as i64) {
            let _ = lk;
            // (off the portal we came out of: two tiles to the first open side)
            let (l, x, y) = (cell_layer(g, pk as i64), cell_x(g, pk as i64), cell_y(g, pk as i64));
            for (dx, dy) in [(0i64, -2i64), (2, 0), (-2, 0), (0, 2), (2, -2), (-2, -2), (2, 2), (-2, 2)] {
                let (nx, ny) = (x + dx, y + dy);
                if nx < 0 || ny < 0 || nx >= m.w as i64 || ny >= m.h as i64 || g.cost[stack_cell(g, l, nx, ny) as usize] == INF {
                    continue;
                }
                self.wait_at = Some(Xy { x: nx as f64 + 0.5, y: ny as f64 + 0.5 });
                return Some(vec![]);
            }
            return None;
        }
        let (px, py, pll) = (cell_x(g, pk as i64) as f64 + 0.5, cell_y(g, pk as i64) as f64 + 0.5, cell_layer(g, pk as i64));
        self.wait_at = Some(Xy { x: px, y: py });
        // (someone else is already waiting on it: wait our turn a tile and a half off it, on our side)
        let pos = pos_of(pl);
        for (oi, o) in room.players.iter().enumerate() {
            if oi == me || !o.alive || o.body.is_none() || floor_of(o) as i64 != pll {
                continue;
            }
            let q = pos_of(o);
            if jsnum::hypot(q.0 - px, q.1 - py) > 1.0 {
                continue;
            }
            let (dx, dy) = (pos.0 - px, pos.1 - py);
            let d = or1(jsnum::hypot(dx, dy));
            let (wx, wy) = (px + (dx / d) * 1.6, py + (dy / d) * 1.6);
            if g.cost[stack_cell(g, pll, clamp_i(wx.floor() as i64, 0, m.w as i64 - 1), clamp_i(wy.floor() as i64, 0, m.h as i64 - 1)) as usize] != INF {
                self.wait_at = Some(Xy { x: wx, y: wy });
            }
            return Some(vec![]);
        }
        Some(if at >= 0 { p[..=at as usize].to_vec() } else { vec![] })
    }

    /// bot.ts:854 isOpener: the lowest-numbered attacking bot on the team that isn't carrying (players order)
    fn is_opener(&self, room: &Room, w2: &W2Books, me: usize) -> bool {
        let mt = room.players[me].team;
        for (pi, p) in room.players.iter().enumerate() {
            if p.team != mt || !p.is_bot() || !p.alive || p.carrying >= 0 {
                continue;
            }
            let offense = if pi == me { self.role == Role::Offense } else { w2.of(p.id).is_some_and(|o| o.offense) };
            if offense {
                return pi == me;
            }
        }
        false
    }
}

/// bot.ts:2430 spawnDue: enemies due back within SPAWN_FEAR.ticks (0 holding TagBall, a bomb or a Mine)
fn spawn_due(room: &Room, me: usize, t: i64) -> f64 {
    let pl = &room.players[me];
    if pl.pu[pu("hunter")] > t || pl.pu[pu("blast")] > t || pl.pu[pu("freeze")] > t || pl.pu[pu("mine")] > t {
        return 0.0;
    }
    let ot = other_team(pl.team);
    room.players.iter().filter(|o| o.team == ot && !o.alive && !o.spare && o.respawn_at > t && o.respawn_at - t <= SPAWN_FEAR_TICKS).count() as f64
}
/// bot.ts:847 buttonFor: the first button that drives the gate (or button wall) on a cell
fn button_for(m: &ParsedMap, gate_cell: usize) -> Option<usize> {
    let gate = m.by_cell.get(gate_cell).into_iter().flatten().map(|&i| &m.features[i]).find(|f| f.kind == FeatType::Gate || f.kind == FeatType::Bwall)?;
    m.features.iter().find(|f| f.kind == FeatType::Button && f.targets.as_ref().is_some_and(|t| t.contains(&gate.i))).map(|f| f.i)
}

/// bot.ts:821 planAs (botRead.ts Planner): enemy carrier E's way home as an Expert carrier in its place would plan it
impl Planner for Bot {
    fn plan_as(&mut self, cx: &mut Ctx, e: usize) -> Option<Vec<i32>> {
        let room = cx.room;
        let m = &room.map;
        let pe = &room.players[e];
        if pe.body.is_none() || m.gravity != 0.0 {
            return None;
        }
        let t = room.tick;
        let pos = pos_of(pe);
        let vel = place_vel(cx, e);
        let target = if m.def["mode"].as_str() == Some("nf") {
            let z = cx.data.field_to_zone(m, goal_zone_team(&m.def, pe.team));
            let r = z.map(|z| super::map::route_down(m, &z, pos.0, pos.1, 400)).unwrap_or_default();
            r.last().map(|&k| Target { x: (k as i64 % m.w as i64) as f64 + 0.5, y: (k as i64 / m.w as i64) as f64 + 0.5, ..Target::default() })
        } else {
            m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == pe.team).map(|h| Target { x: h.cx, y: h.cy, ..Target::default() })
        };
        let target = target?;
        let (mx, my) = (pos.0.floor() as i64, pos.1.floor() as i64);
        let tx = clamp_i(target.x.floor() as i64, 0, m.w as i64 - 1);
        let ty = clamp_i(target.y.floor() as i64, 0, m.h as i64 - 1);
        let g = cx.data.grid(m);
        let fl = floor_of(pe) as i64;
        let tl = if g.s != 0 { target_layer(room, e, &target, fl) } else { 0 };
        let tk = stack_cell(&g, tl, tx, ty);
        // (plancap is off, botFlags.ts)
        self.repath = 0;
        let pi = PlanIn { tactics: 3.0, dodge: 1.8, pos, vel, target: &target, mx, my, tx, ty, tk, tl, here0: stack_cell(&g, fl, mx, my) };
        self.plan_route(cx, e, t, &pi);
        if self.path.is_empty() {
            None
        } else {
            Some(self.path.clone())
        }
    }
}

/// bot.ts:6069 targetLayer: the layer a target is on (multi-layer maps): its own when it says, else that of the feature
/// or ball it's at or by (within a tile and a half), else our own; never one where its cell is wall while ours is open
pub fn target_layer(room: &Room, me: usize, t: &Target, fl: i64) -> i64 {
    if let Some(l) = t.l {
        if l < room.map.n_layers() as f64 {
            return l as i64;
        }
    }
    let (mut best, mut bd) = (fl, 2.25f64);
    for f in &room.map.features {
        let (a, b) = (f.cx - t.x, f.cy - t.y);
        let d = a * a + b * b;
        if d < bd {
            bd = d;
            best = f.layer.unwrap_or(0) as i64;
        }
    }
    for (oi, o) in room.players.iter().enumerate() {
        if oi == me || !o.alive || o.body.is_none() {
            continue;
        }
        let q = pos_of(o);
        let (a, b) = (q.0 - t.x, q.1 - t.y);
        let d = a * a + b * b;
        if d < bd {
            bd = d;
            best = floor_of(o) as i64;
        }
    }
    if best != fl && solid_at(room.map.layer_view(best), t.x, t.y) && !solid_at(room.map.layer_view(fl), t.x, t.y) {
        return fl;
    }
    best
}

/// counts for the books: cells a plan's searches popped (botMap searchPops), as C_SEARCH reads them
pub fn plan_pops(cx: &Ctx) -> f64 {
    cx.data.cost[C_SEARCH]
}

/* ---------- route cuts (readroute, routecut), rings and ways ---------- */

/// bot.ts:6731 ringCells: open cells 1.4 to 3.2 tiles from a flag (and under 6 of travel from it), clear of spikes
pub fn ring_cells(cx: &mut Ctx, flag: usize) -> Vec<usize> {
    let m = &cx.room.map;
    let g = cx.data.grid(m);
    let fl = &m.features[flag];
    let f = cx.data.field_to(m, fl.cx, fl.cy, None);
    let mut list = Vec::new();
    for y in fl.y as i64 - 4..=fl.y as i64 + 4 {
        for x in fl.x as i64 - 4..=fl.x as i64 + 4 {
            if x < 0 || y < 0 || x >= m.w as i64 || y >= m.h as i64 {
                continue;
            }
            let k = (y * m.w as i64 + x) as usize;
            let d = jsnum::hypot(x as f64 + 0.5 - fl.cx, y as f64 + 0.5 - fl.cy);
            if (1.4..=3.2).contains(&d) && (g.cost[k] as f64) < 4.0 && f.as_ref().is_none_or(|f| (f[k] as f64) < 6.0) {
                list.push(k);
            }
        }
    }
    list
}
/// bot.ts:6752 routeTo: the way from a feature downhill on a field (400 cells at most)
pub fn route_to(m: &ParsedMap, field: &[f32], from: &Feature) -> Vec<usize> {
    super::map::route_down(m, field, from.cx, from.cy, 400)
}
/// bot.ts:6824 wayCells: a read way's cells
pub fn way_cells(m: &ParsedMap, w: &ReadWay) -> Vec<i64> {
    (0..w.n).map(|i| (w.y[i] as f64).floor() as i64 * m.w as i64 + (w.x[i] as f64).floor() as i64).collect()
}
/// bot.ts:6812 gateShutNear: a gate shut to `team` on the cell at (x, y) or one beside it
pub fn gate_shut_near(room: &Room, team: u8, x: f64, y: f64) -> bool {
    let m = &room.map;
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    for yy in cy - 1..=cy + 1 {
        for xx in cx - 1..=cx + 1 {
            if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                continue;
            }
            for &i in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                if m.features[i].kind == FeatType::Gate && gate_blocks(room.feat[i].s as i64, team) {
                    return true;
                }
            }
        }
    }
    false
}
/// bot.ts:6779 viaPortal (cutportal): the soonest we get to (x, y) by way of one of our portals; Infinity without one
pub fn via_portal(room: &Room, me: usize, x: f64, y: f64, a: f64) -> f64 {
    let m = &room.map;
    let p = &room.phys;
    let pl = &room.players[me];
    let b = pl.body.as_ref().unwrap();
    let fl = b.floor;
    let mut best = f64::INFINITY;
    for f in features_of(m, FeatType::Portal) {
        let Some(to) = f.to else { continue };
        if f.i as i32 == pl.portal_lock || f.layer.unwrap_or(0) != fl || f.to_layer.unwrap_or(0) != fl || !portal_takes(f, pl.team) {
            continue;
        }
        let after = jsnum::hypot(x - (to.0 as f64 + 0.5), y - (to.1 as f64 + 0.5)) / p.max_speed;
        if after >= best {
            continue;
        }
        let reach = jsnum::max(touch_time(b.x, b.y, b.vx, b.vy, f.cx, f.cy, a, p.max_speed), super::read::portal_wait(room, me, f));
        if reach + 0.1 + after < best {
            best = reach + 0.1 + after;
        }
    }
    best
}
/// the straight way a to b has no wall on it (sampled every 0.4 tiles): routeCut's and cutOnWay's `clear`
fn clear_line(m: &ParsedMap, ax: f64, ay: f64, bx: f64, by: f64) -> bool {
    let n = jsnum::max(1.0, (jsnum::hypot(bx - ax, by - ay) / 0.4).ceil()) as i64;
    for i in 1..n {
        if solid_at(m, ax + ((bx - ax) * i as f64) / n as f64, ay + ((by - ay) * i as f64) / n as f64) {
            return false;
        }
    }
    true
}

impl Bot {
    /// bot.ts:5389 mateChasing (follow0): a live teammate bot chasing in this slot
    pub fn mate_chasing(room: &Room, w2: &W2Books, me: usize, slot: i32) -> bool {
        let mt = room.players[me].team;
        room.players.iter().enumerate().any(|(pi, p)| pi != me && p.team == mt && p.alive && p.body.is_some() && p.is_bot() && w2.of(p.id).is_some_and(|o| o.chase_slot == Some(slot)))
    }
    /// bot.ts:5402 pastMateCut (cutspread): the first index on the read way 4 tiles past where our first chaser cuts the
    /// carrier off (0: no first chaser cutting)
    pub fn past_mate_cut(room: &Room, w2: &W2Books, me: usize, w: &ReadWay) -> usize {
        let mt = room.players[me].team;
        for (pi, p) in room.players.iter().enumerate() {
            if pi == me || p.team != mt || !p.is_bot() {
                continue;
            }
            let Some(o) = w2.of(p.id) else { continue };
            let Some(c) = o.cut_at else { continue };
            if room.tick - c.2 > 12 || o.chase_slot != Some(0) {
                continue;
            }
            let (mut bi, mut bd) = (0usize, f64::INFINITY);
            for i in 0..w.n {
                let d = jsnum::hypot(w.x[i] as f64 - c.0, w.y[i] as f64 - c.1);
                if d < bd {
                    bd = d;
                    bi = i;
                }
            }
            let mut walked = 0.0;
            for i in bi + 1..w.n {
                walked += jsnum::hypot(w.x[i] as f64 - w.x[i - 1] as f64, w.y[i] as f64 - w.y[i - 1] as f64);
                if walked >= 4.0 {
                    return i;
                }
            }
            return w.n;
        }
        0
    }
    /// bot.ts:5418 cutOnWay: on a read way, the first point we get to CUT.spare seconds before the carrier does
    pub fn cut_on_way(cx: &mut Ctx, me: usize, tactics: i32, e: usize, w: &ReadWay) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let c = if tactics >= 3 { CUT_EXPERT } else { CUT_ELITE };
        let pl = &room.players[me];
        let b = pl.body.as_ref().unwrap();
        let (pos, vel) = ((b.x, b.y), (b.vx, b.vy));
        let eb = room.players[e].body.as_ref().unwrap();
        let ep = (eb.x, eb.y);
        if jsnum::hypot(ep.0 - pos.0, ep.1 - pos.1) < c.close {
            return None;
        }
        let p = &room.phys;
        let a = if pl.pu[pu("grip")] > room.tick { p.grip_accel } else { p.accel };
        let cut_p = BOT_FLAGS.cutportal && features_of(m, FeatType::Portal).next().is_some();
        let (mut walked, mut px, mut py) = (0.0f64, ep.0, ep.1);
        let lim = (w.n as f64).min(c.n) as usize;
        for i in 0..lim {
            let (x, y) = (w.x[i] as f64, w.y[i] as f64);
            walked += jsnum::hypot(x - px, y - py);
            px = x;
            py = y;
            if walked < 1.5 {
                continue;
            }
            if BOT_FLAGS.readsafe && gate_shut_near(room, pl.team, x, y) {
                continue;
            }
            let dd = jsnum::hypot(x - pos.0, y - pos.1);
            let tc = w.t[i] as f64;
            let mt = if READ.touch { touch_time(pos.0, pos.1, vel.0, vel.1, x, y, a, p.max_speed) } else { dd / (p.max_speed * 1.1) };
            if mt + c.spare <= tc && (dd <= 2.0 || mt * 1.35 + c.spare <= tc || clear_line(m.layer_view(floor_of(pl) as i64), pos.0, pos.1, x, y)) {
                return Some(Target { x, y, uid: cx.books.uid(), ..Target::default() });
            }
            if cut_p && mt + c.spare > tc && via_portal(room, me, x, y, a) * 1.2 + c.spare <= tc {
                return Some(Target { x, y, uid: cx.books.uid(), ..Target::default() });
            }
        }
        None
    }
    /// bot.ts:5454 routeCut (Elite and Expert): the first point on their carrier's way home (down d_theirs) we reach
    /// CUT.spare seconds before it does; None: chase as before
    pub fn route_cut(cx: &mut Ctx, me: usize, tactics: i32, e: usize, d_theirs: &[f32], theirs: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let c = if tactics >= 3 { CUT_EXPERT } else { CUT_ELITE };
        let b = room.players[me].body.as_ref().unwrap();
        let pos = (b.x, b.y);
        let eb = room.players[e].body.as_ref().unwrap();
        let ep = (eb.x, eb.y);
        let ev = place_vel(cx, e);
        if jsnum::hypot(ep.0 - pos.0, ep.1 - pos.1) < c.close || eb.floor != b.floor {
            return None;
        }
        let th = &m.features[theirs];
        if !c.in_sight && clear_line(m.layer_view(b.floor as i64), pos.0, pos.1, ep.0, ep.1) && field_at(m, Some(d_theirs), pos.0, pos.1, th.cx, th.cy, b.floor as i64) > field_at(m, Some(d_theirs), ep.0, ep.1, th.cx, th.cy, eb.floor as i64) {
            return None;
        }
        let route = super::map::route_down(m, d_theirs, ep.0, ep.1, c.n as i64);
        let es = jsnum::max(room.phys.max_speed * 0.9, jsnum::hypot(ev.0, ev.1));
        let my = room.phys.max_speed * 1.1;
        let (mut walked, mut px, mut py) = (0.0f64, ep.0, ep.1);
        for &k in &route {
            let (x, y) = ((k as i64 % m.w as i64) as f64 + 0.5, (k as i64 / m.w as i64) as f64 + 0.5);
            walked += jsnum::hypot(x - px, y - py);
            px = x;
            py = y;
            if walked < 1.5 {
                continue;
            }
            let dd = jsnum::hypot(x - pos.0, y - pos.1);
            let tc = walked / es;
            if dd / my + c.spare <= tc && (dd <= 2.0 || dd / my * 1.35 + c.spare <= tc || clear_line(m.layer_view(b.floor as i64), pos.0, pos.1, x, y)) {
                return Some(Target { x, y, uid: cx.books.uid(), ..Target::default() });
            }
        }
        None
    }
}
