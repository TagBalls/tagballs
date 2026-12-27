//! bot.ts's module helpers that several of its parts call (W1; W2 to W4: use these rather than a copy): solidAt,
//! ballFits, throwHitsSpike, spikesOn/spikesNear/holeReach/featuresOf, lineClear, hazardOnLine, gateBlocks,
//! bounceStep, lineVel/lineFits (padline), nearest/nearestPlayer, and the Bot's own through, throughLine, jukeDir,
//! nfDepthCost, wayField, portalUseless. One floor, top-down: layerView(map, fl) is the map itself and every feature is
//! on layer 0 (the multi-layer branches never run on a map the Rust brain plays).
#![allow(clippy::too_many_arguments)]

use super::bot::{Bot, Ctx, Target};
use super::consts::{Phys, PHYS, TEAM_BLUE, TEAM_RED};
use super::flags::BOT_FLAGS;
use super::jsnum::{self, hypot};
use super::map::{field_at, is_diag_char, is_solid_char, Clearance, Field};
use super::view::{FeatType, Feature, ParsedMap};
use super::world::Room;

/// bot.ts:189 hyp2: the length of (a, b) as sqrt(a*a + b*b), not Math.hypot
#[inline]
pub fn hyp2(a: f64, b: f64) -> f64 {
    (a * a + b * b).sqrt()
}

/// powerup indexes (constants.ts POWERUPS order) for `p.pu[..]`
pub mod pu {
    pub const GRIP: usize = 0;
    pub const BLAST: usize = 1;
    pub const HUNTER: usize = 2;
    pub const FREEZE: usize = 3;
    pub const INVIS: usize = 4;
    pub const SHRINK: usize = 5;
    pub const GROW: usize = 6;
    pub const LIGHT: usize = 7;
    pub const DASH: usize = 8;
    pub const MAGNET: usize = 9;
    pub const REPEL: usize = 10;
    pub const BOUNCY: usize = 11;
    pub const BRAKE: usize = 12;
    pub const OIL: usize = 13;
    pub const MINE: usize = 14;
    pub const BLINK: usize = 15;
    pub const SWAP: usize = 16;
    pub const GRAPPLE: usize = 17;
    pub const SHOCK: usize = 18;
    pub const SITTER: usize = 19;
}

/// bot.ts:6181 solidAt: a wall, a diagonal or off the map (m.grid[floor y]?.[floor x] undefined)
pub fn solid_at(m: &ParsedMap, x: f64, y: f64) -> bool {
    let (fx, fy) = (x.floor(), y.floor());
    if !(fy >= 0.0 && fy < m.grid.len() as f64) {
        return true;
    }
    let row = &m.grid[fy as usize];
    if !(fx >= 0.0 && fx < row.len() as f64) {
        return true;
    }
    let c = row[fx as usize];
    is_solid_char(c) || is_diag_char(c)
}

/// bot.ts:6220 gateBlocks: a gate in state s stops a ball of `team`
#[inline]
pub fn gate_blocks(s: i32, team: u8) -> bool {
    s == 1 || (s == 2 && team as i64 != TEAM_RED) || (s == 3 && team as i64 != TEAM_BLUE)
}

/// bot.ts:6223 ballFits: a ball rolling straight from a to b clears every wall (sampled along the line and at its sides)
pub fn ball_fits(m: &ParsedMap, ax: f64, ay: f64, bx: f64, by: f64) -> bool {
    let d = hypot(bx - ax, by - ay);
    if d < 1e-3 {
        return true;
    }
    let n = (d / 0.25).ceil();
    let r = PHYS.ball_radius * 0.95;
    let (nx, ny) = ((-(by - ay) / d) * r, ((bx - ax) / d) * r);
    let mut i = 1.0;
    while i <= n {
        let (x, y) = (ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
        if solid_at(m, x + nx, y + ny) || solid_at(m, x - nx, y - ny) {
            return false;
        }
        i += 1.0;
    }
    true
}

/// bot.ts:6251 spikesOn: a layer's spikes (one floor: the grid's whole list, feature indexes in map order; a stacked
/// grid: the spikes on layer fl, in the grid's order)
pub fn spikes_on<'a>(m: &ParsedMap, g: &'a super::map::Grid, fl: i64) -> std::borrow::Cow<'a, [usize]> {
    if g.s == 0 {
        return std::borrow::Cow::Borrowed(&g.spikes[..]);
    }
    std::borrow::Cow::Owned(g.spikes.iter().copied().filter(|&s| m.features[s].layer.unwrap_or(0) as i64 == fl).collect())
}

