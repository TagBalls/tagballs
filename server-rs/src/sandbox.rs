//! Sandboxes as the TypeScript room runs them (server/sandboxRoom.ts, shared/sandbox.ts): a private game in sandbox
//! mode, for friends testing things together. A group's custom game with Sandbox on (its first seat's settings, or the
//! host's own) turns it on in the lobby, never off: free play from then on (no clock, no cap or mercy, nothing ends it,
//! nothing recorded), every powerup on (sandboxRules), respawns in a second, never listed, room for everyone, bots by
//! the panel. Tools come as {t: 'sandbox', a, ...}: the host has them all; everyone else changes team and respawns, and,
//! while the host lets everyone use tools (off in a new sandbox), teleports, gives themselves a powerup and turns on
//! their own "can't pop". SANDBOX_RATE tool messages per player (a burst, then a steady rate). Room-wide changes post a
//! short system line, and so does a teleport, once a minute per player. Slow motion is the room's own speed: the serve
//! loop steps a room at ½ every other tick (host.ts, net.rs).
//! The bots by the panel: play (the bot brain's keys, as any bot of a Rust room), stand still (no keys) or follow
//! someone (followKeys, worked out here). On a map the brain doesn't play, playing bots stand still (degrade).
use super::*;
use serde_json::{json, Value};

/// shared/sandbox.ts SANDBOX_MAX_BOTS, SANDBOX_SPEEDS, SANDBOX_RATE
pub const SANDBOX_MAX_BOTS: f64 = 5.0;
pub const SANDBOX_SPEEDS: [f64; 3] = [1.0, 0.5, 0.25];
const RATE_BURST: f64 = 12.0;
const RATE_PER_SEC: f64 = 6.0;
/// sandboxRoom.ts TELEPORT_NOTE_TICKS: one "teleported" line per player per minute
pub const TELEPORT_NOTE_TICKS: u32 = 60 * 60;
/// constants.ts MAX_PLAYERS_PER_TEAM: a sandbox's seats a side
const MAX_PLAYERS_PER_TEAM: u64 = 12;
/// the bot count line once the clicking stops (sandboxRoom.ts setBots' setTimeout)
const BOT_NOTE_MS: f64 = 1200.0;
const LEVELS: [&str; 4] = ["rookie", "regular", "elite", "expert"];
const MODES: [&str; 3] = ["play", "still", "follow"];
/// constants.ts KEY_*
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;

/// protocol.ts BOT_LEVEL_LABEL
fn level_label(l: &str) -> &'static str {
    match l {
        "rookie" => "Rookie",
        "regular" => "Regular",
        "elite" => "Elite",
        "trainee" => "Trainee",
        _ => "Expert",
    }
}
/// sandbox.ts speedLabel
fn speed_label(k: f64) -> &'static str {
    if k == 0.5 {
        "½×"
    } else if k == 0.25 {
        "¼×"
    } else {
        "1×"
    }
}
/// a number as JSON writes it (1, not 1.0)
fn num_val(v: f64) -> Value {
    if v.fract() == 0.0 && v.abs() < 1e15 { json!(v as i64) } else { json!(v) }
}
/// Number(x) for a message field
fn js_number(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => *b as u8 as f64,
        Value::Array(a) if a.is_empty() => 0.0,
        Value::Array(a) if a.len() == 1 && !a[0].is_array() && !a[0].is_object() => js_number(&Value::String(match &a[0] { Value::String(s) => s.clone(), Value::Null => String::new(), x => x.to_string() })),
        _ => msgs::js_number_of(v),
    }
}

/// sandbox.ts SandboxBots
#[derive(Clone, Debug, PartialEq)]
pub struct SBots {
    pub on: bool,
    pub red: f64,
    pub blue: f64,
    pub level: String,
    pub mode: String,
}

/// a player as sandboxRoom.ts's WeakMaps and Set hold them: its id and the tick it joined
type Who = (u8, u32);

