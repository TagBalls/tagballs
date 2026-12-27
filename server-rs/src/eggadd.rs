use super::*;
use super::egg::Phase;

/// at most a minute added a half
pub const CAP_SECS: u32 = 60;

#[derive(Default, Clone, Debug, PartialEq)]
pub struct EggAdd {
    /// the game these counts belong to (its game_start; a new game starts them again)
    pub game: u32,
    /// the half being counted (egg.rs st.half) and its stopped ticks so far
    pub half: u8,
    pub stop: u32,
    /// added time given in the first and the second half (Some once its mark is reached: the ticks added)
    pub first: Option<u32>,
    pub second: Option<u32>,
    /// the tick the current added time ends (0: none yet)
    pub ends: u32,
}

/// the stopped ticks as added time: whole seconds (nearest), at most CAP_SECS
fn added_ticks(stop: u32) -> u32 {
    ((stop + 30) / 60).min(CAP_SECS) * 60
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the rule plays in this game: in play, with halves
    fn egg_add_on(&self) -> bool {
        self.phase == PHASE_PLAYING && self.egg_halves()
    }
    /// this game's counts (a new game, or a map switch that kept the clock, starts them again)
    fn egg_add_fresh(&mut self) {
        if self.eggs.add.game != self.next.game_start {
            self.eggs.add = EggAdd { game: self.next.game_start, ..EggAdd::default() };
        }
    }
    /// egg.rs egg_after_step, first: a tick of this half the egg was not live (the pause, the huddle, a kickoff) is
    /// counted, unless added time is running
    pub(crate) fn egg_add_count(&mut self) {
        if !self.egg_add_on() {
            return;
        }
        self.egg_add_fresh();
        let Some(e) = self.eggs.egg.as_ref() else { return };
        let (half, live) = (e.st.half.max(1), e.st.phase == Phase::Play);
        let a = &mut self.eggs.add;
        if a.half != half {
            a.half = half;
            a.stop = 0;
        }
        if !live && self.tick >= a.ends {
            a.stop += 1;
        }
    }
    /// egg.rs egg_half_time at the half's mark: true while the first half's added time runs (half time waits)
    pub(crate) fn egg_add_half(&mut self) -> bool {
        if !self.egg_add_on() {
            return false;
        }
        self.egg_add_fresh();
        let a = &mut self.eggs.add;
        if a.first.is_none() {
            let n = added_ticks(if a.half <= 1 { a.stop } else { 0 });
            a.first = Some(n);
            if n == 0 {
                return false;
            }
            a.ends = self.tick + n;
            // (the second half keeps its full length)
            if self.phase_ends > 0 {
                self.phase_ends += n;
            }
        }
        self.tick < self.eggs.add.ends
    }
    /// room.rs at the buzzer, first: the second half's added time starts (true: the buzzer moved, play on)
    pub(crate) fn egg_add_buzzer(&mut self) -> bool {
        if !self.egg_add_on() {
            return false;
        }
        self.egg_add_fresh();
        let a = &mut self.eggs.add;
        if a.second.is_some() {
            return false;
        }
        let n = added_ticks(if a.half == 2 { a.stop } else { 0 });
        a.second = Some(n);
        if n == 0 {
            return false;
        }
        a.half = 2;
        a.ends = self.phase_ends + n;
        self.phase_ends = a.ends;
        true
    }
    /// egg_add_json written straight as text into the egg's open object (statemsg.rs state_write)
    pub(crate) fn egg_add_w(&self, o: &mut super::statemsg::Obj) {
        let a = &self.eggs.add;
        if a.ends > self.tick && self.egg_add_on() && a.game == self.next.game_start {
            let n = if a.second.map_or(false, |n| n > 0) { a.second } else { a.first };
            o.obj("add", |o| {
                o.set("h", &a.half.max(1));
                o.set("n", &(n.unwrap_or(0) / 60));
                o.set("ends", &a.ends);
            });
        }
    }
    /// the state's `egg.add` while added time runs
    pub(crate) fn egg_add_json(&self, v: &mut Value) {
        let a = &self.eggs.add;
        if a.ends > self.tick && self.egg_add_on() && a.game == self.next.game_start {
            let n = if a.second.map_or(false, |n| n > 0) { a.second } else { a.first };
            v["add"] = serde_json::json!({ "h": a.half.max(1), "n": n.unwrap_or(0) / 60, "ends": a.ends });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn room(time_min: u32) -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-egg-f-keyterrain.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }, { "name": "R2", "team": 1 }, { "name": "B1", "team": 2 }, { "name": "B2", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2, 2]).expect("map engine");
        room.time_limit_ticks = time_min * 3600;
        room
    }
    /// steps the egg and the clock tick by tick (egg_after_step and the room's buzzer test, as the room's step does)
    fn run(r: &mut Room, ticks: u32) {
        for _ in 0..ticks {
            r.tick += 1;
            r.egg_after_step();
            if r.phase == PHASE_PLAYING && r.phase_ends > 0 && r.tick >= r.phase_ends && !r.egg_add_buzzer() {
                r.phase = PHASE_ENDED;
            }
        }
    }
    fn start(r: &mut Room) {
        r.phase = PHASE_COUNTDOWN;
        r.phase_ends = r.tick + 1;
        r.egg_after_step();
        r.tick = r.phase_ends;
        r.phase = PHASE_PLAYING;
        r.next.game_start = r.tick;
        r.phase_ends = r.tick + r.time_limit_ticks;
    }

    #[test]
    fn added_ticks_round_and_cap() {
        assert_eq!((added_ticks(0), added_ticks(29), added_ticks(30), added_ticks(480), added_ticks(10_000)), (0, 0, 60, 480, CAP_SECS * 60));
    }

    /// a 2 minute game: the first kickoff's 8 s stop is added before half time; a score in the second half adds its 8 s
    /// (and the half-time stop's 8 s) before the buzzer; the state says so while it runs; the second half keeps 60 s
    #[test]
    fn stops_are_added_at_the_end_of_each_half() {
        let mut r = room(2);
        start(&mut r);
        let (g0, end0) = (r.next.game_start, r.phase_ends);
        // (the first kickoff: 3 s pause and 5 s huddle, nobody live)
        run(&mut r, 3599);
        assert_eq!(r.eggs.egg.as_ref().unwrap().st.half, 1);
        assert_eq!(r.eggs.add.stop, 480);
        run(&mut r, 1);
        assert_eq!((r.eggs.add.first, r.eggs.add.ends, r.phase_ends), (Some(480), g0 + 3600 + 480, end0 + 480));
        let v = r.egg_state().unwrap();
        assert_eq!(v["add"], serde_json::json!({ "h": 1, "n": 8, "ends": g0 + 4080 }));
        assert_eq!(v["half"], 1);
        // (added time runs, then half time)
        run(&mut r, 479);
        assert_eq!(r.eggs.egg.as_ref().unwrap().st.half, 1);
        run(&mut r, 1);
        assert_eq!(r.eggs.egg.as_ref().unwrap().st.half, 2);
        assert!(r.egg_state().unwrap().get("add").is_none());
        assert_eq!(r.phase_ends - r.tick, 3600);
        // (a score in the second half: its pause and huddle too)
        run(&mut r, 1200);
        let red = r.players.iter().position(|p| p.team == 1).unwrap();
        r.egg_goal(1, 1, vec![red]);
        run(&mut r, 2400);
        assert_eq!((r.phase, r.eggs.add.stop), (PHASE_PLAYING, 960));
        assert_eq!(r.eggs.add.second, Some(960));
        assert_eq!(r.phase_ends, end0 + 480 + 960);
        assert_eq!(r.egg_state().unwrap()["add"]["n"], 16);
        run(&mut r, 959);
        assert_eq!(r.phase, PHASE_PLAYING);
        run(&mut r, 1);
        assert_eq!(r.phase, PHASE_ENDED);
    }

    /// at most CAP_SECS a half; no clock, Frisbee or Basketball: nothing added
    #[test]
    fn capped_and_eggball_with_a_clock_only() {
        let mut r = room(10);
        start(&mut r);
        r.eggs.add = EggAdd { game: r.next.game_start, half: 1, stop: 100 * 60, ..EggAdd::default() };
        r.tick = r.next.game_start + 5 * 3600 - 1;
        r.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        r.eggs.egg.as_mut().unwrap().st.half = 1;
        run(&mut r, 1);
        assert_eq!(r.eggs.add.first, Some(CAP_SECS * 60));
        let mut r = room(0);
        start(&mut r);
        run(&mut r, 600);
        assert_eq!(r.eggs.add, EggAdd::default());
        assert!(!r.egg_add_buzzer());
    }
}
