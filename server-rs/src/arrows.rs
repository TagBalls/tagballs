//! The Arrows ability (shared/abilities.ts shoot, arrowPath, abilityArrows; shared/arrowAim.ts; server/abilities.ts
//! abilityPops and arrowsTag): hold its key to draw, let go to shoot along the aim (the input's aim, else the keys, else
//! the way the ball rolls, else the way it faces). An arrow's flight is worked out when it leaves (to the first wall it
//! meets, or its longest flight), so it is pure sums of the tick after that; after each step the arrows in flight hit
//! the first ball on their way this tick (not the shooter, not a teammate but in a free for all), which is pushed back,
//! loses hit points, or pops. The list rides in the game state (`arrows`); each ball drawing with an aim and each
//! ball's damage ride in the snapshot's arrows block (0xB5, cut per viewer for Cloak).
use super::abilities::{fround, AbCfg};
use super::{js_hypot, Room};
use crate::sim::DT;
use serde_json::{json, Value};

/// abilitySets.ts ABIL.arrow
const CHARGE: u32 = 40;
const MIN_CHARGE: u32 = 3;
const SPEED_MIN: f64 = 9.0;
const SPEED_MAX: f64 = 18.0;
const GRAV: f64 = 0.55;
const LIFE: u32 = 90;
const LIFE_GRAVITY: u32 = 300;
const CD: u32 = 36;
const MAX: usize = 2;
const KNOCK_MIN: f64 = 5.0;
const KNOCK_MAX: f64 = 11.0;
const R: f64 = 0.1;
const STAY: u32 = 0;
/// heavy ball: arrows push it by its mass (ABIL.heavy.mass)
const HEAVY_MASS: f64 = 3.5;
/// arrowAim.ts ARROW_HP (hit points: the default, the least and most, a full draw's damage, the regain's wait, the
/// Knockback effect's multiple) and DEATH_ARROW.life (deathArrowsLive.ts on)
const HP: f64 = 5.0;
const HP_MIN: f64 = 1.0;
const HP_MAX: f64 = 8.0;
const HP_FULL: u32 = 2;
pub(crate) const HP_REGEN: u32 = 210;
const KNOCK_MUL: f64 = 1.7;
const DEATH_LIFE: u32 = 210;
/// arrowAim.ts SNAP_ARROW_MARK
pub const SNAP_ARROW_MARK: u8 = 0xb5;

/// abilities.ts Arrow: the server's number, who shot it and their team, where it left from (at tick `at`), its speed and
/// fall, the tick it stops and where, its floor, its knockback; the tick it hit a ball and which
#[derive(Clone, Debug)]
pub struct Arrow {
    pub n: u32,
    pub id: u8,
    pub team: u8,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub g: f64,
    pub at: u32,
    pub end: u32,
    pub ex: f64,
    pub ey: f64,
    pub k: f64,
    pub hit: Option<(u32, u8)>,
    /// the floor it flies on (abilities.ts Arrow.l: its archer's; it hits only balls there, layers.rs)
    pub l: u8,
}
/// abilities.ts AbWorld's arrows: in flight and spent a moment, the last number, this tick's hits (by, on)
#[derive(Clone, Debug, Default)]
pub struct AbWorld {
    pub arrows: Vec<Arrow>,
    pub n: u32,
    pub hits: Vec<(u8, u8)>,
}

