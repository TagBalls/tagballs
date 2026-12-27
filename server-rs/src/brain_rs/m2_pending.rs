//! M2's copy of the mini-game base (minis/base.ts Mini) as its five games' bots read it, until M1's shared plumbing
//! (s2_mini.rs) lands: then this file goes and the games call M1's names. Statement for statement with base.ts: the
//! brain copy's side of the round (brainIn: the fresh-round rule, prepare/setup once, `on`, the outs; start at the
//! countdown's end), playing/live/inRound, openTiles, fleeFrom, claimSpot/openNear, spreadOn, and BrainWorld's held
//! rule for a mode's room. Per room (one Mini object per map in the TypeScript copy).
use serde_json::Value;

use super::bot::{Ctx, Target};
use super::jsnum::{floor, hypot, max, min, round};
use super::rng::Rng;
use super::view::{is_solid_char, FeatType, ParsedMap};
use super::world::{Phase, Room};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}
pub fn pt(x: f64, y: f64) -> Pt {
    Pt { x, y }
}

/// a flee spot (base.ts flee: the spot and the tick it is kept until; uid: the same object every call it is kept)
#[derive(Clone, Copy, Debug)]
pub struct Flee {
    pub x: f64,
    pub y: f64,
    pub until: f64,
    pub uid: u64,
}

/// minis/base.ts Mini's fields the bots read, in the brain's copy
#[derive(Default, Clone)]
pub struct MiniBase {
    /// the round is set up (from the countdown to the end)
    pub on: bool,
    /// who is out this round, in order
    pub outs: Vec<u8>,
    /// setup() has run (prepare)
    pub prepared: bool,
    /// brainPhase ('' at first: None)
    brain_phase: Option<Phase>,
    /// flee spots by id (a Map: get/set/clear only, so its order never shows)
    pub flee: Vec<(u8, Flee)>,
    /// openTiles() without a filter, once worked out
    open: Option<Vec<Pt>>,
    /// claimSpot's store: by key, each a Map id -> spot index (insertion order kept)
    pub claims: Vec<(String, Vec<(u8, usize)>)>,
    /// the mode's block last heard (BrainWorld.modeJson) and its end hold ("h")
    pub json: Option<String>,
    pub end_hold: Option<f64>,
}

/// what brainIn's first half says to the game: a fresh round (brainRound), and setup to run now (prepare)
pub struct Head {
    pub fresh: bool,
    pub setup: bool,
}

impl MiniBase {
    /// base.ts brainIn up to prepare(): the fresh-round rule (the phase back at the countdown or the warmup), the
    /// flee spots cleared then; and whether setup runs now (once per Mini object)
    pub fn brain_in_head(&mut self, phase: Phase) -> Head {
        let quiet = |p: Option<Phase>| matches!(p, Some(Phase::Countdown) | Some(Phase::Warmup));
        let fresh = matches!(phase, Phase::Countdown | Phase::Warmup) && self.brain_phase != Some(phase) && !quiet(self.brain_phase);
        self.brain_phase = Some(phase);
        if fresh {
            cov(51);
            self.flee.clear();
        }
        let setup = !self.prepared;
        self.prepared = true;
        Head { fresh, setup }
    }
    /// base.ts brainIn after prepare: `on` (a round with something to show, or past the warmup) and the outs, from the
    /// block's state (`st`: b.s, null for none)
    pub fn brain_in_tail(&mut self, phase: Phase, st: &Value) {
        let has = |k: &str| st.get(k).is_some();
        self.on = st.is_object() && (has("hud") || has("mine") || has("pts") || has("out") || has("data") || phase != Phase::Warmup);
        self.outs = st["out"].as_array().into_iter().flatten().filter_map(|v| v.as_f64()).map(|v| v as u8).collect();
    }
    /// Mini.start's own part (the game's begin() after it): prepare (true: setup runs now), on, and the round's length
    /// in Party mode, a public game or a custom game at the default time (the copy is private)
    pub fn start(&mut self, room: &mut Room, secs: f64) -> bool {
        cov(52);
        let setup = !self.prepared;
        self.prepared = true;
        self.on = true;
        let s = &room.settings;
        let party = super::w3shared::truthy(&s["party"]);
        // (GAME_DEFAULTS.timeLimitMin; a roster without the setting has the room's default)
        let tl = s["timeLimitMin"].as_f64().unwrap_or(GAME_TIME_LIMIT_MIN);
        if room.phase_ends > 0 && (party || tl == GAME_TIME_LIMIT_MIN) {
            room.phase_ends = room.tick + (secs * TICK_RATE) as i64;
        }
        setup
    }
    /// the round's points and outs: inRound (a Mini's outs list)
    pub fn in_round(&self, id: u8) -> bool {
        !self.outs.contains(&id)
    }
    /// BrainWorld's held for a mode's room: the game over (past the block's end hold), or the clock run out in play
    pub fn held(&self, state_phase: Phase, state_phase_ends: i64, tick: i64) -> bool {
        (state_phase == Phase::Ended && self.end_hold.is_none_or(|at| tick as f64 >= at)) || (state_phase == Phase::Playing && state_phase_ends > 0 && tick >= state_phase_ends)
    }

