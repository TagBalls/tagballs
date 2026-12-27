// Ported from Box2D v3.2.0 (src/contact_solver_wide.inl as patched by native/box2d/patch-box2d.sh and onepoint.patch,
// src/solver.c), MIT License, Copyright (c) 2022 Erin Catto; the notice in full is floor/LICENSE-box2d.txt.
//! The contact solver for the graph colours (M1b): the path Box2D takes for every coloured contact is the wide one
//! (solver.c 856-926 b2ExecuteBlock: b2PrepareContacts_Wide, b2WarmStartContacts_Wide, b2PushContacts_Wide (the
//! "solve" stage), b2SolveContacts_Wide (the "relax" stage), b2ApplyRestitution_Wide, b2StoreImpulses_Wide). On the
//! build box (x86_64 with AVX2) a wide constraint is 8 lanes (contact_solver_w8.c; build.rs 4-12), filled with a
//! colour's contacts in array order, 8 at a time.
//!
//! Each lane is computed here on its own, op for op as the wide code does it on that lane: the lanes of one colour never
//! share a dynamic body (constraint_graph.c), so the order lanes are written back does not matter. What a lane cannot
//! know alone is a test over the whole wide constraint; those are taken over the same groups of 8: b2AnyTrueW(twoPointMask)
//! in the warm start, b2AllZeroW(twoPointMask) in push and relax, b2AllZeroW(rollingResistance) in relax,
//! b2AnyTrueW(restitution > 0) in prepare and b2AllZeroW(restitution) in restitution. A static body is lane index 0:
//! the identity state (b2_identityBodyState), never written back. SIMD min and max are `a < b ? a : b` and
//! `a > b ? a : b` (minps/maxps: the second operand when equal or unordered); b2MulAddW(a, b, c) is a + b*c, not fused.
//!
//! The two-point path of push and relax (a constraint with any lane of two points: polygon pairs) is solve2.rs.
//! The overflow colour's scalar solver (b2*_Overflow, contact_solver.c) is overflow.rs. Not ported here, counted by
//! name when met: rolling resistance in the wide path (tb2 never sets it).

use super::contact::{ContactSim, GRAPH_COLOR_COUNT, TB_SIM_RIGID};
use super::math::*;
use super::{Floor, Set, Softness};

/// the two-point path of push and relax (solve2.rs)
#[path = "solve2.rs"]
mod two;

/// the build box's lane count (simd.c b2GetSIMDWidth on an AVX2 CPU)
pub const LANES: usize = 8;

#[cfg(not(floor_only))]
extern "C" {
    /// simd.c 86: A's width, process-wide, picked at first use. The room never overrides it for a world (no
    /// b2World_EnableSSE2Fallback, physics_world.c 1803, in tb2.c or the room).
    fn b2GetSIMDWidth() -> i32;
}
thread_local! {
    /// tests only: the width to answer instead of A's (0: A's)
    static LANES_AS_IF: std::cell::Cell<i32> = const { std::cell::Cell::new(0) };
}
/// tests only: answer width w as A's on this thread (0: A's own again)
pub fn set_lanes_as_if(w: i32) {
    LANES_AS_IF.with(|c| c.set(w));
}
/// A's contact solver width (4 or 8)
pub fn engine_lanes() -> i32 {
    let w = LANES_AS_IF.with(|c| c.get());
    // (floor-only: no A; the floor's own width)
    #[cfg(floor_only)]
    return if w != 0 { w } else { LANES as i32 };
    #[cfg(not(floor_only))]
    if w != 0 { w } else { unsafe { b2GetSIMDWidth() } }
}
/// the name counted as unimplemented on every step when A solves contacts at width a (None: 4 or 8)
pub fn lanes_unimplemented(a: i32) -> Option<&'static str> {
    match a {
        4 | 8 => None,
        _ => Some("contact solver width not 4 or 8"),
    }
}
/// the note counted on every step when A solves contacts 4 wide (the floor runs 8: the same bits, measured; see above)
pub fn lanes_note(a: i32) -> Option<&'static str> {
    (a == 4).then_some("contact solver width 4 (A 4 lanes, the floor 8; the same bits on the core set)")
}

