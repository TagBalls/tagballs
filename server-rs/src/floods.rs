//! Room floods (room.ts voteLine, listFlip and the ping's echo, sec-room-floods): a vote's "<name> voted to ..." line
//! once per kind a game and never from a muted player (the vote itself counts as before); the join queue's changes
//! limited to 8 in 5 s a player; and the round trip the room measures itself. A counted ping (one with `rtt`) asks the
//! page to echo the pong's `at` (`q: 1`, one waiting at a time, given up after 5 s); the echo ('pq') is a sample, the
//! scoreboard's ping is the median of the last five once there is one, and the page's own word only before that.
use super::*;

/// a probe's echo, given up after this long (ms)
const PROBE_WAIT_MS: f64 = 5000.0;
/// the list changes a player may make in LIST_FLIP_MS
const LIST_FLIPS: usize = 8;
const LIST_FLIP_MS: f64 = 5000.0;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.voteLine: `kind` is 'skip', 'revote', 'more', 'chill', 'ready' or 'skipWait'
    pub(crate) fn vote_line(&mut self, i: usize, kind: &str, text: &str) {
        let k = format!("{kind}:{}", self.players[i].id);
        if self.next.vote_said.contains(&k) || self.players[i].ext.muted_until > self.now_ms {
            return;
        }
        self.next.vote_said.push(k);
        self.system(text, None);
    }
    /// Room.listFlip: a change that sends everyone the player list, 8 in 5 s a player at most
    pub(crate) fn list_flip(&mut self, i: usize) -> bool {
        let now = self.now_ms;
        let f = &mut self.players[i].ext.list_flips;
        f.retain(|&t| now - t < LIST_FLIP_MS);
        if f.len() >= LIST_FLIPS {
            return false;
        }
        f.push(now);
        true
    }
    /// the 'ping' message of the player `id` at `now` (ms): the scoreboard's ping from the page's `rtt` while the room
    /// has no measure of its own; whether its pong asks for an echo (`q: 1`)
    pub fn ping_seen(&mut self, id: u8, msg: &Value, now: f64) -> bool {
        let Some(i) = self.idx(id) else { return false };
        // (pings and round trips: nothing the players list reads, so no mark: msgs.rs ExtCell)
        let e = self.players[i].ext.quiet();
        if let Some(rtt) = msg["rtt"].as_f64().filter(|r| *r >= 0.0) {
            if e.srtts.is_empty() {
                e.ping = js_round(rtt).min(9999.0) as u32;
            }
        }
        // (minimum ping: the hold its round trip calls for, minping.rs)
        self.hold_plan(i, msg["rtt"].as_f64().filter(|r| *r > 0.0), false);
        let p = &mut self.players[i];
        // (a counted ping: one with `rtt` at all, as `msg.rtt !== undefined`)
        let ask = msg.get("rtt").is_some() && p.bot.is_none() && p.ext.probe_at.map_or(true, |a| now - a > PROBE_WAIT_MS);
        if ask {
            p.ext.quiet().probe_at = Some(now);
        }
        ask
    }
    /// the 'pq' message: the echo of a counted pong's `at`, a sample of the round trip as the room measures it
    pub(crate) fn pq_echo(&mut self, i: usize, at: &Value) {
        let now = self.now_ms;
        // (no mark, as ping_seen)
        let e = self.players[i].ext.quiet();
        let Some(at) = at.as_f64().filter(|a| Some(*a) == e.probe_at) else { return };
        e.probe_at = None;
        let ms = (now - at).clamp(0.0, 2000.0);
        let s = &mut e.srtts;
        if s.len() > 4 {
            s.drain(..s.len() - 4);
        }
        s.push(ms);
        let mut sorted = s.clone();
        sorted.sort_by(|a, b| a.total_cmp(b));
        e.ping = js_round(sorted[sorted.len() >> 1]) as u32;
        self.hold_plan(i, None, false);
    }
}
