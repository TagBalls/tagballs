// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2023
// Erin Catto (floor/LICENSE-box2d.txt).
//! The overflow colour through the tee (feature `tee-floor`: A Box2D, B the floor, compared bit for bit after every
//! step: body state, contacts and warm records): seeded crowded scenes of 20,000 steps each where bodies hold more
//! contacts than the 20 dynamic (22 static) colours can place, counted every step so a scene that never overflows
//! fails; world flags 7 (tb2.c's recolor every step: the overflow array in sorted order) and 3 (Box2D's own order:
//! appended on touch, swap-removed on end, sleep and destroy). Bodies of several shapes (a gear of 7 circles, a comb
//! of 3 boxes) give many contacts between one pair of bodies. And planted faults 13 (two overflow contacts solved in
//! swapped order) and 14 (the colour-or-overflow decision) reported at their first effective step.

use crate::tb2;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_f491_4f6c_dd1d)
    }
    fn unit(&mut self) -> f32 {
        (self.next() >> 40) as f32 / (1u64 << 24) as f32
    }
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * self.unit()
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

const SKIN: f32 = crate::world::SKIN as f32;
unsafe fn world(gx: f32, gy: f32, flags: i32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gx, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, flags);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
/// a pocket 0..wd wide, walls 14 high, its floor 12 tiles (one static body, every tile its own shape)
unsafe fn pocket(w: i32, wd: f32) {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
    let t = wd / 12.0;
    for k in 0..12 {
        let p = box_pts(t / 2.0, 0.5, t * (k as f32 + 0.5), -0.5);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    for (hx, hy, cx, cy) in [(0.5, 7.0, -0.5, 7.0), (0.5, 7.0, wd + 0.5, 7.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
}
/// 0 a ball; 1 a gear (a centre circle and 6 around it); 2 a big ball; 3 a crate; 4 a comb (3 boxes); 5 a plank;
/// 6 a rod of 10 small circles; 7 a bar of 8 small boxes (rods and bars lying on each other: 20+ contacts a pair)
unsafe fn body(w: i32, x: f32, y: f32, kind: u32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    match kind {
        0 => {
            tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
            assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.25) >= 0);
        }
        1 => {
            tb2::tb_def(1.0, 0.6, 0.0, 1, -1, 0, 0);
            assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.22) >= 0);
            for k in 0..6 {
                let a = k as f32 * (std::f32::consts::PI / 3.0);
                assert!(tb2::tb_shape_circle(h, 0.24 * a.cos(), 0.24 * a.sin(), 0.12) >= 0);
            }
        }
        2 => {
            tb2::tb_def(0.5, 0.4, 0.1, 1, -1, 0, 0);
            assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.8) >= 0);
        }
        3 => {
            tb2::tb_def(0.8, 0.4, 0.1, 1, -1, 0, 0);
            let p = box_pts(0.35, 0.25, 0.0, 0.0);
            assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
        }
        4 => {
            tb2::tb_def(0.8, 0.5, 0.0, 1, -1, 0, 0);
            for cx in [-0.32, 0.0, 0.32] {
                let p = box_pts(0.15, 0.15, cx, 0.0);
                assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
            }
        }
        6 => {
            tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
            for k in 0..10 {
                assert!(tb2::tb_shape_circle(h, -0.9 + 0.2 * k as f32, 0.0, 0.1) >= 0);
            }
        }
        7 => {
            tb2::tb_def(0.8, 0.5, 0.0, 1, -1, 0, 0);
            for k in 0..8 {
                let p = box_pts(0.12, 0.12, -0.84 + 0.24 * k as f32, 0.0);
                assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
            }
        }
        _ => {
            tb2::tb_def(0.6, 0.5, 0.05, 1, -1, 0, 0);
            let p = box_pts(1.1, 0.1, 0.0, 0.0);
            assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
        }
    }
    h
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}

