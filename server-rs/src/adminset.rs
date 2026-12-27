use super::*;
use serde_json::json;

const ADMIN_TIME: (f64, f64) = (1.0, 30.0);
const ADMIN_CAPS: (f64, f64) = (0.0, 20.0);
const ADMIN_SCORE_MAX: f64 = 99.0;
const LIVE_GO: u32 = 60;
/// switch-game: Switch game's countdown on the new map, 3 s ("Switching to <map>" on every page meanwhile)
pub(crate) const SWITCH_GO: u32 = 180;
pub(crate) const MAP_ASK_GAP: u32 = 180;
const MAP_ASK_STALE: u32 = 1800;
/// the replies: a public game's Switch game to a map outside public play (L1); an ask too soon (L2)
pub(crate) const PUBLIC_MAP_NO: &str = "Public games play only their own maps.";
pub(crate) const MAP_ASK_WAIT: &str = "Wait a moment before the next map.";
/// shared/mapModes.ts MODE_LABEL (CAPTURE_LIVE on: Capture the flag with the flag kind)
pub(crate) const MODE_LABEL: [(&str, &str); 11] = [("ctf", "Capture the flag (two flags)"), ("nf", "Capture the flag (one flag)"), ("rally", "Rally"), ("egg", "Eggball"), ("race", "Race"), ("hang", "Hangout"), ("infect", "Infection"), ("trails", "Light trails"), ("disc", "Frisbee"), ("mini", "Mini-game"), ("knock", "Knockout")];

#[derive(Default, Debug)]
pub struct AdminRoom {
    pub normal: (u32, u32, u32),
    /// the room's own caps and mercy, its maps' but Eggball's (mapGame.ts winFor's line: eggline.rs)
    pub line_win: (u32, u32),
    pub rules_touched: bool,
    pub next: Option<String>,
    pub resume: Option<(u32, u32)>,
    pub room_dirty: bool,
    /// the last adminSet map ask of World: its number (custom.rs ask_n) and the tick it was made (L2)
    pub map_ask: Option<(u32, u32)>,
}

