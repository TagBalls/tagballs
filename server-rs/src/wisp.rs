//! Party mini-games, part 7 (mini.rs is the frame): Wisp (groupI.ts WispMini, Glade; the spirit is shared/minis/wisp.ts).
//! A team chase after a spirit that is pure math on the tile grid (no body): each tick it looks round in 24 ways and
//! picks the best by room, danger from where the balls will be, its heading and its jinks; it cruises, flees, bursts
//! when cornered, slides along walls, slips through a thin wall when pinned (or fades and comes back), and tires. All
//! its chance is its own seed (mulberry32), drawn from the room's Math.random when the map loads (the mode's
//! constructor, before the orbs' first picks: wisp_load). A live ball within reach catches it: a point for that team
//! (the points hook), a cap event, "X caught it.", and it's gone 1.5 s, back on the clear spot furthest from everyone (of
//! the few furthest, by its seed), a little faster. It waits on its start spot through the countdown. It goes out in
//! the snapshot's tagged block SNAP_WISP_MARK (21 bytes) while the round is on. Ranked and won on the room's score.
//! No bots: Node's room thinks for Wisp's bots itself (the game's botTarget), so it's people only here.
use super::mini::Game;
use super::*;

/// shared/minis/wisp.ts WISP
const R: f64 = 0.3;
const REACH: f64 = 0.475 + 0.42;
const CRUISE: f64 = 3.0;
const FLEE: f64 = 5.0;
const BURST: f64 = 7.2;
const PER_CATCH: f64 = 0.15;
const LEVELS: u32 = 8;
const ACCEL: f64 = 14.0;
const SENSE: f64 = 9.0;
const LOOK: f64 = 5.0;
const HIDE: u32 = 90;
const PIN: u32 = 45;
const SLIP: u32 = 36;
const SLIP_CD: u32 = 240;
const SLIP_THICK: f64 = 2.0;
const STUCK: u32 = 150;
const FADE: u32 = 36;
const STAMINA: f64 = 240.0;
const WINDED: u32 = 75;
const SLOW: f64 = 2.6;
/// the snapshot block's mark and flags
const SNAP_WISP_MARK: u8 = 0xbe;
const WF_GONE: u8 = 1;
const WF_SLIP: u8 = 2;
const WF_FADE: u8 = 4;
const WF_WINDED: u8 = 8;

/// WispState
#[derive(Clone, Debug, Default)]
pub struct State {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    gone: u32,
    slip: u32,
    slip_cd: u32,
    pinned: u32,
    level: u32,
    tire: f64,
    winded: u32,
    jink_at: u32,
    jink_end: u32,
    jd: f64,
    wander: f64,
    rng: u32,
}
fn new_wisp(x: f64, y: f64, seed: u32) -> State {
    State { x, y, jd: 1.0, rng: seed, ..Default::default() }
}
/// wispRand: mulberry32 on the state's own seed
fn rand(s: &mut State) -> f64 {
    s.rng = s.rng.wrapping_add(0x6d2b79f5);
    let mut t = s.rng;
    t = (t ^ (t >> 15)).wrapping_mul(t | 1);
    t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
    (t ^ (t >> 14)) as f64 / 4294967296.0
}

