//! Custom games: a private room by its code, as World places one on a server (roomHost.ts ensureRoom with World's
//! `config/<code>`, host.ts makeRoom and connect, room.ts's private paths). The room opens on the map World saved for
//! the code, in the lobby (warm-up), its first person hosting (handed on when they leave; an admin takes it with the
//! staff move). The host's controls, as room.ts takes them: the lobby's settings (time, caps, mercy, team size, bots,
//! their level and easing, listed, password, title, flag reset, switching, the map: a built-in or World's map by id,
//! read from World's `map/<id>` as room.ts fetchMap), start, end, rematch, kick and ban, bots added or taken off, pause
//! and resume, the in-game controls (`live`) and the Esc menu's `adminSet`; an admin in someone else's game has them
//! all too, each logged. A password and the host's bans keep people out (mayEnter). Between games, people waiting for
//! a seat play the next one for those who played longest (rotateSeats).
//! What tb-rooms can't play is never half-played: a map it can't play keeps the room off this server (net.rs closes the
//! join before any message, and the page plays on Backup), and a setting it can't play changes nothing and the host is
//! told "That setting needs a Backup game." (custom rules, map lists, Party mode, a sandbox).
use super::*;
use serde_json::{json, Value};

/// host.ts: a room that couldn't open (World has no setup for the code, or it's a kind a server never plays)
pub const ENDED_MSG: &str = "That game has ended or the link is wrong.";
/// a host's setting this room can't play (a Backup room plays it): nothing changes
pub const NEEDS_BACKUP: &str = "That setting needs a Backup game.";
/// a map this room can't play, picked once the game is here
pub const MAP_NEEDS_BACKUP: &str = "That map needs a Backup game.";
pub const MAP_NO_3D: &str = "This map does not work in a 3D test room yet.";
/// bigRoomsLive.ts customTeamMax (two teams)
const CUSTOM_TEAM_MAX: f64 = 16.0;
/// constants.ts DEFAULT_TEAM_SIZE
const DEFAULT_TEAM_SIZE: u64 = 4;
/// room.ts hostSettings' title and password lengths (UTF-16 units)
const TITLE_MAX: usize = 32;
const PASSWORD_MAX: usize = 32;

/// what a map fetched from World is for, once it comes (room.ts fetchMap's callers)
#[derive(Debug, Clone)]
pub enum MapFor {
    /// the lobby's map pick (hostSettings): switched to if the lobby is still on and it's not the map already
    Lobby { pid: u8, joined: u32 },
    /// the in-game controls (liveChange): the switch, keeping the score or not, restarting or not
    Live { pid: u8, joined: u32, name: String, keep: bool, restart: bool, admin_by: Option<i64>, before: Vec<(&'static str, String)> },
    /// the Esc menu's adminSet: the map now, or for the next round
    AdminSet { pid: u8, joined: u32, msg: Value },
    /// one of the host's ticked maps (lists.rs), and a map list's next map
    Pool { seq: u32, k: usize },
    ListNext { ask: u32 },
    /// a group's map queue's next map (grouplive.rs)
    Queue { ask: u32 },
    Hold,
    /// a sandbox's map tool (sandbox.rs useMapId): switched to at once
    Sandbox { pid: u8, joined: u32 },
    /// the arena a lobby turning Party on moves to (party.rs): switched to if the lobby is still on, Party still on and
    /// the map still no mini-game's
    PartyLobby,
}

/// the room's custom game state
#[derive(Default, Debug)]
pub struct CustomRoom {
    /// the code World named the room by (null for a public room)
    pub code: Option<String>,
    /// a custom game as World opens one (or a recording of one, trace-record.ts LOBBY): its own map resolves, so the
    /// end's next map is named
    pub lobby: bool,
    /// Room.password, and the host's co-hosts by player key (Room.coHosts: groups and playtests set them)
    pub password: String,
    /// room-lock: the password as its keyed hash (ticket.rs lock_hash), when its text isn't known here: a game back
    /// from a roll, a move or a reopen, whose lock came from its carry or from World. A password set here replaces it
    pub lock: Option<String>,
    pub co_hosts: Vec<String>,
    /// games in a row on a team, per player id (Player.gamesInRow, for rotateSeats)
    pub games_in_row: Vec<(u8, u32)>,
    /// maps asked of World (`map/<id>`): the ask's number, the map, the account asking, what for; and the last number
    pub asks: Vec<(u32, String, Option<i64>, MapFor)>,
    pub ask_n: u32,
    pub pending: Vec<(u32, MapFor)>,
    /// the map list or ticked maps being played (lists.rs)
    pub lists: super::lists::Lists,
    /// a group's "Start private game": start once this many are in, or at this tick (12 s after the first)
    pub start_want: u32,
    pub start_by: u32,
    /// a scrim in this room (scrims.rs)
    pub m: super::scrims::Matches,
    /// keys ahead (keysahead.rs): World's setup said `keysAhead` as the room was made (make_keys_ahead), what the
    /// pages were last told of each ball's keys; None in every other room
    pub keys_ahead: Option<crate::keysahead::Relay>,
    pub rate: Option<Box<crate::tickrate::Sub>>,
    pub rate_line: Option<String>,
    pub exp: Option<String>,
}

/// a custom game's, cup match's or scrim's code as a ticket names it (hostTicket.ts readTicket: /^[a-z0-9]{3,12}$/)
pub fn is_code(s: &str) -> bool {
    crate::ticket::is_code(s)
}

/// rules.ts powerupsFor({}, false, def.powerups) with mapPowerups.ts: what a custom game with no rules changed gives on
/// a map that isn't a gravity one: the map's own pool less gravity kinds; else the three classic ones and the extra
/// ones on by default (DEFAULT_OFF_PU off)
pub fn custom_pu_kinds(def: &Value) -> Value {
    // (a gravity map: powerupsFor({}, true, pool), the gravity powerups too, rules.rs)
    if super::gravity::map_gravity(def) > 0.0 {
        return json!(super::rules::powerups_for(&json!({}), def));
    }
    let pool: Vec<&str> = def["powerups"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str()).collect());
    let pool: Vec<&str> = super::POWERUPS.iter().copied().filter(|k| pool.contains(k)).collect();
    if !pool.is_empty() {
        let out: Vec<&str> = pool.into_iter().filter(|k| !rotations::GRAVITY_PU.contains(k)).collect();
        if !out.is_empty() {
            return json!(out);
        }
    }
    json!(["grip", "blast", "hunter", "freeze", "dash", "oil", "grapple", "shock", "sitter", "slowmo"])
}

/// why a custom game on this map can't be played here (None: it can), a few words for the page's close reason: capture
/// the flag (two flags or one) on the tiles, keys and powerups tb-rooms plays, within the map limits; a map's own game
/// settings (MapDef.game) only without custom rules
pub fn map_problem(def: &Value) -> Option<&'static str> {
    map_problem_with(def, true)
}
/// map_problem for a game whose bots are `bots_now` (a lobby's switch to another map: the room's own setting)
pub fn map_problem_with(def: &Value, bots_now: bool) -> Option<&'static str> {
    if !def.is_object() {
        return Some("map missing");
    }
    // (and the other modes it plays, each people only: only when the map's own game turns bots off, as a new custom
    // game has them on; peopleonly.rs; and the mini-games it plays, rotations.rs mini_map_ok, their bots in the brain
    // or none)
    if !matches!(def["mode"].as_str(), Some("ctf") | Some("nf") | Some("egg") | Some("disc") | Some("rally") | Some("infect") | Some("trails") | Some("race") | Some("knock") | Some("hang")) && !(def["mode"].as_str() == Some("mini") && def["mini"].as_str().map_or(false, super::mini::plays)) || peopleonly::bots_need_backup(def, bots_now) {
        return Some("map mode");
    }
    // (the map's own rules, MapDef.game.rules: ones this room plays on it, rules.rs)
    if def["game"]["rules"].is_object() && super::rules::rules_problem(&super::rules::clean_rules(&def["game"]["rules"]), def).is_some() {
        return Some("map rules");
    }
    let mut plain = def.clone();
    if let Some(o) = plain.as_object_mut() {
        o.shift_remove("game");
    }
    if !rotations::playable(&plain) && !rotations::mode_playable(&plain) && !rotations::mini_map_ok(&plain) {
        return Some("map features");
    }
    // (a hard limit or the portal limits; over another soft limit, a map published before the limits, it plays as the
    // Node room played it: custom-soft-limits, maplimits.rs custom_map_refuses; the site's gate checks map_limit_problem(
    // and portals the same way)
    if crate::maplimits::custom_map_refuses(def) {
        return Some("map limits");
    }
    let pu = custom_pu_kinds(def);
    let grav = super::gravity::map_gravity(def) > 0.0;
    if !pu.as_array().map_or(false, |a| a.iter().all(|k| k.as_str().map_or(false, |k| (rotations::PLAYED_PU.contains(&k) || (grav && rotations::GRAVITY_PU.contains(&k))) && super::layers::pu_ok(def, k)))) {
        return Some("map powerups");
    }
    if floor_gap(def).is_some() {
        return Some("map engine");
    }
    None
}

