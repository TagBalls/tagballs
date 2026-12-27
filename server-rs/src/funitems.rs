use super::*;
use serde_json::json;
use super::msgs::{emote_rate_ok, EGG_BURST, EGG_GAP_MS};

const FUN_GAP_MS: f64 = 5000.0;
const FUN_PER_GAME: u32 = 10;
const FUN_NEAR: f64 = 8.0;
const FUN_CAP_MS: f64 = 30_000.0;
const TAUNT_BALL: (usize, f64) = (6, 2500.0);
const TAUNT_PAIR: (usize, f64) = (3, 2500.0);
const TAUNT_TOLD_MS: f64 = 5000.0;
fn thrown(aim: Aim) -> bool {
    matches!(aim, Aim::Near | Aim::Mate | Aim::Foe)
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Aim {
    Own,
    Near,
    Mate,
    Foe,
    Capper,
}
pub const FUN_GAME: [(&str, &str, Aim); 2] = [
    ("dot", "Dot", Aim::Own),
    ("ball", "Ball", Aim::Near),
];

/// per account this game (Room.funUse): when it last used one and how many
#[derive(Default, Debug)]
pub struct FunUse {
    pub uses: Vec<(i64, (f64, u32))>,
    /// when the last counted cap was (Room.funCapAt; rec.last_cap says who)
    pub cap_at: f64,
    pub owned: Vec<(i64, &'static str)>,
    pub asking: Vec<(i64, &'static str)>,
    pub hits: Vec<(u8, u8, f64)>,
    pub told: Vec<(u8, f64)>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn use_fun(&mut self, i: usize, item: &Value, want: &Value) {
        let p = &self.players[i];
        let Some(user_id) = p.ext.user_id.filter(|_| p.bot.is_none() && p.team != 0) else { return };
        let Some(&(key, name, aim)) = item.as_str().and_then(|s| s.strip_prefix("fun.")).and_then(|k| FUN_GAME.iter().find(|x| x.0 == k)) else { return };
        let now = self.now_ms;
        if p.ext.muted_until > now {
            return;
        }
        let id = p.id;
        if self.phase == PHASE_ENDED {
            return self.tell(id, "Taunts are back next game.");
        }
        if self.sandbox.is_some() {
            return self.tell(id, "Taunts are off in the sandbox.");
        }
        let was = self.fun.uses.iter().find(|u| u.0 == user_id).map_or((0.0, 0), |u| u.1);
        let throw = thrown(aim);
        if throw {
            let Some(times) = emote_rate_ok(&p.ext.egg_times, now, EGG_GAP_MS, EGG_BURST) else { return };
            self.players[i].ext.egg_times = times;
        } else if was.1 >= FUN_PER_GAME {
            return self.tell(id, &format!("That\u{2019}s {FUN_PER_GAME} taunts this game."));
        } else if now - was.0 < FUN_GAP_MS {
            return self.tell(id, "One taunt every 5 seconds.");
        }
        let p = &self.players[i];
        let mut to = None;
        match aim {
            Aim::Near | Aim::Mate | Aim::Foe => {
                // (the nearest other ball in play: either team, yours or theirs)
                let me = (p.alive && p.h >= 0).then(|| (self.sim.bodies[p.h as usize].px, self.sim.bodies[p.h as usize].py));
                let mut best = FUN_NEAR * FUN_NEAR;
                let want = want.as_u64().filter(|&w| w < 256).map(|w| w as u8);
                // (never a ball the thrower can't see, Cloak (cloak.rs), or one on another floor (layers.rs): the
                // reply would tell a modified client where it is)
                let hidden = self.hidden_balls(id);
                if let Some((mx, my)) = me {
                    for (oi, o) in self.players.iter().enumerate() {
                        if o.id == id || !o.alive || o.h < 0 || o.team == 0 || !self.taunt_ok(i, oi) || hidden.contains(&o.id) || !self.floors_meet(i, oi) {
                            continue;
                        }
                        if (aim == Aim::Mate && o.team != p.team) || (aim == Aim::Foe && o.team == p.team) {
                            continue;
                        }
                        let b = &self.sim.bodies[o.h as usize];
                        let d = (b.px - mx).powi(2) + (b.py - my).powi(2);
                        if Some(o.id) == want && d < FUN_NEAR * FUN_NEAR {
                            to = Some(o.id);
                            break;
                        }
                        if d < best {
                            best = d;
                            to = Some(o.id);
                        }
                    }
                }
                if to.is_none() {
                    return self.tell(id, match aim { Aim::Mate => "No teammate close enough.", Aim::Foe => "No one on the other team close enough.", _ => "Nobody close enough." });
                }
            }
            Aim::Capper => {
                let c = self.rec_last_cap().and_then(|c| self.idx(c));
                let team = p.team;
                if c.map_or(true, |c| self.players[c].team != team || !self.players[c].alive) || now - self.fun.cap_at > FUN_CAP_MS {
                    return self.tell(id, "No recent cap on your team.");
                }
                to = c.map(|c| self.players[c].id);
            }
            Aim::Own => {}
        }
        if !self.kudos.on {
            return self.tell(id, "Taunts aren\u{2019}t on here.");
        }
        if let Some(t) = to.filter(|_| throw) {
            self.fun.hits.retain(|h| now - h.2 < TAUNT_BALL.1.max(TAUNT_PAIR.1));
            let ball = self.fun.hits.iter().filter(|h| h.0 == t && now - h.2 < TAUNT_BALL.1).count();
            let pair = self.fun.hits.iter().filter(|h| h.0 == t && h.1 == id && now - h.2 < TAUNT_PAIR.1).count();
            if ball >= TAUNT_BALL.0 || pair >= TAUNT_PAIR.0 {
                return self.taunt_told(id, t, now);
            }
            if self.players[i].ext.taunts.iter().any(|k| k == key) || self.fun.owned.contains(&(user_id, key)) {
                self.fun.hits.push((t, id, now));
                self.events.push(Event::Fun { id, f: key, to });
                return;
            }
            if self.fun.asking.contains(&(user_id, key)) {
                return;
            }
            self.fun.asking.push((user_id, key));
            let r = format!("{}:{}", self.kudos.room_id, js_num(self.kudos.fun_game));
            let (joined, game) = (self.players[i].joined, self.kudos.fun_game);
            return self.kudos_ask_fun(json!({ "user": user_id, "item": format!("fun.{key}"), "ref": r }), id, joined, user_id, was, game, key, name, to);
        }
        match self.fun.uses.iter_mut().find(|u| u.0 == user_id) {
            Some(u) => u.1 = (now, was.1 + 1),
            None => self.fun.uses.push((user_id, (now, was.1 + 1))),
        }
        let game = self.kudos.fun_game;
        let r = format!("{}:{}", self.kudos.room_id, js_num(game));
        let joined = self.players[i].joined;
        self.kudos_ask_fun(json!({ "user": user_id, "item": format!("fun.{key}"), "ref": r }), id, joined, user_id, was, game, key, name, to);
    }
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn fun_answer(&mut self, err: Option<String>, pid: u8, joined: u32, user_id: i64, was: (f64, u32), game: f64, key: &'static str, name: &'static str, to: Option<u8>) {
        let throw = FUN_GAME.iter().any(|x| x.0 == key && thrown(x.2));
        if throw {
            self.fun.asking.retain(|a| *a != (user_id, key));
            if err.is_none() && game == self.kudos.fun_game && !self.fun.owned.contains(&(user_id, key)) {
                self.fun.owned.push((user_id, key));
            }
        }
        if err.is_some() && game == self.kudos.fun_game && !throw {
            match self.fun.uses.iter_mut().find(|u| u.0 == user_id) {
                Some(u) => u.1 = was,
                None => self.fun.uses.push((user_id, was)),
            }
        }
        let Some(i) = self.idx(pid).filter(|&i| self.players[i].joined == joined) else { return };
        if let Some(e) = err {
            return self.tell(pid, &e);
        }
        self.events.push(Event::Fun { id: pid, f: key, to });
        if throw {
            if let Some(t) = to {
                self.fun.hits.push((t, pid, self.now_ms));
            }
            return;
        }
        let to_name = to.and_then(|t| self.idx(t)).map(|t| self.players[t].name.clone());
        let p = &self.players[i];
        let mut m = json!({ "t": "chat", "id": pid, "name": p.name, "team": p.team, "text": format!("{} used {name}{}", p.name, to_name.as_ref().map_or(String::new(), |n| format!(" on {n}"))), "toTeam": false, "system": true, "note": "fun", "fun": key });
        if let Some(n) = to_name {
            m["funTo"] = json!(n);
        }
        self.say_all(m);
    }
    fn taunt_ok(&self, i: usize, o: usize) -> bool {
        let (a, b) = (&self.players[i], &self.players[o]);
        match b.ext.taunts_on {
            0 => true,
            1 => a.team == b.team || a.ext.user_id.map_or(false, |u| b.ext.friends.contains(&u)) || b.ext.user_id.map_or(false, |u| a.ext.friends.contains(&u)),
            _ => false,
        }
    }
    fn taunt_told(&mut self, id: u8, t: u8, now: f64) {
        match self.fun.told.iter_mut().find(|x| x.0 == id) {
            Some(x) if now - x.1 < TAUNT_TOLD_MS => return,
            Some(x) => x.1 = now,
            None => self.fun.told.push((id, now)),
        }
        let who = self.idx(t).map_or_else(String::new, |o| self.players[o].name.clone());
        self.tell(id, &format!("{who} has enough taunts for a moment."));
    }
}

