// Ported from Box2D v3.2.0 (src/contact_solver_wide.inl as patched by native/box2d/patch-box2d.sh and onepoint.patch),
// MIT License, Copyright (c) 2022 Erin Catto; the notice in full is floor/LICENSE-box2d.txt.
//! The two-point path of the push and relax stages: the code a wide constraint runs when any of its 8 lanes has a
//! second manifold point (b2AllZeroW(c->twoPointMask) false). Every lane of such a constraint runs it, a one-point
//! lane included: its second point's masses are zero (prepare: normalMass2 and tangentMass2 blended to 0), so its
//! terms add zeros, whose signs this path keeps as the C does. Each lane op for op as the wide code does it on that
//! lane; b2MulAddW(a, b, c) is a + b * c and b2MulSubW(a, b, c) a - b * c, never fused (build.rs: -ffp-contract=off).
//! Rolling resistance is never set by tb2 (counted in prepare), so its block is not here.

use super::{crossw, gather, maxw, minw, scatter, separation, soft, Ctx, Lane};
use super::super::Floor;

/// contact_solver_wide.inl 1738-1831 b2PushContacts_Wide, the two-point path. fault 8 (tests only): the second
/// point's normal velocity without the first point's coupling (k21).
pub fn push_two(fl: &mut Floor, c: &mut Lane, ctx: &Ctx) {
    let neg_speed = -ctx.contact_speed;
    let mut ba = gather(fl, c.a, c.static_a);
    let mut bb = gather(fl, c.b, c.static_b);
    let (bias_rate, mass_scale, impulse_scale) = soft(c, ctx);
    let n = c.normal;
    let point = |k: usize, ba: &_, bb: &_| {
        let s = separation(c, k, ba, bb);
        let separated = s > 0.0;
        let spec_bias = s * ctx.inv_h;
        let overlap_bias = maxw(bias_rate * s, neg_speed);
        let velocity_bias = if separated { spec_bias } else { overlap_bias };
        let mass_scale_k = if separated { 1.0 } else { mass_scale };
        let impulse_scale_k = if separated { 0.0 } else { impulse_scale };
        (velocity_bias, mass_scale_k, impulse_scale_k)
    };
    let (velocity_bias1, mass_scale1, impulse_scale1) = point(0, &ba, &bb);
    let (velocity_bias2, mass_scale2, impulse_scale2) = point(1, &ba, &bb);
    let (a1, b1, a2, b2) = (c.anchor_a[0], c.anchor_b[0], c.anchor_a[1], c.anchor_b[1]);
    let rn_a1 = crossw(a1.x, a1.y, n.x, n.y);
    let rn_b1 = crossw(b1.x, b1.y, n.x, n.y);
    let rn_a2 = crossw(a2.x, a2.y, n.x, n.y);
    let rn_b2 = crossw(b2.x, b2.y, n.x, n.y);
    let k21 = (c.inv_mass_a + c.inv_mass_b) + ((c.inv_i_a * rn_a1) * rn_a2 + (c.inv_i_b * rn_b1) * rn_b2);
    let dn = (bb.v.x - ba.v.x) * n.x + (bb.v.y - ba.v.y) * n.y;
    let vn1 = dn + (bb.w * rn_b1 - ba.w * rn_a1);
    let mut vn2 = dn + (bb.w * rn_b2 - ba.w * rn_a2);
    let neg_impulse1 = c.normal_mass[0] * (mass_scale1 * vn1 + velocity_bias1) + impulse_scale1 * c.normal_impulse[0];
    let impulse1 = maxw(-neg_impulse1, -c.normal_impulse[0]);
    c.normal_impulse[0] = c.normal_impulse[0] + impulse1;
    c.total_normal_impulse[0] = c.total_normal_impulse[0] + impulse1;
    if fl.fault != 8 {
        vn2 = vn2 + k21 * impulse1;
    }
    let neg_impulse2 = c.normal_mass[1] * (mass_scale2 * vn2 + velocity_bias2) + impulse_scale2 * c.normal_impulse[1];
    let impulse2 = maxw(-neg_impulse2, -c.normal_impulse[1]);
    c.normal_impulse[1] = c.normal_impulse[1] + impulse2;
    c.total_normal_impulse[1] = c.total_normal_impulse[1] + impulse2;
    let impulse = impulse1 + impulse2;
    let px = impulse * n.x;
    let py = impulse * n.y;
    let angular_a = impulse1 * rn_a1 + impulse2 * rn_a2;
    let angular_b = impulse1 * rn_b1 + impulse2 * rn_b2;
    ba.v.x = ba.v.x - c.inv_mass_a * px;
    ba.v.y = ba.v.y - c.inv_mass_a * py;
    ba.w = ba.w - c.inv_i_a * angular_a;
    bb.v.x = bb.v.x + c.inv_mass_b * px;
    bb.v.y = bb.v.y + c.inv_mass_b * py;
    bb.w = bb.w + c.inv_i_b * angular_b;
    scatter(fl, c.a, c.static_a, &ba);
    scatter(fl, c.b, c.static_b, &bb);
}

