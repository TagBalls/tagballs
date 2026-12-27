//! Infection (server/modes/infection.ts with shared/modes.ts INFECT): a map whose mode is 'infect' gets these rules when
//! it loads (Room::build). At the countdown one random player is the zombie (the room's Math.random: a person 70% of
//! the time when there are people), everyone else a survivor; zombies are red and survivors blue, a ball that changes
//! side respawns on its new side's spawn. A zombie's touch turns a survivor (not within 1.5 s of the zombie turning; a
//! touch pops nobody), the score is zombies and survivors left, every 15 ticks: nobody left to turn ends it for the
//! zombies, no zombie left makes a random survivor one. At the clock, survivors left win (each a capture). Someone
//! joining a team mid-game is a zombie. The lobby (the next reset) puts everyone back on the team they picked. The
//! private rule infectSlow: zombies at 0.85 of the top speed. The state's `mode` and the end result's `mode` are the
//! TypeScript's.
//! The private rule infectHold (infect-hold, MODES-PACK §2): hold to turn. Balls pass through each other (the mode's
//! collision default, ballrules.rs mode_collide), a touch turns nobody, and a zombie must stay on a survivor (centres
//! within 1.1 radii, the pair meeting: heights and floors) for the hold (0.5, 1 or 2 s) to turn them. Counted every 3
//! ticks while play counts: 3 ticks on, 6 off when apart; not for a survivor within 2 s of a spawn, nor by a zombie
//! within 1.5 s of turning. ceil(n / 6) zombies start. The state says `hold` (its ticks) so the page draws the ring.
//! No bots: Node's room thinks for an Infection game's bots itself (the mode's botTarget; the brain plays flag maps
//! only), so tb-rooms' Infection games are people only (people_only).
//! This is also the room's mode framework (server/modes/types.ts ModeHooks as Room methods: mode_team, mode_respawn,
//! mode_event; the hook sites in room.rs call the mode's rules by name).
use super::*;
use serde_json::json;

/// INFECT.zombie, INFECT.human
const ZOMBIE: u8 = 1;
const HUMAN: u8 = 2;
/// INFECT.freshTicks: Math.round(1.5 * TICK_RATE)
const FRESH_TICKS: i64 = 90;
/// INFECT.slowScale
const SLOW_SCALE: f64 = 0.85;
/// infectHold's picks in ticks: Off, 0.5 s, 1 s, 2 s
const HOLD_TICKS: [u32; 4] = [0, 30, 60, 120];
/// hold to turn: counted every this many ticks; a pair apart loses twice that
const HOLD_EVERY: u32 = 3;
/// hold to turn: a survivor this soon after a spawn isn't counted (2 s)
const HOLD_GRACE: i64 = 120;
/// hold to turn: centres within this many ball radii
const HOLD_NEAR: f64 = 1.1;

/// the mode's own state
#[derive(Clone, Debug, Default)]
pub struct Infect {
    /// InfectState: patient zero, and the tick each zombie turned (by id)
    first: u8,
    at: Vec<(u8, u32)>,
    /// who turned, in order (for the end screen)
    order: Vec<u8>,
    /// everyone's team before the game shuffled them, put back in the lobby (in the Map's insertion order)
    orig: Vec<(u8, u8)>,
    /// the game is set up (from the countdown to the end)
    on: bool,
    /// the private rule infectSlow
    slow: bool,
    /// the private rule infectHold in ticks (0: off, a touch turns)
    hold_len: u32,
    /// hold to turn: each survivor and zombie pair's ticks so far (survivor id, zombie id, ticks)
    hold: Vec<(u8, u8, u32)>,
    /// hold to turn: the tick each ball last spawned (by id), for the spawn grace
    spawned: Vec<(u8, u32)>,
}

