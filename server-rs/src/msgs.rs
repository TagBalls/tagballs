//! The client's messages for a public CTF game (src/server/room.ts onMessage), part one: picking a team or watching
//! (setTeam, switchCheck with shared/teamSwitch.ts, the rejoin and switch waits), sitting the next game out, leaving,
//! typing, the horn and emotes (shared/emotes.ts's limiter), the vote to skip the map (skipNeed, checkSkip), the map
//! vote's counts. What the room says goes out in `Room.out` (to everyone, which the replay tap also sees, or to one
//! player), as the TypeScript room's broadcast and sendTo do. A kind this room doesn't take is ignored, as the
//! TypeScript room ignores the ones that don't apply to a public game.
use super::*;

/// teamSwitch.ts SWITCH_COOLDOWN and SWITCH_RESPAWN; room.ts SWITCH_GAP, REJOIN_WINDOW, REJOIN_WAIT
const SWITCH_COOLDOWN: i64 = 10 * 60;
const SWITCH_RESPAWN: u32 = 3 * 60;
const SWITCH_GAP: i64 = 5 * 60;
const REJOIN_WINDOW: i64 = 60 * 60;
const REJOIN_WAIT: u32 = 10 * 60;
/// emotes.ts EMOTE_SLOTS, EMOTE_GAP_MS, EMOTE_BURST
pub(crate) const EMOTE_SLOTS: usize = 18;
const EMOTE_GAP_MS: f64 = 250.0;
const EMOTE_BURST: (usize, f64) = (8, 8000.0);
/// unlocks.ts DEFAULT_EMOTES (a guest's loadout: page 1 the basic set with the wave's Gasp, key 9 the egg; page 2 a few
/// of the older free ones), eggTossLive.ts EGG_EMOTE
/// shared/unlocks.ts EMOTE_BY_ID's free ones (level 0): any player may play these by `id`
const FREE_EMOTES: [&str; 9] = ["gg", "help", "thumbsup", "laugh", "heart", "sad", "eyes", "clap", "egg"];
pub(crate) const DEFAULT_EMOTES: [&str; 18] = ["gg", "thumbsup", "help", "laugh", "heart", "sad", "eyes", "clap", "egg", "", "", "", "", "", "", "", "", ""];
pub const OLD_DEFAULT_EMOTES: [&str; 18] = ["-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-", "-"];
const EGG_EMOTE: &str = "egg";
const SPRAY_GAP_TICKS: i64 = 360;
/// eggToss.ts EGG_GAP_MS and EGG_BURST: the emote limiter widened for eggs (4 a second)
pub(crate) const EGG_GAP_MS: f64 = 250.0;
pub(crate) const EGG_BURST: (usize, f64) = (4, 1000.0);

