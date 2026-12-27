//! `tb-rooms record`: a scripted game recorded on this room, no TypeScript room. A scenario
//! line as the recorder takes it (`name|map|ENV=v ...|ticks`, the verifier's manifests: trace-record.ts's settings) is
//! played here: the room from its map and the game's settings (the base made here, base.rs game, with the recorder's
//! room's id, code and name), the people seated and the bots filling as from_map seats a recording's room, then tick
//! by tick the people's scripted keys (trace-record.ts's own generators: the random keys, SEEK on a flag map, GRAV's
//! jumps; the keys' generator seeded as there), the joins and leaves as kind 5 records, and the bots' keys from the
//! Rust brain in this process (its random seeded as the recorder's in-process brain: brain_rs rng REC_SEED) as kind 4.
//! The play is goldens.rs's (play_src: the same driver `golden make` replays an inputs file with), so the inputs file
//! it writes replays to the game it recorded. Writes `<out>/<name>.inp` and `.inp.shapes.json` (the golden format:
//! goldens.rs), then makes `<name>.golden` from the written file in this process (GOLDEN_CLOSED=1: with the closed
//! play too, as `golden make`) and checks that its replay is the recording's own play, tick for tick.
//!
//!   tb-rooms record <maps.json> <out-dir> <manifest.txt> [name...]
//!
//! maps.json: scripts/maps-export.ts's (the built-in maps by id); a map that is a path is read from the working
//! folder (the repo root, as the manifests name server-rs/maps files). Lines it can't record as the TypeScript
//! recorder would are refused, each with its reason (`refused <name>: ...`), never recorded otherwise: settings it
//! doesn't know, a map with its own game, SEEK on a map that isn't capture the flag or neutral flag, bots without
//! BRAIN=1 (tb-rooms always sends bots to a brain). Prints one line a game, then `RECORD games G recorded R refused
//! F`; exit 1 when a recording's replay isn't its play.
use crate::goldens::{self, Source, Tick};
use crate::room::{FeatKind, Room};
use serde_json::{json, Value};

/// the recorder's clock (trace-record.ts T0: Date.UTC(2026, 10, 16, 12))
const T0: f64 = 1_794_830_400_000.0;
/// the settings this recorder knows (trace-record.ts's of the same names)
const KNOWN: [&str; 14] = ["PEOPLE", "TEAM", "SEED", "SEEK", "GRAV", "BRAIN", "BOTS", "LEVEL", "JOINS", "LEAVES", "RULES", "TIME", "CAPS", "MERCY"];
/// a person's random keys (trace-record.ts: none, the arrows, two at once, Space with an arrow)
const KEYS: [u32; 13] = [0, 1, 2, 4, 8, 5, 10, 6, 9, 17, 18, 20, 24];

/// the keys' own generator (trace-record.ts keyRandom: mulberry32 from 0x9e3779b9), as JavaScript computes it
struct Mulberry(u32);
impl Mulberry {
    fn next(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x6d2b79f5);
        let mut t = self.0;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    }
}

/// one scripted person (trace-record.ts `people`)
struct Person {
    id: u8,
    name: String,
    joined: u32,
    keys: u32,
    next: u32,
    /// GRAV=1: up held, down held until, Space held until
    gup: bool,
    gdn: u32,
    gsp: u32,
}

struct Join {
    t: u32,
    name: String,
    team: Option<u8>,
    key: Option<String>,
}

/// the scripted run: the line's settings, its people, and what it recorded
pub(crate) struct Script {
    seek: bool,
    grav: bool,
    joins: Vec<Join>,
    leaves: Vec<(u32, String)>,
    ticks: u32,
    people: Vec<Person>,
    /// joined this tick, found once their join is in
    pending: Vec<(String, u32)>,
    rnd: Mulberry,
    /// the brain in this process (BRAIN=1); `ahead`: the room's messages it was given before the first step
    pub(crate) brain: Option<crate::brain_rs::world::World>,
    ahead: usize,
    out: Vec<Tick>,
    nf: bool,
    score_own: bool,
}

fn env_of(s: &str) -> Vec<(String, String)> {
    s.split_whitespace().filter_map(|kv| kv.split_once('=').map(|(k, v)| (k.to_string(), v.to_string()))).collect()
}

