//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/records.rs, so it can
//! call the showboat tracker's recordOf) `room.sbTrack.recordOf(id)` on a TypeScript room, mid-game:
//! room-wasm/src/test_room_modes.rs showboat.
use super::*;
use serde_json::{json, Value};

/// the record that would go home for the ball (null: nothing yet), and the tracker's whole entry by its Debug
pub(crate) fn showboat(room: &Room, id: u8) -> Value {
    json!({ "ok": true, "record": room.sb_record_of(id), "debug": room.rec.sb_recs.iter().find(|r| r.0 == id).map(|r| format!("{:?}", r.1)) })
}
