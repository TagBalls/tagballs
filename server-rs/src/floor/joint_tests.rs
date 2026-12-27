// Tests of the floor's joints (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c)
// 2023 Erin Catto (floor/LICENSE-box2d.txt).
//! Revolute and prismatic joints through the tee (feature `tee-floor`: A Box2D, B the floor, compared bit for bit
//! after every step: body state, contacts, warm records and every joint's stored state by field name, joint.rs JNAMES).
//! Seeded scenes of 20,000 steps, each counting the feature it is there for (a limit pushing, a motor at its limit,
//! bodies asleep with their joints, overflow next to a joint, joints destroyed and made again), so a scene that never
//! reaches it fails. And planted faults 15 (the revolute solve) and 16 (joints solved after the contacts) reported at
//! their first effective step. The spring is not reachable through tb2.c (no def sets enableSpring): no scene.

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
unsafe fn world(gy: f32, flags: i32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, flags);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
/// the ground at the origin: a floor 0..wd of 12 tiles (each its own shape) and two walls 8 high
unsafe fn ground(w: i32, wd: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
    let t = wd / 12.0;
    let tiles = (0..12).map(|k| (t / 2.0, 0.5, t * (k as f32 + 0.5), -0.5));
    for (hx, hy, cx, cy) in tiles.chain([(0.5, 4.0, -0.5, 4.0), (0.5, 4.0, wd + 0.5, 4.0)]) {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
unsafe fn ball(w: i32, x: f32, y: f32, r: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, r) >= 0);
    h
}
unsafe fn bar(w: i32, x: f32, y: f32, hx: f32, hy: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.2, 0.5, 1.0, 1);
    tb2::tb_def(1.0, 0.6, 0.0, 1, -1, 0, 0);
    let p = box_pts(hx, hy, 0.0, 0.0);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
/// a gear: a centre circle and 6 around it (many contacts per pair: overflow)
unsafe fn gear(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    tb2::tb_def(1.0, 0.6, 0.0, 1, -1, 0, 0);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.22) >= 0);
    for k in 0..6 {
        let a = k as f32 * (std::f32::consts::PI / 3.0);
        assert!(tb2::tb_shape_circle(h, 0.24 * a.cos(), 0.24 * a.sin(), 0.12) >= 0);
    }
    h
}
/// a hinge between the ground (at the origin) and body b at world point (x, y); b's place and angle as made
#[allow(clippy::too_many_arguments)]
unsafe fn hinge(g: i32, b: i32, x: f32, y: f32, limit: Option<(f32, f32)>, motor: Option<(f32, f32)>) -> i32 {
    let mut o = [0.0f32; 6];
    tb2::tb_body_read(b, o.as_mut_ptr());
    let (c, s) = (o[2].cos(), o[2].sin());
    let (dx, dy) = (x - o[0], y - o[1]);
    let (lx, ly) = (c * dx + s * dy, -s * dx + c * dy);
    let (on, lo, hi) = limit.map_or((0, 0.0, 0.0), |l| (1, l.0, l.1));
    let (m, sp, tq) = motor.map_or((0, 0.0, 0.0), |m| (1, m.0, m.1));
    let j = tb2::tb_joint_revolute(g, b, x, y, lx, ly, o[2], on, lo, hi, m, sp, tq, 0);
    assert!(j >= 0);
    j
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}

#[derive(Default, Debug)]
struct Tally {
    joint_steps: u64,
    lower: u64,
    upper: u64,
    motor_max: u64,
    asleep: u64,
    destroyed: u32,
}
impl Tally {
    /// from the floor's stored joint words (B's): lowerImpulse 26, upperImpulse 27, motorImpulse 25, maxMotor 31
    fn count(&mut self, joints: &[i32]) {
        let h = (1.0f32 / 60.0) / 4.0;
        for &j in joints {
            let Some(s) = super::joint_state(tb2::tee_b_joint(j)) else { continue };
            let f = |k: usize| f32::from_bits(s[k]);
            self.joint_steps += 1;
            self.lower += (f(26) > 0.0) as u64;
            self.upper += (f(27) > 0.0) as u64;
            if f(31) > 0.0 && f(25).abs() >= 0.999 * h * f(31) {
                self.motor_max += 1;
            }
        }
    }
}

/// run `steps` steps of world w: `act` before each, the tee clean after each, the tally from `joints`
unsafe fn run(what: &str, w: i32, joints: &mut Vec<i32>, steps: u32, r: &mut Rng, mut act: impl FnMut(u32, &mut Vec<i32>, &mut Rng, &mut Tally)) -> Tally {
    let mut t = Tally::default();
    for step in 0..steps {
        act(step, joints, r, &mut t);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        no_diff(what, step);
        t.count(joints);
    }
    let rep = tb2::tee_report();
    println!("joint scene {what}: {steps} steps, 0 differing; {t:?}; {rep}");
    assert!(!rep.contains("unimplemented"), "{rep}");
    assert!(t.joint_steps > 0);
    tb2::tb_world_destroy(w);
    t
}