impl Script {
    /// trace-record.ts `who`: a ball id, or the first person (not a bot) by that name
    fn who(room: &Room, r: &str) -> Option<u8> {
        if !r.is_empty() && r.bytes().all(|c| c.is_ascii_digit()) {
            return r.parse::<u8>().ok().filter(|id| room.index_of(*id).is_some());
        }
        room.players.iter().find(|p| p.bot.is_none() && p.name == r).map(|p| p.id)
    }
}

impl Source for Script {
    fn tick(&mut self, n: usize, room: &mut Room) -> Option<Tick> {
        let t = n as u32;
        if t >= self.ticks {
            return None;
        }
        let mut recs: Vec<(u8, Vec<u8>)> = vec![];
        // (the brain's answers to what the room sent it while it was set up, as the recorder's link before the first
        // tick: heard before the first step)
        if n == 0 {
            if let (Some(w), Some(link)) = (self.brain.as_mut(), room.brain.as_ref()) {
                self.ahead = link.out.len();
                for o in &link.out {
                    if let crate::brain::Out::Bin(b) = o {
                        if let Some(a) = w.on_message(false, b) {
                            recs.push((4, a));
                        }
                    } else if let crate::brain::Out::Text(s) = o {
                        w.on_message(true, s.as_bytes());
                    }
                }
            }
        }
        for j in self.joins.iter().filter(|j| j.t == t) {
            let mut o = serde_json::Map::new();
            o.insert("name".into(), json!(j.name));
            if let Some(team) = j.team {
                o.insert("team".into(), json!(team));
            }
            if let Some(k) = &j.key {
                o.insert("key".into(), json!(k));
            }
            recs.push((5, serde_json::to_vec(&json!({ "join": Value::Object(o) })).unwrap()));
            self.pending.push((j.name.clone(), t));
        }
        for (_, r) in self.leaves.iter().filter(|l| l.0 == t) {
            let Some(id) = Script::who(room, r) else { continue };
            self.people.retain(|h| h.id != id);
            recs.push((5, serde_json::to_vec(&json!({ "leave": id })).unwrap()));
        }
        self.out.push(Tick { t, keys: vec![], recs: recs.clone(), ..Default::default() });
        Some(Tick { t, keys: vec![], recs, ..Default::default() })
    }

    fn keys(&mut self, _n: usize, room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        let t = tk.t;
        // (the people who joined this tick: their balls, last in the list, their keys from this tick)
        for (name, at) in std::mem::take(&mut self.pending) {
            if let Some(p) = room.players.iter().rev().find(|p| p.bot.is_none() && p.name == name && !self.people.iter().any(|h| h.id == p.id)) {
                self.people.push(Person { id: p.id, name, joined: p.joined, keys: 0, next: at, gup: false, gdn: 0, gsp: 0 });
            }
        }
        // (a person whose ball went: left, or the id someone else's now)
        self.people.retain(|h| room.index_of(h.id).map_or(false, |i| room.players[i].bot.is_none() && room.players[i].name == h.name && room.players[i].joined == h.joined));
        let mut out = vec![];
        for k in 0..self.people.len() {
            let i = room.index_of(self.people[k].id).unwrap();
            let p = &room.players[i];
            let body = p.h >= 0;
            let h = &mut self.people[k];
            let rnd = &mut self.rnd;
            if t >= h.next {
                h.keys = KEYS[(rnd.next() * 13.0) as usize];
                h.next = t + 18 + (rnd.next() * 30.0) as u32;
            }
            // SEEK=1: most of the time for a goal (carrying, home; an enemy holding ours, at them; else theirs)
            if self.seek && t % 6 == 0 && body && rnd.next() < 0.75 {
                let at = room.sim.body(p.h);
                let (ax, ay) = (at.px, at.py);
                let feats = &room.feats;
                let flag = |team: Option<u8>, not: Option<u8>| feats.iter().enumerate().find(|(_, f)| f.kind == FeatKind::Flag && team.map_or(true, |x| f.team == x) && not.map_or(true, |x| f.team != x));
                let thief_of = |fi: usize| room.players.iter().find(|o| o.team != p.team && o.alive && o.carrying == fi as i32 && o.h >= 0).map(|o| room.sim.body(o.h)).map(|b| (b.px, b.py));
                let goal: (f64, f64) = if self.nf {
                    let zt = if self.score_own { p.team } else { 3 - p.team };
                    let (nfi, nff) = flag(Some(0), None).expect("a neutral flag");
                    let zones: Vec<&crate::room::Feat> = feats.iter().filter(|f| f.kind == FeatKind::Endzone && f.team == zt).collect();
                    if p.carrying >= 0 {
                        if zones.is_empty() {
                            let x = ax + (rnd.next() - 0.5) * 12.0;
                            (x, ay + (rnd.next() - 0.5) * 12.0)
                        } else {
                            let d = |f: &crate::room::Feat| (f.cx - ax).powi(2) + (f.cy - ay).powi(2);
                            let z = zones.iter().skip(1).fold(zones[0], |b, f| if d(f) < d(b) { f } else { b });
                            (z.cx, z.cy)
                        }
                    } else if let Some(q) = thief_of(nfi) {
                        q
                    } else {
                        (nff.cx, nff.cy)
                    }
                } else {
                    let (oi, own) = flag(Some(p.team), None).expect("the team's flag");
                    let (_, foe) = flag(None, Some(p.team)).expect("an enemy flag");
                    if p.carrying >= 0 {
                        (own.cx, own.cy)
                    } else if let Some(q) = thief_of(oi) {
                        q
                    } else {
                        (foe.cx, foe.cy)
                    }
                };
                let (dx, dy) = (goal.0 - ax, goal.1 - ay);
                h.keys = (if dx > 0.3 { 8 } else if dx < -0.3 { 4 } else { 0 }) | (if dy > 0.3 { 2 } else if dy < -0.3 { 1 } else { 0 });
            }
            // GRAV=1: up pressed and let go often, now and then down held and Space tapped
            if self.grav && body {
                if rnd.next() < 0.12 {
                    h.gup = !h.gup;
                }
                if rnd.next() < 0.02 {
                    h.gdn = t + 10 + (rnd.next() * 20.0) as u32;
                }
                if rnd.next() < 0.03 {
                    h.gsp = t + 1 + (rnd.next() * 3.0) as u32;
                }
                h.keys = (h.keys & !(1 | 2 | 16)) | (h.gup as u32) | (if h.gdn > t { 2 } else { 0 }) | (if h.gsp > t { 16 } else { 0 });
            }
            out.push((h.id, h.keys));
        }
        if let Some(last) = self.out.last_mut() {
            last.keys = out.clone();
        }
        out
    }

