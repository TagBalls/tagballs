use super::*;
#[cfg(any(test, feature = "send-check"))]
use serde_json::{json, Value};

/// shared/lives.ts LIVES_MAX, LIFE_PICK_R, LIFE_BACK_TICKS
const LIVES_MAX: u32 = 9;
const LIFE_PICK_R: f64 = 0.85;
const LIFE_BACK_TICKS: u32 = 30 * 60;

#[derive(Default)]
pub struct Lives {
    /// what everyone starts with; 0: off
    max: u32,
    /// lives left by player key, in the order they were set (a Map's)
    left: Vec<(String, u32)>,
    over: bool,
    /// extra life pieces taken: the mark's index among the map's 'life' marks, the tick it's back (a Map's order)
    got: Vec<(usize, u32)>,
}

impl Lives {
    pub(crate) fn on(&self) -> bool {
        self.max > 0
    }
    fn get(&self, key: &str) -> Option<u32> {
        self.left.iter().find(|e| e.0 == key).map(|e| e.1)
    }
    fn set(&mut self, key: String, n: u32) {
        let n = n.min(LIVES_MAX);
        match self.left.iter_mut().find(|e| e.0 == key) {
            Some(e) => e.1 = n,
            None => self.left.push((key, n)),
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Lives.key: the player's key, else its id
    fn lives_key(&self, i: usize) -> String {
        let p = &self.players[i];
        match (&p.bot, &p.ext.key) {
            (None, Some(k)) => k.clone(),
            _ => format!("p:{}", p.id),
        }
    }
    /// lives left (None: lives off, or not played yet: the full count)
    fn lives_count(&self, i: usize) -> Option<u32> {
        if !self.lives.on() {
            return None;
        }
        self.lives.get(&self.lives_key(i))
    }
    /// Lives.out: none left
    pub(crate) fn lives_out(&self, i: usize) -> bool {
        self.lives.on() && self.lives_count(i) == Some(0)
    }
    /// Lives.begin, as a game starts (Room.startCountdown): everyone on a team gets the count; 0 turns lives off
    pub(crate) fn lives_begin(&mut self) {
        let n = if self.is_private { super::rules::value(&self.settings["rules"], "lives") } else { 0.0 };
        let n = if n.is_finite() { n.floor().max(0.0) } else { 0.0 };
        self.lives.max = (n as u32).min(LIVES_MAX);
        self.lives.left.clear();
        self.lives.got.clear();
        self.lives.over = false;
        if !self.lives.on() {
            return;
        }
        for i in 0..self.players.len() {
            if self.players[i].team != 0 && !self.players[i].spare {
                let (k, m) = (self.lives_key(i), self.lives.max);
                self.lives.set(k, m);
            }
        }
    }
    pub(crate) fn lives_begin_n(&mut self, n: u32) {
        self.lives.max = n.min(LIVES_MAX);
        self.lives.left.clear();
        self.lives.got.clear();
        self.lives.over = false;
        if !self.lives.on() {
            return;
        }
        for i in 0..self.players.len() {
            if self.players[i].team != 0 && !self.players[i].spare {
                let (k, m) = (self.lives_key(i), self.lives.max);
                self.lives.set(k, m);
            }
        }
    }
    pub(crate) fn lives_set(&mut self, i: usize, n: u32) {
        if !self.lives.on() {
            return;
        }
        let k = self.lives_key(i);
        self.lives.set(k, n);
    }
    pub(crate) fn lives_gain(&mut self, i: usize) {
        let n = self.lives_count_or_max(i) + 1;
        self.lives_set(i, n);
    }
    /// the count, or the full count when they haven't played yet
    pub(crate) fn lives_count_or_max(&self, i: usize) -> u32 {
        self.lives_count(i).unwrap_or(self.lives.max)
    }
    /// Lives.countOf: by player key (a player who left: Endless resume)
    pub(crate) fn lives_count_of(&self, key: &str) -> Option<u32> {
        if self.lives.on() { self.lives.get(key) } else { None }
    }
    /// Lives.stop, as the game ends
    pub(crate) fn lives_stop(&mut self) {
        self.lives.max = 0;
        self.lives.left.clear();
        self.lives.got.clear();
    }
    /// Lives.popped: a pop that counts costs one; the last one says so to a person
    pub(crate) fn lives_popped(&mut self, i: usize) {
        if !self.lives.on() || self.players[i].team == 0 || self.players[i].spare {
            return;
        }
        let n = self.lives_count(i).unwrap_or(self.lives.max).saturating_sub(1);
        let k = self.lives_key(i);
        self.lives.set(k, n);
        if n == 0 && self.players[i].bot.is_none() {
            let id = self.players[i].id;
            self.tell(id, "Out of lives. You watch until the next game.");
        }
    }
    /// Lives.mayRespawn
    pub(crate) fn lives_may_respawn(&self, i: usize) -> bool {
        !self.lives_out(i)
    }
    /// Lives.joined: someone sat down mid-game gets the full count, unless they already had some (a refresh)
    pub(crate) fn lives_joined(&mut self, i: usize) {
        if !self.lives.on() || self.lives_count(i).is_some() {
            return;
        }
        let (k, m) = (self.lives_key(i), self.lives.max);
        self.lives.set(k, m);
    }
    /// Lives.decided: a side all out, the other side the winner (0: everyone out); None while both have someone in
    pub(crate) fn lives_decided(&self) -> Option<u8> {
        if !self.lives.on() {
            return None;
        }
        let sides: Vec<u8> = [1u8, 2].into_iter().filter(|&t| self.players.iter().any(|p| p.team == t && !p.spare)).collect();
        if sides.is_empty() {
            return None;
        }
        let alive: Vec<u8> = sides.iter().copied().filter(|&t| (0..self.players.len()).any(|i| self.players[i].team == t && !self.players[i].spare && !self.lives_out(i))).collect();
        if alive.len() == sides.len() {
            return None;
        }
        Some(if alive.len() == 1 { alive[0] } else { 0 })
    }
    /// Lives.tick after the step: a game of lives that's over ends
    pub(crate) fn lives_tick(&mut self) {
        if !self.lives.on() {
            return;
        }
        let counting = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        // (extra life pieces: the taken ones back at their time, then each one showing to the first ball over it)
        let t = self.tick;
        self.lives.got.retain(|g| t < g.1);
        let spots: Vec<(f64, f64)> = self.map_def["marks"].as_array().map_or(vec![], |a| a.iter().filter(|m| m["k"].as_str() == Some("life")).map(|m| (m["x"].as_f64().unwrap_or(0.0), m["y"].as_f64().unwrap_or(0.0))).collect());
        if !spots.is_empty() && counting {
            for (n, &(mx, my)) in spots.iter().enumerate() {
                if self.lives.got.iter().any(|g| g.0 == n) {
                    continue;
                }
                for i in 0..self.players.len() {
                    let p = &self.players[i];
                    if !p.alive || p.h < 0 || p.team == 0 || p.spare {
                        continue;
                    }
                    let b = self.sim.body(p.h);
                    if (b.px - mx) * (b.px - mx) + (b.py - my) * (b.py - my) > LIFE_PICK_R * LIFE_PICK_R {
                        continue;
                    }
                    let c = self.lives_count(i).unwrap_or(self.lives.max);
                    if c >= LIVES_MAX {
                        continue;
                    }
                    let k = self.lives_key(i);
                    self.lives.set(k, c + 1);
                    self.lives.got.push((n, t + LIFE_BACK_TICKS));
                    if self.players[i].bot.is_none() {
                        let id = self.players[i].id;
                        self.tell(id, "Extra life.");
                    }
                    break;
                }
            }
        }
        if !self.lives.over && counting && self.lives_decided().is_some() {
            self.lives.over = true;
            self.end_game();
        }
    }
    /// lives_state written straight as text under "lives" (statemsg.rs state_write)
    pub(crate) fn lives_state_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::{num_keys, with_pairs, JsonWrite};
        if !self.lives.on() {
            return;
        }
        s.obj("lives", |st| {
            with_pairs(|ids| {
                ids.extend((0..self.players.len()).filter(|&i| self.players[i].team != 0 && !self.players[i].spare).map(|i| (self.players[i].id as u64, self.lives_count(i).unwrap_or(self.lives.max) as u64)));
                ids.sort_unstable_by_key(|e| e.0);
                num_keys(st.key("n"), ids.iter().copied(), |o, c| c.json_write(o));
            });
            st.set("max", &self.lives.max);
            if !self.lives.got.is_empty() {
                with_pairs(|got| {
                    got.extend(self.lives.got.iter().map(|g| (g.0 as u64, 0)));
                    got.sort_unstable();
                    super::statemsg::arr(st.key("got"), got.iter(), |o, g| g.0.json_write(o));
                });
            }
        });
    }
    /// GameState.lives: the counts by ball id, and the start count
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn lives_state(&self) -> Option<Value> {
        if !self.lives.on() {
            return None;
        }
        // (keyed by ball id, ascending, as JavaScript orders an object's integer keys)
        let mut ids: Vec<(u8, u32)> = (0..self.players.len()).filter(|&i| self.players[i].team != 0 && !self.players[i].spare).map(|i| (self.players[i].id, self.lives_count(i).unwrap_or(self.lives.max))).collect();
        ids.sort_unstable_by_key(|e| e.0);
        let mut n = serde_json::Map::new();
        for (id, c) in ids {
            n.insert(id.to_string(), json!(c));
        }
        let mut st = json!({ "n": n, "max": self.lives.max });
        if !self.lives.got.is_empty() {
            let mut got: Vec<usize> = self.lives.got.iter().map(|g| g.0).collect();
            got.sort();
            st["got"] = json!(got);
        }
        Some(st)
    }
}
