//! botHop.ts: bots on Jumping maps hop when the way ahead is about to cross something a jump clears and the landing is
//! safe; Elite and Expert carriers also hop over a chaser about to tag them. (Crumbling floors, shared/traps.ts, are
//! not here: world.rs plays() refuses maps with the hazards pack, where trapsOf(map) is not null.)
use super::seen::place_vel;
use super::bot::Ctx;
use super::consts::{DT, KEY_ACTION, KEY_JUMP, PHYS};
use super::jsnum::{hypot, max, min};
use super::view::FeatType;
use super::w3shared::{tile, by_cell_at, hop_on, is_diag_char, is_solid_char, rule, LOW_WALL};
use super::world::Room;
use std::f64::consts::SQRT_2;

/// botHop.ts:234 HOP_OFF (tests only)
pub const HOP_OFF_DODGE: bool = false;
const LOOK: f64 = 0.22;
const CLEAR: f64 = 0.1;
const REACT: f64 = 0.12;

/// botHop.ts:240 airSecs: a hop's time in the air (shared/air.ts hopLift: HOP.lift 6 times the square root of the
/// jumpHeight rule's share, held to 0.5..3)
fn air_secs(room: &Room) -> f64 {
    // (the copy is a private room: the host's rules)
    let jh = rule(room, "jumpHeight", 100.0);
    let lift = 6.0 * max(0.5, min(3.0, jh / 100.0)).sqrt();
    (lift * 2.0) / PHYS.air_gravity
}

/// botHop.ts:244 cellDanger: is this tile something a hop should clear (Some(true)), plain floor (Some(false)), or a
/// wall nothing clears (None)
fn cell_danger(room: &Room, x: f64, y: f64) -> Option<bool> {
    let m = &room.map;
    let (cx, cy) = (x.floor(), y.floor());
    let c = tile(m, cx as i64, cy as i64);
    if c.is_none() || is_solid_char(c) || is_diag_char(c) {
        return None;
    }
    if c == Some(LOW_WALL) {
        return Some(true);
    }
    for &i in by_cell_at(m, (cy * m.w as f64 + cx) as i64) {
        let f = &m.features[i];
        if (f.kind == FeatType::Spike || f.hole) && hypot(f.cx - x, f.cy - y) < 0.9 {
            return Some(true);
        }
    }
    Some(false)
}

/// botHop.ts:262 cracked (no crumbling floors here: never)
fn cracked(_room: &Room, _x: f64, _y: f64) -> bool {
    false
}

/// botHop.ts:269 hopKeys (tactics: me.bot.skill(room).tactics)
pub fn hop_keys(cx: &mut Ctx, me: usize, keys: i64, tactics: f64) -> i64 {
    let room = cx.room;
    let pl = &room.players[me];
    let Some(b) = pl.body.as_ref() else { return keys };
    if !hop_on(room) || !pl.alive {
        return keys;
    }
    // (a mode whose bots plan their own hops: none in flag games)
    let mut keys = keys;
    if b.pw.act == 0 {
        keys &= !KEY_ACTION;
    }
    keys &= !KEY_JUMP;
    if pl.air_z > 0.0 || b.pw.dash_cd > 0.0 {
        return keys;
    }
    let last = cx.books.w3.hops.iter().find(|h| h.0 == pl.id).map(|h| h.1).unwrap_or(-1_000_000_000);
    if room.tick - last < 2 {
        return keys;
    }
    let (q, v) = ((b.x, b.y), (b.vx, b.vy));
    if dodge_hop(cx, me, q, v, tactics) {
        press(cx, me);
        return keys | KEY_JUMP;
    }
    let sp = hypot(v.0, v.1);
    if sp < 1.2 {
        return keys;
    }
    let mut risk = false;
    for t in [0.12, 0.2, 0.28, 0.36] {
        match cell_danger(room, q.0 + v.0 * t, q.1 + v.1 * t) {
            None => return keys,
            Some(true) => risk = true,
            _ => {}
        }
    }
    if !risk {
        return keys;
    }
    let (ux, uy) = (v.0 / sp, v.1 / sp);
    for land in [air_secs(room) - DT * 5.0, air_secs(room) + DT * 2.0] {
        let (lx, ly) = (q.0 + v.0 * land, q.1 + v.1 * land);
        for (ox, oy) in [(0.0, 0.0), (ux * 0.45, uy * 0.45), (-uy * 0.45, ux * 0.45), (uy * 0.45, -ux * 0.45)] {
            if cell_danger(room, lx + ox, ly + oy) != Some(false) || cracked(room, lx + ox, ly + oy) {
                return keys;
            }
        }
    }
    press(cx, me);
    keys | KEY_JUMP
}

