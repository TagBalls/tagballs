use super::*;
use serde_json::json;
use super::statemsg::jn;

const MUTE_MINUTES: [f64; 3] = [10.0, 60.0, 1440.0];
const BAN_DAYS: [f64; 3] = [1.0, 7.0, 30.0];
const REASON_MAX: usize = 140;
const CALL_NOTE_MAX: usize = 200;
const KICKED_MSG: &str = "You were removed from this game.";

/// the room's staff state: who called a mod this game (accounts), networks banned from this game (accounts are in
/// seats.banned), a game staff ended (it counts for nobody), a closed room (no more open seats offered)
#[derive(Default, Debug)]
pub struct StaffRoom {
    mod_calls: Vec<i64>,
    pub banned_ips: Vec<String>,
    pub voided: bool,
    pub closed: bool,
    /// Room.pause: who paused, the steps held so far, the held step play comes back at (0: paused, no 3-2-1 yet);
    /// the pause as the state last said it (Room.pauseView when the state was last due); the last step was held
    pub pause: Option<Pause>,
    pub pause_shown: Option<Value>,
    pub held: bool,
}
#[derive(Debug, Clone)]
pub struct Pause {
    pub by: String,
    pub held: u32,
    pub go: u32,
    pub until: u32,
    pub hold: bool,
    pub admin: bool,
    pub alone: u32,
    pub here: bool,
}
const PAUSE_GO: u32 = 180;
const PAUSE_AUTO: u32 = 5 * 60 * 60;
pub(crate) const PAUSE_EXTEND: u32 = 2 * 60 * 60;
pub(crate) const PAUSE_NO_ADMIN: u32 = 10 * 60 * 60;
pub(crate) const PAUSE_CAP: u32 = 2 * 60 * 60 * 60;
pub const PAUSE_HELD: [&str; 15] = ["horn", "spray", "emote", "eggToss", "fun", "tether", "sling", "spare", "selfPop", "cpPick", "spawnPick", "throw", "team", "queue", "runRestart"];

