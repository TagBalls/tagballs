//! src/server/botTeam.ts: team jobs for the smarter bots (capture the flag and neutral flag), statement for statement,
//! so the same plan comes out of the same room. Per-room plans live in `Books.w4`, per-map caches in `BotData.w4`.
//! BOT_OFF is empty in the brain (only benches set it), so its branches are left out; BOT_FLAGS.readahead is off, so
//! the read-ahead branch of carrierRoles (botRead.ts peekWay/readWay) is left out too.
use super::w4deps::*;

/* botFlags.ts values this file reads (the brain never changes them) */
const MARKEARLY: bool = true;
const GATEHOLD: bool = true;
const CHASERACE: bool = true;
const ANTISIT: bool = true;
const FLAGOUTGRAB: bool = true;
const NFBUTTON: bool = true;

/* ---------- JS helpers shared with powers.rs (and anyone else who wants them) ---------- */

/// Array.prototype.sort with a comparator, as V8 does it (ArrayTimSort): below 64 elements that is one run made by
/// CountAndMakeRun and a binary insertion sort, so even a comparator that answers NaN or is inconsistent sorts the
/// same way. (64 or more: Rust's stable sort, the same answer for any consistent comparator.)
pub fn js_sort<T: Copy>(v: &mut [T], mut cmp: impl FnMut(T, T) -> f64) {
    let n = v.len();
    if n < 2 {
        return;
    }
    if n >= 64 {
        v.sort_by(|a, b| {
            let d = cmp(*a, *b);
            if d < 0.0 { std::cmp::Ordering::Less } else if d > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }
        });
        return;
    }
    /* CountAndMakeRun(0, n) */
    let mut run = 2;
    let desc = cmp(v[1], v[0]) < 0.0;
    let mut prev = v[1];
    for idx in 2..n {
        let cur = v[idx];
        let order = cmp(cur, prev);
        if desc {
            if order >= 0.0 {
                break;
            }
        } else if order < 0.0 {
            break;
        }
        prev = cur;
        run += 1;
    }
    if desc {
        v[..run].reverse();
    }
    /* BinaryInsertionSort(0, run, n) */
    for start in run..n {
        let (mut left, mut right) = (0usize, start);
        let pivot = v[start];
        while left < right {
            let mid = left + ((right - left) >> 1);
            if cmp(pivot, v[mid]) < 0.0 {
                right = mid;
            } else {
                left = mid + 1;
            }
        }
        let mut p = start;
        while p > left {
            v[p] = v[p - 1];
            p -= 1;
        }
        v[left] = pivot;
    }
}

/// Math.min(...xs) (Infinity for none)
pub fn min_all(xs: impl IntoIterator<Item = f64>) -> f64 {
    xs.into_iter().fold(f64::INFINITY, min)
}

/// A JS Map's order: insertion order; a set of an existing key keeps its place, a delete keeps the rest's order.
#[derive(Clone, Debug, PartialEq)]
pub struct OMap<K: PartialEq + Copy, V>(pub Vec<(K, V)>);
impl<K: PartialEq + Copy, V> Default for OMap<K, V> {
    fn default() -> Self {
        OMap(Vec::new())
    }
}
impl<K: PartialEq + Copy, V> OMap<K, V> {
    pub fn new() -> Self {
        OMap(Vec::new())
    }
    pub fn get(&self, k: K) -> Option<&V> {
        self.0.iter().find(|e| e.0 == k).map(|e| &e.1)
    }
    pub fn get_mut(&mut self, k: K) -> Option<&mut V> {
        self.0.iter_mut().find(|e| e.0 == k).map(|e| &mut e.1)
    }
    pub fn has(&self, k: K) -> bool {
        self.0.iter().any(|e| e.0 == k)
    }
    pub fn set(&mut self, k: K, v: V) {
        match self.0.iter_mut().find(|e| e.0 == k) {
            Some(e) => e.1 = v,
            None => self.0.push((k, v)),
        }
    }
    pub fn delete(&mut self, k: K) {
        if let Some(i) = self.0.iter().position(|e| e.0 == k) {
            self.0.remove(i);
        }
    }
    pub fn len(&self) -> usize {
        self.0.len()
    }
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
    pub fn values(&self) -> impl Iterator<Item = &V> {
        self.0.iter().map(|e| &e.1)
    }
}

/* ---------- jobs ---------- */

