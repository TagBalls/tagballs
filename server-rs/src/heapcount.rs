use std::alloc::{GlobalAlloc, Layout};
// (the same allocator as the server's build under the counting, so the process's resident memory is comparable)
#[cfg(feature = "mimalloc")]
use mimalloc::MiMalloc as Inner;
#[cfg(not(feature = "mimalloc"))]
use std::alloc::System as Inner;
use std::sync::atomic::{AtomicI64, AtomicU64, AtomicUsize, Ordering};

const SLOTS: usize = 1 << 15;
const DEPTH: usize = 12;
const HEAD: usize = 16;

struct Site {
    key: AtomicU64,
    bytes: AtomicI64,
    count: AtomicI64,
    frames: [AtomicUsize; DEPTH],
}
#[allow(clippy::declare_interior_mutable_const)]
const Z: AtomicUsize = AtomicUsize::new(0);
#[allow(clippy::declare_interior_mutable_const)]
const EMPTY: Site = Site { key: AtomicU64::new(0), bytes: AtomicI64::new(0), count: AtomicI64::new(0), frames: [Z; DEPTH] };
static SITES: [Site; SLOTS] = [EMPTY; SLOTS];
static LIVE: AtomicI64 = AtomicI64::new(0);
static COUNT: AtomicI64 = AtomicI64::new(0);
static EVER: AtomicU64 = AtomicU64::new(0);
static ALLOCS: AtomicU64 = AtomicU64::new(0);
/// allocations ever made (reallocs included: each is one): the bench's allocations per room-tick
pub fn allocs() -> u64 {
    ALLOCS.load(Ordering::Relaxed)
}

pub struct Counting;

/// the return addresses above this call, from the frame pointers
#[inline(always)]
fn chain() -> [usize; DEPTH] {
    let mut out = [0usize; DEPTH];
    #[cfg(target_arch = "aarch64")]
    unsafe {
        let mut fp: usize;
        core::arch::asm!("mov {}, x29", out(reg) fp);
        let start = fp;
        for o in out.iter_mut() {
            // (a frame record: the caller's frame pointer, then the return address; frames go up the stack)
            if fp == 0 || fp & 15 != 0 || fp < start || fp - start > (8 << 20) {
                break;
            }
            let next = *(fp as *const usize);
            // (the pointer authentication bits, if any, off)
            *o = *((fp + 8) as *const usize) & 0x0000_ffff_ffff_ffff;
            if next <= fp {
                break;
            }
            fp = next;
        }
    }
    // (x86_64: the same walk over rbp; needs RUSTFLAGS="-C force-frame-pointers=yes" (tools/mem-heap.sh), and the
    // standard library's own frames, built without them, are passed over to their caller's record)
    #[cfg(target_arch = "x86_64")]
    unsafe {
        let mut fp: usize;
        core::arch::asm!("mov {}, rbp", out(reg) fp);
        let start = fp;
        for o in out.iter_mut() {
            if fp == 0 || fp & 7 != 0 || fp < start || fp - start > (8 << 20) {
                break;
            }
            let next = *(fp as *const usize);
            *o = *((fp + 8) as *const usize);
            if next <= fp {
                break;
            }
            fp = next;
        }
    }
    out
}
fn slot_of(frames: &[usize; DEPTH]) -> usize {
    // (the two nearest frames are the allocator's own)
    let mut h = 0xcbf29ce484222325u64;
    for f in &frames[1..] {
        h = (h ^ *f as u64).wrapping_mul(0x100000001b3);
    }
    let key = h | 1;
    let mut i = (h >> 20) as usize & (SLOTS - 1);
    for _ in 0..SLOTS {
        let s = &SITES[i];
        let k = s.key.load(Ordering::Relaxed);
        if k == key {
            return i;
        }
        if k == 0 {
            match s.key.compare_exchange(0, key, Ordering::Relaxed, Ordering::Relaxed) {
                Ok(_) => {
                    for (a, f) in s.frames.iter().zip(frames.iter()) {
                        a.store(*f, Ordering::Relaxed);
                    }
                    return i;
                }
                Err(k) if k == key => return i,
                Err(_) => {}
            }
        }
        i = (i + 1) & (SLOTS - 1);
    }
    // (the table full: the last slot takes the rest)
    SLOTS - 1
}
#[inline(always)]
fn head(l: &Layout) -> usize {
    HEAD.max(l.align())
}
unsafe impl GlobalAlloc for Counting {
    #[inline(never)]
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let h = head(&l);
        let Ok(full) = Layout::from_size_align(l.size() + h, l.align().max(8)) else { return std::ptr::null_mut() };
        let p = Inner.alloc(full);
        if p.is_null() {
            return p;
        }
        let slot = slot_of(&chain());
        *(p.add(h - 8) as *mut usize) = slot;
        SITES[slot].bytes.fetch_add(l.size() as i64, Ordering::Relaxed);
        SITES[slot].count.fetch_add(1, Ordering::Relaxed);
        LIVE.fetch_add(l.size() as i64, Ordering::Relaxed);
        COUNT.fetch_add(1, Ordering::Relaxed);
        EVER.fetch_add(l.size() as u64, Ordering::Relaxed);
        ALLOCS.fetch_add(1, Ordering::Relaxed);
        p.add(h)
    }
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        let h = head(&l);
        let slot = *(p.sub(8) as *const usize);
        SITES[slot].bytes.fetch_sub(l.size() as i64, Ordering::Relaxed);
        SITES[slot].count.fetch_sub(1, Ordering::Relaxed);
        LIVE.fetch_sub(l.size() as i64, Ordering::Relaxed);
        COUNT.fetch_sub(1, Ordering::Relaxed);
        Inner.dealloc(p.sub(h), Layout::from_size_align_unchecked(l.size() + h, l.align().max(8)));
    }
    // (realloc: the default, a new allocation under the site that grew it, a copy and a free)
}

