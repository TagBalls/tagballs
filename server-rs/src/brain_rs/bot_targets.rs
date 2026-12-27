//! bot.ts's targets in Rust (W3): where a think goes. pickTarget (the levels without team play), smartTarget (capture
//! the flag with team play: each job's spot), nfTarget (neutral flag), predict and hunt, gateTap, the carrier's clear
//! cap (clearCap, capGo, capGoNF, capRisk), puyield's orbLaneClear and yieldsOrb, and the helpers they share
//! (readFor, duel, duelGuard, hoverSpot, powerupNear, regrabSpot, nfSack2, enemyCarrierNear, travel). Statement for
//! statement with the TypeScript, one floor, top-down (plays() refuses the rest): the egg, disc and rally branches of
//! pickTarget never run here, nor do the switches that are off (nfhandoff, nfcut, follow0, cutspread, cutportal,
//! padroute; nfSack is nfSack2's older self, off with nfsack on). Each Target a TS object literal makes gets a new uid.
//! Proof: harness B (w3check.rs) with W4's plays and W2's chase helpers answered from the TS log until they land.
#![allow(clippy::too_many_arguments)]

use super::bot::{x3, Assignment, Bot, Ctx, Job, Role, ShadeWay, Skill, Target, Xy};
use super::bot_fns::{ball_fits, bounce_step, gate_blocks, nearest, nearest_player, solid_at, spikes_near, spikes_on, throw_hits_spike};
use super::bot_plays_w1::nearest_foe;
use super::bot_route::{gate_exit, gate_window, gate_with, goal_zone_team, ring_cells, way_cells};
use super::bot_think::other_team;
use super::consts::{pu_index, KEY_DOWN, PHYS, TEAM_RED};
use super::drive::{hazards_near, mover_of, SpikeAt};
use super::escape::{axis_time, touch_time, NFS};
use super::flags::BOT_FLAGS;
use super::intercept::guard_spot;
use super::jsnum::{cos, hypot, max, min, sin};
use super::map::{field_at, route_down, Field};
use super::moves::MOVES;
use super::race::{first_touch, race_keys, race_to, Foe};
use super::read::{read_way, ReadWay};
use super::seen::place_vel;
use super::view::{FeatType, Feature, ParsedMap};
use super::w3_pending::{grab_seen, search_spent, PuOpt};
use super::w3shared::on_team_tile;
use super::world::{Phase, Room};
use std::rc::Rc;

/// bot.ts:178 PU_YIELD
struct PuYield {
    near: f64,
    slack: f64,
    far: f64,
    rolling: f64,
    at: f64,
    deny: f64,
    soon: i64,
    spot: f64,
    lane: f64,
}
const PU_YIELD: PuYield = PuYield { near: 10.0, slack: 4.0, far: 24.0, rolling: 1.5, at: 0.8, deny: 3.0, soon: 120, spot: 2.0, lane: 1.4 };
/// bot.ts:204 NF_SHADE, NF_SHADE_OFF
const NF_SHADE: [f64; 2] = [5.0, 9.0];
const NF_SHADE_OFF: f64 = 3.0;
/// bot.ts:208 CAP_NF
const CAP_NF_NEAR: f64 = 12.0;
const CAP_NF_CELLS: usize = 6;
/// bot.ts:209 CLEAR_CAP
const CLEAR_ENTER: f64 = 0.3;
const CLEAR_STAY: f64 = 0.18;
const CLEAR_PER_TILE: f64 = 0.03;
const CLEAR_FAR: f64 = 15.0;
/// bot.ts:224 DUEL_GUARD, :229 PG_BLOCK
const DUEL_GUARD: f64 = 4.0;
const PG_BLOCK: i64 = 45;
/// bot.ts:33 CAP_RISK
const CAP_RISK_DELAY: f64 = 0.12;
const CAP_RISK_NEAR: f64 = 2.5;
const CAP_RISK_LATE: f64 = 60.0;
const R: f64 = 0.475;

fn pu(name: &str) -> usize {
    pu_index(name).expect("powerup")
}
fn pos_of(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().expect("a body");
    (b.x, b.y)
}
fn vel_of(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().expect("a body");
    (b.vx, b.vy)
}
fn floor_of(room: &Room, i: usize) -> u8 {
    room.players[i].body.as_ref().map_or(0, |b| b.floor)
}
fn dist(a: (f64, f64), b: (f64, f64)) -> f64 {
    hypot(a.0 - b.0, a.1 - b.1)
}
/// a Float32Array read (NaN past the end)
fn f32at(f: &[f32], k: i64) -> f64 {
    if k >= 0 && (k as usize) < f.len() {
        f[k as usize] as f64
    } else {
        f64::NAN
    }
}
/// a new Target (a TS object literal)
fn tg(cx: &mut Ctx, x: f64, y: f64, slow: bool) -> Target {
    Target { x, y, slow, uid: cx.books.uid(), ..Target::default() }
}
fn mode_of(room: &Room) -> &str {
    room.map.def["mode"].as_str().unwrap_or("")
}
fn flag_of(m: &ParsedMap, team: u8) -> Option<&Feature> {
    m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == team)
}
/// shared/physics.ts isFrozen
fn is_frozen(room: &Room, i: usize) -> bool {
    room.players[i].body.as_ref().is_some_and(|b| b.pw.frozen > 0.0)
}
/// bot.ts:48 armedFc
fn armed_fc(room: &Room, me: usize, t: i64) -> bool {
    let p = &room.players[me];
    p.carrying >= 0 && (p.pu[pu("blast")] > t || p.pu[pu("freeze")] > t || p.pu[pu("shock")] > t)
}
/// bot.ts:6812 gateShutNear (readsafe): a gate shut to `team` on the cell at (x, y) or one beside it
pub fn gate_shut_near(room: &Room, team: u8, x: f64, y: f64) -> bool {
    let m = &room.map;
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    for yy in cy - 1..=cy + 1 {
        for xx in cx - 1..=cx + 1 {
            if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                continue;
            }
            for &i in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                if m.features[i].kind == FeatType::Gate && gate_blocks(room.feat[i].s, team) {
                    return true;
                }
            }
        }
    }
    false
}
/// bot.ts:6543 GATE_HALF, :6546 teamInGate
fn team_in_gate(room: &Room, gate: &Feature, team: u8) -> bool {
    let half = 0.5 + PHYS.ball_radius - 0.05;
    for p in &room.players {
        let Some(b) = p.body.as_ref() else { continue };
        if p.team != team || !p.alive {
            continue;
        }
        if (b.x - gate.cx).abs() < half + 0.3 && (b.y - gate.cy).abs() < half + 0.3 {
            return true;
        }
    }
    false
}
/// the spikes of a list as hazardsNear takes them
fn spike_ats(m: &ParsedMap, list: &[usize]) -> Vec<SpikeAt> {
    list.iter().map(|&i| (m.features[i].cx, m.features[i].cy, m.features[i].hole)).collect()
}

impl Bot {
    /// bot.ts foesSeen (BOT_PERF_ALLOC3): the enemies we can see, alive, in the players' order (indexes)
    fn foes_idx(&self, room: &Room, me: usize) -> Vec<usize> {
        let ot = other_team(room.players[me].team);
        (0..room.players.len()).filter(|&i| {
            let p = &room.players[i];
            p.team == ot && p.alive && p.body.is_some() && room.can_see(me, i)
        }).collect()
    }

    /// bot.ts:3294 yieldsOrb (puyield): a person on our team could take orb f
    pub fn yields_orb(&mut self, cx: &mut Ctx, me: usize, f: &Feature, my_d: f64) -> bool {
        if !BOT_FLAGS.puyield {
            return false;
        }
        let room = cx.room;
        let mt = room.players[me].team;
        let (mut wants, mut h_best) = (false, f64::INFINITY);
        for (pi, p) in room.players.iter().enumerate() {
            let Some(b) = p.body.as_ref() else { continue };
            if p.team != mt || p.is_bot() || !p.alive || p.spare {
                continue;
            }
            let q = (b.x, b.y);
            let sd = hypot(q.0 - f.cx, q.1 - f.cy);
            if sd > PU_YIELD.far {
                continue;
            }
            let hd = Bot::travel(cx, f, q.0, q.1, b.floor as i64);
            if hd < h_best {
                h_best = hd;
            }
            if hd <= my_d + PU_YIELD.slack || sd < PU_YIELD.near {
                wants = true;
                continue;
            }
            let v = place_vel(cx, pi);
            if (v.0 * v.0 + v.1 * v.1).sqrt() > PU_YIELD.rolling && Bot::travel(cx, f, q.0 + v.0 * 0.25, q.1 + v.1 * 0.25, b.floor as i64) < hd - 0.5 {
                wants = true;
            }
        }
        if !wants {
            return false;
        }
        for o in &room.players {
            let Some(b) = o.body.as_ref() else { continue };
            if o.team == mt || !o.alive || o.spare || o.carrying >= 0 {
                continue;
            }
            if (b.x - f.cx).abs() > h_best || (b.y - f.cy).abs() > h_best {
                continue;
            }
            if Bot::travel(cx, f, b.x, b.y, b.floor as i64) < h_best - PU_YIELD.deny {
                return false;
            }
        }
        true
    }

    /// bot.ts:3319 enemyCarrierNear
    pub fn enemy_carrier_near(&mut self, cx: &mut Ctx, me: usize, r: f64) -> bool {
        let room = cx.room;
        let pos = pos_of(room, me);
        room.players.iter().any(|o| o.team != room.players[me].team && o.alive && o.carrying >= 0 && o.body.as_ref().is_some_and(|b| hypot(b.x - pos.0, b.y - pos.1) < r))
    }

