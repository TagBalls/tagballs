use std::any::Any;
use std::cell::{Cell, RefCell};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::OnceLock;

/// panics caught since the start, on any thread (/healthz `panics`)
static PANICS: AtomicU64 = AtomicU64::new(0);
pub fn count() -> u64 {
    PANICS.load(Ordering::Relaxed)
}
pub fn note() {
    PANICS.fetch_add(1, Ordering::Relaxed);
}

thread_local! {
    /// the last panic on this thread as the hook saw it: its message and where (file:line)
    static LAST: RefCell<Option<String>> = const { RefCell::new(None) };
    /// the room the server thread is working on (its index in net.rs's rooms; usize::MAX: none), so a panic is put
    /// down to the room it happened in
    static AT: Cell<usize> = const { Cell::new(usize::MAX) };
}
/// the room being worked on from now (net.rs)
pub fn at_room(r: usize) {
    AT.set(r);
}
pub fn room_now() -> Option<usize> {
    Some(AT.get()).filter(|r| *r != usize::MAX)
}

/// the panic hook, once: a line on stderr through logq.rs (never a blocking write on the room loop), and the message
/// with its place kept for the server's own line (taken)
pub fn install_hook() {
    static ONCE: OnceLock<()> = OnceLock::new();
    ONCE.get_or_init(|| {
        std::panic::set_hook(Box::new(move |info| {
            let msg = payload_text(info.payload());
            let at = info.location().map_or(String::new(), |l| format!(" at {}:{}", l.file(), l.line()));
            let thread = std::thread::current().name().unwrap_or("?").to_string();
            warn_line!("thread '{thread}' panicked{at}: {}", msg.replace(['\n', '\r'], " "));
            let _ = LAST.try_with(|c| c.try_borrow_mut().map(|mut c| *c = Some(format!("{msg}{at}"))));
        }));
    });
}
fn payload_text(p: &(dyn Any + Send)) -> String {
    if let Some(s) = p.downcast_ref::<&str>() {
        s.to_string()
    } else if let Some(s) = p.downcast_ref::<String>() {
        s.clone()
    } else {
        "a panic".to_string()
    }
}
/// a caught panic's message with its place (the hook's), on one line
pub fn text(p: &(dyn Any + Send)) -> String {
    let t = LAST.try_with(|c| c.try_borrow_mut().ok().and_then(|mut c| c.take())).ok().flatten().unwrap_or_else(|| payload_text(p));
    t.replace(['\n', '\r'], " ")
}

/// what went wrong where: a panic caught by `catch`, with the room it happened in
pub struct Caught {
    pub room: Option<usize>,
    pub msg: String,
}
/// f, a panic caught (counted, its room and message kept); the room marker is cleared before and after
pub fn catch<T>(f: impl FnOnce() -> T) -> Result<T, Caught> {
    AT.set(usize::MAX);
    let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(f));
    let room = room_now();
    AT.set(usize::MAX);
    r.map_err(|p| {
        note();
        Caught { room, msg: text(p.as_ref()) }
    })
}
/// catch, with the room marked first (a call into one room)
pub fn in_room<T>(r: usize, f: impl FnOnce() -> T) -> Result<T, Caught> {
    catch(|| {
        AT.set(r);
        f()
    })
}
/// a std mutex's value even after a panic while it was held (the panic was caught elsewhere; what it guards is a plain
/// value that is whole between statements)
pub fn lock<T>(m: &std::sync::Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// TB_TEST_PANIC=<room>@<tick>:<step|msg|ffi> (tools/panic-check.ts only; off by default, never set on a box, and
/// nothing a page sends can set it): that room panics at that tick in its step, in its next message, or inside a
/// physics callback of its next step
struct TestPanic {
    room: String,
    tick: u32,
    at: String,
}
fn test_panic() -> Option<&'static TestPanic> {
    static T: OnceLock<Option<TestPanic>> = OnceLock::new();
    T.get_or_init(|| {
        let v = std::env::var("TB_TEST_PANIC").ok()?;
        let (room, rest) = v.split_once('@')?;
        let (tick, at) = rest.split_once(':')?;
        Some(TestPanic { room: room.to_string(), tick: tick.parse().ok()?, at: at.to_string() })
    })
    .as_ref()
}
/// the check's panic, when this room is the one and its tick has come (once; a physics callback's: each step until a
/// callback came, FFI_FIRED)
pub fn test_due(room: &str, tick: u32, at: &str) -> bool {
    static DONE: AtomicBool = AtomicBool::new(false);
    match test_panic() {
        Some(t) if t.at == at && t.room == room && tick >= t.tick => {
            if at == "ffi" {
                !FFI_FIRED.load(Ordering::Relaxed)
            } else {
                !DONE.swap(true, Ordering::Relaxed)
            }
        }
        _ => false,
    }
}
/// armed for a physics callback in this step only (tb2.rs reads it in each callback), and whether one came
pub static FFI_ARMED: AtomicBool = AtomicBool::new(false);
pub static FFI_FIRED: AtomicBool = AtomicBool::new(false);
