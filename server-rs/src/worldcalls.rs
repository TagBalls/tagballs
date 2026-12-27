use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// protocol.ts PROTOCOL_VERSION, as the rooms list reports it (a page joins only rooms of its own version)
pub const PROTOCOL_VERSION: u32 = 25;
/// reportPace.ts REPORT_CHECK_MS and REPORT_BEAT_MS (the beat against a World whose answer names none)
pub const REPORT_CHECK_MS: u64 = 2_000;
const REPORT_BEAT_MS: u128 = 8_000;
/// reportPace.ts IDLE_STATE_MS: the maintenance switch asked this often by a process with no rooms (2 s with rooms)
const IDLE_STATE_S: u32 = 30;
/// the box's copy of the saved rotation and of the guest chat setting is read again once this old (or on a new version)
const SETTINGS_MAX_AGE: Duration = Duration::from_secs(30 * 60);
/// a lock older than this is a process that died holding it
const LOCK_STALE: Duration = Duration::from_secs(30);

/// rustRooms.ts RUST_COUNT_PATHS: the writes that count, sent again under their save-once name
/// (and a timed run's save, runs.rs, and a private room's clear for publishing, clears.rs: hostOnce.ts ONCE_PATHS has both)
const COUNTED: [&str; 12] = ["record", "golden", "thumb", "clap", "fun-use", "wait-seat", "staff-action", "mod-call", "test-skip", "scrim-noshow", "run", "clear"];
/// how long a counted write is tried, and how many may wait at once (past it the oldest is dropped)
const RETRY_FOR: Duration = Duration::from_secs(600);
pub const PENDING_MAX: usize = 64;
/// the wait before each try again: 2, 5, 15, 30, then 60 s
fn backoff(tries: u32) -> Duration {
    Duration::from_secs([2, 5, 15, 30, 60][(tries.max(1) as usize - 1).min(4)])
}
/// hostOnce.ts HOST_ONCE_HEADER
const ONCE_HEADER: &str = "x-tb-once";
fn counted(path: &str) -> bool {
    COUNTED.contains(&path.split('?').next().unwrap_or(""))
}

/// what became of one request
#[derive(Debug, PartialEq)]
pub enum Sent {
    /// World answered 2xx (the answer's body; true: a repeat of a name it had saved, x-tb-once: repeat)
    Answer(String, bool),
    /// worth sending again with the same name: refused ({refused, why}), a failed connection, no answer, a 5xx: why
    Again(String),
    /// another answer (a 4xx that isn't a refusal): why
    No(String),
    /// World's refusal marked `"final": true` (rustTest.ts RUST_FINAL_FIELD): it can never land by rule, never sent again
    Final(String),
}

pub struct World {
    tx: Sender<(String, String, Option<String>)>,
    /// counted writes not yet landed or given up (a draining process waits for them)
    pending: Arc<AtomicUsize>,
    /// the maintenance switch's message while it's on
    pub maintenance: Arc<Mutex<Option<String>>>,
    /// answers to asks (ask): the ask's tag and World's answer (None: no answer)
    pub answers: Arc<Mutex<Vec<(String, Option<String>)>>>,
    /// World's saved rotation (publicRoom.ts SavedRotation: lists per key, hidden, removed, weekEnds), asked at the
    /// start and every minute
    pub saved: Arc<Mutex<Option<Value>>>,
    /// the staff's guest chat setting (chatGuard.ts GuestChat: 'full', 'quick' or 'none'): from the report answers (gc),
    /// else the box's copy; asked every 20 s, as host.ts refreshGuestChat does, only against an older World
    pub guest_chat: Arc<Mutex<Option<String>>>,
    /// the rooms open here (net.rs sets it every 2 s): none, and the reads slow down
    pub busy: Arc<AtomicUsize>,
    /// a report answer named a beat (a World that sends gc and rv), and the last rv it named
    pub world_new: Arc<std::sync::atomic::AtomicBool>,
    pub rv: Arc<Mutex<Option<String>>>,
    /// where World is and the host key, for reads (fetch)
    hostport: String,
    key: String,
}