/// the tile grid the wisp sees
struct Grid<'a> {
    grid: &'a [Vec<char>],
    w: i32,
    h: i32,
    ring: [(f64, f64); 8],
}
impl<'a> Grid<'a> {
    fn of(grid: &'a [Vec<char>], w: i32, h: i32) -> Grid<'a> {
        Grid { grid, w, h, ring: ring() }
    }
    /// solidPoint: inside a wall (square walls, the solid half of a corner piece, off the map, the void)
    fn solid(&self, x: f64, y: f64) -> bool {
        let (cx, cy) = (x.floor(), y.floor());
        if cx < 0.0 || cy < 0.0 || cx >= self.w as f64 || cy >= self.h as f64 {
            return true;
        }
        let Some(&c) = self.grid.get(cy as usize).and_then(|r| r.get(cx as usize)) else { return true };
        if c == ' ' || super::mini::solid_char(Some(c)) {
            return true;
        }
        let (fx, fy) = (x - cx, y - cy);
        match c {
            '7' => fx + fy < 1.0,
            '9' => fy < fx,
            '1' => fy > fx,
            '3' => fx + fy > 1.0,
            _ => false,
        }
    }
    /// blocked: a body of radius r at (x, y) touches a wall
    fn blocked(&self, x: f64, y: f64, r: f64) -> bool {
        if self.solid(x, y) {
            return true;
        }
        self.ring.iter().any(|&(dx, dy)| self.solid(x + dx * r, y + dy * r))
    }
    /// wallNormal: the way out of the walls it touches
    fn wall_normal(&self, x: f64, y: f64, r: f64) -> Option<(f64, f64)> {
        let (mut nx, mut ny) = (0.0, 0.0);
        for &(dx, dy) in &self.ring {
            if self.solid(x + dx * r * 1.15, y + dy * r * 1.15) {
                nx -= dx;
                ny -= dy;
            }
        }
        let l = js_hypot(nx, ny);
        (l > 1e-6).then(|| (nx / l, ny / l))
    }
    /// rayRoom: how far it can go before a wall, up to max; slipping, a thin wall with floor behind doesn't stop it
    fn ray_room(&self, x: f64, y: f64, ux: f64, uy: f64, max: f64, slip: bool) -> f64 {
        let step = 0.25;
        let mut d = step;
        while d <= max {
            if self.blocked(x + ux * d, y + uy * d, R) {
                if !slip {
                    return d - step;
                }
                let mut through = -1.0;
                let mut e = d;
                while e <= d + SLIP_THICK + R * 2.0 + 0.01 {
                    if !self.blocked(x + ux * e, y + uy * e, R) {
                        through = e;
                        break;
                    }
                    e += step;
                }
                if through < 0.0 {
                    return d - step;
                }
                d = through;
            }
            d += step;
        }
        max
    }
    /// slipWay: a thin wall to slip through in any of the 24 ways
    fn slip_way(&self, s: &State) -> bool {
        (0..24).any(|i| {
            let (ux, uy) = way(i);
            self.ray_room(s.x, s.y, ux, uy, 1.5, false) < 1.2 && self.ray_room(s.x, s.y, ux, uy, 4.0, true) >= 3.0
        })
    }
}
/// RING: the eight ways round a body
fn ring() -> [(f64, f64); 8] {
    std::array::from_fn(|i| {
        let a = (i as f64 * std::f64::consts::PI) / 4.0;
        (crate::jsmath::cos(a), crate::jsmath::sin(a))
    })
}
/// the i-th of 24 ways: (i / 24) * PI * 2
fn way(i: u32) -> (f64, f64) {
    let a = (i as f64 / 24.0) * std::f64::consts::PI * 2.0;
    (crate::jsmath::cos(a), crate::jsmath::sin(a))
}
fn wisp_speed(level: u32) -> f64 {
    FLEE + PER_CATCH * level.min(LEVELS) as f64
}

/// wispStep: one tick; true the tick it gives up a corner and fades
fn step(m: &Grid, s: &mut State, threats: &[(f64, f64, f64, f64)], tick: u32, dt: f64) -> bool {
    if s.gone != 0 {
        if tick < s.gone {
            return false;
        }
        s.gone = 0;
        s.vx = 0.0;
        s.vy = 0.0;
    }
    if s.slip != 0 && tick >= s.slip && m.blocked(s.x, s.y, R) {
        s.slip = tick + 1;
    }
    let slipping = tick < s.slip;
    let ahead: Vec<(f64, f64)> = threats.iter().map(|t| (t.0 + t.2 * 0.18, t.1 + t.3 * 0.18)).collect();
    let mut near = f64::INFINITY;
    for t in threats {
        near = near.min(js_hypot(t.0 - s.x, t.1 - s.y));
    }
    let scared = near < SENSE;
    if tick >= s.jink_at {
        s.jd = if rand(s) < 0.5 { -1.0 } else { 1.0 };
        s.jink_end = tick + 10 + (rand(s) * 10.0).floor() as u32;
        s.jink_at = tick + if scared { 24 + (rand(s) * 36.0).floor() as u32 } else { 50 + (rand(s) * 60.0).floor() as u32 };
    }
    let jinking = scared && tick < s.jink_end;
    let sp = js_hypot(s.vx, s.vy);
    let (hx, hy) = if sp > 0.3 { (s.vx / sp, s.vy / sp) } else { (crate::jsmath::cos(s.wander), crate::jsmath::sin(s.wander)) };
    if !scared {
        s.wander += (rand(s) - 0.5) * 0.25;
    }
    let may_slip = !slipping && near < 4.0 && tick >= s.slip_cd;
    let (mut best, mut bx, mut by, mut best_room, mut best_slip) = (f64::NEG_INFINITY, hx, hy, 0.0, false);
    let (wc, ws) = (crate::jsmath::cos(s.wander), crate::jsmath::sin(s.wander));
    for i in 0..24 {
        let (ux, uy) = way(i);
        let plain = m.ray_room(s.x, s.y, ux, uy, LOOK, slipping);
        let through = if may_slip && plain < 1.2 { m.ray_room(s.x, s.y, ux, uy, LOOK, true) } else { plain };
        let via_slip = through > plain + 1.5;
        let room = if via_slip { through } else { plain };
        let go = room.min(2.4);
        let (qx, qy) = (s.x + ux * go, s.y + uy * go);
        let mut danger = 0.0;
        for t in &ahead {
            let d = js_hypot(t.0 - qx, t.1 - qy);
            if d < SENSE + 3.0 {
                danger += 1.5 / (d * d + 0.4) + (SENSE - d).max(0.0) * 0.05;
            }
        }
        let mut score = room.min(LOOK) * (if scared { 0.55 } else { 0.9 }) - danger * 9.0 + (ux * hx + uy * hy) * (if scared { 0.7 } else { 1.2 });
        if room < 0.6 {
            score -= 6.0;
        }
        if jinking {
            score += (ux * -hy * s.jd + uy * hx * s.jd) * 1.6;
        }
        if !scared {
            score += (ux * wc + uy * ws) * 1.4;
        }
        if via_slip {
            score -= 0.8;
        }
        if score > best {
            best = score;
            bx = ux;
            by = uy;
            best_room = room;
            best_slip = via_slip;
        }
    }
    if best_slip {
        s.slip = tick + SLIP;
        s.slip_cd = tick + SLIP_CD;
    }
    let cornered = near < 3.0 && best_room < 1.6;
    s.pinned = if cornered { s.pinned + 1 } else { s.pinned.saturating_sub(2) };
    if s.pinned >= PIN && tick >= s.slip_cd && m.slip_way(s) {
        s.slip = tick + SLIP;
        s.slip_cd = tick + SLIP_CD;
    }
    if s.pinned >= STUCK {
        s.pinned = 0;
        return true;
    }
    if tick < s.winded {
        s.tire = 0.0;
    } else if scared && js_hypot(s.vx, s.vy) > CRUISE + 0.5 {
        s.tire += 1.0 / STAMINA;
        if s.tire >= 1.0 {
            s.tire = 0.0;
            s.winded = tick + WINDED;
        }
    } else {
        s.tire = (s.tire - 2.0 / STAMINA).max(0.0);
    }
    let winded = tick < s.winded;
    let top = if !scared { CRUISE } else if winded { SLOW } else if cornered { BURST } else { wisp_speed(s.level) };
    let (wx, wy) = (bx * top - s.vx, by * top - s.vy);
    let wl = js_hypot(wx, wy);
    let dv = ACCEL * dt * (if scared { 1.0 } else { 0.5 });
    if wl > dv {
        s.vx += (wx / wl) * dv;
        s.vy += (wy / wl) * dv;
    } else {
        s.vx += wx;
        s.vy += wy;
    }
    let sl = tick < s.slip;
    mv(m, s, dt, sl);
    false
}
/// move: by its speed; against a wall, the part into it dropped, sliding (slipping: through walls, never stopping in one)
fn mv(m: &Grid, s: &mut State, dt: f64, slipping: bool) {
    let n = 2.0;
    for _ in 0..2 {
        let (nx, ny) = (s.x + (s.vx * dt) / n, s.y + (s.vy * dt) / n);
        if slipping && nx > 1.0 && ny > 1.0 && nx < (m.w - 1) as f64 && ny < (m.h - 1) as f64 {
            s.x = nx;
            s.y = ny;
            continue;
        }
        if !m.blocked(nx, ny, R) {
            s.x = nx;
            s.y = ny;
            continue;
        }
        if let Some((wx, wy)) = m.wall_normal(nx, ny, R) {
            let into = s.vx * wx + s.vy * wy;
            if into < 0.0 {
                s.vx -= into * wx;
                s.vy -= into * wy;
            }
        }
        let (sx, sy) = (s.x + (s.vx * dt) / n, s.y + (s.vy * dt) / n);
        if !m.blocked(sx, sy, R) {
            s.x = sx;
            s.y = sy;
            continue;
        }
        if !m.blocked(sx, s.y, R) {
            s.x = sx;
            s.vy = 0.0;
            continue;
        }
        if !m.blocked(s.x, sy, R) {
            s.y = sy;
            s.vx = 0.0;
            continue;
        }
        s.vx *= 0.3;
        s.vy *= 0.3;
    }
}
/// wispSpot: one of the few spots furthest from every ball, by its seed
fn spot(s: &mut State, spots: &[(f64, f64)], balls: &[(f64, f64, f64, f64)]) -> (f64, f64) {
    if spots.is_empty() {
        return (s.x, s.y);
    }
    if balls.is_empty() {
        return spots[(rand(s) * spots.len() as f64).floor() as usize];
    }
    let mut scored: Vec<((f64, f64), f64)> = spots.iter().map(|&p| (p, balls.iter().map(|b| js_hypot(b.0 - p.0, b.1 - p.1)).fold(f64::INFINITY, f64::min))).collect();
    // (a stable sort: further first, then up the map, then left)
    scored.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal).then(a.0 .1.partial_cmp(&b.0 .1).unwrap_or(std::cmp::Ordering::Equal)).then(a.0 .0.partial_cmp(&b.0 .0).unwrap_or(std::cmp::Ordering::Equal)));
    let top = 1usize.max(6usize.min((scored.len() as f64 / 20.0).ceil() as usize));
    scored[(rand(s) * top as f64).floor() as usize].0
}
/// wispHide: gone till `until`, then it shows at `at`
fn hide(s: &mut State, at: (f64, f64), until: u32) {
    s.x = at.0;
    s.y = at.1;
    s.vx = 0.0;
    s.vy = 0.0;
    s.gone = until;
    s.slip = 0;
    s.pinned = 0;
    s.tire = 0.0;
    s.winded = 0;
}

