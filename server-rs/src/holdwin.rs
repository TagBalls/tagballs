//! Win by hold time (shared/holdWin.ts; room.ts holdWinTick, addPoint, the buzzer, endGame's winner): the team that held
//! a flag longest wins. A map can carry it (MapDef.holdWin: 1 longest, 2 longest or over half: OFM's maps), a custom
//! game's rule `holdWin` overrides the map's (0 the map's, 1 off, 2 longest, 3 over half). While it's on the score is
//! whole seconds held, a capture adds nothing (the flag just goes home), the cap limit and mercy don't apply, nobody can
//! concede and no staff can set the score; at the buzzer the longer hold wins, level holds go to overtime (with someone
//! on each side and the overtime rule on) where the first team ahead wins; 'over half' also ends it the moment a team
//! has held for more than half the game's time.
use super::*;

const TICK_RATE: u32 = 60;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// holdWinOf: 0 off, 1 the longer hold, 2 the longer hold or over half the clock
    pub(crate) fn hold_win(&self) -> u8 {
        let v = js_round(rules::value(&self.settings["rules"], "holdWin"));
        match v as i64 {
            1 => 0,
            2 => 1,
            3 => 2,
            _ => match self.map_def["holdWin"].as_f64() {
                Some(x) if x == 2.0 => 2,
                Some(x) if x == 1.0 => 1,
                _ => 0,
            },
        }
    }
    /// holdLeader: the team (0 red, 1 blue) that held longer, None when level
    fn hold_leader(&self) -> Option<usize> {
        let h = self.hold;
        if h[0] > h[1] { Some(0) } else if h[1] > h[0] { Some(1) } else { None }
    }
    /// holdWinTick (timerTick, after each player's tick): each live carrier's team holds a tick more; the score is whole
    /// seconds held; overtime's first lead, or 'over half', ends it
    pub(crate) fn hold_win_tick(&mut self) {
        let mode = self.hold_win();
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || mode == 0 {
            return;
        }
        for p in &self.players {
            if !p.alive || p.carrying < 0 || !(p.team == 1 || p.team == 2) {
                continue;
            }
            self.hold[(p.team - 1) as usize] += 1;
        }
        self.score = [self.hold[0] / TICK_RATE, self.hold[1] / TICK_RATE];
        let done = if self.phase == PHASE_OVERTIME {
            self.hold_leader().is_some()
        } else {
            // (outrightWinner: over half the time limit, 'half' only)
            let limit = self.time_limit_ticks as f64;
            mode == 2 && limit > 0.0 && (self.hold[0] as f64 > limit / 2.0 || self.hold[1] as f64 > limit / 2.0)
        };
        if done {
            self.end_game();
        }
    }
    /// the buzzer with hold time on: the longer hold wins; level goes to overtime when both sides have someone and the
    /// overtime rule is on, else it ends level (true: hold time decided it)
    pub(crate) fn hold_buzzer(&mut self, both: bool) -> bool {
        if self.hold_win() == 0 {
            return false;
        }
        if self.hold_leader().is_some() || !(both && rules::on(&self.settings["rules"], "overtime")) {
            self.end_game();
        } else {
            self.phase = PHASE_OVERTIME;
            self.phase_ends = 0;
            self.system("Overtime. First to lead on hold time wins.", None);
        }
        true
    }
    /// endGame's winner when hold time decides: the longer hold's team, 0 level
    pub(crate) fn hold_winner(&self) -> Option<u8> {
        (self.hold_win() != 0).then(|| match self.hold_leader() {
            Some(0) => 1,
            Some(_) => 2,
            None => 0,
        })
    }
}
