//! Rally (room.ts's puck, checkGoal, kick and resetPuck; shared/kick.ts): a map whose mode is 'rally' gets a big ball
//! (physics.ts createPuck, the same body as a mars ball) on its first rally ball tile when it loads, before any other
//! dynamic body. Any part of it over an end zone tile scores for the other team: the cap event (the last ball to
//! touch it, or kick it, gets the goal when they're on the scoring team; 0 when nobody has), a goal blast that pushes
//! the balls near it, and the big ball back on its spot, still. Space beside it kicks it (kickApply: a push away from
//! you, bent toward the way you roll, capped; then a half second before the next), also a tap that came and went
//! between two ticks (kickTap, set where the inputs are played: compare.rs, net.rs). It travels in snapshots after
//! the players as PUCK_ID.
//! No bots: Node's room thinks for a Rally game's bots itself (bot.ts; the brain plays flag maps only), as for
//! Eggball's, so tb-rooms' Rally games are people only (people_only).
use super::*;

/// constants.ts PUCK_ID: the big ball's id in snapshots
pub const PUCK_ID: u8 = 250;
/// constants.ts PHYS (the constants, not the room's rules: room.ts and kick.ts read PHYS)
const PUCK_RADIUS: f64 = 0.975;
const GOAL_RADIUS: f64 = 3.0;
const GOAL_IMPULSE: f64 = 9.6;
const PHYS_MAX_SPEED: f64 = 6.25;
/// shared/kick.ts KICK
const KICK_REACH: f64 = 0.45;
const KICK_BASE: f64 = 3.2;
const KICK_PER_SPEED: f64 = 0.6;
const KICK_MAX: f64 = 11.0;
const KICK_CD: i64 = 30;
const KICK_BEND: f64 = 0.5;
/// the action key (Space)
const KEY_ACTION: u32 = 16;
/// shared/kick.ts CHARGE: Rally's charged kick (Space held): ticks before it fires, ticks for the full charge, the
/// push at full charge (times), the speed cap at full charge, ticks before a held charge is lost
const CHARGE_MIN: i32 = 12;
const CHARGE_FULL: f64 = 48.0;
const CHARGE_MUL: f64 = 2.0;
const CHARGE_MAX: f64 = 14.0;
const CHARGE_LOSE: i32 = 120;
/// kick.ts CHARGE_SPENT: a kick, or held too long, until Space is let go
const CHARGE_SPENT: i32 = -1;
/// shared/kick.ts RALLY_SMALL: Rally (small ball)'s ball (MapDef.rallyBall 'small'): radius, density, damping,
/// restitution (its friction is the big ball's)
pub const SMALL_RADIUS: f64 = 0.6;
const SMALL_DENSITY: f64 = 0.6;
const SMALL_DAMPING: f64 = 0.9;
const SMALL_RESTITUTION: f64 = 0.5;
/// kick.ts rallyBallOf: a Rally map whose ball is the small one
pub fn small_ball(map: &Value) -> bool {
    map["mode"].as_str() == Some("rally") && map["rallyBall"].as_str() == Some("small")
}

/// the big ball: its body and its spot
#[derive(Clone, Debug)]
pub struct Puck {
    pub h: i32,
    pub x: f64,
    pub y: f64,
    /// its linear damping (the facade's cache keeps it for the bands' push, belts.rs: b.getLinearDamping())
    pub damping: f64,
    /// its radius (radiusOf: the big ball's, or Rally (small ball)'s)
    pub r: f64,
    /// its mass (the facade's getMass: planck's Circle.computeMass, in doubles): a Ground Pound's shove, gravity.rs
    pub mass: f64,
}

/// the room's Rally side: the map's big ball, who touched it last, and each player's kick clocks (Player.kickAt,
/// kickTap, kickChg: they outlive a map, so they're kept by id and go when the player does)
#[derive(Default)]
pub struct Rally {
    pub puck: Option<Puck>,
    toucher: u8,
    kicks: Vec<(u8, Option<u32>, Option<u32>, i32)>,
}

