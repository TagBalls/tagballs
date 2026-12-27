//! Party mini-games, part 6 (mini.rs is the frame): Dodgeball (groupE.ts Dodgeball, Gym; the balls' flight is
//! shared/minis/dodge.ts). An elimination team game: five balls lie on the map's ball spots (else down the middle);
//! the nearest ball rolling over a free one (settled 0.25 s) picks it up; the 'throw' message (on its input tick, as
//! Eggball's: egg.rs acks) sends it flying in a straight line from just clear of the thrower, slowing, out to the first
//! wall the world's ray meets (worked out once at the throw) or till it's too slow; on the way it hits the nearest enemy
//! not shielded (a life gone and a 1.5 s shield; the third pops them, a tag, out for the round). The balls ride the
//! state's data only, never the snapshot. The score is who's still in; at the clock, more in then more lives wins.
//! No bots: Node's room throws for Dodgeball's bots itself (the game's botThrows and botTarget), so it's people only.
use super::mini::Game;
use super::*;
use serde_json::json;

/// shared/minis/dodge.ts DODGE
const COUNT: usize = 5;
const RADIUS: f64 = 0.24;
const SPEED: f64 = 17.0;
const DAMPING: f64 = 0.7;
const OFFSET: f64 = 0.475 + 0.24 + 0.05;
const GRAB: f64 = 0.475 + 0.24;
const HIT: f64 = 0.475 + 0.24;
const SETTLE: u32 = 15;
pub(crate) const LIVES: u32 = 3;
const SHIELD: u32 = 90;
/// FLIGHT_TICKS: ceil(log(stopSpeed / speed) / log(f)) (cargo test flight_ticks)
const FLIGHT_TICKS: u32 = 125;

