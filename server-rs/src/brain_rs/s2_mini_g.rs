//! Mini-games, group G, in the Rust brain (M2): the bots of Arrows and Death arrows on a top-down map, minis/groupG.ts
//! statement for statement. botTarget (decide's mode aim: keep a shooting distance from the nearest ball, circling it,
//! closing in when it is out of sight, running when one gets close: fleeFrom), and the shots after each think
//! (abilities.ts abBotKeys on the game's Arrows: S2-B's s2_abil.rs Abil, here with each ball's ability state from the
//! mode block, "a": a shot's rest `cd`). The sight line is hookCast on the copy's walls (a Rust room on the map, never
//! stepped). Ledge arrows on its side-view map too (gravBrain.ts GRAV_MINIS: no mode block, so no one is ever out in the
//! copy): sideTarget, a ledge about 9 tiles from the nearest foe, picked with the brain random every couple of seconds,
//! the nearest ledge when falling (the copy's bodies touch nothing, so isGrounded is false there), and the arrows' drop
//! in abBotKeys (s2_abil.rs). Per room.
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::jsnum::hypot;
use super::m2_pending::{cov, live, pos, target, MiniBase, Pt};
use super::s2_abil::Abil;
use super::world::{Phase, Room};

/// Arrows' mode object as the brain's copy keeps it, with the game's abilities
pub struct Arrows {
    pub base: MiniBase,
    /// bots: the side each circles the one it's shooting at (a Map by id)
    pub side: Vec<(u8, f64)>,
    pub abil: Abil,
    walls: super::s2_mini_e::OwnRoom,
    /// side view: the spots to stand on (once worked out), each bot's goal and until when (a Map by id)
    stands: Option<Vec<Pt>>,
    goal: Vec<(u8, Pt, i64)>,
}

