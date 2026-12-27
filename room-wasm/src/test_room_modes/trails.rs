//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/trails.rs, so it sees
//! Light trails' own fields) a TypeScript test's write of the mode's state: `mode.pts.set(id, [...])` (each point
//! [x, y, tick, brk]) and `mode.st.start = t`: room-wasm/src/test_room_modes.rs trailsSet.
use super::*;
use serde_json::Value;

/// false: no Light trails game, or a value that isn't one
pub(crate) fn set(room: &mut Room, v: &Value) -> bool {
    let Some(m) = room.trails.as_mut() else { return false };
    if let Some(o) = v["pts"].as_object() {
        for (id, list) in o {
            let Ok(id) = id.parse::<u8>() else { return false };
            let mut pts = vec![];
            for p in list.as_array().into_iter().flatten() {
                let (Some(x), Some(y), Some(t)) = (p[0].as_f64(), p[1].as_f64(), p[2].as_u64()) else { return false };
                pts.push(Pt { x, y, t: t as u32, brk: p[3].as_bool().unwrap_or(false) });
            }
            match m.pts.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1 = pts,
                None => m.pts.push((id, pts)),
            }
        }
    }
    if let Some(s) = v["start"].as_u64() {
        m.start = s as u32;
    }
    // (rounds to win, trails.ts trailWins: what a TypeScript tool's `r.isPrivate = true; r.setRules({ trailWins });
    // r.mode.reset()` left; a public room plays the default 5, rules count only in a private game)
    if let Some(n) = v["need"].as_u64() {
        m.need = n as u32;
    }
    true
}