#[inline(always)]
fn minw(a: f32, b: f32) -> f32 {
    if a < b { a } else { b }
}
#[inline(always)]
fn maxw(a: f32, b: f32) -> f32 {
    if a > b { a } else { b }
}
#[inline(always)]
fn crossw(ax: f32, ay: f32, bx: f32, by: f32) -> f32 {
    ax * by - ay * bx
}

/// one lane of b2ContactConstraintWide (contact_solver_wide.inl)
#[derive(Clone, Copy, Debug, Default)]
pub struct Lane {
    pub a: i32,
    pub b: i32,
    pub static_a: bool,
    pub static_b: bool,
    pub rigid: bool,
    pub inv_mass_a: f32,
    pub inv_mass_b: f32,
    pub inv_i_a: f32,
    pub inv_i_b: f32,
    pub normal: V2,
    pub friction: f32,
    pub tangent_speed: f32,
    pub rolling_resistance: f32,
    pub rolling_impulse: f32,
    pub restitution: f32,
    pub anchor_a: [V2; 2],
    pub anchor_b: [V2; 2],
    pub base_separation: [f32; 2],
    pub normal_impulse: [f32; 2],
    pub tangent_impulse: [f32; 2],
    pub total_normal_impulse: [f32; 2],
    pub relative_velocity: [f32; 2],
    pub restitution_impulse: [f32; 2],
    pub normal_mass: [f32; 2],
    pub tangent_mass: [f32; 2],
    pub two_point: bool,
}

/// b2BodyState as a lane reads it (v, w, dp, dq)
#[derive(Clone, Copy)]
struct St {
    v: V2,
    w: f32,
    dp: V2,
    dq: Rot,
}
const IDENTITY: St = St { v: V2_ZERO, w: 0.0, dp: V2_ZERO, dq: ROT_IDENTITY };
fn gather(fl: &Floor, h: i32, is_static: bool) -> St {
    if is_static {
        return IDENTITY;
    }
    let b = fl.bodies.get(h).unwrap();
    St { v: b.v, w: b.w, dp: b.dp, dq: b.dq }
}
fn scatter(fl: &mut Floor, h: i32, is_static: bool, s: &St) {
    if is_static {
        return;
    }
    let b = fl.bodies.get_mut(h).unwrap();
    b.v = s.v;
    b.w = s.w;
}

pub struct Ctx {
    pub inv_h: f32,
    pub contact_speed: f32,
    pub restitution_threshold: f32,
    pub contact: Softness,
    pub stat: Softness,
    pub rigid: Softness,
    pub warm: bool,
}

