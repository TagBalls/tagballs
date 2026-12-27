//! Race (server/modes/race.ts with shared/race.ts): a map whose mode is 'race' gets these rules when it loads
//! (Room::build). Laps round a course of lines (MapDef.race.lines): line 0 is the start and finish, the rest are
//! checkpoints, taken in order the way the course runs; a lap is every checkpoint and then the finish, timed from the
//! gun (lap 1) or the last finish. Three ways to run it (a private game's raceStyle): Race (bumping, no tagging, no
//! powerups), Race with powerups (orbs on, the usual touch rules; a popped racer comes back just past the last line
//! they crossed) and Time trial (nobody bumps anybody, laps until the clock, best lap wins). A race ends once everyone
//! here is home, 30 s after the first finish, or at the clock. Solo by default (the score stays 0-0, places earn the
//! XP: the record's `ffa`); a team race (raceTeams) scores places for the team. The state's `mode`, the `mode` events
//! (cp, lap, finish), the winner and the end result's `mode` are the TypeScript's.
//! No bots: Node's room thinks for a Race's bots itself (the mode's botTarget), so these games are people only
//! (people_only).
use super::*;
use serde_json::json;

/// race.ts RACE_GRACE: after the first finish, everyone else has this long
const GRACE: u32 = 30 * 60;
/// shared/race.ts MAX_STEP: a path longer than this in one tick is a teleport and crosses nothing
const MAX_STEP: f64 = 3.0;

/// shared/modes.ts RaceRun
#[derive(Clone, Debug)]
struct Run {
    id: u8,
    lap: u32,
    cp: usize,
    at: u32,
    t: Option<u32>,
    last: Option<u32>,
    best: Option<u32>,
    done: Option<u32>,
    place: Option<u32>,
}

/// the mode's own state (RaceState and the rest of the Race object)
#[derive(Clone, Debug)]
pub struct Race {
    laps: u32,
    style: u32,
    go: u32,
    runs: Vec<Run>,
    ends_at: Option<u32>,
    finished: u32,
    field: u32,
    lines: Vec<[f64; 4]>,
    /// the private game's raceLaps and raceTeams, and whether its rules keep times good for the map's records
    rule_laps: u32,
    teams: bool,
    rec_rules: bool,
}

/// a map's Race rules, when its mode is 'race' (the laps, style and team race: a private game's rules)
pub(crate) fn create(map: &Value, base: &Value) -> Option<Race> {
    if map["mode"].as_str() != Some("race") {
        return None;
    }
    let private = base["isPrivate"].as_bool().unwrap_or(true);
    let rules = if private { &base["settings"]["rules"] } else { &Value::Null };
    // (rules.ts ruleValue: the rule's value, else its default)
    let rule = |k: &str, def: f64| rules[k].as_f64().unwrap_or(def);
    let style = rule("raceStyle", 0.0) as u32;
    // (modes.ts cleanRace: lines of four numbers)
    let lines: Vec<[f64; 4]> = map["race"]["lines"].as_array().map_or(vec![], |a| a.iter().filter_map(|l| {
        let v: Vec<f64> = l.as_array()?.iter().filter_map(|x| x.as_f64()).collect();
        (v.len() == 4).then(|| [v[0], v[1], v[2], v[3]])
    }).collect());
    // (race.ts RECORD_SAFE: only the laps and the style may differ from standard rules for times to count)
    let rec_rules = rules.as_object().map_or(true, |o| o.keys().all(|k| k == "raceLaps" || k == "raceStyle"));
    let mut m = Race { laps: 0, style, go: 0, runs: vec![], ends_at: None, finished: 0, field: 0, lines, rule_laps: rule("raceLaps", 3.0) as u32, teams: rule("raceTeams", 0.0) != 0.0, rec_rules };
    m.laps = m.fresh_laps();
    Some(m)
}

