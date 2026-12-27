// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2023
// Erin Catto (floor/LICENSE-box2d.txt).
//! M4 surface item 5, time of impact (ccd.rs, toi.rs), through the tee (feature `tee-floor`: A Box2D, B the floor),
//! compared every step. None of the recorded games reaches the path, so these scenes do; each prints the continuous
//! coverage (bodies swept, steps with a sweep, time of impact calls, impacts kept, pre-continuous calls) so a zero
//! difference on a run that never reached it cannot pass for coverage. Planted faults 22 to 26 must each be caught,
//! each by a scene family built to reach its line (toi.rs probe() counts the reach).

use crate::tb2;

/// the room's top ball speed, m/s, from src/shared/constants.ts: maxSpeed 6.25 plus a boost (about 6.8) plus a bomb
/// blast (bombImpulse 27.5 on a ball of mass 1), rounded up
const ROOM_MAX: f32 = 40.0;
const R: f32 = 0.475;

#[derive(Default)]
struct Room {
    calls: u32,
}
impl tb2::Hooks for Room {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        tb2::PS_ENABLE
    }
    fn precont(&mut self, _: i32, _: i32, _: i32, px: f32, py: f32, _: f32, _: f32) -> bool {
        self.calls += 1;
        (px.to_bits() ^ py.to_bits().rotate_left(7) ^ self.calls.wrapping_mul(0x9e37_79b9)) % 4 != 0
    }
    fn ray(&mut self, _: i32, _: f32, _: f32, _: f32, _: f32, fr: f32) -> f32 {
        fr
    }
    fn query(&mut self, _: i32) -> bool {
        true
    }
}
/// a fresh stand in on this thread (each scene's world makes its own)
fn hooks() {
    tb2::set_hooks(Box::leak(Box::<Room>::default()) as *mut Room as *mut dyn tb2::Hooks);
}

type Counts = (u64, u64, u64, u64, u64);
fn counts() -> Counts {
    crate::floor::ccd_counts()
}
fn minus(a: Counts, b: Counts) -> Counts {
    (a.0 - b.0, a.1 - b.1, a.2 - b.2, a.3 - b.3, a.4 - b.4)
}

/// a world with continuous on (the room's flags and damping)
unsafe fn world(gy: f32) -> i32 {
    hooks();
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 1);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
/// the static body, its shapes with pre-solve on
unsafe fn statics(w: i32) -> i32 {
    statics_flags(w, 18)
}
unsafe fn statics_flags(w: i32, flags: i32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, flags);
    b
}
unsafe fn seg(b: i32, x1: f32, y1: f32, x2: f32, y2: f32) {
    assert!(tb2::tb_shape_segment(b, x1, y1, x2, y2) >= 0);
}
unsafe fn boxp(b: i32, hx: f32, hy: f32, cx: f32, cy: f32, a: f32) {
    let (c, s) = (a.cos(), a.sin());
    let mut p = [0.0f32; 8];
    for (k, (x, y)) in [(hx, -hy), (hx, hy), (-hx, hy), (-hx, -hy)].into_iter().enumerate() {
        p[2 * k] = cx + c * x - s * y;
        p[2 * k + 1] = cy + s * x + c * y;
    }
    assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, 0.01) >= 0);
}
/// a classic ball (fixed rotation, sleep on; `bullet`), no damping, mass 1, moving at (vx, vy); `pre`: pre-solve on
unsafe fn ball(w: i32, x: f32, y: f32, vx: f32, vy: f32, bullet: bool, pre: bool) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.0, 0.0, 1.0, 5 | if bullet { 2 } else { 0 });
    tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, if pre { 18 } else { 16 });
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, R) >= 0);
    tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
    tb2::tb_body_set_velocity(h, vx, vy);
    h
}
/// steps world w n times; answers the first difference (A's world, step) if any
unsafe fn steps(w: i32, n: u32) -> Option<(i32, u64)> {
    for _ in 0..n {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
    }
    tb2::tb_world_destroy(w);
    tb2::tee_first_diff()
}
fn clean(what: &str, d: Option<(i32, u64)>) {
    assert_eq!(d, None, "{what}: a difference: {}", tb2::tee_report());
    assert!(!tb2::tee_report().contains("unimplemented"), "{what}: {}", tb2::tee_report());
}

