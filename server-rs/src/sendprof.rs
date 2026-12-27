//! Timers on a socket's share of a room tick (the `send-prof` feature, off by default; never in a build for a box): the
//! step, the tick's messages, each seat's texts and snapshot, the coding, the WebSocket frame, the TLS seal, the write,
//! the read and its TLS open, the message handling. Each timer adds its time (the CPU's time stamp counter on x86_64,
//! the clock elsewhere) and the allocations made inside it (the counting allocator in main.rs under this feature) to
//! its row; every 5 s the process appends one line of running totals to TB_SEND_PROF (default
//! /dev/shm/tb-sendprof-<pid>.txt): `sp <unix ms> <tsc ns per 1000 ticks> <row>=<count>,<ticks>,<allocs> ...`.
//! Without the feature every call here is empty and the binary's code is the same as before.

/// the rows (names in NAMES, same order)
pub const STEP_ROOM: usize = 0;
pub const SIM: usize = 1;
pub const MAKE: usize = 2;
pub const TEXTS_P: usize = 3;
pub const TEXTS_S: usize = 4;
pub const FRAME_P: usize = 5;
pub const FRAME_S: usize = 6;
pub const CODE: usize = 7;
pub const HEAD: usize = 8;
pub const SEND_P: usize = 9;
pub const SEND_S: usize = 10;
pub const FLUSH_P: usize = 12;
pub const FLUSH_S: usize = 13;
pub const SEAL: usize = 14;
pub const WRITE: usize = 15;
pub const REREG: usize = 16;
pub const PULL: usize = 17;
pub const SOCK_READ: usize = 18;
pub const TLS_FEED: usize = 19;
pub const TLS_PLAIN: usize = 20;
pub const HANDLE: usize = 21;
pub const AFTER_READ: usize = 22;
pub const TICK_ALL: usize = 23;
pub const FLUSH_ALL: usize = 24;
pub const ROOM_REST: usize = 25;
pub const MEMO_HIT: usize = 26;
pub const SEAT_P: usize = 27;
pub const SEAT_S: usize = 28;
pub const WAKE: usize = 29;
pub const EVENTS: usize = 30;
pub const CHECK: usize = 31;
pub const MK_EV: usize = 32;
pub const MK_STATE: usize = 33;
pub const MK_PL: usize = 34;
pub const MK_BODY: usize = 35;
pub const MK_STATS: usize = 36;
pub const CHECK_BAD: usize = 37;
pub const ST_PRE: usize = 38;
pub const ST_INPUTS: usize = 39;
pub const ST_BEFORE: usize = 40;
pub const ST_WORLD: usize = 41;
pub const ST_FFI: usize = 42;
pub const ST_READ: usize = 43;
pub const ST_AFTER: usize = 44;
pub const ST_POST: usize = 45;
pub const ST_SNAP: usize = 46;
pub const CB_PRE: usize = 47;
pub const CB_CONT: usize = 48;
pub const CB_RAY: usize = 49;
pub const CB_QUERY: usize = 50;
pub const ST_TOUCH: usize = 51;
pub const ST_MODES: usize = 52;
pub const ST_POWER: usize = 53;
// (Box2D's own profile of each world step, b2Profile, summed in ns in the third column; counts summed per step)
pub const B2_STEP: usize = 54;
pub const B2_PAIRS: usize = 55;
pub const B2_COLLIDE: usize = 56;
pub const B2_SOLVE: usize = 57;
pub const B2_SETUP: usize = 58;
pub const B2_CONSTR: usize = 59;
pub const B2_PREP: usize = 60;
pub const B2_INTV: usize = 61;
pub const B2_WARM: usize = 62;
pub const B2_IMP: usize = 63;
pub const B2_INTP: usize = 64;
pub const B2_RELAX: usize = 65;
pub const B2_REST: usize = 66;
pub const B2_STORE: usize = 67;
pub const B2_SPLIT: usize = 68;
pub const B2_TRANS: usize = 69;
pub const B2_REFIT: usize = 70;
pub const B2_BULLETS: usize = 71;
pub const B2_SLEEP: usize = 72;
pub const B2_SENSORS: usize = 73;
pub const N_BODIES: usize = 74;
pub const N_SHAPES: usize = 75;
pub const N_CONTACTS: usize = 76;
pub const N_AWAKE: usize = 77;
pub const N_ISLANDS: usize = 78;
pub const N_STATIC: usize = 79;
pub const N_AWAKE_BODIES: usize = 80;
pub const N_MOVING: usize = 81;
pub const B2_MISMATCH: usize = 82;
pub const N_TREE: usize = 83;
// (inside room.rs snapshot: the body, the view filters, team aims, the rest, the brain's tick; tile_rules a ball)
pub const SN_BODY: usize = 84;
pub const SN_VIEW: usize = 85;
pub const SN_AIM: usize = 86;
pub const SN_REST: usize = 87;
pub const SN_BRAIN: usize = 88;
pub const SN_BOTS: usize = 89;
pub const TILE_RULES: usize = 90;
// (Box2D's contact solver width this world runs, 4 or 8: b2GetSIMDWidth, picked at run time)
pub const N_SIMD: usize = 91;
// (the tick loop: the room step run a second time at once (TB_SP_TWICE, research only: the room plays twice as fast),
// the tick's step pass and message pass over all rooms, the loop's idle wait)
pub const SIM2: usize = 92;
pub const PH_SIM: usize = 93;
pub const PH_OUT: usize = 94;
pub const IDLE: usize = 95;
// (TB_SP_ONEPASS=alt: the order flips every 30 ticks in one process, so both share the box's load: each tick's work,
// each room's step half and message half, by order)
pub const T_TWO: usize = 96;
pub const T_ONE: usize = 97;
pub const S_TWO: usize = 98;
pub const S_ONE: usize = 99;
pub const O_TWO: usize = 100;
pub const O_ONE: usize = 101;
pub const N: usize = 102;
pub const NAMES: [&str; N] = [
    "step_room", "sim", "make", "texts_p", "texts_s", "frame_p", "frame_s", "code", "head", "send_p", "send_s", "spare", "flush_p", "flush_s", "seal", "write", "rereg", "pull", "sock_read", "tls_feed", "tls_plain", "handle",
    "after_read", "tick_all", "flush_all", "room_rest", "memo_hit", "seat_p", "seat_s", "wake", "events", "check",
    "mk_ev", "mk_state", "mk_pl", "mk_body", "mk_stats", "check_bad",
    "st_pre", "st_inputs", "st_before", "st_world", "st_ffi", "st_read", "st_after", "st_post", "st_snap", "cb_pre", "cb_cont", "cb_ray", "cb_query", "st_touch", "st_modes", "st_power",
    "b2_step", "b2_pairs", "b2_collide", "b2_solve", "b2_setup", "b2_constr", "b2_prep", "b2_intv", "b2_warm", "b2_imp", "b2_intp", "b2_relax", "b2_rest", "b2_store", "b2_split", "b2_trans", "b2_refit", "b2_bullets", "b2_sleep", "b2_sensors",
    "n_bodies", "n_shapes", "n_contacts", "n_awake", "n_islands", "n_static", "n_awake_bodies", "n_moving", "b2_mismatch", "n_tree",
    "sn_body", "sn_view", "sn_aim", "sn_rest", "sn_brain", "sn_bots", "tile_rules", "n_simd",
    "sim2", "ph_sim", "ph_out", "idle", "t_two", "t_one", "s_two", "s_one", "o_two", "o_one",
];

