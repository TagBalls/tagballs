use super::{Room, PHASE_OVERTIME, PHASE_PLAYING};

pub struct AwayRule {
    /// no input this long: the warning; this long: out of the game
    pub warn: u32,
    pub out: u32,
    /// no person on a team who gave input in this long: the game closes
    pub game: u32,
}
pub const AWAY: AwayRule = AwayRule { warn: 45, out: 60, game: 60 };
impl AwayRule {
    pub fn spec(&self) -> u32 {
        self.game * 3
    }
}
/// test only: TB_AWAY_FAST=1 in the tb-rooms process's own environment (the dev base's e2e switch, scripts/lib/rustDev.ts);
/// nothing a page or World sends reaches it, and /health says `awayFast` so the health check fails on a server with it
pub const AWAY_FAST: AwayRule = AwayRule { warn: 4, out: 8, game: 8 };
pub const AWAY_OUT_MSG: &str = "You were away, so we took you out of the game.";
pub const AWAY_CLOSED_MSG: &str = "Nobody was playing, so the game closed.";

/// the rule this process plays: AWAY, or AWAY_FAST under TB_AWAY_FAST=1 (read once)
pub fn away_rule() -> &'static AwayRule {
    if away_fast() { &AWAY_FAST } else { &AWAY }
}
pub fn away_fast() -> bool {
    static FAST: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *FAST.get_or_init(|| std::env::var("TB_AWAY_FAST").map_or(false, |v| v == "1"))
}
/// test only: TB_AWAY_OFF=1 in the process's own environment, no away rule at all (the server checks whose scripted
/// players sit still for minutes on purpose: seat-check, mapchange-check); /health says `awayOff`, the health check fails
pub fn away_off() -> bool {
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OFF.get_or_init(|| std::env::var("TB_AWAY_OFF").map_or(false, |v| v == "1"))
}
/// the server line's code for a close's words (the page shows it in its language and goes to the Play page)
pub fn close_code(msg: &str) -> Option<&'static str> {
    if msg == AWAY_OUT_MSG {
        Some("away.out")
    } else if msg == AWAY_CLOSED_MSG {
        Some("away.closed")
    } else {
        None
    }
}

