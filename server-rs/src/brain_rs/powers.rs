//! src/server/botPowers.ts: how bots use the action powerups, the passive ones and the team mechanics, statement         i        if t >= me.guard_ready.unwrap_or(0) && c.foes.iter().any(|f| hypot(f.x - c.pos.0, f.y - c.pos.1) < 6.0) { t >= room.players[ci].guard_ready.unwrap_or(0) && c.foes.iter().any(|f| hypot(f.x - cp.0, f.y - cp.1) < 6.0) {or
//! statement for what the brain's copy of the room can reach.
//! The brain's copy never steps: each ball's charges (Dash, Blink, Oil, Jet, Sitter, Grapple), the Dash rest, Heavy
//! left, the powerup Grapple's hook, the action powerup, the pickup times and a guard's rest come with each state's
//! powerup block (kind 11, powerBrain.ts powerFromState: s2_modes.rs power_in), at rest without one. Still at rest in
//! the copy, as in the TypeScript brain's: no ball is in a cannon, no mine or Sitter block is down and nobody guards
//! anybody (room.guardOf). Every path is ported (brain-powers: escape, closeIn, shortcut, blinkLand, aims, wantHeavy,
//! wantSitter, Jet and the whole Grapple, which before ran on no charges and were left out). Floats as the TypeScript
//! steps them: every stepped loop an accumulated add, Math.min, max and hypot through jsnum. The room's slingPress after
//! trySling changes no key and nothing a bot reads before the next state, so only trySling's reads (and its place_vel
//! asks) are kept. BOT_OFF / POWERS_OFF are empty in the brain (benches only).
use super::team::{goal_zone_team, other_team};
use super::w4deps::*;
use std::rc::Rc;

/// a new Target (bot.ts Target: each one made gets its own uid, the TypeScript's object identity)
fn mk(cx: &mut Ctx, x: f64, y: f64, slow: bool, direct: bool) -> Target {
    Target { x, y, slow, direct, l: None, lined: false, uid: cx.books.uid() }
}

/// botPowers.ts State: one per bot (kept on the Bot; `uses`, a bench tally, is left out)
#[derive(Clone, Debug, PartialEq)]
pub struct PowerState {
    pub target: Option<Target>,
    pub held: bool,
    pub brake_until: i64,
    /// action code -> the last tick we pressed for it (a JS object: insertion order, not read in order)
    pub last: Vec<(u32, i64)>,
    pub look_at: i64,
    pub hook_at: i64,
    pub aim_next: i32,
    pub aim_best: i32,
    pub aim_at: i64,
}
impl Default for PowerState {
    fn default() -> Self {
        PowerState { target: None, held: false, brake_until: 0, last: Vec::new(), look_at: 0, hook_at: -1_000_000_000, aim_next: 0, aim_best: -1, aim_at: -1_000_000_000 }
    }
}

const DIRS: u32 = KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT;

/// spaceAct: what Space does for this player now (the action powerup the rules put on the key)
pub fn space_act(room: &Room, p: usize) -> u32 {
    power_act(room, p)
}

/* ---------- the map, as these checks see it ---------- */

/// m.grid[Math.floor(y)]?.[Math.floor(x)] (None: undefined)
fn grid_at(m: &ParsedMap, x: f64, y: f64) -> Option<char> {
    let (fx, fy) = (x.floor(), y.floor());
    if !(fy >= 0.0 && fy < m.grid.len() as f64) {
        return None;
    }
    let row = &m.grid[fy as usize];
    if !(fx >= 0.0 && fx < row.len() as f64) {
        return None;
    }
    Some(row[fx as usize])
}
fn solid_at(m: &ParsedMap, x: f64, y: f64) -> bool {
    match grid_at(m, x, y) {
        None => true,
        Some(c) => is_solid_char(c) || is_diag_char(c),
    }
}
fn gate_blocks(s: i32, team: u8) -> bool {
    s == 1 || (s == 2 && team != TEAM_RED) || (s == 3 && team != TEAM_BLUE)
}
fn is_flying(p: &Ball) -> bool {
    p.air_z > 0.0
}
fn pu(p: &Ball, name: &str) -> i64 {
    p.pu[pu_index(name)]
}
/// m.byCell[k] (an index off the end, or negative, is undefined)
fn by_cell(m: &ParsedMap, k: i64) -> &[usize] {
    if k >= 0 && (k as usize) < m.by_cell.len() { &m.by_cell[k as usize] } else { &[] }
}

/* botPowers.ts spikesNear (94): spikes and black holes within two cells of each cell, per map and layer */
fn spikes_near(cx: &mut Ctx, fl: i32) -> Rc<Vec<Vec<usize>>> {
    if let Some(e) = cx.data.w4.spikes.iter().find(|e| e.0 == fl) {
        return e.1.clone();
    }
    let map = &cx.room.map;
    let mut cells: Vec<Vec<usize>> = vec![Vec::new(); (map.w * map.h) as usize];
    for &si in &grid_for(cx.data, map).spikes {
        let s = &map.features[si];
        if s.layer.unwrap_or(0) as i32 != fl {
            continue;
        }
        for dy in -2..=2 {
            for dx in -2..=2 {
                let (x, y) = (s.x + dx, s.y + dy);
                if x >= 0 && y >= 0 && x < map.w && y < map.h {
                    cells[(y * map.w + x) as usize].push(si);
                }
            }
        }
    }
    let rc = Rc::new(cells);
    cx.data.w4.spikes.push((fl, rc.clone()));
    rc
}

/* botPowers.ts chokes (115): the open cells of a narrow way, per map */
pub fn chokes(cx: &mut Ctx) -> Rc<Vec<u8>> {
    if let Some(c) = &cx.data.w4.chokes {
        return c.clone();
    }
    let map = &cx.room.map;
    let (w, h) = (map.w, map.h);
    let mut c = vec![0u8; (w * h) as usize];
    let g = grid_for(cx.data, map);
    let open = |x: i32, y: i32| x >= 0 && y >= 0 && x < w && y < h && !grid_wall(&g, (y * w + x) as usize);
    let run = |x: i32, y: i32, dx: i32, dy: i32| {
        let mut n = 1;
        let mut s = 1;
        while s <= 4 && open(x + dx * s, y + dy * s) {
            n += 1;
            s += 1;
        }
        let mut s = 1;
        while s <= 4 && open(x - dx * s, y - dy * s) {
            n += 1;
            s += 1;
        }
        n
    };
    for y in 0..h {
        for x in 0..w {
            if !open(x, y) {
                continue;
            }
            let (hh, v) = (run(x, y, 1, 0), run(x, y, 0, 1));
            if hh.min(v) <= 3 && hh.max(v) >= 6 {
                c[(y * w + x) as usize] = 1;
            }
        }
    }
    let rc = Rc::new(c);
    cx.data.w4.chokes = Some(rc.clone());
    rc
}

/* ---------- what's around us ---------- */

#[derive(Clone, Copy, Debug)]
struct Foe {
    p: usize,
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    r: f64,
    carrier: bool,
}
struct PCtx {
    me: usize,
    t: i64,
    tac: i32,
    job: Option<Job>,
    fl: i32,
    pos: (f64, f64),
    vel: (f64, f64),
    sp: f64,
    r: f64,
    spk: Rc<Vec<Vec<usize>>>,
    foes: Vec<Foe>,
    mine: Option<usize>,
    theirs: Option<usize>,
    /// E: the enemy carrying our flag (ctf) or the neutral one (nf); C: our carrier, if it isn't us
    e: Option<usize>,
    c: Option<usize>,
    f_home: Option<Field>,
    f_them: Option<Field>,
    target: Option<Target>,
    /// a multi-layer map (gridFor(map).S): the ways along routes and fields are off
    layered: bool,
}

/* botPowers.ts ctxOf (153) */
fn ctx_of(cx: &mut Ctx, me: usize, st: &PowerState, tac: i32, job: Option<Job>) -> PCtx {
    let room: &Room = cx.room;
    let map = &room.map;
    let mb = &room.players[me];
    let body = mb.body.as_ref().unwrap();
    let fl = body.floor as i32;
    let pos = (body.x, body.y);
    let vel = (body.vx, body.vy);
    let t = room.tick;
    let mut foes = Vec::new();
    for oi in 0..room.players.len() {
        let o = &room.players[oi];
        if o.team == mb.team || !o.alive || o.body.is_none() || o.team != other_team(mb.team) || !room.can_see(me, oi) || o.body.as_ref().unwrap().floor as i32 != fl {
            continue;
        }
        let ob = o.body.as_ref().unwrap();
        let v = place_vel(cx, oi);
        if ob.pw.frozen > 0.0 {
            continue;
        }
        foes.push(Foe { p: oi, x: ob.x, y: ob.y, vx: v.0, vy: v.1, r: ob.radius, carrier: o.carrying >= 0 });
    }
    let flag_of = |team: u8| map.flags.iter().copied().find(|&i| map.features[i].team == team);
    let (mut mine, mut theirs, mut e, mut c) = (None, None, None, None);
    let (mut f_home, mut f_them) = (None, None);
    match mode(map) {
        "ctf" => {
            mine = flag_of(mb.team);
            theirs = flag_of(other_team(mb.team));
            let eid = mine.and_then(|f| room.carrier_of(f));
            let cid = theirs.and_then(|f| room.carrier_of(f));
            e = eid.and_then(|id| room.pidx(id));
            c = cid.filter(|&id| id != mb.id).and_then(|id| room.pidx(id));
            if let Some(f) = mine {
                let f = &map.features[f];
                f_home = field_to(cx.data, map, f.cx, f.cy, Some(f.layer.unwrap_or(0) as i32));
            }
            if let Some(f) = theirs {
                let f = &map.features[f];
                f_them = field_to(cx.data, map, f.cx, f.cy, Some(f.layer.unwrap_or(0) as i32));
            }
        }
        "nf" => {
            let nf = flag_of(0);
            let cid = nf.and_then(|f| room.carrier_of(f));
            let cc = cid.and_then(|id| room.pidx(id));
            if let Some(ci) = cc {
                if room.players[ci].team != mb.team {
                    e = Some(ci);
                } else if room.players[ci].id != mb.id {
                    c = Some(ci);
                }
            }
            f_home = field_to_zone(cx.data, map, goal_zone_team(map, mb.team));
            f_them = field_to_zone(cx.data, map, goal_zone_team(map, other_team(mb.team)));
        }
        _ => {}
    }
    if let Some(ei) = e {
        let eb = &room.players[ei];
        if !eb.alive || eb.body.as_ref().is_none_or(|b| b.floor as i32 != fl) {
            e = None;
        }
    }
    if let Some(ci) = c {
        let cb = &room.players[ci];
        if !cb.alive || cb.body.is_none() {
            c = None;
        }
    }
    let layered = cx.data.grid(&cx.room.map).s != 0;
    let sp = hypot(vel.0, vel.1);
    let r = body.radius;
    let spk = spikes_near(cx, fl);
    PCtx { me, t, tac, job, fl, pos, vel, sp, r, spk, foes, mine, theirs, e, c, f_home, f_them, target: st.target, layered }
}

