//! botRead.ts: reading an enemy carrier's way home with the carrier's own planner (switch readroute; Expert), and
//! portal waits.
use super::escape::axis_time;
use super::flags::BOT_FLAGS;
use super::seen::place_vel;
use super::w3shared::by_cell_at;
use super::bot::Ctx;
use super::consts::pu_index;
use super::jsnum::{hypot, max, maxn, min};
use super::view::{FeatType, Feature};
use super::map::SEARCH_BUDGET;
use super::world::Room;
use std::rc::Rc;

/// botRead.ts:36 READ
pub struct ReadTune {
    pub every: i64,
    pub off: f64,
    pub throw: f64,
    pub portal: f64,
    pub field: bool,
    pub touch: bool,
    pub jumps: bool,
    pub wait: bool,
}
pub const READ: ReadTune = ReadTune { every: 8, off: 2.5, throw: 2.6, portal: 0.1, field: false, touch: true, jumps: false, wait: true };

/// botRead.ts:39 ReadWay: points (cell middles) and the seconds from now the carrier gets to each (Float32Arrays)
#[derive(Clone, Debug)]
pub struct ReadWay {
    pub x: Vec<f32>,
    pub y: Vec<f32>,
    pub t: Vec<f32>,
    pub n: usize,
    pub at: i64,
}
/// botRead.ts:40 Planner: a carrier's own planner (bot.ts planAs: W1/W2's)
pub trait Planner {
    fn plan_as(&mut self, cx: &mut Ctx, e: usize) -> Option<Vec<i32>>;
}
struct ReadEntry {
    p: Option<Box<dyn Planner>>,
    way: Option<Rc<ReadWay>>,
    at: i64,
}
/// botRead.ts:42 reads (per room, by carrier id)
#[derive(Default)]
pub struct Reads {
    by_id: Vec<(u8, ReadEntry)>,
}