/// a Job's TypeScript name
pub fn job_name(j: Job) -> &'static str {
    match j {
        Job::Carry => "carry",
        Job::Attack => "attack",
        Job::Defend => "defend",
        Job::Chase => "chase",
        Job::Regrab => "regrab",
        Job::Escort => "escort",
        Job::Button => "button",
        Job::Anti => "anti",
    }
}
/// a Job by its TypeScript name
pub fn job_from_name(s: &str) -> Option<Job> {
    Some(match s {
        "carry" => Job::Carry,
        "attack" => Job::Attack,
        "defend" => Job::Defend,
        "chase" => Job::Chase,
        "regrab" => Job::Regrab,
        "escort" => Job::Escort,
        "button" => Job::Button,
        "anti" => Job::Anti,
        _ => return None,
    })
}
const fn asg(job: Job, slot: i32) -> Assignment {
    Assignment { job, slot, btn: None, mark: None }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Chase {
    pub cid: u8,
    pub since: i64,
    pub n: i32,
    pub n_at: i64,
    pub ic: f64,
    pub ic_at: i64,
    pub ic_was: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BtnHold {
    pub i: usize,
    pub holder: u8,
    pub since: i64,
}
/// botTeam.ts Plan (one per room and team)
#[derive(Clone, Debug, PartialEq)]
pub struct Plan {
    pub at: i64,
    pub key: String,
    pub key_seen: i64,
    pub want_d: i32,
    pub pend_d: i32,
    pub pend_since: i64,
    pub jobs: OMap<u8, Assignment>,
    pub btn: Option<BtnHold>,
    pub btn_at: i64,
    pub btn_key: String,
    /// btnBest: the button feature (None: null) and its worth
    pub btn_best: (Option<usize>, f64),
    pub chase: Option<Chase>,
    /// defender id -> (enemy id, since)
    pub marks: OMap<u8, (u8, i64)>,
    pub anti_left: i64,
}
impl Default for Plan {
    fn default() -> Self {
        Plan {
            at: -1_000_000_000,
            key: String::new(),
            key_seen: 0,
            want_d: -1,
            pend_d: -1,
            pend_since: 0,
            jobs: OMap::new(),
            btn: None,
            btn_at: -1_000_000_000,
            btn_key: String::new(),
            btn_best: (None, 0.0),
            chase: None,
            marks: OMap::new(),
            anti_left: -1_000_000_000,
        }
    }
}

/// W4's per-room books (botTeam.ts plans; botPowers.ts keeps its per-bot state on the bot)
#[derive(Default)]
pub struct W4Books {
    /// team -> plan (botTeam.ts `plans`)
    pub plans: Vec<(u8, Plan)>,
}
/// W4's per-map caches (botTeam.ts btnCache, botPowers.ts spikeGrids and chokeMaps)
#[derive(Default, Clone)]
pub struct W4Data {
    pub btns: Option<Vec<usize>>,
    pub spikes: Vec<(i32, std::rc::Rc<Vec<Vec<usize>>>)>,
    pub chokes: Option<std::rc::Rc<Vec<u8>>>,
}

/* how often a team replans, and how soon after a grab or a drop, in ticks */
const REPLAN: i64 = 20;
const HOLD_D: i64 = 180;
const MARK_FAR: f64 = 32.0;
const GATE_NEAR: f64 = 16.0;
const HOLD_CHASE: i64 = 75;
const HOLD_MARK: i64 = 75;
/* CHASE_RACE */
const CR_SPARE: f64 = 0.3;
const CR_REGRAB: f64 = 26.0;
/* ANTI */
const ANTI_SOON: f64 = 4.0;
const ANTI_FAR: f64 = 22.0;
const ANTI_REACH: f64 = 1.0;
const ANTI_GAP: f64 = 2.5;
const ANTI_BACK: i64 = 45;

pub fn other_team(t: u8) -> u8 {
    if t == TEAM_RED { TEAM_BLUE } else if t == TEAM_BLUE { TEAM_RED } else { t }
}
/// shared/map.ts goalZoneTeam
pub fn goal_zone_team(m: &ParsedMap, team: u8) -> u8 {
    if m.def.get("scoreIn").and_then(|v| v.as_str()) == Some("own") { team } else { other_team(team) }
}
fn flag_of(room: &Room, team: u8) -> Option<&Feature> {
    room.map.flags.iter().map(|&i| &room.map.features[i]).find(|f| f.team == team)
}
fn pos(b: &Ball) -> (f64, f64) {
    let q = b.body.as_ref().unwrap();
    (q.x, q.y)
}
fn dist(a: &Ball, b: &Ball) -> f64 {
    match (&a.body, &b.body) {
        (Some(p), Some(q)) => hypot(p.x - q.x, p.y - q.y),
        _ => 99.0,
    }
}
fn pu(p: &Ball, name: &str) -> i64 {
    p.pu[pu_index(name)]
}
fn live(p: &Ball) -> bool {
    p.alive && p.body.is_some()
}

/* botTeam.ts situation (80) */
fn situation(cx: &mut Ctx, team: u8) -> String {
    let room: &Room = cx.room;
    let mut k = String::new();
    for &fi in &room.map.flags {
        let f = &room.map.features[fi];
        k += &format!("{}:{},", f.i, room.carrier_of(f.i).unwrap_or(0));
    }
    for p in &room.players {
        if p.team == team {
            k.push(if p.alive { 'a' } else { 'd' });
        }
    }
    if MARKEARLY {
        if let Some(mine) = flag_of(room, team) {
            let mut c = 0;
            for oi in 0..room.players.len() {
                let o = &room.players[oi];
                if o.team != team && o.team != 0 && o.alive && o.body.is_some() && o.carrying < 0 && coming_at(cx, oi, mine) {
                    c += 1;
                }
            }
            k += &format!("c{c}");
        }
    }
    k
}
/* botTeam.ts comingAt (94) */
fn coming_at(cx: &mut Ctx, oi: usize, f: &Feature) -> bool {
    let q = pos(&cx.room.players[oi]);
    let v = place_vel(cx, oi);
    let (dx, dy) = (f.cx - q.0, f.cy - q.1);
    let d = hypot(dx, dy);
    d <= MARK_FAR && d > 0.1 && (v.0 * dx + v.1 * dy) / d > 2.0
}

/* botTeam.ts gateButtons (102): buttons that drive a gate, per map */
fn gate_buttons(cx: &mut Ctx) -> Vec<usize> {
    if cx.data.w4.btns.is_none() {
        let m = &cx.room.map;
        let b = m
            .features
            .iter()
            .filter(|f| f.kind == FeatType::Button && f.targets.as_ref().is_some_and(|t| t.iter().any(|&t| m.features[t].kind == FeatType::Gate)))
            .map(|f| f.i)
            .collect();
        cx.data.w4.btns = Some(b);
    }
    cx.data.w4.btns.clone().unwrap()
}
fn blocks_team(s: i32, team: u8) -> bool {
    s == 1 || (s == 2 && team != TEAM_RED) || (s == 3 && team != TEAM_BLUE)
}
fn gate_code(g: Gate) -> i32 {
    match g {
        Gate::Off => 0,
        Gate::All => 1,
        Gate::Red => 2,
        Gate::Blue => 3,
        /* (gatePressed only; never a gate's state) */
        Gate::Team => 0,
    }
}

/* botTeam.ts statesBare (116) */
fn states_bare(room: &Room, team: u8) -> Vec<i32> {
    let mut s: Vec<i32> = room.feat.iter().map(|f| f.s).collect();
    let reach = PHYS.ball_radius + PHYS.button_radius;
    for (gi, btns) in &room.gate_buttons {
        let g = &room.map.features[*gi];
        if g.kind != FeatType::Gate {
            continue;
        }
        let (mut ours, mut red, mut blue, mut other) = (false, 0, 0, false);
        for &bi in btns {
            let b = &room.map.features[bi];
            if room.feat[bi].s == 0 {
                continue;
            }
            let mut anyone = false;
            for p in &room.players {
                if !live(p) {
                    continue;
                }
                let q = pos(p);
                if hypot(q.0 - b.cx, q.1 - b.cy) >= reach {
                    continue;
                }
                anyone = true;
                if p.team == team && p.level.is_some() {
                    ours = true;
                    continue;
                }
                if p.team == TEAM_RED {
                    red += 1;
                } else if p.team == TEAM_BLUE {
                    blue += 1;
                } else {
                    other = true;
                }
            }
            if !anyone {
                other = true;
            }
        }
        if !ours || other {
            continue;
        }
        let mut state = g.gate_default.unwrap_or(Gate::Off);
        if red != 0 || blue != 0 {
            let pr = g.gate_pressed.unwrap_or(Gate::Off);
            state = if pr == Gate::Team {
                if red != 0 && blue == 0 { Gate::Red } else if blue != 0 && red == 0 { Gate::Blue } else { g.gate_default.unwrap_or(Gate::Off) }
            } else {
                pr
            };
        }
        s[*gi] = gate_code(state);
    }
    s
}

/* botTeam.ts statesWith (152) */
fn states_with(room: &Room, b: &Feature, team: u8, enemy_on: bool, bare: &[i32]) -> Vec<i32> {
    let mut s = bare.to_vec();
    for &t in b.targets.as_deref().unwrap_or(&[]) {
        let g = &room.map.features[t];
        if g.kind != FeatType::Gate {
            continue;
        }
        let pr = g.gate_pressed.unwrap_or(Gate::Off);
        let state = if pr == Gate::Team {
            if enemy_on { g.gate_default.unwrap_or(Gate::Off) } else if team == TEAM_RED { Gate::Red } else { Gate::Blue }
        } else {
            pr
        };
        s[t] = gate_code(state);
    }
    s
}

/// a place a route search goes to: (x, y, layer)
type To = (i32, i32, i32);

/* botTeam.ts costWith (165) */
fn cost_with(d: &mut BotData, room: &Room, states: &[i32], team: u8, to: To, from: (f64, f64)) -> f64 {
    let m = &room.map;
    let g = grid_for(d, m);
    let mut blocked = vec![0u8; (g.w * g.h) as usize];
    for f in &m.features {
        if f.kind == FeatType::Gate && blocks_team(states[f.i], team) {
            blocked[stack_cell(&g, f.layer.unwrap_or(0) as i32, f.x, f.y) as usize] = 1;
        }
    }
    let fx = max(0.0, min((m.w - 1) as f64, from.0.floor())) as i32;
    let fy = max(0.0, min((m.h - 1) as f64, from.1.floor())) as i32;
    blocked[(fy * m.w + fx) as usize] = 0;
    let v = route_cost(d, m, fy * m.w + fx, stack_cell(&g, to.2, to.0, to.1), &blocked);
    min(v, 200.0)
}

/* botTeam.ts onButton (178) */
fn on_button(room: &Room, b: &Feature, team: u8) -> bool {
    for p in &room.players {
        if p.team != team || !live(p) {
            continue;
        }
        let q = pos(p);
        if hypot(q.0 - b.cx, q.1 - b.cy) < 0.8 {
            return true;
        }
    }
    false
}

/* botTeam.ts zoneCell (189) */
fn zone_cell(d: &mut BotData, room: &Room, team: u8, from: &Ball) -> Option<To> {
    let m = &room.map;
    let z = field_to_zone(d, m, goal_zone_team(m, team));
    let (Some(z), Some(_)) = (z, &from.body) else { return None };
    let q = pos(from);
    let r = route_down(m, &z, q.0, q.1, 400);
    let k = *r.last()?;
    Some((k % m.w, k / m.w, 0))
}

/* botTeam.ts bestButton (198) */
fn best_button(cx: &mut Ctx, team: u8, our_carrier: Option<usize>, their_carrier: Option<usize>, attacker: Option<usize>) -> (Option<usize>, f64) {
    let room: &Room = cx.room;
    let m = &room.map;
    let btns = gate_buttons(cx);
    if btns.is_empty() || m.w * m.h > 20000 {
        return (None, 0.0);
    }
    let nf = mode(m) == "nf";
    let mine = flag_of(room, team);
    let theirs = flag_of(room, other_team(team));
    if !nf && (mine.is_none() || theirs.is_none()) {
        return (None, 0.0);
    }
    let cur = states_bare(room, team);
    /* (who, to, team, sign) */
    let mut cases: Vec<(usize, To, u8, f64)> = Vec::new();
    let push = |d: &mut BotData, who: Option<usize>, t: u8, ctf: Option<&Feature>, sign: f64, cases: &mut Vec<(usize, To, u8, f64)>| {
        let Some(w) = who else { return };
        if room.players[w].body.is_none() {
            return;
        }
        let to = if nf { zone_cell(d, room, t, &room.players[w]) } else { ctf.map(|f| (f.x, f.y, f.layer.unwrap_or(0) as i32)) };
        if let Some(to) = to {
            cases.push((w, to, t, sign));
        }
    };
    push(cx.data, our_carrier, team, mine, 1.0, &mut cases);
    push(cx.data, their_carrier, other_team(team), theirs, -1.0, &mut cases);
    if cases.is_empty() && !nf {
        push(cx.data, attacker, team, theirs, 1.0, &mut cases);
    }
    if cases.is_empty() {
        return (None, 0.0);
    }
    let mut best: Option<usize> = None;
    let mut bv = 0.0;
    let base: Vec<f64> = cases.iter().map(|c| cost_with(cx.data, room, &cur, c.2, c.1, pos(&room.players[c.0]))).collect();
    let mut near = btns.clone();
    let p0 = pos(&room.players[cases[0].0]);
    js_sort(&mut near, |a, b| {
        let (fa, fb) = (&m.features[a], &m.features[b]);
        hypot(fa.cx - p0.0, fa.cy - p0.1) - hypot(fb.cx - p0.0, fb.cy - p0.1)
    });
    near.truncate(6);
    for &bi in &near {
        let b = &m.features[bi];
        let s = states_with(room, b, team, on_button(room, b, other_team(team)), &cur);
        if s.iter().zip(&cur).all(|(v, c)| v == c) {
            continue;
        }
        let mut v = 0.0;
        for (i, c) in cases.iter().enumerate() {
            let wp = pos(&room.players[c.0]);
            let near_gate = b.targets.as_deref().unwrap_or(&[]).iter().any(|&ti| {
                let gt = &m.features[ti];
                gt.kind == FeatType::Gate && hypot(gt.cx - wp.0, gt.cy - wp.1) < GATE_NEAR
            });
            if !near_gate {
                continue;
            }
            let after = cost_with(cx.data, room, &s, c.2, c.1, wp);
            v += c.3 * (base[i] - after);
        }
        if v > bv {
            bv = v;
            best = Some(bi);
        }
    }
    (best, bv)
}

/* botTeam.ts wantDefenders (239) */
fn want_defenders(room: &Room, team: u8, n: i32) -> i32 {
    if n < 2 {
        return 0;
    }
    let mut d = n / 2;
    let ti = if team == TEAM_RED { 0 } else { 1 };
    let diff = room.score[ti] - room.score[1 - ti];
    let left = if room.phase == Phase::Playing && room.phase_ends > 0 { (room.phase_ends - room.tick) as f64 / 60.0 } else { f64::INFINITY };
    if diff > 0 && (left < 90.0 || diff >= 2) {
        d += 1;
    }
    if diff < 0 && (left < 120.0 || diff <= -2) {
        d -= 1;
    }
    (if n >= 3 { 1 } else { 0 }).max((n - 1).min(d))
}

/// botTeam.ts teamJob (252): this bot's job, replanning the team when it's time. `smart`: who follows the plan (bot.ts:
/// a Bot whose skill's tactics are 2 or more); `react`: ticks before the team reacts to a grab or a drop.
pub fn team_job(cx: &mut Ctx, me: usize, smart: &dyn Fn(&Ball) -> bool, react: f64, judge: bool) -> Assignment {
    let room: &Room = cx.room;
    let (me_id, me_team, me_carrying) = (room.players[me].id, room.players[me].team, room.players[me].carrying);
    let pi = match cx.books.w4.plans.iter().position(|e| e.0 == me_team) {
        Some(i) => i,
        None => {
            cx.books.w4.plans.push((me_team, Plan::default()));
            cx.books.w4.plans.len() - 1
        }
    };
    let mut plan = std::mem::take(&mut cx.books.w4.plans[pi].1);
    let t = room.tick;
    let key = situation(cx, me_team);
    if key != plan.key {
        if plan.key_seen <= plan.at || plan.key_seen > t {
            plan.key_seen = t;
        }
        if (t - plan.key_seen) as f64 >= react {
            replan(cx, me_team, &mut plan, smart, key, judge);
        }
    } else if t - plan.at >= REPLAN || !plan.jobs.has(me_id) {
        replan(cx, me_team, &mut plan, smart, key, judge);
    }
    let out = plan.jobs.get(me_id).copied().unwrap_or(asg(if me_carrying >= 0 { Job::Carry } else { Job::Attack }, 0));
    cx.books.w4.plans[pi].1 = plan;
    out
}

/* botTeam.ts replan (266) */
fn replan(cx: &mut Ctx, team: u8, plan: &mut Plan, smart: &dyn Fn(&Ball) -> bool, key: String, judge: bool) {
    let room: &Room = cx.room;
    let m = &room.map;
    let t = room.tick;
    plan.at = t;
    plan.key = key.clone();
    plan.key_seen = t + 1;
    if mode(m) == "nf" {
        return replan_nf(cx, team, plan, smart);
    }
    let mine_i = flag_of(room, team).map(|f| f.i as i64).unwrap_or(-1);
    if !room.carrier.iter().any(|c| c.0 as i64 == mine_i) {
        plan.chase = None;
    }
    let mine = flag_of(room, team);
    let theirs = flag_of(room, other_team(team));
    let old = std::mem::take(&mut plan.jobs);
    let (Some(mine), Some(theirs)) = (mine, theirs) else { return };
    let d_mine = field_to(cx.data, m, mine.cx, mine.cy, None);
    let d_theirs = field_to(cx.data, m, theirs.cx, theirs.cy, None);
    let to_mine = |p: usize| -> f64 {
        let b = &room.players[p];
        if let Some(q) = b.body.as_ref() { field_at(m, d_mine.as_ref(), pos(b).0, pos(b).1, mine.cx, mine.cy, q.floor as i32) } else { 30.0 }
    };
    let to_theirs = |p: usize| -> f64 {
        let b = &room.players[p];
        if let Some(q) = b.body.as_ref() { field_at(m, d_theirs.as_ref(), pos(b).0, pos(b).1, theirs.cx, theirs.cy, q.floor as i32) } else { 30.0 }
    };
    let team_: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].team == team).collect();
    let enemies: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].team == other_team(team) && live(&room.players[i])).collect();
    let our_carrier = room.carrier_of(theirs.i).and_then(|id| room.pidx(id));
    let their_carrier = room.carrier_of(mine.i).and_then(|id| room.pidx(id));
    let bots: Vec<usize> = team_.iter().copied().filter(|&p| smart(&room.players[p]) && room.players[p].carrying < 0).collect();
    if let Some(oc) = our_carrier {
        plan.jobs.set(room.players[oc].id, asg(Job::Carry, 0));
    }
    let mut fixed_d = 0;
    for &p in &team_ {
        if smart(&room.players[p]) || Some(p) == our_carrier {
            continue;
        }
        if live(&room.players[p]) && to_mine(p) < to_theirs(p) {
            fixed_d += 1;
        }
    }
    let n = team_.len() as i32;
    let want = want_defenders(room, team, n);
    if plan.want_d < 0 {
        plan.want_d = want;
    }
    if want != plan.want_d {
        if plan.pend_d != want {
            plan.pend_d = want;
            plan.pend_since = t;
        } else if t - plan.pend_since >= HOLD_D {
            plan.want_d = want;
        }
    } else {
        plan.pend_d = -1;
    }
    let d_count = 0.max((bots.len() as i32).min(plan.want_d - fixed_d)) as usize;
    let id = |p: usize| room.players[p].id;
    let was_d = |p: usize| matches!(old.get(id(p)).map(|a| a.job), Some(Job::Defend | Job::Chase | Job::Anti));
    let grip = |p: usize| pu(&room.players[p], "grip") > t;
    let d_score = |p: usize| to_mine(p) - (if was_d(p) { 25.0 } else { 0.0 }) + (if grip(p) { 30.0 } else { 0.0 });
    let mut ordered = bots.clone();
    js_sort(&mut ordered, |a, b| d_score(a) - d_score(b));
    let defenders: Vec<usize> = ordered[..d_count].to_vec();
    let attackers: Vec<usize> = ordered[d_count..].to_vec();

    /* a gate button worth holding (looked at every second, or when the situation changes) */
    if t - plan.btn_at >= 60 || plan.btn_key != key {
        plan.btn_at = t;
        plan.btn_key = key.clone();
        let mut na = attackers.clone();
        js_sort(&mut na, |a, b| to_theirs(a) - to_theirs(b));
        let nearest_att = na.first().copied();
        plan.btn_best = best_button(cx, team, our_carrier, their_carrier, if our_carrier.is_some() || their_carrier.is_some() { None } else { nearest_att });
    }
    let (btn, v) = plan.btn_best;
    let mut btn_f: Option<usize> = None;
    if plan.btn.is_some() && btn.is_some() && btn == plan.btn.map(|b| b.i) && v >= 2.0 {
        btn_f = btn;
    } else if btn.is_some() && v >= 5.0 {
        btn_f = btn;
    }
    let mut holder: Option<usize> = None;
    if let Some(bfi) = btn_f {
        let bf = &m.features[bfi];
        let a_from = if our_carrier.is_some() { 1 } else if their_carrier.is_some() { 0 } else { 1 };
        let d_from = if their_carrier.is_some() { 2 } else { 1 };
        let mut free: Vec<usize> = attackers.iter().skip(a_from).chain(defenders.iter().skip(d_from)).copied().collect();
        if GATEHOLD {
            if let (Some(oc), Some(&a0)) = (our_carrier, attackers.first()) {
                if room.players[oc].body.is_some() && live(&room.players[a0]) && to_theirs(oc) > 10.0 {
                    let ocp = pos(&room.players[oc]);
                    let ocl = room.players[oc].body.as_ref().map_or(0, |b| b.floor) as i32;
                    let gate_in = min_all(bf.targets.as_deref().unwrap_or(&[]).iter().map(|&ti| {
                        let gt = &m.features[ti];
                        if gt.kind == FeatType::Gate { field_at(m, field_to(cx.data, m, gt.cx, gt.cy, None).as_ref(), ocp.0, ocp.1, gt.cx, gt.cy, ocl) } else { f64::INFINITY }
                    }).collect::<Vec<_>>());
                    let data = &mut *cx.data;
                    let mut by = |p: usize| {
                        let q = pos(&room.players[p]);
                        let ql = room.players[p].body.as_ref().map_or(0, |b| b.floor) as i32;
                        field_at(m, field_to(data, m, bf.cx, bf.cy, None).as_ref(), q.0, q.1, bf.cx, bf.cy, ql)
                    };
                    if !free.iter().any(|&p| live(&room.players[p]) && by(p) < gate_in) && by(a0) < gate_in {
                        free.insert(0, a0);
                    }
                }
            }
        }
        let prev = if plan.btn.map(|b| b.i) == Some(bfi) { free.iter().copied().find(|&p| id(p) == plan.btn.unwrap().holder) } else { None };
        holder = match prev {
            Some(p) => Some(p),
            None => {
                let mut c: Vec<usize> = free.iter().copied().filter(|&p| live(&room.players[p])).collect();
                js_sort(&mut c, |a, b| {
                    let (pa, pb) = (pos(&room.players[a]), pos(&room.players[b]));
                    hypot(pa.0 - bf.cx, pa.1 - bf.cy) - hypot(pb.0 - bf.cx, pb.1 - bf.cy)
                });
                c.first().copied()
            }
        };
        if let Some(h) = holder {
            if room.players[h].body.is_some() {
                let q = pos(&room.players[h]);
                if hypot(q.0 - bf.cx, q.1 - bf.cy) > 25.0 {
                    holder = None;
                }
            }
        }
    }
    plan.btn = match (holder, btn_f) {
        (Some(h), Some(bfi)) => Some(BtnHold { i: bfi, holder: id(h), since: if plan.btn.map(|b| b.i) == Some(bfi) { plan.btn.unwrap().since } else { t } }),
        _ => None,
    };
    if let (Some(h), Some(bfi)) = (holder, btn_f) {
        plan.jobs.set(id(h), Assignment { job: Job::Button, slot: 0, btn: Some(bfi), mark: None });
    }
    let prev_slot = |p: usize, job: Job| match old.get(id(p)) {
        Some(a) if a.job == job => a.slot,
        _ => 9,
    };

    if let Some(ec) = their_carrier {
        let pool: Vec<usize> = bots.iter().copied().filter(|&p| !plan.jobs.has(id(p))).collect();
        carrier_roles(cx, team, plan, &old, &pool, &team_, smart, ec, our_carrier, judge, &to_mine, &to_theirs, d_theirs.as_ref());
    } else {
        let mut ds: Vec<usize> = defenders.iter().copied().filter(|&p| !plan.jobs.has(id(p))).collect();
        js_sort(&mut ds, |a, b| {
            let d = (prev_slot(a, Job::Defend) - prev_slot(b, Job::Defend)) as f64;
            if d != 0.0 { d } else { to_mine(a) - to_mine(b) }
        });
        mark_roles(cx, plan, &ds, &enemies, &to_mine);
        /* our carrier on its way home into our half: a defender with nobody to mark goes out to escort them in */
        if let Some(oc) = our_carrier {
            if to_mine(oc) < to_theirs(oc) {
                let mut sp: Vec<usize> = ds
                    .iter()
                    .copied()
                    .filter(|&p| plan.jobs.get(id(p)).is_some_and(|j| j.slot > 0 && j.mark.is_none()))
                    .collect();
                js_sort(&mut sp, |a, b| dist(&room.players[a], &room.players[oc]) - dist(&room.players[b], &room.players[oc]));
                if let Some(&s) = sp.first() {
                    plan.jobs.set(id(s), asg(Job::Escort, 0));
                }
            }
        }
    }
    /* everyone the chase left free plays offense (with our flag out, defenders too: their flag for a standoff) */
    let mut att: Vec<usize> = (if their_carrier.is_some() { &bots } else { &attackers }).iter().copied().filter(|&p| !plan.jobs.has(id(p))).collect();
    if our_carrier.is_some() {
        js_sort(&mut att, |a, b| to_theirs(a) - to_theirs(b));
        let mut e = 0;
        for (i, &p) in att.iter().enumerate() {
            if i == 0 && n >= 3 {
                plan.jobs.set(id(p), asg(Job::Regrab, 0));
            } else {
                plan.jobs.set(id(p), asg(Job::Escort, e));
                e += 1;
            }
        }
    } else {
        let g = |p: usize| if prev_slot(p, Job::Attack) == 0 { 6.0 } else { 0.0 };
        js_sort(&mut att, |a, b| to_theirs(a) - g(a) - (to_theirs(b) - g(b)));
        for (i, &p) in att.iter().enumerate() {
            plan.jobs.set(id(p), asg(Job::Attack, i as i32));
        }
    }
}

