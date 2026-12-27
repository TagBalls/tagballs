//! Map scripts in a room (server/mapScriptRoom.ts; the language is script.rs). One keeper per loaded map that has a
//! script (Room::build), started over by a new game (reset_game). Once a tick, last in the step (just before the
//! snapshot), in warm-up, play and overtime: it starts the script the first time (globals, `on start`), hands it the
//! tick's events in order (grab, cap, return, pop and tag, spawn, powerup, button presses), then score changes, balls
//! entering and leaving areas, `every` timers, `after` blocks and `on tick`.
//! What a script changes goes through the paths the room already has: gates held by an override update_switches takes
//! over their buttons' state (the usual feat event), buttons held as a crate holds one, bombs set off, orbs and boosts
//! brought back by their timer set to now, pops, powerups, points and chat lines; its banner and HUD rows are the state's
//! `script` (rows at most every 10 ticks). Scripts never move a ball.
//! Played here only when the script compiles, names nothing the TypeScript would find on Object.prototype, and gives only
//! powerups tb-rooms plays, each written as text (script_ok; rotations.rs playable): a map with any other script stays
//! on the Node room. Button walls (d, D) are things too (wall(x, y)): held by an override update_switches takes over their
//! buttons' state, as gates are (bwalls.rs bwall_switch).
use super::script::{self, BallInfo, Filter, GateMode, Host, Program, Thing, ThingKind, Val, Vm};
use super::*;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;

/// GATE_CODE: off, all, red, blue
const GATE_NAME: [&str; 4] = ["off", "all", "red", "blue"];
/// HUD rows go out at most this often (ticks)
const ROWS_EVERY: u32 = 10;

/// can tb-rooms play this map's script (MapDef.script) as the Node room does?
pub fn script_ok(src: &Value) -> bool {
    let Some(s) = src.as_str() else { return false };
    if s.trim().is_empty() {
        return true;
    }
    if script::proto_names(s) {
        return false;
    }
    match script::compile(s) {
        Ok(p) => script::gives(&p).iter().all(|g| g.as_deref().map_or(false, |k| rotations::PLAYED_PU.contains(&k))),
        Err(_) => false,
    }
}

pub struct ScriptKeep {
    vm: Option<Vm>,
    prog: Rc<Program>,
    /// gates the script holds: feature -> state
    gate_ov: HashMap<usize, u32>,
    /// buttons the script holds down
    held: Vec<usize>,
    /// buttons whose hold (buttonHold) a crate (the script) made: buttonHolds' `crate`
    pub(crate) hold_crate: HashSet<usize>,
    started: bool,
    last_score: [u32; 2],
    /// per watched area: the balls in it (in the order they came in)
    inside: HashMap<usize, Vec<u32>>,
    rows: Vec<(String, String)>,
    rows_at: i64,
    rows_dirty: bool,
    urgent: bool,
    msgs: Vec<(u32, String, u8)>,
    msg_n: u32,
    view: Option<Value>,
    say_n: [i64; 2],
    tell_n: [i64; 2],
    log_n: [i64; 2],
    err_at: HashMap<String, u32>,
    balls_now: Option<Vec<BallInfo>>,
    acts: HashMap<&'static str, u32>,
    /// gates joined side by side: feature -> its group
    groups: HashMap<usize, Vec<usize>>,
}

impl ScriptKeep {
    fn reset(&mut self) {
        self.vm = Some(Vm::new(self.prog.clone()));
        self.gate_ov.clear();
        self.held.clear();
        self.started = false;
        self.inside.clear();
        self.rows.clear();
        self.msgs.clear();
        self.view = None;
    }
}

