use crate::room::Room;
use crate::setup::Setup;
use crate::wire;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::rc::Rc;

extern "C" {
    fn clock_gettime(id: i32, ts: *mut [i64; 2]) -> i32;
    fn getrusage(who: i32, r: *mut [i64; 18]) -> i32;
}
fn thread_cpu_ms() -> f64 {
    let mut ts = [0i64; 2];
    let id = if cfg!(target_os = "macos") { 16 } else { 3 };
    unsafe { clock_gettime(id, &mut ts) };
    ts[0] as f64 * 1000.0 + ts[1] as f64 / 1e6
}
fn ws_frame(out: &mut Vec<u8>, op: u8, p: &[u8]) {
    out.push(0x80 | op);
    if p.len() < 126 {
        out.push(p.len() as u8);
    } else {
        out.push(126);
        out.extend_from_slice(&(p.len() as u16).to_be_bytes());
    }
    out.extend_from_slice(p);
}
fn end_hash(r: &Room, hash: &mut sha1_smol::Sha1) {
    for p in &r.players {
        if p.h < 0 {
            hash.update(format!("{}:-;", p.id).as_bytes());
            continue;
        }
        let b = r.sim.body(p.h);
        hash.update(format!("{}:{},{};", p.id, b.px, b.py).as_bytes());
    }
}