    fn brain(&mut self, outs: &[crate::brain::Out]) -> Vec<Vec<u8>> {
        let Some(w) = self.brain.as_mut() else { return vec![] };
        let skip = self.ahead.min(outs.len());
        self.ahead -= skip;
        let mut answers = vec![];
        for o in &outs[skip..] {
            match o {
                crate::brain::Out::Text(s) => {
                    w.on_message(true, s.as_bytes());
                }
                crate::brain::Out::Bin(b) => {
                    if let Some(a) = w.on_message(false, b) {
                        answers.push(a);
                    }
                }
            }
        }
        if let Some(last) = self.out.last_mut() {
            last.recs.extend(answers.iter().map(|a| (4u8, a.clone())));
        }
        answers
    }
}

/// a manifest line's game: its shapes file (the base and the seats) and its script, or why it isn't recorded here
fn setup(maps: &Value, map: &str, env: &[(String, String)], ticks: u32) -> Result<(Value, Script), String> {
    if let Some((k, _)) = env.iter().find(|(k, _)| !KNOWN.contains(&k.as_str())) {
        return Err(format!("{k} is not a setting this recorder plays"));
    }
    let def: Value = if map.ends_with(".json") {
        serde_json::from_str(&std::fs::read_to_string(map).map_err(|e| format!("{map}: {e}"))?).map_err(|e| format!("{map}: {e}"))?
    } else {
        maps["maps"].get(map).cloned().ok_or(format!("no built-in map {map} in maps.json"))?
    };
    setup_def(def, map, env, ticks)
}

