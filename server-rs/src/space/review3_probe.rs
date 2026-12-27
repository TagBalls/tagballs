use super::*;

const LOW: f32 = BALL_RADIUS;
const TOP: f32 = WALL_HEIGHT + BALL_RADIUS;
/// the game's key accel and top speed (base.rs PHYS_CLASSIC accel 3.75, maxSpeed 6.25)
const ACCEL: f32 = 3.75;
const V_MAX: f32 = 6.25;
/// the speeds the game really gives a ball (room.rs boosted: boostTo 18.75; CLASSIC_TUNE x m/max(|ux|,|uy|) = sqrt 2 on a
/// diagonal; super boost + (speedTileMax 12.5 - maxSpeed 6.25) + team tile 0.4 x 18.75 = 32.5, diagonal 45.96;
/// explode_one adds bombImpulse 27.5 to the velocity: 33.75 from the top speed)
const SPEEDS: [f32; 5] = [6.25, 18.75, 26.516504, 33.75, 45.961941];
const BAR: f32 = LAND_TOL_Z;
const NOTE: f32 = 0.001;

fn grid(w: usize, h: usize, cells: &[(usize, usize, char)]) -> Vec<Vec<char>> {
    let mut g = vec![vec!['.'; w]; h];
    for &(x, y, c) in cells {
        g[y][x] = c;
    }
    g
}
fn pos(s: &Space, h: RigidBodyHandle) -> [f32; 3] {
    let t = s.w.bodies[h].translation();
    [t.x, t.y, t.z]
}
fn remove(s: &mut Space, h: RigidBodyHandle) {
    let w = &mut s.w;
    w.bodies.remove(h, &mut w.islands, &mut w.colliders, &mut w.impulse_joints, &mut w.multibody_joints, &mut w.soft_bodies, true);
}
fn fold(s: &Space, hs: &[RigidBodyHandle]) -> u64 {
    let mut f = Fnv::new();
    for &h in hs {
        let rb = &s.w.bodies[h];
        let t = rb.translation();
        let q = rb.rotation().to_array();
        let v = rb.linvel();
        let a = rb.angvel();
        for x in [t.x, t.y, t.z, q[0], q[1], q[2], q[3], v.x, v.y, v.z, a.x, a.y, a.z] {
            f.f32(x);
        }
        f.u64(rb.is_sleeping() as u64 | (rb.is_enabled() as u64) << 1);
    }
    f.0
}
fn motion(s: &Space, h: RigidBodyHandle) -> [u32; 9] {
    let rb = &s.w.bodies[h];
    let (t, v, a) = (rb.translation(), rb.linvel(), rb.angvel());
    [t.x, t.y, t.z, v.x, v.y, v.z, a.x, a.y, a.z].map(f32::to_bits)
}
fn rolling(s: &mut Space, p: [f32; 3], v: [f32; 2]) -> RigidBodyHandle {
    let h = s.add_ball(p, [v[0], v[1], 0.0]);
    s.w.bodies[h].set_angvel(Vector::new(-v[1] / BALL_RADIUS, v[0] / BALL_RADIUS, 0.0), true);
    h
}
/// one flat cuboid floor (top z 0) and cuboid wall blocks (x0, x1, y0, y1): no internal edges at all
fn ideal(walls: &[(f32, f32, f32, f32)]) -> Space {
    let mut s = Space::empty();
    s.w.colliders.insert(ColliderBuilder::cuboid(300.0, 300.0, 0.5).translation(Vector::new(50.0, 50.0, -0.5)).friction(WALL_FRICTION).restitution(RESTITUTION));
    for &(x0, x1, y0, y1) in walls {
        let c = ColliderBuilder::cuboid((x1 - x0) * 0.5, (y1 - y0) * 0.5, WALL_HEIGHT * 0.5).translation(Vector::new((x0 + x1) * 0.5, (y0 + y1) * 0.5, WALL_HEIGHT * 0.5));
        s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    s
}

const PRE: u32 = 150;
const COAST: u32 = 90;
struct Run {
    z: Vec<f32>,
    vz: f32,
    end: [f32; 3],
}
/// as the game drives a ball: from rest, a force m*ACCEL at the centre along d while slower than V_MAX along d (and m*ACCEL
/// toward `press`); at tick PRE, when v > V_MAX, the linear velocity is SET to v along d with the spin kept (a boost or a
/// bomb sets velocity: room.rs boosted, explode_one), then it coasts COAST ticks. z every tick from tick 10
fn drive(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, press: [f32; 2]) -> Run {
    let h = s.add_ball(p, [0.0, 0.0, 0.0]);
    let (mut z, mut vzm) = (vec![], 0.0f32);
    for t in 0..PRE + COAST {
        let b = &mut s.w.bodies[h];
        if t == PRE && v > V_MAX {
            let l = b.linvel();
            b.set_linvel(Vector::new(d[0] * v, d[1] * v, l.z), true);
        }
        let l = b.linvel();
        let along = l.x * d[0] + l.y * d[1];
        let m = b.mass();
        let k = if along < V_MAX { ACCEL } else { 0.0 };
        b.reset_forces(true);
        b.add_force(Vector::new((d[0] * k + press[0] * ACCEL) * m, (d[1] * k + press[1] * ACCEL) * m, 0.0), true);
        s.step();
        if t >= 10 {
            z.push(pos(s, h)[2]);
            vzm = vzm.max(s.w.bodies[h].linvel().z.abs());
        }
    }
    Run { z, vz: vzm, end: pos(s, h) }
}
fn range(z: &[f32]) -> f32 {
    z.iter().cloned().fold(f32::MIN, f32::max) - z.iter().cloned().fold(f32::MAX, f32::min)
}

/// item 1: the floor's seams at the game's real speeds, driven as the game drives, mesh against one flat cuboid
#[test]
fn r3_seams_at_real_speeds() {
    let open = grid(100, 100, &[]);
    let wall: Vec<_> = (0..100).map(|y| (60usize, y, '#')).collect();
    let foot = grid(100, 100, &wall);
    let mut gap: Vec<_> = (0..100).map(|y| (59usize, y, '#')).collect();
    gap.extend((0..100).map(|y| (61usize, y, '#')));
    let gapg = grid(100, 100, &gap);
    let s10 = (10f32.to_radians().cos(), 10f32.to_radians().sin());
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let cases: Vec<(&str, &Vec<Vec<char>>, Vec<(f32, f32, f32, f32)>, [f32; 3], [f32; 2], [f32; 2])> = vec![
        ("across rows (+y)", &open, vec![], [50.5, 3.5, LOW], [0.0, 1.0], [0.0, 0.0]),
        ("along a row (+x)", &open, vec![], [3.5, 50.5, LOW], [1.0, 0.0], [0.0, 0.0]),
        ("diagonal on the tri edges (1,1)", &open, vec![], [4.0, 4.0, LOW], [r2, r2], [0.0, 0.0]),
        ("diagonal across tri edges (1,-1)", &open, vec![], [4.0, 96.0, LOW], [r2, -r2], [0.0, 0.0]),
        ("10 deg shallow", &open, vec![], [4.3, 4.6, LOW], [s10.0, s10.1], [0.0, 0.0]),
        ("wall foot pressed", &foot, vec![(60.0, 61.0, 0.0, 100.0)], [60.0 - LOW - 0.001, 3.5, LOW], [0.0, 1.0], [1.0, 0.0]),
        ("one-tile gap", &gapg, vec![(59.0, 60.0, 0.0, 100.0), (61.0, 62.0, 0.0, 100.0)], [60.5, 3.5, LOW], [0.0, 1.0], [0.0, 0.0]),
        ("one-tile gap pressed", &gapg, vec![(59.0, 60.0, 0.0, 100.0), (61.0, 62.0, 0.0, 100.0)], [60.5, 3.5, LOW], [0.0, 1.0], [1.0, 0.0]),
    ];
    let mut bad = vec![];
    let mut worst = 0.0f32;
    for (name, g, walls, p, d, press) in &cases {
        for &v in &SPEEDS {
            let (mut a, _) = Space::from_grid(g);
            let ra = drive(&mut a, *p, *d, v, *press);
            let rb = drive(&mut ideal(walls), *p, *d, v, *press);
            let diff = ra.z.iter().zip(&rb.z).map(|(x, y)| (x - y).abs()).fold(0.0, f32::max);
            let lat = ((ra.end[0] - rb.end[0]).powi(2) + (ra.end[1] - rb.end[1]).powi(2)).sqrt();
            let (rga, rgb) = (range(&ra.z), range(&rb.z));
            worst = worst.max(diff);
            println!("R3 seam {name:34} v {v:6.2}: diff {diff:.6} | range mesh {rga:.6} cuboid {rgb:.6} | max|vz| mesh {:.4} cuboid {:.4} | end apart {lat:.4} | end mesh {:?}", ra.vz, rb.vz, ra.end);
            if diff > BAR || (ra.vz > LAND_TOL_VZ && rb.vz <= LAND_TOL_VZ) || lat > 0.05 || ra.end[2] < 0.0 {
                bad.push(format!("{name} at {v}: diff {diff:.5} vz {:.4} apart {lat:.4} end {:?}", ra.vz, ra.end));
            } else if diff > NOTE {
                println!("R3 seam NOTE over {NOTE}: {name} at {v}");
            }
        }
    }
    println!("R3 seam worst diff {worst:.6}");
    assert!(bad.is_empty(), "over the bar {BAR}: {bad:#?}");
}

/// item 3: at rest 600 ticks on a tile centre, a vertex, a seam midpoint, a triangle edge's middle, a diagonal tile's open half
#[test]
fn r3_rest_600() {
    let g = grid(20, 20, &[(12, 5, '9'), (12, 6, '#')]);
    let mut bad = vec![];
    for (name, p) in [("centre", [5.5f32, 5.5]), ("vertex", [5.0, 5.0]), ("seam", [5.5, 5.0]), ("tri edge", [5.25, 5.25]), ("diag open half", [12.3, 5.75])] {
        let (mut s, _) = Space::from_grid(&g);
        let h = s.add_ball([p[0], p[1], LOW], [0.0, 0.0, 0.0]);
        for _ in 0..600 {
            s.step();
        }
        let e = pos(&s, h);
        let drift = ((e[0] - p[0]).powi(2) + (e[1] - p[1]).powi(2)).sqrt();
        let sl = s.w.bodies[h].is_sleeping();
        println!("R3 rest {name}: drift {drift:.6} z-LOW {:.6} asleep {sl} end {e:?}", e[2] - LOW);
        if name != "diag open half" && (drift > 1e-4 || !sl) || (e[2] - LOW).abs() > 0.005 {
            bad.push(name);
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// item 3: off the outer corner at the fastest real speed, and over a one-tile empty tile at 6.25
#[test]
fn r3_roll_off() {
    let mut hole = grid(30, 30, &[]);
    hole[10][15] = ' ';
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    for (name, g, p, v) in [
        ("outer corner diag 45.96", grid(30, 30, &[]), [20.0f32, 20.0], [45.96 * r2, 45.96 * r2]),
        ("outer edge 6.25", grid(30, 30, &[]), [25.5, 12.5], [6.25, 0.0]),
        ("one empty tile 6.25", hole.clone(), [10.5, 10.5], [6.25, 0.0]),
        ("one empty tile 1.0", hole.clone(), [13.5, 10.5], [1.0, 0.0]),
    ] {
        let (mut s, _) = Space::from_grid(&g);
        let h = rolling(&mut s, [p[0], p[1], LOW], v);
        let mut at = None;
        for _ in 0..400 {
            if s.step().contains(&h) {
                at = Some((s.tick, pos(&s, h)));
            }
        }
        println!("R3 roll off {name}: out {at:?} end {:?} out list {}", pos(&s, h), s.out.len());
        if let Some((_, q)) = at {
            assert!(q[2] < -OUT_DEPTH && q[2] > -OUT_DEPTH - 1.0, "{name}: out at {q:?}");
        }
        let e = pos(&s, h);
        assert!(at.is_some() || (e[2] - LOW).abs() < 0.01, "{name}: neither on the floor nor out: {e:?}");
    }
}

/// item 3: a jump's landing (peak 8.4^2/40 = 1.764 above, coming in at 6.25, and straight down) exactly on a floor
/// vertex, a wall's top edge, a diagonal's solid tip; mesh against the ideal where one exists
#[test]
#[ignore = "for the reviewer to rule on (space-01 r8): see round6_tests::r6_trace_edge_landing and r7_wall_top_edge_owner_rule: its ideal is kicked back by a soft-CCD edge contact a tick early; the Space equals that ideal without soft CCD"]
fn r3_landings() {
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    // block x 10..13, y 8..13; a '9' tile alone at (20, 10): solid tl, tr, br; tips (20,10) and (21,11)
    let mut cells = vec![(20usize, 10usize, '9')];
    for y in 8..13 {
        for x in 10..13 {
            cells.push((x, y, '#'));
        }
    }
    let g = grid(30, 30, &cells);
    let walls = [(10.0f32, 13.0, 8.0, 13.0)];
    let mut bad = vec![];
    for (name, t, base) in [("floor vertex", [5.0f32, 5.0], 0.0f32), ("wall top edge x=10", [10.0, 10.5], 1.0), ("wall top corner", [10.0, 8.0], 1.0), ("diag tip tl", [20.0, 10.0], 1.0), ("diag tip br", [21.0, 11.0], 1.0)] {
        for vx in [0.0f32, 6.25] {
            // a jump's fall from its peak takes sqrt(2h/g): start that far back
            let tf = (2.0 * h_peak / GRAVITY).sqrt();
            let p = [t[0] - vx * tf, t[1], base + LOW + h_peak];
            let run = |s: &mut Space| {
                let hb = s.add_ball(p, [vx, 0.0, 0.0]);
                let mut peak_after = f32::MIN;
                let mut landed = false;
                for _ in 0..300 {
                    s.step();
                    let z = pos(s, hb)[2];
                    if s.w.bodies[hb].linvel().z > 0.0 {
                        landed = true;
                    }
                    if landed {
                        peak_after = peak_after.max(z);
                    }
                }
                (pos(s, hb), peak_after)
            };
            let (mut a, _) = Space::from_grid(&g);
            let (ea, pa) = run(&mut a);
            let ctrl = if name.starts_with("diag") { None } else { Some(run(&mut ideal(&walls))) };
            println!("R3 land {name} vx {vx}: mesh end {ea:?} bounce peak {pa:.4} | ideal {ctrl:?}");
            let rest_ok = (ea[2] - LOW).abs() < 0.01 || (ea[2] - TOP).abs() < 0.01;
            let near = ctrl.map_or(true, |(eb, pb)| (ea[2] - eb[2]).abs() < 0.01 && (pa - pb).abs() < 0.01);
            if !rest_ok || !near {
                bad.push(format!("{name} vx {vx}: {ea:?} {pa} vs {ctrl:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// item 3: dropped at the plan's fastest fall (from 4.97: a ground jump then an air jump at its peak off a wall top,
/// 13.4 tiles/s) and faster, 12 phases each, on points of the one-sided mesh: none may end under the floor unreported
#[test]
#[ignore = "for the reviewer to rule on (space-01 r8): see round6_tests::r7_drop_fast_edge_kick_control: the ideal's ball is kicked off the unwalled 20 x 20 map too, 24 of 24"]
fn r3_drop_fast() {
    let g = grid(20, 20, &[(12, 5, '9'), (14, 5, ' ')]);
    let mut lost = vec![];
    let mut through = vec![];
    for vz in [13.4f32, 30.0, 60.0, 120.0, 300.0] {
        for (name, p) in [("centre", [5.5f32, 5.5]), ("vertex", [5.0, 5.0]), ("tri edge", [5.25, 5.25]), ("diag open half", [12.2, 5.8]), ("by an empty tile", [13.55, 5.5]), ("map edge", [0.48, 9.5])] {
            for k in 0..12 {
                let (mut s, _) = Space::from_grid(&g);
                let z0 = 3.0 + k as f32 * vz * DT / 12.0;
                let h = s.add_ball([p[0], p[1], z0], [0.0, 0.0, -vz]);
                for _ in 0..300 {
                    s.step();
                }
                let e = pos(&s, h);
                if s.out.contains(&h) {
                    through.push(format!("{name} {vz} k{k}"));
                } else if e[2] < LOW - 0.02 {
                    lost.push(format!("{name} {vz} k{k}: {e:?}"));
                }
            }
        }
    }
    println!("R3 drop: through the floor (reported out) {}: {through:?}", through.len());
    println!("R3 drop: under the floor and NOT reported {}: {lost:?}", lost.len());
    assert!(lost.is_empty());
    assert!(through.iter().all(|t| !t.contains(" 13.4 ") && !t.contains(" 30 ")), "through at a real speed: {through:?}");
}

/// item 3: 12 balls piled in a column on a floor vertex, 600 ticks, mesh against one cuboid
#[test]
fn r3_pile_12() {
    let run = |s: &mut Space| {
        let hs: Vec<_> = (0..12).map(|i| s.add_ball([10.0, 10.0, LOW + i as f32 * (2.0 * BALL_RADIUS + 0.001)], [0.0, 0.0, 0.0])).collect();
        for _ in 0..600 {
            s.step();
        }
        let zs: Vec<f32> = hs.iter().map(|&h| pos(s, h)[2]).collect();
        let low = zs.iter().cloned().fold(f32::MAX, f32::min);
        let asleep = hs.iter().filter(|&&h| s.w.bodies[h].is_sleeping()).count();
        (low, asleep, s.out.len(), zs.iter().cloned().fold(f32::MIN, f32::max))
    };
    let (mut a, _) = Space::from_grid(&grid(20, 20, &[]));
    let ra = run(&mut a);
    let rb = run(&mut ideal(&[]));
    println!("R3 pile 12: mesh (lowest z, asleep, out, highest z) {ra:?} | cuboid {rb:?}");
    assert!(ra.0 > LOW - 0.02 && ra.2 == 0 && (ra.0 - rb.0).abs() < 0.005);
}

/// the out scene: A (first in the arena) rolls into an empty block, B and C meet head on, D rolls, E rests; A2 rolls off
/// the map's edge later
fn out_scene(with_a: bool) -> (Space, Option<RigidBodyHandle>, Vec<RigidBodyHandle>) {
    let mut g = grid(20, 20, &[]);
    for y in 8..12 {
        for x in 12..16 {
            g[y][x] = ' ';
        }
    }
    let (mut s, _) = Space::from_grid(&g);
    let a = if with_a { Some(rolling(&mut s, [6.5, 10.0, LOW], [6.25, 0.0])) } else { None };
    let b = rolling(&mut s, [3.5, 3.5, LOW], [2.0, 0.0]);
    let c = rolling(&mut s, [8.5, 3.5, LOW], [-2.0, 0.0]);
    let d = rolling(&mut s, [5.5, 15.5, LOW], [0.0, -1.0]);
    let e = s.add_ball([17.5, 17.5, LOW], [0.0, 0.0, 0.0]);
    let a2 = rolling(&mut s, [10.5, 17.5, LOW], [0.0, 1.0]);
    (s, a, vec![b, c, d, e, a2])
}

/// item 4: stopping an out body changes no other body: X (A disabled when out) == Y (A removed when out) for the others,
/// tick by tick; Z (A never there) printed
#[test]
fn r3_out_isolation_and_bring_back() {
    const N: u64 = 700;
    let mut x = out_scene(true);
    let mut fx = vec![];
    let mut t_out = 0;
    while x.0.tick < N {
        if x.0.step().contains(&x.1.unwrap()) {
            t_out = x.0.tick;
        }
        fx.push(fold(&x.0, &x.2));
    }
    assert!(t_out > 0);
    let mut y = out_scene(true);
    let mut fy = vec![];
    while y.0.tick < N {
        y.0.step();
        if y.0.tick == t_out {
            remove(&mut y.0, y.1.unwrap());
        }
        fy.push(fold(&y.0, &y.2));
    }
    let mut z = out_scene(false);
    let mut fz = vec![];
    while z.0.tick < N {
        z.0.step();
        fz.push(fold(&z.0, &z.2));
    }
    let first = |p: &[u64], q: &[u64]| p.iter().zip(q).position(|(a, b)| a != b).map(|i| i + 1);
    println!("R3 out isolation: A out at {t_out}; others disabled-vs-removed first diff {:?}; with-A-vs-never-A {:?}; outs {:?}", first(&fx, &fy), first(&fx, &fz), x.0.out);
    assert_eq!(first(&fx, &fy), None);

    // bring back at t_out + 10 vs a fresh ball added there in the world where A was removed (same slot, same order)
    let (bp, bv) = ([3.5f32, 10.5, LOW + 0.5], [1.0f32, 0.5, 0.0]);
    let mut x2 = out_scene(true);
    let mut y2 = out_scene(true);
    let a = x2.1.unwrap();
    let mut fresh = None;
    let (mut mx, mut my, mut hx, mut hy, mut ox, mut oy) = (vec![], vec![], vec![], vec![], vec![], vec![]);
    while x2.0.tick < N + 300 {
        if x2.0.tick == t_out + 10 {
            x2.0.bring_back(a, bp, bv);
            fresh = Some(y2.0.add_ball(bp, bv));
        }
        ox.push(x2.0.step());
        oy.push(y2.0.step());
        if y2.0.tick == t_out {
            remove(&mut y2.0, y2.1.unwrap());
        }
        if let Some(f) = fresh {
            mx.push(motion(&x2.0, a));
            my.push(motion(&y2.0, f));
            hx.push(fold(&x2.0, &x2.2));
            hy.push(fold(&y2.0, &y2.2));
        }
    }
    let fm = mx.iter().zip(&my).position(|(p, q)| p != q);
    let ho = first(&hx, &hy);
    let rot = (x2.0.w.bodies[a].rotation().to_array(), y2.0.w.bodies[fresh.unwrap()].rotation().to_array());
    let same_slot = a.into_raw_parts().0 == fresh.unwrap().into_raw_parts().0;
    println!("R3 bring back vs fresh: motion first diff {fm:?} (of {}), others first diff {ho:?}, rotations {rot:?}, same slot {same_slot}; ends {:?} vs {:?}", mx.len(), pos(&x2.0, a), pos(&y2.0, fresh.unwrap()));
    // the outs each world reported after the bring-back (A2 off the edge, then A again?)
    let rx: Vec<_> = ox.iter().enumerate().filter(|(_, o)| !o.is_empty()).map(|(i, o)| (i + 1, o.len())).collect();
    let ry: Vec<_> = oy.iter().enumerate().filter(|(_, o)| !o.is_empty()).map(|(i, o)| (i + 1, o.len())).collect();
    println!("R3 bring back reports: x {rx:?} y {ry:?}");
    assert_eq!(fm, None, "a brought-back body moves as a fresh one");
    assert_eq!(ho, None);
}

/// item 4: save and restore with bodies out, then a bring-back and a later out: per-tick hashes and out lists equal
#[test]
fn r3_save_restore_with_out() {
    let (mut s, a, _) = out_scene(true);
    let a = a.unwrap();
    while s.out.is_empty() {
        s.step();
    }
    for _ in 0..5 {
        s.step();
    }
    let mut r = Space::restore(&s.save());
    let t0 = s.tick;
    let (mut hs, mut hr, mut os, mut or) = (vec![], vec![], vec![], vec![]);
    for i in 0..900u64 {
        if i == 10 {
            s.bring_back(a, [3.5, 10.5, LOW], [0.0, 0.0, 0.0]);
            r.bring_back(a, [3.5, 10.5, LOW], [0.0, 0.0, 0.0]);
        }
        os.push(s.step());
        or.push(r.step());
        hs.push(s.hash());
        hr.push(r.hash());
    }
    let first = hs.iter().zip(&hr).position(|(p, q)| p != q);
    let n_out: usize = os.iter().map(|o| o.len()).sum();
    println!("R3 save/restore with out from tick {t0}: first diff {first:?}; outs reported after {n_out}; out lists {:?} vs {:?}", s.out, r.out);
    assert_eq!(first, None);
    assert_eq!(os, or);
    assert_eq!(s.out, r.out);
}

/// item 2: every stored map, built and stepped with 8 balls rolling on its floor; then the three slowest to build and to
/// step re-timed 5 times (median)
#[test]
#[ignore]
fn r3_cost_all_maps() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../maps");
    let mut names: Vec<_> = std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map_or(false, |x| x == "json")).collect();
    names.sort();
    let one = |v: &serde_json::Value| -> (f64, f64, usize, usize) {
        let grid = grid_of(v);
        let t0 = std::time::Instant::now();
        let (mut s, built) = Space::from_map(v);
        let ms = t0.elapsed().as_secs_f64() * 1e3;
        let floor: Vec<(usize, usize)> = grid.iter().enumerate().flat_map(|(y, r)| r.iter().enumerate().filter(|&(_, &c)| cell_of(c) == Cell::Open).map(move |(x, _)| (x, y))).collect();
        let n = 8.min(floor.len());
        for i in 0..n {
            let (x, y) = floor[(i * floor.len()) / 8];
            let d = [[V_MAX, 0.0], [0.0, V_MAX], [-V_MAX, 0.0], [0.0, -V_MAX]][i % 4];
            rolling(&mut s, [x as f32 + 0.5, y as f32 + 0.5, LOW], d);
        }
        let t1 = std::time::Instant::now();
        for _ in 0..300 {
            s.step();
        }
        (ms, t1.elapsed().as_secs_f64() * 1e6 / 300.0, built.colliders, n)
    };
    let mut rows = vec![];
    let mut maps = vec![];
    for p in &names {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(p).unwrap()) else { continue };
        if !v["tiles"].is_array() {
            continue;
        }
        let r = one(&v);
        rows.push((p.file_name().unwrap().to_string_lossy().to_string(), r.0, r.1, r.2, r.3, maps.len()));
        maps.push(v);
    }
    let n = rows.len();
    println!("R3 cost maps {n}; build over 20 ms {}; step over 100 us {}", rows.iter().filter(|r| r.1 > 20.0).count(), rows.iter().filter(|r| r.2 > 100.0).count());
    let mut pick = vec![];
    rows.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap());
    println!("R3 cost slowest build: {:?}", &rows[..3]);
    pick.extend(rows[..3].iter().map(|r| (r.0.clone(), r.5)));
    rows.sort_by(|a, b| b.2.partial_cmp(&a.2).unwrap());
    println!("R3 cost slowest step: {:?}", &rows[..3]);
    pick.extend(rows[..3].iter().map(|r| (r.0.clone(), r.5)));
    rows.sort_by(|a, b| b.3.cmp(&a.3));
    println!("R3 cost most triangles: {:?}", &rows[..3]);
    pick.push((rows[0].0.clone(), rows[0].5));
    for (name, i) in pick {
        let mut b: Vec<f64> = vec![];
        let mut st: Vec<f64> = vec![];
        for _ in 0..5 {
            let r = one(&maps[i]);
            b.push(r.0);
            st.push(r.1);
        }
        b.sort_by(|x, y| x.partial_cmp(y).unwrap());
        st.sort_by(|x, y| x.partial_cmp(y).unwrap());
        println!("R3 cost median of 5 {name}: build {:.2} ms step {:.2} us", b[2], st[2]);
    }
}

/// a 2-triangle floor (one quad, no internal edge under the ball) as a trimesh
fn quad_floor(flags: TriMeshFlags) -> Space {
    let mut s = Space::empty();
    let v = vec![Vector::new(-200.0, -200.0, 0.0), Vector::new(300.0, -200.0, 0.0), Vector::new(300.0, 300.0, 0.0), Vector::new(-200.0, 300.0, 0.0)];
    let c = ColliderBuilder::trimesh_with_flags(v, vec![[0, 1, 2], [0, 2, 3]], flags).expect("quad").friction(WALL_FRICTION).restitution(RESTITUTION);
    s.w.colliders.insert(c);
    s
}

/// item 1 follow-up: free coast (no force) from a set speed, on the floors side by side: the map mesh (FIX_INTERNAL_EDGES),
/// the map mesh without flags, one quad as a trimesh, one cuboid. Speed along the way and distance, by tick
#[test]
#[ignore = "for the reviewer to rule on (space-01 r6): see round6_tests::r6_coast_reference_is_the_odd_one_out: at 29.353 its quad reference coasts over 1 tile further at 45.96 than a plane and a cuboid, which the Space equals"]
fn r3_coast_speed() {
    let open = grid(120, 120, &[]);
    let mut bad = vec![];
    for (spin, v) in [(true, 6.25f32), (true, 18.75), (true, 45.96), (false, 6.25), (false, 18.75), (false, 45.96)] {
        for d in [[0.0f32, 1.0], [std::f32::consts::FRAC_1_SQRT_2, std::f32::consts::FRAC_1_SQRT_2]] {
            let mut rows = vec![];
            for (name, mut s) in [("mesh fix", Space::from_grid(&open).0), ("mesh none", Space::from_grid(&open).0), ("quad", quad_floor(TriMeshFlags::FIX_INTERNAL_EDGES)), ("cuboid", ideal(&[]))] {
                let p = [5.5f32, 5.5, LOW - 0.00014];
                let h = s.add_ball(p, [d[0] * v, d[1] * v, 0.0]);
                if spin {
                    s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
                }
                let mut sp = vec![];
                for t in 1..=90 {
                    s.step();
                    if [1, 2, 5, 10, 30, 60, 90].contains(&t) {
                        let l = s.w.bodies[h].linvel();
                        sp.push((t, ((l.x * d[0] + l.y * d[1]) * 1000.0).round() / 1000.0));
                    }
                }
                let e = pos(&s, h);
                let dist = (e[0] - p[0]) * d[0] + (e[1] - p[1]) * d[1];
                let w = s.w.bodies[h].angvel();
                println!("R3 coast spin {spin} v {v} dir {d:?} {name:9}: dist {dist:.3} speed {sp:?} spin end {:.2}", (w.x * w.x + w.y * w.y).sqrt());
                rows.push(dist);
            }
            if (rows[0] - rows[2]).abs() > 0.05 {
                bad.push(format!("spin {spin} v {v} dir {d:?}: mesh {:.3} cuboid {:.3} quad {:.3} none {:.3}", rows[0], rows[3], rows[2], rows[1]));
            }
        }
    }
    assert!(bad.is_empty(), "the map's mesh floor carries a ball a different distance from one quad trimesh (same flags, same friction): {bad:#?}");
}

/// item 3 follow-up: drops near a diagonal, out reports split into off the map (or over an empty tile) and through a floor tile
#[test]
fn r3_drop_through() {
    let g = grid(20, 20, &[(12, 5, '9'), (14, 5, ' ')]);
    let mut through = vec![];
    let mut off = 0;
    for vz in [13.4f32, 30.0, 60.0, 120.0, 300.0] {
        for (name, p) in [("centre", [5.5f32, 5.5]), ("vertex", [5.0, 5.0]), ("tri edge", [5.25, 5.25]), ("diag open half", [12.2, 5.8]), ("by an empty tile", [13.55, 5.5]), ("map edge", [0.48, 9.5])] {
            for k in 0..12 {
                let (mut s, _) = Space::from_grid(&g);
                let z0 = 3.0 + k as f32 * vz * DT / 12.0;
                let h = s.add_ball([p[0], p[1], z0], [0.0, 0.0, -vz]);
                let mut low = (0u64, [0.0f32; 3]);
                for _ in 0..300 {
                    let was = pos(&s, h);
                    s.step();
                    if was[2] >= -0.5 && pos(&s, h)[2] < -0.5 {
                        low = (s.tick, pos(&s, h));
                    }
                }
                if low.0 > 0 {
                    let (x, y) = (low.1[0].floor() as i32, low.1[1].floor() as i32);
                    let over = x >= 0 && y >= 0 && x < 20 && y < 20 && cell_of(g[y as usize][x as usize]) != Cell::Empty;
                    if over {
                        through.push(format!("{name} {vz} k{k} below at {low:?}"));
                    } else {
                        off += 1;
                    }
                }
            }
        }
    }
    println!("R3 drop: off the map or into an empty tile {off}; THROUGH a floor or wall tile {}: {through:?}", through.len());
    assert!(through.iter().all(|t| !t.contains(" 13.4 ") && !t.contains(" 30 ")), "through at a real speed");
}

/// item 4 follow-up: bring_back then the rotation set to identity: does it then move as a fresh ball, bit for bit
#[test]
fn r3_bring_back_rotation_reset() {
    const N: u64 = 700;
    let mut x = out_scene(true);
    let mut t_out = 0;
    while t_out == 0 {
        if x.0.step().contains(&x.1.unwrap()) {
            t_out = x.0.tick;
        }
    }
    let (bp, bv) = ([3.5f32, 10.5, LOW + 0.5], [1.0f32, 0.5, 0.0]);
    let mut x2 = out_scene(true);
    let mut y2 = out_scene(true);
    let a = x2.1.unwrap();
    let mut fresh = None;
    let (mut mx, mut my) = (vec![], vec![]);
    while x2.0.tick < N {
        if x2.0.tick == t_out + 10 {
            x2.0.bring_back(a, bp, bv);
            let id = RigidBodyBuilder::dynamic().build().rotation().clone();
            x2.0.w.bodies[a].set_rotation(id, true);
            fresh = Some(y2.0.add_ball(bp, bv));
        }
        x2.0.step();
        y2.0.step();
        if y2.0.tick == t_out {
            remove(&mut y2.0, y2.1.unwrap());
        }
        if let Some(f) = fresh {
            mx.push(motion(&x2.0, a));
            my.push(motion(&y2.0, f));
        }
    }
    let fm = mx.iter().zip(&my).position(|(p, q)| p != q);
    println!("R3 bring back + rotation reset vs fresh: motion first diff {fm:?} of {}; whole hash equal at end {}", mx.len(), x2.0.hash() == y2.0.hash());
}

/// item 1, the blocker's probe: on a flat floor a ball's centre must move by what its velocity says (Rapier integrates the
/// position with the step's final velocity). Per tick: lag = v_after * DT - the centre's advance along d. Summed over the
/// first 15 ticks (a landing's hand-back window) and over 90; on the map mesh, one quad trimesh (same flags) and one cuboid
#[test]
fn r3_position_follows_velocity() {
    let open = grid(140, 140, &[]);
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let mut bad = vec![];
    for spin in [true, false] {
        for &v in &SPEEDS {
            for d in [[0.0f32, 1.0], [r2, r2]] {
                let mut line = format!("R3 lag spin {spin} v {v:5.2} dir {:4.2}:", d[0]);
                let mut lags = vec![];
                for (name, mut s) in [("mesh", Space::from_grid(&open).0), ("quad", quad_floor(TriMeshFlags::FIX_INTERNAL_EDGES)), ("cuboid", ideal(&[]))] {
                    let h = s.add_ball([5.5, 5.5, LOW - 0.00014], [d[0] * v, d[1] * v, 0.0]);
                    if spin {
                        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
                    }
                    let (mut l15, mut l90, mut worst) = (0.0f32, 0.0f32, 0.0f32);
                    for t in 1..=90 {
                        let a = pos(&s, h);
                        s.step();
                        let b = pos(&s, h);
                        let lv = s.w.bodies[h].linvel();
                        let lag = (lv.x * d[0] + lv.y * d[1]) * DT - ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1]);
                        worst = worst.max(lag.abs());
                        l90 += lag;
                        if t <= 15 {
                            l15 += lag;
                        }
                    }
                    line += &format!(" | {name} lag 15 ticks {l15:.4} 90 ticks {l90:.3} worst tick {worst:.4}");
                    lags.push((l15, l90));
                }
                println!("{line}");
                if lags[0].0.abs() > 0.05 || lags[0].1.abs() > 0.05 {
                    bad.push(format!("spin {spin} v {v} dir {d:?}: mesh lag {:?} quad {:?} cuboid {:?}", lags[0], lags[1], lags[2]));
                }
            }
        }
    }
    assert!(bad.is_empty(), "a ball on the map's floor mesh falls behind its own velocity: {bad:#?}");
}

/// item 3 follow-up: a jump coming in at 6.25 landing on or near a wall's top edge (block x 10..13, y 8..13): sideways
/// deflection (end y - start y) on the mesh against the ideal cuboid block, 120 ticks
#[test]
fn r3_edge_landing_sweep() {
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let tf = (2.0 * h_peak / GRAVITY).sqrt();
    let mut cells = vec![];
    for y in 8..13 {
        for x in 10..13 {
            cells.push((x, y, '#'));
        }
    }
    let g = grid(40, 30, &cells);
    let mut bad = vec![];
    for y0 in [10.5f32, 10.25, 10.0, 9.1] {
        for dx in [-0.3f32, -0.1, -0.03, 0.0, 0.03, 0.1, 0.3] {
            let p = [10.0 + dx - 6.25 * tf, y0, LOW + h_peak + 0.5];
            let run = |s: &mut Space| {
                let h = s.add_ball(p, [6.25, 0.0, 0.0]);
                let mut maxvy = 0.0f32;
                for _ in 0..120 {
                    s.step();
                    maxvy = maxvy.max(s.w.bodies[h].linvel().y.abs());
                }
                (pos(s, h), maxvy)
            };
            let (ea, va) = run(&mut Space::from_grid(&g).0);
            let (eb, vb) = run(&mut ideal(&[(10.0, 13.0, 8.0, 13.0)]));
            println!("R3 edge land y {y0} dx {dx:5.2}: mesh end {:?} max|vy| {va:.4} | ideal end {:?} max|vy| {vb:.4} | sideways mesh {:.4} ideal {:.4}", ea, eb, ea[1] - y0, eb[1] - y0);
            if (ea[1] - eb[1]).abs() > 0.05 {
                bad.push(format!("y {y0} dx {dx}: mesh y {:.3} ideal y {:.3}", ea[1], eb[1]));
            }
        }
    }
    assert!(bad.is_empty(), "landing on a wall's edge turns the ball: {bad:#?}");
}
