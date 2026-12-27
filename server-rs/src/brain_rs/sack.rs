//! gatesack (BOT_FLAGS.gatesack, Elite and Expert, flag games on one floor): when rolling into a gate deadly to us is
//! worth the pop. Every other part of the brain treats a deadly gate as a wall (the route's blocked cells, gateSpot,
//! the gate berth and brake in decide), so a defender let a carrier cap past a gate rather than touch it, and a neutral
//! flag carrier with a chaser on it was tagged (the chaser takes the flag) beside a gate that would only have sent the
//! flag back to the middle. This weighs the pop against what is at stake, from what any player can see (seen balls
//! and speeds, the gates' colours):
//! - a defender: an enemy carrier on its straight way to its capture, met where we touch it inside or at the mouth of
//!   a deadly gate. The room settles touches before tiles in a step, so the tag lands and then we pop. Worth it when
//!   the meeting is likely (our touch time against the carrier's) times the stake (a capture within CAP_SOON seconds;
//!   at Expert also our flag being carried off) beats the respawn. A meeting only past the gate (we'd pop on the way)
//!   or a meeting with no gate on our line (the usual chase does that) is never one.
//! - a neutral flag carrier: an enemy about to touch us (a tag hands them the flag) and a deadly gate just ahead on
//!   our way to the capture, and one of ours reaches the flag's home before them (Expert): roll through it, the flag
//!   goes back to the middle instead.
//! The answer is a spot to roll at full speed; decide steers there directly, the route and gate checks skipped.
use super::bot::Ctx;
use super::bot_fns::{goal_zone_team, solid_at};
use super::bot_route::{gate_blocks, gate_touch};
use super::bot_think::other_team;
use super::consts::PHYS;
use super::escape::{axis_time, touch_time};
use super::jsnum::hypot;
use super::seen::place_vel;
use super::view::FeatType;

/// a capture this many seconds away (the carrier rolling straight) is one about to happen
const CAP_SOON: f64 = 3.0;
/// what a capture about to happen is worth stopping, in seconds of respawn
const STAKE_CAP: f64 = 20.0;
/// our flag carried off with no capture close yet (Expert only)
const STAKE_CARRY: f64 = 7.0;
/// a neutral flag tag: the enemy holds the flag where we were, against it sent back to the middle
const STAKE_NF_TAG: f64 = 8.0;
/// the neutral flag carrier's sack
const CARRIER_SACK: bool = false;
/// a chaser this many seconds from touching the neutral flag carrier is about to take it
const CHASER_NEAR: f64 = 0.6;
/// what a pop costs besides the respawn: the place on the field
const POP_PLACE: f64 = 1.0;
/// a line passing this close to a deadly gate is one the gate checks keep us off (the berth, gateSpot)
const GATE_NEAR: f64 = 0.8;
/// how far along the carrier's way a meeting is looked for (tiles)
const SCAN_MAX: f64 = 12.0;
/// the line samples (tiles)
const STEP: f64 = 0.1;

pub struct Sack {
    pub x: f64,
    pub y: f64,
}

fn deadly_gate_at(cx: &Ctx, team: u8, fl: u8, x: f64, y: f64, extra: f64) -> bool {
    let m = &cx.room.map;
    let (tx, ty) = (x.floor() as i64, y.floor() as i64);
    for yy in ty - 1..=ty + 1 {
        for xx in tx - 1..=tx + 1 {
            if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                continue;
            }
            for &i in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                let f = &m.features[i];
                if f.kind == FeatType::Gate && f.layer.unwrap_or(0) == fl && gate_blocks(cx.room.feat[i].s as i64, team) && gate_touch(x, y, PHYS.ball_radius + extra, f.x as f64, f.y as f64, f.diag) {
                    return true;
                }
            }
        }
    }
    false
}

/// along the straight line from a to b: (the first distance a ball `extra` tiles wider would touch a gate deadly to
/// `team`, a wall in the way)
fn line_scan(cx: &Ctx, team: u8, fl: u8, a: (f64, f64), b: (f64, f64), extra: f64) -> (f64, bool) {
    let d = hypot(b.0 - a.0, b.1 - a.1);
    if d < 1e-6 {
        return (f64::INFINITY, false);
    }
    let (ux, uy) = ((b.0 - a.0) / d, (b.1 - a.1) / d);
    let side = PHYS.ball_radius * 0.8;
    let mut gate = f64::INFINITY;
    let mut s = 0.0;
    while s <= d {
        let (x, y) = (a.0 + ux * s, a.1 + uy * s);
        if solid_at(&cx.room.map, x, y) || solid_at(&cx.room.map, x - uy * side, y + ux * side) || solid_at(&cx.room.map, x + uy * side, y - ux * side) {
            return (gate, true);
        }
        if gate.is_infinite() && deadly_gate_at(cx, team, fl, x, y, extra) {
            gate = s;
        }
        s += STEP;
    }
    (gate, false)
}

