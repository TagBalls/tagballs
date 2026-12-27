use std::cell::RefCell;
use std::time::Instant;

/// the submission queue's size: the process's socket cap (guard.rs GUARD.sockets, 2,000) rounded up to a power of two,
/// so one tick's sends go in one submission; more (never with the cap) go in more, each reaped before the next. About
/// 2,048 x 64 B of entries and 4,096 x 16 B of completions: 192 KB, charged to the unit's memory limit
pub const ENTRIES: u32 = 2048;
/// how long a submission waits for its completions (µs). MSG_DONTWAIT sends complete inside the submission, so any wait
/// at all is a kernel that parked one; past it every request is cancelled, and past a second such wait they are Lost
pub const WAIT_US: u32 = 5_000;
/// the flag file is read at the start and then at the first tick at least FLAG_EVERY after the last read: wall time
/// kept here, never the loop's tick count (net.rs report() resets that every 10 s, uring-02)
pub const FLAG_EVERY: std::time::Duration = std::time::Duration::from_secs(10);
/// the cancel request's own tag (sends are tagged by their index)
const CANCEL_TAG: u64 = u64::MAX;

/// one socket's send: its descriptor and its bytes (the Conn's `out`, not touched until send_all returns)
#[derive(Clone, Copy, Debug)]
pub struct Send {
    pub fd: i32,
    pub ptr: *const u8,
    pub len: usize,
}

/// what became of one send
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Got {
    /// the kernel's result: bytes taken, or -errno (-EAGAIN: the socket's buffer is full; -ECANCELED: cancelled before
    /// it ran, nothing sent)
    Done(i32),
    /// never handed to the kernel (the ring failed before it): the caller writes it plainly
    NotSent,
    /// handed to the kernel and no completion came, even after a cancel: the kernel may still read its buffer, so the
    /// caller must never free or reuse it (leaked), and the socket's stream is broken (closed)
    Lost,
}

/// a ring: one per room thread (single issuer)
#[cfg(target_os = "linux")]
pub struct Ring {
    r: io_uring::IoUring,
    cap: usize,
    /// a chunk's entries (kept: no allocation a tick)
    e: Vec<io_uring::squeue::Entry>,
    /// sends handed to the ring, and of them completed
    sent: u64,
    done: u64,
}

#[cfg(target_os = "linux")]
impl Ring {
    /// a ring of `entries` submissions (rounded up by the kernel to a power of two), completions twice that. Err: why
    /// it was refused, in words for the log and /healthz
    pub fn new(entries: u32) -> Result<Ring, String> {
        let r = io_uring::IoUring::builder()
            .setup_single_issuer()
            .setup_coop_taskrun()
            .setup_submit_all()
            .setup_cqsize(entries.saturating_mul(2))
            .build(entries)
            .map_err(|e| refused(&e))?;
        let p = r.params();
        if !p.is_feature_ext_arg() {
            return Err("this kernel has no wait time limit for io_uring (IORING_FEAT_EXT_ARG, 5.11)".into());
        }
        if !p.is_feature_nodrop() {
            return Err("this kernel may drop io_uring completions (IORING_FEAT_NODROP, 5.5)".into());
        }
        let cap = p.sq_entries() as usize;
        Ok(Ring { r, cap, e: Vec::new(), sent: 0, done: 0 })
    }

    /// sends handed to the ring and not yet completed: 0 whenever send_all has returned Ok
    pub fn in_flight(&self) -> u64 {
        self.sent - self.done
    }