/// the active colours' lanes, colour by colour (solver.c 1319-1383: colours 0..22 with contacts, in index order)
pub fn prepare(fl: &mut Floor, w: i32, ctx: &Ctx) -> (Vec<Vec<Lane>>, bool) {
    let mut colors = Vec::new();
    let mut any_restitution = false;
    let sims: Vec<Vec<ContactSim>> = {
        let c = &fl.worlds[w as usize].as_ref().unwrap().c;
        (0..GRAPH_COLOR_COUNT - 1).map(|k| c.colors[k].sims.clone()).filter(|v| !v.is_empty()).collect()
    };
    let ws = if ctx.warm { 1.0f32 } else { 0.0 };
    let mut ci = 0;
    for list in sims {
        let mut lanes: Vec<Lane> = Vec::with_capacity(list.len());
        for s in &list {
            let (ba, bb) = (fl.bodies.get(s.body_a).unwrap(), fl.bodies.get(s.body_b).unwrap());
            let m = &s.manifold;
            let mut l = Lane {
                a: s.body_a,
                b: s.body_b,
                static_a: ba.set == Set::Static,
                static_b: bb.set == Set::Static,
                rigid: s.sim_flags & TB_SIM_RIGID != 0,
                inv_mass_a: s.inv_mass_a,
                inv_mass_b: s.inv_mass_b,
                inv_i_a: s.inv_i_a,
                inv_i_b: s.inv_i_b,
                normal: m.normal,
                friction: s.friction,
                tangent_speed: s.tangent_speed,
                rolling_resistance: s.rolling_resistance,
                rolling_impulse: ws * m.rolling_impulse,
                restitution: s.restitution,
                two_point: m.point_count as f32 > 1.0,
                ..Default::default()
            };
            if l.rolling_resistance != 0.0 {
                fl.unimplemented("rolling resistance");
            }
            let n = l.normal;
            let tangent = v2(n.y, -n.x);
            for k in 0..2 {
                let p = &m.points[k];
                l.anchor_a[k] = p.anchor_a;
                l.anchor_b[k] = p.anchor_b;
                let offset = (p.anchor_b.x - p.anchor_a.x) * n.x + (p.anchor_b.y - p.anchor_a.y) * n.y;
                l.base_separation[k] = p.separation - offset;
                l.normal_impulse[k] = ws * p.normal_impulse;
                l.tangent_impulse[k] = ws * p.tangent_impulse;
                l.total_normal_impulse[k] = 0.0;
                l.relative_velocity[k] = 0.0;
                l.restitution_impulse[k] = 0.0;
                let (ra, rb) = (l.anchor_a[k], l.anchor_b[k]);
                let rna = crossw(ra.x, ra.y, n.x, n.y);
                let rnb = crossw(rb.x, rb.y, n.x, n.y);
                let mut kk = l.inv_mass_a + l.inv_mass_b;
                kk = kk + l.inv_i_a * (rna * rna);
                kk = kk + l.inv_i_b * (rnb * rnb);
                l.normal_mass[k] = if kk > 0.0 { 1.0 / kk } else { 0.0 };
                let rta = crossw(ra.x, ra.y, tangent.x, tangent.y);
                let rtb = crossw(rb.x, rb.y, tangent.x, tangent.y);
                let mut kt = l.inv_mass_a + l.inv_mass_b;
                kt = kt + l.inv_i_a * (rta * rta);
                kt = kt + l.inv_i_b * (rtb * rtb);
                l.tangent_mass[k] = if kt > 0.0 { 1.0 / kt } else { 0.0 };
            }
            if !l.two_point {
                l.normal_mass[1] = 0.0;
                l.tangent_mass[1] = 0.0;
            }
            lanes.push(l);
        }
        for (g, group) in list.chunks(LANES).enumerate() {
            let have = group.iter().any(|s| s.restitution > 0.0);
            any_restitution |= have;
            if !have {
                continue;
            }
            for (j, s) in group.iter().enumerate() {
                let li = g * LANES + j;
                let l = lanes[li];
                let ba = gather(fl, l.a, l.static_a);
                let bb = gather(fl, l.b, l.static_b);
                for k in 0..2 {
                    let (ra, rb) = (l.anchor_a[k], l.anchor_b[k]);
                    let dvx = (bb.v.x - bb.w * rb.y) - (ba.v.x - ba.w * ra.y);
                    let dvy = (bb.v.y + bb.w * rb.x) - (ba.v.y + ba.w * ra.x);
                    let vn = dvx * l.normal.x + dvy * l.normal.y;
                    lanes[li].relative_velocity[k] = vn;
                    if s.manifold.point_count > k as i32 {
                        let c = &mut fl.worlds[w as usize].as_mut().unwrap().c;
                        let real = (0..GRAPH_COLOR_COUNT - 1).filter(|&x| !c.colors[x].sims.is_empty()).nth(ci).unwrap();
                        c.colors[real].sims[li].manifold.points[k].normal_velocity = vn;
                    }
                }
            }
        }
        colors.push(lanes);
        ci += 1;
    }
    (colors, any_restitution)
}

