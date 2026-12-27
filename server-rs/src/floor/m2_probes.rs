#![allow(static_mut_refs)]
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

extern "C" {
    fn tb_tee_tree_peek(w: i32, t: i32, out: *mut u32, cap: i32) -> i32;
}

const SKIN: f32 = crate::world::SKIN as f32;
const DT: f32 = 1.0 / 60.0;

fn unimpl_total() -> u64 {
    super::unimplemented_counts().iter().map(|x| x.1).sum()
}

/// watches one run: the first step the unimplemented count rose, the first differing step
struct Watch {
    name: &'static str,
    base: u64,
    first_unimpl: Option<u32>,
    first_diff: Option<u32>,
    tree_diff: Option<(u32, String)>,
    step: u32,
    contacts2: u64,
}
impl Watch {
    fn new(name: &'static str) -> Watch {
        Watch { name, base: unimpl_total(), first_unimpl: None, first_diff: None, tree_diff: None, step: 0, contacts2: 0 }
    }
    /// after each step; true when the run should stop (a difference)
    fn after(&mut self, w: i32, trees: bool) -> bool {
        self.step += 1;
        if self.first_unimpl.is_none() && unimpl_total() > self.base {
            self.first_unimpl = Some(self.step);
            println!("PROBE {} first unimplemented at step {}: {:?}", self.name, self.step, super::unimplemented_counts());
        }
        if trees && self.tree_diff.is_none() {
            if let Some(d) = trees_differ(w) {
                println!("PROBE {} TREE DIFF at step {}: {}", self.name, self.step, d);
                self.tree_diff = Some((self.step, d));
            }
        }
        if self.first_diff.is_none() && tb2::tee_first_diff().is_some() {
            self.first_diff = Some(self.step);
            println!("PROBE {} FIRST DIFF at step {}: {}", self.name, self.step, tb2::tee_report());
            return true;
        }
        self.tree_diff.is_some()
    }
    fn finish(&self) {
        let rep = tb2::tee_report();
        println!("PROBE {} END steps {} first_unimpl {:?} first_diff {:?} tree_diff {:?} two-point-contact-ticks {} | {}", self.name, self.step, self.first_unimpl, self.first_diff, self.tree_diff, self.contacts2, rep);
        assert!(self.tree_diff.is_none(), "{}: trees differ {:?}", self.name, self.tree_diff);
        if let Some(d) = self.first_diff {
            match self.first_unimpl {
                Some(u) if u <= d => println!("PROBE {} diff after unimplemented (counted): not a blocker", self.name),
                _ => panic!("{}: BLOCKER: A and B differ at step {} with no unimplemented count before it ({:?})", self.name, d, self.first_unimpl),
            }
        }
    }
}

fn trees_differ(w: i32) -> Option<String> {
    let wb = tb2::tee_b_world(w);
    for t in 0..3 {
        let mut a = vec![0u32; 1 << 19];
        let n = unsafe { tb_tee_tree_peek(w, t, a.as_mut_ptr(), a.len() as i32) };
        assert!(n > 0, "peek cap");
        a.truncate(n as usize);
        let b = super::with(|fl| fl.worlds[wb as usize].as_ref().unwrap().trees[t as usize].peek());
        if a != b {
            let k = a.iter().zip(&b).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()));
            return Some(format!("tree {t} word {k} (node {}, field {}): A {:?} B {:?}; A len {} B len {}", (k as i64 - 5) / 7, (k as i64 - 5) % 7, a.get(k), b.get(k), a.len(), b.len()));
        }
    }
    None
}

/// contact points of body h (count of contacts with 2 points)
fn two_point(h: i32) -> u64 {
    let mut out = [0.0f32; 13 * 32];
    let n = unsafe { tb2::tb_body_contacts(h, out.as_mut_ptr(), 32) } as usize;
    (0..n).filter(|&c| out[c * 13 + 4] >= 2.0).count() as u64
}

