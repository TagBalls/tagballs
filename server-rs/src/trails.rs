//! Light trails (server/modes/trails.ts with shared/trails.ts and shared/trailsFix.ts): a map whose mode is 'trails' gets
//! these rules when it loads (Room::build). Rounds: everyone holds still on a spawn (2 s), then go; every ball leaves a
//! trail, its own positions as f32 every 3 ticks, that pops anyone who touches it (its own last 1.4 tiles of path
//! aside) for the trail's life (rules.ts trailSecs, 4 s), which stops fading 15 s into a round. The no-camping rules
//! (TRAILS_FIX_LIVE): never slower than half the top speed (keepMoving), walls of light closing in from 20 s, a ball
//! nearly still 3 s pops (a warning at 2 s). The last ball, or the last team with balls, wins the round (a point, each
//! a capture); out balls wait for the next round, 2.5 s later. First to trailWins (5) rounds, or the most at the clock
//! (a round under way is the last, up to 90 s; a tie plays on). No tagging. The state's `mode`, the trail points sent
//! to a joiner ({t: 'mode', trails}) or asked for, and the end result's `mode` are the TypeScript's.
//! No bots: Node's room thinks for a Light trails game's bots itself (the mode's botKeys), so these games are people
//! only (people_only).
use super::*;
use serde_json::json;

/// shared/trails.ts TRAIL
const EVERY: u32 = 3;
const HALF: f64 = 0.11;
const FRESH: f64 = 1.4;
const JUMP: f64 = 1.6;
const HOLD: u32 = 2 * 60;
const GAP: u32 = 150;
const STAY: i64 = 15 * 60;
/// trails.ts FINAL_CAP
const FINAL_CAP: u32 = 90 * 60;
/// shared/trailsFix.ts TFIX
pub(crate) const MIN_SHARE: f64 = 0.5;
pub(crate) const CLOSE_AT: i64 = 20 * 60;
const CLOSE_FOR: f64 = (25 * 60) as f64;
const STILL_R: f64 = 0.6;
const STILL_WARN: u32 = 2 * 60;
const STILL_POP: u32 = 3 * 60;
/// the key bits (constants.ts)
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;

/// a trail point: where (f32), the tick, and whether the trail breaks just before it
#[derive(Clone, Copy, Debug)]
pub(crate) struct Pt {
    pub(crate) x: f64,
    pub(crate) y: f64,
    t: u32,
    pub(crate) brk: bool,
}

/// trailsFix.ts Box
#[derive(Clone, Copy, Debug)]
pub(crate) struct Box4 {
    pub(crate) x0: f64,
    pub(crate) y0: f64,
    pub(crate) x1: f64,
    pub(crate) y1: f64,
}

/// the mode's own state (TrailsState and the rest of the Trails object)
#[derive(Clone, Debug)]
pub struct Trails {
    round: u32,
    gap: bool,
    start: u32,
    until: u32,
    life: u32,
    out: Vec<u8>,
    wins: Vec<(u8, u32)>,
    won: Option<u8>,
    last: bool,
    warn: Vec<(u8, u32)>,
    /// trailTicks(rules): the trail's life
    base_life: u32,
    /// trailWins(rules)
    need: u32,
    /// each ball's points (in the Map's insertion order)
    pub(crate) pts: Vec<(u8, Vec<Pt>)>,
    /// (the bot brain, brainx.rs) the last sample tick the rules laid points on and whose (trails.ts laid: -1 none)
    laid: (i64, Vec<u8>),
    /// who was in this round and on which team
    in_round: Vec<(u8, u8)>,
    /// where each ball has stayed near since when (the still pop)
    still: Vec<(u8, f64, f64, u32)>,
    /// the floor's bounds
    pub(crate) floor: Box4,
    /// the last 'ask' each person made (Date.now)
    asked: Vec<(u8, f64)>,
}

