//! Ranked games, first part (room.ts with shared/rated.ts, the one place the rules live): whether this game counts
//! (rankedVerdict, gameRated), each person told once a second when it changes (sendRated: the badge's verdict, theirs
//! from playerOutlook, how long a leave would hold their seat, whether a leave counts as a loss, the Quick Play XP note),
//! the once-a-second facts (seatTick: idling, man-down time, two players on one network or browser), a ranked game's AFK
//! rule (afkSpared), the losing team's concede (shared/concede.ts) and the record's ranked facts (seatEnd: down,
//! sameNet, afk, idle), and the seats (m8b): a ranked leaver's seat held for them with a bot standing in (seatLeft:
//! the bot drives their ball), back in time their own again (seatPlan's reclaim, seatApply), else released to the
//! ranked waiting line (a token World offers by `wait-seat`; after 30 s a Quick Play join may take it too), a seat
//! taken mid-game marking its player a replacement (`sub`: the scoreboard's "for Name", their own rule in `rated`),
//! and the held seats in the end's result and the record (left, forfeit, replaced).
use super::*;
use serde_json::json;

// (rated.ts RATED_RULES and DUEL_RATED_RULES, whyFor: duel.rs)
/// rated.ts HOLD_TICKS.team, SEAT_FIRST_TICKS, REPLACE_MIN_TICKS, DOWN_IDLE_TICKS, AFK_SHARE, AFK_STRETCH_TICKS
const HOLD_SECS: u32 = 120;
const SEAT_FIRST_TICKS: u32 = 30 * 60;
const REPLACE_MIN_TICKS: u32 = 60 * 60;
/// room.ts REJOIN_WAIT: back in a held seat, spawning waits this long (unless they take their ball back)
const REJOIN_WAIT: u32 = 10 * 60;
const DOWN_IDLE_TICKS: u32 = 30 * 60;
const AFK_SHARE: f64 = 0.5;
const AFK_STRETCH_TICKS: u32 = 60 * 60;
/// concede.ts CONCEDE
const CONCEDE_DOWN: u32 = 3;
const CONCEDE_LEFT_TICKS: u32 = 2 * 60 * 60;
const CONCEDE_VOTE_TICKS: u32 = 30 * 60;
/// progressRules.ts QP_XP (since 68dc5e2e: playing with others pays the most, alone a little)
const QP_ALONE: f64 = 0.1;
const QP_UNRANKED: f64 = 0.2;

/// rated.ts WHY (the lines this room's games can show)
const WHY_CUSTOM: &str = "Custom game: not ranked";
const WHY_PRIVATE: &str = "Private game: not ranked";
const WHY_MODE: &str = "This mode isn't ranked";
const WHY_GUEST: &str = "Guests aren't ranked. Sign in to get a rating";
const WHY_STATS_OFF: &str = "Stats off: not ranked";
const WHY_LATE: &str = "You joined late: this one won't count for you";
const WHY_HELPED: &str = "Switched to help: a loss won't count";
const WHY_BEHIND: &str = "Joined behind: a loss won't count";
const WHY_REMATCH: &str = "Rematches aren't ranked";
const WHY_GROUP: &str = "Group games aren't ranked";
const WHY_STAFF: &str = "Staff moved a player into a seat: not ranked";
const WHY_SAME_NET: &str = "Unranked: two players are on the same network";
const WHY_SUB: &str = "Joined mid-game: counts for the share you play";
/// room.ts seatPlan's notes
const NOTE_GONE: &str = "You left this ranked game and didn\u{2019}t come back in time, so it counts as a loss. You can watch.";
const NOTE_TAKEN: &str = "That seat was just taken. You can watch, or get back in the ranked line.";
const NOTE_LINE: &str = "A ranked game is on. Seats come from the ranked queue: watch, or get in line for one.";

/// a ranked seat held for someone who left (Room.holds' SeatHold): who, their player info and stats as they left, the
/// bot standing in, and once released the waiting line's token
#[derive(Clone, Debug)]
pub struct Hold {
    pub key: String,
    pub id: u8,
    pub user_id: Option<i64>,
    pub name: String,
    pub team: u8,
    pub until: u32,
    info: Value,
    stats: super::stats::Stats,
    stats_off: bool,
    helped: bool,
    help_spent: bool,
    save_attempt: bool,
    sub: Option<Value>,
    idle_ticks: u32,
    idle_max: u32,
    net: Option<String>,
    gid_hash: Option<String>,
    pub bot_id: u8,
    pub released: Option<u32>,
    pub token: Option<String>,
    offered_at: Option<u32>,
    pub filled: bool,
    /// voted out (votekick.rs): let go at once, said as such, and on nobody's record
    voted_out: bool,
}

/// room.ts SeatPlan: where a person joining (or sitting down) goes in a ranked game; a hold by its key
pub(crate) struct Plan {
    pub team: u8,
    reclaim: Option<String>,
    fill: Option<String>,
    sub: bool,
    note: Option<&'static str>,
}

/// a player's ranked part: idle this game (ticks counted in 1 s steps past 15 s idle, the longest stretch), the
/// salted hashes of its network and browser, and the last `rated` message it was sent
#[derive(Clone, Debug, Default)]
pub struct PRk {
    pub idle_ticks: u32,
    pub idle_max: u32,
    pub gid_hash: Option<String>,
    pub rated_sent: String,
    /// "Your network" (shared/yourNet.ts lanOf: a home's IPv6 devices as one, salted as the other hashes), and the last
    /// {t:'yournet'} an admin got (Room.sendYourNet)
    pub lan: Option<String>,
    pub your_net_sent: String,
}

