//! The plays decide calls itself (W1's share of bot.ts's plays; W4 has the rest, bot_plays.rs): rollingBomb (3757) with
//! bombSnipe, freezeBomb, shock and slowmo, powerAction (3929), blastMateCost (6664), bombPlay and bombPick (4939),
//! puHunt (2287), puWay (2373), giveWay (4798) with laneRoute, and orbKind (room.ts). Statement for statement; one floor.
#![allow(clippy::too_many_arguments)]

use super::bot::{Bot, Ctx, Job, Skill, Target};
use super::bot_fns::{ball_fits, features_of, hazard_on_line, hyp2, pu, solid_at, throw_hits_spike};
use super::bot_think::{other_team, see_balls, seen_vel};
use super::consts::{PHYS, POWER, POWERUPS, TEAM_BLUE, TEAM_RED, TICK_RATE};
use super::jsnum::{self, hypot};
use super::map::route_down;
use super::moves::MOVES;
use super::powers::pu_worth;
use super::seen::place_vel;
use super::view::FeatType;
use super::w1_pending as pending;
use super::world::Room;

const ACT_BOMB: u32 = 1;
const ACT_DASH: u32 = 2;
const ACT_MINE: u32 = 4;
const ACT_BLINK: u32 = 5;
const ACT_OIL: u32 = 7;
const ACT_SHOCK: u32 = 9;
const ACT_SLOW: u32 = 12;
/// bot.ts:91 BOMB_SNIPE
const BS_FAR: f64 = 3.0;
const BS_LOOK: i64 = 15;
const BS_MATE: f64 = 2.2;
const BS_BACK: f64 = 6.0;
const BS_CATCH: i64 = 24;
/// bot.ts:185 PU_HUNT
const PH_REACH: f64 = 14.0;
const PH_CHASE: f64 = 10.0;
const PH_STAND: f64 = 6.0;
const PH_EARLY: f64 = 30.0;
const PH_LOSE: f64 = 2.0;
const PH_GRAB: f64 = 7.0;
/// bot.ts:173 PU_WAY.s
const PU_WAY_S: f64 = 0.35;

fn mode_of(room: &Room) -> &str {
    room.map.def["mode"].as_str().unwrap_or("ctf")
}
#[inline]
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// room.ts orbKind: what an orb that's up gives, as players may know it (nothing in a Mystery game; a rotating orb,
/// MapDef.puRotate, what it shows now: world.rs Room::rot_kind)
pub fn orb_kind(room: &Room, fi: usize) -> Option<&'static str> {
    let s = room.feat.get(fi).map_or(0, |f| f.s);
    if s == 0 || super::s2_rules::mystery(room) {
        return None;
    }
    match room.rot_kind(fi) {
        Some(k) => POWERUPS.get(k).copied(),
        None => POWERUPS.get((s - 1) as usize).copied(),
    }
}

/// bot.ts:3625 Bot.dirOf: the way in for launch index i, (dx+1)*3+(dy+1)
fn dir_of(i: i32) -> (f64, f64) {
    let (dx, dy) = ((i / 3 - 1) as f64, (i % 3 - 1) as f64);
    let l = or1(hypot(dx, dy));
    (dx / l, dy / l)
}

/// bot.ts LANES (one a room): each carrier's route home this tick (laneRoute)
#[derive(Default)]
pub struct Lanes {
    pub tick: i64,
    pub by: Vec<(u8, Vec<(f64, f64)>)>,
}
/// bot.ts:601 laneRoute: a carrier's next dozen cells home (on `home`'s field), once a tick a carrier
fn lane_route(cx: &mut Ctx, pi: usize, home: &[f32], q: (f64, f64)) -> Vec<(f64, f64)> {
    let room = cx.room;
    let c = &mut cx.books.lanes;
    if c.tick != room.tick {
        c.tick = room.tick;
        c.by.clear();
    }
    let id = room.players[pi].id;
    if let Some(r) = c.by.iter().find(|e| e.0 == id) {
        return r.1.clone();
    }
    let m = &room.map;
    let w = m.w as usize;
    let r: Vec<(f64, f64)> = route_down(m, home, q.0, q.1, 12).into_iter().map(|k| ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5)).collect();
    c.by.push((id, r.clone()));
    r
}

/// botTeam.ts Job as bombPick, puWay and giveWay compare it ('carry' only for puWay's carrier)
#[derive(Clone, Copy, PartialEq, Eq)]
enum JobOr {
    None,
    Carry,
    Job(Job),
}

/// bot.ts:6664 blastMateCost: what a blast at (x, y) costs our side (Infinity: never)
pub fn blast_mate_cost(cx: &mut Ctx, me: usize, x: f64, y: f64) -> f64 {
    blast_mate_cost_out(cx, me, x, y, PHYS.blast_radius)
}
/// blast_mate_cost for a blast out to `r` tiles: the Bomb item's (s2_items.rs, room items.rs ITEM_BOMB_RADIUS) since
/// bomb-reach-5 took the Rolling Bomb's to 5
pub fn blast_mate_cost_out(cx: &mut Ctx, me: usize, x: f64, y: f64, r: f64) -> f64 {
    let room = cx.room;
    let mp = &room.players[me];
    let Some(mb) = mp.body.as_ref() else { return 0.0 };
    let (imp, fl, tt) = (PHYS.blast_impulse, mb.floor, 0.45);
    let after = |cx: &mut Ctx, oi: usize| -> (f64, f64) {
        let o = &room.players[oi];
        let ob = o.body.as_ref().unwrap();
        let v = place_vel(cx, oi);
        let (dx, dy) = (ob.x - x, ob.y - y);
        let d = hypot(dx, dy);
        if d > r || d < 1e-3 || o.air_z > 0.0 || ob.pw.frozen > 0.0 || ob.floor != fl {
            return v;
        }
        let k = imp * (1.0 - d / r);
        (v.0 + (dx / d) * k, v.1 + (dy / d) * k)
    };
    let reach = 2.0 * PHYS.ball_radius;
    let mut cost = 0.0;
    for (oi, o) in room.players.iter().enumerate() {
        let Some(ob) = o.body.as_ref() else { continue };
        if oi == me || o.team != mp.team || !o.alive || o.air_z > 0.0 || ob.pw.frozen > 0.0 || ob.floor != fl {
            continue;
        }
        let (qx, qy) = (ob.x, ob.y);
        let d = hypot(qx - x, qy - y);
        if d > r || d < 1e-3 {
            continue;
        }
        let va = after(cx, oi);
        if hazard_on_line(room, qx, qy, va.0 * tt, va.1 * tt, o.team) {
            if o.carrying >= 0 {
                return f64::INFINITY;
            }
            cost += 3.0;
            continue;
        }
        if o.carrying < 0 {
            continue;
        }
        let v0 = place_vel(cx, oi);
        for (ei, e) in room.players.iter().enumerate() {
            let Some(eb) = e.body.as_ref() else { continue };
            if e.team == mp.team || (e.team as i64 != TEAM_RED && e.team as i64 != TEAM_BLUE) || !e.alive || e.air_z > 0.0 || eb.floor != fl {
                continue;
            }
            let (rx, ry) = (eb.x - qx, eb.y - qy);
            if rx * rx + ry * ry > 16.0 {
                continue;
            }
            let rr = (rx * rx + ry * ry).sqrt();
            let (ux, uy) = (rx / rr, ry / rr);
            let ev0 = place_vel(cx, ei);
            let eva = after(cx, ei);
            let close0 = (v0.0 - ev0.0) * ux + (v0.1 - ev0.1) * uy;
            let close1 = (va.0 - eva.0) * ux + (va.1 - eva.1) * uy;
            if close1 > close0 + 1.0 && close1 > 0.0 && (rr - reach) / close1 < tt {
                return f64::INFINITY;
            }
        }
    }
    cost
}

