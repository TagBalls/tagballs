//! Minimum ping (RoomSettings.minPing, custom games: room.ts holdPlan and holdTicks, shared/groups.ts cleanMinPing): a
//! person whose round trip is under the host's floor has their inputs run later by the difference, so the loop from
//! seeing the game to their keys landing is the floor's. The round trip is the median of their last five pings (the
//! page's word, `rtt`), or of the room's own measures once it has some (floods.rs pq_echo; the page's word can only
//! lower it). The hold moves only by 2 ticks or more, at once when the floor changes; each tick of change is one tick
//! with no step of their inputs (growing) or two (shrinking): net.rs step_room. Each pong carries the hold (`hold`), so
//! the page's prediction runs their keys on the tick the room does.
use super::*;
use serde_json::{json, Value};
use crate::ticknum::{Num, Tick};

/// shared/groups.ts MIN_PING_MAX (ms)
pub const MIN_PING_MAX: f64 = 300.0;

/// cleanMinPing: a number to the nearest 10 ms, 0 to MIN_PING_MAX; anything else 0
pub fn clean_min_ping(v: &Value) -> Option<f64> {
    let v = v.as_f64().filter(|v| v.is_finite())?;
    Some((js_round(v / 10.0) * 10.0).clamp(0.0, MIN_PING_MAX))
}

/// holdPlan's sum: the hold (ticks) a floor calls for from these round trips, given the one planned now
pub fn hold_want(floor: f64, rtts: &[f64], srtts: &[f64], now: Option<Tick>, force: bool) -> Tick {
    if floor == 0.0 || (rtts.is_empty() && srtts.is_empty()) {
        return Tick::ZERO;
    }
    let med = |a: &[f64]| {
        let mut s = a.to_vec();
        s.sort_by(|x, y| x.total_cmp(y));
        s[s.len() >> 1]
    };
    let mid = if srtts.is_empty() { med(rtts) } else if rtts.is_empty() { med(srtts) } else { med(rtts).min(med(srtts)) };
    // (rounded up, as room.ts: rounded to the nearest, a report a few ms long made the hold a tick short)
    let want = Tick::from_ms_ceil(floor - mid);
    // (a change of under 2 ticks either way keeps the hold)
    match now {
        Some(h) if !force && want.max(h) - want.min(h) < Tick::from_wire(2) && want.is_zero() == h.is_zero() => h,
        _ => want,
    }
}

pub fn hold_step(hold: Num, want: Num) -> (u32, Num) {
    if hold < want {
        (0, hold + Num::ONE)
    } else if hold > want {
        (2, hold - Num::ONE)
    } else {
        (1, hold)
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.holdPlan: a ping's round trip (rtt > 0) noted, then the hold the floor calls for
    pub(crate) fn hold_plan(&mut self, i: usize, rtt: Option<f64>, force: bool) {
        let floor = if self.is_private && self.players[i].bot.is_none() { self.settings["minPing"].as_f64().unwrap_or(0.0) } else { 0.0 };
        // (round trips and holds: nothing the players list reads; every ping, so no mark: msgs.rs ExtCell)
        let e = self.players[i].ext.quiet();
        if let Some(r) = rtt {
            if e.rtts.len() > 4 {
                e.rtts.drain(..e.rtts.len() - 4);
            }
            e.rtts.push(r.min(2000.0));
        }
        let want = hold_want(floor, &e.rtts, &e.srtts, e.hold_want, force);
        // (no floor or no round trip yet: none, as room.ts sets holdWant 0)
        e.hold_want = Some(want);
    }
    /// Room.holdTicks for the player with id `id` (net.rs): how many of their input ticks run this tick
    pub fn hold_steps(&mut self, id: u8) -> u32 {
        let Some(i) = self.index_of(id) else { return 1 };
        // (every tick a seat's inputs run: no mark, as hold_plan)
        let want = crate::ticknum::rate(self).nums(self.players[i].ext.hold_want.unwrap_or(Tick::ZERO));
        let e = self.players[i].ext.quiet();
        let (n, h) = hold_step(e.hold, want);
        e.hold = h;
        n
    }
    /// hold_steps without its change: how many of the player's input ticks the next tick runs (keysahead.rs)
    pub fn hold_steps_peek(&self, id: u8) -> u32 {
        let Some(i) = self.index_of(id) else { return 1 };
        let e = &self.players[i].ext;
        hold_step(e.hold, crate::ticknum::rate(self).nums(e.hold_want.unwrap_or(Tick::ZERO))).0
    }
    /// the pong's `hold` for player `id` (0: none)
    pub fn input_hold_of(&self, id: u8) -> Tick {
        self.index_of(id).map_or(Tick::ZERO, |i| self.players[i].ext.hold_want.unwrap_or(Tick::ZERO))
    }
    /// hostSettings' minimum ping: a new floor plans everyone's hold again at once
    pub(crate) fn set_min_ping(&mut self, v: f64) {
        if v == self.settings["minPing"].as_f64().unwrap_or(0.0) {
            return;
        }
        if v > 0.0 {
            self.settings["minPing"] = json!(v);
        } else if let Some(o) = self.settings.as_object_mut() {
            o.remove("minPing");
        }
        for i in 0..self.players.len() {
            self.hold_plan(i, None, true);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn as_room_ts() {
        // (a 20 ms page at a 100 ms floor: 80 ms, 4.8 ticks, rounded up)
        assert_eq!(hold_want(100.0, &[20.0], &[], None, false), Tick::from_wire(5));
        // (the room's own measure lowers it; a change under 2 ticks keeps the hold, a change to or from none doesn't)
        assert_eq!(hold_want(100.0, &[20.0], &[2.0], Some(Tick::from_wire(5)), false), Tick::from_wire(5));
        assert_eq!(hold_want(100.0, &[20.0], &[2.0], Some(Tick::from_wire(5)), true), Tick::from_wire(6));
        assert_eq!(hold_want(100.0, &[100.0], &[], Some(Tick::from_wire(1)), false), Tick::from_wire(0));
        assert_eq!(hold_want(100.0, &[150.0], &[], Some(Tick::from_wire(1)), false), Tick::from_wire(0));
        assert_eq!(hold_want(0.0, &[20.0], &[], Some(Tick::from_wire(5)), false), Tick::from_wire(0));
        assert_eq!(hold_want(100.0, &[], &[], Some(Tick::from_wire(5)), false), Tick::from_wire(0));
        // (the median of five)
        assert_eq!(hold_want(300.0, &[10.0, 200.0, 40.0, 20.0, 30.0], &[], None, false), Tick::from_wire(17));
        assert_eq!(hold_step(Num::from_wire(0), Num::from_wire(3)), (0, Num::from_wire(1)));
        assert_eq!(hold_step(Num::from_wire(3), Num::from_wire(1)), (2, Num::from_wire(2)));
        assert_eq!(hold_step(Num::from_wire(2), Num::from_wire(2)), (1, Num::from_wire(2)));
        assert_eq!(clean_min_ping(&json!(84)), Some(80.0));
        assert_eq!(clean_min_ping(&json!(999)), Some(300.0));
        assert_eq!(clean_min_ping(&json!(-5)), Some(0.0));
        assert_eq!(clean_min_ping(&json!("80")), None);
    }
}
