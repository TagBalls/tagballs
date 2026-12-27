use super::bot::{Bot, Ctx, Job, Skill, Target};
use super::bot_fns::{ball_fits, solid_at};
use super::view::FeatType;
use super::world::Room;
use std::sync::atomic::{AtomicU8, Ordering};

pub const UN_PORTAL: u8 = 1;
pub const UN_WAIT: u8 = 2;
pub const UN_STAND: u8 = 4;
pub const UN_ACT: u8 = 8;
pub const UN_IDLE: u8 = 16;
/// what every build plays (off until a ladder decides)
pub const UN_DEFAULT: u8 = 0;
static UN_EXTRA: AtomicU8 = AtomicU8::new(0);

pub fn un(bit: u8) -> bool {
    (UN_DEFAULT | UN_EXTRA.load(Ordering::Relaxed)) & bit != 0
}
/// BOT_UN=portal,wait,stand,act|all (ladder builds: this binary's own brain only)
pub fn un_set(names: &str) -> u8 {
    let mut v = 0;
    for n in names.split(',') {
        v |= match n.trim() {
            "portal" => UN_PORTAL,
            "wait" => UN_WAIT,
            "stand" => UN_STAND,
            "act" => UN_ACT,
            "idle" => UN_IDLE,
            "all" => UN_PORTAL | UN_WAIT | UN_STAND | UN_ACT | UN_IDLE,
            _ => 0,
        };
    }
    UN_EXTRA.store(v, Ordering::Relaxed);
    v
}

/// a bot's unstick books
#[derive(Default, Clone, Copy, Debug)]
pub struct Un {
    /// where its still run began, and when (0: none yet)
    ax: f64,
    ay: f64,
    t0: i64,
    /// a move being made: the spot, until when, and whether it was carrying when it began
    goal: Option<(f64, f64, i64, bool)>,
    tries: u32,
    /// UN_WAIT: when this wait for a safe grab began, the last tick it was asked, and a go until
    wait0: i64,
    wseen: i64,
    go_until: i64,
}

fn hash(id: u8, t: i64, k: u32) -> u32 {
    let mut z = (id as u32).wrapping_mul(0x9e37_79b9) ^ (t as u32).wrapping_mul(0x85eb_ca6b) ^ k.wrapping_mul(0xc2b2_ae35);
    z = (z ^ (z >> 16)).wrapping_mul(0x7feb_352d);
    z = (z ^ (z >> 15)).wrapping_mul(0x846c_a68b);
    z ^ (z >> 16)
}
fn d2(a: (f64, f64), b: (f64, f64)) -> f64 {
    (a.0 - b.0).hypot(a.1 - b.1)
}
fn target(cx: &mut Ctx, x: f64, y: f64) -> Target {
    Target { x, y, uid: cx.books.uid(), ..Target::default() }
}
/// ticks still before acting, by tactics
fn still_lim(sk: &Skill) -> i64 {
    match sk.tactics {
        3 => 75,
        2 => 90,
        1 => 120,
        _ => 150,
    }
}
/// a spot `r` out from `from` along (ux, uy) turned by each of `turns` (radians) in order, that a ball reaches
/// straight from `pos` and that is open floor
fn open_spot(room: &Room, pos: (f64, f64), from: (f64, f64), ux: f64, uy: f64, r: f64, turns: &[f64]) -> Option<(f64, f64)> {
    let m = &room.map;
    for &a in turns {
        let (c, s) = (a.cos(), a.sin());
        let (vx, vy) = (ux * c - uy * s, ux * s + uy * c);
        let mut rr = r;
        // (a spot nearer than 2 tiles leaves the ball where it was stuck)
        while rr >= (r * 0.5).max(2.0).min(r) {
            let (x, y) = (from.0 + vx * rr, from.1 + vy * rr);
            if !solid_at(m, x, y) && ball_fits(m, pos.0, pos.1, x, y) {
                return Some((x, y));
            }
            rr -= 0.5;
        }
    }
    None
}
fn unit(a: (f64, f64), b: (f64, f64)) -> (f64, f64) {
    let d = d2(a, b).max(1e-6);
    ((b.0 - a.0) / d, (b.1 - a.1) / d)
}

/// UN_WAIT, from grabSafety where it would wait for a safe grab: true = go now (a limited wait, then 1.5 s of going)
pub fn wait_done(bot: &mut Bot, t: i64, sk: &Skill) -> bool {
    if !un(UN_WAIT) {
        return false;
    }
    let u = &mut bot.un;
    if t < u.go_until {
        return true;
    }
    if u.wait0 == 0 || t - u.wseen > 30 {
        u.wait0 = t;
    }
    u.wseen = t;
    let lim = match sk.tactics {
        3 => 240,
        2 => 300,
        _ => 420,
    };
    if t - u.wait0 > lim {
        u.go_until = t + 90;
        u.wait0 = 0;
        return true;
    }
    false
}

