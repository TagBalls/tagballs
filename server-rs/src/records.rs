use super::*;
use serde_json::json;

/// shared/leaveLoss.ts LEAVE_MIN_SECS: played at least this long before a leave can count
const LEAVE_MIN_TICKS: u32 = 30 * 60;
/// room.ts REJOIN_WINDOW
const REJOIN_WINDOW: u32 = 60 * 60;
/// room.ts noteCap: a cap this close to the end of normal time is a buzzer beater
const BUZZER_TICKS: u32 = 5 * 60;
/// shared/replayChat.ts CHAT_LINES_MAX: a game's replay keeps at most this many chat lines
pub const REPLAY_CHAT_MAX: usize = 2000;

#[derive(Clone, Debug, Default)]
pub struct PRec {
    pub bot_tags: u32,
    pub save_attempt: bool,
    pub stats_off: bool,
    /// the address host.ts gives (roomHost.ts addrOf), and its traffic numbers: the browser id ('' none) and auto=1
    pub ip: String,
    pub traffic: Option<(String, bool)>,
    /// removed by the game (the long idle's all out): never a leave
    pub game_out: bool,
    pub pet_lvs: Vec<(String, f64)>,
    pub pet_happy: Vec<String>,
    /// their page said they leave for a ranked match (`leave` with `for: "ranked"`: rankedmatch.rs)
    pub for_ranked: bool,
}

/// a leave that counts (room.ts leaveMarks): when, the team and the stats then, the key it would come back by
#[derive(Clone, Debug)]
struct Mark {
    at: u32,
    team: u8,
    stats: Value,
    key: Option<String>,
}

