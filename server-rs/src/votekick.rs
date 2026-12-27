//! Vote kick in public games (server/voteKick.ts with shared/voteKick.ts): who may start one, who may vote, when it
//! passes or runs out, and who's kept out for a while after. Passed: the target is told why and closed, out of the
//! game (a ranked seat let go at once, as a staff kick: seatLeft's `staff`; their leave is no leave mark and their held
//! seat goes on nobody's record), and kept out of this room N minutes (accounts by account, guests by network). The
//! state's `kick` shows the vote going. The clock is Date.now(): the time of the message, or of the tick that finds
//! the vote past its N s (voteKick.ts arms a timer for N s + 50 ms).
use super::*;
use serde_json::json;
use std::collections::HashMap;

/// shared/voteKick.ts
const VOTE_KICK_MS: f64 = 100000.0;
const VOTE_KICK_START_GAP_MS: f64 = 1000000.0;
const VOTE_KICK_RETRY_MS: f64 = 300000.0;
const VOTE_KICK_BAN_MS: f64 = 1000000.0;
const VOTE_KICK_AGE_MS: f64 = 100000000.0;
const VOTE_KICK_MIN_PEOPLE: usize = 10;
pub const VOTED_OUT_MSG: &str = "You were voted out of this game. You can come back in 10 minutes.";

/// votes needed with this many people in the game (the target included)
fn vote_kick_need(people: usize) -> usize {
    let others = people.saturating_sub(1);
    (others / 2 + 1).max(if people >= 4 { 3 } else { 0 })
}

#[derive(Clone, Debug)]
pub struct Vote {
    target: u8,
    key: String,
    name: String,
    /// (a Set: insertion order)
    voters: Vec<u8>,
    until: f64,
}

/// VoteKick: the vote going, who started one (by account or network) and when, targets whose vote failed, and who's
/// kept out ('u:<account>' or 'ip:<address>') until when
#[derive(Default, Debug)]
pub struct VoteKick {
    pub vote: Option<Vote>,
    started: HashMap<String, f64>,
    failed: HashMap<String, f64>,
    bans: HashMap<String, f64>,
}

