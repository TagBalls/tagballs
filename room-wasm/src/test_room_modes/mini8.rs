//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line in server-rs/src/mini8.rs, so it sees Bowling's
//! own fields) a TypeScript test's write of the score sheet, `mode.rolls.set(id, [...])` and `mode.holds.set(...)`, then
//! `mode.place(lane)` for the lanes named (the room's own place: the bowler up to the line, a fresh rack when the sheet
//! says so): room-wasm/src/test_room_modes.rs miniSet.
use super::*;
use serde_json::Value;

/// the fields named, on the game on; None: it is not Bowling
pub(crate) fn set(room: &mut Room, v: &Value) -> Option<bool> {
    let Game::Bowl(d) = &mut room.mini.as_mut()?.game else { return None };
    for (k, key) in [(0, "rolls"), (1, "holds")] {
        let Some(o) = v[key].as_object() else { continue };
        for (id, x) in o {
            let Ok(id) = id.parse::<u8>() else { return Some(false) };
            if k == 0 {
                let Some(r) = x.as_array().map(|a| a.iter().filter_map(|n| n.as_i64()).collect::<Vec<i64>>()) else { return Some(false) };
                match d.rolls.iter_mut().find(|e| e.0 == id) {
                    Some(e) => e.1 = r,
                    None => d.rolls.push((id, r)),
                }
            } else {
                let Some(n) = x.as_i64() else { return Some(false) };
                d.set_hold(id, n);
            }
        }
    }
    // (place: true, every lane in the Map's order; or the lanes' keys)
    let lanes: Vec<usize> = match &v["place"] {
        Value::Bool(true) => d.lanes.iter().map(|l| l.k).collect(),
        Value::Array(a) => a.iter().filter_map(|x| x.as_u64().map(|n| n as usize)).collect(),
        _ => vec![],
    };
    for k in lanes {
        if room.bowl().lane(k).is_none() {
            return Some(false);
        }
        room.bowl_place(k);
    }
    Some(true)
}

