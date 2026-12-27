
/// the slowest speed in (tiles a second, along the normal) that gets a soft bounce: over a key's push in one step
/// (accel 3.75 / 60) and a gravity map's pull in one (11 / 60)
pub const SOFT_MIN: f64 = 0.2;
/// a repeat's bounce, and how long after a soft bounce a hit counts as one (3 seconds: the way back of the fastest
/// soft bounce against a held key)
pub const SOFT_REPEAT: f64 = 0.5;
pub const SOFT_STREAK: u64 = 180;
/// the fastest a soft bounce leaves at, over the threshold (0.95: 2.375 tiles a second)
pub const SOFT_CAP: f64 = 0.95;
/// rubber-soft: a repeat on rubber is a hit on about the same face as the body's last soft bounce (the normals' dot
/// over this: within about 45 degrees)
pub const SOFT_SAME: f64 = 0.7;

/// bouncy-level: a ball rattling between two facing walls whose bounces multiply to over 1 (bouncy and
/// bouncy, bouncy and rubber: the map's bounce 1 to 2 times rubber's 0.85) gained speed on every round trip, up to the
/// bouncy wall's exit cap (BOUNCY_EXIT_MAX, 50 tiles a second), and kept rattling there with no key. A bouncy wall now
/// bounces a body at the map's bounce only when the body's last hit on a bouncy or rubber wall was not on one facing it
/// (the walls' normals more than LEVEL_FACING apart from head-on) within LEVEL_STREAK steps; such a hit, straight back
/// from the facing wall, bounces at 1: out as fast as in, so the rattle stays level or dies out (damping, rubber's 0.85).
/// A bounce on a single bouncy wall, in a corner, or after any other wall or a long way across the map is as before.
/// Remembered: every hit on a bouncy or rubber wall coming in at SOFT_MIN or more along the normal (a resting or pressed
/// contact is not a hit), still or moving walls (the speed against the wall's own), any dynamic body.
/// how long a hit on a bouncy or rubber wall is remembered (steps: 3 s, SOFT_STREAK's): the lab (bouncylevel.rs
/// level_lab, pockets 1 to 8 tiles, top-down and gravity) traps nothing from 120 up, the same rows at 120, 300 and 600;
/// 60 still lets gravity pockets pump to 9 tiles/s. Past it the damping wins anyway on most maps (top-down's 0.5 a second
/// eats a bounce of 1.5 in 0.8 s, a gravity map's 0.15 in 2.7 s)
pub const LEVEL_STREAK: u64 = 180;
/// facing: the two walls' normals into them have a dot under minus this (within 60 degrees of head-on)
pub const LEVEL_FACING: f64 = 0.5;

#[cfg(test)]
thread_local! {
    /// the lab's knob: LEVEL_STREAK for this thread (0: the constant)
    pub static STREAK: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}
fn level_streak() -> u64 {
    #[cfg(test)]
    {
        let k = STREAK.with(|o| o.get());
        if k != 0 {
            return k;
        }
    }
    LEVEL_STREAK
}

/// bouncy-box: in a closed box of bouncy walls with gravity the hits go round the faces (floor, side,
/// ceiling, other side), so no hit follows one on a facing wall and the last hit alone never says level: the ball still
/// pumped to the exit cap. With bouncy-box a body keeps its last hit on each face it touched within LEVEL_STREAK (at most
/// LEVEL_FACES, the newest last), and a bouncy hit is level when any of them faced it or was this face's level approach.
/// The newest entry is always the one bouncy-level alone keeps, so every hit level under bouncy-level stays level.
pub const LEVEL_FACES: usize = 6;

