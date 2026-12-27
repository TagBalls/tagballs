use super::*;

/// the snapshot's tagged block of teammates' aims (shared/teamAim.ts SNAP_TEAM_AIM_MARK)
pub const SNAP_TEAM_AIM_MARK: u8 = 0xb0;
/// a page's aim message's type byte (shared/teamAim.ts BIN_AIM)
pub const BIN_AIM: u8 = 0x24;
/// the egg carrier's aim at most 10 times a second
pub const GAP_CARRIER: u32 = 6;
/// everyone else's at most 4 times a second
pub const GAP_OTHER: u32 = 15;
/// a teammate not holding the egg shows this long after their aim last changed (1.5 s)
pub const SHOW_TICKS: u32 = 90;

/// a page's binary message is an aim
pub fn is_aim(p: &[u8]) -> bool {
    p.len() == 2 && p[0] == BIN_AIM
}

#[derive(Clone, Copy)]
struct Row {
    pid: u8,
    joined: u32,
    /// the newest angle heard, and whether it came since the last one passed on
    heard: u8,
    new: bool,
    /// the angle passed on, when, and when it last changed
    shown: u8,
    shown_at: u32,
    changed_at: Option<u32>,
}

/// the room's teammates' aims: what each person sent, what goes out this tick to each team
#[derive(Default)]
pub struct TeamAim {
    rows: Vec<Row>,
    /// this tick's block body for red (0) and blue (1): (id, angle) pairs, None when nobody shows
    blocks: [Option<Vec<u8>>; 2],
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Eggball (not Frisbee or Basketball): the only mode whose throws go where you point that shares aims
    fn team_aim_mode(&self) -> bool {
        self.eggs.egg.as_ref().map_or(false, |e| !e.disc && !e.hoop)
    }
    /// a page's aim message from ball `pid` (is_aim); kept for a seated human on red or blue in Eggball, else dropped
    pub fn team_aim_in(&mut self, pid: u8, p: &[u8]) {
        if !is_aim(p) || !self.team_aim_mode() {
            return;
        }
        let Some(i) = self.index_of(pid) else { return };
        let pl = &self.players[i];
        if pl.bot.is_some() || !(pl.team == 1 || pl.team == 2) {
            return;
        }
        let joined = pl.joined;
        let rows = &mut self.team_aim.rows;
        match rows.iter_mut().find(|r| r.pid == pid) {
            Some(r) if r.joined == joined => {
                r.heard = p[1];
                r.new = true;
            }
            // (an id used again by a new player: their own row, nothing of the last one's shown)
            Some(r) => *r = Row { pid, joined, heard: p[1], new: true, shown: 0, shown_at: 0, changed_at: None },
            // (at most one row a ball: 255 ids)
            None => rows.push(Row { pid, joined, heard: p[1], new: true, shown: 0, shown_at: 0, changed_at: None }),
        }
    }
    /// at the tick's snapshot: each row passed on at its pace, and each team's block
    pub(crate) fn team_aim_tick(&mut self) {
        self.team_aim.blocks = [None, None];
        if self.team_aim.rows.is_empty() {
            return;
        }
        if !self.team_aim_mode() {
            self.team_aim.rows.clear();
            return;
        }
        let t = self.tick;
        let holder = self.eggs.egg.as_ref().map_or(0, |e| e.st.holder);
        let mut rows = std::mem::take(&mut self.team_aim.rows);
        // (a player who left, or whose id is someone new's now, goes)
        rows.retain(|r| self.index_of(r.pid).map_or(false, |i| self.players[i].joined == r.joined));
        let mut blocks: [Option<Vec<u8>>; 2] = [None, None];
        for r in rows.iter_mut() {
            let p = &self.players[self.index_of(r.pid).unwrap()];
            let carrier = holder != 0 && holder == r.pid;
            let gap = if carrier { GAP_CARRIER } else { GAP_OTHER };
            // (a page sends only on change, so anything new is a pointer that moved, even back to the angle shown)
            if r.new && (r.changed_at.is_none() || t.wrapping_sub(r.shown_at) >= gap) {
                r.new = false;
                r.shown = r.heard;
                r.shown_at = t;
                r.changed_at = Some(t);
            }
            let fresh = r.changed_at.map_or(false, |c| t.wrapping_sub(c) < SHOW_TICKS);
            if !p.alive || p.bot.is_some() || !(p.team == 1 || p.team == 2) || !(carrier || fresh) {
                continue;
            }
            blocks[p.team as usize - 1].get_or_insert_with(Vec::new).extend_from_slice(&[r.pid, r.shown]);
        }
        self.team_aim.rows = rows;
        self.team_aim.blocks = blocks;
    }
    /// this tick's teammates' aims for a seated viewer on `team` (ball `me`): the block's (id, angle) pairs less their own,
    /// None when none
    pub fn team_aim_for(&self, me: u8) -> Option<Vec<u8>> {
        let team = self.index_of(me).map(|i| self.players[i].team)?;
        if !(team == 1 || team == 2) {
            return None;
        }
        let b = self.team_aim.blocks[team as usize - 1].as_ref()?;
        let out: Vec<u8> = b.chunks_exact(2).filter(|c| c[0] != me).flatten().copied().collect();
        (!out.is_empty()).then_some(out)
    }
}

