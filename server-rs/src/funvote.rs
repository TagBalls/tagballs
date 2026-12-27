use super::*;

/// funVote.ts FUN_CHANCE
const FUN_CHANCE: f64 = 1.0 / 3.0;
/// the other modes tb-rooms plays
const PLAYED: [&str; 6] = ["egg", "disc", "rally", "infect", "trails", "race"];

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// pickFunOption's roll (its draws, in its order), then this room's card: the pick when tb-rooms plays it, else None
    pub(crate) fn pick_fun(&mut self) -> Option<String> {
        if !self.next.fun_on {
            return None;
        }
        if self.random() >= FUN_CHANCE {
            return None;
        }
        let cur = self.map_def["id"].as_str().unwrap_or("").to_string();
        let on_teams = self.players.iter().filter(|p| p.team != 0).count();
        let size = self.team_size;
        let lists = &self.next.base["funMaps"];
        // (fits: three on teams for Infection, else two; a mini-game's most a side)
        let minis: Vec<String> = lists["minis"].as_array().map_or(vec![], |a| a.iter().filter_map(|m| {
            let id = m[0].as_str()?;
            (id != cur && on_teams >= 2 && m[1].as_u64().map_or(true, |most| size as u64 <= most)).then(|| id.to_string())
        }).collect());
        let modes: Vec<(String, String)> = lists["modes"].as_array().map_or(vec![], |a| a.iter().filter_map(|m| {
            let (id, mode) = (m[0].as_str()?, m[1].as_str()?);
            (id != cur && on_teams >= if mode == "infect" { 3 } else { 2 }).then(|| (id.to_string(), mode.to_string()))
        }).collect());
        let mut by_mode: Vec<Vec<String>> = vec![];
        let mut seen: Vec<&str> = vec![];
        for (_, m) in &modes {
            if !seen.contains(&m.as_str()) {
                seen.push(m);
                by_mode.push(modes.iter().filter(|x| x.1 == *m).map(|x| x.0.clone()).collect());
            }
        }
        let mini = |r: &mut Room| (!minis.is_empty()).then(|| minis[(r.random() * minis.len() as f64).floor() as usize].clone());
        let mode = |r: &mut Room| {
            if by_mode.is_empty() {
                return None;
            }
            let l = &by_mode[(r.random() * by_mode.len() as f64).floor() as usize];
            Some(l[(r.random() * l.len() as f64).floor() as usize].clone())
        };
        let pick = if self.random() < 0.5 { mini(self).or_else(|| mode(self)) } else { mode(self).or_else(|| mini(self)) };
        // (what tb-rooms plays: an Eggball, Frisbee, Rally, Infection, Light trails or Race map in its catalog; Race on
        // Ringside only, rotations.rs fun_map_ok; all but Eggball (whose bots are the brain's, eggbrain.rs) in a
        // people-only room, unless the base asks for the TypeScript room's rule: a page's public local game, base.rs
        // local_vote)
        // (a mini-game's map when tb-rooms has its game, mini.rs; a side-view one, Heavyweights', is filed as gravity)
        pick.filter(|id| self.next.catalog.get(id).map_or(false, |e| ((PLAYED.contains(&e.mode.as_str()) && super::rotations::fun_map_ok(&e.map)) || ((e.mode == "mini" || e.map["mode"].as_str() == Some("mini")) && e.map["mini"].as_str().map_or(false, super::mini::plays))) && (e.mode == "egg" || self.people_room() || self.next.fun_bots)))
    }
}
