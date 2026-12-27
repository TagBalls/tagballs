//! Snapshots at the rate a page needs (server/snapRate.ts; shared/wireSizeLive.ts SNAP_RATE, SNAP_ASK). A page that
//! asks (`rate` in its wire hello: 'auto' or 2) while the switch is on (TB_SNAP_RATE=1, as the Node room's; off by
//! default, SNAP_RATE_LIVE false) is sent a snapshot every tick only while something it can't predict is near: another
//! ball within BUSY_REACH tiles of its own, a map feature within BUSY_FEATURE tiles, or any message for it this tick
//! (the state, the players list, its events, the scoreboard); that keeps for BUSY_HOLD ticks after. Otherwise every
//! second tick. Rate 2 is every second tick whatever happens. A page with no ball (watching) gets every tick. What is
//! skipped is the same state a tick older on the next frame (the next delta codes against the last body sent).
//! Used by net.rs for each socket and by compare.rs against what each recorded socket got (trace-record.ts SNAPASK).
use super::*;

/// snapRate.ts BUSY_REACH, BUSY_FEATURE, BUSY_HOLD
const BUSY_REACH: f64 = 7.0;
const BUSY_FEATURE: f64 = 2.5;
const BUSY_HOLD: u32 = 12;

/// wireSizeLive.ts SNAP_RATE: the room grants a page's ask (TB_SNAP_RATE=1; off as SNAP_RATE_LIVE)
pub fn switch_on() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("TB_SNAP_RATE").as_deref() == Ok("1"))
}

/// snapRate.ts RateWire: what a socket asked (2: every second tick; else 'auto') and its clock
#[derive(Clone, Debug, Default)]
pub struct RateWire {
    pub every2: bool,
    busy_until: Option<u32>,
    sent_at: Option<u32>,
}
impl RateWire {
    /// a fresh ask: every second tick (2) or 'auto'
    pub fn new(every2: bool) -> RateWire {
        RateWire { every2, ..Default::default() }
    }
    /// a wire hello's `rate` granted: 'auto' or 2, while the switch is on; else none
    pub fn asked(msg: &Value) -> Option<RateWire> {
        if !switch_on() {
            return None;
        }
        match &msg["rate"] {
            Value::String(s) if s == "auto" => Some(RateWire::default()),
            v if v.as_u64() == Some(2) => Some(RateWire::new(true)),
            _ => None,
        }
    }
}

pub fn spec_switch_on() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("TB_SPEC_RATE").as_deref() != Ok("0"))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// spec_switch_on's rule for ball `pid`'s page: a spectator (team 0, no ball of its own) without Plus, in a game
    /// whose host didn't ask for every spectator at full rate (a private game's `specFull`)
    pub fn spec_half(&self, pid: u8) -> bool {
        if self.private() && self.settings["specFull"] == true {
            return false;
        }
        self.players.iter().find(|p| p.id == pid).map_or(false, |p| p.team == 0 && p.bot.is_none() && p.ext.home.is_none() && !p.ext.plus)
    }
    /// whether a page on `half` gets this tick's snapshot: always at full rate; at half, two ticks since the last one it
    /// got (or none yet, or the tick went back: a new map), or the tick carries change-only records (`must`)
    pub fn spec_due(&self, half: bool, must: bool, sent_at: Option<u32>) -> bool {
        !half || must || sent_at.map_or(true, |s| self.tick < s || self.tick - s >= 2)
    }
    /// snapRate.ts snapNow: whether this socket (its ball `pid`) gets this tick's snapshot; `json`: any message for it
    /// this tick (the state, the players list, its events, the scoreboard)
    pub fn snap_now(&self, pid: u8, w: &mut RateWire, json: bool) -> bool {
        let t = self.tick;
        let due = t as i64 - w.sent_at.map_or(-99, |s| s as i64) >= 2;
        let go = if json {
            if !w.every2 {
                w.busy_until = Some(t + BUSY_HOLD);
            }
            true
        } else if w.every2 {
            due
        } else if t < w.busy_until.unwrap_or(0) {
            true
        } else if self.rate_busy(pid) {
            w.busy_until = Some(t + BUSY_HOLD);
            true
        } else {
            due
        };
        if go {
            w.sent_at = Some(t);
        }
        go
    }
    /// snapRate.ts busy: no ball of its own; another ball near; a map feature near
    fn rate_busy(&self, pid: u8) -> bool {
        let Some(me) = self.players.iter().find(|p| p.id == pid).filter(|p| p.alive && p.h >= 0) else { return true };
        let a = &self.sim.bodies[me.h as usize];
        for q in self.players.iter().filter(|q| q.id != pid && q.alive && q.h >= 0) {
            let b = &self.sim.bodies[q.h as usize];
            if (b.px - a.px).abs() < BUSY_REACH && (b.py - a.py).abs() < BUSY_REACH {
                return true;
            }
        }
        self.feats.iter().any(|f| (f.cx - a.px).abs() < BUSY_FEATURE && (f.cy - a.py).abs() < BUSY_FEATURE)
    }
}

