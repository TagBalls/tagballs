//! Cloak (invis), enforced per viewer as room.ts does it (cloakView, canSee and broadcastTick's per-viewer part): an
//! enemy's snapshot leaves out a cloaked ball unless their ball is within cloakReveal of it, and keeps it until they're
//! past cloakHide (no flicker at the edge); teammates and spectators always get it. A viewer who can't see it isn't
//! sent its HIDDEN_EVENTS either (where it boosted, went through a portal, emoted, ...). Worked out at the tick's
//! snapshot; net.rs sends each socket its own body (body_for) and events (withheld), compare.rs checks both against the
//! recorded sockets (trace-record.ts VIEWS=1). The bot brain gets every ball, as Node's brain does: its copy of the room
//! has no seenBy, so its bots never see a cloaked enemy (botBrainWorld.ts).
use super::{js_hypot, Event, Room};
use super::powers::PU_INVIS;

/// constants.ts POWER.cloakReveal, cloakHide
const REVEAL: f64 = 2.0;
const HIDE: f64 = 2.5;

/// room.ts HIDDEN_EVENTS: the events that would give away where a cloaked ball is (by its id)
fn hidden_event(e: &Event) -> Option<u8> {
    match e {
        Event::Boost { id, .. } | Event::Portal { id, .. } | Event::Emote { id, .. } | Event::EggToss { id, .. } | Event::Horn { id, .. } | Event::Spray { id, .. } | Event::Fun { id, .. } | Event::Hook { id, .. } | Event::Blink { id, .. } => Some(*id),
        // (a pound's landing shoves everyone near: they are told; the other gravity moments are the ball's own)
        Event::Gpu { id, what, .. } if *what != "pound" => Some(*id),
        _ => None,
    }
}

/// a ball record's length in a snapshot body (shared/protocol.ts: the air, extra and piece blocks)
fn rec_len(b: &[u8], o: usize) -> usize {
    let mut n = 23;
    if b[o + 1] & 128 != 0 {
        n += 8;
    }
    if b[o + 18] & 0x40 != 0 {
        n += 7;
    }
    if b[o + 18] & 0x20 != 0 {
        n += 7 + if b[o + n] & 0x80 != 0 { 2 } else { 0 };
    }
    n
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.cloakView: who sees each cloaked ball now (seenBy), and per viewer the balls left out of theirs
    pub(crate) fn cloak_view(&mut self) {
        self.pz.hidden.clear();
        let t = self.tick;
        if !self.players.iter().any(|p| p.pu[PU_INVIS] > t || !p.pw.seen_by.is_empty()) {
            return;
        }
        for ci in 0..self.players.len() {
            let c = &self.players[ci];
            if !c.alive || c.h < 0 || c.pu[PU_INVIS] <= t {
                self.players[ci].pw.seen_by.clear();
                continue;
            }
            let (cid, cteam) = (c.id, c.team);
            let (qx, qy) = { let b = self.sim.body(c.h); (b.px, b.py) };
            for vi in 0..self.players.len() {
                let v = &self.players[vi];
                if v.team == 0 || v.team == cteam {
                    continue;
                }
                let vid = v.id;
                let d = if v.alive && v.h >= 0 { let b = self.sim.body(v.h); js_hypot(b.px - qx, b.py - qy) } else { f64::INFINITY };
                let seen = &mut self.players[ci].pw.seen_by;
                let has = seen.contains(&vid);
                if if has { d > HIDE } else { d >= REVEAL } {
                    seen.retain(|&x| x != vid);
                } else if !has {
                    seen.push(vid);
                }
                if !self.players[ci].pw.seen_by.contains(&vid) {
                    match self.pz.hidden.iter_mut().find(|h| h.0 == vid) {
                        Some(h) => h.1.push(cid),
                        None => self.pz.hidden.push((vid, vec![cid])),
                    }
                }
            }
        }
        // (and no word of where a cloaked ball a viewer can't see just went: its HIDDEN_EVENTS, beside what
        // viewfilter.rs withholds)
        for (v, balls) in self.pz.hidden.clone() {
            let more: Vec<usize> = self.events.iter().enumerate().filter_map(|(n, e)| hidden_event(e).filter(|id| balls.contains(id)).map(|_| n)).collect();
            if more.is_empty() {
                continue;
            }
            match self.view_hide.iter_mut().find(|x| x.0 == v) {
                Some(x) => {
                    for n in more {
                        if !x.1.contains(&n) {
                            x.1.push(n);
                        }
                    }
                    x.1.sort();
                }
                None => self.view_hide.push((v, more)),
            }
        }
    }
    /// the balls this viewer's snapshot leaves out this tick (Cloak), sorted
    pub fn hidden_balls(&self, viewer: u8) -> Vec<u8> {
        let mut v = self.pz.hidden.iter().find(|h| h.0 == viewer).map_or(vec![], |h| h.1.clone());
        v.sort();
        v
    }
    /// the tick's snapshot body without these balls: encodeSnapshot of the balls left (their records, and their
    /// entries in the tagged blocks; a block left empty goes)
    #[allow(dead_code)]
    pub fn body_without(&self, hidden: &[u8]) -> Vec<u8> {
        self.body_without_v(hidden, false)
    }
    /// the same for a page on wire 3 or not: the contraptions' props block kept at the end (contraptions.rs)
    pub fn body_without_v(&self, hidden: &[u8], f32: bool) -> Vec<u8> {
        let (b, props) = self.body_parts(f32);
        let mut out = cut_body(b, hidden);
        out.extend_from_slice(props);
        out
    }
}

