use serde_json::Value;

use super::bot::{Ctx, Target};
use super::consts::{TEAM_BLUE, TEAM_RED};
use super::jsnum::hypot;
use super::m2_pending::{cov, live, pt, spreading, target, MiniBase, Pt};
use super::rng::Rng;
use super::view::FeatType;
use super::world::{Phase, Room};

/// Tilt maze's mode object as the brain's copy keeps it (its bots read only the map)
#[derive(Default)]
pub struct Tilt {
    pub base: MiniBase,
}

impl Tilt {
    /// modeFromState: Mini.brainIn(b.s, b.x)
    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let _ = self.base.brain_in_head(room.phase);
        self.base.brain_in_tail(room.phase, &b["s"]);
    }
    /// botTarget(me): None undefined, Some(None) null
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        if room.players[me].body.is_none() {
            cov(40);
            return None;
        }
        if room.phase == Phase::Countdown {
            cov(41);
            return Some(None);
        }
        let z: Vec<_> = room.map.features.iter().filter(|f| f.kind == FeatType::Endzone).collect();
        if z.is_empty() {
            cov(42);
            return None;
        }
        cov(43);
        let n = z.len() as f64;
        let x = z.iter().fold(0.0, |a, f| a + f.cx) / n;
        let y = z.iter().fold(0.0, |a, f| a + f.cy) / n;
        Some(Some(target(cx, x, y, false)))
    }
}

/// netXOf: the net, the wall column standing in the middle of the floor (a two-wide net: its middle)
pub fn net_x_of(room: &Room) -> f64 {
    let m = &room.map;
    let (w, h) = (m.w as i64, m.h as i64);
    let y = h - 2;
    let wall = |x: f64| -> bool { x.fract() == 0.0 && x >= 0.0 && y >= 0 && m.grid.get(y as usize).and_then(|r| r.get(x as usize)) == Some(&'#') };
    let (mut best, mut bd) = (w as f64 / 2.0, f64::INFINITY);
    for x in 2..(w - 2) {
        if wall(x as f64) && (x as f64 + 0.5 - w as f64 / 2.0).abs() < bd {
            bd = (x as f64 + 0.5 - w as f64 / 2.0).abs();
            best = x as f64;
        }
    }
    if wall(best + 1.0) {
        best + 1.0
    } else {
        best + 0.5
    }
}

/// Volleyball's mode object as the brain's copy keeps it: the ball (its body's place and speed, active or not) and the
/// data (wait, serve; the pause is the room's)
pub struct Volley {
    pub base: MiniBase,
    net_x: f64,
    active: bool,
    bx: f64,
    by: f64,
    bvx: f64,
    bvy: f64,
    wait: bool,
    serve: u8,
}

/// shared/minis/volley.ts VOLLEY: the ball's radius, its share of the map's gravity (volley.rs GRAVITY; 0.3 before
/// volleyball-fast), its damping
const VOLLEY_R: f64 = 0.42;
const VOLLEY_GRAVITY: f64 = 1.0;
const VOLLEY_DAMPING: f64 = 0.05;

