//! space-01 proofs (run with `--features space`, release: `cargo test -p tb-room --release --features space --lib space::`)
use super::*;
use super::scene::{rethrow, scene};

/// three maps of the room's set (server-rs/maps): open, many walls, diagonal walls
use super::scene::OPEN;
const WALLED: &str = include_str!("../../maps/lmini-dungeon.json");
const DIAGONAL: &str = include_str!("../../maps/kick2-ctf-b.json");

fn map(s: &str) -> serde_json::Value {
    serde_json::from_str(s).unwrap()
}

fn g(w: usize, h: usize, cells: &[(usize, usize, char)]) -> Vec<Vec<char>> {
    let mut g = vec![vec!['.'; w]; h];
    for &(x, y, c) in cells {
        g[y][x] = c;
    }
    g
}

/// resting height of a game-size ball (BALL_RADIUS) dropped from z 2.5 at (x, y), after 240 ticks
fn drop_z(grid: &[Vec<char>], x: f32, y: f32) -> f32 {
    let (mut s, _) = Space::from_grid(grid);
    let h = s.add_ball([x, y, 2.5], [0.0, 0.0, 0.0]);
    for _ in 0..240 {
        s.step();
    }
    s.w.bodies[h].translation().z
}

const TOP: f32 = WALL_HEIGHT + BALL_RADIUS;
const LOW: f32 = BALL_RADIUS;

/// round 2 A/C: a 3x3 wall block is filled, its middle has a top (round 1 rested at 0.05 inside a hollow ring)
#[test]
fn shape_thick_wall_middle_rests_on_top() {
    let cells: Vec<_> = (5..8).flat_map(|y| (5..8).map(move |x| (x, y, '#'))).collect();
    let z = drop_z(&g(20, 20, &cells), 6.5, 6.5);
    println!("space-01 shape 3x3 middle: z {z:.5} (top {TOP})");
    assert!((z - TOP).abs() < 0.01, "3x3 block middle rests at {z}, want {TOP}");
}

/// each diagonal orientation: over the solid half a ball rests on top; over the free half it falls to the floor, at the
/// far corner and beside each leg's end (where round 1's leg boxes stuck out past the slant)
#[test]
fn shape_diagonal_halves_by_side() {
    for (d, (cx, cy)) in [('7', (0.0f32, 0.0f32)), ('9', (1.0, 0.0)), ('3', (1.0, 1.0)), ('1', (0.0, 1.0))] {
        let m = g(21, 21, &[(10, 10, d)]);
        let (sx, sy) = (if cx == 0.0 { 1.0 } else { -1.0 }, if cy == 0.0 { 1.0 } else { -1.0 });
        let at = |a: f32, b: f32| (10.0 + cx + sx * a, 10.0 + cy + sy * b);
        let (px, py) = at(0.2, 0.2);
        let solid = drop_z(&m, px, py);
        println!("space-01 shape diagonal '{d}': solid half ({px},{py}) z {solid:.5}");
        assert!((solid - TOP).abs() < 0.01, "'{d}' solid half rests at {solid}");
        for (a, b) in [(0.85, 0.85), (0.9, 0.2), (0.2, 0.9)] {
            let (fx, fy) = at(a, b);
            let free = drop_z(&m, fx, fy);
            println!("space-01 shape diagonal '{d}': free half ({fx},{fy}) z {free:.5}");
            assert!((free - LOW).abs() < 0.01, "'{d}' free half ({fx},{fy}) rests at {free}");
        }
    }
}

