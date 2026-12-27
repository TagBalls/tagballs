// Ported from Box2D v3.2.0 as patched for TagBalls (src/distance.c, src/shape.c), MIT License, Copyright (c) 2023 Erin
// Catto; the notice in full is floor/LICENSE-box2d.txt. Line numbers are this checkout's (the box's patched copy).
//! Time of impact: b2ComputeTimeOfImpact with its separation function and root finder, the sweep transform, and the
//! shape proxies it is given (b2MakeProxy, b2MakeShapeDistanceProxy). The GJK distance and its simplex cache are
//! ray.rs's (b2ComputeShapeDistance, distance.c 424-612), shared with the shape cast.

use super::math::*;
use super::polygon::normalize;
use super::ray::{find_support, inv_rotate_vector, lerp, shape_distance, transform_point, Cache, Proxy};
use super::Geom;

/// collision.h b2Sweep
#[derive(Clone, Copy, Debug, Default)]
pub struct Sweep {
    pub local_center: V2,
    pub c1: V2,
    pub c2: V2,
    pub q1: Rot,
    pub q2: Rot,
}
/// collision.h b2TOIOutput (the state is not read by the solver)
#[derive(Clone, Copy, Debug, Default)]
pub struct ToiOut {
    pub point: V2,
    pub normal: V2,
    pub fraction: f32,
}

/// distance.c 14-31 b2GetSweepTransform
pub fn sweep_transform(sweep: &Sweep, time: f32) -> (V2, Rot) {
    let p = add(mul_sv(1.0 - time, sweep.c1), mul_sv(time, sweep.c2));
    let q = Rot { c: (1.0 - time) * sweep.q1.c + time * sweep.q2.c, s: (1.0 - time) * sweep.q1.s + time * sweep.q2.s };
    let q = normalize_rot(q);
    let p = sub(p, rotate_vector(q, sweep.local_center));
    (p, q)
}
/// distance.c 108-119 b2MakeProxy
pub fn make_proxy(points: &[V2], radius: f32) -> Proxy {
    let count = if points.len() < 8 { points.len() } else { 8 };
    let mut proxy = Proxy { points: [V2_ZERO; 8], count, radius };
    proxy.points[..count].copy_from_slice(&points[..count]);
    proxy
}
/// shape.c 1153-1173 b2MakeShapeDistanceProxy (no chain segments in the room)
pub fn shape_proxy(g: &Geom) -> Proxy {
    match *g {
        Geom::Capsule { c1, c2, r } => make_proxy(&[c1, c2], r),
        Geom::Circle { c, r } => make_proxy(&[c], r),
        Geom::Polygon(ref p) => make_proxy(&p.vertices[..p.count], p.radius),
        Geom::Segment { p1, p2 } => make_proxy(&[p1, p2], 0.0),
    }
}
/// shape.c 802-818 b2GetShapeCentroid
pub fn shape_centroid(g: &Geom) -> V2 {
    match *g {
        Geom::Capsule { c1, c2, .. } => lerp(c1, c2, 0.5),
        Geom::Circle { c, .. } => c,
        Geom::Polygon(ref p) => p.centroid,
        Geom::Segment { p1, p2 } => lerp(p1, p2, 0.5),
    }
}
/// shape.c 923-990 b2ComputeShapeExtent, its minExtent (the only field the continuous fallback reads)
pub fn shape_min_extent(g: &Geom, huge: f32) -> f32 {
    match *g {
        Geom::Capsule { r, .. } => r,
        Geom::Circle { r, .. } => r,
        Geom::Polygon(ref poly) => {
            let mut min_extent = huge;
            for i in 0..poly.count {
                let v = poly.vertices[i];
                let plane_offset = dot(poly.normals[i], sub(v, poly.centroid));
                min_extent = min_f(min_extent, plane_offset);
            }
            min_extent + poly.radius
        }
        Geom::Segment { .. } => 0.0,
    }
}

/// distance.c 937-951 b2SeparationType, b2SeparationFunction
#[derive(Clone, Copy, PartialEq)]
enum SepType {
    Points,
    FaceA,
    FaceB,
}
struct SepFn<'a> {
    proxy_a: &'a Proxy,
    proxy_b: &'a Proxy,
    sweep_a: Sweep,
    sweep_b: Sweep,
    local_point: V2,
    axis: V2,
    ty: SepType,
}