/// sandboxRoom.ts SandboxRoom
#[derive(Clone, Debug)]
pub struct Sandbox {
    pub bots: SBots,
    /// 0 Classic, 1 TagBalls (rules.ts PHYSICS_NAMES)
    pub physics: u8,
    /// everyone may use the personal tools (teleport, powerups, can't pop); the host turns it on
    pub tools: bool,
    pub safe_all: bool,
    /// Room.speed: ticks per loop tick (the serve loop's owed steps, net.rs)
    pub speed: f64,
    pub owed: f64,
    /// the room tick of each player's last "teleported" line
    tele_noted: Vec<(Who, u32)>,
    /// who can't pop, in the order turned on
    safe: Vec<Who>,
    /// who "follow me" follows
    leader: Option<Who>,
    /// each player's tool budget: tokens, when counted, when last told to slow down (ms)
    budget: Vec<(Who, f64, f64, f64)>,
    /// bot count changes, said once they settle: who, the total before, when (ms)
    bot_note: Option<(String, usize, f64)>,
}

impl Sandbox {
    fn new() -> Sandbox {
        // (sandbox.ts SANDBOX_DEFAULT_BOTS: 2 Expert bots a side, playing; SANDBOX_PHYSICS Classic)
        Sandbox { bots: SBots { on: true, red: 2.0, blue: 2.0, level: "expert".into(), mode: "play".into() }, physics: 0, tools: false, safe_all: false, speed: 1.0, owed: 0.0, tele_noted: vec![], safe: vec![], leader: None, budget: vec![], bot_note: None }
    }
}

/// sandbox.ts sandboxRules: every powerup can spawn (the opt-in ones and the ones off by default too), quickly; back in
/// a second
pub fn sandbox_rules(physics: u8) -> Value {
    let mut r = json!({ "physics": if physics != 0 { 1 } else { 0 }, "extraPu": 1, "puFirst": 0, "puRespawn": 10, "respawn": 1 });
    // (constants.ts OPT_IN_POWERUPS, rules.ts DEFAULT_OFF_PU)
    for k in ["swap", "blink", "grow", "light", "shrink", "mine", "bouncy", "invis", "brake", "magnet", "repel", "heavy"] {
        r[format!("pu_{k}")] = json!(1);
    }
    r
}

