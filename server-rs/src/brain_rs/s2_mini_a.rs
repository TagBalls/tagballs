//! Mini-games, group A, in the Rust brain (minis/groupA.ts statement for statement): Hot potato, Musical chairs, Red
//! light green light, Survival waves and Simon says, as the brain's copy of the room plays them (fromData, extraIn,
//! setup, begin, botKeys, botTarget). The shared Mini parts are s2_mini.rs's.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP, PHYS, TICK_RATE};
use super::jsnum::{atan2, cos, hypot, max, min, round, sin};
use super::rng::Rng;
use super::s2_mini::{pt, react_of, tgt, Core, Game, Pt};
use super::view::FeatType;
use super::w3shared::{is_diag_char, is_solid_char, tile};
use super::world::{Phase, Room};

/// the ids proven end to end against the TypeScript twin (s2_mini.rs plays)
pub const PROVEN: &[&str] = &["potato", "chairs", "redlight", "survival", "simon"];

pub fn make(id: &str) -> Option<Box<dyn Game>> {
    Some(match id {
        "potato" => Box::new(Potato::default()),
        "chairs" => Box::new(Chairs::default()),
        "redlight" => Box::new(RedLight::default()),
        "survival" => Box::new(Survival::default()),
        "simon" => Box::new(Simon::default()),
        _ => return None,
    })
}

/// sec(s): Math.round(s * TICK_RATE)
fn sec(s: f64) -> f64 {
    round(s * TICK_RATE as f64)
}
/// rand(a, b)
fn rand(rng: &mut Rng, a: f64, b: f64) -> f64 {
    a + rng.random() * (b - a)
}
fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
/// brakeKeys(p, stopAt): the keys that slow a ball down, or none once it's slow
fn brake_keys(room: &Room, me: usize, stop_at: f64) -> i64 {
    let Some(b) = room.players[me].body.as_ref() else { return 0 };
    if hypot(b.vx, b.vy) < stop_at {
        return 0;
    }
    (if b.vx > 0.15 { KEY_LEFT } else if b.vx < -0.15 { KEY_RIGHT } else { 0 }) as i64 | (if b.vy > 0.15 { KEY_UP } else if b.vy < -0.15 { KEY_DOWN } else { 0 }) as i64
}
/// parkKeys(p, x, y): the keys that bring a ball to rest on a spot
fn park_keys(room: &Room, me: usize, x: f64, y: f64) -> i64 {
    let b = room.players[me].body.as_ref().unwrap();
    let want = |d: f64| max(-3.5, min(3.5, d * 2.2));
    let dvx = want(x - b.x) - b.vx;
    let dvy = want(y - b.y) - b.vy;
    (if dvx > 0.25 { KEY_RIGHT } else if dvx < -0.25 { KEY_LEFT } else { 0 }) as i64 | (if dvy > 0.25 { KEY_DOWN } else if dvy < -0.25 { KEY_UP } else { 0 }) as i64
}
fn pos(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().unwrap();
    (b.x, b.y)
}

// ---------------------------------------------------------------- Hot potato