/* botTeam.ts carrierRoles (412) */
#[allow(clippy::too_many_arguments)]
fn carrier_roles(
    cx: &mut Ctx,
    team: u8,
    plan: &mut Plan,
    old: &OMap<u8, Assignment>,
    pool: &[usize],
    team_: &[usize],
    smart: &dyn Fn(&Ball) -> bool,
    e: usize,
    our_carrier: Option<usize>,
    judge: bool,
    to_mine: &dyn Fn(usize) -> f64,
    to_theirs: &dyn Fn(usize) -> f64,
    d_theirs: Option<&Field>,
) {
    let room: &Room = cx.room;
    let m = &room.map;
    let t = room.tick;
    let mine = flag_of(room, team).unwrap();
    let n = team_.len() as i32;
    let eb = &room.players[e];
    if eb.body.is_none() {
        return;
    }
    let id = |p: usize| room.players[p].id;
    let ep = pos(eb);
    let ev = place_vel(cx, e);
    let es = max(3.0, hypot(ev.0, ev.1));
    let s = room.phys.max_speed * 1.15;
    let route = match d_theirs {
        Some(f) => route_down(m, f, ep.0, ep.1, 160),
        None => Vec::new(),
    };
    let home = to_theirs(e) / es;
    let race_on = CHASERACE && judge;
    let theirs_f = flag_of(room, other_team(team));
    let escape = if race_on { min(home, pad_escape(cx.data, room, e, theirs_f, &route, es)) } else { f64::INFINITY };
    let e_t = to_theirs(e);
    let e_m = to_mine(e);
    let d_e = |p: usize| -> f64 {
        let b = &room.players[p];
        if b.body.is_none() {
            return 99.0;
        }
        let q = pos(b);
        max(max(hypot(q.0 - ep.0, q.1 - ep.1), (to_theirs(p) - e_t).abs()), (to_mine(p) - e_m).abs())
    };
    let mut ic: OMap<u8, f64> = OMap::new();
    for &p in pool {
        let b = &room.players[p];
        if !live(b) {
            ic.set(b.id, 99.0);
            continue;
        }
        let q = pos(b);
        let dc = d_e(p);
        let dt = to_theirs(p);
        let mut best = if dc < 1.5 { dc / s } else { dc / max(1.0, s - es * 0.6) };
        let (mut walked, mut px, mut py) = (0.0, ep.0, ep.1);
        let mut i = 0;
        while i < route.len() {
            let k = route[i];
            let (ccx, ccy) = ((k % m.w) as f64 + 0.5, (k / m.w) as f64 + 0.5);
            walked += hypot(ccx - px, ccy - py);
            px = ccx;
            py = ccy;
            let tc = walked / es;
            if tc >= best {
                break;
            }
            let d = max(max(hypot(ccx - q.0, ccy - q.1), (dc - walked).abs()), if let Some(f) = d_theirs { (dt - f[k as usize] as f64).abs() } else { 0.0 });
            if d / s <= tc {
                best = tc;
                break;
            }
            i += 2;
        }
        ic.set(b.id, best);
    }
    let icv = |p: usize| ic.get(id(p)).copied().unwrap_or(f64::NAN);
    let was = |p: usize, j: Job| old.get(id(p)).map(|a| a.job) == Some(j);
    let mut live_: Vec<usize> = pool.iter().copied().filter(|&p| live(&room.players[p])).collect();
    js_sort(&mut live_, |a, b| icv(a) - icv(b));
    let best_ic = if live_.is_empty() { 99.0 } else { icv(live_[0]) };
    let (mut people_on, mut people_home) = (0, false);
    for &p in team_ {
        let b = &room.players[p];
        if smart(b) || Some(p) == our_carrier || !live(b) {
            continue;
        }
        if dist(b, eb) < 9.0 {
            people_on += 1;
        } else {
            let q = pos(b);
            if hypot(q.0 - mine.cx, q.1 - mine.cy) < 5.0 {
                people_home = true;
            }
        }
    }
    let fresh = plan.chase.as_ref().is_none_or(|c| c.cid != eb.id);
    if fresh {
        plan.chase = Some(Chase { cid: eb.id, since: t, n: 0, n_at: -1_000_000_000, ic: best_ic, ic_at: t, ic_was: best_ic });
    }
    let ch = plan.chase.as_mut().unwrap();
    if t - ch.ic_at >= 60 {
        ch.ic_was = ch.ic;
        ch.ic = best_ic;
        ch.ic_at = t;
    }
    let base = if n <= 2 { 1 } else if n <= 5 { 2 } else if n <= 7 { 3 } else { 4 };
    let can_cap = our_carrier.is_none();
    let theirs = theirs_f.unwrap();
    let span = field_at(m, d_theirs, mine.cx, mine.cy, theirs.cx, theirs.cy, mine.layer.unwrap_or(0) as i32);
    let close = can_cap && to_theirs(e) <= max(10.0, 0.35 * span);
    let stalled = t - ch.since >= 420;
    let away = hypot(ev.0, ev.1) > room.phys.max_speed * 1.3 || pu(eb, "grip") > t || best_ic > ch.ic_was + 0.5;
    let mut want = base;
    if best_ic <= 0.45 && !live_.is_empty() && dist(&room.players[live_[0]], eb) < 2.5 && pu(eb, "grip") <= t {
        want = 1;
    } else if close || stalled || away {
        want = base + 1;
    }
    if our_carrier.is_some() {
        want = want.min(if n >= 4 { 2 } else { 1 });
    }
    want = 0.max(want - people_on);
    want = want.min(1.max(n - 1 - if our_carrier.is_some() { 1 } else { 0 }));
    let mut all_in = 0;
    if judge && can_cap && home < 2.2 {
        all_in = live_.iter().filter(|&&p| icv(p) <= home + 0.4).count() as i32;
    }
    let sharp = fresh || all_in > want || (ch.n == 1 && want > 1 && best_ic > 0.9);
    if want != ch.n && (sharp || t - ch.n_at >= HOLD_CHASE) {
        ch.n = want;
        ch.n_at = t;
    }
    let ln = live_.len() as i32;
    let n_chase = (ch.n.min(if n >= 3 { 1.max(ln - 1) } else { ln })).max(all_in);
    let score = |p: usize| icv(p) - if was(p, Job::Chase) { 0.35 } else { 0.0 };
    let can_catch = |p: usize| ic.get(id(p)).copied().unwrap_or(99.0) + CR_SPARE < escape;
    let carrier_chased = our_carrier.is_some_and(|oc| {
        let ob = &room.players[oc];
        ob.body.is_some() && room.players.iter().any(|o| o.id != eb.id && o.team != team && o.team != 0 && live(o) && o.carrying < 0 && dist(o, ob) < 4.0)
    });
    let mut chasers: Vec<usize> = if race_on && carrier_chased { live_.iter().copied().filter(|&p| can_catch(p)).collect() } else { live_.clone() };
    js_sort(&mut chasers, |a, b| score(a) - score(b));
    chasers.truncate(n_chase.max(0) as usize);
    let was_head = |p: usize| matches!(old.get(id(p)), Some(a) if a.job == Job::Chase && a.slot == 0);
    js_sort(&mut chasers, |a, b| d_e(a) - (if was_head(a) { 2.0 } else { 0.0 }) - (d_e(b) - if was_head(b) { 2.0 } else { 0.0 }));
    {
        /* (no read-ahead: BOT_FLAGS.readahead is off) */
        let catchers: Vec<usize> = if race_on { chasers.iter().copied().filter(|&p| can_catch(p)).collect() } else { chasers.clone() };
        let head = if !catchers.is_empty() {
            if race_on {
                let at = chasers.iter().position(|&p| p == catchers[0]).unwrap();
                Some(chasers.remove(at))
            } else {
                Some(chasers.remove(0))
            }
        } else {
            None
        };
        js_sort(&mut chasers, |a, b| icv(a) - icv(b));
        if let Some(h) = head {
            chasers.insert(0, h);
        }
        if head.is_none() && !chasers.is_empty() {
            for (i, &p) in chasers.iter().enumerate() {
                plan.jobs.set(id(p), asg(Job::Chase, i as i32 + 1));
            }
            chasers.clear();
        }
    }
    for (i, &p) in chasers.iter().enumerate() {
        plan.jobs.set(id(p), asg(Job::Chase, i as i32));
    }
    let mut rest: Vec<usize> = pool.iter().copied().filter(|&p| !plan.jobs.has(id(p))).collect();
    let threat = room.players.iter().enumerate().any(|(oi, o)| o.team != team && o.id != eb.id && live(o) && to_mine(oi) <= 20.0);
    /* anti(): our stand, held by the one nearest home */
    let anti = |plan: &mut Plan, rest: &mut Vec<usize>, chasers: &mut Vec<usize>| {
        if people_home || rest.is_empty() {
            return;
        }
        if !(n >= 4 || threat) {
            return;
        }
        let mut r = rest.clone();
        let g = |x: usize| if was(x, Job::Anti) { 6.0 } else { 0.0 };
        js_sort(&mut r, |x, y| to_mine(x) - g(x) - (to_mine(y) - g(y)));
        let a = r[0];
        if ANTISIT && judge {
            let need = anti_need(room, team, a, e, our_carrier, chasers, &ic, team_);
            let value = anti_value(room, team, e, to_mine);
            if need.0 > value {
                plan.anti_left = t;
                if need.1 {
                    plan.jobs.set(id(a), asg(Job::Chase, chasers.len() as i32));
                    chasers.push(a);
                    rest.retain(|&p| p != a);
                }
                return;
            }
            if t - plan.anti_left < ANTI_BACK && value < 0.9 {
                return;
            }
        }
        plan.jobs.set(id(a), asg(Job::Anti, 0));
        rest.retain(|&p| p != a);
    };
    if let Some(oc) = our_carrier {
        let ob = &room.players[oc];
        if race_on && carrier_chased {
            let mut rg: Vec<usize> = rest.iter().copied().filter(|&p| to_theirs(p) < CR_REGRAB && dist(&room.players[p], ob) > 4.0).collect();
            js_sort(&mut rg, |a, b| to_theirs(a) - to_theirs(b));
            if let Some(&g) = rg.first() {
                plan.jobs.set(id(g), asg(Job::Regrab, 0));
                rest.retain(|&p| p != g);
            }
        }
        if super::defense::def_on(super::defense::DEF_REGRAB | super::defense::DEF_RG_BOTH) {
            regrab_both_out(room, plan, &mut rest, &chasers, n, to_theirs);
        }
        let escorts = rest.len().min(if n >= 6 { 2 } else { 1 });
        let g = |p: usize| if was(p, Job::Escort) { 4.0 } else { 0.0 };
        js_sort(&mut rest, |a, b| dist(&room.players[a], ob) - g(a) - (dist(&room.players[b], ob) - g(b)));
        for (i, &p) in rest.iter().enumerate().take(escorts) {
            plan.jobs.set(id(p), asg(Job::Escort, i as i32));
        }
        rest.drain(..escorts);
        if n >= 5 {
            anti(plan, &mut rest, &mut chasers);
        }
        if !rest.is_empty() {
            js_sort(&mut rest, |a, b| to_theirs(a) - to_theirs(b));
            if to_theirs(rest[0]) < 14.0 && !plan.jobs.values().any(|j| j.job == Job::Regrab) {
                let r0 = rest.remove(0);
                plan.jobs.set(id(r0), asg(Job::Regrab, 0));
            }
        }
        for (i, &p) in rest.iter().enumerate() {
            plan.jobs.set(id(p), asg(Job::Escort, (escorts + i) as i32));
        }
    } else {
        anti(plan, &mut rest, &mut chasers);
        if super::defense::def_on(super::defense::DEF_REGRAB | super::defense::DEF_RG_OUT) {
            grab_with_ours_out(room, plan, pool, &chasers, n, home, to_theirs, &was);
        }
        if FLAGOUTGRAB && judge && chasers.len() >= 2 && !pool.iter().any(|&p| live(&room.players[p]) && !plan.jobs.has(id(p))) {
            let esc = min(home, pad_escape(cx.data, room, e, theirs_f, &route, es));
            let holds = |p: usize| ic.get(id(p)).copied().unwrap_or(99.0) + CR_SPARE < esc;
            let mut c: Vec<usize> = chasers.iter().copied().filter(|&c| live(&room.players[c]) && plan.jobs.get(id(c)).map(|j| j.slot) != Some(0)).collect();
            let g = |p: usize| if was(p, Job::Attack) { 6.0 } else { 0.0 };
            js_sort(&mut c, |a, b| to_theirs(a) - g(a) - (to_theirs(b) - g(b)));
            let grabber = c.into_iter().find(|&c| chasers.iter().any(|&o| o != c && live(&room.players[o]) && holds(o)));
            if let Some(g) = grabber {
                plan.jobs.delete(id(g));
            }
        }
    }
}

