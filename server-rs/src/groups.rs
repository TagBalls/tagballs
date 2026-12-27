//! Groups in a public game, as the Node room host plays them (host.ts connect with World's `group-seat`, groups.ts
//! seat, room.ts groupTag, groupCodes, makeHost, groupEnds, the ranked rule "groups never play ranked" and remixSides'
//! groups): a member joining with `?group=<code>` is seated where World says (team, a guest's group name, the leader),
//! tagged with the group's number in this game (and a public group's name and code), shown in the players list, kept
//! together when fresh teams are mixed, and listed in the game's record (`groups`). The leader may end a public game
//! only their group plays (it counts for nobody) and turn bots off at once. A private game's parts (the host's
//! settings, co-hosts, start) are custom games' (another port).
use super::Room;
use serde_json::{json, Value};

/// a player's group in this game (Player.group: { n, name?, code? }) and whether they came in as its leader
#[derive(Clone, Debug, Default)]
pub struct PGroup {
    pub n: u32,
    /// a public group's title and code (groups.ts seat's `open`)
    pub open: Option<(String, String)>,
    pub lead: bool,
    /// group-hold: World sent them to watch for want of a seat (GroupSeat wait); held, with their group's hold (its
    /// first tick here: Hold.since), until the hold is over (group_hold_tick)
    pub wait: Option<u32>,
    /// group-hold: let go of the hold, first in the room's lines until seated
    pub first: bool,
}

/// group-hold: the longest a group's hold keeps seats for the members World seated (the page's lib/groupWait.ts
/// HOLD_MS, 30 s), from its first member held in this game
pub const GROUP_HOLD_TICKS: u32 = 1800;
/// group-hold: the most members World may say it seated (a group's size, GROUP_MAX, with room to spare)
pub const GROUP_SEATED_MAX: u32 = 64;
/// group-hold: a player's own move into a seat a hold keeps (msgs.rs set_team_as)
pub const HELD_SEAT_LINE: &str = "That seat is held for a player on the way.";

/// group-hold: one group's hold in this game: from its first member World sent to watch, once. It keeps
/// at most `seated` less the group's members already on a team (the members World seated still on the way), and ends
/// at GROUP_HOLD_TICKS from `since`, once those are in, once every team is full of people, or once none of its members
/// is held here; a later member, or a member back after a reload, joins it and never starts or lengthens it
#[derive(Clone, Debug, Default)]
pub struct Hold {
    /// the group's code ("" for a member with none: tests) and its number here (Player.group.n)
    pub code: String,
    pub n: u32,
    pub since: u32,
    /// how many members World seated in this game (GroupSeat wait)
    pub seated: u32,
    pub over: bool,
}

/// the room's: each group's number here (Room.groupNums, a Map's order), and this game's "a group is playing" mark
#[derive(Default)]
pub struct Groups {
    nums: Vec<(String, u32)>,
    /// (Room.rk.group) a group played this game: not ranked
    pub rk: bool,
    /// group-hold: each group's hold in this game, over or not (a game's reset forgets the ones over)
    pub holds: Vec<Hold>,
    /// group-hold: the ticks this game some seat here was held, by any group's hold; at
    /// GROUP_HOLD_TICKS every hold is over and no new one starts until the next game (holds of several groups never
    /// chain past 30 s); and the tick it was last counted to while seats were held
    pub held_used: u32,
    pub held_last: Option<u32>,
    /// group-hold: the tick of the last game's reset (0: the room's start); a game that lasted under
    /// GROUP_HOLD_TICKS from it keeps held_used at the next reset, so a chain of short games shares one 30 s
    pub reset_at: u32,
}

/// World's `group-seat` answer (groups.ts GroupSeat), the parts a public game reads
#[derive(Clone, Debug, Default)]
pub struct GroupSeat {
    /// 0 to watch, 1 or 2, or none (Quick Play's own pick)
    pub team: Option<u8>,
    /// a guest member's name in the group
    pub name: Option<String>,
    pub leader: bool,
    pub open: Option<(String, String)>,
    /// a private game's: a co-leader (the host's controls, custom.rs), the group's settings for the first member in
    /// (applyAsHost), start once this many are in
    pub cohost: bool,
    pub settings: Option<Value>,
    pub start: Option<u32>,
    /// group-hold: sent to watch because the group has more players than the game's seats (groups.ts start, game.waits;
    /// World says so only to a room that asks with `hold`): held, then first in the room's lines
    pub wait: bool,
    /// group-hold: how many members World seated in that game (the answer's `wait`, a count): the most seats the hold
    /// keeps (Hold.seated)
    pub seated: u32,
}