const SPIKE_BLOCK: f64 = 4.0;
/// bot.ts:6262 spikesNear: of a spike list, those in the 4-tile blocks within r of (x, y), in the list's order (every
/// spike within r and some a little further; a list of 64 or fewer, or a point not finite, whole)
pub fn spikes_near(m: &ParsedMap, list: &[usize], x: f64, y: f64, r: f64, out: &mut Vec<usize>) {
    out.clear();
    if list.len() <= 64 || !x.is_finite() || !y.is_finite() {
        out.extend_from_slice(list);
        return;
    }
    let (x0, x1) = (((x - r) / SPIKE_BLOCK).floor(), ((x + r) / SPIKE_BLOCK).floor());
    let (y0, y1) = (((y - r) / SPIKE_BLOCK).floor(), ((y + r) / SPIKE_BLOCK).floor());
    for &i in list {
        let f = &m.features[i];
        let (bx, by) = ((f.cx / SPIKE_BLOCK).floor(), (f.cy / SPIKE_BLOCK).floor());
        if bx >= x0 && bx <= x1 && by >= y0 && by <= y1 {
            out.push(i);
        }
    }
}

/// bot.ts:6285 holeReach: how far a spike list's pull or push reaches (3.2 tiles, or a black hole's reach when more)
pub fn hole_reach(m: &ParsedMap, list: &[usize], hole_radius: f64) -> f64 {
    let (mut r, mut room) = (0.0f64, false);
    for &i in list {
        let s = &m.features[i];
        if s.hole {
            match s.hole_r {
                None => room = true,
                Some(h) => r = jsnum::max(r, h),
            }
        }
    }
    jsnum::max(jsnum::max(3.2, r), if room { hole_radius } else { 0.0 }) + 0.01
}

/// bot.ts:6296 featuresOf: a map's features of these types, in map order
pub fn features_of<'a>(m: &'a ParsedMap, types: &'a [FeatType]) -> impl Iterator<Item = &'a Feature> + 'a {
    m.features.iter().filter(move |f| types.contains(&f.kind))
}

/// bot.ts:6309 lineClear: the straight way from a to b is clear for a ball of `team` (no spike, closed gate, bomb or
/// pad close to it; walls are ballFits' job). `skip`: spikes left to the caller (spikegap, off)
pub fn line_clear(room: &Room, team: u8, ax: f64, ay: f64, bx: f64, by: f64, m: &ParsedMap, skip: Option<&[usize]>) -> bool {
    let d = hypot(bx - ax, by - ay);
    let n = jsnum::max(1.0, (d / 0.35).ceil());
    let mut i = 1.0;
    while i <= n {
        let (x, y) = (ax + ((bx - ax) * i) / n, ay + ((by - ay) * i) / n);
        let (fx, fy) = (x.floor() as i64, y.floor() as i64);
        for cy in (fy - 1)..=(fy + 1) {
            for cx in (fx - 1)..=(fx + 1) {
                if cx < 0 || cy < 0 || cx >= m.w as i64 || cy >= m.h as i64 {
                    continue;
                }
                for &fi in &m.by_cell[(cy * m.w as i64 + cx) as usize] {
                    let f = &m.features[fi];
                    let r = match f.kind {
                        FeatType::Spike => {
                            if skip.is_some_and(|s| s.contains(&fi)) {
                                0.0
                            } else {
                                PHYS.ball_radius + PHYS.spike_outer + 0.3
                            }
                        }
                        FeatType::Bomb => 1.15,
                        FeatType::Boost => 0.95,
                        FeatType::Gate if gate_blocks(room.feat[fi].s, team) => 1.1,
                        _ => 0.0,
                    };
                    if r != 0.0 && hypot(f.cx - x, f.cy - y) < r {
                        return false;
                    }
                }
            }
        }
        i += 1.0;
    }
    true
}

