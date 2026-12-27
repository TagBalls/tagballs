use bytes::Bytes;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::tcp::OwnedWriteHalf;
use tokio::sync::{mpsc, oneshot};
use web_transport_quinn::quinn;

/// shared/datagram.ts DG_MAX and roomTransport.ts DG_QUEUE (a quarter second of snapshots: past that they're stale)
pub const DG_MAX: usize = 1200;
pub const DG_QUEUE: usize = 16;
/// the most a page's datagram and one of its stream messages may be (roomTransport.ts; roomSockets.ts maxPayloadLength)
const UP_DG_MAX: usize = 64;
const UP_MSG_MAX: usize = 4096;
/// QUIC connections open at once, handshakes included (WT_MAX_CONNS). Sized to the unit's memory cap, not to
/// roomTransport.ts's maxConnections (4,000): before its room takes it a connection can make this process hold at most
/// its receive windows (RECV_WINDOW of stream data, DG_RECV of datagrams), quinn's own state and the local socket,
/// about 150 KB in all, so 400 of them are about 60 MB of the unit's 300 MB whatever their clients send. (A seated
/// page's stream queue can hold STREAM_MOST more, but seats are the rooms' to give: tickets.)
const MAX_CONNS: u32 = 400;
/// what a client may make this side buffer: stream data on the whole connection and on one stream (a page's messages
/// are at most 4096 bytes), datagrams waiting to be read (its inputs are at most 64 bytes)
const RECV_WINDOW: u32 = 64 * 1024;
const STREAM_WINDOW: u32 = 16 * 1024;
const DG_RECV: usize = 16 * 1024;
/// streams a client may hold open: HTTP/3's control and QPACK streams and one to spare; the CONNECT request and the
/// page's one stream. Nothing more is needed before or after CONNECT.
const UNI_STREAMS: u32 = 4;
const BIDI_STREAMS: u32 = 2;
/// the QUIC and HTTP/3 handshakes and the CONNECT request, at most
const HANDSHAKE: Duration = Duration::from_secs(5);
/// a page's datagrams over 64 bytes are dropped (roomTransport.ts); this many and the session is closed
const BIG_DG_MOST: u32 = 16;
/// UDP packets a second from one session before it is dropped: two seconds in a row over it (a game's session sends
/// about 70)
const PACKETS_MOST: u64 = 600;
/// quinn's buffer of datagrams waiting to go, in bytes (DG_QUEUE of DG_MAX fit with room to spare: the count is kept
/// here, so quinn itself never has to drop one)
const DG_BUF: usize = 64 * 1024;
/// the stream's bytes waiting to go to a page that isn't reading: past it the session is dropped (net.rs MAX_OUT)
const STREAM_MOST: usize = 1 << 20;
const NO_DAYS: i64 = i64::MIN;

struct State {
    port: u16,
    listening: AtomicBool,
    /// the certificate's SHA-256, offered only with TB_WT_HASH=1 (a certificate of its own: tests and local runs)
    hash: Mutex<Option<Vec<u8>>>,
    cert_days: AtomicI64,
    secret: String,
    /// sessions open now, taken since the start, and snapshots dropped for backpressure (WT_DEBUG prints them)
    open: AtomicUsize,
    taken: AtomicU64,
    dropped: AtomicU64,
    /// connections open now (handshakes included); addresses asked to prove themselves (Retry); connections refused
    /// before any handshake work (this address's or the process's limit); sessions dropped for a flood of packets or
    /// of oversized datagrams
    conns: AtomicUsize,
    retried: AtomicU64,
    refused: AtomicU64,
    flooded: AtomicU64,
    io: [AtomicU64; IO_N],
}
/// wtStats.io's fields, in order: UDP packets out and in, send calls (sendmsg, each one or more packets by GSO), bytes
/// out and in, ACK frames out and in, DATAGRAM frames out and in, packets lost; the bridge's reads of the room's
/// socket and frames it passed up (written to it, or put in the pipe up); datagrams handed to quinn; datagrams up dropped
const IO_NAMES: [&str; IO_N] = ["udpTx", "udpRx", "txCalls", "bytesTx", "bytesRx", "acksTx", "acksRx", "dgTx", "dgRx", "lost", "bridgeReads", "bridgeWrites", "dgHanded", "upDrop"];
const IO_N: usize = 14;
const IO_BRIDGE_R: usize = 10;
const IO_BRIDGE_W: usize = 11;
const IO_DG: usize = 12;
/// the page's datagrams dropped on a full pipe up (UP_MOST)
const IO_UP_DROP: usize = 13;
fn io_add(k: usize, n: u64) {
    if let Some(s) = STATE.get() {
        s.io[k].fetch_add(n, Ordering::Relaxed);
    }
}
/// a session's quinn counts as wtStats.io's first ten fields
fn io_of(c: &quinn::ConnectionStats) -> [u64; 10] {
    [c.udp_tx.datagrams, c.udp_rx.datagrams, c.udp_tx.ios, c.udp_tx.bytes, c.udp_rx.bytes, c.frame_tx.acks, c.frame_rx.acks, c.frame_tx.datagram, c.frame_rx.datagram, c.path.lost_packets]
}
/// what a session's counts moved since `last`, into the sums
fn io_take(conn: &quinn::Connection, last: &mut [u64; 10]) {
    let now = io_of(&conn.stats());
    for k in 0..10 {
        io_add(k, now[k].saturating_sub(last[k]));
    }
    *last = now;
}
static STATE: OnceLock<State> = OnceLock::new();

