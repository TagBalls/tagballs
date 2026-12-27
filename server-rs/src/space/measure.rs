use super::*;

const R: f32 = BALL_RADIUS;

/// an open floor `w` x `h` inside a one-tile wall ring, with an optional one-tile wall column at x = `col`
fn room(w: usize, h: usize, col: Option<usize>) -> Space {
    let grid: Vec<Vec<char>> = (0..h)
        .map(|y| (0..w).map(|x| if x == 0 || y == 0 || x == w - 1 || y == h - 1 || Some(x) == col { '#' } else { '.' }).collect())
        .collect();
    Space::from_grid(&grid).0
}

fn pos(s: &Space, h: RigidBodyHandle) -> [f32; 3] {
    let t = s.w.bodies[h].translation();
    [t.x, t.y, t.z]
}

/// (max penetration over all ticks, max sideways drift, final penetration) of a column of `n` balls resting on the
/// floor at (6.5, 6.5), touching exactly at the start, over `ticks`, with `iters` solver iterations
fn stack(n: usize, iters: usize, ticks: u32) -> (f32, f32, f32) {
    let mut s = room(14, 14, None);
    s.w.integration_parameters.num_solver_iterations = iters;
    let hs: Vec<_> = (0..n).map(|i| s.add_ball([6.5, 6.5, R + 2.0 * R * i as f32], [0.0; 3])).collect();
    let pen = |s: &Space| {
        let z: Vec<f32> = hs.iter().map(|&h| pos(s, h)[2]).collect();
        let mut p = R - z[0];
        for i in 1..n {
            p = p.max(2.0 * R - (z[i] - z[i - 1]));
        }
        p
    };
    let (mut maxp, mut drift) = (0f32, 0f32);
    for _ in 0..ticks {
        s.step();
        maxp = maxp.max(pen(&s));
        for &h in &hs {
            let p = pos(&s, h);
            drift = drift.max(((p[0] - 6.5).powi(2) + (p[1] - 6.5).powi(2)).sqrt());
        }
    }
    (maxp, drift, pen(&s))
}

/// the stack bound: penetration under this anywhere in a 10-ball stack for 600 ticks, and no sideways drift. Set as
/// 0.01 tiles at gravity 20 (space-01, where 4 iterations gave 0.0096); a resting contact's penetration grows with the
/// weight it holds (s02's own print, 8 iterations, box 2: 0.0094 at 20, 0.01406 at 29.353, ratio 1.50 for gravity's
/// 1.47), so the bound scales with GRAVITY: 0.01468 at 29.353, where 4 iterations give 0.01412 and 2 give 0.0259
pub const STACK_PEN_BOUND: f32 = 0.01 * GRAVITY / 20.0;

#[test]
fn s02_solver_iterations() {
    for iters in [1, 2, 4, 8] {
        let (p10, d10, f10) = stack(10, iters, 600);
        let (p2, d2, f2) = stack(2, iters, 600);
        println!("S02 iterations {iters}: 10-ball max pen {p10:.5} final {f10:.5} drift {d10:.5}; ball on ball max pen {p2:.5} final {f2:.5} drift {d2:.5}");
    }
    let (p10, d10, _) = stack(10, SOLVER_ITERATIONS, 600);
    let (p2, d2, _) = stack(2, SOLVER_ITERATIONS, 600);
    assert!(p10 < STACK_PEN_BOUND && p2 < STACK_PEN_BOUND && d10 < 0.01 && d2 < 0.01, "{p10} {d10} {p2} {d2}");
}

/// does a ball at `v` tiles/s tunnel? (floor: dropped from z 3; wall top: dropped onto the one-tile column's top;
/// wall: thrown sideways at the column at rest height)
fn tunnels(v: f32, ccd: bool) -> (bool, bool, bool) {
    let run = |p: [f32; 3], vel: [f32; 3], bad: &dyn Fn([f32; 3]) -> bool| {
        let mut s = room(14, 14, Some(7));
        let h = s.add_ball(p, vel);
        s.w.bodies[h].enable_ccd(ccd);
        let mut t = false;
        for _ in 0..120 {
            // (held at its speed until it meets something: the worst case, no gravity slowing it)
            s.step();
            t |= bad(pos(&s, h));
        }
        t
    };
    let floor = run([3.5, 3.5, 3.0], [0.0, 0.0, -v], &|p| p[2] < 0.0);
    let top = run([7.5, 3.5, 4.0], [0.0, 0.0, -v], &|p| p[2] < 1.0 && p[0] > 7.0 && p[0] < 8.0);
    let wall = run([5.5, 3.5, R], [v, 0.0, 0.0], &|p| p[0] > 8.0);
    (floor, top, wall)
}