/// defregrab (defense.rs), both flags out, 3 or more a side: a bot always on the regrab spot so their flag is ours again
/// the moment our carrier is tagged; the free bot nearest their stand, else (4 or more) the chaser nearest it that is
/// not the head
fn regrab_both_out(room: &Room, plan: &mut Plan, rest: &mut Vec<usize>, chasers: &[usize], n: i32, to_theirs: &dyn Fn(usize) -> f64) {
    if n < 3 || plan.jobs.values().any(|j| j.job == Job::Regrab) {
        return;
    }
    let id = |p: usize| room.players[p].id;
    let mut rg: Vec<usize> = rest.iter().copied().filter(|&p| live(&room.players[p])).collect();
    js_sort(&mut rg, |a, b| to_theirs(a) - to_theirs(b));
    if let Some(&g) = rg.first() {
        plan.jobs.set(id(g), asg(Job::Regrab, 0));
        rest.retain(|&p| p != g);
        return;
    }
    if n >= 4 && chasers.len() >= 2 {
        let mut c: Vec<usize> = chasers.iter().copied().skip(1).filter(|&p| live(&room.players[p])).collect();
        js_sort(&mut c, |a, b| to_theirs(a) - to_theirs(b));
        if let Some(&g) = c.first() {
            plan.jobs.set(id(g), asg(Job::Regrab, 0));
        }
    }
}

