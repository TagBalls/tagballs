use crate::room::Room;
use crate::session::Seat;
use crate::ticknum::Tick;
use std::collections::HashMap;

/// the message's type byte (protocol.ts BIN_KEYS_AHEAD; never a snapshot's 2 or 4 or a short snapshot's)
pub const BIN_KEYS_AHEAD: u8 = 0x26;
/// the feature a room process names in /healthz when it plays this (feats.rs FEATS)
pub const FEAT: &str = "keys-ahead";
/// the farthest ahead an input is told, in ticks from the next (0: the next tick); a later one waits for the steps
/// that bring it this near (a page's spare is about 1 to 2 ticks; 100 ms bounds a wrong guess from a skewed page)
pub const LEAD_MOST: Tick = Tick::from_wire(5);

/// a ball's keys as a snapshot shows them to any page that is sent the ball (room.rs snapshot_body's own mask)
pub fn shown(keys: u32) -> u16 {
    (keys & crate::room::SNAP_KEYS) as u16
}

/// What the room's pages were last told of each ball's keys: by the snapshot of the room's tick (after_step) or by a
/// relay for a later tick (take)
#[derive(Default, Debug, Clone, PartialEq)]
pub struct Relay {
    /// ball id -> (keys known, from tick): the newest relay's, or the last snapshot's once its tick is played
    known: HashMap<u8, (u16, Tick)>,
    /// relays sent (the room's count, for a test and a look)
    pub sent: u64,
}

impl Relay {
    /// after the room's step: every ball's keys as the snapshot of this tick carries them, but where a relay for a
    /// later tick is still ahead (the pages hold it until its tick)
    pub fn after_step(&mut self, room: &Room) {
        self.known.retain(|id, _| room.index_of(*id).is_some());
        for p in room.players.iter() {
            let e = self.known.entry(p.id).or_insert((0, Tick::ZERO));
            if e.1 <= Tick::room(room.tick) {
                *e = (shown(p.keys), Tick::room(room.tick));
            }
        }
    }
    /// a ball's keys from tick `t`: true (and kept) when they change what the pages were told and `t` is past the
    /// last tick told (so a copy, an older input heard late or a second change for one tick sends nothing)
    pub fn take(&mut self, id: u8, keys: u16, t: Tick) -> bool {
        let e = self.known.entry(id).or_insert((0, Tick::ZERO));
        if t <= e.1 || e.0 == keys {
            return false;
        }
        *e = (keys, t);
        self.sent += 1;
        true
    }
}

/// the room plays keys ahead now: made with the switch and still a private game that is no cup, scrim, ranked match,
pub fn live(room: &Room) -> bool {
    room.custom.keys_ahead.is_some() && room_ok(room)
}

/// net.rs join_ws, as a room is made from World's setup `cfg`: keys ahead on only when the setup says `keysAhead: true`
/// when it plays them. A setup without the switch leaves every room as today.
pub fn from_setup(room: &mut Room, cfg: &serde_json::Value) -> bool {
    cfg["keysAhead"] == true && !crate::objects::truthy(&cfg["hangout"]) && !cfg["place"].is_object() && !cfg["playtest"].is_string() && room.make_keys_ahead()
}

/// a room that may carry the switch (checked as it is made, and again at every relay)
pub fn room_ok(room: &Room) -> bool {
    room.private() && !room.is_match() && room.custom.m.ranked.is_none() && room.sandbox.is_none() && room.place_owner.is_none() && room.playtest.is_none() && !room.hangout
}

