use super::ball_stand_test::place;
use super::{base, Room, PHASE_PLAYING};
use serde_json::{json, Value};

fn flat_ctf() -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}
/// a room made as the server makes a rapier3d room (expgate::from_setup), as onespace_world_test does
fn server(map: &Value, n: usize) -> (Room, Vec<usize>) {
    let teams: Vec<u8> = (0..n).map(|i| 1 + (i % 2) as u8).collect();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(i, t)| json!({ "name": format!("P{i}"), "team": t })).collect());
    let mut r = Room::from_map(map, &b, &teams).expect("map engine");
    r.is_private = true;
    crate::expgate::from_setup(&mut r, &json!({ "map": map, "exp": "rapier3d" }));
    let ks: Vec<usize> = (0..n).map(|i| r.players.iter().position(|p| p.name == format!("P{i}")).unwrap()).collect();
    (r, ks)
}
fn tick(r: &mut Room) {
    for q in r.players.iter_mut() {
        q.keys = 0;
    }
    r.step();
}
fn ready(cut: u32) -> (Room, Vec<usize>) {
    crate::engine::set_all3d_mode(0);
    crate::engine::set_a3cut(cut);
    let (mut r, ks) = server(&flat_ctf(), 2);
    r.phase = PHASE_PLAYING;
    tick(&mut r);
    (r, ks)
}
/// the inverse inertia about the vertical of player k's Space body
fn inv_iz(r: &Room, k: usize) -> f32 {
    let e = r.eng.as_ref().expect("3D world");
    let rb = e.airborne(r.players[k].h).expect("ball in the Space").rb;
    e.space.w.bodies[rb].mass_properties().effective_world_inv_inertia.m33
}
fn disc_inv() -> f32 {
    let r = crate::space::BALL_RADIUS;
    let m = 4.0 / 3.0 * std::f32::consts::PI * r * r * r;
    1.0 / (0.5 * m * r * r)
}
fn sphere_inv() -> f32 {
    disc_inv() * 0.5 / 0.4
}
fn check_disc(cut: u32, what: &str) {
    let (r, ks) = ready(cut);
    let got: Vec<f32> = ks.iter().map(|&k| inv_iz(&r, k)).collect();
    crate::engine::set_a3cut(0);
    println!("spinprobe {what}: a3cut {cut} inv_iz {got:?} disc {} sphere {}", disc_inv(), sphere_inv());
    for g in got {
        assert!((g - disc_inv()).abs() <= 1e-3 * disc_inv(), "{what}: inv inertia about z {g}, disc {} (sphere {})", disc_inv(), sphere_inv());
    }
}

/// claim: in the 3D room (classicWalls off) a ball has the disc's inertia about the vertical
#[test]
fn spinprobe_a_default_room_disc() {
    check_disc(0, "default room (canonical world, as served)");
}
/// control: the same room without the canonical world (TB_A3CUT bit 128): balls are made by Engine::add -> ball_props
#[test]
fn spinprobe_a_control_no_canonical_world() {
    check_disc(128, "control: no canonical world");
}

/// a glancing ball-ball hit (6.25 tiles/s, 0.475 off centre) in a room made fresh, or with classicWalls toggled through
/// `toggles` (applied in order, then a tick), or with an engine save and load mid-spin at tick `reload`; returns the
/// struck ball's inverse inertia, both balls' spin after 40 ticks and the room's ball states each tick
fn hit(toggles: &[bool], reload: Option<usize>) -> (f32, f64, f64, Vec<[f64; 6]>) {
    let (mut r, ks) = ready(0);
    if !toggles.is_empty() {
        let e = r.eng.as_mut().unwrap();
        for &t in toggles {
            e.set_classic(t);
        }
        tick(&mut r);
    }
    for (j, &(x, y, vx)) in [(6.0, 9.0, 6.25), (8.0, 9.475, 0.0)].iter().enumerate() {
        let k = ks[j];
        place(&mut r, k, x, y, vx, 0.0);
        let h = r.players[k].h;
        r.eng.as_mut().unwrap().put(h, x as f32, y as f32, vx as f32, 0.0, 0.0, None, None);
        let b = &mut r.sim.bodies[h as usize];
        (b.px, b.py, b.vx, b.vy, b.w) = (x, y, vx, 0.0, 0.0);
    }
    let mut seen = vec![];
    for t in 0..40 {
        if reload == Some(t) {
            let e = r.eng.as_mut().unwrap();
            let s = e.save();
            e.load(&s);
        }
        tick(&mut r);
        for &k in &ks {
            let b = r.sim.body(r.players[k].h);
            seen.push([b.px, b.py, b.vx, b.vy, b.w, b.angle]);
        }
    }
    let (ha, hb) = (r.players[ks[0]].h, r.players[ks[1]].h);
    (inv_iz(&r, ks[1]), r.sim.body(ha).w, r.sim.body(hb).w, seen)
}
fn same(a: &(f32, f64, f64, Vec<[f64; 6]>), b: &(f32, f64, f64, Vec<[f64; 6]>), what: &str) {
    assert_eq!(a.0.to_bits(), b.0.to_bits(), "{what}: inertia {} against {}", a.0, b.0);
    assert!(a.3.iter().zip(&b.3).all(|(x, y)| x.iter().zip(y).all(|(p, q)| p.to_bits() == q.to_bits())), "{what}: ball states differ (spin {} {} against {} {})", a.1, a.2, b.1, b.2);
}
#[test]
fn spinprobe_b_classic_on_off_equals_fresh() {
    let fresh = hit(&[], None);
    let toggled = hit(&[true, false], None);
    crate::engine::set_all3d_mode(0);
    println!("spinprobe toggle: fresh {} {} {} toggled {} {} {}", fresh.0, fresh.1, fresh.2, toggled.0, toggled.1, toggled.2);
    assert!(fresh.1.abs() + fresh.2.abs() > 1e-3, "precondition: the glancing hit gave spin");
    assert!((fresh.0 - disc_inv()).abs() <= 1e-3 * disc_inv(), "fresh room: disc inertia, got {}", fresh.0);
    same(&fresh, &toggled, "on-off against fresh");
}
/// classicWalls on, off, on equals a room with it on once
#[test]
fn spin_toggle_on_off_on_equals_on() {
    let once = hit(&[true], None);
    let thrice = hit(&[true, false, true], None);
    crate::engine::set_all3d_mode(0);
    assert!(once.1.abs() + once.2.abs() > 1e-3, "precondition: the glancing hit gave spin");
    same(&once, &thrice, "on-off-on against on");
}
/// an engine save and load mid-spin (5 ticks after the hit began) changes nothing
#[test]
fn spin_restore_mid_spin_equals_none() {
    let plain = hit(&[], None);
    let mid = hit(&[], Some(12));
    crate::engine::set_all3d_mode(0);
    assert!(plain.1.abs() + plain.2.abs() > 1e-3, "precondition: the glancing hit gave spin");
    same(&plain, &mid, "restore mid-spin against none");
}
