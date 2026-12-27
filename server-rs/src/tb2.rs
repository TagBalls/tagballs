//! The native physics: Box2D v3.2.0 + tb2.c (build.rs), the same calls src/shared/b2/native.ts makes into tb2.wasm.
//! Callbacks from inside a step come to the `Hooks` set with `set_hooks`.
#![allow(dead_code)]
use std::os::raw::{c_float as f, c_int as i};

/// The engine this build's room runs on, said once at start (main.rs) and in /healthz feats as `floor-engine`.
#[cfg(floor_only)]
pub const ENGINE: &str = "floor";
#[cfg(not(floor_only))]
pub const ENGINE: &str = "box2d";

// (cfg floor_only, the default since the switch (port M4; crates/room/build.rs, unless feature `box2d`), M4 surface item 8: no C engine is built or linked, build.rs; every call below is the floor's,
// src/floor/, by the same name; the helpers after the list, hooks, trap, scratch, destroy guards and guard::enter, are
// shared. A call the floor does not have panics naming it: Floor::unimplemented)
#[cfg(floor_only)]
pub use crate::floor::{
    tb_body_apply_angular_impulse, tb_body_apply_force, tb_body_apply_force_center, tb_body_apply_impulse, tb_body_apply_torque, tb_body_contacts, tb_body_create,
    tb_body_destroy, tb_body_enable, tb_body_is_awake, tb_body_mass, tb_body_read, tb_body_reset_mass, tb_body_set_angular_velocity, tb_body_set_awake, tb_body_set_bullet,
    tb_body_set_damping, tb_body_set_fixed_rotation, tb_body_set_gravity_scale, tb_body_set_mass, tb_body_set_recycling, tb_body_set_rest_rule, tb_body_set_sleep,
    tb_body_set_sleep_threshold, tb_body_set_transform, tb_body_set_type, tb_body_set_velocity, tb_body_warm_load, tb_body_warm_save, tb_body_world, tb_counts, tb_def,
    tb_joint_destroy, tb_joint_prismatic, tb_joint_revolute, tb_joint_weld, tb_prismatic_motor, tb_prismatic_translation, tb_read_bodies, tb_revolute_angle,
    tb_revolute_limits, tb_revolute_motor, tb_scratch, tb_set_length_units, tb_shape_capsule, tb_shape_circle, tb_shape_destroy, tb_shape_polygon, tb_shape_segment,
    tb_shape_set_density, tb_shape_set_fast, tb_shape_set_filter, tb_shape_set_material, tb_shape_set_presolve, tb_shape_set_tangent_speed, tb_shape_world,
    tb_world_counters, tb_world_destroy, tb_world_restitution_threshold, tb_world_restore, tb_world_set_flags, tb_world_set_gravity, tb_world_set_rigid_damping,
    tb_world_snapshot, tb_world_tuning, tb_world_warm_starting,
};
#[cfg(all(floor_only, not(any(test, tb2_guard_or_dbg))))]
pub use crate::floor::{tb_world_create, tb_world_query, tb_world_raycast, tb_world_step, tb_world_step_read};
#[cfg(all(floor_only, any(test, tb2_guard_or_dbg)))]
use crate::floor::{
    tb_world_create as raw_world_create, tb_world_query as raw_world_query, tb_world_raycast as raw_world_raycast, tb_world_step as raw_world_step,
    tb_world_step_read as raw_world_step_read,
};

