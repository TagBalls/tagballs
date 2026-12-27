
use crate::tb2;

const SKIN: f32 = crate::world::SKIN as f32;

fn num(rep: &str, key: &str) -> u64 {
    rep.split(key).nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(u64::MAX)
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "{what}: a difference by step {step}: {}", tb2::tee_report());
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
/// the room's world: gravity, sleep on, its flags (planck's damping inside the step)
unsafe fn world(gx: f32, gy: f32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gx, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
/// a box room 0..wd x 0..ht of four static boxes (classic tiles)
unsafe fn room(w: i32, wd: f32, ht: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
    for (hx, hy, cx, cy) in [(wd / 2.0 + 1.0, 0.5, wd / 2.0, -0.5), (wd / 2.0 + 1.0, 0.5, wd / 2.0, ht + 0.5), (0.5, ht / 2.0, -0.5, ht / 2.0), (0.5, ht / 2.0, wd + 0.5, ht / 2.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
/// a classic ball: fixed rotation, the room's damping, a set mass, pre-solve on (shape flags 2: the room's listeners)
unsafe fn ball(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.5, 0.0, 1.0, 4);
    tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 18);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.475) >= 0);
    tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
    h
}

thread_local! {
    /// the stand in's calls on this thread so far (its overrides depend on it: a later call writes other values)
    static GATE_CALLS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}
