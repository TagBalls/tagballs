//! Party mini-games: Heavyweights (groupL.ts HeavyMini, shared/heavyweights.ts; the five side-view maps; Heavy is the
//! set's only ability, abilities.rs). Rounds on one map: everyone on a spawn of their own (shuffled, teams from their
//! colour's first), held still HW.hold, go; below the line (HW.drop under the lowest platform, rising from HW.riseAt at
//! hwRate) is out (a fall pop, the last toucher's within HW.credit); when everyone left would go at once the highest
//! stays. The last ball (or team, the hwTeams rule) on wins the round; a pause, then the next; first to hwWins (Party
//! 2) wins the game. An elimination game whose end is decided here every tick (no checkLast); a ball out comes back
//! only with the next round (spawnAt: none while a round is on).
//! Its bots come from the brain with the gravity block and its mode block (the round as data, who is in it as "x",
//! hw_brain_x: modebrain.rs brain_mode_sends, brain-hw).
use super::mini::Game;
use super::*;
use serde_json::json;

/// heavyweights.ts HW
const HOLD: u32 = 60;
const GAP: u32 = 120;
const DROP: f64 = 3.0;
const RISE_AT: u32 = 15 * 60;
const RISE: f64 = 0.5;
const RISE_SECS: f64 = 20.0;
const CREDIT: u32 = 4 * 60;
const PARTY_WINS: u32 = 2;

/// HwData and the game's own books (Maps in their insertion order)
#[derive(Clone, Debug, Default)]
pub struct Hw {
    r: u32,
    gap: bool,
    s: u32,
    rise: u32,
    base: f64,
    v: f64,
    until: u32,
    won: Option<u8>,
    wt: Option<u8>,
    need: u32,
    teams: bool,
    wins: Vec<(u8, u32)>,
    team_wins: Vec<(u8, u32)>,
    in_it: Vec<(u8, u8)>,
    touched: Vec<(u8, (u8, u32))>,
    spots: Vec<(u8, (f64, f64))>,
    placing: bool,
}