/// a ball on a wall top rolled along a path: (height range, max vertical speed from its height change a tick) after it settles (tick 30 on), and the end
/// position. `turn` gives a velocity to set when the ball passes a point (a player steering round a corner)
fn roll_top(grid: &[Vec<char>], p: [f32; 2], v: [f32; 2], turn: Option<([f32; 2], [f32; 2])>, ticks: u32) -> (f32, f32, [f32; 3]) {
    let (mut s, _) = Space::from_grid(grid);
    let h = s.add_ball([p[0], p[1], TOP], [v[0], v[1], 0.0]);
    let (mut lo, mut hi, mut vz) = (f32::MAX, f32::MIN, 0.0f32);
    let mut turned = false;
    for t in 0..ticks {
        if let (Some((at, nv)), false) = (turn, turned) {
            let q = s.w.bodies[h].translation();
            if (q.x - at[0]).abs() + (q.y - at[1]).abs() < 0.1 {
                // the new velocity and the spin of rolling that way (v = w x (0, 0, R)), the height and place kept
                let b = &mut s.w.bodies[h];
                let vz = b.linvel().z;
                b.set_linvel(Vector::new(nv[0], nv[1], vz), true);
                b.set_angvel(Vector::new(-nv[1] / BALL_RADIUS, nv[0] / BALL_RADIUS, 0.0), true);
                turned = true;
            }
        }
        let z0 = s.w.bodies[h].translation().z;
        s.step();
        if t >= 30 {
            // vertical speed as the ball moves: its height change over the tick (a rolling ball reads linvel.z g*DT/2 =
            // 0.1667 while its height holds, on the slab too: rolling_linvel_z_reading)
            let z = s.w.bodies[h].translation().z;
            lo = lo.min(z);
            hi = hi.max(z);
            vz = vz.max(((z - z0) / DT).abs());
        }
    }
    let q = s.w.bodies[h].translation();
    (hi - lo, vz, [q.x, q.y, q.z])
}

