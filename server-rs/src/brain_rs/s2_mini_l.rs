//! Mini-games, group L, in the Rust brain (M3): Heavyweights (src/server/minis/groupL.ts HeavyMini and its bots,
//! server/heavyBot.ts HeavyBots; shared/heavyweights.ts), statement for statement.
//! What reaches the brain: the gravity block only (gravBrain.ts GRAV_MINIS: no mode block, modeBrain.ts doesn't list
//! the game), so HeavyMini in the brain's copy runs on the copy's own Room calls: Mini.start at the countdown's end
//! (setup once, then begin: newRound(0), the bots' memories cleared, everyone playing in the round), Mini.joined (a
//! newcomer mid-round is out), left (its round entry goes). Its round data stays the first round's of each game (the
//! room's later rounds never reach the copy) and nobody is out but a newcomer: as the TypeScript copy plays it.
//! The copy is never stepped, so a body has no contacts (physics.ts isGrounded: false) and no ability state (pw.ab
//! undefined: Heavy's meter full, its fuel as 1).
//! (brain-hw) A room that sends Heavyweights' mode block (modeBrain.ts GRAV_BLOCK_MINIS, modebrain.rs) gives the copy
//! its round (the state's data: fromData, the bots' memories cleared when the round's number or go tick changes), who
//! is in it ("x" "i": extraIn), who is out (the state's out), each ball's ability state ("a": Heavy's meter, fuel),
//! and the ground is the gravity block's (groundedNow), as the TypeScript copy plays it since; an older room sends no
//! block, and the copy plays as above.
use super::bot::Skill;
use super::rng::Rng;
use super::consts::{KEY_LEFT, KEY_RIGHT, KEY_UP, TICK_RATE};
use super::jsnum::{floor, hypot, max, min, sign};

fn abs(x: f64) -> f64 {
    x.abs()
}
use super::s2_m3::{cov, live, playing, MiniBase};
use super::view::{is_diag_char, is_solid_char};
use super::world::{Phase, Room};
use serde_json::Value;

/// shared/abilitySets.ts KEY_AB1, ABIL.heavy (accel, fall, meter)
const KEY_AB1: i64 = 32;
const HEAVY_ACCEL: f64 = 0.55;
const HEAVY_FALL: f64 = 0.9;
const HEAVY_METER: f64 = 120.0;
/// shared/heavyweights.ts HW (riseAt, rise, riseSecs, drop)
const RISE_AT: i64 = 15 * 60;
const RISE: f64 = 0.5;
const RISE_SECS: f64 = 20.0;
const DROP: f64 = 3.0;

const DT: f64 = 1.0 / TICK_RATE as f64;
/// heavyBot.ts SIM
const G_ACCEL: f64 = 4.25;
const AIR_ACCEL: f64 = 6.4;
const DRAG: f64 = 0.25;
const AIR_DRAG: f64 = 0.15;
const ROLL: f64 = 0.15;
const JUMP: f64 = 8.4;
const AIR_JUMP: f64 = 8.4;
const AIR_JUMP_RISE: f64 = 4.0;
const CUT: f64 = 4.2;

/// heavyBot.ts LV
#[derive(Clone, Copy)]
struct Lv {
    every: i64,
    horizon: i64,
    air_jump: bool,
    brace: bool,
    slam: bool,
    react: i64,
    miss: f64,
}
const LV: [Lv; 3] = [
    Lv { every: 9, horizon: 40, air_jump: false, brace: false, slam: false, react: 99, miss: 1.0 },
    Lv { every: 5, horizon: 55, air_jump: true, brace: true, slam: true, react: 10, miss: 0.4 },
    Lv { every: 3, horizon: 70, air_jump: true, brace: true, slam: true, react: 5, miss: 0.25 },
];

/// heavyBot.ts Plan: dir, jump ('n' none, 'f' full, 'h' hop, 'd' double), hold
#[derive(Clone, Copy)]
struct Plan {
    dir: i64,
    jump: u8,
    hold: i64,
}
fn plans() -> Vec<Plan> {
    let mut out = vec![];
    for dir in [-1i64, 0, 1] {
        for jump in [b'n', b'f', b'h', b'd'] {
            for hold in [999i64, 12] {
                if !(dir == 0 && hold == 12) && !(jump == b'd' && hold == 12) {
                    out.push(Plan { dir, jump, hold });
                }
            }
        }
    }
    out
}

/// shared/heavyweights.ts HwLedge
#[derive(Clone, Copy, Debug)]
pub struct Ledge {
    pub y: i64,
    pub x0: i64,
    pub x1: i64,
}