/// one request: the path under /api/__host/, a body to POST (or None: GET); the answer's body
fn call(hostport: &str, key: &str, path: &str, body: Option<&str>) -> Option<String> {
    match send(hostport, key, path, body, None) {
        Sent::Answer(b, _) => Some(b),
        _ => None,
    }
}
/// one request (with its save-once name, a counted write) and what became of it
pub fn send(hostport: &str, key: &str, path: &str, body: Option<&str>, once: Option<&str>) -> Sent {
    let mut s = match std::net::TcpStream::connect(hostport) {
        Ok(s) => s,
        Err(e) => return Sent::Again(format!("no connection: {e}")),
    };
    let once = once.map_or(String::new(), |n| format!("{ONCE_HEADER}: {n}\r\n"));
    let _ = s.set_read_timeout(Some(Duration::from_secs(10)));
    let req = match body {
        // (x-tb-runs: the Worker lets a Rust room reach the rooms list (the report, whose answer carries `update`,
        // `removed` and `maint`), ops minutes, seats and `rotation`; its writes name their room, `?room=`: worker.ts
        // hostCall, rustTest.ts)
        Some(b) => format!("POST /api/__host/{path} HTTP/1.1\r\nHost: {hostport}\r\ncontent-type: application/json\r\nx-tb-host-key: {key}\r\nx-tb-runs: rust\r\n{once}content-length: {}\r\nconnection: close\r\n\r\n{b}", b.len()),
        None => format!("GET /api/__host/{path} HTTP/1.1\r\nHost: {hostport}\r\nx-tb-host-key: {key}\r\nx-tb-runs: rust\r\nconnection: close\r\n\r\n"),
    };
    if let Err(e) = s.write_all(req.as_bytes()) {
        return Sent::Again(format!("send failed: {e}"));
    }
    let mut out = vec![];
    if let Err(e) = s.read_to_end(&mut out) {
        return Sent::Again(format!("no answer: {e}"));
    }
    let Some(end) = out.windows(4).position(|w| w == b"\r\n\r\n") else { return Sent::Again("no answer".into()) };
    let head = String::from_utf8_lossy(&out[..end]).to_string();
    let status = head.split_whitespace().nth(1).unwrap_or("").to_string();
    // (a chunked answer: its chunks joined as bytes, then read as text: a chunk may end inside a character of more than
    // one byte, which a cut of the text there would panic on)
    let raw = &out[end + 4..];
    let body = if head.to_ascii_lowercase().contains("transfer-encoding: chunked") {
        let mut b = vec![];
        let mut rest = raw;
        while let Some(i) = rest.windows(2).position(|w| w == b"\r\n") {
            let Ok(n) = usize::from_str_radix(String::from_utf8_lossy(&rest[..i]).trim(), 16) else { break };
            let r = &rest[i + 2..];
            if n == 0 || r.len() < n {
                break;
            }
            b.extend_from_slice(&r[..n]);
            rest = &r[n..];
            while rest.starts_with(b"\r\n") {
                rest = &rest[2..];
            }
        }
        String::from_utf8_lossy(&b).to_string()
    } else {
        String::from_utf8_lossy(raw).to_string()
    };
    // (World's refusal, rustTest.ts rustRefusal: {refused, why}: nothing saved, so a retry is checked again; with `final`
    // exactly true, never: in a 403 and in golden's 200 {result: null, ...} alike)
    let parsed = serde_json::from_str::<Value>(&body).ok().filter(|v| v.get("refused").is_some());
    let fin = parsed.as_ref().map_or(false, |v| v.get("final") == Some(&Value::Bool(true)));
    let refused = parsed.map(|v| v["why"].as_str().unwrap_or("refused").to_string());
    let repeat = head.lines().any(|l| l.split_once(':').map_or(false, |(k, v)| k.trim().eq_ignore_ascii_case(ONCE_HEADER) && v.trim() == "repeat"));
    match (status.as_bytes().first(), refused) {
        (_, Some(why)) if fin => Sent::Final(why),
        (_, Some(why)) => Sent::Again(format!("refused: {why}")),
        (Some(b'2'), None) => Sent::Answer(body, repeat),
        (Some(b'5'), None) | (None, None) => Sent::Again(format!("answered {status}")),
        _ => Sent::No(format!("answered {status}")),
    }
}

/// one write on its way: its path, body, the answer's tag, whether it counts, when it was first tried, the next try
struct Job {
    path: String,
    body: String,
    tag: Option<String>,
    counted: bool,
    /// its save-once name (a counted write): the path, this process's id, its number
    once: Option<String>,
    first: Instant,
    next: Instant,
    tries: u32,
}