/// setup for a map given whole (brain-degrade-check's cases carry theirs)
pub(crate) fn setup_def(def: Value, map: &str, env: &[(String, String)], ticks: u32) -> Result<(Value, Script), String> {
    let get = |k: &str| env.iter().rev().find(|(x, _)| x == k).map(|(_, v)| v.as_str());
    // (a map with its own game, MapDef.game: the recorder's room took it in its constructor over the settings asked
    // for (room.ts takeMapGame: time, cap, mercy, seats, bots, level, rules); the shapes file says the rules' none for
    // its physics and timing, as tb-rooms sets the map's rules after: trace-record.ts MAP_RULES)
    let g = &def["game"];
    let map_game = !(g.is_null() || g == &Value::Bool(false) || g.as_str() == Some("") || g.as_f64() == Some(0.0));
    let num = |k: &str, d: f64| -> Result<f64, String> { get(k).map_or(Ok(d), |v| v.parse::<f64>().map_err(|_| format!("{k}={v}"))) };
    let people = num("PEOPLE", 8.0)? as usize;
    let team = num("TEAM", 4.0)? as u64;
    let seed = num("SEED", 1.0)? as u64;
    let bots = get("BOTS") == Some("1");
    let brain = get("BRAIN") == Some("1");
    if bots && !brain {
        return Err("bots without BRAIN=1: tb-rooms always sends its bots to a brain".into());
    }
    let mode = def["mode"].as_str().unwrap_or("ctf").to_string();
    let seek = get("SEEK") == Some("1");
    if seek && !(mode == "ctf" || mode == "nf") {
        return Err(format!("SEEK on a {mode} map: only capture the flag's and neutral flag's goals are scripted here"));
    }
    let level = get("LEVEL").unwrap_or("expert");
    let settings = json!({ "teamSize": team, "timeLimitMin": num("TIME", 600.0)? as u64, "capLimit": num("CAPS", 0.0)? as u64, "mercy": num("MERCY", 0.0)? as u64, "bots": bots, "botLevel": level });
    // (the recorder's room id: 'trace-' and the map as it was asked for, a built-in id or the file's path)
    let mut spec = json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": format!("trace-{map}"), "code": "x", "region": "", "seed": seed, "t0": T0 });
    if map_game {
        spec.as_object_mut().unwrap().remove("settings");
    }
    let mut b = crate::room::base::game(&spec);
    if map_game {
        b["phys"] = crate::room::base::phys_for(None);
        b["timing"] = crate::room::base::timing_for(None);
    }
    // (RULES: the host's rules straight onto the settings after the constructor, as the recorder sets them: no setRules)
    if let Some(r) = get("RULES") {
        b["settings"]["rules"] = serde_json::from_str(r).map_err(|e| format!("RULES: {e}"))?;
    }
    // (the recorder's private room isn't a lobby: its seats filled to TEAM, then the host's start)
    if let Some(o) = b.as_object_mut() {
        o.remove("lobby");
    }
    b["fillTo"] = json!(team);
    b["players"] = Value::Array((0..people).map(|i| json!({ "name": format!("P{i}"), "team": if i % 2 == 1 { 2 } else { 1 } })).collect());
    // (the seats as the room made them: the people, the bots the host's settings and the fill brought)
    let mut room = goldens::open(&b);
    let seats: Vec<Value> = room.players.iter().map(|p| {
        let mut o = json!({ "id": p.id, "team": p.team, "name": p.name, "bot": p.bot, "joined": p.joined });
        // (team0: where a person asked to sit when the host's start moved them, as the recorder writes it: Infection's
        // and some mini-games' countdowns sort the teams; the room from the map seats them where they asked)
        let asked = (0..people).find(|i| p.bot.is_none() && !p.spare && p.name == format!("P{i}")).map(|i| if i % 2 == 1 { 2u8 } else { 1 });
        if let Some(t0) = asked.filter(|t| *t != p.team) {
            o["team0"] = json!(t0);
        }
        if p.spare {
            o["spare"] = json!(true);
        }
        o
    }).collect();
    let first: Vec<Person> = room.players.iter().filter(|p| p.bot.is_none() && !p.spare).map(|p| Person { id: p.id, name: p.name.clone(), joined: p.joined, keys: 0, next: 0, gup: false, gdn: 0, gsp: 0 }).collect();
    // (`seed`: Math.random's state after the setup, as the recorder writes it; compare FROM_MAP=1 checks it)
    let after = room.seed;
    room.sim.free_world();
    b["players"] = Value::Array(seats);
    b["seed"] = json!(after);
    let parse_list = |k: &str| get(k).unwrap_or("").split(',').filter(|s| !s.is_empty()).map(String::from).collect::<Vec<String>>();
    let joins = parse_list("JOINS").iter().map(|s| {
        let f: Vec<&str> = s.split(':').collect();
        Join { t: f[0].parse().unwrap_or(0), name: f.get(1).unwrap_or(&"").to_string(), team: f.get(2).filter(|x| !x.is_empty()).and_then(|x| x.parse().ok()), key: f.get(3).filter(|x| !x.is_empty()).map(|g| format!("g:{g}")) }
    }).collect();
    let leaves = parse_list("LEAVES").iter().filter_map(|s| s.split_once(':').map(|(t, w)| (t.parse().unwrap_or(0), w.to_string()))).collect();
    let mut world = crate::brain_rs::world::World::new(crate::brain_rs::rng::REC_SEED);
    world.rng = crate::brain_rs::rng::Rng::new(crate::brain_rs::rng::REC_SEED);
    let script = Script { seek, grav: get("GRAV") == Some("1"), joins, leaves, ticks, people: first, pending: vec![], rnd: Mulberry(0x9e3779b9), brain: brain.then_some(world), ahead: 0, out: vec![], nf: mode == "nf", score_own: def["scoreIn"] == "own" };
    Ok((b, script))
}

