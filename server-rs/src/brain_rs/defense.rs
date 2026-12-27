use super::bot::{x3, Bot, Ctx, Job, Skill, Target};
use super::bot_fns::solid_at;
use super::bot_think::other_team;
use super::consts::pu_index;
use super::escape::touch_time;
use super::flags::BOT_FLAGS;
use super::jsnum::{hypot, max};
use super::map::{field_at, route_down};
use super::read::read_way;
use super::seen::place_vel;
use super::view::{FeatType, Feature, ParsedMap};
use super::w3_pending::search_spent;
use std::sync::atomic::{AtomicU8, Ordering};

/// the switches' bits
pub const DEF_CUT: u8 = 1;
pub const DEF_REGRAB: u8 = 2;
/// ladder-only variants for tuning (never on in a shipping build): no lane hold (meet it head-on), no presser split,
/// only when the carrier is 6+ tiles off
pub const DEF_NOHOLD: u8 = 4;
pub const DEF_NOSPLIT: u8 = 8;
pub const DEF_FAR: u8 = 16;
/// near the carrier (under 6 tiles), cut only when a chase from behind cannot catch it before it gets home
pub const DEF_LOST: u8 = 32;
/// regrab's two halves alone: both flags out (team.rs regrab_both_out), ours out (grab_with_ours_out)
pub const DEF_RG_BOTH: u8 = 64;
pub const DEF_RG_OUT: u8 = 128;
const DEF_DEFAULT: u8 = (if BOT_FLAGS.defcut { DEF_CUT } else { 0 }) | (if BOT_FLAGS.defregrab { DEF_REGRAB } else { 0 });
static DEF_ON: AtomicU8 = AtomicU8::new(DEF_DEFAULT);
/// is this defense switch on (BOT_FLAGS unless a ladder build set them for its own brain)
pub fn def_on(bit: u8) -> bool {
    DEF_ON.load(Ordering::Relaxed) & bit != 0
}
/// the ladder tools only (tb-rooms ladder, ladder-scene, brain-pipe; BOT_DEF=cut,regrab): a shipping build never calls it
pub fn set_def(s: &str) {
    let mut v = 0;
    for w in s.split(',') {
        match w.trim() {
            "cut" => v |= DEF_CUT,
            "regrab" => v |= DEF_REGRAB,
            "nohold" => v |= DEF_NOHOLD,
            "nosplit" => v |= DEF_NOSPLIT,
            "far" => v |= DEF_FAR,
            "lost" => v |= DEF_LOST,
            "rgboth" => v |= DEF_RG_BOTH,
            "rgout" => v |= DEF_RG_OUT,
            _ => {}
        }
    }
    DEF_ON.store(v, Ordering::Relaxed);
}

/// tuning: seconds to spare at the cut point (Expert, Elite), how far past the first point a choke may be (tiles),
/// how near the way counts as on it, the carrier's distance (tiles) or time to the point (s) at which we close, how
/// long a kept point lasts (ticks), the tiles a boost carries a ball at about three times rolling speed
const SPARE_X: f64 = 0.2;
const SPARE_E: f64 = 0.35;
const CHOKE_MORE: f64 = 6.0;
const LANE_NEAR: f64 = 2.0;
const CLOSE_D: f64 = 2.6;
const CLOSE_T: f64 = 0.35;
const KEEP_TICKS: i64 = 90;
const BOOST_RUN: f64 = 9.0;
/// nearer than this to the carrier: chase it straight (tiles)
const DIRECT: f64 = 1.8;
/// a lone chaser behind: this much more spare (s); a choke only when the first point is this far (tiles); the carrier's
/// speed toward us (tiles/s) that counts as coming on; the role mark of the one pressing from behind
const ALONE_MORE: f64 = 0.5;
const CHOKE_FAR: f64 = 5.0;
const COMING: f64 = 1.0;
const PRESS: u8 = 255;
/// lost: a chase that catches this much (s) before the carrier gets home is kept
const LOST_SPARE: f64 = 0.3;

