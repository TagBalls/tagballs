
use super::math::*;
use super::peek;
use crate::tb2;

/// the field names of `pub struct Body` in mod.rs, in order
fn body_fields() -> Vec<String> {
    let src = include_str!("mod.rs");
    let start = src.find("pub struct Body {").expect("struct Body in mod.rs");
    let body = &src[start..];
    let end = body.find("\n}").unwrap();
    body[..end]
        .lines()
        .skip(1)
        .filter_map(|l| l.trim().strip_prefix("pub ").and_then(|x| x.split(':').next()).map(|x| x.trim().to_string()))
        .collect()
}

/// The compare list equals the read list: every `Body` field is destructured in peek.rs; a field bound to `_` is in
/// NOT_COMPARED (with its reason) and the step's files never read it, every other one is written into the words.
#[test]
fn peek_covers_every_body_field() {
    let fields = body_fields();
    assert!(fields.len() >= 30, "struct Body parse: {fields:?}");
    let src = include_str!("peek.rs");
    let d0 = src.find("let Body {").unwrap();
    let d = &src[d0..d0 + src[d0..].find("} = b;").unwrap()];
    let skipped: Vec<&str> = peek::NOT_COMPARED.iter().map(|x| x.0).collect();
    // every non-test file but mod.rs (whose tb_read_bodies alone may read the angle cache) and peek.rs
    let step_src = [
        include_str!("step.rs"), include_str!("solve.rs"), include_str!("solve2.rs"), include_str!("contact.rs"), include_str!("ccd.rs"),
        include_str!("island.rs"), include_str!("joint.rs"), include_str!("prismatic.rs"), include_str!("overflow.rs"), include_str!("ray.rs"),
        include_str!("tree.rs"), include_str!("polygon.rs"), include_str!("manifold_poly.rs"), include_str!("math.rs"),
    ]
    .concat();
    let m = include_str!("mod.rs");
    // (tb_read_bodies, the batched tb_body_read, holds the cache)
    let r0 = m.find("pub unsafe fn tb_read_bodies").expect("tb_read_bodies in mod.rs");
    let r1 = r0 + m[r0..].find("\n}\n").unwrap();
    let outside = [&m[..r0], &m[r1..]].concat();
    let mut missing = Vec::new();
    for f in &fields {
        let named = d.lines().any(|l| {
            let t = l.trim().trim_end_matches(',');
            t == f || t == format!("{f}: _")
        });
        if !named {
            missing.push(format!("{f}: not destructured in peek.rs"));
        }
        let ignored = d.lines().any(|l| l.trim().trim_end_matches(',') == format!("{f}: _"));
        if ignored != skipped.contains(&f.as_str()) {
            missing.push(format!("{f}: bound to _ in peek.rs ({ignored}) but in NOT_COMPARED ({})", !ignored));
        }
        if ignored && f != "world" && (step_src.contains(&format!(".{f}")) || outside.contains(&format!(".{f}"))) {
            missing.push(format!("{f}: not compared, but a floor file reads it (mod.rs: outside tb_read_bodies)"));
        }
    }
    for s in &skipped {
        if !fields.iter().any(|f| f == s) {
            missing.push(format!("{s}: in NOT_COMPARED but not a Body field"));
        }
    }
    assert!(missing.is_empty(), "{missing:?}");
}

