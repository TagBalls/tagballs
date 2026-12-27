//! Tilt switches and the Tilt item (shared/tiltSwitch.ts, server/tiltRoom.ts): a free object of kind 'tilt' is a round
//! pad pointing its arrow; a ball rolling onto it (on the floor, on its layer, centre within TILT_SW.reach, not on it
//! last tick) presses it, and after a short creak (TILT_SW.lead) the whole floor tilts that way: every ball on the floor
//! gains a steady push (physics.ts tiltPushWay, in the step after Tilt maze's push) until the tilt ends (its secs; 0:
//! until pressed again). Its params: k the push (a multiple of TILT.accel), secs, cd (the rest before it can be pressed
//! again), way 'arrow', 'cycle' (a quarter turn clockwise each press) or 'roll' (the way the ball rolled onto it). One
//! tilt at a time: a new press replaces the one on, which keeps pushing through the creak. The Tilt item (items.rs)
//! tilts the floor the way the ball faces for TILT_SW.item.secs. The tilt rides the state (GameState.tiltSw). Presses
//! after the air step (TiltKeeper.afterAir), only while the game is playing; a new game levels the floor.
use super::Room;
use serde_json::{json, Value};

/// tiltSwitch.ts TILT_SW: ticks from a press to the tilt; how close a ball's centre comes to press one (tiles); the
/// Tilt item's seconds and push (a multiple of TILT.accel)
const LEAD: u32 = 12;
const REACH: f64 = 0.6;
const ITEM_SECS: f64 = 4.0;
const ITEM_K: f64 = 1.25;
/// shared/minis/tilt.ts TILT.accel (tiles/s²)
const TILT_ACCEL: f64 = 2.6;
/// tiltSwitch.ts TILT_PUSHES
const PUSHES: [f64; 4] = [0.5, 1.0, 1.5, 2.0];
/// constants.ts KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;

/// tiltSwitch.ts TiltPad: where, its layer, its arrow (degrees), push (tiles/s²), ticks (0: a toggle), rest ticks, way
#[derive(Clone, Debug)]
pub struct TiltPad {
    pub x: f64,
    pub y: f64,
    pub l: u8,
    pub ang: f64,
    pub a: f64,
    pub secs: u32,
    pub cd: u32,
    /// 0 arrow, 1 cycle, 2 roll
    pub way: u8,
}
/// tiltSwitch.ts TiltNow: the way (a unit vector), the push, the tick it starts, the tick it ends (0: until pressed
/// again), the switch (-1: a Tilt item), who did it; and the tilt it replaced, still pushing until its own starts (px,
/// py, pa, pto)
#[derive(Clone, Debug, PartialEq)]
pub struct TiltNow {
    pub x: f64,
    pub y: f64,
    pub a: f64,
    pub from: u32,
    pub to: u32,
    pub pad: i32,
    pub by: u8,
    pub prev: Option<(f64, f64, f64, u32)>,
}
/// tiltRoom.ts TiltKeeper: the map's switches, the tick each can be pressed again, presses so far, the (switch, ball)
/// pairs on a switch last tick, the tilt now
#[derive(Clone, Debug, Default)]
pub struct TiltRoom {
    pub pads: Vec<TiltPad>,
    rest: Vec<u32>,
    turns: Vec<u32>,
    on: Vec<(usize, u8)>,
    objs: Value,
    synced: bool,
    at: u32,
    pub now: Option<TiltNow>,
}

