//! What each viewer is not sent (room.ts broadcastTick, its per-viewer part): holding a powerup that punishes a respawn
//! (Tagball, Rolling Bomb, Freeze Bomb, Mine: spawnCamper), a seated player's events leave out where enemies will
//! respawn (their spawnAt), so nobody can wait there to pop them. Spectators get everything.
//! Worked out at the tick's snapshot (the TypeScript room's broadcastTick comes before its BrainLink.tick), used by
//! net.rs for each socket and by compare.rs against what each recorded socket got (trace-record.ts VIEWS=1).
//! The rest of broadcastTick's per-viewer part is Cloak's (a cloaked ball and its HIDDEN_EVENTS left out for enemies
//! who can't see it: cloak.rs adds its events to these and keeps the balls) and spawnAt's `to` tag (nothing tags `to`
//! here); compare.rs flags a recorded socket that missed a ball or an event the Rust room sent, or the other way.
use super::*;

/// room.ts SPAWN_CAMP_PUS: hunter, blast, freeze, mine
const SPAWN_CAMP: [&str; 4] = ["hunter", "blast", "freeze", "mine"];

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// at the tick's snapshot: for each seated person holding a spawn camper's powerup, the events (indices into
    /// tick_events) whose spawnAt is another team's ball (or a ball no longer here)
    pub(crate) fn view_filter_tick(&mut self) {
        self.view_hide.clear();
        if !self.events.iter().any(|e| matches!(e, Event::SpawnAt { .. })) {
            return;
        }
        let camp: Vec<usize> = SPAWN_CAMP.iter().map(|k| pu_index(k)).collect();
        for v in self.players.iter().filter(|v| v.bot.is_none() && v.team != 0 && camp.iter().any(|&k| v.pu[k] > self.tick)) {
            let hide: Vec<usize> = self.events.iter().enumerate().filter_map(|(n, e)| match e {
                Event::SpawnAt { id, .. } if self.players.iter().find(|p| p.id == *id).map_or(true, |p| p.team != v.team) => Some(n),
                _ => None,
            }).collect();
            if !hide.is_empty() {
                self.view_hide.push((v.id, hide));
            }
        }
    }
    /// the events (indices into tick_events) this viewer is not sent this tick
    pub fn withheld(&self, viewer: u8) -> &[usize] {
        self.view_hide.iter().find(|(v, _)| *v == viewer).map_or(&[], |(_, h)| h.as_slice())
    }
}
