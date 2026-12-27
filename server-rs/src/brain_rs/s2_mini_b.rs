//! Mini-games, group B, in the Rust brain (minis/groupB.ts statement for statement): Freeze tag, Juggernaut, Joust and
//! Gun game, as the brain's copy of the room plays them (fromData, extraIn, setup, begin, botTarget). The shared Mini
//! parts are s2_mini.rs's.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::jsnum::{hypot, max, min};
use super::rng::Rng;
use super::s2_mini::{tgt, Core, Game, Pt};
use super::seen::place_vel;
use super::world::{Phase, Room};

/// the ids proven end to end against the TypeScript twin (s2_mini.rs plays)
pub const PROVEN: &[&str] = &["freeze", "jugg", "joust", "gungame"];

pub fn make(id: &str) -> Option<Box<dyn Game>> {
    Some(match id {
        "freeze" => Box::new(Freeze::default()),
        "jugg" => Box::new(Jugg::default()),
        "joust" => Box::new(Joust::default()),
        "gungame" => Box::new(GunGame::default()),
        _ => return None,
    })
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn pos(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().unwrap();
    (b.x, b.y)
}
fn dot(a: (f64, f64), b: (f64, f64)) -> f64 {
    a.0 * b.0 + a.1 * b.1
}
/// `x || 1`
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
/// Math.min(...xs) (Infinity for none)
fn min_of(xs: impl IntoIterator<Item = f64>) -> f64 {
    xs.into_iter().fold(f64::INFINITY, min)
}
/// a [[id, tick], ...] list as a JS Map (later entries win, the first's place kept)
fn id_map(v: &Value) -> Vec<(u8, f64)> {
    let mut out: Vec<(u8, f64)> = vec![];
    for e in v.as_array().into_iter().flatten() {
        let id = e[0].as_u64().unwrap_or(0) as u8;
        let t = num(&e[1]);
        match out.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 = t,
            None => out.push((id, t)),
        }
    }
    out
}
fn map_set(m: &mut Vec<(u8, f64)>, id: u8, v: f64) {
    match m.iter_mut().find(|x| x.0 == id) {
        Some(x) => x.1 = v,
        None => m.push((id, v)),
    }
}

// ---------------------------------------------------------------- Freeze tag

/// FREEZE.chaser, runner, thawReach
const CHASER: u8 = 1;
const RUNNER: u8 = 2;
const THAW_REACH: f64 = 1.3;