/// joinedGroups: gates joined side by side (4 ways) are one thing to a script
fn joined_groups(r: &Room) -> HashMap<usize, Vec<usize>> {
    let mut out: HashMap<usize, Vec<usize>> = HashMap::new();
    // (gates join gates and button walls join button walls, each run side by side on one layer: mapScriptRoom.ts
    // joinedGroups)
    let at = |kind: FeatKind, x: i32, y: i32, l: u8| r.feats.iter().position(|f| f.kind == kind && f.x == x && f.y == y && f.layer == l);
    for fi in 0..r.feats.len() {
        let kind = r.feats[fi].kind;
        if !matches!(kind, FeatKind::Gate | FeatKind::Bwall) || out.contains_key(&fi) {
            continue;
        }
        let mut group = vec![];
        let mut stack = vec![fi];
        let mut seen = vec![fi];
        while let Some(g) = stack.pop() {
            group.push(g);
            for (dx, dy) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                let Some(j) = at(kind, r.feats[g].x + dx, r.feats[g].y + dy, r.feats[g].layer) else { continue };
                if seen.contains(&j) {
                    continue;
                }
                seen.push(j);
                stack.push(j);
            }
        }
        group.sort();
        for &g in &group {
            out.insert(g, group.clone());
        }
    }
    out
}