/// bot.ts:6237 throwHitsSpike: a ball thrown from (x, y) along (ux, uy) hits a spike in the 10 tiles before the first
/// wall (`spikes`: the layer's spike list)
pub fn throw_hits_spike(m: &ParsedMap, spikes: &[usize], x: f64, y: f64, ux: f64, uy: f64) -> bool {
    let mut near = Vec::new();
    let mut s = 0.3;
    while s <= 10.0 {
        let (px, py) = (x + ux * s, y + uy * s);
        if solid_at(m, px + ux * PHYS.ball_radius, py + uy * PHYS.ball_radius) {
            return false;
        }
        spikes_near(m, spikes, px, py, 1.2, &mut near);
        for &i in &near {
            let sp = &m.features[i];
            if (sp.cx - px).abs() < 1.2 && (sp.cy - py).abs() < 1.2 && hypot(sp.cx - px, sp.cy - py) < PHYS.ball_radius + PHYS.spike_outer + 0.2 {
                return true;
            }
        }
        s += 0.3;
    }
    false
}

/// bot.ts:6708 hazardOnLine: a ball of `team` sliding from (x, y) by (dx, dy) hits a spike or a gate closed to it
/// before a wall
pub fn hazard_on_line(room: &Room, x: f64, y: f64, dx: f64, dy: f64, team: u8) -> bool {
    let m = &room.map;
    let n = jsnum::max(1.0, (hypot(dx, dy) / 0.3).ceil());
    let mut i = 1.0;
    while i <= n {
        let (px, py) = (x + (dx * i) / n, y + (dy * i) / n);
        if solid_at(m, px, py) {
            return false;
        }
        let (fx, fy) = (px.floor() as i64, py.floor() as i64);
        for cy in (fy - 1)..=(fy + 1) {
            for cx in (fx - 1)..=(fx + 1) {
                if cx < 0 || cy < 0 || cx >= m.w as i64 || cy >= m.h as i64 {
                    continue;
                }
                for &fi in &m.by_cell[(cy * m.w as i64 + cx) as usize] {
                    let f = &m.features[fi];
                    if f.kind == FeatType::Spike && hypot(f.cx - px, f.cy - py) < PHYS.ball_radius + PHYS.spike_outer {
                        return true;
                    }
                    if f.kind == FeatType::Gate && gate_blocks(room.feat[fi].s, team) && (f.cx - px).abs() < 0.95 && (f.cy - py).abs() < 0.95 {
                        return true;
                    }
                }
            }
        }
        i += 1.0;
    }
    false
}

/// contraptions.ts METAL_REST, METAL_FRICTION
const METAL_REST: f64 = 0.03;
const METAL_FRICTION: f64 = 0.3;
/// bot.ts:6188 bounceStep's answer
#[derive(Clone, Copy, Debug, Default)]
pub struct Bounce {
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub loss: f64,
    pub held: bool,
}
/// bot.ts:6189 bounceStep: a ball rolling (vx, vy) from (x, y) for dt seconds in steps of at most step_len tiles,
/// bouncing off walls as the physics does (TS default step_len 0.2)
pub fn bounce_step(c: &Clearance, p: &Phys, mut x: f64, mut y: f64, mut vx: f64, mut vy: f64, dt: f64, step_len: f64) -> Bounce {
    let mut o = Bounce::default();
    let n = jsnum::max(1.0, ((hypot(vx, vy) * dt) / step_len).ceil());
    let h = dt / n;
    let r = PHYS.ball_radius;
    let mut i = 0.0;
    while i < n {
        i += 1.0;
        x += vx * h;
        y += vy * h;
        let room = c.at(x, y) - r;
        if room >= 0.0 {
            continue;
        }
        let (mut gx, mut gy) = (c.at(x + 0.05, y) - c.at(x - 0.05, y), c.at(x, y + 0.05) - c.at(x, y - 0.05));
        let gl = hypot(gx, gy);
        if gl < 1e-6 {
            continue;
        }
        gx /= gl;
        gy /= gl;
        x -= gx * room;
        y -= gy * room;
        let vn = -(vx * gx + vy * gy);
        if vn <= 0.0 {
            continue;
        }
        let mt = c.mat(x - gx * (r + 0.1), y - gy * (r + 0.1));
        if mt == 3 || mt == 4 {
            o.held = true;
            vx = 0.0;
            vy = 0.0;
            break;
        }
        let e = match mt {
            1 => p.rubber_restitution,
            2 => p.cushion_restitution,
            6 => METAL_REST,
            _ => p.wall_restitution,
        };
        vx += (1.0 + e) * vn * gx;
        vy += (1.0 + e) * vn * gy;
        let mu = match mt {
            1 => 0.1,
            2 => p.cushion_friction,
            6 => METAL_FRICTION,
            _ => p.wall_friction,
        };
        let (tx, ty) = (vx - (vx * gx + vy * gy) * gx, vy - (vx * gx + vy * gy) * gy);
        let tl = hypot(tx, ty);
        if tl > 1e-6 {
            let k = jsnum::min(mu * (1.0 + e) * vn, tl / 3.0) / tl;
            vx -= tx * k;
            vy -= ty * k;
        }
        o.loss += (1.0 - e * e) * vn * vn;
    }
    o.x = x;
    o.y = y;
    o.vx = vx;
    o.vy = vy;
    o
}