#[cfg(test)]
mod spec_rate_tests {
    //! Spectators at 30 a second (spec_half): the rate per role, Plus, a seat taken and given back, Plus given mid-watch,
    //! the private game's specFull, the props tick, no message lost over 1,000 ticks, players' frames byte for byte.
    use crate::room::{Event, Room};
    use crate::session::{Seat, Sent, TickOut, View};
    use crate::wire;
    use serde_json::{json, Value};

    /// flat-ctf with two players (1, 2) and two spectators: `s` without Plus, `p` with
    fn room(private: bool) -> (Room, Vec<u8>) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(private);
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
        base["fillTo"] = json!(2);
        let mut r = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        let seated = |t: u8| r.players.iter().find(|p| p.team == t && p.bot.is_none()).map(|p| p.id).unwrap_or_else(|| panic!("a team {t} ball: {:?}", r.players.iter().map(|p| (p.id, p.team)).collect::<Vec<_>>()));
        let mut ids: Vec<u8> = vec![seated(1), seated(2)];
        for (name, plus) in [("S", false), ("P", true)] {
            let id = r.add_player(name, None, Some(0)).unwrap();
            let i = r.index_of(id).unwrap();
            if r.players[i].team != 0 {
                r.set_team(i, 0, true);
            }
            r.players[i].ext.plus = plus;
            ids.push(id);
        }
        assert_eq!(ids.len(), 4);
        (r, ids)
    }
    /// a page's view after its wire hello as today's pages send it (v 4, w5, sd, pd)
    fn view() -> View {
        View { wire: 4, f32: true, mode: wire::Mode { field: true, age: false, w5: true, w6: false, w7: false }, sd: Some(Default::default()), pd: true, ..Default::default() }
    }
    struct Page {
        seat: Seat,
        view: View,
        /// the ticks it got a snapshot on, and each frame
        got: Vec<u32>,
        frames: Vec<Vec<u8>>,
        texts: Vec<String>,
    }
    fn pages(ids: &[u8]) -> Vec<Page> {
        ids.iter().map(|&id| Page { seat: Seat::new(id, 0, None), view: view(), got: vec![], frames: vec![], texts: vec![] }).collect()
    }
    /// one tick: `before` on the room, the step, each page's texts and frame (TickOut.spec_rate as `on`)
    fn tick(r: &mut Room, sent: &mut Sent, ps: &mut [Page], on: bool, props: bool, before: &mut dyn FnMut(&mut Room)) {
        before(r);
        r.step();
        let mut t = TickOut::make(r, sent, false);
        t.spec_rate = on;
        if props && t.body3.is_none() {
            t.body3 = Some(t.body.clone());
        }
        let (mut coded, mut scratch, mut fr) = (vec![], wire::Scratch::default(), vec![]);
        for p in ps.iter_mut() {
            let mut texts = vec![];
            let ev_none = t.texts(r, p.seat.pid, &mut p.view, &mut |m| texts.push(String::from_utf8(m.to_vec()).unwrap()));
            p.texts.extend(texts);
            if t.frame(r, &p.seat, &mut p.view, ev_none, &mut coded, &mut scratch, &mut fr) {
                p.got.push(r.tick);
                p.frames.push(fr.clone());
            }
        }
    }
    fn gaps(got: &[u32]) -> Vec<u32> {
        got.windows(2).map(|w| w[1] - w[0]).collect()
    }

    /// players and the Plus spectator every tick, the spectator without Plus every second tick; off, everyone every tick
    #[test]
    fn spec_rate_per_role_and_plus() {
        for on in [true, false] {
            let (mut r, ids) = room(false);
            let (mut sent, mut ps) = (Sent::default(), pages(&ids));
            for _ in 0..120 {
                tick(&mut r, &mut sent, &mut ps, on, false, &mut |_| {});
            }
            let n: Vec<usize> = ps.iter().map(|p| p.got.len()).collect();
            if on {
                assert_eq!(n, vec![120, 120, 60, 120], "players, players, spectator, Plus spectator");
                assert!(gaps(&ps[2].got).iter().all(|&g| g == 2), "every second tick, evenly: {:?}", gaps(&ps[2].got));
            } else {
                assert_eq!(n, vec![120; 4]);
            }
        }
    }

    /// the spectator takes a seat (every tick from the next one), goes back to watching (every second tick again), then
    /// gets Plus mid-watch (every tick from the next one); and on half its frames carry the age flag
    #[test]
    fn spec_rate_role_change_both_ways() {
        let (mut r, ids) = room(false);
        let s = ids[2];
        let (mut sent, mut ps) = (Sent::default(), pages(&ids));
        for k in 0..240u32 {
            tick(&mut r, &mut sent, &mut ps, true, false, &mut |r: &mut Room| {
                let i = r.index_of(s).unwrap();
                match k {
                    60 => r.set_team(i, 1, true),
                    120 => r.set_team(i, 0, true),
                    180 => r.players[i].ext.plus = true,
                    _ => {}
                }
            });
        }
        let got = &ps[2].got;
        let at = |t: u32| got.contains(&t);
        // (k is the tick less one: the change before tick 61 is seen by that tick's frame)
        assert!((61..=120).all(at), "seated: every tick");
        assert_eq!((121..=180).filter(|&t| at(t)).count(), 30, "watching again: every second tick");
        assert!((181..=240).all(at), "Plus: every tick");
        assert_eq!((1..=60).filter(|&t| at(t)).count(), 30);
        // (the age flag on half's field-coded frames, not on the seated ones: snap_frame's coded body after its head)
        let age = |from: u32, to: u32| got.iter().zip(&ps[2].frames).filter(|(t, f)| (from..=to).contains(*t) && f[1] & 16 != 0).count();
        assert!(age(125, 180) > 20, "half: AGE ({})", age(125, 180));
        assert_eq!(age(61, 120), 0, "seated: no AGE");
    }

    /// a private game whose host set specFull: every spectator every tick; the same setting on a public game does nothing
    #[test]
    fn spec_rate_forced_full_in_private() {
        for (private, want) in [(true, 120), (false, 60)] {
            let (mut r, ids) = room(private);
            r.apply_as_host(&json!({ "specFull": true }));
            if !private {
                r.settings["specFull"] = json!(true);
            }
            let (mut sent, mut ps) = (Sent::default(), pages(&ids));
            for _ in 0..120 {
                tick(&mut r, &mut sent, &mut ps, true, false, &mut |_| {});
            }
            assert_eq!(ps[2].got.len(), want, "private {private}");
        }
        // (off by default: a private game's spectator without Plus is on half)
        let (mut r, ids) = room(true);
        let (mut sent, mut ps) = (Sent::default(), pages(&ids));
        for _ in 0..120 {
            tick(&mut r, &mut sent, &mut ps, true, false, &mut |_| {});
        }
        assert_eq!(ps[2].got.len(), 60);
    }

    /// a tick carrying the props block (only the props that changed) goes to the spectator on half too
    #[test]
    fn spec_rate_props_tick_always_sent() {
        let (mut r, ids) = room(false);
        let (mut sent, mut ps) = (Sent::default(), pages(&ids));
        for v in ps.iter_mut() {
            v.view.f32 = false;
        }
        for k in 0..60u32 {
            tick(&mut r, &mut sent, &mut ps, true, k % 7 == 3, &mut |_| {});
        }
        for k in (0..60u32).filter(|k| k % 7 == 3) {
            assert!(ps[2].got.contains(&(k + 1)), "props tick {} sent", k + 1);
        }
    }

    /// over 1,000 ticks with caps, score changes and chat: the spectator on half gets every text message (events,
    /// state, chat, players list, scoreboard) on the tick it was made, the same as with the switch off (two rooms from
    /// one base, the same doings), and the Plus spectator's caps and lines too; only snapshots skip
    #[test]
    fn spec_rate_no_lost_events_1000_ticks() {
        let (mut ra, ids) = room(false);
        let (mut rb, _) = room(false);
        let (a, s) = (ids[0], ids[2]);
        let (mut sa, mut sb) = (Sent::default(), Sent::default());
        let (mut pa, mut pb) = (pages(&ids), pages(&ids));
        let (mut caps, mut chats) = (0, 0);
        for k in 0..1000u32 {
            if k % 37 == 5 {
                caps += 1;
            }
            if k % 53 == 7 {
                chats += 1;
            }
            let mut doings = |r: &mut Room| {
                if k % 37 == 5 {
                    r.events.push(Event::Cap { id: a, team: 1 });
                    r.score[0] += 1;
                }
                if k % 53 == 7 {
                    // (a spectator's own chat through the room, and a line as the room says one to everyone)
                    r.on_message(s, &json!({ "t": "chat", "text": format!("line {k}") }));
                    r.out.push((None, json!({ "t": "chat", "id": a, "text": format!("room line {k}") }).to_string()));
                }
            };
            tick(&mut ra, &mut sa, &mut pa, true, false, &mut doings);
            tick(&mut rb, &mut sb, &mut pb, false, false, &mut doings);
        }
        assert_eq!((pa[2].got.len(), pb[2].got.len(), pa[3].got.len()), (500, 1000, 1000));
        assert!(pa[2].texts == pb[2].texts, "the spectator on half got every message it gets at full rate, in order");
        let count = |p: &Page, pat: &str| p.texts.iter().filter(|m| m.contains(pat)).count();
        assert_eq!(count(&pa[2], "\"k\":\"cap\""), caps, "every cap event");
        assert_eq!(count(&pa[3], "\"k\":\"cap\""), caps);
        assert!(count(&pa[2], "room line ") == chats && count(&pa[3], "room line ") == chats, "every line said to everyone");
        assert!(count(&pa[2], "\"t\":\"state\"") >= caps, "a state for each score change");
        assert!(count(&pa[2], "\"t\":\"statsd\"") >= 15, "the scoreboard each second");
    }

    /// players' frames byte for byte the same with the switch on and off over 1,000 ticks of moving balls (two rooms
    /// from one base, the same keys): only the spectator's change
    #[test]
    fn spec_rate_players_frames_unchanged() {
        let (mut ra, ids) = room(false);
        let (mut rb, _) = room(false);
        let (mut sa, mut sb) = (Sent::default(), Sent::default());
        let (mut pa, mut pb) = (pages(&ids), pages(&ids));
        let mut seed = 0x9e37_79b9u32;
        for k in 0..1000u32 {
            seed ^= seed << 13;
            seed ^= seed >> 17;
            seed ^= seed << 5;
            let keys = if k % 9 == 0 { Some((seed & 0x0f, (seed >> 4) & 0x0f)) } else { None };
            let mut set = |r: &mut Room| {
                if let Some((x, y)) = keys {
                    for (id, kk) in [(ids[0], x), (ids[1], y)] {
                        if let Some(i) = r.index_of(id) {
                            r.players[i].keys = kk;
                        }
                    }
                }
            };
            tick(&mut ra, &mut sa, &mut pa, true, false, &mut set);
            tick(&mut rb, &mut sb, &mut pb, false, false, &mut set);
        }
        for k in [0, 1, 3] {
            assert_eq!(pa[k].got, pb[k].got, "page {k}: the same ticks");
            assert!(pa[k].frames == pb[k].frames, "page {k}: the same bytes");
        }
        assert_eq!(pa[2].got.len(), 500);
        assert!(pa[0].frames.iter().map(|f| f.len()).sum::<usize>() > 1000 * 12, "balls moved");
    }
}