fn press(cx: &mut Ctx, me: usize) {
    let (id, t) = (cx.room.players[me].id, cx.room.tick);
    match cx.books.w3.hops.iter_mut().find(|h| h.0 == id) {
        Some(h) => h.1 = t,
        None => cx.books.w3.hops.push((id, t)),
    }
}

/// botHop.ts:314 dodgeHop
fn dodge_hop(cx: &mut Ctx, me: usize, q: (f64, f64), v: (f64, f64), tactics: f64) -> bool {
    let room = cx.room;
    let pl = &room.players[me];
    if HOP_OFF_DODGE || pl.carrying < 0 || tactics < 2.0 {
        return false;
    }
    let p = &room.phys;
    let mut threat = false;
    for (oi, o) in room.players.iter().enumerate() {
        let Some(ob) = o.body.as_ref() else { continue };
        if oi == me || !o.alive || o.team == pl.team || o.team == 0 || o.air_z > 0.0 {
            continue;
        }
        let u = place_vel(cx, oi);
        let (dx, dy, rvx, rvy) = (ob.x - q.0, ob.y - q.1, u.0 - v.0, u.1 - v.1);
        let reach = PHYS.ball_radius * 2.0 + 0.05;
        let closing = -(dx * rvx + dy * rvy);
        if closing <= 0.0 && dx * dx + dy * dy > reach * reach {
            continue;
        }
        let (a, bb, c) = (rvx * rvx + rvy * rvy, 2.0 * (dx * rvx + dy * rvy), dx * dx + dy * dy - reach * reach);
        let disc = bb * bb - 4.0 * a * c;
        let t = if c <= 0.0 { 0.0 } else if a > 1e-6 && disc >= 0.0 { (-bb - disc.sqrt()) / (2.0 * a) } else { f64::INFINITY };
        if t < 0.0 || t > LOOK {
            continue;
        }
        threat = true;
        break;
    }
    if !threat {
        return false;
    }
    let land = air_secs(room) - DT * 2.0;
    for f in [0.25, 0.5, 0.75] {
        if cell_danger(room, q.0 + v.0 * land * f, q.1 + v.1 * land * f).is_none() {
            return false;
        }
    }
    let (lx, ly) = (q.0 + v.0 * land, q.1 + v.1 * land);
    let sp = hypot(v.0, v.1);
    let (ux, uy) = if sp > 0.3 { (v.0 / sp, v.1 / sp) } else { (1.0, 0.0) };
    for (ox, oy) in [(0.0, 0.0), (ux * 0.45, uy * 0.45), (-ux * 0.45, -uy * 0.45), (-uy * 0.45, ux * 0.45), (uy * 0.45, -ux * 0.45)] {
        if cell_danger(room, lx + ox, ly + oy) != Some(false) || cracked(room, lx + ox, ly + oy) {
            return false;
        }
    }
    for (oi, o) in room.players.iter().enumerate() {
        let Some(ob) = o.body.as_ref() else { continue };
        if oi == me || !o.alive || o.team == pl.team || o.team == 0 {
            continue;
        }
        let u = place_vel(cx, oi);
        let (mut ccx, mut ccy) = (ob.x + u.0 * land, ob.y + u.1 * land);
        let (tx, ty) = (lx - ccx, ly - ccy);
        let td0 = hypot(tx, ty);
        let td = if td0 == 0.0 || td0.is_nan() { 1.0 } else { td0 };
        let turn = max(0.0, land - REACT);
        let pull = min(td, 0.5 * p.accel * SQRT_2 * turn * turn);
        ccx += (tx / td) * pull;
        ccy += (ty / td) * pull;
        if hypot(lx - ccx, ly - ccy) < PHYS.ball_radius * 2.0 + CLEAR {
            return false;
        }
    }
    true
}
