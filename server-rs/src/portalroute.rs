use super::*;

pub(crate) const ROUTE_TEAM: u8 = 1;
pub(crate) const ROUTE_TURN: u8 = 2;
pub(crate) const ROUTE_PLAYER: u8 = 3;
/// slots are 0 to SLOT_CAP - 1 in the room, a restore and the page (portalRoute.ts SLOT_CAP) alike: a team holds at most
/// 48 balls (HANGOUT_TEAM_MAX 24 seats, MAP_BALL_MAX 16 map balls, SPARE_MAX 8 spares), so a lowest free never reaches
/// it; a rejoin's or a checkpoint's slot at or past it is replaced by the lowest free
pub(crate) const SLOT_CAP: u8 = 64;
/// routing needs 2 to 8 exits (the room plays any other count by weight; the map check refuses 9 or more)
pub(crate) const ROUTE_MAX: usize = 8;

/// a portalRoute value's code: 0 none (by weight)
pub(crate) fn code(v: &Value) -> u8 {
    match v.as_str() {
        Some("team") => ROUTE_TEAM,
        Some("turn") => ROUTE_TURN,
        Some("player") => ROUTE_PLAYER,
        _ => 0,
    }
}

/// the custom map check (rotations.rs playable_as; rustCustom.ts rustPortalRouteOk): an object of at most 256 entries,
/// each "x,y" (whole numbers 0 to 9999) to "team", "turn" or "player", each such portal's distinct oneWay trips at most
/// ROUTE_MAX. Any mode's map may carry one (a tag in Infection or freeze tag does not move a live ball's exit).
/// A layered map never gets here (layers.rs MAP_KEYS leaves it out)
pub(crate) fn map_ok(def: &Value) -> bool {
    let Some(o) = def["portalRoute"].as_object() else { return false };
    if o.len() > 256 {
        return false;
    }
    let ow = def["oneWay"].as_array().cloned().unwrap_or_default();
    o.iter().all(|(k, v)| {
        let Some((x, y)) = cell_key(k) else { return false };
        if code(v) == 0 {
            return false;
        }
        let mut seen: Vec<(i64, i64, i64)> = vec![];
        for t in &ow {
            let (a, b) = (&t[0], &t[1]);
            if a[0].as_i64() != Some(x) || a[1].as_i64() != Some(y) || a[2].as_i64().unwrap_or(0) != 0 {
                continue;
            }
            // (an exit's cell is whole numbers within 1e9, the third (layer) absent or one: a huge or fractional number is
            // refused here and by rustCustom.ts rustPortalRouteOk alike, JSON's doubles and i64 part ways past 2^53)
            let c = |v: &Value, absent: Option<i64>| match v {
                Value::Null => absent,
                v => v.as_i64().filter(|n| n.abs() <= 1_000_000_000),
            };
            let (Some(d0), Some(d1), Some(d2)) = (c(&b[0], None), c(&b[1], None), c(&b[2], Some(0))) else { return false };
            let d = (d0, d1, d2);
            if !seen.contains(&d) {
                seen.push(d);
            }
        }
        seen.len() <= ROUTE_MAX
    })
}

/// "x,y" of whole numbers 0 to 9999, no signs, spaces or leading zeros
fn cell_key(k: &str) -> Option<(i64, i64)> {
    let (a, b) = k.split_once(',')?;
    let n = |s: &str| -> Option<i64> {
        if s.is_empty() || s.len() > 4 || !s.bytes().all(|c| c.is_ascii_digit()) || (s.len() > 1 && s.starts_with('0')) {
            return None;
        }
        s.parse().ok()
    };
    Some((n(a)?, n(b)?))
}

/// Team's exit for a team index (the room's public team, 1 to 4) at a portal of n exits: team - 1, wrapping past the
/// exits (4 teams, 2 exits: teams 1 and 3 exit 0, 2 and 4 exit 1); no team (0, or past 4) exit 0. game/portalRoute.ts
/// routeExit the same
pub(crate) fn team_exit(team: u8, n: usize) -> usize {
    let t = team as usize;
    if (1..=4).contains(&t) { (t - 1) % n } else { 0 }
}

