
use crate::tb2;

const SKIN: f32 = crate::world::SKIN as f32;

fn num(rep: &str, key: &str) -> u64 {
    rep.split(key).nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(u64::MAX)
}
fn no_diff(what: &str, step: u32) {
    assert_eq!(tb2::tee_first_diff(), None, "PROBE {what}: a difference by step {step}: {}", tb2::tee_report());
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
unsafe fn world(gx: f32, gy: f32) -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(gx, gy, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    tb2::tb_world_set_rigid_damping(w, 1.0);
    w
}
unsafe fn room(w: i32, wd: f32, ht: f32) -> i32 {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 2);
    for (hx, hy, cx, cy) in [(wd / 2.0 + 1.0, 0.5, wd / 2.0, -0.5), (wd / 2.0 + 1.0, 0.5, wd / 2.0, ht + 0.5), (0.5, ht / 2.0, -0.5, ht / 2.0), (0.5, ht / 2.0, wd + 0.5, ht / 2.0)] {
        let p = box_pts(hx, hy, cx, cy);
        assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
    }
    b
}
/// a classic ball (as m4_tests::ball); returns (body, shape)
unsafe fn ball(w: i32, x: f32, y: f32) -> (i32, i32) {
    ball_f(w, x, y, 4)
}
/// flags 5: the same ball with sleep on (a classic player ball has sleep off, flags 4)
unsafe fn ball_f(w: i32, x: f32, y: f32, flags: i32) -> (i32, i32) {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.5, 0.0, 1.0, flags);
    tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 18);
    let s = tb2::tb_shape_circle(h, 0.0, 0.0, 0.475);
    assert!(s >= 0);
    tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
    (h, s)
}
/// the room's pre-solve with overrides that VARY by call (m4_tests' Gate writes the constants 0.05 and 0.9)
struct Gate2;
impl tb2::Hooks for Gate2 {
    fn presolve(&mut self, _w: i32, a: i32, b: i32) -> i32 {
        let s = tb2::scratch();
        let x = s[5].to_bits() ^ s[3].to_bits() ^ (a as u32).wrapping_mul(0x9e37_79b9) ^ (b as u32).wrapping_mul(7);
        s[12] = (x % 97) as f32;
        match x % 3 {
            0 => {
                s[9] = 0.01 + (x % 13) as f32 * 0.07;
                tb2::PS_ENABLE | tb2::PS_FRICTION
            }
            1 => {
                s[10] = (x % 11) as f32 * 0.09;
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
fn gate2() {
    tb2::set_hooks(Box::leak(Box::new(Gate2)) as *mut Gate2 as *mut dyn tb2::Hooks);
}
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
unsafe fn step(w: i32, what: &str, k: u32, hs: &[i32]) {
    tb2::tb_world_step(w, 1.0 / 60.0, 4);
    for &h in hs {
        let _ = tb2::tb_body_is_awake(h);
    }
    no_diff(what, k);
}
fn done(what: &str, rep: &str) {
    println!("PROBE {what}: warm-loads {} call-hooks-replayed {} awake-reads {} counts-compared {} counts-shared {} hook-calls {} :: {}", num(rep, "warm-loads "), num(rep, "call-hooks-replayed "), num(rep, "awake-reads-compared "), num(rep, "counts-compared "), num(rep, "counts-shared "), num(rep, "hook-calls-replayed "), rep.chars().take(900).collect::<String>());
    assert!(!rep.contains("unimplemented"), "PROBE {what}: unimplemented: {rep}");
}

/// 2a: load after the ball teleported (to mid-air, into a wall corner, onto the other ball), records of its floor
/// contact; 2c: the same records loaded twice in a row
#[test]
fn p_teleport_and_load_twice() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let (h, _) = ball(w, 2.0, 0.6);
        let (o, _) = ball(w, 4.0, 0.6);
        let mut k = 0;
        for _ in 0..40 {
            step(w, "teleport settle", k, &[h, o]);
            k += 1;
        }
        let places = [(3.0f32, 3.5f32), (0.5, 0.5), (4.0, 1.5), (5.5, 4.5), (2.0, 0.6)];
        for r in 0..20 {
            let s = save(h);
            for _ in 0..5 {
                step(w, "teleport ahead", k, &[h, o]);
                k += 1;
            }
            let (x, y) = places[r % places.len()];
            tb2::tb_body_set_transform(h, x, y, 0.0);
            tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
            if r % 2 == 1 {
                tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
            }
            step(w, "teleport load", k, &[h, o]);
            k += 1;
            load(h, &s);
            load(h, &s);
            step(w, "load twice", k, &[h, o]);
            k += 1;
        }
        let _ = tb2::raw_counts();
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("teleport/twice", &rep);
    }
}

/// 2b: records for a contact whose other shape was destroyed (body gone), then a new ball made where it was (its
/// shape likely takes the freed handle), the old records loaded again
#[test]
fn p_destroyed_shape_records() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let (h, _) = ball(w, 2.5, 0.6);
        let (o, os) = ball(w, 3.45, 0.6);
        let mut k = 0;
        for _ in 0..20 {
            tb2::tb_body_apply_force_center(h, 4.0, 0.0, 1);
            tb2::tb_body_apply_force_center(o, -4.0, 0.0, 1);
            step(w, "destroyed settle", k, &[h, o]);
            k += 1;
        }
        let s = save(h);
        assert!(s.recs.chunks(9).any(|r| r[0] as i32 == os || r[1] as i32 == os), "PROBE no record names the other ball: {:?}", s.recs);
        assert!(tb2::destroy_body(w, o));
        step(w, "destroyed gone", k, &[h]);
        k += 1;
        load(h, &s);
        for _ in 0..5 {
            step(w, "destroyed load", k, &[h]);
            k += 1;
        }
        let (n, ns) = ball(w, 3.45, 0.6);
        println!("PROBE new ball shape handle {ns} (old {os})");
        load(h, &s);
        for _ in 0..30 {
            tb2::tb_body_apply_force_center(h, 4.0, 0.0, 1);
            step(w, "destroyed reused", k, &[h, n]);
            k += 1;
        }
        let _ = tb2::raw_counts();
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("destroyed", &rep);
    }
}

