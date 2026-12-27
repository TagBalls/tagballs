// Ported from Box2D v3.2.0 (src/geometry.c, src/distance.c, src/shape.c, src/physics_world.c), MIT License, Copyright
// (c) 2023 Erin Catto; the notice in full is floor/LICENSE-box2d.txt. The tb2.c parts are ours (native/box2d/tb2.c).
// Line numbers are this checkout's (the box's native/box2d/.cache/box2d).
//! Ray casts and overlap queries as tb2.c makes them (tb2.c 646-663: tb_world_raycast with rayFn, tb_world_query with
//! queryFn): b2World_CastRay and b2World_OverlapAABB over the three proxy trees (tree.rs) in Box2D's order, each
//! leaf's filter, the per-shape ray functions (circle, capsule, segment, polygon: a rounded polygon through b2CastShape
//! and its GJK distance), and the room's callback (tb2.rs tb_js_ray / tb_js_query) whose answer clips or ends the ray.
//!
//! The room's call sites (the callback is src/sim.rs's hooks, `Hooks::ray` / `Hooks::query`):
//! - egg.rs 1017 egg_ray, dungeon.rs 470, dodge.rs 217: closest hit (the callback returns the hit's fraction).
//! - sim.rs 512 hook_cast: the grapple; keeps the first strictly smaller fraction, so an exact tie is decided by the
//!   order in which shapes are called back.
//! - sim.rs 567 busy_at: tb_world_query over a box: any moving body (the callback returns false to stop).

use super::math::*;
use super::polygon::{normalize, Polygon};
use super::Geom;