/// pathAt: where an arrow is n ticks after it left
fn path_at(a: &Arrow, n: u32) -> (f64, f64) {
    let s = n as f64 * DT;
    (a.x + a.vx * s, a.y + a.vy * s + 0.5 * a.g * s * s)
}
/// arrowAim.ts arrowHpOf: hit points per ball
fn hp_of(c: &AbCfg) -> f64 {
    super::js_round(if c.hp != 0.0 { c.hp } else { HP }).clamp(HP_MIN, HP_MAX)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// abilityInput's Arrows part: the rest counts down; held, the draw grows (not while resting); let go after a draw,
    /// a shot (at most MAX in flight) and the rest
    pub(crate) fn arrows_input(&mut self, i: usize, keys: u32, was: u32, held: u32, cfg: &AbCfg, tick: u32) {
        let ak = cfg.arrows;
        let s = self.players[i].pw.ab.as_mut().unwrap();
        if s.cd > 0 {
            s.cd -= 1;
        }
        if held & ak != 0 {
            if s.cd == 0 {
                s.chg = CHARGE.min(s.chg + 1);
            }
            return;
        }
        if was & ak == 0 {
            return;
        }
        if s.chg >= MIN_CHARGE {
            let (chg, th) = (s.chg, s.th);
            let id = self.players[i].id;
            let out = self.pz.abw.arrows.iter().filter(|a| a.id == id && a.hit.is_none() && a.end > tick).count();
            // (a predictor's: only the page's own ball shoots, predict_modes.rs)
            if out < MAX && self.pred_mode(i, super::predict_modes::PRED_FIRE) != Some(false) {
                let vx = self.sim.body(self.players[i].h).vx;
                let face = if cfg.thrusters() { (crate::jsmath::sin(th), -crate::jsmath::cos(th)) } else { (if vx < 0.0 { -1.0 } else { 1.0 }, 0.0) };
                let aim = self.players[i].pw.aim;
                if let Some(d) = self.aim_dir(i, keys, aim, Some(face)) {
                    self.shoot(i, d, chg as f64 / CHARGE as f64, cfg, tick);
                }
            }
            self.players[i].pw.ab.as_mut().unwrap().cd = CD;
        }
        self.players[i].pw.ab.as_mut().unwrap().chg = 0;
    }
    /// abilities.ts shoot: an arrow from just outside the ball along (dx, dy), drawn k (0..1); against a wall it stops
    /// there at once, else its flight is cast to the first wall
    fn shoot(&mut self, i: usize, d: (f64, f64), k: f64, cfg: &AbCfg, at: u32) {
        let id = self.players[i].id;
        if self.pz.abw.arrows.iter().any(|a| a.id == id && a.at == at) {
            return;
        }
        let (qx, qy) = { let b = self.sim.body(self.players[i].h); (b.px, b.py) };
        let r = self.radius_of(i);
        let sp = SPEED_MIN + (SPEED_MAX - SPEED_MIN) * k;
        let gravity = self.grav.is_some();
        let g = if gravity { self.world_g() * GRAV } else { 0.0 };
        let off = r + 0.12;
        let mul = if cfg.arrow_fx == Some("knock") { KNOCK_MUL } else { 1.0 };
        self.pz.abw.n += 1;
        let mut a = Arrow { n: self.pz.abw.n, id, team: self.players[i].team, x: fround(qx + d.0 * off), y: fround(qy + d.1 * off), vx: fround(d.0 * sp), vy: fround(d.1 * sp), g: fround(g), at, end: at, ex: 0.0, ey: 0.0, k: fround((KNOCK_MIN + (KNOCK_MAX - KNOCK_MIN) * k) * mul), hit: None, l: self.floor_of(i) };
        if let Some((nx, ny)) = self.sim.hook_cast(qx, qy, a.x, a.y) {
            a.ex = fround(nx);
            a.ey = fround(ny);
        } else {
            let life = if gravity { LIFE_GRAVITY } else if cfg.fx() == "pop" { DEATH_LIFE } else { LIFE };
            self.arrow_path(&mut a, life);
        }
        self.pz.abw.arrows.push(a);
    }
    /// abilities.ts arrowPath: the flight tick by tick to the first wall (the tip a little into it), or its longest
    fn arrow_path(&mut self, a: &mut Arrow, life: u32) {
        let (mut px, mut py) = (a.x, a.y);
        for n in 1..=life {
            let (qx, qy) = path_at(a, n);
            if let Some((hx, hy)) = self.sim.hook_cast(px, py, qx, qy) {
                let (dx, dy) = (qx - px, qy - py);
                let d = js_hypot(dx, dy);
                let d = if d != 0.0 { d } else { 1.0 };
                a.end = a.at + n;
                a.ex = fround(hx + (dx / d) * 0.12);
                a.ey = fround(hy + (dy / d) * 0.12);
                return;
            }
            px = qx;
            py = qy;
        }
        a.end = a.at + life;
        a.ex = fround(px);
        a.ey = fround(py);
    }
    /// abilities.ts abilityArrows, after the step: each arrow in flight this tick hits the first ball on its way (the
    /// world's body order breaks a tie): it takes hit points, and unless frozen solid is pushed along the arrow; spent
    /// arrows go. Dungeon's and Boss fight's foes are balls too (team 0): an arrow stops on one and pushes it, and
    /// nothing else (ability_pops finds no player by its id)
    pub(crate) fn ability_arrows(&mut self, order: &[usize]) {
        if self.pz.abw.arrows.is_empty() {
            return;
        }
        let tick = self.tick;
        let Some(cfg) = self.pz.ab.clone() else { return };
        // (k: a player's index, or usize::MAX for a foe, whose body is `fh`)
        let mut balls: Vec<(usize, u8, u8, f64, f64, f64, u8)> = vec![];
        let mut fh: Vec<i32> = vec![];
        let mut foes = self.dg_arrow_foes();
        // (the world's body list: newest first, players and foes on the one count)
        foes.sort_by(|a, b| b.0.cmp(&a.0));
        let mut fi = 0;
        let add_foes = |balls: &mut Vec<(usize, u8, u8, f64, f64, f64, u8)>, fh: &mut Vec<i32>, fi: &mut usize, above: i64| {
            while *fi < foes.len() && foes[*fi].0 > above {
                let (_, h, id, r, x, y, fl) = foes[*fi];
                balls.push((usize::MAX, id, 0, r, x, y, fl));
                fh.push(h);
                *fi += 1;
            }
        };
        for &k in order {
            let h = self.players[k].h;
            add_foes(&mut balls, &mut fh, &mut fi, self.players[k].born);
            // (nor a ball in a cannon, cannon.rs)
            if !self.sim.bodies[h as usize].active || self.airborne(k) || self.players[k].pw.cn.can != 0 {
                continue;
            }
            let b = self.sim.body(h);
            balls.push((k, self.players[k].id, self.players[k].team, self.radius_of(k), b.px, b.py, self.floor_of(k)));
            fh.push(-1);
        }
        add_foes(&mut balls, &mut fh, &mut fi, i64::MIN);
        let fx = cfg.fx();
        for j in 0..self.pz.abw.arrows.len() {
            let a = self.pz.abw.arrows[j].clone();
            if a.hit.is_some() || tick <= a.at || tick - 1 >= a.end {
                continue;
            }
            let (x0, y0) = if tick - 1 - a.at == 0 { (a.x, a.y) } else { path_at(&a, tick - 1 - a.at) };
            let (x1, y1) = if tick >= a.end { (a.ex, a.ey) } else { path_at(&a, tick - a.at) };
            let (dx, dy) = (x1 - x0, y1 - y0);
            let dd = dx * dx + dy * dy;
            let mut best: Option<(usize, u8)> = None;
            let mut best_h = -1;
            let mut bt = 2.0;
            for (n, &(k, id, team, r, ox, oy, fl)) in balls.iter().enumerate() {
                // (only a ball on the arrow's floor: layersMeet, layers.rs)
                if id == a.id || fl != a.l || (!cfg.ffa && team == a.team && a.team != 0) {
                    continue;
                }
                let t = if dd > 1e-9 { 0f64.max(1f64.min(((ox - x0) * dx + (oy - y0) * dy) / dd)) } else { 0.0 };
                let (cx, cy) = (x0 + dx * t - ox, y0 + dy * t - oy);
                if cx * cx + cy * cy <= (r + R) * (r + R) && t < bt {
                    bt = t;
                    best = Some((k, id));
                    best_h = fh[n];
                }
            }
            let Some((k, id)) = best else { continue };
            self.pz.abw.arrows[j].hit = Some((tick, id));
            self.pz.abw.hits.push((a.id, id));
            // (a foe: pushed along the arrow as a ball that is never heavy or frozen)
            if k == usize::MAX {
                let vy = a.vy + a.g * (tick - a.at) as f64 * DT;
                let sp = js_hypot(a.vx, vy);
                let sp = if sp != 0.0 { sp } else { 1.0 };
                let (bvx, bvy) = { let b = self.sim.body(best_h); (b.vx, b.vy) };
                self.sim.set_velocity(best_h, bvx + (a.vx / sp) * a.k, bvy + (vy / sp) * a.k);
                continue;
            }
            // (hit points: one, a full draw two; the room pops a ball out of them, ability_pops)
            if fx == "damage" {
                let st = self.players[k].pw.ab.get_or_insert_with(Default::default);
                st.dmg += if js_hypot(a.vx, a.vy) >= SPEED_MAX * 0.995 { HP_FULL } else { 1 };
                st.heal = 0;
                st.hit = true;
            }
            if self.players[k].frozen > 0 {
                continue;
            }
            let vy = a.vy + a.g * (tick - a.at) as f64 * DT;
            let sp = js_hypot(a.vx, vy);
            let sp = if sp != 0.0 { sp } else { 1.0 };
            let pw = &self.players[k].pw;
            let kk = a.k / if pw.hv_on || pw.ab.as_ref().map_or(false, |s| s.hv) { HEAVY_MASS } else { 1.0 };
            let h = self.players[k].h;
            let (bvx, bvy) = { let b = self.sim.body(h); (b.vx, b.vy) };
            self.sim.set_velocity(h, bvx + (a.vx / sp) * kk, bvy + (vy / sp) * kk);
        }
        self.pz.abw.arrows.retain(|a| tick <= a.hit.map_or(a.end, |h| h.0) + if a.hit.is_some() { 20 } else { STAY });
    }
    /// server/abilities.ts abilityPops, after the step: the balls this tick's hits pop (Deadly arrows: any hit; hit
    /// points: the hit that takes the last one), each once, the shooter getting the tag
    pub(crate) fn ability_pops(&mut self) {
        let hits = std::mem::take(&mut self.pz.abw.hits);
        let Some(cfg) = self.pz.ab.as_ref() else { return };
        let fx = cfg.fx();
        if hits.is_empty() || fx == "knock" {
            return;
        }
        let hp = hp_of(cfg);
        let mut out: Vec<(usize, Option<usize>)> = vec![];
        for (by, id) in hits {
            let Some(p) = self.idx(id) else { continue };
            if !self.players[p].alive || self.players[p].h < 0 || out.iter().any(|o| o.0 == p) {
                continue;
            }
            if fx == "damage" && (self.players[p].pw.ab.as_ref().map_or(0, |s| s.dmg) as f64) < hp {
                continue;
            }
            out.push((p, self.idx(by)));
        }
        for (p, by) in out {
            self.pop(p, by.filter(|&b| b != p), "tag", None);
        }
    }
    /// arrows_json written straight as text under "arrows" (statemsg.rs state_write)
    pub(crate) fn arrows_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::{Jn, JsonWrite};
        let l = &self.pz.abw.arrows;
        if l.is_empty() {
            return;
        }
        super::statemsg::arr(s.key("arrows"), l, |o, a| {
            o.push(b'[');
            for (k, x) in [&a.n as &dyn JsonWrite, &a.id, &a.team, &Jn(a.x), &Jn(a.y), &Jn(a.vx), &Jn(a.vy), &Jn(a.g), &a.at, &a.end, &Jn(a.ex), &Jn(a.ey), &a.l, &Jn(a.k)].into_iter().enumerate() {
                if k > 0 {
                    o.push(b',');
                }
                x.json_write(o);
            }
            if let Some((t, v)) = a.hit {
                o.push(b',');
                t.json_write(o);
                o.push(b',');
                v.json_write(o);
            }
            o.push(b']');
        });
    }
    /// GameState.arrows (abilities.ts arrowsWire): each arrow as numbers; None: no arrows
    pub(crate) fn arrows_json(&self) -> Option<Value> {
        let jn = super::statemsg::jn;
        let l = &self.pz.abw.arrows;
        (!l.is_empty()).then(|| {
            Value::Array(l.iter().map(|a| {
                let mut r = vec![json!(a.n), json!(a.id), json!(a.team), jn(a.x), jn(a.y), jn(a.vx), jn(a.vy), jn(a.g), json!(a.at), json!(a.end), jn(a.ex), jn(a.ey), json!(a.l), jn(a.k)];
                if let Some((t, v)) = a.hit {
                    r.push(json!(t));
                    r.push(json!(v));
                }
                Value::Array(r)
            }).collect())
        })
    }
    /// server/abilities.ts arrowsTag over arrowAim.ts arrowBlock: each live ball drawing its bow with an aim, and each
    /// ball's damage, in the room's order (the block's body; None: none)
    pub(crate) fn arrows_block(&self) -> Option<Vec<u8>> {
        let ak = self.pz.ab.as_ref().map_or(0, |c| c.arrows);
        if ak == 0 {
            return None;
        }
        let mut out = vec![];
        let mut n = 0;
        for p in self.players.iter().filter(|p| p.alive && p.h >= 0) {
            let Some(s) = p.pw.ab.as_ref() else { continue };
            let aim = if s.chg > 0 && s.k & ak != 0 { p.pw.aim } else { 0 };
            if (aim == 0 && s.dmg == 0) || n == 255 {
                continue;
            }
            n += 1;
            out.push(p.id);
            out.push((if aim > 0 { 1 } else { 0 }) | (if s.dmg > 0 { 2 } else { 0 }));
            if aim > 0 {
                out.extend_from_slice(&(aim as u16).to_le_bytes());
            }
            if s.dmg > 0 {
                out.push(s.dmg.min(255) as u8);
            }
        }
        (!out.is_empty()).then_some(out)
    }
}

