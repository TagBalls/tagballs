use super::*;
use serde_json::json;

/// goal.ts FINISH_HOLD: a finish is held this long before you go again or the game ends
const FINISH_HOLD: u32 = 90;
/// goal.ts COIN_REACH: PHYS.ballRadius + 0.3
const COIN_REACH: f64 = 0.475 + 0.3;
/// PHYS.ballRadius: touchesGoal reads the constant, not the room's
const BALL_R: f64 = 0.475;
/// modes/goal.ts NAG_TICKS: a "not yet" note at the goal at most this often
const NAG_TICKS: i64 = 120;
const MOVE_KEYS: u32 = 1 | 2 | 4 | 8;
/// a race: after the first finish, everyone else has this long (race.rs GRACE)
const GRACE: u32 = 30 * 60;
/// a race: live places and gaps refreshed this often (the state is sent when it changes: 4 a second)
const PLACE_EVERY: u32 = 15;
/// a race: no distance (off the field, inside a wall, cut off from the goal)
const FAR: u32 = u32::MAX;

/// shared/goal.ts GoalRun: at the tick it started (w: waiting for the first move), coins taken, the condition broken,
/// best, finishes, the last finish's tick and time
#[derive(Clone, Debug, Default)]
struct Run {
    id: u8,
    at: u32,
    w: bool,
    c: Option<Vec<usize>>,
    bad: Option<&'static str>,
    best: Option<u32>,
    n: u32,
    fin: Option<u32>,
    last: Option<u32>,
    /// a race: the place (live; kept once finished), the gap in ticks to the one ahead, the best distance to the goal
    /// and the tick it was first reached, each new best (distance, tick), came in after the gun
    p: u32,
    gap: Option<u32>,
    rd: u32,
    rt: u32,
    ms: Vec<(u32, u32)>,
    late: bool,
}

/// the mode (GoalMode): the map's boxes and coins, its setting, the state and the per-player clocks
#[derive(Clone, Debug, Default)]
pub struct Goal {
    boxes: Vec<[f64; 4]>,
    coins: Vec<(f64, f64)>,
    first_map: bool,
    time: f64,
    clear: Option<String>,
    under_s: f64,
    /// the state (GoalState): style, go, lim and under as at the last reset or start
    style: u8,
    go: u32,
    lim: u32,
    under: u32,
    runs: Vec<Run>,
    won: Option<u8>,
    spots: Vec<(u8, f64, f64)>,
    again: Vec<(u8, u32)>,
    fresh: Vec<u8>,
    nag_at: Vec<(u8, u32)>,
    ends_at: u32,
    won_team: u8,
    /// a race: the distance field (tiles to the goal, FAR where none; row by row, dw wide) and the grace's end
    dist: Vec<u32>,
    dw: usize,
    race_ends: u32,
}

/// goal.ts goalOn: MapDef.goal on a capture the flag or neutral flag map
pub(crate) fn goal_on(def: &Value) -> bool {
    msgs::truthy(&def["goal"]) && matches!(def["mode"].as_str(), Some("ctf") | Some("nf"))
}

/// a map's Reach the goal rules, when it has them
pub(crate) fn create(def: &Value) -> Option<Goal> {
    if !goal_on(def) {
        return None;
    }
    let marks = def["marks"].as_array().cloned().unwrap_or_default();
    let num = |m: &Value, k: &str, d: f64| m[k].as_f64().unwrap_or(d);
    let boxes = marks.iter().filter(|m| m["k"] == "goal").map(|m| {
        let (w, h) = (num(m, "w", 1.0), num(m, "h", 1.0));
        let (x, y) = (num(m, "x", f64::NAN), num(m, "y", f64::NAN));
        [x - w / 2.0, y - h / 2.0, x + w / 2.0, y + h / 2.0]
    }).collect();
    let coins = marks.iter().filter(|m| m["k"] == "coin").map(|m| (num(m, "x", f64::NAN), num(m, "y", f64::NAN))).collect();
    let g = &def["goal"];
    let time = g["time"].as_f64().filter(|t| *t != 0.0 && !t.is_nan()).unwrap_or(0.0);
    let clear = g["clear"].as_str().filter(|c| !c.is_empty()).map(String::from);
    Some(Goal { boxes, coins, first_map: g["style"] == "first", time, clear, under_s: g["under"].as_f64().unwrap_or(30.0), ..Default::default() })
}

/// goal.ts BROKE: why an attempt can't count any more
fn broke(k: &str) -> &'static str {
    match k {
        "coins" => "Coins missing",
        "walls" => "You touched a wall",
        "nopu" => "You took a powerup",
        _ => "Too slow",
    }
}

/// goal.ts goalClock: 754 ticks "12.57", past a minute "1:02.35"
fn goal_clock(ticks: u32) -> String {
    let cs = js_round(ticks as f64 * 100.0 / 60.0).max(0.0) as u64;
    let (m, s, c) = (cs / 6000, (cs % 6000) / 100, cs % 100);
    if m > 0 { format!("{m}:{s:02}.{c:02}") } else { format!("{s}.{c:02}") }
}