/// the grid's char at (x, y) as JS reads row[x] (None past the row)
fn ch(grid: &[Vec<char>], y: usize, x: usize) -> Option<char> {
    grid.get(y).and_then(|r| r.get(x)).copied()
}
fn solid_ch(c: Option<char>) -> bool {
    c.is_some_and(|c| is_solid_char(c) || is_diag_char(c))
}
/// shared/heavyweights.ts hwLedges: runs of solid tiles with open air over them, top to bottom
pub fn hw_ledges(grid: &[Vec<char>]) -> Vec<Ledge> {
    let mut out = vec![];
    for y in 1..grid.len() {
        let len = grid[y].len();
        let mut x0: i64 = -1;
        for x in 0..=len {
            let on = x < len && solid_ch(ch(grid, y, x)) && !solid_ch(ch(grid, y - 1, x));
            if on && x0 < 0 {
                x0 = x as i64;
            }
            if !on && x0 >= 0 {
                out.push(Ledge { y: y as i64, x0, x1: x as i64 - 1 });
                x0 = -1;
            }
        }
    }
    out
}
/// hwBase
fn hw_base(grid: &[Vec<char>]) -> f64 {
    let mut low = 0.0;
    for l in hw_ledges(grid) {
        low = max(low, l.y as f64);
    }
    min(grid.len() as f64 - 0.6, low + DROP)
}
/// hwRate
fn hw_rate(grid: &[Vec<char>]) -> f64 {
    let ledges = hw_ledges(grid);
    if ledges.is_empty() {
        return RISE;
    }
    let top = ledges.iter().map(|l| l.y as f64).fold(f64::INFINITY, min) - 1.0;
    max(RISE, super::jsnum::round(((hw_base(grid) - top) / RISE_SECS) * 100.0) / 100.0)
}
/// hwLine: the line at a tick (tiles from the top)
fn hw_line(d: &HwD, tick: f64) -> f64 {
    if d.rise == 0.0 || d.rise.is_nan() || tick <= d.rise {
        return d.base;
    }
    let v = if d.v == 0.0 || d.v.is_nan() { RISE } else { d.v };
    d.base - ((tick - d.rise) / TICK_RATE as f64) * v
}

/// heavyBot.ts MapInfo (one per map)
struct MapInfo {
    ledges: Vec<Ledge>,
    dist: Vec<Vec<f64>>,
    next: Vec<Vec<i64>>,
    grid: Vec<Vec<char>>,
    w: i64,
    h: i64,
}
impl MapInfo {
    fn of(room: &Room) -> MapInfo {
        let m = &room.map;
        let ledges = hw_ledges(&m.grid);
        let n = ledges.len();
        let inf = 1e9;
        let mut dist: Vec<Vec<f64>> = (0..n).map(|i| (0..n).map(|j| if i == j { 0.0 } else { inf }).collect()).collect();
        let mut next: Vec<Vec<i64>> = (0..n).map(|i| (0..n).map(|j| if i == j { i as i64 } else { -1 }).collect()).collect();
        for i in 0..n {
            for j in 0..n {
                if i == j {
                    continue;
                }
                let (a, b) = (ledges[i], ledges[j]);
                let up = (a.y - b.y) as f64;
                let gap = if b.x0 > a.x1 { (b.x0 - a.x1 - 1) as f64 } else if a.x0 > b.x1 { (a.x0 - b.x1 - 1) as f64 } else { -1.0 };
                let ok;
                if up > 0.0 {
                    ok = up <= 5.0 && if gap >= 0.0 { gap <= if up <= 3.0 { 5.0 - up * 0.3 } else { 3.0 } } else { a.x0 < b.x0 - 1 || a.x1 > b.x1 + 1 };
                } else if up == 0.0 {
                    ok = gap <= 5.0;
                } else {
                    let fall = -up;
                    let off = |ex: f64| if ex >= b.x0 as f64 && ex <= (b.x1 + 1) as f64 { 0.0 } else { min(abs(ex - b.x0 as f64), abs(ex - (b.x1 + 1) as f64)) };
                    ok = min(off(a.x0 as f64), off((a.x1 + 1) as f64)) <= 1.5 + fall * 0.4 || (gap >= 0.0 && gap <= 5.0 + fall * 0.4);
                }
                if !ok {
                    continue;
                }
                dist[i][j] = if abs(up) <= 1.0 && gap <= 0.0 { 0.5 } else { 1.0 + max(0.0, up) * 0.4 + max(0.0, gap) * 0.15 };
                next[i][j] = j as i64;
            }
        }
        for k in 0..n {
            for i in 0..n {
                for j in 0..n {
                    if dist[i][k] + dist[k][j] < dist[i][j] {
                        dist[i][j] = dist[i][k] + dist[k][j];
                        next[i][j] = next[i][k];
                    }
                }
            }
        }
        MapInfo { ledges, dist, next, grid: m.grid.clone(), w: m.w as i64, h: m.h as i64 }
    }
    /// 0 open, 1 square, or the diagonal's corner char code
    fn solid(&self, x: i64, y: i64) -> u32 {
        if x < 0 || y < 0 || x >= self.w || y >= self.h {
            return 1;
        }
        match ch(&self.grid, y as usize, x as usize) {
            Some(c) if is_diag_char(c) => c as u32,
            Some(c) => is_solid_char(c) as u32,
            // (m.grid[y][x] undefined: isSolidChar(undefined) is true)
            None => 1,
        }
    }
}

/// the ledge a ball at (x, y) is on or just over (-1: none near)
fn ledge_at(info: &MapInfo, x: f64, y: f64, r: f64) -> i64 {
    let (mut best, mut bd) = (-1i64, 2.2);
    for (i, l) in info.ledges.iter().enumerate() {
        if x < l.x0 as f64 - 0.4 || x > l.x1 as f64 + 1.4 {
            continue;
        }
        let d = l.y as f64 - (y + r);
        if d > -0.6 && d < bd {
            bd = d;
            best = i as i64;
        }
    }
    best
}

