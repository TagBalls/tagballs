//! Logging that can never end or stall the server (panics.rs's other half). std's println! panics when stdout is gone
//! (a closed pipe, journald restarting) and blocks while it's full (journald stalled), on the room loop's thread. Every
//! line here goes through `say!` (stdout) and `warn_line!` (stderr):
//! - `tb-rooms serve` (after `start`): the line goes on a bounded queue (QUEUE lines) to a thread of its own, which
//!   writes it and ignores any error; the queue full (the writer stuck on a stalled stdout), the line is dropped and
//!   counted (/healthz `logDropped`; a "log: N lines dropped" line once the writer gets through). The room loop never
//!   waits for a write: a try_send.
//! - every other command (compare, bench, replay, the checks' tools): written at once, errors ignored (a closed pipe
//!   ends the output, never the command with a panic).
//! The panic hook (panics.rs) writes its line the same way. Before a clean exit `flush` waits a moment for the queue.
use std::io::Write;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

/// lines waiting at most (a minute of a busy server's logging, a few hundred KB)
const QUEUE: usize = 4096;
static TX: OnceLock<SyncSender<(u8, String)>> = OnceLock::new();
/// lines dropped since the start (the queue full), lines queued and not yet written
static DROPPED: AtomicU64 = AtomicU64::new(0);
static WAITING: AtomicU64 = AtomicU64::new(0);

/// the writer thread, once (`tb-rooms serve`)
pub fn start() {
    if TX.get().is_some() {
        return;
    }
    let (tx, rx) = sync_channel::<(u8, String)>(QUEUE);
    let spawned = std::thread::Builder::new().name("log".into()).spawn(move || {
        let mut told = 0u64;
        for (fd, line) in rx {
            write_now(fd, &line);
            WAITING.fetch_sub(1, Ordering::SeqCst);
            // (lines dropped while it was stuck: said once it gets through)
            let d = DROPPED.load(Ordering::Relaxed);
            if d > told && WAITING.load(Ordering::SeqCst) == 0 {
                write_now(2, &format!("log: {} lines dropped (stdout was blocked or full)", d - told));
                told = d;
            }
        }
    });
    if spawned.is_ok() {
        let _ = TX.set(tx);
    }
}
fn write_now(fd: u8, line: &str) {
    // (errors ignored: a closed or failing stdout ends the logging, never the process)
    if fd == 2 {
        let mut e = std::io::stderr().lock();
        let _ = e.write_all(line.as_bytes());
        let _ = e.write_all(b"\n");
    } else {
        let mut o = std::io::stdout().lock();
        let _ = o.write_all(line.as_bytes());
        let _ = o.write_all(b"\n");
        let _ = o.flush();
    }
}
/// one line to stdout (1) or stderr (2): queued in `serve`, else written at once
pub fn line(fd: u8, s: String) {
    match TX.get() {
        Some(tx) => {
            WAITING.fetch_add(1, Ordering::SeqCst);
            if let Err(e) = tx.try_send((fd, s)) {
                WAITING.fetch_sub(1, Ordering::SeqCst);
                match e {
                    TrySendError::Full(_) => {
                        DROPPED.fetch_add(1, Ordering::Relaxed);
                    }
                    TrySendError::Disconnected((fd, s)) => write_now(fd, &s),
                }
            }
        }
        None => write_now(fd, &s),
    }
}
/// /healthz `logDropped`
pub fn dropped() -> u64 {
    DROPPED.load(Ordering::Relaxed)
}
/// before a clean exit: the queue written, waiting at most `most`
pub fn flush(most: Duration) {
    let t = Instant::now();
    while WAITING.load(Ordering::SeqCst) > 0 && t.elapsed() < most {
        std::thread::sleep(Duration::from_millis(5));
    }
}

/// TB_TEST_LOG=<n> (tools/log-check.ts only; never set on a box): n lines each turn of the room loop, a flood
pub fn test_lines() -> u32 {
    static N: OnceLock<u32> = OnceLock::new();
    *N.get_or_init(|| std::env::var("TB_TEST_LOG").ok().and_then(|v| v.parse().ok()).unwrap_or(0))
}

/// println!'s place: a line to stdout that can't panic or block the room loop
#[macro_export]
macro_rules! say {
    ($($t:tt)*) => { $crate::logq::line(1, format!($($t)*)) };
}
/// eprintln!'s place
#[macro_export]
macro_rules! warn_line {
    ($($t:tt)*) => { $crate::logq::line(2, format!($($t)*)) };
}