impl Volley {
    /// the constructor: the net, the ball made at (w / 2, 4) and put away
    pub fn new(room: &Room) -> Volley {
        Volley { base: MiniBase::default(), net_x: net_x_of(room), active: false, bx: room.map.w as f64 / 2.0, by: 4.0, bvx: 0.0, bvy: 0.0, wait: true, serve: TEAM_RED as u8 }
    }
    /// modeFromState: Mini.brainIn (prepare: setup's serve by a coin toss on the brain random, once), fromData (the
    /// rally's wait and serve), extraIn (the ball: place and speed, or put away)
    pub fn brain_in(&mut self, room: &Room, b: &Value, rng: &mut Rng) {
        let head = self.base.brain_in_head(room.phase);
        if head.setup {
            let t = if rng.random() < 0.5 { TEAM_RED as u8 } else { TEAM_BLUE as u8 };
            self.serve_ball(room, t);
        }
        self.base.brain_in_tail(room.phase, &b["s"]);
        let d = &b["s"]["data"];
        if d.is_object() {
            self.wait = d["wait"].as_bool() == Some(true);
            self.serve = d["serve"].as_f64().unwrap_or(f64::NAN) as u8;
        }
        let x = &b["x"];
        if x.is_null() {
            return;
        }
        match x["b"].as_array() {
            Some(a) => {
                let n = |i: usize| a.get(i).and_then(|v| v.as_f64()).unwrap_or(f64::NAN);
                self.active = true;
                (self.bx, self.by, self.bvx, self.bvy) = (n(0), n(1), n(2), n(3));
            }
            None => self.active = false,
        }
    }
    /// landing(side): where the ball comes down on this side (its flight without hits), None if on the other side
    fn landing(&self, room: &Room, side: u8) -> Option<f64> {
        let m = &room.map;
        let (w, h) = (m.w as f64, m.h as f64);
        let (mut x, mut y, mut vx, mut vy) = (self.bx, self.by, self.bvx, self.bvy);
        let g = if self.wait { 0.0 } else { m.gravity * VOLLEY_GRAVITY };
        let k = 1.0 / (1.0 + VOLLEY_DAMPING / 60.0);
        let floor = h - 1.5;
        for _ in 0..240 {
            vy += g / 60.0;
            vx *= k;
            vy *= k;
            x += vx / 60.0;
            y += vy / 60.0;
            if x < 1.0 + VOLLEY_R || x > w - 1.0 - VOLLEY_R {
                vx = -vx;
            }
            if y >= floor - 0.6 {
                let s = if x < self.net_x { TEAM_RED as u8 } else { TEAM_BLUE as u8 };
                return (s == side).then_some(x);
            }
        }
        None
    }
    /// serve(team): the ball hangs over the serving side's court (its serve mark, else over the middle of its court)
    fn serve_ball(&mut self, room: &Room, team: u8) {
        let sv = room.map.def["marks"].as_array().into_iter().flatten().find(|m| m["k"].as_str() == Some("serve") && m["team"].as_f64() == Some(team as f64));
        let w = room.map.w as f64;
        let x = match sv {
            Some(m) => m["x"].as_f64().unwrap_or(f64::NAN),
            None => {
                if team == TEAM_RED as u8 {
                    self.net_x / 2.0
                } else {
                    (self.net_x + w) / 2.0
                }
            }
        };
        let y = match sv {
            Some(m) => m["y"].as_f64().unwrap_or(f64::NAN),
            None => room.map.h as f64 - 3.6,
        };
        self.active = true;
        self.bx = x;
        self.by = y;
        self.bvx = 0.0;
        self.bvy = 0.0;
        self.wait = true;
        self.serve = team;
    }
    /// Mini.start: prepare (setup: a serve by a coin toss, the brain random's draw), on, the clock, then begin (the serve
    /// again for the side that has it)
    pub fn start(&mut self, room: &mut Room, rng: &mut Rng) {
        if self.base.start(room, 75.0) {
            cov(54);
            let t = if rng.random() < 0.5 { TEAM_RED as u8 } else { TEAM_BLUE as u8 };
            self.serve_ball(room, t);
        }
        let s = self.serve;
        self.serve_ball(room, s);
    }
    /// botTarget(me): None undefined, Some(None) null
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        let b = room.players[me].body.as_ref()?;
        if room.phase == Phase::Countdown {
            cov(55);
            return Some(None);
        }
        let side = room.players[me].team;
        let to_net = if side == TEAM_RED as u8 { 1.0 } else { -1.0 };
        let (w, h) = (room.map.w as f64, room.map.h as f64);
        let home = if side == TEAM_RED as u8 { self.net_x / 2.0 } else { (self.net_x + w) / 2.0 };
        let floor = h - 1.5;
        if !self.active {
            cov(56);
            return Some(Some(target(cx, home, floor, false)));
        }
        let q = (self.bx, self.by);
        let posm = (b.x, b.y);
        let mut mates: Vec<usize> = live(room).filter(|&i| room.players[i].team == side).collect();
        let px = |i: usize| room.players[i].body.as_ref().unwrap().x;
        super::team::js_sort(&mut mates, |a, c| (px(a) - q.0).abs() - (px(c) - q.0).abs());
        let nearest = mates.first().copied();
        // (court: the ones not on the ball each a spot of their own across our court, BOT_FLAGS.spread)
        let court = |base: &mut MiniBase| -> Option<Pt> {
            let rest: Vec<usize> = mates.iter().copied().filter(|&p| Some(p) != nearest).collect();
            if !spreading(room, side) || rest.len() < 2 {
                return None;
            }
            let back = if side == TEAM_RED as u8 { 1.5 } else { w - 1.5 };
            let net = self.net_x - to_net * 1.5;
            let n = rest.len() as f64;
            let spots: Vec<Pt> = (0..rest.len()).map(|i| pt(net + ((back - net) * (i as f64 + 0.5)) / n, floor)).collect();
            base.claim(room, &format!("court{side}"), me, &rest, &spots, 1.0)
        };
        // (a serve)
        if self.wait {
            if self.serve != side || nearest != Some(me) {
                let c = if nearest != Some(me) { court(&mut self.base) } else { None };
                cov(57);
                return Some(Some(match c {
                    Some(p) => target(cx, p.x, p.y, false),
                    None => target(cx, home - to_net * 3.0, floor, false),
                }));
            }
            cov(58);
            return Some(Some(if hypot(q.0 - posm.0, q.1 - posm.1) < 3.0 { target(cx, q.0 - to_net * 0.35, q.1 + 0.2, true) } else { target(cx, q.0 - to_net * 1.2, floor, false) }));
        }
        // (in play: under where it comes down on our side; the others to their spots or between it and home)
        let Some(land) = self.landing(room, side) else {
            return Some(Some(target(cx, home + if room.players[me].id % 2 != 0 { 2.0 } else { -2.0 }, floor, false)));
        };
        if nearest != Some(me) {
            let c = court(&mut self.base);
            return Some(Some(match c {
                Some(p) => target(cx, p.x, p.y, false),
                None => target(cx, (land + home) / 2.0 - to_net * 2.0, floor, false),
            }));
        }
        if hypot(q.0 - posm.0, q.1 - posm.1) < 2.6 {
            return Some(Some(target(cx, q.0 - to_net * 0.35, q.1 + 0.25, true)));
        }
        Some(Some(target(cx, land - to_net * 0.6, floor, false)))
    }
}

