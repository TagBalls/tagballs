//! Mini-games, group E, in the Rust brain (M2): Dodgeball's bots, minis/groupE.ts statement for statement. botTarget
//! (decide's mode aim: dodge a throw coming at us, get in range holding a ball, a free ball each (spread), else back on
//! our half away from their balls) and the throws (botThrows, aim, brainOut: the keys' tail {"t":[[id, dx, dy], ...]}),
//! with the brain copy's side of the mode (Mini.brainIn, Dodgeball.fromData: lives and shields; extraIn: the balls as
//! they are now). dodgeReach is a ray cast on the copy's walls (a Rust room on the map, never stepped). Per room.
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::jsnum::{cos, hypot, max, min, sin};
use super::m2_pending::{cov, counting, live, playing, pos, pt, spreading, target, MiniBase, Pt};
use super::world::{Level, Phase, Room};

/// shared/minis/dodge.ts DODGE (what the bots read)
const SETTLE: f64 = 15.0;
/// flight(n) while it slows: FLIGHT_TICKS
const FLIGHT_TICKS: u32 = 125;
/// groupE.ts AIM_ERR (degrees) by level
fn aim_err(l: Level) -> f64 {
    match l {
        Level::Trainee => 14.0,
        Level::Rookie => 10.0,
        Level::Regular => 8.0,
        Level::Elite => 7.0,
        Level::Expert => 6.0,
    }
}
/// a ball: s 0 free, 1 held by h, 2 flying (dodge.ts DodgeBall)
#[derive(Clone, Debug, Default)]
pub struct DBall {
    pub s: u8,
    pub x: f64,
    pub y: f64,
    pub h: Option<f64>,
    pub t: Option<f64>,
    pub team: Option<f64>,
    pub at: f64,
    pub dx: Option<f64>,
    pub dy: Option<f64>,
    pub max: Option<f64>,
}
impl DBall {
    fn of(v: &Value) -> DBall {
        let o = |k: &str| v.get(k).and_then(|x| x.as_f64());
        DBall { s: o("s").unwrap_or(0.0) as u8, x: o("x").unwrap_or(f64::NAN), y: o("y").unwrap_or(f64::NAN), h: o("h"), t: o("t"), team: o("team"), at: o("at").unwrap_or(f64::NAN), dx: o("dx"), dy: o("dy"), max: o("max") }
    }
    /// `b.h` as a truthy id
    fn holder(&self) -> Option<u8> {
        self.h.filter(|&h| h != 0.0 && !h.is_nan()).map(|h| h as u8)
    }
}

/// flight(n).d (dodge.ts; V8's pow from the Rust room's table)
fn flight_d(n: u32) -> f64 {
    crate::room::dodge::flight_d(n)
}
/// dodgeAt(b, tick)
fn dodge_at(b: &DBall, tick: f64) -> (f64, f64, bool) {
    if b.s != 2 {
        return (b.x, b.y, b.s == 0);
    }
    let n = max(0.0, tick - b.at);
    let d = flight_d(min(n, FLIGHT_TICKS as f64) as u32);
    let lim = b.max.unwrap_or(f64::INFINITY);
    let go = min(d, lim);
    (b.x + b.dx.unwrap_or(0.0) * go, b.y + b.dy.unwrap_or(0.0) * go, n >= FLIGHT_TICKS as f64 || d >= lim)
}
/// eggball.ts unit
pub fn unit(x: f64, y: f64) -> Option<(f64, f64)> {
    if !x.is_finite() || !y.is_finite() {
        return None;
    }
    let l = hypot(x, y);
    (l > 1e-6).then(|| (x / l, y / l))
}

/// dodgeReach's ray: wall fixtures only (CAT_WALL, sensors passed through), the nearest fraction
struct Ray {
    sim: *const crate::sim::Sim,
    best: f64,
}
impl crate::tb2::Hooks for Ray {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        let sim = unsafe { &*self.sim };
        if !sim.cat_wall(s) {
            return -1.0;
        }
        self.best = self.best.min(fr as f64 * 60.0);
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}
/// dodgeReach(world, x, y, dx, dy) on the copy's walls; the thread's hooks put back after (a room may be mid-step)
fn dodge_reach(sim: &crate::sim::Sim, x: f64, y: f64, dx: f64, dy: f64) -> f64 {
    let len = 60.0;
    let (x1, y1) = (x + dx * len, y + dy * len);
    let was = crate::tb2::hooks_now();
    let mut ray = Ray { sim, best: len };
    let me: *mut Ray = &mut ray;
    crate::tb2::set_hooks(me as *mut dyn crate::tb2::Hooks);
    unsafe { crate::tb2::tb_world_raycast(sim.w, x as f32, y as f32, (x1 - x) as f32, (y1 - y) as f32, -1, -1) };
    let reach = unsafe { std::ptr::read_volatile(&(*me).best) };
    crate::tb2::hooks_put(was);
    crate::tb2::rethrow();
    (reach - 0.24 - 0.02).max(0.0)
}

