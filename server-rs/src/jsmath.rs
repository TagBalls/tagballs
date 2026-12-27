//! JavaScript's Math.sin, Math.cos, Math.log and Math.atan2 to the bit, as the TypeScript room's Node computes them: V8's fdlibm
//! (src/base/ieee754.cc) built by clang, which fuses a multiply and an add written in one expression into one rounding
//! (-ffp-contract=on: an arm64 build always has FMA). Written here with mul_add at exactly those places, so every
//! machine gives the same bits; the platform's libm differs in the last bit for about 1 in 20 arguments. Checked
//! against Node 22 (V8 12.4, arm64) on 501,512 arguments each, every Eggball bank-pass angle among them: 0 differences;
//! the test below keeps arguments where the platform's libm or fdlibm without the fused steps differ from Node. Any
//! argument: past 2^19 * pi/2 (a Gold rush drop angle after about 5.4 h of room ticks) fdlibm's large reduction
//! (k_rem_pio2.c) is here too, 2,000,000 of 2,000,000 the same (tools/trig-dump.ts, the trig_dump test).
#![allow(clippy::excessive_precision, clippy::unreadable_literal)]
// (Math.log is kept for Eggball's bots' throws, egg.rs, once they're played here)
#![allow(dead_code)]

fn hi(x: f64) -> i32 {
    (x.to_bits() >> 32) as i32
}
fn lo(x: f64) -> u32 {
    x.to_bits() as u32
}
fn with_hi(x: f64, h: i32) -> f64 {
    f64::from_bits(((h as u32 as u64) << 32) | lo(x) as u64)
}
fn words(h: i32, l: u32) -> f64 {
    f64::from_bits(((h as u32 as u64) << 32) | l as u64)
}

const NPIO2_HW: [i32; 32] = [
    0x3FF921FB, 0x400921FB, 0x4012D97C, 0x401921FB, 0x401F6A7A, 0x4022D97C, 0x4025FDBB, 0x402921FB, 0x402C463A, 0x402F6A7A, 0x4031475C, 0x4032D97C, 0x40346B9C, 0x4035FDBB, 0x40378FDB, 0x403921FB, 0x403AB41B, 0x403C463A,
    0x403DD85A, 0x403F6A7A, 0x40407E4C, 0x4041475C, 0x4042106C, 0x4042D97C, 0x4043A28C, 0x40446B9C, 0x404534AC, 0x4045FDBB, 0x4046C6CB, 0x40478FDB, 0x404858EB, 0x404921FB,
];

fn kernel_sin(x: f64, y: f64, iy: i32) -> f64 {
    const HALF: f64 = 5.00000000000000000000e-01;
    const S1: f64 = -1.66666666666666324348e-01;
    const S2: f64 = 8.33333333332248946124e-03;
    const S3: f64 = -1.98412698298579493134e-04;
    const S4: f64 = 2.75573137070700676789e-06;
    const S5: f64 = -2.50507602534068634195e-08;
    const S6: f64 = 1.58969099521155010221e-10;
    let ix = hi(x) & 0x7fffffff;
    if ix < 0x3e400000 && x as i32 == 0 {
        return x;
    }
    let z = x * x;
    let v = z * x;
    let r = z.mul_add(z.mul_add(z.mul_add(z.mul_add(S6, S5), S4), S3), S2);
    if iy == 0 {
        v.mul_add(z.mul_add(r, S1), x)
    } else {
        x - (-v).mul_add(S1, z.mul_add(HALF.mul_add(y, -(v * r)), -y))
    }
}

fn kernel_cos(x: f64, y: f64) -> f64 {
    const ONE: f64 = 1.0;
    const C1: f64 = 4.16666666666666019037e-02;
    const C2: f64 = -1.38888888888741095749e-03;
    const C3: f64 = 2.48015872894767294178e-05;
    const C4: f64 = -2.75573143513906633035e-07;
    const C5: f64 = 2.08757232129817482790e-09;
    const C6: f64 = -1.13596475577881948265e-11;
    let ix = hi(x) & 0x7fffffff;
    if ix < 0x3e400000 && x as i32 == 0 {
        return ONE;
    }
    let z = x * x;
    let r = z * z.mul_add(z.mul_add(z.mul_add(z.mul_add(z.mul_add(C6, C5), C4), C3), C2), C1);
    if ix < 0x3fd33333 {
        ONE - 0.5f64.mul_add(z, -z.mul_add(r, -(x * y)))
    } else {
        let qx = if ix > 0x3fe90000 { 0.28125 } else { words(ix - 0x00200000, 0) };
        let iz = 0.5f64.mul_add(z, -qx);
        let a = ONE - qx;
        a - (iz - z.mul_add(r, -(x * y)))
    }
}