/// defregrab (defense.rs), our flag out and theirs home, nobody free to go for theirs: who goes. 3 or more a side: of
/// two or more chasers, the one nearest their stand that is not the head (holding their flag, they cannot cap; a cap
/// by them is answered). 2 a side: the chaser that is not the head, only when it gets to their flag before their
/// carrier gets home (else both chase).
#[allow(clippy::too_many_arguments)]
fn grab_with_ours_out(room: &Room, plan: &mut Plan, pool: &[usize], chasers: &[usize], n: i32, home: f64, to_theirs: &dyn Fn(usize) -> f64, was: &dyn Fn(usize, Job) -> bool) {
    let id = |p: usize| room.players[p].id;
    if chasers.len() < 2 || pool.iter().any(|&p| live(&room.players[p]) && !plan.jobs.has(id(p))) {
        return;
    }
    let mut c: Vec<usize> = chasers.iter().copied().filter(|&p| live(&room.players[p]) && plan.jobs.get(id(p)).map(|j| j.slot) != Some(0)).collect();
    let g = |p: usize| if was(p, Job::Attack) { 6.0 } else { 0.0 };
    js_sort(&mut c, |a, b| to_theirs(a) - g(a) - (to_theirs(b) - g(b)));
    let Some(&p) = c.first() else { return };
    if n >= 3 || to_theirs(p) / room.phys.max_speed < home {
        plan.jobs.delete(id(p));
    }
}

