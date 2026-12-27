//! Mini-games, group C, in the Rust brain (minis/groupC.ts statement for statement): Paint the floor, Gold rush, Herding
//! and Memory tiles, as the brain's copy of the room plays them (fromData, extraIn, setup, begin, brainRound, botTarget).
//! Herding's flock is the map's crates as the props block in its extra puts them (brainProps.ts propsIn). The shared Mini
//! parts are s2_mini.rs's.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::consts::TICK_RATE;
use super::jsnum::{self, hypot, max, min};
use super::rng::Rng;
use super::s2_mini::{pt, tgt, Core, Game, Pt};
use super::s2_mini_props::PropsState;
use super::view::{is_diag_char, is_solid_char, FeatType, ParsedMap};
use super::world::{Level, Phase, Room};

/// the ids proven end to end against the TypeScript twin (s2_mini.rs plays)
pub const PROVEN: &[&str] = &["paint", "gold", "memory", "herd"];

pub fn make(id: &str) -> Option<Box<dyn Game>> {
    Some(match id {
        "paint" => Box::new(Paint::default()),
        "gold" => Box::new(Gold::default()),
        "memory" => Box::new(Memory::default()),
        "herd" => Box::new(Herding::default()),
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
/// botLevelOf(room, bot) in a mini-game: the level, an Expert played at Elite (miniBotLevel's cap)
fn level_of(bot: &Bot) -> Level {
    if bot.level == Level::Expert {
        Level::Elite
    } else {
        bot.level
    }
}

// ---------------------------------------------------------------- Paint the floor

/// shared/minis/groupC.ts paintCells(tiles): every floor tile (not blank, solid or a corner) as y * w + x, w the widest row
fn paint_cells(def: &Value) -> Vec<i64> {
    let rows: Vec<Vec<char>> = def["tiles"].as_array().into_iter().flatten().map(|r| r.as_str().unwrap_or("").encode_utf16().map(|u| char::from_u32(u as u32).unwrap_or('\u{fffd}')).collect()).collect();
    let w = rows.iter().map(|r| r.len() as i64).fold(f64::NEG_INFINITY, |a, l| max(a, l as f64));
    let w = if w.is_finite() { w as i64 } else { 0 };
    let mut out = vec![];
    for (y, r) in rows.iter().enumerate() {
        for (x, &c) in r.iter().enumerate() {
            if c != ' ' && !is_solid_char(c) && !is_diag_char(c) {
                out.push(y as i64 * w + x as i64);
            }
        }
    }
    out
}
const B64: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
/// unpackPaint(s, n, into): 2 bits a tile from the base64 text
fn unpack_paint(s: &str, n: usize, out: &mut [u8]) {
    let s: Vec<u16> = s.encode_utf16().collect();
    let mut bytes: Vec<i64> = vec![];
    let mut i = 0;
    while i < s.len() {
        let v = |k: usize| -> i64 {
            match s.get(i + k) {
                None => 0,
                Some(&c) if c == b'=' as u16 => 0,
                Some(&c) => B64.iter().position(|&b| b as u16 == c).map_or(-1, |p| p as i64),
            }
        };
        let x = ((v(0) << 18) | (v(1) << 12) | (v(2) << 6) | v(3)) as i32 as i64;
        bytes.push((x >> 16) & 255);
        if s.get(i + 2) != Some(&(b'=' as u16)) {
            bytes.push((x >> 8) & 255);
        }
        if s.get(i + 3) != Some(&(b'=' as u16)) {
            bytes.push(x & 255);
        }
        i += 4;
    }
    for (i, o) in out.iter_mut().enumerate().take(n) {
        *o = ((bytes.get(i >> 2).copied().unwrap_or(0) >> ((i & 3) * 2)) & 3) as u8;
    }
}

/// unpackPaint4(s, n, into): 3 or 4 teams, one digit a tile, 0 to 4 (Number(s[i]) || 0, at most 4)
fn unpack_paint4(s: &str, n: usize, out: &mut [u8]) {
    let s: Vec<u16> = s.encode_utf16().collect();
    for (i, o) in out.iter_mut().enumerate().take(n) {
        *o = match s.get(i) {
            Some(&c) if (b'0' as u16..=b'9' as u16).contains(&c) => ((c - b'0' as u16) as u8).min(4),
            _ => 0,
        };
    }
}
/// the copy's Paint teams (room.teamList's length: fourTeams.ts teamCountFor's miniTeams; the copy is private, so the
/// host's rules)
fn paint_teams(room: &Room) -> usize {
    if !room.rules.is_object() {
        return 2;
    }
    let v = crate::room::rules::value(&room.rules, "miniTeams");
    if v >= 4.0 {
        4
    } else if v == 3.0 {
        3
    } else {
        2
    }
}

#[derive(Default)]
struct Paint {
    cells: Vec<i64>,
    /// at: cell -> its index in cells (a Map)
    at: std::collections::HashMap<i64, usize>,
    paint: Vec<u8>,
    /// bots: the tile each is heading for (a Map: id -> (k, until))
    goal: Vec<(u8, (usize, f64))>,
}
impl Paint {
    fn cell_pt(&self, cx: &mut Ctx, k: usize, w: i64) -> Target {
        let c = self.cells[k];
        tgt(cx, (c % w) as f64 + 0.5, (c / w) as f64 + 0.5, false, true)
    }
    fn paint_at(&self, k: usize) -> Option<u8> {
        self.paint.get(k).copied()
    }
}
impl Game for Paint {
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.cells = paint_cells(&room.map.def);
        self.at = self.cells.iter().enumerate().map(|(i, &c)| (c, i)).collect();
        self.paint = vec![0; self.cells.len()];
        self.goal.clear();
    }
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        let Some(p) = x["p"].as_str() else { return };
        if self.paint.len() != self.cells.len() {
            self.paint = vec![0; self.cells.len()];
        }
        let n = self.cells.len();
        // (3 or 4 teams: packPaint4's digits, tsoff-7b)
        if paint_teams(room) > 2 {
            unpack_paint4(p, n, &mut self.paint);
        } else {
            unpack_paint(p, n, &mut self.paint);
        }
    }
    fn brain_round(&mut self, _c: &mut Core) {
        self.goal.clear();
    }
    fn bot_target(&mut self, _c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Paint.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let w = room.map.w as i64;
        let tick = room.tick as f64;
        let team = mp.team;
        let id = mp.id;
        if let Some(cur) = self.goal.iter().find(|e| e.0 == id).map(|e| e.1) {
            if tick < cur.1 && self.paint_at(cur.0) != Some(team) {
                super::s2_mini::cov("Paint.bot_target.2");
                return Some(Some(self.cell_pt(cx, cur.0, w)));
            }
        }
        let taken: Vec<usize> = self.goal.iter().filter(|e| e.0 != id).map(|e| e.1 .0).collect();
        let mut best: i64 = -1;
        let mut bs = f64::NEG_INFINITY;
        for _ in 0..60 {
            let k = (cx.rng.random() * self.cells.len() as f64).floor() as usize;
            if self.paint_at(k) == Some(team) || taken.contains(&k) {
                continue;
            }
            // (cells[k] past the end is undefined: NaN all the way, never the best)
            let Some(&c) = self.cells.get(k) else { continue };
            let (x, y) = ((c % w) as f64 + 0.5, (c / w) as f64 + 0.5);
            let d = hypot(x - q.0, y - q.1);
            let mut patch = 0.0;
            for (dx, dy) in [(1.0, 0.0), (-1.0, 0.0), (0.0, 1.0), (0.0, -1.0)] {
                let cell = (y + dy).floor() as i64 * w + (x + dx).floor() as i64;
                if let Some(&j) = self.at.get(&cell) {
                    if self.paint_at(j) != Some(team) {
                        patch += 1.0;
                    }
                }
            }
            let sc = (if self.paint_at(k).unwrap_or(0) != 0 { 1.5 } else { 1.0 }) + patch * 0.4 - d * 0.12;
            if sc > bs {
                bs = sc;
                best = k as i64;
            }
        }
        if best < 0 {
            super::s2_mini::cov("Paint.bot_target.3");
            return Some(None);
        }
        let best = best as usize;
        match self.goal.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = (best, tick + 40.0),
            None => self.goal.push((id, (best, tick + 40.0))),
        }
        super::s2_mini::cov("Paint.bot_target.4");
        Some(Some(self.cell_pt(cx, best, w)))
    }
}