struct Gate;
impl tb2::Hooks for Gate {
    fn presolve(&mut self, _w: i32, a: i32, b: i32) -> i32 {
        let s = tb2::scratch();
        let n = GATE_CALLS.with(|c| {
            c.set(c.get().wrapping_add(1));
            c.get()
        });
        let x = s[5].to_bits() ^ s[3].to_bits() ^ (a as u32).wrapping_mul(0x9e37_79b9) ^ (b as u32).wrapping_mul(7) ^ n.wrapping_mul(0x85eb_ca6b);
        let k = x % 3;
        s[12] = k as f32;
        match k {
            1 => {
                s[9] = 0.01 + (x / 5 % 13) as f32 * 0.07;
                tb2::PS_ENABLE | tb2::PS_FRICTION
            }
            2 => {
                s[10] = (x / 5 % 11) as f32 * 0.09;
                tb2::PS_ENABLE | tb2::PS_RESTITUTION
            }
            _ => tb2::PS_ENABLE,
        }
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
fn gate() {
    tb2::set_hooks(Box::leak(Box::new(Gate)) as *mut Gate as *mut dyn tb2::Hooks);
}

// ------------------------------------------------------------------ item 2: handle counts

/// the floor's own counts follow tb2.c's tables (live, length, capacity 256 doubled, the per-body capacity) on this
/// thread's floor; and the tee compares A's and B's 11 numbers at each call when this thread made every world of the
/// process (run alone: `cargo test ... floor::m4_tests::counts -- --exact`), else counts the call as shared
#[test]
fn counts_from_the_floors_tables_compared() {
    let fc = || {
        let mut o = [0i32; 11];
        unsafe { crate::floor::tb_counts(o.as_mut_ptr()) };
        o
    };
    gate();
    unsafe {
        assert_eq!(fc(), [0; 11]);
        let w = world(0.0, -10.0);
        let _ = room(w, 8.0, 6.0);
        let hs: Vec<i32> = (0..3).map(|k| ball(w, 1.0 + k as f32 * 1.2, 2.0)).collect();
        // 1 world; bodies 4 (room + 3 balls); shapes 4 boxes + 3 circles
        assert_eq!(fc(), [1, 4, 4, 256, 7, 7, 256, 0, 0, 0, 256]);
        let j = tb2::tb_joint_revolute(hs[0], hs[1], 0.6, 0.0, -0.6, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0);
        assert!(j >= 0);
        for step in 0..30 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            no_diff("counts", step);
        }
        assert!(tb2::destroy_body(w, hs[2]));
        assert_eq!(fc(), [1, 3, 4, 256, 6, 7, 256, 1, 1, 256, 256]);
        // past 256 bodies: both capacities double, the freed handle is taken first
        let more: Vec<i32> = (0..300).map(|k| ball(w, 0.6 + (k % 12) as f32 * 0.6, 0.6 + (k / 12) as f32 * 0.2)).collect();
        assert_eq!(more[0], hs[2]);
        assert_eq!(fc(), [1, 303, 303, 512, 306, 306, 512, 1, 1, 256, 512]);
        let mut a = [0i32; 11];
        let c = tb2::raw_counts();
        let rep = tb2::tee_report();
        let alone = num(&rep, "counts-compared ") == 1;
        if alone {
            tb2::tb_counts(a.as_mut_ptr());
            assert_eq!(c, a, "the room's answer is A's");
            assert_eq!(c, fc(), "{rep}");
            assert!(!rep.contains("call.return"), "{rep}");
            // control: planted fault 18 (the floor's shapes in use one high) counted at the next call
            crate::floor::plant_fault(18);
            let _ = tb2::counts();
            crate::floor::plant_fault(0);
            let rep = tb2::tee_report();
            assert!(rep.contains("call.return=1"), "the control was not counted: {rep}");
            assert_eq!(num(&rep, "counts-compared "), 2, "{rep}");
            println!("counts: compared (this thread made every world)");
        } else {
            assert_eq!(num(&rep, "counts-shared "), 1, "{rep}");
            assert!(rep.contains("counts compares skipped 1 "), "a skipped compare is said in the summary: {rep}");
            println!("counts: shared (another test thread made a world; run alone to compare)");
        }
        tb2::tb_world_destroy(w);
        assert_eq!(fc()[0..2], [0, 0]);
    }
}

// ------------------------------------------------------------------ item 3: the floor's own scratch

/// balls bouncing in a box with the room's pre-solve: B's step writes and reads the floor's own buffer (not tb2.c's),
/// the tee replays A's answers into it and compares its 64 floats with A's after every step; planted fault 19 (the
/// first point's separation not written into the floor's buffer) is counted at its first pre-solve call
unsafe fn scratch_scene(fault: bool) -> String {
    gate();
    let w = world(0.0, -10.0);
    let _ = room(w, 6.0, 5.0);
    let hs: Vec<i32> = (0..5).map(|k| ball(w, 0.8 + k as f32 * 1.1, 1.0 + (k % 2) as f32 * 1.5)).collect();
    for (k, &h) in hs.iter().enumerate() {
        tb2::tb_body_set_velocity(h, 3.0 - k as f32 * 1.4, 2.0);
    }
    if fault {
        crate::floor::plant_fault(19);
    }
    for step in 0..600u32 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if !fault {
            no_diff("scratch", step);
        }
    }
    crate::floor::plant_fault(0);
    let rep = tb2::tee_report();
    tb2::tb_world_destroy(w);
    rep
}
#[test]
fn scratch_owned_by_the_floor_and_compared() {
    assert_ne!(unsafe { crate::floor::tb_scratch() }, unsafe { tb2::tb_scratch() }, "the floor's buffer is its own");
    let rep = unsafe { scratch_scene(false) };
    println!("scratch: {rep}");
    assert_eq!(num(&rep, "scratch-compared "), 600, "{rep}");
    assert!(num(&rep, "hook-calls-replayed ") > 200, "{rep}");
    assert!(!rep.contains("unimplemented"), "{rep}");
    // the floor's buffer holds its own last call: its mark is the room's answer replayed
    assert!(crate::floor::scratch()[12] >= 0.0 && crate::floor::scratch()[2] >= 1.0);
}
#[test]
fn planted_fault_scratch_separation_is_caught() {
    let rep = unsafe { scratch_scene(true) };
    println!("fault 19: {rep}");
    assert!(rep.contains("presolve.input="), "fault 19 not caught: {rep}");
}

// ------------------------------------------------------------------ item 4: the warm-start load