/* botTeam.ts padEscape (603) */
fn pad_escape(d: &mut BotData, room: &Room, e: usize, theirs: Option<&Feature>, route: &[i32], es: f64) -> f64 {
    let m = &room.map;
    let eb = &room.players[e];
    let Some(theirs) = theirs else { return f64::INFINITY };
    if eb.body.is_none() || m.gravity != 0.0 || m.is_layered() || route.is_empty() {
        return f64::INFINITY;
    }
    let shots = pad_shots_for(d, m, &room.phys, eb.team, true);
    let Some(shots) = shots.filter(|s| !s.is_empty()) else { return f64::INFINITY };
    let fi = m.flags.iter().position(|&f| f == theirs.i).unwrap();
    let q = pos(eb);
    let (mut walked, mut px, mut py, mut best) = (0.0, q.0, q.1, f64::INFINITY);
    let mut i = 0;
    while i < route.len() && walked / es < best {
        let k = route[i];
        let (ccx, ccy) = ((k % m.w) as f64 + 0.5, (k / m.w) as f64 + 0.5);
        let d = hypot(ccx - px, ccy - py);
        walked += d;
        for ps in shots.iter() {
            let f = &m.features[ps.pad];
            if (f.team != 0 && f.team != eb.team) || (f.cx - ccx).abs() > 1.3 || (f.cy - ccy).abs() > 1.3 || room.feat[f.i].s == 0 {
                continue;
            }
            let nk = route[(i + 1).min(route.len() - 1)];
            let (nx, ny) = ((nk % m.w) as f64 + 0.5, (nk / m.w) as f64 + 0.5);
            let (ux, uy) = (nx - px, ny - py);
            let ul = {
                let h = hypot(ux, uy);
                if h == 0.0 || h.is_nan() { 1.0 } else { h }
            };
            let a0 = round((atan2(uy / ul, ux / ul) / (std::f64::consts::PI * 2.0)) * SHOT_N as f64);
            let nn = SHOT_N as f64;
            for da in -2..=2 {
                let a = (((a0 + da as f64) % nn) + nn) % nn;
                let a = a as usize;
                if ps.n[a] > 0 && ps.flag_t[fi][a] >= 0 {
                    best = min(best, max(0.0, walked - 1.0) / es);
                    break;
                }
            }
        }
        px = ccx;
        py = ccy;
        i += 1;
    }
    best
}