/// the room's: this game's anti-abuse marks (freshRk; the rematch is records.rs's), the concede vote
#[derive(Default)]
pub struct Ranked {
    same_net: bool,
    /// staff moved a player into a seat this game (staff.rs): not ranked
    pub staff: bool,
    net_keys: Vec<String>,
    down: [u32; 2],
    concede_votes: Vec<u8>,
    concede_since: u32,
    concede_was: Option<u8>,
    /// the room's salt for network and browser hashes (never stored or sent)
    pub salt: String,
    /// ranked seats held for leavers (Room.holds, a Map's order)
    pub holds: Vec<Hold>,
    /// released seats offered to the waiting line this tick (onOpenSeat: {queue, token, team, until}; the server posts
    /// each as World's `wait-seat`)
    pub open_seats: Vec<Value>,
    pub your_net_due: bool,
    your_net_pl: String,
}
impl Ranked {
    /// a fresh room's, its salt from the machine's secure numbers
    pub fn new() -> Ranked {
        Ranked { salt: format!("{}", super::golden::secure_random()), ..Default::default() }
    }
}

/// shared/yourNet.ts lanOf: an IPv4 address as it is; an IPv6 address by its first four groups (one home's /64), a
/// mapped IPv4 (::ffff:1.2.3.4) as its IPv4
pub(crate) fn lan_of(ip: &str) -> String {
    let s = ip.trim_matches(super::voice::js_ws).to_lowercase();
    if s.is_empty() {
        return s;
    }
    // (/^(?:::ffff:)?(\d{1,3}(?:\.\d{1,3}){3})$/)
    let v4 = |x: &str| {
        let parts: Vec<&str> = x.split('.').collect();
        parts.len() == 4 && parts.iter().all(|p| (1..=3).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
    };
    if v4(&s) {
        return s;
    }
    if let Some(x) = s.strip_prefix("::ffff:").filter(|x| v4(x)) {
        return x.to_string();
    }
    if !s.contains(':') {
        return s;
    }
    // (:: expanded, so the first four groups are real groups; a third part of a second :: is dropped, as [head, tail])
    let mut it = s.split("::");
    let head = it.next().unwrap_or("");
    let tail = it.next();
    let h: Vec<&str> = if head.is_empty() { vec![] } else { head.split(':').collect() };
    let groups: Vec<&str> = match tail {
        Some(t) => {
            let t: Vec<&str> = if t.is_empty() { vec![] } else { t.split(':').collect() };
            let zeros = 8usize.saturating_sub(h.len() + t.len());
            h.iter().copied().chain(std::iter::repeat("0").take(zeros)).chain(t).collect()
        }
        None => h,
    };
    // (each group less its leading zeros, one character kept: /^0+(?=.)/)
    let trim = |g: &str| {
        let mut g = g;
        while g.len() > 1 && g.starts_with('0') && !g[1..].starts_with(['\n', '\r', '\u{2028}', '\u{2029}']) {
            g = &g[1..];
        }
        g.to_string()
    };
    groups.iter().take(4).map(|g| trim(g)).collect::<Vec<_>>().join(":")
}

/// a hash of a salted value (hashOf: only ever compared within the room)
fn hash_of(s: &str) -> String {
    let mut h = sha1_smol::Sha1::new();
    h.update(s.as_bytes());
    h.digest().to_string()[..16].to_string()
}

impl Ranked {
    /// a ball given a freed id: the leaver's concede vote isn't theirs (nextgame.rs votes_forget)
    pub(crate) fn concede_forget(&mut self, id: u8) {
        self.concede_votes.retain(|&v| v != id);
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// setNet: who shares a network or a browser, as salted hashes (host.ts on join)
    pub fn set_net(&mut self, i: usize, ip: &str, gid: &str) {
        let salt = self.ranked.salt.clone();
        let e = &mut self.players[i].ext;
        e.net = (!ip.is_empty()).then(|| hash_of(&format!("{salt}|ip|{ip}")));
        e.rk.gid_hash = (!gid.is_empty()).then(|| hash_of(&format!("{salt}|gid|{gid}")));
        let lan = self.lan_hash(ip);
        self.players[i].ext.rk.lan = lan;
        if self.players[i].ext.admin {
            self.ranked.your_net_due = true;
        }
    }
    /// lanHash: a network as "Your network" means it, salted
    pub fn lan_hash(&self, ip: &str) -> Option<String> {
        let lan = lan_of(ip);
        (!lan.is_empty()).then(|| hash_of(&format!("{}|lan|{lan}", self.ranked.salt)))
    }
    /// the people (not bots) but `me` on network `lan`, in the room's order
    pub fn your_net_ids(&self, lan: Option<&str>, me: u8) -> Vec<u8> {
        let Some(lan) = lan else { return vec![] };
        self.players.iter().filter(|o| o.bot.is_none() && o.id != me && o.ext.rk.lan.as_deref() == Some(lan)).map(|o| o.id).collect()
    }
    pub(crate) fn your_net_tick(&mut self) {
        if !self.ranked.your_net_due && !self.players.iter().any(|p| p.ext.admin && p.bot.is_none()) {
            return;
        }
        let pl = self.players_text();
        let changed = pl != self.ranked.your_net_pl;
        self.ranked.your_net_pl = pl;
        if !changed && !self.ranked.your_net_due {
            return;
        }
        self.ranked.your_net_due = false;
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.ext.admin || p.bot.is_some() || p.ext.dropped_at.is_some() {
                continue;
            }
            let ids = self.your_net_ids(p.ext.rk.lan.as_deref(), p.id);
            let key = ids.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(",");
            if key == p.ext.rk.your_net_sent {
                continue;
            }
            let id = p.id;
            self.players[i].ext.rk.your_net_sent = key;
            self.say_to(id, json!({ "t": "yournet", "ids": ids }));
        }
    }
    /// rankedRoom: a public room in a ranked mode with its normal rules (`next.ranked_room`: a recording's room says
    /// whether its line was ranked; tb-rooms serve's rooms aren't until their seat holds are in, m8b)
    pub(crate) fn ranked_room(&self) -> bool {
        self.next.ranked_room && !self.is_private && !self.rated_queue().is_null() && !self.custom_game()
    }
    /// rankedVerdict: the game's verdict now (gameRated)
    pub(crate) fn ranked_verdict(&self) -> Value {
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        if self.custom_game() {
            return json!({ "rated": false, "code": "custom", "why": WHY_CUSTOM });
        }
        if self.is_private {
            return json!({ "rated": false, "code": "private", "why": WHY_PRIVATE });
        }
        let queue = self.rated_queue();
        if queue.is_null() {
            return json!({ "rated": false, "code": "mode", "why": WHY_MODE });
        }
        // (groups never play ranked: groups.rs)
        if self.groups.rk {
            return json!({ "rated": false, "queue": queue, "code": "group", "why": WHY_GROUP });
        }
        if self.is_rematch() {
            return json!({ "rated": false, "queue": queue, "code": "rematch", "why": WHY_REMATCH });
        }
        if self.ranked.staff {
            return json!({ "rated": false, "queue": queue, "code": "staff", "why": WHY_STAFF });
        }
        if self.ranked.same_net {
            return json!({ "rated": false, "queue": queue, "code": "sameNet", "why": WHY_SAME_NET });
        }
        let mut humans = [0usize; 2];
        let mut bots = 0;
        for p in self.players.iter().filter(|p| p.team != 0) {
            if p.bot.is_some() {
                bots += 1;
            } else if p.team == 1 {
                humans[0] += 1;
            } else {
                humans[1] += 1;
            }
        }
        // (held seats count as the people they were)
        for h in &self.ranked.holds {
            humans[if h.team == 1 { 0 } else { 1 }] += 1;
        }
        // (and a duel's leaver while the window runs, duel.rs)
        if let Some(d) = &self.duel.left {
            humans[if d.team == 1 { 0 } else { 1 }] += 1;
        }
        // (the queue's rules: rulesFor, duel.rs)
        let r = self.rated_rules();
        let short = r.per_side.saturating_sub(humans[0].min(humans[1]));
        if short > 0 {
            let mut v = json!({ "rated": false, "queue": queue, "code": "side", "why": crate::room::duel::why_for("side", r), "need": short });
            if bots > 0 {
                v["bots"] = json!(true);
            }
            return v;
        }
        if r.exact && humans[0].max(humans[1]) > r.per_side {
            return json!({ "rated": false, "queue": queue, "code": "side", "why": crate::room::duel::why_for("crowd", r) });
        }
        let ticks = if live { self.tick - self.next.game_start } else { 0 };
        let score = if live { self.score } else { [0, 0] };
        let mut v = if ticks < r.min_ticks && score[0].max(score[1]) < r.min_caps { json!({ "rated": false, "queue": queue, "code": "pending", "why": crate::room::duel::why_for("pending", r) }) } else { json!({ "rated": true, "queue": queue }) };
        if live {
            v["start"] = json!(self.next.game_start);
        }
        v
    }
    /// rankedLive: a ranked game that counts (or will, once it runs long enough) is being played
    pub(crate) fn ranked_live(&self) -> bool {
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || !self.ranked_room() {
            return false;
        }
        let v = self.ranked_verdict();
        v["rated"] == json!(true) || v["code"] == json!("pending")
    }
    /// afkSpared: no AFK moves under 2 v 2 in people, but in a ranked game
    pub(crate) fn afk_spared_ranked(&self) -> bool {
        !self.ranked_live() && self.team_count(1, false).min(self.team_count(2, false)) < 2
    }
    /// playerOutlook: will it count for this player if it carries on (`left`: ticks to the time limit, None in
    /// overtime)
    #[allow(clippy::too_many_arguments)]
    fn outlook(game: &Value, ticks: u32, left: Option<u32>, registered: bool, stats_off: bool, play: u32, helped: bool, save: bool, sub: bool) -> Value {
        let code = game["code"].as_str().unwrap_or("");
        if matches!(code, "custom" | "private" | "mode" | "group" | "rematch" | "staff" | "sameNet") {
            return json!({ "counts": false, "code": code, "why": game["why"] });
        }
        if !registered {
            return json!({ "counts": false, "code": "guest", "why": WHY_GUEST });
        }
        if stats_off {
            return json!({ "counts": false, "code": "statsOff", "why": WHY_STATS_OFF });
        }
        // (took a seat mid-game: a minute of play, no half-of-the-game rule)
        if sub {
            if left.map_or(false, |l| play + l < REPLACE_MIN_TICKS) {
                return json!({ "counts": false, "code": "late", "why": WHY_LATE });
            }
            if game["rated"] != json!(true) {
                let mut v = json!({ "counts": false });
                for k in ["code", "why"] {
                    if !game[k].is_null() {
                        v[k] = game[k].clone();
                    }
                }
                return v;
            }
            return json!({ "counts": true, "sub": true, "why": WHY_SUB });
        }
        if let Some(l) = left {
            let (best, total) = (play as f64 + l as f64, ticks as f64 + l as f64);
            // (the queue's numbers: rulesFor(game.queue), duel.rs)
            let r = crate::room::duel::rules_for(&game["queue"]);
            if best < r.min_share * total || best < r.min_play_ticks as f64 {
                return json!({ "counts": false, "code": "late", "why": WHY_LATE });
            }
        }
        if game["rated"] != json!(true) {
            let mut v = json!({ "counts": false });
            if !game["code"].is_null() {
                v["code"] = game["code"].clone();
            }
            if !game["why"].is_null() {
                v["why"] = game["why"].clone();
            }
            return v;
        }
        if helped {
            return json!({ "counts": true, "code": "helped", "why": WHY_HELPED });
        }
        if save {
            return json!({ "counts": true, "code": "behind", "why": WHY_BEHIND });
        }
        json!({ "counts": true })
    }
    /// holdSecs: leaving now holds your seat this long (a ranked game's team seat)
    fn hold_secs(&self, i: usize) -> u32 {
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 || p.ext.key.is_none() {
            return 0;
        }
        if self.solo_rated() {
            return self.duel_hold_secs(i);
        }
        if self.ranked_live() { HOLD_SECS } else { 0 }
    }
    /// sendRated, once a second with the scoreboard: each person's `rated` when it changed
    pub(crate) fn send_rated(&mut self) {
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        let ticks = if live { self.tick - self.next.game_start } else { 0 };
        let game = self.ranked_verdict();
        // (qpXpNow: public Quick Play's bonus share, never a ranked game or one that will be)
        let people = self.players.iter().filter(|p| p.bot.is_none() && (p.team == 1 || p.team == 2)).count();
        // (qpXpRule.ts qpXpAlone: two people on one network or browser count as one)
        let alone = (if self.ranked.same_net { people.saturating_sub(1) } else { people }) <= 1;
        let qp = (qp_on() && !self.is_private && !self.custom_game() && game["rated"] != json!(true) && game["code"] != json!("pending")).then(|| json!({ "share": if alone { QP_ALONE } else { QP_UNRANKED }, "alone": alone }));
        let left = if self.phase == PHASE_OVERTIME { None } else if self.phase == PHASE_PLAYING { Some(self.phase_ends.saturating_sub(self.tick)) } else { Some(self.time_limit_ticks) };
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if p.bot.is_some() || p.ext.dropped_at.is_some() {
                continue;
            }
            let mut m = json!({ "t": "rated", "game": game });
            if p.team != 0 {
                m["you"] = Self::outlook(&game, ticks, left, p.ext.user_id.is_some(), p.ext.rec.stats_off, if live { p.ext.stats.play_ticks } else { 0 }, p.ext.helped, p.ext.rec.save_attempt, p.ext.sub.is_some());
            }
            let hold = self.hold_secs(i);
            if hold > 0 {
                m["hold"] = json!(hold);
            }
            if hold == 0 && self.leave_counts(i) {
                m["leave"] = json!(1);
            }
            if let Some(q) = &qp {
                m["qp"] = q.clone();
            }
            let s = m.to_string();
            if self.players[i].ext.rk.rated_sent == s {
                continue;
            }
            let id = self.players[i].id;
            self.players[i].ext.rk.rated_sent = s;
            self.say_to(id, m);
        }
    }
    /// seatTick's facts, once a second in a ranked room's live game: idling and man-down time, two players on one
    /// network or browser
    pub(crate) fn rk_tick(&mut self) {
        let t = self.tick;
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        if live && self.lr_on() {
            let start = self.next.game_start;
            for p in self.players.iter_mut().filter(|p| p.team != 0 && p.bot.is_none()) {
                let idle = t - p.ext.last_active.max(start).max(p.joined).min(t);
                // (once a second, and the players list doesn't read it: no mark, msgs.rs ExtCell)
                let rk = &mut p.ext.quiet().rk;
                if idle >= 15 * 60 {
                    rk.idle_ticks += 60;
                }
                rk.idle_max = rk.idle_max.max(idle);
            }
            return;
        }
        if (!live && self.phase != PHASE_COUNTDOWN) || !self.ranked_room() {
            return;
        }
        // (holds running out: released to the waiting line, offered again every 30 s while the stand-in still plays)
        let q = self.rated_queue();
        for k in 0..self.ranked.holds.len() {
            if !live || self.ranked.holds[k].filled {
                continue;
            }
            if self.ranked.holds[k].released.is_none() && t >= self.ranked.holds[k].until {
                let token = self.random_token();
                let h = &mut self.ranked.holds[k];
                h.released = Some(t);
                h.token = Some(token);
                let text = if h.voted_out { format!("{}\u{2019}s seat is open to the ranked line; the bot plays until someone takes it.", h.name) } else { format!("{} didn\u{2019}t come back. Their seat is open to the ranked line; the bot plays until someone takes it.", h.name) };
                self.system(&text, None);
            }
            let h = &self.ranked.holds[k];
            let standing = self.idx(h.bot_id).map_or(false, |b| self.players[b].ext.stand_key.as_deref() == Some(h.key.as_str()));
            if h.released.is_some() && h.token.is_some() && standing && q.is_string() && h.offered_at.map_or(true, |o| t - o >= SEAT_FIRST_TICKS) {
                let o = json!({ "queue": q, "token": h.token, "team": h.team, "until": self.step_now_ms() + (SEAT_FIRST_TICKS / 60 * 1000) as f64 });
                self.ranked.holds[k].offered_at = Some(t);
                self.ranked.open_seats.push(o);
            }
        }
        if live {
            let mut missing = [0u32; 2];
            let start = self.next.game_start;
            for p in self.players.iter_mut() {
                if p.team == 0 {
                    continue;
                }
                let ti = if p.team == 1 { 0 } else { 1 };
                if p.bot.is_some() {
                    if p.ext.stand_key.is_some() {
                        missing[ti] += 1;
                    }
                    continue;
                }
                let idle = t - p.ext.last_active.max(start).max(p.joined).min(t);
                // (once a second, and the players list doesn't read it: no mark, msgs.rs ExtCell)
                let rk = &mut p.ext.quiet().rk;
                if idle >= 15 * 60 {
                    rk.idle_ticks += 60;
                }
                rk.idle_max = rk.idle_max.max(idle);
                if idle >= DOWN_IDLE_TICKS {
                    missing[ti] += 1;
                }
            }
            if missing[0] > missing[1] {
                self.ranked.down[0] += 60;
            } else if missing[1] > missing[0] {
                self.ranked.down[1] += 60;
            }
        }
        // (groups never play ranked: groups.rs; two people on one network or browser make it unranked for everyone)
        self.group_rk_tick();
        let mut people: Vec<(String, Option<String>, Option<String>)> = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0 && p.ext.key.is_some()).map(|p| (p.ext.key.clone().unwrap(), p.ext.net.clone(), p.ext.rk.gid_hash.clone())).collect();
        people.extend(self.ranked.holds.iter().map(|h| (h.key.clone(), h.net.clone(), h.gid_hash.clone())));
        for a in 0..people.len() {
            for b in a + 1..people.len() {
                let (x, y) = (&people[a], &people[b]);
                let same = |u: &Option<String>, v: &Option<String>| u.is_some() && u == v;
                if x.0 == y.0 || !(same(&x.1, &y.1) || same(&x.2, &y.2)) {
                    continue;
                }
                for k in [&x.0, &y.0] {
                    if !self.ranked.net_keys.contains(k) {
                        self.ranked.net_keys.push(k.clone());
                    }
                }
                if !self.ranked.same_net {
                    self.ranked.same_net = true;
                    self.system("Unranked: two players are on the same network.", None);
                }
            }
        }
    }
    /// the players list's sameNet
    pub(crate) fn same_net_of(&self, p: &Player) -> bool {
        p.bot.is_none() && p.ext.key.as_ref().map_or(false, |k| self.ranked.net_keys.contains(k))
    }
    /// seatReset's part: a new game's marks, no holds, nobody a replacement
    pub(crate) fn rk_reset(&mut self) {
        self.groups.rk = false;
        let r = &mut self.ranked;
        r.same_net = false;
        r.staff = false;
        r.net_keys.clear();
        r.down = [0, 0];
        r.holds.clear();
        for p in self.players.iter_mut() {
            p.ext.rk.idle_ticks = 0;
            p.ext.rk.idle_max = 0;
            p.ext.sub = None;
        }
    }
    /// seatEnd's facts for the record: the held seats (forfeit once released, replaced, afk), replacements, and each
    /// person's idle time (records.ts activeTicks)
    pub(crate) fn rk_record(&self, payload: &mut Value) {
        let find = |x: &Value| x["id"].as_u64().and_then(|id| self.players.iter().find(|p| p.id as u64 == id));
        if let Some(players) = payload["players"].as_array_mut() {
            let n0 = players.len();
            for x in players.iter_mut() {
                let Some(p) = find(x).filter(|p| p.bot.is_none()) else { continue };
                if p.ext.rk.idle_ticks > 0 {
                    x["idle"] = json!(p.ext.rk.idle_ticks);
                }
            }
            // (voted out: nothing goes on their record)
            for h in self.ranked.holds.iter().filter(|h| !h.voted_out) {
                let mut x = json!({ "id": h.id, "userId": h.user_id, "team": h.team, "stats": Self::stats_plain(&h.stats), "botTags": 0, "statsOff": h.stats_off });
                if h.released.is_some() {
                    x["forfeit"] = json!(true);
                }
                if h.sub.is_some() {
                    x["replaced"] = json!(true);
                }
                if was_afk(h.stats.play_ticks, h.idle_ticks, h.idle_max) {
                    x["afk"] = json!(true);
                }
                players.push(x);
            }
            // (every row by its id, the held ones too: one whose player is still here watching, after the AFK move or
            // stepping off, takes that player's marks, as room.ts's loops over the payload do)
            for (k, x) in players.iter_mut().enumerate() {
                let Some(p) = find(x) else { continue };
                if p.bot.is_none() {
                    if p.ext.sub.is_some() {
                        x["replaced"] = json!(true);
                    }
                    if was_afk(p.ext.stats.play_ticks, p.ext.rk.idle_ticks, p.ext.rk.idle_max) {
                        x["afk"] = json!(true);
                    }
                }
                if k >= n0 {
                    if p.ext.helped {
                        x["helped"] = json!(true);
                    }
                    if p.ext.rec.save_attempt {
                        x["saveAttempt"] = json!(true);
                    }
                    if p.bot.is_none() && p.ext.user_id.is_some() {
                        x["pet"] = json!(p.ext.pet.as_deref().unwrap_or("none"));
                    }
                }
            }
        }
        if self.groups.rk {
            payload["group"] = json!(true);
        }
        if self.ranked.staff {
            payload["staff"] = json!(true);
        }
        if self.ranked.same_net {
            payload["sameNet"] = json!(true);
        }
        if self.ranked.down != [0, 0] {
            payload["down"] = json!(self.ranked.down);
        }
    }

    /// concedeTeam: the team allowed to concede now (ranked, playing, under 2 minutes left, 3 caps down)
    fn concede_open(&self) -> Option<u8> {
        // (a ranked match's forfeit: either team, from minute 3 or a person short, rankedmatch.rs)
        if self.lr_on() {
            return self.lr_forfeit_team(&self.ranked.concede_votes, None);
        }
        let left = if self.phase_ends > 0 { self.phase_ends as i64 - self.tick as i64 } else { 0 };
        if self.is_private || !self.ranked_live() || self.hold_win() != 0 || self.phase != PHASE_PLAYING || left <= 0 || left >= CONCEDE_LEFT_TICKS as i64 {
            return None;
        }
        let (r, b) = (self.score[0], self.score[1]);
        if b >= r + CONCEDE_DOWN {
            Some(1)
        } else if r >= b + CONCEDE_DOWN {
            Some(2)
        } else {
            None
        }
    }
    /// concedeMembers: the people on the team who are here
    fn concede_members(&self, team: u8) -> Vec<u8> {
        self.players.iter().filter(|o| o.bot.is_none() && o.team == team && o.ext.dropped_at.is_none()).map(|o| o.id).collect()
    }
    /// the 'concede' message: a member of the team that may concede votes
    pub(crate) fn on_concede(&mut self, i: usize, on: Option<bool>) {
        let voter = self.lr_on().then(|| self.players[i].team);
        let Some(team) = (if voter.is_some() { self.lr_forfeit_team(&self.ranked.concede_votes, voter) } else { self.concede_open() }) else { return };
        let p = &self.players[i];
        let Some(on) = on else { return };
        if p.bot.is_some() || p.team != team {
            return;
        }
        let id = p.id;
        let had = self.ranked.concede_votes.contains(&id);
        if on && !had {
            if self.ranked.concede_votes.is_empty() {
                self.ranked.concede_since = self.tick;
            }
            self.ranked.concede_votes.push(id);
            let need = self.concede_members(team).len();
            let what = if self.lr_on() { "forfeit" } else { "concede" };
            let text = format!("{} voted to {what} ({}/{need}). Everyone on your team must agree.", self.players[i].name, self.ranked.concede_votes.len());
            for o in self.players.iter().filter(|o| o.bot.is_none() && o.team == team).map(|o| o.id).collect::<Vec<_>>() {
                self.tell(o, &text);
            }
        } else if !on && had {
            self.ranked.concede_votes.retain(|v| *v != id);
        } else {
            return;
        }
        self.concede_check();
    }
    /// concedeCheck (once a second, and on each vote): the vote runs out after 30 s; everyone on the team: it ends
    pub(crate) fn concede_check(&mut self) {
        // (a Duel side empty a minute forfeits by itself: rankedmatch.rs)
        if self.lr_empty_forfeit() {
            return;
        }
        let team = self.concede_open();
        if team != self.ranked.concede_was {
            self.ranked.concede_was = team;
        }
        let Some(team) = team.filter(|_| !(!self.ranked.concede_votes.is_empty() && self.tick - self.ranked.concede_since > CONCEDE_VOTE_TICKS)) else {
            if !self.ranked.concede_votes.is_empty() {
                if let Some(t) = team {
                    for o in self.players.iter().filter(|o| o.bot.is_none() && o.team == t).map(|o| o.id).collect::<Vec<_>>() {
                        self.tell(o, if self.lr_on() { "The vote to forfeit ran out." } else { "The vote to concede ran out." });
                    }
                }
            }
            self.ranked.concede_votes.clear();
            return;
        };
        let members = self.concede_members(team);
        self.ranked.concede_votes.retain(|v| members.contains(v));
        if self.ranked.concede_votes.is_empty() || members.is_empty() || !members.iter().all(|m| self.ranked.concede_votes.contains(m)) {
            return;
        }
        self.ranked.concede_votes.clear();
        if self.lr_on() {
            self.lr_forfeited(team);
            self.system(&format!("{} forfeited.", if team == 1 { "Red" } else { "Blue" }), None);
        } else {
            self.system(&format!("{} conceded.", if team == 1 { "Red" } else { "Blue" }), None);
        }
        self.end_game();
    }
    /// concedeState: the state's `concede` while a team may concede
    pub(crate) fn concede_state(&self) -> Option<Value> {
        let team = self.ranked.concede_was?;
        if self.phase != PHASE_PLAYING {
            return None;
        }
        let mut v = json!({ "team": team, "votes": self.ranked.concede_votes, "need": self.concede_members(team).len() });
        // (a ranked match's forfeit vote: the page says Forfeit, rankedmatch.rs)
        if self.lr_on() {
            v["ranked"] = json!(true);
        }
        Some(v)
    }
}