/// trailsFix.ts floorBox
fn floor_box(grid: &[Vec<char>]) -> Box4 {
    let (h, w) = (grid.len() as f64, grid.first().map_or(0, |r| r.len()) as f64);
    let (mut x0, mut y0, mut x1, mut y1) = (w, h, 0.0f64, 0.0f64);
    for (y, row) in grid.iter().enumerate() {
        for (x, &c) in row.iter().enumerate() {
            if crate::mapgrid::is_solid(c) || matches!(c, '7' | '9' | '1' | '3') {
                continue;
            }
            let (x, y) = (x as f64, y as f64);
            if x < x0 {
                x0 = x;
            }
            if y < y0 {
                y0 = y;
            }
            if x + 1.0 > x1 {
                x1 = x + 1.0;
            }
            if y + 1.0 > y1 {
                y1 = y + 1.0;
            }
        }
    }
    if x1 > x0 { Box4 { x0, y0, x1, y1 } } else { Box4 { x0: 0.0, y0: 0.0, x1: w, y1: h } }
}

impl Trails {
    /// the trail's life and the rounds to win now (trails.ts reads both live): a host's change (moderules.rs); `base`
    /// as create's
    pub(crate) fn live_rules(&mut self, map: &Value, grid: &[Vec<char>], base: &Value) {
        if let Some(m) = create(map, grid, base) {
            self.base_life = m.base_life;
            self.need = m.need;
        }
    }
}

/// a map's Light trails rules, when its mode is 'trails' (the trail's life and rounds to win: a private game's rules)
pub(crate) fn create(map: &Value, grid: &[Vec<char>], base: &Value) -> Option<Trails> {
    if map["mode"].as_str() != Some("trails") {
        return None;
    }
    let private = base["isPrivate"].as_bool().unwrap_or(true);
    let rules = &base["settings"]["rules"];
    // (rules.ts ruleValue: the rule within its range, else its default)
    let rule = |k: &str, def: f64, lo: f64, hi: f64| if private { rules[k].as_f64().map_or(def, |v| v.max(lo).min(hi)) } else { def };
    let base_life = js_round(rule("trailSecs", 4.0, 1.0, 15.0) * 60.0) as u32;
    let need = rule("trailWins", 5.0, 0.0, 15.0) as u32;
    Some(Trails { round: 0, gap: true, start: 0, until: 0, life: base_life, out: vec![], wins: vec![], won: None, last: false, warn: vec![], base_life, need, pts: vec![], laid: (-1, vec![]), in_round: vec![], still: vec![], floor: floor_box(grid), asked: vec![] })
}

/// segDist2
fn seg_dist2(x: f64, y: f64, ax: f64, ay: f64, bx: f64, by: f64) -> f64 {
    let (dx, dy) = (bx - ax, by - ay);
    let l2 = dx * dx + dy * dy;
    let mut k = if l2 > 0.0 { ((x - ax) * dx + (y - ay) * dy) / l2 } else { 0.0 };
    k = if k < 0.0 { 0.0 } else if k > 1.0 { 1.0 } else { k };
    let (ex, ey) = (ax + dx * k - x, ay + dy * k - y);
    ex * ex + ey * ey
}

/// trailHit: whose trail ball `id` at (x, y), radius r, touches at tick t
fn trail_hit(owners: &[(u8, Vec<Pt>)], id: u8, x: f64, y: f64, r: f64, t: u32, life: i64) -> Option<u8> {
    let reach = r + HALF;
    let reach2 = reach * reach;
    let live = |a: &Pt, b: &Pt| !b.brk && a.t as i64 + life > t as i64;
    for (owner, s) in owners {
        let n = s.len();
        if n < 2 {
            continue;
        }
        let mut i = n - 1;
        if *owner == id {
            let mut p = s[n - 1];
            let mut acc = js_hypot(x - p.x, y - p.y);
            while i >= 1 && acc < FRESH {
                let a = s[i - 1];
                if !p.brk {
                    acc += js_hypot(p.x - a.x, p.y - a.y);
                }
                p = a;
                i -= 1;
            }
        }
        while i >= 1 {
            let (b, a) = (&s[i], &s[i - 1]);
            if !live(a, b) {
                if a.t as i64 + life <= t as i64 {
                    break;
                }
                i -= 1;
                continue;
            }
            if x < a.x.min(b.x) - reach || x > a.x.max(b.x) + reach || y < a.y.min(b.y) - reach || y > a.y.max(b.y) + reach {
                i -= 1;
                continue;
            }
            if seg_dist2(x, y, a.x, a.y, b.x, b.y) < reach2 {
                return Some(*owner);
            }
            i -= 1;
        }
    }
    None
}

