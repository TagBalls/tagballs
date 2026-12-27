//! A private room's clears for publishing (server/clearTrack.ts ClearTrack with shared/mapPin.ts clearKindOf, and
//! mapClears.ts on World's side): a capture or score ('cap' events) or a mode finish ('mode' events with what 'finish':
//! Race, Reach the goal) by a signed-in player, on a map that has a clear. Each one goes to World as the counted write
//! `clear?room=<code>` ({hash, userId, kind, ticks}: the map's hash, runs.rs map_hash, and the ticks since the player
//! last came in, spawned or respawned), once per account and map version per room. Bots and guests don't clear. Only a
//! private room whose writes reach World takes them (host.ts sets room.clears for every private room with MAP_PIN_ON:
//! custom games, a group's, cup matches, scrims, Hangout rooms and places). Run after each tick's send, with that
//! tick's events, as room.ts sendTick's `this.clears?.flush(this)`.
use super::*;
use serde_json::json;
use std::collections::{HashMap, HashSet};

/// mapClears.ts ClearKind: what a map's clear is (shared/mapPin.ts clearKindOf), or none: a map with a goal or a race
/// finishes; capture the flag, neutral flag, Eggball and Rally score; every other mode has no clear
pub fn clear_kind_of(def: &Value) -> Option<&'static str> {
    if crate::objects::truthy(&def["goal"]) {
        return Some("finish");
    }
    match def["mode"].as_str() {
        Some("race") => Some("finish"),
        Some("ctf" | "nf" | "egg" | "rally") => Some("cap"),
        _ => None,
    }
}

/// ClearTrack: who is in and since which tick (by ball id, kept after a leave as the TypeScript Map is), and the
/// clears already sent ("<hash>:<account>")
#[derive(Default, Debug)]
pub struct Clears {
    /// the room's writes reach World and it is private (host.ts sets room.clears); a recording says `clears`
    pub on: bool,
    since: HashMap<u8, u32>,
    sent: HashSet<String>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ClearTrack.flush: after the tick's send, with its events
    pub(crate) fn clears_flush(&mut self) {
        if !self.clears.on {
            return;
        }
        let Some(kind) = clear_kind_of(&self.map_def) else { return };
        let tick = self.tick;
        for p in &self.players {
            if p.bot.is_some() || p.team == 0 || p.respawn_at > tick {
                self.clears.since.remove(&p.id);
            } else {
                self.clears.since.entry(p.id).or_insert(tick);
            }
        }
        let hits: Vec<u8> = self.events.iter().filter_map(|e| match e {
            Event::Cap { id, .. } if kind == "cap" => Some(*id),
            Event::Mode { what: "finish", id, .. } if kind == "finish" => Some(*id),
            _ => None,
        }).collect();
        let mut hash: Option<String> = None;
        for id in hits {
            let Some(p) = self.players.iter().find(|p| p.id == id) else { continue };
            if p.bot.is_some() {
                continue;
            }
            let Some(user) = p.ext.user_id else { continue };
            let h = hash.get_or_insert_with(|| crate::room::runs::map_hash(&self.map_def)).clone();
            let key = format!("{h}:{user}");
            if !self.clears.sent.insert(key) {
                continue;
            }
            let ticks = tick.saturating_sub(self.clears.since.get(&id).copied().unwrap_or(tick));
            self.kudos.post("clear", json!({ "hash": h, "userId": user, "kind": kind, "ticks": ticks }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn kinds() {
        assert_eq!(clear_kind_of(&json!({ "mode": "ctf" })), Some("cap"));
        assert_eq!(clear_kind_of(&json!({ "mode": "rally" })), Some("cap"));
        assert_eq!(clear_kind_of(&json!({ "mode": "race" })), Some("finish"));
        assert_eq!(clear_kind_of(&json!({ "mode": "ctf", "goal": { "time": 60 } })), Some("finish"));
        assert_eq!(clear_kind_of(&json!({ "mode": "hang" })), None);
        assert_eq!(clear_kind_of(&json!({ "mode": "infect" })), None);
        assert_eq!(clear_kind_of(&json!({ "mode": "knock", "goal": null })), None);
    }
}