/* botPowers.ts hazardAt (196): the share of a slide at the first spike, black hole or gate shut to `team` (Infinity:
   none before a wall) */
fn hazard_at(room: &Room, c: &PCtx, x: f64, y: f64, dx: f64, dy: f64, margin: f64, team: u8) -> f64 {
    let l = hypot(dx, dy);
    if l < 1e-3 {
        return f64::INFINITY;
    }
    let n = max(1.0, (l / 0.2).ceil());
    let m = room.map.layer_view(c.fl as i64);
    let mut i = 1.0;
    while i <= n {
        let px = x + (dx * i) / n;
        let py = y + (dy * i) / n;
        if solid_at(m, px, py) {
            return f64::INFINITY;
        }
        let (cx, cy) = (px.floor(), py.floor());
        if cx < 0.0 || cy < 0.0 || cx >= m.w as f64 || cy >= m.h as f64 {
            return f64::INFINITY;
        }
        let (cx, cy) = (cx as i64, cy as i64);
        for &si in &c.spk[(cy * m.w as i64 + cx) as usize] {
            let s = &m.features[si];
            let clear = c.r + PHYS.spike_outer + margin + if s.hole { 0.9 } else { 0.0 };
            if (s.cx - px).abs() < clear && (s.cy - py).abs() < clear && hypot(s.cx - px, s.cy - py) < clear {
                return i / n;
            }
        }
        for yy in cy - 1..=cy + 1 {
            for xx in cx - 1..=cx + 1 {
                for &fi in by_cell(m, yy * m.w as i64 + xx) {
                    let f = &m.features[fi];
                    if f.kind == FeatType::Gate && gate_blocks(room.feat[fi].s, team) && (f.cx - px).abs() < 0.5 + c.r && (f.cy - py).abs() < 0.5 + c.r {
                        return i / n;
                    }
                }
            }
        }
        i += 1.0;
    }
    f64::INFINITY
}
fn hazard_on(room: &Room, c: &PCtx, x: f64, y: f64, dx: f64, dy: f64, margin: f64) -> bool {
    hazard_at(room, c, x, y, dx, dy, margin, room.players[c.me].team) != f64::INFINITY
}
/* botPowers.ts spikeWithin (221) */
fn spike_within(room: &Room, c: &PCtx, x: f64, y: f64, r: f64) -> bool {
    let m = room.map.layer_view(c.fl as i64);
    let (cx, cy) = (x.floor(), y.floor());
    if !(cx >= 0.0 && cy >= 0.0 && cx < m.w as f64 && cy < m.h as f64) {
        return false;
    }
    for &si in &c.spk[(cy as i64 * m.w as i64 + cx as i64) as usize] {
        let s = &m.features[si];
        if hypot(s.cx - x, s.cy - y) < r {
            return true;
        }
    }
    false
}
/* botPowers.ts badSpot (230) */
fn bad_spot(room: &Room, c: &PCtx, x: f64, y: f64, margin: f64, team: u8, any_gate: bool) -> bool {
    if spike_within(room, c, x, y, c.r + PHYS.spike_outer + margin) {
        return true;
    }
    let m = room.map.layer_view(c.fl as i64);
    let (cx, cy) = (x.floor() as i64, y.floor() as i64);
    for yy in cy - 1..=cy + 1 {
        for xx in cx - 1..=cx + 1 {
            if xx < 0 || yy < 0 || xx >= m.w as i64 || yy >= m.h as i64 {
                continue;
            }
            for &fi in &m.by_cell[(yy * m.w as i64 + xx) as usize] {
                let f = &m.features[fi];
                if f.kind == FeatType::Gate && (any_gate || gate_blocks(room.feat[fi].s, team)) && (f.cx - x).abs() < 0.5 + c.r + margin && (f.cy - y).abs() < 0.5 + c.r + margin {
                    return true;
                }
            }
        }
    }
    false
}
/* botPowers.ts throwEnd (248) */
fn throw_end(room: &Room, c: &PCtx, p: (f64, f64), v: (f64, f64), team: u8) -> Option<(f64, f64)> {
    let dt = 1.0 / 30.0;
    let keep = exp(-0.5 * dt);
    let top = room.phys.max_speed;
    let m = room.map.layer_view(c.fl as i64);
    let (mut x, mut y, mut vx, mut vy, mut after) = (p.0, p.1, v.0, v.1, 0.0);
    let mut s = 0.0;
    while s < 3.0 && after < 0.6 {
        if hypot(vx, vy) > top {
            vx *= keep;
            vy *= keep;
        } else {
            after += dt;
        }
        if solid_at(m, x + vx * dt + sign(vx) * c.r, y) {
            vx = -vx * 0.2;
        }
        if solid_at(m, x, y + vy * dt + sign(vy) * c.r) {
            vy = -vy * 0.2;
        }
        x += vx * dt;
        y += vy * dt;
        if bad_spot(room, c, x, y, 0.7, team, true) {
            return None;
        }
        s += dt;
    }
    Some((x, y))
}
/* botPowers.ts rayOpen (265) */
fn ray_open(m: &ParsedMap, x: f64, y: f64, ux: f64, uy: f64, len: f64, r: f64) -> f64 {
    let mut s = 0.1;
    while s <= len {
        if solid_at(m, x + ux * (s + r), y + uy * (s + r)) {
            return max(0.0, s - 0.1);
        }
        s += 0.1;
    }
    len
}
/* botPowers.ts lineOpen (270) */
fn line_open(m: &ParsedMap, a: (f64, f64), b: (f64, f64)) -> bool {
    let d = hypot(b.0 - a.0, b.1 - a.1);
    let n = max(1.0, (d / 0.2).ceil());
    let mut i = 1.0;
    while i < n {
        if solid_at(m, a.0 + ((b.0 - a.0) * i) / n, a.1 + ((b.1 - a.1) * i) / n) {
            return false;
        }
        i += 1.0;
    }
    true
}
fn f_at(room: &Room, c: &PCtx, f: Option<&Field>, x: f64, y: f64, tx: f64, ty: f64) -> f64 {
    field_at(&room.map, f, x, y, tx, ty, c.fl)
}

/// a straight slide from p at v, stopping at the first wall (botPowers.ts slide)
#[derive(Clone, Copy)]
enum Path {
    Still(f64, f64),
    Slide { p: (f64, f64), u: (f64, f64), open: f64, sp: f64 },
}
impl Path {
    fn at(&self, tau: f64) -> (f64, f64) {
        match *self {
            Path::Still(x, y) => (x, y),
            Path::Slide { p, u, open, sp } => {
                let s = min(open, sp * tau);
                (p.0 + u.0 * s, p.1 + u.1 * s)
            }
        }
    }
}
fn slide(room: &Room, c: &PCtx, p: (f64, f64), v: (f64, f64)) -> Path {
    let sp = hypot(v.0, v.1);
    if sp < 1e-3 {
        return Path::Still(p.0, p.1);
    }
    let (ux, uy) = (v.0 / sp, v.1 / sp);
    let open = ray_open(room.map.layer_view(c.fl as i64), p.0, p.1, ux, uy, sp * 0.6, c.r * 0.9);
    Path::Slide { p, u: (ux, uy), open, sp }
}
/* botPowers.ts clearance (279) */
fn clearance(room: &Room, c: &PCtx, path: Path, taus: &[f64]) -> f64 {
    let a = room.phys.accel * 1.2;
    let mut worst = f64::INFINITY;
    for f in &c.foes {
        if (f.x - c.pos.0).abs() > 8.0 || (f.y - c.pos.1).abs() > 8.0 {
            continue;
        }
        for &tau in taus {
            let q = path.at(tau);
            let reach = 0.5 * a * tau * tau + c.r + f.r + 0.05;
            worst = min(worst, hypot(q.0 - (f.x + f.vx * tau), q.1 - (f.y + f.vy * tau)) - reach);
        }
    }
    worst
}

/* ---------- Dash and Blink ---------- */

/// botPowers.ts AIMS: the eight ways the keys aim, as (ux, uy, keys)
fn aims8() -> [(f64, f64, u32); 8] {
    let mut out = [(0.0, 0.0, 0); 8];
    for (i, &(dx, dy)) in [(1.0, 0.0), (1.0, 1.0), (0.0, 1.0), (-1.0, 1.0), (-1.0, 0.0), (-1.0, -1.0), (0.0, -1.0), (1.0, -1.0)].iter().enumerate() {
        let l = hypot(dx, dy);
        let kx = if dx > 0.0 { KEY_RIGHT } else if dx < 0.0 { KEY_LEFT } else { 0 };
        let ky = if dy > 0.0 { KEY_DOWN } else if dy < 0.0 { KEY_UP } else { 0 };
        out[i] = (dx / l, dy / l, kx | ky);
    }
    out
}
/// botMoves.ts grapplestep: grappleFire's aims a think besides the last pick's (botPowers.ts GRAPPLE_STEP)
const GRAPPLE_STEP: i32 = 3;
/// constants.ts TEAM_MECH.grapple range and minLen
const GRAPPLE_RANGE: f64 = 8.0;
const GRAPPLE_MIN_LEN: f64 = 1.2;
/// constants.ts SITTER.half
pub(crate) const SITTER_HALF: f64 = 0.42;