/// what on this map needs a piece of the engine the floor does not have yet (port M4: off until its milestone, never a
/// stop mid-game): the Builder mini-game (its Bolt welds two resting pieces during play, a joint between two sleeping
/// sets; M6), and any capsule or segment on a dynamic body ("walled prop": every wall is a capsule, and the floor has no
/// capsule against capsule or segment contact yet; M6). The second is not a list of pieces: it is a dry run of the
/// room's own world build (Room::build, the call every room makes) counted in the floor's one shape constructor
/// (floor make_shape, Floor::moving_walls), so a piece kind added later is covered with no change here. Bodies made
/// during play are counted there too and stop their room if they carry one (the dry run cannot have seen them).
/// Mirrored by rustCustom.ts rustFloorGap; floor_gap_fixture_is_current holds both to the stored maps.
pub fn floor_gap(def: &Value) -> Option<&'static str> {
    if def["mode"].as_str() == Some("mini") && def["mini"].as_str() == Some("builder") {
        return Some("builder");
    }
    if engine_refuses(def) {
        return Some("walled prop");
    }
    None
}
/// whether the room's own gate refuses this map (room.rs room_gate, the check inside every room's constructor): the
/// verdict of base::game's room for it (a private game, bots off, no rules: the settings that choose bodies are the
/// map's own, its tiles, pieces, layers, gravity and mode; rules and bots add none with a capsule or segment), kept by the
/// map's content hash (FNV-1a 64 of its JSON) in a bounded cache, so a lobby's or a queue's map is built once per
/// process, not once per ask. The room a game then opens is checked again by its own build, at no cost (the real build
/// is the checked build)
pub fn engine_refuses(def: &Value) -> bool {
    if !def.is_object() || !def["tiles"].is_array() {
        return false;
    }
    thread_local! {
        static SEEN: std::cell::RefCell<(std::collections::HashMap<u64, bool>, std::collections::VecDeque<u64>)> = Default::default();
    }
    const KEEP: usize = 256;
    let key = def.to_string().bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    if let Some(v) = SEEN.with(|c| c.borrow().0.get(&key).copied()) {
        return v;
    }
    // (a panic outside the room's build, in base::game's own reads, refuses too, as the dry build before it did)
    let refused = std::panic::catch_unwind(|| base::game(&json!({ "map": def, "isPrivate": true, "settings": { "bots": false, "rules": {} } }))).map_or(true, |b| b["refused"].is_string());
    SEEN.with(|c| {
        let mut c = c.borrow_mut();
        if c.1.len() >= KEEP {
            if let Some(old) = c.1.pop_front() {
                c.0.remove(&old);
            }
        }
        c.0.insert(key, refused);
        c.1.push_back(key);
    });
    refused
}
/// the words a player reads for a map_problem of "map engine"
pub const FLOOR_GAP_COPY: &str = "This map needs a piece that is not ready on the new engine yet.";

/// the settings of a new custom game (room.ts constructor, mapGame.ts GAME_DEFAULTS), its title the room's name.
/// It is on no list for strangers until its host's or its group's settings say so
pub fn new_settings(map_id: &Value, title: &str) -> Value {
    json!({ "timeLimitMin": 6, "capLimit": 0, "mercy": 3, "flagReset": 5, "teamSize": DEFAULT_TEAM_SIZE, "bots": true, "mapId": map_id, "listed": false, "title": title, "botLevel": "expert", "rules": {} })
}

