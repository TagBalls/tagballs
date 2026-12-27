use super::*;

/// constants.ts TEAM_MECH.guard and .shuffle
const GUARD_REACH: f64 = 9.0;
const GUARD_SHIELD: u32 = 30;
const GUARD_REARM: u32 = 120;
const SHUFFLE_EVERY: i64 = 60 * 60;
const SHUFFLE_WARN: i64 = 2 * 60;
const SHUFFLE_SAFE: u32 = 30;
/// constants.ts TEAM_MECH.sling
const SLING_TOUCH: f64 = 0.12;
const SLING_WINDUP: u32 = 15;
const SLING_SPEED: f64 = 15.0;
const SLING_COOLDOWN: u32 = 90;

/// a launch on its way (Room.slingList): who flies, who threw, the tick it goes, the line
#[derive(Clone, Debug)]
pub struct Sling {
    pub id: u8,
    pub by: u8,
    pub at: u32,
    pub nx: f64,
    pub ny: f64,
}

/// the room's: Room.guardOf (carrier, guard; a Map's order: each link where it was made), guardFlat, shuffleAt
#[derive(Clone, Debug, Default)]
pub struct TeamMech {
    pub guard_of: Vec<(u8, u8)>,
    pub guard_flat: Vec<u8>,
    pub shuffle_at: u32,
    /// Room.slingList, and the map (next.map_gen) its world was set on (slingWorld)
    pub slings: Vec<Sling>,
    pub sling_gen: u64,
}
/// a ball's (Player.guardReady: a carrier takes a new bodyguard from this tick; goes with the ball, BALL_KEYS)
#[derive(Clone, Debug, Default)]
pub struct TmBall {
    pub guard_ready: u32,
    /// Player.slingReady (the player's, not the ball's)
    pub sling_ready: u32,
    /// Player.tetherAt (the Tether key's last press) and buddy (a bot added only to be someone's partner): tether.rs
    pub tether_at: Option<i64>,
    pub buddy: bool,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.ffa: a custom game with Free for all on
    pub(crate) fn ffa(&self) -> bool {
        self.is_private && rules::on(&self.settings["rules"], "ffa")
    }
    /// mayTag for a touch between these two (Room.touch): another team, or Free for all and not two neutral map balls
    pub(crate) fn may_tag(&self, ia: usize, ib: usize) -> bool {
        let (a, b) = (&self.players[ia], &self.players[ib]);
        a.team != b.team || (self.ffa() && !(a.ext.home.is_some() && b.ext.home.is_some() && a.team == 0 && b.team == 0))
    }
    fn tm_pos(&self, i: usize) -> (f64, f64) {
        let b = self.sim.body(self.players[i].h);
        (b.px, b.py)
    }
    fn guard_event(&mut self, c: u8, g: u8, on: bool) {
        self.events.push(Event::Json(format!("{{\"k\":\"guard\",\"id\":{c},\"by\":{g},\"on\":{on}}}")));
    }
    /// Room.guardTick: links that no longer hold go, then each carrier without a guard takes the first free teammate
    /// touching it
    pub(crate) fn guard_tick(&mut self) {
        let on = self.is_private && rules::on(&self.settings["rules"], "guard") && self.phase != PHASE_ENDED;
        if !on && self.tm.guard_of.is_empty() {
            return;
        }
        for (c, g) in self.tm.guard_of.clone() {
            let go = match (self.idx(c), self.idx(g)) {
                (Some(ic), Some(ig)) => {
                    let (pc, pg) = (&self.players[ic], &self.players[ig]);
                    !on || !pc.alive || !pg.alive || pc.h < 0 || pg.h < 0 || pc.carrying < 0 || pc.team != pg.team || {
                        let ((cx, cy), (gx, gy)) = (self.tm_pos(ic), self.tm_pos(ig));
                        (cx - gx) * (cx - gx) + (cy - gy) * (cy - gy) > GUARD_REACH * GUARD_REACH
                    }
                }
                _ => true,
            };
            if !go {
                continue;
            }
            self.tm.guard_of.retain(|x| x.0 != c);
            self.guard_event(c, g, false);
        }
        if on {
            let mut guards: Vec<u8> = self.tm.guard_of.iter().map(|x| x.1).collect();
            for i in 0..self.players.len() {
                let p = &self.players[i];
                if p.carrying < 0 || !p.alive || p.h < 0 || self.tm.guard_of.iter().any(|x| x.0 == p.id) || self.tick < p.tm.guard_ready {
                    continue;
                }
                let (q, r) = (self.tm_pos(i), self.radius_of(i));
                for k in 0..self.players.len() {
                    let (p, o) = (&self.players[i], &self.players[k]);
                    if k == i || o.team != p.team || !o.alive || o.h < 0 || o.carrying >= 0 || guards.contains(&o.id) || !self.balls_meet(i, k) {
                        continue;
                    }
                    let (ox, oy) = self.tm_pos(k);
                    let reach = r + self.radius_of(k) + 0.1;
                    if (ox - q.0) * (ox - q.0) + (oy - q.1) * (oy - q.1) > reach * reach {
                        continue;
                    }
                    let (c, g) = (p.id, o.id);
                    self.tm.guard_of.push((c, g));
                    guards.push(g);
                    self.guard_event(c, g, true);
                    break;
                }
            }
        }
        let mut pairs = self.tm.guard_of.clone();
        pairs.sort_by_key(|x| x.0);
        self.tm.guard_flat = pairs.iter().flat_map(|&(c, g)| [c, g]).collect();
    }
    /// Room.guardSave: a tag on carrier v pops their guard instead (by the same tagger), and v can't be tagged for a
    /// moment; false when v has no guard that's live
    pub(crate) fn guard_save(&mut self, v: usize, by: usize) -> bool {
        let vid = self.players[v].id;
        let Some(&(_, gid)) = self.tm.guard_of.iter().find(|x| x.0 == vid) else { return false };
        let Some(ig) = self.idx(gid) else { return false };
        if !self.players[ig].alive || self.players[ig].h < 0 {
            return false;
        }
        let t = self.tick;
        let (x, y) = self.tm_pos(ig);
        self.tm.guard_of.retain(|x| x.0 != vid);
        let p = &mut self.players[v];
        p.swap_safe = p.swap_safe.max(t + GUARD_SHIELD);
        p.tm.guard_ready = t + GUARD_REARM;
        self.events.push(Event::Json(format!("{{\"k\":\"guardSave\",\"id\":{vid},\"by\":{gid},\"x\":{},\"y\":{}}}", js_num(x), js_num(y))));
        self.pop(ig, Some(by), "tag", None);
        true
    }
    /// Room.swapBalls' part: a sling on its way goes with its ball; bodyguard links on either let go
    pub(crate) fn guard_swapped(&mut self, a: u8, b: u8) {
        for s in self.tm.slings.iter_mut() {
            s.id = if s.id == a { b } else if s.id == b { a } else { s.id };
        }
        // (ropes on either let go: tether.rs)
        self.tether_swapped(a, b);
        for (c, g) in self.tm.guard_of.clone() {
            if c != a && c != b && g != a && g != b {
                continue;
            }
            self.tm.guard_of.retain(|x| x.0 != c);
            self.guard_event(c, g, false);
        }
    }
    /// Room.slingable: alive, on the floor, not frozen solid or in a cannon
    pub(crate) fn slingable(&self, i: usize) -> bool {
        let p = &self.players[i];
        p.alive && p.h >= 0 && !self.flying(i) && p.frozen == 0 && p.pw.cn.can == 0
    }
    /// Room.shuffleTick: while the clock runs, a warning SHUFFLE_WARN ticks before each SHUFFLE_EVERY of play, then the
    /// shuffle
    pub(crate) fn shuffle_tick(&mut self) {
        let on = self.is_private && rules::on(&self.settings["rules"], "shuffle") && (self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME);
        if !on {
            self.tm.shuffle_at = 0;
            return;
        }
        let el = self.tick as i64 - self.next.game_start as i64;
        if el <= 0 {
            return;
        }
        if el % SHUFFLE_EVERY == SHUFFLE_EVERY - SHUFFLE_WARN {
            self.tm.shuffle_at = self.tick + SHUFFLE_WARN as u32;
            let at = self.tm.shuffle_at;
            self.events.push(Event::Json(format!("{{\"k\":\"shuffleWarn\",\"at\":{at}}}")));
        } else if el % SHUFFLE_EVERY == 0 {
            self.tm.shuffle_at = 0;
            self.shuffle();
        }
    }
    /// Room.shuffle: each team's balls on each floor (teamMech.ts shuffleCycle: a random order with the room's
    /// Math.random, each going to the next one's spot), each where Swap would land it (swapSpot); one with nowhere safe
    /// stays put. Flags go with their carriers.
    fn shuffle(&mut self) {
        let t = self.tick;
        let mut groups: Vec<((u8, u8), Vec<usize>)> = vec![];
        for i in 0..self.players.len() {
            if self.players[i].team == 0 || !self.slingable(i) {
                continue;
            }
            let k = (self.players[i].team, self.floor_of(i));
            match groups.iter_mut().find(|g| g.0 == k) {
                Some(g) => g.1.push(i),
                None => groups.push((k, vec![i])),
            }
        }
        let mut moves: Vec<(usize, f64, f64, f64, f64)> = vec![];
        for (_, list) in groups {
            let from: Vec<(f64, f64)> = list.iter().map(|&i| self.tm_pos(i)).collect();
            // (shuffleCycle)
            let mut order = list.clone();
            for k in (1..order.len()).rev() {
                let j = (self.random() * (k + 1) as f64).floor() as usize;
                order.swap(k, j);
            }
            if order.len() < 2 {
                continue;
            }
            for (n, &i) in list.iter().enumerate() {
                let at = order.iter().position(|&x| x == i).unwrap();
                let to = order[(at + 1) % order.len()];
                let d = from[list.iter().position(|&x| x == to).unwrap()];
                if let Some(s) = self.swap_spot(i, d.0, d.1) {
                    moves.push((i, from[n].0, from[n].1, s.0, s.1));
                }
            }
        }
        for &(i, _, _, x, y) in &moves {
            let h = self.players[i].h;
            self.sim.set_transform(h, x, y, 0.0);
            let p = &mut self.players[i];
            p.ppx = x;
            p.ppy = y;
            p.swap_safe = t + SHUFFLE_SAFE;
            p.pw.portal_ready = p.pw.portal_ready.max(t + 30);
        }
        if !moves.is_empty() {
            let list: Vec<String> = moves.iter().map(|&(i, x0, y0, x1, y1)| format!("[{},{},{},{},{}]", self.players[i].id, js_num(x0), js_num(y0), js_num(x1), js_num(y1))).collect();
            self.events.push(Event::Json(format!("{{\"k\":\"shuffle\",\"moves\":[{}]}}", list.join(","))));
        }
    }
    /// Room.slingOn: the host's pick (custom games: 1 off, 2 on), else the map's own
    pub(crate) fn sling_on(&self) -> bool {
        let v = if self.is_private { rules::value(&self.settings["rules"], "sling") } else { 0.0 };
        if v == 1.0 {
            false
        } else if v == 2.0 {
            true
        } else {
            self.map_def["sling"].as_bool() == Some(true)
        }
    }
    /// Room.slingPress: the teammate touching you (the nearest, if two) is launched away from you, windup ticks from now
    pub(crate) fn sling_press(&mut self, i: usize) {
        let p = &self.players[i];
        if !self.sling_on() || p.team == 0 || self.phase == PHASE_COUNTDOWN || self.phase == PHASE_ENDED || !self.slingable(i) || self.tick < p.tm.sling_ready {
            return;
        }
        let (q, r) = (self.tm_pos(i), self.radius_of(i));
        let (mut best, mut bd) = (None, f64::INFINITY);
        for k in 0..self.players.len() {
            let o = &self.players[k];
            if k == i || o.team != self.players[i].team || !self.slingable(k) || !self.balls_meet(i, k) || self.tm.slings.iter().any(|s| s.id == o.id) {
                continue;
            }
            let (ox, oy) = self.tm_pos(k);
            let d = ((ox - q.0) * (ox - q.0) + (oy - q.1) * (oy - q.1)).sqrt();
            if d <= r + self.radius_of(k) + SLING_TOUCH && d < bd {
                bd = d;
                best = Some(k);
            }
        }
        let id = self.players[i].id;
        let Some(k) = best else {
            self.events.push(Event::Json(format!("{{\"k\":\"slingMiss\",\"id\":{id}}}")));
            return;
        };
        let oq = self.tm_pos(k);
        let at = self.tick + SLING_WINDUP;
        let to = self.players[k].id;
        let (nx, ny) = if bd > 1e-6 { ((oq.0 - q.0) / bd, (oq.1 - q.1) / bd) } else { (0.0, -1.0) };
        self.players[i].tm.sling_ready = self.tick + SLING_COOLDOWN;
        self.tm.slings.push(Sling { id: to, by: id, at, nx, ny });
        self.tm.sling_gen = self.next.map_gen;
        self.events.push(Event::Json(format!("{{\"k\":\"sling\",\"id\":{id},\"to\":{to},\"at\":{at}}}")));
    }
    /// physics.ts slingNow, before the step: each sling due this tick on a ball that can move (alive, on the floor, not
    /// frozen, not in a cannon) loses its speed against the line and goes a sling's speed along it
    pub(crate) fn slings_now(&mut self) {
        if self.tm.slings.is_empty() || self.tm.sling_gen != self.next.map_gen {
            return;
        }
        let t = self.tick;
        for s in self.tm.slings.clone().into_iter().filter(|s| s.at == t) {
            let Some(k) = self.idx(s.id) else { continue };
            let p = &self.players[k];
            if !p.alive || p.h < 0 || self.airborne(k) || p.frozen > 0 || p.pw.cn.can != 0 {
                continue;
            }
            let h = p.h;
            let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
            let along = vx * s.nx + vy * s.ny;
            let add = along.max(0.0) + SLING_SPEED - along;
            self.sim.set_velocity(h, vx + s.nx * add, vy + s.ny * add);
        }
    }
    /// Room.slingTick, after the step: slings that launched are done (a new map, or the rule off: all of them)
    pub(crate) fn sling_tick(&mut self) {
        if self.tm.slings.is_empty() {
            return;
        }
        if self.tm.sling_gen != self.next.map_gen || !self.sling_on() {
            self.tm.slings.clear();
        } else {
            let t = self.tick;
            self.tm.slings.retain(|s| s.at > t);
        }
    }
    /// the state's guards and shuffleAt (Room.stateMsg)
    /// tm_state written straight as text: "slings", "tethers", "guards", "shuffleAt" (statemsg.rs state_write)
    pub(crate) fn tm_state_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::{Jn, Obj};
        if !self.tm.slings.is_empty() {
            super::statemsg::arr(s.key("slings"), &self.tm.slings, |o, x| {
                let mut o = Obj::open(o);
                o.set("id", &x.id);
                o.set("by", &x.by);
                o.set("at", &x.at);
                o.set("nx", &Jn(x.nx));
                o.set("ny", &Jn(x.ny));
                o.close();
            });
        }
        // (the tethers' pairs: tether.rs)
        if !self.tth.flat.is_empty() {
            s.set("tethers", &self.tth.flat);
        }
        if !self.tm.guard_flat.is_empty() {
            s.set("guards", &self.tm.guard_flat);
        }
        if self.tm.shuffle_at != 0 {
            s.set("shuffleAt", &self.tm.shuffle_at);
        }
    }
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn tm_state(&self, s: &mut serde_json::Value) {
        if !self.tm.slings.is_empty() {
            s["slings"] = serde_json::Value::Array(self.tm.slings.iter().map(|x| serde_json::json!({ "id": x.id, "by": x.by, "at": x.at, "nx": super::statemsg::jn(x.nx), "ny": super::statemsg::jn(x.ny) })).collect());
        }
        // (the tethers' pairs: tether.rs)
        self.tether_state(s);
        if !self.tm.guard_flat.is_empty() {
            s["guards"] = serde_json::json!(self.tm.guard_flat);
        }
        if self.tm.shuffle_at != 0 {
            s["shuffleAt"] = serde_json::json!(self.tm.shuffle_at);
        }
    }
}

#[cfg(test)]
mod tests {
    /// TEAM_MECH's guard and shuffle numbers as constants.ts has them
    #[test]
    fn team_mech_numbers_match_constants_ts() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/constants.ts")).unwrap();
        assert!(src.contains("  guard: { reach: 9, shield: 30, rearm: 120 },"));
        assert!(src.contains("  shuffle: { every: 60 * 60, warn: 2 * 60, safe: 30 },"));
    }
}
