// Ported from Box2D v3.2.0 (src/manifold.c, src/distance.c), MIT License, Copyright (c) 2023 Erin Catto; the notice
// in full is floor/LICENSE-box2d.txt.
//! Polygon pairs: b2CollidePolygons and the two pairs that become it (a capsule made a 2-gon: polygon against capsule,
//! segment against polygon). Up to two manifold points, each with its feature id. Line for line with the C, the
//! same float operations in the same order. b2FindMaxSeparation takes its SSE2 path for a polygon of 4 or fewer
//! vertices (core.h 55: B2_SIMD_SSE2 on x86_64; the room's polygons and every 2-gon), each lane computed here as
//! minps/maxps do (`a < b ? a : b`, `a > b ? a : b`).

use super::math::*;
use super::polygon::{normalize, LocalManifold, Polygon};

/// manifold.c 18 B2_MAKE_ID
#[inline(always)]
fn make_id(a: usize, b: usize) -> u16 {
    ((a as u8 as u16) << 8) | (b as u8 as u16)
}
/// b2Lerp, math_functions.h 162-165
#[inline(always)]
fn lerp(a: V2, b: V2, t: f32) -> V2 {
    v2((1.0 - t) * a.x + t * b.x, (1.0 - t) * a.y + t * b.y)
}
/// b2ClampFloat, math_functions.h 93-96
#[inline(always)]
fn clamp(a: f32, lower: f32, upper: f32) -> f32 {
    if a < lower { lower } else if a > upper { upper } else { a }
}

/// manifold.c 20-38 b2MakeCapsule
pub fn make_capsule(p1: V2, p2: V2, radius: f32) -> Polygon {
    let mut shape = Polygon::default();
    shape.vertices[0] = p1;
    shape.vertices[1] = p2;
    shape.centroid = lerp(p1, p2, 0.5);
    let d = sub(p2, p1);
    let axis = normalize(d);
    // b2RightPerp
    let normal = v2(axis.y, -axis.x);
    shape.normals[0] = normal;
    shape.normals[1] = neg(normal);
    shape.count = 2;
    shape.radius = radius;
    shape
}

/// manifold.c 650-735 b2FindMaxSeparation: (separation, edge index)
fn find_max_separation(poly1: &Polygon, poly2: &Polygon) -> (f32, usize) {
    let count1 = poly1.count;
    let count2 = poly2.count;
    let n1s = &poly1.normals;
    let v1s = &poly1.vertices;
    let v2s = &poly2.vertices;
    if count1 <= 4 {
        // 660-690, the SSE2 path: four lanes (lanes at or past count1 read the arrays' zeros and are masked)
        let mut s = [f32::MAX; 4];
        for j in 0..count2 {
            let (qx, qy) = (v2s[j].x, v2s[j].y);
            for l in 0..4 {
                let sj = n1s[l].x * (qx - v1s[l].x) + n1s[l].y * (qy - v1s[l].y);
                // _mm_min_ps( s, sj )
                s[l] = if s[l] < sj { s[l] } else { sj };
            }
        }
        for l in 0..4 {
            if l >= count1 {
                s[l] = -f32::MAX;
            }
        }
        let mx = |a: f32, b: f32| if a > b { a } else { b };
        // _MM_SHUFFLE( 1, 0, 3, 2 ): lanes 2, 3, 0, 1
        let m1 = [mx(s[0], s[2]), mx(s[1], s[3]), mx(s[2], s[0]), mx(s[3], s[1])];
        // _MM_SHUFFLE( 2, 3, 0, 1 ): lanes 1, 0, 3, 2
        let m = [mx(m1[0], m1[1]), mx(m1[1], m1[0]), mx(m1[2], m1[3]), mx(m1[3], m1[2])];
        let mut index = 0;
        while !(s[index] == m[index]) {
            index += 1;
        }
        return (m[0], index);
    }
    let mut best_index = 0;
    let mut max_separation = -f32::MAX;
    for i in 0..count1 {
        let n = n1s[i];
        let v1 = v1s[i];
        let mut si = f32::MAX;
        for j in 0..count2 {
            let sij = dot(n, sub(v2s[j], v1));
            if sij < si {
                si = sij;
            }
        }
        if si > max_separation {
            max_separation = si;
            best_index = i;
        }
    }
    (max_separation, best_index)
}