#[derive(Default, Debug)]
struct Tally {
    /// most overflow contacts in one step, most with two points, steps with any, their sum
    peak: usize,
    peak_two: usize,
    steps_with: u32,
    sum: u64,
    /// mode 1: body-ticks asleep in the quiet part, overflow steps after the first disturbance
    asleep: u64,
    after_disturb: u32,
    /// mode 2: same-tick destroy and create made while the overflow array was not empty
    swaps: u32,
}
impl Tally {
    fn count(&mut self) {
        let (n, two) = super::overflow_now();
        self.peak = self.peak.max(n);
        self.peak_two = self.peak_two.max(two);
        self.steps_with += (n > 0) as u32;
        self.sum += n as u64;
    }
}

/// a pocket `wd` wide, `n` bodies poured from the top one every 8 ticks, kinds cycled from `mix`; 20,000 steps.
/// mode 0: a seeded nudge (impulse, velocity) about every 150 ticks (mode 2 too); mode 1: quiet for 5,000 ticks after the pour,
/// then a disturbance every 1,500; mode 2: every 20 ticks after the pour one body destroyed and another (a rod,
/// a gear, a rod, a ball in turn) made in the same tick (the freed contact ids come back on the new contacts); `swaps`
/// counts those made while the overflow array was not empty
unsafe fn pocket_scene(what: &str, seed: u64, wd: f32, n: usize, mix: &[u32], flags: i32, mode: u32) -> Tally {
    let w = world(0.0, -10.0, flags);
    pocket(w, wd);
    let mut r = Rng(seed);
    let mut hs: Vec<i32> = Vec::new();
    let mut t = Tally::default();
    let poured = n as u32 * 8;
    for step in 0..20_000u32 {
        if step % 8 == 0 && hs.len() < n && step < poured {
            let k = mix[hs.len() % mix.len()];
            let h = body(w, r.range(0.9, wd - 0.9), 12.0, k);
            tb2::tb_body_set_velocity(h, r.range(-1.0, 1.0), r.range(-3.0, 0.0));
            hs.push(h);
        }
        let quiet = mode == 1 && step < poured + 5_000;
        if !hs.is_empty() && !quiet {
            let h = hs[r.below(hs.len() as u64) as usize];
            match mode {
                0 | 2 if r.below(150) == 0 => match r.below(3) {
                    0 => tb2::tb_body_apply_impulse(h, r.range(-1.0, 1.0), r.range(0.0, 2.0), 0.0, 0.0, 1),
                    1 => tb2::tb_body_set_velocity(h, r.range(-2.0, 2.0), r.range(0.0, 6.0)),
                    _ => tb2::tb_body_apply_impulse(h, r.range(-0.3, 0.3), r.range(-0.3, 0.3), 0.1, 0.1, 1),
                },
                1 if (step - poured) % 1_500 == 0 => tb2::tb_body_apply_impulse(h, r.range(-2.0, 2.0), r.range(1.0, 4.0), 0.0, 0.0, 1),
                2 if step % 20 == 0 && step > poured => {
                    let over = super::overflow_now().0 > 0;
                    let i = r.below(hs.len() as u64) as usize;
                    tb2::tb_body_destroy(hs[i]);
                    hs.swap_remove(i);
                    let k = [6, 1, 6, 0][(step / 20 % 4) as usize];
                    hs.push(body(w, r.range(1.1, wd - 1.1), r.range(2.0, 6.0), k));
                    t.swaps += over as u32;
                }
                _ => {}
            }
        }
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        no_diff(what, step);
        t.count();
        if mode == 1 {
            if quiet {
                t.asleep += hs.iter().filter(|&&h| tb2::tb_body_is_awake(h) == 0).count() as u64;
            } else if step > poured + 5_000 && super::overflow_now().0 > 0 {
                t.after_disturb += 1;
            }
        }
    }
    let rep = tb2::tee_report();
    println!(
        "overflow scene {what}: 20,000 steps, 0 differing; bodies {}; overflow peak {} contacts ({} two-point), in {} steps, {} contact-steps; {t:?}; {rep}",
        hs.len(),
        t.peak,
        t.peak_two,
        t.steps_with,
        t.sum
    );
    assert!(!rep.contains("unimplemented"), "{rep}");
    assert!(t.peak > 0 && t.steps_with > 1_000, "{what}: the scene must send contacts to overflow: {t:?}");
    tb2::tb_world_destroy(w);
    t
}

