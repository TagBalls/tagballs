//! The Duel line (TB_QUEUE=duel, a Node room's queue 'duel': host.ts makeRoom with shared/maps DUEL_RULES, room.ts
//! duelLeft and noteDuelLeave, shared/rated.ts DUEL_RATED_RULES and duelForfeits): 1 v 1 capture the flag on the
//! line's maps, ranked as Duels (exactly one person a side, 2 minutes or 3 caps, each player half of it and a minute),
//! no seat-filling bots, no ranked seat holds or takeovers; a player who leaves a duel that was going to count is held
//! for the rejoin window (a minute) with an Expert bot keeping the seat warm: back in time, nothing happened; not back,
//! or the duel ends first, it ends as a forfeit (a win for the one who stayed, "Name left. You win.", the record's
//! `forfeit` and the leaver's row with it). The game's rules (one a side, the time and cap limits) come with the line's
//! base recording, as Node's makeRoom gives them.
//! The OFM line (TB_QUEUE=ofm, the queue 'ofm': host.ts makeRoom with shared/maps OFM_RULES) is the same kind of room
//! (isSoloQueue: no takeovers, no fresh teams, a leaver's forfeit) on OFM's two maps, won by hold time (holdwin.rs),
//! ranked as OFM (OFM_RATED_RULES: 2 minutes of play, no caps rule; a forfeit once 10 seconds are held between the two,
//! OFM_FORFEIT_HOLD) with one difference: a lone player plays a bot while bots fill seats (room.ts balanceBots).
use super::{Room, PHASE_OVERTIME, PHASE_PLAYING};
use serde_json::{json, Value};

/// shared/rated.ts FORFEIT_GRACE_TICKS
const FORFEIT_GRACE_TICKS: u32 = 30 * 60;
/// room.ts REJOIN_WINDOW
pub const REJOIN_WINDOW: u32 = 60 * 60;

/// a duel's leaver while the window runs (room.ts duelLeft)
#[derive(Clone)]
pub struct DuelLeft {
    pub key: String,
    pub id: u8,
    pub user_id: Option<i64>,
    pub name: String,
    pub team: u8,
    pub at: u32,
    pub info: Value,
    pub stats: super::stats::Stats,
    pub stats_off: bool,
    pub bot_id: Option<u8>,
}

#[derive(Default)]
pub struct DuelRoom {
    /// the room's line is the Duel line or the OFM line (room.queue 'duel' or 'ofm': isSoloQueue)
    pub line: bool,
    /// the OFM line (room.queue 'ofm'): seat-filling bots as any public room's (room.ts balanceBots' duel is false)
    pub ofm: bool,
    pub left: Option<DuelLeft>,
    /// the game just ended as a forfeit: its leaver, for the record
    pub ended: Option<DuelLeft>,
}

/// shared/rated.ts QueueRules
pub struct Rules {
    pub per_side: usize,
    pub exact: bool,
    pub min_ticks: u32,
    pub min_caps: u32,
    pub min_share: f64,
    pub min_play_ticks: u32,
}
/// RATED_RULES (capture the flag, neutral flag) and DUEL_RATED_RULES
pub const RATED_RULES: Rules = Rules { per_side: 2, exact: false, min_ticks: 3 * 60 * 60, min_caps: 3, min_share: 0.5, min_play_ticks: 120 * 60 };
pub const DUEL_RULES: Rules = Rules { per_side: 1, exact: true, min_ticks: 2 * 60 * 60, min_caps: 3, min_share: 0.5, min_play_ticks: 60 * 60 };
/// OFM_RATED_RULES: exactly 1 v 1, 2 minutes of play; caps never make it a real game (minCaps Infinity)
pub const OFM_RULES: Rules = Rules { min_caps: u32::MAX, ..DUEL_RULES };
/// rated.ts OFM_FORFEIT_HOLD: seconds held between the two that make an OFM game one a leave forfeits
const OFM_FORFEIT_HOLD: u32 = 10;
/// EGG_RATED_RULES: Ranked Eggball (eggline.rs) counts with 4 or more people a side, else as RATED_RULES
pub const EGG_RULES: Rules = Rules { per_side: 4, ..RATED_RULES };
/// rulesFor(queue) by the rated queue's name
pub fn rules_for(queue: &Value) -> &'static Rules {
    match queue.as_str() {
        Some("duel") => &DUEL_RULES,
        Some("ofm") => &OFM_RULES,
        Some("egg") => &EGG_RULES,
        _ => &RATED_RULES,
    }
}

