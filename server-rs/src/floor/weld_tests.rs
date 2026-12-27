// Tests of the floor's added joint calls (ours); the code under test is ported from Box2D v3.2.0, MIT License,
// Copyright (c) 2023 Erin Catto (floor/LICENSE-box2d.txt).
//! The weld joint and the joint setters and getters after creation (M4 surface item 10): added, not on the exact bar.
//! Each scene checks that the call works (a weld holds its pose, a motor reaches its speed, a limit holds, the getters
//! read the pose) on whatever `crate::tb2` is: the floor alone under `floor-only`, A (Box2D) with the floor as B under
//! `tee-floor`. Under the tee each scene also prints the first step where B (the floor) differs from A, or 0 differing:
//! the compare's reading, printed, not asserted (added calls need not match Box2D bit for bit).

use crate::tb2;

const SKIN: f32 = crate::world::SKIN as f32;
unsafe fn world(gy: f32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
unsafe fn ground(w: i32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(6.0, 0.5, 6.0, -0.5), (0.5, 6.0, -0.5, 6.0), (0.5, 6.0, 12.5, 6.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
unsafe fn bar(w: i32, x: f32, y: f32, a: f32, hx: f32, hy: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, a, 0.1, 0.1, 1.0, 1);
    tb2::tb_def(1.0, 0.6, 0.0, 1, -1, 0, 0);
    let p = box_pts(hx, hy, 0.0, 0.0);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
unsafe fn ball(w: i32, x: f32, y: f32, r: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, r) >= 0);
    h
}
/// x, y, angle, vx, vy, w
unsafe fn read(b: i32) -> [f32; 6] {
    let mut o = [0.0f32; 6];
    tb2::tb_body_read(b, o.as_mut_ptr());
    o
}
/// world point of body b's local point (lx, ly)
unsafe fn world_pt(b: i32, lx: f32, ly: f32) -> (f32, f32) {
    let o = read(b);
    let (c, s) = (o[2].cos(), o[2].sin());
    (o[0] + c * lx - s * ly, o[1] + s * lx + c * ly)
}
/// one step; under the tee the first step B (the floor) differs from A, kept in `first`
unsafe fn step(w: i32, k: u32, first: &mut Option<u32>) {
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
    #[cfg(feature = "tee-floor")]
    if first.is_none() && tb2::tee_first_diff().is_some() {
        *first = Some(k);
        println!("first difference at step {k}: {}", tb2::tee_report());
    }
    #[cfg(not(feature = "tee-floor"))]
    let _ = (k, first);
}
fn say(what: &str, steps: u32, first: Option<u32>) {
    let engine = if cfg!(feature = "tee-floor") { "tee-floor (A Box2D, B the floor)" } else { "floor alone" };
    match first {
        Some(k) => println!("added-joint scene {what} [{engine}]: {steps} steps, B differs from A first at step {k}"),
        None => println!("added-joint scene {what} [{engine}]: {steps} steps, 0 differing (or no tee)"),
    }
}

/// an L of two bars welded at a corner, dropped on the ground and hit by balls: the corner stays together and the
/// relative angle stays at the made angle
#[test]
fn weld_l_holds_its_shape_when_dropped_and_hit() {
    unsafe {
        let w = world(-10.0);
        let _g = ground(w);
        let a = bar(w, 5.0, 4.0, 0.0, 1.0, 0.1);
        let b = bar(w, 6.0, 4.9, std::f32::consts::FRAC_PI_2, 1.0, 0.1);
        // corner at world (6.0, 4.0): a's local (1, 0); b's local (-0.9, 0) (b turned a quarter: its -x end is down)
        let j = tb2::tb_joint_weld(a, b, 1.0, 0.0, -0.9, 0.0, std::f32::consts::FRAC_PI_2, 0);
        assert!(j >= 0);
        let (mut first, mut worst_gap, mut worst_turn) = (None, 0.0f32, 0.0f32);
        let mut balls = Vec::new();
        for k in 0..1500 {
            if k % 100 == 50 {
                let h = ball(w, 1.0, 2.0 + (k % 300) as f32 / 150.0, 0.25);
                tb2::tb_body_set_velocity(h, 8.0, 0.0);
                balls.push(h);
            }
            step(w, k, &mut first);
            let (pa, pb) = (world_pt(a, 1.0, 0.0), world_pt(b, -0.9, 0.0));
            worst_gap = worst_gap.max(((pa.0 - pb.0).powi(2) + (pa.1 - pb.1).powi(2)).sqrt());
            let turn = read(b)[2] - read(a)[2] - std::f32::consts::FRAC_PI_2;
            let turn = (turn.sin()).atan2(turn.cos());
            worst_turn = worst_turn.max(turn.abs());
        }
        say("weld L", 1500, first);
        println!("weld L: worst corner gap {worst_gap}, worst turn {worst_turn} rad; a at {:?}", read(a));
        assert!(worst_gap < 0.05, "the weld let go: gap {worst_gap}");
        assert!(worst_turn < 0.05, "the weld turned: {worst_turn} rad");
        // it fell and lies on the ground (not through it)
        let (ya, yb) = (read(a)[1], read(b)[1]);
        assert!(ya < 3.0 && ya > -0.2 && yb > -0.2, "a {ya} b {yb}");
        tb2::tb_world_destroy(w);
    }
}

/// a cantilever: three bars welded end to end out of the left wall (a static body): the tip sags only a little
#[test]
fn weld_cantilever_holds_out_of_a_wall() {
    unsafe {
        let w = world(-10.0);
        let g = ground(w);
        let mut prev = g;
        let mut prev_end = (0.0f32, 5.0f32); // the anchor on the ground body (its frame is the world's)
        let mut last = -1;
        for k in 0..3 {
            let b = bar(w, 0.5 + k as f32, 5.0, 0.0, 0.5, 0.08);
            let j = tb2::tb_joint_weld(prev, b, prev_end.0, prev_end.1, -0.5, 0.0, 0.0, 0);
            assert!(j >= 0);
            prev = b;
            prev_end = (0.5, 0.0);
            last = b;
        }
        let mut first = None;
        for k in 0..600 {
            step(w, k, &mut first);
        }
        say("weld cantilever", 600, first);
        let tip = world_pt(last, 0.5, 0.0);
        println!("weld cantilever: tip at {tip:?}");
        assert!(tip.1 > 4.6 && tip.0 > 2.8, "the cantilever fell: tip {tip:?}");
        tb2::tb_world_destroy(w);
    }
}

/// a hinge made with no motor and no limit; the motor set on later reaches its speed, the limit set later holds and
/// tb_revolute_angle reads the bar's angle; motor off: it swings free under gravity
#[test]
fn revolute_motor_and_limits_set_after_creation() {
    unsafe {
        let w = world(0.0);
        let g = ground(w);
        let b = bar(w, 6.0, 5.0, 0.0, 1.0, 0.08);
        let j = tb2::tb_joint_revolute(g, b, 6.0, 5.0, 0.0, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0);
        assert!(j >= 0);
        let mut first = None;
        tb2::tb_revolute_motor(j, 1, 2.0, 50.0);
        for k in 0..60 {
            step(w, k, &mut first);
        }
        let spin = read(b)[5];
        assert!((spin - 2.0).abs() < 0.05, "motor speed {spin}");
        let ang = tb2::tb_revolute_angle(j);
        let body_ang = read(b)[2];
        let d = ((ang - body_ang).sin()).atan2((ang - body_ang).cos());
        assert!(d.abs() < 1e-3, "angle {ang} against body {body_ang}");
        // limit to [-0.5, 0.5] with the motor still driving +2 rad/s: it stops at the upper end
        tb2::tb_revolute_motor(j, 1, 2.0, 5.0);
        tb2::tb_body_set_transform(b, 6.0, 5.0, 0.0);
        tb2::tb_revolute_limits(j, 1, 0.5, -0.5);
        for k in 60..300 {
            step(w, k, &mut first);
        }
        let ang = tb2::tb_revolute_angle(j);
        assert!(ang > 0.45 && ang < 0.55, "limit: angle {ang}");
        // motor reversed past the lower end (a setter wakes nothing, as Box2D's: the bar has slept at the upper end, so
        // a small spin wakes it)
        tb2::tb_revolute_motor(j, 1, -2.0, 5.0);
        tb2::tb_body_set_angular_velocity(b, -0.1);
        for k in 300..500 {
            step(w, k, &mut first);
        }
        let ang = tb2::tb_revolute_angle(j);
        assert!(ang < -0.45 && ang > -0.55, "lower limit: angle {ang}");
        // limit off, motor off: the bar keeps what spin it has, no drive
        tb2::tb_revolute_limits(j, 0, -0.5, 0.5);
        tb2::tb_revolute_motor(j, 0, 0.0, 0.0);
        tb2::tb_body_set_velocity(b, 0.0, 0.0);
        tb2::tb_body_set_angular_velocity(b, 1.0);
        for k in 500..620 {
            step(w, k, &mut first);
        }
        let ang = tb2::tb_revolute_angle(j);
        assert!(ang > 0.6, "no limit, no motor: angle {ang}");
        say("revolute setters", 620, first);
        tb2::tb_world_destroy(w);
    }
}

/// a slider made with no motor; the motor set later moves it at its speed, tb_prismatic_translation reads the travel,
/// a second call with a new speed takes over, off stops the drive
#[test]
fn prismatic_motor_set_after_creation_and_translation() {
    unsafe {
        let w = world(0.0);
        let g = ground(w);
        let b = bar(w, 3.0, 3.0, 0.0, 0.4, 0.2);
        // axis along world x at (3, 3), limits [-1, 5]
        let j = tb2::tb_joint_prismatic(g, b, 3.0, 3.0, 0.0, 0.0, 0.0, 0.0, 1, -1.0, 5.0, 0, 0.0, 0.0, 0);
        assert!(j >= 0);
        let mut first = None;
        tb2::tb_prismatic_motor(j, 1, 1.5, 100.0);
        for k in 0..120 {
            step(w, k, &mut first);
        }
        let t = tb2::tb_prismatic_translation(j);
        let x = read(b)[0];
        assert!((t - (x - 3.0)).abs() < 1e-3, "translation {t} against x {x}");
        assert!(t > 2.7 && t < 3.1, "two seconds at 1.5: {t}");
        assert!((read(b)[3] - 1.5).abs() < 0.05, "speed {}", read(b)[3]);
        tb2::tb_prismatic_motor(j, 1, -3.0, 100.0);
        for k in 120..160 {
            step(w, k, &mut first);
        }
        assert!((read(b)[3] + 3.0).abs() < 0.05, "new speed {}", read(b)[3]);
        tb2::tb_prismatic_motor(j, 0, 0.0, 0.0);
        tb2::tb_body_set_velocity(b, 0.0, 0.0);
        let t0 = tb2::tb_prismatic_translation(j);
        for k in 160..220 {
            step(w, k, &mut first);
        }
        let t1 = tb2::tb_prismatic_translation(j);
        assert!((t1 - t0).abs() < 1e-3, "motor off yet it moved: {t0} to {t1}");
        say("prismatic setters", 220, first);
        tb2::tb_world_destroy(w);
    }
}
