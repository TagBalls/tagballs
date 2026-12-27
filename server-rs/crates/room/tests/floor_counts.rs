#![cfg(feature = "tee-floor")]
use tb_room::tb2;

fn num(rep: &str, key: &str) -> u64 {
    rep.split(key).nth(1).and_then(|s| s.split(' ').next()).and_then(|s| s.parse().ok()).unwrap_or(u64::MAX)
}
fn box_pts(hx: f32, hy: f32, cx: f32, cy: f32) -> [f32; 8] {
    [hx + cx, -hy + cy, hx + cx, hy + cy, -hx + cx, hy + cy, -hx + cx, -hy + cy]
}
struct Plain;
impl tb2::Hooks for Plain {
    fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
        tb2::PS_ENABLE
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
unsafe fn ball(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.5, 0.0, 1.0, 4);
    tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 18);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.475) >= 0);
    tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
    h
}

/// counts compared at the per-body capacity's edge (the room body plus 256 balls: handle 256 doubles the per-body
/// arrays; fault F2 `while c < h` is off by one there), then at 300 more, then planted fault 18 (the floor's shapes in
/// use one high) caught at the next call
#[test]
fn counts_compared_where_live_and_fault_18_caught() {
    tb2::set_hooks(Box::leak(Box::new(Plain)) as *mut Plain as *mut dyn tb2::Hooks);
    unsafe {
        tb2::tb_set_length_units(2.5);
        let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
        assert!(w >= 0);
        tb2::tb_world_set_flags(w, 7);
        let g = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.2, 1, -1, 0, 0);
        let p = box_pts(5.0, 0.5, 4.0, -0.5);
        assert!(tb2::tb_shape_polygon(g, p.as_ptr(), 4, 0.0) >= 0);
        let mut hs = Vec::new();
        for k in 0..256 {
            hs.push(ball(w, 0.6 + (k % 12) as f32 * 0.6, 0.6 + (k / 12) as f32 * 0.2));
        }
        assert_eq!(*hs.last().unwrap(), 256, "the 257th body takes handle 256");
        let c = tb2::raw_counts();
        println!("counts at 257 bodies: {c:?}");
        let rep = tb2::tee_report();
        assert_eq!(num(&rep, "counts-shared "), 0, "the compare was skipped: {rep}");
        assert_eq!(num(&rep, "counts-compared "), 1, "{rep}");
        assert_eq!(tb2::tee_first_diff(), None, "counts at 257 bodies: {rep}");
        for k in 0..300 {
            let _ = ball(w, 0.6 + (k % 12) as f32 * 0.6, 6.0 + (k / 12) as f32 * 0.2);
        }
        for _ in 0..10 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
        }
        let _ = tb2::raw_counts();
        assert_eq!(tb2::tee_first_diff(), None, "counts at 557 bodies: {}", tb2::tee_report());
        tb_room::floor::plant_fault(18);
        let _ = tb2::counts();
        tb_room::floor::plant_fault(0);
        let rep = tb2::tee_report();
        assert_eq!(num(&rep, "counts-compared "), 3, "{rep}");
        assert!(rep.contains("call.return=1"), "planted fault 18 not caught: {rep}");
        println!("counts: {rep}");
        tb2::tb_world_destroy(w);
    }
}