/// a ball that can ride a portal holds a slot: one on a team, or a team 0 map ball (spares.rs `home`); a watcher (team
/// 0, no ball) holds none, so a watcher never moves a map ball's slot and a solo run's replay (no watchers) agrees
/// the team a ball routes by (Team and Player): its team, unless a tag moved it to another team while it lives
/// (infect.rs mode_team, ext.rpin): then the team it was placed with, until its next respawn (room.rs spawn). Set only
/// when a ball is placed or reset (a join, a new game, a respawn, a team switch, a takeover: swap_balls), so no other
/// ball can change your exit while your ball is alive, in any mode
pub(crate) fn routing_team(p: &super::Player) -> u8 {
    match p.ext.rpin {
        Some(t) if p.alive => t,
        _ => p.team,
    }
}

fn slot_holder(p: &super::Player) -> bool {
    p.team != 0 || p.ext.home.is_some()
}

impl Room {
    pub(crate) fn route_pick(&mut self, fi: usize, i: usize) -> Option<Option<usize>> {
        let f = &self.feats[fi];
        let n = f.exits.len();
        if f.route == 0 || !(2..=ROUTE_MAX).contains(&n) {
            return None;
        }
        match f.route {
            ROUTE_TEAM => Some(Some(team_exit(routing_team(&self.players[i]), n))),
            ROUTE_PLAYER => {
                self.route_slots();
                Some(Some(self.players[i].ext.slot.unwrap_or(0) as usize % n))
            }
            _ => {
                let k = self.turn_of(i, fi) as usize % n;
                self.turn_set(i, fi, k as u8 + 1);
                Some(Some(k))
            }
        }
    }
    /// a Team or Player portal the room routes: only then is a tagged live ball's routing team kept and sent
    pub(crate) fn route_has_pick(&self) -> bool {
        self.feats.iter().any(|f| (f.route == ROUTE_PLAYER || f.route == ROUTE_TEAM) && (2..=ROUTE_MAX).contains(&f.exits.len()))
    }
    /// a Player portal the room routes (2 to ROUTE_MAX exits): only then are slots kept and sent
    pub(crate) fn route_has_player(&self) -> bool {
        self.feats.iter().any(|f| f.route == ROUTE_PLAYER && (2..=ROUTE_MAX).contains(&f.exits.len()))
    }
    /// Player slots settled (each tick's start, a join's end, a Player trip): a ball whose slot is for its team and held
    /// by no ball before it in the list keeps it; a ball on a new team, a new ball, a rejoin or a carried ball takes the
    /// slot it asks back (slot_want) when that is free and under SLOT_CAP, else the lowest its team does not hold, in list
    /// order. A ball that keeps its slot is never moved (another's leave frees a slot and nothing more). Team 0 map balls
    /// are one group like a team; watchers hold none (slot_holder). Only on a map with a Player portal; nothing reads `seed` or `random()`
    pub(crate) fn route_slots(&mut self) {
        if !self.route_has_player() {
            return;
        }
        let mut held: Vec<(u8, u8)> = Vec::with_capacity(self.players.len());
        let mut todo: Vec<usize> = vec![];
        let mut gone: Vec<usize> = vec![];
        for (i, p) in self.players.iter().enumerate() {
            if !slot_holder(p) {
                if p.ext.slot.is_some() || p.ext.slot_want.is_some() {
                    gone.push(i);
                }
                continue;
            }
            let rt = routing_team(p);
            match p.ext.slot {
                Some(s) if p.ext.slot_team == rt && p.ext.slot_want.is_none() && !held.contains(&(rt, s)) => held.push((rt, s)),
                _ => todo.push(i),
            }
        }
        for i in gone {
            let e = &mut self.players[i].ext;
            e.slot = None;
            e.slot_want = None;
        }
        for i in todo {
            let team = routing_team(&self.players[i]);
            let want = self.players[i].ext.slot_want.filter(|s| *s < SLOT_CAP && !held.contains(&(team, *s)));
            let s = want.unwrap_or_else(|| (0..SLOT_CAP).find(|s| !held.contains(&(team, *s))).unwrap_or(SLOT_CAP - 1));
            held.push((team, s));
            let e = &self.players[i].ext;
            if e.slot != Some(s) || e.slot_team != team || e.slot_want.is_some() {
                let changed = e.slot != Some(s) || e.slot_team != team;
                let e = &mut self.players[i].ext;
                e.slot_want = None;
                if changed {
                    e.slot = Some(s);
                    e.slot_team = team;
                }
            }
        }
    }
    /// a new game (reset_game): every team's slots 0, 1, 2 in the room's list order; a leaver's asked-back slot gone
    fn route_renumber(&mut self) {
        if !self.route_has_player() {
            // (a map with no Player portal: no slots, the list as before)
            for p in self.players.iter_mut() {
                if p.ext.slot.is_some() || p.ext.slot_want.is_some() {
                    p.ext.slot = None;
                    p.ext.slot_want = None;
                    self.pl_cache.ok = false;
                }
            }
            return;
        }
        self.pl_cache.ok = false;
        let mut next: Vec<(u8, u8)> = vec![];
        for p in self.players.iter_mut() {
            if !slot_holder(p) {
                if p.ext.slot.is_some() || p.ext.slot_want.is_some() {
                    p.ext.slot = None;
                    p.ext.slot_want = None;
                }
                continue;
            }
            let rt = routing_team(p);
            let s = match next.iter_mut().find(|x| x.0 == rt) {
                Some(x) => {
                    x.1 += 1;
                    x.1
                }
                None => {
                    next.push((rt, 0));
                    0
                }
            };
            if p.ext.slot != Some(s) || p.ext.slot_team != rt || p.ext.slot_want.is_some() {
                let e = &mut p.ext;
                if e.slot != Some(s) || e.slot_team != rt {
                    e.slot = Some(s);
                    e.slot_team = rt;
                }
                e.slot_want = None;
            }
        }
        for l in self.seats.recent_left.iter_mut() {
            l.1.slot = None;
        }
    }
    /// player i's count at Turn portal fi (0: no trip there this game)
    pub(crate) fn turn_of(&self, i: usize, fi: usize) -> u8 {
        self.players[i].ext.turns.iter().find(|t| t.0 as usize == fi).map_or(0, |t| t.1)
    }
    /// (the players list never reads it: no mark, msgs.rs ExtCell)
    fn turn_set(&mut self, i: usize, fi: usize, c: u8) {
        let ts = &mut self.players[i].ext.quiet().turns;
        match ts.iter_mut().find(|t| t.0 as usize == fi) {
            Some(t) => t.1 = c,
            None => ts.push((fi as u32, c)),
        }
    }
    /// a new game (reset_game): every ball's counts back to 0, a leaver's too
    pub(crate) fn route_new_game(&mut self) {
        for p in self.players.iter_mut() {
            if !p.ext.turns.is_empty() {
                p.ext.quiet().turns.clear();
            }
        }
        for l in self.seats.recent_left.iter_mut() {
            l.1.turns.clear();
        }
        // (the list written again when slots come or go: a map that gained or lost a Player portal shows or drops `sl`)
        self.route_renumber();
    }
    /// the init's feature state `c` of Turn portal fi: [ball id, count] for each ball with a count there, in the
    /// room's player order; None when there is none
    pub(crate) fn turns_wire(&self, fi: usize) -> Option<Value> {
        if self.feats[fi].route != ROUTE_TURN {
            return None;
        }
        let v: Vec<Value> = self.players.iter().filter_map(|p| p.ext.turns.iter().find(|t| t.0 as usize == fi).filter(|t| t.1 != 0).map(|t| serde_json::json!([p.id, t.1]))).collect();
        (!v.is_empty()).then_some(Value::Array(v))
    }
    /// a carried ball's counts (the checkpoint's `tn`, [portal, count] pairs), as this room takes them: Turn portals
    /// only, a count of 1 to its exits, each portal once, at most ROUTE_MAX * 32 entries; anything else left out
    pub(crate) fn turns_of(&self, v: &Value) -> Vec<(u32, u8)> {
        let mut out: Vec<(u32, u8)> = vec![];
        for e in v.as_array().map_or(&[][..], |a| &a[..a.len().min(256)]) {
            let (Some(fi), Some(c)) = (e[0].as_u64(), e[1].as_u64()) else { continue };
            let Some(f) = self.feats.get(fi.min(u32::MAX as u64) as usize) else { continue };
            if f.route != ROUTE_TURN || c == 0 || c > f.exits.len() as u64 || out.iter().any(|t| t.0 as u64 == fi) {
                continue;
            }
            out.push((fi as u32, c as u8));
        }
        out
    }
}