fn may_in_room(admin: bool, is_mod: bool, what: &str) -> bool {
    admin || (is_mod && matches!(what, "end" | "kick" | "mute" | "ban" | "spec"))
}
pub(crate) fn log_action(what: &str) -> Option<&'static str> {
    Some(match what {
        "map" => "switch map",
        "settings" => "room settings",
        "skip" => "skip game",
        "restart" => "restart game",
        "end" => "end game",
        "spec" => "to spectators",
        "swap" => "switch team",
        "host" => "take host",
        "pause" => "pause game",
        "resume" => "resume game",
        "bots" => "room bots",
        "start" => "start game",
        "close" => "close room",
        _ => return None,
    })
}
fn minutes_label(m: f64) -> String {
    if m < 60.0 { format!("{} min", js_num(m)) } else { format!("{} h", js_num(m / 60.0)) }
}
/// String(x ?? '') with runs of blanks as one space, trimmed, cut to `max` UTF-16 units
fn clean_text(v: &Value, max: usize) -> String {
    let s = match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => n.as_f64().map(js_num).unwrap_or_default(),
        _ => "[object Object]".into(),
    };
    let joined = s.split(|c: char| c.is_whitespace()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    let mut out = String::new();
    let mut n = 0;
    for c in joined.chars() {
        n += c.len_utf16();
        if n > max {
            break;
        }
        out.push(c);
    }
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// staffRef: the room as the staff log names it (a private game's code too, as room.ts staffRef)
    pub fn staff_ref(&self) -> Value {
        json!({ "id": self.kudos.room_id, "code": self.custom.code, "private": self.is_private, "map": self.map_def["name"] })
    }
    /// onStaff: a staff action for World's log (`staff-action`), nobody waits for its answer
    pub(crate) fn on_staff(&mut self, mut a: Value) {
        if !self.kudos.on {
            return;
        }
        a["room"] = self.staff_ref();
        self.kudos.post("staff-action", a);
    }
    pub(crate) fn pause_msg(&mut self, i: usize, on: bool, now: bool, extend: bool, hold: bool) {
        let (pid, name, by) = (self.players[i].id, self.players[i].name.clone(), self.players[i].ext.user_id);
        // (pauseRefuses: an admin any game; a custom game's host or co-host)
        let as_admin = self.as_admin(i);
        // (never a sandbox, not even an admin: sandbox.rs)
        if self.sandbox.is_some() || (!as_admin && (!self.is_private || self.is_match() || self.custom.m.nobody)) {
            return self.tell(pid, "Only custom games can pause.");
        }
        if !as_admin && !self.hosts(i) {
            return self.tell(pid, "Only the host can pause.");
        }
        if !matches!(self.phase, PHASE_COUNTDOWN | PHASE_PLAYING | PHASE_OVERTIME) {
            return self.tell(pid, "Nothing to pause yet.");
        }
        let admin = self.is_admin(i);
        let mut detail = String::new();
        if on && (extend || hold) {
            if !admin {
                return self.tell(pid, "Only admins can extend or hold a pause.");
            }
            if hold {
                let was = self.staff.pause.is_some();
                match self.staff.pause.as_mut() {
                    Some(ps) if ps.hold && ps.go == 0 => return,
                    Some(ps) => {
                        ps.by = name.clone();
                        ps.go = 0;
                        ps.hold = true;
                        ps.admin = true;
                    }
                    None => self.staff.pause = Some(Pause { by: name.clone(), held: 0, go: 0, until: PAUSE_AUTO, hold: true, admin: true, alone: 0, here: true }),
                }
                self.system(&if was { format!("{name} is holding the pause.") } else { format!("{name} paused the game.") }, None);
                detail = "held".into();
            } else {
                // (a pause that's counting back in or held has nothing to extend)
                let until = match self.staff.pause.as_mut() {
                    Some(ps) if ps.go == 0 && !ps.hold => {
                        if ps.until >= PAUSE_CAP {
                            None
                        } else {
                            ps.until = (ps.until + PAUSE_EXTEND).min(PAUSE_CAP);
                            ps.admin = true;
                            Some(ps.until)
                        }
                    }
                    _ => return,
                };
                let Some(until) = until else { return self.tell(pid, "A pause lasts 2 h at most.") };
                self.system(&format!("{name} added 2 minutes to the pause."), None);
                detail = format!("extended to {} min", crate::room::js_round(until as f64 / 3600.0));
            }
        } else if on {
            // (pausing again during the 3-2-1 stops it there)
            match self.staff.pause.as_mut() {
                Some(ps) if ps.go == 0 => return,
                Some(ps) => {
                    ps.by = name.clone();
                    ps.go = 0;
                }
                None => self.staff.pause = Some(Pause { by: name.clone(), held: 0, go: 0, until: PAUSE_AUTO, hold: false, admin: false, alone: 0, here: false }),
            }
            self.system(&format!("{name} paused the game."), None);
        } else {
            let Some(ps) = self.staff.pause.as_mut() else { return };
            if ps.hold && !admin {
                return self.tell(pid, "Held by staff.");
            }
            if now {
                let counting = ps.go != 0;
                ps.go = ps.held + 1;
                ps.hold = false;
                if !counting {
                    self.system(&format!("{name} resumed the game."), None);
                }
            } else {
                if ps.go != 0 {
                    return;
                }
                ps.go = ps.held + PAUSE_GO;
                ps.hold = false;
                self.system(&format!("{name} resumed the game."), None);
            }
        }
        if let Some(by) = by.filter(|_| admin) {
            self.on_staff(json!({ "by": by, "action": if on { "pause game" } else { "resume game" }, "detail": if on { detail } else if now { "at once".into() } else { String::new() } }));
        }
        let here = self.admin_connected();
        if let Some(ps) = self.staff.pause.as_mut() {
            ps.here = here;
        }
        self.staff.pause_shown = self.pause_view();
    }
    /// Room.isAdmin: a signed-in site admin (World's account), whatever else they are here
    pub(crate) fn is_admin(&self, i: usize) -> bool {
        let p = &self.players[i];
        p.ext.admin && p.bot.is_none() && p.ext.user_id.is_some()
    }
    /// Room.adminConnected: an admin connected to this room (a held seat's dropped connection doesn't count)
    fn admin_connected(&self) -> bool {
        self.players.iter().any(|p| p.ext.admin && p.bot.is_none() && p.ext.user_id.is_some() && p.ext.dropped_at.is_none())
    }
    /// Room.pauseView: the 3-2-1's ms left; held, no time at all; else the ms until it ends by itself (its own time, or
    /// the 2 h cap's if sooner); `staff` while an admin is connected
    fn pause_view(&self) -> Option<Value> {
        let ps = self.staff.pause.as_ref()?;
        // (whole ms, as integers: Math.round's, written 300000 as the TypeScript room writes it, not 300000.0)
        let ms = |n: i64| crate::room::js_round(n as f64 / 60.0 * 1000.0).max(0.0) as i64;
        let mut v = if ps.go != 0 {
            json!({ "by": ps.by, "go": ms(ps.go as i64 - ps.held as i64) })
        } else if ps.hold {
            json!({ "by": ps.by, "hold": true })
        } else {
            json!({ "by": ps.by, "auto": ms(ps.until.min(PAUSE_CAP) as i64 - ps.held as i64) })
        };
        if ps.here {
            v["staff"] = Value::Bool(true);
        }
        Some(v)
    }
    /// whether the next step is held (for the sockets' inputs, which wait with it: net.rs)
    pub fn will_hold(&self) -> bool {
        self.staff.pause.as_ref().map_or(false, |ps| !(ps.go != 0 && ps.held + 1 >= ps.go))
    }
    pub(crate) fn pause_step(&mut self) -> bool {
        let here = self.admin_connected();
        let Some(ps) = self.staff.pause.as_mut() else { return false };
        ps.held += 1;
        ps.alone = if here { 0 } else { ps.alone + 1 };
        let mut say = "";
        if ps.go == 0 {
            if ps.held >= PAUSE_CAP {
                say = "Paused too long. Resuming.";
            } else if ps.admin && ps.alone >= PAUSE_NO_ADMIN {
                say = "No admin here. Resuming.";
            } else if !ps.hold && ps.held >= ps.until {
                say = "Paused too long. Resuming.";
            }
            if !say.is_empty() {
                ps.go = ps.held + PAUSE_GO;
                ps.hold = false;
            }
        }
        if ps.go != 0 && ps.held >= ps.go {
            self.staff.pause = None;
            self.staff.pause_shown = None;
            return false;
        }
        let changed = !say.is_empty() || here != ps.here;
        ps.here = here;
        if changed {
            self.staff.pause_shown = self.pause_view();
        }
        if !say.is_empty() {
            self.system(say, None);
        }
        true
    }
    /// a new map, countdown or game, or the game's end: no pause left (Room.changeMap, startCountdown, resetGame, endGame)
    pub(crate) fn pause_off(&mut self) {
        self.staff.pause = None;
        self.staff.pause_shown = None;
    }
    /// asAdmin: a signed-in admin where the host's controls aren't theirs (any public game, a custom game someone else
    /// hosts)
    pub(crate) fn as_admin(&self, i: usize) -> bool {
        let p = &self.players[i];
        p.ext.admin && p.bot.is_none() && p.ext.user_id.is_some() && !(self.is_private && self.hosts(i))
    }
    /// room.ts mayEnter for a public room: banned from this game (by account, or a guest by network), or voted out
    pub fn may_enter(&self, user_id: Option<i64>, ip: &str, now: f64) -> Option<String> {
        if user_id.map_or(false, |u| self.seats.banned.contains(&u)) || (!ip.is_empty() && self.staff.banned_ips.contains(&crate::guard::network_of(ip))) {
            return Some("You were banned from this game.".into());
        }
        self.vk_refused(user_id, ip, now)
    }
    pub(crate) fn mod_action(&mut self, i: usize, msg: &Value) {
        let action = msg["action"].as_str().unwrap_or("");
        let p = &self.players[i];
        let power = match action { "mute" => "mute", "ban" => "ban", _ => "kick" };
        let Some(by) = p.ext.user_id.filter(|_| p.bot.is_none() && may_in_room(p.ext.admin, p.ext.is_mod, power)) else { return };
        let (pid, p_admin) = (p.id, p.ext.admin);
        let id = msg.get("id").map_or(f64::NAN, msgs::js_number_of);
        let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() else { return };
        let target = &self.players[t];
        if target.bot.is_some() || target.spare || target.id == pid {
            return;
        }
        // (player numbers are reused: the one picked may have left and someone else taken the number)
        if msg.get("name").map_or(false, |n| n.as_str() != Some(target.name.as_str())) {
            return self.say_to(pid, json!({ "t": "error", "msg": "That player left. Pick them again." }));
        }
        if !p_admin && (target.ext.staff || target.ext.admin) {
            return self.say_to(pid, json!({ "t": "error", "msg": "Moderators can\u{2019}t act on staff." }));
        }
        if target.ext.admin && action != "kick" {
            return self.say_to(pid, json!({ "t": "error", "msg": "Admins can\u{2019}t be muted or banned." }));
        }
        let reason = clean_text(&msg["reason"], REASON_MAX);
        let (tid, tname, tuser, tip) = (target.id, target.name.clone(), target.ext.user_id, target.ext.rec.ip.clone());
        let base = json!({ "by": by, "target": { "userId": tuser, "name": tname }, "reason": reason });
        if action == "mute" {
            let minutes = msg.get("minutes").map_or(f64::NAN, msgs::js_number_of);
            if !MUTE_MINUTES.contains(&minutes) {
                return;
            }
            let now = self.now_ms;
            let e = &mut self.players[t].ext;
            e.muted_until = e.muted_until.max(now + minutes * 60_000.0);
            // (voice-blocks: listen only on every page at once, not at the next players change: voice.rs)
            self.voice_sync();
            self.say_to(tid, json!({ "t": "error", "msg": format!("You were muted for {}.", minutes_label(minutes)) }));
            self.tell(pid, &format!("{tname} is muted for {}.", minutes_label(minutes)));
            let mut a = base;
            a["action"] = json!("mute");
            a["minutes"] = jn(minutes);
            return self.on_staff(a);
        }
        if action == "kick" || action == "ban" {
            let days = msg.get("days").map_or(f64::NAN, msgs::js_number_of);
            if action == "ban" {
                if !BAN_DAYS.contains(&days) {
                    return;
                }
                if reason.is_empty() {
                    return self.say_to(pid, json!({ "t": "error", "msg": "Add a reason." }));
                }
            }
            let block = msgs::truthy(&msg["block"]);
            // (a ban, or a kick that blocks rejoining: kept out of this game too, accounts by account, guests by network)
            if action == "ban" || block {
                match tuser {
                    Some(u) => self.seats.banned.push(u),
                    None if !tip.is_empty() => self.staff.banned_ips.push(crate::guard::network_of(&tip)),
                    None => {}
                }
            }
            let line: &'static str = match (action, days as u32) { ("ban", 1) => "You were banned for 1 day.", ("ban", 7) => "You were banned for 7 days.", ("ban", _) => "You were banned for 30 days.", _ => KICKED_MSG };
            self.out_of_game(t, line);
            self.system(&format!("{tname} was {} by a moderator.", if action == "ban" { "banned" } else { "removed" }), None);
            let mut a = base;
            a["action"] = json!(action);
            if action == "ban" {
                a["days"] = jn(days);
            } else if block {
                a["block"] = json!(true);
            }
            self.on_staff(a);
        }
    }
    /// told why, the socket closed, out of the game, the game removing them (no leave mark: gameOut)
    fn out_of_game(&mut self, t: usize, line: &'static str) {
        let p = &mut self.players[t];
        p.ext.rec.game_out = true;
        let (id, joined) = (p.id, p.joined);
        self.closes.push((id, joined, line));
        self.remove_player(t);
    }

    /// the 'staff' message: staffMove (skip, restart, end, spec, swap, host, bots, close)
    pub(crate) fn staff_move(&mut self, i: usize, msg: &Value) {
        let what = msg["action"].as_str().unwrap_or("");
        let p = &self.players[i];
        let Some(by) = p.ext.user_id.filter(|_| p.bot.is_none() && log_action(what).is_some() && may_in_room(p.ext.admin, p.ext.is_mod, what)) else { return };
        let (pid, pname, p_admin) = (p.id, p.name.clone(), p.ext.admin);
        let reason = clean_text(&msg["reason"], REASON_MAX);
        let log = |r: &mut Room, detail: String, target: Option<(Option<i64>, String)>| {
            let mut a = json!({ "by": by, "action": log_action(what).unwrap(), "detail": detail });
            if !reason.is_empty() {
                a["reason"] = json!(reason);
            }
            if let Some((u, n)) = target {
                a["target"] = json!({ "userId": u, "name": n });
            }
            r.on_staff(a);
        };
        let who = if p_admin { "An admin" } else { "A moderator" };
        match what {
            "skip" => {
                let next = match self.take_admin_next() {
                    Some(d) => d,
                    None if self.is_private => match self.queue_take().or_else(|| self.custom.lists.next.as_ref().filter(|n| n.ready).map(|n| n.id.clone())) {
                        Some(d) => d,
                        None => return self.tell(pid, "No next map. Pick one in Settings."),
                    },
                    None => self.next_map_id(),
                };
                let Some(name) = self.next.catalog.get(&next).map(|e| e.map["name"].as_str().unwrap_or("").to_string()) else { return self.tell(pid, "No next map.") };
                self.skip_votes.clear();
                self.change_map(&next);
                self.start_countdown();
                self.system(&format!("{pname} skipped to {name}."), None);
                if self.is_private {
                    self.admin.room_dirty = true;
                }
                log(self, format!("to {name}"), None);
            }
            "restart" => {
                let id = self.map_def["id"].as_str().unwrap_or("").to_string();
                self.change_map(&id);
                self.start_countdown();
                self.system(&format!("{pname} restarted the game."), None);
                if self.is_private {
                    self.admin.room_dirty = true;
                }
                let name = self.map_def["name"].as_str().unwrap_or("").to_string();
                log(self, name, None);
            }
            "end" => {
                if self.phase == PHASE_COUNTDOWN && self.is_private {
                    self.phase = PHASE_WARMUP;
                    self.phase_ends = 0;
                    self.system(&format!("{who} stopped the start."), None);
                    return log(self, "before it started".into(), None);
                }
                if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) {
                    return self.tell(pid, "No game going.");
                }
                self.staff.voided = true;
                self.system(&format!("{who} ended the game. It doesn\u{2019}t count."), None);
                self.end_game();
                let s = self.score;
                log(self, format!("at {}-{}", s[0], s[1]), None);
            }
            "bots" => {
                if self.sandbox.is_some() {
                    return self.tell(pid, "Bots are set another way here.");
                }
                // (a custom game's bots switch; a public game's mode, as if a vote passed)
                // (no bots in a custom game played people only here: custom.rs peopleonly)
                if self.is_private && self.settings["bots"] != true && self.people_only_bots() {
                    return self.tell(pid, crate::room::custom::NEEDS_BACKUP);
                }
                let on = if self.is_private {
                    let on = self.settings["bots"] != true;
                    self.settings["bots"] = json!(on);
                    self.custom_sync();
                    on
                } else {
                    self.next.bot_votes.clear();
                    self.bot_round_next();
                    self.next.bots_off = !self.next.bots_off;
                    !self.next.bots_off
                };
                self.balance_bots();
                // (room.ts broadcasts the room's settings: a custom game's pages show the switch)
                if self.is_private {
                    self.admin.room_dirty = true;
                }
                self.system(&format!("{pname} turned bots {}.", if on { "on" } else { "off" }), None);
                log(self, if on { "on" } else { "off" }.into(), None);
            }
            "close" => {
                // (everyone out: it counts for nobody, nobody loses for leaving; the room then closes as an empty one)
                let people: Vec<u8> = self.players.iter().filter(|q| q.bot.is_none()).map(|q| q.id).collect();
                let n = people.len();
                self.staff.voided = true;
                self.staff.closed = true;
                log(self, format!("{n} {}", if n == 1 { "person" } else { "people" }) + " in it", None);
                for id in people {
                    if let Some(t) = self.idx(id) {
                        self.out_of_game(t, "An admin closed this game.");
                    }
                }
            }
            "host" => {
                if !self.is_private {
                    return self.tell(pid, "Public games have no host.");
                }
                if self.is_match() {
                    return self.tell(pid, "Nobody hosts this game.");
                }
                if self.next.host_id == pid {
                    return;
                }
                self.next.host_id = pid;
                self.system(&format!("{pname} is the host now."), None);
                log(self, String::new(), None);
            }
            "spec" | "swap" => {
                let id = msg.get("id").map_or(f64::NAN, msgs::js_number_of);
                let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() else { return };
                let target = &self.players[t];
                if target.bot.is_some() || target.spare {
                    return;
                }
                if msg.get("name").map_or(false, |n| n.as_str() != Some(target.name.as_str())) {
                    return self.say_to(pid, json!({ "t": "error", "msg": "That player left. Pick them again." }));
                }
                if !p_admin && target.id != pid && (target.ext.staff || target.ext.admin) {
                    return self.say_to(pid, json!({ "t": "error", "msg": "Moderators can\u{2019}t act on staff." }));
                }
                let mut to = if what == "spec" { 0 } else if target.team == 1 { 2 } else if target.team == 2 { 1 } else if self.team_count(1, false) <= self.team_count(2, false) { 1 } else { 2 };
                // (3 or 4 teams: the next team round, or the emptiest from watching: fourteams.rs)
                let n = self.n_teams() as u8;
                if what != "spec" && n > 2 {
                    to = if target.team == 0 { self.emptiest_team(false).unwrap_or(1) } else { target.team % n + 1 };
                }
                if target.team == to {
                    return;
                }
                let (tid, tname, tuser, key) = (target.id, target.name.clone(), target.ext.user_id, target.ext.key.clone());
                // (a ranked game: moving someone into a seat makes it unranked; moving someone out gives their seat up
                // at once, a stand-in and then the ranked line)
                let ranked = self.ranked_live();
                let from = self.players[t].team;
                let cause = if tid == pid { None } else if p_admin { Some("by an admin") } else { Some("by a moderator") };
                self.set_team_why(t, to, true, cause);
                if ranked && to == 0 {
                    if let Some(k) = key {
                        self.rk_release_now(&k);
                    }
                }
                let now_team = self.idx(tid).map_or(255, |t| self.players[t].team);
                let tainted = ranked && to != 0 && now_team == to;
                if tainted && !self.ranked.staff {
                    self.ranked.staff = true;
                    self.system("Staff moved a player into a seat: this game isn\u{2019}t ranked now.", None);
                }
                if now_team != to {
                    let full = to != 0 && self.team_count(to, false) >= self.team_size;
                    return self.tell(pid, &format!("Couldn\u{2019}t move {tname}{}.", if full { format!(": {} is full", msgs::team_name(to)) } else { String::new() }));
                }
                // (to or from watching: set_team's line, watching.rs; red to blue: this one)
                if from != 0 && to != 0 {
                    self.system(&format!("{tname} was moved to {}.", msgs::team_name(to)), Some("join"));
                }
                if to == 0 && tid != pid {
                    self.told_watching(tid, if p_admin { "admin" } else { "mod" }, from);
                }
                log(self, if to == 0 { String::new() } else { format!("to {}{}", msgs::team_name(to), if tainted { " (a ranked game: it is unranked now)" } else { "" }) }, Some((tuser, tname)));
            }
            _ => {}
        }
    }

    /// the 'bots' message with force: an admin turns bots off at once (logged), as if a vote passed with no game big
    /// enough for stand-ins yet
    pub(crate) fn bots_force(&mut self, i: usize) {
        // (an admin, or a group's leader in a public game: groups.rs)
        let admin = self.as_admin(i);
        let lead = self.players[i].bot.is_none() && self.players[i].ext.grp.lead && self.players[i].ext.grp.n > 0;
        if self.is_private || !(admin || lead) {
            return;
        }
        if self.next.bots_off && !self.players.iter().any(|p| p.bot.is_some()) {
            return;
        }
        self.next.bot_votes.clear();
        self.bot_round_next();
        self.next.bots_off = true;
        self.next.bot_peak = 0;
        self.balance_bots();
        let (name, by) = (self.players[i].name.clone(), self.players[i].ext.user_id);
        self.system(&format!("{name} turned bots off."), None);
        if admin {
            self.on_staff(json!({ "by": by, "action": "room bots", "detail": "off at once" }));
        }
    }

    /// the 'callMod' message: a signed-in player calls a moderator about someone here, once a game
    pub(crate) fn call_mod(&mut self, i: usize, msg: &Value) {
        let p = &self.players[i];
        if p.bot.is_some() {
            return;
        }
        let pid = p.id;
        let Some(user) = p.ext.user_id else { return self.say_to(pid, json!({ "t": "error", "msg": "Sign in to call a mod." })) };
        let id = msg.get("id").map_or(f64::NAN, msgs::js_number_of);
        let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() else { return };
        let target = &self.players[t];
        if target.bot.is_some() || target.spare || target.id == pid {
            return;
        }
        if msg.get("name").map_or(false, |n| n.as_str() != Some(target.name.as_str())) {
            return self.say_to(pid, json!({ "t": "error", "msg": "That player left. Pick them again." }));
        }
        if self.staff.mod_calls.contains(&user) {
            return self.tell(pid, "You already called a mod in this game.");
        }
        if !self.kudos.on {
            return self.say_to(pid, json!({ "t": "error", "msg": "Calling a mod isn\u{2019}t on here." }));
        }
        self.staff.mod_calls.push(user);
        let note = clean_text(&msg["note"], CALL_NOTE_MAX);
        let mut tj = json!({ "userId": target.ext.user_id, "name": target.name });
        if let (Some(_), Some(a)) = (target.ext.user_id, &target.ext.account) {
            tj["account"] = json!(a);
        }
        let body = json!({ "caller": user, "target": tj, "note": note, "room": self.staff_ref() });
        let joined = self.players[i].joined;
        self.kudos_ask_call(body, pid, joined, user);
    }
    /// World's answer to a call: an error (the call can be made again), else thanks
    pub(crate) fn call_answer(&mut self, err: Option<String>, pid: u8, joined: u32, user: i64) {
        if err.is_some() {
            self.staff.mod_calls.retain(|&u| u != user);
        }
        if self.idx(pid).filter(|&i| self.players[i].joined == joined).is_none() {
            return;
        }
        match err {
            Some(e) => self.say_to(pid, json!({ "t": "error", "msg": e })),
            None => self.tell(pid, "A moderator was called. Thanks."),
        }
    }
    /// a new game: one cheating call per player per game; a game staff ended doesn't count, the next one does
    pub(crate) fn staff_new_game(&mut self) {
        self.staff.mod_calls.clear();
        self.staff.voided = false;
    }
}

