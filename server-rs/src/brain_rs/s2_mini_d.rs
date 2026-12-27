//! Mini-games, group D, in the Rust brain (minis/groupD.ts statement for statement): Hockey, as the brain's copy of the
//! room plays it (setup, begin, fromData, extraIn, botTarget, and the puck botKick.ts kicks: kickBody, kickSeen, hold),
//! Curling on its stones and Bowling on its pins (the map's crates, as the props block in their extra puts them), and
//! Cannon wars (each side's core in a fort of glass; Siege's cannon tiles are scope 1's top-down cannons, B1b). The
//! shared Mini parts are s2_mini.rs's.
use serde_json::Value;

use super::bot::{Bot, Ctx, Target};
use super::consts::{PHYS, TICK_RATE};
use super::consts::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use super::jsnum::{hypot, max, min};
use super::rng::Rng;
use super::s2_mini::{lane_spots, pt, tgt, Core, Game, LaneOpts, Pt};
use super::s2_mini_props::PropsState;
use super::view::FeatType;
use super::w3shared::{is_solid_char, tile};
use super::world::{Level, Phase, Room};

/// the ids proven end to end against the TypeScript twin (s2_mini.rs plays)
pub const PROVEN: &[&str] = &["hockey", "curling", "bowling", "cannons"];

pub fn make(id: &str) -> Option<Box<dyn Game>> {
    Some(match id {
        "hockey" => Box::new(Hockey::default()),
        "curling" => Box::new(Curling::default()),
        "bowling" => Box::new(Bowling::default()),
        "cannons" => Box::new(CannonWars::default()),
        _ => return None,
    })
}

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap_or(f64::NAN)
}
fn or1(x: f64) -> f64 {
    if x == 0.0 || x.is_nan() {
        1.0
    } else {
        x
    }
}
fn pos(room: &Room, i: usize) -> (f64, f64) {
    let b = room.players[i].body.as_ref().unwrap();
    (b.x, b.y)
}
fn other_team(t: u8) -> u8 {
    if t == 1 {
        2
    } else if t == 2 {
        1
    } else {
        t
    }
}
/// zoneMid(room, team): the middle of a team's end zone
fn zone_mid(room: &Room, team: u8) -> Pt {
    let zs: Vec<(f64, f64)> = room.map.features.iter().filter(|f| f.kind == FeatType::Endzone && f.team == team).map(|f| (f.cx, f.cy)).collect();
    let n = or1(zs.len() as f64);
    pt(zs.iter().fold(0.0, |a, f| a + f.0) / n, zs.iter().fold(0.0, |a, f| a + f.1) / n)
}
/// behind(thing, goal, by): a spot behind `thing`, on the far side from `goal`
fn behind(thing: Pt, goal: Pt, by: f64) -> Pt {
    let (dx, dy) = (goal.x - thing.x, goal.y - thing.y);
    let l = or1(hypot(dx, dy));
    pt(thing.x - (dx / l) * by, thing.y - (dy / l) * by)
}
/// pushTarget(me, thing, goal, reach): line up behind it first, then drive through it
fn push_target(cx: &mut Ctx, me: usize, thing: Pt, goal: Pt, reach: f64) -> Target {
    let q = pos(cx.room, me);
    let (gx, gy) = (goal.x - thing.x, goal.y - thing.y);
    let gl = or1(hypot(gx, gy));
    let (ux, uy) = (gx / gl, gy / gl);
    let along = (thing.x - q.0) * ux + (thing.y - q.1) * uy;
    let off_s = (q.0 - thing.x) * -uy + (q.1 - thing.y) * ux;
    let off = off_s.abs();
    if along > 0.2 && off < reach * 0.55 {
        return tgt(cx, thing.x + ux * 0.8 + uy * off_s * 1.2, thing.y + uy * 0.8 - ux * off_s * 1.2, false, true);
    }
    let b = behind(thing, goal, reach + 0.9);
    if along < 0.0 && off < reach + 0.6 {
        let side = if (q.0 - thing.x) * -uy + (q.1 - thing.y) * ux >= 0.0 { 1.0 } else { -1.0 };
        return tgt(cx, b.x + -uy * side * (reach + 0.8), b.y + ux * side * (reach + 0.8), false, false);
    }
    let direct = hypot(b.x - q.0, b.y - q.1) < 3.0;
    tgt(cx, b.x, b.y, false, direct)
}
fn map_get(m: &[(u8, f64)], k: u8) -> Option<f64> {
    m.iter().find(|e| e.0 == k).map(|e| e.1)
}
fn map_set(m: &mut Vec<(u8, f64)>, k: u8, v: f64) {
    match m.iter_mut().find(|e| e.0 == k) {
        Some(e) => e.1 = v,
        None => m.push((k, v)),
    }
}

/// HOCKEY_PUSH: how many of a team's field players push the puck
const HOCKEY_PUSH: usize = 3;