/// The keys seat `s` will play from each coming tick, as far as its queue already holds them, in tick order: (tick,
/// keys) for the next tick (its queued input, or a late one already taken) and each queued input up to LEAD_MOST
/// ticks past it. Empty when its ticks do not map one to one onto its inputs (catch-up, sitting out, a minimum ping
/// hold or skip, paused) or it drives a bot. Read only: it changes neither the seat nor the room.
pub fn seat_ahead(room: &Room, s: &Seat) -> Vec<(Tick, u16)> {
    // (a test room's sub-steps, tickrate.rs: an input a sub-step, n a tick; the seat's reach and LEAD_MOST count 60 Hz
    // ticks, so n numbers each. Everywhere else n is 1)
    let rate = crate::ticknum::rate(room);
    if s.next_seq.is_zero() || s.next_seq > s.last_heard + rate.nums(crate::session::REACH) || !s.sat_out.is_zero() || !s.catch_for.is_zero() || room.will_hold() {
        return vec![];
    }
    if room.hold_steps_peek(s.pid) != 1 {
        return vec![];
    }
    let Some(i) = room.index_of(s.pid) else { return vec![] };
    if room.players[i].bot.is_some() {
        return vec![];
    }
    // (the next input plays at the owed sub-step of this tick, or the first of the next. Everywhere else none is owed:
    // the next tick, one input a tick)
    // (the number the room plays next: the owed sub-step of this tick, else the next tick's first)
    let head = match crate::tickrate::owed(room) { Some(k) => rate.at(Tick::room(room.tick), k), None => rate.nums(Tick::room(room.tick + 1)) };
    let t0 = rate.tick_of(head);
    // (session.rs play_inputs: the next tick plays every queued input up to next_seq, the last one counting; none
    // queued for it: the keys it holds, a late input's among them, lossy.rs queue_input)
    let mut k = s.keys;
    for q in s.queue.iter().take_while(|q| q.0 <= s.next_seq) {
        k = q.1;
    }
    let mut out = vec![(t0, shown(k))];
    // (each later input plays one tick after the one before it: lossy.rs keeps the queue in order, one entry a number)
    for q in s.queue.iter().filter(|q| q.0 > s.next_seq && q.0 - s.next_seq <= rate.nums(LEAD_MOST)) {
        out.push((rate.tick_of(head + (q.0 - s.next_seq)), shown(q.1)));
    }
    out
}

/// The keys bot `id` will play at the room's next tick, as the brain answered them (fresh, not eased); None when the
pub fn bot_next(room: &Room, id: u8) -> Option<u16> {
    let i = room.index_of(id)?;
    let p = &room.players[i];
    if p.bot.is_none() || room.sandbox.is_some() || room.phase == crate::room::PHASE_ENDED || room.will_hold() {
        return None;
    }
    room.brain.as_ref()?.peek_keys(id, room.tick + 1, p.joined).map(shown)
}

/// the message for `list` (id, keys) playing from tick `t`
pub fn encode(t: Tick, list: &[(u8, u16)]) -> Vec<u8> {
    let mut b = Vec::with_capacity(4 + 4 * list.len());
    b.push(BIN_KEYS_AHEAD);
    b.extend_from_slice(&(t.wire() as u16).to_le_bytes());
    b.push(list.len() as u8);
    for &(id, k) in list {
        b.push(id);
        b.extend_from_slice(&k.to_le_bytes());
        b.push(0);
    }
    b
}

/// a message read back: (tick low 16 bits, [(id, keys, hold)]); None when it is not one
pub fn decode(b: &[u8]) -> Option<(u16, Vec<(u8, u16, u8)>)> {
    if b.len() < 4 || b[0] != BIN_KEYS_AHEAD || b.len() != 4 + 4 * b[3] as usize {
        return None;
    }
    let t = u16::from_le_bytes([b[1], b[2]]);
    Some((t, b[4..].chunks(4).map(|c| (c[0], u16::from_le_bytes([c[1], c[2]]), c[3])).collect()))
}

