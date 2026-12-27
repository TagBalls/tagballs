//! Party mini-games, part 5 (mini.rs is the frame): Hockey (groupD.ts Hockey on TeamMini, Ice Rink). The puck is the
//! rally ball's body with HOCKEY_PUCK's weight and damping (physics.ts createPuck), made in the mode's constructor (after
//! the world, the mars balls and the egg: loadMap's makeMode), and kicked with Rally's kick (rally.rs: Space beside it,
//! the mode's kickBody; the kicker is its last touch). Any part of it over a goal tile (an end zone) scores for the other
//! team (the points hook: no mercy or cap limit), the scorer gets the cap and a point when they're on that team; then
//! the puck goes back to its spot and everyone lines up, held still LINE_UP ticks (data.hold). It waits on its spot
//! through the countdown. Most goals at the buzzer wins (TeamMini: rank and winner by the room's score). It travels in
//! snapshots after the egg as PUCK_ID (the mode's snaps).
//! No bots: Node's room thinks for Hockey's bots itself (the game's botTarget, botKick.ts), so it's people only here.
use super::mini::Game;
use super::*;
use serde_json::json;

/// groupD.ts LINE_UP: round(1.5 * TICK_RATE)
const LINE_UP: u32 = 90;
/// constants.ts PHYS.puckRadius (the goal test and the kick read PHYS)
const PUCK_RADIUS: f64 = 0.975;
/// shared/minis/groupD.ts HOCKEY_PUCK
const HOCKEY_DENSITY: f64 = 0.55;
pub(crate) const HOCKEY_DAMPING: f64 = 0.3;

/// Hockey's own state: the puck's body and spot, its last touch, the line-up hold and when the HUD line goes
#[derive(Clone, Debug)]
pub struct Hockey {
    pub(crate) h: i32,
    x: f64,
    y: f64,
    toucher: u8,
    pub(crate) hold_until: u32,
    hud_until: u32,
    /// (the bot brain) the puck as the last afterStep left it (groupD.ts Hockey.seen: x, y, vx, vy)
    seen: (f64, f64, f64, f64),
}
impl Default for Hockey {
    fn default() -> Self {
        Hockey { h: -1, x: 0.0, y: 0.0, toucher: 0, hold_until: 0, hud_until: 0, seen: (0.0, 0.0, 0.0, 0.0) }
    }
}

