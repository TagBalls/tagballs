//! Scrims in a custom game's room (server/scrimRoom.ts; host.ts connect's scrimSeat), ranked matches among them. World
//! says who plays where on each join to a private room (`scrim-seat`: net.rs asks before the seat is taken, until it knows
//! the room is none); nobody hosts. Each team is on its own side (starters first), team tags in the players list, a
//! captain's Start once the sides are even, the start once both are full or at the deadline, a side with nobody there
//! forfeits (World's `scrim-noshow`, a write that counts), and the record carries the team match once.
use super::*;
use serde_json::{json, Value};

/// a scrim's room (scrimRoom.ts): World's seat, each member's side (team, starter, captain), decided, checking
#[derive(Debug, Clone)]
pub struct Scrim {
    pub seat: Value,
    pub side: Vec<(i64, u8, bool, bool)>,
    pub done: bool,
    pub checking: bool,
}
#[derive(Default, Debug)]
pub struct Matches {
    /// room.scrim: None unknown, Some(None) not a scrim room, Some(Some(..)) a scrim's
    pub scrim: Option<Option<Scrim>>,
    /// nobody hosts (hostId -1: a scrim)
    pub nobody: bool,
    /// the room's name (Room.name)
    pub name: Option<String>,
    /// the scrim's next check (ms, the room's clock)
    pub scrim_next: Option<f64>,
    /// World's writes waiting (scrim-noshow), for net.rs
    pub noshow: Vec<Value>,
    /// a ranked match's room: the scrim seat's `ranked` (rankedmatch.rs)
    pub ranked: Option<super::rankedmatch::RankedMatch>,
}

