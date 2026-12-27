use super::*;

const LOW: f32 = BALL_RADIUS;
/// the speeds the game really gives a ball, tiles/s: top speed (base.rs PHYS_CLASSIC maxSpeed); boost 18.75 (room.rs
/// boosted) and 26.52 on a diagonal (CLASSIC_TUNE x sqrt 2); 6.25 + bomb 27.5 (explode_one); super boost + speed tile +
/// team tile 32.5 on a diagonal 45.96
const SPEEDS: [f32; 5] = [6.25, 18.75, 26.516504, 33.75, 45.961941];
/// the game's key accel and top speed (base.rs PHYS_CLASSIC)
const ACCEL: f32 = 3.75;
const V_MAX: f32 = 6.25;
/// path bar: a ball's end on the Space against the ideal's, tiles
const PATH: f32 = 0.05;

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

/// guards blocker 1: a rolling ball's centre moves by what its velocity says at every real speed (the round 3 mesh lagged
/// 1.27 tiles in 15 ticks at 18.75, 23.9 in 90 at 45.96). Per tick lag = v_after * DT - the centre's advance, summed
#[test]
fn position_follows_velocity() {
    let open = grid(140, 140, &[]);
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let mut bad = vec![];
    for spin in [true, false] {
        for &v in &SPEEDS {
            for d in [[0.0f32, 1.0], [r2, r2]] {
                let (mut s, _) = Space::from_grid(&open);
                let h = s.add_ball([5.5, 5.5, LOW - 0.00014], [d[0] * v, d[1] * v, 0.0]);
                if spin {
                    s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
                }
                let (mut l15, mut l90) = (0.0f32, 0.0f32);
                for t in 1..=90 {
                    let a = pos(&s, h);
                    s.step();
                    let b = pos(&s, h);
                    let lv = s.w.bodies[h].linvel();
                    let lag = (lv.x * d[0] + lv.y * d[1]) * DT - ((b[0] - a[0]) * d[0] + (b[1] - a[1]) * d[1]);
                    l90 += lag;
                    if t <= 15 {
                        l15 += lag;
                    }
                }
                println!("space-01 r4 lag spin {spin} v {v:5.2} dir {:4.2}: 15 ticks {l15:.4} 90 ticks {l90:.4}", d[0]);
                if l15.abs() > PATH || l90.abs() > PATH {
                    bad.push(format!("spin {spin} v {v} dir {d:?}: {l15} / {l90}"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "a ball falls behind its own velocity: {bad:#?}");
}

/// guards blocker 2: a ball coming in at 6.25 from a jump's peak at a wall block's side near its top edge is not turned
/// sideways (the round 3 mesh sent it up to 3.27 tiles off its line; the ideal 0)
#[test]
fn no_sideways_turn_at_a_wall_side() {
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let tf = (2.0 * h_peak / GRAVITY).sqrt();
    let cells: Vec<_> = (8..13).flat_map(|y| (10..13).map(move |x| (x, y, '#'))).collect();
    let g = grid(40, 30, &cells);
    let mut bad = vec![];
    for y0 in [10.5f32, 10.25, 10.0, 9.1] {
        for dx in [-0.3f32, -0.1, -0.03, 0.0, 0.03, 0.1, 0.3] {
            let p = [10.0 + dx - 6.25 * tf, y0, LOW + h_peak + 0.5];
            let run = |s: &mut Space| {
                let h = s.add_ball(p, [6.25, 0.0, 0.0]);
                for _ in 0..120 {
                    s.step();
                }
                pos(s, h)
            };
            let ea = run(&mut Space::from_grid(&g).0);
            let eb = run(&mut ideal(&[(10.0, 13.0, 8.0, 13.0)]));
            if (ea[1] - eb[1]).abs() > PATH {
                bad.push(format!("y {y0} dx {dx}: y {:.3} ideal {:.3}", ea[1], eb[1]));
            }
        }
    }
    assert!(bad.is_empty(), "meeting a wall's side turns the ball: {bad:#?}");
}

#[test]
fn seams_at_real_speeds() {
    const PRE: u32 = 150;
    const COAST: u32 = 90;
    fn drive(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, press: [f32; 2]) -> (Vec<f32>, f32, [f32; 3]) {
        let h = s.add_ball(p, [0.0, 0.0, 0.0]);
        let (mut z, mut vzm) = (vec![], 0.0f32);
        for t in 0..PRE + COAST {
            let b = &mut s.w.bodies[h];
            if t == PRE && v > V_MAX {
                let l = b.linvel();
                b.set_linvel(Vector::new(d[0] * v, d[1] * v, l.z), true);
            }
            let l = b.linvel();
            let k = if l.x * d[0] + l.y * d[1] < V_MAX { ACCEL } else { 0.0 };
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new((d[0] * k + press[0] * ACCEL) * m, (d[1] * k + press[1] * ACCEL) * m, 0.0), true);
            s.step();
            if t >= 10 {
                z.push(pos(s, h)[2]);
                vzm = vzm.max(s.w.bodies[h].linvel().z.abs());
            }
        }
        (z, vzm, pos(s, h))
    }
    let open = grid(100, 100, &[]);
    let foot = grid(100, 100, &(0..100).map(|y| (60usize, y, '#')).collect::<Vec<_>>());
    let gapg = grid(100, 100, &(0..100).flat_map(|y| [(59usize, y, '#'), (61usize, y, '#')]).collect::<Vec<_>>());
    let s10 = (10f32.to_radians().cos(), 10f32.to_radians().sin());
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let gap_w = vec![(59.0, 60.0, 0.0, 100.0), (61.0, 62.0, 0.0, 100.0)];
    let cases: Vec<(&str, &Vec<Vec<char>>, Vec<(f32, f32, f32, f32)>, [f32; 3], [f32; 2], [f32; 2])> = vec![
        ("across rows", &open, vec![], [50.5, 3.5, LOW], [0.0, 1.0], [0.0, 0.0]),
        ("along a row", &open, vec![], [3.5, 50.5, LOW], [1.0, 0.0], [0.0, 0.0]),
        ("diagonal (1,1)", &open, vec![], [4.0, 4.0, LOW], [r2, r2], [0.0, 0.0]),
        ("diagonal (1,-1)", &open, vec![], [4.0, 96.0, LOW], [r2, -r2], [0.0, 0.0]),
        ("10 deg", &open, vec![], [4.3, 4.6, LOW], [s10.0, s10.1], [0.0, 0.0]),
        ("wall foot pressed", &foot, vec![(60.0, 61.0, 0.0, 100.0)], [60.0 - LOW - 0.001, 3.5, LOW], [0.0, 1.0], [1.0, 0.0]),
        ("one-tile gap", &gapg, gap_w.clone(), [60.5, 3.5, LOW], [0.0, 1.0], [0.0, 0.0]),
        ("one-tile gap pressed", &gapg, gap_w, [60.5, 3.5, LOW], [0.0, 1.0], [1.0, 0.0]),
    ];
    let mut bad = vec![];
    for (name, g, walls, p, d, press) in &cases {
        for &v in &SPEEDS {
            let (za, vza, ea) = drive(&mut Space::from_grid(g).0, *p, *d, v, *press);
            let (zb, vzb, eb) = drive(&mut ideal(walls), *p, *d, v, *press);
            let diff = za.iter().zip(&zb).map(|(x, y)| (x - y).abs()).fold(0.0, f32::max);
            let apart = (ea[0] - eb[0]).hypot(ea[1] - eb[1]);
            println!("space-01 r4 seam {name:20} v {v:6.2}: height off the ideal {diff:.6}, max|vz| {vza:.4} (ideal {vzb:.4}), end apart {apart:.4}");
            if diff > LAND_TOL_Z || (vza > LAND_TOL_VZ && vzb <= LAND_TOL_VZ) || apart > PATH || ea[2] < 0.0 {
                bad.push(format!("{name} at {v}: off {diff:.5} vz {vza:.4} apart {apart:.4} end {ea:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// guards the swept support (soft CCD on balls, BALL_SOFT_CCD): a ball dropped at 13.4 (a ground jump then an air
/// jump off a wall top, the plan's highest), 30, 60, 90 or 120 tiles/s onto a floor tile's centre, a floor vertex, a
/// diagonal's open half (centre 0.495 from the slant: a place a ball can be) or a wall top's vertex never goes into the
/// level by more than 0.05 (it stops on it; round 4 let 120 through). Fails with BALL_SOFT_CCD 0
#[test]
fn hard_landings_do_not_go_through() {
    let g = grid(20, 20, &[(12, 5, '9'), (6, 9, '#'), (7, 9, '#'), (6, 10, '#'), (7, 10, '#')]);
    let mut through = vec![];
    for vz in [13.4f32, 30.0, 60.0, 90.0, 120.0, 150.0] {
        for (name, p, floor) in [("centre", [5.5f32, 5.5], 0.0), ("vertex", [5.0, 5.0], 0.0), ("diag open half", [12.15, 5.85], 0.0), ("wall top vertex", [7.0, 10.0], WALL_HEIGHT), ("wall top middle", [7.0, 9.5], WALL_HEIGHT)] {
            for k in 0..12 {
                let (mut s, _) = Space::from_grid(&g);
                let h = s.add_ball([p[0], p[1], 4.0 + k as f32 * vz * DT / 12.0], [0.0, 0.0, -vz]);
                let mut low = f32::MAX;
                for _ in 0..120 {
                    s.step();
                    low = low.min(pos(&s, h)[2]);
                }
                if low < floor + BALL_RADIUS - 0.05 {
                    through.push(format!("{name} {vz} k{k}: lowest {low}"));
                }
            }
        }
    }
    assert!(through.is_empty(), "{through:#?}");
}

/// guards UNDER (a ball more than UNDER below the floor is in a hole and falls on): a ball that fell into an empty
/// tile, its centre 0.3 to 1.2 below the floor, moving under the floor tile beside the hole at 1 to 18.75 tiles/s is
/// never pushed back up through the floor (no pop out of a hole). Fails with UNDER tripled
#[test]
fn fallen_ball_never_pops_up_through_the_floor() {
    let g = grid(20, 20, &[(10, 10, ' ')]);
    let mut bad = vec![];
    for z0 in [-0.3f32, -0.5, -0.8, -1.2] {
        for v in [1.0f32, 6.25, 18.75] {
            for d in [[1.0f32, 0.0], [0.0, -1.0], [-0.6, 0.8]] {
                let (mut s, _) = Space::from_grid(&g);
                let h = s.add_ball([10.5, 10.5, z0], [d[0] * v, d[1] * v, -1.0]);
                let mut high = f32::MIN;
                for _ in 0..60 {
                    s.step();
                    high = high.max(pos(&s, h)[2]);
                }
                if high > z0 + 0.01 {
                    bad.push(format!("z {z0} v {v} dir {d:?}: rose to {high}"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}


fn r5_glide(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, vz0: f32, spin: bool, press: [f32; 2], ticks: u32) -> Vec<[f32; 3]> {
    r5_glide_ccd(s, p, d, v, vz0, spin, press, ticks, true)
}
fn r5_glide_ccd(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, vz0: f32, spin: bool, press: [f32; 2], ticks: u32, ccd: bool) -> Vec<[f32; 3]> {
    let h = s.add_ball(p, [d[0] * v, d[1] * v, vz0]);
    if !ccd {
        s.w.bodies[h].set_soft_ccd_prediction(0.0);
    }
    if spin {
        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
    }
    (0..ticks)
        .map(|_| {
            let b = &mut s.w.bodies[h];
            let m = b.mass();
            b.reset_forces(true);
            b.add_force(Vector::new(press[0] * 37.5 * m, press[1] * 37.5 * m, 0.0), true);
            s.step();
            pos(s, h)
        })
        .collect()
}
fn r5_apart(a: &[[f32; 3]], b: &[[f32; 3]]) -> f32 {
    a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0, f32::max)
}
fn r5_ideal(plane_floor: bool, walls: &[(f32, f32, f32, f32)], prisms: &[[(f32, f32); 3]]) -> Space {
    r5_ideal_h(plane_floor, walls, prisms, WALL_HEIGHT)
}

/// r5_ideal with walls and prisms `top` high (round 10: SIDE_TOP, an ideal with no rim in reach above the top)
fn r5_ideal_h(plane_floor: bool, walls: &[(f32, f32, f32, f32)], prisms: &[[(f32, f32); 3]], top: f32) -> Space {
    let mut s = Space::empty();
    let floor = if plane_floor { ColliderBuilder::new(SharedShape::halfspace(Vector::Z)) } else { ColliderBuilder::cuboid(300.0, 300.0, 0.5).translation(Vector::new(50.0, 50.0, -0.5)) };
    s.w.colliders.insert(floor.friction(WALL_FRICTION).restitution(RESTITUTION));
    for &(x0, x1, y0, y1) in walls {
        let c = ColliderBuilder::cuboid((x1 - x0) * 0.5, (y1 - y0) * 0.5, top * 0.5).translation(Vector::new((x0 + x1) * 0.5, (y0 + y1) * 0.5, top * 0.5));
        s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    for t in prisms {
        let pts: Vec<Vector> = t.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, top)]).collect();
        s.w.colliders.insert(ColliderBuilder::convex_hull(&pts).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    s
}

#[test]
fn r5_paths_against_plane_floor_ideal() {
    use super::review4_probe::{grid as g4, rect};
    const SPEEDS: [f32; 5] = [6.25, 18.75, 26.516504, 33.75, 45.961941];
    let mut cells = vec![];
    let mut walls = vec![(10.0f32, 11.0f32, 5.0f32, 46.0f32)];
    for y in 5..46usize {
        let w = 46 - y;
        cells.extend(rect(10, 10 + w, y, y + 1, '#'));
        if w > 1 {
            walls.push((11.0, (10 + w) as f32, y as f32, y as f32 + 1.0));
        }
    }
    let seamed = g4(70, 60, &cells);
    let diag = g4(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let prism = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let low = BALL_RADIUS;
    let mut bad = vec![];
    for (name, g, wl, pr, d, nrm, dist) in [("seamed face", &seamed, &walls[..], &[][..], [0.0f32, 1.0], [-1.0f32, 0.0], 30.0f32), ("diagonal run", &diag, &[][..], &[prism][..], [r2, r2], [-r2, r2], 25.0)] {
        let p0 = if name == "seamed face" { [10.0 - low - 0.0005, 7.3] } else { [10.0 + r2 * 3.3 - r2 * (low + 0.0005), 5.0 + r2 * 3.3 + r2 * (low + 0.0005)] };
        for (mode, z0, vz0, spin) in [("rolling", low, 0.0f32, true), ("jump", low + 0.001, JUMP_SPEED, true), ("air, no spin", 0.9, 0.0, false)] {
            for press in [[-nrm[0], -nrm[1]], [0.0, 0.0]] {
                for &v in &SPEEDS {
                    let ticks = ((dist / v) / DT) as u32;
                    let p = [p0[0], p0[1], z0];
                    let a = r5_glide(&mut Space::from_grid(g).0, p, d, v, vz0, spin, press, ticks);
                    let b = r5_glide(&mut r5_ideal(false, wl, pr), p, d, v, vz0, spin, press, ticks);
                    let c = r5_glide(&mut r5_ideal(true, wl, pr), p, d, v, vz0, spin, press, ticks);
                    let (ab, ac) = (r5_apart(&a, &b), r5_apart(&a, &c));
                    let e = a[a.len() - 1];
                    println!("R5 path {name} {mode:12} press {} v {v:6.2}: vs probe ideal {ab:.4}, vs plane-floor ideal {ac:.4}, end {e:?}", press[0] != 0.0);
                    // round 8: an unpressed jump that comes down past a top edge it never reaches (diagonal run, 6.25: its
                    // side 0.0005 off the slant) is kicked by the ideal's soft-CCD speculative edge contact a tick before
                    // the Space's rim rule lets the edge be met (r6_trace_edge_landing, r8_diag_jump_reference_control);
                    // such a case passes only if the Space and the ideal are identical with soft CCD off on both.
                    // Allowed: diagonal run jump 6.25 (2.25 apart with soft CCD, 0.0000 without); forbidden: any case
                    // still apart without soft CCD, and every rolling, air or pressed case
                    let same_without_ccd = mode == "jump" && press[0] == 0.0 && ac > 0.05 && {
                        let an = r5_glide_ccd(&mut Space::from_grid(g).0, p, d, v, vz0, spin, press, ticks, false);
                        let cn = r5_glide_ccd(&mut r5_ideal(true, wl, pr), p, d, v, vz0, spin, press, ticks, false);
                        let n = r5_apart(&an, &cn);
                        println!("R5 path {name} {mode} press false v {v:6.2}: with soft CCD off on both {n:.6}");
                        n <= 0.0001
                    };
                    // round 10 (gravity 29.353, side pieces): the same unpressed jump at every speed passes the top's
                    // edge with its centre just above the top, 0.0005 clear of the face; the ideal's rim, reached by
                    // soft CCD, kicks it (tilted normal, impulse 0.26 at 6.25: r8_trace_diag_jump), the Space's side
                    // piece does not touch it. Allowed only if the Space equals the plane-floor ideal whose walls stand
                    // to SIDE_TOP (no rim in reach) within 0.05; forbidden: anything else apart
                    let same_without_rim = !same_without_ccd && mode == "jump" && press[0] == 0.0 && ac > 0.05 && {
                        let t = r5_glide(&mut r5_ideal_h(true, wl, pr, geometry::SIDE_TOP), p, d, v, vz0, spin, press, ticks);
                        let n = r5_apart(&a, &t);
                        println!("R5 path {name} {mode} press false v {v:6.2}: against the ideal with tall walls {n:.6}");
                        n <= 0.05
                    };
                    if ac > 0.05 && (mode != "jump" || press[0] == 0.0) && !same_without_ccd && !same_without_rim {
                        bad.push(format!("{name} {mode} pressed {} v {v}: {ac:.3}", press[0] != 0.0));
                    }
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}


/// cost (ignored: `--ignored air_cost`): microseconds a step for 8 balls kept in the air (jumped again on landing, 18.75
/// tiles/s sideways) on kick2-ctf-b (walls and diagonals), 600 steps, 5 runs, median
#[test]
#[ignore]
fn air_cost() {
    let m: serde_json::Value = serde_json::from_str(include_str!("../../maps/kick2-ctf-b.json")).unwrap();
    let g = grid_of(&m);
    let open: Vec<(usize, usize)> = (0..g.len()).flat_map(|y| (0..g[y].len()).map(move |x| (x, y))).filter(|&(x, y)| cell_of(g[y][x]) == Cell::Open).collect();
    let mut us = vec![];
    for _ in 0..5 {
        let (mut s, built) = Space::from_map(&m);
        let hs: Vec<RigidBodyHandle> = (0..8)
            .map(|i| {
                let (x, y) = open[(i * 7919 + 13) % open.len()];
                let a = i as f32 * 0.785;
                s.add_ball([x as f32 + 0.5, y as f32 + 0.5, 1.5], [18.75 * a.cos(), 18.75 * a.sin(), JUMP_SPEED])
            })
            .collect();
        let t0 = std::time::Instant::now();
        for _ in 0..600 {
            for &h in &hs {
                let b = &mut s.w.bodies[h];
                let (t, v) = (b.translation(), b.linvel());
                if t.z < BALL_RADIUS + 0.01 && v.z.abs() < 0.5 {
                    b.set_linvel(Vector::new(v.x, v.y, JUMP_SPEED), true);
                }
            }
            for h in s.step() {
                s.bring_back(h, [open[0].0 as f32 + 0.5, open[0].1 as f32 + 0.5, 1.5], [18.75, 0.0, JUMP_SPEED]);
            }
        }
        us.push(t0.elapsed().as_secs_f64() * 1e6 / 600.0);
        if us.len() == 1 {
            println!("R5 cost map kick2-ctf-b: {} colliders", built.colliders);
        }
    }
    let mut sorted = us.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("space-01 cost 8 airborne balls kick2-ctf-b: median {:.2} us/step, runs {:?}", sorted[2], us.iter().map(|u| format!("{u:.2}")).collect::<Vec<_>>());
}

#[test]
fn r5_first_tick_spin_control() {
    for v in [1.0f32, 6.25, 18.75, 45.96] {
        let mut row = String::new();
        for (name, mut s) in [("Space", Space::from_grid(&grid(70, 60, &[])).0), ("cuboid", r5_ideal(false, &[], &[])), ("plane", r5_ideal(true, &[], &[]))] {
            let h = s.add_ball([15.0, 20.5, BALL_RADIUS], [v, 0.0, 0.0]);
            s.w.bodies[h].set_angvel(Vector::new(0.0, v / BALL_RADIUS, 0.0), true);
            s.step();
            row += &format!(" {name} vz {:.4}", s.w.bodies[h].linvel().z);
        }
        println!("R5 first tick v {v}:{row}");
    }
}

#[test]
fn rim_ticks_side_stop_reach() {
    let (s, _) = Space::from_grid(&grid(8, 8, &[(4, 4, '#')]));
    let sup = s.support.as_ref().unwrap();
    let vz0 = -6.0f32;
    let vz = vz0 - GRAVITY * DT;
    for (ticks, d, want) in [(0.9f32, BALL_RADIUS + 0.2, true), (1.1, BALL_RADIUS + 0.2, false), (0.5, BALL_RADIUS - 0.05, false), (-0.1, BALL_RADIUS - 0.05, true)] {
        let z = WALL_HEIGHT + BALL_RADIUS + (-vz * DT * ticks);
        let got = sup.side_meets(d, -1.0, z, vz0);
        eprintln!("rim ticks {}: bottom under the top in {ticks} ticks, {d:.3} out: meets the side {got}", super::geometry::RIM_TICKS);
        assert_eq!(got, want, "bottom under the top in {ticks} ticks, {d} in front of the face: side met {want}");
    }
}
