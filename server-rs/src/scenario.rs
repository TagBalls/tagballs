use super::*;
use serde_json::json;

/// The tutorial (tutorialCore.ts): whether its bot thinks now (else it stands still, its brain off)
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Tut {
    pub on: bool,
}

/// The Sandbox in the page (sandboxCore.ts SandboxCore)
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Sb {
    /// your team (1 red, 2 blue)
    pub team: u8,
    /// the panel's bots (shared/sandbox.ts SandboxBots; their level is the room's settings.botLevel)
    pub on: bool,
    pub red: f64,
    pub blue: f64,
    /// "play", "still" or "follow"
    pub mode: String,
    /// "can't pop" for you
    pub invincible: bool,
    /// a Try new stuff row's spot (x, y, layer) and the last tick to wait for your ball
    pub placing: Option<(f64, f64, u8, u32)>,
}

impl Sb {
    /// the panel's bots from the page's JSON ({on, red, blue, mode}), over what it had
    fn bots(&mut self, b: &Value) {
        if let Some(on) = b["on"].as_bool() {
            self.on = on;
        }
        if let Some(n) = b["red"].as_f64() {
            self.red = n;
        }
        if let Some(n) = b["blue"].as_f64() {
            self.blue = n;
        }
        if let Some(m) = b["mode"].as_str() {
            self.mode = m.to_string();
        }
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Fit {
    /// your team (1 red, 2 blue); the practice balls play the other
    pub team: u8,
    /// where the practice balls stand, and their name tags
    pub spots: Vec<(f64, f64)>,
    pub names: Vec<String>,
    /// a bump this close (center to center) pops one; ticks after one comes back before it can pop again
    pub bump: f64,
    pub grace: u32,
    /// practice ball id and its spot
    pub at: Vec<(u8, (f64, f64))>,
    /// what you try on (FitLook as the page has it), and whether it still needs putting on
    pub look: Value,
    pub dirty: bool,
    /// your looks and flair as you came in (your id, your ext's looks), under what you try on
    pub base: Option<(u8, Looks)>,
    /// the ground tag last sprayed for a try-on
    pub sprayed: Option<String>,
}

/// a ball's looks as the room keeps them (PlayerExt), what room.ts setCosmetics sets
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Looks {
    pub skin: String,
    pub trail: String,
    pub celeb: String,
    pub pop: String,
    pub spawn: String,
    pub splat: String,
    pub mark: String,
    pub pet: Option<String>,
    pub horn: String,
    pub color: Option<Value>,
    pub title: Option<Value>,
    pub emotes: Vec<String>,
    pub flair: Value,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Scenario {
    /// the start point (x, y, layer): a person's spawn
    pub spawn: Option<(f64, f64, u8)>,
    /// a person's spot when neither the start point nor the room gives one
    pub fallback: Option<(f64, f64)>,
    /// the team you play on (1 red, 2 blue)
    pub team: u8,
    /// the bots: 0 none, 1 the other team, 2 both
    pub fill: u8,
    /// the Fitting room (its own rules in place of the above)
    pub fit: Option<Fit>,
    /// the Sandbox (its own rules in place of the above)
    pub sb: Option<Sb>,
    /// the tutorial (the room's own spawns and bots)
    pub tut: Option<Tut>,
}

impl Scenario {
    /// from the page's JSON ({spawn: [x, y, l] | null, fallback: [x, y] | null, team, fill: 'none' | 'other' | 'both'})
    pub fn from_json(v: &Value) -> Option<Scenario> {
        if !v.is_object() {
            return None;
        }
        let xy = |a: &Value| Some((a.get(0)?.as_f64()?, a.get(1)?.as_f64()?));
        let f = &v["fit"];
        let fit = f.is_object().then(|| Fit {
            team: if f["team"].as_u64() == Some(2) { 2 } else { 1 },
            spots: f["spots"].as_array().into_iter().flatten().filter_map(xy).collect(),
            names: f["names"].as_array().into_iter().flatten().filter_map(|n| n.as_str().map(String::from)).collect(),
            bump: f["bump"].as_f64().unwrap_or(0.0),
            grace: f["grace"].as_u64().unwrap_or(0) as u32,
            look: if f["look"].is_object() { f["look"].clone() } else { json!({}) },
            dirty: true,
            ..Fit::default()
        });
        let s = &v["sb"];
        let sb = s.is_object().then(|| {
            let mut sb = Sb { team: if s["team"].as_u64() == Some(2) { 2 } else { 1 }, mode: "play".into(), invincible: s["invincible"].as_bool() == Some(true), ..Sb::default() };
            sb.bots(&s["bots"]);
            sb
        });
        let tut = v["tut"].is_object().then(|| Tut { on: v["tut"]["on"].as_bool() == Some(true) });
        Some(Scenario {
            fit,
            sb,
            tut,
            spawn: xy(&v["spawn"]).map(|(x, y)| (x, y, v["spawn"][2].as_u64().unwrap_or(0) as u8)),
            fallback: xy(&v["fallback"]),
            team: if v["team"].as_u64() == Some(2) { 2 } else { 1 },
            fill: match v["fill"].as_str() {
                Some("other") => 1,
                Some("both") => 2,
                _ => 0,
            },
        })
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the room's settings as they are now (the browser's room info, room-wasm)
    pub fn settings_now(&self) -> &Value {
        &self.settings
    }
    /// a person's spawn under the scenario (pickSpawn's override): the start point, else the room's own, else the
    /// fallback; None: no spot
    pub(crate) fn scenario_spawn(&mut self, i: usize) -> Option<(f64, f64)> {
        if self.scenario.as_ref().is_some_and(|s| s.fit.is_some()) {
            return self.fit_spawn(i);
        }
        if self.scenario.as_ref().is_some_and(|s| s.sb.is_some()) {
            return self.lsb_spawn(i);
        }
        if self.scenario.as_ref().is_some_and(|s| s.tut.is_some()) {
            let keep = self.scenario.take();
            let own = self.pick_spawn(i);
            self.scenario = keep;
            return own;
        }
        let s = self.scenario.clone()?;
        if let Some((x, y, l)) = s.spawn {
            self.players[i].pw.fl.spot = l;
            return Some((x, y));
        }
        // (the room's own: its pick_spawn with the scenario set aside for the call)
        let keep = self.scenario.take();
        let own = self.pick_spawn(i);
        self.scenario = keep;
        own.or_else(|| {
            self.players[i].pw.fl.spot = 0;
            s.fallback
        })
    }
    /// balanceBots' override: you on your team, then the bots by the toggle
    pub(crate) fn scenario_balance(&mut self) {
        if self.scenario.as_ref().is_some_and(|s| s.fit.is_some()) {
            return self.fit_fill();
        }
        if self.scenario.as_ref().is_some_and(|s| s.sb.is_some()) {
            return self.lsb_fill();
        }
        // (the tutorial: the room's own)
        if self.scenario.as_ref().is_some_and(|s| s.tut.is_some()) {
            let keep = self.scenario.take();
            self.balance_bots();
            self.scenario = keep;
            return;
        }
        let Some(s) = self.scenario.clone() else { return };
        // (you: the first person, room.ts humans()[0])
        let you = |r: &Room| r.players.iter().position(|p| p.bot.is_none() && !p.spare);
        if let Some(k) = you(self) {
            if self.players[k].team != 0 && self.players[k].team != s.team {
                self.set_team(k, s.team, true);
            }
        }
        let mine = you(self).map(|k| self.players[k].team).filter(|&t| t != 0);
        for team in [1u8, 2] {
            let on = s.fill == 2 || (s.fill == 1 && mine.is_some_and(|m| m != team));
            let want = if on { self.team_size.saturating_sub(self.team_count(team, false)) } else { 0 };
            let bots: Vec<u8> = self.players.iter().filter(|p| p.bot.is_some() && p.team == team).map(|p| p.id).collect();
            for k in (want..bots.len()).rev() {
                if let Some(i) = self.idx(bots[k]) {
                    self.remove_player(i);
                }
            }
            for _ in bots.len()..want {
                let name = self.bot_name();
                self.add_bot(team, &name);
            }
        }
    }

    /// a scenario's bots stand still (the Fitting room's practice balls: sandboxBot 'still'), their keys the room's
    pub(crate) fn scenario_still(&self) -> bool {
        self.scenario.as_ref().is_some_and(|s| s.fit.is_some())
    }
    /// a scenario picks the bots' spawns too (the Fitting room's, the Sandbox's), not people's only
    pub(crate) fn scenario_spawns_bots(&self) -> bool {
        self.scenario.as_ref().is_some_and(|s| s.fit.is_some() || s.sb.is_some())
    }

    // ---- the Sandbox in the page (sandboxCore.ts)

    fn lsb(&mut self) -> &mut Sb {
        self.scenario.as_mut().and_then(|s| s.sb.as_mut()).expect("the Sandbox")
    }
    fn lsb_of(&self) -> Option<&Sb> {
        self.scenario.as_ref().and_then(|s| s.sb.as_ref())
    }
    /// pickSpawn for everyone: the room's own, else the open tile nearest the middle (a draft with no spawn or flag yet)
    fn lsb_spawn(&mut self, i: usize) -> Option<(f64, f64)> {
        let keep = self.scenario.take();
        let own = self.pick_spawn(i);
        self.scenario = keep;
        own.or_else(|| {
            self.players[i].pw.fl.spot = 0;
            self.middle_tile()
        })
    }
    /// balanceBots: you on your team, then the panel's bots a side (none while they're off), the last ones going
    pub(crate) fn lsb_fill(&mut self) {
        let sb = self.lsb().clone();
        if let Some(k) = self.fit_you() {
            if self.players[k].team != 0 && self.players[k].team != sb.team {
                self.set_team(k, sb.team, true);
            }
        }
        for team in [1u8, 2] {
            let n = if team == 1 { sb.red } else { sb.blue };
            let want = if sb.on { 0f64.max(super::sandbox::SANDBOX_MAX_BOTS.min(n)) } else { 0.0 };
            let bots: Vec<u8> = self.players.iter().filter(|p| p.bot.is_some() && p.team == team).map(|p| p.id).collect();
            let mut k = bots.len();
            while k as f64 > want {
                if let Some(i) = self.idx(bots[k - 1]) {
                    self.remove_player(i);
                }
                k -= 1;
            }
            let mut k = bots.len();
            while (k as f64) < want {
                let name = self.bot_name();
                self.add_bot(team, &name);
                k += 1;
            }
        }
    }
    /// the Sandbox's bots' keys (Some: the Sandbox's): None while they play (the brain's), every bot 0 standing still,
    /// none here following you (sandbox_follow)
    pub(crate) fn lsb_bot_keys(&self) -> Option<Option<Vec<(u8, u32)>>> {
        let sb = self.lsb_of()?;
        Some(match sb.mode.as_str() {
            "still" => Some(self.players.iter().filter(|p| p.bot.is_some()).map(|p| (p.id, 0)).collect()),
            "follow" => Some(vec![]),
            _ => None,
        })
    }
    /// the Sandbox's bots follow you (Some: the Sandbox's): whom, while they do
    pub(crate) fn lsb_follow(&self) -> Option<Option<Option<usize>>> {
        let sb = self.lsb_of()?;
        Some((sb.mode == "follow").then(|| self.fit_you()))
    }
    /// "can't pop" (Some: the Sandbox's): you, while it's on
    pub(crate) fn lsb_safe(&self, i: usize) -> Option<bool> {
        let sb = self.lsb_of()?;
        Some(sb.invincible && self.players[i].bot.is_none())
    }
    /// the bots' brain is wanted only while the Sandbox's bots play, or the tutorial's bot thinks (sandboxCore.ts and
    /// tutorialCore.ts rustWants): its channel shut else
    pub(crate) fn scenario_brain_off(&self) -> bool {
        self.lsb_of().is_some_and(|sb| sb.mode != "play") || self.scenario.as_ref().and_then(|s| s.tut.as_ref()).is_some_and(|t| !t.on)
    }
    /// the tutorial's bot's keys (Some: the tutorial's): every bot 0 while it stands still, the brain's when it thinks
    pub(crate) fn tut_bot_keys(&self) -> Option<Option<Vec<(u8, u32)>>> {
        let t = self.scenario.as_ref()?.tut.as_ref()?;
        Some((!t.on).then(|| self.players.iter().filter(|p| p.bot.is_some()).map(|p| (p.id, 0)).collect()))
    }
    /// the tutorial's calls (room_act, tutorialCore.ts): the field set up for a step (warm-up, the score 0 to 0, the
    /// flags dropped where they are carried unless `drop` is false; the page sends the state at once), a ball placed
    /// and stopped, a popped ball back next tick, a resting feature back next tick, the bot thinking or not, the last
    /// round's settings, the host's start. None: not the tutorial's call.
    pub fn tut_act(&mut self, v: &Value) -> Option<bool> {
        self.scenario.as_ref()?.tut.as_ref()?;
        let at = |id: &Value, r: &Room| id.as_u64().and_then(|id| r.players.iter().position(|p| p.id as u64 == id));
        Some(match v["a"].as_str()? {
            "tutSetup" => {
                if self.phase != PHASE_WARMUP {
                    self.phase = PHASE_WARMUP;
                    self.phase_ends = 0;
                }
                self.score = [0, 0];
                if v["drop"].as_bool() != Some(false) {
                    for p in self.players.iter_mut() {
                        p.carrying = -1;
                    }
                    self.carrier.clear();
                }
                true
            }
            "tutPlace" => {
                let Some(i) = at(&v["id"], self).filter(|&i| self.players[i].alive && self.players[i].h >= 0) else { return Some(false) };
                let (x, y) = (v["x"].as_f64().unwrap_or(0.0), v["y"].as_f64().unwrap_or(0.0));
                let h = self.players[i].h;
                self.sim.set_transform(h, x, y, 0.0);
                self.sim.set_velocity(h, 0.0, 0.0);
                self.sim.set_angular_velocity(h, 0.0);
                let p = &mut self.players[i];
                (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, 0.0, 0.0);
                true
            }
            "tutSoon" => {
                let Some(i) = at(&v["id"], self) else { return Some(false) };
                let t = self.tick + 1;
                if self.players[i].respawn_at > t {
                    self.players[i].respawn_at = t;
                }
                true
            }
            "featNow" => {
                let Some(f) = v["i"].as_u64().map(|i| i as usize).filter(|&i| i < self.feats.len()) else { return Some(false) };
                if self.feats[f].s == 0 {
                    self.feats[f].u = self.tick + 1;
                }
                true
            }
            "tutBot" => {
                self.scenario.as_mut().and_then(|s| s.tut.as_mut()).unwrap().on = v["on"].as_bool() == Some(true);
                true
            }
            "tutSettings" => {
                let s = &v["settings"];
                let n = |k: &str| s[k].as_u64().map(|x| x as u32);
                if let Some(c) = n("capLimit") {
                    self.settings["capLimit"] = json!(c);
                    self.cap_limit = c;
                }
                if let Some(m) = n("mercy") {
                    self.settings["mercy"] = json!(m);
                    self.mercy = m;
                }
                if let Some(t) = n("timeLimitMin") {
                    self.settings["timeLimitMin"] = json!(t);
                    self.time_limit_min = t;
                    self.time_limit_ticks = t * 3600;
                }
                if let Some(l) = s["botLevel"].as_str() {
                    self.settings["botLevel"] = json!(l);
                    self.custom_bot_level(l);
                }
                true
            }
            "tutStart" => {
                let Some(id) = self.fit_you().map(|k| self.players[k].id) else { return Some(false) };
                self.on_message(id, &json!({ "t": "start" }));
                true
            }
            _ => return None,
        })
    }
    /// after each step (sandboxCore.ts onStep): nobody idles out; a Try new stuff row's spot once your ball is on the field
    pub fn lsb_tick(&mut self) {
        let t = self.tick;
        for p in self.players.iter_mut().filter(|p| p.bot.is_none() && !p.spare) {
            p.ext.last_active = t;
        }
        let Some((x, y, l, until)) = self.lsb().placing else { return };
        if t > until {
            self.lsb().placing = None;
        } else if self.fit_you().is_some_and(|k| self.players[k].alive && self.players[k].h >= 0) {
            self.lsb().placing = None;
            self.lsb_place_at(x, y, l);
        }
    }
    /// room.ts respawnNow(you, at): back on the field now at (x, y) on layer l; a flag you had goes home
    fn lsb_respawn_at(&mut self, i: usize, at: (f64, f64), l: u8) {
        if self.players[i].team == 0 {
            return;
        }
        let fl = self.players[i].carrying;
        if fl >= 0 {
            self.players[i].carrying = -1;
            self.carrier.retain(|c| c.0 != fl);
            self.events.push(Event::Ret { flag: fl, by: None });
        }
        self.players[i].next_spawn = Some(at);
        self.players[i].pw.fl.spot = l;
        self.spawn(i);
    }
    /// SandboxCore.teleport: your ball on the open tile at (x, y), its middle, stopped (keeping a flag and powerups);
    /// popped: back on the field there
    fn lsb_teleport(&mut self, x: f64, y: f64) -> bool {
        let (Some(k), Some(at)) = (self.fit_you(), self.sb_open_tile(x, y)) else { return false };
        if self.players[k].team == 0 {
            return false;
        }
        if !self.players[k].alive || self.players[k].h < 0 {
            self.lsb_respawn_at(k, at, 0);
            return true;
        }
        let h = self.players[k].h;
        self.sim.set_transform(h, at.0, at.1, 0.0);
        self.sim.set_velocity(h, 0.0, 0.0);
        self.players[k].ppx = at.0;
        self.players[k].ppy = at.1;
        true
    }
    /// SandboxCore.placeAt: your ball at (x, y) on layer l, stopped (on the ground and on the field: a teleport)
    fn lsb_place_at(&mut self, x: f64, y: f64, l: u8) -> bool {
        let Some(k) = self.fit_you().filter(|&k| self.players[k].team != 0) else { return false };
        if l == 0 && self.players[k].alive && self.players[k].h >= 0 && self.floor_of(k) == 0 {
            return self.lsb_teleport(x, y);
        }
        self.lsb_respawn_at(k, (x, y), l);
        true
    }
    /// the page's calls (room_act, sandboxCore.ts): the panel's bots (and their level), your team, a powerup now, back
    /// now, a teleport, the rules (the physics set and a Try new stuff row's, as the page has them), your ball on a spot
    /// now or once it's on the field, the map back to the start, "can't pop". None: not the Sandbox's call.
    pub fn lsb_act(&mut self, v: &Value) -> Option<bool> {
        self.lsb_of()?;
        let you = self.fit_you();
        let xy = |k: &str| v[k].as_f64().unwrap_or(f64::NAN);
        Some(match v["a"].as_str()? {
            "sbBots" => {
                let b = &v["bots"];
                self.lsb().bots(b);
                if let Some(l) = b["level"].as_str().filter(|l| !l.is_empty() && Some(*l) != self.settings["botLevel"].as_str()) {
                    self.settings["botLevel"] = json!(l);
                    self.custom_bot_level(l);
                }
                self.balance_bots();
                true
            }
            "sbTeam" => {
                let t = if v["team"].as_u64() == Some(2) { 2 } else { 1 };
                self.lsb().team = t;
                if let Some(k) = you.filter(|&k| self.players[k].team != t) {
                    self.set_team(k, t, true);
                }
                self.balance_bots();
                true
            }
            "give" => {
                let Some(k) = you.filter(|&k| self.players[k].team != 0) else { return Some(false) };
                let Some(kind) = v["kind"].as_str().and_then(|s| POWERUPS.iter().position(|x| *x == s)) else { return Some(false) };
                if !self.players[k].alive {
                    self.respawn_now(k);
                }
                self.give_powerup(k, kind);
                true
            }
            "respawn" => {
                let Some(k) = you else { return Some(false) };
                self.respawn_now(k);
                true
            }
            "teleport" => self.lsb_teleport(xy("x"), xy("y")),
            "rules" => {
                let r = v["rules"].clone();
                self.rules_now(&r);
                true
            }
            "placeAt" => self.lsb_place_at(xy("x"), xy("y"), v["l"].as_u64().unwrap_or(0) as u8),
            "placeSoon" => {
                let at = &v["at"];
                let until = self.tick + 8 * 60;
                self.lsb().placing = at.is_array().then(|| (at[0].as_f64().unwrap_or(f64::NAN), at[1].as_f64().unwrap_or(f64::NAN), at[2].as_u64().unwrap_or(0) as u8, until));
                true
            }
            "reset" => {
                self.free_play();
                true
            }
            "safe" => {
                self.lsb().invincible = v["on"].as_bool() == Some(true);
                true
            }
            _ => return None,
        })
    }

    fn fit(&mut self) -> &mut Fit {
        self.scenario.as_mut().and_then(|s| s.fit.as_mut()).expect("the Fitting room")
    }
    /// you: the first person (room.ts humans()[0])
    fn fit_you(&self) -> Option<usize> {
        self.players.iter().position(|p| p.bot.is_none() && !p.spare)
    }
    /// pickSpawn: a person's own; a practice ball always stands (and comes back) at its spot
    fn fit_spawn(&mut self, i: usize) -> Option<(f64, f64)> {
        if self.players[i].bot.is_none() {
            let keep = self.scenario.take();
            let own = self.pick_spawn(i);
            self.scenario = keep;
            return own;
        }
        let id = self.players[i].id;
        let f = self.fit();
        if let Some(&(_, at)) = f.at.iter().find(|a| a.0 == id) {
            return Some(at);
        }
        let at = f.spots.iter().copied().find(|s| !f.at.iter().any(|a| a.1 == *s)).or(f.spots.first().copied())?;
        f.at.push((id, at));
        Some(at)
    }
    /// balanceBots: you on your team, two practice balls on the other team, named, standing still, dressed
    pub(crate) fn fit_fill(&mut self) {
        let team = self.fit().team;
        if let Some(k) = self.fit_you() {
            if self.players[k].team != 0 && self.players[k].team != team {
                self.set_team(k, team, true);
            }
        }
        let other = if team == 1 { 2 } else { 1 };
        let mut bots: Vec<u8> = self.players.iter().filter(|p| p.bot.is_some()).map(|p| p.id).collect();
        for &id in &bots {
            if let Some(i) = self.idx(id) {
                if self.players[i].team != other {
                    self.set_team(i, other, true);
                }
            }
        }
        for _ in bots.len()..self.fit().spots.len() {
            let name = self.bot_name();
            if let Some(id) = self.add_bot(other, &name) {
                bots.push(id);
            }
        }
        let names = self.fit().names.clone();
        for (k, &id) in bots.iter().enumerate() {
            if let Some(i) = self.idx(id) {
                self.players[i].name = names.get(k).or(names.first()).cloned().unwrap_or_default();
            }
        }
        let ids: Vec<u8> = self.players.iter().map(|p| p.id).collect();
        self.fit().at.retain(|a| ids.contains(&a.0));
        self.fit_dress();
    }
    /// the practice balls in the default looks but your pop, spawn and splat
    fn fit_dress(&mut self) {
        let you = self.fit_you().map(|k| self.looks_of(k));
        let d = Looks::default_set();
        for p in self.players.iter_mut().filter(|p| p.bot.is_some()) {
            let mut l = d.clone();
            if let Some(y) = &you {
                (l.pop, l.spawn, l.splat) = (y.pop.clone(), y.spawn.clone(), y.splat.clone());
            }
            l.put(&mut p.ext);
        }
    }
    fn looks_of(&self, i: usize) -> Looks {
        Looks::of(&self.players[i].ext)
    }
    pub fn fit_tick(&mut self) -> bool {
        let t = self.tick;
        for p in self.players.iter_mut().filter(|p| p.bot.is_none()) {
            p.ext.last_active = t;
        }
        let mut changed = false;
        if let Some(k) = self.fit_you() {
            let id = self.players[k].id;
            if self.fit().dirty || self.fit().base.as_ref().map(|b| b.0) != Some(id) {
                self.fit_apply(k);
                changed = true;
            }
        }
        self.fit_bumps();
        changed
    }
    fn fit_apply(&mut self, k: usize) {
        let id = self.players[k].id;
        if self.fit().base.as_ref().map(|b| b.0) != Some(id) {
            let b = self.looks_of(k);
            self.fit().base = Some((id, b));
        }
        let (b, l) = (self.fit().base.clone().unwrap().1, self.fit().look.clone());
        let mut c = b.clone();
        let s = |k: &str| l[k].as_str().filter(|v| !v.is_empty()).map(String::from);
        for (key, slot) in [("skin", &mut c.skin), ("trail", &mut c.trail), ("celeb", &mut c.celeb), ("pop", &mut c.pop), ("spawn", &mut c.spawn), ("splat", &mut c.splat), ("mark", &mut c.mark), ("horn", &mut c.horn)] {
            if let Some(v) = s(key) {
                *slot = v;
            }
        }
        if let Some(v) = s("pet") {
            c.pet = (v != "none").then_some(v);
        }
        for (key, slot) in [("color", &mut c.color), ("title", &mut c.title)] {
            if let Some(v) = s(key) {
                *slot = Some(json!(v));
            }
        }
        if let Some(em) = l["emotes"].as_array().filter(|a| !a.is_empty()) {
            let want: Vec<String> = em.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect();
            let rest = b.emotes.iter().filter(|e| !want.contains(e)).cloned();
            c.emotes = want.iter().cloned().chain(rest).take(super::msgs::EMOTE_SLOTS).collect();
        }
        c.flair = if l["flair"].is_null() { b.flair.clone() } else { l["flair"].clone() };
        c.put(&mut self.players[k].ext);
        self.fit().dirty = false;
        self.fit_dress();
        // (a ground tag tried on: sprayed where you are at once, the room's wait aside)
        let mark = s("mark");
        if mark.is_some() && mark != self.fit().sprayed && self.players[k].alive {
            self.fit().sprayed = mark;
            self.players[k].ext.spray_at = -1_000_000_000;
            self.spray(k);
        }
    }
    /// rolling into a practice ball pops it (not in its first moments back)
    fn fit_bumps(&mut self) {
        let Some(y) = self.fit_you() else { return };
        if !self.players[y].alive || self.players[y].h < 0 {
            return;
        }
        let (bump, grace) = (self.fit().bump, self.fit().grace);
        let a = self.sim.body(self.players[y].h);
        let (ax, ay) = (a.px, a.py);
        for i in 0..self.players.len() {
            let p = &self.players[i];
            if p.bot.is_none() || !p.alive || p.h < 0 || self.tick < p.respawn_at + grace {
                continue;
            }
            let b = self.sim.body(p.h);
            if js_hypot(ax - b.px, ay - b.py) < bump {
                self.pop(i, Some(y), "tag", None);
            }
        }
    }
    /// the page's calls (room_act): what you try on (after the next step), your team, pop now, back now, a capture
    /// where you are, your horn, an emote, score and flags back. False: nothing done.
    pub fn fit_act(&mut self, v: &Value) -> bool {
        if self.scenario.as_ref().map_or(true, |s| s.fit.is_none()) {
            return false;
        }
        let you = self.fit_you().filter(|&k| self.players[k].team != 0);
        match v["a"].as_str() {
            Some("look") => {
                let f = self.fit();
                f.look = if v["look"].is_object() { v["look"].clone() } else { json!({}) };
                f.dirty = true;
            }
            Some("fitTeam") => {
                self.fit().team = if v["team"].as_u64() == Some(2) { 2 } else { 1 };
                self.fit_fill();
            }
            Some("pop") => {
                let Some(k) = you else { return false };
                if self.players[k].alive {
                    self.pop(k, None, "spike", None);
                } else {
                    self.respawn_now(k);
                }
            }
            Some("respawn") => {
                let Some(k) = you else { return false };
                self.respawn_now(k);
            }
            Some("celebrate") => {
                let Some(k) = you else { return false };
                if !self.players[k].alive {
                    self.respawn_now(k);
                }
                if self.players[k].carrying < 0 {
                    let other = if self.players[k].team == 1 { 2 } else { 1 };
                    let Some(fi) = self.feats.iter().position(|f| f.kind == FeatKind::Flag && f.team == other) else { return false };
                    let id = self.players[k].id;
                    if self.carrier.iter().any(|c| c.0 == fi as i32 && c.1 != id) {
                        return false;
                    }
                    self.players[k].carrying = fi as i32;
                    self.carrier.push((fi as i32, id));
                }
                self.capture(k);
            }
            Some("honk") => {
                let Some(k) = you else { return false };
                let (id, horn) = (self.players[k].id, self.players[k].ext.horn.clone());
                if horn == "off" {
                    return false;
                }
                self.events.push(Event::Horn { id, horn });
            }
            Some("emote") => {
                let Some(k) = you else { return false };
                let Some(e) = v["e"].as_str().filter(|e| !e.is_empty()) else { return false };
                let id = self.players[k].id;
                self.events.push(Event::Emote { id, e: e.to_string() });
            }
            Some("reset") => self.free_play(),
            _ => return false,
        }
        true
    }
}

impl Looks {
    /// DEFAULT_COSMETICS as a ball's looks (PlayerExt's own defaults)
    fn default_set() -> Looks {
        let e = super::msgs::PlayerExt::default();
        Looks { flair: Value::Null, ..Looks::of(&e) }
    }
    fn of(e: &super::msgs::PlayerExt) -> Looks {
        let x = |k: &str| e.extra.iter().find(|(n, _)| n == k).map(|(_, v)| v.clone());
        Looks { skin: e.skin.clone(), trail: e.trail.clone(), celeb: e.celeb.clone(), pop: e.pop.clone(), spawn: e.spawn.clone(), splat: e.splat.clone(), mark: e.mark.clone(), pet: e.pet.clone(), horn: e.horn.clone(), color: x("color"), title: x("title"), emotes: e.emotes.clone(), flair: e.flair.clone() }
    }
    fn put(&self, e: &mut super::msgs::PlayerExt) {
        (e.skin, e.trail, e.celeb, e.pop, e.spawn, e.splat, e.mark, e.pet, e.horn) = (self.skin.clone(), self.trail.clone(), self.celeb.clone(), self.pop.clone(), self.spawn.clone(), self.splat.clone(), self.mark.clone(), self.pet.clone(), self.horn.clone());
        e.extra.retain(|(k, _)| k != "color" && k != "title");
        for (k, v) in [("color", &self.color), ("title", &self.title)] {
            if let Some(v) = v {
                e.extra.push((k.to_string(), v.clone()));
            }
        }
        e.emotes = self.emotes.clone();
        e.flair = self.flair.clone();
    }
}
