//! An arena with a ceiling (MapDef.shell, shared/shell.ts and shared/shellMove.ts): Boostball's Skyvault (and Skate
//! rink's). The floor curves up into tall walls all round (the rounded corners too), the walls curve over into a flat
//! ceiling, goal mouths are boxes cut into the end walls (rounded inside when the map says). Balls ride it in 3D: the
//! physics still moves them across the plan and does ball on ball; the arena's tile walls touch nothing (their mask 0,
//! createWorld); after each step a ball's height moves by its climb and its centre is pushed back clear of the surface,
//! the velocity into it taken off (a glancing touch rolls along, a hard one bounces). A ball's state is its plan place
//! and velocity and its Air: z (its bottom over the floor), vz, and sf (1 while touching the arena off the floor).
//! Off the floor the keys are shellKeys' (the move keys drive along a wall, Boost thrusts, Jump pushes off; flying,
//! Boost the way you steer, up with Jump, down with neither); every tick after the step shellAir (instead of stepAir).
//! Balls meet when they overlap in 3D, wherever they are (airMeet); setFlying only changes the drag here. The
//! snapshot's arena block (0xB9) carries every live ball's sf, z and vz, the mode's big ball too.
//! A park inside the arena (terrain on its floor, Skate rink): past the curve and SHELL_BAND more, touching nothing of
//! it, a ball runs the terrain's own flight (air.rs) under the arena's gravity and flat ceiling; anywhere else the
//! arena's, its height measured from the floor under it.
use super::{js_hypot, Room};
use crate::sim::DT;
use serde_json::Value;

/// shell.ts SHELL
pub const GRAVITY: f64 = 20.0;
const STICK: f64 = 3.5;
const STICK_DOWN: f64 = 5.0;
const WALL_GRAV: f64 = 0.5;
const STICK_PULL: f64 = 6.0;
const SURF_DRAG: f64 = 0.25;
const JUMP: f64 = 7.0;
const AIR_THRUST: f64 = 32.0;
const AIR_CAP: f64 = 13.0;
const UP_ANGLE: f64 = std::f64::consts::PI / 3.0;
const SLIDE: f64 = 0.5;
const WALL_BOUNCE: f64 = 0.2;
const MAX_SPEED: f64 = 26.0;
/// shell.ts SNAP_SHELL_MARK
pub const SNAP_SHELL_MARK: u8 = 0xb9;
/// constants.ts PHYS.accel, maxSpeed, airDamping (shellKeys and shellDamping read PHYS, not the room's tuning)
const PHYS_ACCEL: f64 = 3.75;
const PHYS_MAX_SPEED: f64 = 6.25;
const PHYS_AIR_DAMPING: f64 = 0.05;
/// constants.ts PHYS.damping: sameDamping(0.5) (setFlying(false) in the arena sets it)
pub const PHYS_DAMPING: f64 = 0.5 / (1.0 - 0.5 * DT);
/// boost.ts BOOST.accel, cap, minSpeed
const BOOST_ACCEL: f64 = 15.0;
const BOOST_CAP: f64 = 11.5;
const BOOST_MIN_SPEED: f64 = 0.5;
/// constants.ts keys
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;
const KEY_ACTION: u32 = 16;
const KEY_JUMP: u32 = 128;
const KEY_BOOST: u32 = 256;
/// air.ts HOP.rest
const HOP_REST: u32 = 0;
/// shellMove.ts SHELL_BAND: past the arena's curve by this much, a ball touching nothing of it rides a park's terrain
const SHELL_BAND: f64 = 1.5;

/// V8's Math.hypot of three numbers (builtins/math.tq), as room.rs js_hypot for two
pub fn js_hypot3(a: f64, b: f64, c: f64) -> f64 {
    let v = [a.abs(), b.abs(), c.abs()];
    if v.iter().any(|x| *x == f64::INFINITY) {
        return f64::INFINITY;
    }
    if a.is_nan() || b.is_nan() || c.is_nan() {
        return f64::NAN;
    }
    let max = v[0].max(v[1]).max(v[2]);
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut comp) = (0.0f64, 0.0f64);
    for x in v {
        let n = x / max;
        let summand = n * n - comp;
        let pre = sum + summand;
        comp = (pre - sum) - summand;
        sum = pre;
    }
    sum.sqrt() * max
}
/// Math.sign
fn js_sign(v: f64) -> f64 {
    if v > 0.0 {
        1.0
    } else if v < 0.0 {
        -1.0
    } else {
        v
    }
}

