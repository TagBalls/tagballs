//! The page's side objects on the Rust predictor (pred-rs, batch 12; predict.rs is the predictor itself; room-wasm
//! `pred_egg_*`, `pred_volley_*`, `pred_bb_step`). Nothing a server plays reads this file (Room.pred is None there).
//!
//! The page flies three objects itself, apart from the balls: the loose egg or disc (Eggball, Frisbee, Basketball:
//! game/eggPredict.ts), Volleyball's ball (game/minis/groupF.ts) and Boostball's big ball's height (minis/groupH.ts,
//! shared/boostball.ts bbStep). The first two live in a world of their own on the page: the map's world with nobody in
//! it (physics.ts createWorld of the map with the default numbers, no game rules, none of the page's feature states)
//! and the one body. Here that world is a predictor's room of its own (`PredObj`: Pred::open's room, with the egg and
//! its posts as the room makes them on a server, egg.rs create; or Volleyball's ball, volley.rs create), stepped by the
//! room's own step_move as the page's is by stepWorld, so the object meets the same Box2D calls in the same order:
//! - the egg: `set` (the body as the page has it: setActive, setTransform, setLinearVelocity, setAngularVelocity), `go` (n ticks: the
//!   world's step on its own count of ticks, as stepWorld without a tick; the touches that began; eggPredict.ts land():
//!   Frisbee's throw stopped where it lands), `throw_start` (the room's own egg_throw_start: shared eggThrowStart).
//! - Volleyball's: `set` (and its share of gravity), `go` (the world's step on the room's tick, then the room's own hit
//!   rule, volley.rs hit_of: shared volleyHit, with the balls and the hit rests the page gives).
//! The catch the page guesses stays the page's (it reads places only).
//! Boostball's big ball is in the predictor's main world already (predict_egg.rs big_ball; its height both ways,
//! boostball.rs pred_bb_*): `Pred::bb_step` is the room's own bb_step after a step, in place of the page's bbStep.
use super::*;

/// an egg row (`PredObj::go`, each tick): on (1/0), x, y, angle, vx, vy, w, landed in this tick (1/0: Frisbee's throw
/// stopped), the flight's ticks after it (-1: no flight), the flight has hit a wall (1/0), the touches that began in
/// the tick (their count), then the first two's manifold: has a point (1/0), its x, y, each
pub const EGG_ROW: usize = 17;
/// a volley row (`PredObj::volley_go`): on (1/0), x, y, angle, vx, vy, w, its share of gravity, who hit it (0: nobody)
pub const VOLLEY_ROW: usize = 9;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ObjKind {
    Egg,
    Volley,
}

/// a side object's own world: a predictor's room with nobody in it, and the body
pub struct PredObj {
    pub p: predict::Pred,
    pub kind: ObjKind,
    /// the object's body and shape (-1: a volley ball's shape isn't read)
    h: i32,
    sh: i32,
    /// the world's own count of ticks (physics.ts Extras.tick: 0 when made, one more each step without a tick)
    tick: u32,
    /// Volleyball's share of gravity as last set
    gravity: f64,
    /// the control (rs-pred-test): the world's step skipped, the object frozen where it was set
    pub frozen: bool,
    pub out: Vec<f64>,
}

