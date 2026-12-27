use crate::brain_rs::rng::Rng;
use crate::brain_rs::world::World;
use crate::room::{Room, PHASE_ENDED};
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufReader, BufWriter, Read, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::Instant;

mod stuck;
pub(crate) mod scene;

/// the recorder's clock (record.rs T0), so the rooms' clocks repeat
const T0: f64 = 1_794_830_400_000.0;

// ---- the brains ----

/// one side's brain: this binary's, or another build's through `brain-pipe`
enum Brain {
    Own(Box<World>),
    Pipe { child: Child, inp: BufWriter<ChildStdin>, out: BufReader<ChildStdout> },
}

/// (LADDER_DEGRADE=1: a game the gate refuses is played degraded, as a server room plays it (net.rs degrade_on), so
/// side b can be the bots live servers play today; a brain-pipe child reads the same variable)
fn world(seed: u32) -> World {
    let mut w = World::new(seed);
    w.rng = Rng::new(seed);
    w.degrade_on = std::env::var("LADDER_DEGRADE").as_deref() == Ok("1");
    w
}

fn frame(w: &mut impl Write, op: u8, d: &[u8]) {
    w.write_all(&[op]).and_then(|_| w.write_all(&(d.len() as u32).to_le_bytes())).and_then(|_| w.write_all(d)).expect("brain-pipe write");
}
fn read_frame(r: &mut impl Read) -> Option<(u8, Vec<u8>)> {
    let mut h = [0u8; 5];
    r.read_exact(&mut h).ok()?;
    let n = u32::from_le_bytes(h[1..5].try_into().unwrap()) as usize;
    let mut d = vec![0u8; n];
    r.read_exact(&mut d).ok()?;
    Some((h[0], d))
}