/// a ball at a thin wall (a segment at x 10) at 8 speeds from under the sweep's threshold (14.25 m/s: half the ball's
/// radius a step) to three times the room's top speed, at 5 angles from head on to grazing
#[test]
fn thin_wall_speeds_and_angles() {
    hooks();
    let c0 = counts();
    unsafe {
        for v in [10.0f32, 14.0, 15.0, 20.0, ROOM_MAX, 60.0, 90.0, 3.0 * ROOM_MAX] {
            for deg in [0.0f32, 30.0, 60.0, 80.0, 89.0] {
                let w = world(0.0);
                let s = statics(w);
                seg(s, 10.0, -40.0, 10.0, 40.0);
                let a = deg.to_radians();
                let _ = ball(w, 5.0, 0.0, v * a.cos(), v * a.sin(), false, true);
                clean(&format!("thin wall {v} m/s {deg} deg"), steps(w, 90));
            }
        }
    }
    let c = minus(counts(), c0);
    println!("thin wall: continuous {c:?} {}", tb2::tee_report());
    assert!(c.3 >= 15, "too few impacts: {c:?}");
}

/// the end of a wall, an inside corner (two segments), an outside corner (a box), two segments end to end
#[test]
fn wall_ends_and_corners() {
    hooks();
    let c0 = counts();
    unsafe {
        for v in [20.0f32, ROOM_MAX, 3.0 * ROOM_MAX] {
            for (name, aim) in [("wall end", 0.0f32), ("wall end high", 0.3), ("wall end low", -0.3)] {
                let w = world(0.0);
                let s = statics(w);
                seg(s, 10.0, aim, 10.0, 20.0);
                let _ = ball(w, 4.0, 0.0, v, 0.0, false, true);
                clean(&format!("{name} {v}"), steps(w, 60));
            }
            let w = world(0.0);
            let s = statics(w);
            seg(s, 10.0, 0.0, 10.0, 10.0);
            seg(s, 0.0, 10.0, 10.0, 10.0);
            let _ = ball(w, 3.0, 3.0, v * 0.7071, v * 0.7071, false, true);
            clean(&format!("inside corner {v}"), steps(w, 60));
            let w = world(0.0);
            let s = statics(w);
            boxp(s, 1.0, 1.0, 10.0, 10.0, 0.0);
            let _ = ball(w, 3.0, 3.0, v * 0.7071, v * 0.7071, false, true);
            clean(&format!("outside corner {v}"), steps(w, 60));
            let w = world(0.0);
            let s = statics(w);
            seg(s, 10.0, -10.0, 10.0, 0.0);
            seg(s, 10.0, 0.0, 10.0, 10.0);
            let _ = ball(w, 4.0, 0.0, v, 0.0, false, true);
            clean(&format!("segments end to end {v}"), steps(w, 60));
        }
    }
    let c = minus(counts(), c0);
    println!("ends and corners: continuous {c:?}");
    assert!(c.3 >= 12, "too few impacts: {c:?}");
}

/// two fast balls head on and glancing: a plain fast body sweeps only against static shapes (solver.c 417-425), so no
/// time of impact between them; a bullet sweeps the dynamic tree too
#[test]
fn two_fast_balls() {
    hooks();
    unsafe {
        for bullet in [false, true] {
            let c0 = counts();
            for (vy, gap) in [(0.0f32, 0.0f32), (0.0, 0.6), (3.0, 0.3)] {
                for v in [30.0f32, ROOM_MAX, 3.0 * ROOM_MAX] {
                    let w = world(0.0);
                    let _ = ball(w, 0.0, 0.0, v, vy, bullet, true);
                    let _ = ball(w, 12.0, gap, -v, 0.0, false, true);
                    clean(&format!("two balls bullet {bullet} v {v} gap {gap}"), steps(w, 40));
                }
            }
            let c = minus(counts(), c0);
            println!("two fast balls, bullet {bullet}: continuous {c:?}");
            assert!(c.0 > 0, "never swept: {c:?}");
            if bullet {
                assert!(c.2 > 0 && c.3 > 0, "a bullet found no impact: {c:?}");
            } else {
                assert_eq!(c.2, 0, "a plain fast body swept another dynamic body: {c:?}");
            }
        }
    }
}