    /// every send in `v`, in order, in submissions of at most the ring's size; each submission's completions are all
    /// reaped (or declared Lost) before the next one and before the return. `got[i]` says what became of `v[i]`.
    /// Err: the ring failed at run time and must not be used again (RingFail.lost: the kernel may still hold one of its
    /// requests, so the ring itself must be leaked too)
    pub fn send_all(&mut self, v: &[Send], got: &mut Vec<Got>) -> Result<(), RingFail> {
        got.clear();
        got.resize(v.len(), Got::NotSent);
        #[cfg(test)]
        if tests::FAIL_NEXT.with(|f| f.replace(false)) {
            return Err(RingFail { why: "io_uring enter failed: (a test's refusal)".into(), lost: false, cancelled: false });
        }
        let cap = self.cap.max(1);
        let mut e = std::mem::take(&mut self.e);
        let mut res = Ok(());
        for (ci, chunk) in v.chunks(cap).enumerate() {
            let base = ci * cap;
            e.clear();
            for (j, s) in chunk.iter().enumerate() {
                e.push(
                    io_uring::opcode::Send::new(io_uring::types::Fd(s.fd), s.ptr, s.len.min(u32::MAX as usize) as u32)
                        .flags(libc::MSG_DONTWAIT | libc::MSG_NOSIGNAL)
                        .build()
                        .user_data((base + j) as u64),
                );
            }
            res = self.submit_chunk(base, &e, got);
            if res.is_err() {
                break;
            }
        }
        self.e = e;
        #[cfg(test)]
        if res.is_ok() {
            if let Some(k) = tests::FAKE_LOST.with(|f| f.take()) {
                got[k] = Got::Lost;
                return Err(RingFail { why: "io_uring sends never completed (1, a test's), even cancelled".into(), lost: true, cancelled: true });
            }
        }
        res
    }

    /// pushes `e` (tagged base..base+e.len(), the queue empty and big enough), submits it and waits for every
    /// completion, with the time limit, the cancel and Lost as the module says
    pub fn submit_chunk(&mut self, base: usize, e: &[io_uring::squeue::Entry], got: &mut [Got]) -> Result<(), RingFail> {
        let n = e.len();
        {
            let mut sq = self.r.submission();
            // (never: every entry is taken before the last call returned, and a chunk is at most the queue's size; a
            // ring in this state is not trusted with more)
            if !sq.is_empty() || n > sq.capacity() {
                return Err(RingFail { why: "io_uring queue not empty at a tick's start".into(), lost: false, cancelled: false });
            }
            for x in e {
                if unsafe { sq.push(x) }.is_err() {
                    return Err(RingFail { why: "io_uring queue full".into(), lost: false, cancelled: false });
                }
            }
        }
        self.sent += n as u64;
        let mut left = n;
        let mut cancelled = false;
        let mut cancel_queued = false;
        let mut deadline = Instant::now() + std::time::Duration::from_micros(WAIT_US as u64);
        loop {
            for cqe in self.r.completion() {
                let k = cqe.user_data();
                if k == CANCEL_TAG {
                    continue;
                }
                let k = k as usize;
                if k >= base && k < base + n && got[k] == Got::NotSent {
                    got[k] = Got::Done(cqe.result());
                    left -= 1;
                    self.done += 1;
                }
            }
            let queued = self.r.submission().len();
            if left == 0 && queued == 0 {
                // (a wait past the limit, even one the cancel ended: a kernel that parks a MSG_DONTWAIT send is not
                // trusted with the next tick's; every send has its result, the cancelled ones -ECANCELED)
                if cancelled {
                    return Err(RingFail { why: format!("io_uring sends waited past {} ms and were cancelled", WAIT_US / 1000), lost: false, cancelled });
                }
                return Ok(());
            }
            let now = Instant::now();
            if now >= deadline {
                if cancelled {
                    // (the kernel never answered, even the cancel: what it holds stays its own)
                    return Err(self.give_up(base, n, got, cancel_queued, true, format!("io_uring sends never completed ({left} of {n}), even cancelled")));
                }
                cancelled = true;
                deadline = now + std::time::Duration::from_micros(WAIT_US as u64);
                let c = io_uring::opcode::AsyncCancel2::new(io_uring::types::CancelBuilder::any()).build().user_data(CANCEL_TAG);
                cancel_queued = unsafe { self.r.submission().push(&c) }.is_ok();
            }
            let left_us = deadline.saturating_duration_since(now).as_micros().max(1) as u64;
            let ts = io_uring::types::Timespec::new().sec(left_us / 1_000_000).nsec(((left_us % 1_000_000) * 1000) as u32);
            let args = io_uring::types::SubmitArgs::new().timespec(&ts);
            match self.r.submitter().submit_with_args(left.max(1), &args) {
                Ok(_) => {}
                Err(x) if x.raw_os_error() == Some(libc::EINTR) || x.raw_os_error() == Some(libc::ETIME) => {}
                Err(x) => return Err(self.give_up(base, n, got, cancel_queued, cancelled, format!("io_uring enter failed: {}", errno_words(&x)))),
            }
        }
    }