#[derive(Default)]
pub struct Hockey {
    /// the puck spot (marks' puck, else the middle); None until the map is read
    spot: Option<Pt>,
    hold_until: f64,
    /// the puck body: where and how fast (place() and extraIn set it)
    pub puck: (f64, f64, f64, f64),
    /// the puck as its bots read it (kickSeen)
    pub seen: (f64, f64, f64, f64),
    /// each ball's kickAt (the block's k: a kick in the last KICK.cd ticks)
    pub kick_at: Vec<(u8, i64)>,
    /// each bot's run-up ('back': true), when it began backing off, the keeper and striker by team (Maps)
    run: Vec<(u8, bool)>,
    back_at: Vec<(u8, f64)>,
    keeper_id: Vec<(u8, f64)>,
    striker_id: Vec<(u8, f64)>,
}
impl Hockey {
    fn spot_of(&mut self, room: &Room) -> Pt {
        *self.spot.get_or_insert_with(|| {
            let ps = room.map.def["marks"].as_array().into_iter().flatten().find(|m| m["k"].as_str() == Some("puck")).map(|m| pt(num(&m["x"]), num(&m["y"])));
            ps.unwrap_or(pt(room.map.w as f64 / 2.0, room.map.h as f64 / 2.0))
        })
    }
    /// place(): the puck back on its spot, still
    fn place(&mut self, room: &Room) {
        let s = self.spot_of(room);
        self.puck = (s.x, s.y, 0.0, 0.0);
    }
    /// hold(me): the line-up hold
    pub fn hold(&self, room: &Room) -> bool {
        (room.tick as f64) < self.hold_until
    }
}
impl Game for Hockey {
    /// botKick.ts kickKeys on a Hockey map: the puck is the mode's (kickBody), its speed as the step left it (kickSeen),
    /// no kick in the line-up hold (hold); S2-C's kick_keys_on does the rest
    fn kick_keys(&self, cx: &mut Ctx, me: usize, keys: i64) -> Option<i64> {
        let md = super::s2_modes::Modes { kick_at: self.kick_at.clone(), ..Default::default() };
        let hold = self.hold(cx.room);
        super::s2_mini::cov("Hockey.kick_keys.1");
        Some(super::s2_rally::kick_keys_on(cx, &md, me, keys, Some((self.puck.0, self.puck.1)), Some((self.seen.2, self.seen.3)), hold))
    }
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        // (the constructor made the puck on its spot; setup places it there)
        self.place(room);
        self.hold_until = 0.0;
    }
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.place(room);
    }
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        self.hold_until = if d["hold"].is_null() { 0.0 } else { num(&d["hold"]) };
    }
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        if let Some(p) = x["p"].as_array() {
            let (px, py, vx, vy) = (num(&p[0]), num(&p[1]), num(&p[2]), num(&p[3]));
            self.seen = (px, py, vx, vy);
            self.puck = (px, py, vx, vy);
        }
        let mut k: Vec<(u8, i64)> = vec![];
        for e in x["k"].as_array().into_iter().flatten() {
            let id = e[0].as_u64().unwrap_or(0) as u8;
            let t = e[1].as_f64().unwrap_or(0.0) as i64;
            match k.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = t,
                None => k.push((id, t)),
            }
        }
        // (every ball's kickAt: the block's, undefined for the rest)
        self.kick_at = room.players.iter().filter_map(|p| k.iter().find(|e| e.0 == p.id).copied()).collect();
    }
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        let tick = room.tick as f64;
        if room.phase == Phase::Countdown || tick < self.hold_until {
            super::s2_mini::cov("Hockey.bot_target.1");
            return Some(None);
        }
        let s = self.seen;
        let (p, v) = (pt(s.0, s.1), pt(s.2, s.3));
        let puck = pt(p.x + v.x * 0.25, p.y + v.y * 0.25);
        let team = mp.team;
        let mine = zone_mid(room, team);
        let theirs = zone_mid(room, other_team(team));
        let mut mates: Vec<usize> = c.live(room).into_iter().filter(|&o| room.players[o].team == team).collect();
        let d_own = |o: usize| {
            let q = pos(room, o);
            hypot(q.0 - mine.x, q.1 - mine.y)
        };
        let mut keeper: Option<usize> = None;
        if mates.len() > 1 {
            super::team::js_sort(&mut mates, |a, b| d_own(a) - d_own(b));
            keeper = Some(mates[0]);
        }
        // (BB_KEEPER_LIVE: on)
        if let Some(k) = keeper {
            let want = map_get(&self.keeper_id, team);
            let cur = mates.iter().copied().find(|&o| Some(room.players[o].id as f64) == want);
            let mut kk = k;
            if let Some(cu) = cur {
                if d_own(cu) < d_own(k) + 3.0 {
                    kk = cu;
                }
            }
            keeper = Some(kk);
            map_set(&mut self.keeper_id, team, room.players[kk].id as f64);
        }
        let our_half = (puck.x - mine.x).abs() < (puck.x - theirs.x).abs();
        if keeper == Some(me) && our_half {
            super::s2_mini::cov("Hockey.bot_target.2");
            return Some(Some(tgt(cx, mine.x + (puck.x - mine.x) * 0.3, mine.y + (puck.y - mine.y) * 0.3, false, false)));
        }
        if keeper == Some(me) {
            super::s2_mini::cov("Hockey.bot_target.3");
            return Some(Some(tgt(cx, mine.x + (puck.x - mine.x) * 0.22, mine.y + (puck.y - mine.y) * 0.22, false, false)));
        }
        // (spreading: BOT_FLAGS.spread on, and the copy turns no team's off)
        {
            let field: Vec<usize> = mates.iter().copied().filter(|&o| Some(o) != keeper).collect();
            if field.len() >= 2 {
                let d_p = |o: usize| {
                    let q = pos(room, o);
                    hypot(q.0 - puck.x, q.1 - puck.y)
                };
                let mut striker = field[0];
                for &o in &field {
                    if d_p(o) < d_p(striker) {
                        striker = o;
                    }
                }
                let want = map_get(&self.striker_id, team);
                if let Some(cu) = field.iter().copied().find(|&o| Some(room.players[o].id as f64) == want) {
                    if d_p(cu) < d_p(striker) + 2.0 {
                        striker = cu;
                    }
                }
                map_set(&mut self.striker_id, team, room.players[striker].id as f64);
                let mut rest: Vec<usize> = field.iter().copied().filter(|&o| o != striker).collect();
                super::team::js_sort(&mut rest, |a, b| {
                    let x = d_p(a) - d_p(b);
                    if x != 0.0 && !x.is_nan() {
                        x
                    } else {
                        room.players[a].id as f64 - room.players[b].id as f64
                    }
                });
                let mut pushers = vec![striker];
                pushers.extend(rest);
                pushers.truncate(HOCKEY_PUSH);
                if !pushers.contains(&me) {
                    let wings: Vec<usize> = field.iter().copied().filter(|o| !pushers.contains(o)).collect();
                    let spots = lane_spots(puck, theirs, wings.len(), &LaneOpts { ahead: 3.0, gap: 3.5, stagger: 2.0, skip_center: true });
                    if let Some(sp) = c.claim(room, &format!("wing{team}"), me, &wings, &spots, 2.5) {
                        super::s2_mini::cov("Hockey.bot_target.4");
                        return Some(Some(tgt(cx, sp.x, sp.y, false, false)));
                    }
                }
            }
        }
        let reach = PHYS.puck_radius + PHYS.ball_radius;
        let room = cx.room;
        let mb = room.players[me].body.as_ref().unwrap();
        let q = (mb.x, mb.y);
        let mv = (mb.vx, mb.vy);
        let d = hypot(q.0 - p.x, q.1 - p.y);
        let id = room.players[me].id;
        let mut back = self.run.iter().find(|e| e.0 == id).is_some_and(|e| e.1);
        if !back && d < reach + 0.25 && hypot(v.x, v.y) < 0.8 && hypot(mv.0, mv.1) < 1.5 {
            back = true;
            map_set(&mut self.back_at, id, tick);
        }
        let start = behind(puck, theirs, reach + 2.8);
        let stuck = is_solid_char(Some(tile(&room.map, start.x.floor() as i64, start.y.floor() as i64).unwrap_or('#'))) || tick - map_get(&self.back_at, id).unwrap_or(0.0) > TICK_RATE as f64;
        if back && (stuck || hypot(start.x - q.0, start.y - q.1) < 1.0) {
            back = false;
        }
        match self.run.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = back,
            None => self.run.push((id, back)),
        }
        if back {
            super::s2_mini::cov("Hockey.bot_target.5");
            return Some(Some(tgt(cx, start.x, start.y, false, false)));
        }
        super::s2_mini::cov("Hockey.bot_target.6");
        Some(Some(push_target(cx, me, puck, theirs, reach)))
    }
}