/// a map with gravity (`c.map.gravity` read as a truth)
fn grav(m: &ParsedMap) -> bool {
    m.gravity != 0.0 && !m.gravity.is_nan()
}

/* botPowers.ts aims (307): the ways we could aim right now: the eight the keys give (a gravity map: none upward), plus
   (Expert) the way we're rolling, which aims without any direction key */
fn aims(room: &Room, c: &PCtx) -> Vec<(f64, f64, u32)> {
    let all = aims8();
    let mut out: Vec<(f64, f64, u32)> = if grav(&room.map) { all.iter().copied().filter(|a| a.1 >= 0.0).collect() } else { all.to_vec() };
    if c.tac >= 3 && c.sp > 1.0 {
        out.push((c.vel.0 / c.sp, c.vel.1 / c.sp, 0));
    }
    out
}

/* botPowers.ts dashVel (314): the velocity a dash this way leaves us with (physics.ts dash) */
fn dash_vel(room: &Room, c: &PCtx, ux: f64, uy: f64) -> (f64, f64) {
    let along = c.vel.0 * ux + c.vel.1 * uy;
    let add = max(0.0, min(POWER.dash_speed, room.phys.max_speed + POWER.dash_speed - along));
    (c.vel.0 + ux * add, c.vel.1 + uy * add)
}

/* botPowers.ts blinkLand (322): where a blink this way lands us (physics.ts blink: the farthest clear spot on the line,
   through walls; a carrier stops short of a gate); None when nowhere, or the spot isn't safe */
fn blink_land(cx: &mut Ctx, c: &PCtx, ux: f64, uy: f64) -> Option<(f64, f64)> {
    let room: &Room = cx.room;
    let m = room.map.layer_view(c.fl as i64);
    let g = grid_for(cx.data, &room.map);
    let r = c.r;
    let carrier = room.players[c.me].carrying >= 0;
    let gatey = |ch: Option<char>| matches!(ch, Some('g' | 'k' | 'h' | 'j'));
    let mut far = POWER.blink_dist;
    if carrier {
        let mut s = 0.1;
        while s <= POWER.blink_dist {
            let (x, y) = (c.pos.0 + ux * s, c.pos.1 + uy * s);
            if gatey(grid_at(m, x, y)) {
                far = s - 0.1;
                break;
            }
            s += 0.1;
        }
    }
    let (w, h) = (m.w as f64, m.h as f64);
    let mut s = far;
    while s >= 0.6 {
        let (x, y) = (c.pos.0 + ux * s, c.pos.1 + uy * s);
        if x - r < 0.0 || y - r < 0.0 || x + r > w || y + r > h {
            s -= 0.05;
            continue;
        }
        let mut ok = true;
        let mut cy = (y - r).floor();
        while cy <= (y + r).floor() && ok {
            let mut cxx = (x - r).floor();
            while cxx <= (x + r).floor() && ok {
                let nx = max(cxx, min(x, cxx + 1.0));
                let ny = max(cy, min(y, cy + 1.0));
                if !(super::jsnum::pow2(x - nx) + super::jsnum::pow2(y - ny) >= r * r) {
                    let ch = grid_at(m, cxx, cy);
                    let bad = match ch {
                        None => true,
                        Some(ch) => is_solid_char(ch) || is_diag_char(ch) || "*G OtTdNSEWHLMC".contains(ch),
                    };
                    if bad || (carrier && gatey(ch)) {
                        ok = false;
                    }
                }
                cxx += 1.0;
            }
            cy += 1.0;
        }
        if !ok {
            s -= 0.05;
            continue;
        }
        // (the physics would land here: it's this spot or nothing; it never picks a nearer one)
        let k = y.floor() * w + x.floor();
        if k >= 0.0 && (k as usize) < g.cost.len() && g.cost[k as usize] == f32::INFINITY && !c.layered {
            return None;
        }
        if spike_within(room, c, x, y, r + PHYS.spike_outer + 0.4) {
            return None;
        }
        // (we keep our speed: not into a spike from there either)
        if hazard_on(room, c, x, y, c.vel.0 * 0.5, c.vel.1 * 0.5, 0.2) {
            return None;
        }
        return Some((x, y));
    }
    None
}

/// botPowers.ts Move: the keys of a press and its score
#[derive(Clone, Copy, Debug)]
struct Move {
    keys: u32,
    score: f64,
}
fn better(best: &Option<Move>, score: f64) -> bool {
    best.as_ref().is_none_or(|b| score > b.score)
}

/* botPowers.ts escape (358): a carrier about to be tagged: the dash or blink that gets clear and still heads home, if any
   beats staying put */
fn escape(cx: &mut Ctx, c: &PCtx, act: u32) -> Option<Move> {
    let room: &Room = cx.room;
    let base = clearance(room, c, slide(room, c, c.pos, c.vel), &[0.1, 0.25, 0.4]);
    if base > 0.25 {
        return None;
    }
    let home = c.mine.map(|i| &room.map.features[i]);
    let gain = |q: (f64, f64)| match (&c.f_home, home) {
        (Some(fh), Some(h)) => f_at(room, c, Some(fh), c.pos.0, c.pos.1, h.cx, h.cy) - f_at(room, c, Some(fh), q.0, q.1, h.cx, h.cy),
        _ => 0.0,
    };
    let mut best: Option<Move> = None;
    for (ux, uy, keys) in aims(room, c) {
        let path;
        if act == ACT_DASH {
            let v = dash_vel(room, c, ux, uy);
            if hazard_on(room, c, c.pos.0, c.pos.1, v.0 * 0.7, v.1 * 0.7, 0.25) {
                continue;
            }
            path = slide(room, c, c.pos, v);
        } else {
            let Some(land) = blink_land(cx, c, ux, uy) else { continue };
            path = slide(room, c, land, c.vel);
        }
        let end = path.at(0.4);
        let cl = clearance(room, c, path, if act == ACT_BLINK { &[0.05, 0.2, 0.4] } else { &[0.1, 0.25, 0.4] });
        if cl < 0.35 {
            continue;
        }
        let g = gain(end);
        if g < -2.5 {
            continue;
        }
        let score = min(cl, 2.5) * 2.0 + g * 0.4;
        if better(&best, score) {
            best = Some(Move { keys, score });
        }
    }
    best.filter(|b| b.score > base * 2.0 + 0.8)
}

/* botPowers.ts closeIn (388): running down their carrier: a dash or blink that reaches them (they're 1.5 to 6 tiles off,
   not a TagBall) */
fn close_in(cx: &mut Ctx, c: &PCtx, act: u32) -> Option<Move> {
    let room: &Room = cx.room;
    let ei = c.e?;
    let eo = &room.players[ei];
    let eb = eo.body.as_ref()?;
    if pu(eo, "hunter") > c.t {
        return None;
    }
    let e = (eb.x, eb.y);
    let ev = place_vel(cx, ei);
    let d = hypot(e.0 - c.pos.0, e.1 - c.pos.1);
    if d < 1.5 || d > (if act == ACT_BLINK { POWER.blink_dist + 1.0 } else { 6.0 }) {
        return None;
    }
    let touch = c.r + eb.radius + 0.1;
    let mut best: Option<Move> = None;
    for (ux, uy, keys) in aims(room, c) {
        let (mut miss, mut at) = (f64::INFINITY, 0.0);
        if act == ACT_DASH {
            let v = dash_vel(room, c, ux, uy);
            if hazard_on(room, c, c.pos.0, c.pos.1, v.0 * 0.6, v.1 * 0.6, 0.2) {
                continue;
            }
            let path = slide(room, c, c.pos, v);
            let mut tau = 0.05;
            while tau <= 0.6 {
                let q = path.at(tau);
                let dd = hypot(q.0 - (e.0 + ev.0 * tau), q.1 - (e.1 + ev.1 * tau));
                if dd < miss {
                    miss = dd;
                    at = tau;
                }
                tau += 0.05;
            }
        } else {
            let Some(land) = blink_land(cx, c, ux, uy) else { continue };
            let mut tau = 0.02;
            while tau <= 0.25 {
                let dd = hypot(land.0 + c.vel.0 * tau - (e.0 + ev.0 * tau), land.1 + c.vel.1 * tau - (e.1 + ev.1 * tau));
                if dd < miss {
                    miss = dd;
                    at = tau;
                }
                tau += 0.05;
            }
        }
        if miss > touch + 0.25 {
            continue;
        }
        let score = -miss - at;
        if better(&best, score) {
            best = Some(Move { keys, score });
        }
    }
    best
}

/* botPowers.ts shortcut (424): a blink through a wall that saves real distance on the way to `to` (more than `need`),
   landing clear of enemies */
fn shortcut(cx: &mut Ctx, c: &PCtx, f: Option<&Field>, to: Option<usize>, need: f64) -> Option<Move> {
    let room: &Room = cx.room;
    let (Some(f), Some(to)) = (f, to) else { return None };
    if c.layered {
        return None;
    }
    let to = &room.map.features[to];
    let here = f_at(room, c, Some(f), c.pos.0, c.pos.1, to.cx, to.cy);
    if here < 6.0 {
        return None;
    }
    let mut best: Option<Move> = None;
    for (ux, uy, keys) in aims(room, c) {
        let Some(land) = blink_land(cx, c, ux, uy) else { continue };
        let g = here - f_at(room, c, Some(f), land.0, land.1, to.cx, to.cy);
        if g < need {
            continue;
        }
        if clearance(room, c, slide(room, c, land, c.vel), &[0.05, 0.3, 0.6]) < 1.2 {
            continue;
        }
        if better(&best, g) {
            best = Some(Move { keys, score: g });
        }
    }
    best
}

/* ---------- Brakes ---------- */