#[cfg(not(floor_only))]
extern "C" {
    pub fn tb_scratch() -> *mut f;
    pub fn tb_set_length_units(u: f);
    #[cfg(not(any(test, tb2_guard_or_dbg)))] pub fn tb_world_create(gx: f, gy: f, hertz: f, damping: f, push_max: f, rest_threshold: f, max_speed: f, sleep: i, continuous: i) -> i; #[cfg(any(test, tb2_guard_or_dbg))] #[link_name = "tb_world_create"] fn raw_world_create(gx: f, gy: f, hertz: f, damping: f, push_max: f, rest_threshold: f, max_speed: f, sleep: i, continuous: i) -> i;
    pub fn tb_world_destroy(w: i);
    pub fn tb_world_set_flags(w: i, flags: i);
    pub fn tb_world_set_rigid_damping(w: i, zeta: f);
    #[cfg(not(any(test, tb2_guard_or_dbg)))] pub fn tb_world_step(w: i, dt: f, substeps: i); #[cfg(any(test, tb2_guard_or_dbg))] #[link_name = "tb_world_step"] fn raw_world_step(w: i, dt: f, substeps: i);
    #[cfg(not(any(test, tb2_guard_or_dbg)))] pub fn tb_world_step_read(w: i, dt: f, substeps: i, hs: *const i, n: i, out: *mut f); #[cfg(any(test, tb2_guard_or_dbg))] #[link_name = "tb_world_step_read"] fn raw_world_step_read(w: i, dt: f, substeps: i, hs: *const i, n: i, out: *mut f);
    pub fn tb_world_set_gravity(w: i, gx: f, gy: f);
    pub fn tb_world_tuning(w: i, hertz: f, damping: f, push_max: f);
    pub fn tb_world_restitution_threshold(w: i, v: f);
    pub fn tb_world_warm_starting(w: i, on: i);
    pub fn tb_world_counters(w: i, out: *mut i);
    pub fn tb_counts(out: *mut i);
    pub fn tb_body_create(w: i, ty: i, x: f, y: f, angle: f, lin: f, ang: f, gs: f, flags: i) -> i;
    pub fn tb_body_destroy(h: i);
    pub fn tb_body_world(h: i) -> i;
    pub fn tb_shape_world(h: i) -> i;
    pub fn tb_read_bodies(hs: *const i, n: i, out: *mut f);
    pub fn tb_body_read(h: i, out: *mut f);
    pub fn tb_body_set_transform(h: i, x: f, y: f, angle: f);
    pub fn tb_body_set_velocity(h: i, vx: f, vy: f);
    pub fn tb_body_set_angular_velocity(h: i, w: f);
    pub fn tb_body_apply_impulse(h: i, ix: f, iy: f, px: f, py: f, wake: i);
    pub fn tb_body_apply_force(h: i, fx: f, fy: f, px: f, py: f, wake: i);
    pub fn tb_body_apply_force_center(h: i, fx: f, fy: f, wake: i);
    pub fn tb_body_apply_torque(h: i, t: f, wake: i);
    pub fn tb_body_apply_angular_impulse(h: i, t: f, wake: i);
    pub fn tb_body_set_damping(h: i, lin: f, ang: f);
    pub fn tb_body_set_gravity_scale(h: i, g: f);
    pub fn tb_body_set_type(h: i, ty: i);
    pub fn tb_body_enable(h: i, on: i);
    pub fn tb_body_set_awake(h: i, on: i);
    pub fn tb_body_is_awake(h: i) -> i;
    pub fn tb_body_set_sleep_threshold(h: i, v: f);
    pub fn tb_body_set_rest_rule(h: i, on: i);
    pub fn tb_body_set_bullet(h: i, on: i);
    pub fn tb_body_set_sleep(h: i, on: i);
    pub fn tb_body_set_recycling(h: i, on: i);
    pub fn tb_body_set_fixed_rotation(h: i, on: i);
    pub fn tb_body_mass(h: i, out: *mut f);
    pub fn tb_body_set_mass(h: i, mass: f, cx: f, cy: f, inertia: f);
    pub fn tb_body_reset_mass(h: i);
    pub fn tb_body_contacts(h: i, out: *mut f, cap: i) -> i;
    pub fn tb_body_warm_save(h: i, out: *mut f, cap: i) -> i;
    pub fn tb_body_warm_load(h: i, recs: *const f, n: i);
    pub fn tb_def(density: f, friction: f, restitution: f, cat: i, mask: i, group: i, flags: i);
    pub fn tb_shape_circle(b: i, cx: f, cy: f, r: f) -> i;
    pub fn tb_shape_capsule(b: i, x1: f, y1: f, x2: f, y2: f, r: f) -> i;
    pub fn tb_shape_segment(b: i, x1: f, y1: f, x2: f, y2: f) -> i;
    pub fn tb_shape_polygon(b: i, pts: *const f, n: i, radius: f) -> i;
    pub fn tb_shape_destroy(h: i, update_mass: i);
    pub fn tb_shape_set_material(h: i, friction: f, restitution: f);
    pub fn tb_shape_set_filter(h: i, cat: i, mask: i, group: i);
    pub fn tb_shape_set_density(h: i, d: f, update_mass: i);
    pub fn tb_shape_set_presolve(h: i, on: i);
    pub fn tb_shape_set_fast(h: i, on: i);
    pub fn tb_shape_set_tangent_speed(h: i, s: f);
    #[cfg(not(any(test, tb2_guard_or_dbg)))] pub fn tb_world_raycast(w: i, x: f, y: f, dx: f, dy: f, cat: i, mask: i); #[cfg(any(test, tb2_guard_or_dbg))] #[link_name = "tb_world_raycast"] fn raw_world_raycast(w: i, x: f, y: f, dx: f, dy: f, cat: i, mask: i);
    #[cfg(not(any(test, tb2_guard_or_dbg)))] pub fn tb_world_query(w: i, x0: f, y0: f, x1: f, y1: f, cat: i, mask: i); #[cfg(any(test, tb2_guard_or_dbg))] #[link_name = "tb_world_query"] fn raw_world_query(w: i, x0: f, y0: f, x1: f, y1: f, cat: i, mask: i);
    pub fn tb_joint_revolute(a: i, b: i, ax: f, ay: f, bx: f, by: f, ref_angle: f, limit: i, lo: f, hi: f, motor: i, speed: f, max_torque: f, collide: i) -> i;
    pub fn tb_joint_prismatic(a: i, b: i, ax: f, ay: f, bx: f, by: f, axis_angle: f, ref_angle: f, limit: i, lo: f, hi: f, motor: i, speed: f, max_force: f, collide: i) -> i;
    pub fn tb_joint_weld(a: i, b: i, ax: f, ay: f, bx: f, by: f, ref_angle: f, collide: i) -> i;
    pub fn tb_joint_destroy(h: i);
    pub fn tb_revolute_angle(h: i) -> f;
    pub fn tb_revolute_motor(h: i, on: i, speed: f, max_torque: f);
    pub fn tb_revolute_limits(h: i, on: i, lo: f, hi: f);
    pub fn tb_prismatic_translation(h: i) -> f;
    pub fn tb_prismatic_motor(h: i, on: i, speed: f, max_force: f);
    pub fn tb_world_snapshot(w: i, buf: *mut u8, cap: i) -> i;
    pub fn tb_world_restore(w: i, buf: *const u8, n: i) -> i;
}