/// bombPick's answer: the bomb, the way in, and why
#[derive(Clone, Copy, Debug)]
pub struct BombPick {
    pub fi: usize,
    pub ux: f64,
    pub uy: f64,
    /// bots-bombs hit: straight at the bomb from where we are, no lining up (any touch sets it off)
    pub direct: bool,
}

impl Bot {
    /// bot.ts:3757 rollingBomb: press Space now (a Rolling Bomb, Freeze Bomb, Shock or Slow-mo worth setting off)
    pub fn rolling_bomb(&mut self, cx: &mut Ctx, me: usize, sk: &Skill) -> bool {
        let room = cx.room;
        let t = room.tick;
        let mp = &room.players[me];
        let Some(mb) = mp.body.as_ref() else { return false };
        let act = room.power_act(mp);
        if act == ACT_SHOCK {
            return self.shock(cx, me);
        }
        if act == ACT_SLOW {
            return self.slowmo(cx, me);
        }
        if act != ACT_BOMB {
            return false;
        }
        if mp.pu[pu::FREEZE] > t {
            return Bot::freeze_bomb(room, me);
        }
        if !(mp.pu[pu::BLAST] > t) || mp.carrying >= 0 || room.egg.is_some() {
            return false;
        }
        let m = &room.map;
        let pos = (mb.x, mb.y);
        let (r, imp) = (PHYS.blast_radius, PHYS.blast_impulse);
        let ctf = mode_of(room) == "ctf";
        let ot = other_team(mp.team);
        let theirs = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == ot);
        let cid = theirs.filter(|_| ctf).and_then(|f| room.carrier_of(f.i));
        let ours = cid.and_then(|id| room.player(id));
        let cp = ours.filter(|o| o.alive).and_then(|o| o.body.as_ref()).map(|b| (b.x, b.y));
        let grab_r = if sk.tactics >= 2 { 4.5 } else { 3.0 };
        let grabbing = theirs.is_some_and(|f| ctf && room.carrier_of(f.i).is_none() && hypot(f.cx - pos.0, f.cy - pos.1) < grab_r);
        let mates = blast_mate_cost(cx, me, pos.0, pos.1);
        if mates == f64::INFINITY {
            return false;
        }
        if MOVES.bombsnipe && sk.tactics >= 3 {
            if let Some(bs) = self.bomb_snipe(cx, me, pos) {
                return bs;
            }
        }
        let (mut value, mut any) = (0.0, 0);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || ob.floor != mb.floor {
                continue;
            }
            let (qx, qy) = (ob.x, ob.y);
            let (dx, dy) = (qx - pos.0, qy - pos.1);
            let d = hypot(dx, dy);
            if d > r - 0.4 || d < 1e-3 {
                continue;
            }
            any += 1;
            let k = imp * (1.0 - d / r);
            let ov = place_vel(cx, oi);
            let (vx, vy) = (ov.0 + (dx / d) * k, ov.1 + (dy / d) * k);
            if hazard_on_line(room, qx, qy, vx * 0.45, vy * 0.45, o.team) {
                value += if o.carrying >= 0 { 6.0 } else { 3.0 };
            } else if sk.tactics >= 2 && cp.is_some_and(|c| hypot(c.0 - qx, c.1 - qy) < 2.4 && hypot(c.0 - pos.0, c.1 - pos.1) < 3.5) {
                value += 2.5;
            } else if sk.tactics >= 2 && grabbing && theirs.is_some_and(|f| hypot(f.cx - qx, f.cy - qy) < 2.5) {
                value += 2.5;
            }
        }
        if sk.tactics >= 2 && any != 0 && mp.pu[pu::BLAST] - t < 30 {
            value += 2.5;
        }
        value - mates >= 2.5
    }

    /// bot.ts:3807 bombSnipe (Expert, a Rolling Bomb): Some(true) set it off now, Some(false) hold it, None: nothing to
    /// time on their carrier
    fn bomb_snipe(&mut self, cx: &mut Ctx, me: usize, pos: (f64, f64)) -> Option<bool> {
        let room = cx.room;
        let m = &room.map;
        let (r, imp) = (PHYS.blast_radius, PHYS.blast_impulse);
        let mp = &room.players[me];
        let mb = mp.body.as_ref().unwrap();
        let (fl, vel) = (mb.floor, (mb.vx, mb.vy));
        let mut e: Option<usize> = None;
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || o.carrying < 0 || !o.alive || o.air_z > 0.0 || ob.floor != fl || !room.can_see(me, oi) {
                continue;
            }
            if jsnum::pow2(ob.x - pos.0) + jsnum::pow2(ob.y - pos.1) < jsnum::pow2(r + BS_FAR) {
                e = Some(oi);
                break;
            }
        }
        let ei = e?;
        // (botCost.ts C_RACE books: read only by the budget, which is off)
        let ep = &room.players[ei];
        let eb = ep.body.as_ref().unwrap();
        let q0 = (eb.x, eb.y);
        let ev = place_vel(cx, ei);
        let (mut hx, mut hy) = (0.0, 0.0);
        if mode_of(room) == "ctf" {
            if let Some(home) = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == ep.team) {
                hx = home.cx - q0.0;
                hy = home.cy - q0.1;
            }
        } else {
            let zone = cx.data.field_to_zone(m, super::bot_fns::goal_zone_team(m, ep.team));
            let rt = zone.map(|z| route_down(m, &z, q0.0, q0.1, 4)).unwrap_or_default();
            if let Some(&k) = rt.last() {
                let w = m.w as usize;
                hx = (k % w) as f64 + 0.5 - q0.0;
                hy = (k / w) as f64 + 0.5 - q0.1;
            }
        }
        let hl = hypot(hx, hy);
        if hl > 1e-3 {
            hx /= hl;
            hy /= hl;
        }
        let mut mate_near = false;
        let run = room.phys.max_speed * 1.2;
        let reach = 2.0 * PHYS.ball_radius;
        let mut k = 0;
        while k <= BS_CATCH && !mate_near {
            let tt = k as f64 / 60.0;
            let (qx, qy) = (q0.0 + ev.0 * tt, q0.1 + ev.1 * tt);
            if (jsnum::pow2(qx - pos.0) + jsnum::pow2(qy - pos.1)).sqrt() - reach <= run * tt + 0.1 {
                mate_near = true;
            }
            k += 3;
        }
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if oi == me || o.team != mp.team || !o.alive || o.carrying >= 0 {
                continue;
            }
            if jsnum::pow2(ob.x - q0.0) + jsnum::pow2(ob.y - q0.1) < jsnum::pow2(BS_MATE) {
                mate_near = true;
                break;
            }
        }
        let e_team = ep.team;
        let value = |k: i64| -> f64 {
            let tt = k as f64 / 60.0;
            let (qx, qy, px, py) = (q0.0 + ev.0 * tt, q0.1 + ev.1 * tt, pos.0 + vel.0 * tt, pos.1 + vel.1 * tt);
            let (dx, dy) = (qx - px, qy - py);
            let d = (dx * dx + dy * dy).sqrt();
            if d > r - 0.4 || d < 1e-3 {
                return 0.0;
            }
            let (kick, nx, ny) = (imp * (1.0 - d / r), dx / d, dy / d);
            let (vx, vy) = (ev.0 + nx * kick, ev.1 + ny * kick);
            if hazard_on_line(room, qx, qy, vx * 0.45, vy * 0.45, e_team) {
                return 10.0;
            }
            if mate_near || hl < 1e-3 {
                return 0.0;
            }
            let back = -(nx * hx + ny * hy) * kick;
            if back >= BS_BACK {
                back / BS_BACK
            } else {
                0.0
            }
        };
        let now = value(1);
        let mut later: f64 = 0.0;
        let mut k = 3;
        while k <= BS_LOOK {
            later = jsnum::max(later, value(k));
            k += 2;
        }
        if now >= 1.0 && now >= later * 0.95 {
            return Some(true);
        }
        if later >= 1.0 && later > now {
            return Some(false);
        }
        None
    }

    /// bot.ts:3869 freezeBomb
    fn freeze_bomb(room: &Room, me: usize) -> bool {
        let mp = &room.players[me];
        if mp.carrying >= 0 || room.egg.is_some() {
            return false;
        }
        let mb = mp.body.as_ref().unwrap();
        let (mut n, mut carrier) = (0, false);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || ob.pw.frozen > 0.0 || !room.can_see(me, oi) || ob.floor != mb.floor {
                continue;
            }
            if hypot(ob.x - mb.x, ob.y - mb.y) > POWER.freeze_radius - 0.5 {
                continue;
            }
            n += 1;
            if o.carrying >= 0 {
                carrier = true;
            }
        }
        carrier || n >= 2
    }

    /// bot.ts:3885 shock
    fn shock(&mut self, cx: &mut Ctx, me: usize) -> bool {
        let room = cx.room;
        let mp = &room.players[me];
        if mp.carrying >= 0 || room.egg.is_some() || !(mp.pu[pu::SHOCK] > room.tick) {
            return false;
        }
        let mb = mp.body.as_ref().unwrap();
        let (pos, fl) = ((mb.x, mb.y), mb.floor);
        let ours: Vec<(f64, f64)> = room.players.iter().filter(|o| o.team == mp.team && o.alive && o.carrying >= 0).filter_map(|o| o.body.as_ref().map(|b| (b.x, b.y))).collect();
        let m = &room.map;
        let tf = if mode_of(room) == "ctf" { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == other_team(mp.team)) } else { None };
        let guard_stand = tf.filter(|f| room.carrier_of(f.i).is_none() && self.skill(room).tactics >= 2);
        let (mut n, mut carrier, mut chaser) = (0, false, false);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || ob.pw.stun > 20.0 || !room.can_see(me, oi) || ob.floor != fl {
                continue;
            }
            let q = (ob.x, ob.y);
            if hypot(q.0 - pos.0, q.1 - pos.1) > POWER.shock_radius - 0.5 {
                continue;
            }
            n += 1;
            if o.carrying >= 0 {
                carrier = true;
            }
            if ours.iter().any(|c| hypot(c.0 - q.0, c.1 - q.1) < 2.5) {
                chaser = true;
            }
            if let Some(gs) = guard_stand {
                if hypot(gs.cx - q.0, gs.cy - q.1) < 2.5 && hypot(gs.cx - pos.0, gs.cy - pos.1) < 4.5 {
                    chaser = true;
                }
            }
        }
        carrier || chaser || n >= 2
    }

    /// bot.ts:3907 slowmo
    fn slowmo(&mut self, cx: &mut Ctx, me: usize) -> bool {
        let room = cx.room;
        let mp = &room.players[me];
        let slow_i = super::consts::pu_index("slowmo").unwrap();
        if room.egg.is_some() || !(mp.pu[slow_i] > room.tick) {
            return false;
        }
        let mb = mp.body.as_ref().unwrap();
        let (pos, fl) = ((mb.x, mb.y), mb.floor);
        let ours: Vec<(f64, f64)> = room.players.iter().enumerate().filter(|(i, o)| o.team == mp.team && o.alive && o.carrying >= 0 && *i != me).filter_map(|(_, o)| o.body.as_ref().map(|b| (b.x, b.y))).collect();
        let (mut n, mut carrier, mut chaser) = (0, false, false);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || ob.pw.slow > 30.0 || !room.can_see(me, oi) || ob.floor != fl {
                continue;
            }
            let q = (ob.x, ob.y);
            let d = hypot(q.0 - pos.0, q.1 - pos.1);
            if d > POWER.slow_radius - 0.5 {
                continue;
            }
            n += 1;
            if o.carrying >= 0 {
                carrier = true;
            }
            if mp.carrying >= 0 && d < 3.0 {
                chaser = true;
            }
            if ours.iter().any(|c| hypot(c.0 - q.0, c.1 - q.1) < 2.5) {
                chaser = true;
            }
        }
        carrier || chaser || n >= 2
    }

    /// bot.ts:3929 powerAction: Dash, Blink, Mine and Oil (a fresh press: one think on, the next off)
    pub fn power_action(&mut self, cx: &mut Ctx, me: usize) -> bool {
        if self.pressed {
            self.pressed = false;
            return false;
        }
        let room = cx.room;
        let mp = &room.players[me];
        let act = if mp.body.is_some() { room.power_act(mp) } else { 0 };
        let drop = act == ACT_MINE || act == ACT_OIL;
        if act != ACT_DASH && act != ACT_BLINK && !drop {
            return false;
        }
        let mb = mp.body.as_ref().unwrap();
        let pos = (mb.x, mb.y);
        let (mut near, mut carrier_near) = (f64::INFINITY, f64::INFINITY);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || !room.can_see(me, oi) || ob.floor != mb.floor {
                continue;
            }
            let d = hypot(ob.x - pos.0, ob.y - pos.1);
            near = jsnum::min(near, d);
            if o.carrying >= 0 {
                carrier_near = jsnum::min(carrier_near, d);
            }
        }
        let go = if mp.carrying >= 0 {
            near < if drop { 4.0 } else { 2.6 }
        } else if !drop {
            carrier_near < 4.5 && carrier_near > 1.2
        } else {
            let m = &room.map;
            m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mp.team).is_some_and(|mine| hypot(mine.cx - pos.0, mine.cy - pos.1) < 2.5 && near < 7.0)
        };
        self.pressed = go;
        go
    }

    /// bot.ts:4939 bombPlay (bombuse): a map bomb on the way that does a job: roll through it (through)
    pub fn bomb_play(&mut self, cx: &mut Ctx, me: usize, goal: &Target) -> Option<Target> {
        let room = cx.room;
        let mp = &room.players[me];
        if self.bomb_was < 0 && (room.tick + mp.id as i64) % 4 != 0 {
            return None;
        }
        let Some(pick) = self.bomb_pick(cx, me, Some((goal.x, goal.y))) else {
            self.bomb_was = -1;
            return None;
        };
        if pick.fi as i32 != self.bomb_was {
            self.bomb_was = pick.fi as i32;
        }
        let f = &room.map.features[pick.fi];
        let mb = mp.body.as_ref().unwrap();
        if pick.direct {
            return Some(Target { x: f.cx + pick.ux * 1.5, y: f.cy + pick.uy * 1.5, direct: true, uid: cx.books.uid(), ..Target::default() });
        }
        Some(Bot::through(cx, (mb.x, mb.y), (mb.vx, mb.vy), (f.cx, f.cy), pick.ux, pick.uy))
    }

    /// bot.ts:4954 bombPick: the bomb (and the way in) whose blast does a job on the way to `goal`
    pub fn bomb_pick(&mut self, cx: &mut Ctx, me: usize, goal: Option<(f64, f64)>) -> Option<BombPick> {
        let room = cx.room;
        let m = &room.map;
        let mp = &room.players[me];
        let mb = mp.body.as_ref()?;
        if m.gravity != 0.0 || !mp.alive || mode_of(room) == "mini" || room.phase == super::world::Phase::Countdown {
            return None;
        }
        // (bots-bombs hit, Elite and Expert: a chaser or defender bombs the enemy carrier, bombs.rs)
        let hit_on = super::flags::bb(super::flags::BB_HIT) && self.skill(room).tactics >= 2;
        // (anyone not carrying with an enemy carrier within 8 tiles, whatever its job)
        let hunting = hit_on && mp.carrying < 0 && !self.holding(room, me) && room.players.iter().any(|o| {
            o.team != mp.team && o.alive && room.holds(o) && o.body.as_ref().is_some_and(|b| b.floor == mb.floor && hypot(b.x - mb.x, b.y - mb.y) < 8.0)
        });
        if !hunting && self.job.is_some_and(|j| matches!(j.job, Job::Chase | Job::Defend | Job::Anti | Job::Regrab | Job::Button)) {
            return None;
        }
        let goal = if hunting { None } else { goal };
        let bombs: Vec<usize> = features_of(m, &[FeatType::Bomb]).map(|f| f.i).collect();
        if bombs.is_empty() {
            return None;
        }
        let (fl, pos) = (mb.floor, (mb.x, mb.y));
        let near = bombs.iter().any(|&bi| {
            let f = &m.features[bi];
            f.layer.unwrap_or(0) == fl && room.feat[f.i].s != 0 && (f.cx - pos.0).abs() < 6.0 && (f.cy - pos.1).abs() < 6.0
        });
        if !near {
            return None;
        }
        see_balls(cx.books, room);
        let r = PHYS.bomb_radius;
        let carrying = self.holding(room, me);
        let (mut foes, mut mates): (Vec<usize>, Vec<usize>) = (vec![], vec![]);
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if oi == me || !o.alive || o.spare || ob.floor != fl {
                continue;
            }
            if o.team == mp.team {
                mates.push(oi);
            } else {
                foes.push(oi);
            }
        }
        if foes.is_empty() {
            return None;
        }
        let at = |cx: &mut Ctx, p: usize, tt: f64| -> (f64, f64) {
            let b = room.players[p].body.as_ref().unwrap();
            let v = seen_vel(see_balls(cx.books, room), room.players[p].id);
            (b.x + v.0 * tt, b.y + v.1 * tt)
        };
        let dist = |a: (f64, f64), b: (f64, f64)| hypot(a.0 - b.0, a.1 - b.1);
        let bpos = |p: usize| {
            let b = room.players[p].body.as_ref().unwrap();
            (b.x, b.y)
        };
        let mut why = false;
        let mut wanted: Vec<usize> = vec![];
        let mut home: Option<(f64, f64)> = None;
        let mine = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mp.team);
        let ctf = mode_of(room) == "ctf";
        if hunting {
            wanted = foes.iter().copied().filter(|&o| room.holds(&room.players[o]) && dist(bpos(o), pos) < 8.0 && dist(bpos(o), pos) > 2.0).collect();
            why = !wanted.is_empty();
        } else if carrying {
            if let (true, Some(mf)) = (ctf, mine) {
                home = Some((mf.cx, mf.cy));
            }
            wanted = foes.iter().copied().filter(|&o| dist(bpos(o), pos) < 3.0).collect();
            if !wanted.is_empty() {
                why = true;
            } else if let Some(h) = home.filter(|h| dist(pos, *h) < 8.0) {
                wanted = foes.iter().copied().filter(|&o| dist(bpos(o), h) < 2.5).collect();
                if !wanted.is_empty() {
                    why = true;
                }
            }
        } else {
            let c = mates.iter().copied().find(|&p| room.holds(&room.players[p]));
            if let Some(c) = c.filter(|&c| dist(bpos(c), pos) < 8.0) {
                let cq = bpos(c);
                wanted = foes.iter().copied().filter(|&o| dist(bpos(o), cq) < 3.0).collect();
                if !wanted.is_empty() {
                    why = true;
                }
            }
            if !why {
                let fl0 = if mode_of(room) == "nf" { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == 0) } else { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team != 0 && f.team != mp.team) };
                if let Some(f0) = fl0.filter(|f| room.carrier_of(f.i).is_none() && dist(pos, (f.cx, f.cy)) < 8.0) {
                    wanted = foes.iter().copied().filter(|&o| dist(bpos(o), (f0.cx, f0.cy)) < 2.5).collect();
                    if !wanted.is_empty() {
                        why = true;
                    }
                }
            }
        }
        if !why {
            return None;
        }
        let g = cx.data.grid(m);
        let tps = room.phys.max_speed;
        let (mut best, mut bs): (Option<BombPick>, f64) = (None, f64::INFINITY);
        for &bi in &bombs {
            let f = &m.features[bi];
            if f.layer.unwrap_or(0) != fl || room.feat[f.i].s == 0 {
                continue;
            }
            let d_me = hypot(f.cx - pos.0, f.cy - pos.1);
            if d_me > 6.0 {
                continue;
            }
            let tt = d_me / tps;
            let mut hit = false;
            for &o in &wanted {
                if dist(at(cx, o, tt), (f.cx, f.cy)) < r * 0.85 {
                    hit = true;
                    break;
                }
            }
            if !hit {
                continue;
            }
            if hunting {
                let ours: Vec<(f64, f64)> = mates.iter().map(|&p| bpos(p)).collect();
                let mut helps = false;
                for &o in &wanted {
                    let their = m.flags.iter().map(|&i| &m.features[i]).find(|f| ctf && f.team == room.players[o].team).map(|f| (f.cx, f.cy));
                    let ov = seen_vel(see_balls(cx.books, room), room.players[o].id);
                    // (once picked, kept while the carrier is in its blast: bomb_was)
                    if self.bomb_was == f.i as i32 || super::bombs::hit_helps(m, &g.spikes, f.cx, f.cy, at(cx, o, tt), ov, their, &ours) {
                        helps = true;
                    }
                }
                if !helps {
                    continue;
                }
                // (straight at it: the chaser's own throw back along its way in, clear of spikes)
                let (ux, uy) = ((f.cx - pos.0) / or1(d_me), (f.cy - pos.1) / or1(d_me));
                if d_me < 3.5 && d_me < bs && ball_fits(m, pos.0, pos.1, f.cx, f.cy) && !throw_hits_spike(m, &g.spikes, f.cx, f.cy, -ux, -uy) {
                    let mut bad = false;
                    for &p in &mates {
                        let q = at(cx, p, tt);
                        let d = dist(q, (f.cx, f.cy));
                        if d < r && (self.still_mate_of(cx, me, p, fl) || (d > 0.1 && throw_hits_spike(m, &g.spikes, q.0, q.1, (q.0 - f.cx) / d, (q.1 - f.cy) / d))) {
                            bad = true;
                        }
                    }
                    if !bad {
                        bs = d_me;
                        best = Some(BombPick { fi: f.i, ux, uy, direct: true });
                    }
                }
                continue;
            }
            let mut bad = false;
            for &p in &mates {
                let q = at(cx, p, tt);
                let d = dist(q, (f.cx, f.cy));
                if d >= r {
                    continue;
                }
                if self.still_mate_of(cx, me, p, fl) || (d > 0.1 && throw_hits_spike(m, &g.spikes, q.0, q.1, (q.0 - f.cx) / d, (q.1 - f.cy) / d)) {
                    bad = true;
                    break;
                }
            }
            if bad {
                continue;
            }
            for i in 0..9 {
                if i == 4 {
                    continue;
                }
                let u = dir_of(i);
                if !ball_fits(m, f.cx - u.0 * 2.2, f.cy - u.1 * 2.2, f.cx, f.cy) {
                    continue;
                }
                if throw_hits_spike(m, &g.spikes, f.cx, f.cy, -u.0, -u.1) {
                    continue;
                }
                if let Some(h) = home {
                    let (hx, hy) = (h.0 - f.cx, h.1 - f.cy);
                    let hl = or1(hypot(hx, hy));
                    if (-u.0 * hx - u.1 * hy) / hl < 0.5 {
                        continue;
                    }
                }
                let (ax, ay) = (f.cx - u.0 * 2.2, f.cy - u.1 * 2.2);
                let sc = hypot(ax - pos.0, ay - pos.1) + if u.0 != 0.0 && u.1 != 0.0 { 1.0 } else { 0.0 };
                if sc > 3.5 {
                    continue;
                }
                if let Some(gl0) = goal {
                    let (gx, gy) = (gl0.0 - f.cx, gl0.1 - f.cy);
                    let gl = hypot(gx, gy);
                    if hypot(ax - pos.0, ay - pos.1) + gl > hypot(gl0.0 - pos.0, gl0.1 - pos.1) + 2.0 {
                        continue;
                    }
                    if gl > 1.0 && (-u.0 * gx - u.1 * gy) / gl < 0.3 {
                        continue;
                    }
                }
                if sc < bs {
                    bs = sc;
                    best = Some(BombPick { fi: f.i, ux: u.0, uy: u.1, direct: false });
                }
            }
        }
        best
    }

    /// bot.ts:2287 puHunt: a bot with nothing urgent goes for a powerup orb (up, or back by the time it's there)
    pub fn pu_hunt(&mut self, cx: &mut Ctx, me: usize, _sk: &Skill) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let mp = &room.players[me];
        let mb = mp.body.as_ref()?;
        if mp.carrying >= 0 || self.holding(room, me) || m.gravity != 0.0 {
            return None;
        }
        let mode = mode_of(room);
        if mode != "ctf" && mode != "nf" {
            return None;
        }
        let orbs: Vec<usize> = features_of(m, &[FeatType::Powerup]).map(|f| f.i).collect();
        if orbs.is_empty() {
            return None;
        }
        let (t, pos, fl) = (room.tick, (mb.x, mb.y), mb.floor);
        for o in &room.players {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team != mp.team && o.alive && room.holds(o) && hyp2(ob.x - pos.0, ob.y - pos.1) < PH_CHASE {
                return None;
            }
        }
        let mine = if mode == "ctf" { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mp.team) } else { None };
        let mut keeper = false;
        if let Some(mf) = mine {
            let dm = hypot(pos.0 - mf.cx, pos.1 - mf.cy);
            keeper = !room.players.iter().enumerate().any(|(pi, p)| pi != me && p.team == mp.team && p.alive && p.carrying < 0 && p.body.as_ref().is_some_and(|b| hypot(b.x - mf.cx, b.y - mf.cy) < jsnum::max(8.0, dm)));
        }
        let defender = keeper;
        let their_stand = if mode == "ctf" { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team != 0 && f.team != mp.team) } else { None };
        let job = match (mine, their_stand) {
            (Some(mf), Some(ts)) => {
                if hypot(pos.0 - mf.cx, pos.1 - mf.cy) < hypot(pos.0 - ts.cx, pos.1 - ts.cy) {
                    Job::Defend
                } else {
                    Job::Attack
                }
            }
            _ => Job::Attack,
        };
        let tps = room.phys.max_speed * 1.15;
        let theirs = if mode == "ctf" { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team != 0 && f.team != mp.team) } else { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == 0) };
        if theirs.is_some_and(|f| room.carrier_of(f.i).is_none() && hypot(f.cx - pos.0, f.cy - pos.1) < PH_GRAB) {
            return None;
        }
        for (pi, p) in room.players.iter().enumerate() {
            if pi != me && p.team == mp.team && p.carrying >= 0 && p.alive && p.body.as_ref().is_some_and(|b| hypot(b.x - pos.0, b.y - pos.1) < 5.0) {
                return None;
            }
        }
        let our_c = room.players.iter().find(|p| p.team == mp.team && p.carrying >= 0 && p.alive && p.body.is_some()).map(|p| {
            let b = p.body.as_ref().unwrap();
            (b.x, b.y)
        });
        let free = |pi: usize| -> bool {
            let p = &room.players[pi];
            let Some(b) = p.body.as_ref() else { return false };
            if p.carrying >= 0 || !p.alive || p.spare || b.floor != fl {
                return false;
            }
            our_c.map_or(true, |c| hypot(b.x - c.0, b.y - c.1) > 5.0)
        };
        let (mut best, mut bs): (Option<Target>, f64) = (None, f64::INFINITY);
        for &fi in &orbs {
            let f = &m.features[fi];
            if f.layer.unwrap_or(0) != fl {
                continue;
            }
            let st = room.feat[f.i];
            let d = Bot::travel(cx, f, pos.0, pos.1, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
            if d > PH_REACH {
                continue;
            }
            let eta = (d / tps) * TICK_RATE as f64;
            let up = st.s != 0;
            if !up && (st.u == 0 || (st.u - t) as f64 > eta + PH_EARLY) {
                continue;
            }
            let kind = if up { orb_kind(room, f.i) } else { None };
            if let Some(k) = kind {
                if mp.pu[super::consts::pu_index(k).unwrap()] > t + 5 * TICK_RATE {
                    continue;
                }
            }
            let worth = kind.map_or(1.5, |k| pu_worth(Some(job), k));
            if worth < 1.0 {
                continue;
            }
            if d > PH_REACH * jsnum::min(1.0, 0.4 + worth * 0.25) {
                continue;
            }
            if let (true, Some(mf)) = (defender, mine) {
                let ds = hypot(f.cx - mf.cx, f.cy - mf.cy);
                if ds > PH_STAND && !room.players.iter().enumerate().any(|(pi, p)| pi != me && p.team == mp.team && p.alive && p.carrying < 0 && p.body.as_ref().is_some_and(|b| hypot(b.x - mf.cx, b.y - mf.cy) < 5.0)) {
                    continue;
                }
            }
            if pending::yields_orb(self, cx, me, f, d) {
                continue;
            }
            let mut mate_first = false;
            for (pi, p) in room.players.iter().enumerate() {
                if pi == me || p.team != mp.team || !free(pi) {
                    continue;
                }
                let q = p.body.as_ref().unwrap();
                if (q.x - f.cx).abs() > d + 1.0 || (q.y - f.cy).abs() > d + 1.0 {
                    continue;
                }
                let od = Bot::travel(cx, f, q.x, q.y, cx.room.players[me].body.as_ref().map_or(0, |b| b.floor) as i64);
                if od < d - 0.01 || ((od - d).abs() <= 0.01 && p.id < mp.id) {
                    mate_first = true;
                    break;
                }
            }
            if mate_first {
                continue;
            }
            let mut enemy_first = false;
            for o in &room.players {
                let Some(q) = o.body.as_ref() else { continue };
                if o.team == mp.team || !o.alive || o.spare || o.carrying >= 0 {
                    continue;
                }
                if (q.x - f.cx).abs() > d || (q.y - f.cy).abs() > d {
                    continue;
                }
                if Bot::travel(cx, f, q.x, q.y, q.floor as i64) < d - PH_LOSE {
                    enemy_first = true;
                    break;
                }
            }
            if enemy_first {
                continue;
            }
            let sc = d / worth;
            if sc < bs {
                bs = sc;
                best = Some(Target { x: f.cx, y: f.cy, slow: !up && d < 2.0, uid: cx.books.uid(), ..Target::default() });
            }
        }
        best
    }

    /// bot.ts:2373 puWay: an orb up within 3.5 tiles in a straight open line whose short detour is worth it to our job
    pub fn pu_way(&mut self, cx: &mut Ctx, me: usize, aim: &Target) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let mode = mode_of(room);
        let mp = &room.players[me];
        let mb = mp.body.as_ref()?;
        if m.gravity != 0.0 || (mode != "ctf" && mode != "nf") {
            return None;
        }
        let orbs: Vec<usize> = features_of(m, &[FeatType::Powerup]).map(|f| f.i).collect();
        if orbs.is_empty() {
            return None;
        }
        let (pos, fl, t) = ((mb.x, mb.y), mb.floor, room.tick);
        let tps = room.phys.max_speed;
        let carrying = self.holding(room, me);
        let job = if mp.carrying >= 0 { JobOr::Carry } else { self.job.map_or(JobOr::None, |j| JobOr::Job(j.job)) };
        if job == JobOr::Job(Job::Button) || job == JobOr::Job(Job::Regrab) {
            return None;
        }
        for &fi in &orbs {
            let f = &m.features[fi];
            if (f.cx - aim.x).abs() < 0.6 && (f.cy - aim.y).abs() < 0.6 {
                return None;
            }
        }
        let (mut best, mut bs): (Option<(f64, f64)>, f64) = (None, f64::INFINITY);
        for &fi in &orbs {
            let f = &m.features[fi];
            if f.layer.unwrap_or(0) != fl || room.feat[f.i].s == 0 {
                continue;
            }
            let (dx, dy) = (f.cx - pos.0, f.cy - pos.1);
            if dx.abs() > 3.5 || dy.abs() > 3.5 {
                continue;
            }
            let d = hypot(dx, dy);
            if d > 3.5 {
                continue;
            }
            let kind = orb_kind(room, f.i);
            if let Some(k) = kind {
                if mp.pu[super::consts::pu_index(k).unwrap()] > t + 3 * 60 {
                    continue;
                }
            }
            let worth = match kind {
                None => 1.5,
                Some(k) => match job {
                    JobOr::Carry => pu_worth(Some(Job::Carry), k),
                    JobOr::None => pu_worth(None, k),
                    JobOr::Job(j) => pu_worth(Some(j), k),
                },
            };
            if worth < 1.5 {
                continue;
            }
            let det = (d + hypot(aim.x - f.cx, aim.y - f.cy) - hypot(aim.x - pos.0, aim.y - pos.1)) / tps;
            if det > PU_WAY_S * worth {
                continue;
            }
            if !ball_fits(m, pos.0, pos.1, f.cx, f.cy) || !super::bot_fns::line_clear(room, mp.team, pos.0, pos.1, f.cx, f.cy, m.layer_view(fl as i64), None) {
                continue;
            }
            if pending::yields_orb(self, cx, me, f, d) {
                continue;
            }
            let mut nearer = false;
            for (oi, o) in room.players.iter().enumerate() {
                let Some(q) = o.body.as_ref() else { continue };
                if oi == me || !o.alive || o.spare || q.floor != fl {
                    continue;
                }
                let od = hypot(q.x - f.cx, q.y - f.cy);
                if od < d - if o.team == mp.team { 0.3 } else { -0.5 } {
                    nearer = true;
                    break;
                }
                if carrying && o.team != mp.team && hypot(q.x - pos.0, q.y - pos.1) < 4.0 + det * tps {
                    nearer = true;
                    break;
                }
            }
            if nearer {
                continue;
            }
            if det < bs {
                bs = det;
                best = Some((f.cx, f.cy));
            }
        }
        let best = best?;
        if job == JobOr::Job(Job::Defend) || job == JobOr::Job(Job::Anti) {
            let mine = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mp.team);
            if let Some(mf) = mine {
                if room.players.iter().any(|o| o.team != mp.team && o.alive && o.body.as_ref().is_some_and(|b| hypot(b.x - mf.cx, b.y - mf.cy) < 6.0)) {
                    return None;
                }
            }
        }
        if job == JobOr::Job(Job::Chase) {
            let e = room.players.iter().find(|o| o.team != mp.team && o.carrying >= 0 && o.alive && o.body.is_some());
            if let Some(e) = e {
                let theirs = if mode == "nf" { None } else { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == e.team) };
                let eb = e.body.as_ref().unwrap();
                if theirs.is_some_and(|tf| hypot(eb.x - tf.cx, eb.y - tf.cy) < 8.0) {
                    return None;
                }
            }
        }
        Some(Target { x: best.0, y: best.1, uid: cx.books.uid(), ..Target::default() })
    }

    /// bot.ts:4798 giveWay: our carrier's way home, and a teammate's line in to their carrier, kept clear
    pub fn give_way(&mut self, cx: &mut Ctx, me: usize, target: &Target) -> Target {
        let room = cx.room;
        let mp = &room.players[me];
        if mp.carrying >= 0 {
            return *target;
        }
        let m = &room.map;
        let mb = mp.body.as_ref().unwrap();
        let pos = (mb.x, mb.y);
        let job = self.job.map(|j| j.job);
        let g = cx.data.grid(m);
        struct Lane {
            from: (f64, f64),
            pts: Vec<(f64, f64)>,
            carrier: bool,
        }
        let mut lanes: Vec<Lane> = vec![];
        let nf = mode_of(room) == "nf";
        let mine = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == mp.team);
        let home = if nf {
            cx.data.field_to_zone(m, super::bot_fns::goal_zone_team(m, mp.team))
        } else {
            match mine {
                Some(mf) => cx.data.field_to(m, mf.cx, mf.cy, None),
                None => None,
            }
        };
        let e = {
            let f0 = if nf { m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == 0) } else { mine };
            let id = f0.and_then(|f| room.carrier_of(f.i));
            id.and_then(|id| room.pidx(id)).filter(|&pi| {
                let p = &room.players[pi];
                p.team != mp.team && p.alive && p.body.is_some()
            })
        };
        for (pi, p) in room.players.iter().enumerate() {
            let Some(q) = p.body.as_ref() else { continue };
            if pi == me || p.team != mp.team || !p.alive {
                continue;
            }
            let q = (q.x, q.y);
            if hypot(q.0 - pos.0, q.1 - pos.1) > 7.0 {
                continue;
            }
            if let (true, Some(h)) = (p.carrying >= 0, home.as_ref()) {
                let v = place_vel(cx, pi);
                let mut pts = lane_route(cx, pi, h, q);
                for i in 1..=4 {
                    pts.push((q.0 + v.0 * i as f64 * 0.25, q.1 + v.1 * i as f64 * 0.25));
                }
                lanes.push(Lane { from: q, pts, carrier: true });
            } else if let Some(ei) = e {
                if job != Some(Job::Chase) && cx.bot_of(p.id).is_some_and(|b| b.job.is_some_and(|j| j.job == Job::Chase)) {
                    let eb = room.players[ei].body.as_ref().unwrap();
                    let ep = (eb.x, eb.y);
                    let mut pts = vec![];
                    let l = hypot(ep.0 - q.0, ep.1 - q.1);
                    if l > 8.0 {
                        continue;
                    }
                    let mut s = 1.0;
                    while s < l {
                        pts.push((q.0 + ((ep.0 - q.0) * s) / l, q.1 + ((ep.1 - q.1) * s) / l));
                        s += 0.75;
                    }
                    lanes.push(Lane { from: q, pts, carrier: false });
                }
            }
        }
        if mode_of(room) == "ctf" {
            if let Some(mf) = mine.filter(|f| room.carrier_of(f.i).is_none()) {
                if let Some(off) = pending::off_cap_spot(self, cx, me, mf, target) {
                    return off;
                }
            }
        }
        if lanes.is_empty() {
            return *target;
        }
        if let Some(ei) = e {
            let eb = room.players[ei].body.as_ref().unwrap();
            if hypot(eb.x - pos.0, eb.y - pos.1) < 2.0 {
                return *target;
            }
        }
        for l in &lanes {
            let (mut hit, mut hd) = (-1i64, 1.15);
            for (i, p) in l.pts.iter().enumerate() {
                let d = hypot(p.0 - pos.0, p.1 - pos.1);
                if d < hd {
                    hd = d;
                    hit = i as i64;
                }
            }
            if hit < 0 {
                continue;
            }
            let hit = hit as usize;
            if l.carrier {
                let a = l.pts[(l.pts.len() - 1).min(2)];
                let (ax, ay) = (a.0 - l.from.0, a.1 - l.from.1);
                if (pos.0 - l.from.0) * ax + (pos.1 - l.from.1) * ay < 0.0 {
                    continue;
                }
            }
            let p = l.pts[hit];
            let q = l.pts[(l.pts.len() - 1).min(hit + 1)];
            let b = if hit > 0 { l.pts[hit - 1] } else { l.from };
            let (mut tx, mut ty) = (q.0 - b.0, q.1 - b.1);
            let tl = or1(hypot(tx, ty));
            tx /= tl;
            ty /= tl;
            let mut side = if (pos.0 - p.0) * -ty + (pos.1 - p.1) * tx >= 0.0 { 1.0 } else { -1.0 };
            if l.carrier {
                if let Some(ch) = nearest_foe(room, me, l.from) {
                    side = if (ch.0 - p.0) * -ty + (ch.1 - p.1) * tx >= 0.0 { 1.0 } else { -1.0 };
                }
            }
            for sg in [side, -side] {
                let (x, y) = (p.0 - ty * sg * 1.6, p.1 + tx * sg * 1.6);
                if solid_at(m, x, y) || !ball_fits(m, pos.0, pos.1, x, y) {
                    continue;
                }
                if g.spikes.iter().any(|&si| hypot(m.features[si].cx - x, m.features[si].cy - y) < 1.3) {
                    continue;
                }
                return Target { x, y, uid: cx.books.uid(), ..Target::default() };
            }
            if l.carrier {
                let mut k = (l.pts.len() - 1).min(hit + 4);
                while k > hit {
                    let a = l.pts[k];
                    if !solid_at(m, a.0, a.1) && ball_fits(m, pos.0, pos.1, a.0, a.1) && hypot(a.0 - l.from.0, a.1 - l.from.1) > hypot(pos.0 - l.from.0, pos.1 - l.from.1) {
                        return Target { x: a.0, y: a.1, uid: cx.books.uid(), ..Target::default() };
                    }
                    k -= 1;
                }
            }
        }
        *target
    }

    /// bot.ts:1402 stillMate for a player index (bombPick)
    fn still_mate_of(&self, cx: &mut Ctx, me: usize, pi: usize, fl: u8) -> bool {
        let room = cx.room;
        let (m, p) = (&room.players[me], &room.players[pi]);
        if pi == me || p.is_bot() || p.team != m.team || !p.alive || p.spare {
            return false;
        }
        let Some(pb) = p.body.as_ref() else { return false };
        if pb.floor != fl {
            return false;
        }
        let rest = see_balls(cx.books, room).rest_of(p.id).unwrap_or(-1_000_000_000);
        room.tick - rest <= TICK_RATE
    }
}


/// bot.ts:5052 nearestFoe: the enemy nearest a point (alive, on the field)
pub fn nearest_foe(room: &Room, me: usize, at: (f64, f64)) -> Option<(f64, f64)> {
    let mt = room.players[me].team;
    let (mut best, mut bd) = (None, f64::INFINITY);
    for o in &room.players {
        let Some(q) = o.body.as_ref() else { continue };
        if o.team == mt || !o.alive || o.spare {
            continue;
        }
        let d = hypot(q.x - at.0, q.y - at.1);
        if d < bd {
            bd = d;
            best = Some((q.x, q.y));
        }
    }
    best
}
