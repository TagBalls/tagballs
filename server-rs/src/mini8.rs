//! Party mini-games: Bowling (groupD.ts Bowling, shared/minis/groupD.ts ALLEY, BOWL, bowlNext, bowlSheet; mini.rs is
//! the frame). Real frames on lanes of their own. On the Alley each bowler gets a lane (the middle ones first, in join
//! order at the start), everyone bowls at once; more bowlers than lanes share them and take turns, a frame each. A roll:
//! placed on the lane's line and held BOWL.place, then BOWL.roll to cross the foul line; past it the keys don't steer
//! (coast). The roll is over when the ball reaches the pit, stops, or the clock runs out; pins still falling count for
//! BOWL.settle more. Then the sheet says what's next: the second ball at what's left (the pins that are down wait in the
//! pinsetter), or a fresh rack and the next frame. A pin is down once it's off its spot or turned. BOWL.frames, or the
//! clock: the highest total wins. Any other map is one shared lane: turns from its spawns, no foul line, the pins that
//! are down stay where they lie. Everyone for themselves, every touch the game's (no tags), nobody moved to the
//! spectators for being idle. Its bots play in the bot brain: the crates and each lane's standing and swept pins ride
//! the block's "x" (brainProps.ts propsOut plus "ln").
use super::mini::{jn, Game};
use super::*;
use serde_json::json;

/// shared/minis/groupD.ts ALLEY
const LANES: usize = 8;
const STRIDE: f64 = 8.0;
const ALLEY_H: f64 = 28.0;
const FOUL_Y: f64 = 19.0;
const START_Y: f64 = 25.5;
const DONE_Y: f64 = 7.2;
/// BOWL (ticks at 60 a second)
const FRAMES: usize = 5;
const ROLL: u32 = 600;
const PLACE: u32 = 24;
const SETTLE: u32 = 48;
const STOP_V: f64 = 0.35;
const STOP_FOR: u32 = 24;
const MOVED: f64 = 0.55;
const TURNED: f64 = 0.45;
/// where a bowler waits a turn on a shared lane, or once finished
const WAIT: [(f64, f64); 3] = [(-2.3, 0.95), (2.3, 0.95), (-1.15, 0.95)];
/// constants.ts PHYS.ballRadius
const BALL_R: f64 = 0.475;

const fn lane_mid(k: usize) -> f64 {
    k as f64 * STRIDE + 4.5
}
/// laneAt(x): the lane a point is in (-1: a wall)
fn lane_at(x: f64) -> i64 {
    let k = (x / STRIDE).floor();
    if k >= 0.0 && k < LANES as f64 && x - k * STRIDE > 1.0 { k as i64 } else { -1 }
}
/// setterSpot(k, n): where pin n of lane k waits while it's down
fn setter_spot(k: usize, n: usize) -> (f64, f64) {
    (k as f64 * STRIDE + 1.75 + (n % 5) as f64 * 1.25, 1.5 + (n / 5) as f64)
}

/// bowlNext(rolls): the frame, the ball in it, whether the next roll faces a full rack, whether the game's done
pub(crate) fn bowl_next(rolls: &[i64]) -> (usize, usize, bool, bool) {
    let mut i = 0;
    for f in 0..FRAMES - 1 {
        if i >= rolls.len() {
            return (f, 0, true, false);
        }
        if rolls[i] >= 10 {
            i += 1;
            continue;
        }
        if i + 1 >= rolls.len() {
            return (f, 1, false, false);
        }
        i += 2;
    }
    let r = &rolls[i.min(rolls.len())..];
    let f = FRAMES - 1;
    match r.len() {
        0 => (f, 0, true, false),
        1 => (f, 1, r[0] >= 10, false),
        2 if r[0] >= 10 || r[0] + r[1] >= 10 => (f, 2, if r[0] >= 10 { r[1] >= 10 } else { true }, false),
        _ => (f, 0, true, true),
    }
}
/// bowlSheet(rolls).total: bonuses counted as far as they've been rolled
pub(crate) fn bowl_total(rolls: &[i64]) -> i64 {
    let (mut i, mut sum) = (0, 0);
    let at = |j: usize| rolls.get(j).copied();
    for f in 0..FRAMES {
        if i >= rolls.len() {
            break;
        }
        let (a, b, c) = (rolls[i], at(i + 1), at(i + 2));
        if f == FRAMES - 1 {
            let r = &rolls[i..(i + 3).min(rolls.len())];
            sum += r.iter().sum::<i64>();
            break;
        }
        if a == 10 {
            sum += 10 + b.unwrap_or(0) + c.unwrap_or(0);
            i += 1;
        } else if let Some(b) = b {
            sum += if a + b == 10 { 10 + c.unwrap_or(0) } else { a + b };
            i += 2;
        } else {
            sum += a;
            i += 1;
        }
    }
    sum
}