/// a snapshot body without these balls (Room::body_without)
pub fn cut_body(b: &[u8], hidden: &[u8]) -> Vec<u8> {
    {
        let n = b[9] as usize;
        let mut out = b[..11].to_vec();
        let (mut o, mut kept) = (11, 0u8);
        for _ in 0..n {
            let len = rec_len(b, o);
            if !hidden.contains(&b[o]) {
                out.extend_from_slice(&b[o..o + len]);
                kept += 1;
            }
            o += len;
        }
        while o + 3 <= b.len() {
            let (m, l) = (b[o], b[o + 1] as usize | (b[o + 2] as usize) << 8);
            let part = &b[o + 3..o + 3 + l];
            let each = match m {
                0xb3 | 0xb4 => 3,
                0xb7 | 0xb8 => 2,
                // (the cannon block, cannon.rs)
                0xb6 => 5,
                // (Rocket and Spin dash, spinrocket.rs)
                0xba => 4,
                // (the arena's block, shell.rs: the big ball's entry is never hidden)
                0xb9 => 10,
                _ => 0,
            };
            if m == 0xab {
                // (the abilities' block: their rows and meters, abilities.rs)
                if let Some(left) = super::abilities::cut_ab(part, hidden) {
                    out.push(m);
                    out.extend_from_slice(&(left.len() as u16).to_le_bytes());
                    out.extend_from_slice(&left);
                }
            } else if m == super::SNAP_AJ_MARK {
                // (the air jumps block: one id each; kept even empty)
                let left: Vec<u8> = part.iter().filter(|e| !hidden.contains(e)).copied().collect();
                out.push(m);
                out.extend_from_slice(&(left.len() as u16).to_le_bytes());
                out.extend_from_slice(&left);
            } else if m == super::items::SNAP_ITEM_MARK {
                // (the item block: its rows, the block kept even empty, as ItemKeeper.tag makes it: items.rs)
                let left: Vec<u8> = part.chunks(5).filter(|e| !hidden.contains(&e[0])).flatten().copied().collect();
                out.push(m);
                out.extend_from_slice(&(left.len() as u16).to_le_bytes());
                out.extend_from_slice(&left);
            } else if m == super::boxy::SNAP_SHAPE_MARK {
                // (the shape block, boxy.rs: the shape, then its rows; gone when none is left)
                let left: Vec<u8> = part[1..].chunks(3).filter(|e| !hidden.contains(&e[0])).flatten().copied().collect();
                if !left.is_empty() {
                    out.push(m);
                    out.extend_from_slice(&((left.len() + 1) as u16).to_le_bytes());
                    out.push(part[0]);
                    out.extend_from_slice(&left);
                }
            } else if m == super::arrows::SNAP_ARROW_MARK {
                // (the arrows block: their rows, arrows.rs)
                if let Some(left) = super::arrows::cut_arrows(part, hidden) {
                    out.push(m);
                    out.extend_from_slice(&(left.len() as u16).to_le_bytes());
                    out.extend_from_slice(&left);
                }
            } else if each == 0 {
                out.extend_from_slice(&b[o..o + 3 + l]);
            } else {
                let left: Vec<u8> = part.chunks(each).filter(|e| !hidden.contains(&e[0])).flatten().copied().collect();
                if !left.is_empty() {
                    out.push(m);
                    out.extend_from_slice(&(left.len() as u16).to_le_bytes());
                    out.extend_from_slice(&left);
                }
            }
            o += 3 + l;
        }
        out[9] = kept;
        out
    }
}


