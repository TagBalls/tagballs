use super::*;
use crate::sim::DT;

/// the feel this build plays on a gravity map with Thrusters (3 from thrust-feel-3; THRUST_FEEL=2 is the control)
pub const FEEL: u32 = 3;
/// version 3: the heading follows the flight above this speed in the air (tiles/s); a push burns fuel every this many
/// ticks (2: twice version 2's flying time on the same tank)
pub(crate) const HEAD_MIN: f64 = 2.0;
pub(crate) const BURN_EVERY: u32 = 2;
/// version 2: Up's push over gravity, the fastest rise it pushes to (tiles/s), the catch of a fall past gravity (tiles/s²)
pub(crate) const UP: f64 = 1.6;
pub(crate) const UP_MAX: f64 = 9.0;
pub(crate) const CATCH: f64 = 30.0;
/// the side push (tiles/s²), the fastest it pushes to (tiles/s), the brake against the way the ball goes and with no side
/// key in the air (tiles/s²: from SIDE_MAX, stopped in SIDE_MAX² / 2 BRAKE = 1 tile)
pub(crate) const SIDE_ACC: f64 = 18.0;
pub(crate) const SIDE_MAX: f64 = 8.0;
pub(crate) const BRAKE: f64 = 32.0;
/// the drawn lean (rad) toward the side pushed, its spring (1/s²) and damping (1/s: critical)
pub(crate) const LEAN: f64 = 0.5;
const SPRING: f64 = 120.0;
const DAMP: f64 = 22.0;

/// compare's and goldens' THRUST_FEEL=<n>: the room plays feel n whatever its phys says (0: unset; a control)
pub static FORCE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// the feel a room on a server plays (no thrustFeel in its phys): FORCE, else FEEL
pub fn server_feel() -> u32 {
    let f = FORCE.load(std::sync::atomic::Ordering::Relaxed);
    if f != 0 {
        f
    } else {
        FEEL
    }
}
/// the feel a room plays: its phys's thrustFeel (the page's predictor), else server_feel
pub fn feel_of(ph: &Value) -> u32 {
    ph["thrustFeel"].as_f64().filter(|v| v.is_finite() && *v >= 1.0).map_or_else(server_feel, |v| v as u32)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the thrust feel this room plays (gravity maps with Thrusters)
    pub(crate) fn thrust_feel(&self) -> u32 {
        feel_of(&self.next.base["phys"])
    }
    /// version 2's thrusters for ball i this tick (abilities.rs ability_input calls it on a gravity map): fuel, the push,
    /// the sideways air brake, the drawn heading; version 3's where the room plays it (no air brake, the heading along
    /// the flight, the slower burn; its ground jump is ability_input's)
    pub(crate) fn thrust_feel2(&mut self, i: usize, keys: u32, stunned: bool, fuel_on: bool, tick: u32) {
        let v3 = self.thrust_feel() >= 3;
        let h = self.players[i].h;
        let held = |k: u32| if !stunned && keys & k != 0 { 1.0 } else { 0.0 };
        let mut ux = held(crate::sim::KEY_RIGHT) - held(crate::sim::KEY_LEFT);
        let mut up = held(crate::sim::KEY_UP) != 0.0;
        let grounded = self.is_grounded(h, 1.0);
        let g = self.world_g();
        let g = if g != 0.0 { g } else { 11.0 };
        let (vx0, vy0) = { let b = self.sim.body(h); (b.vx, b.vy) };
        let s = self.players[i].pw.ab.as_mut().unwrap();
        if fuel_on && s.fuel <= 0.0 {
            ux = 0.0;
            up = false;
        }
        // (the pushes: each burns a unit of fuel on a tick it pushes; held at top speed, nothing pushes)
        let (mut vx, mut vy) = (vx0, vy0);
        let (mut side_on, mut up_on) = (false, false);
        if ux != 0.0 {
            if vx * ux < 0.0 {
                vx += ux * BRAKE * DT;
                side_on = true;
            } else if vx * ux < SIDE_MAX {
                vx = ux * SIDE_MAX.min(vx * ux + SIDE_ACC * DT);
                side_on = true;
            }
        } else if !v3 && !grounded && !(fuel_on && s.fuel <= 0.0) {
            // (version 3: no brake here, the ball keeps the way it was going)
            let d = BRAKE * DT;
            vx = if vx.abs() <= d { 0.0 } else { vx - vx.signum() * d };
        }
        if up {
            if vy > 0.0 {
                vy = (vy - (g + CATCH) * DT).max(-UP_MAX);
                up_on = true;
            } else if vy > -UP_MAX {
                vy = (vy - UP * g * DT).max(-UP_MAX);
                up_on = true;
            }
        }
        if fuel_on {
            let burn = (if side_on { 1.0 } else { 0.0 }) + (if up_on { 1.0 } else { 0.0 });
            if burn != 0.0 {
                // (version 3: a push tick burns 1 / BURN_EVERY of its unit, so the tank lasts BURN_EVERY times as long
                // whatever ticks the pushes fall on; the first draft burned on every BURN_EVERY-th room tick only, and
                // pushes on the other ticks alone burned nothing. 0.5 is exact in binary: the same on every machine. A
                // pushing tick never refills)
                let _ = tick;
                s.fuel = (s.fuel - if v3 { burn / BURN_EVERY as f64 } else { burn }).max(0.0);
            } else {
                s.fuel = super::abilities::THRUST_FUEL.min(s.fuel + if grounded { super::abilities::THRUST_REFILL_GROUND } else if tick % super::abilities::THRUST_REFILL_AIR == 0 { 1.0 } else { 0.0 });
            }
        }
        // (the drawn heading: a lean toward the side pushed, sprung back upright; the flames where a push is)
        if v3 {
            // (version 3: toward the way it flies, the short way round, kept within a turn; upright on the ground, held
            // when slow in the air)
            let sp = super::js_hypot(vx, vy);
            let want = if grounded { 0.0 } else if sp > HEAD_MIN { crate::jsmath::atan2(vx, -vy) } else { s.th };
            let d = crate::sim::wrap_pi(want - s.th);
            let al = d * SPRING - s.tw * DAMP;
            s.tw = fround(s.tw + al * DT);
            s.th = fround(crate::sim::wrap_pi(s.th + s.tw * DT));
        } else {
            let al = (ux * LEAN - s.th) * SPRING - s.tw * DAMP;
            s.tw = fround(s.tw + al * DT);
            s.th = fround(s.th + s.tw * DT);
        }
        s.thr = (if up_on || (side_on && ux > 0.0) { 1 } else { 0 }) | (if up_on || (side_on && ux < 0.0) { 2 } else { 0 });
        if vx != vx0 || vy != vy0 {
            self.sim.set_velocity(h, vx, vy);
        }
    }
}

use super::abilities::fround;

