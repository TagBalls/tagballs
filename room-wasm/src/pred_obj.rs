//! The page's side objects on the predictor (pred-rs, batch 12; server-rs predict_obj.rs). The egg's and Volleyball's
//! worlds are their own (no `pred_open` needed: a page that follows the server still flies them); each call's numbers
//! come back as f64s at room_out, their count returned.
//! - `pred_egg_open()` (buffer: JSON {map, base}, pred_open's; the base as the page's createWorld(map) has it: the
//!   default numbers, no rules): 0 the egg, 1 Frisbee's disc, 2 Basketball's ball; -1 a bad message, -2 a map without
//!   one. `pred_egg_close()`.
//! - `pred_egg_set(on, x, y, angle, vx, vy, w)`: the body as the page has it now (off; or on, here, at this speed and
//!   spin), before a `go`; each part a no-op where it is what the last tick left.
//! - `pred_egg_go(n, since, hit)`: n ticks; `since` the throw's ticks in the air so far (-1: no flight), `hit` 1 when
//!   it has hit a wall. A row a tick (`pred_egg_row()` f64s, predict_obj.rs EGG_ROW: on, x, y, angle, vx, vy, w,
//!   landed, since, hit, touches begun, then two of them: has a point, x, y).
//! - `pred_egg_throw(x, y, dx, dy)`: where a throw from (x, y) along the unit (dx, dy) starts: x, y.
//! - `pred_volley_open()` (the same buffer): 0, -1, -2. `pred_volley_close()`.
//! - `pred_volley_set(on, x, y, angle, vx, vy, w, gravity)`: the ball as the page has it now, and its share of gravity
//!   (read only while it is on).
//! - `pred_volley_go(tick, balls, last, waiting)` (buffer: f64s, `balls` times id, x, y, vx, vy, r, alive, then `last`
//!   times id, tick): one tick and the hit. One row (`pred_volley_row()` f64s, VOLLEY_ROW: on, x, y, angle, vx, vy, w,
//!   gravity, who hit it).
//! - `pred_bb_sf(sf)`: Boostball's big ball's surface flag as the page set it (with pred_bb). `pred_bb_step()`: after a
//!   step (pred_open's predictor), the room's bbStep in place of the page's: the big ball's z, vz, sf, drag, x, y,
//!   angle, vx, vy, the count of balls that touched it (and those a goal's shockwave threw, score-blast: pred_bb_goal),
//!   then each one's id, x, y, vx, vy, z, vz (z, vz as the page's
//!   Air has them; vz NaN: a ball gone). Nothing (0) when the big ball isn't Boostball's.
//! - `pred_obj_freeze(on)`: rs-pred-test's control: the egg's and the volleyball's worlds stop stepping.
use super::{buf, buf_f64, hook, out, pred, room, Value};
use room::predict_obj::{PredObj, EGG_ROW, VOLLEY_ROW};

static mut EGG: Option<PredObj> = None;
static mut VOLLEY: Option<PredObj> = None;

fn f64s(v: &[f64]) -> u32 {
    out(v.iter().flat_map(|x| x.to_le_bytes()).collect()) / 8
}
fn open(slot: *mut Option<PredObj>, make: fn(&Value, &Value) -> Option<PredObj>) -> i32 {
    hook();
    let Ok(js) = serde_json::from_slice::<Value>(buf()) else { return -1 };
    if !js["map"].is_object() || !js["base"].is_object() {
        return -1;
    }
    let o = make(&js["map"], &js["base"]);
    let r = o.as_ref().map_or(-2, |o| o.egg_kind() as i32);
    unsafe { *slot = o };
    r
}
fn egg() -> &'static mut PredObj {
    unsafe { (*std::ptr::addr_of_mut!(EGG)).as_mut() }.expect("pred_egg_open first")
}
fn volley() -> &'static mut PredObj {
    unsafe { (*std::ptr::addr_of_mut!(VOLLEY)).as_mut() }.expect("pred_volley_open first")
}

#[no_mangle]
pub extern "C" fn pred_egg_open() -> i32 {
    open(std::ptr::addr_of_mut!(EGG), PredObj::open_egg)
}
#[no_mangle]
pub extern "C" fn pred_egg_close() {
    unsafe { EGG = None };
}
#[no_mangle]
pub extern "C" fn pred_egg_set(on: u32, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64) {
    egg().set(on != 0, x, y, a, vx, vy, w);
}
#[no_mangle]
pub extern "C" fn pred_egg_go(n: u32, since: i32, hit: u32) -> u32 {
    let e = egg();
    e.go(n, since, hit != 0);
    f64s(&e.out)
}
#[no_mangle]
pub extern "C" fn pred_egg_row() -> u32 {
    EGG_ROW as u32
}
#[no_mangle]
pub extern "C" fn pred_egg_throw(x: f64, y: f64, dx: f64, dy: f64) -> u32 {
    let (x, y) = egg().throw_start(x, y, dx, dy);
    f64s(&[x, y])
}
#[no_mangle]
pub extern "C" fn pred_volley_open() -> i32 {
    open(std::ptr::addr_of_mut!(VOLLEY), PredObj::open_volley).min(0)
}
#[no_mangle]
pub extern "C" fn pred_volley_close() {
    unsafe { VOLLEY = None };
}
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn pred_volley_set(on: u32, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64, gravity: f64) {
    let v = volley();
    v.set(on != 0, x, y, a, vx, vy, w);
    v.gravity(gravity);
}
#[no_mangle]
pub extern "C" fn pred_volley_go(tick: u32, balls: u32, last: u32, waiting: u32) -> u32 {
    let f = buf_f64();
    let nb = (balls as usize * 7).min(f.len());
    let nl = (last as usize * 2).min(f.len() - nb);
    let v = volley();
    v.volley_go(tick, &f[..nb], &f[nb..nb + nl], waiting != 0);
    f64s(&v.out)
}
#[no_mangle]
pub extern "C" fn pred_volley_row() -> u32 {
    VOLLEY_ROW as u32
}
#[no_mangle]
pub extern "C" fn pred_bb_sf(sf: u32) {
    pred().room.pred_bb_sf(sf as u8);
}
#[no_mangle]
pub extern "C" fn pred_bb_step() -> u32 {
    let o = pred().bb_step();
    f64s(&o)
}
#[no_mangle]
pub extern "C" fn pred_obj_freeze(on: u32) {
    unsafe {
        if let Some(o) = (*std::ptr::addr_of_mut!(EGG)).as_mut() {
            o.frozen = on != 0;
        }
        if let Some(o) = (*std::ptr::addr_of_mut!(VOLLEY)).as_mut() {
            o.frozen = on != 0;
        }
    }
}