    /// the chunk's sends without a completion: the ones still in the submission queue were never taken (NotSent: the
    /// caller writes them plainly), the rest were taken and may still be held by the kernel (Lost)
    fn give_up(&mut self, base: usize, n: usize, got: &mut [Got], cancel_queued: bool, cancelled: bool, why: String) -> RingFail {
        let mut sq = self.r.submission();
        sq.sync();
        let mut q = sq.len();
        drop(sq);
        // (the queue is taken in order: the last q entries pushed are the ones not taken; the cancel, pushed after every
        // send, is the last of them when any is left)
        if cancel_queued && q > 0 {
            q -= 1;
        }
        let open: Vec<usize> = (base..base + n).filter(|&k| got[k] == Got::NotSent).collect();
        let unsent = q.min(open.len());
        let held = open.len() - unsent;
        for &k in &open[..held] {
            got[k] = Got::Lost;
        }
        // (what was never taken is no one's: the ring is not used again, so it is never submitted)
        self.sent -= unsent as u64;
        RingFail { why, lost: held > 0, cancelled }
    }
}

/// a ring that failed at run time: why, and whether the kernel may still hold one of its requests
#[derive(Debug)]
pub struct RingFail {
    pub why: String,
    pub lost: bool,
    /// a cancel was sent (the wait passed WAIT_US)
    pub cancelled: bool,
}

#[cfg(target_os = "linux")]
fn refused(e: &std::io::Error) -> String {
    let mut s = format!("io_uring setup refused: {}", errno_words(e));
    if e.raw_os_error() == Some(libc::EPERM) {
        if let Ok(v) = std::fs::read_to_string("/proc/sys/kernel/io_uring_disabled") {
            let v = v.trim();
            if v != "0" {
                s += &format!(" (kernel.io_uring_disabled = {v})");
            } else {
                s += " (a system call filter, e.g. seccomp)";
            }
        }
    }
    if e.raw_os_error() == Some(libc::EINVAL) {
        // (the setup asks for every flag at once: an older kernel refuses the lot)
        s += " (a kernel older than 6.0? asked SINGLE_ISSUER 6.0, COOP_TASKRUN 5.19, SUBMIT_ALL 5.18)";
    }
    s
}

#[cfg(target_os = "linux")]
fn errno_words(e: &std::io::Error) -> String {
    let name = match e.raw_os_error() {
        Some(libc::EPERM) => "EPERM",
        Some(libc::ENOSYS) => "ENOSYS",
        Some(libc::EINVAL) => "EINVAL",
        Some(libc::ENOMEM) => "ENOMEM",
        Some(libc::EMFILE) => "EMFILE",
        Some(libc::EBUSY) => "EBUSY",
        Some(libc::EAGAIN) => "EAGAIN",
        Some(libc::EFAULT) => "EFAULT",
        _ => "",
    };
    if name.is_empty() {
        format!("{e}")
    } else {
        format!("{name}, {e}")
    }
}