/// where `who` (team `team`) captures: its flag's home in capture, the nearest tile of its end zone in neutral flag
fn cap_of(cx: &Ctx, who: usize, nf: bool) -> Option<(f64, f64)> {
    let room = cx.room;
    let m = &room.map;
    let p = room.players[who].body.as_ref()?;
    let team = room.players[who].team;
    if !nf {
        return m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == team).map(|f| (f.cx, f.cy));
    }
    let zt = goal_zone_team(m, team);
    m.features
        .iter()
        .filter(|f| f.kind == FeatType::Endzone && f.team == zt && f.layer.unwrap_or(0) == p.floor)
        .map(|f| (f.cx, f.cy))
        .min_by(|a, b| hypot(a.0 - p.x, a.1 - p.y).total_cmp(&hypot(b.0 - p.x, b.1 - p.y)))
}

/// the spot to roll at through a deadly gate now, if the pop is worth it (tactics 2 Elite, 3 Expert)
pub fn sack_goal(cx: &mut Ctx, me: usize, tactics: i32, nf: bool) -> Option<Sack> {
    let room = cx.room;
    let mp = &room.players[me];
    let mb = mp.body.as_ref()?;
    let (mt, fl) = (mp.team, mb.floor);
    let et = other_team(mt);
    let cost = room.timing.respawn_ticks / 60.0 + POP_PLACE;
    let gates = room.map.features.iter().any(|f| f.kind == FeatType::Gate && gate_blocks(room.feat[f.i].s as i64, mt));
    if !gates {
        return None;
    }
    let pos = (mb.x, mb.y);
    let vel = (mb.vx, mb.vy);
    let r2 = PHYS.ball_radius * 2.0;
    if mp.carrying >= 0 {
        if !CARRIER_SACK || !nf || tactics < 3 || room.map.features[mp.carrying as usize].team != 0 {
            return None;
        }
        let cap = cap_of(cx, me, true)?;
        let mut tc = f64::INFINITY;
        let mut from = (0.0, 0.0);
        for oi in 0..room.players.len() {
            let o = &room.players[oi];
            if o.team != et || !o.alive || !cx.room.can_see(me, oi) {
                continue;
            }
            let Some(ob) = o.body.as_ref() else { continue };
            if ob.floor != fl {
                continue;
            }
            let (ox, oy) = (ob.x, ob.y);
            let ov = place_vel(cx, oi);
            let p = &cx.room.phys;
            let t = touch_time(ox, oy, ov.0, ov.1, pos.0 + vel.0 * 0.1, pos.1 + vel.1 * 0.1, p.accel, p.max_speed);
            if t < tc {
                tc = t;
                from = (ox, oy);
            }
        }
        let room = cx.room;
        if tc > CHASER_NEAR {
            return None;
        }
        let p_tag = if tc <= 0.35 { 0.9 } else { 0.65 };
        if p_tag * STAKE_NF_TAG <= cost {
            return None;
        }
        // (the flag goes back home: worth it only when one of ours gets there first; else they take it there, nearer
        // their end zone than our carrier was)
        let home = (room.map.features[mp.carrying as usize].cx, room.map.features[mp.carrying as usize].cy);
        let (mut ours, mut theirs) = (f64::INFINITY, f64::INFINITY);
        for oi in 0..room.players.len() {
            let o = &cx.room.players[oi];
            if oi == me || !o.alive || (o.team != mt && o.team != et) || !cx.room.can_see(me, oi) {
                continue;
            }
            let Some(ob) = o.body.as_ref() else { continue };
            if ob.floor != fl {
                continue;
            }
            let (ox, oy, team) = (ob.x, ob.y, o.team);
            let ov = place_vel(cx, oi);
            let p = &cx.room.phys;
            let t = touch_time(ox, oy, ov.0, ov.1, home.0, home.1, p.accel, p.max_speed);
            if team == mt {
                ours = ours.min(t);
            } else {
                theirs = theirs.min(t);
            }
        }
        let room = cx.room;
        if ours + 0.3 >= theirs {
            return None;
        }
        let (cdx, cdy) = (cap.0 - pos.0, cap.1 - pos.1);
        let cd = hypot(cdx, cdy).max(1e-6);
        let mut best: Option<(f64, f64, f64)> = None;
        for f in room.map.features.iter().filter(|f| f.kind == FeatType::Gate && f.layer.unwrap_or(0) == fl && gate_blocks(room.feat[f.i].s as i64, mt)) {
            let (gx, gy) = (f.cx - pos.0, f.cy - pos.1);
            let gd = hypot(gx, gy);
            if gd > 2.2 || gd < 1e-6 {
                continue;
            }
            // (ahead on our way to the capture, and away from the one about to touch us)
            if (gx * cdx + gy * cdy) / (gd * cd) < 0.3 {
                continue;
            }
            let (fx, fy) = (from.0 - pos.0, from.1 - pos.1);
            let fd = hypot(fx, fy).max(1e-6);
            if (fx * gx + fy * gy) / (fd * gd) > 0.3 {
                continue;
            }
            let goal = (f.cx + gx / gd * 1.2, f.cy + gy / gd * 1.2);
            if line_scan(cx, mt, fl, pos, (f.cx, f.cy), 0.0).1 {
                continue;
            }
            if best.is_none_or(|b| gd < b.2) {
                best = Some((goal.0, goal.1, gd));
            }
        }
        return best.map(|b| Sack { x: b.0, y: b.1 });
    }
    // (a defender: the enemy carrier of our flag, or of the neutral one)
    let mut out: Option<Sack> = None;
    for ei in 0..room.players.len() {
        let room = cx.room;
        let e = &room.players[ei];
        if e.team != et || !e.alive || e.carrying < 0 || !room.can_see(me, ei) {
            continue;
        }
        let ft = room.map.features[e.carrying as usize].team;
        if !(ft == mt || (nf && ft == 0)) {
            continue;
        }
        let Some(eb) = e.body.as_ref() else { continue };
        if eb.floor != fl {
            continue;
        }
        let Some(cap) = cap_of(cx, ei, nf) else { continue };
        let epos = (eb.x, eb.y);
        let ev = place_vel(cx, ei);
        let room = cx.room;
        let p = &room.phys;
        let (dx, dy) = (cap.0 - epos.0, cap.1 - epos.1);
        let d = hypot(dx, dy);
        if d < 0.5 {
            continue;
        }
        let (ux, uy) = (dx / d, dy / d);
        let e_along = ev.0 * ux + ev.1 * uy;
        let e_vm = p.max_speed.max(hypot(ev.0, ev.1));
        let soon = axis_time(d, e_along, p.accel, e_vm) <= CAP_SOON;
        let stake = if soon { STAKE_CAP } else if tactics >= 3 && !nf { STAKE_CARRY } else { 0.0 };
        let stake = if tactics >= 3 { stake } else { stake * 0.5 };
        if stake <= cost {
            continue;
        }
        // (the carrier's straight way in; the first spot on it we touch it by its time there)
        // (a meeting further on than a couple of seconds' roll is no prediction)
        let far = d.min(SCAN_MAX);
        let mut s = 0.0;
        while s <= far {
            let pt = (epos.0 + ux * s, epos.1 + uy * s);
            let e_t = axis_time(s, e_along, p.accel, e_vm);
            let me_t = touch_time(pos.0, pos.1, vel.0, vel.1, pt.0, pt.1, p.accel, p.max_speed);
            let margin = e_t - me_t;
            if margin >= -0.05 {
                // (where we are when we touch it, and what our line there passes)
                let (mx, my) = (pt.0 - pos.0, pt.1 - pos.1);
                let md = hypot(mx, my);
                let reach = (md - r2).max(0.0);
                let tag = if md > 1e-6 { (pos.0 + mx / md * reach, pos.1 + my / md * reach) } else { pos };
                let (gate, wall) = line_scan(cx, mt, fl, pos, tag, 0.0);
                if !wall {
                    let (near, _) = line_scan(cx, mt, fl, pos, tag, GATE_NEAR);
                    if near.is_infinite() {
                        // (met well clear of every deadly gate: the usual chase)
                        return None;
                    }
                    // (a pop on the way before the touch stops nothing)
                    if gate >= reach - 0.15 {
                        let pm = if margin >= 0.15 { 0.85 } else if margin >= 0.0 { 0.6 } else { 0.4 };
                        if pm * stake > cost && out.is_none() {
                            out = Some(Sack { x: pt.0, y: pt.1 });
                        }
                    }
                }
            }
            s += 0.25;
        }
    }
    out
}