/// fdlibm's two_over_pi (e_rem_pio2.c), 24 bits an entry: the first 66, as V8 has them
const TWO_OVER_PI: [i32; 66] = [
    0xA2F983, 0x6E4E44, 0x1529FC, 0x2757D1, 0xF534DD, 0xC0DB62,
    0x95993C, 0x439041, 0xFE5163, 0xABDEBB, 0xC561B7, 0x246E3A,
    0x424DD2, 0xE00649, 0x2EEA09, 0xD1921C, 0xFE1DEB, 0x1CB129,
    0xA73EE8, 0x8235F5, 0x2EBB44, 0x84E99C, 0x7026B4, 0x5F7E41,
    0x3991D6, 0x398353, 0x39F49C, 0x845F8B, 0xBDF928, 0x3B1FF8,
    0x97FFDE, 0x05980F, 0xEF2F11, 0x8B5A0A, 0x6D1F6D, 0x367ECF,
    0x27CB09, 0xB74F46, 0x3F669E, 0x5FEA2D, 0x7527BA, 0xC7EBE5,
    0xF17B3D, 0x0739F7, 0x8A5292, 0xEA6BFB, 0x5FB11F, 0x8D5D08,
    0x560330, 0x46FC7B, 0x6BABF0, 0xCFBC20, 0x9AF436, 0x1DA9E3,
    0x91615E, 0xE61B08, 0x659985, 0x5F14A0, 0x68408D, 0xFFD880,
    0x4D7327, 0x310606, 0x1556CA, 0x73A8C9, 0x60E27B, 0xC08C6B,
];
/// k_rem_pio2.c PIo2: pi/2 in pieces of 24 bits
const PIO2: [f64; 8] = [1.57079625129699707031e+00, 7.54978941586159635335e-08, 5.39030252995776476554e-15, 3.28200341580791294123e-22, 1.27065575308067607349e-29, 1.22933308981111328932e-36, 2.73370053816464559624e-44, 2.16741683877804819444e-51];

/// scalbn for the finite, normal results k_rem_pio2 asks for
fn scalbn(x: f64, n: i32) -> f64 {
    let mut y = x;
    let mut n = n;
    while n > 1023 {
        y *= f64::from_bits(0x7fe0000000000000);
        n -= 1023;
    }
    while n < -1022 {
        y *= f64::from_bits(0x0010000000000000) * f64::from_bits(0x4340000000000000);
        n += 1022 - 53;
    }
    y * f64::from_bits(((0x3ff + n) as u64) << 52)
}

