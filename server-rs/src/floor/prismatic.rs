// Ported from Box2D v3.2.0 (src/prismatic_joint.c), MIT License, Copyright (c) 2023 Erin Catto; the notice in full is
// floor/LICENSE-box2d.txt. Line numbers are this checkout's text.
//! The prismatic joint's warm start and solve (its prepare is joint.rs `prepare`, the same steps as the revolute's
//! without axialMass, prismatic_joint.c 306-362). The spring is ported (tb2.c never enables it).

use super::super::math::*;
use super::{clamp_f, inv_mul_rot, mul_sub, put, solve22, state, atan2_b2, Ctx, JointSim};
use super::super::Floor;

/// prismatic_joint.c 364-416 b2WarmStartPrismaticJoint
pub fn warm(fl: &mut Floor, j: &JointSim) {
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let r_a = rotate_vector(sa.dq, j.fa_p);
    let r_b = rotate_vector(sb.dq, j.fb_p);
    let d = add(add(sub(sb.dp, sa.dp), j.delta_center), sub(r_b, r_a));
    let mut axis_a = rotate_vector(j.fa_q, v2(1.0, 0.0));
    axis_a = rotate_vector(sa.dq, axis_a);
    let a1 = cross(add(r_a, d), axis_a);
    let a2 = cross(r_b, axis_a);
    let axial_impulse = j.spring_impulse + j.motor_impulse + j.lower_impulse - j.upper_impulse;
    let perp_a = v2(-axis_a.y, axis_a.x);
    let s1 = cross(add(r_a, d), perp_a);
    let s2 = cross(r_b, perp_a);
    let perp_impulse = j.impulse.x;
    let angle_impulse = j.impulse.y;
    let p = add(mul_sv(axial_impulse, axis_a), mul_sv(perp_impulse, perp_a));
    let l_a = axial_impulse * a1 + perp_impulse * s1 + angle_impulse;
    let l_b = axial_impulse * a2 + perp_impulse * s2 + angle_impulse;
    if sa.dynamic {
        let v = mul_sub(sa.v, m_a, p);
        let w = sa.w - i_a * l_a;
        put(fl, j.body_a, &sa, v, w);
    }
    if sb.dynamic {
        let v = mul_add(sb.v, m_b, p);
        let w = sb.w + i_b * l_b;
        put(fl, j.body_b, &sb, v, w);
    }
}