pub fn run(secs: u32, nrooms: usize, trace: &str, shapes: &str) {
    // (heap-count builds: TB_HEAP_FILE's live heap by call site, as for serve)
    #[cfg(feature = "heap-count")]
    crate::heapcount::start();
    let js: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(shapes).expect("shapes")).unwrap();
    let teams: Vec<u8> = js["players"].as_array().unwrap().iter().map(|p| p["team"].as_u64().unwrap() as u8).collect();
    let mut rooms: Vec<Room> = if std::env::var("FROM_SETUP").is_ok() {
        let setup = Setup::read(trace);
        (0..nrooms).map(|_| { let m = setup.build(); Room::from_setup(m.world, &js, Some(&m)).expect("map engine") }).collect()
    } else {
        (0..nrooms).map(|_| Room::from_map(&js["map"], &js, &teams).expect("map engine")).collect()
    };
    // (BENCH_ORBS=1: every powerup orb up from the start, so a short run measures the powerups too)
    let orbs = std::env::var("BENCH_ORBS").is_ok();
    if orbs {
        for r in rooms.iter_mut() {
            r.orbs_up();
        }
    }
    // (the people: the recording's balls that aren't bots; the bots play on keys from the brain in process, with
    // BENCH_FULL=1 only)
    let humans: Vec<usize> = rooms[0].players.iter().enumerate().filter(|(_, p)| p.bot.is_none()).map(|(i, _)| i).collect();
    let nbots = rooms[0].players.len() - humans.len();
    // (BENCH_FULL=1: the server's whole tick as net.rs step_room runs it for a seat on the page's wire (4 with w5 and
    // the scoreboard as changes): TickOut's messages and each seat's share, the frames and texts as WebSocket frames,
    // and the bots' brain in process (brain_rs) as brain_send feeds it. Its hash is of those bytes, so it is its own
    // reference, not the plain rows'; the brains' randoms are seeded, room i with REC_SEED + i, so a run's hash is the
    // same every time)
    let full = std::env::var("BENCH_FULL").map_or(false, |v| v == "1");
    let mut locals: Vec<Option<crate::brain_rs::world::World>> = (0..nrooms).map(|i| (full && nbots > 0).then(|| crate::brain_rs::world::World::new(crate::brain_rs::rng::REC_SEED + i as u32))).collect();
    if nbots > 0 && !full {
        warn_line!("bots without a brain (BENCH_FULL=1 gives them the brain in process): they hold still");
    }
    let people = humans.len();
    // one socket a person, drained by a reader thread
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = l.local_addr().unwrap().port();
    let n = nrooms * people;
    let reader = std::thread::spawn(move || {
        let mut ins: Vec<TcpStream> = (0..n).map(|_| TcpStream::connect(("127.0.0.1", port)).unwrap()).collect();
        for s in &ins {
            s.set_nonblocking(true).unwrap();
        }
        let mut buf = vec![0u8; 1 << 16];
        loop {
            let mut any = false;
            let mut live = 0;
            for s in ins.iter_mut() {
                match s.read(&mut buf) {
                    Ok(0) => {}
                    Ok(_) => { any = true; live += 1; }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => live += 1,
                    Err(_) => {}
                }
            }
            if live == 0 {
                break;
            }
            if !any {
                std::thread::sleep(std::time::Duration::from_micros(200));
            }
        }
    });
    let mut outs: Vec<TcpStream> = (0..n).map(|_| { let (s, _) = l.accept().unwrap(); s.set_nodelay(true).unwrap(); s }).collect();
    let mut seed: u32 = 0x9e3779b9;
    let mut rnd = move || {
        seed = seed.wrapping_add(0x6d2b79f5);
        let mut t = seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    };
    let keys = [0u32, 1, 2, 4, 8, 5, 10, 6, 9, 17, 18, 20, 24];
    let mut next = vec![0u32; n];
    let mut prev: Vec<Option<Rc<Vec<u8>>>> = vec![None; n];
    let mut coded = vec![];
    let mut scratch = wire::Scratch::default();
    let mut fr = vec![];
    let mut out = vec![];
    let mut hash = sha1_smol::Sha1::new();
    let (mut bytes, mut msgs) = (0u64, 0u64);
    let mut ticks: Vec<f64> = vec![];
    let total = 600 + secs * 60;
    let mut c_all = 0.0;
    // (BENCH_FULL: each person's seat and view, as a page's wire hello leaves them, and the room's last state and list)
    let seats: Vec<Vec<crate::session::Seat>> = (0..nrooms).map(|ri| humans.iter().enumerate().map(|(i, &pi)| crate::session::Seat::new(rooms[ri].players[pi].id, rooms[ri].players[pi].joined, Some(ri * people + i))).collect()).collect();
    // (BENCH_W6=1: the seats' pages on wire 6, BENCH_PD=1: the players list as changes, as a page that says so)
    let w6 = std::env::var("BENCH_W6").map_or(false, |v| v == "1");
    // (BENCH_W7=1, with BENCH_W6=1: the seats' pages on wire 7, wire.rs W7; SIDE on a gravity map)
    let w7 = w6 && std::env::var("BENCH_W7").map_or(false, |v| v == "1");
    let pd = std::env::var("BENCH_PD").map_or(false, |v| v == "1");
    // (bw-03: BENCH_SP=1 the seconds played counted by the page, session.rs stats_diff_secs; BENCH_S2=1, with BENCH_W6=1,
    // the shorter head, wire.rs BIN_SNAP_S2)
    let sp = std::env::var("BENCH_SP").map_or(false, |v| v == "1");
    let s2 = w6 && std::env::var("BENCH_S2").map_or(false, |v| v == "1");
    let mut views: Vec<crate::session::View> = (0..n).map(|_| { let mut v = crate::session::View::default(); v.wire = 4; v.mode = wire::Mode { field: true, age: false, w5: true, w6, w7 }; v.pd = pd; v.short = w6; v.s2 = s2; v.sd = Some(Default::default()); v.sp = sp.then(Default::default); v }).collect();
    let mut sents: Vec<crate::session::Sent> = (0..nrooms).map(|_| Default::default()).collect();
    let mut outq: Vec<Vec<u8>> = vec![vec![]; n];
    let mut text_bytes = 0u64;
    // (BENCH_WIRESTAT=1, BENCH_FULL only: where a person's bytes go, as one more JSON line on stderr; BENCH_SPECS=<n>:
    // n spectators' seats too (no ball, no socket), counted apart. Neither changes the row's bytes or hash)
    let wstat = full && std::env::var("BENCH_WIRESTAT").map_or(false, |v| v == "1");
    let mut ws = WireTally::default();
    let mut ws_spec = WireTally::default();
    // (BENCH_SPEC_RATE=2: the spectators' snapshots every second tick, snaprate.rs rate 2; a proposal's measure)
    let spec2 = std::env::var("BENCH_SPEC_RATE").as_deref() == Ok("2");
    let nspec: usize = if full { std::env::var("BENCH_SPECS").ok().and_then(|v| v.parse().ok()).unwrap_or(0) } else { 0 };
    let spec_seats: Vec<Vec<crate::session::Seat>> = (0..nrooms).map(|_| (0..nspec).map(|i| crate::session::Seat::new(240 + i as u8, 0, None)).collect()).collect();
    let mut spec_views: Vec<crate::session::View> = (0..nrooms * nspec).map(|_| { let mut v = crate::session::View::default(); v.wire = 4; v.mode = wire::Mode { field: true, age: false, w5: true, w6, w7 }; v.pd = pd; v.short = w6; v.s2 = s2; v.sd = Some(Default::default()); v.sp = sp.then(Default::default); if spec2 { v.rate = Some(crate::room::snaprate::RateWire::new(true)); v.mode.age = true; } v }).collect();
    // (BENCH_GAME=<file>: room 0's bodies, a tick each, as a GAME file (trace-record.ts's: tick, no players, one binary
    // message) for tb-rooms wirecode and tools/wire-check.ts)
    let mut game: Option<(String, Vec<u8>)> = if full { std::env::var("BENCH_GAME").ok().map(|f| (f, vec![])) } else { None };
    let mut roster_ms = 0.0f64;
    let mut roster_rest = 0.0f64;
    #[cfg(feature = "heap-count")]
    let mut allocs0 = 0u64;
    // (BENCH_PHASES=<file>: each measured tick's wall time in ms by phase, one line a tick: tick, the whole tick (thread
    // CPU, as `ticks`), then wall ms in the rooms' step, the brain, the tick's messages and frames, the socket writes;
    // A. Timing only: no byte or hash changes)
    let phases_to = std::env::var("BENCH_PHASES").ok();
    let mut phase_rows: Vec<[f64; 6]> = vec![];
    let mut ph = [0f64; 4];
    let now = || phases_to.is_some().then(std::time::Instant::now);
    let since = |a: Option<std::time::Instant>| a.map_or(0.0, |a| a.elapsed().as_secs_f64() * 1000.0);
    // (BENCH_STAGGER=1: room i starts i % 60 ticks late, in the warm-up, so the rooms' once-a-second work (the rules'
    // tick % 60 checks, the scoreboard) is spread over the second as on a server, whose rooms start when asked for;
    // without it every room does it on the same tick. Its own hash, not the plain rows')
    let stagger = std::env::var("BENCH_STAGGER").map_or(false, |v| v == "1");
    for t in 0..total {
        ph = [0.0; 4];
        if t == 600 {
            bytes = 0;
            msgs = 0;
            text_bytes = 0;
            ws = WireTally::default();
            ws_spec = WireTally::default();
            if wstat {
                scratch.stat = Some(Box::new([0; wire::st::N]));
            }
            ticks.clear();
            c_all = 0.0;
            #[cfg(feature = "heap-count")]
            {
                allocs0 = crate::heapcount::allocs();
            }
        }
        let c0 = thread_cpu_ms();
        for (ri, room) in rooms.iter_mut().enumerate() {
            if stagger && t < (ri % 60) as u32 {
                continue;
            }
            for (i, &pi) in humans.iter().enumerate() {
                let k = ri * people + i;
                if t >= next[k] {
                    room.players[pi].keys = keys[(rnd() * 13.0) as usize];
                    next[k] = t + 18 + (rnd() * 30.0) as u32;
                }
            }
            if full {
                if let Some(link) = room.brain.as_mut() {
                    link.ready = locals[ri].is_some();
                    link.serve = true;
                }
            }
            let a = now();
            {
                let _sp = crate::sendprof::t(crate::sendprof::SIM);
                room.step();
            }
            ph[0] += since(a);
            if full {
                // (net.rs brain_send: the brain in process hears each message and answers at once)
                let a = now();
                if let (Some(w), Some(link)) = (locals[ri].as_mut(), room.brain.as_mut()) {
                    for o in std::mem::take(&mut link.out) {
                        let b0 = thread_cpu_ms();
                        let ans = match &o {
                            crate::brain::Out::Text(s) => w.on_message(true, s.as_bytes()),
                            crate::brain::Out::Bin(b) => w.on_message(false, b),
                        };
                        // (a roster: the map's bot data made then, the longest brain call)
                        if matches!(o, crate::brain::Out::Text(_)) {
                            let d = thread_cpu_ms() - b0;
                            if ri == 0 { roster_ms = roster_ms.max(d) } else { roster_rest = roster_rest.max(d) }
                        }
                        if let Some(a) = ans {
                            link.heard(&a);
                        }
                    }
                    link.ready = true;
                }
                ph[1] += since(a);
                // (net.rs step_room: the tick's messages and snapshot made once, each seat's share)
                let a = now();
                let mut to = crate::session::TickOut::make(room, &mut sents[ri], false);
                ph[2] += since(a);
                if let Some((_, g)) = game.as_mut().filter(|_| ri == 0) {
                    g.extend_from_slice(&room.tick.to_le_bytes());
                    g.push(0);
                    g.extend_from_slice(&1u32.to_le_bytes());
                    g.push(1);
                    g.extend_from_slice(&(to.body.len() as u32).to_le_bytes());
                    g.extend_from_slice(&to.body);
                }
                for s in seats[ri].iter() {
                    let k = s.conn.unwrap();
                    let q = &mut outq[k];
                    let a = now();
                    let mut view = std::mem::take(&mut views[k]);
                    let on = t >= 600;
                    let tally = &mut ws;
                    let ev_none = to.texts(room, s.pid, &mut view, &mut |m| {
                        ws_frame(q, 1, m);
                        if on {
                            hash.update(m);
                            text_bytes += m.len() as u64;
                            tally.text(m);
                        }
                    });
                    if to.frame(room, s, &mut view, ev_none, &mut coded, &mut scratch, &mut fr) {
                        ws_frame(q, 2, &fr);
                        if on {
                            hash.update(&fr);
                            bytes += fr.len() as u64;
                            msgs += 1;
                            tally.frame(&fr);
                        }
                    }
                    if on {
                        tally.write(q.len());
                    }
                    views[k] = view;
                    ph[2] += since(a);
                    let a = now();
                    outs[k].write_all(q).unwrap();
                    q.clear();
                    ph[3] += since(a);
                }
                // (BENCH_SPECS: the spectators' share, counted, sent nowhere)
                for (j, s) in spec_seats[ri].iter().enumerate() {
                    let mut view = std::mem::take(&mut spec_views[ri * nspec + j]);
                    let on = t >= 600;
                    let tally = &mut ws_spec;
                    let mut w = 0usize;
                    let ev_none = to.texts(room, s.pid, &mut view, &mut |m| {
                        w += m.len() + if m.len() < 126 { 2 } else { 4 };
                        if on {
                            tally.text(m);
                        }
                    });
                    if to.frame(room, s, &mut view, ev_none, &mut coded, &mut scratch, &mut fr) {
                        w += fr.len() + if fr.len() < 126 { 2 } else { 4 };
                        if on {
                            tally.frame(&fr);
                        }
                    }
                    if on {
                        tally.write(w);
                    }
                    spec_views[ri * nspec + j] = view;
                }
                continue;
            }
            let body = Rc::new(room.body.clone());
            let mut memo: Option<*const Vec<u8>> = None;
            for i in 0..people {
                let k = ri * people + i;
                let key = prev[k].as_ref().map(Rc::as_ptr).unwrap_or(std::ptr::null());
                if memo != Some(key) {
                    wire::code_body(prev[k].as_deref().map(|v| v.as_slice()), &body, wire::Mode { field: true, age: false, w5: false, w6: false, w7: false }, &mut coded, &mut scratch);
                    memo = Some(key);
                }
                fr.clear();
                wire::snap_frame(&mut fr, &coded, prev[k].as_deref().map(|v| v.as_slice()), room.tick, 0);
                out.clear();
                ws_frame(&mut out, 2, &fr);
                outs[k].write_all(&out).unwrap();
                if t >= 600 {
                    hash.update(&fr);
                    bytes += fr.len() as u64;
                    msgs += 1;
                }
                prev[k] = Some(body.clone());
            }
        }
        let d = thread_cpu_ms() - c0;
        if t >= 600 {
            ticks.push(d);
            c_all += d;
            if phases_to.is_some() {
                phase_rows.push([t as f64, d, ph[0], ph[1], ph[2], ph[3]]);
            }
        }
    }
    for r in &rooms {
        end_hash(r, &mut hash);
    }
    drop(outs);
    let _ = reader.join();
    if let Some(f) = &phases_to {
        let body: String = phase_rows.iter().map(|r| format!("{} {:.4} {:.4} {:.4} {:.4} {:.4}\n", r[0], r[1], r[2], r[3], r[4], r[5])).collect();
        std::fs::write(f, body).expect("BENCH_PHASES");
    }
    ticks.sort_by(|a, b| a.partial_cmp(b).unwrap());
    let q = |p: f64| ticks[((ticks.len() - 1) as f64 * p) as usize];
    let mut ru = [0i64; 18];
    unsafe { getrusage(0, &mut ru) };
    let rss = ru[4] as f64 / if cfg!(target_os = "macos") { 1048576.0 } else { 1024.0 };
    let np = n as f64;
    // (BENCH_FULL's own fields: the texts' bytes a person a second, the brain in process; with the heap-count feature,
    // allocations per room-tick)
    #[allow(unused_mut)]
    let mut extra = if full { format!(",\"full\":1,\"brainRs\":{},\"rosterMsMax\":{roster_ms:.3},\"rosterMsOthers\":{roster_rest:.3},\"textBytesPerPlayerSec\":{}", locals.iter().filter(|w| w.is_some()).count(), (text_bytes as f64 / np / secs as f64).round()) } else { String::new() };
    #[cfg(feature = "heap-count")]
    extra.push_str(&format!(",\"allocsPerRoomTick\":{:.1}", (crate::heapcount::allocs() - allocs0) as f64 / (secs as f64 * 60.0) / nrooms as f64));
    for (k, m) in &ws.longest {
        warn_line!("longest {k} ({} bytes): {}", m.len(), &m[..m.len().min(1500)]);
    }
    if let Some((f, g)) = game.take() {
        std::fs::write(f, g).expect("BENCH_GAME");
    }
    if wstat {
        let per = |x: f64| (x / np / secs as f64 * 10.0).round() / 10.0;
        let st = scratch.stat.as_deref().copied().unwrap_or([0; wire::st::N]);
        let coded = st[wire::st::CODED].max(1) as f64;
        // (the coded parts' bytes a coding, times this person's frames: every seat codes on the same base but after a
        // key frame, so the parts are a person's share)
        let fpp = ws.frames as f64;
        let parts: Vec<String> = wire::st::NAMES.iter().enumerate().map(|(i, nm)| format!("\"{nm}\":{}", if i >= wire::st::BALLS && i != wire::st::REST_RAW { (st[i] as f64 / coded * 100.0).round() / 100.0 } else { per(st[i] as f64 / coded * fpp) })).collect();
        warn_line!("{{\"wirestat\":1,\"people\":{people},\"perPersonSec\":{},\"parts\":{{{}}},\"perCodingCounts\":\"balls, still, restRaw, coded: a coding's mean (coded: total)\",\"codings\":{}{}}}", ws.json(np * secs as f64), parts.join(","), st[wire::st::CODED], if nspec > 0 { format!(",\"spectator\":{}", ws_spec.json((nrooms * nspec) as f64 * secs as f64)) } else { String::new() });
    }
    crate::sendprof::dump_final();
    say!(
        "{{\"scenario\":\"{}\",\"map\":{},\"rooms\":{nrooms},\"people\":{people},\"bots\":{nbots},\"sockets\":\"tcp\",\"secs\":{secs},\"cpuPerRoomTick\":{:.4},\"tick\":{{\"p50\":{:.3},\"p99\":{:.3},\"max\":{:.3}}},\"rssMb\":{:.1},\"bytesPerPlayerSec\":{},\"msgsPerPlayerSec\":{:.1},\"minorGcPerMin\":0,\"hash\":\"{}\"{extra}}}",
        std::env::var("BENCH_SCENARIO").unwrap_or_else(|_| (if orbs { "rust-orbs-up" } else { "rust" }).to_string()),
        js["map"]["id"],
        c_all / ticks.len() as f64 / nrooms as f64,
        q(0.5),
        q(0.99),
        q(1.0),
        rss,
        (bytes as f64 / np / secs as f64).round(),
        msgs as f64 / np / secs as f64,
        &hash.digest().to_string()[..16]
    );
}

