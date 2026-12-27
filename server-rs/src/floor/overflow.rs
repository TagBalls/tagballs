// Ported from Box2D v3.2.0 (src/contact_solver.c, src/solver.c, src/constraint_graph.c as patched by
// native/box2d/patch-box2d.sh), MIT License, Copyright (c) 2022 Erin Catto; the notice in full is floor/LICENSE-box2d.txt.
// Line numbers are this checkout's (box 1's .cache/box2d).
//! The overflow colour's contacts: the scalar solver Box2D runs single-threaded for the contacts the graph colouring
//! could not place (constraint_graph.c 92-161: a dynamic pair tries colours 0..19 (B2_DYNAMIC_COLOR_COUNT), a pair
//! with one dynamic body tries 22 down to 1 on that body alone; no free colour: B2_OVERFLOW_INDEX 23). The overflow
//! array is the colour's contactSims in array order: appended on add (constraint_graph.c 163-165), swap-removed on
//! remove (226-238), and with tb2.c's recolor (world flag 4) emptied and refilled each step in the sorted order.
//!
//! Order (solver.c 1083-1198): prepare after the coloured prepare; per sub-step the overflow warm start before the
//! colours', its push before the colours' push in each iteration, its relax before the colours' relax; its restitution
//! before the colours' in each restitution iteration; its store before the colours'. Inside each stage the overflow
//! constraints run one after another in array order, each reading the body state the previous one wrote.
//!
//! Every op as contact_solver.c writes it (grouping and order kept; no fused ops). A static body (awake index null)
//! is the identity state; a body state is written back only when its flags hold b2_dynamicFlag (a kinematic body is
//! read, never written). Hit events: tb2.c never turns them on (b2DefaultShapeDef: enableHitEvents false), so
//! sampleVelocity is haveRestitution alone and the store's hit-event block never runs.

use super::contact::{ContactSim, OVERFLOW_INDEX, TB_SIM_RIGID};
use super::math::*;
use super::solve::Ctx;
use super::{Floor, Set, Softness, DYNAMIC_FLAG};

/// b2ContactConstraintPoint (contact_solver.h)
#[derive(Clone, Copy, Debug, Default)]
pub struct Point {
    pub anchor_a: V2,
    pub anchor_b: V2,
    pub base_separation: f32,
    pub relative_velocity: f32,
    pub normal_impulse: f32,
    pub tangent_impulse: f32,
    pub total_normal_impulse: f32,
    pub normal_mass: f32,
    pub tangent_mass: f32,
    pub restitution_impulse: f32,
}

/// b2ContactConstraint (contact_solver.h): body handles instead of awake indices, with the two facts the C reads from
/// them: null (static: the dummy identity state) and dynamic (state flags: written back)
#[derive(Clone, Copy, Debug, Default)]
pub struct Cons {
    pub a: i32,
    pub b: i32,
    pub null_a: bool,
    pub null_b: bool,
    pub points: [Point; 2],
    pub normal: V2,
    pub inv_mass_a: f32,
    pub inv_mass_b: f32,
    pub inv_i_a: f32,
    pub inv_i_b: f32,
    pub friction: f32,
    pub restitution: f32,
    pub tangent_speed: f32,
    pub rolling_resistance: f32,
    pub rolling_mass: f32,
    pub rolling_impulse: f32,
    pub softness: Softness,
    pub point_count: i32,
}

/// b2BodyState's read part (v, w, dp, dq) and whether it is written back
#[derive(Clone, Copy)]
struct St {
    v: V2,
    w: f32,
    dp: V2,
    dq: Rot,
    dynamic: bool,
}
/// b2_identityBodyState (solver.h): the dummy for a static body, flags 0
const DUMMY: St = St { v: V2_ZERO, w: 0.0, dp: V2_ZERO, dq: ROT_IDENTITY, dynamic: false };
fn state(fl: &Floor, h: i32, null: bool) -> St {
    if null {
        return DUMMY;
    }
    let b = fl.bodies.get(h).unwrap();
    St { v: b.v, w: b.w, dp: b.dp, dq: b.dq, dynamic: b.flags & DYNAMIC_FLAG != 0 }
}
/// `if ( state->flags & b2_dynamicFlag ) { state->linearVelocity = v; state->angularVelocity = w; }`
fn put(fl: &mut Floor, h: i32, st: &St, v: V2, w: f32) {
    if st.dynamic {
        let b = fl.bodies.get_mut(h).unwrap();
        b.v = v;
        b.w = w;
    }
}