#[cfg(feature = "send-prof")]
mod imp {
    use super::{N, NAMES};
    use std::cell::{Cell, RefCell};
    use std::io::Write;
    use std::time::Instant;

    thread_local! {
        static ACC: RefCell<[[u64; 3]; N]> = const { RefCell::new([[0; 3]; N]) };
        pub static ALLOCS: Cell<u64> = const { Cell::new(0) };
        static START: RefCell<Option<(Instant, u64, Instant)>> = const { RefCell::new(None) };
    }
    #[inline(always)]
    pub fn now() -> u64 {
        #[cfg(target_arch = "x86_64")]
        unsafe {
            core::arch::x86_64::_rdtsc()
        }
        #[cfg(not(target_arch = "x86_64"))]
        {
            static T0: std::sync::OnceLock<Instant> = std::sync::OnceLock::new();
            T0.get_or_init(Instant::now).elapsed().as_nanos() as u64
        }
    }
    #[inline(always)]
    pub fn allocs() -> u64 {
        ALLOCS.try_with(|a| a.get()).unwrap_or(0)
    }
    /// one allocation (main.rs's counting allocator)
    #[inline(always)]
    pub fn alloc_one() {
        let _ = ALLOCS.try_with(|a| a.set(a.get() + 1));
    }
    pub struct T(usize, u64, u64);
    #[inline(always)]
    pub fn t(k: usize) -> T {
        T(k, now(), allocs())
    }
    impl Drop for T {
        #[inline(always)]
        fn drop(&mut self) {
            let (d, a) = (now().wrapping_sub(self.1), allocs().wrapping_sub(self.2));
            ACC.with(|x| {
                let r = &mut x.borrow_mut()[self.0];
                r[0] += 1;
                r[1] += d;
                r[2] += a;
            });
        }
    }
    pub fn count(k: usize, n: u64) {
        ACC.with(|x| x.borrow_mut()[k][0] += n);
    }
    /// a row's three columns added to as given (Box2D's profile: one step, its ns in the third)
    pub fn add(k: usize, n: u64, t: u64, a: u64) {
        ACC.with(|x| {
            let r = &mut x.borrow_mut()[k];
            r[0] += n;
            r[1] += t;
            r[2] += a;
        });
    }
    /// every 5 s, the running totals as one line
    pub fn dump() {
        dump_at(false)
    }
    /// the running totals now (the end of a bench or a replay)
    pub fn dump_final() {
        dump_at(true)
    }
    fn dump_at(force: bool) {
        START.with(|s| {
            let mut s = s.borrow_mut();
            let (t0, c0, last) = *s.get_or_insert_with(|| (Instant::now(), now(), Instant::now()));
            if !force && last.elapsed().as_secs_f64() < 5.0 {
                return;
            }
            s.as_mut().unwrap().2 = Instant::now();
            let ns = t0.elapsed().as_nanos() as f64;
            let ticks = now().wrapping_sub(c0) as f64;
            let per1000 = if ticks > 0.0 { ns / ticks * 1000.0 } else { 0.0 };
            let path = std::env::var("TB_SEND_PROF").unwrap_or_else(|_| format!("/dev/shm/tb-sendprof-{}.txt", std::process::id()));
            let ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
            let mut line = format!("sp {ms} {per1000:.3}");
            ACC.with(|x| {
                for (k, r) in x.borrow().iter().enumerate() {
                    line.push_str(&format!(" {}={},{},{}", NAMES[k], r[0], r[1], r[2]));
                }
            });
            line.push('\n');
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = f.write_all(line.as_bytes());
            }
        });
    }
}
#[cfg(feature = "send-prof")]
pub use imp::{add, alloc_one, count, dump, dump_final, t, T};
/// TB_SEND_CHECK=1 (send-prof builds only): each tick's texts also made the old way and compared (rows check, check_bad)
#[cfg(feature = "send-prof")]
pub fn checking() -> bool {
    static C: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *C.get_or_init(|| std::env::var("TB_SEND_CHECK").as_deref() == Ok("1"))
}

