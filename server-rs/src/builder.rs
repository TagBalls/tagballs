use super::buildpieces::{Obb, KINDS};
use super::mini::Game;
use super::*;
use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

/// the limits of a preset (4.3); 8a plays Calm's limits with the 8a kit (four pieces, Bolt)
#[derive(Clone, Copy, Debug)]
pub struct Preset {
    pub cast: u32,
    pub range: f64,
    pub casts: u32,
    pub standing: usize,
    pub joints: usize,
    pub at_point: usize,
    pub per_piece: usize,
    pub life: u32,
}
pub const CALM: Preset = Preset { cast: 72, range: 7.0, casts: 12, standing: 12, joints: 12, at_point: 2, per_piece: 2, life: 45 * 60 };
pub const NORMAL: Preset = Preset { cast: 48, range: 9.0, casts: 24, standing: 24, joints: 24, at_point: 3, per_piece: 3, life: 35 * 60 };
pub const PRESET: Preset = CALM;

pub const HEAD: u32 = 5 * 60;
pub const RUN: u32 = 75 * 60;
pub const GRACE: u32 = 15 * 60;
pub const GAP: u32 = 4 * 60;
pub const IDLE: u32 = 20 * 60;
const MSG_MAX: usize = 6;
pub const RING: f64 = 2.0;
pub const BALL_GAP: f64 = 1.0;
pub const PIN_REACH: f64 = 0.25;
const POP_WAIT: u32 = 120;
const RESCUE: u32 = 180;
const UNSTICK: u32 = 120;
const STILL_FOR: u32 = 180;
const STILL_D: f64 = 0.5;
const EVERY: u32 = 30;
const PRIZE_REACH: f64 = 0.475 + 0.3;
pub const POINTS: [i64; 8] = [10, 8, 6, 5, 4, 3, 2, 1];
pub const BUILDER_PER: i64 = 2;
pub const BUILDER_CAP: i64 = 10;
pub const W_A: f64 = 0.05;
pub const W_J: f64 = 0.17;
pub const W_C: f64 = 0.125;
pub const L_PAUSE: f64 = 20.0;
pub const L_RESUME: f64 = 17.0;
pub const L_TRIM: f64 = 26.0;
pub const L_BURST: f64 = 40.0;
const TRIM_AFTER: u32 = 30;
const TRIM_EVERY: u32 = 6;
const BURST_N: usize = 4;
/// the Builder bot casts at most this often
const BOT_EVERY: u32 = 20;

/// the pile guard's own state: ticks in a row over L_TRIM, the last trim
#[derive(Clone, Debug, Default)]
pub struct Guard {
    pub over: u32,
    pub trim_at: u32,
}
/// the guard's answer to this tick's load figure: whether building is paused now, and how many of the newest awake
/// pieces go
pub fn guard_decide(g: &mut Guard, paused: bool, l: f64, t: u32) -> (bool, usize) {
    let paused = if l >= L_PAUSE { true } else if paused && l < L_RESUME { false } else { paused };
    let mut cut = if l >= L_BURST { BURST_N } else { 0 };
    if l >= L_TRIM {
        g.over += 1;
        if g.over >= TRIM_AFTER && (g.trim_at == 0 || t >= g.trim_at + TRIM_EVERY) {
            cut = cut.max(1);
        }
    } else {
        g.over = 0;
    }
    if cut > 0 {
        g.trim_at = t;
    }
    (paused, cut)
}
/// the load figure (4.4): awake pieces, joints with an awake piece, awake contacts since the run began
pub fn load_of(awake: usize, joints: usize, contacts: i32) -> f64 {
    W_A * awake as f64 + W_J * joints as f64 + W_C * contacts.max(0) as f64
}

/// a pin's hold
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Hold {
    Ground,
    Piece(u8),
}

#[derive(Clone, Debug, Default)]
pub struct Runner {
    pub id: u8,
    pub prize: bool,
    pub home: u32,
    pub place: u32,
    pub safe: Option<(f64, f64)>,
    pub hit: u32,
    pub unstick: u32,
    pub ref_pos: (f64, f64),
    pub ref_at: u32,
    pub rescue: bool,
}

#[derive(Clone, Debug)]
pub struct Cast {
    pub slot: u8,
    pub kind: u8,
    pub x: f64,
    pub y: f64,
    pub a: f64,
    pub pins: Vec<(f64, f64)>,
    pub ends: u32,
}

#[derive(Clone, Debug, Default)]
pub struct Builder {
    pub pcs: super::buildpieces::Pieces,
    pub run: u32,
    pub runs: u32,
    pub builder: Option<u8>,
    pub built: Vec<u8>,
    /// 0 before the first run, 1 head start, 2 the run, 3 results
    pub ph: u8,
    pub ph_until: u32,
    pub run_at: u32,
    pub first_home: u32,
    pub rs: Vec<Runner>,
    pub cast: Option<Cast>,
    pub casts_left: u32,
    pub last_cast: u32,
    pub cast_wait: u32,
    msgs: Vec<u32>,
    pub idle_bot: bool,
    next_slot: u8,
    pub load: f64,
    pub paused: bool,
    pub guard: Guard,
    pub trims: u32,
    c0: i32,
    pub prizes: Vec<(f64, f64)>,
    pub exits: Vec<[f64; 4]>,
    pub nobuild: Vec<[f64; 4]>,
    pub res: Vec<(u8, u32, i64)>,
    bot_at: u32,
}

