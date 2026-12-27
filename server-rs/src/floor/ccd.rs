// Ported from Box2D v3.2.0 as patched for TagBalls (src/solver.c, src/body.h, src/aabb.h, src/geometry.c), MIT
// License, Copyright (c) 2022 Erin Catto; the notice in full is floor/LICENSE-box2d.txt.
//! b2SolveContinuous (solver.c 359-555): the swept boxes, the tree queries with b2ContinuousQueryCallback
//! (solver.c 157-353: its skips, the time of impact (toi.rs), the small-circle fallback, the room's pre-continuous
//! call), the impact branch that moves the body back to the impact time, and the branch with no impact. A sensor that
//! reaches the time of impact is counted unimplemented (sensor shapes are, mod.rs).

use super::contact::{aabb_contains, fat_shape_aabb, Aabb};
use super::math::*;
use super::toi::{compute_toi, make_proxy, shape_centroid, shape_min_extent, shape_proxy, Sweep};
use super::{Floor, IS_BULLET, LOCK_LINEAR_X, LOCK_LINEAR_Y};

/// body.h 35 b2_hadTimeOfImpact
const HAD_TOI: u32 = 0x40;
/// solver.c 154 B2_CORE_FRACTION
const CORE_FRACTION: f32 = 0.25;

/// aabb.h 56-63 b2OffsetAABB (single precision world: b2RoundDownFloat and b2RoundUpFloat are plain conversions)
fn offset_aabb(b: Aabb, o: V2) -> Aabb {
    Aabb {
        lx: (o.x as f64 + b.lx as f64) as f32,
        ly: (o.y as f64 + b.ly as f64) as f32,
        ux: (o.x as f64 + b.ux as f64) as f32,
        uy: (o.y as f64 + b.uy as f64) as f32,
    }
}
/// math_functions.h b2AABB_Union
fn union(a: Aabb, b: Aabb) -> Aabb {
    Aabb { lx: min_f(a.lx, b.lx), ly: min_f(a.ly, b.ly), ux: max_f(a.ux, b.ux), uy: max_f(a.uy, b.uy) }
}

/// solver.c 157-232 b2ContinuousQueryCallback's skips: true when shape `c` passes every one
fn reaches_toi(fl: &Floor, fast: i32, fast_body: i32, c: i32) -> bool {
    let (fs, s) = (fl.shapes.get(fast).unwrap(), fl.shapes.get(c).unwrap());
    // 168-180 same shape, same body
    if s.id == fs.id || s.body == fast_body {
        return false;
    }
    // 183-188 sensors (tb2.c tb_def flags: 1 sensor, 8 sensor events)
    if s.flags & 1 != 0 && (s.flags & 8 == 0 || fs.flags & 8 == 0) {
        return false;
    }
    // 190-195 shape.h 118-126 b2ShouldShapesCollide
    let collide = if fs.group == s.group && fs.group != 0 { fs.group > 0 } else { fs.mask & s.cat != 0 && fs.cat & s.mask != 0 };
    if !collide {
        return false;
    }
    let b = fl.bodies.get(s.body).unwrap();
    // 204-208 bullets skipped
    if b.flags & IS_BULLET != 0 {
        return false;
    }
    // 210-216 body.c 2140-2173 b2ShouldBodiesCollide: the fast body is dynamic; a joint between them that keeps them
    // apart skips the shape (joint.rs). Custom filtering (218-232): tb2.c sets no custom filter. Chain segments
    // (234-258): none in the room.
    let w = fl.bodies.get(fast_body).unwrap().world;
    super::joint::joints_allow(fl, w, fast_body, s.body)
}

/// math_functions.h 350-362 b2NLerp
fn nlerp(q1: Rot, q2: Rot, t: f32) -> Rot {
    let omt = 1.0 - t;
    let q = Rot { c: omt * q1.c + t * q2.c, s: omt * q1.s + t * q2.s };
    let mag = (q.s * q.s + q.c * q.c).sqrt();
    let inv_mag = if mag > 0.0 { 1.0 / mag } else { 0.0 };
    Rot { c: q.c * inv_mag, s: q.s * inv_mag }
}
/// math_functions.h 162-165 b2Lerp
fn lerp(a: V2, b: V2, t: f32) -> V2 {
    v2((1.0 - t) * a.x + t * b.x, (1.0 - t) * a.y + t * b.y)
}
/// body.h 232-241 b2MakeRelativeSweep
fn relative_sweep(b: &super::Body, base: V2) -> Sweep {
    Sweep { c1: sub_pos(b.center0, base), c2: sub_pos(b.center, base), q1: b.rotation0, q2: b.q, local_center: b.local_center }
}

