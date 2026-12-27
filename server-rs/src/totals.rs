//! Running totals since this process started, for /healthz `totals` (feat health-totals): room ticks run, the
//! people and bots in them a tick, the time inside room steps, the payload bytes and snapshots sent and the bytes
//! read, rooms made, joins, the most rooms and people seen, and the sockets the room cut off by reason (`kicks`); with the process's own CPU time (read only when
//! /healthz asks) and two ratios to set beside the bench's rows (tools/live-totals.sh reads two answers and gives the
//! window's). Nothing here changes a game or a byte sent.
//!
//! One writer: the room loop's thread (net.rs serve) is the only one that adds, so each add is a relaxed load and
//! store (plain moves on x86_64 and arm64, no locked instruction) and still exact; a reader on any thread sees a
//! value at most one add behind. No allocation and no syscall on the tick's path.
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

pub struct Totals {
    pub room_ticks: AtomicU64,
    pub person_ticks: AtomicU64,
    pub bot_ticks: AtomicU64,
    /// microseconds inside room steps (net.rs: each room's step_room, timed as the tick budget times it)
    pub tick_us: AtomicU64,
    pub bytes_out: AtomicU64,
    pub bytes_in: AtomicU64,
    pub snapshots_out: AtomicU64,
    pub rooms_created: AtomicU64,
    pub joins: AtomicU64,
    pub peak_rooms: AtomicU64,
    pub peak_people: AtomicU64,
    /// sockets closed for their message budget (guard.rs Budget: "Too many messages. Disconnected.") and watchers
    pub kick_flood: AtomicU64,
}
pub static T: Totals = Totals {
    room_ticks: AtomicU64::new(0),
    person_ticks: AtomicU64::new(0),
    bot_ticks: AtomicU64::new(0),
    tick_us: AtomicU64::new(0),
    bytes_out: AtomicU64::new(0),
    bytes_in: AtomicU64::new(0),
    snapshots_out: AtomicU64::new(0),
    rooms_created: AtomicU64::new(0),
    joins: AtomicU64::new(0),
    peak_rooms: AtomicU64::new(0),
    peak_people: AtomicU64::new(0),
    kick_flood: AtomicU64::new(0),
};
static START: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

/// the process's start for uptime_s (net.rs serve, once)
pub fn start() {
    START.get_or_init(std::time::Instant::now);
}
#[inline(always)]
pub fn add(c: &AtomicU64, n: u64) {
    c.store(c.load(Relaxed).wrapping_add(n), Relaxed);
}
#[inline(always)]
pub fn peak(c: &AtomicU64, n: u64) {
    if n > c.load(Relaxed) {
        c.store(n, Relaxed);
    }
}

extern "C" {
    fn getrusage(who: i32, r: *mut [i64; 18]) -> i32;
}
/// this process's CPU time, user and system, ms (getrusage RUSAGE_SELF: all its threads; tv_usec is 32 bits on macOS)
pub fn cpu_ms() -> f64 {
    let mut ru = [0i64; 18];
    if unsafe { getrusage(0, &mut ru) } != 0 {
        return 0.0;
    }
    let us = |s: i64, u: i64| s as f64 * 1e3 + (u & 0xffff_ffff) as f64 / 1e3;
    us(ru[0], ru[1]) + us(ru[2], ru[3])
}

/// /healthz `totals`
pub fn json() -> serde_json::Value {
    let g = |c: &AtomicU64| c.load(Relaxed);
    let (ticks, people) = (g(&T.room_ticks), g(&T.person_ticks));
    let cpu = cpu_ms();
    let r3 = |x: f64| (x * 1000.0).round() / 1000.0;
    serde_json::json!({
        "room_ticks": ticks,
        "person_ticks": people,
        "bot_ticks": g(&T.bot_ticks),
        "cpu_ms": cpu.round() as u64,
        "tick_cpu_ms": g(&T.tick_us) / 1000,
        "uptime_s": START.get().map_or(0, |s| s.elapsed().as_secs()),
        "bytes_out": g(&T.bytes_out),
        "bytes_in": g(&T.bytes_in),
        "snapshots_out": g(&T.snapshots_out),
        "rooms_created": g(&T.rooms_created),
        "joins": g(&T.joins),
        "peak_rooms": g(&T.peak_rooms),
        "peak_people": g(&T.peak_people),
        "kicks": { "flood": g(&T.kick_flood) },
        // (the whole process's CPU over its room ticks, as the bench's cpuPerRoomTick; a person-second is 60 of their
        // ticks)
        "cpu_ms_per_room_tick": if ticks > 0 { serde_json::json!(r3(cpu / ticks as f64)) } else { serde_json::Value::Null },
        "bytes_out_per_person_s": if people > 0 { serde_json::json!((g(&T.bytes_out) as f64 * 60.0 / people as f64).round()) } else { serde_json::Value::Null },
        "kinds": kinds_json(),
    })
}

