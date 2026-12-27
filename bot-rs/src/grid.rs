//! The bots' grid searches (server/botMap.ts dijkstra: the distance fields; findPath's search: the routes), the same numbers as the TypeScript: every
//! sum an IEEE double as in JavaScript, in the same order, each stored as a float (Math.fround) where the TypeScript
//! stores into a Float32Array, and the same min-heap (botMap.ts TypedHeap: the same order, ties included). A grid is
//! copied in once (gr_* buffers, then gr_set) and kept until another comes; a search's result is read from DIST.
//! Behind shared/botPerfLive.ts KERNELS.

/* the grid (botMap.ts Grid): w x h cells, each cell's cost (f32, Infinity a wall), one-way arrow (0 none, else an index
   into LIP_DIRS plus one), the flow (x, y per cell; empty: none), the cut steps (from * N + to, sorted), and the cells
   that lead into each (back: back_start[k]..back_start[k + 1] in back_list; empty: none) */
static mut COST: Vec<f32> = Vec::new();
static mut ONEWAY: Vec<u8> = Vec::new();
static mut FLOW: Vec<f32> = Vec::new();
static mut CUT: Vec<u64> = Vec::new();
static mut CUT_IN: Vec<f64> = Vec::new();
static mut BACK_START: Vec<u32> = Vec::new();
static mut BACK_LIST: Vec<i32> = Vec::new();
static mut BLOCKED: Vec<u8> = Vec::new();
static mut SOURCES: Vec<f64> = Vec::new();
static mut W: usize = 0;
static mut H: usize = 0;
static mut HAS_FLOW: bool = false;
static mut HAS_BACK: bool = false;
/* a search's working memory and result */
static mut DIST: Vec<f32> = Vec::new();
static mut DONE: Vec<u8> = Vec::new();
static mut HF: Vec<f64> = Vec::new();
static mut HK: Vec<i32> = Vec::new();

/* straight, then diagonal (as signs): botMap.ts LIP_DIRS */
const LIP_DIRS: [[f64; 2]; 8] = [[1.0, 0.0], [-1.0, 0.0], [0.0, -1.0], [0.0, 1.0], [1.0, -1.0], [-1.0, -1.0], [1.0, 1.0], [-1.0, 1.0]];