/// shell.ts ShellGoal
#[derive(Clone, Debug)]
pub struct Goal {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    h: f64,
    round: f64,
}
/// shell.ts Shell (shellOf)
#[derive(Clone, Debug)]
pub struct Shell {
    r: f64,
    pub h: f64,
    pub lo: f64,
    hi: f64,
    goals: Vec<Goal>,
    cx: f64,
    cy: f64,
    hx: f64,
    hy: f64,
}
/// the map's arena, or None (most maps)
pub fn shell_of(def: &Value) -> Option<Shell> {
    let d = &def["shell"];
    if !d.is_object() {
        return None;
    }
    let n = |v: &Value, k: &str| v[k].as_f64().unwrap_or(f64::NAN);
    let (x0, y0, x1, y1, r) = (n(d, "x0"), n(d, "y0"), n(d, "x1"), n(d, "y1"), n(d, "r"));
    let goals = d["goals"].as_array().map_or(vec![], |a| a.iter().map(|g| Goal { x0: n(g, "x0"), y0: n(g, "y0"), x1: n(g, "x1"), y1: n(g, "y1"), h: n(g, "h"), round: g["round"].as_f64().unwrap_or(0.0) }).collect());
    Some(Shell { r, h: n(d, "h"), lo: n(d, "lo"), hi: n(d, "hi"), goals, cx: (x0 + x1) / 2.0, cy: (y0 + y1) / 2.0, hx: (x1 - x0) / 2.0 - r, hy: (y1 - y0) / 2.0 - r })
}

/// shell.ts ShellGap: the gap of a ball's centre from the surface (negative: into it), the way out, and (shellPush) the
/// centre once clear
#[derive(Clone, Copy, Debug, Default)]
pub struct Gap {
    pub gap: f64,
    pub nx: f64,
    pub ny: f64,
    pub nz: f64,
    pub x: f64,
    pub y: f64,
    pub h: f64,
}

