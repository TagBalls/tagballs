//! Two Space powerups a map places (never in a default pool, rules.rs powerups_for): Rocket and Spin dash.
//!
//! Rocket (pu-rocket): Space held thrusts the ball toward the aim (the pointer's angle when the input carries one, else
//! the steering keys' 8 ways, else straight up against gravity, or on a top-down map the way it rolls). A force each
//! tick (a change of speed of accel * DT), only while the speed along the thrust is under RK_TOP, and never taking the
//! ball's speed past RK_TOP (or past what it has, when over it: then it only turns it), so however it is aimed it can't
//! build past RK_TOP; gravity alone may still make a fall faster. A fuel gauge of RK_FUEL ticks: on a gravity map it
//! refills only on the ground, on a top-down map whenever Space is up. Down is the ball's own (a flip zone's up: the
//! thrust, the ground, the spin and the 45 degree cap are mirrored, sr_down).
//!
//! Spin dash (pu-spin): Space held spins the ball up in place (its Box2D body's angular velocity climbs from 0 to
//! 75.8 rad/s at a full charge of SP_FULL ticks; its speed is braked each tick; Box2D turns a body at most a quarter turn
//! a step, so the body itself shows at most 15 pi = 47.1 rad/s while the charge's rate sets the launch); let go and the
//! spin becomes speed toward the aim. The conversion is the rolling-contact law for a solid disc: angular momentum about the contact point is
//! kept, so a disc spinning at w with no speed leaves rolling at v = w r / 3 with w' = v / r, two thirds of its spin
//! energy lost to the floor's grip. It is applied in one step (a set of speed and spin, the impulse m v) rather than
//! left to Box2D's friction, because the friction would need 2.8 s of slipping at the game's 0.5 friction and gravity
//! 10, does nothing on a top-down map (no floor contact there) and depends on the map's floor; the numbers are the
//! same as if the floor gripped at once. On ice the grip is partial (SP_ICE of the speed). A tap still launches at
//! SP_VMIN. The launch sets the speed along the aim to max(its speed along the aim, the launch speed), keeping the
//! speed across it, so repeated taps never add up past SP_VMAX. SP_CHARGES launches a pickup; the powerup ends with the last. No charging while carrying a flag (a carrier
//! picking one up mid-charge loses the charge), while frozen or stunned, or (gravity map) off the ground. A charge
//! dropped for any reason takes its spin off the body in the same tick (sr_drop), so none of it becomes speed.
use super::{js_hypot, Event, Room, POWERUPS};
use crate::jsmath;
use crate::sim::DT;

pub const PU_ROCKET: usize = 27;
pub const PU_SPIN: usize = 28;
pub const ACT_ROCKET: u32 = 14;
pub const ACT_SPIN: u32 = 15;
/// the snapshot's tagged block (protocol.ts SNAP_SR_MARK): (id, gauge, charge | 128 for a spin to the left, launches
/// left (0 to 3) | 4 thrusting | rest ticks << 3) for each ball holding either; older pages skip it
pub const SNAP_SR_MARK: u8 = 0xba;

/// Rocket: ticks of thrust a full gauge holds (2.5 s)
pub const RK_FUEL: u32 = 150;
/// thrust on a gravity map as a share of the map's gravity (1.75 g: 0.75 g of climb straight up)
pub const RK_ACCEL_G: f64 = 1.75;
/// thrust on a top-down map, tiles/s^2
pub const RK_ACCEL_TD: f64 = 9.0;
/// the speed along the thrust it stops adding at, tiles/s (Dash's burst is 11, a gravity map's run 6.5)
pub const RK_TOP: f64 = 11.0;
/// gauge ticks back each tick: on the ground (gravity map), Space up (top-down)
pub const RK_REFILL_GROUND: u32 = 2;
pub const RK_REFILL_TD: u32 = 1;

/// Spin dash: ticks to a full charge (1.2 s)
pub const SP_FULL: u32 = 72;
/// launch speed of a tap and of a full charge, tiles/s
pub const SP_VMIN: f64 = 5.0;
pub const SP_VMAX: f64 = 12.0;
/// the speed kept each tick while charging (the brake)
pub const SP_BRAKE: f64 = 0.8;
/// the share of the launch an ice floor grips
pub const SP_ICE: f64 = 0.6;
/// launches a pickup
pub const SP_CHARGES: u32 = 3;
/// ticks after a launch before the next charge
pub const SP_REST: u32 = 30;
/// the steepest launch up on a gravity map (sin 45 degrees)
pub const SP_GRAV_UP: f64 = 0.70710678;

/// the ball's Rocket and Spin dash state (BallPower's; kept through a power reset with its charges)
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SrState {
    /// Rocket's gauge, ticks
    pub fuel: u32,
    /// thrusting this tick (drawn: the flame)
    pub burn: bool,
    /// Spin dash: ticks charged (0: not charging), the spin's way (-1 left, 1 right), launches left, rest ticks
    pub chg: u32,
    pub dir: i32,
    pub charges: u32,
    pub rest: u32,
}

/// the spin rate a charge of `chg` ticks holds, rad/s, for a ball of radius `r`: the rate whose rolling launch is
/// SP_VMAX at a full charge (w = 3 v / r), climbing evenly from 0
pub fn spin_rate(chg: u32, r: f64) -> f64 {
    3.0 * SP_VMAX / r * (chg.min(SP_FULL) as f64 / SP_FULL as f64)
}
/// the launch speed of that spin (v = w r / 3, a tap at least SP_VMIN)
pub fn launch_speed(chg: u32, r: f64) -> f64 {
    f64::max(SP_VMIN, spin_rate(chg, r) * r / 3.0)
}

