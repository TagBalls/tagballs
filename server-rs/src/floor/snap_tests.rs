// Tests of the floor's snapshot and restore (ours, snap.rs); the code they step is ported from Box2D v3.2.0, MIT
// License, Copyright (c) 2023 Erin Catto (floor/LICENSE-box2d.txt).
//! Round trips (M4 surface item 9), on the floor's own calls (not crate::tb2: under the tee that is Box2D's snapshot):
//! a scene is stepped to a point, snapshotted, stepped N more (run A, the world as if never snapshotted, its whole
//! snapshot bytes kept after every step), then restored and stepped the same N again (run B), and again after a second
//! restore that follows a few steps of drift (run C). B and C must give A's bytes at every step: every body, shape,
//! contact with its warm-start impulses, island, sleeping set, joint and tree. Six scenes: contacts that persist (a ball
//! pushed into a wall, a ball in a corner), contacts that come and go (two balls, a pile with a fast bullet), a stack
//! that falls asleep and is woken, and joints (a revolute pendulum with a motor and limits, a prismatic slider, a weld).

use super::*;

const SKIN: f32 = crate::world::SKIN as f32;
const DT: f32 = 1.0 / 60.0;

unsafe fn world(gy: f32, continuous: i32) -> i32 {
    tb_set_length_units(2.5);
    let w = tb_world_create(0.0, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, continuous);
    assert!(w >= 0);
    tb_world_set_flags(w, 7);
    tb_world_set_rigid_damping(w, 1.0);
    w
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
/// a floor and two walls (x 0 to 12)
unsafe fn ground(w: i32) -> i32 {
    let b = tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(6.0, 0.5, 6.0, -0.5), (0.5, 6.0, -0.5, 6.0), (0.5, 6.0, 12.5, 6.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
unsafe fn ball(w: i32, x: f32, y: f32, r: f32) -> i32 {
    let h = tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    assert!(tb_shape_circle(h, 0.0, 0.0, r) >= 0);
    h
}
unsafe fn crate_box(w: i32, x: f32, y: f32, hx: f32, hy: f32) -> i32 {
    let h = tb_body_create(w, 2, x, y, 0.0, 0.1, 0.1, 1.0, 1);
    tb_def(1.0, 0.6, 0.0, 1, -1, 0, 0);
    let p = box_pts(hx, hy, 0.0, 0.0);
    assert!(tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
unsafe fn snap(w: i32) -> Vec<u8> {
    let n = tb_world_snapshot(w, std::ptr::null_mut(), 0);
    assert!(n > 0, "world {w}: no snapshot");
    let mut v = vec![0u8; n as usize];
    assert_eq!(tb_world_snapshot(w, v.as_mut_ptr(), n), n);
    v
}
unsafe fn restore(w: i32, b: &[u8]) {
    assert_eq!(tb_world_restore(w, b.as_ptr(), b.len() as i32), 1, "world {w}: the restore did not take");
}

/// what a scene does before each step (forces, pushes), by step number from the scene's start
type Drive = dyn Fn(u32);

/// the round trip: `at` steps, snapshot, `n` steps (A), restore and `n` steps (B), `drift` steps, restore again and `n`
/// steps (C); A, B and C compared as whole snapshots after every step. Returns A's bytes after its last step.
unsafe fn round_trip(name: &str, w: i32, drive: &Drive, at: u32, n: u32, drift: u32) -> Vec<u8> {
    for k in 0..at {
        drive(k);
        tb_world_step(w, DT, 4);
    }
    let s = snap(w);
    let run = || -> Vec<Vec<u8>> {
        (0..n)
            .map(|k| {
                drive(at + k);
                tb_world_step(w, DT, 4);
                snap(w)
            })
            .collect()
    };
    let a = run();
    restore(w, &s);
    assert!(snap(w) == s, "{name}: the restored world's snapshot is not the snapshot");
    let b = run();
    for _ in 0..drift {
        tb_world_step(w, DT, 4);
    }
    restore(w, &s);
    restore(w, &s);
    let c = run();
    for (label, r) in [("B", &b), ("C", &c)] {
        if let Some(k) = (0..n as usize).find(|&k| r[k] != a[k]) {
            let d = (0..a[k].len().min(r[k].len())).find(|&i| a[k][i] != r[k][i]);
            panic!("{name}: run {label} differs from A after step {} (snapshot bytes {} vs {}, first differing byte {d:?})", at + k as u32 + 1, r[k].len(), a[k].len());
        }
    }
    println!("snapshot round trip {name}: {at} steps, then {n} steps from the snapshot read zero differences restored once and twice ({} bytes)", s.len());
    a.last().cloned().unwrap_or(s)
}

#[test]
fn round_trip_wall_ball_pushed_into_a_wall() {
    unsafe {
        let w = world(-10.0, 0);
        ground(w);
        let b = ball(w, 10.0, 0.6, 0.5);
        round_trip("wall", w, &move |_| tb_body_apply_force_center(b, 30.0, 0.0, 1), 30, 600, 7);
        tb_world_destroy(w);
    }
}
#[test]
fn round_trip_ball_ball_contacts_come_and_go() {
    unsafe {
        let w = world(-10.0, 0);
        ground(w);
        let a = ball(w, 2.0, 0.6, 0.5);
        let b = ball(w, 9.0, 0.6, 0.5);
        tb_body_set_velocity(a, 8.0, 0.0);
        tb_body_set_velocity(b, -6.0, 0.0);
        let kick = move |k: u32| {
            if k % 90 == 45 {
                tb_body_apply_impulse(a, 3.0, 4.0, 0.0, 0.0, 1);
            }
        };
        round_trip("ball-ball", w, &kick, 20, 600, 11);
        tb_world_destroy(w);
    }
}
#[test]
fn round_trip_corner_two_contacts() {
    unsafe {
        let w = world(-10.0, 0);
        ground(w);
        let b = ball(w, 1.0, 1.0, 0.5);
        round_trip("corner", w, &move |_| tb_body_apply_force_center(b, -20.0, -5.0, 1), 10, 600, 3);
        tb_world_destroy(w);
    }
}
#[test]
fn round_trip_stack_asleep_then_woken() {
    unsafe {
        let w = world(-10.0, 0);
        ground(w);
        let boxes: Vec<i32> = (0..4).map(|k| crate_box(w, 6.0, 0.5 + 1.05 * k as f32, 0.5, 0.5)).collect();
        let hitter = ball(w, 1.0, 6.0, 0.4);
        tb_body_set_awake(hitter, 0);
        // (settled until the stack sleeps, then a snapshot with sleeping islands, then the hitter thrown at it)
        let mut k = 0;
        while tb_body_is_awake(boxes[3]) != 0 {
            tb_world_step(w, DT, 4);
            k += 1;
            assert!(k < 2000, "the stack never fell asleep");
        }
        assert_eq!(tb_body_is_awake(boxes[0]), 0);
        let throw = move |k: u32| {
            if k == 20 {
                tb_body_set_velocity(hitter, 12.0, 2.0);
            }
        };
        round_trip("stack asleep", w, &throw, 0, 600, 25);
        println!("stack: awake after the throw: {}", boxes.iter().filter(|&&b| tb_body_is_awake(b) != 0).count());
        tb_world_destroy(w);
    }
}
#[test]
fn round_trip_joints_revolute_prismatic_weld() {
    unsafe {
        let w = world(-10.0, 0);
        let g = ground(w);
        let pend = crate_box(w, 4.0, 4.0, 1.0, 0.15);
        let j1 = tb_joint_revolute(g, pend, 3.0, 4.0, -1.0, 0.0, 0.0, 1, -1.0, 1.0, 1, 2.0, 50.0, 0);
        let slider = crate_box(w, 8.0, 3.0, 0.4, 0.4);
        let j2 = tb_joint_prismatic(g, slider, 8.0, 3.0, 0.0, 0.0, 0.3, 0.0, 1, -1.0, 2.0, 1, 1.5, 40.0, 0);
        let a = crate_box(w, 6.0, 1.0, 1.0, 0.1);
        let b = crate_box(w, 7.0, 1.9, 0.1, 0.8);
        let j3 = tb_joint_weld(a, b, 1.0, 0.0, 0.0, -0.9, 0.0, 0);
        assert!(j1 >= 0 && j2 >= 0 && j3 >= 0);
        let hit = ball(w, 6.5, 5.0, 0.3);
        let drive = move |k: u32| {
            if k == 200 {
                tb_revolute_motor(j1, 1, -3.0, 80.0);
            }
            if k % 120 == 60 {
                tb_body_apply_impulse(hit, 0.0, 3.0, 0.0, 0.0, 1);
            }
        };
        round_trip("joints", w, &drive, 40, 600, 9);
        tb_world_destroy(w);
    }
}
#[test]
fn round_trip_pile_with_a_bullet() {
    unsafe {
        let w = world(-10.0, 1);
        ground(w);
        let mut hs = Vec::new();
        for k in 0..18 {
            let (x, y) = (1.5 + (k % 6) as f32 * 1.6, 2.0 + (k / 6) as f32 * 1.3);
            hs.push(if k % 3 == 0 { crate_box(w, x, y, 0.4, 0.3) } else { ball(w, x, y, 0.35 + 0.05 * (k % 2) as f32) });
        }
        let bullet = ball(w, 1.0, 9.0, 0.15);
        tb_body_set_bullet(bullet, 1);
        let fire = move |k: u32| {
            if k % 150 == 75 {
                tb_body_set_transform(bullet, 1.0, 9.0, 0.0);
                tb_body_set_velocity(bullet, 120.0, -60.0);
            }
        };
        round_trip("pile", w, &fire, 60, 600, 5);
        let _ = hs;
        tb_world_destroy(w);
    }
}
/// a twin world built and driven the same way, never snapshotted, ends where the snapshotted one does (body reads: the
/// handles differ, so whole bytes are not compared across worlds)
#[test]
fn restored_world_ends_where_a_twin_never_snapshotted_ends() {
    unsafe {
        let build = |w: i32| {
            ground(w);
            (0..6).map(|k| ball(w, 2.0 + k as f32 * 1.5, 1.0 + (k % 3) as f32, 0.45)).collect::<Vec<i32>>()
        };
        let (w1, w2) = (world(-10.0, 0), world(-10.0, 0));
        let (b1, b2) = (build(w1), build(w2));
        let push = |bs: &Vec<i32>, k: u32| {
            if k % 50 == 0 {
                tb_body_apply_impulse(bs[k as usize / 50 % bs.len()], 4.0, 6.0, 0.0, 0.0, 1);
            }
        };
        for k in 0..100 {
            push(&b1, k);
            push(&b2, k);
            tb_world_step(w1, DT, 4);
            tb_world_step(w2, DT, 4);
        }
        let s = snap(w1);
        for k in 0..37 {
            tb_body_apply_impulse(b1[k % 6], -5.0, 9.0, 0.0, 0.0, 1);
            tb_world_step(w1, DT, 4);
        }
        restore(w1, &s);
        for k in 100..700 {
            push(&b1, k);
            push(&b2, k);
            tb_world_step(w1, DT, 4);
            tb_world_step(w2, DT, 4);
            for (x, y) in b1.iter().zip(&b2) {
                let (mut r1, mut r2) = ([0.0f32; 6], [0.0f32; 6]);
                tb_body_read(*x, r1.as_mut_ptr());
                tb_body_read(*y, r2.as_mut_ptr());
                assert_eq!(r1.map(f32::to_bits), r2.map(f32::to_bits), "step {k}: body {x} vs its twin {y}");
            }
        }
        tb_world_destroy(w1);
        tb_world_destroy(w2);
    }
}
/// a restore that cannot take changes nothing and says 0: another world's bytes, a body made since, cut bytes
#[test]
fn restore_refuses_what_it_cannot_take() {
    unsafe {
        let w = world(-10.0, 0);
        ground(w);
        ball(w, 3.0, 2.0, 0.5);
        let w2 = world(-10.0, 0);
        ground(w2);
        let s = snap(w);
        assert_eq!(tb_world_restore(w2, s.as_ptr(), s.len() as i32), 0, "another world's bytes");
        assert_eq!(tb_world_restore(w, s.as_ptr(), s.len() as i32 - 1), 0, "cut bytes");
        let mut long = s.clone();
        long.push(0);
        assert_eq!(tb_world_restore(w, long.as_ptr(), long.len() as i32), 0, "bytes past the end");
        let extra = ball(w, 6.0, 2.0, 0.5);
        let before = snap(w);
        assert_eq!(tb_world_restore(w, s.as_ptr(), s.len() as i32), 0, "a body made since");
        assert!(snap(w) == before, "a refused restore changed the world");
        tb_body_destroy(extra);
        assert_eq!(tb_world_restore(w, s.as_ptr(), s.len() as i32), 1);
        assert_eq!(tb_world_snapshot(w, std::ptr::null_mut(), 0), s.len() as i32);
        tb_world_destroy(w);
        tb_world_destroy(w2);
    }
}