/// distance.c 33-96 b2ComputeSegmentDistance: (fraction1, fraction2, distanceSquared)
fn segment_distance(p1: V2, q1: V2, p2: V2, q2: V2) -> (f32, f32, f32) {
    let d1 = sub(q1, p1);
    let d2 = sub(q2, p2);
    let r = sub(p1, p2);
    let dd1 = dot(d1, d1);
    let dd2 = dot(d2, d2);
    let rd1 = dot(r, d1);
    let rd2 = dot(r, d2);
    let eps_sqr = f32::EPSILON * f32::EPSILON;
    let (fraction1, fraction2);
    if dd1 < eps_sqr || dd2 < eps_sqr {
        if dd1 >= eps_sqr {
            fraction1 = clamp(-rd1 / dd1, 0.0, 1.0);
            fraction2 = 0.0;
        } else if dd2 >= eps_sqr {
            fraction1 = 0.0;
            fraction2 = clamp(rd2 / dd2, 0.0, 1.0);
        } else {
            fraction1 = 0.0;
            fraction2 = 0.0;
        }
    } else {
        let d12 = dot(d1, d2);
        let denominator = dd1 * dd2 - d12 * d12;
        let mut f1 = 0.0f32;
        if denominator != 0.0 {
            f1 = clamp((d12 * rd2 - rd1 * dd2) / denominator, 0.0, 1.0);
        }
        let mut f2 = (d12 * f1 + rd2) / dd2;
        if f2 < 0.0 {
            f2 = 0.0;
            f1 = clamp(-rd1 / dd1, 0.0, 1.0);
        } else if f2 > 1.0 {
            f2 = 1.0;
            f1 = clamp((d12 - rd1) / dd1, 0.0, 1.0);
        }
        fraction1 = f1;
        fraction2 = f2;
    }
    let closest1 = mul_add(p1, fraction1, d1);
    let closest2 = mul_add(p2, fraction2, d2);
    // b2DistanceSquared( closest1, closest2 )
    let c = v2(closest2.x - closest1.x, closest2.y - closest1.y);
    (fraction1, fraction2, c.x * c.x + c.y * c.y)
}

/// manifold.c 515-648 b2ClipPolygons
fn clip_polygons(poly_a: &Polygon, poly_b: &Polygon, edge_a: usize, edge_b: usize, flip: bool) -> LocalManifold {
    let mut manifold = LocalManifold::default();
    let (poly1, poly2, i11, i12, i21, i22);
    if flip {
        poly1 = poly_b;
        poly2 = poly_a;
        i11 = edge_b;
        i12 = if edge_b + 1 < poly_b.count { edge_b + 1 } else { 0 };
        i21 = edge_a;
        i22 = if edge_a + 1 < poly_a.count { edge_a + 1 } else { 0 };
    } else {
        poly1 = poly_a;
        poly2 = poly_b;
        i11 = edge_a;
        i12 = if edge_a + 1 < poly_a.count { edge_a + 1 } else { 0 };
        i21 = edge_b;
        i22 = if edge_b + 1 < poly_b.count { edge_b + 1 } else { 0 };
    }
    let normal = poly1.normals[i11];
    let v11 = poly1.vertices[i11];
    let v12 = poly1.vertices[i12];
    let v21 = poly2.vertices[i21];
    let v22 = poly2.vertices[i22];
    let tangent = cross_sv(1.0, normal);
    let lower1 = 0.0f32;
    let upper1 = dot(sub(v12, v11), tangent);
    let upper2 = dot(sub(v21, v11), tangent);
    let lower2 = dot(sub(v22, v11), tangent);
    if upper2 < lower1 || upper1 < lower2 {
        return manifold;
    }
    let mut v_lower = if lower2 < lower1 && upper2 - lower2 > f32::EPSILON {
        lerp(v22, v21, (lower1 - lower2) / (upper2 - lower2))
    } else {
        v22
    };
    let mut v_upper = if upper2 > upper1 && upper2 - lower2 > f32::EPSILON {
        lerp(v22, v21, (upper1 - lower2) / (upper2 - lower2))
    } else {
        v21
    };
    let separation_lower = dot(sub(v_lower, v11), normal);
    let separation_upper = dot(sub(v_upper, v11), normal);
    let r1 = poly1.radius;
    let r2 = poly2.radius;
    v_lower = mul_add(v_lower, 0.5 * (r1 - r2 - separation_lower), normal);
    v_upper = mul_add(v_upper, 0.5 * (r1 - r2 - separation_upper), normal);
    let radius = r1 + r2;
    if !flip {
        manifold.normal = normal;
        manifold.points[0].point = v_lower;
        manifold.points[0].separation = separation_lower - radius;
        manifold.points[0].id = make_id(i11, i22);
        manifold.points[1].point = v_upper;
        manifold.points[1].separation = separation_upper - radius;
        manifold.points[1].id = make_id(i12, i21);
    } else {
        manifold.normal = neg(normal);
        manifold.points[0].point = v_upper;
        manifold.points[0].separation = separation_upper - radius;
        manifold.points[0].id = make_id(i21, i12);
        manifold.points[1].point = v_lower;
        manifold.points[1].separation = separation_lower - radius;
        manifold.points[1].id = make_id(i22, i11);
    }
    manifold.count = 2;
    manifold
}