/// clamp(Math.round(v), lo, hi) for a JSON number (typeof v === 'number'), else None
fn num(v: &Value, lo: f64, hi: f64) -> Option<u32> {
    v.as_f64().filter(|x| x.is_finite()).map(|x| js_round(x).max(lo).min(hi) as u32)
}
/// s.slice(0, n) in UTF-16 units
pub(crate) fn cut16(s: &str, n: usize) -> String {
    let mut out = String::new();
    let mut k = 0;
    for c in s.chars() {
        k += c.len_utf16();
        if k > n {
            break;
        }
        out.push(c);
    }
    out
}
/// a JS trim (whitespace and line ends)
fn js_trim(s: &str) -> &str {
    s.trim_matches(|c: char| c.is_whitespace() || c == '\u{feff}')
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.hosts: the host, or a co-host (by player key)
    pub(crate) fn hosts(&self, i: usize) -> bool {
        let p = &self.players[i];
        // (a scrim: nobody hosts, scrims.rs)
        if self.custom.m.nobody {
            return false;
        }
        (self.is_private && p.id == self.next.host_id && p.bot.is_none()) || (self.is_private && p.bot.is_none() && p.ext.key.as_ref().map_or(false, |k| self.custom.co_hosts.contains(k)))
    }
    /// the host of a private game and not someone else (a co-host never sets the password or a sandbox)
    fn is_host(&self, i: usize) -> bool {
        self.players[i].id == self.next.host_id
    }
    /// the password's refusal (mayEnter's last part): an admin or a moderator answers calls in private games too
    pub fn custom_refuses(&self, pw: &str, staff: bool) -> Option<&'static str> {
        if self.is_private && self.locked() && !staff && !self.password_is(pw) {
            return Some(if pw.is_empty() { "This game has a password." } else { "Wrong password." });
        }
        None
    }
    /// the game has a password: its text, or (room-lock) only its hash
    pub fn locked(&self) -> bool {
        !self.custom.password.is_empty() || self.custom.lock.is_some()
    }
    /// room-lock: a game whose password must be kept for it across a roll, a move or an empty close: a private game
    /// with one, a place aside (World hands a place its password with its setup)
    pub fn keeps_lock(&self) -> bool {
        self.is_private && self.locked() && self.place_owner.is_none()
    }
    /// the password typed is the game's (its text, else its hash; compared in constant time)
    fn password_is(&self, pw: &str) -> bool {
        if !self.custom.password.is_empty() {
            return crate::ticket::same(pw.as_bytes(), self.custom.password.as_bytes());
        }
        match &self.custom.lock {
            Some(h) => !pw.is_empty() && crate::ticket::same(crate::ticket::lock_hash(self.custom.code.as_deref().unwrap_or(""), pw).as_bytes(), h.as_bytes()),
            None => true,
        }
    }
    /// room-lock: the password as it leaves the room (reports to World, carry files, handed checkpoints): its keyed
    /// hash, "" for none
    pub fn lock_now(&self) -> String {
        if self.place_owner.is_some() {
            return String::new();
        }
        if !self.custom.password.is_empty() {
            return crate::ticket::lock_hash(self.custom.code.as_deref().unwrap_or(""), &self.custom.password);
        }
        self.custom.lock.clone().unwrap_or_default()
    }
    /// the room's limits and seats from its settings (time, caps, mercy, team size, bots; a one-flag game's flag reset)
    pub(crate) fn custom_sync(&mut self) {
        let s = &self.settings;
        self.time_limit_min = s["timeLimitMin"].as_u64().unwrap_or(6) as u32;
        self.time_limit_ticks = limit_ticks_of(&s["timeLimitMin"], self.time_limit_min);
        self.cap_limit = s["capLimit"].as_u64().unwrap_or(0) as u32;
        self.mercy = s["mercy"].as_u64().unwrap_or(0) as u32;
        self.team_size = s["teamSize"].as_u64().unwrap_or(DEFAULT_TEAM_SIZE) as usize;
        self.private_bots = s["bots"].as_bool().unwrap_or(false);
        self.flag_reset = if self.nf { s["flagReset"].as_u64().unwrap_or(0) as u32 * 60 } else { 0 };
    }
    /// the bots' level follows the room's (new Bot() has none of its own); a stand-in keeps the one it was given
    pub(crate) fn custom_bot_level(&mut self, level: &str) {
        for p in self.players.iter_mut() {
            if p.bot.is_some() && p.ext.stand_key.is_none() {
                p.bot = Some(level.to_string());
            }
        }
    }
    /// Room.takeMapGame: a private game moving to a map with its own settings (MapDef.game) starts from a new custom
    /// game's with the map's picks and rules (map_problem keeps maps with rules this room doesn't play away)
    pub fn take_map_game(&mut self) -> bool {
        let g = self.map_def["game"].clone();
        if !self.is_private || !g.is_object() || self.is_match() {
            return false;
        }
        let int = |k: &str, lo: f64, hi: f64, d: u32| num(&g[k], lo, hi).unwrap_or(d);
        let level = match g["botLevel"].as_str() { Some(l @ ("rookie" | "regular" | "elite")) => l, _ => "expert" };
        // (the cap and mercy the map's mode has where its game says nothing: Eggball's first to 10, eggline.rs)
        let win = super::eggline::win_of(&self.map_def, super::eggline::DEFAULT_WIN);
        let s = &mut self.settings;
        s["timeLimitMin"] = json!(int("timeLimitMin", 1.0, 30.0, 6));
        s["capLimit"] = json!(int("capLimit", 0.0, 20.0, win.0));
        s["mercy"] = json!(int("mercy", 0.0, 10.0, win.1));
        s["teamSize"] = json!(int("teamSize", 1.0, 12.0, DEFAULT_TEAM_SIZE as u32));
        s["bots"] = json!(g["bots"] != Value::Bool(false));
        s["botLevel"] = json!(level);
        s["flagReset"] = json!(int("flagReset", 0.0, 15.0, 5));
        s["gravityStyle"] = json!(if g["gravityStyle"] == "new" { "new" } else { "classic" });
        s["switching"] = json!(match g["switching"].as_str() { Some(w @ ("any" | "off")) => w, _ => "fair" });
        self.custom_bot_level(level);
        self.custom_sync();
        // (the map's rules, mapGame.ts cleanMapGame: map_problem keeps maps with rules this room doesn't play away)
        self.set_rules(super::rules::clean_rules(&g["rules"]));
        true
    }
    /// a map this private room may switch to by id: one it holds, else None (World is asked: custom_fetch)
    /// the line for a map this room refuses: the 3D room's own, else the Backup one
    pub(crate) fn map_refusal_line(&self, why: &str) -> &'static str {
        if why == crate::expgate::NOT_ALLOWED && crate::expgate::onespace(self) { MAP_NO_3D } else { MAP_NEEDS_BACKUP }
    }
    /// a map this room holds that its experiment mark does not play (None: it plays it)
    pub(crate) fn held_map_refused(&self, id: &str) -> bool {
        self.next.catalog.get(id).is_some_and(|e| crate::expgate::room_problem(self, &e.map).is_some())
    }
    fn holds_map(&self, id: &str) -> bool {
        self.next.catalog.contains_key(id)
    }
    /// setRules from the host: false (nothing changed) when this room doesn't play them on this map (rules.rs)
    pub(crate) fn custom_rules(&mut self, input: &Value) -> bool {
        let r = super::rules::clean_rules(input);
        if super::rules::rules_problem(&r, &self.map_def).is_some() {
            return false;
        }
        self.set_rules(r);
        true
    }
    /// the powerups a map gives in this game (its rules; the catalog's are a game's with none)
    pub(crate) fn custom_pu_for(&self, def: &Value) -> Option<Value> {
        let r = &self.settings["rules"];
        (self.is_private && r.as_object().map_or(false, |o| !o.is_empty())).then(|| json!(super::rules::powerups_for(r, def)))
    }
    /// a map from World into the catalog, if this room can play it (with its rules now); its name, or why not
    pub fn custom_admit(&mut self, def: &Value) -> Result<String, &'static str> {
        // (with the room's own bots: a people-only map in a game with bots off is played)
        if let Some(why) = map_problem_with(def, !self.is_private || self.private_bots) {
            return Err(why);
        }
        // (a gated experiment's mode only in a room World's config marked for it, expgate.rs)
        if let Some(why) = crate::expgate::room_problem(self, def) {
            return Err(why);
        }
        if self.settings["rules"].as_object().map_or(false, |r| super::rules::rules_problem(r, def).is_some()) {
            return Err("map powerups");
        }
        if crate::tickrate::ask(self).is_some() && super::gravity::map_gravity(def) > 0.0 {
            return Err(crate::tickrate::GRAVITY);
        }
        let id = def["id"].as_str().unwrap_or("").to_string();
        self.next.catalog.insert(id.clone(), nextgame::MapEntry { map: std::rc::Rc::new(def.clone()), pu_kinds: custom_pu_kinds(def), mode: def["mode"].as_str().unwrap_or("ctf").to_string() });
        Ok(id)
    }
    /// fetchMap: World's map by id (net.rs reads `map/<id>?u=<account>` and answers custom_map_answer)
    pub(crate) fn custom_fetch(&mut self, id: &str, user: Option<i64>, then: MapFor) {
        self.custom.ask_n += 1;
        let n = self.custom.ask_n;
        self.custom.asks.push((n, id.to_string(), user, then));
    }
    /// the asks for net.rs to send
    pub fn custom_asks(&mut self) -> Vec<(u32, String, Option<i64>)> {
        let asks = std::mem::take(&mut self.custom.asks);
        asks.into_iter().map(|(n, id, u, then)| {
            self.custom.pending.push((n, then));
            (n, id, u)
        }).collect()
    }
    /// World's answer to a map ask (None: no map, or no answer)
    pub fn custom_map_answer(&mut self, n: u32, def: Option<Value>) {
        let Some(k) = self.custom.pending.iter().position(|p| p.0 == n) else { return };
        let then = self.custom.pending.remove(k).1;
        let def = def.filter(|d| d.is_object() && d["id"].is_string());
        let (pid, joined) = match &then {
            MapFor::Lobby { pid, joined } | MapFor::Live { pid, joined, .. } | MapFor::AdminSet { pid, joined, .. } => (*pid, *joined),
            MapFor::Pool { seq, k } => return self.pool_answer(*seq, *k, def),
            MapFor::ListNext { ask } => return self.list_next_answer(*ask, def),
            MapFor::Queue { ask } => return self.queue_next_answer(*ask, def),
            MapFor::Hold => {
                if let Some(d) = def {
                    let _ = self.custom_admit(&d);
                }
                return;
            }
            MapFor::Sandbox { pid, joined } => {
                let (pid, joined) = (*pid, *joined);
                let got = def.map(|d| self.custom_admit(&d));
                return self.sandbox_map_answer(pid, joined, got);
            }
            MapFor::PartyLobby => {
                if let Some(Ok(id)) = def.map(|d| self.custom_admit(&d)) {
                    if self.phase == PHASE_WARMUP && self.settings["party"].is_object() && self.map_def["mode"].as_str() != Some("mini") && self.settings["mapId"].as_str() != Some(id.as_str()) {
                        self.change_map(&id);
                        self.admin.room_dirty = true;
                    }
                }
                return;
            }
        };
        let here = self.idx(pid).filter(|&i| self.players[i].joined == joined);
        let got = def.filter(|d| d.is_object() && d["id"].is_string()).map(|d| if !self.is_private && super::contraptions::has_props(&d) { Err("props") } else { self.custom_admit(&d) });
        match then {
            MapFor::Lobby { .. } => match got {
                Some(Ok(id)) => {
                    if self.phase == PHASE_WARMUP && self.settings["mapId"].as_str() != Some(id.as_str()) {
                        self.change_map(&id);
                        self.admin.room_dirty = true;
                    }
                }
                Some(Err(w)) if here.is_some() => self.tell(pid, self.map_refusal_line(w)),
                _ => {}
            },
            MapFor::Live { name, keep, restart, admin_by, before, .. } => match got {
                Some(Ok(id)) => self.live_go(Some(id), &name, keep, restart, admin_by, before),
                Some(Err(w)) if here.is_some() => self.tell(pid, self.map_refusal_line(w)),
                _ if here.is_some() => self.tell(pid, "Couldn\u{2019}t load that map."),
                _ => {}
            },
            MapFor::Pool { .. } | MapFor::ListNext { .. } | MapFor::Queue { .. } | MapFor::Hold | MapFor::Sandbox { .. } | MapFor::PartyLobby => {}
            MapFor::AdminSet { msg, .. } => {
                let Some(i) = here else { return };
                match got {
                    Some(Ok(id)) => self.admin_set_go(i, Some(id), &msg),
                    Some(Err(w)) => self.tell(pid, self.map_refusal_line(w)),
                    None => self.admin_set_go(i, None, &msg),
                }
            }
        }
    }

    /// room.ts hostSettings: a private game's host (or an admin as one, or a co-host with no password or sandbox)
    /// changes its settings: the lobby's Settings. A setting this room can't play changes nothing and the host is told.
    pub(crate) fn host_settings(&mut self, i: usize, s: &Value) {
        self.host_settings_as(Some(i), s)
    }
    /// Room.applyAsHost: a group's settings for the private game it made, as its host would set them (the same checks;
    /// nobody is told anything). The group's map queue isn't a host setting: only the group sets it (grouplive.rs).
    pub fn apply_as_host(&mut self, s: &Value) {
        if !self.is_private || !s.is_object() {
            return;
        }
        let mut s = s.clone();
        let queue = s.as_object_mut().and_then(|o| o.shift_remove("queue"));
        self.host_settings_as(None, &s);
        if let Some(q) = queue {
            self.group_queue(&q);
        }
    }
    fn host_settings_as(&mut self, who: Option<usize>, s: &Value) {
        // (nobody (applyAsHost): id 0, which no player has, hears nothing)
        let pid = who.map_or(0, |i| self.players[i].id);
        let mut refused = false;
        let set = |r: &mut Room, k: &str, v: Value| r.settings[k] = v;
        if let Some(v) = num(&s["timeLimitMin"], 1.0, 30.0) {
            set(self, "timeLimitMin", json!(v));
        }
        if let Some(v) = num(&s["capLimit"], 0.0, 20.0) {
            set(self, "capLimit", json!(v));
        }
        if let Some(v) = num(&s["teamSize"], 1.0, CUSTOM_TEAM_MAX) {
            set(self, "teamSize", json!(v));
        }
        if let Some(b) = s["bots"].as_bool() {
            // (a game played people only here never turns its bots on: peopleonly.rs; a sandbox pins them off below)
            if b && self.people_only_bots() && self.sandbox.is_none() && s["sandbox"] != Value::Bool(true) {
                refused = true;
            } else {
                set(self, "bots", json!(b));
            }
        }
        if let Some(b) = s["botEase"].as_bool() {
            set(self, "botEase", json!(b));
        }
        if let Some(b) = s["listed"].as_bool() {
            set(self, "listed", json!(b));
        }
        // (every spectator at 60 updates a second, a stream's or a tournament's: snaprate.rs spec_half; off by default)
        if let Some(b) = s["specFull"].as_bool() {
            set(self, "specFull", json!(b));
        }
        if let Some(pw) = s["password"].as_str() {
            self.custom.password = cut16(js_trim(pw), PASSWORD_MAX);
            // (room-lock: set or cleared here, the hash it came back with is over)
            self.custom.lock = None;
        }
        if let Some(l @ ("rookie" | "regular" | "elite" | "expert")) = s["botLevel"].as_str() {
            set(self, "botLevel", json!(l));
            self.custom_bot_level(l);
        }
        if let Some(t) = s["title"].as_str() {
            let title = cut16(js_trim(&t.split_whitespace().collect::<Vec<_>>().join(" ")), TITLE_MAX);
            if !title.is_empty() && super::names::blocked_text(&title) {
                self.tell(pid, "That title can\u{2019}t be used.");
            } else if !title.is_empty() {
                set(self, "title", json!(title));
            }
        }
        if let Some(v) = num(&s["mercy"], 0.0, 10.0) {
            set(self, "mercy", json!(v));
        }
        if let Some(g @ ("new" | "classic")) = s["gravityStyle"].as_str() {
            if g != self.settings["gravityStyle"].as_str().unwrap_or("classic") && self.counting_now() {
                self.admin.rules_touched = true;
            }
            set(self, "gravityStyle", json!(g));
        }
        if let Some(v) = num(&s["flagReset"], 0.0, 15.0) {
            set(self, "flagReset", json!(v));
        }
        // (custom rules, between games: the ones this room plays, rules.rs)
        if s.get("rules").is_some() && (self.phase == PHASE_WARMUP || self.phase == PHASE_ENDED) && !self.custom_rules(&s["rules"]) {
            refused = true;
        }
        // (minimum ping: minping.rs)
        if let Some(v) = super::minping::clean_min_ping(&s["minPing"]) {
            self.set_min_ping(v);
        }
        if let Some(w @ ("fair" | "any" | "off")) = s["switching"].as_str() {
            set(self, "switching", json!(w));
        }
        // (Party mode: on in the lobby only; off is nothing to do here)
        // (Party mode: the host's pick of games tb-rooms plays, party.rs)
        if self.sandbox.is_none() && self.party_settings(s) {
            refused = true;
        }
        // (ticked maps (a list without maps alongside sets their order), else a saved list, or its order: lists.rs; a
        // pool that isn't a list ends the change, as room.ts returns)
        let has = |k: &str| s.get(k).is_some();
        if let Some(raw) = s["pool"].as_array() {
            let shuffle = match s["list"]["shuffle"].as_bool() { Some(b) => b, None => self.custom.lists.list.as_ref().map_or(false, |l| l.shuffle) };
            self.set_pool(who, raw, shuffle);
        } else if has("pool") && s["pool"].is_null() && self.custom.lists.list.as_ref().map_or(false, |l| l.pool) {
            self.set_list(None, false);
        } else if has("pool") && !s["pool"].is_null() {
            self.custom_sync();
            if refused {
                self.tell(pid, NEEDS_BACKUP);
            }
            return;
        } else if has("list") && s["list"].is_null() {
            self.set_list(None, false);
        } else if s["list"].is_object() {
            let l = s["list"].clone();
            self.set_list(Some(&l), false);
        }
        // (a single map picked on its own ends the ticked maps)
        if s["mapId"].is_string() && !has("pool") && self.phase == PHASE_WARMUP && (self.custom.lists.list.as_ref().map_or(false, |l| l.pool) || self.custom.lists.wait) {
            self.set_list(None, false);
        }
        if let Some(want) = s["mapId"].as_str().filter(|w| Some(*w) != self.map_def["id"].as_str() && self.phase == PHASE_WARMUP) {
            if self.holds_map(want) {
                // (a map played people only here, with bots on: peopleonly.rs)
                if self.held_map_refused(want) {
                    let line = self.map_refusal_line(crate::expgate::NOT_ALLOWED);
                    self.tell(pid, line);
                } else if peopleonly::bots_need_backup(&self.next.catalog[want].map, self.settings["bots"] == true) {
                    refused = true;
                } else {
                    let id = want.to_string();
                    self.change_map(&id);
                }
            } else {
                let (joined, user) = who.map_or((0, None), |i| (self.players[i].joined, self.players[i].ext.user_id));
                self.custom_fetch(want, user, MapFor::Lobby { pid, joined });
            }
        }
        // (a sandbox: turned on before the game starts, never off; it keeps its own settings: sandbox.rs)
        if s["sandbox"] == Value::Bool(true) && self.sandbox.is_none() && self.phase == PHASE_WARMUP && !self.is_scrim() {
            self.sandbox_start();
        }
        self.sandbox_pin();
        self.custom_sync();
        self.balance_bots();
        self.admin.room_dirty = true;
        if refused {
            self.tell(pid, NEEDS_BACKUP);
        }
    }

    /// the 'settings' message in a private game: an admin who isn't its host (staffSettings: logged, with a line), or
    /// its host or a co-host (no password or sandbox from a co-host)
    pub(crate) fn custom_settings(&mut self, i: usize, s: &Value) -> bool {
        if !crate::expgate::may_start(self, Some(i)) {
            let id = self.players[i].id;
            self.tell(id, crate::expgate::STAFF_START_MSG);
            return true;
        }
        let p = &self.players[i];
        if !self.is_private {
            return false;
        }
        if self.lr_on() {
            let id = p.id;
            self.tell(id, "Ranked games keep their rules.");
            return true;
        }
        if p.ext.admin && p.bot.is_none() && p.ext.user_id.is_some() && p.id != self.next.host_id {
            let (by, name) = (p.ext.user_id, p.name.clone());
            let before = self.snap();
            self.host_settings(i, s);
            let keys = self.log_changes(by, &before);
            if keys.contains(&"map") {
                let m = self.map_def["name"].as_str().unwrap_or("").to_string();
                self.system(&format!("{name} switched the map to {m}."), None);
            }
            if keys.iter().any(|k| *k != "map") {
                self.system(&format!("{name} changed the game settings."), None);
            }
            return true;
        }
        if !self.hosts(i) {
            return true;
        }
        let mut s = s.clone();
        if !self.is_host(i) {
            if let Some(o) = s.as_object_mut() {
                o.shift_remove("password");
                o.shift_remove("sandbox");
            }
        }
        self.host_settings(i, &s);
        true
    }

    /// the private game's own messages (start, endGame, rematch, kick, bot); false when it isn't one of them here
    pub(crate) fn custom_message(&mut self, i: usize, t: &str, msg: &Value) -> bool {
        if !self.is_private {
            return false;
        }
        let (pid, name) = (self.players[i].id, self.players[i].name.clone());
        let admin = self.as_admin(i);
        let by = self.players[i].ext.user_id;
        match t {
            "start" | "rematch" if !crate::expgate::may_start(self, Some(i)) => {
                self.tell(pid, crate::expgate::STAFF_START_MSG);
            }
            "start" => {
                // (a party's break: the next round now, party.rs)
                if (self.hosts(i) || admin) && self.party_skip() {
                    return true;
                }
                // (a scrim: a captain's Start, scrims.rs)
                if self.is_scrim() {
                    self.scrim_ask_start(i);
                } else if (self.hosts(i) || admin) && (self.phase == PHASE_WARMUP || self.phase == PHASE_ENDED) {
                    if self.phase == PHASE_ENDED {
                        if let Some(d) = self.take_admin_next().or_else(|| self.queue_take()).or_else(|| self.list_take()) {
                            if Some(d.as_str()) != self.map_def["id"].as_str() {
                                self.change_map(&d);
                            }
                        }
                    }
                    self.start_countdown();
                    if admin {
                        let m = self.map_def["name"].as_str().unwrap_or("").to_string();
                        self.admin_log(by, "start", &m);
                    }
                }
            }
            "endGame" => {
                if admin {
                    self.staff_move(i, &json!({ "t": "staff", "action": "end" }));
                } else if self.hosts(i) {
                    if self.counting_now() {
                        self.system(&format!("{name} ended the game."), None);
                        self.end_game();
                    } else if self.phase == PHASE_COUNTDOWN {
                        self.phase = PHASE_WARMUP;
                        self.phase_ends = 0;
                        self.group_next_apply();
                    }
                }
            }
            "rematch" => {
                if self.hosts(i) && self.phase == PHASE_ENDED && !self.is_scrim() {
                    self.swap_sides();
                    self.start_countdown();
                }
            }
            "kick" => {
                if admin {
                    return false;
                }
                if !self.hosts(i) {
                    return true;
                }
                let id = msg.get("id").map_or(f64::NAN, msgs::js_number_of);
                let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() else { return true };
                if t == i || self.players[t].bot.is_some() || self.players[t].spare {
                    return true;
                }
                // (a co-host never removes the host or another co-host)
                if !self.is_host(i) && self.hosts(t) {
                    return true;
                }
                let ban = msgs::truthy(&msg["ban"]);
                if ban {
                    match self.players[t].ext.user_id {
                        Some(u) => {
                            if !self.seats.banned.contains(&u) {
                                self.seats.banned.push(u);
                            }
                        }
                        None => {
                            let ip = self.players[t].ext.rec.ip.clone();
                            if !ip.is_empty() {
                                let n = crate::guard::network_of(&ip);
                                if !self.staff.banned_ips.contains(&n) {
                                    self.staff.banned_ips.push(n);
                                }
                            }
                        }
                    }
                }
                let (tid, joined, tname) = (self.players[t].id, self.players[t].joined, self.players[t].name.clone());
                self.closes.push((tid, joined, if ban { "You were banned from this game." } else { "You were removed from this game." }));
                self.remove_player(t);
                self.system(&format!("{tname} was {}.", if ban { "banned" } else { "removed" }), None);
            }
            "bot" => {
                if !(self.hosts(i) || admin) {
                    return true;
                }
                // (only a team this game plays: green and gold too in a 3 or 4 team game, fourteams.rs)
                let n = self.n_teams() as u64;
                let Some(team) = msg["team"].as_u64().filter(|t| *t >= 1 && *t <= n).map(|t| t as u8) else { return true };
                if msgs::truthy(&msg["add"]) && self.people_only_bots() {
                    // (no bots in a game played people only here: peopleonly.rs)
                    self.tell(pid, NEEDS_BACKUP);
                } else if msgs::truthy(&msg["add"]) {
                    if self.team_count(team, true) < self.team_size {
                        let n = self.bot_name();
                        if self.add_bot(team, &n).is_some() && admin {
                            self.admin_log(by, "bots", &format!("added one to {}", msgs::team_name(team)));
                        }
                    }
                } else if let Some(k) = self.players.iter().rposition(|o| o.bot.is_some() && o.team == team) {
                    self.remove_player(k);
                    if admin {
                        self.admin_log(by, "bots", &format!("took one off {}", msgs::team_name(team)));
                    }
                }
            }
            _ => return false,
        }
        let _ = pid;
        true
    }

    /// Room.addCoHost: a group's co-leader, by player key
    pub fn add_cohost(&mut self, i: usize) {
        let Some(k) = self.players[i].ext.key.clone().filter(|_| self.is_private) else { return };
        if !self.custom.co_hosts.contains(&k) {
            self.custom.co_hosts.push(k);
        }
    }
    /// Room.startWhen: "Start private game" starts once `want` people are in, or 12 s after the first
    pub fn start_when(&mut self, want: u32) {
        if !self.is_private || self.phase != PHASE_WARMUP || self.custom.start_want > 0 {
            return;
        }
        self.custom.start_want = want;
        self.custom.start_by = self.tick + 12 * 60;
    }
    /// Room.groupArrived (and its 12 s timer, `late`)
    pub fn group_arrived(&mut self, late: bool) {
        if self.custom.start_want == 0 || self.phase != PHASE_WARMUP {
            return;
        }
        let humans = self.players.iter().filter(|p| p.bot.is_none()).count() as u32;
        if late || humans >= self.custom.start_want {
            self.custom.start_want = 0;
            self.start_countdown();
        }
    }
    /// each tick: the group's start timer
    pub(crate) fn custom_tick(&mut self) {
        if self.custom.start_want > 0 && self.tick >= self.custom.start_by {
            self.group_arrived(true);
        }
    }

    /// Room.rotateSeats: a custom game's people waiting for a seat play the next game for the ones who played the
    /// longest in a row (the first game aside)
    pub(crate) fn rotate_seats(&mut self) {
        if !self.is_private || self.is_match() || self.sandbox.is_some() {
            return;
        }
        let row = |r: &Room, id: u8| r.custom.games_in_row.iter().find(|g| g.0 == id).map_or(0, |g| g.1);
        // (a group's member World sent to watch, held or let go, first: groups.rs group_wait)
        let mut waiting: Vec<(bool, u32, u8)> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && (p.waiting || p.ext.grp.wait.is_some()) && p.team == 0).map(|p| (!(p.ext.grp.first || p.ext.grp.wait.is_some()), p.joined, p.id)).collect();
        waiting.sort();
        if waiting.is_empty() || !self.players.iter().any(|p| p.bot.is_none() && !p.spare && row(self, p.id) > 0) {
            return;
        }
        let mut playing: Vec<(u32, u32, u8)> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).map(|p| (row(self, p.id), p.joined, p.id)).collect();
        playing.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
        let mut playing = playing.into_iter();
        for (_, _, wid) in waiting {
            let Some((_, _, oid)) = playing.next() else { break };
            let (Some(o), Some(_)) = (self.idx(oid), self.idx(wid)) else { continue };
            let team = self.players[o].team;
            self.set_team_why(o, 0, true, Some("sitting one out"));
            if let Some(o) = self.idx(oid) {
                self.players[o].waiting = true;
            }
            self.custom.games_in_row.retain(|g| g.0 != oid);
            self.told_watching(oid, "rotate", team);
            // (the seat just given up, so never one a group's hold keeps: msgs.rs set_team_as)
            if let Some(w) = self.idx(wid) {
                self.set_team_as(w, team, true, None, true);
            }
        }
    }
    /// startCountdown's games in a row (people on a team: one more; watching: none)
    pub(crate) fn count_games_in_row(&mut self) {
        let people: Vec<(u8, bool)> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare).map(|p| (p.id, p.team != 0)).collect();
        let mut next = vec![];
        for (id, on) in people {
            let was = self.custom.games_in_row.iter().find(|g| g.0 == id).map_or(0, |g| g.1);
            next.push((id, if on { was + 1 } else { 0 }));
        }
        self.custom.games_in_row = next;
    }

    /// keys ahead (keysahead.rs): on for good when the room may carry it (a private game, no match, ranked game,
    pub fn make_keys_ahead(&mut self) -> bool {
        if crate::keysahead::room_ok(self) {
            self.custom.keys_ahead = Some(Default::default());
        }
        self.custom.keys_ahead.is_some()
    }
    /// Room.info for a private game, as its pages get it (init.room, {t: 'room'}); `base` is the recording's room info
    pub fn custom_info(&self, base: &Value, region: &str) -> Value {
        let mut info = base.clone();
        if let Some(o) = info.as_object_mut() {
            for k in ["testing", "scrim", "sandbox", "hangMaps"] {
                o.shift_remove(k);
            }
        }
        let code = self.custom.code.clone().unwrap_or_default();
        info["id"] = json!(code);
        info["code"] = json!(code);
        info["name"] = self.custom.m.name.clone().map_or_else(|| self.settings["title"].clone(), Value::from);
        // (a scrim's, scrims.rs)
        if let Some(sc) = self.scrim_info() {
            info["scrim"] = sc;
        }
        info["private"] = json!(true);
        if let Some(x) = &self.custom.exp {
            info["exp"] = json!(x);
        }
        if crate::expgate::onespace(self) {
            info["onespace"] = json!(crate::expgate::ONESPACE_MODE);
            // (the base's own proto, today's PROTOCOL_VERSION; a normal room's stays as it is)
            if let Some(p) = info["proto"].as_u64() {
                info["proto"] = json!(p + crate::expgate::ONESPACE_PROTO_ADD as u64);
            }
        }
        // (a test room made with keys ahead: the page's label and its `ka` ask, keysahead.rs)
        if self.custom.keys_ahead.is_some() {
            info["keysAhead"] = json!(true);
        }
        if let Some(a) = crate::tickrate::ask(self) {
            info["tickRate"] = json!(a.n * 60);
            info["tickSubs"] = json!(a.n);
            info["tickSnaps"] = json!(if a.snaps_sub { a.n * 60 } else { 60 });
            // (the page's predictor steps with the room's solver, predict.rs subs)
            info["tickSolver"] = json!(if a.full { "full" } else { "same" });
        }
        info["mapId"] = self.map_def["id"].clone();
        info["mapName"] = self.map_def["name"].clone();
        info["mode"] = self.map_def["mode"].clone();
        info["gravity"] = json!(super::gravity::map_gravity(&self.map_def) > 0.0);
        let mut s = self.settings.clone();
        s["locked"] = json!(self.locked());
        self.list_view(&mut s);
        self.queue_view(&mut s);
        info["settings"] = s;
        info["region"] = json!(region);
        info["runsOn"] = json!(crate::net::runs_on());
        // (Home's Hangout rooms: the maps on offer and the room's own, hangrooms.rs)
        if let Some(h) = &self.hang_maps {
            info["hangMaps"] = h.info();
        }
        // (a sandbox: its tools, bots and speed, sandbox.rs)
        if let Some(v) = self.sandbox_view() {
            info["sandbox"] = v;
        }
        // (wall jump on: RoomInfo.wj, walljump.rs)
        self.wall_jump_info(&mut info);
        info
    }
    /// summarize's private parts (host.ts): its code, title, password, the host's Plus, listed
    pub fn custom_summary(&self, out: &mut Value) {
        if !self.is_private {
            return;
        }
        let code = self.custom.code.clone().unwrap_or_default();
        let s = &mut out["summary"];
        s["name"] = self.custom.m.name.clone().map_or_else(|| self.settings["title"].clone(), Value::from);
        s["custom"] = json!(true);
        s["code"] = json!(code);
        s["locked"] = json!(self.locked());
        s["queue"] = json!("any");
        s["plus"] = json!(self.players.iter().any(|p| p.id == self.next.host_id && p.bot.is_none() && p.ext.plus));
        if let Some(o) = s.as_object_mut() {
            o.shift_remove("modeNow");
            o.shift_remove("homeMode");
            o.shift_remove("pinned");
        }
        self.hang_summary(s);
        // (a group's map queue and its waiting changes: grouplive.rs)
        self.group_summary(s);
        let humans = self.players.iter().any(|p| p.bot.is_none());
        out["listed"] = json!(self.settings["listed"].as_bool() == Some(true) && humans);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn floor_gap_refuses_builder_and_capsules_on_moving_bodies_only() {
        use super::{floor_gap, map_problem};
        // (floor_gap_test.rs's map: 24 by 12, flags and spawns on row 10)
        let mut rows = vec!["#".repeat(24)];
        for y in 1..11 {
            rows.push(if y == 10 { format!("#.rR{}Bb.#", ".".repeat(16)) } else { format!("#{}#", ".".repeat(22)) });
        }
        rows.push("#".repeat(24));
        let base = json!({ "id": "t", "name": "T", "mode": "ctf", "tiles": rows });
        assert_eq!(floor_gap(&base), None);
        let b = json!({ "mode": "mini", "mini": "builder", "gravity": 11, "tiles": ["#######", "#br...#", "#######"] });
        assert_eq!(floor_gap(&b), Some("builder"));
        let cad = json!({ "k": "cad", "node": { "path": [["M", -1, -0.6], ["L", 1.2, 0], ["L", -1, 0.6], ["Z"]] } });
        let gear = json!({ "k": "gear", "r": 1, "n": 8 });
        let bar = json!({ "k": "bar", "w": 1.4, "h": 0.9 });
        // (gap: the floor refuses it; the compare build has every contact and refuses none. A gear or drawn crate is a
        // free body built of polygons (68 for this gear, floor_gap_test.rs prints them), never a capsule: it plays)
        for (kind, body, gap) in [("seesaw", &cad, true), ("crate", &gear, false), ("crate", &cad, false), ("slider", &gear, true), ("dropper", &gear, true), ("dropper", &cad, true), ("seesaw", &bar, false), ("spinner", &gear, false), ("glass", &bar, false)] {
            let mut d = base.clone();
            d["contraptions"] = json!([{ "kind": kind, "x": 12, "y": 5, "angle": 0, "body": body }]);
            assert_eq!(floor_gap(&d).is_some(), gap && cfg!(floor_only), "{kind} {body}");
            if gap && cfg!(floor_only) {
                assert_eq!(map_problem(&d), Some("map engine"), "{kind} {body}");
            }
        }
        // (a glass pane with a drawn body panics in its build (ctglass.rs): refused as map engine, the process stays up,
        // and the thread's floor is still usable after it)
        let mut d = base.clone();
        d["contraptions"] = json!([{ "kind": "glass", "x": 12, "y": 5, "angle": 0, "body": &cad }]);
        if cfg!(floor_only) {
            assert!(super::engine_refuses(&d));
            assert_eq!(floor_gap(&d), Some("walled prop"));
            // (this one is refused earlier too: a glass pane's drawn body is not a played feature, rotations.rs)
            assert!(map_problem(&d).is_some());
            assert!(!super::engine_refuses(&base));
        }
        // (a drawn body with no node draws no wall: nothing moving is a capsule, so it is not refused)
        let mut d = base.clone();
        d["contraptions"] = json!([{ "kind": "turnstile", "x": 12, "y": 5, "angle": 0, "body": { "k": "cad", "node": {} } }]);
        assert_eq!(floor_gap(&d), None);
    }
    use super::*;
    #[test]
    fn codes_powerups_and_refusals() {
        // (hostTicket.ts: 3 to 12 letters and digits)
        assert!(is_code("w3abcx") && is_code("abc") && !is_code("ab") && !is_code("pub-wnam-ctf-x") && !is_code("ABCDEF") && !is_code("abcdefghijklm"));
        // (rules.ts powerupsFor({}, false): the classic three and the extras on by default)
        assert_eq!(custom_pu_kinds(&json!({})), json!(["grip", "blast", "hunter", "freeze", "dash", "oil", "grapple", "shock", "sitter", "slowmo"]));
        // (a map's own pool, less gravity kinds; a pool of only gravity kinds: the default)
        assert_eq!(custom_pu_kinds(&json!({ "powerups": ["jet", "dash", "grip"] })), json!(["grip", "dash"]));
        assert_eq!(custom_pu_kinds(&json!({ "powerups": ["jet"] })), custom_pu_kinds(&json!({})));
        let map = |extra: Value| { let mut m = json!({ "id": "u-x", "name": "X", "mode": "ctf", "tiles": ["###", "#.#", "###"] }); for (k, v) in extra.as_object().unwrap() { m[k] = v.clone(); } m };
        assert_eq!(map_problem(&map(json!({}))), None);
        // (bumper posts are played: bumpers.rs)
        assert_eq!(map_problem(&map(json!({ "tiles": ["#####", "#.O.#", "#####"] }))), None);
        // (Hangout, hang.rs: people only, so its own map with bots off opens)
        // (Hangout's bots from the brain since custom-hang-bots, peopleonly.rs hang_bots)
        assert_eq!(map_problem(&map(json!({ "mode": "hang" }))), None);
        assert_eq!(map_problem(&map(json!({ "mode": "hang", "game": { "bots": false } }))), None);
        // (a built-in mini-game map of a game tb-rooms plays: the brain's bots, or people only by its own game)
        let mini = |m: Value| { let mut d = m; d["mode"] = json!("mini"); d };
        assert_eq!(map_problem(&mini(json!({ "id": "mini-courtyard", "name": "Courtyard", "mini": "keepaway", "tiles": ["#####", "#r.b#", "#####"] }))), None);
        assert_eq!(map_problem(&mini(json!({ "id": "mini-crumble", "name": "Crumble", "mini": "spleef", "tiles": ["###", "#÷#", "###"] }))), None);
        // (Volleyball's bots come from the brain with the gravity block, gravbrain.rs GRAV_MINIS; its own game may turn
        // them off)
        assert_eq!(map_problem(&mini(json!({ "id": "mini-volley", "name": "Volley", "mini": "volley", "gravity": 12, "tiles": ["#####", "#r.b#", "#####"] }))), None);
        assert_eq!(map_problem(&mini(json!({ "id": "mini-volley", "name": "Volley", "mini": "volley", "gravity": 12, "tiles": ["#####", "#r.b#", "#####"], "game": { "bots": false } }))), None);
        // (a user's map of the game, any id and any tile a map plays, rust-minimaps; a tile no map plays still keeps it out)
        assert_eq!(map_problem(&mini(json!({ "id": "u-mine", "name": "Mine", "mini": "keepaway", "tiles": ["#####", "#r.b#", "#####"] }))), None);
        assert_eq!(map_problem(&mini(json!({ "id": "mini-courtyard", "name": "Courtyard", "mini": "keepaway", "tiles": ["#####", "#rZb#", "#####"] }))), None);
        assert_eq!(map_problem(&mini(json!({ "id": "u-mine", "name": "Mine", "mini": "keepaway", "tiles": ["#####", "#r`b#", "#####"] }))), Some("map features"));
        assert_eq!(map_problem(&mini(json!({ "id": "mini-x", "name": "X", "mini": "nosuch", "tiles": ["###"], "game": { "bots": false } }))), Some("map mode"));
        assert_eq!(map_problem(&map(json!({ "mode": "race", "game": { "bots": false } }))), Some("map features"));
        // (Infection's bots think in the brain: bots on is fine, modebrain.rs; on a gravity map too, with the gravity
        // block, gravbrain.rs GRAV_MODES)
        assert_eq!(map_problem(&map(json!({ "mode": "infect" }))), None);
        assert_eq!(map_problem(&map(json!({ "mode": "infect", "gravity": 1 }))), None);
        // (Light trails' too, brainx.rs)
        assert_eq!(map_problem(&map(json!({ "mode": "trails" }))), None);
        assert_eq!(map_problem(&map(json!({ "mode": "infect", "game": { "bots": false } }))), None);
        assert_eq!(map_problem(&map(json!({ "game": { "rules": { "accel": 150 } } }))), None);
        // (every rule a host can set plays on a top-down map; an unknown key or a value out of range is cleaned first, as
        // mapGame.ts cleanMapGame does; abilities on a multi-layer map too since custom-layer-abilities)
        assert_eq!(map_problem(&map(json!({ "game": { "rules": { "shape": 2, "nope": 1, "accel": 999 } } }))), None);
        let mut lay: Value = serde_json::from_str(&std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/maps/lobj-ctf.json")).unwrap()).unwrap();
        assert_eq!(map_problem(&lay), None);
        lay["game"] = json!({ "rules": { "abilities": 7 } });
        assert_eq!(map_problem(&lay), None);
        lay["abilities"] = json!({ "set": "grapple+arrows" });
        assert_eq!(map_problem(&lay), None);
        assert_eq!(map_problem(&map(json!({ "game": { "timeLimitMin": 3 } }))), None);
        // (every flat-map powerup plays since the extra powerups' port: powers.rs, moves.rs, cloak.rs)
        assert_eq!(map_problem(&map(json!({ "powerups": ["invis", "swap", "blink", "mine", "heavy"] }))), None);
        // (and a map's own abilities and Boost with its pads: abilities.rs, arrows.rs, boost.rs; extra life pieces and the
        // mini-games' pieces on a flag map, lives.rs; a goal without Reach the goal too since rust-gaps-2, nothing reading it)
        assert_eq!(map_problem(&map(json!({ "abilities": { "set": "grapple+arrows", "fx": "damage", "hp": 3 } }))), None);
        assert_eq!(map_problem(&map(json!({ "boost": true, "marks": [{ "k": "boost", "x": 3.5, "y": 2.5 }, { "k": "boostbig", "x": 5.5, "y": 2.5 }] }))), None);
        assert_eq!(map_problem(&map(json!({ "boost": true, "marks": [{ "k": "life", "x": 3.5, "y": 2.5 }, { "k": "hill", "x": 1.5, "y": 1.5 }] }))), None);
        assert_eq!(map_problem(&map(json!({ "marks": [{ "k": "goal", "x": 3.5, "y": 2.5 }] }))), None);
        // (a gravity map's own abilities: gravity's sums of them, abilities.rs)
        assert_eq!(map_problem(&map(json!({ "gravity": 10, "game": { "bots": false }, "abilities": { "set": "grapple" } }))), None);
        // (a gravity flag map: its bots think in the brain, gravbrain.rs; its own powerups, rules.rs powerups_for)
        assert_eq!(map_problem(&map(json!({ "gravity": 10 }))), None);
        assert_eq!(map_problem(&map(json!({ "gravity": 10, "game": { "bots": false } }))), None);
        assert_eq!(custom_pu_kinds(&json!({ "gravity": 10 })), json!(["grip", "blast", "hunter", "freeze", "dash", "oil", "grapple", "shock", "sitter", "triple", "walljump", "glide", "pound", "jet", "slowmo"]));
    }
}