/// The room's bytes to a session without the loopback socket: the session's socket is still the local
/// WebSocket (the join, the guard, the takeover, the page's messages up and the close are its code, as before), but once
/// the room has taken it (its upgrade, net.rs), everything the room writes to it, the 101 first, is put here instead of
/// written to the socket, and read here without a read of the socket: a room tick's snapshot for a session costs a
/// lock and a copy, not a write(2) on the room's thread, the kernel's TCP both ways and a read(2) on this thread. The
/// socket stays open for the page's messages up and for the room's close (its end: what is here is read first). The
/// bytes are the same WebSocket frames, read by the same code (`down`). TB_WT_PIPE=0 (measurements only): the socket
/// carries them, as before.
pub struct Pipe {
    buf: Mutex<Vec<u8>>,
    wake: tokio::sync::Notify,
    /// itself, for the wake list (set at birth, `Pipe::new`)
    me: std::sync::Weak<Pipe>,
    /// the page's messages for the room (wt-eff-10, `push_up`): whole WebSocket frames, in the order this side took
    /// them; the room's loop reads them where it read the socket (net.rs pull, `take_up`)
    up: Mutex<Vec<u8>>,
    /// the room's socket that reads `up`: its slot and its serial (net.rs, `bind`); u64::MAX until then
    conn: AtomicU64,
    serial: AtomicU64,
    /// `stream_in` waits here while `up` is past UP_MOST, woken by the room's `take_up`
    up_room: tokio::sync::Notify,
    up_wait: AtomicBool,
}
/// The page's messages up without the loopback socket (wt-eff-10): every frame `datagrams_in` and `stream_in` wrote to
/// the room's socket (a write(2) on this thread, the kernel's TCP both ways, a read(2) on the room's thread, per input)
/// goes into the session's pipe instead, and the pipe's socket joins UP_LIST; the room's thread is woken by one write to
/// its poll's waker (UP_WAKER) while UP_DUE is false, so a burst of inputs from many sessions costs one wake of the
/// room, which reads each listed socket as if it said readable (its read limits, its late list). The socket still
/// carries the join, the 101 and the close. TB_WT_UP=0 (measurements only): the socket carries them, as before.
static UP_LIST: Mutex<Vec<(usize, u64)>> = Mutex::new(Vec::new());
static UP_DUE: AtomicBool = AtomicBool::new(false);
static UP_WAKER: OnceLock<mio::Waker> = OnceLock::new();
/// the most a pipe holds for the room: past it a datagram is dropped (as quinn's own receive buffer drops them) and the
/// stream waits (its flow control holds the page back, as a full socket did). r2 P3-1: the old path's bound, the room
/// socket's default receive window (Linux tcp_rmem 131072, half of it data: 64 KB; measured, a flooding session's
/// loopback backlog stayed under it); it was 256 KB, and the Vec's doubling and the room's buffer took a flooding
/// session to 1.5 to 1.8 MB
const UP_MOST: usize = 64 * 1024;
/// a pipe up that held more than this is given back when the room empties it (a page's usual burst fits in it)
const UP_KEEP: usize = 16 * 1024;
/// net.rs pull: the most the room takes from a pipe up at once, its socket read's buffer
pub const UP_TAKE: usize = 16 * 1024;
/// /healthz `wtStats.upPeak`: the most one pipe up has held at once since the start (never past UP_MOST), and
/// `wtStats.upMem`: the memory every pipe up holds now (their buffers' capacity; 0 once their sessions are gone).
/// Written only when a peak rises or a buffer grows or is freed, not on each frame (tests/wt.rs wt_up_flood_bound)
static UP_PEAK: AtomicUsize = AtomicUsize::new(0);
static UP_MEM: AtomicUsize = AtomicUsize::new(0);
/// net.rs, once its poll is made: the waker of the room's loop (its token is the loop's)
pub fn set_up_waker(w: mio::Waker) {
    let _ = UP_WAKER.set(w);
}
/// whether a session's messages up go by its pipe (the room's waker set, TB_WT_UP not 0)
fn up_on() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    UP_WAKER.get().is_some() && *ON.get_or_init(|| std::env::var("TB_WT_UP").as_deref() != Ok("0"))
}
/// net.rs, each turn of the loop: the sockets whose pipes went from empty to holding since the last call (slot,
/// serial), in the order they did; empty at once when none did
pub fn up_due(into: &mut Vec<(usize, u64)>) {
    if !UP_DUE.load(Ordering::Acquire) {
        return;
    }
    // (cleared before the list is taken: a push after it wakes the loop again, one before it is in the list taken)
    UP_DUE.store(false, Ordering::SeqCst);
    std::mem::swap(&mut *crate::panics::lock(&UP_LIST), into);
}
/// the pipes that went from empty to holding since the last `wake`, and whether there are any (a cheap test a loop)
static WAKE_LIST: Mutex<Vec<std::sync::Weak<Pipe>>> = Mutex::new(Vec::new());
static WAKE_DUE: AtomicBool = AtomicBool::new(false);
/// the wt thread's one task that hands the room's wake to each pipe on the list
static WAKER: tokio::sync::Notify = tokio::sync::Notify::const_new();
/// net.rs, once a loop of the room's thread (after a tick's writes and before it waits): the pipes written since the
/// last call are woken by one wake of the wt thread. Never blocks (a lock held for a swap)
pub fn wake() {
    if WAKE_DUE.swap(false, Ordering::AcqRel) {
        WAKER.notify_one();
    }
}
/// (the wake list's task on the wt thread: `wake`)
async fn waker() {
    let mut list = Vec::new();
    loop {
        WAKER.notified().await;
        std::mem::swap(&mut *crate::panics::lock(&WAKE_LIST), &mut list);
        for p in list.drain(..) {
            if let Some(p) = p.upgrade() {
                p.wake.notify_one();
            }
        }
    }
}
fn wake_each() -> bool {
    static EACH: OnceLock<bool> = OnceLock::new();
    *EACH.get_or_init(|| std::env::var("TB_WT_WAKE").as_deref() == Ok("each"))
}
/// the most a pipe holds before the room counts its session too slow (net.rs MAX_OUT)
const PIPE_MOST: usize = 1 << 20;
impl Pipe {
    fn new() -> Arc<Pipe> {
        Arc::new_cyclic(|me| Pipe {
            buf: Mutex::new(Vec::new()),
            wake: tokio::sync::Notify::new(),
            me: me.clone(),
            up: Mutex::new(Vec::new()),
            conn: AtomicU64::new(u64::MAX),
            serial: AtomicU64::new(u64::MAX),
            up_room: tokio::sync::Notify::new(),
            up_wait: AtomicBool::new(false),
        })
    }
    /// net.rs, at the upgrade that took this pipe: the socket (slot, serial) that reads what comes up by it
    pub fn bind(&self, slot: usize, serial: u64) {
        self.serial.store(serial, Ordering::Relaxed);
        self.conn.store(slot as u64, Ordering::Release);
    }
    /// a frame for the room (this thread); false when past UP_MOST (nothing taken)
    fn push_up(&self, f: &[u8]) -> bool {
        let mut g = crate::panics::lock(&self.up);
        if g.len() + f.len() > UP_MOST {
            return false;
        }
        let was_empty = g.is_empty();
        // (grown by doubling, never past UP_MOST: the pipe's own memory is at most UP_MOST, r2 P3-1)
        if g.capacity() < g.len() + f.len() {
            let (len, cap) = (g.len(), g.capacity());
            let want = (len + f.len()).next_power_of_two().clamp(256, UP_MOST);
            g.reserve_exact(want - len);
            UP_MEM.fetch_add(g.capacity() - cap, Ordering::Relaxed);
        }
        g.extend_from_slice(f);
        if g.len() > UP_PEAK.load(Ordering::Relaxed) {
            UP_PEAK.fetch_max(g.len(), Ordering::Relaxed);
        }
        drop(g);
        let slot = self.conn.load(Ordering::Acquire);
        if was_empty && slot != u64::MAX {
            crate::panics::lock(&UP_LIST).push((slot as usize, self.serial.load(Ordering::Relaxed)));
            if !UP_DUE.swap(true, Ordering::SeqCst) {
                if let Some(w) = UP_WAKER.get() {
                    let _ = w.wake();
                }
            }
        }
        true
    }
    /// a stream's frame for the room: waits while the pipe is past UP_MOST (the room's `take_up` wakes it)
    async fn push_up_wait(&self, f: &[u8]) {
        while !self.push_up(f) {
            // (a permit from a take between the push and the wait is kept by the Notify: no lost wake)
            self.up_wait.store(true, Ordering::SeqCst);
            if self.push_up(f) {
                return;
            }
            self.up_room.notified().await;
        }
    }
    /// net.rs pull (the room's thread): at most `most` bytes of what came up, in order, appended to `into` (as a read of
    /// the socket took at most its buffer); its length. Emptied, a pipe past UP_KEEP gives its memory back
    pub fn take_up(&self, into: &mut Vec<u8>, most: usize) -> usize {
        let mut g = crate::panics::lock(&self.up);
        let n = g.len().min(most);
        if n > 0 {
            into.extend_from_slice(&g[..n]);
            if n == g.len() {
                g.clear();
                if g.capacity() > UP_KEEP {
                    UP_MEM.fetch_sub(g.capacity(), Ordering::Relaxed);
                    *g = Vec::new();
                }
            } else {
                g.drain(..n);
            }
        }
        drop(g);
        if n > 0 && self.up_wait.swap(false, Ordering::SeqCst) {
            self.up_room.notify_one();
        }
        n
    }
    /// whether something waits to go up (net.rs: a socket held by its read limits stays in the late list)
    pub fn up_waiting(&self) -> bool {
        !crate::panics::lock(&self.up).is_empty()
    }
    /// what came up, dropped unread (net.rs: a lingering close)
    pub fn drop_up(&self) {
        crate::panics::lock(&self.up).clear();
        if self.up_wait.swap(false, Ordering::SeqCst) {
            self.up_room.notify_one();
        }
    }
    /// the room's bytes for its session; false when past PIPE_MOST (the room closes the socket, as past MAX_OUT)
    pub fn push(&self, b: &[u8]) -> bool {
        let mut g = crate::panics::lock(&self.buf);
        if g.len() + b.len() > PIPE_MOST {
            return false;
        }
        let was_empty = g.is_empty();
        g.extend_from_slice(b);
        drop(g);
        // (one wake while it has bytes: the reader takes them all before it waits again. Not here: the pipe joins the
        // wake list, and the room's thread wakes them all at once (`wake`), once a loop: one wake of this thread a room
        // tick, not one a session (each was a write(2) to tokio's eventfd and, on one core, a switch to this thread and
        // back). TB_WT_WAKE=each: a wake a push, measurements only)
        if was_empty {
            if wake_each() {
                self.wake.notify_one();
            } else {
                crate::panics::lock(&WAKE_LIST).push(self.me.clone());
                WAKE_DUE.store(true, Ordering::Release);
            }
        }
        true
    }
    /// what the room put here, swapped for `spare` (emptied): no allocation once both have grown
    fn take(&self, spare: &mut Vec<u8>) {
        spare.clear();
        std::mem::swap(&mut *crate::panics::lock(&self.buf), spare);
    }
}
impl Drop for Pipe {
    fn drop(&mut self) {
        let cap = self.up.get_mut().map_or_else(|e| e.into_inner().capacity(), |g| g.capacity());
        UP_MEM.fetch_sub(cap, Ordering::Relaxed);
    }
}
static PIPES: OnceLock<Mutex<std::collections::HashMap<u64, Arc<Pipe>>>> = OnceLock::new();
static PIPE_N: AtomicU64 = AtomicU64::new(1);
fn pipes() -> &'static Mutex<std::collections::HashMap<u64, Arc<Pipe>>> {
    PIPES.get_or_init(|| Mutex::new(std::collections::HashMap::new()))
}
/// net.rs, at the upgrade of a marked socket: its session's pipe, by the `x-tb-wt-pipe` header this side sent (taken
/// once); None: the socket carries the room's bytes
pub fn take_pipe(given: Option<&str>) -> Option<Arc<Pipe>> {
    let n: u64 = given?.parse().ok()?;
    crate::panics::lock(pipes()).remove(&n)
}
/// (TB_WT_PIPE=0: none made, measurements only)
fn pipe_on() -> bool {
    std::env::var("TB_WT_PIPE").as_deref() != Ok("0")
}