/// numbers as JavaScript writes them (JSON.stringify: an integral number has no `.0`), so the shapes file reads back as
/// the recorder's does: the room reads some of its settings as integers (as_u64), which a `5.0` isn't
pub(crate) fn js_numbers(v: &mut Value) {
    match v {
        Value::Number(n) => {
            if let Some(f) = n.as_f64().filter(|_| n.is_f64()) {
                if f.fract() == 0.0 && f.abs() < 9_007_199_254_740_992.0 {
                    *v = if f < 0.0 { json!(f as i64) } else { json!(f as u64) };
                }
            }
        }
        Value::Array(a) => a.iter_mut().for_each(js_numbers),
        Value::Object(o) => o.values_mut().for_each(js_numbers),
        _ => {}
    }
}

pub fn run(args: &[String]) {
    if args.len() < 3 {
        warn_line!("usage: tb-rooms record <maps.json> <out-dir> <manifest.txt> [name...]");
        std::process::exit(2);
    }
    let maps: Value = serde_json::from_str(&std::fs::read_to_string(&args[0]).expect("maps.json")).expect("maps.json");
    let dir = &args[1];
    std::fs::create_dir_all(dir).expect("out dir");
    let only: Vec<&str> = args[3..].iter().map(|s| s.as_str()).collect();
    let closed = std::env::var("GOLDEN_CLOSED").as_deref() == Ok("1");
    let (mut games, mut done, mut refused, mut bad) = (0, 0, 0, 0);
    for line in std::fs::read_to_string(&args[2]).expect("manifest").lines().filter(|l| !l.trim().is_empty()) {
        let f: Vec<&str> = line.split('|').collect();
        if f.len() < 4 || (!only.is_empty() && !only.contains(&f[0])) {
            continue;
        }
        games += 1;
        let (name, map, ticks) = (f[0], f[1], f[3].trim().parse::<u32>().unwrap_or(0));
        let t0 = std::time::Instant::now();
        let (mut js, mut script) = match setup(&maps, map, &env_of(f[2]), ticks) {
            Ok(x) => x,
            Err(why) => {
                refused += 1;
                println!("refused {name}: {why}");
                continue;
            }
        };
        js_numbers(&mut js);
        let rec = goldens::play_src(&mut script, &js, false);
        let inp = format!("{dir}/{name}.inp");
        std::fs::write(&inp, goldens::encode_inputs(&script.out)).unwrap();
        std::fs::write(format!("{inp}.shapes.json"), serde_json::to_string(&js).unwrap()).unwrap();
        // (its golden from the written file, as `golden make` makes one; the replay must be the recording's own play)
        let g = goldens::golden_of(&inp, closed);
        let same = g.open.per == rec.per && g.open.chains == rec.chains;
        std::fs::write(goldens::golden_path(&inp), goldens::encode(&g)).unwrap();
        let bots = script.out.iter().any(|t| t.recs.iter().any(|m| m.0 == 4));
        done += 1;
        bad += (!same) as u32;
        println!("{} {name} ticks {} people {} brain {} closed {} replay {} ms {}", if same { "recorded" } else { "MISMATCH" }, g.open.per.len(), script.out.last().map_or(0, |t| t.keys.len()), bots, g.closed.is_some(), if same { "same" } else { "differs" }, t0.elapsed().as_millis());
    }
    println!("RECORD games {games} recorded {done} refused {refused} replay-differs {bad}");
    if bad > 0 {
        std::process::exit(1);
    }
}