    /// openTiles(ok): open floor tiles (no wall within a tile, no spike), worked out once when unfiltered
    pub fn open_tiles(&mut self, m: &ParsedMap) -> Vec<Pt> {
        if let Some(o) = &self.open {
            return o.clone();
        }
        let mut out = vec![];
        for y in 1..m.h - 1 {
            for x in 1..m.w - 1 {
                let mut good = true;
                'a: for dy in -1..=1 {
                    for dx in -1..=1 {
                        if is_solid_char(m.char_at(x + dx, y + dy)) {
                            good = false;
                            break 'a;
                        }
                    }
                }
                if good && !m.cell(x, y).iter().any(|&i| m.features[i].kind == FeatType::Spike) {
                    out.push(pt(x as f64 + 0.5, y as f64 + 0.5));
                }
            }
        }
        self.open = Some(out.clone());
        out
    }

    /// fleeFrom(me, chasers, spots): a spot to run to, far from the chasers and not past one of them, kept a moment
    /// unless one closes in (40 draws to pick, one more for how long it is kept)
    pub fn flee_from(&mut self, cx: &mut Ctx, me: usize, chasers: &[Pt], spots: &[Pt]) -> Option<Target> {
        let room = cx.room;
        let p = &room.players[me];
        let b = p.body.as_ref()?;
        if chasers.is_empty() || spots.is_empty() {
            return None;
        }
        let pos = pt(b.x, b.y);
        let near = chasers.iter().map(|z| hypot(z.x - pos.x, z.y - pos.y)).fold(f64::INFINITY, min);
        let t = room.tick as f64;
        if let Some(cur) = self.flee.iter().find(|e| e.0 == p.id).map(|e| e.1) {
            if t < cur.until && hypot(cur.x - pos.x, cur.y - pos.y) > 1.2 && near > 4.0 {
                cov(45);
                return Some(Target { x: cur.x, y: cur.y, slow: false, direct: false, l: None, lined: false, uid: cur.uid });
            }
        }
        let (mut best, mut bs): (Option<Pt>, f64) = (None, f64::NEG_INFINITY);
        for _ in 0..40 {
            let s = spots[floor(cx.rng.random() * spots.len() as f64) as usize];
            let safe = chasers.iter().map(|z| hypot(z.x - s.x, z.y - s.y)).fold(f64::INFINITY, min);
            let trip = hypot(s.x - pos.x, s.y - pos.y);
            let mut through = f64::INFINITY;
            for z in chasers {
                let tt = trip * trip;
                let den = if tt == 0.0 || tt.is_nan() { 1.0 } else { tt };
                let k = max(0.0, min(1.0, ((z.x - pos.x) * (s.x - pos.x) + (z.y - pos.y) * (s.y - pos.y)) / den));
                through = min(through, hypot(pos.x + (s.x - pos.x) * k - z.x, pos.y + (s.y - pos.y) * k - z.y));
            }
            let score = min(safe, 12.0) - trip * 0.15 + min(through, 4.0) * 1.2;
            if score > bs {
                bs = score;
                best = Some(s);
            }
        }
        let Some(best) = best else {
            cov(47);
            return None;
        };
        cov(46);
        let until = t + round(TICK_RATE * (0.7 + cx.rng.random() * 0.6));
        let uid = cx.books.uid();
        let next = Flee { x: best.x, y: best.y, until, uid };
        match self.flee.iter_mut().find(|e| e.0 == p.id) {
            Some(e) => e.1 = next,
            None => self.flee.push((p.id, next)),
        }
        Some(Target { x: best.x, y: best.y, slow: false, direct: false, l: None, lined: false, uid })
    }

    /// claim(key, me, group, spots, keep): base.ts claimSpot on this Mini's store
    pub fn claim(&mut self, room: &Room, key: &str, me: usize, group: &[usize], spots: &[Pt], keep: f64) -> Option<Pt> {
        let mb = room.players[me].body.as_ref()?;
        if spots.is_empty() {
            return None;
        }
        let was: Vec<(u8, usize)> = self.claims.iter().find(|c| c.0 == key).map(|c| c.1.clone()).unwrap_or_default();
        let get = |m: &[(u8, usize)], id: u8| m.iter().find(|e| e.0 == id).map(|e| e.1);
        let at = |i: usize| {
            let b = room.players[i].body.as_ref().unwrap();
            pt(b.x, b.y)
        };
        let d = |i: usize, j: usize| {
            let q = at(i);
            hypot(spots[j].x - q.x, spots[j].y - q.y)
        };
        let mut taken: Vec<usize> = vec![];
        let mut got: Vec<(u8, usize)> = vec![];
        let live: Vec<usize> = group.iter().copied().filter(|&i| room.players[i].body.is_some()).collect();
        let held = |i: usize| match get(&was, room.players[i].id) {
            Some(j) if j < spots.len() => d(i, j),
            _ => f64::INFINITY,
        };
        let mut order = live.clone();
        super::team::js_sort(&mut order, |a, b| {
            let c = held(a) - held(b);
            if c != 0.0 && !c.is_nan() {
                c
            } else {
                room.players[a].id as f64 - room.players[b].id as f64
            }
        });
        for &i in &order {
            let id = room.players[i].id;
            let Some(j) = get(&was, id) else { continue };
            if j >= spots.len() || taken.contains(&j) {
                continue;
            }
            let mut best = f64::INFINITY;
            for k in 0..spots.len() {
                if !taken.contains(&k) && k != j {
                    best = min(best, d(i, k));
                }
            }
            if d(i, j) <= best + keep {
                cov(48);
                taken.push(j);
                set(&mut got, id, j);
            }
        }
        let mut pairs: Vec<(f64, u8, usize)> = vec![];
        for &i in &live {
            let id = room.players[i].id;
            if get(&got, id).is_some() {
                continue;
            }
            for k in 0..spots.len() {
                if !taken.contains(&k) {
                    pairs.push((d(i, k), id, k));
                }
            }
        }
        super::team::js_sort(&mut pairs, |a, b| {
            let c = a.0 - b.0;
            if c != 0.0 && !c.is_nan() {
                return c;
            }
            let c = a.1 as f64 - b.1 as f64;
            if c != 0.0 {
                return c;
            }
            a.2 as f64 - b.2 as f64
        });
        for &(_, id, k) in &pairs {
            if get(&got, id).is_none() && !taken.contains(&k) {
                cov(49);
                set(&mut got, id, k);
                taken.push(k);
            }
        }
        let mine = get(&got, room.players[me].id);
        match self.claims.iter_mut().find(|c| c.0 == key) {
            Some(c) => c.1 = got,
            None => self.claims.push((key.to_string(), got)),
        }
        let j = mine?;
        Some(open_near(&room.map, spots[j], pt(mb.x, mb.y)))
    }
}

