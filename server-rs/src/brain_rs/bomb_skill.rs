use super::bot::{Bot, Ctx, Target};
use super::bot_fns::{ball_fits, hazard_on_line, solid_at, spikes_near};
use super::consts::PHYS;
use super::jsnum::hypot;
use super::view::{FeatType, ParsedMap};
use super::world::{Phase, Room};

/// the planned contact distance (the trigger is 0.84 centre to centre; a ball moves 0.1 a tick)
const R: f64 = 0.8;
/// seconds a throw must save over rolling to be taken, and to be kept once taken
const ENTER: f64 = 0.5;
const KEEP: f64 = 0.15;
/// bombs looked at: within this many tiles
const REACH: f64 = 8.0;
/// throw directions tried
const WAYS: usize = 24;

/// BBS_TRACE=1 (ladder runs): each throw picked, on stderr
fn trace() -> bool {
    static T: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *T.get_or_init(|| std::env::var("BBS_TRACE").as_deref() == Ok("1"))
}

/// what a bot keeps between thinks (Bot.bomb_skill)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SkillMem {
    /// the bomb and throw way picked, since when, and whether we were in line (one leg)
    pub aim: Option<usize>,
    pub g: (f64, f64),
    pub since: i64,
    pub lined: bool,
    /// a bomb given up on (no touch in GIVE_UP ticks) and until when
    pub ban: Option<(usize, i64)>,
}
/// ticks a plan may go without its touch, then the bomb is left alone for BAN ticks
const GIVE_UP: i64 = 180;
const BAN: i64 = 240;
/// the way in must meet the bomb this head on (t.n) to start a straight run in, and to keep one
const IN_START: f64 = -0.45;
const IN_KEEP: f64 = -0.25;

struct Throw {
    t: f64,
    g: (f64, f64),
    c: (f64, f64),
    tdir: (f64, f64),
    stage: Option<(f64, f64)>,
}

/// the contact normal sending a ball that arrives with speed v off along g (unit), for a kick k
fn normal_for(v: (f64, f64), g: (f64, f64), k: f64) -> (f64, f64) {
    let vg = v.0 * g.0 + v.1 * g.1;
    let disc = (k * k - (v.0 * v.0 + v.1 * v.1) + vg * vg).max(0.0);
    let lam = vg + disc.sqrt();
    ((lam * g.0 - v.0) / k, (lam * g.1 - v.1) / k)
}

fn unit(x: f64, y: f64) -> (f64, f64) {
    let l = hypot(x, y);
    if l < 1e-9 {
        (0.0, 0.0)
    } else {
        (x / l, y / l)
    }
}

/// where a ball at p moving v first comes within r of b, as the unit line from b, within `secs`
fn entry(p: (f64, f64), v: (f64, f64), b: (f64, f64), r: f64, secs: f64) -> Option<(f64, f64)> {
    let (ex, ey) = (p.0 - b.0, p.1 - b.1);
    let vv = v.0 * v.0 + v.1 * v.1;
    if vv < 1e-6 {
        return None;
    }
    let bq = ex * v.0 + ey * v.1;
    let disc = bq * bq - vv * (ex * ex + ey * ey - r * r);
    if disc < 0.0 {
        return None;
    }
    let te = (-bq - disc.sqrt()) / vv;
    if !(0.0..=secs).contains(&te) {
        return None;
    }
    Some(unit(ex + v.0 * te, ey + v.1 * te))
}

fn way_at(m: &ParsedMap, way: &[f32], x: f64, y: f64) -> f64 {
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    if cx < 0 || cy < 0 || cx >= m.w as i64 || cy >= m.h as i64 {
        return f64::INFINITY;
    }
    way[(cy * m.w as i64 + cx) as usize] as f64
}

/// the way's first heading from (x, y): toward the neighbour cell nearest the goal
fn heading(m: &ParsedMap, way: &[f32], x: f64, y: f64) -> (f64, f64) {
    let (mut best, mut h) = (way_at(m, way, x, y), (0.0, 0.0));
    for (dx, dy) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0), (1.0, 1.0), (1.0, -1.0), (-1.0, 1.0), (-1.0, -1.0)] {
        let w = way_at(m, way, x + dx, y + dy);
        if w < best {
            (best, h) = (w, unit(dx, dy));
        }
    }
    h
}

