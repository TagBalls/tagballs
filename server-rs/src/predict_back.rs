//! What a step leaves for the next one in the page's predictor beyond the balls' places and speeds.
//! Nothing a server plays reads this file: only a predictor's room (Room.pred) gets here.
//!
//! After every snapshot the page puts the balls back where the snapshot has them, a few ticks ago, and replays the ticks
//! since. A room plays every tick once, so each of its steps starts from what the step before left; the predictor's
//! replayed first step started from what its last step, the present, left: (1) each ball's contacts' warm start, the
//! impulses Box2D carries from one solve into the next (a ball pressed into a bumper post, a wall or a ball by a key
//! started the replayed solve from the present's push, not the tick before's); (2) the facade's books of those contacts
//! (sim.rs Contact: an early hit's mark, which starts the next solve cold; a one-way wall's decision; the order made);
//! (3) the bumper posts' kick memory (bumpers.rs: each body's last kick by tick, its cooldown), where a kick the last pass
//! predicted at or after the touch stayed as the last one. Measured (predict_back.rs tests, a Room against the page): a
//! ball held into a post by a key left the room at the first replay after the kick; a ball rattling between two walls
//! left it on replays of 4 to 8 ticks with the early-hit mark lost. So all three are kept after every step by the step's
//! tick (`back_keep`) and a step that does not follow the last one played starts from those of the tick before it
//! (`back_rewind`), as the bouncy-wall memory is (predict_soft.rs).
use std::collections::VecDeque;

/// how many ticks of the memory are kept (as predict_soft.rs's: over any replay's length)
const HIST: usize = 96;
/// tb2.c TB_WARM: floats per contact record of tb_body_warm_save
const WARM: usize = 9;
/// at most this many contacts of a ball kept
const WARM_CAP: usize = 32;

/// what a step leaves for the next one beyond the bodies' places and speeds, as of one tick: the posts' kick memory, each
/// ball's contacts' warm start (tb2.c tb_body_warm_save's records: shapes, points, impulses) and the facade's books of
/// each ball's contacts (sim.rs Contact: an early hit's mark that starts the next solve cold, a one-way wall's decision,
/// the bounce a pre-solve leaves set, the order made)
#[derive(Clone, Default, Debug)]
pub struct BackMem {
    pub kicked: Vec<(i32, u32)>,
    pub warm: Vec<(i32, Vec<f32>)>,
    pub facade: Vec<(i64, crate::sim::Contact)>,
}

#[derive(Default)]
pub struct PredBack {
    /// the tick of the last step played
    last: Option<u32>,
    /// the memory after each step, by the step's tick, oldest first
    hist: VecDeque<(u32, BackMem)>,
}

