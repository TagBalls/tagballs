use super::*;

struct H;
impl Hooks for H {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        PS_ENABLE | PS_FRICTION | PS_RESTITUTION
    }
    fn precont(&mut self, _: i32, _: i32, _: i32, _: f32, _: f32, _: f32, _: f32) -> bool {
        true
    }
    fn ray(&mut self, _: i32, _: f32, _: f32, _: f32, _: f32, fr: f32) -> f32 {
        fr
    }
    fn query(&mut self, _: i32) -> bool {
        true
    }
}
fn hooks_on() {
    let h: &'static mut H = Box::leak(Box::new(H));
    set_hooks(h as *mut dyn Hooks);
}
fn ticks() -> u64 {
    tee(|t| t.diff_ticks)
}
fn cnt(f: usize) -> u64 {
    tee(|t| t.counts[f])
}
unsafe fn world(g: f32) -> i32 {
    hooks_on();
    super::tb_world_create(0.0, g, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0)
}
unsafe fn ball(w: i32, x: f32, y: f32) -> (i32, i32) {
    let b = super::tb_body_create(w, 2, x, y, 0.0, 0.0, 0.0, 1.0, 0);
    tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
    let s = super::tb_shape_circle(b, 0.0, 0.0, 0.5);
    (b, s)
}
unsafe fn ground(w: i32) {
    let b = super::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
    tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
    super::tb_shape_segment(b, -20.0, 0.0, 20.0, 0.0);
}
unsafe fn step(w: i32) {
    super::tb_world_step(w, 1.0 / 60.0, 4);
}
unsafe fn flagged(w: i32) -> bool {
    let t0 = ticks();
    step(w);
    ticks() > t0
}
/// B planted after both stepped, then the compare step2 runs: did it count?
unsafe fn flagged_now(w: i32) -> bool {
    let t0 = ticks();
    compare(w, wb(w), 9999);
    ticks() > t0
}
unsafe fn rd(h: i32) -> [f32; 6] {
    let mut o = [0.0f32; 6];
    real::tb_body_read(h, o.as_mut_ptr());
    o
}
unsafe fn clean(w: i32, n: usize) {
    for k in 0..n {
        assert!(!flagged(w), "control: no plant, step {k} flagged");
    }
}
/// B's vy one ulp up on body h
unsafe fn plant_vy(h: i32) {
    let r = rd(bb(h));
    real::tb_body_set_velocity(bb(h), r[3], f32::from_bits(r[4].to_bits() + 1));
}

/// invariant 9: one plant, one resync, then no difference in the next 10 steps
fn cascade(statics: usize) -> (u64, u64) {
    unsafe {
        let w = world(-10.0);
        for i in 0..statics {
            let b = super::tb_body_create(w, 0, -30.0 + 3.0 * i as f32, -1.0, 0.0, 0.0, 0.0, 1.0, 0);
            tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
            super::tb_shape_segment(b, -1.4, 0.0, 1.4, 0.0);
        }
        let (x, _) = ball(w, 0.0, 3.0);
        clean(w, 3);
        plant_vy(x);
        assert!(flagged_now(w), "plant seen");
        let (t0, f0) = (ticks(), cnt(F_RESYNC));
        for _ in 0..10 {
            step(w);
        }
        let out = (ticks() - t0, cnt(F_RESYNC) - f0);
        super::tb_world_destroy(w);
        out
    }
}
// plain tee only: plants with real:: on B's handle (B is Box2D); floor: fix_tests.rs floor_plant_resync_no_cascade
#[test]
fn p15_no_cascade_few_static() {
    for n in [1usize, 14, 15] {
        let (later, fails) = cascade(n);
        println!("TEST p15 {n} static shapes: differing steps in the 10 after the resync {later}, resync.failed {fails}");
        assert_eq!((later, fails), (0, 0), "{n} static shapes");
    }
}
// plain tee only: plants with real:: on B's handle (B is Box2D); floor: fix_tests.rs floor_plant_resync_no_cascade
#[test]
fn p15b_no_cascade_twenty_static() {
    let (later, fails) = cascade(20);
    println!("TEST p15b 20 static shapes: differing steps in the 10 after the resync {later}, resync.failed {fails}");
    assert_eq!((later, fails), (0, 0));
}