/* botPowers.ts wantBrake (444) */
fn want_brake(room: &Room, c: &PCtx) -> bool {
    if c.sp < 2.0 {
        return false;
    }
    let stop = (c.sp * c.sp) / (2.0 * POWER.brake_decel);
    let ahead = stop + 0.6 + c.sp * 0.12;
    if hazard_on(room, c, c.pos.0, c.pos.1, (c.vel.0 / c.sp) * ahead, (c.vel.1 / c.sp) * ahead, 0.05) {
        return true;
    }
    if c.tac < 2 {
        return false;
    }
    let me = &room.players[c.me];
    if let Some(tt) = c.target {
        if tt.slow && !tt.direct && me.carrying < 0 {
            let d = hypot(tt.x - c.pos.0, tt.y - c.pos.1);
            let toward = ((tt.x - c.pos.0) * c.vel.0 + (tt.y - c.pos.1) * c.vel.1) / max(0.01, d * c.sp);
            if d < stop + 0.4 && c.sp > 3.0 && toward > 0.5 {
                return true;
            }
        }
    }
    if c.tac >= 3 && me.carrying >= 0 {
        let go = clearance(room, c, slide(room, c, c.pos, c.vel), &[0.1, 0.2, 0.3]);
        if go < 0.1 {
            let stopped = |tau: f64| {
                let s = min(stop, c.sp * tau - 0.5 * POWER.brake_decel * tau * tau);
                (c.pos.0 + (c.vel.0 / c.sp) * s, c.pos.1 + (c.vel.1 / c.sp) * s)
            };
            let mut fast = false;
            for f in &c.foes {
                if hypot(f.x - c.pos.0, f.y - c.pos.1) < 3.0 && hypot(f.vx, f.vy) > 4.0 {
                    fast = true;
                }
            }
            if fast {
                let mut miss = f64::INFINITY;
                for f in &c.foes {
                    for tau in [0.1, 0.2, 0.3, 0.4] {
                        let q = stopped(tau);
                        miss = min(miss, hypot(q.0 - (f.x + f.vx * tau), q.1 - (f.y + f.vy * tau)) - c.r - f.r);
                    }
                }
                if miss > 0.5 {
                    return true;
                }
            }
        }
    }
    false
}

/* ---------- Heavy ---------- */

/* botPowers.ts wantHeavy (482): ram a foe we bring speed into, about to touch; stand firm against one coming at us fast
   while we hold a spot (carrying, defending, escorting); on a gravity map, land on one below */
fn want_heavy(room: &Room, c: &PCtx) -> bool {
    let holding = room.players[c.me].carrying >= 0 || matches!(c.job, Some(Job::Defend | Job::Anti | Job::Escort));
    for f in &c.foes {
        let (dx, dy) = (f.x - c.pos.0, f.y - c.pos.1);
        let d = {
            let h = hypot(dx, dy);
            if h == 0.0 || h.is_nan() { 1.0 } else { h }
        };
        let gap = d - c.r - f.r;
        if gap > 2.5 {
            continue;
        }
        let (ux, uy) = (dx / d, dy / d);
        let ours = c.vel.0 * ux + c.vel.1 * uy;
        let theirs = -(f.vx * ux + f.vy * uy);
        let close = ours + theirs;
        if ours > 3.0 && close > 0.0 && gap < close * 0.3 + 0.15 {
            return true;
        }
        if holding && theirs > 3.0 && gap < close * 0.25 + 0.15 {
            return true;
        }
        if grav(&room.map) && uy > 0.6 && c.vel.1 > 1.0 {
            return true;
        }
    }
    false
}

/* ---------- Mines ---------- */

/* botPowers.ts routeOf (500): their carrier's likely way home */
fn route_of(room: &Room, c: &PCtx, e: usize, n: i32) -> Vec<i32> {
    let Some(f) = c.f_them.as_ref().filter(|_| !c.layered) else { return Vec::new() };
    let b = room.players[e].body.as_ref().unwrap();
    route_down(&room.map, f, b.x, b.y, n)
}
/* botPowers.ts nearRoute (505) */
fn near_route(room: &Room, route: &[i32], x: f64, y: f64, r: f64) -> i32 {
    let w = room.map.w;
    for (i, &k) in route.iter().enumerate() {
        if hypot((k % w) as f64 + 0.5 - x, (k / w) as f64 + 0.5 - y) < r {
            return i as i32;
        }
    }
    -1
}
/* botPowers.ts follower (515): a foe behind us and following */
fn follower(c: &PCtx, lo: f64, hi: f64) -> Option<Foe> {
    if c.sp < 2.5 {
        return None;
    }
    for f in &c.foes {
        let (rx, ry) = (f.x - c.pos.0, f.y - c.pos.1);
        let d = hypot(rx, ry);
        if d < lo || d > hi {
            continue;
        }
        if (rx * c.vel.0 + ry * c.vel.1) / (d * c.sp) > -0.4 {
            continue;
        }
        let fs = hypot(f.vx, f.vy);
        if fs < 2.0 || (-rx * f.vx - ry * f.vy) / (d * fs) < 0.6 {
            continue;
        }
        return Some(*f);
    }
    None
}
/* botPowers.ts wantMine (531) */
fn want_mine(cx: &mut Ctx, c: &PCtx) -> bool {
    let room: &Room = cx.room;
    let me = &room.players[c.me];
    /* (mineNear: a mine of ours already close by; the room's mines from the fields block, fields.rs) */
    if room.fields.mines.iter().any(|q| q.0 == me.team && hypot(q.1 - c.pos.0, q.2 - c.pos.1) < 2.0) {
        return false;
    }
    if me.carrying >= 0 {
        return follower(c, 2.5, 6.0).is_some();
    }
    if let Some(ei) = c.e {
        if let Some(eb) = &room.players[ei].body {
            let d_e = hypot(eb.x - c.pos.0, eb.y - c.pos.1);
            let route = route_of(room, c, ei, 40);
            let i = near_route(room, &route, c.pos.0, c.pos.1, 1.3);
            if i >= 3 && d_e > 2.5 {
                let ch = chokes(cx);
                let k = c.pos.1.floor() * room.map.w as f64 + c.pos.0.floor();
                let on = k >= 0.0 && (k as usize) < ch.len() && ch[k as usize] != 0;
                if on || spike_within(room, c, c.pos.0, c.pos.1, 3.0) {
                    return true;
                }
            }
            if i >= 5 && d_e > 3.0 {
                return true;
            }
        }
    }
    if let Some(mi) = c.mine {
        let mine = &room.map.features[mi];
        if room.carrier_of(mi).is_none() {
            let dm = hypot(mine.cx - c.pos.0, mine.cy - c.pos.1);
            if dm < 3.0 {
                for f in &c.foes {
                    if f.carrier {
                        continue;
                    }
                    let d = hypot(f.x - mine.cx, f.y - mine.cy);
                    if d < 10.0 && d > 2.5 {
                        return true;
                    }
                }
            }
        }
    }
    if pu(me, "mine") - c.t < 45 && !c.foes.is_empty() {
        return true;
    }
    false
}

/* shared/sitter.ts boxGap: how far a point is outside a Sitter block at (x, y) */
fn box_gap(x: f64, y: f64, px: f64, py: f64) -> f64 {
    let dx = max(0.0, (px - x).abs() - SITTER_HALF);
    let dy = max(0.0, (py - y).abs() - SITTER_HALF);
    hypot(dx, dy)
}
/* botPowers.ts wantSitter (563): a carrier with a chaser close behind (the block lands between us); by a button that
   turns its gates our color, or opens a button wall, with no block of ours on it (the drop lands on the button); or
   before it runs out with an enemy near */
fn want_sitter(room: &Room, c: &PCtx) -> bool {
    let me = &room.players[c.me];
    if me.carrying >= 0 && follower(c, 1.2, 4.5).is_some() {
        return true;
    }
    let reach = c.r + SITTER_HALF * 2.0 + 0.5;
    let m = &room.map;
    for f in &m.features {
        let Some(targets) = f.targets.as_ref().filter(|t| !t.is_empty()) else { continue };
        if f.kind != FeatType::Button || f.layer.unwrap_or(0) as i32 != c.fl || room.feat.get(f.i).is_some_and(|s| s.s != 0) {
            continue;
        }
        if hypot(f.cx - c.pos.0, f.cy - c.pos.1) > reach || box_gap(f.cx, f.cy, c.pos.0, c.pos.1) < c.r + 0.02 {
            continue;
        }
        /* (room.sitters: a block already on this button; the room's blocks from the fields block, fields.rs) */
        if room.fields.sitters.iter().any(|s| box_gap(s.x, s.y, f.cx, f.cy) <= 0.3) {
            continue;
        }
        let helps = targets.iter().any(|&ti| m.features.get(ti).is_some_and(|g| (g.kind == FeatType::Gate && g.gate_pressed == Some(Gate::Team)) || g.kind == FeatType::Bwall));
        if helps {
            return true;
        }
    }
    if pu(me, "sitter") - c.t < 40 && c.foes.iter().any(|f| hypot(f.x - c.pos.0, f.y - c.pos.1) < 4.0) {
        return true;
    }
    false
}

/* botPowers.ts wantOil (583): a carrier with a chaser following (rolling home fast, no spike near), ahead of their
   carrier on their way home, or a defender at a chokepoint with an attacker coming */
fn want_oil(cx: &mut Ctx, c: &PCtx) -> bool {
    let room: &Room = cx.room;
    let me = &room.players[c.me];
    if spike_within(room, c, c.pos.0, c.pos.1, 2.5) {
        return false;
    }
    if me.carrying >= 0 {
        if follower(c, 1.5, 5.0).is_none() || c.sp < 3.5 {
            return false;
        }
        /* heading home, so we slide off it the right way */
        if let (Some(fh), Some(mi)) = (c.f_home.as_ref(), c.mine) {
            let mine = &room.map.features[mi];
            let now = f_at(room, c, Some(fh), c.pos.0, c.pos.1, mine.cx, mine.cy);
            let then = f_at(room, c, Some(fh), c.pos.0 + c.vel.0 * 0.4, c.pos.1 + c.vel.1 * 0.4, mine.cx, mine.cy);
            if then > now - c.sp * 0.25 {
                return false;
            }
        }
        return true;
    }
    if let Some(ei) = c.e {
        if let Some(eb) = &room.players[ei].body {
            let d_e = hypot(eb.x - c.pos.0, eb.y - c.pos.1);
            let route = route_of(room, c, ei, 30);
            let i = near_route(room, &route, c.pos.0, c.pos.1, 1.5);
            if i >= 2 && d_e > 2.5 && d_e < 8.0 {
                return true;
            }
        }
    }
    if let Some(mi) = c.mine {
        if matches!(c.job, Some(Job::Defend) | Some(Job::Anti)) {
            let mine = &room.map.features[mi];
            let dm = hypot(mine.cx - c.pos.0, mine.cy - c.pos.1);
            let ch = chokes(cx);
            let k = c.pos.1.floor() * room.map.w as f64 + c.pos.0.floor();
            let choke = k >= 0.0 && (k as usize) < ch.len() && ch[k as usize] != 0;
            if dm > 2.5 && dm < 8.0 && choke {
                for f in &c.foes {
                    if f.carrier {
                        continue;
                    }
                    let (d, fs) = (hypot(f.x - c.pos.0, f.y - c.pos.1), hypot(f.vx, f.vy));
                    if d > 3.0 && d < 8.0 && fs > 2.0 && ((c.pos.0 - f.x) * f.vx + (c.pos.1 - f.y) * f.vy) / (d * fs) > 0.7 {
                        return true;
                    }
                }
            }
        }
    }
    false
}

