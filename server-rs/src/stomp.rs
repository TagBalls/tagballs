//! Stomp (shared/rules.ts `stomp`, MapDef.stomp): land on someone's head to pop them. A private game's host rule (Map
//! default, Off, Pop, Bounce only) or the map's own default (1 Pop, 2 Bounce only); gravity maps only in this version,
//! off everywhere else and in public games, so every recorded game plays as before.
//! Room.touch asks `stomp_touch` after the height check and before the modes' own touch rules: a ball falling at 1.5
//! tiles/s or more onto another's top (`stomp_on`, the Boss fight's landing test, dungeon.rs) pops it (Pop, where a
//! touch can pop) or stuns it 30 ticks and pushes it down (Bounce only, and in games where touches never pop:
//! Knockout, Light trails, Eggball, Hangout, mini-games, Race, Tagging off). In Infection a zombie's stomp turns a
//! survivor. The stomper bounces up. One stomp per 12 ticks per stomper; none on a ball in its first 120 ticks after a
//! spawn; teammates only in a Free for all (mayTag). Works with collisions Off: the touch is still reported.
//! The page gets the pop as usual (cause "stomp") and a `stomp` event for the squash frame.
use super::*;
use serde_json::Value;

/// falling at least this fast (tiles/s, down positive, the speed before the step) to stomp
pub const STOMP_MIN_VY: f64 = 1.5;
/// the stomper's speed up after a stomp (tiles/s)
pub const STOMP_UP: f64 = 11.0;
/// Bounce only: the stomped ball's stun (ticks) and its push down (tiles/s)
pub const STOMP_STUN: u32 = 30;
pub const STOMP_PUSH: f64 = 4.0;
/// one stomp per this many ticks per stomper
pub const STOMP_EVERY: u32 = 12;
/// no stomp on a ball this many ticks after its spawn
pub const STOMP_GRACE: u32 = 120;

/// stompOn: a ball at (px, py) falling (pvy, the speed before the step, down positive) lands on the top half of
/// another at (fx, fy): above it by 0.45 of its radius and within reach of both radii
pub fn stomp_on(px: f64, py: f64, pvy: f64, pr: f64, fx: f64, fy: f64, fr: f64) -> bool {
    if pvy < STOMP_MIN_VY {
        return false;
    }
    let (dx, dy) = (px - fx, py - fy);
    if dy > -fr * 0.45 {
        return false;
    }
    let g = pr + fr + 0.12;
    dx * dx + dy * dy < g * g
}

/// What a stomp does (rules.ts STOMP_NAMES, by PICKED order: Map default, Off, Pop, Bounce only)
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum StompMode {
    Off,
    Pop,
    Bounce,
}

/// the host's pick, else the map's own (MapDef.stomp: 1 Pop, 2 Bounce only), else off
pub fn stomp_mode(rules: &Value, def: &Value) -> StompMode {
    match rules["stomp"].as_f64().unwrap_or(0.0) as i64 {
        1 => return StompMode::Off,
        2 => return StompMode::Pop,
        3 => return StompMode::Bounce,
        _ => {}
    }
    match def["stomp"].as_i64() {
        Some(1) => StompMode::Pop,
        Some(2) => StompMode::Bounce,
        _ => StompMode::Off,
    }
}

