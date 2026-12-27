//! (test build only, `--cfg tb_test_acts`: declared by one cfg'd line at the end of server-rs/src/party.rs, so it sees
//! Party's own fields) a test's read of the party (`room.party.round / live / next` on a TypeScript room, and when the
//! pool was last asked for: Party.asked, ms on party_clock, the room's clock in the module) and its write of the next
//! game (`party.next = id`): room-wasm/src/test_room_modes.rs party, partySet.
use super::*;
use serde_json::{json, Value};

/// the party as the room holds it
pub(crate) fn read(room: &Room) -> Value {
    let p = &room.party;
    json!({
        "ok": true,
        "live": p.live(),
        "over": p.over(),
        "round": p.round,
        "rounds": p.rounds,
        "game": p.game,
        "next": p.next,
        "nextMap": p.next_map,
        "only": p.only,
        "recent": p.recent,
        "community": p.community.iter().map(|c| json!([c.0, c.1])).collect::<Vec<_>>(),
        "askedAt": p.asked,
        "state": room.party_state(),
        "view": room.party_view(),
    })
}

/// `party.next = id` (and nextMap): the next round's game, as a TypeScript test set it
pub(crate) fn set(room: &mut Room, v: &Value) -> bool {
    if let Some(g) = v["next"].as_str() {
        room.party.next = g.to_string();
    }
    if let Some(m) = v["nextMap"].as_str() {
        room.party.next_map = m.to_string();
    }
    true
}
