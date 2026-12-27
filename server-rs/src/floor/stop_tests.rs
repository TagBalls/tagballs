// Tests of the floor solver (ours).
//! Port M4 (plan section 0 item 12): a piece the floor lacks stops its own room only. Each class of floor stop is
//! played in one world inside `panics::in_room` (as the server calls a room), beside a second world on the same thread
//! (rooms share a thread): the stop is caught as that room's, says "floor-only:", and the other world keeps stepping.

#[cfg(floor_only)]
use crate::panics;
use crate::tb2;

#[cfg(floor_only)]
const SKIN: f32 = crate::world::SKIN as f32;
#[cfg(floor_only)]
unsafe fn world() -> i32 {
    tb2::tb_set_length_units(2.5);
    let w = tb2::tb_world_create(0.0, -10.0, 60.0, 40.0, 7.5, 2.5, 300.0, 1, 0);
    assert!(w >= 0);
    tb2::tb_world_set_flags(w, 7);
    w
}
#[cfg(floor_only)]
unsafe fn ground(w: i32) {
    let b = tb2::tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
    tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
    let p = [20.0, -1.0, 20.0, 0.0, -20.0, 0.0, -20.0, -1.0];
    assert!(tb2::tb_shape_polygon(b, p.as_ptr(), 4, SKIN) >= 0);
}
#[cfg(floor_only)]
unsafe fn ball(w: i32, x: f32, y: f32) -> i32 {
    let h = tb2::tb_body_create(w, 2, x, y, 0.0, 0.3, 0.3, 1.0, 1);
    tb2::tb_def(1.0, 0.3, 0.2, 1, -1, 0, 0);
    assert!(tb2::tb_shape_circle(h, 0.0, 0.0, 0.5) >= 0);
    h
}
#[cfg(floor_only)]
fn y_of(h: i32) -> f32 {
    let mut o = [0f32; 16];
    unsafe { tb2::tb_body_read(h, o.as_mut_ptr()) };
    o[1]
}
/// the other room: a ball falling onto the ground, stepped before and after the stop
#[cfg(floor_only)]
fn other_room_lives(stop: impl FnOnce()) {
    let (wb, b) = unsafe {
        let w = world();
        ground(w);
        (w, ball(w, 0.0, 5.0))
    };
    unsafe { tb2::tb_world_step(wb, 1.0 / 60.0, 4) };
    let y0 = y_of(b);
    let r = panics::in_room(7, stop);
    let c = r.err().expect("the floor stop is a caught panic");
    assert_eq!(c.room, Some(7), "the stop is the room's own: {}", c.msg);
    assert!(c.msg.contains("floor-only:"), "the stop names the floor: {}", c.msg);
    for _ in 0..20 {
        unsafe { tb2::tb_world_step(wb, 1.0 / 60.0, 4) };
    }
    assert!(y_of(b) < y0, "the other room's ball still falls after the stop ({} then {})", y0, y_of(b));
}

#[cfg(floor_only)]
#[test]
fn floor_stop_capsule_against_capsule_ends_only_its_room() {
    other_room_lives(|| unsafe {
        let w = world();
        ground(w);
        let a = tb2::tb_body_create(w, 0, 0.0, 2.0, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
        assert!(tb2::tb_shape_capsule(a, -2.0, 0.0, 2.0, 0.0, 0.3) >= 0);
        let b = tb2::tb_body_create(w, 2, 0.0, 3.0, 0.0, 0.0, 0.0, 1.0, 1);
        tb2::tb_def(1.0, 0.5, 0.1, 1, -1, 0, 0);
        assert!(tb2::tb_shape_capsule(b, -1.0, 0.0, 1.0, 0.0, 0.3) >= 0);
        for _ in 0..120 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
        }
    });
}

#[cfg(floor_only)]
#[test]
fn floor_stop_joint_between_sleeping_sets_ends_only_its_room() {
    other_room_lives(|| unsafe {
        let w = world();
        ground(w);
        let a = ball(w, -3.0, 0.5);
        let b = ball(w, 3.0, 0.5);
        for _ in 0..600 {
            tb2::tb_world_step(w, 1.0 / 60.0, 4);
            if tb2::tb_body_is_awake(a) == 0 && tb2::tb_body_is_awake(b) == 0 {
                break;
            }
        }
        assert!(tb2::tb_body_is_awake(a) == 0 && tb2::tb_body_is_awake(b) == 0, "both pieces asleep first");
        tb2::tb_joint_weld(a, b, 3.0, 0.0, -3.0, 0.0, 0.0, 0);
        tb2::tb_world_step(w, 1.0 / 60.0, 4);
    });
}

#[cfg(floor_only)]
#[test]
fn floor_stop_unported_call_ends_only_its_room() {
    other_room_lives(|| unsafe {
        let w = world();
        let a = ball(w, 0.0, 2.0);
        tb2::tb_body_set_type(a, 1);
    });
}

/// planted fault (M4 "the room must log its backend"): the default build's engine is the floor; a build that links
/// today's engine (compare tool, features tee-floor/box2d) names box2d and is checked by the mirror test below
#[cfg(floor_only)]
#[test]
fn the_room_engine_is_the_floor() {
    assert_eq!(tb2::ENGINE, "floor");
}

/// mirror: the compare-tool build links today's engine on purpose and must say so
#[cfg(not(floor_only))]
#[test]
fn the_compare_build_engine_is_box2d() {
    assert_eq!(tb2::ENGINE, "box2d");
}
