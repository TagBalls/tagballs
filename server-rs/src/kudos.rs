use super::*;
use serde_json::json;
use std::collections::HashSet;

/// thumbs.ts THUMB_RULES: the game and the giver's own play at least this long (seconds)
const THUMB_MIN_GAME_SEC: u32 = 60;
const THUMB_MIN_PLAY_SEC: u32 = 30;

/// a write for World: its number (the answer comes back by it), the path, the body
#[derive(Clone, Debug)]
pub struct WorldAsk {
    pub n: u32,
    pub path: &'static str,
    pub body: Value,
}

#[derive(Clone, Debug)]
struct ThumbSeat {
    id: u8,
    user_id: Option<i64>,
    bot: bool,
    play_ticks: u32,
}
/// EndThumbs: the game's ref ('' closed), who was in it on a team, who gave (accounts 'u:', networks 'n:'), and each
/// giver's receiver this game (a Map: insertion order)
#[derive(Default, Debug)]
pub struct Thumbs {
    ref_: String,
    seats: Vec<ThumbSeat>,
    given: HashSet<String>,
    gave: Vec<(u8, i64)>,
}
#[derive(Clone, Debug)]
struct ClapSeat {
    id: u8,
    user_id: Option<i64>,
    bot: bool,
    play_ticks: u32,
}
/// EndClaps: the game's ref, who played, claps each got this game, givers with a clap on its way, the unsaved ones
#[derive(Default, Debug)]
pub struct Claps {
    ref_: String,
    seats: Vec<ClapSeat>,
    count: Vec<(i64, u32)>,
    sending: Vec<u8>,
    free: HashSet<String>,
    /// this game's claps can be saved: it counts (not a custom game) and lasted THUMB_MIN_GAME_SEC
    paid: bool,
}
/// what an ask's answer is for: the giver (id, the tick it joined, so a ball that took its id later isn't told), their
/// account and network as the room knew them, the receiver's id, the game's ref
#[derive(Clone, Debug)]
enum Pending {
    Thumb { pid: u8, joined: u32, user_id: Option<i64>, ip: String, to: i64 },
    Clap { pid: u8, joined: u32, to: i64, ref_: String },
    Fun { pid: u8, joined: u32, user_id: i64, was: (f64, u32), game: f64, key: &'static str, name: &'static str, to: Option<u8> },
    /// a call for a moderator (staff.rs): the caller
    Call { pid: u8, joined: u32, user: i64 },
    /// a timed run saved (runs.rs): its runners and ticks
    Run { members: Vec<u8>, ticks: u32 },
}

#[derive(Default, Debug)]
pub struct Kudos {
    /// the room's writes reach World (host.ts onThumb and onClap set): thumbs and claps are taken
    pub on: bool,
    /// Room.id and Room.funGame (Date.now() at each new game): the game's ref, "<room>:<ms>"
    pub room_id: String,
    pub fun_game: f64,
    thumbs: Thumbs,
    claps: Claps,
    /// the writes for the server to send, and the ones waiting for World's answer
    pub asks: Vec<WorldAsk>,
    pending: Vec<(u32, Pending)>,
    n: u32,
}