/// planted fault 13 (tests only): the first two overflow constraints solved in swapped order, every stage
fn order(fl: &Floor, n: usize) -> Vec<usize> {
    let mut o: Vec<usize> = (0..n).collect();
    if fl.fault == 13 && n >= 2 {
        o.swap(0, 1);
    }
    o
}

/// the overflow colour's sims (read only)
fn sims(fl: &Floor, w: i32) -> &Vec<ContactSim> {
    &fl.worlds[w as usize].as_ref().unwrap().c.colors[OVERFLOW_INDEX].sims
}

/// contact_solver.c 25-186 b2PrepareContacts_Overflow; answers the constraints and anyRestitution
pub fn prepare(fl: &mut Floor, w: i32, ctx: &Ctx) -> (Vec<Cons>, bool) {
    let list: Vec<ContactSim> = sims(fl, w).clone();
    if list.is_empty() {
        return (Vec::new(), false);
    }
    // 45
    let warm_start_scale = if ctx.warm { 1.0f32 } else { 0.0 };
    let mut any_restitution = false;
    let mut out = Vec::with_capacity(list.len());
    let mut normal_velocity: Vec<[f32; 2]> = Vec::with_capacity(list.len());
    for s in &list {
        let m = &s.manifold;
        let point_count = m.point_count;
        let null_a = fl.bodies.get(s.body_a).unwrap().set == Set::Static;
        let null_b = fl.bodies.get(s.body_b).unwrap().set == Set::Static;
        // 71-79
        let mut c = Cons {
            a: s.body_a,
            b: s.body_b,
            null_a,
            null_b,
            normal: m.normal,
            friction: s.friction,
            restitution: s.restitution,
            rolling_resistance: s.rolling_resistance,
            rolling_impulse: warm_start_scale * m.rolling_impulse,
            tangent_speed: s.tangent_speed,
            point_count,
            ..Default::default()
        };
        // 81-84 (hit events never on: see the module note)
        let have_restitution = s.restitution > 0.0;
        let sample_velocity = have_restitution;
        any_restitution = any_restitution || have_restitution;
        // 86-104
        let (mut va, mut wa, mut vb, mut wb) = (V2_ZERO, 0.0f32, V2_ZERO, 0.0f32);
        if sample_velocity {
            if !null_a {
                let b = fl.bodies.get(s.body_a).unwrap();
                va = b.v;
                wa = b.w;
            }
            if !null_b {
                let b = fl.bodies.get(s.body_b).unwrap();
                vb = b.v;
                wb = b.w;
            }
        }
        let (ma, ia, mb, ib) = (s.inv_mass_a, s.inv_i_a, s.inv_mass_b, s.inv_i_b);
        // 111-118: the rigid softness (patch-box2d.sh) only with a static body; a dynamic pair is contactSoftness
        c.softness = if null_a || null_b {
            if s.sim_flags & TB_SIM_RIGID != 0 { ctx.rigid } else { ctx.stat }
        } else {
            ctx.contact
        };
        c.inv_mass_a = ma;
        c.inv_i_a = ia;
        c.inv_mass_b = mb;
        c.inv_i_b = ib;
        // 126-129
        {
            let k = ia + ib;
            c.rolling_mass = if k > 0.0 { 1.0 / k } else { 0.0 };
        }
        let normal = c.normal;
        let tangent = v2(normal.y, -normal.x);
        let mut nv = [m.points[0].normal_velocity, m.points[1].normal_velocity];
        for j in 0..point_count as usize {
            let mp = &m.points[j];
            let cp = &mut c.points[j];
            cp.normal_impulse = warm_start_scale * mp.normal_impulse;
            cp.tangent_impulse = warm_start_scale * mp.tangent_impulse;
            cp.total_normal_impulse = 0.0;
            cp.restitution_impulse = 0.0;
            let ra = mp.anchor_a;
            let rb = mp.anchor_b;
            cp.anchor_a = ra;
            cp.anchor_b = rb;
            // 149
            cp.base_separation = mp.separation - dot(sub(rb, ra), normal);
            // 151-159
            let rna = cross(ra, normal);
            let rnb = cross(rb, normal);
            let k_normal = ((ma + mb) + (ia * rna) * rna) + (ib * rnb) * rnb;
            cp.normal_mass = if k_normal > 0.0 { 1.0 / k_normal } else { 0.0 };
            let rta = cross(ra, tangent);
            let rtb = cross(rb, tangent);
            let k_tangent = ((ma + mb) + (ia * rta) * rta) + (ib * rtb) * rtb;
            cp.tangent_mass = if k_tangent > 0.0 { 1.0 / k_tangent } else { 0.0 };
            // 162-175
            if sample_velocity {
                let vra = add(va, cross_sv(wa, ra));
                let vrb = add(vb, cross_sv(wb, rb));
                let vn = dot(normal, sub(vrb, vra));
                cp.relative_velocity = vn;
                nv[j] = vn;
            } else {
                cp.relative_velocity = 0.0;
                nv[j] = 0.0;
            }
        }
        normal_velocity.push(nv);
        out.push(c);
    }
    // mp->normalVelocity (169, 174) into the overflow's sims
    let ov = &mut fl.worlds[w as usize].as_mut().unwrap().c.colors[OVERFLOW_INDEX].sims;
    for (s, nv) in ov.iter_mut().zip(&normal_velocity) {
        s.manifold.points[0].normal_velocity = nv[0];
        s.manifold.points[1].normal_velocity = nv[1];
    }
    (out, any_restitution)
}