/// what a player has beyond its ball: its loadout and its messages' state
#[derive(Clone, Debug)]
pub struct PlayerExt {
    /// the ranked part (ranked.rs): idle time, the browser's hash, the last `rated` sent
    pub rk: super::ranked::PRk,
    /// Cosmetics.horn ('off': none) and emotes (the loadout's keys)
    pub horn: String,
    pub emotes: Vec<String>,
    pub last_horn: i64,
    pub spray_at: i64,
    pub horns: Vec<u32>,
    pub emote_times: Vec<f64>,
    /// the recent egg tosses' times (ms), for their limit (eggToss.ts)
    pub egg_times: Vec<f64>,
    pub last_team_change: Option<u32>,
    pub left_team_at: Option<u32>,
    pub helped: bool,
    pub help_spent: bool,
    pub sit_out: bool,
    pub hide_level: bool,
    pub avatar: Option<Value>,
    pub pet_names: Option<Value>,
    pub quit: bool,
    pub bye: bool,
    /// leave-to (leaveto.rs): where their `leave` said they are going (a Hangout place, a game), for the room's line
    pub leave_to: Option<super::leaveto::LeaveTo>,
    /// portal-route: this ball's count at each Turn portal this game ([feature index, count], portalroute.rs)
    pub turns: Vec<(u32, u8)>,
    /// portal-route Player: this ball's public slot within its team (slot_team), None before the room
    /// settles it; slot_want: the slot a rejoin or a carried ball asks back (portalroute.rs route_slots)
    pub slot: Option<u8>,
    pub slot_team: u8,
    pub slot_want: Option<u8>,
    /// portal-route Team and Player: the team a LIVE ball keeps routing by after a tag moved it to another team without
    /// resetting it (infect.rs mode_team): None the ball routes by its team; cleared when the ball is placed (room.rs spawn)
    pub rpin: Option<u8>,
    pub typing_at: u32,
    pub typing_flips: Vec<f64>,
    /// the join queue's recent changes (ms), the round trips the room measured and the pong waiting for its echo
    /// (floods.rs)
    pub list_flips: Vec<f64>,
    pub srtts: Vec<f64>,
    pub probe_at: Option<f64>,
    /// Minimum ping (minping.rs): the ticks their inputs wait now, the hold their round trip calls for (None: never
    /// planned), their last five round trips by their own word
    /// (minping.rs) the hold as the seat plays it, input numbers; the hold asked for, 60 Hz ticks
    pub hold: crate::ticknum::Num,
    pub hold_want: Option<crate::ticknum::Tick>,
    /// spare balls (spares.rs): the tick they last took over a spare, and that spare's id
    pub spare_at: Option<u32>,
    pub spare_last: Option<u8>,
    /// a map ball (spares.rs map_balls_of): a spare the map placed, back at this spot after a pop (team 0: neutral)
    pub home: Option<(f64, f64)>,
    /// that spot's layer (a multi-layer map's map ball: pickSpawn's third number, layers.rs)
    pub home_l: u8,
    pub rtts: Vec<f64>,
    pub last_active: u32,
    /// (idle.rs) warned of the AFK move; moved to watch by the long idle at this tick
    pub afk_warned: bool,
    pub spec_idle_at: u32,
    /// (watching.rs) everyone's line about going to watch and back: the side last said (0 watching), when, and a
    /// change waiting out the gap with its cause (annTeam, annAt, annWait, annCause)
    pub ann_team: Option<u8>,
    pub ann_at: Option<u32>,
    pub ann_wait: bool,
    pub ann_cause: String,
    /// (golden.rs) spawns so far, and golden this life
    pub golden_life: u32,
    pub golden_on: bool,
    /// (the 'moving' line) when it was last said
    pub moving_said: Option<u32>,
    /// chat: the account (None: a guest), its network's hash (a guest's limits are its network's), under 13, muted
    /// until (ms), the last few lines' times, who last whispered (id, joined tick, name), quick chat's limiter, Good
    /// game said this game
    pub user_id: Option<i64>,
    pub net: Option<String>,
    pub kid: bool,
    pub muted_until: f64,
    pub chat_times: Vec<f64>,
    pub whisper_from: Option<(u8, u32, String)>,
    /// who privately messaged this ball in this game, by id and join (chatGuard.ts noteWhisper): a guest in a public
    /// game may reply to them only
    pub messaged_by: Vec<(u8, u32)>,
    pub quick_times: Vec<f64>,
    pub quick_mute: f64,
    pub gg_sent: bool,
    /// the player list's looks (a guest's defaults; an account's from its ticket), level and flair
    pub skin: String,
    pub celeb: String,
    pub trail: String,
    pub pop: String,
    pub spawn: String,
    pub splat: String,
    /// the ground tag and its tint (marks.rs)
    pub mark: String,
    pub mark_tint: Option<String>,
    pub pet: Option<String>,
    pub level: u32,
    pub flair: Value,
    /// the no-team color (ffaColors.ts): the order it came in, its color
    pub ffa_seq: Option<u32>,
    pub ffa_fc: Option<u32>,
    /// the color picked for games without teams (a palette index; the ticket's ffaWant, or an ffaPick), the Ball colors
    /// owned (ffaOk), and the clash note last said (Player.ffaNoted: the pick and the color given)
    pub ffa_want: Option<u32>,
    pub ffa_ok: Vec<u32>,
    pub ffa_noted: Option<(u32, u32)>,
    /// this game's counts (stats.rs) and the round trip it reported (Player.ping)
    pub stats: super::stats::Stats,
    pub ping: u32,
    /// an account's name (its profile), Plus, its browser's id (a guest's), and the player info its ticket adds
    /// (prestige, board, flag, color, title)
    pub account: Option<String>,
    pub plus: bool,
    pub gid: Option<String>,
    pub extra: Vec<(String, Value)>,
    /// who this is across reconnects (seathold.rs): 'u:<account>' or 'g:<browser id>' (None: nothing to come back by);
    /// the tick its keys last changed (keysAt) and the last keys it sent; its connection dropped at (a held seat);
    /// the page said it was hidden; away (no key for 15 s of a live game)
    pub key: Option<String>,
    pub keys_at: Option<u32>,
    pub sent_keys: u32,
    pub dropped_at: Option<u32>,
    pub page_hidden: bool,
    pub in_game: bool,
    /// two-seats: the account shows nobody, or friends only, when it is online and what it plays (World's ticket
    /// hideOnline: Privacy's onlineWho, the chat panel's Invisible): never marked in_game
    pub hide_online: bool,
    /// hide-online: the save time (World's `at`, ms) of the last hide-online call this ball took; an older
    /// one arriving late is dropped, so two quick Settings saves end as the newest whatever the order
    pub hide_at: u64,
    /// the away sign (sent to pages): no key for 30 s of a live game (seathold.rs AFK_SIGN_TICKS)
    pub afk: bool,
    /// idle for vote kick's "playing now": no key for 15 s of a live game (seathold.rs AFK_TICKS; votekick.rs vk_active)
    pub afk_vk: bool,
    /// (a bot) the leaver whose ball it drives, by key, and their name (Player.standKey, standFor)
    pub stand_key: Option<String>,
    pub stand_for: Option<String>,
    /// staff (a moderator or staff account: setStaff) and an admin: never refused a spectator place, and take none
    pub staff: bool,
    pub admin: bool,
    pub rec: super::records::PRec,
    /// took a ranked seat once the game was under way (Player.sub): whose seat (their name), or true for an empty one
    pub sub: Option<Value>,
    /// the account's rating per ranked queue, from its ticket (host.ts setRatings): fresh teams mix by it
    pub ratings: Vec<(String, f64)>,
    /// when the account was made (its ticket's `created`, chatGuard.ts setAccountFacts): a new one can't start a vote
    /// kick
    pub created: Option<f64>,
    /// its friends (the ticket's `friends`, setAccountFacts): a new account may whisper them
    pub friends: Vec<i64>,
    /// voice-blocks (voice.rs voice_apart): the accounts it blocked (the ticket's `blocks`, and World's voice-block
    /// call during the game); voice links it with none of them, either way
    pub blocks: Vec<i64>,
    pub taunts: Vec<String>,
    pub taunts_on: u8,
    /// voted out of this game (votekick.rs): their ranked seat is let go at once and the game isn't saved for them
    pub voted_out: bool,
    /// a moderator (the ticket's `mod`: mod controls here, and "Moderator watching" while spectating), and one who
    /// chose not to show that (setStaff's hideWatching; the 'watchBadge' message)
    pub is_mod: bool,
    pub hide_watching: bool,
    /// the tick of the last mid-game rename (names.rs)
    pub renamed_at: Option<u32>,
    /// their group in this game (groups.rs)
    pub grp: super::groups::PGroup,
    /// voice chat (voice.rs): the seat while in voice, the limits
    pub voice: super::voice::PVoice,
}
impl Default for PlayerExt {
    fn default() -> PlayerExt {
        PlayerExt { horn: "toot".into(), emotes: DEFAULT_EMOTES.iter().map(|s| s.to_string()).collect(), last_horn: -1_000_000_000, spray_at: -1_000_000_000, horns: vec![], emote_times: vec![], egg_times: vec![], last_team_change: None, left_team_at: None, helped: false, help_spent: false, sit_out: false, hide_level: false, avatar: None, pet_names: None, quit: false, bye: false, typing_at: 0, typing_flips: vec![], list_flips: vec![], srtts: vec![], probe_at: None, hold: crate::ticknum::Num::ZERO, hold_want: None, rtts: vec![], spare_at: None, spare_last: None, home: None, home_l: 0, last_active: 0, afk_warned: false, spec_idle_at: 0, ann_team: None, ann_at: None, ann_wait: false, ann_cause: String::new(), golden_life: 0, golden_on: false, moving_said: None, user_id: None, net: None, kid: false, muted_until: 0.0, chat_times: vec![], whisper_from: None, messaged_by: vec![], quick_times: vec![], quick_mute: 0.0, gg_sent: false, skin: "classic".into(), celeb: "confetti".into(), trail: "none".into(), pop: "classic".into(), spawn: "classic".into(), splat: "classic".into(), mark: crate::marks::FREE_MARK.into(), mark_tint: None, pet: None, level: 1, flair: Value::Null, ffa_seq: None, ffa_fc: None, ffa_want: None, ffa_ok: vec![], ffa_noted: None, stats: Default::default(), ping: 0, account: None, plus: false, gid: None, extra: vec![], key: None, keys_at: None, sent_keys: 0, dropped_at: None, page_hidden: false, in_game: false, hide_online: false, hide_at: 0, afk: false, afk_vk: false, stand_key: None, stand_for: None, staff: false, admin: false, rec: Default::default(), rk: Default::default(), sub: None, ratings: vec![], created: None, friends: vec![], blocks: vec![], taunts: vec![], taunts_on: 0, voted_out: false, is_mod: false, hide_watching: false, renamed_at: None, voice: Default::default(), grp: Default::default(), leave_to: None, turns: vec![], slot: None, slot_team: 0, slot_want: None, rpin: None }
    }
}
/// a player's PlayerExt with a mark that every change made through it sets (DerefMut): the players list
/// (statemsg.rs players_into) is written again only when a mark is set or another of its inputs differs, and clears the
/// marks. A change made every tick to a field the list never reads goes through `quiet()` so it sets no mark. A new
/// one and a copy start marked.
#[derive(Debug)]
pub struct ExtCell {
    ext: PlayerExt,
    pub(crate) changed: bool,
}
impl ExtCell {
    /// a change that sets no mark: only for fields the players list never reads (statemsg.rs players_write and
    /// ffa_colors), on paths that run every tick
    pub(crate) fn quiet(&mut self) -> &mut PlayerExt {
        &mut self.ext
    }
}
impl Default for ExtCell {
    fn default() -> ExtCell {
        ExtCell { ext: PlayerExt::default(), changed: true }
    }
}
impl Clone for ExtCell {
    fn clone(&self) -> ExtCell {
        ExtCell { ext: self.ext.clone(), changed: true }
    }
}
impl From<PlayerExt> for ExtCell {
    fn from(ext: PlayerExt) -> ExtCell {
        ExtCell { ext, changed: true }
    }
}
impl std::ops::Deref for ExtCell {
    type Target = PlayerExt;
    fn deref(&self) -> &PlayerExt {
        &self.ext
    }
}
impl std::ops::DerefMut for ExtCell {
    fn deref_mut(&mut self) -> &mut PlayerExt {
        self.changed = true;
        &mut self.ext
    }
}
pub(crate) fn team_name(t: u8) -> &'static str {
    match t {
        1 => "Red",
        2 => "Blue",
        3 => "Green",
        4 => "Gold",
        _ => "Spectator",
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// broadcast (everyone; the replay tap sees it)
    pub(crate) fn say_all(&mut self, msg: Value) {
        self.out.push((None, msg.to_string()));
    }
    /// sendTo one player (a bot has no socket: nothing)
    pub(crate) fn say_to(&mut self, id: u8, msg: Value) {
        // (a spare ball has no socket: spares.rs)
        if self.idx(id).map_or(false, |i| self.players[i].bot.is_none() && !self.players[i].spare) {
            self.out.push((Some(id), msg.to_string()));
        }
    }
    /// Room.system: a line in everyone's chat from the game
    pub fn system(&mut self, text: &str, note: Option<&str>) {
        let mut m = serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": text, "toTeam": false, "system": true });
        if let Some(n) = note {
            m["note"] = serde_json::json!(n);
        }
        self.say_all(m);
    }
    /// Room.moveTo (World's 'move': bot games gathered, merge.ts): each person here told to go to `to` in FIND_MOVE_SECS
    /// (3), and the room told who goes; how many were told
    pub fn move_to(&mut self, own: &str, to: &str, n: u32) -> usize {
        let ok = to.len() <= 80 && !to.is_empty() && to.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
        if self.is_private || !ok || to == own {
            return 0;
        }
        let people: Vec<(u8, String)> = self.players.iter().filter(|p| p.bot.is_none()).map(|p| (p.id, p.name.clone())).collect();
        for (id, name) in &people {
            self.say_to(*id, serde_json::json!({ "t": "move", "room": to, "n": n, "secs": 3 }));
            self.system(&format!("{name} is joining a game."), Some("join"));
        }
        people.len()
    }
    /// Room.tell: a line in one player's chat from the game
    pub(crate) fn tell(&mut self, id: u8, text: &str) {
        self.say_to(id, serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": text, "toTeam": false, "system": true }));
    }
    fn error_to(&mut self, id: u8, text: &str) {
        self.say_to(id, serde_json::json!({ "t": "error", "msg": text }));
    }
    /// Room.eggToss (shared/eggToss.ts): relayed for show, nothing in play changes. Only a ball in play (not popped,
    /// not watching, not muted), at most 4 a second; the origin is the ball's middle now and the tick, so every page
    /// draws the same flight; the aim `a` (radians) or, without one, the way the ball is going (tossFacing)
    pub(crate) fn egg_toss(&mut self, i: usize, a: &Value) {
        let now = self.now_ms;
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 || !p.alive || p.h < 0 || p.ext.muted_until > now {
            return;
        }
        let Some(times) = emote_rate_ok(&p.ext.egg_times, now, EGG_GAP_MS, EGG_BURST) else { return };
        let (id, h) = (p.id, p.h);
        self.players[i].ext.egg_times = times;
        let b = self.sim.body(h);
        let (x, y, vx, vy) = (b.px, b.py, b.vx, b.vy);
        let mut ang = a.as_f64().filter(|v| v.is_finite()).unwrap_or(f64::NAN);
        if ang.is_nan() {
            ang = if js_hypot(vx, vy) > 0.5 { vy.atan2(vx) } else { -std::f64::consts::PI / 2.0 };
        }
        ang = ang.sin().atan2(ang.cos());
        let r2 = |v: f64| js_round(v * 100.0) / 100.0;
        self.events.push(Event::EggToss { id, x: r2(x), y: r2(y), a: js_round(ang * 1000.0) / 1000.0, at: self.tick });
    }

    pub(crate) fn spray(&mut self, i: usize) {
        let (t, now) = (self.tick as i64, self.now_ms);
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 || !p.alive || p.h < 0 || p.ext.muted_until > now {
            return;
        }
        if p.ext.mark == "none" || t - p.ext.spray_at < SPRAY_GAP_TICKS {
            return;
        }
        let (id, h, mark, tint) = (p.id, p.h, p.ext.mark.clone(), p.ext.mark_tint.clone());
        self.players[i].ext.spray_at = t;
        let b = self.sim.body(h);
        let r2 = |v: f64| js_round(v * 100.0) / 100.0;
        self.events.push(Event::Spray { id, x: r2(b.px), y: r2(b.py), mark, tint });
    }

    /// a game is going (Room.live)
    pub(crate) fn live(&self) -> bool {
        matches!(self.phase, PHASE_COUNTDOWN | PHASE_PLAYING | PHASE_OVERTIME)
    }

    /// Room.onMessage for the kinds this room takes (the page's wire, pings and inputs are the socket's: net.rs)
    pub fn on_message(&mut self, id: u8, msg: &Value) {
        let Some(i) = self.idx(id) else { return };
        let t = msg["t"].as_str().unwrap_or("");
        // (a counted pong's echo, 'pq', comes every 5 s from any open page, so it is no sign of a person on a server:
        // it kept every idle player seated forever, idle.rs. Kept as it was where recordings replay, rec.wall off)
        if !matches!(t, "ping" | "rtc" | "voice" | "voiceNearby" | "vis" | "bye") && !(t == "pq" && self.rec.wall) {
            // (no mark: the players list doesn't read it, ExtCell)
            self.players[i].ext.quiet().last_active = self.tick;
        }
        // (paused: nothing that plays; chat, the game's controls and the rest still work. shared/pause.ts PAUSE_HELD)
        if self.staff.pause.is_some() && crate::room::staff::PAUSE_HELD.contains(&t) {
            return;
        }
        match t {
            // (the Esc menu's Pause and Resume: staff.rs pause_msg)
            "pause" => self.pause_msg(i, truthy(&msg["on"]), msg["now"] == Value::Bool(true), msg["extend"] == Value::Bool(true), msg["hold"] == Value::Bool(true)),
            "endGame" => {
                // (a sandbox never ends: sandbox.rs)
                if self.sandbox.is_some() {
                } else if self.custom_message(i, t, msg) {
                } else if self.as_admin(i) {
                    self.staff_move(i, &serde_json::json!({ "t": "staff", "action": "end" }));
                } else {
                    // (a group's leader, in a public game only their group plays: groups.rs)
                    self.group_end_game(i);
                }
            }
            "bye" => self.players[i].ext.bye = true,
            // (seatHoldLive.ts: a hidden page's drop keeps its seat longer)
            "vis" => self.players[i].ext.page_hidden = msg["hidden"].as_bool() == Some(true),
            "chat" => self.chat(i, msg),
            "chill" | "ready" | "revote" | "more" | "skipWait" => self.end_vote(i, t, truthy(&msg["on"])),
            "bots" if msg["force"] != Value::Bool(true) => self.bots_vote(i, truthy(&msg["on"])),
            "bots" => self.bots_force(i),
            // (staff: kick, mute, ban; moves and the game's controls; a cheating call; the watching note: staff.rs)
            "mod" => self.mod_action(i, msg),
            "staff" => self.staff_move(i, msg),
            "settings" => {
                let s = msg.get("settings").filter(|s| !s.is_null()).cloned().unwrap_or_else(|| serde_json::json!({}));
                // (a custom game's host and co-hosts, and an admin in it: custom.rs)
                if self.custom_settings(i, &s) {
                    return;
                }
                let p = &self.players[i];
                if p.ext.admin && p.bot.is_none() && p.ext.user_id.is_some() && !self.is_private {
                    let s = msg.get("settings").filter(|s| !s.is_null()).cloned().unwrap_or_else(|| serde_json::json!({}));
                    self.staff_settings(i, &s);
                }
            }
            "live" => self.live_change(i, msg),
            "adminSet" => self.admin_set(i, msg),
            "callMod" => self.call_mod(i, msg),
            // (a group's custom game: the host passes the queue's next map over, grouplive.rs)
            "queueSkip" => self.queue_skip(i),
            // (a custom game's own controls: custom.rs)
            "start" | "rematch" | "bot" => {
                self.custom_message(i, t, msg);
            }
            "kick" => {
                // (a custom game's host or co-host: custom.rs)
                if self.custom_message(i, t, msg) {
                // (an admin: the staff kick, logged; `ban` keeps them out of this game)
                } else if self.as_admin(i) {
                    let id = msg.get("id").map_or(f64::NAN, js_number_of);
                    if let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() {
                        let mut m = serde_json::json!({ "t": "mod", "id": self.players[t].id, "name": self.players[t].name, "action": "kick" });
                        if truthy(&msg["ban"]) {
                            m["block"] = Value::Bool(true);
                        }
                        self.mod_action(i, &m);
                    }
                }
            }
            // (voice chat: on or off and its channel, and the setup messages relayed; voice.rs)
            "voice" => self.voice_toggle(i, msg),
            "voiceNearby" => self.voice_nearby(i, msg),
            "rtc" => self.voice_relay(i, msg),
            // (a signed-in player's new display name, at once: names.rs)
            "rename" => self.rename(i, msg),
            "watchBadge" => {
                let p = &mut self.players[i];
                if (p.ext.is_mod || p.ext.admin) && p.bot.is_none() {
                    p.ext.hide_watching = !truthy(&msg["on"]);
                }
            }
            "quick" => self.quick(i, msg),
            // (a spectator's "Join when a spot opens": seathold.rs)
            "queue" => self.on_queue(i, truthy(&msg["on"])),
            // (the echo of a counted pong: floods.rs)
            "pq" => self.pq_echo(i, &msg["at"]),
            "leave" => {
                if self.players[i].bot.is_none() {
                    self.players[i].ext.quit = true;
                    // (leave-to: where they are going, for the room's line when they go; leaveto.rs)
                    self.players[i].ext.leave_to = super::leaveto::leave_to_of(&msg["to"]);
                    // (for a ranked match: their row stays in the record, rankedmatch.rs)
                    if msg["for"] == "ranked" {
                        self.players[i].ext.rec.for_ranked = true;
                    }
                }
            }
            "sitOut" => {
                if self.players[i].bot.is_none() {
                    self.players[i].ext.sit_out = truthy(&msg["on"]);
                }
            }
            // (the page's move offer started, Play.tsx MoveNotice: said once a minute at most, never from a muted player)
            "moving" => {
                let t = self.tick;
                if self.players[i].bot.is_none() && self.players[i].ext.muted_until <= self.now_ms && self.players[i].ext.moving_said.map_or(true, |m| t - m >= 3600) {
                    self.players[i].ext.moving_said = Some(t);
                    let name = self.players[i].name.clone();
                    self.system(&format!("{name} is joining a game."), Some("join"));
                }
            }
            "typing" => {
                let on = truthy(&msg["on"]);
                if on == (self.players[i].ext.typing_at != 0) {
                    return;
                }
                let now = self.now_ms;
                let p = &mut self.players[i].ext;
                p.typing_flips.retain(|&x| now - x < 5000.0);
                if on && p.typing_flips.len() >= 8 {
                    return;
                }
                p.typing_flips.push(now);
                p.typing_at = if on { self.tick } else { 0 };
                if on {
                    p.last_active = self.tick;
                }
            }
            "team" => {
                let Some(team) = msg["team"].as_f64() else { return };
                if team == 0.0 || (team.fract() == 0.0 && team >= 1.0 && team <= self.n_teams() as f64) {
                    let team = team as u8;
                    self.set_team(i, team, false);
                    let Some(i) = self.idx(id) else { return };
                    let p = &self.players[i];
                    if team != 0 && p.ext.sit_out && p.team != 0 {
                        self.players[i].ext.sit_out = false;
                        self.say_to(id, serde_json::json!({ "t": "sitOut", "on": false }));
                    }
                }
            }
            "horn" => {
                let (t, over) = (self.tick, self.phase == PHASE_ENDED);
                let p = &mut self.players[i];
                p.ext.horns.retain(|&h| t - h < 20 * 60);
                if !over && p.ext.horn != "off" && t as i64 - p.ext.last_horn > 90 && p.ext.horns.len() < 4 && p.team != 0 {
                    p.ext.last_horn = t as i64;
                    p.ext.horns.push(t);
                    let horn = p.ext.horn.clone();
                    self.events.push(Event::Horn { id, horn });
                }
            }
            "spray" => self.spray(i),
            "petPet" => self.hang_pet(i, msg),
            // (go-to: in a Hangout, your ball beside another player's, hang.rs; the Sandbox's is its tool "goTo")
            "goTo" => {
                if self.hang_on() && self.sandbox.is_none() {
                    self.go_to_ball(i, &msg["id"]);
                }
            }
            "petFetch" => self.hang_fetch(i, msg),
            "emote" => {
                let p = &self.players[i];
                if p.team == 0 || p.bot.is_some() {
                    return;
                }
                // (muted players can't emote either, as chat)
                if p.ext.muted_until > self.now_ms {
                    return;
                }
                let slot = msg["slot"].as_f64().filter(|s| s.fract() == 0.0 && *s >= 0.0 && (*s as usize) < EMOTE_SLOTS);
                let at_slot = slot.and_then(|s| p.ext.emotes.get(s as usize)).cloned().unwrap_or_default();
                // (the emote the key showed them, newer pages' `id`: played when it's theirs, on one of their keys here or
                // free for everyone, else the key's slot as older pages ask; emote-match)
                let want = msg["id"].as_str().unwrap_or("");
                let e = if !want.is_empty() && (p.ext.emotes.iter().any(|x| x == want) || FREE_EMOTES.contains(&want)) { want.to_string() } else { at_slot };
                if e.is_empty() {
                    return;
                }
                // (the Egg emote throws an egg: an older client's key; newer ones send eggToss with the aim)
                if e == EGG_EMOTE {
                    return self.egg_toss(i, &Value::Null);
                }
                let Some(times) = emote_rate_ok(&p.ext.emote_times, self.now_ms, EMOTE_GAP_MS, EMOTE_BURST) else { return };
                self.players[i].ext.emote_times = times;
                self.events.push(Event::Emote { id, e });
            }
            "eggToss" => self.egg_toss(i, &msg["a"]),
            // (your color in games without teams: statemsg.rs)
            "ffaPick" => self.ffa_pick(i, &msg["c"]),
            // (a sandbox's tools; ignored anywhere else: sandbox.rs)
            "sandbox" => self.sandbox_message(i, msg),
            // (custom rules: Pop yourself, Choose your spawn; rules.rs)
            "selfPop" => self.self_pop(i),
            // (Team sling's key: teammech.rs)
            "sling" => self.sling_press(i),
            // (the Tether key, Optional: tether.rs)
            "tether" => self.tether_press(i),
            // (the Switch ball key or a click on a spare: spares.rs)
            "spare" => self.take_spare(i, msg["id"].as_f64()),
            "spawnPick" => self.pick_spawn_point(i, msg.get("i").map_or(f64::NAN, js_number_of)),
            // (Builder run: the Builder's cast, builder.rs)
            "build" => self.builder_msg(i, msg),
            // (a mode's own message: Light trails' points asked for again, trails.rs)
            "mode" => {
                self.trails_ask(id, msg);
            }
            // (Eggball: the holder throws toward the pointer, on their input tick seq: egg.rs)
            "throw" => {
                let n = |k: &str| msg.get(k).map_or(f64::NAN, js_number_of);
                let seq = n("seq");
                self.egg_want_throw(id, n("x"), n("y"), crate::ticknum::Num::from_json_seq(seq));
                // (a mini-game's throwables too: Dodgeball, dodge.rs)
                self.dodge_message(id, msg);
                // (and Dungeon's bolts, dungeon.rs)
                self.dg_message(id, msg);
            }
            "concede" => {
                // (ranked forfeit: the team that may concede votes; everyone on it must agree, ranked.rs)
                self.on_concede(i, msg["on"].as_bool());
            }
            "skip" => {
                let p = &self.players[i];
                if self.is_private || self.phase == PHASE_ENDED || p.team == 0 || p.bot.is_some() {
                    return;
                }
                let had = self.skip_votes.contains(&id);
                let on = truthy(&msg["on"]);
                if on && !had {
                    self.skip_votes.push(id);
                    let text = format!("{} voted to skip this map ({}/{}). Type /skip to vote too.", self.players[i].name, self.counted(&self.skip_votes).len(), self.skip_need());
                    self.vote_line(i, "skip", &text);
                } else if !on && had {
                    self.skip_votes.retain(|&v| v != id);
                } else {
                    return;
                }
                self.check_skip();
            }
            // (the end screen's thumbs-up and claps: kudos.rs)
            "thumb" => self.give_thumb(i, msg.get("id").map_or(f64::NAN, js_number_of)),
            "clap" => self.give_clap(i, msg.get("id").map_or(f64::NAN, js_number_of)),
            "fun" => self.use_fun(i, &msg["item"], &msg["to"]),
            // (public games: vote to kick someone, or start the vote: votekick.rs)
            "voteKick" => self.vote_kick(i, msg.get("id").map_or(f64::NAN, js_number_of), msg["name"].as_str()),
            "vote" => {
                let map_id = js_string(&msg["mapId"]);
                // (Home's Hangout rooms: a map suggestion, or a yes or no on it, hangrooms.rs)
                if self.hang_maps.is_some() && self.phase != PHASE_ENDED {
                    if self.players[i].bot.is_none() {
                        self.hang_act(i, &map_id, msg["on"] != Value::Bool(false));
                    }
                    return;
                }
                if self.vote(id, &map_id, msg["on"].as_bool() != Some(false)) {
                    let m = self.votes_msg();
                    self.say_all(m);
                    // (a revote closes once everyone on a team has voted)
                    let c = &self.next.chill;
                    if c.on && c.revotes > 0 && !c.go {
                        let seated: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).map(|p| p.id).collect();
                        if !seated.is_empty() && seated.iter().all(|s| self.next.has_voted(*s)) {
                            self.next.chill.vote_closes = self.next.chill.vote_closes.min(self.tick);
                        }
                    }
                }
            }
            // (timed runs' restart key, runs.rs; a checkpoint picked while popped, cps.rs)
            "runRestart" => self.restart_run(i),
            "cpPick" => {
                let n = match &msg["i"] { Value::Number(n) => n.as_f64(), Value::String(s) => s.trim().parse::<f64>().ok(), _ => None };
                self.pick_checkpoint(i, n.filter(|v| *v >= 0.0 && v.fract() == 0.0).map(|v| v as usize));
            }
            _ => {}
        }
    }

    /// Room.setTeam
    pub fn set_team(&mut self, i: usize, team: u8, force: bool) {
        self.set_team_why(i, team, force, None)
    }
    /// setTeam with why the game moved them (`cause`, for everyone's line: "away", "by a moderator"; None: their own
    /// choice, or the game seating them from the line: watching.rs)
    pub(crate) fn set_team_why(&mut self, i: usize, team: u8, force: bool, cause: Option<&str>) {
        self.set_team_as(i, team, force, cause, false)
    }
    /// set_team_why; `swap`: a seat given up in the same move (a custom game's rotation, custom.rs), never one a group's
    /// hold keeps
    pub(crate) fn set_team_as(&mut self, i: usize, team: u8, force: bool, cause: Option<&str>, swap: bool) {
        if !swap && cause.is_none() && team != 0 && team != self.players[i].team && self.players[i].bot.is_none() && self.held_seat(team) {
            if !force {
                let id = self.players[i].id;
                self.error_to(id, super::groups::HELD_SEAT_LINE);
            }
            return;
        }
        self.players[i].waiting = false;
        if team == self.players[i].team {
            // (watching while waiting to sit down, and asked to watch: the wait ends, joinplace.rs)
            let id = self.players[i].id;
            self.seats.join_waits.retain(|w| w.0 != id);
            return;
        }
        // (a player's own move to spectate, past the limit: spectators.rs; the game moving them never is)
        let p = &self.players[i];
        if !force && team == 0 && p.bot.is_none() && !p.ext.staff && !p.ext.admin && self.spectators_full() {
            let id = p.id;
            return self.error_to(id, super::spectators::SPECTATE_FULL_LINE);
        }
        // (a scrim keeps each team on its own side: scrims.rs)
        if let Some(why) = self.scrim_refuses(i, team) {
            let id = self.players[i].id;
            return self.error_to(id, &why);
        }
        // (out of lives: back next game, lives.rs)
        if team != 0 && self.lives_out(i) && self.live() {
            let id = self.players[i].id;
            return self.error_to(id, "Out of lives. Back next game.");
        }
        let id = self.players[i].id;
        if std::env::var("SHOW_MSGS").is_ok() {
            let p = &self.players[i];
            warn_line!("tick {} set_team ball {id} {} -> {team}: phase {}, alive {}, last change {:?}, left {:?}", self.tick, p.team, self.phase, p.alive, p.ext.last_team_change, p.ext.left_team_at);
        }
        let (why, help, checked, alone) = self.switch_check(i, team, force);
        if !why.is_empty() {
            return self.error_to(id, &why);
        }
        let since = self.players[i].ext.last_team_change.map_or(i64::MAX, |c| self.tick as i64 - c as i64);
        // (alone: never; teamSwitch.ts aloneIn)
        if !force && !alone && self.live() && since < SWITCH_GAP {
            return self.error_to(id, "Wait a few seconds before switching again.");
        }
        // (a duel's leaver's side, while they may come back: duel.rs)
        if team != 0 && self.duel_held_team() == Some(team) {
            return self.error_to(id, "That seat is held for a minute for the player who left.");
        }
        // (a ranked game: nobody watching sits down, but in their own held seat; red to blue keeps the fair-switch rules)
        if !force && self.players[i].bot.is_none() && team != 0 && self.players[i].team == 0 && self.ranked_live() {
            match self.reclaim_plan(self.players[i].ext.key.as_deref(), team) {
                Err(why) => return self.error_to(id, &why),
                Ok(pl) => self.seat_apply(id, &pl),
            }
        }
        // (a stand-in going may have moved this ball in the list)
        let i = self.idx(id).unwrap();
        // (stepping off a ranked seat holds it: a bot stands in)
        if team == 0 && self.players[i].team != 0 {
            self.rk_seat_left(i, false);
        }
        if team != 0 && self.team_count(team, false) >= self.team_size {
            return self.error_to(id, &format!("{} is full.", team_name(team)));
        }
        // (join-in-place from watching: up to 3 s for a calm bot to take, watching meanwhile; joinplace.rs)
        let in_place = team != 0 && self.players[i].team == 0 && self.players[i].bot.is_none() && self.in_place_on();
        if in_place && self.join_waits(i, team) {
            return;
        }
        if !in_place {
            self.seats.join_waits.retain(|w| w.0 != id);
            // (join-count: a count they waited on is called off, joincount.rs)
            self.count_cancel_by(id);
        }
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
        let was_playing = self.players[i].team != 0;
        // (going to watch yourself is leaving, shared/leaveLoss.ts; the game moving you isn't; back on a team, it never
        // counted: records.rs)
        if was_playing && team == 0 && !force {
            self.note_leave(i);
        }
        self.rec_team(i, team);
        self.players[i].team = team;
        self.players[i].next_spawn = None;
        if was_playing && team == 0 {
        }
        if team != 0 {
            self.lives_joined(i);
        }
        if self.live() {
            self.players[i].ext.last_team_change = Some(self.tick);
            if team == 0 && was_playing && self.phase != PHASE_COUNTDOWN {
                self.players[i].ext.left_team_at = Some(self.tick);
            }
        }
        if team != 0 {
            let left = self.players[i].ext.left_team_at;
            if self.live() && self.phase != PHASE_COUNTDOWN && !was_playing && left.map_or(false, |l| (self.tick as i64 - l as i64) < REJOIN_WINDOW) {
                let wait = self.rejoin_wait(left.unwrap());
                if wait > 0 {
                    self.bench(i, wait, true);
                } else {
                    self.spawn(i);
                }
            } else if checked && self.live() && !alone {
                // (alone: straight back in, no time off the field)
                self.bench(i, SWITCH_RESPAWN, false);
            } else if in_place {
                // (a bot's ball where it is, from the bots' balance below: joinplace.rs)
                self.seats.in_place = Some(id);
            } else {
                self.spawn(i);
            }
        }
        self.players[i].ext.helped = help;
        if help {
            self.players[i].ext.help_spent = true;
        }
        // (a save attempt belongs to the team you joined: leaving it ends it; a mid-game switch only gets the help rule)
        if was_playing {
            self.players[i].ext.rec.save_attempt = false;
        }
        if !checked {
            self.note_save_attempt(i);
        }
        if checked && self.live() {
            self.events.push(Event::Switch { id, team, help });
        }
        // (the modes: Infection, someone coming in mid-game is a zombie, infect.rs)
        if was_playing {
            self.infect_left();
            self.trails_left(id);
            self.mini_left(id);
            self.goal_left(id);
        }
        if team != 0 {
            self.infect_joined(id);
            self.trails_joined(id);
            self.knock_joined(id);
            self.mini_joined(id);
            self.race_joined(id);
            self.goal_joined(id);
        }
        // (to or from watching: everyone's line, watching.rs; a red to blue switch has its own event)
        if was_playing != (team != 0) {
            self.announce_team(id, cause);
        }
        // (back in a held seat from watching: its stand-in goes)
        self.settle_stand_ins(id);
        self.balance_bots();
        // (no bot's ball for the seat: a spawn as before, joinplace.rs)
        self.in_place_done();
    }
    /// Room.switchCheck with teamSwitch.ts switchProblem and helps (a public game's rule: fair): why not (a few words, the
    /// button's hover), helps, checked, alone (the only person in the room, bots aside: any switch, at once, no perk;
    /// aloneIn: tb-rooms has no spare balls)
    fn switch_check(&self, i: usize, team: u8, force: bool) -> (String, bool, bool, bool) {
        let p = &self.players[i];
        if force || p.bot.is_some() || p.team == 0 || team == 0 {
            return (String::new(), false, false, false);
        }
        if if self.is_private { !self.live() } else { self.phase == PHASE_WARMUP } {
            return (String::new(), false, false, false);
        }
        let alone = self.players.iter().all(|o| o.id == p.id || o.bot.is_some());
        let carrying = p.carrying >= 0 || self.carrier.iter().any(|c| c.1 == p.id);
        let (mine, theirs) = (self.team_count(p.team, false), self.team_count(team, false));
        let since = if self.live() { p.ext.last_team_change.map_or(i64::MAX, |c| self.tick as i64 - c as i64) } else { 1_000_000_000 };
        // (3 or 4 teams: the team you leave against the one you go to, fourteams.rs)
        let from = if self.n_teams() > 2 { p.team } else if team == 1 { 2 } else { 1 };
        let (them, us) = (self.team_score(team), self.team_score(from));
        // (a custom game's switching rule, the host's: fair, any (any time there's a seat) or off)
        let rule = if self.is_private { self.settings["switching"].as_str().unwrap_or("fair") } else { "fair" };
        let why = if alone {
            String::new()
        } else if rule == "off" {
            "Switching is off".to_string()
        } else if carrying {
            "Not with the flag".to_string()
        } else if since < SWITCH_COOLDOWN {
            format!("Wait {} s", js_num(((SWITCH_COOLDOWN - since) as f64 / 60.0).ceil()))
        } else if theirs >= self.team_size {
            format!("{} is full", team_name(team))
        } else if rule == "any" {
            String::new()
        } else if theirs > mine {
            format!("{} has more players", team_name(team))
        } else if theirs == mine && them >= us {
            if them > us { format!("{} is ahead", team_name(team)) } else { "Teams are even".to_string() }
        } else {
            String::new()
        };
        let help = why.is_empty() && self.live() && !p.ext.help_spent && !alone && them < us && theirs <= mine;
        (why, help, true, alone)
    }
    /// Room.rejoinWait: the usual wait, or (a public neutral flag game, rejoin.ts) 20 s off the field from the leave
    pub(crate) fn rejoin_wait(&self, left_at: u32) -> u32 {
        if !self.is_private && self.nf {
            (20 * 60 - (self.tick as i64 - left_at as i64)).max(0) as u32
        } else {
            REJOIN_WAIT
        }
    }
    /// Room.bench: off the field for a while, back at a spot everyone sees
    pub(crate) fn bench(&mut self, i: usize, ticks: u32, rejoin: bool) {
        // (a sandbox: no waits for rejoining or switching, straight back on the field)
        if self.sandbox.is_some() {
            return self.spawn(i);
        }
        self.players[i].alive = false;
        self.players[i].respawn_at = self.tick + ticks;
        self.players[i].spawn_choice = None;
        let at = self.pick_spawn(i);
        self.players[i].next_spawn = at;
        self.players[i].spawn_shown = false;
        if let Some((x, y)) = at {
            let at = self.players[i].respawn_at;
            self.events.push(Event::SpawnAt { id: self.players[i].id, x, y, l: self.spot_l(i), at: Some(at), why: if rejoin { Some("rejoin") } else { None } });
        }
    }
    fn skip_need(&self) -> usize {
        let voters = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).count();
        1.max((voters * 2).div_ceil(3))
    }
    /// Room.checkSkip: enough votes and the map changes now (the rotation's next), a new countdown
    pub(crate) fn check_skip(&mut self) {
        let keep: Vec<u8> = self.skip_votes.iter().copied().filter(|&v| self.idx(v).map_or(false, |k| self.players[k].team != 0)).collect();
        self.skip_votes = keep;
        if self.is_private || self.phase == PHASE_ENDED || self.counted(&self.skip_votes).len() < self.skip_need() {
            return;
        }
        let skipped = self.map_def["id"].as_str().unwrap_or("").to_string();
        let next = self.next_map_id();
        self.skip_votes.clear();
        let Some(e) = self.next.catalog.get(&next) else { return };
        let name = e.map["name"].as_str().unwrap_or("").to_string();
        // (every passed skip goes to World, `test-skip`: maptests.ts counts trial maps, builtinRemoved.ts built-ins')
        if !skipped.is_empty() {
            self.kudos.post("test-skip", serde_json::json!({ "map": skipped }));
        }
        self.system(&format!("Map skipped. Next up: {name}."), None);
        self.change_map(&next);
        self.start_countdown();
    }
    /// the vote's counts and voters for everyone (the 'votes' message)
    pub(crate) fn votes_msg(&self) -> Value {
        let (counts, who) = self.vote_view();
        let mut c = serde_json::Map::new();
        let mut w = serde_json::Map::new();
        for (k, n) in counts {
            c.insert(k, serde_json::json!(n));
        }
        for (k, v) in who {
            w.insert(k, serde_json::json!(v));
        }
        serde_json::json!({ "t": "votes", "counts": c, "who": w })
    }
}