impl Kudos {
    /// a write nobody waits for (the staff log)
    pub(crate) fn post(&mut self, path: &'static str, body: Value) {
        self.n += 1;
        self.asks.push(WorldAsk { n: self.n, path, body });
    }
    fn ask(&mut self, path: &'static str, body: Value, why: Pending) {
        self.n += 1;
        self.asks.push(WorldAsk { n: self.n, path, body });
        self.pending.push((self.n, why));
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a timed run's save at World (runs.rs; host.ts onRun, World's `run`), its answer told to the runners
    pub(crate) fn kudos_run_ask(&mut self, body: Value, members: Vec<u8>, ticks: u32) {
        self.kudos.ask("run", body, Pending::Run { members, ticks });
    }
    /// Date.now() where the TypeScript room reads it: a message's time between ticks, the tick's own during a step
    pub(crate) fn date_now(&self) -> f64 {
        if self.in_step { self.step_now_ms() } else { self.now_ms }
    }
    /// Room.startCountdown: the last game's thumbs and claps close; a new game, a new ref
    pub(crate) fn kudos_new_game(&mut self) {
        self.kudos.fun_game = self.date_now();
        self.fun.uses.clear();
        self.fun.owned.clear();
        self.fun.hits.clear();
        self.fun.told.clear();
        // (one cheating call per player per game; a game staff ended doesn't count, the next one does: staff.rs)
        self.staff_new_game();
        self.kudos.thumbs = Thumbs::default();
        self.kudos.claps = Claps::default();
    }
    fn game_ref(&self) -> String {
        format!("{}:{}", self.kudos.room_id, js_num(self.kudos.fun_game))
    }
    /// Room.endGame: who was in the game that just ended (a game under a minute opens no thumbs), and the end's result
    /// gets who can be given one (`thumbs`: accounts, never bots) and clapped for (`claps`: people who played)
    pub(crate) fn kudos_open(&mut self, result: &mut Value) {
        if !self.kudos.on {
            self.kudos.thumbs = Thumbs::default();
            self.kudos.claps = Claps::default();
            return;
        }
        let r = self.game_ref();
        let ticks = self.tick - self.next.game_start;
        let mut th = Thumbs::default();
        if ticks >= THUMB_MIN_GAME_SEC * 60 {
            th.ref_ = r.clone();
            th.seats = self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| ThumbSeat { id: p.id, user_id: if p.bot.is_some() { None } else { p.ext.user_id }, bot: p.bot.is_some(), play_ticks: p.ext.stats.play_ticks }).collect();
            result["thumbs"] = json!(th.seats.iter().filter(|s| s.user_id.is_some() && !s.bot).map(|s| s.id).collect::<Vec<_>>());
        }
        self.kudos.thumbs = th;
        // (saved only from a game that counts and lasted, from people who played in it)
        let paid = !self.custom_game() && ticks >= THUMB_MIN_GAME_SEC * 60;
        let mut cl = Claps { ref_: r, paid, ..Default::default() };
        cl.seats = self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| ClapSeat { id: p.id, user_id: if p.bot.is_some() { None } else { p.ext.user_id }, bot: p.bot.is_some(), play_ticks: p.ext.stats.play_ticks }).collect();
        result["claps"] = json!(cl.seats.iter().filter(|s| !s.bot).map(|s| s.id).collect::<Vec<_>>());
        self.kudos.claps = cl;
    }

    /// the 'thumb' message: player i gives player `to` one (room.ts giveThumb with EndThumbs.check)
    pub(crate) fn give_thumb(&mut self, i: usize, to: f64) {
        if self.phase != PHASE_ENDED || !self.kudos.on || to.fract() != 0.0 || !to.is_finite() {
            return;
        }
        let to = to as i64;
        let p = &self.players[i];
        let (id, joined, user_id, ip) = (p.id, p.joined, if p.bot.is_some() { None } else { p.ext.user_id }, p.ext.rec.ip.clone());
        let th = &self.kudos.thumbs;
        let seat = |x: i64| th.seats.iter().find(|s| s.id as i64 == x);
        let err = if th.ref_.is_empty() {
            Some("Thumbs are for the game that just ended.")
        } else if p.bot.is_some() {
            Some("Couldn\u{2019}t give that.")
        } else if user_id.is_none() {
            Some("Sign in to give a \u{1F44D}.")
        } else if seat(id as i64).map_or(true, |me| me.user_id != user_id) {
            Some("Only players in that game can give one.")
        } else if seat(id as i64).unwrap().play_ticks < THUMB_MIN_PLAY_SEC * 60 {
            Some("Play a little more of the game first.")
        } else if id as i64 == to {
            Some("Not to yourself.")
        } else {
            match seat(to) {
                None => Some("They need an account."),
                Some(s) if s.bot => Some("Not to bots."),
                Some(s) if s.user_id.is_none() => Some("They need an account."),
                Some(s) if s.user_id == user_id => Some("Not to yourself."),
                _ if th.given.contains(&format!("u:{}", user_id.unwrap())) => Some("One \u{1F44D} a game."),
                _ if !ip.is_empty() && th.given.contains(&format!("n:{ip}")) => Some("One \u{1F44D} a game from each connection."),
                _ => None,
            }
        };
        if let Some(e) = err {
            return self.say_to(id, json!({ "t": "thumb", "from": id, "to": to, "err": e }));
        }
        let them = seat(to).unwrap().user_id;
        let th = &mut self.kudos.thumbs;
        th.given.insert(format!("u:{}", user_id.unwrap()));
        if !ip.is_empty() {
            th.given.insert(format!("n:{ip}"));
        }
        match th.gave.iter_mut().find(|g| g.0 == id) {
            Some(g) => g.1 = to,
            None => th.gave.push((id, to)),
        }
        let body = json!({ "ref": th.ref_, "from": user_id, "to": them });
        self.kudos.ask("thumb", body, Pending::Thumb { pid: id, joined, user_id, ip, to });
    }

    /// the 'clap' message: player i claps for player `to` (room.ts giveClap with EndClaps.check)
    pub(crate) fn give_clap(&mut self, i: usize, to: f64) {
        if self.phase != PHASE_ENDED || !self.kudos.on || to.fract() != 0.0 || !to.is_finite() {
            return;
        }
        let to = to as i64;
        let p = &self.players[i];
        let (id, joined, bot, user_id) = (p.id, p.joined, p.bot.is_some(), if p.bot.is_some() { None } else { p.ext.user_id });
        let cl = &mut self.kudos.claps;
        let them = cl.seats.iter().find(|s| s.id as i64 == to).cloned();
        let err = if cl.ref_.is_empty() {
            Some("Claps are for the game that just ended.")
        } else if bot {
            Some("Couldn\u{2019}t clap.")
        } else if id as i64 == to || them.as_ref().map_or(false, |t| t.user_id.is_some() && t.user_id == user_id) {
            Some("Not for yourself.")
        } else if them.as_ref().map_or(true, |t| t.bot) {
            Some(if them.is_some() { "Not for bots." } else { "They didn\u{2019}t play." })
        } else {
            None
        };
        if let Some(e) = err {
            return self.say_to(id, json!({ "t": "clap", "from": id, "to": to, "err": e }));
        }
        let them = them.unwrap();
        // (to or from a guest, or from someone who didn't play in a game that counts: shown to everyone, never saved; one
        // per giver per receiver a game)
        let paid_from = cl.paid && cl.seats.iter().find(|s| s.id == id).map_or(false, |s| !s.bot && s.play_ticks > 0);
        if user_id.is_none() || them.user_id.is_none() || !paid_from {
            let k = format!("{}:{to}", user_id.map_or(format!("p{id}"), |u| format!("u{u}")));
            if !cl.free.insert(k) {
                return self.say_to(id, json!({ "t": "clap", "from": id, "to": to, "err": "One clap each game." }));
            }
            let mut m = json!({ "t": "clap", "from": id, "to": to, "free": true });
            if user_id.is_some() {
                let n = match cl.count.iter_mut().find(|c| c.0 == to) {
                    Some(c) => { c.1 += 1; c.1 }
                    None => { cl.count.push((to, 1)); 1 }
                };
                m["n"] = json!(n);
            }
            let people: Vec<u8> = self.players.iter().filter(|q| q.bot.is_none()).map(|q| q.id).collect();
            for q in people {
                self.say_to(q, m.clone());
            }
            return;
        }
        // (one clap on its way per person at a time: a held click can't race the daily limits)
        if cl.sending.contains(&id) {
            return;
        }
        cl.sending.push(id);
        let r = cl.ref_.clone();
        let body = json!({ "ref": r, "from": user_id, "to": them.user_id });
        self.kudos.ask("clap", body, Pending::Clap { pid: id, joined, to, ref_: r });
    }

    #[allow(clippy::too_many_arguments)]
    pub(crate) fn kudos_ask_fun(&mut self, body: Value, pid: u8, joined: u32, user_id: i64, was: (f64, u32), game: f64, key: &'static str, name: &'static str, to: Option<u8>) {
        self.kudos.ask("fun-use", body, Pending::Fun { pid, joined, user_id, was, game, key, name, to });
    }
    /// a call for a moderator (`mod-call`): its answer goes to call_answer
    pub(crate) fn kudos_ask_call(&mut self, body: Value, pid: u8, joined: u32, user: i64) {
        self.kudos.ask("mod-call", body, Pending::Call { pid, joined, user });
    }
    /// World's answer to ask `n` (None: no answer, as a failed post): what the people are told
    pub fn world_answer(&mut self, n: u32, ans: Option<&Value>) {
        let Some(k) = self.kudos.pending.iter().position(|x| x.0 == n) else { return };
        let (_, why) = self.kudos.pending.remove(k);
        // (the giver as the closure held them: a ball that took the id since isn't them)
        let here = |r: &Room, pid: u8, joined: u32| r.idx(pid).filter(|&i| r.players[i].joined == joined);
        match why {
            Pending::Run { members, ticks } => self.run_answer(members, ticks, ans),
            Pending::Call { pid, joined, user } => {
                let err = match ans {
                    None => Some("Couldn\u{2019}t reach a moderator. Try again.".to_string()),
                    Some(a) => msgs::truthy(&a["error"]).then(|| match &a["error"] { Value::String(s) => s.clone(), v => v.to_string() }),
                };
                self.call_answer(err, pid, joined, user);
            }
            Pending::Fun { pid, joined, user_id, was, game, key, name, to } => {
                // ({ error }: an error for the player, or null; no answer: the post threw)
                let err = match ans {
                    None => Some("Couldn\u{2019}t use that. Try again.".to_string()),
                    Some(a) => msgs::truthy(&a["error"]).then(|| match &a["error"] { Value::String(s) => s.clone(), v => v.to_string() }),
                };
                self.fun_answer(err, pid, joined, user_id, was, game, key, name, to);
            }
            Pending::Thumb { pid, joined, user_id, ip, to } => {
                // ({ error }: an error for the giver, or null; no answer: the post threw)
                let err = match ans {
                    None => Some("Couldn\u{2019}t give that. Try again.".to_string()),
                    Some(a) => msgs::truthy(&a["error"]).then(|| match &a["error"] { Value::String(s) => s.clone(), v => v.to_string() }),
                };
                let me = here(self, pid, joined);
                if let Some(e) = err {
                    // (refused at home base: the same game can try again)
                    let th = &mut self.kudos.thumbs;
                    if !th.ref_.is_empty() && th.gave.iter().any(|g| g.0 == pid && g.1 == to) {
                        if let Some(u) = user_id {
                            th.given.remove(&format!("u:{u}"));
                        }
                        if !ip.is_empty() {
                            th.given.remove(&format!("n:{ip}"));
                        }
                        th.gave.retain(|g| g.0 != pid);
                    }
                    if me.is_some() {
                        self.say_to(pid, json!({ "t": "thumb", "from": pid, "to": to, "err": e }));
                    }
                    return;
                }
                let m = json!({ "t": "thumb", "from": pid, "to": to });
                if me.is_some() {
                    self.say_to(pid, m.clone());
                }
                let them = (0..=255).contains(&to).then(|| self.idx(to as u8)).flatten();
                if let Some(t) = them {
                    let q = &self.players[t];
                    if q.bot.is_none() && !(q.id == pid && q.joined == joined) {
                        self.say_to(to as u8, m);
                    }
                }
            }
            Pending::Clap { pid, joined, to, ref_ } => {
                // ({ result: ClapResult }: { err } or { left, day, cr? }; no answer: the post threw)
                let r = match ans {
                    Some(a) if a["result"].is_object() => a["result"].clone(),
                    _ => json!({ "err": "Couldn\u{2019}t clap. Try again." }),
                };
                let saved = r.get("err").is_none();
                let cl = &mut self.kudos.claps;
                cl.sending.retain(|&s| s != pid);
                let n = if !saved || ref_ != cl.ref_ {
                    0
                } else {
                    match cl.count.iter_mut().find(|c| c.0 == to) {
                        Some(c) => { c.1 += 1; c.1 }
                        None => { cl.count.push((to, 1)); 1 }
                    }
                };
                if !saved {
                    if here(self, pid, joined).is_some() {
                        self.say_to(pid, json!({ "t": "clap", "from": pid, "to": to, "err": r["err"] }));
                    }
                    return;
                }
                // (a new game started meanwhile: saved, nothing to show)
                if n == 0 {
                    return;
                }
                let people: Vec<(u8, u32)> = self.players.iter().filter(|q| q.bot.is_none()).map(|q| (q.id, q.joined)).collect();
                for (q, qj) in people {
                    let mut m = json!({ "t": "clap", "from": pid, "to": to, "n": n });
                    if q == pid && qj == joined {
                        for k in ["left", "day"] {
                            if let Some(v) = r.get(k) {
                                m[k] = v.clone();
                            }
                        }
                    } else if q as i64 == to && msgs::truthy(&r["cr"]) {
                        m["cr"] = r["cr"].clone();
                    }
                    self.say_to(q, m);
                }
            }
        }
    }
}