/// a boost-speed ball at a wall after a boost (velocity set mid run, as the room's boost tile does), a ball leaving a
/// portal (moved, then sent at speed) and a bomb blast (the room's push, as a velocity) at the room's top speed
#[test]
fn boost_portal_and_blast() {
    hooks();
    let c0 = counts();
    unsafe {
        for v in [13.05f32, 20.0, ROOM_MAX] {
            let w = world(-10.0);
            let s = statics(w);
            boxp(s, 20.0, 0.5, 0.0, -0.5, 0.0);
            seg(s, 8.0, 0.0, 8.0, 6.0);
            let h = ball(w, 0.0, R, 4.0, 0.0, false, true);
            for _ in 0..10 {
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
            }
            tb2::tb_body_set_velocity(h, v, 0.0);
            clean(&format!("boost {v}"), steps(w, 60));
            let w = world(-10.0);
            let s = statics(w);
            boxp(s, 0.05, 5.0, 6.0, 0.0, 0.3);
            let h = ball(w, -5.0, 0.0, 0.0, 0.0, false, true);
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            tb2::tb_body_set_transform(h, 2.0, 0.0, 0.0);
            tb2::tb_body_set_velocity(h, v, 1.0);
            clean(&format!("portal {v}"), steps(w, 60));
            let w = world(-10.0);
            let s = statics(w);
            seg(s, -4.0, 6.0, 4.0, 6.0);
            let h = ball(w, 0.0, 0.0, 0.0, 0.0, false, true);
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            tb2::tb_body_apply_impulse(h, 0.2 * v, v, 0.0, 0.0, 1);
            clean(&format!("blast {v}"), steps(w, 60));
        }
    }
    let c = minus(counts(), c0);
    println!("boost, portal, blast: continuous {c:?}");
    assert!(c.3 > 0, "no impact: {c:?}");
}

/// a sleeping ball hit by a fast one (plain, then a bullet); a fast ball at a crate (static, then a dynamic crate hit
/// by a bullet)
#[test]
fn sleeper_and_crates() {
    hooks();
    let c0 = counts();
    unsafe {
        for bullet in [false, true] {
            let w = world(-10.0);
            let s = statics(w);
            boxp(s, 20.0, 0.5, 0.0, -0.5, 0.0);
            let sl = ball(w, 6.0, R, 0.0, 0.0, false, true);
            for _ in 0..200 {
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
            }
            assert_eq!(tb2::tb_body_is_awake(sl), 0, "the ball should be asleep");
            let _ = ball(w, -6.0, R, 3.0 * ROOM_MAX, 0.0, bullet, true);
            clean(&format!("sleeper bullet {bullet}"), steps(w, 60));
            let w = world(0.0);
            let s = statics(w);
            boxp(s, 0.5, 0.5, 10.0, 0.2, 0.4);
            let _ = ball(w, 0.0, 0.0, 3.0 * ROOM_MAX, 0.0, bullet, true);
            clean(&format!("static crate bullet {bullet}"), steps(w, 60));
            let w = world(0.0);
            let cr = tb2::tb_body_create(w, 2, 10.0, 0.2, 0.0, 0.0, 0.0, 1.0, 1);
            tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 18);
            boxp(cr, 0.5, 0.5, 0.0, 0.0, 0.0);
            let _ = ball(w, 0.0, 0.0, 3.0 * ROOM_MAX, 0.0, bullet, true);
            clean(&format!("dynamic crate bullet {bullet}"), steps(w, 60));
        }
    }
    let c = minus(counts(), c0);
    println!("sleeper and crates: continuous {c:?}");
    assert!(c.3 > 0, "no impact: {c:?}");
}

/// xorshift32, fixed seed
struct Rng(u32);
impl Rng {
    fn next(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }
    fn f(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * (self.next() >> 8) as f32 / (1u32 << 24) as f32
    }
}

