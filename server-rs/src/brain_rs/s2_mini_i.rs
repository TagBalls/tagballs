//! Mini-games, group I, in the Rust brain (M2): Wisp's bots, minis/groupI.ts statement for statement. botTarget
//! (decide's mode aim: each team's nearest chases where the wisp is heading, the others cut it off round the far side;
//! while it's gone, the nearest goes where it will show and the rest spread round that spot), with the brain copy's side
//! of the mode: the constructor (the wisp's seed: one Math.random at the copy's making, room.ts makeMode), setup and
//! begin (place(): the wisp back on its start spot, fresh), extraIn (its place, speed and gone tick as the last step
//! left them). The grid sums are shared/minis/wisp.ts (solidPoint, blocked, wispSpots). Per room.
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::jsnum::{atan2, cos, hypot, max, min, sin};
use super::m2_pending::{cov, live, pos, pt, target, MiniBase, Pt};
use super::view::{is_diag_char, is_solid_char, ParsedMap};
use super::world::{Phase, Room};

/// wisp.ts WISP.r
const WR: f64 = 0.3;

/// solidPoint(m, x, y)
fn solid_point(m: &ParsedMap, x: f64, y: f64) -> bool {
    let (cx, cy) = (x.floor(), y.floor());
    if cx < 0.0 || cy < 0.0 || cx >= m.w as f64 || cy >= m.h as f64 {
        return true;
    }
    let c = m.grid[cy as usize][cx as usize];
    if c == ' ' || is_solid_char(c) {
        return true;
    }
    if !is_diag_char(c) {
        return false;
    }
    let (fx, fy) = (x - cx, y - cy);
    match c {
        '7' => fx + fy < 1.0,
        '9' => fy < fx,
        '1' => fy > fx,
        '3' => fx + fy > 1.0,
        _ => false,
    }
}
/// blocked(m, x, y, r): a body of radius r there touches a wall
fn blocked(m: &ParsedMap, ring: &[(f64, f64); 8], x: f64, y: f64, r: f64) -> bool {
    if solid_point(m, x, y) {
        return true;
    }
    ring.iter().any(|&(dx, dy)| solid_point(m, x + dx * r, y + dy * r))
}
/// wisp.ts RING: cos/sin of i·π/4 (V8's)
fn ring() -> [(f64, f64); 8] {
    std::array::from_fn(|i| {
        let a = (i as f64 * std::f64::consts::PI) / 4.0;
        (cos(a), sin(a))
    })
}

/// the wisp as the copy's bots read it (WispState's x, y, vx, vy, gone)
#[derive(Clone, Copy, Debug, Default)]
pub struct WispS {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub gone: f64,
}

/// Wisp's mode object as the brain's copy keeps it
pub struct Wisp {
    pub base: MiniBase,
    pub s: WispS,
    home: Pt,
    ring: [(f64, f64); 8],
}