/// map.ts isDiagChar, ONEWAY_DIR's keys
fn diag_char(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
fn one_way_char(c: char) -> bool {
    matches!(c, 'E' | 'W' | 'N' | 'S' | 'L' | 'H' | 'C' | 'M')
}
fn blocked(c: Option<char>) -> bool {
    super::mini::solid_char(c) || c.map_or(false, |c| diag_char(c) || one_way_char(c))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn sb_who(&self, i: usize) -> Who {
        (self.players[i].id, self.players[i].joined)
    }
    fn sb_here(&self, w: Who) -> Option<usize> {
        self.players.iter().position(|p| p.id == w.0 && p.joined == w.1)
    }
    /// sandboxRoom.ts openTile: an open tile at (x, y), its middle: on the map, not a wall, a wall corner or a one-way
    /// wall
    pub(crate) fn sb_open_tile(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        if !x.is_finite() || !y.is_finite() {
            return None;
        }
        let (tx, ty) = (x.floor(), y.floor());
        if tx < 0.0 || ty < 0.0 || tx >= self.w as f64 || ty >= self.h as f64 {
            return None;
        }
        let c = self.grid.get(ty as usize).and_then(|r| r.get(tx as usize)).copied();
        if blocked(c) {
            return None;
        }
        Some((tx + 0.5, ty + 0.5))
    }
    /// sandboxRoom.ts middleTile: the open tile nearest the middle of the map (a draft with no spawns or flags yet)
    pub(crate) fn middle_tile(&self) -> Option<(f64, f64)> {
        let (w, h) = (self.w as f64, self.h as f64);
        let (mut best, mut bd) = (None, f64::INFINITY);
        for y in 0..self.h.max(0) {
            for x in 0..self.w.max(0) {
                let d = (x as f64 + 0.5 - w / 2.0).powi(2) + (y as f64 + 0.5 - h / 2.0).powi(2);
                if d < bd && self.sb_open_tile(x as f64, y as f64).is_some() {
                    bd = d;
                    best = Some((x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        best
    }
    /// sandboxRoom.ts clearSpot: a ball fits at (x, y): on the map, its circle clear of every wall tile (corners and
    /// one-way walls count as whole tiles) and of spikes; near a wall, the middle of the tile is tried too
    fn sandbox_spot(&self, x: f64, y: f64) -> Option<(f64, f64)> {
        let tile = self.sb_open_tile(x, y)?;
        let r = self.phys.ball_radius;
        let fits = |px: f64, py: f64| {
            let (fx, fy) = (px.floor() as i64, py.floor() as i64);
            for ty in fy - 1..=fy + 1 {
                for tx in fx - 1..=fx + 1 {
                    let c = if ty < 0 || tx < 0 { None } else { self.grid.get(ty as usize).and_then(|row| row.get(tx as usize)).copied() };
                    if blocked(c) {
                        let nx = (tx as f64).max(px.min((tx + 1) as f64));
                        let ny = (ty as f64).max(py.min((ty + 1) as f64));
                        if (px - nx).powi(2) + (py - ny).powi(2) < (r - 0.01).powi(2) {
                            return false;
                        }
                    }
                    // (m.byCell[ty * m.w + tx]: an index past a row's end is the next row's, as the array has it)
                    let k = ty * self.w as i64 + tx;
                    if k >= 0 {
                        for &fi in self.by_cell.get(k as usize).map_or(&[][..], |v| &v[..]) {
                            let f = &self.feats[fi];
                            if f.kind == FeatKind::Spike && spike_touch(px, py, r + 0.05, f.cx, f.cy, self.phys.spike_outer) {
                                return false;
                            }
                        }
                    }
                }
            }
            true
        };
        if fits(x, y) {
            return Some((x, y));
        }
        fits(tile.0, tile.1).then_some(tile)
    }

    /// RoomInfo.sandbox (SandboxView): everyone sees it, the panel shows it
    pub fn sandbox_view(&self) -> Option<Value> {
        let s = self.sandbox.as_ref()?;
        let safe: Vec<u8> = s.safe.iter().filter(|w| self.sb_here(**w).is_some()).map(|w| w.0).collect();
        let b = &s.bots;
        Some(json!({ "speed": num_val(s.speed), "physics": s.physics, "tools": s.tools, "bots": { "on": b.on, "red": num_val(b.red), "blue": num_val(b.blue), "level": b.level, "mode": b.mode }, "safeAll": s.safe_all, "safe": safe }))
    }
    /// SandboxRoom.isSafe: nothing pops them (leaving still does); bots always can
    pub(crate) fn sandbox_safe(&self, i: usize) -> bool {
        // (the Sandbox played in the page, scenario.rs; never on a server)
        if let Some(safe) = self.lsb_safe(i) {
            return safe;
        }
        let Some(s) = self.sandbox.as_ref() else { return false };
        self.players[i].bot.is_none() && (s.safe_all || s.safe.contains(&self.sb_who(i)))
    }
    /// the bots' keys by the panel: None (play: the brain's), else still (0); following someone, none here (each
    /// thinks in its turn: sandbox_follow)
    pub(crate) fn sandbox_bot_keys(&self) -> Option<Vec<(u8, u32)>> {
        // (a local game's scenario whose bots stand still, scenario.rs; never on a server)
        if self.scenario_still() {
            return Some(self.players.iter().filter(|p| p.bot.is_some()).map(|p| (p.id, 0)).collect());
        }
        if let Some(k) = self.lsb_bot_keys().or_else(|| self.tut_bot_keys()) {
            return k;
        }
        // (Builder run's bots play in the room, builder.rs)
        if let Some(k) = self.builder_bot_keys() {
            return Some(k);
        }
        let s = self.sandbox.as_ref()?;
        match s.bots.mode.as_str() {
            "still" => Some(self.players.iter().filter(|p| p.bot.is_some()).map(|p| (p.id, 0)).collect()),
            "follow" => Some(vec![]),
            _ => None,
        }
    }
    /// the bots follow someone: whom (None: nobody to follow, no keys)
    pub(crate) fn sandbox_follow(&self) -> Option<Option<usize>> {
        // (the Sandbox played in the page: they follow you, scenario.rs; never on a server)
        if let Some(f) = self.lsb_follow() {
            return f;
        }
        let s = self.sandbox.as_ref()?;
        (s.bots.mode == "follow").then(|| self.sandbox_followed())
    }
    /// sandboxRoom.ts followKeys: keys that roll `me` after `target`, easing off about a tile and a half away
    pub(crate) fn follow_keys(&self, me: usize, target: Option<usize>) -> u32 {
        let p = &self.players[me];
        let Some(t) = target.filter(|&t| self.players[t].alive && self.players[t].h >= 0) else { return 0 };
        if p.h < 0 {
            return 0;
        }
        let (a, b) = (self.sim.body(p.h), self.sim.body(self.players[t].h));
        let (dx, dy) = (b.px - a.px, b.py - a.py);
        let d = js_hypot(dx, dy);
        let want = if d > 1.6 { 3f64.min((d - 1.6) * 1.5) } else { 0.0 };
        let (wx, wy) = if d > 0.0 { ((dx / d) * want, (dy / d) * want) } else { (0.0, 0.0) };
        let mut k = 0;
        if wx - a.vx > 0.2 {
            k |= KEY_RIGHT;
        } else if wx - a.vx < -0.2 {
            k |= KEY_LEFT;
        }
        if wy - a.vy > 0.2 {
            k |= KEY_DOWN;
        } else if wy - a.vy < -0.2 {
            k |= KEY_UP;
        }
        k
    }
    /// SandboxRoom.followed: the one who asked them to follow, while here on a team, else the host
    fn sandbox_followed(&self) -> Option<usize> {
        let s = self.sandbox.as_ref()?;
        if let Some(l) = s.leader.and_then(|w| self.sb_here(w)).filter(|&l| self.players[l].team != 0) {
            return Some(l);
        }
        self.idx(self.next.host_id)
    }

    /// SandboxRoom.start: the room becomes a sandbox (warm-up, before anyone plays): free play now
    pub(crate) fn sandbox_start(&mut self) {
        self.sandbox = Some(Box::new(Sandbox::new()));
        self.sandbox_pin();
        self.settings["sandbox"] = json!(true);
        self.sandbox.as_mut().unwrap().speed = 1.0;
        let r = sandbox_rules(0);
        self.rules_now(&r);
        self.free_play();
        self.sandbox_balance();
    }
    /// SandboxRoom.pin: the settings a sandbox keeps whatever the host's settings say: never listed, no cap limit or
    /// mercy, room for everyone, bots by the panel
    pub(crate) fn sandbox_pin(&mut self) {
        let Some(level) = self.sandbox.as_ref().map(|s| s.bots.level.clone()) else { return };
        let s = &mut self.settings;
        s["listed"] = json!(false);
        s["capLimit"] = json!(0);
        s["mercy"] = json!(0);
        s["bots"] = json!(false);
        s["teamSize"] = json!(MAX_PLAYERS_PER_TEAM);
        s["switching"] = json!("any");
        s["botLevel"] = json!(level);
        self.custom_bot_level(&level);
        self.custom_sync();
    }
    /// Room.rulesNow: the physics set and other rules, changed mid-game
    pub(crate) fn rules_now(&mut self, rules: &Value) {
        if !self.is_private {
            return;
        }
        self.set_rules(super::rules::clean_rules(rules));
        self.admin.room_dirty = true;
    }
    /// Room.respawnNow: back on the field now, at `at` or a spawn; a flag they had goes home
    fn sandbox_respawn(&mut self, i: usize, at: Option<(f64, f64)>) {
        if self.players[i].team == 0 {
            return;
        }
        if self.players[i].carrying >= 0 {
            let f = self.players[i].carrying;
            self.players[i].carrying = -1;
            self.carrier.retain(|c| c.0 != f);
            self.events.push(Event::Ret { flag: f, by: None });
        }
        self.players[i].next_spawn = at;
        self.spawn(i);
    }
    /// SandboxRoom.balance: bots by the panel, per team, in the seats people leave free (none while the brain is away)
    pub(crate) fn sandbox_balance(&mut self) {
        let Some(b) = self.sandbox.as_ref().map(|s| s.bots.clone()) else { return };
        let away = self.brain.as_ref().map_or(false, |l| l.away);
        for team in [1u8, 2] {
            let humans = self.team_count(team, false) as f64;
            let n = if team == 1 { b.red } else { b.blue };
            let size = self.settings["teamSize"].as_f64().unwrap_or(MAX_PLAYERS_PER_TEAM as f64);
            let want = if b.on && !away { 0f64.max(SANDBOX_MAX_BOTS.min(n).min(size - humans)) as usize } else { 0 };
            let bots: Vec<u8> = self.players.iter().filter(|p| p.bot.is_some() && !p.tm.buddy && p.team == team).map(|p| p.id).collect();
            for k in (want..bots.len()).rev() {
                if let Some(i) = self.idx(bots[k]) {
                    self.remove_player(i);
                }
            }
            for _ in bots.len()..want {
                let name = self.bot_name();
                self.add_bot(team, &name);
            }
        }
    }
    fn sandbox_bot_total(&self) -> usize {
        self.players.iter().filter(|p| p.bot.is_some() && !p.tm.buddy).count()
    }
    /// SandboxRoom.allowed: the rate limit, true when this message may go through
    fn sandbox_allowed(&mut self, i: usize) -> bool {
        let now = self.date_now();
        let w = self.sb_who(i);
        let id = self.players[i].id;
        let s = self.sandbox.as_mut().unwrap();
        let k = match s.budget.iter().position(|b| b.0 == w) {
            Some(k) => k,
            None => {
                s.budget.push((w, RATE_BURST, now, 0.0));
                s.budget.len() - 1
            }
        };
        let b = &mut s.budget[k];
        b.1 = RATE_BURST.min(b.1 + ((now - b.2) / 1000.0) * RATE_PER_SEC);
        b.2 = now;
        if b.1 < 1.0 {
            if now - b.3 > 3000.0 {
                b.3 = now;
                self.tell(id, "Slow down a little.");
            }
            return false;
        }
        b.1 -= 1.0;
        true
    }

    /// SandboxRoom.onMessage: a {t: 'sandbox'} tool, checked here
    pub(crate) fn sandbox_message(&mut self, i: usize, m: &Value) {
        if self.sandbox.is_none() || self.players[i].bot.is_some() || !m.is_object() {
            return;
        }
        let (pid, name) = (self.players[i].id, self.players[i].name.clone());
        let host = pid == self.next.host_id;
        let tools = host || self.sandbox.as_ref().unwrap().tools;
        let a = m["a"].as_str().unwrap_or("");
        let host_only = matches!(a, "safeAll" | "bots" | "reset" | "physics" | "speed" | "tools" | "map");
        let tool_only = matches!(a, "teleport" | "goTo" | "give" | "safe");
        if if host_only { !host } else if tool_only { !tools } else { a != "team" && a != "respawn" } {
            return;
        }
        if !self.sandbox_allowed(i) {
            return;
        }
        match a {
            "team" => {
                let Some(t) = m["team"].as_f64().filter(|t| *t == 0.0 || *t == 1.0 || *t == 2.0) else { return };
                self.set_team(i, t as u8, true);
                self.admin.room_dirty = true;
            }
            "respawn" => {
                if self.players[i].team != 0 {
                    self.sandbox_respawn(i, None);
                }
            }
            "teleport" => {
                if self.sandbox_teleport(i, js_number(&m["x"]), js_number(&m["y"])) {
                    self.sandbox_note_teleport(pid);
                }
            }
            // (go-to: beside another player's ball, hang.rs go_to_ball; the teleport tool's rule and its line)
            "goTo" => {
                if self.go_to_ball(i, &m["id"]) {
                    self.sandbox_note_teleport(pid);
                }
            }
            "give" => {
                let Some(k) = m["kind"].as_str().and_then(|k| POWERUPS.iter().position(|x| *x == k)) else { return };
                if self.players[i].team == 0 {
                    return;
                }
                if !self.players[i].alive {
                    self.sandbox_respawn(i, None);
                }
                let Some(i) = self.idx(pid) else { return };
                self.give_powerup(i, k);
            }
            "safe" => {
                let on = msgs::truthy(&m["on"]);
                let who = match m.get("id") {
                    None => Some(i),
                    Some(v) if v.as_f64() == Some(pid as f64) => Some(i),
                    Some(v) if host => Some(js_number(v)).filter(|x| x.fract() == 0.0 && (0.0..=255.0).contains(x)).and_then(|x| self.idx(x as u8)),
                    _ => None,
                };
                let Some(k) = who.filter(|&k| self.players[k].bot.is_none()) else { return };
                let w = self.sb_who(k);
                let s = self.sandbox.as_mut().unwrap();
                if on == s.safe.contains(&w) {
                    return;
                }
                if on {
                    s.safe.push(w);
                } else {
                    s.safe.retain(|x| *x != w);
                }
                if k != i {
                    let them = self.players[k].name.clone();
                    self.system(&format!("{name} turned {} can\u{2019}t pop for {them}.", if on { "on" } else { "off" }), None);
                }
                self.admin.room_dirty = true;
            }
            "safeAll" => {
                let on = msgs::truthy(&m["on"]);
                let s = self.sandbox.as_mut().unwrap();
                if on == s.safe_all {
                    return;
                }
                s.safe_all = on;
                self.system(&format!("{name} turned {} can\u{2019}t pop for everyone.", if on { "on" } else { "off" }), None);
                self.admin.room_dirty = true;
            }
            "bots" => self.sandbox_set_bots(&name, i, m),
            "reset" => {
                self.free_play();
                self.sandbox_balance();
                self.system(&format!("{name} reset the map."), None);
            }
            "physics" => {
                let set = msgs::truthy(&m["set"]) as u8;
                let s = self.sandbox.as_mut().unwrap();
                if set == s.physics {
                    return;
                }
                s.physics = set;
                self.rules_now(&sandbox_rules(set));
                self.system(&format!("{name} switched to {} physics.", if set != 0 { "TagBalls" } else { "Classic" }), None);
            }
            "speed" => {
                let k = m["k"].as_f64().filter(|k| SANDBOX_SPEEDS.contains(k)).unwrap_or(1.0);
                let s = self.sandbox.as_mut().unwrap();
                if k == s.speed {
                    return;
                }
                s.speed = k;
                self.system(&format!("Speed {}", speed_label(k)), None);
                self.admin.room_dirty = true;
            }
            "tools" => {
                let on = msgs::truthy(&m["on"]);
                let s = self.sandbox.as_mut().unwrap();
                if on == s.tools {
                    return;
                }
                s.tools = on;
                self.system(&if on { format!("{name} let everyone use tools.") } else { format!("{name} kept tools for the host.") }, None);
                self.admin.room_dirty = true;
            }
            "map" => self.sandbox_map_id(i, &m["mapId"]),
            _ => {}
        }
    }

    /// SandboxRoom.setBots: on or off, each side's count, their level, what they do
    fn sandbox_set_bots(&mut self, name: &str, i: usize, m: &Value) {
        let b = self.sandbox.as_ref().unwrap().bots.clone();
        let count = |v: &Value, d: f64| v.as_f64().filter(|x| x.is_finite()).map_or(d, |x| 0f64.max(SANDBOX_MAX_BOTS.min(js_round(x))));
        let next = SBots {
            on: m["on"].as_bool().unwrap_or(b.on),
            red: count(&m["red"], b.red),
            blue: count(&m["blue"], b.blue),
            level: m["level"].as_str().filter(|l| LEVELS.contains(l)).map_or(b.level.clone(), String::from),
            mode: m["mode"].as_str().filter(|l| MODES.contains(l)).map_or(b.mode.clone(), String::from),
        };
        let before = self.sandbox_bot_total();
        if next.level != b.level {
            self.settings["botLevel"] = json!(next.level);
            // (their tags show the level: the players list goes out again)
            self.custom_bot_level(&next.level);
            self.system(&format!("{name} made the bots {}.", level_label(&next.level)), None);
        }
        if next.mode != b.mode {
            if next.mode == "follow" {
                let w = self.sb_who(i);
                self.sandbox.as_mut().unwrap().leader = Some(w);
            }
            let line = match next.mode.as_str() {
                "still" => format!("{name} made the bots stand still."),
                "follow" => format!("The bots follow {name} now."),
                _ => format!("{name} let the bots play."),
            };
            self.system(&line, None);
        }
        if next.on != b.on {
            self.system(&if next.on { format!("{name} turned bots on.") } else { format!("{name} turned bots off.") }, None);
        }
        let counts = next.on && next.on == b.on && (next.red != b.red || next.blue != b.blue);
        self.sandbox.as_mut().unwrap().bots = next;
        self.sandbox_balance();
        // (counts: one line once the clicking stops, "Van added 2 Elite bots")
        if counts {
            let due = self.date_now() + BOT_NOTE_MS;
            let s = self.sandbox.as_mut().unwrap();
            match s.bot_note.as_mut() {
                None => s.bot_note = Some((name.to_string(), before, due)),
                Some(n) => n.2 = due,
            }
        }
        self.admin.room_dirty = true;
    }
    /// SandboxRoom.sayBots: the bot count line, once its timer is up (each tick, before the step: the tick's own time)
    pub(crate) fn sandbox_timers(&mut self) {
        let now = self.step_now_ms();
        let Some(due) = self.sandbox.as_ref().and_then(|s| s.bot_note.as_ref()).map(|n| n.2) else { return };
        if now < due {
            return;
        }
        let (by, was, _) = self.sandbox.as_mut().unwrap().bot_note.take().unwrap();
        let d = self.sandbox_bot_total() as i64 - was as i64;
        if d == 0 {
            return;
        }
        let lvl = level_label(&self.sandbox.as_ref().unwrap().bots.level);
        let line = if d > 0 { format!("{by} added {d} {lvl} bot{}.", if d > 1 { "s" } else { "" }) } else { format!("{by} removed {} bot{}.", -d, if d < -1 { "s" } else { "" }) };
        self.system(&line, None);
    }
    /// SandboxRoom.noteTeleport: "Van teleported.", once a minute per player at most (the first one at once)
    fn sandbox_note_teleport(&mut self, pid: u8) {
        let Some(i) = self.idx(pid) else { return };
        let (w, t, name) = (self.sb_who(i), self.tick, self.players[i].name.clone());
        let s = self.sandbox.as_mut().unwrap();
        if let Some(e) = s.tele_noted.iter_mut().find(|e| e.0 == w) {
            if t - e.1 < TELEPORT_NOTE_TICKS {
                return;
            }
            e.1 = t;
        } else {
            s.tele_noted.push((w, t));
        }
        self.system(&format!("{name} teleported."), None);
    }
    /// SandboxRoom.teleport: to the requested spot (or, against a wall, the middle of its tile), only on the map, not in
    /// a wall and clear of spikes; stopped, keeping a flag and powerups. Popped: back on the field there.
    fn sandbox_teleport(&mut self, i: usize, x: f64, y: f64) -> bool {
        let pid = self.players[i].id;
        let at = if self.players[i].team == 0 { None } else { self.sandbox_spot(x, y) };
        let Some((x, y)) = at else {
            if self.players[i].team != 0 {
                self.tell(pid, "You can\u{2019}t go there.");
            }
            return false;
        };
        if !self.players[i].alive || self.players[i].h < 0 {
            self.sandbox_respawn(i, Some((x, y)));
            return true;
        }
        let h = self.players[i].h;
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.players[i].ppx = x;
        self.players[i].ppy = y;
        true
    }
    /// SandboxRoom.useMapId: a map from the host's picker, loaded (one the room holds, else World's: their own drafts
    /// and private maps too), then everyone starts over on it
    fn sandbox_map_id(&mut self, i: usize, id: &Value) {
        let Some(id) = id.as_str().filter(|s| (1..=40).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')) else { return };
        if Some(id) == self.map_def["id"].as_str() {
            return;
        }
        let (pid, joined, user, name) = (self.players[i].id, self.players[i].joined, self.players[i].ext.user_id, self.players[i].name.clone());
        if self.next.catalog.contains_key(id) {
            let id = id.to_string();
            self.sandbox_use_map(&id, &name);
        } else {
            self.custom_fetch(id, user, custom::MapFor::Sandbox { pid, joined });
        }
    }
    /// World's answer for useMapId: the map, or "That map didn't load." (a map this room can't play: the Backup line)
    pub(crate) fn sandbox_map_answer(&mut self, pid: u8, joined: u32, got: Option<Result<String, &'static str>>) {
        let Some(i) = self.idx(pid).filter(|&i| self.players[i].joined == joined && self.sandbox.is_some()) else { return };
        match got {
            Some(Ok(id)) => {
                let name = self.players[i].name.clone();
                self.sandbox_use_map(&id, &name);
            }
            Some(Err(_)) => self.tell(pid, custom::MAP_NEEDS_BACKUP),
            None => self.tell(pid, "That map didn\u{2019}t load."),
        }
    }
    /// SandboxRoom.useMap: switch to this map now
    pub(crate) fn sandbox_use_map(&mut self, id: &str, by: &str) {
        self.change_map(id);
        let r = sandbox_rules(self.sandbox.as_ref().map_or(0, |s| s.physics));
        self.rules_now(&r);
        self.free_play();
        self.sandbox_balance();
        let m = self.map_def["name"].as_str().unwrap_or("").to_string();
        self.system(&format!("{by} switched the map to {m}."), None);
        self.admin.room_dirty = true;
    }
    /// the serve loop's steps for this room this loop tick (host.ts stepOne: a room at ½ steps every other loop tick)
    pub fn steps_due(&mut self) -> u32 {
        let Some(s) = self.sandbox.as_mut() else { return 1 };
        if s.speed == 1.0 {
            return 1;
        }
        let mut n = s.owed + 0.05f64.max(s.speed.min(1.0));
        let mut k = 0;
        while n >= 1.0 {
            n -= 1.0;
            k += 1;
        }
        s.owed = n;
        k
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rules_and_labels() {
        let r = sandbox_rules(1);
        assert_eq!(r["physics"], json!(1));
        assert_eq!(r["pu_swap"], json!(1));
        assert_eq!(r["pu_heavy"], json!(1));
        assert_eq!(sandbox_rules(0)["physics"], json!(0));
        assert_eq!(speed_label(0.25), "¼×");
        assert_eq!(num_val(1.0), json!(1));
        assert_eq!(num_val(0.5), json!(0.5));
        assert_eq!(js_number(&Value::Null), 0.0);
        assert_eq!(js_number(&json!("3.5")), 3.5);
        assert!(js_number(&json!({})).is_nan());
        assert!(blocked(None) && blocked(Some('#')) && blocked(Some('7')) && blocked(Some('E')) && !blocked(Some('.')));
    }

    /// a maps/ file as a value
    fn map_file(n: &str) -> Value {
        serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{n}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
    }
    /// a room on lct-rampD-b with two a side, 2 s in, and `def` in its catalog the way custom_admit puts it there
    fn room_then(def: &Value) -> Room {
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = Room::from_map(&map_file("lct-rampD-b.json"), &base, &[1, 2, 1, 2]).expect("map engine");
        for t in [1u8, 2, 1, 2] {
            room.add_player("p", None, Some(t));
        }
        for _ in 0..120 {
            room.step();
        }
        let id = def["id"].as_str().unwrap().to_string();
        room.next.catalog.insert(id, nextgame::MapEntry { map: std::rc::Rc::new(def.clone()), pu_kinds: custom::custom_pu_kinds(def), mode: "ctf".into() });
        room
    }
    #[test]
    fn no_spot_after_a_switch_is_out_not_a_panic() {
        let empty = map_file("sbx-empty.json");
        let mut room = room_then(&empty);
        assert!(room.players.iter().all(|p| p.alive && p.h >= 0));
        room.change_map("sbx-empty");
        for _ in 0..600 {
            room.step();
        }
        assert!(room.players.iter().all(|p| !p.alive && p.h < 0), "no spot: nobody is on the field");
    }
    /// the live way in: a sandbox host picks a draft of theirs (World's, through custom_admit) with no spawn, no flag and
    /// no open tile, so middle_tile has nothing either; everyone is out until a map with room, then back at once
    #[test]
    fn sandbox_draft_with_no_open_tile() {
        let mut wall = map_file("sbx-empty.json");
        wall["id"] = json!("u-allwall");
        wall["tiles"] = json!(vec!["#".repeat(21); 13]);
        assert_eq!(custom::map_problem(&wall), None, "the room takes it");
        let mut room = room_then(&wall);
        let empty = map_file("sbx-empty.json");
        room.next.catalog.insert("sbx-empty".into(), nextgame::MapEntry { map: std::rc::Rc::new(empty.clone()), pu_kinds: custom::custom_pu_kinds(&empty), mode: "ctf".into() });
        room.sandbox_start();
        room.sandbox_use_map("u-allwall", "p");
        for _ in 0..600 {
            room.step();
        }
        assert!(room.players.iter().all(|p| !p.alive && p.h < 0));
        room.sandbox_use_map("sbx-empty", "p");
        for _ in 0..120 {
            room.step();
        }
        // (back on the field, the middle tile again; a tag in that time pops a ball for its second, as anywhere)
        let seen: Vec<(u8, bool, i32, u32)> = room.players.iter().map(|p| (p.team, p.alive, p.h, p.respawn_at)).collect();
        assert!(room.players.iter().all(|p| p.h >= 0) && room.players.iter().filter(|p| p.alive).count() * 2 > room.players.len(), "{seen:?} at {}", room.tick);
    }
}
