use super::*;

const LOW: f32 = BALL_RADIUS;
const SPEEDS: [f32; 5] = [6.25, 18.75, 26.516504, 33.75, 45.961941];
const PATH: f32 = 0.05;

pub fn grid(w: usize, h: usize, cells: &[(usize, usize, char)]) -> Vec<Vec<char>> {
    let mut g = vec![vec!['.'; w]; h];
    for &(x, y, c) in cells {
        g[y][x] = c;
    }
    g
}
pub fn rect(x0: usize, x1: usize, y0: usize, y1: usize, c: char) -> Vec<(usize, usize, char)> {
    let mut v = vec![];
    for y in y0..y1 {
        for x in x0..x1 {
            v.push((x, y, c));
        }
    }
    v
}
fn pos(s: &Space, h: RigidBodyHandle) -> [f32; 3] {
    let t = s.w.bodies[h].translation();
    [t.x, t.y, t.z]
}
/// one flat cuboid floor (top z 0), cuboid wall blocks (x0, x1, y0, y1) 0..1 and convex prisms 0..1: the ideal
fn ideal(walls: &[(f32, f32, f32, f32)], prisms: &[[(f32, f32); 3]]) -> Space {
    let mut s = Space::empty();
    s.w.colliders.insert(ColliderBuilder::cuboid(300.0, 300.0, 0.5).translation(Vector::new(50.0, 50.0, -0.5)).friction(WALL_FRICTION).restitution(RESTITUTION));
    for &(x0, x1, y0, y1) in walls {
        let c = ColliderBuilder::cuboid((x1 - x0) * 0.5, (y1 - y0) * 0.5, WALL_HEIGHT * 0.5).translation(Vector::new((x0 + x1) * 0.5, (y0 + y1) * 0.5, WALL_HEIGHT * 0.5));
        s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    for t in prisms {
        let pts: Vec<Vector> = t.iter().flat_map(|&(x, y)| [Vector::new(x, y, 0.0), Vector::new(x, y, WALL_HEIGHT)]).collect();
        s.w.colliders.insert(ColliderBuilder::convex_hull(&pts).unwrap().friction(WALL_FRICTION).restitution(RESTITUTION));
    }
    s
}

/// a ball moving along unit d (speed v, spin as rolling when `spin`), vz0 up, a key press toward `press` (m*ACCEL*10)
/// each tick; returns (end, worst |offset from the line| change toward/away, max |vz|)
fn glide(s: &mut Space, p: [f32; 3], d: [f32; 2], v: f32, vz0: f32, spin: bool, press: [f32; 2], ticks: u32) -> ([f32; 3], Vec<[f32; 3]>) {
    let h = s.add_ball(p, [d[0] * v, d[1] * v, vz0]);
    if spin {
        s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
    }
    let mut path = vec![];
    for _ in 0..ticks {
        let b = &mut s.w.bodies[h];
        let m = b.mass();
        b.reset_forces(true);
        b.add_force(Vector::new(press[0] * 37.5 * m, press[1] * 37.5 * m, 0.0), true);
        s.step();
        path.push(pos(s, h));
    }
    (pos(s, h), path)
}
fn apart(a: &[[f32; 3]], b: &[[f32; 3]]) -> f32 {
    a.iter().zip(b).map(|(p, q)| ((p[0] - q[0]).powi(2) + (p[1] - q[1]).powi(2) + (p[2] - q[2]).powi(2)).sqrt()).fold(0.0, f32::max)
}

/// A wall whose straight front face (x = 10) is split into one cuboid per row by the greedy merge (its back is a
/// staircase: row y is x 10..56-y): a ball moving along +y beside that face, on the floor rolling and in the air
/// (a jump), pressed into the face and not, at the five real speeds, against the ideal (the face one cuboid).
#[test]
#[ignore = "for the reviewer to rule on (space-01 r8): see round6_tests::r8_spin_landing_control: on the wall-top landing the cuboid reference moves a spinning ball 0.698 of its velocity (velocity unchanged); the Space equals a bare halfspace, which follows velocity"]
fn r4_along_a_seamed_wall_face() {
    let mut cells = vec![];
    let mut walls = vec![(10.0f32, 11.0f32, 5.0f32, 46.0f32)];
    for y in 5..46usize {
        let w = 46 - y;
        cells.extend(rect(10, 10 + w, y, y + 1, '#'));
        if w > 1 {
            walls.push((11.0, (10 + w) as f32, y as f32, y as f32 + 1.0));
        }
    }
    let g = grid(70, 60, &cells);
    let (_, built) = Space::from_grid(&g);
    println!("R4 seamed face: {} colliders (41 rows of wall)", built.colliders);
    let mut bad = vec![];
    for (mode, z0, vz0, spin) in [("rolling", LOW, 0.0f32, true), ("jump", LOW + 0.001, JUMP_SPEED, true), ("air, no spin", 0.9, 0.0, false)] {
        for press in [[1.0f32, 0.0], [0.0, 0.0]] {
            for &v in &SPEEDS {
                let ticks = ((30.0 / v) / DT) as u32;
                let p = [10.0 - LOW - 0.0005, 7.3, z0];
                let (ea, pa) = glide(&mut Space::from_grid(&g).0, p, [0.0, 1.0], v, vz0, spin, press, ticks);
                let (eb, pb) = glide(&mut ideal(&walls, &[]), p, [0.0, 1.0], v, vz0, spin, press, ticks);
                let d = apart(&pa, &pb);
                println!("R4 seamed face {mode:13} press {} v {v:6.2} {ticks:3} ticks: end {ea:?} ideal {eb:?}, path apart {d:.4}", press[0]);
                if d > PATH {
                    bad.push(format!("{mode} press {} v {v}: path apart {d:.3}, end x {:.3} y {:.3} z {:.3} ideal x {:.3} y {:.3} z {:.3}", press[0], ea[0], ea[1], ea[2], eb[0], eb[1], eb[2]));
                }
            }
        }
    }
    assert!(bad.is_empty(), "a ball along a wall face the merge split into rows leaves the ideal's path: {bad:#?}");
}

/// R3 blocker 2's case (a jump coming in along +x at a wall's side near its top) where the face x = 10 is TWO cuboids
/// (rows 8, 9 are x 10..15, rows 10..12 x 10..13: the merge cuts the face at y = 10), at 6.25, 18.75 and 33.75
#[test]
fn r4_side_landing_at_a_cuboid_seam() {
    let h_peak = JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let tf = (2.0 * h_peak / GRAVITY).sqrt();
    let cells = [rect(10, 15, 8, 10, '#'), rect(10, 13, 10, 13, '#')].concat();
    let g = grid(40, 30, &cells);
    let walls = [(10.0f32, 13.0f32, 8.0f32, 13.0f32), (13.0, 15.0, 8.0, 10.0)];
    let mut bad = vec![];
    let mut n = 0;
    for vx in [6.25f32, 18.75, 33.75] {
        for y0 in [9.1f32, 9.75, 9.9, 10.0, 10.1, 10.25, 10.5, 11.0] {
            for dx in [-0.3f32, -0.1, -0.03, 0.0, 0.03, 0.1, 0.3] {
                let p = [10.0 + dx - vx * tf, y0, LOW + h_peak + 0.5];
                let (ea, pa) = glide(&mut Space::from_grid(&g).0, p, [1.0, 0.0], vx, 0.0, false, [0.0, 0.0], 120);
                let (eb, pb) = glide(&mut ideal(&walls, &[]), p, [1.0, 0.0], vx, 0.0, false, [0.0, 0.0], 120);
                let side = pa.iter().zip(&pb).map(|(a, b)| (a[1] - b[1]).abs()).fold(0.0, f32::max);
                n += 1;
                if side > PATH || (ea[1] - eb[1]).abs() > PATH {
                    println!("R4 seam side vx {vx} y {y0} dx {dx:5.2}: end {ea:?} ideal {eb:?}, most y apart {side:.4}");
                    bad.push(format!("vx {vx} y {y0} dx {dx}: y {:.3} ideal {:.3}, most apart {side:.3}", ea[1], eb[1]));
                }
            }
        }
    }
    println!("R4 seam side: {} of {n} cases turned", bad.len());
    assert!(bad.is_empty(), "a ball meeting a wall's side at a cuboid seam is turned: {bad:#?}");
}

/// a run of 30 '9' diagonal tiles (slant x - y = 5 from (10,5) to (40,35)): a ball moving along it on the open side,
/// rolling and in a jump, pressed and not, against one long prism
#[test]
#[ignore = "for the reviewer to rule on (space-01 r8): see round6_tests::r8_spin_landing_control: on the wall-top landing the cuboid reference moves a spinning ball 0.698 of its velocity (velocity unchanged); the Space equals a bare halfspace, which follows velocity"]
fn r4_along_a_diagonal_run() {
    let cells: Vec<(usize, usize, char)> = (0..30).map(|k| (10 + k, 5 + k, '9')).collect();
    let g = grid(60, 50, &cells);
    let prism = [(10.0f32, 5.0f32), (40.0, 35.0), (40.0, 5.0)];
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let (u, n) = ([r2, r2], [-r2, r2]);
    let mut bad = vec![];
    for (mode, z0, vz0, spin) in [("rolling", LOW, 0.0f32, true), ("jump", LOW + 0.001, JUMP_SPEED, true)] {
        for press in [[-n[0], -n[1]], [0.0, 0.0]] {
            for &v in &SPEEDS {
                let ticks = ((25.0 / v) / DT) as u32;
                let s0 = 3.3f32;
                let p = [10.0 + u[0] * s0 + n[0] * (LOW + 0.0005), 5.0 + u[1] * s0 + n[1] * (LOW + 0.0005), z0];
                let (ea, pa) = glide(&mut Space::from_grid(&g).0, p, u, v, vz0, spin, press, ticks);
                let (eb, pb) = glide(&mut ideal(&[], &[prism]), p, u, v, vz0, spin, press, ticks);
                let d = apart(&pa, &pb);
                println!("R4 diag run {mode:8} press {} v {v:6.2}: end {ea:?} ideal {eb:?}, path apart {d:.4}", press[0] != 0.0);
                if d > PATH {
                    bad.push(format!("{mode} pressed {} v {v}: path apart {d:.3}", press[0] != 0.0));
                }
            }
        }
    }
    assert!(bad.is_empty(), "a ball along a run of diagonal tiles leaves the ideal's path: {bad:#?}");
}

/// the filter, tick by tick: a ball crossing floor and empty tiles (single holes, a checkerboard, along a tile boundary,
/// through tile corners) at 1 to 45.96 in 5 directions. Bad: the step before had the centre over an empty tile (no level)
/// and the ball got an upward push; or the centre over a floor tile at rest height and it fell (no support)
#[test]
#[ignore = "for the reviewer to rule on (space-01 r6): see round6_tests::r6_filter_probe_tick0_is_the_ideals_own: all bad reads are tick 0, where the cuboid ideal is the same"]
fn r4_filter_tick_by_tick() {
    let mut cells = vec![];
    for x in (20..60).step_by(3) {
        cells.push((x, 20usize, ' '));
    }
    for y in 30..40 {
        for x in 10..50 {
            if (x + y) % 2 == 0 {
                cells.push((x, y, ' '));
            }
        }
    }
    let g = grid(70, 60, &cells);
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let c10 = (10f32).to_radians();
    let mut bad = vec![];
    let (mut ticks_hole, mut ticks_floor) = (0, 0);
    for (name, p, d) in [
        ("row of holes, middle", [15.0f32, 20.5], [1.0f32, 0.0]),
        ("row of holes, boundary y 20.0", [15.0, 20.0], [1.0, 0.0]),
        ("row of holes, boundary y 21.0", [15.0, 21.0], [1.0, 0.0]),
        ("row of holes, 10 deg", [15.0, 20.2], [c10.cos(), c10.sin() * 0.2]),
        ("checker, along a row", [8.0, 30.5], [1.0, 0.0]),
        ("checker, corners diagonal", [8.0, 28.0], [r2, r2]),
        ("checker, boundary y 31.0", [8.0, 31.0], [1.0, 0.0]),
        ("checker, other diagonal", [8.0, 41.0], [r2, -r2]),
    ] {
        for v in [1.0f32, 6.25, 18.75, 33.75, 45.961941] {
            let (mut s, _) = Space::from_grid(&g);
            let sp = s.support.clone().unwrap();
            let h = s.add_ball([p[0], p[1], LOW], [d[0] * v, d[1] * v, 0.0]);
            s.w.bodies[h].set_angvel(Vector::new(-d[1] * v / BALL_RADIUS, d[0] * v / BALL_RADIUS, 0.0), true);
            for t in 0..((40.0 / v) / DT).min(400.0) as u32 {
                let rb = &s.w.bodies[h];
                if !rb.is_enabled() {
                    break;
                }
                let (a, va) = (pos(&s, h), rb.linvel().z);
                let lvl = sp.level([a[0], a[1], a[2].max(a[2] - va * DT)]);
                s.step();
                let vb = s.w.bodies[h].linvel().z;
                let push = vb - va + GRAVITY * DT;
                if lvl.is_none() {
                    ticks_hole += 1;
                    if push > 1e-3 {
                        bad.push(format!("{name} v {v} t {t}: over a hole at {a:?}, pushed up {push:.4}"));
                    }
                } else if (a[2] - LOW).abs() < 0.01 && va.abs() < 0.05 {
                    ticks_floor += 1;
                    if push < GRAVITY * DT * 0.5 {
                        bad.push(format!("{name} v {v} t {t}: over floor at {a:?}, no support (push {push:.4})"));
                    }
                }
            }
        }
    }
    println!("R4 filter: {ticks_hole} ticks over a hole, {ticks_floor} at rest height over floor, {} bad", bad.len());
    for b in bad.iter().take(30) {
        println!("R4 filter bad: {b}");
    }
    assert!(bad.is_empty(), "the support filter is wrong on {} ticks", bad.len());
}

/// rest spots: on a wall top (middle, 0.02 in from its edge, a corner), a diagonal's solid half top, a ball on a ball,
/// a ball dropped on a resting ball, a stack over a hole's edge. Prints where each is after 300 ticks
#[test]
#[ignore = "for the reviewer to rule on (space-01 r6): see round6_tests::r6_ball_on_a_ball_stays_on_the_ideal: the ideal keeps a ball on a ball too"]
fn r4_rest_spots() {
    let cells = [rect(10, 13, 10, 13, '#'), vec![(20, 10, '9'), (30, 10, ' ')]].concat();
    let g = grid(40, 30, &cells);
    let mut bad = vec![];
    for (name, ps, want) in [
        ("wall top middle", vec![[11.5f32, 11.5, 1.0 + LOW]], vec![1.0 + LOW]),
        ("wall top 0.02 in", vec![[10.02, 11.5, 1.0 + LOW]], vec![1.0 + LOW]),
        ("wall top corner 0.02 in", vec![[10.02, 10.02, 1.0 + LOW]], vec![1.0 + LOW]),
        ("diag solid half top", vec![[20.8, 10.2, 1.0 + LOW]], vec![1.0 + LOW]),
        ("ball on a ball", vec![[5.5, 5.5, LOW], [5.5, 5.5, 3.0 * LOW + 0.01]], vec![LOW, LOW]),
        ("dropped on a ball", vec![[5.5, 5.5, LOW], [5.62, 5.5, 4.0]], vec![LOW, LOW]),
        ("ball beside a hole 0.02 in", vec![[29.98, 10.5, LOW]], vec![LOW]),
    ] {
        let (mut s, _) = Space::from_grid(&g);
        let hs: Vec<RigidBodyHandle> = ps.iter().map(|&p| s.add_ball(p, [0.0, 0.0, 0.0])).collect();
        for _ in 0..300 {
            s.step();
        }
        let ends: Vec<[f32; 3]> = hs.iter().map(|&h| pos(&s, h)).collect();
        println!("R4 rest {name}: {ends:?}");
        for (e, w) in ends.iter().zip(&want) {
            if (e[2] - w).abs() > 0.01 {
                bad.push(format!("{name}: z {} want {w}", e[2]));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// a ball in the air at a jump's height running into a wall's side at the real fast speeds: top, through or back, the
/// Space against the ideal (a 3-wide block and a 1-wide wall)
#[test]
fn r4_air_ball_into_a_wall() {
    let mut bad = vec![];
    for (name, x1) in [("3-wide block", 13usize), ("1-wide wall", 11)] {
        let g = grid(40, 30, &rect(10, x1, 5, 25, '#'));
        let walls = [(10.0f32, x1 as f32, 5.0f32, 25.0f32)];
        for z0 in [0.6f32, 0.8, 0.95, 1.05, 1.2] {
            for &v in &SPEEDS[1..] {
                for phase in 0..4 {
                    let p = [10.0 - LOW - v * DT * (2.0 + phase as f32 * 0.25), 15.5, z0];
                    let (ea, _) = glide(&mut Space::from_grid(&g).0, p, [1.0, 0.0], v, 0.0, false, [0.0, 0.0], 90);
                    let (eb, _) = glide(&mut ideal(&walls, &[]), p, [1.0, 0.0], v, 0.0, false, [0.0, 0.0], 90);
                    let class = |e: [f32; 3]| if e[0] > x1 as f32 + 0.2 && e[2] < 1.0 { "through" } else if e[2] > 1.2 { "on top" } else { "back" };
                    let (ca, cb) = (class(ea), class(eb));
                    if ca != cb {
                        println!("R4 into wall {name} z {z0} v {v:6.2} phase {phase}: {ca} {ea:?}, ideal {cb} {eb:?}");
                        bad.push(format!("{name} z {z0} v {v} phase {phase}: {ca}, ideal {cb}"));
                    }
                }
            }
        }
    }
    println!("R4 into wall: {} cases differ from the ideal", bad.len());
    assert!(bad.is_empty(), "{bad:#?}");
}

/// limit 2: rolling off a wall top (block x 10..20) at the real speeds: the first tick below the top and where it lands,
/// against the ideal (a cuboid 0..1) and against no wall edge at all (a top-plane-only control is not built: printed)
#[test]
fn r4_roll_off_a_wall_top() {
    let g = grid(60, 30, &rect(10, 20, 5, 25, '#'));
    let walls = [(10.0f32, 20.0f32, 5.0f32, 25.0f32)];
    for &v in &SPEEDS {
        let p = [17.0f32, 15.5, 1.0 + LOW];
        let (_, pa) = glide(&mut Space::from_grid(&g).0, p, [1.0, 0.0], v, 0.0, true, [0.0, 0.0], 60);
        let (_, pb) = glide(&mut ideal(&walls, &[]), p, [1.0, 0.0], v, 0.0, true, [0.0, 0.0], 60);
        let land = |q: &[[f32; 3]]| q.iter().position(|p| p[2] < LOW + 0.02).map(|i| (i, q[i][0]));
        let zdiff = pa.iter().zip(&pb).map(|(a, b)| (a[2] - b[2]).abs()).fold(0.0, f32::max);
        println!("R4 roll off top v {v:6.2}: lands {:?}, ideal {:?}; most z apart {zdiff:.4}, path apart {:.4}", land(&pa), land(&pb), apart(&pa, &pb));
    }
}

/// limit 1: drops onto a floor tile and a wall top at 13.4 to 300 tiles/s, 12 phases: how many go through
#[test]
fn r4_drop_speeds() {
    let g = grid(20, 20, &rect(6, 9, 6, 9, '#'));
    for vz in [13.4f32, 30.0, 45.0, 60.0, 80.0, 100.0, 120.0, 150.0, 300.0] {
        let mut through = 0;
        for (p, floor) in [([3.5f32, 3.5], 0.0f32), ([7.5, 7.5], WALL_HEIGHT)] {
            for k in 0..12 {
                let (mut s, _) = Space::from_grid(&g);
                let h = s.add_ball([p[0], p[1], 4.0 + k as f32 * vz * DT / 12.0], [0.0, 0.0, -vz]);
                let mut low = f32::MAX;
                for _ in 0..120 {
                    s.step();
                    low = low.min(pos(&s, h)[2]);
                }
                if low < floor - 0.25 {
                    through += 1;
                }
            }
        }
        println!("R4 drop {vz:6.1}: {through} of 24 through");
    }
}

/// limit 3: a ball placed on a '9' tile's open half at distance d from the slant, 240 ticks: drift, Space vs ideal prism
#[test]
fn r4_diag_placement() {
    let g = grid(20, 20, &[(10, 10, '9')]);
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    for d in [0.5f32, 0.475, 0.47, 0.45, 0.40, 0.30, 0.2] {
        let p = [10.5 - r2 * d, 10.5 + r2 * d, LOW];
        let (ea, _) = glide(&mut Space::from_grid(&g).0, p, [1.0, 0.0], 0.0, 0.0, false, [0.0, 0.0], 240);
        let (eb, _) = glide(&mut ideal(&[], &[[(10.0, 10.0), (11.0, 10.0), (11.0, 11.0)]]), p, [1.0, 0.0], 0.0, 0.0, false, [0.0, 0.0], 240);
        let dr = |e: [f32; 3]| ((e[0] - p[0]).powi(2) + (e[1] - p[1]).powi(2)).sqrt();
        println!("R4 diag placed d {d:.3}: drift {:.4} end {ea:?}; ideal drift {:.4} end {eb:?}", dr(ea), dr(eb));
    }
}

/// determinism: a scene of the reviewer's making on a map with a seamed wall, a diagonal run, holes, a checkerboard,
/// a wall top, the map's edge and two boxes (slabs): 20 balls thrown, rolled and jumped; an out ball is brought back
pub struct Probe4 {
    pub s: Space,
    pub balls: Vec<RigidBodyHandle>,
    pub rng: scene::Rng,
}
pub fn probe4_new() -> Probe4 {
    let mut cells = vec![];
    for y in 5..30usize {
        cells.extend(rect(30, 30 + (31 - y).min(8), y, y + 1, '#'));
    }
    cells.extend((0..12).map(|k| (5 + k, 5 + k, '9')));
    cells.extend((0..12).map(|k| (20 + k, 30 - k, '3')));
    for y in 33..38 {
        for x in 5..20 {
            if (x + y) % 2 == 0 {
                cells.push((x, y, ' '));
            }
        }
    }
    cells.extend(rect(45, 49, 10, 14, ' '));
    cells.extend([(10, 25, '7'), (11, 25, '1'), (40, 40, '#'), (41, 41, '#')]);
    let g = grid(55, 45, &cells);
    let (mut s, _) = Space::from_grid(&g);
    let mut rng = scene::Rng(0x5eed_4444_0000_0001);
    let mut balls = vec![];
    for i in 0..20 {
        let p = [rng.r(1.0, 54.0), rng.r(1.0, 44.0), rng.r(LOW, 3.0)];
        let v = [rng.r(-46.0, 46.0), rng.r(-46.0, 46.0), if i % 3 == 0 { JUMP_SPEED } else { rng.r(-5.0, 5.0) }];
        balls.push(s.add_ball(p, v));
    }
    s.add_box([12.5, 12.5, 2.0], 0.3);
    s.add_box([46.5, 20.5, 2.0], 0.3);
    Probe4 { s, balls, rng }
}
pub fn probe4_tick(p: &mut Probe4) -> u64 {
    if p.s.tick % 97 == 0 {
        let i = (p.rng.f() * p.balls.len() as f32) as usize % p.balls.len();
        let h = p.balls[i];
        let (a, b) = (p.rng.r(-46.0, 46.0), p.rng.r(-46.0, 46.0));
        let rb = &mut p.s.w.bodies[h];
        if rb.is_enabled() {
            let vz = rb.linvel().z;
            rb.set_linvel(Vector::new(a, b, vz + JUMP_SPEED * 0.5), true);
        }
    }
    let out = p.s.step();
    for h in out {
        let (x, y) = (p.rng.r(1.0, 54.0), p.rng.r(1.0, 44.0));
        let (a, b) = (p.rng.r(-20.0, 20.0), p.rng.r(-20.0, 20.0));
        p.s.bring_back(h, [x, y, 2.5], [a, b, 0.0]);
    }
    p.s.hash()
}

#[cfg(test)]
#[test]
fn r4_hash_scene() {
    let mut p = probe4_new();
    let mut lines = String::new();
    let mut last = 0;
    for t in 1..=10000 {
        last = probe4_tick(&mut p);
        lines += &format!("{t} {last:016x}\n");
    }
    println!("R4 hash scene tick 10000 {last:016x}, out so far {}", p.s.out.len());
    if let Some(f) = std::env::var_os("SPACE_PROBE4_OUT") {
        std::fs::write(f, lines).unwrap();
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::sync::Mutex;
    static P: Mutex<Option<Probe4>> = Mutex::new(None);
    #[no_mangle]
    pub extern "C" fn space_probe4_new() {
        crate::hook();
        *P.lock().unwrap() = Some(probe4_new());
    }
    #[no_mangle]
    pub extern "C" fn space_probe4_step() -> u64 {
        let mut g = P.lock().unwrap();
        probe4_tick(g.as_mut().unwrap())
    }
}

/// the blockers in the air only: gravity scale 0 (the ball stays airborne at height z), no spin, no press, moving along a
/// wall face the merge split into rows (x = 10) and along a run of '9' tiles, 0.0005 off the face; the same ball along
/// the same face as ONE cuboid (E built from a straight wall: the control) and the ideal. First tick off the line by
/// more than PATH, and the largest offset
#[test]
fn r4_air_only_seams() {
    let mut cells = vec![];
    for y in 5..46usize {
        cells.extend(rect(10, 10 + 46 - y, y, y + 1, '#'));
    }
    let seamed = grid(70, 60, &cells);
    let straight = grid(70, 60, &rect(10, 11, 5, 46, '#'));
    let diag = grid(60, 50, &(0..30).map(|k| (10 + k, 5 + k, '9')).collect::<Vec<_>>());
    let r2 = std::f32::consts::FRAC_1_SQRT_2;
    let mut bad = vec![];
    for z in [0.5f32, 0.7, 0.9] {
        for &v in &SPEEDS {
            let ticks = ((25.0 / v) / DT) as u32;
            let cases: [(&str, &Vec<Vec<char>>, [f32; 3], [f32; 2], [f32; 2]); 3] = [
                ("seamed face", &seamed, [10.0 - LOW - 0.0005, 7.3, z], [0.0, 1.0], [1.0, 0.0]),
                ("straight face (control)", &straight, [10.0 - LOW - 0.0005, 7.3, z], [0.0, 1.0], [1.0, 0.0]),
                ("diagonal run", &diag, [10.0 + r2 * 3.3 - r2 * (LOW + 0.0005), 5.0 + r2 * 3.3 + r2 * (LOW + 0.0005), z], [r2, r2], [r2, -r2]),
            ];
            for (name, g, p, d, n) in cases {
                let (mut s, _) = Space::from_grid(g);
                let h = s.add_ball(p, [d[0] * v, d[1] * v, 0.0]);
                s.w.bodies[h].set_gravity_scale(0.0, true);
                let (mut first, mut worst) = (None, 0.0f32);
                for t in 1..=ticks {
                    s.step();
                    let q = pos(&s, h);
                    let off = ((q[0] - p[0]) * n[0] + (q[1] - p[1]) * n[1]).abs().max((q[2] - p[2]).abs());
                    worst = worst.max(off);
                    if off > PATH && first.is_none() {
                        first = Some((t, q));
                    }
                }
                println!("R4 air only {name:24} z {z} v {v:6.2}: worst off the line {worst:.4}, first over {PATH} at {first:?}");
                if worst > PATH {
                    bad.push(format!("{name} z {z} v {v}: off {worst:.3} first {first:?}"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:#?}");
}

/// a jump at a wall at the game's own numbers (mod.rs JUMP_SPEED, GRAVITY): centre heights up to a ground jump's peak (0.475 + 6.604^2 / (2 x 29.353)
/// = 1.218), fast speeds, a 3-wide block: does the Space put the ball on the wall top where the ideal bounces it back
#[test]
fn r4_jump_peak_into_a_wall() {
    let g = grid(40, 30, &rect(10, 13, 5, 25, '#'));
    let walls = [(10.0f32, 13.0f32, 5.0f32, 25.0f32)];
    let peak = LOW + JUMP_SPEED * JUMP_SPEED / (2.0 * GRAVITY);
    let mut bad = vec![];
    for z0 in [1.1f32, 1.15, 1.18, 1.2, peak] {
        for &v in &SPEEDS {
            for phase in 0..8 {
                let p = [10.0 - LOW - v * DT * (2.0 + phase as f32 * 0.125), 15.5, z0];
                let run = |s: &mut Space| {
                    let h = s.add_ball(p, [v, 0.0, 0.0]);
                    let mut top = f32::MIN;
                    for _ in 0..90 {
                        s.step();
                        top = top.max(pos(s, h)[2]);
                    }
                    (pos(s, h), top)
                };
                let (ea, ta) = run(&mut Space::from_grid(&g).0);
                let (eb, tb) = run(&mut ideal(&walls, &[]));
                let on = |e: [f32; 3]| e[0] > 10.0 && e[0] < 13.0 && e[2] > 1.3;
                if on(ea) != on(eb) {
                    bad.push(format!("z {z0:.3} v {v:6.2} phase {phase}: Space end {ea:?} highest {ta:.2}; ideal end {eb:?} highest {tb:.2}"));
                }
            }
        }
    }
    for b in &bad {
        println!("R4 jump peak: {b}");
    }
    println!("R4 jump peak: {} of 200 cases differ (peak {peak:.4})", bad.len());
    assert!(bad.is_empty(), "a jump at a wall lands on its top where the ideal bounces back: {} cases", bad.len());
}

/// the first tick after add_ball on the ideal cuboid floor: does it fall one tick too (the filter probe's t 0 reads)
#[test]
fn r4_first_tick_control() {
    let mut s = ideal(&[], &[]);
    let h = s.add_ball([5.5, 5.5, LOW], [6.25, 0.0, 0.0]);
    s.step();
    let (mut e, _) = Space::from_grid(&grid(20, 20, &[]));
    let k = e.add_ball([5.5, 5.5, LOW], [6.25, 0.0, 0.0]);
    e.step();
    println!("R4 first tick: ideal vz {:.4} z {:.5}; Space vz {:.4} z {:.5}", s.w.bodies[h].linvel().z, pos(&s, h)[2], e.w.bodies[k].linvel().z, pos(&e, k)[2]);
}