/// the arrows block without these balls' rows (a cloaked ball, cloak.rs cut_body); None: nothing left
pub fn cut_arrows(part: &[u8], hidden: &[u8]) -> Option<Vec<u8>> {
    let mut out = vec![];
    let mut o = 0;
    while o + 2 <= part.len() {
        let bits = part[o + 1];
        let len = 2 + if bits & 1 != 0 { 2 } else { 0 } + if bits & 2 != 0 { 1 } else { 0 };
        if !hidden.contains(&part[o]) {
            out.extend_from_slice(&part[o..(o + len).min(part.len())]);
        }
        o += len;
    }
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    /// a block of three rows (2 drawing with an aim and hurt, 5 hurt, 9 drawing): leaving out 2 keeps 5's and 9's rows,
    /// leaving out all three leaves nothing
    #[test]
    fn arrows_block_without_balls() {
        let b = vec![2, 3, 0x10, 0x02, 4, 5, 2, 1, 9, 1, 0xff, 0x0f];
        assert_eq!(super::cut_arrows(&b, &[]).unwrap(), b);
        assert_eq!(super::cut_arrows(&b, &[2]).unwrap(), vec![5, 2, 1, 9, 1, 0xff, 0x0f]);
        assert_eq!(super::cut_arrows(&b, &[2, 5, 9]), None);
    }
}