/// decide's hook, after the target is chosen (top-down capture the flag and neutral flag, no mode aim)
pub fn apply(bot: &mut Bot, cx: &mut Ctx, me: usize, sk: &Skill, tgt: Option<Target>) -> Option<Target> {
    if UN_DEFAULT | UN_EXTRA.load(Ordering::Relaxed) == 0 {
        return tgt;
    }
    let room: &Room = cx.room;
    let mp = &room.players[me];
    let Some(b) = mp.body.as_ref() else { return tgt };
    let t = room.tick;
    let pos = (b.x, b.y);
    let carrying = mp.carrying >= 0;
    // (still clock: a tile from where the run began ends it)
    if bot.un.t0 == 0 || d2(pos, (bot.un.ax, bot.un.ay)) > 1.0 {
        bot.un.ax = pos.0;
        bot.un.ay = pos.1;
        bot.un.t0 = t;
    }
    if let Some((gx, gy, until, c0)) = bot.un.goal {
        if t < until && c0 == carrying && d2(pos, (gx, gy)) > 0.7 {
            return Some(target(cx, gx, gy));
        }
        bot.un.goal = None;
    }
    let mut tgt = tgt?;
    let m = &room.map;
    // (a goal on a portal's exit tile: a tile off it, toward us)
    if un(UN_PORTAL) {
        if let Some(e) = m.features.iter().find(|f| f.kind == FeatType::Exit && d2((f.cx, f.cy), (tgt.x, tgt.y)) < 0.8) {
            let (ux, uy) = unit((e.cx, e.cy), pos);
            let (x, y) = (e.cx + ux * 1.2, e.cy + uy * 1.2);
            if !solid_at(m, x, y) {
                tgt = Target { x, y, ..tgt };
            }
        }
    }
    if t - bot.un.t0 < still_lim(sk) {
        return Some(tgt);
    }
    // (reasons to stand: guarding our stand, a button, carrying while our flag is out)
    let mine = m.features.iter().find(|f| f.kind == FeatType::Flag && f.team == mp.team && f.team != 0);
    let theirs = m.features.iter().find(|f| f.kind == FeatType::Flag && f.team != mp.team && f.team != 0);
    let mine_out = mine.is_some_and(|f| room.carrier_of(f.i).is_some());
    if (!carrying && !mine_out && mine.is_some_and(|f| d2(pos, (f.cx, f.cy)) <= 4.0))
        || bot.job.is_some_and(|j| j.job == Job::Button)
        || bot.hold_btn.is_some()
        || (carrying && mine_out)
    {
        return Some(tgt);
    }
    let id = mp.id;
    let h = hash(id, t, bot.un.tries);
    let side = if h & 1 == 0 { 1.0 } else { -1.0 };
    let smart = sk.tactics >= 2;
    // (a defender face to face with an attacker is marking it: left as it is)
    let offense = carrying || match bot.job {
        Some(j) => matches!(j.job, Job::Attack | Job::Regrab | Job::Escort | Job::Carry),
        None => bot.role == super::bot::Role::Offense,
    };
    let pi = std::f64::consts::PI;
    let near = |q: (f64, f64), r: f64| d2(pos, q) <= r;
    let at_portal = m.features.iter().any(|f| (f.kind == FeatType::Portal || f.kind == FeatType::Exit) && near((f.cx, f.cy), 1.5));
    let foe = room.players.iter().enumerate().filter(|(i, o)| *i != me && o.team != mp.team && o.alive).filter_map(|(_, o)| o.body.as_ref().map(|ob| (ob.x, ob.y))).filter(|&q| near(q, 2.5)).min_by(|a, b| d2(pos, *a).partial_cmp(&d2(pos, *b)).unwrap());
    let mate = room.players.iter().enumerate().filter(|(i, o)| *i != me && o.team == mp.team && o.alive).filter_map(|(_, o)| o.body.as_ref().map(|ob| (o.id, (ob.x, ob.y)))).find(|&(_, q)| near(q, 1.6));
    let by_theirs = theirs.filter(|f| !carrying && near((f.cx, f.cy), 10.0)).map(|f| (f.cx, f.cy));
    let goal_dir = unit(pos, (tgt.x, tgt.y));
    let mut pick: Option<(f64, f64, i64)> = None;
    if at_portal && un(UN_PORTAL) {
        // (off the portal on the goal's side, else anywhere open)
        if let Some(p) = open_spot(room, pos, pos, goal_dir.0, goal_dir.1, 2.5, &[0.0, side * pi / 4.0, -side * pi / 4.0, side * pi / 2.0, -side * pi / 2.0, pi]) {
            pick = Some((p.0, p.1, 45));
        }
    } else if foe.is_some() && !offense {
    } else if let Some(fq) = foe.filter(|_| un(UN_STAND)) {
        let away = unit(fq, pos);
        let opts = if smart && by_theirs.is_some() { 3 } else { 1 };
        match (by_theirs, h / 2 % opts) {
            // (go in: for the flag, past it on the side away from the guard)
            (Some(st), 0) if opts > 1 => {
                let (ux, uy) = unit(pos, st);
                let sgn = if (fq.0 - st.0) * -uy + (fq.1 - st.1) * ux > 0.0 { -1.0 } else { 1.0 };
                let (x, y) = (st.0 - uy * sgn * 1.0, st.1 + ux * sgn * 1.0);
                pick = Some(if !solid_at(m, x, y) && ball_fits(m, pos.0, pos.1, x, y) { (x, y, 90) } else { (st.0, st.1, 90) });
            }
            // (the other side of the stand)
            (Some(st), 1) => {
                let (ux, uy) = unit(st, pos);
                if let Some(p) = open_spot(room, pos, st, ux, uy, 4.0, &[side * 1.9, -side * 1.9, side * 1.2, -side * 1.2]) {
                    pick = Some((p.0, p.1, 75));
                }
            }
            // (back off to draw the guard out, then the usual way in)
            (Some(_), _) if opts > 1 => {
                if let Some(p) = open_spot(room, pos, pos, away.0, away.1, 3.5, &[0.0, side * 0.6, -side * 0.6]) {
                    pick = Some((p.0, p.1, 50));
                }
            }
            // (a side step past them, toward where we were going)
            _ => {
                if let Some(p) = open_spot(room, pos, pos, goal_dir.0, goal_dir.1, 2.4, &[side * 1.1, -side * 1.1, side * 0.6, -side * 0.6]) {
                    pick = Some((p.0, p.1, 40));
                }
            }
        }
    } else if let Some((mid, mq)) = mate.filter(|_| un(UN_PORTAL)) {
        if id > mid {
            let (ux, uy) = unit(mq, pos);
            if let Some(p) = open_spot(room, pos, pos, ux, uy, 2.0, &[0.0, side * 0.8, -side * 0.8, side * 1.6, -side * 1.6]) {
                pick = Some((p.0, p.1, 40));
            }
        }
    } else if un(UN_ACT) && (carrying || (by_theirs.is_some() && smart)) {
        if carrying {
            if let Some(p) = open_spot(room, pos, pos, goal_dir.0, goal_dir.1, 3.0, &[side * 0.7, -side * 0.7, side * 1.3, -side * 1.3]) {
                pick = Some((p.0, p.1, 45));
            }
        } else if let (Some(st), true) = (by_theirs, smart) {
            if h / 2 % 2 == 0 {
                if let Some(p) = bot.powerup_near(cx, me, sk, 12.0) {
                    pick = Some((p.x, p.y, 120));
                }
            }
            if pick.is_none() {
                let (ux, uy) = unit(st, pos);
                if let Some(p) = open_spot(room, pos, st, ux, uy, 4.5, &[side * 1.6, -side * 1.6, side * 0.9, -side * 0.9]) {
                    pick = Some((p.0, p.1, 75));
                }
            }
        }
    } else if un(UN_IDLE) {
        {
            // (a spot near by; a defender stays across its line to our stand)
            let (ux, uy) = match mine {
                Some(f) if bot.role == super::bot::Role::Defense => {
                    let (a, b) = unit(pos, (f.cx, f.cy));
                    (-b, a)
                }
                _ => (-goal_dir.1, goal_dir.0),
            };
            if let Some(p) = open_spot(room, pos, pos, ux * side, uy * side, 1.8, &[0.0, pi, 0.5, -0.5]) {
                pick = Some((p.0, p.1, 50));
            }
        }
    }
    bot.un.tries = bot.un.tries.wrapping_add(1);
    bot.un.t0 = t;
    match pick {
        Some((x, y, dur)) => {
            bot.un.goal = Some((x, y, t + dur, carrying));
            Some(target(cx, x, y))
        }
        None => Some(tgt),
    }
}