/// rated.ts wasAfk: idle over half the time played, or one stretch of a minute or more
fn was_afk(play: u32, idle: u32, longest: u32) -> bool {
    longest >= AFK_STRETCH_TICKS || (play > 0 && idle as f64 / play as f64 > AFK_SHARE)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Date.now() during this tick's step: the machine's clock in a server's room, the recording's in a compare
    pub(crate) fn step_now_ms(&self) -> f64 {
        if self.rec.wall { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64) } else { self.rec.day_ms }
    }
    /// room.ts randomToken: 16 letters and digits from the room's Math.random
    fn random_token(&mut self) -> String {
        const AB: &[u8] = b"abcdefghijklmnopqrstuvwxyz0123456789";
        (0..16).map(|_| AB[(self.random() * 36.0).floor() as usize] as char).collect()
    }
    fn hold_of(&self, key: &str) -> Option<&Hold> {
        self.ranked.holds.iter().find(|h| h.key == key)
    }
    /// a ranked seat is held for this key (a leaver's: no rejoin bookkeeping or leave mark of its own)
    pub(crate) fn held(&self, key: Option<&str>) -> bool {
        key.map_or(false, |k| self.hold_of(k).is_some())
    }
    /// player ids a hold keeps for the end's result (Room.freeId never gives them out)
    pub(crate) fn held_ids(&self) -> impl Iterator<Item = u8> + '_ {
        self.ranked.holds.iter().map(|h| h.id)
    }
    fn hold_seated(&self, h: &Hold) -> bool {
        match h.released {
            None => true,
            Some(r) => !h.filled && self.tick < r + SEAT_FIRST_TICKS,
        }
    }
    /// seatsTaken: people on teams, held seats and released ones still kept for the waiting line (the summary's humans)
    pub fn seats_taken(&self) -> usize {
        self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).count() + self.ranked.holds.iter().filter(|h| self.hold_seated(h)).count()
    }
    fn seats_on(&self, team: u8) -> usize {
        self.team_count(team, false) + self.ranked.holds.iter().filter(|h| h.team == team && self.hold_seated(h)).count()
    }
    /// seatPlan: where a person joining goes in a ranked game (None: the usual rules): their held seat back, a released
    /// one by the waiting line's token, a Quick Play join's seat (a released one past SEAT_FIRST_TICKS, else an empty
    /// one), or watching with a line
    pub(crate) fn seat_plan(&self, key: Option<&str>, seat: Option<&str>, matched: bool) -> Option<Plan> {
        // (duels hold their one seat their own way, duel.rs, and are full with two)
        if self.solo_rated() {
            return None;
        }
        let held = key.and_then(|k| self.hold_of(k));
        let plan = |team: u8| Plan { team, reclaim: None, fill: None, sub: false, note: None };
        if let Some(h) = held.filter(|h| h.released.is_none()) {
            return Some(Plan { reclaim: Some(h.key.clone()), ..plan(h.team) });
        }
        if !self.ranked_live() {
            return None;
        }
        if held.is_some() {
            return Some(Plan { note: Some(NOTE_GONE), ..plan(0) });
        }
        let open: Vec<&Hold> = self.ranked.holds.iter().filter(|h| h.released.is_some() && !h.filled && self.idx(h.bot_id).map_or(false, |b| self.players[b].ext.stand_key.as_deref() == Some(h.key.as_str()))).collect();
        if let Some(h) = seat.and_then(|s| open.iter().find(|h| h.token.as_deref() == Some(s))) {
            return Some(Plan { fill: Some(h.key.clone()), ..plan(h.team) });
        }
        if matched {
            let size = self.team_size;
            let (r, b) = (self.seats_on(1), self.seats_on(2));
            let empty = if r < size && (r <= b || b >= size) { Some(1) } else if b < size { Some(2) } else { None };
            if let Some(h) = open.iter().find(|h| self.tick >= h.released.unwrap() + SEAT_FIRST_TICKS) {
                return Some(Plan { fill: Some(h.key.clone()), ..plan(h.team) });
            }
            if let Some(t) = empty {
                return Some(Plan { sub: true, ..plan(t) });
            }
        }
        Some(Plan { note: Some(if seat.is_some() { NOTE_TAKEN } else { NOTE_LINE }), ..plan(0) })
    }
    /// seatApply, once the player is in: their old seat back (stats and all), or a seat from the line (a replacement)
    pub(crate) fn seat_apply(&mut self, id: u8, plan: &Plan) {
        if let Some(n) = plan.note {
            self.tell(id, n);
        }
        if let Some(k) = &plan.reclaim {
            let Some(at) = self.ranked.holds.iter().position(|h| h.key == *k) else { return };
            let h = self.ranked.holds.remove(at);
            // (a stand-in driving their ball: they take it back as they join, take_driven)
            if !self.idx(h.bot_id).map_or(false, |b| self.players[b].ext.stand_key.as_deref() == Some(h.key.as_str())) {
                self.drop_stand_in(h.bot_id);
            }
            let Some(i) = self.idx(id) else { return };
            let e = &mut self.players[i].ext;
            e.stats = h.stats;
            e.helped = h.helped;
            e.help_spent = h.help_spent;
            e.rec.save_attempt = h.save_attempt;
            e.sub = h.sub;
            e.rk.idle_ticks = h.idle_ticks;
            e.rk.idle_max = h.idle_max;
        } else if let Some(k) = &plan.fill {
            let Some(h) = self.ranked.holds.iter_mut().find(|h| h.key == *k) else { return };
            // (the newcomer takes the stand-in's ball as they join, take_driven)
            h.filled = true;
            let whose = h.name.clone();
            let Some(i) = self.idx(id) else { return };
            self.players[i].ext.sub = Some(json!(whose));
            self.players[i].ext.stats = Default::default();
            let text = format!("{} took {whose}\u{2019}s seat.", self.players[i].name);
            self.system(&text, Some("join"));
        } else if plan.sub {
            if let Some(i) = self.idx(id) {
                self.players[i].ext.sub = Some(json!(true));
            }
        }
    }
    /// the bot a fill's seat comes with: the stand-in still driving the released seat's ball
    pub(crate) fn fill_bot(&self, plan: &Plan) -> Option<u8> {
        let h = self.hold_of(plan.fill.as_deref()?)?;
        let b = self.idx(h.bot_id)?;
        (self.players[b].bot.is_some() && self.players[b].ext.stand_key.as_deref() == Some(h.key.as_str())).then_some(h.bot_id)
    }
    pub(crate) fn plan_reclaims(plan: &Plan) -> bool {
        plan.reclaim.is_some()
    }
    pub(crate) fn rejoin_wait_held() -> u32 {
        REJOIN_WAIT
    }
    /// a held seat's own, for setTeam: watching and sitting back down in it (None: no hold, or released)
    pub(crate) fn reclaim_plan(&self, key: Option<&str>, team: u8) -> Result<Plan, String> {
        let h = key.and_then(|k| self.hold_of(k)).filter(|h| h.released.is_none());
        let Some(h) = h else { return Err("A ranked game is on. Seats come from the ranked queue.".into()) };
        if h.team != team {
            return Err(format!("Your seat is on {}.", super::msgs::team_name(h.team).to_lowercase()));
        }
        Ok(Plan { team, reclaim: Some(h.key.clone()), fill: None, sub: false, note: None })
    }
    pub(crate) fn drop_stand_in(&mut self, bot: u8) {
        if let Some(b) = self.idx(bot).filter(|&b| self.players[b].bot.is_some() && self.players[b].ext.stand_key.is_some()) {
            self.remove_player(b);
        }
    }
    /// standIn: a bot (Expert) for this seat, by the leaver's key and name
    pub(crate) fn stand_in(&mut self, team: u8, key: &str, name: &str) -> Option<u8> {
        let bn = self.bot_name();
        let bot = self.add_bot(team, &bn)?;
        let b = self.idx(bot)?;
        let bp = &mut self.players[b];
        bp.bot = Some("expert".into());
        bp.ext.stand_key = Some(key.to_string());
        bp.ext.stand_for = Some(name.to_string());
        Some(bot)
    }
    /// seatLeft: a ranked player is leaving their seat (left, dropped, went to watch, idle): a bot takes it at once (their
    /// ball, where it is, when they have one) and it's held for them (team queues). Before they're off their team.
    pub(crate) fn rk_seat_left(&mut self, i: usize, staff: bool) {
        let p = &self.players[i];
        // (voted out: like a staff kick, the seat is let go at once)
        let staff = staff || p.ext.voted_out;
        if p.bot.is_some() || p.team == 0 || self.solo_rated() || self.held(p.ext.key.as_deref()) || !self.ranked_live() {
            return;
        }
        let Some(key) = p.ext.key.clone() else { return };
        let id = p.id;
        let infos = self.players_json();
        let Some(mut info) = infos.as_array().and_then(|a| a.iter().find(|x| x["id"] == json!(id))).cloned() else { return };
        if let Some(o) = info.as_object_mut() {
            o.shift_remove("standFor");
            o.shift_remove("sameNet");
        }
        let (team, name) = (self.players[i].team, self.players[i].name.clone());
        let bot = if self.players[i].h >= 0 { self.drive_for(i) } else { self.stand_in(team, &key, &name) };
        let Some(bot) = bot else { return };
        let p = &self.players[i];
        let e = &p.ext;
        let hold = Hold {
            key, id, user_id: e.user_id, name: name.clone(), team, until: self.tick + if staff { 0 } else { HOLD_SECS * 60 }, info, stats: e.stats.clone(), stats_off: e.rec.stats_off, helped: e.helped, help_spent: e.help_spent,
            save_attempt: e.rec.save_attempt, sub: e.sub.clone(), idle_ticks: e.rk.idle_ticks, idle_max: e.rk.idle_max, net: e.net.clone(), gid_hash: e.rk.gid_hash.clone(), bot_id: bot, released: None, token: None, offered_at: None, filled: false, voted_out: p.ext.voted_out,
        };
        self.ranked.holds.push(hold);
        if !staff {
            self.system(&format!("A bot holds {name}\u{2019}s seat for {} minutes.", HOLD_SECS / 60), None);
        }
    }
    /// staff moved a ranked player out (staffMove): their held seat is let go at once
    pub(crate) fn rk_release_now(&mut self, key: &str) {
        let t = self.tick;
        if let Some(h) = self.ranked.holds.iter_mut().find(|h| h.key == key && h.released.is_none()) {
            h.until = t;
        }
    }
    /// the end's result rows for held seats, beside the bots that stood in (seatEnd): as they left, `left` once released
    pub(crate) fn held_result_rows(&self) -> Vec<Value> {
        self.ranked.holds.iter().map(|h| {
            let mut v = h.info.clone();
            v["team"] = json!(h.team);
            if h.released.is_some() {
                v["left"] = json!(true);
            }
            v["stats"] = Self::stats_plain(&h.stats);
            v
        }).collect()
    }
}