#[derive(Default)]
struct Freeze {
    /// frozen runners (a Set: d.f's order)
    frozen: Vec<u8>,
    /// runTo: where each runner is running to, and since when (a Map)
    run_to: Vec<(u8, (f64, f64, f64))>,
}
impl Freeze {
    /// runAway(me, chasers): open floor 5 to 16 tiles off, far from every chaser, by a way that doesn't pass one
    fn run_away(&mut self, c: &mut Core, cx: &mut Ctx, me: usize, chasers: &[Pt]) -> Option<Target> {
        let room = cx.room;
        room.players[me].body.as_ref()?;
        if chasers.is_empty() {
            super::s2_mini::cov("Freeze.run_away.1");
            return None;
        }
        let q = pos(room, me);
        let id = room.players[me].id;
        let tick = room.tick as f64;
        let d_to = |p: (f64, f64)| hypot(p.0 - q.0, p.1 - q.1);
        if let Some(cur) = self.run_to.iter().find(|e| e.0 == id).map(|e| e.1) {
            let mine = d_to((cur.0, cur.1));
            let theirs = min_of(chasers.iter().map(|ch| hypot(ch.x - cur.0, ch.y - cur.1)));
            if mine > 1.5 && (theirs > mine * 0.8 || tick - cur.2 < 24.0) {
                super::s2_mini::cov("Freeze.run_away.2");
                return Some(tgt(cx, cur.0, cur.1, false, false));
            }
        }
        let spots = c.open_tiles(&room.map, None);
        let mut best: Option<Pt> = None;
        let mut bs = f64::NEG_INFINITY;
        let mut i = 0;
        while i < 60 && !spots.is_empty() {
            i += 1;
            let s2 = spots[(cx.rng.random() * spots.len() as f64).floor() as usize];
            let trip = d_to((s2.x, s2.y));
            if trip < 5.0 || trip > 16.0 {
                continue;
            }
            let safe = min_of(chasers.iter().map(|ch| hypot(ch.x - s2.x, ch.y - s2.y)));
            let mut through = f64::INFINITY;
            for ch in chasers {
                let k = max(0.0, min(1.0, ((ch.x - q.0) * (s2.x - q.0) + (ch.y - q.1) * (s2.y - q.1)) / (trip * trip)));
                through = min(through, hypot(q.0 + (s2.x - q.0) * k - ch.x, q.1 + (s2.y - q.1) * k - ch.y));
            }
            let score = min(safe, 14.0) + min(through, 5.0) * 1.6 - trip * 0.05;
            if score > bs {
                bs = score;
                best = Some(s2);
            }
        }
        let Some(best) = best else { return c.flee_from(cx, me, chasers, &spots) };
        match self.run_to.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = (best.x, best.y, tick),
            None => self.run_to.push((id, (best.x, best.y, tick))),
        }
        super::s2_mini::cov("Freeze.run_away.3");
        Some(tgt(cx, best.x, best.y, false, false))
    }
}
impl Game for Freeze {
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        let mut f: Vec<u8> = vec![];
        for x in d["f"].as_array().into_iter().flatten() {
            let id = x.as_u64().unwrap_or(0) as u8;
            if !f.contains(&id) {
                f.push(id);
            }
        }
        self.frozen = f;
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Freeze.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let live = c.live(room);
        if mp.team == CHASER {
            let mut best: Option<usize> = None;
            let mut bd = f64::INFINITY;
            for &p in &live {
                let pp = &room.players[p];
                if pp.team != RUNNER || self.frozen.contains(&pp.id) {
                    continue;
                }
                let pq = pos(room, p);
                let d = hypot(pq.0 - q.0, pq.1 - q.1) + ((pp.id as i64 * 7 + mp.id as i64 * 3) % 5) as f64 * 0.6;
                if d < bd {
                    bd = d;
                    best = Some(p);
                }
            }
            let Some(best) = best else { return Some(None) };
            let a = Core::ahead(cx, best, min(0.6, bd / 12.0));
            super::s2_mini::cov("Freeze.bot_target.2");
            return Some(Some(tgt(cx, a.x, a.y, false, bd < 3.0)));
        }
        if self.frozen.contains(&mp.id) {
            super::s2_mini::cov("Freeze.bot_target.3");
            return Some(None);
        }
        let mut chasers: Vec<Pt> = vec![];
        for &p in &live {
            if room.players[p].team == CHASER {
                chasers.push(Core::ahead(cx, p, 0.3));
            }
        }
        let near = if chasers.is_empty() { f64::INFINITY } else { min_of(chasers.iter().map(|ch| hypot(ch.x - q.0, ch.y - q.1))) };
        let mut mate: Option<usize> = None;
        let mut md = f64::INFINITY;
        for &id in &self.frozen {
            let Some(pi) = room.players.iter().position(|p| p.id == id) else { continue };
            let p = &room.players[pi];
            if p.body.is_none() || !p.alive {
                continue;
            }
            let pq = pos(room, pi);
            let d = hypot(pq.0 - q.0, pq.1 - q.1);
            let guard = if chasers.is_empty() { f64::INFINITY } else { min_of(chasers.iter().map(|ch| hypot(ch.x - pq.0, ch.y - pq.1))) };
            if d < md && guard > 3.0 {
                md = d;
                mate = Some(pi);
            }
        }
        if let Some(mi) = mate {
            if (near > 3.5 || md < 2.0) && md < 18.0 {
                let pq = pos(room, mi);
                if md < THAW_REACH - 0.15 {
                    super::s2_mini::cov("Freeze.bot_target.4");
                    return Some(Some(tgt(cx, q.0 + (pq.0 - q.0) * 0.2, q.1 + (pq.1 - q.1) * 0.2, false, true)));
                }
                super::s2_mini::cov("Freeze.bot_target.5");
                return Some(Some(tgt(cx, pq.0, pq.1, false, md < 3.0)));
            }
        }
        super::s2_mini::cov("Freeze.bot_target.6");
        Some(self.run_away(c, cx, me, &chasers))
    }
}