/// contact_solver.c 188-263 b2WarmStartContacts_Overflow
pub fn warm_start(fl: &mut Floor, cons: &mut [Cons]) {
    for i in order(fl, cons.len()) {
        let c = &mut cons[i];
        let sa = state(fl, c.a, c.null_a);
        let sb = state(fl, c.b, c.null_b);
        let (mut va, mut wa, mut vb, mut wb) = (sa.v, sa.w, sb.v, sb.w);
        let (ma, ia, mb, ib) = (c.inv_mass_a, c.inv_i_a, c.inv_mass_b, c.inv_i_b);
        let normal = c.normal;
        let tangent = v2(normal.y, -normal.x);
        for j in 0..c.point_count as usize {
            let cp = &mut c.points[j];
            let ra = cp.anchor_a;
            let rb = cp.anchor_b;
            // 236
            let p = add(mul_sv(cp.normal_impulse, normal), mul_sv(cp.tangent_impulse, tangent));
            cp.total_normal_impulse = cp.total_normal_impulse + cp.normal_impulse;
            // 240-243
            wa = wa - ia * cross(ra, p);
            va = mul_add(va, -ma, p);
            wb = wb + ib * cross(rb, p);
            vb = mul_add(vb, mb, p);
        }
        // 246-247
        wa = wa - ia * c.rolling_impulse;
        wb = wb + ib * c.rolling_impulse;
        put(fl, c.a, &sa, va, wa);
        put(fl, c.b, &sb, vb, wb);
    }
}

/// b2MulSub (math_functions.h 186): a - s * b
fn mul_sub(a: V2, s: f32, b: V2) -> V2 {
    v2(a.x - s * b.x, a.y - s * b.y)
}
/// the current separation of a point (contact_solver.c 329-330, 475-476, 639-640)
fn separation(cp: &Point, dp: V2, dqa: Rot, dqb: Rot, normal: V2) -> f32 {
    let ds = add(dp, sub(rotate_vector(dqb, cp.anchor_b), rotate_vector(dqa, cp.anchor_a)));
    cp.base_separation + dot(ds, normal)
}

