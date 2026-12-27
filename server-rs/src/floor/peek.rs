// Ported from Box2D v3.2.0 (src/body.h), MIT License, Copyright (c) 2022 Erin Catto; the notice in full is
// floor/LICENSE-box2d.txt. The layout is ours (native/box2d/tb2.c tb_tee_body_state).
//! A body's whole stored state as raw 32-bit words, in the layout tb2.c's `tb_tee_body_state` gives for Box2D (A), so
//! src/tb2tee.rs compares every field a later step reads, bit for bit: the rotation as its stored cosine and sine (never
//! an angle: atan2f is many to one), centres, velocities, deltas, mass, flags, the tb2.c per-body values.
//!
//! The rule: the compare list equals the read list. Every field of `Body` is named once below, either written out or
//! listed as not compared with the reason; the destructuring has no `..`, so a new field fails to compile until it is
//! placed, and fix_tests.rs `peek_covers_every_body_field` reads `Body` from mod.rs and fails on a name not placed here.

use super::{Body, BodyType, Set};
use super::{ALLOW_FAST_ROTATION, DYNAMIC_FLAG, ENABLE_CONTACT_RECYCLING, ENABLE_SLEEP, IS_BULLET, IS_FAST};
use super::{LOCK_ANGULAR_Z, LOCK_LINEAR_X, LOCK_LINEAR_Y};

/// words in a body's state (tb2.c TB_PEEK_N)
pub const N: usize = 46;

/// the words' names, in order (tb2tee.rs prints them: "body.state.<name>")
pub const NAMES: [&str; N] = [
    "p.x", "p.y", "q.c", "q.s", "center.x", "center.y", "center0.x", "center0.y", "rotation0.c", "rotation0.s",
    "localCenter.x", "localCenter.y", "force.x", "force.y", "torque", "invMass", "invInertia", "minExtent", "maxExtent",
    "linearDamping", "angularDamping", "gravityScale", "v.x", "v.y", "w", "dp.x", "dp.y", "dq.c", "dq.s", "state.flags",
    "mass", "inertia", "sleepThreshold", "sleepTime", "safetyFactor", "body.flags", "sim.flags", "type", "set",
    "shapeCount", "headContactKey", "contactCount", "tb.lin", "tb.ang", "tb.gs", "tb.rest",
];

/// `Body` fields not compared, each with its reason (fix_tests.rs checks every field is here or in `peek`)
/// (`shapes`, B's own shape handles, is compared by its count, shapeCount)
pub const NOT_COMPARED: [(&str, &str); 2] = [
    ("world", "a world handle: the tee maps A's handles to B's and compares bodies world by world"),
    ("q_cache", "tb2.c's angle cache (bQc, bQs, bQa): read only by tb_body_read, whose angle the tee compares"),
];

/// the floor's flag bits as body.h's b2BodyFlags values (body.h 17-56): (floor bit, Box2D bit). The bits that persist
/// across steps. Not compared: isSpeedCapped (0x20) and hadTimeOfImpact (0x40), transient (b2_bodyTransientFlags:
/// solver.c 636-641 clears them in sim and state each finalize; body.flags keeps the last step's isSpeedCapped, which
/// nothing in Box2D's step reads back, and the floor reads it nowhere); enlargeBulletBounds (0x100, the continuous
/// sweep's, not implemented and counted); dirtyMass (0x400, read only by a B2_ASSERT, off in this build).
const PERSIST: [(u32, u32); 8] = [
    (LOCK_LINEAR_X, 0x1),
    (LOCK_LINEAR_Y, 0x2),
    (LOCK_ANGULAR_Z, 0x4),
    (IS_BULLET, 0x10),
    (ALLOW_FAST_ROTATION, 0x80),
    (DYNAMIC_FLAG, 0x200),
    (ENABLE_SLEEP, 0x800),
    (ENABLE_CONTACT_RECYCLING, 0x1000),
];
/// b2_isFast (body.h 26): set on the sim by finalize (solver.c 653), read by the next finalize and contact recycling
const C_IS_FAST: u32 = 0x8;

fn c_flags(flags: u32) -> u32 {
    let mut out = 0;
    for (ours, c) in PERSIST {
        if flags & ours != 0 {
            out |= c;
        }
    }
    out
}

/// body `b`'s state words, as tb2.c tb_tee_body_state writes A's. A field destructured and not written into the words
/// is a compile error (deny unused_variables), a field not destructured one too (no `..`): each is written or bound to
/// `_` and listed in NOT_COMPARED.
#[deny(unused_variables)]
pub fn peek(b: &Body) -> [u32; N] {
    let Body {
        world: _,
        ty,
        set,
        p,
        q,
        center,
        center0,
        rotation0,
        local_center,
        force,
        torque,
        inv_mass,
        inv_inertia,
        min_extent,
        max_extent,
        linear_damping,
        angular_damping,
        gravity_scale,
        v,
        w,
        dp,
        dq,
        mass,
        inertia,
        sleep_threshold,
        sleep_time,
        safety_factor,
        flags,
        shapes,
        b_lin,
        b_ang,
        b_gs,
        b_rest,
        q_cache: _,
        head_contact,
        contact_count,
    } = b;
    let awake = *set == Set::Awake;
    let s = |x: f32| if awake { x.to_bits() } else { 0 };
    let persist = c_flags(*flags);
    let ty_c = match ty {
        BodyType::Static => 0,
        BodyType::Kinematic => 1,
        BodyType::Dynamic => 2,
    };
    let set_c = match set {
        Set::Static => 0,
        Set::Disabled => 1,
        Set::Awake => 2,
        Set::Sleeping => 3,
    };
    [
        p.x.to_bits(),
        p.y.to_bits(),
        q.c.to_bits(),
        q.s.to_bits(),
        center.x.to_bits(),
        center.y.to_bits(),
        center0.x.to_bits(),
        center0.y.to_bits(),
        rotation0.c.to_bits(),
        rotation0.s.to_bits(),
        local_center.x.to_bits(),
        local_center.y.to_bits(),
        force.x.to_bits(),
        force.y.to_bits(),
        torque.to_bits(),
        inv_mass.to_bits(),
        inv_inertia.to_bits(),
        min_extent.to_bits(),
        max_extent.to_bits(),
        linear_damping.to_bits(),
        angular_damping.to_bits(),
        gravity_scale.to_bits(),
        s(v.x),
        s(v.y),
        s(*w),
        s(dp.x),
        s(dp.y),
        s(dq.c),
        s(dq.s),
        if awake { persist } else { 0 },
        mass.to_bits(),
        inertia.to_bits(),
        sleep_threshold.to_bits(),
        sleep_time.to_bits(),
        safety_factor.to_bits(),
        persist,
        persist | if flags & IS_FAST != 0 { C_IS_FAST } else { 0 },
        ty_c,
        set_c,
        shapes.len() as u32,
        *head_contact as u32,
        *contact_count as u32,
        b_lin.to_bits(),
        b_ang.to_bits(),
        b_gs.to_bits(),
        *b_rest as u32,
    ]
}

/// body handle h's state words (None: no such body)
pub fn body_state(h: i32) -> Option<[u32; N]> {
    super::with(|fl| fl.bodies.get(h).map(peek))
}
