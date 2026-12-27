use std::collections::VecDeque;
use std::rc::Rc;
use crate::ticknum::{Num, Rate, Tick};

/// lossyLive.ts ACKED_RING: bodies kept per acked socket (about a second; an older acknowledgement gets a key frame)
pub const ACKED_RING: u32 = 64;
pub const QUEUE_MOST: usize = 240;
/// QUEUE_MOST as a reach in ticks (4 s): that many ticks of numbers past nextSeq
pub const QUEUE_REACH: Tick = Tick::from_wire(QUEUE_MOST as u32);
fn in_reach(s: &SeatIn, seq: Num) -> bool {
    s.next_seq.is_zero() || seq.wide() <= s.next_seq.wide() + s.rate.nums(QUEUE_REACH).wide()
}
/// inputBundle.ts BIN_INPUT_R (| 1 when an ack follows), BIN_ACK, and the most entries a bundle carries
const BIN_INPUT_R: u8 = 0x20;
const BIN_ACK: u8 = 0x22;
const MAX: usize = 8;

pub fn is_bundle(u: &[u8]) -> bool {
    u.len() >= 2 && (u[0] & 0xfe) == BIN_INPUT_R
}
pub fn is_ack_only(u: &[u8]) -> bool {
    u.len() == 3 && u[0] == BIN_ACK
}
/// inputBundle.ts decodeBundle: the entries oldest first (seq, keys with the aim above them: net.rs with_aim) and the
/// ack (None: none);
/// None when malformed
pub fn decode_bundle(u: &[u8], key_mask: u32) -> Option<(Vec<(Num, u32)>, Option<u16>)> {
    if !is_bundle(u) {
        return None;
    }
    let n = u[1] as usize;
    if !(1..=MAX).contains(&n) {
        return None;
    }
    let mut o = 2;
    let mut ack = None;
    if u[0] & 1 != 0 {
        if u.len() < 4 {
            return None;
        }
        ack = Some(u[2] as u16 | (u[3] as u16) << 8);
        o = 4;
    }
    let mut out = Vec::with_capacity(n);
    let mut seq = 0u32;
    for i in 0..n {
        if i == 0 {
            if o + 4 > u.len() {
                return None;
            }
            seq = u32::from_le_bytes([u[o], u[o + 1], u[o + 2], u[o + 3]]);
            o += 4;
        } else {
            let d = *u.get(o)? as u32;
            o += 1;
            if d == 0 || d > seq {
                return None;
            }
            seq -= d;
        }
        if o + 2 > u.len() {
            return None;
        }
        let h = u[o];
        let mut keys = u[o + 1] as u32;
        o += 2;
        if h & 1 != 0 {
            keys |= (*u.get(o)? as u32) << 8;
            o += 1;
        }
        let mut aim = 0;
        if h & 2 != 0 {
            if o + 2 > u.len() {
                return None;
            }
            aim = u[o] as u32 | (u[o + 1] as u32) << 8;
            o += 2;
        }
        out.push((Num::from_wire(seq), crate::session::with_aim(keys & key_mask, aim)));
    }
    if o != u.len() {
        return None;
    }
    out.reverse();
    Some((out, ack))
}

/// the fields of a seat the input queue reads and writes (Room's Player: queue, nextSeq, lastHeard, keys, late, ranSeq)
pub struct SeatIn<'a> {
    pub queue: &'a mut Vec<(Num, u32)>,
    pub next_seq: &'a mut Num,
    pub last_heard: &'a mut Num,
    pub keys: &'a mut u32,
    pub late: &'a mut bool,
    pub ran_seq: &'a mut Num,
    pub rate: Rate,
}

/// Room.queueInput; false: out of reach, dropped (inFar)
pub fn queue_input(s: &mut SeatIn, seq: Num, keys: u32) -> bool {
    if !in_reach(s, seq) {
        return false;
    }
    if seq > *s.last_heard {
        *s.last_heard = seq;
    }
    if s.next_seq.is_zero() {
        *s.next_seq = seq;
    }
    if seq < *s.next_seq {
        // (we already ran that tick: the new keys from now on, the page told to send earlier)
        let next = *s.next_seq;
        if keys != *s.keys && !s.queue.iter().any(|q| q.0 <= next) {
            *s.keys = keys;
            *s.late = true;
            *s.ran_seq = seq;
        }
        return true;
    }
    if s.queue.last().map(|l| l.0 >= seq).unwrap_or(false) {
        s.queue.retain(|q| q.0 < seq);
    }
    s.queue.push((seq, keys));
    if s.queue.len() > QUEUE_MOST {
        let k = s.queue.len() - QUEUE_MOST;
        s.queue.drain(..k);
    }
    true
}