/// distance.c 953-1027 b2MakeSeparationFunction
fn make_sep<'a>(cache: &Cache, proxy_a: &'a Proxy, sweep_a: &Sweep, proxy_b: &'a Proxy, sweep_b: &Sweep, t1: f32) -> SepFn<'a> {
    let mut f = SepFn { proxy_a, proxy_b, sweep_a: *sweep_a, sweep_b: *sweep_b, local_point: V2_ZERO, axis: V2_ZERO, ty: SepType::Points };
    let count = cache.count;
    let (xa_p, xa_q) = sweep_transform(sweep_a, t1);
    let (xb_p, xb_q) = sweep_transform(sweep_b, t1);
    if count == 1 {
        f.ty = SepType::Points;
        let local_point_a = proxy_a.points[cache.index_a[0] as usize];
        let local_point_b = proxy_b.points[cache.index_b[0] as usize];
        let point_a = transform_point(xa_p, xa_q, local_point_a);
        let point_b = transform_point(xb_p, xb_q, local_point_b);
        f.axis = normalize(sub(point_b, point_a));
        f.local_point = V2_ZERO;
        return f;
    }
    if cache.index_a[0] == cache.index_a[1] {
        // two points on B and one on A
        f.ty = SepType::FaceB;
        let local_point_b1 = proxy_b.points[cache.index_b[0] as usize];
        let local_point_b2 = proxy_b.points[cache.index_b[1] as usize];
        f.axis = cross_vs(sub(local_point_b2, local_point_b1), 1.0);
        f.axis = normalize(f.axis);
        let normal = rotate_vector(xb_q, f.axis);
        f.local_point = v2(0.5 * (local_point_b1.x + local_point_b2.x), 0.5 * (local_point_b1.y + local_point_b2.y));
        let point_b = transform_point(xb_p, xb_q, f.local_point);
        let local_point_a = proxy_a.points[cache.index_a[0] as usize];
        let point_a = transform_point(xa_p, xa_q, local_point_a);
        let s = dot(sub(point_a, point_b), normal);
        if s < 0.0 {
            f.axis = neg(f.axis);
        }
        return f;
    }
    // two points on A and one or two points on B
    f.ty = SepType::FaceA;
    let local_point_a1 = proxy_a.points[cache.index_a[0] as usize];
    let local_point_a2 = proxy_a.points[cache.index_a[1] as usize];
    f.axis = cross_vs(sub(local_point_a2, local_point_a1), 1.0);
    f.axis = normalize(f.axis);
    let normal = rotate_vector(xa_q, f.axis);
    f.local_point = v2(0.5 * (local_point_a1.x + local_point_a2.x), 0.5 * (local_point_a1.y + local_point_a2.y));
    let point_a = transform_point(xa_p, xa_q, f.local_point);
    let local_point_b = proxy_b.points[cache.index_b[0] as usize];
    let point_b = transform_point(xb_p, xb_q, local_point_b);
    let s = dot(sub(point_b, point_a), normal);
    if s < 0.0 {
        f.axis = neg(f.axis);
    }
    f
}
/// math_functions.h 119-122 b2CrossVS
fn cross_vs(v: V2, s: f32) -> V2 {
    v2(s * v.y, -s * v.x)
}