/// clamp(Math.round(v), lo, hi) for a JSON number, else None
fn num(v: &Value, lo: f64, hi: f64) -> Option<u32> {
    v.as_f64().filter(|x| x.is_finite()).map(|x| crate::room::js_round(x).max(lo).min(hi) as u32)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the time limit (minutes), caps and mercy now (room.ts settings)
    pub fn limits(&self) -> (u32, u32, u32) {
        (self.time_limit_min, self.cap_limit, self.mercy)
    }
    /// the room's settings (room.ts this.settings, which the brain's roster carries) with the limits now
    pub(crate) fn sync_limits(&mut self) {
        if self.settings.is_object() {
            self.settings["timeLimitMin"] = json!(self.time_limit_min);
            self.settings["capLimit"] = json!(self.cap_limit);
            self.settings["mercy"] = json!(self.mercy);
        }
    }
    pub(crate) fn counting_now(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// touchRules: a change in play makes this game custom to its end
    fn touch_rules(&mut self) {
        if self.counting_now() {
            self.admin.rules_touched = true;
        }
    }
    /// customGame's public part: the limits off their normal ones, or rules changed during the game
    pub(crate) fn admin_custom(&self) -> bool {
        self.admin.rules_touched || (!self.is_private && (self.time_limit_min, self.cap_limit, self.mercy) != self.admin.normal)
    }
    /// settingsSnap: the map, time, caps, mercy and the rest of the settings (a public game changes only the first four)
    pub(crate) fn snap(&self) -> Vec<(&'static str, String)> {
        let s = &self.settings;
        let text = |k: &str| s[k].as_str().unwrap_or("").to_string();
        let rules = s["rules"].as_object().map_or(false, |r| !r.is_empty());
        vec![
            ("map", self.map_def["name"].as_str().unwrap_or("").to_string()),
            ("time", format!("{} min", self.time_limit_min)),
            ("caps", if self.cap_limit > 0 { format!("{} caps", self.cap_limit) } else { "no cap limit".into() }),
            ("mercy", if self.mercy > 0 { format!("mercy {}", self.mercy) } else { "no mercy".into() }),
            ("size", format!("{} a side", self.team_size)),
            ("bots", if s["bots"] == true { format!("bots {}", s["botLevel"].as_str().unwrap_or("regular")) } else { "no bots".into() }),
            ("listed", if s["listed"] == true { "listed".into() } else { "hidden".into() }),
            ("title", text("title")),
            ("rules", if rules { "custom rules".into() } else { "normal rules".into() }),
            ("switching", format!("switching {}", s["switching"].as_str().unwrap_or("fair"))),
            ("flagReset", format!("flag reset {} s", s["flagReset"].as_u64().unwrap_or(0))),
            ("gravity", text("gravityStyle")),
            ("list", self.custom.lists.list.as_ref().map_or("no list".into(), |l| format!("list {}", l.name))),
            ("password", if !self.locked() { "no password".into() } else { "password set".into() }),
        ]
    }
    /// logChanges: the map as before → after, the rest as one row; the keys that changed
    pub(crate) fn log_changes(&mut self, by: Option<i64>, before: &[(&'static str, String)]) -> Vec<&'static str> {
        let after = self.snap();
        let n = after.len().min(before.len());
        let keys: Vec<&'static str> = (0..n).filter(|&k| after[k].1 != before[k].1).map(|k| after[k].0).collect();
        let Some(by) = by.filter(|_| !keys.is_empty()) else { return keys };
        if keys.contains(&"map") {
            self.on_staff(json!({ "by": by, "action": "switch map", "before": before[0].1, "after": after[0].1 }));
        }
        let rest: Vec<String> = (1..n).filter(|&k| after[k].1 != before[k].1).map(|k| if before[k].1.is_empty() { after[k].1.clone() } else { format!("{} \u{2192} {}", before[k].1, if after[k].1.is_empty() { "none" } else { &after[k].1 }) }).collect();
        if !rest.is_empty() {
            self.on_staff(json!({ "by": by, "action": "room settings", "detail": rest.join(", ") }));
        }
        keys
    }
    /// adminLog: one of the room powers in the staff log
    pub(crate) fn admin_log(&mut self, by: Option<i64>, what: &str, detail: &str) {
        if let (Some(by), Some(action)) = (by, super::staff::log_action(what)) {
            self.on_staff(json!({ "by": by, "action": action, "detail": detail }));
        }
    }
    /// publicSettings: a public game's time (1 to 30 min), caps (0 to 20) and mercy (0 to 10)
    fn public_settings(&mut self, s: &Value) {
        let was = (self.time_limit_min, self.cap_limit, self.mercy);
        if let Some(v) = num(&s["timeLimitMin"], 1.0, 30.0) {
            self.time_limit_min = v;
            self.time_limit_ticks = v * 3600;
        }
        if let Some(v) = num(&s["capLimit"], 0.0, 20.0) {
            self.cap_limit = v;
        }
        if let Some(v) = num(&s["mercy"], 0.0, 10.0) {
            self.mercy = v;
        }
        if (self.time_limit_min, self.cap_limit, self.mercy) != was {
            self.sync_limits();
            self.touch_rules();
        }
    }
    /// a map this room can play by id (resolveMap's part tb-rooms has: its catalog)
    fn playable_id(&self, id: &Value) -> Option<String> {
        id.as_str().filter(|id| self.next.catalog.contains_key(*id)).map(String::from)
    }
    fn map_name_of(&self, id: &str) -> String {
        self.next.catalog.get(id).and_then(|e| e.map["name"].as_str()).unwrap_or("").to_string()
    }

    /// the 'settings' message from a signed-in admin in a public game (staffSettings): the map now (a new countdown)
    /// and the limits; logged; "<name> switched the map to <map>." and "<name> changed the game settings."
    pub(crate) fn staff_settings(&mut self, i: usize, s: &Value) {
        let p = &self.players[i];
        let (Some(by), name) = (p.ext.user_id, p.name.clone()) else { return };
        if !p.ext.admin {
            return;
        }
        let before = self.snap();
        let cur = self.map_id();
        let def = s["mapId"].as_str().filter(|w| *w != cur).and_then(|w| self.playable_id(&json!(w)));
        let s = if s.is_object() { s.clone() } else { json!({}) };
        self.public_settings(&s);
        if let Some(d) = def {
            self.change_map(&d);
            self.start_countdown();
        }
        self.admin.room_dirty = true;
        let keys = self.log_changes(Some(by), &before);
        if keys.contains(&"map") {
            let m = self.map_def["name"].as_str().unwrap_or("").to_string();
            self.system(&format!("{name} switched the map to {m}."), None);
        }
        if keys.iter().any(|k| *k != "map") {
            self.system(&format!("{name} changed the game settings."), None);
        }
    }

    /// the 'live' message (liveChange): a custom game's host (or an admin in any game) switches the map (keeping the
    /// score or not), restarts, or changes the settings, all at once
    pub(crate) fn live_change(&mut self, i: usize, msg: &Value) {
        let admin = self.as_admin(i);
        let (pid, name, by) = (self.players[i].id, self.players[i].name.clone(), self.players[i].ext.user_id);
        if self.is_match() || (!self.is_private && !admin) {
            return self.tell(pid, "Only in custom games.");
        }
        if !self.hosts(i) && !admin {
            return self.tell(pid, "Only the host changes the game.");
        }
        // (their results are kept: played as they were made)
        let restart = super::msgs::truthy(&msg["restart"]);
        let live = self.phase == PHASE_COUNTDOWN || self.counting_now();
        let before = self.snap();
        if let Some(s) = msg["settings"].as_object() {
            let mut rest = s.clone();
            for k in ["mapId", "pool", "list", "party", "sandbox"] {
                rest.shift_remove(k);
            }
            // (a co-host never sets the password)
            if self.is_private && self.players[i].id != self.next.host_id {
                rest.shift_remove("password");
            }
            let rest = Value::Object(rest);
            if self.is_private {
                self.host_settings(i, &rest);
                // (rules mid-game too: physics and powerups retune at once, the ones this room plays: rules.rs)
                if live && rest.get("rules").is_some() && !self.custom_rules(&rest["rules"]) {
                    self.tell(pid, super::custom::NEEDS_BACKUP);
                }
            } else {
                self.public_settings(&rest);
            }
            self.admin.room_dirty = true;
            // (a new time limit counts from the start of play)
            if self.phase == PHASE_PLAYING && !restart && rest["timeLimitMin"].is_number() {
                self.phase_ends = (self.tick + 60).max(self.next.game_start + self.time_limit_ticks);
            }
            if !restart && !super::msgs::truthy(&msg["mapId"]) {
                self.system(&format!("{name} changed the settings."), None);
            }
        }
        let admin_by = if admin { by } else { None };
        let cur = self.map_id();
        let keep = super::msgs::truthy(&msg["keepScore"]);
        match msg["mapId"].as_str().filter(|w| *w != cur) {
            Some(w) => match self.playable_id(&json!(w)) {
                Some(d) if self.held_map_refused(&d) => {
                    let line = self.map_refusal_line(crate::expgate::NOT_ALLOWED);
                    self.tell(pid, line)
                }
                Some(d) => self.live_go(Some(d), &name, keep, restart, admin_by, before),
                // (a custom game: World's map by id, custom.rs; a public game plays only maps it holds)
                None if self.is_private => {
                    let (joined, user) = (self.players[i].joined, self.players[i].ext.user_id);
                    self.custom_fetch(w, user, super::custom::MapFor::Live { pid, joined, name, keep, restart, admin_by, before });
                }
                None => self.tell(pid, "Couldn\u{2019}t load that map."),
            },
            None => self.live_go(None, &name, keep, restart, admin_by, before),
        }
    }
    pub(crate) fn live_go(&mut self, def: Option<String>, name: &str, keep: bool, restart: bool, admin_by: Option<i64>, before: Vec<(&'static str, String)>) {
        self.live_switch(def, name, keep, restart, None);
        if admin_by.is_none() {
            return;
        }
        self.log_changes(admin_by, &before);
        if restart {
            let m = self.map_def["name"].as_str().unwrap_or("").to_string();
            self.admin_log(admin_by, "restart", &m);
        }
    }

    /// liveSwitch: the map switch or restart itself; keep holds the score, stats and clock while a game is on
    pub(crate) fn live_switch(&mut self, def: Option<String>, by: &str, keep: bool, restart: bool, say: Option<String>) {
        let live = self.phase == PHASE_COUNTDOWN || self.counting_now();
        let cur = self.map_id();
        if let Some(d) = def.filter(|d| *d != cur) {
            let keep = keep && !restart && self.counting_now();
            let saved = keep.then(|| {
                let left = if self.phase == PHASE_PLAYING { 60.max(self.phase_ends.saturating_sub(self.tick)) } else { self.time_limit_ticks };
                let stats: Vec<(u8, super::stats::Stats)> = self.players.iter().map(|x| (x.id, x.ext.stats.clone())).collect();
                (self.score, self.score34, stats, left, self.tick - self.next.game_start)
            });
            // (a switch ends the map list, lists.rs)
            self.set_list(None, false);
            self.change_map(&d);
            let line = say.unwrap_or_else(|| format!("{by} switched to {}.", self.map_name_of(&d)));
            self.system(&line, None);
            if live || restart {
                self.live_start();
            }
            if let Some((score, score34, stats, left, elapsed)) = saved {
                self.score = score;
                self.score34 = score34;
                for (id, st) in stats {
                    if let Some(k) = self.idx(id) {
                        self.players[k].ext.stats = st;
                    }
                }
                self.admin.resume = Some((left, elapsed));
                // (one game over two maps: custom to the end)
                self.admin.rules_touched = true;
            }
        } else if restart {
            self.change_map(&cur);
            self.live_start();
            self.system(&format!("{by} restarted the game."), None);
        }
        self.admin.room_dirty = true;
    }

    /// liveStart: a fresh countdown of a second (an end screen's leaveEnd first, as room.ts runs it before
    /// startCountdown runs it again)
    fn live_start(&mut self) {
        if self.phase == PHASE_ENDED {
            self.leave_end();
        }
        self.admin.resume = None;
        self.start_countdown();
        self.phase_ends = self.tick + LIVE_GO;
    }

    pub(crate) fn take_admin_next(&mut self) -> Option<String> {
        self.admin.next.take().filter(|d| self.next.catalog.contains_key(d))
    }

    /// room.ts modeMap: a built-in map of the mode (another than this one when there's a choice), drawn with the room's
    /// Math.random from the base's lists (base.rs line, maps-export.ts adminModeMaps): PUBLIC_ROTATION's maps of the
    /// mode when any is left after the checks, else LISTED_MAPS'; never a removed one, nor in a public game one it
    /// never plays (publicOk). The map comes from the catalog or the base's modeDefs (into the catalog), so it plays at
    /// once as on Node. One this room can't play gives the nearest after it in the list that it can, and the admin is
    /// told (degrade, don't refuse). A base without the lists (an older recording): this room's own lists, as before.
    fn mode_map(&mut self, i: usize, mode: &str) -> Option<String> {
        let base = self.next.base.clone();
        let lists = &base["modeMaps"];
        if !lists.is_object() {
            return self.mode_map_lines(mode);
        }
        let cur = self.map_id();
        let strs = |v: &Value| -> Vec<String> { v.as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()) };
        let public_no = strs(&lists["publicNo"]);
        let ok = |id: &String| !self.next.removed.contains(id) && (self.is_private || !public_no.contains(id));
        let rot: Vec<String> = strs(&lists["rot"][mode]).into_iter().filter(|d| ok(d)).collect();
        let all: Vec<String> = if !rot.is_empty() { rot } else { strs(&lists["listed"][mode]).into_iter().filter(|d| ok(d)).collect() };
        let pool: Vec<String> = all.iter().filter(|d| **d != cur).cloned().collect();
        let from = if pool.is_empty() { all.clone() } else { pool };
        if from.is_empty() {
            return None;
        }
        let k = (self.random() * from.len() as f64).floor() as usize;
        let want = from[k].clone();
        // (the drawn map, else the next one after it this room plays, then any of the mode's, this one too)
        let next = from[k..].iter().chain(from[..k].iter()).chain(all.iter()).find(|d| self.mode_plays(&base, d)).cloned();
        let pid = self.players[i].id;
        // (none: the admin is told, and '' says so to admin_set)
        let Some(got) = next else {
            self.tell(pid, "That mode needs a Backup game.");
            return Some(String::new());
        };
        self.take_mode_def(&base, &got);
        if got != want {
            let name = |id: &str| base["modeDefs"][id]["map"]["name"].as_str().map(String::from).unwrap_or_else(|| self.map_name_of(id));
            let line = format!("{} needs a Backup game: {} instead.", name(&want), name(&got));
            self.tell(pid, &line);
        }
        Some(got)
    }
    fn take_mode_def(&mut self, base: &Value, id: &str) {
        if !self.next.catalog.contains_key(id) {
            let e = &base["modeDefs"][id];
            self.next.catalog.insert(id.to_string(), nextgame::MapEntry { map: std::rc::Rc::new(e["map"].clone()), pu_kinds: e["puKinds"].clone(), mode: e["mode"].as_str().unwrap_or("ctf").to_string() });
            self.next.mode_added.push(id.to_string());
        }
    }
    /// switch-game: a built-in map by id this room can play from the base's modeDefs, into the catalog
    fn mode_def_by_id(&mut self, id: &str) -> Option<String> {
        let base = self.next.base.clone();
        (base["modeDefs"][id].is_object() && self.mode_plays(&base, id)).then(|| {
            self.take_mode_def(&base, id);
            id.to_string()
        })
    }
    fn public_switch_ok(&self, id: &str) -> bool {
        let base = &self.next.base;
        let lists = &base["modeMaps"];
        let has = |v: &Value| v.as_array().map_or(false, |a| a.iter().any(|x| x.as_str() == Some(id)));
        if id.is_empty() || id.starts_with("d-") || self.next.removed.iter().any(|r| r == id) || has(&lists["publicNo"]) {
            return false;
        }
        let mut line = self.next.rotation.iter().chain(self.next.rotations.iter().flat_map(|r| r.1.iter())).chain(self.next.alt.iter());
        if line.any(|r| r == id) {
            return true;
        }
        if id.starts_with("u-") {
            return false;
        }
        let listed = |k: &str| lists[k].as_object().map_or(false, |m| m.values().any(has));
        listed("rot") || listed("listed") || base["catalog"].get(id).is_some()
    }
    fn map_ask_busy(&self) -> bool {
        let Some((n, at)) = self.admin.map_ask else { return false };
        let age = self.tick.saturating_sub(at);
        let out = self.custom.asks.iter().any(|a| a.0 == n) || self.custom.pending.iter().any(|p| p.0 == n);
        age < MAP_ASK_GAP || (out && age < MAP_ASK_STALE)
    }
    /// a map of modeMap's lists this room can play: one it holds, or one of the base's modeDefs it plays as a custom
    /// game would take it (custom.rs map_problem_with, with this game's bots and rules), in a public game with no props
    /// (the bots' copy of a public room has none: contraptions.rs)
    fn mode_plays(&self, base: &Value, id: &str) -> bool {
        if self.next.catalog.contains_key(id) {
            return true;
        }
        let def = &base["modeDefs"][id]["map"];
        if !def.is_object() || super::custom::map_problem_with(def, !self.is_private || self.private_bots).is_some() {
            return false;
        }
        if !self.is_private && super::contraptions::has_props(def) {
            return false;
        }
        !self.settings["rules"].as_object().map_or(false, |r| super::rules::rules_problem(r, def).is_some())
    }

    /// modeMap's part this room could play before the base carried its lists: a map of the mode from this room's lists
    /// (another than this one when there's a choice), drawn with the room's Math.random
    fn mode_map_lines(&mut self, mode: &str) -> Option<String> {
        let cur = self.map_id();
        let mut all: Vec<String> = vec![];
        let lists: Vec<String> = self.next.rotations.iter().flat_map(|r| r.1.iter().cloned()).chain(self.next.alt.iter().cloned()).collect();
        for id in lists {
            if !all.contains(&id) && !self.next.removed.contains(&id) && self.next.catalog.get(&id).map_or(false, |e| e.mode == mode) {
                all.push(id);
            }
        }
        let pool: Vec<String> = all.iter().filter(|d| **d != cur).cloned().collect();
        let from = if pool.is_empty() { all } else { pool };
        if from.is_empty() {
            return None;
        }
        let k = (self.random() * from.len() as f64).floor() as usize;
        Some(from[k].clone())
    }

    pub(crate) fn admin_set(&mut self, i: usize, msg: &Value) {
        let (pid, name, by) = (self.players[i].id, self.players[i].name.clone(), self.players[i].ext.user_id);
        // (adminSetRefuses: an admin, or a custom game's host; ADMIN_SET_LIVE)
        let admin = self.as_admin(i);
        if self.is_match() {
            return self.tell(pid, "This game keeps its own settings.");
        }
        if !admin && !(self.is_private && self.hosts(i)) {
            return self.tell(pid, "Only the game\u{2019}s admin can.");
        }
        let by = if admin { by } else { None };
        let mut changed = false;
        if let Some(time) = num(&msg["timeLimitMin"], ADMIN_TIME.0, ADMIN_TIME.1).filter(|t| *t != self.time_limit_min) {
            self.time_limit_min = time;
            self.time_limit_ticks = time * 3600;
            self.sync_limits();
            if !self.is_private {
                self.touch_rules();
            }
            if self.phase == PHASE_PLAYING {
                self.phase_ends = (self.tick + 60).max(self.next.game_start + time * 60 * 60);
            }
            self.system(&format!("{name} set the time to {time} min."), None);
            self.admin_log(by, "settings", &format!("time {time} min"));
            changed = true;
        }
        if let Some(caps) = num(&msg["capLimit"], ADMIN_CAPS.0, ADMIN_CAPS.1).filter(|c| *c != self.cap_limit) {
            self.cap_limit = caps;
            self.sync_limits();
            if !self.is_private {
                self.touch_rules();
            }
            self.system(&if caps > 0 { format!("{name} set the score limit to {caps}.") } else { format!("{name} turned off the score limit.") }, None);
            self.admin_log(by, "settings", &if caps > 0 { format!("score limit {caps}") } else { "no score limit".into() });
            changed = true;
        }
        if msg.get("teamSize").is_some() {
            if !self.is_private {
                self.tell(pid, "Public games keep their team size.");
            } else if let Some(size) = num(&msg["teamSize"], 1.0, super::fourteams::custom_team_max(self.n_teams()) as f64).filter(|s| *s as usize != self.team_size) {
                self.settings["teamSize"] = json!(size);
                self.team_size = size as usize;
                self.balance_bots();
                self.system(&format!("{name} set the team size to {size}."), None);
                self.admin_log(by, "settings", &format!("team size {size}"));
                changed = true;
            }
        }
        if let Some(a) = msg["score"].as_array() {
            let v: Vec<Option<u32>> = a.iter().take(2).map(|x| num(x, 0.0, ADMIN_SCORE_MAX)).collect();
            if !self.counting_now() {
                self.tell(pid, "No game going.");
            } else if self.infect.is_some() || self.trails.is_some() || self.hold_win() != 0 {
                self.tell(pid, "This mode has no score to set.");
            } else if v.len() == 2 && v.iter().all(|x| x.is_some()) {
                let (a, b) = (v[0].unwrap(), v[1].unwrap());
                if [a, b] != self.score {
                    self.score = [a, b];
                    self.staff.voided = true;
                    self.system(&format!("{name} set the score to {}.", score_words(a, b)), None);
                    self.admin_log(by, "settings", &format!("score {a}-{b}"));
                    changed = true;
                }
            }
        }
        if changed {
            self.admin.room_dirty = true;
        }
        // (a limit or score that wins it now ends it, as a capture would)
        if changed && self.counting_now() && self.infect.is_none() && self.trails.is_none() && self.hold_win() == 0 {
            let cap = self.cap_limit;
            let lead = (self.score[0] as i64 - self.score[1] as i64).unsigned_abs() as u32;
            let tied = self.score[0] == self.score[1];
            if (cap > 0 && self.score.iter().any(|x| *x >= cap)) || (self.mercy > 0 && lead >= self.mercy) || (self.phase == PHASE_OVERTIME && !tied) {
                self.end_game();
            }
        }
        // (the mode or the map: now, a fresh start, or the next round)
        let want_mode = msg["mode"].as_str().filter(|m| MODE_LABEL.iter().any(|l| l.0 == *m)).map(String::from);
        let map_given = msg["mapId"].is_string();
        if !map_given && want_mode.is_none() {
            return;
        }
        let def = if map_given {
            let id: String = msg["mapId"].as_str().unwrap_or("").chars().take(80).collect();
            let sw = super::msgs::truthy(&msg["sw"]);
            // (switch-game in a public game: only a map of public play (L1), anything else refused before any ask)
            if sw && !self.is_private && !self.public_switch_ok(&id) {
                return self.tell(pid, PUBLIC_MAP_NO);
            }
            match self.playable_id(&json!(id)) {
                Some(d) => Some(d),
                // (switch-game: a public game's admin, a built-in of the base's modeDefs at once)
                None if sw && !self.is_private && self.mode_def_by_id(&id).is_some() => Some(id),
                // (a custom game, or Switch game in a public one to a map of public play it doesn't hold: World's map
                // by id, custom.rs; one ask out at a time, MAP_ASK_GAP apart, L2)
                None if self.is_private || sw => {
                    if self.map_ask_busy() {
                        return self.tell(pid, MAP_ASK_WAIT);
                    }
                    let joined = self.players[i].joined;
                    let user = self.players[i].ext.user_id;
                    self.custom_fetch(&id, user, super::custom::MapFor::AdminSet { pid, joined, msg: msg.clone() });
                    self.admin.map_ask = Some((self.custom.ask_n, self.tick));
                    return;
                }
                None => None,
            }
        } else {
            match self.mode_map(i, want_mode.as_deref().unwrap_or("")) {
                Some(d) if d.is_empty() => return,
                d => d,
            }
        };
        self.admin_set_go(i, def, msg);
    }
    /// adminSet's go: the map (or the mode's map) now, a fresh start, or for the next round
    pub(crate) fn admin_set_go(&mut self, i: usize, def: Option<String>, msg: &Value) {
        let (pid, name) = (self.players[i].id, self.players[i].name.clone());
        let by = if self.as_admin(i) { self.players[i].ext.user_id } else { None };
        let want_mode = msg["mode"].as_str().filter(|m| MODE_LABEL.iter().any(|l| l.0 == *m)).map(String::from);
        let map_given = msg["mapId"].is_string();
        let Some(def) = def else {
            return self.tell(pid, if want_mode.is_some() && !map_given { "No map for that mode." } else { "Couldn\u{2019}t load that map." });
        };
        let (dname, dmode) = (self.map_name_of(&def), self.next.catalog[&def].map["mode"].as_str().unwrap_or("").to_string());
        let what = if want_mode.is_some() && !map_given && dmode != self.map_def["mode"].as_str().unwrap_or("") {
            format!("the mode to {} ({dname})", MODE_LABEL.iter().find(|l| l.0 == dmode).map_or("", |l| l.1))
        } else {
            format!("the map to {dname}")
        };
        let live = self.phase == PHASE_COUNTDOWN || self.phase == PHASE_ENDED || self.counting_now();
        if !live {
            self.admin.next = None;
            if def != self.map_id() {
                self.set_list(None, false);
                self.change_map(&def);
            }
            self.system(&format!("{name} switched {what}."), None);
            self.admin.room_dirty = true;
            return self.admin_log(by, "map", &dname);
        }
        // (switch-game: Switch game is always now, a 3 s countdown on the new map, logged as a map switch)
        if super::msgs::truthy(&msg["sw"]) {
            self.admin.next = None;
            self.live_switch(Some(def), &name, false, true, Some(format!("{name} switched {what}.")));
            if self.phase == PHASE_COUNTDOWN {
                self.phase_ends = self.tick + SWITCH_GO;
            }
            return self.admin_log(by, "map", &format!("now: {dname}"));
        }
        if super::msgs::truthy(&msg["now"]) {
            self.admin.next = None;
            self.live_switch(Some(def), &name, false, true, Some(format!("{name} switched {what}.")));
            return self.admin_log(by, "restart", &dname);
        }
        self.admin.next = Some(def.clone());
        if self.phase == PHASE_ENDED && !self.is_private && self.next.next_up.is_some() {
            self.next.next_up = Some((def.clone(), false));
        }
        let next_what = what.strip_prefix("the ").map_or(what.clone(), |r| format!("the next {r}"));
        self.system(&format!("{name} set {next_what}."), None);
        self.admin_log(by, "map", &format!("next round: {dname}"));
    }
}

/// scoreWords for two teams: "2 to 1"
fn score_words(a: u32, b: u32) -> String {
    format!("{a} to {b}")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn map(name: &str) -> Value {
        serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{name}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
    }
    /// the room's Math.random's next draw from this seed (room.rs random)
    fn draw(seed: u32) -> f64 {
        let s = seed.wrapping_add(0x6d2b79f5);
        let mut t = s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    fn entry(id: &str, def: &Value) -> Value {
        let mut d = def.clone();
        d["id"] = json!(id);
        json!({ "map": d, "puKinds": ["grip", "blast", "hunter"], "mode": d["mode"] })
    }
    /// modeMap from the base's lists (maps-export.ts adminModeMaps): PUBLIC_ROTATION's maps of the mode first, else
    /// LISTED_MAPS'; no removed map, no publicNo one in a public game (a private one takes it), never the map now when
    /// there's another; the map from modeDefs into the catalog (not default_pu's); a map this room can't play gives
    /// the next one it can, the admin told; a base without the lists picks from the room's own (none here)
    #[test]
    fn mode_map_as_node() {
        let rally = map("kick2-rally.json");
        let flag = map("abgame-ctf.json");
        let mut bad = rally.clone();
        bad["mode"] = json!("mini");
        bad["mini"] = json!("no-such-game");
        bad["name"] = json!("Bad pitch");
        let (mut r1, mut r2) = (rally.clone(), rally.clone());
        r1["name"] = json!("Pitch one");
        r2["name"] = json!("Pitch two");
        let mut b = super::super::base::game(&json!({ "map": flag, "isPrivate": false }));
        b["modeMaps"] = json!({ "rot": { "ctf": ["c1"] }, "listed": { "ctf": ["c2"], "rally": ["bad", "r1", "r2"] }, "publicNo": ["r2"] });
        b["modeDefs"] = json!({ "c1": entry("c1", &flag), "c2": entry("c2", &flag), "bad": entry("bad", &bad), "r1": entry("r1", &r1), "r2": entry("r2", &r2) });
        let mut room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
        let pid = room.add_player("Adm", None, None).unwrap();
        let i = room.idx(pid).unwrap();
        assert!(room.mode_plays(&b, "r1") && !room.mode_plays(&b, "bad"));
        // (public: r2 is publicNo; the draw names bad (k 0 of [bad, r1]): r1 instead, the admin told)
        let seed = (1..1000u32).find(|s| draw(*s) < 0.5).unwrap();
        room.seed = seed;
        room.out.clear();
        assert_eq!(room.mode_map(i, "rally").as_deref(), Some("r1"));
        assert!(room.out.iter().any(|(to, m)| *to == Some(pid) && m.contains("Bad pitch needs a Backup game: Pitch one instead.")));
        assert!(room.next.catalog.contains_key("r1") && room.next.mode_added == ["r1"]);
        let seed = (1..1000u32).find(|s| draw(*s) >= 0.5).unwrap();
        room.seed = seed;
        room.out.clear();
        assert_eq!(room.mode_map(i, "rally").as_deref(), Some("r1"));
        assert!(room.out.is_empty());
        // (the rotation's first; a removed one out: the listed ones then)
        assert_eq!(room.mode_map(i, "ctf").as_deref(), Some("c1"));
        room.next.removed.push("c1".into());
        assert_eq!(room.mode_map(i, "ctf").as_deref(), Some("c2"));
        // (no map of the mode at all: None, as Node's null)
        assert_eq!(room.mode_map(i, "race"), None);
        // (private: r2 too, [bad, r1, r2]; k 2 of 3)
        room.is_private = true;
        let seed = (1..1000u32).find(|s| draw(*s) >= 2.0 / 3.0).unwrap();
        room.seed = seed;
        assert_eq!(room.mode_map(i, "rally").as_deref(), Some("r2"));
        // (on r2 now: never r2 again while there's another; [bad, r1], bad's draw gives r1)
        room.change_map("r2");
        let seed = (1..1000u32).find(|s| draw(*s) < 0.5).unwrap();
        room.seed = seed;
        assert_eq!(room.mode_map(i, "rally").as_deref(), Some("r1"));
        room.sim.free_world();
        // (a base without the lists: the room's own rotations and alternates, none here)
        let b0 = super::super::base::game(&json!({ "map": map("abgame-ctf.json"), "isPrivate": false }));
        let mut old = Room::from_map(&b0["map"], &b0, &[]).expect("map engine");
        let pid = old.add_player("Adm", None, None).unwrap();
        let i = old.idx(pid).unwrap();
        assert_eq!(old.mode_map(i, "rally"), None);
        old.sim.free_world();
    }

    #[test]
    fn switch_game_now() {
        let flag = map("abgame-ctf.json");
        let mut r1 = map("kick2-rally.json");
        r1["name"] = json!("Pitch one");
        let mut b = super::super::base::game(&json!({ "map": flag, "isPrivate": false }));
        b["modeMaps"] = json!({ "rot": { "ctf": ["c1"] }, "listed": { "rally": ["r1"] }, "publicNo": [] });
        b["modeDefs"] = json!({ "c1": entry("c1", &flag), "r1": entry("r1", &r1) });
        let mut room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
        room.kudos.on = true;
        let ad = room.add_player("Adm", None, Some(1)).unwrap();
        let pl = room.add_player("Pip", None, Some(2)).unwrap();
        let (ia, ip) = (room.idx(ad).unwrap(), room.idx(pl).unwrap());
        room.players[ia].ext.admin = true;
        room.players[ia].ext.user_id = Some(7);
        room.players[ip].ext.user_id = Some(8);
        let teams = |r: &Room| r.players.iter().map(|p| (p.id, p.team)).collect::<Vec<_>>();
        let was_teams = teams(&room);
        let play = |r: &mut Room| {
            r.start_countdown();
            r.phase = PHASE_PLAYING;
            r.phase_ends = r.tick + 3600;
            r.score = [2, 1];
        };
        play(&mut room);
        let was = room.map_id();
        let sw = |id: &str| json!({ "t": "adminSet", "mapId": id, "now": true, "sw": true });
        // (a plain player: refused, nothing changes)
        room.admin_set(ip, &sw("r1"));
        assert_eq!(room.map_id(), was);
        assert_eq!(room.phase, PHASE_PLAYING);
        // (the same message without sw: as before, a map the room doesn't hold doesn't load)
        room.out.clear();
        room.admin_set(ia, &json!({ "t": "adminSet", "mapId": "r1", "now": true }));
        assert_eq!(room.map_id(), was);
        assert!(room.out.iter().any(|(to, m)| *to == Some(ad) && m.contains("Couldn\u{2019}t load that map.")));
        room.kudos.asks.clear();
        room.rec.out = None;
        room.admin_set(ia, &sw("r1"));
        assert_eq!(room.map_id(), "r1");
        assert_eq!(room.phase, PHASE_COUNTDOWN);
        assert_eq!(room.phase_ends, room.tick + SWITCH_GO);
        assert_eq!(room.score, [0, 0]);
        assert_eq!(teams(&room), was_teams);
        assert!(room.rec.out.is_none(), "no record for the cut game");
        let rows: Vec<String> = room.kudos.asks.iter().filter(|a| a.path == "staff-action").map(|a| format!("{} {}", a.body["action"].as_str().unwrap_or(""), a.body["detail"].as_str().unwrap_or(""))).collect();
        assert_eq!(rows, ["switch map now: Pitch one"]);
        // (a map outside public play: refused at once, World never asked (L1; switch_game_public_maps has each kind))
        play(&mut room);
        let _ = room.custom_asks();
        room.out.clear();
        room.admin_set(ia, &sw("someone-map"));
        assert!(room.custom_asks().is_empty(), "a public game asks World for no map");
        assert_eq!(room.map_id(), "r1");
        assert_eq!(room.phase, PHASE_PLAYING);
        assert!(room.out.iter().any(|(to, m)| *to == Some(ad) && m.contains(PUBLIC_MAP_NO)));
        // (should a World answer reach a public game anyway, one with props is still refused, the admin told)
        let mut props = flag.clone();
        props["id"] = json!("props-map");
        props["contraptions"] = json!([{ "kind": "crate" }]);
        room.custom_fetch("props-map", Some(7), super::super::custom::MapFor::AdminSet { pid: ad, joined: room.players[ia].joined, msg: sw("props-map") });
        let asks = room.custom_asks();
        room.out.clear();
        room.custom_map_answer(asks[0].0, Some(props));
        assert_eq!(room.map_id(), "r1");
        assert_eq!(room.phase, PHASE_PLAYING);
        assert!(room.out.iter().any(|(to, m)| *to == Some(ad) && m.contains(super::super::custom::MAP_NEEDS_BACKUP)));
        // (a mode: modeMap's draw, the same countdown)
        room.admin_set(ia, &json!({ "t": "adminSet", "mode": "ctf", "sw": true }));
        assert_eq!(room.map_id(), "c1");
        assert_eq!(room.phase_ends, room.tick + SWITCH_GO);
        // (a scrim's room, as a ranked match is one: its own settings)
        play(&mut room);
        room.custom.m.scrim = Some(Some(super::super::scrims::Scrim { seat: json!({}), side: vec![], done: false, checking: false }));
        room.out.clear();
        room.admin_set(ia, &sw("r1"));
        assert_eq!(room.map_id(), "c1");
        assert!(room.out.iter().any(|(to, m)| *to == Some(ad) && m.contains("This game keeps its own settings.")));
        room.sim.free_world();
    }

    fn sw_room(private: bool) -> (Room, u8, usize, usize) {
        let flag = map("abgame-ctf.json");
        let mut r1 = map("kick2-rally.json");
        r1["name"] = json!("Pitch one");
        let mut b = super::super::base::game(&json!({ "map": flag, "isPrivate": private }));
        b["modeMaps"] = json!({ "rot": { "ctf": ["c1"] }, "listed": { "ctf": ["c1", "c9"], "rally": ["r1", "r2", "skyway"] }, "publicNo": ["r2"] });
        b["modeDefs"] = json!({ "c1": entry("c1", &flag), "r1": entry("r1", &r1), "r2": entry("r2", &r1), "skyway": entry("skyway", &r1) });
        let mut room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
        room.is_private = private;
        let ad = room.add_player("Adm", None, Some(1)).unwrap();
        let pl = room.add_player("Pip", None, Some(2)).unwrap();
        let (ia, ip) = (room.idx(ad).unwrap(), room.idx(pl).unwrap());
        room.players[ia].ext.admin = !private;
        room.players[ia].ext.user_id = Some(7);
        room.players[ip].ext.user_id = Some(8);
        if private {
            room.next.host_id = ad;
        }
        room.start_countdown();
        room.phase = PHASE_PLAYING;
        room.phase_ends = room.tick + 3600;
        (room, ad, ia, ip)
    }
    fn sw_msg(id: &str) -> Value {
        json!({ "t": "adminSet", "mapId": id, "now": true, "sw": true })
    }
    /// what Switch game to `id` did: the map now, the World asks it made, and whether `to` was told `line`
    fn sw_try(room: &mut Room, i: usize, id: &str, line: &str) -> (String, Vec<String>, bool) {
        let to = room.players[i].id;
        let _ = room.custom_asks();
        room.out.clear();
        room.admin_set(i, &sw_msg(id));
        let told = room.out.iter().any(|(t, m)| *t == Some(to) && m.contains(line));
        let asks: Vec<String> = room.custom.asks.iter().map(|a| a.1.clone()).collect();
        (room.map_id(), asks, told)
    }

    #[test]
    fn switch_game_public_maps() {
        let (mut room, _ad, ia, _) = sw_room(false);
        let was = room.map_id();
        // (refused: removed by an admin, then retired (World's removed list), publicNo, a draft, a player's map, no list)
        room.next.removed = vec!["r1".into(), "skyway".into()];
        for id in ["r1", "skyway", "hopscotch", "r2", "d-abc", "u-abc", "someone-map", ""] {
            let (now, asks, told) = sw_try(&mut room, ia, id, PUBLIC_MAP_NO);
            assert_eq!((now.as_str(), asks.len(), told), (was.as_str(), 0, true), "{id} refused in a public game");
            assert_eq!(room.phase, PHASE_PLAYING);
        }
        // (control: r1 back in public play switches at once from modeDefs)
        room.next.removed = vec!["skyway".into()];
        assert_eq!(sw_try(&mut room, ia, "r1", PUBLIC_MAP_NO), ("r1".into(), vec![], false));
        assert_eq!(room.phase_ends, room.tick + SWITCH_GO);
        // (control: a player's map an admin put in the line's rotation is the line's)
        let mut u = map("abgame-ctf.json");
        u["id"] = json!("u-line");
        u["name"] = json!("Line map");
        room.next.catalog.insert("u-line".into(), nextgame::MapEntry { map: std::rc::Rc::new(u), pu_kinds: json!(["grip"]), mode: "ctf".into() });
        room.next.rotation.push("u-line".into());
        assert_eq!(sw_try(&mut room, ia, "u-line", PUBLIC_MAP_NO), ("u-line".into(), vec![], false));
        // (... and once an admin removes it, refused)
        room.next.removed.push("u-line".into());
        assert_eq!(sw_try(&mut room, ia, "r1", PUBLIC_MAP_NO).0, "r1");
        assert_eq!(sw_try(&mut room, ia, "u-line", PUBLIC_MAP_NO), ("r1".into(), vec![], true));
        // (control: a listed built-in the room doesn't hold is asked of World, its answer played; the ask cap holds
        // in a public game too)
        assert_eq!(sw_try(&mut room, ia, "c9", PUBLIC_MAP_NO), ("r1".into(), vec!["c9".to_string()], false));
        assert_eq!(sw_try(&mut room, ia, "c9", MAP_ASK_WAIT), ("r1".into(), vec![], true));
        let mut c9 = map("abgame-ctf.json");
        c9["id"] = json!("c9");
        let sent = room.custom.pending.last().map(|p| p.0).unwrap();
        room.custom_map_answer(sent, Some(c9));
        assert_eq!(room.map_id(), "c9");
        room.sim.free_world();
        // (control: a custom game's host asks World for every one of them, the asks MAP_ASK_GAP apart)
        let (mut room, _, ih, _) = sw_room(true);
        room.next.removed = vec!["r1".into(), "skyway".into()];
        for id in ["r1", "skyway", "r2", "d-abc", "u-abc", "someone-map"] {
            room.tick += MAP_ASK_STALE;
            let (_, asks, told) = sw_try(&mut room, ih, id, PUBLIC_MAP_NO);
            assert_eq!((asks, told), (vec![id.to_string()], false), "{id} asked of World in a custom game");
        }
        room.sim.free_world();
    }

    #[test]
    fn switch_game_ask_cap() {
        let (mut room, _, ih, _) = sw_room(true);
        let asked = |r: &Room| r.custom.asks.iter().map(|a| a.1.clone()).collect::<Vec<_>>();
        assert_eq!(sw_try(&mut room, ih, "x1", MAP_ASK_WAIT).1, ["x1"]);
        // (one out, not yet sent: refused)
        room.out.clear();
        room.admin_set(ih, &sw_msg("x2"));
        assert_eq!(asked(&room), ["x1"]);
        assert!(room.out.iter().any(|(_, m)| m.contains(MAP_ASK_WAIT)));
        // (sent, past the gap, no answer yet: refused)
        let sent = room.custom_asks();
        room.tick += MAP_ASK_GAP + 1;
        assert_eq!(sw_try(&mut room, ih, "x2", MAP_ASK_WAIT), (room.map_id(), vec![], true));
        // (answered (no map): the next goes)
        room.custom_map_answer(sent[0].0, None);
        assert_eq!(sw_try(&mut room, ih, "x2", MAP_ASK_WAIT).1, ["x2"]);
        // (answered with the map at once: switched; the gap still holds the next, the one without sw too)
        let sent = room.custom_asks();
        let mut got = map("abgame-ctf.json");
        got["id"] = json!("x2");
        got["name"] = json!("Ex two");
        room.custom_map_answer(sent[0].0, Some(got));
        assert_eq!(room.map_id(), "x2");
        assert_eq!(sw_try(&mut room, ih, "x3", MAP_ASK_WAIT).2, true);
        room.out.clear();
        room.admin_set(ih, &json!({ "t": "adminSet", "mapId": "x3", "now": true }));
        assert!(asked(&room).is_empty() && room.out.iter().any(|(_, m)| m.contains(MAP_ASK_WAIT)));
        room.tick += MAP_ASK_GAP;
        assert_eq!(sw_try(&mut room, ih, "x3", MAP_ASK_WAIT).1, ["x3"]);
        // (x3 never answered: past MAP_ASK_STALE it holds nothing)
        let _ = room.custom_asks();
        room.tick += MAP_ASK_STALE - 1;
        assert_eq!(sw_try(&mut room, ih, "x4", MAP_ASK_WAIT).2, true);
        room.tick += 1;
        assert_eq!(sw_try(&mut room, ih, "x4", MAP_ASK_WAIT).1, ["x4"]);
        room.sim.free_world();
    }

    /// a league match room (a scrim seated by World with `league`, playerLeague seat()) keeps its own settings: Switch
    /// game refused for the admin and anyone, no ask; control: the same custom room before it is a scrim, the host's
    /// Switch game asks World
    #[test]
    fn switch_game_league_room() {
        let (mut room, _, ih, _) = sw_room(true);
        room.custom.m.scrim = Some(None);
        assert_eq!(sw_try(&mut room, ih, "x1", MAP_ASK_WAIT).1, ["x1"], "control: a custom game's host switches");
        room.sim.free_world();
        let (mut room, _, ih, ip) = sw_room(true);
        let seat = json!({ "id": 0, "over": false, "size": 4, "sides": [], "settings": { "timeLimitMin": 10, "capLimit": 0, "teamSize": 4 }, "league": { "match": 3, "game": 1 } });
        room.custom.m.scrim = Some(Some(super::super::scrims::Scrim { seat, side: vec![], done: false, checking: false }));
        room.players[ip].ext.admin = true;
        let was = room.map_id();
        for i in [ih, ip] {
            let (now, asks, told) = sw_try(&mut room, i, "c1", "This game keeps its own settings.");
            assert_eq!((now, asks.len(), told), (was.clone(), 0, true));
            let (now, asks, told) = sw_try(&mut room, i, "someone-map", "This game keeps its own settings.");
            assert_eq!((now, asks.len(), told), (was.clone(), 0, true));
        }
        room.sim.free_world();
    }

    /// server update 13o's wire fuzz for adminSet's `sw` (switch-game): 3,000 random adminSet messages (sw, mapId, mode,
    /// now and the other keys as strings, numbers, huge, negative, NaN-like strings, null, arrays, objects, long and
    /// unicode text) from an admin, a host-less plain player and a player id past the list, in a public game and a
    /// custom one, the room stepped between: never a panic, the phase a real one, a plain player's never a switch, and
    /// the room still plays (a step after every message)
    #[test]
    fn switch_game_wire_fuzz() {
        let flag = map("abgame-ctf.json");
        let mut r1 = map("kick2-rally.json");
        r1["name"] = json!("Pitch one");
        let vals = [json!(true), json!(false), json!(1), json!(0), json!(-1), json!(1e308), json!(-1e308), json!("1"), json!("true"), json!("NaN"), json!("Infinity"), json!(""), json!(null), json!([]), json!([true]), json!({}), json!({ "x": 1 }), json!("c1"), json!("r1"), json!("rally"), json!("ctf"), json!("gravity"), json!("nf"), json!("x".repeat(5000)), json!("ma\u{0}p"), json!("../../etc"), json!("\u{1F600}"), json!(3.5), json!(u64::MAX)];
        let keys = ["sw", "mapId", "mode", "now", "t", "settings", "map", "rules", "id"];
        let mut seed = 0x9e3779b97f4a7c15u64;
        let mut rnd = |n: usize| {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed % n as u64) as usize
        };
        let (mut msgs, mut switched) = (0, 0);
        for private in [false, true] {
            let mut b = super::super::base::game(&json!({ "map": flag, "isPrivate": private }));
            b["modeMaps"] = json!({ "rot": { "ctf": ["c1"] }, "listed": { "rally": ["r1"] }, "publicNo": [] });
            b["modeDefs"] = json!({ "c1": entry("c1", &flag), "r1": entry("r1", &r1) });
            let mut room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
            room.is_private = private;
            let ad = room.add_player("Adm", None, Some(1)).unwrap();
            let pl = room.add_player("Pip", None, Some(2)).unwrap();
            let (ia, ip) = (room.idx(ad).unwrap(), room.idx(pl).unwrap());
            room.players[ia].ext.admin = true;
            room.players[ia].ext.user_id = Some(7);
            room.players[ip].ext.user_id = Some(8);
            room.start_countdown();
            room.phase = PHASE_PLAYING;
            room.phase_ends = room.tick + 3600;
            for _ in 0..1500 {
                let mut m = serde_json::Map::new();
                m.insert("t".into(), json!("adminSet"));
                for _ in 0..1 + rnd(5) {
                    m.insert(keys[rnd(keys.len())].into(), vals[rnd(vals.len())].clone());
                }
                if rnd(3) == 0 {
                    m.insert("sw".into(), json!(true));
                }
                let who = [ia, ip, room.players.len() + 3][rnd(3)];
                let (map_before, phase_before) = (room.map_id(), room.phase);
                if who < room.players.len() {
                    room.admin_set(who, &Value::Object(m));
                }
                msgs += 1;
                if who == ip && !private {
                    assert_eq!((room.map_id(), room.phase), (map_before.clone(), phase_before), "a plain player's message changed the game");
                }
                if room.map_id() != map_before {
                    switched += 1;
                }
                room.step();
                if room.phase != PHASE_PLAYING && rnd(20) == 0 {
                    room.start_countdown();
                    room.phase = PHASE_PLAYING;
                    room.phase_ends = room.tick + 3600;
                }
                room.out.clear();
            }
            room.sim.free_world();
        }
        eprintln!("switch-game wire fuzz: {msgs} messages, {switched} switched the map, no panic");
        assert!(switched > 0, "the fuzz never reached a switch");
    }
}