/// botRead.ts:45 readWay: the way enemy carrier E will take home, as its own planner would plan it. spent: botMap.ts
/// searchSpent(room, tick) (the room's route searches this tick: one per-room book bot.ts shares, asked here only past
/// the early answers, as the TypeScript asks it)
pub fn read_way(cx: &mut Ctx, e: usize, make: &mut dyn FnMut() -> Box<dyn Planner>, spent: &mut dyn FnMut(&mut Ctx, i64) -> f64) -> Option<Rc<ReadWay>> {
    let room = cx.room;
    let ep = &room.players[e];
    let b = ep.body.as_ref()?;
    if !ep.alive || ep.carrying < 0 || room.map.gravity != 0.0 {
        return None;
    }
    let id = ep.id;
    let k = match cx.books.w3.reads.by_id.iter().position(|r| r.0 == id) {
        Some(k) => k,
        None => {
            let p = make();
            cx.books.w3.reads.by_id.push((id, ReadEntry { p: Some(p), way: None, at: -1_000_000_000 }));
            cx.books.w3.reads.by_id.len() - 1
        }
    };
    let t = room.tick;
    let (qx, qy) = (b.x, b.y);
    {
        let en = &cx.books.w3.reads.by_id[k].1;
        let mut on = false;
        if let Some(w) = en.way.as_ref() {
            if t - en.at < 60 {
                let mut i = 0;
                while i < min(w.n as f64, 6.0) as usize && !on {
                    on = hypot(w.x[i] as f64 - qx, w.y[i] as f64 - qy) < READ.off;
                    i += 1;
                }
            }
        }
        if en.way.is_some() && t - en.at < READ.every && on {
            return en.way.clone();
        }
        if en.way.is_some() && t - en.at < 3 {
            return en.way.clone();
        }
    }
    if spent(cx, t) >= SEARCH_BUDGET as f64 * 1.5 {
        let en = &cx.books.w3.reads.by_id[k].1;
        return if en.way.is_some() && t - en.at < 30 { en.way.clone() } else { None };
    }
    // (READ.field and READ.jumps are off: the carrier's own plan)
    let mut pl = cx.books.w3.reads.by_id[k].1.p.take().expect("a planner");
    let path = pl.plan_as(cx, e);
    let en = &mut cx.books.w3.reads.by_id[k].1;
    en.p = Some(pl);
    en.at = t;
    let path = match path {
        Some(p) if p.len() >= 2 => p,
        _ => {
            en.way = None;
            return None;
        }
    };
    let m = &room.map;
    let (w, p) = (m.w, &room.phys);
    let v = place_vel(cx, e);
    let acc = if ep.pu[pu_index("grip").unwrap()] > t { p.grip_accel } else { p.accel };
    let n = path.len();
    let mut way = ReadWay { x: vec![0.0; n], y: vec![0.0; n], t: vec![0.0; n], n, at: t };
    let (mut px, mut py, mut walk, mut jumps, mut v0, mut v0set) = (qx, qy, 0.0f64, 0.0f64, 0.0f64, false);
    let top = |vx: f64, vy: f64| max(p.max_speed, hypot(vx, vy));
    for i in 0..n {
        let k = path[i];
        let (ccx, ccy) = (k % w, (k / w) % m.h);
        let (x, y) = (ccx as f64 + 0.5, ccy as f64 + 0.5);
        let d = hypot(x - px, y - py);
        if d > 2.2 && i > 0 {
            let pk = path[i - 1];
            let pc = (pk / w) % m.h;
            let pf = by_cell_at(m, (pc * w + pk % w) as i64).iter().map(|&fi| &m.features[fi]).find(|f| f.kind == FeatType::Portal);
            if let Some(pf) = pf {
                let now = jumps + axis_time(walk, max(0.0, v0), acc, top(v.0, v.1));
                let wait = if READ.wait { portal_wait(room, e, pf) } else { 0.0 };
                jumps += (if wait > now && wait != f64::INFINITY { wait - now } else { 0.0 }) + READ.portal;
            } else {
                jumps += d / (p.max_speed * READ.throw);
            }
        } else {
            if !v0set && d > 0.01 {
                v0 = (v.0 * (x - px) + v.1 * (y - py)) / d;
                v0set = true;
            }
            walk += d;
        }
        way.x[i] = x as f32;
        way.y[i] = y as f32;
        way.t[i] = (jumps + axis_time(walk, max(0.0, v0), acc, top(v.0, v.1))) as f32;
        px = x;
        py = y;
    }
    // (BOT_FLAGS.readtime is off: the walk's times stand)
    debug_assert!(!BOT_FLAGS.readtime);
    let way = Rc::new(way);
    cx.books.w3.reads.by_id[k].1.way = Some(way.clone());
    Some(way)
}

/// botRead.ts:126 peekWay: the way read for enemy carrier E lately (within `fresh` ticks; TS default 60)
pub fn peek_way(cx: &Ctx, e: usize, fresh: i64) -> Option<Rc<ReadWay>> {
    let id = cx.room.players[e].id;
    let en = &cx.books.w3.reads.by_id.iter().find(|r| r.0 == id)?.1;
    if en.way.is_some() && cx.room.tick - en.at <= fresh {
        en.way.clone()
    } else {
        None
    }
}

/// botRead.ts:134 portalWait: seconds until portal f takes ball `me` (0: now; Infinity: off with no time to come back)
pub fn portal_wait(room: &Room, me: usize, f: &Feature) -> f64 {
    let t = room.tick as f64;
    let back = |i: usize| {
        let st = room.feat[i];
        if st.s != 0 {
            t
        } else if st.u as f64 > t {
            st.u as f64
        } else {
            f64::INFINITY
        }
    };
    let at = maxn(&[room.players[me].portal_ready as f64, back(f.i), f.pair.map(back).unwrap_or(t)]);
    if at <= t {
        0.0
    } else {
        (at - t) / 60.0
    }
}
