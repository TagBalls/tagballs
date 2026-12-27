//! Boost (shared/boost.ts, server/boostRoom.ts): a meter each ball spends to speed up past its top speed, refilled by
//! boost pads. On in a game by the host's rule `boost` (1 on, 2 off), else the map's own (MapDef.boost); never on a
//! gravity map. Holding the Boost key (KEY_BOOST) on the ground with units left thrusts the way the ball steers (its
//! speed's way when no move key is held), up to a cap along that way, a unit a tick (MapDef.boostInf: never runs out, and
//! it thrusts in the air too). Pads (MapDef.marks kinds 'boost' and 'boostbig') give a ball on the ground within reach a
//! share or a full meter, then come back after a while (GameState.boostPads: the tick each is back, 0 up). Every ball's
//! meter rides in the snapshot's boost block (0xB8: id, units), cut per viewer for Cloak.
use super::{js_hypot, Room};
use crate::sim::DT;
use serde_json::{json, Value};

pub const KEY_BOOST: u32 = 256;
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;
/// boost.ts BOOST
pub const FULL: u32 = 200;
pub const START: u32 = 66;
const SMALL: u32 = 24;
const ACCEL: f64 = 15.0;
const CAP: f64 = 11.5;
const MIN_SPEED: f64 = 0.5;
const SMALL_R: f64 = 0.8;
const BIG_R: f64 = 1.05;
const SMALL_BACK: u32 = 4 * 60;
const BIG_BACK: u32 = 10 * 60;
/// boost.ts SNAP_BOOST_MARK
pub const SNAP_BOOST_MARK: u8 = 0xb8;

/// boost.ts BoostPad
#[derive(Clone, Debug)]
pub struct BoostPad {
    pub x: f64,
    pub y: f64,
    pub big: bool,
}
/// boostRoom.ts BoostKeeper: the map's pads, the tick each is back (0 up), the marks they were read from
#[derive(Clone, Debug, Default)]
pub struct BoostRoom {
    pub pads: Vec<BoostPad>,
    pub back: Vec<u32>,
    marks: Value,
    synced: bool,
    at: u32,
}