#[inline(never)]
pub fn anchor() {}

#[cfg(feature = "mimalloc")]
extern "C" {
    fn mi_process_info(elapsed: *mut usize, user: *mut usize, sys: *mut usize, rss: *mut usize, peak_rss: *mut usize, commit: *mut usize, peak_commit: *mut usize, faults: *mut usize);
}
/// `proc <seconds> rss <kB> hwm <kB> anon <kB> mi_commit <kB> mi_peak_commit <kB>`: the process's resident memory
/// (/proc/self/status, smaps_rollup's Anonymous) beside what mimalloc holds from the system (mi_process_info; 0 without it)
fn proc_line(secs: u64) -> String {
    let field = |text: &str, k: &str| text.lines().find(|l| l.starts_with(k)).and_then(|l| l.split_whitespace().nth(1)).and_then(|v| v.parse::<u64>().ok()).unwrap_or(0);
    let st = std::fs::read_to_string("/proc/self/status").unwrap_or_default();
    let sm = std::fs::read_to_string("/proc/self/smaps_rollup").unwrap_or_default();
    #[allow(unused_mut)]
    let (mut commit, mut peak) = (0usize, 0usize);
    #[cfg(feature = "mimalloc")]
    unsafe {
        let (mut a, mut b, mut c, mut d, mut e, mut f) = (0usize, 0usize, 0usize, 0usize, 0usize, 0usize);
        mi_process_info(&mut a, &mut b, &mut c, &mut d, &mut e, &mut commit, &mut peak, &mut f);
    }
    format!("proc {secs} rss {} hwm {} anon {} mi_commit {} mi_peak_commit {}\n", field(&st, "VmRSS:"), field(&st, "VmHWM:"), field(&sm, "Anonymous:"), commit / 1024, peak / 1024)
}

/// TB_HEAP_FILE: the totals every TB_HEAP_EVERY_S (30) s and the top TB_HEAP_SITES (40) sites every TB_HEAP_TOP_S
/// seconds, appended there
pub fn start() {
    let Ok(file) = std::env::var("TB_HEAP_FILE") else { return };
    let top_s: u64 = std::env::var("TB_HEAP_TOP_S").ok().and_then(|v| v.parse().ok()).unwrap_or(600);
    let sites: usize = std::env::var("TB_HEAP_SITES").ok().and_then(|v| v.parse().ok()).unwrap_or(40);
    let every: u64 = std::env::var("TB_HEAP_EVERY_S").ok().and_then(|v| v.parse().ok()).unwrap_or(30);
    std::thread::spawn(move || {
        use std::io::Write;
        let t0 = std::time::Instant::now();
        let mut next_top = top_s;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(every));
            let secs = t0.elapsed().as_secs();
            let mut out = String::new();
            let used = SITES.iter().filter(|s| s.key.load(Ordering::Relaxed) != 0).count();
            out.push_str(&format!("heap {secs} {} {} {} {used}\n", LIVE.load(Ordering::Relaxed), COUNT.load(Ordering::Relaxed), EVER.load(Ordering::Relaxed)));
            out.push_str(&proc_line(secs));
            if secs >= next_top {
                next_top += top_s;
                let mut v: Vec<(i64, i64, usize)> = SITES.iter().enumerate().filter(|(_, s)| s.key.load(Ordering::Relaxed) != 0).map(|(i, s)| (s.bytes.load(Ordering::Relaxed), s.count.load(Ordering::Relaxed), i)).collect();
                v.sort_by(|a, b| b.0.cmp(&a.0));
                out.push_str(&format!("top {secs} slide {:#x}\n", anchor as usize));
                for (bytes, count, i) in v.iter().take(sites) {
                    let fr: Vec<String> = SITES[*i].frames.iter().skip(1).map(|f| f.load(Ordering::Relaxed)).filter(|f| *f != 0).map(|f| format!("{f:#x}")).collect();
                    out.push_str(&format!("site {secs} {i} {bytes} {count} {}\n", fr.join(" ")));
                }
            }
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&file) {
                let _ = f.write_all(out.as_bytes());
            }
        }
    });
}
