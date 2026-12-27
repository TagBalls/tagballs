use crate::room::{Room, PHASE_COUNTDOWN, PHASE_OVERTIME, PHASE_PLAYING, PHASE_WARMUP};
use crate::session::{Sent, TickOut};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError, SyncSender, TrySendError};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// shared/replayFrame.ts REPLAY_FORMAT (and RV_FULL): the format written, all the flags and the extras
pub const FORMAT: u16 = 2;
const R_FRAME: u8 = 1;
const R_MSG: u8 = 2;
const QP: f64 = 256.0;
const QV: f64 = 64.0;
const RK_MORE: u8 = 0x40;
/// replayFrame.ts FRAME_WORK: a frame's cost to the viewer's decode cap, besides one a ball
const FRAME_WORK: u64 = 2;
/// recorder.ts FRAME_TICKS (30 frames a second) and TAIL (the last cap's celebration after the end)
pub const FRAME_TICKS: u32 = 2;
pub const TAIL: u32 = 90;
/// replaysAllLive.ts GAME_REPLAY_MIN_TICKS: shorter games aren't kept
pub const MIN_TICKS: u64 = 30 * 60;
/// the caps (see the top): replayFrame.ts RAW_MAX 24,000,000, WORK_MAX and EXTRAS_MAX 1,500,000;
/// replaysAllLive.ts GAME_REPLAY_MAX_BYTES 12,000,000 (the header is at most 20,000 bytes: replayShares.ts checkReplay)
pub const RAW_CAP: usize = 20_000_000;
pub const WORK_CAP: u64 = 1_400_000;
pub const EXTRAS_CAP: u64 = 1_400_000;
pub const GZ_CAP: usize = 11_000_000;
/// replayLimits.ts MSG_BYTES_MAX and INIT_BYTES_MAX (mapLimits.ts MAP_BYTES_LIMIT + 1,000,000): a message past it would
/// make the viewer refuse the whole file, so it is left out (an init past it: the game isn't recorded)
const MSG_BYTES_MAX: usize = 1_000_000;
const INIT_BYTES_MAX: usize = 3_000_000;
/// raw bytes a room holds before handing them to the recorder thread
pub const CHUNK: usize = 64 * 1024;
/// the recorder thread's queue (chunks of every room) and the upload thread's (finished files)
const QUEUE: usize = 64;
const UPLOADS: usize = 8;
/// the wait before the one retry of an upload
pub const RETRY_WAIT: Duration = Duration::from_secs(5);
/// a game the recorder thread heard nothing of this long is dropped (its room went without a word)
const IDLE_DROP: Duration = Duration::from_secs(30 * 60);
/// shared/protocol.ts snapshot layout (snapdec.rs has the same)
const SNAP_HEADER: usize = 11;
const SNAP_BALL: usize = 23;
const BF_AIR: u32 = 128;
const BK_EXT: u8 = 0x40;
const BK_PIECE: u8 = 0x20;
const PIECE_GP: u8 = 0x80;
const AB_MARK: u8 = 0xab;
const XK_MARK: u8 = 0xb7;
const SLOW_MARK: u8 = 0xb3;
const HEAVY_MARK: u8 = 0xb4;
const SR_MARK: u8 = 0xba;
const CANNON_MARK: u8 = 0xb6;
/// shared/shapes.ts SNAP_SHAPE_MARK
const SHAPE_MARK: u8 = 0xbd;

/// replayFrame.ts BALL_EXTRAS, in mask order
const X_DCD: usize = 0;
const X_STUN: usize = 1;
const X_OILY: usize = 2;
const X_FROZEN: usize = 3;
const X_OILC: usize = 4;
const X_LOCK: usize = 5;
const X_SLOW: usize = 6;
const X_SLH: usize = 7;
const X_HVY: usize = 8;
const X_HVO: usize = 9;
const X_SR: usize = 10;
const X_GP: usize = 11;
const X_LAYER: usize = 12;
const X_XK: usize = 13;
const X_CAN: usize = 14;
const X_AIM: usize = 15;
const X_CHG: usize = 16;
const X_CIN: usize = 17;
const X_CREST: usize = 18;
const X_CFROM: usize = 19;
const X_CTURN: usize = 20;
const X_CK0: usize = 21;
const EXTRAS: usize = 22;

/// counts since the start (tests and the log): files sent, uploads given up, games dropped, files cut at a cap
pub static SENT: AtomicU64 = AtomicU64::new(0);
pub static FAILED: AtomicU64 = AtomicU64::new(0);
pub static DROPPED: AtomicU64 = AtomicU64::new(0);
pub static CUT: AtomicU64 = AtomicU64::new(0);

/// JavaScript's Math.round (ties toward +infinity), exact for every value below 2^52
fn js_round(v: f64) -> i64 {
    let f = v.floor();
    (if v - f >= 0.5 { f + 1.0 } else { f }) as i64
}

/* ---------- a snapshot body's balls (protocol.ts decodeSnapshot, shapes.ts shapeOntoBalls) ---------- */

/// a ball as decodeSnapshot gives it, only what a frame keeps: the extras by BALL_EXTRAS index (0: absent), and the
/// ball shape's angle (shapeOntoBalls: `sh`, `a`)
#[derive(Clone, Default)]
struct Ball {
    id: u8,
    flags: u32,
    keys: u8,
    x: f32,
    y: f32,
    vx: f32,
    vy: f32,
    z: f32,
    vz: f32,
    ex: [i64; EXTRAS],
    sh: u8,
    a: Option<f64>,
}

fn f32_at(b: &[u8], o: usize) -> f32 {
    f32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}