/// shared/transportLive.ts WEBTRANSPORT: on unless TB_WT=0
fn switch_on() -> bool {
    std::env::var("TB_WT").as_deref() != Ok("0")
}
/// the room's offer to a page that said it can dial WebTransport (server/wtOffer.ts): the UDP port, and the
/// certificate's hash for a certificate of its own; None while nothing listens
pub fn offer() -> Option<(u16, Option<Vec<u8>>)> {
    let s = STATE.get()?;
    if !s.listening.load(Ordering::SeqCst) {
        return None;
    }
    Some((s.port, crate::panics::lock(&s.hash).clone()))
}
/// /healthz `wt`: listening here
pub fn listening() -> bool {
    STATE.get().map_or(false, |s| s.listening.load(Ordering::SeqCst))
}
/// /healthz `certDays`: the days left of WebTransport's certificate (roomHost.ts certDaysOf), None without one
pub fn cert_days() -> Option<i64> {
    STATE.get().map(|s| s.cert_days.load(Ordering::SeqCst)).filter(|d| *d != NO_DAYS)
}
/// /healthz `wtStats` (not in the Node room's answer): what the listener holds and what it turned away
pub fn stats_json() -> Option<String> {
    let s = STATE.get()?;
    let mut io = IO_NAMES.iter().zip(&s.io).map(|(k, v)| format!("\"{k}\":{}", v.load(Ordering::Relaxed))).collect::<Vec<_>>().join(",");
    // (the batching socket's, wtio.rs: sendmmsg calls and the packets they sent, packets dropped on a full buffer,
    // receive calls; all 0 on quinn's own socket, TB_WT_MMSG=0)
    let w = [("mmsgCalls", &crate::wtio::MMSG_CALLS), ("mmsgPkts", &crate::wtio::MMSG_PKTS), ("mmsgDrop", &crate::wtio::MMSG_DROP), ("rxCalls", &crate::wtio::RX_CALLS)];
    for (k, v) in w {
        io.push_str(&format!(",\"{k}\":{}", v.load(Ordering::Relaxed)));
    }
    Some(format!("{{\"upPeak\":{},\"upMem\":{},\"conns\":{},\"sessions\":{},\"taken\":{},\"retried\":{},\"refused\":{},\"flooded\":{},\"dropped\":{},\"io\":{{{io}}}}}", UP_PEAK.load(Ordering::Relaxed), UP_MEM.load(Ordering::Relaxed), s.conns.load(Ordering::Relaxed), s.open.load(Ordering::Relaxed), s.taken.load(Ordering::Relaxed), s.retried.load(Ordering::Relaxed), s.refused.load(Ordering::Relaxed), s.flooded.load(Ordering::Relaxed), s.dropped.load(Ordering::Relaxed)))
}
/// a local socket's `x-tb-wt` header names this process's secret: a session's socket, made here
pub fn marked(given: Option<&str>) -> bool {
    match (STATE.get(), given) {
        (Some(s), Some(g)) => !s.secret.is_empty() && crate::ticket::key_ok(g, &s.secret),
        _ => false,
    }
}
/// the wire answer's `wt` (room.ts 'wire'): `{"port":4433}` or with the hash
pub fn offer_json() -> Option<String> {
    let (port, hash) = offer()?;
    Some(match hash {
        // (`mk`: this room gives move keys, ticket.rs MoveKeys, FEATS wt-move-key: a page moves mid-game only then)
        // (`mb`: and takes a move back to a WebSocket by one, FEATS wt-move-back: a page offers the way back only then)
        Some(h) => format!("{{\"port\":{port},\"hash\":[{}],\"mk\":1,\"mb\":1}}", h.iter().map(|b| b.to_string()).collect::<Vec<_>>().join(",")),
        None => format!("{{\"port\":{port},\"mk\":1,\"mb\":1}}"),
    })
}

/// roomHost.ts: WebTransport for this process when the switch is on and WT_CERT and WT_KEY are set. Tried at once and
/// then every minute until it listens (a new server's certificate comes after its first start); never while finishing
/// games (`draining`). Returns at once; everything runs on the "wt" thread.
pub fn start(port: u16, draining: fn() -> bool) {
    let (Ok(cert), Ok(key)) = (std::env::var("WT_CERT"), std::env::var("WT_KEY")) else { return };
    if !switch_on() || cert.is_empty() || key.is_empty() {
        return;
    }
    // (4433 + PORT - 8790, roomHost.ts; a port under 8790 has no default)
    let udp = std::env::var("WT_PORT").ok().and_then(|p| p.parse::<u16>().ok()).or_else(|| (4433u32 + port as u32).checked_sub(8790).and_then(|p| u16::try_from(p).ok()));
    let Some(udp) = udp.filter(|p| *p > 0) else {
        warn_line!("WebTransport: no UDP port (WT_PORT) for port {port}");
        return;
    };
    let mut rnd = [0u8; 16];
    let secret = match std::fs::File::open("/dev/urandom").and_then(|mut f| std::io::Read::read_exact(&mut f, &mut rnd)) {
        Ok(()) => rnd.iter().map(|b| format!("{b:02x}")).collect(),
        Err(_) => String::new(),
    };
    let _ = STATE.set(State { port: udp, listening: AtomicBool::new(false), hash: Mutex::new(None), cert_days: AtomicI64::new(NO_DAYS), secret, open: AtomicUsize::new(0), taken: AtomicU64::new(0), dropped: AtomicU64::new(0), conns: AtomicUsize::new(0), retried: AtomicU64::new(0), refused: AtomicU64::new(0), flooded: AtomicU64::new(0), io: Default::default() });
    let bind = std::env::var("WT_BIND").unwrap_or_else(|_| "0.0.0.0".into());
    let threads: usize = std::env::var("WT_THREADS").ok().and_then(|v| v.parse().ok()).filter(|n| (1..=8).contains(n)).unwrap_or(1);
    let spawned = std::thread::Builder::new().name("wt".into()).spawn(move || {
        let rt = if threads > 1 { tokio::runtime::Builder::new_multi_thread().worker_threads(threads).thread_name("wt").enable_all().build() } else { tokio::runtime::Builder::new_current_thread().enable_all().build() };
        match rt {
            // (a panic in the listener's own loop ends that loop only: counted, nothing listens a moment, and it starts
            // again; panics.rs)
            Ok(rt) => rt.block_on(async move {
                // (the room's wakes for its pipes: `wake`)
                tokio::spawn(waker());
                loop {
                    let r = tokio::spawn(run(port, udp, bind.clone(), cert.clone(), key.clone(), draining)).await;
                    match r {
                        Err(e) if e.is_panic() => {
                            crate::panics::note();
                            if let Some(st) = STATE.get() {
                                st.listening.store(false, Ordering::SeqCst);
                            }
                            say!("WebTransport listener: panic: {}; starting again", crate::panics::text(e.into_panic().as_ref()));
                            tokio::time::sleep(Duration::from_secs(1)).await;
                        }
                        _ => break,
                    }
                }
            }),
            Err(e) => warn_line!("WebTransport did not start: {e}"),
        }
    });
    if let Err(e) = spawned {
        warn_line!("WebTransport did not start: {e}");
    }
}