fn n(v: &Value) -> f64 {
    v.as_f64().unwrap_or(0.0)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn is_scrim(&self) -> bool {
        matches!(self.custom.m.scrim, Some(Some(_)))
    }
    /// a match's room, a scrim's
    pub(crate) fn is_match(&self) -> bool {
        self.is_scrim()
    }
    /// net.rs: ask World for this joiner's scrim seat (room.scrim !== null)
    pub fn wants_scrim_seat(&self) -> bool {
        self.is_private && !matches!(self.custom.m.scrim, Some(None))
    }

    // ---------- scrims (scrimRoom.ts) ----------
    /// scrimJoin: World's answer (None: the ask failed, Some(Null): not a scrim room, else the seat); the team, or None
    pub fn scrim_seat(&mut self, ans: Option<Value>, user: Option<i64>) -> Option<u8> {
        if let Some(s) = &ans {
            if s.is_null() {
                if self.custom.m.scrim.is_none() {
                    self.custom.m.scrim = Some(None);
                }
                return None;
            }
            if s.is_object() {
                if self.is_scrim() {
                    self.scrim_update(s.clone());
                } else {
                    self.custom.m.scrim = Some(Some(Scrim { seat: s.clone(), side: vec![], done: s["over"] == true, checking: false }));
                    self.scrim_update(s.clone());
                    let mut settings = if s["settings"].is_object() { s["settings"].clone() } else { json!({}) };
                    settings["bots"] = json!(false);
                    settings["listed"] = json!(false);
                    settings["mercy"] = json!(0);
                    settings["switching"] = json!("off");
                    // (a ranked match's: its bot seats, rankedmatch.rs)
                    self.lr_start(s, &mut settings);
                    self.apply_as_host(&settings);
                    self.custom.m.nobody = true;
                    self.next.host_id = 0;
                }
            }
        }
        if self.is_scrim() {
            let team = self.scrim_join(user);
            // (a substitute's seat, rankedmatch.rs)
            self.lr_joined(user, team);
            return Some(team);
        }
        None
    }
    fn scrim(&self) -> &Scrim {
        self.custom.m.scrim.as_ref().unwrap().as_ref().unwrap()
    }
    fn scrim_mut(&mut self) -> &mut Scrim {
        self.custom.m.scrim.as_mut().unwrap().as_mut().unwrap()
    }
    /// ScrimRoom.update: a fresh roster; anyone on the wrong side moves to watch
    fn scrim_update(&mut self, seat: Value) {
        let mut side = vec![];
        for (k, s) in seat["sides"].as_array().cloned().unwrap_or_default().iter().enumerate().take(2) {
            for m in s["members"].as_array().cloned().unwrap_or_default() {
                let Some(id) = m["id"].as_i64() else { continue };
                if !side.iter().any(|x: &(i64, u8, bool, bool)| x.0 == id) {
                    side.push((id, k as u8 + 1, m["starter"] == true, m["captain"] == true));
                }
            }
        }
        let sc = self.scrim_mut();
        if seat["over"] == true {
            sc.done = true;
        }
        sc.seat = seat;
        sc.side = side;
        let seat = sc.seat.clone();
        self.lr_roster(&seat);
        let wrong: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0 && p.team != self.scrim_team_of(p.ext.user_id)).map(|p| p.id).collect();
        for id in wrong {
            if let Some(i) = self.idx(id) {
                self.set_team_why(i, 0, true, Some("not on this team"));
            }
        }
    }
    fn scrim_team_of(&self, user: Option<i64>) -> u8 {
        user.and_then(|u| self.scrim().side.iter().find(|s| s.0 == u).map(|s| s.1)).unwrap_or(0)
    }
    /// ScrimRoom.join: their side if it has a seat, else watching (a starter in the lobby takes a sub's seat)
    fn scrim_join(&mut self, user: Option<i64>) -> u8 {
        let team = self.scrim_team_of(user);
        if team == 0 {
            return 0;
        }
        // (a ranked match: its roster's people on the side, rankedmatch.rs)
        let size = self.lr_people_cap(team).unwrap_or_else(|| self.scrim().seat["size"].as_u64().unwrap_or(0) as usize);
        if self.team_count(team, false) < size {
            return team;
        }
        let starter = self.scrim().side.iter().any(|s| Some(s.0) == user && s.2);
        if starter && self.phase == PHASE_WARMUP {
            let side = self.scrim().side.clone();
            if let Some(i) = self.players.iter().position(|p| p.bot.is_none() && p.team == team && p.ext.user_id.map_or(false, |u| !side.iter().any(|s| s.0 == u && s.2))) {
                self.set_team_why(i, 0, true, Some("for a starter"));
                return team;
            }
        }
        0
    }
    /// ScrimRoom.refuses
    pub(crate) fn scrim_refuses(&self, i: usize, team: u8) -> Option<String> {
        if !self.is_scrim() {
            return None;
        }
        let p = &self.players[i];
        if team == 0 || p.bot.is_some() {
            return None;
        }
        let mine = self.scrim_team_of(p.ext.user_id);
        if mine == 0 {
            return Some("Scrim seats are for the two teams.".into());
        }
        // (an idle player's seat held for their substitute: rankedmatch.rs)
        if let Some(why) = self.lr_refuses(p.ext.user_id, team) {
            return Some(why);
        }
        (mine != team).then(|| "That\u{2019}s the other team\u{2019}s side.".into())
    }
    /// ScrimRoom.tagOf: the players list's `tt`
    /// scrim_tag's parts borrowed (the players list writes them as text, statemsg.rs): the side's tag and color, captain
    pub(crate) fn scrim_tag_parts(&self, user: Option<i64>, bot: bool) -> Option<(&Value, &Value, bool)> {
        if !self.is_scrim() || bot {
            return None;
        }
        let t = self.scrim_team_of(user);
        if t == 0 {
            return None;
        }
        let s = &self.scrim().seat["sides"][(t - 1) as usize];
        Some((&s["tag"], &s["color"], self.scrim().side.iter().any(|x| Some(x.0) == user && x.3)))
    }
    pub(crate) fn scrim_tag(&self, user: Option<i64>, bot: bool) -> Option<Value> {
        if !self.is_scrim() || bot {
            return None;
        }
        let t = self.scrim_team_of(user);
        if t == 0 {
            return None;
        }
        let s = &self.scrim().seat["sides"][(t - 1) as usize];
        let mut v = json!({ "tag": s["tag"], "color": s["color"] });
        if self.scrim().side.iter().any(|x| Some(x.0) == user && x.3) {
            v["cap"] = json!(true);
        }
        Some(v)
    }
    /// ScrimRoom.info: the lobby's view (RoomInfo.scrim)
    pub(crate) fn scrim_info(&self) -> Option<Value> {
        if !self.is_scrim() {
            return None;
        }
        let sc = self.scrim();
        let side = |k: usize| json!({ "tag": sc.seat["sides"][k]["tag"], "color": sc.seat["sides"][k]["color"] });
        Some(json!({ "tags": [side(0), side(1)], "size": sc.seat["size"], "deadline": sc.seat["deadline"], "over": sc.done }))
    }
    /// ScrimRoom.report: the saved game's teamMatch, once
    pub(crate) fn scrim_report(&mut self) -> Option<Value> {
        if !self.is_scrim() || self.scrim().done {
            return None;
        }
        let code = self.custom.code.clone().unwrap_or_default();
        let sc = self.scrim_mut();
        sc.done = true;
        let id = sc.seat["id"].clone();
        self.admin.room_dirty = true;
        Some(json!({ "id": id, "room": code }))
    }
    /// ScrimRoom.askStart: a captain's Start once both sides have the same number
    pub(crate) fn scrim_ask_start(&mut self, i: usize) {
        if !self.is_scrim() || self.scrim().done || self.phase != PHASE_WARMUP {
            return;
        }
        let (pid, user) = (self.players[i].id, self.players[i].ext.user_id);
        if user.map_or(true, |u| !self.scrim().side.iter().any(|s| s.0 == u && s.3)) {
            return self.say_to(pid, json!({ "t": "error", "msg": "Captains start scrims." }));
        }
        let (r, b) = (self.team_count(1, false), self.team_count(2, false));
        if r == 0 || r != b {
            return self.say_to(pid, json!({ "t": "error", "msg": "Sides need the same number of players." }));
        }
        self.scrim_start();
    }
    fn scrim_start(&mut self) {
        self.scrim_mut().checking = false;
        self.custom.m.scrim_next = None;
        if self.phase == PHASE_WARMUP {
            self.start_countdown();
        }
    }
    /// ScrimRoom.arrived: someone came in: maybe start, and keep watching the clock (every 2 s)
    pub fn scrim_arrived(&mut self) {
        if !self.is_scrim() {
            return;
        }
        self.scrim_check();
        if self.is_scrim() && !self.scrim().checking && !self.scrim().done && self.phase == PHASE_WARMUP {
            self.scrim_mut().checking = true;
            self.custom.m.scrim_next = Some(self.date_now() + 2000.0);
        }
    }
    fn scrim_check(&mut self) {
        if self.scrim().done || self.phase != PHASE_WARMUP || !self.players.iter().any(|p| p.bot.is_none()) {
            self.scrim_mut().checking = false;
            self.custom.m.scrim_next = None;
            return;
        }
        let (r, b) = (self.team_count(1, false), self.team_count(2, false));
        let size = self.scrim().seat["size"].as_u64().unwrap_or(0) as usize;
        if r >= size && b >= size {
            return self.scrim_start();
        }
        if self.date_now() < n(&self.scrim().seat["deadline"]) {
            return;
        }
        if r > 0 && b > 0 {
            self.system("Time\u{2019}s up. Playing with who\u{2019}s here.", None);
            return self.scrim_start();
        }
        self.scrim_mut().done = true;
        self.scrim_mut().checking = false;
        self.custom.m.scrim_next = None;
        let sides = self.scrim().seat["sides"].clone();
        let tag = |k: usize| sides[k]["tag"].as_str().unwrap_or("").to_string();
        let line = if r == 0 && b == 0 { "Nobody showed.".to_string() } else if r == 0 { format!("{} didn\u{2019}t show. {} wins by forfeit.", tag(0), tag(1)) } else { format!("{} didn\u{2019}t show. {} wins by forfeit.", tag(1), tag(0)) };
        self.system(&line, None);
        self.admin.room_dirty = true;
        let code = self.custom.code.clone().unwrap_or_default();
        self.custom.m.noshow.push(json!({ "code": code, "missing": [r == 0, b == 0] }));
    }
    /// each tick: the cup's deadline and the scrim's 2 s check (the Node room's timers, on the room's clock)
    pub(crate) fn matches_tick(&mut self) {
        let now = self.date_now();
        if self.custom.m.scrim_next.map_or(false, |d| now >= d) && self.is_scrim() {
            self.custom.m.scrim_next = Some(now + 2000.0);
            self.scrim_check();
        }
    }
}