unsafe fn world(gx: f32, gy: f32, cont: i32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gx, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, cont);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
unsafe fn ball(w: i32, x: f32, y: f32, flags: i32) -> (i32, i32) {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.504_201_7, 0.504_201_7, 1.0, flags);
    assert!(h >= 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    let s = tb2::tb_shape_circle(h, 0.0, 0.0, 0.475);
    assert!(s >= 0);
    tb2::tb_shape_set_fast(s, 1);
    (h, s)
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
unsafe fn crate_(w: i32, x: f32, y: f32, a: f32, hx: f32, hy: f32, flags: i32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, a, 0.3, 0.3, 1.0, flags);
    assert!(h >= 0);
    let p = box_pts(hx, hy, 0.0, 0.0);
    tb2::tb_def(0.6, 0.4, 0.1, 1, -1, 0, 0);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
/// a pen 0..wd x 0..ht of static rounded boxes, plus a capsule ledge and a segment step; the static body
unsafe fn pen(w: i32, wd: f32, ht: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(wd / 2.0 + 1.0, 0.5, wd / 2.0, -0.5), (wd / 2.0 + 1.0, 0.5, wd / 2.0, ht + 0.5), (0.5, ht / 2.0, -0.5, ht / 2.0), (0.5, ht / 2.0, wd + 0.5, ht / 2.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
fn read(h: i32) -> [f32; 8] {
    let mut o = [0.0f32; 8];
    unsafe { tb2::tb_body_read(h, o.as_mut_ptr()) };
    o
}

// ------------------------------------------------------------------ 1. polygons

/// a ball against static polygons at exact ties: the centre on a box vertex's diagonal (two faces at equal
/// separation), on a diamond's vertex axis, on a 45 degree tile's hypotenuse normal through its vertices, at an edge
/// midpoint; teleported every 40 steps with the velocity along the tie line; seeded forces between; 50,000 steps
#[test]
fn p1_ball_polygon_ties() {
    unsafe {
        let w = world(0.0, 0.0, 0);
        pen(w, 24.0, 16.0);
        let s = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        // a unit box at (6,6) radius 0.01, a SKIN box at (12,6), a diamond (box at 45 degrees) at (18,6), a 45 degree
        // tile at (6,12), a hexagon at (12,12), two boxes sharing an edge at (18,12) (x 17..18 and 18..19)
        let b1 = box_pts(1.0, 1.0, 6.0, 6.0);
        assert!(tb2::tb_shape_polygon(s, b1.as_ptr(), 4, 0.01) >= 0);
        let b2 = box_pts(1.0, 1.0, 12.0, 6.0);
        assert!(tb2::tb_shape_polygon(s, b2.as_ptr(), 4, SKIN) >= 0);
        let dia = [19.0f32, 6.0, 18.0, 7.0, 17.0, 6.0, 18.0, 5.0];
        assert!(tb2::tb_shape_polygon(s, dia.as_ptr(), 4, SKIN) >= 0);
        let tile = [5.0f32, 11.0, 7.0, 11.0, 5.0, 13.0];
        assert!(tb2::tb_shape_polygon(s, tile.as_ptr(), 3, SKIN) >= 0);
        let hex: Vec<f32> = (0..6).flat_map(|k| {
            let a = k as f64 * std::f64::consts::PI / 3.0;
            [12.0 + 1.2 * a.cos() as f32, 12.0 + 1.2 * a.sin() as f32]
        }).collect();
        assert!(tb2::tb_shape_polygon(s, hex.as_ptr(), 6, SKIN) >= 0);
        let e1 = box_pts(0.5, 1.0, 17.5, 12.0);
        let e2 = box_pts(0.5, 1.0, 18.5, 12.0);
        assert!(tb2::tb_shape_polygon(s, e1.as_ptr(), 4, SKIN) >= 0);
        assert!(tb2::tb_shape_polygon(s, e2.as_ptr(), 4, SKIN) >= 0);
        let (h, _) = ball(w, 3.0, 3.0, 0);
        // (centre, velocity) ties
        let d = 1.5f32;
        let cases: Vec<(f32, f32, f32, f32)> = vec![
            (7.0 + d, 7.0 + d, -3.0, -3.0), (5.0 - d, 5.0 - d, 3.0, 3.0), (7.0 + d, 5.0 - d, -3.0, 3.0),
            (13.0 + d, 7.0 + d, -3.0, -3.0), (11.0 - d, 7.0 + d, 3.0, -3.0),
            (20.5, 6.0, -3.0, 0.0), (18.0, 7.0 + d, 0.0, -3.0), (18.0, 4.0 - 0.0, 0.0, 3.0),
            (5.0 - d, 13.0 + d, 3.0, -3.0), (7.0 + d, 11.0 - d, -3.0, 3.0), (6.0 + d, 12.0 + d, -3.0, -3.0), (6.0, 9.5, 0.0, 3.0),
            (14.5, 12.0, -3.0, 0.0), (12.6, 14.5, 0.0, -3.0),
            (18.0, 14.5, 0.0, -3.0), (18.0, 9.5, 0.0, 3.0), (18.0, 13.476, 0.0, -0.5),
        ];
        let mut r = Rng(0x0b17_7e57);
        let mut wt = Watch::new("p1_ball_polygon_ties");
        let mut k = 0usize;
        while wt.step < 50_000 {
            if wt.step % 40 == 0 {
                let (x, y, vx, vy) = cases[k % cases.len()];
                k += 1;
                let f = if (k / cases.len()) % 2 == 0 { 1.0 } else { r.range(0.2, 2.0) };
                tb2::tb_body_set_transform(h, x, y, 0.0);
                tb2::tb_body_set_velocity(h, vx * f, vy * f);
                tb2::tb_body_set_angular_velocity(h, 0.0);
            } else if r.below(4) == 0 {
                tb2::tb_body_apply_force_center(h, r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1);
            }
            tb2::tb_world_step(w, DT, 4);
            if wt.after(w, true) {
                break;
            }
        }
        wt.finish();
        tb2::tb_world_destroy(w);
    }
}

/// dynamic crates: balls pushing crates into each other, a capsule ledge and a segment step; crates placed exactly
/// face to face (equal separations: the flip tie) and a diamond crate; seeded forces on everything; 50,000 steps
#[test]
fn p2_crates_fuzz() {
    unsafe {
        let w = world(0.0, 0.0, 0);
        let s = pen(w, 20.0, 14.0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        assert!(tb2::tb_shape_capsule(s, 14.0, 4.0, 18.0, 4.0, 0.25) >= 0);
        assert!(tb2::tb_shape_capsule(s, 3.0, 10.0, 6.0, 12.0, 0.1) >= 0);
        assert!(tb2::tb_shape_segment(s, 10.0, 1.0, 12.0, 3.0) >= 0);
        assert!(tb2::tb_shape_segment(s, 16.0, 9.0, 16.0, 12.0) >= 0);
        let mut crates = Vec::new();
        // a row of crates face to face (gap 0: their rounded skins overlap by 2*SKIN), a column, a diamond, a long bar
        for i in 0..4 {
            crates.push(crate_(w, 4.0 + i as f32 * 1.0, 6.0, 0.0, 0.5 - SKIN, 0.5 - SKIN, 0));
        }
        for i in 0..3 {
            crates.push(crate_(w, 10.0, 6.0 + i as f32 * 1.0, 0.0, 0.5 - SKIN, 0.5 - SKIN, 0));
        }
        crates.push(crate_(w, 13.0, 8.0, std::f32::consts::FRAC_PI_4, 0.5, 0.5, 0));
        crates.push(crate_(w, 15.0, 6.5, 0.0, 1.5, 0.2, 0));
        let balls: Vec<i32> = (0..4).map(|i| ball(w, 2.0 + i as f32 * 4.0, 2.0, 0).0).collect();
        let mut r = Rng(0xc4a7_e5f2);
        let mut wt = Watch::new("p2_crates_fuzz");
        while wt.step < 50_000 {
            for &h in &balls {
                match r.below(10) {
                    0..=5 => {
                        // pulled toward a random crate
                        let c = crates[r.below(crates.len() as u64) as usize];
                        let (pc, pb) = (read(c), read(h));
                        tb2::tb_body_apply_force_center(h, 6.0 * (pc[0] - pb[0]), 6.0 * (pc[1] - pb[1]), 1);
                    }
                    6 => tb2::tb_body_apply_impulse(h, r.range(-3.0, 3.0), r.range(-3.0, 3.0), r.range(0.0, 20.0), r.range(0.0, 14.0), 1),
                    _ => {}
                }
            }
            if r.below(3) == 0 {
                let c = crates[r.below(crates.len() as u64) as usize];
                tb2::tb_body_apply_force(c, r.range(-20.0, 20.0), r.range(-20.0, 20.0), r.range(0.0, 20.0), r.range(0.0, 14.0), 1);
            }
            if wt.step % 5000 == 4999 {
                // re-stack the row exactly face to face
                for (i, &c) in crates.iter().take(4).enumerate() {
                    tb2::tb_body_set_transform(c, 4.0 + i as f32, 6.0, 0.0);
                    tb2::tb_body_set_velocity(c, 0.0, 0.0);
                    tb2::tb_body_set_angular_velocity(c, 0.0);
                }
            }
            tb2::tb_world_step(w, DT, 4);
            for &c in &crates {
                wt.contacts2 += two_point(c);
            }
            if wt.after(w, true) {
                break;
            }
        }
        wt.finish();
        assert!(wt.contacts2 > 10_000, "too few two-point contacts {}", wt.contacts2);
        tb2::tb_world_destroy(w);
    }
}

/// a tower of 6 crates under gravity resting flat (two-point manifolds, warm starting) and a crate balanced on its
/// corner beside it, sleep off; a small nudge every 997 steps; 20,000 steps
#[test]
fn p3_tower_and_corner() {
    unsafe {
        let w = world(0.0, -10.0, 0);
        pen(w, 12.0, 20.0);
        let mut cs = Vec::new();
        for i in 0..6 {
            cs.push(crate_(w, 4.0, 0.5 + i as f32 * 1.0, 0.0, 0.5 - SKIN, 0.5 - SKIN, 0));
        }
        // on its corner: half diagonal 0.5*sqrt(2) + SKIN above the floor
        let corner = crate_(w, 8.0, 0.5f32 * std::f32::consts::SQRT_2 + SKIN, std::f32::consts::FRAC_PI_4, 0.5 - SKIN, 0.5 - SKIN, 0);
        cs.push(corner);
        let mut r = Rng(0x70e2_0006);
        let mut wt = Watch::new("p3_tower_and_corner");
        while wt.step < 20_000 {
            if wt.step % 997 == 996 {
                let c = cs[r.below(cs.len() as u64) as usize];
                tb2::tb_body_apply_impulse(c, r.range(-0.05, 0.05), 0.0, 4.0, 3.0, 1);
            }
            if wt.step == 10_000 {
                tb2::tb_body_set_transform(corner, 8.0, 0.5f32 * std::f32::consts::SQRT_2 + SKIN, std::f32::consts::FRAC_PI_4);
                tb2::tb_body_set_velocity(corner, 0.0, 0.0);
                tb2::tb_body_set_angular_velocity(corner, 0.0);
            }
            tb2::tb_world_step(w, DT, 4);
            for &c in &cs {
                wt.contacts2 += two_point(c);
            }
            if wt.after(w, true) {
                break;
            }
        }
        wt.finish();
        assert!(wt.contacts2 > 50_000, "{}", wt.contacts2);
        tb2::tb_world_destroy(w);
    }
}

/// crates and balls forced into a tight pocket: does the overflow count rise on (or before) the first differing step?
#[test]
fn p4_pocket_overflow() {
    unsafe {
        let w = world(0.0, 0.0, 0);
        pen(w, 6.0, 6.0);
        let mut hs = Vec::new();
        for i in 0..5 {
            for j in 0..5 {
                let x = 0.7 + i as f32 * 1.15;
                let y = 0.7 + j as f32 * 1.15;
                hs.push(if (i + j) % 2 == 0 { crate_(w, x, y, 0.1 * i as f32, 0.45, 0.3, 0) } else { ball(w, x, y, 0).0 });
            }
        }
        let mut r = Rng(0x9ec7_0f10);
        let mut wt = Watch::new("p4_pocket_overflow");
        while wt.step < 20_000 {
            for &h in &hs {
                let p = read(h);
                tb2::tb_body_apply_force_center(h, -8.0 * p[0] + r.range(-5.0, 5.0), -8.0 * p[1] + r.range(-5.0, 5.0), 1);
            }
            tb2::tb_world_step(w, DT, 4);
            if wt.after(w, true) {
                break;
            }
        }
        wt.finish();
        tb2::tb_world_destroy(w);
    }
}

// ------------------------------------------------------------------ 2. sleep

/// sleep scenes in one world (gravity down, sleepy balls and crates): a chain of 7 touching balls whose middle is
/// destroyed asleep; two sleeping piles, one ball of one set-transformed (asleep) into the other; a tiny impulse and
/// force without wake on a sleeper; a body destroyed inside a sleeping island; a kinematic wall driven into a sleeping
/// pile; 10 lone balls made on the same step (all sleep on one step); then each body poked in turn (wake reveals
/// island membership, compared through the awake flags); 30,000 steps
#[test]
fn p5_sleep_islands() {
    unsafe {
        let w = world(0.0, -10.0, 0);
        pen(w, 40.0, 14.0);
        let mut all: Vec<i32> = Vec::new();
        let chain: Vec<i32> = (0..7).map(|i| ball(w, 2.0 + i as f32 * 0.95, 0.475 + SKIN, 1).0).collect();
        all.extend(&chain);
        let mut pile_a = Vec::new();
        for i in 0..3 {
            for j in 0..2 {
                pile_a.push(crate_(w, 12.0 + i as f32 * 1.0, 0.5 + j as f32, 0.0, 0.5 - SKIN, 0.5 - SKIN, 1));
            }
        }
        let mut pile_b = Vec::new();
        for i in 0..3 {
            pile_b.push(ball(w, 16.5 + i as f32 * 0.95, 0.475 + SKIN, 1).0);
        }
        pile_b.push(ball(w, 17.0, 1.5, 1).0);
        all.extend(&pile_a);
        all.extend(&pile_b);
        let pile_c: Vec<i32> = (0..4).map(|i| ball(w, 26.0 + i as f32 * 0.95, 0.475 + SKIN, 1).0).collect();
        all.extend(&pile_c);
        let kin = tb2::tb_body_create(w, 1, 33.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0);
        let kp = box_pts(0.2, 1.0, 0.0, 0.0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        assert!(tb2::tb_shape_polygon(kin, kp.as_ptr(), 4, SKIN) >= 0);
        let mut dead: Vec<i32> = Vec::new();
        let mut r = Rng(0x51ee_9001);
        let mut wt = Watch::new("p5_sleep_islands");
        let (mut slept, mut woke) = (0u32, 0u32);
        let mut prev: Vec<bool> = Vec::new();
        while wt.step < 30_000 {
            let st = wt.step;
            match st {
                600 => { tb2::tb_body_destroy(chain[3]); dead.push(chain[3]); }
                1200 => {
                    // one ball of pile b set-transformed (asleep) against pile a's side
                    tb2::tb_body_set_transform(pile_b[0], 15.475 + SKIN, 0.475 + SKIN, 0.0);
                }
                1210 => { tb2::tb_body_apply_impulse(pile_a[0], 0.0001, 0.0, 12.0, 0.5, 0); tb2::tb_body_apply_force_center(pile_a[1], 0.001, 0.0, 0); }
                1800 => { tb2::tb_body_destroy(pile_a[2]); dead.push(pile_a[2]); }
                2400 => { tb2::tb_body_set_velocity(kin, -0.5, 0.0); }
                2800 => { tb2::tb_body_set_velocity(kin, 0.0, 0.0); }
                3000 => {
                    for i in 0..10 {
                        all.push(ball(w, 2.0 + i as f32 * 3.6, 9.0, 1).0);
                    }
                }
                4000 => {
                    // a bridge: a new awake ball between the chain halves
                    all.push(ball(w, 4.85, 0.475 + SKIN + 0.95, 1).0);
                }
                _ => {}
            }
            if st > 5000 && st % 300 == 0 {
                // poke one live body in turn (small impulse, wake), or set-transform one asleep, or set-awake off
                let live: Vec<i32> = all.iter().copied().filter(|h| !dead.contains(h)).collect();
                let h = live[(st as usize / 300) % live.len()];
                match r.below(6) {
                    0 => tb2::tb_body_apply_impulse(h, r.range(-0.2, 0.2), 0.3, read(h)[0], read(h)[1], 1),
                    1 => { let p = read(h); tb2::tb_body_set_transform(h, p[0] + 1e-4, p[1], p[2]); }
                    2 => tb2::tb_body_set_awake(h, 0),
                    3 => tb2::tb_body_apply_impulse(h, 0.00001, 0.0, read(h)[0], read(h)[1], 0),
                    4 if st % 2400 == 0 && live.len() > 20 => { tb2::tb_body_destroy(h); dead.push(h); }
                    _ => tb2::tb_body_set_awake(h, 1),
                }
            }
            tb2::tb_world_step(w, DT, 4);
            let now: Vec<bool> = all.iter().map(|&h| !dead.contains(&h) && tb2::tb_body_is_awake(h) != 0).collect();
            for (i, &a) in now.iter().enumerate() {
                if let Some(&p) = prev.get(i) {
                    if p && !a { slept += 1; }
                    if !p && a { woke += 1; }
                }
            }
            prev = now;
            if wt.after(w, true) {
                break;
            }
        }
        println!("PROBE p5 fell asleep {slept} woke {woke}");
        wt.finish();
        assert!(slept > 30 && woke > 20, "{slept} {woke}");
        tb2::tb_world_destroy(w);
    }
}

/// sleep with the continuous sweep on: a fast ball shot at a sleeping pile; counted before any difference?
#[test]
fn p6_sleep_continuous() {
    unsafe {
        let w = world(0.0, -10.0, 1);
        pen(w, 20.0, 14.0);
        let pile: Vec<i32> = (0..5).map(|i| ball(w, 8.0 + i as f32 * 0.95, 0.475 + SKIN, 1).0).collect();
        let (shot, _) = ball(w, 2.0, 3.0, 0);
        let mut wt = Watch::new("p6_sleep_continuous");
        while wt.step < 6000 {
            if wt.step % 1000 == 999 {
                tb2::tb_body_set_transform(shot, 2.0, 1.0, 0.0);
                tb2::tb_body_set_velocity(shot, 120.0, -2.0);
            }
            tb2::tb_world_step(w, DT, 4);
            if wt.after(w, true) {
                break;
            }
        }
        let _ = pile;
        wt.finish();
        tb2::tb_world_destroy(w);
    }
}

// ------------------------------------------------------------------ 3. trees and queries

struct H {
    mode: u32,
    calls: u32,
    stop: u32,
}
impl tb2::Hooks for H {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, _s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        self.calls += 1;
        match self.mode {
            0 => fr,
            1 => 0.0,
            2 => 1.0,
            3 if self.calls % 2 == 1 => -1.0,
            3 => fr,
            4 => 0.5 * fr,
            _ => if self.calls >= self.stop { 0.0 } else { 1.0 },
        }
    }
    fn query(&mut self, _s: i32) -> bool {
        self.calls += 1;
        self.calls < self.stop
    }
}
static mut HOOK: H = H { mode: 0, calls: 0, stop: 0 };

/// churn in all three trees with insertion-cost ties: 30 static circles at exactly one point, rows of identical
/// static boxes, bodies at huge coordinates (+-90,000), static bodies moved (MoveProxy) and remade, dynamic and
/// kinematic bodies made, destroyed and teleported (ties again), filters changed; after each step all three trees node
/// for node; between steps rays (zero length, from inside, along the shared edge of two boxes, through the stacked
/// circles: exact fraction ties) and box queries whose callbacks clip or stop; 6,000 steps
#[test]
fn p7_tree_churn() {
    unsafe {
        tb2::hooks_put(Some(&raw mut HOOK as *mut dyn tb2::Hooks));
        let w = world(0.0, 0.0, 0);
        pen(w, 30.0, 20.0);
        let mut r = Rng(0x7ee5_c4a2);
        let mut statics: Vec<i32> = Vec::new();
        let mk_static = |x: f32, y: f32, kind: u64| -> i32 {
            let b = tb2::tb_body_create(w, 0, x, y, 0.0, 0.0, 0.0, 1.0, 1);
            // (kind 0, the stacked circles: category 2, mask 2: balls never touch them, queries and rays still see them)
            // (all churned statics: category 2, mask 2, so piles of them never overflow a ball's colours; trees and queries see them)
            let _ = kind; tb2::tb_def(1.0, 0.5, 0.2, 2, 2, 0, 0);
            match kind {
                0 => { tb2::tb_shape_circle(b, 0.0, 0.0, 0.5); }
                1 => { let p = box_pts(0.5, 0.5, 0.0, 0.0); tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN); }
                2 => { tb2::tb_shape_segment(b, -0.5, 0.0, 0.5, 0.0); }
                _ => { tb2::tb_shape_capsule(b, -0.5, 0.0, 0.5, 0.0, SKIN); }
            }
            b
        };
        for _ in 0..30 {
            statics.push(mk_static(10.0, 10.0, 0));
        }
        for i in 0..20 {
            statics.push(mk_static(2.0 + i as f32, 15.0, 1));
            statics.push(mk_static(2.0 + i as f32, 17.0, 2));
        }
        for i in 0..8 {
            let s = if i % 2 == 0 { 90_000.0 } else { -90_000.0 };
            statics.push(mk_static(s, s * 0.5 + i as f32, i as u64 % 4));
        }
        let mut dyns: Vec<i32> = Vec::new();
        let mut dshapes: Vec<i32> = Vec::new();
        for i in 0..12 {
            let (h, sh) = ball(w, 3.0 + i as f32 * 2.0, 5.0, if i % 2 == 0 { 1 } else { 0 }); dyns.push(h); dshapes.push(sh);
        }
        let mut kins: Vec<i32> = Vec::new();
        for i in 0..3 {
            let k = tb2::tb_body_create(w, 1, 5.0 + 8.0 * i as f32, 8.0, 0.0, 0.0, 0.0, 1.0, 0);
            tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
            tb2::tb_shape_circle(k, 0.0, 0.0, 0.5);
            kins.push(k);
        }
        let mut wt = Watch::new("p7_tree_churn");
        let mut rays = 0u32;
        while wt.step < 20_000 {
            // churn
            for _ in 0..3 {
                match r.below(13) {
                    0 if statics.len() > 10 => { let i = r.below(statics.len() as u64) as usize; tb2::tb_body_destroy(statics.swap_remove(i)); }
                    1 if statics.len() < 120 => statics.push(mk_static(10.0, 10.0, 0)),
                    2 => { let x = (r.below(20) + 2) as f32; statics.push(mk_static(x, 15.0, 1)); }
                    3 => { let i = r.below(statics.len() as u64) as usize; tb2::tb_body_set_transform(statics[i], 10.0, 10.0, 0.0); }
                    4 => { let i = r.below(statics.len() as u64) as usize; tb2::tb_body_set_transform(statics[i], (r.below(28) + 1) as f32, (r.below(18) + 1) as f32, 0.0); }
                    5 if dyns.len() > 4 => { let i = r.below(dyns.len() as u64) as usize; tb2::tb_body_destroy(dyns.swap_remove(i)); dshapes.swap_remove(i); }
                    6 if dyns.len() < 18 => { let (h, sh) = ball(w, if r.below(2) == 0 { 15.0 } else { r.range(2.0, 28.0) }, r.range(2.0, 12.0), r.below(2) as i32); dyns.push(h); dshapes.push(sh); }
                    11 => { let i = r.below(dshapes.len() as u64) as usize; let m = [-1, 1, 3, 2][r.below(4) as usize]; tb2::tb_shape_set_filter(dshapes[i], [1, 1, 3, 4][r.below(4) as usize], m, 0); }
                    7 => { let i = r.below(dyns.len() as u64) as usize; let (x, y) = if r.below(3) == 0 { (15.0, 5.0) } else { (r.range(2.0, 28.0), r.range(2.0, 12.0)) }; tb2::tb_body_set_transform(dyns[i], x, y, 0.0); }
                    8 => { let i = r.below(dyns.len() as u64) as usize; let s = if r.below(2) == 0 { 90_000.0 } else { -90_000.0 }; tb2::tb_body_set_transform(dyns[i], s, s * 0.5, 0.0); tb2::tb_body_set_velocity(dyns[i], 0.0, 0.0); }
                    9 => { let k = kins[r.below(3) as usize]; tb2::tb_body_set_velocity(k, r.range(-3.0, 3.0), r.range(-3.0, 3.0)); }
                    10 => { let i = r.below(dyns.len() as u64) as usize; tb2::tb_body_apply_impulse(dyns[i], r.range(-3.0, 3.0), r.range(-3.0, 3.0), 0.0, 0.0, 1); }
                    _ => { let i = r.below(dyns.len() as u64) as usize; let p = read(dyns[i]); tb2::tb_body_set_transform(dyns[i], p[0] + r.range(-0.05, 0.05), p[1], 0.0); }
                }
            }
            for &k in &kins {
                let p = read(k);
                if p[0] < 2.0 || p[0] > 28.0 || p[1] < 2.0 || p[1] > 18.0 {
                    tb2::tb_body_set_transform(k, 15.0, 10.0, 0.0);
                }
            }
            tb2::tb_world_step(w, DT, 4);
            if wt.after(w, true) {
                break;
            }
            // queries
            for q in 0..6 {
                HOOK.mode = r.below(6) as u32;
                HOOK.calls = 0;
                HOOK.stop = 1 + r.below(6) as u32;
                let (x, y, dx, dy) = match (q + wt.step as u64) % 7 {
                    0 => (2.0, 10.0, 16.0, 0.0),
                    1 => (10.0, 10.0, 0.0, 0.0),
                    2 => (10.0, 10.0, 5.0, 3.0),
                    3 => (1.5, 15.5, 22.0, 0.0),
                    4 => (2.0, 17.0, 20.0, 0.0),
                    5 => (-90_010.0, -45_000.0, 180_020.0, 90_000.0),
                    _ => (r.range(0.0, 30.0), r.range(0.0, 20.0), r.range(-20.0, 20.0), r.range(-20.0, 20.0)),
                };
                tb2::tb_world_raycast(w, x, y, dx, dy, -1, -1);
                rays += 1;
                HOOK.calls = 0;
                let (x0, y0) = (r.range(0.0, 25.0), r.range(0.0, 15.0));
                tb2::tb_world_query(w, x0, y0, x0 + r.range(0.0, 10.0), y0 + r.range(0.0, 6.0), -1, -1);
                if q == 0 {
                    HOOK.calls = 0;
                    tb2::tb_world_query(w, 10.0, 10.0, 10.0, 10.0, -1, -1);
                }
            }
            if tb2::tee_first_diff().is_some() {
                println!("PROBE p7 FIRST DIFF after queries at step {}: {}", wt.step, tb2::tee_report());
                wt.first_diff = Some(wt.step);
                break;
            }
        }
        println!("PROBE p7 rays {rays}; statics {} dyns {}", statics.len(), dyns.len());
        wt.finish();
        tb2::hooks_put(None);
        tb2::tb_world_destroy(w);
    }
}

/// a fast ball (120 units/s, no bullet) shot past a pile, continuous on or off, pile sleepy or not; trees node for node
/// after each step, and an overlap query left of the pile each step (the room's busy_at: OverlapAABB answers by fat box)
unsafe fn fast_shot(name: &'static str, cont: i32, sleepy: i32, query: bool) {
    tb2::hooks_put(Some(&raw mut HOOK as *mut dyn tb2::Hooks));
    let w = world(0.0, -10.0, cont);
    pen(w, 20.0, 14.0);
    let pile: Vec<i32> = (0..5).map(|i| ball(w, 8.0 + i as f32 * 0.95, 0.475 + SKIN, sleepy).0).collect();
    let (shot, _) = ball(w, 2.0, 3.0, 0);
    let mut wt = Watch::new(name);
    while wt.step < 6000 {
        if wt.step % 1000 == 999 {
            tb2::tb_body_set_transform(shot, 2.0, 1.0, 0.0);
            tb2::tb_body_set_velocity(shot, 120.0, -2.0);
        }
        tb2::tb_world_step(w, DT, 4);
        if query {
            for k in 0..8 {
                HOOK.calls = 0;
                HOOK.stop = 100;
                let x0 = 2.6 + 0.1 * k as f32;
                tb2::tb_world_query(w, x0, 0.0, x0 + 0.05, 2.0, -1, -1);
            }
        }
        if wt.after(w, true) {
            break;
        }
    }
    let _ = pile;
    wt.finish();
    tb2::hooks_put(None);
    tb2::tb_world_destroy(w);
}
#[test]
fn p8a_fast_cont_sleepy() { unsafe { fast_shot("p8a_fast_cont_sleepy", 1, 1, false) } }
#[test]
fn p8b_fast_cont_awake() { unsafe { fast_shot("p8b_fast_cont_awake", 1, 0, false) } }
#[test]
fn p8c_fast_nocont_sleepy() { unsafe { fast_shot("p8c_fast_nocont_sleepy", 0, 1, false) } }
#[test]
fn p8d_fast_cont_query() { unsafe { fast_shot("p8d_fast_cont_query", 1, 0, true) } }
#[test]
fn p8e_fast_nocont_query() { unsafe { fast_shot("p8e_fast_nocont_query", 0, 1, true) } }