/// the constructor's createPuck on a Hockey map: the first puck spot (Mode pieces), else the map's middle; the body as
/// rally.rs makes Rally's, with HOCKEY_PUCK's density and damping. (h, x, y)
pub(crate) fn create(w: i32, map: &Value, gw: usize, gh: usize, ph: &Value, shapes: &mut Vec<Value>) -> Option<(i32, f64, f64)> {
    if map["mode"].as_str() != Some("mini") || map["mini"].as_str() != Some("hockey") {
        return None;
    }
    let mark = map["marks"].as_array().and_then(|a| a.iter().find(|m| m["k"].as_str() == Some("puck")).map(|m| (m["x"].as_f64().unwrap_or(f64::NAN), m["y"].as_f64().unwrap_or(f64::NAN))));
    let (x, y) = mark.unwrap_or((gw as f64 / 2.0, gh as f64 / 2.0));
    let (r, fr, rest, ad) = (num(ph, "puckRadius"), num(ph, "puckFriction"), num(ph, "puckRestitution"), num(ph, "angularDamping"));
    let (density, d) = (HOCKEY_DENSITY, HOCKEY_DAMPING);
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
    shapes.push(json!({ "h": sh, "body": h, "type": "dynamic", "bullet": false, "kind": "puck", "id": null, "friction": fr, "restitution": rest, "sensor": false, "fast": true, "round": true, "shape": "circle", "radius": r, "edge": null }));
    Some((h, x, y))
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn hockey(&self) -> Option<&Hockey> {
        match &self.mini.as_ref()?.game {
            Game::Hockey(d) => Some(d),
            _ => None,
        }
    }
    fn hockey_mut(&mut self) -> &mut Hockey {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Hockey(d) => d,
            _ => unreachable!(),
        }
    }
    /// the built room takes the puck made with its world
    pub(crate) fn hockey_take(&mut self, puck: Option<(i32, f64, f64)>) {
        let Some((h, x, y)) = puck else { return };
        if self.hockey().is_some() {
            let d = self.hockey_mut();
            d.h = h;
            d.x = x;
            d.y = y;
        }
    }
    /// kickBody(): the puck, for Rally's kick (rally.rs)
    pub(crate) fn hockey_puck(&self) -> Option<i32> {
        self.hockey().map(|d| d.h).filter(|&h| h >= 0)
    }
    /// kicked(p): the kicker is the puck's last touch
    pub(crate) fn hockey_kicked(&mut self, id: u8) {
        if self.hockey().is_some() {
            self.hockey_mut().toucher = id;
        }
    }
    /// the constructor's begin-contact listener: the last ball to begin touching the puck in the step
    pub(crate) fn hockey_touches(&mut self) {
        let Some(ph) = self.hockey_puck() else { return };
        let mut who = None;
        for t in &self.sim.touches {
            let Touch::Begin(sa, sb) = *t;
            let (a, b) = (self.sim.shapes[sa as usize].as_ref().unwrap(), self.sim.shapes[sb as usize].as_ref().unwrap());
            if a.body == ph && b.kind == Kind::Ball && b.ball_id != 0 {
                who = Some(b.ball_id);
            }
            if b.body == ph && a.kind == Kind::Ball && a.ball_id != 0 {
                who = Some(a.ball_id);
            }
        }
        if let Some(id) = who {
            self.hockey_mut().toucher = id;
        }
    }
    /// place(): the puck on its spot, still, nobody's touch
    pub(crate) fn hockey_place(&mut self) {
        let Some(d) = self.hockey().cloned() else { return };
        if d.h >= 0 {
            self.sim.set_transform(d.h, d.x, d.y, 0.0);
            self.sim.set_velocity(d.h, 0.0, 0.0);
            self.sim.set_angular_velocity(d.h, 0.0);
        }
        self.hockey_mut().toucher = 0;
    }
    /// setup(): the puck on its spot, no hold, an empty HUD
    pub(crate) fn hockey_setup(&mut self) {
        self.hockey_place();
        self.hockey_mut().hold_until = 0;
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "hold": 0 }));
        m.hud.clear();
    }
    /// heldTick: the puck stopped with every other dynamic body (made after the egg and the mars balls, before any ball)
    pub(crate) fn hockey_still(&mut self) {
        // (and Volleyball's ball, volley.rs: whichever the mode made)
        let vb = match self.mini.as_ref().map(|m| &m.game) {
            Some(Game::Volley(v)) => Some(v.h),
            _ => None,
        };
        if let Some(h) = self.hockey_puck().or(vb) {
            self.sim.set_velocity(h, 0.0, 0.0);
            self.sim.set_angular_velocity(h, 0.0);
        }
    }
    /// (the bot brain, brainx.rs) groupD.ts Hockey.see at the end of afterStep: the puck as it left it
    pub(crate) fn hockey_see(&mut self) {
        let Some((x, y, vx, vy, _)) = self.hockey_snap() else { return };
        if let Some(Game::Hockey(hk)) = self.mini.as_mut().map(|m| &mut m.game) {
            hk.seen = (x, y, vx, vy);
        }
    }
    /// (the bot brain, brainx.rs) Hockey.botExtra: who kicked within KICK.cd (the room's order) and the puck as seen,
    /// {"k":[[id, kickAt], ...],"p":[x, y, vx, vy]}
    pub(crate) fn hockey_brain_x(&self) -> String {
        let Some(Game::Hockey(hk)) = self.mini.as_ref().map(|m| &m.game) else { return "null".into() };
        let t = self.tick as i64;
        let k: Vec<String> = self.players.iter().filter_map(|p| self.rally.kick_at(p.id).filter(|&a| t - (a as i64) < 30).map(|a| format!("[{},{}]", p.id, a))).collect();
        let (x, y, vx, vy) = hk.seen;
        format!("{{\"k\":[{}],\"p\":[{},{},{},{}]}}", k.join(","), js_num(x), js_num(y), js_num(vx), js_num(vy))
    }
    /// snaps(): the puck's record (x, y, vx, vy, w)
    pub(crate) fn hockey_snap(&self) -> Option<(f64, f64, f64, f64, f64)> {
        let h = self.hockey_puck()?;
        let b = self.sim.body(h);
        Some((b.px, b.py, b.vx, b.vy, b.w))
    }
    /// step(): the HUD line's end, the hold, then a goal
    pub(crate) fn hockey_step(&mut self) {
        let t = self.tick;
        let d = self.hockey().cloned().unwrap();
        if !self.mini.as_ref().unwrap().hud.is_empty() && t >= d.hud_until {
            self.mini.as_mut().unwrap().hud.clear();
        }
        if t < d.hold_until {
            self.hockey_place();
            return;
        }
        if d.h < 0 {
            return;
        }
        let (x, y) = (self.sim.body(d.h).px, self.sim.body(d.h).py);
        let r = PUCK_RADIUS;
        let mut zone = 0u8;
        'find: for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
            for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
                if cx < 0 || cy < 0 || cx >= self.w as i64 || cy >= self.h as i64 {
                    continue;
                }
                let (nx, ny) = ((cx as f64).max(x.min(cx as f64 + 1.0)), (cy as f64).max(y.min(cy as f64 + 1.0)));
                if (x - nx) * (x - nx) + (y - ny) * (y - ny) >= r * r {
                    continue;
                }
                if let Some(&fi) = self.by_cell[(cy * self.w as i64 + cx) as usize].iter().find(|&&fi| self.feats[fi].kind == FeatKind::Endzone) {
                    zone = self.feats[fi].team as u8;
                    if zone != 0 {
                        break 'find;
                    }
                }
            }
        }
        if zone == 0 {
            return;
        }
        let team = match zone { 1 => 2, 2 => 1, z => z };
        let by = if d.toucher != 0 { self.idx(d.toucher) } else { None };
        let scorer = by.filter(|&k| self.players[k].team == team);
        if let Some(k) = scorer {
            let id = self.players[k].id;
            self.mini_add(id, 1);
            self.players[k].ext.stats.captures += 1;
        }
        // (hooks.points: the stats tracker, the score; no mercy or cap limit)
        self.st_scored(team, 1);
        if team == 1 || team == 2 {
            self.score[(team - 1) as usize] += 1;
        }
        self.events.push(Event::Cap { id: by.map_or(0, |k| self.players[k].id), team });
        let who = match scorer {
            Some(k) => self.players[k].name.clone(),
            None => (if team == 1 { "Red" } else { "Blue" }).to_string(),
        };
        self.system(&format!("{who} scores."), None);
        self.hockey_place();
        // (lineUp: everyone back on a spawn, held still a moment)
        for k in self.mini_playing() {
            self.mode_respawn(k);
        }
        let hold = self.tick + LINE_UP;
        let hud_until = self.tick + 3 * 60;
        let hk = self.hockey_mut();
        hk.hold_until = hold;
        hk.hud_until = hud_until;
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "hold": hold }));
        m.hud = format!("{who} scores");
    }
    /// TeamMini.rank(): the room's score, best team first, both together on a tie
    pub(crate) fn hockey_rank(&self) -> Vec<Vec<u8>> {
        let all = self.mini_playing();
        let [r, b] = self.score;
        if r == b {
            return if all.is_empty() { vec![] } else { vec![all.iter().map(|&k| self.players[k].id).collect()] };
        }
        let w = if r > b { 1 } else { 2 };
        [all.iter().filter(|&&k| self.players[k].team == w).map(|&k| self.players[k].id).collect::<Vec<u8>>(), all.iter().filter(|&&k| self.players[k].team != w).map(|&k| self.players[k].id).collect()].into_iter().filter(|g| !g.is_empty()).collect()
    }
    /// TeamMini.winner(): by the room's score
    pub(crate) fn hockey_winner(&self) -> u8 {
        let [r, b] = self.score;
        if r > b { 1 } else if b > r { 2 } else { 0 }
    }
}