/// the mask walks every size; after a resync nothing but the class differs, in the 30 steps after it
// plain tee only: walks B's Box2D image mask (no image under tee-floor); floor: fix_tests.rs floor_plant_resync_no_cascade (sizes)
#[test]
fn p14_mask_walks_every_size() {
    unsafe {
        for n in [1usize, 7, 40, 150] {
            let w = world(-10.0);
            ground(w);
            let k = super::tb_body_create(w, 1, -5.0, 3.0, 0.0, 0.0, 0.0, 1.0, 0);
            tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
            super::tb_shape_capsule(k, -1.0, 0.0, 1.0, 0.0, 0.2);
            super::tb_body_set_velocity(k, 0.5, 0.0);
            let mut hs = Vec::new();
            for i in 0..n {
                hs.push(ball(w, (i % 20) as f32 * 1.1 - 10.0, 1.0 + (i / 20) as f32 * 1.1).0);
            }
            if n > 1 {
                super::tb_joint_revolute(hs[0], hs[1], 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0);
            }
            clean(w, 2);
            let um0 = tee(|t| t.unmasked);
            plant_vy(hs[n - 1]);
            assert!(flagged(w), "plant seen");
            let (t0, f0) = (ticks(), cnt(F_RESYNC));
            for _ in 0..30 {
                step(w);
            }
            let (um, later, fails) = tee(|t| (t.unmasked - um0, t.diff_ticks - t0, t.counts[F_RESYNC] - f0));
            let mut a = Vec::new();
            snap(w, &mut a);
            println!("TEST p14 n {n}: image {} bytes, mask {:?}, unmasked {um}, later differing steps {later}, resync.failed {fails}", a.len(), node_cap_offsets(&a));
            assert_eq!(node_cap_offsets(&a).map(|v| v.len()), Some(TREES), "mask walks, one word per tree");
            assert_eq!((um, later, fails), (0, 0, 0), "n {n}");
            super::tb_world_destroy(w);
        }
    }
}

/// every STATE byte (id pools' high-water marks and free lists, tree ends, proxy capacities and free lists, the pair
/// set's capacity and count, colour bitsets' block counts, all arrays) stays equal after a resync and after growth past it
/// (free lists in use, new bodies and pairs); only MEMORY spans may differ
// plain tee only: compares B's Box2D image bytes; floor: fix_tests.rs floor_resync_then_growth_no_cascade
#[test]
fn p16_bookkeeping_equal_after_resync() {
    unsafe {
        let w = world(-10.0);
        ground(w);
        let mut hs = Vec::new();
        for i in 0..60 {
            hs.push(ball(w, (i % 20) as f32 * 1.05 - 10.0, 0.6 + (i / 20) as f32 * 1.05).0);
        }
        for h in hs.drain(..20) {
            super::tb_body_destroy(h);
        }
        clean(w, 3);
        plant_vy(hs[5]);
        assert!(flagged_now(w), "plant seen");
        let m0: u64 = tee(|t| t.masked_steps.iter().sum());
        let (t0, f0) = (ticks(), cnt(F_RESYNC));
        for i in 0..40 {
            ball(w, (i % 20) as f32 * 1.05 - 10.0, 4.0 + (i / 20) as f32 * 1.05);
        }
        let mut differ = std::collections::BTreeMap::<&str, u32>::new();
        let (mut a, mut b) = (Vec::new(), Vec::new());
        for _ in 0..30 {
            step(w);
            snap(w, &mut a);
            snap(wb(w), &mut b);
            let (wa, wbw) = (snap_spans(&a).expect("A walks"), snap_spans(&b).expect("B walks"));
            assert_eq!(wa, wbw, "same spans at the same offsets");
            for x in wa {
                if a[x.off..x.off + x.len] != b[x.off..x.off + x.len] {
                    assert_eq!(x.class, Class::Memory, "a STATE span differs: {x:?}");
                    *differ.entry(x.name).or_default() += 1;
                }
            }
        }
        let m1: u64 = tee(|t| t.masked_steps.iter().sum());
        println!("TEST p16: MEMORY spans that differed (steps) {differ:?}, masked compares {}, later differing steps {}, resync.failed {}", m1 - m0, ticks() - t0, cnt(F_RESYNC) - f0);
        assert_eq!((ticks() - t0, cnt(F_RESYNC) - f0), (0, 0));
        super::tb_world_destroy(w);
    }
}