/// `n` random fast-ball scenes from seed `seed`, 120 steps each: 1 to 4 walls (segments or thin boxes) at random
/// angles, 1 to 3 balls (some bullets, some with pre-solve off) at speeds up to 3 times the room's top speed, gravity
/// on or off
unsafe fn random_scenes(seed: u32, n: u32) -> Counts {
    hooks();
    let c0 = counts();
    let mut r = Rng(seed);
    // TOI_TRACE=1: each scene's counts and its static body's handle (the order control)
    let trace = std::env::var("TOI_TRACE").is_ok();
    for k in 0..n {
        let w = world(if r.next() & 1 == 0 { 0.0 } else { -10.0 });
        let s = statics(w);
        for _ in 0..1 + r.next() % 4 {
            let (cx, cy, a, l) = (r.f(-12.0, 12.0), r.f(-12.0, 12.0), r.f(0.0, 6.2832), r.f(1.0, 12.0));
            if r.next() & 1 == 0 {
                seg(s, cx - l * a.cos(), cy - l * a.sin(), cx + l * a.cos(), cy + l * a.sin());
            } else {
                boxp(s, l, r.f(0.03, 0.3), cx, cy, a);
            }
        }
        for _ in 0..1 + r.next() % 3 {
            let (x, y, a, v) = (r.f(-15.0, 15.0), r.f(-15.0, 15.0), r.f(0.0, 6.2832), r.f(0.0, 3.0 * ROOM_MAX));
            let _ = ball(w, x, y, v * a.cos(), v * a.sin(), r.next() % 4 == 0, r.next() % 3 != 0);
        }
        let ck = counts();
        clean(&format!("random scene {k} of seed {seed}"), steps(w, 120));
        if trace {
            println!("trace seed {seed:x} scene {k} static body {s}: {:?}", minus(counts(), ck));
        }
    }
    let c = minus(counts(), c0);
    println!("random scenes seed {seed} x{n}: continuous {c:?}");
    c
}
#[test]
fn random_fast_scenes_a() {
    let c = unsafe { random_scenes(0x5eed_0001, 500) };
    assert!(c.3 > 100, "too few impacts: {c:?}");
}
#[test]
fn random_fast_scenes_b() {
    let c = unsafe { random_scenes(0x5eed_0002, 500) };
    assert!(c.3 > 100, "too few impacts: {c:?}");
}
#[test]
fn random_fast_scenes_c() {
    let c = unsafe { random_scenes(0x5eed_0003, 500) };
    assert!(c.3 > 100, "too few impacts: {c:?}");
}
#[test]
fn random_fast_scenes_d() {
    let c = unsafe { random_scenes(0x5eed_0004, 500) };
    assert!(c.3 > 100, "too few impacts: {c:?}");
}

/// the planted faults' scene families (name, scenes), every shape with pre-solve off (a planted step runs twice in the
/// floor, so a hook call there would be counted twice and catch any fault)
const FAMILIES: [(&str, u32); 5] = [("walls", 20), ("phase 60", 2000), ("phase 120", 4000), ("wall end flip", 2000), ("spinning crate at a corner", 1000)];

