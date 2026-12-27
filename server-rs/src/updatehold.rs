//! The update hold (server/updateHold.ts, shared/updateNotice.ts): with a site update scheduled (World's answer to the
//! room's report carries `update`), a new game that couldn't finish before it waits in warm-up instead of counting
//! down, with one feed line saying why. Games already running carry on; the update comes at its time anyway. Called
//! off (the answer's `update` gone), a held public room counts down again with its line; a custom game waits for its
//! host. Gone stale (its time, the downtime and 5 minutes passed, no deploy came), a held room counts down without one.
//! One check a tick from Room::step, nothing when no update is scheduled; the clock is the machine's, read only then,
//! so the recordings (no notice) never reach it.
use super::{Room, PHASE_COUNTDOWN, PHASE_WARMUP};
use serde_json::Value;

/// shared/updateNotice.ts UpdateNotice
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct UpdateNotice {
    pub id: i64,
    /// when the update starts (UTC ms)
    pub at: f64,
    /// about how long the site is down, minutes
    pub down_min: f64,
    pub created: f64,
}

pub const HOLD_LINE: &str = "Site update soon. The next game starts after it.";
pub const CALLED_OFF_LINE: &str = "The update was called off.";
const MIN: f64 = 60_000.0;
/// updateNotice.ts NOTICE_STALE_MS, DOWN_MIN_MAX
const NOTICE_STALE_MS: f64 = 5.0 * MIN;
const DOWN_MIN_MAX: f64 = 30.0;

/// JavaScript's Number(x) for a JSON value (a missing field: NaN)
fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => *b as u8 as f64,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        // (a spelling of infinity either side reads as not finite, which is all cleanNotice asks)
        Some(Value::String(s)) => {
            let t = s.trim();
            if t.is_empty() { 0.0 } else { t.parse::<f64>().unwrap_or(f64::NAN) }
        }
        // (an array or object: NaN, near enough: World sends numbers)
        Some(_) => f64::NAN,
    }
}

/// updateNotice.ts cleanNotice: a notice from untrusted JSON (the report's answer)
pub fn clean_notice(x: &Value) -> Option<UpdateNotice> {
    let o = x.as_object()?;
    let (id, at, down_min, created) = (js_number(o.get("id")), js_number(o.get("at")), js_number(o.get("downMin")), js_number(o.get("created")));
    if !(id.is_finite() && id.fract() == 0.0) || !at.is_finite() || !down_min.is_finite() {
        return None;
    }
    Some(UpdateNotice { id: id as i64, at, down_min: crate::room::js_round(down_min).min(DOWN_MIN_MAX).max(1.0), created: if created.is_finite() { created } else { at } })
}

/// noticeLive: still worth showing (not past its update, the downtime and a margin)
pub fn notice_live(n: Option<&UpdateNotice>, now: f64) -> bool {
    n.map_or(false, |n| n.at.is_finite() && now < n.at + n.down_min.max(1.0) * MIN + NOTICE_STALE_MS)
}

/// gameRunMs: how long a new game may run (the countdown, the clock, a minute for overtime and the finale)
pub fn game_run_ms(time_limit_min: u32) -> f64 {
    game_run_ms_count(time_limit_min, 10_000.0)
}
/// casual-count: gameRunMs with the room's own countdown (a public Casual game's 20 s, nextgame.rs count_len)
pub fn game_run_ms_count(time_limit_min: u32, count_ms: f64) -> f64 {
    count_ms + (time_limit_min.max(1) as f64) * MIN + MIN
}

/// holdNewGame: no game starts now that couldn't finish before the update (and none while it's under way)
pub fn hold_new_game(n: Option<&UpdateNotice>, now: f64, run_ms: f64) -> bool {
    notice_live(n, now) && now + run_ms > n.unwrap().at
}

/// updateHold.ts HoldRoom: what the hold reads and does in its room
pub trait HoldRoom {
    fn hold_phase(&self) -> u8;
    fn hold_tick(&self) -> u32;
    fn hold_minutes(&self) -> u32;
    fn hold_say(&mut self, text: &str);
    fn hold_for_update(&mut self, on: bool);
    /// casual-count: the room's start countdown in ms (10 s unless a public Casual room counts 20 s)
    fn hold_count_ms(&self) -> f64 {
        10_000.0
    }
    /// free play and Hangout rooms never hold (no new game to hold: hangrooms.rs)
    fn hold_exempt(&self) -> bool {
        false
    }
}