/// distance.c 1029-1094 b2FindMinSeparation: (separation, indexA, indexB)
fn find_min_separation(f: &SepFn, t: f32) -> (f32, i32, i32) {
    let (xa_p, xa_q) = sweep_transform(&f.sweep_a, t);
    let (xb_p, xb_q) = sweep_transform(&f.sweep_b, t);
    match f.ty {
        SepType::Points => {
            let axis_a = inv_rotate_vector(xa_q, f.axis);
            let axis_b = inv_rotate_vector(xb_q, neg(f.axis));
            let index_a = find_support(f.proxy_a, axis_a);
            let index_b = find_support(f.proxy_b, axis_b);
            let local_point_a = f.proxy_a.points[index_a as usize];
            let local_point_b = f.proxy_b.points[index_b as usize];
            let point_a = transform_point(xa_p, xa_q, local_point_a);
            let point_b = transform_point(xb_p, xb_q, local_point_b);
            (dot(sub(point_b, point_a), f.axis), index_a, index_b)
        }
        SepType::FaceA => {
            let normal = rotate_vector(xa_q, f.axis);
            let point_a = transform_point(xa_p, xa_q, f.local_point);
            let axis_b = inv_rotate_vector(xb_q, neg(normal));
            let index_b = find_support(f.proxy_b, axis_b);
            let local_point_b = f.proxy_b.points[index_b as usize];
            let point_b = transform_point(xb_p, xb_q, local_point_b);
            (dot(sub(point_b, point_a), normal), -1, index_b)
        }
        SepType::FaceB => {
            let normal = rotate_vector(xb_q, f.axis);
            let point_b = transform_point(xb_p, xb_q, f.local_point);
            let axis_a = inv_rotate_vector(xa_q, neg(normal));
            let index_a = find_support(f.proxy_a, axis_a);
            let local_point_a = f.proxy_a.points[index_a as usize];
            let point_a = transform_point(xa_p, xa_q, local_point_a);
            (dot(sub(point_a, point_b), normal), index_a, -1)
        }
    }
}
/// distance.c 1097-1143 b2EvaluateSeparation
fn evaluate_separation(f: &SepFn, index_a: i32, index_b: i32, t: f32) -> f32 {
    let (xa_p, xa_q) = sweep_transform(&f.sweep_a, t);
    let (xb_p, xb_q) = sweep_transform(&f.sweep_b, t);
    match f.ty {
        SepType::Points => {
            let local_point_a = f.proxy_a.points[index_a as usize];
            let local_point_b = f.proxy_b.points[index_b as usize];
            let point_a = transform_point(xa_p, xa_q, local_point_a);
            let point_b = transform_point(xb_p, xb_q, local_point_b);
            dot(sub(point_b, point_a), f.axis)
        }
        SepType::FaceA => {
            let normal = rotate_vector(xa_q, f.axis);
            let point_a = transform_point(xa_p, xa_q, f.local_point);
            let local_point_b = f.proxy_b.points[index_b as usize];
            let point_b = transform_point(xb_p, xb_q, local_point_b);
            dot(sub(point_b, point_a), normal)
        }
        SepType::FaceB => {
            let normal = rotate_vector(xb_q, f.axis);
            let point_b = transform_point(xb_p, xb_q, f.local_point);
            let local_point_a = f.proxy_a.points[index_a as usize];
            let point_a = transform_point(xa_p, xa_q, local_point_a);
            dot(sub(point_a, point_b), normal)
        }
    }
}

/// math_functions.h 503-509 b2InvMulTransforms (with 419-429 b2InvMulRot)
fn inv_mul_transforms(ap: V2, aq: Rot, bp: V2, bq: Rot) -> (V2, Rot) {
    let q = Rot { s: aq.c * bq.s - aq.s * bq.c, c: aq.c * bq.c + aq.s * bq.s };
    let p = inv_rotate_vector(aq, sub(bp, ap));
    (p, q)
}

/// the planted faults' reach (tests only, this thread): [0] values compared against target where the tolerances 0.1 and
/// 0.25 of the slop decide differently (fault 22's band: 0.1 slop <= |x - target| < 0.25 slop); [1] separation functions
/// made after the first distance query (fault 26's line runs); [2] of them, the cache before that query differing from
/// the cache after it (count or indices: fault 26 changes the function); [3] root finder iterations
#[cfg(test)]
pub fn probe() -> [u64; 4] {
    PROBE.with(|p| p.get())
}
#[cfg(test)]
thread_local! {
    static PROBE: std::cell::Cell<[u64; 4]> = const { std::cell::Cell::new([0; 4]) };
}
#[cfg(test)]
fn probe_add(k: usize) {
    PROBE.with(|p| {
        let mut v = p.get();
        v[k] += 1;
        p.set(v);
    });
}
#[cfg(test)]
fn probe_band(x: f32, target: f32, slop: f32) {
    let e = abs_f(x - target);
    if 0.1 * slop <= e && e < 0.25 * slop {
        probe_add(0);
    }
}
#[cfg(not(test))]
fn probe_band(_: f32, _: f32, _: f32) {}
#[cfg(not(test))]
fn probe_add(_: usize) {}