/// contact_solver.c 265-394 b2PushContacts_Overflow (the solve stage: normal only, soft bias)
pub fn push(fl: &mut Floor, cons: &mut [Cons], ctx: &Ctx) {
    let inv_h = ctx.inv_h;
    let contact_speed = ctx.contact_speed;
    for i in order(fl, cons.len()) {
        let c = &mut cons[i];
        let (ma, ia, mb, ib) = (c.inv_mass_a, c.inv_i_a, c.inv_mass_b, c.inv_i_b);
        let sa = state(fl, c.a, c.null_a);
        let sb = state(fl, c.b, c.null_b);
        let (mut va, mut wa, dqa) = (sa.v, sa.w, sa.dq);
        let (mut vb, mut wb, dqb) = (sb.v, sb.w, sb.dq);
        let dp = sub(sb.dp, sa.dp);
        let normal = c.normal;
        let softness = c.softness;
        let point_count = c.point_count as usize;
        // 311
        let vnc = dot(sub(vb, va), normal);
        let mut rna = [0.0f32; 2];
        let mut rnb = [0.0f32; 2];
        let mut impulses = [0.0f32; 2];
        let mut normal_impulse = 0.0f32;
        let mut angular_a = 0.0f32;
        let mut angular_b = 0.0f32;
        for j in 0..point_count {
            let cp = &mut c.points[j];
            let ra = cp.anchor_a;
            let rb = cp.anchor_b;
            let s = separation(cp, dp, dqa, dqb, normal);
            // 332-348
            let (velocity_bias, mass_scale, impulse_scale) = if s > 0.0 {
                (s * inv_h, 1.0f32, 0.0f32)
            } else {
                (max_f((softness.mass_scale * softness.bias_rate) * s, -contact_speed), softness.mass_scale, softness.impulse_scale)
            };
            rna[j] = cross(ra, normal);
            rnb[j] = cross(rb, normal);
            // 354-359
            let mut vn = (vnc + wb * rnb[j]) - wa * rna[j];
            for k in 0..j {
                vn = vn + (((ma + mb) + (ia * rna[k]) * rna[j]) + (ib * rnb[k]) * rnb[j]) * impulses[k];
            }
            // 361-366
            let impulse = max_f((-cp.normal_mass) * (mass_scale * vn + velocity_bias) - impulse_scale * cp.normal_impulse, -cp.normal_impulse);
            cp.normal_impulse = cp.normal_impulse + impulse;
            cp.total_normal_impulse = cp.total_normal_impulse + impulse;
            impulses[j] = impulse;
            normal_impulse = normal_impulse + impulse;
            angular_a = angular_a + impulse * rna[j];
            angular_b = angular_b + impulse * rnb[j];
        }
        // 374-378
        let p = mul_sv(normal_impulse, normal);
        va = mul_sub(va, ma, p);
        wa = wa - ia * angular_a;
        vb = mul_add(vb, mb, p);
        wb = wb + ib * angular_b;
        put(fl, c.a, &sa, va, wa);
        put(fl, c.b, &sb, vb, wb);
    }
}

/// b2ClampFloat (math_functions.h 93)
fn clamp_f(a: f32, lower: f32, upper: f32) -> f32 {
    if a < lower {
        lower
    } else if a > upper {
        upper
    } else {
        a
    }
}

