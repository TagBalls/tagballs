use super::mini::Game;
use super::*;
use serde_json::json;

const R: f64 = 0.42;
const DENSITY: f64 = 0.6;
const RESTITUTION: f64 = 0.72;
/// the ball's share of the map's gravity: it falls like the players (was 0.3, a floaty ball)
pub(crate) const GRAVITY: f64 = 1.0;
pub(crate) const DAMPING: f64 = 0.05;
/// a touch: this fast away from the hitter, plus CARRY of the hitter's own speed (a running jump hit is a spike), plus
/// NET_PUSH toward the other court, sideways at most MAX_X
const HIT_SPEED: f64 = 6.0;
const CARRY: f64 = 0.6;
const NET_PUSH: f64 = 2.0;
const MAX_X: f64 = 9.0;
/// always this fast up, and fast enough to rise CLEAR tiles over the net's top (a touch from the floor clears it)
const MIN_UP: f64 = 7.0;
const CLEAR: f64 = 1.0;
/// a player can't touch it again this soon (ticks)
const REST: i64 = 12;
/// a point to the next serve (ticks)
const PAUSE: u32 = 48;
/// a serve not hit this long (ticks) serves itself, toward the other court
const SERVE_WAIT: u32 = 90;
/// at rest anywhere this long (ticks, slower than STILL_V) is a landing
const STILL: u32 = 30;
const STILL_V: f64 = 0.6;
const TARGET: u32 = 5;
/// the smack: Space (the action or the Jump key) pressed at most SMACK_WINDOW ticks before a touch, at most once in
/// SMACK_REST ticks, people only: holding Up sets (straight up SET_HIGH tiles, staying on your side), holding Down
/// spikes (SPIKE_X toward the other court, down at SPIKE_DOWN when over the net's top, else just clearing it), neither
/// drives it (DRIVE_X toward the other court, clearing the net)
const SMACK_KEYS: u32 = 16 | 128;
const SMACK_WINDOW: u32 = 10;
const SMACK_REST: u32 = 36;
const SET_HIGH: f64 = 4.0;
const SPIKE_X: f64 = 13.0;
const SPIKE_DOWN: f64 = 4.0;
const DRIVE_X: f64 = 11.0;
/// eggball.ts CAT_EGG and EGG_STOPS (walls and the egg's posts)
const CAT_EGG: i32 = 0x20;
const EGG_STOPS: i32 = 0x1 | 0x80;
/// the games this file plays (mini ids) and each one's share of gravity, points to win, two clear (and its cap)
pub(crate) const KINDS: [(&str, f64, u32, bool); 3] = [("volley", GRAVITY, TARGET, false), ("sandvolley", 0.85, 7, true), ("watervolley", 0.9, 7, true)];
pub(crate) const K_SAND: u8 = 1;
pub(crate) const K_WATER: u8 = 2;
/// two clear, at most this many
const CAP: u32 = 9;
/// sand.ts SAND_TILE; water.rs WATER_TILE
const SAND_TILE: char = '\u{a7}';
/// water: a ball floats on the top this long unhit before it counts as landed (ticks), held this far over the top
/// (tiles), its sideways speed kept each tick
pub(crate) const FLOAT: u32 = 30;
const FLOAT_OVER: f64 = 0.1;
const FLOAT_KEEP: f64 = 0.97;
/// water: a skip, when the ball comes down at least this fast overall and this flat (sideways over down)
const SKIP_SPEED: f64 = 6.0;
const SKIP_FLAT: f64 = 2.0;
/// a mini id's kind (KINDS index)
pub(crate) fn kind_of(mini: &str) -> Option<u8> {
    KINDS.iter().position(|k| k.0 == mini).map(|k| k as u8)
}
/// a kind's share of gravity
pub(crate) fn gravity_of(kind: u8) -> f64 {
    KINDS[kind as usize].1
}
/// the game is over at this score (first to the target; two clear, at most CAP, where the kind says)
pub(crate) fn won(kind: u8, s: [u32; 2]) -> bool {
    let (_, _, target, by2) = KINDS[kind as usize];
    let (hi, lo) = (s[0].max(s[1]), s[0].min(s[1]));
    hi >= target && (!by2 || hi - lo >= 2 || hi >= CAP)
}

#[derive(Clone, Debug, Default)]
pub struct Volley {
    pub(crate) h: i32,
    /// KINDS index: 0 Volleyball, K_SAND, K_WATER
    pub(crate) kind: u8,
    /// water: ticks the ball has floated unhit
    float: u32,
    /// water: the side (1 red, 2 blue) that saved the ball off the water, until it crosses the net (0: none); it
    /// coming down on that side's water again is a point at once
    saved: u8,
    /// a variant's map as the brain is sent it: a Volleyball map (made once, volley_take)
    pub(crate) brain_def: Option<std::sync::Arc<Value>>,
    net_x: f64,
    /// the net's top (y), and the ball's gravity (tiles/s/s: the map's times the kind's share)
    net_top: f64,
    g: f64,
    /// each player's last hit tick (a Map)
    last: Vec<(u8, u32)>,
    wait: bool,
    serve: u8,
    pause: u32,
    still: u32,
    /// ticks the serve has hung while the game is on
    hung: u32,
    /// the smack: each person's Space held last tick (1/0), its last fresh press and their last smack (ticks)
    held: Vec<(u8, u32)>,
    press: Vec<(u8, u32)>,
    smacked: Vec<(u8, u32)>,
}