fn set(m: &mut Vec<(u8, usize)>, id: u8, v: usize) {
    match m.iter_mut().find(|e| e.0 == id) {
        Some(e) => e.1 = v,
        None => m.push((id, v)),
    }
}

/// constants.ts TICK_RATE as the minis read it
pub const TICK_RATE: f64 = 60.0;
/// shared/mapGame.ts GAME_DEFAULTS.timeLimitMin
pub const GAME_TIME_LIMIT_MIN: f64 = 6.0;

/// openNear(room, p, back): the spot, or the first open one on the way back toward `back`
pub fn open_near(m: &ParsedMap, p: Pt, back: Pt) -> Pt {
    let (w, h) = (m.w as f64, m.h as f64);
    let free = |x: f64, y: f64| x > 0.6 && y > 0.6 && x < w - 0.6 && y < h - 0.6 && !is_solid_char(m.char_at(floor(x) as i32, floor(y) as i32));
    for k in 0..=10 {
        let kf = k as f64;
        let x = p.x + ((back.x - p.x) * kf) / 10.0;
        let y = p.y + ((back.y - p.y) * kf) / 10.0;
        if free(x, y) {
            return pt(x, y);
        }
    }
    cov(50);
    back
}

/// spreadOn(room, team): BOT_FLAGS.spread, and the copy never turns a team's off (room.spreadOff)
pub fn spreading(_room: &Room, _team: u8) -> bool {
    true
}

