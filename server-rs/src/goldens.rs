//! `tb-rooms golden` (goldens.rs; golden.rs is the golden ball): the Rust room's own goldens, so a rule change can be proven without the TypeScript room
//!. A recording (`.game`, trace-record.ts) holds the game's inputs (the people's keys, joins,
//! leaves, votes, messages, the brain's keys, World's answers) and the TypeScript room's outputs. `golden inputs` keeps
//! the inputs only (`.inp`, the same framing); `golden make` plays them on this room from its map, as `FROM_MAP=1
//! tb-rooms compare` drives it (compare.rs: a new input kind goes in both), and writes each tick's hashes of what the
//! room put out (`.golden`): the snapshot body; the messages (what was said, the tick's JSON as a socket gets it
//! (session.rs TickOut), the closes, World's writes and asks, the open seats, the champion's thinks, what each person
//! isn't sent); the room's messages to its brain; and the Rust brain's keys for the room's own states (harness A on
//! this room, open loop: the recorded keys are what the room hears). With GOLDEN_CLOSED=1 (make, bless) a game with
//! bots is also played with the Rust brain's keys heard where the recording's were (harness C, closed loop) and that
//! play's chains kept; check plays it again wherever a golden has it.
//! GOLDEN_DIR names a golden by its input's file name alone: a list where two inputs would share one golden file is
//! refused (exit 2) before anything is played.
//! `golden check` plays them again and compares; `golden bless` writes the new hashes after printing what changed.
//!
//!   tb-rooms golden inputs <game> <out.inp>          (and <out.inp>.shapes.json, copied)
//!   tb-rooms golden make|check|bless <inp|game>...   (each with <name>.golden beside it; GOLDEN_DIR=<dir> elsewhere)
//!
//! check (and bless) play the closed loop again wherever the golden has it. check prints one line a game: `same <inp> ticks N` or `DIFF <inp> ticks N first <tick> body <t> msgs <t> brain <t>
//! keys <t> closed <same|differs> differing <n ticks>` (each part's first differing tick, - where it is the same), or
//! `NEW <inp>` with no golden; then `GOLDEN games G same S differ D new N`. Exit 1 on any DIFF or NEW.
//! With a `.game` (its outputs present) make also says how many snapshot bodies and brain messages equal the
//! recording's: the proof that this driver plays the game compare plays. GOLDEN_BRAIN_SKIP=<kind>[,<kind>] (a build with the cargo feature golden-skip only): mod skip at the end of this file.
use crate::room::Room;
use crate::session::{Sent, TickOut};
use serde_json::Value;

const MAGIC: &[u8; 4] = b"TBG1";
/// output kinds a recording holds that aren't inputs: the TypeScript room's texts (0), snapshot bodies (1), its brain
/// messages (2 roster, 3 state), what each socket got (7), what each viewer wasn't sent (11), the open seats (9)
const OUTPUT_KINDS: [u8; 7] = [0, 1, 2, 3, 7, 9, 11];

struct Fnv(u64);
impl Fnv {
    fn new() -> Fnv {
        Fnv(0xcbf29ce484222325)
    }
    fn put(&mut self, b: &[u8]) {
        for &x in b {
            self.0 ^= x as u64;
            self.0 = self.0.wrapping_mul(0x100000001b3);
        }
    }
    fn sep(&mut self, k: u8) {
        self.put(&[0xff, k]);
    }
}

/// one tick's inputs, read from a recording or an inputs file, or made as a scripted run plays (record.rs)
#[derive(Clone, Default)]
pub(crate) struct Tick {
    pub(crate) t: u32,
    pub(crate) keys: Vec<(u8, u32)>,
    /// (kind, bytes) of the input kinds, in order; and from a .game, its recorded body and brain messages
    pub(crate) recs: Vec<(u8, Vec<u8>)>,
    pub(crate) want_body: Option<Vec<u8>>,
    pub(crate) want_brain: Vec<(u8, Vec<u8>)>,
}

/// where a play's ticks come from: a recording's inputs (Recorded), or a scripted run made as it plays (record.rs)
pub(crate) trait Source {
    /// tick n's tick and input records (None: the end); its keys come from keys()
    fn tick(&mut self, n: usize, room: &mut Room) -> Option<Tick>;
    /// tick n's keys, once its records (joins, leaves) are in: a recording's as recorded
    fn keys(&mut self, _n: usize, _room: &Room, tk: &Tick) -> Vec<(u8, u32)> {
        tk.keys.clone()
    }
    /// what the room sent its brain this tick (after the step): the brain's answers the room hears now (a scripted
    /// run's brain; a recording's answers are its kind 4 records)
    fn brain(&mut self, _outs: &[crate::brain::Out]) -> Vec<Vec<u8>> {
        vec![]
    }
}
struct Recorded<'a>(&'a [Tick]);
impl Source for Recorded<'_> {
    fn tick(&mut self, n: usize, _room: &mut Room) -> Option<Tick> {
        self.0.get(n).cloned()
    }
}