/// closest point on tile (tx, ty) of kind k to p (square, or a corner's triangle)
fn closest(k: u32, tx: f64, ty: f64, px: f64, py: f64) -> (f64, f64) {
    let cx = max(tx, min(tx + 1.0, px));
    let cy = max(ty, min(ty + 1.0, py));
    if k == 1 {
        return (cx, cy);
    }
    let c = char::from_u32(k).unwrap_or('3');
    let v: [(f64, f64); 3] = match c {
        '7' => [(tx, ty), (tx + 1.0, ty), (tx, ty + 1.0)],
        '9' => [(tx, ty), (tx + 1.0, ty), (tx + 1.0, ty + 1.0)],
        '1' => [(tx, ty), (tx + 1.0, ty + 1.0), (tx, ty + 1.0)],
        _ => [(tx + 1.0, ty), (tx + 1.0, ty + 1.0), (tx, ty + 1.0)],
    };
    let cross = |a: (f64, f64), b: (f64, f64)| (b.0 - a.0) * (py - a.1) - (b.1 - a.1) * (px - a.0);
    let (s0, s1, s2) = (cross(v[0], v[1]), cross(v[1], v[2]), cross(v[2], v[0]));
    if (s0 >= 0.0 && s1 >= 0.0 && s2 >= 0.0) || (s0 <= 0.0 && s1 <= 0.0 && s2 <= 0.0) {
        return (px, py);
    }
    let (mut best, mut bd) = ((v[0].0, v[0].1), f64::INFINITY);
    for i in 0..3 {
        let (a, b) = (v[i], v[(i + 1) % 3]);
        let (ex, ey) = (b.0 - a.0, b.1 - a.1);
        let t = max(0.0, min(1.0, ((px - a.0) * ex + (py - a.1) * ey) / (ex * ex + ey * ey)));
        let (qx, qy) = (a.0 + ex * t, a.1 + ey * t);
        let d = (qx - px) * (qx - px) + (qy - py) * (qy - py);
        if d < bd {
            bd = d;
            best = (qx, qy);
        }
    }
    best
}

#[derive(Clone, Copy)]
struct SimBall {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    g: bool,
    air: bool,
    up: bool,
    rising: bool,
    cd: f64,
    meter: f64,
}
#[derive(Clone, Copy)]
struct SimFoe {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    hit: bool,
}
/// heavyBot.ts BotSt
#[derive(Clone, Debug)]
pub struct BotSt {
    pub at: i64,
    pub plan: i64,
    pub keys: Vec<i64>,
    pub foe: u8,
    pub heavy_until: i64,
    /// '' back charge over
    pub tactic: u8,
    pub tactic_until: i64,
    pub threat_at: i64,
    pub threat_seen: i64,
    pub brace_miss: bool,
}
#[derive(Clone, Copy)]
struct Goal {
    x: f64,
    y: f64,
    l: i64,
    charge: bool,
}

/// HwData's parts the bots read (the line): rise, base, v; s (go), r (the round), ph ('gap': gap)
#[derive(Clone, Copy, Debug)]
struct HwD {
    r: f64,
    gap: bool,
    s: f64,
    rise: f64,
    base: f64,
    v: f64,
}

/// a ball's jump state (Player.jump: physics.ts JumpState) as the gravity block left it
#[derive(Clone, Copy, Debug, Default)]
struct Jump {
    air: bool,
    up: bool,
    rising: bool,
    cooldown: f64,
}

/// HeavyMini of the brain's copy, with its HeavyBots and the balls' jump states
pub struct Hw {
    pub base: MiniBase,
    d: HwD,
    /// who was in this round (a Map: id -> team, insertion order)
    in_it: Vec<(u8, u8)>,
    st: Vec<(u8, BotSt)>,
    info: Option<MapInfo>,
    jumps: Vec<(u8, Jump)>,
    plans: Vec<Plan>,
    /// the world's gravity (createWorld: Vec2(0, map.gravity))
    gravity: f64,
    /// each ball's ability state's fuel (Heavy's meter) from the block's "a", in the players' order; a ball not listed
    /// has none (pw.ab undefined)
    fuel: Vec<(u8, f64)>,
    /// groundedNow for the bot thinking now (the gravity block's word; the copy's body touches nothing)
    ground: bool,
}

impl Hw {
    /// HeavyMini as the copy's Room makes it (d's first value; setup comes with the first start)
    pub fn new(room: &Room) -> Hw {
        Hw {
            base: MiniBase::default(),
            d: HwD { r: 0.0, gap: false, s: 0.0, rise: 0.0, base: 0.0, v: RISE },
            in_it: vec![],
            st: vec![],
            info: None,
            jumps: vec![],
            plans: plans(),
            gravity: room.map.gravity,
            fuel: vec![],
            ground: false,
        }
    }

    /// gravBrain.ts gravFromState: each listed ball's jump state (a ball the copy doesn't have is passed over)
    pub fn grav_in(&mut self, room: &Room, balls: &[(u8, u8, u8, u16)]) {
        // (a ball that left: its jump goes with its object)
        self.jumps.retain(|j| room.players.iter().any(|p| p.id == j.0));
        for &(id, flags, _tri, cd) in balls {
            if !room.players.iter().any(|p| p.id == id && p.body.is_some()) {
                continue;
            }
            let j = Jump { air: flags & 8 != 0, up: flags & 16 != 0, rising: flags & 32 != 0, cooldown: cd as f64 };
            match self.jumps.iter_mut().find(|e| e.0 == id) {
                Some(e) => e.1 = j,
                None => self.jumps.push((id, j)),
            }
        }
    }
    fn jump_of(&self, id: u8) -> Jump {
        self.jumps.iter().find(|e| e.0 == id).map_or(Jump::default(), |e| e.1)
    }

