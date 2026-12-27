//! The live scoreboard (room.ts sendStats, once a second): each player's counts (PlayerStats), the match stats behind
//! assists, blocks, support and handoffs (server/statTrack.ts with shared/matchStats.ts's rules), and the ratings
//! (shared/rating.ts rate: z-scores of the per-minute rates, put on a 50 +- 20 scale).
use super::*;
use serde_json::json;

/// matchStats.ts STAT_RULES
const HANDOFF: u32 = 60;
const FLACCID: u32 = 60;
const ASSIST: u32 = 600;
const NF_FAR: f64 = 12.0;
const CHASE: f64 = 6.0;
const BLOCK_REST: u32 = 60;
const SUPPORT_RANGE: f64 = 8.0;

/// PlayerStats, the counts this room keeps
#[derive(Clone, Debug, Default)]
pub struct Stats {
    pub captures: u32,
    pub grabs: u32,
    pub tags: u32,
    pub pops: u32,
    pub returns: u32,
    pub hold_ticks: u32,
    pub prevent_ticks: u32,
    pub drops: u32,
    pub powerups: u32,
    pub play_ticks: u32,
    pub assists: u32,
    pub blocks: u32,
    pub support_ticks: u32,
    pub good_handoffs: u32,
    pub handoffs: u32,
    pub flaccids: u32,
    pub kept: u32,
    pub bombs: u32,
    /// Eggball's bank shots (egg.rs)
    pub banks: u32,
    /// Eggball (egg.rs egg_count_give): took it from the other side; lost it to them; the ticks your side held it while
    /// you were on it (usage: hold_ticks of team_hold_ticks)
    pub takeaways: u32,
    pub turnovers: u32,
    pub team_hold_ticks: u32,
    /// counted in an Eggball game (the end's result then carries the Eggball stats, zeros too)
    pub egg: bool,
}

#[derive(Clone)]
struct Carry {
    t: u32,
    at: Option<(f64, f64)>,
    from: Option<u8>,
    far: f64,
    good: bool,
}
#[derive(Clone)]
struct Act {
    id: u8,
    team: u8,
    t: u32,
    for_: Option<u8>,
}

/// matchStats.ts STAT_RULES.logMax: the most timeline entries kept per game
const LOG_MAX: usize = 600;
/// matchStats.ts EV: the timeline's kinds
pub const EV_GRAB: i64 = 0;
pub const EV_CAP: i64 = 1;
pub const EV_DROP: i64 = 2;
pub const EV_RET: i64 = 3;
pub const EV_POP: i64 = 4;
pub const EV_HAND: i64 = 5;
pub const EV_SCORE: i64 = 6;

/// statTrack.ts StatTracker, with the saved game's timeline (log: [tick, kind, a, b]; who: each ball named in it, its
/// name and team when last named, in the order first named)
#[derive(Default)]
pub struct Tracker {
    carries: Vec<(u8, Carry)>,
    drops: Vec<(i32, u8, u8, u32)>,
    acts: Vec<Act>,
    block_rest: Vec<((u8, u8), u32)>,
    log: Vec<[i64; 4]>,
    who: Vec<(u8, String, u8)>,
}