/// contact_solver.c 396-569 b2SolveContacts_Overflow (the relax stage: normal, rolling resistance, friction)
pub fn relax(fl: &mut Floor, cons: &mut [Cons], ctx: &Ctx) {
    let inv_h = ctx.inv_h;
    for i in order(fl, cons.len()) {
        let c = &mut cons[i];
        let (ma, ia, mb, ib) = (c.inv_mass_a, c.inv_i_a, c.inv_mass_b, c.inv_i_b);
        let sa = state(fl, c.a, c.null_a);
        let sb = state(fl, c.b, c.null_b);
        let (mut va, mut wa, dqa) = (sa.v, sa.w, sa.dq);
        let (mut vb, mut wb, dqb) = (sb.v, sb.w, sb.dq);
        let dp = sub(sb.dp, sa.dp);
        let normal = c.normal;
        let tangent = v2(normal.y, -normal.x);
        let friction = c.friction;
        let point_count = c.point_count as usize;
        let mut total_normal_impulse = 0.0f32;
        // 444-449
        let dv = sub(vb, va);
        let vnc = dot(dv, normal);
        let vtc = dot(dv, tangent) - c.tangent_speed;
        let mut normal_impulses = [0.0f32; 2];
        let mut tangent_impulses = [0.0f32; 2];
        let (mut rna, mut rnb, mut rta, mut rtb) = ([0.0f32; 2], [0.0f32; 2], [0.0f32; 2], [0.0f32; 2]);
        // 456-463
        for j in 0..point_count {
            let cp = &c.points[j];
            rna[j] = cross(cp.anchor_a, normal);
            rnb[j] = cross(cp.anchor_b, normal);
            rta[j] = cross(cp.anchor_a, tangent);
            rtb[j] = cross(cp.anchor_b, tangent);
        }
        // 465-496
        for j in 0..point_count {
            let cp = &mut c.points[j];
            let s = separation(cp, dp, dqa, dqb, normal);
            let velocity_bias = if s > 0.0 { s * inv_h } else { 0.0 };
            let mut vn = (vnc + wb * rnb[j]) - wa * rna[j];
            for k in 0..j {
                vn = vn + (((ma + mb) + (ia * rna[k]) * rna[j]) + (ib * rnb[k]) * rnb[j]) * normal_impulses[k];
            }
            let impulse = max_f((-cp.normal_mass) * (vn + velocity_bias), -cp.normal_impulse);
            cp.normal_impulse = cp.normal_impulse + impulse;
            cp.total_normal_impulse = cp.total_normal_impulse + impulse;
            normal_impulses[j] = impulse;
            total_normal_impulse = total_normal_impulse + cp.normal_impulse;
        }
        // 498-511 rolling resistance (runs for every constraint; 0 resistance clamps to [-0, 0])
        let rolling_impulse;
        {
            let mut cdot = wb - wa;
            for j in 0..point_count {
                cdot = cdot + (ia * rna[j] + ib * rnb[j]) * normal_impulses[j];
            }
            let lambda = c.rolling_impulse;
            let max_lambda = c.rolling_resistance * total_normal_impulse;
            c.rolling_impulse = clamp_f(lambda - c.rolling_mass * cdot, -max_lambda, max_lambda);
            rolling_impulse = c.rolling_impulse - lambda;
        }
        // 513-535 friction
        for j in 0..point_count {
            let mut vt = ((vtc + wb * rtb[j]) - wa * rta[j]) + (ia * rta[j] + ib * rtb[j]) * rolling_impulse;
            for k in 0..point_count {
                vt = vt + ((ia * rta[j]) * rna[k] + (ib * rtb[j]) * rnb[k]) * normal_impulses[k];
            }
            for k in 0..j {
                vt = vt + (((ma + mb) + (ia * rta[k]) * rta[j]) + (ib * rtb[k]) * rtb[j]) * tangent_impulses[k];
            }
            let cp = &mut c.points[j];
            let max_friction = friction * cp.normal_impulse;
            let impulse = clamp_f((-cp.tangent_mass) * vt, (-max_friction) - cp.tangent_impulse, max_friction - cp.tangent_impulse);
            cp.tangent_impulse = cp.tangent_impulse + impulse;
            tangent_impulses[j] = impulse;
        }
        // 537-553
        let mut normal_impulse = 0.0f32;
        let mut tangent_impulse = 0.0f32;
        let mut angular_a = rolling_impulse;
        let mut angular_b = rolling_impulse;
        for j in 0..point_count {
            normal_impulse = normal_impulse + normal_impulses[j];
            tangent_impulse = tangent_impulse + tangent_impulses[j];
            angular_a = angular_a + (normal_impulses[j] * rna[j] + tangent_impulses[j] * rta[j]);
            angular_b = angular_b + (normal_impulses[j] * rnb[j] + tangent_impulses[j] * rtb[j]);
        }
        let p = add(mul_sv(normal_impulse, normal), mul_sv(tangent_impulse, tangent));
        va = mul_sub(va, ma, p);
        wa = wa - ia * angular_a;
        vb = mul_add(vb, mb, p);
        wb = wb + ib * angular_b;
        put(fl, c.a, &sa, va, wa);
        put(fl, c.b, &sb, vb, wb);
    }
}