pub const PS_ENABLE: i32 = 1;
pub const PS_FRICTION: i32 = 2;
pub const PS_RESTITUTION: i32 = 4;
pub const PS_TANGENT: i32 = 8;
pub const PS_KEEP_SPEC: i32 = 16;
pub const PS_RIGID: i32 = 32;
pub const PS_NO_WARM: i32 = 64;
/// (tb2.c, the corner fix) the solver takes the contact's normal, point and separation from scratch 12 to 16
pub const PS_NORMAL: i32 = 128;

/// What the module calls back during a step (native.ts's env imports).
pub trait Hooks {
    fn presolve(&mut self, w: i32, a: i32, b: i32) -> i32;
    fn precont(&mut self, w: i32, a: i32, b: i32, px: f32, py: f32, nx: f32, ny: f32) -> bool;
    fn ray(&mut self, s: i32, px: f32, py: f32, nx: f32, ny: f32, fr: f32) -> f32;
    fn query(&mut self, s: i32) -> bool;
}

thread_local! {
    /// (each thread's own: a world steps on the thread that made it, and Box2D calls back on it)
    static HOOKS: std::cell::Cell<Option<*mut dyn Hooks>> = const { std::cell::Cell::new(None) };
}
/// The hooks for calls from now on, on this thread (the room loop owns the physics).
/// tb2.c tb_counts as /healthz's `tb2`: {"worlds": n, "bodies": [in use, length, capacity], "shapes": [..], "joints": [..]}
pub fn counts() -> serde_json::Value {
    let c = raw_counts();
    serde_json::json!({ "worlds": c[0], "bodies": [c[1], c[2], c[3]], "shapes": [c[4], c[5], c[6]], "joints": [c[7], c[8], c[9]] })
}
pub unsafe fn destroy_body(w: i, h: i) -> bool {
    if h < 0 {
        return false;
    }
    let ok = unsafe { tb_body_world(h) } == w;
    debug_assert!(ok, "tb2: body {h} destroyed by world {w}, not its own");
    if ok {
        unsafe { tb_body_destroy(h) };
    }
    ok
}
pub unsafe fn destroy_shape(w: i, h: i, update_mass: i) -> bool {
    if h < 0 {
        return false;
    }
    let ok = unsafe { tb_shape_world(h) } == w;
    debug_assert!(ok, "tb2: shape {h} destroyed by world {w}, not its own");
    if ok {
        unsafe { tb_shape_destroy(h, update_mass) };
    }
    ok
}
/// tb2.c tb_counts: worlds in use; bodies, shapes, joints each in use, length, capacity; the per-body arrays' capacity
pub fn raw_counts() -> [i; 11] {
    let mut c = [0 as i; 11];
    unsafe { tb_counts(c.as_mut_ptr()) };
    c
}
pub fn set_hooks(h: *mut dyn Hooks) {
    HOOKS.set(Some(h));
}
/// the hooks set now on this thread (a caller with its own hooks for one call puts these back after: brain_rs s2_egg.rs)
pub fn hooks_now() -> Option<*mut dyn Hooks> {
    HOOKS.get()
}
/// put back hooks taken with hooks_now
pub fn hooks_put(h: Option<*mut dyn Hooks>) {
    HOOKS.set(h);
}
fn hooks() -> &'static mut dyn Hooks {
    unsafe { &mut *HOOKS.get().expect("tb2 hooks not set") }
}
pub fn scratch() -> &'static mut [f32] {
    unsafe { std::slice::from_raw_parts_mut(tb_scratch(), 64) }
}