// ---------------------------------------------------------------- Gold rush

/// GOLD_COINS
const GOLD_COINS: usize = 10;

#[derive(Default)]
struct Gold {
    /// the coins (x, y, the tick each can be picked up)
    coins: Vec<(f64, f64, f64)>,
    /// carried, by player (a Map, key order)
    carry: Vec<(u8, f64)>,
    spots: Vec<Pt>,
}
impl Gold {
    fn carry_of(&self, id: u8) -> f64 {
        self.carry.iter().find(|e| e.0 == id).map_or(0.0, |e| e.1)
    }
    /// placeCoin(at): a spot clear of every coin, up to 30 tries
    fn place_coin(&mut self, at: f64, rng: &mut Rng) {
        for _ in 0..30 {
            let i = (rng.random() * self.spots.len() as f64).floor() as usize;
            let Some(s) = self.spots.get(i).copied() else { return };
            if self.coins.iter().all(|c| hypot(c.0 - s.x, c.1 - s.y) > 2.5) {
                self.coins.push((s.x, s.y, at));
                return;
            }
        }
    }
    /// zoneOf(me): the nearest of our end zone tiles, else where we are
    fn zone_of(&self, cx: &mut Ctx, me: usize) -> Target {
        let room = cx.room;
        let team = room.players[me].team;
        let q = pos(room, me);
        let zs: Vec<(f64, f64)> = room.map.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == team).map(|f| (f.cx, f.cy)).collect();
        let mut best = zs.first().copied();
        let mut bd = f64::INFINITY;
        for &f in &zs {
            let d = hypot(f.0 - q.0, f.1 - q.1);
            if d < bd {
                bd = d;
                best = Some(f);
            }
        }
        match best {
            Some(b) => tgt(cx, b.0, b.1, false, false),
            None => tgt(cx, q.0, q.1, false, false),
        }
    }
}
fn zone_at(m: &ParsedMap, x: i64, y: i64) -> bool {
    let k = y * m.w as i64 + x;
    k >= 0 && m.by_cell.get(k as usize).is_some_and(|l| l.iter().any(|&i| m.features[i].kind == FeatType::Endzone))
}
impl Game for Gold {
    fn setup(&mut self, c: &mut Core, room: &Room, rng: &mut Rng) {
        let m = &room.map;
        let placed: Vec<Pt> = m.def["marks"].as_array().into_iter().flatten().filter(|k| k["k"].as_str() == Some("coin")).map(|k| pt(num(&k["x"]), num(&k["y"]))).collect();
        self.spots = if !placed.is_empty() {
            placed
        } else {
            let ok = |x: i64, y: i64| {
                for dy in -2..=2 {
                    for dx in -2..=2 {
                        if zone_at(m, x + dx, y + dy) {
                            return false;
                        }
                    }
                }
                true
            };
            c.open_tiles(m, Some(&ok))
        };
        self.coins.clear();
        self.carry.clear();
        for _ in 0..GOLD_COINS {
            self.place_coin(0.0, rng);
        }
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        let mut carry: Vec<(u8, f64)> = d["h"].as_object().into_iter().flatten().map(|(k, v)| (k.parse::<u8>().unwrap_or(0), num(v))).collect();
        carry.sort_by_key(|e| e.0);
        self.carry = carry;
    }
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, x: &Value) {
        self.coins = x["c"].as_array().into_iter().flatten().map(|c| (num(&c[0]), num(&c[1]), num(&c[2]))).collect();
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Gold.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let n = self.carry_of(mp.id);
        let live = c.live(room);
        let foes: Vec<usize> = live.iter().copied().filter(|&p| room.players[p].team != mp.team).collect();
        let near = foes.iter().fold(99.0, |a, &f| {
            let fq = pos(room, f);
            min(a, hypot(fq.0 - q.0, fq.1 - q.1))
        });
        if n >= 3.0 || (n > 0.0 && near < 4.0) || (n > 0.0 && self.coins.is_empty()) {
            super::s2_mini::cov("Gold.bot_target.2");
            return Some(Some(self.zone_of(cx, me)));
        }
        if mp.id % 2 != 0 {
            let mut hunted: Vec<usize> = foes.iter().copied().filter(|&f| self.carry_of(room.players[f].id) > 0.0).collect();
            super::team::js_sort(&mut hunted, |a, b| self.carry_of(room.players[b].id) - self.carry_of(room.players[a].id));
            if let Some(&h) = hunted.first() {
                let hq = Core::ahead(cx, h, 0.3);
                if hypot(hq.x - q.0, hq.y - q.1) < 12.0 {
                    super::s2_mini::cov("Gold.bot_target.3");
                    return Some(Some(tgt(cx, hq.x, hq.y, false, true)));
                }
            }
        }
        let room = cx.room;
        let mates: Vec<(f64, f64)> = live.iter().copied().filter(|&p| room.players[p].team == mp.team && p != me).map(|p| pos(room, p)).collect();
        let mut best: Option<(f64, f64)> = None;
        let mut bd = f64::INFINITY;
        for co in &self.coins {
            let d = hypot(co.0 - q.0, co.1 - q.1);
            if mates.iter().any(|m| hypot(co.0 - m.0, co.1 - m.1) < d - 1.0) {
                continue;
            }
            if d < bd {
                bd = d;
                best = Some((co.0, co.1));
            }
        }
        if let Some(b) = best {
            super::s2_mini::cov("Gold.bot_target.4");
            return Some(Some(tgt(cx, b.0, b.1, false, bd < 4.0)));
        }
        if n != 0.0 && !n.is_nan() {
            super::s2_mini::cov("Gold.bot_target.5");
            Some(Some(self.zone_of(cx, me)))
        } else {
            super::s2_mini::cov("Gold.bot_target.6");
            Some(None)
        }
    }
}