/// bot.ts:6160 LINE_K, PADLINE
const LINE_K: f64 = 4.0;
pub const PADLINE_ROOM: f64 = 1.5;
/// bot.ts:6162 lineVel: the velocity that puts us on a pad's line (rx, ry from its middle) with no sideways speed left
pub fn line_vel(rx: f64, ry: f64, vx: f64, vy: f64, ux: f64, uy: f64, max: f64) -> (f64, f64) {
    let (off, va) = (rx * -uy + ry * ux, vx * ux + vy * uy);
    let want = jsnum::max(-2.5, jsnum::min(2.5, -off * LINE_K));
    let a = jsnum::max(va + 1.5, max);
    (ux * a - uy * want, uy * a + ux * want)
}
/// bot.ts:6170 lineFits: can the sideways error (off tiles, vo tiles/s across) be steered out within dist tiles at va
pub fn line_fits(off: f64, vo: f64, dist: f64, va: f64, accel: f64, max: f64) -> bool {
    let t = jsnum::min(1.5, dist / jsnum::max(1.0, va));
    let dt = 2.0 / 60.0;
    let n = (t / dt).ceil();
    let (mut x, mut v) = (off, vo);
    let mut i = 0.0;
    while i < n {
        let want = jsnum::max(-2.5, jsnum::min(2.5, -x * LINE_K));
        let e = want - v;
        if e.abs() > 0.12 && v * jsnum::sign(e) < max {
            v += jsnum::sign(e) * jsnum::min(e.abs(), accel * dt);
        }
        x += v * dt;
        i += 1.0;
    }
    x.abs() < 0.15 && v.abs() < 0.4
}

/// bot.ts:6085 nearest: of these features, the nearest to p (the first of equals)
pub fn nearest<'a>(list: impl IntoIterator<Item = &'a Feature>, px: f64, py: f64) -> Option<&'a Feature> {
    let (mut best, mut bd) = (None, f64::INFINITY);
    for f in list {
        let d = jsnum::pow2(f.cx - px) + jsnum::pow2(f.cy - py);
        if d < bd {
            bd = d;
            best = Some(f);
        }
    }
    best
}
/// bot.ts:6093 nearestPlayer: of these players (indexes, each with a body), the nearest to p
pub fn nearest_player(room: &Room, list: &[usize], px: f64, py: f64) -> Option<usize> {
    let (mut best, mut bd) = (None, f64::INFINITY);
    for &i in list {
        let b = room.players[i].body.as_ref().expect("nearestPlayer: a body");
        let d = jsnum::pow2(b.x - px) + jsnum::pow2(b.y - py);
        if d < bd {
            bd = d;
            best = Some(i);
        }
    }
    best
}

/// shared/teamPortalsLive.ts portalTakes
#[inline]
pub fn portal_takes(f: &Feature, team: u8) -> bool {
    f.team == 0 || f.team == team
}

/// shared/map.ts goalZoneTeam: the end zone a team scores in on neutral flag (the map's own word, else the other side's)
pub fn goal_zone_team(m: &ParsedMap, team: u8) -> u8 {
    if m.def["scoreIn"].as_str() == Some("own") {
        team
    } else {
        super::bot_think::other_team(team)
    }
}