// A panic in a callback must not unwind into Box2D's C (Rust aborts the process at an `extern "C"` edge anyway, and
// C's frames would be left half done): `trap` catches it, the rest of the step's callbacks answer their plain default
// (the world is thrown away after), and `rethrow` raises it again in Rust once the C call is back (panics.rs).
thread_local! {
    static TRAPPED: std::cell::RefCell<Option<Box<dyn std::any::Any + Send>>> = const { std::cell::RefCell::new(None) };
    static TRAPPING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}
fn trap<T>(dflt: T, f: impl FnOnce() -> T) -> T {
    if TRAPPING.get() {
        return dflt;
    }
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(v) => v,
        Err(p) => {
            TRAPPING.set(true);
            TRAPPED.with(|t| *t.borrow_mut() = Some(p));
            dflt
        }
    }
}
/// after a C call that may call back (a step, a ray, a query): a panic held by a callback, raised again here
#[inline]
pub fn rethrow() {
    if TRAPPING.get() {
        TRAPPING.set(false);
        if let Some(p) = TRAPPED.with(|t| t.borrow_mut().take()) {
            std::panic::resume_unwind(p);
        }
    }
}
/// tools/panic-check.ts: a panic inside a physics callback, when armed (panics.rs; never on a box)
#[inline]
fn test_ffi() {
    if crate::panics::FFI_ARMED.load(std::sync::atomic::Ordering::Relaxed) {
        crate::panics::FFI_ARMED.store(false, std::sync::atomic::Ordering::Relaxed);
        crate::panics::FFI_FIRED.store(true, std::sync::atomic::Ordering::Relaxed);
        panic!("test panic in a physics callback (TB_TEST_PANIC)");
    }
}