/// keepMoving (trailsFix.ts): the velocity after the keys, at least `min` (None: as it is)
fn keep_moving(vx: f64, vy: f64, min: f64, keys: u32, x: f64, y: f64, cx: f64, cy: f64) -> Option<(f64, f64)> {
    let sp = (vx * vx + vy * vy).sqrt();
    if sp >= min {
        return None;
    }
    let (mut dx, mut dy, mut d) = (vx, vy, sp);
    if sp < 1e-3 {
        dx = (if keys & KEY_RIGHT != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_LEFT != 0 { 1.0 } else { 0.0 });
        dy = (if keys & KEY_DOWN != 0 { 1.0 } else { 0.0 }) - (if keys & KEY_UP != 0 { 1.0 } else { 0.0 });
        if dx == 0.0 && dy == 0.0 {
            dx = cx - x;
            dy = cy - y;
        }
        d = (dx * dx + dy * dy).sqrt();
        if d < 1e-6 {
            dx = 1.0;
            dy = 0.0;
            d = 1.0;
        }
    }
    Some(((dx / d) * min, (dy / d) * min))
}

/// safeBox: the open floor at tick t of a round that went at `start` (None: the walls haven't moved yet)
pub(crate) fn safe_box(b: Box4, start: u32, t: u32) -> Option<Box4> {
    if (t as i64) - (start as i64) < CLOSE_AT {
        return None;
    }
    let k0 = ((t as i64 - start as i64 - CLOSE_AT) as f64) / CLOSE_FOR;
    let k = 1.0 - if k0 <= 0.0 { 0.0 } else if k0 >= 1.0 { 1.0 } else { k0 };
    let (cx, cy) = ((b.x0 + b.x1) / 2.0, (b.y0 + b.y1) / 2.0);
    let (hw, hh) = (((b.x1 - b.x0) / 2.0) * k, ((b.y1 - b.y0) / 2.0) * k);
    Some(Box4 { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh })
}