impl Arrows {
    pub fn new(room: &Room) -> Arrows {
        Arrows { base: MiniBase::default(), side: vec![], abil: Abil::default(), walls: super::s2_mini_e::walls_of(room), stands: None, goal: vec![] }
    }
    /// standSpots: air over a ledge with ledge a tile either side under it too
    fn stand_spots(&mut self, room: &Room) -> Vec<Pt> {
        if let Some(s) = &self.stands {
            return s.clone();
        }
        let m = &room.map;
        let solid = |x: i64, y: i64| x >= 0 && y >= 0 && m.grid.get(y as usize).and_then(|r| r.get(x as usize)) == Some(&'#');
        let mut out = vec![];
        for y in 0..(m.h as i64 - 1) {
            for x in 1..(m.w as i64 - 1) {
                if !solid(x, y) && !solid(x, y - 1) && solid(x - 1, y + 1) && solid(x, y + 1) && solid(x + 1, y + 1) {
                    out.push(Pt { x: x as f64 + 0.5, y: y as f64 + 0.5 });
                }
            }
        }
        self.stands = Some(out.clone());
        out
    }
    /// sideTarget: stand on a ledge about 9 tiles from the nearest foe (a fresh pick every couple of seconds, or at once
    /// when falling: the nearest ledge then)
    fn side_target(&mut self, cx: &mut Ctx, me: usize, others: &[usize]) -> Option<Target> {
        let room: &Room = cx.room;
        let spots = self.stand_spots(room);
        if spots.is_empty() {
            cov(37);
            return None;
        }
        let q = pos(room, me);
        let id = room.players[me].id;
        let vy = room.players[me].body.as_ref().unwrap().vy;
        // (isGrounded: the copy's bodies touch nothing, so it is in the air)
        if vy > 2.0 {
            let (mut best, mut bd) = (spots[0], f64::INFINITY);
            for s in &spots {
                let d = (s.x - q.x).abs() + super::jsnum::max(0.0, q.y - s.y) * 2.0;
                if d < bd {
                    bd = d;
                    best = *s;
                }
            }
            cov(38);
            return Some(target(cx, best.x, best.y, true));
        }
        if let Some(&(_, p, until)) = self.goal.iter().find(|g| g.0 == id) {
            if room.tick < until {
                cov(39);
                return Some(target(cx, p.x, p.y, false));
            }
        }
        let (mut best, mut bs) = (spots[0], f64::INFINITY);
        for s in &spots {
            let foe = others.iter().map(|&o| {
                let oq = pos(room, o);
                hypot(oq.x - s.x, oq.y - s.y)
            }).fold(f64::INFINITY, super::jsnum::min);
            let score = (foe - 9.0).abs() + hypot(s.x - q.x, s.y - q.y) * 0.25 + cx.rng.random() * 3.0;
            if score < bs {
                bs = score;
                best = *s;
            }
        }
        let until = room.tick + 90 + (cx.rng.random() * 90.0).floor() as i64;
        match self.goal.iter_mut().find(|g| g.0 == id) {
            Some(g) => {
                g.1 = best;
                g.2 = until;
            }
            None => self.goal.push((id, best, until)),
        }
        cov(59);
        Some(target(cx, best.x, best.y, false))
    }
    /// modeFromState: Mini.brainIn(b.s, b.x), then each ball's ability state ("a": the shot's rest, cd; with the host's
    /// abilities also the Thrusters heading and the Grapple's meter and rope, s2_abil.rs ab_in: brain-abil-kinds. Before,
    /// only the rest came, and with the host's Thrusters the bots' walk keys went out as they were)
    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let _ = self.base.brain_in_head(room.phase);
        self.base.brain_in_tail(room.phase, &b["s"]);
        if b.get("a").is_some() {
            self.abil.ab_in(b);
        }
    }
    /// syncAbilities, once a state (the game's abilities: the map's own)
    pub fn sync(&mut self, room: &Room) {
        self.abil.sync(room);
    }

    /// botTarget(me): None undefined, Some(None) null (top-down maps)
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        if room.players[me].body.is_none() {
            cov(30);
            return None;
        }
        if room.phase == Phase::Countdown {
            cov(31);
            return Some(None);
        }
        // (side view, Ledge arrows)
        if room.map.gravity != 0.0 {
            let others: Vec<usize> = live(room).filter(|&i| i != me && self.base.in_round(room.players[i].id)).collect();
            if others.is_empty() {
                cov(60);
                return Some(None);
            }
            return Some(self.side_target(cx, me, &others));
        }
        let q = pos(room, me);
        let others: Vec<usize> = live(room).filter(|&i| i != me && self.base.in_round(room.players[i].id)).collect();
        if others.is_empty() {
            cov(32);
            return Some(None);
        }
        let (mut foe, mut fd) = (others[0], f64::INFINITY);
        for &o in &others {
            let oq = pos(room, o);
            let d = hypot(oq.x - q.x, oq.y - q.y);
            if d < fd {
                fd = d;
                foe = o;
            }
        }
        if fd < 3.5 {
            cov(33);
            let ahead: Vec<Pt> = others.iter().map(|&p| {
                let (x, y) = super::seen::place_ahead(cx, p, 0.3);
                Pt { x, y }
            }).collect();
            let spots = self.base.open_tiles(&cx.room.map);
            return Some(self.base.flee_from(cx, me, &ahead, &spots));
        }
        let oq = pos(room, foe);
        if let Some(f) = self.walls.sim.floors.as_mut() {
            f.ray = room.players[me].body.as_ref().map_or(0, |b| b.floor);
        }
        let seen = super::s2_knock::cast(&mut self.walls.sim, q.x, q.y, oq.x, oq.y).is_none();
        let id = room.players[me].id;
        let mut s = self.side.iter().find(|e| e.0 == id).map(|e| e.1).unwrap_or(if id % 2 == 1 { 1.0 } else { -1.0 });
        if room.tick % 180 == id as i64 % 180 {
            cov(36);
            s = -s;
        }
        match self.side.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = s,
            None => self.side.push((id, s)),
        }
        let (ux, uy) = ((q.x - oq.x) / fd, (q.y - oq.y) / fd);
        // in sight: hold about 8 tiles off and drift round; out of sight: close in
        cov(if seen { 34 } else { 35 });
        let want = if seen { 8.0 } else { 4.0 };
        Some(Some(target(cx, oq.x + ux * want - uy * s * 3.0, oq.y + uy * want + ux * s * 3.0, seen)))
    }
}