#[derive(Clone, Debug, PartialEq)]
enum Ph {
    Aim,
    Roll,
    Settle,
    Done,
}
impl Ph {
    fn name(&self) -> &'static str {
        match self {
            Ph::Aim => "aim",
            Ph::Roll => "roll",
            Ph::Settle => "settle",
            Ph::Done => "done",
        }
    }
}

#[derive(Clone, Debug)]
struct Lane {
    k: usize,
    ids: Vec<u8>,
    up: usize,
    ph: Ph,
    end: u32,
    msg: Option<(String, u32)>,
    pins: Vec<usize>,
    standing: Vec<usize>,
    /// the pins swept to the pinsetter (a Set: its insertion order)
    swept: Vec<usize>,
    stop: u32,
    t1: u32,
    start: (f64, f64),
}

/// a pin: its body's home and its lane, its number in the lane
#[derive(Clone, Debug)]
struct Pin {
    i: usize,
    hx: f64,
    hy: f64,
    ha: f64,
    lane: usize,
    n: usize,
}

#[derive(Clone, Debug, Default)]
pub struct Bowl {
    alley: bool,
    /// the lanes in the order they were made (a Map)
    lanes: Vec<Lane>,
    lane_of: Vec<(u8, usize)>,
    rolls: Vec<(u8, Vec<i64>)>,
    holds: Vec<(u8, i64)>,
    /// the pins by contraption index, in the crates' order
    pins: Vec<Pin>,
    end_at: u32,
    started: bool,
    /// the constructor's part done (the Alley or not, the pins)
    made: bool,
}