// ---------------------------------------------------------------- Herding

/// the map's crates are the flock (the copy's bodies: propsIn and home() move them)
#[derive(Default)]
pub struct Herding {
    props: PropsState,
    /// each bot's pick: player id -> (index into the flock, until) (a Map)
    job: Vec<(u8, usize, f64)>,
}
impl Herding {
    /// home(): every crate back where the map puts it, still
    fn home(&mut self, room: &Room) {
        for lv in self.props.live(room).iter_mut().filter(|l| l.is_crate && l.body) {
            (lv.x, lv.y, lv.vx, lv.vy) = (lv.hx, lv.hy, 0.0, 0.0);
        }
    }
    /// flock(): the crates now (ctPoses, in contraption order), and whose pen each is in (0: none)
    fn flock(&mut self, room: &Room) -> Vec<(f64, f64, u8)> {
        let m = &room.map;
        let mut out = vec![];
        for (_, lv) in self.props.crates(room) {
            let (x, y) = (lv.x, lv.y);
            // (m.byCell[Math.floor(y) * m.w + Math.floor(x)] ?? []: a key off the list finds nothing)
            let k = y.floor() * m.w as f64 + x.floor();
            let pen = if k >= 0.0 { m.by_cell.get(k as usize).and_then(|v| v.iter().map(|&j| &m.features[j]).find(|f| f.kind == FeatType::Endzone)).map_or(0, |f| f.team) } else { 0 };
            out.push((x, y, pen));
        }
        out
    }
    fn job_of(&self, id: u8) -> Option<(usize, f64)> {
        self.job.iter().find(|e| e.0 == id).map(|e| (e.1, e.2))
    }
}
impl Game for Herding {
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.home(room);
        self.job.clear();
    }
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.home(room);
    }
    fn brain_round(&mut self, _c: &mut Core) {
        self.job.clear();
    }
    /// extraIn(x): propsIn
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        self.props.take(room, x);
    }
    fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.props.touching(id)
    }
    /// pick a crate not in our pen (nearest to us, not a teammate's pick), get behind it on the side away from our pen,
    /// then push straight through it toward the pen
    fn bot_target(&mut self, _c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Herding.bot_target.countdown");
            return Some(None);
        }
        let m = &room.map;
        let q = pos(room, me);
        let zs: Vec<(f64, f64)> = m.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == mp.team).map(|f| (f.cx, f.cy)).collect();
        if zs.is_empty() {
            super::s2_mini::cov("Herding.bot_target.no pen");
            return Some(None);
        }
        let n = zs.len() as f64;
        let pen = pt(zs.iter().fold(0.0, |a, f| a + f.0) / n, zs.iter().fold(0.0, |a, f| a + f.1) / n);
        let fl = self.flock(room);
        let tick = room.tick as f64;
        let free = |i: usize| fl.get(i).is_some_and(|c| c.2 != mp.team);
        let mut job = self.job_of(mp.id);
        if !job.is_some_and(|j| tick < j.1 && free(j.0)) {
            let taken: Vec<usize> = self.job.iter().filter(|e| e.0 != mp.id).map(|e| e.1).collect();
            let mut best: Option<usize> = None;
            let mut bd = f64::INFINITY;
            for (i, c) in fl.iter().enumerate() {
                if c.2 == mp.team || taken.contains(&i) {
                    continue;
                }
                // (a crate in their pen is worth fetching too)
                let d = hypot(c.0 - q.0, c.1 - q.1) + hypot(c.0 - pen.x, c.1 - pen.y) * 0.4 - if c.2 != 0 { 4.0 } else { 0.0 };
                if d < bd {
                    bd = d;
                    best = Some(i);
                }
            }
            let Some(best) = best else {
                super::s2_mini::cov("Herding.bot_target.none free");
                return Some(Some(tgt(cx, pen.x + (m.w as f64 / 2.0 - pen.x) * 0.25, pen.y, false, false)));
            };
            super::s2_mini::cov("Herding.bot_target.new pick");
            let j = (best, tick + (4 * TICK_RATE) as f64);
            match self.job.iter_mut().find(|e| e.0 == mp.id) {
                Some(e) => (e.1, e.2) = j,
                None => self.job.push((mp.id, j.0, j.1)),
            }
            job = Some(j);
        }
        let c = fl[job.unwrap().0];
        // (far out, steer it to the pen's mouth first (in line with the pen, a few tiles out), then in)
        let sg = jsnum::sign(m.w as f64 / 2.0 - pen.x);
        let side = if sg == 0.0 || sg.is_nan() { 1.0 } else { sg };
        let mouth = pt(pen.x + side * 5.5, pen.y);
        let goal = if (c.0 - mouth.x) * side > 1.0 || (c.1 - pen.y).abs() > 4.0 { mouth } else { pen };
        let (ux, uy) = (goal.x - c.0, goal.y - c.1);
        let ul0 = hypot(ux, uy);
        let ul = if ul0 == 0.0 || ul0.is_nan() { 1.0 } else { ul0 };
        let behind = pt(c.0 - (ux / ul) * 1.1, c.1 - (uy / ul) * 1.1);
        // (lined up behind it: push through toward the goal, gently so it doesn't fly off)
        let off = hypot(behind.x - q.0, behind.y - q.1);
        let along = ((q.0 - c.0) * ux + (q.1 - c.1) * uy) / ul;
        if off < 0.6 || (along < -0.4 && off < 1.1) {
            super::s2_mini::cov("Herding.bot_target.push");
            return Some(Some(tgt(cx, c.0 + (ux / ul) * 2.0, c.1 + (uy / ul) * 2.0, ul <= 2.5, true)));
        }
        // (else round to behind it, wide of the crate so we don't knock it the wrong way)
        super::s2_mini::cov("Herding.bot_target.behind");
        let direct = hypot(c.0 - q.0, c.1 - q.1) > 1.6;
        Some(Some(tgt(cx, behind.x, behind.y, false, direct)))
    }
}

