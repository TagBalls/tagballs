use super::*;
use serde_json::{json, Value};

/// the seat held for a substitute after an idle player's move
pub const SUB_HOLD_TICKS: u32 = 30 * 60;
/// the forfeit vote opens this far into the game
pub const FORFEIT_FROM_TICKS: u32 = 3 * 60 * 60;
/// a team this long a person short (no substitute) may forfeit at once
pub const SHORT_TICKS: u32 = 60 * 60;

/// the match World formed (its seat's `ranked`) and what the room keeps of it
#[derive(Debug, Clone, Default)]
pub struct RankedMatch {
    /// World's match id (ranked_matches.id)
    pub id: String,
    /// bot seats per side (red, blue)
    pub bots: [usize; 2],
    /// the people World formed the match with (user, team): anyone later on the roster is a substitute
    pub first: Vec<(i64, u8)>,
    /// World's last roster (user, team)
    pub roster: Vec<(i64, u8)>,
    /// seats held for a substitute: the idle player, their team, until (tick)
    pub holds: Vec<(i64, u8, u32)>,
    /// the idle players World was asked to replace (once each)
    pub asked: Vec<i64>,
    /// the substitutes: who, for whom (None: a bot's seat), team, ticks into the game
    pub subs: Vec<(i64, Option<i64>, u8, u32)>,
    /// `ranked-sub` bodies waiting for net.rs
    pub asks: Vec<Value>,
    /// since when each team has been a person short (tick)
    pub short: [Option<u32>; 2],
    /// the team that forfeited this game
    pub forfeit: Option<u8>,
    /// the ranked game World formed it for ("duel", "egg"; empty: Capture)
    pub game: String,
    pub plain_ot: bool,
}