/// manifold.c 769-1098 b2CollidePolygons (the `#if 1` branch); xf = B relative to A; spec and linear slop as the
/// floor has them (B2_SPECULATIVE_DISTANCE as patched, B2_LINEAR_SLOP)
pub fn collide_polygons(polygon_a: &Polygon, polygon_b: &Polygon, xq: Rot, xp: V2, spec: f32, linear_slop: f32) -> LocalManifold {
    let origin = polygon_a.vertices[0];
    let speculative_distance = spec;
    let xfs_p = sub(xp, origin);
    let mut local_a = Polygon { count: polygon_a.count, radius: polygon_a.radius, ..Polygon::default() };
    local_a.vertices[0] = V2_ZERO;
    local_a.normals[0] = polygon_a.normals[0];
    for i in 1..local_a.count {
        local_a.vertices[i] = sub(polygon_a.vertices[i], origin);
        local_a.normals[i] = polygon_a.normals[i];
    }
    let mut local_b = Polygon { count: polygon_b.count, radius: polygon_b.radius, ..Polygon::default() };
    for i in 0..local_b.count {
        let v = polygon_b.vertices[i];
        local_b.vertices[i] = v2((xq.c * v.x - xq.s * v.y) + xfs_p.x, (xq.s * v.x + xq.c * v.y) + xfs_p.y);
        local_b.normals[i] = rotate_vector(xq, polygon_b.normals[i]);
    }
    let radius = local_a.radius + local_b.radius;
    let (separation_a, mut edge_a) = find_max_separation(&local_a, &local_b);
    if separation_a > speculative_distance + radius {
        return LocalManifold::default();
    }
    let (separation_b, mut edge_b) = find_max_separation(&local_b, &local_a);
    if separation_b > speculative_distance + radius {
        return LocalManifold::default();
    }
    let flip;
    if separation_a >= separation_b {
        flip = false;
        let search_direction = local_a.normals[edge_a];
        edge_b = 0;
        let mut min_dot = f32::MAX;
        for i in 0..local_b.count {
            let d = dot(search_direction, local_b.normals[i]);
            if d < min_dot {
                min_dot = d;
                edge_b = i;
            }
        }
    } else {
        flip = true;
        let search_direction = local_b.normals[edge_b];
        edge_a = 0;
        let mut min_dot = f32::MAX;
        for i in 0..local_a.count {
            let d = dot(search_direction, local_a.normals[i]);
            if d < min_dot {
                min_dot = d;
                edge_a = i;
            }
        }
    }
    let mut manifold = LocalManifold::default();
    if separation_a > 0.1 * linear_slop || separation_b > 0.1 * linear_slop {
        let i11 = edge_a;
        let i12 = if edge_a + 1 < local_a.count { edge_a + 1 } else { 0 };
        let i21 = edge_b;
        let i22 = if edge_b + 1 < local_b.count { edge_b + 1 } else { 0 };
        let v11 = local_a.vertices[i11];
        let v12 = local_a.vertices[i12];
        let v21 = local_b.vertices[i21];
        let v22 = local_b.vertices[i22];
        let (fraction1, fraction2, distance_squared) = segment_distance(v11, v12, v21, v22);
        let distance = distance_squared.sqrt();
        let separation = distance - radius;
        if distance - radius > speculative_distance {
            return manifold;
        }
        manifold = clip_polygons(&local_a, &local_b, edge_a, edge_b, flip);
        let mut min_separation = f32::MAX;
        for i in 0..manifold.count as usize {
            min_separation = min_f(min_separation, manifold.points[i].separation);
        }
        if separation + 0.1 * linear_slop < min_separation {
            let vertex_pair = if fraction1 == 0.0 && fraction2 == 0.0 {
                Some((v11, v21, i11, i21))
            } else if fraction1 == 0.0 && fraction2 == 1.0 {
                Some((v11, v22, i11, i22))
            } else if fraction1 == 1.0 && fraction2 == 0.0 {
                Some((v12, v21, i12, i21))
            } else if fraction1 == 1.0 && fraction2 == 1.0 {
                Some((v12, v22, i12, i22))
            } else {
                None
            };
            if let Some((va, vb, ia, ib)) = vertex_pair {
                let mut normal = sub(vb, va);
                let inv_distance = 1.0 / distance;
                normal.x *= inv_distance;
                normal.y *= inv_distance;
                let c1 = mul_add(va, local_a.radius, normal);
                let c2 = mul_add(vb, -local_b.radius, normal);
                manifold.normal = normal;
                manifold.points[0].point = lerp(c1, c2, 0.5);
                manifold.points[0].separation = distance - radius;
                manifold.points[0].id = make_id(ia, ib);
                manifold.count = 1;
            }
        }
    } else {
        manifold = clip_polygons(&local_a, &local_b, edge_a, edge_b, flip);
    }
    for i in 0..manifold.count as usize {
        manifold.points[i].point = add(manifold.points[i].point, origin);
    }
    manifold
}

/// manifold.c 508-512 b2CollidePolygonAndCapsule
pub fn collide_polygon_capsule(polygon_a: &Polygon, c1: V2, c2: V2, r: f32, xq: Rot, xp: V2, spec: f32, linear_slop: f32) -> LocalManifold {
    let poly_b = make_capsule(c1, c2, r);
    collide_polygons(polygon_a, &poly_b, xq, xp, spec, linear_slop)
}
/// manifold.c 1106-1110 b2CollideSegmentAndPolygon
pub fn collide_segment_polygon(p1: V2, p2: V2, polygon_b: &Polygon, xq: Rot, xp: V2, spec: f32, linear_slop: f32) -> LocalManifold {
    let poly_a = make_capsule(p1, p2, 0.0);
    collide_polygons(&poly_a, polygon_b, xq, xp, spec, linear_slop)
}
