//! Party mini-games, part 3 (mini.rs is the frame; both maps have Jump on: jump.rs): Hot potato (groupA.ts HotPotato,
//! Spudyard: an elimination game, the potato passed by a touch, its fuse hidden till its last 4 s) and Red light, green
//! light (groupA.ts RedLight, Long lawn: a ball still moving on red goes back to the start after a wait, the first three
//! home win).
use super::mini::Game;
use super::*;
use serde_json::json;

/// groupA.ts sec(s)
fn sec(s: f64) -> u32 {
    js_round(s * 60.0) as u32
}

/// POTATO: fuse [8, 13] s (three quarters with 3 or fewer left), warn 4 s, noBack 1.2 s, next 1.5 s
const POTATO_WARN: u32 = 240;

/// PotatoData: the holder (0: none yet), who just passed it and till when, the fuse's tick once it shows; the fuse and
/// the next deal's tick
#[derive(Clone, Debug, Default)]
pub struct Potato {
    h: u8,
    back: u8,
    back_until: u32,
    warn: u32,
    fuse: u32,
    next_at: u32,
}
impl Potato {
    /// data() written straight as text (statemsg.rs state_write)
    pub(crate) fn data_w(&self, out: &mut Vec<u8>) {
        let mut o = super::statemsg::Obj::open(out);
        o.set("h", &self.h);
        o.set("back", &self.back);
        o.set("backUntil", &self.back_until);
        o.set("warn", &self.warn);
        o.close();
    }
    pub(crate) fn data(&self) -> Value {
        json!({ "h": self.h, "back": self.back, "backUntil": self.back_until, "warn": self.warn })
    }
}

/// REDLIGHT: green [2.5, 5] s, yellow 1.3 s, red [2, 4] s, grace 0.35 s, still 0.9 tiles/s, winners 3, back 3 s
const RL_STILL: f64 = 0.9;
const RL_WINNERS: usize = 3;
const RL_BACK: u32 = 180;

