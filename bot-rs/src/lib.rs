//! The bots' juke simulation (server/botJuke.ts simStart, simRun, simEnd, bounce, throwBy, throwOn; botMap.ts
//! clearAt; shared/physics.ts boosted), the same numbers as the TypeScript: every operation is an IEEE double as in
//! JavaScript, in the same order, with V8's own Math.hypot and JavaScript's own Math.acos (imported). JavaScript writes its inputs into the buffers here
//! (pointers from the *_ptr functions) and calls the steps one by one, as botJuke.ts does; nothing crosses the
//! boundary but numbers. One instance serves one thread: the room's and the brain's thinking are one at a time.
//! Also the pad lineup search (server/botLineup.ts lineupKeys and lineTry), the same way, and the grid searches (grid.rs).
#![allow(clippy::too_many_arguments)]

/* the grid searches (botMap.ts dijkstra: the distance fields; findPath: the routes), behind shared/botPerfLive.ts KERNELS */
#[allow(static_mut_refs)]
mod grid;

const DT: f64 = 1.0 / 60.0;
const R: f64 = 0.475;
const CLEAR_RES: f64 = 4.0;
const KX: [f64; 9] = [0.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0, 0.0, 1.0];
const KY: [f64; 9] = [0.0, 0.0, 1.0, 1.0, 1.0, 0.0, -1.0, -1.0, -1.0];

/* the clearance (botMap.ts Clearance: grid samples, CLEAR_RES a tile, sw a row, over a gw x gh map) and each tile's
   wall material (Clearance.mat) */
static mut GRID: Vec<f32> = Vec::new();
static mut MATS: Vec<u8> = Vec::new();
static mut SW: usize = 0;
static mut GW: f64 = 0.0;
static mut GH: f64 = 0.0;
static mut GWI: usize = 0;
/* a juke's circles (x, y, reach, kind: 1 a pad), portals (x, y, reach, out x, out y) and foe boxes (per foe per tick:
   x min, x max, y min, y max) */
static mut HZ: [f64; 2048] = [0.0; 2048];
static mut PT: [f64; 64] = [0.0; 64];
static mut BOXES: [f32; 16384] = [0.0; 16384];
/* the ball's state (ST: x, y, vx, vy, least room; STI: caught, popped, pads, stay, tripped), its copy, and a move's
   result (SIM: x, y, vx, vy, least room, caught, popped, stay) */
static mut ST: [f64; 5] = [0.0; 5];
static mut STI: [i32; 5] = [0; 5];
static mut ST0: [f64; 5] = [0.0; 5];
static mut STI0: [i32; 5] = [0; 5];
static mut SIM: [f64; 8] = [0.0; 8];
static mut BS: [f64; 4] = [0.0; 4];
/* the physics a bounce and a pad's throw need (shared/rules.ts Phys), and the switches boosted() reads */
static mut PH: [f64; 11] = [0.0; 11];
const P_RUBBER: usize = 0;
const P_CUSHION_E: usize = 1;
const P_WALL_E: usize = 2;
const P_CUSHION_F: usize = 3;
const P_WALL_F: usize = 4;
const P_BOOST_TO: usize = 5;
const P_MAX_SPEED: usize = 6;
const P_TILE_MAX: usize = 7;
const P_SUPER: usize = 8;
const P_BOOST_IMPULSE: usize = 9;
const P_CLASSIC: usize = 10;