/// the map's marks of a kind as boxes (w by h round the middle; 1 by 1 unless set)
fn mark_boxes(def: &Value, k: &str) -> Vec<[f64; 4]> {
    def["marks"].as_array().map_or(vec![], |a| a.iter().filter(|m| m["k"].as_str() == Some(k)).map(|m| {
        let n = |key: &str, d: f64| m[key].as_f64().filter(|v| v.is_finite()).unwrap_or(d);
        let (x, y, w, h) = (n("x", 0.0), n("y", 0.0), n("w", 1.0), n("h", 1.0));
        [x - w / 2.0, y - h / 2.0, x + w / 2.0, y + h / 2.0]
    }).collect())
}
/// a kind by its name or number
pub fn kind_of(v: &Value) -> Option<u8> {
    if let Some(n) = v.as_f64() {
        return (n >= 0.0 && (n as usize) < KINDS.len() && n.fract() == 0.0).then_some(n as u8);
    }
    let s = v.as_str()?;
    KINDS.iter().position(|k| k.0 == s).map(|k| k as u8)
}
/// a ball of radius r at (x, y) overlaps a box
fn touches(b: &[f64; 4], x: f64, y: f64, r: f64) -> bool {
    let (cx, cy) = (b[0].max(b[2].min(x)), b[1].max(b[3].min(y)));
    js_hypot(x - cx, y - cy) <= r
}
fn box_mid(b: &[f64; 4]) -> (f64, f64) {
    ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn builder_on(&self) -> bool {
        matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Builder(_)))
    }
    fn bd(&self) -> &Builder {
        match &self.mini.as_ref().unwrap().game {
            Game::Builder(b) => b,
            _ => unreachable!(),
        }
    }
    fn bdm(&mut self) -> &mut Builder {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Builder(b) => b,
            _ => unreachable!(),
        }
    }
    #[cfg(test)]
    fn bd_born(&mut self, slot: u8, t: u32) {
        if let Some(q) = self.bdm().pcs.list.iter_mut().find(|q| q.slot == slot) {
            q.born = t;
        }
    }
    fn bev(&mut self, v: Value) {
        self.events.push(Event::Json(v.to_string()));
    }
    /// setup(): the map's prizes, exits and no-build boxes; no run yet
    pub(crate) fn builder_setup(&mut self) {
        self.bp_clear();
        let def = self.map_def.clone();
        let prizes = mark_boxes(&def, "prize").iter().map(box_mid).collect();
        let exits = mark_boxes(&def, "goal");
        let nobuild = mark_boxes(&def, "nobuild");
        let m = self.mini.as_mut().unwrap();
        m.game = Game::Builder(Box::new(Builder { prizes, exits, nobuild, ..Default::default() }));
        m.hud = "Builder run".into();
        m.data = None;
        self.sim.piece_pass = Some(Default::default());
    }
    /// begin(): the first run
    pub(crate) fn builder_begin(&mut self) {
        let n = self.mini_playing().len() as u32;
        self.bdm().runs = n.min(6).max(2);
        self.builder_next_run();
    }
    /// the next Builder: the top scorer who hasn't built yet (the players' order on a tie)
    fn builder_pick(&self) -> Option<u8> {
        let b = self.bd();
        let m = self.mini.as_ref().unwrap();
        let mut best: Option<(u8, i64)> = None;
        for k in self.mini_playing() {
            let id = self.players[k].id;
            if b.built.contains(&id) {
                continue;
            }
            let p = m.pts_list().iter().find(|x| x.0 == id).map_or(0, |x| x.1);
            if best.map_or(true, |(_, v)| p > v) {
                best = Some((id, p));
            }
        }
        best.map(|x| x.0)
    }
    fn builder_next_run(&mut self) {
        let Some(id) = self.builder_pick() else { return self.mini_end() };
        if self.bd().run >= self.bd().runs {
            return self.mini_end();
        }
        self.bp_clear();
        let t = self.tick;
        let ids: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).filter(|&x| x != id).collect();
        let c0 = self.builder_awake_contacts();
        let b = self.bdm();
        b.run += 1;
        b.builder = Some(id);
        b.ph = 1;
        b.ph_until = t + HEAD;
        b.run_at = 0;
        b.first_home = 0;
        b.cast = None;
        b.casts_left = PRESET.casts;
        b.last_cast = 0;
        b.cast_wait = 0;
        b.idle_bot = false;
        b.paused = false;
        b.guard = Guard::default();
        b.res.clear();
        b.c0 = c0;
        b.rs = ids.iter().map(|&id| Runner { id, ref_at: t, ..Default::default() }).collect();
        // (everyone back to the start: the Builder at a red spawn, the runners at the blue ones: builder_spawn_at)
        for i in 0..self.players.len() {
            if self.players[i].team != 0 && !self.players[i].spare {
                self.mode_respawn_at(i, None);
            }
        }
        let name = self.idx(id).map_or(String::new(), |k| self.players[k].name.clone());
        let (r, n) = (self.bd().run, self.bd().runs);
        self.mini.as_mut().unwrap().hud = format!("{name} builds · run {r} of {n}");
        self.bev(json!({ "k": "build", "e": "run", "r": r, "n": n, "by": id }));
    }
    /// the world's awake contacts (tb_world_counters out[3])
    fn builder_awake_contacts(&self) -> i32 {
        let mut c = [0i32; 4];
        unsafe { crate::tb2::tb_world_counters(self.sim.w, c.as_mut_ptr()) };
        c[3]
    }
    /// pickSpawn's: the Builder at a red spawn, a rescued runner at its last safe spot, a runner at a blue spawn
    pub(crate) fn builder_spawn_at(&mut self, i: usize) -> Option<(f64, f64)> {
        if !self.builder_on() || self.bd().ph == 0 {
            return None;
        }
        let id = self.players[i].id;
        let any = |s: &Room| (1..5).flat_map(|t| s.spawns[t].iter().copied()).next().map(|p| (p.0, p.1));
        if self.bd().builder == Some(id) {
            return self.spawns[1].first().map(|p| (p.0, p.1)).or_else(|| any(self));
        }
        let k = self.bd().rs.iter().position(|r| r.id == id)?;
        if self.bd().rs[k].rescue {
            self.bdm().rs[k].rescue = false;
            if let Some(s) = self.bd().rs[k].safe {
                return Some(s);
            }
        }
        let n = self.spawns[2].len();
        if n > 0 {
            let p = self.spawns[2][k % n];
            return Some((p.0, p.1));
        }
        any(self)
    }
    /// hold(p): runners at the start through the head start, those home, everyone between runs
    pub(crate) fn builder_hold(&self, i: usize) -> bool {
        let b = self.bd();
        let id = self.players[i].id;
        match b.ph {
            1 => b.builder != Some(id),
            3 => true,
            2 => b.rs.iter().any(|r| r.id == id && r.home != 0),
            _ => false,
        }
    }
    /// onPop: the Builder's cast stops and it waits; a runner loses its prize, unless a piece hit it just now (rescue)
    pub(crate) fn builder_on_pop(&mut self, id: u8, cause: &str) {
        let t = self.tick;
        if self.bd().builder == Some(id) {
            if let Some(c) = self.bdm().cast.take() {
                self.bdm().casts_left += 1;
                self.bev(json!({ "k": "build", "e": "cancel", "s": c.slot, "why": "popped" }));
            }
            self.bdm().cast_wait = t + POP_WAIT;
            return;
        }
        let b = self.bdm();
        let Some(r) = b.rs.iter_mut().find(|r| r.id == id) else { return };
        if cause != "leave" && r.hit != 0 && t <= r.hit + RESCUE && r.safe.is_some() {
            r.rescue = true;
        } else {
            r.prize = false;
        }
    }
    pub(crate) fn builder_left(&mut self, id: u8) {
        let b = self.bdm();
        b.rs.retain(|r| r.id != id);
        if b.builder == Some(id) {
            b.idle_bot = true;
        }
    }
    /// a cast message from the Builder
    pub(crate) fn builder_msg(&mut self, i: usize, msg: &Value) {
        if !self.builder_on() || !self.mini_counting() {
            return;
        }
        let id = self.players[i].id;
        let t = self.tick;
        let b = self.bdm();
        if b.builder != Some(id) || !(b.ph == 1 || b.ph == 2) || b.idle_bot {
            return;
        }
        b.msgs.retain(|&m| m + 60 > t);
        if b.msgs.len() >= MSG_MAX {
            return;
        }
        b.msgs.push(t);
        if msg["k"].as_str() == Some("cancel") {
            if let Some(c) = b.cast.take() {
                b.casts_left += 1;
                self.bev(json!({ "k": "build", "e": "cancel", "s": c.slot, "why": "cancel" }));
            }
            return;
        }
        let Some(kind) = kind_of(&msg["k"]) else { return };
        let n = |v: &Value| v.as_f64().filter(|x| x.is_finite());
        let (Some(x), Some(y)) = (n(&msg["x"]), n(&msg["y"])) else { return };
        let deg = js_round(n(&msg["a"]).unwrap_or(0.0) / 5.0) * 5.0;
        let a = deg.rem_euclid(360.0) * std::f64::consts::PI / 180.0;
        let pins: Vec<(f64, f64)> = msg["p"].as_array().map_or(vec![], |a| a.iter().filter_map(|p| Some((n(&p[1])?, n(&p[2])?))).collect());
        if msg["p"].as_array().map_or(false, |a| a.len() > 2 || a.iter().any(|p| !matches!(p[0].as_str(), Some("bolt") | Some("b")) && p[0].as_f64() != Some(0.0))) {
            return self.bev(json!({ "k": "build", "e": "no", "why": "That pin needs a server update" }));
        }
        self.builder_try_cast(kind, x, y, a, pins);
    }
    /// a cast started, or refused with the reason
    pub(crate) fn builder_try_cast(&mut self, kind: u8, x: f64, y: f64, a: f64, pins: Vec<(f64, f64)>) -> bool {
        if self.bd().cast.is_some() {
            return false;
        }
        if let Err(why) = self.builder_check(kind, x, y, a, &pins, false) {
            self.bev(json!({ "k": "build", "e": "no", "why": why }));
            return false;
        }
        let t = self.tick;
        let slot = self.builder_slot();
        let by = self.bd().builder.unwrap_or(0);
        let b = self.bdm();
        b.casts_left -= 1;
        b.last_cast = t;
        b.cast = Some(Cast { slot, kind, x, y, a, pins: pins.clone(), ends: t + PRESET.cast });
        let p: Vec<Value> = pins.iter().map(|p| json!([mini::jn(p.0), mini::jn(p.1)])).collect();
        self.bev(json!({ "k": "build", "e": "cast", "s": slot, "kind": kind, "x": mini::jn(x), "y": mini::jn(y), "a": mini::jn(a), "p": p, "end": t + PRESET.cast, "by": by }));
        true
    }
    fn builder_slot(&mut self) -> u8 {
        let used: Vec<u8> = self.bd().pcs.list.iter().map(|q| q.slot).collect();
        let b = self.bdm();
        for _ in 0..255 {
            let s = b.next_slot;
            b.next_slot = if s >= 254 { 0 } else { s + 1 };
            if !used.contains(&s) {
                return s;
            }
        }
        0
    }
    /// the cast check (the page runs the same for its red outline): Ok with each pin's hold, or the reason
    pub(crate) fn builder_check(&self, kind: u8, x: f64, y: f64, a: f64, pins: &[(f64, f64)], at_end: bool) -> Result<Vec<Hold>, &'static str> {
        let b = self.bd();
        if (kind as usize) >= KINDS.len() || pins.len() > 2 {
            return Err("Can't build that");
        }
        if !at_end && b.casts_left == 0 {
            return Err("Out of casts this run");
        }
        if !at_end && b.paused {
            return Err("Too much moving. Building waits.");
        }
        if !at_end && self.tick < b.cast_wait {
            return Err("Wait a moment");
        }
        if !(x >= 0.0 && y >= 0.0 && x < self.w as f64 && y < self.h as f64) {
            return Err("Off the map");
        }
        let me = b.builder.and_then(|id| self.idx(id)).filter(|&k| self.players[k].alive && self.players[k].h >= 0);
        let Some(me) = me else { return Err("Wait a moment") };
        let (bx, by) = self.mini_pos(me);
        if js_hypot(x - bx, y - by) > PRESET.range {
            return Err("Out of reach");
        }
        let o = Obb::of(kind, x, y, a, -0.02);
        if self.bp_hits_wall(&o) {
            return Err("Hits a wall");
        }
        for k in 0..self.players.len() {
            let p = &self.players[k];
            if p.team == 0 || !p.alive || p.h < 0 {
                continue;
            }
            let (px, py) = self.mini_pos(k);
            if o.dist(px, py) <= self.radius_of(k) + BALL_GAP {
                return Err("Too close to a ball");
            }
        }
        for t in 1..5 {
            for s in &self.spawns[t] {
                if o.dist(s.0, s.1) < RING {
                    return Err("Too close to a spawn");
                }
            }
        }
        for &(px, py) in &b.prizes {
            if o.dist(px, py) < RING {
                return Err("Too close to a prize");
            }
        }
        for e in &b.exits {
            if o.dist_box(*e) < RING {
                return Err("Too close to the exit");
            }
        }
        for e in &b.nobuild {
            if o.dist_box(*e) < RING {
                return Err("Can't build here");
            }
        }
        // (each pin: inside the outline, on ground or a piece)
        let mut holds = vec![];
        for &(px, py) in pins {
            if Obb::of(kind, x, y, a, 0.05).dist(px, py) > 0.0 {
                return Err("Pin it on the piece");
            }
            let on = b.pcs.list.iter().find(|q| self.bp_obb(q, 0.15).dist(px, py) == 0.0).map(|q| q.slot);
            let h = match on {
                Some(s) => Hold::Piece(s),
                None if self.bp_ground_near(px, py, PIN_REACH) => Hold::Ground,
                None => return Err("Pin needs ground or a piece"),
            };
            holds.push(h);
        }
        // (no piece overlapped but the ones its pins hold)
        for q in &b.pcs.list {
            if holds.contains(&Hold::Piece(q.slot)) {
                continue;
            }
            if o.overlaps(&self.bp_obb(q, 0.0)) {
                return Err("Hits a piece");
            }
        }
        // (the joint caps: welds only; a Bolt to the ground makes no joint)
        let welds: Vec<(u8, (f64, f64))> = holds.iter().zip(pins).filter_map(|(h, p)| if let Hold::Piece(s) = h { Some((*s, *p)) } else { None }).collect();
        if b.pcs.joints.len() + welds.len() > PRESET.joints {
            return Err("12 joints in the room");
        }
        for (s, (px, py)) in &welds {
            if b.pcs.joints.iter().filter(|j| js_hypot(j.x - px, j.y - py) <= 0.25).count() + 1 > PRESET.at_point {
                return Err("This point holds 2 joints");
            }
            if b.pcs.joints.iter().filter(|j| j.a == *s || j.b == *s).count() + 1 > PRESET.per_piece {
                return Err("This piece holds 2 joints");
            }
        }
        Ok(holds)
    }
    /// the outline's time is up: checked again (refunded if it fails), then the piece and its Bolts
    fn builder_finish_cast(&mut self) {
        let Some(c) = self.bdm().cast.take() else { return };
        let holds = match self.builder_check(c.kind, c.x, c.y, c.a, &c.pins, true) {
            Ok(h) => h,
            Err(why) => {
                self.bdm().casts_left += 1;
                return self.bev(json!({ "k": "build", "e": "cancel", "s": c.slot, "why": why }));
            }
        };
        let by = self.bd().builder.unwrap_or(0);
        // (at the standing cap the Builder's oldest piece goes, one its pins don't hold)
        let mine: Vec<(u32, u8)> = self.bd().pcs.list.iter().map(|q| (q.born, q.slot)).collect();
        if mine.len() >= PRESET.standing {
            if let Some(&(_, s)) = mine.iter().filter(|(_, s)| !holds.contains(&Hold::Piece(*s))).min() {
                self.builder_gone(s, "capped");
            }
        }
        let stat = holds.contains(&Hold::Ground);
        self.bp_make(c.slot, c.kind, c.x, c.y, c.a, stat, by);
        self.bev(json!({ "k": "build", "e": "piece", "s": c.slot, "kind": c.kind, "x": mini::jn(c.x), "y": mini::jn(c.y), "a": mini::jn(c.a), "st": stat as u8, "by": by }));
        for (h, &(px, py)) in holds.iter().zip(&c.pins) {
            if let Hold::Piece(s) = h {
                if self.bp_weld(*s, c.slot, px, py) {
                    self.bev(json!({ "k": "build", "e": "joint", "a": s, "b": c.slot, "x": mini::jn(px), "y": mini::jn(py) }));
                }
            }
        }
    }
    fn builder_gone(&mut self, slot: u8, why: &str) {
        if self.bp_destroy(slot) {
            self.bev(json!({ "k": "build", "e": "gone", "s": slot, "why": why }));
        }
    }
    /// step(): the run's clock, casts, the guard, expiry, rings, bounds, prizes and exits, Unstick, the bots' casts
    pub(crate) fn builder_step(&mut self) {
        let t = self.tick;
        match self.bd().ph {
            1 if t >= self.bd().ph_until => {
                let b = self.bdm();
                b.ph = 2;
                b.run_at = t;
            }
            3 => {
                if t >= self.bd().ph_until {
                    if let Some(id) = self.bd().builder {
                        self.bdm().built.push(id);
                    }
                    self.builder_next_run();
                }
                return self.builder_data();
            }
            0 => return,
            _ => {}
        }
        self.builder_late_runners();
        if self.bd().cast.as_ref().is_some_and(|c| t >= c.ends) {
            self.builder_finish_cast();
        }
        self.builder_guard();
        self.builder_sweep();
        if self.bd().ph == 2 {
            self.builder_runners();
            // (idle hand-over: no cast in the run's first IDLE ticks, the bot builds for no points)
            let b = self.bd();
            if !b.idle_bot && b.last_cast == 0 && t >= b.run_at + IDLE {
                self.bdm().idle_bot = true;
            }
        }
        let bot = self.bd().builder.and_then(|id| self.idx(id)).map_or(true, |k| self.players[k].bot.is_some()) || self.bd().idle_bot;
        if bot && self.bd().cast.is_none() && t >= self.bd().bot_at + BOT_EVERY {
            self.bdm().bot_at = t;
            self.builder_bot_cast();
        }
        if self.bd().ph == 2 && self.builder_run_over() {
            self.builder_end_run();
        }
        self.builder_data();
    }
    /// players who came in after the run began (a bot filling a seat, someone joining) run in it too
    fn builder_late_runners(&mut self) {
        let t = self.tick;
        let b = self.bd();
        let late: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).filter(|&id| b.builder != Some(id) && !b.rs.iter().any(|r| r.id == id)).collect();
        for id in late {
            self.bdm().rs.push(Runner { id, ref_at: t, ..Default::default() });
        }
    }
    /// the pile guard (4.4): the load figure from counts, building paused, the newest awake pieces trimmed
    fn builder_guard(&mut self) {
        let t = self.tick;
        let awake: Vec<(u32, u8, bool)> = self.bd().pcs.list.iter().map(|q| (q.born, q.slot, !q.stat && unsafe { crate::tb2::tb_body_is_awake(q.h) } != 0)).collect();
        let a = awake.iter().filter(|x| x.2).count();
        let j = self.bd().pcs.joints.iter().filter(|jt| awake.iter().any(|x| x.2 && (x.1 == jt.a || x.1 == jt.b))).count();
        let c = self.builder_awake_contacts() - self.bd().c0;
        let l = load_of(a, j, c);
        let b = self.bdm();
        b.load = l;
        let (paused, cut) = guard_decide(&mut b.guard, b.paused, l, t);
        b.paused = paused;
        if cut > 0 {
            let mut v: Vec<(u32, u8)> = awake.iter().filter(|x| x.2).map(|x| (x.0, x.1)).collect();
            v.sort_by(|p, q| q.0.cmp(&p.0).then(p.1.cmp(&q.1)));
            for (_, s) in v.into_iter().take(cut) {
                self.builder_gone(s, "guard");
                self.bdm().trims += 1;
            }
        }
    }
    /// expiry, the map's bounds, the rings (every 10 ticks)
    fn builder_sweep(&mut self) {
        let t = self.tick;
        let (w, h) = (self.w as f64, self.h as f64);
        let mut out: Vec<(u8, &'static str)> = vec![];
        let b = self.bd();
        for q in &b.pcs.list {
            let p = self.sim.body(q.h);
            if t >= q.born + PRESET.life {
                out.push((q.slot, "expired"));
            } else if !(p.px.is_finite() && p.py.is_finite() && p.angle.is_finite()) || p.px < -2.0 || p.py < -2.0 || p.px > w + 2.0 || p.py > h + 2.0 {
                out.push((q.slot, "fell"));
            } else if t % 10 == 0 && !q.stat {
                let near = b.prizes.iter().any(|&(x, y)| js_hypot(p.px - x, p.py - y) < RING) || b.exits.iter().chain(&b.nobuild).any(|e| touches(e, p.px, p.py, RING)) || (1..5).any(|k| self.spawns[k].iter().any(|s| js_hypot(p.px - s.0, p.py - s.1) < RING));
                if near {
                    out.push((q.slot, "ring"));
                }
            }
        }
        for (s, why) in out {
            self.builder_gone(s, why);
        }
    }
    /// the runners: hits by pieces, prizes, exits, safe spots, Unstick
    fn builder_runners(&mut self) {
        let t = self.tick;
        // (a hit: a touch begun this step with a piece moving at 2 tiles/s or more)
        let mut hits: Vec<u8> = vec![];
        for tc in &self.sim.touches {
            let crate::sim::Touch::Begin(sa, sb) = *tc;
            let (Some(a), Some(b)) = (self.sim.shapes.get(sa as usize).cloned().flatten(), self.sim.shapes.get(sb as usize).cloned().flatten()) else { continue };
            let (ball, other) = if a.kind == crate::sim::Kind::Ball { (a, b) } else { (b, a) };
            if ball.kind != crate::sim::Kind::Ball || other.kind != crate::sim::Kind::Other || !self.bd().pcs.list.iter().any(|q| q.h == other.body) {
                continue;
            }
            let o = self.sim.body(other.body);
            if js_hypot(o.vx, o.vy) >= 2.0 {
                hits.push(ball.ball_id);
            }
        }
        let prizes = self.bd().prizes.clone();
        let exits = self.bd().exits.clone();
        let piece_shapes: Vec<i32> = self.bd().pcs.list.iter().map(|q| q.sh).collect();
        let n = self.bd().rs.len();
        let mut events = vec![];
        for k in 0..n {
            let r = self.bd().rs[k].clone();
            let Some(i) = self.idx(r.id) else { continue };
            if !self.players[i].alive || self.players[i].h < 0 || r.home != 0 {
                continue;
            }
            let (x, y) = self.mini_pos(i);
            let rad = self.radius_of(i);
            let mut nr = r.clone();
            if hits.contains(&r.id) {
                nr.hit = t;
            }
            if !nr.prize && prizes.iter().any(|&(px, py)| js_hypot(x - px, y - py) <= PRIZE_REACH) {
                nr.prize = true;
                events.push(json!({ "k": "build", "e": "prize", "id": r.id }));
            }
            if nr.prize && exits.iter().any(|e| touches(e, x, y, rad)) {
                let place = self.bd().rs.iter().filter(|o| o.home != 0).count() as u32 + 1;
                nr.home = t;
                nr.place = place;
                let pts = POINTS.get(place as usize - 1).copied().unwrap_or(1);
                self.mini_add(r.id, pts);
                if self.bd().first_home == 0 {
                    self.bdm().first_home = t;
                }
                events.push(json!({ "k": "build", "e": "home", "id": r.id, "place": place, "pts": pts }));
            }
            if t % EVERY == 0 {
                let h = self.players[i].h;
                if self.is_grounded_now(h, 1.0) && self.bp_solid(x.floor() as i64, (y + rad + 0.1).floor() as i64) {
                    nr.safe = Some((x, y));
                }
                if js_hypot(x - nr.ref_pos.0, y - nr.ref_pos.1) >= STILL_D {
                    nr.ref_pos = (x, y);
                    nr.ref_at = t;
                }
                let keys = self.players[i].keys & (KEY_LEFT | KEY_RIGHT | KEY_UP);
                let sh = self.players[i].shape;
                let on_piece = self.sim.contacts.values().any(|c| c.touching && ((c.sa == sh && piece_shapes.contains(&c.sb)) || (c.sb == sh && piece_shapes.contains(&c.sa))));
                if keys != 0 && on_piece && t >= nr.ref_at + STILL_FOR && t >= nr.unstick {
                    nr.unstick = t + UNSTICK;
                    events.push(json!({ "k": "build", "e": "unstick", "id": r.id }));
                }
            }
            self.bdm().rs[k] = nr;
        }
        for e in events {
            self.bev(e);
        }
        // (the pre-solve's pass list: runners unstuck now)
        let balls: Vec<i32> = self.bd().rs.iter().filter(|r| r.unstick > t).filter_map(|r| self.idx(r.id)).map(|i| self.players[i].h).filter(|&h| h >= 0).collect();
        if let Some(pp) = self.sim.piece_pass.as_mut() {
            pp.balls = balls;
        }
    }
    fn builder_run_over(&self) -> bool {
        let b = self.bd();
        let t = self.tick;
        let left = b.rs.iter().filter(|r| r.home == 0 && self.idx(r.id).is_some()).count();
        left == 0 || (b.first_home != 0 && t >= b.first_home + GRACE) || t >= b.run_at + RUN
    }
    fn builder_end_run(&mut self) {
        let t = self.tick;
        if let Some(c) = self.bdm().cast.take() {
            self.bev(json!({ "k": "build", "e": "cancel", "s": c.slot, "why": "time" }));
        }
        let home = self.bd().rs.iter().filter(|r| r.home != 0).count() as i64;
        let by = self.bd().builder;
        let bpts = if self.bd().idle_bot { 0 } else { (home * BUILDER_PER).min(BUILDER_CAP) };
        if let Some(id) = by {
            if bpts > 0 {
                self.mini_add(id, bpts);
            }
        }
        let mut res: Vec<(u8, u32, i64)> = self.bd().rs.iter().map(|r| (r.id, r.place, if r.home != 0 { POINTS.get(r.place as usize - 1).copied().unwrap_or(1) } else { 0 })).collect();
        if let Some(id) = by {
            res.push((id, 0, bpts));
        }
        let b = self.bdm();
        b.res = res;
        b.ph = 3;
        b.ph_until = t + GAP;
        b.paused = false;
        let line = match home {
            0 => "Nobody got home.".to_string(),
            1 => "1 runner home.".to_string(),
            n => format!("{n} runners home."),
        };
        self.system(&line, None);
        if let Some(pp) = self.sim.piece_pass.as_mut() {
            pp.balls.clear();
        }
    }
    /// the mode's data, set when it changed: Builders, run, phase, casts left, prize holders, those home, paused, unstuck,
    /// every piece (slot, kind, static, its rest pose), the cast in progress, the run's results
    fn builder_data(&mut self) {
        let t = self.tick;
        let b = self.bd();
        let pcs: Vec<Value> = b.pcs.list.iter().map(|q| json!([q.slot, q.kind, q.stat as u8, mini::jn(q.rest.0), mini::jn(q.rest.1), mini::jn(q.rest.2)])).collect();
        let cast = b.cast.as_ref().map_or(Value::Null, |c| json!([c.slot, c.kind, mini::jn(c.x), mini::jn(c.y), mini::jn(c.a), c.ends]));
        let d = json!({
            "b": b.builder.map_or(vec![], |x| vec![x]),
            "r": b.run, "n": b.runs, "ph": b.ph, "until": b.ph_until,
            "c": "calm", "cl": b.casts_left,
            "h": b.rs.iter().filter(|r| r.prize && r.home == 0).map(|r| r.id).collect::<Vec<u8>>(),
            "home": b.rs.iter().filter(|r| r.home != 0).map(|r| json!([r.id, r.place])).collect::<Vec<Value>>(),
            "w": b.paused as u8,
            "u": b.rs.iter().filter(|r| r.unstick > t).map(|r| r.id).collect::<Vec<u8>>(),
            "bot": b.idle_bot as u8,
            "p": pcs, "cast": cast,
            "res": b.res.iter().map(|r| json!([r.0, r.1, r.2])).collect::<Vec<Value>>(),
        });
        let m = self.mini.as_mut().unwrap();
        if m.data.as_ref() != Some(&d) {
            m.data = Some(d);
        }
    }
    /// timeUp(): the last run's points stand
    pub(crate) fn builder_time_up(&mut self) {
        if let Some(c) = self.bdm().cast.take() {
            self.bev(json!({ "k": "build", "e": "cancel", "s": c.slot, "why": "time" }));
        }
    }

    // ---------- bots ----------

    /// the room's keys for its bots in this mode (None off it): runners to a prize then an exit; a bot Builder after the
    /// leading runner
    pub(crate) fn builder_bot_keys(&self) -> Option<Vec<(u8, u32)>> {
        if !self.builder_on() || self.pred.is_some() {
            return None;
        }
        let b = self.bd();
        let mut out = vec![];
        for (i, p) in self.players.iter().enumerate() {
            if p.bot.is_none() || p.team == 0 || !p.alive || p.h < 0 {
                continue;
            }
            if b.ph == 0 || b.ph == 3 {
                out.push((p.id, 0));
                continue;
            }
            let target = if b.builder == Some(p.id) {
                self.builder_lead().map(|k| self.mini_pos(k)).filter(|&(x, y)| { let (bx, by) = self.mini_pos(i); js_hypot(x - bx, y - by) > PRESET.range - 2.5 })
            } else {
                let r = b.rs.iter().find(|r| r.id == p.id);
                match r {
                    Some(r) if r.home == 0 => Some(self.builder_runner_target(i, r.prize)),
                    _ => None,
                }
            };
            out.push((p.id, target.map_or(0, |tg| self.builder_walk(i, tg))));
        }
        Some(out)
    }
    /// a runner's way: the nearest prize, or once held the nearest exit
    fn builder_runner_target(&self, i: usize, prize: bool) -> (f64, f64) {
        let (x, y) = self.mini_pos(i);
        let b = self.bd();
        let pts: Vec<(f64, f64)> = if prize { b.exits.iter().map(box_mid).collect() } else { b.prizes.clone() };
        pts.into_iter().min_by(|p, q| js_hypot(p.0 - x, p.1 - y).partial_cmp(&js_hypot(q.0 - x, q.1 - y)).unwrap()).unwrap_or((x, y))
    }
    /// the runner furthest on (a prize held first, then nearest its target)
    fn builder_lead(&self) -> Option<usize> {
        let b = self.bd();
        let mut best: Option<(usize, (bool, f64))> = None;
        for r in &b.rs {
            let Some(i) = self.idx(r.id).filter(|&i| self.players[i].alive && self.players[i].h >= 0 && r.home == 0) else { continue };
            let (x, y) = self.mini_pos(i);
            let (tx, ty) = self.builder_runner_target(i, r.prize);
            let key = (!r.prize, js_hypot(tx - x, ty - y));
            if best.as_ref().map_or(true, |b| key.partial_cmp(&b.1) == Some(std::cmp::Ordering::Less)) {
                best = Some((i, key));
            }
        }
        best.map(|b| b.0)
    }
    /// keys that roll a ball towards (tx, ty) on a gravity map: left or right, a jump at a wall, a gap or a ledge above
    fn builder_walk(&self, i: usize, (tx, ty): (f64, f64)) -> u32 {
        let (x, y) = self.mini_pos(i);
        let h = self.players[i].h;
        let dx = tx - x;
        let mut k = 0;
        let dir = if dx > 0.3 { 1.0 } else if dx < -0.3 { -1.0 } else { 0.0 };
        if dir > 0.0 {
            k |= KEY_RIGHT;
        } else if dir < 0.0 {
            k |= KEY_LEFT;
        }
        let (cx, cy) = (x.floor() as i64, y.floor() as i64);
        let ahead = (x + dir * 0.9).floor() as i64;
        let wall = dir != 0.0 && self.bp_solid(ahead, cy);
        let gap = dir != 0.0 && !(1..=2).any(|d| self.bp_solid(ahead, cy + d));
        let up = ty < y - 1.5 && dx.abs() < 4.0;
        let _ = cx;
        if (wall || gap || up) && self.is_grounded_now(h, 1.0) && (self.tick / 6) % 2 == 0 {
            k |= KEY_UP;
        }
        k
    }
    /// the Builder bot's cast (4.8 steps 1 and 2): a plank under a falling runner, else a long plank over the first gap
    /// on the leading runner's way
    fn builder_bot_cast(&mut self) {
        if self.bd().casts_left == 0 || self.bd().paused {
            return;
        }
        let g = super::gravity::map_gravity(&self.map_def);
        let tcast = PRESET.cast as f64 / 60.0;
        // (1: a runner falling with no floor within 3 tiles under it)
        let falling: Vec<usize> = self.bd().rs.iter().filter(|r| r.home == 0).filter_map(|r| self.idx(r.id)).filter(|&i| {
            if !self.players[i].alive || self.players[i].h < 0 {
                return false;
            }
            let b = self.sim.body(self.players[i].h);
            b.vy > 3.0 && !(1..=3).any(|d| self.bp_solid(b.px.floor() as i64, b.py.floor() as i64 + d))
        }).collect();
        for i in falling {
            let b = self.sim.body(self.players[i].h).clone();
            // (where it will be when the outline's time is up, then a little more)
            let vy = b.vy.min(25.0);
            let ty = b.py + vy * tcast + 0.75 * g * tcast * tcast + 2.0;
            for kind in [0u8, 1] {
                let half = KINDS[kind as usize].1 / 2.0;
                for dx in [0.0, -0.5, 0.5, -1.0, 1.0, -1.5, 1.5] {
                    let cx = b.px + dx;
                    for &end in &[-1.0, 1.0] {
                        let px = cx + end * (half - 0.15);
                        if self.bp_ground_near(px, ty, PIN_REACH) && self.builder_check(kind, cx, ty, 0.0, &[(px, ty)], false).is_ok() {
                            self.builder_try_cast(kind, cx, ty, 0.0, vec![(px, ty)]);
                            return;
                        }
                    }
                }
            }
        }
        // (2: the first gap of 2 or more open cells under the leading runner's way)
        let Some(i) = self.builder_lead() else { return };
        let r = self.bd().rs.iter().find(|r| Some(r.id) == self.players.get(i).map(|p| p.id)).cloned();
        let Some(r) = r else { return };
        let (x, y) = self.mini_pos(i);
        let (tx, _) = self.builder_runner_target(i, r.prize);
        let dir: i64 = if tx >= x { 1 } else { -1 };
        let row = (y + self.radius_of(i) + 0.1).floor() as i64;
        let mut cx = x.floor() as i64;
        let mut open = 0i64;
        for _ in 0..12 {
            cx += dir;
            if (cx - tx.floor() as i64) * dir > 0 {
                break;
            }
            if !self.bp_solid(cx, row) && !self.bp_solid(cx, row + 1) {
                open += 1;
                continue;
            }
            if open >= 2 && open <= 3 {
                // (the gap's cells: from cx - dir * open to cx - dir; a long plank across, its top level with the floor)
                let first = cx - dir * open;
                let mid = (first.min(cx - dir) as f64 + (first.max(cx - dir) + 1) as f64) / 2.0;
                let py = row as f64 - 0.17;
                let half = KINDS[1].1 / 2.0 - 0.15;
                let pins = vec![(mid - half, py), (mid + half, py)];
                let pins: Vec<(f64, f64)> = pins.into_iter().filter(|p| self.bp_ground_near(p.0, p.1, PIN_REACH)).collect();
                if self.builder_check(1, mid, py, 0.0, &pins, false).is_ok() {
                    self.builder_try_cast(1, mid, py, 0.0, pins);
                }
                return;
            }
            open = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::buildpieces::{decode_block, SNAP_PIECE_MARK};
    use super::*;
    #[test]
    fn kinds_and_boxes() {
        assert_eq!(kind_of(&json!("long")), Some(1));
        assert_eq!(kind_of(&json!(3)), Some(3));
        assert_eq!(kind_of(&json!(4)), None);
        assert_eq!(kind_of(&json!("wheel")), None);
        let def = json!({ "marks": [{ "k": "goal", "x": 5, "y": 5, "w": 2, "h": 2 }, { "k": "prize", "x": 1, "y": 1 }] });
        assert_eq!(mark_boxes(&def, "goal"), vec![[4.0, 4.0, 6.0, 6.0]]);
        assert!(touches(&[4.0, 4.0, 6.0, 6.0], 6.4, 5.0, 0.475));
        assert!(!touches(&[4.0, 4.0, 6.0, 6.0], 6.5, 5.0, 0.475));
        assert_eq!(POINTS.iter().sum::<i64>(), 39);
    }

    /// the guard's lines on a made-up load: pause at 20, resume under 17, a trim after 30 ticks at 26 then every 6, 4 at
    /// once at 40; the full Chaos pile (40 pieces, 48 joints, 80 contacts) is where building pauses, Calm's caps far under
    #[test]
    fn guard_lines() {
        assert!((load_of(40, 48, 80) - 20.16).abs() < 1e-9);
        assert!(load_of(40, 48, 80) >= L_PAUSE && load_of(12, 12, 40) < L_RESUME * 0.5);
        assert_eq!(load_of(3, 0, -5), 0.15000000000000002);
        let mut g = Guard::default();
        assert_eq!(guard_decide(&mut g, false, 19.9, 1), (false, 0));
        assert_eq!(guard_decide(&mut g, false, 20.0, 2), (true, 0));
        assert_eq!(guard_decide(&mut g, true, 18.0, 3), (true, 0));
        assert_eq!(guard_decide(&mut g, true, 16.9, 4), (false, 0));
        let mut cuts = vec![];
        for t in 10..70 {
            cuts.push(guard_decide(&mut g, true, 26.0, t).1);
        }
        let at: Vec<usize> = cuts.iter().enumerate().filter(|x| *x.1 > 0).map(|x| x.0).collect();
        assert_eq!(at, vec![29, 35, 41, 47, 53, 59], "a trim on the 30th tick over, then every 6");
        assert_eq!(guard_decide(&mut g, true, 25.9, 70), (true, 0));
        assert_eq!(g.over, 0);
        assert_eq!(guard_decide(&mut g, true, 40.0, 71).1, 4);
    }

    /// a gravity arena: red spawn at the left, two blue at the right, a floor with a 3-wide gap, a prize and an exit
    fn arena_map() -> Value {
        let mut t = vec!["#".repeat(40)];
        for _ in 1..8 {
            t.push(format!("#{}#", ".".repeat(38)));
        }
        t.push(format!("#.r{}b.b.#", ".".repeat(32)));
        t.push(format!("{}...{}", "#".repeat(14), "#".repeat(23)));
        t.push(format!("{}...{}", "#".repeat(14), "#".repeat(23)));
        t.push("#".repeat(40));
        json!({ "id": "test-builder", "name": "Builder test", "mode": "mini", "mini": "builder", "gravity": 11, "tiles": t,
            "marks": [{ "k": "prize", "x": 30.5, "y": 8.5 }, { "k": "goal", "x": 33.5, "y": 7.5, "w": 1, "h": 2 }] })
    }
    fn base() -> Value {
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["settings"]["rules"] = json!({});
        base["settings"]["bots"] = json!(false);
        base
    }
    /// a room of `map` with A, B, C, played to the first run's head start (A builds)
    fn room_of(map: &Value) -> (Room, Vec<u8>) {
        let mut room = Room::from_map_unchecked_for_tests(map, &base(), &[1]); // (Builder is refused by the gate until M6)
        room.is_private = true;
        for n in ["B", "C"] {
            room.add_player(n, None, Some(2)).unwrap();
        }
        let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
        room.next.host_id = ids[0];
        room.start_countdown();
        for _ in 0..2000 {
            if room.builder_on() && room.bd().ph == 1 {
                break;
            }
            room.step();
        }
        assert_eq!(room.bd().ph, 1, "the first run's head start");
        assert_eq!(room.bd().builder, Some(ids[0]));
        (room, ids)
    }
    fn put(room: &mut Room, id: u8, x: f64, y: f64) {
        let i = room.idx(id).unwrap();
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
    }
    fn go_run(room: &mut Room) {
        let t = room.tick;
        room.bdm().ph_until = t;
        room.step();
        assert_eq!(room.bd().ph, 2);
    }
    fn finish(room: &mut Room) {
        for _ in 0..PRESET.cast + 2 {
            room.step();
        }
        assert!(room.bd().cast.is_none());
    }

    /// a player who comes in after the run began runs in it (a run with no runner at its start doesn't end at once)
    #[test]
    fn late_runner() {
        let (mut room, ids) = room_of(&arena_map());
        let id = room.add_player("D", None, Some(2)).unwrap();
        room.step();
        assert!(room.bd().rs.iter().any(|r| r.id == id), "D runs");
        assert!(!room.bd().rs.iter().any(|r| r.id == ids[0]), "the Builder doesn't");
        go_run(&mut room);
        room.step();
        assert_eq!(room.bd().ph, 2, "the run goes on");
    }

    /// the cast check: reach, walls, balls, rings, pins, casts left
    #[test]
    fn cast_checks() {
        let (mut room, ids) = room_of(&arena_map());
        assert!(room.collide_mode() == super::super::ballrules::Collide::Off);
        put(&mut room, ids[0], 2.5, 8.5);
        let ok = |r: &Room, k: u8, x: f64, y: f64, a: f64, p: &[(f64, f64)]| r.builder_check(k, x, y, a, p, false);
        // (a short plank on the floor, bolted to it)
        assert_eq!(ok(&room, 0, 7.0, 8.83, 0.0, &[(7.0, 8.95)]), Ok(vec![Hold::Ground]));
        assert_eq!(ok(&room, 0, 7.0, 8.83, 0.0, &[]), Ok(vec![]));
        assert_eq!(ok(&room, 0, 12.0, 8.83, 0.0, &[]), Err("Out of reach"));
        assert_eq!(ok(&room, 0, 7.0, 9.2, 0.0, &[]), Err("Hits a wall"));
        assert_eq!(ok(&room, 2, 4.0, 8.5, 0.0, &[]), Err("Too close to a ball"));
        put(&mut room, ids[0], 6.5, 4.5);
        assert_eq!(ok(&room, 0, 3.5, 8.83, 0.0, &[]), Err("Too close to a spawn"));
        put(&mut room, ids[0], 28.0, 4.5);
        assert_eq!(ok(&room, 0, 29.0, 7.0, 0.0, &[]), Err("Too close to a prize"));
        assert_eq!(ok(&room, 0, 31.5, 5.0, 0.0, &[]), Err("Too close to the exit"));
        put(&mut room, ids[0], 2.5, 8.5);
        assert_eq!(ok(&room, 0, 7.0, 5.0, 0.0, &[(7.0, 5.1)]), Err("Pin needs ground or a piece"));
        assert_eq!(ok(&room, 0, 7.0, 5.0, 0.0, &[(9.0, 5.0)]), Err("Pin it on the piece"));
        assert_eq!(ok(&room, 3, 6.0, 5.0, 0.0, &[]), Ok(vec![]));
        room.bdm().casts_left = 0;
        assert_eq!(ok(&room, 0, 7.0, 8.83, 0.0, &[]), Err("Out of casts this run"));
        // (through the message: refused for anyone but the Builder, a cast for the Builder)
        room.bdm().casts_left = PRESET.casts;
        room.on_message(ids[1], &json!({ "t": "build", "k": "short", "x": 7.0, "y": 8.83, "a": 0, "p": [["bolt", 7.0, 8.95]] }));
        assert!(room.bd().cast.is_none());
        room.on_message(ids[0], &json!({ "t": "build", "k": "short", "x": 7.0, "y": 8.83, "a": 2, "p": [["bolt", 7.0, 8.95]] }));
        let c = room.bd().cast.clone().unwrap();
        assert_eq!((c.kind, c.a, c.ends - room.tick, room.bd().casts_left), (0, 0.0, PRESET.cast, PRESET.casts - 1));
        // (a ball in the outline when its time is up: refunded)
        put(&mut room, ids[1], 7.0, 8.4);
        finish(&mut room);
        assert_eq!((room.bd().pcs.list.len(), room.bd().casts_left), (0, PRESET.casts));
    }

    /// Bolts: on map ground the piece is static, on a piece a weld that holds the two together
    #[test]
    fn bolts() {
        let (mut room, ids) = room_of(&arena_map());
        put(&mut room, ids[0], 2.5, 8.5);
        assert!(room.builder_try_cast(0, 7.0, 8.83, 0.0, vec![(7.0, 8.95)]));
        finish(&mut room);
        let q = room.bd().pcs.list[0].clone();
        assert!(q.stat && room.sim.body(q.h).stat && room.bd().pcs.joints.is_empty());
        // (a long plank loose on the floor, then a crate on it bolted to it)
        assert!(room.builder_try_cast(1, 6.5, 6.5, 0.0, vec![]));
        finish(&mut room);
        for _ in 0..60 {
            room.step();
        }
        let p = room.bd().pcs.list[1].clone();
        let pb = room.sim.body(p.h).clone();
        assert!(!p.stat && pb.py > 8.4 && pb.py < 8.9, "the long plank fell onto the short one and the floor: {}", pb.py);
        let top = pb.py - 0.15;
        assert_eq!(room.builder_check(2, pb.px + 1.0, top - 0.46, 0.0, &[(pb.px + 1.0, top + 0.02)], false), Ok(vec![Hold::Piece(p.slot)]));
        assert!(room.builder_try_cast(2, pb.px + 1.0, top - 0.46, 0.0, vec![(pb.px + 1.0, top + 0.02)]));
        finish(&mut room);
        assert_eq!(room.bd().pcs.joints.len(), 1);
        let c = room.bd().pcs.list[2].clone();
        let d0 = js_hypot(room.sim.body(c.h).px - room.sim.body(p.h).px, room.sim.body(c.h).py - room.sim.body(p.h).py);
        // (a push on the plank: the crate goes with it, the two as far apart as they were)
        room.sim.set_velocity(p.h, 2.0, -3.0);
        let x0 = room.sim.body(c.h).px;
        for _ in 0..90 {
            room.step();
        }
        let d1 = js_hypot(room.sim.body(c.h).px - room.sim.body(p.h).px, room.sim.body(c.h).py - room.sim.body(p.h).py);
        assert!((d1 - d0).abs() < 0.05 && (room.sim.body(c.h).px - x0).abs() > 0.2, "welded: {d0} {d1}");
        // (a joint cap: the plank already holds one; Calm lets a piece hold 2)
        assert!(PRESET.per_piece == 2);
    }

    /// lifetime and the standing cap (the Builder's oldest goes); rings take a piece whose middle comes near the exit
    #[test]
    fn lifetime_cap_rings() {
        let (mut room, ids) = room_of(&arena_map());
        put(&mut room, ids[0], 20.0, 3.0);
        let by = ids[0];
        for s in 0..PRESET.standing as u8 {
            room.bp_make(s, 3, 14.0 + s as f64 * 0.5, 1.5, 0.0, true, by);
            room.bd_born(s, s as u32);
        }
        assert!(room.builder_try_cast(0, 21.0, 6.0, 0.0, vec![]));
        finish(&mut room);
        let slots: Vec<u8> = room.bd().pcs.list.iter().map(|q| q.slot).collect();
        assert_eq!(slots.len(), PRESET.standing);
        assert!(!slots.contains(&0), "the oldest went: {slots:?}");
        // (expiry: one made a lifetime ago goes on the next sweep)
        room.tick = room.tick.max(PRESET.life + 100);
        let t = room.tick;
        room.bd_born(1, t - PRESET.life);
        room.bd_born(2, t - PRESET.life + 1);
        room.builder_sweep();
        assert!(room.bd().pcs.list.iter().any(|q| q.slot == 2), "one a tick short of its life stays");
        assert!(!room.bd().pcs.list.iter().any(|q| q.slot == 1));
        // (a loose crate pushed into the exit's ring)
        room.bp_make(200, 2, 30.0, 4.0, 0.0, false, by);
        room.sim.set_transform(room.bd().pcs.list.last().unwrap().h, 32.0, 6.0, 0.0);
        let t0 = room.tick;
        room.tick = t0 - t0 % 10 + 10;
        room.builder_sweep();
        assert!(!room.bd().pcs.list.iter().any(|q| q.slot == 200));
    }

    /// scoring and the Builder's turn: home with the prize scores 10, the Builder 2; the next Builder is the top scorer who
    /// hasn't built
    #[test]
    fn scoring_rotation() {
        let (mut room, ids) = room_of(&arena_map());
        go_run(&mut room);
        put(&mut room, ids[1], 30.5, 8.4);
        room.step();
        assert!(room.bd().rs.iter().find(|r| r.id == ids[1]).unwrap().prize);
        put(&mut room, ids[1], 33.5, 7.5);
        room.step();
        let r = room.bd().rs.iter().find(|r| r.id == ids[1]).unwrap().clone();
        assert_eq!((r.home != 0, r.place), (true, 1));
        // (C leaves the run, to the stands: everyone left is home, the run ends)
        let ci = room.idx(ids[2]).unwrap();
        room.players[ci].team = 0;
        room.bdm().rs.retain(|r| r.id != ids[2]);
        room.step();
        assert_eq!(room.bd().ph, 3);
        let pts = |room: &Room, id: u8| room.mini.as_ref().unwrap().pts_list().iter().find(|x| x.0 == id).map_or(0, |x| x.1);
        assert_eq!((pts(&room, ids[1]), pts(&room, ids[0])), (10, 2));
        let t = room.tick;
        room.bdm().ph_until = t;
        room.step();
        assert_eq!((room.bd().run, room.bd().builder, room.bd().built.clone()), (2, Some(ids[1]), vec![ids[0]]));
        assert!(room.bd().pcs.list.is_empty());
    }

    /// Unstick: a runner pushing into a bolted crate without moving passes through it after 3 s
    #[test]
    fn unstick() {
        let (mut room, ids) = room_of(&arena_map());
        go_run(&mut room);
        put(&mut room, ids[0], 2.5, 3.0);
        room.bp_make(0, 2, 22.5, 8.55, 0.0, true, ids[0]);
        put(&mut room, ids[1], 21.5, 8.5);
        let i = room.idx(ids[1]).unwrap();
        let mut freed = 0;
        for n in 0..600 {
            room.players[i].keys = KEY_RIGHT;
            room.step();
            if freed == 0 && room.bd().rs.iter().any(|r| r.id == ids[1] && r.unstick > room.tick) {
                freed = n;
            }
        }
        let x = room.sim.body(room.players[i].h).px;
        assert!(freed >= 170, "unstuck after 3 s of pushing, at {freed}");
        assert!(x > 23.0, "through the crate: {x}");
    }

    /// the Builder bot catches a runner falling down a shaft: a plank bolted to the shaft's wall under it
    #[test]
    fn bot_catches_falling_runner() {
        let mut t = vec!["#".repeat(12)];
        for y in 1..49 {
            let pocket = (14..19).contains(&y);
            let mut r: Vec<char> = "##...#######".chars().collect();
            if pocket {
                for x in 7..10 {
                    r[x] = '.';
                }
            }
            if y == 18 {
                r[8] = 'r';
            }
            if y == 1 {
                r[3] = 'b';
            }
            t.push(r.into_iter().collect());
        }
        t.push("#".repeat(12));
        let map = json!({ "id": "test-shaft", "name": "Shaft", "mode": "mini", "mini": "builder", "gravity": 11, "tiles": t,
            "marks": [{ "k": "prize", "x": 3.5, "y": 46.5 }, { "k": "goal", "x": 3.5, "y": 44.0, "w": 1, "h": 1 }] });
        let (mut room, ids) = room_of(&map);
        go_run(&mut room);
        room.bdm().idle_bot = true;
        put(&mut room, ids[0], 8.5, 18.5);
        put(&mut room, ids[2], 3.5, 47.5);
        put(&mut room, ids[1], 3.5, 2.0);
        let i = room.idx(ids[1]).unwrap();
        let mut caught = None;
        for n in 0..600 {
            room.step();
            let b = room.sim.body(room.players[i].h).clone();
            if !room.bd().pcs.list.is_empty() && b.vy.abs() < 0.05 && b.py < 40.0 && room.is_grounded_now(b.h, 1.0) {
                caught = Some((n, b.py));
                break;
            }
        }
        let (n, y) = caught.expect("caught");
        let q = room.bd().pcs.list[0].clone();
        assert!(q.stat && y < room.sim.body(q.h).py, "on the bolted plank: {y} at {n}");
    }

    /// a game with a moving pile played twice from the same inputs: the same snapshots, block for block, tick for tick;
    /// and the page's predictor, told the events and the snapshots, holds exactly the room's state of every piece a record
    /// set; the pieces block's bytes a second for each viewer
    /// (ignored until M6: the page's predictor builds its own room through the checked constructor, predict.rs, which
    /// refuses a Builder map; the test's own room is built unchecked, the predictor's cannot be without a product path)
    #[test]
    #[ignore = "needs the capsule contact: 3D objects milestone (M6)"]
    fn pile_replays_and_predictor_matches() {
        let map = arena_map();
        let play = |pred: bool| -> (Vec<Vec<u8>>, usize, usize, usize) {
            let (mut room, ids) = room_of(&map);
            put(&mut room, ids[0], 9.0, 4.0);
            let mut p = pred.then(|| super::super::predict::Pred::open(&map, &base()));
            let casts = [(2u8, 7.0, 3.0, 15.0), (2, 8.4, 2.5, 40.0), (1, 9.0, 2.0, 20.0), (3, 11.0, 4.0, 0.0), (0, 6.0, 3.0, 75.0), (2, 12.5, 3.0, 10.0)];
            let (mut frames, mut bytes, mut recs, mut checked) = (vec![], 0, 0, 0);
            for n in 0..900u32 {
                if n % 80 == 5 {
                    if let Some(&(k, x, y, a)) = casts.get((n / 80) as usize) {
                        room.on_message(ids[0], &json!({ "t": "build", "k": k, "x": x, "y": y, "a": a }));
                    }
                }
                room.step();
                frames.push(room.body.clone());
                let s = crate::snapdec::decode(&room.body).unwrap();
                if let Some(&(_, at, len)) = s.tags.iter().find(|t| t.0 == SNAP_PIECE_MARK) {
                    bytes += 3 + len;
                    let rs = decode_block(&room.body[at..at + len]);
                    recs += rs.len();
                    if let Some(p) = p.as_mut() {
                        for e in room.tick_events() {
                            if let Some(j) = crate::room::event_json(e) {
                                let v: Value = serde_json::from_str(&j).unwrap();
                                if v["k"] == "build" {
                                    p.builder_event(&v);
                                }
                            }
                        }
                        p.snap(&room.body);
                        for (slot, _) in rs {
                            let a = room.bd().pcs.list.iter().find(|q| q.slot == slot).map(|q| room.sim.body(q.h).clone()).unwrap();
                            let pb = p.room.bp().unwrap().list.iter().find(|q| q.slot == slot).map(|q| p.room.sim.body(q.h).clone()).unwrap();
                            assert_eq!((a.px.to_bits(), a.py.to_bits(), a.angle.to_bits(), a.vx.to_bits(), a.vy.to_bits(), a.w.to_bits()), (pb.px.to_bits(), pb.py.to_bits(), pb.angle.to_bits(), pb.vx.to_bits(), pb.vy.to_bits(), pb.w.to_bits()), "slot {slot} at {n}");
                            checked += 1;
                        }
                        continue;
                    }
                } else if let Some(p) = p.as_mut() {
                    for e in room.tick_events() {
                        if let Some(j) = crate::room::event_json(e) {
                            let v: Value = serde_json::from_str(&j).unwrap();
                            if v["k"] == "build" {
                                p.builder_event(&v);
                            }
                        }
                    }
                }
            }
            assert!(room.bd().pcs.list.len() >= 4, "the pile: {}", room.bd().pcs.list.len());
            (frames, bytes, recs, checked)
        };
        let (a, bytes, recs, _) = play(false);
        let (b, _, _, checked) = play(true);
        assert_eq!(a.len(), b.len());
        for (n, (x, y)) in a.iter().zip(&b).enumerate() {
            assert!(x == y, "tick {n}: the snapshots differ");
        }
        assert!(recs > 50 && checked == recs, "records {recs}, checked {checked}");
        let per_s = bytes as f64 * 60.0 / 900.0;
        eprintln!("builder-8a: pieces block {bytes} B in 900 ticks: {per_s:.0} B/s a viewer, {recs} records");
        assert!(per_s <= 82.0 * 60.0);
    }
}