impl Shell {
    /// planAt: how far in from the field's edge, and the inward normal
    pub fn plan_at(&self, x: f64, y: f64) -> (f64, f64, f64) {
        let (dx, dy) = (x - self.cx, y - self.cy);
        let (sx, sy) = (if dx < 0.0 { -1.0 } else { 1.0 }, if dy < 0.0 { -1.0 } else { 1.0 });
        let (qx, qy) = (dx.abs() - self.hx, dy.abs() - self.hy);
        if qx > 0.0 && qy > 0.0 {
            let d = js_hypot(qx, qy);
            (self.r - d, (-sx * qx) / d, (-sy * qy) / d)
        } else if qx > qy {
            (self.r - qx, -sx, 0.0)
        } else {
            (self.r - qy, 0.0, -sy)
        }
    }
    /// crossGap: the cross-section, a box u ≥ r, r ≤ height ≤ h − r with its two wall-side corners rounded
    fn cross_gap(&self, u: f64, h: f64, r: f64) -> (f64, f64, f64) {
        let (lo, hi, hh) = (self.lo, self.hi, self.h);
        if u < lo && h < lo {
            let (du, dh) = (u - lo, h - lo);
            let d = js_hypot(du, dh);
            return if d < 1e-9 { (lo - r, 0.0, 1.0) } else { (lo - r - d, -du / d, -dh / d) };
        }
        if u < hi && h > hh - hi {
            let (du, dh) = (u - hi, h - (hh - hi));
            let d = js_hypot(du, dh);
            return if d < 1e-9 { (hi - r, 0.0, -1.0) } else { (hi - r - d, -du / d, -dh / d) };
        }
        let (mut gap, mut nu, mut nh) = (u - r, 1.0, 0.0);
        if h - r < gap {
            gap = h - r;
            nu = 0.0;
            nh = 1.0;
        }
        if hh - r - h < gap {
            gap = hh - r - h;
            nu = 0.0;
            nh = -1.0;
        }
        (gap, nu, nh)
    }
    /// gapAt: the gap and the way out at a ball's centre (x, y, height h), radius r: the arena or a goal box, whichever
    /// is freer
    pub fn gap_at(&self, x: f64, y: f64, h: f64, r: f64) -> Gap {
        let (u, px, py) = self.plan_at(x, y);
        let (cg, nu, nh) = self.cross_gap(u, h, r);
        let mut o = Gap { gap: cg, nx: nu * px, ny: nu * py, nz: nh, ..Default::default() };
        for g in &self.goals {
            if g.round != 0.0 {
                let (gg, nx, ny, nz) = self.round_goal_gap(g, x, y, h, r);
                if gg > o.gap {
                    o.gap = gg;
                    o.nx = nx;
                    o.ny = ny;
                    o.nz = nz;
                }
                continue;
            }
            // (inside distances to each face of the box shrunk by r: the least is the gap)
            let (mut gg, mut nx, mut ny, mut nz) = (x - (g.x0 + r), 1.0, 0.0, 0.0);
            let mut f = |d: f64, ax: f64, ay: f64, az: f64| {
                if d < gg {
                    gg = d;
                    nx = ax;
                    ny = ay;
                    nz = az;
                }
            };
            f(g.x1 - r - x, -1.0, 0.0, 0.0);
            f(y - (g.y0 + r), 0.0, 1.0, 0.0);
            f(g.y1 - r - y, 0.0, -1.0, 0.0);
            f(h - r, 0.0, 0.0, 1.0);
            f(g.h - r - h, 0.0, 0.0, -1.0);
            if gg > o.gap {
                o.gap = gg;
                o.nx = nx;
                o.ny = ny;
                o.nz = nz;
            }
        }
        o
    }
    /// roundGoalGap: a box with every inside edge and corner rounded, its side open to the field pushed out so that side
    /// stays square; the box's rounded signed distance less the ball's radius, the way out its slope
    fn round_goal_gap(&self, g: &Goal, x: f64, y: f64, h: f64, r: f64) -> (f64, f64, f64, f64) {
        let k = g.round;
        let (mut x0, mut x1, mut y0, mut y1) = (g.x0, g.x1, g.y0, g.y1);
        let (gx, gy) = ((g.x0 + g.x1) / 2.0, (g.y0 + g.y1) / 2.0);
        if (gx - self.cx).abs() * (y1 - y0) >= (gy - self.cy).abs() * (x1 - x0) {
            if gx < self.cx {
                x1 += k;
            } else {
                x0 -= k;
            }
        } else if gy < self.cy {
            y1 += k;
        } else {
            y0 -= k;
        }
        let (cx, cy, cz) = ((x0 + x1) / 2.0, (y0 + y1) / 2.0, g.h / 2.0);
        let (px, py, pz) = (x - cx, y - cy, h - cz);
        let (qx, qy, qz) = (px.abs() - ((x1 - x0) / 2.0 - k), py.abs() - ((y1 - y0) / 2.0 - k), pz.abs() - (g.h / 2.0 - k));
        let (ox, oy, oz) = (qx.max(0.0), qy.max(0.0), qz.max(0.0));
        let out = js_hypot3(ox, oy, oz);
        if out > 1e-9 {
            (k - out - r, (-js_sign(px) * ox) / out, (-js_sign(py) * oy) / out, (-js_sign(pz) * oz) / out)
        } else {
            let m = qx.max(qy).max(qz);
            let (mut nx, mut ny, mut nz) = (0.0, 0.0, 0.0);
            if m == qz {
                nz = if pz < 0.0 { 1.0 } else { -1.0 };
            } else if m == qx {
                nx = if px < 0.0 { 1.0 } else { -1.0 };
            } else {
                ny = if py < 0.0 { 1.0 } else { -1.0 };
            }
            (k - m - r, nx, ny, nz)
        }
    }
    /// shellPush: the ball's centre pushed clear of the surface (a few passes, for the goal posts' sharp edges); whether
    /// it was into it, the gap before the push, the clear centre and the normal where it ended
    pub fn push(&self, x0: f64, y0: f64, h0: f64, r: f64) -> (bool, Gap) {
        let (mut x, mut y, mut h) = (x0, y0, h0);
        let mut o = self.gap_at(x, y, h, r);
        let first = o.gap;
        let mut i = 0;
        while i < 4 && o.gap < 0.0 {
            let k = -o.gap + 1e-9;
            x += o.nx * k;
            y += o.ny * k;
            h += o.nz * k;
            o = self.gap_at(x, y, h, r);
            i += 1;
        }
        o.gap = first;
        o.x = x;
        o.y = y;
        o.h = h;
        (first < 0.0, o)
    }
    /// near a goal's box (shellMove's quick way out on the floor)
    fn near_goal(&self, x: f64, y: f64) -> bool {
        self.goals.iter().any(|g| x > g.x0 - 1.0 && x < g.x1 + 1.0 && y > g.y0 - 1.0 && y < g.y1 + 1.0)
    }
}