/// __kernel_rem_pio2 (fdlibm k_rem_pio2.c, precision 2: two doubles) for |x| past 2^19 * pi/2: x in 24-bit pieces
/// (tx), its exponent less 23 (e0); y[0] + y[1] = x mod pi/2, the quadrant back. The one sum that isn't exact (PIo2 times
/// the chunks) is fused as clang builds V8's (-ffp-contract=on); fused or not, 2,000,000 of 2,000,000 arguments gave Node's
/// bits (tools/trig-dump.ts with the trig_dump test).
fn kernel_rem_pio2(x: &[f64], e0: i32) -> (i32, f64, f64) {
    let nx = x.len() as i32;
    let jk: i32 = 4;
    let jp = jk;
    let jx = nx - 1;
    let jv = ((e0 - 3) / 24).max(0);
    let mut q0 = e0 - 24 * (jv + 1);
    let (mut iq, mut f, mut fq, mut q) = ([0i32; 20], [0f64; 20], [0f64; 20], [0f64; 20]);
    let mut j = jv - jx;
    for i in 0..=(jx + jk) {
        f[i as usize] = if j < 0 { 0.0 } else { TWO_OVER_PI[j as usize] as f64 };
        j += 1;
    }
    for i in 0..=jk {
        let mut fw = 0.0;
        for j in 0..=jx {
            fw = x[j as usize].mul_add(f[(jx + i - j) as usize], fw);
        }
        q[i as usize] = fw;
    }
    let mut jz = jk;
    let (mut n, mut z, mut ih);
    loop {
        // distill q[] into iq[] reversingly
        let mut i = 0usize;
        let mut jj = jz;
        z = q[jz as usize];
        while jj > 0 {
            let fw = ((5.96046447753906250000e-08 * z) as i32) as f64;
            iq[i] = (-16777216.0f64).mul_add(fw, z) as i32;
            z = q[(jj - 1) as usize] + fw;
            i += 1;
            jj -= 1;
        }
        z = scalbn(z, q0);
        z = (-8.0f64).mul_add((z * 0.125).floor(), z);
        n = z as i32;
        z -= n as f64;
        ih = 0;
        let top = (jz - 1) as usize;
        if q0 > 0 {
            let k = iq[top] >> (24 - q0);
            n += k;
            iq[top] -= k << (24 - q0);
            ih = iq[top] >> (23 - q0);
        } else if q0 == 0 {
            ih = iq[top] >> 23;
        } else if z >= 0.5 {
            ih = 2;
        }
        if ih > 0 {
            n += 1;
            let mut carry = 0;
            for k in 0..jz as usize {
                let v = iq[k];
                if carry == 0 {
                    if v != 0 {
                        carry = 1;
                        iq[k] = 0x1000000 - v;
                    }
                } else {
                    iq[k] = 0xffffff - v;
                }
            }
            if q0 == 1 {
                iq[top] &= 0x7fffff;
            } else if q0 == 2 {
                iq[top] &= 0x3fffff;
            }
            if ih == 2 {
                z = 1.0 - z;
                if carry != 0 {
                    z -= scalbn(1.0, q0);
                }
            }
        }
        // recomputation needed?
        if z == 0.0 {
            let mut v = 0;
            let mut k = jz - 1;
            while k >= jk {
                v |= iq[k as usize];
                k -= 1;
            }
            if v == 0 {
                let mut kk = 1;
                while iq[(jk - kk) as usize] == 0 {
                    kk += 1;
                }
                for i in (jz + 1)..=(jz + kk) {
                    f[(jx + i) as usize] = TWO_OVER_PI[(jv + i) as usize] as f64;
                    let mut fw = 0.0;
                    for j in 0..=jx {
                        fw = x[j as usize].mul_add(f[(jx + i - j) as usize], fw);
                    }
                    q[i as usize] = fw;
                }
                jz += kk;
                continue;
            }
        }
        break;
    }
    // chop off zero terms
    if z == 0.0 {
        jz -= 1;
        q0 -= 24;
        while iq[jz as usize] == 0 {
            jz -= 1;
            q0 -= 24;
        }
    } else {
        z = scalbn(z, -q0);
        if z >= 16777216.0 {
            let fw = ((5.96046447753906250000e-08 * z) as i32) as f64;
            iq[jz as usize] = (-16777216.0f64).mul_add(fw, z) as i32;
            jz += 1;
            q0 += 24;
            iq[jz as usize] = fw as i32;
        } else {
            iq[jz as usize] = z as i32;
        }
    }
    let mut fw = scalbn(1.0, q0);
    let mut i = jz;
    while i >= 0 {
        q[i as usize] = fw * iq[i as usize] as f64;
        fw *= 5.96046447753906250000e-08;
        i -= 1;
    }
    let mut i = jz;
    while i >= 0 {
        let mut fw = 0.0;
        let mut k = 0;
        while k <= jp && k <= jz - i {
            fw = PIO2[k as usize].mul_add(q[(i + k) as usize], fw);
            k += 1;
        }
        fq[(jz - i) as usize] = fw;
        i -= 1;
    }
    let mut fw = 0.0;
    let mut i = jz;
    while i >= 0 {
        fw += fq[i as usize];
        i -= 1;
    }
    let y0 = if ih == 0 { fw } else { -fw };
    let mut fw = fq[0] - fw;
    for i in 1..=jz {
        fw += fq[i as usize];
    }
    let y1 = if ih == 0 { fw } else { -fw };
    (n & 7, y0, y1)
}