// ---------------------------------------------------------------- Memory tiles

/// RECALL_FIELD, MEMORY.show
const RECALL: (f64, f64, f64, f64) = (8.0, 2.0, 26.0, 14.0);
const MEMORY_SHOW: f64 = 180.0;

#[derive(Default)]
struct Memory {
    /// the field (x, y, w, h): fieldOf(mapDef), made with the mode
    f: Option<(f64, f64, f64, f64)>,
    path_list: Vec<f64>,
    holes: Vec<f64>,
    done: Vec<f64>,
    show_until: f64,
    /// bots' routes and where each is on it (a Map)
    plan: Vec<(u8, (Vec<(f64, f64)>, usize))>,
    /// the tick each ball last dropped (a Map)
    fell: Vec<(u8, f64)>,
}
/// fieldOf(def): the box round two or more field corners (whole tiles), else Recall's
fn field_of(def: &Value) -> (f64, f64, f64, f64) {
    let c: Vec<(f64, f64)> = def["marks"].as_array().into_iter().flatten().filter(|m| m["k"].as_str() == Some("field")).map(|m| (num(&m["x"]), num(&m["y"]))).collect();
    if c.len() < 2 {
        return RECALL;
    }
    let mn = |f: &dyn Fn(&(f64, f64)) -> f64| c.iter().map(f).fold(f64::INFINITY, min);
    let mx = |f: &dyn Fn(&(f64, f64)) -> f64| c.iter().map(f).fold(f64::NEG_INFINITY, max);
    let r = super::jsnum::round;
    let (x0, x1) = (r(mn(&|m| m.0)), r(mx(&|m| m.0)));
    let (y0, y1) = (r(mn(&|m| m.1)), r(mx(&|m| m.1)));
    if x1 - x0 >= 2.0 && y1 - y0 >= 3.0 {
        (x0, y0, x1 - x0, y1 - y0)
    } else {
        RECALL
    }
}
impl Memory {
    fn field(&mut self, room: &Room) -> (f64, f64, f64, f64) {
        *self.f.get_or_insert_with(|| field_of(&room.map.def))
    }
    /// makePath(): a path left to right (draws)
    fn make_path(&mut self, room: &Room, rng: &mut Rng) {
        let (x, y, w, h) = self.field(room);
        let mut cy = y + 2.0 + (rng.random() * (h - 4.0)).floor();
        let mut list: Vec<f64> = vec![];
        let mut last = 0.0;
        let mut cxx = x;
        while cxx < x + w {
            list.push(cxx);
            list.push(cy);
            if cxx == x + w - 1.0 {
                break;
            }
            if rng.random() < 0.55 {
                let l1 = if last != 0.0 { last } else { 1.0 };
                let mut dir = if rng.random() < 0.5 { l1 } else { -l1 };
                if cy + dir < y + 1.0 || cy + dir > y + h - 2.0 {
                    dir = -dir;
                }
                let n = 1.0 + (rng.random() * 3.0).floor();
                let mut k = 0.0;
                while k < n && cy + dir >= y + 1.0 && cy + dir <= y + h - 2.0 {
                    cy += dir;
                    list.push(cxx);
                    list.push(cy);
                    k += 1.0;
                }
                last = dir;
            }
            cxx += 1.0;
        }
        self.path_list = list;
    }
}
impl Game for Memory {
    fn setup(&mut self, _c: &mut Core, room: &Room, rng: &mut Rng) {
        self.field(room);
        self.make_path(room, rng);
        self.holes.clear();
        self.done.clear();
        self.plan.clear();
        self.fell.clear();
        self.show_until = 0.0;
    }
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        let t = room.tick as f64;
        if self.show_until < t {
            self.show_until = t + MEMORY_SHOW;
        }
        self.plan.clear();
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if !d.is_object() {
            return;
        }
        self.holes = d["o"].as_array().into_iter().flatten().map(num).collect();
        self.done = d["done"].as_array().into_iter().flatten().map(num).collect();
        self.show_until = num(&d["s"]);
    }
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, x: &Value) {
        if let Some(p) = x["p"].as_array() {
            let p: Vec<f64> = p.iter().map(num).collect();
            // (p.join() !== pathList.join(): the numbers' text; the same numbers, the same text)
            if p.len() != self.path_list.len() || p.iter().zip(&self.path_list).any(|(a, b)| a.to_bits() != b.to_bits()) {
                self.path_list = p;
            }
        }
        for e in x["f"].as_array().into_iter().flatten() {
            let id = e[0].as_u64().unwrap_or(0) as u8;
            let t = num(&e[1]);
            let was = self.fell.iter().find(|x| x.0 == id).map(|x| x.1);
            if was.map_or(true, |w| w.to_bits() != t.to_bits()) {
                self.plan.retain(|x| x.0 != id);
            }
            match self.fell.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = t,
                None => self.fell.push((id, t)),
            }
        }
    }
    fn brain_round(&mut self, _c: &mut Core) {
        self.plan.clear();
    }
    fn bot_target(&mut self, _c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        let tick = room.tick as f64;
        if room.phase == Phase::Countdown || tick < self.show_until {
            super::s2_mini::cov("Memory.bot_target.1");
            return Some(None);
        }
        let (x, _y, w, _h) = self.field(room);
        if self.done.contains(&(mp.id as f64)) {
            super::s2_mini::cov("Memory.bot_target.2");
            return Some(None);
        }
        let q = pos(room, me);
        if q.0 >= x + w - 0.5 {
            super::s2_mini::cov("Memory.bot_target.3");
            return Some(Some(tgt(cx, x + w + 2.0, q.1, false, true)));
        }
        if self.path_list.is_empty() {
            super::s2_mini::cov("Memory.bot_target.4");
            return Some(None);
        }
        let id = mp.id;
        if !self.plan.iter().any(|e| e.0 == id) {
            let lvl = if mp.is_bot() { level_of(bot) } else { Level::Expert };
            let miss = match lvl {
                Level::Expert => 0.015,
                Level::Elite => 0.035,
                Level::Regular => 0.07,
                _ => 0.12,
            };
            let mut route: Vec<(f64, f64)> = vec![];
            let mut i = 0;
            while i < self.path_list.len() {
                let px = self.path_list[i];
                let py = self.path_list.get(i + 1).copied().unwrap_or(f64::NAN);
                let sy = py + if cx.rng.random() < 0.5 { -1.0 } else { 1.0 };
                let hole = self.holes.iter().enumerate().any(|(k, &h)| k % 2 == 0 && h == px && self.holes.get(k + 1).copied() == Some(sy));
                if cx.rng.random() < miss && !hole {
                    route.push((px, sy));
                } else {
                    route.push((px, py));
                }
                i += 2;
            }
            self.plan.push((id, (route, 0)));
        }
        let pi = self.plan.iter().position(|e| e.0 == id).unwrap();
        let route = &self.plan[pi].1 .0;
        if q.0 < x - 0.3 {
            let (sx, sy) = route[0];
            super::s2_mini::cov("Memory.bot_target.5");
            return Some(Some(tgt(cx, sx - 0.6, sy + 0.5, false, (q.1 - sy - 0.5).abs() < 0.3)));
        }
        let mut i = self.plan[pi].1 .1;
        while i < route.len() - 1 && q.0.floor() == route[i].0 && q.1.floor() == route[i].1 {
            i += 1;
        }
        let (tx, ty) = route[i];
        self.plan[pi].1 .1 = i;
        super::s2_mini::cov("Memory.bot_target.6");
        Some(Some(tgt(cx, tx + 0.5, ty + 0.5, true, true)))
    }
}

#[cfg(test)]
mod paint4_tests {
    /// unpackPaint4: a digit a tile, at most 4, anything else 0 (tsoff-7b)
    #[test]
    fn unpack4() {
        let mut out = [9u8; 7];
        super::unpack_paint4("0124a9", 7, &mut out);
        assert_eq!(out, [0, 1, 2, 4, 0, 4, 0]);
    }
}
