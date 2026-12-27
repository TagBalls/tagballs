// Ported from Box2D v3.2.0 (src/hull.c, geometry.c, shape.c, manifold.c), MIT License, Copyright (c) 2023 Erin Catto;
// the notice in full is floor/LICENSE-box2d.txt.
//! Rounded convex polygons as the room makes them: tb2.c 588-597 tb_shape_polygon is the only way in (b2ComputeHull of
//! the room's points, then b2MakePolygon with its radius: 0.01 or SKIN, never 0). Each function is the C one line for
//! line, the same float operations in the same order (file and line beside each); B2_ASSERTs are not compiled in the
//! room's build and are left out. Single precision world: b2Pos is b2Vec2, b2RoundDownFloat/UpFloat plain casts.
use super::math::*;

/// B2_MAX_POLYGON_VERTICES, constants.h
pub const MAX_POLYGON_VERTICES: usize = 8;

/// b2Polygon, collision.h: vertices, normals, centroid, radius, count
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Polygon {
    pub vertices: [V2; MAX_POLYGON_VERTICES],
    pub normals: [V2; MAX_POLYGON_VERTICES],
    pub centroid: V2,
    pub radius: f32,
    pub count: usize,
}

/// b2Hull, collision.h
#[derive(Clone, Copy, Debug, Default)]
pub struct Hull {
    pub points: [V2; MAX_POLYGON_VERTICES],
    pub count: usize,
}

