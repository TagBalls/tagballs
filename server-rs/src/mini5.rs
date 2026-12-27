//! Party mini-games, the experimental ones on the powerups (groupB.ts; mini.rs is the frame; not For fun picks):
//! Juggernaut (one ball Grown and slower; whoever rams it harder than it rams them lands a hit, three hits within 5 s
//! pop it, a bomb going off by it pops it; it pops anyone else it meets; a point a second and a point a pop; whoever
//! pops it is next) and Gun game (ram a ball harder than it comes at you and it pops; each pop moves you one step up
//! the ladder of powerups, kept for the round; with TagBall, the last step, a pop wins).
//! No bots: Node's room thinks for their bots itself, so they're people only here.
use super::mini::{get, set, Game};
use super::*;
use serde_json::json;

/// groupB.ts JUGG
const JUGG_SPEED: f64 = 0.85;
const JUGG_HITS: usize = 3;
const JUGG_WINDOW: u32 = 300;
const JUGG_AGAIN: u32 = 36;
const JUGG_BOMB: f64 = 2.5;
const JUGG_GROW: u32 = 100_000;
/// groupB.ts GUN_LADDER and GUN
const LADDER: [&str; 6] = ["grip", "dash", "bouncy", "grow", "magnet", "hunter"];
const LADDER_NAME: [&str; 6] = ["Juke Juice", "Dash", "Bounce", "Grow", "Magnet", "TagBall"];
const GUN_CLOSING: f64 = 1.6;
const GUN_TIE: f64 = 0.4;
const GUN_SAFE: i64 = 90;
const GUN_KEEP: u32 = 200 * 60;

#[derive(Clone, Debug, Default)]
pub struct Jugg {
    j: u8,
    /// hits on it: (tick, by)
    hits: Vec<(u32, u8)>,
    /// the bombs' states last tick, by feature index (a Map)
    bombs: Vec<(usize, u32)>,
}
#[derive(Clone, Debug, Default)]
pub struct Gun {
    born: Vec<(u8, u32)>,
    was_alive: Vec<(u8, bool)>,
}