/// the room's side of a running script
struct RoomHost<'a> {
    r: &'a mut Room,
    k: &'a mut ScriptKeep,
}
impl RoomHost<'_> {
    fn player(&self, id: u32) -> Option<usize> {
        let i = self.r.players.iter().position(|p| p.id as u32 == id)?;
        let p = &self.r.players[i];
        ((p.team != 0 || p.ext.home.is_some()) && p.h >= 0).then_some(i)
    }
    fn info(&self, i: usize) -> BallInfo {
        let p = &self.r.players[i];
        let b = self.r.sim.body(p.h);
        BallInfo { id: p.id as u32, team: p.team, x: b.px, y: b.py, vx: b.vx, vy: b.vy, alive: p.alive, carrying: p.carrying >= 0, name: p.name.clone(), bot: p.bot.is_some() }
    }
    fn allow(&mut self, kind: &'static str, max: u32) -> bool {
        let n = self.k.acts.entry(kind).or_insert(0);
        *n += 1;
        *n <= max
    }
    fn within(c: &mut [i64; 2], tick: u32, max: i64) -> bool {
        let sec = (tick / 60) as i64;
        if c[1] != sec {
            *c = [0, sec];
        }
        c[0] += 1;
        c[0] <= max
    }
    /// text players will see: not empty, and no words the chat filter blocks
    fn fit(text: &str, blank_ok: bool) -> bool {
        if text.is_empty() {
            return blank_ok;
        }
        !blocked_any(text)
    }
    fn thing_of(&self, kind: ThingKind, fi: usize) -> Rc<Thing> {
        let f = &self.r.feats[fi];
        let fis = if kind == ThingKind::Gate || kind == ThingKind::Wall { self.k.groups.get(&fi).cloned().unwrap_or_else(|| vec![fi]) } else { vec![fi] };
        Rc::new(Thing { kind, fi: fis, x: f.x as f64, y: f.y as f64, l: f.layer as f64, team: f.team })
    }
    fn flag_thing(&self, fi: i32) -> Val {
        match self.r.feats.get(fi as usize) {
            Some(f) if fi >= 0 => Val::Thing(Rc::new(Thing { kind: ThingKind::Flag, fi: vec![fi as usize], x: f.x as f64, y: f.y as f64, l: f.layer as f64, team: f.team })),
            _ => Val::Nil,
        }
    }
    fn ball_val(&self, id: Option<u8>) -> Val {
        match id {
            Some(id) if id != 0 && self.r.players.iter().any(|p| p.id == id) => Val::Ball(id as u32),
            _ => Val::Nil,
        }
    }
    fn team_of(&self, id: Option<u8>) -> f64 {
        id.filter(|&i| i != 0).and_then(|i| self.r.players.iter().find(|p| p.id == i)).map_or(0.0, |p| p.team as f64)
    }
    /// who is on a button that just went down (the nearest live ball within reach)
    fn presser(&self, fi: usize) -> Option<u8> {
        let (cx, cy) = (self.r.feats[fi].cx, self.r.feats[fi].cy);
        let (mut best, mut bd) = (None, f64::INFINITY);
        for p in &self.r.players {
            if !p.alive || p.h < 0 {
                continue;
            }
            let b = self.r.sim.body(p.h);
            let d = (b.px - cx).powi(2) + (b.py - cy).powi(2);
            if d < bd && d < 1.2 * 1.2 {
                best = Some(p.id);
                bd = d;
            }
        }
        best
    }
}
impl Host for RoomHost<'_> {
    fn thing(&mut self, kind: ThingKind, x: f64, y: f64, l: f64) -> Option<Rc<Thing>> {
        let int = |v: f64| v.is_finite() && v.floor() == v;
        if kind == ThingKind::Flag || !int(x) || !int(y) || !int(l) {
            return None;
        }
        let (w, h) = (self.r.w as f64, self.r.h as f64);
        if x < 0.0 || y < 0.0 || x >= w || y >= h {
            return None;
        }
        let want = match kind {
            ThingKind::Gate => FeatKind::Gate,
            ThingKind::Button => FeatKind::Button,
            ThingKind::Bomb => FeatKind::Bomb,
            ThingKind::Powerup => FeatKind::Powerup,
            ThingKind::Boost => FeatKind::Boost,
            // (a button wall, d or D: FEAT_OF's bwall)
            ThingKind::Wall => FeatKind::Bwall,
            ThingKind::Flag => return None,
        };
        // (layerView: layer l's own cells, the ground's for an l the map hasn't; the thing on layer l only)
        let cell = (y as usize) * self.r.w as usize + x as usize;
        let view = self.r.layers.as_ref().and_then(|ls| if l > 0.0 { ls.views.get(l as usize) } else { None });
        let cells = view.map_or(&self.r.by_cell, |v| &v.by_cell);
        let fi = cells.get(cell)?.iter().copied().find(|&i| self.r.feats[i].kind == want && self.r.feats[i].layer as f64 == l)?;
        Some(self.thing_of(kind, fi))
    }
    fn ball(&mut self, id: u32) -> Option<BallInfo> {
        self.player(id).map(|i| self.info(i))
    }
    fn balls(&mut self) -> Vec<BallInfo> {
        if let Some(b) = &self.k.balls_now {
            return b.clone();
        }
        // (a neutral map ball is in play though on team 0, spares.rs)
        let mut out: Vec<BallInfo> = (0..self.r.players.len()).filter(|&i| (self.r.players[i].team != 0 || self.r.players[i].ext.home.is_some()) && self.r.players[i].h >= 0).map(|i| self.info(i)).collect();
        out.sort_by_key(|b| b.id);
        self.k.balls_now = Some(out.clone());
        out
    }
    fn gate_open(&mut self, t: &Thing) -> bool {
        self.r.feats.get(t.fi[0]).map_or(1, |f| f.s) == 0
    }
    fn gate_mode(&mut self, t: &Thing) -> &'static str {
        GATE_NAME.get(self.r.feats.get(t.fi[0]).map_or(0, |f| f.s) as usize).copied().unwrap_or("off")
    }
    fn pressed(&mut self, t: &Thing) -> bool {
        self.r.feats.get(t.fi[0]).map_or(false, |f| f.s == 1)
    }
    fn is_up(&mut self, t: &Thing) -> bool {
        self.r.feats.get(t.fi[0]).map_or(false, |f| f.s > 0)
    }
    fn score(&mut self, team: u8) -> f64 {
        self.r.score.get(team as usize - 1).copied().unwrap_or(0) as f64
    }
    fn carrier(&mut self, team: u8) -> u32 {
        let Some(f) = self.r.flags.iter().find(|f| f.team == team) else { return 0 };
        self.r.carrier.iter().find(|c| c.0 == f.fi).map_or(0, |c| c.1 as u32)
    }
    fn set_gate(&mut self, t: &Thing, mode: GateMode) {
        for &fi in &t.fi {
            match mode {
                None => {
                    self.k.gate_ov.remove(&fi);
                }
                Some(m) => {
                    let code = if t.kind == ThingKind::Gate { GATE_NAME.iter().position(|g| *g == m).unwrap_or(0) as u32 } else if m == "off" { 0 } else { 1 };
                    self.k.gate_ov.insert(fi, code);
                }
            }
        }
    }
    fn press(&mut self, t: &Thing, on: bool) {
        let b = t.fi[0];
        if on {
            if !self.k.held.contains(&b) {
                self.k.held.push(b);
            }
        } else {
            self.k.held.retain(|&x| x != b);
        }
    }
    fn explode(&mut self, t: &Thing) {
        let fi = t.fi[0];
        if self.r.feats.get(fi).map_or(false, |f| f.s != 0) && self.allow("explode", 16) {
            self.r.detonate(fi, None);
        }
    }
    fn respawn(&mut self, t: &Thing) {
        let fi = t.fi[0];
        if self.r.feats.get(fi).map_or(false, |f| f.s == 0) {
            let tick = self.r.tick;
            self.r.set_feat(fi, 0, tick);
        }
    }
    fn give(&mut self, id: u32, kind: &str, secs: f64) -> bool {
        let Some(k) = POWERUPS.iter().position(|p| *p == kind) else { return false };
        let Some(i) = self.player(id) else { return true };
        // (script_ok lets only played kinds through; one that isn't does nothing here, never a panic)
        if self.r.players[i].alive && rotations::PLAYED_PU.contains(&kind) && self.allow("give", 32) {
            let ticks = if secs > 0.0 { Some(script::js_round(secs * script::TICK_RATE) as u32) } else { None };
            self.r.give_powerup_for(i, k, ticks);
        }
        true
    }
    fn pop(&mut self, id: u32) {
        let Some(i) = self.player(id) else { return };
        if self.r.players[i].alive {
            self.r.pop(i, None, "spike", None);
            self.k.balls_now = None;
        }
    }
    fn add_score(&mut self, team: u8, n: f64) {
        if self.allow("addscore", 4) {
            self.r.script_point(team, n as u32);
        }
    }
    fn say(&mut self, text: &str, team: u8) {
        if !Self::fit(text, false) || !Self::within(&mut self.k.say_n, self.r.tick, 4) {
            return;
        }
        let keep = self.k.msgs.len().saturating_sub(2);
        self.k.msgs.drain(..keep);
        self.k.msg_n += 1;
        self.k.msgs.push((self.k.msg_n, text.to_string(), team));
        self.k.rows_dirty = true;
        self.k.urgent = true;
    }
    fn tell(&mut self, id: u32, text: &str) {
        let Some(i) = self.player(id) else { return };
        if Self::fit(text, false) && self.r.players[i].bot.is_none() && Self::within(&mut self.k.tell_n, self.r.tick, 8) {
            let pid = self.r.players[i].id;
            self.r.tell(pid, text);
        }
    }
    fn show(&mut self, label: &str, value: Option<&str>) {
        if !Self::fit(label, false) || value.map_or(false, |v| !Self::fit(v, true)) {
            return;
        }
        let at = self.k.rows.iter().position(|r| r.0 == label);
        let Some(v) = value else {
            if let Some(k) = at {
                self.k.rows.remove(k);
                self.k.rows_dirty = true;
            }
            return;
        };
        match at {
            None if self.k.rows.len() >= script::SHOW => {}
            Some(k) if self.k.rows[k].1 == v => {}
            Some(k) => {
                self.k.rows[k].1 = v.to_string();
                self.k.rows_dirty = true;
            }
            None => {
                self.k.rows.push((label.to_string(), v.to_string()));
                self.k.rows_dirty = true;
            }
        }
    }
    fn log(&mut self, text: &str) {
        if self.r.is_private && Self::within(&mut self.k.log_n, self.r.tick, 5) {
            self.r.system(&format!("Script: {text}"), None);
        }
    }
    fn error(&mut self, line: u32, msg: &str) {
        // (custom games and playtests hear of it, the same error once in 10 s)
        let key = format!("{line}:{msg}");
        let t = self.r.tick;
        if !self.r.is_private || self.k.err_at.get(&key).map_or(false, |&at| t - at < 600) {
            return;
        }
        self.k.err_at.insert(key, t);
        self.r.system(&format!("Map script, line {line}: {msg}"), None);
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// MapScriptKeep.of: a keeper for a map with a script; every gate and button wall goes through update_switches, wired
    /// or not, so an override reaches the unwired ones
    pub(crate) fn script_create(&mut self, map: &Value) {
        let Some(src) = map["script"].as_str().filter(|s| !s.trim().is_empty()) else { return };
        let Ok(prog) = script::compile(src) else { return };
        for fi in 0..self.feats.len() {
            if matches!(self.feats[fi].kind, FeatKind::Gate | FeatKind::Bwall) && !self.gate_buttons.iter().any(|g| g.0 == fi) {
                self.gate_buttons.push((fi, vec![]));
            }
        }
        let prog = Rc::new(prog);
        let groups = joined_groups(self);
        self.script = Some(Box::new(ScriptKeep { vm: Some(Vm::new(prog.clone())), prog, gate_ov: HashMap::new(), held: vec![], hold_crate: HashSet::new(), started: false, last_score: [0, 0], inside: HashMap::new(), rows: vec![], rows_at: -1_000_000_000, rows_dirty: false, urgent: false, msgs: vec![], msg_n: 0, view: None, say_n: [0, 0], tell_n: [0, 0], log_n: [0, 0], err_at: HashMap::new(), balls_now: None, acts: HashMap::new(), groups }));
    }
    /// resetGame's: a fresh run
    pub(crate) fn script_reset(&mut self) {
        if let Some(k) = self.script.as_mut() {
            k.reset();
        }
    }
    /// update_switches: a gate's or button wall's state while the script holds it
    pub(crate) fn script_gate(&self, fi: usize) -> Option<u32> {
        self.script.as_ref().and_then(|k| k.gate_ov.get(&fi).copied())
    }
    /// pressInto: the buttons the script holds, as a crate holds them (None: no crate this tick)
    pub(crate) fn script_crate(&self) -> Option<Vec<usize>> {
        self.script.as_ref().filter(|k| !k.held.is_empty()).map(|k| k.held.clone())
    }
    /// GameState.script, borrowed (statemsg.rs state_write)
    pub(crate) fn script_view_ref(&self) -> Option<&Value> {
        self.script.as_ref().and_then(|k| k.view.as_ref())
    }
    /// GameState.script
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn script_view(&self) -> Option<Value> {
        self.script.as_ref().and_then(|k| k.view.clone())
    }
    /// addPoint for a script's points: counted while the game counts, else only on the board
    fn script_point(&mut self, team: u8, n: u32) {
        let ti = (team - 1) as usize;
        if !(self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME) {
            self.score[ti] += n;
            return;
        }
        if self.hold_win() != 0 {
            return;
        }
        self.st_scored(team, n as i64);
        self.score[ti] += n;
        self.rec_point(ti);
        let lead = (self.score[0] as i64 - self.score[1] as i64).unsigned_abs() as u32;
        if self.phase == PHASE_OVERTIME || (self.cap_limit > 0 && self.score[ti] >= self.cap_limit) || (self.mercy > 0 && lead >= self.mercy) {
            self.end_game();
        }
    }
    /// once a tick, at the end of the step
    pub(crate) fn script_tick(&mut self) {
        if !matches!(self.phase, PHASE_WARMUP | PHASE_PLAYING | PHASE_OVERTIME) {
            return;
        }
        let Some(mut k) = self.script.take() else { return };
        let mut vm = k.vm.take().expect("the keeper's machine");
        if !vm.dead {
            let mut h = RoomHost { r: self, k: &mut k };
            vm.begin_tick();
            h.k.balls_now = None;
            h.k.acts.clear();
            if !h.k.started {
                h.k.started = true;
                h.k.last_score = h.r.score;
                vm.start(&mut h);
            }
            // (the tick's events, and any the script's own actions add, up to a few hundred)
            let mut i = 0;
            while i < h.r.events.len() && i < 400 && !vm.dead {
                let e = h.r.events[i].clone();
                script_event(&mut vm, &mut h, &e);
                i += 1;
            }
            for ti in 0..2 {
                let d = h.r.score[ti] as i64 - h.k.last_score[ti] as i64;
                h.k.last_score[ti] = h.r.score[ti];
                if d > 0 {
                    let team = (ti + 1) as f64;
                    vm.fire("score", &[("team", Val::Num(team)), ("points", Val::Num(d as f64))], Some(Filter { team: Some(team), ..Default::default() }), &mut h);
                }
            }
            script_areas(&mut vm, &mut h);
            vm.end_tick(&mut h);
            script_flush(h.r.tick, h.k);
        }
        k.vm = Some(vm);
        self.script = Some(k);
    }
}