/// the two classes cover the image: spans in order from byte 0, each starting where the last ended, to the image's
/// exact end (no gap, no overlap); every MEMORY span is a field of the MEMORY table and every table field is met
/// (world.maxCapacity once, tree.nodeCapacity once per tree); returns (STATE bytes, MEMORY bytes)
fn cover_ok(s: &[u8], what: &str) -> (usize, usize) {
    let v = snap_spans(s).unwrap_or_else(|| panic!("{what}: the walk did not reach the end of a {}-byte image", s.len()));
    let mut o = 0;
    let (mut st, mut mem) = (0, 0);
    for x in &v {
        assert_eq!(x.off, o, "{what}: gap or overlap at {o}: {x:?}");
        assert!(x.len > 0, "{what}: empty span {x:?}");
        o += x.len;
        match x.class {
            Class::State => {
                st += x.len - x.memory_bytes();
                mem += x.memory_bytes();
                assert!(x.pad.is_empty() || PAD.iter().any(|p| p.0 == x.name), "{what}: padding not from PAD: {x:?}");
            }
            Class::Memory => {
                mem += x.len;
                assert!(MEMORY.iter().any(|m| m.name == x.name), "{what}: MEMORY span not in the table: {x:?}");
            }
        }
    }
    assert_eq!(o, s.len(), "{what}: cover ends at {o}, image {}", s.len());
    assert_eq!(st + mem, s.len(), "{what}: classes add up");
    let n = |name: &str| v.iter().filter(|x| x.class == Class::Memory && x.name == name).count();
    assert_eq!((n("world.maxCapacity"), n(NODE_CAP_MASK)), (1, TREES), "{what}: MEMORY fields met");
    assert_eq!(MEMORY.len(), 3, "{what}: a new MEMORY field needs its count here");
    assert!(MEMORY.iter().any(|m| m.name == PAD_NAME), "{what}: padding in the table");
    for p in PAD {
        assert!(v.iter().filter(|x| x.name == p.0).all(|x| x.pad == p.1), "{what}: {} carries its padding", p.0);
    }
    // (a byte-by-byte recount through class_of agrees with the spans' sums)
    let m2 = (0..s.len()).filter(|&i| class_of(&v, i) == Class::Memory).count();
    assert_eq!(m2, mem, "{what}: class_of agrees");
    assert_eq!(v.iter().find(|x| x.name == "world.maxCapacity").map(|x| (x.off, x.len)), Some((80, 24)), "{what}: maxCapacity at 80..104");
    (st, mem)
}

/// p28: every byte of the image is STATE or MEMORY, both worlds, for an empty world, one body, and 2,000 bodies after churn
// plain tee only: snapshots wb(w) through Box2D, a floor handle under tee-floor; no floor equivalent (no image)
#[test]
fn p28_classes_cover_the_image() {
    unsafe {
        let mut a = Vec::new();
        let check = |w: i32, what: &str, a: &mut Vec<u8>| {
            for (k, x) in [w, wb(w)].into_iter().enumerate() {
                snap(x, a);
                let (st, mem) = cover_ok(a, what);
                println!("TEST p28 {what} {}: image {} bytes, STATE {st}, MEMORY {mem}", ["A", "B"][k], a.len());
            }
        };
        let w = world(-10.0);
        check(w, "empty", &mut a);
        step(w);
        check(w, "empty, stepped", &mut a);
        super::tb_world_destroy(w);
        let w = world(-10.0);
        ball(w, 0.0, 2.0);
        check(w, "one body", &mut a);
        step(w);
        check(w, "one body, stepped", &mut a);
        super::tb_world_destroy(w);
        let w = world(-10.0);
        ground(w);
        let mut hs = Vec::new();
        for i in 0..2000 {
            hs.push(ball(w, (i % 50) as f32 * 1.1 - 27.0, 0.6 + (i / 50) as f32 * 1.1).0);
        }
        step(w);
        for round in 0..3 {
            for h in hs.drain(..300) {
                super::tb_body_destroy(h);
            }
            for i in 0..300 {
                hs.push(ball(w, (i % 50) as f32 * 1.1 - 27.0, 50.0 + round as f32 * 8.0 + (i / 50) as f32 * 1.1).0);
            }
            step(w);
        }
        assert_eq!(hs.len(), 2000);
        check(w, "2,000 bodies after churn", &mut a);
        super::tb_world_destroy(w);
    }
}