/// The write thread: each write in the order it came, counted ones sent again with their save-once name
fn writes(hp: String, key: String, rx: std::sync::mpsc::Receiver<(String, String, Option<String>)>, ans: Arc<Mutex<Vec<(String, Option<String>)>>>, pending: Arc<AtomicUsize>) {
    let mut waiting: Vec<Job> = vec![];
    // (this process's id in the names: its start and pid, so no two processes or restarts share a name)
    let proc = format!("{:x}{:x}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis()), std::process::id());
    let mut seq = 0u64;
    let done = |j: Job, a: Option<String>| {
        if j.counted {
            pending.fetch_sub(1, Ordering::SeqCst);
        }
        if let Some(tag) = j.tag {
            crate::panics::lock(&ans).push((tag, a));
        }
    };
    loop {
        let wait = waiting.iter().map(|j| j.next).min().map_or(Duration::from_secs(3600), |n| n.saturating_duration_since(Instant::now()));
        let mut due: Vec<Job> = vec![];
        match rx.recv_timeout(wait) {
            Ok((path, body, tag)) => {
                let now = Instant::now();
                let c = counted(&path);
                seq += 1;
                let once = c.then(|| format!("{}.{proc}.{seq}", path.split('?').next().unwrap_or("")));
                due.push(Job { counted: c, once, path, body, tag, first: now, next: now, tries: 0 });
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return,
        }
        let now = Instant::now();
        let mut i = 0;
        while i < waiting.len() {
            if waiting[i].next <= now {
                due.push(waiting.remove(i));
            } else {
                i += 1;
            }
        }
        for mut j in due {
            let name = j.path.split('?').next().unwrap_or("").to_string();
            // (a panic in one call gives that write up, never the thread: panics.rs)
            let sent = crate::panics::catch(|| send(&hp, &key, &j.path, Some(&j.body), j.once.as_deref())).unwrap_or_else(|e| {
                say!("world call {name}: panic: {}", e.msg);
                Sent::No("a panic".into())
            });
            match sent {
                Sent::Answer(a, repeat) => {
                    if j.tries > 0 {
                        say!("world retry: {name} {} landed after {} tries again{}", j.once.as_deref().unwrap_or(""), j.tries, if repeat { " (a repeat: saved once before)" } else { "" });
                    }
                    done(j, Some(a));
                }
                Sent::Again(why) if j.counted && j.first.elapsed() < RETRY_FOR => {
                    j.tries += 1;
                    let d = backoff(j.tries);
                    say!("world retry: {name} {} try {} in {} s ({why})", j.once.as_deref().unwrap_or(""), j.tries + 1, d.as_secs());
                    j.next = Instant::now() + d;
                    if waiting.len() >= PENDING_MAX {
                        let old = waiting.remove(0);
                        say!("world retry: {} dropped, {PENDING_MAX} already waiting", old.path.split('?').next().unwrap_or(""));
                        done(old, None);
                    }
                    waiting.push(j);
                }
                // (a final refusal: dropped at once, the room told as for any write given up; no retry, nothing held)
                Sent::Final(why) => {
                    if j.counted {
                        say!("world retry: {name} {} not retried (final: {why})", j.once.as_deref().unwrap_or(""));
                    }
                    done(j, None);
                }
                Sent::Again(why) | Sent::No(why) => {
                    if j.counted {
                        if name == "record" { say!("could not save game ({why})") } else { say!("could not send {name} ({why})") }
                    }
                    done(j, None);
                }
            }
        }
    }
}

/// worker.ts rotationRead's version: FNV-1a over the body's UTF-16 units, base 36
pub fn rot_ver(body: &str) -> String {
    let mut h: u32 = 0x811c9dc5;
    for c in body.encode_utf16() {
        h = (h ^ c as u32).wrapping_mul(0x01000193);
    }
    let (mut n, mut out) = (h as u64, vec![]);
    loop {
        out.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(n % 36) as usize]);
        n /= 36;
        if n == 0 {
            break;
        }
    }
    out.reverse();
    String::from_utf8(out).unwrap_or_default()
}