/// b2LocalManifoldPoint / b2LocalManifold, manifold.h of this checkout: points in A's frame
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LocalPoint {
    pub point: V2,
    pub separation: f32,
    pub id: u16,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct LocalManifold {
    pub normal: V2,
    pub points: [LocalPoint; 2],
    pub count: i32,
}

/// b2Normalize, math_functions.h 242-252
#[inline(always)]
pub fn normalize(a: V2) -> V2 {
    let length_squared = a.x * a.x + a.y * a.y;
    if length_squared > 1000.0 * f32::MIN_POSITIVE {
        let s = 1.0 / length_squared.sqrt();
        return v2(s * a.x, s * a.y);
    }
    V2_ZERO
}
/// b2DistanceSquared, math_functions.h 310-314
#[inline(always)]
fn distance_squared(a: V2, b: V2) -> f32 {
    let c = v2(b.x - a.x, b.y - a.y);
    c.x * c.x + c.y * c.y
}
/// b2MulSub, math_functions.h 186-189
#[inline(always)]
fn mul_sub(a: V2, s: f32, b: V2) -> V2 {
    v2(a.x - s * b.x, a.y - s * b.y)
}
/// b2Lerp, math_functions.h 162-165
#[inline(always)]
fn lerp(a: V2, b: V2, t: f32) -> V2 {
    v2((1.0 - t) * a.x + t * b.x, (1.0 - t) * a.y + t * b.y)
}
/// b2CrossVS, math_functions.h 119-122
#[inline(always)]
fn cross_vs(v: V2, s: f32) -> V2 {
    v2(s * v.y, -s * v.x)
}
/// b2TransformPoint (relative transform xf = (xp, xq)), math_functions.h
#[inline(always)]
fn transform_point(xq: Rot, xp: V2, p: V2) -> V2 {
    v2((xq.c * p.x - xq.s * p.y) + xp.x, (xq.s * p.x + xq.c * p.y) + xp.y)
}

/// hull.c 13-85 b2RecurseHull
fn recurse_hull(p1: V2, p2: V2, ps: &[V2], count: usize, linear_slop: f32) -> Hull {
    let mut hull = Hull::default();
    if count == 0 {
        return hull;
    }
    let e = normalize(sub(p2, p1));
    let mut right_points = [V2_ZERO; MAX_POLYGON_VERTICES];
    let mut right_count = 0;
    let mut best_index = 0;
    let mut best_distance = cross(sub(ps[best_index], p1), e);
    if best_distance > 0.0 {
        right_points[right_count] = ps[best_index];
        right_count += 1;
    }
    for i in 1..count {
        let distance = cross(sub(ps[i], p1), e);
        if distance > best_distance {
            best_index = i;
            best_distance = distance;
        }
        if distance > 0.0 {
            right_points[right_count] = ps[i];
            right_count += 1;
        }
    }
    if best_distance < 2.0 * linear_slop {
        return hull;
    }
    let best_point = ps[best_index];
    let hull1 = recurse_hull(p1, best_point, &right_points, right_count, linear_slop);
    let hull2 = recurse_hull(best_point, p2, &right_points, right_count, linear_slop);
    for i in 0..hull1.count {
        hull.points[hull.count] = hull1.points[i];
        hull.count += 1;
    }
    hull.points[hull.count] = best_point;
    hull.count += 1;
    for i in 0..hull2.count {
        hull.points[hull.count] = hull2.points[i];
        hull.count += 1;
    }
    hull
}

/// hull.c 87-266 b2ComputeHull (B2_LINEAR_SLOP read once, as the C's const)
pub fn compute_hull(points: &[V2], linear_slop: f32) -> Hull {
    let mut hull = Hull::default();
    let count = points.len();
    if count < 3 || count > MAX_POLYGON_VERTICES {
        return hull;
    }
    let (mut lo, mut hi) = (v2(f32::MAX, f32::MAX), v2(-f32::MAX, -f32::MAX));
    let mut ps = [V2_ZERO; MAX_POLYGON_VERTICES];
    let mut n = 0;
    let tol_sqr = 0.25 * linear_slop * linear_slop;
    for i in 0..count {
        lo = v2(min_f(lo.x, points[i].x), min_f(lo.y, points[i].y));
        hi = v2(max_f(hi.x, points[i].x), max_f(hi.y, points[i].y));
        let vi = points[i];
        let mut unique = true;
        for j in 0..n {
            let vj = ps[j];
            let dist_sqr = distance_squared(vi, vj);
            if dist_sqr < tol_sqr {
                unique = false;
                break;
            }
        }
        if unique {
            ps[n] = vi;
            n += 1;
        }
    }
    if n < 3 {
        return hull;
    }
    // b2AABB_Center, math_functions.h 672-677
    let c = v2(0.5 * (lo.x + hi.x), 0.5 * (lo.y + hi.y));
    let mut f1 = 0;
    let mut dsq1 = distance_squared(c, ps[f1]);
    for i in 1..n {
        let dsq = distance_squared(c, ps[i]);
        if dsq > dsq1 {
            f1 = i;
            dsq1 = dsq;
        }
    }
    let p1 = ps[f1];
    ps[f1] = ps[n - 1];
    n -= 1;
    let mut f2 = 0;
    let mut dsq2 = distance_squared(p1, ps[f2]);
    for i in 1..n {
        let dsq = distance_squared(p1, ps[i]);
        if dsq > dsq2 {
            f2 = i;
            dsq2 = dsq;
        }
    }
    let p2 = ps[f2];
    ps[f2] = ps[n - 1];
    n -= 1;
    let mut right_points = [V2_ZERO; MAX_POLYGON_VERTICES];
    let mut right_count = 0;
    let mut left_points = [V2_ZERO; MAX_POLYGON_VERTICES];
    let mut left_count = 0;
    let e = normalize(sub(p2, p1));
    for i in 0..n {
        let d = cross(sub(ps[i], p1), e);
        if d >= 2.0 * linear_slop {
            right_points[right_count] = ps[i];
            right_count += 1;
        } else if d <= -2.0 * linear_slop {
            left_points[left_count] = ps[i];
            left_count += 1;
        }
    }
    let hull1 = recurse_hull(p1, p2, &right_points, right_count, linear_slop);
    let hull2 = recurse_hull(p2, p1, &left_points, left_count, linear_slop);
    if hull1.count == 0 && hull2.count == 0 {
        return hull;
    }
    hull.points[hull.count] = p1;
    hull.count += 1;
    for i in 0..hull1.count {
        hull.points[hull.count] = hull1.points[i];
        hull.count += 1;
    }
    hull.points[hull.count] = p2;
    hull.count += 1;
    for i in 0..hull2.count {
        hull.points[hull.count] = hull2.points[i];
        hull.count += 1;
    }
    let mut searching = true;
    while searching && hull.count > 2 {
        searching = false;
        for i in 0..hull.count {
            let i1 = i;
            let i2 = (i + 1) % hull.count;
            let i3 = (i + 2) % hull.count;
            let s1 = hull.points[i1];
            let s2 = hull.points[i2];
            let s3 = hull.points[i3];
            let r = normalize(sub(s3, s1));
            let distance = cross(sub(s2, s1), r);
            if distance <= 2.0 * linear_slop {
                for j in i2..hull.count - 1 {
                    hull.points[j] = hull.points[j + 1];
                }
                hull.count -= 1;
                searching = true;
                break;
            }
        }
    }
    if hull.count < 3 {
        hull.count = 0;
    }
    hull
}

/// geometry.c 23-55 b2ComputePolygonCentroid
fn polygon_centroid(vertices: &[V2], count: usize) -> V2 {
    let mut center = V2_ZERO;
    let mut area = 0.0f32;
    let origin = vertices[0];
    let inv3 = 1.0f32 / 3.0f32;
    for i in 1..count - 1 {
        let e1 = sub(vertices[i], origin);
        let e2 = sub(vertices[i + 1], origin);
        let a = 0.5 * cross(e1, e2);
        center = mul_add(center, a * inv3, add(e1, e2));
        area += a;
    }
    let inv_area = 1.0 / area;
    center.x *= inv_area;
    center.y *= inv_area;
    add(origin, center)
}

/// geometry.c 57-90 b2MakePolygon (a hull of fewer than 3 points never reaches it: tb_shape_polygon returns -1 on an
/// empty hull, and b2ComputeHull answers 0 or 3 and more)
pub fn make_polygon(hull: &Hull, radius: f32) -> Polygon {
    let mut shape = Polygon { count: hull.count, radius, ..Polygon::default() };
    for i in 0..shape.count {
        shape.vertices[i] = hull.points[i];
    }
    for i in 0..shape.count {
        let i1 = i;
        let i2 = if i + 1 < shape.count { i + 1 } else { 0 };
        let edge = sub(shape.vertices[i2], shape.vertices[i1]);
        shape.normals[i] = normalize(cross_vs(edge, 1.0));
    }
    shape.centroid = polygon_centroid(&shape.vertices, shape.count);
    shape
}

/// geometry.c 274-398 b2ComputePolygonMass for count >= 3 (mass, centre, inertia about the centre)
pub fn polygon_mass(shape: &Polygon, density: f32) -> (f32, V2, f32) {
    let mut vertices = [V2_ZERO; MAX_POLYGON_VERTICES];
    let count = shape.count;
    let radius = shape.radius;
    if radius > 0.0 {
        let sqrt2 = 1.412f32;
        for i in 0..count {
            let j = if i == 0 { count - 1 } else { i - 1 };
            let n1 = shape.normals[j];
            let n2 = shape.normals[i];
            let mid = normalize(add(n1, n2));
            vertices[i] = mul_add(shape.vertices[i], sqrt2 * radius, mid);
        }
    } else {
        for i in 0..count {
            vertices[i] = shape.vertices[i];
        }
    }
    let mut center = V2_ZERO;
    let mut area = 0.0f32;
    let mut rotational_inertia = 0.0f32;
    let r = vertices[0];
    let inv3 = 1.0f32 / 3.0f32;
    for i in 1..count - 1 {
        let e1 = sub(vertices[i], r);
        let e2 = sub(vertices[i + 1], r);
        let d = cross(e1, e2);
        let triangle_area = 0.5 * d;
        area += triangle_area;
        center = mul_add(center, triangle_area * inv3, add(e1, e2));
        let (ex1, ey1) = (e1.x, e1.y);
        let (ex2, ey2) = (e2.x, e2.y);
        let intx2 = ex1 * ex1 + ex2 * ex1 + ex2 * ex2;
        let inty2 = ey1 * ey1 + ey2 * ey1 + ey2 * ey2;
        rotational_inertia += (0.25 * inv3 * d) * (intx2 + inty2);
    }
    let mass = density * area;
    let inv_area = 1.0 / area;
    center.x *= inv_area;
    center.y *= inv_area;
    let mc = add(r, center);
    let mut inertia = density * rotational_inertia;
    inertia -= mass * dot(center, center);
    (mass, mc, inertia)
}

/// geometry.c 430-451 b2ComputePolygonFatAABB, as (lx, ly, ux, uy)
pub fn polygon_fat_aabb(shape: &Polygon, p: V2, q: Rot, extra: f32) -> (f32, f32, f32, f32) {
    let mut v = transform_world_point(p, q, shape.vertices[0]);
    let (mut lx, mut ly, mut ux, mut uy) = (v.x as f64, v.y as f64, v.x as f64, v.y as f64);
    for i in 1..shape.count {
        v = transform_world_point(p, q, shape.vertices[i]);
        let (x, y) = (v.x as f64, v.y as f64);
        lx = if x < lx { x } else { lx };
        ly = if y < ly { y } else { ly };
        ux = if x > ux { x } else { ux };
        uy = if y > uy { y } else { uy };
    }
    let r = shape.radius as f64 + extra as f64;
    ((lx - r) as f32, (ly - r) as f32, (ux + r) as f32, (uy + r) as f32)
}

/// shape.c 46-82 b2ComputeShapeMargin, the polygon case (before the min with B2_MAX_AABB_MARGIN)
pub fn polygon_margin(poly: &Polygon) -> f32 {
    let mut max_extent_sqr = 0.0f32;
    for i in 0..poly.count {
        let distance_sqr = distance_squared(poly.vertices[i], poly.centroid);
        max_extent_sqr = max_f(max_extent_sqr, distance_sqr);
    }
    max_extent_sqr.sqrt()
}

/// shape.c 947-962 b2ComputeShapeExtent, the polygon case (min, max); huge = B2_HUGE
pub fn polygon_extent(poly: &Polygon, local_center: V2, huge: f32) -> (f32, f32) {
    let mut min_extent = huge;
    let mut max_extent_sqr = 0.0f32;
    for i in 0..poly.count {
        let v = poly.vertices[i];
        let plane_offset = dot(poly.normals[i], sub(v, poly.centroid));
        min_extent = min_f(min_extent, plane_offset);
        let distance_sqr = length_sq(sub(v, local_center));
        max_extent_sqr = max_f(max_extent_sqr, distance_sqr);
    }
    (min_extent + poly.radius, max_extent_sqr.sqrt() + poly.radius)
}

/// manifold.c 131-238 b2CollidePolygonAndCircle; xf = B relative to A, spec = B2_SPECULATIVE_DISTANCE as patched
/// (b2_tbSpecScale per pair). fault 7 (tests only): the vertex case's separation from the reference edge's distance.
pub fn collide_polygon_circle(poly: &Polygon, cb: V2, rb: f32, xq: Rot, xp: V2, spec: f32, fault: u32) -> LocalManifold {
    let mut manifold = LocalManifold::default();
    let speculative_distance = spec;
    let center = transform_point(xq, xp, cb);
    let radius_a = poly.radius;
    let radius_b = rb;
    let radius = radius_a + radius_b;
    let mut normal_index = 0;
    let mut separation = -f32::MAX;
    let vertex_count = poly.count;
    let vertices = &poly.vertices;
    let normals = &poly.normals;
    for i in 0..vertex_count {
        let s = dot(normals[i], sub(center, vertices[i]));
        if s > separation {
            separation = s;
            normal_index = i;
        }
    }
    if separation > radius + speculative_distance {
        return manifold;
    }
    let vert_index1 = normal_index;
    let vert_index2 = if vert_index1 + 1 < vertex_count { vert_index1 + 1 } else { 0 };
    let v1 = vertices[vert_index1];
    let v2_ = vertices[vert_index2];
    let u1 = dot(sub(center, v1), sub(v2_, v1));
    let u2 = dot(sub(center, v2_), sub(v1, v2_));
    if (u1 < 0.0 && separation > f32::EPSILON) || (u2 < 0.0 && separation > f32::EPSILON) {
        // 174-215: the circle's centre is closest to v1 (or v2) and safely outside
        let v = if u1 < 0.0 && separation > f32::EPSILON { v1 } else { v2_ };
        let normal = normalize(sub(center, v));
        separation = dot(sub(center, v), normal);
        if separation > radius + speculative_distance {
            return manifold;
        }
        let c_a = mul_add(v, radius_a, normal);
        let c_b = mul_sub(center, radius_b, normal);
        let contact_point_a = lerp(c_a, c_b, 0.5);
        manifold.normal = normal;
        let mp = &mut manifold.points[0];
        mp.point = contact_point_a;
        mp.separation = if fault == 7 { separation - radius } else { dot(sub(c_b, c_a), normal) };
        mp.id = 0;
        manifold.count = 1;
    } else {
        // 216-235: the centre is between v1 and v2, maybe inside
        let normal = normals[normal_index];
        manifold.normal = normal;
        let c_a = mul_add(center, radius_a - dot(sub(center, v1), normal), normal);
        let c_b = mul_sub(center, radius_b, normal);
        let mp = &mut manifold.points[0];
        mp.point = lerp(c_a, c_b, 0.5);
        mp.separation = separation - radius;
        mp.id = 0;
        manifold.count = 1;
    }
    manifold
}