impl Bowl {
    fn lane(&self, k: usize) -> Option<&Lane> {
        self.lanes.iter().find(|l| l.k == k)
    }
    fn lane_mut(&mut self, k: usize) -> Option<&mut Lane> {
        self.lanes.iter_mut().find(|l| l.k == k)
    }
    fn lane_of(&self, id: u8) -> Option<usize> {
        self.lane_of.iter().find(|x| x.0 == id).map(|x| x.1)
    }
    fn rolls_of(&self, id: u8) -> Vec<i64> {
        self.rolls.iter().find(|x| x.0 == id).map_or(vec![], |x| x.1.clone())
    }
    fn done(&self, id: u8) -> bool {
        bowl_next(&self.rolls_of(id)).3
    }
    fn set_hold(&mut self, id: u8, v: i64) {
        match self.holds.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 = v,
            None => self.holds.push((id, v)),
        }
    }
    fn pin(&self, i: usize) -> &Pin {
        self.pins.iter().find(|p| p.i == i).unwrap()
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn bowl(&self) -> &Bowl {
        match &self.mini.as_ref().unwrap().game {
            Game::Bowl(d) => d,
            _ => unreachable!(),
        }
    }
    fn bowl_mut(&mut self) -> &mut Bowl {
        match &mut self.mini.as_mut().unwrap().game {
            Game::Bowl(d) => d,
            _ => unreachable!(),
        }
    }
    /// the constructor's part: the Alley or not, and the pins by lane (a crate on a wall is none)
    pub(crate) fn bowl_make(&mut self) -> Bowl {
        let alley = self.map_def["id"].as_str() == Some("mini-alley");
        let mut d = Bowl { alley, made: true, ..Default::default() };
        let mut count = [0usize; LANES];
        if let Some(cw) = self.ct.as_ref() {
            for lv in cw.list.iter().filter(|lv| lv.kind == "crate") {
                let lane = if alley { lane_at(lv.hx) } else { 0 };
                if lane < 0 {
                    continue;
                }
                let lane = lane as usize;
                let n = count[lane];
                count[lane] += 1;
                d.pins.push(Pin { i: lv.i, hx: lv.hx, hy: lv.hy, ha: lv.ha, lane, n });
            }
        }
        d
    }
    /// the constructor's part, once (the game is made before the room's crates are in reach)
    fn bowl_made(&mut self) {
        if !self.bowl().made {
            let d = self.bowl_make();
            *self.bowl_mut() = d;
        }
    }
    // ---------- lanes ----------
    fn bowl_lane_pins(&self, k: usize) -> Vec<usize> {
        self.bowl().pins.iter().filter(|p| p.lane == k).map(|p| p.i).collect()
    }
    /// startOf(k): where lane k's rolls start
    fn bowl_start_of(&self, k: usize) -> (f64, f64) {
        if self.bowl().alley {
            return (lane_mid(k), START_Y);
        }
        match self.bowl_spawns().first() {
            Some(&s) => s,
            None => (self.w as f64 / 2.0, self.h as f64 - 3.0),
        }
    }
    /// the map's red spawns then blue (their middles)
    fn bowl_spawns(&self) -> Vec<(f64, f64)> {
        let mut out = vec![];
        for team in [1usize, 2] {
            for &(x, y, _) in &self.spawns[team] {
                out.push((x, y));
            }
        }
        out
    }
    fn bowl_make_lane(&mut self, k: usize) {
        let pins = self.bowl_lane_pins(k);
        let start = self.bowl_start_of(k);
        let l = Lane { k, ids: vec![], up: 0, ph: Ph::Done, end: 0, msg: None, standing: pins.clone(), pins, swept: vec![], stop: 0, t1: 0, start };
        self.bowl_mut().lanes.push(l);
    }
    /// laneFor(p, block): a lane for a new bowler
    fn bowl_lane_for(&mut self, id: u8, block: Option<(usize, usize)>) -> usize {
        if let Some(k) = self.bowl().lane_of(id) {
            return k;
        }
        let mut k = 0;
        if self.bowl().alley {
            match block.filter(|b| b.0 + b.1 < LANES) {
                Some((from, i)) => k = from + i,
                None => {
                    let mut order: Vec<usize> = (0..LANES).collect();
                    order.sort_by(|&a, &b| (a as f64 - 3.5).abs().partial_cmp(&(b as f64 - 3.5).abs()).unwrap().then(a.cmp(&b)));
                    let d = self.bowl();
                    let n_of = |x: usize| d.lane(x).map_or(0, |l| l.ids.len());
                    k = match order.iter().copied().find(|&x| n_of(x) == 0) {
                        Some(x) => x,
                        None => {
                            order.sort_by(|&a, &b| n_of(a).cmp(&n_of(b)));
                            order[0]
                        }
                    };
                }
            }
        }
        if self.bowl().lane(k).is_none() {
            self.bowl_make_lane(k);
        }
        let d = self.bowl_mut();
        d.lane_mut(k).unwrap().ids.push(id);
        d.lane_of.push((id, k));
        if !d.rolls.iter().any(|x| x.0 == id) {
            d.rolls.push((id, vec![]));
        }
        k
    }
    fn bowl_assign_all(&mut self) {
        let mut all: Vec<u8> = self.mini_playing().into_iter().map(|k| self.players[k].id).collect();
        all.sort();
        let n = all.len().min(LANES);
        let from = (LANES - n) / 2;
        for (i, id) in all.into_iter().enumerate() {
            self.bowl_lane_for(id, Some((from, i)));
        }
    }
    /// spotOf(p): on the line when up, else waiting at the back
    fn bowl_spot_of(&self, id: u8) -> (f64, f64) {
        let d = self.bowl();
        let Some(l) = d.lane_of(id).and_then(|k| d.lane(k)) else { return (self.w as f64 / 2.0, self.h as f64 / 2.0) };
        if l.ids.get(l.up) == Some(&id) && (l.ph != Ph::Done || !d.started) {
            return l.start;
        }
        if !d.alley {
            let sp: Vec<(f64, f64)> = self.bowl_spawns().into_iter().skip(1).collect();
            let at = l.ids.iter().position(|&x| x == id).unwrap_or(0);
            return if sp.is_empty() { l.start } else { sp[at % sp.len()] };
        }
        let others: Vec<u8> = l.ids.iter().copied().filter(|&o| Some(&o) != l.ids.get(l.up) || (l.ph == Ph::Done && d.started)).collect();
        let w = WAIT[others.iter().position(|&o| o == id).unwrap_or(0) % WAIT.len()];
        (l.start.0 + w.0, (l.start.1 + w.1).min(ALLEY_H - 1.0 - BALL_R - 0.03))
    }
    // ---------- pins ----------
    fn bowl_is_down(&self, i: usize, k: usize) -> bool {
        let d = self.bowl();
        if d.lane(k).map_or(false, |l| l.swept.contains(&i)) {
            return true;
        }
        let p = d.pin(i);
        let Some((x, y, a, ..)) = self.ct_pose(i) else { return false };
        let mut da = (a - p.ha).abs() % (std::f64::consts::PI / 2.0);
        da = da.min(std::f64::consts::PI / 2.0 - da);
        js_hypot(x - p.hx, y - p.hy) >= MOVED || da >= TURNED
    }
    /// rack(l): every pin of the lane back on its spot, in play
    fn bowl_rack(&mut self, k: usize) {
        let pins = self.bowl().lane(k).unwrap().pins.clone();
        for i in pins {
            let (hx, hy, ha) = { let p = self.bowl().pin(i); (p.hx, p.hy, p.ha) };
            self.ct_place(i, hx, hy, ha);
            self.ct_speed(i, 0.0, 0.0, 0.0);
            self.ct_set_active(i, true);
        }
        let l = self.bowl_mut().lane_mut(k).unwrap();
        l.swept.clear();
        l.standing = l.pins.clone();
    }
    /// sweep(l): the pins that are down go to the pinsetter (a custom map has none: they stay where they lie)
    fn bowl_sweep(&mut self, k: usize) {
        let pins = self.bowl().lane(k).unwrap().pins.clone();
        let alley = self.bowl().alley;
        for i in pins {
            if self.bowl().lane(k).unwrap().swept.contains(&i) || !self.bowl_is_down(i, k) {
                continue;
            }
            self.bowl_mut().lane_mut(k).unwrap().swept.push(i);
            if !alley {
                continue;
            }
            let (n, ha) = { let p = self.bowl().pin(i); (p.n, p.ha) };
            let (x, y) = setter_spot(k, n);
            self.ct_place(i, x, y, ha);
            self.ct_speed(i, 0.0, 0.0, 0.0);
        }
        let l = self.bowl_mut().lane_mut(k).unwrap();
        l.standing = l.pins.iter().copied().filter(|i| !l.swept.contains(i)).collect();
    }
    // ---------- the roll ----------
    fn bowl_held(&self, id: u8) -> bool {
        self.bowl().holds.iter().find(|x| x.0 == id).map_or(false, |x| x.1 < 0 || (self.tick as i64) < x.1)
    }
    /// place(l): the bowler up goes to the line (a fresh rack first when the sheet says so), the rest wait
    fn bowl_place(&mut self, k: usize) {
        loop {
            let d = self.bowl();
            let l = d.lane(k).unwrap();
            let n = l.ids.len();
            // (skip anyone who's finished)
            let mut up = l.up;
            let mut c = 0;
            while c < n && d.done(l.ids[up]) {
                up = (up + 1) % n;
                c += 1;
            }
            self.bowl_mut().lane_mut(k).unwrap().up = up;
            break;
        }
        let (id, done) = { let d = self.bowl(); let l = d.lane(k).unwrap(); let id = l.ids.get(l.up).copied(); (id, id.map_or(true, |i| d.done(i))) };
        if done {
            self.bowl_mut().lane_mut(k).unwrap().ph = Ph::Done;
            let ids = self.bowl().lane(k).unwrap().ids.clone();
            for o in ids {
                self.bowl_wait(o);
            }
            self.bowl_sync();
            return;
        }
        let id = id.unwrap();
        let fresh = bowl_next(&self.bowl().rolls_of(id)).2;
        if fresh {
            self.bowl_rack(k);
        } else {
            self.bowl_sweep(k);
        }
        let t = self.tick;
        let start = {
            let l = self.bowl_mut().lane_mut(k).unwrap();
            l.ph = Ph::Aim;
            l.end = t + ROLL;
            l.stop = 0;
            l.start
        };
        if let Some(i) = self.idx(id) {
            self.mode_respawn_at(i, Some(start));
            self.bowl_mut().set_hold(id, (t + PLACE) as i64);
        }
        let ids = self.bowl().lane(k).unwrap().ids.clone();
        for o in ids {
            if o != id {
                self.bowl_wait(o);
            }
        }
        self.bowl_sync();
    }
    fn bowl_wait(&mut self, id: u8) {
        let Some(i) = self.idx(id) else { return };
        let at = self.bowl_spot_of(id);
        self.mode_respawn_at(i, Some(at));
        self.bowl_mut().set_hold(id, -1);
    }
    /// score(l): the roll's over: count it, and on to the next
    fn bowl_score(&mut self, k: usize) {
        let id = { let l = self.bowl().lane(k).unwrap(); l.ids[l.up] };
        let i = self.idx(id);
        let mut rolls = self.bowl().rolls_of(id);
        let before = bowl_next(&rolls);
        let standing = self.bowl().lane(k).unwrap().standing.clone();
        let n = standing.iter().filter(|&&p| self.bowl_is_down(p, k)).count() as i64;
        rolls.push(n);
        {
            let d = self.bowl_mut();
            match d.rolls.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = rolls.clone(),
                None => d.rolls.push((id, rolls.clone())),
            }
        }
        if let Some(i) = i {
            let total = bowl_total(&rolls);
            self.mini.as_mut().unwrap().set_pts(id, total);
            self.players[i].ext.stats.captures += n as u32;
        }
        let after = bowl_next(&rolls);
        let (full, pins_n, st_n, t1) = { let l = self.bowl().lane(k).unwrap(); (l.standing.len() == l.pins.len(), l.pins.len() as i64, l.standing.len() as i64, l.t1) };
        let word = if n == pins_n && full { "Strike" } else if n > 0 && n == st_n && !full { "Spare" } else if n == 0 { if t1 != 0 { "Gutter" } else { "Too slow" } } else { "" };
        let t = self.tick;
        self.bowl_mut().lane_mut(k).unwrap().msg = if word.is_empty() { None } else { Some((word.to_string(), t + 120)) };
        if word == "Strike" {
            if let Some(i) = i {
                let text = format!("Strike! {}.", self.players[i].name);
                self.system(&text, None);
            }
        }
        // (a new frame, or done: the next bowler on a shared lane)
        if after.3 || after.0 != before.0 {
            let l = self.bowl_mut().lane_mut(k).unwrap();
            l.up = (l.up + 1) % l.ids.len();
        }
        self.bowl_place(k);
        let all_done = self.bowl().lanes.iter().all(|x| x.ph == Ph::Done || x.ids.is_empty()) && self.mini_playing().into_iter().all(|q| self.bowl().done(self.players[q].id));
        if all_done {
            self.bowl_mut().end_at = t + 90;
        }
    }
    /// sync(): the data (lanes in use by number, each bowler's rolls, the holds, the foul line) and each bowler's line
    fn bowl_sync(&mut self) {
        let d = self.bowl();
        let mut ls: Vec<&Lane> = d.lanes.iter().filter(|l| !l.ids.is_empty()).collect();
        ls.sort_by_key(|l| l.k);
        let lanes: Vec<Value> = ls.iter().map(|l| {
            let mut v = json!({ "k": l.k, "ids": l.ids, "up": l.up, "ph": l.ph.name(), "end": l.end });
            if let Some((w, at)) = &l.msg {
                v["msg"] = json!([w, at]);
            }
            v
        }).collect();
        // (objects keyed by id: JavaScript writes integer keys in ascending order)
        let mut rolls: Vec<(u8, Vec<i64>)> = d.rolls.iter().filter(|x| d.lane_of(x.0).is_some()).cloned().collect();
        rolls.sort_by_key(|x| x.0);
        let mut holds = d.holds.clone();
        holds.sort_by_key(|x| x.0);
        let mut data = json!({ "lanes": lanes, "rolls": Value::Object(rolls.iter().map(|(id, r)| (id.to_string(), json!(r))).collect()), "hold": Value::Object(holds.iter().map(|(id, v)| (id.to_string(), json!(v))).collect()) });
        if d.alley {
            data["foul"] = jn(FOUL_Y);
        }
        let mut mine: Vec<(u8, String)> = vec![];
        for l in &d.lanes {
            for &id in &l.ids {
                let r = d.rolls_of(id);
                let nx = bowl_next(&r);
                let up_now = l.ids.get(l.up) == Some(&id) && l.ph != Ph::Done;
                let line = if nx.3 {
                    format!("Done · {}", bowl_total(&r))
                } else if up_now {
                    format!("Frame {} · Ball {}", nx.0 + 1, nx.1 + 1)
                } else {
                    let who = l.ids.get(l.up).and_then(|&u| self.idx(u)).map_or("Next".to_string(), |u| self.players[u].name.clone());
                    format!("Frame {} · {} is up", nx.0 + 1, who)
                };
                match mine.iter_mut().find(|x| x.0 == id) {
                    Some(x) => x.1 = line,
                    None => mine.push((id, line)),
                }
            }
        }
        mine.sort_by_key(|x| x.0);
        let m = self.mini.as_mut().unwrap();
        m.data = Some(data);
        m.mine = Some(mine);
    }
    // ---------- the round ----------
    pub(crate) fn bowl_setup(&mut self) {
        self.bowl_made();
        self.ct_home_all();
        {
            let d = self.bowl_mut();
            d.lanes.clear();
            d.lane_of.clear();
            d.rolls.clear();
            d.holds.clear();
            d.end_at = 0;
            d.started = false;
        }
        self.bowl_sync();
        self.mini.as_mut().unwrap().hud.clear();
    }
    /// countdown(): every bowler on a lane and on their spot
    pub(crate) fn bowl_countdown(&mut self) {
        self.bowl_assign_all();
        for k in self.mini_playing() {
            let id = self.players[k].id;
            let at = self.bowl_spot_of(id);
            self.mode_respawn_at(k, Some(at));
        }
        self.bowl_sync();
    }
    /// begin(): play on, each lane's first bowler to the line
    pub(crate) fn bowl_begin(&mut self) {
        self.bowl_mut().started = true;
        self.bowl_assign_all();
        let ks: Vec<usize> = self.bowl().lanes.iter().filter(|l| !l.ids.is_empty()).map(|l| l.k).collect();
        for k in ks {
            self.bowl_mut().lane_mut(k).unwrap().up = 0;
            self.bowl_place(k);
        }
    }
    /// spawnAt(p): its lane's spot
    pub(crate) fn bowl_spawn_at(&mut self, i: usize) -> Option<(f64, f64)> {
        if !matches!(self.mini.as_ref().map(|m| &m.game), Some(Game::Bowl(_))) || self.players[i].team == 0 || self.players[i].spare {
            return None;
        }
        self.bowl_made();
        let id = self.players[i].id;
        self.bowl_lane_for(id, None);
        Some(self.bowl_spot_of(id))
    }
    /// hold(p)
    pub(crate) fn bowl_hold(&self, i: usize) -> bool {
        self.bowl_held(self.players[i].id)
    }
    /// coast(p): past the foul line on the Alley the keys don't steer
    pub(crate) fn bowl_coast(&self, i: usize) -> bool {
        if let Some(v) = self.pred_mode(i, predict_modes::PRED_COAST) {
            return v;
        }
        let Some(Game::Bowl(d)) = self.mini.as_ref().map(|m| &m.game) else { return false };
        d.alley && self.players[i].h >= 0 && self.sim.body(self.players[i].h).py < FOUL_Y
    }
    /// joined(p): a free lane bowls at once, a shared one waits its turn
    pub(crate) fn bowl_joined(&mut self, id: u8) {
        let Some(i) = self.idx(id) else { return };
        if !self.mini.as_ref().unwrap().on || self.players[i].team == 0 || self.players[i].spare {
            return;
        }
        self.bowl_made();
        let k = self.bowl_lane_for(id, None);
        self.bowl_sync();
        if !self.mini_counting() {
            return;
        }
        let l = self.bowl().lane(k).unwrap();
        if l.ids.len() == 1 || l.ph == Ph::Done {
            let at = l.ids.iter().position(|&x| x == id).unwrap_or(0);
            self.bowl_mut().lane_mut(k).unwrap().up = at;
            self.bowl_place(k);
        } else {
            self.bowl_wait(id);
        }
    }
    /// left(p): off their lane (the next one up if it was their turn)
    pub(crate) fn bowl_left(&mut self, id: u8) {
        let k = self.bowl().lane_of(id);
        {
            let d = self.bowl_mut();
            d.lane_of.retain(|x| x.0 != id);
            d.rolls.retain(|x| x.0 != id);
            d.holds.retain(|x| x.0 != id);
        }
        let Some(k) = k else { return };
        let Some(l) = self.bowl().lane(k) else { return };
        let at = l.ids.iter().position(|&x| x == id).unwrap_or(usize::MAX);
        let was_up = at == l.up;
        let empty = {
            let l = self.bowl_mut().lane_mut(k).unwrap();
            if at < l.ids.len() {
                l.ids.remove(at);
            }
            if at < l.up {
                l.up -= 1;
            }
            if l.up >= l.ids.len() {
                l.up = 0;
            }
            l.ids.is_empty()
        };
        if empty {
            self.bowl_mut().lane_mut(k).unwrap().ph = Ph::Done;
            self.bowl_rack(k);
        } else if was_up && self.mini_counting() && self.bowl().lane(k).unwrap().ph != Ph::Done {
            self.bowl_place(k);
        }
        self.bowl_sync();
    }
    /// step(): each lane's roll
    pub(crate) fn bowl_step(&mut self) {
        let t = self.tick;
        if self.bowl().end_at != 0 && t >= self.bowl().end_at {
            self.bowl_mut().end_at = 0;
            self.mini_end();
            return;
        }
        let ks: Vec<usize> = self.bowl().lanes.iter().map(|l| l.k).collect();
        for k in ks {
            let Some(l) = self.bowl().lane(k) else { continue };
            if l.ids.is_empty() || l.ph == Ph::Done {
                continue;
            }
            if l.msg.as_ref().map_or(false, |m| t >= m.1) {
                self.bowl_mut().lane_mut(k).unwrap().msg = None;
                self.bowl_sync();
            }
            let up = { let l = self.bowl().lane(k).unwrap(); l.ids[l.up] };
            let pi = self.idx(up);
            let live = pi.map_or(false, |i| self.players[i].h >= 0 && self.players[i].alive);
            if !live && self.bowl().lane(k).unwrap().ph != Ph::Settle {
                self.bowl_settle(k);
            }
            let qv = pi.filter(|&i| self.players[i].h >= 0).map(|i| { let b = self.sim.body(self.players[i].h); (b.px, b.py, b.vx, b.vy) });
            let (ph, end, start, alley) = { let l = self.bowl().lane(k).unwrap(); (l.ph.clone(), l.end, l.start, self.bowl().alley) };
            match ph {
                Ph::Aim => {
                    if t >= end {
                        // (the clock ran out before the line: a miss, counted now)
                        self.bowl_mut().lane_mut(k).unwrap().t1 = 0;
                        self.bowl_score(k);
                    } else if let Some((x, y, ..)) = qv.filter(|&(x, y, ..)| if alley { y < FOUL_Y } else { js_hypot(x - start.0, y - start.1) > 2.5 }) {
                        let _ = (x, y);
                        let l = self.bowl_mut().lane_mut(k).unwrap();
                        l.ph = Ph::Roll;
                        l.t1 = t;
                        self.bowl_sync();
                    }
                }
                Ph::Roll => {
                    let slow = qv.map_or(false, |(_, _, vx, vy)| js_hypot(vx, vy) < STOP_V);
                    let stop = {
                        let l = self.bowl_mut().lane_mut(k).unwrap();
                        l.stop = if slow { l.stop + 1 } else { 0 };
                        l.stop
                    };
                    if t >= end || stop >= STOP_FOR || (alley && qv.map_or(false, |(_, y, ..)| y < DONE_Y)) {
                        self.bowl_settle(k);
                    }
                }
                Ph::Settle => {
                    if t >= end {
                        self.bowl_score(k);
                    }
                }
                Ph::Done => {}
            }
        }
    }
    /// settle(l): the ball's done, the pins settle a moment
    fn bowl_settle(&mut self, k: usize) {
        let t = self.tick;
        let l = self.bowl_mut().lane_mut(k).unwrap();
        l.ph = Ph::Settle;
        l.end = t + SETTLE;
        self.bowl_sync();
    }
    /// the brain's "x": the crates, and each lane in use with its standing and swept pins
    pub(crate) fn bowl_brain_x(&self) -> String {
        let mut x = self.ct_props_x();
        let ln: Vec<Value> = self.bowl().lanes.iter().filter(|l| !l.ids.is_empty()).map(|l| json!([l.k, l.standing, l.swept])).collect();
        x["ln"] = Value::Array(ln);
        crate::room::runs::canon_json(&x)
    }
    /// rank(): by total, best first
    pub(crate) fn bowl_rank(&self) -> Vec<Vec<u8>> {
        let mut by: Vec<(i64, Vec<u8>)> = vec![];
        for k in self.mini_playing() {
            let id = self.players[k].id;
            let v = bowl_total(&self.bowl().rolls_of(id));
            match by.iter_mut().find(|x| x.0 == v) {
                Some(x) => x.1.push(id),
                None => by.push((v, vec![id])),
            }
        }
        by.sort_by(|a, b| b.0.cmp(&a.0));
        by.into_iter().map(|x| x.1).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sheet_as_shared_groupd_counts_it() {
        assert_eq!(bowl_next(&[]), (0, 0, true, false));
        assert_eq!(bowl_next(&[10]), (1, 0, true, false));
        assert_eq!(bowl_next(&[3]), (0, 1, false, false));
        assert_eq!(bowl_total(&[10, 3, 4]), 24);
        assert_eq!(bowl_total(&[7, 3, 5]), 20);
        assert_eq!(bowl_total(&[10, 10, 10, 10, 10, 10, 10]), 150);
        assert!(bowl_next(&[10, 10, 10, 10, 10, 10, 10]).3);
        assert_eq!(bowl_next(&[1, 1, 1, 1, 1, 1, 1, 1, 9, 1]), (4, 2, true, false));
        assert_eq!(lane_at(4.5), 0);
        assert_eq!(lane_at(8.5), -1);
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/mini8.rs"] pub(crate) mod test_set;