fn read_ticks(path: &str) -> Vec<Tick> {
    let g = std::fs::read(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    let mut o = 0usize;
    let rd32 = |g: &[u8], o: &mut usize| {
        let v = u32::from_le_bytes(g[*o..*o + 4].try_into().unwrap());
        *o += 4;
        v
    };
    let mut out = vec![];
    while o < g.len() {
        let t = rd32(&g, &mut o);
        let n = g[o] as usize;
        o += 1;
        let mut keys = vec![];
        for _ in 0..n {
            let id = g[o];
            o += 1;
            keys.push((id, rd32(&g, &mut o)));
        }
        let m = rd32(&g, &mut o) as usize;
        let (mut recs, mut want_body, mut want_brain) = (vec![], None, vec![]);
        for _ in 0..m {
            let k = g[o];
            o += 1;
            let l = rd32(&g, &mut o) as usize;
            let d = g[o..o + l].to_vec();
            o += l;
            match k {
                1 => want_body = Some(d),
                2 | 3 => want_brain.push((k, d)),
                _ if OUTPUT_KINDS.contains(&k) => {}
                _ => recs.push((k, d)),
            }
        }
        out.push(Tick { t, keys, recs, want_body, want_brain });
    }
    out
}

/// `golden inputs <game> <out>`: the recording's input kinds only, in its framing
fn write_inputs(game: &str, out: &str) {
    std::fs::write(out, encode_inputs(&read_ticks(game))).unwrap();
    std::fs::copy(format!("{game}.shapes.json"), format!("{out}.shapes.json")).expect("shapes");
}
/// the inputs file's bytes: per tick its tick, the keys, the input records
pub(crate) fn encode_inputs(ticks: &[Tick]) -> Vec<u8> {
    let mut b = vec![];
    for t in ticks {
        b.extend_from_slice(&t.t.to_le_bytes());
        b.push(t.keys.len() as u8);
        for &(id, k) in &t.keys {
            b.push(id);
            b.extend_from_slice(&k.to_le_bytes());
        }
        b.extend_from_slice(&(t.recs.len() as u32).to_le_bytes());
        for (k, d) in &t.recs {
            b.push(*k);
            b.extend_from_slice(&(d.len() as u32).to_le_bytes());
            b.extend_from_slice(d);
        }
    }
    b
}

/// one play's hashes
#[derive(Default, PartialEq)]
pub(crate) struct Play {
    /// per tick: body, msgs, brain, keys (16 bits each)
    pub(crate) per: Vec<[u16; 4]>,
    pub(crate) chains: [u64; 4],
    /// the recording's own outputs, where the input was a .game: bodies (same, of), brain messages (same, of)
    vs_rec: (u32, u32, u32, u32),
}

/// the recording's room from its map, its settings and facts as compare.rs sets them
pub(crate) fn open(js: &Value) -> Room {
    let teams: Vec<u8> = js["players"].as_array().unwrap().iter().map(|p| p["team0"].as_u64().or(p["team"].as_u64()).unwrap() as u8).collect();
    let mut room = Room::from_map(&js["map"], js, &teams).expect("map engine");
    if let Some(sv) = js.get("saved").filter(|v| v.is_object()) {
        room.next.apply_saved(sv, true);
    }
    if js["ratedLog"] != true {
        room.no_rated = true;
    }
    room.kudos.on = js["kudos"] == true;
    room.kudos.room_id = js["roomId"].as_str().unwrap_or("").to_string();
    room.kudos.fun_game = t0_of(js);
    if js["defaultEmotes"].is_null() {
        for p in room.players.iter_mut() {
            p.ext.emotes = crate::room::msgs::OLD_DEFAULT_EMOTES.iter().map(|s| s.to_string()).collect();
        }
    }
    if let Some(m) = js["guestChat"].as_str() {
        room.guard.mode = m.to_string();
    }
    for p in js["players"].as_array().into_iter().flatten() {
        if let Some(i) = p["id"].as_u64().and_then(|id| room.index_of(id as u8)) {
            staff_of(&mut room.players[i].ext, p);
            if let Some(ip) = p["ip"].as_str() {
                room.set_net(i, ip, "");
                if let Some(a) = p["addr"].as_str() {
                    room.players[i].ext.rec.ip = a.to_string();
                }
            }
        }
    }
    room
}
pub(crate) fn t0_of(js: &Value) -> f64 {
    js["t0"].as_f64().unwrap_or(1_794_830_400_000.0)
}
fn staff_of(e: &mut crate::room::msgs::PlayerExt, p: &Value) {
    e.is_mod = p["mod"] == true;
    e.admin = p["admin"] == true;
    e.staff = e.is_mod || p["staffRole"] == true;
}

/// the room's switches a recording was made with (compare.rs: CLUTCH_OFF, wall jump off or old); process-wide, so
/// one recording a process when they differ (the batch tools run one game a process)
pub(crate) fn switches(js: &Value) {
    use std::sync::atomic::Ordering::Relaxed;
    crate::room::clutch::OFF.store(std::env::var("CLUTCH_OFF").is_ok(), Relaxed);
    crate::room::walljump::OFF.store(std::env::var("WJ_OFF").as_deref() == Ok("1") || js["wjOff"] == true, Relaxed);
    crate::room::walljump::OLD.store(std::env::var("WJ_OLD").as_deref() == Ok("1") || js["wjOld"] == true, Relaxed);
    crate::room::gravfeel::FORCE.store(std::env::var("GRAV_FEEL").ok().and_then(|v| v.parse().ok()).unwrap_or(0), Relaxed);
    crate::room::thrustfeel::FORCE.store(std::env::var("THRUST_FEEL").ok().and_then(|v| v.parse().ok()).unwrap_or(0), Relaxed);
}

/// play the inputs once; `closed`: the Rust brain's keys heard (harness C) in place of the recorded ones
fn play(ticks: &[Tick], js: &Value, closed: bool) -> Play {
    play_src(&mut Recorded(ticks), js, closed)
}
/// play from a source of ticks (a recording's, or a scripted run's as it is made)
pub(crate) fn play_src(src: &mut dyn Source, js: &Value, closed: bool) -> Play {
    switches(js);
    // (bot chat's dice count the rooms made in the process: each play is the process's first, as compare's)
    crate::room::botchat::golden_first_room();
    let mut room = open(js); #[cfg(feature = "golden-skip")] skip::start(closed);
    let t0 = t0_of(js);
    let skip_log = js["skipLog"] == true;
    let every2 = js["snapAsk"] == "2";
    let mut rs_brain = if closed { Some(crate::brain_rs::closed::Closed::new()) } else { None };
    let mut open_loop = crate::brain_rs::world::World::new(crate::brain_rs::rng::REC_SEED);
    open_loop.rng = crate::brain_rs::rng::Rng::new(crate::brain_rs::rng::REC_SEED);
    let mut sent = Sent::default();
    let mut open_socks: Option<Vec<u8>> = None;
    let mut rates: std::collections::HashMap<u8, crate::room::snaprate::RateWire> = Default::default();
    let mut ignore: Option<String> = None;
    let mut p = Play::default();
    let mut chains = [Fnv::new(), Fnv::new(), Fnv::new(), Fnv::new()];
    for n in 0.. {
        let Some(tk) = src.tick(n, &mut room) else { break };
        let tk = &tk;
        let t = tk.t;
        let now = t0 + (t.saturating_sub(1) as f64 * 1000.0) / 60.0;
        let mut h = [Fnv::new(), Fnv::new(), Fnv::new(), Fnv::new()];
        for (_, d) in tk.recs.iter().filter(|m| m.0 == 5) {
            let v: Value = serde_json::from_slice(d).unwrap_or_default();
            if let Some(j) = v.get("join") {
                let team = j["team"].as_u64().map(|t| t as u8);
                room.now_ms = now;
                let name = j["name"].as_str().unwrap_or("");
                let out = room.may_enter(j["userId"].as_i64(), "", now).or_else(|| room.custom_refuses(j["pw"].as_str().unwrap_or(""), false).map(String::from));
                if let Some(why) = out {
                    h[1].sep(1);
                    h[1].put(name.as_bytes());
                    h[1].put(why.as_bytes());
                    continue;
                }
                let got = room.join_seat(name, None, team, j["key"].as_str().map(String::from), j["cap"].as_bool() == Some(true), j["userId"].as_i64(), j["seat"].as_str(), j["matched"].as_bool() == Some(true));
                h[1].sep(2);
                h[1].put(format!("{got:?}").as_bytes());
                if let Some(i) = got.ok().and_then(|id| room.index_of(id)) {
                    if let Some(ip) = j["ip"].as_str() {
                        room.set_net(i, ip, "");
                    }
                    if let Some(a) = j["addr"].as_str() {
                        room.players[i].ext.rec.ip = a.to_string();
                    }
                    room.players[i].ext.rec.stats_off = j["statsOff"].as_bool() == Some(true);
                    room.players[i].ext.pet = j["pet"].as_str().filter(|x| *x != "none").map(String::from);
                    room.players[i].ext.mark = j["mark"].as_str().unwrap_or(crate::marks::FREE_MARK).to_string();
                    room.players[i].ext.mark_tint = j["markTint"].as_str().map(String::from);
                    room.players[i].ext.ratings = crate::room::ratings_of(&j["ratings"]);
                    room.players[i].ext.created = j["created"].as_f64();
                    room.players[i].ext.friends = j["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
                    staff_of(&mut room.players[i].ext, j);
                    if js["defaultEmotes"].is_null() {
                        room.players[i].ext.emotes = crate::room::msgs::OLD_DEFAULT_EMOTES.iter().map(|s| s.to_string()).collect();
                    }
                }
            } else if let Some(id) = v["leave"].as_u64() {
                if let Some(i) = room.players.iter().position(|p| p.id == id as u8) {
                    room.remove_player(i);
                }
            } else if let Some(b) = v["brain"].as_str() {
                if let Some(link) = room.brain.as_mut() {
                    link.ready = b == "up";
                }
            } else if let Some(id) = v["drop"].as_u64() {
                if let Some(i) = room.index_of(id as u8) {
                    room.dropped(i);
                }
            } else if let Some(id) = v["back"].as_u64() {
                if let Some(i) = room.index_of(id as u8) {
                    room.take_over(i);
                }
            } else if let Some(v) = v.get("vote") {
                room.now_ms = now;
                room.on_message(v["id"].as_u64().unwrap_or(0) as u8, &serde_json::json!({ "t": "vote", "mapId": v["mapId"] }));
            } else if let Some(v) = v.get("msg") {
                room.now_ms = now;
                room.on_message(v["id"].as_u64().unwrap_or(0) as u8, &v["m"]);
            } else if let Some(hc) = v.get("host") {
                room.now_ms = now;
                let got = room.host_call(hc["path"].as_str().unwrap_or(""), &hc["body"]).unwrap_or(Value::Null);
                h[1].sep(3);
                h[1].put(got.to_string().as_bytes());
            }
        }
        let keys_now = src.keys(n, &room, tk);
        for &(id, sent_keys) in &keys_now {
            let keys = sent_keys & 0xffff;
            if let Some(i) = room.index_of(id) {
                room.players[i].pw.aim = sent_keys >> 16;
                if room.players[i].bot.is_none() {
                    room.heard_keys(i, keys);
                    if keys & 16 != 0 && room.players[i].keys & 16 == 0 {
                        room.rally_tap(id, room.tick + 1);
                    }
                }
                room.players[i].keys = keys;
            }
        }
        let brain_keys = |m: &&(u8, Vec<u8>)| m.0 == 4 && m.1.len() >= 5;
        if let Some(link) = room.brain.as_mut() {
            for (_, d) in tk.recs.iter().filter(brain_keys).filter(|m| u32::from_le_bytes(m.1[1..5].try_into().unwrap()) <= room.tick) {
                match rs_brain.as_mut() {
                    Some(c) => c.hear(link, d, t, &mut ignore),
                    None => link.heard(d),
                }
            }
        }
        room.rec.day_ms = t0 + (t as f64 * 1000.0) / 60.0;
        {
            let _sp = crate::sendprof::t(crate::sendprof::SIM);
            room.step();
        }
        for (pid, _, msg) in room.closes.drain(..) {
            h[1].sep(4);
            h[1].put(&[pid]);
            h[1].put(msg.as_bytes());
        }
        if let Some(link) = room.brain.as_mut() {
            let outs = std::mem::take(&mut link.out);
            if let Some(c) = rs_brain.as_mut() {
                c.send(&outs);
            }
            // (a scripted run's brain: its answers heard now, and kept as the run's kind 4 records)
            for a in src.brain(&outs) {
                link.heard(&a);
            }
            for (k, o) in outs.iter().enumerate() {
                let (text, b): (bool, &[u8]) = match o {
                    crate::brain::Out::Text(s) => (true, s.as_bytes()),
                    crate::brain::Out::Bin(b) => (false, b),
                };
                h[2].sep(text as u8);
                #[cfg(not(feature = "golden-skip"))] h[2].put(b); #[cfg(feature = "golden-skip")] h[2].put(&skip::view(b, text, n));
                if let Some(w) = tk.want_brain.get(k) {
                    p.vs_rec.3 += 1;
                    let same = if text { w.0 == 2 && serde_json::from_slice::<Value>(b).ok() == serde_json::from_slice::<Value>(&w.1).ok() } else { w.0 == 3 && b == w.1.as_slice() };
                    p.vs_rec.2 += same as u32;
                }
                // (harness A on this room's own states: the Rust brain's answer, not heard)
                if !closed {
                    if let Some(a) = open_loop.on_message(text, b) {
                        h[3].put(&a);
                    }
                }
            }
            // (messages on one side only count as differing: the recording's room sent more, or this room did)
            if outs.len() < tk.want_brain.len() {
                p.vs_rec.3 += (tk.want_brain.len() - outs.len()) as u32;
            } else if tk.want_body.is_some() {
                p.vs_rec.3 += (outs.len() - tk.want_brain.len()) as u32;
            }
            for (_, d) in tk.recs.iter().filter(brain_keys).filter(|m| u32::from_le_bytes(m.1[1..5].try_into().unwrap()) >= room.tick) {
                match rs_brain.as_mut() {
                    Some(c) => c.hear(link, d, t, &mut ignore),
                    None => link.heard(d),
                }
            }
        } else if !tk.want_brain.is_empty() {
            p.vs_rec.3 += tk.want_brain.len() as u32;
        }
        // World's writes: the game's record (its answer, kind 8, taken as compare takes it), thumbs and claps (kind 10)
        if let Some((_, body)) = room.rec.out.take() {
            h[1].sep(6);
            h[1].put(body.as_bytes());
        }
        for (_, d) in tk.recs.iter().filter(|m| m.0 == 8) {
            let v: Value = serde_json::from_slice(d).unwrap_or_default();
            let n = room.rec.games;
            room.record_answer(n, &v["results"]);
        }
        room.rec.out = None;
        let mut mine = std::mem::take(&mut room.kudos.asks);
        if !skip_log {
            mine.retain(|a| a.path != "test-skip");
        }
        for a in &mine {
            h[1].sep(7);
            h[1].put(a.path.as_bytes());
            h[1].put(a.body.to_string().as_bytes());
        }
        let logged: Vec<Value> = tk.recs.iter().filter(|m| m.0 == 10).filter_map(|m| serde_json::from_slice(&m.1).ok()).collect();
        for (k, w) in logged.iter().enumerate() {
            if let Some(a) = mine.get(k).filter(|a| a.path == w["path"].as_str().unwrap_or("")) {
                let ans = &w["answer"];
                room.world_answer(a.n, if ans.is_null() { None } else { Some(ans) });
            }
        }
        for s in std::mem::take(&mut room.ranked.open_seats) {
            h[1].sep(8);
            h[1].put(s.to_string().as_bytes());
        }
        if std::mem::take(&mut room.admin.room_dirty) {
            h[1].sep(9);
        }
        // the tick's messages and snapshot as a Dedicated room makes them for its sockets
        let held = room.staff.held;
        let out = TickOut::make(&mut room, &mut sent, held);
        // (GOLDEN_DUMP=<tick> or all: the tick's messages on stderr, to find what a difference is)
        if std::env::var("GOLDEN_DUMP").map_or(false, |v| v == "all" || v.parse::<u32>().ok() == Some(t)) {
            for (to, m) in &out.said {
                eprintln!("{t} said {to:?} {m}");
            }
            for m in &out.msgs {
                eprintln!("{t} msg {m}");
            }
        }
        for (to, m) in &out.said {
            h[1].sep(10);
            h[1].put(&[to.map_or(255, |x| x)]);
            h[1].put(m.as_bytes());
        }
        for m in &out.msgs {
            h[1].sep(11);
            h[1].put(m.as_bytes());
        }
        if let Some(b3) = out.body3.as_ref() {
            h[1].sep(12);
            h[1].put(b3);
        }
        // (what each person isn't sent: viewfilter.rs, cloak.rs)
        for pl in room.players.iter().filter(|p| p.bot.is_none()) {
            let (w, hb) = (room.withheld(pl.id), room.hidden_balls(pl.id));
            if !w.is_empty() || !hb.is_empty() {
                h[1].sep(13);
                h[1].put(&[pl.id]);
                for x in w {
                    h[1].put(&(*x as u32).to_le_bytes());
                }
                h[1].put(&hb);
            }
        }
        // (a page asking for snapshots at its rate, kind 13: whether it gets this one, snaprate.rs)
        if let Some(v) = tk.recs.iter().filter(|m| m.0 == 13).filter_map(|m| serde_json::from_slice::<Value>(&m.1).ok()).last() {
            let now: Vec<u8> = v["v"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_u64().map(|x| x as u8)).collect());
            rates.retain(|k, _| now.contains(k));
            open_socks = Some(now);
        }
        if let Some(os) = open_socks.as_ref() {
            let evs = out.ev.len();
            for &pid in os {
                let w = rates.entry(pid).or_insert_with(|| crate::room::snaprate::RateWire::new(every2));
                let json = out.st_sent || out.pl_sent || out.stats_at.is_some() || (out.ev_at.is_some() && evs > room.withheld(pid).len());
                h[1].sep(14);
                h[1].put(&[pid, (!held && room.snap_now(pid, w, json)) as u8]);
            }
        }
        h[0].put(&room.body);
        crate::compare::W7.with(|w| if let Some(a) = w.borrow_mut().as_mut() { a.body(&room.body, room.grav.is_some()) });
        if let Some(w) = tk.want_body.as_ref() {
            p.vs_rec.1 += 1;
            p.vs_rec.0 += (*w == room.body) as u32;
        }
        let mut row = [0u16; 4];
        for k in 0..4 {
            row[k] = h[k].0 as u16;
            chains[k].put(&h[k].0.to_le_bytes());
        }
        p.per.push(row);
    }
    p.chains = [chains[0].0, chains[1].0, chains[2].0, chains[3].0];
    room.sim.free_world();
    p
}

/// a golden: the open play, and the closed play's chains for a game with bots
pub(crate) struct Golden {
    pub(crate) open: Play,
    pub(crate) closed: Option<[u64; 4]>,
}

pub(crate) fn golden_of(inp: &str, closed: bool) -> Golden {
    let ticks = read_ticks(inp);
    let js: Value = serde_json::from_str(&std::fs::read_to_string(format!("{inp}.shapes.json")).expect("shapes")).unwrap();
    let open = play(&ticks, &js, false);
    // (bots only where the room has a brain: the recording's bots got keys from it)
    let bots = ticks.iter().any(|t| t.recs.iter().any(|m| m.0 == 4));
    let closed = if bots && closed { Some(play(&ticks, &js, true).chains) } else { None };
    Golden { open, closed }
}

pub(crate) fn encode(g: &Golden) -> Vec<u8> {
    let mut b = MAGIC.to_vec();
    b.extend_from_slice(&(g.closed.is_some() as u32).to_le_bytes());
    b.extend_from_slice(&(g.open.per.len() as u32).to_le_bytes());
    for c in g.open.chains.iter().chain(g.closed.iter().flatten()) {
        b.extend_from_slice(&c.to_le_bytes());
    }
    for row in &g.open.per {
        for x in row {
            b.extend_from_slice(&x.to_le_bytes());
        }
    }
    b
}
pub(crate) fn decode(b: &[u8]) -> Option<Golden> {
    if b.len() < 12 || &b[0..4] != MAGIC {
        return None;
    }
    let r32 = |o: usize| u32::from_le_bytes(b[o..o + 4].try_into().unwrap());
    let r64 = |o: usize| u64::from_le_bytes(b[o..o + 8].try_into().unwrap());
    let has_c = r32(4) & 1 == 1;
    let n = r32(8) as usize;
    let mut o = 12;
    let mut chains = [0u64; 4];
    for c in chains.iter_mut() {
        *c = r64(o);
        o += 8;
    }
    let closed = if has_c {
        let mut c = [0u64; 4];
        for x in c.iter_mut() {
            *x = r64(o);
            o += 8;
        }
        Some(c)
    } else {
        None
    };
    let mut per = Vec::with_capacity(n);
    for _ in 0..n {
        let mut row = [0u16; 4];
        for x in row.iter_mut() {
            *x = u16::from_le_bytes(b[o..o + 2].try_into().ok()?);
            o += 2;
        }
        per.push(row);
    }
    Some(Golden { open: Play { per, chains, vs_rec: (0, 0, 0, 0) }, closed })
}

pub(crate) fn golden_path(inp: &str) -> String {
    let base = inp.strip_suffix(".inp").or_else(|| inp.strip_suffix(".game")).unwrap_or(inp);
    match std::env::var("GOLDEN_DIR") {
        Ok(d) => format!("{d}/{}.golden", std::path::Path::new(base).file_name().unwrap().to_string_lossy()),
        Err(_) => format!("{base}.golden"),
    }
}

/// two inputs of one list that would read and write the same golden file (GOLDEN_DIR names a golden by the input's
/// file name alone, so two sets' games of one name meet there; the same input twice is one game, not a clash)
pub(crate) fn shared_golden(inps: &[String], path_of: &dyn Fn(&str) -> String) -> Option<(String, String, String)> {
    let mut seen: std::collections::HashMap<String, &String> = Default::default();
    for inp in inps {
        let path = path_of(inp);
        match seen.get(&path) {
            Some(first) if *first != inp => return Some(((*first).clone(), inp.clone(), path)),
            Some(_) => {}
            None => {
                seen.insert(path, inp);
            }
        }
    }
    None
}

/// what differs between an old golden and a new play: one report line
pub(crate) fn report(inp: &str, old: &Golden, new: &Golden) -> Option<String> {
    if old.open.chains == new.open.chains && old.closed == new.closed && old.open.per == new.open.per {
        return None;
    }
    let n = old.open.per.len().max(new.open.per.len());
    let mut firsts: [Option<usize>; 4] = [None; 4];
    let mut differing = 0;
    for i in 0..n {
        let (a, b) = (old.open.per.get(i), new.open.per.get(i));
        let mut any = false;
        for k in 0..4 {
            if a.map(|r| r[k]) != b.map(|r| r[k]) {
                firsts[k].get_or_insert(i);
                any = true;
            }
        }
        differing += any as usize;
    }
    let tick = |k: usize| firsts[k].map_or("-".to_string(), |i| (i + 1).to_string());
    let first = firsts.iter().flatten().min().map_or("-".to_string(), |i| (i + 1).to_string());
    // (the per-tick hashes are 16 bits; a difference only the chains see is named by its part)
    let chains: Vec<&str> = ["body", "msgs", "brain", "keys"].iter().enumerate().filter(|(k, _)| old.open.chains[*k] != new.open.chains[*k]).map(|(_, s)| *s).collect();
    Some(format!("DIFF {inp} ticks {} first {first} body {} msgs {} brain {} keys {} closed {} differing {differing} chains [{}]{}", new.open.per.len(), tick(0), tick(1), tick(2), tick(3), if old.closed == new.closed { "same" } else { "differs" }, chains.join(","), if old.open.per.len() != new.open.per.len() { format!(" (golden had {} ticks)", old.open.per.len()) } else { String::new() }))
}

pub fn run(args: &[String]) {
    match args.first().map(|s| s.as_str()) {
        Some("inputs") => write_inputs(&args[1], &args[2]),
        Some(mode @ ("make" | "check" | "bless")) => {
            let (mut same, mut differ, mut new_, mut made, mut refused) = (0u32, 0u32, 0u32, 0u32, 0u32);
            // (the later game's golden would replace the first's, and the first then be checked against the other game)
            if let Some((a, b, path)) = shared_golden(&args[1..], &|i| golden_path(i)) {
                warn_line!("golden {mode}: {a} and {b} would share one golden file, {path}: give each input folder its own GOLDEN_DIR, or none (the golden beside its input)");
                std::process::exit(2);
            }
            for inp in &args[1..] {
                let t0 = std::time::Instant::now();
                let path = golden_path(inp);
                let old = std::fs::read(&path).ok().and_then(|b| decode(&b));
                let closed = std::env::var("GOLDEN_CLOSED").as_deref() == Ok("1") || (mode != "make" && old.as_ref().map_or(false, |o| o.closed.is_some()));
                // (round 4: a recorded game whose map the room's constructor refuses is listed, never dropped)
                let g = match std::panic::catch_unwind(|| golden_of(inp, closed)) {
                    Ok(g) => g,
                    Err(e) if e.downcast_ref::<String>().map_or(false, |m| m.starts_with("map engine")) => {
                        refused += 1;
                        println!("REFUSED {inp} map engine (the room's constructor refuses its map)");
                        continue;
                    }
                    Err(e) => std::panic::resume_unwind(e),
                };
                let ms = t0.elapsed().as_millis();
                let vs = if g.open.vs_rec.1 > 0 || g.open.vs_rec.3 > 0 { format!(" recorded: bodies {} of {}, brain messages {} of {}", g.open.vs_rec.0, g.open.vs_rec.1, g.open.vs_rec.2, g.open.vs_rec.3) } else { String::new() }; #[cfg(feature = "golden-skip")] let vs = format!("{vs}{}", skip::note());
                match (mode, old) {
                    ("make", _) => {
                        std::fs::write(&path, encode(&g)).unwrap();
                        made += 1;
                        println!("made {inp} ticks {} closed {} ms {ms}{vs}", g.open.per.len(), g.closed.is_some());
                        crate::sendprof::dump_final();
                    }
                    (_, None) => {
                        new_ += 1;
                        println!("NEW {inp} ticks {} ms {ms}{vs}", g.open.per.len());
                        if mode == "bless" {
                            std::fs::write(&path, encode(&g)).unwrap();
                        }
                    }
                    (_, Some(old)) => match report(inp, &old, &g) {
                        None => {
                            same += 1;
                            println!("same {inp} ticks {} ms {ms}{vs}", g.open.per.len());
                        }
                        Some(line) => {
                            differ += 1;
                            println!("{line} ms {ms}{vs}");
                            if mode == "bless" {
                                std::fs::write(&path, encode(&g)).unwrap();
                            }
                        }
                    },
                }
            }
            println!("GOLDEN {mode} games {} same {same} differ {differ} new {new_} made {made} refused {refused}", args.len() - 1);
            #[cfg(feature = "send-check")]
            {
                let (n, bad) = crate::room::statemsg::send_check::totals();
                println!("SEND-CHECK compares {n} differ {bad}");
            }
            if mode == "check" && (differ > 0 || new_ > 0) {
                std::process::exit(1);
            }
        }
        _ => {
            warn_line!("usage: tb-rooms golden inputs <game> <out.inp> | golden make|check|bless <inp|game>...");
            std::process::exit(2);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::shared_golden;
    /// (egg.rs) the bots know the sides switched: with the egg, each bot holder heads for the end zone its side scores in now, in
    /// the first half and in the second (the brain's map turned with the egg block's bit, brain_rs/s2_egg.rs egg_sides)
    #[test]
    fn egg_bots_attack_the_switched_goal() {
        let def: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/egg-bank.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let settings = serde_json::json!({ "teamSize": 2, "timeLimitMin": 1, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": "expert" });
        let spec = serde_json::json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": "egg-half-bots", "code": "x", "region": "", "seed": 7, "t0": 1_794_830_400_000.0f64 });
        let mut b = crate::room::base::game(&spec);
        if let Some(m) = b.as_object_mut() {
            m.remove("lobby");
        }
        b["fillTo"] = serde_json::json!(2);
        let mut room: crate::room::Room = super::open(&b);
        let mut w = crate::brain_rs::world::World::new(7);
        // (ticks a holder bot moved toward the zone its side scores in now, and toward the other, each half)
        let mut toward = [[0u32; 2]; 2];
        let mut goals = [0u32; 2];
        let (mut wire, mut wire_n, mut had) = ([0usize; 2], 0usize, [std::collections::HashMap::new(), std::collections::HashMap::new()]);
        for _ in 0..(3600 + 900) {
            if let Some(link) = room.brain.as_mut() {
                link.serve = true;
                let outs = std::mem::take(&mut link.out);
                for m in outs {
                    let (text, d) = match m { crate::brain::Out::Text(s) => (true, s.into_bytes()), crate::brain::Out::Bin(b) => (false, b) };
                    if let Some(a) = w.on_message(text, &d) {
                        room.brain.as_mut().unwrap().heard(&a);
                    }
                }
            }
            // (the scoreboard's changes once a second, with Eggball's 3 more cells and without: wire bytes)
            if room.tick % 60 == 0 && room.phase != crate::room::PHASE_ENDED {
                let rows = room.stats_json();
                let cut = serde_json::Value::Array(rows.as_array().unwrap().iter().map(|r| serde_json::Value::Array(r.as_array().unwrap()[..18].to_vec())).collect());
                wire[0] += crate::session::stats_diff(&cut, &mut had[0]).len();
                wire[1] += crate::session::stats_diff(&rows, &mut had[1]).len();
                wire_n += rows.as_array().unwrap().len();
            }
            let before = room.score;
            room.step();
            if room.phase == crate::room::PHASE_ENDED {
                break;
            }
            let Some(e) = room.eggs.egg.as_ref() else { continue };
            let half = (e.st.half == 2) as usize;
            if room.score != before {
                goals[half] += 1;
            }
            let Some(k) = room.players.iter().position(|p| p.id == e.st.holder).filter(|_| e.st.holder != 0 && e.st.phase == crate::room::egg::Phase::Play) else { continue };
            let p = &room.players[k];
            if p.bot.is_none() || p.h < 0 {
                continue;
            }
            let zx = |team: u8| { let z: Vec<f64> = room.feats.iter().filter(|f| f.kind == crate::room::FeatKind::Endzone && f.team == team).map(|f| f.x as f64 + 0.5).collect(); z.iter().sum::<f64>() / z.len() as f64 };
            // (map.ts goalZoneTeam, the other way in the second half)
            let goal = if (def["scoreIn"] == "own") != (half == 1) { p.team } else { 3 - p.team };
            let (now, other) = (zx(goal), zx(3 - goal));
            let b = room.sim.body(p.h);
            if b.vx.abs() > 0.5 {
                let i = if (now - b.px).signum() == b.vx.signum() { 0 } else if (other - b.px).signum() == b.vx.signum() { 1 } else { continue };
                toward[half][i] += 1;
            }
        }
        eprintln!("egg_bots_attack_the_switched_goal: toward [now, other] first {:?} second {:?}, goals {:?}", toward[0], toward[1], goals);
        eprintln!("egg stats wire: {} player-seconds, statsd bytes per player per second {:.2} without the 3 cells, {:.2} with", wire_n, wire[0] as f64 / wire_n as f64, wire[1] as f64 / wire_n as f64);
        for h in 0..2 {
            assert!(toward[h][0] > 200 && toward[h][0] * 2 > toward[h][1] * 3, "half {}: {:?}", h + 1, toward[h]);
        }
    }

    fn flat(inp: &str) -> String {
        let base = inp.strip_suffix(".inp").unwrap_or(inp);
        format!("out/{}.golden", std::path::Path::new(base).file_name().unwrap().to_string_lossy())
    }
    fn beside(inp: &str) -> String {
        format!("{}.golden", inp.strip_suffix(".inp").unwrap_or(inp))
    }

    #[test]
    fn two_inputs_one_golden_file() {
        let list: Vec<String> = ["a/bot-mini/volley.inp", "a/room-gaps/other.inp", "b/_/volley.inp"].iter().map(|s| s.to_string()).collect();
        // one flat folder: the two sets' games of one name meet
        assert_eq!(shared_golden(&list, &flat), Some(("a/bot-mini/volley.inp".into(), "b/_/volley.inp".into(), "out/volley.golden".into())));
        // each golden beside its input: none
        assert_eq!(shared_golden(&list, &beside), None);
        // the same input twice is one game
        let twice = vec![list[0].clone(), list[0].clone()];
        assert_eq!(shared_golden(&twice, &flat), None);
    }
}

/// GOLDEN_BRAIN_SKIP=<kind>[,<kind>] (a build with the cargo feature golden-skip; the server's build has none of this
/// module, so its code and data are byte-identical without the feature): the brain part hashes each state message the
/// room sends its brain without the named blocks (10 the Thrusters headings, 11 the powerup state, 12 the fields), found where the
/// Rust brain finds them (s2_modes::blocks). The brain still reads the whole message, so the keys part (harness A) and
/// the closed loop see the block. A golden blessed on a commit whose room never sent the block and checked on one that
/// adds it then has brain `-` exactly when the room's messages apart from the block are unchanged. The make, check and
/// bless lines get ` skip <kinds> from <tick|-> blocks <n>`: the open play's first tick a named block was taken out
/// (numbered as the report's ticks) and how many were; the brain's keys can differ from that tick on, never before.
#[cfg(feature = "golden-skip")]
mod skip {
    use std::borrow::Cow;
    use std::cell::RefCell;
    pub(super) struct St {
        pub(super) kinds: Vec<u8>,
        rec: bool,
        first: Option<usize>,
        n: u64,
    }
    thread_local! {
        static ST: RefCell<Option<St>> = const { RefCell::new(None) };
    }
    /// the kinds GOLDEN_BRAIN_SKIP names (none: the plain hash); any other kind ends the process (exit 2)
    pub(super) fn kinds(v: Option<&str>) -> Vec<u8> {
        let mut out = vec![];
        for k in v.unwrap_or("").split(',').map(str::trim).filter(|s| !s.is_empty()) {
            match k.parse::<u8>() {
                Ok(k @ (10 | 11 | 12)) if !out.contains(&k) => out.push(k),
                _ => {
                    eprintln!("GOLDEN_BRAIN_SKIP: {k}: only kinds 10 (the Thrusters headings), 11 (the powerup state) and 12 (the fields), each once");
                    std::process::exit(2);
                }
            }
        }
        out.sort();
        out
    }
    /// a play starts: the open play counts what it takes out, the closed play only takes it out
    pub(super) fn start(closed: bool) {
        ST.with(|s| {
            let mut s = s.borrow_mut();
            let st = s.get_or_insert_with(|| St { kinds: kinds(std::env::var("GOLDEN_BRAIN_SKIP").ok().as_deref()), rec: true, first: None, n: 0 });
            st.rec = !closed;
            if !closed {
                st.first = None;
                st.n = 0;
            }
        });
    }
    /// the message as the brain part hashes it: a state message without the named blocks; anything else as it is
    pub(super) fn view(b: &[u8], text: bool, n: usize) -> Cow<'_, [u8]> {
        if text {
            return Cow::Borrowed(b);
        }
        ST.with(|s| match s.borrow_mut().as_mut() {
            Some(st) if !st.kinds.is_empty() => cut(st, b, n),
            _ => Cow::Borrowed(b),
        })
    }
    pub(super) fn cut<'a>(st: &mut St, b: &'a [u8], n: usize) -> Cow<'a, [u8]> {
        let bl = crate::brain_rs::s2_modes::blocks(b);
        let mut out: Vec<(usize, usize)> = vec![];
        for (k, sl) in [(10u8, bl.abil), (11, bl.power), (12, bl.fields)] {
            if let Some(sl) = sl.filter(|_| st.kinds.contains(&k)) {
                let at = sl.as_ptr() as usize - b.as_ptr() as usize;
                out.push((at, at + sl.len()));
            }
        }
        if out.is_empty() {
            return Cow::Borrowed(b);
        }
        if st.rec {
            st.first.get_or_insert(n + 1);
            st.n += out.len() as u64;
        }
        out.sort();
        let (mut o, mut p) = (Vec::with_capacity(b.len()), 0);
        for (a, e) in out {
            o.extend_from_slice(&b[p..a]);
            p = e;
        }
        o.extend_from_slice(&b[p..]);
        Cow::Owned(o)
    }
    /// the open play's line part (empty without GOLDEN_BRAIN_SKIP)
    pub(super) fn note() -> String {
        ST.with(|s| match s.borrow().as_ref() {
            Some(st) if !st.kinds.is_empty() => {
                let ks: Vec<String> = st.kinds.iter().map(|k| k.to_string()).collect();
                format!(" skip {} from {} blocks {}", ks.join(","), st.first.map_or("-".to_string(), |t| t.to_string()), st.n)
            }
            _ => String::new(),
        })
    }

    #[cfg(test)]
    mod tests {
        use super::{cut, kinds, St};
        /// a state message as abilities.rs and room.rs append them: a base with one ball and no flags, the Thrusters
        /// headings (kind 10, one ball), then the powerup state (kind 11, one ball, Dash 2)
        fn msg(power: bool) -> Vec<u8> {
            let mut b = vec![1u8];
            b.extend_from_slice(&[0; 13]);
            b.push(1);
            b.extend_from_slice(&[0; 32]);
            b.extend_from_slice(&0u32.to_le_bytes());
            b.extend_from_slice(&[0; 6]);
            b.extend_from_slice(&0u16.to_le_bytes());
            b.extend_from_slice(&[10, 1, 3]);
            b.extend_from_slice(&0.25f32.to_le_bytes());
            if power {
                b.extend_from_slice(&[11, 1, 3]);
                b.extend_from_slice(&1u16.to_le_bytes());
                b.push(2);
            }
            b
        }
        fn st(k: &[u8]) -> St {
            St { kinds: k.to_vec(), rec: true, first: None, n: 0 }
        }
        #[test]
        fn skip_takes_out_the_named_block_only() {
            let (old, new) = (msg(false), msg(true));
            assert!(crate::brain_rs::s2_modes::blocks(&new).power.is_some() && crate::brain_rs::s2_modes::blocks(&new).abil.is_some());
            let mut s = st(&[11]);
            // (the room from before sent no kind 11: the new message without it is the old one, byte for byte)
            assert_eq!(&*cut(&mut s, &new, 4), &old[..]);
            assert_eq!((s.first, s.n), (Some(5), 1));
            // (a planted difference inside the block: still the old message)
            let mut inside = new.clone();
            *inside.last_mut().unwrap() = 3;
            assert_eq!(&*cut(&mut s, &inside, 9), &old[..]);
            assert_eq!((s.first, s.n), (Some(5), 2));
            // (outside it: in the Thrusters heading, and in the base: differs)
            let mut heading = new.clone();
            heading[old.len() - 1] ^= 1;
            assert_ne!(&*cut(&mut s, &heading, 9), &old[..]);
            let mut base = new.clone();
            base[3] ^= 1;
            assert_ne!(&*cut(&mut s, &base, 9), &old[..]);
            // (no block: the message as it is, nothing counted)
            let mut s = st(&[11]);
            assert_eq!(&*cut(&mut s, &old, 1), &old[..]);
            assert_eq!((s.first, s.n), (None, 0));
            // (10 and 11: the base only; 10 alone: the base and the powerup state)
            let mut s = st(&[10, 11]);
            assert_eq!(cut(&mut s, &new, 0).len(), old.len() - 7);
            let mut s = st(&[10]);
            let c = cut(&mut s, &new, 0).into_owned();
            assert_eq!(c.len(), new.len() - 7);
            assert_eq!(&c[c.len() - 6..], &new[new.len() - 6..]);
            assert_eq!(kinds(Some("11, 10")), vec![10, 11]);
            assert_eq!(kinds(Some("12,11")), vec![11, 12]);
            assert!(kinds(None).is_empty());
        }
    }
}

#[cfg(test)]
mod own_room_tests {
    // (brain-state; in the bin crate since the crate split: it plays a game through goldens::open)
    use serde_json::{json, Value};

    /// one game of bots on a map file with the in-process brain, as tools/ladder plays it: every bot key, FNV-1a
    fn keys_of(map: &str, seed: u32) -> (u64, u32, u64) {
        let def: Value = serde_json::from_str(&std::fs::read_to_string(map).unwrap()).unwrap();
        let settings = json!({ "teamSize": 4, "timeLimitMin": 1, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": "elite" });
        let spec = json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": "own-room", "code": "x", "region": "", "seed": 7, "t0": 1.7e12 });
        let mut b = crate::room::base::game(&spec);
        b.as_object_mut().unwrap().remove("lobby");
        b["fillTo"] = json!(4);
        crate::goldens::switches(&b);
        crate::room::botchat::golden_first_room();
        let mut room = crate::goldens::open(&b);
        let mut w = crate::brain_rs::world::World::new(seed);
        w.rng = crate::brain_rs::rng::Rng::new(seed);
        let mut h = 0xcbf2_9ce4_8422_2325u64;
        let mut n = 0u32;
        while n < 4000 && room.phase != crate::room::PHASE_ENDED {
            let outs = room.brain.as_mut().map(|l| {
                l.serve = true;
                std::mem::take(&mut l.out)
            });
            for m in outs.unwrap_or_default() {
                let a = match m {
                    crate::brain::Out::Text(s) => w.on_message(true, s.as_bytes()),
                    crate::brain::Out::Bin(d) => w.on_message(false, &d),
                };
                if let Some(a) = a {
                    h = a.iter().fold(h, |h, &c| (h ^ c as u64).wrapping_mul(0x100_0000_01b3));
                    room.brain.as_mut().unwrap().heard(&a);
                }
            }
            room.step();
            n += 1;
        }
        let st = room.state_json().to_string().bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, c| (h ^ c as u64).wrapping_mul(0x100_0000_01b3));
        room.sim.free_world();
        (h, n, st)
    }
    /// a bot game on a map file opened, played 600 ticks, emptied (each ball destroyed) and closed (its world
    /// destroyed): its handles go back to tb2.c for the next room. The players it had
    fn closed_game(map: &str, seed: u32) -> usize {
        let def: Value = serde_json::from_str(&std::fs::read_to_string(map).unwrap()).unwrap();
        let settings = json!({ "teamSize": 4, "timeLimitMin": 1, "capLimit": 0, "mercy": 0, "bots": true, "botLevel": "elite" });
        let spec = json!({ "map": def, "isPrivate": true, "settings": settings, "name": "t", "id": "mem-leak", "code": "x", "region": "", "seed": seed, "t0": 1.7e12 });
        let mut b = crate::room::base::game(&spec);
        b.as_object_mut().unwrap().remove("lobby");
        b["fillTo"] = json!(8);
        crate::goldens::switches(&b);
        let mut room = crate::goldens::open(&b);
        for _ in 0..600 {
            room.step();
        }
        let n = room.players.len();
        while !room.players.is_empty() {
            room.remove_player(room.players.len() - 1);
        }
        room.sim.free_world();
        n
    }

    #[test]
    fn bot_games_give_back_their_handles() {
        let map = concat!(env!("CARGO_MANIFEST_DIR"), "/maps/bpe-egg-f-objballobjitem.json");
        let cycle = || closed_game(map, 7);
        // (the first game makes whatever a process keeps for good: the brain's map caches and their worlds)
        assert!(cycle() >= 8, "a game of 8");
        let base = crate::tb2::raw_counts();
        for _ in 0..20 {
            cycle();
        }
        let now = crate::tb2::raw_counts();
        // (worlds; bodies, shapes, joints in use; and the shape table's length, which grew by a game's balls a game)
        let keys = [0, 1, 4, 7, 5];
        assert_eq!(keys.map(|k| now[k]), keys.map(|k| base[k]), "tb2 counts after 20 more games against after 1: {now:?} {base:?}");
    }

    /// brain-state: a game's bot keys don't depend on what the process played before. The brain's own Rust rooms
    /// (Eggball's and Frisbee's walls here; Dodgeball's, Arrows', Knockout's, Dungeon's, the hazards' and abilities'
    /// arenas) never destroyed their Box2D worlds, so a few hundred games filled tb2.c's 512 world slots and every
    /// world after that was made on slot -1. An Eggball game whose walls are such a room, the walls of 600 more games
    /// made and dropped, then the same game again: the same keys, and a world can still be made.
    #[test]
    fn bot_keys_do_not_depend_on_earlier_games() {
        let map = concat!(env!("CARGO_MANIFEST_DIR"), "/maps/bpe-egg-f-objballobjitem.json");
        let def: Value = serde_json::from_str(&std::fs::read_to_string(map).unwrap()).unwrap();
        let first = keys_of(map, 11);
        for _ in 0..600 {
            drop(crate::brain_rs::s2_mini_e::walls_of_def(&def, &Value::Null));
        }
        let w = unsafe { crate::tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0) };
        assert!(w >= 0, "the world table is full");
        unsafe { crate::tb2::tb_world_destroy(w) };
        let after = keys_of(map, 11);
        assert!(first.1 > 3000, "a whole game: {first:?}");
        assert_eq!(first, after);
    }

    #[test]
    fn game_after_closed_games_is_the_same() {
        let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/maps/");
        let map = format!("{dir}bpe-egg-f-objballobjitem.json");
        let first = keys_of(&map, 11);
        let others = ["boost-ctf.json", "bombs-ctf.json", "arrows-ctf.json", "belts-ctf.json", "bpe-egg-f-objballobjitem.json"];
        for k in 0..20u32 {
            assert!(closed_game(&format!("{dir}{}", others[k as usize % others.len()]), 7 + k) > 0);
        }
        let after = keys_of(&map, 11);
        eprintln!("G {first:?}");
        assert!(first.1 > 3000, "a whole game: {first:?}");
        assert_eq!(first, after, "G fresh, then after 20 closed games");
    }
    #[test]
    fn destroyed_sitter_leaves_the_retune_list() {
        let map = concat!(env!("CARGO_MANIFEST_DIR"), "/maps/boost-ctf.json");
        let def: Value = serde_json::from_str(&std::fs::read_to_string(map).unwrap()).unwrap();
        let spec = json!({ "map": def, "isPrivate": true, "settings": { "teamSize": 1, "bots": false }, "name": "t", "id": "sitter", "code": "x", "region": "", "seed": 7, "t0": 1.7e12 });
        let mut b = crate::room::base::game(&spec);
        b.as_object_mut().unwrap().remove("lobby");
        crate::goldens::switches(&b);
        let mut room = crate::goldens::open(&b);
        let (h, sh) = room.sim.add_static_box(0.0, 0.0, 0.5, 0.5, 0.2);
        room.sim.retune.push(sh);
        room.sim.destroy_static(h, sh);
        assert!(!room.sim.retune.contains(&sh), "the sitter's shape {sh} still in retune");
        room.sim.free_world();
    }
}