fn pu_index(k: &str) -> usize {
    POWERUPS.iter().position(|&x| x == k).unwrap()
}
fn step_name(lv: i64) -> &'static str {
    if lv <= 0 { "no powerup yet" } else if lv > LADDER.len() as i64 { "done" } else { LADDER_NAME[(lv - 1) as usize] }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ModeHooks.powerup(p, kind, ticks): given for that long; 0 takes it away (its end said)
    fn mode_powerup(&mut self, i: usize, kind: &str, ticks: u32) {
        let k = pu_index(kind);
        if ticks > 0 {
            self.give_powerup_for(i, k, Some(ticks));
        } else if self.players[i].pu[k] != 0 {
            self.players[i].pu[k] = 0;
            self.events.push(Event::PuEnd { id: self.players[i].id, kind: k });
        }
    }
    /// unitTo(a, b) along the positions before the step, and a ball's speed going into it (Player.pvx, pvy)
    fn unit_to(&self, a: usize, b: usize) -> (f64, f64) {
        let (dx, dy) = (self.players[b].ppx - self.players[a].ppx, self.players[b].ppy - self.players[a].ppy);
        let l = js_hypot(dx, dy);
        let l = if l == 0.0 || l.is_nan() { 1.0 } else { l };
        (dx / l, dy / l)
    }
    fn vel_dot(&self, a: usize, n: (f64, f64)) -> f64 {
        self.players[a].pvx * n.0 + self.players[a].pvy * n.1
    }

    // ---------- Juggernaut ----------
    fn jugg(&mut self) -> &mut Jugg {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Jugg(d) => d,
            _ => unreachable!(),
        }
    }
    fn jugg_ref(&self) -> Option<&Jugg> {
        match &self.mini.as_ref()?.game {
            Game::Jugg(d) => Some(d),
            _ => None,
        }
    }
    fn jugg_k(&self) -> Option<usize> {
        let j = self.jugg_ref()?.j;
        if j == 0 { None } else { self.idx(j) }
    }
    pub(crate) fn jugg_speed_scale(&self, i: usize) -> Option<f64> {
        let j = self.jugg_ref()?.j;
        (j != 0 && self.players[i].id == j).then_some(JUGG_SPEED)
    }
    fn jugg_set(&mut self, p: Option<usize>) {
        if let Some(old) = self.jugg_k() {
            if Some(old) != p {
                self.mode_powerup(old, "grow", 0);
            }
        }
        let id = p.map_or(0, |k| self.players[k].id);
        let d = self.jugg();
        d.j = id;
        d.hits.clear();
        if let Some(k) = p {
            self.mode_powerup(k, "grow", JUGG_GROW);
            self.events.push(Event::Mode { what: "turn", id, by: None, n: None });
        }
        self.jugg_publish();
    }
    fn jugg_publish(&mut self) {
        let d = self.jugg().clone();
        let n = d.hits.len();
        let jk = self.jugg_k();
        let m = self.mini.as_mut().unwrap();
        m.data = Some(json!({ "j": d.j, "hits": n }));
        match jk {
            Some(k) => {
                let name = self.players[k].name.clone();
                let m = self.mini.as_mut().unwrap();
                m.hud = format!("{name} is the juggernaut · {n} of {JUGG_HITS} hits");
                m.mine = Some(vec![(d.j, format!("You’re the juggernaut · {n} of {JUGG_HITS} hits"))]);
            }
            None => {
                m.hud = "No juggernaut".into();
                m.mine = None;
            }
        }
    }
    pub(crate) fn jugg_setup(&mut self) {
        self.jugg_set(None);
        self.mini.as_mut().unwrap().hud.clear();
        let bombs: Vec<(usize, u32)> = (0..self.feats.len()).filter(|&i| self.feats[i].kind == FeatKind::Bomb).map(|i| (i, self.feats[i].s)).collect();
        self.jugg().bombs = bombs;
    }
    pub(crate) fn jugg_begin(&mut self) {
        let all = self.mini_live();
        let people: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].bot.is_none()).collect();
        let pool = if !people.is_empty() && self.random() < 0.6 { people } else { all };
        if !pool.is_empty() {
            let k = pool[(self.random() * pool.len() as f64).floor() as usize];
            self.jugg_set(Some(k));
        }
    }
    pub(crate) fn jugg_touch(&mut self, a: usize, b: usize) {
        let Some(jk) = self.jugg_k() else { return };
        if jk != a && jk != b {
            return;
        }
        let x = if jk == a { b } else { a };
        let n = self.unit_to(x, jk);
        let (x_in, j_in) = (self.vel_dot(x, n), -self.vel_dot(jk, n));
        if x_in > j_in + 0.3 {
            let (t, xid) = (self.tick, self.players[x].id);
            if self.jugg().hits.iter().any(|h| h.1 == xid && t - h.0 < JUGG_AGAIN) {
                return;
            }
            self.jugg().hits.push((t, xid));
            if self.jugg().hits.len() >= JUGG_HITS {
                self.pop(jk, Some(x), "tag", None);
            } else {
                self.jugg_publish();
            }
        } else {
            self.pop(x, Some(jk), "tag", None);
            if self.mini_counting() {
                let id = self.players[jk].id;
                self.mini_add(id, 1);
            }
        }
    }
    /// onPop(p, cause, by): the juggernaut gone, the next is whoever popped it, else its last hitter, else the
    /// nearest ball (by Math.random when it has no ball left: it left)
    pub(crate) fn jugg_on_pop(&mut self, pid: u8, at: Option<(f64, f64)>, cause: &str, by: Option<usize>) {
        let on = self.mini.as_ref().map_or(false, |m| m.on);
        if self.jugg_ref().map_or(true, |d| d.j != pid) || !on {
            return;
        }
        let me = self.idx(pid);
        let mut next = by.filter(|&b| self.players[b].alive && Some(b) != me);
        if next.is_none() {
            let hits = self.jugg().hits.clone();
            next = hits.iter().rev().filter_map(|h| self.idx(h.1)).find(|&k| self.players[k].alive && Some(k) != me);
        }
        if next.is_none() {
            let mut bd = f64::INFINITY;
            for o in self.mini_live() {
                if Some(o) == me {
                    continue;
                }
                let d = match at {
                    Some((qx, qy)) => {
                        let (ox, oy) = self.mini_pos(o);
                        js_hypot(ox - qx, oy - qy)
                    }
                    None => self.random(),
                };
                if d < bd {
                    bd = d;
                    next = Some(o);
                }
            }
        }
        if cause != "leave" {
            let text = match next {
                Some(k) => format!("{} popped the juggernaut.", self.players[k].name),
                None => "The juggernaut popped.".into(),
            };
            self.system(&text, Some("pop"));
        }
        self.jugg_set(next);
    }
    pub(crate) fn jugg_step(&mut self) {
        let t = self.tick;
        let before = self.jugg().hits.len();
        self.jugg().hits.retain(|h| t - h.0 < JUGG_WINDOW);
        let Some(jk) = self.jugg_k().filter(|&k| self.players[k].team != 0) else {
            let all = self.mini_live();
            if !all.is_empty() {
                let k = all[(self.random() * all.len() as f64).floor() as usize];
                self.jugg_set(Some(k));
            }
            return;
        };
        // (a bomb going off by the juggernaut pops it)
        let bombs = self.jugg().bombs.clone();
        for (n, &(fi, was)) in bombs.iter().enumerate() {
            let s = self.feats[fi].s;
            self.jugg().bombs[n].1 = s;
            if was != 0 && s == 0 && self.players[jk].alive && self.players[jk].h >= 0 {
                let (fx, fy) = (self.feats[fi].cx, self.feats[fi].cy);
                let (qx, qy) = self.mini_pos(jk);
                if js_hypot(qx - fx, qy - fy) < JUGG_BOMB {
                    let (mut by, mut bd) = (None, f64::INFINITY);
                    for o in self.mini_live() {
                        if o == jk {
                            continue;
                        }
                        let (ox, oy) = self.mini_pos(o);
                        let d = js_hypot(ox - fx, oy - fy);
                        if d < bd {
                            bd = d;
                            by = Some(o);
                        }
                    }
                    self.pop(jk, by, "blast", None);
                    return;
                }
            }
        }
        // (Grow stays on the juggernaut, and a point a second)
        let g = pu_index("grow");
        if self.players[jk].alive && !(self.players[jk].pu[g] > t + 600) {
            self.mode_powerup(jk, "grow", JUGG_GROW);
        }
        if self.players[jk].alive && t % 60 == 0 {
            let id = self.players[jk].id;
            self.mini_add(id, 1);
        }
        if self.jugg().hits.len() != before || t % 30 == 0 {
            self.jugg_publish();
        }
    }

    // ---------- Gun game ----------
    /// (the bot brain, brainx.rs) groupB.ts GunGame.botExtra: when each ball came back, {"born":[[id, tick], ...]}
    pub(crate) fn gun_brain_x(&self) -> String {
        let Some(Game::Gun(d)) = self.mini.as_ref().map(|m| &m.game) else { return "null".into() };
        super::mini4::born_x(&d.born)
    }
    fn gun(&mut self) -> &mut Gun {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Gun(d) => d,
            _ => unreachable!(),
        }
    }
    fn gun_level(&self, id: u8) -> i64 {
        self.mini.as_ref().unwrap().pts_list().iter().find(|x| x.0 == id).map_or(0, |x| x.1)
    }
    fn gun_safe(&self, id: u8) -> bool {
        let Game::Gun(d) = &self.mini.as_ref().unwrap().game else { unreachable!() };
        get(&d.born, id).map_or(false, |b| (self.tick as i64) - (b as i64) < GUN_SAFE)
    }
    pub(crate) fn gun_setup(&mut self) {
        *self.gun() = Gun::default();
        for k in self.mini_playing() {
            for l in LADDER {
                if self.players[k].pu[pu_index(l)] != 0 {
                    self.mode_powerup(k, l, 0);
                }
            }
        }
        self.mini.as_mut().unwrap().hud = "Pop a ball to move up".into();
    }
    pub(crate) fn gun_begin(&mut self) {
        let t = self.tick;
        for k in self.mini_playing() {
            let id = self.players[k].id;
            set(&mut self.gun().born, id, t);
            self.mini.as_mut().unwrap().set_pts(id, 0);
        }
    }
    /// winnerOf(a, b): TagBall pops anyone; else the faster ball, if they came together hard enough
    fn gun_winner_of(&self, a: usize, b: usize) -> Option<(usize, usize)> {
        let top = LADDER.len() as i64;
        let (ah, bh) = (self.gun_level(self.players[a].id) >= top, self.gun_level(self.players[b].id) >= top);
        if ah != bh {
            return Some(if ah { (a, b) } else { (b, a) });
        }
        let n = self.unit_to(a, b);
        if self.vel_dot(a, n) - self.vel_dot(b, n) < GUN_CLOSING {
            return None;
        }
        let (sa, sb) = (js_hypot(self.players[a].pvx, self.players[a].pvy), js_hypot(self.players[b].pvx, self.players[b].pvy));
        if (sa - sb).abs() < GUN_TIE {
            return None;
        }
        Some(if sa > sb { (a, b) } else { (b, a) })
    }
    pub(crate) fn gun_touch(&mut self, a: usize, b: usize) {
        let Some((w, l)) = self.gun_winner_of(a, b) else { return };
        if self.gun_safe(self.players[l].id) {
            return;
        }
        self.pop(l, Some(w), "tag", None);
        let wid = self.players[w].id;
        let lv = self.gun_level(wid);
        if lv >= LADDER.len() as i64 {
            self.mini.as_mut().unwrap().set_pts(wid, lv + 1);
            let name = self.players[w].name.clone();
            self.system(&format!("{name} made it through the ladder."), None);
            self.mini_end();
            return;
        }
        if lv > 0 {
            self.mode_powerup(w, LADDER[(lv - 1) as usize], 0);
        }
        self.mode_powerup(w, LADDER[lv as usize], GUN_KEEP);
        self.mini.as_mut().unwrap().set_pts(wid, lv + 1);
        self.gun_publish();
    }
    fn gun_publish(&mut self) {
        let m = self.mini.as_ref().unwrap();
        let mut top: Option<(u8, i64)> = None;
        for &(id, v) in m.pts_list() {
            if top.map_or(true, |x| v > x.1) {
                top = Some((id, v));
            }
        }
        let lead = top.filter(|x| x.1 > 0).and_then(|x| self.idx(x.0).map(|k| (k, x.1)));
        let hud = match lead {
            Some((k, v)) => format!("{} is on {}", self.players[k].name, step_name(v)),
            None => "Pop a ball to move up".into(),
        };
        let top_lv = LADDER.len() as i64;
        let mine: Vec<(u8, String)> = self.mini_playing().into_iter().map(|k| {
            let id = self.players[k].id;
            let lv = self.gun_level(id);
            (id, if lv >= top_lv { "TagBall · one pop wins".to_string() } else if lv > 0 { format!("{} · next {}", step_name(lv), step_name(lv + 1)) } else { format!("Next {}", step_name(1)) })
        }).collect();
        let lv: serde_json::Map<String, Value> = m.pts_list().iter().map(|(id, n)| (id.to_string(), json!(n))).collect();
        let safe: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).filter(|&id| self.gun_safe(id)).collect();
        let m = self.mini.as_mut().unwrap();
        m.hud = hud;
        m.mine = Some(mine);
        m.data = Some(json!({ "lv": lv, "safe": safe }));
    }
    pub(crate) fn gun_step(&mut self) {
        let t = self.tick;
        for k in self.mini_playing() {
            let (id, alive) = (self.players[k].id, self.players[k].alive);
            let was = self.gun().was_alive.iter().find(|x| x.0 == id).map_or(false, |x| x.1);
            if alive && !was {
                set(&mut self.gun().born, id, t);
            }
            let wa = &mut self.gun().was_alive;
            match wa.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = alive,
                None => wa.push((id, alive)),
            }
            // (the step's powerup stays on, topped up in case)
            let lv = self.gun_level(id);
            if lv > 0 && alive {
                let kind = LADDER[(lv.min(LADDER.len() as i64) - 1) as usize];
                if !(self.players[k].pu[pu_index(kind)] > t + 600) {
                    self.mode_powerup(k, kind, GUN_KEEP);
                }
            }
        }
        if t % 30 == 0 {
            self.gun_publish();
        }
    }
    /// joined(p): someone in mid-round starts at the bottom
    pub(crate) fn gun_joined(&mut self, id: u8) {
        if !self.mini.as_ref().unwrap().pts_list().iter().any(|x| x.0 == id) {
            self.mini.as_mut().unwrap().set_pts(id, 0);
        }
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/mini5.rs"] pub(crate) mod test_set;