/// a ball rolled 20 tiles along a wall the map draws as tiles, along a T's bar across its stem and round an L's and a
/// T's corner: height within 0.001 tiles and vertical speed under 0.01 tiles/s (a turn: beyond the same turn on a flat
/// block)
#[test]
fn shape_wall_top_smooth_along_and_round_junctions() {
    let bar: Vec<_> = (5..40).map(|x| (x, 5, '#')).collect();
    let straight = g(50, 30, &bar);
    let mut t = bar.clone();
    t.extend((6..20).map(|y| (20, y, '#')));
    let tee = g(50, 30, &t);
    let mut l: Vec<_> = (5..21).map(|x| (x, 5, '#')).collect();
    l.extend((6..25).map(|y| (20, y, '#')));
    let ell = g(50, 30, &l);
    // 6 tiles/s for 200 ticks: 20 tiles
    let cases: [(&str, &Vec<Vec<char>>, [f32; 2], [f32; 2], Option<([f32; 2], [f32; 2])>, u32); 5] = [
        ("straight 20 tiles", &straight, [8.5, 5.5], [6.0, 0.0], None, 200),
        ("T bar across the stem", &tee, [8.5, 5.5], [6.0, 0.0], None, 200),
        ("T round the corner into the stem", &tee, [8.5, 5.5], [6.0, 0.0], Some(([20.5, 5.5], [0.0, 6.0])), 220),
        ("L round the corner", &ell, [8.5, 5.5], [6.0, 0.0], Some(([20.5, 5.5], [0.0, 6.0])), 220),
        ("L back the other way", &ell, [20.5, 22.5], [0.0, -6.0], Some(([20.5, 5.5], [-6.0, 0.0])), 220),
    ];
    // control for the turns: the same instant turn on a wide flat top (a 30 x 25 block, no junction near)
    let block: Vec<_> = (2..27).flat_map(|y| (5..35).map(move |x| (x, y, '#'))).collect();
    let flat = g(50, 30, &block);
    let (fr, fv, _) = roll_top(&flat, [8.5, 5.5], [6.0, 0.0], Some(([20.5, 5.5], [0.0, 6.0])), 220);
    println!("space-01 shape roll control: the same turn on a 30 x 25 block: height range {fr:.6} max |vz| {fv:.6}");
    let mut bad = vec![];
    for (name, m, p, v, turn, n) in cases {
        let (range, vz, end) = roll_top(m, p, v, turn, n);
        println!("space-01 shape roll {name}: height range {range:.6} max |vz| {vz:.6} end {end:?}");
        assert!((end[2] - TOP).abs() < 0.01, "{name}: left the top, end {end:?}");
        // a turn is checked against the same turn on the flat block (the turn itself moves the ball's height; box 1:
        // 0.00184 tiles and 0.021 tiles/s on the block and at the junctions alike), a straight roll against 0
        let (r0, v0) = if turn.is_some() { (fr, fv) } else { (0.0, 0.0) };
        if range - r0 > 0.001 || vz - v0 > 0.01 {
            bad.push(format!("{name}: range {range} |vz| {vz}"));
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// why the rolls measure vertical speed from the height change: a rolling ball reads linvel.z g*DT/2 while its height
/// holds, on the wall mesh and on the floor slab (a cuboid) alike; at rest it reads 0
#[test]
fn rolling_linvel_z_reading() {
    let read = |grid: Vec<Vec<char>>, p: [f32; 3]| {
        let (mut s, _) = Space::from_grid(&grid);
        let h = s.add_ball(p, [6.0, 0.0, 0.0]);
        let (mut vz, mut lo, mut hi) = (0f32, f32::MAX, f32::MIN);
        for t in 0..150 {
            s.step();
            if t >= 30 {
                let b = &s.w.bodies[h];
                vz = vz.max(b.linvel().z.abs());
                lo = lo.min(b.translation().z);
                hi = hi.max(b.translation().z);
            }
        }
        (vz, hi - lo)
    };
    let (sv, sr) = read(g(40, 10, &[]), [5.5, 5.5, LOW]);
    let (mv, mr) = read(g(40, 10, &(2..38).map(|x| (x, 5, '#')).collect::<Vec<_>>()), [5.5, 5.5, TOP]);
    println!("space-01 rolling at 6 tiles/s: slab max |linvel.z| {sv:.6} height range {sr:.7}; wall mesh max |linvel.z| {mv:.6} height range {mr:.7}; g*DT/2 {:.6}", GRAVITY * DT * 0.5);
    assert!(sr < 1e-5 && mr < 1e-5);
}

/// a ball rolled along the middle of a wall three tiles thick rides its top to the end, then falls to the floor
#[test]
fn shape_rolled_off_a_wall_end_falls() {
    let cells: Vec<_> = (4..7).flat_map(|y| (5..15).map(move |x| (x, y, '#'))).collect();
    let (mut s, _) = Space::from_grid(&g(30, 12, &cells));
    let h = s.add_ball([6.5, 5.5, TOP], [4.0, 0.0, 0.0]);
    let mut rode = 0f32;
    for _ in 0..300 {
        s.step();
        let q = s.w.bodies[h].translation();
        if (q.z - TOP).abs() < 0.01 {
            rode = rode.max(q.x);
        }
    }
    let end = s.w.bodies[h].translation();
    println!("space-01 shape roll off the end: on top up to x {rode:.4} (edge 15), end ({:.4}, {:.4}, {:.5})", end.x, end.y, end.z);
    assert!(rode > 14.5, "left the top at x {rode} before the edge");
    assert!(end.x > 15.0 && (end.z - LOW).abs() < 0.01, "end {end:?}");
}

/// drop points every half tile (offset 0.2, 0.35 from each tile's corner, so none lies on a slant) on three real maps; each ball is dropped alone (balls
/// do not touch each other: collision groups) and its rest checked against the map's own tile: wall high, floor low, a
/// diagonal by the side of its slant, an empty tile (' ') and the tiles just outside the map none: the ball falls through and is
/// reported out. Returns (points, disagreements)
fn grid_agreement(name: &str, src: &str) -> (usize, usize) {
    let m = map(src);
    let grid = grid_of(&m);
    let (mut s, built) = Space::from_map(&m);
    let mut pts = vec![];
    let (gh, gw) = (grid.len() as i32, grid.iter().map(|r| r.len()).max().unwrap_or(0) as i32);
    let mut tiles: Vec<(i32, i32, char)> = vec![];
    for y in -1..=gh {
        for x in -1..=gw {
            let c = if x < 0 || y < 0 { None } else { grid.get(y as usize).and_then(|r| r.get(x as usize)).copied() };
            tiles.push((x, y, c.unwrap_or(' ')));
        }
    }
    let (mut empties, mut lows) = (0, 0);
    for &(x, y, c) in &tiles {
        {
            for (fx, fy) in [(0.2f32, 0.35f32), (0.7, 0.35), (0.2, 0.85), (0.7, 0.85)] {
                // 0 floor, 1 wall top, 2 none (falls out)
                let want = match cell_of(c) {
                    Cell::Full => 1,
                    Cell::Open => 0,
                    Cell::Empty => 2,
                    // the solid triangle's side of the slant (no drop point lies on a slant: x + y and x - y are never 1 or 0)
                    Cell::Diag(d) => (match d {
                        '7' => fx + fy < 1.0,
                        '9' => fx > fy,
                        '3' => fx + fy > 1.0,
                        _ => fx < fy,
                    }) as u8,
                };
                empties += (want == 2) as usize;
                lows += (want == 0) as usize;
                let p = [x as f32 + fx, y as f32 + fy];
                let rb = s.w.bodies.insert(RigidBodyBuilder::dynamic().translation(Vector::new(p[0], p[1], 2.5)));
                let co = ColliderBuilder::ball(BALL_RADIUS).density(1.0).friction(FLOOR_FRICTION).restitution(RESTITUTION).collision_groups(InteractionGroups::new(Group::GROUP_2, Group::GROUP_1, InteractionTestMode::And));
                s.w.colliders.insert_with_parent(co, rb, &mut s.w.bodies);
                pts.push((rb, p, c, want));
            }
        }
    }
    for _ in 0..300 {
        s.step();
    }
    let mut bad = 0;
    for &(rb, p, c, want) in &pts {
        let z = s.w.bodies[rb].translation().z;
        let ok = match want {
            1 => (z - TOP).abs() < 0.02,
            0 => (z - LOW).abs() < 0.02,
            _ => s.out.contains(&rb) && z < -OUT_DEPTH,
        };
        if !ok {
            bad += 1;
            if bad <= 10 {
                println!("space-01 grid {name}: disagree at {p:?} tile {c:?} want {} got z {z:.4}", ["floor", "top", "none"][want as usize]);
            }
        }
    }
    println!("space-01 grid {name}: {} points ({lows} floor, {empties} none), {bad} disagree; {} wall tiles, {} diagonal, {} colliders, left out {:?}", pts.len(), built.wall_tiles, built.diag_tiles, built.colliders, built.left_out);
    (pts.len(), bad)
}

#[test]
fn shape_grid_agrees_with_three_maps() {
    let mut total = 0;
    for (name, src) in [("open", OPEN), ("walled", WALLED), ("diagonal", DIAGONAL)] {
        let (n, bad) = grid_agreement(name, src);
        assert!(n > 100, "{name}: {n} points");
        total += bad;
    }
    assert_eq!(total, 0, "drop points that disagree with the map's tiles");
}

/// B: parts the Space leaves out are counted, never dropped silently
#[test]
fn left_out_is_counted() {
    let mut m = g(20, 10, &[(3, 3, 'E'), (4, 3, 'E'), (5, 3, 'L'), (6, 6, 'g'), (7, 7, 'd')]);
    m[1][1] = '#';
    let (_, b) = Space::from_grid(&m);
    let kinds: Vec<_> = b.left_out.iter().map(|l| (l.kind.split(' ').next().unwrap(), l.count)).collect();
    assert_eq!(kinds, vec![("one-way", 3), ("gate", 1), ("button", 1)]);
    assert_eq!((b.wall_tiles, b.diag_tiles), (1, 0));
    let mut js = serde_json::json!({ "tiles": m.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>() });
    js["traps"] = serde_json::json!([{}, {}]);
    js["oneWay"] = serde_json::json!([{}]);
    let (_, b) = Space::from_map(&js);
    assert_eq!(b.left_out.len(), 5, "{:?}", b.left_out);
}

/// the static geometry is a pure function of the map: built twice, the same colliders in the same order (same hash)
#[test]
fn geometry_same_twice() {
    let m = grid_of(&map(DIAGONAL));
    let ((a, ba), (b, bb)) = (Space::from_grid(&m), Space::from_grid(&m));
    assert_eq!(ba, bb);
    assert_eq!(a.hash(), b.hash());
    assert_eq!(geometry::rects(&m, |c| c == Cell::Full), geometry::rects(&m, |c| c == Cell::Full));
}

mod blockers {
    use super::*;
    fn rest(g: &[Vec<char>], x: f32, y: f32) -> f32 {
        let (mut s, _) = Space::from_grid(g);
        let h = s.w.bodies.insert(RigidBodyBuilder::dynamic().translation(Vector::new(x, y, 2.5)));
        s.w.colliders.insert_with_parent(ColliderBuilder::ball(0.05).density(1.0), h, &mut s.w.bodies);
        for _ in 0..240 {
            s.step();
        }
        s.w.bodies[h].translation().z
    }
    #[test]
    fn b1_thick_wall_top_is_solid() {
        let cells: Vec<_> = (5..8).flat_map(|y| (5..8).map(move |x| (x, y, '#'))).collect();
        let z = rest(&g(20, 20, &cells), 6.5, 6.5);
        let control = rest(&g(20, 20, &(5..15).map(|x| (x, 5, '#')).collect::<Vec<_>>()), 8.5, 5.5);
        assert!((control - 1.05).abs() < 0.01, "control {control}");
        assert!((z - 1.05).abs() < 0.01, "3x3 block centre rests at z {z} (fell inside the wall), control {control}");
    }
    #[test]
    fn b2_diagonal_free_half_is_floor() {
        let d = g(20, 20, &[(10, 10, '7')]);
        let solid = rest(&d, 10.2, 10.2);
        let free = rest(&d, 10.9, 10.2);
        assert!((solid - 1.05).abs() < 0.01, "control: solid half {solid}");
        assert!(free < 0.1, "free half of a '7' at (10.9,10.2) rests at z {free}");
    }
    #[test]
    fn b3_no_seam_bump_on_a_wall_top() {
        let run = |spur: bool| {
            let mut cells: Vec<_> = (5..60).map(|x| (x, 5, '#')).collect();
            if spur {
                cells.extend((6..10).map(|y| (30, y, '#')));
            }
            let (mut s, _) = Space::from_grid(&g(70, 20, &cells));
            let h = s.add_ball([8.0, 5.5, 1.5], [6.0, 0.0, 0.0]);
            let (mut lo, mut hi) = (f32::MAX, f32::MIN);
            for t in 0..400 {
                s.step();
                if t > 60 {
                    let z = s.w.bodies[h].translation().z;
                    lo = lo.min(z);
                    hi = hi.max(z);
                }
            }
            hi - lo
        };
        let (plain, spur) = (run(false), run(true));
        assert!(plain < 0.001, "control plain wall height range {plain}");
        assert!(spur < 0.005, "height range {spur} tiles crossing the spur junction (plain wall {plain})");
    }
}

const TICKS: u64 = 10_000;

/// hashes of ticks 1..=TICKS (each after its step), and saves at the given ticks
fn run(mut s: Space, balls: &[RigidBodyHandle], save_at: &[u64]) -> (Vec<u64>, Vec<Snapshot>) {
    let (mut hs, mut saves) = (vec![], vec![]);
    while s.tick < TICKS {
        rethrow(&mut s, balls);
        s.step();
        hs.push(s.hash());
        if save_at.contains(&s.tick) {
            saves.push(s.save());
        }
    }
    (hs, saves)
}

#[test]
fn hash_10000_ticks_same_twice_and_across_save_restore() {
    let (s, balls) = scene();
    let h0 = s.hash();
    let (a, saves) = run(s, &balls, &[1000, 3000]);
    let (s2, _) = scene();
    assert_eq!(s2.hash(), h0);
    let (b, _) = run(s2, &balls, &[]);
    assert_eq!(a.len(), TICKS as usize);
    let first = a.iter().zip(&b).position(|(x, y)| x != y);
    assert_eq!(first, None, "two runs differ first at tick {:?}", first.map(|i| i + 1));
    for snap in &saves {
        let r = Space::restore(snap);
        let from = r.tick as usize;
        assert_eq!(r.hash(), a[from - 1], "restored hash at {from}");
        let (c, _) = run(r, &balls, &[]);
        let d = a[from..].iter().zip(&c).position(|(x, y)| x != y);
        assert_eq!(d, None, "restore at {from} differs first at tick {:?}", d.map(|i| i + 1 + from));
    }
    // the scene moved and settled: not all balls asleep the whole time, and the sequence is not constant
    assert!(a.windows(2).filter(|w| w[0] != w[1]).count() > 1000);
    let mut all = Fnv::new();
    for &h in &a {
        all.u64(h);
    }
    if let Ok(p) = std::env::var("SPACE_HASH_OUT") {
        std::fs::write(p, a.iter().enumerate().map(|(i, h)| format!("{} {:016x}\n", i + 1, h)).collect::<String>()).unwrap();
    }
    println!("space-01 hash: tick {TICKS} {:016x}, every tick {:016x}, tick 1000 {:016x}, tick 3000 {:016x}", a[TICKS as usize - 1], all.0, a[999], a[2999]);
}

#[test]
fn planted_fault_one_collider_moved_changes_the_hash() {
    let (s, balls) = scene();
    let (mut f, _) = scene();
    let h = f.walls[f.walls.len() / 2];
    let t = f.w.colliders[h].translation();
    f.w.colliders[h].set_translation(Vector::new(t.x + 0.001, t.y, t.z));
    assert_ne!(s.hash(), f.hash(), "tick 0");
    let (mut s, mut f) = (s, f);
    for _ in 0..600 {
        rethrow(&mut s, &balls);
        rethrow(&mut f, &balls);
        s.step();
        f.step();
        assert_ne!(s.hash(), f.hash(), "tick {}", s.tick);
    }
}

/// step cost (ignored: `--ignored space_step_cost`): microseconds a step, mean over 1,000 steps from a fresh Space,
/// 5 runs, median; empty open map and the 28-body scene
#[test]
#[ignore]
fn space_step_cost() {
    // (the scene's first 60 steps: every body awake and falling or thrown; 1,000 steps: most of it settled and asleep)
    for (name, bodies, n) in [("empty map", false, 1000), ("28-body scene, 1,000 steps", true, 1000), ("28-body scene, first 60 steps", true, 60)] {
        let mut us = vec![];
        for _ in 0..5 {
            let (mut s, balls) = if bodies { scene() } else { (Space::from_map(&map(OPEN)).0, vec![]) };
            let t0 = std::time::Instant::now();
            for _ in 0..n {
                rethrow(&mut s, &balls);
                s.step();
            }
            us.push(t0.elapsed().as_secs_f64() * 1e6 / n as f64);
        }
        let mut sorted = us.clone();
        sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!("space-01 cost {name}: median {:.2} us/step, runs {:?}", sorted[2], us.iter().map(|u| format!("{u:.2}")).collect::<Vec<_>>());
    }
}

/// Space build cost on the largest stored map by tile count (ignored: `--ignored space_build_cost`): milliseconds a
/// build, 5 runs, median; the mesh's size
#[test]
#[ignore]
fn space_build_cost_largest_map() {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/maps");
    let mut names: Vec<_> = std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().map_or(false, |x| x == "json")).collect();
    names.sort();
    let mut best: Option<(usize, std::path::PathBuf, serde_json::Value)> = None;
    for p in names {
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(&p).unwrap()) else { continue };
        let Some(rows) = v["tiles"].as_array() else { continue };
        let n: usize = rows.iter().map(|r| r.as_str().map_or(0, |s| s.chars().count())).sum();
        if best.as_ref().map_or(true, |b| n > b.0) {
            best = Some((n, p, v));
        }
    }
    let (n, p, v) = best.unwrap();
    let mut ms = vec![];
    let mut built = Built::default();
    for _ in 0..5 {
        let t0 = std::time::Instant::now();
        let (s, b) = Space::from_map(&v);
        ms.push(t0.elapsed().as_secs_f64() * 1e3);
        built = b;
        drop(s);
    }
    let mut sorted = ms.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap());
    println!("space-01 build {:?} ({n} tiles): median {:.2} ms, runs {:?}; {} wall tiles {} diagonal, {} colliders, {} floor tiles, left out {:?}", p.file_name().unwrap(), sorted[2], ms.iter().map(|m| format!("{m:.2}")).collect::<Vec<_>>(), built.wall_tiles, built.diag_tiles, built.colliders, built.floor_tiles, built.left_out);
}