// ---------------------------------------------------------------- Curling

/// shared/minis/groupD.ts SHEET: the built-in Sheet's houses and their radius
const SHEET_HOUSE: [(f64, f64); 2] = [(7.0, 10.0), (37.0, 10.0)];
const SHEET_R: f64 = 3.2;

/// Stones (the map's crates) on an ice sheet; a house at each end
#[derive(Default)]
pub struct Curling {
    props: PropsState,
}
impl Curling {
    /// houseOf(team): its target (Mode pieces, marksOf(def, 'target', team)[0]), else Sheet's
    fn house_of(room: &Room, team: u8) -> Pt {
        let k = if team == 1 { 0 } else { 1 };
        let t = room.map.def["marks"].as_array().into_iter().flatten().find(|m| m["k"].as_str() == Some("target") && m["team"].as_f64() == Some((k + 1) as f64));
        match t {
            Some(m) => pt(num(&m["x"]), num(&m["y"])),
            None => pt(SHEET_HOUSE[k].0, SHEET_HOUSE[k].1),
        }
    }
}
impl Game for Curling {
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.props.reset(room);
    }
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.props.reset(room);
    }
    /// extraIn(x): propsIn
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        self.props.take(room, x);
    }
    fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.props.touching(id)
    }
    /// one bot a team clears the other house, the rest bring the nearest loose stone home
    fn bot_target(&mut self, c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown {
            super::s2_mini::cov("Curling.bot_target.countdown");
            return Some(None);
        }
        let q = pos(room, me);
        let home = Curling::house_of(room, mp.team);
        let theirs = Curling::house_of(room, other_team(mp.team));
        let stones: Vec<(f64, f64, f64)> = self.props.crates(room).iter().map(|(_, l)| (l.x, l.y, hypot(l.vx, l.vy))).collect();
        let reach = 0.5 + PHYS.ball_radius;
        // (one clearer a team: its last bot, with three or more on the team)
        let mut team: Vec<usize> = c.live(room).into_iter().filter(|&o| room.players[o].team == mp.team && room.players[o].is_bot()).collect();
        super::team::js_sort(&mut team, |a, b| room.players[a].id as f64 - room.players[b].id as f64);
        if team.len() >= 3 && team.last() == Some(&me) {
            let mut in2: Vec<(f64, f64, f64)> = stones.iter().copied().filter(|s| hypot(s.0 - theirs.x, s.1 - theirs.y) < SHEET_R + 0.3).collect();
            if !in2.is_empty() {
                super::team::js_sort(&mut in2, |a, b| hypot(a.0 - q.0, a.1 - q.1) - hypot(b.0 - q.0, b.1 - q.1));
                let s = in2[0];
                // (knock it out the far side, away from their house's middle)
                let away = pt(s.0 + (s.0 - theirs.x) * 3.0 + 0.01, s.1 + (s.1 - theirs.y) * 3.0);
                super::s2_mini::cov("Curling.bot_target.clear");
                return Some(Some(push_target(cx, me, pt(s.0, s.1), away, reach)));
            }
        }
        // (not one jammed in a corner, and not one already sliding in)
        let (w, h) = (room.map.w as f64, room.map.h as f64);
        let mut loose: Vec<(f64, f64, f64)> = stones
            .iter()
            .copied()
            .filter(|s| {
                let d = hypot(s.0 - home.x, s.1 - home.y);
                d > SHEET_R - 0.6 && !(d < 6.5 && s.2 > 0.7) && !((s.0 < 2.2 || s.0 > w - 2.2) && (s.1 < 2.2 || s.1 > h - 2.2))
            })
            .collect();
        if loose.is_empty() {
            super::s2_mini::cov("Curling.bot_target.home");
            return Some(Some(tgt(cx, home.x, home.y, false, false)));
        }
        super::team::js_sort(&mut loose, |a, b| hypot(a.0 - q.0, a.1 - q.1) + hypot(a.0 - home.x, a.1 - home.y) * 0.5 - (hypot(b.0 - q.0, b.1 - q.1) + hypot(b.0 - home.x, b.1 - home.y) * 0.5));
        let s = loose[0];
        super::s2_mini::cov("Curling.bot_target.bring");
        Some(Some(push_target(cx, me, pt(s.0, s.1), home, reach)))
    }
}