/* ---------- Swap ---------- */

/* botPowers.ts swapWith (622) */
fn swap_with(room: &Room, c: &PCtx) -> Option<usize> {
    let (mut best, mut bd) = (None, f64::INFINITY);
    for f in &c.foes {
        let o = &room.players[f.p];
        /* (powerOf(o.body).can: no ball is in a cannon in the brain's copy) */
        if is_flying(o) {
            continue;
        }
        let d = hypot(f.x - c.pos.0, f.y - c.pos.1);
        if d > POWER.swap_range - 0.2 || d >= bd {
            continue;
        }
        if !line_open(room.map.layer_view(c.fl as i64), c.pos, (f.x, f.y)) {
            continue;
        }
        bd = d;
        best = Some(f.p);
    }
    best
}
/* botPowers.ts wantSwap (635) */
fn want_swap(room: &Room, c: &PCtx) -> bool {
    let Some(oi) = swap_with(room, c) else { return false };
    let o = &room.players[oi];
    let Some(ob) = &o.body else { return false };
    let q = (ob.x, ob.y);
    let me = &room.players[c.me];
    let m = &room.map;
    if me.carrying >= 0 {
        let (Some(fh), Some(mi)) = (&c.f_home, c.mine) else { return false };
        if c.tac < 3 || o.carrying >= 0 {
            return false;
        }
        let mine = &m.features[mi];
        let gain = f_at(room, c, Some(fh), c.pos.0, c.pos.1, mine.cx, mine.cy) - f_at(room, c, Some(fh), q.0, q.1, mine.cx, mine.cy);
        if gain < 6.0 {
            return false;
        }
        return !c.foes.iter().any(|f| f.p != oi && hypot(f.x - q.0, f.y - q.1) < 3.5);
    }
    if Some(oi) == c.e {
        if let (Some(ft), Some(ti)) = (&c.f_them, c.theirs) {
            let th = &m.features[ti];
            let now = f_at(room, c, Some(ft), q.0, q.1, th.cx, th.cy);
            let then = f_at(room, c, Some(ft), c.pos.0, c.pos.1, th.cx, th.cy);
            return then - now >= 5.0 || (now < 5.0 && then - now >= 2.0);
        }
    }
    if mode(m) == "nf" && Some(oi) == c.e {
        if let Some(ft) = &c.f_them {
            let now = f_at(room, c, Some(ft), q.0, q.1, 0.0, 0.0);
            let then = f_at(room, c, Some(ft), c.pos.0, c.pos.1, 0.0, 0.0);
            return then - now >= 5.0;
        }
    }
    if let Some(ti) = c.theirs {
        let tt = &m.features[ti];
        if room.carrier_of(ti).is_none() && matches!(c.job, Some(Job::Attack | Job::Regrab)) && room.flag_lock <= c.t {
            let dq = hypot(q.0 - tt.cx, q.1 - tt.cy);
            let dm = hypot(c.pos.0 - tt.cx, c.pos.1 - tt.cy);
            return dq < 1.4 && dm > 3.5;
        }
    }
    false
}

/* ---------- Grapple ---------- */

/* botPowers.ts hookCast (668): the first wall a hook meets along (ux, uy), within range */
fn hook_cast(room: &Room, c: &PCtx, ux: f64, uy: f64) -> Option<(f64, f64)> {
    let m = room.map.layer_view(c.fl as i64);
    let mut s = 0.3;
    while s <= GRAPPLE_RANGE {
        let (x, y) = (c.pos.0 + ux * s, c.pos.1 + uy * s);
        if solid_at(m, x, y) {
            return Some((x, y));
        }
        s += 0.1;
    }
    None
}

/// botPowers.ts progressFn's answer: how good a spot is for where we're going
enum Prog<'a> {
    /// a gravity map: straight distance to the target, height counting more
    Grav(f64, f64),
    /// a flat map: by the field to (tx, ty)
    Field(&'a Field, f64, f64),
}
impl Prog<'_> {
    fn at(&self, room: &Room, c: &PCtx, x: f64, y: f64) -> f64 {
        match *self {
            Prog::Grav(tx, ty) => -hypot(x - tx, (y - ty) * 1.4),
            Prog::Field(f, tx, ty) => -f_at(room, c, Some(f), x, y, tx, ty),
        }
    }
}
/* botPowers.ts progressFn (678) */
fn progress_fn<'a>(room: &Room, c: &'a PCtx) -> Option<Prog<'a>> {
    if grav(&room.map) {
        let t = c.target?;
        return Some(Prog::Grav(t.x, t.y));
    }
    if c.layered {
        return None;
    }
    if room.players[c.me].carrying >= 0 {
        if let (Some(f), Some(h)) = (c.f_home.as_ref(), c.mine) {
            let h = &room.map.features[h];
            return Some(Prog::Field(f, h.cx, h.cy));
        }
    }
    if matches!(c.job, Some(Job::Attack | Job::Regrab)) {
        if let (Some(f), Some(h)) = (c.f_them.as_ref(), c.theirs) {
            if room.carrier_of(h).is_none() {
                let h = &room.map.features[h];
                return Some(Prog::Field(f, h.cx, h.cy));
            }
        }
    }
    None
}

/* botPowers.ts flight (700): where letting go at (px, py) with (vx0, vy0) takes us: a straight roll (flat) or a throw
   under gravity, until a wall or `secs`; None when it runs into a spike */
fn flight(room: &Room, c: &PCtx, px: f64, py: f64, vx0: f64, vy0: f64, secs: f64) -> Option<(f64, f64)> {
    let g = room.map.gravity;
    let dt = 1.0 / 30.0;
    let m = room.map.layer_view(c.fl as i64);
    let team = room.players[c.me].team;
    let (mut x, mut y, vx, mut vy) = (px, py, vx0, vy0);
    let mut s = 0.0;
    while s < secs {
        vy += g * dt;
        let (nx, ny) = (x + vx * dt, y + vy * dt);
        if solid_at(m, nx + sign(vx) * c.r * 0.8, ny) || solid_at(m, nx, ny + sign(vy) * c.r * 0.8) {
            break;
        }
        x = nx;
        y = ny;
        if bad_spot(room, c, x, y, 0.15, team, false) {
            return None;
        }
        s += dt;
    }
    Some((x, y))
}

/// botPowers.ts swing's best: the best rate (progress per second), its progress and the step it lets go at (-1 none)
#[derive(Clone, Copy, Debug)]
struct Swing {
    gain: f64,
    rate: f64,
    at: i64,
}
/* botPowers.ts swing (720): step the ball round the rope from A (taut at its length, gravity on gravity maps) and score
   letting go at each step; None when the swing itself runs into a spike before any good moment */
#[allow(clippy::too_many_arguments)]
fn swing(room: &Room, c: &PCtx, a: (f64, f64), len: f64, p0: (f64, f64), v0: (f64, f64), prog: &Prog, secs: f64) -> Option<Swing> {
    let g = room.map.gravity;
    let gr = grav(&room.map);
    let dt = 1.0 / 30.0;
    let m = room.map.layer_view(c.fl as i64);
    let team = room.players[c.me].team;
    let (mut x, mut y, mut vx, mut vy) = (p0.0, p0.1, v0.0, v0.1);
    let start = prog.at(room, c, p0.0, p0.1);
    let mut best = Swing { gain: f64::NEG_INFINITY, rate: f64::NEG_INFINITY, at: -1 };
    let fly = if gr { 0.8 } else { 0.5 };
    let mut k: i64 = 0;
    while k as f64 * dt <= secs {
        if k > 0 {
            vy += g * dt;
            x += vx * dt;
            y += vy * dt;
            let (rx, ry) = (x - a.0, y - a.1);
            let d = hypot(rx, ry);
            if d > len {
                // (the rope: back onto the circle, with the outward speed taken off)
                x = a.0 + (rx / d) * len;
                y = a.1 + (ry / d) * len;
                let out = (vx * rx + vy * ry) / d;
                if out > 0.0 {
                    vx -= (rx / d) * out;
                    vy -= (ry / d) * out;
                }
            }
            if solid_at(m, x, y) {
                break;
            }
            if bad_spot(room, c, x, y, 0.2, team, false) {
                return if best.at >= 0 { Some(best) } else { None };
            }
        }
        if let Some(fl) = flight(room, c, x, y, vx, vy, fly) {
            let gain = prog.at(room, c, fl.0, fl.1) - start;
            let rate = gain / (k as f64 * dt + fly);
            if rate > best.rate {
                best = Swing { gain, rate, at: k };
            }
        }
        k += 1;
    }
    Some(best)
}

/* botPowers.ts grappleFire (750): fire a hook now? the swing that beats rolling there (a corner taken at speed, a climb
   on a gravity map); grapplestep: the last pick's aim and GRAPPLE_STEP more each think */