    /// HeavyMini.setup: the round data from the map (base, v); wins and the rest are the room's
    fn setup(&mut self, room: &Room) {
        self.in_it.clear();
        self.d = HwD { r: 0.0, gap: false, s: 0.0, rise: 0.0, base: hw_base(&room.map.grid), v: hw_rate(&room.map.grid) };
    }

    /// Mini.brainIn with HeavyMini's fromData and extraIn (brain-hw): the round as the state's data has it, the bots'
    /// memories cleared when its number or go tick changed (newRound clears them in the room), who is in it ("x" "i"),
    /// who is out and on (MiniBase), and each ball's ability state from "a" (modeFromState: listed or none)
    /// no mode block heard (powerBrain.ts powerFromState): a ball the Thrusters headings (kind 10) or the powerup block's
    /// ability part (kind 11, bits 4096 and 8192) lists has newAb's state (its fuel THRUST_FUEL), the others none
    pub fn power_fuel(&mut self, room: &Room, a: Option<&[u8]>, rows: &[super::s2_modes::PowerRow]) {
        let heads = super::s2_abil::heads_of(a);
        let listed = |id: u8| heads.iter().any(|e| e.0 == id) || rows.iter().rev().find(|r| r.id == id).is_some_and(|r| r.m & (4096 | 8192) != 0);
        self.fuel = room.players.iter().filter(|p| p.body.is_some() && listed(p.id)).map(|p| (p.id, crate::room::abilities::THRUST_FUEL)).collect();
    }

    pub fn brain_in(&mut self, room: &Room, b: &Value) {
        let m = &b["s"];
        let r = self.base.brain_in(room.phase, m);
        if r.setup {
            self.setup(room);
        }
        // (fromData: a round with a number)
        let d = &m["data"];
        if let Some(rn) = d["r"].as_f64() {
            let num = |k: &str| d[k].as_f64().unwrap_or(f64::NAN);
            let s = num("s");
            // ((d.r !== this.d.r || d.s !== this.d.s): NaN never equals)
            if rn != self.d.r || s != self.d.s {
                self.st.clear();
            }
            self.d = HwD { r: rn, gap: d["ph"].as_str() == Some("gap"), s, rise: num("rise"), base: num("base"), v: num("v") };
        }
        // (extraIn: the round's balls, a Map of [id, team])
        if let Some(i) = b["x"]["i"].as_array() {
            self.in_it = i.iter().filter_map(|e| Some((e.get(0)?.as_f64()? as u8, e.get(1)?.as_f64().unwrap_or(0.0) as u8))).collect();
        }
        // (modeFromState: every ball with a body gets its row's state, or none)
        if let Some(a) = b["a"].as_array() {
            self.fuel = a.iter().filter_map(|e| Some((e.get(0)?.as_f64()? as u8, e.get(1)?["fuel"].as_f64().unwrap_or(f64::NAN)))).filter(|e| room.players.iter().any(|p| p.id == e.0 && p.body.is_some())).collect();
        }
    }

    /// Mini.start at the countdown's end: prepare (setup), on, then begin: newRound(0)
    pub fn start(&mut self, room: &mut Room) {
        if self.base.start() {
            self.setup(room);
        }
        // (newRound(0): outs cleared, everyone playing in the round, the go and the rise from now, the bots' memories cleared)
        let t = room.tick as f64;
        self.base.outs.clear();
        self.in_it = playing(room).map(|i| (room.players[i].id, room.players[i].team)).collect();
        self.d.r += 1.0;
        self.d.gap = false;
        self.d.s = t;
        self.d.rise = t + RISE_AT as f64;
        self.st.clear();
    }

    /// Mini.joined's outNow
    pub fn joined(&mut self, id: u8) {
        if !self.base.outs.contains(&(id as i64)) {
            self.base.outs.push(id as i64);
        }
    }
    /// HeavyMini.left: its round entry goes (Mini.left's points and the rounds won are the room's)
    pub fn left(&mut self, id: u8) {
        self.in_it.retain(|e| e.0 != id);
    }

    /// HeavyMini.spawnAt's null: on, counting, a round begun (d.r > 0) and its phase 'go' (the copy's always is)
    pub fn round_on(&self, room: &Room) -> bool {
        self.base.on && self.d.r > 0.0 && !self.d.gap && matches!(room.phase, Phase::Playing | Phase::Overtime)
    }

    fn in_it_has(&self, id: u8) -> bool {
        self.in_it.iter().any(|e| e.0 == id)
    }

    /// HeavyMini.botKeys(me) (groupL.ts:248): None is undefined (no body)
    /// `ground`: groundedNow for this ball (heavyBot.ts: the gravity block's word in the copy; before brain-hw the copy's
    /// body's own, always false)
    pub fn bot_keys(&mut self, room: &Room, rng: &mut Rng, me: usize, sk: &Skill, ground: bool) -> Option<i64> {
        self.ground = ground;
        let p = &room.players[me];
        p.body.as_ref()?;
        if room.phase == Phase::Countdown || !self.base.on {
            cov(8);
            return Some(0);
        }
        if !self.in_it_has(p.id) || !self.base.in_round(p.id) {
            cov(9);
            return Some(0);
        }
        if !self.d.gap && (room.tick as f64) < self.d.s {
            cov(10);
            return Some(0);
        }
        let teams = crate::room::rules::value(&room.rules, "hwTeams") != 0.0;
        let foes: Vec<usize> = live(room)
            .filter(|&o| {
                let q = &room.players[o];
                o != me && self.in_it_has(q.id) && self.base.in_round(q.id) && (!teams || q.team != p.team)
            })
            .collect();
        Some(self.keys(room, rng, me, &foes, sk))
    }