/// a timeline entry's side: a ball (by its index in the room, named in `who`) or a number (an id, a team, -1 nobody)
#[derive(Clone, Copy)]
pub(crate) enum Side {
    Ball(usize),
    Num(i64),
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    fn counting(&self) -> bool {
        self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME
    }
    /// StatTracker.note: a timeline entry (while there's room), each ball in it named
    pub(crate) fn st_note(&mut self, kind: i64, a: Side, b: Side) {
        let t = self.tick as i64;
        let side = |s: Side, tr: &mut Tracker| match s {
            Side::Ball(k) => {
                let p = &self.players[k];
                match tr.who.iter_mut().find(|w| w.0 == p.id) {
                    Some(w) => {
                        w.1 = p.name.clone();
                        w.2 = p.team;
                    }
                    None => tr.who.push((p.id, p.name.clone(), p.team)),
                }
                p.id as i64
            }
            Side::Num(n) => n,
        };
        let mut tr = std::mem::take(&mut self.next.tracker);
        let (x, y) = (side(a, &mut tr), side(b, &mut tr));
        if tr.log.len() < LOG_MAX {
            tr.log.push([t, kind, x, y]);
        }
        self.next.tracker = tr;
    }
    /// StatTracker.scored: a team scored n
    pub(crate) fn st_scored(&mut self, team: u8, n: i64) {
        // (never in a sandbox: statTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let t = self.tick as i64;
        let tr = &mut self.next.tracker;
        if tr.log.len() < LOG_MAX {
            tr.log.push([t, EV_SCORE, team as i64, n]);
        }
    }
    /// StatTracker.detail: the timeline for the saved game, ticks from the game's start, and the names in it
    pub(crate) fn st_detail(&self) -> Value {
        let start = self.next.game_start as i64;
        let tr = &self.next.tracker;
        let mut who = serde_json::Map::new();
        for (id, name, team) in &tr.who {
            who.insert(id.to_string(), json!([name, team]));
        }
        json!({ "events": tr.log.iter().map(|e| json!([(e[0] - start).max(0), e[1], e[2], e[3]])).collect::<Vec<_>>(), "who": who })
    }
    fn st_pos(&self, k: usize) -> Option<(f64, f64)> {
        let p = &self.players[k];
        if p.alive && p.h >= 0 { let b = self.sim.body(p.h); Some((b.px, b.py)) } else { None }
    }
    fn bump(&mut self, id: u8, f: fn(&mut Stats) -> &mut u32) {
        if let Some(k) = self.idx(id) {
            *f(&mut self.players[k].ext.stats) += 1;
        }
    }
    /// StatTracker.grabbed
    pub(crate) fn st_grabbed(&mut self, k: usize, flag: i32) {
        // (never in a sandbox: statTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let t = self.tick;
        let (pid, team) = (self.players[k].id, self.players[k].team);
        let mut c = Carry { t, at: self.st_pos(k), from: None, far: 0.0, good: false };
        if let Some(&(_, did, dteam, dt)) = self.next.tracker.drops.iter().find(|d| d.0 == flag) {
            if dteam == team && did != pid && t - dt <= HANDOFF {
                c.from = Some(did);
                if self.idx(did).map_or(false, |o| self.players[o].team == dteam) {
                    self.bump(did, |s| &mut s.handoffs);
                }
                self.next.tracker.acts.push(Act { id: did, team: dteam, t, for_: Some(pid) });
                self.st_note(EV_HAND, Side::Num(did as i64), Side::Ball(k));
            }
        }
        let tr = &mut self.next.tracker;
        tr.drops.retain(|d| d.0 != flag);
        tr.carries.retain(|c| c.0 != pid);
        tr.carries.push((pid, c));
        self.st_note(EV_GRAB, Side::Ball(k), Side::Num(-1));
    }
    fn st_end_carry(&mut self, c: &mut Carry) {
        if c.from.is_none() || c.good || c.far < NF_FAR {
            return;
        }
        c.good = true;
        self.bump(c.from.unwrap(), |s| &mut s.good_handoffs);
    }
    /// StatTracker.dropped
    pub(crate) fn st_dropped(&mut self, k: usize, flag: i32, by: Option<usize>, leave: bool, ret: bool) {
        let t = self.tick;
        let (pid, team) = (self.players[k].id, self.players[k].team);
        let c = self.next.tracker.carries.iter().position(|c| c.0 == pid).map(|i| self.next.tracker.carries.remove(i).1);
        if let Some(mut c) = c {
            if !leave && t - c.t <= FLACCID {
                self.bump(pid, |s| &mut s.flaccids);
            }
            self.st_end_carry(&mut c);
        }
        if !leave {
            let tr = &mut self.next.tracker;
            tr.drops.retain(|d| d.0 != flag);
            tr.drops.push((flag, pid, team, t));
        }
        if let (true, Some(b)) = (ret, by) {
            let (bid, bteam) = (self.players[b].id, self.players[b].team);
            self.next.tracker.acts.push(Act { id: bid, team: bteam, t, for_: None });
            self.st_note(EV_RET, Side::Ball(b), Side::Ball(k));
        } else {
            self.st_note(EV_DROP, Side::Ball(k), by.map_or(Side::Num(-1), Side::Ball));
        }
    }
    /// StatTracker.popped: someone not carrying popped (by an enemy, if anyone)
    pub(crate) fn st_popped(&mut self, k: usize, by: Option<usize>) {
        self.st_note(EV_POP, by.map_or(Side::Num(-1), Side::Ball), Side::Ball(k));
    }
    /// StatTracker.capped
    pub(crate) fn st_capped(&mut self, k: usize) {
        // (never in a sandbox: statTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let t = self.tick;
        let (pid, team) = (self.players[k].id, self.players[k].team);
        let c = self.next.tracker.carries.iter().position(|c| c.0 == pid).map(|i| self.next.tracker.carries.remove(i).1);
        self.st_note(EV_CAP, Side::Ball(k), Side::Num(team as i64));
        if let Some(c) = c {
            if let (Some(from), false) = (c.from, c.good) {
                self.bump(from, |s| &mut s.good_handoffs);
            }
        }
        let mut helped: Vec<u8> = vec![];
        for a in &self.next.tracker.acts {
            if a.team != team || a.id == pid || t - a.t > ASSIST || helped.contains(&a.id) {
                continue;
            }
            if a.for_.map_or(false, |f| f != pid) {
                continue;
            }
            helped.push(a.id);
        }
        for id in helped {
            if self.idx(id).map_or(false, |o| self.players[o].team == team) {
                self.bump(id, |s| &mut s.assists);
            }
        }
        let tr = &mut self.next.tracker;
        if tr.acts.len() > 64 || tr.acts.iter().any(|a| t - a.t > ASSIST) {
            tr.acts.retain(|a| t - a.t <= ASSIST);
        }
    }
    /// StatTracker.contact: a ball meeting an enemy chasing its team's carrier blocks it
    pub(crate) fn st_contact(&mut self, a: u8, b: u8) {
        // (never in a sandbox: statTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let (Some(ka), Some(kb)) = (self.idx(a), self.idx(b)) else { return };
        let on = |t: u8| t == 1 || t == 2;
        if self.players[ka].team == self.players[kb].team || !on(self.players[ka].team) || !on(self.players[kb].team) {
            return;
        }
        let t = self.tick;
        for (x, e) in [(ka, kb), (kb, ka)] {
            let (px, pe) = (&self.players[x], &self.players[e]);
            if !px.alive || !pe.alive || px.carrying >= 0 || pe.carrying >= 0 {
                continue;
            }
            let Some(ep) = self.st_pos(e) else { continue };
            let ev = (pe.pvx, pe.pvy);
            let mut best: Option<(usize, f64)> = None;
            for c in 0..self.players.len() {
                if c == x || self.players[c].team != self.players[x].team || self.players[c].carrying < 0 {
                    continue;
                }
                let Some(cp) = self.st_pos(c) else { continue };
                let d = js_hypot(cp.0 - ep.0, cp.1 - ep.1);
                if best.map_or(true, |b| d < b.1) {
                    best = Some((c, d));
                }
            }
            let Some((bc, bd)) = best else { continue };
            if bd > CHASE {
                continue;
            }
            let cp = self.st_pos(bc).unwrap();
            if ev.0 * (cp.0 - ep.0) + ev.1 * (cp.1 - ep.1) <= 0.0 {
                continue;
            }
            let key = (self.players[x].id, self.players[e].id);
            let tr = &mut self.next.tracker;
            if tr.block_rest.iter().find(|r| r.0 == key).map_or(0, |r| r.1) > t {
                continue;
            }
            tr.block_rest.retain(|r| r.0 != key);
            tr.block_rest.push((key, t + BLOCK_REST));
            let (xid, xteam, bid) = (self.players[x].id, self.players[x].team, self.players[bc].id);
            self.next.tracker.acts.push(Act { id: xid, team: xteam, t, for_: Some(bid) });
            self.players[x].ext.stats.blocks += 1;
        }
    }
    /// StatTracker.support: holding a button whose gate (or button wall) is near a teammate carrying the flag; and tick: how far a
    /// handed-over neutral flag got
    pub(crate) fn st_support_tick(&mut self) {
        // (never in a sandbox: statTrack.ts, sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let on = |t: u8| t == 1 || t == 2;
        let carriers: Vec<usize> = (0..self.players.len()).filter(|&k| { let p = &self.players[k]; p.carrying >= 0 && p.alive && p.h >= 0 && on(p.team) }).collect();
        if !carriers.is_empty() {
            let mut done: Vec<u8> = vec![];
            for fi in 0..self.feats.len() {
                if self.pressed[fi].is_empty() {
                    continue;
                }
                let f = &self.feats[fi];
                let mut spots: Vec<(f64, f64)> = f.targets.iter().filter(|&&g| matches!(self.feats[g].kind, FeatKind::Gate | FeatKind::Bwall)).map(|&g| (self.feats[g].cx, self.feats[g].cy)).collect();
                if spots.is_empty() {
                    continue;
                }
                spots.push((f.cx, f.cy));
                for &x in &self.pressed[fi].clone() {
                    // (a held button's ghost, a ball that left: statTrack.ts bumps the gone Player, whose stats were
                    // copied at the leave, so only its id in `done` counts)
                    let (xid, xteam) = (self.holder_id(x), self.holder_team(x));
                    if done.contains(&xid) || !on(xteam) {
                        continue;
                    }
                    let near = carriers.iter().any(|&c| {
                        if c == x || self.players[c].team != xteam {
                            return false;
                        }
                        let b = self.sim.body(self.players[c].h);
                        spots.iter().any(|s| js_hypot(b.px - s.0, b.py - s.1) <= SUPPORT_RANGE)
                    });
                    if !near {
                        continue;
                    }
                    done.push(xid);
                    // (a tick count the players list doesn't read: no mark, msgs.rs ExtCell)
                    if x < super::GHOST {
                        self.players[x].ext.quiet().stats.support_ticks += 1;
                    }
                }
            }
        }
        if !self.nf {
            return;
        }
        let mut cs = std::mem::take(&mut self.next.tracker.carries);
        for (id, c) in cs.iter_mut() {
            if c.from.is_none() || c.good || c.at.is_none() {
                continue;
            }
            let Some(at) = self.idx(*id).and_then(|k| self.st_pos(k)) else { continue };
            let a = c.at.unwrap();
            c.far = c.far.max(js_hypot(at.0 - a.0, at.1 - a.1));
            if c.far >= NF_FAR {
                self.st_end_carry(c);
            }
        }
        self.next.tracker.carries = cs;
    }
    /// Room.isPreventing: by one of its own flags at home with an enemy close (any of them: a map may have several);
    /// capture the flag only (`mode !== 'ctf'`: no other mode counts it, a Hangout map with flags neither)
    pub(crate) fn is_preventing(&self, k: usize) -> bool {
        if self.map_def["mode"].as_str() != Some("ctf") || self.players[k].h < 0 {
            return false;
        }
        let team = self.players[k].team;
        let other = if team == 1 { 2 } else { 1 };
        let b = self.sim.body(self.players[k].h);
        for flag in self.flags.iter().filter(|f| f.team == team) {
            if self.carrier.iter().any(|c| c.0 == flag.fi) {
                continue;
            }
            let d2 = |x: f64, y: f64| (x - flag.cx) * (x - flag.cx) + (y - flag.cy) * (y - flag.cy);
            if d2(b.px, b.py) > 9.0 {
                continue;
            }
            if self.players.iter().any(|o| o.team == other && o.alive && o.h >= 0 && { let ob = self.sim.body(o.h); d2(ob.px, ob.py) < 36.0 }) {
                return true;
            }
        }
        false
    }
    /// the per-tick counts (time played, carrying, preventing)
    pub(crate) fn st_play_tick(&mut self, k: usize) {
        if !self.counting() || self.players[k].team == 0 {
            return;
        }
        let prevent = self.players[k].alive && self.is_preventing(k);
        let p = &mut self.players[k];
        let alive_carrying = p.alive && p.carrying >= 0;
        // (every tick, and the players list doesn't read the counts: no mark, msgs.rs ExtCell)
        let st = &mut p.ext.quiet().stats;
        st.play_ticks += 1;
        if alive_carrying {
            st.hold_ticks += 1;
        }
        if prevent {
            st.prevent_ticks += 1;
        }
    }
    /// StatTracker.end: whoever still carries kept their flag
    pub(crate) fn st_end(&mut self) {
        for p in self.players.iter_mut() {
            // (spare balls are nobody: spares.rs)
            if p.carrying >= 0 && (p.team == 1 || p.team == 2) && !p.spare {
                p.ext.stats.kept += 1;
            }
        }
    }
    /// rating.ts rate for the players on teams: each one's score, offense, defense and support
    pub(crate) fn ratings(&self) -> Vec<(u8, [i64; 4])> {
        let playing: Vec<&Player> = self.players.iter().filter(|p| p.team != 0 && !p.spare).collect();
        let game_min = self.tick.saturating_sub(self.next.game_start) as f64 / 60.0 / 60.0;
        let mut out: Vec<(u8, [i64; 4])> = playing.iter().map(|p| (p.id, [0; 4])).collect();
        let ok: Vec<&&Player> = playing.iter().filter(|p| { let m = p.ext.stats.play_ticks as f64 / 60.0 / 60.0; m >= 0.5 && game_min > 0.0 && m / game_min >= 0.15 }).collect();
        if ok.is_empty() {
            return out;
        }
        let rows: Vec<(u8, [f64; 11])> = ok.iter().map(|p| {
            let s = &p.ext.stats;
            let m = s.play_ticks as f64 / 60.0 / 60.0;
            (p.id, [
                s.captures as f64 / m,
                s.hold_ticks as f64 / 60.0 / m,
                s.prevent_ticks as f64 / 60.0 / m,
                s.returns as f64 / m,
                if s.grabs > 0 { s.captures as f64 / s.grabs as f64 } else { 0.0 },
                if s.pops > 0 { s.tags as f64 / s.pops as f64 } else { 0.0 },
                (s.tags as f64 - s.returns as f64) / m,
                s.assists as f64 / m,
                s.blocks as f64 / m,
                s.support_ticks as f64 / 60.0 / m,
                s.good_handoffs as f64 / m,
            ])
        }).collect();
        let mean_std = |v: &[f64]| {
            let n = if v.is_empty() { 1.0 } else { v.len() as f64 };
            let mean = v.iter().fold(0.0, |a, b| a + b) / n;
            let std = (v.iter().fold(0.0, |a, b| a + (b - mean).powi(2)) / n).sqrt();
            (mean, std)
        };
        let st: Vec<(f64, f64)> = (0..11).map(|k| mean_std(&rows.iter().map(|r| r.1[k]).collect::<Vec<_>>())).collect();
        let z = |x: f64, m: (f64, f64)| if m.1 > 0.0 { (x - m.0) / m.1 } else { 0.0 };
        let nf = self.nf;
        let raw: Vec<(u8, f64, f64, f64, f64)> = rows.iter().map(|(id, r)| {
            let off = 20.0 * z(r[0], st[0]) + 38.0 * z(r[1], st[1]) + 42.0 * z(r[4], st[4]) + if nf { 20.0 * z(r[10], st[10]) } else { 0.0 };
            let def = 18.0 * z(r[5], st[5]) + 34.0 * z(r[3], st[3]) + 40.0 * z(r[2], st[2]) + 8.0 * z(r[6], st[6]);
            let sup = 40.0 * z(r[7], st[7]) + 30.0 * z(r[8], st[8]) + 30.0 * z(r[9], st[9]);
            let strong = 2.0 / 3.0;
            let all = (if off > def { off * strong + def / 3.0 } else if def > off { off / 3.0 + def * strong } else { (off + def) / 2.0 }) + sup / 5.0;
            (*id, off, def, sup, all)
        }).collect();
        let so = mean_std(&raw.iter().map(|r| r.1).collect::<Vec<_>>());
        let sd = mean_std(&raw.iter().map(|r| r.2).collect::<Vec<_>>());
        let ss = mean_std(&raw.iter().map(|r| r.3).collect::<Vec<_>>());
        let sa = mean_std(&raw.iter().map(|r| r.4).collect::<Vec<_>>());
        let scale = |x: f64, m: (f64, f64)| js_round(if m.1 > 0.0 { (x - m.0) / m.1 * 20.0 + 50.0 } else { 50.0 }) as i64;
        for r in raw {
            if let Some(o) = out.iter_mut().find(|o| o.0 == r.0) {
                o.1 = [scale(r.4, sa), scale(r.1, so), scale(r.2, sd), scale(r.3, ss)];
            }
        }
        out
    }
    /// the 'stats' message's rows (sendStats)
    pub fn stats_json(&self) -> Value {
        let rated = self.ratings();
        // (Eggball only: not Frisbee or Basketball, whose rows stay as they were)
        let egg = self.eggs.egg.as_ref().map_or(false, |e| !e.disc && !e.hoop);
        Value::Array(self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| {
            let s = &p.ext.stats;
            let r = rated.iter().find(|x| x.0 == p.id).map_or([0; 4], |x| x.1);
            let mut row = json!([p.id, r[0], s.captures, s.grabs, s.tags, s.pops, s.returns, s.hold_ticks / 60, s.prevent_ticks / 60, r[1], r[2], if p.bot.is_some() { -1 } else { p.ext.ping as i64 }, s.drops, s.powerups, s.play_ticks / 60, s.banks, r[3], s.assists]);
            // (Eggball only: takeaways, turnovers, and the side's hold in seconds for usage, beside the hold's at 7)
            if egg {
                for n in [s.takeaways, s.turnovers, s.team_hold_ticks / 60] {
                    row.as_array_mut().unwrap().push(json!(n));
                }
            }
            row
        }).collect())
    }
}