/// the tick's first and last hand-off to the kernel, µs after the tick's end (the room steps done, the sends next), by
/// path: a histogram of 5 µs buckets to 5 ms (and one past it), the most, the count; since the start
pub struct Hist {
    b: Vec<u32>,
    max: u32,
    n: u64,
}
const BUCKET_US: u32 = 5;
const BUCKETS: usize = 1000;
impl Hist {
    fn new() -> Hist {
        Hist { b: vec![0; BUCKETS + 1], max: 0, n: 0 }
    }
    fn add(&mut self, us: u32) {
        self.b[((us / BUCKET_US) as usize).min(BUCKETS)] += 1;
        self.max = self.max.max(us);
        self.n += 1;
    }
    /// the p-th quantile's bucket top (µs); the most when it is past the last bucket
    fn q(&self, p: f64) -> u32 {
        if self.n == 0 {
            return 0;
        }
        let want = ((self.n as f64) * p).ceil().max(1.0) as u64;
        let mut s = 0u64;
        for (i, &c) in self.b.iter().enumerate() {
            s += c as u64;
            if s >= want {
                return if i == BUCKETS { self.max } else { ((i as u32 + 1) * BUCKET_US).min(self.max) };
            }
        }
        self.max
    }
}

/// a tick's sends: when the first went to the kernel and when the last came back from it (None: no send this tick)
#[derive(Default, Clone, Copy)]
pub struct Tm {
    pub first: Option<Instant>,
    pub last: Option<Instant>,
}

/// the room thread's send path
struct State {
    /// what the setting and the flag file ask
    want: bool,
    /// the flag file and its last word (None: absent)
    file: Option<std::path::PathBuf>,
    said: Option<bool>,
    /// when the flag file was last read
    read_at: Instant,
    env: bool,
    #[cfg(target_os = "linux")]
    ring: Option<Ring>,
    /// a run-time failure: off for the process, why
    dead: Option<String>,
    /// why the path is what it is now (said once at each change)
    why: String,
    on: bool,
    hist: [(Hist, Hist); 2],
    cancels: u64,
    falls: u64,
    lost: u64,
}

thread_local! {
    static S: RefCell<Option<State>> = const { RefCell::new(None) };
}

fn line(on: bool, why: &str) {
    say!("sends: {} ({why})", if on { "uring" } else { "plain" });
}

/// at the start of serve(): the setting (TB_URING=1) and the flag file's path; reads the file, sets the path up, says
/// it. `file`: TB_URING_FILE, else `<state dir>/uring`
pub fn init(env_on: bool, file: Option<std::path::PathBuf>) {
    S.with(|s| {
        *s.borrow_mut() = Some(State {
            want: false,
            file,
            said: None,
            read_at: now(),
            env: env_on,
            #[cfg(target_os = "linux")]
            ring: None,
            dead: None,
            why: String::new(),
            on: false,
            hist: [(Hist::new(), Hist::new()), (Hist::new(), Hist::new())],
            cancels: 0,
            falls: 0,
            lost: 0,
        });
    });
    S.with(|s| {
        if let Some(s) = s.borrow_mut().as_mut() {
            refresh(s, true);
        }
    });
}

/// the flag file's word: Some(true) on, Some(false) off, None absent or unreadable (the setting decides)
fn read_flag(p: &std::path::Path) -> Option<bool> {
    let t = std::fs::read_to_string(p).ok()?;
    match t.trim() {
        "on" | "1" => Some(true),
        "off" | "0" => Some(false),
        _ => None,
    }
}

/// the room thread's clock (a test sets its own: tests::CLOCK)
fn now() -> Instant {
    #[cfg(test)]
    if let Some(t) = tests::CLOCK.with(|c| c.get()) {
        return t;
    }
    Instant::now()
}

/// each tick before its sends: once FLAG_EVERY has passed since the last read, the flag file again, and the path set to
/// what it asks
pub fn check() {
    S.with(|s| {
        if let Some(s) = s.borrow_mut().as_mut() {
            let t = now();
            if t.saturating_duration_since(s.read_at) >= FLAG_EVERY {
                s.read_at = t;
                refresh(s, false);
            }
        }
    });
}