/// __ieee754_rem_pio2's large path: |x| from 2^19 * pi/2 on (finite)
fn rem_pio2_large(x: f64) -> (i32, f64, f64) {
    let hx = hi(x);
    let ix = hx & 0x7fffffff;
    let e0 = (ix >> 20) - 1046;
    let mut z = words(ix - (e0 << 20), lo(x));
    let mut tx = [0f64; 3];
    for t in tx.iter_mut().take(2) {
        *t = (z as i32) as f64;
        z = (z - *t) * 16777216.0;
    }
    tx[2] = z;
    let mut nx = 3;
    while tx[nx - 1] == 0.0 {
        nx -= 1;
    }
    let (n, y0, y1) = kernel_rem_pio2(&tx[..nx], e0);
    if hx < 0 { (-n, -y0, -y1) } else { (n, y0, y1) }
}

/// __ieee754_rem_pio2 for |x| up to 2^19 * pi/2 (larger arguments: None)
fn rem_pio2(x: f64) -> Option<(i32, f64, f64)> {
    const HALF: f64 = 5.00000000000000000000e-01;
    const INVPIO2: f64 = 6.36619772367581382433e-01;
    const PIO2_1: f64 = 1.57079632673412561417e+00;
    const PIO2_1T: f64 = 6.07710050650619224932e-11;
    const PIO2_2: f64 = 6.07710050630396597660e-11;
    const PIO2_2T: f64 = 2.02226624879595063154e-21;
    const PIO2_3: f64 = 2.02226624871116645580e-21;
    const PIO2_3T: f64 = 8.47842766036889956997e-32;
    let hx = hi(x);
    let ix = hx & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return Some((0, x, 0.0));
    }
    if ix < 0x4002d97c {
        if hx > 0 {
            let mut z = x - PIO2_1;
            if ix != 0x3ff921fb {
                let y0 = z - PIO2_1T;
                return Some((1, y0, (z - y0) - PIO2_1T));
            }
            z -= PIO2_2;
            let y0 = z - PIO2_2T;
            return Some((1, y0, (z - y0) - PIO2_2T));
        }
        let mut z = x + PIO2_1;
        if ix != 0x3ff921fb {
            let y0 = z + PIO2_1T;
            return Some((-1, y0, (z - y0) + PIO2_1T));
        }
        z += PIO2_2;
        let y0 = z + PIO2_2T;
        return Some((-1, y0, (z - y0) + PIO2_2T));
    }
    if ix <= 0x413921fb {
        let t = x.abs();
        let n = t.mul_add(INVPIO2, HALF) as i32;
        let fnn = n as f64;
        let mut r = (-fnn).mul_add(PIO2_1, t);
        let mut w = fnn * PIO2_1T;
        let mut y0;
        if n < 32 && ix != NPIO2_HW[(n - 1) as usize] {
            y0 = r - w;
        } else {
            let j = ix >> 20;
            y0 = r - w;
            let i = j - ((hi(y0) >> 20) & 0x7ff);
            if i > 16 {
                let t = r;
                w = fnn * PIO2_2;
                r = t - w;
                w = fnn.mul_add(PIO2_2T, -((t - r) - w));
                y0 = r - w;
                let i = j - ((hi(y0) >> 20) & 0x7ff);
                if i > 49 {
                    let t = r;
                    w = fnn * PIO2_3;
                    r = t - w;
                    w = fnn.mul_add(PIO2_3T, -((t - r) - w));
                    y0 = r - w;
                }
            }
        }
        let y1 = (r - y0) - w;
        if hx < 0 {
            return Some((-n, -y0, -y1));
        }
        return Some((n, y0, y1));
    }
    None
}