/// (a) 12, 30 and 60 bodies poured into a small pocket (gears, balls, a big ball), both colour orders
#[test]
fn overflow_pocket_12_bit_identical() {
    unsafe {
        pocket_scene("pocket 12 recolor", 0x0f10_0012, 2.4, 12, &[6, 1, 0, 6], 7, 0);
        pocket_scene("pocket 12 box2d order", 0x0f11_0012, 2.4, 12, &[6, 1, 0, 6], 3, 0);
    }
}
#[test]
fn overflow_pocket_30_bit_identical() {
    unsafe {
        pocket_scene("pocket 30 recolor", 0x0f10_0030, 3.2, 30, &[6, 0, 1, 0, 2, 6], 7, 0);
        pocket_scene("pocket 30 box2d order", 0x0f11_0030, 3.2, 30, &[6, 0, 1, 0, 2, 6], 3, 0);
    }
}
#[test]
fn overflow_pocket_60_bit_identical() {
    unsafe {
        pocket_scene("pocket 60 recolor", 0x0f10_0060, 3.0, 60, &[0, 6, 0, 1, 6, 0, 6, 2, 1, 6], 7, 0);
        pocket_scene("pocket 60 box2d order", 0x0f11_0060, 3.0, 60, &[0, 6, 0, 1, 6, 0, 6, 2, 1, 6], 3, 0);
    }
}
/// (a) a pile at rest 5,000 ticks (asleep: its contacts leave the graph), then disturbed (back into it)
#[test]
fn overflow_pile_rest_then_disturbed_bit_identical() {
    unsafe {
        for (what, flags) in [("rest recolor", 7), ("rest box2d order", 3)] {
            let t = pocket_scene(what, 0x0f12_0030 + flags as u64, 3.0, 30, &[6, 0, 1, 3, 0], flags, 1);
            assert!(t.asleep > 10_000 && t.after_disturb > 100, "{what}: {t:?}");
        }
    }
}
/// (a) bodies leave and enter a crowded pocket in the same tick while the overflow array is not empty
#[test]
fn overflow_leave_and_enter_same_tick_bit_identical() {
    unsafe {
        for (what, flags) in [("leave-enter recolor", 7), ("leave-enter box2d order", 3)] {
            let t = pocket_scene(what, 0x0f13_0030 + flags as u64, 3.0, 30, &[6, 0, 6, 1, 0, 2], flags, 2);
            assert!(t.swaps > 100, "{what}: {t:?}");
        }
    }
}
/// (a) crates, combs, planks and balls mixed: two-point contacts in the overflow
#[test]
fn overflow_crates_and_balls_bit_identical() {
    unsafe {
        for (what, flags) in [("crates recolor", 7), ("crates box2d order", 3)] {
            let t = pocket_scene(what, 0x0f14_0030 + flags as u64, 3.0, 36, &[7, 3, 0, 4, 5, 7, 1, 0], flags, 0);
            assert!(t.peak_two > 0, "{what}: no two-point contact reached the overflow: {t:?}");
        }
    }
}
/// (a) a ball in the middle of a tight ring of 8 gears inside a round wall of 16 tiles, no gravity, nudged (the ball
/// studded: a ring of 8 single-shape neighbours alone can never fill 20 colours)
#[test]
fn overflow_ring_of_8_bit_identical() {
    unsafe {
        for (what, flags) in [("ring recolor", 7), ("ring box2d order", 3)] {
            let w = world(0.0, 0.0, flags);
            let wall = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
            tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
            for k in 0..16 {
                let a = k as f32 * (std::f32::consts::PI / 8.0);
                let (c, s) = (a.cos(), a.sin());
                let (cx, cy) = (1.57 * c, 1.57 * s);
                // a tile 0.5 x 0.27 half-extents turned to face the centre
                let (hx, hy) = (0.25, 0.27);
                let p = [cx + hx * c - hy * s, cy + hx * s + hy * c, cx - hx * c - hy * s, cy - hx * s + hy * c, cx - hx * c + hy * s, cy - hx * s - hy * c, cx + hx * c + hy * s, cy + hx * s - hy * c];
                assert!(tb2::tb_shape_polygon(wall, p.as_ptr(), 4, SKIN) >= 0);
            }
            // the ball in the middle: a core and 24 studs on its rim (each stud its own contact with a ring gear)
            let centre = tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.1, 0.1, 1.0, 1);
            tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
            assert!(tb2::tb_shape_circle(centre, 0.0, 0.0, 0.45) >= 0);
            for k in 0..24 {
                let a = k as f32 * (std::f32::consts::PI / 12.0);
                assert!(tb2::tb_shape_circle(centre, 0.45 * a.cos(), 0.45 * a.sin(), 0.12) >= 0);
            }
            let mut hs = vec![centre];
            for k in 0..8 {
                let a = k as f32 * (std::f32::consts::PI / 4.0) + 0.2;
                hs.push(body(w, 0.94 * a.cos(), 0.94 * a.sin(), 1));
            }
            let mut r = Rng(0x0f15_0008 + flags as u64);
            let mut t = Tally::default();
            for step in 0..20_000u32 {
                if step % 60 == 0 {
                    let h = hs[r.below(hs.len() as u64) as usize];
                    tb2::tb_body_apply_impulse(h, r.range(-1.5, 1.5), r.range(-1.5, 1.5), 0.0, 0.0, 1);
                }
                // the ring kept tight: every gear pulled toward the middle
                for &h in &hs[1..] {
                    let mut o = [0.0f32; 6];
                    tb2::tb_body_read(h, o.as_mut_ptr());
                    tb2::tb_body_apply_force_center(h, -20.0 * o[0], -20.0 * o[1], 0);
                }
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
                no_diff(what, step);
                t.count();
            }
            let rep = tb2::tee_report();
            println!("overflow scene {what}: 20,000 steps, 0 differing; overflow peak {} ({} two-point), in {} steps, {} contact-steps; {rep}", t.peak, t.peak_two, t.steps_with, t.sum);
            assert!(!rep.contains("unimplemented"), "{rep}");
            assert!(t.peak > 0 && t.steps_with > 1_000, "{what}: the ring must send contacts to overflow: {t:?}");
            tb2::tb_world_destroy(w);
        }
    }
}