/// the flag file read again; the path changed when the file's word or the wish changed (a setup refused is tried again
/// only when the file's word changes: `off` then `on`)
fn refresh(s: &mut State, first: bool) {
    {
        let flag = s.file.as_deref().and_then(read_flag);
        let changed = flag != s.said;
        s.said = flag;
        let (want, src) = match flag {
            Some(w) => (w, format!("flag file {}", s.file.as_ref().map(|p| p.display().to_string()).unwrap_or_default())),
            None => (s.env, if s.env { "TB_URING=1".to_string() } else { "off by default (TB_URING, flag file)".to_string() }),
        };
        if want == s.want && !changed && !first {
            return;
        }
        s.want = want;
        apply(s, &src, first);
    }
}

fn apply(s: &mut State, src: &str, first: bool) {
    let was = s.on;
    if !s.want {
        #[cfg(target_os = "linux")]
        {
            // (nothing is in flight between ticks: the ring closes with nothing in it. The kernel's ring-exit work then
            // interrupts this thread's next blocking epoll_wait (EINTR, task work queued with TWA_SIGNAL): the room loop
            // takes that as a turn with nothing ready, net.rs serve)
            s.ring = None;
        }
        s.on = false;
        s.why = src.to_string();
    } else if let Some(d) = &s.dead {
        s.on = false;
        s.why = format!("{d}; plain until a restart");
    } else {
        #[cfg(target_os = "linux")]
        {
            if s.ring.is_none() {
                match ring_new() {
                    Ok(r) => s.ring = Some(r),
                    Err(e) => {
                        s.falls += 1;
                        s.why = format!("{e}; asked by {src}");
                    }
                }
            }
            s.on = s.ring.is_some();
            if s.on {
                s.why = src.to_string();
            }
        }
        #[cfg(not(target_os = "linux"))]
        {
            s.on = false;
            s.why = format!("io_uring is Linux only; asked by {src}");
        }
    }
    if first || was != s.on || !s.on {
        line(s.on, &s.why);
    }
}

#[cfg(target_os = "linux")]
fn ring_new() -> Result<Ring, String> {
    #[cfg(test)]
    if let Some(e) = tests::REFUSE.with(|r| r.borrow().clone()) {
        return Err(e);
    }
    Ring::new(ENTRIES)
}

/// sends handed to this thread's ring and not completed: 0 between ticks (the tests check it after every tick)
#[cfg(test)]
pub fn in_flight() -> u64 {
    #[cfg(target_os = "linux")]
    return S.with(|s| s.borrow().as_ref().and_then(|s| s.ring.as_ref()).map_or(0, |r| r.in_flight()));
    #[cfg(not(target_os = "linux"))]
    0
}

/// io_uring sends this tick
pub fn on() -> bool {
    S.with(|s| s.borrow().as_ref().map_or(false, |s| s.on))
}

/// the tick's sends through the ring (on() was true). false: the ring failed now (said, off for the process); `got`
/// still says what became of each send
#[cfg(target_os = "linux")]
pub fn send_all(v: &[Send], got: &mut Vec<Got>) -> bool {
    S.with(|s| {
        let mut s = s.borrow_mut();
        let Some(st) = s.as_mut() else {
            got.clear();
            got.resize(v.len(), Got::NotSent);
            return false;
        };
        let Some(r) = st.ring.as_mut() else {
            got.clear();
            got.resize(v.len(), Got::NotSent);
            return false;
        };
        match r.send_all(v, got) {
            Ok(()) => {
                debug_assert_eq!(r.in_flight(), 0);
                true
            }
            Err(f) => {
                let ring = st.ring.take();
                if f.lost {
                    // (the kernel may still read a Lost send's buffer through this ring: neither is ever freed)
                    std::mem::forget(ring);
                    st.lost += got.iter().filter(|g| **g == Got::Lost).count() as u64;
                }
                st.falls += 1;
                st.cancels += f.cancelled as u64;
                st.on = false;
                st.dead = Some(f.why.clone());
                st.why = format!("{}; plain until a restart", f.why);
                warn_line!("sends: plain ({})", st.why);
                false
            }
        }
    })
}