#[no_mangle]
pub extern "C" fn grid_ptr(n: usize) -> *mut f32 {
    unsafe {
        let g = &mut *core::ptr::addr_of_mut!(GRID);
        if g.len() < n { g.resize(n, 0.0); }
        g.as_mut_ptr()
    }
}
#[no_mangle]
pub extern "C" fn mats_ptr(n: usize) -> *mut u8 {
    unsafe {
        let m = &mut *core::ptr::addr_of_mut!(MATS);
        if m.len() < n { m.resize(n, 0); }
        m.as_mut_ptr()
    }
}
#[no_mangle]
pub extern "C" fn set_clear(sw: usize, gw: usize, gh: usize) {
    unsafe { SW = sw; GW = gw as f64; GH = gh as f64; GWI = gw; }
}
#[no_mangle]
pub extern "C" fn hz_ptr() -> *mut f64 { core::ptr::addr_of_mut!(HZ) as *mut f64 }
#[no_mangle]
pub extern "C" fn pt_ptr() -> *mut f64 { core::ptr::addr_of_mut!(PT) as *mut f64 }
#[no_mangle]
pub extern "C" fn boxes_ptr() -> *mut f32 { core::ptr::addr_of_mut!(BOXES) as *mut f32 }
#[no_mangle]
pub extern "C" fn sim_ptr() -> *const f64 { core::ptr::addr_of!(SIM) as *const f64 }
#[no_mangle]
pub extern "C" fn st_ptr() -> *const f64 { core::ptr::addr_of!(ST) as *const f64 }
#[no_mangle]
pub extern "C" fn sti_ptr() -> *const i32 { core::ptr::addr_of!(STI) as *const i32 }
#[no_mangle]
pub extern "C" fn ph_ptr() -> *mut f64 { core::ptr::addr_of_mut!(PH) as *mut f64 }
#[no_mangle]
pub extern "C" fn caps() -> u32 { (2048 << 16) | 64 }

#[inline(always)]
fn clear_at(x: f64, y: f64) -> f64 {
    unsafe {
        if !(x >= 0.0 && y >= 0.0 && x < GW && y < GH) { return 0.0; }
        let sx = x * CLEAR_RES;
        let sy = y * CLEAR_RES;
        /* (JavaScript's `| 0` on a non-negative number under 2^31: truncation) */
        let i = sx as i32 as usize;
        let j = sy as i32 as usize;
        let u = sx - i as f64;
        let v = sy - j as f64;
        let f = &*core::ptr::addr_of!(GRID);
        let k = j * SW + i;
        let a = f[k] as f64;
        let b = f[k + 1] as f64;
        let d0 = f[k + SW] as f64;
        let d1 = f[k + SW + 1] as f64;
        (a * (1.0 - u) + b * u) * (1.0 - v) + (d0 * (1.0 - u) + d1 * u) * v
    }
}
#[inline(always)]
fn mat_at(x: f64, y: f64) -> u8 {
    unsafe {
        if !(x >= 0.0 && y >= 0.0 && x < GW && y < GH) { return 0; }
        let m = &*core::ptr::addr_of!(MATS);
        m[(y.floor() as usize) * GWI + x.floor() as usize]
    }
}

/* JavaScript's own Math.acos, imported (botRs.ts passes it as env.js_acos): V8 doesn't compute it with fdlibm, which
   is what Rust's acos is (on wasm32 its libm), and the two differ in the last bit for about 0.6% of arguments (31,056
   of 5,000,000 on Node 22, macOS arm64); V8's own may differ between platforms too. The very function the TypeScript
   calls is the only way to the same bits everywhere. (A native build, for tests, uses Rust's.) */
#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
extern "C" {
    fn js_acos(x: f64) -> f64;
}
#[cfg(target_arch = "wasm32")]
fn acos(x: f64) -> f64 { unsafe { js_acos(x) } }
#[cfg(not(target_arch = "wasm32"))]
fn acos(x: f64) -> f64 { x.acos() }

/* V8's Math.hypot (src/builtins/math.tq MathHypot): the largest magnitude, the rest scaled by it and summed with Kahan's
   compensation, the root times the largest */