impl PredObj {
    /// the egg's world (eggPredict.ts setMap: createWorld, createEgg, off, addEggPosts); None on a map without one
    pub fn open_egg(map: &Value, base: &Value) -> Option<PredObj> {
        let mut p = predict::Pred::open_with(map, base, true);
        let (h, sh) = p.room.eggs.egg.as_ref().map(|e| (e.h, e.sh))?;
        p.room.sim.set_active(h, false);
        Some(PredObj { p, kind: ObjKind::Egg, h, sh, tick: 0, gravity: 1.0, frozen: false, out: vec![] })
    }
    /// Volleyball's world (groupF.ts VolleyClient: createWorld, createVolley, off); None on another map
    pub fn open_volley(map: &Value, base: &Value) -> Option<PredObj> {
        let mut p = predict::Pred::open_with(map, base, false);
        let h = p.room.volley_h()?;
        p.room.sim.set_active(h, false);
        let gravity = p.room.volley_g();
        Some(PredObj { p, kind: ObjKind::Volley, h, sh: -1, tick: 0, gravity, frozen: false, out: vec![] })
    }
    /// Frisbee's disc (1), Basketball's ball (2), else the egg (0)
    pub fn egg_kind(&self) -> u32 {
        self.p.room.eggs.egg.as_ref().map_or(0, |e| e.disc as u32 | (e.hoop as u32) << 1)
    }
    /// the body as the page has it now: off, or on at this place, angle, speed and spin (body.setActive, setTransform,
    /// setLinearVelocity, setAngularVelocity: each a no-op where nothing changed, as B3Body's are, so only what the page
    /// changed since the last tick reaches Box2D)
    #[allow(clippy::too_many_arguments)]
    pub fn set(&mut self, on: bool, x: f64, y: f64, a: f64, vx: f64, vy: f64, w: f64) {
        let sim = &mut self.p.room.sim;
        sim.set_active(self.h, on);
        if !on {
            return;
        }
        sim.set_transform(self.h, x, y, a);
        sim.set_velocity(self.h, vx, vy);
        sim.set_angular_velocity(self.h, w);
    }
    /// Volleyball's share of the map's gravity (body.setGravityScale)
    pub fn gravity(&mut self, g: f64) {
        if g != self.gravity && self.p.room.sim.body(self.h).active {
            self.gravity = g;
            unsafe { crate::tb2::tb_body_set_gravity_scale(self.h, g as f32) };
        }
    }
    /// one step of the object's world on this tick (physics.ts stepWorld: the room's step_move with nobody in it)
    fn step(&mut self, tick: u32) {
        if self.frozen {
            self.p.room.sim.touches.clear();
            return;
        }
        self.p.step(tick, PHASE_PLAYING);
    }
    /// the egg flown n ticks (eggPredict.ts sync's loop and step: stepWorld, land(), the flight's count): `since` the
    /// flight's ticks so far (-1: none: nobody's throw is in the air), `hit` whether it has hit a wall. A row a tick.
    pub fn go(&mut self, n: u32, since: i32, hit: bool) {
        self.out.clear();
        let disc = self.p.room.eggs.egg.as_ref().is_some_and(|e| e.disc);
        let (mut since, mut hit) = (since, hit);
        for _ in 0..n {
            self.tick += 1;
            self.step(self.tick);
            let sim = &self.p.room.sim;
            // (hitWall: every touch that began in the step, while the egg is on: its world has walls and posts only)
            let on = sim.body(self.h).active;
            let begun: Vec<(i32, i32)> = if on { sim.touches.iter().map(|t| { let crate::sim::Touch::Begin(a, b) = *t; (a, b) }).collect() } else { vec![] };
            if !begun.is_empty() && since >= 0 {
                hit = true;
            }
            // (land(): Frisbee's throw that hit a wall, flew its time or slowed right down stops where it is)
            let mut landed = false;
            if disc && since >= 0 {
                let b = sim.body(self.h);
                if hit || since as i64 + 1 >= egg::DISC_FLIGHT_TICKS || (since > 6 && js_hypot(b.vx, b.vy) < egg::DISC_LAND_SPEED) {
                    self.p.room.sim.set_velocity(self.h, 0.0, 0.0);
                    since = -1;
                    landed = true;
                }
            }
            if since >= 0 {
                since += 1;
            }
            let sim = &self.p.room.sim;
            let b = sim.body(self.h);
            self.out.extend_from_slice(&[b.active as u8 as f64, b.px, b.py, b.angle, b.vx, b.vy, b.w, landed as u8 as f64, since as f64, hit as u8 as f64, begun.len() as f64]);
            for k in 0..2 {
                let c = begun.get(k).and_then(|&(a, b)| sim.contacts.values().find(|c| c.sa == a && c.sb == b));
                match c.filter(|c| c.count > 0) {
                    Some(c) => self.out.extend_from_slice(&[1.0, c.px[0], c.py[0]]),
                    None => self.out.extend_from_slice(&[0.0; 3]),
                }
            }
        }
    }
    /// where a throw starts (shared/eggball.ts eggThrowStart in the egg's world: the room's own)
    pub fn throw_start(&mut self, x: f64, y: f64, dx: f64, dy: f64) -> (f64, f64) {
        self.p.room.egg_throw_start((x, y), (dx, dy))
    }
    /// Volleyball's ball one tick (groupF.ts afterStep: stepWorld on the room's tick, then volleyHit): `balls` the
    /// page's balls (id, x, y, vx, vy, r, alive 1/0, each), `last` each player's last hit tick (id, tick, each),
    /// `waiting` a serve not hit yet. One row.
    pub fn volley_go(&mut self, tick: u32, balls: &[f64], last: &[f64], waiting: bool) {
        self.step(tick);
        // (a variant's court: water's skip and float, volley.rs volley_surface, as the room runs it before the hit)
        if !waiting {
            self.p.room.volley_surface();
        }
        let sim = &self.p.room.sim;
        let q = (sim.body(self.h).px, sim.body(self.h).py);
        let mut list: Vec<volley::HitBall> = balls.chunks_exact(7).filter(|b| b[6] != 0.0).map(|b| volley::HitBall { id: b[0] as u8, x: b[1], y: b[2], vx: b[3], vy: b[4], r: b[5] }).collect();
        list.sort_by_key(|b| b.id);
        let rest = |id: u8| last.chunks_exact(2).rev().find(|l| l[0] as u8 == id).map(|l| l[1] as i64);
        let mut who = 0;
        let court = self.p.room.volley_court();
        if let Some(hit) = volley::hit_of(q, &list, tick as i64, rest, &court) {
            let sim = &mut self.p.room.sim;
            sim.set_velocity(self.h, hit.vx, hit.vy);
            sim.set_transform(self.h, hit.x, hit.y, 0.0);
            if waiting {
                let g = self.p.room.volley_g();
                self.gravity(g);
            }
            who = hit.id;
        }
        let b = self.p.room.sim.body(self.h);
        self.out.clear();
        self.out.extend_from_slice(&[b.active as u8 as f64, b.px, b.py, b.angle, b.vx, b.vy, b.w, self.gravity, who as f64]);
    }
}