/// the room's: each ball's last spawn and its next allowed stomp, by id (only kept while Stomp is on)
#[derive(Clone, Debug, Default)]
pub struct StompBooks {
    pub spawned: Vec<(u8, u32)>,
    pub next: Vec<(u8, u32)>,
}
fn put(list: &mut Vec<(u8, u32)>, id: u8, t: u32) {
    match list.iter_mut().find(|x| x.0 == id) {
        Some(x) => x.1 = t,
        None => list.push((id, t)),
    }
}
fn get(list: &[(u8, u32)], id: u8) -> Option<u32> {
    list.iter().find(|x| x.0 == id).map(|x| x.1)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a private game on a gravity map: the host's pick or the map's; off everywhere else
    pub(crate) fn stomp_mode(&self) -> StompMode {
        if !self.is_private || self.grav.is_none() {
            return StompMode::Off;
        }
        stomp_mode(&self.settings["rules"], self.map_def())
    }
    /// Room.spawn: the ball's spawn tick, for the grace after it
    pub(crate) fn stomp_spawned(&mut self, i: usize) {
        if self.stomp_mode() == StompMode::Off {
            return;
        }
        let (id, t) = (self.players[i].id, self.tick);
        put(&mut self.stomp.spawned, id, t);
    }
    /// could this touch pop anyone at all (the touch rules below Room.touch's mode branches)?
    fn stomp_pops(&self) -> bool {
        self.tagging_on() && self.eggs.egg.is_none() && !self.hang_no_tag() && self.infect.is_none() && self.trails.is_none() && self.knock.is_none() && self.mini.is_none() && !self.race_touch()
    }
    /// Room.touch, after mayTag and the height check: one ball landing on the other's head. True when it was a stomp
    /// (the touch is then the stomp's, nothing else); false leaves the touch to the usual rules.
    pub(crate) fn stomp_touch(&mut self, ia: usize, ib: usize) -> bool {
        let mode = self.stomp_mode();
        if mode == StompMode::Off {
            return false;
        }
        let (ha, hb) = (self.players[ia].h, self.players[ib].h);
        if ha < 0 || hb < 0 {
            return false;
        }
        let t = self.tick;
        let pos = |r: &Room, h: i32| {
            let b = r.sim.body(h);
            (b.px, b.py)
        };
        let ((ax, ay), (bx, by)) = (pos(self, ha), pos(self, hb));
        let (ra, rb) = (self.radius_of(ia), self.radius_of(ib));
        let (top, bot) = if stomp_on(ax, ay, self.players[ia].pvy, ra, bx, by, rb) {
            (ia, ib)
        } else if stomp_on(bx, by, self.players[ib].pvy, rb, ax, ay, ra) {
            (ib, ia)
        } else {
            return false;
        };
        let (tid, bid) = (self.players[top].id, self.players[bot].id);
        // (none on a ball just spawned, and one stomp per STOMP_EVERY ticks per stomper)
        if get(&self.stomp.spawned, bid).is_some_and(|s| t < s + STOMP_GRACE) || get(&self.stomp.next, tid).is_some_and(|n| t < n) {
            return false;
        }
        put(&mut self.stomp.next, tid, t + STOMP_EVERY);
        // (Infection: a zombie's stomp turns a survivor, infect.rs; any other stomp there only squashes)
        let turned = self.infect.is_some() && self.infect_stomp(top, bot);
        let popped = !turned && mode == StompMode::Pop && self.stomp_pops() && {
            self.tag(bot, top, "stomp", false);
            !self.players[bot].alive
        };
        if !turned && !popped && self.players[bot].alive {
            let p = &mut self.players[bot];
            p.stun = p.stun.max(STOMP_STUN);
            let h = p.h;
            let (vx, vy) = (self.sim.body(h).vx, self.sim.body(h).vy.max(STOMP_PUSH));
            self.sim.set_velocity(h, vx, vy);
        }
        if self.players[top].alive && self.players[top].h >= 0 {
            let h = self.players[top].h;
            let vx = self.sim.body(h).vx;
            self.sim.set_velocity(h, vx, -STOMP_UP);
        }
        self.events.push(Event::Json(format!("{{\"k\":\"stomp\",\"id\":{bid},\"by\":{tid},\"pop\":{popped}}}")));
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    const R: f64 = 0.5;
    #[test]
    fn falling_from_above() {
        // (straight above, touching, falling fast: a stomp)
        assert!(stomp_on(0.0, -0.95, 3.0, R, 0.0, 0.0, R));
        // (a little to the side, still on the top half)
        assert!(stomp_on(0.4, -0.8, 3.0, R, 0.0, 0.0, R));
    }
    #[test]
    fn rising_or_slow_is_not() {
        assert!(!stomp_on(0.0, -0.95, -2.0, R, 0.0, 0.0, R));
        assert!(!stomp_on(0.0, -0.95, 0.0, R, 0.0, 0.0, R));
        assert!(!stomp_on(0.0, -0.95, STOMP_MIN_VY - 0.01, R, 0.0, 0.0, R));
        assert!(stomp_on(0.0, -0.95, STOMP_MIN_VY, R, 0.0, 0.0, R));
    }
    #[test]
    fn side_and_below_are_not() {
        // (side by side on the same row, falling together)
        assert!(!stomp_on(1.0, 0.0, 3.0, R, 0.0, 0.0, R));
        // (only a little higher: under 0.45 r above)
        assert!(!stomp_on(0.95, -0.2, 3.0, R, 0.0, 0.0, R));
        // (below, falling away)
        assert!(!stomp_on(0.0, 0.95, 3.0, R, 0.0, 0.0, R));
        // (above but out of reach)
        assert!(!stomp_on(0.0, -1.5, 3.0, R, 0.0, 0.0, R));
    }
    #[test]
    fn modes() {
        let none = json!({});
        assert_eq!(stomp_mode(&none, &none), StompMode::Off);
        assert_eq!(stomp_mode(&none, &json!({ "stomp": 1 })), StompMode::Pop);
        assert_eq!(stomp_mode(&none, &json!({ "stomp": 2 })), StompMode::Bounce);
        assert_eq!(stomp_mode(&json!({ "stomp": 1 }), &json!({ "stomp": 1 })), StompMode::Off);
        assert_eq!(stomp_mode(&json!({ "stomp": 2 }), &none), StompMode::Pop);
        assert_eq!(stomp_mode(&json!({ "stomp": 3 }), &json!({ "stomp": 1 })), StompMode::Bounce);
    }
}