/// a map tile a ball can't fly through (a wall, a corner piece, spikes); off the map too
fn blocks(def: &serde_json::Value, x: i64, y: i64) -> bool {
    let Some(row) = (y >= 0).then(|| def["tiles"].get(y as usize)).flatten().and_then(|r| r.as_str()) else { return true };
    match (x >= 0).then(|| row.as_bytes().get(x as usize)).flatten() {
        None => true,
        Some(c) => matches!(c, b'#' | b'*' | b'1'..=b'9'),
    }
}
/// the cells from x0 to x1 and y0 to y1 (tiles) all free
fn free(def: &serde_json::Value, x0: f64, x1: f64, y0: f64, y1: f64) -> bool {
    let (xa, xb) = (f64::floor(x0.min(x1)) as i64, f64::floor(x0.max(x1)) as i64);
    let (ya, yb) = (f64::floor(y0.min(y1)) as i64, f64::floor(y0.max(y1)) as i64);
    (ya..=yb).all(|y| (xa..=xb).all(|x| !blocks(def, x, y)))
}
/// (the bots' side, brain_rs s2_abil.rs calls it) a bot's Thrusters keys on a gravity map in feel 2 (thrustfeel.rs: Left and Right push that way, Up lifts, taps hold
/// height): for the flag it wants, the nearest height clear all the way there, climbed or dropped to where the way
/// there is clear (else it backs off from under what is in the way), flown along at full speed, then down onto the
/// flag; with no flag, the way its brain says at the height it is (Up while falling)
pub fn fly2(def: &serde_json::Value, b: (f64, f64, f64, f64), goal: Option<(f64, f64)>, dx: f64, up: bool) -> i64 {
    let (_, _, vx, vy) = b;
    let (vxd, vyd) = fly2_plan(def, b, goal, dx, up);
    let mut out = 0;
    if vxd - vx > 0.5 {
        out |= crate::sim::KEY_RIGHT as i64;
    } else if vxd - vx < -0.5 {
        out |= crate::sim::KEY_LEFT as i64;
    }
    if vy - vyd > 0.3 {
        out |= crate::sim::KEY_UP as i64;
    }
    out
}
/// fly2's wish: the velocity it steers for
pub(crate) fn fly2_plan(def: &serde_json::Value, b: (f64, f64, f64, f64), goal: Option<(f64, f64)>, dx: f64, up: bool) -> (f64, f64) {
    let (qx, qy, _, _) = b;
    match goal {
        None => (dx * 8.0, if up { -4.0 } else { 0.0 }),
        Some((tx, ty)) if (tx - qx).abs() < 1.5 => (((tx - qx) * 2.5).clamp(-6.0, 6.0), ((ty - qy) * 2.5).clamp(-5.0, 5.0)),
        Some((tx, _)) => {
            let way = if tx > qx { 1.0 } else { -1.0 };
            // (the nearest height clear all the way, above or below: a ball's centre a tile under the top of two free rows,
            // so half a tile of bob either way stays clear; no fuel on climbing past it)
            let r0 = f64::floor(qy) - 1.0;
            let d = (0..=60).map(|k| r0 + (if k % 2 == 1 { -((k + 1) / 2) } else { k / 2 }) as f64 + 1.0 - qy).find(|&d| free(def, qx - way * 0.5, tx, qy + d - 0.8, qy + d + 0.8));
            match d {
                Some(d) if d.abs() < 0.3 => (way * SIDE_MAX, d * 2.5),
                // (on the way there too while the next two tiles ahead are clear from here to that height: a diagonal costs
                // no more fuel than a straight climb once at top speed)
                Some(d) if free(def, qx - 0.5, qx + 0.5, qy + d.min(0.0) - 0.8, qy + d.max(0.0) + 0.8) => {
                    let on = free(def, qx, qx + way * 2.5, qy + d.min(0.0) - 0.8, qy + d.max(0.0) + 0.8);
                    (if on { way * SIDE_MAX } else { 0.0 }, (d * 2.5).clamp(-UP_MAX, UP_MAX))
                }
                Some(_) => (-way * 4.0, 0.0),
                None => (way * SIDE_MAX, -4.0),
            }
        }
    }
}