/// seconds lost turning speed v into full speed along h (accel a): the shortfall along h and the speed across it,
/// each made up at half the rate
fn loss(v: (f64, f64), h: (f64, f64), ms: f64, a: f64) -> f64 {
    let along = v.0 * h.0 + v.1 * h.1;
    let across = hypot(v.0 - along * h.0, v.1 - along * h.1);
    ((ms - along).max(0.0) + across) / (2.0 * a)
}

/// a ball thrown from c along g at v0: seconds until it is at the goal (through it, or from where the flight ends,
/// rolling on), None when the flight is deadly or useless. Straight, slowed by damping (speed falls by damping a tile),
/// off walls (wall_restitution, up to two bounces), checked for spikes in a cone that widens about 10 degrees, closed
/// gates, other live bombs and (carrying) enemy balls.
#[allow(clippy::too_many_arguments)]
fn fly(room: &Room, spikes: &[usize], fi: usize, c: (f64, f64), g: (f64, f64), v0: f64, carrier: bool, team: u8, way: &[f32], goal: (f64, f64), safe_only: bool) -> Option<f64> {
    let m = &room.map;
    let (damp, ms, rb, e) = (PHYS.damping, room.phys.max_speed, PHYS.ball_radius, PHYS.wall_restitution);
    let kill = rb + PHYS.spike_outer + 0.3;
    let mut near = Vec::new();
    let (mut p, mut v, mut tau, mut s, mut bounces, mut seg) = (c, (g.0 * v0, g.1 * v0), 0.0f64, 0.0f64, 0, c);
    let ds = 0.3;
    loop {
        let sp = hypot(v.0, v.1);
        if sp < ms + 1.0 || s > 40.0 {
            break;
        }
        let u = (v.0 / sp, v.1 / sp);
        let (x, y) = (p.0 + u.0 * ds, p.1 + u.1 * ds);
        let (px, py) = (-u.1 * rb * 0.9, u.0 * rb * 0.9);
        if solid_at(m, x + u.0 * rb, y + u.1 * rb) || solid_at(m, x + px, y + py) || solid_at(m, x - px, y - py) {
            if hazard_on_line(room, seg.0, seg.1, p.0 - seg.0, p.1 - seg.1, team) {
                return None;
            }
            bounces += 1;
            if bounces > 2 {
                break;
            }
            // (off the wall: the side that is solid turns back)
            let fx = solid_at(m, p.0 + u.0 * (rb + ds), p.1);
            let fy = solid_at(m, p.0, p.1 + u.1 * (rb + ds));
            // (a corner or a slanted wall: the bounce is anyone's guess; the flight ends, clear of spikes round it)
            if fx == fy {
                spikes_near(m, spikes, p.0, p.1, 3.0, &mut near);
                if sp > 9.0 && near.iter().any(|&i| hypot(m.features[i].cx - p.0, m.features[i].cy - p.1) < 2.5) {
                    return None;
                }
                break;
            }
            v = (if fx { -v.0 * e } else { v.0 }, if fy { -v.1 * e } else { v.1 });
            tau += 0.1;
            seg = p;
            continue;
        }
        let cone = kill + s * 0.18;
        spikes_near(m, spikes, x, y, cone + 0.5, &mut near);
        if near.iter().any(|&i| hypot(m.features[i].cx - x, m.features[i].cy - y) < cone) {
            return None;
        }
        for f2 in m.features.iter().filter(|f2| f2.kind == FeatType::Bomb && f2.i != fi) {
            if room.feat[f2.i].s != 0 && hypot(f2.cx - x, f2.cy - y) < PHYS.bomb_trigger + 0.35 {
                return None;
            }
        }
        if carrier && room.players.iter().any(|o| o.team != team && o.alive && o.body.as_ref().is_some_and(|b| hypot(b.x - x, b.y - y) < 1.4)) {
            return None;
        }
        tau += ds / sp;
        s += ds;
        p = (x, y);
        let sp2 = (sp - damp * ds).max(0.0);
        v = (u.0 * sp2, u.1 * sp2);
        // (through the goal on the way)
        if hypot(goal.0 - x, goal.1 - y) < 0.9 && !safe_only {
            return Some(tau);
        }
    }
    if hazard_on_line(room, seg.0, seg.1, p.0 - seg.0, p.1 - seg.1, team) {
        return None;
    }
    // (a side line only has to be safe)
    if safe_only {
        return Some(0.0);
    }
    if s < 2.0 {
        return None;
    }
    let w = way_at(m, way, p.0, p.1);
    if !w.is_finite() {
        return None;
    }
    Some(tau + w / ms + loss(v, heading(m, way, p.0, p.1), ms, PHYS.accel))
}