#[test]
fn p29_memory_high_water_after_resync() {
    unsafe {
        let w = world(0.0);
        let b = super::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
        tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
        super::tb_shape_segment(b, -40.0, 0.0, 40.0, 0.0);
        let mut hs = Vec::new();
        for i in 0..40 {
            hs.push(ball(w, i as f32 * 1.5 - 30.0, 0.5).0);
        }
        clean(w, 5);
        for (k, &h) in hs.iter().enumerate() {
            real::tb_body_set_transform(bb(h), (k % 6) as f32 * 0.6, 0.5 + (k / 6) as f32 * 0.6, 0.0);
        }
        assert!(flagged(w), "plant seen");
        let (t0, f0) = (ticks(), cnt(F_RESYNC));
        let m0 = tee(|t| t.masked_by_name.clone());
        for _ in 0..100 {
            step(w);
        }
        let m1 = tee(|t| t.masked_by_name.clone());
        println!("TEST p29: later differing steps {}, resync.failed {}, MEMORY by field before {m0:?} after {m1:?}", ticks() - t0, cnt(F_RESYNC) - f0);
        assert_eq!((ticks() - t0, cnt(F_RESYNC) - f0), (0, 0));
        assert!(m1.iter().any(|(n, c)| *n == "world.maxCapacity" && *c >= 100), "the high-water word differs and is skipped: {m1:?}");
        super::tb_world_destroy(w);
    }
}

/// a ray cast's answer from B is compared: control 0, then B's ball moved (B only) is seen at once as ray.point/fraction
// plain tee only: plants with real:: on B's handle; floor: ray casts not ported, fix_tests.rs floor_ray_and_query_counted_loudly
#[test]
fn p17_ray_answer_compared() {
    unsafe {
        let w = world(0.0);
        let (b, _) = ball(w, 0.0, 0.0);
        let f = |k: usize| cnt(k);
        let before: u64 = (F_RAY_HIT..=F_Q_ORDER).map(f).sum();
        super::tb_world_raycast(w, -5.0, 0.2, 10.0, 0.0, -1, -1);
        assert_eq!((F_RAY_HIT..=F_Q_ORDER).map(f).sum::<u64>(), before, "control: same worlds, same answer");
        let t0 = ticks();
        real::tb_body_set_transform(bb(b), 0.0, 0.01, 0.0);
        super::tb_world_raycast(w, -5.0, 0.2, 10.0, 0.0, -1, -1);
        let (p, fr) = (f(F_RAY_POINT), f(F_RAY_FR));
        println!("TEST p17: ray.point {p} ray.fraction {fr} differing calls {}", ticks() - t0);
        assert!(p > 0 && fr > 0 && ticks() == t0 + 1, "planted ray answer seen");
        super::tb_world_destroy(w);
    }
}

/// an overlap query's set from B is compared: control 0, then B's shape filtered out (B only) is seen as query.set
// plain tee only: plants with real:: on B's shape; floor: queries not ported, fix_tests.rs floor_ray_and_query_counted_loudly
#[test]
fn p18_query_answer_compared() {
    unsafe {
        let w = world(0.0);
        let (_, s1) = ball(w, 0.0, 0.0);
        ball(w, 2.0, 0.0);
        let q0 = cnt(F_Q_SET) + cnt(F_Q_ORDER);
        super::tb_world_query(w, -3.0, -3.0, 3.0, 3.0, -1, -1);
        assert_eq!(cnt(F_Q_SET) + cnt(F_Q_ORDER), q0, "control: same worlds, same set");
        let t0 = ticks();
        real::tb_shape_set_filter(sb(s1), 0, 0xffff, 0);
        super::tb_world_query(w, -3.0, -3.0, 3.0, 3.0, -1, -1);
        println!("TEST p18: query.set {} differing calls {}", cnt(F_Q_SET) - q0, ticks() - t0);
        assert!(cnt(F_Q_SET) > q0 && ticks() == t0 + 1, "planted query answer seen");
        super::tb_world_destroy(w);
    }
}

/// bytes off (tests only) can never read as a zero
// plain tee only: the Box2D byte compare switch; floor: tests.rs contact_free_scene_bit_identical asserts "not applicable (floor)"
#[test]
fn p19_bytes_off_is_no_zero() {
    unsafe {
        let w = world(-10.0);
        ground(w);
        ball(w, 0.0, 1.0);
        tee(|t| t.bytes_on = false);
        step(w);
        tee(|t| t.bytes_on = true);
        let s = tee_report();
        println!("TEST p19: {s}");
        assert!(s.contains("bytes compare off: NOT a zero") && !s.ends_with(" none"));
        super::tb_world_destroy(w);
    }
}
