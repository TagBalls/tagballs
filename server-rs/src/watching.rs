use super::Room;
use serde_json::json;

/// room.ts ANNOUNCE_GAP
const ANNOUNCE_GAP: i64 = 10 * 60;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// toldWatching: the moved player's banner (why: away, full, seat, mod, admin, rotate, sub, ranked; the team they
    /// were on, 0 none)
    pub(crate) fn told_watching(&mut self, id: u8, why: &str, team: u8) {
        let Some(i) = self.idx(id) else { return };
        let p = &self.players[i];
        if p.bot.is_some() || p.spare || p.team != 0 {
            return;
        }
        let mut m = json!({ "t": "watching", "why": why });
        if team != 0 {
            m["team"] = json!(team);
        }
        self.say_to(id, m);
    }
    /// announceTeam: a person went to watch or back to a team (set_team): said now, or once the gap since their last
    /// line has passed (the latest cause wins)
    pub(crate) fn announce_team(&mut self, id: u8, cause: Option<&str>) {
        let Some(i) = self.idx(id) else { return };
        let t = self.tick as i64;
        let p = &mut self.players[i];
        if p.bot.is_some() || p.spare {
            return;
        }
        // (not set: where they were is the other side)
        if p.ext.ann_team.is_none() {
            p.ext.ann_team = Some(if p.team == 0 { 1 } else { 0 });
        }
        if t - p.ext.ann_at.map_or(-1_000_000_000, |a| a as i64) < ANNOUNCE_GAP {
            p.ext.ann_cause = cause.unwrap_or("").to_string();
            p.ext.ann_wait = true;
            return;
        }
        self.say_team(i, cause);
    }
    /// sayTeam: the line, if watching or not changed since the last one said
    fn say_team(&mut self, i: usize, cause: Option<&str>) {
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.ann_wait = false;
        if (p.team == 0) == (p.ext.ann_team == Some(0)) {
            return;
        }
        p.ext.ann_at = Some(t);
        p.ext.ann_team = Some(p.team);
        let (name, team) = (p.name.clone(), p.team);
        let how = cause.map(|c| format!(" ({c})")).unwrap_or_default();
        let text = match (team, cause) {
            (0, Some(_)) => format!("{name} was moved to spectate{how}."),
            (0, None) => format!("{name} moved to spectate."),
            (_, Some(_)) => format!("{name} was moved to {}{how}.", super::msgs::team_name(team).to_lowercase()),
            (_, None) => format!("{name} joined {}.", super::msgs::team_name(team).to_lowercase()),
        };
        self.system(&text, Some("join"));
    }
    /// announceTick (once a second): a flip that waited, said now where they are
    pub(crate) fn announce_tick(&mut self) {
        let t = self.tick as i64;
        for i in 0..self.players.len() {
            let e = &self.players[i].ext;
            if e.ann_wait && t - e.ann_at.map_or(-1_000_000_000, |a| a as i64) >= ANNOUNCE_GAP {
                let cause = Some(e.ann_cause.clone()).filter(|c| !c.is_empty());
                self.say_team(i, cause.as_deref());
            }
        }
    }
    /// (addPlayer) put to watch, not asked for: why (a ranked seat plan's, their seat given up while away, or the teams
    /// full); and a person's join line is their announced state
    pub(crate) fn joined_watching(&mut self, id: u8, queued: bool, ranked: bool, back_team: Option<u8>) {
        let Some(i) = self.idx(id) else { return };
        if self.players[i].team == 0 && queued {
            if ranked {
                self.say_to(id, json!({ "t": "watching", "why": "ranked" }));
            } else if let Some(b) = back_team.filter(|&b| b != 0) {
                self.told_watching(id, "seat", b);
            } else {
                self.told_watching(id, "full", 0);
            }
        }
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.ann_team = Some(p.team);
        p.ext.ann_at = Some(t);
    }
}