impl Room {
    /// the powerups' end and gauges, at the power tick: Spin dash ends with its last launch; a kind no longer held
    /// forgets its state
    pub(crate) fn sr_tick(&mut self, i: usize) {
        let t = self.tick;
        let p = &mut self.players[i];
        if p.pu[PU_SPIN] > t && p.pw.sr.charges == 0 && p.pw.sr.chg == 0 {
            p.pu[PU_SPIN] = 0;
            let id = p.id;
            self.events.push(Event::PuEnd { id, kind: PU_SPIN });
        }
        if self.players[i].pu[PU_SPIN] <= t {
            self.sr_drop(i);
            let s = &mut self.players[i].pw.sr;
            s.charges = 0;
            s.rest = 0;
        }
        let p = &mut self.players[i];
        if p.pu[PU_ROCKET] <= t {
            p.pw.sr.fuel = 0;
            p.pw.sr.burn = false;
        }
    }
    /// which way is down for this ball now: 1, or -1 in a flip zone (gravity.rs grav_input's f: the gravity share at
    /// the ball on its floor); 1 on a top-down map or with no body
    pub(crate) fn sr_down(&self, i: usize) -> f64 {
        let h = self.players[i].h;
        if self.grav.is_none() || h < 0 {
            return 1.0;
        }
        let b = self.sim.body(h);
        if self.grav_scale_on(b.px, b.py, self.floor_of(i)) < 0.0 { -1.0 } else { 1.0 }
    }
    /// a charge dropped (a stun, a flag, a pop, the powerup gone, replaced or picked up again): no launch, and the spin
    /// built for it off the body in the same tick, back to a roll's (a gravity map: f vx / r, gravity.rs; top-down,
    /// no floor to roll on: none), so none of it turns into speed
    pub(crate) fn sr_drop(&mut self, i: usize) {
        if self.players[i].pw.sr.chg == 0 {
            return;
        }
        self.players[i].pw.sr.chg = 0;
        let h = self.players[i].h;
        if h >= 0 {
            let w = if self.grav.is_some() { self.sr_down(i) * self.sim.body(h).vx / self.radius_of(i) } else { 0.0 };
            self.sim.set_angular_velocity(h, w);
        }
    }
    /// the pickup's charges (givePowerup)
    pub(crate) fn sr_give(&mut self, i: usize, kind: usize) {
        if kind == PU_SPIN {
            self.sr_drop(i);
        }
        let s = &mut self.players[i].pw.sr;
        if kind == PU_ROCKET {
            s.fuel = RK_FUEL;
        } else if kind == PU_SPIN {
            s.charges = SP_CHARGES;
            s.rest = 0;
        }
    }
    /// the aim of either: the input's angle, else the keys, else None
    fn sr_aim(&self, i: usize, keys: u32) -> Option<(f64, f64)> {
        let aim = self.players[i].pw.aim;
        if aim > 0 {
            let a = ((aim as f64 - 1.0) / 4096.0) * std::f64::consts::PI * 2.0;
            return Some((jsmath::cos(a), jsmath::sin(a)));
        }
        let ux = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
        let uy = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
        if ux != 0.0 || uy != 0.0 {
            let l = js_hypot(ux, uy);
            return Some((ux / l, uy / l));
        }
        None
    }
    /// applyInput's Rocket and Spin dash, after Heavy and before the floor's input: the keys the input then steers
    /// with (a charging spin steers with none)
    pub(crate) fn sr_input(&mut self, i: usize, keys: u32, raw: u32, act: u32, stunned: bool, ice: bool) -> u32 {
        if act != ACT_ROCKET && act != ACT_SPIN && self.players[i].pw.sr.chg == 0 && !self.players[i].pw.sr.burn {
            return keys;
        }
        let h = self.players[i].h;
        // (a charge dropped, before Rocket's thrust so a Rocket that replaced Spin dash drops it too: no launch, its
        // spin off the body)
        let carrying = self.players[i].carrying >= 0;
        if self.players[i].pw.sr.chg > 0 && (act != ACT_SPIN || stunned || carrying) {
            self.sr_drop(i);
            if act == ACT_SPIN {
                return keys;
            }
        }
        let space = raw & 16 != 0 && !stunned;
        let g = self.world_g();
        let gravity = self.grav.is_some();
        // (down for this ball: -1 in a flip zone)
        let gs = self.sr_down(i);
        let grounded = gravity && self.is_grounded(h, gs);
        // Rocket
        if act == ACT_ROCKET || self.players[i].pw.sr.burn {
            let on = act == ACT_ROCKET && space && self.players[i].pw.sr.fuel > 0;
            let dir = if on {
                self.sr_aim(i, keys).or_else(|| {
                    if gravity {
                        Some((0.0, -gs))
                    } else {
                        let b = self.sim.body(h);
                        let l = js_hypot(b.vx, b.vy);
                        if l > 0.3 { Some((b.vx / l, b.vy / l)) } else { None }
                    }
                })
            } else {
                None
            };
            let s = &mut self.players[i].pw.sr;
            s.burn = dir.is_some();
            if let Some((dx, dy)) = dir {
                s.fuel -= 1;
                let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
                // (the cap: thrust adds speed only while the speed along it is under RK_TOP, and the new speed is held
                // to the larger of RK_TOP and the speed it had, so at or over RK_TOP it only turns the ball, however aimed)
                if vx * dx + vy * dy < RK_TOP {
                    let a = (if gravity { RK_ACCEL_G * (if g != 0.0 { g.abs() } else { 10.0 }) } else { RK_ACCEL_TD }) * DT;
                    let (mut nx, mut ny) = (vx + dx * a, vy + dy * a);
                    let (s0, s1) = (js_hypot(vx, vy), js_hypot(nx, ny));
                    let cap = s0.max(RK_TOP);
                    if s1 > cap {
                        (nx, ny) = (nx * cap / s1, ny * cap / s1);
                    }
                    self.sim.set_velocity(h, nx, ny);
                }
            } else if !space || act != ACT_ROCKET {
                let back = if gravity { if grounded { RK_REFILL_GROUND } else { 0 } } else { RK_REFILL_TD };
                s.fuel = (s.fuel + back).min(RK_FUEL);
            }
            if act == ACT_ROCKET {
                return keys;
            }
        }
        // Spin dash
        let rad = self.radius_of(i);
        let s = self.players[i].pw.sr;
        if act != ACT_SPIN {
            return keys;
        }
        let mut s = s;
        if s.rest > 0 {
            s.rest -= 1;
        }
        let steer = (if keys & 8 != 0 { 1 } else { 0 }) - (if keys & 4 != 0 { 1 } else { 0 });
        let mut out = keys;
        if space && s.chg == 0 && s.charges > 0 && s.rest == 0 && !carrying && (!gravity || grounded) {
            s.chg = 1;
            s.dir = if steer != 0 { steer } else if self.sim.body(h).vx < 0.0 { -1 } else { 1 };
        } else if space && s.chg > 0 {
            s.chg = (s.chg + 1).min(SP_FULL);
            if steer != 0 {
                s.dir = steer;
            }
        }
        if space && s.chg > 0 {
            // (charging: braked, steering nothing, the body spun up)
            let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
            self.sim.set_velocity(h, vx * SP_BRAKE, if gravity { vy } else { vy * SP_BRAKE });
            out = keys & !(1 | 2 | 4 | 8);
        } else if !space && s.chg > 0 {
            // (let go: the spin becomes speed toward the aim, rolling)
            let mut v = launch_speed(s.chg, rad) * if ice { SP_ICE } else { 1.0 };
            let (mut dx, mut dy) = self.sr_aim(i, keys).unwrap_or((s.dir as f64, 0.0));
            if gravity {
                // (no steeper than 45 degrees up, against the map's gravity)
                let up = -dy * gs;
                if up > SP_GRAV_UP {
                    let sx = if dx < 0.0 { -1.0 } else if dx > 0.0 { 1.0 } else { s.dir as f64 };
                    dx = sx * SP_GRAV_UP;
                    dy = -gs * SP_GRAV_UP;
                }
            }
            if !v.is_finite() {
                v = SP_VMIN;
            }
            // (the speed along the aim becomes max(what it has, the launch); across the aim it is kept: taps can't
            // stack past a full charge's speed)
            let (vx, vy) = { let b = self.sim.body(h); (b.vx, b.vy) };
            let along = vx * dx + vy * dy;
            let set = along.max(v);
            self.sim.set_velocity(h, vx + dx * (set - along), vy + dy * (set - along));
            let sign = if dx < 0.0 { -1.0 } else if dx > 0.0 { 1.0 } else { s.dir as f64 };
            // (rolling: on a flip zone's ceiling the other way round, gravity.rs f vx / r)
            self.sim.set_angular_velocity(h, gs * sign * set / rad);
            s.chg = 0;
            s.charges = s.charges.saturating_sub(1);
            s.rest = SP_REST;
        }
        self.players[i].pw.sr = s;
        out
    }
    /// a charging ball's body spun up, after the floor's input (a gravity map's roll sets the spin from the speed:
    /// gravfeel.rs), so the step's contacts see it
    pub(crate) fn sr_spin(&mut self, i: usize) {
        let s = self.players[i].pw.sr;
        if s.chg > 0 {
            let (h, rad, f) = (self.players[i].h, self.radius_of(i), self.sr_down(i));
            self.sim.set_angular_velocity(h, f * s.dir as f64 * spin_rate(s.chg, rad));
        }
    }
    /// SNAP_SR_MARK's rows: each ball with a body holding either (None: nobody)
    pub(crate) fn sr_block(&self) -> Option<Vec<u8>> {
        let mut out = vec![];
        for (i, p) in self.players.iter().enumerate() {
            if p.h >= 0 {
                if let Some(w) = self.sr_wire(i) {
                    out.push(p.id);
                    out.extend_from_slice(&w);
                }
            }
        }
        (!out.is_empty()).then_some(out)
    }
    /// a ball's row past its id: Rocket's gauge, the charge with bit 7 for a spin to the left, launches left with the
    /// thrust and rest bits (SNAP_SR_MARK; the page's predictor takes it back through Pred::pw_sr)
    pub(crate) fn sr_wire(&self, i: usize) -> Option<[u8; 3]> {
        let (p, t) = (&self.players[i], self.tick);
        if p.pu[PU_ROCKET] <= t && p.pu[PU_SPIN] <= t {
            return None;
        }
        let s = &p.pw.sr;
        let chg = (s.chg.min(127) as u8) | if s.dir < 0 { 128 } else { 0 };
        Some([s.fuel.min(255) as u8, chg, (s.charges.min(3) as u8) | ((s.burn as u8) << 2) | ((s.rest.min(31) as u8) << 3)])
    }
}