fn script_event(vm: &mut Vm, h: &mut RoomHost, e: &Event) {
    let team = |t: f64| Some(Filter { team: Some(t), ..Default::default() });
    match e {
        Event::Grab { id, flag } => {
            if vm.has("grab") {
                let vars = [("ball", h.ball_val(Some(*id))), ("flag", h.flag_thing(*flag))];
                let t = h.team_of(Some(*id));
                vm.fire("grab", &vars, team(t), h);
            }
        }
        Event::Cap { id, team: tm } => {
            if vm.has("cap") {
                let vars = [("ball", h.ball_val(Some(*id))), ("team", Val::Num(*tm as f64))];
                vm.fire("cap", &vars, team(*tm as f64), h);
            }
        }
        Event::Ret { flag, by } => {
            if vm.has("return") {
                let vars = [("ball", h.ball_val(*by)), ("flag", h.flag_thing(*flag))];
                let t = if by.map_or(false, |b| b != 0) { h.team_of(*by) } else { h.r.feats.get(*flag as usize).map_or(0.0, |f| f.team as f64) };
                vm.fire("return", &vars, team(t), h);
            }
        }
        Event::Pop { id, by, cause } => {
            if *cause == "leave" {
                return;
            }
            if vm.has("pop") {
                let vars = [("ball", h.ball_val(Some(*id))), ("by", h.ball_val(*by)), ("cause", Val::Str(Rc::from(*cause)))];
                let t = h.team_of(Some(*id));
                vm.fire("pop", &vars, team(t), h);
            }
            if let Some(b) = by.filter(|&b| b != 0 && b != *id) {
                if vm.has("tag") {
                    let vars = [("ball", h.ball_val(Some(b))), ("victim", h.ball_val(Some(*id)))];
                    let t = h.team_of(Some(b));
                    vm.fire("tag", &vars, team(t), h);
                }
            }
        }
        Event::Spawn { id, .. } => {
            if vm.has("spawn") {
                let vars = [("ball", h.ball_val(Some(*id)))];
                let t = h.team_of(Some(*id));
                vm.fire("spawn", &vars, team(t), h);
            }
        }
        Event::Pu { id, kind, .. } => {
            if vm.has("powerup") {
                let vars = [("ball", h.ball_val(Some(*id))), ("kind", Val::Str(Rc::from(POWERUPS[*kind])))];
                let t = h.team_of(Some(*id));
                vm.fire("powerup", &vars, team(t), h);
            }
        }
        Event::Feat { i, s, .. } => {
            if h.r.feats.get(*i).map_or(true, |f| f.kind != FeatKind::Button) {
                return;
            }
            let ev = if *s != 0 { "press" } else { "release" };
            if !vm.has(ev) {
                return;
            }
            let by = if *s != 0 { h.presser(*i) } else { None };
            let f = &h.r.feats[*i];
            let cell = [f.x as f64, f.y as f64, f.layer as f64];
            let vars = [("button", Val::Thing(h.thing_of(ThingKind::Button, *i))), ("ball", by.map_or(Val::Nil, |b| Val::Ball(b as u32)))];
            vm.fire(ev, &vars, Some(Filter { cell: Some(cell), ..Default::default() }), h);
        }
        _ => {}
    }
}

