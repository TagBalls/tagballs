//! Tethers (shared/tether.ts; room.ts tetherTick, tetherPress, tetherBotKeys, tie, untie, syncTethers; physics.ts
//! ropes, tetherPull): an elastic rope between two teammates. The mode is the host's rule (rules.ts tether: 1 off,
//! 2 optional, 3 locked), else the map's own (MapDef.tether), else off.
//! - Optional: the Tether key ropes you to the nearest free teammate within TETHER.reach on your floor, or lets go; a
//!   rope breaks at a pop or past TETHER.snap.
//! - Locked: teammates roped in pairs (tether.ts lockedPairs: kept pairs first, then people before bots, by join), the
//!   odd person given a "buddy" bot while bots are on (seat filling never counts buddies).
//! - The rope (before the step, after the slings): slack to TETHER.rest, a damped spring to TETHER.max, taut there,
//!   reeling in past it, nothing past TETHER.snap; each ball moves by its share of the masses, one a sticky wall holds
//!   (a gravity map's grip) not at all.
//! - Bots near the end of their rope head for their partner (tetherBotKeys, on the brain's keys). The brain's copy of
//!   the room has the rules but not the ropes (the state carries no pairs), so a bot doesn't plan for its rope beyond
//!   that: it plays a little worse roped, never refused.
use super::*;

/// constants.ts TETHER
const T_REST: f64 = 3.0;
const T_MAX: f64 = 6.0;
const T_SNAP: f64 = 9.0;
const T_REACH: f64 = 5.0;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Mode {
    Off,
    Optional,
    Locked,
}

/// the room's: Room.tetherOf (a Map: [a, b] both ways, in its insertion order), tetherFlat and the map its world was
/// given them on (tetherWorld), buddies
#[derive(Clone, Debug, Default)]
pub struct Tethers {
    pub of: Vec<(u8, u8)>,
    pub flat: Vec<u8>,
    pub gen: u64,
    pub buddies: usize,
}
impl Tethers {
    fn get(&self, a: u8) -> Option<u8> {
        self.of.iter().find(|x| x.0 == a).map(|x| x.1)
    }
    fn set(&mut self, a: u8, b: u8) {
        match self.of.iter_mut().find(|x| x.0 == a) {
            Some(x) => x.1 = b,
            None => self.of.push((a, b)),
        }
    }
    fn delete(&mut self, a: u8) {
        self.of.retain(|x| x.0 != a);
    }
    pub fn has(&self, a: u8) -> bool {
        self.of.iter().any(|x| x.0 == a)
    }
}