/// JavaScript's truthiness of a message field
pub(crate) fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map_or(false, |f| f != 0.0 && !f.is_nan()),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
/// Number(x) for a message field (a missing one: NaN)
/// room.ts numOf (0bda8b45): a message's field as a number, only from a plain number or string (anything else NaN)
pub(crate) fn js_number_of(v: &Value) -> f64 {
    match v {
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => super::chat::js_number(s),
        _ => f64::NAN,
    }
}
/// room.ts strOf: a message's field as a string, only from a plain string or number (anything else '')
pub(crate) fn js_string(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.as_f64().map(js_num).unwrap_or_default(),
        _ => String::new(),
    }
}

/// emotes.ts emoteRateOk: the sender's recent times (kept within the burst's window) with `now` added, or none when
/// it's too soon (the gap) or too many (the burst)
pub(crate) fn emote_rate_ok(times: &[f64], now: f64, gap: f64, burst: (usize, f64)) -> Option<Vec<f64>> {
    let mut t: Vec<f64> = times.iter().copied().filter(|&x| now - x < burst.1).collect();
    if t.last().map_or(false, |&l| now - l < gap) || t.len() >= burst.0 {
        return None;
    }
    t.push(now);
    Some(t)
}

#[cfg(test)]
mod horn_tests {
    use super::*;
    use serde_json::json;