/* botTeam.ts antiValue (638) */
fn anti_value(room: &Room, team: u8, e: usize, to_mine: &dyn Fn(usize) -> f64) -> f64 {
    let (mut best, mut near) = (f64::INFINITY, 0);
    for (oi, o) in room.players.iter().enumerate() {
        if o.team == team || oi == e || !live(o) || o.carrying >= 0 {
            continue;
        }
        let d = to_mine(oi);
        if d < best {
            best = d;
        }
        if d <= ANTI_FAR {
            near += 1;
        }
    }
    if best == f64::INFINITY {
        return 0.0;
    }
    let v = max(0.0, min(1.0, (ANTI_FAR - best) / (ANTI_FAR - ANTI_SOON)));
    min(1.0, v + if near >= 2 { 0.2 } else { 0.0 })
}

/* botTeam.ts antiNeed (655): (score, chase) */
#[allow(clippy::too_many_arguments)]
fn anti_need(room: &Room, team: u8, a: usize, _e: usize, our_carrier: Option<usize>, chasers: &[usize], ic: &OMap<u8, f64>, team_: &[usize]) -> (f64, bool) {
    let id = |p: usize| room.players[p].id;
    let my_ic = ic.get(id(a)).copied().unwrap_or(99.0);
    let best_ic = chasers.iter().fold(99.0, |b, &p| min(b, ic.get(id(p)).copied().unwrap_or(99.0)));
    if my_ic <= ANTI_REACH {
        return (1.0, true);
    }
    if best_ic >= ANTI_GAP && my_ic < 99.0 {
        return (0.7, true);
    }
    if let Some(oc) = our_carrier {
        let ob = &room.players[oc];
        if ob.body.is_some() {
            let cp = pos(ob);
            let chased = room.players.iter().any(|o| o.team != team && live(o) && o.carrying < 0 && {
                let q = pos(o);
                hypot(q.0 - cp.0, q.1 - cp.1) < 5.0
            });
            let escort = team_.iter().any(|&p| p != a && p != oc && live(&room.players[p]) && {
                let q = pos(&room.players[p]);
                hypot(q.0 - cp.0, q.1 - cp.1) < 6.0
            });
            let ap = room.players[a].body.as_ref().map(|b| (b.x, b.y));
            let nearest = !team_.iter().any(|&p| p != a && p != oc && live(&room.players[p]) && {
                let q = pos(&room.players[p]);
                /* (a's body: a pool ball is alive with one, here or the TS reads undefined.x and throws) */
                let ap = ap.unwrap();
                hypot(q.0 - cp.0, q.1 - cp.1) < hypot(ap.0 - cp.0, ap.1 - cp.1)
            });
            if chased && !escort && nearest {
                return (0.8, false);
            }
        }
    }
    let ours = team_.iter().filter(|&&p| room.players[p].alive).count();
    let theirs = room.players.iter().filter(|o| o.team != team && o.team != 0 && o.alive).count();
    if ours < theirs {
        return (0.6, false);
    }
    (0.0, false)
}

/* botTeam.ts markRoles (684) */
fn mark_roles(cx: &mut Ctx, plan: &mut Plan, ds: &[usize], enemies: &[usize], to_mine: &dyn Fn(usize) -> f64) {
    let room: &Room = cx.room;
    let t = room.tick;
    let id = |p: usize| room.players[p].id;
    let mine_f = ds.first().and_then(|&d| flag_of(room, room.players[d].team));
    let mut threats: Vec<usize> = Vec::new();
    for &e in enemies {
        if room.players[e].carrying >= 0 {
            continue;
        }
        let tm = to_mine(e);
        let ok = tm <= 24.0 || (MARKEARLY && mine_f.is_some() && tm <= MARK_FAR && coming_at(cx, e, mine_f.unwrap()));
        if ok {
            threats.push(e);
        }
    }
    js_sort(&mut threats, |a, b| to_mine(a) - to_mine(b));
    let ids: Vec<u8> = threats.iter().map(|&e| id(e)).collect();
    let danger = |e: usize| pu(&room.players[e], "hunter") > t || pu(&room.players[e], "grip") > t || to_mine(e) <= 4.0;
    let guard = ds.first().copied();
    let markers: Vec<usize> = ds.iter().skip(1).copied().collect();
    let mut marks: OMap<u8, u8> = OMap::new();
    let mut taken: OMap<u8, i32> = OMap::new();
    let prev_ids: Vec<u8> = plan.marks.values().map(|v| v.0).collect();
    let arrived = threats.iter().any(|&e| !prev_ids.contains(&id(e)));
    for &d in &markers {
        let Some(&pm) = plan.marks.get(id(d)) else { continue };
        if !ids.contains(&pm.0) || (arrived && t - pm.1 >= 20) || t - pm.1 >= HOLD_MARK {
            continue;
        }
        let e = threats.iter().copied().find(|&x| id(x) == pm.0).unwrap();
        if taken.get(pm.0).copied().unwrap_or(0) >= if danger(e) { 2 } else { 1 } {
            continue;
        }
        marks.set(id(d), pm.0);
        let c = taken.get(pm.0).copied().unwrap_or(0);
        taken.set(pm.0, c + 1);
    }
    let cost = |d: usize, e: usize| dist(&room.players[d], &room.players[e]) + max(0.0, to_mine(d) - to_mine(e)) - if plan.marks.get(id(d)).map(|m| m.0) == Some(id(e)) { 4.0 } else { 0.0 };
    for &e in &threats {
        if taken.get(id(e)).copied().unwrap_or(0) != 0 {
            continue;
        }
        let mut free: Vec<usize> = markers.iter().copied().filter(|&d| !marks.has(id(d))).collect();
        if free.is_empty() {
            break;
        }
        js_sort(&mut free, |a, b| cost(a, e) - cost(b, e));
        let d = free[0];
        marks.set(id(d), id(e));
        taken.set(id(e), 1);
    }
    for &d in &markers {
        if marks.has(id(d)) {
            continue;
        }
        let Some(e) = threats.iter().copied().find(|&x| danger(x) && taken.get(id(x)).copied().unwrap_or(0) < 2) else { continue };
        marks.set(id(d), id(e));
        let c = taken.get(id(e)).copied().unwrap_or(0);
        taken.set(id(e), c + 1);
    }
    let loose = threats.iter().copied().find(|&e| taken.get(id(e)).copied().unwrap_or(0) == 0);
    let mut next: OMap<u8, (u8, i64)> = OMap::new();
    if let Some(g) = guard {
        plan.jobs.set(id(g), Assignment { job: Job::Defend, slot: 0, btn: None, mark: loose.map(id) });
    }
    for (i, &d) in markers.iter().enumerate() {
        let e = marks.get(id(d)).copied();
        plan.jobs.set(id(d), Assignment { job: Job::Defend, slot: i as i32 + 1, btn: None, mark: e });
        if let Some(e) = e {
            let at = match plan.marks.get(id(d)) {
                Some(pm) if pm.0 == e => pm.1,
                _ => t,
            };
            next.set(id(d), (e, at));
        }
    }
    plan.marks = next;
}