impl Race {
    /// the private game's rules now (race.ts reads them live: the style, the team race, the laps a fresh race takes,
    /// whether times count): a host's change in the lobby (moderules.rs); `base` as create's
    pub(crate) fn live_rules(&mut self, map: &Value, base: &Value) {
        if let Some(m) = create(map, base) {
            self.style = m.style;
            self.rule_laps = m.rule_laps;
            self.teams = m.teams;
            self.rec_rules = m.rec_rules;
        }
    }
}

/// shared/race.ts firstCp, nextCp, mid
fn first_cp(lines: &[[f64; 4]]) -> usize {
    if lines.len() > 1 { 1 } else { 0 }
}
fn next_cp(lines: &[[f64; 4]], cp: usize) -> usize {
    if cp == 0 { first_cp(lines) } else if cp + 1 >= lines.len() { 0 } else { cp + 1 }
}
fn mid(l: &[f64; 4]) -> (f64, f64) {
    ((l[0] + l[2]) / 2.0, (l[1] + l[3]) / 2.0)
}
/// crosses: the segment p0→p1 meets line L (both ends included); a teleport crosses nothing
fn crosses(x0: f64, y0: f64, x1: f64, y1: f64, l: &[f64; 4]) -> bool {
    if js_hypot(x1 - x0, y1 - y0) > MAX_STEP {
        return false;
    }
    let (ax, ay, bx, by) = (l[0], l[1], l[2], l[3]);
    let d = (x1 - x0) * (by - ay) - (y1 - y0) * (bx - ax);
    if d == 0.0 {
        return false;
    }
    let t = ((ax - x0) * (by - ay) - (ay - y0) * (bx - ax)) / d;
    let u = ((ax - x0) * (y1 - y0) - (ay - y0) * (x1 - x0)) / d;
    (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&u)
}
/// crossWay: the way line i is crossed, away from the side the previous line is on; None when that one sits square on it
fn cross_way(lines: &[[f64; 4]], i: usize) -> Option<(f64, f64)> {
    let l = &lines[i];
    let len = js_hypot(l[2] - l[0], l[3] - l[1]);
    if len == 0.0 || len.is_nan() || lines.len() < 2 {
        return None;
    }
    let (nx, ny) = (-(l[3] - l[1]) / len, (l[2] - l[0]) / len);
    let prev = &lines[(i + lines.len() - 1) % lines.len()];
    let ((mx, my), (px, py)) = (mid(l), mid(prev));
    let d = (px - mx) * nx + (py - my) * ny;
    if d.abs() < 0.5 {
        return None;
    }
    Some(if d > 0.0 { (-nx, -ny) } else { (nx, ny) })
}
fn crosses_forward(lines: &[[f64; 4]], i: usize, x0: f64, y0: f64, x1: f64, y1: f64) -> bool {
    if !crosses(x0, y0, x1, y1, &lines[i]) {
        return false;
    }
    cross_way(lines, i).map_or(true, |w| (x1 - x0) * w.0 + (y1 - y0) * w.1 > 0.0)
}
/// forwardAt: which way the course runs at line i, toward the next line's middle
fn forward_at(lines: &[[f64; 4]], i: usize) -> (f64, f64) {
    let a = mid(&lines[i]);
    let b = mid(lines.get(next_cp(lines, i)).unwrap_or(&lines[i]));
    let l = js_hypot(b.0 - a.0, b.1 - a.1);
    if l > 1e-6 { ((b.0 - a.0) / l, (b.1 - a.1) / l) } else { (1.0, 0.0) }
}
/// a `a || b` of two comparisons (0 and NaN fall through)
fn or(a: f64, b: f64) -> f64 {
    if a == 0.0 || a.is_nan() { b } else { a }
}
/// raceOrder: finished runs by place, then the rest by how far round they are (laps, lines passed this lap, who got
/// there first); a time trial by best lap, then laps. A stable sort, as Array.prototype.sort.
fn race_order(runs: &[Run], lines: &[[f64; 4]], trial: bool) -> Vec<Run> {
    let mut v = runs.to_vec();
    let inf = |o: Option<u32>| o.map_or(f64::INFINITY, |x| x as f64);
    v.sort_by(|a, b| {
        let c = if trial {
            or(inf(a.best) - inf(b.best), b.lap as f64 - a.lap as f64)
        } else if a.place.is_some() || b.place.is_some() {
            inf(a.place) - inf(b.place)
        } else {
            let key = |r: &Run| (r.lap as f64, if r.cp == 0 { lines.len() as f64 - 1.0 } else { r.cp as f64 - 1.0 }, -(r.t.unwrap_or(r.at) as f64));
            let (ka, kb) = (key(a), key(b));
            or(or(kb.0 - ka.0, kb.1 - ka.1), kb.2 - ka.2)
        };
        if c < 0.0 { std::cmp::Ordering::Less } else if c > 0.0 { std::cmp::Ordering::Greater } else { std::cmp::Ordering::Equal }
    });
    v
}