/// Math.sin
pub fn sin(x: f64) -> f64 {
    let ix = hi(x) & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return kernel_sin(x, 0.0, 0);
    }
    if ix >= 0x7ff00000 {
        return x - x;
    }
    let (n, y0, y1) = rem_pio2(x).unwrap_or_else(|| rem_pio2_large(x));
    match n & 3 {
        0 => kernel_sin(y0, y1, 1),
        1 => kernel_cos(y0, y1),
        2 => -kernel_sin(y0, y1, 1),
        _ => -kernel_cos(y0, y1),
    }
}

/// Math.cos
pub fn cos(x: f64) -> f64 {
    let ix = hi(x) & 0x7fffffff;
    if ix <= 0x3fe921fb {
        return kernel_cos(x, 0.0);
    }
    if ix >= 0x7ff00000 {
        return x - x;
    }
    let (n, y0, y1) = rem_pio2(x).unwrap_or_else(|| rem_pio2_large(x));
    match n & 3 {
        0 => kernel_cos(y0, y1),
        1 => -kernel_sin(y0, y1, 1),
        2 => -kernel_cos(y0, y1),
        _ => kernel_sin(y0, y1, 1),
    }
}


const ATANHI: [f64; 4] = [4.63647609000806093515e-01, 7.85398163397448278999e-01, 9.82793723247329054082e-01, 1.57079632679489655800e+00];
const ATANLO: [f64; 4] = [2.26987774529616870924e-17, 3.06161699786838301793e-17, 1.39033110312309984516e-17, 6.12323399573676603587e-17];
const AT: [f64; 11] = [3.33333333333329318027e-01, -1.99999999998764832476e-01, 1.42857142725034663711e-01, -1.11111104054623557880e-01, 9.09088713343650656196e-02, -7.69187620504482999495e-02, 6.66107313738753120669e-02, -5.83357013379057348645e-02, 4.97687799461593236017e-02, -3.65315727442169155270e-02, 1.62858201153657823623e-02];

/// Math.atan (fdlibm s_atan.c as V8 builds it: the fused multiply-adds clang makes)
pub fn atan(x0: f64) -> f64 {
    let mut x = x0;
    let hx = hi(x);
    let ix = hx & 0x7fffffff;
    let id: i32;
    if ix >= 0x44100000 {
        if ix > 0x7ff00000 || (ix == 0x7ff00000 && lo(x) != 0) {
            return x + x;
        }
        return if hx > 0 { ATANHI[3] + ATANLO[3] } else { -ATANHI[3] - ATANLO[3] };
    }
    if ix < 0x3fdc0000 {
        if ix < 0x3e400000 {
            return x;
        }
        id = -1;
    } else {
        x = x.abs();
        if ix < 0x3ff30000 {
            if ix < 0x3fe60000 {
                id = 0;
                x = 2.0f64.mul_add(x, -1.0) / (2.0 + x);
            } else {
                id = 1;
                x = (x - 1.0) / (x + 1.0);
            }
        } else if ix < 0x40038000 {
            id = 2;
            x = (x - 1.5) / 1.5f64.mul_add(x, 1.0);
        } else {
            id = 3;
            x = -1.0 / x;
        }
    }
    let z = x * x;
    let w = z * z;
    let s1 = z * w.mul_add(w.mul_add(w.mul_add(w.mul_add(w.mul_add(AT[10], AT[8]), AT[6]), AT[4]), AT[2]), AT[0]);
    let s2 = w * w.mul_add(w.mul_add(w.mul_add(w.mul_add(AT[9], AT[7]), AT[5]), AT[3]), AT[1]);
    if id < 0 {
        return (-x).mul_add(s1 + s2, x);
    }
    let i = id as usize;
    let z = ATANHI[i] - (x.mul_add(s1 + s2, -ATANLO[i]) - x);
    if hx < 0 { -z } else { z }
}