/// prismatic_joint.c 418-677 b2SolvePrismaticJoint
pub fn solve(fl: &mut Floor, j: &mut JointSim, ctx: &Ctx, use_bias: bool) {
    let (m_a, m_b, i_a, i_b) = (j.inv_mass_a, j.inv_mass_b, j.inv_i_a, j.inv_i_b);
    let sa = state(fl, j.body_a, j.index_a);
    let sb = state(fl, j.body_b, j.index_b);
    let (mut v_a, mut w_a, mut v_b, mut w_b) = (sa.v, sa.w, sb.v, sb.w);
    let q_a = mul_rot(sa.dq, j.fa_q);
    let q_b = mul_rot(sb.dq, j.fb_q);
    let rel_q = inv_mul_rot(q_a, q_b);
    let r_a = rotate_vector(sa.dq, j.fa_p);
    let r_b = rotate_vector(sb.dq, j.fb_p);
    let d = add(add(sub(sb.dp, sa.dp), j.delta_center), sub(r_b, r_a));
    let mut axis_a = rotate_vector(j.fa_q, v2(1.0, 0.0));
    axis_a = rotate_vector(sa.dq, axis_a);
    let translation = dot(axis_a, d);
    let a1 = cross(add(r_a, d), axis_a);
    let a2 = cross(r_b, axis_a);
    let k = m_a + m_b + i_a * a1 * a1 + i_b * a2 * a2;
    let axial_mass = if k > 0.0 { 1.0 / k } else { 0.0 };
    let softness = j.constraint_softness;
    if j.enable_spring {
        let c = translation - j.target;
        let bias = j.spring_softness.bias_rate * c;
        let mass_scale = j.spring_softness.mass_scale;
        let impulse_scale = j.spring_softness.impulse_scale;
        let cdot = dot(axis_a, sub(v_b, v_a)) + a2 * w_b - a1 * w_a;
        let delta_impulse = -mass_scale * axial_mass * (cdot + bias) - impulse_scale * j.spring_impulse;
        j.spring_impulse += delta_impulse;
        let p = mul_sv(delta_impulse, axis_a);
        let l_a = delta_impulse * a1;
        let l_b = delta_impulse * a2;
        v_a = mul_sub(v_a, m_a, p);
        w_a -= i_a * l_a;
        v_b = mul_add(v_b, m_b, p);
        w_b += i_b * l_b;
    }
    if j.enable_motor {
        let cdot = dot(axis_a, sub(v_b, v_a)) + a2 * w_b - a1 * w_a;
        let mut impulse = axial_mass * (j.motor_speed - cdot);
        let old_impulse = j.motor_impulse;
        let max_impulse = ctx.h * j.max_motor;
        j.motor_impulse = clamp_f(j.motor_impulse + impulse, -max_impulse, max_impulse);
        impulse = j.motor_impulse - old_impulse;
        let p = mul_sv(impulse, axis_a);
        let l_a = impulse * a1;
        let l_b = impulse * a2;
        v_a = mul_sub(v_a, m_a, p);
        w_a -= i_a * l_a;
        v_b = mul_add(v_b, m_b, p);
        w_b += i_b * l_b;
    }
    if j.enable_limit {
        let speculative_distance = 0.25 * (j.upper - j.lower);
        {
            let c = translation - j.lower;
            if c < speculative_distance {
                let (mut bias, mut mass_scale, mut impulse_scale) = (0.0f32, 1.0f32, 0.0f32);
                if c > 0.0 {
                    let safe = super::super::length_units();
                    bias = min_f(c, safe) * ctx.inv_h;
                } else if use_bias {
                    bias = softness.bias_rate * c;
                    mass_scale = softness.mass_scale;
                    impulse_scale = softness.impulse_scale;
                }
                let old_impulse = j.lower_impulse;
                let cdot = dot(axis_a, sub(v_b, v_a)) + a2 * w_b - a1 * w_a;
                let mut delta_impulse = -axial_mass * mass_scale * (cdot + bias) - impulse_scale * old_impulse;
                j.lower_impulse = max_f(old_impulse + delta_impulse, 0.0);
                delta_impulse = j.lower_impulse - old_impulse;
                let p = mul_sv(delta_impulse, axis_a);
                let l_a = delta_impulse * a1;
                let l_b = delta_impulse * a2;
                v_a = mul_sub(v_a, m_a, p);
                w_a -= i_a * l_a;
                v_b = mul_add(v_b, m_b, p);
                w_b += i_b * l_b;
            } else {
                j.lower_impulse = 0.0;
            }
        }
        {
            let c = j.upper - translation;
            if c < speculative_distance {
                let (mut bias, mut mass_scale, mut impulse_scale) = (0.0f32, 1.0f32, 0.0f32);
                if c > 0.0 {
                    let safe = super::super::length_units();
                    bias = min_f(c, safe) * ctx.inv_h;
                } else if use_bias {
                    bias = softness.bias_rate * c;
                    mass_scale = softness.mass_scale;
                    impulse_scale = softness.impulse_scale;
                }
                let old_impulse = j.upper_impulse;
                let cdot = dot(axis_a, sub(v_a, v_b)) + a1 * w_a - a2 * w_b;
                let mut delta_impulse = -axial_mass * mass_scale * (cdot + bias) - impulse_scale * old_impulse;
                j.upper_impulse = max_f(old_impulse + delta_impulse, 0.0);
                delta_impulse = j.upper_impulse - old_impulse;
                let p = mul_sv(delta_impulse, axis_a);
                let l_a = delta_impulse * a1;
                let l_b = delta_impulse * a2;
                v_a = mul_add(v_a, m_a, p);
                w_a += i_a * l_a;
                v_b = mul_sub(v_b, m_b, p);
                w_b -= i_b * l_b;
            } else {
                j.upper_impulse = 0.0;
            }
        }
    }
    // 610-665 the perpendicular and angular constraints
    {
        let perp_a = v2(-axis_a.y, axis_a.x);
        let s1 = cross(add(d, r_a), perp_a);
        let s2 = cross(r_b, perp_a);
        let cdot = v2(dot(perp_a, sub(v_b, v_a)) + s2 * w_b - s1 * w_a, w_b - w_a);
        let mut bias = V2_ZERO;
        let mut mass_scale = 1.0f32;
        let mut impulse_scale = 0.0f32;
        if use_bias {
            let c = v2(dot(perp_a, d), atan2_b2(rel_q.s, rel_q.c));
            bias = mul_sv(softness.bias_rate, c);
            mass_scale = softness.mass_scale;
            impulse_scale = softness.impulse_scale;
        }
        let k11 = m_a + m_b + i_a * s1 * s1 + i_b * s2 * s2;
        let k12 = i_a * s1 + i_b * s2;
        let mut k22 = i_a + i_b;
        if k22 == 0.0 {
            k22 = 1.0;
        }
        // K = { { k11, k12 }, { k12, k22 } }: cx = (k11, k12), cy = (k12, k22)
        let b = solve22(k11, k12, k12, k22, add(cdot, bias));
        let delta_impulse = v2(-mass_scale * b.x - impulse_scale * j.impulse.x, -mass_scale * b.y - impulse_scale * j.impulse.y);
        j.impulse.x += delta_impulse.x;
        j.impulse.y += delta_impulse.y;
        let p = mul_sv(delta_impulse.x, perp_a);
        let l_a = delta_impulse.x * s1 + delta_impulse.y;
        let l_b = delta_impulse.x * s2 + delta_impulse.y;
        v_a = mul_sub(v_a, m_a, p);
        w_a -= i_a * l_a;
        v_b = mul_add(v_b, m_b, p);
        w_b += i_b * l_b;
    }
    put(fl, j.body_a, &sa, v_a, w_a);
    put(fl, j.body_b, &sb, v_b, w_b);
}