/// RedData: the light, its end, who is home in arrival order; when it turned red
#[derive(Clone, Debug, Default)]
pub struct Red {
    light: u8,
    until: u32,
    home: Vec<u8>,
    red_at: u32,
}
const GREEN: u8 = 0;
const YELLOW: u8 = 1;
const RED: u8 = 2;
impl Red {
    /// data() written straight as text (statemsg.rs state_write)
    pub(crate) fn data_w(&self, out: &mut Vec<u8>) {
        let mut o = super::statemsg::Obj::open(out);
        o.set("light", ["green", "yellow", "red"][self.light as usize]);
        o.set("until", &self.until);
        o.set("home", &self.home);
        o.close();
    }
    pub(crate) fn data(&self) -> Value {
        json!({ "light": (["green", "yellow", "red"][self.light as usize]), "until": self.until, "home": self.home })
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn potato(&mut self) -> &mut Potato {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Potato(p) => p,
            _ => unreachable!(),
        }
    }
    fn red(&mut self) -> &mut Red {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Red(r) => r,
            _ => unreachable!(),
        }
    }
    pub(crate) fn potato_begin(&mut self) {
        let t = self.tick;
        self.potato().next_at = t + sec(0.5);
    }
    /// deal(): a new potato to someone still in, a fresh fuse
    fn potato_deal(&mut self) {
        let left: Vec<usize> = self.mini_live().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).collect();
        if left.len() < 2 {
            return;
        }
        let k = left[(self.random() * left.len() as f64).floor() as usize];
        let n = left.len();
        let r = 8.0 + self.random() * (13.0 - 8.0);
        let fuse = self.tick + sec(r * if n <= 3 { 0.75 } else { 1.0 });
        let id = self.players[k].id;
        let p = self.potato();
        p.fuse = fuse;
        p.h = id;
        p.back = 0;
        p.back_until = 0;
        p.warn = 0;
        self.events.push(Event::Mode { what: "turn", id, by: None, n: None });
        let name = self.players[k].name.clone();
        self.system(&format!("{name} has the potato."), None);
    }
    pub(crate) fn potato_step(&mut self) {
        let t = self.tick;
        let hid = self.potato().h;
        if hid != 0 {
            let gone = self.idx(hid).map_or(true, |k| !self.players[k].alive || !self.mini_in_round(hid));
            if gone {
                // (the holder popped some other way or left: the potato goes on to someone else)
                let p = self.potato();
                p.h = 0;
                p.next_at = t + sec(0.5);
            }
        }
        let p = self.potato().clone();
        if p.h == 0 && p.next_at != 0 && t >= p.next_at {
            self.potato().next_at = 0;
            self.potato_deal();
        }
        let p = self.potato().clone();
        if p.h != 0 && p.warn == 0 && t as i64 >= p.fuse as i64 - POTATO_WARN as i64 {
            self.potato().warn = p.fuse;
        }
        let p = self.potato().clone();
        if p.h != 0 && t >= p.fuse {
            let k = self.idx(p.h);
            {
                let q = self.potato();
                q.h = 0;
                q.warn = 0;
                q.next_at = t + sec(1.5);
            }
            if let Some(k) = k.filter(|&k| self.players[k].alive) {
                let name = self.players[k].name.clone();
                self.system(&format!("The potato went off on {name}."), Some("pop"));
                self.pop(k, None, "blast", None);
            }
        }
        if t % 15 == 0 {
            let p = self.potato().clone();
            let hh = if p.h != 0 { self.idx(p.h) } else { None };
            let left = self.mini_playing().into_iter().filter(|&k| self.mini_in_round(self.players[k].id)).count();
            let secs = if p.warn != 0 { format!(" · {}", ((p.fuse as f64 - t as f64) / 60.0).ceil().max(0.0)) } else { String::new() };
            let (hud, mine) = match hh {
                Some(k) => (format!("{} has the potato{secs} · {left} left", self.players[k].name), Some(vec![(self.players[k].id, format!("You have the potato{secs}. Pass it!"))])),
                None => (format!("{left} left"), None),
            };
            let m = self.mini.as_mut().unwrap();
            m.hud = hud;
            m.mine = mine;
        }
    }
    /// touch(a, b): the holder's touch passes it on (not straight back for a moment)
    pub(crate) fn potato_touch(&mut self, a: usize, b: usize) {
        let p = self.potato().clone();
        if p.h == 0 {
            return;
        }
        let (from, to) = if self.players[a].id == p.h { (a, b) } else if self.players[b].id == p.h { (b, a) } else { return };
        let to_id = self.players[to].id;
        if !self.mini_in_round(to_id) {
            return;
        }
        if to_id == p.back && self.tick < p.back_until {
            return;
        }
        let from_id = self.players[from].id;
        let t = self.tick;
        let q = self.potato();
        q.h = to_id;
        q.back = from_id;
        q.back_until = t + sec(1.2);
        self.events.push(Event::Mode { what: "turn", id: to_id, by: Some(from_id), n: None });
    }

    // ---------- Red light, green light ----------

    pub(crate) fn red_begin(&mut self) {
        let r = 2.5 + self.random() * (5.0 - 2.5);
        let until = self.tick + sec(r);
        let d = self.red();
        d.light = GREEN;
        d.until = until;
        d.home.clear();
    }
    /// atFinish(p): on an end zone tile
    fn red_at_finish(&self, k: usize) -> bool {
        let (x, y) = self.mini_pos(k);
        let cell = y.floor() as i64 * self.w as i64 + x.floor() as i64;
        cell >= 0 && self.by_cell.get(cell as usize).map_or(false, |c| c.iter().any(|&i| self.feats[i].kind == FeatKind::Endzone))
    }
    /// ModeHooks.respawn after a wait: popped now (a trap), back at its spawn when it's up, the countdown shown there
    fn mode_respawn_after(&mut self, i: usize, ticks: u32) {
        if self.players[i].alive {
            self.pop(i, None, "trap", None);
        }
        let at = self.tick + ticks;
        self.players[i].respawn_at = at;
        let spot = self.pick_spawn(i);
        self.players[i].next_spawn = spot;
        self.players[i].spawn_shown = true;
        if let Some((x, y)) = spot {
            self.events.push(Event::SpawnAt { id: self.players[i].id, x, y, l: self.spot_l(i), at: Some(at), why: None });
        }
    }
    pub(crate) fn red_step(&mut self) {
        let t = self.tick;
        let (light, until) = { let d = self.red(); (d.light, d.until) };
        if t >= until {
            match light {
                GREEN => {
                    let d = self.red();
                    d.light = YELLOW;
                    d.until = t + sec(1.3);
                }
                YELLOW => {
                    let r = 2.0 + self.random() * (4.0 - 2.0);
                    let d = self.red();
                    d.red_at = t;
                    d.light = RED;
                    d.until = t + sec(r);
                }
                _ => {
                    let r = 2.5 + self.random() * (5.0 - 2.5);
                    let d = self.red();
                    d.light = GREEN;
                    d.until = t + sec(r);
                }
            }
        }
        for k in self.mini_live() {
            let id = self.players[k].id;
            if self.red().home.contains(&id) {
                continue;
            }
            if self.red_at_finish(k) {
                self.red().home.push(id);
                let n = self.red().home.len();
                self.mini_add(id, 1.max(RL_WINNERS as i64 + 1 - n as i64));
                let name = self.players[k].name.clone();
                self.system(&format!("{name} is home{}.", if n == 1 { " first" } else { "" }), None);
                self.events.push(Event::Mode { what: "finish", id, by: None, n: Some(n as i64) });
                continue;
            }
            let (light, red_at) = { let d = self.red(); (d.light, d.red_at) };
            let b = self.sim.body(self.players[k].h);
            if light == RED && t - red_at >= sec(0.35) && js_hypot(b.vx, b.vy) > RL_STILL {
                self.mode_respawn_after(k, RL_BACK);
                self.tell(id, &format!("You moved on red. Back at the start in {} s.", RL_BACK / 60));
                self.events.push(Event::Mode { what: "crash", id, by: None, n: None });
            }
        }
        let all = self.mini_playing().len();
        if all > 0 && self.red().home.len() >= RL_WINNERS.min(all) {
            self.mini_end();
            return;
        }
        if t % 15 == 0 {
            let d = self.red().clone();
            let hud = format!("{} · {} home", ["Green light", "Yellow: stop", "Red light"][d.light as usize], d.home.len());
            self.mini.as_mut().unwrap().hud = hud;
        }
    }
    /// rank(): home first, in arrival order, then the rest by how far they got
    pub(crate) fn red_rank(&self, d: &Red) -> Vec<Vec<u8>> {
        let all = self.mini_playing();
        let mut out: Vec<Vec<u8>> = d.home.iter().filter(|id| all.iter().any(|&k| self.players[k].id == **id)).map(|&id| vec![id]).collect();
        let mut rest: Vec<usize> = all.into_iter().filter(|&k| !d.home.contains(&self.players[k].id) && self.players[k].h >= 0).collect();
        rest.sort_by(|&a, &b| self.sim.body(self.players[b].h).px.partial_cmp(&self.sim.body(self.players[a].h).px).unwrap_or(std::cmp::Ordering::Equal));
        out.extend(rest.into_iter().map(|k| vec![self.players[k].id]));
        out
    }
}

