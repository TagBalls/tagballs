//! 3 and 4 teams (shared/fourTeams.ts; room.ts nTeams, teamList, emptiestTeam, bumpScore, foldTeams, moveQuietly):
//! green (3) and gold (4) beside red and blue, in a custom game whose host picked Teams 3 or 4 for a mode that has them
//! (Light trails: the rule `teams`; Knockout: knockTeams; the Paint mini-game: miniTeams). Red and blue keep `score` as
//! always; green's and gold's points ride in `score34`, and the state and the end's result say `teams` and `score34`
//! then. Newcomers go to the team with the fewest people (then balls, then the first); a team switch takes any team
//! of the game; the switch rules weigh the team you leave against the one you go to; a staff move goes round the teams;
//! the bots fill every team; picking fewer teams folds green's and gold's balls back in, more teams in the lobby spread
//! people out; three or four teams keep 12 a side at most. Every 2-team path reads what it did.
use super::*;

/// shared/bigRoomsLive.ts customTeamMax: 16 a side with two teams, 12 with more
pub(crate) fn custom_team_max(n: usize) -> usize {
    if n <= 2 { 16 } else { 12 }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// teamCountFor: 2 unless a custom game's host set more for a mode that has them
    pub(crate) fn n_teams(&self) -> usize {
        if !self.is_private {
            return 2;
        }
        let r = &self.settings["rules"];
        let pick = |v: f64| if v >= 4.0 { 4 } else if v == 3.0 { 3 } else { 2 };
        match self.map_def["mode"].as_str() {
            Some("mini") => {
                if self.map_def["mini"].as_str() != Some("paint") {
                    return 2;
                }
                pick(rules::value(r, "miniTeams"))
            }
            Some("knock") => {
                let v = rules::value(r, "knockTeams");
                if v >= 3.0 { 4 } else if v == 2.0 { 3 } else { 2 }
            }
            Some("trails") => pick(rules::value(r, "teams")),
            _ => 2,
        }
    }
    /// teamList: teams 1 to n
    pub(crate) fn team_list(&self) -> Vec<u8> {
        (1..=self.n_teams() as u8).collect()
    }
    /// a team's points: red and blue in score, green and gold in score34
    pub(crate) fn team_score(&self, t: u8) -> u32 {
        match t {
            1 => self.score[0],
            2 => self.score[1],
            3 => self.score34[0],
            4 => self.score34[1],
            _ => 0,
        }
    }
    /// bumpScore: points for any team
    pub(crate) fn bump_score(&mut self, t: u8, n: u32) {
        match t {
            1 => self.score[0] += n,
            2 => self.score[1] += n,
            3 => self.score34[0] += n,
            4 => self.score34[1] += n,
            _ => {}
        }
    }
    /// teamsRanked: the teams best first by points (ties keep team order)
    pub(crate) fn teams_ranked(&self) -> Vec<(u8, u32)> {
        let mut r: Vec<(u8, u32)> = self.team_list().into_iter().map(|t| (t, self.team_score(t))).collect();
        r.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        r
    }
    /// leadingTeam: the one team ahead on points, 0 on a tie for first
    pub(crate) fn leading_team(&self) -> u8 {
        let r = self.teams_ranked();
        if !r.is_empty() && (r.len() < 2 || r[0].1 > r[1].1) { r[0].0 } else { 0 }
    }
    /// emptiestTeam: the fewest people, then the fewest balls, then the first; None when every team is full (only:
    /// teams with a seat)
    pub(crate) fn emptiest_team(&self, only: bool) -> Option<u8> {
        let (mut best, mut bh, mut ba) = (None, usize::MAX, usize::MAX);
        for t in self.team_list() {
            let (h, a) = (self.team_count(t, false), self.team_count(t, true));
            if only && h >= self.team_size {
                continue;
            }
            if h < bh || (h == bh && a < ba) {
                best = Some(t);
                bh = h;
                ba = a;
            }
        }
        best
    }
    /// the state's and the end's `teams` and `score34` (more than two teams only)
    pub(crate) fn teams_json(&self, v: &mut serde_json::Value) {
        let n = self.n_teams();
        if n > 2 {
            v["teams"] = serde_json::json!(n);
            v["score34"] = serde_json::json!(self.score34);
        }
    }
    /// foldTeams (balanceBots, first): three or four teams keep 12 a side at most; more teams picked in the lobby (or
    /// after a game): people spread so no team has two more than another, the newest on the biggest team moving; balls
    /// on a team past the game's count go to the emptiest team, bots there just go
    pub(crate) fn fold_teams(&mut self) {
        let n = self.n_teams();
        let more = n > self.last_teams;
        if n > 2 && self.team_size > custom_team_max(n) {
            self.team_size = custom_team_max(n);
            self.settings["teamSize"] = serde_json::json!(self.team_size);
        }
        if n != self.last_teams {
            self.last_teams = n;
        }
        if more && (self.phase == PHASE_WARMUP || self.phase == PHASE_ENDED) {
            for _ in 0..16 {
                let counts: Vec<(u8, usize)> = self.team_list().into_iter().map(|t| (t, self.team_count(t, false))).collect();
                // (reduce: the first of the biggest and of the smallest)
                let mut big = counts[0];
                let mut small = counts[0];
                for &c in &counts {
                    if c.1 > big.1 {
                        big = c;
                    }
                    if c.1 < small.1 {
                        small = c;
                    }
                }
                if big.1 - small.1 < 2 {
                    break;
                }
                let mover = self.players.iter().filter(|p| p.team == big.0 && p.bot.is_none() && !p.spare).max_by(|a, b| a.joined.cmp(&b.joined).then(a.id.cmp(&b.id))).map(|p| p.id);
                let Some(m) = mover.and_then(|id| self.idx(id)) else { break };
                self.move_quietly(m, small.0);
            }
        }
        let ids: Vec<u8> = self.players.iter().filter(|p| p.team as usize > n && !p.spare).map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            if self.players[i].bot.is_some() {
                self.remove_player(i);
                continue;
            }
            let to = self.emptiest_team(false).unwrap_or(1);
            self.move_quietly(i, to);
        }
    }
    /// moveQuietly: to another team with no switch rules or waits (the room's own balancing)
    fn move_quietly(&mut self, i: usize, to: u8) {
        if self.players[i].alive {
            self.pop(i, None, "leave", None);
        }
        if self.players[i].h >= 0 {
            let (h, sh) = (self.players[i].h, self.players[i].shape);
            self.sim.destroy_ball(h, sh);
            self.players[i].h = -1;
            self.players[i].shape = -1;
        }
        self.players[i].alive = false;
        self.players[i].next_spawn = None;
        self.players[i].team = to;
        if self.phase != PHASE_ENDED {
            self.spawn(i);
        }
        let id = self.players[i].id;
        self.tell(id, &format!("You're on {}.", msgs::team_name(to).to_lowercase()));
    }
}