impl Wisp {
    /// the constructor: spots, the start spot, newWisp at it (the seed's draw is the caller's: Math.random once)
    pub fn new(room: &Room) -> Wisp {
        let m = &room.map;
        let ring = ring();
        let mut spots = vec![];
        for y in 1..m.h - 1 {
            for x in 1..m.w - 1 {
                if !blocked(m, &ring, x as f64 + 0.5, y as f64 + 0.5, 1.4) {
                    spots.push(pt(x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        // startSpot: the middle, or the clear spot nearest it
        let mid = pt(m.w as f64 / 2.0, m.h as f64 / 2.0);
        let home = if !blocked(m, &ring, mid.x, mid.y, 1.0) {
            mid
        } else {
            let (mut best, mut bd) = (mid, f64::INFINITY);
            for p in &spots {
                let d = hypot(p.x - mid.x, p.y - mid.y);
                if d < bd {
                    bd = d;
                    best = *p;
                }
            }
            best
        };
        Wisp { base: MiniBase::default(), s: WispS { x: home.x, y: home.y, ..Default::default() }, home, ring }
    }
    /// place(): a fresh wisp on its start spot
    fn place(&mut self) {
        self.s = WispS { x: self.home.x, y: self.home.y, ..Default::default() };
    }
    /// modeFromState: Mini.brainIn(b.s, b.x) with Wisp's setup and extraIn
    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let h = self.base.brain_in_head(room.phase);
        if h.setup {
            self.place();
        }
        self.base.brain_in_tail(room.phase, &b["s"]);
        let x = &b["x"];
        if !x.is_null() {
            if let Some(w) = x["w"].as_array().filter(|w| w.len() == 5) {
                let n = |k: usize| w[k].as_f64().unwrap_or(f64::NAN);
                self.s = WispS { x: n(0), y: n(1), vx: n(2), vy: n(3), gone: n(4) };
            }
        }
    }
    /// Mini.start at the countdown's end, then Wisp.begin (place)
    pub fn start(&mut self, room: &mut Room) {
        cov(27);
        if self.base.start(room, 90.0) {
            self.place();
        }
        self.place();
    }

    /// clear(p, to): a spot near p a ball can stand on (pulled toward `to` until clear)
    fn clear(&self, m: &ParsedMap, p: Pt, to: Pt) -> Pt {
        for k in 0..=8 {
            let f = k as f64 / 8.0;
            let q = pt(p.x + (to.x - p.x) * f, p.y + (to.y - p.y) * f);
            if !blocked(m, &self.ring, q.x, q.y, 0.55) {
                return q;
            }
        }
        cov(26);
        to
    }

    /// botTarget(me): None undefined, Some(None) null
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        if room.players[me].body.is_none() {
            cov(20);
            return None;
        }
        if room.phase == Phase::Countdown {
            cov(21);
            return Some(None);
        }
        let (s, t) = (self.s, room.tick as f64);
        let q = pos(room, me);
        let w = pt(s.x, s.y);
        let team = room.players[me].team;
        let mut mates: Vec<usize> = live(room).filter(|&i| room.players[i].team == team).collect();
        let dist = |i: usize| {
            let o = pos(room, i);
            hypot(o.x - w.x, o.y - w.y)
        };
        super::team::js_sort(&mut mates, |a, b| {
            let c = dist(a) - dist(b);
            if c != 0.0 && !c.is_nan() {
                c
            } else {
                room.players[a].id as f64 - room.players[b].id as f64
            }
        });
        let rank = mates.iter().position(|&i| i == me).map_or(-1, |r| r as i64);
        let lead = mates[0];
        let lq = pos(room, lead);
        let m = &room.map;
        // gone: the nearest goes where it will show, the rest spread round that spot
        if s.gone > t {
            if rank == 0 {
                cov(22);
                return Some(Some(target(cx, w.x, w.y, false)));
            }
            let a = (rank as f64 * 2.0 * std::f64::consts::PI) / max(2.0, mates.len() as f64) + atan2(lq.y - w.y, lq.x - w.x);
            cov(23);
            let c = self.clear(m, pt(w.x + cos(a) * 3.5, w.y + sin(a) * 3.5), w);
            return Some(Some(target(cx, c.x, c.y, false)));
        }
        let d = hypot(q.x - w.x, q.y - w.y);
        // where it's heading: a lead that grows with the distance, capped
        let k = min(0.6, d / 12.0);
        let aim = self.clear(m, pt(w.x + s.vx * k, w.y + s.vy * k), w);
        if rank <= 0 || d < 1.8 {
            cov(24);
            return Some(Some(target(cx, aim.x, aim.y, d < 4.0)));
        }
        // cut it off: round it on the far side from the chaser, one each side, then one behind
        cov(25);
        let base = atan2(w.y - lq.y, w.x - lq.x);
        let offs = [std::f64::consts::PI * 0.6, -std::f64::consts::PI * 0.6, 0.0];
        let a = base + offs[((rank - 1) % 3) as usize];
        let r = 3.5 + if rank > 3 { 1.5 } else { 0.0 };
        let spot = self.clear(m, pt(w.x + cos(a) * r + s.vx * 0.3, w.y + sin(a) * r + s.vy * 0.3), w);
        let direct = hypot(spot.x - q.x, spot.y - q.y) < 3.0;
        Some(Some(target(cx, spot.x, spot.y, direct)))
    }
}