/// inputDedupe.ts acceptInputs: a bundle's entries, oldest first, each applied once. Returns (copies skipped, lost
/// entries put in their place, entries out of reach dropped: inDup, inFill, inFar)
pub fn accept_inputs(s: &mut SeatIn, list: &[(Num, u32)]) -> (u32, u32, u32) {
    let (mut dup, mut fill, mut far) = (0, 0, 0);
    for &(seq, keys) in list {
        // (out of reach: not an input a page sends. Before this rule one such entry put lastHeard out of reach and
        // every later entry was kept, never run: a queue without end, searched each time)
        if !in_reach(s, seq) {
            far += 1;
            continue;
        }
        // newer than anything heard: the classic path
        if s.next_seq.is_zero() || seq > *s.last_heard {
            queue_input(s, seq, keys);
            continue;
        }
        if seq >= *s.next_seq {
            // heard before, its tick not run yet: a copy, or an entry a lost packet carried first (the queue is in
            // seq order)
            let mut i = s.queue.len();
            while i > 0 && s.queue[i - 1].0 > seq {
                i -= 1;
            }
            if i > 0 && s.queue[i - 1].0 == seq {
                dup += 1;
                continue;
            }
            s.queue.insert(i, (seq, keys));
            // (the cap, as the classic path's)
            if s.queue.len() > QUEUE_MOST {
                let k = s.queue.len() - QUEUE_MOST;
                s.queue.drain(..k);
            }
            fill += 1;
            continue;
        }
        // its tick has run: late only counts when it is newer than the change in effect
        let next = *s.next_seq;
        if seq <= *s.ran_seq || s.queue.iter().any(|c| c.0 <= next) {
            dup += 1;
            continue;
        }
        *s.ran_seq = seq;
        if keys != *s.keys {
            *s.keys = keys;
            *s.late = true;
            fill += 1;
        } else {
            dup += 1;
        }
    }
    (dup, fill, far)
}