// ---------------------------------------------------------------- Bowling

/// shared/minis/groupD.ts ALLEY and BOWL (the numbers the bots read)
const ALLEY_LANES: usize = 8;
const ALLEY_STRIDE: f64 = 8.0;
const ALLEY_FOUL_Y: f64 = 19.0;
const ALLEY_START_Y: f64 = 25.5;
const ALLEY_HEAD_Y: f64 = 10.6;
const BOWL_FRAMES: usize = 5;
const BOWL_ROLL: f64 = (10 * TICK_RATE) as f64;
/// Math.round(0.4 * TICK_RATE)
const BOWL_PLACE: f64 = 24.0;
const BOWL_MOVED: f64 = 0.55;
const BOWL_TURNED: f64 = 0.45;

/// laneMid(k)
fn lane_mid(k: i64) -> f64 {
    k as f64 * ALLEY_STRIDE + 4.5
}
/// laneAt(x): the lane a point is in (-1: a wall)
fn lane_at(x: f64) -> i64 {
    let k = (x / ALLEY_STRIDE).floor();
    if k >= 0.0 && k < ALLEY_LANES as f64 && x - k * ALLEY_STRIDE > 1.0 {
        k as i64
    } else {
        -1
    }
}
/// setterSpot(k, n)
fn setter_spot(k: i64, n: usize) -> (f64, f64) {
    (k as f64 * ALLEY_STRIDE + 1.75 + (n % 5) as f64 * 1.25, 1.5 + (n / 5) as f64)
}
/// bowlNext(rolls): (frame, ball, fresh, done)
fn bowl_next(rolls: &[f64]) -> (usize, usize, bool, bool) {
    let mut i = 0;
    for f in 0..BOWL_FRAMES - 1 {
        if i >= rolls.len() {
            return (f, 0, true, false);
        }
        if rolls[i] >= 10.0 {
            i += 1;
            continue;
        }
        if i + 1 >= rolls.len() {
            return (f, 1, false, false);
        }
        i += 2;
    }
    let r = &rolls[i.min(rolls.len())..];
    let f = BOWL_FRAMES - 1;
    if r.is_empty() {
        return (f, 0, true, false);
    }
    if r.len() == 1 {
        return (f, 1, r[0] >= 10.0, false);
    }
    if r.len() == 2 && (r[0] >= 10.0 || r[0] + r[1] >= 10.0) {
        return (f, 2, if r[0] >= 10.0 { r[1] >= 10.0 } else { true }, false);
    }
    (f, 0, true, true)
}
/// the bot's level as botLevelOf reads it in a mini-game (an Expert plays Elite) and its AIM_NOISE
fn aim_noise(bot: &Bot) -> f64 {
    match bot.level {
        Level::Trainee => 0.8,
        Level::Rookie => 0.55,
        Level::Regular => 0.32,
        Level::Elite | Level::Expert => 0.18,
    }
}

#[derive(Clone, Debug)]
struct Lane {
    k: i64,
    ids: Vec<u8>,
    up: usize,
    ph: String,
    end: f64,
    pins: Vec<usize>,
    standing: Vec<usize>,
    /// a Set (insertion order)
    swept: Vec<usize>,
    start: Pt,
}
/// a pin: its home and lane, and its number in the lane
#[derive(Clone, Copy, Debug)]
struct Pin {
    i: usize,
    hx: f64,
    hy: f64,
    ha: f64,
    lane: i64,
    n: usize,
}