/// the tick's first and last hand-off, µs after `end` (the tick's sends' start), on the path the tick used
pub fn note(uring: bool, end: Instant, tm: &Tm) {
    let (Some(f), Some(l)) = (tm.first, tm.last) else { return };
    let us = |t: Instant| t.saturating_duration_since(end).as_micros().min(u32::MAX as u128) as u32;
    S.with(|s| {
        if let Some(s) = s.borrow_mut().as_mut() {
            let h = &mut s.hist[uring as usize];
            h.0.add(us(f));
            h.1.add(us(l));
        }
    });
}

/// /healthz: `sendPath`, `sendPathWhy`, and `sendTick` (by path, since the start: ticks with a send, the first and last
/// hand-off's p50, p99 and most, µs after the tick's sends began; `cancels`, `falls` (setups refused and run-time
/// failures) and `lost` when any). A Lost send's socket file and buffer stay held by its request until the process
/// ends (its descriptor is closed and never written again): a leak by design, never a reuse
pub fn health(h: &mut serde_json::Value) {
    S.with(|s| {
        let s = s.borrow();
        let Some(s) = s.as_ref() else {
            h["sendPath"] = "plain".into();
            h["sendPathWhy"] = "not started".into();
            return;
        };
        h["sendPath"] = if s.on { "uring" } else { "plain" }.into();
        h["sendPathWhy"] = s.why.clone().into();
        let mut t = serde_json::json!({});
        for (k, name) in [(0, "plain"), (1, "uring")] {
            let (f, l) = &s.hist[k];
            if f.n > 0 {
                t[name] = serde_json::json!({ "ticks": f.n, "firstP50": f.q(0.5), "firstP99": f.q(0.99), "firstMax": f.max, "lastP50": l.q(0.5), "lastP99": l.q(0.99), "lastMax": l.max });
            }
        }
        if s.cancels + s.falls + s.lost > 0 {
            t["cancels"] = s.cancels.into();
            t["falls"] = s.falls.into();
            t["lost"] = s.lost.into();
        }
        h["sendTick"] = t;
    });
}

#[cfg(test)]
pub mod tests {
    use super::*;
    thread_local! {
        /// a test's refusal of the next ring setups (the fallback test without a seccomp filter)
        pub static REFUSE: RefCell<Option<String>> = const { RefCell::new(None) };
        /// a test's run-time failure of the next send_all, before anything is handed over
        pub static FAIL_NEXT: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
        /// a test's Lost send (its index) after the next send_all's real sends
        pub static FAKE_LOST: std::cell::Cell<Option<usize>> = const { std::cell::Cell::new(None) };
        /// a test's clock for the flag file's reads (None: Instant::now)
        pub static CLOCK: std::cell::Cell<Option<Instant>> = const { std::cell::Cell::new(None) };
    }

    #[test]
    fn ring_holds_the_socket_cap() {
        // (one tick's sends in one submission while the process is at its socket cap)
        assert!(ENTRIES as usize >= crate::guard::GUARD.sockets as usize);
        assert!(ENTRIES.is_power_of_two());
    }

    #[test]
    fn hist_quantiles() {
        let mut h = Hist::new();
        for us in [3, 7, 12, 12, 4000, 9000] {
            h.add(us);
        }
        assert_eq!(h.n, 6);
        // (the 3rd of 6 is in the 10 to 15 µs bucket: its top)
        assert_eq!(h.q(0.5), 15);
        assert_eq!(h.max, 9000);
        assert_eq!(h.q(1.0), 9000);
    }

    #[test]
    fn flag_words() {
        let d = std::env::temp_dir().join(format!("tb-uring-flag-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&d);
        let f = d.join("uring");
        assert_eq!(read_flag(&f), None);
        for (w, v) in [("on\n", Some(true)), ("1", Some(true)), ("off", Some(false)), ("0\n", Some(false)), ("maybe", None)] {
            std::fs::write(&f, w).unwrap();
            assert_eq!(read_flag(&f), v, "{w:?}");
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
