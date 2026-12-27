//! handover-01 proofs (`cargo test -p tb-room --release --features space --lib engine:: -- --test-threads=1`)
use super::*;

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
    fn range(&mut self, lo: f32, hi: f32) -> f32 {
        lo + (hi - lo) * ((self.next() >> 40) as f32 / (1u64 << 24) as f32)
    }
}

const DT: f32 = 1.0 / 60.0;
const SUB: i32 = 4;
const DAMP: f32 = 1.0;
const R: f32 = 0.475;

/// a floor world as the room makes one (room.rs world create, flags 7, rigid damping 1), balls meeting each other
unsafe fn world(n: usize, at: impl Fn(usize) -> (f32, f32)) -> (i32, Vec<i32>) {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    let mut hs = vec![];
    for k in 0..n {
        let (x, y) = at(k);
        let h = tb2::tb_body_create(w, 2, x, y, 0.0, DAMP, 0.5, 1.0, 0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, 1, 0, 0);
        tb2::tb_shape_circle(h, 0.0, 0.0, R);
        hs.push(h);
    }
    (w, hs)
}

fn grid(w: usize, h: usize) -> Vec<Vec<char>> {
    vec![vec!['.'; w]; h]
}

/// the floor's keys for a floor ball: its velocity plus the change
fn push(h: i32, dvx: f32, dvy: f32) {
    if floor_enabled(h) {
        let s = read(h);
        unsafe { tb2::tb_body_set_velocity(h, s[3] + dvx, s[4] + dvy) };
    }
}

fn bits(hs: &[i32]) -> Vec<u32> {
    hs.iter().flat_map(|&h| read(h)).map(f32::to_bits).collect()
}

/// invariant 1: nobody leaves the floor: rule on (double jump on and off) reads the same bits every tick as rule off,
/// 12 balls meeting each other, 600 ticks of random keys
#[test]
fn flat_bits_rule_on_equal_rule_off() {
    for dj in [true, false] {
        unsafe {
            let at = |k: usize| (40.0 + (k % 4) as f32 * 1.2, 40.0 + (k / 4) as f32 * 1.2);
            let (wa, a) = world(12, at);
            let (wb, b) = world(12, at);
            let mut e = Engine::new(grid(80, 80), DAMP);
            e.double_jump = dj;
            e.set_rule(true);
            let mut r = Rng(0x1234_5678_9abc_def1);
            for t in 0..600 {
                let dv: Vec<(f32, f32)> = (0..12).map(|_| (r.range(-0.2, 0.2), r.range(-0.2, 0.2))).collect();
                for k in 0..12 {
                    push(a[k], dv[k].0, dv[k].1);
                    push(b[k], dv[k].0, dv[k].1);
                }
                tb2::tb_world_step(wa, DT, SUB);
                let ins: Vec<BallIn> = b.iter().map(|&h| BallIn { h, ..Default::default() }).collect();
                e.tick(&ins, || tb2::tb_world_step(wb, DT, SUB));
                e.check_owners(&ins);
                assert_eq!(bits(&a), bits(&b), "tick {t} dj {dj}");
            }
            assert_eq!(e.space_steps, 0, "the Space never steps with nobody in the air");
            tb2::tb_world_destroy(wa);
            tb2::tb_world_destroy(wb);
        }
    }
}

/// A1 and invariant 3: a jump copies the floor's post-step x, y, vx, vy, w as the same bits, z one radius, vz the jump
/// speed; zero airtime gives back the same bits
#[test]
fn jump_copies_bits_and_zero_airtime_is_identical() {
    unsafe {
        let (wa, a) = world(1, |_| (10.0, 10.0));
        let (wb, b) = world(1, |_| (10.0, 10.0));
        tb2::tb_body_set_velocity(a[0], 3.3, -1.7);
        tb2::tb_body_set_velocity(b[0], 3.3, -1.7);
        tb2::tb_body_set_angular_velocity(a[0], 2.1);
        tb2::tb_body_set_angular_velocity(b[0], 2.1);
        let mut e = Engine::new(grid(20, 20), DAMP);
        e.set_rule(true);
        tb2::tb_world_step(wa, DT, SUB);
        e.tick(&[BallIn { h: b[0], jump: true, fresh: true, ..Default::default() }], || tb2::tb_world_step(wb, DT, SUB));
        let s = read(a[0]);
        let air = e.airborne(b[0]).expect("in the air");
        let rb = &e.space.w.bodies[air.rb];
        let (t, v, w) = (rb.translation(), rb.linvel(), rb.angvel());
        assert_eq!([t.x, t.y, v.x, v.y, w.z].map(f32::to_bits), [s[0], s[1], s[3], s[4], s[5]].map(f32::to_bits));
        assert_eq!((t.z, v.z), (space::BALL_RADIUS, space::JUMP_SPEED));
        assert!(!floor_enabled(b[0]));
        // zero airtime: a second ball on each side, the other leaves and lands at once
        e.leave_and_land_now(a[0]);
        assert_eq!(read(a[0]).map(f32::to_bits), s.map(f32::to_bits));
        assert!(floor_enabled(a[0]));
        tb2::tb_world_destroy(wa);
        tb2::tb_world_destroy(wb);
    }
}

