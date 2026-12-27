use super::*;

/// the count: 3 s
pub(crate) const COUNT_TICKS: u32 = 3 * 60;
/// a count's entry is kept this long past its zero for the seat that takes it (join_wait_tick runs before the bots'
/// balance), then dropped
const COUNT_KEEP: u32 = 60;

/// a ball counting down to its takeover
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct TakeCount {
    pub ball: u8,
    pub until: u32,
    /// the person who takes it from watching (0: none, a hold count)
    pub by: u8,
    pub hold: bool,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// join-count on in this room and a game played
    pub(crate) fn count_here(&self) -> bool {
        self.seats.count_on && self.live()
    }
    /// start a count on `ball`: everyone sees 3 2 1 on it (the event), until the returned tick
    pub(crate) fn count_start(&mut self, ball: u8, by: u8, hold: bool) -> u32 {
        let until = self.tick + COUNT_TICKS;
        self.seats.counts.retain(|c| c.ball != ball);
        self.seats.counts.push(TakeCount { ball, until, by, hold });
        self.events.push(Event::Json(format!("{{\"k\":\"takeCount\",\"id\":{ball},\"until\":{until}{}}}", if hold { ",\"h\":1" } else { "" })));
        until
    }
    /// the count person `by` waited on is called off (they went back, left, or the game stopped): the page drops it
    pub(crate) fn count_cancel_by(&mut self, by: u8) {
        if by == 0 {
            return;
        }
        let gone: Vec<u8> = self.seats.counts.iter().filter(|c| c.by == by && c.until > self.tick).map(|c| c.ball).collect();
        self.seats.counts.retain(|c| c.by != by);
        for ball in gone {
            self.events.push(Event::Json(format!("{{\"k\":\"takeCount\",\"id\":{ball},\"until\":0}}")));
        }
    }
    /// the ball counted for person `pid` (taken off the list): the bots' balance gives them that one
    pub(crate) fn count_take_for(&mut self, pid: u8) -> Option<u8> {
        let k = self.seats.counts.iter().position(|c| c.by == pid)?;
        Some(self.seats.counts.remove(k).ball)
    }
    /// each tick before the balls move: a ball holding still for its count gets no keys; old entries go
    pub(crate) fn count_tick(&mut self) {
        if self.seats.counts.is_empty() {
            return;
        }
        let t = self.tick;
        self.seats.counts.retain(|c| c.until + COUNT_KEEP > t);
        for c in self.seats.counts.clone() {
            if !c.hold || c.until <= t {
                continue;
            }
            if let Some(i) = self.idx(c.ball) {
                self.players[i].keys = 0;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    /// a public 4 v 4 on flat-ctf, one person on red, bots on the rest, played on into the game (joinplace.rs tests'
    /// started), join-count on as net.rs turns it on (`on`)
    fn started(on: bool) -> Room {
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["settings"] = json!({ "teamSize": 4, "timeLimitMin": 10, "capLimit": 0, "mercy": 0, "bots": true });
        base["timeLimitMin"] = json!(10);
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut room = Room::from_map(&map, &base, &[]).expect("map engine");
        room.seats.count_on = on;
        room.join("Red1", None, Some(1), Some("g:r1".into()), false).unwrap();
        let mut n = 0;
        while room.phase != PHASE_PLAYING && n < 60 * 30 {
            room.step();
            n += 1;
        }
        for _ in 0..30 {
            room.step();
        }
        assert_eq!(room.phase, PHASE_PLAYING);
        room
    }
    /// the takeCount events this tick's list holds: (ball, until, hold)
    fn counts(room: &Room) -> Vec<(u8, u32, bool)> {
        room.events.iter().filter_map(|e| if let Event::Json(j) = e { serde_json::from_str::<Value>(j).ok() } else { None }).filter(|v| v["k"] == "takeCount").map(|v| (v["id"].as_u64().unwrap() as u8, v["until"].as_u64().unwrap() as u32, v["h"] == 1)).collect()
    }
    fn spares(room: &Room) -> Vec<(u8, u8)> {
        room.events.iter().filter_map(|e| if let Event::Spare { id, from, .. } = e { Some((*id, *from)) } else { None }).collect()
    }

    /// a person joining blue from watching: the bot they will take counts 3 s for everyone while it plays on, and at
    /// zero (not before) they take that same ball; control: join-count off, no count, seated within the old wait
    #[test]
    fn a_join_from_watching_counts_first() {
        for on in [true, false] {
            let mut room = started(on);
            let w = room.join("Joiner", None, Some(0), Some("g:j".into()), false).unwrap();
            room.events.clear();
            let i = room.idx(w).unwrap();
            room.set_team(i, 2, false);
            let c = counts(&room);
            if !on {
                assert!(c.is_empty(), "control: no count");
                continue;
            }
            assert_eq!(c.len(), 1, "one count: {c:?}");
            let (ball, until, hold) = c[0];
            assert!(!hold, "the bot plays on while it counts");
            assert_eq!(until, room.tick + COUNT_TICKS);
            assert!(room.players.iter().any(|p| p.id == ball && p.bot.is_some() && p.team == 2), "on a blue bot");
            let mut took = None;
            while room.tick < until + 2 {
                room.events.clear();
                room.step();
                if room.players[room.idx(w).unwrap()].team != 0 {
                    took = Some((room.tick, spares(&room).into_iter().find(|s| s.0 == w)));
                    break;
                }
            }
            let (at, spare) = took.expect("seated by zero and a tick");
            assert!(at >= until, "watching till zero: seated at {at}, zero {until}");
            assert_eq!(room.players[room.idx(w).unwrap()].team, 2);
            assert!(room.idx(ball).is_none(), "the counted bot is the one that went");
            // (a live bot's ball: the hand-over event names it; a popped one hands over nothing to show)
            if let Some(s) = spare {
                assert_eq!(s.1, ball, "the counted ball is the one taken");
            }
        }
    }

    /// waiting, the person goes back (or leaves): the count is called off for everyone, nobody is seated
    #[test]
    fn going_back_calls_it_off() {
        let mut room = started(true);
        let w = room.join("Joiner", None, Some(0), Some("g:j".into()), false).unwrap();
        let i = room.idx(w).unwrap();
        room.set_team(i, 2, false);
        let ball = room.seats.counts[0].ball;
        room.events.clear();
        let i = room.idx(w).unwrap();
        room.remove_player(i);
        // (said with the leave, in this tick's events; the next step starts a new list)
        let called = counts(&room);
        room.step();
        assert!(called.contains(&(ball, 0, false)), "called off: {called:?}");
        assert!(room.seats.counts.is_empty());
    }

    /// a person away: the bot that takes their ball counts on it with the ball still (keys none), then plays
    #[test]
    fn a_bot_taking_an_away_ball_holds_still_and_counts() {
        let mut room = started(true);
        let me = room.players.iter().find(|p| p.name == "Red1").unwrap().id;
        let i = room.idx(me).unwrap();
        room.events.clear();
        assert!(room.bot_takes_ball(i));
        let c = counts(&room);
        assert_eq!(c.len(), 1, "{c:?}");
        let (bot, until, hold) = c[0];
        assert!(hold);
        let b = room.idx(bot).unwrap();
        assert!(room.players[b].bot.is_some());
        room.players[b].keys = 0xff;
        room.count_tick();
        assert_eq!(room.players[room.idx(bot).unwrap()].keys, 0, "held still while counting");
        room.tick = until;
        room.players[b].keys = 0xff;
        room.count_tick();
        assert_eq!(room.players[room.idx(bot).unwrap()].keys, 0xff, "plays at zero");
    }

    /// join-count off (a recording, the page's own room): a bot's takeover holds nothing and says nothing
    #[test]
    fn off_nothing_counts() {
        let mut room = started(false);
        let me = room.players.iter().find(|p| p.name == "Red1").unwrap().id;
        let i = room.idx(me).unwrap();
        room.events.clear();
        assert!(room.bot_takes_ball(i));
        assert!(counts(&room).is_empty() && room.seats.counts.is_empty());
    }
}