/// constants.ts DT
fn dt() -> f64 {
    1.0 / 60.0
}
/// the per-step drag
fn drag() -> f64 {
    1.0 / (1.0 + dt() * DAMPING)
}
/// Math.pow(f, n) for n 0 to FLIGHT_TICKS as V8 works it out (its own fdlibm pow: the platform's pow is a last bit off
/// for about one n in nine), as f64 bits (cargo test flight_pow; from node: Math.pow(1 / (1 + 0.7 / 60), n))
const FLIGHT_POW: [u64; FLIGHT_TICKS as usize + 1] = [
    0x3ff0000000000000, 0x3fefa187616c6388, 0x3fef4425a94312ac, 0x3feee7d7a023ef08, 0x3fee8c9a182da427, 0x3fee3269ece19f4f,
    0x3fedd944030859fd, 0x3fed81254895f643, 0x3fed2a0ab48f2bf0, 0x3fecd3f146ee85af, 0x3fec7ed60889ed28, 0x3fec2ab60af88533,
    0x3febd78e6878d144, 0x3feb855c43d7291b, 0x3feb341cc85477eb, 0x3feae3cd298d4608, 0x3fea946aa3610c4a, 0x3fea45f279d9d042,
    0x3fe9f861f914087a, 0x3fe9abb67526c7da, 0x3fe95fed4a0c2f68, 0x3fe91503db8a2594, 0x3fe8caf7951b5246, 0x3fe881c5e9d85ed2,
    0x3fe8396c54617924, 0x3fe7f1e856c81946, 0x3fe7ab377a790888, 0x3fe765575026a98a, 0x3fe720456fb3805c, 0x3fe6dbff781cfa08,
    0x3fe698830f6672b8, 0x3fe655cde28479d4, 0x3fe613dda548534f, 0x3fe5d2b0124bb575, 0x3fe59242eadcc28c, 0x3fe55293f6ea3d90,
    0x3fe513a104eff960, 0x3fe4d567e9e381ac, 0x3fe497e68120fd03, 0x3fe45b1aac584746, 0x3fe41f02537a43ec, 0x3fe3e39b64a66768,
    0x3fe3a8e3d4187716, 0x3fe36ed99c167efd, 0x3fe3357abcdefce4, 0x3fe2fcc53c973ffc, 0x3fe2c4b72739fc9c, 0x3fe28d4e8e86136c,
    0x3fe2568989ed8b66, 0x3fe220663684be16, 0x3fe1eae2b6f1b591, 0x3fe1b5fd335bbb7c, 0x3fe181b3d95b18a3, 0x3fe14e04dbe90488,
    0x3fe11aee734fc45f, 0x3fe0e86edd1af8ef, 0x3fe0b6845c081ac1, 0x3fe0852d37f72425, 0x3fe05467bddb6879, 0x3fe024323fac9831,
    0x3fdfe91628afe239, 0x3fdf8ae12f6334ce, 0x3fdf2dc254cc579f, 0x3fded1b663d8bf34, 0x3fde76ba30eddd79, 0x3fde1cca99cd2d94,
    0x3fddc3e485789246, 0x3fdd6c04e41705d4, 0x3fdd1528aed99aa3, 0x3fdcbf4ce7e0cb77, 0x3fdc6a6e9a221a83, 0x3fdc168ad94dfe5f,
    0x3fdbc39ec1b61bea, 0x3fdb71a77833cc4d, 0x3fdb20a22a0eee37, 0x3fdad08c0ce50166, 0x3fda81625e908bb6, 0x3fda33226510c6d5,
    0x3fd9e5c96e7195ba, 0x3fd99954d0b3c120, 0x3fd94dc1e9b57a27, 0x3fd9030e1f1b2249, 0x3fd8b936de3857df, 0x3fd870399bf94669,
    0x3fd82813d4cc39ca, 0x3fd7e0c30c8b73be, 0x3fd79a44ce6742c0, 0x3fd75496acd05999, 0x3fd70fb6416266e8, 0x3fd6cba12cceebd5,
    0x3fd6885516c85148, 0x3fd645cfaded3ad6, 0x3fd6040ea7b416bb, 0x3fd5c30fc056ea2f, 0x3fd582d0babf595a, 0x3fd5434f6072ea40,
    0x3fd50489817f81e8, 0x3fd4c67cf4681b30, 0x3fd489279611b67f, 0x3fd44c8749b081c8, 0x3fd41099f8b5382b, 0x3fd3d55d92bab893,
    0x3fd39ad00d73d2b3, 0x3fd360ef649949bc, 0x3fd327b999d80c27, 0x3fd2ef2cb4bfa00b, 0x3fd2b746c2b0c350, 0x3fd28005d6cc3f29,
    0x3fd2496809e1ee4d, 0x3fd2136b7a5ff540, 0x3fd1de0e4c422c34, 0x3fd1a94ea901b9d2, 0x3fd1752abf84de7a, 0x3fd141a0c40eef50,
    0x3fd10eaef0308096, 0x3fd0dc5382b7bec9, 0x3fd0aa8cbfa0f5f1, 0x3fd07958f007469c, 0x3fd048b662158802, 0x3fd018a368f756c9,
    0x3fcfd23cb9949fc1, 0x3fcf744b351eee0b, 0x3fcf176f0839909f, 0x3fcebba5001de8c9, 0x3fce60e9f3768d89, 0x3fce073ac2436b6d,
];
/// flight(n).d: how far a throw has gone n ticks in (n at most FLIGHT_TICKS: dodgeAt's min)
pub fn flight_d(n: u32) -> f64 {
    if n == 0 {
        return 0.0;
    }
    let f = drag();
    let p = f64::from_bits(FLIGHT_POW[n.min(FLIGHT_TICKS) as usize]);
    dt() * SPEED * f * (1.0 - p) / (1.0 - f)
}

