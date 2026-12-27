//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/scriptroom.rs, so it
//! sees the map script keeper's own fields) a TypeScript test's read of `room.scriptKeep`: the VM's clock and whether
//! it died, its globals (script.rs's own hook), the errors said, the rows, the view: room-wasm/src/test_room_modes.rs
//! script.
use super::*;
use serde_json::{json, Value};

pub(crate) fn read(room: &Room) -> Value {
    let Some(k) = room.script.as_ref() else { return json!({ "ok": false, "why": "no map script" }) };
    let vm = k.vm.as_ref();
    let mut errs: Vec<(&String, &u32)> = k.err_at.iter().collect();
    errs.sort();
    json!({
        "ok": true,
        "vm": vm.map(|vm| json!({ "t": vm.t, "dead": vm.dead, "globals": crate::room::script::test_set::globals(vm) })),
        "started": k.started,
        "errors": errs.iter().map(|(m, at)| json!([m, at])).collect::<Vec<_>>(),
        "rows": k.rows.iter().map(|(a, b)| json!([a, b])).collect::<Vec<_>>(),
        "msgs": k.msgs.iter().map(|(n, s, t)| json!([n, s, t])).collect::<Vec<_>>(),
        "view": k.view,
        "lastScore": k.last_score,
    })
}