/// the room's part of the record
#[derive(Default)]
pub struct Rec {
    quitters: Vec<i64>,
    marks: Vec<(i64, Mark)>,
    max_trail: [i64; 2],
    last_cap: Option<(u8, bool)>,
    pending_rematch: bool,
    rematch: bool,
    sb: Showboats,
    sb_recs: Vec<(u8, SbRec)>,
    /// games ended so far, and the last few ends' results, for World's answer (by game)
    pub games: u32,
    ends: Vec<(u32, Value)>,
    /// the record for World (net.rs asks `record`): the game's number and the payload
    pub out: Option<(u32, String)>,
    /// the clock for the featured mode's day: the machine's (serve) or the recording's (compare: day_ms)
    pub wall: bool,
    pub day_ms: f64,
    /// this game's people who left it for a ranked match: their rows as they left (rankedmatch.rs)
    pub ranked_left: Vec<(i64, Value)>,
    /// the game's chat lines for its kept replay (World replaysAll.ts, shared/replayChat.ts KeptLine; FEATS
    /// replay-chat): on only for a served room with World and TB_REPLAY_CHAT=1 (net.rs), never in a recording or test
    pub chat_on: bool,
    pub chat: Vec<Value>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// A chat line this game's replay keeps (chat.rs chat and quick, botchat.rs): the tick, ball, account (none for
    /// guests and bots), name, team, scope (0 all, 1 team, 2 spectators), text, quick phrase id, bot mark, and for team
    /// and spectator lines the accounts it was sent to (`to`: ball ids of the recipients), so World shows a team line
    /// only to who got it live. At most REPLAY_CHAT_MAX a game; whispers never come here.
    pub(crate) fn note_chat(&mut self, i: usize, scope: u8, text: &str, quick: Option<&str>, to: &[u8]) {
        if !self.rec.chat_on || self.rec.chat.len() >= REPLAY_CHAT_MAX {
            return;
        }
        let p = &self.players[i];
        let bot = p.bot.is_some();
        let mut l = json!({ "k": self.tick, "b": p.id, "u": if bot { Value::Null } else { json!(p.ext.user_id) }, "n": p.name, "tm": p.team, "s": scope, "x": text });
        if let Some(q) = quick {
            l["q"] = json!(q);
        }
        if bot {
            l["bot"] = json!(1);
        }
        if scope != 0 {
            let ids: Vec<i64> = to.iter().filter_map(|&o| self.idx(o).and_then(|b| self.players[b].ext.user_id)).collect();
            l["to"] = json!(ids);
        }
        self.rec.chat.push(l);
    }
    /// resetGame's part: a new game's marks
    pub(crate) fn rec_reset(&mut self) {
        let r = &mut self.rec;
        r.max_trail = [0, 0];
        r.last_cap = None;
        r.quitters.clear();
        r.marks.clear();
        r.ranked_left.clear();
        r.chat.clear();
        r.sb.clear();
        r.sb_recs.clear();
        for p in self.players.iter_mut() {
            p.ext.rec.bot_tags = 0;
            p.ext.rec.save_attempt = false;
            p.ext.helped = false;
            p.ext.help_spent = false;
        }
        self.lr_reset();
    }
    /// seatReset's part: the game after a public rematch isn't ranked
    pub(crate) fn rec_new_game(&mut self) {
        self.rec.rematch = self.rec.pending_rematch && !self.is_private;
        self.rec.pending_rematch = false;
    }
    /// swapSides' part
    pub(crate) fn rec_rematch(&mut self) {
        self.rec.pending_rematch = !self.is_private;
    }
    /// the game after a public rematch (not ranked)
    pub(crate) fn is_rematch(&self) -> bool {
        self.rec.rematch
    }
    /// noteCap: who capped last, and whether it beat the buzzer
    pub(crate) fn rec_cap(&mut self, id: u8) {
        let buzzer = self.phase == PHASE_PLAYING && self.phase_ends > 0 && self.phase_ends - self.tick.min(self.phase_ends) <= BUZZER_TICKS;
        self.rec.last_cap = Some((id, buzzer));
        self.fun.cap_at = self.date_now();
    }
    /// who capped last this game (lastCap)
    pub(crate) fn rec_last_cap(&self) -> Option<u8> {
        self.rec.last_cap.map(|c| c.0)
    }
    /// addPoint's part: the biggest deficit each side has been down
    pub(crate) fn rec_point(&mut self, ti: usize) {
        let diff = self.score[1 - ti] as i64 - self.score[ti] as i64;
        self.rec.max_trail[ti] = self.rec.max_trail[ti].max(diff);
        self.rec.max_trail[1 - ti] = self.rec.max_trail[1 - ti].max(-diff);
    }
    /// noteSaveAttempt: joining a team that's behind in a live game
    pub(crate) fn note_save_attempt(&mut self, i: usize) {
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 || !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) {
            return;
        }
        let (mine, theirs) = if p.team == 1 { (self.score[0], self.score[1]) } else { (self.score[1], self.score[0]) };
        if theirs > mine {
            self.players[i].ext.rec.save_attempt = true;
        }
    }
    /// addPlayer's part for a person: back before the end, their streak isn't ended; back in the window or on a team,
    /// that leave doesn't count
    pub(crate) fn rec_joined(&mut self, user: Option<i64>, back: bool, team: u8) {
        let Some(u) = user else { return };
        self.rec.quitters.retain(|q| *q != u);
        if back || team != 0 {
            self.rec.marks.retain(|m| m.0 != u);
        }
    }
    /// removePlayer's part (in a live game, on a team, with a key to come back by): an account leaving a public game
    /// past its countdown, for its streak
    pub(crate) fn rec_quit(&mut self, i: usize) {
        let p = &self.players[i];
        if let (Some(u), false, false) = (p.ext.user_id, self.is_private, self.phase == PHASE_COUNTDOWN) {
            if !self.rec.quitters.contains(&u) {
                self.rec.quitters.push(u);
            }
        }
    }
    /// setTeam's part: back on a team, a leave that counted doesn't
    pub(crate) fn rec_team(&mut self, i: usize, team: u8) {
        let p = &self.players[i];
        if let (Some(u), true, true) = (p.ext.user_id, team != 0, p.bot.is_none()) {
            self.rec.marks.retain(|m| m.0 != u);
        }
    }
    pub(crate) fn custom_game(&self) -> bool {
        self.staff.voided || self.admin_custom() || self.is_private && (self.settings["rules"].as_object().map_or(false, |r| !r.is_empty()) || self.ball_rules_custom())
    }
    /// leaveLossRoom: a public Quick Play game with its normal rules, not a people-only room whose people voted bots on
    fn leave_loss_room(&self) -> bool {
        leave_loss_on() && !(self.seats.human_only && !self.next.bots_off) && !self.is_private && !self.custom_game() && !self.next.fun_playing
    }
    /// leaveCounts
    pub(crate) fn leave_counts(&self, i: usize) -> bool {
        let p = &self.players[i];
        self.leave_loss_room() && (self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) && p.bot.is_none() && p.ext.user_id.is_some() && !p.ext.rec.stats_off && p.team != 0 && p.ext.stats.play_ticks >= LEAVE_MIN_TICKS
    }
    /// the leave marks' accounts and teams (idle.rs: away's leave is marked as a leave is)
    #[cfg(test)]
    pub(crate) fn leave_marks(&self) -> Vec<(i64, u8)> {
        self.rec.marks.iter().map(|m| (m.0, m.1.team)).collect()
    }
    /// noteLeave: leaving their team now is marked, unless a ranked seat is held for them (no duels here)
    pub(crate) fn note_leave(&mut self, i: usize) {
        if !self.leave_counts(i) || self.held(self.players[i].ext.key.as_deref()) || self.duel_held_key(self.players[i].ext.key.as_deref()) {
            return;
        }
        let p = &self.players[i];
        let m = Mark { at: self.tick, team: p.team, stats: Self::stats_plain(&p.ext.stats), key: p.ext.key.clone() };
        let u = p.ext.user_id.unwrap();
        match self.rec.marks.iter_mut().find(|x| x.0 == u) {
            Some(x) => x.1 = m,
            None => self.rec.marks.push((u, m)),
        }
    }
    /// leaveLossList: who left and isn't back (a leave in the rejoin window before the end counts only if their team
    /// lost)
    fn leave_loss_list(&self, winner: u8) -> Option<Value> {
        if !self.leave_loss_room() || self.rec.marks.is_empty() {
            return None;
        }
        let mut out = vec![];
        for (u, m) in &self.rec.marks {
            if self.players.iter().any(|o| o.bot.is_none() && o.ext.user_id == Some(*u) && o.team != 0) {
                continue;
            }
            if self.held(m.key.as_deref()) {
                continue;
            }
            if self.tick - m.at < REJOIN_WINDOW && (winner == 0 || winner == m.team) {
                continue;
            }
            out.push(json!({ "userId": u, "team": m.team, "stats": m.stats }));
        }
        (!out.is_empty()).then(|| Value::Array(out))
    }
    /// ranks.ts ratedQueueOf: the map's mode (capture the flag or neutral flag; a Duel room's flag maps, duel.rs; an OFM
    /// room's neutral flag maps, duel.rs; the Ranked Eggball room's Eggball maps, eggline.rs)
    pub(crate) fn rated_queue(&self) -> Value {
        if self.map_def["gravity"].as_f64().map_or(false, |g| g > 0.0) || self.map_def["gravity"].as_bool() == Some(true) {
            return Value::Null;
        }
        // (an OFM room's games count as OFM's, its neutral flag maps only: duel.rs)
        if self.duel.ofm {
            return if self.map_def["mode"].as_str() == Some("nf") { json!("ofm") } else { Value::Null };
        }
        // (a Duel room's games count as Duels, flag maps only: duel.rs)
        if self.duel.line {
            return if matches!(self.map_def["mode"].as_str(), Some("ctf") | Some("nf")) { json!("duel") } else { Value::Null };
        }
        // (the Ranked Eggball room's games count as Eggball's, its Eggball maps only: eggline.rs)
        if self.egg6_line() {
            return if self.mode_name() == "egg" { json!("egg") } else { Value::Null };
        }
        // (ranks.ts ratedQueueOf: an Eggball game outside the 6 v 6 line has no rating, nor any other mode's: Knockout's
        // neither, knock.rs)
        if self.people_only() || self.knock.is_some() {
            return Value::Null;
        }
        json!(if self.nf { "nf" } else { "ctf" })
    }
    /// featuredFit: the featured mode of the day (shared/featured.ts, by the UTC day) this game fits
    fn featured_fit(&self) -> Option<&'static str> {
        let now = if self.rec.wall { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64) } else { self.rec.day_ms };
        let gravity = self.map_def["gravity"].as_f64().map_or(false, |g| g > 0.0);
        let mode = self.mode_name();
        let fits = match featured_day(now)? {
            // (capture the flag as one mode, CAPTURE_LIVE: either kind of flag map)
            "classic" => (mode == "ctf" || mode == "nf") && !gravity && !self.custom_game(),
            "gravity" => gravity,
            "egg" => mode == "egg",
            "events" => (self.w * self.h) as u32 >= 2400,
            _ => false,
        };
        fits.then(|| featured_day(now).unwrap())
    }
    /// Eggball's stats (egg.rs egg_count_give), zeros too, so a page tells them from a game an older room counted
    pub(crate) fn egg_stats_value(s: &super::stats::Stats, v: &mut Value) {
        if s.egg {
            for (k, n) in [("assists", s.assists), ("takeaways", s.takeaways), ("turnovers", s.turnovers), ("teamHoldTicks", s.team_hold_ticks)] {
                v[k] = json!(n);
            }
        }
    }
    /// a player's stats as a copy of Player.stats holds them away from the end (no rating: score 0, no off, def or sup)
    pub(crate) fn stats_plain(s: &super::stats::Stats) -> Value {
        let mut v = json!({ "score": 0, "tags": s.tags, "pops": s.pops, "grabs": s.grabs, "drops": s.drops, "holdTicks": s.hold_ticks, "captures": s.captures, "returns": s.returns, "preventTicks": s.prevent_ticks, "powerups": s.powerups, "bombs": s.bombs, "playTicks": s.play_ticks });
        for (k, n) in [("flaccids", s.flaccids), ("blocks", s.blocks), ("supportTicks", s.support_ticks), ("assists", s.assists), ("handoffs", s.handoffs), ("goodHandoffs", s.good_handoffs), ("kept", s.kept), ("banks", s.banks)] {
            if n > 0 {
                v[k] = json!(n);
            }
        }
        Self::egg_stats_value(s, &mut v);
        v
    }
    /// endGame's RecordPayload, from the end's result (and its ratings: each team player's stats as the result has
    /// them), once the game is over
    pub(crate) fn record_payload(&mut self, result: &Value, rated: &[(u8, [i64; 4])], overtime: bool) {
        let winner = result["winner"].as_u64().unwrap_or(0) as u8;
        let mut p = json!({
            "mapId": self.map_def["id"], "mapName": self.map_def["name"], "mode": self.mode_name(), "isPrivate": self.is_private,
            "result": result, "winner": winner,
            "ratedQueue": self.rated_queue(),
            "trailed": self.rec.max_trail, "ticks": self.tick - self.next.game_start, "overtime": overtime,
            "timeline": self.st_detail(),
        });
        if self.custom_game() {
            p["custom"] = json!(true);
        }
        if let Some((id, buzzer)) = self.rec.last_cap {
            p["lastCap"] = json!({ "id": id, "buzzer": buzzer });
        }
        // (the groups with someone in this game: their past games list, groups.rs)
        if let Some(g) = self.group_codes() {
            p["groups"] = json!(g);
        }
        if let Some(f) = self.featured_fit() {
            p["featured"] = json!(f);
        }
        // (a scrim's result, once: scrims.rs)
        if let Some(m) = self.scrim_report() {
            p["teamMatch"] = m;
        }
        // (a custom game played through a saved list: its id, lists.rs)
        if let Some(l) = self.list_record() {
            p["list"] = json!(l);
        }
        if !self.is_private && !self.rec.quitters.is_empty() {
            p["quit"] = json!(self.rec.quitters);
        }
        if let Some(l) = self.leave_loss_list(winner) {
            p["leaveLoss"] = l;
        }
        // (a race everyone for themselves: places earn its XP, race.rs)
        if self.race_ffa() {
            p["ffa"] = json!(true);
        }
        let mut players = vec![];
        let test = self.custom.rate.is_some();
        // (spare balls are nobody, never saved: spares.rs)
        for q in self.players.iter().filter(|q| !q.spare) {
            let e = &q.ext;
            let stats = match rated.iter().find(|r| r.0 == q.id) {
                Some(r) if q.team != 0 => Self::stats_value(&e.stats, r.1),
                _ => Self::stats_plain(&e.stats),
            };
            let mut x = json!({ "id": q.id, "userId": e.user_id, "team": q.team, "stats": stats, "botTags": e.rec.bot_tags, "statsOff": e.rec.stats_off || test });
            if q.bot.is_none() {
                x["traffic"] = match &e.rec.traffic {
                    Some((gid, auto)) => json!({ "gid": gid, "nc": "", "auto": auto, "ip": e.rec.ip }),
                    None => json!({ "ip": e.rec.ip }),
                };
                if let Some(s) = self.sb_record_of(q.id) {
                    x["showboat"] = s;
                }
            }
            if e.helped {
                x["helped"] = json!(true);
            }
            if e.rec.save_attempt {
                x["saveAttempt"] = json!(true);
            }
            if q.bot.is_none() && e.user_id.is_some() {
                x["pet"] = json!(e.pet.as_deref().unwrap_or("none"));
            }
            players.push(x);
        }
        // (who left it for a ranked match: rankedmatch.rs)
        self.lr_left_rows(&mut players);
        p["players"] = Value::Array(players);
        // (a duel's forfeit: the leaver's row, duel.rs)
        if let Some(fo) = self.duel.ended.take() {
            self.duel_record(&mut p, &fo);
        }
        // (seatEnd: the ranked facts, ranked.rs)
        self.rk_record(&mut p);
        // (a ranked match's: people, substitutes, a forfeit; rankedmatch.rs)
        self.lr_record(&mut p);
        if self.rec.rematch {
            p["rematch"] = json!(true);
        }
        // (the game's chat lines for its kept replay, only when there are any: note_chat)
        if !self.rec.chat.is_empty() {
            p["chat"] = Value::Array(std::mem::take(&mut self.rec.chat));
        }
        // (a Party round isn't saved as a game, it only earns XP: room.ts endGame sends it xpOnly without its groups,
        // cup, teamMatch, list, quit and timeline; records.ts recordXpOnly)
        if self.is_private && self.party.live() && self.settings["party"].is_object() {
            if let Some(o) = p.as_object_mut() {
                for k in ["groups", "teamMatch", "list", "quit", "timeline", "chat"] {
                    o.shift_remove(k);
                }
            }
            p["xpOnly"] = json!(true);
        }
        self.rec.games += 1;
        let n = self.rec.games;
        self.rec.ends.push((n, result.clone()));
        if self.rec.ends.len() > 4 {
            self.rec.ends.remove(0);
        }
        if let Some(id) = &self.custom.exp {
            p["exp"] = json!(id);
        }
        self.rec.out = Some((n, p.to_string()));
    }
    pub fn record_answer(&mut self, n: u32, results: &Value) {
        let Some(result) = self.rec.ends.iter().find(|e| e.0 == n).map(|e| e.1.clone()) else { return };
        let Some(per) = results.as_object() else { return };
        let mut ids: Vec<(i64, &Value)> = per.iter().filter_map(|(k, v)| k.parse::<i64>().ok().filter(|i| *i >= 0).map(|i| (i, v))).collect();
        ids.sort_by_key(|x| x.0);
        // (everyone's ranked change, "+8, played 40%")
        let mut rates = vec![];
        for (id, m) in &ids {
            let r = &m["rated"];
            if r["counts"].as_bool() == Some(true) {
                if let (Some(b), Some(a)) = (r["before"].as_f64(), r["after"].as_f64()) {
                    let mut x = json!({ "id": id, "d": super::statemsg::jn(js_round(a) - js_round(b)) });
                    if !r["note"].is_null() {
                        x["n"] = r["note"].clone();
                    }
                    rates.push(x);
                }
            }
        }
        let rates = Value::Array(rates);
        let game = ids.iter().map(|x| &x.1["game"]).find(|g| !g.is_null() && g.as_f64() != Some(0.0) && g.as_bool() != Some(false) && g.as_str() != Some("")).cloned();
        let order: Vec<u8> = self.players.iter().map(|p| p.id).collect();
        for id in order {
            let Some(i) = self.idx(id) else { continue };
            if self.players[i].bot.is_some() {
                continue;
            }
            // (a held seat's socket is gone: sendTo sends nothing)
            let open = self.players[i].ext.dropped_at.is_none();
            let mine = per.get(&id.to_string()).filter(|m| !m.is_null());
            let Some(mine) = mine else {
                if let (Some(g), true) = (&game, open) {
                    let mut r = result.clone();
                    r["rates"] = rates.clone();
                    r["game"] = g.clone();
                    self.say_to(id, json!({ "t": "end", "result": r }));
                }
                continue;
            };
            let e = &mut self.players[i].ext;
            e.level = crate::worldcalls::level_for_xp(mine["xpTotal"].as_f64().unwrap_or(0.0));
            let pet = &mine["pet"];
            if let Some(key) = pet["key"].as_str() {
                let lv = pet["lv"].as_f64().unwrap_or(0.0);
                match e.rec.pet_lvs.iter_mut().find(|x| x.0 == key) {
                    Some(x) => x.1 = lv,
                    None => e.rec.pet_lvs.push((key.to_string(), lv)),
                }
                if let Some(h) = pet["happy"].as_bool() {
                    e.rec.pet_happy.retain(|k| k != key);
                    if h {
                        e.rec.pet_happy.push(key.to_string());
                    }
                }
            }
            if !open {
                continue;
            }
            let mut r = result.clone();
            for k in ["xp", "xpParts", "xpTotal", "levelBefore", "levelAfter", "newFlairs", "credits", "lowCount", "rated", "rested", "restReady", "season", "streak", "pet", "test"] {
                if let Some(v) = mine.get(k) {
                    r[k] = v.clone();
                }
            }
            if mine["drop"].as_bool() != Some(false) && !mine["drop"].is_null() {
                r["drop"] = mine["drop"].clone();
            }
            r["rates"] = rates.clone();
            match &game {
                Some(g) => r["game"] = g.clone(),
                None => {
                    r.as_object_mut().unwrap().shift_remove("game");
                }
            }
            self.say_to(id, json!({ "t": "end", "result": r }));
        }
    }
}

