use super::*;

/// constants.ts GRAV_FEEL2: a plain floor's brake with no key (tiles/s²); a fall's gravity over the rise's
pub(crate) const GROUND_STOP: f64 = 6.0;
pub(crate) const FALL_MUL: f64 = 1.2;

/// the feel this build plays (on a gravity map that isn't a mini-game or an arena with a ceiling: boxy.rs box_map)
pub const FEEL: u32 = 9;
/// feel 4: the fall key's pull in the air over gravity's, and the fall speed (tiles/s) its extra stops at (0.4 tiles a
/// tick at 60 Hz, under the ball's radius 0.475)
pub(crate) const FAST_FALL: f64 = 2.0;
pub(crate) const FF_MAX: f64 = 24.0;
#[cfg(test)]
thread_local! {
    /// the feel tests' FAST_FALL to try (0: FAST_FALL)
    pub(crate) static FF_TRY: std::cell::Cell<f64> = const { std::cell::Cell::new(0.0) };
}
/// FAST_FALL (a test's FF_TRY when set)
#[inline]
pub(crate) fn fast_fall() -> f64 {
    #[cfg(test)]
    {
        let t = FF_TRY.with(|c| c.get());
        if t > 0.0 {
            return t;
        }
    }
    FAST_FALL
}
/// compare's and goldens' GRAV_FEEL=<n>: the room plays feel n (1: the first) whatever its phys says (0: unset; a
/// control)
pub static FORCE: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// the feel a room plays: compare's GRAV_FEEL, else its phys's gravityFeel (the page's predictor: the room's word,
/// RoomInfo gf, 0 from a room that says none), else this build's FEEL
pub fn feel_of(ph: &Value) -> u32 {
    let f = FORCE.load(std::sync::atomic::Ordering::Relaxed);
    if f != 0 {
        return f;
    }
    ph["gravityFeel"].as_f64().filter(|v| v.is_finite() && *v >= 0.0).map_or(FEEL, |v| v as u32)
}

/// a kick off a wall on side -`out`: at least `side` out and `up` up, a faster speed either way kept (f: gravity's way)
pub(crate) fn kick_keep(out: f64, side: f64, up: f64, vx: f64, vy: f64, f: f64) -> (f64, f64) {
    (out * side.max(vx * out), -f * up.max(-vy * f))
}

/// a spring launched this ball (gpieces.rs): no jump of the floor's left to replace or cut it, the air jump back
pub(crate) fn sprung(j: &mut super::gravity::JumpState) {
    j.rising = false;
    j.coy = 0;
    j.jb = 0;
    j.lw = 0;
    j.gn = false;
    j.give_air();
}