/// runs one ball with a key held: jumps on `press` ticks; returns per tick (airborne, jumps granted)
unsafe fn run(press: impl Fn(u64) -> bool, ticks: u64, dj: bool) -> (Engine, Vec<(bool, Vec<(i32, bool)>)>, i32, i32) {
    let (wb, b) = world(1, |_| (50.0, 50.0));
    let mut e = Engine::new(grid(100, 100), DAMP);
    e.double_jump = dj;
    e.set_rule(true);
    let mut out = vec![];
    let mut prev = false;
    for t in 0..ticks {
        let j = press(t);
        let ins = [BallIn { h: b[0], jump: j, fresh: j && !prev, dvx: 0.05, dvy: 0.0, hop: false }];
        prev = j;
        push(b[0], 0.05, 0.0);
        e.tick(&ins, || tb2::tb_world_step(wb, DT, SUB));
        e.check_owners(&ins);
        out.push((e.airborne(b[0]).is_some(), e.jumps.clone()));
    }
    (e, out, wb, b[0])
}

/// A2, invariants 9 and 10b: held for 600 ticks gives ground jumps only, a floor tick between flights; a fresh press
/// in the air gives exactly one air jump a flight; double jump off gives none
#[test]
fn double_jump_default_held_and_off() {
    unsafe {
        let (e, out, w, _) = run(|_| true, 600, true);
        let air_jumps = out.iter().flat_map(|o| o.1.iter()).filter(|j| j.1).count();
        let ground: Vec<usize> = out.iter().enumerate().filter(|o| o.1 .1.iter().any(|j| !j.1)).map(|o| o.0).collect();
        assert_eq!(air_jumps, 0, "held: no air jump");
        assert!(ground.len() >= 5, "held: ground jumps {}", ground.len());
        for g in &ground[1..] {
            assert!(!out[g - 1].0, "a floor tick before each ground jump");
        }
        println!("held 600 ticks: {} ground jumps, first at {:?}, flight {} ticks", ground.len(), ground.first(), ground[1] - ground[0]);
        drop(e);
        tb2::tb_world_destroy(w);
        // press at 0, release, press again at 10 and at 20 (still in the air), and once more at 30
        let taps = |t: u64| t < 3 || (10..12).contains(&t) || (20..22).contains(&t) || (30..32).contains(&t);
        for (dj, want) in [(true, 1), (false, 0)] {
            let (_, out, w, _) = run(taps, 60, dj);
            let n = out.iter().flat_map(|o| o.1.iter()).filter(|j| j.1).count();
            assert_eq!(n, want, "air jumps with double jump {dj}");
            assert!(out.iter().all(|o| o.1.len() <= 1), "never two jumps in one tick");
            tb2::tb_world_destroy(w);
        }
    }
}

/// A4's random jumps: case i's launch speed and held key (the same generator for every test)
fn a4_case(i: usize) -> (f32, f32, f32, f32) {
    let mut r = Rng(0xfeed_beef_1234_5678);
    let mut c = (0.0, 0.0, 0.0, 0.0);
    for _ in 0..=i {
        c = (r.range(-6.0, 6.0), r.range(-6.0, 6.0), r.range(-0.2, 0.2), r.range(-0.2, 0.2));
    }
    c
}