impl Brain {
    fn open(spec: &str) -> Brain {
        if spec == "self" {
            return Brain::Own(Box::new(world(1)));
        }
        let mut child = Command::new(spec).arg("brain-pipe").stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::inherit()).spawn().unwrap_or_else(|e| panic!("{spec} brain-pipe: {e}"));
        let inp = BufWriter::new(child.stdin.take().unwrap());
        let out = BufReader::new(child.stdout.take().unwrap());
        Brain::Pipe { child, inp, out }
    }
    /// a new game: a fresh brain with this seed
    fn reset(&mut self, seed: u32) {
        match self {
            Brain::Own(w) => **w = world(seed),
            Brain::Pipe { inp, .. } => frame(inp, 2, &seed.to_le_bytes()),
        }
    }
    /// the room's messages of one tick (text: a roster), in order; the answers to the states
    fn feed(&mut self, msgs: &[(bool, Vec<u8>)]) -> Vec<Vec<u8>> {
        match self {
            Brain::Own(w) => msgs.iter().filter_map(|(text, d)| w.on_message(*text, d)).collect(),
            Brain::Pipe { inp, out, .. } => {
                for (text, d) in msgs {
                    frame(inp, if *text { 0 } else { 1 }, d);
                }
                inp.flush().expect("brain-pipe flush");
                let mut got = vec![];
                for _ in msgs.iter().filter(|m| !m.0) {
                    let (has, d) = read_frame(out).expect("brain-pipe: the child stopped");
                    if has == 1 {
                        got.push(d);
                    }
                }
                got
            }
        }
    }
}
impl Drop for Brain {
    fn drop(&mut self) {
        if let Brain::Pipe { child, .. } = self {
            // (its stdin closes with the writer; it ends at EOF; killed if it hasn't)
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// `tb-rooms brain-pipe`: frames on stdin (u8 op, u32 length, bytes): 0 a roster (text), 1 a state (answered: u8 1 and
/// the keys, or u8 0), 2 a new brain (u32 seed). Ends at EOF.
/// BOT_DEF=cut,regrab: the defense switches (brain_rs/defense.rs) for this binary's own brain, ladder builds only
pub(crate) fn def_from_env() {
    if let Ok(v) = std::env::var("BOT_DEF") {
        crate::brain_rs::defense::set_def(&v);
    }
}

pub fn pipe() {
    def_from_env();
    let mut r = BufReader::new(std::io::stdin().lock());
    let mut w = BufWriter::new(std::io::stdout().lock());
    let mut b = world(1);
    while let Some((op, d)) = read_frame(&mut r) {
        match op {
            0 => {
                b.on_message(true, &d);
            }
            1 => {
                match b.on_message(false, &d) {
                    Some(a) => frame(&mut w, 1, &a),
                    None => frame(&mut w, 0, &[]),
                }
            }
            2 => b = world(u32::from_le_bytes(d[..4].try_into().unwrap())),
            _ => panic!("brain-pipe: op {op}"),
        }
        // (answers flushed once nothing more of the tick is waiting: the ladder reads them after its last write)
        if r.buffer().is_empty() {
            w.flush().expect("brain-pipe flush");
        }
    }
    let _ = w.flush();
}

// ---- an answer kept to one team's bots ----

/// the brain's keys message (brain.rs Link::heard: u8 2, u32 tick, u8 n, n x (u8 id, u16 keys); u8 m, m x (u8 id, f64,
/// f64) passes; u8 3, u32 length, the tail's JSON) with only these bots' rows; whether the tail had more than aims (a
/// mode's own output, which this ladder can't split by team: counted)
pub(crate) fn keep(d: &[u8], ids: &[u8]) -> (Vec<u8>, bool) {
    if d.len() < 6 || d[0] != 2 {
        return (d.to_vec(), false);
    }
    let n = d[5] as usize;
    let mut o = 6;
    let mut rows = vec![];
    for _ in 0..n {
        if o + 3 > d.len() {
            break;
        }
        if ids.contains(&d[o]) {
            rows.extend_from_slice(&d[o..o + 3]);
        }
        o += 3;
    }
    let mut out = d[..5].to_vec();
    out.push((rows.len() / 3) as u8);
    out.extend_from_slice(&rows);
    if o >= d.len() {
        return (out, false);
    }
    let m = d[o] as usize;
    o += 1;
    let mut passes = vec![];
    for _ in 0..m {
        if o + 17 > d.len() {
            break;
        }
        if ids.contains(&d[o]) {
            passes.extend_from_slice(&d[o..o + 17]);
        }
        o += 17;
    }
    out.push((passes.len() / 17) as u8);
    out.extend_from_slice(&passes);
    let mut more = false;
    if o + 5 <= d.len() && d[o] == 3 {
        let l = u32::from_le_bytes(d[o + 1..o + 5].try_into().unwrap()) as usize;
        if let Some(Ok(mut v)) = d.get(o + 5..o + 5 + l).map(serde_json::from_slice::<Value>) {
            if let Some(obj) = v.as_object_mut() {
                more = obj.keys().any(|k| k != "aim");
                if let Some(Value::Array(a)) = obj.get_mut("aim") {
                    a.retain(|r| r.get(0).and_then(|x| x.as_f64()).map_or(false, |id| ids.contains(&(id as u8))));
                }
            }
            let s = v.to_string();
            out.push(3);
            out.extend_from_slice(&(s.len() as u32).to_le_bytes());
            out.extend_from_slice(s.as_bytes());
        }
    }
    (out, more)
}

/// a roster with every bot at this level (a side whose level isn't the room's)
fn roster_at(s: &[u8], level: &str) -> Vec<u8> {
    let Ok(mut v) = serde_json::from_slice::<Value>(s) else { return s.to_vec() };
    if let Some(a) = v["balls"].as_array_mut() {
        for b in a.iter_mut().filter(|b| b["bot"].is_string()) {
            b["bot"] = json!(level);
        }
    }
    v.to_string().into_bytes()
}

// ---- the sets ----

/// a set's entry: its name, the map (a built-in id, or a file's path from the working folder), the host's rules
#[derive(Clone)]
struct Entry {
    name: String,
    map: String,
    rules: Option<Value>,
}

/// the set file: `<set> <entry> <map> [rules JSON]` a line, # comments; `which` a set's name or entries by name
fn entries(file: &str, which: &str) -> Vec<Entry> {
    let mut all: Vec<(String, Entry)> = vec![];
    for l in std::fs::read_to_string(file).unwrap_or_else(|e| panic!("{file}: {e}")).lines() {
        let l = l.trim();
        if l.is_empty() || l.starts_with('#') {
            continue;
        }
        let mut f = l.splitn(4, char::is_whitespace);
        let (set, name, map) = (f.next().unwrap(), f.next().expect("entry"), f.next().expect("map"));
        let rules = f.next().map(|r| serde_json::from_str(r.trim()).unwrap_or_else(|e| panic!("{name} rules: {e}")));
        all.push((set.to_string(), Entry { name: name.to_string(), map: map.to_string(), rules }));
    }
    let of_set: Vec<Entry> = all.iter().filter(|(s, _)| s == which).map(|(_, e)| e.clone()).collect();
    if !of_set.is_empty() {
        return of_set;
    }
    // (entries by name, from any set; the first of a name)
    which.split(',').map(|n| all.iter().find(|(_, e)| e.name == n).map(|(_, e)| e.clone()).unwrap_or_else(|| panic!("no set or entry {n} in {file}"))).collect()
}

// ---- bombs and boosts touched (bots-bombs): by role at the touch, and what came of it ----

/// one side's touches: [boost, bomb] x role (0 carrier, 1 chasing: the other team holds a flag, 2 free); popped within
/// 3 s of the touch; a carrier's touch with a cap of theirs within 10 s; balls of the other team and of its own within 4
/// tiles of a bomb it set off (thrown at 11 tiles a second or more)
#[derive(Default, Clone, Copy)]
struct Tele {
    t: [[u32; 3]; 2],
    died: [u32; 2],
    capped: [u32; 2],
    foes: u32,
    mates: u32,
}
impl Tele {
    fn json(&self) -> Value {
        json!({ "boost": self.t[0], "bomb": self.t[1], "died": self.died, "capped": self.capped, "foes": self.foes, "mates": self.mates })
    }
    fn of(v: &Value) -> Tele {
        let a3 = |k: &str| [0, 1, 2].map(|i| v[k][i].as_u64().unwrap_or(0) as u32);
        let a2 = |k: &str| [0, 1].map(|i| v[k][i].as_u64().unwrap_or(0) as u32);
        Tele { t: [a3("boost"), a3("bomb")], died: a2("died"), capped: a2("capped"), foes: v["foes"].as_u64().unwrap_or(0) as u32, mates: v["mates"].as_u64().unwrap_or(0) as u32 }
    }
    fn add(&mut self, o: &Tele) {
        for k in 0..2 {
            for r in 0..3 {
                self.t[k][r] += o.t[k][r];
            }
            self.died[k] += o.died[k];
            self.capped[k] += o.capped[k];
        }
        self.foes += o.foes;
        self.mates += o.mates;
    }
}
/// the touches being followed: (player, side, kind 0 boost 1 bomb, tick, a carrier's (cleared once capped), popped)
struct Watch {
    open: Vec<(usize, usize, usize, u32, bool, bool)>,
    bombs: Vec<u32>,
    tele: [Tele; 2],
}
impl Watch {
    fn new() -> Watch {
        Watch { open: vec![], bombs: vec![], tele: [Tele::default(); 2] }
    }
    fn step(&mut self, room: &Room, a_team: u8, n: u32) {
        use crate::room::Event;
        let side = |t: u8| if t == a_team { Some(0usize) } else if t == 3 - a_team { Some(1) } else { None };
        if self.bombs.len() != room.players.len() {
            self.bombs = room.players.iter().map(|p| p.ext.stats.bombs).collect();
            self.open.clear();
        }
        let role = |i: usize| {
            let p = &room.players[i];
            if p.carrying >= 0 {
                0
            } else if room.players.iter().any(|o| o.team != p.team && o.carrying >= 0) {
                1
            } else {
                2
            }
        };
        let mut touched: Vec<(usize, usize)> = vec![];
        for e in &room.events {
            match e {
                Event::Boost { id, .. } => {
                    if let Some(i) = room.players.iter().position(|p| p.id == *id && p.bot.is_some()) {
                        touched.push((i, 0));
                    }
                }
                Event::Bomb { x, y, .. } => {
                    for (i, p) in room.players.iter().enumerate() {
                        if p.bot.is_none() || p.ext.stats.bombs == self.bombs[i] {
                            continue;
                        }
                        touched.push((i, 1));
                        let Some(k) = side(p.team) else { continue };
                        for o in room.players.iter().filter(|o| o.alive && o.h >= 0 && o.id != p.id) {
                            let b = room.sim.body(o.h);
                            if ((b.px - x).powi(2) + (b.py - y).powi(2)).sqrt() < 4.0 {
                                if o.team == p.team {
                                    self.tele[k].mates += 1
                                } else {
                                    self.tele[k].foes += 1
                                }
                            }
                        }
                    }
                }
                _ => {}
            }
        }
        for (i, kind) in touched {
            let Some(k) = side(room.players[i].team) else { continue };
            let r = role(i);
            self.tele[k].t[kind][r] += 1;
            self.open.push((i, k, kind, n, r == 0, false));
        }
        for (i, p) in room.players.iter().enumerate() {
            self.bombs[i] = p.ext.stats.bombs;
        }
        for e in &room.events {
            match e {
                Event::Pop { id, .. } => {
                    for w in self.open.iter_mut().filter(|w| room.players[w.0].id == *id && n - w.3 <= 180 && !w.5) {
                        w.5 = true;
                        self.tele[w.1].died[w.2] += 1;
                    }
                }
                Event::Cap { id, .. } => {
                    for w in self.open.iter_mut().filter(|w| w.4 && room.players[w.0].id == *id && n - w.3 <= 600) {
                        w.4 = false;
                        self.tele[w.1].capped[w.2] += 1;
                    }
                }
                _ => {}
            }
        }
        self.open.retain(|w| n - w.3 <= 600);
    }
}

// ---- one game ----

#[derive(Default, Clone, Copy)]
struct Side {
    caps: u32,
    grabs: u32,
    tags: u32,
    returns: u32,
    pops: u32,
    powerups: u32,
    hold_ticks: u32,
    /// defense: as defenders, samples every half second of an enemy carrier with a way
    /// home ahead, the nearest defender's distance (tenths of a tile) to the carrier and to the point 6 tiles ahead on
    /// its way home; carries of our flag that went 10+ tiles from its stand, and how many of those we tagged
    dsamp: u32,
    dcar: u32,
    dahead: u32,
    far: u32,
    far_tag: u32,
    /// as grabbers: flag resets (a cap or a return) followed by our grab of that flag, and the ticks between
    rst: u32,
    rgap: u32,
}
impl Side {
    fn json(&self) -> Value {
        json!({ "caps": self.caps, "grabs": self.grabs, "tags": self.tags, "returns": self.returns, "pops": self.pops, "powerups": self.powerups, "hold": self.hold_ticks,
            "dsamp": self.dsamp, "dcar": self.dcar, "dahead": self.dahead, "far": self.far, "farTag": self.far_tag, "rst": self.rst, "rgap": self.rgap })
    }
    fn of(v: &Value) -> Side {
        let g = |k: &str| v[k].as_u64().unwrap_or(0) as u32;
        Side { caps: g("caps"), grabs: g("grabs"), tags: g("tags"), returns: g("returns"), pops: g("pops"), powerups: g("powerups"), hold_ticks: g("hold"),
            dsamp: g("dsamp"), dcar: g("dcar"), dahead: g("dahead"), far: g("far"), far_tag: g("farTag"), rst: g("rst"), rgap: g("rgap") }
    }
    fn add(&mut self, o: &Side) {
        self.caps += o.caps;
        self.grabs += o.grabs;
        self.tags += o.tags;
        self.returns += o.returns;
        self.pops += o.pops;
        self.powerups += o.powerups;
        self.hold_ticks += o.hold_ticks;
        self.dsamp += o.dsamp;
        self.dcar += o.dcar;
        self.dahead += o.dahead;
        self.far += o.far;
        self.far_tag += o.far_tag;
        self.rst += o.rst;
        self.rgap += o.rgap;
    }
}

struct Opts {
    minutes: u64,
    size: u64,
    level: String,
    b_level: String,
    delay: u32,
}

fn mix(x: u32) -> u32 {
    let mut z = x.wrapping_add(0x9e37_79b9);
    z = (z ^ (z >> 16)).wrapping_mul(0x85eb_ca6b);
    z = (z ^ (z >> 13)).wrapping_mul(0xc2b2_ae35);
    (z ^ (z >> 16)).max(1)
}

/// one game: A's bots on team `a_team`; the line written for it
fn game(maps: &Value, e: &Entry, a_team: u8, seed: u64, o: &Opts, brains: &mut [Brain; 2]) -> Value {
    let t_start = Instant::now();
    let def: Value = if e.map.ends_with(".json") {
        serde_json::from_str(&std::fs::read_to_string(&e.map).unwrap_or_else(|x| panic!("{}: {x}", e.map))).expect("map file")
    } else {
        maps["maps"].get(&e.map).cloned().unwrap_or_else(|| panic!("no built-in map {} in maps.json", e.map))
    };
    let mode = def["mode"].as_str().unwrap_or("ctf").to_string();
    let settings = json!({ "teamSize": o.size, "timeLimitMin": o.minutes, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": o.level });
    let mut spec = json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": format!("ladder-{}", e.name), "code": "x", "region": "", "seed": seed, "t0": T0 });
    if let Some(r) = &e.rules {
        spec["rules"] = r.clone();
    }
    let mut b = crate::room::base::game(&spec);
    if let Some(m) = b.as_object_mut() {
        m.remove("lobby");
    }
    b["fillTo"] = json!(o.size);
    crate::goldens::switches(&b);
    crate::room::botchat::golden_first_room();
    let mut room: Room = crate::goldens::open(&b);
    // (each brain's seed from the room's, the entry and the side: a fresh draw every entry, the same for both colours)
    let at = e.name.bytes().fold(0x811c_9dc5u32, |h, c| (h ^ c as u32).wrapping_mul(0x0100_0193));
    for (k, br) in brains.iter_mut().enumerate() {
        br.reset(mix(seed as u32 ^ at ^ ((k as u32 + 1).wrapping_mul(0x5bd1_e995))));
    }

    let levels = [o.level.clone(), o.b_level.clone()];
    let mut ns = [0u128; 2];
    let mut states = 0u64;
    let mut mode_outs = 0u64;
    // (answers due at a tick: heard before its step)
    let mut due: VecDeque<(u32, Vec<u8>)> = VecDeque::new();
    let limit = ((o.minutes + 2) * 3600 + 10) as u32;
    let mut n: u32 = 0;
    let mut watch = Watch::new();
    let mut sw = stuck::StuckWatch::new(&room);
    sw.entry = e.name.clone();
    let mut dw = DefWatch::new(&def, &room);
    loop {
        // (the room's messages to its brain since the last pump: both brains get them all, each answer kept to its
        // side's bots and heard DELAY ticks after a brain at once would be)
        let outs: Vec<(bool, Vec<u8>)> = match room.brain.as_mut() {
            Some(link) => {
                link.serve = true;
                std::mem::take(&mut link.out).into_iter().map(|m| match m {
                    crate::brain::Out::Text(s) => (true, s.into_bytes()),
                    crate::brain::Out::Bin(b) => (false, b),
                }).collect()
            }
            None => vec![],
        };
        if !outs.is_empty() {
            states += outs.iter().filter(|m| !m.0).count() as u64;
            // (the two brains called in turn, which first alternating by tick, so neither side's time carries the
            // cold caches of going first right after the step (self against self measured a +9% on side a when a
            // always went first); each brain's answers depend only on what it is fed, and they are kept in side order)
            let mut got: [Vec<Vec<u8>>; 2] = [vec![], vec![]];
            for k in 0..2 {
                let side = if n % 2 == 0 { k } else { 1 - k };
                let msgs: Vec<(bool, Vec<u8>)> = if levels[side] != o.level { outs.iter().map(|(t, d)| (*t, if *t { roster_at(d, &levels[side]) } else { d.clone() })).collect() } else { outs.clone() };
                let t0 = Instant::now();
                got[side] = brains[side].feed(&msgs);
                ns[side] += t0.elapsed().as_nanos();
            }
            for (side, answers) in got.into_iter().enumerate() {
                let team = if side == 0 { a_team } else { 3 - a_team };
                let ids: Vec<u8> = room.players.iter().filter(|p| p.bot.is_some() && p.team == team).map(|p| p.id).collect();
                for a in answers {
                    let (k, more) = keep(&a, &ids);
                    mode_outs += more as u64;
                    due.push_back((n + o.delay, k));
                }
            }
        }
        if n >= limit || room.phase == PHASE_ENDED {
            break;
        }
        if let Some(link) = room.brain.as_mut() {
            while due.front().map_or(false, |d| d.0 <= n) {
                link.heard(&due.pop_front().unwrap().1);
            }
        }
        room.rec.day_ms = T0 + (n as f64 * 1000.0) / 60.0;
        room.step();
        n += 1;
        watch.step(&room, a_team, n);
        dw.tick(&room, n, a_team);
        sw.tick(&room, n, a_team, match &brains[0] { Brain::Own(w) => Some(w), _ => None });
    }
    let mut sides = dw.sides;
    for p in room.players.iter().filter(|p| p.bot.is_some()) {
        let k = if p.team == a_team { 0 } else if p.team == 3 - a_team { 1 } else { continue };
        let s = &p.ext.stats;
        sides[k].add(&Side { caps: s.captures, grabs: s.grabs, tags: s.tags, returns: s.returns, pops: s.pops, powerups: s.powerups, hold_ticks: s.hold_ticks, ..Side::default() });
    }
    let (r, bl) = (room.score[0], room.score[1]);
    let (a, bb) = if a_team == 1 { (r, bl) } else { (bl, r) };
    let bots = room.players.iter().filter(|p| p.bot.is_some()).count();
    let ms = |x: u128| if states > 0 { (x as f64 / 1e6 / states as f64 * 1e4).round() / 1e4 } else { 0.0 };
    let line = json!({ "entry": e.name, "map": e.map, "mode": mode, "aRed": a_team == 1, "seed": seed, "a": a, "b": bb, "ticks": n, "ended": room.phase == PHASE_ENDED, "bots": bots, "sa": sides[0].json(), "sb": sides[1].json(), "ta": watch.tele[0].json(), "tb": watch.tele[1].json(), "ka": sw.sides[0].json(), "kb": sw.sides[1].json(), "msA": ms(ns[0]), "msB": ms(ns[1]), "nsA": ns[0] as u64, "nsB": ns[1] as u64, "states": states, "modeOuts": mode_outs, "wallMs": t_start.elapsed().as_millis() as u64 });
    room.sim.free_world();
    line
}

/// the defense numbers: watched from the room, never changing play
struct DefWatch {
    pm: crate::brain_rs::view::ParsedMap,
    fields: Vec<Option<crate::brain_rs::map::Field>>,
    prev: Vec<Option<(u8, bool)>>,
    reset_at: Vec<Option<u32>>,
    sides: [Side; 2],
}
impl DefWatch {
    fn new(def: &Value, room: &Room) -> DefWatch {
        let pm = crate::brain_rs::view::ParsedMap::parse(def);
        let mut bd = crate::brain_rs::map::BotData::new(&pm);
        let fields = room.flags.iter().map(|f| bd.field_to(&pm, f.cx, f.cy, None)).collect();
        let k = room.flags.len();
        DefWatch { pm, fields, prev: vec![None; k], reset_at: vec![None; k], sides: [Side::default(); 2] }
    }
    fn tick(&mut self, room: &Room, n: u32, a_team: u8) {
        let side = |team: u8| if team == a_team { Some(0) } else if team == 3 - a_team { Some(1) } else { None };
        let at = |id: u8| room.players.iter().find(|p| p.id == id && p.alive && p.h >= 0).map(|p| { let b = room.sim.body(p.h); (b.px, b.py, p.team) });
        for (k, f) in room.flags.iter().enumerate() {
            if f.team == 0 {
                continue;
            }
            let now = room.carrier.iter().find(|c| c.0 == f.fi).map(|c| c.1);
            match (self.prev[k], now) {
                (None, Some(id)) => {
                    if let (Some(t0), Some(s)) = (self.reset_at[k], room.players.iter().find(|p| p.id == id).and_then(|p| side(p.team))) {
                        self.sides[s].rst += 1;
                        self.sides[s].rgap += n - t0;
                    }
                    self.reset_at[k] = None;
                    self.prev[k] = Some((id, false));
                }
                (Some((id, far)), None) => {
                    let capped = room.events.iter().any(|e| matches!(e, crate::room::Event::Cap { id: c, .. } if *c == id));
                    if let (true, Some(s)) = (far, side(f.team)) {
                        self.sides[s].far += 1;
                        self.sides[s].far_tag += !capped as u32;
                    }
                    self.reset_at[k] = Some(n);
                    self.prev[k] = None;
                }
                (Some((id, far)), Some(_)) => {
                    let far = far || at(id).is_some_and(|q| ((q.0 - f.cx).powi(2) + (q.1 - f.cy).powi(2)).sqrt() > 10.0);
                    self.prev[k] = Some((id, far));
                }
                (None, None) => {}
            }
            // (every half second: the nearest defender to the carrier and to 6 tiles ahead on its way home)
            let (Some(id), true) = (now, n % 30 == 0) else { continue };
            let (Some(q), Some(s)) = (at(id), side(f.team)) else { continue };
            let Some(home) = room.flags.iter().position(|h| h.team == q.2) else { continue };
            let Some(fd) = self.fields[home].as_ref() else { continue };
            let w = self.pm.w as usize;
            let (mut walked, mut px, mut py, mut ahead) = (0.0, q.0, q.1, None);
            for c in crate::brain_rs::map::route_down(&self.pm, fd, q.0, q.1, 40) {
                let (x, y) = ((c % w) as f64 + 0.5, (c / w) as f64 + 0.5);
                walked += ((x - px).powi(2) + (y - py).powi(2)).sqrt();
                px = x;
                py = y;
                if walked >= 6.0 {
                    ahead = Some((x, y));
                    break;
                }
            }
            let Some(ah) = ahead else { continue };
            let (mut dc, mut da) = (f64::MAX, f64::MAX);
            for p in room.players.iter().filter(|p| p.team == f.team && p.alive && p.h >= 0) {
                let b = room.sim.body(p.h);
                dc = dc.min(((b.px - q.0).powi(2) + (b.py - q.1).powi(2)).sqrt());
                da = da.min(((b.px - ah.0).powi(2) + (b.py - ah.1).powi(2)).sqrt());
            }
            if dc < f64::MAX {
                let sd = &mut self.sides[s];
                sd.dsamp += 1;
                sd.dcar += (dc.min(99.0) * 10.0) as u32;
                sd.dahead += (da.min(99.0) * 10.0) as u32;
            }
        }
    }
}

// ---- the table ----

/// scripts/bot-ladder.ts winRate: (rate, margin) of a win 1, a draw 0.5, a loss 0
pub(crate) fn win_rate(s: &[f64]) -> (f64, f64) {
    let n = s.len() as f64;
    if s.is_empty() {
        return (0.0, 0.0);
    }
    let m = s.iter().sum::<f64>() / n;
    let v = s.iter().map(|x| (x - m) * (x - m)).sum::<f64>() / (n - 1.0).max(1.0);
    (m, 1.96 * (v / n).sqrt())
}
fn score(g: &Value) -> f64 {
    let (a, b) = (g["a"].as_u64().unwrap_or(0), g["b"].as_u64().unwrap_or(0));
    if a > b { 1.0 } else if a < b { 0.0 } else { 0.5 }
}

fn cost_of(games: &[Value]) -> (Option<(f64, f64, f64, f64)>, bool) {
    let sum = |k: &str| games.iter().map(|g| g[k].as_u64().unwrap_or(0)).sum::<u64>() as f64;
    let (ns_a, ns_b, states, ticks) = (sum("nsA"), sum("nsB"), sum("states"), sum("ticks"));
    let cost = (states > 0.0 && ticks > 0.0 && ns_a > 0.0 && ns_b > 0.0).then(|| (ns_a / 1e3 / states, ns_a / 1e3 / ticks, ns_b / 1e3 / states, ns_b / 1e3 / ticks));
    (cost, cost.map_or(false, |c| c.1 > c.3 * 1.05))
}

fn table(games: &[Value], head: &str) {
    let s: Vec<f64> = games.iter().map(score).collect();
    let (rate, margin) = win_rate(&s);
    let pct = |x: f64| format!("{:.1}%", x * 100.0);
    let w = s.iter().filter(|x| **x == 1.0).count();
    let d = s.iter().filter(|x| **x == 0.5).count();
    println!("{head}: {} games", games.len());
    let verdict = if rate - margin > 0.5 { "a clear win" } else if rate + margin < 0.5 { "a clear loss" } else { "not clear" };
    let (cost, dearer) = cost_of(games);
    println!("LADDER win rate {} +/- {} (95%), wins {w}, draws {d}, losses {}: {verdict}{}", pct(rate), pct(margin), s.len() - w - d, if dearer { ", a costs more than b: needs a reason" } else { "" });
    match cost {
        Some((sa, ta, sb, tb)) => println!("COST a {sa:.2} us a state, {ta:.2} us a room-tick; b {sb:.2} us a state, {tb:.2} us a room-tick; a vs b {:+.1}% a room-tick{}", (ta / tb - 1.0) * 100.0, if dearer { ": a costs more than b: needs a reason" } else if ta < tb { ": a costs less" } else { "" }),
        None => println!("COST not measured (game lines from before room-eff-05)"),
    }
    let (mut a, mut b) = (Side::default(), Side::default());
    for g in games {
        a.add(&Side::of(&g["sa"]));
        b.add(&Side::of(&g["sb"]));
    }
    let n = games.len().max(1) as f64;
    let row = |k: &str, f: &dyn Fn(&Side) -> String| println!("{k:<30} {:>10} {:>10}", f(&a), f(&b));
    println!("{:<30} {:>10} {:>10}", "", "a", "b");
    row("caps per game", &|x| format!("{:.2}", x.caps as f64 / n));
    row("grabs per game", &|x| format!("{:.2}", x.grabs as f64 / n));
    row("caps per grab", &|x| pct(x.caps as f64 / x.grabs.max(1) as f64));
    row("tags per game", &|x| format!("{:.2}", x.tags as f64 / n));
    row("returns per game", &|x| format!("{:.2}", x.returns as f64 / n));
    row("pops per game", &|x| format!("{:.2}", x.pops as f64 / n));
    row("powerups per game", &|x| format!("{:.2}", x.powerups as f64 / n));
    row("average hold (s)", &|x| format!("{:.1}", x.hold_ticks as f64 / 60.0 / x.grabs.max(1) as f64));
    let (mut ta, mut tb) = (Tele::default(), Tele::default());
    for g in games {
        ta.add(&Tele::of(&g["ta"]));
        tb.add(&Tele::of(&g["tb"]));
    }
    let trow = |k: &str, f: &dyn Fn(&Tele) -> String| println!("{k:<30} {:>16} {:>16}", f(&ta), f(&tb));
    trow("boosts/game carry,chase,free", &|x| format!("{:.1},{:.1},{:.1}", x.t[0][0] as f64 / n, x.t[0][1] as f64 / n, x.t[0][2] as f64 / n));
    trow("bombs/game carry,chase,free", &|x| format!("{:.2},{:.2},{:.2}", x.t[1][0] as f64 / n, x.t[1][1] as f64 / n, x.t[1][2] as f64 / n));
    trow("popped in 3 s: boost, bomb", &|x| format!("{},{}", pct(x.died[0] as f64 / (x.t[0].iter().sum::<u32>().max(1)) as f64), pct(x.died[1] as f64 / (x.t[1].iter().sum::<u32>().max(1)) as f64)));
    trow("carrier capped in 10 s", &|x| format!("{},{}", pct(x.capped[0] as f64 / x.t[0][0].max(1) as f64), pct(x.capped[1] as f64 / x.t[1][0].max(1) as f64)));
    trow("bomb/game: foes, mates in 4", &|x| format!("{:.2},{:.2}", x.foes as f64 / n, x.mates as f64 / n));
    row("D: far carries tagged", &|x| format!("{}/{}", x.far_tag, x.far));
    row("D: defender to carrier", &|x| format!("{:.1}", x.dcar as f64 / 10.0 / x.dsamp.max(1) as f64));
    row("D: defender to 6 ahead", &|x| format!("{:.1}", x.dahead as f64 / 10.0 / x.dsamp.max(1) as f64));
    row("D: reset to grab (s)", &|x| format!("{:.1}", x.rgap as f64 / 60.0 / x.rst.max(1) as f64));
    stuck::rows(games);
    let avg = |k: &str| games.iter().map(|g| g[k].as_f64().unwrap_or(0.0)).sum::<f64>() / n;
    println!("{:<30} {:>10.4} {:>10.4}", "brain ms per state (all bots)", avg("msA"), avg("msB"));
    if let Some((sa, ta, sb, tb)) = cost {
        println!("{:<30} {:>10.2} {:>10.2}", "brain us per state", sa, sb);
        println!("{:<30} {:>10.2} {:>10.2}", "brain us per room-tick", ta, tb);
    }
    let mo: u64 = games.iter().map(|g| g["modeOuts"].as_u64().unwrap_or(0)).sum();
    if mo > 0 {
        println!("note: {mo} answers carried a mode's own output, heard from both brains (not split by team)");
    }
    let unended = games.iter().filter(|g| g["ended"] != true).count();
    if unended > 0 {
        println!("note: {unended} games hit the tick limit before they ended (scored as they stood)");
    }
    for (title, key) in [("per mode", "mode"), ("per entry", "entry")] {
        println!("\n{title} (win rate +/- 95%, caps a-b, games):");
        let mut keys: Vec<String> = vec![];
        for g in games {
            let k = g[key].as_str().unwrap_or("").to_string();
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
        let mut rows: Vec<(f64, String)> = keys.iter().map(|k| {
            let gs: Vec<&Value> = games.iter().filter(|g| g[key].as_str() == Some(k)).collect();
            let s: Vec<f64> = gs.iter().map(|g| score(g)).collect();
            let (r, m) = win_rate(&s);
            let ca: u64 = gs.iter().map(|g| g["a"].as_u64().unwrap_or(0)).sum();
            let cb: u64 = gs.iter().map(|g| g["b"].as_u64().unwrap_or(0)).sum();
            (r, format!("  {k:<28} {:>6} +/- {:<6} {ca}-{cb}  ({})", pct(r), pct(m), gs.len()))
        }).collect();
        rows.sort_by(|x, y| x.0.partial_cmp(&y.0).unwrap());
        for (_, l) in rows {
            println!("{l}");
        }
    }
    stuck::per_entry(games);
}

// ---- the bots' climb check (npm run maps's gravity half) ----

/// `tb-rooms map-climb <maps.json> [id...]`: scripts/check-maps.ts's bot half on the Rust brain's platform graph
/// (s2_grav.rs PlatformGraph, the port of bot.ts platformGraphFor): on every gravity map, every spawn's nearest stand
/// cell must reach every flag's. One line a gravity map, then `MAPCLIMB maps M gravity G bad B`; exit 1 on any bad.
pub fn map_climb(args: &[String]) {
    let maps: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).expect("maps.json")).expect("maps.json");
    let only = &args[1..];
    let (mut n, mut grav, mut bad) = (0, 0, 0);
    for (id, def) in maps["maps"].as_object().expect("maps") {
        if !only.is_empty() && !only.iter().any(|o| o == id) {
            continue;
        }
        n += 1;
        let m = crate::brain_rs::view::ParsedMap::parse(def);
        if m.gravity == 0.0 {
            continue;
        }
        grav += 1;
        let pieces = crate::brain_rs::s2_grav::pieces_of(&m);
        let g = crate::brain_rs::s2_grav::PlatformGraph::new(&m, pieces.as_ref());
        let mut errs = vec![];
        for team in [1u8, 2] {
            let sps = m.spawns.iter().find(|s| s.0 == team).map_or(&[][..], |s| &s.1[..]);
            for &si in sps {
                let sp = &m.features[si];
                for &fi in &m.flags {
                    let f = &m.features[fi];
                    let (a, b) = (g.nearest_stand(sp.x as i64, sp.y as i64), g.nearest_stand(f.x as i64, f.y as i64));
                    // (no stand cell near one of them: bot.ts path finds nothing either)
                    if a != b && (a < 0 || b < 0 || g.path(a, b).is_none()) {
                        errs.push(format!("no climb from spawn {},{} to flag {},{}", sp.x, sp.y, f.x, f.y));
                    }
                }
            }
        }
        bad += !errs.is_empty() as u32;
        println!("{id:<12} {}x{} {}", m.w, m.h, if errs.is_empty() { "ok".to_string() } else { format!("ERR {}", errs.join(" | ")) });
    }
    println!("MAPCLIMB maps {n} gravity {grav} bad {bad}");
    if bad > 0 {
        std::process::exit(1);
    }
}

// ---- the command ----

pub fn run(args: &[String]) {
    // (THRUST_FEEL=1: Thrusters' first feel on gravity maps for the room and both brains in this process, thrustfeel.rs)
    if let Some(v) = std::env::var("THRUST_FEEL").ok().and_then(|v| v.parse().ok()) {
        crate::room::thrustfeel::FORCE.store(v, std::sync::atomic::Ordering::Relaxed);
        eprintln!("THRUST_FEEL {v}");
    }
    if let Ok(v) = std::env::var("BOT_UN") {
        eprintln!("BOT_UN {v}: switches {}", crate::brain_rs::unstick::un_set(&v));
    }
    if let Ok(v) = std::env::var("BOT_BB") {
        eprintln!("BOT_BB {v}: switches {}", crate::brain_rs::flags::bb_set(&v));
    }
    def_from_env();
    if args.first().map(|s| s.as_str()) == Some("sum") {
        let mut games = vec![];
        for f in &args[1..] {
            for l in std::fs::read_to_string(f).unwrap_or_else(|e| panic!("{f}: {e}")).lines().filter(|l| !l.trim().is_empty()) {
                games.push(serde_json::from_str::<Value>(l).unwrap_or_else(|e| panic!("{f}: {e}")));
            }
        }
        // (the games in the order they'd be played in one shard, so a sum doesn't depend on the shards)
        games.sort_by_key(|g| g["i"].as_u64().unwrap_or(0));
        let head = games.first().map_or(String::from("no games"), |g| g["head"].as_str().unwrap_or("").to_string());
        table(&games, &head);
        return;
    }
    if args.len() < 4 {
        warn_line!("usage: tb-rooms ladder <maps.json> <a> <b> <set file> [set|entry,entry...] | ladder sum <games.jsonl>...");
        std::process::exit(2);
    }
    let env = |k: &str, d: &str| std::env::var(k).unwrap_or_else(|_| d.to_string());
    let num = |k: &str, d: u64| env(k, &d.to_string()).parse::<u64>().unwrap_or_else(|_| panic!("{k}"));
    let maps: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).expect("maps.json")).expect("maps.json");
    let which = args.get(4).map_or("ladder", |s| s.as_str());
    let list = entries(&args[3], which);
    let level = env("LEVEL", "expert");
    let o = Opts { minutes: num("MINUTES", 4), size: num("SIZE", 4), b_level: env("B_LEVEL", &level), level, delay: num("DELAY", 0) as u32 };
    let reps = num("REPS", 2);
    let seed0 = num("SEED0", 0);
    let (shard, shards) = env("SHARD", "0/1").split_once('/').map(|(a, b)| (a.parse::<usize>().expect("SHARD"), b.parse::<usize>().expect("SHARD"))).expect("SHARD=i/n");
    let lv = if o.level == o.b_level { o.level.clone() } else { format!("{} v {}", o.level, o.b_level) };
    let head = format!("{} vs {} ({lv}, {}v{}, {} min{}, set {which}, seed0 {seed0})", args[1], args[2], o.size, o.size, o.minutes, if o.delay > 0 { format!(", keys {} ticks late", o.delay) } else { String::new() });
    let mut brains = [Brain::open(&args[1]), Brain::open(&args[2])];
    let mut out = std::env::var("OUT").ok().map(|p| BufWriter::new(std::fs::File::create(&p).unwrap_or_else(|e| panic!("{p}: {e}"))));
    let quiet = std::env::var("QUIET").as_deref() == Ok("1");
    let mut games = vec![];
    let mut i = 0usize;
    for r in 0..reps {
        for e in &list {
            for a_team in [1u8, 2] {
                let k = i;
                i += 1;
                if k % shards != shard {
                    continue;
                }
                let seed = seed0 + 1000 + r * 7;
                let mut g = game(&maps, e, a_team, seed, &o, &mut brains);
                g["i"] = json!(k);
                g["head"] = json!(head);
                if let Some(w) = out.as_mut() {
                    writeln!(w, "{g}").unwrap();
                    w.flush().unwrap();
                }
                if !quiet {
                    println!("game {} {} {}-{} ticks {} ms {}", e.name, if a_team == 1 { "a-red" } else { "a-blue" }, g["a"], g["b"], g["ticks"], g["wallMs"]);
                }
                games.push(g);
            }
        }
    }
    table(&games, &head);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cost_names_only_a_dearer_candidate() {
        // (a = the candidate, b = the pinned bots: 1,000 states and ticks a game, nanoseconds a game)
        let g = |a: u64, b: u64| json!({ "nsA": a, "nsB": b, "states": 1000, "ticks": 1000 });
        let (c, dearer) = cost_of(&[g(133_000_000, 149_000_000), g(133_100_000, 149_200_000)]);
        assert!(!dearer, "a cheaper candidate is not flagged");
        let c = c.unwrap();
        assert!((c.1 - 133.05).abs() < 1e-6 && (c.3 - 149.1).abs() < 1e-6, "{c:?}");
        let (c, dearer) = cost_of(&[g(149_000_000, 133_000_000)]);
        assert!(dearer && c.unwrap().1 > c.unwrap().3, "a dearer candidate is flagged");
        assert!(!cost_of(&[g(104_000_000, 100_000_000)]).1, "within 5% is not flagged");
        assert!(cost_of(&[json!({ "states": 10, "ticks": 10 })]).0.is_none(), "no timings: not measured");
    }
    #[test]
    fn keep_takes_one_teams_rows() {
        // (keys for bots 1, 2, 3; a pass from 2; a tail with aims for 1 and 3)
        let mut d = vec![2u8];
        d.extend_from_slice(&77u32.to_le_bytes());
        d.push(3);
        for (id, k) in [(1u8, 5u16), (2, 9), (3, 16)] {
            d.push(id);
            d.extend_from_slice(&k.to_le_bytes());
        }
        d.push(1);
        d.push(2);
        d.extend_from_slice(&1.5f64.to_le_bytes());
        d.extend_from_slice(&(-0.5f64).to_le_bytes());
        let tail = r#"{"aim":[[1,7],[3,9]]}"#;
        d.push(3);
        d.extend_from_slice(&(tail.len() as u32).to_le_bytes());
        d.extend_from_slice(tail.as_bytes());
        let (k, more) = keep(&d, &[1, 3]);
        assert!(!more);
        let mut want = vec![2u8];
        want.extend_from_slice(&77u32.to_le_bytes());
        want.extend_from_slice(&[2, 1, 5, 0, 3, 16, 0, 0]);
        let t2 = r#"{"aim":[[1,7],[3,9]]}"#;
        want.push(3);
        want.extend_from_slice(&(t2.len() as u32).to_le_bytes());
        want.extend_from_slice(t2.as_bytes());
        assert_eq!(k, want);
        let (k2, _) = keep(&d, &[2]);
        assert_eq!(k2[5], 1);
        assert_eq!(&k2[6..9], &[2, 9, 0]);
        assert_eq!(k2[9], 1);
        assert_eq!(k2[10], 2);
        assert!(std::str::from_utf8(&k2[k2.len() - 10..]).unwrap().ends_with("\"aim\":[]}"));
        // (a message without passes: none added)
        let (k3, _) = keep(&d[..15], &[1]);
        assert_eq!(k3.len(), 9);
    }
    #[test]
    fn win_rate_as_the_typescript_ladder() {
        let (r, m) = win_rate(&[1.0, 0.0, 0.5, 1.0]);
        assert!((r - 0.625).abs() < 1e-12);
        assert!((m - 1.96 * (0.22916666666666666f64 / 4.0).sqrt()).abs() < 1e-12);
    }
}