/// contact_solver_wide.inl 1596-1657
pub fn warm_start(fl: &mut Floor, lanes: &mut [Lane]) {
    let groups: Vec<bool> = lanes.chunks(LANES).map(|g| g.iter().any(|l| l.two_point)).collect();
    for (i, c) in lanes.iter_mut().enumerate() {
        let any_two = groups[i / LANES];
        let mut ba = gather(fl, c.a, c.static_a);
        let mut bb = gather(fl, c.b, c.static_b);
        let tx = c.normal.y;
        let ty = 0.0 - c.normal.x;
        for k in 0..(if any_two { 2 } else { 1 }) {
            let (ra, rb) = (c.anchor_a[k], c.anchor_b[k]);
            let px = c.normal_impulse[k] * c.normal.x + c.tangent_impulse[k] * tx;
            let py = c.normal_impulse[k] * c.normal.y + c.tangent_impulse[k] * ty;
            ba.w = ba.w - c.inv_i_a * crossw(ra.x, ra.y, px, py);
            ba.v.x = ba.v.x - c.inv_mass_a * px;
            ba.v.y = ba.v.y - c.inv_mass_a * py;
            bb.w = bb.w + c.inv_i_b * crossw(rb.x, rb.y, px, py);
            bb.v.x = bb.v.x + c.inv_mass_b * px;
            bb.v.y = bb.v.y + c.inv_mass_b * py;
            c.total_normal_impulse[k] = c.total_normal_impulse[k] + c.normal_impulse[k];
        }
        ba.w = ba.w - c.inv_i_a * c.rolling_impulse;
        bb.w = bb.w + c.inv_i_b * c.rolling_impulse;
        scatter(fl, c.a, c.static_a, &ba);
        scatter(fl, c.b, c.static_b, &bb);
    }
}

fn soft(c: &Lane, ctx: &Ctx) -> (f32, f32, f32) {
    // b2SoftMaskW(indexA, indexB): a static body in the lane; then the tb2 rigid mask (patch-box2d.sh)
    let st = c.static_a || c.static_b;
    let s = if c.rigid {
        ctx.rigid
    } else if st {
        ctx.stat
    } else {
        ctx.contact
    };
    (s.mass_scale * s.bias_rate, s.mass_scale, s.impulse_scale)
}
fn separation(c: &Lane, k: usize, ba: &St, bb: &St) -> f32 {
    let dp = v2(bb.dp.x - ba.dp.x, bb.dp.y - ba.dp.y);
    let (a, b) = (c.anchor_a[k], c.anchor_b[k]);
    let rsa = v2(ba.dq.c * a.x - ba.dq.s * a.y, ba.dq.s * a.x + ba.dq.c * a.y);
    let rsb = v2(bb.dq.c * b.x - bb.dq.s * b.y, bb.dq.s * b.x + bb.dq.c * b.y);
    let ds = v2(dp.x + (rsb.x - rsa.x), dp.y + (rsb.y - rsa.y));
    (c.normal.x * ds.x + c.normal.y * ds.y) + c.base_separation[k]
}

/// contact_solver_wide.inl 1659-1745 b2PushContacts_Wide, its one-point path (onepoint.patch)
pub fn push(fl: &mut Floor, lanes: &mut [Lane], ctx: &Ctx) {
    let neg_speed = -ctx.contact_speed;
    let groups: Vec<bool> = lanes.chunks(LANES).map(|g| g.iter().any(|l| l.two_point)).collect();
    for (i, c) in lanes.iter_mut().enumerate() {
        if groups[i / LANES] {
            two::push_two(fl, c, ctx);
            continue;
        }
        let mut ba = gather(fl, c.a, c.static_a);
        let mut bb = gather(fl, c.b, c.static_b);
        let (bias_rate, mass_scale, impulse_scale) = soft(c, ctx);
        let n = c.normal;
        let s = separation(c, 0, &ba, &bb);
        let separated = s > 0.0;
        let spec_bias = s * ctx.inv_h;
        let overlap_bias = maxw(bias_rate * s, neg_speed);
        let velocity_bias = if separated { spec_bias } else { overlap_bias };
        let mass_scale1 = if separated { 1.0 } else { mass_scale };
        let impulse_scale1 = if separated { 0.0 } else { impulse_scale };
        let (ra, rb) = (c.anchor_a[0], c.anchor_b[0]);
        let rna = crossw(ra.x, ra.y, n.x, n.y);
        let rnb = crossw(rb.x, rb.y, n.x, n.y);
        let dn = (bb.v.x - ba.v.x) * n.x + (bb.v.y - ba.v.y) * n.y;
        let vn = dn + (bb.w * rnb - ba.w * rna);
        let neg_impulse = c.normal_mass[0] * (mass_scale1 * vn + velocity_bias) + impulse_scale1 * c.normal_impulse[0];
        let impulse = maxw(-neg_impulse, -c.normal_impulse[0]);
        c.normal_impulse[0] = c.normal_impulse[0] + impulse;
        c.total_normal_impulse[0] = c.total_normal_impulse[0] + impulse;
        let px = impulse * n.x;
        let py = impulse * n.y;
        let ang_a = impulse * rna;
        let ang_b = impulse * rnb;
        ba.v.x = ba.v.x - c.inv_mass_a * px;
        ba.v.y = ba.v.y - c.inv_mass_a * py;
        ba.w = ba.w - c.inv_i_a * ang_a;
        bb.v.x = bb.v.x + c.inv_mass_b * px;
        bb.v.y = bb.v.y + c.inv_mass_b * py;
        bb.w = bb.w + c.inv_i_b * ang_b;
        scatter(fl, c.a, c.static_a, &ba);
        scatter(fl, c.b, c.static_b, &bb);
    }
}