fn id_map(v: &[(u8, u32)]) -> Value {
    let mut m = serde_json::Map::new();
    for (id, n) in v {
        m.insert(id.to_string(), json!(n));
    }
    Value::Object(m)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn trails_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// playing(): everyone on a team, in the players' order, not a spare (a map ball, spares.rs: rust-gaps-3)
    fn trails_playing(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&k| self.players[k].team != 0 && !self.players[k].spare).collect()
    }
    /// trails_state written straight as text under "mode" (statemsg.rs state_write); false: none
    pub(crate) fn trails_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::{num_keys, JsonWrite};
        let Some(m) = self.trails.as_ref() else { return false };
        let ids = |v: &[(u8, u32)], o: &mut Vec<u8>| num_keys(o, v.iter().map(|(id, n)| (*id as u64, n)), |o, n| n.json_write(o));
        s.obj("mode", |v| {
            v.set("k", "trails");
            v.set("round", &m.round);
            v.set("phase", if m.gap { "gap" } else { "go" });
            v.set("start", &m.start);
            v.set("until", &m.until);
            v.set("life", &m.base_life);
            v.set("out", &m.out);
            ids(&m.wins, v.key("wins"));
            if let Some(w) = m.won {
                v.set("won", &w);
            }
            if m.last {
                v.set("last", &true);
            }
            v.set("fix", &1u32);
            if !m.warn.is_empty() {
                ids(&m.warn, v.key("warn"));
            }
        });
        true
    }
    /// state(): the state's `mode`
    pub(crate) fn trails_state(&self) -> Option<Value> {
        let m = self.trails.as_ref()?;
        let mut v = json!({ "k": "trails", "round": m.round, "phase": if m.gap { "gap" } else { "go" }, "start": m.start, "until": m.until, "life": m.base_life, "out": m.out, "wins": id_map(&m.wins) });
        if let Some(w) = m.won {
            v["won"] = json!(w);
        }
        if m.last {
            v["last"] = json!(true);
        }
        v["fix"] = json!(1);
        if !m.warn.is_empty() {
            v["warn"] = id_map(&m.warn);
        }
        Some(v)
    }
    /// result(): the end screen's `mode`
    pub(crate) fn trails_result(&self) -> Option<Value> {
        let m = self.trails.as_ref()?;
        Some(json!({ "k": "trails", "rounds": m.round, "wins": id_map(&m.wins) }))
    }
    /// reset(): a fresh game
    pub(crate) fn trails_reset(&mut self) {
        let Some(m) = self.trails.as_mut() else { return };
        m.round = 0;
        m.gap = true;
        m.start = 0;
        m.until = 0;
        m.life = m.base_life;
        m.out.clear();
        m.wins.clear();
        m.won = None;
        m.last = false;
        m.warn.clear();
        m.pts.clear();
        m.in_round.clear();
    }
    /// start(): the countdown was the first round's hold
    pub(crate) fn trails_start(&mut self) {
        if self.trails.is_some() {
            self.trails_new_round(0);
        }
    }
    /// going(): the round is on at this tick
    fn trails_going(&self) -> bool {
        self.trails.as_ref().map_or(false, |m| self.trails_counting() && !m.gap && self.tick >= m.start)
    }
    /// hold(p): before go and in the pause after a round, a ball on a team holds still
    pub(crate) fn trails_hold(&self, i: usize) -> bool {
        if let Some(v) = self.pred_mode(i, predict_modes::PRED_HOLD) {
            return v;
        }
        self.trails.as_ref().map_or(false, |m| self.trails_counting() && (m.gap || self.tick < m.start) && self.players[i].team != 0)
    }
    /// drive(p, keys): always moving, after the keys and before the step
    pub(crate) fn trails_drive(&mut self, i: usize, keys: u32) {
        if !self.pred_mode(i, predict_modes::PRED_DRIVE).unwrap_or_else(|| self.trails_going()) || self.players[i].h < 0 || self.trails.is_none() {
            return;
        }
        let b = self.trails.as_ref().unwrap().floor;
        let h = self.players[i].h;
        let (vx, vy, x, y) = { let s = self.sim.body(h); (s.vx, s.vy, s.px, s.py) };
        if let Some((nx, ny)) = keep_moving(vx, vy, self.phys.max_speed * MIN_SHARE, keys, x, y, (b.x0 + b.x1) / 2.0, (b.y0 + b.y1) / 2.0) {
            self.sim.set_velocity(h, nx, ny);
        }
    }
    /// mayRespawn(): out balls wait for the next round (comesBack)
    pub(crate) fn trails_may_respawn(&self) -> bool {
        self.trails.is_none() || !self.trails_counting()
    }
    fn trails_new_round(&mut self, hold: u32) {
        let t = self.tick;
        let playing = self.trails_playing();
        {
            let m = self.trails.as_mut().unwrap();
            m.round += 1;
            m.gap = false;
            m.start = t + hold;
            m.until = 0;
            m.out.clear();
            m.won = None;
            m.life = m.base_life;
            m.warn.clear();
            m.pts.clear();
            m.still.clear();
            m.in_round.clear();
        }
        for k in playing {
            let (id, team) = (self.players[k].id, self.players[k].team);
            self.trails.as_mut().unwrap().in_round.push((id, team));
            // (round one: everyone is on a spawn from the countdown already)
            if hold > 0 || !self.players[k].alive {
                self.mode_respawn(k);
            }
        }
    }
    /// afterStep(): crashes into trails, the no-camping rules, this tick's points, the round's end
    /// (the bot brain, brainx.rs) trails.ts Trails.brainExtra: who got a point on the last sample tick,
    /// {"a":[ids],"t":tick}
    pub(crate) fn trails_brain_x(&self) -> Option<String> {
        let m = self.trails.as_ref()?;
        let a: Vec<String> = m.laid.1.iter().map(|id| id.to_string()).collect();
        Some(format!("{{\"a\":[{}],\"t\":{}}}", a.join(","), m.laid.0))
    }
    pub(crate) fn trails_after_step(&mut self) {
        if self.trails.is_none() || !self.trails_counting() {
            return;
        }
        let t = self.tick;
        let (gap, until, start) = { let m = self.trails.as_ref().unwrap(); (m.gap, m.until, m.start) };
        if gap {
            if t >= until {
                self.trails_new_round(HOLD);
            }
            return;
        }
        if t < start {
            return;
        }
        let life = { let m = self.trails.as_ref().unwrap(); m.base_life as i64 + (t as i64 - start as i64 - STAY).max(0) };
        // (who touched a trail, on the trails as they were before this tick's points)
        let mut hit: Vec<(u8, u8)> = vec![];
        {
            let owners = &self.trails.as_ref().unwrap().pts;
            for k in self.trails_playing() {
                let p = &self.players[k];
                // (a ball in the air passes over the trails: a hop, a ramp's flight, air.rs)
                if !p.alive || p.h < 0 || self.flying(k) {
                    continue;
                }
                let b = self.sim.body(p.h);
                // (the ball's own size, physics.ts radiusOf)
                let r = self.radius_of(k);
                if let Some(o) = trail_hit(owners, p.id, b.px, b.py, r, t, life) {
                    hit.push((p.id, o));
                }
            }
        }
        for (id, o) in hit {
            let Some(i) = self.idx(id) else { continue };
            let by = if o != id { self.idx(o) } else { None };
            self.pop(i, by, "laser", None);
            self.events.push(Event::Mode { what: "crash", id, by: Some(o), n: None });
            self.trails.as_mut().unwrap().out.push(id);
        }
        self.trails_no_camping(t);
        // (then this tick's points)
        if t >= start && (t - start) % EVERY == 0 {
            self.trails.as_mut().unwrap().laid = (t as i64, vec![]);
            for k in self.trails_playing() {
                let p = &self.players[k];
                if !p.alive || p.h < 0 {
                    continue;
                }
                let id = p.id;
                self.trails.as_mut().unwrap().laid.1.push(id);
                let b = self.sim.body(p.h);
                let (fx, fy) = (b.px as f32 as f64, b.py as f32 as f64);
                let m = self.trails.as_mut().unwrap();
                let l = match m.pts.iter().position(|e| e.0 == id) {
                    Some(j) => &mut m.pts[j].1,
                    None => {
                        m.pts.push((id, vec![]));
                        &mut m.pts.last_mut().unwrap().1
                    }
                };
                let brk = l.last().map_or(true, |last| js_hypot(fx - last.x, fy - last.y) > JUMP);
                l.push(Pt { x: fx, y: fy, t, brk });
                // (trailPurge)
                let mut n = 0;
                while n + 1 < l.len() && (l[n + 1].t as i64) + life <= t as i64 {
                    n += 1;
                }
                if n > 0 {
                    l.drain(..n);
                }
            }
        }
        self.trails_check_round();
    }
    /// noCamping: the closing walls and the still pop
    fn trails_no_camping(&mut self, t: u32) {
        let (floor, start) = { let m = self.trails.as_ref().unwrap(); (m.floor, m.start) };
        let bx = safe_box(floor, start, t);
        for k in self.trails_playing() {
            if !self.players[k].alive || self.players[k].h < 0 {
                continue;
            }
            let r = self.radius_of(k);
            let id = self.players[k].id;
            let (qx, qy) = { let b = self.sim.body(self.players[k].h); (b.px, b.py) };
            // (a ball in the air isn't out of the closing walls, air.rs)
            let mut out = !self.flying(k) && bx.map_or(false, |b| qx - r < b.x0 || qx + r > b.x1 || qy - r < b.y0 || qy + r > b.y1);
            let m = self.trails.as_mut().unwrap();
            let s = m.still.iter().find(|s| s.0 == id).copied();
            match s {
                Some(s) if !((qx - s.1) * (qx - s.1) + (qy - s.2) * (qy - s.2) > STILL_R * STILL_R) => {
                    if t - s.3 >= STILL_POP {
                        out = true;
                    } else if t - s.3 >= STILL_WARN && !m.warn.iter().any(|w| w.0 == id) {
                        m.warn.push((id, s.3 + STILL_POP));
                    }
                }
                _ => {
                    match m.still.iter_mut().find(|s| s.0 == id) {
                        Some(e) => *e = (id, qx, qy, t),
                        None => m.still.push((id, qx, qy, t)),
                    }
                    m.warn.retain(|w| w.0 != id);
                }
            }
            if !out {
                continue;
            }
            self.pop(k, None, "laser", None);
            self.events.push(Event::Mode { what: "crash", id, by: None, n: None });
            let m = self.trails.as_mut().unwrap();
            m.out.push(id);
            m.warn.retain(|w| w.0 != id);
        }
    }
    /// checkRound: the last ball, or the last team with balls, wins the round
    fn trails_check_round(&mut self) {
        let in_round = self.trails.as_ref().unwrap().in_round.clone();
        let in_it: Vec<usize> = self.trails_playing().into_iter().filter(|&k| in_round.iter().any(|e| e.0 == self.players[k].id)).collect();
        let alive: Vec<usize> = in_it.iter().copied().filter(|&k| self.players[k].alive).collect();
        let mut teams_at_start: Vec<u8> = in_round.iter().map(|e| e.1).collect();
        teams_at_start.sort();
        teams_at_start.dedup();
        let mut alive_teams: Vec<u8> = alive.iter().map(|&k| self.players[k].team).collect();
        alive_teams.sort();
        alive_teams.dedup();
        let over = if in_it.is_empty() {
            true
        } else if teams_at_start.len() >= 2 {
            alive_teams.len() <= 1
        } else if in_round.len() >= 2 {
            alive.len() <= 1
        } else {
            alive.is_empty()
        };
        if !over {
            return;
        }
        // (the winning team: the one team with balls left; with several, the first alive ball's, as a Set's order)
        let team = if alive_teams.len() == 1 { self.players[alive[0]].team } else { 0 };
        let t = self.tick;
        {
            let m = self.trails.as_mut().unwrap();
            m.gap = true;
            m.until = t + GAP;
            m.won = Some(team);
            m.warn.clear();
        }
        if team != 0 {
            // (ModeHooks.points: any team's, fourteams.rs)
            self.st_scored(team, 1);
            self.bump_score(team, 1);
            for &k in &alive {
                let id = self.players[k].id;
                let m = self.trails.as_mut().unwrap();
                match m.wins.iter_mut().find(|w| w.0 == id) {
                    Some(w) => w.1 += 1,
                    None => m.wins.push((id, 1)),
                }
                self.players[k].ext.stats.captures += 1;
            }
        }
        let first = alive.first().map_or(0, |&k| self.players[k].id);
        self.events.push(Event::Mode { what: "round", id: first, by: None, n: Some(team as i64) });
        let (need, last) = { let m = self.trails.as_ref().unwrap(); (m.need, m.last) };
        // (any number of teams: fourteams.rs)
        let top = self.teams_ranked().first().map_or(0, |t| t.1);
        let leading = self.leading_team() != 0;
        if top >= need || (last && leading) {
            self.trails_end();
        }
    }
    /// ModeHooks.end
    fn trails_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.trails_counting() {
            self.end_game();
        }
    }
    /// timeUp(): between rounds it ends now unless tied; in a round, that round is the last (up to 90 s more)
    pub(crate) fn trails_time_up(&mut self) -> bool {
        let Some(m) = self.trails.as_ref() else { return false };
        let tied = self.leading_team() == 0;
        if (m.gap && !tied) || m.last {
            self.trails_end();
            return true;
        }
        self.trails.as_mut().unwrap().last = true;
        self.phase_ends = self.tick + FINAL_CAP;
        self.system(if tied { "Time. Tied: the next round decides it." } else { "Time. Final round." }, None);
        true
    }
    /// joined(p): someone coming in mid-round sits it out
    pub(crate) fn trails_joined(&mut self, id: u8) {
        if self.trails.is_none() || !self.trails_counting() {
            return;
        }
        let Some(i) = self.idx(id) else { return };
        if !self.trails.as_ref().unwrap().in_round.iter().any(|e| e.0 == id) && self.players[i].alive {
            self.pop(i, None, "leave", None);
        }
    }
    /// left(p): its points go
    pub(crate) fn trails_left(&mut self, id: u8) {
        if let Some(m) = self.trails.as_mut() {
            m.pts.retain(|e| e.0 != id);
        }
    }
    /// sync(): the round and every ball's points, flat ([x, y, tick, break, ...])
    fn trails_sync(&self) -> Option<Value> {
        let m = self.trails.as_ref()?;
        let mut pts = serde_json::Map::new();
        for (id, l) in &m.pts {
            let flat: Vec<Value> = l.iter().flat_map(|p| [json!(p.x), json!(p.y), json!(p.t), json!(if p.brk { 1 } else { 0 })]).collect();
            pts.insert(id.to_string(), Value::Array(flat));
        }
        Some(json!({ "t": "mode", "trails": { "round": m.round, "pts": pts } }))
    }
    /// syncFor(p): sent to a person once they're in (a join, a takeover)
    pub(crate) fn trails_sync_to(&mut self, id: u8) {
        if let Some(v) = self.trails_sync() {
            self.say_to(id, v);
        }
    }
    /// message(p, {t: 'mode', ask: 'trails'}): the points again, at most every 400 ms
    pub(crate) fn trails_ask(&mut self, id: u8, msg: &Value) -> bool {
        if self.trails.is_none() || msg["ask"].as_str() != Some("trails") {
            return false;
        }
        let now = self.date_now();
        let m = self.trails.as_mut().unwrap();
        let last = m.asked.iter().find(|a| a.0 == id).map_or(0.0, |a| a.1);
        if now - last < 400.0 {
            return true;
        }
        match m.asked.iter_mut().find(|a| a.0 == id) {
            Some(a) => a.1 = now,
            None => m.asked.push((id, now)),
        }
        self.trails_sync_to(id);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keep_moving_as_trails_fix() {
        // (fast enough: as it is; from a standstill: the keys' way, else toward the middle)
        assert!(keep_moving(4.0, 0.0, 3.125, 0, 0.0, 0.0, 5.0, 5.0).is_none());
        assert_eq!(keep_moving(0.0, 0.0, 3.125, KEY_DOWN, 0.0, 0.0, 5.0, 5.0), Some((0.0, 3.125)));
        let (vx, vy) = keep_moving(0.0, 0.0, 2.0, 0, 1.0, 1.0, 4.0, 5.0).unwrap();
        assert!((vx - 1.2).abs() < 1e-12 && (vy - 1.6).abs() < 1e-12);
    }
    #[test]
    fn own_fresh_trail_spared() {
        let pts: Vec<Pt> = (0..10).map(|k| Pt { x: k as f64 * 0.3, y: 0.0, t: k * 3, brk: k == 0 }).collect();
        let owners = vec![(1u8, pts)];
        // (at its head: its own last 1.4 tiles don't count; another ball there crashes)
        assert_eq!(trail_hit(&owners, 1, 2.8, 0.0, 0.475, 30, 240), None);
        assert_eq!(trail_hit(&owners, 2, 2.8, 0.0, 0.475, 30, 240), Some(1));
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/trails.rs"] pub(crate) mod test_set;