fn u16_at(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

/// decodeSnapshot's balls with their tagged blocks, and the shape block onto them, into `out`; the body's tick. None for a
/// body that isn't a snapshot or ends inside a ball's record (decodeSnapshot throws there: the page records no frame)
fn read_balls(b: &[u8], out: &mut Vec<Ball>) -> Option<u32> {
    out.clear();
    if b.len() < SNAP_HEADER || b[0] != 2 {
        return None;
    }
    let tick = u32::from_le_bytes([b[1], b[2], b[3], b[4]]);
    let n = b[9] as usize;
    let mut o = SNAP_HEADER;
    for _ in 0..n {
        if o + SNAP_BALL > b.len() {
            return None;
        }
        let mut s = Ball { id: b[o], flags: b[o + 1] as u32, x: f32_at(b, o + 2), y: f32_at(b, o + 6), vx: f32_at(b, o + 10), vy: f32_at(b, o + 14), keys: b[o + 18], ..Default::default() };
        o += SNAP_BALL;
        if s.flags & BF_AIR != 0 {
            if o + 8 > b.len() {
                return None;
            }
            s.z = f32_at(b, o);
            s.vz = f32_at(b, o + 4);
            o += 8;
        }
        if s.keys & BK_EXT != 0 {
            if o + 7 > b.len() {
                return None;
            }
            s.keys &= !BK_EXT;
            // (getUint32(o) << 8: the fourth byte goes off the top, as JavaScript's 32-bit shift drops it)
            s.flags |= (b[o] as u32 | (b[o + 1] as u32) << 8 | (b[o + 2] as u32) << 16) << 8;
            s.ex[X_FROZEN] = b[o + 3] as i64;
            s.ex[X_STUN] = b[o + 4] as i64;
            let lk = b[o + 5];
            s.ex[X_LOCK] = (lk & 31) as i64;
            s.ex[X_OILC] = (lk >> 6) as i64;
            let dc = b[o + 6];
            s.ex[X_DCD] = (dc & 31) as i64;
            s.ex[X_OILY] = ((dc >> 5) | ((lk >> 5) & 1) << 3) as i64;
            o += 7;
        }
        if s.keys & BK_PIECE != 0 {
            if o + 7 > b.len() {
                return None;
            }
            s.keys &= !BK_PIECE;
            let lb = b[o];
            s.ex[X_LAYER] = (lb & 0x7f) as i64;
            s.ex[X_CAN] = b[o + 1] as i64;
            s.ex[X_AIM] = b[o + 2] as i64;
            s.ex[X_CHG] = b[o + 3] as i64;
            s.ex[X_CIN] = b[o + 4] as i64;
            s.ex[X_CREST] = b[o + 5] as i64;
            s.ex[X_CFROM] = b[o + 6] as i64;
            o += 7;
            if lb & PIECE_GP != 0 {
                if o + 2 > b.len() {
                    return None;
                }
                s.ex[X_GP] = u16_at(b, o) as i64;
                o += 2;
            }
        }
        out.push(s);
    }
    // (the abilities' block: skipped)
    if o + 3 <= b.len() && b[o] == AB_MARK {
        o += 3 + u16_at(b, o + 1) as usize;
    }
    // (the tagged blocks, each read in turn as decodeSnapshot reads them; the shape block's last one counts: tags.get)
    let find = |out: &[Ball], id: u8| out.iter().position(|x| x.id == id);
    let mut shape: Option<(usize, usize)> = None;
    while o + 3 <= b.len() && (0xb0..=0xbf).contains(&b[o]) {
        let mark = b[o];
        let len = u16_at(b, o + 1) as usize;
        let at = o + 3;
        let body = &b[at..at + len.min(b.len() - at)];
        match mark {
            XK_MARK => {
                let mut k = 0;
                while k + 1 < body.len() {
                    if let Some(i) = find(out, body[k]) {
                        out[i].ex[X_XK] = body[k + 1] as i64;
                    }
                    k += 2;
                }
            }
            SLOW_MARK | HEAVY_MARK => {
                let (v, h) = if mark == SLOW_MARK { (X_SLOW, X_SLH) } else { (X_HVY, X_HVO) };
                let mut k = 0;
                while k + 2 < body.len() {
                    if let Some(i) = find(out, body[k]) {
                        if body[k + 1] != 0 {
                            out[i].ex[v] = body[k + 1] as i64;
                        }
                        if body[k + 2] & 1 != 0 {
                            out[i].ex[h] = 1;
                        }
                    }
                    k += 3;
                }
            }
            SR_MARK => {
                let mut k = 0;
                while k + 3 < body.len() {
                    if let Some(i) = find(out, body[k]) {
                        out[i].ex[X_SR] = (body[k + 1] as i64) | (body[k + 2] as i64) << 8 | (body[k + 3] as i64) << 16;
                    }
                    k += 4;
                }
            }
            CANNON_MARK => {
                let mut k = 0;
                while k + 4 < body.len() {
                    if let Some(i) = find(out, body[k]) {
                        out[i].ex[X_CIN] = (body[k + 1] as i64) | (body[k + 2] as i64) << 8;
                        let ct = body[k + 3] as i8;
                        if ct != 0 {
                            out[i].ex[X_CTURN] = ct as i64;
                        }
                        if body[k + 4] != 0 {
                            out[i].ex[X_CK0] = body[k + 4] as i64;
                        }
                    }
                    k += 5;
                }
            }
            SHAPE_MARK => shape = Some((at, body.len())),
            _ => {}
        }
        o += 3 + len;
    }
    // (shapes.ts readShapeBlock and shapeOntoBalls: the shape, then id and angle u16 for each ball, the last per id)
    if let Some((at, len)) = shape.filter(|s| s.1 > 0) {
        let body = &b[at..at + len];
        let turn = 65536.0 / (2.0 * std::f64::consts::PI);
        let mut k = 1;
        while k + 2 < body.len() {
            let n = body[k + 1] as u32 | (body[k + 2] as u32) << 8;
            let mut a = n as f64 / turn;
            if a > std::f64::consts::PI {
                a -= 2.0 * std::f64::consts::PI;
            }
            for s in out.iter_mut().filter(|s| s.id == body[k]) {
                s.sh = body[0];
                s.a = Some(a);
            }
            k += 3;
        }
    }
    Some(tick)
}

/* ---------- the record stream (replayFrame.ts ByteWriter, writeFrameRec, writeMsgRec) ---------- */

fn varint(w: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        w.push((v % 0x80) as u8 | 0x80);
        v /= 0x80;
    }
    w.push(v as u8);
}
fn zz(w: &mut Vec<u8>, v: i64) {
    varint(w, if v >= 0 { v as u64 * 2 } else { (-v) as u64 * 2 - 1 });
}
fn msg_rec(w: &mut Vec<u8>, tick: u32, json: &[u8]) {
    w.push(R_MSG);
    varint(w, tick as u64);
    varint(w, json.len() as u64);
    w.extend_from_slice(json);
}

/// One frame in format 2 (writeFrameRec), then (a ball shape game) its `shp` message (writeFrameShapes); `prev`: each
/// ball id's last x, y, vx, vy and flags, as the reader keeps them. The extras written (each counts on the decode cap).
fn frame_rec(w: &mut Vec<u8>, dtick: u32, balls: &[Ball], prev: &mut [[i32; 5]; 256]) -> u64 {
    let qa = 4096.0 / (2.0 * std::f64::consts::PI);
    let mut extras = 0;
    w.push(R_FRAME);
    varint(w, dtick as u64);
    w.push(balls.len() as u8);
    for b in balls {
        w.push(b.id);
        let p = &mut prev[b.id as usize];
        varint(w, (b.flags ^ p[4] as u32) as u64);
        p[4] = b.flags as i32;
        let mut mask: u64 = 0;
        for (i, v) in b.ex.iter().enumerate() {
            if *v != 0 {
                mask |= 1 << i;
            }
        }
        w.push((b.keys & !RK_MORE) | if mask != 0 { RK_MORE } else { 0 });
        let q = [js_round(b.x as f64 * QP), js_round(b.y as f64 * QP), js_round(b.vx as f64 * QV), js_round(b.vy as f64 * QV)];
        for k in 0..4 {
            zz(w, q[k] - p[k] as i64);
            // (an Int32Array's store, as the reader's)
            p[k] = q[k] as i32;
        }
        if b.flags & BF_AIR != 0 {
            zz(w, js_round(b.z as f64 * QP));
            zz(w, js_round(b.vz as f64 * QV));
        }
        if mask != 0 {
            varint(w, mask);
            for v in b.ex.iter().filter(|v| **v != 0) {
                zz(w, *v);
                extras += 1;
            }
        }
    }
    // (writeFrameShapes: { t: 'shp', s: shape, a: [id, angle in 1/4096 turns, ...] } after the frame, its tick 0)
    let mut sh = 0;
    let mut a = String::new();
    for b in balls {
        if let (true, Some(ang)) = (b.sh != 0, b.a) {
            sh = b.sh;
            let n = ((js_round(ang * qa) % 4096) + 4096) % 4096;
            if !a.is_empty() {
                a.push(',');
            }
            a.push_str(&format!("{},{n}", b.id));
        }
    }
    if sh != 0 {
        msg_rec(w, 0, format!("{{\"t\":\"shp\",\"s\":{sh},\"a\":[{a}]}}").as_bytes());
    }
    extras
}

/// a message's kind (`{"t":"<kind>"`: how every room message starts), or ""
fn kind_of(m: &str) -> &str {
    m.strip_prefix("{\"t\":\"").and_then(|r| r.split('"').next()).unwrap_or("")
}
/// recorder.ts onMsg's kinds
const KEEP: [&str; 7] = ["players", "state", "end", "chat", "ev", "stats", "room"];
/// a chat message the file keeps: the game's own line only (replayShares.ts keptChat's first case: `system` and no quick
/// phrase), never a whisper; every player's and bot's line is left out (they ride the record: records.rs note_chat)
fn game_line(m: &str) -> bool {
    serde_json::from_str::<Value>(m).map_or(false, |v| v["system"] == json!(true) && v.get("quick").is_none() && v.get("whisper").is_none())
}

const LIVE_ONLY: [&str; 3] = ["sameNet", "watching", "inGame"];
#[cfg(test)]
thread_local! {
    /// test control: the strip off on this thread (live_only_facts_left_out)
    static NO_STRIP: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
fn names_live_only(s: &str) -> bool {
    s.contains("\"code\"") || s.contains("\"sameNet\"") || s.contains("\"watching\"") || s.contains("\"inGame\"")
}
fn strip_live_only(list: &mut Value) {
    for p in list.as_array_mut().into_iter().flatten().filter_map(|p| p.as_object_mut()) {
        for k in LIVE_ONLY {
            p.shift_remove(k);
        }
        if let Some(g) = p.get_mut("group").and_then(|g| g.as_object_mut()) {
            g.shift_remove("code");
        }
    }
}
/// a players list (JSON array text) as the file keeps it; text that doesn't read as JSON keeps nobody ("[]")
fn kept_players(list: &str) -> Cow<'_, str> {
    #[cfg(test)]
    if NO_STRIP.with(|c| c.get()) {
        return Cow::Borrowed(list);
    }
    if !names_live_only(list) {
        return Cow::Borrowed(list);
    }
    match serde_json::from_str::<Value>(list) {
        Ok(mut v) if v.is_array() => {
            strip_live_only(&mut v);
            Cow::Owned(crate::session::json_text(&v))
        }
        _ => Cow::Borrowed("[]"),
    }
}
/// a players message (`{"t":"players","players":[...]}`) as the file keeps it; one that doesn't read is left out ("")
fn kept_players_msg(m: &str) -> Cow<'_, str> {
    #[cfg(test)]
    if NO_STRIP.with(|c| c.get()) {
        return Cow::Borrowed(m);
    }
    if !names_live_only(m) {
        return Cow::Borrowed(m);
    }
    match serde_json::from_str::<Value>(m) {
        Ok(mut v) if v["players"].is_array() => {
            strip_live_only(&mut v["players"]);
            Cow::Owned(crate::session::json_text(&v))
        }
        _ => Cow::Borrowed(""),
    }
}