impl Bot {
    /// bots-bombskill: a Target that uses a bomb's blast to get to `goal` sooner, or None (roll)
    pub fn bomb_skill(&mut self, cx: &mut Ctx, me: usize, goal: &Target) -> Option<Target> {
        let room = cx.room;
        let m = &room.map;
        let mp = &room.players[me];
        let mem = self.bomb_skill;
        let keep = mem.aim.map(|fi| (fi, mem.g.0, mem.g.1));
        let Some(mb) = mp.body.as_ref() else {
            self.bomb_skill.aim = None;
            return None;
        };
        if self.skill(room).tactics < 2 || m.gravity != 0.0 || !mp.alive || mb.floor != 0 || room.phase == Phase::Countdown || m.def["mode"].as_str() == Some("mini") {
            self.bomb_skill.aim = None;
            return None;
        }
        if keep.is_none() && (room.tick + mp.id as i64) % 4 != 0 {
            return None;
        }
        let g = cx.data.grid(m);
        if g.s != 0 {
            return None;
        }
        let spikes = g.spikes.clone();
        let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let ms = room.phys.max_speed;
        let bombs: Vec<usize> = m
            .features
            .iter()
            .filter(|f| f.kind == FeatType::Bomb && f.layer.unwrap_or(0) == 0 && hypot(f.cx - pos.0, f.cy - pos.1) < REACH)
            .map(|f| f.i)
            .collect();
        if bombs.is_empty() {
            self.bomb_skill.aim = None;
            return None;
        }
        let Some(way) = cx.data.field_to(m, goal.x, goal.y, None) else {
            self.bomb_skill.aim = None;
            return None;
        };
        let acc = PHYS.accel;
        let roll = way_at(m, &way, pos.0, pos.1) / ms + loss((mb.vx, mb.vy), heading(m, &way, pos.0, pos.1), ms, acc);
        if !roll.is_finite() || roll < 1.2 {
            self.bomb_skill.aim = None;
            return None;
        }
        let carrier = self.holding(room, me);
        let team = mp.team;
        let sp = hypot(vel.0, vel.1);
        let k = super::bombs::kick(R);
        let mut best: Option<(usize, Throw)> = None;
        // (BBS_TRACE: why candidates fell: away, legs, back, flight, slow)
        let mut why = [0u32; 5];
        for &fi in &bombs {
            let f = &m.features[fi];
            let b = (f.cx, f.cy);
            let st = &room.feat[fi];
            if mem.ban.is_some_and(|b| b.0 == fi && room.tick < b.1) || !super::bombs::launch_ok(room, me, fi) {
                continue;
            }
            let d0 = way_at(m, &way, b.0, b.1);
            let kept = keep.filter(|kp| kp.0 == fi).map(|kp| (kp.1, kp.2));
            for wi in 0..WAYS {
                let gd = match kept {
                    Some(gk) if wi == 0 => gk,
                    _ => {
                        let a = wi as f64 * std::f64::consts::TAU / WAYS as f64;
                        (a.cos(), a.sin())
                    }
                };
                // (a throw starting away from the goal's way is not worth a look)
                if kept.is_none() || wi > 0 {
                    let w3 = way_at(m, &way, b.0 + gd.0 * 3.0, b.1 + gd.1 * 3.0);
                    if !(w3 < d0 - 1.0) {
                        why[0] += 1;
                        continue;
                    }
                }
                // (one leg: straight in from here; the speed at the touch from what we have)
                let dc = hypot(b.0 - pos.0, b.1 - pos.1);
                let along0 = (vel.0 * (b.0 - pos.0) + vel.1 * (b.1 - pos.1)) / dc.max(1e-6);
                let sc = if dc < 1.6 { sp.max(1.0) } else { (along0.max(0.0).powi(2) + 2.0 * acc * dc).sqrt().clamp(1.0, ms) };
                let mut t = unit(b.0 - pos.0, b.1 - pos.1);
                let mut n = (0.0, 0.0);
                let mut c = b;
                for _ in 0..3 {
                    let vc = if dc < 1.6 && sp > 1.0 { vel } else { (t.0 * sc, t.1 * sc) };
                    n = normal_for(vc, gd, k);
                    c = (b.0 + n.0 * R, b.1 + n.1 * R);
                    t = unit(c.0 - pos.0, c.1 - pos.1);
                }
                let lc = hypot(c.0 - pos.0, c.1 - pos.1);
                let tn = if kept.is_some() && mem.lined { IN_KEEP } else { IN_START };
                let one = t.0 * n.0 + t.1 * n.1 < tn && lc > 0.2 && ball_fits(m, pos.0, pos.1, c.0, c.1) && !hazard_on_line(room, pos.0, pos.1, c.0 - pos.0, c.1 - pos.1, team);
                let (t_app, vin, stage, tdir) = if one {
                    let vc = if dc < 1.6 && sp > 1.0 { vel } else { (t.0 * sc, t.1 * sc) };
                    (lc / ms + loss(vel, t, ms, acc), vc, None, t)
                } else {
                    // (two legs: a staging point beside the bomb, our side first, then the other, nearer if need be;
                    // then in at about 45 degrees)
                    let n0 = n;
                    let p0 = (-n0.1, n0.0);
                    let mine = if (pos.0 - b.0) * p0.0 + (pos.1 - b.1) * p0.1 >= 0.0 { 1.0 } else { -1.0 };
                    let mut got = None;
                    'try_: for (sgn, sc2) in [(mine, 1.0), (mine, 0.7), (-mine, 1.0), (-mine, 0.7)] {
                        let (mut nn, mut cc, mut s, mut t2) = (n0, c, b, (0.0, 0.0));
                        for _ in 0..3 {
                            let p = (-nn.1, nn.0);
                            s = (cc.0 + (p.0 * sgn * 1.7 + nn.0 * 1.5) * sc2, cc.1 + (p.1 * sgn * 1.7 + nn.1 * 1.5) * sc2);
                            t2 = unit(cc.0 - s.0, cc.1 - s.1);
                            nn = normal_for((t2.0 * 5.0, t2.1 * 5.0), gd, k);
                            cc = (b.0 + nn.0 * R, b.1 + nn.1 * R);
                        }
                        if way_at(m, &way, s.0, s.1).is_finite() && !solid_at(m, s.0, s.1) && ball_fits(m, s.0, s.1, cc.0, cc.1) && !hazard_on_line(room, s.0, s.1, cc.0 - s.0, cc.1 - s.1, team) {
                            got = Some((nn, cc, s, t2));
                            break 'try_;
                        }
                    }
                    let Some((nn, cc, s, t2)) = got else {
                        why[1] += 1;
                        continue;
                    };
                    (n, c) = (nn, cc);
                    let ls = hypot(s.0 - pos.0, s.1 - pos.1);
                    let ts = unit(s.0 - pos.0, s.1 - pos.1);
                    (ls / ms + loss(vel, ts, ms, acc) + loss((ts.0 * 5.0, ts.1 * 5.0), t2, ms, acc) + hypot(c.0 - s.0, c.1 - s.1) / ms, (t2.0 * 5.0, t2.1 * 5.0), Some(s), t2)
                };
                // (the bomb back by the time we touch it)
                if st.s == 0 && ((st.u - room.tick) as f64) > t_app * 60.0 - 3.0 {
                    why[2] += 1;
                    continue;
                }
                let vout = (vin.0 + n.0 * k, vin.1 + n.1 * k);
                let v0 = hypot(vout.0, vout.1);
                let gu = unit(vout.0, vout.1);
                let side = |a: f64| (gu.0 * a.cos() - gu.1 * a.sin(), gu.0 * a.sin() + gu.1 * a.cos());
                let Some(tf) = fly(room, &spikes, fi, c, gu, v0, carrier, team, &way, (goal.x, goal.y), false).filter(|_| {
                    [0.14f64, -0.14].iter().all(|&a| fly(room, &spikes, fi, c, side(a), v0, carrier, team, &way, (goal.x, goal.y), true).is_some())
                }) else {
                    why[3] += 1;
                    continue;
                };
                let tt = t_app + tf;
                let need = if kept.is_some() { roll - KEEP } else { roll - ENTER };
                if tt >= need {
                    why[4] += 1;
                }
                if tt < need && best.as_ref().map_or(true, |bb| tt < bb.1.t) {
                    best = Some((fi, Throw { t: tt, g: gd, c, tdir, stage }));
                }
            }
        }
        let Some((fi, th)) = best else {
            if trace() {
                eprintln!("BBN t{} id{} pos {:.1},{:.1} roll {:.2} away {} legs {} back {} flight {} slow {}", room.tick, mp.id, pos.0, pos.1, roll, why[0], why[1], why[2], why[3], why[4]);
            }
            self.bomb_skill.aim = None;
            return None;
        };
        let since = if mem.aim == Some(fi) { mem.since } else { room.tick };
        if room.tick - since > GIVE_UP {
            self.bomb_skill = SkillMem { ban: Some((fi, room.tick + BAN)), ..SkillMem::default() };
            return None;
        }
        self.bomb_skill = SkillMem { aim: Some(fi), g: th.g, since, lined: th.stage.is_none(), ban: mem.ban };
        if trace() {
            eprintln!("BBS t{} id{} pos {:.2},{:.2} vel {:.2},{:.2} bomb {} at {:.1},{:.1} g {:.2},{:.2} c {:.2},{:.2} stage {:?} tt {:.2} roll {:.2}", room.tick, mp.id, pos.0, pos.1, vel.0, vel.1, fi, m.features[fi].cx, m.features[fi].cy, th.g.0, th.g.1, th.c.0, th.c.1, th.stage.map(|s| (((s.0 * 100.0).round() / 100.0), ((s.1 * 100.0).round() / 100.0))), th.t, roll);
        }
        let uid = cx.books.uid();
        let st = &room.feat[fi];
        match th.stage {
            Some(s) => Some(Target { x: s.0, y: s.1, slow: hypot(s.0 - pos.0, s.1 - pos.1) < 2.0, uid, ..Target::default() }),
            // (in line: not before it is back)
            None if st.s == 0 => {
                let w = (th.c.0 - th.tdir.0 * 1.8, th.c.1 - th.tdir.1 * 1.8);
                Some(Target { x: w.0, y: w.1, slow: true, uid, ..Target::default() })
            }
            None => {
                let b = (m.features[fi].cx, m.features[fi].cy);
                // (the throw our speed line gives now, if it touches within half a second: unsafe, brake)
                if let Some(na) = entry(pos, vel, b, PHYS.bomb_trigger, 0.25) {
                    let kk = super::bombs::kick(PHYS.bomb_trigger);
                    let vo = (vel.0 + na.0 * kk, vel.1 + na.1 * kk);
                    if fly(room, &spikes, fi, (b.0 + na.0 * PHYS.bomb_trigger, b.1 + na.1 * PHYS.bomb_trigger), unit(vo.0, vo.1), hypot(vo.0, vo.1), carrier, team, &way, (goal.x, goal.y), true).is_none() {
                        return Some(Target { x: pos.0 - vel.0, y: pos.1 - vel.1, direct: true, uid, ..Target::default() });
                    }
                }
                // (steer the speed, not the place: push along what our speed lacks to run at the touch point)
                let a = unit(th.tdir.0 * ms - vel.0, th.tdir.1 * ms - vel.1);
                Some(Target { x: pos.0 + a.0 * 3.0, y: pos.1 + a.1 * 3.0, direct: true, uid, ..Target::default() })
            }
        }
    }
}