/// slope-roll's control (gravity feel 9): SLOPE_ROLL_OFF=1 (native), or a test's SLOPE_TRY 3 (both parts kept as before)
pub(crate) fn slope_off() -> bool {
    static OFF: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OFF.get_or_init(|| std::env::var("SLOPE_ROLL_OFF").as_deref() == Ok("1"))
}
#[cfg(test)]
thread_local! {
    /// a test's slope-roll parts kept as before: 1 the ground brake (Nimble's and Box's too), 2 the spin from the
    /// sideways speed (3: both, the rule off), 8 the slope's foot as before (the corner takes the part into the floor);
    /// 4 the ground brake kept only going up the slope (the clip page's third option, not a rule); 16 a tile's corner
    /// counted as a slope (the first build's reading, the corner test's control)
    pub(crate) static SLOPE_TRY: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
}
/// a test's SLOPE_TRY 16: a contact on a wall's corner counts as a slope (the control for on_face)
#[inline]
fn corner_as_slope() -> bool {
    #[cfg(test)]
    {
        return SLOPE_TRY.with(|c| c.get()) & 16 != 0;
    }
    #[allow(unreachable_code)]
    false
}
/// a contact is on a wall's face when its normal is square to that face within this (the sine of about 0.6 degrees); a
/// contact on a corner (Box2D's vertex region) has the normal from the corner to the ball's centre instead
pub(crate) const FACE_SIN: f64 = 0.01;
/// slope-roll's parts kept as before (the ground brake, the spin from vx, the brake going up only, the foot): a test's
/// SLOPE_TRY, else none
#[inline]
pub(crate) fn slope_parts() -> (bool, bool, bool, bool) {
    #[cfg(test)]
    {
        let t = SLOPE_TRY.with(|c| c.get());
        return (t & 1 != 0, t & 2 != 0, t & 4 != 0, t & 8 != 0);
    }
    #[allow(unreachable_code)]
    (false, false, false, false)
}
/// slope-roll at a slope's foot: the most a ball's way may lean off the slope's line (sin 20 degrees) and still be
/// turned along the flatter floor (a fall into the corner leans more, and is left to the corner as before)
pub(crate) const FOOT_SIN: f64 = 0.342;
/// a floor this steep counts as a slope (the normal's sideways part; 45 degrees: 0.707, flat: 0)
pub(crate) const SLOPE_MIN: f64 = 0.2;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn on_face(&self, o: i32, nx: f64, ny: f64) -> bool {
        if corner_as_slope() {
            return true;
        }
        let Some(sh) = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()) else { return true };
        let ang = self.sim.bodies[sh.body as usize].angle;
        let (cs, sn) = if ang != 0.0 { (crate::jsmath::cos(ang), crate::jsmath::sin(ang)) } else { (1.0, 0.0) };
        let square = |ex: f64, ey: f64| {
            let l = (ex * ex + ey * ey).sqrt();
            l > 0.0 && ((cs * ex - sn * ey) * nx + (sn * ex + cs * ey) * ny).abs() < FACE_SIN * l
        };
        if let Some(e) = sh.edge {
            return square(e[2] - e[0], e[3] - e[1]);
        }
        if let Some(v) = sh.poly.as_ref().filter(|v| v.len() >= 3) {
            return (0..v.len()).any(|k| square(v[(k + 1) % v.len()].0 - v[k].0, v[(k + 1) % v.len()].1 - v[k].1));
        }
        true
    }
    /// slope-roll: the ball stands on a sloped plain floor: the steepest floor contact's normal (into the floor) when its
    /// sideways part is SLOPE_MIN or more and the contact is on the wall's face (on_face: a tile's corner is not a slope)
    pub(crate) fn floor_slope(&self, h: i32, f: f64) -> Option<(f64, f64)> {
        let mut best: Option<(f64, f64)> = None;
        for (o, a, c) in self.contacts_in(h) {
            let s = if a { 1.0 } else { -1.0 };
            let (nx, ny) = (c.nx * s, c.ny * s);
            if !(c.touching && c.enabled && c.count > 0 && ny * f > 0.55) || nx.abs() < SLOPE_MIN || !self.on_face(o, nx, ny) {
                continue;
            }
            if best.map_or(true, |b| nx.abs() > b.0.abs()) {
                best = Some((nx, ny));
            }
        }
        best
    }
    /// slope-roll at a slope's foot (feel 9), before the step: the ball stands on a sloped floor (touching), going down it
    /// along its line (within FOOT_SIN), not slow: its velocity, noted for foot_after. None otherwise (a fall, a ball going
    /// up the slope, a slow one). (Box2D makes the flatter floor's contact only on the step that hits it: the corner is
    /// seen after the step, not before)
    pub(crate) fn slope_way(&self, h: i32, f: f64, vx: f64, vy: f64) -> Option<(f64, f64)> {
        let sp = (vx * vx + vy * vy).sqrt();
        if sp < 0.5 || vy * f <= 0.0 {
            return None;
        }
        let (sx, sy) = self.floor_slope(h, f)?;
        if (vx * sx + vy * sy).abs() > FOOT_SIN * sp {
            return None;
        }
        Some((vx, vy))
    }
    /// slope-roll at a slope's foot (feel 9), after the step: a ball that went into the step down a slope along its line
    /// (`way`, slope_way's) and came out of it standing on a flatter still wall (touching, the floor's normal under SLOPE_MIN
    /// sideways) with less speed has its speed turned along that floor, the way it was going, all of `way`'s speed kept.
    /// Without this the corner's hit takes the part into the floor: |v| cos 45, 25 to 30% of the speed on 45 degrees
    ///. None when nothing changes
    pub(crate) fn foot_after(&self, h: i32, f: f64, way: (f64, f64)) -> Option<(f64, f64)> {
        let sp0 = (way.0 * way.0 + way.1 * way.1).sqrt();
        let b = self.sim.body(h);
        let (vx, vy) = (b.vx, b.vy);
        if (vx * vx + vy * vy).sqrt() >= sp0 {
            return None;
        }
        let mut fl: Option<(f64, f64)> = None;
        for (o, a, c) in self.contacts_of(h) {
            let s = if a { 1.0 } else { -1.0 };
            let (nx, ny) = (c.nx * s, c.ny * s);
            // (a still wall only: never a ball, a crate or a moving platform under it)
            let wall = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()).is_some_and(|os| os.kind == crate::sim::Kind::Wall && !self.sim.bodies[os.body as usize].kin && !self.sim.bodies[os.body as usize].dynamic);
            if wall && c.touching && c.enabled && c.count > 0 && ny * f > 0.55 && nx.abs() < SLOPE_MIN && fl.map_or(true, |b| nx.abs() < b.0.abs()) {
                fl = Some((nx, ny));
            }
        }
        let (fx, fy) = fl?;
        let (mut tx, mut ty) = (fy, -fx);
        if tx * way.0 + ty * way.1 < 0.0 {
            (tx, ty) = (-tx, -ty);
        }
        let n = (tx * tx + ty * ty).sqrt();
        Some((tx / n * sp0, ty / n * sp0))
    }
    /// the ball stands on a plain floor: every floor under it (a contact's normal more than 0.55 toward gravity) a
    /// still wall of no material
    pub(crate) fn plain_floor(&self, h: i32, f: f64) -> bool {
        let mut any = false;
        for (o, a, c) in self.contacts_in(h) {
            if !(c.touching && c.enabled && c.count > 0 && (if a { c.ny } else { -c.ny }) * f > 0.55) {
                continue;
            }
            let Some(os) = self.sim.shapes.get(o as usize).and_then(|s| s.as_ref()) else { return false };
            if os.kind != crate::sim::Kind::Wall || self.sim.bodies[os.body as usize].kin || self.sim.bodies[os.body as usize].dynamic || self.sim.obj_mags.contains(&o) {
                return false;
            }
            if self.sim.props.as_ref().map_or(false, |p| p.touch.contains_key(&o)) {
                return false;
            }
            let s = if a { 1.0 } else { -1.0 };
            let mt = self.sim.own_mat.get(&o).copied().unwrap_or_else(|| self.sim.mats.as_ref().map_or(0, |m| m.hit(c.px[0], c.py[0], c.nx * s, c.ny * s)));
            if mt != 0 {
                return false;
            }
            any = true;
        }
        any
    }
    /// the ball touches something (a wall, a ball, a piece)
    pub(crate) fn touching_any(&self, h: i32) -> bool {
        self.contacts_in(h).iter().any(|(_, _, c)| c.touching && c.enabled && c.count > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::{KEY_LEFT, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    pub(crate) const R: f64 = 0.475;
    /// the feel the GRAV-FEEL tests check: this build's (2 and up keep feel 2's rules)
    const F: u32 = super::FEEL;

    /// a lab of `rows` (a wall all round is the caller's), gravity 11, feel version `feel` (0: the first)
    pub(crate) fn lab_rows(rows: Vec<String>, feel: u32) -> (Room, usize) {
        let map = json!({ "id": "gf-lab", "name": "GF lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows });
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        b["phys"]["gravityFeel"] = feel.into();
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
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
    /// a w by h box, the spawns on the floor at the left; `put` sets tiles (x, y, char)
    pub(crate) fn lab(w: usize, h: usize, put: &[(usize, usize, char)], feel: u32) -> (Room, usize) {
        let mut g: Vec<Vec<char>> = (0..h).map(|y| (0..w).map(|x| if y == 0 || y == h - 1 || x == 0 || x == w - 1 { '#' } else { '.' }).collect()).collect();
        g[h - 2][1] = 'r';
        g[h - 2][2] = 'b';
        for &(x, y, c) in put {
            g[y][x] = c;
        }
        lab_rows(g.into_iter().map(|r| r.into_iter().collect()).collect(), feel)
    }
    pub(crate) fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        room.sim.set_angular_velocity(h, 0.0);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }
    pub(crate) fn st(room: &Room, i: usize) -> (f64, f64, f64, f64, f64) {
        let b = room.sim.body(room.players[i].h);
        (b.px, b.py, b.vx, b.vy, b.w)
    }
    pub(crate) fn tick(room: &mut Room, i: usize, keys: u32) -> (f64, f64, f64, f64, f64) {
        room.players[i].keys = keys;
        room.step();
        st(room, i)
    }
    /// on the floor of a long flat lab at rest (settled)
    pub(crate) fn on_floor(feel: u32, x: f64) -> (Room, usize) {
        let (mut room, i) = lab(140, 12, &[], feel);
        place(&mut room, i, x, 12.0 - 1.0 - R, 0.0, 0.0);
        for _ in 0..30 {
            tick(&mut room, i, 0);
        }
        (room, i)
    }

    /// (A) holding Right from rest on plain flat floor: speed at times, ticks to 95% of top, top; then let go
    pub(crate) fn ground_run(feel: u32) -> (Vec<f64>, i64, f64, f64, i64, f64) {
        let (mut room, i) = on_floor(feel, 4.0);
        let mut at = vec![];
        let mut t95 = -1;
        let mut s = st(&room, i);
        for t in 1..=240 {
            s = tick(&mut room, i, KEY_RIGHT);
            if [15, 30, 60, 120, 240].contains(&t) {
                at.push(s.2);
            }
            if t95 < 0 && s.2 >= 0.95 * 6.5 {
                t95 = t;
            }
        }
        let top = s.2;
        let roll = s.4 * R / s.2;
        let x0 = s.0;
        let mut stop = -1;
        for t in 1..=900 {
            s = tick(&mut room, i, 0);
            if stop < 0 && s.2 < 0.5 {
                stop = t;
                break;
            }
        }
        (at, t95, top, roll, stop, s.0 - x0)
    }
    /// (A) the same in the air (held at one height: the sideways numbers only)
    pub(crate) fn air_run(feel: u32) -> (Vec<f64>, f64, i64, f64, f64) {
        let (mut room, i) = lab(140, 30, &[], feel);
        let y = 10.0;
        place(&mut room, i, 4.0, y, 0.0, 0.0);
        let mut at = vec![];
        let mut t95 = -1;
        let mut s = st(&room, i);
        for t in 1..=240 {
            s = tick(&mut room, i, KEY_RIGHT);
            place(&mut room, i, s.0, y, s.2, 0.0);
            if [15, 30, 60, 120, 240].contains(&t) {
                at.push(s.2);
            }
            if t95 < 0 && s.2 >= 0.95 * 6.5 {
                t95 = t;
            }
        }
        let top = s.2;
        let x0 = s.0;
        let mut stop = -1;
        for t in 1..=900 {
            s = tick(&mut room, i, 0);
            place(&mut room, i, s.0, y, s.2, 0.0);
            if s.2 < 0.5 {
                stop = t;
                break;
            }
        }
        (at, top, stop, s.0 - x0, top)
    }
    /// (C) run at top speed on the floor, jump (held `hold` ticks), Right held: speed at take-off, just before landing,
    /// 3 and 20 ticks after; the peak height
    pub(crate) fn run_jump(feel: u32, hold: i64) -> (f64, f64, f64, f64, f64) {
        let (mut room, i) = on_floor(feel, 4.0);
        let mut s = st(&room, i);
        for _ in 0..150 {
            s = tick(&mut room, i, KEY_RIGHT);
        }
        let (v_off, y0) = (s.2, s.1);
        let mut top = y0;
        let mut before = 0.0;
        let mut landed = -1;
        let mut after = (0.0, 0.0);
        for t in 0..200 {
            let k = KEY_RIGHT | if t < hold { KEY_UP } else { 0 };
            let prev = s;
            s = tick(&mut room, i, k);
            top = top.min(s.1);
            if landed < 0 && t > 5 && s.1 >= y0 - 0.02 {
                landed = t;
                before = prev.2;
            }
            if landed >= 0 && t == landed + 3 {
                after.0 = s.2;
            }
            if landed >= 0 && t == landed + 20 {
                after.1 = s.2;
                break;
            }
        }
        (v_off, before, after.0, after.1, y0 - top)
    }
    /// (C) a ball in the air at 6.5 tiles/s and no spin lands on the floor from `h` tiles up, Right held: speed just
    /// before and 3, 20 ticks after
    pub(crate) fn air_land(feel: u32, h: f64) -> (f64, f64, f64) {
        let (mut room, i) = lab(140, 12, &[], feel);
        let y0 = 12.0 - 1.0 - R;
        place(&mut room, i, 4.0, y0 - h, 6.5, 0.0);
        let mut s = st(&room, i);
        let mut before = 0.0;
        let mut landed = -1;
        let mut a3 = 0.0;
        for t in 0..200 {
            let prev = s;
            s = tick(&mut room, i, KEY_RIGHT);
            if landed < 0 && s.1 >= y0 - 0.02 {
                landed = t;
                before = prev.2;
            }
            if landed >= 0 && t == landed + 3 {
                a3 = s.2;
            }
            if landed >= 0 && t == landed + 20 {
                return (before, a3, s.2);
            }
        }
        (before, a3, s.2)
    }
    /// (B) a spring on the floor at x 10: dropped onto it from 3 tiles up, `keys(t, s)` each tick: the launches (ticks
    /// the speed went to -20 or more up), the first bounce's peak height, and the air jump at that peak (vy after)
    pub(crate) fn spring(feel: u32, keys: &dyn Fn(i64, (f64, f64, f64, f64, f64)) -> u32, ticks: i64) -> (Vec<i64>, f64, Vec<f64>) {
        let hh = 40;
        let (mut room, i) = lab(30, hh, &[(10, hh - 2, '5')], feel);
        let floor = hh as f64 - 1.0 - R;
        place(&mut room, i, 10.5, floor - 3.0, 0.0, 0.0);
        let mut s = st(&room, i);
        let mut launches = vec![];
        let mut peaks = vec![];
        let mut top = floor;
        for t in 0..ticks {
            let prev = s;
            s = tick(&mut room, i, keys(t, s));
            if s.3 <= -14.0 && prev.3 > -14.0 {
                launches.push(t);
                if launches.len() > 1 {
                    peaks.push(floor - top);
                }
                top = floor;
            }
            top = top.min(s.1);
        }
        peaks.push(floor - top);
        (launches, 0.0, peaks)
    }

    /// (C) off a ledge (a floor at row 20 from x 1 to 24) at 5 tiles/s with Right held, no jump: Up tapped at
    /// `taps` ticks after it leaves; each tap's vy before and after
    pub(crate) fn roll_off(feel: u32, taps: &[i64]) -> Vec<(f64, f64)> {
        let put: Vec<(usize, usize, char)> = (1..25).map(|x| (x, 20, '#')).collect();
        let (mut room, i) = lab(60, 40, &put, feel);
        let y0 = 20.0 - R;
        place(&mut room, i, 18.0, y0, 5.0, 0.0);
        for _ in 0..10 {
            tick(&mut room, i, KEY_RIGHT);
        }
        let mut left = -1;
        let mut out = vec![];
        let mut s = st(&room, i);
        for t in 0..200 {
            let press = left >= 0 && taps.contains(&(t - left));
            let prev = s;
            s = tick(&mut room, i, KEY_RIGHT | if press { KEY_UP } else { 0 });
            if press {
                out.push((prev.3, s.3));
            }
            if left < 0 && s.0 > 25.0 + R {
                left = t;
            }
        }
        out
    }
    /// (C) the double jump: in the air at (vx, vy) with the air jump in hand (left the floor by a ground jump), Up
    /// pressed: (vx, vy) after
    pub(crate) fn double_jump(feel: u32, vx: f64, vy: f64) -> (f64, f64) {
        let (mut room, i) = on_floor(feel, 30.0);
        for t in 0..20 {
            tick(&mut room, i, if t < 2 { KEY_UP } else { 0 });
        }
        place(&mut room, i, 30.0, 5.0, vx, vy);
        let s = tick(&mut room, i, KEY_UP);
        (s.2, s.3)
    }
    /// (C) the wall kick: in the air against the right wall (x 29) at (vx, vy), Right held 3 ticks, then Right and Up:
    /// (vx, vy) after
    pub(crate) fn wall_kick(feel: u32, vx: f64, vy: f64) -> (f64, f64) {
        let (mut room, i) = lab(30, 40, &[], feel);
        // (held against it at that speed for 10 ticks: the floor's coyote time long gone)
        for _ in 0..10 {
            place(&mut room, i, 29.0 - R - 0.005, 15.0, vx, vy);
            tick(&mut room, i, KEY_RIGHT);
        }
        place(&mut room, i, 29.0 - R - 0.005, 15.0, vx, vy);
        let s = tick(&mut room, i, KEY_RIGHT | KEY_UP);
        (s.2, s.3)
    }

    /// (B) the air jump spent before landing on the spring; Up pressed (`press`) at the top of the first bounce: its peak
    pub(crate) fn spring_peak_jump(feel: u32, press: bool) -> f64 {
        let hh = 40;
        let floor = hh as f64 - 1.0 - R;
        // (the air jump at tick 10, the floor's coyote time over; at the top a press held 25 ticks)
        let at = std::cell::Cell::new(-1i64);
        let (_, _, p) = spring(feel, &move |t, s| {
            if press && at.get() < 0 && t > 30 && s.1 < floor - 8.0 && s.3 > -0.6 {
                at.set(t);
            }
            let k = (10..14).contains(&t) || (at.get() >= 0 && t < at.get() + 25);
            if k { KEY_UP } else { 0 }
        }, 240);
        p[0]
    }
    /// (C) a jump from the floor at top speed, Up held `hold` ticks, Right held: ticks in the air, tiles along, ticks
    /// rising
    pub(crate) fn long_jump(feel: u32, hold: i64) -> (i64, f64, i64) {
        let (mut room, i) = on_floor(feel, 4.0);
        let mut s = st(&room, i);
        for _ in 0..150 {
            s = tick(&mut room, i, KEY_RIGHT);
        }
        let (x0, y0) = (s.0, s.1);
        let mut rise = -1;
        for t in 0..300 {
            s = tick(&mut room, i, KEY_RIGHT | if t < hold { KEY_UP } else { 0 });
            if rise < 0 && t > 2 && s.3 >= 0.0 {
                rise = t;
            }
            if t > 5 && s.1 >= y0 - 0.02 {
                return (t, s.0 - x0, rise);
            }
        }
        (-1, 0.0, rise)
    }

    /// hop vs roll's patterns, Right held throughout: roll; Up held (the ground jump fires again on every landing);
    /// taps (Up one tick on the floor: short hops); held, let go at the top, pressed again falling (the buffer); a
    /// jump and the double jump at its top, held
    pub(crate) const HOPS: [&str; 5] = ["roll", "held", "tap", "let-go", "double"];
    /// hop vs roll: from x 4 on a long flat plain floor, at rest (`top` false) or at top speed after a 150-tick roll,
    /// Right held and Up by pattern `pat` (HOPS): ticks to cover 10, 20 and 40 tiles; mean and peak sideways speed
    /// over the 40 (peak: held two ticks); mean dvx a tick on the floor and in the air while under 6 tiles/s (from rest)
    pub(crate) fn hop_run(feel: u32, top: bool, pat: usize) -> ([f64; 3], f64, f64, f64, f64) {
        let (mut room, i) = on_floor(feel, 4.0);
        let mut s = st(&room, i);
        let y0 = s.1;
        if top {
            for _ in 0..150 {
                s = tick(&mut room, i, KEY_RIGHT);
            }
        }
        let x0 = s.0;
        let (mut at, mut peak, mut up) = ([-1.0f64; 3], 0.0f64, false);
        let (mut ga, mut gn, mut aa, mut an) = (0.0, 0, 0.0, 0);
        let mut dj = 0; // (double: 0 on the floor, 1 rising from the ground jump, 2 the double jump done)
        for t in 1..=900i64 {
            let on = s.1 >= y0 - 0.03 && s.3.abs() < 0.5;
            let u = match pat {
                1 => true,
                2 => on && !up,
                3 => s.3 < 0.0 || (s.1 > y0 - 0.8 && s.3 > 0.0 && !up) || (on && !up),
                4 => {
                    if on && dj != 1 {
                        dj = if up { 0 } else { 1 };
                        !up
                    } else if dj == 1 && s.3 >= 0.0 && up {
                        false
                    } else if dj == 1 && s.3 >= 0.0 {
                        dj = 2;
                        true
                    } else {
                        dj >= 1 && up
                    }
                }
                _ => false,
            };
            let prev = s;
            s = tick(&mut room, i, KEY_RIGHT | if u { KEY_UP } else { 0 });
            up = u;
            if std::env::var("GH_TRACE").is_ok() && top && feel == 3 && s.2 > 6.6 {
                println!("GT {pat} {t} u{} y {:.3} vy {:.3}>{:.3} vx {:.3}>{:.3} w*r {:.3}>{:.3}", u as u8, s.1 - y0, prev.3, s.3, prev.2, s.2, prev.4 * R, s.4 * R);
            }
            peak = peak.max(s.2.min(prev.2));
            let on2 = s.1 >= y0 - 0.03 && s.3.abs() < 0.5;
            if prev.2 < 6.0 {
                if on && on2 {
                    (ga, gn) = (ga + s.2 - prev.2, gn + 1);
                } else if !on && !on2 {
                    (aa, an) = (aa + s.2 - prev.2, an + 1);
                }
            }
            for (k, d) in [10.0, 20.0, 40.0].iter().enumerate() {
                if at[k] < 0.0 && s.0 - x0 >= *d {
                    at[k] = (t - 1) as f64 + (x0 + d - prev.0) / (s.0 - prev.0);
                }
            }
            if at[2] >= 0.0 {
                break;
            }
        }
        let mean = 40.0 / (at[2] * crate::sim::DT);
        (at, mean, peak, if gn > 0 { ga / gn as f64 } else { 0.0 }, if an > 0 { aa / an as f64 } else { 0.0 })
    }

    /// hop vs roll (feel 3): over a flat plain floor, rolling is as fast as every hop pattern at 10, 20 and 40 tiles
    /// from rest and from top speed (0.4 of a tick at most: 0.1% over 40 tiles), no hop holds a speed over the
    /// roll's peak, the floor gains speed as the air does (within 1%), and a held jump's reach is the same. Control:
    /// feel 2, the floor gains 5% less a tick than the air and a hop pattern is ahead of the roll
    #[test]
    fn gravhop_roll_keeps_up_with_hops() {
        let mut behind2 = false;
        for top in [false, true] {
            let (r3, _, rp3, g3, _) = hop_run(3, top, 0);
            let (r2, _, _, g2, _) = hop_run(2, top, 0);
            for p in 1..HOPS.len() {
                let (h3, _, hp3, _, a3) = hop_run(3, top, p);
                let (h2, _, _, _, a2) = hop_run(2, top, p);
                for k in 0..3 {
                    let ok = r3[k] <= h3[k] + 0.4;
                    assert!(ok, "feel 3 {} {}: roll {r3:?} vs {h3:?} ticks", top, HOPS[p]);
                    behind2 |= r2[k] > h2[k] + 0.5;
                }
                assert!(hp3 <= rp3 + 0.01, "feel 3 {} {}: hop peak {hp3} vs roll {rp3}", top, HOPS[p]);
                if !top {
                    assert!((g3 - a3).abs() <= 0.01 * a3, "feel 3: dvx a tick floor {g3} vs air {a3}");
                    assert!(g2 < 0.95 * a2, "control, feel 2: floor {g2} vs air {a2}");
                }
            }
        }
        assert!(behind2, "control, feel 2: a hop pattern ahead of the roll");
        let (t3, d3, u3) = long_jump(3, 300);
        let (t2, d2, u2) = long_jump(2, 300);
        assert!(t3 == t2 && u3 == u2 && (d3 - d2).abs() < 0.05, "held jump: {t3} vs {t2} ticks, {d3} vs {d2} tiles");
    }

    /// hop vs roll's numbers (prints only): every pattern, from rest and from top speed
    #[test]
    fn gravhop_measure() {
        for feel in [2u32, 3] {
            for top in [false, true] {
                for (p, name) in HOPS.iter().enumerate() {
                    let (at, mean, peak, g, a) = hop_run(feel, top, p);
                    println!("GH v{feel} {} {name}: 10/20/40 tiles at {at:.2?} ticks; mean {mean:.3} peak {peak:.3}; dvx/tick ground {g:.4} air {a:.4}", if top { "top" } else { "rest" });
                }
            }
            let (at, t95, top, roll, stop, dist) = ground_run(feel);
            let air = air_run(feel);
            println!("GH v{feel} ground from rest: vx {at:.2?}, 95% at {t95}, top {top:.3}, spin/roll {roll:.3}, let go {stop} ticks {dist:.2} tiles; air vx {:.2?} top {:.3}", air.0, air.1);
            for hold in [300, 44, 1] {
                let (t, dist, rise) = long_jump(feel, hold);
                println!("GH v{feel} jump from a run, Up held {hold}: {t} ticks in the air, {dist:.3} tiles along, {rise} rising");
            }
        }
    }

    fn line(name: &str, v: String) {
        println!("GF {name}: {v}");
    }

    /// (A) a plain floor: Right from rest reaches 95% of top speed as soon as in the air (within 8 ticks), the same top,
    /// and letting go stops in about a second. Control: feel 0, the floor's 108 ticks and 9.6 s
    #[test]
    fn gravfeel_plain_floor_runs_as_the_air() {
        let air = air_run(F);
        let (_, t95, top, roll, stop, dist) = ground_run(F);
        let (_, t95_0, _, _, stop_0, _) = ground_run(0);
        assert!(t95 <= 70, "feel 2 floor: 95% at {t95} ticks");
        assert!(top >= 6.4 && top <= 6.7 && (air.1 - top).abs() < 0.1, "feel 2 top {top} vs air {}", air.1);
        assert!((roll - 1.0).abs() < 0.02, "rolls with its speed: {roll}");
        assert!(stop > 30 && stop < 90 && dist < 4.0, "let go: {stop} ticks, {dist} tiles");
        assert!(t95_0 > 100 && stop_0 > 500, "control, feel 0: {t95_0} ticks to 95%, {stop_0} to stop");
    }
    /// (A) ice and mud keep their own feel: the same run on either plays exactly as feel 0 (the floor's own)
    #[test]
    fn gravfeel_ice_and_mud_unchanged() {
        for c in ['i', 'u'] {
            let run = |feel: u32| {
                let put: Vec<(usize, usize, char)> = (3..130).map(|x| (x, 10, c)).collect();
                let (mut room, i) = lab(140, 12, &put, feel);
                place(&mut room, i, 4.0, 12.0 - 1.0 - R, 0.0, 0.0);
                (0..200).map(|t| tick(&mut room, i, if t < 120 { KEY_RIGHT } else { 0 })).map(|s| (s.0, s.2)).collect::<Vec<_>>()
            };
            let (a, b) = (run(0), run(F));
            assert_eq!(a, b, "{c}: feel 2 plays it as feel 0");
            assert!(a[119].1 > 0.5, "{c}: it moves ({})", a[119].1);
        }
    }
    /// (C) landing keeps the speed: a ball at 6.5 with no spin lands from 3 tiles and has 6.4 or more 3 ticks after
    /// (control: feel 0, under 5); a run and a held jump lands at its speed
    #[test]
    fn gravfeel_landing_keeps_speed() {
        let (_, a3, _) = air_land(F, 3.0);
        let (_, c3, _) = air_land(0, 3.0);
        assert!(a3 >= 6.4, "feel 2: {a3}");
        assert!(c3 < 5.0, "control, feel 0: {c3}");
        let (_, before, a3, _, _) = run_jump(F, 40);
        assert!(a3 >= before - 0.1, "feel 2 run jump: {before} before, {a3} after");
    }
    /// (B) a jump pressed on the spring's launch tick, or 2 or 5 ticks after, never cuts or replaces the launch (peak over
    /// 15 tiles; control: feel 0, under 4); a spring gives the air jump back (pressed at the first bounce's top: 2 tiles
    /// or more higher; control: feel 0, the same peak)
    #[test]
    fn gravfeel_springs() {
        let fall = spring(F, &|_, _| 0, 120).0[0];
        for d in [0i64, 2, 5] {
            let p2 = spring(F, &move |t, _| if t == fall + d { KEY_UP } else { 0 }, 200).2[0];
            let fall0 = spring(0, &|_, _| 0, 120).0[0];
            let p0 = spring(0, &move |t, _| if t == fall0 + d { KEY_UP } else { 0 }, 200).2[0];
            assert!(p2 > 15.0, "feel 2, tap at +{d}: peak {p2}");
            assert!(p0 < 4.0, "control, feel 0, tap at +{d}: peak {p0}");
        }
        let (l, _, _) = spring(F, &|_, _| 0, 600);
        assert!(l.len() >= 3, "it fires every bounce: {l:?}");
        let (j2, n2) = (spring_peak_jump(F, true), spring_peak_jump(F, false));
        let (j0, n0) = (spring_peak_jump(0, true), spring_peak_jump(0, false));
        assert!(j2 > n2 + 2.0, "feel 2: the air jump back ({j2} vs {n2})");
        assert!((j0 - n0).abs() < 0.2, "control, feel 0: none ({j0} vs {n0})");
    }
    /// (C) a roll off a ledge keeps both jumps: taps 12 and 30 ticks after leaving both jump (8.2 up after the tick),
    /// a third does nothing; control: feel 0, the second tap does nothing
    #[test]
    fn gravfeel_roll_off_keeps_the_ground_jump() {
        let v2 = roll_off(F, &[12, 30, 50]);
        let v0 = roll_off(0, &[12, 30, 50]);
        assert!(v2[0].1 < -8.0 && v2[1].1 < -8.0 && v2[2].1 > -1.0, "feel 2: {v2:?}");
        assert!(v0[0].1 < -8.0 && v0[1].1 > -1.5, "control, feel 0: {v0:?}");
        // (inside coyote time it is the ground jump, as before, and the air jump follows)
        let c2 = roll_off(F, &[3, 30, 50]);
        assert!(c2[0].1 < -8.0 && c2[1].1 < -8.0 && c2[2].1 > -1.0, "feel 2 in coyote time: {c2:?}");
    }
    /// (C) jumps keep momentum: a wall kick while rising at 10 keeps 9.5 or more up (control: feel 0, 7.36) and kicks out
    /// at 5.5; a double jump keeps the sideways speed and a faster rise; a held jump from a run is no higher (2.92 tiles)
    /// and lands sooner (the fall's FALL_MUL)
    #[test]
    fn gravfeel_jumps_keep_momentum() {
        let (kx, ky) = wall_kick(F, 1.0, -10.0);
        let (_, ky0) = wall_kick(0, 1.0, -10.0);
        assert!(kx < -5.4 && ky < -9.5, "feel 2 kick: ({kx}, {ky})");
        assert!(ky0 > -7.5, "control, feel 0 kick: {ky0}");
        let (dx, dy) = double_jump(F, 9.0, 4.0);
        assert!(dx > 8.9 && dy < -8.0, "double jump falling: ({dx}, {dy})");
        let (_, dy) = double_jump(F, 5.0, -12.0);
        assert!(dy < -11.5, "double jump rising faster: {dy}");
        let (_, _, _, _, h2) = run_jump(F, 40);
        let (_, _, _, _, h0) = run_jump(0, 40);
        assert!((h2 - h0).abs() < 0.05, "the same height: {h2} vs {h0}");
        // (Up held through: the same arc and reach; let go at the top: a harder fall, the same rise)
        let (a2, d2, r2) = long_jump(F, 300);
        let (a0, d0, r0) = long_jump(0, 300);
        assert!(a2 == a0 && (d2 - d0).abs() < 0.2 && r2 == r0, "held: {a2} vs {a0} ticks, {d2} vs {d0} tiles, rising {r2} vs {r0}");
        let (a2, _, r2) = long_jump(F, 44);
        let (a0, _, r0) = long_jump(0, 44);
        assert!(a2 < a0 && (r2 - r0).abs() <= 1, "let go at the top: {a2} vs {a0} ticks in the air, rising {r2} vs {r0}");
    }

    /// the numbers (prints only): feel 0 (as live) and feel 2 side by side
    #[test]
    fn gravfeel_measure() {
        for feel in [0u32, 2] {
            let f = format!("v{feel}");
            let (at, t95, top, roll, stop, dist) = ground_run(feel);
            line(&format!("{f} ground Right from rest"), format!("vx at 0.25/0.5/1/2/4 s {at:.2?}; 95% of 6.5 at {t95} ticks; top {top:.3}; spin/roll {roll:.2}; let go: under 0.5 after {stop} ticks, {dist:.2} tiles"));
            let (at, top, stop, dist, _) = air_run(feel);
            line(&format!("{f} air Right from rest"), format!("vx at 0.25/0.5/1/2/4 s {at:.2?}; top {top:.3}; let go: under 0.5 after {stop} ticks, {dist:.2} tiles"));
            for hold in [1, 40] {
                let (off, before, a3, a20, hgt) = run_jump(feel, hold);
                line(&format!("{f} run jump held {hold}"), format!("vx off {off:.3}, before landing {before:.3}, +3 ticks {a3:.3}, +20 {a20:.3}; peak {hgt:.2} tiles"));
            }
            for h in [0.5, 3.0] {
                let (before, a3, a20) = air_land(feel, h);
                line(&format!("{f} land at 6.5 no spin from {h}"), format!("vx before {before:.3}, +3 ticks {a3:.3}, +20 {a20:.3}"));
            }
            // springs: no keys; Up held; a tap on the launch tick; a tap 3 ticks after
            let (l, _, p) = spring(feel, &|_, _| 0, 600);
            line(&format!("{f} spring no keys"), format!("launches at {l:?}; peaks {p:.2?}"));
            let (l, _, p) = spring(feel, &|_, _| KEY_UP, 600);
            line(&format!("{f} spring Up held"), format!("launches at {l:?}; peaks {p:.2?}"));
            let fall = spring(feel, &|_, _| 0, 120).0.first().copied().unwrap_or(0);
            for d in [-1i64, 0, 2, 5] {
                let (l, _, p) = spring(feel, &move |t, _| if t == fall + d { KEY_UP } else { 0 }, 240);
                line(&format!("{f} spring tap at launch{d:+}"), format!("launches at {l:?}; peaks {p:.2?}"));
            }
            // the air jump at the first spring bounce's peak, after the air jump was spent before landing on it
            let (pk, pk0) = (spring_peak_jump(feel, true), spring_peak_jump(feel, false));
            line(&format!("{f} spring after air jump, Up at its peak"), format!("peak {pk:.2} (no press {pk0:.2})"));
            for hold in [300, 44] {
                let (air, dist, rise) = long_jump(feel, hold);
                line(&format!("{f} jump from a run at top speed, Up held {hold}"), format!("{air} ticks in the air, {dist:.2} tiles along, {rise} ticks rising"));
            }
            for taps in [vec![3i64, 30, 50], vec![12, 30, 50]] {
                let v = roll_off(feel, &taps);
                line(&format!("{f} roll off, taps at {taps:?}"), format!("vy before>after {}", v.iter().map(|(a, b)| format!("{a:.2}>{b:.2}")).collect::<Vec<_>>().join(", ")));
            }
            for (vx, vy) in [(5.0, -12.0), (5.0, -3.0), (9.0, 4.0)] {
                let (a, b) = double_jump(feel, vx, vy);
                line(&format!("{f} double jump at ({vx}, {vy})"), format!("after ({a:.2}, {b:.2})"));
            }
            for (vx, vy) in [(1.0, -10.0), (1.0, -4.0), (1.0, 3.0)] {
                let (a, b) = wall_kick(feel, vx, vy);
                line(&format!("{f} wall kick at ({vx}, {vy})"), format!("after ({a:.2}, {b:.2})"));
            }
        }
        let _ = (KEY_LEFT,);
    }
}

/// feel 4's fast fall (GRAV-FASTFALL): `FF` lines print the feel numbers (`cargo test gravff -- --nocapture`)
#[cfg(test)]
mod ff_tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use super::tests::{lab, place, st, tick, R};
    use super::FF_TRY;
    use crate::sim::{KEY_DOWN, KEY_RIGHT, KEY_UP};
    use serde_json::{json, Value};

    /// a room on `map` playing feel `feel`, the one ball A (lab_rows with the map given)
    fn room_of(mut map: Value, feel: u32) -> (Room, usize) {
        map["id"] = "ff-lab".into();
        let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        b["players"] = json!([{ "name": "A", "team": 1 }]);
        b["phys"]["gravityFeel"] = feel.into();
        let mut room = Room::from_map(&map, &b, &[1]).expect("map engine");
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
    fn rows(w: usize, h: usize) -> Vec<String> {
        (0..h).map(|y| (0..w).map(|x| if y == 0 || y == h - 1 || x == 0 || x == w - 1 { '#' } else if y == h - 2 && x == 1 { 'r' } else if y == h - 2 && x == 2 { 'b' } else { '.' }).collect()).collect()
    }
    /// ticks from rest `hgt` tiles up (the ball's bottom over the floor) to the floor, `keys` held, pull `mul`
    fn fall(feel: u32, hgt: f64, keys: u32, mul: f64) -> i64 {
        FF_TRY.with(|c| c.set(mul));
        let hh = hgt as usize + 8;
        let (mut room, i) = lab(12, hh, &[], feel);
        let floor = (hh - 1) as f64;
        place(&mut room, i, 6.0, floor - R - hgt, 0.0, 0.0);
        let mut out = -1;
        for t in 1..=3000 {
            if tick(&mut room, i, keys).1 >= floor - R - 0.02 {
                out = t;
                break;
            }
        }
        FF_TRY.with(|c| c.set(0.0));
        out
    }
    /// a jump from rest on the floor: `keys(t, rising)` each tick; ticks in the air, the peak (tiles)
    fn jump(feel: u32, mul: f64, keys: &dyn Fn(i64, bool) -> u32) -> (i64, f64) {
        FF_TRY.with(|c| c.set(mul));
        let (mut room, i) = lab(40, 14, &[], feel);
        let floor = 13.0;
        place(&mut room, i, 6.0, floor - R, 0.0, 0.0);
        for _ in 0..30 {
            tick(&mut room, i, 0);
        }
        let (mut up, mut peak, mut rising, mut out) = (false, 0.0f64, true, -1);
        for t in 1..=600 {
            let s = tick(&mut room, i, keys(t, rising));
            rising = s.3 < 0.0;
            peak = peak.max(floor - R - s.1);
            if s.1 < floor - R - 0.05 {
                up = true;
            } else if up && s.1 >= floor - R - 0.02 {
                out = t;
                break;
            }
        }
        FF_TRY.with(|c| c.set(0.0));
        (out, peak)
    }
    fn on_floor(feel: u32) -> (Room, usize) {
        let (mut room, i) = lab(140, 12, &[], feel);
        place(&mut room, i, 4.0, 11.0 - R, 0.0, 0.0);
        for _ in 0..30 {
            tick(&mut room, i, 0);
        }
        (room, i)
    }

    #[test]
    fn gravff_falls_faster_with_down() {
        for h in [5.0, 10.0, 20.0] {
            let (plain, down) = (fall(4, h, 0, 0.0), fall(4, h, KEY_DOWN, 0.0));
            assert!(plain > 0 && down > 0 && down < plain, "{h}: {down} vs {plain}");
            // feel 3 (a control: the old down push, at most 10.4 tiles/s) is slower than feel 4 with down
            assert!(fall(3, h, KEY_DOWN, 0.0) > down, "{h}");
            // without down feel 4 falls as feel 3
            assert_eq!(fall(3, h, 0, 0.0), plain, "{h}");
        }
    }

    #[test]
    fn gravff_launch_unchanged() {
        // the launch tick: up alone and up with down give the same ball
        let (mut a, i) = on_floor(4);
        let (mut b, _) = on_floor(4);
        let (sa, sb) = (tick(&mut a, i, KEY_UP), tick(&mut b, i, KEY_UP | KEY_DOWN));
        assert!(sa.3 < -8.0, "{sa:?}");
        assert_eq!(sa, sb);
        // down held on the floor first, then up pressed with it: the same launch speed
        let (mut c, _) = on_floor(4);
        let (mut d, _) = on_floor(4);
        for _ in 0..10 {
            tick(&mut c, i, 0);
            tick(&mut d, i, KEY_DOWN);
        }
        let (sc, sd) = (tick(&mut c, i, KEY_UP), tick(&mut d, i, KEY_UP | KEY_DOWN));
        assert!((sc.3 - sd.3).abs() < 1e-9, "{sc:?} {sd:?}");
        // feel 3 (a control): up with down was no key, no jump
        let (mut e, _) = on_floor(3);
        assert!(tick(&mut e, i, KEY_UP | KEY_DOWN).3 > -1.0);
        // up with down held through: the same launch, a lower jump (the fall key's pull on the way up)
        let full = jump(4, 0.0, &|_, r| if r { KEY_UP } else { 0 });
        let short = jump(4, 0.0, &|_, _| KEY_UP | KEY_DOWN);
        assert!(short.0 < full.0 && short.1 < full.1 && short.1 > 1.0, "{short:?} {full:?}");
    }

    #[test]
    fn gravff_ground_unchanged() {
        let (mut a, i) = on_floor(3);
        let (mut b, _) = on_floor(4);
        for t in 0..240 {
            let k = if t < 120 { KEY_RIGHT | KEY_DOWN } else { KEY_DOWN };
            assert_eq!(tick(&mut a, i, k), tick(&mut b, i, k), "tick {t}");
        }
    }

    #[test]
    fn gravff_other_modes_unchanged() {
        // Nimble gravity: a drop with down held plays the same in feel 3 and 4
        let mut nm = json!({ "name": "FF", "author": "test", "mode": "ctf", "gravity": 11, "gravityStyle": "nimble", "tiles": rows(12, 30) });
        let (mut a, i) = room_of(nm.clone(), 3);
        let (mut b, _) = room_of(nm.clone(), 4);
        for r in [&mut a, &mut b] {
            place(r, i, 6.0, 5.0, 0.0, 0.0);
        }
        for t in 0..200 {
            assert_eq!(tick(&mut a, i, KEY_DOWN), tick(&mut b, i, KEY_DOWN), "nimble tick {t}");
        }
        // top-down: the same
        nm.as_object_mut().unwrap().remove("gravity");
        nm.as_object_mut().unwrap().remove("gravityStyle");
        let (mut a, i) = room_of(nm.clone(), 3);
        let (mut b, _) = room_of(nm, 4);
        for t in 0..200 {
            let k = if t % 50 < 25 { KEY_DOWN | KEY_RIGHT } else { KEY_UP | KEY_DOWN };
            assert_eq!(tick(&mut a, i, k), tick(&mut b, i, k), "top-down tick {t}");
        }
        assert_eq!(st(&a, i), st(&b, i));
    }

    /// a drop down an 84-tile shaft (the tallest in a shipped gravity map is 83) onto a one-way wall 'N' or a one-tile
    /// floor '#' with open space under it, at 60 Hz: where the ball rests, its fastest fall
    fn shaft(platform: char, keys: u32, feel: u32, mul: f64) -> (f64, f64) {
        FF_TRY.with(|c| c.set(mul));
        let (w, h, py) = (10usize, 96usize, 86usize);
        let put: Vec<(usize, usize, char)> = (1..w - 1).map(|x| (x, py, platform)).collect();
        let (mut room, i) = lab(w, h, &put, feel);
        place(&mut room, i, 4.5, 1.6, 0.0, 0.0);
        let mut top = 0.0f64;
        for _ in 0..600 {
            top = top.max(tick(&mut room, i, keys).3);
        }
        FF_TRY.with(|c| c.set(0.0));
        (st(&room, i).1, top)
    }

    #[test]
    fn gravff_no_tunnelling() {
        for p in ['N', '#'] {
            for (keys, feel, mul) in [(0, 3, 0.0), (KEY_DOWN, 4, 0.0), (KEY_DOWN, 4, 2.5), (KEY_DOWN, 4, 4.0)] {
                let (y, top) = shaft(p, keys, feel, mul);
                println!("FF shaft {p} keys {keys} feel {feel} mul {mul}: rests at y {y:.3} (platform top 86), fastest {top:.2} tiles/s");
                assert!(y < 86.0 && y > 85.0, "{p} {keys} {feel} {mul}: {y}");
            }
        }
    }

    /// the page's predictor (predict.rs Pred on the room's phys with gravityFeel = the room's gf) against the room: a ball
    /// dropped with down held, steering, then on the floor, tick by tick
    #[test]
    fn gravff_predictor_same() {
        let map = json!({ "id": "ff-lab", "name": "FF", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows(16, 24) });
        let run = |rf: u32, pf: u32| -> (f64, i64) {
            let (mut room, i) = room_of(map.clone(), rf);
            let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
            b["phys"]["gravityFeel"] = pf.into();
            let mut pred = super::super::predict::Pred::open(&map, &b);
            let id = room.players[i].id;
            pred.ball(id, 1);
            // (the room's first tick after a move still has its spawn's floor contact: one tick with no key, then the
            // predictor starts from the room's ball as it is)
            place(&mut room, i, 7.5, 4.0, 1.0, -2.0);
            tick(&mut room, i, 0);
            let rb = room.sim.body(room.players[i].h);
            pred.set(id, true, rb.px, rb.py, rb.angle, rb.vx, rb.vy, rb.w);
            let (mut worst, mut first) = (0.0f64, -1i64);
            for t in 0..150u32 {
                let k = if t < 40 { KEY_DOWN } else if t < 90 { KEY_DOWN | KEY_RIGHT } else { KEY_DOWN | crate::sim::KEY_LEFT };
                let s = tick(&mut room, i, k);
                pred.keys(id, k, 1 << 8);
                pred.step(room.tick, PHASE_PLAYING);
                let h = pred.room.players.iter().find(|p| p.id == id).unwrap().h;
                let q = pred.room.sim.body(h);
                let gap = (q.px - s.0).abs().max((q.py - s.1).abs());
                if first < 0 && gap > 1e-9 {
                    first = t as i64;
                    println!("FF predictor rf {rf} pf {pf}: first gap at tick {t}: room {:?} pred ({}, {}, {}, {}) grounded {:?}", s, q.px, q.py, q.vx, q.vy, pred.room.pred_grounded(h, 1.0));
                }
                worst = worst.max(gap);
            }
            (worst, first)
        };
        let (base3, same, old) = (run(3, 3), run(4, 4), run(4, 3));
        println!("FF predictor: worst place gap, feel 3 both {base3:?}, feel 4 both {same:?}, told 3 by a feel 4 room (a control) {old:?}");
        assert!(same.0 < 1e-6 && base3.0 < 1e-6, "{same:?} {base3:?}");
        assert!(old.0 > 0.05, "{old:?}");
    }

    #[test]
    fn gravff_measure() {
        let line = |s: String| println!("FF {s}");
        for mul in [1.5, 2.0, 2.5] {
            let full = jump(4, mul, &|_, r| if r { KEY_UP } else { 0 });
            let then = jump(4, mul, &|_, r| if r { KEY_UP } else { KEY_DOWN });
            let held = jump(4, mul, &|_, _| KEY_UP | KEY_DOWN);
            let tap = jump(4, mul, &|t, _| if t <= 6 { KEY_UP } else { 0 });
            line(format!("x{mul} jump: held to the top then let go {} ticks (peak {:.2}), then down {} ticks, up+down throughout {} ticks (peak {:.2}), tap {} ticks (peak {:.2})", full.0, full.1, then.0, held.0, held.1, tap.0, tap.1));
            for h in [5.0, 10.0, 20.0] {
                line(format!("x{mul} fall {h}: {} ticks without down, {} with down (feel 3 with down: {})", fall(4, h, 0, mul), fall(4, h, KEY_DOWN, mul), fall(3, h, KEY_DOWN, mul)));
            }
        }
    }
}