/// a one-bit change to one named field of B's body moves exactly that word (the names line up with the words)
fn plant(b: &mut super::Body, name: &str) {
    let up = |x: &mut f32| *x = f32::from_bits(x.to_bits() ^ 1);
    match name {
        "p.x" => up(&mut b.p.x),
        "p.y" => up(&mut b.p.y),
        "q.c" => up(&mut b.q.c),
        "q.s" => up(&mut b.q.s),
        "center.x" => up(&mut b.center.x),
        "center.y" => up(&mut b.center.y),
        "center0.x" => up(&mut b.center0.x),
        "center0.y" => up(&mut b.center0.y),
        "rotation0.c" => up(&mut b.rotation0.c),
        "rotation0.s" => up(&mut b.rotation0.s),
        "localCenter.x" => up(&mut b.local_center.x),
        "localCenter.y" => up(&mut b.local_center.y),
        "force.x" => up(&mut b.force.x),
        "force.y" => up(&mut b.force.y),
        "torque" => up(&mut b.torque),
        "invMass" => up(&mut b.inv_mass),
        "invInertia" => up(&mut b.inv_inertia),
        "minExtent" => up(&mut b.min_extent),
        "maxExtent" => up(&mut b.max_extent),
        "linearDamping" => up(&mut b.linear_damping),
        "angularDamping" => up(&mut b.angular_damping),
        "gravityScale" => up(&mut b.gravity_scale),
        "v.x" => up(&mut b.v.x),
        "v.y" => up(&mut b.v.y),
        "w" => up(&mut b.w),
        "dp.x" => up(&mut b.dp.x),
        "dp.y" => up(&mut b.dp.y),
        "dq.c" => up(&mut b.dq.c),
        "dq.s" => up(&mut b.dq.s),
        "state.flags" | "body.flags" | "sim.flags" => b.flags ^= super::LOCK_LINEAR_X,
        "mass" => up(&mut b.mass),
        "inertia" => up(&mut b.inertia),
        "sleepThreshold" => up(&mut b.sleep_threshold),
        "sleepTime" => up(&mut b.sleep_time),
        "safetyFactor" => up(&mut b.safety_factor),
        "type" => b.ty = super::BodyType::Kinematic,
        "set" => b.set = super::Set::Disabled,
        "shapeCount" => b.shapes.push(99),
        "headContactKey" => b.head_contact ^= 1,
        "contactCount" => b.contact_count ^= 1,
        "tb.lin" => up(&mut b.b_lin),
        "tb.ang" => up(&mut b.b_ang),
        "tb.gs" => up(&mut b.b_gs),
        "tb.rest" => b.b_rest = !b.b_rest,
        _ => panic!("no plant for {name}"),
    }
}

#[test]
fn peek_words_follow_their_names() {
    std::thread::spawn(|| unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
        let h = tb2::tb_body_create(w, 2, 1.0, 2.0, 0.9, 0.5, 0.0, 1.0, 0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, 0, 0, 0);
        tb2::tb_shape_circle(h, 0.3, 0.0, 0.5);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        let h2 = super::with(|fl| (0..fl.bodies.a.len() as i32).find(|&k| fl.bodies.get(k).is_some()).unwrap());
        let base = peek::body_state(h2).unwrap();
        let mut bad = Vec::new();
        for (k, name) in peek::NAMES.iter().enumerate() {
            let words = super::with(|fl| {
                let mut b = fl.bodies.get(h2).unwrap().clone();
                plant(&mut b, name);
                peek::peek(&b)
            });
            let moved: Vec<&str> = (0..peek::N).filter(|&j| words[j] != base[j]).map(|j| peek::NAMES[j]).collect();
            let flags = ["state.flags", "body.flags", "sim.flags"];
            let ok = if flags.contains(name) { moved == flags } else if *name == "set" { moved.contains(name) } else { moved == [*name] };
            if !ok {
                bad.push(format!("{k} {name}: moved {moved:?}"));
            }
        }
        tb2::tb_world_destroy(w);
        assert!(bad.is_empty(), "{bad:?}");
    })
    .join()
    .unwrap();
}

/// the reviewer's plant: after step 1, B's stored rotation one ulp off with the
/// same angle; kind 0 is the control (B's centre.x one ulp off). Answers the step the tee first reports, counted from
/// the plant (1 = the next step).
unsafe fn plant_and_step(kind: u32) -> (Option<u64>, String) {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    let h = tb2::tb_body_create(w, 2, 1.0, 2.0, 0.9, 0.0, 0.0, 1.0, 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, 0, 0, 0);
    tb2::tb_shape_circle(h, 0.3, 0.0, 0.5);
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
    assert_eq!(tb2::tee_first_diff(), None);
    let next = |x: f32| f32::from_bits(x.to_bits() + 1);
    let prev = |x: f32| f32::from_bits(x.to_bits() - 1);
    let note = super::with(|fl| {
        let b = fl.bodies.a.iter_mut().flatten().next().unwrap();
        let q = b.q;
        let a0 = angle_of(q).to_bits();
        if kind == 0 {
            b.center.x = next(b.center.x);
            return "planted center.x +1 ulp".to_string();
        }
        for cand in [Rot { c: next(q.c), s: q.s }, Rot { c: prev(q.c), s: q.s }, Rot { c: q.c, s: next(q.s) }, Rot { c: q.c, s: prev(q.s) }] {
            if angle_of(cand).to_bits() == a0 {
                b.q = cand;
                b.rotation0 = cand;
                return format!("planted q {:08x},{:08x} -> {:08x},{:08x} (angle bits {a0:08x} both)", q.c.to_bits(), q.s.to_bits(), cand.c.to_bits(), cand.s.to_bits());
            }
        }
        "no one-ulp rotation with the same angle".to_string()
    });
    let mut at = None;
    for k in 1..=600u64 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        if tb2::tee_first_diff().is_some() {
            at = Some(k);
            break;
        }
    }
    let rep = tb2::tee_report();
    tb2::tb_world_destroy(w);
    (at, format!("{note}; first reported {at:?} steps after; {}", &rep[..rep.len().min(400)]))
}