fn mtime(path: &str) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}
fn env_ms(k: &str, d: u64) -> Duration {
    Duration::from_millis(std::env::var(k).ok().and_then(|v| v.parse().ok()).filter(|v| *v > 0).unwrap_or(d))
}

/// the certificate and key as quinn's server settings, the certificate's hash and its days left
fn load(cert: &str, key: &str) -> Result<(quinn::ServerConfig, Vec<u8>, Option<i64>), String> {
    use rustls::pki_types::pem::PemObject;
    use rustls::pki_types::{CertificateDer, PrivateKeyDer};
    let chain: Vec<CertificateDer<'static>> = CertificateDer::pem_file_iter(cert).map_err(|e| e.to_string())?.collect::<Result<_, _>>().map_err(|e| e.to_string())?;
    if chain.is_empty() {
        return Err("no certificate in WT_CERT".into());
    }
    let k = PrivateKeyDer::from_pem_file(key).map_err(|e| e.to_string())?;
    let hash = crate::ticket::sha256(&[chain[0].as_ref()]).to_vec();
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    let days = not_after_ms(chain[0].as_ref()).map(|t| ((t - now) / 864e5).floor() as i64);
    let mut tls = rustls::ServerConfig::builder_with_provider(Arc::new(rustls::crypto::ring::default_provider()))
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_no_client_auth()
        .with_single_cert(chain, k)
        .map_err(|e| e.to_string())?;
    tls.alpn_protocols = vec![web_transport_quinn::ALPN.as_bytes().to_vec()];
    let quic: quinn::crypto::rustls::QuicServerConfig = tls.try_into().map_err(|_| "TLS 1.3 is missing".to_string())?;
    let mut cfg = quinn::ServerConfig::with_crypto(Arc::new(quic));
    let mut t = quinn::TransportConfig::default();
    // (what a client can make this side hold is bounded here, before and after CONNECT: MAX_CONNS's sum; an idle
    // session is gone in 30 s)
    t.max_concurrent_bidi_streams(BIDI_STREAMS.into());
    t.max_concurrent_uni_streams(UNI_STREAMS.into());
    t.stream_receive_window(STREAM_WINDOW.into());
    t.receive_window(RECV_WINDOW.into());
    t.send_window((STREAM_MOST + 256 * 1024) as u64);
    t.datagram_receive_buffer_size(Some(DG_RECV));
    t.datagram_send_buffer_size(DG_BUF);
    t.max_idle_timeout(Some(Duration::from_secs(30).try_into().unwrap()));
    t.keep_alive_interval(Some(Duration::from_secs(10)));
    // (WT_CC=bbr: quinn's BBR in place of its default, CUBIC; for a measurement)
    if std::env::var("WT_CC").as_deref() == Ok("bbr") {
        t.congestion_controller_factory(Arc::new(quinn::congestion::BbrConfig::default()));
    }
    // (WT_ACKF=<packets>,<ms>: ask the page's QUIC to acknowledge every this many packets or after this long, the ACK
    // frequency extension, draft-ietf-quic-ack-frequency, where the peer supports it; for a measurement)
    if let Ok(v) = std::env::var("WT_ACKF") {
        let mut it = v.split(',').map(|x| x.trim().parse::<u32>().ok());
        if let (Some(Some(n)), Some(Some(ms))) = (it.next(), it.next()) {
            let mut a = quinn::AckFrequencyConfig::default();
            a.ack_eliciting_threshold(quinn::VarInt::from_u32(n)).max_ack_delay(Some(Duration::from_millis(ms.into())));
            t.ack_frequency_config(Some(a));
        }
    }
    cfg.transport_config(Arc::new(t));
    // (connections waiting for this loop to take them: few, with little buffered for each; it never waits)
    cfg.max_incoming(256);
    cfg.incoming_buffer_size(64 * 1024);
    cfg.incoming_buffer_size_total(4 * 1024 * 1024);
    let mut tokens = quinn::ValidationTokenConfig::default();
    tokens.sent(0);
    cfg.validation_token_config(tokens);
    Ok((cfg, hash, days))
}