fn flag_of(m: &ParsedMap, team: u8) -> Option<&Feature> {
    m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == team)
}
fn at_of(cx: &Ctx, i: usize) -> Option<(f64, f64, u8)> {
    let p = &cx.room.players[i];
    p.body.as_ref().filter(|_| p.alive).map(|b| (b.x, b.y, b.floor))
}
fn clear(m: &ParsedMap, a: (f64, f64), b: (f64, f64)) -> bool {
    let d = hypot(b.0 - a.0, b.1 - a.1);
    let n = (d / 0.25).ceil().max(1.0) as i32;
    (1..n).all(|i| {
        let f = i as f64 / n as f64;
        !solid_at(m, a.0 + (b.0 - a.0) * f, a.1 + (b.1 - a.1) * f)
    })
}
fn tgt(cx: &mut Ctx, x: f64, y: f64, slow: bool) -> Target {
    Target { x, y, slow, uid: cx.books.uid(), ..Target::default() }
}

/// a lane: points on the carrier's way home and the seconds it takes to reach each
struct Lane {
    p: Vec<(f64, f64, f64)>,
}

impl Bot {
    /// defcut: where a chaser goes instead of trailing their carrier `e`; None: the old chase (pressing from behind, too
    /// close, or no point reached first)
    pub fn def_chase(&mut self, cx: &mut Ctx, me: usize, sk: &Skill, e: usize) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        if m.gravity != 0.0 || sk.tactics < 2 {
            return None;
        }
        let mt = room.players[me].team;
        let (my, ep) = (at_of(cx, me)?, at_of(cx, e)?);
        if my.2 != ep.2 || hypot(my.0 - ep.0, my.1 - ep.1) < if def_on(DEF_FAR) { 6.0 } else { DIRECT } {
            self.def_at = None;
            return None;
        }
        let theirs = flag_of(m, other_team(mt))?;
        let dt = cx.data.field_to(m, theirs.cx, theirs.cy, None)?;
        let dh = |q: (f64, f64, u8)| field_at(m, Some(&dt[..]), q.0, q.1, theirs.cx, theirs.cy, q.2 as i64);
        let e_home = dh(ep);
        /* who presses: of the chasers behind the carrier (no nearer its home than it), the nearest to it; the rest cut,
        the deepest first; Elite has one lane, a second cutter guards the stand */
        let chasers: Vec<usize> = {
            let plan = cx.books.w4.plans.iter().find(|p| p.0 == mt).map(|p| &p.1);
            (0..room.players.len())
                .filter(|&i| room.players[i].team == mt && at_of(cx, i).is_some() && plan.and_then(|pl| pl.jobs.get(room.players[i].id)).is_some_and(|a| a.job == Job::Chase))
                .collect()
        };
        let mut lane_i = 0usize;
        if chasers.len() >= 2 && !def_on(DEF_NOSPLIT) {
            let was_p = self.def_at.is_some_and(|d| d.3 == PRESS && room.tick - d.2 <= KEEP_TICKS);
            let ed = |i: usize| at_of(cx, i).map_or(99.0, |q| hypot(q.0 - ep.0, q.1 - ep.1)) - if i == me && was_p { 1.5 } else { 0.0 };
            let presser = chasers.iter().copied().filter(|&i| at_of(cx, i).is_some_and(|q| dh(q) >= e_home - 0.5)).min_by(|&a, &b| ed(a).total_cmp(&ed(b)).then(a.cmp(&b)));
            if presser == Some(me) {
                self.def_at = Some((ep.0, ep.1, room.tick, PRESS));
                return None;
            }
            let mut cutters: Vec<usize> = chasers.iter().copied().filter(|&i| Some(i) != presser).collect();
            cutters.sort_by(|&a, &b| at_of(cx, a).map_or(99.0, dh).total_cmp(&at_of(cx, b).map_or(99.0, dh)).then(a.cmp(&b)));
            lane_i = cutters.iter().position(|&i| i == me).unwrap_or(0);
        }
        /* the lanes */
        let ev = place_vel(cx, e);
        let es = max(room.phys.max_speed * 0.9, hypot(ev.0, ev.1));
        if def_on(DEF_LOST) {
            /* (team.rs carrier_roles' catch time from behind against its time home) */
            let e_d = hypot(my.0 - ep.0, my.1 - ep.1);
            let s = room.phys.max_speed * 1.15;
            let tail = if e_d < 1.5 { e_d / s } else { e_d / max(1.0, s - es * 0.6) };
            if e_d < 6.0 && tail + LOST_SPARE < e_home / es {
                return None;
            }
        }
        let w = m.w as usize;
        let pads: Vec<(f64, f64)> = if x3(sk) {
            m.features.iter().filter(|f| f.kind == FeatType::Boost && room.feat[f.i].s != 0 && (f.team == 0 || f.team != mt)).map(|f| (f.cx, f.cy)).collect()
        } else {
            vec![]
        };
        let plain = {
            let (mut walked_t, mut px, mut py, mut boost) = (0.0, ep.0, ep.1, 0.0f64);
            let mut p = Vec::new();
            for k in route_down(m, &dt[..], ep.0, ep.1, 90) {
                let (x, y) = ((k % w) as f64 + 0.5, (k / w) as f64 + 0.5);
                let seg = hypot(x - px, y - py);
                walked_t += if boost > 0.0 { seg / (es * 3.0) } else { seg / es };
                boost = (boost - seg).max(0.0);
                if pads.iter().any(|q| hypot(q.0 - x, q.1 - y) < 0.8) {
                    boost = BOOST_RUN;
                }
                px = x;
                py = y;
                p.push((x, y, walked_t));
            }
            Lane { p }
        };
        let read = if x3(sk) && BOT_FLAGS.readroute && room.can_see(me, e) {
            let mut make = || -> Box<dyn super::read::Planner> { Box::new(Bot::new(super::world::Level::Expert)) };
            let mut spent = |cx: &mut Ctx, t: i64| search_spent(cx, t);
            read_way(cx, e, &mut make, &mut spent).map(|rw| Lane { p: (0..rw.n).map(|i| (rw.x[i] as f64, rw.y[i] as f64, rw.t[i] as f64)).collect() })
        } else {
            None
        };
        let (first, second) = match read {
            Some(r) if !r.p.is_empty() => {
                let differs = plain.p.iter().any(|a| r.p.iter().all(|b| hypot(a.0 - b.0, a.1 - b.1) > 3.0));
                (r, if differs { Some(plain) } else { None })
            }
            _ => (plain, None),
        };
        let lane = match lane_i {
            0 => Some(&first),
            1 if x3(sk) => second.as_ref(),
            _ => None,
        };
        /* a lone chaser behind the carrier cuts only with time to spare: else pressing is better */
        let alone_behind = chasers.len() < 2 && dh(my) >= e_home - 0.5;
        let spare = if x3(sk) { SPARE_X } else { SPARE_E } + if alone_behind { ALONE_MORE } else { 0.0 };
        let pl = &room.players[me];
        let b = pl.body.as_ref().unwrap();
        let (pos, vel) = ((b.x, b.y), (b.vx, b.vy));
        let a = if pl.pu[pu_index("grip").expect("powerup")] > room.tick { room.phys.grip_accel } else { room.phys.accel };
        let my_home = dh(my);
        let reach = |x: f64, y: f64, tc: f64| -> bool {
            let dd = hypot(x - pos.0, y - pos.1);
            let lb = max(dd, (my_home - field_at(m, Some(&dt[..]), x, y, theirs.cx, theirs.cy, my.2 as i64)).abs());
            let t = max(touch_time(pos.0, pos.1, vel.0, vel.1, x, y, a, room.phys.max_speed), lb / room.phys.max_speed);
            /* (not a point we would reach only through the carrier: that is a chase) */
            let through = {
                let (ux, uy) = (x - pos.0, y - pos.1);
                let l2 = ux * ux + uy * uy;
                let f = if l2 > 1e-6 { (((ep.0 - pos.0) * ux + (ep.1 - pos.1) * uy) / l2).clamp(0.0, 1.0) } else { 0.0 };
                f > 0.05 && f < 0.95 && hypot(pos.0 + ux * f - ep.0, pos.1 + uy * f - ep.1) < 1.5
            };
            !through && t + spare <= tc && (dd <= 2.0 || t * 1.35 + spare <= tc || clear(m, pos, (x, y)))
        };
        /* already between the carrier and its home, on our lane: hold the lane facing it, close when it commits (near,
        due, or not coming on: then press it from the front) */
        let e_d = hypot(pos.0 - ep.0, pos.1 - ep.1);
        let my_lane = lane.unwrap_or(&first);
        let near = my_lane.p.iter().enumerate().map(|(i, q)| (i, hypot(q.0 - pos.0, q.1 - pos.1))).min_by(|a, b| a.1.total_cmp(&b.1));
        if let Some((j, dj)) = near {
            if my_home + 0.5 < e_home && dj < LANE_NEAR {
                self.def_at = Some((pos.0, pos.1, room.tick, lane_i as u8));
                let coming = {
                    let (dx, dy) = (pos.0 - ep.0, pos.1 - ep.1);
                    (ev.0 * dx + ev.1 * dy) / max(0.1, hypot(dx, dy)) > COMING
                };
                if e_d < CLOSE_D || !coming || my_lane.p[j].2 < CLOSE_T || def_on(DEF_NOHOLD) {
                    return Some(self.predict(cx, me, e, sk));
                }
                let q = my_lane.p[j.saturating_sub(1)];
                return Some(tgt(cx, q.0, q.1, true));
            }
        }
        let mut pick: Option<(f64, f64, f64)> = None;
        if let Some(l) = lane {
            /* the earliest point we reach first, thought again each time (it comes toward the carrier as we near the
            way: a head-on meeting); far from it, Expert takes a choke a little further on */
            {
                let ch = if x3(sk) { Some(super::powers::chokes(cx)) } else { None };
                let mut walked = 0.0;
                let mut prev = (ep.0, ep.1);
                let mut first_at: Option<(usize, f64)> = None;
                for (i, q) in l.p.iter().enumerate() {
                    walked += hypot(q.0 - prev.0, q.1 - prev.1);
                    prev = (q.0, q.1);
                    if walked < 1.5 || !reach(q.0, q.1, q.2) {
                        continue;
                    }
                    if first_at.is_none() {
                        first_at = Some((i, walked));
                        pick = Some(*q);
                        if ch.is_none() || hypot(q.0 - pos.0, q.1 - pos.1) < CHOKE_FAR {
                            break;
                        }
                    }
                    let (i0, w0) = first_at.unwrap();
                    if walked - w0 > CHOKE_MORE {
                        break;
                    }
                    let k = (q.1.floor() as i64 * m.w as i64 + q.0.floor() as i64) as usize;
                    if i > i0 && ch.as_ref().is_some_and(|c| c.get(k).is_some_and(|&v| v != 0)) {
                        pick = Some(*q);
                        break;
                    }
                }
            }
        }
        /* no point first on our lane: the stand they cap on, if we are there first */
        if pick.is_none() {
            if let Some(q) = first.p.iter().copied().find(|q| dt[(q.1.floor() as i64 * m.w as i64 + q.0.floor() as i64) as usize] as f64 <= 2.5) {
                if reach(q.0, q.1, q.2) {
                    pick = Some(q);
                }
            }
        }
        let Some((x, y, _)) = pick else {
            self.def_at = None;
            return None;
        };
        self.def_at = Some((x, y, room.tick, lane_i as u8));
        Some(tgt(cx, x, y, false))
    }
}