// ---------- Spleef ----------

/// core.ts SPLEEF_GRACE: the floor holds through the countdown and 1.5 s of play
const SPLEEF_GRACE: u32 = 90;

/// core.ts Spleef: every floor tile cracks under a ball and breaks (the crumbling floor, traps.rs); fall through and
/// you're out. The floor stays whole through the countdown and the grace; the private rule spleefRegrow brings broken
/// tiles back after that many seconds.
#[derive(Clone, Debug, Default)]
pub struct Spleef {
    grace: u32,
    /// (the bot brain) physics.ts powerOf jumpKey: the Jump key as each ball's last input held it (a Jump map, out of
    /// the countdown; a ball back on a spawn has none yet), kept by the body's `born` (a body's own, as powerOf is)
    jk: Vec<i64>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn spleef(&mut self) -> &mut Spleef {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Spleef(s) => s,
            _ => unreachable!(),
        }
    }
    /// afterStep's own part, before the frame's: whatever cracked is whole again through the countdown and the grace
    pub(crate) fn spleef_before(&mut self) {
        let grace = self.spleef().grace;
        let counting = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        if self.phase == PHASE_COUNTDOWN || (counting && self.tick < grace) {
            self.reset_hazards();
        }
    }
    /// (Spleef's afterStep) each ball's Jump key as this tick's input held it (physics.ts hopWanted and airKeys note
    /// it for every live ball on a Jump map, but not in the countdown, when the inputs skip it; KEY_JUMP 128)
    pub(crate) fn spleef_keys(&mut self) {
        let on = self.jump_on() && self.phase != PHASE_COUNTDOWN;
        let mut jk = std::mem::take(&mut self.spleef().jk);
        // (a body's, not a ball's: powerOf(body).jumpKey, so a ball that leaves and comes back, or gets a new body, starts
        // without it; a gone body's note dropped)
        jk.retain(|&b| self.players.iter().any(|p| p.h >= 0 && p.born == b));
        for p in &self.players {
            if !p.alive || p.h < 0 {
                jk.retain(|&b| b != p.born);
            } else if on {
                jk.retain(|&b| b != p.born);
                if p.keys & 128 != 0 {
                    jk.push(p.born);
                }
            }
        }
        self.spleef().jk = jk;
    }
    /// (the bot brain, brainx.rs) core.ts Spleef.botExtra: the grace's end and each live ball's hop, rest and Jump key
    /// when any is set, {"g":grace,"j":[[id, z, vz, dashCd, jumpKey], ...]}
    pub(crate) fn spleef_brain_x(&self) -> String {
        let Some(Game::Spleef(s)) = self.mini.as_ref().map(|m| &m.game) else { return "null".into() };
        let mut j = vec![];
        for p in &self.players {
            if !p.alive || p.h < 0 {
                continue;
            }
            let a = self.sim.ground.as_ref().map(|g| g.air_of(p.h)).unwrap_or_default();
            let k = s.jk.contains(&p.born);
            if a.z != 0.0 || a.vz != 0.0 || p.dash_cd != 0 || k {
                j.push(format!("[{},{},{},{},{}]", p.id, js_num(a.z), js_num(a.vz), p.dash_cd, if k { 1 } else { 0 }));
            }
        }
        format!("{{\"g\":{},\"j\":[{}]}}", s.grace, j.join(","))
    }
    pub(crate) fn spleef_setup(&mut self) {
        // (its grace is kept: base.ts's reset leaves it, and a countdown resets the floor anyway)
        self.reset_hazards();
        self.mini.as_mut().unwrap().hud.clear();
    }
    pub(crate) fn spleef_begin(&mut self) {
        self.reset_hazards();
        let t = self.tick;
        self.spleef().grace = t + SPLEEF_GRACE;
    }
    pub(crate) fn spleef_step(&mut self) {
        let t = self.tick;
        if t % 15 != 0 {
            return;
        }
        // (the host's "Floor grows back": broken tiles whole again after that long)
        let regrow = if self.is_private { self.settings["rules"]["spleefRegrow"].as_f64().unwrap_or(0.0) } else { 0.0 };
        if regrow > 0.0 {
            for n in 0..self.traps.crumbles.len() {
                let (fi, warn) = (self.traps.crumbles[n].feat, self.traps.crumbles[n].warn);
                let f = &self.feats[fi];
                if f.s != 0 && t as f64 - f.u as f64 >= warn as f64 + regrow * 60.0 {
                    self.set_feat(fi, 0, 0);
                }
            }
        }
        let all = self.mini_playing();
        let left = all.iter().filter(|&&k| self.mini_in_round(self.players[k].id)).count();
        self.mini.as_mut().unwrap().hud = format!("{left} of {} still on the floor", all.len());
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/mini3.rs"] pub(crate) mod test_set;