/// the continuous path's coverage (tests and the tee's summary): bodies swept, steps with a sweep, time of impact
/// calls (the fallback's included), impacts kept (the body moved back), pre-continuous calls
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct CcdCounts {
    pub swept: u64,
    pub steps: u64,
    pub toi_calls: u64,
    pub impacts: u64,
    pub precont_calls: u64,
}

/// solver.c 157-353 b2ContinuousQueryCallback past its skips: the time of impact of shape `c` against the fast shape
/// `fs_h` (the sweep `sweep` in the base frame `base`), the fallback, the room's call; answers the new fraction
fn query_toi(fl: &Floor, fs_h: i32, c: i32, sweep: &Sweep, base: V2, fraction: f32, n: &mut CcdCounts, sensor_hit: &mut bool) -> f32 {
    let (fs, s) = (fl.shapes.get(fs_h).unwrap(), fl.shapes.get(c).unwrap());
    let bs = fl.bodies.get(s.body).unwrap();
    let slop = fl.linear_slop();
    // 279-285 (planted fault 23: the proxies swapped; 24 handled by the caller)
    let (mut proxy_a, mut proxy_b) = (shape_proxy(&s.geom), shape_proxy(&fs.geom));
    if fl.fault == 23 {
        std::mem::swap(&mut proxy_a, &mut proxy_b);
    }
    let sweep_a = relative_sweep(bs, base);
    n.toi_calls += 1;
    let mut output = compute_toi(&proxy_a, &sweep_a, &proxy_b, sweep, fraction, slop, fl.fault);
    // 287-312 a sensor's hit (no sensor shape is made: mod.rs counts them)
    if s.flags & 1 != 0 {
        *sensor_hit = true;
        return fraction;
    }
    let mut hit_fraction = fraction;
    let mut did_hit = false;
    if 0.0 < output.fraction && output.fraction < fraction {
        hit_fraction = output.fraction;
        did_hit = true;
    } else if 0.0 == output.fraction {
        // 322-335 the fallback: a small circle around the fast shape's centroid
        let centroid = shape_centroid(&fs.geom);
        let radius = CORE_FRACTION * shape_min_extent(&fs.geom, fl.huge());
        proxy_b = make_proxy(&[centroid], radius);
        n.toi_calls += 1;
        output = compute_toi(&proxy_a, &sweep_a, &proxy_b, sweep, fraction, slop, fl.fault);
        if 0.0 < output.fraction && output.fraction < fraction {
            hit_fraction = output.fraction;
            did_hit = true;
        }
    }
    // 337-344 tb2.c 185-187 tb_precont (every world has it, tb2.c 218): the room may refuse the hit
    if did_hit && (s.presolve || fs.presolve) {
        let w = fl.bodies.get(fs.body).unwrap().world;
        let world_point = offset_pos(base, output.point);
        n.precont_calls += 1;
        did_hit = crate::tb2::tb_js_precont(w, c, fs_h, world_point.x, world_point.y, output.normal.x, output.normal.y) != 0;
    }
    if did_hit {
        return hit_fraction;
    }
    fraction
}

