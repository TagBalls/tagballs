use super::*;

/// shared/spares.ts SPARE_MAX, SPARE_GAP (ticks), SPARE_NAME
const SPARE_MAX: f64 = 8.0;
const SPARE_GAP: u32 = 30;
const SPARE_NAME: &str = "Spare";

/// mapBallsOf: the map's balls (readObjects: cleaned, at most MAP_BALL_MAX, in map order): their spot and team (0:
/// neutral)
/// (x, y, team, layer: a multi-layer map's ball on any layer)
pub fn map_balls_of(def: &Value) -> Vec<(f64, f64, u8, u8)> {
    crate::objects::read_objects(def)
        .iter()
        .filter(|o| o.kind == "ball")
        .map(|o| (o.x, o.y, match o.params.get("team").and_then(|t| t.as_f64()) { Some(t) if t == 1.0 => 1, Some(t) if t == 2.0 => 2, _ => 0 }, o.layer as u8))
        .collect()
}

/// nextSpare: the first id after `last` in id order, wrapping round
fn next_spare(ids: &[u8], last: i64) -> Option<u8> {
    let mut s = ids.to_vec();
    s.sort();
    s.iter().copied().find(|&id| id as i64 > last).or_else(|| s.first().copied())
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// sparesPerTeam: the host's spare balls a team (0: none; a public game never has any)
    pub(crate) fn spares_per_team(&self) -> usize {
        if !self.is_private {
            return 0;
        }
        let v = super::rules::value(&self.settings["rules"], "spares");
        if v.is_finite() { js_round(v).clamp(0.0, SPARE_MAX) as usize } else { 0 }
    }
    /// Room.syncSpares: each team's spares up or down to the host's number, new ones at the team's spawn, extra ones
    /// going (those holding nothing, then the newest, first)
    pub(crate) fn sync_spares(&mut self) {
        let want = self.spares_per_team();
        if want == 0 && self.spare_n == 0 {
            return;
        }
        for team in [1u8, 2] {
            // (a map ball isn't one of the host's: syncMapBalls keeps those)
            let mut mine: Vec<(bool, u8)> = self.players.iter().filter(|p| p.spare && p.ext.home.is_none() && p.team == team).map(|p| (p.carrying >= 0, p.id)).collect();
            mine.sort_by(|a, b| a.0.cmp(&b.0).then(b.1.cmp(&a.1)));
            let n = mine.len();
            for &(_, id) in mine.iter().take(n.saturating_sub(want)) {
                if let Some(i) = self.idx(id) {
                    self.remove_player(i);
                }
            }
            for _ in n..want {
                if self.add_spare(team, None).is_none() {
                    break;
                }
            }
        }
        self.spare_n = self.players.iter().filter(|p| p.spare).count();
    }
    /// a neutral map ball (team 0 with a home): in play though on no team; it pops nobody, grabs only a neutral flag
    pub(crate) fn neutral_ball(&self, i: usize) -> bool {
        self.players[i].team == 0 && self.players[i].ext.home.is_some()
    }
    /// Room.syncMapBalls: the old map's balls go, the new map's come in at their spots
    pub(crate) fn sync_map_balls(&mut self) {
        let old: Vec<u8> = self.players.iter().filter(|p| p.ext.home.is_some()).map(|p| p.id).collect();
        for id in old {
            if let Some(i) = self.idx(id) {
                self.remove_player(i);
            }
        }
        for (x, y, team, l) in map_balls_of(self.map_def()) {
            if self.add_spare(team, Some((x, y, l))).is_none() {
                break;
            }
        }
    }
    /// Room.addSpare: a ball nobody drives, on `team`, at a spawn (a map ball: at its own spot, `home`)
    fn add_spare(&mut self, team: u8, home: Option<(f64, f64, u8)>) -> Option<u8> {
        let id = self.free_id();
        if id == 0 {
            return None;
        }
        let id = self.add_player_raw(SPARE_NAME, None, team, false)?;
        let i = self.idx(id)?;
        self.players[i].spare = true;
        self.players[i].ext.rec.stats_off = true;
        // (Room.addSpare: level 0, no flair, the default looks)
        self.players[i].ext.level = 0;
        self.players[i].ext.home = home.map(|h| (h.0, h.1));
        self.players[i].ext.home_l = home.map_or(0, |h| h.2);
        self.spawn(i);
        Some(id)
    }
    /// Room.takeSpare: the person at `i` takes over a live spare on their team (`id`, or the next after the last they
    /// took), their old ball becoming that spare; "spareMiss" when the key finds none (map balls: in any game on their
    /// map, spares rule or not)
    pub(crate) fn take_spare(&mut self, i: usize, id: Option<f64>) {
        let p = &self.players[i];
        if p.spare || p.bot.is_some() || p.team == 0 || self.phase == PHASE_ENDED {
            return;
        }
        let spares = self.spares_per_team() > 0;
        if !spares && map_balls_of(self.map_def()).is_empty() {
            return;
        }
        if p.ext.spare_at.map_or(false, |at| self.tick.saturating_sub(at) < SPARE_GAP) {
            return;
        }
        let (team, carrying) = (p.team, p.carrying >= 0);
        // (a neutral map ball by anyone not carrying a flag)
        let free: Vec<u8> = self.players.iter().filter(|o| o.spare && (o.ext.home.is_some() || spares) && (o.team == team || (o.ext.home.is_some() && o.team == 0 && !carrying)) && o.alive && o.h >= 0).map(|o| o.id).collect();
        let pick = match id {
            Some(want) => free.iter().copied().find(|&o| o as f64 == want),
            None => next_spare(&free, self.players[i].ext.spare_last.map_or(-1, |l| l as i64)),
        };
        let pid = self.players[i].id;
        let Some(sid) = pick else {
            if id.is_none() {
                self.events.push(Event::SpareMiss { id: pid });
            }
            return;
        };
        let t = self.tick;
        self.players[i].ext.spare_at = Some(t);
        self.players[i].ext.spare_last = Some(sid);
        let Some(s) = self.idx(sid) else { return };
        self.swap_balls(i, s);
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let pu: Vec<(usize, u32)> = (0..POWERUPS.len()).filter(|&k| self.players[i].pu[k] > t).map(|k| (k, self.players[i].pu[k] - t)).collect();
        self.swap_turns(i, s);
        self.events.push(Event::Spare { id: pid, from: sid, x, y, pu });
        // (the person was popped: the spare waits to come back where they would have; a map ball at its own spot)
        if !self.players[s].alive && self.players[s].ext.home.is_some() {
            self.players[s].next_spawn = self.pick_spawn(s);
        }
        let s = &self.players[s];
        if !s.alive {
            if let Some((x, y)) = s.next_spawn {
                self.events.push(Event::SpawnAt { id: sid, x, y, l: s.pw.fl.spot, at: None, why: None });
            }
        }
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn next_spare_goes_round() {
        assert_eq!(super::next_spare(&[7, 3, 5], -1), Some(3));
        assert_eq!(super::next_spare(&[7, 3, 5], 5), Some(7));
        assert_eq!(super::next_spare(&[7, 3, 5], 7), Some(3));
        assert_eq!(super::next_spare(&[], 7), None);
    }
}