#[derive(Default)]
struct WireTally {
    frames: u64,
    frame_bytes: u64,
    texts: std::collections::BTreeMap<String, (u64, u64)>,
    ws_head: u64,
    writes: u64,
    longest: std::collections::BTreeMap<String, String>,
}
impl WireTally {
    fn text(&mut self, m: &[u8]) {
        let k = std::str::from_utf8(m).ok().and_then(|s| s.strip_prefix("{\"t\":\"")).and_then(|s| s.split('"').next()).unwrap_or("?").to_string();
        // (BENCH_WIRESTAT=2: the longest message of each kind, on stderr at the end)
        if std::env::var("BENCH_WIRESTAT").as_deref() == Ok("2") && self.longest.get(&k).map_or(true, |x| x.len() < m.len()) {
            self.longest.insert(k.clone(), String::from_utf8_lossy(m).into_owned());
        }
        let e = self.texts.entry(k).or_default();
        e.0 += 1;
        e.1 += m.len() as u64;
        self.ws_head += if m.len() < 126 { 2 } else { 4 };
    }
    fn frame(&mut self, f: &[u8]) {
        self.frames += 1;
        self.frame_bytes += f.len() as u64;
        self.ws_head += if f.len() < 126 { 2 } else { 4 };
    }
    fn write(&mut self, n: usize) {
        if n > 0 {
            self.writes += 1;
        }
    }
    /// per person a second (`div`: people times seconds)
    fn json(&self, div: f64) -> String {
        let r = |x: u64| (x as f64 / div * 10.0).round() / 10.0;
        let tx: Vec<String> = self.texts.iter().map(|(k, v)| format!("\"{k}\":[{},{}]", r(v.0), r(v.1))).collect();
        let text: u64 = self.texts.values().map(|v| v.1).sum();
        // (TLS 1.3 record 5 + 16 + 1, TCP with timestamps 32 + IPv4 20, a write each)
        let wire = self.frame_bytes + text + self.ws_head + self.writes * 74;
        format!("{{\"framesPerSec\":{},\"frameBytes\":{},\"frameHead11\":{},\"meanFrame\":{:.1},\"texts\":{{{}}},\"textBytes\":{},\"wsHead\":{},\"writesPerSec\":{},\"tlsTcp\":{},\"onWire\":{}}}", r(self.frames), r(self.frame_bytes), r(self.frames * 11), self.frame_bytes as f64 / self.frames.max(1) as f64, tx.join(","), r(text), r(self.ws_head), r(self.writes), r(self.writes * 74), r(wire))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn room() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = Room::from_map(&map, &base, &[1, 2, 1, 2]).expect("map engine");
        for _ in 0..30 {
            room.step();
        }
        room
    }

