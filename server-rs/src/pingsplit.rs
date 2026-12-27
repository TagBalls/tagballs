//! Ping, split (shared/pingSplitLive.ts; room.ts noteRun and pingWait): a ping is answered by the room loop between
//! its ticks, so while the loop isn't running (a long tick, the machine pausing the process) the pong waits and the
//! page would count that wait as round trip. Each room notes when it last ran something (its step, a message of its
//! pages); a ping answered right after a stop of PING_STALL_MS or more says how long it may have waited (`w` on the
//! pong, ms), and the page shows the round trip without it, with "Server behind N ms" while the room keeps stalling.

/// pingSplitLive.ts PING_STALL_MS and PING_STALL_AFTER_MS
const STALL_MS: f64 = 35.0;
const STALL_AFTER_MS: f64 = 12.0;

/// room.ts ranAt, stopAt and stopMs (epoch ms)
#[derive(Default)]
pub struct PingSplit {
    ran_at: f64,
    stop_at: f64,
    stop_ms: f64,
}
impl PingSplit {
    /// room.ts noteRun: the room runs something now (its step's start, a message)
    pub fn note_run(&mut self, now: f64) {
        if self.ran_at > 0.0 && now - self.ran_at >= STALL_MS {
            self.stop_at = now;
            self.stop_ms = now - self.ran_at;
        }
        self.ran_at = now;
    }
    /// room.ts pingWait: how long a ping answered now may have waited in the room (ms; 0: it didn't)
    pub fn wait(&self, now: f64) -> u32 {
        if self.stop_at > 0.0 && now - self.stop_at <= STALL_AFTER_MS {
            crate::room::js_round(self.stop_ms - 1000.0 / 60.0).max(0.0) as u32
        } else {
            0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_stop_shows_on_the_next_pong_only() {
        let mut p = PingSplit::default();
        p.note_run(1000.0);
        p.note_run(1017.0);
        assert_eq!(p.wait(1017.0), 0, "a tick apart: no wait");
        // (the loop stopped 300 ms; the ping read first after it)
        p.note_run(1317.0);
        assert_eq!(p.wait(1317.0), 283, "300 ms less a tick (round(300 - 16.67))");
        assert_eq!(p.wait(1329.0), 283, "within 12 ms of the stop's end");
        assert_eq!(p.wait(1330.0), 0, "past it");
        // (34 ms is a late timer, not a stop)
        p.note_run(1351.0);
        assert_eq!(p.wait(1351.0), 0);
    }
}