#[no_mangle]
pub extern "C" fn tb_js_presolve(w: i, a: i, b: i) -> i {
    let _cb = crate::sendprof::t(crate::sendprof::CB_PRE);
    trap(0, || {
        test_ffi();
        hooks().presolve(w, a, b)
    })
}
#[no_mangle]
pub extern "C" fn tb_js_precont(w: i, a: i, b: i, px: f, py: f, nx: f, ny: f) -> i {
    let _cb = crate::sendprof::t(crate::sendprof::CB_CONT);
    trap(0, || {
        test_ffi();
        hooks().precont(w, a, b, px, py, nx, ny) as i
    })
}
#[no_mangle]
pub extern "C" fn tb_js_ray(s: i, px: f, py: f, nx: f, ny: f, fr: f) -> f {
    let _cb = crate::sendprof::t(crate::sendprof::CB_RAY);
    // (0 ends the ray)
    trap(0.0, || hooks().ray(s, px, py, nx, ny, fr))
}
#[no_mangle]
pub extern "C" fn tb_js_query(s: i) -> i {
    let _cb = crate::sendprof::t(crate::sendprof::CB_QUERY);
    // (0 ends the query)
    trap(0, || hooks().query(s) as i)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// two overlapping balls with pre-solve on; the first `n` callbacks answer, then one panics
    struct Boom(u32);
    impl Hooks for Boom {
        fn presolve(&mut self, _: i32, _: i32, _: i32) -> i32 {
            if self.0 == 0 {
                panic!("boom in a callback");
            }
            self.0 -= 1;
            PS_ENABLE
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
    /// steps a world and returns how many pre-solve calls answered (Boom's budget less what's left)
    fn world_with(h: &mut Boom) -> i32 {
        unsafe {
            let w = tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0);
            for x in [0.0f32, 0.3] {
                let b = tb_body_create(w, 2, x, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
                tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 2);
                tb_shape_circle(b, 0.0, 0.0, 0.5);
            }
            set_hooks(h as *mut dyn Hooks);
            for _ in 0..5 {
                tb_world_step(w, 1.0 / 60.0, 4);
                rethrow();
            }
            w
        }
    }
    /// Box2D refuses a capsule or a segment whose ends are within its linear slop and answers its null id: no handle
    /// (-1), and the calls that take a shape do nothing with -1 (tb2.c finishShape; incident
    /// tb2-null-shape: the null id got a handle and was written through)
    #[test]
    fn refused_shape_has_no_handle() {
        unsafe {
            tb_set_length_units(2.5);
            let w = tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0);
            let b = tb_body_create(w, 0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 1);
            tb_def(0.0, 0.5, 0.2, 1, 0xffff, 0, 0);
            let first = tb_shape_capsule(b, 0.0, 0.0, 1.0, 0.0, 0.01);
            assert!(first >= 0);
            // (0.0125 tiles is the slop at 2.5 length units)
            assert_eq!(tb_shape_capsule(b, 0.0, 0.0, 0.012, 0.0, 0.01), -1);
            assert_eq!(tb_shape_segment(b, 3.0, 3.0, 3.0, 3.001), -1);
            assert_eq!(tb_shape_circle(b, 0.0, 0.0, f32::NAN), -1);
            tb_shape_set_fast(-1, 1);
            tb_shape_set_filter(-1, 1, 1, 0);
            tb_shape_set_material(-1, 0.0, 0.0);
            tb_shape_set_density(-1, 1.0, 0);
            tb_shape_set_presolve(-1, 1);
            tb_shape_set_tangent_speed(-1, 1.0);
            tb_shape_destroy(-1, 0);
            // (just over the slop: a shape)
            let next = tb_shape_capsule(b, 0.0, 0.0, 0.013, 0.0, 0.01);
            assert!(next >= 0 && next != first);
            tb_world_destroy(w);
        }
    }
    #[test]
    fn stale_destroy_leaves_another_worlds_object() {
        unsafe {
            tb_set_length_units(2.5);
            let a = tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0);
            let b = tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0);
            tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 2);
            let ba = tb_body_create(a, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
            let sa = tb_shape_circle(ba, 0.0, 0.0, 0.5);
            assert_eq!((tb_body_world(ba), tb_shape_world(sa)), (a, a));
            assert!(destroy_body(a, ba));
            assert_eq!((tb_body_world(ba), tb_shape_world(sa)), (-1, -1), "freed with its body");
            // (the freed handles are the next ones made: now world b's)
            let bb = tb_body_create(b, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
            let sb = tb_shape_circle(bb, 0.0, 0.0, 0.5);
            assert_eq!((bb, sb), (ba, sa), "handles reused");
            assert_eq!((tb_body_world(bb), tb_shape_world(sb)), (b, b));
            let quiet = |f: &dyn Fn() -> bool| if cfg!(debug_assertions) { std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f())).unwrap_or(false) } else { f() };
            assert!(!quiet(&|| destroy_shape(a, sb, 0)) && !quiet(&|| destroy_body(a, bb)), "a stale destroy from world a");
            assert_eq!((tb_body_world(bb), tb_shape_world(sb)), (b, b), "world b's objects still there");
            assert!(destroy_shape(b, sb, 0) && tb_shape_world(sb) == -1);
            tb_body_destroy(bb);
            tb_body_destroy(bb);
            assert_eq!(tb_body_world(bb), -1, "a second destroy of a free handle does nothing");
            tb_world_destroy(a);
            tb_world_destroy(b);
        }
    }
    /// Box2D refuses a body whose place or damping is not a finite number (its null id): no handle (-1); calls on -1
    /// do nothing, a shape asked on it is refused, a read answers zeros (tb2.c tb_body_create)
    #[test]
    fn refused_body_has_no_handle() {
        unsafe {
            tb_set_length_units(2.5);
            let w = tb_world_create(0.0, 0.0, 30.0, 10.0, 3.0, 1.0, 400.0, 0, 0);
            assert_eq!(tb_body_create(w, 2, f32::NAN, 0.0, 0.0, 0.0, 0.0, 1.0, 0), -1);
            assert_eq!(tb_body_create(w, 2, 0.0, 0.0, 0.0, -1.0, 0.0, 1.0, 0), -1);
            tb_body_set_transform(-1, 1.0, 1.0, 0.0);
            tb_body_set_velocity(-1, 1.0, 1.0);
            tb_body_set_damping(-1, 0.1, 0.1);
            tb_body_apply_impulse(-1, 1.0, 0.0, 0.0, 0.0, 1);
            tb_body_enable(-1, 0);
            tb_body_set_mass(-1, 1.0, 0.0, 0.0, 0.0);
            assert_eq!(tb_body_is_awake(-1), 0);
            tb_def(1.0, 0.5, 0.2, 1, 0xffff, 0, 2);
            assert_eq!(tb_shape_circle(-1, 0.0, 0.0, 0.5), -1);
            let mut out = [1f32; 6];
            tb_body_read(-1, out.as_mut_ptr());
            assert_eq!(out, [0f32; 6]);
            let mut buf = [0f32; 13];
            assert_eq!(tb_body_contacts(-1, buf.as_mut_ptr(), 1), 0);
            tb_body_destroy(-1);
            let b = tb_body_create(w, 2, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0);
            assert!(b >= 0);
            assert_eq!(tb_joint_revolute(-1, b, 0.0, 0.0, 0.0, 0.0, 0.0, 0, 0.0, 0.0, 0, 0.0, 0.0, 0), -1);
            tb_world_destroy(w);
        }
    }
    /// a panic in a callback never unwinds through Box2D's C: held, the step finishes, raised again after it; the world
    /// is freed and a new one steps as before (panics.rs)
    #[test]
    fn tb2_callback_panic() {
        let mut quiet = Boom(u32::MAX);
        let w = world_with(&mut quiet);
        assert!(quiet.0 < u32::MAX, "pre-solve was called");
        unsafe { tb_world_destroy(w) };
        let mut boom = Boom(2);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| world_with(&mut boom)));
        let msg = r.err().and_then(|p| p.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or_default();
        assert_eq!(msg, "boom in a callback");
        let mut again = Boom(u32::MAX);
        let w = world_with(&mut again);
        assert!(again.0 < u32::MAX, "a new world steps and calls back");
        unsafe { tb_world_destroy(w) };
    }
}