pub(crate) fn hypot2(a: f64, b: f64) -> f64 {
    let x = a.abs();
    let y = b.abs();
    if x == f64::INFINITY || y == f64::INFINITY { return f64::INFINITY; }
    if x.is_nan() || y.is_nan() { return f64::NAN; }
    let max = if x > y { x } else { y };
    if max == 0.0 { return 0.0; }
    let mut sum = 0.0f64;
    let mut comp = 0.0f64;
    for v in [x, y] {
        let n = v / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}

/* shared/physics.ts boosted(vx, vy, ux, uy, teamTile false, phys) */
fn boosted(vx: f64, vy: f64, ux: f64, uy: f64) -> (f64, f64) {
    unsafe {
        if PH[P_BOOST_TO] > 0.0 {
            let m = hypot2(ux, uy);
            if m < 1e-6 { return (vx, vy); }
            let mut to = PH[P_BOOST_TO];
            if PH[P_SUPER] != 0.0 {
                let along = (vx * ux + vy * uy) / m;
                let extra = along.min(PH[P_TILE_MAX]) - PH[P_MAX_SPEED];
                if extra > 0.5 && along <= PH[P_TILE_MAX] + 0.5 { to += extra; }
            }
            if PH[P_CLASSIC] != 0.0 { to *= m / ux.abs().max(uy.abs()); }
            return ((ux / m) * to, (uy / m) * to);
        }
        let along = vx * ux + vy * uy;
        let tile_top = if PH[P_SUPER] != 0.0 { PH[P_TILE_MAX] } else { PH[P_MAX_SPEED] };
        let carried = if along > tile_top + 0.5 { PH[P_MAX_SPEED] } else { PH[P_MAX_SPEED].max(along.min(tile_top + 0.5)) };
        let cap = 0.0f64.max(carried) + PH[P_BOOST_IMPULSE];
        let add = 0.0f64.max(PH[P_BOOST_IMPULSE].min(cap - along));
        (vx + ux * add, vy + uy * add)
    }
}

fn bounce(room: f64) {
    unsafe {
        let (mut x, mut y, mut u, mut v) = (BS[0], BS[1], BS[2], BS[3]);
        let mut wx = clear_at(x + 0.05, y) - clear_at(x - 0.05, y);
        let mut wy = clear_at(x, y + 0.05) - clear_at(x, y - 0.05);
        let wl = (wx * wx + wy * wy).sqrt();
        if wl <= 1e-6 { return; }
        wx /= wl;
        wy /= wl;
        x -= wx * room;
        y -= wy * room;
        let vn = -(u * wx + v * wy);
        if vn > 0.0 {
            let mt = mat_at(x - wx * (R + 0.1), y - wy * (R + 0.1));
            if mt == 3 || mt == 4 { u = 0.0; v = 0.0; } else {
                let e = if mt == 1 { PH[P_RUBBER] } else if mt == 2 { PH[P_CUSHION_E] } else { PH[P_WALL_E] };
                u += (1.0 + e) * vn * wx;
                v += (1.0 + e) * vn * wy;
                let mu = if mt == 1 { 0.1 } else if mt == 2 { PH[P_CUSHION_F] } else { PH[P_WALL_F] };
                let along = u * wx + v * wy;
                let tx = u - along * wx;
                let ty = v - along * wy;
                let tl = (tx * tx + ty * ty).sqrt();
                if tl > 1e-6 {
                    let kk = (mu * (1.0 + e) * vn).min(tl / 3.0) / tl;
                    u -= tx * kk;
                    v -= ty * kk;
                }
            }
        }
        BS[0] = x; BS[1] = y; BS[2] = u; BS[3] = v;
    }
}

fn throw_by() {
    unsafe {
        let u = BS[2];
        let v = BS[3];
        let s = (u * u + v * v).sqrt();
        if s <= 1e-3 { return; }
        let r = boosted(u, v, u / s, v / s);
        BS[2] = r.0;
        BS[3] = r.1;
    }
}

#[no_mangle]
pub extern "C" fn sim_start(px: f64, py: f64, vx: f64, vy: f64) {
    unsafe {
        ST[0] = px; ST[1] = py; ST[2] = vx; ST[3] = vy; ST[4] = 99.0;
        STI = [0; 5];
    }
}
#[no_mangle]
pub extern "C" fn st_save() { unsafe { ST0 = ST; STI0 = STI; } }
#[no_mangle]
pub extern "C" fn st_restore() { unsafe { ST = ST0; STI = STI0; } }

/* botJuke.ts simRun: ticks k0..k1 pressing key ii */
#[no_mangle]
pub extern "C" fn sim_run(acc: f64, max: f64, damp: f64, k0: i32, k1: i32, ii: i32, t_: i32, nf: i32, touch: f64, nh: i32, inside: i32, from: i32, np: i32) {
    unsafe {
        if STI[0] != 0 || STI[1] != 0 { return; }
        let t2 = touch * touch;
        let kx = KX[ii as usize];
        let ky = KY[ii as usize];
        let mut caught: i32 = 0;
        let mut popped: i32 = 0;
        let mut pads: i32 = STI[2];
        let mut stay: i32 = STI[3];
        let mut tripped: i32 = STI[4];
        let mut k = k0;
        while k <= k1 {
            let (mut x, mut y, mut u, mut v) = (ST[0], ST[1], ST[2], ST[3]);
            if kx != 0.0 && u * kx < max { u += kx * acc; }
            if ky != 0.0 && v * ky < max { v += ky * acc; }
            u *= damp;
            v *= damp;
            x += u * DT;
            y += v * DT;
            let room = clear_at(x, y) - R;
            if room < 0.0 {
                BS = [x, y, u, v];
                bounce(room);
                x = BS[0]; y = BS[1]; u = BS[2]; v = BS[3];
            }
            if tripped == 0 {
                let mut q = 0;
                while q < np as usize {
                    let dx = x - PT[q];
                    let dy = y - PT[q + 1];
                    if dx * dx + dy * dy < PT[q + 2] * PT[q + 2] { x = PT[q + 3]; y = PT[q + 4]; tripped = 1; break; }
                    q += 5;
                }
            }
            ST[0] = x; ST[1] = y; ST[2] = u; ST[3] = v;
            if (k & 1) == 1 || k < 4 {
                let mut h = 0usize;
                while h < nh as usize {
                    let dx = x - HZ[h];
                    let dy = y - HZ[h + 1];
                    if dx * dx + dy * dy >= HZ[h + 2] * HZ[h + 2] { h += 4; continue; }
                    let bit: i32 = 1i32.wrapping_shl(((h >> 2) & 31) as u32);
                    if HZ[h + 3] == 1.0 {
                        if (pads & bit) == 0 {
                            pads |= bit;
                            BS[2] = ST[2]; BS[3] = ST[3];
                            throw_by();
                            ST[2] = BS[2]; ST[3] = BS[3];
                        }
                        h += 4;
                        continue;
                    }
                    if (inside & bit) != 0 { stay += 1; h += 4; continue; }
                    popped = 1;
                    break;
                }
            }
            if popped == 1 { break; }
            if k < from { k += 1; continue; }
            for f in 0..nf {
                let j = ((f * t_ + k - 1) * 4) as usize;
                let (b0, b1, b2, b3) = (BOXES[j] as f64, BOXES[j + 1] as f64, BOXES[j + 2] as f64, BOXES[j + 3] as f64);
                let ox = if x < b0 { b0 - x } else if x > b1 { x - b1 } else { 0.0 };
                let oy = if y < b2 { b2 - y } else if y > b3 { y - b3 } else { 0.0 };
                let d2 = ox * ox + oy * oy;
                if d2 < t2 { caught = k; break; }
                let m = d2.sqrt() - touch;
                if m < ST[4] { ST[4] = m; }
            }
            if caught != 0 { break; }
            k += 1;
        }
        STI[0] = caught; STI[1] = popped; STI[2] = pads; STI[3] = stay; STI[4] = tripped;
    }
}

/* botJuke.ts simEnd (and throwOn for a pad's throw run on past the horizon) */
#[no_mangle]
pub extern "C" fn sim_end(max: f64, damp: f64, nh: i32, inside: i32) {
    unsafe {
        SIM[0] = ST[0]; SIM[1] = ST[1]; SIM[2] = ST[2]; SIM[3] = ST[3]; SIM[4] = ST[4];
        SIM[5] = STI[0] as f64; SIM[6] = STI[1] as f64; SIM[7] = STI[3] as f64;
        if STI[2] != 0 && STI[1] == 0 && STI[0] == 0 { throw_on(max, damp, nh, inside); }
    }
}
fn throw_on(max: f64, damp: f64, nh: i32, inside: i32) {
    unsafe {
        let (mut x, mut y, mut u, mut v) = (SIM[0], SIM[1], SIM[2], SIM[3]);
        let mut k = 0;
        while k < 50 && u * u + v * v > max * max {
            u *= damp;
            v *= damp;
            x += u * DT;
            y += v * DT;
            if clear_at(x, y) < R - 0.05 { return; }
            let mut h = 0usize;
            while h < nh as usize {
                if HZ[h + 3] == 1.0 || (inside & 1i32.wrapping_shl(((h >> 2) & 31) as u32)) != 0 { h += 4; continue; }
                let dx = x - HZ[h];
                let dy = y - HZ[h + 1];
                if dx * dx + dy * dy < HZ[h + 2] * HZ[h + 2] { SIM[6] = 1.0; return; }
                h += 4;
            }
            k += 1;
        }
    }
}

/* ---- the pad lineup (botLineup.ts lineupKeys, lineTry): its circles to keep out of (x, y, r) and its result
   (keys, -1 for none; the touch tick; the error in degrees; the tries' ticks, botCost.ts C_LINEUP) ---- */
const LINE_AV: usize = 192;
static mut AV: [f64; LINE_AV] = [0.0; LINE_AV];
static mut LO: [f64; 4] = [0.0; 4];
const HOLDS: [i32; 4] = [1, 4, 8, 14];
const WAY_L: [f64; 3] = [1.6, 2.6, 3.6];
const WAY_S: [f64; 5] = [-2.0, -1.0, 0.0, 1.0, 2.0];
const TH: f64 = 0.05;
const BRAKE: f64 = 0.6;
/* shared/constants.ts KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT */
const K_UP: i32 = 1;
const K_DOWN: i32 = 2;
const K_LEFT: i32 = 4;
const K_RIGHT: i32 = 8;
#[no_mangle]
pub extern "C" fn av_ptr() -> *mut f64 { core::ptr::addr_of_mut!(AV) as *mut f64 }
#[no_mangle]
pub extern "C" fn lo_ptr() -> *const f64 { core::ptr::addr_of!(LO) as *const f64 }
#[no_mangle]
pub extern "C" fn av_cap() -> u32 { LINE_AV as u32 }

/* JavaScript's Math.max and Math.min of two numbers (a NaN wins; +0 is above -0) */
#[inline(always)]
pub(crate) fn jmax(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a > b { a } else if b > a { b } else if a == 0.0 && a.is_sign_negative() { b } else { a }
}
#[inline(always)]
pub(crate) fn jmin(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() { return f64::NAN; }
    if a < b { a } else if b < a { b } else if a == 0.0 && a.is_sign_positive() { b } else { a }
}
#[inline(always)]
fn key_of(e: f64, w: f64, top: f64, th: f64) -> f64 {
    if e > th || (w >= top && e >= -th) { 1.0 } else if e < -th || (w <= -top && e <= th) { -1.0 } else { 0.0 }
}

/* botLineup.ts lineupKeys from its numbers (the circles in AV), into LO */
#[no_mangle]
pub extern "C" fn line_keys(acc: f64, max: f64, damp: f64, px: f64, py: f64, vx: f64, vy: f64, cx: f64, cy: f64, ux: f64, uy: f64, touch: f64, na: i32, tol: f64, max_t: i32) {
    unsafe {
        let mut best = f64::INFINITY;
        let mut best_err = f64::INFINITY;
        let mut bk: i32 = -1;
        let mut bt: i32 = 0;
        let mut cost = 0.0f64;
        let nx = -uy;
        let ny = ux;
        let t2 = touch * touch;
        let top = max * 0.995;
        let brake = acc * 60.0 * BRAKE;
        let n_try = 9 * HOLDS.len() + WAY_L.len() * WAY_S.len();
        for k in 0..n_try {
            let way = k >= 9 * HOLDS.len();
            let i: i32 = if way { -1 } else { (k % 9) as i32 };
            let hold: i32 = if way { 0 } else { HOLDS[k / 9] };
            if i == 0 && hold > 4 { continue; }
            let w = if way { k - 9 * HOLDS.len() } else { 0 };
            let wl = if way { WAY_L[w / WAY_S.len()] } else { 0.0 };
            let ws = if way { WAY_S[w % WAY_S.len()] } else { 0.0 };
            let wx0 = cx - ux * wl + nx * ws;
            let wy0 = cy - uy * wl + ny * ws;
            if way && clear_at(wx0, wy0) < R + 0.1 { continue; }
            let lim: i32 = if best < 1e4 { jmin(max_t as f64, best - 1.0) as i32 } else { max_t };
            cost += lim as f64;
            let kx0 = if way { 0.0 } else { KX[i as usize] };
            let ky0 = if way { 0.0 } else { KY[i as usize] };
            let (hit, err, first) = line_try(acc, max, damp, top, brake, px, py, vx, vy, cx, cy, ux, uy, nx, ny, t2, way, wx0, wy0, wl, ws, kx0, ky0, hold, lim, na);
            if hit < 0 { continue; }
            let sc = if err <= tol { hit as f64 } else { 1e4 + err * 100.0 + hit as f64 };
            if sc < best { best = sc; bk = first; bt = hit; best_err = err; }
        }
        LO[0] = bk as f64;
        LO[1] = bt as f64;
        LO[2] = best_err;
        LO[3] = cost;
    }
}

/* botLineup.ts lineTry: one try played forward (touch tick or -1, error, first keys) */
fn line_try(acc: f64, max: f64, damp: f64, top: f64, brake: f64, px: f64, py: f64, vx: f64, vy: f64, cx: f64, cy: f64, ux: f64, uy: f64, nx: f64, ny: f64, t2: f64, way: bool, wx0: f64, wy0: f64, wl: f64, ws: f64, kx0: f64, ky0: f64, hold: i32, lim: i32, na: i32) -> (i32, f64, i32) {
    unsafe {
        let (mut x, mut y, mut u, mut v) = (px, py, vx, vy);
        let (mut kx, mut ky) = (kx0, ky0);
        let mut hit: i32 = -1;
        let mut err = 0.5f64;
        let mut first: i32 = 0;
        let mut to_way = way;
        let mut behind = (px - cx) * ux + (py - cy) * uy < -0.2;
        let mut t: i32 = 1;
        while t <= lim {
            if to_way {
                let rx = x - cx;
                let ry = y - cy;
                if (x - wx0) * (x - wx0) + (y - wy0) * (y - wy0) < 0.8 || (rx * ux + ry * uy < -wl + 0.5 && (rx * nx + ry * ny - ws).abs() < 1.0) { to_way = false; }
            }
            if to_way && (t == 1 || t % 2 == 1) {
                let dx = wx0 - x;
                let dy = wy0 - y;
                let mut d = (dx * dx + dy * dy).sqrt();
                if d == 0.0 || d.is_nan() { d = 1.0; }
                let s = max / jmax(jmax((dx / d).abs(), (dy / d).abs()), 0.05);
                let wx = (dx / d) * s;
                let wy = (dy / d) * s;
                let ex = wx - u;
                let ey = wy - v;
                kx = key_of(ex, wx, top, 0.2);
                ky = key_of(ey, wy, top, 0.2);
            } else if !to_way && t > hold && (t - hold) % 2 == 1 {
                let rx = x - cx;
                let ry = y - cy;
                let off = rx * nx + ry * ny;
                let va = u * ux + v * uy;
                let room = jmax(0.0, off.abs() - 0.2);
                let sg = if off > 0.0 { -1.0 } else if off < 0.0 { 1.0 } else { 0.0 };
                let side = sg * jmin(2.5, (2.0 * brake * room).sqrt());
                let a = jmax(va + 1.5, max);
                let wx = ux * a + nx * side;
                let wy = uy * a + ny * side;
                let ex = wx - u;
                let ey = wy - v;
                kx = key_of(ex, wx, top, TH);
                ky = key_of(ey, wy, top, TH);
            }
            if t == 1 {
                first = (if kx > 0.0 { K_RIGHT } else if kx < 0.0 { K_LEFT } else { 0 }) | (if ky > 0.0 { K_DOWN } else if ky < 0.0 { K_UP } else { 0 });
            }
            if kx != 0.0 && u * kx < max { u += kx * acc; }
            if ky != 0.0 && v * ky < max { v += ky * acc; }
            u *= damp;
            v *= damp;
            x += u * DT;
            y += v * DT;
            let rx = x - cx;
            let ry = y - cy;
            if rx * rx + ry * ry < t2 {
                let s = (u * u + v * v).sqrt();
                if s < 0.5 { break; }
                let along = (u * ux + v * uy) / s;
                err = (acos(jmax(-1.0, jmin(1.0, along))) * 180.0) / core::f64::consts::PI;
                hit = t;
                break;
            }
            let al = rx * ux + ry * uy;
            if al < -0.2 { behind = true; } else if behind && al > 0.2 { break; }
            if ((t & 1) == 1 || t < 6) && clear_at(x, y) < R + 0.03 { break; }
            let mut bad = false;
            let mut j = 0usize;
            while j < na as usize {
                let dx = x - AV[j];
                let dy = y - AV[j + 1];
                if dx * dx + dy * dy < AV[j + 2] * AV[j + 2] { bad = true; break; }
                j += 3;
            }
            if bad { break; }
            t += 1;
        }
        (hit, err, first)
    }
}