/// the answer's `seat` (null: not a member of a game the group started in this room)
pub fn parse_seat(v: &Value) -> Option<GroupSeat> {
    let s = &v["seat"];
    if !s.is_object() {
        return None;
    }
    let team = s["team"].as_u64().filter(|t| *t <= 2).map(|t| t as u8);
    let name = s["name"].as_str().map(String::from);
    let open = match (s["open"]["name"].as_str(), s["open"]["code"].as_str()) {
        (Some(n), Some(c)) => Some((n.to_string(), c.to_string())),
        _ => None,
    };
    let start = s["start"].as_f64().filter(|n| n.is_finite() && *n > 0.0).map(|n| n.min(1000.0) as u32);
    // (group-hold: `wait` is the count of members World seated, a whole number; anything else is no wait)
    let seated = s["wait"].as_u64();
    Some(GroupSeat { team, name, leader: s["leader"] == json!(true), open, cohost: s["cohost"] == json!(true), settings: s["settings"].is_object().then(|| s["settings"].clone()), start, wait: seated.is_some(), seated: seated.map_or(0, |n| n.min(GROUP_SEATED_MAX as u64) as u32) })
}

/// the join's `group` word and the member's key (host.ts: an account's u:<id>, else the page's browser id)
pub fn wanted(q: &str, user: Option<i64>, gid: Option<&str>) -> Option<(String, String)> {
    let code = q.split('&').find_map(|kv| kv.strip_prefix("group=")).filter(|c| !c.is_empty())?;
    let key = user.map(|u| format!("u:{u}")).or_else(|| gid.map(|g| format!("g:{g}")))?;
    Some((pct(code), key))
}
fn pct(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 3 <= b.len() {
            if let Ok(x) = u8::from_str_radix(std::str::from_utf8(&b[i + 1..i + 3]).unwrap_or("zz"), 16) {
                out.push(x);
                i += 3;
                continue;
            }
        }
        out.push(if b[i] == b'+' { b' ' } else { b[i] });
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.groupTag: came in with group `code` (never sent): one number per group in this game, the lowest no group
    /// here has now (groups that left give theirs up), plus a public group's name and code
    pub fn group_tag(&mut self, i: usize, code: &str, open: Option<(String, String)>) {
        let n = match self.groups.nums.iter().find(|x| x.0 == code) {
            Some(&(_, n)) => n,
            None => {
                let used: Vec<u32> = self.players.iter().filter(|p| p.ext.grp.n > 0).map(|p| p.ext.grp.n).collect();
                let mut n = 1;
                while used.contains(&n) {
                    n += 1;
                }
                self.groups.nums.retain(|x| x.1 != n);
                self.groups.nums.push((code.to_string(), n));
                n
            }
        };
        self.players[i].ext.grp.n = n;
        self.players[i].ext.grp.open = open.map(|(name, code)| (name.chars().take(60).collect(), code));
    }
    /// host.ts seatTeam: the group's team for this member of group `code`, if that team still has a seat (0: watching)
    pub fn group_team(&self, g: &GroupSeat, code: &str) -> Option<u8> {
        match g.team {
            Some(0) => Some(0),
            Some(t) if self.team_count(t, false) < self.team_size() as usize => Some(t),
            _ if self.groups.holds.iter().any(|h| h.code == code && self.hold_held(h) && self.hold_left(h) > 0) => self.emptiest_team(true),
            _ => None,
        }
    }
    pub fn group_wait(&mut self, i: usize, g: &GroupSeat) {
        if !g.wait || g.team != Some(0) || self.ranked_live() || self.lr_on() {
            return;
        }
        let t = self.tick;
        let p = &self.players[i];
        if p.bot.is_some() || p.spare || p.team != 0 || p.ext.grp.wait.is_some() {
            return;
        }
        let (id, n) = (p.id, p.ext.grp.n);
        let code = if n == 0 { String::new() } else { self.groups.nums.iter().find(|x| x.1 == n).map_or(String::new(), |x| x.0.clone()) };
        let spent = self.groups.held_used >= GROUP_HOLD_TICKS;
        let since = match self.groups.holds.iter_mut().find(|h| h.code == code) {
            Some(h) if h.over || spent => None,
            Some(h) => {
                h.n = n;
                Some(h.since)
            }
            None if spent => None,
            None => {
                self.groups.holds.push(Hold { code, n, since: t, seated: g.seated, over: false });
                Some(t)
            }
        };
        if since.is_some() && self.groups.held_last.is_none() {
            self.groups.held_last = Some(t);
        }
        let p = &mut self.players[i];
        match since {
            Some(s) => p.ext.grp.wait = Some(s),
            None => {
                p.ext.grp.first = true;
                p.waiting = true;
                self.seats.join_queue.retain(|q| *q != id);
                self.seats.join_queue.insert(0, id);
            }
        }
        self.told_watching(id, "group", 0);
    }
    /// group-hold: a member held here with a hold that is not over
    fn hold_held(&self, h: &Hold) -> bool {
        !h.over && self.players.iter().any(|p| p.team == 0 && p.bot.is_none() && p.ext.grp.wait.is_some() && p.ext.grp.n == h.n)
    }
    /// group-hold: the seats a hold still keeps: the members World seated less the group's members on a team here
    fn hold_left(&self, h: &Hold) -> usize {
        let on = if h.n == 0 { 0 } else { self.players.iter().filter(|p| p.team != 0 && p.bot.is_none() && !p.spare && p.ext.grp.n == h.n).count() };
        (h.seated as usize).saturating_sub(on)
    }
    /// group-hold: the free seats every hold here keeps for members World seated who are on the way
    pub(crate) fn held_seats(&self) -> usize {
        if self.groups.holds.iter().all(|h| h.over) {
            return 0;
        }
        self.groups.holds.iter().filter(|h| self.hold_held(h)).map(|h| self.hold_left(h)).sum()
    }
    pub(crate) fn held_seat(&self, team: u8) -> bool {
        let on_way = self.held_seats();
        team != 0 && on_way > 0 && self.team_size().saturating_sub(self.team_count(team, false)) <= on_way
    }
    /// group-hold: some seat is kept for a group's members on the way (the tests' word)
    #[cfg(test)]
    pub(crate) fn group_held(&self) -> bool {
        self.held_seats() > 0
    }
    /// every team has its seats full of people (bots and spares aside)
    pub(crate) fn teams_full_of_people(&self) -> bool {
        let size = self.team_size();
        size > 0 && (1..=self.n_teams() as u8).all(|t| self.team_count(t, false) >= size)
    }
    /// group-hold, once a second before the waiting line (room.rs): a hold is over once every team is full of people,
    /// the members World seated are all on a team, none of its members is held here, or GROUP_HOLD_TICKS from its
    /// first member held; its members are let go, each first in the line (Player.waiting, and the front of the page's
    /// line seats.join_queue, in the order they came); a member seated or gone out of the line is first no more
    pub(crate) fn group_hold_tick(&mut self) {
        if self.groups.holds.iter().all(|h| h.over) && !self.players.iter().any(|p| p.ext.grp.wait.is_some() || p.ext.grp.first) {
            return;
        }
        let (full, t) = (self.teams_full_of_people(), self.tick);
        if let Some(l) = self.groups.held_last {
            self.groups.held_used = self.groups.held_used.saturating_add(t.saturating_sub(l));
        }
        let spent = self.groups.held_used >= GROUP_HOLD_TICKS;
        let ends: Vec<bool> = self.groups.holds.iter().map(|h| !h.over && (full || spent || !self.hold_held(h) || self.hold_left(h) == 0 || t.saturating_sub(h.since) >= GROUP_HOLD_TICKS)).collect();
        for (h, end) in self.groups.holds.iter_mut().zip(ends) {
            h.over |= end;
        }
        self.groups.held_last = (self.held_seats() > 0).then_some(t);
        let live: Vec<u32> = self.groups.holds.iter().filter(|h| !h.over).map(|h| h.n).collect();
        let mut freed: Vec<(u32, u8)> = vec![];
        for p in self.players.iter_mut() {
            if p.team != 0 {
                p.ext.grp.wait = None;
                p.ext.grp.first = false;
                continue;
            }
            if p.ext.grp.wait.is_none() {
                continue;
            }
            if !live.contains(&p.ext.grp.n) {
                p.ext.grp.wait = None;
                p.ext.grp.first = true;
                p.waiting = true;
                freed.push((p.joined, p.id));
            }
        }
        freed.sort();
        for (_, id) in freed.into_iter().rev() {
            self.seats.join_queue.retain(|q| *q != id);
            self.seats.join_queue.insert(0, id);
        }
    }
    /// host.ts free: nobody here has that name (any case)
    pub fn group_name_free(&self, n: &str) -> bool {
        let n = n.to_lowercase();
        !self.players.iter().any(|p| p.name.to_lowercase() == n)
    }
    /// Room.makeHost: the group's leader (a public game: theirs to end while only the group plays, and bots off)
    pub fn group_lead(&mut self, i: usize) {
        self.players[i].ext.grp.lead = true;
        if self.is_private {
            self.next.host_id = self.players[i].id;
        }
    }
    /// Room.groupCodes: the groups with someone here now (never sent to pages), at most 8
    pub(crate) fn group_codes(&self) -> Option<Vec<String>> {
        let here: Vec<u32> = self.players.iter().filter(|p| p.bot.is_none() && p.ext.grp.n > 0).map(|p| p.ext.grp.n).collect();
        let out: Vec<String> = self.groups.nums.iter().filter(|x| here.contains(&x.1)).map(|x| x.0.clone()).take(8).collect();
        (!out.is_empty()).then_some(out)
    }
    /// Room.groupEnds: a group's leader, in a public game only their group plays (everyone else watching)
    pub(crate) fn group_ends(&self, i: usize) -> bool {
        let p = &self.players[i];
        let n = p.ext.grp.n;
        if !p.ext.grp.lead || n == 0 || p.bot.is_some() || self.is_private {
            return false;
        }
        self.players.iter().filter(|o| o.bot.is_none()).all(|o| o.team == 0 || o.ext.grp.n == n)
    }
    /// the 'endGame' message from a group's leader: ended at once, counting for nobody
    pub(crate) fn group_end_game(&mut self, i: usize) -> bool {
        if self.is_private || !self.group_ends(i) {
            return false;
        }
        if self.phase == super::PHASE_PLAYING || self.phase == super::PHASE_OVERTIME {
            self.staff.voided = true;
            let name = self.players[i].name.clone();
            self.system(&format!("{name} ended the game. It doesn\u{2019}t count."), None);
            self.end_game();
        }
        true
    }
    /// seatTick's rule: groups never play ranked (the line once a game)
    pub(crate) fn group_rk_tick(&mut self) {
        if !self.groups.rk && self.players.iter().any(|p| p.bot.is_none() && p.team != 0 && p.ext.key.is_some() && p.ext.grp.n > 0) {
            self.groups.rk = true;
            self.system("A group is playing: this game isn\u{2019}t ranked.", None);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seat_answers() {
        let s = parse_seat(&json!({ "seat": { "team": 2, "leader": true, "open": { "name": "Friday crew", "code": "abc123" } } })).unwrap();
        assert_eq!((s.team, s.leader, s.open.clone()), (Some(2), true, Some(("Friday crew".into(), "abc123".into()))));
        assert!(parse_seat(&json!({ "seat": null })).is_none());
        let g = parse_seat(&json!({ "seat": { "name": "Mia" } })).unwrap();
        assert_eq!((g.team, g.name.as_deref(), g.leader), (None, Some("Mia"), false));
        assert_eq!(wanted("t=x&group=abc123&gid=y", None, Some("pagegid1")), Some(("abc123".into(), "g:pagegid1".into())));
        assert_eq!(wanted("t=x&group=abc123", Some(7), None), Some(("abc123".into(), "u:7".into())));
        assert_eq!(wanted("t=x", Some(7), None), None);
        assert!(!s.wait && !g.wait, "no wait unless World says so");
        // (group-hold: `wait` is how many members World seated, a whole number)
        let w = parse_seat(&json!({ "seat": { "team": 0, "wait": 2 } })).unwrap();
        assert_eq!((w.team, w.wait, w.seated), (Some(0), true, 2));
        assert_eq!(parse_seat(&json!({ "seat": { "team": 0, "wait": 0 } })).unwrap().wait, true, "none seated: still a wait");
        assert_eq!(parse_seat(&json!({ "seat": { "team": 0, "wait": 1_000_000_000u64 } })).unwrap().seated, GROUP_SEATED_MAX, "capped");
        for v in [json!(true), json!(-1), json!(1.5), json!("2"), json!(null)] {
            assert!(!parse_seat(&json!({ "seat": { "team": 0, "wait": v } })).unwrap().wait, "{v}: no wait");
        }
    }

    /// a public room on flat-ctf (tests/room-base.json) with 1 v 1 people, `custom`: a private custom game
    fn full(custom: bool) -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([]);
        let mut room = Room::from_map(&map, &base, &[]).expect("map engine");
        room.is_private = custom;
        room.team_size = 1;
        for (n, t) in [("Ann", 1), ("Bo", 2)] {
            room.join_seat(n, None, Some(t), Some(format!("g:{n}")), false, None, None, false).unwrap();
        }
        room
    }
    fn watcher(room: &mut Room, wait: bool) -> (usize, u8) {
        // (World seated one member, the friend on the way)
        let g = parse_seat(&json!({ "seat": { "team": 0, "wait": if wait { json!(1) } else { Value::Null } } })).unwrap();
        let pid = room.join_seat("Cy", None, room.group_team(&g, ""), Some("g:Cy".into()), false, None, None, false).unwrap();
        let i = room.index_of(pid).unwrap();
        room.group_wait(i, &g);
        (i, pid)
    }

    fn told(room: &Room, pid: u8, from: usize, why: &str) -> bool {
        room.out[from..].iter().any(|(to, s)| *to == Some(pid) && serde_json::from_str::<Value>(s).map_or(false, |v| v["t"] == "watching" && v["why"] == why))
    }
    fn team_of(room: &Room, name: &str) -> u8 {
        room.players.iter().find(|p| p.name == name).map_or(255, |p| p.team)
    }
    fn seconds(room: &mut Room, n: u32) {
        for _ in 0..n * 60 + 1 {
            room.step();
        }
    }
    /// a 1 v 1 with Ann on red and blue's seat free (World seated a friend who is still on the way), Dee watching in the
    /// teams-full line since before, then Cy, the group's member World sent to watch (`wait`)
    fn friend_on_the_way(wait: bool) -> (Room, usize) {
        let mut r = full(false);
        let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
        r.remove_player(bo);
        let dee = r.join_seat("Dee", None, Some(0), Some("g:Dee".into()), false, None, None, false).unwrap();
        let d = r.index_of(dee).unwrap();
        r.players[d].waiting = true;
        let from = r.out.len();
        watcher(&mut r, wait);
        (r, from)
    }

    /// group-hold: {team 0, wait} watches with "Not enough seats" (why 'group', never 'full'), and no line of the room
    /// seats anyone while the friend World seated is on the way. Control: without wait the room's line gives Dee blue's
    /// seat at once (the race that took a friend's seat)
    #[test]
    fn group_hold_keeps_the_friends_seat() {
        for wait in [false, true] {
            let (mut r, from) = friend_on_the_way(wait);
            let cy = r.players.iter().find(|p| p.name == "Cy").unwrap().id;
            assert_eq!(told(&r, cy, from, "group"), wait, "wait {wait}: Not enough seats");
            assert!(!told(&r, cy, from, "full"), "never Teams are full");
            assert_eq!(r.group_held(), wait);
            seconds(&mut r, 2);
            assert_eq!(team_of(&r, "Dee") != 0, !wait, "wait {wait}: the free seat taken by the line");
            assert_eq!(team_of(&r, "Cy"), 0);
        }
    }
    /// group-hold: once the friend is in (every team full of people) the member is let go first in both lines, and the
    /// next free seat is theirs, ahead of Dee who came before them
    #[test]
    fn group_hold_first_once_the_players_are_in() {
        let (mut r, _) = friend_on_the_way(true);
        r.join_seat("Bo", None, Some(2), Some("g:Bo".into()), false, None, None, false).unwrap();
        seconds(&mut r, 1);
        let cy = r.players.iter().find(|p| p.name == "Cy").unwrap().id;
        assert!(!r.group_held(), "let go once the teams are full of people");
        assert_eq!(r.seats.join_queue.first(), Some(&cy), "first in the page's line");
        let i = r.index_of(cy).unwrap();
        assert!(r.players[i].waiting && r.players[i].ext.grp.first);
        let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
        r.set_team(bo, 0, true);
        seconds(&mut r, 1);
        assert_eq!(team_of(&r, "Cy"), 2, "the freed seat is the member's");
        assert_eq!(team_of(&r, "Dee"), 0);
        let i = r.index_of(cy).unwrap();
        assert!(!r.players[i].ext.grp.first, "first no more once seated");
    }
    /// group-hold: a member who leaves the line ({t:'queue', on: false}) watches by choice: let go of the hold, never
    /// seated by either line, and the others' line runs again
    #[test]
    fn group_hold_left_by_choice() {
        let (mut r, _) = friend_on_the_way(true);
        let cy = r.players.iter().position(|p| p.name == "Cy").unwrap();
        r.on_queue(cy, false);
        assert!(!r.group_held());
        seconds(&mut r, 2);
        assert_eq!(team_of(&r, "Cy"), 0, "watches by choice");
        assert_eq!(team_of(&r, "Dee"), 2, "the line runs again");
    }
    #[test]
    fn group_holds_do_not_chain() {
        let mut r = full(false);
        let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
        r.remove_player(bo);
        member(&mut r, "Cy", json!({ "team": 0, "wait": 1 }), "abc");
        seconds(&mut r, 29);
        assert!(r.group_held() && team_of(&r, "Cy") == 0, "abc holds");
        let gus = member(&mut r, "Gus", json!({ "team": 0, "wait": 1 }), "xyz");
        assert!(r.group_held(), "xyz holds");
        seconds(&mut r, 2);
        assert!(!r.group_held(), "30 s of holding spent: every hold over");
        assert_eq!(team_of(&r, "Cy"), 2, "the seat empty 30 s at most");
        let g = r.idx(gus).unwrap();
        assert!(r.players[g].ext.grp.first && r.players[g].waiting, "Gus first in line");
        let hal = member(&mut r, "Hal", json!({ "team": 0, "wait": 1 }), "def");
        let h = r.idx(hal).unwrap();
        assert!(r.players[h].ext.grp.wait.is_none() && r.players[h].ext.grp.first && !r.group_held(), "no new hold this game");
        // (the next game: a fresh 30 s)
        r.reset_game();
        assert_eq!((r.groups.held_used, r.groups.held_last), (0, None));
    }
    #[test]
    fn group_holds_do_not_chain_across_short_games() {
        let mut r = full(false);
        let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
        r.remove_player(bo);
        let mut held = 0;
        for k in 0..8 {
            if k > 0 {
                let last = r.players.iter().position(|p| p.name == format!("M{}", k - 1)).unwrap();
                r.remove_player(last);
                r.reset_game();
            }
            member(&mut r, &format!("M{k}"), json!({ "team": 0, "wait": 1 }), &format!("g{k}"));
            for _ in 0..25 {
                held += r.group_held() as u32;
                for _ in 0..60 {
                    r.step();
                }
            }
        }
        assert!((29..=31).contains(&held), "one 30 s for the chain of short games, held {held} of 200 s");
        // (a game of 30 s or more: the next one a fresh 30 s)
        for _ in 0..31 * 60 {
            r.step();
        }
        let last = r.players.iter().position(|p| p.name == "M7").unwrap();
        r.remove_player(last);
        r.reset_game();
        assert_eq!(r.groups.held_used, 0, "after a long game: a fresh 30 s");
        member(&mut r, "M8", json!({ "team": 0, "wait": 1 }), "g8");
        assert!(r.group_held(), "a new hold in the next game");
    }
    /// group-hold: a friend who never comes holds the line GROUP_HOLD_TICKS at most, then the member is first
    #[test]
    fn group_hold_ends() {
        let (mut r, _) = friend_on_the_way(true);
        seconds(&mut r, GROUP_HOLD_TICKS / 60 - 2);
        assert!(r.group_held() && team_of(&r, "Cy") == 0 && team_of(&r, "Dee") == 0, "held");
        seconds(&mut r, 3);
        assert_eq!(team_of(&r, "Cy"), 2, "the hold over: the member first");
        assert_eq!(team_of(&r, "Dee"), 0);
    }
    /// group-hold in a custom game: the next game from the end screen rotates the member in for the one who played
    /// longest, held or let go, ahead of Dee who came first (control: without wait, Cy watches by choice and Dee goes)
    #[test]
    fn group_wait_rotates_in_custom() {
        for (wait, held) in [(false, false), (true, true), (true, false)] {
            let mut r = full(true);
            let dee = r.join_seat("Dee", None, Some(0), Some("g:Dee".into()), false, None, None, false).unwrap();
            let d = r.index_of(dee).unwrap();
            r.players[d].waiting = true;
            let (_, pid) = watcher(&mut r, wait);
            if wait && !held {
                let i = r.index_of(pid).unwrap();
                r.players[i].ext.grp.wait = None;
                r.players[i].ext.grp.first = wait;
                r.players[i].waiting = true;
            }
            let ann = r.players.iter().find(|p| p.name == "Ann").unwrap().id;
            r.custom.games_in_row = vec![(ann, 2)];
            r.rotate_seats();
            // (Ann played longest: her seat goes to the first in line; Bo's to the next)
            let i = r.index_of(pid).unwrap();
            assert_eq!(r.players[i].team, if wait { 1 } else { 0 }, "wait {wait} held {held}: the member first, for Ann");
            assert_eq!(team_of(&r, "Dee"), if wait { 2 } else { 1 }, "wait {wait} held {held}: Dee after");
        }
    }

    /// a group's member joining as World answered `seat` (its JSON), tagged with group `code`
    fn member(r: &mut Room, name: &str, seat: Value, code: &str) -> u8 {
        let g = parse_seat(&json!({ "seat": seat })).unwrap();
        let pid = r.join_seat(name, None, r.group_team(&g, code), Some(format!("g:{name}")), false, None, None, false).unwrap();
        let i = r.index_of(pid).unwrap();
        r.group_tag(i, code, None);
        r.group_wait(i, &g);
        pid
    }
    fn errors_to(r: &Room, pid: u8, from: usize) -> Vec<String> {
        r.out[from..].iter().filter(|(to, _)| *to == Some(pid)).filter_map(|(_, s)| serde_json::from_str::<Value>(s).ok()).filter(|v| v["t"] == "error").filter_map(|v| v["msg"].as_str().map(String::from)).collect()
    }
    #[test]
    fn group_hold_vs_join() {
        for wait in [true, false] {
            for who in ["Dee", "Eve", "Cy"] {
                let (mut r, _) = friend_on_the_way(wait);
                r.join_seat("Eve", None, Some(0), Some("g:Eve".into()), false, None, None, false).unwrap();
                let id = r.players.iter().find(|p| p.name == who).unwrap().id;
                let from = r.out.len();
                r.on_message(id, &json!({ "t": "team", "team": 2 }));
                seconds(&mut r, 1);
                assert_eq!(team_of(&r, who), if wait { 0 } else { 2 }, "wait {wait}: {who} sends team 2");
                assert_eq!(errors_to(&r, id, from).contains(&HELD_SEAT_LINE.to_string()), wait, "wait {wait}: {who} told");
            }
            // (a new arrival the room seats itself: watching in the line while the seat is held)
            let (mut r, _) = friend_on_the_way(wait);
            let fay = r.join_seat("Fay", None, None, Some("g:Fay".into()), false, None, None, false).unwrap();
            let i = r.index_of(fay).unwrap();
            assert_eq!((r.players[i].team, r.players[i].waiting), if wait { (0, true) } else { (2, false) }, "wait {wait}: an arrival");
        }
        // (the friend World seated, team 2 or the room's pick: the held seat)
        for seat in [json!({ "team": 2 }), json!({})] {
            let (mut r, _) = friend_on_the_way(true);
            let bo = member(&mut r, "Bo", seat.clone(), "");
            assert_eq!(team_of(&r, "Bo"), 2, "{seat}: the friend's seat");
            seconds(&mut r, 1);
            assert!(!r.group_held() && r.idx(bo).is_some());
        }
    }
    #[test]
    fn group_hold_not_for_another_group() {
        for gus in ["xyz", "abc"] {
            let mut r = full(false);
            let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
            r.remove_player(bo);
            member(&mut r, "Cy", json!({ "team": 0, "wait": 1 }), "abc");
            assert_eq!(r.held_seats(), 1);
            let g = member(&mut r, "Gus", json!({}), gus);
            let i = r.index_of(g).unwrap();
            if gus == "abc" {
                assert_eq!(r.players[i].team, 2, "the group's own member: the held seat");
                continue;
            }
            assert_eq!((r.players[i].team, r.players[i].waiting), (0, true), "another group's member: the line");
            assert_eq!(r.held_seats(), 1, "still held");
            seconds(&mut r, 1);
            assert_eq!(team_of(&r, "Gus"), 0, "the line keeps off the held seat");
            member(&mut r, "Bo", json!({}), "abc");
            assert_eq!(team_of(&r, "Bo"), 2, "abc's friend: the held seat");
        }
    }
    #[test]
    fn group_hold_vs_switch() {
        for wait in [true, false] {
            let mut r = full(false);
            r.team_size = 2;
            r.join_seat("Al", None, Some(1), Some("g:Al".into()), false, None, None, false).unwrap();
            watcher(&mut r, wait);
            let al = r.players.iter().find(|p| p.name == "Al").unwrap().id;
            r.on_message(al, &json!({ "t": "team", "team": 2 }));
            assert_eq!(team_of(&r, "Al"), if wait { 1 } else { 2 }, "wait {wait}");
        }
    }
    #[test]
    fn group_hold_not_renewed_by_a_reload() {
        let (mut r, _) = friend_on_the_way(true);
        seconds(&mut r, 28);
        let cy = r.players.iter().position(|p| p.name == "Cy").unwrap();
        r.remove_player(cy);
        watcher(&mut r, true);
        assert!(r.group_held(), "held again at once, by the same hold");
        seconds(&mut r, 3);
        assert!(!r.group_held(), "over at 30 s from the first hold");
        assert_eq!(team_of(&r, "Cy"), 2, "first in line: the seat");
        assert_eq!(team_of(&r, "Dee"), 0);
        // (back once the hold is over: first in line, no hold)
        let mut r = friend_on_the_way(true).0;
        seconds(&mut r, 31);
        assert_eq!(team_of(&r, "Cy"), 2);
        let cy = r.players.iter().position(|p| p.name == "Cy").unwrap();
        r.remove_player(cy);
        let (i, _) = watcher(&mut r, true);
        assert!(r.players[i].ext.grp.wait.is_none() && r.players[i].ext.grp.first && !r.group_held(), "no second hold");
    }
    #[test]
    fn group_hold_second_member_joins_the_first() {
        let (mut r, _) = friend_on_the_way(true);
        seconds(&mut r, 10);
        let g = parse_seat(&json!({ "seat": { "team": 0, "wait": 1 } })).unwrap();
        let cz = r.join_seat("Cz", None, Some(0), Some("g:Cz".into()), false, None, None, false).unwrap();
        let i = r.index_of(cz).unwrap();
        r.group_wait(i, &g);
        seconds(&mut r, 21);
        assert!(!r.group_held());
        assert_eq!((team_of(&r, "Cy"), team_of(&r, "Cz"), team_of(&r, "Dee")), (2, 0, 0), "Cy first, then Cz, then Dee");
        let cz = r.idx(cz).unwrap();
        assert!(r.players[cz].ext.grp.first && r.players[cz].waiting, "Cz first in line");
    }
    #[test]
    fn group_hold_keeps_only_seats_on_the_way() {
        for seated in [1, 4] {
            let mut r = full(false);
            r.team_size = 3;
            for n in ["Dee", "Eve", "Fay"] {
                let p = r.join_seat(n, None, Some(0), Some(format!("g:{n}")), false, None, None, false).unwrap();
                let i = r.index_of(p).unwrap();
                r.players[i].waiting = true;
            }
            member(&mut r, "Cy", json!({ "team": 0, "wait": seated }), "abc");
            assert_eq!(r.held_seats(), seated as usize);
            seconds(&mut r, 2);
            let line = (team_of(&r, "Dee") != 0, team_of(&r, "Eve") != 0, team_of(&r, "Fay") != 0);
            assert_eq!(r.held_seats(), seated as usize);
            if seated == 4 {
                assert_eq!(line, (false, false, false), "every free seat kept for the four on the way");
                continue;
            }
            assert_eq!(line, (true, true, false), "the line takes what the hold does not keep");
            assert!(r.group_held());
            member(&mut r, "Bo2", json!({ "team": 2 }), "abc");
            assert_eq!(team_of(&r, "Bo2"), 2, "the friend's seat");
            seconds(&mut r, 1);
            assert!(!r.group_held(), "its seats all taken: over");
            assert_eq!((team_of(&r, "Cy") != 0, team_of(&r, "Fay")), (true, 0), "Cy first for the last seat");
        }
    }

    #[test]
    fn group_hold_keeps_a_seat_a_friend() {
        let mut r = full(false);
        r.team_size = 2;
        let bo = r.players.iter().position(|p| p.name == "Bo").unwrap();
        r.remove_player(bo);
        for n in ["Dee", "Eve"] {
            let p = r.join_seat(n, None, Some(0), Some(format!("g:{n}")), false, None, None, false).unwrap();
            let i = r.index_of(p).unwrap();
            r.players[i].waiting = true;
        }
        member(&mut r, "Cy", json!({ "team": 0, "wait": 2 }), "abc");
        assert_eq!(r.held_seats(), 2);
        assert!(r.held_seat(2), "blue: two free, two on the way");
        seconds(&mut r, 2);
        assert_eq!((team_of(&r, "Dee"), team_of(&r, "Eve")), (0, 0), "both blue seats and red's kept");
        member(&mut r, "Fy", json!({ "team": 2 }), "abc");
        member(&mut r, "Gi", json!({ "team": 2 }), "abc");
        assert_eq!((team_of(&r, "Fy"), team_of(&r, "Gi")), (2, 2), "each friend a blue seat");
        seconds(&mut r, 1);
        assert!(!r.group_held(), "its seats all taken: over");
    }
    /// a seated member's seat with wait (World's mistake) is not touched
    #[test]
    fn group_wait_leaves_a_seat_alone() {
        let mut r = full(false);
        let g = parse_seat(&json!({ "seat": { "team": 1, "wait": 1 } })).unwrap();
        let i = r.players.iter().position(|p| p.name == "Ann").unwrap();
        r.group_wait(i, &g);
        assert!(!r.players[i].waiting && r.players[i].ext.grp.wait.is_none() && r.players[i].team == 1);
    }
}