fn solid_ch(c: Option<char>) -> bool {
    c.map_or(false, |c| super::mini::solid_char(Some(c)) || matches!(c, '7' | '9' | '1' | '3'))
}
/// hwLedges: runs of solid tiles with open air over them, (top row, first x, last x)
fn ledges(rows: &[Vec<char>]) -> Vec<(usize, usize, usize)> {
    let mut out = vec![];
    for y in 1..rows.len() {
        let (row, up) = (&rows[y], &rows[y - 1]);
        let mut x0: Option<usize> = None;
        for x in 0..=row.len() {
            let on = x < row.len() && solid_ch(row.get(x).copied()) && !solid_ch(up.get(x).copied());
            if on && x0.is_none() {
                x0 = Some(x);
            }
            if !on {
                if let Some(a) = x0.take() {
                    out.push((y, a, x - 1));
                }
            }
        }
    }
    out
}
fn hw_base(rows: &[Vec<char>]) -> f64 {
    let low = ledges(rows).iter().map(|l| l.0).max().unwrap_or(0);
    (rows.len() as f64 - 0.6).min(low as f64 + DROP)
}
fn hw_rate(rows: &[Vec<char>]) -> f64 {
    let ls = ledges(rows);
    if ls.is_empty() {
        return RISE;
    }
    let top = ls.iter().map(|l| l.0).min().unwrap() as f64 - 1.0;
    RISE.max(js_round(((hw_base(rows) - top) / RISE_SECS) * 100.0) / 100.0)
}
fn team_word(t: u8) -> &'static str {
    match t {
        1 => "Red",
        2 => "Blue",
        _ => "Nobody",
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn hw(&mut self) -> &mut Hw {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Hw(d) => d,
            _ => unreachable!(),
        }
    }
    fn hw_ref(&self) -> Option<&Hw> {
        match &self.mini.as_ref()?.game {
            Game::Hw(d) => Some(d),
            _ => None,
        }
    }
    /// a private game's rule (ruleValue), else its default
    fn hw_rule(&self, k: &str, dflt: f64) -> f64 {
        if !self.is_private {
            return dflt;
        }
        self.settings["rules"][k].as_f64().unwrap_or(dflt)
    }
    fn hw_need(&self) -> u32 {
        if self.settings["party"].is_object() { PARTY_WINS } else { self.hw_rule("hwWins", 3.0) as u32 }
    }
    /// hwLine: the line at a tick (tiles from the top)
    fn hw_line(d: &Hw, tick: u32) -> f64 {
        if d.rise == 0 || tick <= d.rise {
            return d.base;
        }
        d.base - ((tick - d.rise) as f64 / 60.0) * (if d.v == 0.0 { RISE } else { d.v })
    }
    fn hw_publish(&mut self) {
        let d = self.hw().clone();
        let mut v = json!({ "r": d.r, "ph": if d.gap { "gap" } else { "go" }, "s": d.s, "rise": d.rise, "base": super::mini::jn(d.base), "v": super::mini::jn(d.v), "until": d.until, "need": d.need });
        if let Some(w) = d.won {
            v["won"] = json!(w);
        }
        if let Some(w) = d.wt {
            v["wt"] = json!(w);
        }
        if d.teams {
            v["teams"] = json!(true);
        }
        self.mini.as_mut().unwrap().data = Some(v);
    }
    /// HeavyMini.botExtra (brain-hw): who is in this round, [id, team] in the round's order; its round (d) is the state's
    /// data, its outs the state's. A brain before this takes none of it
    pub(crate) fn hw_brain_x(&self) -> String {
        let i: Vec<serde_json::Value> = self.hw_ref().map_or(vec![], |d| d.in_it.iter().map(|&(id, t)| json!([id, t])).collect());
        super::runs::canon_json(&json!({ "i": i }))
    }
    pub(crate) fn hw_setup(&mut self) {
        let teams = self.hw_rule("hwTeams", 0.0) != 0.0;
        let need = self.hw_need();
        let (base, v) = (hw_base(&self.grid), hw_rate(&self.grid));
        *self.hw() = Hw { base, v, need, teams, ..Default::default() };
        self.hw_publish();
        self.mini.as_mut().unwrap().hud = format!("First to {need}");
    }
    pub(crate) fn hw_begin(&mut self) {
        self.hw_new_round(0);
    }
    /// newRound(hold): the round's books fresh; after the first, everyone placed on a spawn of their own and held
    fn hw_new_round(&mut self, hold: u32) {
        let t = self.tick;
        self.mini.as_mut().unwrap().outs.clear();
        let all = self.mini_playing();
        let in_it: Vec<(u8, u8)> = all.iter().map(|&k| (self.players[k].id, self.players[k].team)).collect();
        let need = self.hw_need();
        {
            let d = self.hw();
            d.touched.clear();
            d.in_it = in_it;
            d.r += 1;
            d.gap = false;
            d.s = t + hold;
            d.rise = t + hold + RISE_AT;
            d.until = 0;
            d.won = None;
            d.wt = None;
            d.need = need;
        }
        if hold > 0 {
            self.hw_place_all(&all);
            self.hw().placing = true;
            for &k in &all {
                let id = self.players[k].id;
                let at = self.hw_ref().unwrap().spots.iter().find(|s| s.0 == id).map(|s| s.1);
                self.mode_respawn_at(k, at);
            }
            self.hw().placing = false;
            self.hw_settle();
        }
        self.hw_publish();
        let r = self.hw().r;
        self.mini.as_mut().unwrap().hud = format!("Round {r}");
    }
    /// placeAll: a spawn each, shuffled (sort(() => Math.random() - 0.5)), teams from their own colour's first
    fn hw_place_all(&mut self, all: &[usize]) {
        self.hw().spots.clear();
        let free: Vec<(u8, f64, f64)> = (1..=4u8).flat_map(|t| self.spawns.get(t as usize).cloned().unwrap_or_default().into_iter().map(move |s| (t, s.0, s.1))).collect();
        let mut used = vec![false; free.len()];
        let mut order = all.to_vec();
        super::nextgame::v8_random_sort(&mut order, &mut || self.random());
        let teams = self.hw().teams;
        for k in order {
            let team = self.players[k].team;
            let open: Vec<usize> = (0..free.len()).filter(|&j| !used[j]).collect();
            let own: Vec<usize> = if teams { open.iter().copied().filter(|&j| free[j].0 == team).collect() } else { open.clone() };
            let from = if own.is_empty() { open } else { own };
            if from.is_empty() {
                continue;
            }
            let j = from[(self.random() * from.len() as f64).floor() as usize];
            used[j] = true;
            let id = self.players[k].id;
            self.hw().spots.push((id, (free[j].1, free[j].2)));
        }
    }
    /// settle(): every ball in the round holds one known jump state (hwSettle)
    fn hw_settle(&mut self) {
        let ids: Vec<u8> = self.hw().in_it.iter().map(|x| x.0).collect();
        for k in self.mini_playing() {
            if ids.contains(&self.players[k].id) {
                let j = &mut self.players[k].gj.jump;
                j.cooldown = 0;
                j.rising = false;
                j.give_air();
                j.up = false;
            }
        }
    }
    /// spawnAt(p): none while a round is on (a ball out comes back with the next), else its spot, else the room's pick
    pub(crate) fn hw_spawn_at(&self, i: usize) -> Option<Option<(f64, f64)>> {
        let d = self.hw_ref()?;
        let on = self.mini.as_ref().map_or(false, |m| m.on);
        if !d.placing && on && self.mini_counting() && d.r > 0 && !d.gap {
            return Some(None);
        }
        let id = self.players[i].id;
        d.spots.iter().find(|s| s.0 == id).map(|s| Some(s.1))
    }
    /// hold(p): before go, everyone in the round holds still
    pub(crate) fn hw_hold(&self, i: usize) -> bool {
        let Some(d) = self.hw_ref() else { return false };
        let on = self.mini.as_ref().map_or(false, |m| m.on);
        on && self.mini_counting() && !d.gap && self.tick < d.s && d.in_it.iter().any(|x| x.0 == self.players[i].id)
    }
    /// touch(a, b): each one's last touch by the other (any touch, the round on or not)
    pub(crate) fn hw_touch(&mut self, a: usize, b: usize) {
        let (ia, ib, t) = (self.players[a].id, self.players[b].id, self.tick);
        let d = self.hw();
        for (x, y) in [(ia, ib), (ib, ia)] {
            match d.touched.iter_mut().find(|e| e.0 == x) {
                Some(e) => e.1 = (y, t),
                None => d.touched.push((x, (y, t))),
            }
        }
    }
    fn hw_in(&self, id: u8) -> bool {
        self.hw_ref().map_or(false, |d| d.in_it.iter().any(|x| x.0 == id))
    }
    pub(crate) fn hw_step(&mut self) {
        let t = self.tick;
        let d = self.hw().clone();
        if d.gap {
            if t >= d.until {
                self.hw_new_round(HOLD);
            }
            return;
        }
        if t < d.s {
            self.hw_settle();
            return;
        }
        self.hw_fall_step();
        self.hw_round_step();
        let d = self.hw().clone();
        if t % 15 == 0 && !d.gap {
            let left = self.mini_playing().into_iter().filter(|&k| { let id = self.players[k].id; self.hw_in(id) && self.mini_in_round(id) && self.players[k].alive }).count();
            let hud = format!("Round {} · {left} left{}", d.r, if t >= d.rise { " · the line rises" } else { "" });
            self.mini.as_mut().unwrap().hud = hud;
        }
    }
    /// fallStep(): under the line is out (the last toucher's within the credit); everyone at once, the highest stays
    fn hw_fall_step(&mut self) {
        let line = Self::hw_line(self.hw_ref().unwrap(), self.tick);
        let left: Vec<usize> = self.mini_live().into_iter().filter(|&k| { let id = self.players[k].id; self.hw_in(id) && self.mini_in_round(id) }).collect();
        let mut under: Vec<usize> = left.iter().copied().filter(|&k| self.mini_pos(k).1 >= line).collect();
        if under.is_empty() {
            return;
        }
        if under.len() == left.len() && left.len() > 1 {
            let mut top = under[0];
            for &k in &under {
                if self.mini_pos(k).1 < self.mini_pos(top).1 {
                    top = k;
                }
            }
            under.retain(|&k| k != top);
        }
        let (w, h) = (self.w as f64, self.h as f64);
        let teams = self.hw().teams;
        for k in under {
            let (qx, qy) = self.mini_pos(k);
            let id = self.players[k].id;
            let t = self.tick;
            let d = self.hw();
            let hit = d.touched.iter().find(|e| e.0 == id).map(|e| e.1);
            d.touched.retain(|e| e.0 != id);
            let by = hit.filter(|h| t - h.1 < CREDIT).and_then(|h| self.idx(h.0)).filter(|&b| b != k && (!teams || self.players[b].team != self.players[k].team));
            self.pop(k, by, "fall", Some((qx.min(w).max(0.0), qy.min(h))));
        }
    }
    /// roundStep(): the round over when one ball (or team) is left, or none
    fn hw_round_step(&mut self) {
        let d = self.hw().clone();
        let in_it: Vec<usize> = self.mini_playing().into_iter().filter(|&k| self.hw_in(self.players[k].id)).collect();
        let alive: Vec<usize> = in_it.iter().copied().filter(|&k| self.mini_in_round(self.players[k].id) && self.players[k].alive).collect();
        let mut teams_at_start: Vec<u8> = in_it.iter().map(|&k| self.players[k].team).collect();
        teams_at_start.sort();
        teams_at_start.dedup();
        let mut alive_teams: Vec<u8> = vec![];
        for &k in &alive {
            if !alive_teams.contains(&self.players[k].team) {
                alive_teams.push(self.players[k].team);
            }
        }
        let over = if in_it.is_empty() {
            true
        } else if d.teams && teams_at_start.len() >= 2 {
            alive_teams.len() <= 1
        } else if in_it.len() >= 2 {
            alive.len() <= 1
        } else {
            alive.is_empty()
        };
        if !over {
            return;
        }
        let t = self.tick;
        let mut line = "Nobody left.".to_string();
        let mut won = None;
        let mut wt = None;
        if d.teams {
            let team = if alive_teams.len() == 1 { alive_teams[0] } else { 0 };
            wt = Some(team);
            if team != 0 {
                let n = super::mini::get(&d.team_wins, team).unwrap_or(0) + 1;
                super::mini::set(&mut self.hw().team_wins, team, n);
                for &k in &alive {
                    self.players[k].ext.stats.captures += 1;
                }
                line = format!("{} takes round {}.", team_word(team), d.r);
            }
            let tw = self.hw().team_wins.clone();
            for k in self.mini_playing() {
                let (id, team) = (self.players[k].id, self.players[k].team);
                self.mini.as_mut().unwrap().set_pts(id, super::mini::get(&tw, team).unwrap_or(0) as i64);
            }
        } else {
            let w = if alive.len() == 1 { Some(alive[0]) } else { None };
            won = Some(w.map_or(0, |k| self.players[k].id));
            if let Some(k) = w {
                let id = self.players[k].id;
                let n = super::mini::get(&d.wins, id).unwrap_or(0) + 1;
                super::mini::set(&mut self.hw().wins, id, n);
                self.mini.as_mut().unwrap().set_pts(id, n as i64);
                self.players[k].ext.stats.captures += 1;
                line = format!("{} takes round {}.", self.players[k].name, d.r);
            }
        }
        {
            let h = self.hw();
            h.gap = true;
            h.until = t + GAP;
            h.won = won;
            h.wt = wt;
        }
        self.hw_publish();
        self.mini.as_mut().unwrap().hud = line[..line.len() - 1].to_string();
        match self.hw_champion() {
            Some(c) => {
                self.system(&format!("{c} wins."), None);
                self.mini_end();
            }
            None => self.system(&line, None),
        }
    }
    fn hw_champion(&self) -> Option<String> {
        let d = self.hw_ref()?;
        let need = self.hw_need();
        if d.teams {
            return d.team_wins.iter().find(|x| x.1 >= need).map(|x| team_word(x.0).to_string());
        }
        self.mini_playing().into_iter().find(|&k| super::mini::get(&d.wins, self.players[k].id).unwrap_or(0) >= need).map(|k| self.players[k].name.clone())
    }
    /// left(p): their wins and their place in the round go
    pub(crate) fn hw_left(&mut self, id: u8) {
        if self.hw_ref().is_none() {
            return;
        }
        let d = self.hw();
        d.wins.retain(|x| x.0 != id);
        d.in_it.retain(|x| x.0 != id);
    }
    /// rank(): rounds won, then how they did this round (still on, then the last out first)
    pub(crate) fn hw_rank(&self) -> Vec<Vec<u8>> {
        let d = self.hw_ref().unwrap();
        let m = self.mini.as_ref().unwrap();
        let all = self.mini_playing();
        let standing = |k: usize| -> f64 {
            let id = self.players[k].id;
            if self.hw_in(id) && self.mini_in_round(id) && self.players[k].alive { 1e6 } else { m.outs.iter().position(|&o| o == id).map_or(-1.0, |p| p as f64) }
        };
        let won = |k: usize| -> u32 { if d.teams { super::mini::get(&d.team_wins, self.players[k].team).unwrap_or(0) } else { super::mini::get(&d.wins, self.players[k].id).unwrap_or(0) } };
        if d.teams {
            let mut teams: Vec<u8> = vec![];
            for &k in &all {
                if !teams.contains(&self.players[k].team) {
                    teams.push(self.players[k].team);
                }
            }
            let best = |team: u8| all.iter().filter(|&&k| self.players[k].team == team).map(|&k| standing(k)).fold(f64::NEG_INFINITY, f64::max);
            teams.sort_by(|&a, &b| {
                let (wa, wb) = (super::mini::get(&d.team_wins, a).unwrap_or(0), super::mini::get(&d.team_wins, b).unwrap_or(0));
                wb.cmp(&wa).then(best(b).partial_cmp(&best(a)).unwrap_or(std::cmp::Ordering::Equal))
            });
            return teams.into_iter().map(|t| all.iter().filter(|&&k| self.players[k].team == t).map(|&k| self.players[k].id).collect()).collect();
        }
        let mut sorted = all.clone();
        sorted.sort_by(|&a, &b| won(b).cmp(&won(a)).then(standing(b).partial_cmp(&standing(a)).unwrap_or(std::cmp::Ordering::Equal)));
        let mut groups: Vec<Vec<u8>> = vec![];
        let mut prev: Option<usize> = None;
        for k in sorted {
            match prev {
                Some(p) if won(p) == won(k) && standing(p) == standing(k) => groups.last_mut().unwrap().push(self.players[k].id),
                _ => groups.push(vec![self.players[k].id]),
            }
            prev = Some(k);
        }
        groups
    }
    pub(crate) fn hw_winner(&self) -> u8 {
        let rank = self.hw_rank();
        let top = rank.first().cloned().unwrap_or_default();
        if top.is_empty() {
            return 0;
        }
        let team_of = |id: u8| self.idx(id).map_or(0, |k| self.players[k].team);
        if self.hw_ref().unwrap().teams {
            return team_of(top[0]);
        }
        if top.len() == 1 { team_of(top[0]) } else { 0 }
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/hw.rs"] pub(crate) mod test_set;
