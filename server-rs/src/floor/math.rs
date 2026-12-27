// Ported from Box2D v3.2.0 (include/box2d/math_functions.h), MIT License, Copyright (c) 2022 Erin Catto; the notice in
// full is floor/LICENSE-box2d.txt.
//! Box2D's inline math, one function each, the same operations in the same order (math_functions.h line numbers
//! beside each). Rust never fuses a multiply and an add on its own (no `contract` flag on its float ops); `mul_add`,
//! `min`, `max`, `abs` and the std trig are not used anywhere in `floor/` (tests.rs `no_forbidden_float_calls`).

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct V2 {
    pub x: f32,
    pub y: f32,
}
#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Rot {
    pub c: f32,
    pub s: f32,
}
pub const ROT_IDENTITY: Rot = Rot { c: 1.0, s: 0.0 };
pub const V2_ZERO: V2 = V2 { x: 0.0, y: 0.0 };

#[inline(always)]
pub fn v2(x: f32, y: f32) -> V2 {
    V2 { x, y }
}
/// b2MinFloat, 75-78: `a < b ? a : b`
#[inline(always)]
pub fn min_f(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}
/// b2MaxFloat, 81-84: `a > b ? a : b`
#[inline(always)]
pub fn max_f(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
/// b2AbsFloat, 87-90: `a < 0 ? -a : a` (keeps -0's sign, unlike f32::abs)
#[inline(always)]
pub fn abs_f(a: f32) -> f32 {
    if a < 0.0 { -a } else { a }
}
/// b2Cross, 113-116
#[inline(always)]
pub fn cross(a: V2, b: V2) -> f32 {
    a.x * b.y - a.y * b.x
}
/// b2CrossSV, 125-128
#[inline(always)]
pub fn cross_sv(s: f32, v: V2) -> V2 {
    v2(-s * v.y, s * v.x)
}
/// b2Add, 143-146
#[inline(always)]
pub fn add(a: V2, b: V2) -> V2 {
    v2(a.x + b.x, a.y + b.y)
}
/// b2Sub
#[inline(always)]
pub fn sub(a: V2, b: V2) -> V2 {
    v2(a.x - b.x, a.y - b.y)
}
/// b2Neg
#[inline(always)]
pub fn neg(a: V2) -> V2 {
    v2(-a.x, -a.y)
}
/// b2MulSV, 174-177
#[inline(always)]
pub fn mul_sv(s: f32, v: V2) -> V2 {
    v2(s * v.x, s * v.y)
}
/// b2MulAdd, 180-183: a + s * b
#[inline(always)]
pub fn mul_add(a: V2, s: f32, b: V2) -> V2 {
    v2(a.x + s * b.x, a.y + s * b.y)
}
/// b2Dot
#[inline(always)]
pub fn dot(a: V2, b: V2) -> f32 {
    a.x * b.x + a.y * b.y
}
/// b2Length, 228-231 (sqrtf: IEEE correctly rounded, as f32::sqrt)
#[inline(always)]
pub fn length(v: V2) -> f32 {
    (v.x * v.x + v.y * v.y).sqrt()
}
/// b2LengthSquared, 304-307
#[inline(always)]
pub fn length_sq(v: V2) -> f32 {
    v.x * v.x + v.y * v.y
}
/// b2NormalizeRot, 279-285
#[inline(always)]
pub fn normalize_rot(q: Rot) -> Rot {
    let mag = (q.s * q.s + q.c * q.c).sqrt();
    let inv_mag = if mag > 0.0 { 1.0 / mag } else { 0.0 };
    Rot { c: q.c * inv_mag, s: q.s * inv_mag }
}
/// b2IntegrateRotation, 290-301
#[inline(always)]
pub fn integrate_rotation(q1: Rot, delta_angle: f32) -> Rot {
    let q2 = Rot { c: q1.c - delta_angle * q1.s, s: q1.s + delta_angle * q1.c };
    let mag = (q2.s * q2.s + q2.c * q2.c).sqrt();
    let inv_mag = if mag > 0.0 { 1.0 / mag } else { 0.0 };
    Rot { c: q2.c * inv_mag, s: q2.s * inv_mag }
}
/// b2MulRot, 405-415 (s first, then c, as written)
#[inline(always)]
pub fn mul_rot(q: Rot, r: Rot) -> Rot {
    let s = q.s * r.c + q.c * r.s;
    let c = q.c * r.c - q.s * r.s;
    Rot { c, s }
}
/// b2RotateVector, 460-463
#[inline(always)]
pub fn rotate_vector(q: Rot, v: V2) -> V2 {
    v2(q.c * v.x - q.s * v.y, q.s * v.x + q.c * v.y)
}
/// b2SubPos, 549-552 (single precision build: b2Pos is b2Vec2)
#[inline(always)]
pub fn sub_pos(a: V2, b: V2) -> V2 {
    v2(a.x - b.x, a.y - b.y)
}
/// b2OffsetPos, 555-558
#[inline(always)]
pub fn offset_pos(p: V2, d: V2) -> V2 {
    v2(p.x + d.x, p.y + d.y)
}
/// b2TransformWorldPoint, 567-572
#[inline(always)]
pub fn transform_world_point(p: V2, q: Rot, l: V2) -> V2 {
    let rx = q.c * l.x - q.s * l.y;
    let ry = q.s * l.x + q.c * l.y;
    v2(p.x + rx, p.y + ry)
}
/// b2IsValidFloat (math_functions.c 10-22)
#[inline(always)]
pub fn valid(a: f32) -> bool {
    !a.is_nan() && !a.is_infinite()
}

extern "C" {
    fn tb_musl_cosf(x: f32) -> f32;
    fn tb_musl_sinf(x: f32) -> f32;
    fn tb_musl_atan2f(y: f32, x: f32) -> f32;
}
/// tb2.c 84 rotOf
pub fn rot_of(a: f32) -> Rot {
    unsafe { Rot { c: tb_musl_cosf(a), s: tb_musl_sinf(a) } }
}
/// tb2.c 85 angleOf
pub fn angle_of(q: Rot) -> f32 {
    unsafe { tb_musl_atan2f(q.s, q.c) }
}