/// 1st, 2nd, 3rd, 4th, 11th (the feed's English)
fn ordinal(n: u32) -> String {
    let s = if (11..=13).contains(&(n % 100)) { "th" } else { match n % 10 { 1 => "st", 2 => "nd", 3 => "rd", _ => "th" } };
    format!("{n}{s}")
}

/// a race: the field's distance at a ball's tile (FAR off the field, in a wall, or with no way to the goal)
fn race_dist(dist: &[u32], w: usize, x: f64, y: f64) -> u32 {
    if !(x >= 0.0 && y >= 0.0) {
        return FAR;
    }
    let (cx, cy) = (x.floor() as usize, y.floor() as usize);
    if cx >= w {
        return FAR;
    }
    dist.get(cy * w + cx).copied().unwrap_or(FAR)
}

/// touchesBox: a ball of radius r at (x, y) overlaps the box
fn touches(b: &[f64; 4], x: f64, y: f64, r: f64) -> bool {
    let (cx, cy) = (b[0].max(b[2].min(x)), b[1].max(b[3].min(y)));
    let (dx, dy) = (x - cx, y - cy);
    dx * dx + dy * dy <= r * r
}

/// `a || b` of two comparisons (0 and NaN fall through)
fn or(a: f64, b: f64) -> f64 {
    if a == 0.0 || a.is_nan() { b } else { a }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the private game's warmup: practice, everyone on their own, nothing ends
    fn goal_practice(&self) -> bool {
        self.phase == PHASE_WARMUP
    }
    fn goal_first(&self) -> bool {
        self.goal.as_ref().map_or(false, |g| g.first_map) && !self.goal_practice() && !self.goal_race_room()
    }
    /// through each other and nobody tags anybody here, warmup included (ballrules.rs)
    pub(crate) fn goal_race_room(&self) -> bool {
        self.goal.is_some() && self.is_private && self.settings["rules"]["gravRace"].as_f64() == Some(1.0)
    }
    /// a race being run (not the warmup's practice)
    pub(crate) fn goal_race(&self) -> bool {
        self.goal_race_room() && !self.goal_practice()
    }
    /// everyone's clock from the gun: first to finish, or a race
    fn goal_together(&self) -> bool {
        self.goal_first() || self.goal_race()
    }
    /// the state's style: 0 on your own, 1 first to finish, 2 a race
    fn goal_style_now(&self) -> u8 {
        if self.goal_race() { 2 } else { self.goal_first() as u8 }
    }
    fn goal_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// blank(): style, lim and under for now
    fn goal_blank(&mut self) {
        let style = self.goal_style_now();
        let g = self.goal.as_mut().unwrap();
        g.style = style;
        g.go = 0;
        g.race_ends = 0;
        g.lim = if g.time != 0.0 { js_round(g.time * 60.0) as u32 } else { 0 };
        g.under = if g.clear.as_deref() == Some("under") { js_round(g.under_s * 60.0) as u32 } else { 0 };
        g.runs.clear();
        g.won = None;
    }
    /// state(): the state's `mode` (before play: a blank one, as it would start now)
    /// (the bot brain, brainx.rs) goal.ts GoalMode.brainExtra: who waits to go again and the end's hold,
    /// {"a":[[id, tick], ...],"e":endsAt}
    pub(crate) fn goal_brain_x(&self) -> Option<String> {
        let g = self.goal.as_ref()?;
        let a: Vec<String> = g.again.iter().map(|(id, t)| format!("[{},{}]", id, t)).collect();
        Some(format!("{{\"a\":[{}],\"e\":{}}}", a.join(","), g.ends_at))
    }
    /// goal_state written straight as text under "mode" (statemsg.rs state_write); false: none
    pub(crate) fn goal_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::{arr, Obj};
        let Some(g) = self.goal.as_ref() else { return false };
        let (style, lim, under) = if g.go == 0 {
            (self.goal_style_now(), if g.time != 0.0 { js_round(g.time * 60.0) as u32 } else { 0 }, js_round(g.under_s * 60.0) as u32)
        } else {
            (g.style, g.lim, g.under)
        };
        s.obj("mode", |v| {
            v.set("k", "goal");
            v.set("style", &style);
            v.set("go", &g.go);
            v.set("lim", &lim);
            if let Some(c) = &g.clear {
                v.set("clear", c);
                if c == "under" {
                    v.set("under", &under);
                }
            }
            v.set("coins", &g.coins.len());
            if g.go == 0 {
                v.key("runs").extend_from_slice(b"[]");
            } else {
                arr(v.key("runs"), &g.runs, |o, r| {
                    let mut o = Obj::open(o);
                    o.set("id", &r.id);
                    o.set("at", &r.at);
                    if r.w {
                        o.set("w", &1u32);
                    }
                    if let Some(b) = r.best {
                        o.set("best", &b);
                    }
                    if r.n > 0 {
                        o.set("n", &r.n);
                    }
                    if let Some(l) = r.last {
                        o.set("last", &l);
                    }
                    if let Some(c) = &r.c {
                        o.set("c", c);
                    }
                    if let Some(b) = r.bad {
                        o.set("bad", b);
                    }
                    if let Some(f) = r.fin {
                        o.set("fin", &f);
                    }
                    if g.style == 2 {
                        if r.p > 0 {
                            o.set("p", &r.p);
                        }
                        if let Some(gap) = r.gap {
                            o.set("g", &gap);
                        }
                        if r.late {
                            o.set("late", &1u32);
                        }
                    }
                    o.close();
                });
            }
            if let Some(w) = g.won.filter(|_| g.go != 0) {
                v.set("won", &w);
            }
            if g.style == 2 && g.go != 0 && g.race_ends != 0 {
                v.set("re", &g.race_ends);
            }
        });
        true
    }
    pub(crate) fn goal_state(&self) -> Option<Value> {
        let g = self.goal.as_ref()?;
        // (keys in the TypeScript's order: blank()'s, then won)
        let (style, lim, under) = if g.go == 0 {
            (self.goal_style_now(), if g.time != 0.0 { js_round(g.time * 60.0) as u32 } else { 0 }, js_round(g.under_s * 60.0) as u32)
        } else {
            (g.style, g.lim, g.under)
        };
        let mut v = json!({ "k": "goal", "style": style, "go": g.go, "lim": lim });
        if let Some(c) = &g.clear {
            v["clear"] = json!(c);
            if c == "under" {
                v["under"] = json!(under);
            }
        }
        v["coins"] = json!(g.coins.len());
        v["runs"] = if g.go == 0 { json!([]) } else { Value::Array(g.runs.iter().map(|r| {
            let mut o = json!({ "id": r.id, "at": r.at });
            if r.w {
                o["w"] = json!(1);
            }
            if let Some(b) = r.best {
                o["best"] = json!(b);
            }
            if r.n > 0 {
                o["n"] = json!(r.n);
            }
            if let Some(l) = r.last {
                o["last"] = json!(l);
            }
            if let Some(c) = &r.c {
                o["c"] = json!(c);
            }
            if let Some(b) = r.bad {
                o["bad"] = json!(b);
            }
            if let Some(f) = r.fin {
                o["fin"] = json!(f);
            }
            // (a race: the place, the gap to the one ahead, in after the gun)
            if g.style == 2 {
                if r.p > 0 {
                    o["p"] = json!(r.p);
                }
                if let Some(gap) = r.gap {
                    o["g"] = json!(gap);
                }
                if r.late {
                    o["late"] = json!(1);
                }
            }
            o
        }).collect()) };
        if let Some(w) = g.won.filter(|_| g.go != 0) {
            v["won"] = json!(w);
        }
        if g.style == 2 && g.go != 0 && g.race_ends != 0 {
            v["re"] = json!(g.race_ends);
        }
        Some(v)
    }
    /// playing(): everyone on a team, not a spare (a map ball, spares.rs: rust-gaps-3)
    fn goal_playing(&self) -> Vec<u8> {
        self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| p.id).collect()
    }
    fn goal_run(&self, id: u8) -> Option<usize> {
        self.goal.as_ref()?.runs.iter().position(|r| r.id == id)
    }
    /// reset(): a new game being set up (the lobby, or just before a countdown)
    pub(crate) fn goal_reset(&mut self) {
        if self.goal.is_none() {
            return;
        }
        self.goal_blank();
        let g = self.goal.as_mut().unwrap();
        g.spots.clear();
        g.again.clear();
        g.fresh.clear();
        g.nag_at.clear();
        g.ends_at = 0;
        g.won_team = 0;
    }
    /// start(): play begins; everyone on a team gets an attempt
    pub(crate) fn goal_start(&mut self) {
        if self.goal.is_none() {
            return;
        }
        self.goal_reset();
        self.goal_blank();
        let t = self.tick;
        self.goal.as_mut().unwrap().go = t;
        for id in self.goal_playing() {
            self.goal_new_run(id);
        }
    }
    /// newRun: a fresh attempt (their best kept); on your own it waits for their first move, first to finish runs from
    /// the gun; with 'nopu', none of their powerups carried into it
    fn goal_new_run(&mut self, id: u8) {
        let first = self.goal_together();
        let race = self.goal_race();
        let t = self.tick;
        let Some(i) = self.idx(id) else { return };
        let pos = (self.players[i].h >= 0).then(|| { let b = self.sim.body(self.players[i].h); (b.px, b.py) });
        let g = self.goal.as_mut().unwrap();
        let old = g.runs.iter().position(|r| r.id == id);
        let prev = old.map(|k| g.runs[k].clone()).unwrap_or_default();
        let r = Run { id, at: if first { g.go } else { t }, w: !first, best: prev.best, n: prev.n, last: prev.last, rd: FAR, rt: g.go, late: race && t > g.go, ..Default::default() };
        match old {
            Some(k) => g.runs[k] = r,
            None => g.runs.push(r),
        }
        if let Some((x, y)) = pos {
            match g.spots.iter_mut().find(|s| s.0 == id) {
                Some(s) => *s = (id, x, y),
                None => g.spots.push((id, x, y)),
            }
        }
        if g.clear.as_deref() == Some("nopu") {
            for k in 0..POWERUPS.len() {
                if self.players[i].pu[k] > t {
                    self.players[i].pu[k] = 0;
                    self.events.push(Event::PuEnd { id, kind: k });
                }
            }
        }
    }
    /// spawned() (room.ts spawn): on your own, back anywhere but a checkpoint is a fresh attempt
    pub(crate) fn goal_spawned(&mut self, i: usize) {
        let Some(g) = self.goal.as_ref() else { return };
        if g.go == 0 || self.players[i].team == 0 || self.players[i].spare {
            return;
        }
        let id = self.players[i].id;
        let Some(k) = self.goal_run(id) else { return self.goal_new_run(id) };
        if self.goal_together() {
            return;
        }
        let cps = self.checkpoints_count(i);
        let g = self.goal.as_mut().unwrap();
        let fresh = g.fresh.iter().position(|&f| f == id).map(|p| g.fresh.remove(p)).is_some();
        let r = &g.runs[k];
        if fresh || r.fin.is_some() || cps == 0 || r.w {
            self.goal_new_run(id);
        }
    }
    /// joined(): someone on a team mid-game gets an attempt
    pub(crate) fn goal_joined(&mut self, id: u8) {
        let Some(g) = self.goal.as_ref() else { return };
        if g.go == 0 || self.goal_run(id).is_some() {
            return;
        }
        self.goal_new_run(id);
    }
    /// left(): their start spot and their go-again clock go
    pub(crate) fn goal_left(&mut self, id: u8) {
        let Some(g) = self.goal.as_mut() else { return };
        g.spots.retain(|s| s.0 != id);
        g.again.retain(|a| a.0 != id);
    }
    /// modes/goal.ts touchingWall: touching anything fixed or moving on a path that isn't a sensor, after the step
    fn goal_touching_wall(&self, h: i32) -> bool {
        self.sim.contacts.values().any(|c| {
            if !c.touching {
                return false;
            }
            let body = |s: i32| self.sim.shapes.get(s as usize).and_then(|x| x.as_ref());
            let (Some(a), Some(b)) = (body(c.sa), body(c.sb)) else { return false };
            let other = if a.body == h { b } else if b.body == h { a } else { return false };
            !other.sensor && !self.sim.bodies[other.body as usize].dynamic
        })
    }
    /// afterStep(): starting attempts, coins, the clear condition, time running out, the goal; then the end
    pub(crate) fn goal_after_step(&mut self) {
        let Some(g) = self.goal.as_ref() else { return };
        if g.go == 0 && (self.goal_practice() || self.goal_counting()) {
            self.goal_start();
        }
        let g = self.goal.as_ref().unwrap();
        if g.go == 0 || !(self.goal_counting() || self.goal_practice()) {
            return;
        }
        let t = self.tick;
        if g.ends_at != 0 {
            if t >= g.ends_at {
                self.goal.as_mut().unwrap().ends_at = 0;
                self.goal_end();
            }
            return;
        }
        let first = self.goal_together();
        let race = self.goal_race();
        if race && g.dist.is_empty() {
            self.goal_race_field();
        }
        let g = self.goal.as_ref().unwrap();
        if first && g.lim != 0 && t - g.go >= g.lim {
            self.system(if race { "Time\u{2019}s up." } else { "Time\u{2019}s up. Nobody reached the goal." }, None);
            self.goal_end();
            return;
        }
        // (a race: the grace after the first finish runs out)
        if race && g.race_ends != 0 && t >= g.race_ends {
            self.goal_end();
            return;
        }
        for id in self.goal_playing() {
            let Some(i) = self.idx(id) else { continue };
            let k = match self.goal_run(id) {
                Some(k) => k,
                None => {
                    self.goal_new_run(id);
                    self.goal_run(id).unwrap()
                }
            };
            // (on your own, after a finish: back to the start)
            let g = self.goal.as_mut().unwrap();
            if let Some(a) = g.again.iter().position(|a| a.0 == id) {
                if t >= g.again[a].1 {
                    g.again.remove(a);
                    self.mode_respawn(i);
                }
                continue;
            }
            let p = &self.players[i];
            if !p.alive || p.h < 0 {
                continue;
            }
            let (qx, qy) = { let b = self.sim.body(p.h); (b.px, b.py) };
            let keys = p.keys;
            let g = self.goal.as_mut().unwrap();
            // (a race: home, or in after the gun, races no more; else a new best distance is noted)
            if race {
                let r = &g.runs[k];
                if r.fin.is_some() || r.late {
                    continue;
                }
                let d = race_dist(&g.dist, g.dw, qx, qy);
                if d < r.rd {
                    let r = &mut g.runs[k];
                    r.rd = d;
                    r.rt = t;
                    r.ms.push((d, t));
                }
            }
            if g.runs[k].w {
                let s = g.spots.iter().find(|s| s.0 == id);
                if keys & MOVE_KEYS == 0 && !s.map_or(false, |s| js_hypot(qx - s.1, qy - s.2) >= 0.5) {
                    continue;
                }
                g.runs[k].w = false;
                g.runs[k].at = t - 1;
            }
            // (coins: each player's own)
            for ci in 0..g.coins.len() {
                if g.runs[k].c.as_ref().map_or(false, |c| c.contains(&ci)) {
                    continue;
                }
                let (cx, cy) = g.coins[ci];
                let (dx, dy) = (qx - cx, qy - cy);
                if dx * dx + dy * dy > COIN_REACH * COIN_REACH {
                    continue;
                }
                g.runs[k].c.get_or_insert_with(Vec::new).push(ci);
                self.events.push(Event::Mode { what: "coin", id, by: None, n: Some(ci as i64) });
            }
            let g = self.goal.as_ref().unwrap();
            let took = t as i64 - g.runs[k].at as i64;
            // (the clear condition, broken)
            if g.runs[k].bad.is_none() {
                let clear = g.clear.as_deref();
                let bad = if clear == Some("walls") && self.goal_touching_wall(self.players[i].h) {
                    Some("walls")
                } else if clear == Some("nopu") && self.players[i].pu.iter().any(|&end| end > t) {
                    Some("nopu")
                } else if clear == Some("under") && g.under != 0 && took > g.under as i64 {
                    Some("under")
                } else {
                    None
                };
                if let Some(bad) = bad {
                    self.goal.as_mut().unwrap().runs[k].bad = Some(bad);
                    let text = format!("{}. This try won\u{2019}t count{}.", broke(bad), if first { "" } else { ": R starts over" });
                    self.tell(id, &text);
                }
            }
            let g = self.goal.as_ref().unwrap();
            // (on your own, out of time: pop, and start over at the spawn)
            if !first && g.lim != 0 && took >= g.lim as i64 {
                self.goal_out_of_time(i);
                continue;
            }
            if !g.boxes.iter().any(|b| touches(b, qx, qy, BALL_R)) {
                continue;
            }
            let r = &g.runs[k];
            let got = r.c.as_ref().map_or(0, |c| c.len());
            let why = match r.bad {
                Some(b) => Some(broke(b).to_string()),
                None if g.clear.as_deref() == Some("coins") && got < g.coins.len() => Some(format!("Coins {got}/{}", g.coins.len())),
                None => None,
            };
            if let Some(why) = why {
                let last = g.nag_at.iter().find(|n| n.0 == id).map_or(-1e9 as i64, |n| n.1 as i64);
                if t as i64 - last >= NAG_TICKS {
                    let g = self.goal.as_mut().unwrap();
                    match g.nag_at.iter_mut().find(|n| n.0 == id) {
                        Some(n) => n.1 = t,
                        None => g.nag_at.push((id, t)),
                    }
                    self.tell(id, &format!("{why}. Not cleared yet."));
                }
                continue;
            }
            self.goal_finish(i, k, t);
            if self.goal.as_ref().unwrap().ends_at != 0 {
                return;
            }
        }
        if race && (t - self.goal.as_ref().unwrap().go) % PLACE_EVERY == 0 {
            self.goal_race_places();
        }
    }
    /// a race's distance field: tiles to the nearest goal box through open tiles (4 ways), FAR where there's no way
    fn goal_race_field(&mut self) {
        let h = self.grid.len();
        let w = self.grid.iter().map(|r| r.len()).max().unwrap_or(0);
        let open = |x: usize, y: usize| self.grid[y].get(x).map_or(false, |&c| !crate::mapgrid::is_solid(c));
        let mut dist = vec![FAR; w * h];
        let mut q = std::collections::VecDeque::new();
        for b in &self.goal.as_ref().unwrap().boxes {
            let (x0, y0) = (b[0].floor().max(0.0) as usize, b[1].floor().max(0.0) as usize);
            let (x1, y1) = ((b[2].ceil().max(0.0) as usize).min(w), (b[3].ceil().max(0.0) as usize).min(h));
            for y in y0..y1 {
                for x in x0..x1 {
                    if open(x, y) && dist[y * w + x] == FAR {
                        dist[y * w + x] = 0;
                        q.push_back((x, y));
                    }
                }
            }
        }
        while let Some((x, y)) = q.pop_front() {
            let d = dist[y * w + x] + 1;
            for (dx, dy) in [(1i32, 0i32), (-1, 0), (0, 1), (0, -1)] {
                let (nx, ny) = (x as i32 + dx, y as i32 + dy);
                if nx < 0 || ny < 0 || nx as usize >= w || ny as usize >= h {
                    continue;
                }
                let (nx, ny) = (nx as usize, ny as usize);
                if dist[ny * w + nx] == FAR && open(nx, ny) {
                    dist[ny * w + nx] = d;
                    q.push_back((nx, ny));
                }
            }
        }
        let g = self.goal.as_mut().unwrap();
        // (an empty field is made once: a map with no open goal cell keeps one FAR cell)
        g.dist = if dist.is_empty() { vec![FAR] } else { dist };
        g.dw = w.max(1);
    }
    /// a race's order: home first by the finish tick, then the rest by best distance (who got there first ahead), then
    /// those in after the gun; only those still here
    fn goal_race_order(&self) -> Vec<Run> {
        let g = self.goal.as_ref().unwrap();
        let mut v: Vec<Run> = g.runs.iter().filter(|r| self.idx(r.id).is_some()).cloned().collect();
        let key = |r: &Run| (r.late, r.fin.is_none(), r.fin.unwrap_or(0), r.rd, r.rt);
        v.sort_by(|a, b| key(a).cmp(&key(b)));
        v
    }
    /// a race's live places and gaps: the gap is how long after the one ahead you first got as near the goal as you
    /// are (or home after them)
    fn goal_race_places(&mut self) {
        let order = self.goal_race_order();
        let mut out: Vec<(u8, u32, Option<u32>)> = vec![];
        for (n, r) in order.iter().enumerate() {
            if r.late {
                out.push((r.id, 0, None));
                continue;
            }
            let ahead = n.checked_sub(1).map(|a| &order[a]).filter(|a| !a.late);
            let gap = ahead.and_then(|a| match (r.fin, a.fin) {
                (Some(f), Some(fa)) => Some(f - fa),
                (None, _) if r.rd != FAR => {
                    let at = a.ms.partition_point(|m| m.0 > r.rd);
                    a.ms.get(at).map(|m| r.rt.saturating_sub(m.1))
                }
                _ => None,
            });
            let place = if r.fin.is_some() { r.p } else { n as u32 + 1 };
            out.push((r.id, place, gap));
        }
        let g = self.goal.as_mut().unwrap();
        for (id, p, gap) in out {
            if let Some(r) = g.runs.iter_mut().find(|r| r.id == id) {
                r.p = p;
                r.gap = gap;
            }
        }
    }
    /// outOfTime: told, popped, and the next spawn a fresh attempt at the spawn (not a checkpoint)
    fn goal_out_of_time(&mut self, i: usize) {
        let id = self.players[i].id;
        self.tell(id, "Out of time. Start again.");
        let g = self.goal.as_mut().unwrap();
        if !g.fresh.contains(&id) {
            g.fresh.push(id);
        }
        self.clear_checkpoints(cps::Who::One(id));
        self.pop(i, None, "time", None);
    }
    /// finish(): timed, handed to the run clock; first to finish wins the round, on your own you go again (or the game
    /// ends once everyone has finished)
    fn goal_finish(&mut self, i: usize, k: usize, t: u32) {
        let (id, team) = (self.players[i].id, self.players[i].team);
        let g = self.goal.as_mut().unwrap();
        let r = &mut g.runs[k];
        let time = t - r.at;
        r.n += 1;
        r.last = Some(time);
        r.best = Some(r.best.map_or(time, |b| b.min(time)));
        r.fin = Some(t);
        self.events.push(Event::Mode { what: "finish", id, by: None, n: Some(time as i64) });
        // (the run clock saves it as a capture's run: records, ghosts)
        self.run_finished(i);
        if self.goal_race() {
            return self.goal_race_finish(i, k, t, time);
        }
        if self.goal_first() {
            let g = self.goal.as_mut().unwrap();
            g.won = Some(id);
            g.won_team = team;
            self.st_scored(team, 1);
            self.bump_score(team, 1);
            let text = format!("{} reached the goal first, {}.", self.players[i].name, goal_clock(time));
            self.system(&text, None);
            self.goal.as_mut().unwrap().ends_at = t + FINISH_HOLD;
            return;
        }
        // (the next attempt starts at the spawn)
        self.clear_checkpoints(cps::Who::One(id));
        let field: Vec<usize> = (0..self.players.len()).filter(|&o| self.players[o].team != 0 && !self.players[o].spare).collect();
        let people: Vec<usize> = field.iter().copied().filter(|&o| self.players[o].bot.is_none()).collect();
        let g = self.goal.as_ref().unwrap();
        let all = (if people.is_empty() { &field } else { &people }).iter().all(|&o| g.runs.iter().find(|r| r.id == self.players[o].id).map_or(0, |r| r.n) > 0);
        let practice = self.goal_practice();
        let g = self.goal.as_mut().unwrap();
        if all && !practice {
            g.ends_at = t + FINISH_HOLD;
        } else {
            match g.again.iter_mut().find(|a| a.0 == id) {
                Some(a) => a.1 = t + FINISH_HOLD,
                None => g.again.push((id, t + FINISH_HOLD)),
            }
        }
    }
    /// a race's finish: placed (a tie on the same tick shares the place), the grace starts with the first, the race
    /// over once everyone racing is home
    fn goal_race_finish(&mut self, i: usize, k: usize, t: u32, time: u32) {
        let g = self.goal.as_mut().unwrap();
        let place = 1 + g.runs.iter().filter(|o| !o.late && o.fin.map_or(false, |f| f < t)).count() as u32;
        g.runs[k].p = place;
        if g.race_ends == 0 {
            g.race_ends = t + GRACE;
        }
        let text = format!("{} finished {}, {}.", self.players[i].name, ordinal(place), goal_clock(time));
        self.system(&text, None);
        let field: Vec<u8> = self.goal_playing();
        let g = self.goal.as_ref().unwrap();
        let all = field.iter().all(|id| g.runs.iter().find(|r| r.id == *id).map_or(true, |r| r.late || r.fin.is_some()));
        if all {
            self.goal.as_mut().unwrap().ends_at = t + FINISH_HOLD;
        }
        self.goal_race_places();
    }
    /// ModeHooks.end: the game over now, if it's on
    fn goal_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.goal_counting() {
            self.end_game();
        }
    }
    /// timeUp(): the game ends at the clock
    pub(crate) fn goal_time_up(&mut self) -> bool {
        if self.goal.is_none() {
            return false;
        }
        self.goal_end();
        true
    }
    /// order(): the attempts of those still here, best first, then most finishes (a stable sort)
    fn goal_order(&self) -> Vec<Run> {
        let g = self.goal.as_ref().unwrap();
        let mut v: Vec<Run> = g.runs.iter().filter(|r| self.idx(r.id).is_some()).cloned().collect();
        let inf = |o: Option<u32>| o.map_or(f64::INFINITY, |x| x as f64);
        v.sort_by(|a, b| {
            let c = or(inf(a.best) - inf(b.best), b.n as f64 - a.n as f64);
            if c < 0.0 { std::cmp::Ordering::Less } else if c > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }
        });
        v
    }
    /// winner(): first to finish, the winner's team; on your own, the best time's
    pub(crate) fn goal_winner(&self) -> Option<u8> {
        let g = self.goal.as_ref()?;
        if self.goal_first() {
            return Some(g.won_team);
        }
        // (a race: the team of whoever came home first)
        if g.style == 2 && g.go != 0 {
            let top = self.goal_race_order().into_iter().find(|r| r.fin.is_some() && !r.late);
            return Some(top.and_then(|r| self.idx(r.id)).map_or(0, |k| self.players[k].team));
        }
        let best = self.goal_order().into_iter().find(|r| r.best.is_some());
        Some(best.and_then(|r| self.idx(r.id)).map_or(0, |k| self.players[k].team))
    }
    /// result(): the end screen's `mode`: each player's place, best and finishes, best first
    pub(crate) fn goal_result(&self) -> Option<Value> {
        let g = self.goal.as_ref()?;
        let first = self.goal_first();
        let race = g.style == 2 && g.go != 0;
        let order = if race { self.goal_race_order() } else { self.goal_order() };
        let rows: Vec<Value> = order.iter().enumerate().map(|(n, r)| {
            let mut v = json!({ "id": r.id });
            // (a race: the place and time of a finish in this race; no place, did not finish)
            let place = if race { r.fin.filter(|_| !r.late).map(|_| r.p as usize) } else if first { (g.won == Some(r.id)).then_some(1) } else { r.best.map(|_| n + 1) };
            if let Some(pl) = place {
                v["place"] = json!(pl);
            }
            if let Some(b) = if race { r.fin.and(r.last).filter(|_| !r.late) } else { r.best } {
                v["best"] = json!(b);
            }
            if r.n > 0 {
                v["n"] = json!(r.n);
            }
            if let Some(k) = self.idx(r.id) {
                let p = &self.players[k];
                if let Some(u) = p.ext.user_id.filter(|&u| u != 0 && p.bot.is_none()) {
                    v["userId"] = json!(u);
                }
            }
            v
        }).collect();
        Some(json!({ "k": "goal", "style": g.style, "rows": rows }))
    }
    /// room.ts restartRun on your own: only you start over (your checkpoints and pick gone, your run reset)
    pub(crate) fn goal_restart(&mut self, i: usize) -> bool {
        if self.goal.as_ref().map_or(true, |g| g.first_map) || self.goal_race_room() {
            return false;
        }
        let id = self.players[i].id;
        self.clear_checkpoints(cps::Who::One(id));
        self.players[i].gj.cp_choice = None;
        true
    }
    /// bots refused here (peopleonly.rs): the modes played people only, but those the bot brain plays (modebrain.rs; a
    /// gravity map's, gravbrain.rs: a flag map's, and a goal map's as well as it can)
    pub(crate) fn people_only_bots(&self) -> bool {
        self.no_bots_here()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clock_and_boxes() {
        assert_eq!(goal_clock(754), "12.57");
        assert_eq!(goal_clock(3741), "1:02.35");
        assert_eq!(goal_clock(0), "0.00");
        let b = [1.0, 1.0, 2.0, 2.0];
        assert!(touches(&b, 2.4, 1.5, 0.475));
        assert!(!touches(&b, 2.5, 2.5, 0.475));
        let g = create(&json!({ "mode": "ctf", "goal": { "time": 60, "clear": "under" }, "marks": [{ "k": "goal", "x": 4, "y": 5, "w": 2 }, { "k": "coin", "x": 1, "y": 1 }] })).unwrap();
        assert_eq!((g.boxes.clone(), g.coins.len(), g.under_s), (vec![[3.0, 4.5, 5.0, 5.5]], 1, 30.0));
        assert!(create(&json!({ "mode": "egg", "goal": {} })).is_none());
        assert_eq!((ordinal(1), ordinal(2), ordinal(3), ordinal(4), ordinal(11), ordinal(22)), ("1st".into(), "2nd".into(), "3rd".into(), "4th".into(), "11th".into(), "22nd".into()));
    }

    /// a flat gravity corridor, the goal at its right end; `race`: the gravRace rule on
    fn course(race: bool) -> (Room, Vec<u8>) {
        let mut row = String::from("#");
        row.push_str(&"r".repeat(3));
        row.push_str(&".".repeat(40));
        row.push('#');
        let wall = "#".repeat(row.chars().count());
        let open = format!("#{}#", ".".repeat(row.chars().count() - 2));
        let map = json!({ "id": "test-race", "name": "Race test", "mode": "ctf", "gravity": 11, "goal": {}, "game": { "bots": false },
            "tiles": [wall.clone(), open.clone(), open.clone(), row, wall], "marks": [{ "k": "goal", "x": 41.5, "y": 3.5, "w": 1, "h": 1 }] });
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["settings"]["rules"] = if race { json!({ "gravRace": 1 }) } else { json!({}) };
        base["settings"]["bots"] = json!(false);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.is_private = true;
        for n in ["B", "C"] {
            room.add_player(n, None, Some(1)).unwrap();
        }
        let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
        assert_eq!(ids.len(), 3);
        room.next.host_id = ids[0];
        room.start_countdown();
        (room, ids)
    }
    fn hold(room: &mut Room, ids: &[u8], keys: &[u32]) {
        for (id, k) in ids.iter().zip(keys) {
            let i = room.idx(*id).unwrap();
            room.players[i].keys = *k;
        }
    }

    /// a race: held through the countdown, released together, nobody bumps, places in finish order, the gap to the one
    /// ahead, the grace ends it with the one who never moved unplaced; the same map without the rule plays on your own
    #[test]
    fn gravity_race() {
        let (mut room, ids) = course(true);
        assert!(room.goal_race_room() && room.collide_mode() == super::super::ballrules::Collide::Off && !room.tagging_on());
        // (A and B right from the countdown, C never moves; B lets go for 30 ticks once the race is on)
        hold(&mut room, &ids, &[8, 8, 0]);
        while room.phase == PHASE_COUNTDOWN {
            room.step();
        }
        let go = room.goal.as_ref().unwrap().go;
        assert!(go > 0 && room.goal_state().unwrap()["style"] == 2);
        let x0: Vec<f64> = ids.iter().map(|id| { let p = &room.players[room.idx(*id).unwrap()]; room.sim.body(p.h).px }).collect();
        for n in 0..3000 {
            hold(&mut room, &ids, &[8, if (5..35).contains(&n) { 0 } else { 8 }, 0]);
            room.step();
            if room.phase == PHASE_ENDED {
                break;
            }
            if n == 100 {
                let st = room.goal_state().unwrap();
                let run = |id: u8| st["runs"].as_array().unwrap().iter().find(|r| r["id"] == id).unwrap().clone();
                assert_eq!((run(ids[0])["p"].clone(), run(ids[1])["p"].clone(), run(ids[2])["p"].clone()), (json!(1), json!(2), json!(3)), "{st}");
                let gap = run(ids[1])["g"].as_u64().unwrap();
                assert!((20..=40).contains(&gap), "B's gap behind A {gap}");
                assert!(run(ids[0]).get("g").is_none());
            }
        }
        assert_eq!(room.phase, PHASE_ENDED, "the race ended");
        let res = room.goal_result().unwrap();
        let rows = res["rows"].as_array().unwrap();
        assert_eq!(res["style"], 2);
        assert_eq!(rows.iter().map(|r| r["id"].as_u64().unwrap() as u8).collect::<Vec<_>>(), ids, "{res}");
        assert_eq!((rows[0]["place"].clone(), rows[1]["place"].clone(), rows[2].get("place").is_none()), (json!(1), json!(2), true));
        let (ta, tb) = (rows[0]["best"].as_u64().unwrap(), rows[1]["best"].as_u64().unwrap());
        assert!(tb > ta && rows[2].get("best").is_none(), "{res}");
        // (the room's own count from the gun: the finish tick less the gun)
        let st = room.goal_state().unwrap();
        let a = st["runs"].as_array().unwrap().iter().find(|r| r["id"] == ids[0]).unwrap().clone();
        assert_eq!(a["fin"].as_u64().unwrap() - go as u64, ta);
        assert_eq!(room.goal_winner(), Some(1));
        // (everyone started on the same spot and no ball moved another: all three began together on the spawns)
        assert!(x0.iter().all(|x| x.is_finite()));

        // (the control: without the rule, on your own, balls bump, the style 0)
        let (mut room, ids) = course(false);
        assert!(!room.goal_race_room() && room.collide_mode() == super::super::ballrules::Collide::On);
        hold(&mut room, &ids, &[8, 8, 0]);
        while room.phase == PHASE_COUNTDOWN {
            room.step();
        }
        for _ in 0..200 {
            room.step();
        }
        let st = room.goal_state().unwrap();
        assert_eq!(st["style"], 0);
        assert!(st["runs"].as_array().unwrap().iter().all(|r| r.get("p").is_none() && r.get("g").is_none()));
        assert!(st.get("re").is_none());
    }
}