/// bot.ts:6765 wayOnFrom (portalway): the way on foot from beside cell (x, y), its best open neighbour on the field
pub fn way_on_from(m: &ParsedMap, f: &[f32], x: i64, y: i64) -> f64 {
    let mut best = f64::INFINITY;
    for dy in -1..=1i64 {
        for dx in -1..=1i64 {
            if dx == 0 && dy == 0 {
                continue;
            }
            let (nx, ny) = (x + dx, y + dy);
            if nx < 0 || ny < 0 || nx >= m.w as i64 || ny >= m.h as i64 {
                continue;
            }
            let v = jsnum::at32(f, ny * m.w as i64 + nx) + if dx != 0 && dy != 0 { 1.414 } else { 1.0 };
            if v < best {
                best = v;
            }
        }
    }
    best
}

/// bot.ts nfDepth: the bot's kept cost of going deeper into the half where they score (nfDepthCost)
#[derive(Clone, Debug)]
pub struct NfDepth {
    pub team: u8,
    pub gz: Field,
    pub d: f64,
}
impl NfDepth {
    /// the cost at (x, y) on layer l (bot.ts st.f)
    pub fn at(&self, m: &ParsedMap, x: f64, y: f64, l: i64) -> f64 {
        let q = jsnum::max(0.0, self.d - field_at(m, Some(&self.gz[..]), x, y, 1e9, 1e9, l));
        NF_BACK_K * (q + (q * q) / (2.0 * self.d))
    }
}
/// bot.ts:214 NF_BACK.k
pub const NF_BACK_K: f64 = 1.0;

impl Bot {
    /// bot.ts:3594 through: roll through a pad or bomb at c heading (ux, uy): onto the line a little behind it, then
    /// straight on through (direct)
    pub fn through(cx: &mut Ctx, pos: (f64, f64), vel: (f64, f64), c: (f64, f64), ux: f64, uy: f64) -> Target {
        let (rx, ry) = (pos.0 - c.0, pos.1 - c.1);
        let (along, off) = (rx * ux + ry * uy, (rx * uy - ry * ux).abs());
        let sp = hypot(vel.0, vel.1);
        let lined = sp < 1.5 || (vel.0 * ux + vel.1 * uy) / sp > 0.85;
        let uid = cx.books.uid();
        if along < -0.2 && along > -4.5 && off < 0.5 && lined {
            return Target { x: c.0 + ux * 2.5, y: c.1 + uy * 2.5, direct: true, uid, ..Target::default() };
        }
        if along > -1.4 && hypot(rx, ry) < 2.2 {
            let side = if rx * uy - ry * ux >= 0.0 { 1.0 } else { -1.0 };
            return Target { x: c.0 - ux * 1.2 + uy * side * 1.9, y: c.1 - uy * 1.2 - ux * side * 1.9, direct: true, uid, ..Target::default() };
        }
        Target { x: c.0 - ux * 2.2, y: c.1 - uy * 2.2, slow: hypot(rx + ux * 2.2, ry + uy * 2.2) < 2.5, uid, ..Target::default() }
    }
    /// bot.ts:3612 throughLine (padline): as through, but the straight run in starts wherever the sideways error can
    /// still be steered out; `lined`: on that run
    pub fn through_line(cx: &mut Ctx, pos: (f64, f64), vel: (f64, f64), c: (f64, f64), ux: f64, uy: f64) -> Target {
        let (rx, ry) = (pos.0 - c.0, pos.1 - c.1);
        let (along, off) = (rx * ux + ry * uy, rx * -uy + ry * ux);
        let (va, vo) = (vel.0 * ux + vel.1 * uy, vel.0 * -uy + vel.1 * ux);
        if along < -0.3 && along > -8.0 && off.abs() < 3.0 && va > -1.0 {
            let p = &cx.room.phys;
            if line_fits(off, vo, -along, jsnum::max(va, 3.0), p.accel, p.max_speed) || -along > 1.5 + PADLINE_ROOM * off.abs() {
                return Target { x: c.0 + ux * 2.5, y: c.1 + uy * 2.5, direct: true, lined: true, uid: cx.books.uid(), ..Target::default() };
            }
        }
        Bot::through(cx, pos, vel, c, ux, uy)
    }