impl Race {
    fn trial(&self) -> bool {
        self.style == 2
    }
    fn fresh_laps(&self) -> u32 {
        if self.trial() { 0 } else { self.rule_laps }
    }
    fn run_json(r: &Run) -> Value {
        let mut v = json!({ "id": r.id, "lap": r.lap, "cp": r.cp, "at": r.at });
        for (k, x) in [("t", r.t), ("last", r.last), ("best", r.best), ("done", r.done), ("place", r.place)] {
            if let Some(x) = x {
                v[k] = json!(x);
            }
        }
        v
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn race_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// race_state written straight as text under "mode" (statemsg.rs state_write); false: no race
    pub(crate) fn race_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::{arr, Obj};
        let Some(m) = self.race.as_ref() else { return false };
        s.obj("mode", |v| {
            v.set("k", "race");
            if m.go == 0 {
                v.set("laps", &m.fresh_laps());
                v.set("style", &m.style);
                v.set("go", &0u32);
                v.key("runs").extend_from_slice(b"[]");
                return;
            }
            v.set("laps", &m.laps);
            v.set("style", &m.style);
            v.set("go", &m.go);
            arr(v.key("runs"), &m.runs, |o, r| {
                let mut o = Obj::open(o);
                o.set("id", &r.id);
                o.set("lap", &r.lap);
                o.set("cp", &r.cp);
                o.set("at", &r.at);
                for (k, x) in [("t", r.t), ("last", r.last), ("best", r.best), ("done", r.done), ("place", r.place)] {
                    if let Some(x) = x {
                        o.set(k, &x);
                    }
                }
                o.close();
            });
            if let Some(e) = m.ends_at {
                v.set("endsAt", &e);
            }
        });
        true
    }
    /// state(): the state's `mode` (the lobby shows the laps and style the host picked)
    pub(crate) fn race_state(&self) -> Option<Value> {
        let m = self.race.as_ref()?;
        if m.go == 0 {
            return Some(json!({ "k": "race", "laps": m.fresh_laps(), "style": m.style, "go": 0, "runs": [] }));
        }
        let mut v = json!({ "k": "race", "laps": m.laps, "style": m.style, "go": m.go, "runs": m.runs.iter().map(Race::run_json).collect::<Vec<_>>() });
        if let Some(e) = m.ends_at {
            v["endsAt"] = json!(e);
        }
        Some(v)
    }
    /// orbs(): no powerups unless it's a race with powerups: every orb empty, never coming back
    fn race_orbs(&mut self) {
        if self.race.as_ref().map_or(true, |m| m.style == 1) {
            return;
        }
        for fi in 0..self.feats.len() {
            if self.feats[fi].kind == FeatKind::Powerup {
                self.feats[fi].s = 0;
                self.feats[fi].u = 0;
                self.events.push(Event::Feat { i: fi, s: 0, u: 0 });
            }
        }
    }
    /// reset(): a fresh race (the lobby, or just before a countdown)
    pub(crate) fn race_reset(&mut self) {
        let Some(m) = self.race.as_mut() else { return };
        m.laps = m.fresh_laps();
        m.go = 0;
        m.runs.clear();
        m.ends_at = None;
        m.finished = 0;
        m.field = 0;
        self.race_orbs();
    }
    /// start(): the gun; everyone on a team gets a run
    pub(crate) fn race_start(&mut self) {
        if self.race.is_none() {
            return;
        }
        let t = self.tick;
        let ids: Vec<u8> = self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| p.id).collect();
        let m = self.race.as_mut().unwrap();
        m.laps = m.fresh_laps();
        m.ends_at = None;
        m.go = t;
        let first = first_cp(&m.lines);
        m.runs = ids.iter().map(|&id| Run { id, lap: 1, cp: first, at: t, t: None, last: None, best: None, done: None, place: None }).collect();
        m.field = m.runs.len() as u32;
        self.race_orbs();
    }
    /// afterStep(): each racer's path over the step against their next line; then the end, once everyone here is home
    /// or the grace after the first finish is up
    pub(crate) fn race_after_step(&mut self) {
        let Some(m) = self.race.as_ref() else { return };
        if m.go == 0 || !self.race_counting() || m.lines.is_empty() {
            return;
        }
        let t = self.tick;
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if !p.alive || p.h < 0 || p.team == 0 || p.spare {
                continue;
            }
            let (id, x0, y0) = (p.id, p.ppx, p.ppy);
            let (x1, y1) = (self.sim.body(p.h).px, self.sim.body(p.h).py);
            let m = self.race.as_mut().unwrap();
            let lines = m.lines.clone();
            let Some(k) = m.runs.iter().position(|r| r.id == id) else { continue };
            if m.runs[k].done.is_some() || !crosses_forward(&lines, m.runs[k].cp, x0, y0, x1, y1) {
                continue;
            }
            m.runs[k].t = Some(t);
            if m.runs[k].cp != 0 {
                let cp = m.runs[k].cp;
                m.runs[k].cp = next_cp(&lines, cp);
                self.events.push(Event::Mode { what: "cp", id, by: None, n: Some(cp as i64) });
            } else {
                self.race_lap_done(i, k);
            }
        }
        let m = self.race.as_ref().unwrap();
        let here: Vec<&Run> = m.runs.iter().filter(|r| self.idx(r.id).map_or(false, |k| self.players[k].team != 0)).collect();
        let home = m.laps > 0 && !here.is_empty() && here.iter().all(|r| r.done.is_some());
        let late = m.ends_at.map_or(false, |e| t >= e);
        if home || late {
            self.race_end();
        }
    }
    fn race_lap_done(&mut self, i: usize, k: usize) {
        let t = self.tick;
        let (id, team) = (self.players[i].id, self.players[i].team);
        let m = self.race.as_mut().unwrap();
        let first = first_cp(&m.lines);
        let r = &mut m.runs[k];
        let lap = t - r.at;
        r.last = Some(lap);
        r.best = Some(r.best.map_or(lap, |b| b.min(lap)));
        self.events.push(Event::Mode { what: "lap", id, by: None, n: Some(lap as i64) });
        let m = self.race.as_mut().unwrap();
        if m.laps > 0 && m.runs[k].lap >= m.laps {
            m.finished += 1;
            let place = m.finished;
            m.runs[k].done = Some(t);
            m.runs[k].place = Some(place);
            let (teams, field) = (m.teams, m.field);
            self.events.push(Event::Mode { what: "finish", id, by: None, n: Some(place as i64) });
            // (a team race: places score for the team; solo, the score stays 0-0)
            if teams {
                self.race_points(team, 1.max(field as i64 + 1 - place as i64) as u32);
            }
            if place == 1 {
                self.race.as_mut().unwrap().ends_at = Some(t + GRACE);
                let text = format!("{} wins the race.", self.players[i].name);
                self.system(&text, None);
            }
            return;
        }
        if m.trial() && m.teams {
            self.race_points(team, 1);
        }
        let m = self.race.as_mut().unwrap();
        m.runs[k].lap += 1;
        m.runs[k].at = t;
        m.runs[k].cp = first;
    }
    /// ModeHooks.points (no mercy rule; the mode ends the game itself)
    fn race_points(&mut self, team: u8, n: u32) {
        if team == 1 || team == 2 {
            self.st_scored(team, n as i64);
            self.score[(team - 1) as usize] += n;
        }
    }
    /// ModeHooks.end
    fn race_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.race_counting() {
            self.end_game();
        }
    }
    /// touch(): bumping always; tagging only in a race with powerups (true: handled, no tag rules)
    pub(crate) fn race_touch(&self) -> bool {
        self.race.as_ref().map_or(false, |m| m.style != 1)
    }
    /// Time trial: nobody bumps anybody (ballRules.ts collideMode 'off' on a Race map)
    pub(crate) fn race_no_bump(&self) -> bool {
        self.race.as_ref().map_or(false, |m| m.trial())
    }
    /// spawnAt(): a popped racer comes back just past the last line they crossed, along it from its middle outward
    pub(crate) fn race_spawn_at(&self, i: usize) -> Option<(f64, f64)> {
        let m = self.race.as_ref()?;
        if m.go == 0 || !self.race_counting() {
            return None;
        }
        let id = self.players[i].id;
        let r = m.runs.iter().find(|r| r.id == id)?;
        let lines = &m.lines;
        if r.done.is_some() || lines.is_empty() {
            return None;
        }
        let first = first_cp(lines);
        if r.lap == 1 && r.cp == first {
            return None;
        }
        let prev = if r.cp == first { 0 } else if r.cp == 0 { lines.len() - 1 } else { r.cp - 1 };
        let l = &lines[prev];
        let (fx, fy) = cross_way(lines, prev).unwrap_or_else(|| forward_at(lines, prev));
        let (mx, my) = mid(l);
        let len = js_hypot(l[2] - l[0], l[3] - l[1]);
        let len = if len == 0.0 || len.is_nan() { 1.0 } else { len };
        let (ux, uy) = ((l[2] - l[0]) / len, (l[3] - l[1]) / len);
        for k in [0.0, 0.8, -0.8, 1.6, -1.6, 2.4, -2.4] {
            let (x, y) = (mx + ux * k + fx * 0.8, my + uy * k + fy * 0.8);
            if self.spawn_clear(i, x, y, true, self.ball_radius) {
                return Some((x, y));
            }
        }
        Some((mx + fx * 0.8, my + fy * 0.8))
    }
    /// joined(): someone coming in mid-race starts from where they are, timed from now
    pub(crate) fn race_joined(&mut self, id: u8) {
        let counting = self.race_counting();
        let t = self.tick;
        let Some(m) = self.race.as_mut() else { return };
        if m.go == 0 || !counting || m.runs.iter().any(|r| r.id == id) {
            return;
        }
        let cp = first_cp(&m.lines);
        m.runs.push(Run { id, lap: 1, cp, at: t, t: None, last: None, best: None, done: None, place: None });
    }
    /// timeUp(): the race ends at the clock
    pub(crate) fn race_time_up(&mut self) -> bool {
        if self.race.is_none() {
            return false;
        }
        self.race_end();
        true
    }
    /// the runs of racers still here, in race order
    fn race_order_here(&self) -> Vec<Run> {
        let m = self.race.as_ref().unwrap();
        let here: Vec<Run> = m.runs.iter().filter(|r| self.idx(r.id).is_some()).cloned().collect();
        race_order(&here, &m.lines, m.trial())
    }
    /// winner(): the leader's team (nobody's when nobody has got anywhere)
    pub(crate) fn race_winner(&self) -> Option<u8> {
        let m = self.race.as_ref()?;
        let order = self.race_order_here();
        let Some(top) = order.first() else { return Some(0) };
        if m.trial() && top.best.is_none() {
            return Some(0);
        }
        if !m.trial() && top.place.is_none() && top.lap == 1 && top.cp == first_cp(&m.lines) {
            return Some(0);
        }
        Some(self.idx(top.id).map_or(0, |k| self.players[k].team))
    }
    /// result(): the end screen's `mode`: each racer's place, time, best lap and laps, best first
    pub(crate) fn race_result(&self) -> Option<Value> {
        let m = self.race.as_ref()?;
        let order = self.race_order_here();
        // (times count for records on standard rules, no powerups, not in a sandbox, and no rule change during the
        // race, even one set back before the end: Room.rulesChanged, adminset.rs rules_touched)
        let rec_ok = m.style != 1 && m.rec_rules && self.sandbox.is_none() && !self.admin.rules_touched;
        let rows: Vec<Value> = order.iter().enumerate().map(|(n, r)| {
            let mut v = json!({ "id": r.id, "laps": if r.done.is_some() { r.lap } else { r.lap - 1 } });
            if let Some(pl) = r.place {
                v["place"] = json!(pl);
            } else if m.trial() && r.best.is_some() {
                v["place"] = json!(n + 1);
            }
            if let Some(d) = r.done {
                v["time"] = json!(d - m.go);
            }
            if let Some(b) = r.best {
                v["best"] = json!(b);
            }
            if let Some(k) = self.idx(r.id) {
                let p = &self.players[k];
                if let Some(u) = p.ext.user_id.filter(|&u| u != 0 && p.bot.is_none()) {
                    v["userId"] = json!(u);
                }
            }
            v
        }).collect();
        let mut out = json!({ "k": "race", "style": m.style, "laps": m.laps, "rows": rows });
        if rec_ok {
            out["recOk"] = json!(true);
        }
        Some(out)
    }
    /// the record's `ffa`: a race everyone for themselves (places earn its XP)
    pub(crate) fn race_ffa(&self) -> bool {
        self.race.as_ref().map_or(false, |m| !m.teams)
    }
}