/// a crate: a dynamic box (two-point manifolds on a flat floor)
unsafe fn crate_box(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.5, 0.5, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 2);
    let p = box_pts(0.45, 0.3, 0.0, 0.0);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    h
}
fn contacts_now(w: i32) -> i32 {
    let mut c = [0i32; 4];
    unsafe { tb2::tb_world_counters(w, c.as_mut_ptr()) };
    c[2]
}
/// what the browser predictor does with one body: its place, speed and warm start
struct Snap {
    st: [f32; 6],
    recs: Vec<f32>,
}
unsafe fn save(h: i32) -> Snap {
    let mut st = [0f32; 6];
    tb2::tb_body_read(h, st.as_mut_ptr());
    let mut recs = vec![0f32; 9 * 64];
    let n = tb2::tb_body_warm_save(h, recs.as_mut_ptr(), 64) as usize;
    recs.truncate(n * 9);
    Snap { st, recs }
}
unsafe fn load(h: i32, s: &Snap) {
    tb2::tb_body_set_transform(h, s.st[0], s.st[1], s.st[2]);
    tb2::tb_body_set_velocity(h, s.st[3], s.st[4]);
    tb2::tb_body_set_angular_velocity(h, s.st[5]);
    tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
}
#[derive(Default, Debug)]
struct Seen {
    loads: u32,
    /// records put back, and of them with two points
    recs: u32,
    two_point: u32,
    /// loads that made a contact (the world's contact count up across the load)
    made: u32,
    /// loads with no records while the body had a contact (that contact starts cold)
    cold: u32,
}
/// world (gravity gx, gy) in a box room; `setup` places the bodies and returns the predicted one; `push` runs before
/// every step (forces); every `every` steps the body is saved, the world stepped `ahead` steps (with `meddle` at the
/// first of them), the body put back and loaded, and the step after compared. 20 rounds; a fault planted just before
/// each load (and taken away after its step) when `fault` is set; returns what was seen and the tee's summary
unsafe fn predictor_scene(
    what: &str,
    g: (f32, f32),
    setup: &dyn Fn(i32) -> Vec<i32>,
    push: &dyn Fn(&[i32]),
    meddle: &dyn Fn(&[i32]),
    every: u32,
    ahead: u32,
    fault: u32,
) -> (Seen, String) {
    gate();
    let w = world(g.0, g.1);
    let _ = room(w, 6.0, 5.0);
    let hs = setup(w);
    let h = hs[0];
    let mut seen = Seen::default();
    for step in 0..every * 20 {
        push(&hs);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if fault == 0 {
            no_diff(what, step);
        }
        if step % every == every - 1 {
            let s = save(h);
            for k in 0..ahead {
                if k == 0 {
                    meddle(&hs);
                }
                push(&hs);
                tb2::tb_world_step(w, 1.0 / 60.0, 4);
            }
            let (before, had) = (contacts_now(w), { let mut o = [0f32; 13 * 16]; tb2::tb_body_contacts(h, o.as_mut_ptr(), 16) });
            if fault != 0 {
                crate::floor::plant_fault(fault);
            }
            load(h, &s);
            seen.loads += 1;
            seen.recs += (s.recs.len() / 9) as u32;
            seen.two_point += s.recs.chunks(9).filter(|r| r[2] == 2.0).count() as u32;
            seen.made += (contacts_now(w) > before) as u32;
            seen.cold += (s.recs.is_empty() && had > 0) as u32;
            push(&hs);
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            crate::floor::plant_fault(0);
            if fault == 0 {
                no_diff(what, step);
            }
        }
    }
    let rep = tb2::tee_report();
    tb2::tb_world_destroy(w);
    println!("{what}: {seen:?}; {rep}");
    (seen, rep)
}
fn none(_: &[i32]) {}
/// ball against a wall: gravity toward the left wall, the ball resting on it
unsafe fn wall_case(fault: u32) -> (Seen, String) {
    predictor_scene("wall", (-10.0, 0.0), &|w| vec![ball(w, 1.0, 2.5)], &none, &none, 37, 9, fault)
}
/// ball against ball: two balls on the floor pressed together by a force on each
unsafe fn ball_ball_case() -> (Seen, String) {
    let push = |hs: &[i32]| unsafe {
        tb2::tb_body_apply_force_center(hs[0], 4.0, 0.0, 1);
        tb2::tb_body_apply_force_center(hs[1], -4.0, 0.0, 1);
    };
    predictor_scene("ball-ball", (0.0, -10.0), &|w| vec![ball(w, 2.5, 0.6), ball(w, 3.5, 0.6)], &push, &none, 29, 7, 0)
}
/// ball resting in a corner: gravity down and left
unsafe fn corner_case() -> (Seen, String) {
    predictor_scene("corner", (-6.0, -10.0), &|w| vec![ball(w, 1.5, 1.5)], &none, &none, 31, 11, 0)
}
/// a contact that vanished meanwhile: a ball on the floor kicked high just after its save; back on the floor its
/// record has no contact, which the load makes
unsafe fn vanished_case(fault: u32) -> (Seen, String) {
    let kick = |hs: &[i32]| unsafe { tb2::tb_body_set_velocity(hs[0], 0.0, 9.0) };
    predictor_scene("vanished", (0.0, -10.0), &|w| vec![ball(w, 3.0, 0.6)], &none, &kick, 41, 12, fault)
}
/// a contact gained meanwhile: a ball held in the air (a force against gravity) saved with no records, then put onto
/// another ball for a few steps; put back in the air with that contact still there, the load (no records) starts it
/// cold
unsafe fn gained_case() -> (Seen, String) {
    let hold = |hs: &[i32]| unsafe { tb2::tb_body_apply_force_center(hs[0], 0.0, 10.0, 1) };
    let drop_on = |hs: &[i32]| unsafe {
        tb2::tb_body_set_transform(hs[0], 3.05, 1.2, 0.0);
        tb2::tb_body_set_velocity(hs[0], 0.0, -1.0);
    };
    predictor_scene("gained", (0.0, -10.0), &|w| vec![ball(w, 3.0, 2.5), ball(w, 3.0, 0.6)], &hold, &drop_on, 23, 3, 0)
}
/// a crate on the floor (two-point records) for the swapped-point fault
unsafe fn crate_case(fault: u32) -> (Seen, String) {
    let shove = |hs: &[i32]| unsafe { tb2::tb_body_apply_force_center(hs[0], 3.0, 0.0, 1) };
    predictor_scene("crate", (0.0, -10.0), &|w| vec![crate_box(w, 3.0, 0.35)], &shove, &none, 33, 6, fault)
}
#[test]
fn warm_load_predictor_scenes_compared() {
    unsafe {
        let names = ["wall", "ball-ball", "corner", "vanished", "gained", "crate"];
        let runs = [wall_case(0), ball_ball_case(), corner_case(), vanished_case(0), gained_case(), crate_case(0)];
        for (k, (s, _)) in runs.iter().enumerate() {
            println!("SEEN {}: {s:?}", names[k]);
        }
        let mut total = Seen::default();
        for (k, (s, rep)) in runs.iter().enumerate() {
            let name = names[k];
            assert!(!rep.contains("unimplemented"), "{name}: {rep}");
            assert!(rep.contains("differing-fields 0 "), "{name}: {rep}");
            assert_eq!(num(rep, "warm-loads "), 20 * (k as u64 + 1), "{name}: {rep}");
            assert_eq!(s.loads, 20, "{name}");
            match name {
                "wall" => assert!(s.recs >= 20, "{name}: {s:?}"),
                "ball-ball" => assert!(s.recs >= 30, "{name}: {s:?}"),
                "corner" => assert!(s.recs >= 35, "{name}: {s:?}"),
                "vanished" => assert!(s.made >= 15, "{name}: {s:?}"),
                "gained" => assert!(s.cold >= 15, "{name}: {s:?}"),
                _ => assert!(s.two_point >= 15, "{name}: {s:?}"),
            }
            total.recs += s.recs;
            total.made += s.made;
            total.cold += s.cold;
            total.two_point += s.two_point;
        }
        println!("warm load scenes: {total:?}");
    }
}
#[test]
fn planted_fault_warm_load_swapped_point_is_caught() {
    let (s, rep) = unsafe { crate_case(20) };
    assert!(s.two_point >= 15, "{s:?}");
    assert!(rep.contains("contact.normalImpulse=") || rep.contains("body."), "fault 20 not caught: {rep}");
    assert!(tb2::tee_first_diff().is_some());
}
#[test]
fn planted_fault_warm_load_missing_contact_not_made_is_caught() {
    let (s, rep) = unsafe { vanished_case(21) };
    // (A's loads made the contact; B's, with the fault, did not)
    assert!(s.made >= 15, "{s:?}");
    assert!(tb2::tee_first_diff().is_some(), "fault 21 not caught: {rep}");
    println!("fault 21: {rep}");
}