#[cfg(test)]
thread_local! {
    /// the test's controls: nothing put back (as before); the kick memory, the warm start or the facade's books alone not
    /// put back
    pub static NO_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    pub static NO_KICK_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    pub static NO_WARM_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
    pub static NO_TOI_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

impl super::predict::Pred {
    /// whether a facade contact is one of a player's ball's (either shape's body a player's)
    fn ball_contact(r: &super::Room, hs: &[i32], c: &crate::sim::Contact) -> bool {
        let of = |s: i32| r.sim.shapes.get(s as usize).and_then(|x| x.as_ref()).map_or(-1, |x| x.body);
        hs.contains(&of(c.sa)) || hs.contains(&of(c.sb))
    }
    fn ball_bodies(r: &super::Room) -> Vec<i32> {
        r.players.iter().filter(|p| p.h >= 0).map(|p| p.h).collect()
    }
    /// the memory as the last step left it
    fn back_mem(&self) -> BackMem {
        let r = &self.room;
        let mut warm = vec![];
        let mut buf = [0f32; WARM * WARM_CAP];
        for p in &r.players {
            if p.h < 0 || !r.sim.body(p.h).active {
                continue;
            }
            let n = unsafe { crate::tb2::tb_body_warm_save(p.h, buf.as_mut_ptr(), WARM_CAP as i32) } as usize;
            warm.push((p.h, buf[..n.min(WARM_CAP) * WARM].to_vec()));
        }
        let hs = Self::ball_bodies(r);
        let mut facade: Vec<(i64, crate::sim::Contact)> = r.sim.contacts.iter().filter(|(_, c)| Self::ball_contact(r, &hs, c)).map(|(k, c)| (*k, c.clone())).collect();
        facade.sort_unstable_by_key(|x| x.0);
        BackMem { kicked: r.bumpers.kicked_now().to_vec(), warm, facade }
    }
    /// before the step of `tick`: where it does not follow the last step played, the memory as it was after the tick
    /// before it (the newest kept at or before that one; none kept: nothing)
    pub(crate) fn back_rewind(&mut self, tick: u32) {
        let k = &mut self.room.pred.as_mut().unwrap().back;
        let Some(last) = k.last else { return };
        if tick == last.wrapping_add(1) {
            return;
        }
        #[cfg(test)]
        if NO_BACK.with(|o| o.get()) {
            return;
        }
        while k.hist.back().map_or(false, |x| x.0 >= tick) {
            k.hist.pop_back();
        }
        let m = k.hist.back().map(|x| x.1.clone()).unwrap_or_default();
        let r = &mut self.room;
        #[cfg(test)]
        let (kb, wb, tb) = (!NO_KICK_BACK.with(|o| o.get()), !NO_WARM_BACK.with(|o| o.get()), !NO_TOI_BACK.with(|o| o.get()));
        #[cfg(not(test))]
        let (kb, wb, tb) = (true, true, true);
        if kb {
            r.bumpers.put_kicked(m.kicked);
        }
        if wb {
            for p in &r.players {
                if p.h < 0 || !r.sim.body(p.h).active {
                    continue;
                }
                let recs = m.warm.iter().find(|w| w.0 == p.h).map_or(&[][..], |w| &w.1[..]);
                unsafe { crate::tb2::tb_body_warm_load(p.h, recs.as_ptr(), (recs.len() / WARM) as i32) };
            }
        }
        if tb {
            let hs = Self::ball_bodies(r);
            let gone: Vec<i64> = r.sim.contacts.iter().filter(|(_, c)| Self::ball_contact(r, &hs, c)).map(|(k, _)| *k).collect();
            for k in gone {
                r.sim.contacts.remove(&k);
            }
            for (k, c) in m.facade {
                r.sim.contacts.insert(k, c);
            }
        }
    }
    /// after the step of `tick`: the memory kept
    pub(crate) fn back_keep(&mut self, tick: u32) {
        let m = self.back_mem();
        let k = &mut self.room.pred.as_mut().unwrap().back;
        k.last = Some(tick);
        while k.hist.back().map_or(false, |x| x.0 >= tick) {
            k.hist.pop_back();
        }
        k.hist.push_back((tick, m));
        while k.hist.len() > HIST {
            k.hist.pop_front();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::predict::Pred;
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::{KEY_DOWN, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    /// a 24 by 16 box with a bumper: a tile post ('O' at 12, 7) or a free one (an object at 12.5, 7.5, as zbum10)
    fn kick_map(free: bool) -> Value {
        let mut rows: Vec<Vec<char>> = (0..16).map(|y| (0..24).map(|x| if x == 0 || y == 0 || x == 23 || y == 15 { '#' } else { '.' }).collect()).collect();
        rows[1][1] = 'r';
        rows[1][2] = 'b';
        if !free {
            rows[7][12] = 'O';
        }
        let mut map = json!({ "id": "kick-lab", "name": "Kick lab", "author": "test", "mode": "ctf" });
        if free {
            map["objects"] = json!([{ "id": "zbum1", "kind": "bumper", "x": 12.5, "y": 7.5, "angle": 270 }]);
        }
        map["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
        map
    }
    fn base_of(map: &Value) -> Value {
        base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }))
    }
    fn room_of(map: &Value) -> (Room, usize) {
        let mut b = base_of(map);
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        let mut room = Room::from_map(map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        assert!(!room.bumpers.posts.is_empty(), "the map has a post");
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    type Sc = (&'static str, bool, (f64, f64, f64, f64), u32);
    fn scripts() -> Vec<Sc> {
        vec![
            ("tile post, rolled in", false, (8.5, 7.5, 4.0, 0.0), 0),
            ("tile post, key held into it", false, (9.5, 7.6, 0.0, 0.0), KEY_RIGHT),
            ("tile post, glancing, key on", false, (9.0, 7.95, 3.0, 0.0), KEY_RIGHT),
            ("free post, rolled in", true, (8.5, 7.5, 4.0, 0.0), 0),
            ("free post, key held into it", true, (12.5, 4.5, 0.0, 0.0), KEY_DOWN),
            ("free post, key held into it from the side", true, (10.5, 7.5, 0.0, 0.0), KEY_RIGHT),
            ("free post, from below, key held", true, (12.5, 10.5, 0.0, -1.0), KEY_UP),
        ]
    }
    const NS: usize = 300;
    fn bits(b: &crate::sim::Body) -> [u64; 6] {
        [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
    }
    /// the Room's own run: (body, kicks so far) before the first step and after each
    fn room_run(sc: &Sc) -> (u32, Vec<([u64; 6], u32)>) {
        let map = kick_map(sc.1);
        let (mut room, i) = room_of(&map);
        let h = room.players[i].h;
        let p = sc.2;
        room.sim.set_transform(h, p.0, p.1, 0.0);
        room.sim.set_velocity(h, p.2, p.3);
        room.sim.set_angular_velocity(h, 0.0);
        let pl = &mut room.players[i];
        (pl.ppx, pl.ppy, pl.pvx, pl.pvy) = (p.0, p.1, p.2, p.3);
        let t0 = room.tick;
        let mut out = vec![(bits(room.sim.body(h)), room.bumpers.kicks)];
        for _ in 0..NS {
            room.players[i].keys = sc.3;
            room.step();
            out.push((bits(room.sim.body(h)), room.bumpers.kicks));
        }
        (t0, out)
    }
    /// the page against the Room: after each tick the ball put back where the Room had it `lag` ticks before and the
    /// ticks since replayed (from the second tick on, as predict_grav.rs's); the first tick a replay's end is not the
    /// Room's bits
    fn page_run(sc: &Sc, t0: u32, want: &[([u64; 6], u32)], lag: usize) -> Option<usize> {
        let map = kick_map(sc.1);
        let mut p = Pred::open(&map, &base_of(&map));
        p.ball(1, 1);
        let mut first = None;
        for t in 1..=NS {
            let k0 = if lag == 0 || t == 1 { t } else { t.saturating_sub(lag).max(2) };
            if lag > 0 || t == 1 {
                let s = want[k0 - 1].0.map(f64::from_bits);
                p.set(1, true, s[0], s[1], s[2], s[3], s[4], s[5]);
            }
            for k in k0..=t {
                p.keys(1, sc.3, 0);
                p.step(t0 + k as u32, PHASE_PLAYING);
            }
            if !same(&bits(p.room.sim.body(p.room.players[0].h)), &want[t].0) && first.is_none() {
                first = Some(t);
            }
        }
        first
    }
    /// the Room's body to the bit (place, speed, spin), its angle within a step of f32 (Box2D keeps a turn as a cosine
    /// and sine pair: a body put back by its angle has the pair made from that angle, not the room's integrated one, and
    /// reads back an angle up to an f32 step off; a round ball's turn moves nothing)
    fn same(a: &[u64; 6], b: &[u64; 6]) -> bool {
        a[0] == b[0] && a[1] == b[1] && a[3] == b[3] && a[4] == b[4] && a[5] == b[5] && (f64::from_bits(a[2]) - f64::from_bits(b[2])).abs() <= 1e-6
    }

    #[test]
    fn pred_back_kick_replays_as_the_room() {
        let mut control_seen = false;
        let mut failed = vec![];
        for sc in scripts() {
            let (t0, want) = room_run(&sc);
            let kicks = want.last().unwrap().1 - want[0].1;
            let kick_ticks: Vec<usize> = want.windows(2).enumerate().filter(|(_, w)| w[1].1 != w[0].1).map(|(t, _)| t + 1).take(8).collect();
            assert!(kicks > 0, "{}: the room kicked nothing", sc.0);
            assert_eq!(page_run(&sc, t0, &want, 0), None, "{}: stepped straight through, the predictor is not the room", sc.0);
            for lag in [1usize, 2, 4, 6, 8] {
                let on = page_run(&sc, t0, &want, lag);
                super::NO_BACK.with(|o| o.set(true));
                let off = page_run(&sc, t0, &want, lag);
                super::NO_BACK.with(|o| o.set(false));
                let mut parts = vec![];
                for (name, sw) in [("kick", &super::NO_KICK_BACK), ("warm", &super::NO_WARM_BACK), ("facade", &super::NO_TOI_BACK)] {
                    sw.with(|o| o.set(true));
                    parts.push(format!("{name} not put back {:?}", page_run(&sc, t0, &want, lag)));
                    sw.with(|o| o.set(false));
                }
                eprintln!("pred-back-kick {} ({kicks} kicks, first at {kick_ticks:?}) lag {lag}: first off {on:?}; control (nothing put back) first off {off:?}; {}", sc.0, parts.join(", "));
                control_seen |= off.is_some();
                if on.is_some() {
                    failed.push(format!("{} lag {lag}: {on:?}", sc.0));
                }
            }
        }
        assert!(failed.is_empty(), "replays left the room: {failed:?}");
        assert!(control_seen, "the control (nothing put back) never left the room");
    }
}