/// shell.ts surfaceWish: the move keys' plan wish as a direction along the surface with normal n (unit or 0)
fn surface_wish(n: &Gap, wx: f64, wy: f64) -> [f64; 3] {
    let mut out = [0.0f64; 3];
    if wx == 0.0 && wy == 0.0 {
        return out;
    }
    let a = js_hypot(n.nx, n.ny);
    if n.nz < -0.7 || a < 1e-6 {
        let d = wx * n.nx + wy * n.ny;
        out = [wx - d * n.nx, wy - d * n.ny, -d * n.nz];
    } else {
        let (px, py) = (n.nx / a, n.ny / a);
        let (tcx, tcy, tcz) = (-n.nz * px, -n.nz * py, a);
        let (tax, tay) = (-py, px);
        let toward = -(wx * px + wy * py);
        let side = wx * tax + wy * tay;
        out = [toward * tcx + side * tax, toward * tcy + side * tay, toward * tcz];
    }
    let l = js_hypot3(out[0], out[1], out[2]);
    if l < 1e-9 {
        [0.0; 3]
    } else {
        [out[0] / l, out[1] / l, out[2] / l]
    }
}

/// shell.ts ShellMove: the gravity, the floor's and the walls' bounces, and (players) whether it sticks this tick: Some(
/// (just pushed off, boosting this tick))
#[derive(Clone, Copy, Debug)]
pub struct Move {
    pub g: f64,
    pub floor_e: f64,
    pub floor_min: f64,
    pub wall_e: f64,
    pub stick: Option<(bool, bool)>,
}
impl Move {
    /// PLAYER.stickNow: fast enough, or boosting this tick, and not just pushed off
    fn stick_now(&self, nz: f64, sp: f64) -> bool {
        match self.stick {
            None => false,
            Some((rest, on)) => !rest && (on || sp >= if nz < -0.3 { STICK_DOWN } else { STICK }),
        }
    }
}
/// a body's state as shellMove reads and writes it
#[derive(Clone, Copy, Debug)]
pub struct MoveBody {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub damping: f64,
    pub z: f64,
    pub vz: f64,
    pub sf: u8,
}
/// shell.ts SHELL_OUT: on the floor now, a hard landing, moved
#[derive(Clone, Copy, Debug, Default)]
pub struct Out {
    pub floor: bool,
    pub hard: bool,
    pub moved: bool,
}
/// shellMove: one tick of height for a ball in the arena, after the step: gravity (only along the surface, a share of
/// it, while it sticks), the climb, the push clear of the surface and what that does to the velocity. Returns the new
/// state (b: place, velocity and air) and what happened; None when nothing changes (on the floor, well in from the edge)
pub fn shell_move(s: &Shell, b: &mut MoveBody, r: f64, m: &Move) -> Out {
    let (qx, qy, v0x, v0y) = (b.x, b.y, b.vx, b.vy);
    let (mut vx, mut vy, mut vz) = (b.vx, b.vy, b.vz);
    let grounded = b.z <= 0.0;
    let mut h = r + b.z.max(0.0);
    let was_on = grounded || b.sf == 1;
    let mut out = Out { floor: grounded, hard: false, moved: false };
    if grounded {
        vz = 0.0;
        if s.plan_at(qx, qy).0 > s.lo + 0.05 && !s.near_goal(qx, qy) {
            return out;
        }
    } else {
        let (mut ax, mut ay, mut az) = (0.0, 0.0, -m.g);
        if b.sf == 1 {
            let g0 = s.gap_at(qx, qy, h, r);
            if g0.nz < 0.7 && m.stick_now(g0.nz, js_hypot3(vx, vy, vz)) {
                let k = m.g * g0.nz * WALL_GRAV;
                ax = k * g0.nx - g0.nx * STICK_PULL;
                ay = k * g0.ny - g0.ny * STICK_PULL;
                az = (-m.g + m.g * g0.nz * g0.nz) * WALL_GRAV - g0.nz * STICK_PULL;
            }
        }
        vx += ax * DT;
        vy += ay * DT;
        vz += az * DT;
        vz /= 1.0 + DT * b.damping;
        h += vz * DT;
    }
    let (hit, g1) = s.push(qx, qy, h, r);
    let mut contact = false;
    let (mut x, mut y) = (qx, qy);
    if hit {
        contact = true;
        let (nx, ny, nz) = (g1.nx, g1.ny, g1.nz);
        let vn = vx * nx + vy * ny + vz * nz;
        if vn < 0.0 {
            let sp = js_hypot3(vx, vy, vz);
            if (was_on && -vn < SLIDE * sp) || -vn < 0.8 {
                vx -= vn * nx;
                vy -= vn * ny;
                vz -= vn * nz;
                if was_on {
                    let s2 = js_hypot3(vx, vy, vz);
                    if s2 > 1e-6 {
                        let k = sp / s2;
                        vx *= k;
                        vy *= k;
                        vz *= k;
                    }
                }
            } else {
                let e = if nz > 0.7 { if -vn > m.floor_min { m.floor_e } else { 0.0 } } else if m.stick_now(nz, js_hypot3(vx - vn * nx, vy - vn * ny, vz - vn * nz)) { 0.0 } else { m.wall_e };
                vx -= (1.0 + e) * vn * nx;
                vy -= (1.0 + e) * vn * ny;
                vz -= (1.0 + e) * vn * nz;
                if -vn > 2.5 {
                    out.hard = true;
                }
            }
        }
        x = g1.x;
        y = g1.y;
        h = g1.h;
    } else if was_on && !grounded && g1.gap < 0.02 {
        contact = true;
    }
    let sp = js_hypot3(vx, vy, vz);
    if sp > MAX_SPEED {
        let k = MAX_SPEED / sp;
        vx *= k;
        vy *= k;
        vz *= k;
    }
    let floor = contact && g1.nz > 0.999 && h - r < 1e-6 && vz <= 1e-6;
    if floor {
        if was_on && !grounded && vz.abs() > 1e-9 {
            let (s0, s1) = (js_hypot3(vx, vy, vz), js_hypot(vx, vy));
            if s1 > 1e-6 {
                vx *= s0 / s1;
                vy *= s0 / s1;
            }
        }
        b.z = 0.0;
        b.vz = 0.0;
        b.sf = 0;
    } else {
        b.z = (h - r).max(1e-6);
        b.vz = vz;
        b.sf = if contact { 1 } else { 0 };
    }
    out.floor = floor;
    if x != qx || y != qy {
        b.x = x;
        b.y = y;
        out.moved = true;
    }
    if vx != v0x || vy != v0y {
        b.vx = vx;
        b.vy = vy;
    }
    out
}