async fn run(port: u16, udp: u16, bind: String, cert: String, key: String, draining: fn() -> bool) {
    let st = STATE.get().unwrap();
    let retry = env_ms("WT_RETRY_MS", 60_000);
    let mut said = false;
    // (tried again every minute until it listens; /healthz says wt: true once it does)
    let (endpoint, mut at) = loop {
        if !draining() {
            let made = load(&cert, &key).and_then(|(cfg, hash, days)| {
                let addr: std::net::SocketAddr = format!("{bind}:{udp}").parse().map_err(|_| format!("WT_BIND {bind} is not an address"))?;
                // (sends batched in sendmmsg(2) calls, wtio.rs; TB_WT_MMSG=0 quinn's own socket)
                let ep = crate::wtio::endpoint(cfg, addr).map_err(|e| e.to_string())?;
                Ok((ep, hash, days))
            });
            match made {
                Ok((ep, hash, days)) => {
                    *crate::panics::lock(&st.hash) = (std::env::var("TB_WT_HASH").as_deref() == Ok("1")).then_some(hash);
                    st.cert_days.store(days.unwrap_or(NO_DAYS), Ordering::SeqCst);
                    st.listening.store(true, Ordering::SeqCst);
                    say!("WebTransport on udp {udp}");
                    break (ep, mtime(&cert));
                }
                Err(e) => {
                    if !said {
                        say!("WebTransport: not yet ({e}); trying again every minute");
                    }
                    said = true;
                }
            }
        }
        tokio::time::sleep(retry).await;
    };
    // a renewed certificate: read again (sessions open carry on; new ones get the new one)
    let ep2 = endpoint.clone();
    tokio::spawn(async move {
        let every = env_ms("WT_RELOAD_MS", 60_000);
        let mut n = 0u64;
        loop {
            tokio::time::sleep(every).await;
            n += 1;
            let m = mtime(&cert);
            if m != at && m.is_some() {
                match load(&cert, &key) {
                    Ok((cfg, hash, days)) => {
                        at = m;
                        ep2.set_server_config(Some(cfg));
                        if crate::panics::lock(&st.hash).is_some() {
                            *crate::panics::lock(&st.hash) = Some(hash);
                        }
                        st.cert_days.store(days.unwrap_or(NO_DAYS), Ordering::SeqCst);
                        say!("WebTransport certificate read again");
                    }
                    Err(e) => warn_line!("WebTransport certificate: {e}"),
                }
            } else if n % 60 == 0 {
                // (its days left, for /healthz)
                if let Some(d) = std::fs::read(&cert).ok().and_then(|pem| pem_first_der(&pem)).and_then(|der| not_after_ms(&der)) {
                    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
                    st.cert_days.store(((d - now) / 864e5).floor() as i64, Ordering::SeqCst);
                }
            }
        }
    });
    if std::env::var("WT_DEBUG").is_ok() {
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(10)).await;
                say!("WebTransport: {}", stats_json().unwrap_or_default());
            }
        });
    }
    // Before any handshake work on a new connection (as the guard is before any work on a socket, guard.rs):
    // - an address that hasn't proved it is the sender's is asked to (a Retry: one more round trip for the page, and a
    //   spoofed address never holds a place);
    // - then this address's connections open and new ones a second, and the process's in all (MAX_CONNS), are counted.
    //   The per-address limits sit above the room's own (guard.rs GUARD), so a
    //   page past the room's hears the room's 1013 "busy", as on the Node room, and only a flood is refused here.
    let on = std::env::var("TB_HOST_GUARD").as_deref() != Ok("0");
    let most: u32 = std::env::var("WT_MAX_CONNS").ok().and_then(|v| v.parse().ok()).filter(|n| *n > 0).unwrap_or(MAX_CONNS);
    let g = crate::guard::GUARD;
    let guard = Arc::new(Mutex::new(crate::guard::room_guard(true, crate::guard::Limits { per_ip: if on { g.per_ip + 8 } else { u32::MAX }, burst: if on { g.burst * 2.0 } else { f64::MAX }, per_sec: if on { g.per_sec * 2.0 } else { 0.0 }, sockets: most })));
    let now_ms = || std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    let mut swept = std::time::Instant::now();
    while let Some(inc) = endpoint.accept().await {
        if !inc.remote_address_validated() {
            st.retried.fetch_add(1, Ordering::Relaxed);
            if inc.may_retry() {
                let _ = inc.retry();
            } else {
                inc.ignore();
            }
            continue;
        }
        let ip = match inc.remote_address().ip() {
            std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |a| a.to_string()),
            a => a.to_string(),
        };
        if swept.elapsed() >= Duration::from_secs(1) {
            swept = std::time::Instant::now();
            crate::panics::lock(&guard).sweep(now_ms());
        }
        if crate::panics::lock(&guard).admit(&ip, now_ms()).is_some() {
            st.refused.fetch_add(1, Ordering::Relaxed);
            inc.refuse();
            continue;
        }
        st.conns.fetch_add(1, Ordering::Relaxed);
        let guard = guard.clone();
        tokio::spawn(async move {
            // (the connection's work in a task of its own: a panic there ends that session alone, counted, and its
            // place in the counts and the guard is given back all the same; panics.rs)
            let work = tokio::spawn(async move {
                if let Ok(connecting) = inc.accept() {
                    let req = tokio::time::timeout(HANDSHAKE, async {
                        let conn = connecting.await.ok()?;
                        let c2 = conn.clone();
                        match web_transport_quinn::Request::accept(conn).await {
                            Ok(r) => Some(r),
                            Err(_) => {
                                c2.close(0u32.into(), b"");
                                None
                            }
                        }
                    })
                    .await;
                    if let Ok(Some(req)) = req {
                        st.open.fetch_add(1, Ordering::Relaxed);
                        let _open = Given(&st.open);
                        session(req, port).await;
                    }
                }
            });
            if let Err(e) = work.await {
                if e.is_panic() {
                    crate::panics::note();
                    say!("WebTransport session: panic: {}; that session ends, the rest go on", crate::panics::text(e.into_panic().as_ref()));
                }
            }
            st.conns.fetch_sub(1, Ordering::Relaxed);
            crate::panics::lock(&guard).release(&ip);
        });
    }
}