/// the names line up with POWERUPS (a build with the list moved fails here)
const _: () = assert!(super::pu_ix("rocket") == PU_ROCKET && super::pu_ix("spin") == PU_SPIN);
#[allow(dead_code)]
fn _names() -> [&'static str; 2] {
    [POWERUPS[PU_ROCKET], POWERUPS[PU_SPIN]]
}

#[cfg(test)]
mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use super::*;
    use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    const SPACE: u32 = 16;

    /// a lab: gravity `g` (0: top-down), 62 by 31 tiles, the floor the bottom wall, an ice strip (x 41 to 50 on row 15,
    /// top-down), a 1-tile wall at x 60 to 61; players A (red) and, when `two`, B (blue)
    fn lab(g: f64, two: bool) -> (Room, usize, Option<usize>) {
        lab_col(g, two, None)
    }
    /// the lab with a one-tile column of `col` at x 40 (40 to 41), open on both sides, rows 1 to 29
    fn lab_col(g: f64, two: bool, col: Option<char>) -> (Room, usize, Option<usize>) {
        lab_any(g, two, col, false)
    }
    /// the lab, every open tile a flip zone when `flip` (gravity points up: the ceiling y 1 is the floor)
    fn lab_any(g: f64, two: bool, col: Option<char>, flip: bool) -> (Room, usize, Option<usize>) {
        let open = if flip { "|" } else { "." };
        let mut rows = vec!["#".repeat(62)];
        for y in 1..30 {
            let fill = if g == 0.0 && y == 15 { format!("{}{}{}", open.repeat(40), "i".repeat(10), open.repeat(9)) } else { open.repeat(59) };
            rows.push(format!("#{}##", fill));
        }
        rows.push("#".repeat(62));
        rows[3] = format!("#r{}b#", open.repeat(58));
        if let Some(c) = col {
            for row in rows.iter_mut().take(30).skip(1) {
                let mut cs: Vec<char> = row.chars().collect();
                cs[40] = c;
                *row = cs.into_iter().collect();
            }
        }
        let mut map = json!({ "id": "sr-lab", "name": "SR lab", "author": "test", "mode": "ctf", "tiles": rows, "powerups": ["rocket", "spin"] });
        if g != 0.0 {
            map["gravity"] = json!(g);
        }
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = if two { json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]) } else { json!([{ "name": "A", "team": 1 }]) };
        let mut room = Room::from_map(&map, &b, if two { &[1, 2] } else { &[1] }).expect("map engine");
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
        let j = room.players.iter().position(|p| p.name == "B");
        (room, i, j)
    }
    fn place(room: &mut Room, i: usize, x: f64, y: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
        room.sim.set_angular_velocity(h, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, 0.0, 0.0);
    }
    fn settle(room: &mut Room, i: usize, n: usize) {
        for _ in 0..n {
            room.players[i].keys = 0;
            room.step();
        }
    }
    fn body(room: &Room, i: usize) -> (f64, f64, f64, f64, f64) {
        let b = room.sim.body(room.players[i].h);
        (b.px, b.py, b.vx, b.vy, b.w)
    }
    /// a full or `hold`-tick charge then a release with `rel` keys: (spin at release, speed the tick after, tiles
    /// travelled until under 0.5 tiles/s or 900 ticks, ticks, the furthest x)
    fn spin_run(g: f64, x: f64, hold: u32, rel: u32) -> (f64, f64, f64, u32, f64, Room, usize) {
        spin_run_col(g, x, hold, rel, None)
    }
    fn spin_run_col(g: f64, x: f64, hold: u32, rel: u32, col: Option<char>) -> (f64, f64, f64, u32, f64, Room, usize) {
        let (mut room, i, _) = lab_col(g, false, col);
        // (gravity: just above the floor, landed and still before the charge; from y 25 a 40-tick settle was still
        // falling, so a 1-tick tap never charged and read the fall's speed: 7.94)
        let y = if g == 0.0 { 15.0 } else { 29.4 };
        place(&mut room, i, x, y);
        settle(&mut room, i, 40);
        if g != 0.0 {
            let b = body(&room, i);
            assert!(js_hypot(b.2, b.3) < 0.05, "settled before the charge: {:?}", b);
        }
        room.give_powerup(i, PU_SPIN);
        for _ in 0..hold {
            room.players[i].keys = SPACE | KEY_RIGHT;
            room.step();
        }
        let w = body(&room, i).4;
        let x0 = body(&room, i).0;
        room.players[i].keys = rel;
        room.step();
        let v = { let b = body(&room, i); js_hypot(b.2, b.3) };
        let mut t = 1;
        let mut far = x0;
        while t < 900 {
            room.players[i].keys = 0;
            room.step();
            t += 1;
            let b = body(&room, i);
            far = far.max(b.0);
            if js_hypot(b.2, b.3) < 0.5 {
                break;
            }
        }
        (w, v, body(&room, i).0 - x0, t, far, room, i)
    }

    #[test]
    fn spin_numbers() {
        let r = 0.475;
        assert!((spin_rate(SP_FULL, r) - 75.789).abs() < 0.01);
        assert!((launch_speed(SP_FULL, r) - SP_VMAX).abs() < 1e-9);
        assert_eq!(launch_speed(1, r), SP_VMIN);
        assert!(launch_speed(36, r) > SP_VMIN && launch_speed(36, r) < SP_VMAX);
        // (rolling contact: angular momentum about the contact kept, I w0 = I w + m v r with w = v / r, I = m r^2 / 2)
        let (m, w0) = (1.0, spin_rate(SP_FULL, r));
        let i = m * r * r / 2.0;
        let v = i * w0 * r / (i + m * r * r);
        assert!((v - SP_VMAX).abs() < 1e-9);
        // (a third of the spin energy is left: in the roll and its speed)
        let e0 = 0.5 * i * w0 * w0;
        let e1 = 0.5 * m * v * v + 0.5 * i * (v / r) * (v / r);
        assert!((e1 / e0 - 1.0 / 3.0).abs() < 1e-9);
    }

    #[test]
    fn spin_dash_launches_from_its_spin() {
        // (gravity 10, flat floor: braked while charging, the body spun up, then a roll at v = w r / 3)
        let (w, v, d, t, _, room, i) = spin_run(10.0, 6.0, 90, KEY_RIGHT);
        eprintln!("SR spin grav full: w {w:.2} rad/s, launch {v:.2} tiles/s, {d:.2} tiles in {t} ticks");
        // (the floor's grip takes some of the spin each step while it is held back: the burnout)
        assert!(w > 0.5 * spin_rate(SP_FULL, 0.475) && w <= spin_rate(SP_FULL, 0.475) + 0.01, "spin at release {w}");
        assert!(v > SP_VMAX - 1.0 && v < SP_VMAX + 0.5, "launch {v}");
        assert!(d > 6.0, "rolls on: {d}");
        assert_eq!(room.players[i].pw.sr.charges, SP_CHARGES - 1);
        // (a tap launches at the least speed, and it was a launch: a charge used)
        let (_, vt, dt, _, _, rt, it) = spin_run(10.0, 6.0, 1, KEY_RIGHT);
        eprintln!("SR spin grav tap: launch {vt:.2}, {dt:.2} tiles");
        assert_eq!(rt.players[it].pw.sr.charges, SP_CHARGES - 1, "the tap launched");
        assert!(vt > SP_VMIN - 0.5 && vt < SP_VMIN + 0.5, "tap {vt}");
        // (top-down: the same launch; on ice the grip is partial)
        let (wt, vtd, dtd, ttd, _, _, _) = spin_run(0.0, 6.0, 90, KEY_RIGHT);
        let (_, vice, dice, tice, _, _, _) = spin_run(0.0, 41.0, 90, KEY_RIGHT);
        eprintln!("SR spin top-down full: w {wt:.2}, launch {vtd:.2}, {dtd:.2} tiles in {ttd}; on ice launch {vice:.2}, {dice:.2} tiles in {tice}");
        assert!(vtd > SP_VMAX - 1.0 && vtd < SP_VMAX + 0.5, "top-down launch {vtd}");
        // (the body spins as fast as Box2D lets it: a quarter turn a step, 15 pi = 47.12 rad/s, under the charge's 75.8)
        let cap = 0.25 * std::f64::consts::PI * 60.0;
        assert!(wt > f64::min(0.9 * spin_rate(SP_FULL, 0.475), cap - 0.05) && wt <= cap + 0.01, "top-down spin {wt}");
        assert!(vice < vtd * 0.7, "ice grips less: {vice} vs {vtd}");
    }

    #[test]
    fn spin_dash_taps_never_stack() {
        // (3 taps in a row, Right held between them: the speed never goes past a full charge's; a launch added to the
        // speed would climb toward 0.8 v + 5 = v, 25 tiles/s)
        for g in [0.0, 10.0] {
            let (mut room, i, _) = lab(g, false);
            place(&mut room, i, 4.0, if g == 0.0 { 15.0 } else { 29.4 });
            settle(&mut room, i, 40);
            room.give_powerup(i, PU_SPIN);
            let mut top = 0.0f64;
            for _ in 0..3 {
                room.players[i].keys = SPACE | KEY_RIGHT;
                room.step();
                for _ in 0..=SP_REST {
                    room.players[i].keys = KEY_RIGHT;
                    room.step();
                    let b = body(&room, i);
                    top = top.max(js_hypot(b.2, b.3));
                }
            }
            eprintln!("SR spin taps g {g}: top {top:.2}, launches left {}", room.players[i].pw.sr.charges);
            assert_eq!(room.players[i].pw.sr.charges, 0, "three launches");
            assert!(top <= SP_VMAX + 1e-6, "g {g}: taps stacked to {top}");
        }
    }

    #[test]
    fn neither_passes_the_thinnest_wall() {
        // (the thinnest wall a shipped map has: one tile, x 40 to 41, open behind; a solid tile and a diagonal; each
        // powerup at its top speed, 60 Hz steps, from several starts so the contact falls on every phase of a step:
        // the ball's centre never crosses the far face, x 41)
        for col in ['#', '1', '3', '7', '9'] {
            for g in [0.0, 10.0] {
                let mut worst = 0.0f64;
                for k in 0..9 {
                    let x = 30.0 + k as f64 * 0.37;
                    let (_, v, _, _, far, _, _) = spin_run_col(g, x, 90, KEY_RIGHT, Some(col));
                    assert!(v > SP_VMAX - 1.5, "{col} g {g}: launch {v}");
                    assert!(far < 41.0, "spin {col} g {g} x {x}: centre reached {far}, past the far face 41");
                    worst = worst.max(far);
                }
                let mut rworst = 0.0f64;
                for k in 0..5 {
                    let (mut room, i, _) = lab_col(g, false, Some(col));
                    place(&mut room, i, 20.0 + k as f64 * 0.41, if g == 0.0 { 15.0 } else { 29.4 });
                    settle(&mut room, i, 40);
                    room.give_powerup(i, PU_ROCKET);
                    let mut top = 0.0f64;
                    for _ in 0..RK_FUEL {
                        room.players[i].keys = SPACE | KEY_RIGHT;
                        room.step();
                        let b = body(&room, i);
                        top = top.max(b.2);
                        rworst = rworst.max(b.0);
                        assert!(b.0 < 41.0, "rocket {col} g {g}: centre reached {}, past the far face 41", b.0);
                    }
                    assert!(top > RK_TOP - 1.0, "rocket {col} g {g}: reached {top}");
                }
                eprintln!("SR wall {col} g {g}: spin furthest {worst:.3}, rocket furthest {rworst:.3} (near face 40)");
            }
        }
    }

    #[test]
    fn rocket_thrusts_to_its_top_and_runs_dry() {
        // (gravity 10: Space and Up from the floor climbs; never past RK_TOP from thrust; the gauge empties in RK_FUEL)
        let (mut room, i, _) = lab(10.0, false);
        place(&mut room, i, 30.0, 25.0);
        settle(&mut room, i, 40);
        room.give_powerup(i, PU_ROCKET);
        let y0 = body(&room, i).1;
        let (mut top, mut burnt) = (0.0f64, 0);
        for _ in 0..200 {
            room.players[i].keys = SPACE | KEY_UP;
            room.step();
            let b = body(&room, i);
            top = top.max(-b.3);
            if room.players[i].pw.sr.burn {
                burnt += 1;
            }
            if b.1 < 3.0 {
                break;
            }
        }
        let rise = y0 - body(&room, i).1;
        eprintln!("SR rocket grav: rose {rise:.2} tiles, top climb {top:.2}, {burnt} ticks of thrust");
        assert!(rise > 4.0 && top <= RK_TOP + 0.6, "rise {rise} top {top}");
        assert!(burnt <= RK_FUEL as i32);
        // (top-down: Space and Right to RK_TOP, then no more)
        let (mut room, i, _) = lab(0.0, false);
        place(&mut room, i, 3.0, 10.0);
        settle(&mut room, i, 10);
        room.give_powerup(i, PU_ROCKET);
        let mut top = 0.0f64;
        for _ in 0..90 {
            room.players[i].keys = SPACE | KEY_RIGHT;
            room.step();
            top = top.max(body(&room, i).2);
        }
        eprintln!("SR rocket top-down: top {top:.2}, fuel left {}", room.players[i].pw.sr.fuel);
        assert!(top > 9.0 && top <= RK_TOP + 0.6, "top-down top {top}");
    }

    #[test]
    fn spin_dash_bump_is_a_touch_and_no_charge_with_a_flag() {
        // (a full launch into an enemy with no flag: both still alive)
        let (mut room, i, j) = lab(0.0, true);
        let j = j.unwrap();
        place(&mut room, i, 10.0, 10.0);
        place(&mut room, j, 16.0, 10.0);
        room.give_powerup(i, PU_SPIN);
        for _ in 0..80 {
            room.players[i].keys = SPACE | KEY_RIGHT;
            room.players[j].keys = 0;
            room.step();
        }
        for _ in 0..60 {
            room.players[i].keys = 0;
            room.step();
        }
        let vj = body(&room, j).2;
        eprintln!("SR bump: B pushed to {vj:.2} tiles/s; alive {} {}", room.players[i].alive, room.players[j].alive);
        assert!(room.players[i].alive && room.players[j].alive);
        // (carrying: Space charges nothing)
        let (mut room, i, _) = lab(0.0, false);
        place(&mut room, i, 10.0, 10.0);
        room.give_powerup(i, PU_SPIN);
        room.players[i].carrying = 1;
        room.players[i].keys = SPACE;
        room.step();
        assert_eq!(room.players[i].pw.sr.chg, 0, "a carrier can't charge");
        room.players[i].carrying = -1;
        room.players[i].keys = SPACE;
        room.step();
        assert!(room.players[i].pw.sr.chg > 0, "control: charges without the flag");
    }

    /// a run on flipped ground mirrors the same run on the floor: the ball's y about the lab's middle (31 - y), its
    /// vertical speed and spin turned round, the gauge, the charge and the launches the same every tick (Rocket's
    /// default thrust, its aimed thrust, the refill, Spin dash's charge, its launch and the 45 degree cap). While Space
    /// is held and 10 ticks after: the place to 0.01 tiles; the speed to 0.1 tiles/s and the spin to 1 rad/s when not
    /// charging (a charging ball skitters on its contact, so Box2D's float32 noise shows in its speed, not its place,
    /// until the launch, which is held to these again); later only
    /// the place, to 0.05: a fall's landing is not mirrored to the bit by the gravity engine (a plain fall with no
    /// powerup, the control here, bounces apart too)
    #[test]
    fn flip_zone_mirrors_the_floor() {
        // (each case: the powerup, then (keys, ticks) in turn; the flipped run's Up and Down swapped)
        let cases: [(usize, &[(u32, u32)]); 4] = [
            (PU_ROCKET, &[(SPACE, 30), (0, 120)]),
            (PU_ROCKET, &[(SPACE | KEY_RIGHT, 20), (0, 90)]),
            (PU_SPIN, &[(SPACE | KEY_RIGHT, 50), (KEY_RIGHT, 1), (0, 60)]),
            (PU_SPIN, &[(SPACE | KEY_LEFT, 72), (KEY_UP, 1), (0, 60)]),
        ];
        let swap = |k: u32| {
            let mut o = k & !(KEY_UP | crate::sim::KEY_DOWN);
            if k & KEY_UP != 0 {
                o |= crate::sim::KEY_DOWN;
            }
            if k & crate::sim::KEY_DOWN != 0 {
                o |= KEY_UP;
            }
            o
        };
        for (c, (kind, steps)) in cases.iter().enumerate() {
            let mut runs = vec![];
            let mut ix = 0usize;
            let mut window = 0usize;
            for &(k, n) in steps.iter() {
                ix += n as usize;
                if k & SPACE != 0 {
                    window = ix + 10;
                }
            }
            for flip in [false, true] {
                let (mut room, i, _) = lab_any(10.0, false, None, flip);
                place(&mut room, i, 20.0, if flip { 1.6 } else { 29.4 });
                settle(&mut room, i, 60);
                assert!((room.sr_down(i) < 0.0) == flip, "down for the ball");
                room.give_powerup(i, *kind);
                let mut trace = vec![];
                let (mut fuel_low, mut chg_top) = (RK_FUEL, 0);
                for &(k, n) in steps.iter() {
                    for _ in 0..n {
                        room.players[i].keys = if flip { swap(k) } else { k };
                        room.step();
                        let b = body(&room, i);
                        let s = room.players[i].pw.sr;
                        fuel_low = fuel_low.min(s.fuel);
                        chg_top = chg_top.max(s.chg);
                        trace.push((b.0, if flip { 31.0 - b.1 } else { b.1 }, b.2, if flip { -b.3 } else { b.3 }, if flip { -b.4 } else { b.4 }, s.fuel, s.chg, s.charges));
                    }
                }
                runs.push((trace, fuel_low, chg_top));
            }
            let (a, b) = (&runs[0], &runs[1]);
            eprintln!("SR flip case {c}: gauge low {} / {}, top charge {} / {}, end {:?} / {:?}", a.1, b.1, a.2, b.2, a.0.last(), b.0.last());
            if *kind == PU_ROCKET {
                assert!(a.1 < RK_FUEL, "case {c}: thrust used the gauge");
            } else {
                assert!(a.2 > 40, "case {c}: charged");
            }
            for (t, (p, q)) in a.0.iter().zip(b.0.iter()).enumerate() {
                assert_eq!((p.5, p.6, p.7), (q.5, q.6, q.7), "case {c} tick {t}: gauge, charge, launches");
                let d = [(p.0 - q.0).abs(), (p.1 - q.1).abs(), (p.2 - q.2).abs(), (p.3 - q.3).abs(), (p.4 - q.4).abs()];
                if t < window {
                    assert!(d[0] < 0.01 && d[1] < 0.01 && (p.6 > 0 || (d[2] < 0.1 && d[3] < 0.1 && d[4] < 1.0)), "case {c} tick {t}: floor {p:?} vs flipped {q:?}");
                } else {
                    assert!(d[0] < 0.05 && d[1] < 0.05, "case {c} tick {t}: floor {p:?} vs flipped {q:?}");
                }
            }
            let end = a.0.last().unwrap();
            assert_eq!(end.5.max(if *kind == PU_ROCKET { 0 } else { RK_FUEL }), RK_FUEL, "case {c}: the gauge full again after resting on the ground");
        }
        // (control: a plain fall of 2 tiles and its landing, no powerup: the largest mirrored speed gap)
        let mut tr = vec![];
        for flip in [false, true] {
            let (mut room, i, _) = lab_any(10.0, false, None, flip);
            place(&mut room, i, 20.0, if flip { 3.5 } else { 27.5 });
            let mut v = vec![];
            for _ in 0..90 {
                room.players[i].keys = 0;
                room.step();
                v.push(if flip { -body(&room, i).3 } else { body(&room, i).3 });
            }
            tr.push(v);
        }
        let gap = tr[0].iter().zip(tr[1].iter()).map(|(a, b)| (a - b).abs()).fold(0.0, f64::max);
        eprintln!("SR flip control: a plain fall's largest mirrored speed gap {gap:.4} tiles/s");
    }

    /// Rocket's cap, one line: thrust adds speed only while the speed along it is under RK_TOP and never takes the speed
    /// past RK_TOP (over it, it only turns the ball). Swept round 360 degrees from 11 tiles/s along x (top-down, aimed by
    /// the pointer, 60 ticks each): never over RK_TOP, and the speed along the aim still builds (steering kept)
    #[test]
    fn rocket_cap_holds_round_the_aim() {
        let mut worst = 0.0f64;
        for k in 0..72 {
            let ang = k as f64 * 5.0_f64.to_radians();
            let (mut room, i, _) = lab(0.0, false);
            place(&mut room, i, 31.0, 10.0);
            room.sim.set_velocity(room.players[i].h, RK_TOP, 0.0);
            room.give_powerup(i, PU_ROCKET);
            let aim = ((ang / std::f64::consts::TAU * 4096.0).round() as u32) % 4096 + 1;
            let (dx, dy) = (ang.cos(), ang.sin());
            let along0 = RK_TOP * dx;
            let mut top = 0.0f64;
            for _ in 0..60 {
                room.players[i].pw.aim = aim;
                room.players[i].keys = SPACE;
                room.step();
                let b = body(&room, i);
                top = top.max(js_hypot(b.2, b.3));
            }
            let b = body(&room, i);
            let along = b.2 * dx + b.3 * dy;
            worst = worst.max(top);
            assert!(top <= RK_TOP + 1e-4, "aim {k}: {top} past RK_TOP");
            assert!(along >= 9.0 || along - along0 >= 4.0, "aim {k}: steering, along the aim {along0:.2} -> {along:.2}");
        }
        eprintln!("SR rocket 360 sweep: top {worst:.4} (RK_TOP {RK_TOP})");
        // (and a gravity map's thrust with no aim, sideways at the cap: turned, never faster)
        let (mut room, i, _) = lab(10.0, false);
        place(&mut room, i, 31.0, 15.0);
        room.sim.set_velocity(room.players[i].h, 0.0, -RK_TOP);
        room.give_powerup(i, PU_ROCKET);
        let before = js_hypot(body(&room, i).2, body(&room, i).3);
        room.players[i].pw.aim = 1;
        room.players[i].keys = SPACE;
        room.step();
        let b = body(&room, i);
        assert!(b.2 > 0.0 && js_hypot(b.2, b.3) <= before + 0.2, "sideways at the cap: turned ({:.3}, {:.3})", b.2, b.3);
    }

    /// a charge dropped for any reason takes its spin off the body that tick: the ball keeps a roll's spin (f vx / r) and
    /// does not roll away (a stun, a flag, a tag, a death, Spin dash replaced, picked up again, run out)
    #[test]
    fn dropped_charge_takes_its_spin() {
        for why in ["stun", "flag", "tag", "death", "replaced", "again", "ended"] {
            let (mut room, i, j) = lab(10.0, true);
            let j = j.unwrap();
            place(&mut room, i, 20.0, 29.4);
            place(&mut room, j, 50.0, 29.4);
            settle(&mut room, i, 40);
            room.give_powerup(i, PU_SPIN);
            for _ in 0..40 {
                room.players[i].keys = SPACE | KEY_RIGHT;
                room.step();
            }
            let w0 = body(&room, i).4;
            assert!(room.players[i].pw.sr.chg > 30 && w0.abs() > 10.0, "{why}: charging, spin {w0}");
            match why {
                "stun" => room.players[i].stun = 1000,
                "flag" => room.players[i].carrying = 0,
                "tag" => room.pop(i, Some(j), "tag", None),
                "death" => room.pop(i, None, "spike", None),
                "replaced" => room.give_powerup(i, PU_ROCKET),
                "again" => room.give_powerup(i, PU_SPIN),
                _ => room.players[i].pu[PU_SPIN] = 0,
            }
            // (Space held through a stun or a flag pickup; the other drops with nothing held)
            let held = match why { "stun" => SPACE | KEY_RIGHT, "flag" => SPACE, _ => 0 };
            if why != "tag" && why != "death" {
                room.players[i].keys = held;
                room.step();
            }
            let b = body(&room, i);
            let roll = b.2 / room.radius_of(i);
            eprintln!("SR drop {why}: spin {w0:.1} -> {:.2} (roll {roll:.2}), charge {}", b.4, room.players[i].pw.sr.chg);
            assert_eq!(room.players[i].pw.sr.chg, 0, "{why}: dropped");
            assert!((b.4 - roll).abs() < 1.0, "{why}: spin {} kept, a roll is {roll}", b.4);
            if why == "tag" || why == "death" {
                continue;
            }
            let mut top = 0.0f64;
            for _ in 0..30 {
                room.players[i].keys = held;
                room.step();
                let b = body(&room, i);
                top = top.max(js_hypot(b.2, b.3));
            }
            assert!(top < 0.5, "{why}: rolled to {top} tiles/s after the drop");
        }
    }

    #[test]
    fn same_inputs_same_run() {
        let a = spin_run(10.0, 6.0, 50, KEY_LEFT | KEY_UP);
        let b = spin_run(10.0, 6.0, 50, KEY_LEFT | KEY_UP);
        assert_eq!((a.0.to_bits(), a.1.to_bits(), a.2.to_bits(), a.3), (b.0.to_bits(), b.1.to_bits(), b.2.to_bits(), b.3));
    }

    #[test]
    fn map_only_kinds() {
        use super::super::rules::powerups_for;
        // (no pool: never, even with the switch on)
        assert!(!powerups_for(&json!({ "extraPu": 1, "pu_rocket": 1, "pu_spin": 1 }), &json!({})).iter().any(|k| *k == "rocket" || *k == "spin"));
        assert!(!powerups_for(&json!({ "pu_rocket": 1 }), &json!({ "gravity": 10, "powerups": ["jet"] })).contains(&"rocket"));
        // (a pool that places them: given, extras or not; a switch off takes it out)
        assert_eq!(powerups_for(&json!({}), &json!({ "powerups": ["rocket", "spin"] })), vec!["rocket", "spin"]);
        assert_eq!(powerups_for(&json!({ "pu_spin": 0 }), &json!({ "gravity": 10, "powerups": ["grip", "rocket", "spin"] })), vec!["grip", "rocket"]);
    }
}