#[test]
fn stored_rotation_one_ulp_reported_next_step() {
    let (c, cn) = std::thread::spawn(|| unsafe { plant_and_step(0) }).join().unwrap();
    println!("control: {cn}");
    assert_eq!(c, Some(1), "control: {cn}");
    let (d, dn) = std::thread::spawn(|| unsafe { plant_and_step(1) }).join().unwrap();
    println!("rotation: {dn}");
    assert!(dn.contains("angle bits"), "{dn}");
    assert_eq!(d, Some(1), "{dn}");
}

/// blocker 3: the world and shape setters' B2_CHECK_INPUT (the call does nothing) and the clamps, through the tee
unsafe fn setter_checks() -> (Option<(i32, u64)>, f32, f32, String) {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, -10.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    let h = tb2::tb_body_create(w, 2, 1.0, 2.0, 0.9, 0.0, 0.0, 1.0, 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, 0, 0, 0);
    let s = tb2::tb_shape_circle(h, 0.3, 0.0, 0.5);
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
    tb2::tb_world_set_gravity(w, f32::NAN, 1.0);
    tb2::tb_world_step(w, f32::NAN, 4);
    tb2::tb_world_step(w, f32::INFINITY, 4);
    tb2::tb_world_set_flags(w, 0);
    tb2::tb_world_tuning(w, -5.0, f32::NAN, 1.0);
    tb2::tb_world_tuning(w, -5.0, 2.0, -1.0);
    tb2::tb_world_restitution_threshold(w, f32::INFINITY);
    tb2::tb_world_restitution_threshold(w, -3.0);
    tb2::tb_shape_set_density(s, -1.0, 1);
    tb2::tb_shape_set_density(s, f32::NAN, 1);
    tb2::tb_shape_set_material(s, -1.0, f32::NAN);
    tb2::tb_body_set_transform(h, 1.0, 2.0, f32::INFINITY);
    tb2::tb_body_set_transform(h, 1.0, 2.0, 3.5e9);
    for _ in 0..120 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
    }
    tb2::tb_world_set_gravity(w, 0.0, -10.0);
    for _ in 0..60 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
    }
    let (hz, rt) = super::with(|fl| {
        let wd = fl.worlds.iter().flatten().next().unwrap();
        (wd.contact_hertz, wd.restitution_threshold)
    });
    let d = tb2::tee_first_diff();
    let rep = tb2::tee_report();
    tb2::tb_world_destroy(w);
    (d, hz, rt, rep)
}

#[test]
fn world_and_shape_setter_checks_match() {
    let (d, hz, rt, rep) = std::thread::spawn(|| unsafe { setter_checks() }).join().unwrap();
    println!("setter checks: first {d:?}; floor hertz {hz} threshold {rt}; {}", &rep[..rep.len().min(300)]);
    assert_eq!(d, None);
    // clamped to [0, FLT_MAX] like physics_world.c 1943, 1855 (the NaN call before did nothing)
    assert_eq!((hz, rt), (0.0, 0.0));
    assert!(rep.ends_with(" none"), "{rep}");
}