#[test]
fn s02_ccd() {
    for v in [30.0, 60.0, 120.0, 240.0] {
        for ccd in [false, true] {
            println!("S02 ccd {ccd} speed {v}: tunnels (floor slab, wall top, wall side) {:?}", tunnels(v, ccd));
        }
    }
    assert_eq!(tunnels(BALL_TOP_SPEED, BALL_CCD), (false, false, false));
}

/// the upward share (z) of every active contact normal of ball `h`, as seen from the ball
fn up_normals(s: &Space, h: RigidBodyHandle) -> Vec<f32> {
    let c = s.w.bodies[h].colliders()[0];
    let mut out = vec![];
    for pair in s.w.narrow_phase.contact_pairs_with(c) {
        for m in pair.manifolds() {
            if m.points.iter().any(|p| p.dist <= 0.0) {
                let n = m.data.normal;
                out.push(if pair.collider1 == c { -n.z } else { n.z });
            }
        }
    }
    out
}

fn range(v: &[f32]) -> String {
    let lo = v.iter().cloned().fold(f32::INFINITY, f32::min);
    let hi = v.iter().cloned().fold(f32::NEG_INFINITY, f32::max);
    format!("{lo:.4}..{hi:.4} ({} contacts)", v.len())
}

#[test]
fn s02_grounded_normals_and_landing() {
    // the normals: resting on the floor, on a wall top, pushed against a wall side, rolling off the wall top's edge,
    // landing on a ball a quarter tile off centre
    let mut scenes: Vec<(&str, Vec<f32>)> = vec![];
    for (name, p, push) in [("floor", [3.5, 3.5, R], [0.0, 0.0, 0.0]), ("wall top", [7.5, 3.5, 1.0 + R], [0.0, 0.0, 0.0]), ("wall side (floor contacts left out)", [6.0 - R, 3.5, R], [2.0, 0.0, 0.0]), ("wall top edge", [7.5, 3.5, 1.0 + R], [2.0, 0.0, 0.0])] {
        let mut s = room(14, 14, Some(7));
        let h = s.add_ball(p, [0.0; 3]);
        let mut ns = vec![];
        for _ in 0..120 {
            if push != [0.0; 3] {
                let v = s.w.bodies[h].linvel();
                s.w.bodies[h].set_linvel(Vector::new(push[0], v.y, v.z), true);
            }
            s.step();
            ns.extend(up_normals(&s, h).into_iter().filter(|n| !(name == "wall top edge" || name.starts_with("wall side")) || *n < 0.999));
        }
        scenes.push((name, ns));
    }
    {
        let mut s = room(14, 14, None);
        s.add_ball([5.5, 5.5, R], [0.0; 3]);
        let h = s.add_ball([5.75, 5.5, 3.0 * R + 0.5], [0.0; 3]);
        let mut ns = vec![];
        for _ in 0..120 {
            s.step();
            ns.extend(up_normals(&s, h).into_iter().filter(|n| *n < 0.999));
        }
        scenes.push(("ball on ball, quarter tile off", ns));
    }
    for (name, ns) in &scenes {
        println!("S02 grounded normal z, {name}: {}", range(ns));
    }
    let side = &scenes[2].1;
    assert!(side.iter().all(|n| *n < GROUNDED_NORMAL_Z) && scenes[0].1.iter().all(|n| *n >= GROUNDED_NORMAL_Z));
    // landing: a ball coming down at the jump speed onto the floor; its height over the floor's top minus R each tick
    // for 120 ticks after the first contact, and its vertical speed then
    let mut s = room(14, 14, None);
    let h = s.add_ball([3.5, 3.5, R + 0.2], [0.0, 0.0, -JUMP_SPEED]);
    let (mut zs, mut vs, mut touched) = (vec![], vec![], false);
    for _ in 0..240 {
        s.step();
        touched |= !up_normals(&s, h).is_empty();
        if touched && zs.len() < 120 {
            zs.push(pos(&s, h)[2] - R);
            vs.push(s.w.bodies[h].linvel().z);
        }
    }
    let after = |k: usize| (range(&zs[k..]), range(&vs[k..]));
    println!("S02 landing at {JUMP_SPEED} tiles/s: z - R ticks 0..120 {:?}; ticks 30..120 {:?}; ticks 60..120 {:?}", after(0), after(30), after(60));
    assert!(zs[60..].iter().all(|z| z.abs() <= LAND_TOL_Z) && vs[60..].iter().all(|v| v.abs() <= LAND_TOL_VZ));
}