#[cfg(test)]
mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    const W: usize = 60;
    const H: usize = 40;

    /// an open sky box W x H (gravity 11, Thrusters, fuel as given) with `pillars` (x, gap row): a wall column from floor
    /// to ceiling but for a 2-tile gap from that row; `top_down`: no gravity
    fn sky(pillars: &[(usize, usize)], fuel: bool, top_down: bool) -> Value {
        let mut g: Vec<Vec<char>> = (0..H).map(|y| (0..W).map(|x| if y == 0 || y == H - 1 || x == 0 || x == W - 1 { '#' } else { '.' }).collect()).collect();
        for &(x, gy) in pillars {
            for (y, row) in g.iter_mut().enumerate() {
                if y != gy && y != gy + 1 {
                    row[x] = '#';
                }
            }
        }
        g[H - 2][2] = 'r';
        g[H - 2][3] = 'b';
        let tiles: Vec<String> = g.into_iter().map(|r| r.into_iter().collect()).collect();
        let mut m = json!({ "id": "tf-lab", "name": "TF lab", "author": "test", "mode": "ctf", "gravity": 11, "abilities": { "set": "thrusters", "fuel": fuel }, "tiles": tiles });
        if top_down {
            m.as_object_mut().unwrap().remove("gravity");
        }
        m
    }
    fn base_of(map: &Value, feel: u32) -> Value {
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        b["phys"]["thrustFeel"] = feel.into();
        b
    }
    fn room_of(map: &Value, feel: u32) -> (Room, usize) {
        let b = base_of(map, feel);
        let mut room = Room::from_map(map, &b, &[1]).expect("map engine");
        room.is_private = true;
        room.start_countdown();
        room.phase_ends = room.tick + 1;
        for _ in 0..3000 {
            if room.phase == PHASE_PLAYING {
                break;
            }
            room.step();
        }
        room.step();
        let i = room.players.iter().position(|p| p.name == "A").unwrap();
        (room, i)
    }
    fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        room.sim.set_angular_velocity(h, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    /// x, y, vx, vy, the drawn heading
    fn st(room: &Room, i: usize) -> (f64, f64, f64, f64, f64) {
        let b = room.sim.body(room.players[i].h);
        (b.px, b.py, b.vx, b.vy, room.players[i].pw.ab.as_ref().map_or(0.0, |s| s.th))
    }
    fn tick(room: &mut Room, i: usize, keys: u32) -> (f64, f64, f64, f64, f64) {
        room.players[i].keys = keys;
        room.step();
        st(room, i)
    }

    /// the pilots: Direct presses the arrow keys toward where it wants to go (what a player tries first); Lander (feel 1
    /// only, the bots' way) leans the craft with one thruster, then lifts with both. `tx` None: no side wish (hold
    /// height only)
    #[derive(Clone, Copy, PartialEq, Debug)]
    enum Pilot {
        Direct,
        Lander,
    }
    fn fly(p: Pilot, s: (f64, f64, f64, f64, f64), tx: Option<f64>, ty: f64) -> u32 {
        let (x, y, vx, vy, th) = s;
        // (a wish 100 tiles off or more: full speed that way)
        let vxd = tx.map(|tx| if (tx - x).abs() >= 100.0 { (tx - x).signum() * 99.0 } else { ((tx - x) * 2.5).clamp(-6.0, 6.0) });
        let vyd = ((ty - y) * 2.5).clamp(-5.0, 5.0);
        let lift = vy - vyd > 0.3;
        match p {
            Pilot::Direct => {
                let mut k = if lift { KEY_UP } else { 0 };
                if let Some(vxd) = vxd {
                    if vxd - vx > 0.5 {
                        k |= KEY_RIGHT;
                    } else if vxd - vx < -0.5 {
                        k |= KEY_LEFT;
                    }
                }
                k
            }
            Pilot::Lander => {
                let aim = vxd.map_or(0.0, |vxd| ((vxd - vx) * 0.25).clamp(-0.9, 0.9));
                if th < aim - 0.12 {
                    KEY_LEFT
                } else if th > aim + 0.12 {
                    KEY_RIGHT
                } else if lift {
                    KEY_UP
                } else {
                    0
                }
            }
        }
    }
    fn changes(ks: &[u32]) -> usize {
        ks.windows(2).filter(|w| w[0] != w[1]).count()
    }

    /// (1) hold height in place 3 s from rest: the largest drift each way, the mean distance, key changes a second
    fn hover(feel: u32, p: Pilot) -> (f64, f64, f64, f64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
        let (mut mx, mut my, mut sum, mut ks) = (0.0f64, 0.0f64, 0.0, vec![]);
        let mut s = st(&room, i);
        for _ in 0..180 {
            let k = fly(p, s, Some(30.0), 20.0);
            ks.push(k);
            s = tick(&mut room, i, k);
            mx = mx.max((s.0 - 30.0).abs());
            my = my.max((s.1 - 20.0).abs());
            sum += super::super::js_hypot(s.0 - 30.0, s.1 - 20.0);
        }
        (mx, my, sum / 180.0, changes(&ks) as f64 / 3.0)
    }
    /// (1b) taps alone: Up on `on` of every `n` ticks for 3 s from rest, no side key: how far it rose (+) or fell, and
    /// the bob (largest minus smallest height over the last second)
    fn taps(feel: u32, on: u32, n: u32) -> (f64, f64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
        let (mut lo, mut hi) = (f64::INFINITY, f64::NEG_INFINITY);
        let mut s = st(&room, i);
        for t in 0..180u32 {
            s = tick(&mut room, i, if t % n < on { KEY_UP } else { 0 });
            if t >= 120 {
                lo = lo.min(s.1);
                hi = hi.max(s.1);
            }
        }
        (20.0 - s.1, hi - lo)
    }
    /// (2) a 6-tile square (right, up, left, down) from (25, 26): ticks for the lap (-1: not done in 20 s), the worst
    /// overshoot past a corner along its leg, the worst sideways miss on a leg
    fn square(feel: u32, p: Pilot) -> (i64, f64, f64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        let pts = [(25.0, 26.0), (31.0, 26.0), (31.0, 20.0), (25.0, 20.0), (25.0, 26.0)];
        place(&mut room, i, 25.0, 26.0, 0.0, 0.0);
        let (mut leg, mut over, mut miss) = (1usize, 0.0f64, 0.0f64);
        let mut s = st(&room, i);
        for t in 1..=1200i64 {
            let (a, b) = (pts[leg - 1], pts[leg]);
            s = tick(&mut room, i, fly(p, s, Some(b.0), b.1));
            let (dx, dy) = ((b.0 - a.0) / 6.0, (b.1 - a.1) / 6.0);
            miss = miss.max(((s.0 - a.0) * dy - (s.1 - a.1) * dx).abs());
            // (past the last corner, along the leg before it)
            if leg >= 2 {
                let (c, d) = (pts[leg - 2], pts[leg - 1]);
                let (ex, ey) = ((d.0 - c.0) / 6.0, (d.1 - c.1) / 6.0);
                over = over.max((s.0 - d.0) * ex + (s.1 - d.1) * ey);
            }
            if super::super::js_hypot(s.0 - b.0, s.1 - b.1) < 0.6 {
                leg += 1;
                if leg == pts.len() {
                    return (t, over, miss);
                }
            }
        }
        (-1, over, miss)
    }
    /// (3) at full speed right (2.5 s holding for it at a height), then the other way: the top speed, ticks to a stop and
    /// the distance on to it, ticks to 90% of the top speed the other way; then from full speed again, all side keys let
    /// go: ticks and distance to a stop (|vx| under 0.2; -1: not in 3 s)
    fn reverse(feel: u32, p: Pilot) -> (f64, i64, f64, i64, i64, f64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        place(&mut room, i, 6.0, 20.0, 0.0, 0.0);
        let mut s = st(&room, i);
        let mut top = 0.0f64;
        for _ in 0..150 {
            s = tick(&mut room, i, fly(p, s, Some(200.0), 20.0));
            top = top.max(s.2);
        }
        // (the walls: start back at the left at that speed)
        place(&mut room, i, 6.0, s.1, s.2, s.3);
        let x0 = 6.0;
        let (mut stop, mut stop_d, mut rev) = (-1i64, 0.0, -1i64);
        for t in 1..=300i64 {
            s = tick(&mut room, i, fly(p, s, Some(-200.0), 20.0));
            if stop < 0 && s.2 <= 0.0 {
                stop = t;
                stop_d = s.0 - x0;
            }
            if rev < 0 && s.2 <= -0.9 * top {
                rev = t;
                break;
            }
        }
        for _ in 0..150 {
            s = tick(&mut room, i, fly(p, s, Some(200.0), 20.0));
        }
        place(&mut room, i, 6.0, s.1, s.2, s.3);
        let (mut rel, mut rel_d) = (-1i64, 0.0);
        for t in 1..=180i64 {
            s = tick(&mut room, i, fly(p, s, None, 20.0));
            if s.2.abs() < 0.2 {
                rel = t;
                rel_d = s.0 - 6.0;
                break;
            }
        }
        (top, stop, stop_d, rev, rel, rel_d)
    }
    /// (4) holding height, then a bump (6, -4 tiles/s) that also turns the ball upside down spinning at 25 rad/s: the
    /// drawn heading just after it, the farthest it went, ticks till back within half a tile and slow for 30 ticks (-1:
    /// not in 5 s)
    fn bump(feel: u32, p: Pilot) -> (f64, f64, i64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
        let mut s = st(&room, i);
        for _ in 0..60 {
            s = tick(&mut room, i, fly(p, s, Some(30.0), 20.0));
        }
        let h = room.players[i].h;
        room.sim.set_transform(h, s.0, s.1, std::f64::consts::PI);
        room.sim.set_velocity(h, 6.0, -4.0);
        room.sim.set_angular_velocity(h, 25.0);
        let th0 = room.players[i].pw.ab.as_ref().unwrap().th;
        let (mut far, mut calm, mut back) = (0.0f64, 0, -1i64);
        s = st(&room, i);
        let mut th1 = 0.0;
        for t in 1..=300i64 {
            s = tick(&mut room, i, fly(p, s, Some(30.0), 20.0));
            if t == 1 {
                th1 = s.4;
            }
            let d = super::super::js_hypot(s.0 - 30.0, s.1 - 20.0);
            far = far.max(d);
            calm = if d < 0.5 && super::super::js_hypot(s.2, s.3) < 1.0 { calm + 1 } else { 0 };
            if calm == 30 {
                back = t - 29;
                break;
            }
        }
        ((th1 - th0).abs(), far, back)
    }
    /// (4b) the ball's own turn and spin against the thrust: Up (and Up with Right) 30 ticks from rest, a ball upright
    /// and still against one upside down spinning at 30 rad/s: the largest velocity difference
    fn spin_matters(feel: u32) -> f64 {
        let map = sky(&[], false, false);
        let run = |a: f64, w: f64| {
            let (mut room, i) = room_of(&map, feel);
            place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
            let h = room.players[i].h;
            room.sim.set_transform(h, 30.0, 20.0, a);
            room.sim.set_angular_velocity(h, w);
            (0..30).map(|t| tick(&mut room, i, if t < 15 { KEY_UP } else { KEY_UP | KEY_RIGHT })).map(|s| (s.2, s.3)).collect::<Vec<_>>()
        };
        let (a, b) = (run(0.0, 0.0), run(std::f64::consts::PI, 30.0));
        a.iter().zip(&b).map(|(p, q)| (p.0 - q.0).abs().max((p.1 - q.1).abs())).fold(0.0, f64::max)
    }
    /// (5) a slalom through gaps 2 tiles high in four pillars, alternately high and low: ticks to the end (-1: not in
    /// 40 s), ticks touching a wall, gaps passed
    fn slalom(feel: u32, p: Pilot) -> (i64, u32, usize, usize) {
        let pil = [(14usize, 12usize), (24, 26), (34, 12), (44, 26)];
        let map = sky(&pil, false, false);
        let (mut room, i) = room_of(&map, feel);
        let mut pts = vec![];
        for &(x, gy) in &pil {
            let cy = gy as f64 + 1.0;
            pts.extend_from_slice(&[(x as f64 - 2.5, cy), (x as f64 + 0.5, cy), (x as f64 + 3.5, cy)]);
        }
        pts.push((52.0, 20.0));
        place(&mut room, i, 6.0, 20.0, 0.0, 0.0);
        let h = room.players[i].h;
        let (mut k, mut touch, mut passed) = (0usize, 0u32, 0usize);
        let mut s = st(&room, i);
        for t in 1..=2400i64 {
            let (tx, ty) = pts[k];
            s = tick(&mut room, i, fly(p, s, Some(tx), ty));
            if room.touching_any(h) {
                touch += 1;
            }
            if passed < pil.len() && s.0 > pil[passed].0 as f64 + 1.6 {
                passed += 1;
            }
            if super::super::js_hypot(s.0 - tx, s.1 - ty) < 0.7 {
                k += 1;
                if k == pts.len() {
                    return (t, touch, passed, k);
                }
            }
        }
        println!("TF slalom feel {feel} {p:?}: stopped at point {k} {:?}, ball at ({:.2}, {:.2}) v ({:.2}, {:.2})", pts[k], s.0, s.1, s.2, s.3);
        (-1, touch, passed, k)
    }
    /// (6) Up held into the ceiling 2 s: the drawn heading, the ball's spin and sideways speed at the end
    fn ceiling(feel: u32) -> (f64, f64, f64) {
        let map = sky(&[], false, false);
        let (mut room, i) = room_of(&map, feel);
        place(&mut room, i, 30.0, 4.0, 1.5, 0.0);
        let mut s = st(&room, i);
        for _ in 0..120 {
            s = tick(&mut room, i, KEY_UP);
        }
        (s.4, room.sim.body(room.players[i].h).w, s.2)
    }

    /// the page's predictor against the room on a flight (the square, then a slalom wish with fuel on): every tick, the
    /// room's state `lag` ticks back as the snapshot gives it (ability block: th, tw as f32, fuel as a byte) replayed
    /// with your keys up to now; the largest and mean place gap to the room now (a correction's size), and the largest
    /// over replays in free flight (the ball touched nothing in them: a gap with a touch is the predictor's contacts,
    /// which a teleport doesn't carry, in either feel)
    fn pred_gap(feel: u32, pf: u32, lag: usize) -> (f64, f64, f64) {
        let map = sky(&[], true, false);
        let (mut room, i) = room_of(&map, feel);
        let b = base_of(&map, pf);
        let mut pred = super::super::predict::Pred::open(&map, &b);
        let id = room.players[i].id;
        pred.ball(id, 1);
        place(&mut room, i, 25.0, 26.0, 0.0, 0.0);
        tick(&mut room, i, 0);
        let h = room.players[i].h;
        let pts = [(31.0, 26.0), (31.0, 20.0), (25.0, 20.0), (25.0, 26.0), (40.0, 10.0), (10.0, 30.0), (30.0, 37.0), (50.0, 20.0)];
        let mut hist: Vec<(u32, [f64; 6], Vec<f64>, bool, u32)> = vec![];
        let (mut worst, mut sum, mut n, mut free_worst, mut free_n) = (0.0f64, 0.0, 0, 0.0f64, 0);
        let mut touched: Vec<bool> = vec![];
        let mut s = st(&room, i);
        let mut leg = 0;
        for _ in 0..1200 {
            let k = fly(Pilot::Direct, s, Some(pts[leg].0), pts[leg].1);
            s = tick(&mut room, i, k);
            if super::super::js_hypot(s.0 - pts[leg].0, s.1 - pts[leg].1) < 0.8 {
                leg = (leg + 1) % pts.len();
            }
            let bd = room.sim.body(h);
            let ab = room.players[i].pw.ab.as_ref().unwrap();
            let fuel = if ab.fuel == super::super::abilities::THRUST_FUEL { ab.fuel } else { super::super::js_round(ab.fuel).clamp(0.0, 255.0) };
            let abv = vec![id as f64, 1.0, ab.k as f64, 0.0, 0.0, 0.0, 0.0, 0.0, ab.th as f32 as f64, ab.tw as f32 as f64, fuel, ab.thr as f64, 0.0, 0.0, -1.0, -1.0, ab.gm as f64, 0.0, 0.0];
            hist.push((room.tick, [bd.px, bd.py, bd.angle, bd.vx, bd.vy, bd.w], abv, room.is_grounded_now(h, 1.0), k));
            touched.push(room.touching_any(h));
            if hist.len() <= lag {
                continue;
            }
            let at = hist.len() - 1 - lag;
            let (_, q, abv, gr, _) = hist[at].clone();
            pred.set(id, true, q[0], q[1], q[2], q[3], q[4], q[5]);
            pred.ab(&abv);
            pred.ground_hint(id, true, gr, false, 0.0);
            for e in &hist[at + 1..] {
                pred.keys(id, e.4, 1 << 8);
                pred.step(e.0, PHASE_PLAYING);
                pred.ground_hint(id, false, false, false, 0.0);
            }
            let ph = pred.room.players.iter().find(|p| p.id == id).unwrap().h;
            let pb = pred.room.sim.body(ph);
            let gap = super::super::js_hypot(pb.px - bd.px, pb.py - bd.py);
            worst = worst.max(gap);
            sum += gap;
            n += 1;
            // (free flight: the ball touched nothing from the snapshot's tick to now)
            if !touched[at..].iter().any(|&t| t) {
                free_n += 1;
                if gap > 1e-9 && free_worst == 0.0 {
                    println!("TF pred feel {feel}/{pf} lag {lag}: first free-flight gap {gap:.3e} at tick {}, fuel {} keys {}", room.tick, hist[at].2[10], hist[at + 1].4);
                }
                free_worst = free_worst.max(gap);
            }
        }
        println!("TF pred feel {feel}/{pf} lag {lag}: {free_n} of {n} replays in free flight, worst there {free_worst:.2e}");
        (worst, sum / n as f64, free_worst)
    }

    /// fuel-wide (room-13r): ball `id`'s fuel and Grapple meter as a page reads an ability block (readAbBlock): `wide`
    /// false is a page from before (main's: the rows with bit 128, then the meters, then stop). Also where that page
    /// stops (the section's start, or the end)
    fn page_read(b: Option<&[u8]>, id: u8, wide: bool) -> (f64, Option<u8>, usize) {
        use super::super::abilities::THRUST_FUEL;
        let Some(b) = b else { return (THRUST_FUEL, None, 0) };
        let (mut o, mut f, mut gm) = (1, THRUST_FUEL, None);
        for _ in 0..b[0] {
            let (pid, m) = (b[o], b[o + 1]);
            o += 2 + if m & 4 != 0 { 8 } else { 0 } + if m & 8 != 0 { 12 } else { 0 } + if m & 16 != 0 { 2 } else { 0 };
            if m & 32 != 0 {
                if pid == id {
                    f = b[o] as f64 - if m & 128 != 0 { 0.5 } else { 0.0 };
                }
                o += 1;
            }
        }
        if o < b.len() {
            let g = b[o] as usize;
            o += 1;
            gm = (0..g).find(|k| b[o + 4 * k] == id).map(|k| b[o + 4 * k + 1]);
            o += 4 * g;
        }
        let end = o;
        if wide && o < b.len() {
            let w = b[o] as usize;
            o += 1;
            if let Some(k) = (0..w).find(|k| b[o + 2 * k] == id) {
                f = 255.0 + b[o + 2 * k + 1] as f64 / 2.0;
            }
            assert_eq!(o + 2 * w, b.len(), "the section ends the block");
        }
        (f, gm, end)
    }
    /// fuel-wide: every half unit of a Thrusters tank, 0 to 360, with and without a Grapple meter beside it, through
    /// the room's own block: a new page reads it exactly; a page from before reads it as it always did (255 over 255,
    /// the meters the same) and stops where the section starts; a room from before wrote the same bytes to the meters'
    /// end (the meters' count 0 is written only for the section), so a new page reads its old byte. Control: the
    /// section left out (a room from before), the new page reads 255 for every fuel over 255
    #[test]
    fn fuel_wide_every_half_unit() {
        use super::super::abilities::{cut_ab, GRAPPLE_METER, THRUST_FUEL};
        let map = sky(&[], true, false);
        let (mut room, i) = room_of(&map, 3);
        tick(&mut room, i, 0);
        let id = room.players[i].id;
        let mut over = 0;
        for busy in [false, true] {
            for h in 0..=720u32 {
                let f = h as f64 / 2.0;
                // (a full tank sends no fuel byte)
                let was = if f == THRUST_FUEL { f } else { f.min(255.0) };
                {
                    let s = room.players[i].pw.ab.as_mut().unwrap();
                    s.fuel = f;
                    s.gm = if busy { 5 } else { GRAPPLE_METER };
                }
                let b = room.ab_block();
                let (new, gm, end) = page_read(b.as_deref(), id, true);
                assert_eq!(new, f, "new page, new room: {f}");
                let (old, gm_old, _) = page_read(b.as_deref(), id, false);
                assert_eq!(old, was, "a page from before: {f}");
                assert_eq!((gm, gm_old), (busy.then_some(5), busy.then_some(5)), "the meters: {f}");
                let Some(b) = b else { continue };
                assert_eq!(end < b.len(), f > 255.0 && f < THRUST_FUEL, "the section only over 255: {f}");
                // (what a room from before wrote: the bytes to the meters' end, less the count it never wrote alone)
                let before = if end < b.len() && !busy { &b[..end - 1] } else { &b[..end] };
                assert_eq!(page_read(Some(before), id, true).0, was, "new page, a room from before: {f}");
                over += (end < b.len()) as u32;
                // (Cloak's cut: this ball hidden, nothing left; another hidden, the same bytes)
                assert!(cut_ab(&b, &[id]).is_none());
                assert_eq!(cut_ab(&b, &[id.wrapping_add(1)]).as_deref(), Some(&b[..]), "{f}");
            }
        }
        assert_eq!(over, 2 * 209, "255.5 to 359.5, both ways");
    }
    /// fuel-wide: Cloak's cut (cut_ab) drops a hidden ball's entry in the section with its row and meter; a cut that
    /// leaves rows and the section but no meter keeps the meters' count 0
    #[test]
    fn fuel_wide_cut() {
        use super::super::abilities::cut_ab;
        // (rows: ball 1 and 2, fuel byte 255; meters: ball 1; section: 1 at 300, 2 at 330.5)
        let part = [2, 1, 32, 255, 2, 32, 255, 1, 1, 5, 0, 0, 2, 1, 90, 2, 151];
        assert_eq!(page_read(Some(&part), 1, true).0, 300.0);
        assert_eq!(page_read(Some(&part), 2, true).0, 330.5);
        assert_eq!(cut_ab(&part, &[1]).unwrap(), vec![1, 2, 32, 255, 0, 1, 2, 151], "ball 1 gone everywhere; meters' count 0");
        assert_eq!(cut_ab(&part, &[2]).unwrap(), vec![1, 1, 32, 255, 1, 1, 5, 0, 0, 1, 1, 90]);
        assert!(cut_ab(&part, &[1, 2]).is_none());
        assert_eq!(cut_ab(&part, &[]).unwrap(), part.to_vec());
        let left = cut_ab(&part, &[1]).unwrap();
        assert_eq!((page_read(Some(&left), 2, true).0, page_read(Some(&left), 2, false).0), (330.5, 255.0));
    }

    /// ball `id`'s fuel as a page reads the room's own snapshot block (ab_block; shared/simData/abilities.ts
    /// readAbBlock): `bit` false, a page from before thrust-feel-3's bit 128 (the byte alone, x.5 read as x + 1)
    fn wire_fuel(room: &Room, id: u8, bit: bool) -> f64 {
        use super::super::abilities::THRUST_FUEL;
        let Some(b) = room.ab_block() else { return THRUST_FUEL };
        let mut o = 1;
        for _ in 0..b[0] {
            let (pid, m) = (b[o], b[o + 1]);
            o += 2 + if m & 4 != 0 { 8 } else { 0 } + if m & 8 != 0 { 12 } else { 0 } + if m & 16 != 0 { 2 } else { 0 };
            let f = if m & 32 != 0 {
                o += 1;
                b[o - 1] as f64 - if bit && m & 128 != 0 { 0.5 } else { 0.0 }
            } else {
                THRUST_FUEL
            };
            if pid == id {
                return f;
            }
        }
        THRUST_FUEL
    }

    /// the page's predictor where the tank runs dry (room-13p, thrust-feel-3's half units): the snapshot's fuel byte is
    /// a whole unit (ab_block: js_round), so a feel 3 room's x.5 is x + 1 there; bit 128 says "half a unit less"
    /// (abilities.rs fuel_half). From `start` fuel, a side key (and Up, `up`) pushing every tick in the air, the
    /// predictor restored from the snapshot `lag` ticks back and replayed to now, its fuel `how`: 0 the room's own (the
    /// control), 1 the block as a page before the bit reads it, 2 the block with the bit. The worst gap (tiles)
    fn empty_gap(feel: u32, start: f64, lag: usize, how: u8, up: bool) -> f64 {
        let map = sky(&[], true, false);
        let (mut room, i) = room_of(&map, feel);
        let b = base_of(&map, feel);
        let mut pred = super::super::predict::Pred::open(&map, &b);
        let id = room.players[i].id;
        pred.ball(id, 1);
        // (Up and a side key: two pushes a tick, a whole unit; a side key alone: half a unit, falling from the top)
        place(&mut room, i, W as f64 / 2.0, if up { H as f64 / 2.0 + 4.0 } else { 3.0 }, 0.0, 0.0);
        tick(&mut room, i, 0);
        room.players[i].pw.ab.as_mut().unwrap().fuel = start;
        let h = room.players[i].h;
        let mut hist: Vec<(u32, [f64; 6], Vec<f64>, bool, u32)> = vec![];
        let (mut worst, mut dry) = (0.0f64, false);
        for t in 0..90u32 {
            let k = (if up { KEY_UP } else { 0 }) | if (t / 6) % 2 == 0 { crate::sim::KEY_LEFT } else { crate::sim::KEY_RIGHT };
            tick(&mut room, i, k);
            let bd = room.sim.body(h);
            let ab = room.players[i].pw.ab.as_ref().unwrap();
            dry |= ab.fuel == 0.0;
            let fuel = if how == 0 { ab.fuel } else { wire_fuel(&room, id, how == 2) };
            let abv = vec![id as f64, 1.0, ab.k as f64, 0.0, 0.0, 0.0, 0.0, 0.0, ab.th as f32 as f64, ab.tw as f32 as f64, fuel, ab.thr as f64, 0.0, 0.0, -1.0, -1.0, ab.gm as f64, 0.0, 0.0];
            hist.push((room.tick, [bd.px, bd.py, bd.angle, bd.vx, bd.vy, bd.w], abv, room.is_grounded_now(h, 1.0), k));
            if room.touching_any(h) {
                break;
            }
            if hist.len() <= lag {
                continue;
            }
            let at = hist.len() - 1 - lag;
            let (_, q, abv, gr, _) = hist[at].clone();
            pred.set(id, true, q[0], q[1], q[2], q[3], q[4], q[5]);
            pred.ab(&abv);
            pred.ground_hint(id, true, gr, false, 0.0);
            for e in &hist[at + 1..] {
                pred.keys(id, e.4, 1 << 8);
                pred.step(e.0, PHASE_PLAYING);
                pred.ground_hint(id, false, false, false, 0.0);
            }
            let ph = pred.room.players.iter().find(|p| p.id == id).unwrap().h;
            let pb = pred.room.sim.body(ph);
            worst = worst.max(super::super::js_hypot(pb.px - bd.px, pb.py - bd.py));
        }
        let left = room.players[i].pw.ab.as_ref().unwrap().fuel;
        println!("TFE feel {feel} from {start} lag {lag} {} {}: worst gap {worst:.4} tiles over {} ticks, fuel left {left}", ["room", "old page", "new page"][how as usize], if up { "up+side" } else { "side" }, hist.len());
        // (dry, then the air's refill: +1 every 4th tick, each spent at once, so the edge comes again and again)
        assert!(dry, "the tank ran dry inside the run");
        worst
    }

    #[test]
    fn thrustfeel_empty_edge() {
        let mut old_worst = 0.0f64;
        for up in [true, false] {
            for lag in [4usize, 7] {
                assert_eq!(empty_gap(2, 10.0, lag, 1, up), 0.0, "control: feel 2's whole units round-trip, old page");
                assert_eq!(empty_gap(2, 10.0, lag, 2, up), 0.0, "feel 2 never sets the bit");
                for start in [10.0, 10.5] {
                    assert_eq!(empty_gap(3, start, lag, 0, up), 0.0, "control: feel 3 from the room's own fuel");
                    assert_eq!(empty_gap(3, start, lag, 2, up), 0.0, "feel 3 through the block with bit 128: exact");
                    old_worst = old_worst.max(empty_gap(3, start, lag, 1, up));
                }
            }
        }
        // (the control that the edge is reached and matters: a page before the bit is off there, by one push tick)
        assert!(old_worst > 0.01 && old_worst < 0.1, "a page before the bit: one push tick off at the edge, {old_worst}");
    }

    /// the bots' flight (fly2) on Thruster sky, fuel on: from the red base to the blue flag, where it
    /// is each half second (`cargo test thrustfeel_bot_path -- --nocapture`)
    #[test]
    fn thrustfeel_bot_path() {
        let map: Value = serde_json::from_str(include_str!("../maps/sbx-lab-thrusters.json")).unwrap();
        let (mut room, i) = room_of(&map, 2);
        place(&mut room, i, 3.5, 32.5, 0.0, 0.0);
        let mut s = st(&room, i);
        let (mut got, mut air) = (-1i64, 0i64);
        let h = room.players[i].h;
        for t in 0..1800i64 {
            // (as the brain: sit 90 ticks after a landing)
            let ground = room.is_grounded_now(h, 1.0);
            if !ground {
                air = t;
            }
            let k = if ground && air > 0 && t - air < 90 { 0 } else { super::fly2(&map, (s.0, s.1, s.2, s.3), Some((46.5, 32.5)), 1.0, false) as u32 };
            s = tick(&mut room, i, k);
            if t % 30 == 0 {
                println!("TF bot t {t}: ({:.1}, {:.1}) v ({:.1}, {:.1}) plan {:?} fuel {} keys {k} alive {}", s.0, s.1, s.2, s.3, super::fly2_plan(&map, (s.0, s.1, s.2, s.3), Some((46.5, 32.5)), 1.0, false), room.players[i].pw.ab.as_ref().map_or(-1.0, |a| a.fuel), room.players[i].alive);
            }
            if super::super::js_hypot(s.0 - 46.5, s.1 - 32.5) < 1.0 {
                got = t;
                break;
            }
        }
        println!("TF bot path: at the flag after {got} ticks");
    }

    /// the before and after table (`cargo test thrustfeel_table -- --nocapture`): feel 1 with both pilots, feels 2 and 3
    /// with the direct keys
    #[test]
    fn thrustfeel_table() {
        let runs = [(1u32, Pilot::Direct), (1, Pilot::Lander), (2, Pilot::Direct), (3, Pilot::Direct)];
        for &(f, p) in &runs {
            let hv = hover(f, p);
            println!("TF feel {f} {p:?}: hover 3 s: drift x {:.2} y {:.2} tiles, mean {:.2}, key changes {:.1}/s", hv.0, hv.1, hv.2, hv.3);
            let sq = square(f, p);
            println!("TF feel {f} {p:?}: square 6 tiles: lap {} ticks ({:.2} s), worst overshoot {:.2}, worst miss {:.2}", sq.0, sq.0 as f64 / 60.0, sq.1, sq.2);
            let rv = reverse(f, p);
            println!("TF feel {f} {p:?}: reverse: top {:.2} t/s, stop {} ticks after {:.2} tiles, 90% back {} ticks; let go: stop {} ticks after {:.2} tiles", rv.0, rv.1, rv.2, rv.3, rv.4, rv.5);
            let bp = bump(f, p);
            println!("TF feel {f} {p:?}: bump + flip + spin 25: heading moved {:.4} rad, went {:.2} tiles, back in {} ticks", bp.0, bp.1, bp.2);
            let sl = slalom(f, p);
            println!("TF feel {f} {p:?}: slalom 4 gaps of 2 tiles: {} ticks, {} ticks on walls, {} gaps passed", sl.0, sl.1, sl.2);
        }
        for f in [1u32, 2, 3] {
            // (fuel on: Up held from the floor till 26 tiles up, the tower's height on Thruster sky)
            let map = sky(&[], true, false);
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 30.0, H as f64 - 1.5, 0.0, 0.0);
            for _ in 0..10 {
                tick(&mut room, i, 0);
            }
            let y0 = st(&room, i).1;
            let (mut t26, mut used) = (-1i64, 0.0);
            let mut top = y0;
            for t in 1..=600i64 {
                let s = tick(&mut room, i, KEY_UP);
                top = top.min(s.1);
                if t26 < 0 && y0 - s.1 >= 26.0 {
                    t26 = t;
                    used = super::super::abilities::THRUST_FUEL - room.players[i].pw.ab.as_ref().unwrap().fuel;
                }
            }
            println!("TF feel {f}: fuel on, Up held from the floor: 26 tiles up in {t26} ticks on {used} of {} fuel; highest {:.1} tiles up", super::super::abilities::THRUST_FUEL, y0 - top);
            let map = sky(&[], false, false);
            for k in [KEY_LEFT, KEY_RIGHT] {
                let (mut room, i) = room_of(&map, f);
                place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
                let mut s = st(&room, i);
                let mut most = 0.0f64;
                for _ in 0..60 {
                    s = tick(&mut room, i, k);
                    most = most.max(s.4.abs());
                }
                println!("TF feel {f}: {} held 1 s from a hover: heading {:+.2} rad (most {:.2}), vx {:+.2}, vy {:+.2} (+ down), moved ({:+.2}, {:+.2})", if k == KEY_LEFT { "Left" } else { "Right" }, s.4, most, s.2, s.3, s.0 - 30.0, s.1 - 20.0);
            }
            println!("TF feel {f}: spin and upside down against upright, Up 30 ticks: velocity gap {:.2e}", spin_matters(f));
            let c = ceiling(f);
            println!("TF feel {f}: Up into the ceiling 2 s: heading {:.3}, spin {:.2} rad/s, vx {:.2}", c.0, c.1, c.2);
            for (on, n) in [(1u32, 2u32), (2, 3), (3, 4), (1, 1)] {
                let t = taps(f, on, n);
                println!("TF feel {f}: Up {on} of {n} ticks 3 s: height {:+.2} tiles, bob {:.2}", t.0, t.1);
            }
            for lag in [4usize, 7] {
                let g = pred_gap(f, f, lag);
                println!("TF feel {f}: predictor {} ms behind: worst gap {:.2e}, mean {:.2e}", lag * 1000 / 60, g.0, g.1);
            }
        }
        let g = pred_gap(2, 1, 4);
        println!("TF control: a feel 2 room predicted as feel 1, 66 ms: worst gap {:.3}, mean {:.3}", g.0, g.1);
    }

    /// feel 2 is controllable: hovers within half a tile, stops within about a tile of letting go, turns round in a fixed
    /// short time, the ball's own spin never turns the thrust, the slalom goes through clean; the page's predictor plays
    /// it exactly (and a predictor on the wrong feel does not: the control)
    #[test]
    fn thrustfeel_feel2() {
        let hv = hover(2, Pilot::Direct);
        assert!(hv.0 < 0.3 && hv.1 < 0.5, "hover {hv:?}");
        let rv = reverse(2, Pilot::Direct);
        assert!((rv.0 - SIDE_MAX).abs() < 0.3 && rv.4 > 0 && rv.5 < 1.3 && rv.3 > 0 && rv.3 < 50, "reverse {rv:?}");
        assert!(spin_matters(2) < 1e-9);
        let sl = slalom(2, Pilot::Direct);
        assert!(sl.0 > 0 && sl.2 == 4 && sl.1 == 0, "slalom {sl:?}");
        for lag in [4usize, 7] {
            let (g1, g2) = (pred_gap(1, 1, lag), pred_gap(2, 2, lag));
            assert!(g2.2 == 0.0 && g1.2 == 0.0, "predictor in free flight at {lag} ticks: feel 1 {g1:?}, feel 2 {g2:?}");
        }
        assert!(pred_gap(2, 1, 4).2 > 0.05, "control: the wrong feel shows in free flight");
        use super::{BRAKE, SIDE_MAX};
        assert!(SIDE_MAX * SIDE_MAX / (2.0 * BRAKE) <= 1.0);
    }

    #[test]
    fn thrustfeel_feel3() {
        use super::super::abilities::THRUST_FUEL;
        // (1) the ground jump, fuel on: Up for one tick (the jump alone), and Up held 3 s
        let map = sky(&[], true, false);
        let mut rise = [(0.0f64, 0.0f64, 0.0f64); 2];
        for (k, f) in [2u32, 3].into_iter().enumerate() {
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 30.0, H as f64 - 1.5, 0.0, 0.0);
            for _ in 0..10 {
                tick(&mut room, i, 0);
            }
            let y0 = st(&room, i).1;
            let s1 = tick(&mut room, i, KEY_UP);
            let fuel1 = room.players[i].pw.ab.as_ref().unwrap().fuel;
            // (the jump's rise with Up held: no fuel used while it rises)
            let mut top = s1.1;
            let mut burnt_rising = false;
            let mut up = true;
            for _ in 0..180 {
                let s = tick(&mut room, i, KEY_UP);
                if up && s.3 < 0.0 && f == 3 && room.players[i].gj.jump.rising {
                    burnt_rising |= room.players[i].pw.ab.as_ref().unwrap().fuel < THRUST_FUEL;
                } else {
                    up = false;
                }
                top = top.min(s.1);
            }
            let used = THRUST_FUEL - room.players[i].pw.ab.as_ref().unwrap().fuel;
            println!("TF3 feel {f}: Up from the floor: first tick vy {:+.2}, fuel {fuel1}; Up held 3 s: {:.1} tiles up, {used} fuel used", s1.3, y0 - top);
            rise[k] = (s1.3, y0 - top, used);
            if f == 3 {
                assert!(s1.3 < -4.0 && fuel1 == THRUST_FUEL, "feel 3: the first Up on the floor is a jump, free: vy {} fuel {fuel1}", s1.3);
                assert!(!burnt_rising, "feel 3: no fuel used while the jump rises");
                assert!(used > 0.0, "feel 3: the thrusters lift after the jump's top");
            } else {
                assert!(s1.3 > -1.0 && fuel1 < THRUST_FUEL, "control feel 2: the first Up is a thrust: vy {} fuel {fuel1}", s1.3);
            }
        }
        // (the jump alone: Up one tick, then nothing; Up held goes higher than that)
        let (mut room, i) = room_of(&map, 3);
        place(&mut room, i, 30.0, H as f64 - 1.5, 0.0, 0.0);
        for _ in 0..10 {
            tick(&mut room, i, 0);
        }
        let y0 = st(&room, i).1;
        let mut top = y0;
        for t in 0..120 {
            top = top.min(tick(&mut room, i, if t == 0 { KEY_UP } else { 0 }).1);
        }
        println!("TF3 feel 3: the jump alone tops {:.2} tiles up", y0 - top);
        assert!(y0 - top > 0.5 && rise[1].1 > y0 - top + 2.0, "feel 3: Up held climbs past the jump: {} against {}", rise[1].1, y0 - top);
        // (2) no air brake: 6 tiles/s sideways, fuel off, no key for 0.5 s
        let map = sky(&[], false, false);
        let mut kept = [0.0f64; 2];
        for (k, f) in [2u32, 3].into_iter().enumerate() {
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 20.0, 15.0, 6.0, 0.0);
            let mut s = st(&room, i);
            for _ in 0..30 {
                s = tick(&mut room, i, 0);
            }
            kept[k] = s.2;
            println!("TF3 feel {f}: let go at 6 tiles/s sideways: {:+.2} tiles/s after 0.5 s", s.2);
        }
        assert!(kept[0].abs() < 0.1, "control feel 2: braked to a stop: {}", kept[0]);
        assert!(kept[1] > 4.0, "feel 3: keeps going: {}", kept[1]);
        // (3) the heading along the flight: the ball driven round a circle (6 tiles/s, one turn in 2 s), fuel off
        let mut turned = [0.0f64; 2];
        for (k, f) in [2u32, 3].into_iter().enumerate() {
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 30.0, 20.0, 6.0, 0.0);
            let h = room.players[i].h;
            let mut last = st(&room, i).4;
            let (mut total, mut most) = (0.0f64, 0.0f64);
            for t in 0..180u32 {
                // (half a second flying right so the heading settles, then the way it flies turns: up, left, down and
                // right again, one turn in 2 s (counterclockwise on screen), then right for half a second)
                let a = std::f64::consts::FRAC_PI_2 - 2.0 * std::f64::consts::PI * (t.max(30).min(150) - 30) as f64 / 120.0;
                room.sim.set_velocity(h, 6.0 * a.sin(), -6.0 * a.cos());
                let s = tick(&mut room, i, 0);
                if t >= 30 {
                    total += crate::sim::wrap_pi(s.4 - last);
                }
                last = s.4;
                most = most.max(s.4.abs());
            }
            turned[k] = total;
            println!("TF3 feel {f}: a loop flown: the heading turned {total:+.2} rad, most {most:.2} from upright");
            if f == 2 {
                assert!(most <= LEAN + 0.05, "control feel 2: a lean at most");
            }
        }
        assert!(turned[1].abs() > 2.0 * std::f64::consts::PI - 0.4, "feel 3: a full turn: {}", turned[1]);
        // (4) the same pushes, half the fuel: the ball held still in the air with Up for 2 s, so every tick pushes in both
        // feels (free flight pushes on different ticks: feel 3 has no air brake and its own jump). Half a unit a push
        // tick, whatever the tick (the first draft burned a whole unit on even room ticks only). The air's refill, +1 on
        // every THRUST_REFILL_AIR-th tick without a push, still goes by the tick's phase, as on main
        let map = sky(&[], true, false);
        let mut used = [0.0f64; 2];
        for (k, f) in [2u32, 3].into_iter().enumerate() {
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 20.0, 25.0, 0.0, 0.0);
            for t in 0..120 {
                let _ = t;
                place(&mut room, i, 20.0, 20.0, 0.0, 0.0);
                tick(&mut room, i, KEY_UP);
            }
            used[k] = THRUST_FUEL - room.players[i].pw.ab.as_ref().unwrap().fuel;
            println!("TF3 feel {f}: Up 2 s held still in the air: {} fuel", used[k]);
        }
        assert!(used[0] >= 119.0 && (2.0 * used[1] - used[0]).abs() <= 2.0, "feel 3 burns half of feel 2's: {used:?}");
        println!("TF3 tank: feel 2 Up-only time {:.1} s, feel 3 {:.1} s (THRUST_FUEL {THRUST_FUEL}, every push tick in feel 2)", THRUST_FUEL / 60.0, THRUST_FUEL * BURN_EVERY as f64 / 60.0);
        // (5) the predictor
        for lag in [4usize, 7] {
            let g = pred_gap(3, 3, lag);
            assert!(g.2 == 0.0, "feel 3 predictor in free flight at {lag} ticks: {g:?}");
        }
        let g = pred_gap(3, 2, 4);
        println!("TF3 control: a feel 3 room predicted as feel 2, 66 ms: worst gap {:.3}, mean {:.3}, free flight {:.3}", g.0, g.1, g.2);
        assert!(g.2 > 0.05, "control: the wrong feel shows in free flight");
        use super::{BURN_EVERY, LEAN};
    }

    /// top-down maps play the first feel whatever the version; a gravity map without Thrusters is untouched by it
    #[test]
    fn thrustfeel_top_down_same() {
        let map = sky(&[], true, true);
        let run = |f: u32| {
            let (mut room, i) = room_of(&map, f);
            place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
            (0..200u32).map(|t| tick(&mut room, i, [KEY_UP, KEY_LEFT, KEY_UP | KEY_RIGHT, 0][(t / 25 % 4) as usize])).collect::<Vec<_>>()
        };
        assert_eq!(run(1), run(2));
        assert_eq!(run(1), run(3));
        let mut plain = sky(&[], false, false);
        plain.as_object_mut().unwrap().remove("abilities");
        let run = |f: u32| {
            let (mut room, i) = room_of(&plain, f);
            place(&mut room, i, 30.0, 20.0, 0.0, 0.0);
            (0..200u32).map(|t| tick(&mut room, i, [KEY_UP, KEY_LEFT, KEY_UP | KEY_RIGHT, 0][(t / 25 % 4) as usize])).collect::<Vec<_>>()
        };
        assert_eq!(run(1), run(2));
        assert_eq!(run(1), run(3));
    }
}