/// bouncy-level: whether a room plays it, from its phys: a server's has no bouncyLevel (on); the page sets it from
/// RoomInfo.bl (0 from a server before bouncy-level)
pub fn bouncy_level_of(ph: &serde_json::Value) -> bool {
    ph["bouncyLevel"].as_f64().map_or(true, |v| v != 0.0)
}
/// bouncy-box: whether a room plays it, from its phys: a server's has no bouncyLevel (on); the page sets bouncyLevel
/// from RoomInfo.bl, 2 from a server with bouncy-box (1 from one with bouncy-level alone: the last hit only)
pub fn bouncy_box_of(ph: &serde_json::Value) -> bool {
    ph["bouncyLevel"].as_f64().map_or(true, |v| v >= 2.0)
}
/// bouncy-level: whether body `b` hitting a bouncy wall along `n` (into it) at step `now` bounces level: its last hit on
/// a bouncy or rubber wall within the streak was on a facing one, or on this same face (within SOFT_SAME) as part of an
/// approach that was already level (a contact is pre-solved on every step of its approach and of a rest on it).
/// bouncy-box (`boxed`): any face it remembers within the streak, not only the last
/// `per_tick`: physics steps a game tick (sim.sub_n: a tick room steps n times a tick), so the streak is game ticks at
/// every rate (3 s); 1 at 60
pub fn level_of(last: &[(i32, u64, f64, f64, bool)], b: i32, now: u64, nx: f64, ny: f64, boxed: bool, per_tick: u64) -> bool {
    let t = level_streak() * per_tick.max(1);
    let says = |l: &(i32, u64, f64, f64, bool)| {
        let d = l.2 * nx + l.3 * ny;
        d < -LEVEL_FACING || (d > SOFT_SAME && l.4)
    };
    if boxed {
        return last.iter().any(|l| l.0 == b && now - l.1 <= t && says(l));
    }
    last.iter().find(|l| l.0 == b && now - l.1 <= t).map_or(false, says)
}
/// bouncy-level: a hit at speed `vin` along `n` (into the wall), `level` as level_of said, remembered as the body's last
/// when it is one (SOFT_MIN or more): on the same face as the last within the streak its date moves on and its level
/// stays; any other replaces it. The ones past the streak dropped. bouncy-box (`boxed`): the body's entries are kept one
/// a face, the newest last: a hit on the newest's face moves its date on (its level stays), a hit on an older entry's
/// face replaces those entries and makes it the newest, any other face is added as the newest (the oldest of the body's
/// dropped past LEVEL_FACES), so the newest entry is always the one bouncy-level alone would hold
pub fn level_note(last: &mut Vec<(i32, u64, f64, f64, bool)>, b: i32, now: u64, vin: f64, nx: f64, ny: f64, level: bool, boxed: bool, per_tick: u64) {
    if vin < SOFT_MIN {
        return;
    }
    let t = level_streak() * per_tick.max(1);
    last.retain(|l| now - l.1 <= t);
    if boxed {
        let same = |l: &(i32, u64, f64, f64, bool)| l.2 * nx + l.3 * ny > SOFT_SAME;
        if let Some(k) = last.iter().rposition(|l| l.0 == b) {
            if same(&last[k]) {
                let mut l = last.remove(k);
                l.1 = now;
                last.push(l);
                return;
            }
        }
        last.retain(|l| !(l.0 == b && same(l)));
        if last.iter().filter(|l| l.0 == b).count() >= LEVEL_FACES {
            if let Some(k) = last.iter().position(|l| l.0 == b) {
                last.remove(k);
            }
        }
        last.push((b, now, nx, ny, level));
        return;
    }
    match last.iter_mut().find(|l| l.0 == b) {
        Some(l) if l.2 * nx + l.3 * ny > SOFT_SAME => l.1 = now,
        Some(l) => *l = (b, now, nx, ny, level),
        None => last.push((b, now, nx, ny, level)),
    }
}

/// rubber-soft: whether a room plays it, from its phys: a server's has no rubberSoft (on); the page sets it from
/// RoomInfo.rs (0 from a server before rubber-soft)
pub fn rubber_soft_of(ph: &serde_json::Value) -> bool {
    ph["rubberSoft"].as_f64().map_or(true, |v| v != 0.0)
}

/// a kinematic body's velocity at the point (x, y): its own plus its turn's (Box2D's centre of a kinematic body is
/// its origin)
pub fn wall_vel(b: &crate::sim::Body, x: f64, y: f64) -> (f64, f64) {
    (b.vx - b.w * (y - b.py), b.vy + b.w * (x - b.px))
}

/// one slow hit on a bouncy wall: the contact, the moving body, the normal out of the wall, the speed in, the bounce
#[derive(Clone, Debug)]
pub struct Soft {
    pub key: i64,
    pub body: i32,
    pub nx: f64,
    pub ny: f64,
    pub vin: f64,
    pub e: f64,
    pub cap: f64,
    /// rubber-soft: the moving (kinematic) wall's body, -1 a still one; the ball's radius (where it touches)
    pub wall: i32,
    pub r: f64,
}