/* ---------- Basketball (minis/groupF.ts Hoops; hoopBot.ts; shared/eggball.ts HOOP, hoopsOf, throughHoop) ---------- */

/// shared/eggball.ts HOOP: the ball's share of the map's gravity, a throw's speed, its damping (sameDamping(0.12))
const HOOP_GRAVITY: f64 = 0.38;
const HOOP_THROW_SPEED: f64 = 9.0;
fn hoop_damping() -> f64 {
    0.12 / (1.0 - 0.12 / 60.0)
}
/// constants.ts DT
const DT: f64 = 1.0 / 60.0;

/// shared/eggball.ts Hoop: a run of end zone tiles in a row, its top edge the line the ball drops through
#[derive(Clone, Copy, Debug)]
pub struct Hoop {
    pub x0: f64,
    pub x1: f64,
    pub y: f64,
    pub team: u8,
}

/// shared/eggball.ts hoopsOf (the ground's end zone tiles, by row then column, each run of one team one hoop)
pub fn hoops_of(m: &super::view::ParsedMap) -> Vec<Hoop> {
    let mut cells: Vec<(i32, i32, u8)> = m.features.iter().filter(|f| f.kind == FeatType::Endzone && !f.layer.is_some_and(|l| l != 0)).map(|f| (f.x, f.y, f.team)).collect();
    cells.sort_by(|a, b| a.1.cmp(&b.1).then(a.0.cmp(&b.0)));
    let mut out: Vec<Hoop> = vec![];
    for (x, y, team) in cells {
        match out.last_mut() {
            Some(l) if l.y == y as f64 && l.x1 == x as f64 && l.team == team => l.x1 = x as f64 + 1.0,
            _ => out.push(Hoop { x0: x as f64, x1: x as f64 + 1.0, y: y as f64, team }),
        }
    }
    out
}
/// shared/eggball.ts hoopsFor: the hoops `team` scores in (the other team's, and any neutral one)
pub fn hoops_for(h: &[Hoop], team: u8) -> Vec<Hoop> {
    h.iter().copied().filter(|h| h.team == 0 || h.team != team).collect()
}
/// shared/eggball.ts throughHoop: the ball's middle crossing a hoop's top line going down, inside the opening; -1 none
pub fn through_hoop(hoops: &[Hoop], ax: f64, ay: f64, bx: f64, by: f64) -> i32 {
    if by <= ay {
        return -1;
    }
    let r = super::s2_egg::egg_radius();
    for (i, h) in hoops.iter().enumerate() {
        if !(ay < h.y && by >= h.y) {
            continue;
        }
        let k = (h.y - ay) / (by - ay);
        let x = ax + (bx - ax) * k;
        if x > h.x0 + r * 0.5 && x < h.x1 - r * 0.5 {
            return i as i32;
        }
    }
    -1
}