fn grapple_fire(room: &Room, c: &PCtx, st: &mut PowerState) -> Option<Move> {
    let prog = progress_fn(room, c)?;
    let g = grav(&room.map);
    // (rolling on as we are: about top speed along the route)
    let base = if g { room.phys.gravity_max_speed * 0.45 } else { max(room.phys.max_speed, c.sp) * 0.8 };
    if !g && c.sp < room.phys.max_speed * 0.8 {
        return None;
    }
    if g && c.target.is_some_and(|t| t.y > c.pos.1 - 2.0 && (t.x - c.pos.0).abs() < 6.0) {
        return None;
    }
    let all = aims8();
    let step = super::moves::MOVES.grapplestep;
    let last: i32 = if step && c.t - st.aim_at <= 6 { st.aim_best } else { -1 };
    let n: i32 = if step { GRAPPLE_STEP } else { all.len() as i32 };
    let mut best: Option<Move> = None;
    let mut bi: i32 = -1;
    for q in (if last >= 0 { -1 } else { 0 })..n {
        let ai = if q < 0 { last } else if step { (st.aim_next + q) % all.len() as i32 } else { q };
        if q >= 0 && ai == last {
            continue;
        }
        let (ux, uy, keys) = all[ai as usize];
        if g && uy > 0.0 {
            continue;
        }
        let Some(a) = hook_cast(room, c, ux, uy) else { continue };
        let len = max(GRAPPLE_MIN_LEN, hypot(a.0 - c.pos.0, a.1 - c.pos.1));
        if len < 1.4 {
            continue;
        }
        let Some(s) = swing(room, c, a, len, c.pos, c.vel, &prog, 1.6) else { continue };
        if s.at < 4 || s.gain < 3.0 || s.rate < base * 1.25 {
            continue;
        }
        if better(&best, s.rate) {
            best = Some(Move { keys, score: s.rate });
            bi = ai;
        }
    }
    if step {
        st.aim_next = (st.aim_next + n) % all.len() as i32;
        st.aim_best = bi;
        st.aim_at = c.t;
    }
    best
}
fn grapple_let_go(room: &Room, c: &PCtx, st: &PowerState, h: (f64, f64, f64)) -> bool {
    if c.t - st.hook_at > 150 {
        return true;
    }
    let Some(prog) = progress_fn(room, c) else { return true };
    swing(room, c, (h.0, h.1), h.2, c.pos, c.vel, &prog, 0.8).is_none_or(|s| s.at <= 0)
}

/* ---------- team mechanics ---------- */

/* botPowers.ts trySling (797): would the Sling key be pressed for us now (the room's slingPress itself changes nothing a
   bot reads before the next state, so only the asks are kept) */
fn try_sling(cx: &mut Ctx, c: &PCtx, job_of: &dyn Fn(usize) -> Option<(Job, i32)>) -> bool {
    let room: &Room = cx.room;
    let me = &room.players[c.me];
    if !sling_on(room) || c.t < me.sling_ready.unwrap_or(0) || me.carrying >= 0 || is_flying(me) {
        return false;
    }
    let (mut mate, mut md) = (None, f64::INFINITY);
    for (oi, o) in room.players.iter().enumerate() {
        if oi == c.me || o.team != me.team || !o.alive || o.body.as_ref().is_none_or(|b| b.floor as i32 != c.fl) {
            continue;
        }
        let q = o.body.as_ref().unwrap();
        let d = hypot(q.x - c.pos.0, q.y - c.pos.1);
        if d < md {
            md = d;
            mate = Some(oi);
        }
    }
    let Some(mi) = mate else { return false };
    let mb = &room.players[mi];
    let Some(mbody) = &mb.body else { return false };
    if mb.level.is_none() || md > c.r + mbody.radius + SLING_TOUCH - 0.02 {
        return false;
    }
    let q = (mbody.x, mbody.y);
    let m = &room.map;
    let (mut f, mut to): (Option<&Field>, Option<usize>) = (None, None);
    if mb.carrying >= 0 {
        f = c.f_home.as_ref();
        to = c.mine;
    } else if let Some(ti) = c.theirs {
        if room.carrier_of(ti).is_none() && job_of(mi).is_some_and(|j| j.0 == Job::Attack && j.1 == 0) {
            f = c.f_them.as_ref();
            to = c.theirs;
        }
    }
    let (Some(f), Some(to)) = (f, to) else { return false };
    if c.layered {
        return false;
    }
    let to = &m.features[to];
    let now = f_at(room, c, Some(f), q.0, q.1, to.cx, to.cy);
    if now < 6.0 {
        return false;
    }
    if !(md > 1e-6) {
        return false;
    }
    let (nx, ny) = ((q.0 - c.pos.0) / md, (q.1 - c.pos.1) / md);
    let mv = place_vel(cx, mi);
    let wind = SLING_WINDUP / 60.0;
    let along = mv.0 * nx + mv.1 * ny;
    let add = max(0.0, along) + SLING_SPEED - along;
    let from = (q.0 + mv.0 * wind, q.1 + mv.1 * wind);
    if solid_at(m.layer_view(c.fl as i64), from.0, from.1) || bad_spot(room, c, from.0, from.1, 0.3, mb.team, false) {
        return false;
    }
    let Some(end) = throw_end(room, c, from, (mv.0 + nx * add, mv.1 + ny * add), mb.team) else { return false };
    let then = f_at(room, c, Some(f), end.0, end.1, to.cx, to.cy);
    if now - then < 4.0 {
        return false;
    }
    if c.foes.iter().any(|o| hypot(o.x - end.0, o.y - end.1) < 2.5) {
        return false;
    }
    true
}

/* ---------- where to go, for what we hold ---------- */

