//! Frisbee in the brain (discBot.ts discTarget, discBotThrow, discLateThrow; eggBrain.ts eggBotPass for a disc, with
//! eggball.ts's own late throw): where each bot heads, and when and where the holder throws. The disc is the room's
//! egg (S2-A's s2_egg.rs: the egg block, Books.s2.egg, and eggBot.ts's goalOf, homeOf, zones, floorNear, clearLine);
//! its stall clock and side come in the disc block (kind 7, right after the egg's: s2_modes.rs on_state keeps them in
//! Modes.disc).
use super::bot::{Ctx, Role, Target};
use super::bot_fns::goal_zone_team;
use super::consts::{PHYS, TICK_RATE};
use super::jsnum::{self, hypot};
use super::s2_egg::{clear_line, floor_near, goal_of, home_of, zones, EggWire};
use super::s2_modes::Modes;
use super::world::Room;

type Pt = (f64, f64);

/// shared/eggball.ts DISC (m(x) = x * 2.5; sameDamping(d) = d / (1 - d / 60))
fn damping() -> f64 {
    0.5 / (1.0 - 0.5 / 60.0)
}
fn throw_speed() -> f64 {
    7.0 * 2.5
}
fn catch_dist() -> f64 {
    (0.19 + 0.13) * 2.5
}
/// Math.round(1.8 * TICK_RATE)
const FLIGHT_TICKS: f64 = 108.0;

/// the disc's stall clock (an absolute tick) and the side it belongs to (0 none), as the disc block gives them
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct DiscSt {
    pub stall: Option<i64>,
    pub side: u8,
}

/// eggBrain.ts decodeDisc (b from its kind byte; tick: the state's)
pub fn disc_block(b: &[u8], tick: i64) -> Option<DiscSt> {
    if b.len() < 6 || b[0] != super::s2_modes::DISC_KIND {
        return None;
    }
    let r = i32::from_le_bytes(b[1..5].try_into().ok()?);
    Some(DiscSt { stall: (r != 0x7fffffff).then_some(tick + r as i64), side: b[5] })
}

/// `x || 1`
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
/// eggBot.ts posOf: where a ball will be `lead` seconds on by its body's own speed
fn pos_of(room: &Room, p: usize, lead: f64) -> Pt {
    let b = room.players[p].body.as_ref().expect("a body");
    (b.x + b.vx * lead, b.y + b.vy * lead)
}
/// eggBot.ts live: alive, with a body, on a team (room order)
fn live(room: &Room) -> Vec<usize> {
    (0..room.players.len()).filter(|&i| room.players[i].alive && room.players[i].body.is_some() && room.players[i].team != 0).collect()
}
/// discBot.ts flyTime: seconds for the disc to cover d tiles; Infinity if it lands first
fn fly_time(d: f64) -> f64 {
    let (k, v) = (damping(), throw_speed());
    let t = if k * d >= v { f64::INFINITY } else { -jsnum::log(1.0 - (k * d) / v) / k };
    if t * TICK_RATE as f64 > FLIGHT_TICKS {
        f64::INFINITY
    } else {
        t
    }
}
fn tgt(cx: &mut Ctx, p: Pt, slow: bool) -> Target {
    Target { x: p.0, y: p.1, slow, uid: cx.books.uid(), ..Target::default() }
}