/// hoopBot.ts solid: off the map or a solid tile (diagonals are not)
fn hsolid(m: &super::view::ParsedMap, x: f64, y: f64) -> bool {
    let (cx, cy) = (x.floor(), y.floor());
    if !(cy >= 0.0 && cy < m.h as f64 && cx >= 0.0 && cx < m.w as f64) {
        return true;
    }
    super::view::is_solid_char(m.grid[cy as usize][cx as usize])
}

/// hoopBot.ts arc: a throw from `from` along d, where it is each tick (stops at a wall), up to `ticks`
fn arc(room: &Room, from: (f64, f64), d: (f64, f64), ticks: usize) -> Vec<(f64, f64)> {
    let m = &room.map;
    let g = m.gravity * HOOP_GRAVITY;
    let (mut x, mut y, mut vx, mut vy) = (from.0, from.1, d.0 * HOOP_THROW_SPEED, d.1 * HOOP_THROW_SPEED);
    let k = 1.0 / (1.0 + DT * hoop_damping());
    let mut out = vec![(x, y)];
    let r = super::s2_egg::egg_radius() + 0.04;
    for _ in 0..ticks {
        vy += g * DT;
        vx *= k;
        vy *= k;
        x += vx * DT;
        y += vy * DT;
        if hsolid(m, x, y) || hsolid(m, x + r, y) || hsolid(m, x - r, y) || hsolid(m, x, y + r) || hsolid(m, x, y - r) || hsolid(m, x + r * 0.7, y + r * 0.7) || hsolid(m, x - r * 0.7, y + r * 0.7) {
            break;
        }
        out.push((x, y));
    }
    out
}

/// hoopBot.ts dropsIn: a ball in the air at (x, y) moving (vx, vy) drops through a hoop `team` scores in on its own
pub fn drops_in(room: &Room, mut x: f64, mut y: f64, mut vx: f64, mut vy: f64, team: u8) -> bool {
    let hoops = hoops_for(&hoops_of(&room.map), team);
    if hoops.is_empty() {
        return false;
    }
    let g = room.map.gravity * HOOP_GRAVITY;
    let k = 1.0 / (1.0 + DT * hoop_damping());
    for _ in 0..360 {
        vy += g * DT;
        vx *= k;
        vy *= k;
        let (nx, ny) = (x + vx * DT, y + vy * DT);
        if through_hoop(&hoops, x, y, nx, ny) >= 0 {
            return true;
        }
        if hsolid(&room.map, nx, ny) {
            return false;
        }
        x = nx;
        y = ny;
    }
    false
}

/// a throw's way at `a` degrees above the level toward `side` ([cos r * side, -sin r])
fn way(a: f64, side: f64) -> (f64, f64) {
    let r = (a * std::f64::consts::PI) / 180.0;
    (super::jsnum::cos(r) * side, -super::jsnum::sin(r))
}

