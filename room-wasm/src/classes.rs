//! The module's allocator (wasm32 only; the native twin and tb-rooms keep the system's). A room's tick makes and drops
//! thousands of small blocks (JSON values and their keys, strings, short lists), and Rust's default for wasm32
//! (dlmalloc: bins, splitting and coalescing on every call) spent about a tenth of a tick on them. Here a block of up to
//! 1 KiB comes from one of 64 size classes (16 bytes apart): a freed block goes on its class's list and the next
//! request of that class takes it back, new blocks are cut from 64 KiB slabs. Bigger blocks, and any alignment above 16,
//! go to dlmalloc as before. Small blocks are never given back to dlmalloc: the module's memory is the most it held at
//! once, as a wasm memory never shrinks anyway. One thread (a page's worker), so no locks.
//! Where a block lives changes nothing the room computes: no code reads an address as a number.
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::UnsafeCell;

const STEP: usize = 16;
const CLASSES: usize = 64;
const SMALL: usize = STEP * CLASSES;
const SLAB: usize = 64 * 1024;

struct State {
    /// each class's freed blocks (the first word of a free block is the next one)
    free: [*mut u8; CLASSES],
    /// the slab being cut: next free byte and its end
    at: *mut u8,
    end: *mut u8,
}

pub struct Classes(UnsafeCell<State>);
// (wasm32 without threads: one thread touches it)
unsafe impl Sync for Classes {}

impl Classes {
    pub const fn new() -> Classes {
        Classes(UnsafeCell::new(State { free: [std::ptr::null_mut(); CLASSES], at: std::ptr::null_mut(), end: std::ptr::null_mut() }))
    }
}

/// the class of a small request (0 for 1 to 16 bytes), None for one dlmalloc serves
#[inline]
fn class(l: &Layout) -> Option<usize> {
    (l.size() <= SMALL && l.align() <= STEP).then(|| (l.size().max(1) - 1) / STEP)
}

unsafe impl GlobalAlloc for Classes {
    // (not inlined: the calls stay calls, as dlmalloc's are; inlined into every caller it made the module 1.2 MB
    // bigger at opt-level 3)
    #[inline(never)]
    unsafe fn alloc(&self, l: Layout) -> *mut u8 {
        let Some(c) = class(&l) else { return System.alloc(l) };
        let s = &mut *self.0.get();
        let p = s.free[c];
        if !p.is_null() {
            s.free[c] = *(p as *mut *mut u8);
            return p;
        }
        let n = (c + 1) * STEP;
        if (s.end as usize) - (s.at as usize) < n {
            // (the rest of the old slab is left: at most one block's worth)
            let slab = System.alloc(Layout::from_size_align_unchecked(SLAB, STEP));
            if slab.is_null() {
                return slab;
            }
            s.at = slab;
            s.end = slab.add(SLAB);
        }
        let p = s.at;
        s.at = p.add(n);
        p
    }
    #[inline(never)]
    unsafe fn dealloc(&self, p: *mut u8, l: Layout) {
        let Some(c) = class(&l) else { return System.dealloc(p, l) };
        let s = &mut *self.0.get();
        *(p as *mut *mut u8) = s.free[c];
        s.free[c] = p;
    }
    unsafe fn alloc_zeroed(&self, l: Layout) -> *mut u8 {
        if class(&l).is_none() {
            return System.alloc_zeroed(l);
        }
        let p = self.alloc(l);
        if !p.is_null() {
            std::ptr::write_bytes(p, 0, l.size());
        }
        p
    }
    unsafe fn realloc(&self, p: *mut u8, l: Layout, size: usize) -> *mut u8 {
        let nl = Layout::from_size_align_unchecked(size, l.align());
        match (class(&l), class(&nl)) {
            (None, None) => System.realloc(p, l, size),
            (Some(a), Some(b)) if a == b => p,
            _ => {
                let q = self.alloc(nl);
                if !q.is_null() {
                    std::ptr::copy_nonoverlapping(p, q, l.size().min(size));
                    self.dealloc(p, l);
                }
                q
            }
        }
    }
}