/// discBot.ts:20 discTarget (pickTarget's `mode === 'disc'` line)
pub fn disc_target(cx: &mut Ctx, md: &Modes, me: usize, role: Role) -> Option<Target> {
    let room = cx.room;
    let egg: EggWire = cx.books.egg.egg?;
    let mp = &room.players[me];
    mp.body.as_ref()?;
    let st = md.disc.unwrap_or_default();
    let m = &room.map;
    let pos = pos_of(room, me, 0.0);
    let everyone = live(room);
    let mates: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team == mp.team).collect();
    let enemies: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team != mp.team).collect();
    let (goal, home) = (goal_of(room, mp.team), home_of(room, mp.team));
    if egg.phase == 1 {
        let f = floor_near(m, ((home.0 * 2.0 + goal.0) / 3.0, pos.1));
        return Some(tgt(cx, f, true));
    }
    if egg.holder == mp.id {
        return None;
    }
    let holder = if egg.holder != 0 { room.pidx(egg.holder) } else { None };
    if let Some(hi) = holder.filter(|&h| room.players[h].body.is_some() && room.players[h].alive) {
        let hp = pos_of(room, hi, 0.0);
        let id = |p: usize| room.players[p].id as f64;
        if room.players[hi].team == mp.team {
            // ours: get open. Close to the zone, cut into it; otherwise spread ahead of the holder, side to side
            let (gx, gy) = (goal.0 - hp.0, goal.1 - hp.1);
            let gl = or1(hypot(gx, gy));
            let mut others: Vec<usize> = mates.iter().copied().filter(|&p| p != hi).collect();
            super::team::js_sort(&mut others, |a, b| id(a) - id(b));
            let slot = others.iter().position(|&p| p == me).map_or(-1.0, |k| k as f64);
            let side = if jsnum::rem(slot, 2.0) != 0.0 { 1.0 } else { -1.0 };
            if (gl < 21.0 && jsnum::rem(slot, 2.0) == 0.0) || (gl < 13.0 && slot < 3.0) {
                let zs = zones(m, goal_zone_team(m, mp.team));
                if !zs.is_empty() {
                    let k = jsnum::rem(slot * 5.0 + (room.tick as f64 / 180.0).floor(), zs.len() as f64);
                    let z = &m.features[zs[k as usize]];
                    return Some(tgt(cx, (z.cx, z.cy), false));
                }
            }
            let cut = if jsnum::rem(((room.tick + mp.id as i64 * 37) as f64 / 75.0).floor(), 2.0) != 0.0 { 1.0 } else { -1.0 };
            let ahead = jsnum::min(9.0, gl - 1.0) * (0.6 + 0.2 * jsnum::rem(slot, 3.0)) + cut * 1.5;
            let wide = 3.0 + 3.0 * (slot / 2.0).floor() + 2.2 * cut;
            let mut t = (hp.0 + (gx / gl) * ahead + (-gy / gl) * side * wide, hp.1 + (gy / gl) * ahead + (gx / gl) * side * wide);
            // step away from a marker standing on us
            for &e in &enemies {
                let ep = pos_of(room, e, 0.0);
                let d = hypot(ep.0 - t.0, ep.1 - t.1);
                if d < 2.5 && d > 0.01 {
                    t = (t.0 + ((t.0 - ep.0) / d) * (2.5 - d), t.1 + ((t.1 - ep.1) / d) * (2.5 - d));
                }
            }
            return Some(tgt(cx, floor_near(m, t), false));
        }
        // theirs: the defender (or the first of us) stands on the holder's way upfield; the rest mark a receiver each
        let their_goal = goal_of(room, room.players[hi].team);
        let mut marks: Vec<usize> = enemies.iter().copied().filter(|&p| p != hi).collect();
        super::team::js_sort(&mut marks, |a, b| id(a) - id(b));
        let mut ours = mates.clone();
        super::team::js_sort(&mut ours, |a, b| id(a) - id(b));
        let i = ours.iter().position(|&p| p == me).map_or(-1i64, |k| k as i64);
        if role == Role::Defense || marks.is_empty() || i >= marks.len() as i64 {
            let (gx, gy) = (their_goal.0 - hp.0, their_goal.1 - hp.1);
            let gl = or1(hypot(gx, gy));
            return Some(tgt(cx, floor_near(m, (hp.0 + (gx / gl) * 1.6, hp.1 + (gy / gl) * 1.6)), false));
        }
        let r = marks[jsnum::rem(i as f64, marks.len() as f64) as usize];
        let rp = pos_of(room, r, 0.25);
        return Some(tgt(cx, floor_near(m, (rp.0 + (hp.0 - rp.0) * 0.3, rp.1 + (hp.1 - rp.1) * 0.3)), false));
    }
    // loose: in the air, the two nearest of us chase where it's going; on the ground, only the side it belongs to does
    let at = floor_near(m, (egg.x + egg.vx * 0.4, egg.y + egg.vy * 0.4));
    let may_pick = st.side == 0 || st.side == mp.team;
    let dist_at = |p: usize| {
        let q = pos_of(room, p, 0.0);
        hypot(q.0 - at.0, q.1 - at.1)
    };
    let mut order = mates.clone();
    super::team::js_sort(&mut order, |a, c| dist_at(a) - dist_at(c));
    let rank = order.iter().position(|&p| p == me).map_or(-1i64, |k| k as i64);
    if may_pick && rank <= 1 {
        return Some(tgt(cx, at, false));
    }
    if !may_pick {
        // they'll pick it up: mark the nearest of them to it
        let mut near = enemies.clone();
        super::team::js_sort(&mut near, |a, c| dist_at(a) - dist_at(c));
        let k = (near.len() as i64 - 1).min(rank + 1);
        if k >= 0 {
            let rp = pos_of(room, near[k as usize], 0.0);
            return Some(tgt(cx, floor_near(m, ((rp.0 * 2.0 + at.0) / 3.0, (rp.1 * 2.0 + at.1) / 3.0)), false));
        }
    }
    let f = floor_near(m, ((at.0 + goal.0) / 2.0, at.1 + if jsnum::rem(rank as f64, 2.0) != 0.0 { 5.0 } else { -5.0 }));
    Some(tgt(cx, f, true))
}

