//! Timed runs (server/runTrack.ts with shared/runs.ts): on a map with timed runs of the course kind (a gravity map you
//! capture on, or MapDef.timedRuns), a team alone on the field runs against the clock. Each runner is told at its spawn
//! that its team waits for a start (`{t: 'run', s: -1}`, with `off` saying why a time won't be saved); the clock starts
//! the first tick a runner presses a move key or moves half a tile off its spot (`s`: the tick before); the ghosts are
//! sampled every GHOST_STEP ticks; a capture ends the run (`done`: its ticks, and `res`, World's answer to the save, or
//! `off`). A run that met anyone else, changed team, had custom rules or another map, or ran past ten minutes isn't a
//! record; the restart key (`runRestart`) puts the whole team back at its start. Saved through World's `run` (the
//! payload runs.ts RunPayload: the map, its hash, the accounts, the ticks and the ghosts) only where the room's writes
//! reach World (`on`: host.ts room.onRun) and every runner is signed in.
use super::*;
use serde_json::json;

const GHOST_STEP: u32 = 3;
const GHOST_Q: f64 = 16.0;
const RUN_MAX_TICKS: u32 = 10 * 60 * 60;
const NOT_ALONE: &str = "Not a record: others on the field.";
const RULES_CHANGED: &str = "Not a record: the rules changed during the run.";
const RULES_CHANGED_GAME: &str = "Not a record: the rules changed during this game.";
const KEYS_MOVE: u32 = 1 | 2 | 4 | 8;
const B64: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

#[derive(Clone, Debug)]
struct Run {
    team: u8,
    members: Vec<u8>,
    going: bool,
    start: u32,
    spots: Vec<(u8, f64, f64)>,
    pts: Vec<(u8, Vec<(f64, f64, bool)>)>,
    alone: bool,
    /// the map's id it started on, and whether any tick of it had custom rules or another map
    map: String,
    changed: bool,
}

#[derive(Default, Debug)]
pub struct Runs {
    /// the room's writes reach World (host.ts sets room.onRun): runs are saved
    pub on: bool,
    /// each team's run, in the order they began (runTrack.ts's Map)
    runs: Vec<Run>,
    /// runs that finished, for compare's line
    pub done: u32,
    /// (the course solver, room-wasm solve.rs; runTrack.ts timeBots) bots are timed as people are, and each finish kept
    /// (the finisher, ticks, ghosts) as runTrack.ts onFinish tells it; never set on a server
    pub time_bots: bool,
    pub finished: Option<(u8, u32, String)>,
}

/// runs.ts timedOf's kind and team sizes: Some(sizes) for a course map, None for none or a race
fn course_sizes(def: &Value) -> Option<Vec<u64>> {
    if let Some(t) = def["timedRuns"].as_object() {
        if t.get("kind").and_then(|k| k.as_str()) != Some("course") {
            return None;
        }
        let mut s: Vec<u64> = t.get("sizes").and_then(|s| s.as_array()).map_or(vec![1], |a| a.iter().filter_map(|x| x.as_u64()).collect());
        s.sort();
        return Some(s);
    }
    // (a Reach the goal map: its finishes are runs, goal.rs)
    if super::goal::goal_on(def) {
        return Some(vec![1]);
    }
    if def["id"].as_str().map_or(false, |id| id.starts_with("u-")) {
        return None;
    }
    if def["mode"].as_str() == Some("race") {
        return None;
    }
    if super::gravity::map_gravity(def) > 0.0 && matches!(def["mode"].as_str(), Some("ctf") | Some("nf")) {
        return Some(vec![1]);
    }
    None
}

/// JSON as the TypeScript side writes it sorted (runs.ts canon, modeBrain.ts canonJson): every object's keys in UTF-16
/// order (the default sort), numbers as JavaScript writes them; serde_json keeps an object's keys in the order they were
/// written (preserve_order), so this doesn't lean on it
pub(crate) fn canon(v: &Value, out: &mut String) {
    match v {
        Value::Array(a) => {
            out.push('[');
            for (i, x) in a.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canon(x, out);
            }
            out.push(']');
        }
        Value::Object(o) => {
            let mut keys: Vec<&String> = o.keys().collect();
            keys.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
            out.push('{');
            for (i, k) in keys.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String((*k).clone()).to_string());
                out.push(':');
                canon(&o[*k], out);
            }
            out.push('}');
        }
        Value::Number(n) => out.push_str(&js_num(n.as_f64().unwrap_or(0.0))),
        other => out.push_str(&other.to_string()),
    }
}