#[cfg(test)]
mod pause_tests {
    use super::*;
    /// a custom game on a flat map: H hosts (a guest), O a signed-in player, A a signed-in site admin (World's account
    /// says so: apply_user), playing
    fn game() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "H", "team": 1 }, { "name": "O", "team": 2 }, { "name": "A", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2, 2]).expect("map engine");
        room.is_private = true;
        let (h, o, a) = (at(&room, 0), at(&room, 1), at(&room, 2));
        room.next.host_id = room.players[h].id;
        for (i, k) in [(h, "g:h"), (o, "u:11"), (a, "u:7")] {
            room.players[i].ext.key = Some(k.into());
        }
        room.players[o].ext.user_id = Some(11);
        room.players[a].ext.user_id = Some(7);
        room.players[a].ext.admin = true;
        room.kudos.on = true;
        assert!(room.live(), "a game on");
        room
    }
    /// the index of H (0), O (1) or A (2) among the players (bots fill seats between them)
    fn at(room: &Room, who: usize) -> usize {
        let name = ["H", "O", "A"][who];
        room.players.iter().position(|p| p.name == name).unwrap()
    }
    fn msg(room: &mut Room, who: usize, m: Value) {
        let pid = room.players[at(room, who)].id;
        room.on_message(pid, &m);
    }
    /// every line said in the room so far (and to whom)
    fn lines(room: &Room) -> Vec<String> {
        room.out.iter().filter_map(|(_, s)| serde_json::from_str::<Value>(s).ok()).filter_map(|v| v["text"].as_str().map(String::from)).collect()
    }
    fn steps(room: &mut Room, n: u32) {
        for _ in 0..n {
            room.step();
        }
    }
    fn logs(room: &Room) -> Vec<(i64, String, String)> {
        room.kudos.asks.iter().filter(|a| a.path == "staff-action").map(|a| (a.body["by"].as_i64().unwrap(), a.body["action"].as_str().unwrap().to_string(), a.body["detail"].as_str().unwrap_or("").to_string())).collect()
    }

    /// who may: a host pauses as today but can't extend or hold; a player can't; the message's own word changes
    /// nothing (the room reads the account's admin flag); the admin extends, holds and resumes, each logged
    #[test]
    fn admin_extend_and_hold_refused_to_others() {
        let mut room = game();
        msg(&mut room, 0, json!({ "t": "pause", "on": true }));
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.by == "H" && !p.hold));
        let until0 = room.staff.pause.as_ref().unwrap().until;
        msg(&mut room, 0, json!({ "t": "pause", "on": true, "extend": true }));
        msg(&mut room, 0, json!({ "t": "pause", "on": true, "hold": true }));
        assert_eq!(lines(&room).iter().filter(|l| *l == "Only admins can extend or hold a pause.").count(), 2);
        msg(&mut room, 1, json!({ "t": "pause", "on": true, "hold": true, "admin": true }));
        msg(&mut room, 1, json!({ "t": "pause", "on": true, "extend": true }));
        assert!(lines(&room).contains(&"Only the host can pause.".to_string()));
        let ps = room.staff.pause.as_ref().unwrap();
        assert!(!ps.hold && ps.until == until0 && !ps.admin, "a non-admin's extend or hold changes nothing");
        assert!(logs(&room).is_empty(), "nothing logged for the host");
        // (a guest marked admin with no account is no admin)
        let h = at(&room, 0);
        room.players[h].ext.admin = true;
        assert!(!room.is_admin(h));
        room.players[h].ext.admin = false;
        msg(&mut room, 2, json!({ "t": "pause", "on": true, "extend": true }));
        assert_eq!(room.staff.pause.as_ref().unwrap().until, until0 + PAUSE_EXTEND);
        assert_eq!(logs(&room), vec![(7, "pause game".into(), "extended to 7 min".into())]);
        msg(&mut room, 2, json!({ "t": "pause", "on": true, "hold": true }));
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.hold && p.by == "A"));
        assert_eq!(room.staff.pause_shown, Some(json!({ "by": "A", "hold": true, "staff": true })));
        // (the host can't end a held pause)
        msg(&mut room, 0, json!({ "t": "pause", "on": false }));
        msg(&mut room, 0, json!({ "t": "pause", "on": false, "now": true }));
        assert_eq!(lines(&room).iter().filter(|l| *l == "Held by staff.").count(), 2);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.hold && p.go == 0));
        msg(&mut room, 2, json!({ "t": "pause", "on": false }));
        assert!(room.staff.pause.as_ref().is_some_and(|p| !p.hold && p.go == 180));
        assert_eq!(logs(&room)[1..], [(7, "pause game".into(), "held".into()), (7, "resume game".into(), String::new())]);
        let t0 = room.tick;
        steps(&mut room, 179);
        assert!(room.staff.pause.is_some() && room.tick == t0, "held through the 3-2-1");
        steps(&mut room, 1);
        assert!(room.staff.pause.is_none() && room.tick == t0 + 1, "then the next step plays");
    }

    /// the numbers on the room's own clock: +2 min a press up to 2 h; 2 h ends any pause, held or not, an admin here
    /// or not; a held or extended pause with no admin connected ends at 10 min (the count starting over when one is back)
    #[test]
    fn extend_cap_hold_cap_and_the_no_admin_release() {
        let mut room = game();
        msg(&mut room, 2, json!({ "t": "pause", "on": true }));
        for _ in 0..100 {
            msg(&mut room, 2, json!({ "t": "pause", "on": true, "extend": true }));
        }
        assert_eq!(room.staff.pause.as_ref().unwrap().until, PAUSE_CAP);
        assert!(lines(&room).contains(&"A pause lasts 2 h at most.".to_string()));
        steps(&mut room, PAUSE_CAP - 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.go == 0));
        steps(&mut room, 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.go != 0) && lines(&room).contains(&"Paused too long. Resuming.".to_string()));

        let mut room = game();
        msg(&mut room, 2, json!({ "t": "pause", "on": true, "hold": true }));
        steps(&mut room, PAUSE_CAP - 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.hold && p.go == 0), "held 2 h less a step, an admin here");
        steps(&mut room, 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| !p.hold && p.go != 0), "2 h ends a held pause");

        let mut room = game();
        msg(&mut room, 2, json!({ "t": "pause", "on": true, "hold": true }));
        steps(&mut room, 3600);
        let a = at(&room, 2);
        assert!(room.dropped(a), "the admin's seat held");
        steps(&mut room, 1);
        assert_eq!(room.staff.pause_shown, Some(json!({ "by": "A", "hold": true })), "no staff while no admin is connected");
        steps(&mut room, 5 * 3600);
        room.take_over(a);
        steps(&mut room, 1);
        assert_eq!(room.staff.pause_shown, Some(json!({ "by": "A", "hold": true, "staff": true })));
        room.dropped(a);
        steps(&mut room, PAUSE_NO_ADMIN - 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.hold && p.go == 0), "10 min less a step");
        steps(&mut room, 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| !p.hold && p.go != 0) && lines(&room).contains(&"No admin here. Resuming.".to_string()));
        assert_eq!(logs(&room).len(), 1, "the release is nobody's action");

        let mut room = game();
        msg(&mut room, 2, json!({ "t": "pause", "on": true }));
        for _ in 0..4 {
            msg(&mut room, 2, json!({ "t": "pause", "on": true, "extend": true }));
        }
        let a = at(&room, 2);
        room.remove_player(a);
        steps(&mut room, PAUSE_NO_ADMIN);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.go != 0));
        let mut room = game();
        msg(&mut room, 2, json!({ "t": "pause", "on": true }));
        let a = at(&room, 2);
        room.remove_player(a);
        steps(&mut room, PAUSE_AUTO - 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.go == 0));
        steps(&mut room, 1);
        assert!(room.staff.pause.as_ref().is_some_and(|p| p.go != 0));
    }
}