/// enter and leave, for every area some block listens to: popped balls are outside
fn script_areas(vm: &mut Vm, h: &mut RoomHost) {
    if !vm.has("enter") && !vm.has("leave") {
        return;
    }
    let watched = vm.watched();
    let balls = h.balls();
    for ai in watched {
        let shape = vm.prog.areas[ai].a;
        let was = h.k.inside.get(&ai).cloned().unwrap_or_default();
        let now: Vec<u32> = balls.iter().filter(|b| b.alive && script::in_area(&shape, b.x, b.y)).map(|b| b.id).collect();
        h.k.inside.insert(ai, now.clone());
        for id in &was {
            if !now.contains(id) && !vm.dead {
                vm.fire("leave", &[("ball", Val::Ball(*id))], Some(Filter { area: Some(ai), ..Default::default() }), h);
            }
        }
        for b in &balls {
            if now.contains(&b.id) && !was.contains(&b.id) && !vm.dead {
                vm.fire("enter", &[("ball", Val::Ball(b.id))], Some(Filter { area: Some(ai), ..Default::default() }), h);
            }
        }
    }
}

/// the HUD rows and banners as GameState.script: banners at once, rows at most every ROWS_EVERY ticks
fn script_flush(t: u32, k: &mut ScriptKeep) {
    if !k.rows_dirty {
        return;
    }
    if !k.urgent && (t as i64) - k.rows_at < ROWS_EVERY as i64 {
        return;
    }
    k.rows_at = t as i64;
    k.rows_dirty = false;
    k.urgent = false;
    if k.rows.is_empty() && k.msgs.is_empty() {
        k.view = None;
        return;
    }
    let mut v = json!({});
    if !k.rows.is_empty() {
        v["rows"] = Value::Array(k.rows.iter().map(|(l, x)| json!([l, x])).collect());
    }
    if !k.msgs.is_empty() {
        v["msgs"] = Value::Array(k.msgs.iter().map(|(n, text, team)| if *team != 0 { json!({ "n": n, "text": text, "team": team }) } else { json!({ "n": n, "text": text }) }).collect());
    }
    k.view = Some(v);
}

