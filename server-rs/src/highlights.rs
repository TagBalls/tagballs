//! Play of the game (src/server/highlights.ts): the last 10 s of the game at 30 frames a second (the snapshot bodies
//! and the events, as JSON), moments scored as they happen (grabs, tags and tag streaks, saves, captures), the best
//! three separate ones kept as clips. The end screen plays them, and lasts long enough to (Room's potg).
use std::collections::{HashMap, VecDeque};
use std::rc::Rc;

const KEEP: u32 = 600;
const LEAD: u32 = 420;
const TAIL: u32 = 84;
const KEYFRAME: u32 = 60;
pub const KEEP_TOP: usize = 3;

#[derive(Clone)]
struct Frame {
    tick: u32,
    snap: Vec<u8>,
    ev: Vec<String>,
    feats: Option<Vec<(u32, u32)>>,
    st: Option<String>,
}
#[derive(Clone)]
struct Moment {
    at: u32,
    from: i64,
    score: f64,
    star: u8,
    title: String,
    kind: &'static str,
}
pub struct Top {
    pub score: f64,
    pub at: u32,
    pub first: u32,
    pub last: u32,
    title: String,
    kind: &'static str,
    star: u8,
    map_id: String,
    players: String,
    frames: Vec<Rc<Frame>>,
}
/// what the scoring reads of a tick's events
pub enum Ev {
    Grab(u8),
    Pop(u8, Option<u8>, bool),
    Cap(u8),
}

#[derive(Default)]
pub struct Highlights {
    ring: VecDeque<Rc<Frame>>,
    carry: Vec<String>,
    last_key: i64,
    last_st: String,
    tags: HashMap<u8, Vec<u32>>,
    grabbed: HashMap<u8, u32>,
    /// player → tick they last flew off a ramp (room/air.rs)
    launched: HashMap<u8, u32>,
    pending: Vec<Moment>,
    pub top: Vec<Top>,
}

