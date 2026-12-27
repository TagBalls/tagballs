//! Rally in the brain (rallyBrain.ts, bot.ts pickTarget's Rally branch, pushTarget, behindDistance) and the kick
//! (botKick.ts kickKeys, hockeyShot): the big ball where the state's block puts it (s2_modes.rs on_state), the bots
//! steering at it, and Space when a kick would go at the other goal or clear their own.
use super::bot::{Bot, Ctx, Role, Target};
use super::consts::{KEY_ACTION, PHYS};
use super::jsnum;
use super::s2_modes::Modes;
use super::view::FeatType;
use super::world::{Level, Phase, Room};

/// the big ball's body (getPosition, getLinearVelocity: f32 values from the wire)
#[derive(Clone, Copy, Debug)]
pub struct Puck {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
}

/// shared/kick.ts KICK
const KICK_REACH: f64 = 0.45;
const KICK_CD: i64 = 30;
const KICK_BEND: f64 = 0.5;

/// radiusOf(room.puck): the big ball's, or Rally (small ball)'s (kick.ts RALLY_SMALL, rally.rs small_ball)
fn big_r(room: &Room) -> f64 {
    if crate::room::rally::small_ball(&room.map.def) {
        crate::room::rally::SMALL_RADIUS
    } else {
        PHYS.puck_radius
    }
}

/// constants.ts otherTeam
fn other_team(t: u8) -> u8 {
    match t {
        1 => 2,
        2 => 1,
        _ => 0,
    }
}
/// bot.ts clampI (on numbers)
fn clamp(v: f64, a: f64, b: f64) -> f64 {
    jsnum::max(a, jsnum::min(b, v))
}
/// the middle of a team's end zone tiles (0/0: NaN with none)
fn zone_mid(room: &Room, team: u8) -> (f64, f64, usize) {
    let (mut sx, mut sy, mut n) = (0.0, 0.0, 0usize);
    for f in room.map.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == team) {
        sx += f.cx;
        sy += f.cy;
        n += 1;
    }
    (sx / n as f64, sy / n as f64, n)
}

/// bot.ts:2540 behindDistance
fn behind_distance(room: &Room, p: usize, ball: (f64, f64), goal: (f64, f64)) -> f64 {
    let (gx, gy) = (goal.0 - ball.0, goal.1 - ball.1);
    let gl = or1(jsnum::hypot(gx, gy));
    let b = room.players[p].body.as_ref().expect("a body");
    let back = big_r(room) + PHYS.ball_radius + 0.4;
    jsnum::hypot(b.x - (ball.0 - (gx / gl) * back), b.y - (ball.1 - (gy / gl) * back))
}
/// `x || 1`
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}

/// bot.ts:2549 pushTarget: get behind the ball on the line to `goal`, then drive through it
fn push_target(cx: &mut Ctx, pos: (f64, f64), ball: (f64, f64), goal: (f64, f64)) -> Target {
    let (gx, gy) = (goal.0 - ball.0, goal.1 - ball.1);
    let gl = or1(jsnum::hypot(gx, gy));
    let (ux, uy) = (gx / gl, gy / gl);
    let back = big_r(cx.room) + PHYS.ball_radius + 0.4;
    let behind = (ball.0 - ux * back, ball.1 - uy * back);
    let along = (pos.0 - ball.0) * ux + (pos.1 - ball.1) * uy;
    let off_line = ((pos.0 - ball.0) * uy - (pos.1 - ball.1) * ux).abs();
    let t = |cx: &mut Ctx, x: f64, y: f64, slow: bool| Target { x, y, slow, direct: false, l: None, lined: false, uid: cx.books.uid() };
    if along < -0.2 && off_line < 0.8 {
        return t(cx, ball.0 + ux * 2.0, ball.1 + uy * 2.0, false);
    }
    if along > -0.2 && jsnum::hypot(pos.0 - ball.0, pos.1 - ball.1) < back + 1.2 {
        let side = if (pos.0 - ball.0) * uy - (pos.1 - ball.1) * ux >= 0.0 { 1.0 } else { -1.0 };
        return t(cx, ball.0 - ux * 0.5 + uy * side * (back + 0.8), ball.1 - uy * 0.5 - ux * side * (back + 0.8), false);
    }
    t(cx, behind.0, behind.1, false)
}