/// shared/leaveLossLive.ts LEAVE_LOSS_ON (TB_LEAVELOSS=1 or 0 in a test)
fn leave_loss_on() -> bool {
    !matches!(std::env::var("TB_LEAVELOSS").as_deref(), Ok("0"))
}

/// featured.ts FEATURED_WEEK by the UTC day (Sunday first): the featured mode's id, None that day
pub fn featured_day(now_ms: f64) -> Option<&'static str> {
    let day = ((now_ms / 86_400_000.0).floor() as i64 + 4).rem_euclid(7);
    [Some("sunday"), Some("classic"), Some("gravity"), Some("egg"), None, None, None][day as usize]
}

// ---------- showboats (shared/showboat.ts Showboats, server/showboatTrack.ts ShowboatTracker) ----------

/// showboat.ts SHOWBOAT (grace 0)
const SB_COUNTS: f64 = 3000.0;
const SB_ENEMY_RANGE: f64 = 6.0;
const SB_ENEMY_HOLD: f64 = 500.0;
const SB_CAP_NEAR: f64 = 3.0;
const SB_CAP_LEAVE: f64 = 3.5;
const SB_KEEP: f64 = 5000.0;
const SB_AFTER_CARRY: f64 = 1000.0;
/// showboat.ts WALK_MAX, showboatTrack.ts EVERY
const SB_WALK_MAX: f64 = 6.0;
const SB_EVERY: u32 = 2;