/// a Rust room on the map, never stepped: the copy's walls for the ray casts
pub fn walls_of(room: &Room) -> OwnRoom {
    walls_of_def(&room.map.def, &room.rules)
}
/// walls_of by the map's JSON and the room's rules
pub fn walls_of_def(def: &Value, rules: &Value) -> OwnRoom {
    let mut b: Value = serde_json::from_str(include_str!("../../tests/room-base.json")).expect("room base");
    b["isPrivate"] = Value::Bool(true);
    b["settings"] = serde_json::json!({ "rules": rules.clone() });
    OwnRoom::from_map(def, &b)
}

pub struct OwnRoom(Box<crate::room::Room>);
impl OwnRoom {
    pub fn from_map(def: &Value, base: &Value) -> OwnRoom {
        // (never stepped, and only for a game whose own room passed the gate, room.rs room_gate)
        OwnRoom(Box::new(crate::room::Room::from_map(def, base, &[]).expect("map engine")))
    }
}
impl Drop for OwnRoom {
    fn drop(&mut self) {
        self.0.sim.free_world();
    }
}
impl std::ops::Deref for OwnRoom {
    type Target = crate::room::Room;
    fn deref(&self) -> &crate::room::Room {
        &self.0
    }
}
impl std::ops::DerefMut for OwnRoom {
    fn deref_mut(&mut self) -> &mut crate::room::Room {
        &mut self.0
    }
}

/// groupE.ts noise: a number in [0, 1) from three integers (abilities.ts's hash)
fn noise(a: f64, b: f64, c: f64) -> f64 {
    super::s2_abil::noise(a, b, c)
}

/// Dodgeball's mode object as the brain's copy keeps it
pub struct Dodge {
    pub base: MiniBase,
    pub balls: Vec<DBall>,
    /// lives left and shields by id (fromData)
    pub hp: Vec<(u8, f64)>,
    pub safe: Vec<(u8, f64)>,
    walls: OwnRoom,
}