/// Math.atan2 (fdlibm e_atan2.c): the same bits as Node 22 on 300,009 pairs (shots' ways, angles, tiny and huge ratios)
pub fn atan2(y: f64, x: f64) -> f64 {
    const TINY: f64 = 1.0e-300;
    const PI_O_4: f64 = 7.8539816339744827900e-01;
    const PI_O_2: f64 = 1.5707963267948965580e+00;
    const PI: f64 = 3.1415926535897931160e+00;
    const PI_LO: f64 = 1.2246467991473531772e-16;
    let (hx, lx) = (hi(x), lo(x));
    let ix = hx & 0x7fffffff;
    let (hy, ly) = (hi(y), lo(y));
    let iy = hy & 0x7fffffff;
    let nz = |l: u32| -> i32 { if l != 0 { 1 } else { 0 } };
    if (ix | nz(lx)) > 0x7ff00000 || (iy | nz(ly)) > 0x7ff00000 {
        return x + y;
    }
    if hx.wrapping_sub(0x3ff00000) == 0 && lx == 0 {
        return atan(y);
    }
    let mut m = ((hy >> 31) & 1) | ((hx >> 30) & 2);
    if iy == 0 && ly == 0 {
        return match m {
            0 | 1 => y,
            2 => PI + TINY,
            _ => -PI - TINY,
        };
    }
    if ix == 0 && lx == 0 {
        return if hy < 0 { -PI_O_2 - TINY } else { PI_O_2 + TINY };
    }
    if ix == 0x7ff00000 {
        if iy == 0x7ff00000 {
            return match m {
                0 => PI_O_4 + TINY,
                1 => -PI_O_4 - TINY,
                2 => 3.0 * PI_O_4 + TINY,
                _ => -3.0 * PI_O_4 - TINY,
            };
        }
        return match m {
            0 => 0.0,
            1 => -0.0,
            2 => PI + TINY,
            _ => -PI - TINY,
        };
    }
    if iy == 0x7ff00000 {
        return if hy < 0 { -PI_O_2 - TINY } else { PI_O_2 + TINY };
    }
    let k = (iy - ix) >> 20;
    let z = if k > 60 {
        m &= 1;
        PI_O_2 + 0.5 * PI_LO
    } else if hx < 0 && k < -60 {
        0.0
    } else {
        atan((y / x).abs())
    };
    match m {
        0 => z,
        1 => -z,
        2 => PI - (z - PI_LO),
        _ => (z - PI_LO) - PI,
    }
}

pub fn log(x: f64) -> f64 {
    const LN2_HI: f64 = 6.93147180369123816490e-01;
    const LN2_LO: f64 = 1.90821492927058770002e-10;
    const TWO54: f64 = 1.80143985094819840000e+16;
    const LG1: f64 = 6.666666666666735130e-01;
    const LG2: f64 = 3.999999999940941908e-01;
    const LG3: f64 = 2.857142874366239149e-01;
    const LG4: f64 = 2.222219843214978396e-01;
    const LG5: f64 = 1.818357216161805012e-01;
    const LG6: f64 = 1.531383769920937332e-01;
    const LG7: f64 = 1.479819860511658591e-01;
    let mut x = x;
    let mut hx = hi(x);
    let lx = lo(x);
    let mut k: i32 = 0;
    if hx < 0x00100000 {
        if ((hx & 0x7fffffff) as u32 | lx) == 0 {
            return f64::NEG_INFINITY;
        }
        if hx < 0 {
            return f64::NAN;
        }
        k -= 54;
        x *= TWO54;
        hx = hi(x);
    }
    if hx >= 0x7ff00000 {
        return x + x;
    }
    k += (hx >> 20) - 1023;
    hx &= 0x000fffff;
    let i = (hx + 0x95f64) & 0x100000;
    x = with_hi(x, hx | (i ^ 0x3ff00000));
    k += i >> 20;
    let f = x - 1.0;
    if (0x000fffff & (2 + hx)) < 3 {
        if f == 0.0 {
            if k == 0 {
                return 0.0;
            }
            let dk = k as f64;
            return dk.mul_add(LN2_HI, dk * LN2_LO);
        }
        let r = f * f * (-0.33333333333333333f64).mul_add(f, 0.5);
        if k == 0 {
            return f - r;
        }
        let dk = k as f64;
        return dk.mul_add(LN2_HI, -((-dk).mul_add(LN2_LO, r) - f));
    }
    let s = f / (2.0 + f);
    let dk = k as f64;
    let z = s * s;
    let mut i = hx - 0x6147a;
    let w = z * z;
    let j = 0x6b851 - hx;
    let t1 = w * w.mul_add(w.mul_add(LG6, LG4), LG2);
    let t2 = z * w.mul_add(w.mul_add(w.mul_add(LG7, LG5), LG3), LG1);
    i |= j;
    let r = t2 + t1;
    if i > 0 {
        let hfsq = 0.5 * f * f;
        if k == 0 {
            f - (-s).mul_add(hfsq + r, hfsq)
        } else {
            dk.mul_add(LN2_HI, -((hfsq - s.mul_add(hfsq + r, dk * LN2_LO)) - f))
        }
    } else if k == 0 {
        (-s).mul_add(f - r, f)
    } else {
        dk.mul_add(LN2_HI, -(s.mul_add(f - r, -(dk * LN2_LO)) - f))
    }
}