    /// HeavyBots.keys (heavyBot.ts:157)
    fn keys(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], sk: &Skill) -> i64 {
        let mp = &room.players[me];
        let Some(b) = mp.body.as_ref() else { return 0 };
        if self.info.is_none() {
            self.info = Some(MapInfo::of(room));
        }
        let lv = LV[if sk.tactics >= 2 { 2 } else if sk.tactics == 1 { 1 } else { 0 }];
        let id = mp.id;
        if !self.st.iter().any(|e| e.0 == id) {
            self.st.push((id, BotSt { at: -999, plan: -1, keys: vec![], foe: 0, heavy_until: 0, tactic: b' ', tactic_until: 0, threat_at: 0, threat_seen: 0, brace_miss: false }));
        }
        let mut st = self.st.iter().find(|e| e.0 == id).unwrap().1.clone();
        let k = self.keys_st(room, rng, me, foes, lv, &mut st, (b.x, b.y, b.vx, b.vy));
        self.st.iter_mut().find(|e| e.0 == id).unwrap().1 = st;
        k
    }

    #[allow(clippy::too_many_arguments)]
    fn keys_st(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], lv: Lv, st: &mut BotSt, pv: (f64, f64, f64, f64)) -> i64 {
        let info = self.info.take().unwrap();
        let k = self.keys_on(room, rng, me, foes, lv, st, pv, &info);
        self.info = Some(info);
        k
    }

    #[allow(clippy::too_many_arguments)]
    fn keys_on(&mut self, room: &Room, rng: &mut Rng, me: usize, foes: &[usize], lv: Lv, st: &mut BotSt, pv: (f64, f64, f64, f64), info: &MapInfo) -> i64 {
        let t = room.tick;
        let r = room.phys.ball_radius;
        let (qx, qy, vx, vy) = pv;
        // (pw.ab: none in the copy)
        // (pw.ab: the block's "a" row for this ball, none when not listed or no block)
        let ab_fuel: Option<f64> = self.fuel.iter().find(|e| e.0 == room.players[me].id).map(|e| e.1);
        let grounded = self.ground;
        let g = self.gravity;
        let pos = |i: usize| {
            let b = room.players[i].body.as_ref().unwrap();
            (b.x, b.y, b.vx, b.vy)
        };

        // the foe: near, nearer its drop the better, kept a while
        let (mut foe, mut fs): (Option<usize>, f64) = (None, f64::INFINITY);
        for &o in foes {
            let (ox, oy, _, _) = pos(o);
            let ol = ledge_at(info, ox, oy, r);
            let edge = if ol >= 0 {
                let l = info.ledges[ol as usize];
                min(ox - l.x0 as f64, (l.x1 + 1) as f64 - ox)
            } else {
                0.0
            };
            let score = abs(ox - qx) + abs(oy - qy) * 1.5 + min(edge, 6.0) * 1.2 + if room.players[o].id == st.foe { -3.0 } else { 0.0 };
            if score < fs {
                fs = score;
                foe = Some(o);
            }
        }
        st.foe = foe.map_or(0, |o| room.players[o].id);

        // ---- Heavy ----
        let mut heavy = false;
        let my_l = ledge_at(info, qx, qy, r);
        if let Some(fo) = foe {
            let (fx, fy, fvx, fvy) = pos(fo);
            let (dx, dy) = (fx - qx, fy - qy);
            let d = hypot(dx, dy);
            let closing = -((fvx - vx) * dx + (fvy - vy) * dy) / if d == 0.0 || d.is_nan() { 1.0 } else { d };
            // (a hit about to land, ours or theirs)
            if d < 2.4 && closing > 1.5 && abs(dy) < 1.2 {
                let ours = vx * sign(dx) > 1.2;
                // (bracing: the foe comes at us from the inside, our drop behind us)
                let mut brace = false;
                if lv.brace && my_l >= 0 {
                    let l = info.ledges[my_l as usize];
                    let back = if dx > 0.0 { qx - l.x0 as f64 } else { (l.x1 + 1) as f64 - qx };
                    if back < 5.0 {
                        if st.threat_at == 0 || t - st.threat_seen > 30 {
                            st.threat_at = t;
                            st.brace_miss = rng.random() < lv.miss;
                            cov(11);
                        }
                        st.threat_seen = t;
                        brace = !st.brace_miss && t - st.threat_at >= lv.react;
                    }
                }
                if brace {
                    cov(12);
                }
                if ours {
                    cov(13);
                }
                if ours || brace {
                    heavy = true;
                }
            }
            // (landing on a foe below)
            if lv.slam && !grounded && vy > 0.5 && dy > 0.6 && dy < 4.0 && abs(dx) < 1.1 {
                cov(14);
                heavy = true;
            }
        }
        if heavy {
            st.heavy_until = t + 6;
        }
        heavy = t < st.heavy_until && ab_fuel.unwrap_or(1.0) > 0.0;

        // ---- movement: plan every few ticks, follow the plan between ----
        let step = t - st.at;
        if step >= lv.every || step >= st.keys.len() as i64 || st.plan < 0 {
            cov(15);
            let goal = self.goal(room, me, st, foe, info, r);
            let (mut best, mut bs, mut best_keys) = (-1i64, f64::NEG_INFINITY, vec![]);
            let jump = self.jump_of(room.players[me].id);
            let start = SimBall { x: qx, y: qy, vx, vy, g: grounded, air: jump.air || grounded, up: jump.up, rising: jump.rising, cd: jump.cooldown, meter: ab_fuel.unwrap_or(HEAVY_METER) };
            let fo = foe.map(|o| {
                let (x, y, vx, vy) = pos(o);
                SimFoe { x, y, vx, vy, hit: false }
            });
            for i in 0..self.plans.len() {
                let p = self.plans[i];
                let (keys, score) = self.run(room, p, start, fo, info, r, g, lv.horizon, lv.air_jump, heavy, goal);
                // (no hopping about for nothing: a jump is for another ledge, over a foe or out of trouble)
                let hop = if p.jump != b'n' && grounded && goal.l == my_l && st.tactic != b'o' { 5.0 } else { 0.0 };
                let s = score + if i as i64 == st.plan { 2.0 } else { 0.0 } - hop;
                if s > bs {
                    bs = s;
                    best = i as i64;
                    best_keys = keys;
                }
            }
            st.plan = best;
            st.keys = best_keys;
            st.at = t;
        }
        let ix = min((t - st.at) as f64, st.keys.len() as f64 - 1.0);
        let k = if ix >= 0.0 { st.keys.get(ix as usize).copied().unwrap_or(0) } else { 0 };
        k | if heavy { KEY_AB1 } else { 0 }
    }

    /// HeavyBots.goal: where it wants to be, and the ledge it's on (sets the bot's tactic)
    fn goal(&self, room: &Room, me: usize, st: &mut BotSt, foe: Option<usize>, info: &MapInfo, r: f64) -> Goal {
        let b = room.players[me].body.as_ref().unwrap();
        let (qx, qy) = (b.x, b.y);
        let my_l = ledge_at(info, qx, qy, r);
        let line_at = |n: i64| hw_line(&self.d, (room.tick + n) as f64);
        // (the line coming up under our ledge within 4 s: the highest ledge we can get to)
        let soon = line_at(4 * TICK_RATE);
        let all: Vec<usize> = (0..info.ledges.len()).collect();
        let safe: Vec<usize> = all.iter().copied().filter(|&i| info.ledges[i].y as f64 - r - 0.5 < soon - 1.0).collect();
        if my_l >= 0 && info.ledges[my_l as usize].y as f64 - r > soon - 1.5 {
            let (mut best, mut bd) = (-1i64, f64::INFINITY);
            for &o in if !safe.is_empty() { &safe } else { &all } {
                let d = (if my_l >= 0 { info.dist[my_l as usize][o] } else { 0.0 }) * 10.0 - (soon - info.ledges[o].y as f64) * 0.5;
                if d < bd {
                    bd = d;
                    best = o as i64;
                }
            }
            if best >= 0 {
                cov(16);
                let l = info.ledges[best as usize];
                return Goal { x: (l.x0 + l.x1 + 1) as f64 / 2.0, y: l.y as f64 - r, l: best, charge: false };
            }
        }
        let Some(fo) = foe else {
            cov(17);
            let mut best = 0usize;
            for i in 0..info.ledges.len() {
                if info.ledges[i].x1 - info.ledges[i].x0 > info.ledges[best].x1 - info.ledges[best].x0 {
                    best = i;
                }
            }
            let l = info.ledges[best];
            return Goal { x: (l.x0 + l.x1 + 1) as f64 / 2.0, y: l.y as f64 - r, l: best as i64, charge: false };
        };
        let fb = room.players[fo].body.as_ref().unwrap();
        let (fx, fy) = (fb.x, fb.y);
        let fl = ledge_at(info, fx, fy, r);
        if fl < 0 {
            // (the foe is in the air: hold our ground, a little toward it)
            cov(18);
            let l = if my_l >= 0 { info.ledges[my_l as usize] } else { info.ledges[0] };
            return Goal { x: max(l.x0 as f64 + 1.5, min(l.x1 as f64 - 0.5, fx)), y: l.y as f64 - r, l: if my_l >= 0 { my_l } else { 0 }, charge: false };
        }
        let l = info.ledges[fl as usize];
        let mid = (l.x0 + l.x1 + 1) as f64 / 2.0;
        if fl == my_l {
            let push = {
                let s = sign(fx - qx);
                if s == 0.0 || s.is_nan() {
                    1.0
                } else {
                    s
                }
            };
            let theirs = if push > 0.0 { (l.x1 + 1) as f64 - fx } else { fx - l.x0 as f64 };
            let behind = if push > 0.0 { qx - l.x0 as f64 } else { (l.x1 + 1) as f64 - qx };
            let dist = abs(fx - qx);
            let speed = b.vx * push;
            let t = room.tick;
            if theirs > behind + 1.5 && behind < 4.0 {
                st.tactic = b'o';
                cov(19);
                return Goal { x: max(l.x0 as f64 + 0.8, min(l.x1 as f64 + 0.2, fx + push * 2.0)), y: l.y as f64 - r, l: fl, charge: false };
            }
            if st.tactic == b'b' && (t > st.tactic_until || dist > 5.5 || behind < 2.2) {
                st.tactic = b'c';
            } else if st.tactic != b'b' && st.tactic != b'c' {
                st.tactic = b'c';
            }
            if st.tactic == b'c' && dist < 2.6 && speed < 2.0 && behind > 3.0 && t > st.tactic_until {
                st.tactic = b'b';
                st.tactic_until = t + 75;
            }
            if st.tactic == b'b' {
                cov(20);
                return Goal { x: qx - push * min(5.0, behind - 2.0), y: l.y as f64 - r, l: fl, charge: false };
            }
            cov(21);
            return Goal { x: fx + push * 0.6, y: fy, l: fl, charge: true };
        }
        // (another ledge: onto it, on the foe's inner side)
        cov(22);
        let side = if fx < mid { 1.0 } else { -1.0 };
        Goal { x: max(l.x0 as f64 + 0.8, min(l.x1 as f64 + 0.2, fx + side * 1.6)), y: l.y as f64 - r, l: fl, charge: false }
    }

    /// HeavyBots.run: one plan run ahead, its keys tick by tick and its score
    #[allow(clippy::too_many_arguments)]
    fn run(&self, room: &Room, p: Plan, s0: SimBall, f0: Option<SimFoe>, info: &MapInfo, r: f64, g: f64, horizon: i64, air_jump: bool, heavy: bool, goal: Goal) -> (Vec<i64>, f64) {
        let mut s = s0;
        let mut f = f0;
        let mut keys: Vec<i64> = vec![];
        let (mut hit_bonus, mut near_line) = (0.0, f64::INFINITY);
        let max_v = room.phys.gravity_max_speed;
        let t0 = room.tick;
        for i in 0..horizon {
            // the keys: the plan's, then the recovery's
            let (mut dir, mut up) = (0i64, false);
            if i < p.hold {
                dir = p.dir;
                up = match p.jump {
                    b'f' => i < 40,
                    b'h' => i < 3,
                    b'd' => i < 30 || (i > 31 && i < 60),
                    _ => false,
                };
            } else if s.g {
                // brake to a stop, back from the edge
                let l = ledge_at(info, s.x, s.y, r);
                let lo = if l >= 0 { (info.ledges[l as usize].x0 + 1) as f64 } else { s.x };
                let hi = if l >= 0 { info.ledges[l as usize].x1 as f64 } else { s.x };
                if s.x < lo {
                    dir = 1;
                } else if s.x > hi {
                    dir = -1;
                } else if abs(s.vx) > 0.5 {
                    dir = if s.vx > 0.0 { -1 } else { 1 };
                }
            } else {
                // in the air: for the nearest ledge we can land on, the air jump when falling past its height
                let (mut tx, mut ty, mut bd) = (s.x, 1e9, f64::INFINITY);
                for l in &info.ledges {
                    let top = l.y as f64 - r;
                    if top < s.y - 3.0 {
                        continue;
                    }
                    let cx = max(l.x0 as f64 + 0.7, min(l.x1 as f64 + 0.3, s.x + s.vx * 0.3));
                    let d = abs(cx - s.x) + max(0.0, s.y - top) * 2.0 + max(0.0, top - s.y) * 0.3;
                    if d < bd {
                        bd = d;
                        tx = cx;
                        ty = top;
                    }
                }
                dir = if tx > s.x + 0.25 { 1 } else if tx < s.x - 0.25 { -1 } else { 0 };
                up = if air_jump && s.air && s.vy > 1.0 && s.y > ty - 1.2 && !s.up { true } else { s.rising && s.up };
            }
            keys.push((if dir < 0 { KEY_LEFT } else if dir > 0 { KEY_RIGHT } else { 0 }) | if up { KEY_UP } else { 0 });
            let hv = heavy && i < 10 && s.meter > 0.0;
            if hv {
                s.meter -= 1.0;
            }
            // sideways
            let acc = (if s.g { G_ACCEL } else { AIR_ACCEL }) * if hv { HEAVY_ACCEL } else { 1.0 };
            if dir != 0 && s.vx * (dir as f64) < max_v {
                s.vx += dir as f64 * acc * DT;
            }
            s.vx -= s.vx * (if s.g { DRAG } else { AIR_DRAG }) * DT;
            if s.g && dir == 0 && s.vx != 0.0 && !s.vx.is_nan() {
                s.vx -= sign(s.vx) * min(abs(s.vx), ROLL * DT);
            }
            // jumps
            if s.cd > 0.0 {
                s.cd -= 1.0;
            }
            let press = up && !s.up;
            if up && s.g && s.cd == 0.0 {
                s.vy = -JUMP;
                s.cd = 12.0;
                s.rising = true;
                s.g = false;
            } else if press && !s.g && s.air && s.vy > -AIR_JUMP_RISE {
                s.vy -= AIR_JUMP;
                s.air = false;
                s.cd = 12.0;
                s.rising = true;
            }
            if s.rising {
                if s.vy >= 0.0 {
                    s.rising = false;
                } else if !up && s.vy < -CUT {
                    s.vy = -CUT;
                    s.rising = false;
                }
            }
            s.up = up;
            s.vy += g * (if hv { 1.0 + HEAVY_FALL } else { 1.0 }) * DT;
            s.vy -= s.vy * AIR_DRAG * DT;
            s.x += s.vx * DT;
            s.y += s.vy * DT;
            // the tiles (the loops' ends are read anew each time round, as the JavaScript's are)
            s.g = false;
            let mut ty = floor(s.y - r);
            while ty <= floor(s.y + r) {
                let mut tx = floor(s.x - r);
                while tx <= floor(s.x + r) {
                    let k = info.solid(tx as i64, ty as i64);
                    if k != 0 {
                        let c = closest(k, tx, ty, s.x, s.y);
                        let (dx, dy) = (s.x - c.0, s.y - c.1);
                        let d = hypot(dx, dy);
                        if !(d >= r || d < 1e-6) {
                            let (nx, ny) = (dx / d, dy / d);
                            s.x += nx * (r - d);
                            s.y += ny * (r - d);
                            let vn = s.vx * nx + s.vy * ny;
                            if vn < 0.0 {
                                s.vx -= vn * nx;
                                s.vy -= vn * ny;
                            }
                            if ny < -0.6 {
                                s.g = true;
                                s.air = true;
                            }
                        }
                    }
                    tx += 1.0;
                }
                ty += 1.0;
            }
            // the foe: moves on as it goes; a hit takes most of our speed and counts by the speed it lands with
            if let Some(fo) = f.as_mut() {
                fo.x += fo.vx * DT;
                fo.y += fo.vy * DT;
                let (dx, dy) = (fo.x - s.x, fo.y - s.y);
                let d = hypot(dx, dy);
                if d < r * 2.0 && d > 1e-6 {
                    let (nx, ny) = (dx / d, dy / d);
                    let rel = (s.vx - fo.vx) * nx + (s.vy - fo.vy) * ny;
                    if rel > 0.0 {
                        if !fo.hit && goal.charge {
                            hit_bonus = max(hit_bonus, rel * if hv { 9.0 } else { 6.0 });
                        }
                        fo.hit = true;
                        let keep = if hv { 0.3 } else { 0.15 };
                        s.vx -= rel * nx * (1.0 - keep);
                        s.vy -= rel * ny * (1.0 - keep);
                        fo.vx += rel * nx * if hv { 0.75 } else { 0.5 };
                    }
                    s.x = fo.x - nx * r * 2.0;
                    s.y = fo.y - ny * r * 2.0;
                }
            }
            // under the line (as it will be then) or off the map's bottom: out
            let line = hw_line(&self.d, (t0 + i) as f64);
            near_line = min(near_line, line - s.y);
            if s.y >= line - 0.1 || s.y > (info.h - 1) as f64 {
                return (keys, -10000.0 + i as f64 * 10.0);
            }
        }
        // where it ends
        let mut score = hit_bonus;
        if near_line < 2.0 {
            score -= (2.0 - near_line) * 15.0;
        }
        let el = ledge_at(info, s.x, s.y, r);
        if el < 0 {
            score -= if s.g { 20.0 } else { 120.0 };
        } else {
            let l = info.ledges[el as usize];
            // how far from the edge it's heading for, after the stop its speed needs
            let stop = (s.vx * s.vx) / (2.0 * 4.9);
            let edge = if s.vx > 0.0 { (l.x1 + 1) as f64 - s.x } else { s.x - l.x0 as f64 };
            let rm = min(edge - stop, min(s.x - l.x0 as f64, (l.x1 + 1) as f64 - s.x) + 0.5);
            if rm < 1.2 {
                score -= (1.2 - rm) * 30.0;
            }
            if !s.g {
                score -= 6.0;
            }
            // toward the goal: hops first, then along the ledge
            let hops = info.dist[el as usize][goal.l as usize];
            if hops >= 1e8 {
                score -= 60.0;
            } else if el != goal.l {
                let nx = info.next[el as usize][goal.l as usize];
                let n = info.ledges[nx as usize];
                let aim = if n.y < l.y && n.x0 <= l.x1 && n.x1 >= l.x0 {
                    if abs(s.x - (n.x0 as f64 - 0.8)) < abs(s.x - (n.x1 as f64 + 1.8)) {
                        n.x0 as f64 - 0.8
                    } else {
                        n.x1 as f64 + 1.8
                    }
                } else if n.x0 > l.x1 {
                    l.x1 as f64 + 0.3
                } else if n.x1 < l.x0 {
                    l.x0 as f64 + 0.7
                } else {
                    (n.x0 + n.x1 + 1) as f64 / 2.0
                };
                score -= hops * 12.0 + abs(s.x - aim) * 1.2;
            } else {
                score -= abs(s.x - goal.x) * 1.5;
            }
        }
        (keys, score)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plans_are_the_typescript_list() {
        // (3 dirs x 4 jumps x 2 holds, less dir 0 held 12 (4) and the double held 12 (2 more: dir -1 and 1))
        assert_eq!(plans().len(), 24 - 4 - 2);
    }
    #[test]
    fn ledges_of_a_small_grid() {
        let g: Vec<Vec<char>> = ["#....#", "#....#", "#.##.#", "######"].iter().map(|r| r.chars().collect()).collect();
        let l = hw_ledges(&g);
        assert_eq!(l.len(), 3);
        assert_eq!((l[0].y, l[0].x0, l[0].x1), (2, 2, 3));
    }
}