thread_local! {
    static ASKED: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}
/// the room's pre-solve, counting its calls: friction from the manifold it is given (scratch 3, 5), so an answer
/// made from another contact's manifold is a different number
struct Counted;
impl tb2::Hooks for Counted {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        ASKED.with(|c| c.set(c.get() + 1));
        let s = tb2::scratch();
        s[9] = 0.2 + (s[3] * 7.0).rem_euclid(1.0) * 0.5 + s[5].abs();
        tb2::PS_ENABLE | tb2::PS_FRICTION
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
/// a crate asleep on two blocks (two touching contacts with pre-solve on), moved while asleep (tb2.c 403
/// tbRefreshSleeping: each touching contact re-solved with a pre-solve call outside the step), then 120 more steps.
/// Returns (the room's calls during the move, the report). `fault` plants 19 around the move only.
unsafe fn moved_asleep_scene(fault: bool) -> (u32, String) {
    tb2::set_hooks(Box::leak(Box::new(Counted)) as *mut Counted as *mut dyn tb2::Hooks);
    let w = world(0.0, -10.0);
    let g = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 2);
    for cx in [1.0f32, 3.0] {
        let p = box_pts(0.8, 0.5, cx, -0.5);
        assert!(tb2::tb_shape_polygon(g, p.as_ptr(), 4, SKIN) >= 0);
    }
    let h = crate_box(w, 2.0, 0.35);
    let p = box_pts(1.6, 0.3, 0.0, 0.0);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 2);
    assert!(tb2::tb_shape_polygon(h, p.as_ptr(), 4, SKIN) >= 0);
    for step in 0..300u32 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        no_diff("asleep", step);
    }
    assert_eq!(tb2::tb_body_is_awake(h), 0, "the crate sleeps before the move");
    let mut o = [0.0f32; 6];
    tb2::tb_body_read(h, o.as_mut_ptr());
    if fault {
        crate::floor::plant_fault(19);
    }
    let before = ASKED.with(|c| c.get());
    tb2::tb_body_set_transform(h, o[0] + 0.004, o[1], o[2]);
    let asked = ASKED.with(|c| c.get()) - before;
    crate::floor::plant_fault(0);
    if !fault {
        no_diff("the move", 300);
    }
    tb2::tb_body_set_velocity(h, 1.5, 0.0);
    for step in 300..420u32 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if !fault {
            no_diff("after the move", step);
        }
    }
    let rep = tb2::tee_report();
    tb2::tb_world_destroy(w);
    (asked, rep)
}
#[test]
fn moved_asleep_hooks_replayed_and_compared() {
    let (asked, rep) = unsafe { moved_asleep_scene(false) };
    println!("moved asleep: room asked {asked}: {rep}");
    assert!(asked >= 2, "the move re-solves the crate's touching contacts: {rep}");
    assert_eq!(num(&rep, "call-hooks-replayed "), asked as u64, "the room asked once a call, by A: {rep}");
    assert!(!rep.contains("unimplemented"), "{rep}");
}
#[test]
fn planted_fault_moved_asleep_input_is_caught() {
    let (_, rep) = unsafe { moved_asleep_scene(true) };
    println!("fault 19 at the move: {rep}");
    assert!(rep.contains("presolve.input="), "fault 19 at the move not caught: {rep}");
}