/// One setting World gives every room alike (the saved rotation, the guest chat setting), kept once per box: a file in
/// `dir` ($STATE_DIRECTORY) holding {at, ver, body}, read by every Rust process there, written by the one that takes
/// the lock (`<name>.lock`, made new; one older than LOCK_STALE is taken over) after reading World. No dir: this
/// process's own copy, the same ages.
pub struct BoxCopy {
    name: &'static str,
    dir: Option<std::path::PathBuf>,
    /// the copy this process has: when it was read from World (ms since the epoch), its version, its body
    pub have: Option<(u128, String, String)>,
}
fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis())
}
impl BoxCopy {
    pub fn new(name: &'static str, dir: Option<std::path::PathBuf>) -> BoxCopy {
        BoxCopy { name, dir, have: None }
    }
    fn file(&self) -> Option<std::path::PathBuf> {
        self.dir.as_ref().map(|d| d.join(format!("world-{}.json", self.name)))
    }
    /// the box's file, when it's newer than what this process has
    fn load(&mut self) {
        let Some(f) = self.file() else { return };
        let Some(v) = std::fs::read_to_string(&f).ok().and_then(|t| serde_json::from_str::<Value>(&t).ok()) else { return };
        let (Some(at), Some(ver), Some(body)) = (v["at"].as_u64(), v["ver"].as_str(), v["body"].as_str()) else { return };
        // (newer, or another version written the same millisecond)
        if self.have.as_ref().map_or(true, |h| (at as u128) > h.0 || ((at as u128) == h.0 && ver != h.1)) {
            self.have = Some((at as u128, ver.to_string(), body.to_string()));
        }
    }
    /// is the copy due a read from World: none, `age` old, or not the version World names (`want`)
    fn due(&self, want: Option<&str>, age: Duration) -> bool {
        match &self.have {
            None => true,
            Some((at, ver, _)) => now_ms().saturating_sub(*at) >= age.as_millis() || want.map_or(false, |w| w != ver),
        }
    }
    /// the copy, read from World (`read`) once due (`age`: SETTINGS_MAX_AGE, shorter against an older World), through
    /// the box's lock; true when it changed
    pub fn refresh(&mut self, want: Option<&str>, age: Duration, read: impl FnOnce() -> Option<String>, ver_of: impl Fn(&str) -> String) -> bool {
        let before = self.have.as_ref().map(|h| (h.0, h.1.clone()));
        self.load();
        if self.due(want, age) {
            let lock = self.dir.as_ref().map(|d| d.join(format!("world-{}.lock", self.name)));
            let mut held = lock.is_none();
            if let Some(l) = &lock {
                if std::fs::metadata(l).ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).map_or(false, |e| e > LOCK_STALE) {
                    let _ = std::fs::remove_file(l);
                }
                held = std::fs::OpenOptions::new().write(true).create_new(true).open(l).is_ok();
            }
            // (another process of the box is reading it: its file comes next round)
            if held {
                if let Some(body) = read() {
                    let ver = ver_of(&body);
                    let at = now_ms();
                    if let Some(f) = self.file() {
                        let tmp = f.with_extension(format!("tmp{}", std::process::id()));
                        if std::fs::write(&tmp, json!({ "at": at as u64, "ver": ver, "body": body }).to_string()).is_ok() {
                            let _ = std::fs::rename(&tmp, &f);
                        }
                    }
                    self.have = Some((at, ver, body));
                }
                if let Some(l) = &lock {
                    let _ = std::fs::remove_file(l);
                }
            }
        }
        self.have.as_ref().map(|h| (h.0, h.1.clone())) != before
    }
}