/// 2d: save on one tick, the ball sleeps, load while asleep (its contacts in a sleeping set), steps, wake, steps;
/// then wake first and load the old records
#[test]
fn p_save_sleep_load() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let (h, _) = ball_f(w, 2.0, 0.6, 5);
        let (o, _) = ball_f(w, 2.96, 0.6, 5);
        let mut k = 0;
        for _ in 0..30 {
            step(w, "sleep settle", k, &[h, o]);
            k += 1;
        }
        let s = save(h);
        let mut slept = false;
        for _ in 0..600 {
            step(w, "sleep wait", k, &[h, o]);
            k += 1;
            if tb2::tb_body_is_awake(h) == 0 {
                slept = true;
                break;
            }
        }
        assert!(slept, "PROBE the ball never slept");
        // load while asleep: warm records only (no move), then a move too
        tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
        for _ in 0..3 {
            step(w, "asleep loaded", k, &[h, o]);
            k += 1;
        }
        load(h, &s);
        for _ in 0..3 {
            step(w, "asleep moved+loaded", k, &[h, o]);
            k += 1;
        }
        tb2::tb_body_set_awake(h, 1);
        for _ in 0..20 {
            step(w, "woken", k, &[h, o]);
            k += 1;
        }
        // sleep again, wake by an impulse, then load the 600-tick-old records
        for _ in 0..600 {
            step(w, "sleep wait 2", k, &[h, o]);
            k += 1;
            if tb2::tb_body_is_awake(h) == 0 {
                break;
            }
        }
        tb2::tb_body_apply_impulse(h, 0.3, 0.0, 0.0, 0.0, 1);
        step(w, "woken 2", k, &[h, o]);
        k += 1;
        load(h, &s);
        for _ in 0..60 {
            step(w, "old load", k, &[h, o]);
            k += 1;
        }
        let _ = tb2::raw_counts();
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("sleep", &rep);
    }
}