/// distance.c 1148-1441 b2ComputeTimeOfImpact (`fault`: the floor's planted faults 22 and 26, tests)
pub fn compute_toi(proxy_a: &Proxy, sweep_a: &Sweep, proxy_b: &Proxy, sweep_b: &Sweep, max_fraction: f32, linear_slop: f32, fault: u32) -> ToiOut {
    let mut output = ToiOut { point: V2_ZERO, normal: V2_ZERO, fraction: max_fraction };
    let t_max = max_fraction;
    let total_radius = proxy_a.radius + proxy_b.radius;
    let target = max_f(linear_slop, total_radius - linear_slop);
    // planted fault 22: the root finder's tolerance at a tenth of the slop
    let tolerance = if fault == 22 { 0.1 * linear_slop } else { 0.25 * linear_slop };
    let mut t1 = 0.0f32;
    let k_max_iterations = 20;
    let mut distance_iterations = 0;
    let mut cache = Cache::default();
    loop {
        let (xa_p, xa_q) = sweep_transform(sweep_a, t1);
        let (xb_p, xb_q) = sweep_transform(sweep_b, t1);
        let (tp, tq) = inv_mul_transforms(xa_p, xa_q, xb_p, xb_q);
        let before = cache;
        let d = shape_distance(proxy_a, proxy_b, tp, tq, &mut cache);
        // the distance query runs in frame A, its witness data back to world
        let world_normal = rotate_vector(xa_q, d.normal);
        let world_point_a = transform_point(xa_p, xa_q, d.point_a);
        let world_point_b = transform_point(xa_p, xa_q, d.point_b);
        distance_iterations += 1;
        probe_band(d.distance, target, linear_slop);
        if d.distance <= 0.0 {
            // overlapped: no continuous collision
            output.fraction = 0.0;
            break;
        }
        if d.distance <= target + tolerance {
            let pa = mul_add(world_point_a, proxy_a.radius, world_normal);
            let pb = mul_add(world_point_b, -proxy_b.radius, world_normal);
            output.point = lerp(pa, pb, 0.5);
            output.normal = world_normal;
            output.fraction = t1;
            break;
        }
        // planted fault 26: a stale simplex cache (the separating axis from the cache before this distance query)
        if before.count > 0 {
            probe_add(1);
            let n = before.count;
            if n != cache.count || before.index_a[..n] != cache.index_a[..n] || before.index_b[..n] != cache.index_b[..n] {
                probe_add(2);
            }
        }
        let fcn = make_sep(if fault == 26 && before.count > 0 { &before } else { &cache }, proxy_a, sweep_a, proxy_b, sweep_b, t1);
        let mut done = false;
        let mut t2 = t_max;
        let mut push_back_iterations = 0;
        loop {
            let (mut s2, index_a, index_b) = find_min_separation(&fcn, t2);
            probe_band(s2, target, linear_slop);
            if s2 > target + tolerance {
                // final configuration separated
                output.fraction = t_max;
                done = true;
                break;
            }
            if s2 > target - tolerance {
                // advance the sweeps
                t1 = t2;
                break;
            }
            let mut s1 = evaluate_separation(&fcn, index_a, index_b, t1);
            probe_band(s1, target, linear_slop);
            if s1 < target - tolerance {
                output.fraction = t1;
                done = true;
                break;
            }
            if s1 <= target + tolerance {
                let pa = mul_add(world_point_a, proxy_a.radius, world_normal);
                let pb = mul_add(world_point_b, -proxy_b.radius, world_normal);
                output.point = lerp(pa, pb, 0.5);
                output.normal = world_normal;
                output.fraction = t1;
                done = true;
                break;
            }
            // 1D root of f(x) - target = 0: false position and bisection
            let mut root_iteration_count = 0;
            let (mut a1, mut a2) = (t1, t2);
            loop {
                let t = if root_iteration_count & 1 != 0 { a1 + (target - s1) * (a2 - a1) / (s2 - s1) } else { 0.5 * (a1 + a2) };
                root_iteration_count += 1;
                let s = evaluate_separation(&fcn, index_a, index_b, t);
                probe_add(3);
                probe_band(s, target, linear_slop);
                if abs_f(s - target) < tolerance {
                    t2 = t;
                    break;
                }
                if s > target {
                    a1 = t;
                    s1 = s;
                } else {
                    a2 = t;
                    s2 = s;
                }
                if root_iteration_count == 50 {
                    break;
                }
            }
            push_back_iterations += 1;
            if push_back_iterations == super::polygon::MAX_POLYGON_VERTICES {
                break;
            }
        }
        if done {
            break;
        }
        if distance_iterations == k_max_iterations {
            // root finder stuck: semi-victory
            let pa = mul_add(world_point_a, proxy_a.radius, world_normal);
            let pb = mul_add(world_point_b, -proxy_b.radius, world_normal);
            output.point = lerp(pa, pb, 0.5);
            output.normal = world_normal;
            output.fraction = t1;
            break;
        }
    }
    output
}