#[cfg(test)]
mod tests {
    /// (x, Math.cos(x), Math.sin(x), y, Math.log(y)) as Node 22 gives them, as bits
    const NODE: [(u64, u64, u64, u64, u64); 5] = [
        (0x400344b827011181, 0xbfe7c7d7a833bec1, 0x3fe5698496e20bda, 0x3fe3366f8ff7c384, 0xbfe0534ad42d606f),
        (0x4015f4cc466a7e26, 0x3fe66dd943f4336e, 0xbfe6d2f29b1f2f49, 0x3fe917c4e34c49af, 0xbfcf1fa3823b8d76),
        (0xc0213187e0000000, 0xbfe5a46e54410def, 0xbfe79246b1a52b86, 0x3ff3a65224d70155, 0x3fca4cef7fe4ee7a),
        (0xc00522d818000000, 0xbfec16cf38ee1cab, 0xbfdea8da5ce3c210, 0x3fd827d265a529e4, 0xbfef2e075c3a228e),
        (0x4015eb31f0000000, 0x3fe636cd8dd183ec, 0xbfe70889344f9e90, 0x3fe90ccb5bf7273a, 0xbfcf57ab5351d409),
    ];
    #[test]
    fn as_node() {
        for (x, c, s, y, l) in NODE {
            let (x, y) = (f64::from_bits(x), f64::from_bits(y));
            assert_eq!(super::cos(x).to_bits(), c, "cos {x}");
            assert_eq!(super::sin(x).to_bits(), s, "sin {x}");
            assert_eq!(super::log(y).to_bits(), l, "log {y}");
        }
        // (past 2^19 * pi/2, the large reduction: a Gold rush drop angle years into a room, and two huge ones)
        for (x, c, s) in [(0x41ec116f836fffffu64, 0xbfd81202454059bbu64, 0x3feda689df41238cu64), (0xdd24896544400000, 0xbfbe78c74d3fc749, 0xbfefc5c2853d881e), (0xf39b959366300000, 0xbfefeb2cba85399d, 0xbfb23e06577319d2)] {
            let x = f64::from_bits(x);
            assert_eq!(super::cos(x).to_bits(), c, "cos {x}");
            assert_eq!(super::sin(x).to_bits(), s, "sin {x}");
        }
        assert_eq!(super::cos(0.0), 1.0);
        assert_eq!(super::sin(0.0), 0.0);
        assert_eq!(super::log(1.0), 0.0);
    }
}

/// TB_TRIG_DUMP=<file> (tools/trig-dump.ts): every argument's cos and sin as the Node that wrote it has them
#[cfg(test)]
mod dump {
    #[test]
    fn trig_dump() {
        let Ok(path) = std::env::var("TB_TRIG_DUMP") else { return };
        let text = std::fs::read_to_string(path).expect("dump");
        let (mut n, mut bad) = (0, 0);
        for line in text.lines() {
            let v: Vec<u64> = line.split(' ').map(|h| u64::from_str_radix(h, 16).unwrap()).collect();
            let x = f64::from_bits(v[0]);
            n += 1;
            if super::cos(x).to_bits() != v[1] || super::sin(x).to_bits() != v[2] {
                if bad < 5 {
                    warn_line!("differs: {x:e} cos {:016x} want {:016x} sin {:016x} want {:016x}", super::cos(x).to_bits(), v[1], super::sin(x).to_bits(), v[2]);
                }
                bad += 1;
            }
        }
        warn_line!("trig dump: {} of {n} the same", n - bad);
        assert_eq!(bad, 0);
    }
}
