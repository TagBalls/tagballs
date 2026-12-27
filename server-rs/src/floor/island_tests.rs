// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2023
// Erin Catto (floor/LICENSE-box2d.txt).
//! Sleep on the floor through the tee (feature `tee-floor`: A Box2D, B the floor, compared bit for bit after every
//! step: body state with the awake flag (solver set) and sleep time, contacts and warm records): seeded scenes of
//! 20,000 steps each where balls come to rest alone, in a touching pile and against a wall, are woken by another ball,
//! a force, an impulse, a velocity, a set-transform, set-awake, sleeping turned off, a destroyed neighbour; a pile one
//! ball leaves. And planted fault 9 (the sleep decision) reported at its first effective step.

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
/// a pit-like world: gravity down, sleep on, the room's flags
unsafe fn sleep_world(gx: f32, gy: f32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gx, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
/// a bin 0..wd x 0..12 of static boxes, a capsule ledge and a segment step inside
unsafe fn bin(w: i32, wd: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(wd / 2.0 + 1.0, 0.5, wd / 2.0, -0.5), (wd / 2.0 + 1.0, 0.5, wd / 2.0, 12.5), (0.5, 6.0, -0.5, 6.0), (0.5, 6.0, wd + 0.5, 6.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    assert!(tb2::tb_shape_capsule(b, wd - 2.0, 6.0, wd - 0.2, 5.0, 0.1) >= 0);
    assert!(tb2::tb_shape_segment(b, 0.0, 3.0, 1.2, 2.6) >= 0);
    b
}
/// kind 0: a pit ball (pit.rs: fixed rotation, sleeping turned on after, its own sleep speed, the rest rule, a set
/// mass); kind 1: a ball made sleepy at creation (flags 1), free to roll, Box2D's own sleep speed; kind 2: a crate
unsafe fn sleeper(w: i32, x: f32, y: f32, kind: u32) -> i32 {
    match kind {
        0 => {
            let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.6, 0.0, 1.0, 4);
            tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
            tb2::tb_body_set_sleep(h, 1);
            tb2::tb_body_set_sleep_threshold(h, 0.25);
            tb2::tb_body_set_rest_rule(h, 1);
            tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 16);
            assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.475) >= 0);
            tb2::tb_body_set_mass(h, 0.7, 0.0, 0.0, 0.0);
            h
        }
        1 => {
            let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.5, 0.5, 1.0, 1);
            tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
            assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.4) >= 0);
            h
        }
        _ => {
            let h = tb2::tb_body_create(w, 2, x, y, 0.3, 0.8, 0.8, 1.0, 1);
            let p = box_pts(0.4, 0.3, 0.0, 0.0);
            tb2::tb_def(0.6, 0.4, 0.1, 1, -1, 0, 0);
            assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
            h
        }
    }
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}
fn awake(h: i32) -> bool {
    unsafe { tb2::tb_body_is_awake(h) != 0 }
}

