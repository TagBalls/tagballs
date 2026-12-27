//! JavaScript's numbers as the TypeScript bots compute them, to the bit (the Rust brain uses only these for anything
//! the TypeScript does with Math.*): V8's Math.hypot, Math.round, Math.sign, Math.max/min (NaN wins, -0 below +0),
//! Math.fround, `|0` and `>>>0`, Math.imul, typed-array reads past the end (NaN), and the transcendentals: sin, cos,
//! atan, atan2 and log from crate::jsmath, acos and exp here (V8's fdlibm, src/base/ieee754.cc, as clang builds it
//! for arm64: a multiply and an add written in one expression are one fused rounding, mul_add at exactly those
//! places, as jsmath.rs does). floor, ceil, abs, sqrt and trunc are Rust's own: IEEE gives the same bits.
#![allow(dead_code, clippy::excessive_precision, clippy::unreadable_literal)]

#[allow(unused_imports)]
pub use crate::jsmath::{atan, atan2, cos, log, sin};

/// V8's Math.hypot of two (src/builtins/math.tq MathHypot): the larger magnitude, the rest scaled by it and summed with
/// Kahan's compensation, the root times the larger (bot-rs hypot2)
#[inline]
pub fn hypot(a: f64, b: f64) -> f64 {
    let x = a.abs();
    let y = b.abs();
    if x == f64::INFINITY || y == f64::INFINITY {
        return f64::INFINITY;
    }
    if x.is_nan() || y.is_nan() {
        return f64::NAN;
    }
    let max = if x > y { x } else { y };
    if max == 0.0 {
        return 0.0;
    }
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
/// Math.hypot of three
pub fn hypot3(a: f64, b: f64, c: f64) -> f64 {
    let (x, y, z) = (a.abs(), b.abs(), c.abs());
    if x == f64::INFINITY || y == f64::INFINITY || z == f64::INFINITY {
        return f64::INFINITY;
    }
    if x.is_nan() || y.is_nan() || z.is_nan() {
        return f64::NAN;
    }
    let mut max = x;
    if y > max {
        max = y;
    }
    if z > max {
        max = z;
    }
    if max == 0.0 {
        return 0.0;
    }
    let mut sum = 0.0f64;
    let mut comp = 0.0f64;
    for v in [x, y, z] {
        let n = v / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}

/// Math.round: the nearest integer, halves up (toward +Infinity); -0.5 <= x < 0 gives -0
#[inline]
pub fn round(x: f64) -> f64 {
    if !x.is_finite() || x == 0.0 {
        return x;
    }
    let f = x.floor();
    let r = if x - f >= 0.5 { f + 1.0 } else { f };
    if r == 0.0 && x < 0.0 {
        -0.0
    } else {
        r
    }
}
/// Math.floor
#[inline]
pub fn floor(x: f64) -> f64 {
    x.floor()
}
/// Math.ceil
#[inline]
pub fn ceil(x: f64) -> f64 {
    x.ceil()
}
/// `x ** 2` (V8's pow returns x * x for an exponent of 2, as fdlibm's does)
#[inline]
pub fn pow2(x: f64) -> f64 {
    x * x
}
/// Math.sign (NaN stays NaN, -0 stays -0)
#[inline]
pub fn sign(x: f64) -> f64 {
    if x > 0.0 {
        1.0
    } else if x < 0.0 {
        -1.0
    } else {
        x
    }
}
/// Math.max of two: NaN if either is, +0 above -0
#[inline]
pub fn max(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() && b.is_sign_negative() { -0.0 } else { 0.0 };
    }
    if a > b {
        a
    } else {
        b
    }
}
/// Math.min of two: NaN if either is, -0 below +0
#[inline]
pub fn min(a: f64, b: f64) -> f64 {
    if a.is_nan() || b.is_nan() {
        return f64::NAN;
    }
    if a == 0.0 && b == 0.0 {
        return if a.is_sign_negative() || b.is_sign_negative() { -0.0 } else { 0.0 };
    }
    if a < b {
        a
    } else {
        b
    }
}
/// Math.max(...xs) (-Infinity for none)
pub fn maxn(xs: &[f64]) -> f64 {
    xs.iter().fold(f64::NEG_INFINITY, |m, &v| max(m, v))
}
/// Math.min(...xs) (Infinity for none)
pub fn minn(xs: &[f64]) -> f64 {
    xs.iter().fold(f64::INFINITY, |m, &v| min(m, v))
}
/// Math.fround: the nearest f32, as a Float32Array store does
#[inline]
pub fn f32r(x: f64) -> f64 {
    x as f32 as f64
}
/// ToInt32 (`x | 0`): truncated, modulo 2^32, NaN and the infinities 0
#[inline]
pub fn i32of(x: f64) -> i32 {
    if !x.is_finite() {
        return 0;
    }
    let t = x.trunc();
    if t.abs() < 2147483648.0 {
        return t as i32;
    }
    let m = t.rem_euclid(4294967296.0);
    m as u32 as i32
}
/// ToUint32 (`x >>> 0`)
#[inline]
pub fn u32of(x: f64) -> u32 {
    i32of(x) as u32
}
/// Math.imul
#[inline]
pub fn imul(a: f64, b: f64) -> i32 {
    i32of(a).wrapping_mul(i32of(b))
}
/// a Float32Array read: NaN outside (JavaScript's undefined, as arithmetic and compares see it)
#[inline]
pub fn at32(a: &[f32], i: i64) -> f64 {
    if i >= 0 && (i as usize) < a.len() {
        a[i as usize] as f64
    } else {
        f64::NAN
    }
}
/// a Float64Array (or number[]) read: NaN outside
#[inline]
pub fn at64(a: &[f64], i: i64) -> f64 {
    if i >= 0 && (i as usize) < a.len() {
        a[i as usize]
    } else {
        f64::NAN
    }
}
/// an Int32Array read: NaN outside
#[inline]
pub fn ati32(a: &[i32], i: i64) -> f64 {
    if i >= 0 && (i as usize) < a.len() {
        a[i as usize] as f64
    } else {
        f64::NAN
    }
}
/// JavaScript's `%` on numbers (fmod: the sign of the dividend; NaN for a zero divisor)
#[inline]
pub fn rem(a: f64, b: f64) -> f64 {
    a % b
}

fn hi(x: f64) -> i32 {
    (x.to_bits() >> 32) as i32
}
fn lo(x: f64) -> u32 {
    x.to_bits() as u32
}
fn with_lo(x: f64, l: u32) -> f64 {
    f64::from_bits((x.to_bits() & 0xffff_ffff_0000_0000) | l as u64)
}

/// Math.acos (V8 ieee754::acos, fdlibm e_acos.c, fused as clang builds it)
pub fn acos(x: f64) -> f64 {
    const PI: f64 = 3.14159265358979311600e+00;
    const PIO2_HI: f64 = 1.57079632679489655800e+00;
    const PIO2_LO: f64 = 6.12323399573676603587e-17;
    const PS0: f64 = 1.66666666666666657415e-01;
    const PS1: f64 = -3.25565818622400915405e-01;
    const PS2: f64 = 2.01212532134862925881e-01;
    const PS3: f64 = -4.00555345006794114027e-02;
    const PS4: f64 = 7.91534994289814532176e-04;
    const PS5: f64 = 3.47933107596021167570e-05;
    const QS1: f64 = -2.40339491173441421878e+00;
    const QS2: f64 = 2.02094576023350569471e+00;
    const QS3: f64 = -6.88283971605453293030e-01;
    const QS4: f64 = 7.70381505559019352791e-02;
    let hx = hi(x);
    let ix = hx & 0x7fffffff;
    let pq = |z: f64| -> f64 {
        let p = z * z.mul_add(z.mul_add(z.mul_add(z.mul_add(z.mul_add(PS5, PS4), PS3), PS2), PS1), PS0);
        let q = z.mul_add(z.mul_add(z.mul_add(z.mul_add(QS4, QS3), QS2), QS1), 1.0);
        p / q
    };
    if ix >= 0x3ff00000 {
        if ((ix - 0x3ff00000) as u32 | lo(x)) == 0 {
            if hx > 0 {
                return 0.0;
            }
            return 2.0f64.mul_add(PIO2_LO, PI);
        }
        return (x - x) / (x - x);
    }
    if ix < 0x3fe00000 {
        if ix <= 0x3c600000 {
            return PIO2_HI + PIO2_LO;
        }
        let z = x * x;
        let r = pq(z);
        PIO2_HI - (x - (-x).mul_add(r, PIO2_LO))
    } else if hx < 0 {
        let z = (1.0 + x) * 0.5;
        let r = pq(z);
        let s = z.sqrt();
        let w = r.mul_add(s, -PIO2_LO);
        (-2.0f64).mul_add(s + w, PI)
    } else {
        let z = (1.0 - x) * 0.5;
        let s = z.sqrt();
        let df = with_lo(s, 0);
        let c = (-df).mul_add(df, z) / (s + df);
        let r = pq(z);
        let w = r.mul_add(s, c);
        2.0 * (df + w)
    }
}

/// Math.exp (V8 ieee754::exp, FreeBSD msun e_exp.c, fused as clang builds it)
pub fn exp(x: f64) -> f64 {
    const HALF: [f64; 2] = [0.5, -0.5];
    const O_THRESHOLD: f64 = 7.09782712893383973096e+02;
    const U_THRESHOLD: f64 = -7.45133219101941108420e+02;
    const LN2HI: [f64; 2] = [6.93147180369123816490e-01, -6.93147180369123816490e-01];
    const LN2LO: [f64; 2] = [1.90821492927058770002e-10, -1.90821492927058770002e-10];
    const INVLN2: f64 = 1.44269504088896338700e+00;
    const P1: f64 = 1.66666666666666019037e-01;
    const P2: f64 = -2.77777777770155933842e-03;
    const P3: f64 = 6.61375632143793436117e-05;
    const P4: f64 = -1.65339022054652515390e-06;
    const P5: f64 = 4.13813679705723846039e-08;
    const TWOM1000: f64 = 9.33263618503218878990e-302;
    const TWO1023: f64 = 8.988465674311579539e307;
    let mut x = x;
    let mut hx = hi(x) as u32;
    let xsb = ((hx >> 31) & 1) as usize;
    hx &= 0x7fffffff;
    if hx >= 0x40862E42 {
        if hx >= 0x7ff00000 {
            if ((hx & 0xfffff) | lo(x)) != 0 {
                return x + x;
            }
            return if xsb == 0 { x } else { 0.0 };
        }
        if x > O_THRESHOLD {
            return f64::INFINITY;
        }
        if x < U_THRESHOLD {
            return 0.0;
        }
    }
    let mut hi_ = 0.0;
    let mut lo_ = 0.0;
    let k: i32;
    if hx > 0x3fd62e42 {
        if hx < 0x3FF0A2B2 {
            hi_ = x - LN2HI[xsb];
            lo_ = LN2LO[xsb];
            k = 1 - xsb as i32 - xsb as i32;
        } else {
            k = INVLN2.mul_add(x, HALF[xsb]) as i32;
            let t = k as f64;
            hi_ = (-t).mul_add(LN2HI[0], x);
            lo_ = t * LN2LO[0];
        }
        x = hi_ - lo_;
    } else if hx < 0x3e300000 {
        return 1.0 + x;
    } else {
        k = 0;
    }
    let t = x * x;
    let twopk = if k >= -1021 { f64::from_bits(((0x3ff00000 + (k << 20)) as u32 as u64) << 32) } else { f64::from_bits(((0x3ff00000 + ((k + 1000) << 20)) as u32 as u64) << 32) };
    let c = (-t).mul_add(t.mul_add(t.mul_add(t.mul_add(t.mul_add(P5, P4), P3), P2), P1), x);
    if k == 0 {
        return 1.0 - ((x * c) / (c - 2.0) - x);
    }
    let y = 1.0 - ((lo_ - (x * c) / (2.0 - c)) - hi_);
    if k >= -1021 {
        if k == 1024 {
            return y * 2.0 * TWO1023;
        }
        y * twopk
    } else {
        y * twopk * TWOM1000
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn js_basics() {
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert!(round(-0.4).is_sign_negative());
        assert_eq!(round(0.49999999999999994), 0.0);
        assert!(max(f64::NAN, 1.0).is_nan());
        assert!(min(0.0, -0.0).is_sign_negative());
        assert!(!max(0.0, -0.0).is_sign_negative());
        assert_eq!(i32of(4294967297.0), 1);
        assert_eq!(i32of(-1.5), -1);
        assert_eq!(i32of(2147483648.0), -2147483648);
        assert!(at32(&[1.0], 1).is_nan());
        assert_eq!(hypot(3.0, 4.0), 5.0);
    }
    /// values Node 22 (V8 12.4, arm64) gives, as bits (tools/brain-math-dump.ts writes more; brain_math in the diff
    /// command checks a whole dump)
    #[test]
    fn acos_exp_node() {
        let cases: [(fn(f64) -> f64, u64, u64); 4] = [
            (acos, 0.3f64.to_bits(), 0x3ff441f5ecbeef59),
            (acos, (-0.7f64).to_bits(), 0x4002c501446cd5f2),
            (acos, 0.9f64.to_bits(), 0x3fdcdd9f8f922e98),
            (exp, (-1.0f64 / 60.0).to_bits(), 0x3fef78992056d459),
        ];
        for (f, a, want) in cases {
            let got = f(f64::from_bits(a)).to_bits();
            assert_eq!(got, want, "arg {:e}: {:x} want {:x}", f64::from_bits(a), got, want);
        }
    }
}