/// scene k of family `fam`: its world and the steps to run
unsafe fn fault_scene(fam: usize, k: u32) -> (i32, u32) {
    let w = world(0.0);
    let s = statics_flags(w, 0);
    // a generator of its own per scene (any scene builds alone)
    let mut r = Rng((k + 1).wrapping_mul(0x9e37_79b9) ^ (fam as u32) << 24 ^ 0x5eed);
    r.next();
    r.next();
    match fam {
        0 => {
            // walls at 4 speeds and 5 angles, a fast spinning crate at a thin box
            let v = [20.0f32, ROOM_MAX, 90.0, 3.0 * ROOM_MAX][(k / 5) as usize];
            let (deg, wall) = [(0.0f32, 0), (30.0, 1), (60.0, 0), (45.0, 2), (20.0, 3)][(k % 5) as usize];
            match wall {
                0 => seg(s, 10.0, -40.0, 10.0, 40.0),
                1 => boxp(s, 0.05, 30.0, 10.0, 0.0, 0.2),
                _ => {
                    boxp(s, 0.5, 30.0, 10.0, 0.0, 0.0);
                    seg(s, 0.0, 9.0, 20.0, 9.0);
                }
            }
            let a = deg.to_radians();
            if wall == 3 {
                boxp(s, 0.05, 30.0, 12.0, 0.0, 0.1);
                let h = tb2::tb_body_create(w, 2, 5.0, 0.0, 0.3, 0.0, 0.0, 1.0, 1);
                tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 0);
                boxp(h, 0.6, 0.3, 0.0, 0.0, 0.0);
                tb2::tb_body_set_velocity(h, v * a.cos(), v * a.sin());
                tb2::tb_body_set_angular_velocity(h, 9.0);
            } else {
                let _ = ball(w, 5.0, 0.0, v * a.cos(), v * a.sin(), false, false);
            }
            (w, 60)
        }
        1 | 2 => {
            // a ball head on at a thin wall, its start stepped by 0.5 mm over one step's travel: the root finder's first
            // bisection lands for a few of them where the two tolerances decide differently (fault 22)
            let v = if fam == 1 { 60.0 } else { 120.0 };
            seg(s, 10.0, -40.0, 10.0, 40.0);
            let _ = ball(w, 5.0 + 0.0005 * k as f32, 0.0, v, 0.0, false, false);
            (w, 10)
        }
        3 => {
            // a ball from below a wall's end (a segment, or a box's corner) up to its face: the closest features flip from
            // the end inside one sweep, so a later distance query's cache differs from the one before it (fault 26)
            if k % 2 == 0 {
                seg(s, 10.0, 0.0, 10.0, 20.0);
            } else {
                boxp(s, 0.5, 10.0, 10.5, 10.0, 0.0);
            }
            let (x, y) = (r.f(10.0 - R - 2.0, 10.0 - R - 0.05), r.f(-2.0, -0.05));
            let (a, v) = (r.f(15.0, 80.0).to_radians(), r.f(30.0, 3.0 * ROOM_MAX));
            let _ = ball(w, x, y, v * a.cos(), v * a.sin(), false, false);
            (w, 10)
        }
        _ => {
            // a spinning crate past a box's corner: the separation is not linear in time (more root finder iterations)
            // and the witness edge flips
            boxp(s, 0.5, 10.0, 10.5, 10.0, 0.0);
            let h = tb2::tb_body_create(w, 2, r.f(6.0, 9.0), r.f(-3.0, -0.2), r.f(0.0, 3.1416), 0.0, 0.0, 1.0, 1);
            tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 0);
            boxp(h, 0.6, 0.3, 0.0, 0.0, 0.0);
            let (a, v) = (r.f(10.0, 80.0).to_radians(), r.f(30.0, 3.0 * ROOM_MAX));
            tb2::tb_body_set_velocity(h, v * a.cos(), v * a.sin());
            tb2::tb_body_set_angular_velocity(h, r.f(-30.0, 30.0));
            (w, 10)
        }
    }
}
fn probe_minus(a: [u64; 4], b: [u64; 4]) -> [u64; 4] {
    std::array::from_fn(|k| a[k] - b[k])
}

/// the fault families unplanted: B against A reads zero on every scene; prints each family's continuous counts and the
/// planted lines' reach (toi.rs probe: values in fault 22's band, separation functions after a first distance query,
/// of them with the cache changed by that query, root finder iterations)
#[test]
fn fault_families_read_zero_unplanted() {
    hooks();
    for (fam, (name, n)) in FAMILIES.iter().enumerate() {
        let (c0, p0) = (counts(), super::toi::probe());
        for k in 0..*n {
            let (w, ns) = unsafe { fault_scene(fam, k) };
            clean(&format!("{name} scene {k}"), unsafe { steps(w, ns) });
        }
        println!("family {name} x{n}: continuous {:?} probe {:?}", minus(counts(), c0), probe_minus(super::toi::probe(), p0));
    }
}

/// planted faults 22 (root finder tolerance), 23 (proxies swapped), 24 (the sweep's start at its end), 25 (no move
/// back), 26 (a stale simplex cache): each run over the families in order until the tee counts a difference; each must
/// be caught, and no hook may be called
#[test]
fn planted_faults_toi_are_caught() {
    for fault in 22..=26u32 {
        // each fault on a thread of its own: a fresh tee and floor (the first difference is per thread)
        let hit = std::thread::spawn(move || {
            hooks();
            let p0 = super::toi::probe();
            for (fam, (name, n)) in FAMILIES.iter().enumerate() {
                for k in 0..*n {
                    unsafe {
                        let (w, ns) = fault_scene(fam, k);
                        crate::floor::plant_fault(fault);
                        let d = steps(w, ns);
                        crate::floor::plant_fault(0);
                        let rep = tb2::tee_report();
                        assert!(!rep.contains("presolve."), "fault {fault}: a hook was called: {rep}");
                        if d.is_some() {
                            return Some((name, k, probe_minus(super::toi::probe(), p0), rep));
                        }
                    }
                }
            }
            None
        })
        .join()
        .unwrap();
        let Some((name, k, probe, rep)) = hit else { panic!("fault {fault} not caught by any family") };
        println!("fault {fault} caught: {name} scene {k} (probe until then {probe:?}): {}", rep.split('|').nth(1).unwrap_or(""));
    }
}