fn grow<T: Copy>(v: &mut Vec<T>, n: usize, z: T) -> *mut T {
    if v.len() < n { v.resize(n, z); }
    v.as_mut_ptr()
}
#[no_mangle]
pub extern "C" fn gr_cost(n: usize) -> *mut f32 { unsafe { grow(&mut COST, n, 0.0) } }
#[no_mangle]
pub extern "C" fn gr_oneway(n: usize) -> *mut u8 { unsafe { grow(&mut ONEWAY, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_flow(n: usize) -> *mut f32 { unsafe { grow(&mut FLOW, n, 0.0) } }
#[no_mangle]
pub extern "C" fn gr_cut(n: usize) -> *mut f64 { unsafe { grow(&mut CUT_IN, n, 0.0) } }
#[no_mangle]
pub extern "C" fn gr_back_start(n: usize) -> *mut u32 { unsafe { grow(&mut BACK_START, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_back_list(n: usize) -> *mut i32 { unsafe { grow(&mut BACK_LIST, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_blocked(n: usize) -> *mut u8 { unsafe { grow(&mut BLOCKED, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_sources(n: usize) -> *mut f64 { unsafe { grow(&mut SOURCES, n, 0.0) } }
#[no_mangle]
pub extern "C" fn gr_dist() -> *const f32 { unsafe { DIST.as_ptr() } }

/* the grid in the buffers is w x h, with flow or not, ncut cut steps and back links or not */
#[no_mangle]
pub extern "C" fn gr_set(w: usize, h: usize, flow: u32, ncut: usize, back: u32) {
    unsafe {
        W = w;
        H = h;
        HAS_FLOW = flow != 0;
        HAS_BACK = back != 0;
        CUT.clear();
        for i in 0..ncut { CUT.push(CUT_IN[i] as u64); }
        CUT.sort_unstable();
        let n = w * h;
        if DIST.len() < n { DIST.resize(n, 0.0); }
        if DONE.len() < n { DONE.resize(n, 0); }
    }
}

/* botMap.ts TypedHeap: push and pop the same way, so cells of equal cost come off in the same order */
struct Heap { n: usize, top: f64 }
impl Heap {
    #[inline(always)]
    unsafe fn push(&mut self, f: f64, k: i32) {
        if self.n == HF.len() { HF.push(0.0); HK.push(0); }
        let fs = HF.as_mut_ptr();
        let ks = HK.as_mut_ptr();
        let mut i = self.n;
        self.n += 1;
        while i > 0 {
            let p = (i - 1) >> 1;
            if *fs.add(p) <= f { break; }
            *fs.add(i) = *fs.add(p);
            *ks.add(i) = *ks.add(p);
            i = p;
        }
        *fs.add(i) = f;
        *ks.add(i) = k;
    }
    #[inline(always)]
    unsafe fn pop(&mut self) -> i32 {
        let fs = HF.as_mut_ptr();
        let ks = HK.as_mut_ptr();
        let k = *ks;
        self.top = *fs;
        self.n -= 1;
        let n = self.n;
        let lf = *fs.add(n);
        let lk = *ks.add(n);
        if n > 0 {
            let mut i = 0usize;
            loop {
                let l = i * 2 + 1;
                let r = l + 1;
                let mut m = usize::MAX;
                let mut mf = lf;
                if l < n && *fs.add(l) < mf { m = l; mf = *fs.add(l); }
                if r < n && *fs.add(r) < mf { m = r; }
                if m == usize::MAX { break; }
                *fs.add(i) = *fs.add(m);
                *ks.add(i) = *ks.add(m);
                i = m;
            }
            *fs.add(i) = lf;
            *ks.add(i) = lk;
        }
        k
    }
}

/* botMap.ts against: the cost of going (dx, dy) against a cell's push */
#[inline(always)]
unsafe fn against(k: usize, dx: f64, dy: f64) -> f64 {
    let fx = *FLOW.get_unchecked(k * 2) as f64;
    let fy = *FLOW.get_unchecked(k * 2 + 1) as f64;
    /* (!fx && !fy: each zero or NaN) */
    if (fx == 0.0 || fx.is_nan()) && (fy == 0.0 || fy.is_nan()) { return 0.0; }
    let dot = (dx * fx + dy * fy) / (if dx != 0.0 && dy != 0.0 { 1.414 } else { 1.0 });
    if dot < 0.0 { -dot * 2.5 } else { 0.0 }
}

/* botMap.ts dijkstra: out from nsrc sources (SOURCES), BLOCKED as walls too when blocked is set; the field in DIST */
#[no_mangle]
pub extern "C" fn gr_dijkstra(nsrc: usize, blocked: u32) {
    unsafe {
        let w = W;
        let h = H;
        let n = w * h;
        let cost = COST.as_ptr();
        let dist = DIST.as_mut_ptr();
        let done = DONE.as_mut_ptr();
        let bl = blocked != 0;
        let blk = BLOCKED.as_ptr();
        for i in 0..n { *dist.add(i) = f32::INFINITY; *done.add(i) = 0; }
        let mut heap = Heap { n: 0, top: 0.0 };
        for i in 0..nsrc {
            let s = SOURCES[i];
            /* (Number.isInteger(s) && s >= 0 && s < N) */
            if s.is_finite() && s.trunc() == s && s >= 0.0 && s < n as f64 {
                let s = s as usize;
                *dist.add(s) = 0.0;
                heap.push(0.0, s as i32);
            }
        }
        let open = |k: usize| -> bool { *cost.add(k) != f32::INFINITY && !(bl && *blk.add(k) != 0) };
        let flow = HAS_FLOW;
        let nn = n as u64;
        let cut = !CUT.is_empty();
        let cut_at = |a: usize, b: usize| -> bool { cut && CUT.binary_search(&(a as u64 * nn + b as u64)).is_ok() };
        let mut work: usize = 0;
        let cap = n * 9;
        while heap.n > 0 {
            /* (work++ < N * 9) */
            let ok = work < cap;
            work += 1;
            if !ok { break; }
            let k = heap.pop() as usize;
            let d = heap.top;
            if *done.add(k) != 0 || d > *dist.add(k) as f64 { continue; }
            *done.add(k) = 1;
            let x = k % w;
            let y = k / w;
            let ow = *ONEWAY.get_unchecked(k);
            for dyi in -1i32..=1 {
                for dxi in -1i32..=1 {
                    if dxi == 0 && dyi == 0 { continue; }
                    let nx = x as i64 + dxi as i64;
                    let ny = y as i64 + dyi as i64;
                    if nx < 0 || ny < 0 || nx >= w as i64 || ny >= h as i64 { continue; }
                    let (nx, ny) = (nx as usize, ny as usize);
                    let nk = ny * w + nx;
                    if *done.add(nk) != 0 || !open(nk) { continue; }
                    if cut_at(nk, k) { continue; }
                    let diag = dxi != 0 && dyi != 0;
                    if diag && (!open(y * w + nx) || !open(ny * w + x)) { continue; }
                    let dx = dxi as f64;
                    let dy = dyi as f64;
                    if ow != 0 {
                        let o = LIP_DIRS[(ow - 1) as usize];
                        if dx * o[0] + dy * o[1] > 0.0 { continue; }
                    }
                    let step = *cost.add(nk) as f64 + (if flow { against(nk, -dx, -dy) } else { 0.0 });
                    let nd = (d + (if diag { 1.414 } else { 1.0 }) * step) as f32;
                    if (nd as f64) < *dist.add(nk) as f64 {
                        *dist.add(nk) = nd;
                        heap.push(nd as f64, nk as i32);
                    }
                }
            }
            if HAS_BACK {
                let a = BACK_START[k] as usize;
                let b = BACK_START[k + 1] as usize;
                for j in a..b {
                    let nk = BACK_LIST[j] as usize;
                    if *done.add(nk) != 0 || !open(nk) { continue; }
                    let nd = (d + 2.2 * *cost.add(nk) as f64) as f32;
                    if (nd as f64) < *dist.add(nk) as f64 {
                        *dist.add(nk) = nd;
                        heap.push(nd as f64, nk as i32);
                    }
                }
            }
        }
    }
}

/* ---------- the route search (botMap.ts findPath's search: A*, or Dijkstra with portals, pads or stairs about) ----------
   On the grid above, plus its ramp lips, tall ramp tiles and stairs (gr_lip, gr_ramp, gr_links_*). Per search: the
   costs added (EXTRA: the plan's dangers, the wall-room costs outside their written stretch already in, as the
   TypeScript reads them), the guide field (HFIELD), the portals' and pads' estimates (WARP_*), the portals (JUMP_*) and
   pads (LAUNCH_*). Whether a cell is blocked right now is JavaScript's to say: asked once per cell per search, through
   the import js_blocked, in the TypeScript's order. The route comes back in PATH (goal first), its length in OUT[0],
   the cells taken off the open list in OUT[1]. */
static mut LIP: Vec<u8> = Vec::new();
static mut RAMP: Vec<u8> = Vec::new();
static mut HAS_RAMP: bool = false;
static mut LINK_START: Vec<u32> = Vec::new();
static mut LINK_LIST: Vec<i32> = Vec::new();
static mut HAS_LINKS: bool = false;
static mut EXTRA: Vec<f32> = Vec::new();
static mut HFIELD: Vec<f32> = Vec::new();
static mut WX: [i32; 256] = [0; 256];
static mut WY: [i32; 256] = [0; 256];
static mut WA: [f64; 256] = [0.0; 256];
/* portals: JUMP_IN (from, to pairs) per search; JUMP_AT[k] the cell it leads to (-1 none), cleared after */
static mut JUMP_IN: Vec<i32> = Vec::new();
/* (portaltrip) a portal's cell is a trip: the search leaves it only through its jump, never on foot (the room takes a
   ball rolling over a portal ready for it) */
static mut TRIP: bool = false;
#[no_mangle]
pub extern "C" fn as_trip(on: u32) { unsafe { TRIP = on != 0; } }
static mut JUMP_AT: Vec<i32> = Vec::new();
/* pads: LAUNCH_IN per pad (cell, has tc, land[9], len[9], tc[9]: 29 numbers); LAUNCH_AT[k] the pad's index (-1 none) */
static mut LAUNCH_IN: Vec<f64> = Vec::new();
static mut LAUNCH_AT: Vec<i32> = Vec::new();
const LREC: usize = 29;
/* the search's working memory (botMap.ts Work), stamped per search */
static mut GEN: u32 = 0;
static mut SEEN: Vec<u32> = Vec::new();
static mut GS: Vec<f32> = Vec::new();
static mut FROM: Vec<i32> = Vec::new();
static mut SHUT: Vec<u32> = Vec::new();
static mut ASK: Vec<u32> = Vec::new();
static mut OKS: Vec<u8> = Vec::new();
static mut AF: Vec<f64> = Vec::new();
static mut AK: Vec<i32> = Vec::new();
static mut PATH: Vec<i32> = Vec::new();
static mut OUT: [f64; 2] = [0.0; 2];

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn js_blocked(k: i32) -> i32;
}
#[cfg(target_arch = "wasm32")]
#[inline(always)]
fn blocked(k: usize) -> bool { unsafe { js_blocked(k as i32) != 0 } }
#[cfg(not(target_arch = "wasm32"))]
fn blocked(_k: usize) -> bool { false }

#[no_mangle]
pub extern "C" fn gr_lip(n: usize) -> *mut u8 { unsafe { grow(&mut LIP, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_ramp(n: usize) -> *mut u8 { unsafe { grow(&mut RAMP, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_link_start(n: usize) -> *mut u32 { unsafe { grow(&mut LINK_START, n, 0) } }
#[no_mangle]
pub extern "C" fn gr_link_list(n: usize) -> *mut i32 { unsafe { grow(&mut LINK_LIST, n, 0) } }
/* the grid's lips, ramps and stairs are in the buffers (after gr_set) */
#[no_mangle]
pub extern "C" fn gr_set_route(ramp: u32, links: u32) {
    unsafe {
        HAS_RAMP = ramp != 0;
        HAS_LINKS = links != 0;
        let n = W * H;
        if SEEN.len() < n {
            SEEN.resize(n, 0); GS.resize(n, 0.0); FROM.resize(n, 0); SHUT.resize(n, 0); ASK.resize(n, 0); OKS.resize(n, 0);
            JUMP_AT.resize(n, -1); LAUNCH_AT.resize(n, -1);
        }
    }
}
#[no_mangle]
pub extern "C" fn as_extra(n: usize) -> *mut f32 { unsafe { grow(&mut EXTRA, n, 0.0) } }
#[no_mangle]
pub extern "C" fn as_field(n: usize) -> *mut f32 { unsafe { grow(&mut HFIELD, n, 0.0) } }
#[no_mangle]
pub extern "C" fn as_warps() -> *mut f64 { core::ptr::addr_of_mut!(WA) as *mut f64 }
#[no_mangle]
pub extern "C" fn as_warp_x() -> *mut i32 { core::ptr::addr_of_mut!(WX) as *mut i32 }
#[no_mangle]
pub extern "C" fn as_warp_y() -> *mut i32 { core::ptr::addr_of_mut!(WY) as *mut i32 }
#[no_mangle]
pub extern "C" fn as_jumps(n: usize) -> *mut i32 { unsafe { grow(&mut JUMP_IN, n, 0) } }
#[no_mangle]
pub extern "C" fn as_launches(n: usize) -> *mut f64 { unsafe { grow(&mut LAUNCH_IN, n, 0.0) } }
#[no_mangle]
pub extern "C" fn as_path() -> *const i32 { unsafe { PATH.as_ptr() } }
#[no_mangle]
pub extern "C" fn as_out() -> *const f64 { core::ptr::addr_of!(OUT) as *const f64 }

/* the A* heap: botMap.ts TypedHeap's order, ties included */
#[inline(always)]
unsafe fn apush(n: &mut usize, f: f64, k: i32) {
    if *n == AF.len() { AF.push(0.0); AK.push(0); }
    let fs = AF.as_mut_ptr();
    let ks = AK.as_mut_ptr();
    let mut i = *n;
    *n += 1;
    while i > 0 {
        let p = (i - 1) >> 1;
        if *fs.add(p) <= f { break; }
        *fs.add(i) = *fs.add(p);
        *ks.add(i) = *ks.add(p);
        i = p;
    }
    *fs.add(i) = f;
    *ks.add(i) = k;
}
#[inline(always)]
unsafe fn apop(n: &mut usize) -> i32 {
    let fs = AF.as_mut_ptr();
    let ks = AK.as_mut_ptr();
    let k = *ks;
    *n -= 1;
    let m0 = *n;
    let lf = *fs.add(m0);
    let lk = *ks.add(m0);
    if m0 > 0 {
        let mut i = 0usize;
        loop {
            let l = i * 2 + 1;
            let r = l + 1;
            let mut m = usize::MAX;
            let mut mf = lf;
            if l < m0 && *fs.add(l) < mf { m = l; mf = *fs.add(l); }
            if r < m0 && *fs.add(r) < mf { m = r; }
            if m == usize::MAX { break; }
            *fs.add(i) = *fs.add(m);
            *ks.add(i) = *ks.add(m);
            i = m;
        }
        *fs.add(i) = lf;
        *ks.add(i) = lk;
    }
    k
}

/* botMap.ts octile, fieldGuide, guideAt */
struct Est { gw: usize, tx: f64, ty: f64, hf: bool, nw: i32 }
impl Est {
    #[inline(always)]
    fn octile(&self, k: usize) -> f64 {
        let dx = ((k % self.gw) as f64 - self.tx).abs();
        let dy = ((k / self.gw) as f64 - self.ty).abs();
        crate::jmax(dx, dy) + 0.414 * crate::jmin(dx, dy)
    }
    #[inline(always)]
    unsafe fn guide(&self, k: usize) -> f64 {
        let mut h = if self.hf {
            let o = self.octile(k);
            let v = *HFIELD.get_unchecked(k) as f64;
            if v > o && v != f64::INFINITY { v } else { o }
        } else { self.octile(k) };
        if self.nw > 0 {
            let x = (k % self.gw) as i32;
            let y = (k / self.gw) as i32;
            for i in 0..self.nw as usize {
                let dx = (x - WX[i]).abs() as f64;
                let dy = (y - WY[i]).abs() as f64;
                let v = crate::jmax(dx, dy) + 0.414 * crate::jmin(dx, dy) + WA[i];
                if v < h { h = v; }
            }
        }
        h
    }
}

/* botMap.ts openAt: floor and not blocked right now, `blocked` asked once per cell per search */
#[inline(always)]
unsafe fn open_at(gen: u32, k: usize) -> bool {
    if *COST.get_unchecked(k) == f32::INFINITY { return false; }
    if *ASK.get_unchecked(k) == gen { return *OKS.get_unchecked(k) == 1; }
    *ASK.get_unchecked_mut(k) = gen;
    let o = !blocked(k);
    *OKS.get_unchecked_mut(k) = if o { 1 } else { 0 };
    o
}

/* JavaScript's Math.round: the nearest whole number, halves up */
#[inline(always)]
fn jround(v: f64) -> f64 {
    let f = v.floor();
    if v - f >= 0.5 { f + 1.0 } else { f }
}

/* botMap.ts search, from `start` to `goal` (tx, ty its column and row); plain: no portals, pads or stairs; guided: the
   estimate by a field or warps (nw: their count, -1 none); cap: the most cells off the open list; extra: EXTRA holds
   the dangers; hf: HFIELD holds the guide field; nj portals in JUMP_IN, nl pads in LAUNCH_IN */
#[no_mangle]
pub extern "C" fn as_search(start: usize, goal: usize, tx: f64, ty: f64, plain: u32, nw: i32, cap: usize, extra: u32, hf: u32, nj: usize, nl: usize, pad_charge: f64, turn: f64, fly: f64) {
    unsafe {
        let gw = W;
        let gh = H;
        let n = gw * gh;
        GEN = if GEN >= 0xfffffff0 {
            for v in SEEN.iter_mut() { *v = 0; }
            for v in SHUT.iter_mut() { *v = 0; }
            for v in ASK.iter_mut() { *v = 0; }
            1
        } else { GEN + 1 };
        let gen = GEN;
        let has_extra = extra != 0;
        let flow = HAS_FLOW;
        let plain = plain != 0;
        let guided = nw >= 0 || (plain && hf != 0);
        let use_h = plain || guided;
        let est = Est { gw, tx, ty, hf: hf != 0, nw };
        /* the portals and pads, by cell */
        for i in 0..nj { *JUMP_AT.get_unchecked_mut(JUMP_IN[i * 2] as usize) = JUMP_IN[i * 2 + 1]; }
        for i in 0..nl { *LAUNCH_AT.get_unchecked_mut(LAUNCH_IN[i * LREC] as usize) = i as i32; }
        let cost = COST.as_ptr();
        let nn = n as u64;
        let cut = !CUT.is_empty();
        let mut hn = 0usize;
        *SEEN.get_unchecked_mut(start) = gen;
        *GS.get_unchecked_mut(start) = 0.0;
        *FROM.get_unchecked_mut(start) = -1;
        apush(&mut hn, if use_h { if guided { est.guide(start) } else { est.octile(start) } } else { 0.0 }, start as i32);
        let mut iter: usize = 0;
        macro_rules! relax_to {
            ($k:expr, $to:expr, $c:expr) => {{
                let to: usize = $to;
                if !(*SHUT.get_unchecked(to) == gen || !open_at(gen, to)) {
                    let ng = *GS.get_unchecked($k) as f64 + $c;
                    if if *SEEN.get_unchecked(to) == gen { ng < *GS.get_unchecked(to) as f64 } else { ng < f64::INFINITY } {
                        *SEEN.get_unchecked_mut(to) = gen;
                        *GS.get_unchecked_mut(to) = ng as f32;
                        *FROM.get_unchecked_mut(to) = $k as i32;
                        apush(&mut hn, if use_h { ng + (if guided { est.guide(to) } else { est.octile(to) }) } else { ng }, to as i32);
                    }
                }
            }};
        }
        while hn > 0 {
            /* (iter++ < cap) */
            let go = iter < cap;
            iter += 1;
            if !go { break; }
            let k = apop(&mut hn) as usize;
            if k == goal { break; }
            if *SHUT.get_unchecked(k) == gen { continue; }
            *SHUT.get_unchecked_mut(k) = gen;
            let x = k % gw;
            let y = k / gw;
            let gk = *GS.get_unchecked(k) as f64;
            /* (a portal's cell reached on foot is only left by its trip; one landed on by a trip is left on foot) */
            let fk = *FROM.get_unchecked(k);
            let landed = fk >= 0 && {
                let fx = fk as usize % gw;
                let fy = fk as usize / gw;
                (fx as i64 - x as i64).abs() > 1 || (fy as i64 - y as i64).abs() > 1
            };
            let trip_here = TRIP && nj > 0 && k != start && *JUMP_AT.get_unchecked(k) >= 0 && !landed;
            if !trip_here {
            for dyi in -1i32..=1 {
                let ny = y as i64 + dyi as i64;
                if ny < 0 || ny >= gh as i64 { continue; }
                let ny = ny as usize;
                for dxi in -1i32..=1 {
                    if dxi == 0 && dyi == 0 { continue; }
                    let nx = x as i64 + dxi as i64;
                    if nx < 0 || nx >= gw as i64 { continue; }
                    let nx = nx as usize;
                    let nk = ny * gw + nx;
                    if *SHUT.get_unchecked(nk) == gen || !open_at(gen, nk) { continue; }
                    if cut && CUT.binary_search(&(k as u64 * nn + nk as u64)).is_ok() { continue; }
                    let dx = dxi as f64;
                    let dy = dyi as f64;
                    let lip = *LIP.get_unchecked(nk);
                    let lw = if lip != 0 { lip } else { *ONEWAY.get_unchecked(nk) };
                    if lw != 0 {
                        let d = LIP_DIRS[(lw - 1) as usize];
                        if dx * d[0] + dy * d[1] < 0.0 { continue; }
                    }
                    if HAS_RAMP {
                        let rn = *RAMP.get_unchecked(nk);
                        if rn != 0 && *RAMP.get_unchecked(k) != rn {
                            let d = LIP_DIRS[(rn - 1) as usize];
                            if dx * d[0] + dy * d[1] <= 0.0 { continue; }
                        }
                    }
                    let diag = dxi != 0 && dyi != 0;
                    if diag && (!open_at(gen, y * gw + nx) || !open_at(gen, ny * gw + x)) { continue; }
                    let step = *cost.add(nk) as f64 + (if has_extra { *EXTRA.get_unchecked(nk) as f64 } else { 0.0 }) + (if flow { against(nk, dx, dy) } else { 0.0 });
                    let ng = gk + (if diag { 1.414 } else { 1.0 }) * step;
                    if if *SEEN.get_unchecked(nk) == gen { ng < *GS.get_unchecked(nk) as f64 } else { ng < f64::INFINITY } {
                        *SEEN.get_unchecked_mut(nk) = gen;
                        *GS.get_unchecked_mut(nk) = ng as f32;
                        *FROM.get_unchecked_mut(nk) = k as i32;
                        apush(&mut hn, if use_h { ng + (if guided { est.guide(nk) } else { est.octile(nk) }) } else { ng }, nk as i32);
                    }
                }
            }
            }
            /* a portal */
            if nj > 0 {
                let to = *JUMP_AT.get_unchecked(k);
                if to >= 0 { relax_to!(k, to as usize, 1.5); }
            }
            /* stairs */
            if HAS_LINKS {
                let a = LINK_START[k] as usize;
                let b = LINK_START[k + 1] as usize;
                for j in a..b {
                    let nk = LINK_LIST[j] as usize;
                    relax_to!(k, nk, 2.2 * *cost.add(nk) as f64);
                }
            }
            /* a boost pad, rolled onto from the cell before */
            if nl > 0 {
                let li = *LAUNCH_AT.get_unchecked(k);
                let pk = *FROM.get_unchecked(k);
                if li >= 0 && pk >= 0 {
                    let pk = pk as usize;
                    let rec = LAUNCH_IN.as_ptr().add(li as usize * LREC);
                    let ddx = x as i64 - (pk % gw) as i64;
                    let ddy = y as i64 - (pk / gw) as i64;
                    if ddx.abs() <= 1 && ddy.abs() <= 1 {
                        let i = ((ddx + 1) * 3 + (ddy + 1)) as usize;
                        let land = *rec.add(2 + i);
                        if land >= 0.0 {
                            let mut c = 1.0 + *rec.add(11 + i) * 0.3;
                            if *rec.add(1) != 0.0 {
                                c = crate::jmax(0.0, *rec.add(20 + i) - pad_charge);
                                let ppk = *FROM.get_unchecked(pk);
                                if ppk >= 0 {
                                    let ppk = ppk as usize;
                                    let ax = ((pk % gw) as i64 - (ppk % gw) as i64) as f64;
                                    let ay = ((pk / gw) as i64 - (ppk / gw) as i64) as f64;
                                    let (fdx, fdy) = (ddx as f64, ddy as f64);
                                    let h1 = crate::hypot2(ax, ay);
                                    let h2 = crate::hypot2(fdx, fdy);
                                    /* (|| 1: zero or NaN) */
                                    let h1 = if h1 == 0.0 || h1.is_nan() { 1.0 } else { h1 };
                                    let h2 = if h2 == 0.0 || h2.is_nan() { 1.0 } else { h2 };
                                    let cs = (ax * fdx + ay * fdy) / (h1 * h2);
                                    c += (1.0 - cs) * turn;
                                }
                                if has_extra {
                                    let lk = land as usize;
                                    let lx = (lk % gw) as f64;
                                    let ly = (lk / gw) as f64;
                                    let (xf, yf) = (x as f64, y as f64);
                                    let nsteps = crate::jmax((lx - xf).abs(), (ly - yf).abs());
                                    let mut s = 1.0;
                                    while s <= nsteps {
                                        let ek = jround(yf + ((ly - yf) * s) / nsteps) * gw as f64 + jround(xf + ((lx - xf) * s) / nsteps);
                                        let e = if ek >= 0.0 && ek < n as f64 { *EXTRA.get_unchecked(ek as usize) as f64 } else { f64::NAN };
                                        c += e * fly;
                                        s += 1.0;
                                    }
                                }
                            }
                            relax_to!(k, land as usize, c);
                        }
                    }
                }
            }
        }
        for i in 0..nj { *JUMP_AT.get_unchecked_mut(JUMP_IN[i * 2] as usize) = -1; }
        for i in 0..nl { *LAUNCH_AT.get_unchecked_mut(LAUNCH_IN[i * LREC] as usize) = -1; }
        OUT[1] = iter as f64;
        PATH.clear();
        if *SEEN.get_unchecked(goal) != gen || *FROM.get_unchecked(goal) < 0 { OUT[0] = -1.0; return; }
        let mut k = goal as i64;
        while k != start as i64 && k >= 0 {
            PATH.push(k as i32);
            k = *FROM.get_unchecked(k as usize) as i64;
        }
        OUT[0] = PATH.len() as f64;
    }
}