impl World {
    /// WORLD_URL (http://host:port); None without it
    pub fn start(key: String, known: std::collections::HashSet<String>) -> Option<World> {
        let url = std::env::var("WORLD_URL").ok()?;
        let hostport = url.strip_prefix("http://")?.trim_end_matches('/').to_string();
        let (tx, rx) = channel::<(String, String, Option<String>)>();
        let maintenance = Arc::new(Mutex::new(None));
        let answers = Arc::new(Mutex::new(vec![]));
        let pending = Arc::new(AtomicUsize::new(0));
        let (hp, k, ans, pd) = (hostport.clone(), key.clone(), answers.clone(), pending.clone());
        let (hp_read, key_read) = (hostport.clone(), key.clone());
        std::thread::spawn(move || writes(hp, k, rx, ans, pd));
        let m = maintenance.clone();
        let saved = Arc::new(Mutex::new(None));
        let sv = saved.clone();
        let guest_chat = Arc::new(Mutex::new(None));
        let gc = guest_chat.clone();
        let busy = Arc::new(AtomicUsize::new(0));
        let world_new = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let rv: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let (busy_t, new_t, rv_t) = (busy.clone(), world_new.clone(), rv.clone());
        std::thread::spawn(move || {
            let mut k = 0u32;
            let mut defs = serde_json::json!({});
            // (the box's shared copies: systemd's StateDirectory, its first path)
            let dir = std::env::var("STATE_DIRECTORY").ok().and_then(|d| d.split(':').next().map(std::path::PathBuf::from)).filter(|d| d.is_dir());
            let mut rot = BoxCopy::new("rotation", dir.clone());
            let mut gcc = BoxCopy::new("guest-chat", dir);
            loop {
                // (a panic in one round of asks is that round's, never the thread's: panics.rs)
                if let Err(e) = crate::panics::catch(|| {
                    let rooms = busy_t.load(Ordering::SeqCst);
                    // (an older World: no beat in its answers, so a process with rooms asks as before)
                    let old = rooms > 0 && !new_t.load(Ordering::SeqCst);
                    // (worker.ts hostState: { maintenance, msg }; every 2 s with rooms, every IDLE_STATE_S without)
                    if rooms > 0 || k % IDLE_STATE_S == 0 {
                        if let Some(s) = call(&hostport, &key, "state", None).and_then(|b| serde_json::from_str::<Value>(&b).ok()) {
                            *crate::panics::lock(&m) = if s["maintenance"].as_bool() == Some(true) { Some(s["msg"].as_str().unwrap_or("TagBalls is down for maintenance. Back soon.").to_string()) } else { None };
                        }
                    }
                    // (the saved rotation: the box's copy, read from World on a new version, at SETTINGS_MAX_AGE, or every
                    // minute against an older World)
                    let want = crate::panics::lock(&rv_t).clone();
                    let changed = rot.refresh(want.as_deref(), if old { Duration::from_secs(60) } else { SETTINGS_MAX_AGE }, || call(&hostport, &key, "rotation", None), rot_ver);
                    if changed || crate::panics::lock(&sv).is_none() {
                        if let Some(mut r) = rot.have.as_ref().and_then(|h| serde_json::from_str::<Value>(&h.2).ok()).filter(|v| v.is_object()) {
                            // (the published maps it names, publicRoom.ts: `mapdefs?ids=` for the ones not loaded yet, kept
                            // across reads as weekTurn keeps them; one World doesn't give drops out)
                            let keys: Vec<&str> = match std::env::var("TB_QUEUE").as_deref().unwrap_or("ctf") { "nf" => vec!["nf"], "duel" => vec!["duel"], "ofm" => vec!["ofm"], "gravity" => vec!["gravity"], "egg6" => vec!["egg6"], "egg" => vec!["egg"], "knock" => vec!["knock"], "boost" => vec!["boost"], "mini" => vec!["mini"], _ => vec!["ctf", "nf"] };
                            let missing = crate::room::rotations::wanted(&r, &keys, &|id| known.contains(id) || defs.get(id).is_some());
                            if !missing.is_empty() {
                                let ids: Vec<String> = missing.iter().take(200).map(|id| id.chars().map(|c| if c.is_ascii_alphanumeric() || "-_.~".contains(c) { c.to_string() } else { c.to_string().bytes().map(|b| format!("%{b:02X}")).collect() }).collect()).collect();
                                if let Some(got) = call(&hostport, &key, &format!("mapdefs?ids={}", ids.join("%2C")), None).and_then(|b| serde_json::from_str::<Value>(&b).ok()) {
                                    if let Some(m) = got["maps"].as_object() {
                                        for (id, d) in m {
                                            defs[id] = d.clone();
                                        }
                                    }
                                }
                            }
                            r["mapdefs"] = defs.clone();
                            *crate::panics::lock(&sv) = Some(r);
                        }
                    }
                    // (the guest chat setting: from the report answers on a newer World; else the box's copy, read every
                    // 20 s against an older World, at SETTINGS_MAX_AGE with no rooms; anything but quick or none is full, no
                    // answer keeps the last)
                    if !(rooms > 0 && !old) {
                        if gcc.refresh(None, if old { Duration::from_secs(20) } else { SETTINGS_MAX_AGE }, || call(&hostport, &key, "guest-chat", None), |b| b.to_string()) || crate::panics::lock(&gc).is_none() {
                            if let Some(v) = gcc.have.as_ref().and_then(|h| serde_json::from_str::<Value>(&h.2).ok()) {
                                let m = v["mode"].as_str().filter(|m| matches!(*m, "full" | "quick" | "none")).unwrap_or("full");
                                *crate::panics::lock(&gc) = Some(m.to_string());
                            }
                        }
                    }
                }) {
                    say!("world state: panic: {}", e.msg);
                }
                k += 1;
                std::thread::sleep(Duration::from_secs(2));
            }
        });
        Some(World { tx, pending, maintenance, answers, saved, guest_chat, busy, world_new, rv, hostport: hp_read, key: key_read })
    }
    pub fn post(&self, path: &str, body: String) {
        self.queue(path, body, None);
    }
    /// a report's answer (reportPace.ts ReportAnswer): a beat means a newer World, whose gc is the guest chat setting
    /// and whose rv the saved rotation's version (the state thread reads the rotation when it differs from its copy)
    pub fn note_answer(&self, v: &Value) {
        // (each answer says it: a World rolled back to an older build sends no beat, and the process asks as before)
        let new = v.get("beat").and_then(|b| b.as_u64()).is_some();
        self.world_new.store(new, Ordering::SeqCst);
        if !new {
            return;
        }
        if let Some(m) = v["gc"].as_str() {
            let m = if matches!(m, "full" | "quick" | "none") { m } else { "full" };
            *crate::panics::lock(&self.guest_chat) = Some(m.to_string());
        }
        if let Some(r) = v["rv"].as_str().filter(|r| !r.is_empty() && r.len() <= 16) {
            *crate::panics::lock(&self.rv) = Some(r.to_string());
        }
    }
    /// a call whose answer the server reads back by its tag (answers)
    pub fn ask(&self, path: &str, body: String, tag: String) {
        self.queue(path, body, Some(tag));
    }
    /// a read whose answer the server reads back by its tag (a GET, as roomHost.ts call(path)): a custom game's setup
    /// (`config/<code>`) and a map by id (`map/<id>`); on a thread of its own, never behind the writes
    pub fn fetch(&self, path: &str, tag: String) {
        let (hp, key, ans, path) = (self.hostport.clone(), self.key.clone(), self.answers.clone(), path.to_string());
        std::thread::spawn(move || {
            let a = call(&hp, &key, &path, None);
            crate::panics::lock(&ans).push((tag, a));
        });
    }
    fn queue(&self, path: &str, body: String, tag: Option<String>) {
        let path = &with_test_mark(path);
        if counted(path) {
            self.pending.fetch_add(1, Ordering::SeqCst);
        }
        let _ = self.tx.send((path.to_string(), body, tag));
    }
    /// counted writes not yet landed or given up
    pub fn pending(&self) -> usize {
        self.pending.load(Ordering::SeqCst)
    }
}