    /// bot.ts:3328 orbLaneClear (puyield): when we're on an orb's spot or in a person of ours' lane to it, the spot to step to
    pub fn orb_lane_clear(&mut self, cx: &mut Ctx, me: usize) -> Option<Target> {
        let room = cx.room;
        if !BOT_FLAGS.puyield || room.players[me].body.is_none() {
            return None;
        }
        let (m, t, pos) = (&room.map, room.tick, pos_of(room, me));
        let mt = room.players[me].team;
        for f in m.features.iter().filter(|f| f.kind == FeatType::Powerup) {
            let st = room.feat[f.i];
            if st.s == 0 && (st.u == 0 || st.u - t > PU_YIELD.soon) {
                continue;
            }
            if (f.cx - pos.0).abs() > PU_YIELD.far || (f.cy - pos.1).abs() > PU_YIELD.far {
                continue;
            }
            for (pi, p) in room.players.iter().enumerate() {
                let Some(b) = p.body.as_ref() else { continue };
                if p.team != mt || p.is_bot() || !p.alive || p.spare {
                    continue;
                }
                let q = (b.x, b.y);
                let (lx, ly) = (f.cx - q.0, f.cy - q.1);
                let ll = (lx * lx + ly * ly).sqrt();
                if ll > PU_YIELD.far {
                    continue;
                }
                let md = hypot(pos.0 - f.cx, pos.1 - f.cy);
                if md < PU_YIELD.spot && ll < PU_YIELD.near {
                    let ux = if md > 0.05 { (pos.0 - f.cx) / md } else { -lx / max(0.05, ll) };
                    let uy = if md > 0.05 { (pos.1 - f.cy) / md } else { -ly / max(0.05, ll) };
                    for k in [PU_YIELD.spot + 0.8, PU_YIELD.spot + 0.3] {
                        let (x, y) = (f.cx + ux * k, f.cy + uy * k);
                        if !solid_at(m, x, y) {
                            return Some(tg(cx, x, y, false));
                        }
                    }
                }
                if ll < 0.5 {
                    continue;
                }
                let v = place_vel(cx, pi);
                let sp = (v.0 * v.0 + v.1 * v.1).sqrt();
                let coming = ll < PU_YIELD.near || (sp > PU_YIELD.rolling && (lx * v.0 + ly * v.1) / (ll * sp) > PU_YIELD.at) || (sp > PU_YIELD.rolling && Bot::travel(cx, f, q.0 + v.0 * 0.25, q.1 + v.1 * 0.25, b.floor as i64) < Bot::travel(cx, f, q.0, q.1, b.floor as i64) - 0.5);
                if !coming {
                    continue;
                }
                let s = ((pos.0 - q.0) * lx + (pos.1 - q.1) * ly) / (ll * ll);
                let off = ((pos.0 - q.0) * ly - (pos.1 - q.1) * lx).abs() / ll;
                if !(s > 0.0 && s < 1.05 && off < PU_YIELD.lane) {
                    continue;
                }
                let side = if (pos.0 - q.0) * ly - (pos.1 - q.1) * lx >= 0.0 { 1.0 } else { -1.0 };
                let (nx, ny) = ((ly / ll) * side, (-lx / ll) * side);
                let k = PU_YIELD.lane + 1.0;
                for sg in [1.0, -1.0] {
                    let (x, y) = (pos.0 + nx * k * sg, pos.1 + ny * k * sg);
                    if !solid_at(m, x, y) {
                        return Some(tg(cx, x, y, false));
                    }
                }
            }
        }
        None
    }

    /// bot.ts:3634 predict: where ball p will be, as this level aims at it
    pub fn predict(&mut self, cx: &mut Ctx, me: usize, p: usize, sk: &Skill) -> Target {
        let room = cx.room;
        let b = pos_of(room, p);
        let v = place_vel(cx, p);
        let m = pos_of(room, me);
        let (mut x, mut y) = (b.0 + v.0 * sk.lead, b.1 + v.1 * sk.lead);
        if x3(sk) {
            let s = room.phys.max_speed * 1.2;
            let mut tt = hypot(b.0 - m.0, b.1 - m.1) / s;
            for _ in 0..3 {
                tt = min(1.2, tt);
                x = b.0 + v.0 * tt;
                y = b.1 + v.1 * tt;
                tt = hypot(x - m.0, y - m.1) / s;
            }
        }
        if BOT_FLAGS.predictwall && room.map.gravity == 0.0 && (x != b.0 || y != b.1) {
            let c = cx.data.clearance_l(&room.map, floor_of(room, p) as i64);
            let tt = if v.0.abs() > 1e-3 { (x - b.0) / v.0 } else if v.1.abs() > 1e-3 { (y - b.1) / v.1 } else { 0.0 };
            if let Some(c) = c {
                if tt > 0.0 {
                    let r = bounce_step(&c, &room.phys, b.0, b.1, v.0, v.1, tt, 0.4);
                    x = r.x;
                    y = r.y;
                }
            }
        }
        let off = sk.noise * min(8.0, hypot(b.0 - m.0, b.1 - m.1));
        x += self.noise_x * off;
        y += self.noise_y * off;
        if solid_at(&room.map, x, y) {
            tg(cx, b.0, b.1, false)
        } else {
            tg(cx, x, y, false)
        }
    }

    /// bot.ts:3666 gateTap: get on a button that turns a gate deadly for an enemy in it (or rolling in)
    pub fn gate_tap(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        if room.players[me].carrying >= 0 || room.gate_buttons.is_empty() || room.players[me].body.is_none() {
            return None;
        }
        let (m, pos, v) = (&room.map, pos_of(room, me), room.phys.max_speed);
        let mt = room.players[me].team;
        let reach = PHYS.ball_radius + PHYS.button_radius;
        let fl = floor_of(room, me);
        let timed = BOT_FLAGS.gatetime;
        let far = (if sk.tactics >= 3 { 5.0 } else { 3.5 }) + if timed { 2.0 } else { 0.0 };
        let busy = matches!(self.job.map(|j| j.job), Some(Job::Chase | Job::Regrab));
        let (mut best, mut bv): (Option<Target>, f64) = (None, f64::INFINITY);
        let vel = vel_of(room, me);
        for b in m.features.iter().filter(|f| f.kind == FeatType::Button) {
            let Some(targets) = b.targets.as_ref() else { continue };
            if b.layer.unwrap_or(0) != fl || targets.is_empty() {
                continue;
            }
            let d = hypot(b.cx - pos.0, b.cy - pos.1);
            if d > far {
                continue;
            }
            let ours = (max(0.0, d - reach + 0.1) / v) * 60.0 + 4.0;
            let gap = max(0.0, d - reach + 0.05);
            let v0 = max(0.0, if d > 0.01 { ((b.cx - pos.0) * vel.0 + (b.cy - pos.1) * vel.1) / d } else { 0.0 });
            let acc = room.phys.accel * 1.2;
            let t_top = max(0.0, (v * 1.2 - v0) / acc);
            let d_top = v0 * t_top + 0.5 * acc * t_top * t_top;
            let ours_t = 60.0 * (if gap <= d_top { ((v0 * v0 + 2.0 * acc * gap).sqrt() - v0) / acc } else { t_top + (gap - d_top) / (v * 1.2) }) + 2.0;
            for &gi in targets {
                let gate = &m.features[gi];
                if gate.kind != FeatType::Gate || gate.layer.unwrap_or(0) != fl {
                    continue;
                }
                let after = gate_with(room, &room.gate_buttons, gate, mt);
                if gate_blocks(after as i32, mt) && team_in_gate(room, gate, mt) {
                    continue;
                }
                for oi in 0..room.players.len() {
                    let o = &room.players[oi];
                    if o.team == mt || o.team == 0 || !o.alive || o.body.is_none() || !room.can_see(me, oi) {
                        continue;
                    }
                    if gate_blocks(room.feat[gi].s, o.team) || !gate_blocks(after as i32, o.team) {
                        continue;
                    }
                    if busy && o.carrying < 0 {
                        continue;
                    }
                    if timed && o.carrying >= 0 {
                        let Some(w) = gate_window(cx, oi, gate, 1.6) else { continue };
                        if ours_t > w.1 as f64 {
                            continue;
                        }
                        let score = d - 10.0;
                        if score >= bv {
                            continue;
                        }
                        bv = score;
                        if ours_t < (w.0 - 6) as f64 && d > reach + 0.05 {
                            let (ux, uy) = ((pos.0 - b.cx) / max(0.01, d), (pos.1 - b.cy) / max(0.01, d));
                            let r = reach + 0.25;
                            best = Some(tg(cx, b.cx + ux * r, b.cy + uy * r, true));
                        } else {
                            let mut t0 = tg(cx, b.cx, b.cy, false);
                            t0.direct = d < 2.5;
                            best = Some(t0);
                        }
                        continue;
                    }
                    let out = gate_exit(cx, oi, gate, 1.0);
                    if out < 0 || ours > out as f64 || (o.carrying < 0 && gate_exit(cx, oi, gate, 0.4) < 0) {
                        continue;
                    }
                    let score = d - if o.carrying >= 0 { 10.0 } else { 0.0 };
                    if score < bv {
                        bv = score;
                        best = Some(tg(cx, b.cx, b.cy, d < 1.5));
                    }
                }
            }
        }
        best
    }