#[derive(Clone, Copy, Debug)]
struct Run {
    flag: i32,
    since: f64,
    enemy_at: f64,
}
#[derive(Clone, Copy, Debug)]
struct Ended {
    flag: i32,
    ms: f64,
    at: f64,
    lost_at: f64,
}
#[derive(Clone, Copy, Debug)]
struct Spot {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
}
/// one player's showboats this game (ms)
#[derive(Clone, Debug, Default)]
struct SbRec {
    longest: f64,
    caps: Vec<f64>,
    denies: Vec<f64>,
}

/// showboat.ts Showboats (runs and ended in Map order), with each team's cap spots and walk field for the map
#[derive(Default)]
pub struct Showboats {
    runs: Vec<(u8, Run)>,
    ended: Vec<(u8, Ended)>,
    spots_for: String,
    spots: Vec<(u8, Vec<Spot>, Vec<f32>)>,
}
impl Showboats {
    fn clear(&mut self) {
        self.runs.clear();
        self.ended.clear();
    }
    fn idle(&self) -> bool {
        self.runs.is_empty() && self.ended.is_empty()
    }
    fn run(&self, id: u8) -> Option<usize> {
        self.runs.iter().position(|r| r.0 == id)
    }
    fn set_ended(&mut self, id: u8, e: Ended) {
        match self.ended.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 = e,
            None => self.ended.push((id, e)),
        }
    }
    fn end(&mut self, id: u8, now: f64, carrying: bool) {
        let Some(k) = self.run(id) else { return };
        let r = self.runs.remove(k).1;
        let ms = now - r.since;
        if ms >= SB_COUNTS {
            self.set_ended(id, Ended { flag: r.flag, ms, at: now, lost_at: if carrying { 0.0 } else { now } });
        }
    }
    fn forget(&mut self, now: f64, carriers: &[(i32, u8)]) {
        let carrier_of = |f: i32| carriers.iter().find(|c| c.0 == f).map(|c| c.1);
        for (id, e) in self.ended.iter_mut() {
            if carrier_of(e.flag) != Some(*id) && e.lost_at == 0.0 {
                e.lost_at = now;
            }
        }
        self.ended.retain(|(_, e)| !(now - e.at > SB_KEEP || (e.lost_at != 0.0 && now - e.lost_at > SB_AFTER_CARRY)));
    }
    /// `id` just capped: how long they showboated first, once
    fn capped(&mut self, id: u8, now: f64) -> Option<f64> {
        let live = self.run(id).map_or(-1.0, |k| now - self.runs[k].1.since);
        self.runs.retain(|r| r.0 != id);
        let e = self.ended.iter().position(|x| x.0 == id).map(|k| self.ended.remove(k).1);
        if live >= 0.0 {
            return (live >= SB_COUNTS).then_some(live);
        }
        e.filter(|e| now - e.at <= SB_KEEP).map(|e| e.ms)
    }
    /// `flag` was returned or taken: whose showboat that ended and how long it ran, once
    fn lost(&mut self, flag: i32, now: f64) -> Option<(u8, f64)> {
        let ids: Vec<u8> = self.runs.iter().filter(|r| r.1.flag == flag).map(|r| r.0).collect();
        for id in ids {
            let k = self.run(id).unwrap();
            let ms = now - self.runs[k].1.since;
            self.runs.remove(k);
            if ms >= SB_COUNTS {
                return Some((id, ms));
            }
        }
        let ids: Vec<u8> = self.ended.iter().filter(|e| e.1.flag == flag).map(|e| e.0).collect();
        for id in ids {
            let k = self.ended.iter().position(|x| x.0 == id).unwrap();
            let e = self.ended.remove(k).1;
            if now - e.at <= SB_KEEP {
                return Some((id, e.ms));
            }
        }
        None
    }
}