/// gamesWho.ts WHO_MAX
const WHO_MAX: usize = 40;
/// reportPace.ts ReportPace: a report goes when it changed, or every REPORT_BEAT_MS
#[derive(Default)]
pub struct Pace {
    last: String,
    at: Option<std::time::Instant>,
    /// the beat World's answer named (2 to 30 s, reportPace.ts answerBeat), else REPORT_BEAT_MS
    beat: Option<u128>,
}
impl Pace {
    pub fn due(&mut self, body: &str) -> bool {
        if body == self.last && self.at.map_or(false, |a| a.elapsed().as_millis() < self.beat.unwrap_or(REPORT_BEAT_MS)) {
            return false;
        }
        self.last = body.to_string();
        self.at = Some(std::time::Instant::now());
        true
    }
    /// the beat a report answer names (reportPace.ts answerBeat: 2 to 30 s), none keeps the one it has
    pub fn set_beat(&mut self, v: &Value) {
        if let Some(b) = v.get("beat").and_then(|b| b.as_u64()).filter(|b| (REPORT_CHECK_MS..=30_000).contains(b)) {
            self.beat = Some(b as u128);
        }
    }
    /// World didn't take it: the next one goes whatever it says
    pub fn failed(&mut self) {
        self.last.clear();
        self.at = None;
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl crate::room::Room {
    /// gamesWho.ts whoOf: who is in the game for the Games list's hover card, each player in the room's order (people,
    /// spectators and bots), at most WHO_MAX: the name as shown, team, account, flair, a bot
    /// and its level as players see it (the players list's botLevel)
    pub fn who_json(&self) -> Value {
        Value::Array(self.players.iter().take(WHO_MAX).map(|p| {
            let mut v = json!({ "n": p.name, "t": p.team });
            if let (Some(u), None) = (p.ext.user_id, &p.bot) {
                v["u"] = json!(u);
            }
            if let Some(f) = p.ext.flair.as_str().filter(|f| !f.is_empty()) {
                v["f"] = json!(f);
            }
            if let Some(l) = &p.bot {
                v["b"] = json!(1);
                v["l"] = json!(self.shown_bot_level(l));
            }
            v
        }).collect())
    }
    /// host.ts summarize for this room (a public CTF room on a box), and roomHost.ts's report around it
    pub fn report_json(&self, id: &str, host: &str, port: u16, region: &str, queue: &str, now_ms: f64) -> Value {
        // (spare balls are nobody: spares.rs)
        let humans: Vec<&crate::room::Player> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare).collect();
        let mut people: Vec<&&crate::room::Player> = humans.iter().collect();
        people.sort_by_key(|p| if p.team == 0 { 9 } else { p.team });
        let map = self.map_def();
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
        // (the mode it plays now and its home mode, as lines: shared/maps homeModeOf and Room.homeMode. A one-flag map
        // plays in capture the flag's line (lineOf: nf is ctf), so the Games list shows "now:" only on a detour; a
        // room off the home-mode lines has no home mode; an Any line's is its first game's)
        let line_of = |m: &str| if m == "nf" { "ctf".to_string() } else { m.to_string() };
        // (shared/maps playModeOf: a Boostball arena's mode is 'boost')
        let mode_now = if crate::room::boostball::bb_map(map) { "boost".to_string() } else { line_of(map["mode"].as_str().unwrap_or("")) };
        let home_mode = if !self.next.mix_line { None } else if queue == "any" { Some(self.next.home_at.clone().unwrap_or_else(|| mode_now.clone())) } else { Some(line_of(queue)) };
        let mut summary = json!({
            "id": id, "name": id, "custom": false, "code": null, "map": map["name"], "mapId": map["id"], "mode": map["mode"], "phase": phase,
            "humans": self.seats_taken(), "bots": self.players.iter().filter(|p| p.bot.is_some()).count(), "teamSize": self.team_size(),
            "score": self.score, "region": region, "v": PROTOCOL_VERSION, "queue": queue, "locked": false, "modeNow": mode_now, "runsOn": "rust", "plus": false,
            "people": people.iter().take(24).map(|p| { let mut v = json!({ "name": p.name, "team": p.team }); if let Some(a) = &p.ext.account { v["user"] = json!(a); } if p.ext.plus { v["plus"] = json!(true); } v }).collect::<Vec<_>>(),
        });
        if let Some(h) = home_mode {
            summary["homeMode"] = json!(h);
        }
        // (someone chose this region: gathering leaves the room where it is, merge.ts)
        if self.next.region_pinned {
            summary["pinned"] = json!(true);
        }
        // (people on teams plus ranked seats held for someone: seatsTaken; a ranked game on locks its seats)
        if self.ranked_live() {
            summary["rankedLock"] = json!(true);
        }
        // (every spectator place taken: the Games list's Spectate off, spectators.rs)
        if self.spectators_full() {
            summary["specFull"] = json!(true);
        }
        if self.phase_ends > self.tick {
            summary["ends"] = json!(crate::room::js_round((now_ms + crate::room::js_round((self.phase_ends - self.tick) as f64 / 60.0 * 1000.0)) / 1000.0) * 1000.0);
        }
        let users: Vec<i64> = { let mut u: Vec<i64> = humans.iter().filter_map(|p| p.ext.user_id).collect(); u.dedup(); u };
        let guests: Vec<&&crate::room::Player> = humans.iter().filter(|p| p.ext.user_id.is_none()).collect();
        json!({
            "id": id, "host": host, "port": port, "summary": summary, "listed": !humans.is_empty(), "users": users, "guests": guests.len(),
            "gids": guests.iter().filter_map(|p| p.ext.gid.clone()).collect::<Vec<_>>(),
            "people": humans.iter().take(64).map(|p| { let mut v = json!({}); if let Some(u) = p.ext.user_id { v["u"] = json!(u); } else if let Some(g) = &p.ext.gid { v["g"] = json!(g); } if p.team == 0 { v["spec"] = json!(true); } v }).collect::<Vec<_>>(),
            "who": self.who_json(),
        })
    }
}

/// protocol.ts levelForXp: the degree an account's XP has reached (100n + 4n^2 + 0.54n^2.5 each, up to 360)
pub fn level_for_xp(xp: f64) -> u32 {
    let need = |n: u32| -> f64 { let n = n as f64; crate::room::js_round(100.0 * n + 4.0 * n * n + 0.54 * n.powf(2.5)) };
    let mut n = 0;
    while n < 360 && need(n + 1) <= xp {
        n += 1;
    }
    n
}

/// test rooms (keys ahead, tick rate: made from World's setup that said so, net.rs): every post naming one carries
/// `test=1`, so World keeps nothing durable from it even once its own rows for the code are gone
///. At most TEST_ROOMS_MAX
/// codes, the oldest dropped first (World's own record of the code still holds then).
static TEST_ROOMS: Mutex<Vec<String>> = Mutex::new(Vec::new());
const TEST_ROOMS_MAX: usize = 4096;
pub fn mark_test_room(name: &str) {
    let mut v = crate::panics::lock(&TEST_ROOMS);
    if !v.iter().any(|x| x == name) {
        if v.len() >= TEST_ROOMS_MAX {
            v.remove(0);
        }
        v.push(name.to_string());
    }
}
/// a post's path with `&test=1` added when its `room=` names a marked test room (else as it was)
pub fn with_test_mark(path: &str) -> String {
    let room = path.split_once('?').and_then(|(_, q)| q.split('&').find_map(|kv| kv.strip_prefix("room=")));
    match room {
        Some(r) if !r.is_empty() && crate::panics::lock(&TEST_ROOMS).iter().any(|x| x == r) => format!("{path}&test=1"),
        _ => path.to_string(),
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn test_room_posts_carry_the_mark() {
        super::mark_test_room("kq7x2b");
        assert_eq!(super::with_test_mark("record?room=kq7x2b"), "record?room=kq7x2b&test=1");
        assert_eq!(super::with_test_mark("clap?room=kq7x2b"), "clap?room=kq7x2b&test=1");
        assert_eq!(super::with_test_mark("replay?room=kq7x2b&key=ab"), "replay?room=kq7x2b&key=ab&test=1");
        assert_eq!(super::with_test_mark("record?room=kq7x2"), "record?room=kq7x2");
        assert_eq!(super::with_test_mark("record?room=other"), "record?room=other");
        assert_eq!(super::with_test_mark("rotation"), "rotation");
        assert_eq!(super::with_test_mark("record?room="), "record?room=");
    }
    use super::*;
    /// one answer from a stand-in on a local port, as `send` reads it
    fn answer(status: &str, body: &str) -> Sent {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let hp = l.local_addr().unwrap().to_string();
        let (st, b) = (status.to_string(), body.to_string());
        let t = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = std::io::Read::read(&mut c, &mut buf);
            let _ = std::io::Write::write_all(&mut c, format!("HTTP/1.1 {st}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{b}", b.len()).as_bytes());
        });
        let r = send(&hp, "k", "record?room=x", Some("{}"), Some("record.test.1"));
        t.join().unwrap();
        r
    }
    #[test]
    fn final_refusals() {
        // (rust-world-12: `final` exactly true, in a 403 and in golden's 200; anything else keeps the schedule)
        assert_eq!(answer("403 Forbidden", r#"{"refused":"record","why":"unrated","final":true}"#), Sent::Final("unrated".into()));
        assert_eq!(answer("200 OK", r#"{"result":null,"refused":"golden","why":"unrated","final":true}"#), Sent::Final("unrated".into()));
        assert_eq!(answer("403 Forbidden", r#"{"refused":"record","why":"later"}"#), Sent::Again("refused: later".into()));
        assert_eq!(answer("403 Forbidden", r#"{"refused":"record","why":"later","final":"true"}"#), Sent::Again("refused: later".into()));
        assert_eq!(answer("403 Forbidden", r#"{"refused":"record","why":"later","final":false}"#), Sent::Again("refused: later".into()));
        assert_eq!(answer("200 OK", r#"{"ok":true,"final":true}"#), Sent::Answer(r#"{"ok":true,"final":true}"#.into(), false));
    }
    /// a chunked answer whose chunk ends inside a character of more than one byte: joined whole, no panic (it cut the
    /// text there before)
    #[test]
    fn chunk_inside_a_character() {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let hp = l.local_addr().unwrap().to_string();
        let t = std::thread::spawn(move || {
            let (mut c, _) = l.accept().unwrap();
            let mut buf = [0u8; 4096];
            let _ = std::io::Read::read(&mut c, &mut buf);
            let body = r#"{"name":"Café ☕"}"#.as_bytes();
            let cut = body.iter().position(|b| *b == 0xe2).unwrap() + 1;
            let mut out = b"HTTP/1.1 200 OK\r\ntransfer-encoding: chunked\r\nconnection: close\r\n\r\n".to_vec();
            for part in [&body[..cut], &body[cut..]] {
                out.extend_from_slice(format!("{:x}\r\n", part.len()).as_bytes());
                out.extend_from_slice(part);
                out.extend_from_slice(b"\r\n");
            }
            out.extend_from_slice(b"0\r\n\r\n");
            let _ = std::io::Write::write_all(&mut c, &out);
        });
        let r = send(&hp, "k", "state", None, None);
        t.join().unwrap();
        assert_eq!(r, Sent::Answer(r#"{"name":"Café ☕"}"#.into(), false));
    }

    /// worker.ts rotationRead's version: the same vector as scripts/world-requests-test.ts
    #[test]
    fn rot_ver_is_worlds() {
        assert_eq!(rot_ver(r#"{"a":"é"}"#), "t55zv");
    }
    /// the box's copy: read from World once, then the file for every other process of the box; again on a new version
    /// or once SETTINGS_MAX_AGE old; no folder, each its own
    #[test]
    fn box_copy() {
        let dir = std::env::temp_dir().join(format!("tb-boxcopy-{}-{}", std::process::id(), now_ms()));
        std::fs::create_dir_all(&dir).unwrap();
        let reads = std::cell::Cell::new(0);
        let read = || {
            reads.set(reads.get() + 1);
            Some(format!("{{\"n\":{}}}", reads.get()))
        };
        let mut a = BoxCopy::new("rotation", Some(dir.clone()));
        let mut b = BoxCopy::new("rotation", Some(dir.clone()));
        assert!(a.refresh(None, SETTINGS_MAX_AGE, read, rot_ver));
        assert!(b.refresh(None, SETTINGS_MAX_AGE, read, rot_ver));
        assert_eq!(reads.get(), 1, "the second process takes the box's file");
        assert_eq!(b.have.as_ref().unwrap().2, r#"{"n":1}"#);
        assert!(!a.refresh(None, SETTINGS_MAX_AGE, read, rot_ver));
        let v1 = a.have.as_ref().unwrap().1.clone();
        assert!(!a.refresh(Some(&v1), SETTINGS_MAX_AGE, read, rot_ver));
        assert_eq!(reads.get(), 1, "the version World names is the one it has");
        assert!(b.refresh(Some("other"), SETTINGS_MAX_AGE, read, rot_ver));
        assert_eq!(reads.get(), 2, "a new version: read again");
        assert!(a.refresh(None, SETTINGS_MAX_AGE, read, rot_ver));
        assert_eq!((reads.get(), a.have.as_ref().unwrap().2.as_str()), (2, r#"{"n":2}"#), "and the box's other process takes it");
        a.refresh(None, Duration::from_secs(0), read, rot_ver);
        assert_eq!(reads.get(), 3, "too old: read again");
        // (a lock left by a process that died: taken over once LOCK_STALE old; a fresh one waits)
        std::fs::write(dir.join("world-rotation.lock"), "").unwrap();
        a.refresh(None, Duration::from_secs(0), read, rot_ver);
        assert_eq!(reads.get(), 3, "another process holds the lock");
        let mut c = BoxCopy::new("guest-chat", None);
        c.refresh(None, SETTINGS_MAX_AGE, read, |x| x.to_string());
        assert_eq!(reads.get(), 4, "no folder: its own copy");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
