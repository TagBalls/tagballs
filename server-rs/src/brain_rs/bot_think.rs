//! bot.ts's think side (W1): the per-room books bot.ts keeps in module WeakMaps keyed by the room (seeBalls' SEEN,
//! grabSeen's GRABS, thinkTurn's thinks) and the helpers decide reads (rethinkSig, farFromAction, rethink, enemyWithin,
//! onHeels, foesSeen, isOpener, clampI). think and decide follow here as W2 to W4's pieces land.
use super::bot::{Bot, Ctx, Role};
use super::jsnum::hypot;
use super::world::Room;

const FAR_PAST: i64 = -1_000_000_000;

/// bot.ts seeBalls' entry for a ball: this tick's place and the last one, and the ticks they were seen
#[derive(Clone, Copy, Debug)]
pub struct SeenBall {
    pub x: f64,
    pub y: f64,
    pub px: f64,
    pub py: f64,
    pub at: i64,
    pub pat: i64,
}
/// bot.ts Seen (one a room)
#[derive(Default)]
pub struct Seen {
    pub tick: Option<i64>,
    pub balls: Vec<(u8, SeenBall)>,
    pub rest: Vec<(u8, i64)>,
}
impl Seen {
    pub fn rest_of(&self, id: u8) -> Option<i64> {
        self.rest.iter().find(|r| r.0 == id).map(|r| r.1)
    }
}

/// bot.ts seeBalls: once a tick per room, every live ball's place, and the people at rest
pub fn see_balls<'a>(books: &'a mut super::bot::Books, room: &Room) -> &'a Seen {
    let s = &mut books.seen;
    if s.tick == Some(room.tick) {
        return s;
    }
    s.tick = Some(room.tick);
    for p in &room.players {
        let Some(b) = p.body.as_ref().filter(|_| p.alive) else { continue };
        let i = match s.balls.iter().position(|e| e.0 == p.id) {
            Some(i) => i,
            None => {
                s.balls.push((p.id, SeenBall { x: b.x, y: b.y, px: b.x, py: b.y, at: FAR_PAST, pat: FAR_PAST }));
                s.balls.len() - 1
            }
        };
        let e = &mut s.balls[i].1;
        e.px = e.x;
        e.py = e.y;
        e.pat = e.at;
        e.x = b.x;
        e.y = b.y;
        e.at = room.tick;
        if !p.is_bot() {
            let v = seen_vel(s, p.id);
            if v.0 * v.0 + v.1 * v.1 < 0.16 {
                match s.rest.iter_mut().find(|r| r.0 == p.id) {
                    Some(r) => r.1 = room.tick,
                    None => s.rest.push((p.id, room.tick)),
                }
            }
        }
    }
    s
}
/// bot.ts seenVel: a ball's speed from its places this tick and the last time seen (at most 3 ticks before; else, or
/// moved more than two tiles a tick, at rest)
pub fn seen_vel(s: &Seen, id: u8) -> (f64, f64) {
    let Some(e) = s.balls.iter().find(|e| e.0 == id).map(|e| e.1) else { return (0.0, 0.0) };
    if Some(e.at) != s.tick {
        return (0.0, 0.0);
    }
    let n = e.at - e.pat;
    if !(1..=3).contains(&n) {
        return (0.0, 0.0);
    }
    let (dx, dy) = (e.x - e.px, e.y - e.py);
    let nf = n as f64;
    if dx * dx + dy * dy > 4.0 * nf * nf {
        return (0.0, 0.0);
    }
    ((dx * 60.0) / nf, (dy * 60.0) / nf)
}

/// bot.ts GRABS (one a room)
#[derive(Default)]
pub struct Grabs {
    pub tick: Option<i64>,
    /// flag feature -> (carrier id, the tick it was first seen holding it)
    pub by: Vec<(usize, u8, i64)>,
}
/// bot.ts grabSeen: the tick flag fi's carrier id was first seen holding it, or -1e9 (fi None: just note this tick)
pub fn grab_seen(books: &mut super::bot::Books, room: &Room, fi: Option<usize>, id: u8) -> i64 {
    let g = &mut books.grabs;
    if g.tick != Some(room.tick) {
        g.tick = Some(room.tick);
        for &f in &room.map.flags {
            let c = room.carrier_of(f);
            let e = g.by.iter().position(|e| e.0 == f);
            match (c, e) {
                (None, Some(i)) => {
                    g.by.remove(i);
                }
                (None, None) => {}
                (Some(c), Some(i)) if g.by[i].1 != c => g.by[i] = (f, c, room.tick),
                (Some(_), Some(_)) => {}
                (Some(c), None) => g.by.push((f, c, room.tick)),
            }
        }
    }
    match fi.and_then(|fi| g.by.iter().find(|e| e.0 == fi)) {
        Some(e) if e.1 == id => e.2,
        _ => FAR_PAST,
    }
}

/// bot.ts turn's books (thinks: THINK_CAP full thinks a room a tick, PERF_ON)
#[derive(Default)]
pub struct Turn {
    pub tick: Option<i64>,
    pub n: i64,
    pub late: i64,
    pub late_next: i64,
}
pub const THINK_CAP: i64 = 6;
/// bot.ts turn: a turn this tick out of `cap`; a bot kept waiting last time goes before anyone newly due
pub fn turn(s: &mut Turn, tick: i64, late: bool, cap: i64) -> bool {
    if s.tick != Some(tick) {
        // (a new books entry starts at this tick with nothing used, as one already there that moves on)
        if s.tick.is_some() {
            s.late = s.late_next;
        }
        s.tick = Some(tick);
        s.n = 0;
        s.late_next = 0;
    }
    if late {
        s.late = (s.late - 1).max(0);
    }
    if s.n + (if late { 0 } else { s.late }) < cap {
        s.n += 1;
        return true;
    }
    s.late_next += 1;
    false
}