/// a ball: s 0 free (at x, y since tick `at`), 1 held by h, 2 flying (thrown by t of team at tick `at` from x, y along
/// dx, dy, at most max tiles)
#[derive(Clone, Debug, Default)]
pub struct Ball {
    pub(crate) s: u8,
    x: f64,
    y: f64,
    pub(crate) h: Option<u8>,
    pub(crate) t: Option<u8>,
    pub(crate) team: Option<u8>,
    at: u32,
    pub(crate) dx: Option<f64>,
    pub(crate) dy: Option<f64>,
    max: Option<f64>,
}
impl Ball {
    fn json(&self) -> Value {
        let mut v = json!({ "s": self.s, "x": jn(self.x), "y": jn(self.y), "at": self.at });
        if let Some(h) = self.h {
            v["h"] = json!(h);
        }
        if let Some(t) = self.t {
            v["t"] = json!(t);
        }
        if let Some(t) = self.team {
            v["team"] = json!(t);
        }
        if let Some(d) = self.dx {
            v["dx"] = jn(d);
        }
        if let Some(d) = self.dy {
            v["dy"] = jn(d);
        }
        if let Some(m) = self.max {
            v["max"] = jn(m);
        }
        v
    }
    /// dodgeAt: where it is on tick `tick`, and whether it has come to rest
    pub(crate) fn at_tick(&self, tick: u32) -> (f64, f64, bool) {
        if self.s != 2 {
            return (self.x, self.y, self.s == 0);
        }
        let n = tick.saturating_sub(self.at);
        let d = flight_d(n.min(FLIGHT_TICKS));
        let lim = self.max.unwrap_or(f64::INFINITY);
        let go = d.min(lim);
        (self.x + self.dx.unwrap_or(0.0) * go, self.y + self.dy.unwrap_or(0.0) * go, n >= FLIGHT_TICKS || d >= lim)
    }
}

fn jn(v: f64) -> Value {
    super::statemsg::jn(v)
}

/// JavaScript's Number(v) for a message field (undefined NaN, null 0, a boolean 0 or 1, a string as Number reads it, an
/// array as its join, an object NaN)
fn js_number(v: Option<&Value>) -> f64 {
    match v {
        None => f64::NAN,
        Some(Value::Null) => 0.0,
        Some(Value::Bool(b)) => *b as u8 as f64,
        Some(Value::Number(n)) => n.as_f64().unwrap_or(f64::NAN),
        Some(Value::String(s)) => super::chat::js_number(s),
        Some(Value::Array(a)) => match a.len() {
            0 => 0.0,
            // (String([x]) is String(x), null as '', then Number of that)
            1 => match &a[0] {
                Value::Null => 0.0,
                Value::Bool(_) | Value::Object(_) => f64::NAN,
                x => js_number(Some(x)),
            },
            _ => f64::NAN,
        },
        Some(Value::Object(_)) => f64::NAN,
    }
}

/// Dodgeball's own state: the balls, the throws asked for (in the Map's order), lives left and shields by player id
#[derive(Clone, Debug, Default)]
pub struct Dodge {
    pub(crate) balls: Vec<Ball>,
    wants: Vec<(u8, (f64, f64), crate::ticknum::Num)>,
    pub(crate) hp: Vec<(u8, u32)>,
    pub(crate) safe: Vec<(u8, u32)>,
    /// (the bot brain) the throws its keys came with (groupE.ts brainThrows: id and the unit way), thrown on the next
    /// beforeStep while the bots play on the brain's keys
    brain_throws: Vec<(u8, (f64, f64))>,
}