/// discBot.ts:105 discBotThrow: a teammate it can lead into open space; None: wait
pub fn disc_bot_throw(cx: &mut Ctx, md: &Modes, me: usize) -> Option<Pt> {
    let room = cx.room;
    cx.books.egg.egg?;
    let mp = &room.players[me];
    mp.body.as_ref()?;
    let m = &room.map;
    let pos = pos_of(room, me, 0.0);
    let everyone = live(room);
    let enemies: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team != mp.team).collect();
    let mates: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team == mp.team && p != me).collect();
    if mates.is_empty() {
        return None;
    }
    let goal = goal_of(room, mp.team);
    let stall_ticks = jsnum::round(crate::room::rules::value(&room.rules, "discStall") * TICK_RATE as f64);
    let held = match md.disc.and_then(|d| d.stall).filter(|&s| s != 0) {
        Some(s) => room.tick as f64 - (s as f64 - stall_ticks),
        None => 0.0,
    };
    let my_goal_dist = hypot(goal.0 - pos.0, goal.1 - pos.1);
    let zs = zones(m, goal_zone_team(m, mp.team));
    let mut best: Option<(Pt, f64)> = None;
    for &t in &mates {
        let tp = pos_of(room, t, 0.0);
        let dist = hypot(tp.0 - pos.0, tp.1 - pos.1);
        if dist < 2.5 || dist > 22.0 {
            continue;
        }
        let ft = fly_time(dist);
        if !ft.is_finite() {
            continue;
        }
        let aim = pos_of(room, t, jsnum::min(1.2, ft));
        if !clear_line(m, pos, aim) {
            continue;
        }
        let (ax, ay) = (aim.0 - pos.0, aim.1 - pos.1);
        let al = or1(hypot(ax, ay));
        let (mut lane, mut mark) = (f64::INFINITY, f64::INFINITY);
        for &e in &enemies {
            let ep = pos_of(room, e, 0.25);
            let u = jsnum::max(0.0, jsnum::min(1.0, ((ep.0 - pos.0) * ax + (ep.1 - pos.1) * ay) / (al * al)));
            lane = jsnum::min(lane, hypot(pos.0 + ax * u - ep.0, pos.1 + ay * u - ep.1));
            mark = jsnum::min(mark, hypot(ep.0 - aim.0, ep.1 - aim.1));
        }
        if lane < PHYS.ball_radius + catch_dist() + 0.25 + jsnum::min(1.0, dist * 0.06) || mark < 1.6 {
            continue;
        }
        let gain = my_goal_dist - hypot(goal.0 - aim.0, goal.1 - aim.1);
        let in_zone = zs.iter().any(|&f| aim.0.floor() == m.features[f].x as f64 && aim.1.floor() == m.features[f].y as f64);
        let score = gain + jsnum::min(mark, 6.0) * 0.5 + jsnum::min(lane, 4.0) * 0.8 - dist * 0.12 + if in_zone { 25.0 } else { 0.0 };
        if best.is_none() || score > best.unwrap().1 {
            best = Some(((ax / al, ay / al), score));
        }
    }
    let (d, score) = best?;
    if score >= 25.0 {
        return Some(d);
    }
    if held > 0.5 * TICK_RATE as f64 && score > 4.0 {
        return Some(d);
    }
    if held > 1.6 * TICK_RATE as f64 && score > -6.0 {
        return Some(d);
    }
    None
}