impl Dodge {
    pub fn new(room: &Room) -> Dodge {
        Dodge { base: MiniBase::default(), balls: vec![], hp: vec![], safe: vec![], walls: walls_of(room) }
    }
    /// modeFromState: Mini.brainIn(b.s, b.x) with Dodgeball's fromData and extraIn
    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let _ = self.base.brain_in_head(room.phase);
        // (setup: the balls on their spots, its lives and shields cleared; the balls come back with extraIn below, and
        // the score it writes in the copy is the state's again next state: no bot of this game reads it)
        self.base.brain_in_tail(room.phase, &b["s"]);
        let d = &b["s"]["data"];
        let entries = |v: &Value| -> Vec<(u8, f64)> { v.as_object().into_iter().flatten().filter_map(|(k, v)| Some((k.parse::<f64>().ok()? as u8, v.as_f64().unwrap_or(f64::NAN)))).collect() };
        self.hp = entries(&d["hp"]);
        self.safe = entries(&d["safe"]);
        let x = &b["x"];
        if !x.is_null() {
            self.balls = x["b"].as_array().into_iter().flatten().map(DBall::of).collect();
        }
    }
    fn shielded(&self, room: &Room, id: u8) -> bool {
        self.safe.iter().find(|e| e.0 == id).map_or(0.0, |e| e.1) > room.tick as f64
    }
    fn held(&self, id: u8) -> Option<usize> {
        self.balls.iter().position(|b| b.s == 1 && b.holder() == Some(id))
    }
    /// sideX(team): the middle of its spawns' x
    fn side_x(room: &Room, team: u8) -> f64 {
        let m = &room.map;
        match m.spawns_of(team) {
            Some(sp) if !sp.is_empty() => sp.iter().fold(0.0, |a, &i| a + m.features[i].cx) / sp.len() as f64,
            _ => {
                if team == 1 {
                    4.0
                } else {
                    m.w as f64 - 4.0
                }
            }
        }
    }
    fn enemies(&self, room: &Room, me: usize) -> Vec<usize> {
        let team = room.players[me].team;
        live(room).filter(|&i| room.players[i].team != team && self.base.in_round(room.players[i].id)).collect()
    }

    /// aim(me, held): a throw at the nearest enemy, led to where it's heading, if the way is clear
    fn aim(&self, cx: &mut Ctx, me: usize, held: f64, lvl: Level) -> Option<(f64, f64)> {
        let q = pos(cx.room, me);
        let mut best: Option<((f64, f64), f64)> = None;
        for e in self.enemies(cx.room, me) {
            if self.shielded(cx.room, cx.room.players[e].id) {
                cov(15);
                continue;
            }
            let ep = pos(cx.room, e);
            let ev = super::seen::place_vel(cx, e);
            let dist = hypot(ep.x - q.x, ep.y - q.y);
            if dist > 13.0 || dist < 4.0 {
                cov(16);
                continue;
            }
            let mut t = 0.0;
            for _ in 0..3 {
                let (lx, ly) = (ep.x + ev.0 * t, ep.y + ev.1 * t);
                let dd = hypot(lx - q.x, ly - q.y);
                let mut n = 0u32;
                while n < FLIGHT_TICKS && flight_d(n) < dd {
                    n += 1;
                }
                t = n as f64 / 60.0;
            }
            let (lx, ly) = (ep.x + ev.0 * t, ep.y + ev.1 * t);
            let Some(d) = unit(lx - q.x, ly - q.y) else { continue };
            let dd = hypot(lx - q.x, ly - q.y);
            if dodge_reach(&self.walls.sim, q.x, q.y, d.0, d.1) < dd - 0.4 {
                cov(17);
                continue;
            }
            if flight_d(FLIGHT_TICKS) < dd {
                cov(18);
                continue;
            }
            if best.is_none_or(|b| dist < b.1) {
                best = Some((d, dist));
            }
        }
        let (d, _) = best?;
        let t = cx.room.tick as f64;
        let id = cx.room.players[me].id as f64;
        let err = ((aim_err(lvl) * std::f64::consts::PI) / 180.0) * (noise(id, held, t) * 2.0 - 1.0);
        let (c, sn) = (cos(err), sin(err));
        Some((d.0 * c - d.1 * sn, d.0 * sn + d.1 * c))
    }

    /// brainOut(): the bots' throws this tick ([id, dx, dy] each), None when not on or none; `lvl`: each bot's
    /// botLevelOf (None for a person)
    pub fn brain_out(&self, cx: &mut Ctx, lvl: &dyn Fn(u8) -> Option<Level>) -> Option<Vec<(u8, f64, f64)>> {
        if !self.base.on || !counting(cx.room) {
            cov(11);
            return None;
        }
        let mut out = vec![];
        let t = cx.room.tick as f64;
        for b in &self.balls {
            if b.s != 1 {
                continue;
            }
            let Some(h) = b.holder() else { continue };
            let Some(pi) = cx.room.pidx(h) else { continue };
            let p = &cx.room.players[pi];
            let Some(l) = lvl(h) else { continue };
            if p.body.is_none() || !p.alive || !self.base.in_round(h) {
                continue;
            }
            if (t + h as f64) % 6.0 != 0.0 {
                continue;
            }
            let held = t - b.at;
            if held < 30.0 + ((h as f64 * 13.0 + b.at) % 43.0) {
                continue;
            }
            if let Some(d) = self.aim(cx, pi, held, l) {
                cov(12);
                out.push((h, d.0, d.1));
            } else if held > 3.0 * 60.0 {
                let e = self.enemies(cx.room, pi).first().copied();
                let q = pos(cx.room, pi);
                let dd = e.and_then(|e| {
                    let ep = pos(cx.room, e);
                    unit(ep.x - q.x, ep.y - q.y)
                });
                if let Some(dd) = dd {
                    cov(13);
                    out.push((h, dd.0, dd.1));
                } else {
                    cov(19);
                }
            }
        }
        (!out.is_empty()).then_some(out)
    }

    /// botTarget(me): None undefined, Some(None) null
    pub fn bot_target(&mut self, cx: &mut Ctx, me: usize) -> Option<Option<Target>> {
        let room: &Room = cx.room;
        let mp = &room.players[me];
        if mp.body.is_none() {
            cov(0);
            return None;
        }
        if room.phase == Phase::Countdown || !self.base.in_round(mp.id) {
            cov(1);
            return Some(None);
        }
        let (team, id) = (mp.team, mp.id);
        let q = pos(room, me);
        let tick = room.tick as f64;
        // a throw coming at us: step out of its line
        for b in &self.balls {
            if b.s != 2 || b.team == Some(team as f64) {
                continue;
            }
            let (ax, ay, _) = dodge_at(b, tick);
            let (rx, ry) = (q.x - ax, q.y - ay);
            let (bdx, bdy) = (b.dx.unwrap_or(0.0), b.dy.unwrap_or(0.0));
            let along = rx * bdx + ry * bdy;
            let off = (rx * bdy - ry * bdx).abs();
            if along > 0.0 && along < 10.0 && off < 1.4 {
                let side = if rx * bdy - ry * bdx >= 0.0 { 1.0 } else { -1.0 };
                cov(2);
                return Some(Some(target(cx, q.x + bdy * side * 2.5, q.y - bdx * side * 2.5, true)));
            }
        }
        let home = Self::side_x(room, team);
        let mid = room.map.w as f64 / 2.0;
        if self.held(id).is_some() {
            // holding: get within range of the nearest enemy, staying on our half
            let mut es = self.enemies(room, me);
            if es.is_empty() {
                cov(3);
                return Some(None);
            }
            cov(4);
            super::team::js_sort(&mut es, |a, b| {
                let (pa, pb) = (pos(room, a), pos(room, b));
                hypot(pa.x - q.x, pa.y - q.y) - hypot(pb.x - q.x, pb.y - q.y)
            });
            let ep = pos(room, es[0]);
            let x = if home < mid { min(mid - 3.0, ep.x - 9.0) } else { max(mid + 3.0, ep.x + 9.0) };
            return Some(Some(target(cx, x, ep.y, false)));
        }
        let own_side = |bx: f64| if home < mid { bx < mid + 2.0 } else { bx > mid - 2.0 };
        if spreading(room, team) {
            let free: Vec<&DBall> = self.balls.iter().filter(|b| b.s == 0 && tick - b.at >= SETTLE).collect();
            let ours: Vec<&DBall> = free.iter().copied().filter(|b| own_side(b.x)).collect();
            let mates: Vec<usize> = live(room).filter(|&i| room.players[i].team == team && self.base.in_round(room.players[i].id) && self.held(room.players[i].id).is_none()).collect();
            let pick: Vec<Pt> = (if ours.len() >= mates.len().min(free.len()) { &ours } else { &free }).iter().map(|b| pt(b.x, b.y)).collect();
            let got = if mates.len() >= 2 && !pick.is_empty() { self.base.claim(room, &format!("ball{team}"), me, &mates, &pick, 1.5) } else { None };
            if let Some(g) = got {
                let direct = hypot(g.x - q.x, g.y - q.y) < 3.0;
                cov(5);
                return Some(Some(target(cx, g.x, g.y, direct)));
            }
            if mates.len() >= 2 && !pick.is_empty() {
                let threats = self.threats(room, team);
                let spots: Vec<Pt> = self.base.open_tiles(&room.map).into_iter().filter(|t| if home < mid { t.x < mid - 2.0 } else { t.x > mid + 2.0 }).collect();
                cov(if threats.is_empty() { 7 } else { 6 });
                return Some(if !threats.is_empty() { self.base.flee_from(cx, me, &threats, &spots) } else { Some(target(cx, home, q.y, false)) });
            }
        }
        let (mut best, mut bd): (Option<Pt>, f64) = (None, f64::INFINITY);
        for b in &self.balls {
            if b.s != 0 || tick - b.at < SETTLE {
                continue;
            }
            let d = hypot(b.x - q.x, b.y - q.y) + if own_side(b.x) { 0.0 } else { 6.0 };
            if d < bd {
                bd = d;
                best = Some(pt(b.x, b.y));
            }
        }
        if let Some(b) = best {
            cov(8);
            return Some(Some(target(cx, b.x, b.y, bd < 3.0)));
        }
        let threats = self.threats(room, team);
        let spots: Vec<Pt> = self.base.open_tiles(&room.map).into_iter().filter(|s| if home < mid { s.x < mid - 2.0 } else { s.x > mid + 2.0 }).collect();
        cov(if threats.is_empty() { 10 } else { 9 });
        Some(if !threats.is_empty() { self.base.flee_from(cx, me, &threats, &spots) } else { Some(target(cx, home, q.y, false)) })
    }
    /// the balls their side holds, where they are
    fn threats(&self, room: &Room, team: u8) -> Vec<Pt> {
        self.balls.iter().filter(|b| b.s == 1 && b.holder().is_some_and(|h| room.player(h).map(|p| p.team) != Some(team))).map(|b| pt(b.x, b.y)).collect()
    }
}

/// the keys' tail's JSON for the throws, as JSON.stringify writes {t}: {"t":[[id,dx,dy],...]}
pub fn throws_json(t: &[(u8, f64, f64)]) -> String {
    let rows: Vec<String> = t.iter().map(|(id, dx, dy)| format!("[{},{},{}]", id, crate::room::js_num(*dx), crate::room::js_num(*dy))).collect();
    format!("{{\"t\":[{}]}}", rows.join(","))
}

#[allow(dead_code)]
fn _uses(room: &Room) -> usize {
    playing(room).count()
}