impl Volley {
    /// a game of this kind (KINDS index)
    pub(crate) fn of(kind: u8) -> Volley {
        Volley { kind, ..Default::default() }
    }
}

/// createVolley on a Volleyball map (the mode's constructor, after the egg): (h, the net's x, the net's top)
pub(crate) fn create(w: i32, map: &Value, grid: &[Vec<char>], shapes: &mut Vec<Value>) -> Option<(i32, f64, f64)> {
    if map["mode"].as_str() != Some("mini") {
        return None;
    }
    let kind = kind_of(map["mini"].as_str()?)?;
    let (gw, gh) = (grid[0].len(), grid.len());
    let (x, y) = (gw as f64 / 2.0, 4.0);
    let mass = DENSITY * std::f64::consts::PI * R * R;
    let inertia = mass * (0.5 * R * R + 0.0);
    let (h, sh) = unsafe {
        let h = crate::tb2::tb_body_create(w, 2, x as f32, y as f32, 0.0, DAMPING as f32, 0.3, gravity_of(kind) as f32, 2);
        crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
        crate::tb2::tb_def(DENSITY as f32, 0.4, RESTITUTION as f32, CAT_EGG, EGG_STOPS, 0, 18);
        let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, R as f32);
        crate::tb2::tb_shape_set_fast(sh, 1);
        crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
        (h, sh)
    };
    shapes.push(json!({ "h": sh, "body": h, "type": "dynamic", "bullet": true, "kind": "egg", "id": null, "friction": 0.4, "restitution": RESTITUTION, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": R, "edge": null }));
    // (netXOf: the wall column standing in the middle of the floor, nearest the middle; a two-wide net's middle)
    let yy = gh - 2;
    let (mut best, mut bd) = (gw as f64 / 2.0, f64::INFINITY);
    for xx in 2..gw.saturating_sub(2) {
        if grid[yy][xx] == '#' && (xx as f64 + 0.5 - gw as f64 / 2.0).abs() < bd {
            bd = (xx as f64 + 0.5 - gw as f64 / 2.0).abs();
            best = xx as f64;
        }
    }
    let net = if grid[yy].get(best as usize + 1) == Some(&'#') { best + 1.0 } else { best + 0.5 };
    // (the net's top: up its column from the floor while it is not open air)
    let mut top = yy;
    while top > 0 && grid[top - 1].get(best as usize).is_some_and(|c| *c != '.' && *c != ' ') {
        top -= 1;
    }
    Some((h, net, top as f64))
}

/// the court as a touch reads it: the net's x and top, the ball's gravity (tiles/s/s)
pub(crate) struct Court {
    pub net_x: f64,
    pub top: f64,
    pub g: f64,
}

/// a ball as volleyHit reads it (alive ones, in id order)
pub(crate) struct HitBall {
    pub id: u8,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub r: f64,
}
/// a hit: who, the ball's new speed and its place clear of the hitter
pub(crate) struct Hit {
    pub id: u8,
    pub vx: f64,
    pub vy: f64,
    pub x: f64,
    pub y: f64,
}
/// shared/minis/volley.ts volleyHit's choice and arithmetic, for the room and for the page's predictor
/// (predict_obj.rs): the first ball (the list is in id order) touching the ball at `q` that didn't hit it within REST
/// ticks (`last`: its last hit tick). A touch: away from the hitter, some of their speed, toward the other court, and
/// up at least enough to clear the net
pub(crate) fn hit_of(q: (f64, f64), balls: &[HitBall], t: i64, last: impl Fn(u8) -> Option<i64>, c: &Court) -> Option<Hit> {
    for b in balls {
        let (dx, dy) = (q.0 - b.x, q.1 - b.y);
        let dd = js_hypot(dx, dy);
        if dd > b.r + R + 0.04 {
            continue;
        }
        if t - last(b.id).unwrap_or(-1_000_000_000) < REST {
            continue;
        }
        let (ux, uy) = if dd > 1e-6 { (dx / dd, dy / dd) } else { (0.0, -1.0) };
        let over = if q.0 < c.net_x { 1.0 } else { -1.0 };
        let vx = ux * HIT_SPEED + b.vx * CARRY + over * NET_PUSH;
        let vy = uy * HIT_SPEED + b.vy * CARRY;
        let vy = vy.min(-MIN_UP).min(-clear_up(q.1, c));
        let vx = vx.min(MAX_X).max(-MAX_X);
        return Some(Hit { id: b.id, vx, vy, x: b.x + ux * (b.r + R + 0.05), y: b.y + uy * (b.r + R + 0.05) });
    }
    None
}

/// the up speed that takes a ball at height `y` CLEAR tiles over the net's top
fn clear_up(y: f64, c: &Court) -> f64 {
    (2.0 * c.g * (y - (c.top - CLEAR)).max(0.0)).sqrt()
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn volley(&mut self) -> &mut Volley {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Volley(d) => d,
            _ => unreachable!(),
        }
    }
    fn volley_ref(&self) -> Option<&Volley> {
        match &self.mini.as_ref()?.game {
            Game::Volley(d) => Some(d),
            _ => None,
        }
    }
    /// (tb-rooms brain-play-ref, playref_lv.rs: scripts/lib/volleyPlay.ts's read) who hit the ball this tick, by the
    /// last-hit book (Volley.last)
    pub fn volley_hit_now(&self) -> Vec<u8> {
        self.volley_ref().map_or(vec![], |d| d.last.iter().filter(|x| x.1 == self.tick).map(|x| x.0).collect())
    }
    /// (tb-rooms brain-play-ref VOLLEY_STATS=1, playref_lv.rs) the game on, the rally's state (the serve waiting, the
    /// pause's end tick, 0 none; the net's x) and the ball (x, y, vx, vy) while it is on
    pub fn volley_probe(&self) -> (bool, Option<(bool, u32, f64, Option<(f64, f64, f64, f64)>)>) {
        let on = self.mini.as_ref().is_some_and(|m| m.on);
        (on, self.volley_ref().map(|d| (d.wait, d.pause, d.net_x, self.volley_snap().map(|s| (s.0, s.1, s.2, s.3)))))
    }
    /// the built room takes the ball made with its world, off until the first serve
    pub(crate) fn volley_take(&mut self, made: Option<(i32, f64, f64)>) {
        let Some((h, net, top)) = made else { return };
        if self.volley_ref().is_none() {
            return;
        }
        let kind = self.volley().kind;
        let brain = (kind != 0).then(|| {
            let mut m = self.map_def.clone();
            m["mini"] = json!("volley");
            std::sync::Arc::new(m)
        });
        let g = super::gravity::map_gravity(&self.map_def) * gravity_of(kind);
        let d = self.volley();
        d.h = h;
        d.net_x = net;
        d.net_top = top;
        d.g = g;
        d.brain_def = brain;
        self.sim.set_active(h, false);
    }
    /// the map the brain is sent: a variant's as a Volleyball map, else the room's own
    pub(crate) fn volley_brain_def(&self) -> &Value {
        match self.mini.as_ref().map(|m| &m.game) {
            Some(Game::Volley(d)) => d.brain_def.as_deref().unwrap_or(&self.map_def),
            _ => &self.map_def,
        }
    }
    /// this game's share of gravity for the ball
    pub(crate) fn volley_g(&self) -> f64 {
        self.volley_ref().map_or(GRAVITY, |d| gravity_of(d.kind))
    }
    /// wall jump plays on a Volleyball court (walljump.rs wall_jump_now): kick off the net or the side walls
    pub(crate) fn volley_wall_jump(&self) -> bool {
        self.volley_ref().is_some()
    }
    /// the court as a touch reads it (the room and the page's predictor)
    pub(crate) fn volley_court(&self) -> Court {
        self.volley_ref().map_or(Court { net_x: 0.0, top: 0.0, g: 0.0 }, |d| Court { net_x: d.net_x, top: d.net_top, g: d.g })
    }
    /// the court's rule after a step, before the hit (the room and the page's predictor, predict_obj.rs): water's
    /// skip and float (true: the ball is floating), nothing on another court
    pub(crate) fn volley_surface(&mut self) -> bool {
        let Some(d) = self.volley_ref() else { return false };
        if d.kind != K_WATER {
            return false;
        }
        let h = d.h;
        let b = self.sim.body(h);
        if !b.active || b.vy < 0.0 {
            return false;
        }
        let (x, y, vx, vy) = (b.px, b.py, b.vx, b.vy);
        // (the water's top in the ball's column: the highest water tile of the run under its bottom)
        let (cx, by) = (x.floor(), (y + R).floor());
        if cx < 0.0 || by < 0.0 {
            return false;
        }
        let at = |yy: usize| self.grid.get(yy).and_then(|r| r.get(cx as usize)).copied();
        let Some(mut top) = (0..2).map(|k| by as usize + k).find(|&yy| at(yy) == Some(super::water::WATER_TILE)) else { return false };
        while top > 0 && at(top - 1) == Some(super::water::WATER_TILE) {
            top -= 1;
        }
        let hold = top as f64 - FLOAT_OVER;
        if y < hold {
            return false;
        }
        if js_hypot(vx, vy) >= SKIP_SPEED && vx.abs() >= SKIP_FLAT * vy {
            self.sim.set_transform(h, x, hold, self.sim.body(h).angle);
            self.sim.set_velocity(h, vx * 0.8, -(0.6 * vy + 1.5));
            return false;
        }
        self.sim.set_transform(h, x, hold, self.sim.body(h).angle);
        self.sim.set_velocity(h, vx * FLOAT_KEEP, 0.0);
        true
    }
    /// sand: the ball's bottom in a sand tile
    fn volley_in_sand(&self, h: i32) -> bool {
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let fy = (y + R + 0.02).floor();
        fy >= 0.0 && x >= 0.0 && self.grid.get(fy as usize).and_then(|r| r.get(x.floor() as usize)).copied() == Some(SAND_TILE)
    }
    fn volley_gravity(&mut self, g: f64) {
        let h = self.volley().h;
        unsafe { crate::tb2::tb_body_set_gravity_scale(h, g as f32) };
    }
    /// sync(): the data (the serve waiting, the serving team, recent hits, the pause's end)
    fn volley_sync(&mut self) {
        let t = self.tick;
        let d = self.volley().clone();
        let last: serde_json::Map<String, Value> = d.last.iter().filter(|x| (t as i64) - (x.1 as i64) < REST + 2).map(|x| (x.0.to_string(), json!(x.1))).collect();
        self.mini.as_mut().unwrap().data = Some(json!({ "wait": d.wait, "serve": d.serve, "last": last, "pause": d.pause }));
    }
    /// serve(team): the ball hangs over that side's court (its serve spot, else over the middle, low enough to reach)
    fn volley_serve(&mut self, team: u8) {
        let spot = self.map_def["marks"].as_array().and_then(|a| a.iter().find(|m| m["k"].as_str() == Some("serve") && m["team"].as_u64() == Some(team as u64)).map(|m| (m["x"].as_f64().unwrap_or(f64::NAN), m["y"].as_f64().unwrap_or(f64::NAN))));
        let net = self.volley().net_x;
        let x = spot.map_or(if team == 1 { net / 2.0 } else { (net + self.w as f64) / 2.0 }, |s| s.0);
        let y = spot.map_or(self.h as f64 - 3.6, |s| s.1);
        let h = self.volley().h;
        self.sim.set_active(h, true);
        self.sim.set_transform(h, x, y, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.sim.set_angular_velocity(h, 0.0);
        self.volley_gravity(0.0);
        let d = self.volley();
        d.last.clear();
        d.float = 0;
        d.saved = 0;
        d.wait = true;
        d.serve = team;
        d.pause = 0;
        d.hung = 0;
        self.volley_sync();
    }
    pub(crate) fn volley_setup(&mut self) {
        let team = if self.random() < 0.5 { 1 } else { 2 };
        self.volley_serve(team);
        self.mini.as_mut().unwrap().hud.clear();
    }
    pub(crate) fn volley_begin(&mut self) {
        let team = self.volley().serve;
        self.volley_serve(team);
    }
    /// afterStep(): the ball sits still through the countdown
    pub(crate) fn volley_countdown_hold(&mut self) {
        let h = self.volley().h;
        if self.sim.body(h).active {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.volley_gravity(0.0);
        }
    }
    /// snaps(): the ball while it's on
    /// (the bot brain, brainx.rs) Volley.botExtra: the ball as it is now, {"b":[x, y, vx, vy]}, or {"b":null} while it is
    /// put away (brain-volley)
    pub(crate) fn volley_brain_x(&self) -> String {
        let jn = super::statemsg::jn;
        let b = self.volley_snap().map_or(Value::Null, |(x, y, vx, vy, _)| json!([jn(x), jn(y), jn(vx), jn(vy)]));
        super::runs::canon_json(&json!({ "b": b }))
    }
    pub(crate) fn volley_snap(&self) -> Option<(f64, f64, f64, f64, f64)> {
        let d = self.volley_ref()?;
        let b = self.sim.body(d.h);
        b.active.then_some((b.px, b.py, b.vx, b.vy, b.w))
    }
    /// volleyHit: the lowest id touching it hits it, unless it hit it a moment ago
    fn volley_hit(&mut self) -> bool {
        let t = self.tick;
        let d = self.volley().clone();
        let q = (self.sim.body(d.h).px, self.sim.body(d.h).py);
        let mut balls: Vec<usize> = self.mini_live();
        balls.sort_by_key(|&k| self.players[k].id);
        let br = self.ball_radius;
        let list: Vec<HitBall> = balls.iter().map(|&k| { let b = self.sim.body(self.players[k].h); HitBall { id: self.players[k].id, x: b.px, y: b.py, vx: b.vx, vy: b.vy, r: br } }).collect();
        let c = self.volley_court();
        let Some(hit) = hit_of(q, &list, t as i64, |id| super::mini::get(&d.last, id).map(|x| x as i64), &c) else { return false };
        let (vx, vy) = self.volley_smack(&hit, q, &c).unwrap_or((hit.vx, hit.vy));
        self.sim.set_velocity(d.h, vx, vy);
        self.sim.set_transform(d.h, hit.x, hit.y, 0.0);
        if d.wait {
            let g = gravity_of(d.kind);
            self.volley_gravity(g);
        }
        // (water: a save off the water, by the side the ball is on)
        let net = d.net_x;
        let v = self.volley();
        if v.float > 0 {
            v.saved = if q.0 < net { 1 } else { 2 };
        }
        v.float = 0;
        super::mini::set(&mut self.volley().last, hit.id, t);
        true
    }
    /// the smack keys: each person's fresh press of Space (before the touch, volley_step)
    fn volley_keys(&mut self) {
        let t = self.tick;
        let now: Vec<(u8, bool)> = self.mini_live().into_iter().filter(|&k| self.players[k].bot.is_none()).map(|k| (self.players[k].id, self.players[k].keys & SMACK_KEYS != 0)).collect();
        let v = self.volley();
        for (id, on) in now {
            if on && super::mini::get(&v.held, id) != Some(1) {
                super::mini::set(&mut v.press, id, t);
            }
            super::mini::set(&mut v.held, id, on as u32);
        }
    }
    /// a touch that is a smack (see SMACK_KEYS): the ball's new speed, None for a plain touch
    fn volley_smack(&mut self, hit: &Hit, q: (f64, f64), c: &Court) -> Option<(f64, f64)> {
        let t = self.tick;
        let k = self.index_of(hit.id)?;
        if self.players[k].bot.is_some() {
            return None;
        }
        let keys = self.players[k].keys;
        let v = self.volley();
        let fresh = super::mini::get(&v.press, hit.id).is_some_and(|p| t - p <= SMACK_WINDOW);
        let rested = super::mini::get(&v.smacked, hit.id).map_or(true, |s| t - s >= SMACK_REST);
        if !fresh || !rested {
            return None;
        }
        super::mini::set(&mut v.smacked, hit.id, t);
        // (spent: the same press smacks once)
        super::mini::set(&mut v.press, hit.id, 0);
        let over = if q.0 < c.net_x { 1.0 } else { -1.0 };
        let just_over = (2.0 * c.g * (q.1 - c.top + 0.5).max(0.0)).sqrt();
        Some(if keys & super::sim::KEY_UP != 0 && keys & super::sim::KEY_DOWN == 0 {
            (hit.vx * 0.2, -(2.0 * c.g * SET_HIGH).sqrt())
        } else if keys & super::sim::KEY_DOWN != 0 {
            (over * SPIKE_X, if q.1 < c.top - 0.3 { SPIKE_DOWN } else { -just_over })
        } else {
            (over * DRIVE_X, -just_over.max(4.0))
        })
    }
    /// the serve, not hit in time, goes toward the other court on its own
    fn volley_auto_serve(&mut self) {
        let c = self.volley_court();
        let d = self.volley().clone();
        let (x, y) = (self.sim.body(d.h).px, self.sim.body(d.h).py);
        // (up as a touch, and sideways to come down on the middle of the other court)
        let (vy, floor) = (MIN_UP.max(clear_up(y, &c)), self.h as f64 - 1.0 - R);
        let fly = (vy + (vy * vy + 2.0 * c.g * (floor - y).max(0.0)).sqrt()) / c.g.max(1e-6);
        let to = if x < c.net_x { (c.net_x + self.w as f64) / 2.0 } else { c.net_x / 2.0 };
        self.sim.set_velocity(d.h, ((to - x) / fly).min(MAX_X).max(-MAX_X), -vy);
        self.volley_gravity(gravity_of(d.kind));
        let v = self.volley();
        v.wait = false;
        v.hung = 0;
        self.volley_sync();
    }
    /// (pred-rs) the ball's body on a Volleyball map (the page's predictor's own world for it: predict_obj.rs)
    pub(crate) fn volley_h(&self) -> Option<i32> {
        self.volley_ref().map(|d| d.h)
    }
    /// landed(): resting on (or bouncing off) the floor, solid just under it, not the top of the net
    fn volley_landed(&self, h: i32) -> bool {
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let fy = (y + R + 0.08).floor();
        if fy < 0.0 || x < 0.0 {
            return false;
        }
        let below = self.grid.get(fy as usize).and_then(|r| r.get(x.floor() as usize)).copied();
        below == Some('#') && fy >= (self.h - 1) as f64
    }
    /// stuck(): come to rest anywhere for 0.75 s
    fn volley_stuck(&mut self, h: i32) -> bool {
        let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
        let d = self.volley();
        d.still = if js_hypot(vx, vy) < STILL_V { d.still + 1 } else { 0 };
        if d.still < STILL {
            return false;
        }
        d.still = 0;
        true
    }
    pub(crate) fn volley_step(&mut self) {
        let t = self.tick;
        let d = self.volley().clone();
        if d.pause != 0 {
            if t >= d.pause {
                self.volley_serve(d.serve);
            }
            return;
        }
        // (stay on your own side of the net)
        for k in self.mini_live() {
            let x = self.mini_pos(k).0;
            let team = self.players[k].team;
            if (team == 1 && x > d.net_x + 0.7) || (team == 2 && x < d.net_x - 0.7) {
                self.mode_respawn(k);
                if self.players[k].bot.is_none() {
                    let id = self.players[k].id;
                    self.tell(id, "Stay on your side of the net.");
                }
            }
        }
        self.volley_keys();
        // (a serve not hit in SERVE_WAIT serves itself)
        if d.wait {
            let v = self.volley();
            v.hung += 1;
            if v.hung >= SERVE_WAIT {
                self.volley_auto_serve();
            }
        }
        let d = self.volley().clone();
        // (water: the ball skips or floats on the top; it lands after FLOAT ticks unhit)
        let floating = !d.wait && self.volley_surface();
        let side = if self.sim.body(d.h).px < d.net_x { 1 } else { 2 };
        let floated = {
            let v = self.volley();
            v.float = if floating { v.float + 1 } else { 0 };
            if v.saved != side {
                v.saved = 0;
            }
            v.float >= FLOAT || (floating && v.saved == side)
        };
        if self.volley_hit() {
            if self.volley().wait {
                self.volley().wait = false;
            }
            self.volley_sync();
        } else if !self.volley().wait && (floated || (d.kind == K_SAND && self.volley_in_sand(d.h)) || self.volley_landed(d.h) || (!floating && self.volley_stuck(d.h))) {
            let x = self.sim.body(d.h).px;
            let team = if x < d.net_x { 2 } else { 1 };
            self.st_scored(team, 1);
            self.score[(team - 1) as usize] += 1;
            self.events.push(Event::Cap { id: 0, team });
            self.sim.set_active(d.h, false);
            let [r, b] = self.score;
            self.volley().float = 0;
            if won(d.kind, self.score) {
                self.system(&format!("{} wins {r}-{b}.", if team == 1 { "Red" } else { "Blue" }), None);
                self.mini_end();
                return;
            }
            let v = self.volley();
            v.wait = true;
            v.serve = if team == 1 { 2 } else { 1 };
            v.pause = t + PAUSE;
            self.volley_sync();
        }
        if t % 15 == 0 {
            let [r, b] = self.score;
            let v = self.volley().clone();
            let serve = if v.wait { format!(" · {} serves", if v.serve == 1 { "Red" } else { "Blue" }) } else { String::new() };
            self.mini.as_mut().unwrap().hud = format!("Red {r} · Blue {b}{serve}");
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::room::Room;
    use serde_json::{json, Value};
    /// (custom-layer-grav-minis) Volleyball's ball and net on a multi-layer map, side view and with its gravity off, as on
    /// a map of one floor: the layered build made none, so the net stood at 0
    #[test]
    fn layered_ball() {
        for text in [include_str!("../maps/lmini-volley.json"), include_str!("../maps/lflat-volley.json"), include_str!("../maps/volley-nospring.json")] {
            let map: Value = serde_json::from_str(text).unwrap();
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["players"] = json!([{ "name": "A", "team": 1 }]);
            let r = Room::from_map(&map, &base, &[1]).expect("map engine");
            let d = r.volley_ref().expect("a Volleyball room");
            assert!(d.h >= 0 && d.net_x == 20.0, "{}: ball {} net {}", map["id"], d.h, d.net_x);
        }
    }

    /// a room of this court (one person, parked far from the ball), playing, its first serve put away; `as_id`: played as
    /// another of the games (the control: the same court and inputs as plain Volleyball)
    fn court(text: &str, as_id: Option<&str>) -> Room {
        let mut map: Value = serde_json::from_str(text).unwrap();
        if let Some(id) = as_id {
            map["mini"] = json!(id);
        }
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(1);
        let mut r = Room::from_map(&map, &base, &[1]).expect("map engine");
        r.phase = crate::room::PHASE_PLAYING;
        for _ in 0..600 {
            if r.players[0].h >= 0 && r.players[0].alive {
                break;
            }
            r.step();
        }
        assert!(r.players[0].h >= 0, "no ball");
        r.phase = crate::room::PHASE_PLAYING;
        r.phase_ends = r.tick + 100_000;
        r.mini_start();
        assert!(r.mini.as_ref().map_or(false, |m| m.on));
        r
    }
    /// the rally on: the ball dropped at (x, y) with speed (vx, vy), its gravity on, the serve taken
    fn drop(r: &mut Room, x: f64, y: f64, vx: f64, vy: f64) {
        let g = r.volley_g();
        let d = r.volley();
        d.wait = false;
        d.pause = 0;
        let h = d.h;
        r.sim.set_active(h, true);
        r.sim.set_transform(h, x, y, 0.0);
        r.sim.set_velocity(h, vx, vy);
        r.volley_gravity(g);
    }
    /// steps until a point (or `most` ticks): the tick count, the score, and the lowest the ball went
    fn until_point(r: &mut Room, most: u32, park: (f64, f64)) -> (u32, [u32; 2], f64) {
        let start = r.score;
        let mut low = f64::NEG_INFINITY;
        for t in 0..most {
            assert_eq!(r.phase, crate::room::PHASE_PLAYING, "tick {t}: phase");
            // (everyone, the fill's bots too, parked at their own end)
            for k in 0..r.players.len() {
                let h = r.players[k].h;
                if h < 0 {
                    continue;
                }
                let x = if r.players[k].team == 1 { park.0 } else { r.w as f64 - park.0 };
                r.sim.set_transform(h, x, park.1, 0.0);
                r.sim.set_velocity(h, 0.0, 0.0);
            }
            r.step();
            if std::env::var("VV_DEBUG").is_ok() && t < 90 {
                let d = r.volley_ref().unwrap();
                eprintln!("t{t} tick{} snap {:?} wait {} pause {} float {} score {:?}", r.tick, r.volley_snap(), d.wait, d.pause, d.float, r.score);
            }
            if let Some((_, y, ..)) = r.volley_snap() {
                low = low.max(y);
            }
            if r.score != start {
                return (t, r.score, low);
            }
        }
        (most, r.score, low)
    }
    const LAGOON: &str = include_str!("../maps/mini-lagoon.json");
    const DUNES: &str = include_str!("../maps/mini-dunes.json");

    #[test]
    fn kinds_and_set_end() {
        assert_eq!(super::kind_of("volley"), Some(0));
        assert_eq!(super::kind_of("sandvolley"), Some(super::K_SAND));
        assert_eq!(super::kind_of("watervolley"), Some(super::K_WATER));
        assert_eq!(super::kind_of("hoops"), None);
        // (Volleyball: first to 5, as before)
        assert!(super::won(0, [5, 4]) && !super::won(0, [4, 4]));
        // (the variants: first to 7, two clear, at most 9)
        for k in [super::K_SAND, super::K_WATER] {
            assert!(super::won(k, [7, 5]) && super::won(k, [3, 7]));
            assert!(!super::won(k, [7, 6]) && !super::won(k, [6, 7]) && !super::won(k, [6, 0]));
            assert!(super::won(k, [8, 6]) && !super::won(k, [8, 7]) && super::won(k, [9, 8]));
        }
        // (each its own share of gravity: lighter than Volleyball's)
        assert!(super::gravity_of(super::K_SAND) < super::GRAVITY && super::gravity_of(super::K_WATER) < super::GRAVITY);
    }
    /// water: a ball that comes down on the water floats there FLOAT ticks, then lands (the other team's point); the
    /// same drop as plain Volleyball lands at once (it sinks to the floor)
    #[test]
    fn water_float_then_point() {
        let mut w = court(LAGOON, None);
        assert_eq!(w.volley_ref().unwrap().kind, super::K_WATER);
        drop(&mut w, 8.5, 17.4, 0.0, 1.0);
        let (tw, sw, loww) = until_point(&mut w, 400, (3.5, 16.5));
        // (the water's top is row 18: held over it, never under)
        assert!(loww <= 18.0 - super::FLOAT_OVER + 1e-6, "sank to {loww}");
        assert_eq!(sw, [0, 1], "blue's point: it floated on red's side");
        assert!(tw >= super::FLOAT && tw < super::FLOAT + 25, "landed after {tw} ticks (about 20 to reach the water, then the float)");
        // (the control: the same court and drop as plain Volleyball)
        let mut v = court(LAGOON, Some("volley"));
        drop(&mut v, 8.5, 17.4, 0.0, 1.0);
        let (tv, sv, lowv) = until_point(&mut v, 400, (3.5, 16.5));
        assert_eq!(sv, [0, 1]);
        assert!(tv + 10 < tw && lowv > 18.0, "plain: {tv} ticks, down to {lowv}");
    }
    /// water: the save window: a player who reaches the floating ball before FLOAT ticks hits it up, no point
    #[test]
    fn water_save_in_window() {
        let mut w = court(LAGOON, None);
        drop(&mut w, 8.5, 17.4, 0.0, 1.0);
        let (t, s, _) = until_point(&mut w, 30, (3.5, 16.5));
        assert_eq!((t, s), (30, [0, 0]), "still floating");
        assert!(w.volley_ref().unwrap().float > 0);
        // (the player under the ball now)
        let (bx, by, ..) = w.volley_snap().unwrap();
        let h = w.players[0].h;
        w.sim.set_transform(h, bx, by + 0.8, 0.0);
        w.sim.set_velocity(h, 0.0, 0.0);
        w.step();
        let (_, _, _, vy, _) = w.volley_snap().unwrap();
        assert!(vy < -4.0, "hit up: {vy}");
        assert_eq!(w.volley_ref().unwrap().float, 0);
        assert_eq!(w.volley_hit_now(), vec![w.players[0].id]);
        // (and no point for a while after)
        let (t2, s2, _) = until_point(&mut w, 50, (3.5, 16.5));
        assert_eq!((t2, s2), (50, [0, 0]));
        // (one save a side: back down on red's water without crossing the net, it lands at once, not after the float)
        let (bx2, ..) = w.volley_snap().unwrap();
        assert!(bx2 < 19.0, "still red's side: {bx2}");
        let (rise, fall) = (vy.abs() / (super::gravity_of(super::K_WATER) * 11.0), 60.0);
        let (t3, s3, _) = until_point(&mut w, 400, (3.5, 16.5));
        assert_eq!(s3, [0, 1], "blue's point");
        assert!((t3 as f64) < 2.0 * rise * fall + super::FLOAT as f64 / 2.0, "landed at once: {t3} ticks");
    }
    /// water: a fast flat ball skips off the top (up again) instead of floating
    #[test]
    fn water_skip() {
        let mut w = court(LAGOON, None);
        drop(&mut w, 4.5, 17.3, 7.5, 2.0);
        let mut up = false;
        for _ in 0..20 {
            for k in 0..w.players.len() {
                let h = w.players[k].h;
                if h >= 0 {
                    w.sim.set_transform(h, if w.players[k].team == 1 { 2.5 } else { 37.5 }, 16.5, 0.0);
                }
            }
            w.step();
            if w.volley_snap().map_or(false, |b| b.3 < -1.0) {
                up = true;
                break;
            }
        }
        assert!(up, "it skipped");
        assert_eq!(w.volley_ref().unwrap().float, 0);
    }
    /// sand: the ball touching the sand has landed (a point at once); plain Volleyball on the same court lands only on the
    /// floor under it, later
    #[test]
    fn sand_landing() {
        let mut s = court(DUNES, None);
        assert_eq!(s.volley_ref().unwrap().kind, super::K_SAND);
        drop(&mut s, 30.5, 15.0, 0.0, 2.0);
        let (ts, ss, lows) = until_point(&mut s, 400, (3.5, 16.5));
        assert_eq!(ss, [1, 0], "red's point: it landed on blue's side");
        assert!(lows < 18.0 - super::R + 0.1, "stopped at the sand's top: {lows}");
        let mut v = court(DUNES, Some("volley"));
        drop(&mut v, 30.5, 15.0, 0.0, 2.0);
        let (tv, sv, _) = until_point(&mut v, 400, (3.5, 16.5));
        assert_eq!(sv, [1, 0]);
        assert!(ts < tv, "sand {ts} ticks, plain {tv}");
    }
    /// the serve after a point: the side that lost it serves, the ball hung still over its court; then a set to its end
    #[test]
    fn serve_and_set_end() {
        let mut s = court(DUNES, None);
        drop(&mut s, 30.5, 15.0, 0.0, 2.0);
        until_point(&mut s, 400, (3.5, 16.5));
        let d = s.volley_ref().unwrap().clone();
        assert!(d.wait && d.serve == 2 && d.pause > 0, "blue serves after red's point");
        until_point(&mut s, 90, (3.5, 16.5));
        let (bx, _, vx, vy, _) = s.volley_snap().expect("served");
        assert!(bx > 20.0 && vx == 0.0 && vy == 0.0, "hung over blue's court: {bx} {vx} {vy}");
        // (7-6 plays on; 8-6 ends it)
        s.score = [6, 6];
        drop(&mut s, 30.5, 15.0, 0.0, 2.0);
        until_point(&mut s, 400, (3.5, 16.5));
        assert_eq!(s.score, [7, 6]);
        assert_eq!(s.phase, crate::room::PHASE_PLAYING, "two clear: still on");
        until_point(&mut s, 90, (3.5, 16.5));
        drop(&mut s, 30.5, 15.0, 0.0, 2.0);
        until_point(&mut s, 400, (3.5, 16.5));
        assert_eq!(s.score, [8, 6]);
        assert_ne!(s.phase, crate::room::PHASE_PLAYING, "8-6: over");
    }
    /// (volleyball-fast) the ball put still at (x, y) on red's side with person A under it, keys as given, one step:
    /// the ball's speed after the touch
    fn touch(r: &mut Room, x: f64, y: f64, keys: u32) -> (f64, f64) {
        drop(r, x, y, 0.0, 0.0);
        let h = r.players[0].h;
        r.players[0].keys = keys;
        r.sim.set_transform(h, x - 0.3, y + 0.8, 0.0);
        r.sim.set_velocity(h, 0.0, 0.0);
        r.step();
        let (_, _, vx, vy, _) = r.volley_snap().unwrap();
        (vx, vy)
    }
    /// a plain touch from low down goes up clear of the net's top and toward the other court; the ball falls like the
    /// players (its gravity the map's times GRAVITY)
    #[test]
    fn touch_clears_net() {
        let mut r = court(DUNES, Some("volley"));
        let c = r.volley_court();
        assert_eq!(c.g, 11.0 * super::GRAVITY);
        assert!(c.top >= 11.0 && c.top <= 13.0, "net top {}", c.top);
        let (vx, vy) = touch(&mut r, 8.5, 16.6, 0);
        let rise = vy * vy / (2.0 * c.g);
        assert!(16.6 - rise <= c.top - super::CLEAR + 0.05, "rises to {} (net top {})", 16.6 - rise, c.top);
        assert!(vx > 0.0, "toward blue: {vx}");
    }
    /// a point, then the serve hangs again after PAUSE ticks, and serves itself after SERVE_WAIT more, toward the other
    /// court (blue served: it comes down on red's side)
    #[test]
    fn quick_serve() {
        let mut s = court(DUNES, Some("volley"));
        drop(&mut s, 30.5, 15.0, 0.0, 2.0);
        until_point(&mut s, 400, (3.5, 16.5));
        assert_eq!(s.volley_ref().unwrap().serve, 2);
        let (t, _, _) = until_point(&mut s, super::PAUSE + 2, (3.5, 16.5));
        assert_eq!(t, super::PAUSE + 2);
        let d = s.volley_ref().unwrap();
        assert!(d.wait && d.pause == 0, "hung again within the pause");
        until_point(&mut s, super::SERVE_WAIT, (3.5, 16.5));
        assert!(!s.volley_ref().unwrap().wait, "served itself");
        let (_, _, vx, vy, _) = s.volley_snap().unwrap();
        assert!(vx < 0.0 && vy < 0.0, "up and toward red: {vx} {vy}");
        let (_, sc, _) = until_point(&mut s, 400, (3.5, 16.5));
        assert_eq!(sc, [1, 1], "landed on red's side (parked players never touch it)");
    }
    /// the smack: Space pressed with the touch: Up sets, Down spikes (from over the net's top), neither drives; a second
    /// smack inside SMACK_REST is a plain touch; without Space the same touch is plain (the control)
    #[test]
    fn smack() {
        let mut r = court(DUNES, Some("volley"));
        let c = r.volley_court();
        let plain = touch(&mut r, 8.5, 16.6, 0);
        for _ in 0..super::SMACK_REST {
            r.step();
        }
        r.players[0].keys = 0;
        r.step();
        let set = touch(&mut r, 8.5, 16.6, 16 | super::super::sim::KEY_UP);
        assert!((set.1 + (2.0 * c.g * super::SET_HIGH).sqrt()).abs() < 1e-9 && set.0.abs() < 2.0, "set {set:?}, plain {plain:?}");
        // (again at once: rested not, plain)
        r.players[0].keys = 0;
        r.step();
        let again = touch(&mut r, 8.5, 16.6, 16 | super::super::sim::KEY_UP);
        assert!((again.1 - set.1).abs() > 1.0, "a plain touch: {again:?}");
        for _ in 0..super::SMACK_REST {
            r.players[0].keys = 0;
            r.step();
        }
        let spike = touch(&mut r, 17.0, c.top - 1.5, 16 | super::super::sim::KEY_DOWN);
        assert_eq!(spike, (super::SPIKE_X, super::SPIKE_DOWN), "spike");
        for _ in 0..super::SMACK_REST {
            r.players[0].keys = 0;
            r.step();
        }
        let drive = touch(&mut r, 8.5, 16.6, 128);
        assert!(drive.0 == super::DRIVE_X && drive.1 < 0.0, "drive {drive:?}");
    }
    /// wall jump plays on a Volleyball court (the net is a wall to kick off), not when the map turns it off; a ball
    /// over the net is still put back on its own side
    #[test]
    fn wall_jump_on_court() {
        let r = court(DUNES, Some("volley"));
        assert!(r.wall_jump_now());
        let mut m: Value = serde_json::from_str(DUNES).unwrap();
        m["wallJump"] = json!(false);
        let off = court(&m.to_string(), Some("volley"));
        assert!(!off.wall_jump_now());
        let mut x = court(DUNES, Some("volley"));
        let h = x.players[0].h;
        x.sim.set_transform(h, 25.0, 16.5, 0.0);
        x.step();
        let p = x.sim.body(x.players[0].h);
        assert!(p.px < 20.0, "back on red's side: {}", p.px);
    }
    /// the brain is sent a variant's map as a Volleyball map; Volleyball's own map as it is
    #[test]
    fn brain_map() {
        let s = court(DUNES, None);
        assert_eq!(s.volley_brain_def()["mini"], json!("volley"));
        assert_eq!(s.volley_brain_def()["id"], json!("mini-dunes"));
        assert_eq!(s.map_def["mini"], json!("sandvolley"));
        let v = court(DUNES, Some("volley"));
        assert!(std::ptr::eq(v.volley_brain_def(), &v.map_def));
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/volley.rs"] pub(crate) mod test_set;
