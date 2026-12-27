//! Clutch time (shared/clutch.ts; room.ts clutchTick, eggball.ts clutchHeld): when the clock runs out with one team a
//! point behind and that team holding what could tie it (capture the flag: a ball of theirs carries a flag; neutral flag:
//! the flag; Eggball: the egg in play, or in the air from their throw while it is still a live throw, as fast as an
//! interception needs), play goes on until that ends, at most CLUTCH_TICKS after the buzzer; then the buzzer as ever on
//! the score at that moment. Never Frisbee, Basketball, hold-time games, 3 or 4 teams, or a mode with its own buzzer
//! (Reach the goal on a flag map). The clock stays at the buzzer (phase_ends); the state's `clutch` is the hard cap's tick.
//! A rule (`clutch`, on by default; a custom game can switch it off).
use super::*;

/// compare's CLUTCH_OFF=1: the room plays as before clutch time, whatever the rules say (a recording made before it)
pub static OFF: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// shared/clutch.ts CLUTCH_TICKS: 30 s
pub const CLUTCH_TICKS: u32 = 30 * 60;

/// clutchMode: the map modes that play it (none is capture the flag)
fn clutch_mode(mode: Option<&str>) -> bool {
    matches!(mode, None | Some("ctf") | Some("nf") | Some("egg"))
}

/// clutchBehind: the team one point behind, or 0
fn behind(score: [u32; 2]) -> u8 {
    if score[0] + 1 == score[1] {
        1
    } else if score[1] + 1 == score[0] {
        2
    } else {
        0
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// eggball.ts clutchHeld: this team holds the egg in play, or it's in the air from this team's throw and still a
    /// live throw; never Frisbee or Basketball, the goal pause or the huddle
    fn egg_clutch_held(&self, team: u8) -> bool {
        let Some(e) = self.eggs.egg.as_ref() else { return false };
        if e.disc || e.hoop || e.st.phase != egg::Phase::Play {
            return false;
        }
        if e.st.holder != 0 {
            return self.idx(e.st.holder).map_or(false, |k| self.players[k].team == team && self.players[k].alive);
        }
        if !e.in_flight() || !self.sim.body(e.h).active || self.idx(e.st.thrower).map_or(true, |k| self.players[k].team != team) {
            return false;
        }
        let b = self.sim.body(e.h);
        js_hypot(b.vx, b.vy) >= egg::live_throw_speed()
    }
    /// room.ts clutchTick, each tick at or past the buzzer in play: true to play on
    pub(crate) fn clutch_tick(&mut self, both: bool) -> bool {
        let on = both
            && !OFF.load(std::sync::atomic::Ordering::Relaxed)
            && self.goal.is_none()
            && self.hold_win() == 0
            && self.n_teams() <= 2
            && clutch_mode(self.map_def["mode"].as_str())
            && rules::on(&self.settings["rules"], "clutch");
        let team = behind(self.score);
        let holds = |r: &Room| {
            if r.eggs.egg.is_some() {
                r.egg_clutch_held(team)
            } else {
                r.players.iter().any(|p| p.team == team && p.alive && p.carrying >= 0)
            }
        };
        let play = on && !(self.clutch_ends > 0 && self.tick >= self.clutch_ends) && team != 0 && holds(self);
        if !play {
            self.clutch_ends = 0;
            return false;
        }
        if self.clutch_ends == 0 {
            self.clutch_ends = self.tick + CLUTCH_TICKS;
            let who = if self.score[0] < self.score[1] { "Red" } else { "Blue" };
            let what = if self.eggs.egg.is_some() { "has the egg" } else { "has the flag" };
            self.system(&format!("Clutch time. {who} is one behind and {what}."), None);
        }
        true
    }
    /// room.ts phaseTick's first lines: clutch time is over once the clock isn't past the buzzer in play
    pub(crate) fn clutch_clear(&mut self) {
        if self.clutch_ends != 0 && !(self.phase == PHASE_PLAYING && self.phase_ends > 0 && self.tick >= self.phase_ends) {
            self.clutch_ends = 0;
        }
    }
    /// stateMsg's `clutch`: the hard cap's tick while it's on, in play
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn clutch_json(&self, s: &mut Value) {
        if self.phase == PHASE_PLAYING && self.clutch_ends != 0 {
            s["clutch"] = serde_json::json!(self.clutch_ends);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    /// shared/clutch.ts's rule pieces (scripts/clutch-test.ts checks the same)
    #[test]
    fn clutch_rule() {
        assert_eq!(CLUTCH_TICKS, 1800);
        assert!(clutch_mode(None) && clutch_mode(Some("ctf")) && clutch_mode(Some("nf")) && clutch_mode(Some("egg")));
        assert!(!clutch_mode(Some("disc")) && !clutch_mode(Some("mini")) && !clutch_mode(Some("race")) && !clutch_mode(Some("hang")));
        assert_eq!((behind([0, 1]), behind([3, 2]), behind([1, 1]), behind([0, 2])), (1, 2, 0, 0));
        assert!(rules::on(&serde_json::json!({}), "clutch") && !rules::on(&serde_json::json!({ "clutch": 0 }), "clutch"));
    }
}