/// contact_solver_wide.inl 1834-1918 b2SolveContacts_Wide (the relax stage), its one-point path
pub fn relax(fl: &mut Floor, lanes: &mut [Lane], ctx: &Ctx) {
    let groups: Vec<bool> = lanes.chunks(LANES).map(|g| g.iter().any(|l| l.two_point)).collect();
    for (i, c) in lanes.iter_mut().enumerate() {
        if groups[i / LANES] {
            two::relax_two(fl, c, ctx);
            continue;
        }
        let mut ba = gather(fl, c.a, c.static_a);
        let mut bb = gather(fl, c.b, c.static_b);
        let n = c.normal;
        let t = v2(n.y, -n.x);
        let s = separation(c, 0, &ba, &bb);
        let velocity_bias = maxw(0.0, s * ctx.inv_h);
        let (ra, rb) = (c.anchor_a[0], c.anchor_b[0]);
        let rna = crossw(ra.x, ra.y, n.x, n.y);
        let rnb = crossw(rb.x, rb.y, n.x, n.y);
        let rta = crossw(ra.x, ra.y, t.x, t.y);
        let rtb = crossw(rb.x, rb.y, t.x, t.y);
        let wna = c.inv_i_a * rna;
        let wnb = c.inv_i_b * rnb;
        let k31 = wna * rta + wnb * rtb;
        let dv = v2(bb.v.x - ba.v.x, bb.v.y - ba.v.y);
        let dn = dv.x * n.x + dv.y * n.y;
        let dt = (dv.x * t.x + dv.y * t.y) - c.tangent_speed;
        let vn = dn + (bb.w * rnb - ba.w * rna);
        let mut vt = dt + (bb.w * rtb - ba.w * rta);
        let normal_impulse = maxw(-(c.normal_mass[0] * (vn + velocity_bias)), -c.normal_impulse[0]);
        c.normal_impulse[0] = c.normal_impulse[0] + normal_impulse;
        c.total_normal_impulse[0] = c.total_normal_impulse[0] + normal_impulse;
        vt = vt + k31 * normal_impulse;
        let mut ang_a = normal_impulse * rna;
        let mut ang_b = normal_impulse * rnb;
        let max_friction = c.friction * c.normal_impulse[0];
        let mut tangent_impulse = -(c.tangent_mass[0] * vt);
        tangent_impulse = maxw((-max_friction) - c.tangent_impulse[0], minw(tangent_impulse, max_friction - c.tangent_impulse[0]));
        c.tangent_impulse[0] = c.tangent_impulse[0] + tangent_impulse;
        ang_a = ang_a + tangent_impulse * rta;
        ang_b = ang_b + tangent_impulse * rtb;
        let px = normal_impulse * n.x + tangent_impulse * t.x;
        let py = normal_impulse * n.y + tangent_impulse * t.y;
        ba.v.x = ba.v.x - c.inv_mass_a * px;
        ba.v.y = ba.v.y - c.inv_mass_a * py;
        ba.w = ba.w - c.inv_i_a * ang_a;
        bb.v.x = bb.v.x + c.inv_mass_b * px;
        bb.v.y = bb.v.y + c.inv_mass_b * py;
        bb.w = bb.w + c.inv_i_b * ang_b;
        scatter(fl, c.a, c.static_a, &ba);
        scatter(fl, c.b, c.static_b, &bb);
    }
}

