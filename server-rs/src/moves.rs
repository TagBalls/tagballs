//! The Space powerups that move balls or leave something behind: Mine (Room.dropMine, physics.ts setMines and
//! mineTicks, Room.minesFired), Blink (physics.ts blink, blinkTarget, blinkClear, clearAt, reachOf; the room's 'blink'
//! events from blinksDone) and Swap (Room.trySwap, swapSpot, shared/swap.ts lineClear).
use super::{gate_touch, js_hypot, spike_touch, Event, FeatKind, Room, PHASE_COUNTDOWN};
use super::powers::{PU_BLINK, PU_MINE, PU_SWAP};

/// constants.ts POWER, the parts here
pub(crate) const MINE_ARM: u32 = 42;
pub(crate) const MINE_TRIGGER: f64 = 1.5;
pub(crate) const MINE_LIFE: u32 = 600;
pub(crate) const BLINK_CHARGES: u32 = 2;
const BLINK_DIST: f64 = 4.0;
const BLINK_COOLDOWN: u32 = 30;
const SWAP_RANGE: f64 = 8.0;
const SWAP_SAFE: u32 = 18;
/// physics.ts ACT_MINE, ACT_BLINK, ACT_SWAP
pub const ACT_MINE: u32 = 4;
pub const ACT_BLINK: u32 = 5;
pub const ACT_SWAP: u32 = 6;

/// a Mine on the floor (room.ts mines, MineState): its number, who dropped it, where, when it arms and when it goes
#[derive(Clone, Debug)]
pub struct Mine {
    pub n: u32,
    pub id: u8,
    pub team: u8,
    pub x: f64,
    pub y: f64,
    pub arm: u32,
    pub die: u32,
    /// its layer (a multi-layer map's: layers.rs)
    pub l: u8,
}

/// a blink done this tick (physics.ts Blinked): who, from where to where
#[derive(Clone, Debug)]
pub struct Blinked {
    pub id: u8,
    pub x0: f64,
    pub y0: f64,
    pub x1: f64,
    pub y1: f64,
}