/// tiltSwitch.ts tiltPadSettings on a switch's cleaned params: push, seconds, rest, way
fn settings(p: &serde_json::Map<String, Value>) -> (f64, f64, f64, u8) {
    let int = |k: &str, max: f64, d: f64| p.get(k).and_then(|v| v.as_f64()).filter(|x| x.fract() == 0.0 && *x >= 0.0 && *x <= max).unwrap_or(d);
    let k = p.get("k").and_then(|v| v.as_f64()).filter(|k| PUSHES.contains(k)).unwrap_or(1.0);
    let way = match p.get("way").and_then(|v| v.as_str()) {
        Some("cycle") => 1,
        Some("roll") => 2,
        _ => 0,
    };
    (k, int("secs", 30.0, 6.0), int("cd", 30.0, 2.0), way)
}
/// tiltSwitch.ts tiltPadsOf: the map's switches in object order (cleaned as objects.ts readObjects does)
pub fn pads_of(def: &Value) -> Vec<TiltPad> {
    crate::objects::read_objects(def)
        .into_iter()
        .filter(|o| o.kind == "tilt")
        .map(|o| {
            let (k, secs, cd, way) = settings(&o.params);
            TiltPad { x: o.x, y: o.y, l: o.layer as u8, ang: o.angle, a: TILT_ACCEL * k, secs: crate::room::js_round(secs * 60.0) as u32, cd: crate::room::js_round(cd * 60.0) as u32, way }
        })
        .collect()
}
/// does a map have tilt switches (tiltSwitch.ts hasTiltPads)
pub fn has_pads(def: &Value) -> bool {
    def["objects"].as_array().map_or(false, |a| a.iter().any(|o| o["kind"] == "tilt"))
}
/// tiltSwitch.ts unitOfDeg: a direction in degrees to a unit vector, to the nearest 1/1000 (-0 as 0)
fn unit_of_deg(deg: f64) -> (f64, f64) {
    let r = (deg * std::f64::consts::PI) / 180.0;
    let q = |v: f64| {
        let x = crate::room::js_round(v * 1000.0) / 1000.0;
        if x == 0.0 { 0.0 } else { x }
    };
    (q(crate::jsmath::cos(r)), q(crate::jsmath::sin(r)))
}
/// tiltSwitch.ts tiltOn
fn tilt_on(t: &TiltNow, tick: u32) -> bool {
    tick >= t.from && (t.to == 0 || tick < t.to)
}
/// tiltSwitch.ts tiltPushAt: the push on the floor at a tick, (x, y, push), or None (level)
pub fn push_at(t: Option<&TiltNow>, tick: u32) -> Option<(f64, f64, f64)> {
    let t = t?;
    if tilt_on(t, tick) {
        return Some((t.x, t.y, t.a));
    }
    match t.prev {
        Some((px, py, pa, pto)) if pa != 0.0 && tick < t.from && (pto == 0 || tick < pto) => Some((px, py, pa)),
        _ => None,
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// TiltKeeper.sync: the map's switches again when its objects changed (a new map, an edit), every switch ready,
    /// the floor level
    fn tilt_sw_sync(&mut self) {
        if self.pz.tilt.synced && (self.pz.tilt.at == self.tick || self.pz.tilt.objs == self.map_def["objects"]) {
            self.pz.tilt.at = self.tick;
            return;
        }
        let pads = pads_of(&self.map_def);
        let r = &mut self.pz.tilt;
        r.at = self.tick;
        r.synced = true;
        r.objs = self.map_def["objects"].clone();
        r.rest = vec![0; pads.len()];
        r.turns = vec![0; pads.len()];
        r.pads = pads;
        r.on.clear();
        r.now = None;
    }
    /// TiltKeeper.reset: a new game, the floor level, every switch ready
    pub(crate) fn tilt_sw_reset(&mut self) {
        self.tilt_sw_sync();
        let r = &mut self.pz.tilt;
        r.rest.iter_mut().for_each(|x| *x = 0);
        r.turns.iter_mut().for_each(|x| *x = 0);
        r.on.clear();
        r.now = None;
    }
    /// TiltKeeper.start: a tilt from LEAD ticks on, the one on now pushing through the creak until it would have ended
    fn tilt_sw_start(&mut self, x: f64, y: f64, a: f64, ticks: u32, pad: i32, by: u8) {
        let t = self.tick;
        let from = t + LEAD;
        let was = self.pz.tilt.now.take();
        let prev = push_at(was.as_ref(), t + 1);
        let pto = match (&prev, &was) {
            (Some(_), Some(w)) => if t + 1 < w.from { w.prev.map_or(0, |p| p.3) } else { w.to },
            _ => 0,
        };
        self.pz.tilt.now = Some(TiltNow { x, y, a, from, to: if ticks != 0 { from + ticks } else { 0 }, pad, by, prev: prev.map(|p| (p.0, p.1, p.2, pto)) });
    }
    /// TiltKeeper.afterAir, after the air step: a finished tilt goes, then while playing each switch is pressed by the
    /// balls on the floor that rolled onto it this tick (switches in order, balls in id order)
    pub(crate) fn tilt_sw_after_air(&mut self) {
        // (a map without switches and no Tilt item's tilt on: nothing to do, whatever sync would read)
        if self.pz.tilt.now.is_none() && !has_pads(&self.map_def) {
            self.pz.tilt.on.clear();
            return;
        }
        self.tilt_sw_sync();
        let t = self.tick;
        if self.pz.tilt.now.as_ref().map_or(false, |n| n.to != 0 && t >= n.to) {
            self.pz.tilt.now = None;
        }
        if self.pz.tilt.pads.is_empty() || self.phase != super::PHASE_PLAYING {
            self.pz.tilt.on.clear();
            return;
        }
        let was = std::mem::take(&mut self.pz.tilt.on);
        let mut balls: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].alive && self.players[k].h >= 0 && !self.flying(k)).collect();
        balls.sort_by_key(|&k| self.players[k].id);
        for i in 0..self.pz.tilt.pads.len() {
            let (px, py, pl) = { let pd = &self.pz.tilt.pads[i]; (pd.x, pd.y, pd.l) };
            for &k in &balls {
                let b = self.sim.body(self.players[k].h);
                if self.floor_of(k) != pl || (b.px - px).powi(2) + (b.py - py).powi(2) > REACH * REACH {
                    continue;
                }
                let key = (i, self.players[k].id);
                self.pz.tilt.on.push(key);
                if was.contains(&key) || t < self.pz.tilt.rest[i] {
                    continue;
                }
                self.tilt_sw_press(i, k);
            }
        }
    }
    /// TiltKeeper.press: the switch rests, a toggle that's on goes level, else the floor tilts its way
    fn tilt_sw_press(&mut self, i: usize, k: usize) {
        let t = self.tick;
        let pd = self.pz.tilt.pads[i].clone();
        self.pz.tilt.rest[i] = t + pd.cd.max(LEAD + 1);
        if pd.secs == 0 {
            if let Some(n) = self.pz.tilt.now.as_mut().filter(|n| n.pad == i as i32 && (n.to == 0 || n.to > t)) {
                n.to = (n.from + 1).max(t + LEAD);
                return;
            }
        }
        let mut ang = pd.ang;
        if pd.way == 1 {
            ang += 90.0 * self.pz.tilt.turns[i] as f64;
            self.pz.tilt.turns[i] += 1;
        } else if pd.way == 2 {
            let b = self.sim.body(self.players[k].h);
            if crate::room::js_hypot(b.vx, b.vy) > 0.3 {
                ang = crate::room::js_round(((crate::jsmath::atan2(b.vy, b.vx) * 180.0) / std::f64::consts::PI) / 90.0) * 90.0;
            }
        }
        let (x, y) = unit_of_deg(ang);
        let id = self.players[k].id;
        self.tilt_sw_start(x, y, pd.a, pd.secs, i as i32, id);
    }
    /// TiltKeeper.item: the Tilt item tilts the floor the way the ball faces (it rolls, else its keys, else down)
    pub(crate) fn tilt_sw_item(&mut self, k: usize, keys: u32) {
        let h = self.players[k].h;
        if h < 0 {
            return;
        }
        let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
        let ang = if crate::room::js_hypot(vx, vy) > 0.5 {
            (crate::jsmath::atan2(vy, vx) * 180.0) / std::f64::consts::PI
        } else {
            let ux = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
            let uy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
            if ux != 0.0 || uy != 0.0 { (crate::jsmath::atan2(uy, ux) * 180.0) / std::f64::consts::PI } else { 90.0 }
        };
        let (x, y) = unit_of_deg(crate::room::js_round(ang));
        let id = self.players[k].id;
        self.tilt_sw_start(x, y, TILT_ACCEL * ITEM_K, crate::room::js_round(ITEM_SECS * 60.0) as u32, -1, id);
    }
    /// physics.ts tiltPushWay, in the step after Tilt maze's push: every ball on the floor (active, not in the air, not
    /// in a cannon, not frozen) gains the tilt's push its way
    pub(crate) fn tilt_sw_push(&mut self) {
        let Some((dx, dy, accel)) = push_at(self.pz.tilt.now.as_ref(), self.tick) else { return };
        let a = accel * (1.0 / 60.0);
        for k in 0..self.players.len() {
            let h = self.players[k].h;
            if h < 0 || !self.sim.body(h).active || self.airborne(k) || self.in_cannon(k) || self.players[k].frozen > 0 {
                continue;
            }
            let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy);
            self.sim.set_velocity(h, vx + dx * a, vy + dy * a);
        }
    }
    /// tilt_sw_json written straight as text under "tiltSw" (statemsg.rs state_write)
    pub(crate) fn tilt_sw_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::Jn;
        let Some(n) = self.pz.tilt.now.as_ref() else { return };
        s.obj("tiltSw", |v| {
            v.set("x", &Jn(n.x));
            v.set("y", &Jn(n.y));
            v.set("a", &Jn(n.a));
            v.set("from", &n.from);
            v.set("to", &n.to);
            v.set("pad", &n.pad);
            v.set("by", &n.by);
            if let Some((px, py, pa, pto)) = n.prev {
                v.set("px", &Jn(px));
                v.set("py", &Jn(py));
                v.set("pa", &Jn(pa));
                v.set("pto", &pto);
            }
        });
    }
    /// GameState.tiltSw (TiltKeeper.wire): the tilt now, None when level
    pub(crate) fn tilt_sw_json(&self) -> Option<Value> {
        let n = self.pz.tilt.now.as_ref()?;
        let jn = super::statemsg::jn;
        let mut v = json!({ "x": jn(n.x), "y": jn(n.y), "a": jn(n.a), "from": n.from, "to": n.to, "pad": n.pad, "by": n.by });
        if let Some((px, py, pa, pto)) = n.prev {
            v["px"] = jn(px);
            v["py"] = jn(py);
            v["pa"] = jn(pa);
            v["pto"] = json!(pto);
        }
        Some(v)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn units_and_pushes() {
        // (unitOfDeg: to 1/1000, no -0)
        assert_eq!(unit_of_deg(0.0), (1.0, 0.0));
        assert_eq!(unit_of_deg(90.0), (0.0, 1.0));
        assert_eq!(unit_of_deg(45.0), (0.707, 0.707));
        assert_eq!(unit_of_deg(180.0).1.to_bits(), 0f64.to_bits());
        // (the switch's settings, as cleanTiltParams left them)
        let d = serde_json::json!({ "tiles": ["#####", "#...#", "#####"], "objects": [{ "id": "a", "kind": "tilt", "x": 2, "y": 1, "angle": 90, "params": { "k": 2, "secs": 0, "way": "roll" } }, { "id": "b", "kind": "tilt", "x": 3, "y": 1, "angle": 0 }] });
        let p = pads_of(&d);
        assert_eq!(p.len(), 2);
        assert_eq!((p[0].a, p[0].secs, p[0].cd, p[0].way), (5.2, 0, 120, 2));
        assert_eq!((p[1].a, p[1].secs, p[1].way), (2.6, 360, 0));
        // (a tilt that replaced one still on keeps that one's push until its own starts)
        let t = TiltNow { x: 1.0, y: 0.0, a: 2.6, from: 20, to: 0, pad: 0, by: 1, prev: Some((0.0, 1.0, 3.25, 0)) };
        assert_eq!(push_at(Some(&t), 19), Some((0.0, 1.0, 3.25)));
        assert_eq!(push_at(Some(&t), 20), Some((1.0, 0.0, 2.6)));
        let t2 = TiltNow { prev: Some((0.0, 1.0, 3.25, 15)), ..t };
        assert_eq!(push_at(Some(&t2), 15), None);
    }
}