#[derive(Default)]
struct Potato {
    /// d: holder (0 none), back, backUntil, warn
    h: f64,
    back: f64,
    back_until: f64,
}
impl Game for Potato {
    fn elimination(&self) -> bool {
        true
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.h = 0.0;
        self.back = 0.0;
        self.back_until = 0.0;
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if d.is_object() {
            self.h = num(&d["h"]);
            self.back = num(&d["back"]);
            self.back_until = num(&d["backUntil"]);
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || !c.in_round(mp.id) {
            super::s2_mini::cov("Potato.bot_target.1");
            return Some(None);
        }
        let tick = room.tick as f64;
        let others: Vec<usize> = c.live(room).into_iter().filter(|&i| i != me && c.in_round(room.players[i].id)).collect();
        if mp.id as f64 == self.h {
            let mut best: Option<usize> = None;
            let mut bd = f64::INFINITY;
            let q = pos(room, me);
            for &o in &others {
                if room.players[o].id as f64 == self.back && tick < self.back_until {
                    continue;
                }
                let p = pos(room, o);
                let d = hypot(p.0 - q.0, p.1 - q.1);
                if d < bd {
                    bd = d;
                    best = Some(o);
                }
            }
            let Some(best) = best else { return Some(None) };
            let a = Core::ahead(cx, best, min(0.5, bd / 10.0));
            super::s2_mini::cov("Potato.bot_target.2");
            return Some(Some(tgt(cx, a.x, a.y, false, bd < 4.0)));
        }
        let h = if self.h != 0.0 && !self.h.is_nan() { room.players.iter().position(|p| p.id as f64 == self.h) } else { None };
        let spots = c.open_tiles(&room.map, None);
        match h.filter(|&hi| room.players[hi].body.is_some()) {
            None => {
                let ch: Vec<Pt> = others.iter().map(|&o| Core::ahead(cx, o, 0.2)).collect();
                super::s2_mini::cov("Potato.bot_target.3");
                Some(c.flee_from(cx, me, &ch, &spots))
            }
            Some(hi) => {
                let ch = [Core::ahead(cx, hi, 0.4)];
                super::s2_mini::cov("Potato.bot_target.4");
                Some(c.flee_from(cx, me, &ch, &spots))
            }
        }
    }
}

// ---------------------------------------------------------------- Musical chairs

/// CHAIRS.find
fn chairs_find() -> f64 {
    sec(3.4)
}

#[derive(Default)]
struct Chairs {
    /// d: phase ("music", "stop", "gap"), until, pads, lit, own (chair index -> player id, in key order)
    phase: String,
    until: f64,
    pads: Vec<(f64, f64)>,
    lit: Vec<f64>,
    own: Vec<(usize, f64)>,
    stop_at: f64,
}
impl Chairs {
    /// pads(): the map's buttons, then its chair pads (marks)
    fn pads_of(room: &Room) -> Vec<(f64, f64)> {
        let mut out: Vec<(f64, f64)> = room.map.features.iter().filter(|f| f.kind == FeatType::Button).map(|f| (f.cx, f.cy)).collect();
        for m in room.map.def["marks"].as_array().into_iter().flatten() {
            if m["k"].as_str() == Some("pad") {
                out.push((num(&m["x"]), num(&m["y"])));
            }
        }
        out
    }
    fn pad(&self, i: f64) -> Option<(f64, f64)> {
        if i >= 0.0 && i.fract() == 0.0 {
            self.pads.get(i as usize).copied()
        } else {
            None
        }
    }
    fn own_at(&self, i: f64) -> Option<f64> {
        if i >= 0.0 && i.fract() == 0.0 {
            self.own.iter().find(|e| e.0 == i as usize).map(|e| e.1)
        } else {
            None
        }
    }
    /// chairFor(me): the free lit chair to go for (nearest pairs first), else the nearest free one
    fn chair_for(&self, c: &Core, room: &Room, me: usize) -> Option<(f64, f64)> {
        let q = pos(room, me);
        let seated: Vec<f64> = self.own.iter().map(|e| e.1).collect();
        let balls: Vec<usize> = c.live(room).into_iter().filter(|&i| c.in_round(room.players[i].id) && !seated.contains(&(room.players[i].id as f64))).collect();
        let mut free: Vec<Option<(f64, f64)>> = self.lit.iter().filter(|&&i| self.own_at(i).is_none()).map(|&i| self.pad(i)).collect();
        let mut pairs: Vec<(usize, usize, f64)> = vec![];
        for &p in &balls {
            let pp = pos(room, p);
            for (ci, cc) in free.iter().enumerate() {
                let d = match cc {
                    Some(cc) => hypot(cc.0 - pp.0, cc.1 - pp.1),
                    None => f64::NAN,
                };
                pairs.push((p, ci, d));
            }
        }
        super::team::js_sort(&mut pairs, |a, b| a.2 - b.2);
        let mut took_ball: Vec<usize> = vec![];
        let mut took_chair: Vec<usize> = vec![];
        for x in &pairs {
            if took_ball.contains(&x.0) || took_chair.contains(&x.1) {
                continue;
            }
            if x.0 == me {
                super::s2_mini::cov("Chairs.chair_for.1");
                return free[x.1];
            }
            took_ball.push(x.0);
            took_chair.push(x.1);
        }
        let d = |a: &Option<(f64, f64)>| match a {
            Some(a) => hypot(a.0 - q.0, a.1 - q.1),
            None => f64::NAN,
        };
        super::team::js_sort(&mut free, |a, b| d(&a) - d(&b));
        super::s2_mini::cov("Chairs.chair_for.2");
        free.first().copied().flatten()
    }
}
impl Game for Chairs {
    fn elimination(&self) -> bool {
        true
    }
    fn brain_start(&self) -> bool {
        false
    }
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.phase = "music".into();
        self.until = 0.0;
        self.pads = Chairs::pads_of(room);
        self.lit.clear();
        self.own.clear();
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if !d.is_object() {
            return;
        }
        self.phase = d["phase"].as_str().unwrap_or("").to_string();
        self.until = num(&d["until"]);
        self.pads = d["pads"].as_array().into_iter().flatten().map(|p| (num(&p[0]), num(&p[1]))).collect();
        self.lit = d["lit"].as_array().into_iter().flatten().map(num).collect();
        let mut own: Vec<(usize, f64)> = d["own"].as_object().into_iter().flatten().filter_map(|(k, v)| k.parse::<usize>().ok().map(|k| (k, num(v)))).collect();
        own.sort_by_key(|e| e.0);
        self.own = own;
        if self.phase == "stop" {
            self.stop_at = self.until - chairs_find();
        }
    }
    fn bot_keys(&mut self, c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<i64> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if self.phase != "stop" || !c.in_round(mp.id) {
            super::s2_mini::cov("Chairs.bot_keys.1");
            return None;
        }
        let q = pos(room, me);
        if let Some(e) = self.own.iter().find(|e| e.1 == mp.id as f64) {
            let (x, y) = *self.pads.get(e.0)?;
            super::s2_mini::cov("Chairs.bot_keys.2");
            return Some(park_keys(room, me, x, y));
        }
        if (room.tick as f64) - self.stop_at < react_of(cx, bot, me) {
            super::s2_mini::cov("Chairs.bot_keys.3");
            return None;
        }
        if let Some(ch) = self.chair_for(c, room, me) {
            if hypot(q.0 - ch.0, q.1 - ch.1) < 2.4 {
                super::s2_mini::cov("Chairs.bot_keys.4");
                return Some(park_keys(room, me, ch.0, ch.1));
            }
        }
        super::s2_mini::cov("Chairs.bot_keys.5");
        None
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || !c.in_round(mp.id) {
            super::s2_mini::cov("Chairs.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        if let Some(e) = self.own.iter().find(|e| e.1 == mp.id as f64) {
            let (x, y) = *self.pads.get(e.0)?;
            super::s2_mini::cov("Chairs.bot_target.2");
            return Some(Some(tgt(cx, x, y, true, true)));
        }
        if self.phase == "stop" && (room.tick as f64) - self.stop_at >= react_of(cx, bot, me) {
            if let Some(best) = self.chair_for(c, room, me) {
                let direct = hypot(best.0 - q.0, best.1 - q.1) < 3.0;
                super::s2_mini::cov("Chairs.bot_target.3");
                return Some(Some(tgt(cx, best.0, best.1, false, direct)));
            }
        }
        let pads = &self.pads;
        if pads.is_empty() {
            super::s2_mini::cov("Chairs.bot_target.4");
            return Some(None);
        }
        let n = pads.len() as f64;
        let cxx = pads.iter().fold(0.0, |a, p| a + p.0) / n;
        let cy = pads.iter().fold(0.0, |a, p| a + p.1) / n;
        let r = pads.iter().fold(0.0, |a, p| a + hypot(p.0 - cxx, p.1 - cy)) / n;
        let ang = atan2(q.1 - cy, q.0 - cxx) + 0.55 * if mp.id % 2 != 0 { 1.0 } else { -1.0 };
        super::s2_mini::cov("Chairs.bot_target.5");
        Some(Some(tgt(cx, cxx + cos(ang) * r, cy + sin(ang) * r, false, false)))
    }
}

// ---------------------------------------------------------------- Red light, green light

#[derive(Default)]
struct RedLight {
    /// d: light, until, home
    light: String,
    until: f64,
    home: Vec<f64>,
    /// bots: when each notices the light change (a Map)
    notice: Vec<(u8, f64)>,
    /// finishX's cache (-1: not yet)
    fx: Option<f64>,
}
impl RedLight {
    fn finish_x(&mut self, room: &Room) -> f64 {
        if self.fx.is_none() {
            let zs: Vec<f64> = room.map.features.iter().filter(|f| f.kind == FeatType::Endzone).map(|f| f.x as f64).collect();
            self.fx = Some(if zs.is_empty() { room.map.w as f64 - 3.0 } else { zs.iter().fold(f64::INFINITY, |a, &x| min(a, x)) });
        }
        self.fx.unwrap()
    }
}
impl Game for RedLight {
    fn brain_start(&self) -> bool {
        false
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.light = "green".into();
        self.until = 0.0;
        self.home.clear();
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if !d.is_object() {
            return;
        }
        let light = d["light"].as_str().unwrap_or("").to_string();
        let until = num(&d["until"]);
        if light != self.light || until.to_bits() != self.until.to_bits() {
            self.notice.clear();
        }
        self.light = light;
        self.until = until;
        self.home = d["home"].as_array().into_iter().flatten().map(num).collect();
    }
    fn bot_keys(&mut self, _c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<i64> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || self.light == "green" || self.home.contains(&(mp.id as f64)) {
            super::s2_mini::cov("RedLight.bot_keys.1");
            return None;
        }
        let tick = room.tick as f64;
        let at = match self.notice.iter().find(|e| e.0 == mp.id) {
            Some(e) => e.1,
            None => {
                let r = min(react_of(cx, bot, me), 24.0);
                let at = tick + round(r * rand(cx.rng, 0.3, 1.2));
                self.notice.push((mp.id, at));
                at
            }
        };
        if tick < at {
            super::s2_mini::cov("RedLight.bot_keys.2");
            return None;
        }
        super::s2_mini::cov("RedLight.bot_keys.3");
        Some(brake_keys(room, me, 0.15))
    }
    fn bot_target(&mut self, _c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        room.players[me].body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("RedLight.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let fx = self.finish_x(room);
        let y = max(1.5, min(room.map.h as f64 - 1.5, q.1));
        super::s2_mini::cov("RedLight.bot_target.2");
        Some(Some(tgt(cx, fx + 1.0, y, false, false)))
    }
}

// ---------------------------------------------------------------- Survival waves

#[derive(Clone, Debug)]
enum Hit {
    /// a circle (x, y, r)
    C(f64, f64, f64),
    /// a bar (axis, at, half width, gap from, gap to)
    B(f64, f64, f64, f64, f64),
    None,
}
#[derive(Default)]
struct Survival {
    /// d.hits: the strike and the tick it lands
    hits: Vec<(Hit, f64)>,
}
impl Survival {
    /// danger(x, y): 0 inside a strike still to land, else the distance to its edge (Infinity: none)
    fn danger(&self, tick: f64, x: f64, y: f64) -> f64 {
        let mut d = f64::INFINITY;
        for (h, at) in &self.hits {
            if *at <= tick {
                continue;
            }
            match *h {
                Hit::C(cx, cy, r) => d = min(d, max(0.0, hypot(x - cx, y - cy) - r)),
                Hit::B(axis, at, half, g0, g1) => {
                    let (along, across) = if axis == 0.0 { (x, y) } else { (y, x) };
                    d = min(d, if along > g0 + 0.3 && along < g1 - 0.3 { f64::INFINITY } else { max(0.0, (across - at).abs() - half) });
                }
                Hit::None => {}
            }
        }
        d
    }
}
impl Game for Survival {
    fn elimination(&self) -> bool {
        true
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.hits.clear();
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if !d.is_object() {
            return;
        }
        self.hits = d["hits"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|h| {
                let k = if let Some(c) = h["c"].as_array() {
                    Hit::C(num(&c[0]), num(&c[1]), num(&c[2]))
                } else if let Some(b) = h["b"].as_array() {
                    Hit::B(num(&b[0]), num(&b[1]), num(&b[2]), num(&b[3]), num(&b[4]))
                } else {
                    Hit::None
                };
                (k, num(&h["at"]))
            })
            .collect();
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || !c.in_round(mp.id) {
            super::s2_mini::cov("Survival.bot_target.1");
            return Some(None);
        }
        let tick = room.tick as f64;
        let q = pos(room, me);
        let m = &room.map;
        let margin = 0.9;
        if self.danger(tick, q.0, q.1) < margin {
            let mut best: Option<Pt> = None;
            let mut bd = f64::INFINITY;
            for dy in -7..=7i64 {
                for dx in -7..=7i64 {
                    let x = q.0.floor() + dx as f64 + 0.5;
                    let y = q.1.floor() + dy as f64 + 0.5;
                    if x < 1.5 || y < 1.5 || x > m.w as f64 - 1.5 || y > m.h as f64 - 1.5 || is_solid_char(tile(m, x.floor() as i64, y.floor() as i64)) {
                        continue;
                    }
                    if self.danger(tick, x, y) < margin + 0.4 {
                        continue;
                    }
                    let d = hypot(dx as f64, dy as f64);
                    if d < bd {
                        bd = d;
                        best = Some(pt(x, y));
                    }
                }
            }
            if let Some(b) = best {
                super::s2_mini::cov("Survival.bot_target.2");
                return Some(Some(tgt(cx, b.x, b.y, false, true)));
            }
        }
        let mut ch: Vec<Pt> = vec![];
        for p in c.live(room) {
            if p != me {
                ch.push(Core::ahead(cx, p, 0.3));
            }
        }
        ch.push(pt(-50.0, -50.0));
        let ok = |x: i64, y: i64| self.danger(tick, x as f64 + 0.5, y as f64 + 0.5) > 1.5;
        let spots = c.open_tiles(m, Some(&ok));
        super::s2_mini::cov("Survival.bot_target.3");
        Some(c.flee_from(cx, me, &ch, &spots))
    }
}

// ---------------------------------------------------------------- Simon says

#[derive(Clone, Debug, PartialEq)]
enum Cmd {
    Zone(char),
    Still,
    Wall,
}
struct Simon {
    /// d: text, until, phase ("say" | "pause"), n
    phase: String,
    cmd: Cmd,
    simon: bool,
    from: f64,
    /// bots: whether each one does it this time (a Map)
    obey: Vec<(u8, bool)>,
}
impl Default for Simon {
    fn default() -> Simon {
        Simon { phase: "pause".into(), cmd: Cmd::Still, simon: true, from: 0.0, obey: vec![] }
    }
}
impl Simon {
    fn obeys(&mut self, cx: &mut Ctx, bot: &Bot, me: usize) -> bool {
        let id = cx.room.players[me].id;
        if let Some(e) = self.obey.iter().find(|e| e.0 == id) {
            super::s2_mini::cov("Simon.obeys.1");
            return e.1;
        }
        let tactics = if cx.room.players[me].is_bot() { bot.skill(cx.room).tactics as f64 } else { 1.0 };
        let o = if self.simon { cx.rng.random() < 0.82 + tactics * 0.04 } else { cx.rng.random() < 0.32 - tactics * 0.07 };
        self.obey.push((id, o));
        o
    }
    fn on_zone(room: &Room, me: usize, c: char) -> bool {
        let q = pos(room, me);
        tile(&room.map, q.0.floor() as i64, q.1.floor() as i64) == Some(c)
    }
    fn by_wall(room: &Room, me: usize) -> bool {
        let q = pos(room, me);
        let m = &room.map;
        let r = PHYS.ball_radius + 0.3;
        let mut y = (q.1 - r).floor();
        while y <= (q.1 + r).floor() {
            let mut x = (q.0 - r).floor();
            while x <= (q.0 + r).floor() {
                let c = tile(m, x as i64, y as i64);
                if c.is_some() && (is_solid_char(c) || is_diag_char(c)) {
                    let nx = max(x, min(q.0, x + 1.0));
                    let ny = max(y, min(q.1, y + 1.0));
                    if hypot(q.0 - nx, q.1 - ny) < r {
                        return true;
                    }
                }
                x += 1.0;
            }
            y += 1.0;
        }
        false
    }
}
impl Game for Simon {
    fn elimination(&self) -> bool {
        true
    }
    fn setup(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.phase = "pause".into();
    }
    fn begin(&mut self, _c: &mut Core, _room: &Room, _rng: &mut Rng) {
        self.phase = "pause".into();
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        if d.is_object() {
            self.phase = d["phase"].as_str().unwrap_or("").to_string();
        }
    }
    fn extra_in(&mut self, _c: &mut Core, _room: &Room, x: &Value) {
        let cv = &x["c"];
        if cv.is_object() {
            self.cmd = match cv["k"].as_str() {
                Some("zone") => Cmd::Zone(cv["c"].as_str().and_then(|s| s.chars().next()).unwrap_or('\0')),
                Some("wall") => Cmd::Wall,
                _ => Cmd::Still,
            };
        }
        self.simon = x["s"].as_bool().unwrap_or(true);
        let f = x["f"].as_f64().unwrap_or(0.0);
        if f.to_bits() != self.from.to_bits() {
            self.obey.clear();
        }
        self.from = f;
    }
    fn bot_keys(&mut self, c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<i64> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if self.phase != "say" || self.cmd != Cmd::Still || !c.in_round(mp.id) {
            super::s2_mini::cov("Simon.bot_keys.1");
            return None;
        }
        if (room.tick as f64) - self.from < react_of(cx, bot, me) * 0.6 {
            super::s2_mini::cov("Simon.bot_keys.2");
            return None;
        }
        if self.obeys(cx, bot, me) {
            super::s2_mini::cov("Simon.bot_keys.3");
            Some(brake_keys(cx.room, me, 0.1))
        } else {
            super::s2_mini::cov("Simon.bot_keys.4");
            None
        }
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || !c.in_round(mp.id) {
            super::s2_mini::cov("Simon.bot_target.1");
            return Some(None);
        }
        let q = pos(room, me);
        let m = &room.map;
        let (mx, my) = (m.w as f64 / 2.0, m.h as f64 / 2.0);
        if self.phase != "say" || (room.tick as f64) - self.from < react_of(cx, bot, me) {
            super::s2_mini::cov("Simon.bot_target.2");
            return Some(Some(tgt(cx, mx, my, true, false)));
        }
        let act = self.obeys(cx, bot, me);
        let room = cx.room;
        let m = &room.map;
        let cmd = self.cmd.clone();
        if cmd == Cmd::Still {
            super::s2_mini::cov("Simon.bot_target.3");
            return Some(None);
        }
        let g = |x: i64, y: i64| tile(m, x, y);
        let z = |x: i64, y: i64| matches!(cmd, Cmd::Zone(zc) if g(x, y) == Some(zc));
        let mut tiles: Vec<Pt> = vec![];
        for y in 1..(m.h as i64 - 1) {
            for x in 1..(m.w as i64 - 1) {
                let ok = if let Cmd::Zone(_) = cmd {
                    z(x, y) && z(x + 1, y) && z(x - 1, y) && z(x, y + 1) && z(x, y - 1)
                } else {
                    (is_solid_char(g(x + 1, y)) || is_solid_char(g(x - 1, y)) || is_solid_char(g(x, y + 1)) || is_solid_char(g(x, y - 1))) && !is_solid_char(g(x, y))
                };
                if ok {
                    tiles.push(pt(x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        if act {
            let mut best = tiles.first().copied();
            let mut bd = f64::INFINITY;
            for t in &tiles {
                let d = hypot(t.x - q.0, t.y - q.1);
                if d < bd {
                    bd = d;
                    best = Some(*t);
                }
            }
            super::s2_mini::cov("Simon.bot_target.4");
            return Some(best.map(|b| tgt(cx, b.x, b.y, bd < 2.5, bd < 2.5)));
        }
        let on = match cmd {
            Cmd::Zone(zc) => Simon::on_zone(room, me, zc),
            _ => Simon::by_wall(room, me),
        };
        if on {
            super::s2_mini::cov("Simon.bot_target.5");
            return Some(Some(tgt(cx, mx, my, true, false)));
        }
        super::s2_mini::cov("Simon.bot_target.6");
        Some(None)
    }
}