/// a door on a hinge (flat: no gravity) pushed by balls thrown at it
#[test]
fn joint_door_pushed_by_balls_bit_identical() {
    unsafe {
        let w = world(0.0, 7);
        let g = ground(w, 8.0);
        let door = bar(w, 4.0, 2.8, 0.06, 0.8);
        let mut js = vec![hinge(g, door, 4.0, 2.0, None, None)];
        let mut balls: Vec<i32> = Vec::new();
        let mut r = Rng(0x0d00_0001);
        run("door", w, &mut js, 20_000, &mut r, |step, _, r, _| {
            if step % 90 == 0 {
                let left = r.below(2) == 0;
                let h = ball(w, if left { 1.0 } else { 7.0 }, r.range(1.6, 3.6), r.range(0.15, 0.3));
                tb2::tb_body_set_velocity(h, if left { r.range(3.0, 9.0) } else { -r.range(3.0, 9.0) }, r.range(-1.0, 1.0));
                balls.push(h);
                if balls.len() > 12 {
                    tb2::tb_body_destroy(balls.remove(0));
                }
            }
        });
    }
}
/// a hinge with limits hit at both ends (gravity, kicks up and down)
#[test]
fn joint_hinge_limits_both_ends_bit_identical() {
    unsafe {
        for flags in [7, 3] {
            let w = world(-10.0, flags);
            let g = ground(w, 8.0);
            let b = bar(w, 4.0, 3.0, 1.0, 0.08);
            let mut js = vec![hinge(g, b, 3.0, 3.0, Some((-0.6, 0.9)), None)];
            let mut r = Rng(0x0d00_0002 + flags as u64);
            let t = run("limits", w, &mut js, 20_000, &mut r, |step, _, r, _| {
                if step % 150 == 0 {
                    tb2::tb_body_apply_impulse(b, 0.0, r.range(0.5, 4.0), 4.8, 3.0, 1);
                }
            });
            assert!(t.lower > 100 && t.upper > 100, "{t:?}");
        }
    }
}
/// a motor spinning a bar into balls, at its torque limit
#[test]
fn joint_motor_bar_hits_balls_bit_identical() {
    unsafe {
        let w = world(-10.0, 7);
        let g = ground(w, 6.0);
        let b = bar(w, 3.0, 1.6, 1.2, 0.08);
        let mut js = vec![hinge(g, b, 3.0, 1.6, None, Some((5.0, 6.0)))];
        let mut r = Rng(0x0d00_0003);
        let t = run("motor", w, &mut js, 20_000, &mut r, |step, _, r, _| {
            if step % 10 == 0 && step < 300 {
                ball(w, r.range(0.4, 5.6), 6.0, r.range(0.15, 0.3));
            }
        });
        assert!(t.motor_max > 100, "{t:?}");
    }
}
/// hinged bodies (one on the ground, a pair hinged to each other) come to rest and sleep, woken by a dropped ball
#[test]
fn joint_rest_sleep_and_wake_bit_identical() {
    unsafe {
        let w = world(-10.0, 3);
        let g = ground(w, 8.0);
        let b = bar(w, 2.0, 1.0, 0.8, 0.08);
        let c = bar(w, 5.0, 0.6, 0.6, 0.08);
        let d = bar(w, 6.2, 0.6, 0.6, 0.08);
        let mut js = vec![hinge(g, b, 1.2, 1.0, Some((-0.4, 0.2)), None), hinge(g, c, 4.4, 0.6, None, None)];
        // c to d at their meeting point (a dynamic pair)
        js.push(tb2::tb_joint_revolute(c, d, 0.6, 0.0, -0.6, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0));
        let mut r = Rng(0x0d00_0004);
        let bodies = [b, c, d];
        let t = run("sleep", w, &mut js, 20_000, &mut r, |step, _, r, t| {
            t.asleep += bodies.iter().filter(|&&h| tb2::tb_body_is_awake(h) == 0).count() as u64;
            if step % 3000 == 2999 {
                let h = ball(w, r.range(1.0, 7.0), 5.0, 0.2);
                tb2::tb_body_set_velocity(h, 0.0, -3.0);
            }
        });
        assert!(t.asleep > 3000, "{t:?}");
    }
}
/// a slider with limits and a motor carrying a crate; a second slider (the room's: limit, no motor) pushed about
#[test]
fn joint_slider_motor_crate_bit_identical() {
    unsafe {
        let w = world(-10.0, 7);
        let g = ground(w, 8.0);
        let p = bar(w, 4.0, 1.0, 0.8, 0.1);
        let crate_ = bar(w, 4.0, 1.4, 0.25, 0.25);
        let v = bar(w, 1.5, 2.0, 0.3, 0.3);
        let mut js = vec![
            tb2::tb_joint_prismatic(g, p, 4.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1, -2.0, 2.0, 1, 1.5, 40.0, 0),
            tb2::tb_joint_prismatic(g, v, 1.5, 2.0, 0.0, 0.0, std::f32::consts::FRAC_PI_2, 0.0, 1, 0.0, 3.0, 0, 0.0, 0.0, 0),
        ];
        assert!(js.iter().all(|&j| j >= 0));
        tb2::tb_body_set_damping(v, 1.0, 0.0);
        let _ = crate_;
        let mut r = Rng(0x0d00_0005);
        let t = run("slider", w, &mut js, 20_000, &mut r, |step, _, r, _| {
            if step % 700 == 0 {
                tb2::tb_body_apply_impulse(p, -r.range(5.0, 25.0), 0.0, 4.0, 1.0, 1);
            }
            if step % 400 == 0 {
                tb2::tb_body_apply_impulse(v, 0.0, r.range(2.0, 8.0), 1.5, 2.0, 1);
            }
        });
        assert!(t.motor_max > 100 && t.upper > 100 && t.lower > 100, "{t:?}");
    }
}
/// a chain of 6 hinged links swinging from the ground
#[test]
fn joint_chain_of_six_bit_identical() {
    unsafe {
        let w = world(-10.0, 7);
        let g = ground(w, 8.0);
        let mut js = Vec::new();
        let mut prev = g;
        let mut links = Vec::new();
        for k in 0..6 {
            let l = bar(w, 1.3 + 0.6 * k as f32, 6.0, 0.3, 0.05);
            if prev == g {
                js.push(hinge(g, l, 1.0, 6.0, None, None));
            } else {
                js.push(tb2::tb_joint_revolute(prev, l, 0.3, 0.0, -0.3, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0));
            }
            links.push(l);
            prev = l;
        }
        let mut r = Rng(0x0d00_0006);
        run("chain", w, &mut js, 20_000, &mut r, |step, _, r, _| {
            if step % 500 == 0 {
                let l = links[r.below(6) as usize];
                tb2::tb_body_apply_impulse(l, r.range(-1.0, 1.0), r.range(0.0, 1.0), 0.0, 0.0, 1);
            }
        });
    }
}
/// a hinged bar in a crowded pocket of gears: joints next to overflow contacts
#[test]
fn joint_crowded_pocket_with_overflow_bit_identical() {
    unsafe {
        for flags in [7, 3] {
            let w = world(-10.0, flags);
            let g = ground(w, 3.0);
            let b = bar(w, 1.5, 1.0, 0.9, 0.06);
            let mut js = vec![hinge(g, b, 1.5, 1.0, Some((-0.5, 0.5)), None)];
            let mut hs = Vec::new();
            let mut over = 0u32;
            let mut r = Rng(0x0d00_0007 + flags as u64);
            run("crowded", w, &mut js, 20_000, &mut r, |step, _, r, _| {
                if step % 8 == 0 && hs.len() < 40 {
                    hs.push(if hs.len() % 5 == 0 { ball(w, r.range(0.4, 2.6), 7.0, 0.2) } else { gear(w, r.range(0.5, 2.5), 7.0) });
                }
                if step % 120 == 0 && !hs.is_empty() {
                    tb2::tb_body_apply_impulse(hs[r.below(hs.len() as u64) as usize], r.range(-1.0, 1.0), r.range(0.0, 2.0), 0.0, 0.0, 1);
                }
                over += (super::overflow_now().0 > 0) as u32;
            });
            assert!(over > 100, "the pocket must overflow: {over}");
        }
    }
}
/// a joint destroyed mid-swing and made again; the hinged body itself destroyed with its joint and made again
#[test]
fn joint_destroyed_and_made_again_bit_identical() {
    unsafe {
        let w = world(-10.0, 7);
        let g = ground(w, 8.0);
        let mut b = bar(w, 4.8, 4.0, 0.8, 0.06);
        let mut js = vec![hinge(g, b, 4.0, 4.0, Some((-1.2, 1.2)), None)];
        let mut r = Rng(0x0d00_0008);
        let t = run("destroy", w, &mut js, 20_000, &mut r, |step, js, r, t| {
            if step % 450 == 200 {
                tb2::tb_joint_destroy(js.pop().unwrap());
                t.destroyed += 1;
            }
            if step % 450 == 260 {
                let mut o = [0.0f32; 6];
                tb2::tb_body_read(b, o.as_mut_ptr());
                if o[1] < 0.5 {
                    tb2::tb_body_set_transform(b, 4.8, 4.0, 0.0);
                    tb2::tb_body_set_velocity(b, 0.0, 0.0);
                    tb2::tb_body_set_angular_velocity(b, r.range(-3.0, 3.0));
                }
                tb2::tb_body_read(b, o.as_mut_ptr());
                js.push(hinge(g, b, o[0] - 0.8 * o[2].cos(), o[1] - 0.8 * o[2].sin(), Some((-1.2, 1.2)), None));
            }
            if step % 1100 == 1000 && !js.is_empty() {
                tb2::tb_body_destroy(b);
                js.clear();
                t.destroyed += 1;
                b = bar(w, 4.8, 4.0, 0.8, 0.06);
                js.push(hinge(g, b, 4.0, 4.0, Some((-1.2, 1.2)), None));
            }
        });
        assert!(t.destroyed > 50, "{t:?}");
    }
}