/// tether.ts PairMember
#[derive(Clone, Debug)]
struct Member {
    id: u8,
    team: u8,
    bot: bool,
    buddy: bool,
    joined: u32,
}
/// tether.ts lockedPairs: the pairs (each [low, high], by their first id) and the odd ones out
fn locked_pairs(members: &[Member], keep: &Tethers) -> (Vec<(u8, u8)>, Vec<Member>) {
    let by = |id: u8| members.iter().find(|m| m.id == id);
    let mut pairs: Vec<(u8, u8)> = vec![];
    let mut done: Vec<u8> = vec![];
    for &(a, b) in &keep.of {
        if done.contains(&a) || done.contains(&b) {
            continue;
        }
        let (Some(ma), Some(mb)) = (by(a), by(b)) else { continue };
        if ma.team != mb.team || ma.buddy || mb.buddy || keep.get(b) != Some(a) {
            continue;
        }
        pairs.push(if a < b { (a, b) } else { (b, a) });
        done.push(a);
        done.push(b);
    }
    let mut odd: Vec<Member> = vec![];
    let rank = |m: &Member| if m.buddy { 2 } else if m.bot { 1 } else { 0 };
    let mut teams: Vec<u8> = vec![];
    for m in members {
        if !teams.contains(&m.team) {
            teams.push(m.team);
        }
    }
    for team in teams {
        let order = |x: &&Member, y: &&Member| rank(x).cmp(&rank(y)).then(x.joined.cmp(&y.joined)).then(x.id.cmp(&y.id));
        let mut free: Vec<&Member> = members.iter().filter(|m| m.team == team && !done.contains(&m.id) && !m.buddy).collect();
        free.sort_by(order);
        let mut buds: Vec<&Member> = members.iter().filter(|m| m.team == team && !done.contains(&m.id) && m.buddy).collect();
        buds.sort_by(order);
        let tie = |pairs: &mut Vec<(u8, u8)>, x: &Member, y: &Member| pairs.push(if x.id < y.id { (x.id, y.id) } else { (y.id, x.id) });
        let mut i = 0;
        while i + 1 < free.len() {
            tie(&mut pairs, free[i], free[i + 1]);
            i += 2;
        }
        let mut left = if free.len() % 2 == 1 { Some(free[free.len() - 1]) } else { None };
        if left.map_or(false, |l| !l.bot) && !buds.is_empty() {
            let b = buds.remove(0);
            tie(&mut pairs, left.unwrap(), b);
            left = None;
        }
        if let Some(l) = left {
            odd.push(l.clone());
        }
        odd.extend(buds.into_iter().cloned());
    }
    pairs.sort_by_key(|p| p.0);
    (pairs, odd)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.tetherMode
    pub(crate) fn tether_mode(&self) -> Mode {
        let v = if self.is_private { rules::value(&self.settings["rules"], "tether") } else { 0.0 };
        match v as i64 {
            1 => Mode::Off,
            2 => Mode::Optional,
            3 => Mode::Locked,
            _ => match self.map_def["tether"].as_str() {
                Some("optional") => Mode::Optional,
                Some("locked") => Mode::Locked,
                _ => Mode::Off,
            },
        }
    }
    fn tie(&mut self, a: u8, b: u8) {
        self.tth.set(a, b);
        self.tth.set(b, a);
        self.events.push(Event::Json(format!("{{\"k\":\"tether\",\"a\":{a},\"b\":{b},\"on\":true}}")));
    }
    pub(crate) fn untie(&mut self, a: u8) {
        let Some(b) = self.tth.get(a) else { return };
        self.tth.delete(a);
        if self.tth.get(b) == Some(a) {
            self.tth.delete(b);
        }
        self.events.push(Event::Json(format!("{{\"k\":\"tether\",\"a\":{a},\"b\":{b},\"on\":false}}")));
    }
    /// Room.syncTethers: the pairs ([a, b] with a < b, by a) to the world and the state when they change (a new map's
    /// world needs them too)
    pub(crate) fn sync_tethers(&mut self) {
        let mut pairs: Vec<(u8, u8)> = self.tth.of.iter().copied().filter(|&(a, b)| a < b && self.tth.get(b) == Some(a)).collect();
        pairs.sort_by_key(|p| p.0);
        let flat: Vec<u8> = pairs.iter().flat_map(|&(a, b)| [a, b]).collect();
        if flat == self.tth.flat && self.tth.gen == self.next.map_gen {
            return;
        }
        self.tth.flat = flat;
        self.tth.gen = self.next.map_gen;
    }
    /// Room.removePlayer's first step: their rope goes with them
    pub(crate) fn tether_leave(&mut self, i: usize) {
        let id = self.players[i].id;
        if self.tth.has(id) {
            self.untie(id);
            self.sync_tethers();
        }
    }
    /// Room.swapBalls' part: ropes on either let go
    pub(crate) fn tether_swapped(&mut self, a: u8, b: u8) {
        if self.tth.has(a) || self.tth.has(b) {
            self.untie(a);
            self.untie(b);
            self.sync_tethers();
        }
    }
    fn tm_xy(&self, i: usize) -> (f64, f64) {
        let b = self.sim.body(self.players[i].h);
        (b.px, b.py)
    }
    /// Room.tetherTick, each tick before the inputs: ropes that can't stay go, Locked pairs everyone (a buddy bot for the
    /// odd person while bots are on), and the pairs to the world
    pub(crate) fn tether_tick(&mut self) {
        let mode = self.tether_mode();
        if mode == Mode::Off && self.tth.of.is_empty() && self.tth.flat.is_empty() && self.tth.buddies == 0 {
            return;
        }
        for (a, b) in self.tth.of.clone() {
            if a > b && self.tth.get(b) == Some(a) {
                continue;
            }
            let (ia, ib) = (self.idx(a), self.idx(b));
            let mut go = mode == Mode::Off || ia.is_none() || ib.is_none() || {
                let (pa, pb) = (&self.players[ia.unwrap()], &self.players[ib.unwrap()]);
                pa.team != pb.team || pa.team == 0
            };
            if !go && mode == Mode::Optional {
                let (ia, ib) = (ia.unwrap(), ib.unwrap());
                let (pa, pb) = (&self.players[ia], &self.players[ib]);
                go = !pa.alive || !pb.alive || pa.h < 0 || pb.h < 0 || {
                    let ((ax, ay), (bx, by)) = (self.tm_xy(ia), self.tm_xy(ib));
                    (ax - bx) * (ax - bx) + (ay - by) * (ay - by) > T_SNAP * T_SNAP
                };
            }
            if go {
                self.untie(a);
            }
        }
        if mode == Mode::Locked {
            let members: Vec<Member> = self.players.iter().filter(|p| p.team != 0 && !p.spare).map(|p| Member { id: p.id, team: p.team, bot: p.bot.is_some(), buddy: p.tm.buddy, joined: p.joined }).collect();
            let (pairs, odd) = locked_pairs(&members, &self.tth);
            let want = |a: u8| pairs.iter().find_map(|&(x, y)| if x == a { Some(y) } else if y == a { Some(x) } else { None });
            for (a, b) in self.tth.of.clone() {
                if want(a) != Some(b) {
                    self.untie(a);
                }
            }
            for &(a, b) in &pairs {
                if self.tth.get(a) != Some(b) {
                    self.tie(a, b);
                }
            }
            let bots_on = if self.is_private { self.private_bots } else { !self.next.bots_off };
            for m in odd {
                let Some(i) = self.idx(m.id) else { continue };
                if self.players[i].tm.buddy {
                    self.remove_player(i);
                } else if self.players[i].bot.is_none() && bots_on && self.phase != PHASE_ENDED {
                    let name = self.bot_name();
                    if let Some(b) = self.add_bot(m.team, &name).and_then(|id| self.idx(id)) {
                        self.players[b].tm.buddy = true;
                        self.tth.buddies += 1;
                    }
                }
            }
        } else if self.tth.buddies > 0 {
            while let Some(i) = self.players.iter().position(|p| p.tm.buddy) {
                self.remove_player(i);
            }
        }
        self.tth.buddies = self.players.iter().filter(|p| p.tm.buddy).count();
        self.sync_tethers();
    }
    /// Room.tetherPress (Optional): let go, or rope yourself to the nearest teammate within TETHER.reach on your floor
    /// who isn't roped
    pub(crate) fn tether_press(&mut self, i: usize) {
        let p = &self.players[i];
        if self.tether_mode() != Mode::Optional || p.team == 0 || self.phase == PHASE_ENDED {
            return;
        }
        if (self.tick as i64) - p.tm.tether_at.unwrap_or(-1_000_000_000) < 10 {
            return;
        }
        self.players[i].tm.tether_at = Some(self.tick as i64);
        let id = self.players[i].id;
        if self.tth.has(id) {
            self.untie(id);
            return self.sync_tethers();
        }
        if !self.players[i].alive || self.players[i].h < 0 {
            return;
        }
        let q = self.tm_xy(i);
        let (mut best, mut bd) = (None, T_REACH * T_REACH);
        for k in 0..self.players.len() {
            let o = &self.players[k];
            if k == i || o.team != self.players[i].team || !o.alive || o.h < 0 || self.tth.has(o.id) || self.floor_of(k) != self.floor_of(i) {
                continue;
            }
            let (ox, oy) = self.tm_xy(k);
            let d = (ox - q.0) * (ox - q.0) + (oy - q.1) * (oy - q.1);
            if d <= bd {
                bd = d;
                best = Some(o.id);
            }
        }
        let Some(b) = best else {
            self.events.push(Event::Json(format!("{{\"k\":\"tetherMiss\",\"id\":{id}}}")));
            return;
        };
        self.tie(id, b);
        self.sync_tethers();
    }
    /// what Room.tetherBotKeys needs for each roped bot: its id, where it and its partner are (both alive)
    pub(crate) fn tether_bot_spots(&self) -> Vec<(u8, (f64, f64), (f64, f64))> {
        if self.tth.of.is_empty() {
            return vec![];
        }
        let mut out = vec![];
        for (i, p) in self.players.iter().enumerate() {
            let Some(o) = self.tth.get(p.id).and_then(|b| self.idx(b)) else { continue };
            if p.bot.is_none() || !p.alive || p.h < 0 || !self.players[o].alive || self.players[o].h < 0 {
                continue;
            }
            out.push((p.id, self.tm_xy(i), self.tm_xy(o)));
        }
        out
    }
    /// physics.ts ropes, before the step (after the slings): each pair on one floor pulled by its rope
    pub(crate) fn tether_ropes(&mut self) {
        if self.tth.flat.len() < 2 || self.tth.gen != self.next.map_gen {
            return;
        }
        let flat = self.tth.flat.clone();
        for pr in flat.chunks(2) {
            let (Some(a), Some(b)) = (self.idx(pr[0]), self.idx(pr[1])) else { continue };
            if !self.players[a].alive || self.players[a].h < 0 || !self.players[b].alive || self.players[b].h < 0 || !self.floors_meet(a, b) {
                continue;
            }
            self.tether_pull(a, b);
        }
    }
    /// physics.ts tetherPull
    fn tether_pull(&mut self, a: usize, b: usize) {
        let (ha, hb) = (self.players[a].h, self.players[b].h);
        let ((ax, ay, vax, vay), (bx, by, vbx, vby)) = { let (p, q) = (self.sim.body(ha), self.sim.body(hb)); ((p.px, p.py, p.vx, p.vy), (q.px, q.py, q.vx, q.vy)) };
        let (dx, dy) = (bx - ax, by - ay);
        let d = js_hypot(dx, dy);
        if d <= T_REST || d > T_SNAP {
            return;
        }
        let (nx, ny) = (dx / d, dy / d);
        let held = |k: usize| self.players[k].gj.anchor && !self.airborne(k);
        let wa = if held(a) { 0.0 } else { 1.0 / self.players[a].mass.max(1e-6) };
        let wb = if held(b) { 0.0 } else { 1.0 / self.players[b].mass.max(1e-6) };
        let w = wa + wb;
        if w <= 0.0 {
            return;
        }
        let apart = (vbx - vax) * nx + (vby - vay) * ny;
        let mut dv = (TETHER_SPRING * (d.min(T_MAX) - T_REST) + TETHER_DAMPING * apart) * sim::DT;
        let most = if d < T_MAX { (T_MAX - d) / sim::DT } else { -(TETHER_REEL.min((d - T_MAX) * TETHER_BIAS)) };
        if apart - dv > most {
            dv = apart - most;
        }
        if !(dv > 0.0) {
            return;
        }
        let (ka, kb) = ((dv * wa) / w, (dv * wb) / w);
        if ka != 0.0 {
            self.sim.set_velocity(ha, vax + nx * ka, vay + ny * ka);
        }
        if kb != 0.0 {
            self.sim.set_velocity(hb, vbx - nx * kb, vby - ny * kb);
        }
    }
    /// the state's tethers
    #[cfg(any(test, feature = "send-check"))]
    pub(crate) fn tether_state(&self, s: &mut Value) {
        if !self.tth.flat.is_empty() {
            s["tethers"] = serde_json::json!(self.tth.flat);
        }
    }
}