/* ---------- the room's side (the game thread) ---------- */

/// what the record says of the game, for the file's header (records.rs record_payload)
#[derive(Clone, Default)]
pub struct Facts {
    pub map_id: String,
    pub map_name: String,
    pub ticks: u64,
    pub score: [i64; 2],
    pub queue: Value,
}

/// a finished game for the recorder thread: its last bytes and what its header needs
pub struct Finish {
    pub id: u64,
    pub tail: Vec<u8>,
    pub path: String,
    pub cut: bool,
    pub facts: Facts,
    /// the room's info (init.room), the players list and the state, as JSON text at the end
    pub info: String,
    pub players: String,
    pub state: String,
    /// when it started, ms since 1970
    pub date: u64,
}

pub enum Job {
    Chunk(u64, Vec<u8>),
    Done(Box<Finish>),
    Abort(u64),
}

#[derive(PartialEq, Debug, Clone, Copy)]
enum Verdict {
    /// no record yet
    Waiting,
    /// its record named the replay: it is sent
    Keep,
    /// a Party round or too short: dropped at the end
    Drop,
}

/// One room's recorder (net.rs Slot.keep): None on every room while the switch is off.
pub struct Rec {
    tx: SyncSender<Job>,
    /// this game's number at the recorder thread (0: not recording)
    id: u64,
    buf: Vec<u8>,
    prev: Box<[[i32; 5]; 256]>,
    balls: Vec<Ball>,
    last_frame: u32,
    map_gen: u64,
    end_tick: Option<u32>,
    /// wait for the phase to leave play before the next game (one that ended, was dropped or was refused)
    wait: bool,
    raw: usize,
    work: u64,
    extras: u64,
    /// the caps (RAW_CAP, WORK_CAP; smaller in tests)
    raw_cap: usize,
    work_cap: u64,
    cut: bool,
    /// a chunk didn't fit the recorder thread's queue: the game is lost
    broken: bool,
    sent_any: bool,
    verdict: Verdict,
    key: String,
    facts: Facts,
    info: String,
    room: String,
    date: u64,
}

static GAMES: AtomicU64 = AtomicU64::new(0);
static PUMP: OnceLock<SyncSender<Job>> = OnceLock::new();

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// A replay key (records.ts replayKey, replaysAll.ts linkOf): 16 letters and digits from the process's own random hash
/// keys (std's RandomState: never the room's random, so play is untouched)
pub fn new_key(room: &str) -> String {
    use std::hash::{BuildHasher, Hasher};
    const A: &[u8; 62] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    static N: AtomicU64 = AtomicU64::new(0);
    let n = N.fetch_add(1, Ordering::Relaxed);
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    let mut out = String::with_capacity(16);
    for half in 0..2u8 {
        let mut h = std::collections::hash_map::RandomState::new().build_hasher();
        h.write(room.as_bytes());
        h.write_u64(n);
        h.write_u128(t);
        h.write_u8(half);
        let mut v = h.finish();
        for _ in 0..8 {
            out.push(A[(v % 62) as usize] as char);
            v /= 62;
        }
    }
    out
}

impl Rec {
    /// a room's recorder while the switch is on (start ran), else None
    pub fn new_if_on() -> Option<Box<Rec>> {
        PUMP.get().map(|tx| Rec::new(tx.clone()))
    }
    pub fn new(tx: SyncSender<Job>) -> Box<Rec> {
        Box::new(Rec { tx, id: 0, buf: vec![], prev: Box::new([[0; 5]; 256]), balls: vec![], last_frame: 0, map_gen: 0, end_tick: None, wait: false, raw: 0, work: 0, extras: 0, raw_cap: RAW_CAP, work_cap: WORK_CAP, cut: false, broken: false, sent_any: false, verdict: Verdict::Waiting, key: String::new(), facts: Facts::default(), info: String::new(), room: String::new(), date: 0 })
    }
    pub fn recording(&self) -> bool {
        self.id != 0
    }

