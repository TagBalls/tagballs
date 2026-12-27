//! shared/wire.ts, the room's side: wire 2 and wire 4 deltas of a classic snapshot body on the body this socket got
//! last, and the frame around them. The same bytes as the TypeScript (`tb-rooms wirecheck` codes a recorded game's
//! bodies and compares them with the frames the TypeScript coded).
pub const BIN_SNAP_D: u8 = 4;
const KEY: u8 = 1;
const FIELD: u8 = 2;
/// (shared/wireSizeLive.ts WIRE_AGE) a field-coded frame whose prediction runs the base forward by its age in ticks
const AGE: u8 = 16;
/// (shared/wireSizeLive.ts WIRE5, a page that said `w5: 1`) SAME: every ball in the base's order, no index sent;
/// PRED2: the prediction as the physics runs a plain floor
const SAME: u8 = 4;
const PRED2: u8 = 8;
/// (wire 6, a page that said `w6: 1` with `w5: 1`) W6: PRED3, the prediction as the physics' own float32 steps make it
/// (planck's damping once a tick, then the substeps' moves: tb2.c b2_tbIntegrate, Box2D's solver), so a ball rolling
/// free predicts to the bit; the length as its change from the base's; with SAME a bitmap of the balls that carry a
/// mask (a ball predicted whole costs a bit). HEAD: the header is the base's with the tick one on (nothing sent). REST:
/// what follows the balls is the base's (nothing sent).
pub const W6: u8 = 32;
const HEAD: u8 = 64;
const REST: u8 = 128;
/// (wire 7, a page that said `w7: 1` with `w6: 1`; bw-02) W7: PRED2's bit on a W6 frame (W6 never sets it). Each ball's
/// velocity is coded first (PRED3's), then its position predicted from that velocity as the substeps move it
/// (x1 + 4 x (h v), float32), then its spin. The length is one varint: its change from the base's (zigzag) times two
/// plus SIDE. SIDE (a side-view map, a socket with the short head): the velocity from the last two bodies (2 v1 - v0),
/// the spin by whichever of rolling one way, the other (-vx / r, vx / r) and PRED3 predicted the base best; only when
/// the body before the base is the one sent just before it (its tick one less). Both ends drop it at a key frame.
/// shared/wire.ts the same, operation for operation.
const W7: u8 = PRED2;
const R_ROLL: f64 = 0.475;
/// (wire 6, a WebSocket that never loses or reorders a frame) a frame with the short head: type, flags, the ack as its
/// change from this socket's last frame's (zigzag varint), the input buffer, the base's tick's low byte, the check
pub const BIN_SNAP_S: u8 = 5;
/// (`s2: 1` with `sh: 1`; bw-03) a frame with the shorter head: type (6), flags, one varint (the ack's change from this
/// socket's last frame's, zigzag, times two, plus 1 when the input buffer follows), the input buffer only when it
/// changed from the last frame's, the check, then the coded body. No base tick: on a WebSocket the base is always the
/// body the page read last (a page without one drops the frame and asks for a key frame, as on BIN_SNAP_S).
pub const BIN_SNAP_S2: u8 = 6;
/// the ticks from the base to the body (both bodies' tick at bytes 1 and 2), at least 1 and at most 30
const AGE_MOST: u32 = 30;
fn age_of(prev: &[u8], cur: &[u8]) -> u32 {
    let t = |b: &[u8]| b[1] as u32 | (b[2] as u32) << 8;
    (t(cur).wrapping_sub(t(prev)) & 0xffff).clamp(1, AGE_MOST)
}
pub const SNAP_D_HEAD: usize = 11;
const BALL_AT: usize = 11;
const P_DT: f64 = 1.0 / 60.0;
const P_ACC: f64 = 3.75 * P_DT;
const P_DAMP: f64 = 1.0 / (1.0 + P_DT * 0.5);
/// (PRED2: the damping as constants.ts sameDamping makes it, the top speed PHYS.maxSpeed)
const P2_DAMP: f64 = 1.0 - P_DT * 0.5;
const P2_MAX: f64 = 6.25;
const F_AT: [usize; 5] = [2, 6, 10, 14, 19];