/// bot.ts:2737 pickTarget's Rally branch (`room.mapDef.mode === 'rally' && room.puck`): None when it isn't one
pub fn rally_target(bot: &Bot, cx: &mut Ctx, md: &Modes, me: usize) -> Option<Target> {
    let room = cx.room;
    if room.map.def["mode"] != "rally" {
        return None;
    }
    let p = md.puck?;
    let mp = &room.players[me];
    let mb = mp.body.as_ref()?;
    let pos = (mb.x, mb.y);
    let ball = (p.x + p.vx * 0.25, p.y + p.vy * 0.25);
    let theirs = zone_mid(room, other_team(mp.team));
    let mine = zone_mid(room, mp.team);
    let their_goal = (theirs.0, theirs.1);
    let my_goal = (mine.0, mine.1);
    if bot.role == Role::Defense {
        let to_ball = jsnum::hypot(ball.0 - my_goal.0, ball.1 - my_goal.1);
        if to_ball < 9.0 {
            return Some(push_target(cx, pos, ball, their_goal));
        }
        return Some(Target { x: my_goal.0 + (ball.0 - my_goal.0) * 0.3, y: my_goal.1 + (ball.1 - my_goal.1) * 0.3, slow: true, direct: false, l: None, lined: false, uid: cx.books.uid() });
    }
    // one pusher per team, whoever is best placed behind the ball; the rest spread wide for rebounds
    let role_of = |i: usize| -> Option<Role> {
        if i == me {
            Some(bot.role)
        } else {
            cx.bot_of(room.players[i].id).map(|b| b.role)
        }
    };
    let mut attackers: Vec<usize> = (0..room.players.len())
        .filter(|&i| {
            let o = &room.players[i];
            o.team == mp.team && o.is_bot() && o.alive && o.body.is_some() && role_of(i) == Some(Role::Offense)
        })
        .collect();
    super::team::js_sort(&mut attackers, |a, b| behind_distance(room, a, ball, their_goal) - behind_distance(room, b, ball, their_goal));
    if attackers.len() > 1 && room.players[attackers[0]].id != mp.id {
        let gx = their_goal.0 - ball.0;
        let at = attackers.iter().position(|&i| i == me).map_or(-1.0, |k| k as f64);
        let side = if jsnum::rem(at, 2.0) != 0.0 { 1.0 } else { -1.0 };
        let (w, h) = (room.map.w as f64, room.map.h as f64);
        return Some(Target {
            x: clamp(ball.0 + jsnum::sign(gx) * 5.0, 2.0, w - 3.0),
            y: clamp(ball.1 + side * 5.0, 2.0, h - 3.0),
            slow: true,
            direct: false,
            l: None,
            lined: false,
            uid: cx.books.uid(),
        });
    }
    // aim at the top or bottom of the goal, switching every few seconds, so pushes come in at an angle
    let aim_y = their_goal.1 + if jsnum::rem((room.tick as f64 / 240.0).floor(), 2.0) != 0.0 { 1.6 } else { -1.6 };
    Some(push_target(cx, pos, ball, (their_goal.0, aim_y)))
}

/// botKick.ts AIM: how straight at the goal a shot must go, by level
fn aim_of(l: Option<Level>) -> f64 {
    match l {
        Some(Level::Trainee) => 0.4,
        Some(Level::Rookie) => 0.6,
        Some(Level::Regular) => 0.78,
        Some(Level::Elite) => 0.86,
        Some(Level::Expert) => 0.9,
        None => 0.78,
    }
}
/// botKick.ts goalMid (null with no end zone)
fn goal_mid(room: &Room, team: u8) -> Option<(f64, f64)> {
    let (x, y, n) = zone_mid(room, team);
    (n > 0).then_some((x, y))
}