/// a pipe the room never took leaves the list with its session
struct Unlist(Option<u64>);
impl Drop for Unlist {
    fn drop(&mut self) {
        if let Some(n) = self.0 {
            crate::panics::lock(pipes()).remove(&n);
        }
    }
}
/// a count given back when dropped, a panic's unwinding too (it never panics itself)
struct Given<'a>(&'a AtomicUsize);
impl Drop for Given<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}
/// one of a session's tasks: a panic in it is counted and ends the session (1011), as the room's own close would,
/// rather than leaving it open with a part gone; the drop never panics (try_send only)
async fn watched<F: std::future::Future>(f: F, end: mpsc::Sender<End>) -> F::Output {
    struct OnPanic(mpsc::Sender<End>);
    impl Drop for OnPanic {
        fn drop(&mut self) {
            if std::thread::panicking() {
                crate::panics::note();
                let _ = self.0.try_send(End::Own(1011, "server error"));
            }
        }
    }
    let _g = OnPanic(end);
    f.await
}
/// why a session ends from this side
enum End {
    /// the room closed its socket (its code and reason; none given: 1000 "bye"), after the stream's last messages
    Room(u32, String),
    /// roomTransport.ts's own closes: no stream, a message too big, the stream's end
    Own(u32, &'static str),
    /// the page isn't reading its stream: dropped, as a WebSocket past MAX_OUT
    Slow,
    /// a flood of packets from this session: dropped
    Flood,
}

fn ws_frame(op: u8, body: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(body.len() + 4);
    f.push(0x80 | op);
    if body.len() < 126 {
        f.push(body.len() as u8);
    } else {
        f.push(126);
        f.extend_from_slice(&(body.len() as u16).to_be_bytes());
    }
    f.extend_from_slice(body);
    f
}
/// roomTransport.ts frame: a byte (0 text, 1 binary), the length (u32, little end first), the bytes
pub fn stream_frame(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut f = Vec::with_capacity(body.len() + 5);
    f.push(kind);
    f.extend_from_slice(&(body.len() as u32).to_le_bytes());
    f.extend_from_slice(body);
    f
}
/// shared/datagram.ts isDownDatagram
pub fn is_down_datagram(m: &[u8]) -> bool {
    m.len() <= DG_MAX && (m.first() == Some(&2) || m.first() == Some(&4))
}
/// roomHost.ts own: /p/<this port>/... is this process's
fn own(path: &str, port: u16) -> String {
    path.strip_prefix(&format!("/p/{port}")).filter(|p| p.starts_with('/')).map(String::from).unwrap_or_else(|| path.to_string())
}

async fn session(req: web_transport_quinn::Request, port: u16) {
    let st = STATE.get().unwrap();
    let mut path = req.url.path().to_string();
    if let Some(q) = req.url.query() {
        path.push('?');
        path.push_str(q);
    }
    let path = own(&path, port);
    // (roomTransport.ts setRequestCallback: only the join's path; a path with anything a header can't carry, neither)
    if !path.starts_with("/ws?") || path.bytes().any(|b| b <= b' ' || b == 0x7f) {
        let _ = req.reject(web_transport_quinn::http::StatusCode::NOT_FOUND).await;
        return;
    }
    let peer = match req.conn().remote_address().ip() {
        std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |a| a.to_string()),
        a => a.to_string(),
    };
    let host: String = req.url.host_str().unwrap_or("").chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']')).collect();
    // (adapt-03: the CONNECT's Origin, as the browser set it: the room holds a move key to the Origin of the WebSocket
    // that asked for it, ticket.rs MoveKey. Only what a header can carry; none said: none passed)
    let origin_head = req.headers.get(web_transport_quinn::http::header::ORIGIN).and_then(|v| v.to_str().ok()).filter(|v| !v.is_empty() && v.len() <= 200 && v.bytes().all(|b| b > b' ' && b < 0x7f)).map_or(String::new(), |v| format!("Origin: {v}\r\n"));
    let Ok(sess) = req.ok().await else { return };
    st.taken.fetch_add(1, Ordering::Relaxed);
    // the room's socket for this session: the join's own path, the session's address for the guard
    // (the session's pipe, named to the room by its number: `Pipe`)
    let pipe = pipe_on().then(|| {
        let n = PIPE_N.fetch_add(1, Ordering::Relaxed);
        let p = Pipe::new();
        crate::panics::lock(pipes()).insert(n, p.clone());
        (n, p)
    });
    let _unlisted = Unlist(pipe.as_ref().map(|(n, _)| *n));
    let pipe_head = pipe.as_ref().map_or(String::new(), |(n, _)| format!("x-tb-wt-pipe: {n}\r\n"));
    let pipe = pipe.map(|(_, p)| p);
    let hello = format!("GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGFnYmFsbHMtd3Qtc2Vzcw==\r\nX-Forwarded-For: {peer}\r\nX-Forwarded-Proto: https\r\n{origin_head}x-tb-wt: {}\r\n{pipe_head}\r\n", st.secret);
    let mut left = Vec::new();
    let joined = async {
        let mut tcp = tokio::net::TcpStream::connect(("127.0.0.1", port)).await.ok()?;
        let _ = tcp.set_nodelay(true);
        tcp.write_all(hello.as_bytes()).await.ok()?;
        let mut tmp = [0u8; 2048];
        let mut spare = Vec::new();
        // (the 101 comes by the pipe once the room took it; a refusal, or a room without pipes, by the socket)
        let end = loop {
            if let Some(e) = left.windows(4).position(|w| w == b"\r\n\r\n") {
                break e;
            }
            if left.len() > 16384 {
                return None;
            }
            match pipe.as_ref() {
                Some(p) => tokio::select! {
                    biased;
                    _ = p.wake.notified() => {
                        p.take(&mut spare);
                        left.extend_from_slice(&spare);
                    }
                    n = tcp.read(&mut tmp) => {
                        // (the socket's end can come before the room's loop wakes this side (`wake`, once a loop): a
                        // refusal is the 101 and a close in the pipe, then the socket shut; what the pipe holds is read
                        // first, as `down` does. Nothing there: the room shut it without a word)
                        let n = n.unwrap_or(0);
                        if n == 0 {
                            p.take(&mut spare);
                            if spare.is_empty() {
                                return None;
                            }
                            left.extend_from_slice(&spare);
                            continue;
                        }
                        left.extend_from_slice(&tmp[..n]);
                    }
                },
                None => {
                    let n = tcp.read(&mut tmp).await.ok()?;
                    if n == 0 {
                        return None;
                    }
                    left.extend_from_slice(&tmp[..n]);
                }
            }
        };
        let ok = left.starts_with(b"HTTP/1.1 101");
        left.drain(..end + 4);
        ok.then_some(tcp)
    };
    // (the guard refused it, roomTransport.ts admit: 1013 "busy")
    let Some(tcp) = tokio::time::timeout(Duration::from_secs(10), joined).await.ok().flatten() else {
        sess.close(1013, b"busy");
        let _ = tokio::time::timeout(Duration::from_secs(2), sess.closed()).await;
        return;
    };
    let (tcp_r, tcp_w) = tcp.into_split();
    let tcp_w = Arc::new(tokio::sync::Mutex::new(tcp_w));
    let (end_tx, mut end_rx) = mpsc::channel::<End>(4);
    let (down_tx, down_rx) = mpsc::unbounded_channel::<Vec<u8>>();
    let (sw_tx, sw_rx) = oneshot::channel::<web_transport_quinn::SendStream>();
    let queued = Arc::new(AtomicUsize::new(0));
    // (the page's messages up by the pipe too, when the room reads it: `up_on`)
    let up = pipe.clone().filter(|_| up_on());
    let mut a = tokio::spawn(watched(down(tcp_r, pipe, left, sess.clone(), down_tx, queued.clone(), end_tx.clone()), end_tx.clone()));
    let mut b = tokio::spawn(watched(stream_out(sw_rx, down_rx, queued), end_tx.clone()));
    let by_pipe = up.is_some();
    let mut c = tokio::spawn(watched(datagrams_in(sess.clone(), tcp_w.clone(), up.clone(), end_tx.clone()), end_tx.clone()));
    // (the session's packets a second, as quinn counts what it took in and decrypted: PACKETS_MOST)
    let (s3, e3) = (sess.clone(), end_tx.clone());
    let e3w = e3.clone();
    let e = tokio::spawn(watched(async move {
        let conn: &quinn::Connection = &s3;
        let (mut last, mut over) = (conn.stats().udp_rx.datagrams, 0);
        let mut io_last = [0u64; 10];
        loop {
            tokio::time::sleep(Duration::from_secs(1)).await;
            io_take(conn, &mut io_last);
            let now = conn.stats().udp_rx.datagrams;
            over = if now - last > PACKETS_MOST { over + 1 } else { 0 };
            last = now;
            if over >= 2 {
                let _ = e3.send(End::Flood).await;
                return;
            }
        }
    }, e3w));
    let mut d = tokio::spawn(watched(stream_in(sess.clone(), sw_tx, tcp_w.clone(), up, end_tx.clone()), end_tx));
    let why = tokio::select! {
        e = end_rx.recv() => e,
        _ = sess.closed() => None,
    };
    match why {
        Some(End::Room(code, reason)) => {
            // (what the room said before it closed reaches the page first: `down` is done, the stream's queue runs out)
            let _ = (&mut a).await;
            let _ = tokio::time::timeout(Duration::from_secs(1), &mut b).await;
            sess.close(code, reason.as_bytes());
            let _ = tokio::time::timeout(Duration::from_secs(2), sess.closed()).await;
        }
        Some(End::Own(code, reason)) => {
            sess.close(code, reason.as_bytes());
            let _ = tokio::time::timeout(Duration::from_secs(2), sess.closed()).await;
        }
        Some(End::Slow) => sess.quinn_close(),
        Some(End::Flood) => {
            st.flooded.fetch_add(1, Ordering::Relaxed);
            sess.quinn_close();
        }
        None => {}
    }
    // (the session's socket goes with it: the room holds the seat, as any drop)
    for t in [&a, &b, &c, &d, &e] {
        t.abort();
    }
    // (r2 P1-1: the page's messages up are in its pipe before the socket's end: an aborted task in the middle of a push
    // ends it first, and the room reads a pipe socket's end only after its pipe: net.rs pull)
    if by_pipe {
        let _ = tokio::time::timeout(Duration::from_secs(1), async {
            let _ = (&mut c).await;
            let _ = (&mut d).await;
        })
        .await;
    }
    let _ = tokio::time::timeout(Duration::from_secs(1), async {
        let _ = tcp_w.lock().await.shutdown().await;
    })
    .await;
}

trait QuinnClose {
    fn quinn_close(&self);
}
impl QuinnClose for web_transport_quinn::Session {
    /// gone without a word (the page sees a failed session, 1006, as a WebSocket dropped past MAX_OUT)
    fn quinn_close(&self) {
        let conn: &quinn::Connection = self;
        conn.close(0u32.into(), b"");
    }
}