/* botTeam.ts replanNF (746) */
fn replan_nf(cx: &mut Ctx, team: u8, plan: &mut Plan, smart: &dyn Fn(&Ball) -> bool) {
    let room: &Room = cx.room;
    let m = &room.map;
    let t = room.tick;
    let old = std::mem::take(&mut plan.jobs);
    let Some(flag) = flag_of(room, 0) else { return };
    let carrier = room.carrier_of(flag.i).and_then(|id| room.pidx(id));
    let ours = carrier.filter(|&c| room.players[c].team == team);
    let theirs = carrier.filter(|&c| room.players[c].team != team);
    let guard_zone = field_to_zone(cx.data, m, goal_zone_team(m, other_team(team)));
    let id = |p: usize| room.players[p].id;
    let to_guard = |p: usize| {
        let b = &room.players[p];
        match (&b.body, &guard_zone) {
            (Some(q), Some(z)) => field_at(m, Some(z), q.x, q.y, flag.cx, flag.cy, q.floor as i32),
            _ => 30.0,
        }
    };
    let to_flag = |p: usize| match &room.players[p].body {
        Some(q) => hypot(q.x - flag.cx, q.y - flag.cy),
        None => 40.0,
    };
    let team_: Vec<usize> = (0..room.players.len()).filter(|&i| room.players[i].team == team).collect();
    if let Some(o) = ours {
        plan.jobs.set(id(o), asg(Job::Carry, 0));
    }
    let bots: Vec<usize> = team_.iter().copied().filter(|&p| smart(&room.players[p]) && Some(p) != ours).collect();
    let n = team_.len() as i32;
    let mut want = if n >= 3 { 1 } else { 0 };
    let ti = if team == TEAM_RED { 0 } else { 1 };
    let diff = room.score[ti] - room.score[1 - ti];
    let left = if room.phase == Phase::Playing && room.phase_ends > 0 { (room.phase_ends - t) as f64 / 60.0 } else { f64::INFINITY };
    if diff > 0 && n >= 4 && (left < 90.0 || diff >= 2) {
        want += 1;
    }
    if diff < 0 && (left < 120.0 || diff <= -2) {
        want = 0.max(want - 1);
    }
    if plan.want_d < 0 {
        plan.want_d = want;
    }
    if want != plan.want_d {
        if plan.pend_d != want {
            plan.pend_d = want;
            plan.pend_since = t;
        } else if t - plan.pend_since >= HOLD_D {
            plan.want_d = want;
        }
    } else {
        plan.pend_d = -1;
    }
    let was_d = |p: usize| old.get(id(p)).map(|a| a.job) == Some(Job::Defend);
    let mut guards = bots.clone();
    let g = |p: usize| if was_d(p) { 15.0 } else { 0.0 };
    js_sort(&mut guards, |a, b| to_guard(a) - g(a) - (to_guard(b) - g(b)));
    /* (slice(0, k): a negative k counts from the end) */
    let k = plan.want_d.min(0.max(bots.len() as i32 - 1));
    let k = if k < 0 { (guards.len() as i32 + k).max(0) as usize } else { (k as usize).min(guards.len()) };
    guards.truncate(k);
    for (i, &p) in guards.iter().enumerate() {
        plan.jobs.set(id(p), asg(Job::Defend, i as i32));
    }
    if NFBUTTON && (ours.is_some() || theirs.is_some()) {
        if t - plan.btn_at >= 60 || plan.btn_key != plan.key {
            plan.btn_at = t;
            plan.btn_key = plan.key.clone();
            plan.btn_best = best_button(cx, team, ours, theirs, None);
        }
        let (btn, v) = plan.btn_best;
        let btn_f = btn.filter(|&b| (plan.btn.is_some_and(|h| h.i == b) && v >= 2.0) || v >= 5.0);
        let mut holder: Option<usize> = None;
        if let Some(bfi) = btn_f {
            let bf = &m.features[bfi];
            let mut cand: Vec<usize> = bots.iter().copied().filter(|&p| !plan.jobs.has(id(p)) && live(&room.players[p])).collect();
            if let Some(th) = theirs {
                js_sort(&mut cand, |a, b| dist(&room.players[a], &room.players[th]) - dist(&room.players[b], &room.players[th]));
                if !cand.is_empty() {
                    cand.remove(0);
                }
            }
            let prev = if plan.btn.map(|b| b.i) == Some(bfi) { cand.iter().copied().find(|&p| id(p) == plan.btn.unwrap().holder) } else { None };
            holder = match prev {
                Some(p) => Some(p),
                None => {
                    js_sort(&mut cand, |a, b| {
                        let (pa, pb) = (pos(&room.players[a]), pos(&room.players[b]));
                        hypot(pa.0 - bf.cx, pa.1 - bf.cy) - hypot(pb.0 - bf.cx, pb.1 - bf.cy)
                    });
                    cand.first().copied()
                }
            };
            if let Some(h) = holder {
                if room.players[h].body.is_some() {
                    let q = pos(&room.players[h]);
                    if hypot(q.0 - bf.cx, q.1 - bf.cy) > 25.0 {
                        holder = None;
                    }
                }
            }
        }
        plan.btn = match (holder, btn_f) {
            (Some(h), Some(bfi)) => Some(BtnHold { i: bfi, holder: id(h), since: if plan.btn.map(|b| b.i) == Some(bfi) { plan.btn.unwrap().since } else { t } }),
            _ => None,
        };
        if let (Some(h), Some(bfi)) = (holder, btn_f) {
            plan.jobs.set(id(h), Assignment { job: Job::Button, slot: 0, btn: Some(bfi), mark: None });
        }
    }
    let mut rest: Vec<usize> = bots.iter().copied().filter(|&p| !plan.jobs.has(id(p))).collect();
    plan.chase = None;
    if let Some(th) = theirs {
        let sc = |p: usize| {
            dist(&room.players[p], &room.players[th])
                - match old.get(id(p)) {
                    Some(a) if a.job == Job::Chase => (3 - a.slot) as f64,
                    _ => 0.0,
                }
        };
        js_sort(&mut rest, |a, b| sc(a) - sc(b));
        for (i, &p) in rest.iter().enumerate() {
            plan.jobs.set(id(p), asg(Job::Chase, i as i32));
        }
    } else if ours.is_some() {
        js_sort(&mut rest, |a, b| to_flag(a) - to_flag(b));
        let l = rest.len();
        for (i, &p) in rest.iter().enumerate() {
            plan.jobs.set(id(p), asg(if i == 0 && l >= 3 { Job::Regrab } else { Job::Escort }, i as i32));
        }
    } else {
        js_sort(&mut rest, |a, b| to_flag(a) - to_flag(b));
        for (i, &p) in rest.iter().enumerate() {
            plan.jobs.set(id(p), asg(Job::Attack, i as i32));
        }
    }
}