/// What the page of seat `viewer` gets of relay `m` (net.rs ka_send, for each seat that asked): None when the relay
/// is about its own ball (`from`) or every entry is a ball its snapshot leaves out (not in play, Room::in_snapshot; or
/// Cloak's, room.hidden_balls, as the last snapshot left the room), else the relay with only the balls it is sent, the viewer's own ball never among them.
pub fn for_seat(room: &Room, viewer: u8, m: &[u8], from: Option<u8>) -> Option<Vec<u8>> {
    if from == Some(viewer) {
        return None;
    }
    let (t, list) = decode(m)?;
    let hidden = room.hidden_balls(viewer);
    let keep: Vec<(u8, u16)> = list.iter().filter(|e| e.0 != viewer && !hidden.contains(&e.0) && room.index_of(e.0).map_or(false, |i| room.in_snapshot(i))).map(|e| (e.0, e.1)).collect();
    if keep.is_empty() {
        None
    } else if keep.len() == list.len() {
        Some(m.to_vec())
    } else {
        // (wire: the relay's own tick, read back and sent on)
        Some(encode(Tick::from_wire(t as u32), &keep))
    }
}

/// The relays a seat's input makes as it is heard (net.rs, after on_binary): each key change its queue now holds that
/// the pages were not told, with its tick, one message each (in tick order). Empty when the room plays no keys ahead.
pub fn on_heard(room: &mut Room, s: &Seat) -> Vec<Vec<u8>> {
    if !live(room) {
        return vec![];
    }
    let ahead = seat_ahead(room, s);
    let Some(r) = room.custom.keys_ahead.as_mut() else { return vec![] };
    ahead.into_iter().filter(|&(t, k)| r.take(s.pid, k, t)).map(|(t, k)| encode(t, &[(s.pid, k)])).collect()
}