/// dodgeReach's rayCast callback: wall fixtures only (sensors passed through), clipping at each; the nearest fraction
struct DodgeRay {
    sim: *const Sim,
    best: f64,
}
impl crate::tb2::Hooks for DodgeRay {
    fn presolve(&mut self, _w: i32, _a: i32, _b: i32) -> i32 {
        crate::tb2::PS_ENABLE
    }
    fn precont(&mut self, _w: i32, _a: i32, _b: i32, _px: f32, _py: f32, _nx: f32, _ny: f32) -> bool {
        true
    }
    fn ray(&mut self, s: i32, _px: f32, _py: f32, _nx: f32, _ny: f32, fr: f32) -> f32 {
        let sim = unsafe { &*self.sim };
        // (a fixture in air.ts's CAT_WALL: the walls, one-way walls, loops, rails, kickers and a Sitter's box too, sim.rs
        // cat_wall; rust-minimaps: a throw on a user's map went through a one-way wall)
        let wall = sim.cat_wall(s);
        if !wall {
            return -1.0;
        }
        self.best = self.best.min(fr as f64 * 60.0);
        fr
    }
    fn query(&mut self, _s: i32) -> bool {
        true
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn dodge(&self) -> &Dodge {
        match &self.mini.as_ref().unwrap().game {
            Game::Dodge(d) => d,
            _ => unreachable!(),
        }
    }
    fn dodge_mut(&mut self) -> &mut Dodge {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Dodge(d) => d,
            _ => unreachable!(),
        }
    }
    fn dodge_lives(&self, id: u8) -> u32 {
        super::mini::get(&self.dodge().hp, id).unwrap_or(LIVES)
    }
    fn dodge_shielded(&self, id: u8) -> bool {
        super::mini::get(&self.dodge().safe, id).unwrap_or(0) > self.tick
    }
    fn dodge_held(&self, id: u8) -> Option<usize> {
        self.dodge().balls.iter().position(|b| b.s == 1 && b.h == Some(id))
    }
    /// dodgeReach: how far a throw from (x, y) along (dx, dy) goes before it touches a wall, the ball's radius off it
    fn dodge_reach(&mut self, x: f64, y: f64, dx: f64, dy: f64) -> f64 {
        let len = 60.0;
        let (x1, y1) = (x + dx * len, y + dy * len);
        let mut ray = DodgeRay { sim: &self.sim, best: len };
        let me: *mut DodgeRay = &mut ray;
        crate::tb2::set_hooks(me as *mut dyn crate::tb2::Hooks);
        unsafe { crate::tb2::tb_world_raycast(self.sim.w, x as f32, y as f32, (x1 - x) as f32, (y1 - y) as f32, -1, -1) };
        let reach = unsafe { std::ptr::read_volatile(&(*me).best) };
        // (the room's physics hooks back)
        let sim: *mut Sim = &mut self.sim;
        crate::tb2::set_hooks(sim as *mut dyn crate::tb2::Hooks);
        crate::tb2::rethrow();
        (reach - RADIUS - 0.02).max(0.0)
    }
    /// spots(): the ball spots (Mode pieces), else open tiles nearest points down the middle
    fn dodge_spots(&self) -> Vec<(f64, f64)> {
        let placed = self.mini_marks("ball");
        if !placed.is_empty() {
            return placed;
        }
        let open = self.mini_open_floor();
        let mut out: Vec<(f64, f64)> = vec![];
        for i in 0..COUNT {
            let t = (self.w as f64 / 2.0, (self.h as f64 * (i + 1) as f64) / (COUNT + 1) as f64);
            let mut best = open.first().copied().unwrap_or(t);
            let mut bd = f64::INFINITY;
            for &o in &open {
                let d = js_hypot(o.0 - t.0, o.1 - t.1);
                if d < bd && !out.iter().any(|q| q.0 == o.0 && q.1 == o.1) {
                    bd = d;
                    best = o;
                }
            }
            out.push(best);
        }
        out
    }
    /// setup(): the balls on their spots, no throws, everyone's lives
    pub(crate) fn dodge_setup(&mut self) {
        let balls = self.dodge_spots().into_iter().map(|(x, y)| Ball { x, y, ..Default::default() }).collect();
        *self.dodge_mut() = Dodge { balls, ..Default::default() };
        self.dodge_sync();
    }
    /// sync(): the data (the balls, lives, shields still on) and the count
    fn dodge_sync(&mut self) {
        let t = self.tick;
        let d = self.dodge();
        let mut data = json!({ "balls": d.balls.iter().map(|b| b.json()).collect::<Vec<Value>>() });
        if !d.hp.is_empty() {
            data["hp"] = Value::Object(d.hp.iter().map(|(id, n)| (id.to_string(), json!(n))).collect());
        }
        let safe: serde_json::Map<String, Value> = d.safe.iter().filter(|s| s.1 > t).map(|(id, n)| (id.to_string(), json!(n))).collect();
        if !safe.is_empty() {
            data["safe"] = Value::Object(safe);
        }
        self.mini.as_mut().unwrap().data = Some(data);
        self.dodge_count();
    }
    /// count(): the score (players still in, a side), the HUD, each holder's own line
    pub(crate) fn dodge_count(&mut self) {
        let all = self.mini_playing();
        let n = |t: u8| all.iter().filter(|&&k| self.players[k].team == t && self.mini_in_round(self.players[k].id)).count() as u32;
        self.score = [n(1), n(2)];
        let mine: Vec<(u8, String)> = self.dodge().balls.iter().filter_map(|b| if b.s == 1 { b.h } else { None }).map(|h| (h, "You have a ball · F or click to throw".to_string())).collect();
        let hud = format!("{} red and {} blue still in", self.score[0], self.score[1]);
        let m = self.mini.as_mut().unwrap();
        m.hud = hud;
        m.mine = if mine.is_empty() { None } else { Some(mine) };
    }
    /// message(): a throw toward (Number(x), Number(y)) asked for by a ball's holder, on their input tick
    /// Number(seq) || 0 (0: at once)
    pub(crate) fn dodge_message(&mut self, id: u8, msg: &Value) {
        if !matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Dodge(_))) {
            return;
        }
        let Some(d) = super::egg::unit(js_number(msg.get("x")), js_number(msg.get("y"))) else { return };
        if self.dodge_held(id).is_none() {
            return;
        }
        let seq = js_number(msg.get("seq"));
        let seq = crate::ticknum::Num::from_json_seq(seq);
        let w = &mut self.dodge_mut().wants;
        match w.iter_mut().find(|w| w.0 == id) {
            Some(x) => {
                x.1 = d;
                x.2 = seq;
            }
            None => w.push((id, d, seq)),
        }
    }
    /// (the bot brain, brainx.rs) groupE.ts Dodgeball.botExtra: the balls now, {"b":[ball, ...]}
    pub(crate) fn dodge_brain_x(&self) -> String {
        let b: Vec<Value> = self.dodge().balls.iter().map(|b| b.json()).collect();
        super::runs::canon_json(&json!({ "b": b }))
    }
    /// (the bot brain) Dodgeball.brainTake: the keys' tail {"t":[[id, dx, dy], ...]}, each a unit way, queued
    pub(crate) fn dodge_brain_take(&mut self, v: &Value) {
        let Some(t) = v["t"].as_array() else { return };
        for e in t {
            let Some(a) = e.as_array().filter(|a| a.len() == 3) else { continue };
            let n: Vec<f64> = a.iter().filter_map(|x| x.as_f64()).filter(|x| x.is_finite()).collect();
            if n.len() != 3 {
                continue;
            }
            if let Some(d) = super::egg::unit(n[1], n[2]) {
                self.dodge_mut().brain_throws.push((n[0] as u8, d));
            }
        }
    }
    /// beforeStep(): the bots' throws the brain answered with (while its keys play), then the throws asked for, each on
    /// its input tick
    pub(crate) fn dodge_before_step(&mut self) {
        let Some(m) = self.mini.as_ref() else { return };
        if !matches!(m.game, Game::Dodge(_)) {
            return;
        }
        self.brain_mode_take();
        let Some(m) = self.mini.as_ref() else { return };
        if !m.on || !self.mini_counting() {
            return;
        }
        let bt = std::mem::take(&mut self.dodge_mut().brain_throws);
        if self.brain.as_ref().map_or(false, |l| l.on_brain) {
            for (id, d) in bt {
                if let Some(k) = self.idx(id).filter(|&k| self.players[k].bot.is_some()) {
                    self.dodge_throw(k, d);
                }
            }
        }
        for (id, d, seq) in self.dodge().wants.clone() {
            let pi = self.idx(id);
            if pi.is_some() {
                if crate::ticknum::throw_waits(seq, self.egg_ack_of(id), crate::ticknum::rate(self)) {
                    continue;
                }
            }
            self.dodge_mut().wants.retain(|w| w.0 != id);
            if let Some(k) = pi {
                self.dodge_throw(k, d);
            }
        }
    }
    fn dodge_throw(&mut self, k: usize, d: (f64, f64)) {
        let id = self.players[k].id;
        let Some(bi) = self.dodge_held(id) else { return };
        if !self.players[k].alive || self.players[k].h < 0 || !self.mini_in_round(id) {
            return;
        }
        let (qx, qy) = self.mini_pos(k);
        // (dodgeStart: just clear of the thrower, or at the wall's face if that's nearer)
        let room = self.dodge_reach(qx, qy, d.0, d.1);
        let off = OFFSET.min(room);
        let (x, y) = (qx + d.0 * off, qy + d.1 * off);
        let max = self.dodge_reach(x, y, d.0, d.1);
        let (team, t) = (self.players[k].team, self.tick);
        self.dodge_mut().balls[bi] = Ball { s: 2, x, y, h: None, t: Some(id), team: Some(team), at: t, dx: Some(d.0), dy: Some(d.1), max: Some(max) };
        self.events.push(Event::Egg { how: "throw", id, by: None });
        self.dodge_sync();
    }
    /// land(): free where it is, since now
    fn dodge_land(&mut self, bi: usize, x: f64, y: f64) {
        let t = self.tick;
        self.dodge_mut().balls[bi] = Ball { s: 0, x, y, at: t, ..Default::default() };
    }
    /// step(): held balls go with their holder (or drop), flying ones hit or come to rest, free ones are picked up
    pub(crate) fn dodge_step(&mut self) {
        let mut changed = false;
        for bi in 0..self.dodge().balls.len() {
            let b = self.dodge().balls[bi].clone();
            if b.s == 1 {
                let h = b.h.and_then(|id| self.idx(id));
                match h.filter(|&k| self.players[k].alive && self.players[k].h >= 0 && self.mini_in_round(self.players[k].id)) {
                    Some(k) => {
                        let (x, y) = self.mini_pos(k);
                        let ball = &mut self.dodge_mut().balls[bi];
                        ball.x = x;
                        ball.y = y;
                    }
                    None => {
                        let (x, y) = match h.filter(|&k| self.players[k].h >= 0) {
                            Some(k) => self.mini_pos(k),
                            None => (b.x, b.y),
                        };
                        self.dodge_land(bi, x, y);
                        changed = true;
                    }
                }
                continue;
            }
            if b.s == 2 {
                let (ax, ay, done) = b.at_tick(self.tick);
                let thrower = b.t.and_then(|id| self.idx(id));
                let (mut hit, mut hd) = (None, HIT);
                for k in self.mini_live() {
                    let p = &self.players[k];
                    if Some(p.team) == b.team || Some(p.id) == b.t || !self.mini_in_round(p.id) || self.dodge_shielded(p.id) {
                        continue;
                    }
                    let (qx, qy) = self.mini_pos(k);
                    let dd = js_hypot(qx - ax, qy - ay);
                    if dd < hd {
                        hd = dd;
                        hit = Some(k);
                    }
                }
                if let Some(k) = hit {
                    let (qx, qy) = self.mini_pos(k);
                    self.dodge_land(bi, qx, qy);
                    self.events.push(Event::Mode { what: "crash", id: self.players[k].id, by: thrower.map(|t| self.players[t].id), n: None });
                    self.dodge_hurt(k, thrower);
                    changed = true;
                    continue;
                }
                if done {
                    self.dodge_land(bi, ax, ay);
                    changed = true;
                }
                continue;
            }
            // (free: the nearest ball rolling over it that has no ball yet picks it up)
            if self.tick - b.at < SETTLE {
                continue;
            }
            let (mut taker, mut td) = (None, GRAB);
            for k in self.mini_live() {
                let id = self.players[k].id;
                if !self.mini_in_round(id) || self.dodge_held(id).is_some() {
                    continue;
                }
                let (qx, qy) = self.mini_pos(k);
                let dd = js_hypot(qx - b.x, qy - b.y);
                if dd < td {
                    td = dd;
                    taker = Some(k);
                }
            }
            if let Some(k) = taker {
                let (id, t) = (self.players[k].id, self.tick);
                let ball = &mut self.dodge_mut().balls[bi];
                ball.s = 1;
                ball.h = Some(id);
                ball.at = t;
                self.events.push(Event::Egg { how: "catch", id, by: None });
                changed = true;
            }
        }
        if changed || self.tick % 30 == 0 {
            self.dodge_sync();
        }
    }
    /// hurt(): a life gone and a shield for a moment; the last one pops them (a tag, the thrower's when an enemy's)
    fn dodge_hurt(&mut self, k: usize, by: Option<usize>) {
        let id = self.players[k].id;
        let left = self.dodge_lives(id) as i64 - 1;
        if left <= 0 {
            super::mini::set(&mut self.dodge_mut().hp, id, 0);
            let by = by.filter(|&b| self.players[b].team != self.players[k].team);
            self.pop(k, by, "tag", None);
            return;
        }
        let t = self.tick + SHIELD;
        super::mini::set(&mut self.dodge_mut().hp, id, left as u32);
        super::mini::set(&mut self.dodge_mut().safe, id, t);
    }
    /// rank(): more players in first, then more lives left among them; both teams together on a tie
    pub(crate) fn dodge_rank(&self) -> Vec<Vec<u8>> {
        let all = self.mini_playing();
        let ids = |t: u8| all.iter().filter(|&&k| self.players[k].team == t).map(|&k| self.players[k].id).collect::<Vec<u8>>();
        let score = |t: u8| {
            let inn: Vec<u8> = all.iter().filter(|&&k| self.players[k].team == t && self.mini_in_round(self.players[k].id)).map(|&k| self.players[k].id).collect();
            inn.len() as i64 * 100 + inn.iter().map(|&id| self.dodge_lives(id) as i64).sum::<i64>()
        };
        let (r, bl) = (ids(1), ids(2));
        let (a, c) = (score(1), score(2));
        if a == c {
            return vec![[r, bl].concat()];
        }
        (if a > c { [r, bl] } else { [bl, r] }).into_iter().filter(|g| !g.is_empty()).collect()
    }
    /// winner(): the first group's team, none on a tie
    pub(crate) fn dodge_winner(&self) -> u8 {
        let g = self.dodge_rank();
        if g.len() < 2 {
            return 0;
        }
        self.idx(g[0][0]).map_or(0, |k| self.players[k].team)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn flight_ticks() {
        let n = ((4.0f64 / SPEED).ln() / drag().ln()).ceil();
        assert_eq!(n as u32, FLIGHT_TICKS);
        // (V8's Math.pow and the flight, from shared/minis/dodge.ts)
        assert_eq!(drag(), 0.9884678747940692);
        assert_eq!(flight_d(1), 0.2800658978583196);
        // (V8's flight at a few ticks where the platform's pow is a bit off)
        assert_eq!(flight_d(15), 3.8782393868973997);
        assert_eq!(flight_d(114), 17.81305655408533);
        assert_eq!(flight_d(125), flight_d(FLIGHT_TICKS));
    }
    #[test]
    fn flight_pow() {
        // (the table's first entries are exact; the rest within a bit of the platform's pow)
        assert_eq!(f64::from_bits(FLIGHT_POW[0]), 1.0);
        assert_eq!(f64::from_bits(FLIGHT_POW[1]), drag());
        for n in 0..=FLIGHT_TICKS as usize {
            let (a, b) = (f64::from_bits(FLIGHT_POW[n]), drag().powf(n as f64));
            assert!((a - b).abs() <= 2.0 * f64::EPSILON, "{n}");
        }
    }
}