    #[test]
    fn end_hash_takes_a_player_with_no_ball() {
        let mut r = room();
        let old = |r: &Room| {
            let mut h = sha1_smol::Sha1::new();
            for p in &r.players {
                let b = r.sim.body(p.h);
                h.update(format!("{}:{},{};", p.id, b.px, b.py).as_bytes());
            }
            h.digest().to_string()
        };
        assert!(r.players.iter().all(|p| p.h >= 0), "every player has a ball before anyone watches");
        let mut h = sha1_smol::Sha1::new();
        end_hash(&r, &mut h);
        assert_eq!(h.digest().to_string(), old(&r), "a run whose players all have balls keeps its hash");
        let w = r.add_player("W", None, Some(0)).unwrap();
        r.step();
        let i = r.players.iter().position(|p| p.id == w).unwrap();
        assert!(r.players[i].h < 0, "a watcher has no ball");
        let mut h = sha1_smol::Sha1::new();
        end_hash(&r, &mut h);
        let mut want = sha1_smol::Sha1::new();
        for p in &r.players {
            if p.id == w {
                want.update(format!("{w}:-;").as_bytes());
            } else {
                let b = r.sim.body(p.h);
                want.update(format!("{}:{},{};", p.id, b.px, b.py).as_bytes());
            }
        }
        assert_eq!(h.digest().to_string(), want.digest().to_string());
    }
}