/// WispMini's own state: the spirit, its start spot and the spots it shows up on, catches, whether it faded, the HUD's end
#[derive(Clone, Debug, Default)]
pub struct Wisp {
    s: State,
    home: (f64, f64),
    spots: Vec<(f64, f64)>,
    catches: u32,
    faded: bool,
    hud_until: u32,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn wisp(&self) -> Option<&Wisp> {
        match &self.mini.as_ref()?.game {
            Game::Wisp(w) => Some(w),
            _ => None,
        }
    }
    /// (the bot brain, brainx.rs) groupI.ts WispMini.botExtra: the spirit after the step, {"w":[x, y, vx, vy, gone]}
    pub(crate) fn wisp_brain_x(&self) -> String {
        let Some(w) = self.wisp() else { return "null".into() };
        let s = &w.s;
        format!("{{\"w\":[{},{},{},{},{}]}}", js_num(s.x), js_num(s.y), js_num(s.vx), js_num(s.vy), s.gone)
    }
    fn wisp_mut(&mut self) -> &mut Wisp {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Wisp(w) => w,
            _ => unreachable!(),
        }
    }
    /// the mode's constructor, as the map loads (after the room's salt, before the orbs' first picks): the spots it
    /// shows up on (open floor a tile and a half clear), its start (the middle, else the clear spot nearest it), its seed
    pub(crate) fn wisp_load(&mut self) {
        if self.wisp().is_none() {
            return;
        }
        let g = Grid::of(&self.grid, self.w, self.h);
        let mut spots = vec![];
        for y in 1..g.h - 1 {
            for x in 1..g.w - 1 {
                if !g.blocked(x as f64 + 0.5, y as f64 + 0.5, 1.4) {
                    spots.push((x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        let mid = (self.w as f64 / 2.0, self.h as f64 / 2.0);
        let home = if !g.blocked(mid.0, mid.1, 1.0) {
            mid
        } else {
            let (mut best, mut bd) = (mid, f64::INFINITY);
            for &p in &spots {
                let d = js_hypot(p.0 - mid.0, p.1 - mid.1);
                if d < bd {
                    bd = d;
                    best = p;
                }
            }
            best
        };
        let seed = (self.random() * 4294967296.0) as u32;
        *self.wisp_mut() = Wisp { s: new_wisp(home.0, home.1, seed), home, spots, ..Default::default() };
    }
    /// place(): back on its start spot, fresh, its seed kept; no catches
    pub(crate) fn wisp_place(&mut self) {
        let w = self.wisp_mut();
        w.s = new_wisp(w.home.0, w.home.1, w.s.rng);
        w.catches = 0;
        w.faded = false;
    }
    /// setup()
    pub(crate) fn wisp_setup(&mut self) {
        self.wisp_place();
        self.mini.as_mut().unwrap().hud.clear();
        self.wisp_mut().hud_until = 0;
    }
    /// the live balls: where and how fast
    fn wisp_balls(&self) -> Vec<(usize, (f64, f64, f64, f64))> {
        self.mini_live().into_iter().map(|k| {
            let b = self.sim.body(self.players[k].h);
            (k, (b.px, b.py, b.vx, b.vy))
        }).collect()
    }
    /// step(): the HUD line's end, the spirit's tick, then a catch
    pub(crate) fn wisp_step(&mut self) {
        let t = self.tick;
        let hu = self.wisp_mut().hud_until;
        if hu != 0 && t >= hu {
            self.mini.as_mut().unwrap().hud.clear();
            self.wisp_mut().hud_until = 0;
        }
        let balls = self.wisp_balls();
        let threats: Vec<(f64, f64, f64, f64)> = balls.iter().map(|b| b.1).collect();
        let mut w = std::mem::take(self.wisp_mut());
        let g = Grid::of(&self.grid, self.w, self.h);
        if step(&g, &mut w.s, &threats, t, 1.0 / 60.0) {
            let at = spot(&mut w.s, &w.spots, &threats);
            hide(&mut w.s, at, t + FADE);
            w.faded = true;
            *self.wisp_mut() = w;
            return;
        }
        let (sx, sy, gone) = (w.s.x, w.s.y, w.s.gone);
        *self.wisp_mut() = w;
        if gone > t {
            return;
        }
        // (a catch: the nearest ball within reach, the lowest id on a tie)
        let (mut by, mut bd): (Option<usize>, f64) = (None, REACH);
        for &(k, b) in &balls {
            let d = js_hypot(b.0 - sx, b.1 - sy);
            if d <= bd && (d < bd || by.map_or(true, |o| self.players[k].id < self.players[o].id)) {
                bd = d;
                by = Some(k);
            }
        }
        if let Some(k) = by {
            self.wisp_caught(k, &threats);
        }
    }
    fn wisp_caught(&mut self, k: usize, balls: &[(f64, f64, f64, f64)]) {
        let (id, team) = (self.players[k].id, self.players[k].team);
        self.mini_add(id, 1);
        self.players[k].ext.stats.captures += 1;
        {
            let w = self.wisp_mut();
            w.catches += 1;
            w.s.level += 1;
        }
        // (hooks.points: the stats tracker, the score)
        self.st_scored(team, 1);
        if team == 1 || team == 2 {
            self.score[(team - 1) as usize] += 1;
        }
        self.events.push(Event::Cap { id, team });
        let name = self.players[k].name.clone();
        self.system(&format!("{name} caught it."), None);
        let t = self.tick;
        let w = self.wisp_mut();
        let at = spot(&mut w.s, &w.spots, balls);
        hide(&mut w.s, at, t + HIDE);
        w.faded = false;
        w.hud_until = t + 150;
        self.mini.as_mut().unwrap().hud = format!("{name} caught it");
    }
    /// snapTag(): the spirit's block while the round is on (x, y, vx, vy f32; flags; level; catches u16; ticks till it
    /// shows again)
    pub(crate) fn wisp_block(&self) -> Option<[u8; 24]> {
        let m = self.mini.as_ref()?;
        let Game::Wisp(w) = &m.game else { return None };
        if !m.on {
            return None;
        }
        let (s, t) = (&w.s, self.tick);
        let gone = s.gone > t;
        let mut b = [0u8; 24];
        b[0] = SNAP_WISP_MARK;
        b[1] = 21;
        b[2] = 0;
        b[3..7].copy_from_slice(&(s.x as f32).to_le_bytes());
        b[7..11].copy_from_slice(&(s.y as f32).to_le_bytes());
        b[11..15].copy_from_slice(&(if gone { 0.0 } else { s.vx } as f32).to_le_bytes());
        b[15..19].copy_from_slice(&(if gone { 0.0 } else { s.vy } as f32).to_le_bytes());
        b[19] = (if gone { WF_GONE } else { 0 }) | (if t < s.slip { WF_SLIP } else { 0 }) | (if gone && w.faded { WF_FADE } else { 0 }) | (if !gone && t < s.winded { WF_WINDED } else { 0 });
        b[20] = s.level.min(255) as u8;
        b[21..23].copy_from_slice(&((w.catches & 0xffff) as u16).to_le_bytes());
        b[23] = if gone { (s.gone - t).min(255) as u8 } else { 0 };
        Some(b)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mulberry32_as_wisp_rand() {
        // (wispRand from seed 1: 0.6270739405881613, 0.002735721180215478, 0.5274470399599522)
        let mut s = new_wisp(0.0, 0.0, 1);
        assert_eq!(rand(&mut s), 0.6270739405881613);
        assert_eq!(rand(&mut s), 0.002735721180215478);
        assert_eq!(rand(&mut s), 0.5274470399599522);
    }
}
