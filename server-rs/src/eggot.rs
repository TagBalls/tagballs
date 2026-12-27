use super::*;
use super::egg::Phase;
use super::msgs::team_name;

/// the answer's clock, from the end of its kickoff: 20 s
pub const ANSWER_TICKS: i64 = 20 * 60;
/// tied answers before the next score wins outright
pub const TIE_CAP: u32 = 3;
/// egg.rs BANK_TICKS: a throw in the air when the answer's clock runs out may still land
const BANK_TICKS: i64 = 90;

#[derive(Default, Clone, Debug, PartialEq)]
pub struct EggOt {
    /// this overtime plays the answer rule (set at its start)
    pub on: bool,
    /// the team answering (0: next score) and the lead its Raptor Boat cancels
    pub ans: u8,
    pub lead: u32,
    /// the answer's clock's end tick (0: not running: the goal pause and the kickoff)
    pub ends: i64,
    /// the answering holder was popped (a drop or a tackle)
    pub lost: bool,
    /// tied answers so far
    pub ties: u32,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the rule plays here and now: overtime, Eggball's own egg (not a disc or Basketball), no mini-game, no hold-time win
    pub(crate) fn egg_ot_rule(&self) -> bool {
        self.phase == PHASE_OVERTIME && self.mini.is_none() && self.hold_win() == 0 && self.eggs.egg.as_ref().map_or(false, |e| !e.disc && !e.hoop) && rules::on(&self.settings["rules"], "eggAnswer")
    }
    /// room.rs's overtime start: its first words (the answer rule's, or "Next capture wins.")
    pub(crate) fn egg_ot_start(&mut self) -> &'static str {
        self.eggs.ot = EggOt::default();
        if !self.egg_ot_rule() {
            return "Overtime. Next capture wins.";
        }
        self.eggs.ot.on = true;
        "Overtime. Score to lead, then the other team must answer with a Raptor Boat."
    }
    /// the end: the leader wins (the answering team failed)
    fn egg_ot_over(&mut self, why: &str) {
        let leader = 3 - self.eggs.ot.ans;
        self.system(&format!("{why} {} wins.", team_name(leader)), None);
        self.end_game();
    }
    /// egg.rs egg_goal, first: a plain goal on the answer doesn't count and ends the game (true: refused)
    pub(crate) fn egg_ot_refuse(&mut self, team: u8, points: u32) -> bool {
        if points >= 2 || !self.eggs.ot.on || self.eggs.ot.ans != team || !self.egg_ot_rule() {
            return false;
        }
        self.egg_ot_over("Not a Raptor Boat.");
        true
    }
    /// egg.rs egg_goal's score in overtime: None, the rule doesn't play (the next score wins); else the points it counts
    /// and whether the game ends on it (the cap limit and the mercy rule wait for the answer)
    pub(crate) fn egg_ot_goal(&mut self, team: u8, points: u32) -> Option<(u32, bool)> {
        if !self.eggs.ot.on || !self.egg_ot_rule() {
            return None;
        }
        let ot = &mut self.eggs.ot;
        // (sudden death after TIE_CAP ties; the leader scoring again on the answer, the egg won back)
        if ot.ties >= TIE_CAP || (ot.ans != 0 && team != ot.ans) {
            return Some((points, true));
        }
        if ot.ans == 0 {
            // the first score leads; the side just scored on answers (it kicks off: egg.rs)
            *ot = EggOt { on: true, ans: 3 - team, lead: points, ends: 0, lost: false, ties: ot.ties };
            let line = format!("{} leads. {} must answer with a Raptor Boat.", team_name(team), team_name(3 - team));
            self.system(&line, None);
            return Some((points, false));
        }
        // the answer's Raptor Boat (egg_ot_refuse took the plain goals): level again, next score
        let lead = ot.lead;
        *ot = EggOt { on: true, ans: 0, lead: 0, ends: 0, lost: false, ties: ot.ties + 1 };
        let line = format!("{} ties it with a Raptor Boat. {}", team_name(team), if self.eggs.ot.ties >= TIE_CAP { "Next score wins." } else { "Next score leads." });
        self.system(&line, None);
        Some((lead, false))
    }
    /// egg.rs egg_on_pop: the holder popped in play (not leaving)
    pub(crate) fn egg_ot_popped(&mut self, i: usize) {
        if self.eggs.ot.ans != 0 && self.players[i].team == self.eggs.ot.ans {
            self.eggs.ot.lost = true;
        }
    }
    /// egg.rs egg_after_step, first: out of overtime, forgotten; on the answer, its clock (from the kickoff's end), the
    /// egg lost or the leaders' (true: the game ended)
    pub(crate) fn egg_ot_tick(&mut self) -> bool {
        if self.phase != PHASE_OVERTIME {
            if self.eggs.ot != EggOt::default() {
                self.eggs.ot = EggOt::default();
            }
            return false;
        }
        let ans = self.eggs.ot.ans;
        if ans == 0 || !self.egg_ot_rule() {
            return false;
        }
        let Some(e) = self.eggs.egg.as_ref() else { return false };
        if e.st.phase != Phase::Play {
            return false;
        }
        let t = self.tick as i64;
        let held = (e.st.holder != 0).then(|| self.idx(e.st.holder)).flatten().map_or(0, |k| self.players[k].team);
        // (a throw of theirs still in the air may land its Raptor Boat)
        let flying = e.st.holder == 0 && e.in_flight() && t - e.st.thrown_at < BANK_TICKS && self.idx(e.st.thrower).map_or(false, |k| self.players[k].team == ans);
        if self.eggs.ot.lost {
            self.egg_ot_over(&format!("{} lost the egg.", team_name(ans)));
        } else if held == 3 - ans {
            self.egg_ot_over(&format!("{} took the egg.", team_name(3 - ans)));
        } else if self.eggs.ot.ends == 0 {
            self.eggs.ot.ends = t + ANSWER_TICKS;
            return false;
        } else if t >= self.eggs.ot.ends && !flying {
            self.egg_ot_over("Out of time.");
        } else {
            return false;
        }
        true
    }
    /// egg_ot_json written straight as text into the egg's open object (statemsg.rs state_write)
    pub(crate) fn egg_ot_w(&self, o: &mut super::statemsg::Obj) {
        let ot = &self.eggs.ot;
        if ot.on && self.phase == PHASE_OVERTIME {
            o.obj("ot", |o| {
                o.set("ans", &ot.ans);
                o.set("ends", &ot.ends);
                o.set("ties", &ot.ties);
                o.set("cap", &TIE_CAP);
            });
        }
    }
    /// the state's egg.ot (egg.rs egg_state): only in an overtime that plays the rule
    pub(crate) fn egg_ot_json(&self, v: &mut Value) {
        let ot = &self.eggs.ot;
        if ot.on && self.phase == PHASE_OVERTIME {
            v["ot"] = serde_json::json!({ "ans": ot.ans, "ends": ot.ends, "ties": ot.ties, "cap": TIE_CAP });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// a 1 v 1 Eggball room in overtime at 3-3 (each case its own room), red R and blue B; rules as given
    fn ot_room(rules: Value) -> (Room, usize, usize) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-egg-f-keyterrain.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R", "team": 1 }, { "name": "B", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        room.settings["rules"] = rules;
        assert!(room.eggs.egg.is_some() && room.mini.is_none() && room.hold_win() == 0);
        room.score = [3, 3];
        room.phase = PHASE_OVERTIME;
        let red = room.players.iter().position(|p| p.team == 1).unwrap();
        let blue = room.players.iter().position(|p| p.team == 2).unwrap();
        let _ = room.egg_ot_start();
        (room, red, blue)
    }
    /// the egg in play in this player's hands (what a kickoff's end or a catch leaves)
    fn hold(room: &mut Room, k: usize) {
        let id = room.players[k].id;
        let e = room.eggs.egg.as_mut().unwrap();
        e.st.phase = Phase::Play;
        e.st.holder = id;
    }
    /// red's opening score (plain: 1, a Raptor Boat: 2); blue answers, its clock started
    fn red_leads(room: &mut Room, red: usize, blue: usize, points: u32) {
        let was = room.score;
        room.egg_goal(1, points, vec![red]);
        assert_eq!((room.phase, room.score, room.eggs.ot.ans, room.eggs.ot.lead), (PHASE_OVERTIME, [was[0] + points, was[1]], 2, points));
        hold(room, blue);
        assert!(!room.egg_ot_tick());
        assert_eq!(room.eggs.ot.ends, room.tick as i64 + ANSWER_TICKS);
    }

    #[test]
    fn answer_rule_cases() {
        // a lead of 1 answered by a Raptor Boat: level at 4-4 (it counts the lead), next score again, blue's tie 1
        let (mut r, red, blue) = ot_room(json!({}));
        assert_eq!(r.egg_ot_start(), "Overtime. Score to lead, then the other team must answer with a Raptor Boat.");
        red_leads(&mut r, red, blue, 1);
        r.egg_goal(2, 2, vec![blue, blue]);
        assert_eq!((r.phase, r.score, r.eggs.ot.ans, r.eggs.ot.ties), (PHASE_OVERTIME, [4, 4], 0, 1));
        // a lead of 2 (a Raptor Boat) answered by one: 6-6
        red_leads(&mut r, red, blue, 2);
        r.egg_goal(2, 2, vec![blue, blue]);
        assert_eq!((r.phase, r.score, r.eggs.ot.ties), (PHASE_OVERTIME, [6, 6], 2));
        // the state tells the page
        let mut v = json!({});
        r.egg_ot_json(&mut v);
        assert_eq!(v["ot"], json!({ "ans": 0, "ends": 0, "ties": 2, "cap": TIE_CAP }));

        // a plain goal on the answer: not counted, the game ends, red ahead
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        r.egg_goal(2, 1, vec![blue]);
        assert_eq!((r.phase, r.score), (PHASE_ENDED, [4, 3]));
        assert!(!r.events.iter().any(|e| matches!(e, Event::Cap { team: 2, .. })));

        // a drop (the answering holder popped by a spike): the game ends next tick
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        r.egg_on_pop(blue, "spike", None);
        assert!(r.eggs.ot.lost && r.egg_ot_tick());
        assert_eq!((r.phase, r.score), (PHASE_ENDED, [4, 3]));

        // a turnover (red catches it): over
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        hold(&mut r, red);
        assert!(r.egg_ot_tick());
        assert_eq!(r.phase, PHASE_ENDED);

        // a tackle: the holder popped by red, red has it: over
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        r.egg_on_pop(blue, "tag", Some(red));
        assert!(r.egg_ot_tick());
        assert_eq!(r.phase, PHASE_ENDED);

        // the clock: still on at 19.98 s; at 20 s over, unless blue's throw is in the air (then its 1.5 s)
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        r.tick += ANSWER_TICKS as u32 - 1;
        assert!(!r.egg_ot_tick());
        r.tick += 1;
        assert!(r.egg_ot_tick());
        assert_eq!((r.phase, r.score), (PHASE_ENDED, [4, 3]));

        // the cap: after TIE_CAP tied answers the next score wins at once, a plain one too
        let (mut r, red, blue) = ot_room(json!({}));
        for _ in 0..TIE_CAP {
            red_leads(&mut r, red, blue, 1);
            r.egg_goal(2, 2, vec![blue, blue]);
            assert_eq!(r.phase, PHASE_OVERTIME);
        }
        assert_eq!((r.score, r.eggs.ot.ties), ([6, 6], 3));
        r.egg_goal(2, 1, vec![blue]);
        assert_eq!((r.phase, r.score), (PHASE_ENDED, [6, 7]));

        // a custom game with the rule off: the next score wins (classic sudden death), no state for the page
        let (mut r, red, _) = ot_room(json!({ "eggAnswer": 0 }));
        assert_eq!(r.egg_ot_start(), "Overtime. Next capture wins.");
        r.egg_goal(1, 1, vec![red]);
        assert_eq!((r.phase, r.score), (PHASE_ENDED, [4, 3]));
        let mut v = json!({});
        r.egg_ot_json(&mut v);
        assert!(v.get("ot").is_none());
    }

    /// the answer clock waits for a throw of the answering team still in the air
    #[test]
    fn clock_waits_for_a_throw_in_the_air() {
        let (mut r, red, blue) = ot_room(json!({}));
        red_leads(&mut r, red, blue, 1);
        let bid = r.players[blue].id;
        r.tick += ANSWER_TICKS as u32 - 30;
        {
            let e = r.eggs.egg.as_mut().unwrap();
            e.st.holder = 0;
            e.st.thrower = bid;
            e.st.thrown_at = r.tick as i64;
            e.test_set_flight(true);
        }
        r.tick += 30;
        assert!(!r.egg_ot_tick(), "the throw is in the air");
        r.tick += BANK_TICKS as u32;
        assert!(r.egg_ot_tick());
        assert_eq!(r.phase, PHASE_ENDED);
    }
}