/// solver.c 359-555 b2SolveContinuous for body h (fast, awake), `dt` the step's, `gravity` the world's
pub fn solve_continuous(fl: &mut Floor, h: i32, dt: f32, gravity: V2) {
    let b = fl.bodies.get(h).unwrap();
    let (w, bullet) = (b.world, b.flags & IS_BULLET != 0);
    // 367-377 the sweep re-centred on the fast body (planted fault 24: its start at the end, no motion swept)
    let base = b.center0;
    let mut sweep = relative_sweep(b, base);
    if fl.fault == 24 {
        sweep.c1 = sweep.c2;
    }
    let xf2p = sub(sweep.c2, rotate_vector(sweep.q2, sweep.local_center));
    let q2 = sweep.q2;
    let mut n = CcdCounts { swept: 1, ..Default::default() };
    let mut fraction = 1.0f32;
    let mut sensor_hit = false;
    let by_id = super::ray::handles_by_id(fl, w);
    for sh in b.shapes.clone() {
        let s = fl.shapes.get(sh).unwrap();
        let box1 = s.aabb;
        // 403-406: the tight box at xf2 in the base frame, lifted to world (shape.c 779 b2ComputeShapeAABB: the fat
        // box with extra 0, geometry.c 465-473); it feeds only the swept box
        let box2 = offset_aabb(fat_shape_aabb(&s.geom, xf2p, q2, 0.0), base);
        // 408-409: the speculative box at xf2 (b2ComputeFatShapeAABB with TB_SPEC_OF(fastShape)) lifted to world; the
        // no-impact branch builds the fat box from it
        let stored = offset_aabb(fat_shape_aabb(&s.geom, xf2p, q2, super::contact::spec_of(fl, s)), base);
        let sensor = s.flags & 1 != 0;
        fl.shapes.get_mut(sh).unwrap().aabb = stored;
        // 411-415 no sweep for a sensor
        if sensor {
            continue;
        }
        let swept = union(box1, box2);
        // 417-425: the static tree; a bullet also the kinematic and dynamic trees (b2DynamicTree_OverlapAABB with
        // B2_DEFAULT_MASK_BITS: a leaf whose category bits are 0 is not visited), each leaf in the tree's order
        let wd = fl.worlds[w as usize].as_ref().unwrap();
        let trees = if bullet { 3 } else { 1 };
        for t in 0..trees {
            wd.trees[t].overlap_aabb(&swept, u64::MAX, &mut |_pid: i32, user: u64| -> bool {
                let c = by_id[user as usize];
                if reaches_toi(fl, sh, h, c) {
                    fraction = query_toi(fl, sh, c, &sweep, base, fraction, &mut n, &mut sensor_hit);
                }
                true
            });
        }
    }
    // solver.c 287-312 a sensor's hit is not ported: the room makes no sensor shape (every tb_def in server-rs passes
    // flags 0, 2, 16 or 18: isSensor, bit 1, and enableSensorEvents, bit 8, are never set; pickups, flags, gates and
    // tiles are the room's own distance checks), so it stays counted (mod.rs counts a sensor shape too)
    if sensor_hit {
        fl.unimplemented("continuous sensor hit");
    }
    if fraction < 1.0 && fl.fault != 25 {
        // 431-497 time of impact (planted fault 25: the move back skipped)
        n.impacts = 1;
        let q = nlerp(sweep.q1, sweep.q2, fraction);
        let c = lerp(sweep.c1, sweep.c2, fraction);
        let origin = sub(c, rotate_vector(q, sweep.local_center));
        let b = fl.bodies.get_mut(h).unwrap();
        b.q = q;
        b.p = offset_pos(base, origin);
        b.center = offset_pos(base, c);
        b.rotation0 = q;
        b.center0 = b.center;
        b.flags |= HAD_TOI;
        // 447-453 the time lost: its gravity
        let v = b.v;
        let time_loss = (1.0 - fraction) * dt;
        let mut dv = mul_sv(-time_loss * b.gravity_scale, gravity);
        dv.x = if b.flags & LOCK_LINEAR_X != 0 { 0.0 } else { dv.x };
        dv.y = if b.flags & LOCK_LINEAR_Y != 0 { 0.0 } else { dv.y };
        b.v = add(v, dv);
        // 455-457 the move event: the floor's reads take the body's transform
        let (p, q) = (b.p, b.q);
        // 459-496 each shape's box at the interpolated transform, then its fat box
        for sh in b.shapes.clone() {
            let spec = super::contact::spec_of(fl, fl.shapes.get(sh).unwrap());
            let s = fl.shapes.get_mut(sh).unwrap();
            let aabb = fat_shape_aabb(&s.geom, p, q, spec);
            s.aabb = aabb;
            refresh_fat(fl, sh, bullet);
        }
    } else {
        // 498-541 no time of impact: advance the body, then each shape's fat box from the box above
        let b = fl.bodies.get_mut(h).unwrap();
        b.rotation0 = b.q;
        b.center0 = b.center;
        for sh in b.shapes.clone() {
            refresh_fat(fl, sh, bullet);
        }
    }
    fl.ccd.swept += n.swept;
    fl.ccd.toi_calls += n.toi_calls;
    fl.ccd.impacts += n.impacts;
    fl.ccd.precont_calls += n.precont_calls;
    if fl.ccd_step != fl.cur_step {
        fl.ccd_step = fl.cur_step;
        fl.ccd.steps += 1;
    }
}

/// solver.c 470-494 and 513-539: the fat box grown from the box when it no longer holds it; the leaf marked moved, or
/// for a bullet b2_enlargeBulletBounds (its leaf enlarged after the bullets, tree::on_bullets)
fn refresh_fat(fl: &mut Floor, sh: i32, bullet: bool) {
    let s = fl.shapes.get_mut(sh).unwrap();
    if !aabb_contains(&s.fat, &s.aabb) {
        let m = s.margin;
        s.fat = Aabb { lx: s.aabb.lx - m, ly: s.aabb.ly - m, ux: s.aabb.ux + m, uy: s.aabb.uy + m };
        if s.proxy >= 0 {
            s.moved = true;
            super::contact::mark_moved(fl, sh);
            if !bullet {
                super::tree::on_mark_moved(fl, sh);
            }
        }
    }
}