/// botMap.ts searchSpent: the cells this room's route searches took off the open list this tick (one room a BotData,
/// so the map's own count stands for the TypeScript's global one)
pub fn search_spent(books: &mut super::bot::Books, data: &super::map::BotData, tick: i64) -> f64 {
    if books.spent.map_or(true, |s| s.0 != tick) {
        books.spent = Some((tick, data.search_pops));
    }
    data.search_pops - books.spent.unwrap().1
}

/// bot.ts rethinkSig: who holds each flag and whether we're alive, as one number
pub fn rethink_sig(room: &Room, me: usize) -> i32 {
    let mut h: i64 = if room.players[me].alive { 1 } else { 2 };
    for &f in &room.map.flags {
        let c = room.carrier_of(f).map_or(-1, |c| c as i64);
        h = (h * 31 + c + 2) as i32 as i64;
    }
    // (Eggball: who holds the egg and its phase)
    if let Some((holder, phase)) = room.egg {
        h = (h * 31 + holder as i64 + [0, 256, 512][phase as usize % 3]) as i32 as i64;
    }
    h as i32
}

/// bot.ts farFromAction (EFFORT): not carrying, no enemy within 12 tiles, no carrier within 15, no flag within 10
pub fn far_from_action(room: &Room, me: usize) -> bool {
    let m = &room.players[me];
    let Some(b) = m.body.as_ref() else { return false };
    if m.carrying >= 0 {
        return false;
    }
    let (qx, qy) = (b.x, b.y);
    for (i, o) in room.players.iter().enumerate() {
        let Some(ob) = o.body.as_ref() else { continue };
        if i == me || !o.alive {
            continue;
        }
        let d2 = (ob.x - qx) * (ob.x - qx) + (ob.y - qy) * (ob.y - qy);
        if (o.team != m.team && d2 < 144.0) || (o.carrying >= 0 && d2 < 225.0) {
            return false;
        }
    }
    for &fi in &room.map.flags {
        let f = &room.map.features[fi];
        if (f.cx - qx) * (f.cx - qx) + (f.cy - qy) * (f.cy - qy) < 100.0 {
            return false;
        }
    }
    true
}

/// bot.ts enemyWithin: an enemy within r tiles of (px, py), on our floor
pub fn enemy_within(room: &Room, me: usize, px: f64, py: f64, r: f64) -> bool {
    let m = &room.players[me];
    let fl = m.body.as_ref().map_or(0, |b| b.floor);
    for o in &room.players {
        let Some(b) = o.body.as_ref() else { continue };
        if o.team == m.team || !o.alive || o.spare || b.floor != fl {
            continue;
        }
        if (b.x - px).abs() < r && (b.y - py).abs() < r && hypot(b.x - px, b.y - py) < r {
            return true;
        }
    }
    false
}

/// bot.ts onHeels: an enemy within 4 tiles of (px, py)
pub fn on_heels(room: &Room, me: usize, px: f64, py: f64) -> bool {
    let team = room.players[me].team;
    room.players.iter().any(|o| o.team != team && o.alive && o.body.as_ref().map_or(false, |b| hypot(b.x - px, b.y - py) < 4.0))
}

/// bot.ts clampI
#[inline]
pub fn clamp_i(v: i64, a: i64, b: i64) -> i64 {
    super::jsnum::max(a as f64, super::jsnum::min(b as f64, v as f64)) as i64
}

/// constants.ts otherTeam (red and blue)
#[inline]
pub fn other_team(t: u8) -> u8 {
    if t == 1 {
        2
    } else {
        1
    }
}

impl Bot {
    /// bot.ts rethink (THINKK): a full think now, before its tick, when something that matters changed
    pub fn rethink(&self, room: &Room, me: usize) -> bool {
        if rethink_sig(room, me) != self.seen {
            return true;
        }
        if room.tick - self.thought_at < 2 {
            return false;
        }
        let m = &room.players[me];
        let Some(b) = m.body.as_ref() else { return false };
        for o in &room.players {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == m.team || !o.alive || (o.carrying < 0 && m.carrying < 0) {
                continue;
            }
            if (ob.x - b.x) * (ob.x - b.x) + (ob.y - b.y) * (ob.y - b.y) < 9.0 {
                return true;
            }
        }
        false
    }
    /// bot.ts foesSeen: the enemies we can see, alive, in the players' order (ids into self.foes)
    pub fn foes_seen(&mut self, room: &Room, me: usize) -> &[u8] {
        let ot = other_team(room.players[me].team);
        self.foes.clear();
        for (i, p) in room.players.iter().enumerate() {
            if p.team == ot && p.alive && p.body.is_some() && room.can_see(me, i) {
                self.foes.push(p.id);
            }
        }
        &self.foes
    }
    /// bot.ts isOpener: the lowest-numbered (first in the room's order) attacking bot on the team, not carrying
    pub fn is_opener_cx(&self, cx: &Ctx, me: usize) -> bool {
        let m = &cx.room.players[me];
        for (i, p) in cx.room.players.iter().enumerate() {
            if p.team != m.team || !p.is_bot() || !p.alive || p.carrying >= 0 {
                continue;
            }
            let role = if i == me { Some(self.role) } else { cx.bot_of(p.id).map(|b| b.role) };
            if role == Some(Role::Offense) {
                return i == me;
            }
        }
        false
    }
    /// bot.ts holding: carrying a flag or the egg
    pub fn holding(&self, room: &Room, me: usize) -> bool {
        room.holds(&room.players[me])
    }
}