/// restitution blocks whose point's relative normal velocity equalled minus the threshold exactly (read by tests)
pub static AT_THRESHOLD: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// contact_solver_wide.inl 2056-2191 b2ApplyRestitution_Wide (enableRestitutionPropagation false, types.c 20): both
/// point blocks run for every lane of a constraint with any restitution
pub fn restitution(fl: &mut Floor, lanes: &mut [Lane], ctx: &Ctx) {
    let neg_threshold = -ctx.restitution_threshold;
    let groups: Vec<bool> = lanes.chunks(LANES).map(|g| g.iter().all(|l| l.restitution == 0.0)).collect();
    for (i, c) in lanes.iter_mut().enumerate() {
        if groups[i / LANES] {
            continue;
        }
        let mut ba = gather(fl, c.a, c.static_a);
        let mut bb = gather(fl, c.b, c.static_b);
        let mask = c.restitution > 0.0;
        for k in 0..2 {
            let nm = if mask { c.normal_mass[k] } else { 0.0 };
            let (ra, rb) = (c.anchor_a[k], c.anchor_b[k]);
            let compression = c.total_normal_impulse[k] - c.restitution_impulse[k];
            let armed = mask && c.relative_velocity[k] < neg_threshold && compression > 0.0;
            if mask && c.relative_velocity[k] == neg_threshold {
                // (tests: how often a point met the threshold exactly; counts only, no effect)
                AT_THRESHOLD.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            }
            let s = separation(c, k, &ba, &bb);
            let spec_bias = maxw(0.0, s * ctx.inv_h);
            let velocity_bias = if armed { c.restitution * c.relative_velocity[k] } else { spec_bias };
            let dvx = (bb.v.x - bb.w * rb.y) - (ba.v.x - ba.w * ra.y);
            let dvy = (bb.v.y + bb.w * rb.x) - (ba.v.y + ba.w * ra.x);
            let vn = dvx * c.normal.x + dvy * c.normal.y;
            let neg_impulse = nm * (vn + velocity_bias);
            let new_impulse = maxw(c.normal_impulse[k] - neg_impulse, 0.0);
            let mut impulse = new_impulse - c.normal_impulse[k];
            let approach = minw(maxw(-(nm * vn), 0.0), maxw(impulse, 0.0));
            let allowance = c.restitution * (compression + approach) - c.restitution_impulse[k];
            let max_impulse = approach + maxw(allowance, 0.0);
            impulse = if armed { minw(impulse, max_impulse) } else { impulse };
            c.normal_impulse[k] = c.normal_impulse[k] + impulse;
            c.restitution_impulse[k] = c.restitution_impulse[k] + (impulse - approach);
            c.total_normal_impulse[k] = c.total_normal_impulse[k] + impulse;
            let px = impulse * c.normal.x;
            let py = impulse * c.normal.y;
            ba.v.x = ba.v.x - c.inv_mass_a * px;
            ba.v.y = ba.v.y - c.inv_mass_a * py;
            ba.w = ba.w - c.inv_i_a * (ra.x * py - ra.y * px);
            bb.v.x = bb.v.x + c.inv_mass_b * px;
            bb.v.y = bb.v.y + c.inv_mass_b * py;
            bb.w = bb.w + c.inv_i_b * (rb.x * py - rb.y * px);
        }
        scatter(fl, c.a, c.static_a, &ba);
        scatter(fl, c.b, c.static_b, &bb);
    }
}

/// contact_solver_wide.inl 2193-2250 b2StoreImpulses_Wide: both points' impulses into the colour's contact sims
pub fn store(fl: &mut Floor, w: i32, colors: &[Vec<Lane>]) {
    let c = &mut fl.worlds[w as usize].as_mut().unwrap().c;
    let active: Vec<usize> = (0..GRAPH_COLOR_COUNT - 1).filter(|&k| !c.colors[k].sims.is_empty()).collect();
    for (ci, lanes) in colors.iter().enumerate() {
        let sims = &mut c.colors[active[ci]].sims;
        for (i, l) in lanes.iter().enumerate() {
            let m = &mut sims[i].manifold;
            m.rolling_impulse = l.rolling_impulse;
            for k in 0..2 {
                m.points[k].normal_impulse = l.normal_impulse[k];
                m.points[k].tangent_impulse = l.tangent_impulse[k];
                m.points[k].total_normal_impulse = l.total_normal_impulse[k];
            }
        }
    }
}