/// step 1 control: a fast body's sweep reaches the time of impact (its calls counted) only when a static shape can
/// collide
unsafe fn sweep_count(mask: i32) -> u64 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, 0.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    let wall = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0);
    tb2::tb_def(1.0, 0.5, 0.2, 1, mask, 0, 0);
    tb2::tb_shape_segment(wall, 10.0, -20.0, 10.0, 20.0);
    let h = tb2::tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
    tb2::tb_shape_circle(h, 0.0, 0.0, 0.1);
    tb2::tb_body_set_velocity(h, 100.0, 0.0);
    for _ in 0..12 {
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
    }
    // the time of impact calls (ccd.rs counts them since 5571da4a45 ported it; before, its unimplemented count)
    let n = super::ccd_counts().2;
    tb2::tb_world_destroy(w);
    n
}

#[test]
fn sweep_counts_only_a_shape_that_can_collide() {
    let off = std::thread::spawn(|| unsafe { sweep_count(0) }).join().unwrap();
    let on = std::thread::spawn(|| unsafe { sweep_count(1) }).join().unwrap();
    println!("sweep control: time of impact counted {off} with mask 0, {on} with mask 1");
    assert_eq!(off, 0);
    assert!(on > 0);
}

// ------------------------------------------------------------------ the plain tee's resync and query tests, floor side
// (tb2tee_tests.rs p14-p19 compile only under plain `tee`: they plant through Box2D's calls on B's handle or read B's
// Box2D image; these make the same checks with the floor as B)

struct Plain;
impl tb2::Hooks for Plain {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        tb2::PS_ENABLE | tb2::PS_FRICTION | tb2::PS_RESTITUTION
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

/// (differing steps, resync.failed) so far, read from the tee's summary
fn tee_counts() -> (u64, u64) {
    let rep = tb2::tee_report();
    let num = |key: &str| -> u64 {
        rep.split(key).nth(1).and_then(|r| r.split(|c: char| !c.is_ascii_digit()).next()).and_then(|d| d.parse().ok()).unwrap_or(0)
    };
    (num("differing-steps "), num("resync.failed="))
}

/// `statics` short static segments well below, `balls` falling balls 2 m apart (no contact in the run)
unsafe fn plant_scene(statics: usize, balls: usize, y0: f32) -> (i32, Vec<i32>) {
    tb2::set_hooks(Box::leak(Box::new(Plain)) as *mut Plain as *mut dyn tb2::Hooks);
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, -10.0, 30.0, 10.0, 7.5, 2.5, 120.0, 1, 1);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    for i in 0..statics {
        let b = tb2::tb_body_create(w, 0, -30.0 + 3.0 * i as f32, -10.0, 0.0, 0.0, 0.0, 1.0, 0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
        tb2::tb_shape_segment(b, -1.4, 0.0, 1.4, 0.0);
    }
    let mut hs = Vec::new();
    for i in 0..balls {
        let h = tb2::tb_body_create(w, 2, (i % 20) as f32 * 2.0 - 20.0, y0 + (i / 20) as f32 * 2.0, 0.0, 0.0, 0.0, 1.0, 0);
        tb2::tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
        tb2::tb_shape_circle(h, 0.0, 0.0, 0.5);
        hs.push(h);
    }
    (w, hs)
}

/// invariant 9 with the floor as B: 3 clean steps (control), B's vy one ulp up on the last ball (B only), seen at that
/// step, resynced (resync.failed stays 0), then no differing step in the next 30; `growth`: 20 balls destroyed before,
/// 40 made after the resync (freed handles reused), as p16 does
fn plant_resync(statics: usize, balls: usize, growth: bool) -> String {
    std::thread::spawn(move || unsafe {
        let (w, mut hs) = plant_scene(statics, balls, 3.0);
        if growth {
            for h in hs.drain(..20) {
                tb2::tb_body_destroy(h);
            }
        }
        for k in 0..3 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            assert_eq!(tb2::tee_first_diff(), None, "control: no plant, step {k}: {}", tb2::tee_report());
        }
        let hb = tb2::tee_b_body(*hs.last().unwrap());
        let mut o = [0.0f32; 6];
        super::tb_body_read(hb, o.as_mut_ptr());
        assert!(o[4] != 0.0, "the ball falls");
        super::tb_body_set_velocity(hb, o[3], f32::from_bits(o[4].to_bits() + 1));
        let (d0, f0) = tee_counts();
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        let (d1, f1) = tee_counts();
        assert_eq!((d1 - d0, f1 - f0), (1, 0), "plant seen at its step, resync held: {}", tb2::tee_report());
        if growth {
            for i in 0..40 {
                let h = tb2::tb_body_create(w, 2, (i % 20) as f32 * 2.0 - 20.0, 30.0 + (i / 20) as f32 * 2.0, 0.0, 0.0, 0.0, 1.0, 0);
                tb2::tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 0);
                tb2::tb_shape_circle(h, 0.0, 0.0, 0.5);
            }
        }
        for _ in 0..30 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
        }
        let (d2, f2) = tee_counts();
        let out = format!("{statics} static, {balls} balls, growth {growth}: later differing steps {}, resync.failed {}", d2 - d1, f2 - f0);
        assert_eq!((d2 - d1, f2 - f0), (0, 0), "{out}: {}", tb2::tee_report());
        tb2::tb_world_destroy(w);
        out
    })
    .join()
    .unwrap()
}