/// contact_solver_wide.inl 1918-2053 b2SolveContacts_Wide (relax), the two-point path (no rolling resistance)
pub fn relax_two(fl: &mut Floor, c: &mut Lane, ctx: &Ctx) {
    let mut ba = gather(fl, c.a, c.static_a);
    let mut bb = gather(fl, c.b, c.static_b);
    let n = c.normal;
    // b2RightPerpW
    let t = super::super::math::v2(n.y, -n.x);
    let velocity_bias1 = maxw(0.0, separation(c, 0, &ba, &bb) * ctx.inv_h);
    let velocity_bias2 = maxw(0.0, separation(c, 1, &ba, &bb) * ctx.inv_h);
    let (a1, b1, a2, b2) = (c.anchor_a[0], c.anchor_b[0], c.anchor_a[1], c.anchor_b[1]);
    let rn_a1 = crossw(a1.x, a1.y, n.x, n.y);
    let rn_b1 = crossw(b1.x, b1.y, n.x, n.y);
    let rn_a2 = crossw(a2.x, a2.y, n.x, n.y);
    let rn_b2 = crossw(b2.x, b2.y, n.x, n.y);
    let rt_a1 = crossw(a1.x, a1.y, t.x, t.y);
    let rt_b1 = crossw(b1.x, b1.y, t.x, t.y);
    let rt_a2 = crossw(a2.x, a2.y, t.x, t.y);
    let rt_b2 = crossw(b2.x, b2.y, t.x, t.y);
    let wn_a1 = c.inv_i_a * rn_a1;
    let wn_b1 = c.inv_i_b * rn_b1;
    let wn_a2 = c.inv_i_a * rn_a2;
    let wn_b2 = c.inv_i_b * rn_b2;
    let wt_a1 = c.inv_i_a * rt_a1;
    let wt_b1 = c.inv_i_b * rt_b1;
    let inv_mass = c.inv_mass_a + c.inv_mass_b;
    let k21 = inv_mass + (wn_a1 * rn_a2 + wn_b1 * rn_b2);
    let k31 = wn_a1 * rt_a1 + wn_b1 * rt_b1;
    let k32 = wn_a2 * rt_a1 + wn_b2 * rt_b1;
    let k41 = wn_a1 * rt_a2 + wn_b1 * rt_b2;
    let k42 = wn_a2 * rt_a2 + wn_b2 * rt_b2;
    let k43 = inv_mass + (wt_a1 * rt_a2 + wt_b1 * rt_b2);
    let dvx = bb.v.x - ba.v.x;
    let dvy = bb.v.y - ba.v.y;
    let dn = dvx * n.x + dvy * n.y;
    let dt = (dvx * t.x + dvy * t.y) - c.tangent_speed;
    let vn1 = dn + (bb.w * rn_b1 - ba.w * rn_a1);
    let mut vn2 = dn + (bb.w * rn_b2 - ba.w * rn_a2);
    let mut vt1 = dt + (bb.w * rt_b1 - ba.w * rt_a1);
    let mut vt2 = dt + (bb.w * rt_b2 - ba.w * rt_a2);
    let normal_impulse1 = maxw(-(c.normal_mass[0] * (vn1 + velocity_bias1)), -c.normal_impulse[0]);
    c.normal_impulse[0] = c.normal_impulse[0] + normal_impulse1;
    c.total_normal_impulse[0] = c.total_normal_impulse[0] + normal_impulse1;
    vn2 = vn2 + k21 * normal_impulse1;
    let normal_impulse2 = maxw(-(c.normal_mass[1] * (vn2 + velocity_bias2)), -c.normal_impulse[1]);
    c.normal_impulse[1] = c.normal_impulse[1] + normal_impulse2;
    c.total_normal_impulse[1] = c.total_normal_impulse[1] + normal_impulse2;
    vt1 = (vt1 + k31 * normal_impulse1) + k32 * normal_impulse2;
    vt2 = (vt2 + k41 * normal_impulse1) + k42 * normal_impulse2;
    let mut angular_a = normal_impulse1 * rn_a1 + normal_impulse2 * rn_a2;
    let mut angular_b = normal_impulse1 * rn_b1 + normal_impulse2 * rn_b2;
    let max_friction1 = c.friction * c.normal_impulse[0];
    let mut tangent_impulse1 = -(c.tangent_mass[0] * vt1);
    tangent_impulse1 = maxw((-max_friction1) - c.tangent_impulse[0], minw(tangent_impulse1, max_friction1 - c.tangent_impulse[0]));
    c.tangent_impulse[0] = c.tangent_impulse[0] + tangent_impulse1;
    vt2 = vt2 + k43 * tangent_impulse1;
    let max_friction2 = c.friction * c.normal_impulse[1];
    let mut tangent_impulse2 = -(c.tangent_mass[1] * vt2);
    tangent_impulse2 = maxw((-max_friction2) - c.tangent_impulse[1], minw(tangent_impulse2, max_friction2 - c.tangent_impulse[1]));
    c.tangent_impulse[1] = c.tangent_impulse[1] + tangent_impulse2;
    angular_a = angular_a + (tangent_impulse1 * rt_a1 + tangent_impulse2 * rt_a2);
    angular_b = angular_b + (tangent_impulse1 * rt_b1 + tangent_impulse2 * rt_b2);
    let normal_impulse = normal_impulse1 + normal_impulse2;
    let tangent_impulse = tangent_impulse1 + tangent_impulse2;
    let px = normal_impulse * n.x + tangent_impulse * t.x;
    let py = normal_impulse * n.y + tangent_impulse * t.y;
    ba.v.x = ba.v.x - c.inv_mass_a * px;
    ba.v.y = ba.v.y - c.inv_mass_a * py;
    ba.w = ba.w - c.inv_i_a * angular_a;
    bb.v.x = bb.v.x + c.inv_mass_b * px;
    bb.v.y = bb.v.y + c.inv_mass_b * py;
    bb.w = bb.w + c.inv_i_b * angular_b;
    scatter(fl, c.a, c.static_a, &ba);
    scatter(fl, c.b, c.static_b, &bb);
}