    /// bot.ts:2445 wayField (portalway): the field to where a carrier of ours goes, our stand or the zone we score in
    pub fn way_field(cx: &mut Ctx, me: usize) -> Option<Field> {
        let room = cx.room;
        let m = &room.map;
        let team = room.players[me].team;
        // (none on multi-layer maps)
        if cx.data.grid(m).s != 0 {
            return None;
        }
        if m.def["mode"].as_str() == Some("nf") {
            return cx.data.field_to_zone(m, goal_zone_team(m, team));
        }
        let h = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == team)?;
        cx.data.field_to(m, h.cx, h.cy, Some(h.layer.unwrap_or(0)))
    }
    /// bot.ts:2438 portalUseless (portalway): a portal ours whose trip lands further from where we go than walking on
    /// from its mouth; None: no verdict (several exits)
    pub fn portal_useless(m: &ParsedMap, way: &[f32], f: &Feature, fl: i64) -> Option<bool> {
        let (to, tl) = if !f.exits.is_empty() {
            if f.exits.len() == 1 {
                (f.exits[0].to, f.exits[0].to_layer)
            } else {
                return None;
            }
        } else {
            (f.to?, f.to_layer)
        };
        if tl.unwrap_or(0) as i64 != fl {
            return None;
        }
        // (a free portal lands at its pair's exact point, f.toAt, when it has no list of trips: B1b)
        let (lx, ly) = match f.to_at {
            Some(p) if f.exits.is_empty() => p,
            _ => (to.0 as f64 + 0.5, to.1 as f64 + 0.5),
        };
        Some(!(field_at(m, Some(way), lx, ly, lx, ly, fl) + 2.0 < way_on_from(m, way, f.x as i64, f.y as i64)))
    }

    /// bot.ts:5368 nfDepthCost (nfback): what a juke's way pays per tile deeper into the half where they score; None
    /// off neutral flag, not carrying, or below Elite
    pub fn nf_depth_cost(&mut self, cx: &mut Ctx, me: usize) -> Option<NfDepth> {
        let room = cx.room;
        let m = &room.map;
        let p = &room.players[me];
        if !BOT_FLAGS.nfback || m.def["mode"].as_str() != Some("nf") || p.carrying < 0 || self.skill(room).tactics < 2 {
            return None;
        }
        if let Some(c) = self.nf_depth.as_ref().filter(|c| c.team == p.team) {
            return Some(c.clone());
        }
        let flag = m.flags.iter().map(|&i| &m.features[i]).find(|f| f.team == 0)?;
        let gz = cx.data.field_to_zone(m, goal_zone_team(m, super::bot_think::other_team(p.team)))?;
        let d = field_at(m, Some(&gz[..]), flag.cx, flag.cy, 1e9, 1e9, flag.layer.unwrap_or(0) as i64);
        if !(d > 2.0 && d < 1e6) {
            return None;
        }
        let st = NfDepth { team: p.team, gz, d };
        self.nf_depth = Some(st.clone());
        Some(st)
    }

    /// bot.ts:2828 jukeDir: a carrier weighs `dirs` ways to push, `steps` fifths of a second ahead, against every enemy
    /// near's reach; the best way, or None with nobody near. `make`: a way that leaves the ball unable to make the gap
    /// ahead costs as a pop; `out`: nfSack's test (its best score, and no nfback)
    pub fn juke_dir(&mut self, cx: &mut Ctx, me: usize, gx: f64, gy: f64, dirs: i32, mut steps: i32, make: Option<&dyn Fn(f64, f64, f64, f64) -> bool>, out: Option<&mut f64>) -> Option<(f64, f64)> {
        let room = cx.room;
        let t = room.tick;
        let mp = &room.players[me];
        let mb = mp.body.as_ref().expect("jukeDir: a body");
        let (pos, vel) = ((mb.x, mb.y), (mb.vx, mb.vy));
        let mut foes: Vec<(f64, f64, f64, f64, f64)> = Vec::new();
        for (oi, o) in room.players.iter().enumerate() {
            let Some(ob) = o.body.as_ref() else { continue };
            if o.team == mp.team || !o.alive || o.air_z > 0.0 || !room.can_see(me, oi) || ob.floor != mb.floor {
                continue;
            }
            if (ob.x - pos.0).abs() > 6.0 || (ob.y - pos.1).abs() > 6.0 {
                continue;
            }
            let v = super::seen::place_vel(cx, oi);
            foes.push((ob.x, ob.y, v.0, v.1, (room.phys.accel * (if o.pu[pu::GRIP] > t { 1.25 } else { 1.0 })) * 1.2));
        }
        let sh_left = jsnum::max(0.0, (mp.shield_until - t) as f64) / 60.0;
        if foes.is_empty() || (sh_left > 0.0 && mp.carrying < 0) {
            return None;
        }
        if sh_left > 0.0 {
            steps += 1;
        }
        let m = &room.map;
        let a = (room.phys.accel * (if mp.pu[pu::GRIP] > t { 1.25 } else { 1.0 })) * 1.2;
        let vmax = room.phys.max_speed * 1.35;
        let dt = 0.2;
        let fl = mp.body.as_ref().map_or(0, |b| b.floor) as i64;
        let clr = if BOT_FLAGS.jukebounce && m.gravity == 0.0 { cx.data.clearance_l(m, fl) } else { None };
        let (mut best, mut bs) = (None, f64::NEG_INFINITY);
        let risk = if out.is_some() { None } else { self.nf_depth_cost(cx, me) };
        let r0 = risk.as_ref().map_or(0.0, |r| r.at(m, pos.0, pos.1, mb.floor as i64));
        for i in 0..dirs {
            let ang = (i as f64 * std::f64::consts::PI * 2.0) / dirs as f64;
            let (ux, uy) = (jsnum::cos(ang), jsnum::sin(ang));
            let mut score = (ux * gx + uy * gy) * 2.0;
            let (mut px, mut py, mut vx, mut vy) = (pos.0, pos.1, vel.0, vel.1);
            for step in 1..=steps {
                vx += ux * a * dt;
                vy += uy * a * dt;
                let sp = hypot(vx, vy);
                let cap = jsnum::max(vmax, hypot(vel.0, vel.1));
                if sp > cap {
                    vx *= cap / sp;
                    vy *= cap / sp;
                }
                let (ax, ay) = (px, py);
                if let Some(c) = clr.as_deref() {
                    let b = bounce_step(c, &room.phys, px, py, vx, vy, dt, 0.2);
                    px = b.x;
                    py = b.y;
                    vx = b.vx;
                    vy = b.vy;
                    if b.held {
                        score -= 3.0;
                        break;
                    }
                    score -= b.loss * 0.04;
                } else {
                    px += vx * dt;
                    py += vy * dt;
                    if solid_at(m, px, py) {
                        score -= 1.5;
                        break;
                    }
                }
                let hit = if clr.is_some() { hazard_on_line(room, ax, ay, px - ax, py - ay, mp.team) } else { hazard_on_line(room, px - vx * dt, py - vy * dt, vx * dt, vy * dt, mp.team) };
                if hit {
                    score -= 50.0;
                    break;
                }
                let tau = step as f64 * dt;
                if tau < sh_left {
                    continue;
                }
                for f in &foes {
                    let reach = 0.5 * f.4 * tau * tau + PHYS.ball_radius * 2.0 + 0.1;
                    let d = hypot(px - (f.0 + f.2 * tau), py - (f.1 + f.3 * tau)) - reach;
                    if d < 0.0 {
                        score -= 8.0 * jsnum::max(0.2, 1.2 - step as f64 * 0.2);
                    } else if d < 2.0 {
                        score -= (2.0 - d) * 1.2;
                    }
                }
            }
            if let Some(mk) = make {
                if score > bs && score > -50.0 && !mk(px, py, vx, vy) {
                    score -= 20.0;
                }
            }
            if let Some(r) = risk.as_ref() {
                if score > -50.0 {
                    let dr = r.at(m, px, py, mb.floor as i64) - r0;
                    if dr > 0.0 {
                        score -= dr;
                    }
                }
            }
            if score > bs {
                bs = score;
                best = Some((ux, uy));
            }
        }
        if let Some(o) = out {
            *o = bs;
        }
        best
    }
}