/// p15, p15b and p14's sizes with the floor as B
#[test]
fn floor_plant_resync_no_cascade() {
    for (statics, balls) in [(1, 1), (14, 1), (15, 1), (20, 1), (1, 7), (1, 40), (1, 150)] {
        println!("floor resync: {}", plant_resync(statics, balls, false));
    }
}

/// p16's after-resync growth with the floor as B (the image bytes have no floor counterpart)
#[test]
fn floor_resync_then_growth_no_cascade() {
    println!("floor resync: {}", plant_resync(1, 60, true));
}

/// p17 and p18 with the floor as B: ray casts and overlap queries are ported (tree.rs, ray.rs), so the same ray and
/// query now compare clean, call by call, and nothing is counted as unimplemented (was: counted loudly, ray.hit and
/// query.set differing)
#[test]
fn floor_ray_and_query_counted_loudly() {
    let rep = std::thread::spawn(|| unsafe {
        let (w, _) = plant_scene(0, 3, 3.0);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
        assert_eq!(tb2::tee_first_diff(), None, "control: {}", tb2::tee_report());
        tb2::tb_world_raycast(w, -25.0, 2.9, 50.0, 0.0, -1, -1);
        tb2::tb_world_query(w, -25.0, 0.0, 25.0, 6.0, -1, -1);
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        rep
    })
    .join()
    .unwrap();
    println!("{rep}");
    assert!(!rep.contains("tb_world_raycast") && !rep.contains("tb_world_query"), "{rep}");
    assert!(rep.contains("queries-compared 2") && rep.contains("differing-fields 0") && rep.ends_with(" none"), "{rep}");
}