/// slurs.ts blockedText for any text: names.rs reads ASCII, so the letters wordNorm.ts folds first: look-alike Cyrillic
/// and Greek letters, accented Latin letters and full-width letters to their plain ones, invisible characters left out,
/// anything else a gap (NFKD's rarer folds, such as ligatures and mathematical letters, aren't taken: such text may
/// pass here and be left out on the Node room)
fn blocked_any(text: &str) -> bool {
    if text.is_ascii() {
        return crate::room::names::blocked_text(text);
    }
    let mut s = String::new();
    for c in text.chars() {
        if c.is_ascii() {
            s.push(c);
            continue;
        }
        if matches!(c, '\u{ad}' | '\u{200b}'..='\u{200f}' | '\u{2060}'..='\u{2064}' | '\u{feff}' | '\u{34f}' | '\u{300}'..='\u{36f}' | '\u{1ab0}'..='\u{1aff}' | '\u{20d0}'..='\u{20ff}' | '\u{fe20}'..='\u{fe2f}') {
            continue;
        }
        let l = c.to_lowercase().next().unwrap_or(c);
        let base = match l {
            'а' => 'a', 'е' => 'e', 'о' => 'o', 'р' => 'p', 'с' => 'c', 'у' => 'y', 'х' => 'x', 'і' => 'i', 'ј' => 'j', 'ѕ' => 's', 'к' => 'k', 'м' => 'm', 'т' => 't', 'в' => 'b', 'н' => 'h',
            'α' => 'a', 'ο' => 'o', 'ε' => 'e', 'ι' => 'i', 'κ' => 'k', 'ν' => 'v', 'ρ' => 'p', 'τ' => 't', 'υ' => 'u', 'χ' => 'x',
            'à'..='å' | 'ā' | 'ă' | 'ą' => 'a', 'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => 'c', 'ď' => 'd', 'è'..='ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => 'e',
            'ĝ' | 'ğ' | 'ġ' | 'ģ' => 'g', 'ĥ' => 'h', 'ì'..='ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' => 'i', 'ĵ' => 'j', 'ķ' => 'k', 'ĺ' | 'ļ' | 'ľ' => 'l',
            'ñ' | 'ń' | 'ņ' | 'ň' => 'n', 'ò'..='ö' | 'ō' | 'ŏ' | 'ő' => 'o', 'ŕ' | 'ŗ' | 'ř' => 'r', 'ś' | 'ŝ' | 'ş' | 'š' => 's', 'ţ' | 'ť' => 't',
            'ù'..='ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => 'u', 'ŵ' => 'w', 'ý' | 'ÿ' | 'ŷ' => 'y', 'ź' | 'ż' | 'ž' => 'z',
            '\u{ff41}'..='\u{ff5a}' => (b'a' + (l as u32 - 0xff41) as u8) as char,
            _ => ' ',
        };
        s.push(base);
    }
    crate::room::names::blocked_text(&s)
}