/// updateHold.ts UpdateHold
pub struct UpdateHold {
    pub notice: Option<UpdateNotice>,
    /// this room is waiting for the update
    pub held: bool,
    said: i64,
}
impl Default for UpdateHold {
    fn default() -> Self {
        UpdateHold { notice: None, held: false, said: -1_000_000_000 }
    }
}
impl UpdateHold {
    /// nothing to do this tick (no notice, nothing held): the clock isn't read
    pub fn idle(&self) -> bool {
        self.notice.is_none() && !self.held
    }
    pub fn tick<R: HoldRoom>(&mut self, r: &mut R, now: f64) {
        if self.idle() {
            return;
        }
        let hold = !r.hold_exempt() && hold_new_game(self.notice.as_ref(), now, game_run_ms_count(r.hold_minutes(), r.hold_count_ms()));
        if hold && r.hold_phase() == PHASE_COUNTDOWN {
            r.hold_for_update(true);
            // (a host pressing Start again hears it again, at most every 10 s)
            if !self.held || r.hold_tick() as i64 - self.said > 600 {
                r.hold_say(HOLD_LINE);
                self.said = r.hold_tick() as i64;
            }
            self.held = true;
            return;
        }
        if self.held && !hold {
            self.held = false;
            if r.hold_phase() != PHASE_WARMUP {
                return;
            }
            if self.notice.is_none() {
                r.hold_say(CALLED_OFF_LINE);
            }
            r.hold_for_update(false);
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl HoldRoom for Room {
    fn hold_phase(&self) -> u8 {
        self.phase
    }
    fn hold_exempt(&self) -> bool {
        self.free_playing || self.hangout || self.sandbox.is_some()
    }
    fn hold_tick(&self) -> u32 {
        self.tick
    }
    fn hold_minutes(&self) -> u32 {
        self.time_limit_min
    }
    fn hold_count_ms(&self) -> f64 {
        self.count_len() as f64 * 1000.0 / 60.0
    }
    fn hold_say(&mut self, text: &str) {
        self.system(text, None);
    }
    /// Room.holdForUpdate: a game counting down goes back to warm-up (on), or a held public room counts down again (off)
    fn hold_for_update(&mut self, on: bool) {
        if on {
            self.phase = PHASE_WARMUP;
            self.phase_ends = 0;
        } else if !self.is_private && self.phase == PHASE_WARMUP {
            self.start_countdown();
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the report's answer: World's next scheduled update (null or absent: none)
    pub fn set_update(&mut self, answer: &Value) {
        self.update.notice = clean_notice(&answer["update"]);
        // (roomHost.ts: the built-in maps an admin removed, sent back with every report: never picked for a vote or
        // a rematch from now on, setRemovedBuiltins)
        if let Some(a) = answer["removed"].as_array() {
            let mut r: Vec<String> = a.iter().filter_map(|x| x.as_str().map(String::from)).collect();
            r.sort();
            r.dedup();
            self.next.removed = r;
        }
    }
    /// Room.stepTick's update.tick (right after the tick count moves)
    pub(crate) fn update_tick(&mut self) {
        if self.update.idle() {
            return;
        }
        // (the wall clock; the WebAssembly module has none (std::time panics on wasm32): the page's, Room.now_ms)
        #[cfg(not(target_arch = "wasm32"))]
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
        #[cfg(target_arch = "wasm32")]
        let now = self.now_ms;
        let mut h = std::mem::take(&mut self.update);
        h.tick(self, now);
        // (an answer can't come in between: the loop sets notices between ticks)
        self.update = h;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Fake {
        phase: u8,
        tick: u32,
        private: bool,
        lines: Vec<String>,
        countdowns: u32,
    }
    impl HoldRoom for Fake {
        fn hold_phase(&self) -> u8 {
            self.phase
        }
        fn hold_tick(&self) -> u32 {
            self.tick
        }
        fn hold_minutes(&self) -> u32 {
            8
        }
        fn hold_say(&mut self, text: &str) {
            self.lines.push(text.to_string());
        }
        fn hold_for_update(&mut self, on: bool) {
            if on {
                self.phase = PHASE_WARMUP;
            } else if !self.private && self.phase == PHASE_WARMUP {
                self.phase = PHASE_COUNTDOWN;
                self.countdowns += 1;
            }
        }
    }
    const NOW: f64 = 1_800_000_000_000.0;

    #[test]
    fn clean_notice_as_typescript() {
        assert_eq!(clean_notice(&json!({ "id": 3, "at": NOW, "downMin": 2.6, "created": 5 })), Some(UpdateNotice { id: 3, at: NOW, down_min: 3.0, created: 5.0 }));
        // (downMin clamped to 1..30; created missing: at; numbers as strings, as Number() takes them)
        assert_eq!(clean_notice(&json!({ "id": "4", "at": NOW, "downMin": 99 })), Some(UpdateNotice { id: 4, at: NOW, down_min: 30.0, created: NOW }));
        assert_eq!(clean_notice(&json!({ "id": 4, "at": NOW, "downMin": 0 })).unwrap().down_min, 1.0);
        assert_eq!(clean_notice(&json!({ "id": 4, "at": NOW, "downMin": 0.4 })).unwrap().down_min, 1.0);
        assert_eq!(clean_notice(&json!({ "id": 4, "at": NOW, "downMin": 2.5 })).unwrap().down_min, 3.0);
        assert_eq!(clean_notice(&json!({ "id": 4, "at": NOW, "downMin": -7 })).unwrap().down_min, 1.0);
        // (refused: not an object, a fractional or missing id, a missing time or downtime)
        for bad in [json!(null), json!(5), json!("x"), json!([]), json!({ "id": 1.5, "at": NOW, "downMin": 2 }), json!({ "at": NOW, "downMin": 2 }), json!({ "id": 1, "downMin": 2 }), json!({ "id": 1, "at": NOW }), json!({ "id": 1, "at": "soon", "downMin": 2 })] {
            assert_eq!(clean_notice(&bad), None, "{bad}");
        }
        // (null id is Number(null) = 0, an integer, as in TypeScript)
        assert_eq!(clean_notice(&json!({ "id": null, "at": NOW, "downMin": 2 })).unwrap().id, 0);
    }

    #[test]
    fn hold_new_game_as_typescript() {
        let n = UpdateNotice { id: 1, at: NOW + 5.0 * MIN, down_min: 2.0, created: NOW };
        // (an 8 minute game: 10 s + 8 + 1 minutes)
        assert_eq!(game_run_ms(8), 550_000.0);
        assert_eq!(game_run_ms(0), 130_000.0);
        // (casual-count: a public Casual game's 20 s countdown runs 10 s longer)
        assert_eq!(game_run_ms_count(8, 20_000.0), 560_000.0);
        assert_eq!(game_run_ms_count(8, 10_000.0), game_run_ms(8));
        assert!(hold_new_game(Some(&n), NOW, game_run_ms(8)));
        assert!(!hold_new_game(Some(&n), NOW, game_run_ms(3) - 70_000.0 - 1.0));
        assert!(!hold_new_game(None, NOW, game_run_ms(8)));
        // (under way: still held; stale after at + downtime + 5 minutes)
        assert!(hold_new_game(Some(&n), n.at + 6.0 * MIN, game_run_ms(8)));
        assert!(!hold_new_game(Some(&n), n.at + 7.0 * MIN, game_run_ms(8)));
        assert!(!notice_live(Some(&UpdateNotice { at: f64::NAN, ..n }), NOW));
    }

    #[test]
    fn the_hold_steps() {
        let mut r = Fake { phase: PHASE_COUNTDOWN, tick: 100, private: false, lines: vec![], countdowns: 0 };
        let mut h = UpdateHold::default();
        h.tick(&mut r, NOW);
        assert_eq!((r.phase, h.held), (PHASE_COUNTDOWN, false));
        h.notice = Some(UpdateNotice { id: 1, at: NOW + 3.0 * MIN, down_min: 2.0, created: NOW });
        h.tick(&mut r, NOW);
        assert_eq!((r.phase, h.held, r.lines.len()), (PHASE_WARMUP, true, 1));
        assert_eq!(r.lines[0], HOLD_LINE);
        // (held in warm-up: no more lines)
        for _ in 0..1000 {
            r.tick += 1;
            h.tick(&mut r, NOW);
        }
        assert_eq!((r.phase, r.lines.len()), (PHASE_WARMUP, 1));
        // (a countdown started again while held, inside 10 s: back to warm-up, no line; after 10 s: the line again)
        r.phase = PHASE_COUNTDOWN;
        h.tick(&mut r, NOW);
        assert_eq!((r.phase, r.lines.len()), (PHASE_WARMUP, 2));
        r.phase = PHASE_COUNTDOWN;
        r.tick += 10;
        h.tick(&mut r, NOW);
        assert_eq!((r.phase, r.lines.len()), (PHASE_WARMUP, 2));
        // (a game already playing carries on)
        r.phase = super::super::PHASE_PLAYING;
        h.tick(&mut r, NOW);
        assert_eq!(r.phase, super::super::PHASE_PLAYING);
        r.phase = PHASE_WARMUP;
        // (called off: the line, the countdown)
        h.notice = None;
        h.tick(&mut r, NOW);
        assert_eq!((r.phase, h.held, r.countdowns, r.lines.last().unwrap().as_str()), (PHASE_COUNTDOWN, false, 1, CALLED_OFF_LINE));
        assert!(h.idle());
        // (gone stale with no deploy: counts down, no line)
        h.notice = Some(UpdateNotice { id: 2, at: NOW, down_min: 1.0, created: NOW });
        h.tick(&mut r, NOW);
        assert_eq!(r.phase, PHASE_WARMUP);
        let n = r.lines.len();
        h.tick(&mut r, NOW + 6.0 * MIN + 1.0);
        assert_eq!((r.phase, r.lines.len(), r.countdowns), (PHASE_COUNTDOWN, n, 2));
        // (a custom game held, then called off: the line, but it waits for its host)
        let mut c = Fake { phase: PHASE_COUNTDOWN, tick: 0, private: true, lines: vec![], countdowns: 0 };
        let mut h = UpdateHold::default();
        h.notice = Some(UpdateNotice { id: 1, at: NOW + MIN, down_min: 2.0, created: NOW });
        h.tick(&mut c, NOW);
        h.notice = None;
        h.tick(&mut c, NOW);
        assert_eq!((c.phase, c.countdowns, c.lines.len()), (PHASE_WARMUP, 0, 2));
    }
}