/// wireAckedRoom.ts AckedWire: the bodies sent this socket in the last ACKED_RING ticks, by tick (oldest first), and
/// the newest tick the page said it expanded (0: none)
#[derive(Default)]
pub struct Acked {
    ring: VecDeque<(u32, Rc<Vec<u8>>)>,
    pub at: u32,
}
/// the full tick at or before `now` within half the 16-bit span with these low 16 bits; None: a tick to come
fn widen(low: u16, now: u32) -> Option<i64> {
    let d = (((low as i32 - now as i32) << 16) >> 16) as i64;
    (d <= 0).then_some(now as i64 + d)
}
impl Acked {
    /// noteAck
    pub fn note(&mut self, ack16: u16, now: u32) {
        let Some(t) = widen(ack16, now) else { return };
        if t > self.at as i64 && self.ring.iter().any(|(k, _)| *k as i64 == t) {
            self.at = t as u32;
        }
    }
    /// ackedBase: the body to code on; None: a key frame (no word yet, a key frame asked for, an acknowledgement older
    /// than the ring)
    pub fn base(&self, now: u32) -> Option<Rc<Vec<u8>>> {
        if self.at == 0 || now.wrapping_sub(self.at) > ACKED_RING {
            return None;
        }
        self.ring.iter().find(|(k, _)| *k == self.at).map(|(_, b)| b.clone())
    }
    /// ackedSent
    pub fn sent(&mut self, tick: u32, body: Rc<Vec<u8>>) {
        match self.ring.iter_mut().find(|(k, _)| *k == tick) {
            Some(e) => e.1 = body,
            None => self.ring.push_back((tick, body)),
        }
        while self.ring.front().map_or(false, |(t, _)| *t as i64 <= tick as i64 - ACKED_RING as i64) {
            self.ring.pop_front();
        }
    }
    #[cfg(test)]
    fn len(&self) -> usize {
        self.ring.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[allow(unused_imports)] use crate::ticknum::{t::*, Num, Tick};

    /// inputBundle.ts encodeBundle, for the vectors below
    fn encode(list: &[(u32, u32, u32)], ack: Option<u16>) -> Vec<u8> {
        let mut b = vec![BIN_INPUT_R | ack.is_some() as u8, 0];
        if let Some(a) = ack {
            b.extend_from_slice(&a.to_le_bytes());
        }
        let n = list.len().min(MAX);
        let mut count = 0;
        for i in 0..n {
            let e = list[list.len() - 1 - i];
            if i == 0 {
                b.extend_from_slice(&e.0.to_le_bytes());
            } else {
                let d = list[list.len() - i].0.wrapping_sub(e.0);
                if !(1..=255).contains(&d) {
                    break;
                }
                b.push(d as u8);
            }
            let hi = (e.1 >> 8) & 0xff;
            b.push((hi != 0) as u8 | ((e.2 != 0) as u8) << 1);
            b.push(e.1 as u8);
            if hi != 0 {
                b.push(hi as u8);
            }
            if e.2 != 0 {
                b.extend_from_slice(&(e.2 as u16).to_le_bytes());
            }
            count += 1;
        }
        b[1] = count;
        b
    }

    #[test]
    fn bundles() {
        // (the bytes `npx tsx -e` prints for encodeBundle([{seq:1000,keys:8,aim:0},{seq:1004,keys:0x108,aim:0},{seq:1005,keys:1,aim:513}], 4660))
        let ts = [0x21, 3, 0x34, 0x12, 0xed, 3, 0, 0, 2, 1, 1, 2, 1, 1, 8, 1, 4, 0, 8];
        assert_eq!(encode(&[(1000, 8, 0), (1004, 0x108, 0), (1005, 1, 513)], Some(4660)), ts);
        // (the aim rides above bit 16: net.rs with_aim)
        assert_eq!(decode_bundle(&ts, 0xfff).map(|(l, a)| (ql(&l), a)), Some((vec![(1000, 8), (1004, 0x108), (1005, 1 | 513 << 16)], Some(4660))));
        assert_eq!(decode_bundle(&ts, 0xff).map(|(l, a)| (ql(&l), a)), Some((vec![(1000, 8), (1004, 8), (1005, 1 | 513 << 16)], Some(4660))));
        // a plain bundle of the newest input and three changes is 19 bytes with an ack (17 without)
        let plain = encode(&[(10, 1, 0), (20, 2, 0), (30, 4, 0), (31, 4, 0)], None);
        assert_eq!(plain.len(), 17);
        assert_eq!(decode_bundle(&plain, 0xfff).map(|(l, a)| (ql(&l), a)), Some((vec![(10, 1), (20, 2), (30, 4), (31, 4)], None)));
        // malformed: no entries, too many, cut short, bytes left over, a gap of 0, a gap past the seq
        assert_eq!(decode_bundle(&[0x20, 0], 0xfff), None);
        assert_eq!(decode_bundle(&[0x20, 9, 1, 0, 0, 0, 0, 1], 0xfff), None);
        assert_eq!(decode_bundle(&plain[..plain.len() - 1], 0xfff), None);
        let mut long = plain.clone();
        long.push(0);
        assert_eq!(decode_bundle(&long, 0xfff), None);
        assert_eq!(decode_bundle(&[0x20, 2, 5, 0, 0, 0, 0, 1, 0, 0, 1], 0xfff), None);
        assert_eq!(decode_bundle(&[0x20, 2, 5, 0, 0, 0, 0, 1, 6, 0, 1], 0xfff), None);
        assert!(is_ack_only(&[0x22, 1, 2]) && !is_ack_only(&[0x22, 1]) && !is_bundle(&[0x22, 1, 2]) && is_bundle(&[0x21, 1]));
        // (a classic input and a short one are neither)
        assert!(!is_bundle(&[1, 0, 0, 0, 0, 0]) && !is_bundle(&[0x10, 0, 0, 0]));
    }

    struct S {
        queue: Vec<(Num, u32)>,
        next_seq: Num,
        last_heard: Num,
        keys: u32,
        late: bool,
        ran_seq: Num,
    }
    impl S {
        fn new() -> S {
            S { queue: vec![], next_seq: Num::ZERO, last_heard: Num::ZERO, keys: 0, late: false, ran_seq: Num::ZERO }
        }
        fn io(&mut self) -> SeatIn<'_> {
            SeatIn { queue: &mut self.queue, next_seq: &mut self.next_seq, last_heard: &mut self.last_heard, keys: &mut self.keys, late: &mut self.late, ran_seq: &mut self.ran_seq, rate: Rate::ONE }
        }
        /// the room's tick for this seat (net.rs step_room)
        fn tick(&mut self) {
            if self.next_seq.wire() != 0 && self.next_seq.wire() <= self.last_heard.wire() + 30 {
                while !self.queue.is_empty() && self.queue[0].0 <= self.next_seq {
                    let c = self.queue.remove(0);
                    self.keys = c.1;
                    self.ran_seq = c.0;
                }
                self.next_seq += qn(1);
            }
        }
    }