#[derive(Default)]
struct Tally {
    fell_asleep: u32,
    woke: u32,
    asleep_ticks: u64,
    events: [u32; 12],
}
/// one scene: `n` bodies in a bin `wd` wide (kinds mixed by `kinds`), gravity (gx, gy); 20,000 steps, every tick one
/// seeded event with chance 1 in `every` (else none: piles get time to fall asleep); 0 differing fields every step
unsafe fn scene(what: &str, seed: u64, wd: f32, n: usize, kinds: u32, gx: f32, gy: f32, every: u64) -> Tally {
    let w = sleep_world(gx, gy);
    bin(w, wd);
    let mut r = Rng(seed);
    let mut hs: Vec<i32> = Vec::new();
    let mut t = Tally::default();
    for k in 0..n {
        let x = 0.6 + (k as f32 * 1.0) % (wd - 1.2);
        let y = 0.6 + (k as f32 * 1.0 / (wd - 1.2)).floor() * 1.0;
        hs.push(sleeper(w, x, y, if kinds == 3 { (k % 3) as u32 } else { kinds }));
    }
    let mut was: Vec<bool> = hs.iter().map(|&h| awake(h)).collect();
    for step in 0..20_000u32 {
        if !hs.is_empty() && r.below(every) == 0 {
            let i = r.below(hs.len() as u64) as usize;
            let h = hs[i];
            let e = r.below(12) as usize;
            t.events[e] += 1;
            match e {
                // woken by a force, an impulse (wake asked), a velocity, an angular velocity
                0 => tb2::tb_body_apply_force_center(h, r.range(-30.0, 30.0), r.range(0.0, 60.0), 1),
                1 => tb2::tb_body_apply_impulse(h, r.range(-1.0, 1.0), r.range(0.0, 2.0), 0.0, 0.0, 1),
                2 => tb2::tb_body_set_velocity(h, r.range(-3.0, 3.0), r.range(0.0, 8.0)),
                3 => tb2::tb_body_apply_force_center(h, r.range(-30.0, 30.0), r.range(0.0, 60.0), 0),
                // set-transform: a small nudge (still touching: stays asleep, manifolds refreshed) or a lift (out of
                // touch: wakes)
                4 => {
                    let mut o = [0.0f32; 6];
                    tb2::tb_body_read(h, o.as_mut_ptr());
                    let dy = if r.below(2) == 0 { r.range(-0.01, 0.01) } else { r.range(0.5, 2.0) };
                    tb2::tb_body_set_transform(h, o[0] + r.range(-0.01, 0.01), o[1] + dy, o[2]);
                }
                5 => tb2::tb_body_set_awake(h, 1),
                6 => tb2::tb_body_set_awake(h, 0),
                7 => {
                    tb2::tb_body_set_sleep(h, 0);
                    tb2::tb_world_step(w, 1.0 / 60.0, 4);
                    no_diff(what, step);
                    tb2::tb_body_set_sleep(h, 1);
                }
                // another ball thrown in
                8 if hs.len() < n + 6 => {
                    let k = r.below(3) as u32;
                    let nh = sleeper(w, r.range(0.8, wd - 0.8), 10.5, k);
                    tb2::tb_body_set_velocity(nh, r.range(-2.0, 2.0), r.range(-6.0, 0.0));
                    hs.push(nh);
                    was.push(awake(nh));
                }
                // a neighbour destroyed
                9 if hs.len() > n / 2 => {
                    tb2::tb_body_destroy(h);
                    hs.swap_remove(i);
                    was.swap_remove(i);
                }
                // one ball leaves the pile: a velocity up and out of it
                10 => tb2::tb_body_set_velocity(h, r.range(-1.0, 1.0), 9.0),
                // the rest rule turned off then on (tb2.c's recolor reads it)
                _ => tb2::tb_body_set_rest_rule(h, (r.below(2)) as i32),
            }
        }
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        no_diff(what, step);
        for (k, &h) in hs.iter().enumerate() {
            let a = awake(h);
            if was[k] && !a {
                t.fell_asleep += 1;
            } else if !was[k] && a {
                t.woke += 1;
            }
            if !a {
                t.asleep_ticks += 1;
            }
            was[k] = a;
        }
    }
    let rep = tb2::tee_report();
    println!(
        "sleep scene {what}: 20,000 steps, 0 differing; bodies {} at the end, {} fell asleep, {} woke, {} body-ticks asleep; events {:?}; {rep}",
        hs.len(),
        t.fell_asleep,
        t.woke,
        t.asleep_ticks,
        t.events
    );
    assert!(!rep.contains("unimplemented"), "{rep}");
    tb2::tb_world_destroy(w);
    t
}