impl Infect {
    /// hold to turn's length in ticks (0: off) and each pair's ticks so far (survivor, zombie, ticks): the scenario's
    /// read (room-wasm/src/test_room_modes/infect.rs)
    pub fn hold_now(&self) -> (u32, &[(u8, u8, u32)]) {
        (self.hold_len, &self.hold)
    }
    /// the slow rule now (infection.ts reads it live): a host's change (moderules.rs); `base` as create's
    pub(crate) fn live_rules(&mut self, map: &Value, base: &Value) {
        if let Some(m) = create(map, base) {
            self.slow = m.slow;
            self.hold_len = m.hold_len;
            if m.hold_len == 0 {
                self.hold.clear();
            }
        }
    }
}

/// a map's Infection rules, when its mode is 'infect' (the slow rule: a private game's)
pub(crate) fn create(map: &Value, base: &Value) -> Option<Infect> {
    if map["mode"].as_str() != Some("infect") {
        return None;
    }
    let private = base["isPrivate"].as_bool().unwrap_or(true);
    let slow = private && base["settings"]["rules"]["infectSlow"].as_f64().map_or(false, |v| v != 0.0);
    let hold_len = if private { hold_ticks(&base["settings"]["rules"]) } else { 0 };
    Some(Infect { slow, hold_len, ..Default::default() })
}
/// infectHold's ticks from a game's rules (0: off)
fn hold_ticks(rules: &Value) -> u32 {
    let v = rules["infectHold"].as_f64().unwrap_or(0.0);
    if v >= 1.0 && v <= 3.0 { HOLD_TICKS[v as usize] } else { 0 }
}
/// hold to turn: how many zombies start among n players, ceil(n / 6)
fn hold_zombies(n: usize) -> usize {
    n.div_ceil(6).max(1)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// ModeHooks.team: moved to another team quietly (no bench, no switch rules, its ball and stats kept)
    pub(crate) fn mode_team(&mut self, i: usize, team: u8) {
        // (portal-route Team and Player: a tag moves a live ball without resetting it, so it keeps routing by the team it
        // was placed with until its next respawn: portalroute.rs routing_team, "a routed exit changes only when the ball is
        // reset")
        if self.players[i].alive && self.players[i].h >= 0 && self.players[i].ext.rpin.is_none() && self.players[i].team != team && self.route_has_pick() {
            self.players[i].ext.rpin = Some(self.players[i].team);
        }
        self.players[i].team = team;
    }
    /// ModeHooks.respawn with no spot and no wait: back on the field now at a spawn of its team, still, no powerups
    pub(crate) fn mode_respawn(&mut self, i: usize) {
        self.mode_respawn_at(i, None);
    }
    /// ModeHooks.respawn(p, at) with no wait: the same, at `at` when given (Heavyweights' spots, hw.rs)
    pub(crate) fn mode_respawn_at(&mut self, i: usize, at: Option<(f64, f64)>) {
        if self.players[i].alive {
            self.players[i].alive = false;
            let h = self.players[i].h;
            if h >= 0 {
                self.sim.set_active(h, false);
            }
        }
        self.players[i].respawn_at = 0;
        self.players[i].next_spawn = at;
        // (clearPowerups)
        let t = self.tick;
        for k in 0..POWERUPS.len() {
            if self.players[i].pu[k] > t {
                self.events.push(Event::PuEnd { id: self.players[i].id, kind: k });
            }
        }
        self.players[i].pu = [0; 29];
        self.players[i].pu_at = [0; 29];
        self.spawn(i);
    }
    fn infect_on(&self) -> bool {
        self.infect.as_ref().map_or(false, |m| m.on)
    }
    fn infect_counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// playing(): everyone on a team, in the players' order, not a spare (a map ball, spares.rs: rust-gaps-3)
    fn infect_playing(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&k| self.players[k].team != 0 && !self.players[k].spare).collect()
    }
    /// infect_state written straight as text under "mode" (statemsg.rs state_write); false: none
    pub(crate) fn infect_state_w(&self, s: &mut super::statemsg::Obj) -> bool {
        use super::statemsg::JsonWrite;
        let Some(m) = self.infect.as_ref().filter(|m| m.on) else { return false };
        s.obj("mode", |v| {
            v.set("k", "infect");
            v.set("first", &m.first);
            super::statemsg::num_keys(v.key("at"), m.at.iter().map(|(id, t)| (*id as u64, t)), |o, t| t.json_write(o));
            if m.slow {
                v.set("slow", &true);
            }
            if m.hold_len > 0 {
                v.set("hold", &m.hold_len);
            }
        });
        true
    }
    /// state(): the state's `mode` (none before the countdown and after the lobby)
    pub(crate) fn infect_state(&self) -> Option<Value> {
        let m = self.infect.as_ref()?;
        if !m.on {
            return None;
        }
        let mut at = serde_json::Map::new();
        for (id, t) in &m.at {
            at.insert(id.to_string(), json!(t));
        }
        let mut v = json!({ "k": "infect", "first": m.first, "at": at });
        if m.slow {
            v["slow"] = json!(true);
        }
        if m.hold_len > 0 {
            v["hold"] = json!(m.hold_len);
        }
        Some(v)
    }
    /// reset(): the lobby (or a fresh game): everyone back on the team they picked
    pub(crate) fn infect_reset(&mut self) {
        let Some(m) = self.infect.as_mut() else { return };
        let orig = std::mem::take(&mut m.orig);
        for (id, team) in orig {
            if let Some(i) = self.idx(id) {
                if self.players[i].team != 0 && self.players[i].team != team {
                    self.mode_team(i, team);
                    // (free play, a sandbox: where they are)
                    if !self.free_playing {
                        self.mode_respawn(i);
                    }
                }
            }
        }
        let (slow, hold_len) = { let m = self.infect.as_ref().unwrap(); (m.slow, m.hold_len) };
        let spawned = std::mem::take(&mut self.infect.as_mut().unwrap().spawned);
        self.infect = Some(Infect { slow, hold_len, spawned, ..Default::default() });
    }
    /// countdown(): one random zombie, everyone else a survivor, each on their side's spawn
    pub(crate) fn infect_countdown(&mut self) {
        if self.infect.is_none() {
            return;
        }
        let all = self.infect_playing();
        self.infect.as_mut().unwrap().on = true;
        if all.is_empty() {
            return;
        }
        let orig: Vec<(u8, u8)> = all.iter().map(|&k| (self.players[k].id, self.players[k].team)).collect();
        for (id, team) in orig {
            let m = self.infect.as_mut().unwrap();
            match m.orig.iter_mut().find(|o| o.0 == id) {
                Some(o) => o.1 = team,
                None => m.orig.push((id, team)),
            }
        }
        // (a person rather than a bot when there's a choice)
        let people: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].bot.is_none()).collect();
        // (free play, a sandbox: a bot starts as the zombie, so you stay where you are and try it from there)
        let bots: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].bot.is_some()).collect();
        let pool = if self.free_playing && !bots.is_empty() { bots } else if !people.is_empty() && self.random() < 0.7 { people } else { all.clone() };
        let zero = pool[(self.random() * pool.len() as f64).floor() as usize];
        let zid = self.players[zero].id;
        // (hold to turn: ceil(n / 6) zombies, the rest drawn from everyone left; a classic game draws exactly as before)
        let mut zeros = vec![zero];
        if self.infect.as_ref().unwrap().hold_len > 0 {
            let want = hold_zombies(all.len()).min(all.len());
            let mut rest: Vec<usize> = all.iter().copied().filter(|&k| k != zero).collect();
            while zeros.len() < want && !rest.is_empty() {
                let j = (self.random() * rest.len() as f64).floor() as usize;
                zeros.push(rest.remove(j));
            }
        }
        for &k in &all {
            let want = if zeros.contains(&k) { ZOMBIE } else { HUMAN };
            if self.players[k].team != want {
                self.mode_team(k, want);
                // (only a ball that changed sides moves: in free play, where they are)
                if !self.free_playing {
                    self.mode_respawn(k);
                }
            }
        }
        let t = self.tick;
        {
            let m = self.infect.as_mut().unwrap();
            m.first = zid;
            m.at = vec![(zid, t)];
            m.order = vec![zid];
            m.hold.clear();
        }
        for &k in &zeros[1..] {
            let (id, m) = (self.players[k].id, self.infect.as_mut().unwrap());
            m.at.push((id, t));
            m.order.push(id);
        }
        self.infect_count();
        let name = self.players[zero].name.clone();
        if zeros.len() > 1 {
            self.system(&format!("{name} and {} more are zombies. Run!", zeros.len() - 1), None);
        } else {
            self.system(&format!("{name} is the zombie. Run!"), None);
        }
    }
    /// start(): play begins
    pub(crate) fn infect_start(&mut self) {
        if self.infect.is_some() {
            self.infect_count();
        }
    }
    /// count(): the score is the zombies and the survivors left
    fn infect_count(&mut self) {
        let all = self.infect_playing();
        let z = all.iter().filter(|&&k| self.players[k].team == ZOMBIE).count();
        self.score = [z as u32, (all.len() - z) as u32];
    }
    /// speedScale(): a zombie's top speed with the slow rule
    pub(crate) fn infect_speed_scale(&self, i: usize) -> Option<f64> {
        // (a predictor's: the page's mode's share, any mode: predict_modes.rs)
        if let Some(s) = self.pred_mode_scale(i) {
            return s;
        }
        let m = self.infect.as_ref()?;
        (self.players[i].team == ZOMBIE && m.slow).then_some(SLOW_SCALE)
    }
    /// spawn(): hold to turn keeps when each ball came in (the spawn grace)
    pub(crate) fn infect_spawned(&mut self, i: usize) {
        let (id, t) = (self.players[i].id, self.tick);
        let Some(m) = self.infect.as_mut().filter(|m| m.hold_len > 0) else { return };
        match m.spawned.iter_mut().find(|x| x.0 == id) {
            Some(x) => x.1 = t,
            None => m.spawned.push((id, t)),
        }
    }
    /// hold to turn, every HOLD_EVERY ticks while play counts: each zombie on a survivor gains, each pair apart loses
    /// twice as fast; a pair at the hold turns the survivor
    fn infect_hold_step(&mut self) {
        let Some(m) = self.infect.as_ref() else { return };
        let len = m.hold_len;
        if len == 0 || !m.on || !self.infect_counting() || self.tick % HOLD_EVERY != 0 {
            return;
        }
        let t = self.tick as i64;
        let live = |r: &Room, k: usize| r.players[k].alive && r.players[k].h >= 0;
        let all = self.infect_playing();
        let mut hold = std::mem::take(&mut self.infect.as_mut().unwrap().hold);
        // (pairs whose sides changed or who left are gone)
        hold.retain(|&(h, z, _)| self.idx(h).map_or(false, |k| self.players[k].team == HUMAN) && self.idx(z).map_or(false, |k| self.players[k].team == ZOMBIE));
        let mut met: Vec<(u8, u8)> = vec![];
        for &h in &all {
            if self.players[h].team != HUMAN || !live(self, h) {
                continue;
            }
            let hid = self.players[h].id;
            let born = self.infect.as_ref().unwrap().spawned.iter().find(|x| x.0 == hid).map_or(-1_000_000_000, |x| x.1 as i64);
            if t - born < HOLD_GRACE {
                continue;
            }
            for &z in &all {
                if self.players[z].team != ZOMBIE || !live(self, z) {
                    continue;
                }
                let zid = self.players[z].id;
                let at = self.infect.as_ref().unwrap().at.iter().find(|x| x.0 == zid).map_or(-1_000_000_000, |x| x.1 as i64);
                if t - at < FRESH_TICKS {
                    continue;
                }
                let (a, b) = (self.sim.body(self.players[h].h), self.sim.body(self.players[z].h));
                let near = HOLD_NEAR * self.radius_of(h).max(self.radius_of(z));
                let (dx, dy) = (a.px - b.px, a.py - b.py);
                if dx * dx + dy * dy <= near * near && self.balls_meet(h, z) {
                    met.push((hid, zid));
                }
            }
        }
        let gain = HOLD_EVERY;
        for e in hold.iter_mut() {
            if !met.contains(&(e.0, e.1)) {
                e.2 = e.2.saturating_sub(2 * gain);
            }
        }
        let mut turn: Vec<(u8, u8)> = vec![];
        for &(hid, zid) in &met {
            let n = match hold.iter_mut().find(|e| e.0 == hid && e.1 == zid) {
                Some(e) => {
                    e.2 += gain;
                    e.2
                }
                None => {
                    hold.push((hid, zid, gain));
                    gain
                }
            };
            if n >= len && !turn.iter().any(|x| x.0 == hid) {
                turn.push((hid, zid));
            }
        }
        hold.retain(|e| e.2 > 0 && !turn.iter().any(|x| x.0 == e.0));
        self.infect.as_mut().unwrap().hold = hold;
        for (hid, zid) in turn {
            if let (Some(h), Some(z)) = (self.idx(hid), self.idx(zid)) {
                self.infect_turn(h, Some(z));
            }
        }
    }
    /// afterStep(): every 15 ticks, everyone turned ends it; no zombie left, a new one (and hold to turn's count)
    pub(crate) fn infect_after_step(&mut self) {
        self.infect_hold_step();
        if !self.infect_on() || !self.infect_counting() || self.tick % 15 != 0 {
            return;
        }
        let all = self.infect_playing();
        if all.len() < 2 {
            return;
        }
        let humans: Vec<usize> = all.iter().copied().filter(|&k| self.players[k].team == HUMAN).collect();
        let zombies = all.iter().filter(|&&k| self.players[k].team == ZOMBIE).count();
        if humans.is_empty() {
            self.system("Everyone turned. Zombies win.", None);
            self.mode_end();
            return;
        }
        if zombies == 0 {
            let k = humans[(self.random() * humans.len() as f64).floor() as usize];
            self.infect_turn(k, None);
        }
    }
    /// ModeHooks.end: the game over now (no free play here)
    fn mode_end(&mut self) {
        // (free play, a sandbox: nothing ends, the mode starts over)
        if self.free_playing {
            return self.free_play();
        }
        if self.infect_counting() {
            self.end_game();
        }
    }
    /// touch(): a zombie touching a survivor turns them (unless the zombie only just turned); no pops either way.
    /// Always handled: the room's tag rules never apply.
    pub(crate) fn infect_touch(&mut self, a: usize, b: usize) {
        if !self.infect_on() || !self.infect_counting() {
            return;
        }
        // (hold to turn: a touch turns nobody, infect_hold_step does)
        if self.infect.as_ref().unwrap().hold_len > 0 {
            return;
        }
        let (z, h) = if self.players[a].team == ZOMBIE { (a, b) } else if self.players[b].team == ZOMBIE { (b, a) } else { return };
        if self.players[h].team != HUMAN {
            return;
        }
        let zid = self.players[z].id;
        let at = self.infect.as_ref().unwrap().at.iter().find(|x| x.0 == zid).map_or(-1_000_000_000, |x| x.1 as i64);
        if (self.tick as i64) - at < FRESH_TICKS {
            return;
        }
        self.infect_turn(h, Some(z));
    }
    /// Stomp (stomp.rs): a zombie landing on a survivor turns them, as a touch would (not a pop); true when it did
    pub(crate) fn infect_stomp(&mut self, top: usize, bot: usize) -> bool {
        if !self.infect_on() || !self.infect_counting() || self.players[top].team != ZOMBIE || self.players[bot].team != HUMAN {
            return false;
        }
        let zid = self.players[top].id;
        let at = self.infect.as_ref().unwrap().at.iter().find(|x| x.0 == zid).map_or(-1_000_000_000, |x| x.1 as i64);
        if (self.tick as i64) - at < FRESH_TICKS {
            return false;
        }
        self.infect_turn(bot, Some(top));
        true
    }
    fn infect_turn(&mut self, h: usize, by: Option<usize>) {
        self.mode_team(h, ZOMBIE);
        let (hid, t) = (self.players[h].id, self.tick);
        {
            let m = self.infect.as_mut().unwrap();
            match m.at.iter_mut().find(|x| x.0 == hid) {
                Some(x) => x.1 = t,
                None => m.at.push((hid, t)),
            }
            m.order.push(hid);
        }
        let counting = self.infect_counting();
        if let Some(z) = by.filter(|_| counting) {
            self.players[z].ext.stats.tags += 1;
        }
        if counting {
            self.players[h].ext.stats.pops += 1;
        }
        self.events.push(Event::Mode { what: "turn", id: hid, by: by.map(|z| self.players[z].id), n: None });
        self.infect_count();
    }
    /// joined(): someone coming onto a team while the game is on is a zombie
    pub(crate) fn infect_joined(&mut self, id: u8) {
        if !self.infect_on() || self.phase == PHASE_WARMUP || self.phase == PHASE_ENDED {
            return;
        }
        let Some(i) = self.idx(id) else { return };
        let team = self.players[i].team;
        {
            let m = self.infect.as_mut().unwrap();
            if !m.orig.iter().any(|o| o.0 == id) {
                m.orig.push((id, team));
            }
        }
        // (free play, a sandbox: a newcomer is a survivor while there's a zombie, so the game keeps going)
        let zombie = self.infect_playing().into_iter().any(|k| k != i && self.players[k].team == ZOMBIE);
        let want = if self.free_playing && zombie { HUMAN } else { ZOMBIE };
        if team != want {
            self.mode_team(i, want);
        }
        if team != want && want == ZOMBIE {
            let t = self.tick;
            let m = self.infect.as_mut().unwrap();
            match m.at.iter_mut().find(|x| x.0 == id) {
                Some(x) => x.1 = t,
                None => m.at.push((id, t)),
            }
        }
        self.infect_count();
    }
    /// left(): the score again
    pub(crate) fn infect_left(&mut self) {
        if self.infect_on() {
            self.infect_count();
        }
    }
    /// timeUp(): anyone left standing wins it for the survivors (handled: true)
    pub(crate) fn infect_time_up(&mut self) -> bool {
        if self.infect.is_none() {
            return false;
        }
        let humans: Vec<usize> = self.infect_playing().into_iter().filter(|&k| self.players[k].team == HUMAN).collect();
        if !humans.is_empty() {
            let text = if humans.len() == 1 { format!("Time. {} survived.", self.players[humans[0]].name) } else { format!("Time. {} survived.", humans.len()) };
            self.system(&text, None);
            if self.infect_counting() {
                for &k in &humans {
                    self.players[k].ext.stats.captures += 1;
                }
            }
        }
        self.mode_end();
        true
    }
    /// winner(): survivors while any are left, else the zombies (nobody playing: nobody)
    pub(crate) fn infect_winner(&self) -> Option<u8> {
        self.infect.as_ref()?;
        let all = self.infect_playing();
        Some(if all.is_empty() { 0 } else if all.iter().any(|&k| self.players[k].team == HUMAN) { HUMAN } else { ZOMBIE })
    }
    /// result(): the end screen's `mode`
    pub(crate) fn infect_result(&self) -> Option<Value> {
        let m = self.infect.as_ref()?;
        let left: Vec<u8> = self.infect_playing().into_iter().filter(|&k| self.players[k].team == HUMAN).map(|k| self.players[k].id).collect();
        Some(json!({ "k": "infect", "first": m.first, "left": left, "order": m.order }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// an open Infection map, `n` players, these rules; stepped to play
    fn game(n: usize, rules: Value) -> (Room, Vec<u8>) {
        let wall = "#".repeat(24);
        let open = format!("#{}#", ".".repeat(22));
        let spawns = format!("#rr{}bb#", ".".repeat(18));
        let mut tiles = vec![wall.clone()];
        for y in 0..12 {
            tiles.push(if y == 5 || y == 6 { spawns.clone() } else { open.clone() });
        }
        tiles.push(wall);
        let map = json!({ "id": "test-infect", "name": "Infection test", "mode": "infect", "game": { "bots": false }, "tiles": tiles });
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["settings"]["rules"] = rules;
        base["settings"]["bots"] = json!(false);
        let mut room = Room::from_map(&map, &base, &[1]).expect("map engine");
        room.is_private = true;
        for k in 1..n {
            room.add_player(&format!("P{k}"), None, Some(1 + (k % 2) as u8)).unwrap();
        }
        let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
        assert_eq!(ids.len(), n);
        room.next.host_id = ids[0];
        room.start_countdown();
        let mut guard = 0;
        while room.phase != PHASE_PLAYING && guard < 2000 {
            room.step();
            guard += 1;
        }
        assert_eq!(room.phase, PHASE_PLAYING);
        (room, ids)
    }
    fn team_of(room: &Room, team: u8) -> Vec<u8> {
        room.players.iter().filter(|p| p.team == team).map(|p| p.id).collect()
    }
    fn pos(room: &Room, id: u8) -> (f64, f64) {
        let b = room.sim.body(room.players[room.idx(id).unwrap()].h);
        (b.px, b.py)
    }
    fn put(room: &mut Room, id: u8, at: (f64, f64)) {
        let h = room.players[room.idx(id).unwrap()].h;
        room.sim.set_transform(h, at.0, at.1, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
    }
    /// step `n` ticks with zombie `z` held on `at` and survivor `h` on `hat`; the tick the survivor turned, if it did
    fn run(room: &mut Room, h: u8, z: u8, hat: (f64, f64), at: (f64, f64), n: u32) -> Option<u32> {
        for k in 0..n {
            put(room, h, hat);
            put(room, z, at);
            room.step();
            if room.players[room.idx(h).unwrap()].team == ZOMBIE {
                return Some(k + 1);
            }
        }
        None
    }
    fn held(room: &Room, h: u8, z: u8) -> u32 {
        room.infect.as_ref().unwrap().hold.iter().find(|e| e.0 == h && e.1 == z).map_or(0, |e| e.2)
    }

    #[test]
    fn picks_and_starters() {
        assert_eq!((hold_ticks(&json!({})), hold_ticks(&json!({ "infectHold": 1 })), hold_ticks(&json!({ "infectHold": 2 })), hold_ticks(&json!({ "infectHold": 3 })), hold_ticks(&json!({ "infectHold": 9 }))), (0, 30, 60, 120, 0));
        assert_eq!([2, 6, 7, 12, 13, 16].map(hold_zombies), [1, 1, 2, 2, 3, 3]);
        // (a public game never takes the rule)
        let m = create(&json!({ "mode": "infect" }), &json!({ "isPrivate": false, "settings": { "rules": { "infectHold": 2 } } })).unwrap();
        assert_eq!(m.hold_len, 0);
    }

    /// ceil(n / 6) zombies with the rule on; one without it
    #[test]
    fn starting_zombies() {
        for (n, want) in [(2, 1), (6, 1), (7, 2), (13, 3)] {
            let (room, _) = game(n, json!({ "infectHold": 2 }));
            assert_eq!(team_of(&room, ZOMBIE).len(), want, "{n} players");
            assert_eq!(room.infect.as_ref().unwrap().at.len(), want);
            assert_eq!(room.infect_state().unwrap()["hold"], json!(60));
        }
        let (room, _) = game(13, json!({}));
        assert_eq!(team_of(&room, ZOMBIE).len(), 1);
        assert!(room.infect_state().unwrap().get("hold").is_none());
    }

    /// a zombie staying on a survivor turns them at the hold, not before; the turn is by that zombie; balls pass
    #[test]
    fn hold_fills_and_turns() {
        let (mut room, _) = game(2, json!({ "infectHold": 2 }));
        assert_eq!(room.collide_mode(), super::super::ballrules::Collide::Off);
        let (z, h) = (team_of(&room, ZOMBIE)[0], team_of(&room, HUMAN)[0]);
        let (hat, zat) = (pos(&room, h), pos(&room, z));
        // (past the fresh zombie's 1.5 s)
        run(&mut room, h, z, hat, zat, 100);
        room.events.clear();
        let r = room.radius_of(room.idx(h).unwrap());
        let at = run(&mut room, h, z, hat, (hat.0 + 0.2 * r, hat.1), 200).expect("turned by holding");
        assert!((57..=63).contains(&at), "turned after {at} ticks (1 s)");
        assert!(room.events.iter().any(|e| matches!(e, Event::Mode { what: "turn", id, by: Some(b), .. } if *id == h && *b == z)));
        assert!(room.infect.as_ref().unwrap().hold.is_empty());
    }

    /// getting away drains the ring twice as fast as it filled
    #[test]
    fn hold_drains() {
        let (mut room, _) = game(2, json!({ "infectHold": 3 }));
        let (z, h) = (team_of(&room, ZOMBIE)[0], team_of(&room, HUMAN)[0]);
        let (hat, zat) = (pos(&room, h), pos(&room, z));
        run(&mut room, h, z, hat, zat, 100);
        assert_eq!(run(&mut room, h, z, hat, hat, 60), None);
        let full = held(&room, h, z);
        assert!((57..=60).contains(&full), "{full}");
        assert_eq!(run(&mut room, h, z, hat, zat, 15), None);
        assert_eq!(held(&room, h, z), full - 30);
        assert_eq!(run(&mut room, h, z, hat, zat, 30), None);
        assert_eq!(held(&room, h, z), 0);
        assert!(room.infect.as_ref().unwrap().hold.is_empty());
        // (just outside 1.1 radii: no count)
        let r = room.radius_of(room.idx(h).unwrap());
        assert_eq!(run(&mut room, h, z, hat, (hat.0 + 1.2 * r, hat.1), 30), None);
        assert_eq!(held(&room, h, z), 0);
    }

    /// no hold counted for a survivor in the 2 s after a spawn
    #[test]
    fn spawn_grace() {
        let (mut room, _) = game(2, json!({ "infectHold": 2 }));
        let (z, h) = (team_of(&room, ZOMBIE)[0], team_of(&room, HUMAN)[0]);
        let (hp, zp) = (pos(&room, h), pos(&room, z));
        run(&mut room, h, z, hp, zp, 100);
        let i = room.idx(h).unwrap();
        room.mode_respawn(i);
        let hat = pos(&room, h);
        assert_eq!(run(&mut room, h, z, hat, hat, 114), None);
        assert_eq!(held(&room, h, z), 0, "nothing in the grace");
        let at = run(&mut room, h, z, hat, hat, 200).expect("turned once the grace ran out");
        assert!((60..=70).contains(&at), "{at}");
    }

    /// with the rule on a touch turns nobody; the control without it turns at once
    #[test]
    fn touch_ignored() {
        let (mut room, _) = game(2, json!({ "infectHold": 2 }));
        let (z, h) = (team_of(&room, ZOMBIE)[0], team_of(&room, HUMAN)[0]);
        let (hp, zp) = (pos(&room, h), pos(&room, z));
        run(&mut room, h, z, hp, zp, 100);
        let (zi, hi) = (room.idx(z).unwrap(), room.idx(h).unwrap());
        room.infect_touch(zi, hi);
        assert_eq!(room.players[hi].team, HUMAN);
        let (mut room, _) = game(2, json!({}));
        assert_eq!(room.collide_mode(), super::super::ballrules::Collide::On);
        let (z, h) = (team_of(&room, ZOMBIE)[0], team_of(&room, HUMAN)[0]);
        let (hp, zp) = (pos(&room, h), pos(&room, z));
        run(&mut room, h, z, hp, zp, 100);
        let (zi, hi) = (room.idx(z).unwrap(), room.idx(h).unwrap());
        room.infect_touch(zi, hi);
        assert_eq!(room.players[hi].team, ZOMBIE);
    }
}