/// (b) a planted fault is reported by the tee at the step it first changes a value (fault_first_step)
unsafe fn fault_case(k: u32) {
    let w = world(-10.0, 7);
    let g = ground(w, 3.0);
    let b = bar(w, 1.5, 1.0, 0.9, 0.06);
    let _j = hinge(g, b, 1.5, 1.0, Some((-0.5, 0.5)), None);
    // a dynamic pair hinged together (a low colour: made before any contact), both among the gears' contacts
    let c = bar(w, 1.5, 2.0, 0.5, 0.06);
    let e = bar(w, 2.4, 2.0, 0.4, 0.06);
    assert!(tb2::tb_joint_revolute(c, e, 0.5, 0.0, -0.4, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0) >= 0);
    let mut r = Rng(0x0f15_0000 + k as u64);
    let mut hs = Vec::new();
    let mut step = 0u32;
    while step < 400 {
        if step % 8 == 0 && hs.len() < 20 {
            hs.push(if hs.len() % 2 == 0 { ball(w, r.range(0.4, 2.6), 6.0, 0.2) } else { gear(w, r.range(0.5, 2.5), 6.0) });
        }
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        step += 1;
    }
    no_diff("fault setup", step);
    super::plant_fault(k);
    let mut got = None;
    for _ in 0..3000 {
        if step % 30 == 0 {
            tb2::tb_body_apply_impulse(b, 0.0, r.range(-1.0, 1.0), 2.3, 1.0, 1);
        }
        step += 1;
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if let Some(d) = tb2::tee_first_diff() {
            got = Some(d);
            break;
        }
    }
    let first = super::fault_first_step();
    super::plant_fault(0);
    println!("fault {k}: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
    tb2::tb_world_destroy(w);
    let (_w, step) = got.expect("the tee saw no difference");
    assert!(first > 0);
    assert_eq!(step, first);
}
#[test]
fn planted_fault_revolute_solve_is_reported_at_its_first_step() {
    unsafe { fault_case(15) }
}
#[test]
fn planted_fault_joint_order_is_reported_at_its_first_step() {
    unsafe { fault_case(16) }
}

#[test]
fn tee_summary_counts_joints_compared() {
    let joints = |rep: &str| -> u64 { rep.split("joints-compared ").nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(u64::MAX) };
    unsafe {
        let w0 = world(0.0, 7);
        let _ = ground(w0, 8.0);
        let _ = ball(w0, 2.0, 2.0, 0.2);
        for _ in 0..50 {
            tb2::tb_world_step(w0, 1.0 / 60.0, 4);
        }
        assert_eq!(joints(&tb2::tee_report()), 0, "{}", tb2::tee_report());
        tb2::tb_world_destroy(w0);
        let w = world(0.0, 7);
        let g = ground(w, 8.0);
        let door = bar(w, 4.0, 2.8, 0.06, 0.8);
        let mut js = vec![hinge(g, door, 4.0, 2.0, None, None)];
        let mut r = Rng(0x0d00_0005);
        let mut t = Tally::default();
        for step in 0..500u32 {
            if step == 300 {
                let d2 = bar(w, 6.0, 2.8, 0.06, 0.8);
                js.push(hinge(g, d2, 6.0, 2.0, None, None));
            }
            if step % 60 == 0 {
                let h = ball(w, 1.0, r.range(1.6, 3.6), 0.2);
                tb2::tb_body_set_velocity(h, r.range(3.0, 9.0), 0.0);
            }
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            no_diff("joints counted", step);
            t.count(&js);
        }
        let rep = tb2::tee_report();
        assert_eq!(t.joint_steps, 700, "{t:?}");
        assert_eq!(joints(&rep), 700, "{rep}");
        tb2::tb_world_destroy(w);
    }
}