    /// inputDedupe.ts's cases (each line's numbers are what acceptInputs gives for the same calls): copies skipped, a lost change put back at its own tick, a late one applied
    /// once and only when newer than the change in effect
    #[test]
    fn inputs_once() {
        let mut s = S::new();
        // the first packet, then its copy with one more input
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(100, 1)])), (0, 0, 0));
        assert_eq!((s.next_seq.wire(), s.last_heard.wire(), ql(&s.queue)), (100, 100, vec![(100, 1)]));
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(100, 1), (101, 1)])), (1, 0, 0));
        assert_eq!(ql(&s.queue), vec![(100, 1), (101, 1)]);
        // a packet lost: 103 (a change) never came alone; the next carries it behind 105
        queue_input(&mut s.io(), qn(105), 2);
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(103, 4), (105, 2), (106, 2)])), (1, 1, 0));
        assert_eq!(ql(&s.queue), vec![(100, 1), (101, 1), (103, 4), (105, 2), (106, 2)]);
        // the ticks run: each change at its own tick
        let mut seen = vec![];
        for _ in 0..7 {
            s.tick();
            seen.push(s.keys);
        }
        assert_eq!(seen, vec![1, 1, 1, 4, 4, 2, 2]);
        assert_eq!((s.next_seq.wire(), s.ran_seq.wire()), (107, 106));
        // its tick has run: a copy of what ran is skipped, an older change never puts keys back
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(103, 4), (106, 2)])), (2, 0, 0));
        assert!(!s.late && s.keys == 2);
        // a change that came too late (tick 110 ran without it): applied at once, flagged late, once
        for _ in 0..5 {
            s.tick();
        }
        s.last_heard = qn(111);
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(110, 8)])), (0, 1, 0));
        assert!(s.late && s.keys == 8 && s.ran_seq.wire() == 110);
        s.late = false;
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(110, 8)])), (1, 0, 0));
        assert!(!s.late);
        // an older late one after it: the keys the page let go of don't come back
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(109, 1)])), (1, 0, 0));
        assert_eq!(s.keys, 8);
        // the classic path is Room.queueInput as before: a late change taken, the queue cut back by an older seq
        let mut c = S::new();
        queue_input(&mut c.io(), qn(50), 1);
        queue_input(&mut c.io(), qn(52), 2);
        queue_input(&mut c.io(), qn(51), 4);
        assert_eq!(ql(&c.queue), vec![(50, 1), (51, 4)]);
        c.tick();
        c.tick();
        c.tick();
        queue_input(&mut c.io(), qn(51), 9);
        assert!(c.late && c.keys == 9 && c.ran_seq.wire() == 51);
    }

    /// a seat's queue stays within its cap whatever a page sends: a far-future entry in a bundle is ignored (lastHeard
    /// stays), and after a far-future classic input every seq a flood of bundles names is kept at most QUEUE_MOST deep
    #[test]
    fn queue_capped() {
        let mut s = S::new();
        accept_inputs(&mut s.io(), &nl(&[(1000, 1)]));
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(1000 + QUEUE_MOST as u32 + 1, 2), (4_000_000_000, 4)])), (0, 0, 2));
        assert_eq!((s.last_heard.wire(), s.queue.len()), (1000, 1), "far-future entries dropped, lastHeard where it was");
        assert_eq!(accept_inputs(&mut s.io(), &nl(&[(1000 + QUEUE_MOST as u32, 2)])), (0, 0, 0));
        assert_eq!(s.last_heard.wire(), 1000 + QUEUE_MOST as u32, "the furthest one in reach taken");
        // the single-input path the same: dropped before anything is read or written; the first input of a
        // connection is always in reach (it sets nextSeq)
        let mut s = S::new();
        assert!(queue_input(&mut s.io(), qn(4_000_000_000), 1) && s.next_seq.wire() == 4_000_000_000, "the first input, whatever its seq");
        let mut s = S::new();
        queue_input(&mut s.io(), qn(1000), 1);
        assert!(!queue_input(&mut s.io(), qn(4_000_000_000), 1) && !queue_input(&mut s.io(), qn(1241), 1));
        assert_eq!((s.last_heard.wire(), s.next_seq.wire(), ql(&s.queue), s.late), (1000, 1000, vec![(1000, 1)], false));
        assert!(queue_input(&mut s.io(), qn(1240), 2));
        // a flood of bundles naming every seq it can: lastHeard never past nextSeq + 240, the queue never past 240
        let mut most = 0;
        for i in 0..200_000u32 {
            let near = s.next_seq.wire() + (i * 31) % 241;
            accept_inputs(&mut s.io(), &nl(&[(1001 + (i * 7919) % 100_000, i & 7), (near, 1), (4_000_000_000 - i, 2)]));
            most = most.max(s.queue.len());
            assert!(s.last_heard.wire() <= s.next_seq.wire() + QUEUE_MOST as u32);
            if i % 640 == 0 {
                s.tick();
            }
        }
        assert!(most <= QUEUE_MOST, "the queue's most: {most}");
        // an honest page's bundles are untouched by it: every tick's change at its own tick
        let mut h = S::new();
        let mut seen = vec![];
        for t in 0..600u32 {
            let seq = 5000 + t;
            let list: Vec<(u32, u32)> = (0..4).rev().filter(|d| seq >= 5000 + d * 7).map(|d| (seq - d * 7, (seq - d * 7) / 7 % 8)).collect();
            let got = accept_inputs(&mut h.io(), &nl(&list));
            assert_eq!((got.1, got.2), (0, 0));
            if t >= 2 {
                h.tick();
                seen.push((h.next_seq.wire() - 1, h.keys));
            }
        }
        assert!(seen.iter().all(|(seq, keys)| *keys == seq / 7 % 8), "each tick ran its own keys");
        assert!(h.queue.len() <= 4);
    }

    #[test]
    fn acked() {
        let body = |t: u32| Rc::new(vec![2u8, t as u8, (t >> 8) as u8]);
        let mut a = Acked::default();
        // no word yet: key frames
        assert!(a.base(100).is_none());
        for t in 100..110 {
            a.sent(t, body(t));
        }
        // an acknowledgement of a tick it was sent: coded on that body from now on
        a.note(105, 110);
        assert_eq!((a.at, a.base(110).map(|b| b[1])), (105, Some(105)));
        // an older one, one never sent, one from the future: ignored
        a.note(103, 110);
        a.note(99, 110);
        a.note(200, 110);
        assert_eq!(a.at, 105);
        a.note(109, 110);
        assert_eq!(a.at, 109);
        // the ring keeps ACKED_RING ticks; a base older than that: a key frame
        for t in 110..300 {
            a.sent(t, body(t));
        }
        assert_eq!(a.len(), ACKED_RING as usize);
        assert!(a.base(299).is_none());
        a.note(250, 299);
        assert_eq!(a.base(299).map(|b| b[1]), Some(250));
        assert!(a.base(250 + ACKED_RING).is_some() && a.base(251 + ACKED_RING).is_none());
        // a key frame asked for
        a.at = 0;
        assert!(a.base(299).is_none());
        // the low 16 bits widen to the tick at or before now
        let mut w = Acked::default();
        w.sent(65_530, body(65_530));
        w.sent(65_540, body(65_540));
        w.note((65_540u32 & 0xffff) as u16, 65_545);
        assert_eq!(w.at, 65_540);
        assert_eq!(widen(4, 65_545), Some(65_540));
        assert_eq!(widen(10, 5), None);
        assert_eq!(widen(65_530, 10), Some(-6));
    }
}