// ---------------------------------------------------------------- Juggernaut

#[derive(Default)]
struct Jugg {
    /// the juggernaut (0 none)
    j: f64,
}
impl Game for Jugg {
    fn brain_start(&self) -> bool {
        false
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.j = 0.0;
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        self.j = if d["j"].is_null() { 0.0 } else { num(&d["j"]) };
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        room.players[me].body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Jugg.bot_target.1");
            return Some(None);
        }
        let ji = if self.j != 0.0 && !self.j.is_nan() { room.players.iter().position(|p| p.id as f64 == self.j) } else { None };
        let Some(ji) = ji.filter(|&ji| room.players[ji].body.is_some() && room.players[ji].alive) else { return Some(None) };
        let q = pos(room, me);
        if ji == me {
            let mut best: Option<usize> = None;
            let mut bd = f64::INFINITY;
            for o in c.live(room) {
                if o == me {
                    continue;
                }
                let oq = pos(room, o);
                let d = hypot(oq.0 - q.0, oq.1 - q.1);
                if d < bd {
                    bd = d;
                    best = Some(o);
                }
            }
            let Some(best) = best else { return Some(None) };
            let a = Core::ahead(cx, best, 0.4);
            super::s2_mini::cov("Jugg.bot_target.2");
            return Some(Some(tgt(cx, a.x, a.y, false, bd < 4.0)));
        }
        let jq = pos(room, ji);
        let jv = place_vel(cx, ji);
        let d = hypot(jq.0 - q.0, jq.1 - q.1);
        let to_me = ((q.0 - jq.0) / or1(d), (q.1 - jq.1) / or1(d));
        if d < 4.5 && dot(jv, to_me) > 1.5 {
            let ch = [Core::ahead(cx, ji, 0.4)];
            let spots = c.open_tiles(&cx.room.map, None);
            super::s2_mini::cov("Jugg.bot_target.3");
            return Some(c.flee_from(cx, me, &ch, &spots));
        }
        let sp = hypot(jv.0, jv.1);
        let behind = if sp > 0.5 { (jq.0 - (jv.0 / sp) * 1.2, jq.1 - (jv.1 / sp) * 1.2) } else { jq };
        if d < 2.5 {
            super::s2_mini::cov("Jugg.bot_target.4");
            Some(Some(tgt(cx, jq.0, jq.1, false, true)))
        } else {
            super::s2_mini::cov("Jugg.bot_target.5");
            Some(Some(tgt(cx, behind.0, behind.1, false, d < 5.0)))
        }
    }
}

// ---------------------------------------------------------------- Joust

/// JOUST.safe
const JOUST_SAFE: f64 = 90.0;