impl Rally {
    fn slot(&mut self, id: u8) -> &mut (u8, Option<u32>, Option<u32>, i32) {
        let k = match self.kicks.iter().position(|k| k.0 == id) {
            Some(k) => k,
            None => {
                self.kicks.push((id, None, None, 0));
                self.kicks.len() - 1
            }
        };
        &mut self.kicks[k]
    }
    /// a player's kickAt (the bot brain's Hockey extra, hockey.rs)
    pub(crate) fn kick_at(&self, id: u8) -> Option<u32> {
        self.get(id).0
    }
    fn get(&self, id: u8) -> (Option<u32>, Option<u32>) {
        self.kicks.iter().find(|k| k.0 == id).map_or((None, None), |k| (k.1, k.2))
    }
}

/// loadMap's createPuck on a Rally map: the first rally ball tile's middle (parseMap's features, row by row), the body
/// as a mars ball's (room.rs Room::build)
pub(crate) fn create(w: i32, map: &Value, grid: &[Vec<char>], ph: &Value, shapes: &mut Vec<Value>) -> Option<Puck> {
    create_on(w, map, grid, &[], ph, shapes)
}
/// a multi-layer map's big ball (layers.rs): on the first rally ball tile of any layer, the ground's first (the
/// features' order, `features.find(type 'rally')`), its body on the ground (`ups`: the layers above's grids)
pub(crate) fn create_on(w: i32, map: &Value, grid: &[Vec<char>], ups: &[Vec<Vec<char>>], ph: &Value, shapes: &mut Vec<Value>) -> Option<Puck> {
    if map["mode"].as_str() != Some("rally") {
        return None;
    }
    let (ty, tx) = std::iter::once(grid).chain(ups.iter().map(|g| g.as_slice())).find_map(|g| g.iter().enumerate().find_map(|(y, row)| row.iter().position(|&c| c == 'Q').map(|x| (y, x))))?;
    let (x, y) = (tx as f64 + 0.5, ty as f64 + 0.5);
    let (r, density, fr, rest) = (num(ph, "puckRadius"), num(ph, "puckDensity"), num(ph, "puckFriction"), num(ph, "puckRestitution"));
    let (d, ad) = (num(ph, "puckDamping"), num(ph, "angularDamping"));
    // (Rally (small ball): createPuck's options, kick.ts rallyBallOf)
    let (r, density, rest, d) = if small_ball(map) { (SMALL_RADIUS, SMALL_DENSITY, SMALL_RESTITUTION, SMALL_DAMPING) } else { (r, density, rest, d) };
    let mass = density * std::f64::consts::PI * r * r;
    let inertia = mass * (0.5 * r * r + 0.0);
    let (h, sh) = unsafe {
        let h = crate::tb2::tb_body_create(w, 2, x as f32, y as f32, 0.0, d as f32, ad as f32, 1.0, 0);
        crate::tb2::tb_body_set_mass(h, 1.0, 0.0, 0.0, 0.0);
        crate::tb2::tb_def(density as f32, fr as f32, rest as f32, 8, 65535, 0, 18);
        let sh = crate::tb2::tb_shape_circle(h, 0.0, 0.0, r as f32);
        crate::tb2::tb_shape_set_fast(sh, 1);
        crate::tb2::tb_body_set_mass(h, mass as f32, 0.0, 0.0, inertia as f32);
        (h, sh)
    };
    shapes.push(serde_json::json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "puck", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
    Some(Puck { h, x, y, damping: d, r, mass })
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Rally: its bots from the brain, the big ball and the kick clocks on the state (puck_block); on a gravity map with
    /// the gravity block too (gravbrain.rs GRAV_MODES)
    pub(crate) fn rally_brain_ok(&self) -> bool {
        self.rally.puck.is_some()
    }
    /// rallyBrain.ts encodePuck: u8 8, f32 the big ball's x, y, vx, vy, u8 n, then per ball whose kick is still
    /// cooling down (KICK.cd, 30 ticks: Hockey's extra's rule, hockey.rs) u8 id, u16 ticks since its kick; in the
    /// players' order
    pub(crate) fn puck_block(&self, t: u32) -> Option<Vec<u8>> {
        let pk = self.rally.puck.as_ref()?;
        let b = self.sim.body(pk.h);
        let mut o = vec![8u8];
        for v in [b.px, b.py, b.vx, b.vy] {
            o.extend_from_slice(&(v as f32).to_le_bytes());
        }
        let kicks: Vec<(u8, u32)> = self.players.iter().filter_map(|p| self.rally.kick_at(p.id).filter(|&a| (t as i64) - (a as i64) < 30).map(|a| (p.id, t.saturating_sub(a)))).collect();
        o.push(kicks.len() as u8);
        for (id, d) in kicks {
            o.push(id);
            o.extend_from_slice(&(d.min(65535) as u16).to_le_bytes());
        }
        Some(o)
    }
    /// a game of a mode played people only as a custom game (peopleonly.rs; Eggball among them until the site and
    /// custom games take its bots: eggbrain.rs no_bots_here is the rule for seats and the brain)
    pub(crate) fn people_only(&self) -> bool {
        self.eggs.egg.is_some() || self.rally.puck.is_some() || self.infect.is_some() || self.trails.is_some() || self.mini.is_some() || self.race.is_some() || self.grav.is_some()
    }
    /// a fresh press of Space the inputs played between ticks (Player.kickTap): `at` the tick it counts from
    pub fn rally_tap(&mut self, id: u8, at: u32) {
        self.rally.slot(id).2 = Some(at);
    }
    /// a player left: their kick clocks go
    pub(crate) fn rally_forget(&mut self, id: u8) {
        self.rally.kicks.retain(|k| k.0 != id);
    }
    /// a map loaded (loadMap): its big ball, if any, and nobody's touch
    pub(crate) fn rally_take(&mut self, puck: Option<Puck>) {
        if let Some(p) = &puck {
            self.sim.bodies[p.h as usize].damping = p.damping;
        }
        self.rally.puck = puck;
        self.rally.toucher = 0;
    }
    /// the press chain's last branch: Space (held from a fresh press, or a tap within 2 ticks) with no Space powerup,
    /// out of the countdown, on a map that kicks
    pub(crate) fn rally_kick_wanted(&self, i: usize, keys: u32, act: u32) -> bool {
        let p = &self.players[i];
        if (self.rally.puck.is_none() && self.hockey_puck().is_none()) || act != 0 || p.action || self.phase == PHASE_COUNTDOWN {
            return false;
        }
        let tap = self.rally.get(p.id).1.map_or(false, |at| self.tick as i64 - at as i64 <= 2);
        keys & KEY_ACTION != 0 || tap
    }
    /// kick.ts chargeStep on a Rally map (Player.kickChg), before the press chain: Space held from a press (Player.action:
    /// held last tick) counts up while the ball could kick (`ok`); a tick it couldn't spends it; spent stays spent until
    /// Space is let go
    pub(crate) fn rally_charge_step(&mut self, i: usize, keys: u32, ok: bool) {
        if self.rally.puck.is_none() {
            return;
        }
        let (id, held) = (self.players[i].id, self.players[i].action);
        let k = self.rally.slot(id);
        k.3 = if keys & KEY_ACTION == 0 {
            0
        } else if !ok {
            CHARGE_SPENT
        } else if !held {
            0
        } else if k.3 < 0 {
            k.3
        } else if k.3 + 1 > CHARGE_LOSE {
            CHARGE_SPENT
        } else {
            k.3 + 1
        };
    }
    /// the press chain's branch after the tap: Rally, Space held long enough for a charged kick (its ticks)
    pub(crate) fn rally_charged(&self, i: usize) -> Option<i32> {
        if self.rally.puck.is_none() {
            return None;
        }
        let id = self.players[i].id;
        self.rally.kicks.iter().find(|k| k.0 == id).map(|k| k.3).filter(|&c| c >= CHARGE_MIN)
    }
    /// Room.kick with kick.ts kickApply: Rally's big ball or the mode's (Hockey's puck, hockey.rs); not while the mode
    /// holds the ball still; in reach, off cooldown, the big ball's new velocity; the kicker touched it last. `chg`: the
    /// charged kick's ticks (0 a tap)
    pub(crate) fn rally_kick(&mut self, i: usize, chg: i32) {
        let Some(ph) = self.rally.puck.as_ref().map(|p| p.h).or_else(|| self.hockey_puck()) else { return };
        let (id, h) = (self.players[i].id, self.players[i].h);
        if h < 0 || !self.players[i].alive || self.mini_hold(i) {
            return;
        }
        let t = self.tick;
        if let Some(at) = self.rally.get(id).0 {
            if (t as i64) - (at as i64) < KICK_CD {
                return;
            }
        }
        let ball_r = self.radius_of(i);
        // (kickApply's bigR: radiusOf(ball), Rally's own ball's or Hockey's puck, the big ball's size)
        let big_r = self.rally.puck.as_ref().map_or(PUCK_RADIUS, |p| p.r);
        let (me, ball) = (self.sim.body(h), self.sim.body(ph));
        let (ax, ay, vx, vy) = (me.px, me.py, me.vx, me.vy);
        let (bx, by, bvx, bvy) = (ball.px, ball.py, ball.vx, ball.vy);
        // (kickInReach)
        if !(js_hypot(bx - ax, by - ay) - ball_r - big_r <= KICK_REACH) {
            return;
        }
        let d = js_hypot(bx - ax, by - ay);
        let d = if d == 0.0 || d.is_nan() { 1.0 } else { d };
        let (mut ux, mut uy) = ((bx - ax) / d, (by - ay) / d);
        let (hx, hy) = (ax + ux * ball_r, ay + uy * ball_r);
        let sp = js_hypot(vx, vy);
        // (rolling into it: the kick bends toward the way you roll)
        let into = if sp > 0.5 { (vx * ux + vy * uy) / sp } else { 0.0 };
        if into > 0.0 {
            let (kx, ky) = (ux + (vx / sp) * KICK_BEND, uy + (vy / sp) * KICK_BEND);
            let kl = js_hypot(kx, ky);
            let kl = if kl == 0.0 || kl.is_nan() { 1.0 } else { kl };
            ux = kx / kl;
            uy = ky / kl;
        }
        let mut push = KICK_BASE + KICK_PER_SPEED * js_max0(vx * ux + vy * uy);
        let mut max = KICK_MAX;
        // (charged: a harder push and a higher cap, by how full, kick.ts chargeFrac; a tap's numbers untouched)
        if chg > 0 {
            let f = (chg as f64 / CHARGE_FULL).min(1.0);
            push *= 1.0 + (CHARGE_MUL - 1.0) * f;
            max += (CHARGE_MAX - KICK_MAX) * f;
        }
        let (mut nx, mut ny) = (bvx + ux * push, bvy + uy * push);
        let ns = js_hypot(nx, ny);
        if ns > max {
            nx *= max / ns;
            ny *= max / ns;
        }
        self.sim.set_velocity(ph, nx, ny);
        let s = (push / (KICK_BASE + KICK_PER_SPEED * PHYS_MAX_SPEED)).min(1.0);
        let rally = self.rally.puck.is_some();
        let k = self.rally.slot(id);
        k.1 = Some(t);
        k.2 = None;
        // (Rally: a kick spends the charge until Space is let go)
        if rally {
            k.3 = CHARGE_SPENT;
        }
        if self.rally.puck.is_some() {
            self.rally.toucher = id;
        }
        self.hockey_kicked(id);
        self.events.push(Event::Kick { id, x: hx, y: hy, bx, by, s });
    }
    /// the createWorld begin-contact listener: the last ball to begin touching the big ball in the step, last wins
    pub(crate) fn rally_touches(&mut self) {
        let Some(pk) = self.rally.puck.as_ref() else { return };
        for t in &self.sim.touches {
            let Touch::Begin(sa, sb) = *t;
            let (a, b) = (self.sim.shapes[sa as usize].as_ref().unwrap(), self.sim.shapes[sb as usize].as_ref().unwrap());
            if a.body == pk.h && b.kind == Kind::Ball {
                self.rally.toucher = b.ball_id;
            }
            if b.body == pk.h && a.kind == Kind::Ball {
                self.rally.toucher = a.ball_id;
            }
        }
    }
    /// Room.checkGoal: any part of the big ball over an end zone tile scores for the other team
    pub(crate) fn rally_goal(&mut self) {
        let Some(pk) = self.rally.puck.clone() else { return };
        let (x, y) = (self.sim.body(pk.h).px, self.sim.body(pk.h).py);
        // (radiusOf(this.puck): Rally (small ball)'s is smaller)
        let r = pk.r;
        let mut zone: Option<u8> = None;
        'find: for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.h as i64 {
                    continue;
                }
                // (circleTouchesCell)
                let (nx, ny) = ((cx as f64).max(x.min(cx as f64 + 1.0)), (cy as f64).max(y.min(cy as f64 + 1.0)));
                if !((x - nx) * (x - nx) + (y - ny) * (y - ny) < r * r) {
                    continue;
                }
                if let Some(&fi) = self.by_cell[(cy * self.w as i64 + cx) as usize].iter().find(|&&fi| self.feats[fi].kind == FeatKind::Endzone) {
                    zone = Some(self.feats[fi].team as u8);
                    break 'find;
                }
            }
        }
        let Some(zt) = zone else { return };
        let team = match zt { 1 => 2, 2 => 1, _ => 0 };
        let scorer = self.idx(self.rally.toucher);
        self.events.push(Event::Cap { id: scorer.map_or(0, |k| self.players[k].id), team });
        // (the goal blast on the ground, the big ball's floor: Room.explode's floor 0, layers.rs)
        self.blast_on(0);
        self.explode(x, y, GOAL_RADIUS, GOAL_IMPULSE);
        self.blast_on(-1);
        self.rally_reset();
        // (counting: a game being played)
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) {
            return;
        }
        if let Some(k) = scorer.filter(|&k| self.players[k].team == team) {
            self.players[k].ext.stats.captures += 1;
            let id = self.players[k].id;
            self.rec_cap(id);
        }
        // (Room.addPoint: the cap limit, the mercy lead or overtime's next goal ends it)
        if (team == 1 || team == 2) && self.hold_win() == 0 {
            let ti = (team - 1) as usize;
            self.st_scored(team, 1);
            self.score[ti] += 1;
            self.rec_point(ti);
            let lead = (self.score[0] as i64 - self.score[1] as i64).unsigned_abs() as u32;
            if self.phase == PHASE_OVERTIME || (self.cap_limit > 0 && self.score[ti] >= self.cap_limit) || (self.mercy > 0 && lead >= self.mercy) {
                self.end_game();
            }
        }
    }
    /// resetPuck: the big ball back on its spot, still, nobody's touch
    pub(crate) fn rally_reset(&mut self) {
        let Some(pk) = self.rally.puck.clone() else { return };
        self.sim.set_transform(pk.h, pk.x, pk.y, 0.0);
        self.sim.set_velocity(pk.h, 0.0, 0.0);
        self.sim.set_angular_velocity(pk.h, 0.0);
        self.rally.toucher = 0;
    }
    /// heldTick: the big ball stopped with every other dynamic body (the oldest of them: last in the body list)
    pub(crate) fn rally_still(&mut self) {
        if let Some(pk) = self.rally.puck.clone() {
            self.sim.set_velocity(pk.h, 0.0, 0.0);
            self.sim.set_angular_velocity(pk.h, 0.0);
        }
    }
    /// the snapshot's big ball record: (x, y, vx, vy, w)
    pub(crate) fn rally_snap(&self) -> Option<(f64, f64, f64, f64, f64)> {
        let pk = self.rally.puck.as_ref()?;
        let b = self.sim.body(pk.h);
        Some((b.px, b.py, b.vx, b.vy, b.w))
    }
}

/// Math.max(0, v) (NaN stays NaN)
fn js_max0(v: f64) -> f64 {
    if v.is_nan() { v } else if v > 0.0 { v } else { 0.0 }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn max0_as_math_max() {
        assert_eq!(js_max0(-1.0), 0.0);
        assert_eq!(js_max0(2.5), 2.5);
        assert!(js_max0(f64::NAN).is_nan());
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/rally.rs"] pub(crate) mod test_set;