// tb2.c's tables (bodies, shapes, joints, worlds, scratch, contact data) are process-wide and unlocked: every call into
// it must come from one thread at a time. The server calls it from its room loop only. Debug and test builds wrap the
// calls that start physics work (a world made, stepped, ray cast or queried; every other call needs a world first):
// the first such call on a thread takes one process-wide lock, held until that thread ends (guard below), so tests
// that use it run one at a time in every crate that links it. cfg tb2_guard_or_dbg (crates/room/build.rs: debug assertions on, or feature
// tb2-guard, set from tb-rooms', tb-brain's and rl-env's dev-dependencies) does it in their release test builds. A server's release build keeps the plain extern lines above and none of this (the same code, data and debug tables; tb2-guard-01).
#[cfg(any(test, tb2_guard_or_dbg))]
#[inline]
pub unsafe fn tb_world_create(gx: f, gy: f, hertz: f, damping: f, push_max: f, rest_threshold: f, max_speed: f, sleep: i, continuous: i) -> i {
    guard::enter();
    raw_world_create(gx, gy, hertz, damping, push_max, rest_threshold, max_speed, sleep, continuous)
}
#[cfg(any(test, tb2_guard_or_dbg))]
#[inline]
pub unsafe fn tb_world_step(w: i, dt: f, substeps: i) {
    guard::enter();
    raw_world_step(w, dt, substeps)
}
#[cfg(any(test, tb2_guard_or_dbg))]
#[inline]
pub unsafe fn tb_world_step_read(w: i, dt: f, substeps: i, hs: *const i, n: i, out: *mut f) {
    guard::enter();
    raw_world_step_read(w, dt, substeps, hs, n, out)
}
#[cfg(any(test, tb2_guard_or_dbg))]
#[inline]
pub unsafe fn tb_world_raycast(w: i, x: f, y: f, dx: f, dy: f, cat: i, mask: i) {
    guard::enter();
    raw_world_raycast(w, x, y, dx, dy, cat, mask)
}
#[cfg(any(test, tb2_guard_or_dbg))]
#[inline]
pub unsafe fn tb_world_query(w: i, x0: f, y0: f, x1: f, y1: f, cat: i, mask: i) {
    guard::enter();
    raw_world_query(w, x0, y0, x1, y1, cat, mask)
}
#[cfg(any(test, tb2_guard_or_dbg))]
mod guard {
    pub fn enter() {
        use std::sync::{Mutex, MutexGuard, TryLockError};
        static LOCK: Mutex<()> = Mutex::new(());
        thread_local! {
            static HELD: std::cell::RefCell<Option<MutexGuard<'static, ()>>> = const { std::cell::RefCell::new(None) };
        }
        HELD.with(|h| {
            let mut h = h.borrow_mut();
            if h.is_some() {
                return;
            }
            let t0 = std::time::Instant::now();
            let mut said = false;
            loop {
                match LOCK.try_lock() {
                    Ok(g) => break *h = Some(g),
                    Err(TryLockError::Poisoned(e)) => break *h = Some(e.into_inner()),
                    Err(TryLockError::WouldBlock) => {
                        if !said && t0.elapsed().as_secs() >= 30 {
                            said = true;
                            eprintln!("tb2: {:?} has waited 30 s for the physics, held by another thread (tb2.c's tables are process-wide and unlocked)", std::thread::current().name());
                        }
                        std::thread::sleep(std::time::Duration::from_millis(2));
                    }
                }
            }
        });
    }
}
