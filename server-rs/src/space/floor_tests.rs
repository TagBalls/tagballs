//! round 3, kept on round 4's planes: the floor, and the world's bottom. Each test here
//! failed on the round 2 tip (a cuboid per row, a ring and nothing beyond it) except where a line says it is a control
use super::*;

const LOW: f32 = BALL_RADIUS;
const TOP: f32 = WALL_HEIGHT + BALL_RADIUS;
/// the game's top speed (constants.ts PHYS.maxSpeed) and the checked fast speed (BALL_TOP_SPEED)
const V_TOP: f32 = 6.25;
const V_BOOST: f32 = BALL_TOP_SPEED;
/// the game's key acceleration (constants.ts PHYS.accel); pressed into a wall at 10 times it
const ACCEL: f32 = 3.75;
/// height change allowed while rolling on the floor at the game's top speed, tiles (brief C)
const FLAT: f32 = 0.001;
const FLAT_FAST: f32 = 0.003;

fn g(w: usize, h: usize, cells: &[(usize, usize, char)]) -> Vec<Vec<char>> {
    let mut g = vec![vec!['.'; w]; h];
    for &(x, y, c) in cells {
        g[y][x] = c;
    }
    g
}
fn col(x: usize, y0: usize, y1: usize) -> Vec<(usize, usize, char)> {
    (y0..y1).map(|y| (x, y, '#')).collect()
}
fn pos(s: &Space, h: RigidBodyHandle) -> [f32; 3] {
    let t = s.w.bodies[h].translation();
    [t.x, t.y, t.z]
}
/// a ball rolling (spin matched to v on the surface below it)
fn rolling(s: &mut Space, p: [f32; 3], v: [f32; 2]) -> RigidBodyHandle {
    let h = s.add_ball(p, [v[0], v[1], 0.0]);
    s.w.bodies[h].set_angvel(Vector::new(-v[1] / BALL_RADIUS, v[0] / BALL_RADIUS, 0.0), true);
    h
}
/// ticks a rolling ball takes to settle into its contact (its spin sink, item E: 0.005 tiles at 6.25, 0.017 at 30)
const SETTLE: u32 = 20;
/// hold a ball's speed along the components of v that are not 0 (the game holds a ball's speed; a free ball slows, and
/// its sink, which follows its spin, drifts: 0.003 tiles over 20 tiles at 30 on one flat surface, before this round)
fn hold(s: &mut Space, h: RigidBodyHandle, v: [f32; 2]) {
    let b = &mut s.w.bodies[h];
    let l = b.linvel();
    let n = Vector::new(if v[0] != 0.0 { v[0] } else { l.x }, if v[1] != 0.0 { v[1] } else { l.y }, l.z);
    b.set_linvel(n, true);
}
/// roll `dist` tiles from p at v, held (pushed toward `press` at 10x the game's accel when given); height range after
/// SETTLE ticks, and the end
/// the ideal of a test's geometry with no internal edges at all: one cuboid floor and one cuboid per wall block
/// (x0, x1, y0, y1), the mesh's friction and restitution
fn ideal(walls: &[(f32, f32, f32, f32)]) -> Space {
    let mut s = Space::empty();
    let mut put = |c: ColliderBuilder| {
        s.w.colliders.insert(c.friction(WALL_FRICTION).restitution(RESTITUTION));
    };
    put(ColliderBuilder::cuboid(100.0, 100.0, 0.5).translation(Vector::new(0.0, 0.0, -0.5)));
    for &(x0, x1, y0, y1) in walls {
        put(ColliderBuilder::cuboid((x1 - x0) * 0.5, (y1 - y0) * 0.5, WALL_HEIGHT * 0.5).translation(Vector::new((x0 + x1) * 0.5, (y0 + y1) * 0.5, WALL_HEIGHT * 0.5)));
    }
    s
}
/// the roll on the mesh and on its ideal: (mesh height range, ideal height range, largest |z mesh - z ideal| over the
/// ticks after SETTLE, mesh end). The ideal is the control: a rolling ball's height drifts with its spin (item E), on
/// one cuboid too (0.0013 tiles over 20 tiles at 30), so what the floor's shape adds is the difference
fn vs_ideal(grid: &[Vec<char>], walls: &[(f32, f32, f32, f32)], p: [f32; 3], v: [f32; 2], dist: f32, press: [f32; 2]) -> (f32, f32, f32, [f32; 3]) {
    let (mut a, _) = Space::from_grid(grid);
    let (ra, ea, za) = roll_z(&mut a, p, v, dist, press);
    let (rb, _, zb) = roll_z(&mut ideal(walls), p, v, dist, press);
    let d = za.iter().zip(&zb).map(|(x, y)| (x - y).abs()).fold(0.0, f32::max);
    (ra, rb, d, ea)
}
fn roll_z(s: &mut Space, p: [f32; 3], v: [f32; 2], dist: f32, press: [f32; 2]) -> (f32, [f32; 3], Vec<f32>) {
    let h = rolling(s, p, v);
    let mut zs = vec![];
    let n = ((dist + SETTLE as f32 * DT * v[0].hypot(v[1])) / v[0].hypot(v[1]) / DT) as u32;
    let (mut lo, mut hi) = (f32::MAX, f32::MIN);
    for t in 0..n {
        let b = &mut s.w.bodies[h];
        let m = b.mass();
        b.reset_forces(true);
        b.add_force(Vector::new(press[0] * m, press[1] * m, 0.0), true);
        hold(s, h, v);
        s.step();
        if t >= SETTLE {
            let z = pos(s, h)[2];
            lo = lo.min(z);
            hi = hi.max(z);
            zs.push(z);
        }
    }
    (hi - lo, pos(s, h), zs)
}