#[cfg(test)]
mod tests {
    use super::*;
    /// wall(x, y): a button wall is a thing (mapScriptRoom.ts FEAT_OF bwall); open, close and reset hold its whole run
    /// over its buttons, as update_switches takes a script's code for it (bwalls.rs)
    #[test]
    fn script_holds_button_walls() {
        let src = "on start {\n  after 2 { open(wall(5, 2)) }\n  after 4 { close(wall(7, 2)) }\n  after 6 {\n    reset(wall(5, 2))\n    reset(wall(7, 2))\n  }\n}\n";
        let map = json!({ "id": "t-sw", "mode": "ctf", "tiles": ["##########", "#r.....b.#", "#R..dd.D.#", "#........#", "##########"], "script": src });
        assert!(script_ok(&map["script"]));
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "A", "team": 1 }]);
        base["fillTo"] = json!(2);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        // (in play from the first step: a script runs in warm-up, play and overtime)
        room.phase = PHASE_PLAYING;
        let walls: Vec<usize> = (0..room.feats.len()).filter(|&i| room.feats[i].kind == FeatKind::Bwall).collect();
        assert_eq!(walls.len(), 3);
        let state = |r: &Room| walls.iter().map(|&i| r.feats[i].s).collect::<Vec<u32>>();
        let mut seen = vec![];
        for t in 0..420 {
            room.step();
            if [100, 200, 300, 400].contains(&t) {
                seen.push(state(&room));
            }
        }
        // (d shut, D open first: the script opens the two joined d walls, shuts the D wall, then lets all go back)
        assert_eq!(seen, vec![vec![1, 1, 0], vec![0, 0, 0], vec![0, 0, 1], vec![1, 1, 0]]);
    }
}
#[cfg(tb_test_acts)] #[path = "../../room-wasm/src/test_room_modes/scriptroom.rs"] pub(crate) mod test_set;