pub fn check16(b: &[u8]) -> u16 {
    let (mut a, mut c) = (0u32, 0u32);
    let mut i = 0;
    while i < b.len() {
        let end = (i + 2048).min(b.len());
        while i < end {
            a += b[i] as u32;
            c += a;
            i += 1;
        }
        a %= 255;
        c %= 255;
    }
    ((c << 8) | a) as u16
}
fn rec_len(b: &[u8], o: usize) -> usize {
    let mut n = 23;
    if b[o + 1] & 128 != 0 {
        n += 8;
    }
    if b[o + 18] & 0x40 != 0 {
        n += 7;
    }
    if b[o + 18] & 0x20 != 0 {
        n += 7 + if b[o + n] & 0x80 != 0 { 2 } else { 0 };
    }
    n
}
fn walk(b: &[u8], at: &mut Vec<usize>) -> Option<usize> {
    at.clear();
    let n = b[9] as usize;
    let mut o = BALL_AT;
    for _ in 0..n {
        if o + 23 > b.len() {
            return None;
        }
        at.push(o);
        o += rec_len(b, o);
        if o > b.len() {
            return None;
        }
    }
    Some(o)
}
/// (teamaim.rs) where a snapshot body's tagged blocks end, after its balls and abilities' block: the props block's start,
/// or the end; None for a body that ends inside a ball's record or isn't one
pub fn tags_end(b: &[u8]) -> Option<usize> {
    if b.len() < BALL_AT || b[0] != 2 {
        return None;
    }
    let mut o = BALL_AT;
    for _ in 0..b[9] {
        // (rec_len, each byte it reads checked first)
        if o + 23 > b.len() {
            return None;
        }
        let mut n = 23 + if b[o + 1] & 128 != 0 { 8 } else { 0 } + if b[o + 18] & 0x40 != 0 { 7 } else { 0 };
        if b[o + 18] & 0x20 != 0 {
            if o + n >= b.len() {
                return None;
            }
            n += 7 + if b[o + n] & 0x80 != 0 { 2 } else { 0 };
        }
        o += n;
        if o > b.len() {
            return None;
        }
    }
    if o + 3 <= b.len() && b[o] == 0xab {
        o += 3 + (b[o + 1] as usize | (b[o + 2] as usize) << 8);
    }
    while o + 3 <= b.len() && (0xb0..=0xbf).contains(&b[o]) {
        o += 3 + (b[o + 1] as usize | (b[o + 2] as usize) << 8);
    }
    (o <= b.len()).then_some(o)
}
fn f32_at(b: &[u8], o: usize) -> f32 {
    f32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
fn i32_at(b: &[u8], o: usize) -> i32 {
    i32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}
/// wire.ts predict: the predicted bit patterns of x, y, vx, vy, spin `steps` ticks on (WIRE_AGE; else 1), by wire 4's
/// predictor or PRED2's (in doubles all the way, as JavaScript, each to a float32 at the end)
fn predict(prev: &[u8], po: usize, steps: u32, p2: bool) -> [i32; 5] {
    let k = prev[po + 18];
    let bit = |m: u8| if k & m != 0 { 1.0 } else { 0.0 };
    let (dx, dy) = (bit(8) - bit(4), bit(2) - bit(1));
    let (ax, ay) = (dx * P_ACC, dy * P_ACC);
    let bits = |x: f64| (x as f32).to_bits() as i32;
    if p2 {
        let (mut vx, mut vy) = (f32_at(prev, po + 10) as f64, f32_at(prev, po + 14) as f64);
        let (mut x, mut y, mut w) = (f32_at(prev, po + 2) as f64, f32_at(prev, po + 6) as f64, f32_at(prev, po + 19) as f64);
        for _ in 0..steps {
            if dx != 0.0 && vx * dx < P2_MAX {
                vx += ax;
            }
            if dy != 0.0 && vy * dy < P2_MAX {
                vy += ay;
            }
            vx *= P2_DAMP;
            vy *= P2_DAMP;
            x += vx * P_DT;
            y += vy * P_DT;
            w *= P2_DAMP;
        }
        return [bits(x), bits(y), bits(vx), bits(vy), bits(w)];
    }
    let mut vx = (f32_at(prev, po + 10) as f64 + ax) * P_DAMP;
    let mut vy = (f32_at(prev, po + 14) as f64 + ay) * P_DAMP;
    let mut x = f32_at(prev, po + 2) as f64 + vx * P_DT;
    let mut y = f32_at(prev, po + 6) as f64 + vy * P_DT;
    let mut w = f32_at(prev, po + 19) as f64 * P_DAMP;
    for _ in 1..steps {
        vx = (vx + ax) * P_DAMP;
        vy = (vy + ay) * P_DAMP;
        x += vx * P_DT;
        y += vy * P_DT;
        w *= P_DAMP;
    }
    [bits(x), bits(y), bits(vx), bits(vy), bits(w)]
}
/// PRED3's numbers: the room's step as tb_world_step_read runs it (opt.dt as float32, 4 substeps) on the default floor
/// (phys accel 3.75, maxSpeed 6.25, damping and angularDamping 0.5042016806722689: constants.ts PHYS)
const P3_DT: f32 = (1.0f64 / 60.0) as f32;
const P3_H: f32 = P3_DT / 4.0;
const P3_LIN: f32 = 0.5042016806722689f64 as f32;
const P3_STEP: f64 = 3.75 * (1.0 / 60.0);
/// (Box2D's angular speed cap: B2_MAX_ROTATION times the step's inverse)
const P3_MAXW: f32 = 0.25 * 3.14159265359 * (1.0 / P3_DT);
fn predict3(prev: &[u8], po: usize, steps: u32) -> [i32; 5] {
    let k = prev[po + 18];
    let bit = |m: u8| if k & m != 0 { 1.0 } else { 0.0 };
    let (dx, dy) = (bit(8) - bit(4), bit(2) - bit(1));
    let (mut vx, mut vy) = (f32_at(prev, po + 10), f32_at(prev, po + 14));
    let (mut x, mut y, mut w) = (f32_at(prev, po + 2), f32_at(prev, po + 6), f32_at(prev, po + 19));
    let kd = 1.0f32 / (1.0f32 + P3_DT * P3_LIN);
    let ka = 1.0f32 + P3_DT * P3_LIN;
    for _ in 0..steps {
        // (sim.rs apply_input in doubles, set as float32)
        let (mut ux, mut uy) = (vx as f64, vy as f64);
        if dx != 0.0 && ux * dx < 6.25 {
            ux += dx * P3_STEP;
        }
        if dy != 0.0 && uy * dy < 6.25 {
            uy += dy * P3_STEP;
        }
        vx = ux as f32;
        vy = uy as f32;
        // (b2_tbIntegrate: (v + dt g) / (1 + dt c), no gravity here; spin / (1 + dt c))
        vx = (vx + P3_DT * 0.0f32) * kd;
        vy = (vy + P3_DT * 0.0f32) * kd;
        w /= ka;
        // (the substeps: Box2D's own damping and force none, v = 0 + 1 v; the spin cap; the move)
        let (mut px, mut py) = (0.0f32, 0.0f32);
        for _ in 0..4 {
            vx = 0.0f32 + 1.0f32 * vx;
            vy = 0.0f32 + 1.0f32 * vy;
            w = 0.0f32 + 1.0f32 * w;
            if w * w > P3_MAXW * P3_MAXW {
                w *= P3_MAXW / w.abs();
            }
            px = px + P3_H * vx;
            py = py + P3_H * vy;
        }
        x = x + px;
        y = y + py;
    }
    let mut p = [x.to_bits() as i32, y.to_bits() as i32, vx.to_bits() as i32, vy.to_bits() as i32, w.to_bits() as i32];
    // (a field whose inputs or prediction are not finite is sent raw, predicted as 0: a NaN the step makes has a sign and
    // payload that differ by CPU, so a prediction through one would not decode the same on another machine; a finite
    // prediction is the same everywhere, and an infinity or NaN in the frame itself is then exact bits; wire.ts the same)
    let fin = |b: i32| (b as u32 & 0x7f80_0000) != 0x7f80_0000;
    let (ivx, ivy) = (i32_at(prev, po + 10), i32_at(prev, po + 14));
    let ins = [
        fin(i32_at(prev, po + 2)) && fin(ivx),
        fin(i32_at(prev, po + 6)) && fin(ivy),
        fin(ivx),
        fin(ivy),
        fin(i32_at(prev, po + 19)),
    ];
    for f in 0..5 {
        if !ins[f] || !fin(p[f]) {
            p[f] = 0;
        }
    }
    p
}
fn zz_push(t: &mut Vec<u8>, d: i32) {
    let mut z = ((d << 1) ^ (d >> 31)) as u32;
    while z >= 0x80 {
        t.push(((z & 0x7f) | 0x80) as u8);
        z >>= 7;
    }
    t.push(z as u8);
}
fn tick32(b: &[u8]) -> i32 {
    i32_at(b, 1)
}
/// (W7 SIDE) the body before the base is usable: there is one and its tick is the base's less one
pub fn side_ok(prev: &[u8], prev2: Option<&[u8]>) -> bool {
    prev2.map_or(false, |b| b.len() > BALL_AT && prev.len() > BALL_AT && tick32(b).wrapping_add(1) == tick32(prev))
}
/// (W7) the length word: zigzag(d) times two plus SIDE
fn len_push(t: &mut Vec<u8>, d: i32, side: bool) {
    let mut z = (((d << 1) ^ (d >> 31)) as u32 as u64) * 2 + side as u64;
    while z >= 0x80 {
        t.push(((z & 0x7f) | 0x80) as u8);
        z >>= 7;
    }
    t.push(z as u8);
}
fn fin(b: i32) -> bool {
    (b as u32 & 0x7f80_0000) != 0x7f80_0000
}
fn fl(b: i32) -> f32 {
    f32::from_bits(b as u32)
}
/// (W7) velocity first: PRED3's x, y, vx, vy, spin, and on SIDE (the same ball in the body before, `b0` at `o0`) the
/// velocity as 2 v1 - v0
fn pred_v7(prev: &[u8], po: usize, steps: u32, b0: Option<(&[u8], usize)>) -> [i32; 5] {
    let mut p = predict3(prev, po, steps);
    if let Some((b, o0)) = b0 {
        for f in 2..4 {
            let (a, c) = (i32_at(prev, po + F_AT[f]), i32_at(b, o0 + F_AT[f]));
            let v = 2.0f32 * fl(a) - fl(c);
            p[f] = if fin(a) && fin(c) && v.is_finite() { v.to_bits() as i32 } else { 0 };
        }
    }
    p
}
/// (W7) a position from its base and the velocity just read, as the substeps move it
fn after7(xb: i32, vb: i32) -> i32 {
    if !fin(xb) || !fin(vb) {
        return 0;
    }
    let v = fl(vb);
    let mut p = 0.0f32;
    for _ in 0..4 {
        p = p + P3_H * v;
    }
    let r = fl(xb) + p;
    if r.is_finite() { r.to_bits() as i32 } else { 0 }
}
/// (W7 SIDE) a rolling spin, s (-vx) / r, in doubles to a float32 as wire.ts does
fn roll7(vb: i32, s: f64) -> i32 {
    if !fin(vb) {
        return 0;
    }
    let r = ((s * fl(vb) as f64) / R_ROLL) as f32;
    if r.is_finite() { r.to_bits() as i32 } else { 0 }
}
/// (W7) the position, and on SIDE the spin, once the velocity's bits `vxb`, `vyb` are known
fn pred_x7(p: &mut [i32; 5], prev: &[u8], po: usize, steps: u32, b0: Option<(&[u8], usize)>, vxb: i32, vyb: i32) {
    let (mut xb, mut yb) = (i32_at(prev, po + 2), i32_at(prev, po + 6));
    if steps > 1 {
        let q = predict3(prev, po, steps - 1);
        xb = q[0];
        yb = q[1];
    }
    p[0] = after7(xb, vxb);
    p[1] = after7(yb, vyb);
    let Some((b, o0)) = b0 else { return };
    let (w1, vx1) = (i32_at(prev, po + 19) as i64, i32_at(prev, po + 10));
    let w0 = predict3(b, o0, 1)[4] as i64;
    let (e0, e1, e2) = ((roll7(vx1, -1.0) as i64 - w1).abs(), (roll7(vx1, 1.0) as i64 - w1).abs(), (w0 - w1).abs());
    if e0 <= e1 && e0 <= e2 {
        p[4] = roll7(vxb, -1.0);
    } else if e1 <= e2 {
        p[4] = roll7(vxb, 1.0);
    }
}
/// (W7) the fields' order: velocity, then position and spin
const F7: [usize; 5] = [2, 3, 0, 1, 4];
/// (W6 HEAD) the base's header with its tick one on
fn head_pred(prev: &[u8]) -> [u8; BALL_AT] {
    let mut h = [0u8; BALL_AT];
    h.copy_from_slice(&prev[..BALL_AT]);
    let t = u32::from_le_bytes([h[1], h[2], h[3], h[4]]).wrapping_add(1);
    h[1..5].copy_from_slice(&t.to_le_bytes());
    h
}
fn xor_mask(t: &mut Vec<u8>, cur: &[u8], cs: usize, ce: usize, prev: &[u8], ps: usize, pe: usize) {
    let mut g = cs;
    while g < ce {
        let m = t.len();
        t.push(0);
        let mut mask = 0u8;
        let end = (g + 8).min(ce);
        for i in g..end {
            let j = ps + i - cs;
            let x = cur[i] ^ if j < pe { prev[j] } else { 0 };
            if x != 0 {
                mask |= 1 << (i - g);
                t.push(x);
            }
        }
        t[m] = mask;
        g += 8;
    }
}
fn walk2(b2: Option<&[u8]>, s: &mut Scratch) -> bool {
    s.by_id2.fill(-1);
    let Some(b) = b2 else { return true };
    if b.len() <= BALL_AT || walk_safe(b, &mut s.at_p2).is_none() {
        return false;
    }
    for i in 0..b[9] as usize {
        s.by_id2[b[s.at_p2[i]] as usize] = i as i16;
    }
    true
}
fn code_fields(prev: &[u8], cur: &[u8], t: &mut Vec<u8>, most: usize, s: &mut Scratch, steps: u32, w5: bool, w6: bool, w7: bool, b2: Option<&[u8]>) -> bool {
    let (Some(ce), Some(pe)) = (walk(cur, &mut s.at_cur), walk(prev, &mut s.at_prev)) else { return false };
    if !walk2(b2, s) {
        return false;
    }
    let t0 = t.len();
    s.w6_bits = 0;
    if w6 {
        let hp = head_pred(prev);
        if cur[..BALL_AT] == hp {
            s.w6_bits |= HEAD;
        } else {
            xor_mask(t, cur, 0, BALL_AT, &hp, 0, BALL_AT);
        }
    } else {
        xor_mask(t, cur, 0, BALL_AT, prev, 0, BALL_AT);
    }
    stat(s, st::HEAD, t.len() - t0);
    s.by_id.fill(-1);
    for i in 0..prev[9] as usize {
        s.by_id[prev[s.at_prev[i]] as usize] = i as i16;
    }
    // (w5: the same balls in the same order, no index sent)
    let same = w5 && cur[9] == prev[9] && (0..cur[9] as usize).all(|i| s.by_id[cur[s.at_cur[i]] as usize] == i as i16);
    s.last_same = same;
    // (W6 with SAME: a bit a ball, set when its mask follows)
    let bm = t.len();
    let bits = w6 && same;
    if bits {
        t.resize(bm + (cur[9] as usize + 7) / 8, 0);
        stat(s, st::MASK, (cur[9] as usize + 7) / 8);
    }
    for i in 0..cur[9] as usize {
        let co = s.at_cur[i];
        let cl = rec_len(cur, co);
        let pi = s.by_id[cur[co] as usize];
        if pi < 0 {
            t.push(255);
            t.extend_from_slice(&cur[co..co + cl]);
            stat(s, st::NEW, 1 + cl);
        } else {
            let po = s.at_prev[pi as usize];
            let pl = rec_len(prev, po);
            if !same {
                t.push(pi as u8);
                stat(s, st::INDEX, 1);
            }
            let m = t.len();
            t.push(0);
            let mut mask = 0u8;
            if cur[co + 1] != prev[po + 1] {
                mask |= 1;
                t.push(cur[co + 1]);
            }
            if cur[co + 18] != prev[po + 18] {
                mask |= 2;
                t.push(cur[co + 18]);
            }
            stat(s, st::FLAGS, (mask & 1) as usize);
            stat(s, st::KEYS, (mask >> 1 & 1) as usize);
            if w7 {
                let q = b2.map_or(-1, |_| s.by_id2[cur[co] as usize]);
                let b0 = if q >= 0 { b2.map(|b| (b, s.at_p2[q as usize])) } else { None };
                let mut pred = pred_v7(prev, po, steps, b0);
                for k in 0..5 {
                    let f = F7[k];
                    if k == 2 {
                        pred_x7(&mut pred, prev, po, steps, b0, i32_at(cur, co + 10), i32_at(cur, co + 14));
                    }
                    let d = i32_at(cur, co + F_AT[f]).wrapping_sub(pred[f]);
                    if d == 0 {
                        continue;
                    }
                    mask |= 4 << f;
                    let f0 = t.len();
                    zz_push(t, d);
                    stat(s, st::X + f, t.len() - f0);
                }
            } else {
                let pred = if w6 { predict3(prev, po, steps) } else { predict(prev, po, steps, w5) };
                for f in 0..5 {
                    let d = i32_at(cur, co + F_AT[f]).wrapping_sub(pred[f]);
                    if d == 0 {
                        continue;
                    }
                    mask |= 4 << f;
                    let f0 = t.len();
                    zz_push(t, d);
                    stat(s, st::X + f, t.len() - f0);
                }
            }
            stat(s, st::BALLS, 0);
            if mask & 0x7c == 0 {
                stat(s, st::STILL, 0);
            }
            let mut tail = cl != pl;
            if !tail {
                tail = (23..cl).any(|j| cur[co + j] != prev[po + j]);
            }
            if tail {
                mask |= 128;
                let a0 = t.len();
                if cl == pl {
                    t.push(0);
                    xor_mask(t, cur, co + 23, co + cl, prev, po + 23, po + pl);
                } else {
                    t.push((1 + cl - 23) as u8);
                    t.extend_from_slice(&cur[co + 23..co + cl]);
                }
                stat(s, st::TAIL, t.len() - a0);
            }
            if bits && mask == 0 {
                // (predicted whole: its bit stays 0, no mask byte)
                t.truncate(m);
            } else {
                t[m] = mask;
                if bits {
                    t[bm + i / 8] |= 1 << (i % 8);
                }
                stat(s, st::MASK, 1);
            }
        }
        if t.len() > most {
            return false;
        }
    }
    let r0 = t.len();
    if w6 && cur[ce..] == prev[pe..] {
        s.w6_bits |= REST;
    } else {
        xor_mask(t, cur, ce, cur.len(), prev, pe, prev.len());
    }
    stat(s, st::REST, t.len() - r0);
    stat(s, st::REST_RAW, cur.len() - ce);
    t.len() <= most
}

/// (measurement only, `tb-rooms bench` with BENCH_WIRESTAT=1: the coded bytes by part; None everywhere else)
pub mod st {
    pub const HEAD: usize = 0;
    pub const INDEX: usize = 1;
    pub const MASK: usize = 2;
    pub const FLAGS: usize = 3;
    pub const KEYS: usize = 4;
    pub const X: usize = 5;
    pub const TAIL: usize = 10;
    pub const NEW: usize = 11;
    pub const REST: usize = 12;
    pub const KEYF: usize = 13;
    pub const XOR: usize = 14;
    pub const LEN: usize = 15;
    /// counts, not bytes: field-coded balls, those with no position, speed or spin byte, the raw bytes after the balls
    pub const BALLS: usize = 16;
    pub const STILL: usize = 17;
    pub const REST_RAW: usize = 18;
    pub const CODED: usize = 19;
    pub const N: usize = 24;
    pub const NAMES: [&str; 20] = ["head", "index", "mask", "flags", "keys", "x", "y", "vx", "vy", "spin", "tail", "new", "rest", "keyframe", "xor", "len", "balls", "still", "restRaw", "coded"];
}
#[inline]
fn stat(s: &mut Scratch, k: usize, n: usize) {
    if let Some(a) = s.stat.as_mut() {
        a[k] += if k >= st::BALLS && k != st::REST_RAW { 1 } else { n as u64 };
    }
}

pub struct Scratch {
    at_cur: Vec<usize>,
    at_prev: Vec<usize>,
    by_id: Vec<i16>,
    /// (W7 SIDE: the body before the base, walked, and its balls by id)
    at_p2: Vec<usize>,
    by_id2: Vec<i16>,
    last_same: bool,
    /// (W6: the HEAD and REST bits the last field coding earned)
    w6_bits: u8,
    /// (measurement only: st's counts, BENCH_WIRESTAT=1)
    pub stat: Option<Box<[u64; st::N]>>,
}
impl Default for Scratch {
    fn default() -> Self {
        Scratch { at_cur: vec![], at_prev: vec![], by_id: vec![-1; 256], at_p2: vec![], by_id2: vec![-1; 256], last_same: false, w6_bits: 0, stat: None }
    }
}
/// how a socket's frames are coded (its wire hello): wire 2 or 4, and on wire 4 the age flag and wire 5
#[derive(Clone, Copy, PartialEq, Eq, Default)]
pub struct Mode {
    pub field: bool,
    pub age: bool,
    pub w5: bool,
    /// wire 6 (`w6: 1` with `w5: 1`): W6's coding (the short frame head is the socket's own: session.rs View.short)
    pub w6: bool,
    /// wire 7 (`w7: 1` with `w6: 1`): W7's coding; SIDE where code_body_side is given the body before the base
    pub w7: bool,
}

/// wire.ts codeBody: the coded body (flags byte, the check, then the delta or the key frame) into `out`
pub fn code_body(prev: Option<&[u8]>, cur: &[u8], mode: Mode, out: &mut Vec<u8>, s: &mut Scratch) {
    code_body_side(prev, None, cur, mode, out, s)
}
/// code_body, and on wire 7 SIDE when `prev2` (the body this socket got before `prev`) is given and usable
pub fn code_body_side(prev: Option<&[u8]>, prev2: Option<&[u8]>, cur: &[u8], mode: Mode, out: &mut Vec<u8>, s: &mut Scratch) {
    let Mode { field, age, w5, w6, w7 } = mode;
    let w6 = w6 && w5 && field;
    let w7 = w7 && w6;
    let l = cur.len();
    let ck = check16(cur);
    out.clear();
    stat(s, st::CODED, 0);
    if let Some(prev) = prev {
        out.extend_from_slice(&[0, 0, 0]);
        if w6 {
            // (W6: the length as its change from the base's; W7: and SIDE)
            let side = w7 && !age && side_ok(prev, prev2);
            if w7 {
                len_push(out, l as i32 - prev.len() as i32, side);
            } else {
                zz_push(out, l as i32 - prev.len() as i32);
            }
            let head = out.len();
            stat(s, st::LEN, head - 3);
            if code_fields(prev, cur, out, l, s, if age { age_of(prev, cur) } else { 1 }, true, true, w7, if side { prev2 } else { None }) {
                out[0] = FIELD | W6 | if w7 { W7 } else { 0 } | s.w6_bits | if age { AGE } else { 0 } | if s.last_same { SAME } else { 0 };
                out[1] = (ck & 0xff) as u8;
                out[2] = (ck >> 8) as u8;
                return;
            }
            out.truncate(3);
        }
        let mut n = l;
        while n >= 0x80 {
            out.push(((n & 0x7f) | 0x80) as u8);
            n >>= 7;
        }
        out.push(n as u8);
        let head = out.len();
        if !w6 {
            stat(s, st::LEN, head - 3);
        }
        if field && !w6 && code_fields(prev, cur, out, l, s, if age { age_of(prev, cur) } else { 1 }, w5, false, false, None) {
            out[0] = FIELD | if age { AGE } else { 0 } | if w5 { PRED2 | if s.last_same { SAME } else { 0 } } else { 0 };
            out[1] = (ck & 0xff) as u8;
            out[2] = (ck >> 8) as u8;
            return;
        }
        out.truncate(head);
        let pl = prev.len();
        let mut g = 0;
        let mut big = false;
        while g < l {
            let m = out.len();
            out.push(0);
            let mut mask = 0u8;
            let end = (g + 8).min(l);
            for i in g..end {
                let x = cur[i] ^ if i < pl { prev[i] } else { 0 };
                if x != 0 {
                    mask |= 1 << (i - g);
                    out.push(x);
                }
            }
            out[m] = mask;
            if out.len() > l {
                big = true;
                break;
            }
            g += 8;
        }
        if !big {
            stat(s, st::XOR, out.len() - head);
            out[0] = 0;
            out[1] = (ck & 0xff) as u8;
            out[2] = (ck >> 8) as u8;
            return;
        }
        out.clear();
    }
    stat(s, st::KEYF, l);
    out.push(KEY);
    out.push((ck & 0xff) as u8);
    out.push((ck >> 8) as u8);
    out.extend_from_slice(cur);
}

/// (wire 6) one player's frame with the short head: a field-coded W6 delta on a socket that never loses a frame, the
/// ack as its change from `last` (the ack in this socket's last frame); else snap_frame's
pub fn snap_frame_short(f: &mut Vec<u8>, coded: &[u8], prev: Option<&[u8]>, ack: u32, last: u32, q: u8) {
    match prev {
        Some(p) if coded[0] & W6 != 0 => {
            f.extend_from_slice(&[BIN_SNAP_S, coded[0]]);
            zz_push(f, ack.wrapping_sub(last) as i32);
            f.extend_from_slice(&[q, p[1], coded[1], coded[2]]);
            f.extend_from_slice(&coded[3..]);
        }
        _ => snap_frame(f, coded, prev, ack, q),
    }
}

/// (`s2: 1` with `sh: 1`; bw-03) one player's frame with the shorter head (BIN_SNAP_S2) for a W6 delta: no base tick
/// (on a WebSocket the base is always the body the page read last), the input buffer only when it differs from
/// `last_q` (the one in this socket's last frame); else snap_frame's
pub fn snap_frame_short2(f: &mut Vec<u8>, coded: &[u8], prev: Option<&[u8]>, ack: u32, last: u32, q: u8, last_q: u8) {
    match prev {
        Some(_) if coded[0] & W6 != 0 => {
            f.extend_from_slice(&[BIN_SNAP_S2, coded[0]]);
            len_push(f, ack.wrapping_sub(last) as i32, q != last_q);
            if q != last_q {
                f.push(q);
            }
            f.extend_from_slice(&[coded[1], coded[2]]);
            f.extend_from_slice(&coded[3..]);
        }
        _ => snap_frame(f, coded, prev, ack, q),
    }
}

/// wire.ts snapFrameInto: one player's frame (their ack and input-buffer byte, the tick of the base) appended to `f`
pub fn snap_frame(f: &mut Vec<u8>, coded: &[u8], prev: Option<&[u8]>, ack: u32, q: u8) {
    let at = f.len();
    f.extend_from_slice(&[BIN_SNAP_D, coded[0]]);
    f.extend_from_slice(&ack.to_le_bytes());
    f.push(q);
    match prev {
        Some(p) if coded[0] & KEY == 0 => f.extend_from_slice(&[p[1], p[2]]),
        _ => f.extend_from_slice(&[0, 0]),
    }
    f.extend_from_slice(&coded[1..3]);
    f.extend_from_slice(&coded[3..]);
    debug_assert_eq!(f.len() - at, SNAP_D_HEAD - 3 + coded.len());
}

/// rec_len with every byte it reads checked: None past the end
fn rec_len_safe(b: &[u8], o: usize) -> Option<usize> {
    if o + 23 > b.len() {
        return None;
    }
    let mut n = 23 + if b[o + 1] & 128 != 0 { 8 } else { 0 } + if b[o + 18] & 0x40 != 0 { 7 } else { 0 };
    if b[o + 18] & 0x20 != 0 {
        n += 7 + if *b.get(o + n)? & 0x80 != 0 { 2 } else { 0 };
    }
    Some(n)
}
fn walk_safe(b: &[u8], at: &mut Vec<usize>) -> Option<usize> {
    at.clear();
    let mut o = BALL_AT;
    for _ in 0..*b.get(9)? {
        at.push(o);
        o += rec_len_safe(b, o)?;
        if o > b.len() {
            return None;
        }
    }
    Some(o)
}
fn varint(c: &[u8], o: &mut usize, most: u32) -> Option<u64> {
    let (mut z, mut sh) = (0u64, 0u32);
    loop {
        let b = *c.get(*o)?;
        *o += 1;
        z |= ((b & 0x7f) as u64) << sh;
        sh += 7;
        if b & 0x80 == 0 || sh >= most {
            return Some(z);
        }
    }
}
fn unzz(z: u32) -> i32 {
    (z >> 1) as i32 ^ -((z & 1) as i32)
}
fn xor_unmask(out: &mut [u8], cs: usize, ce: usize, prev: &[u8], ps: usize, pe: usize, u: &[u8], o: &mut usize) -> Option<()> {
    for i in cs..ce {
        let j = ps + i - cs;
        out[i] = if j < pe { prev[j] } else { 0 };
    }
    let mut g = cs;
    while g < ce {
        let m = *u.get(*o)?;
        *o += 1;
        for i in 0..8 {
            if m & (1 << i) != 0 && g + i < ce {
                out[g + i] ^= *u.get(*o)?;
                *o += 1;
            }
        }
        g += 8;
    }
    Some(())
}
/// (W6 and W7) the page's readFields: the body of length `l` from `prev` and the stream at `u[o..]`
fn read_fields(prev: &[u8], u: &[u8], mut o: usize, l: usize, flags: u8, b2: Option<&[u8]>, s: &mut Scratch) -> Option<Vec<u8>> {
    let pe = walk_safe(prev, &mut s.at_prev)?;
    if l < BALL_AT || !walk2(b2, s) {
        return None;
    }
    let w7 = flags & W7 != 0;
    let mut out = vec![0u8; l];
    if flags & HEAD != 0 {
        out[..BALL_AT].copy_from_slice(&head_pred(prev));
    } else {
        xor_unmask(&mut out, 0, BALL_AT, &head_pred(prev), 0, BALL_AT, u, &mut o)?;
    }
    let steps = if flags & AGE != 0 { age_of(prev, &out) } else { 1 };
    let same = flags & SAME != 0;
    if same && out[9] != prev[9] {
        return None;
    }
    let bm = o;
    if same {
        o += (out[9] as usize + 7) / 8;
    }
    let mut co = BALL_AT;
    for i in 0..out[9] as usize {
        let pi = if same { i } else { let v = *u.get(o)? as usize; o += 1; v };
        if pi == 255 {
            let cl = rec_len_safe(u, o)?;
            if co + cl > l || o + cl > u.len() {
                return None;
            }
            out[co..co + cl].copy_from_slice(&u[o..o + cl]);
            o += cl;
            co += cl;
            continue;
        }
        if pi >= prev[9] as usize {
            return None;
        }
        let po = s.at_prev[pi];
        let pl = rec_len(prev, po);
        let mask = if same && *u.get(bm + i / 8)? & (1 << (i % 8)) == 0 { 0 } else { let v = *u.get(o)?; o += 1; v };
        if co + 23 > l {
            return None;
        }
        out[co..co + 23].copy_from_slice(&prev[po..po + 23]);
        if mask & 1 != 0 {
            out[co + 1] = *u.get(o)?;
            o += 1;
        }
        if mask & 2 != 0 {
            out[co + 18] = *u.get(o)?;
            o += 1;
        }
        let q = if b2.is_some() { s.by_id2[out[co] as usize] } else { -1 };
        let b0 = if q >= 0 { b2.map(|b| (b, s.at_p2[q as usize])) } else { None };
        let mut pred = if w7 { pred_v7(prev, po, steps, b0) } else { predict3(prev, po, steps) };
        for k in 0..5 {
            let f = if w7 { F7[k] } else { k };
            if w7 && k == 2 {
                let (vx, vy) = (i32_at(&out, co + 10), i32_at(&out, co + 14));
                pred_x7(&mut pred, prev, po, steps, b0, vx, vy);
            }
            let mut d = 0i32;
            if mask & (4 << f) != 0 {
                d = unzz(varint(u, &mut o, 35)? as u32);
                if pred[f] != 0 && pred[f].wrapping_add(d) == -1 {
                    return None;
                }
            }
            out[co + F_AT[f]..co + F_AT[f] + 4].copy_from_slice(&pred[f].wrapping_add(d).to_le_bytes());
        }
        let mut cl = pl;
        if mask & 128 != 0 {
            let mode = *u.get(o)? as usize;
            o += 1;
            if mode == 0 {
                if co + pl > l {
                    return None;
                }
                xor_unmask(&mut out, co + 23, co + pl, prev, po + 23, po + pl, u, &mut o)?;
            } else {
                cl = 23 + mode - 1;
                if co + cl > l || o + cl - 23 > u.len() {
                    return None;
                }
                out[co + 23..co + cl].copy_from_slice(&u[o..o + cl - 23]);
                o += cl - 23;
            }
        } else {
            if co + pl > l {
                return None;
            }
            out[co + 23..co + pl].copy_from_slice(&prev[po + 23..po + pl]);
        }
        co += cl;
        if co > l {
            return None;
        }
    }
    if flags & REST != 0 {
        if l - co != prev.len() - pe {
            return None;
        }
        out[co..].copy_from_slice(&prev[pe..]);
    } else {
        xor_unmask(&mut out, co, l, prev, pe, prev.len(), u, &mut o)?;
    }
    Some(out)
}
/// The inverse of code_body for its key, wire-2 and W6/W7 frames, as the page's SnapExpander reads them (the room never
/// reads a frame: `tb-rooms wire7check` and the tests do). `prev2`: the body read before `prev` (W7 SIDE). None for
/// anything it cannot read, or whose body fails its check; never a panic, whatever the bytes.
pub fn decode_body(prev: Option<&[u8]>, prev2: Option<&[u8]>, c: &[u8], s: &mut Scratch) -> Option<Vec<u8>> {
    if c.len() < 3 {
        return None;
    }
    let (f, ck) = (c[0], c[1] as u16 | (c[2] as u16) << 8);
    let body = if f & KEY != 0 {
        c[3..].to_vec()
    } else {
        let prev = prev?;
        let mut o = 3;
        let w6 = f & W6 != 0;
        let w7 = w6 && f & W7 != 0 && f & FIELD != 0;
        let mut side = false;
        let l = if w7 {
            let z = varint(c, &mut o, 35)?;
            side = z & 1 == 1;
            prev.len() as i64 + unzz((z >> 1) as u32) as i64
        } else if w6 {
            prev.len() as i64 + unzz(varint(c, &mut o, 28)? as u32) as i64
        } else {
            varint(c, &mut o, 28)? as i64
        };
        if l < 0 || l > prev.len() as i64 + 8 * c.len() as i64 {
            return None;
        }
        let l = l as usize;
        if f & FIELD != 0 {
            if !w6 {
                return None;
            }
            let b2 = if side {
                if !side_ok(prev, prev2) {
                    return None;
                }
                prev2
            } else {
                None
            };
            read_fields(prev, c, o, l, f, b2, s)?
        } else {
            let mut b = vec![0u8; l];
            let n = prev.len().min(l);
            b[..n].copy_from_slice(&prev[..n]);
            let base = b.clone();
            xor_unmask(&mut b, 0, l, &base, 0, l, c, &mut o)?;
            b
        }
    };
    (check16(&body) == ck).then_some(body)
}

#[cfg(test)]
mod w7_tests {
    use super::*;
    /// a body: the header (kind 2, tick, n balls), each ball 23 bytes (id, flags, x, y, vx, vy, keys, spin), a tail
    fn body(tick: u32, balls: &[(u8, [f32; 5], u8)]) -> Vec<u8> {
        let mut b = vec![2u8];
        b.extend_from_slice(&tick.to_le_bytes());
        b.extend_from_slice(&[0, 0, 0, 0, balls.len() as u8, 0]);
        for (id, f, k) in balls {
            b.push(*id);
            b.push(1);
            for v in &f[..4] {
                b.extend_from_slice(&v.to_le_bytes());
            }
            b.push(*k & 0x0f);
            b.extend_from_slice(&f[4].to_le_bytes());
        }
        b.extend_from_slice(&[0xab, 1, 0, 7]);
        b
    }
    fn bodies(side: bool) -> Vec<Vec<u8>> {
        let mut seed = 99u32;
        let mut rnd = move || {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            (seed >> 8) as f32 / 16777216.0
        };
        let mut st: Vec<(u8, [f32; 5], u8)> = (0..12).map(|i| (i as u8 + 1, [3.0 + i as f32, 5.0, 0.5, -0.25, 0.1], 0u8)).collect();
        let mut out = vec![];
        for t in 0..400u32 {
            for b in st.iter_mut() {
                if rnd() < 0.08 {
                    b.2 = (rnd() * 16.0) as u8;
                }
                // (a contact now and then: the velocity jumps; on a side view a floor holds y and rolls the spin)
                if rnd() < if side { 0.6 } else { 0.1 } {
                    b.1[2] += (rnd() - 0.5) * 0.3;
                    b.1[3] = if side { b.1[3] * 0.5 + 0.01 } else { b.1[3] + (rnd() - 0.5) * 0.3 };
                }
                let p = predict3(&body(t, &[*b]), BALL_AT, 1);
                b.1[2] = f32::from_bits(p[2] as u32);
                b.1[3] = f32::from_bits(p[3] as u32);
                b.1[0] = f32::from_bits(p[0] as u32);
                b.1[1] = f32::from_bits(p[1] as u32);
                b.1[4] = if side { -b.1[2] / 0.475 } else { f32::from_bits(p[4] as u32) };
            }
            if t == 150 {
                st.pop();
            }
            if t == 250 {
                st.push((40, [1.0, 1.0, f32::NAN, 0.0, f32::INFINITY], 3));
            }
            out.push(body(t + 1000, &st));
        }
        out
    }
    /// W6 and W7 (with and without SIDE, and on an older base with AGE) read back to every body to the byte; every
    /// truncation and many alterations of every W7 frame read as nothing or the same body, never a panic
    #[test]
    fn w7_reads_back_bit_for_bit_and_refuses_damage() {
        for side in [false, true] {
            let bs = bodies(side);
            let mut s = Scratch::default();
            let (mut c, mut wrong, mut sides, mut saved) = (vec![], 0, 0, 0i64);
            let mut prev2: Option<&[u8]> = None;
            for i in 0..bs.len() {
                let prev = (i > 0).then(|| bs[i - 1].as_slice());
                let p2 = if side { prev2 } else { None };
                code_body_side(prev, None, &bs[i], Mode { field: true, age: false, w5: true, w6: true, w7: false }, &mut c, &mut s);
                let n6 = c.len() as i64;
                assert_eq!(decode_body(prev, None, &c, &mut s).as_deref(), Some(bs[i].as_slice()), "W6 body {i}");
                code_body_side(prev, p2, &bs[i], Mode { field: true, age: false, w5: true, w6: true, w7: true }, &mut c, &mut s);
                saved += n6 - c.len() as i64;
                let side_frame = i > 0 && c[0] & W7 != 0 && c[3] & 1 != 0;
                sides += side_frame as u32;
                assert_eq!(decode_body(prev, p2, &c, &mut s).as_deref(), Some(bs[i].as_slice()), "W7 body {i}");
                if side_frame {
                    assert_eq!(decode_body(prev, None, &c, &mut s), None, "SIDE without the body before is refused");
                }
                for cut in 0..c.len() {
                    if let Some(b) = decode_body(prev, p2, &c[..cut], &mut s) {
                        wrong += (b != bs[i]) as u32;
                    }
                }
                for k in 0..40 {
                    let mut g = c.clone();
                    let at = (k * 7919) % g.len();
                    g[at] ^= 1 << (k % 8);
                    if let Some(b) = decode_body(prev, p2, &g, &mut s) {
                        wrong += (b != bs[i] && check16(&b) != check16(&bs[i])) as u32;
                    }
                }
                prev2 = if c[0] & KEY != 0 { None } else { prev };
                let lag = 1 + i % 30;
                if i >= lag {
                    code_body_side(Some(&bs[i - lag]), None, &bs[i], Mode { field: true, age: true, w5: true, w6: true, w7: true }, &mut c, &mut s);
                    assert_eq!(decode_body(Some(&bs[i - lag]), None, &c, &mut s).as_deref(), Some(bs[i].as_slice()), "W7 AGE body {i}");
                }
            }
            assert_eq!(wrong, 0, "a damaged frame read as another body");
            assert!(!side || sides > 300, "SIDE used on a side view: {sides}");
            assert!(saved > 0, "W7 smaller than W6 (side {side}): {saved}");
        }
    }
}

#[cfg(test)]
mod head2_tests {
    use super::*;
    /// a short head's fields: (ack change varint, q, base low byte, check, coded body from its length word)
    fn read_s(f: &[u8]) -> (i64, u8, u8, [u8; 2], Vec<u8>) {
        let (mut o, mut z, mut sh) = (2usize, 0u64, 0u32);
        loop {
            let b = f[o];
            o += 1;
            z |= ((b & 0x7f) as u64) << sh;
            sh += 7;
            if b & 0x80 == 0 {
                break;
            }
        }
        let d = ((z >> 1) as i64) ^ -((z & 1) as i64);
        (d, f[o], f[o + 1], [f[o + 2], f[o + 3]], f[o + 4..].to_vec())
    }
    /// the shorter head (BIN_SNAP_S2) carries what the short head does less the base's low byte, and the input buffer
    /// only when it changed: read back with the last frame's q, every field is the short head's, and it is shorter by
    /// one byte a frame plus one for each unchanged q
    #[test]
    fn head2_is_the_short_head_less_base_and_unchanged_q() {
        let mode = Mode { field: true, age: false, w5: true, w6: true, w7: false };
        let mut s = Scratch::default();
        let mut prev: Option<Vec<u8>> = None;
        let (mut last, mut last_q, mut saved, mut n) = (0u32, 0u8, 0usize, 0usize);
        let (mut rd_ack, mut rd_q) = (0u32, 0u8);
        for t in 0..300u32 {
            let mut b = vec![2u8];
            b.extend_from_slice(&(t + 5000).to_le_bytes());
            b.extend_from_slice(&[0, 0, 0, 0, 1, 0, 3, 1]);
            for v in [1.0f32 + t as f32 * 0.01, 2.0, 0.6, 0.0] {
                b.extend_from_slice(&v.to_le_bytes());
            }
            b.push(0);
            b.extend_from_slice(&0.0f32.to_le_bytes());
            let mut coded = vec![];
            code_body(prev.as_deref(), &b, mode, &mut coded, &mut s);
            // (acks moving by 0 to 3 and now and then far back; q held for runs, starved now and then)
            let ack = if t % 97 == 50 { last.wrapping_sub(70_000) } else { last.wrapping_add(t % 4) };
            let q = if t % 13 < 9 { last_q } else { ((t * 7) % 9) as u8 | if t % 29 == 0 { 128 } else { 0 } };
            let (mut f1, mut f2) = (vec![], vec![]);
            snap_frame_short(&mut f1, &coded, prev.as_deref(), ack, last, q);
            snap_frame_short2(&mut f2, &coded, prev.as_deref(), ack, last, q, last_q);
            if prev.is_none() {
                assert_eq!(f1, f2, "a key frame keeps the long head");
                rd_ack = ack;
                rd_q = q;
            } else {
                assert_eq!((f1[0], f2[0], f1[1]), (BIN_SNAP_S, BIN_SNAP_S2, f2[1]));
                let (d, q1, base, ck, body) = read_s(&f1);
                assert_eq!(base, prev.as_ref().unwrap()[1]);
                // (the shorter head: zigzag(d) * 2 + q changed)
                let (mut o, mut z, mut sh) = (2usize, 0u64, 0u32);
                loop {
                    let x = f2[o];
                    o += 1;
                    z |= ((x & 0x7f) as u64) << sh;
                    sh += 7;
                    if x & 0x80 == 0 {
                        break;
                    }
                }
                let qc = z & 1 == 1;
                let zz = z >> 1;
                let d2 = ((zz >> 1) as i64) ^ -((zz & 1) as i64);
                assert_eq!(d2, d, "tick {t}: the ack's change");
                rd_ack = rd_ack.wrapping_add(d2 as i32 as u32);
                if qc {
                    rd_q = f2[o];
                    o += 1;
                }
                assert_eq!((rd_ack, rd_q), (ack, q1), "tick {t}: ack and input buffer read back");
                assert_eq!([f2[o], f2[o + 1]], ck);
                assert_eq!(f2[o + 2..].to_vec(), body);
                assert_eq!(f1.len() - f2.len(), 1 + if qc { 0 } else { 1 });
                saved += f1.len() - f2.len();
                n += 1;
            }
            last = ack;
            last_q = q;
            prev = Some(b);
        }
        assert!(n == 299 && saved > n, "{saved} bytes saved on {n} frames");
    }
}