/* botPowers.ts hint (836): a better target than bot.ts's for what we hold, or None */
fn hint(cx: &mut Ctx, c: &PCtx) -> Option<Target> {
    let room: &Room = cx.room;
    let me = &room.players[c.me];
    let t = c.t;
    let m = &room.map;
    if mode(m) != "ctf" || pu(me, "hunter") > t {
        return None;
    }
    let tt = c.target;
    let carrying = me.carrying >= 0;
    let job = c.job;
    let (mine, theirs) = (c.mine.map(|i| &m.features[i]), c.theirs.map(|i| &m.features[i]));
    /* (bodyguards: room.isPrivate is always true in the brain's copy; room.guardOf from the fields block (fields.rs),
       each ball's guardReady from the powerup block) */
    let guard = guard_on(room);
    let c_body = c.c.and_then(|ci| room.players[ci].body.as_ref());
    if !carrying && (matches!(job, Some(Job::Escort | Job::Attack | Job::Regrab)) || (job == Some(Job::Defend) && c.e.is_none())) && c_body.is_some() && guard {
        let ci = c.c.unwrap();
        let cb = c_body.unwrap();
        let cp = (cb.x, cb.y);
        let fd = &room.fields;
        if !fd.guarded(room.players[ci].id) && t >= room.players[ci].guard_ready.unwrap_or(0) && !fd.linked(me.id) && c.foes.iter().any(|f| hypot(f.x - cp.0, f.y - cp.1) < 6.0) {
            let d_me = hypot(cp.0 - c.pos.0, cp.1 - c.pos.1);
            let mut nearest = true;
            for (oi, o) in room.players.iter().enumerate() {
                if oi == c.me || oi == ci || o.team != me.team || !o.alive || o.body.is_none() || o.carrying >= 0 || fd.linked(o.id) {
                    continue;
                }
                let q = o.body.as_ref().unwrap();
                if hypot(q.x - cp.0, q.y - cp.1) < d_me {
                    nearest = false;
                }
            }
            if nearest && d_me < 8.0 {
                let cv = place_vel(cx, ci);
                if d_me < 2.5 {
                    return Some(mk(cx, cp.0 + cv.0 * 0.2, cp.1 + cv.1 * 0.2, false, true));
                }
                if let Some(fh) = c.f_home.as_ref().filter(|_| !c.layered) {
                    let cs = max(2.5, hypot(cv.0, cv.1));
                    let my = room.phys.max_speed * 0.6;
                    let (mut walked, mut px, mut py) = (0.0, cp.0, cp.1);
                    for k in route_down(m, fh, cp.0, cp.1, 24) {
                        let (x, y) = ((k % m.w) as f64 + 0.5, (k / m.w) as f64 + 0.5);
                        walked += hypot(x - px, y - py);
                        px = x;
                        py = y;
                        if hypot(x - c.pos.0, y - c.pos.1) / my <= walked / cs {
                            let slow = hypot(x - c.pos.0, y - c.pos.1) < 1.5;
                            return Some(mk(cx, x, y, slow, false));
                        }
                    }
                }
                return Some(mk(cx, cp.0 + cv.0 * 0.4, cp.1 + cv.1 * 0.4, false, false));
            }
        }
    }
    if carrying && guard && c.f_home.is_some() && mine.is_some() && !c.layered {
        let (fh, mine) = (c.f_home.as_ref().unwrap(), mine.unwrap());
        let fd = &room.fields;
        if !fd.guarded(me.id) && t >= me.guard_ready.unwrap_or(0) && c.foes.iter().any(|f| hypot(f.x - c.pos.0, f.y - c.pos.1) < 6.0) {
            let here = f_at(room, c, Some(fh), c.pos.0, c.pos.1, mine.cx, mine.cy);
            for (oi, o) in room.players.iter().enumerate() {
                if oi == c.me || o.team != me.team || !o.alive || o.carrying >= 0 || fd.linked(o.id) || o.body.as_ref().is_none_or(|b| b.floor as i32 != c.fl) {
                    continue;
                }
                let q = o.body.as_ref().unwrap();
                if hypot(q.x - c.pos.0, q.y - c.pos.1) > 3.5 || f_at(room, c, Some(fh), q.x, q.y, mine.cx, mine.cy) > here + 0.5 {
                    continue;
                }
                if !c.foes.iter().any(|f| hypot(f.x - q.x, f.y - q.y) < 1.5) {
                    return Some(mk(cx, q.x, q.y, false, true));
                }
            }
        }
    }
    /* the sling: an escort with nobody near our bot carrier gets behind them, to throw them home */
    if !carrying && job == Some(Job::Escort) && sling_on(room) && t >= me.sling_ready.unwrap_or(0) && c_body.is_some() && room.players[c.c.unwrap()].level.is_some() && c.f_home.is_some() && mine.is_some() && !c.layered {
        let cb = c_body.unwrap();
        let cp = (cb.x, cb.y);
        let d_c = hypot(cp.0 - c.pos.0, cp.1 - c.pos.1);
        if d_c < 4.0 && !c.foes.iter().any(|f| hypot(f.x - cp.0, f.y - cp.1) < 6.0) {
            let r = route_down(m, c.f_home.as_ref().unwrap(), cp.0, cp.1, 4);
            if r.len() >= 3 {
                let k = r[2];
                let (gx, gy) = ((k % m.w) as f64 + 0.5 - cp.0, (k / m.w) as f64 + 0.5 - cp.1);
                let gl = {
                    let h = hypot(gx, gy);
                    if h == 0.0 || h.is_nan() { 1.0 } else { h }
                };
                let back = c.r * 2.0 + 0.05;
                let (bx, by) = (cp.0 - (gx / gl) * back, cp.1 - (gy / gl) * back);
                if !solid_at(m.layer_view(c.fl as i64), bx, by) {
                    return Some(mk(cx, bx, by, false, d_c < 2.0));
                }
            }
        }
    }
    /* Repel */
    if pu(me, "repel") > t && !carrying {
        if let Some(mine) = mine {
            if matches!(job, Some(Job::Defend | Job::Anti)) && room.carrier_of(mine.i).is_none() && c.foes.iter().any(|f| !f.carrier && hypot(f.x - mine.cx, f.y - mine.cy) < 6.0) {
                return Some(mk(cx, mine.cx, mine.cy, true, false));
            }
        }
        if let Some(th) = theirs {
            if job == Some(Job::Attack) && room.carrier_of(th.i).is_none() && hypot(th.cx - c.pos.0, th.cy - c.pos.1) < 8.0 {
                return Some(mk(cx, th.cx, th.cy, false, false));
            }
        }
        if let Some(ei) = c.e {
            if room.players[ei].body.is_some() && job == Some(Job::Chase) {
                let route = route_of(room, c, ei, 12);
                let eb = room.players[ei].body.as_ref().unwrap();
                for &k in &route {
                    let (x, y) = ((k % m.w) as f64 + 0.5, (k / m.w) as f64 + 0.5);
                    if hypot(x - eb.x, y - eb.y) >= 3.0 {
                        return Some(mk(cx, x, y, false, false));
                    }
                }
            }
        }
    }
    /* Cloak or Shrink, going for their flag */
    if (pu(me, "invis") > t || pu(me, "shrink") > t) && !carrying && job == Some(Job::Attack) && tt.is_some_and(|x| x.slow) {
        if let Some(th) = theirs {
            if room.carrier_of(th.i).is_none() && hypot(th.cx - c.pos.0, th.cy - c.pos.1) < 8.0 {
                return Some(mk(cx, th.cx, th.cy, false, false));
            }
        }
    }
    /* Cloak: keep off whoever is in the way */
    if pu(me, "invis") > t && tt.is_some() && !c.foes.is_empty() && (carrying || matches!(job, Some(Job::Attack | Job::Regrab))) {
        let tt = tt.unwrap();
        let (tx, ty) = (tt.x - c.pos.0, tt.y - c.pos.1);
        let tl = {
            let h = hypot(tx, ty);
            if h == 0.0 || h.is_nan() { 1.0 } else { h }
        };
        for f in &c.foes {
            if Some(f.p) == c.e {
                continue;
            }
            let (rx, ry) = (f.x - c.pos.0, f.y - c.pos.1);
            let d = hypot(rx, ry);
            let along = (rx * tx + ry * ty) / tl;
            let side = (rx * ty - ry * tx) / tl;
            if d > 4.5 || along < 0.0 || along > tl || side.abs() > POWER.cloak_hide + 0.5 {
                continue;
            }
            let s = if side >= 0.0 { -1.0 } else { 1.0 };
            let off = POWER.cloak_hide + 1.0;
            let (wx, wy) = (f.x + (ty / tl) * s * off, f.y - (tx / tl) * s * off);
            if !solid_at(m.layer_view(c.fl as i64), wx, wy) {
                return Some(mk(cx, wx, wy, false, false));
            }
        }
    }
    /* Magnet */
    if pu(me, "magnet") > t && !carrying {
        if let Some(cb) = c_body {
            let cp = (cb.x, cb.y);
            for f in &c.foes {
                let dc = hypot(f.x - cp.0, f.y - cp.1);
                if dc > 6.0 || hypot(f.x - c.pos.0, f.y - c.pos.1) > POWER.magnet_radius + 1.0 {
                    continue;
                }
                let dd = if dc == 0.0 || dc.is_nan() { 1.0 } else { dc };
                let (wx, wy) = (f.x + ((f.x - cp.0) / dd) * 2.5, f.y + ((f.y - cp.1) / dd) * 2.5);
                if !solid_at(m.layer_view(c.fl as i64), wx, wy) {
                    return Some(mk(cx, wx, wy, false, false));
                }
            }
        }
        for f in &c.foes {
            let d = hypot(f.x - c.pos.0, f.y - c.pos.1);
            if d < 1.8 || d > POWER.magnet_radius - 0.5 {
                continue;
            }
            if hazard_on(room, c, f.x, f.y, c.pos.0 - f.x, c.pos.1 - f.y, 0.0) && !spike_within(room, c, c.pos.0, c.pos.1, 1.6) {
                return Some(mk(cx, c.pos.0, c.pos.1, true, false));
            }
        }
    }
    /* Mine: chasing their carrier from behind, go ahead to a chokepoint on their way home */
    if pu(me, "mine") > t && space_act(room, c.me) == ACT_MINE && c.e.is_some_and(|ei| room.players[ei].body.is_some()) && !carrying && matches!(job, Some(Job::Chase | Job::Defend | Job::Anti)) {
        let ei = c.e.unwrap();
        let eb = room.players[ei].body.as_ref().unwrap();
        let e = (eb.x, eb.y);
        if hypot(e.0 - c.pos.0, e.1 - c.pos.1) > 4.0 {
            let route = route_of(room, c, ei, 40);
            let ch = chokes(cx);
            let v1 = place_vel(cx, ei);
            let v2 = place_vel(cx, ei);
            let es = max(4.0, hypot(v1.0, v2.1));
            let my = room.phys.max_speed * 1.1;
            let (mut walked, mut px, mut py) = (0.0, e.0, e.1);
            for (i, &k) in route.iter().enumerate() {
                let (x, y) = ((k % m.w) as f64 + 0.5, (k / m.w) as f64 + 0.5);
                walked += hypot(x - px, y - py);
                px = x;
                py = y;
                if i >= 4 && ch[k as usize] != 0 && hypot(x - c.pos.0, y - c.pos.1) / my + 0.8 < walked / es {
                    return Some(mk(cx, x, y, false, false));
                }
            }
        }
    }
    /* Grow: as an escort, block the lane between our carrier and their nearest chaser */
    if pu(me, "grow") > t && job == Some(Job::Escort) {
        if let Some(cb) = c_body {
            let cp = (cb.x, cb.y);
            let (mut n, mut nd): (Option<&Foe>, f64) = (None, f64::INFINITY);
            for f in &c.foes {
                let d = hypot(f.x - cp.0, f.y - cp.1);
                if d < nd {
                    nd = d;
                    n = Some(f);
                }
            }
            if let Some(n) = n {
                if nd < 7.0 && nd > 1.5 {
                    let k = min(0.7, 1.6 / nd);
                    return Some(mk(cx, cp.0 + (n.x - cp.0) * k, cp.1 + (n.y - cp.1) * k, false, false));
                }
            }
        }
    }
    None
}

/* ---------- the three things bot.ts asks ---------- */

/// botPowers.ts powerTarget (989): after bot.ts picks its target, maybe a better one for what we hold. `target` is
/// bot.ts's (as these checks read it); the answer is Some(hint) to use instead, or None to keep bot.ts's own.
/// `tac`: the bot's skill tactics; `job`: its team job.
pub fn power_target(cx: &mut Ctx, st: &mut PowerState, me: usize, tac: i32, job: Option<Job>, target: Option<Target>) -> Option<Target> {
    st.target = target;
    let room: &Room = cx.room;
    let mb = &room.players[me];
    if !mb.alive || mb.body.is_none() || mode(&room.map) != "ctf" || tac < 2 {
        return None;
    }
    let t = room.tick;
    if !(pu(mb, "repel") > t || pu(mb, "invis") > t || pu(mb, "shrink") > t || pu(mb, "magnet") > t || pu(mb, "mine") > t || pu(mb, "grow") > t || sling_on(room) || guard_on(room)) {
        return None;
    }
    let c = ctx_of(cx, me, st, tac, job);
    let h = hint(cx, &c);
    if h.is_some() {
        st.target = h;
    }
    h
}