    /// two players on a small open map, playing
    fn playing() -> Room {
        let mut rows = vec!["#".repeat(20)];
        for y in 1..9 {
            let mut r: Vec<char> = format!("#{}#", ".".repeat(18)).chars().collect();
            if y == 8 {
                r[2] = 'r';
                r[17] = 'b';
            }
            rows.push(r.into_iter().collect());
        }
        rows.push("#".repeat(20));
        let map = json!({ "id": "horn-lab", "name": "Horn lab", "author": "test", "mode": "ctf", "tiles": rows });
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
        let mut room = Room::from_map(&map, &b, &[1, 2]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        assert_eq!(room.phase, PHASE_PLAYING, "the game is on");
        room
    }
    fn honked(room: &mut Room, id: u8) -> bool {
        room.events.clear();
        room.on_message(id, &json!({ "t": "horn" }));
        room.events.iter().any(|e| matches!(e, Event::Horn { id: h, .. } if *h == id))
    }

    /// a horn in play is passed on (the control); once the game is over the room takes none, from anyone
    #[test]
    fn no_horn_once_the_game_is_over() {
        let mut room = playing();
        let (a, b) = (room.players[0].id, room.players[1].id);
        assert!(honked(&mut room, a), "a horn in play");
        for _ in 0..120 {
            room.step();
        }
        room.end_game();
        assert_eq!(room.phase, PHASE_ENDED);
        assert!(!honked(&mut room, a), "none from A once the game is over");
        assert!(!honked(&mut room, b), "none from B either");
    }
}