/// discBot.ts:150 discLateThrow: out of time, the teammate with the most room, else the nearest
pub fn disc_late_throw(cx: &mut Ctx, me: usize) -> Option<Pt> {
    let room = cx.room;
    let mp = &room.players[me];
    mp.body.as_ref()?;
    let pos = pos_of(room, me, 0.0);
    let everyone = live(room);
    let enemies: Vec<usize> = everyone.iter().copied().filter(|&p| room.players[p].team != mp.team).collect();
    let mut best: Option<(Pt, f64)> = None;
    for &t in &everyone {
        if t == me || room.players[t].team != mp.team {
            continue;
        }
        let tp = pos_of(room, t, 0.3);
        let dist = hypot(tp.0 - pos.0, tp.1 - pos.1);
        if dist < 1.5 || !fly_time(dist).is_finite() {
            continue;
        }
        let (ax, ay) = (tp.0 - pos.0, tp.1 - pos.1);
        let mut room2 = 8.0;
        for &e in &enemies {
            let ep = pos_of(room, e, 0.25);
            let u = jsnum::max(0.0, jsnum::min(1.0, ((ep.0 - pos.0) * ax + (ep.1 - pos.1) * ay) / (dist * dist)));
            room2 = jsnum::min(room2, hypot(pos.0 + ax * u - ep.0, pos.1 + ay * u - ep.1));
        }
        let score = room2 + if clear_line(&room.map, pos, tp) { 3.0 } else { -10.0 } - dist * 0.05;
        if best.is_none() || score > best.unwrap().1 {
            best = Some(((ax / dist, ay / dist), score));
        }
    }
    best.map(|b| b.0)
}

/// shared/eggball.ts unit
fn unit(x: f64, y: f64) -> Option<Pt> {
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let l = hypot(x, y);
    (l > 1e-6).then(|| (x / l, y / l))
}
/// eggball.ts discBotThrow (the room's: a bot out of time with no good pass throws to the nearest teammate, or upfield)
fn egg_disc_throw(room: &Room, h: usize) -> Option<Pt> {
    let hp = &room.players[h];
    let q = hp.body.as_ref()?;
    let (mut best, mut bd) = (None, f64::INFINITY);
    for (i, p) in room.players.iter().enumerate() {
        if i == h || p.team != hp.team || !p.alive {
            continue;
        }
        let Some(b) = p.body.as_ref() else { continue };
        let d = jsnum::pow2(b.x - q.x) + jsnum::pow2(b.y - q.y);
        if d < bd {
            bd = d;
            best = Some(i);
        }
    }
    if let Some(i) = best {
        let b = room.players[i].body.as_ref().unwrap();
        return unit(b.x - q.x, b.y - q.y);
    }
    let zs = zones(&room.map, goal_zone_team(&room.map, hp.team));
    if zs.is_empty() {
        return None;
    }
    let n = zs.len() as f64;
    let m = &room.map;
    unit(zs.iter().fold(0.0, |a, &f| a + m.features[f].cx) / n - q.x, zs.iter().fold(0.0, |a, &f| a + m.features[f].cy) / n - q.y)
}

/// eggBrain.ts eggBotPass for a disc: the holder bot's throw this tick (a bot, alive, the disc in play, on its every
/// fourth tick), discBotThrow's way, and with none and its time nearly up the late one, else the room's own
pub fn disc_pass(cx: &mut Ctx, md: &Modes, h: usize) -> Option<Pt> {
    let room = cx.room;
    let egg = cx.books.egg.egg?;
    let hp = &room.players[h];
    if !hp.is_bot() || !hp.alive || hp.team == 0 || egg.holder != hp.id || egg.phase != 0 || (room.tick + hp.id as i64) % 4 != 0 {
        return None;
    }
    let stall = md.disc.and_then(|d| d.stall).filter(|&s| s != 0);
    let late = stall.is_some_and(|s| s - room.tick < 16);
    if let Some(d) = disc_bot_throw(cx, md, h) {
        return Some(d);
    }
    if !late {
        return None;
    }
    disc_late_throw(cx, h).or_else(|| egg_disc_throw(cx.room, h))
}