impl VoteKick {
    /// room-lock: who is voted out now, for the game's carry (carry.rs mod_carry): each key (`u:<account>`,
    /// `ip:<network>`) and until when
    pub(crate) fn bans_carry(&self, now: f64) -> Value {
        Value::Array(self.bans.iter().filter(|b| *b.1 > now).take(128).map(|(k, until)| json!([k, until])).collect())
    }
    /// bans_carry back: only ever adding, each no longer than a vote's own ban from now is checked where read
    pub(crate) fn bans_restore(&mut self, v: &Value) {
        for x in v.as_array().into_iter().flatten().take(128) {
            if let (Some(k), Some(until)) = (x[0].as_str().filter(|k| (k.starts_with("u:") || k.starts_with("ip:")) && k.len() <= 80), x[1].as_f64().filter(|u| u.is_finite())) {
                let e = self.bans.entry(k.to_string()).or_insert(0.0);
                *e = e.max(until);
            }
        }
    }
    /// a ball given a freed id: the leaver's vote kick vote isn't theirs (nextgame.rs votes_forget)
    pub(crate) fn forget(&mut self, id: u8) {
        if let Some(v) = self.vote.as_mut() {
            v.voters.retain(|&x| x != id);
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// chatGuard.ts whoKey: an account, else the network's hash, else the browser's, else the ball
    pub(crate) fn who_key_of(&self, i: usize) -> String {
        let p = &self.players[i];
        match (&p.ext.user_id, &p.ext.net, &p.ext.rk.gid_hash) {
            (Some(u), _, _) => format!("u:{u}"),
            (None, Some(n), _) => format!("n:{n}"),
            (None, None, Some(g)) => format!("g:{g}"),
            _ => format!("p:{}", p.id),
        }
    }
    /// voteKick.ts voterKey: whose vote it is. An account votes as itself, a guest as its network (an IPv6 /64 as one),
    /// else its browser, else its ball: one vote per account or guest network, however many tabs
    pub(crate) fn voter_key(&self, i: usize) -> String {
        let p = &self.players[i];
        match (&p.ext.user_id, p.ext.rec.ip.as_str(), &p.ext.rk.gid_hash) {
            (Some(u), _, _) => format!("u:{u}"),
            (None, ip, _) if !ip.is_empty() => format!("n:{}", crate::guard::network_of(ip)),
            (None, _, Some(g)) => format!("g:{g}"),
            _ => format!("p:{}", p.id),
        }
    }
    /// room.ts counted: the voters among `ids` whose votes count, the first of each account or guest network (ids no
    /// longer here dropped)
    pub(crate) fn counted(&self, ids: &[u8]) -> Vec<u8> {
        let mut seen: Vec<String> = vec![];
        ids.iter()
            .copied()
            .filter(|&id| {
                let Some(i) = self.idx(id) else { return false };
                let k = self.voter_key(i);
                if seen.contains(&k) {
                    return false;
                }
                seen.push(k);
                true
            })
            .collect()
    }
    /// VoteHost.people: the people playing (on a team, no bots), as indices
    fn vk_people(&self) -> Vec<usize> {
        (0..self.players.len()).filter(|&i| self.players[i].bot.is_none() && self.players[i].team != 0).collect()
    }
    /// votes needed: people counted once per account or guest network (voteHeads)
    fn vk_need(&self) -> usize {
        let mut keys: Vec<String> = self.vk_people().into_iter().map(|i| self.voter_key(i)).collect();
        keys.sort();
        keys.dedup();
        vote_kick_need(keys.len())
    }
    /// VoteHost.active: playing now. Not idle (15 s without a key, which no mode or game size turns off: ext.afk_vk,
    /// where the AFK bubble was until afk-sign-30 moved the bubble to 30 s), not afk-warned and no dropped connection
    fn vk_active(&self, i: usize) -> bool {
        let e = &self.players[i].ext;
        !e.afk_vk && !e.afk_warned && e.dropped_at.is_none()
    }
    /// mateKeys: the target's teammates who can stand for their team, by voter key: never the target's own account or
    /// network, and only someone playing now
    fn vk_mate_keys(&self, t: usize) -> Vec<String> {
        let own = self.voter_key(t);
        let tip = &self.players[t].ext.rec.ip;
        let net = if tip.is_empty() { String::new() } else { crate::guard::network_of(tip) };
        let mut keys = vec![];
        for o in self.vk_people() {
            if self.players[o].team != self.players[t].team || o == t {
                continue;
            }
            let k = self.voter_key(o);
            let oip = &self.players[o].ext.rec.ip;
            if k == own || (!net.is_empty() && !oip.is_empty() && crate::guard::network_of(oip) == net) || !self.vk_active(o) {
                continue;
            }
            if !keys.contains(&k) {
                keys.push(k);
            }
        }
        keys
    }
    /// mateOk: a vote from the target's own team, when they have such a teammate (enemies alone can't vote a player out)
    fn vk_mate_ok(&self, voters: &[u8], t: usize) -> bool {
        let keys = self.vk_mate_keys(t);
        keys.is_empty()
            || voters.iter().any(|&id| self.idx(id).map_or(false, |o| self.players[o].team == self.players[t].team && keys.contains(&self.voter_key(o))))
    }
    /// the vote as pages see it (the state's `kick`: the votes that count)
    pub(crate) fn vk_view(&self) -> Option<Value> {
        let v = self.vk.vote.as_ref()?;
        Some(json!({ "id": v.target, "name": v.name, "votes": self.counted(&v.voters), "need": self.vk_need(), "until": super::statemsg::jn(v.until) }))
    }
    /// VoteKick.refused (room.ts mayEnter): why someone can't come back in yet
    pub fn vk_refused(&self, user_id: Option<i64>, ip: &str, now: f64) -> Option<String> {
        let a = user_id.and_then(|u| self.vk.bans.get(&format!("u:{u}")).copied()).unwrap_or(0.0);
        let b = if ip.is_empty() { 0.0 } else { self.vk.bans.get(&format!("ip:{}", crate::guard::network_of(ip))).copied().unwrap_or(0.0) };
        let until = a.max(b);
        if until <= now {
            return None;
        }
        let min = ((until - now) / 60_000.0).ceil().max(1.0);
        Some(format!("You were voted out of this game. You can come back in {} minute{}.", js_num(min), if min == 1.0 { "" } else { "s" }))
    }
    /// the 'voteKick' message: player i votes to kick ball `id` (`name`: the name they picked, in case the id was
    /// reused), starting the vote if none is going (VoteKick.act)
    pub(crate) fn vote_kick(&mut self, i: usize, id: f64, name: Option<&str>) {
        let now = self.now_ms;
        if self.players[i].bot.is_some() {
            return;
        }
        let pid = self.players[i].id;
        self.vk_check(now);
        if self.is_private {
            return self.tell(pid, "In private games the host removes players.");
        }
        let Some(t) = (id.fract() == 0.0 && (0.0..=255.0).contains(&id)).then(|| self.idx(id as u8)).flatten() else { return };
        let Some(i) = self.idx(pid) else { return };
        if self.players[t].bot.is_some() {
            return;
        }
        if name.map_or(false, |n| n != self.players[t].name) {
            return self.tell(pid, "That player left. Pick them again.");
        }
        if t == i {
            return self.tell(pid, "That\u{2019}s you.");
        }
        let people = self.vk_people();
        // (players vote, spectators don't, and only players can be voted out)
        if !people.contains(&i) {
            return self.tell(pid, "Only players in the game vote to kick.");
        }
        if !people.contains(&t) {
            return self.tell(pid, "Only players in the game can be voted out.");
        }
        if !(self.team_size > 1 && people.len() >= VOTE_KICK_MIN_PEOPLE) {
            return self.tell(pid, "Vote kick needs 3 or more people, and not in a 1 v 1.");
        }
        if self.players[t].ext.admin {
            return self.tell(pid, "Admins can\u{2019}t be voted out.");
        }
        let target = self.players[t].id;
        if let Some(v) = &self.vk.vote {
            if v.target != target {
                let text = format!("A vote to kick {} is going. Try again when it ends.", v.name);
                return self.tell(pid, &text);
            }
            if v.voters.contains(&pid) {
                return;
            }
            self.vk.vote.as_mut().unwrap().voters.push(pid);
        } else {
            if self.players[i].ext.user_id.is_none() {
                return self.tell(pid, "Sign in to start a vote to kick. Guests can vote on one.");
            }
            if let Some(c) = self.players[i].ext.created {
                if now - c < VOTE_KICK_AGE_MS {
                    return self.tell(pid, "New accounts can vote on a kick but can\u{2019}t start one yet.");
                }
            }
            let me = self.who_key_of(i);
            let mine = self.vk.started.get(&me).copied().unwrap_or(f64::NEG_INFINITY);
            if now - mine < VOTE_KICK_START_GAP_MS {
                let text = format!("You can start one vote to kick every 5 minutes. Next in {} min.", js_num(((mine + VOTE_KICK_START_GAP_MS - now) / 60_000.0).ceil()));
                return self.tell(pid, &text);
            }
            let key = self.who_key_of(t);
            let lost = self.vk.failed.get(&key).copied().unwrap_or(f64::NEG_INFINITY);
            if now - lost < VOTE_KICK_RETRY_MS {
                let text = format!("A vote on {} just failed. Try again in a couple of minutes.", self.players[t].name);
                return self.tell(pid, &text);
            }
            self.vk.started.insert(me, now);
            self.vk.vote = Some(Vote { target, key, name: self.players[t].name.clone(), voters: vec![pid], until: now + VOTE_KICK_MS });
        }
        self.vk_tally(now);
    }
    /// drop votes from people who left or aren't playing, then pass it or say where it stands (the votes counted once
    /// per account or guest network; a teammate's vote needed when the target has one who can stand for the team)
    fn vk_tally(&mut self, now: f64) {
        let Some(v) = self.vk.vote.as_ref() else { return };
        let target = v.target;
        let people: Vec<u8> = self.vk_people().into_iter().map(|k| self.players[k].id).collect();
        let voters: Vec<u8> = v.voters.iter().copied().filter(|&id| id != target && people.contains(&id)).collect();
        let v = self.vk.vote.as_mut().unwrap();
        v.voters = voters.clone();
        let name = v.name.clone();
        let need = self.vk_need();
        let Some(t) = self.idx(target) else {
            self.vk.vote = None;
            return;
        };
        let n = self.counted(&voters).len();
        let mate = self.vk_mate_ok(&voters, t);
        self.system(&format!("Vote to kick {name}: {n} of {need}"), None);
        if n >= need && !mate {
            self.system(&format!("One of {name}\u{2019}s teammates must vote too."), None);
        }
        if n >= need && mate {
            self.vk.vote = None;
            if let Some(u) = self.players[t].ext.user_id {
                self.vk.bans.insert(format!("u:{u}"), now + VOTE_KICK_BAN_MS);
            }
            let ip = self.players[t].ext.rec.ip.clone();
            if !ip.is_empty() {
                // (by network: an IPv6 /64 as one, #room-bans-64)
                self.vk.bans.insert(format!("ip:{}", crate::guard::network_of(&ip)), now + VOTE_KICK_BAN_MS);
            }
            self.system(&format!("{name} was voted out."), None);
            // (VoteHost.out: told why and closed, out of the game; a ranked seat let go at once)
            let p = &mut self.players[t];
            p.ext.voted_out = true;
            let (id, joined) = (p.id, p.joined);
            self.closes.push((id, joined, VOTED_OUT_MSG));
            self.remove_player(t);
        }
    }
    /// VoteKick.check: the target left or was renamed (it ends), or the vote ran out (it failed)
    pub(crate) fn vk_check(&mut self, now: f64) {
        let Some(v) = &self.vk.vote else { return };
        let gone = self.idx(v.target).map_or(true, |t| self.players[t].name != v.name);
        if gone {
            self.vk.vote = None;
            return;
        }
        if now < v.until {
            return;
        }
        let (key, name) = (v.key.clone(), v.name.clone());
        self.vk.failed.insert(key, now);
        self.vk.vote = None;
        self.system(&format!("Vote to kick {name} failed."), None);
    }
    /// each tick: voteKick.ts's timer, VOTE_KICK_MS + 50 ms after the vote started
    pub(crate) fn vk_timer(&mut self) {
        let Some(v) = &self.vk.vote else { return };
        let now = self.date_now();
        if now >= v.until + 50.0 {
            self.vk_check(now);
        }
    }
}