/// map.ts isSolidChar, isDiagChar (a tile a ball can't roll through for the walk)
fn sb_open_char(c: Option<char>) -> bool {
    match c {
        None => false,
        Some(c) => !matches!(c, ' ' | '#' | '=' | '~' | '&' | '$' | '+' | '¦' | '£' | '¢' | '¥' | '¿' | '©' | '7' | '9' | '1' | '3'),
    }
}

/// showboat.ts walkField: an 8-way walk over open tiles from the cap spot's tiles, out to WALK_MAX (a Float32Array)
fn walk_field(grid: &[Vec<char>], w: i64, h: i64, spots: &[Spot]) -> Vec<f32> {
    let open = |x: i64, y: i64| x >= 0 && y >= 0 && x < w && y < h && sb_open_char(grid.get(y as usize).and_then(|r| r.get(x as usize)).copied());
    let mut d = vec![f32::INFINITY; (w * h) as usize];
    let mut q: Vec<i64> = vec![];
    for s in spots {
        let (ya, yb) = (s.y0.floor() as i64, s.y0.max(s.y1 - 1e-6).floor() as i64);
        let (xa, xb) = (s.x0.floor() as i64, s.x0.max(s.x1 - 1e-6).floor() as i64);
        for y in ya..=yb {
            for x in xa..=xb {
                if !open(x, y) {
                    continue;
                }
                d[(y * w + x) as usize] = 0.0;
                q.push(y * w + x);
            }
        }
    }
    let mut i = 0;
    while i < q.len() {
        let k = q[i];
        let (x, y) = (k % w, k / w);
        let dk = d[k as usize] as f64;
        for dy in -1..=1i64 {
            for dx in -1..=1i64 {
                if dx == 0 && dy == 0 {
                    continue;
                }
                let (nx, ny) = (x + dx, y + dy);
                if !open(nx, ny) || (dx != 0 && dy != 0 && (!open(x + dx, y) || !open(x, y + dy))) {
                    continue;
                }
                let nd = dk + if dx != 0 && dy != 0 { std::f64::consts::SQRT_2 } else { 1.0 };
                let nk = ny * w + nx;
                if nd < d[nk as usize] as f64 && nd <= SB_WALK_MAX {
                    d[nk as usize] = nd as f32;
                    q.push(nk);
                }
            }
        }
        i += 1;
    }
    d
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// showboatApplies: capture the flag or neutral flag, not gravity
    fn sb_applies(&self) -> bool {
        !self.map_def["gravity"].as_f64().map_or(false, |g| g > 0.0)
    }
    /// capSpots for a team: CTF its own flag's center; neutral flag every tile of the end zone it scores in
    fn cap_spots(&self, team: u8) -> Vec<Spot> {
        if self.nf {
            let goal = if self.score_in_own { team } else { 3 - team };
            return self.feats.iter().filter(|f| f.kind == FeatKind::Endzone && f.team == goal).map(|f| Spot { x0: f.x as f64, y0: f.y as f64, x1: f.x as f64 + 1.0, y1: f.y as f64 + 1.0 }).collect();
        }
        self.flags.iter().filter(|f| f.team == team).map(|f| Spot { x0: f.cx, y0: f.cy, x1: f.cx, y1: f.cy }).collect()
    }
    /// Showboats.walkTo: the rolling distance from (x, y) to the team's cap spot
    fn sb_walk_to(&mut self, team: u8, x: f64, y: f64) -> f64 {
        let key = format!("{}|{}|{}", self.map_def["id"], self.w, self.h);
        if self.rec.sb.spots_for != key {
            self.rec.sb.spots_for = key;
            self.rec.sb.spots.clear();
        }
        if !self.rec.sb.spots.iter().any(|s| s.0 == team) {
            let spots = self.cap_spots(team);
            let f = walk_field(&self.grid, self.w as i64, self.h as i64, &spots);
            self.rec.sb.spots.push((team, spots, f));
        }
        let (_, spots, f) = self.rec.sb.spots.iter().find(|s| s.0 == team).unwrap();
        let (tx, ty) = (x.floor() as i64, y.floor() as i64);
        let (w, h) = (self.w as i64, self.h as i64);
        if tx < 0 || ty < 0 || tx >= w || ty >= h {
            return f64::INFINITY;
        }
        let wv = f[(ty * w + tx) as usize] as f64;
        if !wv.is_finite() {
            return f64::INFINITY;
        }
        let mut straight = f64::INFINITY;
        for s in spots {
            straight = straight.min(js_hypot((s.x0 - x).max(0.0).max(x - s.x1), (s.y0 - y).max(0.0).max(y - s.y1)));
        }
        wv.max(straight)
    }
    /// ShowboatTracker.counts: a person carrying, and a person on the other team
    fn sb_counts(&self, id: u8) -> bool {
        let Some(p) = self.players.iter().find(|p| p.id == id) else { return false };
        if p.bot.is_some() || (p.team != 1 && p.team != 2) {
            return false;
        }
        self.players.iter().any(|o| o.bot.is_none() && (o.team == 1 || o.team == 2) && o.team != p.team)
    }
    fn sb_rec(&mut self, id: u8) -> &mut SbRec {
        if !self.rec.sb_recs.iter().any(|r| r.0 == id) {
            self.rec.sb_recs.push((id, SbRec::default()));
        }
        &mut self.rec.sb_recs.iter_mut().find(|r| r.0 == id).unwrap().1
    }
    /// ShowboatTracker.tick, each tick after the timers: every other tick, the clocks moved on; `live` the game counts
    pub(crate) fn sb_tick(&mut self) {
        // (never in a sandbox: showboatTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let tick = self.tick;
        if tick % SB_EVERY != 0 || (self.carrier.is_empty() && self.rec.sb.idle()) || !self.sb_applies() {
            return;
        }
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        let now = (tick as f64 * 1000.0) / 60.0;
        self.sb_update(now, live);
        if !live {
            return;
        }
        let views: Vec<(u8, f64)> = self.rec.sb.runs.iter().map(|r| (r.0, now - r.1.since)).collect();
        for (id, ms) in views {
            if ms < SB_COUNTS || !self.sb_counts(id) {
                continue;
            }
            let r = self.sb_rec(id);
            r.longest = r.longest.max(ms);
        }
    }
    /// Showboats.update with the room's balls on red and blue
    fn sb_update(&mut self, now: f64, live: bool) {
        let carriers = self.carrier.clone();
        if !live || !self.sb_applies() {
            let ids: Vec<u8> = self.rec.sb.runs.iter().map(|r| r.0).collect();
            for id in ids {
                self.rec.sb.end(id, now, false);
            }
            self.rec.sb.forget(now, &carriers);
            return;
        }
        let nf = self.nf;
        let team_of = |r: &Room, id: u8| r.players.iter().find(|p| p.id == id).map_or(0, |p| p.team);
        // (the balls: everyone on red or blue; alive ones with their place)
        let mut present: Vec<u8> = vec![];
        let mut ball: Vec<(u8, f64, f64)> = vec![];
        for p in &self.players {
            if p.team != 1 && p.team != 2 {
                continue;
            }
            present.push(p.id);
            if p.alive && p.h >= 0 {
                let b = self.sim.body(p.h);
                ball.push((p.id, b.px, b.py));
            }
        }
        let mut carrying: Vec<(u8, i32)> = vec![];
        for &(flag, id) in &carriers {
            match carrying.iter_mut().find(|c| c.0 == id) {
                Some(c) => c.1 = flag,
                None => carrying.push((id, flag)),
            }
        }
        let hidden = |id: u8| !present.contains(&id);
        let runs: Vec<(u8, Run)> = self.rec.sb.runs.clone();
        for (id, r) in runs {
            if carrying.iter().find(|c| c.0 == id).map(|c| c.1) != Some(r.flag) || (!ball.iter().any(|b| b.0 == id) && !hidden(id)) {
                self.rec.sb.end(id, now, false);
            }
        }
        for &(id, flag) in &carrying {
            if hidden(id) {
                continue;
            }
            let b = ball.iter().find(|b| b.0 == id).copied();
            let team = team_of(self, id);
            let ft: i64 = self.feats.get(flag as usize).map_or(-1, |f| f.team as i64);
            let own_out = !nf && self.feats.iter().enumerate().any(|(i, f)| f.kind == FeatKind::Flag && f.team == team && carriers.iter().any(|c| c.0 == i as i32));
            let fits = b.is_some() && (team == 1 || team == 2) && (if nf { ft == 0 } else { ft != 0 && ft != team as i64 }) && !own_out;
            if !fits {
                self.rec.sb.end(id, now, true);
                continue;
            }
            let (_, bx, by) = b.unwrap();
            let near = self.sb_walk_to(team, bx, by);
            let enemy = ball.iter().any(|o| { let ot = team_of(self, o.0); (ot == 1 || ot == 2) && ot != team && js_hypot(o.1 - bx, o.2 - by) <= SB_ENEMY_RANGE });
            let Some(k) = self.rec.sb.run(id) else {
                if near <= SB_CAP_NEAR && !enemy {
                    self.rec.sb.runs.push((id, Run { flag, since: now, enemy_at: 0.0 }));
                    self.rec.sb.ended.retain(|e| e.0 != id);
                }
                continue;
            };
            if near > SB_CAP_LEAVE {
                self.rec.sb.end(id, now, true);
                continue;
            }
            let r = &mut self.rec.sb.runs[k].1;
            if !enemy {
                r.enemy_at = 0.0;
            } else if r.enemy_at == 0.0 {
                r.enemy_at = now;
            } else if now - r.enemy_at >= SB_ENEMY_HOLD {
                self.rec.sb.end(id, now, true);
            }
        }
        self.rec.sb.forget(now, &carriers);
    }
    /// ShowboatTracker.capped: `k` just capped in a game that counts
    pub(crate) fn sb_capped(&mut self, k: usize) {
        // (never in a sandbox: showboatTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let id = self.players[k].id;
        let now = (self.tick as f64 * 1000.0) / 60.0;
        let Some(ms) = self.rec.sb.capped(id, now) else { return };
        if !self.sb_counts(id) {
            return;
        }
        let r = self.sb_rec(id);
        r.caps.push(ms);
        r.longest = r.longest.max(ms);
    }
    /// ShowboatTracker.popped: the carrier `k` of `flag` popped (by `by`): a deny when an enemy person ended a showboat
    pub(crate) fn sb_popped(&mut self, k: usize, flag: i32, by: Option<usize>) {
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        let now = (self.tick as f64 * 1000.0) / 60.0;
        let Some((lid, ms)) = self.rec.sb.lost(flag, now) else { return };
        let (cid, cteam) = (self.players[k].id, self.players[k].team);
        let Some(b) = by else { return };
        let (bid, bteam, bbot) = (self.players[b].id, self.players[b].team, self.players[b].bot.is_some());
        if !live || bbot || bteam == cteam || lid != cid || !self.sb_counts(cid) {
            return;
        }
        self.sb_rec(bid).denies.push(ms);
        let c = self.sb_rec(cid);
        c.longest = c.longest.max(ms);
    }
    /// recordOf: what goes home with the saved game, only when there's something
    fn sb_record_of(&self, id: u8) -> Option<Value> {
        let r = &self.rec.sb_recs.iter().find(|r| r.0 == id)?.1;
        if r.longest == 0.0 && r.caps.is_empty() && r.denies.is_empty() {
            return None;
        }
        Some(json!({ "longest": js_round(r.longest) as i64, "caps": r.caps.iter().map(|m| js_round(*m) as i64).collect::<Vec<_>>(), "denies": r.denies.iter().map(|m| js_round(*m) as i64).collect::<Vec<_>>() }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// room.ts endGame: a Party round's record is xpOnly (records.ts recordXpOnly: XP, never a saved game) without its
    /// groups, cup, teamMatch, list, quit and timeline; the same game with no party is a game's record
    #[test]
    fn party_round_is_xp_only() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 2 }]);
        let rec = |party: bool| -> Value {
            let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
            room.is_private = true;
            if party {
                room.settings["party"] = json!({ "rounds": 3 });
                room.party.round = 1;
            }
            room.step();
            room.end_game();
            let out = room.rec.out.clone().expect("a record").1;
            room.sim.free_world();
            serde_json::from_str(&out).unwrap()
        };
        let (game, round) = (rec(false), rec(true));
        assert!(game.get("xpOnly").is_none() && game.get("timeline").is_some(), "a game: saved as one, with its timeline");
        assert_eq!(round["xpOnly"], json!(true), "a Party round: XP only");
        for k in ["groups", "teamMatch", "list", "quit", "timeline"] {
            assert!(round.get(k).is_none(), "a Party round's record has no {k}");
        }
    }
    /// the game's chat goes to World with its record for the kept replay (World replaysAll.ts): typed and quick lines,
    /// all and team, team lines with the accounts that got them (a kid teammate never got a typed line, so is not in
    /// it), guests without an account; none of it when chat_on is off (every recording and test: the control)
    #[test]
    fn replay_chat_rides_the_record() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Kit", "team": 1 }, { "name": "Bo", "team": 2 }, { "name": "Gus", "team": 2 }]);
        let run = |on: bool| -> (Value, Vec<i64>) {
            let mut room = Room::from_map(&map, &base, &[1, 2, 3, 4]).expect("map engine");
            room.is_private = true;
            room.rec.chat_on = on;
            let ix = |room: &Room, n: &str| room.players.iter().position(|p| p.name == n).unwrap();
            for (n, u) in [("Ann", Some(11i64)), ("Kit", Some(12)), ("Bo", Some(13)), ("Gus", None)] {
                let k = ix(&room, n);
                room.players[k].ext.user_id = u;
            }
            let (ann, kit, bo, gus) = (ix(&room, "Ann"), ix(&room, "Kit"), ix(&room, "Bo"), ix(&room, "Gus"));
            room.players[kit].ext.kid = true;
            room.step();
            // (who should be in the red line's audience: Ann's team as the room has it, less the kid)
            let t = room.players[ann].team;
            let want: Vec<i64> = room.players.iter().filter(|p| p.team == t && !p.ext.kid).filter_map(|p| p.ext.user_id).collect();
            room.chat(ann, &json!({ "t": "chat", "text": "red plan", "toTeam": true }));
            room.chat(bo, &json!({ "t": "chat", "text": "hello all", "toTeam": false }));
            room.chat(gus, &json!({ "t": "chat", "text": "guest here", "toTeam": false }));
            room.chat(kit, &json!({ "t": "chat", "text": "kid typed", "toTeam": false }));
            room.quick(kit, &json!({ "t": "quick", "id": "gg" }));
            room.chat(ann, &json!({ "t": "chat", "text": "/w Bo psst" }));
            room.step();
            room.end_game();
            let rec: Value = serde_json::from_str(&room.rec.out.take().expect("a record").1).unwrap();
            room.sim.free_world();
            (rec, want)
        };
        let (off, _) = run(false);
        assert!(off.get("chat").is_none(), "off: the record has no chat (the control)");
        let (rec, want) = run(true);
        assert!(want.contains(&11) && !want.contains(&12), "the red side as the room has it: {want:?}");
        let lines = rec["chat"].as_array().expect("on: the record carries the chat");
        let texts: Vec<&str> = lines.iter().map(|l| l["x"].as_str().unwrap()).collect();
        assert!(texts.contains(&"red plan") && texts.contains(&"hello all") && texts.contains(&"guest here"), "{texts:?}");
        assert!(!texts.contains(&"kid typed"), "an under-13 player can't type, so nothing is kept: {texts:?}");
        assert!(!texts.iter().any(|t| t.contains("psst")), "a whisper is never kept: {texts:?}");
        let team = lines.iter().find(|l| l["x"] == "red plan").unwrap();
        assert_eq!(team["s"], json!(1));
        assert_eq!(team["u"], json!(11));
        assert_eq!(team["to"], json!(want), "the team line's audience: who got it live (not the kid, who gets no typed lines)");
        let all = lines.iter().find(|l| l["x"] == "hello all").unwrap();
        assert_eq!(all["s"], json!(0));
        assert!(all.get("to").is_none());
        assert_eq!(lines.iter().find(|l| l["x"] == "guest here").unwrap()["u"], Value::Null, "a guest has no account");
        let gg = lines.iter().find(|l| l["q"] == "gg").expect("the kid's quick chat, as live");
        assert_eq!(gg["u"], json!(12));
    }
    #[test]
    fn end_answer_passes_low_count() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        room.is_private = true;
        room.step();
        room.end_game();
        let n = room.rec.ends.last().expect("an end kept for the answer").0;
        let id = room.players[0].id;
        room.out.clear();
        room.record_answer(n, &json!({ id.to_string(): { "credits": 7, "lowCount": 1, "xp": 20, "test": true } }));
        let end: Value = room.out.iter().filter(|o| o.0 == Some(id)).map(|o| serde_json::from_str::<Value>(&o.1).unwrap()).find(|m| m["t"] == "end").expect("an end to the player");
        room.sim.free_world();
        assert_eq!(end["result"]["lowCount"], json!(1), "the bonus line's TagCoins reach the end screen");
        assert_eq!(end["result"]["credits"], json!(7));
        assert_eq!(end["result"]["test"], json!(true));
    }
    /// the leave status goes again when the game ends (UPDATE-ENDSCREEN follow-up): the tick after end_game each person
    /// gets `rated` without `leave`, so the page drops a "leaving costs" kept from the game between games
    #[test]
    fn game_end_resends_the_leave_status() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        for _ in 0..3 {
            room.step();
        }
        room.end_game();
        room.out.clear();
        room.step();
        let rated: Vec<Value> = room.out.iter().map(|o| serde_json::from_str::<Value>(&o.1).unwrap()).filter(|m| m["t"] == "rated").collect();
        room.sim.free_world();
        assert_eq!(rated.len(), 2, "each person told at the end, not only on the next whole second");
        assert!(rated.iter().all(|m| m.get("leave").is_none()), "no leave cost once the game is over");
    }
    #[test]
    fn featured_days() {
        assert_eq!(featured_day(1_794_830_400_000.0), Some("classic"));
        assert_eq!(featured_day(1_794_830_400_000.0 + 86_400_000.0), Some("gravity"));
        assert_eq!(featured_day(1_794_830_400_000.0 - 86_400_000.0), Some("sunday"));
        assert_eq!(featured_day(1_794_830_400_000.0 + 3.0 * 86_400_000.0), None);
    }
    #[test]
    fn walk() {
        // a cap spot in a corridor: 1 a tile along it, round a wall it's farther than the straight line
        let grid: Vec<Vec<char>> = ["#######", "#.....#", "####..#", "#.....#", "#######"].iter().map(|r| r.chars().collect()).collect();
        let f = walk_field(&grid, 7, 5, &[Spot { x0: 1.5, y0: 1.5, x1: 1.5, y1: 1.5 }]);
        assert_eq!(f[7 + 1], 0.0);
        assert_eq!(f[7 + 3], 2.0);
        assert!(f[3 * 7 + 1].is_infinite() || f[3 * 7 + 1] > 4.0);
        // (no corner cutting past a wall: straight down; a diagonal where both side tiles are open, kept as an f32)
        assert_eq!(f[2 * 7 + 4], 4.0);
        assert_eq!(f[2 * 7 + 5], (3.0 + std::f64::consts::SQRT_2) as f32);
    }
    #[test]
    fn rounds() {
        // (Math.round on a rating: halves up, negatives too)
        assert_eq!(js_round(1500.5), 1501.0);
        assert_eq!(js_round(-0.5), 0.0);
        assert_eq!(js_round(-1.5), -1.0);
        assert_eq!(js_round(2.4), 2.0);
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/records.rs"] pub(crate) mod test_set;
