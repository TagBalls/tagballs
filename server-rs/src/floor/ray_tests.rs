// Tests of the floor solver (ours); the code under test is ported from Box2D v3.2.0, MIT License, Copyright (c) 2023
// Erin Catto (floor/LICENSE-box2d.txt).
//! The proxy trees, ray casts and overlap queries through the tee (feature `tee-floor`: A Box2D, B the floor): three
//! maps' walls (the duel and arrows maps' capsules, a bin of rounded polygons) with moving balls, crates and a
//! kinematic bar; 20,000 steps each with seeded events that change the trees (balls made and destroyed, static blocks
//! made and destroyed, set-transforms, filter changes, sleeping and waking). After every step each of the three trees
//! is compared node for node with Box2D's (tb2.c tb_tee_tree_peek: flags, heights, boxes' raw bits, parents, free
//! lists) and each leaf with its shape's fat box; between steps 5,000 seeded rays and 1,000 box queries, whose
//! callbacks the tee compares call by call (shape, point, normal, fraction as raw bits; a query's shapes in order),
//! with the callback answering closest, any, all, skip or half (so the clip changes what is visited next). Edge cases:
//! a ray starting inside a shape, tangent to a circle, along a wall, of zero length, through a polygon vertex, and two
//! shapes at exactly the same distance (the grapple's tie). Planted faults 10 (the insertion's cost), 11 (a
//! rotation) and 12 (the circle's ray fraction) are each reported at their first effective step or ray.

use super::tests::{map_walls, room_world, Rng, ARROWS_MAP, DUEL_MAP};
use crate::tb2;

extern "C" {
    /// tb2.c (TB_TEE_PEEK): A's proxy tree t of world w, tree.rs Tree::peek's layout; the word count
    fn tb_tee_tree_peek(w: i32, t: i32, out: *mut u32, cap: i32) -> i32;
}

/// the room's callbacks as a test plays them: a ray's answer by mode, a query that stops after `stop` calls
struct Q {
    mode: u32,
    calls: u32,
    stop: u32,
    last: Vec<f32>,
    ties: u32,
}
impl tb2::Hooks for Q {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, _s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        self.calls += 1;
        if self.last.iter().any(|f| f.to_bits() == fr.to_bits()) {
            self.ties += 1;
        }
        self.last.push(fr);
        match self.mode {
            0 => fr,
            1 => 0.0,
            2 => 1.0,
            3 if self.calls == 1 => -1.0,
            3 => fr,
            _ => 0.5 * fr,
        }
    }
    fn query(&mut self, _s: i32) -> bool {
        self.calls += 1;
        self.calls < self.stop
    }
}
static mut HOOK: Q = Q { mode: 0, calls: 0, stop: 0, last: Vec::new(), ties: 0 };
#[allow(static_mut_refs)]
fn hook() -> &'static mut Q {
    unsafe { &mut HOOK }
}
#[allow(static_mut_refs)]
unsafe fn install() {
    tb2::hooks_put(Some(&raw mut HOOK as *mut dyn tb2::Hooks));
}

/// the three trees of A's world w against B's: the first differing word (tree, word) or None
fn trees_differ(w: i32) -> Option<String> {
    let wb = tb2::tee_b_world(w);
    for t in 0..3 {
        let mut a = vec![0u32; 1 << 16];
        let n = unsafe { tb_tee_tree_peek(w, t, a.as_mut_ptr(), a.len() as i32) };
        assert!(n > 0, "peek cap");
        a.truncate(n as usize);
        let b = super::with(|fl| fl.worlds[wb as usize].as_ref().unwrap().trees[t as usize].peek());
        if a != b {
            let k = a.iter().zip(&b).position(|(x, y)| x != y).unwrap_or(a.len().min(b.len()));
            return Some(format!("tree {t} word {k} (node {}, field {}): A {:?} B {:?}; A len {} B len {}", (k as i64 - 5) / 7, (k as i64 - 5) % 7, a.get(k), b.get(k), a.len(), b.len()));
        }
    }
    // one source of truth: each leaf is its shape's fat box
    super::with(|fl| {
        for s in fl.shapes.a.iter().flatten() {
            if s.proxy >= 0 && fl.bodies.get(s.body).map_or(false, |b| b.world == wb) {
                let tr = &fl.worlds[wb as usize].as_ref().unwrap().trees[s.proxy as usize];
                if tr.proxy_bounds(s.proxy_id) != s.fat {
                    return Some(format!("shape {} leaf {:?} fat {:?}", s.id, tr.proxy_bounds(s.proxy_id), s.fat));
                }
            }
        }
        None
    })
}
fn fault_hits() -> u32 {
    super::with(|fl| fl.worlds.iter().flatten().map(|w| w.trees.iter().map(|t| t.fault_hits.get()).sum::<u32>()).sum::<u32>()) + super::ray::RAY_FAULT_HITS.with(|c| c.get())
}