/// qpXpLive.ts QP_XP_ON (TB_QPXP=1 or 0 in a test)
fn qp_on() -> bool {
    !matches!(std::env::var("TB_QPXP").as_deref(), Ok("0"))
}

#[cfg(test)]
mod tests {
    use super::lan_of;
    /// scripts/staff-net-test.ts's lanOf cases, and a few more as shared/yourNet.ts reads them
    #[test]
    fn lans() {
        assert_eq!(lan_of("203.0.113.5"), "203.0.113.5");
        assert_eq!(lan_of("::ffff:203.0.113.5"), "203.0.113.5");
        assert_eq!(lan_of("2001:db8:1:2:aaaa::5"), lan_of("2001:db8:1:2::1"));
        assert_ne!(lan_of("2001:db8:1:3::1"), lan_of("2001:db8:1:2::1"));
        assert_eq!(lan_of("2001:0db8:0001:0002:0:0:0:9"), lan_of("2001:db8:1:2::9"));
        assert_eq!(lan_of(""), "");
        assert_eq!(lan_of("2001:db8:1:2::9"), "2001:db8:1:2");
        assert_eq!(lan_of(" 2001:DB8::9 "), "2001:db8:0:0");
        assert_eq!(lan_of("::1"), "0:0:0:0");
        assert_eq!(lan_of("fe80::1::2"), "fe80:0:0:0");
        assert_eq!(lan_of("0000:00:0:abcd::"), "0:0:0:abcd");
        assert_eq!(lan_of("::ffff:1.2.3"), "0:0:0:0");
        assert_eq!(lan_of("localhost"), "localhost");
        assert_eq!(lan_of("1.2.3.4444"), "1.2.3.4444");
    }
}