/// hoopBot.ts shotAt: the throw angle that drops through the nearest hoop `team` scores in from here: the quickest
/// that drops in well inside the rim, else the surest; None
fn shot_at(cx: &mut Ctx, from: (f64, f64), team: u8) -> Option<(f64, f64)> {
    let mut hoops = hoops_for(&hoops_of(&cx.room.map), team);
    if hoops.is_empty() {
        return None;
    }
    super::team::js_sort(&mut hoops, |a, b| ((a.x0 + a.x1) / 2.0 - from.0).abs() - ((b.x0 + b.x1) / 2.0 - from.0).abs());
    let h = hoops[0];
    let side = if (h.x0 + h.x1) / 2.0 >= from.0 { 1.0 } else { -1.0 };
    let mut best: Option<((f64, f64), f64)> = None;
    let mut quick: Option<((f64, f64), usize)> = None;
    let room0 = (h.x1 - h.x0) / 2.0 - super::s2_egg::egg_radius();
    let mut a = 25.0;
    while a <= 85.0 {
        let d = way(a, side);
        let start = super::s2_egg::egg_throw_start(cx, from, d);
        let p = arc(cx.room, start, d, 320);
        for i in 1..p.len() {
            if through_hoop(&hoops, p[i - 1].0, p[i - 1].1, p[i].0, p[i].1) >= 0 {
                let dy = p[i].1 - p[i - 1].1;
                let k = (h.y - p[i - 1].1) / if dy == 0.0 || dy.is_nan() { 1.0 } else { dy };
                let x = p[i - 1].0 + (p[i].0 - p[i - 1].0) * k;
                let miss = (x - (h.x0 + h.x1) / 2.0).abs();
                if best.is_none_or(|b| miss < b.1) {
                    best = Some((d, miss));
                }
                if miss < room0 * 0.6 && quick.is_none_or(|q| i < q.1) {
                    quick = Some((d, i));
                }
                break;
            }
        }
        a += 2.5;
    }
    quick.map(|q| q.0).or(best.map(|b| b.0))
}

/// hoopBot.ts passTo: a throw whose arc passes within reach of `to` (the soonest), or None
fn pass_to(cx: &mut Ctx, from: (f64, f64), to: (f64, f64)) -> Option<(f64, f64)> {
    let side = if to.0 >= from.0 { 1.0 } else { -1.0 };
    let mut best: Option<((f64, f64), usize)> = None;
    let reach = super::s2_egg::catch_dist() + 0.35;
    let mut a = -10.0;
    while a <= 75.0 {
        let d = way(a, side);
        let start = super::s2_egg::egg_throw_start(cx, from, d);
        let p = arc(cx.room, start, d, 90);
        if let Some(i) = p.iter().position(|q| hypot(q.0 - to.0, q.1 - to.1) < reach) {
            if best.is_none_or(|b| i < b.1) {
                best = Some((d, i));
            }
        }
        a += 5.0;
    }
    best.map(|b| b.0)
}

/// hoopBot.ts hoopBotThrow: shoot when a shot drops in from here, else pass to a teammate nearer the hoop an arc
/// reaches, else (pressed) throw it up the way of the hoop, else hold on. `tactics`: the holder's skill (me.bot)
pub fn hoop_bot_throw(cx: &mut Ctx, me: usize, tactics: Option<i32>) -> Option<(f64, f64)> {
    let room: &Room = cx.room;
    let b = room.players[me].body.as_ref()?;
    let pos = (b.x, b.y);
    let team = room.players[me].team;
    let hoops = hoops_for(&hoops_of(&room.map), team);
    let h0 = *hoops.first()?;
    let (hx, hy) = ((h0.x0 + h0.x1) / 2.0, h0.y);
    let dist = hypot(hx - pos.0, hy - pos.1);
    let range = tactics.map_or(11.0, |t| 9.0 + t as f64 * 2.0);
    if dist < range {
        cov(61);
        if let Some(d) = shot_at(cx, pos, team) {
            cov(62);
            return Some(d);
        }
    }
    let room: &Room = cx.room;
    let at = |i: usize| -> (f64, f64) {
        let b = room.players[i].body.as_ref().unwrap();
        (b.x, b.y)
    };
    let enemies: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].team != team && room.players[i].team != 0 && room.players[i].alive && room.players[i].body.is_some()).collect();
    let pressed = enemies.iter().any(|&e| hypot(at(e).0 - pos.0, at(e).1 - pos.1) < 2.0);
    for t in 0..room.players.len() {
        let p = &room.players[t];
        if t == me || p.team != team || !p.alive || p.body.is_none() {
            continue;
        }
        let q = at(t);
        if hypot(hx - q.0, hy - q.1) > dist - if pressed { -2.0 } else { 2.0 } {
            continue;
        }
        if enemies.iter().any(|&e| hypot(at(e).0 - q.0, at(e).1 - q.1) < 1.6) {
            continue;
        }
        if let Some(d) = pass_to(cx, pos, q) {
            cov(63);
            return Some(d);
        }
    }
    if !pressed {
        return None;
    }
    // (eggball.ts unit)
    let (x, y) = (hx - pos.0, -(hy - pos.1).abs() - 2.0);
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let l = hypot(x, y);
    (l > 1e-6).then(|| (x / l, y / l))
}