/// botPowers.ts powerKeys (1003): the keys bot.ts worked out, with Space (and a press's aim) decided here.
/// `job_of(i)`: player i's bot's team job and slot (trySling reads a mate's).
pub fn power_keys(cx: &mut Ctx, st: &mut PowerState, me: usize, tac: i32, job: Option<Job>, job_of: &dyn Fn(usize) -> Option<(Job, i32)>, keys: u32) -> u32 {
    let room: &Room = cx.room;
    let mb = &room.players[me];
    if !mb.alive || mb.body.is_none() {
        return keys;
    }
    /* (bot.modeSteered: the modes only, never a flag room) */
    if tac < 1 {
        return keys;
    }
    let t = room.tick;
    let act = space_act(room, me);
    let pw = &mb.body.as_ref().unwrap().pw;
    if pw.frozen > 0.0 {
        return keys;
    }
    let mine_kinds = matches!(act, ACT_DASH | ACT_BLINK | ACT_BRAKE | ACT_MINE | ACT_OIL | ACT_SWAP | ACT_GRAPPLE | ACT_SITTER | ACT_JET | ACT_HEAVY);
    if tac < 2 && act != ACT_BRAKE {
        return keys;
    }
    if tac >= 2 && t % 3 == 0 && mode(&room.map) == "ctf" && sling_on(room) {
        let c0 = ctx_of(cx, me, st, tac, job);
        try_sling(cx, &c0, job_of);
    }
    let mut keys = keys;
    if !mine_kinds {
        if tac >= 2 && matches!(act, ACT_BOMB | ACT_SHOCK | ACT_SLOW) && keys & KEY_ACTION == 0 && (mb.carrying < 0 || act == ACT_SLOW) {
            let kind = if act == ACT_SLOW {
                "slowmo"
            } else if pu(mb, "shock") > t && act == ACT_SHOCK {
                "shock"
            } else if pu(mb, "freeze") > t {
                "freeze"
            } else {
                "blast"
            };
            let end = pu(mb, kind);
            if kind != "blast" && end - t < 20 && end > t {
                let c = ctx_of(cx, me, st, tac, job);
                let r = if kind == "shock" { POWER.shock_radius } else if kind == "slowmo" { POWER.slow_radius } else { POWER.freeze_radius };
                if c.foes.iter().any(|f| hypot(f.x - c.pos.0, f.y - c.pos.1) < r - 0.5) {
                    return keys | KEY_ACTION;
                }
            }
        }
        st.held = keys & KEY_ACTION != 0;
        return keys;
    }
    keys &= !KEY_ACTION;
    if act == ACT_BRAKE {
        if t < st.brake_until || (t % 2 == 0 && {
            let c = ctx_of(cx, me, st, tac, job);
            want_brake(cx.room, &c)
        }) {
            st.brake_until = st.brake_until.max(t + 4);
            st.held = true;
            return keys | KEY_ACTION;
        }
        st.held = false;
        return keys;
    }
    /* Heavy: held through the hit, not pressed */
    if act == ACT_HEAVY {
        if pw.hvy > 0.0 && (t < st.brake_until || (t % 2 == 0 && {
            let c = ctx_of(cx, me, st, tac, job);
            want_heavy(cx.room, &c)
        })) {
            st.brake_until = st.brake_until.max(t + 6);
            st.held = true;
            return keys | KEY_ACTION;
        }
        st.held = false;
        return keys;
    }
    if st.held {
        st.held = false;
        return keys;
    }
    if t < st.look_at {
        return keys;
    }
    st.look_at = t + 2;
    let c = ctx_of(cx, me, st, tac, job);
    let mut press: Option<u32> = None;
    let carrying = mb.carrying >= 0;
    let since = |st: &PowerState, a: u32| t - st.last.iter().find(|e| e.0 == a).map_or(-1_000_000_000, |e| e.1);
    match act {
        ACT_DASH | ACT_BLINK => 'db: {
            if (if act == ACT_DASH { pw.dash } else { pw.blink }) <= 0.0 || pw.dash_cd > 0.0 {
                break 'db;
            }
            let mut mv = if carrying {
                escape(cx, &c, act).or_else(|| if act == ACT_BLINK { shortcut(cx, &c, c.f_home.as_ref(), c.mine, POWER.blink_dist + 1.5) } else { None })
            } else {
                let mut mv = close_in(cx, &c, act);
                if mv.is_none() && act == ACT_BLINK && tac >= 3 && job == Some(Job::Attack) && c.theirs.is_some_and(|ti| room.carrier_of(ti).is_none()) {
                    mv = shortcut(cx, &c, c.f_them.as_ref(), c.theirs, POWER.blink_dist + 2.5);
                }
                mv
            };
            /* Dash charges about to go to waste: use one where we're going anyway, on a clear line */
            if mv.is_none() && act == ACT_DASH && pu(mb, "dash") - t < 50 && c.sp > 2.0 {
                if let Some(tt) = c.target {
                    let (tx, ty) = (tt.x - c.pos.0, tt.y - c.pos.1);
                    let tl = hypot(tx, ty);
                    if tl > 5.0 && (tx * c.vel.0 + ty * c.vel.1) / (tl * c.sp) > 0.95 {
                        let (ux, uy) = (c.vel.0 / c.sp, c.vel.1 / c.sp);
                        let v = dash_vel(room, &c, ux, uy);
                        if !hazard_on(room, &c, c.pos.0, c.pos.1, v.0 * 0.8, v.1 * 0.8, 0.3) && ray_open(room.map.layer_view(c.fl as i64), c.pos.0, c.pos.1, ux, uy, 4.0, c.r) >= 3.5 {
                            mv = Some(Move { keys: 0, score: 0.0 });
                        }
                    }
                }
            }
            press = mv.map(|m| m.keys);
        }
        ACT_MINE => {
            if want_mine(cx, &c) {
                press = Some(keys & DIRS);
            }
        }
        ACT_OIL => {
            if pw.oil > 0.0 && since(st, ACT_OIL) > 40 && want_oil(cx, &c) {
                press = Some(keys & DIRS);
            }
        }
        /* Jet Burst: up toward somewhere above that a jump won't reach (falling short, or stuck under it) */
        ACT_JET => {
            if pw.jet > 0.0 && pw.dash_cd == 0.0 && since(st, ACT_JET) > 20 && c.target.is_some_and(|tt| tt.y < c.pos.1 - 2.2 && (tt.x - c.pos.0).abs() < 4.0) && c.vel.1 > -2.0 {
                press = Some(keys & DIRS);
            }
        }
        ACT_SITTER => {
            if pw.sit > 0.0 && since(st, ACT_SITTER) > 30 && !is_flying(mb) && want_sitter(room, &c) {
                press = Some(keys & DIRS);
            }
        }
        ACT_SWAP => {
            if room.phase != Phase::Countdown && !is_flying(mb) && want_swap(cx.room, &c) {
                press = Some(keys & DIRS);
            }
        }
        ACT_GRAPPLE => {
            if let Some(h) = pw.hook {
                if grapple_let_go(room, &c, st, h) {
                    press = Some(keys & DIRS);
                }
            } else if pw.grapple > 0.0 && pw.dash_cd == 0.0 && since(st, ACT_GRAPPLE) > 30 {
                press = grapple_fire(room, &c, st).map(|m| m.keys);
                if press.is_some() {
                    st.hook_at = t;
                }
            }
        }
        _ => {}
    }
    let Some(pk) = press else { return keys };
    match st.last.iter_mut().find(|e| e.0 == act) {
        Some(e) => e.1 = t,
        None => st.last.push((act, t)),
    }
    st.held = true;
    st.look_at = t + 2;
    (keys & !DIRS) | pk | KEY_ACTION
}

/* botPowers.ts WORTH (1127) */
fn worth(job: Job, kind: &str) -> Option<f64> {
    let tab: &[(&str, f64)] = match job {
        Job::Carry => &[("grip", 3.0), ("dash", 3.0), ("blink", 3.0), ("invis", 3.0), ("repel", 3.0), ("shrink", 2.5), ("light", 2.0), ("blast", 2.0), ("freeze", 2.0), ("shock", 2.0), ("hunter", 2.0), ("swap", 1.5), ("oil", 1.5), ("mine", 1.5), ("sitter", 1.5), ("grapple", 1.0), ("brake", 1.0), ("bouncy", 0.3), ("magnet", 0.0), ("grow", 0.0), ("slowmo", 2.5)],
        Job::Attack => &[("invis", 3.0), ("grip", 2.5), ("dash", 2.5), ("blink", 2.5), ("shrink", 2.5), ("repel", 2.5), ("blast", 2.0), ("freeze", 2.0), ("shock", 2.0), ("hunter", 2.0), ("light", 1.5), ("swap", 1.5), ("grapple", 1.0), ("oil", 1.0), ("brake", 1.0), ("mine", 0.6), ("bouncy", 0.6), ("magnet", 0.5), ("grow", 0.5), ("slowmo", 2.0)],
        Job::Regrab => &[("grip", 2.5), ("invis", 2.5), ("dash", 2.0), ("blink", 2.0), ("shrink", 2.0), ("repel", 2.0), ("blast", 2.0), ("freeze", 2.0), ("shock", 2.0), ("hunter", 2.0), ("swap", 1.5), ("magnet", 0.5), ("grow", 0.5), ("slowmo", 2.0)],
        Job::Chase => &[("hunter", 3.0), ("dash", 3.0), ("magnet", 3.0), ("grip", 2.5), ("blink", 2.5), ("freeze", 2.5), ("shock", 2.5), ("swap", 2.0), ("mine", 1.5), ("oil", 1.5), ("blast", 1.5), ("grow", 1.5), ("light", 1.5), ("brake", 1.0), ("bouncy", 1.0), ("invis", 1.0), ("grapple", 1.0), ("shrink", 0.6), ("repel", 0.3), ("slowmo", 2.5), ("heavy", 2.0)],
        Job::Defend | Job::Anti => &[("grow", 3.0), ("hunter", 3.0), ("mine", 2.5), ("sitter", 2.0), ("freeze", 2.5), ("shock", 2.5), ("blast", 2.0), ("magnet", 2.0), ("oil", 2.0), ("repel", 2.0), ("bouncy", 2.0), ("grip", 2.0), ("brake", 1.5), ("dash", 1.5), ("swap", 1.0), ("blink", 1.0), ("invis", 1.0), ("grapple", 0.6), ("shrink", 0.5), ("light", 0.3), ("slowmo", 2.5), ("heavy", 2.5)],
        Job::Escort => &[("grow", 3.0), ("hunter", 3.0), ("bouncy", 2.5), ("blast", 2.5), ("shock", 2.5), ("freeze", 2.0), ("grip", 2.0), ("dash", 1.5), ("repel", 1.0), ("light", 1.0), ("blink", 1.0), ("swap", 1.0), ("mine", 1.0), ("oil", 1.0), ("magnet", 0.4), ("shrink", 0.5), ("slowmo", 2.0), ("heavy", 2.5)],
        Job::Button => return None,
    };
    tab.iter().find(|e| e.0 == kind).map(|e| e.1)
}
/// botPowers.ts puWorth (1137): what a kind is worth to a job at any level (no job: the attacker's table)
pub fn pu_worth(job: Option<Job>, kind: &str) -> f64 {
    worth(job.unwrap_or(Job::Attack), kind).unwrap_or(1.0)
}
/// botPowers.ts puValue (1141): `as_job` reads that job's table instead of the bot's own
pub fn pu_value(tac: i32, carrying: bool, job: Option<Job>, kind: &str, as_job: Option<Job>) -> f64 {
    if tac < 3 {
        return 1.0;
    }
    let j = as_job.or(if carrying { Some(Job::Carry) } else { job });
    /* (`(job && WORTH[job]?.[kind]) ?? 1`: a worth of 0 stays 0) */
    match j {
        Some(j) => worth(j, kind).unwrap_or(1.0),
        None => 1.0,
    }
}