/// research knobs, send-prof builds only (always false without the feature): TB_SP_SPIN=1 the loop polls without
/// sleeping (the core never idles: separates idle-state cache loss from the send path's), TB_SP_TWICE=1 each room's step
/// runs twice, the second timed alone (row sim2: the step's cost with its code and data just used), TB_SP_ONEPASS=1 the
/// tick loop's old order (each room's messages right after its step, net.rs)
#[cfg(feature = "send-prof")]
pub fn knob(k: usize) -> bool {
    static C: std::sync::OnceLock<[bool; 3]> = std::sync::OnceLock::new();
    let on = |k: &str| std::env::var(k).as_deref() == Ok("1");
    C.get_or_init(|| [on("TB_SP_SPIN"), on("TB_SP_TWICE"), on("TB_SP_ONEPASS")])[k]
}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn knob(_: usize) -> bool {
    false
}
/// the tick loop's order this tick: TB_SP_ONEPASS=1 the old one always, =alt the old one on every other run of 30
/// ticks (send-prof builds only; false without the feature)
#[cfg(feature = "send-prof")]
pub fn onepass(tick: u64) -> bool {
    static A: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    knob(ONEPASS) || (*A.get_or_init(|| std::env::var("TB_SP_ONEPASS").as_deref() == Ok("alt")) && (tick / 30) % 2 == 1)
}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn onepass(_: u64) -> bool {
    false
}
pub const SPIN: usize = 0;
pub const TWICE: usize = 1;
pub const ONEPASS: usize = 2;

#[cfg(not(feature = "send-prof"))]
pub struct T;
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn t(_: usize) -> T {
    T
}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn count(_: usize, _: u64) {}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn dump() {}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn dump_final() {}
#[cfg(not(feature = "send-prof"))]
#[inline(always)]
pub fn add(_: usize, _: u64, _: u64, _: u64) {}