/// `body` with the teammates' aim block `pairs` after its tagged blocks (before the props block): None for a body the
/// walk can't read (it goes as it is)
pub fn with_block(body: &[u8], pairs: &[u8]) -> Option<Vec<u8>> {
    let at = crate::wire::tags_end(body)?;
    let mut out = Vec::with_capacity(body.len() + 3 + pairs.len());
    out.extend_from_slice(&body[..at]);
    out.push(SNAP_TEAM_AIM_MARK);
    out.extend_from_slice(&(pairs.len() as u16).to_le_bytes());
    out.extend_from_slice(pairs);
    out.extend_from_slice(&body[at..]);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::super::{Room, PHASE_PLAYING};
    use super::*;
    use crate::room::egg::Phase;
    use serde_json::Value;

    /// two reds and a blue on an Eggball map, playing (egg.rs tests' four_on)
    fn three() -> (Room, [u8; 3]) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-egg-f-keyterrain.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }, { "name": "R2", "team": 1 }, { "name": "B1", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2]).expect("map engine");
        room.phase = PHASE_PLAYING;
        room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        room.egg_after_step();
        let id = |n: &str| room.players.iter().find(|p| p.name == n).unwrap().id;
        let ids = [id("R1"), id("R2"), id("B1")];
        for p in room.players.iter_mut() {
            p.alive = true;
        }
        (room, ids)
    }
    fn tick(room: &mut Room) {
        room.tick += 1;
        room.team_aim_tick();
    }

    /// a red's aim reaches the other red, never the blue or the red who sent it
    #[test]
    fn teammates_only() {
        let (mut room, [r1, r2, b1]) = three();
        room.team_aim_in(r1, &[BIN_AIM, 40]);
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), Some(vec![r1, 40]));
        assert_eq!(room.team_aim_for(b1), None);
        assert_eq!(room.team_aim_for(r1), None);
        // (the blue's own reaches no red)
        room.team_aim_in(b1, &[BIN_AIM, 7]);
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), Some(vec![r1, 40]));
        assert_eq!(room.team_aim_for(b1), None);
    }

    /// passed on at most every GAP_OTHER ticks off the egg and every GAP_CARRIER with it; a still aim stops showing
    /// SHOW_TICKS after its last change, the carrier's never
    #[test]
    fn pace_and_expiry() {
        let (mut room, [r1, r2, _]) = three();
        room.team_aim_in(r1, &[BIN_AIM, 1]);
        tick(&mut room);
        let mut seen = vec![];
        for k in 2..=60u8 {
            room.team_aim_in(r1, &[BIN_AIM, k]);
            tick(&mut room);
            let a = room.team_aim_for(r2).unwrap()[1];
            if seen.last() != Some(&a) {
                seen.push(a);
            }
        }
        // (60 ticks: 1, then every 15th)
        assert_eq!(seen, vec![1, 16, 31, 46]);
        // (the change heard last, 60, goes on the next tick (its gap is up), then shows SHOW_TICKS)
        for _ in 0..SHOW_TICKS {
            tick(&mut room);
        }
        assert_eq!(room.team_aim_for(r2).map(|v| v[1]), Some(60));
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), None, "a still aim off the egg stops showing");
        // (the carrier: every 6th tick, shown while they hold it)
        room.eggs.egg.as_mut().unwrap().st.holder = r1;
        let mut n = 0;
        let mut last = 0;
        for k in 100..160u8 {
            room.team_aim_in(r1, &[BIN_AIM, k]);
            tick(&mut room);
            let a = room.team_aim_for(r2).unwrap()[1];
            if a != last {
                n += 1;
                last = a;
            }
        }
        assert_eq!(n, 10, "10 a second for the carrier");
        for _ in 0..600 {
            tick(&mut room);
        }
        // (the last one heard, 159, went at the next gap and stays while they hold the egg)
        assert_eq!(room.team_aim_for(r2).map(|v| v[1]), Some(159), "the carrier's still aim stays");
    }

    /// dropped: a wrong length or type, a spectator, outside Eggball, a popped ball, a player who left
    #[test]
    fn drops() {
        assert!(is_aim(&[BIN_AIM, 0]) && !is_aim(&[BIN_AIM]) && !is_aim(&[BIN_AIM, 1, 2]) && !is_aim(&[0x22, 1]));
        let (mut room, [r1, r2, _]) = three();
        room.team_aim_in(r1, &[BIN_AIM, 9, 9]);
        room.team_aim_in(r1, &[0x23, 9]);
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), None);
        room.team_aim_in(r1, &[BIN_AIM, 9]);
        let i = room.index_of(r1).unwrap();
        room.players[i].alive = false;
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), None, "popped");
        room.players[i].alive = true;
        room.players[i].team = 0;
        room.team_aim_in(r1, &[BIN_AIM, 10]);
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), None, "a spectator");
        room.players[i].team = 1;
        room.eggs.egg.as_mut().unwrap().disc = true;
        room.team_aim_in(r1, &[BIN_AIM, 11]);
        tick(&mut room);
        assert_eq!(room.team_aim_for(r2), None, "Frisbee");
        assert!(room.team_aim.rows.is_empty());
    }

    /// The cost, measured: an 8-person Eggball game (4 v 4) stepped 40 s (30 counted), every ball rolling and changing
    /// keys, the egg changing hands every 3 s, and every person's pointer turning all the time (the most there can be:
    /// each page sends at its pace, the carrier's 10 a second, the rest 4). Each page's coded body (wire 6, the room's own
    /// coder) on its own last one, with its team's block (less its own) and without: the extra bytes a second per player.
    /// The frame head, TLS, TCP and IP are the same either way (the block rides the snapshot each page already gets).
    /// Printed (`cargo test cost_per_player -- --nocapture`); held under 125 bytes a second (1 kbit/s).
    #[test]
    fn cost_per_player() {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bpe-egg-f-keyterrain.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let names = ["R1", "R2", "R3", "R4", "B1", "B2", "B3", "B4"];
        base["players"] = serde_json::Value::Array(names.iter().enumerate().map(|(k, n)| serde_json::json!({ "name": n, "team": if k < 4 { 1 } else { 2 } })).collect());
        let mut room = Room::from_map(&map, &base, &[1, 1, 1, 1, 2, 2, 2, 2]).expect("map engine");
        room.phase = PHASE_PLAYING;
        room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
        let ids: Vec<u8> = names.iter().map(|n| room.players.iter().find(|p| p.name == *n).unwrap().id).collect();
        let mut seed = 7u32;
        let mut rnd = move || {
            seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
            seed >> 8
        };
        let mode = crate::wire::Mode { field: true, age: false, w5: true, w6: true, w7: false };
        let (mut sa, mut sb) = (crate::wire::Scratch::default(), crate::wire::Scratch::default());
        let mut out = vec![];
        let (mut pa, mut pb): (Vec<Option<Vec<u8>>>, Vec<Option<Vec<u8>>>) = (vec![None; 8], vec![None; 8]);
        let (mut with, mut without, mut shown) = (0usize, 0usize, 0usize);
        let mut ang = [0u8; 8];
        let mut sent = [0u32; 8];
        const TICKS: u32 = 2400;
        const FROM: u32 = 600;
        for t in 0..TICKS {
            if t % 180 == 0 {
                room.eggs.egg.as_mut().unwrap().st.holder = ids[(t / 180) as usize % 8];
            }
            let holder = room.eggs.egg.as_ref().unwrap().st.holder;
            for (k, &id) in ids.iter().enumerate() {
                let i = room.index_of(id).unwrap();
                room.players[i].alive = true;
                if rnd() % 20 == 0 {
                    room.players[i].keys = [1, 2, 4, 8, 5, 6, 9, 10][(rnd() % 8) as usize];
                }
                // (the pointer turns a 256th of a turn or two every frame; the page sends at its pace)
                ang[k] = ang[k].wrapping_add(1 + (rnd() % 2) as u8);
                let gap = if holder == id { 6 } else { 15 };
                if t.wrapping_sub(sent[k]) >= gap || t == 0 {
                    room.team_aim_in(id, &[BIN_AIM, ang[k]]);
                    sent[k] = t;
                }
            }
            room.step();
            let body = room.body.clone();
            for (k, &id) in ids.iter().enumerate() {
                let pairs = room.team_aim_for(id);
                let wb = pairs.as_ref().and_then(|p| with_block(&body, p)).unwrap_or_else(|| body.clone());
                crate::wire::code_body(pa[k].as_deref(), &wb, mode, &mut out, &mut sa);
                if t >= FROM {
                    with += out.len();
                    shown += pairs.map_or(0, |p| p.len() / 2);
                }
                pa[k] = Some(wb);
                crate::wire::code_body(pb[k].as_deref(), &body, mode, &mut out, &mut sb);
                if t >= FROM {
                    without += out.len();
                }
                pb[k] = Some(body.clone());
            }
        }
        let secs = (TICKS - FROM) as f64 / 60.0;
        let (a, b) = (with as f64 / 8.0 / secs, without as f64 / 8.0 / secs);
        println!("team-aim cost (wire 6 coded bodies, 4 v 4, every pointer turning): {b:.1} -> {a:.1} bytes a second per player, +{:.1} B/s = +{:.3} kbit/s; {:.2} teammates showing a frame", a - b, (a - b) * 8.0 / 1000.0, shown as f64 / 8.0 / (TICKS - FROM) as f64);
        assert!(shown > 0 && a > b, "the block went out");
        assert!(a - b < 125.0, "under 1 kbit/s a player: {:.1} B/s", a - b);
    }

    /// the block goes after the body's tagged blocks, before the props block, and a decoder reads it back
    #[test]
    fn spliced_after_the_tags() {
        // (a body of no balls: header, a tagged block 0xB7 of 2 bytes, then a props block 0xC7 ...)
        let mut b = vec![2u8, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0];
        b.extend_from_slice(&[0xb7, 2, 0, 5, 1, 0xc7, 1, 2, 3]);
        let out = with_block(&b, &[3, 200]).unwrap();
        assert_eq!(&out[..16], &b[..16]);
        assert_eq!(&out[16..21], &[SNAP_TEAM_AIM_MARK, 2, 0, 3, 200]);
        assert_eq!(&out[21..], &b[16..]);
        let s = crate::snapdec::decode(&out).unwrap();
        assert!(s.tags.iter().any(|t| t.0 == SNAP_TEAM_AIM_MARK && t.2 == 2));
        assert_eq!(s.props, Some(21));
        // (a body cut short: nothing spliced)
        assert!(with_block(&b[..5], &[3, 200]).is_none());
    }
}