    /// bot.ts:3726 hunt: TagBall: run down their carrier, or whoever is close
    pub fn hunt(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        let t = room.tick;
        let mp = &room.players[me];
        if !(mp.pu[pu("hunter")] > t) || mp.carrying >= 0 {
            return None;
        }
        if mode_of(room) != "ctf" && mode_of(room) != "nf" {
            return None;
        }
        let pos = pos_of(room, me);
        let reach = if sk.tactics >= 2 { 14.0 } else { 8.0 };
        let stand = flag_of(&room.map, other_team(mp.team));
        let (mut best, mut bs): (Option<usize>, f64) = (None, f64::INFINITY);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(b) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || !room.can_see(me, oi) || b.floor != floor_of(room, me) {
                continue;
            }
            let d = hypot(b.x - pos.0, b.y - pos.1);
            let carrying = o.carrying >= 0;
            if d > reach + if carrying { 8.0 } else { 0.0 } {
                continue;
            }
            if self.job.is_some_and(|j| j.job == Job::Regrab) {
                if let Some(s) = stand {
                    if hypot(b.x - s.cx, b.y - s.cy) > 4.0 {
                        continue;
                    }
                }
            }
            if o.pu[pu("hunter")] > t && !carrying {
                continue;
            }
            let sc = d - if carrying { 8.0 } else { 0.0 };
            if sc < bs {
                bs = sc;
                best = Some(oi);
            }
        }
        best.map(|b| self.predict(cx, me, b, sk))
    }

    /// bot.ts:3955 powerupNear
    pub fn powerup_near(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, reach: f64) -> Option<Target> {
        let room = cx.room;
        let (pos, t) = (pos_of(room, me), room.tick);
        let fl = floor_of(room, me);
        let (mut best, mut bd): (Option<(f64, f64, bool, f64)>, f64) = (None, f64::INFINITY);
        for f in &room.map.features {
            if f.kind != FeatType::Powerup || f.layer.unwrap_or(0) != fl {
                continue;
            }
            let d = hypot(f.cx - pos.0, f.cy - pos.1);
            let st = room.feat[f.i];
            if st.s != 0 && d < reach && d < bd {
                bd = d;
                best = Some((f.cx, f.cy, false, f.layer.unwrap_or(0) as f64));
            } else if st.s == 0 && x3(sk) && st.u - t < 90 && d < 3.5 && d < bd {
                bd = d;
                best = Some((f.cx, f.cy, true, f.layer.unwrap_or(0) as f64));
            }
        }
        best.map(|b| {
            let mut t0 = tg(cx, b.0, b.1, b.2);
            t0.l = Some(b.3);
            t0
        })
    }

    /// bot.ts:3970 hoverSpot: a spot near a flag stand to wait at, about 2 tiles out, clear of enemies
    pub fn hover_spot(&mut self, cx: &mut Ctx, me: usize, flag: &Feature) -> Target {
        let room = cx.room;
        let t = room.tick;
        if let Some(h) = self.hover {
            if t < self.hover_at && hypot(h.x - flag.cx, h.y - flag.cy) < 4.0 {
                return tg(cx, h.x, h.y, true);
            }
        }
        let pos = pos_of(room, me);
        let mt = room.players[me].team;
        let (mut best, mut bs) = ((flag.cx, flag.cy), f64::NEG_INFINITY);
        let w = room.map.w as usize;
        for &k in ring_cells(cx, flag.i).iter() {
            let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
            let mut near = 3.0;
            for o in &room.players {
                let Some(b) = o.body.as_ref() else { continue };
                if o.team == mt || !o.alive {
                    continue;
                }
                near = min(near, hypot(b.x - x, b.y - y));
            }
            let sc = near - (hypot(x - flag.cx, y - flag.cy) - 2.0).abs() * 0.7 - hypot(x - pos.0, y - pos.1) * 0.08;
            if sc > bs {
                bs = sc;
                best = (x, y);
            }
        }
        self.hover = Some(Xy { x: best.0, y: best.1 });
        self.hover_at = t + 15;
        tg(cx, best.0, best.1, true)
    }

    /// bot.ts:3995 duel: alone on our team in capture the flag: a kiss, or not grabbing (noGrab), or meeting them
    fn duel(&mut self, cx: &mut Ctx, me: usize, mine: &Feature, theirs: &Feature, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        if sk.tactics < 1 || mode_of(room) != "ctf" {
            return None;
        }
        let mt = room.players[me].team;
        if room.players.iter().enumerate().any(|(i, p)| i != me && p.team == mt) {
            return None;
        }
        let e = room.carrier_of(mine.i).and_then(|id| room.pidx(id));
        let theirs_held = room.carrier_of(theirs.i).is_some();
        if e.is_none() && room.players[me].carrying < 0 && !theirs_held {
            return self.duel_guard(cx, me, mine, theirs);
        }
        let e = e.filter(|&e| room.players[e].alive && room.players[e].body.is_some())?;
        let ti = if mt as i64 == TEAM_RED { 0 } else { 1 };
        if room.score[ti] > room.score[1 - ti] {
            return None;
        }
        if room.players[me].carrying < 0 {
            if !theirs_held {
                self.no_grab = Some(theirs.i);
            }
            return None;
        }
        self.kiss = true;
        Some(self.predict(cx, me, e, sk))
    }

    /// bot.ts:4014 duelGuard: both flags home and they'll be on ours well first: meet them on their way in
    fn duel_guard(&mut self, cx: &mut Ctx, me: usize, mine: &Feature, theirs: &Feature) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let pos = pos_of(room, me);
        let ot = other_team(room.players[me].team);
        let mut o = None;
        for (i, p) in room.players.iter().enumerate() {
            if p.team == ot && p.alive && p.body.is_some() && room.can_see(me, i) {
                o = Some(i);
            }
        }
        let o = o?;
        let d_mine = cx.data.field_to(m, mine.cx, mine.cy, None);
        let d_theirs = cx.data.field_to(m, theirs.cx, theirs.cy, None);
        let (d_mine, d_theirs) = (d_mine?, d_theirs?);
        let q = pos_of(room, o);
        let d_e = field_at(m, Some(&d_mine), q.0, q.1, mine.cx, mine.cy, floor_of(room, o) as i64);
        let d_m = field_at(m, Some(&d_theirs), pos.0, pos.1, theirs.cx, theirs.cy, floor_of(room, me) as i64);
        if d_e + DUEL_GUARD > d_m {
            return None;
        }
        let v = place_vel(cx, o);
        let (es, my) = (max(4.0, hypot(v.0, v.1)), room.phys.max_speed * 1.15);
        let (mut walked, mut px, mut py) = (0.0, q.0, q.1);
        let w = m.w as usize;
        for k in route_down(m, &d_mine, q.0, q.1, 120) {
            let c = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
            walked += hypot(c.0 - px, c.1 - py);
            px = c.0;
            py = c.1;
            if hypot(c.0 - pos.0, c.1 - pos.1) / my <= walked / es {
                return Some(tg(cx, c.0, c.1, false));
            }
        }
        Some(tg(cx, mine.cx, mine.cy, true))
    }

    /// bot.ts:4041 smartTarget: capture the flag with team play: this bot's job's spot
    pub fn smart_target(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let pos = pos_of(room, me);
        let mt = room.players[me].team;
        let (mine, theirs) = (flag_of(m, mt)?, flag_of(m, other_team(mt))?);
        let job = self.job.unwrap_or(Assignment { job: Job::Attack, slot: 0, btn: None, mark: None });
        let enemies = self.foes_idx(room, me);
        let d_mine = cx.data.field_to(m, mine.cx, mine.cy, None);
        let d_theirs = cx.data.field_to(m, theirs.cx, theirs.cy, None);
        let their_carrier = room.carrier_of(mine.i).and_then(|id| room.pidx(id));
        let our_carrier = room.carrier_of(theirs.i).and_then(|id| room.pidx(id));
        let w = m.w as usize;
        let at = |cx: &mut Ctx, k: usize, slow: bool| tg(cx, (k % w) as f64 + 0.5, (k / w) as f64 + 0.5, slow);
        if job.job != Job::Attack || dist(pos, (theirs.cx, theirs.cy)) > 9.0 {
            self.waited = 0.0;
        }
        let held = room.carrier_of(theirs.i).is_some();
        let sc = room.score[if mt as i64 == TEAM_RED { 0 } else { 1 }];
        if self.their_held && !held && sc == self.their_score {
            self.ret_at = t;
        }
        self.their_held = held;
        self.their_score = sc;
        if let Some(k) = self.duel(cx, me, mine, theirs, sk) {
            return Some(k);
        }
        let alive_body = |i: usize| room.players[i].alive && room.players[i].body.is_some();

        if room.players[me].carrying >= 0 {
            if !enemies.iter().any(|&o| dist(pos_of(room, o), pos) < 5.0) {
                if let Some(p) = self.pu_claim(cx, me, sk, 2.5, Some((mine.cx, mine.cy)), None, PuOpt::default()) {
                    return Some(p);
                }
            } else if BOT_FLAGS.pugrab && sk.tactics >= 3 {
                if let Some(p) = self.pu_claim(cx, me, sk, 1.5, Some((mine.cx, mine.cy)), None, PuOpt { worth: Some(2.0), max_d: Some(3.0), safe: true, chase: false }) {
                    return Some(p);
                }
            }
            return Some(tg(cx, mine.cx, mine.cy, false));
        }

        if BOT_FLAGS.pugrab && sk.tactics >= 3 && (job.job == Job::Chase || job.job == Job::Defend) {
            if let Some(tc) = their_carrier.filter(|&e| alive_body(e)) {
                let cq = pos_of(room, tc);
                if dist(cq, pos) > 2.5 {
                    if let Some(p) = self.pu_claim(cx, me, sk, 1.2, Some(cq), None, PuOpt { worth: Some(2.5), max_d: Some(3.5), safe: false, chase: true }) {
                        return Some(p);
                    }
                }
            }
        }

        if job.job == Job::Chase && super::defense::def_on(super::defense::DEF_CUT) {
            if let Some(tc) = their_carrier.filter(|&e| alive_body(e)) {
                if let Some(k) = self.def_chase(cx, me, sk, tc) {
                    return Some(k);
                }
            }
        }
        let swarm = if job.job == Job::Chase { 10.0 } else { 3.5 };
        if let Some(tc) = their_carrier.filter(|&e| alive_body(e)) {
            if job.job != Job::Regrab && job.job != Job::Button && job.job != Job::Anti && dist(pos_of(room, tc), pos) < swarm {
                if MOVES.bombtrap && (job.job == Job::Chase || job.job == Job::Defend) && sk.tactics >= 3 {
                    if let Some(bt) = self.bomb_trap(cx, me, tc) {
                        return Some(bt);
                    }
                }
                if MOVES.snipe && job.job == Job::Chase && sk.tactics >= 3 && dist(pos_of(room, tc), pos) > 3.0 {
                    if let Some(sn) = self.snipe(cx, me, tc) {
                        return Some(sn);
                    }
                }
                return Some(self.predict(cx, me, tc, sk));
            }
        }
        match job.job {
            Job::Button => {
                if let Some(b) = job.btn.map(|b| &m.features[b]) {
                    return Some(tg(cx, b.cx, b.cy, true));
                }
            }
            Job::Chase => {
                let Some(e) = their_carrier.filter(|&e| alive_body(e)) else { return Some(tg(cx, mine.cx, mine.cy, false)) };
                let ep = pos_of(room, e);
                if dist(ep, pos) > 4.0 {
                    if let Some(p) = self.pu_claim(cx, me, sk, 3.0, None, None, PuOpt::default()) {
                        return Some(p);
                    }
                }
                if dist(ep, pos) > 4.5 {
                    if let Some(sn) = self.snipe(cx, me, e) {
                        return Some(sn);
                    }
                }
                let rw = self.read_for(cx, me, sk, e);
                if BOT_FLAGS.routecut && job.slot == 0 && rw.is_some() {
                    if let Some(rc) = Bot::cut_on_way(cx, me, sk.tactics, e, rw.as_ref().unwrap()) {
                        self.cut_at = Some((rc.x, rc.y, t));
                        return Some(rc);
                    }
                } else if BOT_FLAGS.routecut && job.slot == 0 && d_theirs.is_some() {
                    if let Some(rc) = Bot::route_cut(cx, me, sk.tactics, e, d_theirs.as_ref().unwrap(), theirs.i) {
                        return Some(rc);
                    }
                }
                let Some(dt) = d_theirs.as_ref().filter(|_| !(job.slot == 0 || dist(ep, pos) < 3.5)) else { return Some(self.predict(cx, me, e, sk)) };
                if let Some(rw) = rw.as_ref().filter(|_| job.slot <= 2) {
                    let mv = vel_of(room, me);
                    for i in 0..rw.n {
                        let (x, y) = (rw.x[i] as f64, rw.y[i] as f64);
                        if BOT_FLAGS.readsafe && gate_shut_near(room, mt, x, y) {
                            continue;
                        }
                        if job.slot == 1 && touch_time(pos.0, pos.1, mv.0, mv.1, x, y, room.phys.accel, room.phys.max_speed) <= rw.t[i] as f64 {
                            return Some(tg(cx, x, y, false));
                        }
                        if job.slot == 2 && field_at(m, Some(dt), x, y, theirs.cx, theirs.cy, 0) <= 5.0 {
                            return Some(tg(cx, x, y, true));
                        }
                    }
                    return Some(tg(cx, rw.x[rw.n - 1] as f64, rw.y[rw.n - 1] as f64, job.slot == 2));
                }
                let route = route_down(m, dt, ep.0, ep.1, 90);
                if job.slot <= 2 && !route.is_empty() {
                    let ev = place_vel(cx, e);
                    let es = max(4.0, hypot(ev.0, ev.1));
                    let my_speed = room.phys.max_speed * 1.15;
                    let (mut walked, mut px, mut py) = (0.0, ep.0, ep.1);
                    for &k in &route {
                        let c = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                        walked += hypot(c.0 - px, c.1 - py);
                        px = c.0;
                        py = c.1;
                        if job.slot == 1 && dist(c, pos) / my_speed <= walked / es {
                            return Some(tg(cx, c.0, c.1, false));
                        }
                        if job.slot == 2 && dt[k] as f64 <= 5.0 {
                            return Some(tg(cx, c.0, c.1, true));
                        }
                    }
                    return Some(at(cx, *route.last().unwrap(), job.slot == 2));
                }
                return Some(self.predict(cx, me, e, sk));
            }
            Job::Anti => {
                let s = (mine.cx, mine.cy);
                if let Some(e) = their_carrier.filter(|&e| alive_body(e)) {
                    let ep = pos_of(room, e);
                    if dist(ep, pos) < 3.5 && dist(ep, s) < 8.0 {
                        return Some(self.predict(cx, me, e, sk));
                    }
                }
                let (mut near, mut nd): (Option<usize>, f64) = (None, f64::INFINITY);
                for &o in &enemies {
                    if room.players[o].carrying >= 0 {
                        continue;
                    }
                    let q = pos_of(room, o);
                    let d = field_at(m, d_mine.as_deref(), q.0, q.1, s.0, s.1, floor_of(room, o) as i64);
                    if d < nd {
                        nd = d;
                        near = Some(o);
                    }
                }
                let home = room.carrier_of(mine.i).is_none();
                if let Some(n) = near {
                    if (nd < 4.5 || (home && nd < 6.0)) && dist(pos, s) < 7.0 {
                        return Some(self.predict(cx, me, n, sk));
                    }
                }
                if BOT_FLAGS.pugrab && sk.tactics >= 3 {
                    if let Some(p) = self.pu_claim(cx, me, sk, 3.0, None, Some((s, nd)), PuOpt { worth: Some(2.0), max_d: None, safe: false, chase: false }) {
                        return Some(p);
                    }
                }
                if let (Some(n), Some(dm)) = (near, d_mine.as_ref()) {
                    if nd < 18.0 {
                        let q = pos_of(room, n);
                        let r = min(1.2, nd * 0.3);
                        for k in route_down(m, dm, q.0, q.1, 80) {
                            if dm[k] as f64 <= r {
                                return Some(at(cx, k, true));
                            }
                        }
                    }
                }
                return Some(tg(cx, s.0, s.1, true));
            }
            Job::Regrab => {
                if room.carrier_of(theirs.i).is_none() {
                    return Some(tg(cx, theirs.cx, theirs.cy, false));
                }
                let grab_t = match our_carrier {
                    Some(oc) => grab_seen(cx, theirs.i, room.players[oc].id) - 1,
                    None => -1,
                };
                if sk.tactics >= 3 && t - grab_t < PG_BLOCK && self.pg_done != grab_t {
                    if let Some(oc) = our_carrier.filter(|&c| alive_body(c)) {
                        let cp = pos_of(room, oc);
                        if dist(cp, (theirs.cx, theirs.cy)) < 7.0 {
                            let (mut e, mut ed): (Option<usize>, f64) = (None, 3.5);
                            for &o in &enemies {
                                if room.players[o].carrying >= 0 {
                                    continue;
                                }
                                let d = dist(pos_of(room, o), cp);
                                if d < ed {
                                    ed = d;
                                    e = Some(o);
                                }
                            }
                            if let Some(e) = e {
                                if dist(pos_of(room, e), pos) < 5.0 {
                                    if dist(pos_of(room, e), pos) < PHYS.ball_radius * 2.0 + 0.12 {
                                        self.pg_done = grab_t;
                                    } else {
                                        return Some(self.predict(cx, me, e, sk));
                                    }
                                }
                            }
                        }
                    }
                }
                return Some(self.regrab_spot(cx, me, theirs, our_carrier, &enemies, d_theirs.as_ref()));
            }
            Job::Escort => {
                if let Some(c) = our_carrier.filter(|&c| alive_body(c)) {
                    let cp = pos_of(room, c);
                    if let Some(dm) = d_mine.as_ref() {
                        return Some(self.escort_for(cx, me, sk, &job, c, &enemies, dm, mine.i));
                    }
                    let (mut e, mut ed): (Option<usize>, f64) = (None, f64::INFINITY);
                    for &o in &enemies {
                        let d = dist(pos_of(room, o), cp);
                        if d < ed {
                            ed = d;
                            e = Some(o);
                        }
                    }
                    if let Some(e) = e {
                        return Some(self.predict(cx, me, e, sk));
                    }
                    if let Some(p) = self.powerup_near(cx, me, sk, 5.0) {
                        return Some(p);
                    }
                    return Some(tg(cx, theirs.cx, theirs.cy, false));
                }
            }
            Job::Defend => return Some(self.defend(cx, me, sk, &job, mine.i, theirs.i, &enemies, d_mine.as_ref())),
            _ => {}
        }
        Some(self.attack(cx, me, sk, &job, theirs.i, &enemies))
    }

    /// bot.ts:5491 nfSack2: a caught neutral flag carrier pops itself on a spike so the flag goes back to the middle
    fn nf_sack2(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, stand: (f64, f64), score_zone: Option<&Field>, guard_zone: Option<&Field>, enemies: &[usize]) -> Option<Target> {
        let room = cx.room;
        let (m, pos, vel, p) = (&room.map, pos_of(room, me), vel_of(room, me), &room.phys);
        let guard_zone = guard_zone?;
        if enemies.is_empty() || room.players[me].shield_until > room.tick {
            return None;
        }
        let fl = floor_of(room, me);
        let mt = room.players[me].team;
        let (mut close, mut tight, mut t_tag, mut near) = (0, false, f64::INFINITY, None);
        for &e in enemies {
            if floor_of(room, e) != fl {
                continue;
            }
            let q = pos_of(room, e);
            let v = place_vel(cx, e);
            let d = hypot(q.0 - pos.0, q.1 - pos.1);
            if d < 4.5 {
                close += 1;
            }
            if d < 2.4 && ((pos.0 - q.0) * (v.0 - vel.0) + (pos.1 - q.1) * (v.1 - vel.1)) / max(0.1, d) > 0.5 {
                tight = true;
            }
            let a = if room.players[e].pu[pu("grip")] > room.tick { p.grip_accel } else { p.accel };
            let tt = touch_time(q.0, q.1, v.0, v.1, pos.0 + vel.0 * 0.15, pos.1 + vel.1 * 0.15, a, p.max_speed);
            if tt < t_tag {
                t_tag = tt;
                near = Some(e);
            }
        }
        if close < 2 && !tight {
            return None;
        }
        if let Some(sz) = score_zone {
            if field_at(m, Some(sz), pos.0, pos.1, stand.0, stand.1, 0) <= 3.0 {
                return None;
            }
        }
        let d_guard = field_at(m, Some(guard_zone), pos.0, pos.1, stand.0, stand.1, 0);
        let d_stand = field_at(m, Some(guard_zone), stand.0, stand.1, stand.0, stand.1, 0);
        let (mut ours, mut theirs) = (f64::INFINITY, f64::INFINITY);
        let ot = other_team(mt);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(b) = o.body.as_ref() else { continue };
            if !o.alive || oi == me {
                continue;
            }
            let d = hypot(b.x - stand.0, b.y - stand.1);
            if o.team == mt {
                ours = min(ours, d);
            } else if o.team == ot {
                theirs = min(theirs, d);
            }
        }
        if !(d_guard < d_stand) && !(ours <= theirs + 1.0) {
            return None;
        }
        if let Some(n) = near {
            let nq = pos_of(room, n);
            let nd = hypot(nq.0 - pos.0, nq.1 - pos.1);
            for (oi, o) in room.players.iter().enumerate() {
                let Some(b) = o.body.as_ref() else { continue };
                if oi == me || o.team != mt || !o.alive {
                    continue;
                }
                let q = (b.x, b.y);
                let al = ((q.0 - pos.0) * (nq.0 - pos.0) + (q.1 - pos.1) * (nq.1 - pos.1)) / max(0.01, nd * nd);
                if al > 0.2 && al < 1.1 && ((q.0 - pos.0) * (nq.1 - pos.1) - (q.1 - pos.1) * (nq.0 - pos.0)).abs() / max(0.1, nd) < 1.2 {
                    return None;
                }
            }
        }
        let mut out = 0.0;
        self.juke_dir(cx, me, 0.0, 0.0, 24, 4, None, Some(&mut out));
        if out > -6.0 {
            return None;
        }
        let a = p.accel;
        let pop = PHYS.ball_radius + PHYS.spike_outer;
        let rr = if sk.tactics >= 3 { NFS.reach } else { NFS.reach - 1.0 };
        let (mut best, mut bt): (Option<usize>, f64) = (None, t_tag + NFS.late);
        let g = cx.data.grid(m);
        let mut near_list = Vec::new();
        spikes_near(m, &spikes_on(m, &g, fl as i64), pos.0, pos.1, rr + 0.2, &mut near_list);
        for &si in &near_list {
            let s = &m.features[si];
            if s.hole {
                continue;
            }
            let (dx, dy) = (s.cx - pos.0, s.cy - pos.1);
            let d = hypot(dx, dy);
            if d > rr || d < 0.01 {
                continue;
            }
            if !ball_fits(m.layer_view(fl as i64), pos.0, pos.1, s.cx - (dx / d) * (pop - 0.1), s.cy - (dy / d) * (pop - 0.1)) {
                continue;
            }
            let tt = axis_time(max(0.0, d - pop + 0.05), (vel.0 * dx + vel.1 * dy) / d, a, p.max_speed);
            if tt < bt {
                bt = tt;
                best = Some(si);
            }
        }
        let best = &m.features[best?];
        self.sack = true;
        self.kiss = true;
        let mut t0 = tg(cx, best.cx, best.cy, false);
        t0.direct = true;
        Some(t0)
    }

    /// bot.ts:4335 nfTarget: neutral flag with team play
    pub fn nf_target(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let t = room.tick;
        let pos = pos_of(room, me);
        let flag = flag_of(m, 0)?;
        let mt = room.players[me].team;
        let job = self.job.unwrap_or(Assignment { job: Job::Attack, slot: 0, btn: None, mark: None });
        let stand = (flag.cx, flag.cy);
        let score_zone = cx.data.field_to_zone(m, goal_zone_team(&m.def, mt));
        let guard_zone = cx.data.field_to_zone(m, goal_zone_team(&m.def, other_team(mt)));
        let carrier = room.carrier_of(flag.i).and_then(|id| room.pidx(id));
        let w = m.w as usize;
        let at = |cx: &mut Ctx, k: usize, slow: bool| tg(cx, (k % w) as f64 + 0.5, (k / w) as f64 + 0.5, slow);
        let enemies = self.foes_idx(room, me);
        if room.players[me].carrying >= 0 {
            let sack = if BOT_FLAGS.nfspike && sk.tactics >= 2 { self.nf_sack2(cx, me, sk, stand, score_zone.as_ref(), guard_zone.as_ref(), &enemies) } else { None };
            if sack.is_some() {
                return sack;
            }
            if let Some(sz) = score_zone.as_ref() {
                let r = route_down(m, sz, pos.0, pos.1, 400);
                if !r.is_empty() {
                    if BOT_FLAGS.pugrab && sk.tactics >= 3 {
                        let a = at(cx, r[(r.len() - 1).min(8)], false);
                        if let Some(p) = self.pu_claim(cx, me, sk, 1.5, Some((a.x, a.y)), None, PuOpt { worth: Some(2.0), max_d: Some(3.0), safe: true, chase: false }) {
                            return Some(p);
                        }
                    }
                    return Some(at(cx, *r.last().unwrap(), false));
                }
            }
            let zt = goal_zone_team(&m.def, mt);
            let z = nearest(m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == zt), pos.0, pos.1);
            return z.map(|z| (z.cx, z.cy)).map(|z| tg(cx, z.0, z.1, false));
        }
        if job.job == Job::Button {
            if let Some(b) = job.btn.map(|b| &m.features[b]) {
                if let Some(c) = carrier {
                    let cp = room.players[c].body.as_ref();
                    if room.players[c].team != mt && room.players[c].alive && cp.is_some() && dist(pos_of(room, c), pos) < 3.5 {
                        return Some(self.predict(cx, me, c, sk));
                    }
                }
                return Some(tg(cx, b.cx, b.cy, true));
            }
        }
        if let Some(c) = carrier.filter(|&c| room.players[c].team != mt && room.players[c].alive && room.players[c].body.is_some()) {
            let cp = pos_of(room, c);
            if BOT_FLAGS.pugrab && sk.tactics >= 3 && job.job == Job::Chase && dist(cp, pos) > 2.5 {
                if let Some(p) = self.pu_claim(cx, me, sk, 1.2, Some(cp), None, PuOpt { worth: Some(2.5), max_d: Some(3.5), safe: false, chase: true }) {
                    return Some(p);
                }
            }
            let rw = self.read_for(cx, me, sk, c);
            if let Some(gz) = guard_zone.as_ref() {
                if job.job == Job::Defend && dist(cp, pos) > 4.0 {
                    let r: Vec<usize> = match rw.as_ref() {
                        Some(rw) => way_cells(m, rw).into_iter().map(|k| k as usize).collect(),
                        None => route_down(m, gz, cp.0, cp.1, 300),
                    };
                    for &k in &r {
                        if f32at(gz, k as i64) <= 4.0 {
                            if BOT_FLAGS.intercept {
                                let route = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                                let mut ic = self.ic_spot;
                                let gs = guard_spot(cx, &mut ic, cp.0, cp.1, goal_zone_team(&m.def, other_team(mt)), gz, route);
                                self.ic_spot = ic;
                                if let Some(gs) = gs {
                                    return Some(tg(cx, gs.0, gs.1, true));
                                }
                            }
                            return Some(at(cx, k, true));
                        }
                    }
                }
            }
            if let (Some(rw), Some(_gz)) = (rw.as_ref().filter(|_| job.job == Job::Chase && job.slot >= 1 && dist(cp, pos) > 3.5), guard_zone.as_ref()) {
                let mv = vel_of(room, me);
                let (mut walked, mut px, mut py) = (0.0, cp.0, cp.1);
                for i in 0..rw.n {
                    let (x, y) = (rw.x[i] as f64, rw.y[i] as f64);
                    walked += hypot(x - px, y - py);
                    px = x;
                    py = y;
                    if BOT_FLAGS.readsafe && gate_shut_near(room, mt, x, y) {
                        continue;
                    }
                    if (job.slot == 1 || walked >= 6.0) && touch_time(pos.0, pos.1, mv.0, mv.1, x, y, room.phys.accel, room.phys.max_speed) <= rw.t[i] as f64 {
                        return Some(tg(cx, x, y, job.slot != 1));
                    }
                }
            } else if let Some(gz) = guard_zone.as_ref().filter(|_| job.job == Job::Chase && job.slot >= 2 && dist(cp, pos) > 3.5) {
                let r = route_down(m, gz, cp.0, cp.1, 120);
                let v = place_vel(cx, c);
                let (es, my) = (max(4.0, hypot(v.0, v.1)), room.phys.max_speed * 1.15);
                let (mut walked, mut px, mut py) = (0.0, cp.0, cp.1);
                for &k in &r {
                    let cc = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                    walked += hypot(cc.0 - px, cc.1 - py);
                    px = cc.0;
                    py = cc.1;
                    if walked >= 6.0 && dist(cc, pos) / my <= walked / es {
                        return Some(tg(cx, cc.0, cc.1, true));
                    }
                }
            }
            if let Some(gz) = guard_zone.as_ref().filter(|_| rw.is_none() && job.job == Job::Chase && job.slot == 1 && dist(cp, pos) > 3.5) {
                let r = route_down(m, gz, cp.0, cp.1, 120);
                let v = place_vel(cx, c);
                let (es, my) = (max(4.0, hypot(v.0, v.1)), room.phys.max_speed * 1.15);
                let (mut walked, mut px, mut py) = (0.0, cp.0, cp.1);
                for &k in &r {
                    let cc = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                    walked += hypot(cc.0 - px, cc.1 - py);
                    px = cc.0;
                    py = cc.1;
                    if dist(cc, pos) / my <= walked / es {
                        return Some(tg(cx, cc.0, cc.1, false));
                    }
                }
            }
            return Some(self.predict(cx, me, c, sk));
        }
        if let Some(c) = carrier.filter(|&c| room.players[c].team == mt && room.players[c].alive && room.players[c].body.is_some()) {
            if job.job == Job::Escort {
                let cp = pos_of(room, c);
                if let Some(e) = nearest_player(room, &enemies, cp.0, cp.1) {
                    return Some(self.predict(cx, me, e, sk));
                }
            }
        }
        let locked = room.flag_lock > t;
        let free = carrier.is_none();
        match job.job {
            Job::Defend => {
                if let Some(gz) = guard_zone.as_ref() {
                    let r = route_down(m, gz, stand.0, stand.1, 400);
                    let total = f32at(gz, stand.1.floor() as i64 * m.w as i64 + stand.0.floor() as i64);
                    let e = nearest_player(room, &enemies, pos.0, pos.1);
                    if let Some(e) = e {
                        let ep = pos_of(room, e);
                        if free && dist(ep, pos) < 4.0 && field_at(m, Some(gz), ep.0, ep.1, 0.0, 0.0, floor_of(room, e) as i64) < total * 0.6 {
                            return Some(self.predict(cx, me, e, sk));
                        }
                    }
                    if BOT_FLAGS.nfshade && sk.tactics >= 2 {
                        if let Some(c) = carrier.filter(|&c| room.players[c].team == mt && room.players[c].alive && room.players[c].body.is_some()) {
                            let cp = pos_of(room, c);
                            let ck = cp.1.floor() as i64 * m.w as i64 + cp.0.floor() as i64;
                            let same = self.shade_way.as_ref().is_some_and(|s| s.cell == ck && Rc::ptr_eq(&s.zone, gz));
                            if !same {
                                self.shade_way = Some(ShadeWay { cell: ck, zone: gz.clone(), route: route_down(m, gz, cp.0, cp.1, 400) });
                            }
                            let cr = self.shade_way.as_ref().unwrap().route.clone();
                            let want = NF_SHADE[(job.slot.max(0) as usize).min(NF_SHADE.len() - 1)];
                            let (mut walked, mut px, mut py) = (0.0, cp.0, cp.1);
                            for &k in &cr {
                                let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                                walked += hypot(x - px, y - py);
                                px = x;
                                py = y;
                                if walked >= want || gz[k] as f64 <= max(3.0, total * 0.45) {
                                    if BOT_FLAGS.nfgiveway && hypot(x - cp.0, y - cp.1) < NF_SHADE_OFF {
                                        break;
                                    }
                                    return Some(tg(cx, x, y, true));
                                }
                            }
                        }
                    }
                    for &k in &r {
                        if gz[k] as f64 <= total * 0.45 {
                            return Some(at(cx, k, true));
                        }
                    }
                }
            }
            Job::Regrab => {
                if free && !locked {
                    return Some(tg(cx, stand.0, stand.1, false));
                }
                if let Some(gz) = guard_zone.as_ref() {
                    let r = route_down(m, gz, stand.0, stand.1, 6);
                    if r.len() >= 3 {
                        return Some(at(cx, r[2], true));
                    }
                }
                return Some(tg(cx, stand.0, stand.1, true));
            }
            _ => {
                if free {
                    if locked {
                        return Some(tg(cx, stand.0, stand.1, true));
                    }
                    if job.slot == 0 || dist(stand, pos) < 6.0 {
                        return Some(tg(cx, stand.0, stand.1, false));
                    }
                    let p = self.pu_claim(cx, me, sk, 7.0, Some(stand), None, PuOpt::default());
                    return Some(p.unwrap_or_else(|| tg(cx, stand.0, stand.1, false)));
                }
            }
        }
        let p = self.pu_claim(cx, me, sk, 7.0, Some(stand), None, PuOpt::default());
        Some(p.unwrap_or_else(|| tg(cx, stand.0, stand.1, false)))
    }

    /// bot.ts:4537 regrabSpot: by their stand on the side the likeliest blocker comes from
    fn regrab_spot(&mut self, cx: &mut Ctx, me: usize, theirs: &Feature, our_carrier: Option<usize>, enemies: &[usize], d_theirs: Option<&Field>) -> Target {
        let room = cx.room;
        let m = &room.map;
        let pos = pos_of(room, me);
        let mt = room.players[me].team;
        let s = (theirs.cx, theirs.cy);
        let vmax = room.phys.max_speed;
        let g = cx.data.grid(m);
        let launches = cx.data.launches(m);
        let w = m.w as usize;
        let pads: Vec<&Feature> = m.features.iter().filter(|f| f.kind == FeatType::Boost && room.feat[f.i].s != 0 && hypot(f.cx - s.0, f.cy - s.1) < 10.0).collect();
        let (mut lead, mut lt): (Option<(f64, f64)>, f64) = (None, f64::INFINITY);
        for &o in enemies {
            if room.players[o].carrying >= 0 {
                continue;
            }
            let q = pos_of(room, o);
            let mut tt = field_at(m, d_theirs.map(|f| &f[..]), q.0, q.1, s.0, s.1, floor_of(room, o) as i64) / vmax;
            let mut from = q;
            if let Some(dt) = d_theirs {
                for k in route_down(m, dt, q.0, q.1, 60) {
                    if dt[k] as f64 <= 2.5 {
                        from = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                        break;
                    }
                }
            }
            for f in &pads {
                if f.team != 0 && f.team == mt {
                    continue;
                }
                let key = (f.cy.floor() as i64 * m.w as i64 + f.cx.floor() as i64) as usize;
                let Some(l) = launches.iter().find(|l| l.0 == key).map(|l| &l.1) else { continue };
                for dir in 0..9usize {
                    if dir == 4 || l.land[dir] < 0 {
                        continue;
                    }
                    let (dx, dy) = ((dir / 3) as f64 - 1.0, (dir % 3) as f64 - 1.0);
                    let ul = hypot(dx, dy);
                    let along = ((s.0 - f.cx) * dx + (s.1 - f.cy) * dy) / ul;
                    if along < 0.5 || along > l.len[dir] as f64 || (((s.0 - f.cx) * -dy + (s.1 - f.cy) * dx) / ul).abs() > 1.2 {
                        continue;
                    }
                    let via = hypot(q.0 - f.cx, q.1 - f.cy) / vmax + along / (vmax * 2.2) + 0.3;
                    if via < tt {
                        tt = via;
                        from = (f.cx, f.cy);
                    }
                }
            }
            if tt < lt {
                lt = tt;
                lead = Some(from);
            }
        }
        let cp = our_carrier.filter(|&c| room.players[c].alive && room.players[c].body.is_some()).map(|c| pos_of(room, c));
        let trouble = cp.is_some_and(|cp| enemies.iter().any(|&o| {
            let q = pos_of(room, o);
            hypot(q.0 - cp.0, q.1 - cp.1) < 2.5
        }));
        let r = if trouble { 0.7 } else { 1.1 };
        let (mut ux, mut uy) = (0.0, -1.0);
        if let Some(l0) = lead {
            let l = hypot(l0.0 - s.0, l0.1 - s.1);
            if l > 0.1 {
                ux = (l0.0 - s.0) / l;
                uy = (l0.1 - s.1) / l;
            }
        }
        for a in [0.0, 0.4, -0.4, 0.8, -0.8, 1.3, -1.3] {
            let (ccx, ccy) = (ux * cos(a) - uy * sin(a), ux * sin(a) + uy * cos(a));
            let (x, y) = (s.0 + ccx * r, s.1 + ccy * r);
            if solid_at(m, x, y) {
                continue;
            }
            if throw_hits_spike(m, &g.spikes, x, y, -ccx, -ccy) {
                continue;
            }
            let off = hypot(pos.0 - x, pos.1 - y);
            return tg(cx, x, y, off < 1.0);
        }
        tg(cx, s.0, s.1, true)
    }

    /// bot.ts:2723 pickTarget: the levels without team play
    pub fn pick_target(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let pos = pos_of(room, me);
        let mt = room.players[me].team;
        let enemies = self.foes_idx(room, me);
        // posOf: where a ball will be, as this level sees it
        let pos_ahead = |bot: &mut Bot, cx: &mut Ctx, p: usize| -> Target {
            let b = pos_of(room, p);
            let v = place_vel(cx, p);
            let off = sk.noise * min(8.0, hypot(b.0 - pos.0, b.1 - pos.1));
            tg(cx, b.0 + v.0 * sk.lead + bot.noise_x * off, b.1 + v.1 * sk.lead + bot.noise_y * off, false)
        };
        let dist_p = |a: &Target| hypot(a.x - pos.0, a.y - pos.1);
        match mode_of(room) {
            // (bot.ts:2735: Eggball's eggTarget, Frisbee's discTarget, Rally's ball; s2.rs)
            "egg" | "disc" | "rally" => {
                if let Some(t) = super::s2::pick_mode(self, cx, me) {
                    return t;
                }
            }
            "nf" => {
                let flag = flag_of(m, 0).expect("a neutral flag");
                if room.players[me].carrying >= 0 {
                    let zt = goal_zone_team(&m.def, mt);
                    let z = nearest(m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == zt), pos.0, pos.1).map(|z| (z.cx, z.cy));
                    return z.map(|z| tg(cx, z.0, z.1, false));
                }
                let carrier = room.carrier_of(flag.i).filter(|&id| id != 0).and_then(|id| room.pidx(id));
                if let Some(c) = carrier {
                    if room.players[c].team != mt && room.players[c].body.is_some() {
                        return Some(pos_ahead(self, cx, c));
                    }
                    if room.players[c].team == mt {
                        let cp = pos_of(room, c);
                        return Some(match nearest_player(room, &enemies, cp.0, cp.1) {
                            Some(e) => pos_ahead(self, cx, e),
                            None => tg(cx, flag.cx, flag.cy, false),
                        });
                    }
                }
                if self.role == Role::Defense {
                    let zt = goal_zone_team(&m.def, other_team(mt));
                    let z = nearest(m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == zt), pos.0, pos.1).map(|z| (z.cx, z.cy));
                    if let Some(e) = nearest_player(room, &enemies, flag.cx, flag.cy) {
                        let a = pos_ahead(self, cx, e);
                        if dist_p(&a) < 6.0 {
                            return Some(pos_ahead(self, cx, e));
                        }
                    }
                    if let Some(z) = z {
                        return Some(tg(cx, (z.0 * 2.0 + flag.cx) / 3.0, (z.1 * 2.0 + flag.cy) / 3.0, true));
                    }
                }
                return Some(tg(cx, flag.cx, flag.cy, false));
            }
            _ => {}
        }
        let (mine, theirs) = (flag_of(m, mt)?, flag_of(m, other_team(mt))?);
        if let Some(k) = self.duel(cx, me, mine, theirs, sk) {
            return Some(k);
        }
        if room.players[me].carrying >= 0 {
            return Some(tg(cx, mine.cx, mine.cy, false));
        }
        let enemy_carrier = room.carrier_of(mine.i).filter(|&id| id != 0).and_then(|id| room.pidx(id));
        if let Some(ec) = enemy_carrier.filter(|&e| room.players[e].body.is_some() && room.players[e].alive) {
            let go = self.role == Role::Defense || self.no_grab.is_some() || {
                let a = pos_ahead(self, cx, ec);
                dist_p(&a) < 10.0
            };
            if go {
                return Some(pos_ahead(self, cx, ec));
            }
        }
        let fl = floor_of(room, me);
        for f in &m.features {
            if f.kind == FeatType::Powerup && room.feat[f.i].s != 0 && f.layer.unwrap_or(0) == fl && hypot(f.cx - pos.0, f.cy - pos.1) < 5.0 {
                let mut t0 = tg(cx, f.cx, f.cy, false);
                t0.l = Some(f.layer.unwrap_or(0) as f64);
                return Some(t0);
            }
        }
        if self.role == Role::Defense {
            if let Some(e) = nearest_player(room, &enemies, mine.cx, mine.cy) {
                let ep = pos_of(room, e);
                if hypot(ep.0 - mine.cx, ep.1 - mine.cy) < 7.0 {
                    return Some(pos_ahead(self, cx, e));
                }
            }
            let (ox, oy) = (theirs.cx - mine.cx, theirs.cy - mine.cy);
            let ol0 = hypot(ox, oy);
            let ol = if ol0 == 0.0 || ol0.is_nan() { 1.0 } else { ol0 };
            return Some(tg(cx, mine.cx + (ox / ol) * 1.6, mine.cy + (oy / ol) * 1.6, true));
        }
        let their_carrier = room.carrier_of(theirs.i).filter(|&id| id != 0);
        let Some(tcid) = their_carrier else { return Some(tg(cx, theirs.cx, theirs.cy, false)) };
        if let Some(ec) = enemy_carrier.filter(|&e| room.players[e].body.is_some() && room.players[e].alive) {
            return Some(pos_ahead(self, cx, ec));
        }
        if let Some(mate) = room.pidx(tcid).filter(|&i| room.players[i].body.is_some()) {
            let mq = pos_of(room, mate);
            if let Some(e) = nearest_player(room, &enemies, mq.0, mq.1) {
                return Some(pos_ahead(self, cx, e));
            }
        }
        Some(tg(cx, theirs.cx, theirs.cy, false))
    }

    /// bot.ts:5283 readFor (readroute): their carrier's way home as its own planner plans it
    fn read_for(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, e: usize) -> Option<Rc<ReadWay>> {
        let room = cx.room;
        if !BOT_FLAGS.readroute || !(x3(sk) || (BOT_FLAGS.readelite && sk.tactics >= 2)) || room.players[e].body.is_none() || !room.can_see(me, e) || floor_of(room, e) != floor_of(room, me) {
            return None;
        }
        let mut make = || -> Box<dyn super::read::Planner> { Box::new(Bot::new(super::world::Level::Expert)) };
        let mut spent = |cx: &mut Ctx, t: i64| search_spent(cx, t);
        read_way(cx, e, &mut make, &mut spent)
    }

    /// bot.ts:5314 clearCap: our way to the cap is clear of every enemy's reach (sets self.clear)
    pub fn clear_cap(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> bool {
        let was = self.clear;
        self.clear = false;
        let room = cx.room;
        let m = &room.map;
        let mp = &room.players[me];
        // (not on multi-layer maps)
        if sk.tactics < 2 || mp.carrying < 0 || mp.body.is_none() || m.gravity != 0.0 || cx.data.grid(m).s != 0 {
            return false;
        }
        let f = match mode_of(room) {
            "nf" => cx.data.field_to_zone(m, goal_zone_team(&m.def, mp.team)),
            "ctf" => {
                let Some(mine) = flag_of(m, mp.team) else { return false };
                if room.carrier_of(mine.i).is_some() {
                    return false;
                }
                cx.data.field_to(m, mine.cx, mine.cy, None)
            }
            _ => None,
        };
        let Some(f) = f else { return false };
        let (p, t, fl) = (&room.phys, room.tick, floor_of(room, me));
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let k0 = pos.1.floor() as i64 * m.w as i64 + pos.0.floor() as i64;
        if !(f32at(&f, k0) < CLEAR_FAR) {
            return false;
        }
        let way = route_down(m, &f, pos.0, pos.1, 120);
        let mut foes = Vec::new();
        for (oi, o) in room.players.iter().enumerate() {
            if o.team == mp.team || !o.alive || o.body.is_none() || floor_of(room, oi) != fl || is_frozen(room, oi) {
                continue;
            }
            if !room.can_see(me, oi) {
                return false;
            }
            foes.push(oi);
        }
        let a = if mp.pu[pu("grip")] > t { p.grip_accel } else { p.accel };
        let spare = if was { CLEAR_STAY } else { CLEAR_ENTER };
        let w = m.w as usize;
        let (mut px, mut py, mut s, mut v0) = (pos.0, pos.1, 0.0, -1.0);
        for &k in &way {
            let (ccx, ccy) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
            let d = hypot(ccx - px, ccy - py);
            if v0 < 0.0 {
                v0 = max(0.0, (vel.0 * (ccx - px) + vel.1 * (ccy - py)) / max(0.01, d));
            }
            s += d;
            px = ccx;
            py = ccy;
            let mine_t = axis_time(s, v0, a, max(p.max_speed, hypot(vel.0, vel.1))) + spare + CLEAR_PER_TILE * s;
            for &o in &foes {
                let q = pos_of(room, o);
                let ov = place_vel(cx, o);
                let tile = on_team_tile(m.layer_view(fl as i64), q.0, q.1, room.players[o].team);
                let oa = (if room.players[o].pu[pu("grip")] > t { p.grip_accel } else { p.accel }) * if tile { 1.5 } else { 1.0 };
                if touch_time(q.0, q.1, ov.0, ov.1, ccx, ccy, oa, if tile { p.speed_tile_max } else { p.max_speed }) <= mine_t {
                    return false;
                }
            }
        }
        self.clear = true;
        true
    }

    /// bot.ts:5655 capGo (capgo): straight in for the cap when no enemy can touch us first: the keys, or -1
    pub fn cap_go(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> i64 {
        let room = cx.room;
        let (m, t) = (&room.map, room.tick);
        let mp = &room.players[me];
        let Some(mine) = flag_of(m, mp.team) else { return -1 };
        if room.carrier_of(mine.i).is_some() || mp.body.is_none() {
            return -1;
        }
        let fl = floor_of(room, me);
        if mine.layer.unwrap_or(0) != fl {
            return -1;
        }
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let d = (jsnum_sq(mine.cx - pos.0) + jsnum_sq(mine.cy - pos.1)).sqrt();
        if d > 12.0 {
            return -1;
        }
        let lv = m.layer_view(fl as i64);
        let Some(c) = cx.data.clearance_l(m, fl as i64) else { return -1 };
        let mv = mover_of(room, me, fl as i64);
        let g = cx.data.grid(m);
        let mut near = Vec::new();
        spikes_near(m, &spikes_on(m, &g, fl as i64), pos.0, pos.1, 12.0, &mut near);
        let mut hz = Vec::new();
        hazards_near(room, me, lv, fl as i64, pos.0, pos.1, &spike_ats(m, &near), true, None, &mut hz);
        let mut avoid = Vec::new();
        let mut i = 0;
        while i < hz.len() {
            avoid.extend_from_slice(&[hz[i], hz[i + 1], hz[i + 2]]);
            i += 4;
        }
        let n = race_to(Some(&c), &mv, pos.0, pos.1, vel.0, vel.1, mine.cx, mine.cy, PHYS.ball_radius + PHYS.flag_radius - 0.05, 150.0, &mut self.cap_xs, &mut self.cap_ys, &avoid);
        if n == 0.0 {
            return -1;
        }
        let need = if sk.tactics >= 3 { 3.0 } else { 6.0 };
        let from = max(0.0, (mp.shield_until - t) as f64);
        let (mut touch, mut touch_r) = (0.0, 0.0);
        let p = &room.phys;
        for (oi, o) in room.players.iter().enumerate() {
            if o.team == mp.team || !o.alive || o.body.is_none() || !room.can_see(me, oi) || floor_of(room, oi) != fl || is_frozen(room, oi) {
                continue;
            }
            let q = pos_of(room, oi);
            let ov = place_vel(cx, oi);
            if (q.0 - pos.0).abs() > 16.0 || (q.1 - pos.1).abs() > 16.0 {
                continue;
            }
            let grip = o.pu[pu("grip")] > t;
            let tile = on_team_tile(m, q.0, q.1, o.team);
            let foe = Foe { x: q.0, y: q.1, vx: ov.0, vy: ov.1, a: (if grip { p.grip_accel } else { p.accel }) * if o.carrying < 0 && tile { 1.5 } else { 1.0 }, m: if tile { p.speed_tile_max } else { p.max_speed } };
            let k = first_touch(&self.cap_xs, &self.cap_ys, n, &foe, 2.0 * PHYS.ball_radius + 0.03, 0.0, need, from);
            if k != 0.0 && (touch == 0.0 || k < touch) {
                touch = k;
            }
            let kr = first_touch(&self.cap_xs, &self.cap_ys, n, &foe, 2.0 * PHYS.ball_radius + 0.03, CAP_RISK_DELAY, need, from);
            if kr != 0.0 && (touch_r == 0.0 || kr < touch_r) {
                touch_r = kr;
            }
        }
        let risky = touch_r == 0.0 && touch != 0.0 && sk.tactics >= 3 && self.cap_risk(cx, me, pos);
        let go = touch == 0.0 || risky || (MOVES.armed && sk.tactics >= 3 && armed_fc(room, me, t));
        if !go {
            return -1;
        }
        race_keys(&mv, pos.0, pos.1, vel.0, vel.1, mine.cx, mine.cy)
    }

    /// bot.ts:5704 capGoNF: capgo for the end zone we score in: the keys, or -1
    pub fn cap_go_nf(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> i64 {
        let room = cx.room;
        let (m, t) = (&room.map, room.tick);
        let mp = &room.players[me];
        if mp.body.is_none() {
            return -1;
        }
        let fl = floor_of(room, me);
        let (pos, vel) = (pos_of(room, me), vel_of(room, me));
        let zt = goal_zone_team(&m.def, mp.team);
        let mut cells: Vec<f64> = Vec::new();
        for f in m.features.iter().filter(|f| f.kind == FeatType::Endzone) {
            if f.team != zt || f.layer.unwrap_or(0) != fl {
                continue;
            }
            let x = clamp_f(pos.0, f.x as f64 + 0.02, f.x as f64 + 0.98);
            let y = clamp_f(pos.1, f.y as f64 + 0.02, f.y as f64 + 0.98);
            let d = ((x - pos.0) * (x - pos.0) + (y - pos.1) * (y - pos.1)).sqrt();
            if d > CAP_NF_NEAR {
                continue;
            }
            cells.extend_from_slice(&[d, x, y]);
        }
        if cells.is_empty() {
            return -1;
        }
        let lv = m.layer_view(fl as i64);
        let Some(c) = cx.data.clearance_l(m, fl as i64) else { return -1 };
        let mv = mover_of(room, me, fl as i64);
        let g = cx.data.grid(m);
        let mut near = Vec::new();
        spikes_near(m, &spikes_on(m, &g, fl as i64), pos.0, pos.1, CAP_NF_NEAR + 1.0, &mut near);
        let mut hz = Vec::new();
        hazards_near(room, me, lv, fl as i64, pos.0, pos.1, &spike_ats(m, &near), true, None, &mut hz);
        let mut avoid = Vec::new();
        let mut i = 0;
        while i < hz.len() {
            avoid.extend_from_slice(&[hz[i], hz[i + 1], hz[i + 2]]);
            i += 4;
        }
        let need = if sk.tactics >= 3 { 3.0 } else { 6.0 };
        let from = max(0.0, (mp.shield_until - t) as f64);
        let (mut best, mut bn) = (-1i64, f64::INFINITY);
        let mut pick = (0.0, 0.0);
        let p = &room.phys;
        for _ in 0..CAP_NF_CELLS {
            let (mut bi, mut bd) = (-1i64, f64::INFINITY);
            let mut j = 0;
            while j < cells.len() {
                if cells[j] < bd {
                    bd = cells[j];
                    bi = j as i64;
                }
                j += 3;
            }
            if bi < 0 {
                break;
            }
            let bu = bi as usize;
            let (tx, ty) = (cells[bu + 1], cells[bu + 2]);
            cells[bu] = f64::INFINITY;
            let n = race_to(Some(&c), &mv, pos.0, pos.1, vel.0, vel.1, tx, ty, PHYS.ball_radius - 0.05, 150.0, &mut self.cap_xs, &mut self.cap_ys, &avoid);
            if n == 0.0 || n >= bn {
                continue;
            }
            let mut caught = false;
            for (oi, o) in room.players.iter().enumerate() {
                if o.team == mp.team || !o.alive || o.body.is_none() || floor_of(room, oi) != fl || is_frozen(room, oi) {
                    continue;
                }
                if !room.can_see(me, oi) {
                    caught = true;
                    break;
                }
                let q = pos_of(room, oi);
                let ov = place_vel(cx, oi);
                if (q.0 - pos.0).abs() > 16.0 || (q.1 - pos.1).abs() > 16.0 {
                    continue;
                }
                let tile = on_team_tile(m, q.0, q.1, o.team);
                let foe = Foe { x: q.0, y: q.1, vx: ov.0, vy: ov.1, a: (if o.pu[pu("grip")] > t { p.grip_accel } else { p.accel }) * if tile { 1.5 } else { 1.0 }, m: if tile { p.speed_tile_max } else { p.max_speed } };
                if first_touch(&self.cap_xs, &self.cap_ys, n, &foe, 2.0 * PHYS.ball_radius + 0.03, 0.0, need, from) != 0.0 {
                    caught = true;
                    break;
                }
            }
            if caught {
                continue;
            }
            bn = n;
            best = bi;
            pick = (tx, ty);
            if n <= 20.0 {
                break;
            }
        }
        if best < 0 {
            return -1;
        }
        race_keys(&mv, pos.0, pos.1, vel.0, vel.1, pick.0, pick.1)
    }

    /// bot.ts:5763 capRisk: worth a cap only a ball reacting at once could stop?
    fn cap_risk(&mut self, cx: &mut Ctx, me: usize, pos: (f64, f64)) -> bool {
        let room = cx.room;
        let t = room.tick;
        let mt = room.players[me].team;
        for (oi, o) in room.players.iter().enumerate() {
            let Some(b) = o.body.as_ref() else { continue };
            if o.team == mt || !o.alive || !room.can_see(me, oi) {
                continue;
            }
            if hypot(b.x - pos.0, b.y - pos.1) < CAP_RISK_NEAR {
                return true;
            }
        }
        let left = if room.phase == Phase::Playing && room.phase_ends > 0 { (room.phase_ends - t) as f64 / 60.0 } else { f64::INFINITY };
        let (r, b) = (room.score[0], room.score[1]);
        let (us, them) = if mt as i64 == TEAM_RED { (r, b) } else { (b, r) };
        left < CAP_RISK_LATE && us <= them
    }
}

/// bot.ts:3294 yieldsOrb, as decide's plays call it (w1_pending.rs's name)
pub fn yields_orb(bot: &mut Bot, cx: &mut Ctx, me: usize, f: &Feature, my_d: f64) -> bool {
    bot.yields_orb(cx, me, f, my_d)
}

/// bot.ts:5065 offCapSpot (clearlane): our carrier within 10 tiles of our stand, our flag home: a bot on the stand or
/// going there stands 2.2 tiles off it instead, toward the carrier's nearest chaser, never on the carrier's way in
pub fn off_cap_spot(_bot: &mut Bot, cx: &mut Ctx, me: usize, mine: &Feature, target: &Target) -> Option<Target> {
    let room = cx.room;
    let pos = pos_of(room, me);
    if hypot(target.x - mine.cx, target.y - mine.cy) > 1.6 && hypot(pos.0 - mine.cx, pos.1 - mine.cy) > 1.6 {
        return None;
    }
    let mt = room.players[me].team;
    for o in &room.players {
        let Some(b) = o.body.as_ref() else { continue };
        if o.team != mt && o.alive && hypot(b.x - target.x, b.y - target.y) < 1.2 {
            return None;
        }
    }
    let c = room.players.iter().enumerate().find(|(i, p)| *i != me && p.team == mt && p.carrying >= 0 && p.alive && p.body.is_some()).map(|(i, _)| i)?;
    let cq = pos_of(room, c);
    if hypot(cq.0 - mine.cx, cq.1 - mine.cy) > 10.0 {
        return None;
    }
    let ch = nearest_foe(room, me, cq);
    let m = &room.map;
    let (mut bx, mut by) = match ch {
        Some(ch) => (ch.0 - mine.cx, ch.1 - mine.cy),
        None => (mine.cx - cq.0, mine.cy - cq.1),
    };
    let bl0 = hypot(bx, by);
    let bl = if bl0 == 0.0 || bl0.is_nan() { 1.0 } else { bl0 };
    bx /= bl;
    by /= bl;
    let (lx, ly) = (mine.cx - cq.0, mine.cy - cq.1);
    let ll0 = hypot(lx, ly);
    let ll = if ll0 == 0.0 || ll0.is_nan() { 1.0 } else { ll0 };
    for a in [0.0, 0.6, -0.6, 1.2, -1.2, 1.9, -1.9, std::f64::consts::PI] {
        let (ux, uy) = (bx * cos(a) - by * sin(a), bx * sin(a) + by * cos(a));
        let (x, y) = (mine.cx + ux * 2.2, mine.cy + uy * 2.2);
        if solid_at(m, x, y) || !ball_fits(m, mine.cx, mine.cy, x, y) {
            continue;
        }
        let s = max(0.0, min(1.0, ((x - cq.0) * lx + (y - cq.1) * ly) / (ll * ll)));
        if hypot(cq.0 + lx * s - x, cq.1 + ly * s - y) < 1.3 {
            continue;
        }
        return Some(tg(cx, x, y, true));
    }
    None
}

fn jsnum_sq(x: f64) -> f64 {
    x * x
}
/// bot.ts:190 clampF
fn clamp_f(v: f64, lo: f64, hi: f64) -> f64 {
    if v < lo {
        lo
    } else if v > hi {
        hi
    } else {
        v
    }
}
#[allow(dead_code)]
const _K: i64 = KEY_DOWN;