/// U3: a floor ball's proxy (kinematic, moved to the floor's position each tick) is made only when an airborne ball's
/// centre comes within 2R + margin of it; the floor ball runs at the room's top speed toward an airborne ball coming
/// down and across at the jump speed. Penetration at the first contact: a proxy made too late shows as a deep one.
fn proxy_first_pen(margin: f32, floor_v: f32, air_v: f32) -> f32 {
    let mut s = room(30, 14, None);
    let a = s.add_ball([20.0, 5.5, R + 1.0], [-air_v, 0.0, -JUMP_SPEED]);
    let (mut fx, mut proxy, mut first) = (4.0f32, None, f32::NAN);
    for _ in 0..120 {
        fx += floor_v * DT;
        let p = pos(&s, a);
        let d = ((p[0] - fx).powi(2) + (p[1] - 5.5).powi(2) + (p[2] - R).powi(2)).sqrt();
        match proxy {
            None if d < 2.0 * R + margin => {
                let k = s.w.bodies.insert(RigidBodyBuilder::kinematic_position_based().translation(Vector::new(fx, 5.5, R)));
                s.w.colliders.insert_with_parent(ColliderBuilder::ball(R), k, &mut s.w.bodies);
                proxy = Some(k);
            }
            Some(k) => s.w.bodies[k].set_next_kinematic_translation(Vector::new(fx, 5.5, R)),
            None => {}
        }
        s.step();
        if first.is_nan() && proxy.is_some() && !up_normals(&s, a).is_empty() {
            let p = pos(&s, a);
            let d = ((p[0] - fx).powi(2) + (p[1] - 5.5).powi(2) + (p[2] - R).powi(2)).sqrt();
            if d < 2.0 * R + 0.01 {
                first = 2.0 * R - d;
            }
        }
    }
    first
}

#[test]
fn s02_proxy_margin() {
    for margin in [0.0, 0.25, 0.5, 1.0] {
        let ps: Vec<String> = [(6.25, 0.0), (26.0, 0.0), (26.0, 30.0)].iter().map(|&(f, a)| format!("floor {f} air {a}: {:.4}", proxy_first_pen(margin, f, a))).collect();
        println!("S02 proxy margin {margin}: first-contact penetration {}", ps.join("; "));
    }
    // (no assertion: this scene does not settle U3, the first contact it reads can be the floor's; see mod.rs PROXY_MARGIN)
}

/// U4: the ring's save per tick, natively (the wasm number is room-wasm/tools/space-hash.mjs's)
#[test]
fn s02_ring_cost() {
    let mut us = vec![];
    for _ in 0..5 {
        let (mut s, b) = super::scene::scene();
        let mut ring: Vec<Snapshot> = vec![];
        let mut t = 0.0;
        for _ in 0..1000 {
            super::scene::tick(&mut s, &b);
            let t0 = std::time::Instant::now();
            if ring.len() == RING {
                ring.remove(0);
            }
            ring.push(s.save());
            t += t0.elapsed().as_secs_f64();
        }
        us.push(t * 1e6 / 1000.0);
    }
    let mut so = us.clone();
    so.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("S02 ring save per tick (28-body scene, ring {RING}): median {:.2} us, runs {:?}", so[2], us);
}