/// Room.tetherBotKeys: a roped bot near the end of its rope (from 0.85 of TETHER.max to TETHER.snap) that would pull
/// away heads for its partner instead (side-view: only left and right, up for a partner well above)
pub fn tether_bot_keys(keys: u32, a: (f64, f64), b: (f64, f64), grav: bool) -> u32 {
    let (dx, dy) = (b.0 - a.0, b.1 - a.1);
    let d = js_hypot(dx, dy);
    if d < T_MAX * 0.85 || d > T_SNAP {
        return keys;
    }
    let (nx, ny) = (dx / d, dy / d);
    let mx = (if keys & 8 != 0 { 1.0 } else { 0.0 }) - (if keys & 4 != 0 { 1.0 } else { 0.0 });
    let my = (if keys & 2 != 0 { 1.0 } else { 0.0 }) - (if keys & 1 != 0 { 1.0 } else { 0.0 });
    if mx * nx + (if grav { 0.0 } else { my * ny }) > 0.0 {
        return keys;
    }
    let mut k = keys & 16;
    if nx > 0.3 {
        k |= 8;
    } else if nx < -0.3 {
        k |= 4;
    }
    if grav {
        if ny < -0.6 {
            k |= 1;
        }
    } else if ny > 0.3 {
        k |= 2;
    } else if ny < -0.3 {
        k |= 1;
    }
    k
}