/// one A4 jump against its floor twin: (position gap, speed gap) at the landing; `share` scales the air ball's keys
/// (1.0 is the rule; the invariant 13 plant passes 0.5); `late` lands one tick late (plant)
unsafe fn a4_jump((vx, vy, dx, dy): (f32, f32, f32, f32), share: f32, plant: u8) -> (f32, f32) {
    let (wa, a) = world(1, |_| (50.0, 50.0));
    let (wb, b) = world(1, |_| (50.0, 50.0));
    for h in [a[0], b[0]] {
        tb2::tb_body_set_velocity(h, vx, vy);
    }
    let mut e = Engine::new(grid(100, 100), DAMP);
    e.set_rule(true);
    e.plant = plant;
    let trace = std::env::var("TB_A4_TRACE").is_ok();
    let mut out = None;
    for t in 0..200 {
        push(a[0], dx, dy);
        tb2::tb_world_step(wa, DT, SUB);
        push(b[0], dx, dy);
        let k = if e.airborne(b[0]).is_some() { share } else { 1.0 };
        e.tick(&[BallIn { h: b[0], jump: t == 0, fresh: t == 0, dvx: dx * k, dvy: dy * k, hop: false }], || tb2::tb_world_step(wb, DT, SUB));
        e.check_owners(&[BallIn { h: b[0], ..Default::default() }]);
        // (landed on the tick its bottom crossed the floor's top: never still flying under it over floor)
        if let Some(q) = e.airborne(b[0]) {
            let p = e.space.w.bodies[q.rb].translation();
            assert!(!(p.z - space::BALL_RADIUS < -space::LAND_TOL_Z && e.over_floor(p.x, p.y)), "a ball under the floor's top over floor at tick {t}");
        }
        if trace {
            let sa = read(a[0]);
            let (b6, bz) = match e.airborne(b[0]) { Some(q) => { let rb = &e.space.w.bodies[q.rb]; let (t, v) = (rb.translation(), rb.linvel()); ([t.x, t.y, 0.0, v.x, v.y, 0.0], t.z) } None => (read(b[0]), 0.0) };
            println!("t {t} floor {:.5} {:.5} v {:.5} {:.5} | air {:.5} {:.5} v {:.5} {:.5} z {bz:.4}", sa[0], sa[1], sa[3], sa[4], b6[0], b6[1], b6[3], b6[4]);
        }
        if e.lands.contains(&b[0]) {
            let (sa, sb) = (read(a[0]), read(b[0]));
            out = Some(((sa[0] - sb[0]).abs().max((sa[1] - sb[1]).abs()), (sa[3] - sb[3]).abs().max((sa[4] - sb[4]).abs())));
            break;
        }
    }
    tb2::tb_world_destroy(wa);
    tb2::tb_world_destroy(wb);
    out.expect("landed")
}

/// A4 and invariant 13: jumps with a key held land within 0.001 tiles and 0.01 tiles/s of a twin ball that held the
/// same key on the floor (air control 100 percent), 1,000 random jumps. TB_A4_ONLY=i runs case i alone (TB_A4_TRACE=1
/// prints it per tick)
#[test]
fn air_control_lands_near_floor_twin() {
    let only: Option<usize> = std::env::var("TB_A4_ONLY").ok().and_then(|v| v.parse().ok());
    let (mut worst_p, mut worst_v) = (0f32, 0f32);
    for i in (0..1000).filter(|&i| only.is_none_or(|o| o == i)) {
        let (p, v) = unsafe { a4_jump(a4_case(i), 1.0, 0) };
        if p > 0.001 {
            println!("far: case {i} {:?} position {p} speed {v}", a4_case(i));
        }
        worst_p = worst_p.max(p);
        worst_v = worst_v.max(v);
    }
    println!("A4 1000 jumps: worst position {worst_p} tiles, worst speed {worst_v} tiles/s");
    assert!(worst_p <= 0.001 && worst_v <= 0.01, "A4: position {worst_p}, speed {worst_v}");
}

/// A4's case 96 (launch (-5.106, -5.674), key (-0.177, -0.198); 12.4 tiles/s at landing): its bottom was 0.021 over the
/// floor one tick and 0.117 under it the next, and the Space's slab contact on that step held it back 0.126 tiles
/// (speeds still equal). Fixed: the flown ball never meets the slab; the engine lands it as it crosses the top.
#[test]
fn a4_case_96_slab_contact_on_touch_down() {
    let (p, v) = unsafe { a4_jump(a4_case(96), 1.0, 0) };
    assert!(p <= 0.001 && v <= 0.01, "case 96: position {p}, speed {v}");
}

/// planted faults, each must be caught: air control at 50 percent (invariant 13), the keys skipped on the first air
/// tick (the hand-over), landing one tick late, a ball stepped by both parts on the tick it leaves (invariant 2)
#[test]
fn a4_plants_are_caught() {
    let worst = |share: f32, plant: u8| (0..50).map(|i| unsafe { a4_jump(a4_case(i), share, plant) }.0).fold(0f32, f32::max);
    assert!(worst(0.5, 0) > 0.001, "50 percent air control must miss the twin");
    assert!(worst(1.0, 1) > 0.001, "a skipped key at the hand-over must miss the twin");
    for plant in [2u8, 3] {
        let caught = std::panic::catch_unwind(|| unsafe { a4_jump(a4_case(0), 1.0, plant) }).is_err();
        assert!(caught, "plant {plant} must be caught");
    }
}