impl Highlights {
    pub fn new() -> Highlights {
        Highlights { last_key: -1_000_000_000, ..Default::default() }
    }
    /// Highlights.launch: a ball flew off a ramp
    pub fn launch(&mut self, id: u8, tick: u32) {
        self.launched.insert(id, tick);
    }
    /// a moment's tail plays out this tick: a clip will be cut (and needs the players list)
    pub fn cut_due(&self, tick: u32) -> bool {
        self.pending.iter().any(|m| tick >= m.at + TAIL)
    }
    pub fn reset(&mut self) {
        self.tags.clear();
        self.grabbed.clear();
        self.launched.clear();
        self.pending.clear();
        self.top.clear();
    }
    /// Highlights.tick: the tick's snapshot body, its events (as the scoring reads them, and as JSON), the features,
    /// the clip state (phase, score and clock) as JSON, and whether the game counts
    #[allow(clippy::too_many_arguments)]
    pub fn tick(&mut self, tick: u32, snap: &[u8], evs: &[Ev], ev_json: Vec<String>, feats: &[(u32, u32)], st: String, sig: String, counting: bool, name: &dyn Fn(u8) -> String, is_bot: &dyn Fn(u8) -> bool, players_json: &dyn Fn() -> String, map_id: &str) {
        if counting {
            self.score(tick, evs, name, is_bot);
        }
        if tick % 2 == 1 {
            self.carry.extend(ev_json);
        } else {
            let mut ev = std::mem::take(&mut self.carry);
            ev.extend(ev_json);
            let key = tick as i64 - self.last_key >= KEYFRAME as i64;
            let mut f = Frame { tick, snap: snap.to_vec(), ev, feats: None, st: None };
            if key {
                f.feats = Some(feats.to_vec());
                self.last_key = tick as i64;
            }
            // (sig: what a change is, the state without the egg's clocks)
            if key || sig != self.last_st {
                f.st = Some(st);
            }
            self.last_st = sig;
            self.ring.push_back(Rc::new(f));
            while self.ring.front().map_or(false, |f| (f.tick as i64) < tick as i64 - KEEP as i64) {
                self.ring.pop_front();
            }
        }
        // moments whose tail has played out
        let mut i = self.pending.len();
        while i > 0 {
            i -= 1;
            let m = self.pending[i].clone();
            if tick < m.at + TAIL {
                continue;
            }
            self.pending.remove(i);
            if self.qualifies(&m) {
                self.top.retain(|x| (x.at as i64 - m.at as i64).abs() >= (LEAD + TAIL) as i64);
                let t = self.cut(&m, &players_json(), map_id);
                self.top.push(t);
                // (a stable sort, best first, as Array.prototype.sort)
                self.top.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
                self.top.truncate(KEEP_TOP);
            }
        }
    }
    fn consider(&mut self, mut m: Moment, bot: bool) {
        if bot {
            m.score *= 0.7;
        }
        if !self.qualifies(&m) {
            return;
        }
        self.pending.retain(|p| !(p.star == m.star && p.score <= m.score));
        self.pending.push(m);
    }
    fn qualifies(&self, m: &Moment) -> bool {
        let near: Vec<&Top> = self.top.iter().filter(|x| ((x.at as i64 - m.at as i64).abs()) < (LEAD + TAIL) as i64).collect();
        if !near.is_empty() {
            return near.iter().all(|x| m.score > x.score);
        }
        self.top.len() < KEEP_TOP || m.score > self.top[self.top.len() - 1].score
    }
    fn score(&mut self, tick: u32, evs: &[Ev], name: &dyn Fn(u8) -> String, is_bot: &dyn Fn(u8) -> bool) {
        for e in evs {
            match *e {
                Ev::Grab(id) => {
                    self.grabbed.insert(id, tick);
                    self.consider(Moment { at: tick, from: tick as i64 - 240, score: 0.8, star: id, title: format!("{} takes the flag", name(id)), kind: "Flag grab" }, is_bot(id));
                }
                Ev::Pop(id, Some(by), true) => {
                    let mut list: Vec<u32> = self.tags.get(&by).cloned().unwrap_or_default().into_iter().filter(|&t| tick - t < 360).collect();
                    list.push(tick);
                    self.tags.insert(by, list.clone());
                    if let Some(&held) = self.grabbed.get(&id) {
                        let secs = (tick - held) as f64 / 60.0;
                        if secs >= 2.5 {
                            let from = tick as i64 - (LEAD as f64).min(crate::room::js_round((secs + 1.5) * 60.0)) as i64;
                            self.consider(Moment { at: tick, from, score: 3.0 + 0.4 * secs.min(12.0), star: by, title: format!("{} saves it", name(by)), kind: "Clutch return" }, is_bot(by));
                        }
                    }
                    if list.len() == 1 {
                        self.consider(Moment { at: tick, from: tick as i64 - 240, score: 1.0, star: by, title: format!("{} gets a tag", name(by)), kind: "Tag" }, is_bot(by));
                    }
                    if list.len() >= 2 {
                        let n = list.len();
                        let kind = match n { 2 => "Double tag", 3 => "Triple tag", _ => "Tag streak" };
                        let from = list[0] as i64 - 90;
                        self.consider(Moment { at: tick, from, score: 2.2 * n as f64 + if n >= 3 { 2.0 } else { 0.0 }, star: by, title: format!("{}: {} tags", name(by), n), kind }, is_bot(by));
                    }
                }
                Ev::Cap(id) if id != 0 => {
                    let held = self.grabbed.get(&id).copied();
                    let secs = held.map_or(0.0, |h| (tick - h) as f64 / 60.0);
                    let tags = self.tags.get(&id).map_or(0, |l| l.iter().filter(|&&t| tick - t < 480).count());
                    // (flew off a ramp in the last 8 s: a flying cap)
                    let flew = self.launched.get(&id).map_or(false, |&l| l as i64 > tick as i64 - 480);
                    let title = if flew { format!("{} flies in to score", name(id)) } else if tags > 0 { format!("{} fights through and scores", name(id)) } else { format!("{} scores", name(id)) };
                    let kind = if flew { "Flying cap" } else if tags > 0 { "Tough cap" } else { "Cap" };
                    self.consider(Moment { at: tick, from: tick as i64 - LEAD as i64, star: id, score: 6.0 + 1.5 * tags as f64 + 0.3 * secs.min(10.0) + if flew { 2.5 } else { 0.0 }, title, kind }, is_bot(id));
                }
                _ => {}
            }
            match *e {
                Ev::Pop(id, _, _) | Ev::Cap(id) => {
                    self.grabbed.remove(&id);
                }
                _ => {}
            }
        }
    }
    fn cut(&self, m: &Moment, players: &str, map_id: &str) -> Top {
        let mut start: i64 = -1;
        for (i, f) in self.ring.iter().enumerate() {
            if f.feats.is_none() {
                continue;
            }
            if start < 0 || (f.tick as i64) <= m.from {
                start = i as i64;
            }
            if f.tick as i64 > m.from {
                break;
            }
        }
        let start = start.max(0) as usize;
        // (a later key frame whose features the clip leaves out, big maps: a copy without them, so the clip does not
        // keep a big map's features alive past the ring)
        let frames: Vec<Rc<Frame>> = self
            .ring
            .iter()
            .skip(start)
            .enumerate()
            .map(|(k, f)| if k > 0 && f.feats.as_ref().is_some_and(|fs| fs.len() > crate::maplimits::V1.features) { Rc::new(Frame { feats: None, ..(**f).clone() }) } else { f.clone() })
            .collect();
        let first = self.ring.get(start).map_or(0, |f| f.tick);
        let last = self.ring.back().map_or(0, |f| f.tick);
        Top { score: m.score, at: m.at, first, last, title: m.title.clone(), kind: m.kind, star: m.star, map_id: map_id.to_string(), players: players.to_string(), frames }
    }
}

impl Top {
    pub fn json(&self) -> String {
        let mut frames = vec![];
        for (k, f) in self.frames.iter().enumerate() {
            let mut o = format!("{{\"tick\":{},\"snap\":\"{}\"", f.tick, b64(&f.snap));
            if !f.ev.is_empty() {
                o.push_str(&format!(",\"ev\":[{}]", f.ev.join(",")));
            }
            if let Some(fs) = f.feats.as_ref().filter(|fs| k == 0 || fs.len() <= crate::maplimits::V1.features) {
                let v: Vec<String> = fs.iter().map(|(s, u)| format!("{{\"s\":{s},\"u\":{u}}}")).collect();
                o.push_str(&format!(",\"feats\":[{}]", v.join(",")));
            }
            if let Some(st) = &f.st {
                o.push_str(&format!(",\"st\":{st}"));
            }
            o.push('}');
            frames.push(o);
        }
        format!("{{\"title\":{},\"kind\":\"{}\",\"star\":{},\"mapId\":{},\"players\":{},\"frames\":[{}]}}", serde_json::Value::String(self.title.clone()), self.kind, self.star, serde_json::Value::String(self.map_id.clone()), self.players, frames.join(","))
    }
}

fn b64(d: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::with_capacity(d.len() * 4 / 3 + 4);
    for c in d.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        s.push(T[(n >> 18) as usize & 63] as char);
        s.push(T[(n >> 12) as usize & 63] as char);
        s.push(if c.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        s.push(if c.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    s
}