pub const KIND_CLASS: [&str; 3] = ["game", "egg", "hang"];
const KIND_SIZE: [&str; 6] = ["0", "1-2", "3-4", "5-8", "9-12", "13+"];
const KIND_N: usize = 3 * 6 * 2;
const KIND_F: [&str; 8] = ["room_ticks", "people_ticks", "watcher_ticks", "bot_ticks", "wt_ticks", "tick_us", "bytes_ws", "bytes_wt"];
thread_local! {
    /// (the room loop's thread is the only writer and /healthz's answer is made there too: net.rs status)
    static KINDS: std::cell::RefCell<[[u64; 8]; KIND_N]> = const { std::cell::RefCell::new([[0; 8]; KIND_N]) };
}
fn kind_at(class: usize, people: u64, watched: bool) -> usize {
    let size = if people == 0 { 0 } else { 1 + crate::nettally::net_bucket(people as usize) };
    (class.min(2) * 6 + size) * 2 + watched as usize
}
/// one room tick into its kind: class (KIND_CLASS), people playing with a socket, watchers (spectators),
/// bots, its sockets on WebTransport, the tick's time (us) and payload bytes handed since the last (WebSocket, WebTransport)
pub fn kind_tick(class: usize, people: u64, watchers: u64, bots: u64, on_wt: u64, us: u64, bytes: (u64, u64)) {
    KINDS.with(|k| {
        let mut k = k.borrow_mut();
        let row = &mut k[kind_at(class, people, watchers > 0)];
        for (i, v) in [1, people, watchers, bots, on_wt, us, bytes.0, bytes.1].into_iter().enumerate() {
            row[i] += v;
        }
    });
}
/// /healthz totals.kinds: every kind that ran a tick since the start, as "<class>-<people>[-w]": { field: count }
pub fn kinds_json() -> serde_json::Value {
    KINDS.with(|k| {
        let k = k.borrow();
        let mut m = serde_json::Map::new();
        for (i, row) in k.iter().enumerate().filter(|(_, r)| r[0] > 0) {
            let (class, size, watched) = (i / 12, (i / 2) % 6, i % 2 == 1);
            let f: serde_json::Map<String, serde_json::Value> = KIND_F.iter().zip(row.iter()).map(|(n, v)| (n.to_string(), (*v).into())).collect();
            m.insert(format!("{}-{}{}", KIND_CLASS[class], KIND_SIZE[size], if watched { "-w" } else { "" }), f.into());
        }
        m.into()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn totals_add_peak_and_read() {
        let c = AtomicU64::new(5);
        add(&c, 7);
        peak(&c, 3);
        assert_eq!(c.load(Relaxed), 12);
        peak(&c, 40);
        assert_eq!(c.load(Relaxed), 40);
        // (the process's own CPU: something, and never less on a second read)
        let a = cpu_ms();
        let mut x = 0u64;
        for i in 0..2_000_000u64 {
            x = x.wrapping_mul(31).wrapping_add(i);
        }
        std::hint::black_box(x);
        assert!(a > 0.0 && cpu_ms() >= a);
        let j = json();
        for k in ["room_ticks", "person_ticks", "bot_ticks", "cpu_ms", "tick_cpu_ms", "uptime_s", "bytes_out", "bytes_in", "snapshots_out", "rooms_created", "joins", "peak_rooms", "peak_people", "cpu_ms_per_room_tick", "bytes_out_per_person_s", "kicks"] {
            assert!(j.get(k).is_some(), "{k}");
        }
        assert!(j["kicks"]["flood"].is_u64());
        assert!(j["kinds"].is_object());
    }
    #[test]
    fn kinds_split_by_class_size_and_watchers() {
        assert_eq!(kinds_json(), serde_json::json!({}));
        // (a room of 8 on WebSocket, twice; one with 2 on WebTransport; a watched Hangout of 24; a bots room watched by 4)
        kind_tick(0, 8, 0, 0, 0, 120, (900, 0));
        kind_tick(0, 8, 0, 0, 2, 130, (700, 200));
        kind_tick(2, 24, 3, 0, 0, 400, (0, 0));
        kind_tick(0, 0, 4, 8, 0, 300, (50, 0));
        kind_tick(1, 12, 0, 0, 0, 200, (0, 0));
        let j = kinds_json();
        assert_eq!(j["game-5-8"], serde_json::json!({ "room_ticks": 2, "people_ticks": 16, "watcher_ticks": 0, "bot_ticks": 0, "wt_ticks": 2, "tick_us": 250, "bytes_ws": 1600, "bytes_wt": 200 }));
        assert_eq!(j["hang-13+-w"]["watcher_ticks"], 3);
        assert_eq!(j["game-0-w"]["bot_ticks"], 8);
        assert_eq!(j["egg-9-12"]["people_ticks"], 12);
        assert_eq!(j.as_object().unwrap().len(), 4);
    }
}