pub struct IdleRule {
    /// seconds without a key before the warning, and before the move
    pub warn: u32,
    pub moved: u32,
    /// the seat goes to a bot while they're away (not yet: today's rule only moves them)
    pub bot_takes_seat: bool,
}
/// room.ts AFK_WARN_S and AFK_MOVE_S
pub const AFK: IdleRule = IdleRule { warn: 90, moved: 120, bot_takes_seat: false };
/// room.ts IDLE_TO_SPEC_S and IDLE_OUT_S
pub struct LongIdle {
    pub to_spec: u32,
    pub out: u32,
}
pub const LONG: LongIdle = LongIdle { to_spec: 12 * 60, out: 15 * 60 };
pub const IDLE_OUT_MSG: &str = "You were idle for a while, so you left the game.";

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// afkSpared: no AFK moves while the game is smaller than 2 v 2 in people (bots don't count); a ranked game that
    /// counts isn't spared (no ranked room here yet)
    fn afk_spared(&self) -> bool { #[cfg(tb_test_acts)] if let Some(v) = super::test_room::spared() { return v; }
        // (a ranked match's room never is: rankedmatch.rs)
        !self.lr_on() && self.afk_spared_ranked()
    }

    /// the AFK move, once a second (before the AFK bubbles)
    pub(crate) fn afk_move(&mut self, rule: &IdleRule) {
        // (a mode's noAfk: Bowling's finished bowlers wait for the rest, mini8.rs)
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || self.sandbox.is_some() || self.afk_spared() || matches!(self.mini.as_ref().map(|m| &m.game), Some(super::mini::Game::Bowl(_))) {
            return;
        }
        let t = self.tick;
        let start = self.next.game_start;
        let ids: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            let idle = t - self.players[i].ext.last_active.max(start);
            if idle < rule.warn * 60 {
                // (back before the move: the page's warning goes, afk-move)
                // (read first: a write marks the players list's ExtCell, msgs.rs)
                if self.players[i].ext.afk_warned {
                    self.players[i].ext.afk_warned = false;
                    self.say_to(id, serde_json::json!({ "t": "afk", "s": 0 }));
                }
            } else if idle < rule.moved * 60 {
                if !self.players[i].ext.afk_warned {
                    self.players[i].ext.afk_warned = true;
                    self.tell(id, &format!("Move or you go to the spectators in {} seconds.", rule.moved - rule.warn));
                    // (afk-move: the page's "Still there?" with the seconds left; an older page has the chat line)
                    self.say_to(id, serde_json::json!({ "t": "afk", "s": rule.moved - rule.warn }));
                }
            } else {
                self.players[i].ext.afk_warned = false;
                let was = self.players[i].team;
                // (a bot takes the ball where it is: nothing pops; not in a ranked match, whose seat is held below)
                self.bot_takes_ball(i);
                self.set_team_why(i, 0, true, Some("away"));
                self.told_watching(id, "away", was);
                // (a ranked match: World finds a substitute, the seat held for them, rankedmatch.rs)
                let user = self.idx(id).and_then(|i| self.players[i].ext.user_id);
                self.lr_idle_moved(user, was);
                if rule.bot_takes_seat {
                    // (afk.patch, to come: a bot drives their ball until Rejoin, as seathold.rs drives a leaver's)
                }
            }
        }
    }

    /// the long idle, once a second (the last of the second's rules)
    pub(crate) fn long_idle(&mut self, rule: &LongIdle) {
        let t = self.tick;
        let to_spec = rule.to_spec * 60;
        let people: Vec<usize> = (0..self.players.len()).filter(|&i| self.players[i].bot.is_none() && !self.players[i].spare).collect();
        let all_idle = !people.is_empty() && people.iter().all(|&i| t - self.players[i].ext.last_active >= to_spec);
        let ids: Vec<u8> = self.players.iter().map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            let p = &self.players[i];
            if p.bot.is_some() || p.spare || t - p.ext.last_active < to_spec || (p.team == 0 && !all_idle) {
                continue;
            }
            if all_idle {
                self.idle_out(i);
                continue;
            }
            let was = self.players[i].team;
            // (a bot takes the ball where it is: nothing pops)
            if was != 0 {
                self.bot_takes_ball(i);
            }
            self.set_team_why(i, 0, true, Some("away"));
            let Some(i) = self.idx(id) else { continue };
            self.players[i].ext.spec_idle_at = t;
            self.told_watching(id, "away", was);
        }
        let ids: Vec<u8> = self.players.iter().map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            let p = &self.players[i];
            if p.bot.is_some() || p.spare || p.team != 0 || t - p.ext.last_active.max(p.ext.spec_idle_at) < rule.out * 60 {
                continue;
            }
            self.idle_out(i);
        }
    }

    /// away's rooms: public games a queue fills, on a server (rec.wall: never a recording's replay, a local or solo game
    /// in the browser). Not a custom, group or private game (is_private), a cup, scrim or ranked match (is_match, lr_on:
    /// its own away rule, rankedmatch.rs), a Hangout room, home or place (hang_on, hangout, place_owner, hang_maps), a
    /// playtest, a sandbox, and modes whose players wait by rule (Dungeon's dg_no_afk, Bowling's finished bowlers)
    pub(crate) fn away_public(&self) -> bool {
        self.rec.wall
            && !away_off()
            && !self.is_private
            && !self.is_match()
            && !self.lr_on()
            && !self.hang_on()
            && !self.hangout
            && self.place_owner.is_none()
            && self.hang_maps.is_none()
            && self.playtest.is_none()
            && self.sandbox.is_none()
            && !self.dg_no_afk()
            && !matches!(self.mini.as_ref().map(|m| &m.game), Some(super::mini::Game::Bowl(_)))
    }

    /// away, once a second after the waiting line's seats (room.rs): the warning, the leave, the game's close
    pub(crate) fn away_tick(&mut self, rule: &AwayRule) {
        let t = self.tick;
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || !self.away_public() {
            self.away_seen = t;
            return;
        }
        let start = self.next.game_start;
        let ids: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            let idle = t - self.players[i].ext.last_active.max(start).min(t);
            if idle < rule.warn * 60 {
                // (read first: a write marks the players list's ExtCell, msgs.rs)
                if self.players[i].ext.afk_warned {
                    self.players[i].ext.afk_warned = false;
                    self.say_to(id, serde_json::json!({ "t": "afk", "s": 0 }));
                }
            } else if idle < rule.out * 60 {
                if !self.players[i].ext.afk_warned {
                    self.players[i].ext.afk_warned = true;
                    // (an older page has the chat line; a page with away-out shows "Are you there?" counting down)
                    self.tell(id, &format!("Are you there? Move or you go to spectating in {} seconds.", rule.out - rule.warn));
                    self.say_to(id, serde_json::json!({ "t": "afk", "s": rule.out - rule.warn, "out": 1 }));
                }
            } else {
                self.away_spec(i);
            }
        }
        // (the game: the last input of a person on a team keeps it, kept after they go; spectators and bots never do)
        let last = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && p.team != 0).map(|p| p.ext.last_active.max(start).min(t)).max();
        if let Some(l) = last {
            self.away_seen = self.away_seen.max(l);
        }
        if t - self.away_seen.max(start).min(t) < rule.game * 60 {
            return;
        }
        // (someone moved to watch for being away: the game stays open a while for their Play)
        if self.seats.away_moved_at > 0 && t - self.seats.away_moved_at.min(t) < rule.spec() * 60 {
            return;
        }
        let ids: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare).map(|p| p.id).collect();
        for id in ids {
            if let Some(i) = self.idx(id) {
                self.away_out(i, AWAY_CLOSED_MSG);
            }
        }
    }

    /// away-spectate: moved to watch the same game, their ball a bot's where it is, the leave marked as before (cleared
    /// if they sit down again), no rejoin wait for their Play, the long idle's spectator clock from now
    fn away_spec(&mut self, i: usize) {
        let (id, was) = (self.players[i].id, self.players[i].team);
        self.players[i].ext.afk_warned = false;
        self.note_leave(i);
        self.bot_takes_ball(i);
        let Some(i) = self.idx(id) else { return };
        self.set_team_why(i, 0, true, Some("away"));
        let t = self.tick;
        if let Some(i) = self.idx(id) {
            let p = &mut self.players[i];
            p.ext.left_team_at = None;
            p.ext.last_team_change = None;
            p.ext.spec_idle_at = t;
        }
        self.seats.away_moved_at = t;
        self.told_watching(id, "away", was);
    }
    /// out for being away: told why, their socket closed (Room.closes), removed as a leave (seat_left's seat, a ranked
    /// hold, the leave's mark: the same path a closed tab takes)
    fn away_out(&mut self, i: usize, msg: &'static str) {
        let p = &mut self.players[i];
        p.ext.afk_warned = false;
        self.closes.push((p.id, p.joined, msg));
        self.remove_player(i);
    }

    /// out of the game for idling: told why, their socket closed (the server's: Room.closes), removed (never a leave)
    fn idle_out(&mut self, i: usize) {
        let p = &self.players[i];
        self.closes.push((p.id, p.joined, IDLE_OUT_MSG));
        // (removed by the game: never a leave)
        self.players[i].ext.rec.game_out = true;
        self.remove_player(i);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    /// a public game on a flat map, live: people on these teams (bots aren't people: they never idle out)
    fn game(teams: &[u8], wall: bool) -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = Value::Array(teams.iter().enumerate().map(|(n, t)| json!({ "name": format!("P{n}"), "team": t })).collect());
        let mut room = Room::from_map(&map, &base, teams).expect("map engine");
        room.rec.wall = wall;
        room.phase = PHASE_PLAYING;
        room.next.game_start = room.tick;
        room
    }
    /// one second of the room's idle rules (room.rs's order); every page echoes a counted pong each 5 s ('pq'); the
    /// people in `keys` change their keys each second, the ones in `held` press the same key all along
    fn second(room: &mut Room, keys: &[usize], held: &[usize]) {
        room.tick += 60;
        let ids: Vec<u8> = room.players.iter().filter(|p| p.bot.is_none()).map(|p| p.id).collect();
        for (n, id) in ids.into_iter().enumerate() {
            if (room.tick / 60) % 5 == 0 {
                room.on_message(id, &json!({ "t": "pq", "at": 1 }));
            }
            let Some(i) = room.idx(id) else { continue };
            if keys.contains(&n) {
                room.heard_keys(i, 1 + (room.tick / 60) % 2);
            } else if held.contains(&n) {
                room.heard_keys(i, 4);
            }
        }
        room.afk_move(&AFK);
        room.afk_tick();
        room.long_idle(&LONG);
    }
    fn heard(room: &Room, id: u8, t: &str) -> Vec<Value> {
        room.out.iter().filter(|(to, _)| *to == Some(id)).filter_map(|(_, s)| serde_json::from_str::<Value>(s).ok()).filter(|v| v["t"] == t).collect()
    }
    fn team_of(room: &Room, name: &str) -> Option<u8> {
        room.players.iter().find(|p| p.name == name).map(|p| p.team)
    }

    #[test]
    fn alone_idle_goes_out() {
        let mut was = game(&[1], false);
        for _ in 0..45 * 60 {
            second(&mut was, &[], &[]);
        }
        assert_eq!(team_of(&was, "P0"), Some(1), "control: the echo keeps them seated 45 minutes");
        let mut room = game(&[1], true);
        for s in 1..=LONG.to_spec {
            second(&mut room, &[], &[]);
            if s < LONG.to_spec {
                assert_eq!(team_of(&room, "P0"), Some(1), "still seated at {s} s");
            }
        }
        assert_eq!(team_of(&room, "P0"), None, "out at {} s", LONG.to_spec);
        assert!(room.closes.iter().any(|c| c.2 == IDLE_OUT_MSG));
    }

    /// 2 v 2 in people: the idle one is warned at AFK.warn (chat line and the page's countdown), moved to watch at
    /// AFK.moved with the reason; a held key that never changes is idle too; the ones pressing keys stay
    #[test]
    fn public_idle_warned_then_moved() {
        for held in [false, true] {
            let mut room = game(&[1, 1, 2, 2], true);
            let id = room.players[0].id;
            // (the held key goes down as the game starts, and stays)
            if held {
                room.heard_keys(0, 4);
            }
            for s in 1..=AFK.moved {
                second(&mut room, &[1, 2, 3], if held { &[0] } else { &[] });
                let warned = heard(&room, id, "afk");
                if s < AFK.warn {
                    assert!(warned.is_empty(), "no warning at {s} s");
                } else if s < AFK.moved {
                    assert_eq!(warned, vec![json!({ "t": "afk", "s": AFK.moved - AFK.warn })], "one warning by {s} s");
                    assert_eq!(team_of(&room, "P0"), Some(1));
                }
            }
            assert_eq!(team_of(&room, "P0"), Some(0), "moved at {} s (held key: {held})", AFK.moved);
            assert_eq!(heard(&room, id, "watching")[0]["why"], "away");
            assert!([1, 2, 3].iter().all(|n| team_of(&room, &format!("P{n}")) != Some(0)), "the active ones stay");
        }
    }

    #[test]
    fn afk_sign_at_30() {
        let mut room = game(&[1, 1, 2, 2], true);
        let id = |room: &Room, n: usize| room.players.iter().find(|p| p.name == format!("P{n}")).unwrap().id;
        let shown = |room: &mut Room, pid: u8| room.players_json().as_array().unwrap().iter().any(|v| v["id"] == pid && v["afk"] == true);
        let (idle, busy, held) = (id(&room, 0), id(&room, 1), id(&room, 2));
        // (the held key goes down as the game starts, and stays)
        let h = room.idx(held).unwrap();
        room.heard_keys(h, 4);
        for s in 1..=40u32 {
            second(&mut room, &[1, 3], &[2]);
            for (pid, who) in [(idle, "idle"), (held, "held")] {
                let e = &room.players[room.idx(pid).unwrap()].ext;
                assert_eq!(e.afk, s >= 30, "{who}: the sign at {s} s");
                assert_eq!(e.afk_vk, s >= 15, "{who}: vote kick's idle at {s} s");
                assert_eq!(shown(&mut room, pid), s >= 30, "{who}: the players list's afk at {s} s");
            }
            let e = &room.players[room.idx(busy).unwrap()].ext;
            assert!(!e.afk && !e.afk_vk, "busy: never at {s} s");
        }
        // (a key: both go at the next second)
        second(&mut room, &[0, 1, 3], &[2]);
        let e = &room.players[room.idx(idle).unwrap()].ext;
        assert!(!e.afk && !e.afk_vk, "back: both gone");
        // (a spectator idle 40 s: never; the countdown: never)
        let mut room = game(&[0, 1, 2, 2], true);
        let spec = id(&room, 0);
        for _ in 0..40 {
            second(&mut room, &[1, 2, 3], &[]);
        }
        let e = &room.players[room.idx(spec).unwrap()].ext;
        assert!(!e.afk && !e.afk_vk, "a spectator never shows away");
        let mut room = game(&[1, 1, 2, 2], true);
        room.phase = super::super::PHASE_COUNTDOWN;
        for _ in 0..40 {
            second(&mut room, &[1, 2, 3], &[]);
        }
        let e = &room.players[0].ext;
        assert!(!e.afk && !e.afk_vk, "the countdown is no live game");
        assert_eq!(super::super::seathold::AFK_SIGN_TICKS, 30 * 60);
    }

    /// warned, then a key: the page's warning is taken back and the seat kept
    #[test]
    fn warned_then_back() {
        let mut room = game(&[1, 1, 2, 2], true);
        let id = room.players[0].id;
        for _ in 0..AFK.warn {
            second(&mut room, &[1, 2, 3], &[]);
        }
        second(&mut room, &[0, 1, 2, 3], &[]);
        for _ in 0..AFK.moved {
            second(&mut room, &[0, 1, 2, 3], &[]);
        }
        assert_eq!(heard(&room, id, "afk"), vec![json!({ "t": "afk", "s": AFK.moved - AFK.warn }), json!({ "t": "afk", "s": 0 })]);
        assert_eq!(team_of(&room, "P0"), Some(1));
    }

    /// smaller than 2 v 2 in people: spared the AFK move (afkSpared), the long idle still applies at its time
    #[test]
    fn small_game_spared_until_long_idle() {
        let mut room = game(&[1, 2], true);
        for _ in 0..AFK.moved + 5 {
            second(&mut room, &[1], &[]);
        }
        assert_eq!(team_of(&room, "P0"), Some(1), "spared the AFK move");
        for _ in AFK.moved + 5..LONG.to_spec {
            second(&mut room, &[1], &[]);
        }
        assert_eq!(team_of(&room, "P0"), Some(0), "watching at {} s", LONG.to_spec);
    }

    /// one second of the room's order with away (room.rs): the AFK move where away doesn't run, away, the long idle;
    /// `keys` change their keys each second, `held` press the same key all along
    fn away_second(room: &mut Room, keys: &[usize], held: &[usize]) {
        room.tick += 60;
        let ids: Vec<u8> = room.players.iter().filter(|p| p.bot.is_none()).map(|p| p.id).collect();
        for (n, id) in ids.into_iter().enumerate() {
            if (room.tick / 60) % 5 == 0 {
                room.on_message(id, &json!({ "t": "pq", "at": 1 }));
            }
            let Some(i) = room.idx(id) else { continue };
            if keys.contains(&n) {
                room.heard_keys(i, 1 + (room.tick / 60) % 2);
            } else if held.contains(&n) {
                room.heard_keys(i, 4);
            }
        }
        if !room.away_public() {
            room.afk_move(&AFK);
        }
        room.afk_tick();
        room.away_tick(&AWAY);
        room.long_idle(&LONG);
    }
    fn people(room: &Room) -> usize {
        room.players.iter().filter(|p| p.bot.is_none() && !p.spare).count()
    }
    fn closed_with(room: &Room, msg: &str) -> usize {
        room.closes.iter().filter(|c| c.2 == msg).count()
    }

    #[test]
    fn away_alone_warned_then_out() {
        let mut was = game(&[1, 2], true);
        for _ in 0..AWAY.out + 30 {
            second(&mut was, &[1], &[]);
        }
        assert_eq!(team_of(&was, "P0"), Some(1), "control: the AFK move spares a game under 2 v 2");
        for held in [false, true] {
            let mut room = game(&[1, 2], true);
            let id = room.players[0].id;
            if held {
                room.heard_keys(0, 4);
            }
            for s in 1..=AWAY.out {
                away_second(&mut room, &[1], if held { &[0] } else { &[] });
                let asked = heard(&room, id, "afk");
                if s < AWAY.warn {
                    assert!(asked.is_empty(), "no warning at {s} s");
                } else if s < AWAY.out {
                    assert_eq!(asked, vec![json!({ "t": "afk", "s": AWAY.out - AWAY.warn, "out": 1 })], "asked once by {s} s");
                    assert_eq!(team_of(&room, "P0"), Some(1), "seated at {s} s");
                }
            }
            assert_eq!(team_of(&room, "P0"), Some(0), "watching at {} s (held key: {held}): away-spectate", AWAY.out);
            assert_eq!(closed_with(&room, AWAY_OUT_MSG), 0, "never put out of the game");
            assert_eq!(heard(&room, id, "watching"), vec![json!({ "t": "watching", "why": "away", "team": 1 })]);
            assert_eq!(team_of(&room, "P1"), Some(2), "the one playing stays");
            assert_eq!(closed_with(&room, AWAY_CLOSED_MSG), 0, "a game someone plays goes on");
        }
    }

    /// asked, then a key: the warning taken back ({t:'afk', s:0}), the seat kept past AWAY.out; a chat line counts too
    #[test]
    fn away_warned_then_back() {
        let mut room = game(&[1, 2], true);
        let id = room.players[0].id;
        for _ in 0..AWAY.warn + 2 {
            away_second(&mut room, &[1], &[]);
        }
        away_second(&mut room, &[0, 1], &[]);
        for _ in 0..AWAY.warn - 1 {
            away_second(&mut room, &[1], &[]);
        }
        room.on_message(id, &json!({ "t": "chat", "text": "here" }));
        for _ in 0..AWAY.warn - 1 {
            away_second(&mut room, &[1], &[]);
        }
        let asked = heard(&room, id, "afk");
        assert_eq!(asked.first(), Some(&json!({ "t": "afk", "s": AWAY.out - AWAY.warn, "out": 1 })));
        assert_eq!(asked.get(1), Some(&json!({ "t": "afk", "s": 0 })));
        assert_eq!(team_of(&room, "P0"), Some(1));
        assert_eq!(room.closes.len(), 0);
    }

    /// every person away, one watching: the players go to watch at AWAY.out (bots take their balls), and the game closes
    /// AWAY.spec() later for all three (AWAY_CLOSED_MSG): no people left, so net.rs closes the room as an empty one.
    /// Control: before, the long idle let them sit until LONG.to_spec
    #[test]
    fn away_everyone_game_closes() {
        let mut room = game(&[1, 2, 0], true);
        for s in 1..=AWAY.game + AWAY.spec() {
            away_second(&mut room, &[], &[]);
            if s < AWAY.game + AWAY.spec() {
                assert_eq!(people(&room), 3, "all in at {s} s");
            }
            if s == AWAY.out {
                assert!(room.players.iter().filter(|p| p.bot.is_none()).all(|p| p.team == 0), "all watching at {s} s");
                assert!(room.players.iter().filter(|p| p.bot.is_some() && p.team != 0).count() >= 2, "bots on their balls");
            }
        }
        assert!(room.players.iter().all(|p| p.bot.is_some()), "no people left");
        assert_eq!(closed_with(&room, AWAY_OUT_MSG), 0);
        assert_eq!(closed_with(&room, AWAY_CLOSED_MSG), 3);
        let mut was = game(&[1, 2, 0], true);
        for _ in 0..AWAY.game + 60 {
            second(&mut was, &[], &[]);
        }
        assert_eq!(people(&was), 3, "control: before, everyone stayed");
    }

    /// the last player leaves (a closed tab), a spectator stays with the bots: the game closes AWAY.game after that
    /// player's last input; a spectator's own messages never keep it
    #[test]
    fn away_spectators_only_closes() {
        let mut room = game(&[1, 0], true);
        let spec = room.players[1].id;
        for _ in 0..10 {
            away_second(&mut room, &[0], &[]);
        }
        room.remove_player(0);
        for s in 11..=10 + AWAY.game {
            room.on_message(spec, &json!({ "t": "chat", "text": "hi" }));
            away_second(&mut room, &[], &[]);
            if s < 9 + AWAY.game {
                assert_eq!(people(&room), 1, "watching at {s} s");
            }
        }
        assert_eq!(people(&room), 0);
        assert_eq!(closed_with(&room, AWAY_CLOSED_MSG), 1);
    }

    #[test]
    fn away_alone_with_bots_out_and_game_ends() {
        let with_bots = || {
            let mut room = game(&[1], true);
            for (t, n) in [(1, "B1"), (2, "B2"), (2, "B3")] {
                room.add_bot(t, n).expect("bot seated");
            }
            room
        };
        let mut was = with_bots();
        for _ in 0..AWAY.out + 60 {
            second(&mut was, &[], &[]);
        }
        assert_eq!(team_of(&was, "P0"), Some(1), "control: the AFK move spared a person alone with bots");
        let mut room = with_bots();
        let id = room.players[0].id;
        // (the room fills both teams with bots around them, balance_bots)
        assert!([1, 2].iter().all(|t| room.players.iter().any(|p| p.bot.is_some() && p.team == *t)), "bots on both teams");
        assert_eq!(people(&room), 1);
        let red_balls = room.team_count(1, true);
        for s in 1..=AWAY.out {
            away_second(&mut room, &[], &[]);
            let asked = heard(&room, id, "afk");
            if s < AWAY.warn {
                assert!(asked.is_empty(), "no warning at {s} s");
            } else if s < AWAY.out {
                assert_eq!(asked, vec![json!({ "t": "afk", "s": AWAY.out - AWAY.warn, "out": 1 })], "asked once by {s} s");
                assert_eq!(team_of(&room, "P0"), Some(1), "seated at {s} s");
            }
        }
        assert_eq!(team_of(&room, "P0"), Some(0), "watching at {} s", AWAY.out);
        assert_eq!(closed_with(&room, AWAY_OUT_MSG), 0);
        assert_eq!(room.team_count(1, true), red_balls.min(room.team_size), "red keeps its seats full: a bot on P0's ball");
        for _ in 0..AWAY.spec() {
            away_second(&mut room, &[], &[]);
        }
        assert_eq!(closed_with(&room, AWAY_CLOSED_MSG), 1, "nobody played for AWAY.spec() more: the game closes");
        assert_eq!(people(&room), 0, "only bots left");
        assert!(room.people_gone, "the room's people are gone: its close starts");
    }

    /// taken out for being away is a leave: the same mark as a closed tab at that moment (records.rs note_leave), and
    /// the same rejoin entry (seathold.rs recent_left)
    #[test]
    fn away_out_is_a_leave() {
        let run = |away: bool| {
            let mut room = game(&[1, 2], true);
            room.players[0].ext.user_id = Some(7);
            room.players[0].ext.key = Some("k7".into());
            for _ in 0..AWAY.out - 1 {
                away_second(&mut room, &[1], &[]);
                room.players[0].ext.stats.play_ticks += 60;
            }
            if away {
                away_second(&mut room, &[1], &[]);
            } else {
                room.tick += 60;
                room.remove_player(0);
            }
            assert_eq!(team_of(&room, "P0"), if away { Some(0) } else { None });
            let marks = room.leave_marks();
            let left: Vec<(String, u8)> = room.seats.recent_left.iter().map(|l| (l.0.clone(), l.1.team)).collect();
            (marks, left)
        };
        let (leave, away) = (run(false), run(true));
        assert_eq!(away.0, leave.0, "away to watching is marked as a leave is");
        assert_eq!(leave.1, vec![("k7".to_string(), 1)], "a closed tab's rejoin entry");
        assert!(away.1.is_empty(), "away: still in the game, watching, no rejoin entry");
    }

    /// not in a custom or private game, a cup or scrim, a Hangout room, home or place, a playtest, nor anywhere off a
    /// server's clock (a recording's replay, a local game): nobody is asked or taken out for being away
    #[test]
    fn away_only_public_games() {
        for k in 0..5 {
            let mut room = game(&[1, 2], k != 4);
            match k {
                0 => room.is_private = true,
                1 => room.hangout = true,
                2 => room.place_owner = Some(1),
                3 => room.playtest = Some("draft".into()),
                _ => {}
            }
            assert!(!room.away_public(), "case {k}");
            let id = room.players[0].id;
            for _ in 0..AWAY.game * 2 {
                away_second(&mut room, &[1], &[]);
            }
            assert!(heard(&room, id, "afk").iter().all(|v| v.get("out").is_none()), "case {k}: never asked");
            assert_eq!(team_of(&room, "P0"), Some(1), "case {k}: seated");
            assert_eq!(closed_with(&room, AWAY_OUT_MSG) + closed_with(&room, AWAY_CLOSED_MSG), 0);
        }
        assert!(game(&[1, 2], true).away_public(), "control: a public game on a server");
    }

    #[test]
    fn away_spectate_keeps_the_ball_in_place() {
        let mut room = game(&[1, 2], true);
        let id = room.players[0].id;
        let fi = room.feats.iter().position(|f| f.kind == crate::room::FeatKind::Flag && f.team == 2).unwrap();
        room.grab(0, fi);
        // (the setup's own events: the bots balanced as the two came in)
        room.events.clear();
        let h = room.players[0].h;
        let (x, y) = (room.sim.body(h).px, room.sim.body(h).py);
        let balls = room.team_count(1, true);
        for _ in 0..AWAY.out {
            away_second(&mut room, &[1], &[]);
        }
        assert_eq!(team_of(&room, "P0"), Some(0), "watching");
        let pops = |room: &Room| room.events.iter().filter(|e| matches!(e, crate::room::Event::Pop { .. })).count();
        assert_eq!(pops(&room), 0, "nothing popped");
        let fc = room.players.iter().find(|p| p.carrying >= 0).expect("the flag still carried");
        assert!(fc.bot.is_some() && fc.team == 1, "by a red bot");
        let b = room.sim.body(fc.h);
        assert_eq!((b.px, b.py), (x, y), "where the away player was");
        assert_eq!(room.team_count(1, true), balls, "red's balls the same");
        let others = room.players.iter().filter(|p| p.bot.is_some() && p.team == 1 && p.carrying < 0).count();
        assert_eq!(closed_with(&room, AWAY_OUT_MSG), 0);
        // (Play: the team message, no rejoin wait or switch gap)
        let i = room.idx(id).unwrap();
        room.on_message(id, &json!({ "t": "team", "team": 1 }));
        let _ = i;
        let start = room.tick;
        while team_of(&room, "P0") == Some(0) && room.tick - start <= super::super::joinplace::JOIN_WAIT_TICKS + 1 {
            room.tick += 1;
            room.join_wait_tick();
        }
        assert_eq!(team_of(&room, "P0"), Some(1), "seated again");
        let me = &room.players[room.idx(id).unwrap()];
        assert!(me.alive, "on a ball");
        if others == 0 {
            assert!(me.carrying >= 0, "on the carrier's ball, the flag with it");
            let b = room.sim.body(me.h);
            assert_eq!((b.px, b.py), (x, y));
        } else {
            assert_eq!(me.carrying, -1, "a calm bot's ball, not the carrier's");
            assert!(room.players.iter().any(|p| p.team == 1 && p.carrying >= 0), "the flag still carried on red");
        }
        assert_eq!(pops(&room), 0, "still nothing popped");
        assert_eq!(room.team_count(1, true), balls);
    }

    /// the words' codes for the page; the test timers are off unless the process's own environment says so
    #[test]
    fn away_codes_and_timers() {
        assert_eq!(close_code(AWAY_OUT_MSG), Some("away.out"));
        assert_eq!(close_code(AWAY_CLOSED_MSG), Some("away.closed"));
        assert_eq!(close_code(IDLE_OUT_MSG), None);
        assert!(AWAY.warn < AWAY.out && AWAY_FAST.warn < AWAY_FAST.out);
        if std::env::var("TB_AWAY_FAST").is_err() {
            assert_eq!(away_rule().out, AWAY.out);
        }
    }
}