/// shellMove.ts wishOf: the move keys as a plan direction (unit or 0)
fn wish_of(keys: u32) -> (f64, f64) {
    let mut x = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
    let mut y = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
    if x != 0.0 && y != 0.0 {
        x *= std::f64::consts::FRAC_1_SQRT_2;
        y *= std::f64::consts::FRAC_1_SQRT_2;
    }
    (x, y)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a ball's air in the arena: z, vz, sf (air.rs keeps it by body)
    fn shell_air_of(&self, h: i32) -> super::air::Air {
        self.sim.ground.as_ref().map_or_else(Default::default, |g| g.air_of(h))
    }
    fn shell_set_air(&mut self, h: i32, a: super::air::Air) {
        if let Some(g) = self.sim.ground.as_mut() {
            g.air.insert(h, a);
        }
    }
    /// setFlying in the arena: only the drag (every ball keeps meeting every other)
    fn shell_set_damping(&mut self, h: i32, d: f64) {
        if self.sim.bodies[h as usize].damping != d {
            self.sim.bodies[h as usize].damping = d;
            unsafe { crate::tb2::tb_body_set_damping(h, d as f32, self.phys.angular_damping as f32) };
        }
    }
    /// shellMove.ts shellKeys: one tick of keys for a ball off the floor in the arena (instead of airKeys). boost: the
    /// game has Boost; max_scale: the mode's top speed share; keep: this tick's thrust is free (bbBoostFree, boostInf)
    pub(crate) fn shell_keys(&mut self, i: usize, keys: u32, boost: bool, max_scale: f64, keep: bool) {
        let Some(s) = self.sim.shell.clone() else { return };
        let h = self.players[i].h;
        let jk = keys & KEY_JUMP != 0;
        let fresh = jk && !self.players[i].pw.jump_key;
        self.players[i].pw.jump_key = jk;
        self.players[i].action = keys & KEY_ACTION != 0;
        self.players[i].pw.boost_on = false;
        if self.players[i].frozen > 0 || self.players[i].stun > 0 {
            return;
        }
        let r = self.radius_of(i);
        let (qx, qy, v0x, v0y) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
        let mut a = self.shell_air_of(h);
        let (mut vx, mut vy, mut vz) = (v0x, v0y, a.vz);
        let (wx, wy) = wish_of(keys);
        let thrust = boost && keys & KEY_BOOST != 0 && self.players[i].pw.boost > 0;
        if a.sf == 1 {
            // (over a park the ball's height is the ground's plus z: terrain.rs; none here)
            let n = s.gap_at(qx, qy, r + self.ground_under(h) + a.z, r);
            if fresh && self.players[i].dash_cd == 0 {
                vx += n.nx * JUMP;
                vy += n.ny * JUMP;
                vz += n.nz * JUMP;
                a.sf = 0;
                self.players[i].dash_cd = HOP_REST;
            } else {
                let w = surface_wish(&n, wx, wy);
                let has = w[0] != 0.0 || w[1] != 0.0 || w[2] != 0.0;
                if has {
                    let along = vx * w[0] + vy * w[1] + vz * w[2];
                    let top = PHYS_MAX_SPEED * max_scale;
                    if along < top {
                        let dv = (PHYS_ACCEL * DT).min(top - along);
                        vx += w[0] * dv;
                        vy += w[1] * dv;
                        vz += w[2] * dv;
                    }
                }
                if thrust {
                    let (mut dx, mut dy, mut dz) = (w[0], w[1], w[2]);
                    if !has {
                        let sp = js_hypot3(vx, vy, vz);
                        if sp >= BOOST_MIN_SPEED {
                            dx = vx / sp;
                            dy = vy / sp;
                            dz = vz / sp;
                        }
                    }
                    if dx != 0.0 || dy != 0.0 || dz != 0.0 {
                        if !keep {
                            self.players[i].pw.boost -= 1;
                        }
                        self.players[i].pw.boost_on = true;
                        let along = vx * dx + vy * dy + vz * dz;
                        let cap = BOOST_CAP * max_scale;
                        if along < cap {
                            let dv = (BOOST_ACCEL * DT).min(cap - along);
                            vx += dx * dv;
                            vy += dy * dv;
                            vz += dz * dv;
                        }
                    }
                }
            }
        } else if thrust {
            // (flying: the way you steer; with Jump held, angled up (straight up with no move key); neither: straight
            // down, BB_DIVE_LIVE)
            let (mut dx, mut dy, mut dz) = (wx, wy, 0.0);
            if jk {
                let (c, sn) = (crate::jsmath::cos(UP_ANGLE), crate::jsmath::sin(UP_ANGLE));
                if wx != 0.0 || wy != 0.0 {
                    dx = wx * c;
                    dy = wy * c;
                    dz = sn;
                } else {
                    dz = 1.0;
                }
            } else if wx == 0.0 && wy == 0.0 {
                dz = -1.0;
            }
            if dx != 0.0 || dy != 0.0 || dz != 0.0 {
                if !keep {
                    self.players[i].pw.boost -= 1;
                }
                self.players[i].pw.boost_on = true;
                let along = vx * dx + vy * dy + vz * dz;
                let cap = AIR_CAP * max_scale;
                if along < cap {
                    let dv = (AIR_THRUST * DT).min(cap - along);
                    vx += dx * dv;
                    vy += dy * dv;
                    vz += dz * dv;
                }
            }
        }
        if vx != v0x || vy != v0y {
            self.sim.set_velocity(h, vx, vy);
        }
        a.vz = vz;
        self.shell_set_air(h, a);
    }
    /// shellMove.ts shellAir: one tick of height for a live player's ball in the arena (instead of stepAir), after the
    /// step; then its drag (shellDamping)
    pub(crate) fn shell_air(&mut self, i: usize) {
        let Some(s) = self.sim.shell.clone() else { return };
        let h = self.players[i].h;
        let r = self.radius_of(i);
        let park = self.sim.ground.as_ref().map_or(false, |g| g.real());
        let mut a = self.shell_air_of(h);
        // (a park's floor, Skate rink: past the curve by SHELL_BAND and touching nothing of the arena, the terrain's own
        // flight under the arena's gravity and its flat ceiling, air.rs)
        if park && a.sf != 1 && s.plan_at(self.sim.body(h).px, self.sim.body(h).py).0 >= s.lo + SHELL_BAND {
            let launch = self.step_air_ground(i, GRAVITY);
            let mut a = self.shell_air_of(h);
            if a.z > 0.0 {
                let top = s.h - 2.0 * r - self.ground_under(h);
                if a.z > top {
                    a.z = top;
                    if a.vz > 0.0 {
                        a.vz = -a.vz * WALL_BOUNCE;
                    }
                    self.shell_set_air(h, a);
                }
            }
            if launch {
                let (id, t) = (self.players[i].id, self.tick);
                self.highlights.launch(id, t);
            }
            return;
        }
        let was = a.z > 0.0;
        // (over a park: the height from the arena's floor while the arena moves it)
        let g0 = if park && was { let (px, py) = (self.players[i].ppx, self.players[i].ppy); self.sim.ground.as_ref().unwrap().sample(px, py).h } else { 0.0 };
        if g0 != 0.0 {
            a.z += g0;
        }
        let st = self.sim.body(h);
        let mut b = MoveBody { x: st.px, y: st.py, vx: st.vx, vy: st.vy, damping: st.damping, z: a.z, vz: a.vz, sf: a.sf };
        let m = Move { g: GRAVITY, floor_e: 0.0, floor_min: 0.0, wall_e: WALL_BOUNCE, stick: Some((self.players[i].dash_cd > 0, self.players[i].pw.boost_on)) };
        let out = shell_move(&s, &mut b, r, &m);
        if self.pred.is_some() {
            self.pred_shell_air(h, out.hard);
        }
        let angle = self.sim.body(h).angle;
        if out.moved {
            self.sim.set_transform(h, b.x, b.y, angle);
        }
        self.sim.set_velocity(h, b.vx, b.vy);
        // (Air.up is the air's collision group, which the arena never sets: every ball keeps meeting every other)
        self.shell_set_air(h, super::air::Air { z: b.z, vz: b.vz, up: false, sf: b.sf });
        if park && b.z > 0.0 {
            let g1 = self.ground_under(h);
            if g1 != 0.0 {
                let mut a = self.shell_air_of(h);
                a.z -= g1;
                if a.z <= 0.0 {
                    // (down onto the park: landed, setFlying(false))
                    self.shell_set_air(h, Default::default());
                    self.shell_set_damping(h, PHYS_DAMPING);
                } else {
                    self.shell_set_air(h, a);
                }
            }
        }
        let a = self.shell_air_of(h);
        let up = a.z > 0.0;
        if up != was {
            let d = if up { PHYS_AIR_DAMPING } else { PHYS_DAMPING };
            self.shell_set_damping(h, d);
        }
        // (shellDamping: on the floor the floor's own; on a surface the surface's drag, else the air's)
        if a.z > 0.0 {
            let d = if a.sf == 1 { SURF_DRAG } else { PHYS_AIR_DAMPING };
            self.shell_set_damping(h, d);
        }
    }
    /// air.ts groundOf: the ground's height under a ball (0 off a park)
    pub(crate) fn ground_under(&self, h: i32) -> f64 {
        match self.sim.ground.as_ref().filter(|g| g.real()) {
            Some(g) => { let b = self.sim.body(h); g.sample(b.px, b.py).h }
            None => 0.0,
        }
    }
    /// Room.shellTag's body: (id, sf, z f32, vz f32) for every live ball (in the room's order, a hidden set left out),
    /// then the mode's big ball (PUCK_ID); None off an arena or with nobody in it
    pub(crate) fn shell_block(&self, hidden: Option<&[u8]>) -> Option<Vec<u8>> {
        self.sim.shell.as_ref()?;
        let mut out = vec![];
        for p in &self.players {
            if !p.alive || p.h < 0 || hidden.map_or(false, |hs| hs.contains(&p.id)) {
                continue;
            }
            let a = self.shell_air_of(p.h);
            push_rec(&mut out, p.id, a.sf, a.z, a.vz);
        }
        if let Some((z, vz, sf)) = self.bb_big_air() {
            push_rec(&mut out, super::rally::PUCK_ID, sf, z, vz);
        }
        (!out.is_empty()).then_some(out)
    }
}
fn push_rec(out: &mut Vec<u8>, id: u8, sf: u8, z: f64, vz: f64) {
    out.push(id);
    out.push(if sf != 0 { 1 } else { 0 });
    out.extend_from_slice(&(z as f32).to_le_bytes());
    out.extend_from_slice(&(vz as f32).to_le_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hypot3_as_v8() {
        assert_eq!(js_hypot3(3.0, 4.0, 12.0), 13.0);
        assert_eq!(js_hypot3(0.0, 0.0, 0.0), 0.0);
        assert_eq!(js_hypot3(f64::NAN, f64::INFINITY, 1.0), f64::INFINITY);
    }
}

/// createWorld in an arena with a ceiling: every wall built so far (the tiles' walls, low walls, one-way lines, posts,
/// button walls, doors) touches nothing, in physics.ts's walk: the world's bodies newest first, each body's fixtures
/// newest first (the walls body's loops and drawn rings, `fx`; elsewhere a shape is its fixture), each fixture's
/// shapes in the order they were made; called before the pieces and the rest are built
pub(crate) fn walls_off(shapes: &[Value]) {
    let mut walls: Vec<(i64, i64, i64)> = shapes.iter().filter(|s| s["kind"].as_str() == Some("wall")).map(|s| { let h = s["h"].as_i64().unwrap(); (s["body"].as_i64().unwrap_or(-1), s["fx"].as_i64().unwrap_or(h), h) }).collect();
    walls.sort_by(|a, b| b.0.cmp(&a.0).then(b.1.cmp(&a.1)).then(a.2.cmp(&b.2)));
    for (_, _, h) in walls {
        unsafe { crate::tb2::tb_shape_set_filter(h as i32, 1, 0, 0) };
    }
}