/// the room's messages to the page: its WebSocket frames read, each sent as roomTransport.ts's `send` does
async fn down(mut tcp: tokio::net::tcp::OwnedReadHalf, pipe: Option<Arc<Pipe>>, mut buf: Vec<u8>, sess: web_transport_quinn::Session, stream: mpsc::UnboundedSender<Vec<u8>>, queued: Arc<AtomicUsize>, end: mpsc::Sender<End>) {
    let st = STATE.get().unwrap();
    let conn: &quinn::Connection = &sess;
    // (quinn counts each waiting datagram as its bytes and a fixed overhead: what the empty buffer lacks of its size;
    // the session's id goes in front of each)
    let over = DG_BUF.saturating_sub(conn.datagram_send_buffer_space());
    let head = conn.max_datagram_size().unwrap_or(0).saturating_sub(sess.max_datagram_size());
    let mut waiting: VecDeque<usize> = VecDeque::new();
    let mut waiting_sum = 0usize;
    let mut tmp = vec![0u8; 16384];
    let mut spare: Vec<u8> = Vec::new();
    // (TB_WT_DG_MAX: a smaller limit, for a check of the stream's path)
    let dg_most = std::env::var("TB_WT_DG_MAX").ok().and_then(|v| v.parse::<usize>().ok()).map_or(DG_MAX, |v| v.min(DG_MAX));
    loop {
        // every whole frame read so far
        let mut at = 0;
        loop {
            let b = &buf[at..];
            if b.len() < 2 {
                break;
            }
            let op = b[0] & 15;
            let masked = b[1] & 128 != 0;
            let (mut len, mut o) = ((b[1] & 127) as usize, 2);
            if len == 126 {
                if b.len() < 4 {
                    break;
                }
                len = u16::from_be_bytes([b[2], b[3]]) as usize;
                o = 4;
            } else if len == 127 {
                if b.len() < 10 {
                    break;
                }
                len = u64::from_be_bytes(b[2..10].try_into().unwrap()).min(usize::MAX as u64) as usize;
                o = 10;
            }
            if len > 64 << 20 {
                let _ = end.send(End::Slow).await;
                return;
            }
            let mo = o;
            if masked {
                o += 4;
            }
            if b.len() < o + len {
                break;
            }
            let mut body = b[o..o + len].to_vec();
            if masked {
                for (i, x) in body.iter_mut().enumerate() {
                    *x ^= b[mo + i % 4];
                }
            }
            at += o + len;
            match op {
                1 | 2 => {
                    let max_dg = dg_most.min(sess.max_datagram_size());
                    if op == 2 && is_down_datagram(&body) && body.len() <= max_dg {
                        // (backpressure: with DG_QUEUE waiting, a snapshot is dropped; the next one builds on what the
                        // page acknowledged)
                        let used = (DG_BUF - over).saturating_sub(conn.datagram_send_buffer_space());
                        while waiting_sum > used {
                            waiting_sum -= waiting.pop_front().unwrap_or(waiting_sum);
                        }
                        if waiting.len() >= DG_QUEUE {
                            st.dropped.fetch_add(1, Ordering::Relaxed);
                            continue;
                        }
                        let cost = body.len() + head + over;
                        io_add(IO_DG, 1);
                        if sess.send_datagram(Bytes::from(body)).is_ok() {
                            waiting.push_back(cost);
                            waiting_sum += cost;
                        }
                        continue;
                    }
                    let f = stream_frame(if op == 2 { 1 } else { 0 }, &body);
                    if queued.fetch_add(f.len(), Ordering::Relaxed) + f.len() > STREAM_MOST {
                        let _ = end.send(End::Slow).await;
                        return;
                    }
                    let _ = stream.send(f);
                }
                8 => {
                    // (roomHost.ts conn.close: 1000 "bye" unless the room said otherwise)
                    let (code, reason) = if body.len() >= 2 { (u16::from_be_bytes([body[0], body[1]]) as u32, String::from_utf8_lossy(&body[2..]).into_owned()) } else { (1000, "bye".to_string()) };
                    drop(stream);
                    let _ = end.send(End::Room(code, reason)).await;
                    return;
                }
                _ => {}
            }
        }
        buf.drain(..at);
        // (the pipe's bytes, else the socket's; the socket's end ends it once the pipe is read: the room put its last
        // frames there before it shut the socket)
        if let Some(p) = pipe.as_ref() {
            p.take(&mut spare);
            if !spare.is_empty() {
                buf.extend_from_slice(&spare);
                continue;
            }
        }
        let r = match pipe.as_ref() {
            Some(p) => tokio::select! {
                biased;
                _ = p.wake.notified() => continue,
                r = tcp.read(&mut tmp) => r,
            },
            None => tcp.read(&mut tmp).await,
        };
        io_add(IO_BRIDGE_R, 1);
        match r {
            Ok(n) if n > 0 => buf.extend_from_slice(&tmp[..n]),
            _ => {
                if let Some(p) = pipe.as_ref() {
                    p.take(&mut spare);
                    if !spare.is_empty() {
                        buf.extend_from_slice(&spare);
                        // (one more pass over the frames, then the end: the socket is read again and says so)
                        continue;
                    }
                }
                drop(stream);
                let _ = end.send(End::Room(1000, "bye".to_string())).await;
                return;
            }
        }
    }
}

/// the page's stream, written in order: the first one it opens; until it comes, messages for it wait
async fn stream_out(sw: oneshot::Receiver<web_transport_quinn::SendStream>, mut rx: mpsc::UnboundedReceiver<Vec<u8>>, queued: Arc<AtomicUsize>) {
    let mut early: Vec<Vec<u8>> = vec![];
    tokio::pin!(sw);
    let mut send = loop {
        tokio::select! {
            s = &mut sw => match s {
                Ok(s) => break s,
                Err(_) => return,
            },
            m = rx.recv() => match m {
                Some(f) => early.push(f),
                None => return,
            },
        }
    };
    for f in early {
        if send.write_all(&f).await.is_err() {
            return;
        }
        queued.fetch_sub(f.len(), Ordering::Relaxed);
    }
    while let Some(f) = rx.recv().await {
        if send.write_all(&f).await.is_err() {
            return;
        }
        queued.fetch_sub(f.len(), Ordering::Relaxed);
    }
}

/// datagrams in: the page's inputs and acknowledgements, each a binary message for the room
async fn datagrams_in(sess: web_transport_quinn::Session, tcp: Arc<tokio::sync::Mutex<OwnedWriteHalf>>, up: Option<Arc<Pipe>>, end: mpsc::Sender<End>) {
    let mut big = 0;
    while let Ok(d) = sess.read_datagram().await {
        if d.len() <= UP_DG_MAX {
            let f = ws_frame(2, &d);
            io_add(IO_BRIDGE_W, 1);
            if let Some(p) = up.as_ref() {
                // (a full pipe: the room is far behind; dropped, as quinn's receive buffer drops the oldest)
                if !p.push_up(&f) {
                    io_add(IO_UP_DROP, 1);
                }
                continue;
            }
            if tcp.lock().await.write_all(&f).await.is_err() {
                return;
            }
        } else {
            // (dropped, as roomTransport.ts drops them; no page sends one, so a few and the session goes)
            big += 1;
            if big >= BIG_DG_MOST {
                let _ = end.send(End::Flood).await;
                return;
            }
        }
    }
}

/// the page's stream in: its first bidirectional stream, framed as ours
async fn stream_in(sess: web_transport_quinn::Session, sw: oneshot::Sender<web_transport_quinn::SendStream>, tcp: Arc<tokio::sync::Mutex<OwnedWriteHalf>>, up: Option<Arc<Pipe>>, end: mpsc::Sender<End>) {
    let Ok((send, mut recv)) = sess.accept_bi().await else {
        let _ = end.send(End::Own(1002, "no stream")).await;
        return;
    };
    let _ = sw.send(send);
    let mut buf: Vec<u8> = vec![];
    let mut tmp = vec![0u8; 8192];
    loop {
        match recv.read(&mut tmp).await {
            Ok(Some(n)) => buf.extend_from_slice(&tmp[..n]),
            // (the stream ended, or failed while the session is open: closed as roomTransport.ts does)
            _ => break,
        }
        let mut at = 0;
        while buf.len() - at >= 5 {
            let len = u32::from_le_bytes(buf[at + 1..at + 5].try_into().unwrap()) as usize;
            if len > UP_MSG_MAX {
                let _ = end.send(End::Own(1009, "too big")).await;
                return;
            }
            if buf.len() - at - 5 < len {
                break;
            }
            let f = ws_frame(if buf[at] == 1 { 2 } else { 1 }, &buf[at + 5..at + 5 + len]);
            io_add(IO_BRIDGE_W, 1);
            if let Some(p) = up.as_ref() {
                p.push_up_wait(&f).await;
            } else if tcp.lock().await.write_all(&f).await.is_err() {
                return;
            }
            at += 5 + len;
        }
        buf.drain(..at);
    }
    let _ = end.send(End::Own(1000, "")).await;
}