/// Basketball's mode object as the brain's copy keeps it: nothing of its own (the ball is room.egg, from the state's egg
/// block: Books.egg; GRAV_MINIS send no mode block)
#[derive(Default)]
pub struct Hoops {
    pub base: MiniBase,
}

impl Hoops {
    /// hoop(team): the middle of the top of the hoop `team` scores in (none: near the right end, halfway up)
    fn hoop(room: &Room, team: u8) -> Pt {
        match hoops_for(&hoops_of(&room.map), team).first() {
            Some(h) => pt((h.x0 + h.x1) / 2.0, h.y),
            None => pt(room.map.w as f64 - 4.0, room.map.h as f64 / 2.0),
        }
    }
    /// floorY(x): the height of a ball resting on the floor under x
    fn floor_y(room: &Room, x: f64) -> f64 {
        let m = &room.map;
        let cx = 1.0f64.max((m.w as f64 - 2.0).min(x.floor())) as usize;
        let mut y = m.h as i64 - 2;
        while y > 0 {
            let yy = y as usize;
            if m.grid[yy][cx] != '#' && m.grid.get(yy + 1).and_then(|r| r.get(cx)) == Some(&'#') {
                return y as f64 + 0.5;
            }
            y -= 1;
        }
        m.h as f64 - 1.5
    }
    /// botTarget(me): None undefined, Some(None) null
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        let pos = {
            let b = room.players[me].body.as_ref()?;
            (b.x, b.y)
        };
        // (the egg's body as the last state placed it; before any, where it was made: the map's egg spot)
        let st = cx.books.egg.egg.unwrap_or_else(|| {
            let (x, y) = room.map.features.iter().find(|f| f.kind == FeatType::Egg).map_or((room.map.w as f64 / 2.0, room.map.h as f64 / 2.0), |f| (f.cx, f.cy));
            super::s2_egg::EggWire { phase: 0, holder: 0, thrower: 0, thrown_at: 0, until: 0, kick: 0, active: true, x, y, vx: 0.0, vy: 0.0 }
        });
        if room.phase == Phase::Countdown || st.phase != 0 {
            return Some(None);
        }
        let team = room.players[me].team;
        let w = room.map.w as f64;
        let hoop = Self::hoop(room, team);
        let side = if hoop.x > w / 2.0 { -1.0 } else { 1.0 };
        let ours = Self::hoop(room, if team == TEAM_RED as u8 { TEAM_BLUE as u8 } else { TEAM_RED as u8 });
        let oside = if ours.x > w / 2.0 { -1.0 } else { 1.0 };
        let mates: Vec<usize> = live(room).filter(|&i| room.players[i].team == team).collect();
        let holder = if st.holder != 0 { room.pidx(st.holder) } else { None };
        let mut others: Vec<usize> = mates.iter().copied().filter(|&p| Some(p) != holder).collect();
        super::team::js_sort(&mut others, |a, b| room.players[a].id as f64 - room.players[b].id as f64);
        let slot = others.iter().position(|&p| p == me).map_or(-1.0, |i| i as f64);
        let at = |x: f64| -> Option<Option<Target>> { Some(Some(Target { x, y: Self::floor_y(room, x), ..Target::default() })) };
        let my_id = room.players[me].id as f64;
        if holder == Some(me) {
            let r = at(hoop.x + side * (4.0 + (my_id % 3.0) * 1.5));
            return r.map(|t| t.map(|t| Target { uid: cx.books.uid(), ..t }));
        }
        let x = if let Some(h) = holder.filter(|&h| room.players[h].body.is_some()) {
            if room.players[h].team == team {
                hoop.x + side * (2.5 + slot * 2.5)
            } else {
                let hp = { let (x, y) = super::seen::place_ahead(cx, h, 0.25); pt(x, y) };
                let room: &Room = cx.room;
                let mut chasers = mates.clone();
                let px = |i: usize| room.players[i].body.as_ref().unwrap().x;
                super::team::js_sort(&mut chasers, |a, b| (px(a) - hp.x).abs() - (px(b) - hp.x).abs());
                if chasers.iter().position(|&p| p == me).is_some_and(|i| i < 2) {
                    let direct = hypot(hp.x - pos.0, hp.y - pos.1) < 3.0;
                    return Some(Some(target(cx, hp.x, hp.y, direct)));
                }
                ours.x + oside * 1.8
            }
        } else {
            // (loose: our own shot on its way in, let it drop and wait to the side; else the nearest two go for it)
            let thrower = if st.thrower != 0 { room.pidx(st.thrower) } else { None };
            if thrower.is_some_and(|t| room.players[t].team == team) && drops_in(room, st.x, st.y, st.vx, st.vy, team) {
                if thrower == Some(me) {
                    hoop.x + side * 9.0
                } else {
                    hoop.x + side * (3.0 + slot * 1.5)
                }
            } else {
                let a = (st.x + st.vx * 0.3, st.y + st.vy * 0.3);
                let mut order = mates.clone();
                let px = |i: usize| room.players[i].body.as_ref().unwrap().x;
                super::team::js_sort(&mut order, |p, c| (px(p) - a.0).abs() - (px(c) - a.0).abs());
                if order.iter().position(|&p| p == me).is_some_and(|i| i < 2) {
                    return Some(Some(Target { x: a.0, y: a.1, uid: cx.books.uid(), ..Target::default() }));
                }
                hoop.x + side * (3.0 + slot * 2.0)
            }
        };
        let r = at(x);
        r.map(|t| t.map(|t| Target { uid: cx.books.uid(), ..t }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn court(extra: &[(&str, Value)]) -> Value {
        let mut d = serde_json::json!({ "id": "h", "mode": "mini", "mini": "hoops", "gravity": 11, "tiles": [
            "################",
            "#..............#",
            "#.#[[........]]#",
            "#..............#",
            "#1.....e......3#",
            "################",
        ] });
        for (k, v) in extra {
            d[*k] = v.clone();
        }
        d
    }

    /// Basketball is played on a map whose throws s2_egg.rs's walls fly, side-view or (tsoff-7) with its gravity taken
    /// off; hoopsOf reads each run of one team's end zone tiles as one hoop
    #[test]
    fn hoops_plays_and_hoops_of() {
        let s = serde_json::json!({});
        assert!(super::super::s2_m2::plays(&court(&[]), &s, &["elite"]));
        assert!(super::super::s2_m2::plays(&court(&[("gravity", Value::from(0))]), &s, &["elite"]));
        assert!(super::super::s2_m2::plays(&court(&[("objects", serde_json::json!([{ "kind": "bumper", "x": 3.5, "y": 3.5 }]))]), &s, &["elite"]));
        let mut q = court(&[]);
        q["tiles"][3] = Value::from("#......q.......#");
        assert!(super::super::s2_m2::plays(&q, &s, &["elite"]));
        let m = super::super::view::ParsedMap::parse(&court(&[]));
        let h = hoops_of(&m);
        assert_eq!(h.len(), 2);
        assert_eq!((h[0].x0, h[0].x1, h[0].y, h[0].team), (3.0, 5.0, 2.0, 1));
        assert_eq!((h[1].x0, h[1].x1, h[1].y, h[1].team), (13.0, 15.0, 2.0, 2));
        // (red scores in blue's hoop)
        assert_eq!(hoops_for(&h, 1)[0].x0, 13.0);
        let theirs = hoops_for(&h, 1);
        assert_eq!(through_hoop(&theirs, 13.9, 1.9, 14.0, 2.1), 0);
        assert_eq!(through_hoop(&theirs, 14.0, 2.1, 13.9, 1.9), -1);
        assert_eq!(through_hoop(&theirs, 3.9, 1.9, 4.0, 2.1), -1);
    }
}