thread_local! {
    /// planted fault 12's effective count (tests)
    pub static RAY_FAULT_HITS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// collision.h b2RayCastInput
#[derive(Clone, Copy, Debug)]
pub struct RayInput {
    pub origin: V2,
    pub translation: V2,
    pub max_fraction: f32,
}
/// collision.h b2CastOutput
#[derive(Clone, Copy, Debug, Default)]
pub struct CastOutput {
    pub normal: V2,
    pub point: V2,
    pub fraction: f32,
    pub iterations: i32,
    pub hit: bool,
}

/// math_functions.h 263-276 b2GetLengthAndNormalize
fn length_and_normalize(a: V2) -> (f32, V2) {
    let length_squared = a.x * a.x + a.y * a.y;
    if length_squared > 1000.0 * f32::MIN_POSITIVE {
        let length = length_squared.sqrt();
        let s = 1.0 / length;
        return (length, v2(s * a.x, s * a.y));
    }
    (0.0, V2_ZERO)
}
/// math_functions.h 472-478 b2TransformPoint (literal: no shortcut for an identity rotation)
pub(super) fn transform_point(p: V2, q: Rot, l: V2) -> V2 {
    v2((q.c * l.x - q.s * l.y) + p.x, (q.s * l.x + q.c * l.y) + p.y)
}
/// math_functions.h 481-486 b2InvTransformPoint
fn inv_transform_point(p: V2, q: Rot, l: V2) -> V2 {
    let vx = l.x - p.x;
    let vy = l.y - p.y;
    v2(q.c * vx + q.s * vy, -q.s * vx + q.c * vy)
}
/// math_functions.h 466-469 b2InvRotateVector
pub(super) fn inv_rotate_vector(q: Rot, v: V2) -> V2 {
    v2(q.c * v.x + q.s * v.y, -q.s * v.x + q.c * v.y)
}
/// math_functions.h 162-165 b2Lerp
pub(super) fn lerp(a: V2, b: V2, t: f32) -> V2 {
    v2((1.0 - t) * a.x + t * b.x, (1.0 - t) * a.y + t * b.y)
}
/// math_functions.h 186-189 b2MulSub
fn mul_sub(a: V2, s: f32, b: V2) -> V2 {
    v2(a.x - s * b.x, a.y - s * b.y)
}

/// geometry.c 557-631 b2CastRayCircle (`fault` 12: the hit fraction as fraction times the inverse length)
pub fn ray_circle(p: V2, radius: f32, input: &RayInput, fault: u32) -> CastOutput {
    let mut output = CastOutput::default();
    let s = sub(input.origin, p);
    let r = radius;
    let rr = r * r;
    let (length, d) = length_and_normalize(input.translation);
    if length == 0.0 {
        if length_sq(s) < rr {
            output.point = input.origin;
            output.hit = true;
        }
        return output;
    }
    let t = -dot(s, d);
    let c = mul_add(s, t, d);
    let cc = dot(c, c);
    if cc > rr {
        return output;
    }
    let h = (rr - cc).sqrt();
    let fraction = t - h;
    if fraction < 0.0 || input.max_fraction * length < fraction {
        if length_sq(s) < rr {
            output.point = input.origin;
            output.hit = true;
        }
        return output;
    }
    let hit_point = mul_add(s, fraction, d);
    output.fraction = fraction / length;
    if fault == 12 {
        let f = fraction * (1.0 / length);
        if f.to_bits() != output.fraction.to_bits() {
            RAY_FAULT_HITS.with(|c| c.set(c.get() + 1));
        }
        output.fraction = f;
    }
    output.normal = normalize(hit_point);
    output.point = mul_add(p, radius, output.normal);
    output.hit = true;
    output
}

/// geometry.c 633-767 b2CastRayCapsule
pub fn ray_capsule(v1: V2, v2_: V2, radius: f32, input: &RayInput, fault: u32) -> CastOutput {
    let mut output = CastOutput::default();
    let e = sub(v2_, v1);
    let (capsule_length, a) = length_and_normalize(e);
    if capsule_length < f32::EPSILON {
        return ray_circle(v1, radius, input, fault);
    }
    let p1 = input.origin;
    let d = input.translation;
    let q = sub(p1, v1);
    let qa = dot(q, a);
    let qp = mul_add(q, -qa, a);
    if dot(qp, qp) < radius * radius {
        if qa < 0.0 {
            return ray_circle(v1, radius, input, fault);
        }
        if qa > capsule_length {
            return ray_circle(v2_, radius, input, fault);
        }
        output.point = input.origin;
        output.hit = true;
        return output;
    }
    let mut n = v2(a.y, -a.x);
    let (ray_length, u) = length_and_normalize(d);
    let den = -a.x * u.y + u.x * a.y;
    if -f32::EPSILON < den && den < f32::EPSILON {
        return output;
    }
    let b1 = mul_sub(q, radius, n);
    let b2 = mul_add(q, radius, n);
    let inv_den = 1.0 / den;
    let s21 = (a.x * b1.y - b1.x * a.y) * inv_den;
    let s22 = (a.x * b2.y - b2.x * a.y) * inv_den;
    let s2;
    let b;
    if s21 < s22 {
        s2 = s21;
        b = b1;
    } else {
        s2 = s22;
        b = b2;
        n = neg(n);
    }
    if s2 < 0.0 || input.max_fraction * ray_length < s2 {
        return output;
    }
    let s1 = (-b.x * u.y + u.x * b.y) * inv_den;
    if s1 < 0.0 {
        ray_circle(v1, radius, input, fault)
    } else if capsule_length < s1 {
        ray_circle(v2_, radius, input, fault)
    } else {
        output.fraction = s2 / ray_length;
        output.point = add(lerp(v1, v2_, s1 / capsule_length), mul_sv(radius, n));
        output.normal = n;
        output.hit = true;
        output
    }
}

/// geometry.c 769-848 b2CastRaySegment (two-sided: the room has no chain shapes)
pub fn ray_segment(v1: V2, v2_: V2, input: &RayInput) -> CastOutput {
    let p1 = input.origin;
    let d = input.translation;
    let e = sub(v2_, v1);
    let mut output = CastOutput::default();
    let (length, e_unit) = length_and_normalize(e);
    if length == 0.0 {
        return output;
    }
    // b2RightPerp
    let mut normal = v2(e_unit.y, -e_unit.x);
    let numerator = dot(normal, sub(v1, p1));
    let denominator = dot(normal, d);
    if denominator == 0.0 {
        return output;
    }
    let t = numerator / denominator;
    if t < 0.0 || input.max_fraction < t {
        return output;
    }
    let p = mul_add(p1, t, d);
    let s = dot(sub(p, v1), e_unit);
    if s < 0.0 || length < s {
        return output;
    }
    if numerator > 0.0 {
        normal = neg(normal);
    }
    output.fraction = t;
    output.point = p;
    output.normal = normal;
    output.hit = true;
    output
}

/// geometry.c 850-941 b2CastRayPolygon
pub fn ray_polygon(poly: &Polygon, input: &RayInput, linear_slop: f32) -> CastOutput {
    if poly.radius == 0.0 {
        let base = poly.vertices[0];
        let p1 = sub(input.origin, base);
        let d = input.translation;
        let mut lower = 0.0f32;
        let mut upper = input.max_fraction;
        let mut index: i32 = -1;
        let mut output = CastOutput::default();
        for edge in 0..poly.count {
            let vertex = sub(poly.vertices[edge], base);
            let numerator = dot(poly.normals[edge], sub(vertex, p1));
            let denominator = dot(poly.normals[edge], d);
            if denominator == 0.0 {
                if numerator < 0.0 {
                    return output;
                }
            } else if denominator < 0.0 && numerator < lower * denominator {
                lower = numerator / denominator;
                index = edge as i32;
            } else if denominator > 0.0 && numerator < upper * denominator {
                upper = numerator / denominator;
            }
            if upper < lower {
                return output;
            }
        }
        if index >= 0 {
            output.fraction = lower;
            output.normal = poly.normals[index as usize];
            output.point = mul_add(input.origin, lower, d);
            output.hit = true;
        } else {
            output.point = input.origin;
            output.hit = true;
        }
        return output;
    }
    // 933-940: a shape cast of the ray's origin as a point against the rounded polygon
    let a = Proxy { points: poly.vertices, count: poly.count, radius: poly.radius };
    let mut pb = [V2_ZERO; 8];
    pb[0] = input.origin;
    let b = Proxy { points: pb, count: 1, radius: 0.0 };
    cast_shape(&a, &b, input.translation, input.max_fraction, linear_slop)
}

// ------------------------------------------------------------------ distance.c: GJK and the shape cast

/// collision.h b2ShapeProxy (b2MakeProxy, distance.c 108-119)
#[derive(Clone, Copy)]
pub(super) struct Proxy {
    pub(super) points: [V2; 8],
    pub(super) count: usize,
    pub(super) radius: f32,
}
/// collision.h b2SimplexVertex
#[derive(Clone, Copy, Default)]
struct SVertex {
    w_a: V2,
    w_b: V2,
    w: V2,
    a: f32,
    index_a: i32,
    index_b: i32,
}
/// collision.h b2Simplex (v1, v2, v3 as an array)
#[derive(Clone, Copy, Default)]
struct Simplex {
    v: [SVertex; 3],
    count: usize,
}
/// collision.h b2SimplexCache
#[derive(Clone, Copy, Default)]
pub(super) struct Cache {
    pub(super) count: usize,
    pub(super) index_a: [u8; 3],
    pub(super) index_b: [u8; 3],
}
/// 138-146 b2Weight2, b2Weight3
fn weight2(a1: f32, w1: V2, a2: f32, w2: V2) -> V2 {
    v2(a1 * w1.x + a2 * w2.x, a1 * w1.y + a2 * w2.y)
}
fn weight3(a1: f32, w1: V2, a2: f32, w2: V2, a3: f32, w3: V2) -> V2 {
    v2(a1 * w1.x + a2 * w2.x + a3 * w3.x, a1 * w1.y + a2 * w2.y + a3 * w3.y)
}
/// 148-166 b2FindSupport
pub(super) fn find_support(p: &Proxy, d: V2) -> i32 {
    let mut best_index = 0;
    let mut best_value = dot(p.points[0], d);
    for i in 1..p.count {
        let value = dot(p.points[i], d);
        if value > best_value {
            best_index = i as i32;
            best_value = value;
        }
    }
    best_index
}
/// 168-204 b2MakeSimplexFromCache
fn simplex_from_cache(cache: &Cache, a: &Proxy, b: &Proxy) -> Simplex {
    let mut s = Simplex { count: cache.count, ..Default::default() };
    for i in 0..s.count {
        let v = &mut s.v[i];
        v.index_a = cache.index_a[i] as i32;
        v.index_b = cache.index_b[i] as i32;
        v.w_a = a.points[v.index_a as usize];
        v.w_b = b.points[v.index_b as usize];
        v.w = sub(v.w_a, v.w_b);
        v.a = -1.0;
    }
    if s.count == 0 {
        let v = &mut s.v[0];
        v.index_a = 0;
        v.index_b = 0;
        v.w_a = a.points[0];
        v.w_b = b.points[0];
        v.w = sub(v.w_a, v.w_b);
        v.a = 1.0;
        s.count = 1;
    }
    s
}
/// 206-218 b2MakeSimplexCache
fn make_cache(s: &Simplex) -> Cache {
    let mut c = Cache { count: s.count, ..Default::default() };
    for i in 0..s.count {
        c.index_a[i] = s.v[i].index_a as u8;
        c.index_b[i] = s.v[i].index_b as u8;
    }
    c
}
/// 220-272 b2ComputeWitnessPoints
fn witness_points(s: &Simplex) -> (V2, V2) {
    let v = &s.v;
    match s.count {
        1 => (v[0].w_a, v[0].w_b),
        2 => (weight2(v[0].a, v[0].w_a, v[1].a, v[1].w_a), weight2(v[0].a, v[0].w_b, v[1].a, v[1].w_b)),
        3 => {
            let a = weight3(v[0].a, v[0].w_a, v[1].a, v[1].w_a, v[2].a, v[2].w_a);
            (a, a)
        }
        _ => (V2_ZERO, V2_ZERO),
    }
}
/// 274-307 b2SolveSimplex2
fn solve2(s: &mut Simplex) -> V2 {
    let w1 = s.v[0].w;
    let w2 = s.v[1].w;
    let e12 = sub(w2, w1);
    let d12_2 = -dot(w1, e12);
    if d12_2 <= 0.0 {
        s.v[0].a = 1.0;
        s.count = 1;
        return neg(w1);
    }
    let d12_1 = dot(w2, e12);
    if d12_1 <= 0.0 {
        s.v[1].a = 1.0;
        s.count = 1;
        s.v[0] = s.v[1];
        return neg(w2);
    }
    let inv_d12 = 1.0 / (d12_1 + d12_2);
    s.v[0].a = d12_1 * inv_d12;
    s.v[1].a = d12_2 * inv_d12;
    s.count = 2;
    cross_sv(cross(add(w1, w2), e12), e12)
}
/// 309-422 b2SolveSimplex3
fn solve3(s: &mut Simplex) -> V2 {
    let w1 = s.v[0].w;
    let w2 = s.v[1].w;
    let w3 = s.v[2].w;
    let e12 = sub(w2, w1);
    let w1e12 = dot(w1, e12);
    let w2e12 = dot(w2, e12);
    let d12_1 = w2e12;
    let d12_2 = -w1e12;
    let e13 = sub(w3, w1);
    let w1e13 = dot(w1, e13);
    let w3e13 = dot(w3, e13);
    let d13_1 = w3e13;
    let d13_2 = -w1e13;
    let e23 = sub(w3, w2);
    let w2e23 = dot(w2, e23);
    let w3e23 = dot(w3, e23);
    let d23_1 = w3e23;
    let d23_2 = -w2e23;
    let n123 = cross(e12, e13);
    let d123_1 = n123 * cross(w2, w3);
    let d123_2 = n123 * cross(w3, w1);
    let d123_3 = n123 * cross(w1, w2);
    if d12_2 <= 0.0 && d13_2 <= 0.0 {
        s.v[0].a = 1.0;
        s.count = 1;
        return neg(w1);
    }
    if d12_1 > 0.0 && d12_2 > 0.0 && d123_3 <= 0.0 {
        let inv = 1.0 / (d12_1 + d12_2);
        s.v[0].a = d12_1 * inv;
        s.v[1].a = d12_2 * inv;
        s.count = 2;
        return cross_sv(cross(add(w1, w2), e12), e12);
    }
    if d13_1 > 0.0 && d13_2 > 0.0 && d123_2 <= 0.0 {
        let inv = 1.0 / (d13_1 + d13_2);
        s.v[0].a = d13_1 * inv;
        s.v[2].a = d13_2 * inv;
        s.count = 2;
        s.v[1] = s.v[2];
        return cross_sv(cross(add(w1, w3), e13), e13);
    }
    if d12_1 <= 0.0 && d23_2 <= 0.0 {
        s.v[1].a = 1.0;
        s.count = 1;
        s.v[0] = s.v[1];
        return neg(w2);
    }
    if d13_1 <= 0.0 && d23_1 <= 0.0 {
        s.v[2].a = 1.0;
        s.count = 1;
        s.v[0] = s.v[2];
        return neg(w3);
    }
    if d23_1 > 0.0 && d23_2 > 0.0 && d123_1 <= 0.0 {
        let inv = 1.0 / (d23_1 + d23_2);
        s.v[1].a = d23_1 * inv;
        s.v[2].a = d23_2 * inv;
        s.count = 2;
        s.v[0] = s.v[2];
        return cross_sv(cross(add(w2, w3), e23), e23);
    }
    let inv = 1.0 / (d123_1 + d123_2 + d123_3);
    s.v[0].a = d123_1 * inv;
    s.v[1].a = d123_2 * inv;
    s.v[2].a = d123_3 * inv;
    s.count = 3;
    V2_ZERO
}
/// b2DistanceOutput (the fields the cast reads)
pub(super) struct DistOut {
    pub(super) point_a: V2,
    pub(super) point_b: V2,
    pub(super) normal: V2,
    pub(super) distance: f32,
}
/// 424-612 b2ComputeShapeDistance (useRadii false, as b2CastShape calls it); B moved by (p, q) into A's frame
pub(super) fn shape_distance(a: &Proxy, b: &Proxy, p: V2, q: Rot, cache: &mut Cache) -> DistOut {
    let mut out = DistOut { point_a: V2_ZERO, point_b: V2_ZERO, normal: V2_ZERO, distance: 0.0 };
    let mut lb = Proxy { points: [V2_ZERO; 8], count: b.count, radius: b.radius };
    for i in 0..lb.count {
        lb.points[i] = transform_point(p, q, b.points[i]);
    }
    let mut simplex = simplex_from_cache(cache, a, &lb);
    let mut non_unit_normal = V2_ZERO;
    let mut save_a = [0i32; 3];
    let mut save_b = [0i32; 3];
    let max_iterations = 20;
    let mut iteration = 0;
    while iteration < max_iterations {
        let save_count = simplex.count;
        for i in 0..save_count {
            save_a[i] = simplex.v[i].index_a;
            save_b[i] = simplex.v[i].index_b;
        }
        let d = match simplex.count {
            1 => neg(simplex.v[0].w),
            2 => solve2(&mut simplex),
            3 => solve3(&mut simplex),
            _ => V2_ZERO,
        };
        if simplex.count == 3 {
            *cache = make_cache(&simplex);
            let (pa, pb) = witness_points(&simplex);
            out.distance = 0.0;
            out.point_a = pa;
            out.point_b = pb;
            return out;
        }
        if dot(d, d) < 1000.0 * f32::MIN_POSITIVE {
            *cache = make_cache(&simplex);
            let (pa, pb) = witness_points(&simplex);
            out.distance = 0.0;
            out.point_a = pa;
            out.point_b = pb;
            return out;
        }
        non_unit_normal = d;
        let k = simplex.count;
        let ia = find_support(a, d);
        let ib = find_support(&lb, neg(d));
        let v = &mut simplex.v[k];
        v.index_a = ia;
        v.w_a = a.points[ia as usize];
        v.index_b = ib;
        v.w_b = lb.points[ib as usize];
        v.w = sub(v.w_a, v.w_b);
        iteration += 1;
        let mut duplicate = false;
        for i in 0..save_count {
            if v.index_a == save_a[i] && v.index_b == save_b[i] {
                duplicate = true;
                break;
            }
        }
        if duplicate {
            break;
        }
        simplex.count += 1;
    }
    let normal = normalize(non_unit_normal);
    let (pa, pb) = witness_points(&simplex);
    out.normal = normal;
    // b2Distance: d = b - a
    let dx = pb.x - pa.x;
    let dy = pb.y - pa.y;
    out.distance = (dx * dx + dy * dy).sqrt();
    out.point_a = pa;
    out.point_b = pb;
    *cache = make_cache(&simplex);
    out
}
/// 614-709 b2CastShape (canEncroach false, the identity transform: b2CastRayPolygon's call)
fn cast_shape(a: &Proxy, b: &Proxy, delta2: V2, max_fraction: f32, linear_slop: f32) -> CastOutput {
    let total_radius = a.radius + b.radius;
    let target = max_f(linear_slop, total_radius - linear_slop);
    let tolerance = 0.25 * linear_slop;
    let mut cache = Cache::default();
    let mut fraction = 0.0f32;
    let q = Rot { c: 1.0, s: 0.0 };
    let mut p = V2_ZERO;
    let mut output = CastOutput::default();
    let max_iterations = 20;
    for iteration in 0..max_iterations {
        output.iterations += 1;
        let d = shape_distance(a, b, p, q, &mut cache);
        if d.distance < target + tolerance {
            if iteration == 0 {
                output.hit = true;
                let c1 = mul_add(d.point_a, a.radius, d.normal);
                let c2 = mul_add(d.point_b, -b.radius, d.normal);
                output.point = lerp(c1, c2, 0.5);
                return output;
            }
            output.fraction = fraction;
            output.point = mul_add(d.point_a, a.radius, d.normal);
            output.normal = d.normal;
            output.hit = true;
            return output;
        }
        let denominator = dot(delta2, d.normal);
        if denominator >= 0.0 {
            return output;
        }
        fraction += (target - d.distance) / denominator;
        if fraction >= max_fraction {
            return output;
        }
        // transform.p = b2MulAdd(input->transform.p (zero), fraction, delta2)
        p = mul_add(V2_ZERO, fraction, delta2);
    }
    output
}

/// shape.c 993-1026 b2RayCastShape: the ray into the shape's frame, the hit back out
pub fn ray_shape(g: &Geom, input: &RayInput, p: V2, q: Rot, linear_slop: f32, fault: u32) -> CastOutput {
    let local = RayInput { origin: inv_transform_point(p, q, input.origin), translation: inv_rotate_vector(q, input.translation), max_fraction: input.max_fraction };
    let mut output = match g {
        Geom::Capsule { c1, c2, r } => ray_capsule(*c1, *c2, *r, &local, fault),
        Geom::Circle { c, r } => ray_circle(*c, *r, &local, fault),
        Geom::Polygon(poly) => ray_polygon(poly, &local, linear_slop),
        Geom::Segment { p1, p2 } => ray_segment(*p1, *p2, &local),
    };
    output.point = transform_point(p, q, output.point);
    output.normal = rotate_vector(q, output.normal);
    output
}

// ------------------------------------------------------------------ the world's calls

/// shape.h 128-131 b2ShouldQueryCollide (tb2.c's filter: (uint64_t)(uint32_t) of the room's ints; the low 32 bits
/// decide every and)
fn should_query(cat: u32, mask: u32, q_cat: u32, q_mask: u32) -> bool {
    cat & q_mask != 0 && mask & q_cat != 0
}
/// the shape handle of world `w`'s shape id, by id (-1 none): the world's own id table (contact.rs Contacts.shape_of,
/// kept at each shape's create and destroy), not a scan of every world's shapes (a cost that grew with the rooms in
/// one process)
pub(super) fn handles_by_id(fl: &super::Floor, w: i32) -> Vec<i32> {
    fl.worlds[w as usize].as_ref().map_or_else(Vec::new, |wd| wd.c.shape_of.clone())
}
/// tb2.c 651-654 tb_world_raycast: physics_world.c 2618-2700 b2World_CastRay with 2575-2610 RayCastCallback
pub fn world_raycast(fl: &super::Floor, w: i32, x: f32, y: f32, dx: f32, dy: f32, cat: i32, mask: i32) {
    let (q_cat, q_mask) = (cat as u32, mask as u32);
    let origin = v2(x, y);
    let translation = v2(dx, dy);
    let world = fl.worlds[w as usize].as_ref().unwrap();
    let by_id = handles_by_id(fl, w);
    let slop = fl.linear_slop();
    let fault = fl.fault;
    // b2RayCastInput input = { b2ToVec2(origin), translation, 1 }; the context's fraction 1
    let mut max_fraction = 1.0f32;
    let mut ctx_fraction = 1.0f32;
    for i in 0..3 {
        let tree = &world.trees[i];
        tree.cast_ray((origin.x, origin.y), (translation.x, translation.y), max_fraction, q_mask as u64, &mut |sub_max: f32, _pid: i32, user: u64| -> f32 {
            let h = by_id[user as usize];
            let s = fl.shapes.get(h).unwrap();
            if !should_query(s.cat, s.mask, q_cat, q_mask) {
                return sub_max;
            }
            let b = fl.bodies.get(s.body).unwrap();
            // b2ToRelativeTransform(bodyTransform, origin); the local input's origin is zero
            let tp = sub(b.p, origin);
            let input = RayInput { origin: V2_ZERO, translation, max_fraction: sub_max };
            let out = ray_shape(&s.geom, &input, tp, b.q, slop, fault);
            if out.hit {
                let point = offset_pos(origin, out.point);
                let fraction = crate::tb2::tb_js_ray(h, point.x, point.y, out.normal.x, out.normal.y, out.fraction);
                if 0.0 <= fraction && fraction <= 1.0 {
                    ctx_fraction = fraction;
                }
                return fraction;
            }
            sub_max
        });
        if ctx_fraction == 0.0 {
            break;
        }
        max_fraction = ctx_fraction;
    }
}
/// tb2.c 659-663 tb_world_query: physics_world.c 2410-2455 b2World_OverlapAABB with 2393-2408 TreeQueryCallback (a
/// false answer ends that tree's traversal only; the next tree is still queried)
pub fn world_query(fl: &super::Floor, w: i32, x0: f32, y0: f32, x1: f32, y1: f32, cat: i32, mask: i32) {
    let (q_cat, q_mask) = (cat as u32, mask as u32);
    let world = fl.worlds[w as usize].as_ref().unwrap();
    let by_id = handles_by_id(fl, w);
    // b2OffsetAABB(aabb, origin 0): single precision, the box as given
    let bx = super::contact::Aabb { lx: x0, ly: y0, ux: x1, uy: y1 };
    for i in 0..3 {
        world.trees[i].overlap_aabb(&bx, q_mask as u64, &mut |_pid: i32, user: u64| -> bool {
            let h = by_id[user as usize];
            let s = fl.shapes.get(h).unwrap();
            if !should_query(s.cat, s.mask, q_cat, q_mask) {
                return true;
            }
            crate::tb2::tb_js_query(h) != 0
        });
    }
}