#[cfg(test)]
mod rec_tests {
    use super::super::Room;
    use serde_json::{json, Value};

    /// sec-run-rules-test's race: a custom race, its host racing, a game on
    fn race() -> (Room, u8) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/gap-race-objs.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["settings"]["rules"] = json!({});
        base["settings"]["bots"] = json!(false);
        base["players"] = json!([{ "name": "Racer", "team": 1 }]);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.is_private = true;
        let id = room.players.iter().find(|p| p.name == "Racer").unwrap().id;
        room.next.host_id = id;
        // (the base's countdown ends on the first step)
        room.step();
        for _ in 0..30 {
            room.step();
        }
        assert_eq!(room.phase, super::PHASE_PLAYING, "a race on");
        (room, id)
    }
    fn rec_ok(room: &Room) -> bool {
        room.race_result().unwrap()["recOk"] == true
    }

    /// race.ts result: a race's records are off after a rule change during it, even one set back before the end
    /// (Room.rulesChanged); left on, off too; no change, on
    #[test]
    fn rule_change_set_back_still_off() {
        let (mut room, id) = race();
        assert!(room.race.is_some() && rec_ok(&room), "standard rules: records on");
        room.on_message(id, &json!({ "t": "live", "settings": { "rules": { "topSpeed": 200 } } }));
        room.step();
        assert!(!rec_ok(&room), "Top speed changed: off");
        room.on_message(id, &json!({ "t": "live", "settings": { "rules": {} } }));
        room.step();
        assert!(room.settings["rules"] == json!({}), "the rules back to standard");
        assert!(!rec_ok(&room), "set back before the end: still off");
    }
}