    /// The game's record on its way to World (net.rs, at its end): when this game's replay will be sent (not a Party
    /// round's XP-only record, at least MIN_TICKS of play: World's indexGame keeps exactly those), its key goes in it as
    /// `replayKey`; the rest of the text is untouched. Not recording: nothing.
    pub fn on_record(&mut self, body: &mut String) {
        if self.id == 0 || self.broken || self.verdict != Verdict::Waiting {
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(body) else { return };
        let ticks = v["ticks"].as_u64().unwrap_or(0);
        if v["xpOnly"] == json!(true) || ticks < MIN_TICKS || !body.ends_with('}') || body.len() < 3 {
            self.verdict = Verdict::Drop;
            return;
        }
        let score = &v["result"]["score"];
        self.facts = Facts { map_id: v["mapId"].as_str().unwrap_or("").into(), map_name: v["mapName"].as_str().unwrap_or("").into(), ticks, score: [score[0].as_i64().unwrap_or(0), score[1].as_i64().unwrap_or(0)], queue: v["ratedQueue"].clone() };
        self.key = new_key(&self.room);
        body.truncate(body.len() - 1);
        body.push_str(&format!(",\"replayKey\":\"{}\"}}", self.key));
        self.verdict = Verdict::Keep;
    }

    pub fn on_room_msg(&mut self, tick: u32, m: &str) {
        if self.id != 0 && !self.cut && !self.broken {
            self.put_msg(tick, m.as_bytes(), 1);
        }
    }

    /// The tick's messages and snapshot as a spectator gets them (after TickOut::make). `info`: the room's info as a
    /// page's init has it (net.rs room_info).
    pub fn on_tick(&mut self, room: &Room, t: &TickOut, sent: &Sent, name: &str, info: &dyn Fn(&Room) -> Value) {
        let live = matches!(room.phase, PHASE_COUNTDOWN | PHASE_PLAYING | PHASE_OVERTIME);
        if self.id != 0 && (room.next.map_gen != self.map_gen || (room.phase == PHASE_WARMUP && self.end_tick.is_none()) || (live && self.end_tick.is_some())) {
            // (a new map, back to the lobby with no end, or the next game already counting down inside the tail: this
            // game is over, sent only if its record named it)
            self.stop(sent);
        }
        if self.id == 0 {
            if !live {
                self.wait = false;
                return;
            }
            if self.wait {
                return;
            }
            if room.map_def()["mode"].as_str() == Some("hang") || room.sim.sub_n > 1 || room.free_playing || room.sandbox.is_some() || (room.private() && room.party.live()) {
                self.wait = true;
                return;
            }
            self.start(room, sent, name, info);
            if self.id == 0 {
                return;
            }
        }
        if !self.cut && !self.broken {
            for (to, m) in &t.said {
                if to.is_none() {
                    self.msg(t.tick, m, 1);
                }
            }
            for m in &t.msgs {
                let w = match kind_of(m) {
                    "ev" => 1 + t.ev.len() as u64,
                    "stats" => 1 + t.rows.as_array().map_or(0, |r| r.len()) as u64,
                    "players" => 1 + room.players.len() as u64,
                    _ => 1,
                };
                self.msg(t.tick, m, w);
            }
            if !t.held {
                self.frame(&t.body);
            }
        } else if self.end_tick.is_none() && t.msgs.iter().any(|m| kind_of(m) == "end") {
            self.end_tick = Some(t.tick);
        }
        if self.buf.len() >= CHUNK && !self.broken {
            self.hand_over();
        }
        if self.end_tick.is_some_and(|e| t.tick >= e + TAIL) {
            self.stop(sent);
            self.wait = true;
        }
    }

    fn start(&mut self, room: &Room, sent: &Sent, name: &str, info: &dyn Fn(&Room) -> Value) {
        let info = crate::session::json_text(&info(room));
        let init = format!(
            "{{\"t\":\"init\",\"you\":0,\"tick\":{},\"room\":{},\"map\":{},\"players\":{},\"state\":{},\"feats\":{}}}",
            room.tick,
            info,
            crate::session::json_text(room.map_def()),
            if sent.last_players.is_empty() { Cow::Borrowed("[]") } else { kept_players(&sent.last_players) },
            if sent.last_state.is_empty() { "{}" } else { sent.last_state.as_str() },
            crate::session::json_text(&room.feats_json())
        );
        if init.len() > INIT_BYTES_MAX {
            self.wait = true;
            return;
        }
        self.id = GAMES.fetch_add(1, Ordering::Relaxed) + 1;
        self.buf = Vec::with_capacity(CHUNK + 8192);
        *self.prev = [[0; 5]; 256];
        self.last_frame = 0;
        self.map_gen = room.next.map_gen;
        self.end_tick = None;
        self.raw = 0;
        self.work = 1 + room.players.len() as u64 + room.feats_json().as_array().map_or(0, |f| f.len()) as u64;
        self.extras = 0;
        self.cut = false;
        self.broken = false;
        self.sent_any = false;
        self.verdict = Verdict::Waiting;
        self.key.clear();
        self.facts = Facts::default();
        self.info = info;
        self.room = name.to_string();
        self.date = now_ms();
        msg_rec(&mut self.buf, room.tick, init.as_bytes());
        self.raw = self.buf.len();
    }

    /// a message of a kept kind, `w` its cost to the viewer's decode cap (replayLimits.ts msgWork)
    fn msg(&mut self, tick: u32, m: &str, w: u64) {
        let k = kind_of(m);
        if !KEEP.contains(&k) || (k == "chat" && !game_line(m)) {
            return;
        }
        if k == "end" && self.end_tick.is_none() {
            self.end_tick = Some(tick);
        }
        let m = if k == "players" { kept_players_msg(m) } else { Cow::Borrowed(m) };
        if !m.is_empty() && m.len() <= MSG_BYTES_MAX {
            self.put_msg(tick, m.as_bytes(), w);
        }
    }
    fn put_msg(&mut self, tick: u32, m: &[u8], w: u64) {
        let at = self.buf.len();
        msg_rec(&mut self.buf, tick, m);
        self.count(at, w, 0);
    }
    /// recorder.ts onSnap: a frame every FRAME_TICKS (or on a tick turned back)
    fn frame(&mut self, body: &[u8]) {
        // (the body's tick first: a body that isn't due is never read)
        if body.len() < SNAP_HEADER {
            return;
        }
        let due = u32::from_le_bytes([body[1], body[2], body[3], body[4]]);
        if !(due.wrapping_sub(self.last_frame) as i32 >= FRAME_TICKS as i32 || due < self.last_frame) {
            return;
        }
        let mut balls = std::mem::take(&mut self.balls);
        if let Some(tick) = read_balls(body, &mut balls) {
            {
                let at = self.buf.len();
                let dtick = tick.saturating_sub(self.last_frame);
                let ex = frame_rec(&mut self.buf, dtick, &balls, &mut self.prev);
                self.last_frame = tick;
                // (the frame and its shp message)
                let w = FRAME_WORK + balls.len() as u64 + if balls.iter().any(|b| b.sh != 0 && b.a.is_some()) { 1 + balls.iter().filter(|b| b.sh != 0 && b.a.is_some()).count() as u64 } else { 0 };
                self.count(at, w, ex);
            }
        }
        self.balls = balls;
    }
    /// the record just written from `at` counted; past a cap it is taken back and the game is cut there
    fn count(&mut self, at: usize, w: u64, ex: u64) {
        let n = self.buf.len() - at;
        if self.cut || self.raw + n > self.raw_cap || self.work + w > self.work_cap || self.extras + ex > EXTRAS_CAP {
            self.buf.truncate(at);
            self.cut = true;
            return;
        }
        self.raw += n;
        self.work += w;
        self.extras += ex;
    }
    fn hand_over(&mut self) {
        let chunk = std::mem::replace(&mut self.buf, Vec::with_capacity(CHUNK + 8192));
        match self.tx.try_send(Job::Chunk(self.id, chunk)) {
            Ok(()) => self.sent_any = true,
            Err(TrySendError::Full(_)) | Err(TrySendError::Disconnected(_)) => {
                say!("replay-keep: {} game dropped (the recorder is behind)", self.room);
                DROPPED.fetch_add(1, Ordering::Relaxed);
                self.broken = true;
                self.buf = vec![];
            }
        }
    }
    /// This game's recording ends: sent when its record named it (Keep), else let go
    fn stop(&mut self, sent: &Sent) {
        if self.id == 0 {
            return;
        }
        if self.verdict == Verdict::Keep && !self.broken {
            self.finish(sent.last_players.clone(), sent.last_state.clone());
        } else if self.sent_any {
            let _ = self.tx.try_send(Job::Abort(self.id));
        }
        self.id = 0;
        self.buf = vec![];
        self.balls = vec![];
    }
    fn finish(&mut self, players: String, state: String) {
        if self.cut {
            CUT.fetch_add(1, Ordering::Relaxed);
        }
        let f = Finish {
            id: self.id,
            tail: std::mem::take(&mut self.buf),
            path: format!("replay?room={}&key={}", super::url_enc(&self.room), self.key),
            cut: self.cut,
            facts: std::mem::take(&mut self.facts),
            info: std::mem::take(&mut self.info),
            players,
            state,
            date: self.date,
        };
        if self.tx.try_send(Job::Done(Box::new(f))).is_err() {
            say!("replay-keep: {} game dropped (the recorder is behind)", self.room);
            DROPPED.fetch_add(1, Ordering::Relaxed);
            if self.sent_any {
                let _ = self.tx.try_send(Job::Abort(self.id));
            }
        }
    }
}

impl Drop for Rec {
    /// the room closed: a game whose record named its replay is sent with what it has, any other let go
    fn drop(&mut self) {
        if self.id != 0 {
            if self.verdict == Verdict::Keep && !self.broken {
                self.finish(String::new(), String::new());
            } else if self.sent_any {
                let _ = self.tx.try_send(Job::Abort(self.id));
            }
            self.id = 0;
        }
    }
}

/* ---------- the recorder thread: deflate, gzip, the file ---------- */

fn crc_table() -> &'static [u32; 256] {
    static T: OnceLock<[u32; 256]> = OnceLock::new();
    T.get_or_init(|| {
        let mut t = [0u32; 256];
        for (n, e) in t.iter_mut().enumerate() {
            let mut c = n as u32;
            for _ in 0..8 {
                c = if c & 1 != 0 { 0xedb8_8320 ^ (c >> 1) } else { c >> 1 };
            }
            *e = c;
        }
        t
    })
}
/// gzip's CRC-32 (IEEE), carried on over more bytes
pub fn crc32(mut crc: u32, b: &[u8]) -> u32 {
    let t = crc_table();
    crc = !crc;
    for &x in b {
        crc = t[((crc ^ x as u32) & 0xff) as usize] ^ (crc >> 8);
    }
    !crc
}

/// one game's gzip as it goes: a raw deflate stream, the CRC and length of what went in
pub struct Gz {
    c: Box<miniz_oxide::deflate::core::CompressorOxide>,
    pub out: Vec<u8>,
    crc: u32,
    len: u64,
    pub cut: bool,
    last: Instant,
}
/// gzip's 10-byte header: deflate, no name or time, OS unknown
const GZ_HEAD: [u8; 10] = [0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff];
impl Gz {
    pub fn new() -> Gz {
        use miniz_oxide::deflate::core::{create_comp_flags_from_zip_params, CompressorOxide};
        // (level 6, a raw stream: the gzip frame is ours)
        Gz { c: Box::new(CompressorOxide::new(create_comp_flags_from_zip_params(6, -15, 0))), out: GZ_HEAD.to_vec(), crc: 0, len: 0, cut: false, last: Instant::now() }
    }
    fn run(&mut self, mut input: &[u8], fin: bool) -> bool {
        use miniz_oxide::deflate::core::{compress, TDEFLFlush, TDEFLStatus};
        let mut buf = [0u8; 32 * 1024];
        loop {
            let (st, used, wrote) = compress(&mut self.c, input, &mut buf, if fin { TDEFLFlush::Finish } else { TDEFLFlush::None });
            self.out.extend_from_slice(&buf[..wrote]);
            input = &input[used..];
            match st {
                TDEFLStatus::Done => return true,
                TDEFLStatus::Okay if !fin && input.is_empty() && wrote < buf.len() => return true,
                TDEFLStatus::Okay => {}
                _ => return false,
            }
        }
    }
    /// more of the record stream (whole records: a chunk ends between two); past GZ_CAP the rest is left out
    pub fn add(&mut self, b: &[u8]) {
        self.last = Instant::now();
        if self.cut {
            return;
        }
        if self.out.len() + b.len() / 2 > GZ_CAP {
            self.cut = true;
            return;
        }
        self.crc = crc32(self.crc, b);
        self.len += b.len() as u64;
        if !self.run(b, false) {
            self.cut = true;
        }
    }
    /// the stream closed: the whole gzip
    pub fn finish(mut self) -> Vec<u8> {
        self.run(&[], true);
        let (crc, len) = (self.crc, self.len as u32);
        self.out.extend_from_slice(&crc.to_le_bytes());
        self.out.extend_from_slice(&len.to_le_bytes());
        self.out
    }
}