/// shared/kick.ts kickOn
pub fn kick_on(room: &Room) -> bool {
    let d = &room.map.def;
    d["mode"] == "rally" || (d["mode"] == "mini" && d["mini"] == "hockey")
}

/// botKick.ts kickKeys on a Rally map (the big ball: room.puck). Hockey's ball is its mini-game's (mode.kickBody,
/// mode.hold, mode.kickSeen): `ball` and `seen` say it for whoever ports that mini (None: Rally's puck).
pub fn kick_keys(cx: &mut Ctx, md: &Modes, me: usize, keys: i64) -> i64 {
    kick_keys_on(cx, md, me, keys, None, None, false)
}

/// kickKeys with the mode's big ball given (Hockey: kickBody's place, kickSeen's speed, hold(me))
pub fn kick_keys_on(cx: &mut Ctx, md: &Modes, me: usize, keys: i64, mode_ball: Option<(f64, f64)>, seen: Option<(f64, f64)>, hold: bool) -> i64 {
    let room = cx.room;
    let mp = &room.players[me];
    if !kick_on(room) || !mp.alive || room.phase == Phase::Countdown {
        return keys;
    }
    let Some(mb) = mp.body.as_ref() else { return keys };
    let ball = md.puck.map(|p| (p.x, p.y)).or(mode_ball);
    let Some(b) = ball else { return keys };
    if mb.pw.act != 0 || mp.air_z > 0.0 || hold {
        return keys;
    }
    // (room.tick - (me.kickAt ?? -1e9))
    let since = room.tick as f64 - md.kick_at(mp.id).map_or(-1e9, |k| k as f64);
    // (kickInReach's bigR: Rally's own ball, or the mode's: Hockey's puck is the big ball's size)
    let br = if md.puck.is_some() { big_r(room) } else { PHYS.puck_radius };
    if since < KICK_CD as f64 || !(jsnum::hypot(b.0 - mb.x, b.1 - mb.y) - mb.radius - br <= KICK_REACH) {
        return keys;
    }
    if mb.pw.action {
        return keys & !KEY_ACTION;
    }
    let (ax, ay) = (mb.x, mb.y);
    let dl = or1(jsnum::hypot(b.0 - ax, b.1 - ay));
    let (ux, uy) = ((b.0 - ax) / dl, (b.1 - ay) / dl);
    let theirs = goal_mid(room, other_team(mp.team));
    let mine = goal_mid(room, if mp.team != 0 { mp.team } else { 1 });
    if let (Some(_), true) = (theirs, room.map.def["mode"] == "mini") {
        // (botLevelOf: an Expert plays Elite in a mini-game)
        let lvl = if mp.level == Some(Level::Expert) && room.map.mini_cap { Some(Level::Elite) } else { mp.level };
        if hockey_shot(room, me, ux, uy, b, lvl, seen) {
            return keys | KEY_ACTION;
        }
    } else if let Some(g) = theirs {
        let (gx, gy) = (g.0 - b.0, g.1 - b.1);
        let gl = or1(jsnum::hypot(gx, gy));
        if (ux * gx + uy * gy) / gl >= aim_of(mp.level) {
            return keys | KEY_ACTION;
        }
    }
    if let Some(m) = mine {
        let (mx, my) = (b.0 - m.0, b.1 - m.1);
        let ml = or1(jsnum::hypot(mx, my));
        if ml < 10.0 && (ux * mx + uy * my) / ml > 0.3 {
            return keys | KEY_ACTION;
        }
    }
    keys
}