/// boost.ts boostPadsOf: the map's pads in order (small ones, then big ones)
fn pads_of(def: &Value) -> Vec<BoostPad> {
    let marks = def["marks"].as_array().cloned().unwrap_or_default();
    let of = |k: &str, big: bool| marks.iter().filter(|m| m["k"].as_str() == Some(k)).map(|m| BoostPad { x: m["x"].as_f64().unwrap_or(0.0), y: m["y"].as_f64().unwrap_or(0.0), big }).collect::<Vec<_>>();
    let mut out = of("boost", false);
    out.extend(of("boostbig", true));
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// BoostKeeper.on: Boost in this game now (the host's rule, else the map's; never on a gravity map)
    pub(crate) fn boost_on(&self) -> bool {
        if self.grav.is_some() || super::gravity::map_gravity(&self.map_def) > 0.0 {
            return false;
        }
        let v = if self.is_private { self.settings["rules"]["boost"].as_f64().unwrap_or(0.0) } else { 0.0 };
        if v == 1.0 {
            true
        } else if v == 2.0 {
            false
        } else {
            self.map_def["boost"].as_bool() == Some(true)
        }
    }
    /// boostInfOn, boostInAir: the meter never runs out (it thrusts in the air too)
    pub(crate) fn boost_inf(&self) -> bool {
        self.map_def["boostInf"].as_bool() == Some(true)
    }
    /// BoostKeeper.sync: a new map, or the same one edited, reads its pads again, all up
    fn boost_sync(&mut self) {
        // (the map read again at most once a tick: a new map or an edit, compared with what it was read from)
        if self.pz.boost.synced && (self.pz.boost.at == self.tick || self.pz.boost.marks == self.map_def["marks"]) {
            self.pz.boost.at = self.tick;
            return;
        }
        self.pz.boost.at = self.tick;
        let b = &mut self.pz.boost;
        b.synced = true;
        b.marks = self.map_def["marks"].clone();
        b.pads = pads_of(&self.map_def);
        b.back = vec![0; b.pads.len()];
    }
    /// BoostKeeper.reset: a new game, every pad up
    pub(crate) fn boost_reset(&mut self) {
        self.boost_sync();
        self.pz.boost.back.iter_mut().for_each(|b| *b = 0);
    }
    /// boost.ts setBoost at a spawn: a fresh meter (full where it never runs out)
    pub(crate) fn boost_spawn(&mut self, i: usize) {
        self.players[i].pw.boost = if self.boost_inf() { FULL } else { START };
        self.players[i].pw.boost_on = false;
    }
    /// the top speed share boostStep's cap takes (the egg's or the mode's, else 1)
    pub(crate) fn boost_scale(&self, i: usize) -> f64 {
        let id = self.players[i].id;
        self.egg_speed_scale(id).or_else(|| self.infect_speed_scale(i)).or_else(|| self.mini_speed_scale(i)).unwrap_or(1.0)
    }
    /// room.ts's calls of boostStep for a ball the input loop reached: in the air only where the meter never runs out,
    /// else after the input
    pub(crate) fn boost_input(&mut self, i: usize, keys: u32, air: bool) {
        let inf = self.boost_inf();
        // (boostInAir: where it never runs out, but not in an arena with a ceiling: shell.rs's own keys there)
        if air && (!inf || self.sim.shell.is_some()) {
            return;
        }
        let scale = self.boost_scale(i);
        // (Boostball's longer boost: a free tick, boostballRules.ts bbBoostFree)
        let keep = super::boostball::bb_boost_free(&self.map_def, self.tick);
        self.boost_step(i, keys, scale, inf || air, keep);
    }
    /// boost.ts boostStep: the Boost key held with units left thrusts along the way the ball steers, a unit spent
    fn boost_step(&mut self, i: usize, keys: u32, max_scale: f64, inf: bool, keep: bool) -> bool {
        let h = self.players[i].h;
        let pw = &mut self.players[i].pw;
        pw.boost_on = false;
        if inf {
            pw.boost = FULL;
        }
        if keys & KEY_BOOST == 0 || pw.boost == 0 {
            return false;
        }
        let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
        let mut ux = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        let mut uy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        if ux == 0.0 && uy == 0.0 {
            let sp = js_hypot(vx, vy);
            if sp < MIN_SPEED {
                return false;
            }
            ux = vx / sp;
            uy = vy / sp;
        } else if ux != 0.0 && uy != 0.0 {
            ux *= std::f64::consts::FRAC_1_SQRT_2;
            uy *= std::f64::consts::FRAC_1_SQRT_2;
        }
        if !inf && !keep {
            self.players[i].pw.boost -= 1;
        }
        self.players[i].pw.boost_on = true;
        let cap = CAP * max_scale;
        let along = vx * ux + vy * uy;
        if along < cap {
            let dv = (ACCEL * DT).min(cap - along);
            self.sim.set_velocity(h, vx + ux * dv, vy + uy * dv);
        }
        true
    }
    /// BoostKeeper.afterAir (boost.ts boostPads), after the air step: each pad up is taken by the first ball in id order
    /// on the ground within its reach whose meter isn't full
    pub(crate) fn boost_pads(&mut self) {
        if !self.boost_on() {
            return;
        }
        self.boost_sync();
        if self.pz.boost.pads.is_empty() {
            return;
        }
        let tick = self.tick;
        let mut balls: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].alive && self.players[k].h >= 0 && !self.players[k].spare).collect();
        balls.sort_by_key(|&k| self.players[k].id);
        for pi in 0..self.pz.boost.pads.len() {
            if self.pz.boost.back[pi] > tick {
                continue;
            }
            let pd = self.pz.boost.pads[pi].clone();
            let r = if pd.big { BIG_R } else { SMALL_R };
            for &k in &balls {
                let h = self.players[k].h;
                if self.flying(k) || !self.sim.bodies[h as usize].active || self.players[k].pw.boost >= FULL {
                    continue;
                }
                let b = self.sim.body(h);
                let (dx, dy) = (b.px - pd.x, b.py - pd.y);
                if dx * dx + dy * dy > r * r {
                    continue;
                }
                let m = &mut self.players[k].pw.boost;
                *m = if pd.big { FULL } else { FULL.min(*m + SMALL) };
                self.pz.boost.back[pi] = tick + if pd.big { BIG_BACK } else { SMALL_BACK };
                break;
            }
        }
    }
    /// boost_pads_json written straight as text under "boostPads" (statemsg.rs state_write)
    pub(crate) fn boost_pads_w(&self, s: &mut super::statemsg::Obj) {
        if !self.boost_on() {
            return;
        }
        if self.pz.boost.synced && self.pz.boost.marks == self.map_def["marks"] {
            if !self.pz.boost.back.is_empty() {
                s.set("boostPads", &self.pz.boost.back);
            }
        } else {
            let n = pads_of(&self.map_def).len();
            if n > 0 {
                use super::statemsg::JsonWrite;
                super::statemsg::arr(s.key("boostPads"), 0..n, |o, _| 0u32.json_write(o));
            }
        }
    }
    /// GameState.boostPads (BoostKeeper.wire): the tick each pad is back; None without Boost or pads
    pub(crate) fn boost_pads_json(&self) -> Option<Value> {
        if !self.boost_on() {
            return None;
        }
        let pads = if self.pz.boost.synced && self.pz.boost.marks == self.map_def["marks"] { self.pz.boost.back.clone() } else { vec![0; pads_of(&self.map_def).len()] };
        (!pads.is_empty()).then(|| json!(pads))
    }
    /// the snapshot's boost block's body (BoostKeeper.tag: every ball with a body, its meter); None without Boost
    pub(crate) fn boost_block(&self) -> Option<Vec<u8>> {
        if !self.boost_on() {
            return None;
        }
        let out: Vec<u8> = self.players.iter().filter(|p| p.h >= 0).flat_map(|p| [p.id, p.pw.boost.min(255) as u8]).collect();
        (!out.is_empty()).then_some(out)
    }
}
