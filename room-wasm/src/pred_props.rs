//! Props on the predictor (tsoff-6b, server-rs predict_props.rs): contraptions and the ball pit.
//! - `pred_props()`: the predictor's prop bodies and contraptions counted (bodies in the low 16 bits, contraptions
//!   above), and every row as the world has it at room_out (PROP_ROW f64s a body, then LIVE_ROW a contraption).
//! - `pred_props_row()`: PROP_ROW in the low byte, LIVE_ROW in the next.
//! - `pred_props_set()`: bodies the page changed (room_buf: the body's number and its row, each, f64s).
//! - `pred_props_live()`: contraptions' own state the page changed (the index and its row, each).
//! - `pred_props_rows()`: after a step, what it changed (predict_props.rs props_rows) at room_out, the count of f64s.
use super::{buf, buf_f64, out, pred};
use crate::room::predict_props::{LIVE_ROW, PROP_ROW};

#[no_mangle]
pub extern "C" fn pred_props() -> u32 {
    let (b, l) = pred().props_count();
    out(pred().props_all().iter().flat_map(|v| v.to_le_bytes()).collect());
    (b as u32) | (l as u32) << 16
}
#[no_mangle]
pub extern "C" fn pred_props_row() -> u32 {
    PROP_ROW as u32 | (LIVE_ROW as u32) << 8
}
#[no_mangle]
pub extern "C" fn pred_props_set() {
    pred().props_set(&buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_props_live() {
    pred().props_live(&buf_f64());
}
#[no_mangle]
pub extern "C" fn pred_props_rows() -> u32 {
    out(pred().props_rows().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
/// a ball's hook on a crate as the page has it (`ct` under 0: on none); `pred_props_hooks()`: after a step, the hooks
/// on crates at room_out (ball id, contraption index, lx, ly, each), the count of f64s
#[no_mangle]
pub extern "C" fn pred_hook_ct(id: u32, ct: i32, lx: f64, ly: f64) {
    pred().hook_ct(id as u8, ct, lx, ly);
}
#[no_mangle]
pub extern "C" fn pred_props_hooks() -> u32 {
    out(pred().hooks_ct().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
/// (Builder run) a `build` event the page heard (room_buf: its JSON): server-rs predict_props.rs builder_event
#[no_mangle]
pub extern "C" fn pred_build_event() {
    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(buf()) {
        pred().builder_event(&v);
    }
}
/// (Builder run) the balls passing through every piece (room_buf: their ids, a byte each)
#[no_mangle]
pub extern "C" fn pred_build_unstick() {
    pred().builder_unstick(&buf().to_vec());
}
/// (Builder run) every piece as the predictor has it, for the page's drawing (server-rs predict_props.rs builder_pieces):
/// at room_out, 6 f64s a piece (slot, kind, static, x, y, angle); returns the count of f64s
#[no_mangle]
pub extern "C" fn pred_build_pieces() -> u32 {
    out(pred().builder_pieces().iter().flat_map(|v| v.to_le_bytes()).collect()) / 8
}