/// (a) a ball alone comes to rest on the floor and sleeps; woken by each event in turn
#[test]
fn sleep_alone_bit_identical() {
    unsafe {
        let t = scene("alone", 0x51ee_0001, 6.0, 1, 0, 0.0, -10.0, 600);
        assert!(t.fell_asleep > 10 && t.woke > 10, "{} {}", t.fell_asleep, t.woke);
        let t = scene("alone rolling", 0x51ee_0002, 6.0, 1, 1, 0.0, -10.0, 600);
        assert!(t.fell_asleep > 5, "{}", t.fell_asleep);
    }
}
/// (a) a touching pile in a narrow bin, pit balls; and mixed kinds (pit balls, rolling balls, crates)
#[test]
fn sleep_pile_bit_identical() {
    unsafe {
        let t = scene("pit pile", 0x51ee_0003, 3.2, 12, 0, 0.0, -10.0, 300);
        assert!(t.fell_asleep > 50 && t.woke > 50, "{} {}", t.fell_asleep, t.woke);
        let t = scene("mixed pile", 0x51ee_0004, 4.2, 14, 3, 0.0, -10.0, 300);
        assert!(t.fell_asleep > 20, "{}", t.fell_asleep);
    }
}
/// (a) balls at rest against a wall (gravity sideways)
#[test]
fn sleep_against_wall_bit_identical() {
    unsafe {
        let t = scene("wall", 0x51ee_0005, 8.0, 5, 3, -10.0, -2.0, 400);
        assert!(t.fell_asleep > 10, "{}", t.fell_asleep);
    }
}
/// (a) a quiet pile (few events) where one ball at a time is sent out: the rest stay asleep or wake as the engine
/// decides; set-awake on and off (the split before a forced sleep)
#[test]
fn sleep_pile_one_leaves_bit_identical() {
    unsafe {
        let w = sleep_world(0.0, -10.0);
        bin(w, 3.2);
        let hs: Vec<i32> = (0..10).map(|k| sleeper(w, 0.6 + (k % 2) as f32 * 1.0, 0.6 + k as f32 * 1.0, 0)).collect();
        let mut r = Rng(0x51ee_0006);
        let mut slept_while_left = 0;
        for step in 0..20_000u32 {
            if step % 500 == 250 {
                let h = hs[r.below(hs.len() as u64) as usize];
                match r.below(3) {
                    0 => tb2::tb_body_set_velocity(h, 0.0, 12.0),
                    1 => tb2::tb_body_set_awake(h, 0),
                    _ => tb2::tb_body_set_awake(h, 1),
                }
            }
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            no_diff("one leaves", step);
            if step % 500 == 400 && hs.iter().any(|&h| awake(h)) && hs.iter().any(|&h| !awake(h)) {
                slept_while_left += 1;
            }
        }
        let rep = tb2::tee_report();
        println!("sleep scene one leaves: 20,000 steps, 0 differing; ticks with part of the pile asleep {slept_while_left}; {rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

/// (c) planted fault 9 (an island sleeps after half of B2_TIME_TO_SLEEP) is reported at its first effective step
#[test]
fn planted_fault_sleep_decision_is_reported_at_its_first_step() {
    unsafe {
        let w = sleep_world(0.0, -10.0);
        bin(w, 3.2);
        for k in 0..6 {
            sleeper(w, 0.6 + (k % 2) as f32 * 1.0, 0.6 + k as f32 * 1.0, 0);
        }
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        super::plant_fault(9);
        let mut got = None;
        for _ in 0..3000 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault 9: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        let (_w, step) = got.expect("the tee saw no difference");
        assert!(first > 0);
        assert_eq!(step, first);
    }
}

/// M4 surface item 1: tb_body_is_awake answers from the floor too, and the tee compares the two answers at every call
/// (call.return). Balls fall asleep and are woken; every read is compared, both answers are seen, none differ. Control
/// in the same test: the floor's copy of one awake ball is put to sleep behind the tee's back, and the next read is
/// counted as a call.return difference.
#[test]
fn is_awake_answered_by_the_floor_and_compared() {
    let reads = |rep: &str| -> u64 { rep.split("awake-reads-compared ").nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(u64::MAX) };
    unsafe {
        let w = sleep_world(0.0, -10.0);
        let _ = bin(w, 6.0);
        let hs: Vec<i32> = (0..4).map(|k| sleeper(w, 1.0 + k as f32 * 1.2, 2.0, 0)).collect();
        let (mut asleep, mut up, mut n) = (0u64, 0u64, 0u64);
        for step in 0..1200u32 {
            if step == 700 {
                tb2::tb_body_set_awake(hs[0], 1);
            }
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            no_diff("is_awake", step);
            for &h in &hs {
                if awake(h) { up += 1 } else { asleep += 1 }
                n += 1;
            }
        }
        let rep = tb2::tee_report();
        assert!(asleep > 0 && up > 0, "asleep {asleep} awake {up}");
        assert_eq!(reads(&rep), n, "{rep}");
        assert!(!rep.contains("call.return"), "{rep}");
        // control: B's ball asleep, A's awake
        tb2::tb_body_set_awake(hs[1], 1);
        crate::floor::tb_body_set_awake(tb2::tee_b_body(hs[1]), 0);
        assert!(awake(hs[1]));
        let rep = tb2::tee_report();
        assert!(rep.contains("call.return=1"), "the control was not counted: {rep}");
        tb2::tb_world_destroy(w);
    }
}