/// botKick.ts hockeyShot (Hockey: a clear shot at the mouth, a pass, a scrum breaker, a puck off the boards)
fn hockey_shot(room: &Room, me: usize, ux: f64, uy: f64, b: (f64, f64), lvl: Option<Level>, seen: Option<(f64, f64)>) -> bool {
    let mp = &room.players[me];
    let mb = mp.body.as_ref().unwrap();
    let (vx, vy) = (mb.vx, mb.vy);
    let sp = jsnum::hypot(vx, vy);
    let (mut kx, mut ky) = (ux, uy);
    if sp > 0.5 && (vx * ux + vy * uy) / sp > 0.0 {
        kx = ux + (vx / sp) * KICK_BEND;
        ky = uy + (vy / sp) * KICK_BEND;
        let kl = or1(jsnum::hypot(kx, ky));
        kx /= kl;
        ky /= kl;
    }
    let zs: Vec<&super::view::Feature> = room.map.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == other_team(mp.team)).collect();
    if zs.is_empty() {
        return false;
    }
    let gx = zs.iter().fold(0.0, |a, f| a + f.cx) / zs.len() as f64;
    let y0 = jsnum::minn(&zs.iter().map(|f| f.cy).collect::<Vec<_>>());
    let y1 = jsnum::maxn(&zs.iter().map(|f| f.cy).collect::<Vec<_>>());
    if (gx - b.0) * kx <= 0.0 {
        return false;
    }
    let t = (gx - b.0) / kx;
    let y = b.1 + ky * t;
    let slack = match lvl {
        Some(Level::Trainee) => 3.0,
        Some(Level::Rookie) => 2.0,
        Some(Level::Regular) => 1.0,
        Some(Level::Elite) => 0.5,
        Some(Level::Expert) => 0.0,
        None => 1.0,
    };
    let fwd = jsnum::sign(gx - b.0) * kx;
    let (mut lane, mut scrum) = (true, false);
    for (i, o) in room.players.iter().enumerate() {
        if i == me || !o.alive {
            continue;
        }
        let Some(q) = o.body.as_ref() else { continue };
        let along = (q.x - b.0) * kx + (q.y - b.1) * ky;
        let off = ((q.x - b.0) * -ky + (q.y - b.1) * kx).abs();
        if along > 0.0 && along < jsnum::min(if o.team == mp.team { 12.0 } else { 6.0 }, t) && off < 1.7 {
            lane = false;
        }
        if o.team != mp.team && jsnum::hypot(q.x - b.0, q.y - b.1) < PHYS.puck_radius + 1.6 {
            scrum = true;
        }
    }
    if lane && y >= y0 - 0.5 - slack && y <= y1 + 0.5 + slack {
        return true;
    }
    for (i, o) in room.players.iter().enumerate() {
        if i == me || o.team != mp.team || !o.alive {
            continue;
        }
        let Some(q) = o.body.as_ref() else { continue };
        if (gx - q.x).abs() > (gx - b.0).abs() - 2.0 {
            continue;
        }
        let along = (q.x - b.0) * kx + (q.y - b.1) * ky;
        let off = ((q.x - b.0) * -ky + (q.y - b.1) * kx).abs();
        if along < 2.0 || along > 16.0 || off > 1.2 {
            continue;
        }
        let open = room.players.iter().all(|e| {
            if e.team == mp.team || !e.alive {
                return true;
            }
            let Some(w) = e.body.as_ref() else { return true };
            let ea = (w.x - b.0) * kx + (w.y - b.1) * ky;
            ea <= 0.0 || ea >= along || ((w.x - b.0) * -ky + (w.y - b.1) * kx).abs() > 1.7
        });
        if open {
            return true;
        }
    }
    if scrum && fwd > 0.5 {
        return true;
    }
    let (cxm, cym) = (room.map.w as f64 / 2.0 - b.0, room.map.h as f64 / 2.0 - b.1);
    let cl = or1(jsnum::hypot(cxm, cym));
    let edge = cxm.abs() > room.map.w as f64 / 2.0 - 6.0 || cym.abs() > room.map.h as f64 / 2.0 - 4.0;
    match seen {
        Some(pv) => jsnum::hypot(pv.0, pv.1) < 1.2 && edge && (kx * cxm + ky * cym) / cl > 0.4,
        None => false,
    }
}