/// a scripted run watched for the degrade check: how far its bots travel
struct Watch {
    inner: Script,
    last: Vec<(u8, f64, f64)>,
    travel: f64,
    bot_ticks: u64,
    pressed: u64,
    /// bots popped (alive one tick, not the next) and the room's score at the last tick
    alive: Vec<(u8, bool)>,
    pops: u64,
    score: [u32; 2],
}
impl Source for Watch {
    fn tick(&mut self, n: usize, room: &mut Room) -> Option<Tick> {
        self.inner.tick(n, room)
    }
    fn keys(&mut self, n: usize, room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        self.score = room.score;
        for p in room.players.iter().filter(|p| p.bot.is_some() && p.team != 0) {
            match self.alive.iter_mut().find(|a| a.0 == p.id) {
                Some(a) => {
                    self.pops += (a.1 && !p.alive) as u64;
                    a.1 = p.alive;
                }
                None => self.alive.push((p.id, p.alive)),
            }
        }
        for p in room.players.iter().filter(|p| p.bot.is_some() && p.team != 0 && p.h >= 0 && p.alive) {
            let b = room.sim.body(p.h);
            self.bot_ticks += 1;
            self.pressed += (p.keys != 0) as u64;
            match self.last.iter_mut().find(|l| l.0 == p.id) {
                Some(l) => {
                    let d = ((b.px - l.1).powi(2) + (b.py - l.2).powi(2)).sqrt();
                    // (a respawn's jump across the map is not travel)
                    if d < 2.0 {
                        self.travel += d;
                    }
                    (l.1, l.2) = (b.px, b.py);
                }
                None => self.last.push((p.id, b.px, b.py)),
            }
        }
        self.inner.keys(n, room, tk)
    }
    fn brain(&mut self, outs: &[crate::brain::Out]) -> Vec<Vec<u8>> {
        self.inner.brain(outs)
    }
}

