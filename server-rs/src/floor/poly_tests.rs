// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2023
// Erin Catto (floor/LICENSE-box2d.txt).
//! Polygons on the floor through the tee (feature `tee-floor`: A Box2D, B the floor, compared bit for bit after every
//! step, contacts and warm records included): a ball against each static polygon kind the room builds (tb2.c
//! tb_shape_polygon, always rounded: 0.01 or SKIN), scripted cases then seeded forces to 20,000 steps; and a planted
//! fault in the circle-polygon manifold reported at its first effective step.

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

/// the room's world (as tests.rs room_world)
unsafe fn room_world() -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, 0.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
/// the room's ball (as tests.rs ball)
unsafe fn ball(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.504_201_7, 0.504_201_7, 1.0, 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    let s = tb2::tb_shape_circle(h, 0.0, 0.0, 0.475);
    assert!(s >= 0);
    tb2::tb_shape_set_fast(s, 1);
    h
}
unsafe fn poly(body: i32, pts: &[(f32, f32)], radius: f32) -> i32 {
    let f: Vec<f32> = pts.iter().flat_map(|p| [p.0, p.1]).collect();
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    tb2::tb_shape_polygon(body, f.as_ptr(), pts.len() as i32, radius)
}
const SKIN: f32 = crate::world::SKIN as f32;
/// a pen 16 x 12 of four static boxes (bwalls.rs: planck Box corners, SKIN), and inside it: a door box (traps.rs:
/// 4 points, radius 0.01) at (4, 3), a 45 degree tile (a right triangle) at (10, 2), a hexagon (6 points) at (12, 8),
/// an 8-point octagon with a repeated point and a collinear one (the hull drops them) at (4, 9); one static body
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [(f32, f32); 4] {
    [(hx + cx, -hy + cy), (hx + cx, hy + cy), (-hx + cx, hy + cy), (-hx + cx, -hy + cy)]
}
unsafe fn pen(w: i32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    for (hx, hy, cx, cy) in [(8.5, 0.5, 8.0, -0.5), (8.5, 0.5, 8.0, 12.5), (0.5, 6.0, -0.5, 6.0), (0.5, 6.0, 16.5, 6.0)] {
        assert!(poly(b, &box_pts(hx, hy, cx, cy), SKIN) >= 0);
    }
    assert!(poly(b, &box_pts(1.0, 0.25, 4.0, 3.0), 0.01) >= 0);
    assert!(poly(b, &[(9.0, 1.0), (11.0, 1.0), (9.0, 3.0)], SKIN) >= 0);
    let hex: Vec<(f32, f32)> = (0..6).map(|k| {
        let a = k as f32 * (std::f32::consts::PI / 3.0);
        (12.0 + 1.2 * (a as f64).cos() as f32, 8.0 + 1.2 * (a as f64).sin() as f32)
    }).collect();
    assert!(poly(b, &hex, SKIN) >= 0);
    let oct = [(5.0, 9.0), (4.7, 9.7), (4.0, 10.0), (3.3, 9.7), (3.0, 9.0), (3.3, 8.3), (4.0, 8.0), (4.0, 8.0)];
    assert!(poly(b, &oct, SKIN) >= 0);
    // a degenerate one: every point on a line answers -1 (the hull fails), as Box2D
    assert_eq!(poly(b, &[(1.0, 1.0), (2.0, 2.0), (3.0, 3.0)], SKIN), -1);
    b
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}
fn touching(h: i32) -> usize {
    let mut out = [0.0f32; 13 * 16];
    unsafe { tb2::tb_body_contacts(h, out.as_mut_ptr(), 16) as usize }
}
unsafe fn ball_tick(r: &mut Rng, w: i32, h: i32) {
    match r.below(16) {
        0..=7 => tb2::tb_body_apply_force_center(h, r.range(-40.0, 40.0), r.range(-40.0, 40.0), 1),
        8 => tb2::tb_body_apply_force(h, r.range(-40.0, 40.0), r.range(-40.0, 40.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
        9 => tb2::tb_body_apply_impulse(h, r.range(-3.0, 3.0), r.range(-3.0, 3.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
        10 if r.below(8) == 0 => tb2::tb_body_set_velocity(h, r.range(-14.0, 14.0), r.range(-14.0, 14.0)),
        11 if r.below(8) == 0 => tb2::tb_body_set_angular_velocity(h, r.range(-20.0, 20.0)),
        _ => {}
    }
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
}

/// (a) a ball against each static polygon kind: flat face, a vertex head on, an edge exactly at a vertex (the centre on
/// the vertex's normal line: u1 = 0), the 45 degree tile's slope, the hexagon, the octagon, 1,000 ticks at rest on a
/// face; then seeded forces to 20,000 steps: 0 differing fields at every step
#[test]
fn ball_against_static_polygons_bit_identical() {
    unsafe {
        let w = room_world();
        pen(w);
        let h = ball(w, 8.0, 6.0);
        let mut step = 0u32;
        let mut hits = Vec::new();
        let cases: [(&str, f32, f32, f32, f32, u32); 9] = [
            ("door face from above", 4.0, 4.5, 0.0, -6.0, 60),
            ("door face slow", 4.0, 4.0, 0.0, -1.5, 90),
            ("door vertex head on", 6.6, 3.85, -4.0, -4.0, 60),
            ("door edge at its vertex", 5.0, 4.4, 0.0, -3.0, 60),
            ("tile slope", 11.5, 3.5, -4.0, -4.0, 60),
            ("tile apex", 9.0, 4.6, 0.0, -5.0, 60),
            ("hexagon", 8.5, 8.0, 6.0, 0.0, 60),
            ("octagon", 6.0, 10.5, -4.0, -3.0, 60),
            ("pen corner", 1.0, 1.0, -8.0, -8.0, 60),
        ];
        for (what, x, y, vx, vy, n) in cases {
            tb2::tb_body_set_transform(h, x, y, 0.0);
            tb2::tb_body_set_velocity(h, vx, vy);
            tb2::tb_body_set_angular_velocity(h, 0.0);
            let mut t = 0;
            for _ in 0..n {
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
                step += 1;
                no_diff(what, step);
                t = t.max(touching(h));
            }
            hits.push((what, t));
        }
        // at rest on the door's top face, pressed down, 1,000 ticks
        tb2::tb_body_set_transform(h, 4.0, 3.25 + 0.01 + 0.475, 0.0);
        tb2::tb_body_set_velocity(h, 0.0, 0.0);
        let mut t = usize::MAX;
        for _ in 0..1000 {
            tb2::tb_body_apply_force_center(h, 0.0, -20.0, 1);
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            step += 1;
            no_diff("at rest", step);
            t = t.min(touching(h));
        }
        hits.push(("at rest (fewest)", t));
        println!("polygon cases, most touching contacts: {hits:?}");
        for (what, t) in &hits {
            assert!(*t > 0, "{what}: the ball touched nothing");
        }
        let mut r = Rng(0x9017_9015);
        tb2::tb_body_set_transform(h, 8.0, 6.0, 0.0);
        let mut touched = 0;
        while step < 20_000 {
            ball_tick(&mut r, w, h);
            step += 1;
            no_diff("polygons random", step);
            touched += (touching(h) > 0) as u32;
        }
        let rep = tb2::tee_report();
        println!("ticks touching {touched}; {rep}");
        assert!(touched > 1000, "{touched}");
        assert!(rep.contains("differing-fields 0 differing-steps 0 resyncs 0"), "{rep}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

/// (a) a kinematic polygon (a mover, umini-skate's and sh-cannons' walls) sweeping and turning through a ball pressed
/// against it, 20,000 steps
#[test]
fn ball_against_kinematic_polygon_bit_identical() {
    unsafe {
        let w = room_world();
        pen(w);
        let k = tb2::tb_body_create(w, 1, 8.0, 6.0, 0.0, 0.0, 0.0, 1.0, 0);
        assert!(poly(k, &box_pts(1.5, 0.3, 0.0, 0.0), SKIN) >= 0);
        let h = ball(w, 8.0, 7.0);
        let mut r = Rng(0x0c1d_5eed);
        let mut touched = 0;
        for step in 1..=20_000u32 {
            if step % 240 == 1 {
                tb2::tb_body_set_velocity(k, r.range(-2.0, 2.0), r.range(-2.0, 2.0));
                tb2::tb_body_set_angular_velocity(k, r.range(-3.0, 3.0));
            }
            if step % 2000 == 0 {
                tb2::tb_body_set_transform(k, 8.0, 6.0, r.range(-3.0, 3.0));
            }
            let (px, py) = { let mut o = [0.0f32; 8]; tb2::tb_body_read(k, o.as_mut_ptr()); (o[0], o[1]) };
            let mut o = [0.0f32; 8];
            tb2::tb_body_read(h, o.as_mut_ptr());
            tb2::tb_body_apply_force_center(h, 8.0 * (px - o[0]), 8.0 * (py - o[1]), 1);
            ball_tick(&mut r, w, h);
            no_diff("kinematic polygon", step);
            touched += (touching(h) > 0) as u32;
        }
        let rep = tb2::tee_report();
        println!("ticks touching {touched}; {rep}");
        assert!(touched > 1000, "{touched}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

/// (b) planted fault 7 (the vertex case's separation as separation - radius) is reported at its first effective step
#[test]
fn planted_fault_polygon_manifold_is_reported_at_its_first_step() {
    unsafe {
        let w = room_world();
        pen(w);
        let h = ball(w, 8.0, 6.0);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        super::plant_fault(7);
        let mut r = Rng(0xfa17_0007);
        let mut got = None;
        for _ in 0..3000 {
            // near the door's corner (5.0, 3.25) off its faces: the vertex case
            tb2::tb_body_set_transform(h, 5.0 + r.range(0.1, 0.6), 3.25 + r.range(0.1, 0.6), 0.0);
            tb2::tb_body_set_velocity(h, r.range(-3.0, 0.0), r.range(-3.0, 0.0));
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault 7: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        let (_w, step) = got.expect("the tee saw no difference");
        assert!(first > 0);
        assert_eq!(step, first);
    }
}

// ------------------------------------------------------------------ dynamic polygons (crates)

/// a crate as contraptions.rs makes one (a box hull, SKIN, friction 0.2, restitution 0.3): `set` true: the room's way
/// (tb_def flag 16, then tb_body_set_mass), false: the mass from the polygon (b2ComputePolygonMass)
unsafe fn crate_at(w: i32, x: f32, y: f32, angle: f32, hx: f32, hy: f32, set: bool) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, angle, 0.8, 0.8, 1.0, 0);
    let pts = box_pts(hx, hy, 0.0, 0.0);
    let f: Vec<f32> = pts.iter().flat_map(|p| [p.0, p.1]).collect();
    tb2::tb_def(0.6, 0.2, 0.3, 1, -1, 0, if set { 16 } else { 0 });
    assert!(tb2::tb_shape_polygon(h, f.as_ptr(), 4, SKIN) >= 0);
    if set {
        let m = 0.6 * (2.0 * hx) * (2.0 * hy);
        tb2::tb_body_set_mass(h, m, 0.0, 0.0, m * ((2.0 * hx) * (2.0 * hx) + (2.0 * hy) * (2.0 * hy)) / 12.0);
    }
    h
}
/// capsule walls of the skin as the room traces a map (a square room 0..16 x 0..12) and one segment ledge
unsafe fn capsule_pen(w: i32) {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (x1, y1, x2, y2) in [(0.0, 0.0, 16.0, 0.0), (16.0, 0.0, 16.0, 12.0), (16.0, 12.0, 0.0, 12.0), (0.0, 12.0, 0.0, 0.0)] {
        assert!(tb2::tb_shape_capsule(b, x1, y1, x2, y2, SKIN) >= 0);
    }
    assert!(tb2::tb_shape_segment(b, 10.0, 4.0, 14.0, 4.0) >= 0);
    // a static polygon block too (a door): crates against it are polygon against polygon with a static side
    assert!(poly(b, &box_pts(1.0, 0.5, 4.0, 8.0), 0.01) >= 0);
}

/// (a) a ball pushing crates into the walls (capsules, a segment, a static polygon), crates against each other, then
/// seeded forces on the ball and the crates to 20,000 steps; two-point manifolds must be met and compared
#[test]
fn ball_pushes_crates_bit_identical() {
    unsafe {
        let w = room_world();
        capsule_pen(w);
        let c1 = crate_at(w, 8.0, 6.0, 0.0, 0.6, 0.6, true);
        let c2 = crate_at(w, 11.0, 6.0, 0.4, 0.5, 0.8, false);
        let c3 = crate_at(w, 5.0, 3.0, 0.0, 0.7, 0.4, true);
        let h = ball(w, 3.0, 6.0);
        let crates = [c1, c2, c3];
        let mut r = Rng(0xc4a7_e5ee);
        let (mut two, mut touched) = (0u32, 0u32);
        for step in 1..=20_000u32 {
            // the ball chases a crate (a new one every 1,500 steps), pushing it on into whatever is behind
            let target = crates[(step / 1500) as usize % 3];
            let mut o = [0.0f32; 8];
            let mut t = [0.0f32; 8];
            tb2::tb_body_read(h, o.as_mut_ptr());
            tb2::tb_body_read(target, t.as_mut_ptr());
            tb2::tb_body_apply_force_center(h, 12.0 * (t[0] - o[0]), 12.0 * (t[1] - o[1]), 1);
            if r.below(40) == 0 {
                let c = crates[r.below(3) as usize];
                tb2::tb_body_apply_impulse(c, r.range(-2.0, 2.0), r.range(-2.0, 2.0), t[0] + r.range(-0.5, 0.5), t[1] + r.range(-0.5, 0.5), 1);
            }
            ball_tick(&mut r, w, h);
            no_diff("crates", step);
            for &c in &crates {
                let mut out = [0.0f32; 13 * 16];
                let n = tb2::tb_body_contacts(c, out.as_mut_ptr(), 16) as usize;
                two += (0..n).filter(|&k| out[k * 13 + 4] == 2.0).count() as u32;
            }
            touched += (touching(h) > 0) as u32;
        }
        let rep = tb2::tee_report();
        println!("ball touching {touched}, crate contacts with two points {two}; {rep}");
        assert!(two > 1000, "{two}");
        assert!(touched > 1000, "{touched}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

/// (a) two crates in a pile under gravity on a static polygon floor, a third dropped on, a ball rolling into the pile,
/// 20,000 steps
#[test]
fn crates_in_a_pile_bit_identical() {
    unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        tb2::tb_world_set_flags(w, 7);
        tb2::tb_world_set_rigid_damping(w, 1.0);
        pen(w);
        let a = crate_at(w, 8.0, 0.6, 0.0, 0.6, 0.6, true);
        let b = crate_at(w, 8.2, 1.85, 0.0, 0.6, 0.6, false);
        let mut r = Rng(0x0b11_e5);
        let mut two = 0u32;
        let mut extra = Vec::new();
        for step in 1..=20_000u32 {
            if step % 2500 == 0 && extra.len() < 4 {
                extra.push(crate_at(w, 8.0 + r.range(-0.3, 0.3), 6.0, r.range(-0.5, 0.5), 0.5, 0.4, extra.len() % 2 == 0));
            }
            if step % 3000 == 1500 {
                let h = ball(w, 2.0, 1.0);
                tb2::tb_body_set_velocity(h, r.range(4.0, 10.0), 0.0);
            }
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            no_diff("pile", step);
            let mut out = [0.0f32; 13 * 16];
            let n = tb2::tb_body_contacts(a, out.as_mut_ptr(), 16) as usize;
            two += (0..n).filter(|&k| out[k * 13 + 4] == 2.0).count() as u32;
        }
        let _ = b;
        let rep = tb2::tee_report();
        println!("bottom crate contacts with two points {two}; {rep}");
        assert!(two > 1000, "{two}");
        assert!(!rep.contains("unimplemented"), "{rep}");
        tb2::tb_world_destroy(w);
    }
}

/// (b) planted fault 8 (the two-point push without the first point's coupling k21) is reported at its first effective
/// step
#[test]
fn planted_fault_two_point_solve_is_reported_at_its_first_step() {
    unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        tb2::tb_world_set_flags(w, 7);
        tb2::tb_world_set_rigid_damping(w, 1.0);
        pen(w);
        let a = crate_at(w, 8.0, 0.62, 0.0, 0.6, 0.6, true);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        super::plant_fault(8);
        let mut r = Rng(0xfa17_0008);
        let mut got = None;
        for _ in 0..3000 {
            tb2::tb_body_set_transform(a, 8.0 + r.range(-0.2, 0.2), 0.6 + r.range(0.0, 0.05), r.range(-0.05, 0.05));
            tb2::tb_body_set_velocity(a, r.range(-1.0, 1.0), r.range(-2.0, 0.0));
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if let Some(d) = tb2::tee_first_diff() {
                got = Some(d);
                break;
            }
        }
        let first = super::fault_first_step();
        super::plant_fault(0);
        println!("fault 8: floor changed a value first at step {first}; tee first difference {got:?}; {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        let (_w, step) = got.expect("the tee saw no difference");
        assert!(first > 0);
        assert_eq!(step, first);
    }
}