/// C: across 20 rows (the round 2 slab's seams) and diagonally across the floor, at 6.25 and 30: the height range is
/// under FLAT at 6.25 and FLAT_FAST at 30 (the ideal, one cuboid, and the largest tick-by-tick difference from it printed)
#[test]
fn floor_flat_across_rows_and_diagonally() {
    let mut bad = vec![];
    for v in [V_TOP, V_BOOST] {
        let d = v * std::f32::consts::FRAC_1_SQRT_2;
        for (name, grid, p, vv, dist) in [
            ("across rows", g(20, 50, &[]), [10.5, 3.5, LOW], [0.0, v], 20.0),
            ("diagonal", g(50, 50, &[]), [3.5, 3.2, LOW], [d, d], 28.0),
            ("along a row", g(50, 20, &[]), [3.5, 10.5, LOW], [v, 0.0], 20.0),
        ] {
            let (r, ri, dz, e) = vs_ideal(&grid, &[], p, vv, dist, [0.0, 0.0]);
            println!("space-01 r3 floor {name} at {v}: range {r:.6} (ideal {ri:.6}), most off the ideal {dz:.6}, end {e:?}");
            if !(r < if v == V_TOP { FLAT } else { FLAT_FAST }) {
                bad.push(format!("{name} at {v}: range {r} off ideal {dz}"));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// C: pressed into the foot of a wall while rolling along it, and through a one-tile gap between two walls (free and
/// pressed into one side), the same bounds
#[test]
fn floor_flat_at_a_wall_foot_and_in_a_gap() {
    let mut bad = vec![];
    let foot = g(30, 50, &[col(10, 1, 49), col(11, 1, 49), col(12, 1, 49)].concat());
    let gap = g(30, 50, &[col(10, 1, 49), col(12, 1, 49)].concat());
    let foot_i = [(10.0, 13.0, 1.0, 49.0)];
    let gap_i = [(10.0, 11.0, 1.0, 49.0), (12.0, 13.0, 1.0, 49.0)];
    for v in [V_TOP, V_BOOST] {
        for (name, grid, walls, p, press) in [
            ("wall foot pressed", &foot, &foot_i[..], [10.0 - LOW, 3.5, LOW], [ACCEL * 10.0, 0.0]),
            ("gap", &gap, &gap_i[..], [11.5, 3.5, LOW], [0.0, 0.0]),
            ("gap pressed", &gap, &gap_i[..], [11.5, 3.5, LOW], [ACCEL * 10.0, 0.0]),
        ] {
            let (r, ri, dz, e) = vs_ideal(grid, walls, p, [0.0, v], 30.0, press);
            println!("space-01 r3 {name} at {v}: range {r:.6} (ideal {ri:.6}), most off the ideal {dz:.6}, end {e:?}");
            // the ideal itself reads 0.0062 at 30 against a cuboid wall (the spin sink): bound the excess over it
            if !(r < if v == V_TOP { FLAT } else { FLAT_FAST.max(ri + FLAT) }) || e[1] < 20.0 {
                bad.push(format!("{name} at {v}: range {r} off ideal {dz} end {e:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// the inside corner (a ball pressed into a 3-wide wall's foot, rolling along it): the height range the geometry adds
/// over the ideal's own stays under FLAT (guards: no bump where the wall's side meets the floor)
#[test]
fn floor_inside_corner() {
    let grid = g(30, 50, &[col(10, 1, 49), col(11, 1, 49), col(12, 1, 49)].concat());
    let p = [10.0 - LOW, 3.5, LOW];
    let mut bad = vec![];
    for v in [V_TOP, V_BOOST] {
        let (r, ri, d, e) = vs_ideal(&grid, &[(10.0, 13.0, 1.0, 49.0)], p, [0.0, v], 30.0, [ACCEL * 10.0, 0.0]);
        println!("space-01 inside corner at {v}: range {r:.6} (ideal {ri:.6}), most off the ideal {d:.6}, end {e:?}");
        if r - ri.max(0.0) > FLAT && r > FLAT {
            bad.push(format!("at {v}: range {r} ideal {ri}"));
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// C, B: rolled off the map's outer edge and off an edge into an empty tile inside the map: it falls, is reported out
/// at OUT_DEPTH in the tick it passes it, and its position stops changing
#[test]
fn rolled_off_falls_and_is_reported_out() {
    let mut inner = g(20, 20, &[]);
    for y in 8..12 {
        for x in 12..16 {
            inner[y][x] = ' ';
        }
    }
    for (name, grid, p) in [("outer edge", g(20, 20, &[]), [15.5f32, 10.0]), ("empty tile", inner, [6.5, 10.0])] {
        let (mut s, _) = Space::from_grid(&grid);
        let h = rolling(&mut s, [p[0], p[1], LOW], [V_TOP, 0.0]);
        let (mut at, mut zmin) = (None, f32::MAX);
        for _ in 0..300 {
            let out = s.step();
            if out.contains(&h) {
                assert!(at.is_none(), "{name}: reported twice");
                at = Some((s.tick, pos(&s, h)));
            }
            zmin = zmin.min(pos(&s, h)[2]);
        }
        let end = pos(&s, h);
        println!("space-01 r3 rolled off the {name}: out at {at:?}, end {end:?}, lowest {zmin}");
        let (_, p_out) = at.unwrap_or_else(|| panic!("{name}: never reported out, end {end:?}"));
        assert!(p_out[2] < -OUT_DEPTH && p_out[2] > -OUT_DEPTH - 1.0, "{name}: out at {p_out:?}");
        assert_eq!(end, p_out, "{name}: moved after out");
        assert_eq!(s.out, vec![h]);
        // the caller's rule brings it back: simulated again
        s.bring_back(h, [3.5, 3.5, LOW], [0.0, 0.0, 0.0]);
        for _ in 0..30 {
            s.step();
        }
        assert!((pos(&s, h)[2] - LOW).abs() < 0.01 && s.out.is_empty(), "{name}: back {:?}", pos(&s, h));
    }
}

/// B: several bodies out in one tick are reported in body order, the same on every run and after a save and restore
#[test]
fn out_report_order_is_deterministic() {
    let run = |restore_at: Option<u64>| {
        let (mut s, _) = Space::from_grid(&g(10, 10, &[]));
        let mut hs = vec![];
        for i in 0..6 {
            // off the map, dropped from the same height: all out in one tick
            hs.push(s.add_ball([20.0 + 2.0 * i as f32, 5.0, 1.0], [0.0, 0.0, 0.0]));
        }
        hs.push(s.add_ball([5.5, 5.5, LOW], [0.0, 0.0, 0.0]));
        let mut log = vec![];
        while s.tick < 120 {
            if Some(s.tick) == restore_at {
                s = Space::restore(&s.save());
            }
            let out = s.step();
            if !out.is_empty() {
                log.push((s.tick, out));
            }
        }
        (hs, log)
    };
    let (hs, a) = run(None);
    let (_, b) = run(Some(30));
    println!("space-01 r3 out reports: {:?}", a.iter().map(|(t, o)| (t, o.len())).collect::<Vec<_>>());
    assert_eq!(a, b);
    assert_eq!(a.len(), 1);
    assert_eq!(a[0].1, hs[..6].to_vec());
}

mod blockers {
    use super::*;
    fn slab_roll(dir_y: bool, v: f32) -> (f32, f32, [f32; 3]) {
        let (mut s, _) = Space::from_grid(&if dir_y { g(40, 70, &[]) } else { g(70, 40, &[]) });
        let p = if dir_y { [20.5, 5.5, LOW] } else { [5.5, 20.5, LOW] };
        let h = rolling(&mut s, p, if dir_y { [0.0, v] } else { [v, 0.0] });
        let n = (45.0 / v / DT) as u32 + SETTLE;
        let (mut lo, mut hi, mut vz, mut at) = (f32::MAX, f32::MIN, 0.0f32, [0.0; 3]);
        for t in 0..n {
            let z0 = pos(&s, h)[2];
            hold(&mut s, h, if dir_y { [0.0, v] } else { [v, 0.0] });
            s.step();
            let q = pos(&s, h);
            if t >= SETTLE {
                lo = lo.min(q[2]);
                hi = hi.max(q[2]);
                if ((q[2] - z0) / DT).abs() > vz {
                    vz = ((q[2] - z0) / DT).abs();
                    at = q;
                }
            }
        }
        (hi - lo, vz, at)
    }
    #[test]
    fn b4_slab_no_bump_rolling_across_rows() {
        let mut bad = vec![];
        for v in [V_TOP, V_BOOST] {
            let (cr, cv, _) = slab_roll(false, v);
            let (r, vz, at) = slab_roll(true, v);
            println!("R2 B4 at {v}: along a row range {cr:.6} max|dz/dt| {cv:.4}; across rows range {r:.6} max|dz/dt| {vz:.4} worst at {at:?}");
            if cr > 0.002 || r > 0.002 {
                bad.push(format!("at {v}: across rows {r:.4} (along {cr:.6})"));
            }
        }
        assert!(bad.is_empty(), "slab seam bumps: {bad:?}");
    }
    #[test]
    fn b5_ball_leaving_the_world_is_reported_out() {
        let mut bad = vec![];
        let (mut s, _) = Space::from_grid(&g(20, 20, &[]));
        let a = s.add_ball([1.5, 10.5, LOW], [-V_TOP, 0.0, JUMP_SPEED]);
        let (mut s2, _) = Space::from_grid(&g(40, 20, &(5..35).flat_map(|x| (8..11).map(move |y| (x, y, '#'))).collect::<Vec<_>>()));
        let b = rolling(&mut s2, [7.0, 9.5, TOP], [-V_BOOST, 0.0]);
        for (n, s, h) in [("jump", &mut s, a), ("roll-off", &mut s2, b)] {
            let mut seen = false;
            for _ in 0..180 {
                seen |= s.step().contains(&h);
            }
            let p = pos(s, h);
            println!("R2 B5 {n}: out {seen}, end {p:?}");
            if !seen || p[2] < -OUT_DEPTH - 1.0 {
                bad.push(format!("{n}: out {seen} end {p:?}"));
            }
        }
        assert!(bad.is_empty(), "{bad:?}");
    }
}

#[test]
fn spin_sink_on_the_mesh_floor() {
    for v in [0.0f32, V_TOP, V_BOOST] {
        let (mut s, _) = Space::from_grid(&g(200, 10, &[]));
        let h = rolling(&mut s, [3.5, 5.5, LOW], [v, 0.0]);
        for _ in 0..30 {
            s.step();
        }
        let z = pos(&s, h)[2];
        println!("space-01 r3 spin sink on the mesh floor at {v}: z {z:.5} sink {:.5}", LOW - z);
    }
}