/// Real frames on lanes of their own (the Alley), or one shared lane on any other map
#[derive(Default)]
pub struct Bowling {
    props: PropsState,
    /// None until the map is read (the constructor's crates)
    pins: Option<Vec<Pin>>,
    alley: bool,
    lanes: Vec<Lane>,
    lane_of: Vec<(u8, i64)>,
    rolls: Vec<(u8, Vec<f64>)>,
    holds: Vec<(u8, f64)>,
    started: bool,
    /// each bot's aim: (id, roll, x, go)
    aim: Vec<(u8, usize, f64, f64)>,
}
impl Bowling {
    /// the constructor: isAlley, and the pins by contraption index (each crate's home, lane and number in its lane)
    fn init(&mut self, room: &Room) {
        if self.pins.is_some() {
            return;
        }
        self.alley = room.map.def["id"].as_str() == Some("mini-alley");
        let mut count: Vec<(i64, usize)> = vec![];
        let mut out = vec![];
        for (i, lv) in self.props.crates(room) {
            let lane = if self.alley { lane_at(lv.hx) } else { 0 };
            if lane < 0 {
                continue;
            }
            let n = count.iter().find(|c| c.0 == lane).map_or(0, |c| c.1);
            match count.iter_mut().find(|c| c.0 == lane) {
                Some(c) => c.1 = n + 1,
                None => count.push((lane, n + 1)),
            }
            out.push(Pin { i, hx: lv.hx, hy: lv.hy, ha: lv.ha, lane, n });
        }
        self.pins = Some(out);
    }
    fn pin(&self, i: usize) -> Option<Pin> {
        self.pins.as_ref().and_then(|p| p.iter().find(|q| q.i == i).copied())
    }
    fn lane_pins(&self, k: i64) -> Vec<usize> {
        self.pins.as_ref().map_or(vec![], |p| p.iter().filter(|q| q.lane == k).map(|q| q.i).collect())
    }
    /// startOf(k): where lane k's rolls start
    fn start_of(&self, room: &Room, k: i64) -> Pt {
        if self.alley {
            return pt(lane_mid(k), ALLEY_START_Y);
        }
        let m = &room.map;
        let sp: Vec<usize> = m.spawns_of(1).unwrap_or(&[]).iter().chain(m.spawns_of(2).unwrap_or(&[]).iter()).copied().collect();
        match sp.first() {
            Some(&f) => pt(m.features[f].cx, m.features[f].cy),
            None => pt(m.w as f64 / 2.0, m.h as f64 - 3.0),
        }
    }
    fn lane_idx(&self, k: i64) -> Option<usize> {
        self.lanes.iter().position(|l| l.k == k)
    }
    fn lane_of_id(&self, id: u8) -> Option<i64> {
        self.lane_of.iter().find(|e| e.0 == id).map(|e| e.1)
    }
    fn rolls_of(&self, id: u8) -> Vec<f64> {
        self.rolls.iter().find(|e| e.0 == id).map_or(vec![], |e| e.1.clone())
    }
    fn done(&self, id: u8) -> bool {
        bowl_next(&self.rolls_of(id)).3
    }
    fn set_hold(&mut self, id: u8, v: f64) {
        match self.holds.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = v,
            None => self.holds.push((id, v)),
        }
    }
    /// held(p): on the line, waiting a turn, or while the pins settle
    fn held(&self, room: &Room, id: u8) -> bool {
        self.holds.iter().find(|e| e.0 == id).is_some_and(|e| e.1 < 0.0 || (room.tick as f64) < e.1)
    }
    fn make_lane(&mut self, room: &Room, k: i64) -> usize {
        let pins = self.lane_pins(k);
        let l = Lane { k, ids: vec![], up: 0, ph: "done".into(), end: 0.0, standing: pins.clone(), pins, swept: vec![], start: self.start_of(room, k) };
        match self.lane_idx(k) {
            Some(j) => {
                self.lanes[j] = l;
                j
            }
            None => {
                self.lanes.push(l);
                self.lanes.len() - 1
            }
        }
    }
    /// laneFor(p, block): a lane for a new bowler
    fn lane_for(&mut self, room: &Room, id: u8, block: Option<(usize, usize)>) -> usize {
        if let Some(have) = self.lane_of_id(id) {
            if let Some(j) = self.lane_idx(have) {
                return j;
            }
        }
        let mut k = 0i64;
        if self.alley {
            match block {
                Some((from, i)) if from + i < ALLEY_LANES => k = (from + i) as i64,
                _ => {
                    let mut order: Vec<i64> = (0..ALLEY_LANES as i64).collect();
                    super::team::js_sort(&mut order, |a, b| {
                        let d = (a as f64 - 3.5).abs() - (b as f64 - 3.5).abs();
                        if d != 0.0 {
                            d
                        } else {
                            (a - b) as f64
                        }
                    });
                    let n_of = |x: i64| self.lane_idx(x).map_or(0, |j| self.lanes[j].ids.len());
                    k = match order.iter().copied().find(|&x| n_of(x) == 0) {
                        Some(x) => x,
                        None => {
                            super::team::js_sort(&mut order, |a, b| n_of(a) as f64 - n_of(b) as f64);
                            order[0]
                        }
                    };
                }
            }
        }
        let j = match self.lane_idx(k) {
            Some(j) => j,
            None => self.make_lane(room, k),
        };
        self.lanes[j].ids.push(id);
        match self.lane_of.iter_mut().find(|e| e.0 == id) {
            Some(e) => e.1 = k,
            None => self.lane_of.push((id, k)),
        }
        if !self.rolls.iter().any(|e| e.0 == id) {
            self.rolls.push((id, vec![]));
        }
        j
    }
    /// isDown(i, l): swept, or off its spot, or turned
    fn is_down(&mut self, room: &Room, i: usize, j: usize) -> bool {
        if self.lanes[j].swept.contains(&i) {
            return true;
        }
        let Some(p) = self.pin(i) else { return false };
        let Some(lv) = self.props.live(room).get(i).copied() else { return false };
        let h = std::f64::consts::PI / 2.0;
        let mut da = (lv.a - p.ha).abs() % h;
        da = min(da, h - da);
        hypot(lv.x - p.hx, lv.y - p.hy) >= BOWL_MOVED || da >= BOWL_TURNED
    }
    /// rack(l): every pin of the lane back on its spot
    fn rack(&mut self, room: &Room, j: usize) {
        let pins = self.lanes[j].pins.clone();
        for &i in &pins {
            let Some(p) = self.pin(i) else { continue };
            if let Some(lv) = self.props.live(room).get_mut(i) {
                (lv.x, lv.y, lv.a, lv.vx, lv.vy) = (p.hx, p.hy, p.ha, 0.0, 0.0);
            }
        }
        self.lanes[j].swept.clear();
        self.lanes[j].standing = pins;
    }
    /// sweep(l): the pins that are down go to the pinsetter (a custom map: they stay where they lie)
    fn sweep(&mut self, room: &Room, j: usize) {
        let pins = self.lanes[j].pins.clone();
        for &i in &pins {
            if self.lanes[j].swept.contains(&i) || !self.is_down(room, i, j) {
                continue;
            }
            self.lanes[j].swept.push(i);
            if !self.alley {
                continue;
            }
            let Some(p) = self.pin(i) else { continue };
            let (x, y) = setter_spot(self.lanes[j].k, p.n);
            if let Some(lv) = self.props.live(room).get_mut(i) {
                (lv.x, lv.y, lv.a, lv.vx, lv.vy) = (x, y, p.ha, 0.0, 0.0);
            }
        }
        let l = &mut self.lanes[j];
        l.standing = l.pins.iter().copied().filter(|i| !l.swept.contains(i)).collect();
    }
    /// botKeys' `l.standing.filter((i) => !this.isDown(i, l)).map((i) => this.pinAt.get(i)!.body.getPosition())`: the
    /// standing pins still up, where the copy has them. The numbers are the room's (its block); a pin the copy's list
    /// lacks (a copy without the map's crates: brain-degrade's floor once panicked here) is skipped, never indexed
    fn up_pins(&mut self, room: &Room, standing: &[usize], j: usize) -> Vec<(f64, f64)> {
        let mut up = vec![];
        for &i in standing {
            if !self.is_down(room, i, j) {
                if let Some(lv) = self.props.live(room).get(i) {
                    up.push((lv.x, lv.y));
                }
            }
        }
        up
    }
    /// wait(id): to a waiting spot, held (the copy's respawn is the next state's)
    fn wait(&mut self, room: &Room, id: u8) {
        if room.players.iter().any(|p| p.id == id) {
            self.set_hold(id, -1.0);
        }
    }
    /// place(l): the bowler up goes to the line (a fresh rack first when the sheet says so), the rest wait
    fn place(&mut self, room: &Room, j: usize) {
        let n = self.lanes[j].ids.len();
        let mut c = 0;
        while c < n && self.done(self.lanes[j].ids[self.lanes[j].up]) {
            self.lanes[j].up = (self.lanes[j].up + 1) % n;
            c += 1;
        }
        let id = self.lanes[j].ids.get(self.lanes[j].up).copied();
        let ids = self.lanes[j].ids.clone();
        let Some(id) = id.filter(|&id| !self.done(id)) else {
            self.lanes[j].ph = "done".into();
            for o in ids {
                self.wait(room, o);
            }
            return;
        };
        let nx = bowl_next(&self.rolls_of(id));
        if nx.2 {
            self.rack(room, j);
        } else {
            self.sweep(room, j);
        }
        let t = room.tick as f64;
        let l = &mut self.lanes[j];
        l.ph = "aim".into();
        l.end = t + BOWL_ROLL;
        if room.players.iter().any(|p| p.id == id) {
            self.set_hold(id, t + BOWL_PLACE);
        }
        for o in ids {
            if o != id {
                self.wait(room, o);
            }
        }
    }
}
impl Game for Bowling {
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.init(room);
        self.props.reset(room);
        self.lanes.clear();
        self.lane_of.clear();
        self.rolls.clear();
        self.holds.clear();
        self.aim.clear();
        self.started = false;
    }
    fn begin(&mut self, c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.init(room);
        self.started = true;
        // (assignAll: the playing balls by id, the middle lanes in that order)
        let mut all = c.playing(room);
        super::team::js_sort(&mut all, |a, b| room.players[a].id as f64 - room.players[b].id as f64);
        let n = all.len().min(ALLEY_LANES);
        let from = (ALLEY_LANES - n) / 2;
        for (i, &p) in all.iter().enumerate() {
            self.lane_for(room, room.players[p].id, Some((from, i)));
        }
        for j in 0..self.lanes.len() {
            if !self.lanes[j].ids.is_empty() {
                self.lanes[j].up = 0;
                self.place(room, j);
            }
        }
    }
    fn brain_round(&mut self, _c: &mut Core) {
        self.aim.clear();
    }
    /// fromData(d): the lanes, rolls and holds
    fn from_data(&mut self, _c: &mut Core, room: &Room, d: &Value) {
        self.init(room);
        if d.is_null() {
            return;
        }
        let old = std::mem::take(&mut self.lanes);
        self.lane_of.clear();
        for bl in d["lanes"].as_array().into_iter().flatten() {
            let k = bl["k"].as_f64().unwrap_or(0.0) as i64;
            let pins = self.lane_pins(k);
            let o = old.iter().find(|l| l.k == k);
            let ids: Vec<u8> = bl["ids"].as_array().into_iter().flatten().map(|v| v.as_u64().unwrap_or(0) as u8).collect();
            let l = Lane { k, ids: ids.clone(), up: bl["up"].as_u64().unwrap_or(0) as usize, ph: bl["ph"].as_str().unwrap_or("").to_string(), end: num(&bl["end"]), standing: o.map_or(pins.clone(), |o| o.standing.clone()), swept: o.map_or(vec![], |o| o.swept.clone()), pins, start: self.start_of(room, k) };
            match self.lanes.iter_mut().find(|x| x.k == k) {
                Some(x) => *x = l,
                None => self.lanes.push(l),
            }
            for id in ids {
                match self.lane_of.iter_mut().find(|e| e.0 == id) {
                    Some(e) => e.1 = k,
                    None => self.lane_of.push((id, k)),
                }
            }
        }
        // (Object.entries: integer keys ascending)
        let mut rolls: Vec<(u8, Vec<f64>)> = d["rolls"].as_object().into_iter().flatten().map(|(k, v)| (k.parse::<u8>().unwrap_or(0), v.as_array().into_iter().flatten().map(num).collect())).collect();
        rolls.sort_by_key(|e| e.0);
        self.rolls = rolls;
        let mut holds: Vec<(u8, f64)> = d["hold"].as_object().into_iter().flatten().map(|(k, v)| (k.parse::<u8>().unwrap_or(0), num(v))).collect();
        holds.sort_by_key(|e| e.0);
        self.holds = holds;
        self.started = self.lanes.iter().any(|l| l.ph != "done") || self.started;
    }
    /// extraIn(x): propsIn, then each lane's standing and swept pins
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        self.init(room);
        self.props.take(room, x);
        for e in x["ln"].as_array().into_iter().flatten() {
            let k = e[0].as_f64().unwrap_or(f64::NAN);
            let Some(l) = self.lanes.iter_mut().find(|l| l.k as f64 == k) else { continue };
            let ids = |v: &Value| -> Vec<usize> { v.as_array().into_iter().flatten().map(|i| i.as_u64().unwrap_or(0) as usize).collect() };
            l.standing = ids(&e[1]);
            let mut sw: Vec<usize> = vec![];
            for i in ids(&e[2]) {
                if !sw.contains(&i) {
                    sw.push(i);
                }
            }
            l.swept = sw;
        }
    }
    fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.props.touching(id)
    }
    /// line up on a spot and roll straight up through the line at full speed: the first ball for the pocket beside the
    /// head pin, a second at what's left (the front pins count most); how far off the spot by level
    fn bot_keys(&mut self, _c: &mut Core, cx: &mut Ctx, bot: &Bot, me: usize) -> Option<i64> {
        let room = cx.room;
        self.init(room);
        let mp = &room.players[me];
        let Some(body) = mp.body.as_ref() else { return Some(0) };
        if room.phase == Phase::Countdown || self.held(room, mp.id) {
            super::s2_mini::cov("Bowling.bot_keys.held");
            return Some(0);
        }
        let Some(j) = self.lane_of_id(mp.id).and_then(|k| self.lane_idx(k)) else { return Some(0) };
        if self.lanes[j].ids.get(self.lanes[j].up) != Some(&mp.id) || self.lanes[j].ph != "aim" {
            super::s2_mini::cov("Bowling.bot_keys.not up");
            return Some(0);
        }
        let n_rolls = self.rolls_of(mp.id).len();
        let tick = room.tick as f64;
        let start = self.lanes[j].start;
        let standing = self.lanes[j].standing.clone();
        let n_pins = self.lanes[j].pins.len();
        let mut a = self.aim.iter().find(|e| e.0 == mp.id).copied();
        if !a.is_some_and(|a| a.1 == n_rolls) {
            let noise = aim_noise(bot) * (cx.rng.random() + cx.rng.random() - 1.0) * 1.4;
            let up = self.up_pins(room, &standing, j);
            let mut x;
            if up.len() == n_pins || up.is_empty() {
                x = start.x + (if cx.rng.random() < 0.5 { -1.0 } else { 1.0 }) * 0.22;
                super::s2_mini::cov("Bowling.bot_keys.pocket");
            } else {
                let w: Vec<f64> = up.iter().map(|p| 1.0 + (p.1 - ALLEY_HEAD_Y + 4.0) * 0.6).collect();
                x = up.iter().enumerate().fold(0.0, |s, (i, p)| s + p.0 * w[i]) / w.iter().fold(0.0, |s, v| s + v);
                super::s2_mini::cov("Bowling.bot_keys.spare");
            }
            let half = if self.alley { 2.2 } else { 6.0 };
            x = max(start.x - half, min(start.x + half, x + noise));
            let go = tick + 10.0 + (cx.rng.random() * 30.0).floor();
            let na = (mp.id, n_rolls, x, go);
            match self.aim.iter_mut().find(|e| e.0 == mp.id) {
                Some(e) => *e = na,
                None => self.aim.push(na),
            }
            a = Some(na);
        }
        let a = a.unwrap();
        if tick < a.3 {
            return Some(0);
        }
        let (q, v) = ((body.x, body.y), (body.vx, body.vy));
        if !self.alley {
            // (a custom map: at the middle of the standing pins)
            let up = self.up_pins(room, &standing, j);
            if up.is_empty() {
                return Some(0);
            }
            let n = up.len() as f64;
            let mx = up.iter().fold(0.0, |s, p| s + p.0) / n;
            let my = up.iter().fold(0.0, |s, p| s + p.1) / n;
            let (dx, dy) = (mx - q.0, my - q.1);
            super::s2_mini::cov("Bowling.bot_keys.custom");
            let kx = if dx.abs() > 0.3 { if dx > 0.0 { KEY_RIGHT } else { KEY_LEFT } } else { 0 };
            let ky = if dy.abs() > 0.3 { if dy > 0.0 { KEY_DOWN } else { KEY_UP } } else { 0 };
            return Some(kx | ky);
        }
        if q.1 < ALLEY_FOUL_Y {
            return Some(0);
        }
        // (straight up, steering sideways to settle on the spot with no sideways speed left by the line)
        let want = max(-1.5, min(1.5, (a.2 - q.0) * 2.5));
        super::s2_mini::cov("Bowling.bot_keys.roll");
        Some(KEY_UP | if v.0 < want - 0.12 { KEY_RIGHT } else if v.0 > want + 0.12 { KEY_LEFT } else { 0 })
    }
}