fn mins(ticks: u32) -> String {
    let m = ticks as f64 / 3600.0;
    format!("{} minute{}", m, if m == 1.0 { "" } else { "s" })
}
/// shared/rated.ts whyFor
pub fn why_for(code: &str, r: &Rules) -> String {
    match code {
        "side" => if r.per_side == 1 { "Needs an opponent to be ranked".into() } else { format!("Needs {} players a side to be ranked", r.per_side) },
        "crowd" => format!("{} {} v {} only: not ranked", if r.min_caps == OFM_RULES.min_caps { "OFM is" } else { "Duels are" }, r.per_side, r.per_side),
        // (a queue with no caps rule, OFM's: the time alone)
        "pending" if r.min_caps == u32::MAX => format!("Ranked once it runs {}", mins(r.min_ticks)),
        "pending" => format!("Ranked once it runs {} or someone caps {}", mins(r.min_ticks), r.min_caps),
        "short" => format!("You played under {}: this one didn't count", mins(r.min_play_ticks)),
        _ if r.min_caps == u32::MAX => format!("Too short: ranked games run {}", mins(r.min_ticks)),
        _ => format!("Too short: ranked games run {} or reach {} caps", mins(r.min_ticks), r.min_caps),
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// rulesFor(ratedQueue)
    pub(crate) fn rated_rules(&self) -> &'static Rules {
        rules_for(&self.rated_queue())
    }
    /// isSoloRated(ratedQueue): a leaver forfeits, no stand-in seat for the line
    pub(crate) fn solo_rated(&self) -> bool {
        self.duel.line && matches!(self.rated_queue().as_str(), Some("duel") | Some("ofm"))
    }
    /// shared/rated.ts duelForfeits for a leaver and their foe
    fn duel_forfeits(&self, played: [u32; 2]) -> bool {
        if !self.solo_rated() {
            return false;
        }
        // (OFM's score is seconds held: OFM_FORFEIT_HOLD of them between the two, like a duel's first cap)
        let caps = self.score[0] + self.score[1];
        if if self.duel.ofm { caps >= OFM_FORFEIT_HOLD } else { caps > 0 } {
            return true;
        }
        if self.tick - self.next.game_start < FORFEIT_GRACE_TICKS {
            return false;
        }
        played[0].min(played[1]) >= DUEL_RULES.min_play_ticks
    }
    /// holdSecs for a duel: the rejoin window when leaving now would forfeit, else 0
    pub(crate) fn duel_hold_secs(&self, i: usize) -> u32 {
        let p = &self.players[i];
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || self.is_private || self.custom_game() {
            return 0;
        }
        let Some(foe) = self.players.iter().find(|o| o.bot.is_none() && o.team != 0 && o.team != p.team) else { return 0 };
        if self.duel_forfeits([p.ext.stats.play_ticks, foe.ext.stats.play_ticks]) { REJOIN_WINDOW / 60 } else { 0 }
    }
    /// noteDuelLeave: a person leaving a duel that was going to count (removePlayer, after their seat's other rules)
    pub(crate) fn note_duel_leave(&mut self, i: usize) {
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 || self.is_private || self.duel.left.is_some() || !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) || self.custom_game() {
            return;
        }
        let Some(key) = p.ext.key.clone() else { return };
        let Some(foe) = self.players.iter().find(|o| o.bot.is_none() && o.team != 0 && o.team != p.team) else { return };
        let foe_id = foe.id;
        if !self.duel_forfeits([p.ext.stats.play_ticks, foe.ext.stats.play_ticks]) {
            return;
        }
        let id = p.id;
        let Some(info) = self.players_json().as_array().and_then(|a| a.iter().find(|x| x["id"] == json!(id))).cloned() else { return };
        let p = &self.players[i];
        let (name, team) = (p.name.clone(), p.team);
        self.duel.left = Some(DuelLeft { key: key.clone(), id, user_id: p.ext.user_id, name: name.clone(), team, at: self.tick, info, stats: p.ext.stats.clone(), stats_off: p.ext.rec.stats_off, bot_id: None });
        self.tell(foe_id, &format!("{name} left. If they're not back in a minute, you win."));
        // (a bot keeps the seat warm meanwhile)
        if let Some(bot) = self.stand_in(team, &key, &name) {
            if let Some(d) = self.duel.left.as_mut() {
                d.bot_id = Some(bot);
            }
        }
    }
    /// addPlayer: back in the duel they left (their rejoin, recentLeft): no forfeit, the stand-in goes
    pub(crate) fn duel_back(&mut self, key: Option<&str>) {
        let Some(d) = self.duel.left.as_ref() else { return };
        if key != Some(d.key.as_str()) {
            return;
        }
        let bot = d.bot_id;
        self.duel.left = None;
        if let Some(b) = bot {
            self.drop_stand_in(b);
        }
    }
    /// the seat held for a duel's leaver: nobody else sits on that side meanwhile
    pub(crate) fn duel_held_team(&self) -> Option<u8> {
        self.duel.left.as_ref().map(|d| d.team)
    }
    pub(crate) fn duel_held_key(&self, key: Option<&str>) -> bool {
        key.is_some() && self.duel.left.as_ref().map(|d| d.key.as_str()) == key
    }
    /// the timers' rule: the leaver didn't come back in the window
    pub(crate) fn duel_due(&self) -> bool {
        self.duel.left.as_ref().map_or(false, |d| (self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) && self.tick - d.at >= REJOIN_WINDOW)
    }
    /// endGame: a leaver not back forfeits, whatever the score (the winner, the line to the one who stayed; the
    /// leaver's row for the result)
    pub(crate) fn duel_end(&mut self) -> Option<(u8, Value, DuelLeft)> {
        let fo = self.duel.left.take()?;
        let winner = if fo.team == 1 { 2 } else { 1 };
        let stayed: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.team == winner).map(|p| p.id).collect();
        for id in stayed {
            self.tell(id, &format!("{} left. You win.", fo.name));
        }
        let mut row = fo.info.clone();
        row["stats"] = Self::stats_plain(&fo.stats);
        Some((winner, row, fo))
    }
    /// the record's forfeit and the leaver's row (records.ts)
    pub(crate) fn duel_record(&self, payload: &mut Value, fo: &DuelLeft) {
        payload["forfeit"] = json!(true);
        if let Some(players) = payload["players"].as_array_mut() {
            players.push(json!({ "id": fo.id, "userId": fo.user_id, "team": fo.team, "stats": Self::stats_plain(&fo.stats), "botTags": 0, "statsOff": fo.stats_off, "forfeit": true }));
        }
    }
}