/// the first certificate of a PEM file, as DER
fn pem_first_der(pem: &[u8]) -> Option<Vec<u8>> {
    use rustls::pki_types::pem::PemObject;
    rustls::pki_types::CertificateDer::pem_slice_iter(pem).next()?.ok().map(|c| c.as_ref().to_vec())
}
/// one DER item at `o`: its tag, where its content starts and ends
fn der(b: &[u8], o: usize) -> Option<(u8, usize, usize)> {
    let tag = *b.get(o)?;
    let l = *b.get(o + 1)? as usize;
    let (len, at) = if l < 128 {
        (l, o + 2)
    } else {
        let n = l & 127;
        if n == 0 || n > 4 {
            return None;
        }
        let mut v = 0usize;
        for i in 0..n {
            v = v << 8 | *b.get(o + 2 + i)? as usize;
        }
        (v, o + 2 + n)
    };
    (at + len <= b.len()).then_some((tag, at, at + len))
}
/// a certificate's notAfter (X509Certificate.validTo), epoch ms
pub fn not_after_ms(cert: &[u8]) -> Option<f64> {
    let (_, c0, _) = der(cert, 0)?;
    let (_, t0, _) = der(cert, c0)?;
    // tbsCertificate: [0] version (optional), serial, signature, issuer, validity
    let mut o = t0;
    let (tag, _, e) = der(cert, o)?;
    if tag == 0xa0 {
        o = e;
    }
    for _ in 0..3 {
        o = der(cert, o)?.2;
    }
    let (_, v0, _) = der(cert, o)?;
    let after = der(cert, v0)?.2;
    let (tag, a, e) = der(cert, after)?;
    let s = std::str::from_utf8(&cert[a..e]).ok()?;
    let d = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, r) = match tag {
        0x17 => (d(0..2).map(|y| if y < 50 { 2000 + y } else { 1900 + y })?, &s[2..]),
        0x18 => (d(0..4)?, s.get(4..)?),
        _ => return None,
    };
    let n = |i: usize| r.get(i..i + 2)?.parse::<i64>().ok();
    let (mo, da, h, mi, se) = (n(0)?, n(2)?, n(4)?, n(6)?, n(8)?);
    // (days from the civil date)
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let doy = (153 * (mo + if mo > 2 { -3 } else { 9 }) + 2) / 5 + da - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146097 + doe - 719468;
    Some(((days * 86400 + h * 3600 + mi * 60 + se) * 1000) as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn frames() {
        assert_eq!(stream_frame(0, b"hi"), vec![0, 2, 0, 0, 0, b'h', b'i']);
        assert_eq!(stream_frame(1, &[9; 300])[..5], [1, 44, 1, 0, 0]);
        assert_eq!(ws_frame(2, &[7; 3]), vec![0x82, 3, 7, 7, 7]);
        let f = ws_frame(1, &[b'x'; 4096]);
        assert_eq!((f[0], f[1], f[2], f[3], f.len()), (0x81, 126, 16, 0, 4100));
        // (shared/datagram.ts isDownDatagram: snapshots only, whole)
        assert!(is_down_datagram(&[2, 0, 0]) && is_down_datagram(&[4; 1200]));
        assert!(!is_down_datagram(&[4; 1201]) && !is_down_datagram(&[1, 2]) && !is_down_datagram(&[]) && !is_down_datagram(b"{\"t\":1}"));
        assert_eq!(own("/p/8890/ws?t=1", 8890), "/ws?t=1");
        assert_eq!(own("/p/8891/ws?t=1", 8890), "/p/8891/ws?t=1");
        assert_eq!(own("/ws?t=1", 8890), "/ws?t=1");
    }

    /// the room's bytes through a pipe: in order, taken whole with no allocation once grown, refused past PIPE_MOST, a
    /// wake only when it goes from empty to holding (the reader takes all before it waits)
    #[test]
    fn pipe() {
        let p = Pipe::new();
        let mut spare = Vec::with_capacity(64);
        // (empty to holding: on the wake list once, and `wake` due; a second push adds nothing)
        crate::panics::lock(&WAKE_LIST).clear();
        assert!(p.push(b"ab") && p.push(b"cd"));
        assert!(WAKE_DUE.load(Ordering::Acquire) && crate::panics::lock(&WAKE_LIST).len() == 1);
        wake();
        assert!(!WAKE_DUE.load(Ordering::Acquire));
        p.take(&mut spare);
        assert_eq!(spare, b"abcd");
        p.take(&mut spare);
        assert!(spare.is_empty());
        assert!(p.push(&vec![1u8; PIPE_MOST]));
        assert!(!p.push(b"x"));
        p.take(&mut spare);
        assert_eq!(spare.len(), PIPE_MOST);
        // (by its number, once; an unknown or missing number is none)
        crate::panics::lock(pipes()).insert(77, Pipe::new());
        assert!(take_pipe(Some("77")).is_some() && take_pipe(Some("77")).is_none() && take_pipe(Some("x")).is_none() && take_pipe(None).is_none());
    }

    /// the page's messages up through a pipe (wt-eff-10): appended in order, taken whole; unbound, nothing is listed;
    /// bound, the socket is listed once when the pipe goes from empty to holding and up_due hands it over once; past
    /// UP_MOST a push is refused and a waiting stream push goes in once the room takes what is there
    #[test]
    fn pipe_up() {
        let p = Pipe::new();
        let mut into = Vec::new();
        let mut due = Vec::new();
        up_due(&mut due);
        due.clear();
        // (not yet bound: kept, not listed)
        assert!(p.push_up(b"\x82\x01a"));
        up_due(&mut due);
        assert!(due.is_empty());
        assert_eq!(p.take_up(&mut into, UP_TAKE), 3);
        p.bind(5, 99);
        assert!(p.push_up(b"\x82\x01b") && p.push_up(b"\x81\x01c"));
        up_due(&mut due);
        assert_eq!(due, vec![(5, 99)]);
        due.clear();
        up_due(&mut due);
        assert!(due.is_empty() && p.up_waiting());
        assert_eq!(p.take_up(&mut into, 4), 4);
        assert_eq!(p.take_up(&mut into, UP_TAKE), 2);
        assert_eq!(into, b"\x82\x01a\x82\x01b\x81\x01c");
        assert!(!p.up_waiting() && p.take_up(&mut into, UP_TAKE) == 0);
        // (full: a datagram's push refused; a stream's push waits for the room's take)
        // (its memory never past UP_MOST, frames of 4 KB up to full, and given back once emptied: r2 P3-1)
        let f4 = vec![0u8; 4000];
        while p.push_up(&f4) {}
        assert!(crate::panics::lock(&p.up).capacity() <= UP_MOST);
        let mut sink = Vec::new();
        while p.take_up(&mut sink, UP_TAKE) == UP_TAKE {}
        assert!(sink.len() % 4000 == 0 && sink.len() > UP_MOST - 4000 && crate::panics::lock(&p.up).capacity() == 0);
        assert!(p.push_up(&vec![0u8; UP_MOST]));
        assert!(!p.push_up(b"x"));
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let p2 = p.clone();
        rt.block_on(async move {
            let t = tokio::spawn(async move { p2.push_up_wait(b"late").await });
            tokio::task::yield_now().await;
            assert!(!t.is_finished());
            let mut big = Vec::new();
            while p.take_up(&mut big, UP_TAKE) > 0 && big.len() < UP_MOST {}
            assert_eq!(big.len(), UP_MOST);
            tokio::time::timeout(Duration::from_secs(5), t).await.unwrap().unwrap();
            let mut last = Vec::new();
            assert_eq!(p.take_up(&mut last, UP_TAKE), 4);
            assert_eq!(last, b"late");
            p.drop_up();
        });
    }

    /// a certificate's notAfter, both time forms (openssl x509 -enddate says the same of the first)
    #[test]
    fn not_after() {
        // SEQ { SEQ { [0]{INT 2}, INT 1, SEQ{}, SEQ{}, SEQ{ UTCTime, time } } }
        let make = |tag: u8, after: &str| {
            let mut val = vec![0x17, 13];
            val.extend_from_slice(b"260101000000Z");
            val.push(tag);
            val.push(after.len() as u8);
            val.extend_from_slice(after.as_bytes());
            let mut tbs = vec![0xa0, 3, 2, 1, 2, 2, 1, 1, 0x30, 0, 0x30, 0, 0x30, val.len() as u8];
            tbs.extend_from_slice(&val);
            let mut c = vec![0x30, (tbs.len() + 2) as u8, 0x30, tbs.len() as u8];
            c.extend_from_slice(&tbs);
            c
        };
        assert_eq!(not_after_ms(&make(0x17, "261127120000Z")), Some(1_795_780_800_000.0));
        assert_eq!(not_after_ms(&make(0x18, "20500101000000Z")), Some(2_524_608_000_000.0));
        assert_eq!(not_after_ms(&[0x30, 2, 5, 0]), None);
    }
}