impl predict::Pred {
    /// Boostball's big ball after a step, in place of the page's bbStep (minis/groupH.ts afterStep, when the mode
    /// doesn't hold it on its spot): the room's own bb_step (its fall and bounce, the terrain's roll, an arena's
    /// flight and the hits there, its drag). Returns the big ball's z, vz, sf, drag, x, y, angle, vx, vy, the count of
    /// balls that touched it (an arena's hits: each pushed apart and hit), then BB_HIT numbers each: id, x, y, vx, vy,
    /// z, vz as the hits left it. The page sets its own bodies and heights to these, as its bbStep did; nothing new
    /// reaches the predictor's world from that (each set a no-op where nothing changed)
    pub fn bb_step(&mut self) -> Vec<f64> {
        if !self.room.pred_bb_on() {
            return vec![];
        }
        let mut hit = self.room.bb_step();
        // (score-blast: a goal's shockwave where the room's goes off; its balls after the hits', as the room pushes them)
        hit.extend(self.room.pred_bb_blast());
        let r = &self.room;
        let (z, vz, sf) = r.pred_bb_air();
        let b = r.sim.body(r.pred_bb_h());
        let mut o = vec![z, vz, sf as f64, b.damping, b.px, b.py, b.angle, b.vx, b.vy, hit.len() as f64];
        for id in hit {
            let Some(p) = r.players.iter().find(|p| p.id == id && p.h >= 0) else {
                o.extend_from_slice(&[id as f64, 0.0, 0.0, 0.0, 0.0, 0.0, f64::NAN]);
                continue;
            };
            let s = r.sim.body(p.h);
            let a = r.sim.ground.as_ref().map(|g| g.air_of(p.h));
            o.extend_from_slice(&[id as f64, s.px, s.py, s.vx, s.vy, a.map_or(0.0, |a| a.z), a.map_or(0.0, |a| a.vz)]);
        }
        o
    }
}
/// a ball's numbers in bb_step's answer
pub const BB_HIT: usize = 7;
/// the big ball's numbers before them (the last: the count)
pub const BB_HEAD: usize = 10;