/// 2e: the browser's use: save every player, step N with predicted keys, load, step N with the true keys; N 1, 3, 10
#[test]
fn p_browser_rollback() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let ps: Vec<i32> = [(1.0f32, 0.6f32), (2.0, 0.6), (3.5, 1.5), (5.0, 0.6)].iter().map(|&(x, y)| ball(w, x, y).0).collect();
        let keys = |hs: &[i32], t: u32, alt: bool| {
            for (j, &h) in hs.iter().enumerate() {
                let d = ((t as usize + j * 3 + alt as usize * 5) % 7) as f32 - 3.0;
                tb2::tb_body_apply_force_center(h, d * 2.5, if alt && j % 2 == 0 { 6.0 } else { 0.0 }, 1);
            }
        };
        let mut k = 0;
        for n in [1u32, 3, 10] {
            for r in 0..15u32 {
                let snaps: Vec<Snap> = ps.iter().map(|&h| save(h)).collect();
                for t in 0..n {
                    keys(&ps, r * 31 + t, false);
                    step(w, "predicted", k, &ps);
                    k += 1;
                }
                for (j, &h) in ps.iter().enumerate() {
                    load(h, &snaps[j]);
                }
                for t in 0..n {
                    keys(&ps, r * 31 + t, true);
                    step(w, &format!("rollback N={n}"), k, &ps);
                    k += 1;
                }
            }
        }
        let _ = tb2::raw_counts();
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("browser", &rep);
        assert!(num(&rep, "warm-loads ") >= 4 * 45, "{rep}");
    }
}

/// the scratch scene of m4_tests with VARYING overrides (Gate2): what a floor reading the wrong buffer gets wrong
#[test]
fn p_scratch_varying_overrides() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let hs: Vec<i32> = (0..5).map(|k| ball(w, 0.8 + k as f32 * 1.1, 1.0 + (k % 2) as f32 * 1.5).0).collect();
        for (k, &h) in hs.iter().enumerate() {
            tb2::tb_body_set_velocity(h, 3.0 - k as f32 * 1.4, 2.0);
        }
        for k in 0..600u32 {
            step(w, "scratch varying", k, &hs);
        }
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("scratch-varying", &rep);
    }
}

/// 2d, records that differ from the resting ones: a sleep-on ball dropped; its warm start saved at its hardest landing
/// step; it comes to rest and sleeps; the landing's records loaded INTO THE SLEEPING BODY (no move), then woken by
/// set_awake and stepped (the solver warm-starts from what the load put in its sleeping contacts); then once more with
/// a move (set_transform while asleep re-solves first, then the load)
#[test]
fn p_sleep_load_landing_records() {
    gate2();
    unsafe {
        let w = world(0.0, -10.0);
        let _ = room(w, 6.0, 5.0);
        let (h, _) = ball_f(w, 2.0, 2.0, 5);
        let mut k = 0;
        let mut best: Option<(f32, Snap)> = None;
        for _ in 0..80 {
            step(w, "landing", k, &[h]);
            k += 1;
            let s = save(h);
            let imp = s.recs.chunks(9).map(|r| r[4].abs() + r[7].abs()).fold(0.0f32, f32::max);
            if imp > best.as_ref().map_or(0.0, |b| b.0) {
                best = Some((imp, s));
            }
        }
        // (records saved at rest carry the resting impulses; when none is above 0, the last non-empty save with its
        // first point's impulses set to 0.5 and 0.1: a predictor passes whatever floats it saved)
        let (imp, s) = match best {
            Some(b) => b,
            None => {
                let mut s = save(h);
                assert!(!s.recs.is_empty(), "PROBE the ball has no contact to save");
                s.recs[4] = 0.5;
                s.recs[5] = 0.1;
                (-1.0, s)
            }
        };
        println!("PROBE landing impulse {imp}, {} records", s.recs.len() / 9);
        for round in 0..2 {
            let mut slept = false;
            for _ in 0..900 {
                step(w, "landing sleep wait", k, &[h]);
                k += 1;
                if tb2::tb_body_is_awake(h) == 0 {
                    slept = true;
                    break;
                }
            }
            assert!(slept, "PROBE never slept (round {round})");
            if round == 0 {
                tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
            } else {
                let mut st = [0f32; 6];
                tb2::tb_body_read(h, st.as_mut_ptr());
                tb2::tb_body_set_transform(h, st[0], st[1] + 0.001, st[2]);
                tb2::tb_body_warm_load(h, s.recs.as_ptr(), (s.recs.len() / 9) as i32);
            }
            tb2::tb_body_set_awake(h, 1);
            for _ in 0..30 {
                step(w, &format!("woken after an asleep load, round {round}"), k, &[h]);
                k += 1;
            }
        }
        let rep = tb2::tee_report();
        tb2::tb_world_destroy(w);
        done("sleep-landing", &rep);
    }
}