fn roster_of(seat: &Value) -> Vec<(i64, u8)> {
    let mut out: Vec<(i64, u8)> = vec![];
    for (k, s) in seat["sides"].as_array().cloned().unwrap_or_default().iter().enumerate().take(2) {
        for m in s["members"].as_array().cloned().unwrap_or_default() {
            if let Some(id) = m["id"].as_i64() {
                if !out.iter().any(|x| x.0 == id) {
                    out.push((id, k as u8 + 1));
                }
            }
        }
    }
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a ranked match's room (World's line)
    pub(crate) fn lr_on(&self) -> bool {
        self.custom.m.ranked.is_some()
    }
    pub(crate) fn lr_live(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// the scrim's first seat: a ranked match when it carries `ranked`; its bot seats turn bots on (the scrim's are off)
    pub(crate) fn lr_start(&mut self, seat: &Value, settings: &mut Value) {
        let r = &seat["ranked"];
        if !r.is_object() {
            return;
        }
        let b = |k: usize| r["bots"][k].as_u64().unwrap_or(0).min(4) as usize;
        let bots = [b(0), b(1)];
        let roster = roster_of(seat);
        let game = r["game"].as_str().filter(|g| matches!(*g, "duel" | "egg")).unwrap_or("").to_string();
        // (ranked-ot: only the exact value "plain"; anything else is today's overtime)
        let plain_ot = r["ot"].as_str() == Some("plain");
        self.custom.m.ranked = Some(RankedMatch { id: r["match"].as_str().unwrap_or("").chars().take(64).collect(), bots, first: roster.clone(), roster, game, plain_ot, ..Default::default() });
        settings["bots"] = json!(bots[0] + bots[1] > 0);
        if let Some(m) = r["mercy"].as_f64().filter(|m| m.is_finite() && *m >= 0.0 && m.fract() == 0.0) {
            settings["mercy"] = json!(m.min(10.0) as u64);
        }
    }
    /// an overtime rule ("otJuke", "otRespawn") as this game plays it: off in a ranked match whose seat said
    /// `ot: "plain"` (ranked-ot), else the room's rules (rules.rs: on unless a custom game's host turned it off)
    pub(crate) fn ot_rule(&self, key: &str) -> bool {
        !self.custom.m.ranked.as_ref().is_some_and(|m| m.plain_ot) && rules::on(&self.settings["rules"], key)
    }
    /// each fresh roster (scrim_update)
    pub(crate) fn lr_roster(&mut self, seat: &Value) {
        if let Some(m) = self.custom.m.ranked.as_mut() {
            m.roster = roster_of(seat);
        }
    }
    /// people a side seats: its roster (a substitute replaces someone; a person for a bot's seat adds one), within the
    /// room's team size
    pub(crate) fn lr_people_cap(&self, team: u8) -> Option<usize> {
        let m = self.custom.m.ranked.as_ref()?;
        Some(m.roster.iter().filter(|r| r.1 == team).count().min(self.team_size))
    }
    /// seated on their side: someone who wasn't in the formed match is a substitute, for the one on their side no longer
    /// on the roster (else a bot's seat); that seat's hold ends
    pub(crate) fn lr_joined(&mut self, user: Option<i64>, team: u8) {
        let at = if self.lr_live() { self.tick - self.next.game_start } else { 0 };
        let Some(m) = self.custom.m.ranked.as_mut() else { return };
        let Some(u) = user.filter(|_| team != 0) else { return };
        if m.first.iter().any(|f| f.0 == u) || m.subs.iter().any(|s| s.0 == u) {
            return;
        }
        let gone = m.first.iter().map(|f| (f.0, f.1)).chain(m.subs.iter().map(|s| (s.0, s.2))).find(|&(x, t)| t == team && !m.roster.iter().any(|r| r.0 == x) && !m.subs.iter().any(|s| s.1 == Some(x)));
        let whom = gone.map(|g| g.0);
        m.subs.push((u, whom, team, at));
        match whom {
            Some(w) => m.holds.retain(|h| h.0 != w),
            None => m.holds.retain(|h| h.1 != team),
        }
    }
    /// scrim_refuses' part: an idle player's seat is held for their substitute
    pub(crate) fn lr_refuses(&self, user: Option<i64>, team: u8) -> Option<String> {
        let m = self.custom.m.ranked.as_ref()?;
        let u = user?;
        m.holds.iter().any(|h| h.0 == u && h.1 == team && self.tick < h.2).then(|| "Your seat is held for a substitute.".into())
    }
    /// the AFK move took an idle player off their team: World is asked for a substitute (once each), the seat held
    pub(crate) fn lr_idle_moved(&mut self, user: Option<i64>, team: u8) {
        let (live, tick) = (self.lr_live(), self.tick);
        let code = self.custom.code.clone().unwrap_or_default();
        let Some(m) = self.custom.m.ranked.as_mut() else { return };
        let Some(u) = user.filter(|_| live && team != 0) else { return };
        if m.asked.contains(&u) {
            return;
        }
        m.asked.push(u);
        m.asks.push(json!({ "code": code, "user": u }));
        m.holds.retain(|h| h.0 != u);
        m.holds.push((u, team, tick + SUB_HOLD_TICKS));
    }
    /// once a second: holds run out, how long each side has been a person short, and a side over its size (a bot that
    /// was carrying when its seat's person came) balanced again
    pub(crate) fn lr_tick(&mut self) {
        if !self.lr_on() {
            return;
        }
        let (t, live) = (self.tick, self.lr_live());
        let people = [self.team_count(1, false), self.team_count(2, false)];
        let over = (1..=2).any(|k| self.team_count(k, true) > self.team_size);
        let m = self.custom.m.ranked.as_mut().unwrap();
        m.holds.retain(|h| t < h.2);
        for k in 0..2 {
            let want = m.roster.iter().filter(|r| r.1 == k as u8 + 1).count();
            m.short[k] = if live && people[k] < want { m.short[k].or(Some(t)) } else { None };
        }
        if over && self.private_bots {
            self.balance_bots();
        }
    }
    /// the team that may forfeit now (ranked.rs concede_open in a ranked match): a vote going is its team's; else the
    /// voter's own, or (for the state) the team behind, then a team a person short
    pub(crate) fn lr_forfeit_team(&self, votes: &[u8], voter: Option<u8>) -> Option<u8> {
        let m = self.custom.m.ranked.as_ref()?;
        if self.phase != PHASE_PLAYING {
            return None;
        }
        let t = self.tick;
        let open = |k: u8| t - self.next.game_start >= FORFEIT_FROM_TICKS || m.short[k as usize - 1].map_or(false, |s| t - s >= SHORT_TICKS);
        if let Some(v) = votes.first().and_then(|&id| self.idx(id)).map(|i| self.players[i].team).filter(|&k| k == 1 || k == 2) {
            return open(v).then_some(v);
        }
        if let Some(k) = voter {
            return (k == 1 || k == 2).then_some(k).filter(|&k| open(k));
        }
        let (r, b) = (self.score[0], self.score[1]);
        let behind = if r < b { Some(1) } else if b < r { Some(2) } else { None };
        behind.filter(|&k| open(k)).or_else(|| (1..=2).find(|&k| m.short[k as usize - 1].map_or(false, |s| t - s >= SHORT_TICKS)))
    }
    /// A Duel (the seat's `ranked.game`) with a side that has had nobody on it for SHORT_TICKS of play: that side forfeits
    /// and the game ends, the other side the winner (concede_check calls it first, once a second). True when it ended.
    pub(crate) fn lr_empty_forfeit(&mut self) -> bool {
        let Some(m) = self.custom.m.ranked.as_ref() else { return false };
        if m.game != "duel" || !self.lr_live() {
            return false;
        }
        let t = self.tick;
        let gone = (1..=2u8).find(|&k| self.team_count(k, false) == 0 && m.short[k as usize - 1].map_or(false, |s| t - s >= SHORT_TICKS));
        let Some(team) = gone else { return false };
        self.lr_forfeited(team);
        self.system(&format!("{} left. {} wins.", if team == 1 { "Red" } else { "Blue" }, if team == 1 { "Blue" } else { "Red" }), None);
        self.end_game();
        true
    }
    /// the vote passed: that team forfeits (end_game's winner is the other team)
    pub(crate) fn lr_forfeited(&mut self, team: u8) {
        if let Some(m) = self.custom.m.ranked.as_mut() {
            m.forfeit = Some(team);
        }
    }
    /// end_game's part: a forfeit's winner
    pub(crate) fn lr_end(&self, r: &mut Value) {
        if let Some(t) = self.custom.m.ranked.as_ref().and_then(|m| m.forfeit) {
            r["winner"] = json!(3 - t);
            r["forfeited"] = json!(t);
        }
    }
    /// resetGame's part
    pub(crate) fn lr_reset(&mut self) {
        if let Some(m) = self.custom.m.ranked.as_mut() {
            m.forfeit = None;
            m.short = [None, None];
            m.holds.clear();
        }
    }
    /// the record's `rankedMatch`: World's match, the room, the people on each side at the end (never a bot), the
    /// substitutes (for whom, null for a bot's seat; seconds into the game) and a forfeit
    pub(crate) fn lr_record(&self, p: &mut Value) {
        let Some(m) = self.custom.m.ranked.as_ref() else { return };
        let people: Vec<Value> = self.players.iter().filter(|q| q.bot.is_none() && !q.spare && q.team != 0 && q.ext.user_id.is_some()).map(|q| json!({ "userId": q.ext.user_id, "team": q.team })).collect();
        let subs: Vec<Value> = m.subs.iter().map(|s| json!({ "userId": s.0, "for": s.1, "team": s.2, "at": s.3 / 60 })).collect();
        let mut v = json!({ "id": m.id, "room": self.custom.code.clone().unwrap_or_default(), "people": people, "subs": subs });
        if let Some(t) = m.forfeit {
            v["forfeit"] = json!(t);
        }
        p["rankedMatch"] = v;
    }

    // ---------- the casual game left for a ranked match ----------
    /// a person leaving this game for a ranked match (their page's `leave` said so) while it is played: their row as it
    /// is now, for the record (stats and XP for the time played); none in a ranked match's own room
    pub(crate) fn lr_left_for_ranked(&mut self, i: usize) {
        let p = &self.players[i];
        if !p.ext.rec.for_ranked || p.bot.is_some() || p.spare || p.team == 0 || p.ext.user_id.is_none() || !self.lr_live() || self.lr_on() {
            return;
        }
        let e = &p.ext;
        let row = json!({ "id": p.id, "userId": e.user_id, "team": p.team, "stats": Self::stats_plain(&e.stats), "botTags": e.rec.bot_tags, "statsOff": e.rec.stats_off, "leftFor": "ranked" });
        let u = e.user_id.unwrap();
        self.rec.ranked_left.retain(|r| r.0 != u);
        self.rec.ranked_left.push((u, row));
    }
    /// record_payload's part: those rows, but for anyone back on a team by the end
    pub(crate) fn lr_left_rows(&self, players: &mut Vec<Value>) {
        for (u, row) in &self.rec.ranked_left {
            if self.players.iter().any(|q| q.bot.is_none() && q.ext.user_id == Some(*u) && q.team != 0) {
                continue;
            }
            players.push(row.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    const CODE: &str = "rk4test";
    /// World's scrim seat for a ranked match (rankedLine.ts seat): Red and Blue by these users, `bots` per side
    fn seat(red: &[i64], blue: &[i64], bots: usize) -> Value {
        let side = |ids: &[i64], tag: &str| json!({ "team": 0, "tag": tag, "name": tag, "color": "#000", "members": ids.iter().map(|id| json!({ "id": id, "starter": true, "captain": false })).collect::<Vec<_>>() });
        json!({ "id": 0, "over": false, "size": red.len(), "deadline": 0, "sides": [side(red, "Red"), side(blue, "Blue")], "settings": { "timeLimitMin": 8, "capLimit": 3, "teamSize": red.len() + bots }, "ranked": { "match": "rm-1", "bots": [bots, bots] } })
    }
    /// a private room on a flat map, empty
    fn fresh() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([]);
        base["isPrivate"] = json!(true);
        let mut room = Room::from_map(&map, &base, &[]).expect("map engine");
        room.is_private = true;
        room.custom.code = Some(CODE.into());
        room
    }
    /// a person joining as net.rs does: World's seat answer first, then the join on the team it gives
    fn join(room: &mut Room, s: &Value, user: i64) -> u8 {
        let team = room.scrim_seat(Some(s.clone()), Some(user)).unwrap_or(0);
        let id = room.add_player_keyed(&format!("P{user}"), None, Some(team), Some(format!("u:{user}"))).unwrap();
        let i = room.idx(id).unwrap();
        room.players[i].ext.user_id = Some(user);
        id
    }
    fn live(room: &mut Room) {
        room.phase = PHASE_PLAYING;
        room.next.game_start = room.tick;
        room.phase_ends = room.tick + 8 * 3600;
    }
    fn seconds(room: &mut Room, n: u32) {
        for _ in 0..n {
            room.tick += 60;
            room.lr_tick();
            room.concede_check();
        }
    }
    fn team_of(room: &Room, user: i64) -> u8 {
        room.players.iter().find(|p| p.ext.user_id == Some(user)).map_or(255, |p| p.team)
    }
    fn bots_on(room: &Room, team: u8) -> usize {
        room.players.iter().filter(|p| p.bot.is_some() && p.team == team).count()
    }

    /// a scrim without `ranked` is no ranked match (nothing here changes for it); a ranked one is, rules fixed: the
    /// first joiner, an admin, nobody changes them; the state says ranked
    #[test]
    fn ranked_flag_and_fixed_rules() {
        let mut plain = fresh();
        let mut s = seat(&[1, 2], &[3, 4], 0);
        s.as_object_mut().unwrap().remove("ranked");
        join(&mut plain, &s, 1);
        assert!(plain.is_scrim() && !plain.lr_on());
        assert!(plain.state_json().get("ranked").is_none());
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 0);
        let a = join(&mut room, &s, 1);
        assert!(room.lr_on());
        assert_eq!(room.state_json()["ranked"], json!(true));
        let time = room.settings["timeLimitMin"].clone();
        let i = room.idx(a).unwrap();
        room.on_message(a, &json!({ "t": "settings", "settings": { "timeLimitMin": 20 } }));
        room.players[i].ext.admin = true;
        room.on_message(a, &json!({ "t": "settings", "settings": { "timeLimitMin": 20 } }));
        assert_eq!(room.settings["timeLimitMin"], time, "nobody changes a ranked game's rules");
    }

    /// a Duel: a side with nobody for 60 s of play forfeits (the record says so: World's guard backs the winner at 0-0);
    /// 59 s is not enough, someone back in time resets it; a Capture 1 v 1 (no `game`) is unchanged: never ended so
    #[test]
    fn duel_empty_side_forfeits() {
        for game in [Some("duel"), None, Some("egg")] {
            let mut room = fresh();
            let mut s = seat(&[1], &[2], 0);
            if let Some(g) = game {
                s["ranked"]["game"] = json!(g);
            }
            join(&mut room, &s, 1);
            join(&mut room, &s, 2);
            live(&mut room);
            assert_eq!(room.custom.m.ranked.as_ref().unwrap().game, game.unwrap_or(""));
            let i = room.players.iter().position(|p| p.ext.user_id == Some(2)).unwrap();
            room.set_team_why(i, 0, true, Some("away"));
            seconds(&mut room, 30);
            // (back within the minute: no forfeit, the count starts again)
            let i = room.players.iter().position(|p| p.ext.user_id == Some(2)).unwrap();
            room.set_team_why(i, 2, false, None);
            seconds(&mut room, 2);
            assert_eq!(room.phase, PHASE_PLAYING);
            let i = room.players.iter().position(|p| p.ext.user_id == Some(2)).unwrap();
            room.set_team_why(i, 0, true, Some("away"));
            seconds(&mut room, 60);
            assert_eq!(room.phase, PHASE_PLAYING, "59 s or so: still playing");
            seconds(&mut room, 2);
            if game == Some("duel") {
                assert_eq!(room.phase, PHASE_ENDED, "a duel side empty a minute forfeits");
                assert_eq!(room.custom.m.ranked.as_ref().unwrap().forfeit, Some(2));
                let mut p = json!({});
                room.lr_record(&mut p);
                assert_eq!(p["rankedMatch"]["forfeit"], json!(2));
            } else {
                assert_eq!(room.phase, PHASE_PLAYING, "Capture and Eggball: no forfeit by an empty side");
                assert!(room.custom.m.ranked.as_ref().unwrap().forfeit.is_none());
            }
        }
        // (an unknown game name is Capture's)
        let mut room = fresh();
        let mut s = seat(&[1], &[2], 0);
        s["ranked"]["game"] = json!("gravity");
        join(&mut room, &s, 1);
        assert_eq!(room.custom.m.ranked.as_ref().unwrap().game, "");
    }

    /// idle in a ranked game: moved to watch (a 1 v 1 too: never spared), World asked once, the seat held 30 s (the idle
    /// player can't take it back meanwhile), the substitute seated on that team mid-game, listed as for them
    #[test]
    fn idle_to_spectate_and_hand_over() {
        let mut room = fresh();
        let s = seat(&[1], &[2], 0);
        join(&mut room, &s, 1);
        join(&mut room, &s, 2);
        live(&mut room);
        for _ in 0..idle::AFK.moved + 1 {
            room.tick += 60;
            let i = room.players.iter().position(|p| p.ext.user_id == Some(2)).unwrap();
            room.players[i].ext.last_active = room.tick;
            room.afk_move(&idle::AFK);
        }
        assert_eq!(team_of(&room, 1), 0, "idle player moved to watch");
        let m = room.custom.m.ranked.clone().unwrap();
        assert_eq!(m.asks, vec![json!({ "code": CODE, "user": 1 })]);
        assert_eq!(m.holds.len(), 1);
        // (asked once: more idle seconds ask nothing more)
        room.tick += 60;
        room.afk_move(&idle::AFK);
        assert_eq!(room.custom.m.ranked.as_ref().unwrap().asked, vec![1]);
        let i = room.players.iter().position(|p| p.ext.user_id == Some(1)).unwrap();
        let id = room.players[i].id;
        room.tick += 6 * 60;
        room.set_team_why(i, 1, false, None);
        assert_eq!(team_of(&room, 1), 0, "held for the substitute");
        // (World's takeSub: user 5 on the roster in 1's place; their join moves nobody else and seats them on Red)
        let s2 = seat(&[5], &[2], 0);
        let sid = join(&mut room, &s2, 5);
        assert_eq!(team_of(&room, 5), 1);
        let m = room.custom.m.ranked.clone().unwrap();
        assert_eq!(m.subs, vec![(5, Some(1), 1, room.tick - room.next.game_start)]);
        assert!(m.holds.is_empty());
        // (1 is off the roster now: refused)
        let i = room.idx(id).unwrap();
        room.set_team_why(i, 1, false, None);
        assert_eq!(team_of(&room, 1), 0);
        let _ = sid;
    }

    /// no substitute within 30 s: the hold ends and the idle player may sit down again
    #[test]
    fn hold_runs_out() {
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 0);
        for u in 1..=4 {
            join(&mut room, &s, u);
        }
        live(&mut room);
        room.lr_idle_moved(Some(1), 1);
        let i = room.players.iter().position(|p| p.ext.user_id == Some(1)).unwrap();
        room.set_team_why(i, 0, true, Some("away"));
        seconds(&mut room, 31);
        let i = room.players.iter().position(|p| p.ext.user_id == Some(1)).unwrap();
        room.set_team_why(i, 1, false, None);
        assert_eq!(team_of(&room, 1), 1);
    }

    /// 2 v 2 with a bot seat each (3 v 3): bots fill to 3 a side; a person World seats in a bot's seat takes it, the bot
    /// goes only once it carries no flag, each side keeps 3; bots never in the result
    #[test]
    fn bot_swap_keeps_sides_and_never_mid_carry() {
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 1);
        for u in 1..=4 {
            join(&mut room, &s, u);
        }
        assert!(room.private_bots && room.team_size == 3);
        assert_eq!((bots_on(&room, 1), bots_on(&room, 2)), (1, 1));
        live(&mut room);
        // (red's bot carries a flag when red's person comes; blue's doesn't)
        let rb = room.players.iter().position(|p| p.bot.is_some() && p.team == 1).unwrap();
        room.players[rb].carrying = 2;
        let s2 = seat(&[1, 2, 7], &[3, 4, 8], 1);
        join(&mut room, &s2, 7);
        join(&mut room, &s2, 8);
        assert_eq!((team_of(&room, 7), team_of(&room, 8)), (1, 2));
        assert_eq!(bots_on(&room, 1), 1, "never while it carries");
        assert_eq!(bots_on(&room, 2), 0);
        seconds(&mut room, 2);
        assert_eq!(bots_on(&room, 1), 1);
        let rb = room.players.iter().position(|p| p.bot.is_some() && p.team == 1).unwrap();
        room.players[rb].carrying = -1;
        seconds(&mut room, 1);
        assert_eq!((bots_on(&room, 1), bots_on(&room, 2)), (0, 0));
        assert_eq!((room.team_count(1, true), room.team_count(2, true)), (3, 3));
        let m = room.custom.m.ranked.clone().unwrap();
        assert_eq!(m.subs.iter().map(|s| (s.0, s.1, s.2)).collect::<Vec<_>>(), vec![(7, None, 1), (8, None, 2)]);
        let mut p = json!({});
        room.lr_record(&mut p);
        let people = p["rankedMatch"]["people"].as_array().unwrap();
        assert_eq!(people.len(), 6);
        assert!(people.iter().all(|x| x["userId"].is_i64()));
        assert_eq!(p["rankedMatch"]["subs"][0], json!({ "userId": 7, "for": null, "team": 1, "at": 0 }));
    }

    /// (ranked-score) a 3 v 3 with one bot seat a side plays 4 v 4: World's seat names team size 4, a bot each side; a
    /// person World seats on a side takes its bot's seat; the score while it is played is in the room's info
    #[test]
    fn three_v_three_plays_four_v_four_and_reports_the_score() {
        let mut room = fresh();
        let s = seat(&[1, 2, 3], &[4, 5, 6], 1);
        for u in 1..=6 {
            join(&mut room, &s, u);
        }
        assert!(room.private_bots && room.team_size == 4);
        assert_eq!((bots_on(&room, 1), bots_on(&room, 2)), (1, 1));
        assert_eq!((room.team_count(1, true), room.team_count(2, true)), (4, 4));
        let info = |r: &Room| crate::session::room_info("r", r, "local", None);
        assert!(info(&room).get("rankedScore").is_none(), "none before the game");
        live(&mut room);
        room.score = [2, 1];
        assert_eq!(info(&room)["rankedScore"], json!([2, 1]));
        for p in room.players.iter_mut().filter(|p| p.bot.is_some()) {
            p.carrying = -1;
        }
        let s2 = seat(&[1, 2, 3], &[4, 5, 6, 7], 1);
        join(&mut room, &s2, 7);
        seconds(&mut room, 1);
        assert_eq!((team_of(&room, 7), bots_on(&room, 1), bots_on(&room, 2)), (2, 1, 0));
        assert_eq!((room.team_count(1, true), room.team_count(2, true)), (4, 4));
        // (a plain scrim: no score in its info)
        let mut plain = fresh();
        let mut p = seat(&[1, 2], &[3, 4], 0);
        p.as_object_mut().unwrap().remove("ranked");
        join(&mut plain, &p, 1);
        live(&mut plain);
        assert!(info(&plain).get("rankedScore").is_none());
    }

    /// an idle player in a game with bot seats: a bot holds the seat, the substitute takes it from the bot
    #[test]
    fn bot_holds_an_idle_seat() {
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 1);
        for u in 1..=4 {
            join(&mut room, &s, u);
        }
        live(&mut room);
        let i = room.players.iter().position(|p| p.ext.user_id == Some(1)).unwrap();
        room.set_team_why(i, 0, true, Some("away"));
        room.lr_idle_moved(Some(1), 1);
        assert_eq!(bots_on(&room, 1), 2);
        join(&mut room, &seat(&[9, 2], &[3, 4], 1), 9);
        assert_eq!(team_of(&room, 9), 1);
        assert_eq!(bots_on(&room, 1), 1);
        assert_eq!(room.team_count(1, true), 3);
    }

    /// forfeit: not before minute 3; then everyone on the team agrees and the other team wins, whatever the score; at
    /// once for a team a person short 60 s
    #[test]
    fn forfeit_rules() {
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 0);
        let ids: Vec<u8> = (1..=4).map(|u| join(&mut room, &s, u)).collect();
        live(&mut room);
        room.score = [2, 0];
        let vote = |room: &mut Room, id: u8| { let i = room.idx(id).unwrap(); room.on_message(room.players[i].id, &json!({ "t": "concede", "on": true })); };
        vote(&mut room, ids[0]);
        vote(&mut room, ids[1]);
        assert_eq!(room.phase, PHASE_PLAYING, "not before minute 3");
        seconds(&mut room, 3 * 60);
        assert_eq!(room.concede_state().map(|c| c["team"].clone()), Some(json!(2)), "the team behind is offered it");
        // (the team ahead may forfeit too: one vote is not all)
        vote(&mut room, ids[0]);
        assert_eq!(room.phase, PHASE_PLAYING);
        vote(&mut room, ids[1]);
        assert_eq!(room.phase, PHASE_ENDED);
        assert_eq!(room.custom.m.ranked.as_ref().unwrap().forfeit, Some(1));
        let rec: Value = serde_json::from_str(&room.rec.out.clone().unwrap().1).unwrap();
        assert_eq!(rec["winner"], json!(2), "red forfeited while ahead: blue wins");
        assert_eq!(rec["rankedMatch"]["forfeit"], json!(1));
        assert!(rec["players"].as_array().unwrap().iter().all(|p| p.get("forfeit").is_none()), "no one left their seat");
        // (a person short for 60 s: at once, in the first minute)
        let mut room = fresh();
        let ids: Vec<u8> = (1..=4).map(|u| join(&mut room, &s, u)).collect();
        live(&mut room);
        let i = room.idx(ids[3]).unwrap();
        room.remove_player(i);
        seconds(&mut room, 59);
        vote(&mut room, ids[2]);
        assert_eq!(room.phase, PHASE_PLAYING, "59 s short: not yet");
        seconds(&mut room, 2);
        vote(&mut room, ids[2]);
        assert_eq!(room.phase, PHASE_ENDED, "the one person left on blue agrees: blue forfeits");
        let rec: Value = serde_json::from_str(&room.rec.out.clone().unwrap().1).unwrap();
        assert_eq!(rec["winner"], json!(1));
    }

    #[test]
    fn idle_winner_marked_afk() {
        let mut room = fresh();
        let s = seat(&[1, 2], &[3, 4], 1);
        for u in [2, 3, 4] {
            join(&mut room, &s, u);
        }
        live(&mut room);
        for _ in 0..61 {
            room.tick += 60;
            for p in room.players.iter_mut().filter(|p| p.ext.user_id == Some(3) || p.ext.user_id == Some(4)) {
                p.ext.last_active = room.tick;
            }
            room.rk_tick();
        }
        room.score = [3, 0];
        room.end_game();
        let rec: Value = serde_json::from_str(&room.rec.out.clone().unwrap().1).unwrap();
        let row = |u: i64| rec["players"].as_array().unwrap().iter().find(|p| p["userId"] == json!(u)).cloned().unwrap();
        assert_eq!(rec["winner"], json!(1));
        assert_eq!(row(2)["afk"], json!(true), "idle the whole minute on the winning side: AFK");
        assert!(row(3).get("afk").is_none() && row(4).get("afk").is_none(), "the active ones are not");
        // (a fresh game starts with nobody idle)
        room.rk_reset();
        assert!(room.players.iter().all(|p| p.ext.rk.idle_ticks == 0 && p.ext.rk.idle_max == 0));
    }

    /// a casual game left for a ranked match: the leaver's row, stats to the leave, in that game's record; a plain
    /// leaver's isn't (the leave list as before), nor a ranked match's own
    #[test]
    fn leaver_row() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }, { "name": "C", "team": 1 }, { "name": "D", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2, 1, 2]).expect("map engine");
        for (k, p) in room.players.iter_mut().enumerate() {
            p.ext.user_id = Some(10 + k as i64);
        }
        live(&mut room);
        room.tick += 90 * 60;
        for p in room.players.iter_mut() {
            p.ext.stats.play_ticks = 90 * 60;
        }
        let a = room.players[0].id;
        let b = room.players[1].id;
        room.on_message(a, &json!({ "t": "leave", "for": "ranked" }));
        room.on_message(b, &json!({ "t": "leave" }));
        let i = room.idx(a).unwrap();
        room.remove_player(i);
        let i = room.idx(b).unwrap();
        room.remove_player(i);
        room.end_game();
        let rec: Value = serde_json::from_str(&room.rec.out.clone().unwrap().1).unwrap();
        let rows: Vec<&Value> = rec["players"].as_array().unwrap().iter().filter(|p| p["userId"] == json!(10) || p["userId"] == json!(11)).collect();
        assert_eq!(rows.len(), 1, "only the ranked leaver's row");
        assert_eq!(rows[0]["team"], json!(1));
        assert_eq!(rows[0]["leftFor"], json!("ranked"));
        assert_eq!(rows[0]["stats"]["playTicks"], json!(90 * 60));
    }

    /// ranked-ot: a ranked match whose seat says `ot: "plain"` plays overtime with neither Juke Juice for the carrier
    /// nor the longer respawn, and says only "Overtime. Next capture wins."; it is still no custom game (stays ranked).
    /// Controls: the same match without `ot` (today's overtime), and a value other than "plain"
    #[test]
    fn plain_overtime() {
        for (ot, plain) in [(Some("plain"), true), (None, false), (Some("juke"), false)] {
            let mut room = fresh();
            let mut s = seat(&[1], &[3], 0);
            // (no no-show deadline in the way while the room steps: scrims.rs)
            s["deadline"] = json!(1e15);
            if let Some(v) = ot {
                s["ranked"]["ot"] = json!(v);
            }
            join(&mut room, &s, 1);
            join(&mut room, &s, 3);
            assert!(room.lr_on());
            assert_eq!(room.custom.m.ranked.as_ref().unwrap().plain_ot, plain, "{ot:?}");
            assert_eq!(room.ot_rule("otJuke"), !plain, "{ot:?}");
            assert_eq!(room.ot_rule("otRespawn"), !plain, "{ot:?}");
            assert!(!room.custom_game(), "{ot:?}: settings.rules stays empty, the game stays ranked");
            // (the buzzer at 0-0 with both sides on: overtime, and its first line)
            live(&mut room);
            for i in 0..room.players.len() {
                if !room.players[i].alive {
                    room.spawn(i);
                }
            }
            room.out.clear();
            room.phase_ends = room.tick + 1;
            for _ in 0..3 {
                if room.phase == PHASE_OVERTIME {
                    break;
                }
                room.step();
            }
            assert_eq!(room.phase, PHASE_OVERTIME, "{ot:?}");
            let lines: Vec<String> = room.out.iter().filter_map(|(_, s)| serde_json::from_str::<Value>(s).ok()).filter_map(|v| v["text"].as_str().map(String::from)).collect();
            assert_eq!(lines.iter().any(|l| l == "Overtime. Next capture wins."), plain, "{ot:?}: {lines:?}");
            assert_eq!(lines.iter().any(|l| l.contains("grows 3 s each time you pop")), !plain, "{ot:?}: {lines:?}");
            // (a carrier in overtime: Juke Juice only in today's overtime)
            let i = room.players.iter().position(|p| p.ext.user_id == Some(1)).unwrap();
            room.players[i].carrying = 0;
            room.players[i].pu[PU_GRIP] = 0;
            room.overtime_juke(i);
            assert_eq!(room.players[i].pu[PU_GRIP] > room.tick, !plain, "{ot:?}: Juke Juice");
            room.players[i].carrying = -1;
            room.end_overtime_juke(i);
            // (three pops in overtime: 3 s each time, or 6, 9, 12 s today)
            let base = room.phys.respawn_ticks;
            for k in 1..=3u32 {
                if !room.players[i].alive {
                    room.spawn(i);
                }
                assert!(room.players[i].alive);
                room.pop(i, None, "spike", None);
                let want = if plain { base } else { base + k * 3 * 60 };
                assert_eq!(room.players[i].respawn_at - room.tick, want, "{ot:?}: pop {k}");
            }
        }
    }

    /// ranked-lead: a ranked seat's `ranked.mercy` is the lead that ends the game (Capture: 5 with capLimit 0, World's
    /// seat), so 4-0 plays on and the cap to 5-0 ends it; a seat without it is today's ranked game (mercy 0, first to its
    /// capLimit 3: the cap to 3-0 ends it). Controls: no mercy (today), a mercy past 10 (held to 10, as a host's), a
    /// broken one (ignored), and a plain scrim whose settings say mercy 4 (still 0: only a ranked seat's word counts)
    #[test]
    fn ranked_lead() {
        // (mercy in the seat, the seat's capLimit; the room's mercy and cap limit; whether Red's next cap decides at 2-0
        // (to 3-0), 3-0, 4-0 and 4-2 (to 5-2, a lead of 3))
        let cases: [(Option<Value>, u64, u32, u32, [bool; 4]); 4] = [
            (Some(json!(5)), 0, 5, 0, [false, false, true, false]),
            (None, 3, 0, 3, [true, true, true, true]),
            (Some(json!(50)), 0, 10, 0, [false, false, false, false]),
            (Some(json!("5")), 3, 0, 3, [true, true, true, true]),
        ];
        for (mercy, caps, want_m, want_c, decides) in cases {
            let mut room = fresh();
            let mut s = seat(&[1], &[3], 0);
            // (no no-show deadline in the way: scrims.rs)
            s["deadline"] = json!(1e15);
            s["settings"]["capLimit"] = json!(caps);
            if let Some(m) = &mercy {
                s["ranked"]["mercy"] = m.clone();
            }
            join(&mut room, &s, 1);
            join(&mut room, &s, 3);
            assert!(room.lr_on(), "{mercy:?}");
            assert_eq!((room.mercy, room.cap_limit), (want_m, want_c), "{mercy:?}: the room's mercy and cap limit");
            assert_eq!(room.limits().2, want_m, "{mercy:?}: the room info's mercy (session.rs)");
            assert!(!room.custom_game(), "{mercy:?}: a private room's limits never make it custom; it stays ranked");
            live(&mut room);
            for (k, sc) in [[2u32, 0], [3, 0], [4, 0], [4, 2]].into_iter().enumerate() {
                room.score = sc;
                assert_eq!(room.cap_would_decide(1), decides[k], "{mercy:?}: Red's cap at {sc:?}");
            }
        }
        // (a plain scrim, no `ranked`: its settings' mercy is overruled by the scrim's 0, as before)
        let mut plain = fresh();
        let mut s = seat(&[1], &[3], 0);
        s.as_object_mut().unwrap().remove("ranked");
        s["settings"]["mercy"] = json!(4);
        join(&mut plain, &s, 1);
        assert!(plain.is_scrim() && !plain.lr_on());
        assert_eq!(plain.mercy, 0, "a plain scrim keeps mercy 0");
    }
}