/// contact_solver.c 571-689 b2ApplyRestitution_Overflow (enableRestitutionPropagation false, types.c 20)
pub fn restitution(fl: &mut Floor, cons: &mut [Cons], ctx: &Ctx) {
    let threshold = ctx.restitution_threshold;
    let inv_h = ctx.inv_h;
    for i in order(fl, cons.len()) {
        let c = &mut cons[i];
        // 592
        if c.restitution == 0.0 {
            continue;
        }
        let (ma, ia, mb, ib) = (c.inv_mass_a, c.inv_i_a, c.inv_mass_b, c.inv_i_b);
        let sa = state(fl, c.a, c.null_a);
        let sb = state(fl, c.b, c.null_b);
        let (mut va, mut wa, dqa) = (sa.v, sa.w, sa.dq);
        let (mut vb, mut wb, dqb) = (sb.v, sb.w, sb.dq);
        let dp = sub(sb.dp, sa.dp);
        let normal = c.normal;
        let restitution = c.restitution;
        for j in 0..c.point_count as usize {
            let cp = &mut c.points[j];
            let ra = cp.anchor_a;
            let rb = cp.anchor_b;
            // 629-643
            let compression_impulse = cp.total_normal_impulse - cp.restitution_impulse;
            let armed = restitution > 0.0 && cp.relative_velocity < -threshold && compression_impulse > 0.0;
            let velocity_bias = if armed {
                restitution * cp.relative_velocity
            } else {
                let s = separation(cp, dp, dqa, dqb, normal);
                if s > 0.0 { s * inv_h } else { 0.0 }
            };
            // 645-649
            let vra = add(va, cross_sv(wa, ra));
            let vrb = add(vb, cross_sv(wb, rb));
            let vn = dot(sub(vrb, vra), normal);
            let mut impulse = (-cp.normal_mass) * (vn + velocity_bias);
            // 651-661
            let new_impulse = max_f(cp.normal_impulse + impulse, 0.0);
            impulse = new_impulse - cp.normal_impulse;
            let approach_impulse = min_f(max_f((-cp.normal_mass) * vn, 0.0), max_f(impulse, 0.0));
            if armed {
                let allowance = restitution * (compression_impulse + approach_impulse) - cp.restitution_impulse;
                impulse = min_f(impulse, approach_impulse + max_f(allowance, 0.0));
            }
            // 663-672
            cp.normal_impulse = cp.normal_impulse + impulse;
            cp.restitution_impulse = cp.restitution_impulse + (impulse - approach_impulse);
            cp.total_normal_impulse = cp.total_normal_impulse + impulse;
            let p = mul_sv(impulse, normal);
            va = mul_sub(va, ma, p);
            wa = wa - ia * cross(ra, p);
            vb = mul_add(vb, mb, p);
            wb = wb + ib * cross(rb, p);
        }
        put(fl, c.a, &sa, va, wa);
        put(fl, c.b, &sb, vb, wb);
    }
}

/// contact_solver.c 691-741 b2StoreImpulses_Overflow: the points the manifold has, and the rolling impulse
pub fn store(fl: &mut Floor, w: i32, cons: &[Cons]) {
    let ov = &mut fl.worlds[w as usize].as_mut().unwrap().c.colors[OVERFLOW_INDEX].sims;
    for (s, c) in ov.iter_mut().zip(cons) {
        let m = &mut s.manifold;
        for j in 0..m.point_count as usize {
            m.points[j].normal_impulse = c.points[j].normal_impulse;
            m.points[j].tangent_impulse = c.points[j].tangent_impulse;
            m.points[j].total_normal_impulse = c.points[j].total_normal_impulse;
        }
        m.rolling_impulse = c.rolling_impulse;
    }
}