/// The file's header (client/game/replay.ts ReplayHeader, as recorder.ts finish writes it for a spectator: you 0, team 0,
/// result watch), from the record's facts and the room's info, players list and state at the end
pub fn header(f: &Finish, cut: bool) -> String {
    let info: Value = serde_json::from_str(&f.info).unwrap_or(Value::Null);
    let players: Value = serde_json::from_str(&f.players).unwrap_or(Value::Null);
    let state: Value = serde_json::from_str(&f.state).unwrap_or(Value::Null);
    let private = info["private"] == json!(true);
    // (recorder.ts: the players in the game, not spectators or spares)
    let list: Vec<Value> = players.as_array().map_or(vec![], |a| a.iter().filter(|p| p["team"].as_u64().unwrap_or(0) != 0 && p["spare"] != json!(true)).map(|p| json!({ "name": p["name"], "team": p["team"], "bot": p["bot"] == json!(true) })).collect());
    // (rules.ts physicsName: a private game's physics rule, Classic by default and in every public game)
    let tb = private && info["settings"]["rules"]["physics"].as_f64().map_or(false, |v| v != 0.0);
    let mut h = json!({
        "mapId": f.facts.map_id, "mapName": f.facts.map_name, "mode": info["mode"], "gravity": info["gravity"] == json!(true),
        "date": f.date, "ticks": f.facts.ticks, "score": f.facts.score, "you": 0, "team": 0, "result": "watch",
        "room": info["name"].as_str().unwrap_or(""), "private": private, "players": list,
        "physics": if tb { "TagBalls" } else { "Classic" },
    });
    // (a public game: the ranked queue it played for; recorder.ts kindOf: a private game is casual, a ranked match's
    // room ranked, any other casual)
    if !private {
        h["queue"] = f.facts.queue.clone();
    }
    h["kind"] = json!(if !private && state["ranked"] == json!(true) { "ranked" } else { "casual" });
    if cut {
        h["truncated"] = json!(true);
    }
    h["v"] = json!(FORMAT);
    h.to_string()
}

/// replayFrame.ts packBytes: "TBRP", u16 format, u32 header length, the header, the gzip
pub fn pack(header: &str, gz: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(10 + header.len() + gz.len());
    out.extend_from_slice(b"TBRP");
    out.extend_from_slice(&FORMAT.to_le_bytes());
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(header.as_bytes());
    out.extend_from_slice(gz);
    out
}

/// The recorder thread's work: each game's stream deflated as it comes; a finished one packed and handed to `sink`
/// (the upload thread: false when its queue is full, then the file is dropped)
pub fn pump(rx: Receiver<Job>, sink: impl Fn(String, Vec<u8>) -> bool) {
    let mut games: HashMap<u64, Gz> = HashMap::new();
    loop {
        let job = match rx.recv_timeout(Duration::from_secs(60)) {
            Ok(j) => j,
            Err(RecvTimeoutError::Timeout) => {
                games.retain(|_, g| g.last.elapsed() < IDLE_DROP);
                continue;
            }
            Err(RecvTimeoutError::Disconnected) => return,
        };
        // (a panic in one game's work drops that game, never the thread: panics.rs)
        let id = match &job {
            Job::Chunk(id, _) | Job::Abort(id) => *id,
            Job::Done(f) => f.id,
        };
        if let Err(e) = crate::panics::catch(|| match job {
            Job::Chunk(id, b) => games.entry(id).or_insert_with(Gz::new).add(&b),
            Job::Abort(id) => {
                games.remove(&id);
            }
            Job::Done(f) => {
                let mut g = games.remove(&f.id).unwrap_or_else(Gz::new);
                g.add(&f.tail);
                let cut = f.cut || g.cut;
                if g.cut && !f.cut {
                    CUT.fetch_add(1, Ordering::Relaxed);
                }
                let file = pack(&header(&f, cut), &g.finish());
                if !sink(f.path.clone(), file) {
                    say!("replay-keep: a replay dropped (the upload queue is full)");
                    DROPPED.fetch_add(1, Ordering::Relaxed);
                }
            }
        }) {
            say!("replay-keep: a game dropped (a panic: {})", e.msg);
            DROPPED.fetch_add(1, Ordering::Relaxed);
            games.remove(&id);
        }
        games.retain(|_, g| g.last.elapsed() < IDLE_DROP);
    }
}

/* ---------- the upload thread ---------- */

/// what became of one post
#[derive(Debug, PartialEq)]
pub enum Post {
    Landed(String),
    /// worth one more try: no connection, no answer, a 5xx, a refusal that isn't final
    Again(String),
    /// any other answer
    No(String),
}

/// One binary post to World (worldcalls.rs send's request, application/octet-stream), its answer
pub fn post(hostport: &str, key: &str, path: &str, body: &[u8]) -> Post {
    let mut s = match std::net::TcpStream::connect(hostport) {
        Ok(s) => s,
        Err(e) => return Post::Again(format!("no connection: {e}")),
    };
    let _ = s.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = s.set_write_timeout(Some(Duration::from_secs(30)));
    let head = format!("POST /api/__host/{path} HTTP/1.1\r\nHost: {hostport}\r\ncontent-type: application/octet-stream\r\nx-tb-host-key: {key}\r\nx-tb-runs: rust\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", body.len());
    if let Err(e) = s.write_all(head.as_bytes()).and_then(|_| s.write_all(body)) {
        return Post::Again(format!("send failed: {e}"));
    }
    let mut out = vec![];
    if let Err(e) = s.read_to_end(&mut out) {
        return Post::Again(format!("no answer: {e}"));
    }
    let Some(end) = out.windows(4).position(|w| w == b"\r\n\r\n") else { return Post::Again("no answer".into()) };
    let status = String::from_utf8_lossy(&out[..end]).split_whitespace().nth(1).unwrap_or("").to_string();
    let text = String::from_utf8_lossy(&out[end + 4..]).to_string();
    // (World's refusal, rustTest.ts rustRefusal: {refused, why}; with `final` it can never land)
    let refused = text.find('{').and_then(|i| serde_json::from_str::<Value>(text[i..].trim()).ok()).filter(|v| v.get("refused").is_some());
    match (status.as_bytes().first(), refused) {
        (_, Some(v)) if v["final"] == json!(true) => Post::No(format!("refused: {}", v["why"].as_str().unwrap_or(""))),
        (_, Some(v)) => Post::Again(format!("refused: {}", v["why"].as_str().unwrap_or(""))),
        (Some(b'2'), None) => Post::Landed(text),
        (Some(b'5'), None) | (None, None) => Post::Again(format!("answered {status}")),
        _ => Post::No(format!("answered {status}")),
    }
}

/// A file to World: once, and once more after `wait` when that try is worth repeating; then given up. The tries made.
pub fn upload(hostport: &str, key: &str, path: &str, file: &[u8], wait: Duration) -> (u32, bool) {
    let name = path.split('?').nth(1).unwrap_or("");
    let mut tries = 0;
    loop {
        tries += 1;
        match crate::panics::catch(|| post(hostport, key, path, file)).unwrap_or_else(|e| Post::No(format!("a panic: {}", e.msg))) {
            Post::Landed(_) => {
                SENT.fetch_add(1, Ordering::Relaxed);
                return (tries, true);
            }
            Post::Again(why) if tries < 2 => {
                say!("replay-keep: {} ({} bytes) try 2 in {} s ({why})", name.split('&').next().unwrap_or(""), file.len(), wait.as_secs());
                std::thread::sleep(wait);
            }
            Post::Again(why) | Post::No(why) => {
                say!("replay-keep: could not send {} ({} bytes, {why})", name.split('&').next().unwrap_or(""), file.len());
                FAILED.fetch_add(1, Ordering::Relaxed);
                return (tries, false);
            }
        }
    }
}