/// body h's position (B's copy: the tee holds it bit-equal to A's)
fn pos(h: i32) -> (f32, f32) {
    super::with(|fl| {
        let b = fl.bodies.get(tb2::tee_b_body(h)).unwrap();
        (b.p.x, b.p.y)
    })
}
/// the room's ball (tests.rs ball) with its shape handle
unsafe fn ball(w: i32, x: f32, y: f32) -> (i32, i32) {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.504_201_7, 0.504_201_7, 1.0, 0);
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
const SKIN: f32 = crate::world::SKIN as f32;
/// a static body with a rounded box
unsafe fn block(w: i32, x: f32, y: f32, hx: f32, hy: f32) -> (i32, i32) {
    let b = tb2::tb_body_create(w, 0, x, y, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    let p = box_pts(hx, hy, 0.0, 0.0);
    let s = tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN);
    assert!(s >= 0);
    (b, s)
}
unsafe fn crate_(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.3, 0.8, 0.8, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    let p = box_pts(0.4, 0.3, 0.0, 0.0);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
/// a bin 0..wd x 0..12 of rounded static boxes with a capsule ledge and a segment step (island_tests.rs's)
unsafe fn bin(w: i32, wd: f32) {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(wd / 2.0 + 1.0, 0.5, wd / 2.0, -0.5), (wd / 2.0 + 1.0, 0.5, wd / 2.0, 12.5), (0.5, 6.0, -0.5, 6.0), (0.5, 6.0, wd + 0.5, 6.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    assert!(tb2::tb_shape_capsule(b, wd - 2.0, 6.0, wd - 0.2, 5.0, 0.1) >= 0);
    assert!(tb2::tb_shape_segment(b, 0.0, 3.0, 1.2, 2.6) >= 0);
}

#[derive(Default, Debug)]
struct Tally {
    rays: u32,
    queries: u32,
    calls: u64,
    ties: u32,
    peeks: u64,
    made: u32,
    destroyed: u32,
    blocks: u32,
    moved: u32,
    filters: u32,
    slept: u32,
    first_tree_diff: Option<(u32, String)>,
    first_fault: Option<u32>,
    now: u32,
}

unsafe fn ray(t: &mut Tally, w: i32, x: f32, y: f32, dx: f32, dy: f32, mode: u32) {
    let h = hook();
    h.mode = mode;
    h.calls = 0;
    h.last.clear();
    tb2::tb_world_raycast(w, x, y, dx, dy, -1, -1);
    t.rays += 1;
    t.calls += h.calls as u64;
    t.ties += h.ties;
    h.ties = 0;
    if t.first_fault.is_none() && fault_hits() > 0 {
        t.first_fault = Some(t.now);
    }
}
unsafe fn query(t: &mut Tally, w: i32, x0: f32, y0: f32, x1: f32, y1: f32, stop: u32) {
    let h = hook();
    h.calls = 0;
    h.stop = stop;
    tb2::tb_world_query(w, x0, y0, x1, y1, -1, -1);
    t.queries += 1;
    t.calls += h.calls as u64;
}

/// the edge cases, at the scene's current state
unsafe fn edges(t: &mut Tally, w: i32, balls: &[(i32, i32)], blk: (f32, f32, f32, f32), wall_y: f32) {
    for &(b, _) in balls.iter().take(3) {
        let (x, y) = pos(b);
        for mode in 0..5 {
            ray(t, w, x, y, 3.0, 0.7, mode); // inside a circle
            ray(t, w, x - 3.0, y + 0.475, 6.0, 0.0, mode); // tangent to it
            ray(t, w, x, y, 0.0, 0.0, mode); // zero length, inside
        }
    }
    let (bx, by, hx, hy) = blk;
    for mode in 0..5 {
        ray(t, w, 1.0, 1.0, 0.0, 0.0, mode); // zero length, in the open or a wall
        ray(t, w, 0.5, wall_y, 30.0, 0.0, mode); // along a wall's line
        ray(t, w, 0.5, wall_y + 0.2, 30.0, 0.0, mode); // along a wall's face
        ray(t, w, bx - hx - 2.0, by - hy - 2.0, 2.0, 2.0, mode); // to a polygon vertex
        ray(t, w, bx - hx - 2.0, by - hy - 2.0, 2.0 * (hx + 2.0), 2.0 * (hy + 2.0), mode); // through two vertices
        ray(t, w, bx, by, 5.0, 0.0, mode); // inside a polygon
    }
}

/// one scene: walls (`map` or the bin), balls, crates, a kinematic bar, a static block; 20,000 steps
unsafe fn scene(name: &str, map: Option<&[&str]>, seed: u64, steps: u32, fault: u32) -> Tally {
    install();
    super::ray::RAY_FAULT_HITS.with(|c| c.set(0));
    let w = room_world();
    let (sx, sy, gw, gh, wall_y) = match map {
        Some(tiles) => {
            let (sx, sy) = map_walls(w, tiles);
            (sx, sy, tiles[0].len() as f32, tiles.len() as f32, 1.0)
        }
        None => {
            bin(w, 16.0);
            (4.0, 4.0, 16.0, 12.0, 0.0)
        }
    };
    super::plant_fault(fault);
    let mut t = Tally::default();
    let mut r = Rng(seed);
    let mut balls: Vec<(i32, i32)> = Vec::new();
    for k in 0..8 {
        let h = ball(w, sx + (k % 3) as f32 * 1.0, sy + (k / 3) as f32 * 1.0);
        if k % 2 == 0 {
            tb2::tb_body_set_sleep(h.0, 1);
        }
        balls.push(h);
    }
    let crates = [crate_(w, sx + 3.5, sy), crate_(w, sx + 3.5, sy + 1.2)];
    let kin = tb2::tb_body_create(w, 1, sx, sy + 3.0, 0.0, 0.0, 0.0, 1.0, 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    assert!(tb2::tb_shape_capsule(kin, -1.0, 0.0, 1.0, 0.0, 0.2) >= 0);
    tb2::tb_body_set_velocity(kin, 0.8, 0.0);
    let blk = (sx + 2.0, sy + 5.0, 0.5, 0.4);
    let (mut blk_body, _) = block(w, blk.0, blk.1, blk.2, blk.3);
    // the tie: two static circles in the same place on two bodies, a ray into them, and into a wall corner
    let tie_at = (sx + 6.0, sy - 0.5);
    let mut ties = Vec::new();
    for _ in 0..2 {
        let b = tb2::tb_body_create(w, 0, tie_at.0, tie_at.1, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        assert!(tb2::tb_shape_circle(b, 0.0, 0.0, 0.3) >= 0);
        ties.push(b);
    }
    let check = |t: &mut Tally, step: u32| {
        t.peeks += 1;
        if t.first_tree_diff.is_none() {
            if let Some(d) = trees_differ(w) {
                t.first_tree_diff = Some((step, d));
            }
        }
        if t.first_fault.is_none() && fault_hits() > 0 {
            t.first_fault = Some(step);
        }
    };
    check(&mut t, 0);
    edges(&mut t, w, &balls, blk, wall_y);
    for mode in 0..5 {
        ray(&mut t, w, tie_at.0 - 3.0, tie_at.1, 6.0, 0.0, mode);
        ray(&mut t, w, 0.5, 0.5 + wall_y, -1.0, -1.0, mode);
    }
    check(&mut t, 0);
    for step in 1..=steps {
        t.now = step;
        // the events
        let (b, bs) = balls[r.below(balls.len() as u64) as usize];
        match r.below(16) {
            0..=7 => tb2::tb_body_apply_force_center(b, r.range(-40.0, 40.0), r.range(-40.0, 40.0), 1),
            8 => tb2::tb_body_apply_impulse(b, r.range(-3.0, 3.0), r.range(-3.0, 3.0), r.range(-30.0, 30.0), r.range(-30.0, 30.0), 1),
            9 if r.below(8) == 0 => tb2::tb_body_set_velocity(b, r.range(-14.0, 14.0), r.range(-14.0, 14.0)),
            _ => {}
        }
        match r.below(400) {
            0 | 1 => {
                // a ball leaves, another comes
                let k = r.below(balls.len() as u64) as usize;
                tb2::tb_body_destroy(balls[k].0);
                balls[k] = ball(w, sx + r.range(-0.3, 0.3), sy + r.range(-0.3, 0.3));
                if r.below(2) == 0 {
                    tb2::tb_body_set_sleep(balls[k].0, 1);
                }
                t.made += 1;
                t.destroyed += 1;
            }
            2 => {
                // the static block made again elsewhere
                tb2::tb_body_destroy(blk_body);
                blk_body = block(w, blk.0 + r.range(-1.0, 1.0), blk.1 + r.range(-1.0, 1.0), blk.2, blk.3).0;
                t.blocks += 1;
            }
            3 => {
                tb2::tb_body_set_transform(blk_body, blk.0 + r.range(-1.0, 1.0), blk.1 + r.range(-1.0, 1.0), r.range(-1.0, 1.0));
                t.moved += 1;
            }
            4 => {
                tb2::tb_body_set_transform(b, sx + r.range(-0.5, 0.5), sy + r.range(-0.5, 0.5), 0.0);
                t.moved += 1;
            }
            5 => {
                // a category change remakes the leaf; a mask change moves it
                let s = bs;
                if r.below(2) == 0 {
                    tb2::tb_shape_set_filter(s, if r.below(2) == 0 { 3 } else { 1 }, -1, 0);
                } else {
                    tb2::tb_shape_set_filter(s, 1, if r.below(2) == 0 { -1 } else { 0x7fff_ffff }, 0);
                }
                t.filters += 1;
            }
            6 | 7 => {
                tb2::tb_body_set_awake(b, (r.below(2)) as i32);
                t.slept += 1;
            }
            8 => tb2::tb_body_set_velocity(kin, r.range(-1.0, 1.0), r.range(-0.3, 0.3)),
            _ => {}
        }
        let _ = crates;
        check(&mut t, step);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        check(&mut t, step);
        // the queries
        if r.below(4) == 0 {
            let (x, y) = if r.below(4) == 0 {
                pos(balls[r.below(balls.len() as u64) as usize].0)
            } else {
                (r.range(-1.0, gw + 1.0), r.range(-1.0, gh + 1.0))
            };
            let len = if r.below(16) == 0 { 0.0 } else { r.range(0.0, 30.0) };
            let a = r.range(0.0, std::f32::consts::TAU);
            let (dx, dy) = (len * a.cos(), len * a.sin());
            ray(&mut t, w, x, y, dx, dy, r.below(5) as u32);
        }
        if r.below(18) == 0 {
            let (x, y) = (r.range(-1.0, gw + 1.0), r.range(-1.0, gh + 1.0));
            let (ex, ey) = (r.range(0.0, 6.0), r.range(0.0, 6.0));
            query(&mut t, w, x, y, x + ex, y + ey, 1 + r.below(12) as u32);
        }
        if step % 5000 == 0 {
            edges(&mut t, w, &balls, blk, wall_y);
        }
        if fault == 0 {
            assert_eq!(tb2::tee_first_diff(), None, "{name}: a difference by step {step}: {}", tb2::tee_report());
            assert!(t.first_tree_diff.is_none(), "{name}: tree differs at step {:?}", t.first_tree_diff);
        } else if t.first_tree_diff.is_some() || tb2::tee_first_diff().is_some() {
            break;
        }
    }
    super::plant_fault(0);
    tb2::tb_world_destroy(w);
    t
}

fn report(name: &str, t: &Tally) {
    println!("ray scene {name}: rays {} queries {} callbacks {} exact ties {} tree compares {} (x3 trees); balls made {} destroyed {}, blocks remade {}, set-transforms {}, filter changes {}, set-awake {}; {}", t.rays, t.queries, t.calls, t.ties, t.peeks, t.made, t.destroyed, t.blocks, t.moved, t.filters, t.slept, tb2::tee_report());
}

#[test]
fn rays_and_trees_duel_map() {
    let t = unsafe { scene("duel", Some(DUEL_MAP), 0xD0E1, 20_000, 0) };
    report("duel", &t);
    assert!(t.rays >= 5000 && t.queries >= 1000 && t.ties > 0, "{t:?}");
}
#[test]
fn rays_and_trees_arrows_map() {
    let t = unsafe { scene("arrows", Some(ARROWS_MAP), 0xA770, 20_000, 0) };
    report("arrows", &t);
    assert!(t.rays >= 5000 && t.queries >= 1000, "{t:?}");
}
#[test]
fn rays_and_trees_polygon_bin() {
    let t = unsafe { scene("bin", None, 0xB1B, 20_000, 0) };
    report("bin", &t);
    assert!(t.rays >= 5000 && t.queries >= 1000, "{t:?}");
}

/// (c) a planted fault is reported where it first changes something: a tree fault by the tree compare at that step,
/// the ray fault by the tee at that ray (its step)
fn planted(k: u32) {
    let t = unsafe { scene("fault", Some(DUEL_MAP), 0xD0E1 ^ k as u64, 20_000, k) };
    let tee = tb2::tee_first_diff();
    println!("fault {k}: first effective step {:?}, tree compare first differs {:?}, tee first {:?}", t.first_fault, t.first_tree_diff.as_ref().map(|d| d.0), tee);
    let first = t.first_fault.expect("the fault never changed anything");
    if k == 12 {
        let (_w, at) = tee.expect("fault 12 not reported");
        assert_eq!(at, first as u64, "reported at step {at}, effective at {first}");
    } else {
        let (at, what) = t.first_tree_diff.clone().expect("tree fault not reported");
        assert_eq!(at, first, "reported at {at} ({what}), effective at {first}");
    }
}
#[test]
fn planted_fault_10_tree_insertion_cost() {
    planted(10);
}
#[test]
fn planted_fault_11_tree_rotation() {
    planted(11);
}
#[test]
fn planted_fault_12_circle_ray_fraction() {
    planted(12);
}