/// map.ts charAt: a cell off the map is wall
fn char_at(grid: &[Vec<char>], x: i64, y: i64) -> char {
    if x < 0 || y < 0 || y as usize >= grid.len() || x as usize >= grid[y as usize].len() {
        return '#';
    }
    grid[y as usize][x as usize]
}
fn diag(c: char) -> bool {
    matches!(c, '7' | '9' | '1' | '3')
}
/// map.ts ONEWAY_DIR's tiles
fn one_way(c: char) -> bool {
    matches!(c, 'E' | 'W' | 'N' | 'S' | 'L' | 'H' | 'C' | 'M')
}
/// physics.ts eachUnder: does f hold for any tile a ball of radius r at (x, y) overlaps
fn each_under(x: f64, y: f64, r: f64, mut f: impl FnMut(i64, i64) -> bool) -> bool {
    for cy in (y - r).floor() as i64..=(y + r).floor() as i64 {
        for cx in (x - r).floor() as i64..=(x + r).floor() as i64 {
            let nx = (cx as f64).max(x.min((cx + 1) as f64));
            let ny = (cy as f64).max(y.min((cy + 1) as f64));
            if (x - nx) * (x - nx) + (y - ny) * (y - ny) >= r * r {
                continue;
            }
            if f(cx, cy) {
                return true;
            }
        }
    }
    false
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.dropMine: a Mine where the ball is; the powerup is spent
    pub(crate) fn drop_mine(&mut self, i: usize) {
        let h = self.players[i].h;
        let (x, y) = (self.sim.body(h).px, self.sim.body(h).py);
        let t = self.tick;
        self.pz.mine_n += 1;
        let (id, team) = (self.players[i].id, self.players[i].team);
        let l = self.floor_of(i);
        self.pz.mines.push(Mine { n: self.pz.mine_n, id, team, x, y, arm: t + MINE_ARM, die: t + MINE_LIFE, l });
        self.players[i].pu[PU_MINE] = 0;
        self.events.push(Event::PuEnd { id, kind: PU_MINE });
    }
    /// physics.ts mineTicks after the step, and Room.minesFired: an armed mine goes off when a ball of another team on
    /// the floor comes within reach of it, or by itself at its time; it throws every ball near like a map bomb (nobody
    /// pops), and everyone hears a bomb where it was
    pub(crate) fn mine_ticks(&mut self) {
        if self.pz.mines.is_empty() {
            return;
        }
        let t = self.tick;
        // (the balls with powers, in the world's body list order: newest first)
        let mut order: Vec<usize> = (0..self.players.len()).filter(|&k| self.players[k].h >= 0).collect();
        order.sort_by(|a, b| self.players[*b].born.cmp(&self.players[*a].born));
        let mut fired: Vec<(u32, f64, f64)> = vec![];
        for mi in 0..self.pz.mines.len() {
            let m = self.pz.mines[mi].clone();
            let mut go = t >= m.die;
            if !go && t >= m.arm {
                go = order.iter().any(|&k| {
                    let p = &self.players[k];
                    // (only balls on its layer: layers.rs)
                    if !self.sim.body(p.h).active || self.airborne(k) || p.team == 0 || p.team == m.team || p.pw.fl.floor != m.l {
                        return false;
                    }
                    let b = self.sim.body(p.h);
                    (b.px - m.x) * (b.px - m.x) + (b.py - m.y) * (b.py - m.y) < MINE_TRIGGER * MINE_TRIGGER
                });
            }
            if !go {
                continue;
            }
            fired.push((m.n, m.x, m.y));
            let (br, bi) = (self.phys.bomb_radius, self.phys.bomb_impulse);
            for &k in &order {
                let h = self.players[k].h;
                if !self.sim.body(h).active || self.airborne(k) || self.players[k].frozen > 0 || self.players[k].pw.fl.floor != m.l {
                    continue;
                }
                let (qx, qy, vx, vy) = { let b = self.sim.body(h); (b.px, b.py, b.vx, b.vy) };
                let (dx, dy) = (qx - m.x, qy - m.y);
                let d = js_hypot(dx, dy);
                if d > br {
                    continue;
                }
                let kk = bi * (1.0 - d / br);
                self.sim.set_velocity(h, vx + (if d > 1e-4 { dx / d } else { 0.0 }) * kk, vy + (if d > 1e-4 { dy / d } else { -1.0 }) * kk);
                // (a big blast snaps a Grapple rope, abilities.rs)
                self.ab_knock(k, kk);
            }
        }
        if fired.is_empty() {
            return;
        }
        for &(_, x, y) in &fired {
            self.events.push(Event::MineBomb { x, y });
        }
        self.pz.mines.retain(|m| !fired.iter().any(|f| f.0 == m.n));
    }
    /// mines_json written straight as text under "mines" (statemsg.rs state_write)
    pub(crate) fn mines_w(&self, s: &mut super::statemsg::Obj) {
        use super::statemsg::{Jn, Obj};
        if self.pz.mines.is_empty() {
            return;
        }
        super::statemsg::arr(s.key("mines"), &self.pz.mines, |o, m| {
            let mut o = Obj::open(o);
            o.set("n", &m.n);
            o.set("team", &m.team);
            o.set("x", &Jn(m.x));
            o.set("y", &Jn(m.y));
            o.set("arm", &m.arm);
            o.set("die", &m.die);
            if m.l != 0 {
                o.set("l", &m.l);
            }
            o.close();
        });
    }
    /// the state's `mines`
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn mines_json(&self) -> Option<serde_json::Value> {
        let jn = super::statemsg::jn;
        (!self.pz.mines.is_empty()).then(|| serde_json::Value::Array(self.pz.mines.iter().map(|m| { let mut o = serde_json::json!({ "n": m.n, "team": m.team, "x": jn(m.x), "y": jn(m.y), "arm": m.arm, "die": m.die }); if m.l != 0 { o["l"] = serde_json::json!(m.l); } o }).collect()))
    }

    /// physics.ts aim: the keys' way, else the way the ball rolls; None when neither says
    fn aim_of(&self, i: usize, keys: u32) -> Option<(f64, f64)> {
        let b = self.sim.body(self.players[i].h);
        let mut ux = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
        let mut uy = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
        if ux == 0.0 && uy == 0.0 {
            ux = b.vx;
            uy = b.vy;
        }
        let l = js_hypot(ux, uy);
        if l < 0.2 { None } else { Some((ux / l, uy / l)) }
    }
    /// physics.ts clearAt: walls, corners, one-way walls and bumper posts block; a carrier's any gate tile
    fn clear_at(&self, x: f64, y: f64, r: f64, carrier: bool, l: u8) -> bool {
        let grid = self.grid_on(l);
        !each_under(x, y, r, |cx, cy| {
            let c = char_at(grid, cx, cy);
            // (a shut timed door at the world's tick: doors.rs)
            crate::mapgrid::is_solid(c) || diag(c) || one_way(c) || c == 'O' || Room::door_shut_at(c, self.doors.tick) || (carrier && matches!(c, 'g' | 'k' | 'h' | 'j'))
        })
    }
    /// physics.ts reachOf: the tiles a ball can roll to, a flood from the flags, spawns, eggs and rally balls through
    /// anything but wall and empty space, and on through portals
    /// (layer l's view: its grid and byCell, seeded from every layer's features as the view shares the whole list,
    /// layers.rs)
    fn reach(&self, l: u8) -> Vec<bool> {
        let (w, h) = (self.w as i64, self.h as i64);
        let mut seen = vec![false; (w * h) as usize];
        let mut q: Vec<i64> = vec![];
        let grid = self.grid_on(l);
        let by_cell = self.cells_on(l);
        let mut push = |x: i64, y: i64, seen: &mut Vec<bool>, q: &mut Vec<i64>| {
            if x < 0 || y < 0 || x >= w || y >= h {
                return;
            }
            let k = y * w + x;
            let c = grid[y as usize][x as usize];
            if seen[k as usize] || crate::mapgrid::is_solid(c) || c == ' ' {
                return;
            }
            seen[k as usize] = true;
            q.push(k);
        };
        for f in &self.feats {
            if matches!(f.kind, FeatKind::Flag | FeatKind::Spawn | FeatKind::Egg | FeatKind::Rally) {
                push(f.x as i64, f.y as i64, &mut seen, &mut q);
            }
        }
        while let Some(k) = q.pop() {
            let (x, y) = (k % w, k / w);
            push(x + 1, y, &mut seen, &mut q);
            push(x - 1, y, &mut seen, &mut q);
            push(x, y + 1, &mut seen, &mut q);
            push(x, y - 1, &mut seen, &mut q);
            if let Some(list) = by_cell.get(k as usize) {
                for &fi in list {
                    let f = &self.feats[fi];
                    if f.kind != FeatKind::Portal {
                        continue;
                    }
                    if let Some(to) = f.to {
                        push(to.0 as i64, to.1 as i64, &mut seen, &mut q);
                    }
                    for e in &f.exits {
                        push(e.to.0 as i64, e.to.1 as i64, &mut seen, &mut q);
                    }
                }
            }
        }
        seen
    }
    /// physics.ts blinkClear: in the map, clear (clearAt), on a tile a ball can reach, and on no spike, black hole or
    /// empty space
    #[allow(clippy::too_many_arguments)]
    fn blink_clear(&self, reach: &[bool], x: f64, y: f64, r: f64, carrier: bool, l: u8) -> bool {
        if x - r < 0.0 || y - r < 0.0 || x + r > self.w as f64 || y + r > self.h as f64 {
            return false;
        }
        if !self.clear_at(x, y, r, carrier, l) {
            return false;
        }
        // (nor in a free magnet block, or on a free bumper: freeobjs.rs)
        if !self.fo.blink_clear(x, y, r) {
            return false;
        }
        if !reach.get((y.floor() as i64 * self.w as i64 + x.floor() as i64) as usize).copied().unwrap_or(false) {
            return false;
        }
        let grid = self.grid_on(l);
        // (and no shut button wall under it: one whose tile is there, on any layer, as physics.ts reads ex.bwalls)
        !each_under(x, y, r, |cx, cy| match char_at(grid, cx, cy) {
            '*' | 'G' | ' ' => true,
            'd' | 'D' => self.bwalls.iter().any(|w| self.sim.bodies[w.h as usize].active && self.feats[w.fi].x as i64 == cx && self.feats[w.fi].y as i64 == cy),
            _ => false,
        })
    }
    /// physics.ts blink: up to blinkDist along the aim, straight through walls, to the farthest spot on that line where
    /// the ball fits (a carrier never past a gate); you keep your speed; a charge spent and the rest started. Nowhere:
    /// you stay and keep the charge.
    pub(crate) fn blink(&mut self, i: usize, keys: u32) {
        let Some((ux, uy)) = self.aim_of(i, keys) else { return };
        let h = self.players[i].h;
        let (x0, y0, ang) = { let b = self.sim.body(h); (b.px, b.py, b.angle) };
        let r = self.radius_of(i);
        // (the page's predictor: BallPower.carrier, the last snapshot's flag, predict.rs)
        let carrier = match &self.pred {
            Some(pr) => pr.carrier.contains(&self.players[i].id),
            None => self.players[i].carrying >= 0,
        };
        // (the walls of the ball's own layer: layers.rs)
        let l = self.floor_of(i);
        const STEP: f64 = 0.05;
        let n = (BLINK_DIST / STEP).round() as i64;
        let mut far = n;
        if carrier {
            for k in 1..=n {
                let (x, y) = (x0 + ux * k as f64 * STEP, y0 + uy * k as f64 * STEP);
                if each_under(x, y, r, |cx, cy| matches!(char_at(self.grid_on(l), cx, cy), 'g' | 'k' | 'h' | 'j' | 'U' | 'I' | 'J' | 'K')) {
                    far = k - 1;
                    break;
                }
            }
        }
        let reach = self.reach(l);
        let mut to = None;
        for k in (1..=far).rev() {
            let (x, y) = (x0 + ux * k as f64 * STEP, y0 + uy * k as f64 * STEP);
            if self.blink_clear(&reach, x, y, r, carrier, l) {
                to = Some((x, y));
                break;
            }
        }
        let Some((x1, y1)) = to else { return };
        self.sim.set_transform(h, x1, y1, ang);
        let id = self.players[i].id;
        self.pz.blinks.push(Blinked { id, x0, y0, x1, y1 });
        self.players[i].pw.blink -= 1;
        self.players[i].dash_cd = BLINK_COOLDOWN;
    }
    /// the room's 'blink' events after the step (blinksDone): everyone sees the warp
    pub(crate) fn blinks_done(&mut self) {
        let r2 = |v: f64| super::js_round(v * 100.0) / 100.0;
        for b in std::mem::take(&mut self.pz.blinks) {
            self.events.push(Event::Blink { id: b.id, x0: r2(b.x0), y0: r2(b.y0), x1: r2(b.x1), y1: r2(b.y1) });
        }
    }

    /// Room.canSee: an enemy's Cloak hides it unless the viewer is close (cloak.rs)
    pub(crate) fn can_see(&self, viewer: usize, o: usize) -> bool {
        let (v, p) = (&self.players[viewer], &self.players[o]);
        if p.pu[super::powers::PU_INVIS] <= self.tick || v.team == p.team || v.team == 0 {
            return true;
        }
        p.pw.seen_by.contains(&v.id)
    }
    /// shared/swap.ts lineClear: a straight line no wall or wall corner crosses
    fn line_clear(&self, x0: f64, y0: f64, x1: f64, y1: f64, l: u8) -> bool {
        // (layer l's walls: layers.rs)
        let grid = self.grid_on(l);
        let d = js_hypot(x1 - x0, y1 - y0);
        let n = 1f64.max((d / 0.1).ceil()) as i64;
        let mut last = i64::MIN;
        for k in 1..n {
            let x = x0 + ((x1 - x0) * k as f64) / n as f64;
            let y = y0 + ((y1 - y0) * k as f64) / n as f64;
            let (cx, cy) = (x.floor() as i64, y.floor() as i64);
            let cell = cy * self.w as i64 + cx;
            if cell == last {
                continue;
            }
            last = cell;
            let c = char_at(grid, cx, cy);
            // (and a shut timed door at the room's tick: doors.rs)
            if crate::mapgrid::is_solid(c) || diag(c) || Room::door_shut_at(c, self.tick) {
                return false;
            }
        }
        true
    }
    /// Room.spawnClear with end zones allowed and no ball check: walls, corners and one-way walls under it; no spike,
    /// gate or bumper post beside it
    fn swap_clear(&self, x: f64, y: f64, r: f64, l: u8) -> bool {
        // (layer l's tiles: layers.rs)
        let (grid, by_cell) = (self.grid_on(l), self.cells_on(l));
        for ty in (y - r - 0.1).floor() as i64..=(y + r + 0.1).floor() as i64 {
            for tx in (x - r - 0.1).floor() as i64..=(x + r + 0.1).floor() as i64 {
                if ty < 0 || tx < 0 || ty as usize >= grid.len() || tx as usize >= grid[ty as usize].len() {
                    return false;
                }
                let c = grid[ty as usize][tx as usize];
                if crate::mapgrid::is_solid(c) || diag(c) || one_way(c) {
                    return false;
                }
            }
        }
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        for ty in fy - 1..=fy + 1 {
            for tx in fx - 1..=fx + 1 {
                let idx = ty * self.w as i64 + tx;
                if idx < 0 || idx as usize >= by_cell.len() {
                    continue;
                }
                for &fi in &by_cell[idx as usize] {
                    let f = &self.feats[fi];
                    if f.kind == FeatKind::Spike && spike_touch(x, y, r + 0.35, f.cx, f.cy, self.phys.spike_outer) {
                        return false;
                    }
                    // (and button walls and timed doors, open or shut, as spawnClear's: bwalls.rs, doors.rs)
                    if matches!(f.kind, FeatKind::Gate | FeatKind::Bwall | FeatKind::Door) && gate_touch(x, y, r + 0.2, f.x, f.y, None, self.phys.gate_inset) {
                        return false;
                    }
                    if f.kind == FeatKind::Bumper && (x - f.cx) * (x - f.cx) + (y - f.cy) * (y - f.cy) < (r + self.bumpers.radius + 0.3) * (r + self.bumpers.radius + 0.3) {
                        return false;
                    }
                    // (nor near a white or black hole: holes.rs)
                    if self.hole_block(fi, x, y) {
                        return false;
                    }
                }
            }
        }
        true
    }
    /// Room.swapSpot: there, or the nearest spot a little way off that's safe for this ball's size
    pub(crate) fn swap_spot(&self, i: usize, x: f64, y: f64) -> Option<(f64, f64)> {
        let r = self.radius_of(i);
        // (a swap is only between balls on one layer: the spot is on it, layers.rs)
        let l = self.floor_of(i);
        if self.swap_clear(x, y, r, l) {
            return Some((x, y));
        }
        for rr in [0.15, 0.3, 0.5] {
            for k in 0..8 {
                let a = (k as f64 / 8.0) * std::f64::consts::PI * 2.0;
                let (sx, sy) = (x + crate::jsmath::cos(a) * rr, y + crate::jsmath::sin(a) * rr);
                if self.swap_clear(sx, sy, r, l) {
                    return Some((sx, sy));
                }
            }
        }
        None
    }
    pub(crate) fn try_swap(&mut self, i: usize) {
        let t = self.tick;
        let (qx, qy) = { let b = self.sim.body(self.players[i].h); (b.px, b.py) };
        let team = self.players[i].team;
        let mut near: Vec<(usize, f64)> = (0..self.players.len()).filter(|&k| {
            let o = &self.players[k];
            k != i && o.alive && o.h >= 0 && o.team != 0 && o.team != team && !self.flying(k) && o.frozen == 0 && self.balls_meet(i, k) && self.can_see(i, k)
        }).map(|k| { let b = self.sim.body(self.players[k].h); (k, (b.px - qx) * (b.px - qx) + (b.py - qy) * (b.py - qy)) }).filter(|x| x.1 <= SWAP_RANGE * SWAP_RANGE).collect();
        near.sort_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
        let id = self.players[i].id;
        for (k, _) in near {
            let (ox, oy) = { let b = self.sim.body(self.players[k].h); (b.px, b.py) };
            if !self.line_clear(qx, qy, ox, oy, self.floor_of(i)) {
                continue;
            }
            let (Some(mine), Some(theirs)) = (self.swap_spot(i, ox, oy), self.swap_spot(k, qx, qy)) else { continue };
            let (hp, ho) = (self.players[i].h, self.players[k].h);
            self.sim.set_transform(hp, mine.0, mine.1, 0.0);
            self.sim.set_transform(ho, theirs.0, theirs.1, 0.0);
            for (b, at) in [(i, mine), (k, theirs)] {
                let p = &mut self.players[b];
                p.ppx = at.0;
                p.ppy = at.1;
                p.swap_safe = t + SWAP_SAFE;
                p.pw.portal_ready = p.pw.portal_ready.max(t + 30);
            }
            self.players[i].pu[PU_SWAP] = 0;
            let to = self.players[k].id;
            self.events.push(Event::Swapped { id, to, ax: mine.0, ay: mine.1, bx: theirs.0, by: theirs.1 });
            self.events.push(Event::PuEnd { id, kind: PU_SWAP });
            return;
        }
        self.events.push(Event::SwapMiss { id });
    }
    /// powerTick for Blink: no charges left, it ends; none held, no charges
    pub(crate) fn blink_tick(&mut self, i: usize) {
        let t = self.tick;
        if self.players[i].pu[PU_BLINK] > t && self.players[i].pw.blink == 0 {
            self.players[i].pu[PU_BLINK] = 0;
            let id = self.players[i].id;
            self.events.push(Event::PuEnd { id, kind: PU_BLINK });
        } else if self.players[i].pu[PU_BLINK] <= t {
            self.players[i].pw.blink = 0;
        }
    }
}