/// The switch (TB_REPLAY_KEEP=1, read once) with World there (WORLD_URL: http://host:port): the recorder and upload
/// threads, and every room made from now on gets a recorder. Off: nothing at all.
pub fn start(key: &str) {
    if std::env::var("TB_REPLAY_KEEP").as_deref() != Ok("1") || PUMP.get().is_some() {
        return;
    }
    let Some(hostport) = std::env::var("WORLD_URL").ok().and_then(|u| u.strip_prefix("http://").map(|h| h.trim_end_matches('/').to_string())) else { return };
    let (tx, rx) = sync_channel::<Job>(QUEUE);
    let (utx, urx) = sync_channel::<(String, Vec<u8>)>(UPLOADS);
    let key = key.to_string();
    std::thread::Builder::new().name("replay-up".into()).spawn(move || {
        while let Ok((path, file)) = urx.recv() {
            upload(&hostport, &key, &path, &file, RETRY_WAIT);
        }
    }).expect("replay upload thread");
    std::thread::Builder::new().name("replay-rec".into()).spawn(move || pump(rx, move |p, f| utx.try_send((p, f)).is_ok())).expect("replay recorder thread");
    let _ = PUMP.set(tx);
    say!("replay-keep: on (every game's replay to World)");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    /// tests/replay-keep: snapshot bodies made by protocol.ts encodeSnapshot (every block: air, the extra and piece
    /// blocks, gravity powerups, abilities, extra keys, Slow-mo, Heavy, Rocket and Spin, cannons, ball shapes, props) and
    /// the frames the TypeScript writer makes of them (replayFrame.ts RecordWriter.frame, every FRAME_TICKS as
    /// recorder.ts onSnap): scripts/replay-keep-test.ts writes both and checks them. The Rust writer must give the same
    /// bytes. Control: one body's byte changed must change the frames.
    #[test]
    fn frames_as_the_page_writes_them() {
        let dir = format!("{}/tests/replay-keep", env!("CARGO_MANIFEST_DIR"));
        let bodies = std::fs::read(format!("{dir}/bodies.bin")).expect("bodies.bin (scripts/replay-keep-test.ts write)");
        let want = std::fs::read(format!("{dir}/frames.bin")).expect("frames.bin");
        let run = |bodies: &[u8]| -> (Vec<u8>, usize) {
            let mut r = Rec::new(sync_channel(1).0);
            r.id = 1;
            let (mut o, mut n) = (0, 0);
            while o + 4 <= bodies.len() {
                let len = u32::from_le_bytes(bodies[o..o + 4].try_into().unwrap()) as usize;
                r.frame(&bodies[o + 4..o + 4 + len]);
                o += 4 + len;
                n += 1;
            }
            (std::mem::take(&mut r.buf), n)
        };
        let (got, n) = run(&bodies);
        assert!(n >= 100, "{n} bodies");
        assert_eq!(got.len(), want.len(), "the stream's length");
        assert!(got == want, "the frames differ from the TypeScript writer's at byte {:?}", got.iter().zip(&want).position(|(a, b)| a != b));
        // (control: every body's first ball moved a little: its x's third byte changed)
        let mut b2 = bodies.clone();
        let mut o = 0;
        while o + 4 <= b2.len() {
            let len = u32::from_le_bytes(b2[o..o + 4].try_into().unwrap()) as usize;
            if len >= SNAP_HEADER + SNAP_BALL {
                b2[o + 4 + SNAP_HEADER + 4] ^= 0x10;
            }
            o += 4 + len;
        }
        assert!(run(&b2).0 != want, "the control: a changed body changes the frames");
    }

    /// past the decode cap the record that crosses it is taken back and nothing more is written: what is kept stays under
    /// the cap and ends on a whole record
    #[test]
    fn work_cap_cuts_on_a_record() {
        let bodies = std::fs::read(format!("{}/tests/replay-keep/bodies.bin", env!("CARGO_MANIFEST_DIR"))).unwrap();
        let mut r = Rec::new(sync_channel(1).0);
        r.id = 1;
        r.work_cap = 500;
        let mut o = 0;
        let mut lens = vec![];
        while o + 4 <= bodies.len() {
            let len = u32::from_le_bytes(bodies[o..o + 4].try_into().unwrap()) as usize;
            r.frame(&bodies[o + 4..o + 4 + len]);
            lens.push(r.buf.len());
            o += 4 + len;
        }
        assert!(r.cut && r.work <= 500 && r.work > 400, "cut at {} work", r.work);
        assert_eq!(r.buf.len(), r.raw, "kept bytes are counted bytes");
        assert!(lens.contains(&r.buf.len()), "ends where a record ended");
    }

    #[test]
    fn js_round_is_javascripts() {
        for (v, r) in [(2.5, 3), (-2.5, -2), (0.49999999999999994, 0), (-0.5, 0), (1.5, 2), (-1.5, -1), (1e9 + 0.5, 1_000_000_001), (-7.2, -7), (-7.7, -8)] {
            assert_eq!(js_round(v), r, "{v}");
        }
    }

    #[test]
    fn crc32_is_gzips() {
        assert_eq!(crc32(0, b""), 0);
        assert_eq!(crc32(0, b"123456789"), 0xcbf4_3926);
        assert_eq!(crc32(crc32(0, b"12345"), b"6789"), 0xcbf4_3926);
    }

    /// a stream deflated in pieces opens as one gzip (checked against a stored-block decode of our own: inflate below)
    #[test]
    fn gzip_in_pieces() {
        let mut g = Gz::new();
        let mut all = vec![];
        let mut x: u32 = 7;
        for k in 0..40 {
            let piece: Vec<u8> = (0..3000 + k * 17).map(|i| {
                x = x.wrapping_mul(1_103_515_245).wrapping_add(12345);
                if i % 7 == 0 { (x >> 24) as u8 } else { (i % 31) as u8 }
            }).collect();
            all.extend_from_slice(&piece);
            g.add(&piece);
        }
        let gz = g.finish();
        assert_eq!(&gz[..3], &[0x1f, 0x8b, 8]);
        let body = &gz[10..gz.len() - 8];
        let back = miniz_oxide::inflate::decompress_to_vec(body).expect("a raw deflate stream");
        assert!(back == all, "inflates to what went in");
        assert_eq!(u32::from_le_bytes(gz[gz.len() - 8..gz.len() - 4].try_into().unwrap()), crc32(0, &all));
        assert_eq!(u32::from_le_bytes(gz[gz.len() - 4..].try_into().unwrap()), all.len() as u32);
        assert!(gz.len() < all.len() / 2, "it compresses: {} of {}", gz.len(), all.len());
    }

    fn stub(answers: Vec<&'static str>) -> (String, std::thread::JoinHandle<Vec<Vec<u8>>>) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let hp = l.local_addr().unwrap().to_string();
        let t = std::thread::spawn(move || {
            let mut got = vec![];
            for a in answers {
                let (mut s, _) = l.accept().unwrap();
                s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut req = vec![];
                let mut b = [0u8; 65536];
                // (the head, then content-length bytes)
                loop {
                    let n = s.read(&mut b).unwrap();
                    req.extend_from_slice(&b[..n]);
                    if let Some(e) = req.windows(4).position(|w| w == b"\r\n\r\n") {
                        let head = String::from_utf8_lossy(&req[..e]).to_lowercase();
                        let len: usize = head.lines().find_map(|l| l.strip_prefix("content-length: ")).and_then(|v| v.trim().parse().ok()).unwrap_or(0);
                        if req.len() >= e + 4 + len {
                            break;
                        }
                    }
                    if n == 0 {
                        break;
                    }
                }
                s.write_all(a.as_bytes()).unwrap();
                got.push(req);
            }
            got
        });
        (hp, t)
    }
    const OK: &str = "HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: 11\r\n\r\n{\"ok\":true}";
    const E500: &str = "HTTP/1.1 500 Oops\r\ncontent-length: 0\r\n\r\n";
    const E400: &str = "HTTP/1.1 400 Bad\r\ncontent-length: 14\r\n\r\n{\"ok\":false}  ";

    /// an upload is tried once more after a failure, then given up: never a third try, never queued
    #[test]
    fn upload_retried_once_then_dropped() {
        let file = b"TBRP-the-file".to_vec();
        // (fails twice: two tries, given up)
        let (hp, t) = stub(vec![E500, E500]);
        let failed = FAILED.load(Ordering::Relaxed);
        assert_eq!(upload(&hp, "k", "replay?room=pub-wnam-ctf-x&key=abcdefgh12345678", &file, Duration::ZERO), (2, false));
        let reqs = t.join().unwrap();
        assert_eq!(reqs.len(), 2);
        assert!(FAILED.load(Ordering::Relaxed) > failed);
        let head = String::from_utf8_lossy(&reqs[0]);
        assert!(head.starts_with("POST /api/__host/replay?room=pub-wnam-ctf-x&key=abcdefgh12345678 HTTP/1.1\r\n"), "{head}");
        assert!(head.contains("content-type: application/octet-stream\r\n") && head.contains("x-tb-host-key: k\r\n") && head.contains("x-tb-runs: rust\r\n"));
        assert!(reqs[0].ends_with(&file), "the body is the file, byte for byte");
        // (fails once: lands on the second)
        let (hp, t) = stub(vec![E500, OK]);
        assert_eq!(upload(&hp, "k", "replay?room=r&key=k", &file, Duration::ZERO), (2, true));
        assert_eq!(t.join().unwrap().len(), 2);
        // (a 4xx is an answer: one try)
        let (hp, t) = stub(vec![E400]);
        assert_eq!(upload(&hp, "k", "replay?room=r&key=k", &file, Duration::ZERO), (1, false));
        assert_eq!(t.join().unwrap().len(), 1);
        // (nobody there: two tries)
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let gone = l.local_addr().unwrap().to_string();
        drop(l);
        assert_eq!(upload(&gone, "k", "replay?room=r&key=k", &file, Duration::ZERO), (2, false));
    }

    /// the switch off: no thread and no recorder on any room (the record is never touched: net.rs only calls on_record
    /// through Slot.keep, None)
    #[test]
    fn off_makes_nothing() {
        std::env::remove_var("TB_REPLAY_KEEP");
        start("k");
        assert!(PUMP.get().is_none(), "no recorder thread");
        assert!(Rec::new_if_on().is_none(), "no recorder on a room");
        // (and a recorder that isn't recording leaves a record's text alone)
        let mut r = Rec::new(sync_channel(1).0);
        let mut body = String::from("{\"ticks\":4000,\"mapId\":\"m\"}");
        r.on_record(&mut body);
        assert_eq!(body, "{\"ticks\":4000,\"mapId\":\"m\"}");
        assert_eq!(r.buf.capacity(), 0);
    }

    fn room_4v4() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Kit", "team": 1 }, { "name": "Cy", "team": 1 }, { "name": "Dee", "team": 1 }, { "name": "Bo", "team": 2 }, { "name": "Gus", "team": 2 }, { "name": "Hal", "team": 2 }, { "name": "Ivy", "team": 2 }]);
        Room::from_map(&map, &base, &[1, 1, 1, 1, 2, 2, 2, 2]).expect("map engine")
    }

    /// A 4 v 4 game recorded tick by tick as net.rs does (TickOut, then on_tick), its record naming the replay: the
    /// file the recorder thread makes holds the init, the kept messages and frames, the game's own lines and no
    /// player's line (one sent to a player, and a planted one sent to everyone), and a header from the record. Written to
    /// TB_REPLAY_KEEP_OUT when set (the site's decoder and the viewer's model read it: scripts/replay-keep-test.ts).
    /// Controls: no record (or a short one) sends nothing; a game cut at a small cap says truncated.
    #[test]
    fn a_game_recorded_and_packed() {
        let play = |record_ticks: Option<u64>, raw_cap: usize, use_rec: bool| -> (Vec<(String, Vec<u8>)>, Option<String>, u64, Value, u64) {
            let mut room = room_4v4();
            let (tx, rx) = sync_channel::<Job>(1024);
            let mut rec = Rec::new(tx);
            rec.raw_cap = raw_cap;
            let mut sent = Sent::default();
            let info = |_: &Room| json!({ "id": "pub-wnam-ctf-t1", "name": "Public game", "mode": "ctf", "gravity": false, "private": false, "settings": {} });
            let mut x: u32 = 1;
            let mut body_out = None;
            // (where the room had each ball at the last frame written: the viewer's model must agree)
            let mut at_last = Value::Null;
            // (everything every page is sent, hashed: the recorder must change none of it)
            let mut traffic = std::collections::hash_map::DefaultHasher::new();
            // (the time in on_tick and in the room's own step and TickOut, for the report: not a check)
            let (mut t_rec, mut t_room) = (Duration::ZERO, Duration::ZERO);
            for k in 0..2400u32 {
                // (each person holds random keys for a while)
                if k % 20 == 0 {
                    for i in 0..room.players.len() {
                        x = x.wrapping_mul(1_103_515_245).wrapping_add(12345);
                        room.players[i].keys = [0u32, 1, 2, 4, 8, 5, 10, 6, 9][((x >> 16) % 9) as usize];
                    }
                }
                let t0 = Instant::now();
                room.step();
                t_room += t0.elapsed();
                if k == 300 {
                    let bo = room.players.iter().find(|p| p.name == "Bo").unwrap().id;
                    room.out.push((Some(bo), json!({ "t": "chat", "id": bo, "name": "Bo", "team": 2, "text": "secret team plan", "toTeam": true }).to_string()));
                    room.out.push((None, json!({ "t": "chat", "id": bo, "name": "Bo", "team": 2, "text": "planted to everyone", "toTeam": false }).to_string()));
                    room.system("Ann grabbed the flag.", None);
                }
                if k == 2300 {
                    assert!(!use_rec || rec.recording(), "recording from the countdown");
                    if let Some(ticks) = record_ticks.filter(|_| use_rec) {
                        let mut body = format!("{{\"mapId\":\"flat-ctf\",\"mapName\":\"Flat\",\"mode\":\"ctf\",\"isPrivate\":false,\"result\":{{\"score\":[2,1],\"winner\":1}},\"ratedQueue\":\"ctf\",\"ticks\":{ticks}}}");
                        rec.on_record(&mut body);
                        body_out = Some(body);
                    }
                    // (the game ends as end_game leaves it: the end message out, the end screen on for 10 s)
                    room.end_out = Some(json!({ "t": "end", "result": { "winner": 1, "score": [2, 1] } }).to_string());
                    room.phase = crate::room::PHASE_ENDED;
                    room.phase_ends = room.tick + 600;
                }
                let t0 = Instant::now();
                let t = TickOut::make(&mut room, &mut sent, false);
                t_room += t0.elapsed();
                if use_rec {
                    let t0 = Instant::now();
                    rec.on_tick(&room, &t, &sent, "pub-wnam-ctf-t1", &info);
                    t_rec += t0.elapsed();
                }
                {
                    use std::hash::Hash;
                    t.said.hash(&mut traffic);
                    t.msgs.hash(&mut traffic);
                    t.body.hash(&mut traffic);
                }
                if rec.recording() && rec.last_frame == t.tick && !rec.cut {
                    let balls: Vec<Value> = room.players.iter().filter(|p| p.h >= 0 && p.team != 0).map(|p| { let b = room.sim.body(p.h); json!({ "id": p.id, "x": b.px, "y": b.py }) }).collect();
                    at_last = json!({ "tick": t.tick, "balls": balls });
                }
            }
            let raw = rec.raw as u64;
            drop(rec);
            if use_rec && raw_cap == RAW_CAP && record_ticks == Some(2200) {
                println!("replay-keep: time a tick (2400): the room's step and TickOut {:.1} us, on_tick {:.2} us ({:.2}%)", t_room.as_secs_f64() * 1e6 / 2400.0, t_rec.as_secs_f64() * 1e6 / 2400.0, 100.0 * t_rec.as_secs_f64() / t_room.as_secs_f64());
            }
            let files = std::sync::Mutex::new(vec![]);
            let t0 = Instant::now();
            pump_until_empty(rx, |p, f| {
                files.lock().unwrap().push((p, f));
                true
            });
            if use_rec && raw_cap == RAW_CAP && record_ticks == Some(2200) {
                println!("replay-keep: the recorder thread's work for the game (deflate, gzip, header): {:.2} ms", t0.elapsed().as_secs_f64() * 1e3);
            }
            room.sim.free_world();
            (files.into_inner().unwrap(), body_out, raw, at_last, std::hash::Hasher::finish(&traffic))
        };
        let (files, body, raw_bytes, at_last, traffic_on) = play(Some(2200), RAW_CAP, true);
        assert_eq!(files.len(), 1, "one file");
        let body = body.unwrap();
        let key = body.split("\"replayKey\":\"").nth(1).and_then(|r| r.split('"').next()).expect("the record names the replay");
        assert!(key.len() == 16 && key.bytes().all(|b| b.is_ascii_alphanumeric()), "{key}");
        let (path, file) = &files[0];
        assert_eq!(path, &format!("replay?room=pub-wnam-ctf-t1&key={key}"));
        assert_eq!(&file[..4], b"TBRP");
        assert_eq!(u16::from_le_bytes([file[4], file[5]]), 2);
        let hl = u32::from_le_bytes(file[6..10].try_into().unwrap()) as usize;
        let h: Value = serde_json::from_slice(&file[10..10 + hl]).unwrap();
        assert_eq!(h["mapId"], "flat-ctf");
        assert_eq!(h["score"], json!([2, 1]));
        assert_eq!(h["ticks"], json!(2200));
        assert_eq!(h["v"], json!(2));
        assert!(h["players"].as_array().unwrap().len() >= 8, "{}", h["players"]);
        assert!(h.get("truncated").is_none());
        // (the gzip after the header: its own 10-byte head, the deflate stream, CRC and length)
        let raw = miniz_oxide::inflate::decompress_to_vec(&file[10 + hl + 10..file.len() - 8]).unwrap();
        let text = String::from_utf8_lossy(&raw);
        assert!(text.contains("\"t\":\"init\"") && text.contains("Ann grabbed the flag.") && text.contains("\"t\":\"end\""));
        assert!(!text.contains("secret team plan") && !text.contains("planted to everyone"), "no player's chat line in the file");
        if let Ok(dir) = std::env::var("TB_REPLAY_KEEP_OUT") {
            std::fs::write(format!("{dir}/game.tbreplay"), file).unwrap();
            std::fs::write(format!("{dir}/game.json"), json!({ "score": [2, 1], "last": at_last, "lines": ["Ann grabbed the flag."], "never": ["secret team plan", "planted to everyone"] }).to_string()).unwrap();
        }
        // (controls: a short game's record and none at all send nothing; a game past a cap is sent cut)
        assert!(play(Some(1700), RAW_CAP, true).0.is_empty(), "under 30 s: nothing");
        assert!(play(None, RAW_CAP, true).0.is_empty(), "no record: nothing");
        let (none, _, _, _, traffic_off) = play(Some(2200), RAW_CAP, false);
        assert!(none.is_empty());
        assert_eq!(traffic_on, traffic_off, "every message and snapshot the same with the recorder as without it");
        let (cut, _, cut_raw, _, _) = play(Some(2200), 40_000, true);
        assert!(cut_raw <= 40_000, "kept what fits: {cut_raw}");
        let hl = u32::from_le_bytes(cut[0].1[6..10].try_into().unwrap()) as usize;
        let h: Value = serde_json::from_slice(&cut[0].1[10..10 + hl]).unwrap();
        assert_eq!(h["truncated"], json!(true));
        assert!(cut[0].1.len() < file.len());
        // (what a 40 s 4 v 4 holds: the raw stream and the gzip, for the report)
        println!("replay-keep: 4 v 4, {} ticks recorded: raw {raw_bytes} bytes, file {} bytes", 2400, file.len());
    }

    #[test]
    fn tick_rate_room_is_not_kept() {
        let play = |n: u32| -> bool {
            let mut room = room_4v4();
            room.sim.sub_n = n;
            let (tx, _rx) = sync_channel::<Job>(1024);
            let mut rec = Rec::new(tx);
            let mut sent = Sent::default();
            let info = |_: &Room| json!({ "id": "pub-wnam-ctf-t1", "name": "Public game", "mode": "ctf", "gravity": false, "private": false, "settings": {} });
            let mut ever = false;
            for _ in 0..1200u32 {
                room.step();
                let t = TickOut::make(&mut room, &mut sent, false);
                rec.on_tick(&room, &t, &sent, "pub-wnam-ctf-t1", &info);
                ever |= rec.recording();
            }
            ever
        };
        assert!(play(1), "a rate 60 room is kept");
        assert!(!play(3), "a tick rate room is not kept");
    }

    #[test]
    fn live_only_facts_left_out() {
        let list = r#"[{"id":1,"name":"Ann","team":1,"group":{"n":1,"name":"Friday crew","code":"abc123"},"sameNet":true,"afk":true},{"id":2,"name":"Mo","team":0,"watching":true,"typing":true}]"#;
        assert_eq!(kept_players(list), r#"[{"id":1,"name":"Ann","team":1,"group":{"n":1,"name":"Friday crew"},"afk":true},{"id":2,"name":"Mo","team":0,"typing":true}]"#);
        let msg = format!(r#"{{"t":"players","players":{list}}}"#);
        assert_eq!(kept_players_msg(&msg), r#"{"t":"players","players":[{"id":1,"name":"Ann","team":1,"group":{"n":1,"name":"Friday crew"},"afk":true},{"id":2,"name":"Mo","team":0,"typing":true}]}"#);
        // (a list naming none of them is not parsed; a name that is one of the words is a name, kept)
        assert!(matches!(kept_players(r#"[{"id":1,"name":"Ann"}]"#), Cow::Borrowed(_)));
        let named = r#"[{"id":1,"name":"watching","group":{"n":2,"name":"code"}}]"#;
        assert_eq!(kept_players(named), named);
        // (text that doesn't read keeps nobody: fail closed)
        assert_eq!(kept_players(r#"[{"sameNet":true"#), "[]");
        assert_eq!(kept_players_msg(r#"{"t":"players","players":[{"sameNet":tr"#), "");
        let play = |strip: bool| -> (String, String) {
            NO_STRIP.with(|c| c.set(!strip));
            let mut room = room_4v4();
            room.players[0].ext.grp = crate::room::groups::PGroup { n: 1, open: Some(("Friday crew".into(), "abc123".into())), lead: true, ..Default::default() };
            let (tx, rx) = sync_channel::<Job>(1024);
            let mut rec = Rec::new(tx);
            let mut sent = Sent::default();
            let info = |_: &Room| json!({ "id": "pub-wnam-ctf-t1", "name": "Public game", "mode": "ctf", "gravity": false, "private": false, "settings": {} });
            let mut pages = String::new();
            for k in 0..2400u32 {
                room.step();
                if k == 900 {
                    // (Ivy, a moderator, leaves play to watch: "Moderator watching" in the live list)
                    let i = room.players.iter().position(|p| p.name == "Ivy").unwrap();
                    room.players[i].ext.is_mod = true;
                    room.players[i].team = 0;
                }
                if k == 2300 {
                    let mut body = "{\"mapId\":\"flat-ctf\",\"mapName\":\"Flat\",\"mode\":\"ctf\",\"isPrivate\":false,\"result\":{\"score\":[2,1],\"winner\":1},\"ratedQueue\":\"ctf\",\"ticks\":2200}".to_string();
                    rec.on_record(&mut body);
                    room.end_out = Some(json!({ "t": "end", "result": { "winner": 1, "score": [2, 1] } }).to_string());
                    room.phase = crate::room::PHASE_ENDED;
                    room.phase_ends = room.tick + 600;
                }
                let t = TickOut::make(&mut room, &mut sent, false);
                rec.on_tick(&room, &t, &sent, "pub-wnam-ctf-t1", &info);
                for m in t.msgs.iter().filter(|m| kind_of(m) == "players") {
                    pages.push_str(m);
                }
            }
            drop(rec);
            let files = std::sync::Mutex::new(vec![]);
            pump_until_empty(rx, |p, f| {
                files.lock().unwrap().push((p, f));
                true
            });
            room.sim.free_world();
            NO_STRIP.with(|c| c.set(false));
            let files = files.into_inner().unwrap();
            assert_eq!(files.len(), 1, "one file");
            let file = &files[0].1;
            let hl = u32::from_le_bytes(file[6..10].try_into().unwrap()) as usize;
            let raw = miniz_oxide::inflate::decompress_to_vec(&file[10 + hl + 10..file.len() - 8]).unwrap();
            (String::from_utf8_lossy(&raw).into_owned(), pages)
        };
        let (kept, pages) = play(true);
        assert!(pages.contains("\"code\":\"abc123\"") && pages.contains("\"watching\":true"), "the pages get the live list");
        assert!(kept.contains("\"t\":\"init\"") && kept.contains("\"t\":\"players\"") && kept.contains("Friday crew"), "the file has the lists");
        assert!(!kept.contains("abc123") && !kept.contains("\"watching\""), "no join code or watching mark in the file");
        let (ctl, ctl_pages) = play(false);
        assert_eq!(pages, ctl_pages, "the pages' lists the same with the strip as without");
        assert!(ctl.contains("abc123") && ctl.contains("\"watching\":true"), "control: without the strip the file holds both");
    }

    fn pump_until_empty(rx: Receiver<Job>, sink: impl Fn(String, Vec<u8>) -> bool) {
        // (the senders are gone: pump returns when the queue is drained)
        pump(rx, sink);
    }
}