/// canon into a string
pub fn canon_json(v: &Value) -> String {
    let mut s = String::new();
    canon(v, &mut s);
    s
}

/// runs.ts mapHash: FNV-1a twice over the map's canonical JSON (keys sorted, its name and credits left out), in base 36
pub fn map_hash(def: &Value) -> String {
    let mut top = def.clone();
    if let Some(o) = top.as_object_mut() {
        for k in ["id", "name", "author", "description", "source"] {
            o.remove(k);
        }
    }
    let mut s = String::new();
    canon(&top, &mut s);
    let (mut a, mut b): (u32, u32) = (0x811c9dc5, 0x01000193 ^ 0x5bd1e995);
    for c in s.encode_utf16() {
        a = (a ^ c as u32).wrapping_mul(0x01000193);
        b = (b ^ c as u32).wrapping_mul(0x01000193 + 2);
    }
    format!("{}{}", base36(a), base36(b))
}
fn base36(mut v: u32) -> String {
    if v == 0 {
        return "0".into();
    }
    let mut d = vec![];
    while v > 0 {
        d.push(b"0123456789abcdefghijklmnopqrstuvwxyz"[(v % 36) as usize]);
        v /= 36;
    }
    d.reverse();
    String::from_utf8(d).unwrap()
}

/// runs.ts encodeGhost: "1.<step>." then the samples in base64 varints, the first absolute, then the zigzag steps (x's
/// doubled, plus 1 where the ball was popped)
fn encode_ghost(pts: &[(f64, f64, bool)]) -> String {
    fn zz(n: i64) -> u64 {
        if n >= 0 { (n * 2) as u64 } else { (-n * 2 - 1) as u64 }
    }
    fn put(out: &mut Vec<u8>, mut n: u64) {
        while n >= 128 {
            out.push(((n % 128) | 128) as u8);
            n /= 128;
        }
        out.push(n as u8);
    }
    let mut out: Vec<u8> = vec![];
    let (mut px, mut py) = (0i64, 0i64);
    for (i, &(x, y, hide)) in pts.iter().enumerate() {
        let (x, y) = (js_round(x * GHOST_Q) as i64, js_round(y * GHOST_Q) as i64);
        let (dx, dy) = if i == 0 { (x, y) } else { (x - px, y - py) };
        put(&mut out, zz(dx) * 2 + hide as u64);
        put(&mut out, zz(dy));
        px = x;
        py = y;
    }
    let mut s = String::new();
    for c in out.chunks(3) {
        let n = ((c[0] as u32) << 16) | ((*c.get(1).unwrap_or(&0) as u32) << 8) | *c.get(2).unwrap_or(&0) as u32;
        s.push(B64[((n >> 18) & 63) as usize] as char);
        s.push(B64[((n >> 12) & 63) as usize] as char);
        if c.len() > 1 {
            s.push(B64[((n >> 6) & 63) as usize] as char);
        }
        if c.len() > 2 {
            s.push(B64[(n & 63) as usize] as char);
        }
    }
    format!("1.{GHOST_STEP}.{s}")
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// runTrack.ts onField: the players on the field (not watching, not a spare: a team's map ball is nobody)
    fn run_field(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&i| self.players[i].team != 0 && !self.players[i].spare).collect()
    }
    /// runTrack.ts group: the team's runners, by id, or None with anyone else (an enemy, a bot) on the field
    fn run_group(&self, team: u8) -> Option<Vec<u8>> {
        let field = self.run_field();
        if field.iter().any(|&i| self.players[i].team != team || (self.players[i].bot.is_some() && !self.runs.time_bots)) {
            return None;
        }
        let mut ids: Vec<u8> = field.iter().map(|&i| self.players[i].id).collect();
        ids.sort();
        Some(ids)
    }
    /// runTrack.ts customNow
    fn run_custom_now(&self) -> bool {
        self.sandbox.is_some() || self.custom_game() || self.settings["gravityStyle"].as_str() == Some("new")
    }
    /// runTrack.ts offWhy: why runs here won't be saved (Some(None): they will), None on a map with no timed runs
    fn run_off_why(&self, i: usize) -> Option<Option<String>> {
        let sizes = course_sizes(&self.map_def)?;
        if self.admin.rules_touched && self.sandbox.is_none() {
            return Some(Some(RULES_CHANGED_GAME.into()));
        }
        if self.run_custom_now() {
            return Some(Some("Custom rules: times aren\u{2019}t saved.".into()));
        }
        let Some(g) = self.run_group(self.players[i].team) else { return Some(Some(NOT_ALONE.into())) };
        if !sizes.contains(&(g.len() as u64)) {
            let name = match g.len() { 1 => Some("solo"), 2 => Some("duo"), 3 => Some("trio"), 4 => Some("quad"), _ => None };
            return Some(Some(if g.len() > 1 { format!("No {} board on this map. Not a record.", name.unwrap_or("team")) } else { "Solo runs have no board here.".into() }));
        }
        if !self.runs.on {
            return Some(Some("Times here aren\u{2019}t saved. Play on a TagBalls server.".into()));
        }
        if g.iter().any(|&id| self.idx(id).map_or(true, |k| self.players[k].ext.user_id.is_none() && !(self.runs.time_bots && self.players[k].bot.is_some()))) {
            return Some(Some("Sign in to save your times.".into()));
        }
        Some(None)
    }
    fn run_tell(&mut self, members: &[u8], msg: Value) {
        for &id in members {
            if self.idx(id).is_some() {
                self.say_to(id, msg.clone());
            }
        }
    }
    fn run_pos(&self, id: u8) -> Option<(f64, f64)> {
        let i = self.idx(id)?;
        let p = &self.players[i];
        (p.h >= 0).then(|| { let b = self.sim.body(p.h); (b.px, b.py) })
    }
    /// runTrack.ts waiting: the team's run, waiting for its start, at each runner's place now
    fn run_waiting(&mut self, team: u8) -> usize {
        let members: Vec<u8> = self.run_group(team).unwrap_or_else(|| self.run_field().into_iter().filter(|&i| self.players[i].team == team).map(|i| self.players[i].id).collect());
        let mut spots = vec![];
        for &id in &members {
            if let Some(i) = self.idx(id) {
                if self.players[i].alive && self.players[i].h >= 0 {
                    let (x, y) = self.run_pos(id).unwrap();
                    spots.push((id, x, y));
                }
            }
        }
        let run = Run { team, members, going: false, start: 0, spots, pts: vec![], alone: true, map: String::new(), changed: false };
        match self.runs.runs.iter().position(|r| r.team == team) {
            Some(k) => {
                self.runs.runs[k] = run;
                k
            }
            None => {
                self.runs.runs.push(run);
                self.runs.runs.len() - 1
            }
        }
    }
    fn set_spot(r: &mut Run, id: u8, x: f64, y: f64) {
        match r.spots.iter_mut().find(|s| s.0 == id) {
            Some(s) => *s = (id, x, y),
            None => r.spots.push((id, x, y)),
        }
    }
    /// runTrack.ts spawned (room.ts spawn): back mid-run keeps the clock (solo: only at a checkpoint); otherwise the team
    /// waits for a start
    pub(crate) fn run_spawned(&mut self, i: usize) {
        if (self.players[i].bot.is_some() && !self.runs.time_bots) || self.players[i].h < 0 {
            return;
        }
        let Some(off) = self.run_off_why(i) else { return };
        let (id, team) = (self.players[i].id, self.players[i].team);
        let (qx, qy) = self.run_pos(id).unwrap();
        let k = self.runs.runs.iter().position(|r| r.team == team);
        if let Some(k) = k.filter(|&k| self.runs.runs[k].going) {
            if self.runs.runs[k].members.contains(&id) {
                if self.runs.runs[k].members.len() > 1 || self.checkpoints_count(i) > 0 {
                    return;
                }
            } else {
                // (someone new mid-run: the run goes on, and can't be a record)
                self.runs.runs[k].alone = false;
                self.say_to(id, json!({ "t": "run", "s": -1, "off": NOT_ALONE }));
                return;
            }
        }
        // (a fresh attempt with the team alone on the field: brittle platforms whole again, traps.rs grav-brittle)
        if self.run_group(team).is_some() {
            self.brittle_reset();
        }
        match k.filter(|&k| !self.runs.runs[k].going) {
            Some(k) => {
                if !self.runs.runs[k].members.contains(&id) {
                    let m: Vec<u8> = self.run_group(team).unwrap_or_else(|| self.run_field().into_iter().filter(|&j| self.players[j].team == team).map(|j| self.players[j].id).collect());
                    self.runs.runs[k].members = m;
                }
                Self::set_spot(&mut self.runs.runs[k], id, qx, qy);
            }
            None => {
                let k = self.run_waiting(team);
                Self::set_spot(&mut self.runs.runs[k], id, qx, qy);
            }
        }
        let mut m = json!({ "t": "run", "s": -1 });
        if let Some(o) = off {
            m["off"] = json!(o);
        }
        self.say_to(id, m);
    }
    /// runTrack.ts go: the clock started
    fn run_go(&mut self, k: usize, start: u32) {
        let team = self.runs.runs[k].team;
        let alone = self.run_group(team).is_some();
        let (map, changed) = (self.map_def["id"].as_str().unwrap_or("").to_string(), self.run_custom_now());
        let members = self.runs.runs[k].members.clone();
        let mut pts = vec![];
        for &id in &members {
            let at = self.runs.runs[k].spots.iter().find(|s| s.0 == id).map(|s| (s.1, s.2)).or_else(|| self.run_pos(id)).unwrap_or((0.0, 0.0));
            pts.push((id, vec![(at.0, at.1, false)]));
        }
        let r = &mut self.runs.runs[k];
        r.going = true;
        r.start = start;
        r.alone = alone;
        r.map = map;
        r.changed = changed;
        r.pts = pts;
        self.run_tell(&members, json!({ "t": "run", "s": start }));
    }
    /// runTrack.ts sample: where a runner is now, or hidden where it last was
    fn run_sample(&self, id: u8, pts: &[(f64, f64, bool)]) -> (f64, f64, bool) {
        match self.idx(id).filter(|&i| self.players[i].alive && self.players[i].h >= 0) {
            Some(i) => { let b = self.sim.body(self.players[i].h); (b.px, b.py, false) }
            None => { let l = pts.last().copied().unwrap_or((0.0, 0.0, false)); (l.0, l.1, true) }
        }
    }
    fn run_sample_all(&mut self, k: usize) {
        let members = self.runs.runs[k].members.clone();
        for id in members {
            let Some(pi) = self.runs.runs[k].pts.iter().position(|p| p.0 == id) else { continue };
            let s = self.run_sample(id, &self.runs.runs[k].pts[pi].1);
            self.runs.runs[k].pts[pi].1.push(s);
        }
    }
    /// runTrack.ts tick, at the end of each room tick: waiting runs start, the field is checked, the ghosts sampled,
    /// runs nobody is on dropped
    pub(crate) fn runs_tick(&mut self) {
        if self.runs.runs.is_empty() {
            return;
        }
        let t = self.tick;
        let course = course_sizes(&self.map_def).is_some();
        let mut k = 0;
        while k < self.runs.runs.len() {
            if !course {
                self.runs.runs.remove(k);
                continue;
            }
            let team = self.runs.runs[k].team;
            let mut now: Vec<u8> = self.run_field().into_iter().filter(|&i| self.players[i].team == team).map(|i| self.players[i].id).collect();
            now.sort();
            if now.is_empty() {
                self.runs.runs.remove(k);
                continue;
            }
            let g = self.run_group(team);
            if !self.runs.runs[k].going {
                self.runs.runs[k].members = now.clone();
                if self.phase == PHASE_COUNTDOWN || self.phase == PHASE_ENDED {
                    k += 1;
                    continue;
                }
                let moved = now.iter().any(|&id| {
                    let Some(i) = self.idx(id) else { return false };
                    let p = &self.players[i];
                    if !p.alive || p.h < 0 || (p.bot.is_some() && !self.runs.time_bots) {
                        return false;
                    }
                    let b = self.sim.body(p.h);
                    let s = self.runs.runs[k].spots.iter().find(|s| s.0 == id);
                    p.keys & KEYS_MOVE != 0 || s.map_or(false, |s| js_hypot(b.px - s.1, b.py - s.2) >= 0.5)
                });
                if moved {
                    self.run_go(k, t - 1);
                } else {
                    k += 1;
                    continue;
                }
            }
            let r = &self.runs.runs[k];
            if g.is_none() || now.len() != r.members.len() || now.iter().any(|id| !r.members.contains(id)) {
                self.runs.runs[k].alone = false;
            }
            if !self.runs.runs[k].changed && (self.runs.runs[k].map != self.map_def["id"].as_str().unwrap_or("") || self.run_custom_now()) {
                self.runs.runs[k].changed = true;
            }
            let ticks = t - self.runs.runs[k].start;
            if ticks > RUN_MAX_TICKS {
                let members = self.runs.runs[k].members.clone();
                self.run_tell(&members, json!({ "t": "run", "s": -1, "off": "Too long: start again." }));
                self.runs.runs.remove(k);
                continue;
            }
            if ticks > 0 && ticks % GHOST_STEP == 0 {
                self.run_sample_all(k);
            }
            k += 1;
        }
    }
    /// runTrack.ts finished (room.ts capture): the team's run is over, timed, and saved if it counts
    pub(crate) fn run_finished(&mut self, i: usize) {
        let (id, team) = (self.players[i].id, self.players[i].team);
        let Some(k) = self.runs.runs.iter().position(|r| r.team == team && r.going && r.members.contains(&id)) else { return };
        let ticks = self.tick - self.runs.runs[k].start;
        if ticks % GHOST_STEP == 0 {
            self.run_sample_all(k);
        }
        let run = self.runs.runs.remove(k);
        self.runs.done += 1;
        let mut order = vec![id];
        order.extend(run.members.iter().copied().filter(|&m| m != id));
        let ghost = order.iter().map(|m| encode_ghost(run.pts.iter().find(|p| p.0 == *m).map_or(&[][..], |p| &p.1))).collect::<Vec<_>>().join("~");
        if self.runs.time_bots {
            self.runs.finished = Some((id, ticks, ghost.clone()));
        }
        let why = if run.alone { self.run_off_why(i).flatten() } else { Some(NOT_ALONE.into()) };
        let off = why.or_else(|| (run.changed || run.map != self.map_def["id"].as_str().unwrap_or("")).then(|| RULES_CHANGED.to_string()));
        let players: Vec<Option<usize>> = order.iter().map(|&m| self.idx(m)).collect();
        let accounts: Vec<Option<i64>> = players.iter().map(|p| p.and_then(|k| self.players[k].ext.user_id)).collect();
        if off.is_some() || players.iter().any(|p| p.map_or(true, |k| self.players[k].bot.is_some())) || accounts.iter().any(|a| a.is_none()) {
            let mut m = json!({ "t": "run", "done": ticks });
            if let Some(o) = off {
                m["off"] = json!(o);
            }
            self.run_tell(&run.members, m);
            return;
        }
        let mut payload = json!({ "mapId": self.map_def["id"], "hash": map_hash(&self.map_def), "members": accounts, "ticks": ticks, "ghost": ghost });
        // (the rule set the run was played under, the gravity feel the room says in RoomInfo gf (session.rs room_info):
        // World keeps each rule set's board apart (courseRules.ts foldRules) and a room from before says none, its runs
        // rule set 1; none on a map the feel doesn't change, as RoomInfo)
        if self.grav.as_ref().map_or(false, |g| g.feel2) {
            payload["gf"] = super::gravfeel::feel_of(&self.next.base["phys"]).into();
        }
        self.kudos_run_ask(payload, run.members.clone(), ticks);
    }
    /// World's answer to a run's save: each runner told (the ids as they are now, as runTrack.ts's tell)
    pub(crate) fn run_answer(&mut self, members: Vec<u8>, ticks: u32, ans: Option<&Value>) {
        let res = ans.map(|a| a["result"].clone()).filter(msgs::truthy);
        let m = match res {
            Some(r) => json!({ "t": "run", "done": ticks, "res": r }),
            None => json!({ "t": "run", "done": ticks, "off": "Couldn\u{2019}t save that time." }),
        };
        self.run_tell(&members, m);
    }
    /// room.ts restartRun (the restart key): the whole team back at its start, their checkpoints cleared; only on a map
    /// with timed runs and while nobody but the team is on the field
    pub(crate) fn restart_run(&mut self, i: usize) {
        // (a gravity race: nobody starts over, goal.rs)
        if !self.players[i].alive || self.players[i].team == 0 || self.run_off_why(i).is_none() || self.goal_race_room() {
            return;
        }
        let team = self.players[i].team;
        // (Reach the goal on your own: only you start over, goal.rs)
        if self.goal_restart(i) {
            // (brittle platforms whole again, only with nobody else on the field: traps.rs grav-brittle)
            if self.run_field().iter().all(|&j| self.players[j].team == team) {
                self.brittle_reset();
            }
            self.runs.runs.retain(|r| r.team != team);
            self.respawn_now(i);
            return;
        }
        let field = self.run_field();
        if field.iter().any(|&j| self.players[j].team != team || self.players[j].bot.is_some()) {
            return;
        }
        for &j in &field {
            self.checkpoints_restart(j);
        }
        // (brittle platforms whole again: traps.rs grav-brittle)
        self.brittle_reset();
        self.runs.runs.retain(|r| r.team != team);
        for &j in &field {
            self.respawn_now(j);
        }
    }
    /// room.ts respawnNow: back on the field now, at a spawn; a flag it had goes home
    pub(crate) fn respawn_now(&mut self, i: usize) {
        if self.players[i].team == 0 {
            return;
        }
        let fl = self.players[i].carrying;
        if fl >= 0 {
            self.players[i].carrying = -1;
            self.carrier.retain(|c| c.0 != fl);
            self.events.push(Event::Ret { flag: fl, by: None });
        }
        self.players[i].next_spawn = None;
        self.spawn(i);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ghosts_and_hashes() {
        // (runs.ts encodeGhost and mapHash, as Node gives them)
        assert_eq!(encode_ghost(&[(3.5, 7.25, false), (3.75, 7.0, false), (3.75, 7.0, true), (-12.03, 1000.5, false)]), "1.3.4AHoARAHAQDuB7D4AQ");
        assert_eq!(map_hash(&json!({ "id": "x", "name": "N", "mode": "ctf", "gravity": 10, "tiles": ["##", "#."], "pieceOpts": { "1,1": { "k": 1.25 } }, "z": "\u{e9}\"\\" })), "1i9bra6cxbg97");
    }

    /// a finished run's report to World (`run`) for a solo runner signed in on a goal corridor: on a gravity course it
    /// says the rule set the room played (gf, as RoomInfo: this build's FEEL, or the base's gravityFeel), so World puts
    /// it on that rule set's board (courseRules.ts foldRules); the same corridor top-down says none (its board as
    /// before), and so does a gravity room told feel 1 (feel2 off: the feel doesn't change it)
    fn run_report(gravity: bool, feel: Option<u32>) -> Value {
        let row = format!("#rr{}#", ".".repeat(30));
        let wall = "#".repeat(row.len());
        let open = format!("#{}#", ".".repeat(row.len() - 2));
        let mut map = json!({ "id": "test-run-gf", "name": "Run test", "mode": "ctf", "goal": {}, "game": { "bots": false },
            "tiles": [wall.clone(), open.clone(), open, row, wall], "marks": [{ "k": "goal", "x": 31.5, "y": 3.5, "w": 1, "h": 1 }] });
        if gravity {
            map["gravity"] = json!(11);
        }
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["settings"]["bots"] = json!(false);
        base["onRun"] = json!(true);
        if let Some(f) = feel {
            base["phys"]["gravityFeel"] = json!(f);
        }
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        // (the base's seats are filled with bots, as a recording's room: a run counts only alone, so they go)
        while let Some(k) = room.players.iter().position(|p| p.bot.is_some()) {
            room.remove_player(k);
        }
        assert_eq!(room.players.len(), 1);
        room.players[0].ext.user_id = Some(7);
        room.next.host_id = room.players[0].id;
        room.start_countdown();
        let mut n = 0;
        while !room.runs.runs.iter().any(|r| r.going) {
            room.players[0].keys = 8;
            room.step();
            n += 1;
            assert!(n < 2000, "the run never started");
        }
        for _ in 0..30 {
            room.step();
        }
        room.kudos.asks.clear();
        room.run_finished(0);
        let w: Vec<_> = room.kudos.asks.iter().filter(|a| a.path == "run").map(|a| a.body.clone()).collect();
        assert_eq!(w.len(), 1, "one run write");
        assert_eq!((w[0]["members"].clone(), w[0]["mapId"].clone()), (json!([7]), json!("test-run-gf")), "{}", w[0]);
        w[0].clone()
    }
    #[test]
    fn run_report_says_the_rule_set() {
        assert_eq!(run_report(true, None)["gf"], json!(super::super::gravfeel::FEEL));
        assert_eq!(run_report(true, Some(8))["gf"], json!(8));
        assert!(run_report(false, None).get("gf").is_none(), "top-down: no rule set");
        assert!(run_report(true, Some(1)).get("gf").is_none(), "feel 1: no rule set");
    }
}
