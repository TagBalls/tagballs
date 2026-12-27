//! botSeen.ts: the other balls as the bots read them: their places as the last step left them, and their speeds from
//! those places (this tick's against the last's), noted once a tick per room by the first caller. Also W3's per-room
//! books (Books.w3).
use super::bot::Ctx;
use super::consts::TICK_RATE;

/// W3's per-room books (bot.ts's WeakMap<Room, ...> of W3's files)
#[derive(Default)]
pub struct W3Books {
    /// botSeen.ts SEEN
    pub seen: Seen,
    /// botIntercept.ts seen (the last HIST ticks of every ball)
    pub ic: super::intercept::IcSeen,
    /// botRead.ts reads
    pub reads: super::read::Reads,
    /// botHop.ts pressed (per player: the tick of its last hop)
    pub hops: Vec<(u8, i64)>,
    /// per map (a new map makes new books, world.rs roster): botEscape.ts homeCache and featCache, botIntercept.ts's
    /// lists
    pub esc: super::escape::EscData,
    pub icd: super::intercept::IcData,
}

#[derive(Clone, Copy, Debug)]
pub struct SeenBall {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
}
/// botSeen.ts:12 Seen
#[derive(Debug)]
pub struct Seen {
    pub tick: i64,
    pub balls: Vec<(u8, SeenBall)>,
}
impl Default for Seen {
    fn default() -> Seen {
        Seen { tick: -1, balls: Vec::new() }
    }
}

/// botSeen.ts:14 placeSee: this tick's places and speeds, noted once a tick
pub fn place_see(cx: &mut Ctx) {
    let room = cx.room;
    let s = &mut cx.books.w3.seen;
    if s.tick == room.tick {
        return;
    }
    let n = (room.tick - s.tick) as f64;
    s.tick = room.tick;
    s.balls.retain(|(id, _)| room.player(*id).is_some_and(|p| p.alive && p.body.is_some()));
    for p in &room.players {
        let Some(b) = p.body.as_ref() else { continue };
        if !p.alive {
            continue;
        }
        let (qx, qy) = (b.x, b.y);
        let Some(e) = s.balls.iter_mut().find(|e| e.0 == p.id) else {
            s.balls.push((p.id, SeenBall { x: qx, y: qy, vx: 0.0, vy: 0.0 }));
            continue;
        };
        let e = &mut e.1;
        let (dx, dy) = (qx - e.x, qy - e.y);
        let ok = n >= 1.0 && n <= 3.0 && dx * dx + dy * dy <= 4.0 * n * n;
        e.vx = if ok { (dx * TICK_RATE as f64) / n } else { 0.0 };
        e.vy = if ok { (dy * TICK_RATE as f64) / n } else { 0.0 };
        e.x = qx;
        e.y = qy;
    }
}

/// botSeen.ts:39 placeVel: a ball's speed as placeSee reads it (tiles a second); p: an index into room.players
pub fn place_vel(cx: &mut Ctx, p: usize) -> (f64, f64) {
    place_see(cx);
    let id = cx.room.players[p].id;
    match cx.books.w3.seen.balls.iter().find(|e| e.0 == id) {
        Some(e) => (e.1.vx, e.1.vy),
        None => (0.0, 0.0),
    }
}

/// botSeen.ts:44 placeAhead: where a ball will be `secs` on, by that speed (TS default secs = 0)
pub fn place_ahead(cx: &mut Ctx, p: usize, secs: f64) -> (f64, f64) {
    let b = cx.room.players[p].body.as_ref().expect("a body");
    let (bx, by) = (b.x, b.y);
    let v = place_vel(cx, p);
    (bx + v.0 * secs, by + v.1 * secs)
}