#[test]
fn every_step_struct_field_is_placed() {
    let placed: [(&str, &str, &str, &str); 23] = [
        (include_str!("contact.rs"), "ManifoldPoint", "anchor_a anchor_b separation normal_impulse tangent_impulse total_normal_impulse normal_velocity base_separation id persisted", "tb_body_contacts and tb_body_warm_save words (anchor, separation, impulses, id); the rest are per-step derived from them"),
        (include_str!("contact.rs"), "Manifold", "normal rolling_impulse points point_count", "tb_body_contacts (normal, point count); rolling not enabled by tb2.c"),
        (include_str!("contact.rs"), "ContactSim", "contact_id body_a body_b shape_a shape_b inv_mass_a inv_i_a inv_mass_b inv_i_b manifold friction restitution rolling_resistance tangent_speed sim_flags cached_qa cached_qb cached_pose", "manifold and shapes through tb_body_contacts; masses from the body state; the cached pose feeds the next manifold, compared there"),
        (include_str!("contact.rs"), "Edge", "body prev next", "the body's headContactKey and contactCount in the body state"),
        (include_str!("contact.rs"), "Contact", "id set color local shape_a shape_b flags edges", "the touching ones through tb_body_contacts and world.counters; colour and set through the solve order"),
        (include_str!("contact.rs"), "Color", "sims body_set", "the solve order (any difference moves bodies)"),
        (include_str!("contact.rs"), "Contacts", "shape_ids contact_ids shape_of handles moved_hint contacts colors awake_sims disabled_sims pairs rc_ids isl j", "id pools through handles and shapes peek ids; the rest above. handles (the world's shape handles ascending, an index of shape_of) and moved_hint (no moved shape since the last update_pairs, a skip) are the floor's own speed-ups with no tb2.c field: not compared themselves; a wrong one changes the pairs found, which the contacts and tree compares read every step; both in the snapshot bytes (snap.rs)"),
        (include_str!("joint.rs"), "JEdge", "body prev next", "joint state words"),
        (include_str!("joint.rs"), "Joint", "id set color local edges ty collide", "joint state words (set, colour, local index, collide)"),
        (include_str!("joint.rs"), "JointSim", "joint_id body_a body_b ty la_p la_q lb_p lb_q inv_mass_a inv_mass_b inv_i_a inv_i_b constraint_hertz constraint_damping_ratio constraint_softness impulse spring_impulse motor_impulse lower_impulse upper_impulse hertz damping_ratio target max_motor motor_speed lower upper index_a index_b fa_q fa_p fb_q fb_p delta_center axial_mass angular_impulse spring_softness enable_spring enable_motor enable_limit", "joint state words (54, joint.rs peek; the weld's angular_impulse as springImpulse)"),
        (include_str!("joint.rs"), "Joints", "ids joints colors head", "joint handles and joint state"),
        (include_str!("island.rs"), "Link", "contact a b", "not compared: islands are seen through which bodies sleep and wake (body state set word)"),
        (include_str!("island.rs"), "JLink", "joint a b", "not compared: as Link"),
        (include_str!("island.rs"), "Island", "set local id remove_count bodies contacts joints", "not compared: as Link"),
        (include_str!("island.rs"), "SleepSet", "bodies contacts islands joints", "not compared: as Link"),
        (include_str!("island.rs"), "BodyIsl", "island index set", "not compared: as Link"),
        (include_str!("island.rs"), "CIsl", "island index set", "not compared: as Link"),
        (include_str!("island.rs"), "Isl", "island_ids islands awake set_ids sets body contact joint split", "not compared: as Link"),
        (include_str!("tree.rs"), "Node", "aabb flag_index height", "tree peek every step (tb2tee.rs broad_phase_compare)"),
        (include_str!("tree.rs"), "Proxy", "user_data category_bits node next", "user data as the leaf height, category bits and node in shapes peek; next through the next proxy id"),
        (include_str!("tree.rs"), "Tree", "nodes parents proxies node_end pair_free_list proxy_count proxy_free_list dfs_ordered fault fault_hits", "tree peek every step; fault and fault_hits are the planted-fault switches"),
        (include_str!("mod.rs"), "Shape", "body geom density friction restitution cat mask group flags presolve fast tangent_speed id aabb fat margin proxy moved proxy_id", "shapes peek every step (id, proxy, aabb, fat, category), moved and fat against the leaf (shadow); the def fields through contacts"),
        (include_str!("mod.rs"), "World", "gravity contact_hertz contact_damping_ratio contact_speed restitution_threshold max_linear_speed enable_sleep enable_continuous enable_warm_starting step_index inv_h inv_dt awake tb_flags tb_gravity rigid_zeta contact_softness static_softness rigid_softness body_count shape_count c trees steps_taken", "set at create from the same call; c and trees above"),
    ];
    let mut bad = Vec::new();
    for (src, name, fields, _how) in placed {
        let k = src.find(&format!("pub struct {name} {{")).unwrap_or_else(|| panic!("struct {name}"));
        let body = &src[k..k + src[k..].find("\n}").unwrap()];
        let have: Vec<&str> = body
            .lines()
            .skip(1)
            .filter_map(|l| {
                let t = l.trim();
                let t = t.strip_prefix("pub(super) ").or_else(|| t.strip_prefix("pub ")).unwrap_or(t);
                if t.starts_with("//") || t.starts_with('#') {
                    return None;
                }
                let f = t.split(':').next()?.trim();
                (!f.is_empty() && f.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_') && t.contains(':')).then_some(f)
            })
            .collect();
        let want: Vec<&str> = fields.split(' ').collect();
        if have != want {
            bad.push(format!("{name}: source {have:?} placed {want:?}"));
        }
    }
    assert!(bad.is_empty(), "a step struct's fields are not all placed: {bad:?}");
}