/// playing(): everyone on a team (spare balls aren't anyone), in the players' order
pub fn playing(room: &Room) -> impl Iterator<Item = usize> + '_ {
    room.players.iter().enumerate().filter(|(_, p)| p.team != 0 && !p.spare).map(|(i, _)| i)
}
/// live(): playing, alive with a body
pub fn live(room: &Room) -> impl Iterator<Item = usize> + '_ {
    playing(room).filter(|&i| room.players[i].alive && room.players[i].body.is_some())
}
/// a ball's place (getPosition)
pub fn pos(room: &Room, i: usize) -> Pt {
    let b = room.players[i].body.as_ref().expect("a body");
    pt(b.x, b.y)
}
/// room.ts counting(): the copy's phase in play
pub fn counting(room: &Room) -> bool {
    matches!(room.phase, Phase::Playing | Phase::Overtime)
}
/// a Target object literal ({ x, y, direct }), a new identity
pub fn target(cx: &mut Ctx, x: f64, y: f64, direct: bool) -> Target {
    Target { x, y, slow: false, direct, l: None, lined: false, uid: cx.books.uid() }
}
/// (unused helper kept for the rng's type in signatures)
pub type R = Rng;

/// (checks) how often each of M2's branches ran: m2_check.rs lists the ones no recording reaches
pub static COV: [std::sync::atomic::AtomicU64; 64] = [const { std::sync::atomic::AtomicU64::new(0) }; 64];
#[inline]
pub fn cov(i: usize) {
    COV[i].fetch_add(1, std::sync::atomic::Ordering::Relaxed);
}
/// the branches by number, for the check's list
pub const COV_NAMES: [(usize, &str); 47] = [
    (0, "dodge: no body"),
    (1, "dodge: countdown or out (null)"),
    (2, "dodge: step out of a throw's line"),
    (3, "dodge: holding, no enemy (null)"),
    (4, "dodge: holding, get in range"),
    (5, "dodge: spread, a claimed ball"),
    (6, "dodge: spread, no ball left, flee their balls"),
    (7, "dodge: spread, no ball left, home"),
    (8, "dodge: the nearest free ball"),
    (9, "dodge: no free ball, flee their balls"),
    (10, "dodge: no free ball, home"),
    (11, "dodge out: not on or not counting"),
    (12, "dodge out: an aimed throw"),
    (13, "dodge out: held 3 s, thrown at the first enemy"),
    (15, "dodge aim: shielded enemy passed"),
    (16, "dodge aim: out of range passed"),
    (17, "dodge aim: a wall in the way"),
    (18, "dodge aim: too far for a throw"),
    (19, "dodge out: held 3 s, no enemy to throw at"),
    (20, "wisp: no body"),
    (21, "wisp: countdown (null)"),
    (22, "wisp: gone, the nearest to its spot"),
    (23, "wisp: gone, spread round its spot"),
    (24, "wisp: chase where it heads"),
    (25, "wisp: cut it off"),
    (26, "wisp: clear() found no open spot"),
    (27, "wisp: start (place)"),
    (30, "arrows: no body"),
    (31, "arrows: countdown (null)"),
    (32, "arrows: nobody left (null)"),
    (33, "arrows: one close, flee"),
    (34, "arrows: in sight, hold off and circle"),
    (35, "arrows: out of sight, close in"),
    (36, "arrows: circling side swapped"),
    (40, "tilt: no body"),
    (41, "tilt: countdown (null)"),
    (42, "tilt: no goal tiles (undefined)"),
    (43, "tilt: the goal"),
    (45, "base: flee spot kept"),
    (46, "base: flee spot new"),
    (47, "base: flee found nothing"),
    (48, "base: claim kept"),
    (49, "base: claim by nearest pairs"),
    (50, "base: openNear fell back"),
    (51, "base: a fresh round (brainIn)"),
    (52, "base: start at the countdown's end"),
    (53, "base: joined pops (elimination)"),
];