// ---------------------------------------------------------------- Cannon wars

/// groupD.ts CannonWars: each side's core (an end zone) in a fort of glass panes; get onto their core and your team
/// scores, the forts are whole again and everyone lines up (the copy's step never runs: the line-up hold comes in the
/// data, the forts' glass and any crate in the extra)
#[derive(Default)]
pub struct CannonWars {
    props: PropsState,
    hold_until: f64,
}
impl Game for CannonWars {
    /// setup(): resetProps, no hold
    fn setup(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.props.reset(room);
        self.hold_until = 0.0;
    }
    /// begin(): resetProps
    fn begin(&mut self, _c: &mut Core, room: &Room, _rng: &mut Rng) {
        self.props.reset(room);
    }
    /// fromData(d): the line-up hold (`d?.hold ?? 0`)
    fn from_data(&mut self, _c: &mut Core, _room: &Room, d: &Value) {
        self.hold_until = if d["hold"].is_null() { 0.0 } else { num(&d["hold"]) };
    }
    /// extraIn(x): propsIn
    fn extra_in(&mut self, _c: &mut Core, room: &Room, x: &Value) {
        self.props.take(room, x);
    }
    fn touching(&self, id: u8) -> Option<(f64, f64, bool)> {
        self.props.touching(id)
    }
    /// botTarget(me): at their core (the planner rams glass where it must, and cannons on the way fire them); held
    /// still in the countdown and the line-up hold
    fn bot_target(&mut self, _c: &mut Core, cx: &mut Ctx, _bot: &Bot, me: usize) -> Option<Option<Target>> {
        let room = cx.room;
        let mp = &room.players[me];
        mp.body.as_ref()?;
        if room.phase == Phase::Countdown || (room.tick as f64) < self.hold_until {
            super::s2_mini::cov("CannonWars.bot_target.hold");
            return Some(None);
        }
        let core = zone_mid(room, other_team(mp.team));
        super::s2_mini::cov("CannonWars.bot_target.core");
        Some(Some(tgt(cx, core.x, core.y, false, false)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Bowling's standing pins by the room's numbers: a copy holding the crates reads each one's place; a number past
    /// the copy's list (a copy without the map's crates, brain-degrade's, once panicked here at 4,800 ticks of
    /// lmini-bowling) is skipped
    #[test]
    fn bowling_pins_past_the_copy() {
        let tiles = serde_json::json!(["########", "#......#", "#......#", "#..1...#", "########"]);
        let pins = serde_json::json!([
            { "id": "p0", "kind": "crate", "x": 3.5, "y": 1.5, "angle": 0 },
            { "id": "p1", "kind": "crate", "x": 4.5, "y": 1.5, "angle": 0 }
        ]);
        let with = serde_json::json!({ "id": "b", "mode": "mini", "mini": "bowling", "tiles": tiles, "contraptions": pins });
        let bare = serde_json::json!({ "id": "b", "mode": "mini", "mini": "bowling", "tiles": tiles });
        // (the copy's room as a roster makes it: Room::new is the World's)
        let copy = |def: &Value| {
            let mut w = super::super::world::World::new(1);
            w.on_message(true, serde_json::json!({ "t": "roster", "map": def, "balls": [], "settings": {} }).to_string().as_bytes());
            w.room.take().unwrap()
        };
        let room = copy(&with);
        let mut b = Bowling::default();
        b.init(&room);
        let j = b.make_lane(&room, 0);
        assert_eq!(b.lanes[j].pins, vec![0, 1]);
        assert_eq!(b.up_pins(&room, &[0, 1, 7], j), vec![(3.5, 1.5), (4.5, 1.5)]);
        let room = copy(&bare);
        let mut b = Bowling::default();
        b.init(&room);
        let j = b.make_lane(&room, 0);
        assert!(b.up_pins(&room, &[0, 1, 9], j).is_empty());
    }
}