/// (b) a planted fault is reported by the tee at the step it first changes a value (fault_first_step)
unsafe fn fault_case(k: u32, flags: i32) {
    let w = world(0.0, -10.0, flags);
    pocket(w, 3.0);
    let mut r = Rng(0x0f16_0000 + k as u64);
    let mix = [6, 0, 1, 6, 2];
    let mut hs = Vec::new();
    let nudge = |r: &mut Rng, hs: &Vec<i32>, step: u32| {
        if step % 30 == 0 {
            let h = hs[r.below(hs.len() as u64) as usize];
            tb2::tb_body_apply_impulse(h, r.range(-1.0, 1.0), r.range(0.0, 2.0), 0.0, 0.0, 1);
        }
    };
    let mut step = 0u32;
    // poured, then nudged until the overflow holds at least 2 contacts
    while step < 400 || super::overflow_now().0 < 2 {
        assert!(step < 6000, "fault {k}: no overflow to plant into");
        if step % 8 == 0 && step < 30 * 8 {
            let h = body(w, r.range(0.9, 2.1), 12.0, mix[(step / 8) as usize % mix.len()]);
            tb2::tb_body_set_velocity(h, r.range(-1.0, 1.0), -2.0);
            hs.push(h);
        }
        nudge(&mut r, &hs, step);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        step += 1;
    }
    no_diff("fault setup", step);
    let before = super::overflow_now().0;
    super::plant_fault(k);
    let mut got = None;
    for _ in 0..3000 {
        nudge(&mut r, &hs, step);
        step += 1;
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if let Some(d) = tb2::tee_first_diff() {
            got = Some(d);
            break;
        }
    }
    let first = super::fault_first_step();
    super::plant_fault(0);
    println!("fault {k} (flags {flags}): overflow {before} when planted; floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
    tb2::tb_world_destroy(w);
    let (_w, step) = got.expect("the tee saw no difference");
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_overflow_order_is_reported_at_its_first_step() {
    unsafe { fault_case(13, 3) }
}
#[test]
fn planted_fault_overflow_decision_is_reported_at_its_first_step() {
    unsafe { fault_case(14, 7) }
}

/// the unimplemented counter keeps the first step each name was counted at (a body type change is still unported; it
/// was the weld joint until the weld was ported)
#[test]
fn unimplemented_counter_records_its_first_step() {
    unsafe {
        let w = world(0.0, -10.0, 7);
        pocket(w, 3.0);
        let a = body(w, 1.0, 1.0, 0);
        let b = body(w, 2.0, 1.0, 0);
        for _ in 0..5 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
        }
        let _ = b;
        tb2::tb_body_set_type(a, 1);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        let f = super::unimplemented_first();
        println!("unimplemented first: {f:?}; {}", tb2::tee_report());
        assert!(f.iter().any(|e| e.0 == "tb_body_set_type" && e.2 == 5), "{f:?}");
        assert!(tb2::tee_report().contains("floor: first tb_body_set_type at B world"));
        tb2::tb_world_destroy(w);
    }
}

/// A's contact solver width 4 (measured to give the floor's bits on the core set: solve.rs) is a note at every step, never
/// unimplemented, so a 4-wide A (an x86_64 without AVX2, arm64, wasm32) can read clean; a width other than 4 or 8 is
/// still counted as unimplemented. A's own width first (8 on an AVX2 box, 4 elsewhere: noted, nothing unimplemented),
/// then A answered as 4 (noted every step), then 16 (unimplemented every step), then 8 (nothing).
#[test]
fn lanes_four_is_a_note_and_other_widths_are_unimplemented() {
    use super::solve::{engine_lanes, lanes_note, lanes_unimplemented, set_lanes_as_if, LANES};
    assert_eq!((lanes_unimplemented(8), lanes_note(8)), (None, None));
    assert!(lanes_unimplemented(4).is_none() && lanes_note(4).is_some());
    assert!(lanes_unimplemented(16).is_some() && lanes_note(16).is_none());
    let (note, other) = (lanes_note(4).unwrap(), lanes_unimplemented(16).unwrap());
    let notes = || super::note_counts().iter().find(|e| e.0 == note).map_or(0, |e| e.1);
    let unimpl = || super::unimplemented_counts().iter().map(|e| e.1).sum::<u64>();
    let other_n = || super::unimplemented_counts().iter().find(|e| e.0 == other).map_or(0, |e| e.1);
    let own = engine_lanes();
    println!("A's contact solver width on this machine: {own} (the floor: {LANES})");
    unsafe {
        let w = world(0.0, -10.0, 7);
        pocket(w, 3.0);
        body(w, 1.0, 1.0, 0);
        body(w, 2.0, 1.0, 0);
        let step = |k: u32| {
            for _ in 0..k {
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
            }
        };
        step(3);
        assert_eq!(notes(), if own == 4 { 3 } else { 0 }, "A's own width {own}");
        assert_eq!(unimpl(), 0, "A's own width {own}: {}", tb2::tee_report());
        let n0 = notes();
        set_lanes_as_if(4);
        step(5);
        assert_eq!((notes() - n0, unimpl()), (5, 0), "{}", tb2::tee_report());
        set_lanes_as_if(16);
        step(2);
        assert_eq!((notes() - n0, other_n()), (5, 2), "{}", tb2::tee_report());
        set_lanes_as_if(8);
        step(1);
        set_lanes_as_if(0);
        assert_eq!((notes() - n0, other_n()), (5, 2));
        let r = tb2::tee_report();
        assert!(r.contains("floor: note contact solver width 4") && r.contains("floor: unimplemented contact solver width not 4 or 8 x2;"), "{r}");
        tb2::tb_world_destroy(w);
    }
}

#[test]
fn tee_summary_counts_overflow_steps_and_constraints() {
    unsafe {
        let t = pocket_scene("pocket 12 counted", 0x0f13_0012, 2.4, 12, &[6, 1, 0, 6], 7, 0);
        assert!(t.steps_with > 0, "{t:?}");
        let r = tb2::tee_report();
        let want = format!("overflow-steps {} overflow-constraints {} ", t.steps_with, t.sum);
        assert!(r.contains(&want), "want {want:?} in {r}");
    }
}