impl Soft {
    /// a hit at velocity `v` along `n` (from the body into the wall), when its speed in is from SOFT_MIN to under the
    /// world's restitution threshold `thresh`
    pub fn of(key: i64, body: i32, v: (f64, f64), n: (f64, f64), e: f64, thresh: f64) -> Option<Soft> {
        let vin = v.0 * n.0 + v.1 * n.1;
        (vin >= SOFT_MIN && vin < thresh).then_some(Soft { key, body, nx: -n.0, ny: -n.1, vin, e, cap: thresh * SOFT_CAP, wall: -1, r: 0.0 })
    }
}

/// the bouncy-wall memory a slow hit reads from the steps before: the contacts pressed in the last step, and each
/// body's last soft bounce as its age in steps (not the step it was at: a predictor's world counts its replayed steps
/// too). The page's predictor keeps one a tick and puts it back before a replay (predict_soft.rs)
#[derive(Clone, Debug, Default, PartialEq)]
pub struct SoftMem {
    pub pressed: Vec<i64>,
    pub last: Vec<(i32, u64, f64, f64)>,
    /// bouncy-level: each body's last hit on a bouncy or rubber wall, its age in steps, the normal into the wall, level
    pub level: Vec<(i32, u64, f64, f64, bool)>,
}

impl crate::sim::Sim {
    /// rubber-soft: whether the map has a wall whose slow hits the rule changes (rubber anywhere, or a bouncy wall of its
    /// own: a drawn wall's, a piece's, a motor's), for RoomInfo.rs
    pub fn rubber_here(&self) -> bool {
        self.mats.as_ref().map_or(false, |m| m.mat.contains(&1))
            || self.floors.as_ref().map_or(false, |f| f.mats.iter().any(|m| m.mat.contains(&1)))
            || self.own_mat.values().any(|&m| m == 1 || m == 7)
    }
    /// bouncy-level: whether the map has a bouncy wall (a tile's, a layer's, a drawn wall's, a piece's, a motor's), for
    /// RoomInfo.bl
    pub fn bouncy_here(&self) -> bool {
        self.mats.as_ref().map_or(false, |m| m.mat.contains(&7))
            || self.floors.as_ref().map_or(false, |f| f.mats.iter().any(|m| m.mat.contains(&7)))
            || self.own_mat.values().any(|&m| m == 7)
    }
    /// the bouncy-wall memory as it is after the last step
    pub(crate) fn soft_mem(&self) -> SoftMem {
        SoftMem {
            pressed: self.soft_pressed.clone(),
            last: self.soft_last.iter().map(|l| (l.0, self.steps - l.1, l.2, l.3)).collect(),
            level: self.level_last.iter().map(|l| (l.0, self.steps - l.1, l.2, l.3, l.4)).collect(),
        }
    }
    /// the memory as it was after an earlier step, `older` steps before the one the next step follows (0: that very
    /// step; more: no contact is known pressed, and each bounce is that much older)
    pub(crate) fn soft_put(&mut self, m: &SoftMem, older: u64) {
        #[cfg(test)]
        let plant = PLANT.with(|o| o.get());
        #[cfg(not(test))]
        let plant = 0u8;
        if plant != 1 {
            self.soft_pressed = if older == 0 && plant != 3 { m.pressed.clone() } else { vec![] };
        }
        let now = self.steps;
        let young = (plant == 2) as u64;
        self.soft_last = m.last.iter().map(|l| (l.0, now.saturating_sub((l.1 + older).saturating_sub(young)), l.2, l.3)).collect();
        #[cfg(test)]
        let level_off = LEVEL_NO_BACK.with(|o| o.get());
        #[cfg(not(test))]
        let level_off = false;
        if !level_off {
            self.level_last = m.level.iter().map(|l| (l.0, now.saturating_sub(l.1 + older), l.2, l.3, l.4)).collect();
        }
    }
}

#[cfg(test)]
thread_local! {
    /// the tests' planted bugs in the put-back (predict_grav.rs pred_soft_plants_fail): 1 the pressed contacts left as
    /// the present's, 2 every bounce one step younger, 3 the pressed contacts emptied; 0 none
    pub static PLANT: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
}