/// A3: a ball rolling off the open end of the floor at 6.25 tiles/s with Right held hands over with the same bits and
/// falls; its keys apply once a tick across the hand-over
#[test]
fn edge_fall_hands_over_with_speed_kept() {
    unsafe {
        let (wb, b) = world(1, |_| (5.0, 2.5));
        let h = b[0];
        tb2::tb_body_set_velocity(h, 6.25, 0.0);
        let mut g = grid(10, 5);
        for row in &mut g {
            row.extend([' '; 10]);
        }
        let mut e = Engine::new(g, DAMP);
        e.set_rule(true);
        let dv = 0.05;
        let mut hand: Option<(u64, Leave)> = None;
        let mut speeds = vec![];
        for _ in 0..90 {
            let ins = [BallIn { h, jump: false, fresh: false, dvx: dv, dvy: 0.0, hop: false }];
            push(h, dv, 0.0);
            let mut post = [0f32; 6];
            e.tick(&ins, || {
                tb2::tb_world_step(wb, DT, SUB);
                post = read(h);
            });
            e.check_owners(&ins);
            assert_eq!(e.keys_applied, vec![(h, 1)]);
            if let Some(l) = e.leaves.first() {
                assert_eq!(l.why, Why::Edge);
                assert_eq!([l.x, l.y, l.vx, l.vy, l.w].map(f32::to_bits), [post[0], post[1], post[3], post[4], post[5]].map(f32::to_bits));
                hand = Some((e.tick, *l));
            }
            let s = match e.airborne(h) {
                Some(a) => {
                    let rb = &e.space.w.bodies[a.rb];
                    (rb.translation().x, rb.translation().z, rb.linvel().x, rb.linvel().z)
                }
                None => { let s = read(h); (s[0], space::BALL_RADIUS, s[3], 0.0) }
            };
            speeds.push((e.tick, s));
        }
        let (t, l) = hand.expect("handed over");
        let at = |k: u64| speeds.iter().find(|s| s.0 == k).unwrap().1;
        for k in t - 1..=t + 2 {
            println!("edge tick {k}{}: x {:.5} z {:.5} vx {:.5} vz {:.5}", if k == t { " (hand-over)" } else { "" }, at(k).0, at(k).1, at(k).2, at(k).3);
        }
        assert!(l.x >= 10.0);
        assert!((at(t + 1).2 - at(t).2).abs() <= dv + 0.01, "sideways speed kept");
        assert!(e.airborne(h).is_some() && !e.fell.is_empty() || speeds.last().unwrap().1 .1 < 0.0, "it falls");
        tb2::tb_world_destroy(wb);
    }
}

/// A5 and invariant 12: rule off at tick T mid-air: no jump granted from T+1, the ball lands, the Space stops stepping
#[test]
fn rule_off_mid_air_lands_and_space_stops() {
    unsafe {
        let (wb, b) = world(1, |_| (50.0, 50.0));
        let h = b[0];
        let mut e = Engine::new(grid(100, 100), DAMP);
        e.set_rule(true);
        let mut prev = false;
        for t in 0..300u64 {
            if t == 5 {
                e.set_rule(false);
            }
            let j = t == 0 || t % 3 == 0;
            let ins = [BallIn { h, jump: j, fresh: j && !prev, ..Default::default() }];
            prev = j;
            e.tick(&ins, || tb2::tb_world_step(wb, DT, SUB));
            e.check_owners(&ins);
            if t >= 5 {
                assert!(e.jumps.is_empty(), "no jump after the flip (tick {t})");
            }
        }
        assert!(e.air.is_empty() && floor_enabled(h), "landed");
        let n = e.space_steps;
        let ins = [BallIn { h, ..Default::default() }];
        for _ in 0..30 {
            e.tick(&ins, || tb2::tb_world_step(wb, DT, SUB));
        }
        assert_eq!(e.space_steps, n, "no Space step with nobody in the air");
        tb2::tb_world_destroy(wb);
    }
}

/// step 8's landing tolerances, each pinned from both sides by a landing just inside and just outside it: a bottom
/// 0.005 over the top at rest lands (fails if LAND_TOL_Z drops under 0.005), 0.05 over does not (fails if it grows past
/// 0.05); sinking at 0.04 lands at the top (fails if LAND_TOL_VZ drops under 0.04), rising at 0.1 does not (fails if it
/// grows past 0.1; 0.0 also fails the 0.04 row). The flight's own landings are made by the same function
#[test]
fn lands_at_each_tolerance_boundary() {
    let r = space::BALL_RADIUS;
    let rows: [(&str, f32, f32, bool); 5] = [
        ("bottom 0.005 over, at rest", r + 0.005, 0.0, true),
        ("bottom 0.05 over, at rest", r + 0.05, 0.0, false),
        ("at the top, rising 0.04", r, 0.04, true),
        ("at the top, rising 0.1", r, 0.1, false),
        ("at the top, falling 0.3", r, -0.3, true),
    ];
    for (name, z, vz, want) in rows {
        assert_eq!(lands(z, vz), want, "{name}: z {z} vz {vz} (LAND_TOL_Z {}, LAND_TOL_VZ {})", space::LAND_TOL_Z, space::LAND_TOL_VZ);
    }
}