/// After the room's step and its snapshot: what the pages know now, then every key change for the coming ticks that
/// is news (inputs that came nearer than LEAD_MOST or waited out a catch-up, the bots' answers): (message, from)
/// pairs, `from` the ball whose own seat must not get it. Empty when the room plays no keys ahead.
pub fn after_step(room: &mut Room, seats: &[Seat]) -> Vec<(Vec<u8>, Option<u8>)> {
    if !live(room) {
        return vec![];
    }
    let t = Tick::room(room.tick + 1);
    let people: Vec<(u8, Vec<(Tick, u16)>)> = seats.iter().map(|s| (s.pid, seat_ahead(room, s))).collect();
    let bots: Vec<(u8, u16)> = room.players.iter().filter(|p| p.bot.is_some()).filter_map(|p| bot_next(room, p.id).map(|k| (p.id, k))).collect();
    // (taken out of the room a moment: it reads the room's balls)
    let Some(mut r) = room.custom.keys_ahead.take() else { return vec![] };
    r.after_step(room);
    let mut out = vec![];
    // (the bots' in one message to every page that asked; each person's own to every other page)
    let bots: Vec<(u8, u16)> = bots.into_iter().filter(|&(id, k)| r.take(id, k, t)).collect();
    if !bots.is_empty() {
        out.push((encode(t, &bots), None));
    }
    for (id, ahead) in people {
        for (ta, k) in ahead {
            if r.take(id, k, ta) {
                out.push((encode(ta, &[(id, k)]), Some(id)));
            }
        }
    }
    room.custom.keys_ahead = Some(r);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    #[allow(unused_imports)] use crate::ticknum::{t::*, Num, Tick};
    use crate::session::{on_text, play_inputs, keys_from_room, queue_input, TextCtx, View};
    use serde_json::{json, Value};

    /// a room from flat-ctf as net.rs makes a custom game (private unless `private` is false), with two people seated
    fn made(private: bool) -> (Room, Vec<Seat>) {
        let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([]);
        base["isPrivate"] = json!(private);
        let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
        let a = room.join_seat("Ann", None, Some(1), Some("k:a".into()), false, None, None, false).unwrap();
        let b = room.join_seat("Bo", None, Some(2), Some("k:b".into()), false, None, None, false).unwrap();
        let seats = vec![Seat::new(a, room.players[room.index_of(a).unwrap()].joined, Some(0)), Seat::new(b, room.players[room.index_of(b).unwrap()].joined, Some(1))];
        (room, seats)
    }
    /// one tick as net.rs runs it: inputs, step, keys back, then keys ahead's after-step messages
    fn tick(room: &mut Room, seats: &mut [Seat]) -> Vec<(Vec<u8>, Option<u8>)> {
        play_inputs(room, seats);
        room.step();
        keys_from_room(room, seats);
        after_step(room, seats)
    }
    fn hello(room: &mut Room, pid: u8, ka: bool) -> (View, Option<String>) {
        let mut view = View::default();
        let mut ping = Default::default();
        let mut wk = 0u64;
        let clock = || 0.0;
        let wt = || None;
        let cx = TextCtx { name: "t", clock: &clock, wt: &wt };
        let m = if ka { json!({"t": "wire", "v": 4, "ka": 1}) } else { json!({"t": "wire", "v": 4}) };
        let a = on_text(&m, pid, &mut view, room, &mut ping, &mut wk, &cx);
        (view, a)
    }

    #[test]
    fn wire_round_trip_and_tick_wrap() {
        let m = encode(Tick::from_wire(65_536 + 7), &[(3, 0x1_0005u32 as u16), (9, 0xffff)]);
        assert_eq!(m.len(), 4 + 8);
        assert_eq!(m[0], BIN_KEYS_AHEAD);
        assert_eq!(decode(&m), Some((7, vec![(3, 5, 0), (9, 0xffff, 0)])));
        assert_eq!(decode(&m[..m.len() - 1]), None);
        // (never a snapshot's type byte: the full one, the delta, the short heads; wt.rs datagrams are 2 and 4 only)
        assert!(![2, crate::wire::BIN_SNAP_D, crate::wire::BIN_SNAP_S, crate::wire::BIN_SNAP_S2].contains(&m[0]));
    }

    /// each seat's snapshot frame for this tick as a socket gets it (wire 4 field coding, W5, W6, delta on the last
    /// body), appended to `w`
    fn frames(room: &Room, seats: &[Seat], prev: &Option<Vec<u8>>, w: &mut Vec<u8>, sc: &mut crate::wire::Scratch) {
        let mode = crate::wire::Mode { field: true, age: true, w5: true, w6: true, w7: false };
        let mut coded = vec![];
        crate::wire::code_body(prev.as_deref(), &room.body, mode, &mut coded, sc);
        for s in seats {
            crate::wire::snap_frame(w, &coded, prev.as_deref(), s.ack.wire(), 0);
        }
    }

    /// the control: with the switch off, a two-player exchange whose pages both ask (`ka: 1`) makes no keys-ahead
    /// message, the hello's answer is today's byte for byte, and every byte each socket is sent (the snapshot frames)
    /// and the room's state are the same tick for tick as an untouched twin's that never runs keys ahead's calls
    #[test]
    fn switch_off_sends_nothing_new() {
        let (mut room, mut seats) = made(true);
        let (mut twin, mut twin_seats) = room_twin();
        let (v0, a0) = hello(&mut twin, twin_seats[0].pid, false);
        let (v1, a1) = hello(&mut room, seats[0].pid, true);
        let (v2, a2) = hello(&mut room, seats[1].pid, true);
        assert_eq!(a0, a1, "the wire answer is today's when a page asks in a room without the switch");
        assert_eq!(a1, a2);
        assert!(!v0.ka && !v1.ka && !v2.ka);
        let (mut sent, mut wire, mut twin_wire) = (0, vec![], vec![]);
        let (mut prev, mut twin_prev) = (None, None);
        let (mut sc, mut twin_sc) = (crate::wire::Scratch::default(), crate::wire::Scratch::default());
        for t in 0..240u32 {
            for (j, s) in seats.iter_mut().enumerate() {
                let keys = if (t / (7 + j as u32)) % 2 == 0 { 1 } else { 8 };
                // (inputs two ahead, and a copy: the paths a switched room would relay)
                queue_input(s, qn(t + 2), keys, room.tick);
                queue_input(s, qn(t + 2), keys, room.tick);
                sent += on_heard(&mut room, s).len();
            }
            for (j, s) in twin_seats.iter_mut().enumerate() {
                let keys = if (t / (7 + j as u32)) % 2 == 0 { 1 } else { 8 };
                queue_input(s, qn(t + 2), keys, twin.tick);
                queue_input(s, qn(t + 2), keys, twin.tick);
            }
            sent += tick(&mut room, &mut seats).len();
            play_inputs(&mut twin, &mut twin_seats);
            twin.step();
            keys_from_room(&twin, &mut twin_seats);
            frames(&room, &seats, &prev, &mut wire, &mut sc);
            frames(&twin, &twin_seats, &twin_prev, &mut twin_wire, &mut twin_sc);
            assert_eq!(wire, twin_wire, "tick {t}: the bytes each socket gets");
            assert_eq!(room.body, twin.body, "tick {t}: the room's snapshot body");
            assert_eq!(room.tick, twin.tick);
            prev = Some(room.body.clone());
            twin_prev = Some(twin.body.clone());
        }
        assert!(wire.len() > 240 * 2 * 10, "frames were made: {}", wire.len());
        assert_eq!(sent, 0);
        assert!(room.custom.keys_ahead.is_none() && !live(&room));
    }
    fn room_twin() -> (Room, Vec<Seat>) {
        made(true)
    }

    /// with the switch on: an input is relayed the moment it is heard with the tick it first plays on, also two ticks
    /// ahead (no one-tick cap); once a change (a copy, an older input heard late, unchanged keys: nothing); the step
    /// plays exactly the relayed keys at the relayed tick; an input past LEAD_MOST waits until it is that near; a
    /// person's own entry is marked for every page but its own
    #[test]
    fn switch_on_relays_with_apply_tick() {
        let (mut room, mut seats) = made(true);
        assert!(room.make_keys_ahead());
        let (v, a) = hello(&mut room, seats[1].pid, true);
        assert!(v.ka && a.unwrap().contains("\"ka\":1"));
        assert_eq!(room.custom_info(&json!({}), "local")["keysAhead"], true);
        // (both seats talking: inputs 1.. one a tick, keys 0)
        for t in 0..10u32 {
            for s in seats.iter_mut() {
                queue_input(s, qn(t + 1), 0, room.tick);
            }
            assert!(tick(&mut room, &mut seats).is_empty());
        }
        let a_pid = seats[0].pid;
        let next = seats[0].next_seq.wire();
        // (the input for the next tick, heard mid-tick: at once with that tick)
        queue_input(&mut seats[0], qn(next), 2, room.tick);
        let m = on_heard(&mut room, &seats[0]);
        assert_eq!(m.len(), 1);
        let t1 = room.tick + 1;
        assert_eq!(decode(&m[0]), Some((t1 as u16, vec![(a_pid, 2, 0)])));
        // (a copy: nothing)
        queue_input(&mut seats[0], qn(next), 2, room.tick);
        assert!(on_heard(&mut room, &seats[0]).is_empty());
        // (an input two ticks ahead with a change: at once, with its own tick, not held to the step before it)
        queue_input(&mut seats[0], qn(next + 1), 4, room.tick);
        let m = on_heard(&mut room, &seats[0]);
        assert_eq!(m.len(), 1);
        assert_eq!(decode(&m[0]), Some(((t1 + 1) as u16, vec![(a_pid, 4, 0)])));
        // (unchanged keys three ahead: nothing; a change past LEAD_MOST: nothing yet)
        queue_input(&mut seats[0], qn(next + 2), 4, room.tick);
        assert!(on_heard(&mut room, &seats[0]).is_empty());
        for q in next + 3..=next + LEAD_MOST.wire() {
            queue_input(&mut seats[0], qn(q), 4, room.tick);
        }
        queue_input(&mut seats[0], qn(next + 1 + LEAD_MOST.wire()), 1, room.tick);
        assert!(on_heard(&mut room, &seats[0]).is_empty(), "past LEAD_MOST waits");
        // (seat 1 holds 0: nothing for it)
        queue_input(&mut seats[1], qn(next), 0, room.tick);
        assert!(on_heard(&mut room, &seats[1]).is_empty());
        let out = tick(&mut room, &mut seats);
        assert_eq!(room.tick, t1);
        let i = room.index_of(a_pid).unwrap();
        assert_eq!(room.players[i].keys & 0xffff, 2, "the step played the relayed keys at the relayed tick");
        // (after the step: the far change is now LEAD_MOST ahead of the next tick, so it goes, marked as seat 0's own)
        assert_eq!(out.len(), 1, "{out:?}");
        assert_eq!(out[0].1, Some(a_pid));
        assert_eq!(decode(&out[0].0), Some(((t1 + 1 + LEAD_MOST.wire()) as u16, vec![(a_pid, 1, 0)])));
        // (the one for t1 + 1 is not sent again after the snapshot of t1)
        assert!(on_heard(&mut room, &seats[0]).is_empty());
        let out = tick(&mut room, &mut seats);
        assert!(out.is_empty(), "{out:?}");
        assert_eq!(room.players[i].keys & 0xffff, 4, "the step played the two-ahead relay at its tick");
        // (the page sends the next number again with other keys, a tick before the last one told: nothing; the
        // snapshot tells)
        let n0 = seats[0].next_seq.wire();
        queue_input(&mut seats[0], qn(n0), 7, room.tick);
        let m = on_heard(&mut room, &seats[0]);
        assert!(m.is_empty(), "{m:?}");
        assert_eq!(room.custom.keys_ahead.as_ref().unwrap().sent, 3);
    }

    /// the relay's rate: whatever a page sends, one entry a ball a tick at most, ticks only rising, and only changes
    #[test]
    fn relay_once_a_change_a_tick() {
        let mut r = Relay::default();
        assert!(r.take(3, 1, Tick::from_wire(10)));
        assert!(!r.take(3, 2, Tick::from_wire(10)), "a second change for one tick");
        assert!(!r.take(3, 2, Tick::from_wire(9)), "an older tick");
        assert!(!r.take(3, 1, Tick::from_wire(11)), "no change");
        assert!(r.take(3, 2, Tick::from_wire(12)));
        assert!(r.take(4, 2, Tick::from_wire(12)), "another ball");
        assert_eq!(r.sent, 3);
    }

    /// a page that sends a hello with `ka`, or the host's settings with `keysAhead`, never turns the switch on; a room
    /// that is not a private game refuses it
    #[test]
    fn only_at_creation_and_only_private() {
        let (mut room, seats) = made(true);
        for pid in [seats[0].pid, seats[1].pid] {
            let (v, _) = hello(&mut room, pid, true);
            assert!(!v.ka);
            let mut view = View::default();
            let (mut ping, mut wk) = (Default::default(), 0u64);
            let (clock, wt) = (|| 0.0, || None);
            let cx = TextCtx { name: "t", clock: &clock, wt: &wt };
            for m in [json!({"t": "settings", "keysAhead": true}), json!({"t": "settings", "s": {"keysAhead": true}}), json!({"t": "ka", "a": 1})] {
                on_text(&m, pid, &mut view, &mut room, &mut ping, &mut wk, &cx);
            }
            assert!(room.custom.keys_ahead.is_none() && !live(&room));
        }
        let (mut public, _) = room_public();
        assert!(!public.make_keys_ahead());
        assert!(!live(&public));
        // (a match or a Hangout room: refused too)
        let (mut hang, _) = made(true);
        hang.hangout = true;
        assert!(!hang.make_keys_ahead());
    }
    fn room_public() -> (Room, Vec<Seat>) {
        made(false)
    }

    /// the reviewer's probe (R1): an input of up with ability 1 held is relayed as up only; ability keys 1 and 2
    /// (abilities.rs KEY_AB1, KEY_AB2) and bit 15 are in no snapshot
    #[test]
    fn relay_carries_no_bits_a_snapshot_hides() {
        let (mut room, mut seats) = made(true);
        assert!(room.make_keys_ahead());
        for t in 0..10u32 {
            for s in seats.iter_mut() {
                queue_input(s, qn(t + 1), 0, room.tick);
            }
            tick(&mut room, &mut seats);
        }
        let next = seats[0].next_seq.wire();
        queue_input(&mut seats[0], qn(next), 1 | crate::room::abilities::KEY_AB1, room.tick);
        let m = on_heard(&mut room, &seats[0]);
        assert_eq!(m.len(), 1, "one relay");
        let (_, list) = decode(&m[0]).unwrap();
        assert_eq!(list[0].1, 1, "up, without ability 1");
        assert_eq!(list[0].1 as u32 & !crate::room::SNAP_KEYS, 0);
    }

    /// what viewer `v`'s snapshot of this tick shows of ball `id`'s keys (its own body: Cloak leaves a hidden ball out)
    fn snap_bits(room: &Room, v: u8, id: u8) -> u32 {
        let s = crate::snapdec::decode(&room.body_without(&room.hidden_balls(v))).expect("a snapshot body");
        s.balls.iter().find(|b| b.id == id).map_or(0, |b| (b.keys & !crate::room::BK_SHIELD) as u32 | (b.xk as u32) << crate::room::SNAP_XK_SHIFT)
    }

    /// every key bit, one at a time, held by Ann every other input: what each relay gives an opponent (Bo), a
    /// teammate (Cy) and a spectator (Sid) of Ann's keys is within what their own snapshots showed of her, and the
    /// shown bits do go; then again with Ann cloaked out of Bo's sight: Bo gets no relay of her at all
    #[test]
    fn relay_bits_are_a_viewers_snapshot_bits() {
        let (mut room, mut seats) = made(true);
        let cy = room.join_seat("Cy", None, Some(1), Some("k:c".into()), false, None, None, false).unwrap();
        let sid = room.join_seat("Sid", None, Some(0), Some("k:s".into()), false, None, None, false).unwrap();
        let (ann, bo) = (seats[0].pid, seats[1].pid);
        assert_eq!(room.players[room.index_of(cy).unwrap()].team, room.players[room.index_of(ann).unwrap()].team);
        assert_ne!(room.players[room.index_of(bo).unwrap()].team, room.players[room.index_of(ann).unwrap()].team);
        assert_eq!(room.players[room.index_of(sid).unwrap()].team, 0, "Sid spectates");
        seats.push(Seat::new(cy, room.players[room.index_of(cy).unwrap()].joined, Some(2)));
        assert!(room.make_keys_ahead());
        let mut seq = 1u32;
        for cloaked in [false, true] {
            for bit in 0..32u32 {
                let (mut relayed, mut snapped) = ([0u32; 3], [0u32; 3]);
                for t in 0..8u32 {
                    if cloaked {
                        let i = room.index_of(ann).unwrap();
                        room.players[i].pu[crate::room::powers::PU_INVIS] = room.tick + 10_000;
                    }
                    let k = if t % 2 == 0 { 1u32 << bit } else { 0 };
                    for s in seats.iter_mut() {
                        let mine = if s.pid == ann { k } else { 0 };
                        queue_input(s, qn(seq), mine, room.tick);
                    }
                    seq += 1;
                    let mut ms: Vec<(Vec<u8>, Option<u8>)> = on_heard(&mut room, &seats[0]).into_iter().map(|m| (m, Some(ann))).collect();
                    ms.extend(tick(&mut room, &mut seats));
                    for (j, v) in [bo, cy, sid].into_iter().enumerate() {
                        snapped[j] |= snap_bits(&room, v, ann);
                        for (m, from) in &ms {
                            if let Some(got) = for_seat(&room, v, m, *from) {
                                let (_, list) = decode(&got).unwrap();
                                assert!(list.iter().all(|e| e.0 != v), "never a page's own ball");
                                relayed[j] |= list.iter().filter(|e| e.0 == ann).fold(0, |a, e| a | e.1 as u32);
                            }
                        }
                    }
                }
                for (j, who) in ["opponent", "teammate", "spectator"].into_iter().enumerate() {
                    assert_eq!(relayed[j] & !snapped[j], 0, "bit {bit}, cloaked {cloaked}: the {who} got {:#x} by relay, its snapshots showed {:#x}", relayed[j], snapped[j]);
                }
                if bit == 0 || bit == crate::room::SNAP_XK_SHIFT {
                    assert_ne!(relayed[1] & relayed[2], 0, "bit {bit}: the teammate and the spectator get a shown key");
                    if cloaked {
                        assert!(room.hidden_balls(bo).contains(&ann), "Ann is out of Bo's sight");
                        assert_eq!(relayed[0], 0, "nothing of a ball Bo cannot see");
                    } else {
                        assert_ne!(relayed[0], 0, "bit {bit}: the opponent gets a shown key");
                    }
                }
            }
        }
    }

    /// a relay never goes to the page of the ball it is about (net.rs ka_send asks for_seat for every seat), and a
    /// bots' relay that lists a page's own ball loses that entry for it
    #[test]
    fn never_to_its_own_page() {
        let (mut room, mut seats) = made(true);
        for t in 0..10u32 {
            for s in seats.iter_mut() {
                queue_input(s, qn(t + 1), 0, room.tick);
            }
            tick(&mut room, &mut seats);
        }
        let (ann, bo) = (seats[0].pid, seats[1].pid);
        assert!(room.players.iter().all(|p| p.h >= 0), "both balls in play");
        let m = encode(Tick::from_wire(40), &[(ann, 1)]);
        assert_eq!(for_seat(&room, ann, &m, Some(ann)), None);
        assert_eq!(for_seat(&room, bo, &m, Some(ann)), Some(m.clone()));
        let both = encode(Tick::from_wire(40), &[(ann, 1), (bo, 2)]);
        assert_eq!(for_seat(&room, ann, &both, None), Some(encode(Tick::from_wire(40), &[(bo, 2)])));
        assert_eq!(for_seat(&room, ann, &m, None), None);
    }

    /// join_ws's switch (from_setup): a private room's setup without `keysAhead: true` leaves keys ahead off, as does
    /// a Hangout or a place with it; only a plain private game with it plays them
    #[test]
    fn a_setup_without_the_switch_leaves_it_off() {
        for cfg in [json!({}), json!({"keysAhead": false}), json!({"keysAhead": "true"}), json!({"keysAhead": 1}), json!({"trial": "keys-ahead"}), json!({"keysAhead": true, "hangout": true}), json!({"keysAhead": true, "place": {}}), json!({"keysAhead": true, "playtest": "x"})] {
            let (mut room, _) = made(true);
            assert!(!from_setup(&mut room, &cfg), "{cfg}");
            assert!(room.custom.keys_ahead.is_none() && !live(&room), "{cfg}");
        }
        let (mut public, _) = room_public();
        assert!(!from_setup(&mut public, &json!({"keysAhead": true})));
        let (mut room, _) = made(true);
        assert!(from_setup(&mut room, &json!({"keysAhead": true})) && live(&room));
    }
}