#[cfg(test)]
mod tests {
    use super::*;
    fn m(id: u8, team: u8, bot: bool, buddy: bool, joined: u32) -> Member {
        Member { id, team, bot, buddy, joined }
    }
    /// lockedPairs as tether.ts: people before bots, by join; a buddy only for a person; kept pairs stay
    #[test]
    fn locked_pairs_as_tether_ts() {
        let none = Tethers::default();
        let (p, o) = locked_pairs(&[m(1, 1, false, false, 5), m(2, 1, true, false, 1), m(3, 1, false, false, 9), m(4, 2, false, false, 0)], &none);
        assert_eq!(p, vec![(1, 3)]);
        assert_eq!(o.iter().map(|x| x.id).collect::<Vec<_>>(), vec![2, 4]);
        let (p, o) = locked_pairs(&[m(1, 1, false, false, 5), m(7, 1, true, true, 9)], &none);
        assert_eq!((p, o.len()), (vec![(1, 7)], 0));
        let keep = Tethers { of: vec![(3, 2), (2, 3)], ..Default::default() };
        let (p, o) = locked_pairs(&[m(1, 1, false, false, 1), m(2, 1, true, false, 2), m(3, 1, false, false, 3)], &keep);
        assert_eq!(p, vec![(2, 3)]);
        assert_eq!(o.iter().map(|x| x.id).collect::<Vec<_>>(), vec![1]);
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/../src/shared/constants.ts")).unwrap();
        assert!(src.contains("export const TETHER = {\n  rest: 3,\n  max: 6,\n  snap: 9,\n  spring: 6,\n  damping: 1.5,\n  bias: 10,\n  reel: 4,\n  reach: 5,\n} as const;"));
    }
}
