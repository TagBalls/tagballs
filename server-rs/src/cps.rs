//! Checkpoints ('c', gravity maps; room.ts unlockCheckpoint, pickCheckpoint, checkpointsOf, clearCheckpoints,
//! sendCheckpoints and pickSpawn's part): a ball whose middle comes within checkpointRadius (plus its radius) of one
//! unlocks it, the newest last (touching an older one again makes it the newest); a popped ball comes back at its
//! newest (MapDef.checkpointPick: at the one picked while popped, `cpPick`), the spot give or take 0.05 sideways. Each
//! player's own list, or with MapDef.checkpoints 'team' one list a team. The list goes only to whoever it's for, as an
//! `ev` message of its own with a `cp` event. A capture clears the capper's and the team they capped against (team
//! checkpoints: both teams'), and the end of a game everyone's; a new map starts every list empty. On a top-down map a
//! checkpoint is plain floor.
use super::*;
use serde_json::json;

/// constants.ts PHYS.checkpointRadius: a ball this close to its middle (plus the ball's radius) unlocks it
pub const CHECKPOINT_RADIUS: f64 = 0.35;

/// whose lists clear (clearCheckpoints' predicate): everyone, one player, or a capture's (the capper and the other team)
#[derive(Clone, Copy)]
pub(crate) enum Who {
    All,
    One(u8),
    Capped(u8, u8),
}
impl Who {
    fn hits(self, id: Option<u8>, team: u8) -> bool {
        match self {
            Who::All => true,
            Who::One(p) => id == Some(p),
            Who::Capped(p, other) => id == Some(p) || team == other,
        }
    }
}

/// a team's list (team checkpoints): red's and blue's
#[derive(Default, Debug, Clone)]
pub struct TeamCps {
    pub lists: [Vec<usize>; 2],
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// MapDef.checkpoints 'team'
    fn team_cps(&self) -> bool {
        self.map_def["checkpoints"].as_str() == Some("team")
    }
    /// checkpointsOf: the list that counts for a player (theirs, or their team's), None for a watcher in team mode
    fn cps_of(&self, i: usize) -> Option<&Vec<usize>> {
        if self.team_cps() {
            let t = self.players[i].team;
            return (t == 1 || t == 2).then(|| &self.cps.lists[t as usize - 1]);
        }
        Some(&self.players[i].gj.cps)
    }
    fn cps_of_mut(&mut self, i: usize) -> Option<&mut Vec<usize>> {
        if self.team_cps() {
            let t = self.players[i].team;
            return (t == 1 || t == 2).then(|| &mut self.cps.lists[t as usize - 1]);
        }
        Some(&mut self.players[i].gj.cps)
    }
    /// how many checkpoints count for this player (runTrack.ts spawned: a solo run keeps its clock only at one)
    pub(crate) fn checkpoints_count(&self, i: usize) -> usize {
        self.cps_of(i).map_or(0, |l| l.len())
    }
    /// sendCheckpoints: the list to whoever it's for (you, or with team checkpoints everyone on your team; `one`: you)
    fn send_cps(&mut self, i: usize, one: bool) {
        let list = self.cps_of(i).cloned().unwrap_or_default();
        let to: Vec<u8> = if self.team_cps() && !one { let t = self.players[i].team; self.players.iter().filter(|o| o.team == t).map(|o| o.id).collect() } else { vec![self.players[i].id] };
        let tick = self.tick;
        for id in to {
            self.say_to(id, json!({ "t": "ev", "tick": tick, "ev": [{ "k": "cp", "id": id, "list": list }] }));
        }
    }
    /// unlockCheckpoint: it becomes the newest
    pub(crate) fn unlock_checkpoint(&mut self, i: usize, fi: usize) {
        let Some(list) = self.cps_of_mut(i) else { return };
        if list.last() == Some(&fi) {
            return;
        }
        list.retain(|&x| x != fi);
        list.push(fi);
        self.send_cps(i, false);
    }
    /// clearCheckpoints
    pub(crate) fn clear_checkpoints(&mut self, who: Who) {
        if self.team_cps() {
            for team in [1u8, 2] {
                let any = self.players.iter().any(|p| p.team == team && who.hits(Some(p.id), p.team));
                if self.cps.lists[team as usize - 1].is_empty() || !(any || who.hits(None, team)) {
                    continue;
                }
                self.cps.lists[team as usize - 1].clear();
                for k in 0..self.players.len() {
                    if self.players[k].team == team {
                        self.send_cps(k, true);
                    }
                }
            }
            return;
        }
        for k in 0..self.players.len() {
            if self.players[k].gj.cps.is_empty() || !who.hits(Some(self.players[k].id), self.players[k].team) {
                continue;
            }
            self.players[k].gj.cps.clear();
            self.send_cps(k, false);
        }
    }
    /// room.ts restartRun's part: this player's list emptied (told if it had any), its pick forgotten
    pub(crate) fn checkpoints_restart(&mut self, i: usize) {
        if let Some(l) = self.cps_of_mut(i) {
            if !l.is_empty() {
                l.clear();
                self.send_cps(i, true);
            }
        }
        self.players[i].gj.cp_choice = None;
    }
    /// loadMap: every list empty, quietly (a new map's checkpoints are its own feature indices)
    pub(crate) fn checkpoints_new_map(&mut self) {
        self.cps = Default::default();
        for p in self.players.iter_mut() {
            p.gj.cps.clear();
        }
    }
    /// pickSpawn on a gravity map: back at the newest checkpoint (or the one picked while popped)
    pub(crate) fn checkpoint_spot(&mut self, i: usize) -> Option<(f64, f64)> {
        self.grav.as_ref()?;
        let mine = self.cps_of(i)?;
        let pick = self.map_def["checkpointPick"].as_bool() == Some(true);
        let at = match self.players[i].gj.cp_choice {
            Some(c) if pick && mine.contains(&c) => c,
            _ => *mine.last()?,
        };
        let f = &self.feats[at];
        if f.kind != FeatKind::Checkpoint {
            return None;
        }
        let (cx, cy, l) = (f.cx, f.cy, f.layer);
        // (on the checkpoint's layer, onLayer: a multi-layer map's, custom-layer-gravity)
        self.players[i].pw.fl.spot = l;
        Some(self.grav_spot(cx, cy))
    }
    /// pickCheckpoint (`cpPick`): while popped, come back at any checkpoint reached; the spot moves and everyone hears
    pub(crate) fn pick_checkpoint(&mut self, i: usize, fi: Option<usize>) {
        let Some(fi) = fi else { return };
        let p = &self.players[i];
        if p.alive || p.team == 0 || self.grav.is_none() || self.map_def["checkpointPick"].as_bool() != Some(true) || p.gj.cp_choice == Some(fi) {
            return;
        }
        if !self.cps_of(i).map_or(false, |l| l.contains(&fi)) || self.tick >= self.players[i].respawn_at {
            return;
        }
        self.players[i].gj.cp_choice = Some(fi);
        let at = self.pick_spawn(i);
        self.players[i].next_spawn = at;
        if let Some((x, y)) = at {
            let id = self.players[i].id;
            self.events.push(Event::SpawnAt { id, x, y, l: self.spot_l(i), at: None, why: None });
        }
    }
    /// room.ts spawn: with team checkpoints, whoever comes in sees their team's list
    pub(crate) fn checkpoints_spawn(&mut self, i: usize) {
        if self.team_cps() && self.grav.is_some() && self.players[i].bot.is_none() {
            self.send_cps(i, true);
        }
    }
}