#[derive(Default)]
struct Joust {
    /// when each ball came back (a Map)
    born: Vec<(u8, f64)>,
}
impl Joust {
    fn safe(&self, tick: f64, id: u8) -> bool {
        tick - self.born.iter().find(|e| e.0 == id).map_or(-1e9, |e| e.1) < JOUST_SAFE
    }
}
impl Game for Joust {
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.born.clear();
    }
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, x: &Value) {
        self.born = id_map(&x["born"]);
    }
    fn begin(&mut self, c: &mut Core, room: &Room, _rng: &mut Rng) {
        for p in c.playing(room) {
            map_set(&mut self.born, room.players[p].id, room.tick as f64);
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Joust.bot_target.1");
            return Some(None);
        }
        let tick = room.tick as f64;
        let q = pos(room, me);
        let mut best: Option<usize> = None;
        let mut bs = f64::INFINITY;
        let live = c.live(room);
        for &o in &live {
            let op = &room.players[o];
            if o == me || self.safe(tick, op.id) {
                continue;
            }
            let oq = pos(room, o);
            let d = hypot(oq.0 - q.0, oq.1 - q.1) + ((op.id as i64 * 5 + mp.id as i64) % 4) as f64 * 0.7;
            if d < bs {
                bs = d;
                best = Some(o);
            }
        }
        let Some(best) = best else {
            let mut ch: Vec<Pt> = vec![];
            for &o in &live {
                if o != me {
                    ch.push(Core::ahead(cx, o, 0.3));
                }
            }
            let spots = c.open_tiles(&cx.room.map, None);
            super::s2_mini::cov("Joust.bot_target.2");
            return Some(c.flee_from(cx, me, &ch, &spots));
        };
        let oq = pos(room, best);
        let ov = place_vel(cx, best);
        let sp = hypot(ov.0, ov.1);
        let tail = if sp > 0.6 { (oq.0 - (ov.0 / sp) * 2.0, oq.1 - (ov.1 / sp) * 2.0) } else { oq };
        let behind = if sp > 0.6 { dot((q.0 - oq.0, q.1 - oq.1), ov) < 0.0 } else { true };
        if behind && hypot(oq.0 - q.0, oq.1 - q.1) < 4.0 {
            super::s2_mini::cov("Joust.bot_target.3");
            return Some(Some(tgt(cx, oq.0 + ov.0 * 0.2, oq.1 + ov.1 * 0.2, false, true)));
        }
        super::s2_mini::cov("Joust.bot_target.4");
        Some(Some(tgt(cx, tail.0, tail.1, false, false)))
    }
}

// ---------------------------------------------------------------- Gun game

/// GUN_LADDER.length, GUN.safe
const LADDER: f64 = 6.0;
const GUN_SAFE: f64 = 90.0;

#[derive(Default)]
struct GunGame {
    born: Vec<(u8, f64)>,
}
impl GunGame {
    fn safe(&self, tick: f64, id: u8) -> bool {
        tick - self.born.iter().find(|e| e.0 == id).map_or(-1e9, |e| e.1) < GUN_SAFE
    }
}
impl Game for GunGame {
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.born.clear();
    }
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, x: &Value) {
        self.born = id_map(&x["born"]);
    }
    fn begin(&mut self, c: &mut Core, room: &Room, _rng: &mut Rng) {
        for p in c.playing(room) {
            let id = room.players[p].id;
            map_set(&mut self.born, id, room.tick as f64);
            match c.pts.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1 = 0.0,
                None => c.pts.push((id, 0.0)),
            }
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("GunGame.bot_target.1");
            return Some(None);
        }
        let tick = room.tick as f64;
        let q = pos(room, me);
        let others: Vec<usize> = c.live(room).into_iter().filter(|&o| o != me).collect();
        let hunters: Vec<usize> = others.iter().copied().filter(|&o| c.pts_of(room.players[o].id) >= LADDER).collect();
        if !hunters.is_empty() && c.pts_of(mp.id) < LADDER {
            let hq: Vec<Pt> = hunters.iter().map(|&h| Core::ahead(cx, h, 0.4)).collect();
            if min_of(hq.iter().map(|h| hypot(h.x - q.0, h.y - q.1))) < 7.0 {
                let spots = c.open_tiles(&cx.room.map, None);
                super::s2_mini::cov("GunGame.bot_target.2");
                return Some(c.flee_from(cx, me, &hq, &spots));
            }
        }
        let mut best: Option<usize> = None;
        let mut bs = f64::INFINITY;
        for &o in &others {
            let op = &room.players[o];
            if self.safe(tick, op.id) {
                continue;
            }
            let oq = pos(room, o);
            let d = hypot(oq.0 - q.0, oq.1 - q.1) + ((op.id as i64 * 3 + mp.id as i64) % 4) as f64 * 0.8;
            if d < bs {
                bs = d;
                best = Some(o);
            }
        }
        let Some(best) = best else { return Some(None) };
        let oq = pos(room, best);
        let (dx, dy) = (oq.0 - q.0, oq.1 - q.1);
        let l = or1(hypot(dx, dy));
        super::s2_mini::cov("GunGame.bot_target.3");
        Some(Some(tgt(cx, oq.0 + (dx / l) * 1.5, oq.1 + (dy / l) * 1.5, false, l < 5.0)))
    }
}