/// `tb-rooms brain-degrade-check <cases.jsonl> <out.tsv> [ticks=900]`: the degrade (brain_rs degrade.rs) over every
/// cell `brain-why` reads (the same cases file). For every cell the gate refuses, the plan is made (a panic there is
/// caught and counted). For the first cell of every distinct (map, plan reason without its rules, level) the brain's
/// World takes a roster of six bots, which makes its copy. For the first cell of every distinct (map, plan reason)
/// (a rules-only plan: of every kind of game, mode and map kind, not every map) a
/// room is opened from the map with one person and bots filling 3 a side, and played `ticks` ticks on this process's
/// brain with the degrade on: a panic is caught and counted, and the bots' travel is written. One line a play:
/// key, rules, level, step, reason, result, ticks, bot ticks, tiles a bot a minute, share of bot ticks with a key down,
/// bots popped, the score at the end.
/// The last line: `DEGRADE cells C refused R plans P plan-panics X rosters N roster-panics Y plays M play-panics Z
/// room-refused Q still S` (still: plays whose bots travelled under 5 tiles a bot a minute). Exit 1 on any panic.
pub fn degrade_check(args: &[String]) {
    use crate::brain_rs::{degrade, world};
    use std::fmt::Write as _;
    if args.len() < 2 {
        warn_line!("usage: tb-rooms brain-degrade-check <cases.jsonl> <out.tsv> [ticks]");
        std::process::exit(2);
    }
    let ticks: u32 = args.get(2).and_then(|t| t.parse().ok()).unwrap_or(900);
    let text = std::fs::read_to_string(&args[0]).expect("cases");
    let mut out = String::from("key\trules\tlevel\tstep\treason\tresult\tticks\tbot_ticks\ttiles_min\tpressed\tpops\tscore\n");
    let (mut cells, mut refused, mut plan_bad, mut rosters, mut roster_bad, mut plays, mut play_bad, mut room_no, mut still) = (0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64, 0u64);
    let mut by_step: std::collections::BTreeMap<String, u64> = Default::default();
    // (DEGRADE_LEVELS=elite: only those levels, for a longer look at a few maps)
    let only = std::env::var("DEGRADE_LEVELS").unwrap_or_default();
    let levels: Vec<&str> = ["trainee", "rookie", "regular", "elite", "expert"].into_iter().filter(|l| only.is_empty() || only.split(',').any(|o| o == *l)).collect();
    let (mut done_cases, t0) = (0u64, std::time::Instant::now());
    let mut copy_panics = 0u64;
    let mut seen_rules: std::collections::HashSet<String> = Default::default();
    for line in text.lines().filter(|l| !l.trim().is_empty()) {
        let c: Value = serde_json::from_str(line).expect("case");
        let def = &c["def"];
        let key = c["key"].as_str().unwrap_or("");
        let mini = def["mode"].as_str() == Some("mini");
        let mut seen_roster: std::collections::HashSet<String> = Default::default();
        let mut seen_play: std::collections::HashSet<String> = Default::default();
        let mut near: std::collections::HashMap<&str, Option<Option<(Value, String)>>> = Default::default();
        done_cases += 1;
        if done_cases % 100 == 0 {
            warn_line!("degrade-check: {done_cases} maps, {refused} refused cells, {plays} plays, {} s", t0.elapsed().as_secs());
        }
        for rs in c["rules"].as_array().into_iter().flatten() {
            let rules = &rs["rules"];
            let settings = json!({ "rules": rules });
            for &l in &levels {
                let lv = if mini && l == "expert" { "elite" } else { l };
                cells += 1;
                if world::plays_any(def, &settings, &[lv]) {
                    continue;
                }
                refused += 1;
                let nr = near.entry(lv).or_default();
                let p = match crate::panics::catch(|| degrade::plan_near(def, &settings, &[lv], nr)) {
                    Ok(p) => p,
                    Err(e) => {
                        plan_bad += 1;
                        let _ = writeln!(out, "{key}\t{}\t{l}\t-\t-\tPLAN-PANIC {}\t0\t0\t0\t0", rs["name"].as_str().unwrap_or(""), e.msg);
                        continue;
                    }
                };
                let step = format!("{:?}", p.step);
                *by_step.entry(step.clone()).or_default() += 1;
                let shape = p.reason.split(";rules:").next().unwrap_or("").to_string();
                let shape = if shape.starts_with("rules:") { "rules".to_string() } else { shape };
                // (the copy: a roster of six bots into a World with the degrade on)
                if seen_roster.insert(format!("{shape}|{lv}")) {
                    rosters += 1;
                    let balls: Vec<Value> = (1..=6).map(|i| json!({ "id": i, "team": 1 + i % 2, "name": format!("b{i}"), "bot": lv })).collect();
                    let roster = json!({ "t": "roster", "map": def, "settings": settings, "balls": balls }).to_string();
                    let r = crate::panics::catch(|| {
                        let mut w = world::World::new(crate::brain_rs::rng::REC_SEED);
                        w.degrade_on = true;
                        w.on_message(true, roster.as_bytes());
                        w.ok && w.degrade.is_some()
                    });
                    match r {
                        Ok(true) => {}
                        Ok(false) => {
                            roster_bad += 1;
                            let _ = writeln!(out, "{key}\t{}\t{l}\t{step}\t{}\tROSTER-NOT-DEGRADED\t0\t0\t0\t0", rs["name"].as_str().unwrap_or(""), p.reason);
                        }
                        Err(e) => {
                            roster_bad += 1;
                            let _ = writeln!(out, "{key}\t{}\t{l}\t{step}\t{}\tROSTER-PANIC {}\t0\t0\t0\t0", rs["name"].as_str().unwrap_or(""), p.reason, e.msg);
                        }
                    }
                }
                // (the play: one a (map, plan shape), at the first level that meets it)
                if ticks == 0 || !seen_play.insert(shape.clone()) {
                    continue;
                }
                // (the rules step's copy is the room's own map, its bots the gate's with a rule at its default: one play
                // a kind of game, not a map; a nearer map's copy and the floor are played on every map)
                if shape == "rules" && !seen_rules.insert(format!("{}:{}:{}", def["mode"].as_str().unwrap_or("ctf"), def["mini"].as_str().unwrap_or(""), crate::brain_rs::why::kind_of(def))) {
                    continue;
                }
                let grav = def["gravity"].as_f64().map_or(def["gravity"] == true, |g| g != 0.0);
                let mut env: Vec<(String, String)> = [("PEOPLE", "1"), ("TEAM", "3"), ("BOTS", "1"), ("BRAIN", "1"), ("LEVEL", lv), ("SEED", "7")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
                if grav {
                    env.push(("GRAV".into(), "1".into()));
                }
                if rules.as_object().is_some_and(|r| !r.is_empty()) {
                    env.push(("RULES".into(), rules.to_string()));
                }
                let name = rs["name"].as_str().unwrap_or("");
                let made = crate::panics::catch(|| setup_def(def.clone(), key, &env, ticks));
                let (mut js, mut script) = match made {
                    Ok(Ok(x)) => x,
                    Ok(Err(why)) => {
                        room_no += 1;
                        let _ = writeln!(out, "{key}\t{name}\t{l}\t{step}\t{}\tROOM-REFUSED {why}\t0\t0\t0\t0", p.reason);
                        continue;
                    }
                    Err(e) => {
                        room_no += 1;
                        let _ = writeln!(out, "{key}\t{name}\t{l}\t{step}\t{}\tROOM-PANIC {}\t0\t0\t0\t0", p.reason, e.msg);
                        continue;
                    }
                };
                js_numbers(&mut js);
                if let Some(w) = script.brain.as_mut() {
                    w.degrade_on = true;
                }
                plays += 1;
                if std::env::var("DEGRADE_TALK").is_ok() {
                    warn_line!("degrade-check: play {key} {name} {lv} {}", p.reason);
                }
                let mut watch = Watch { inner: script, last: vec![], travel: 0.0, bot_ticks: 0, pressed: 0, alive: vec![], pops: 0, score: [0, 0] };
                let res = crate::panics::catch(|| goldens::play_src(&mut watch, &js, false).per.len());
                let per_min = if watch.bot_ticks > 0 { watch.travel / watch.bot_ticks as f64 * 3600.0 } else { 0.0 };
                let pressed = if watch.bot_ticks > 0 { watch.pressed as f64 / watch.bot_ticks as f64 } else { 0.0 };
                let result = match &res {
                    Ok(_) if watch.inner.brain.as_ref().is_some_and(|w| w.degrade.as_ref().is_some_and(|d| d.0 == degrade::PANIC_COPY)) => {
                        copy_panics += 1;
                        "COPY-PANIC-FLOOR".to_string()
                    }
                    Ok(_) if watch.bot_ticks == 0 => "NO-BOTS".to_string(),
                    Ok(_) if per_min < 5.0 => {
                        still += 1;
                        "STILL".to_string()
                    }
                    Ok(_) => "ok".to_string(),
                    Err(e) => {
                        play_bad += 1;
                        format!("PLAY-PANIC {}", e.msg)
                    }
                };
                let _ = writeln!(out, "{key}\t{name}\t{l}\t{step}\t{}\t{result}\t{}\t{}\t{per_min:.1}\t{pressed:.3}\t{}\t{}-{}", p.reason, res.unwrap_or(0), watch.bot_ticks, watch.pops, watch.score[0], watch.score[1]);
            }
        }
    }
    std::fs::write(&args[1], out).expect("write");
    let steps: Vec<String> = by_step.iter().map(|(k, v)| format!("{k} {v}")).collect();
    println!("DEGRADE cells {cells} refused {refused} plans {} ({}) plan-panics {plan_bad} rosters {rosters} roster-panics {roster_bad} plays {plays} play-panics {play_bad} room-refused {room_no} still {still} copy-panics-to-floor {copy_panics}", refused - plan_bad, steps.join(", "));
    if plan_bad + roster_bad + play_bad > 0 {
        std::process::exit(1);
    }
}

#[cfg(test)]
mod degrade_tests {
    use super::*;

    /// (brain-degrade) Bowling on a map of layers with crates upstairs: the gate refuses it, the degrade's copy is the
    /// map without the crates, and that copy's think once panicked a minute in (s2_mini_d.rs: the room's block names
    /// pins the copy does not hold; found only by a 3,600-tick play). The room must play on to the end: the panic
    /// caught inside the brain, the floor from there, or no panic at all once the copy holds the crates
    #[test]
    fn bowling_copy_without_pins() {
        let def: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/lmini-bowling.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        if crate::brain_rs::world::plays_any(&def, &json!({}), &["elite"]) {
            return;
        }
        let env: Vec<(String, String)> = [("PEOPLE", "1"), ("TEAM", "3"), ("BOTS", "1"), ("BRAIN", "1"), ("LEVEL", "elite"), ("SEED", "7")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        let (mut js, mut script) = setup_def(def, "U:lmini-bowling.json", &env, 3600).unwrap();
        js_numbers(&mut js);
        script.brain.as_mut().unwrap().degrade_on = true;
        let mut watch = Watch { inner: script, last: vec![], travel: 0.0, bot_ticks: 0, pressed: 0, alive: vec![], pops: 0, score: [0, 0] };
        let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| goldens::play_src(&mut watch, &js, false).per.len()));
        assert_eq!(res.ok(), Some(3600), "the room played to the end");
        let w = watch.inner.brain.as_ref().unwrap();
        assert!(w.ok && w.degrade.is_some(), "the brain kept the game, degraded");
    }
}