#[cfg(test)]
mod tests {
    /// a body of three balls (2 in the air with its extra block, 5 plain, 9 with its extra block) and a Slow-mo and a
    /// Heavy block naming 2 and 9: leaving out 9 drops its record and its entries; leaving out 2 and 9 drops the Heavy
    /// block, keeps the Slow-mo's other entry, and the count follows
    #[test]
    fn body_without_balls() {
        let ball = |id: u8, air: bool, ext: bool| {
            let mut r = vec![0u8; 23];
            r[0] = id;
            r[1] = 1 | if air { 128 } else { 0 };
            r[18] = if ext { 0x40 } else { 0 };
            if air {
                r.extend_from_slice(&[7; 8]);
            }
            if ext {
                r.extend_from_slice(&[id; 7]);
            }
            r
        };
        let (b2, b5, b9) = (ball(2, true, true), ball(5, false, false), ball(9, false, true));
        let head = vec![2u8, 1, 0, 0, 0, 0, 0, 0, 0, 3, 0];
        let body = [head.clone(), b2.clone(), b5.clone(), b9.clone(), vec![0xb3, 6, 0, 2, 10, 1, 9, 20, 0, 0xb4, 3, 0, 9, 100, 1]].concat();
        assert_eq!(super::cut_body(&body, &[]), body);
        let mut want = [head.clone(), b2.clone(), b5.clone(), vec![0xb3, 3, 0, 2, 10, 1]].concat();
        want[9] = 2;
        assert_eq!(super::cut_body(&body, &[9]), want);
        let mut want = [head.clone(), b5.clone()].concat();
        want[9] = 1;
        assert_eq!(super::cut_body(&body, &[2, 9]), want);
    }
    /// the air jumps block goes by viewer too: a ball left out is not named there, the others stay
    #[test]
    fn air_jumps_without_balls() {
        let head = vec![2u8, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        let body = [head.clone(), vec![0xb1, 2, 0, 2, 9]].concat();
        assert_eq!(super::cut_body(&body, &[9]), [head.clone(), vec![0xb1, 1, 0, 2]].concat());
        assert_eq!(super::cut_body(&body, &[]), body);
    }
    /// a cloaked ball's own gravity moments are its own; a pound's landing is told to all
    #[test]
    fn gravity_moments_hidden() {
        let e = |what| super::Event::Gpu { id: 4, what, x: 1.0, y: 1.0 };
        assert_eq!((super::hidden_event(&e("wall")), super::hidden_event(&e("pound"))), (Some(4), None));
    }
}