#[cfg(test)]
thread_local! {
    /// bouncy-level's planted bug in the put-back (bouncylevel.rs): the hits' memory left as the present's
    pub static LEVEL_NO_BACK: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
thread_local! {
    /// rubber-soft's planted bug (rubbersoft.rs rubber_soft_other_wall_full): rubber's repeat by body alone, as a bouncy
    /// wall's
    pub static BY_BODY: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

#[cfg(test)]
thread_local! {
    /// the lab's control: the rule off on this thread (Box2D's own bounce alone, as before bouncy-soft)
    pub static OFF: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

impl crate::sim::Sim {
    /// after the step: which bouncy-wall contacts the solver pushed (each body's contacts read once), and each slow hit
    /// on one pushed now and not the step before bounced off at its bounce (a repeat's within the streak)
    pub(crate) fn soft_after(&mut self) {
        let keys = std::mem::take(&mut self.soft_keys);
        let hits = std::mem::take(&mut self.soft);
        let was = std::mem::take(&mut self.soft_pressed);
        #[cfg(test)]
        if OFF.with(|o| o.get()) {
            return;
        }
        let mut bodies: Vec<i32> = vec![];
        for k in &keys {
            if !bodies.contains(&k.1) {
                bodies.push(k.1);
            }
        }
        let mut pushed: Vec<i64> = vec![];
        let mut buf = [0f32; 16 * 13];
        for h in bodies {
            let n = unsafe { crate::tb2::tb_body_contacts(h, buf.as_mut_ptr(), 16) } as usize;
            for c in 0..n {
                let o = &buf[c * 13..c * 13 + 13];
                let key = o[0] as i64 * 1048576 + o[1] as i64;
                let pts = (o[4] as usize).min(2);
                if (0..pts).any(|k| o[8 + k * 4] > 0.0) && keys.iter().any(|k| k.0 == key) {
                    pushed.push(key);
                }
            }
        }
        let now = self.steps;
        // (a tick room steps sub_n times a game tick: the streak is SOFT_STREAK game ticks, 3 s, at every rate; 60: as is)
        self.soft_last.retain(|l| now - l.1 <= SOFT_STREAK * self.sub_n.max(1) as u64);
        for s in hits {
            if !pushed.contains(&s.key) || was.contains(&s.key) {
                continue;
            }
            // (a bouncy wall's repeat: any slow hit of the body within the streak; rubber's, one on about the same face)
            #[cfg(test)]
            let by_body = BY_BODY.with(|o| o.get());
            #[cfg(not(test))]
            let by_body = false;
            let bouncy = s.e >= 1.0 || by_body;
            let same = |l: &(i32, u64, f64, f64)| l.0 == s.body && (bouncy || l.2 * s.nx + l.3 * s.ny > SOFT_SAME);
            let repeat = self.soft_last.iter().any(same);
            let out = (s.vin * if repeat { if bouncy { SOFT_REPEAT } else { SOFT_REPEAT.min(s.e) } } else { s.e }).min(s.cap);
            let b = &self.bodies[s.body as usize];
            let (vx, vy) = (b.vx, b.vy);
            if s.wall < 0 {
                let vn = vx * s.nx + vy * s.ny;
                if vn < out {
                    self.set_velocity(s.body, vx + (out - vn) * s.nx, vy + (out - vn) * s.ny);
                }
            } else {
                // (a moving wall: the speed out is against the wall's own where the ball touches it, after the step)
                let (px, py) = (b.px - s.nx * s.r, b.py - s.ny * s.r);
                let (wx, wy) = wall_vel(&self.bodies[s.wall as usize], px, py);
                let vn = (vx - wx) * s.nx + (vy - wy) * s.ny;
                if vn < out {
                    self.set_velocity(s.body, vx + (out - vn) * s.nx, vy + (out - vn) * s.ny);
                }
            }
            self.soft_last.retain(|l| !same(l));
            self.soft_last.push((s.body, now, s.nx, s.ny));
        }
        self.soft_pressed = pushed;
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::super::{base, Room, PHASE_PLAYING};
    use crate::sim::KEY_RIGHT;
    use serde_json::{json, Value};

    pub(crate) const R: f64 = 0.475;
    pub(crate) const WALL: f64 = 23.0;

    /// a 24 by 16 box; the right wall (x 23) plain, rubber or bouncy (or any wallMat's name); the floor (y 15) the same
    /// in `floor`: the map, and the game's base
    pub(crate) fn lab_map(mat: &str, gravity: bool, floor: bool) -> (Value, Value) {
        let mut rows = vec!["########################".to_string()];
        for y in 1..15 {
            let edge = if mat == "rubber" { '=' } else { '#' };
            rows.push(format!("#{}{edge}", if y == 7 { format!(".r{}b.", ".".repeat(18)) } else { ".".repeat(22) }));
        }
        let fl: String = if floor && mat == "rubber" { format!("#{}#", "=".repeat(22)) } else { "#".repeat(24) };
        rows.push(fl);
        let mut map = json!({ "id": "soft-lab", "name": "Soft lab", "author": "test", "mode": "ctf", "tiles": rows });
        if gravity {
            map["gravity"] = json!(11);
        }
        if mat != "plain" && mat != "rubber" {
            let mut m = serde_json::Map::new();
            for y in 1..15 {
                m.insert(format!("23,{y}"), json!(mat));
            }
            if floor {
                for x in 1..23 {
                    m.insert(format!("{x},15"), json!(mat));
                }
            }
            map["wallMat"] = Value::Object(m);
        }
        let b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
        (map, b)
    }
    pub(crate) fn lab(mat: &str, gravity: bool, floor: bool) -> (Room, usize) {
        let (map, mut b) = lab_map(mat, gravity, floor);
        b["players"] = json!([{ "name": "A", "team": 1 }]);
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
    pub(crate) fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, vx, vy);
        let p = &mut room.players[i];
        (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
    }

    /// the ball sent at the right wall at `speed`, `deg` off head-on (upward), from 0.25 tiles off; (its speed into
    /// the wall the step before it touches, the most it leaves at along the normal in the 30 steps after)
    pub(crate) fn probe(mat: &str, gravity: bool, speed: f64, deg: f64) -> (f64, f64) {
        let (mut room, i) = lab(mat, gravity, false);
        let a = deg.to_radians();
        let (vx, vy) = (speed * crate::jsmath::cos(a), -speed * crate::jsmath::sin(a));
        place(&mut room, i, WALL - R - 0.25, 7.5, vx, vy);
        let h = room.players[i].h;
        let (mut vin, mut out, mut hit) = (0.0, 0.0, -1i64);
        for t in 0..200 {
            let b = room.sim.body(h);
            let (x, v) = (b.px, b.vx);
            if hit < 0 {
                vin = v;
            }
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            if hit < 0 && (WALL - b.px - R < 0.01 || b.vx < v * 0.5) {
                hit = t;
            }
            if hit >= 0 {
                out = f64::max(out, -b.vx);
                if t - hit > 30 {
                    break;
                }
            }
            let _ = x;
        }
        (vin, out)
    }

    /// Right held against the right wall (touching it from the start) for 240 steps: (the widest swing in x and the fastest speed away over the last
    /// 120)
    pub(crate) fn held(mat: &str, gravity: bool) -> (f64, f64) {
        let (mut room, i) = lab(mat, gravity, false);
        let y = if gravity { 14.5 } else { 7.5 };
        place(&mut room, i, WALL - R - 0.005, y, 0.0, 0.0);
        let h = room.players[i].h;
        let (mut lo, mut hi, mut away) = (f64::INFINITY, f64::NEG_INFINITY, 0.0f64);
        for t in 0..240 {
            room.players[i].keys = KEY_RIGHT;
            room.step();
            if t >= 120 {
                let b = room.sim.body(h);
                lo = lo.min(b.px);
                hi = hi.max(b.px);
                away = away.max(-b.vx);
            }
        }
        (hi - lo, away)
    }

    /// gravity map, the ball dropped onto the floor from rest at `drop` tiles above it: (its landing speed, the speed it
    /// leaves the floor at, the highest speed up over steps 300 to 420: still hopping when above 0)
    pub(crate) fn drop(mat: &str, drop: f64) -> (f64, f64, f64) {
        let (mut room, i) = lab(mat, true, true);
        let floor = 15.0;
        place(&mut room, i, 8.5, floor - R - drop, 0.0, 0.0);
        let h = room.players[i].h;
        let (mut vin, mut out, mut hit, mut late) = (0.0, 0.0, -1i64, 0.0f64);
        for t in 0..420 {
            let v = room.sim.body(h).vy;
            if hit < 0 {
                vin = v;
            }
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            if hit < 0 && (floor - b.py - R < 0.01 || b.vy < v * 0.5) {
                hit = t;
            }
            if hit >= 0 && t - hit <= 30 {
                out = f64::max(out, -b.vy);
            }
            if t >= 300 {
                late = late.max(-b.vy);
            }
        }
        (vin, out, late)
    }

    /// Right held from `gap` tiles off the right wall for 300 steps: (the speed it first leaves at, the fastest it leaves
    /// at over the last 60 steps: 0 once it has settled, and its widest swing in x then)
    pub(crate) fn key_in(mat: &str, gap: f64, gravity: bool) -> (f64, f64, f64) {
        let (mut room, i) = lab(mat, gravity, false);
        place(&mut room, i, WALL - R - gap, if gravity { 14.5 } else { 7.5 }, 0.0, 0.0);
        let h = room.players[i].h;
        let (mut first, mut late, mut left, mut lo, mut hi) = (0.0f64, 0.0f64, false, f64::INFINITY, f64::NEG_INFINITY);
        for t in 0..300 {
            room.players[i].keys = KEY_RIGHT;
            room.step();
            let v = -room.sim.body(h).vx;
            if !left && v > 0.0 {
                first = v;
                left = true;
            }
            if t >= 240 {
                late = late.max(v);
                lo = lo.min(room.sim.body(h).px);
                hi = hi.max(room.sim.body(h).px);
            }
        }
        (first, late, hi - lo)
    }
    /// the ball's every place and speed, bit for bit, sent at the right wall as `probe` sends it, for 60 steps
    fn trace(mat: &str, gravity: bool, speed: f64, deg: f64) -> Vec<u64> {
        let (mut room, i) = lab(mat, gravity, false);
        let a = deg.to_radians();
        place(&mut room, i, WALL - R - 0.25, 7.5, speed * crate::jsmath::cos(a), -speed * crate::jsmath::sin(a));
        let h = room.players[i].h;
        let mut out = vec![];
        for _ in 0..60 {
            room.players[i].keys = 0;
            room.step();
            let b = room.sim.body(h);
            out.extend([b.px.to_bits(), b.py.to_bits(), b.vx.to_bits(), b.vy.to_bits()]);
        }
        out
    }
    fn off<T>(f: impl FnOnce() -> T) -> T {
        super::OFF.with(|o| o.set(true));
        let r = f();
        super::OFF.with(|o| o.set(false));
        r
    }

    /// bouncy-soft: a bouncy wall bounces at its bounce (1.5 here) from SOFT_MIN to the threshold, head-on and at 30
    /// and 60 degrees, top-down and gravity, where it stopped dead before (control: the rule off); above the threshold,
    /// and on plain walls at every speed, every place and speed is the same to the bit with the rule on or off (rubber
    /// bounces slowly too since rubber-soft: rubbersoft.rs)
    #[test]
    fn soft_bounce_at_a_crawl() {
        let mut n = 0;
        for gravity in [false, true] {
            for deg in [0.0, 30.0, 60.0] {
                for &s in &[0.4, 0.5, 1.0, 1.5, 2.0, 2.4] {
                    let (vin, out) = probe("bouncy", gravity, s, deg);
                    let (vin0, out0) = off(|| probe("bouncy", gravity, s, deg));
                    assert_eq!(vin.to_bits(), vin0.to_bits());
                    if vin < super::SOFT_MIN {
                        continue;
                    }
                    assert!(out0 < 0.06, "before: no bounce at {vin} ({gravity} {deg}): {out0}");
                    let want = (1.5 * vin).min(2.5 * super::SOFT_CAP);
                    assert!((out - want).abs() < 0.03 + 0.02 * vin, "soft bounce {gravity} {deg} {s}: in {vin} out {out}");
                    n += 1;
                }
                for &s in &[0.25, 1.0, 2.0, 3.0, 6.0] {
                    assert_eq!(trace("plain", gravity, s, deg), off(|| trace("plain", gravity, s, deg)), "plain {gravity} {deg} {s}");
                }
                // (above the threshold the bounce is Box2D's, the same to the bit)
                let s = if deg == 60.0 { 6.0 } else { 4.0 };
                assert_eq!(trace("bouncy", gravity, s, deg), off(|| trace("bouncy", gravity, s, deg)), "bouncy fast {gravity} {deg}");
            }
        }
        assert!(n >= 30, "{n} soft bounces checked");
    }

    /// bouncy-soft: held against a bouncy wall by a key (top-down, and on a gravity map's floor) it moves no more than
    /// against a plain wall; a ball resting on a bouncy floor, or dropped onto it from a small height, settles; one rolled
    /// in under a held key bounces off softly, then settles
    #[test]
    fn soft_bounce_settles() {
        for gravity in [false, true] {
            let (sw, aw) = held("bouncy", gravity);
            let (s0, a0) = off(|| held("bouncy", gravity));
            assert!(sw.to_bits() == s0.to_bits() && aw.to_bits() == a0.to_bits(), "held {gravity}: bouncy {sw} {aw}, before {s0} {a0}");
        }
        for d in [0.0, 0.01, 0.05, 0.1, 0.2] {
            let (vin, out, late) = drop("bouncy", d);
            assert!(late < 0.06, "dropped {d} (in {vin}, out {out}): still hopping at {late}");
            if vin >= super::SOFT_MIN {
                assert!(out > 1.2 * vin, "dropped {d}: in {vin} out {out}");
            }
        }
        // (from where the ball comes in under the threshold: top-down to a tile off, on a gravity map's floor 0.3)
        for (gravity, gaps) in [(false, &[0.1, 0.3, 0.6, 1.0][..]), (true, &[0.1, 0.3][..])] {
            for &gap in gaps {
                let (first, late, swing) = key_in("bouncy", gap, gravity);
                let (first0, _, _) = off(|| key_in("bouncy", gap, gravity));
                assert!(first > 0.3 && first0 < 0.06, "key in {gravity} from {gap}: first bounce {first} (before {first0})");
                // (on a gravity map a ball held into any wall, plain too, hovers about 0.01 tiles off it in a cycle of a
                // few steps, speeds to 0.1, under 0.002 tiles across: there before bouncy-soft; settled means that)
                assert!(swing < 0.003 && late < if gravity { 0.12 } else { 0.06 }, "key in {gravity} from {gap}: still bouncing at {late} across {swing}");
            }
        }
    }

    /// the table (prints; asserts nothing): `cargo test --lib softbounce::tests::table -- --nocapture --test-threads=1`
    #[test]
    fn table() {
        let speeds = [0.1, 0.25, 0.5, 1.0, 1.5, 2.0, 2.4, 2.6, 3.0, 4.0, 6.0];
        for gravity in [false, true] {
            for deg in [0.0, 30.0, 60.0] {
                eprintln!("soft-table {} {deg} deg: speed | plain in out | rubber in out | bouncy in out", if gravity { "gravity" } else { "top-down" });
                for &s in &speeds {
                    let p = probe("plain", gravity, s, deg);
                    let r = probe("rubber", gravity, s, deg);
                    let b = probe("bouncy", gravity, s, deg);
                    let b0 = off(|| probe("bouncy", gravity, s, deg));
                    eprintln!("soft-row {} {deg} {s:.2} | {:.3} {:.3} | {:.3} {:.3} | before {:.3} {:.3} after {:.3} {:.3}", if gravity { "g" } else { "t" }, p.0, p.1, r.0, r.1, b0.0, b0.1, b.0, b.1);
                }
            }
        }
        for gravity in [false, true] {
            for mat in ["plain", "rubber", "bouncy"] {
                let (swing, away) = held(mat, gravity);
                let o = off(|| held(mat, gravity));
                eprint!("before swing {:.5} away {:.4} after ", o.0, o.1);
                eprintln!("soft-held {} {mat}: swing {swing:.5} away {away:.4}", if gravity { "g" } else { "t" });
            }
        }
        for (gravity, gap) in [(false, 0.1), (false, 0.3), (false, 0.6), (false, 1.0), (true, 0.1), (true, 0.3), (true, 0.6)] {
            let (first, late, _) = key_in("bouncy", gap, gravity);
            let (f0, l0, _) = off(|| key_in("bouncy", gap, gravity));
            eprintln!("soft-key bouncy {} {gap}: before first {f0:.3} late {l0:.3} after first {first:.3} late {late:.3}", if gravity { "g" } else { "t" });
        }
        for mat in ["plain", "rubber", "bouncy"] {
            for d in [0.0, 0.01, 0.05, 0.1, 0.2, 0.5, 1.0, 3.0] {
                let (vin, out, late) = drop(mat, d);
                let o = off(|| drop(mat, d));
                eprintln!("soft-drop {mat} {d}: in {vin:.3} before out {:.3} late {:.3} after out {out:.3} late {late:.3}", o.1, o.2);
            }
        }
    }
}
