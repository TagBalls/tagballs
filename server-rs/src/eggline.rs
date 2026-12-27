//! The Ranked Eggball line (TB_QUEUE=egg6, a Node room's queue 'egg6': host.ts makeRoom with shared/maps EGG6_RULES,
//! shared/ranks.ts ratedQueueOf, shared/rated.ts EGG_RATED_RULES): 6 v 6 Eggball on the line's big fields (Stadium,
//! Barnyard), ranked as Eggball (the record's and the ratings' queue 'egg'): it counts with 4 or more people a side, 3
//! minutes or 3 goals, each player half of it and 2 minutes. Seats are as any ranked line's: bots fill a public room's
//! seats, a leaver's ball goes to a stand-in and the seat is held, then offered to the waiting line (queue 'egg',
//! ranked.rs); the bots are Eggball's through the brain (eggbrain.rs). Its vote is the plain one (not a home-mode line),
//! no For fun pick. The six a side comes with the line's base recording (trace-record.ts ROTATION=egg6 TEAM=6), as Node's
//! makeRoom gives it.
use super::Room;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the room is on the Ranked Eggball line (the base's queue 'egg6')
    pub(crate) fn egg6_line(&self) -> bool {
        self.next.queue == "egg6"
    }
}

pub const EGG_WIN: (u32, u32) = (10, 0);
/// GAME_DEFAULTS' caps and mercy (a new room's, room.ts's constructor)
pub const DEFAULT_WIN: (u32, u32) = (0, 3);

/// an Eggball map (not Frisbee's)
pub(crate) fn egg_map(map: &serde_json::Value) -> bool {
    map["mode"].as_str() == Some("egg")
}

pub const EGG_SEATS: usize = 6;
/// the size a side every Eggball map has always played: no map is left out below it
const EGG_FIT_MIN: usize = 4;
/// the most a side an Eggball map fits: its spawn tiles a side (the side with fewer), at least EGG_FIT_MIN; a map with
/// spawn areas fits a full game
pub(crate) fn egg_fits(map: &serde_json::Value) -> usize {
    if map["spawnZones"].as_array().map_or(false, |z| !z.is_empty()) {
        return EGG_SEATS;
    }
    let (mut r, mut b) = (0, 0);
    for row in map["tiles"].as_array().into_iter().flatten() {
        for c in row.as_str().unwrap_or("").chars() {
            match c {
                'r' => r += 1,
                'b' => b += 1,
                _ => {}
            }
        }
    }
    usize::min(r, b).max(EGG_FIT_MIN)
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// egg-seats: the line's own seats a side (its base's) on a public home-mode room of a line seating fewer than an
    /// Eggball game (Capture the flag, Any: 4); None elsewhere (the Eggball lines, private games, three or four teams)
    fn egg_line_size(&self) -> Option<usize> {
        if self.is_private || !self.next.mix_line || self.n_teams() != 2 {
            return None;
        }
        self.next.base["settings"]["teamSize"].as_u64().map(|n| n as usize).filter(|n| *n > 0 && *n < EGG_SEATS)
    }
    /// the people (not bots) on the bigger side
    pub(crate) fn people_most(&self) -> usize {
        self.team_count(1, false).max(self.team_count(2, false))
    }
    /// egg-seats at a map change (nextgame.rs change_map): such a room seats 6 a side for an Eggball game; after it, its
    /// line's size again, or the people on its bigger side when more (nobody is moved out: a join waits for a seat)
    pub(crate) fn egg_seats(&mut self, id: &str) {
        let Some(line) = self.egg_line_size() else { return };
        let egg = self.next.catalog.get(id).map_or(false, |e| egg_map(&e.map));
        let size = if egg { EGG_SEATS } else { line.max(self.people_most().min(EGG_SEATS)) };
        if size != self.team_size {
            self.team_size = size;
            self.settings["teamSize"] = serde_json::json!(size);
        }
    }
    /// egg-seats: balance_bots's seats a side to fill with bots on: such a room's Eggball game fills to the line's size
    /// (4 v 4, not 6 v 6, for a quiet game) or the people on the bigger side when more, up to its seats
    pub(crate) fn egg_fill(&self, size: usize) -> usize {
        match self.egg_line_size() {
            Some(line) if egg_map(&self.map_def) => line.max(self.people_most()).min(size),
            _ => size,
        }
    }
    /// egg-seats: the catalog's Eggball maps too small for a public room's people (5 or 6 on its bigger side: fewer
    /// spawn tiles a side than that), for the next map and the vote to leave out; none when no Eggball map would be left
    pub(crate) fn egg_too_small(&self) -> Vec<String> {
        let n = self.people_most();
        if self.is_private || n <= EGG_FIT_MIN {
            return vec![];
        }
        let eggs: Vec<(&String, usize)> = self.next.catalog.iter().filter(|(_, e)| egg_map(&e.map)).map(|(id, e)| (id, egg_fits(&e.map))).collect();
        if !eggs.iter().any(|(_, fit)| *fit >= n) {
            return vec![];
        }
        let mut small: Vec<String> = eggs.into_iter().filter(|(_, fit)| *fit < n).map(|(id, _)| id.clone()).collect();
        small.sort();
        small
    }
}
/// mapGame.ts winFor: the caps and mercy a game on this map has unless someone chose others: Eggball's, else `line`
pub(crate) fn win_of(map: &serde_json::Value, line: (u32, u32)) -> (u32, u32) {
    if egg_map(map) { EGG_WIN } else { line }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// the caps and mercy now: a private game's settings are its own, a public one's the room's limits
    fn win_now(&self) -> (u32, u32) {
        if self.is_private {
            (self.settings["capLimit"].as_u64().unwrap_or(0) as u32, self.settings["mercy"].as_u64().unwrap_or(0) as u32)
        } else {
            (self.cap_limit, self.mercy)
        }
    }
    fn set_win(&mut self, w: (u32, u32)) {
        self.cap_limit = w.0;
        self.mercy = w.1;
        if self.settings.is_object() {
            self.settings["capLimit"] = serde_json::json!(w.0);
            self.settings["mercy"] = serde_json::json!(w.1);
        }
    }
    /// room.ts's constructor: the caps and mercy asked for are the room's own (its other maps'); on an Eggball map,
    /// when they're the defaults (nobody chose others), Eggball's, and its normal game with them
    pub(crate) fn win_at_build(&mut self) {
        // (lineWin is what was asked for before winFor: a base that already carries an Eggball map's win (a page's game,
        // base.rs game, rsBaseOf) was asked for the defaults, so its other maps play the defaults)
        let asked = (self.cap_limit, self.mercy);
        self.admin.line_win = if asked == EGG_WIN && egg_map(&self.map_def) { DEFAULT_WIN } else { asked };
        if (self.cap_limit, self.mercy) == DEFAULT_WIN && egg_map(&self.map_def) {
            self.set_win(EGG_WIN);
            self.admin.normal.1 = EGG_WIN.0;
            self.admin.normal.2 = EGG_WIN.1;
        }
    }
    /// Room.followWin at a map change: the caps and mercy follow the new map's (Eggball's, else the room's own) unless
    /// someone chose others, and a public room's normal game with them when it was untouched (else the new map's), so
    /// its Eggball games are its normal game; not a cup match or scrim, which set their own
    pub(crate) fn follow_win(&mut self, was_egg: bool) {
        // (not cups, scrims or free play, which set their own: room.ts followWin)
        if self.is_match() || self.free_playing {
            return;
        }
        let line = self.admin.line_win;
        let a = if was_egg { EGG_WIN } else { line };
        let b = win_of(&self.map_def, line);
        let now = self.win_now();
        let untouched = now == (self.admin.normal.1, self.admin.normal.2);
        if now == a && a != b {
            self.set_win(b);
        }
        if !self.is_private {
            let n = if untouched { self.win_now() } else { b };
            self.admin.normal.1 = n.0;
            self.admin.normal.2 = n.1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    /// mapGame.ts winFor: Eggball's first to 10 and no mercy; Frisbee and the rest the room's own
    #[test]
    fn win_by_mode() {
        assert_eq!(win_of(&json!({ "mode": "egg" }), DEFAULT_WIN), (10, 0));
        assert_eq!(win_of(&json!({ "mode": "disc" }), DEFAULT_WIN), (0, 3));
        assert_eq!(win_of(&json!({ "mode": "ctf" }), (3, 0)), (3, 0));
    }

    /// an Eggball field like the first-party ones (end zones, the egg in the middle) with `spawns` spawn tiles a side
    fn field(id: &str, spawns: usize) -> serde_json::Value {
        let mut m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/egg-bank.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let (w, h) = (45usize, 21usize);
        let mut rows: Vec<Vec<char>> = (0..h).map(|y| (0..w).map(|x| if y == 0 || y == h - 1 || x == 0 || x == w - 1 { '#' } else if x <= 3 { ']' } else if x >= w - 4 { '[' } else { '.' }).collect()).collect();
        rows[h / 2][w / 2] = 'e';
        for k in 0..spawns {
            let y = 2 + k * 3;
            rows[y][9] = 'r';
            rows[y][w - 10] = 'b';
        }
        m["tiles"] = json!(rows.iter().map(|r| r.iter().collect::<String>()).collect::<Vec<_>>());
        m["id"] = json!(id);
        m
    }
    /// a public people-only room of a line seating `line` a side (home-mode with `queue`), its catalog the maps given
    fn line_room(line: usize, queue: &str, maps: &[serde_json::Value], first: &serde_json::Value) -> Room {
        let mut base: serde_json::Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["settings"] = json!({ "teamSize": line, "timeLimitMin": 1, "capLimit": 0, "mercy": 0, "bots": false });
        base["timeLimitMin"] = json!(1);
        base["humanOnly"] = json!(true);
        base["mixLine"] = json!(true);
        base["queue"] = json!(queue);
        base["rotation"] = json!(maps.iter().map(|m| m["id"].clone()).collect::<Vec<_>>());
        let mut cat = serde_json::Map::new();
        for m in maps {
            cat.insert(m["id"].as_str().unwrap().to_string(), json!({ "map": m, "puKinds": [], "mode": m["mode"] }));
        }
        base["catalog"] = serde_json::Value::Object(cat);
        Room::from_map(first, &base, &[]).expect("map engine")
    }
    fn sides(room: &Room, bots: bool) -> (usize, usize) {
        (room.team_count(1, bots), room.team_count(2, bots))
    }
    fn flat() -> serde_json::Value {
        let mut m: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        m["id"] = json!("flat");
        m
    }
    fn close(mut room: Room) {
        room.sim.free_world();
    }

    /// egg-seats: an Eggball map fits its spawn tiles a side (the side with fewer), never under 4; spawn areas fit 6
    #[test]
    fn egg_fits_by_spawns() {
        assert_eq!(egg_fits(&field("a", 6)), 6);
        assert_eq!(egg_fits(&field("a", 5)), 5);
        assert_eq!(egg_fits(&field("a", 3)), 4, "a 3-spawn field still plays 4 a side, as every Eggball map has");
        let mut z = field("a", 1);
        z["spawnZones"] = json!([{ "team": 1, "x": 5, "y": 5, "r": 3 }]);
        assert_eq!(egg_fits(&z), EGG_SEATS);
    }

    /// egg-seats: a Capture the flag room (4 a side) seats 6 a side for its Eggball game: 12 people join it, each on
    /// the side with fewer (within one at every join), the 13th watches; after it, a Capture map keeps 6 a side while 6
    /// people are on a side, and 4 again once they are 4 (control: the Eggball line's room stays 6 throughout)
    #[test]
    fn capture_room_seats_six_for_eggball() {
        let (egg, ctf) = (field("big", 6), flat());
        let mut room = line_room(4, "", &[ctf.clone(), egg.clone()], &ctf);
        assert_eq!(room.team_size(), 4);
        room.change_map("big");
        assert_eq!((room.team_size(), room.settings["teamSize"].as_u64()), (6, Some(6)), "Eggball in a Capture room: 6 a side");
        for k in 0..12 {
            room.join(&format!("P{k}"), None, None, Some(format!("g:{k}")), true).unwrap();
            let (r, b) = sides(&room, false);
            assert!(r.abs_diff(b) <= 1, "join {k}: {r} v {b}");
        }
        assert_eq!(sides(&room, false), (6, 6));
        let id = room.join("P12", None, None, Some("g:12".into()), true).unwrap();
        assert_eq!(room.players[room.idx(id).unwrap()].team, 0, "the 13th watches");
        room.change_map("flat");
        assert_eq!(room.team_size(), 6, "6 people a side stay seated on the Capture map after it");
        for _ in 0..2 {
            for t in [1u8, 2] {
                let i = room.players.iter().position(|p| p.team == t && p.bot.is_none()).unwrap();
                room.remove_player(i);
                let i = room.players.iter().position(|p| p.team == t && p.bot.is_some());
                if let Some(i) = i {
                    room.remove_player(i);
                }
            }
        }
        assert_eq!(sides(&room, false), (4, 4));
        room.change_map("big");
        room.change_map("flat");
        assert_eq!(room.team_size(), 4, "back to the line's 4 a side");
        close(room);
        let mut room = line_room(6, "egg", &[egg.clone(), ctf.clone()], &egg);
        room.change_map("flat");
        assert_eq!(room.team_size(), 6, "control: the Eggball line's room seats 6 a side on any map");
        close(room);
        let mut room = line_room(4, "", &[ctf.clone(), egg.clone()], &ctf);
        room.is_private = true;
        room.change_map("big");
        assert_eq!(room.team_size(), 4, "control: a custom game keeps its own size");
        close(room);
    }

    /// egg-seats: with bots on, a Capture room's Eggball game fills to 4 a side (a quiet game is 4 v 4, not 6 v 6);
    /// people past 4 on a side grow both sides to their count, up to 6
    #[test]
    fn eggball_bots_fill_to_four() {
        let (egg, ctf) = (field("big", 6), flat());
        let mut room = line_room(4, "", &[ctf.clone(), egg.clone()], &ctf);
        room.seats.human_only = false;
        room.next.bots_off = false;
        room.change_map("big");
        room.join("P0", None, None, Some("g:0".into()), true).unwrap();
        room.balance_bots();
        assert_eq!(sides(&room, true), (4, 4), "one person and bots: 4 a side");
        for k in 1..5 {
            room.join(&format!("P{k}"), None, Some(1), Some(format!("g:{k}")), true).unwrap();
        }
        room.balance_bots();
        let people = sides(&room, false);
        let most = people.0.max(people.1);
        assert_eq!(sides(&room, true), (most.max(4), most.max(4)), "people {people:?}: both sides to the bigger side's count");
        close(room);
    }

    /// egg-seats: with 5 or 6 people a side the next map and the vote leave out Eggball maps with fewer spawn tiles a
    /// side; with 4 they may come (control); with every Eggball map too small, none is left out (degrade)
    #[test]
    fn big_games_skip_small_fields() {
        let maps = [field("big", 6), field("five", 5), field("small", 3), field("mid", 4)];
        let seat = |room: &mut Room, n: usize| {
            for k in 0..n {
                room.join(&format!("P{k}"), None, None, Some(format!("g:{k}")), true).unwrap();
            }
        };
        for (n, ok) in [(6usize, vec!["big"]), (5, vec!["big", "five"]), (4, vec!["big", "five", "small", "mid"])] {
            let mut room = line_room(6, "egg", &maps, &maps[0]);
            seat(&mut room, n * 2);
            let mut seen = std::collections::BTreeSet::new();
            for _ in 0..40 {
                seen.insert(room.next_map_id());
                room.draw_vote_options("big", &[], false);
                seen.extend(room.next.options.iter().cloned());
            }
            seen.remove("big");
            let want: std::collections::BTreeSet<String> = ok.iter().filter(|x| **x != "big").map(|x| x.to_string()).collect();
            assert_eq!(seen, want, "{n} a side");
            close(room);
        }
        let small = [field("small", 3), field("mid", 4)];
        let mut room = line_room(6, "egg", &small, &small[0]);
        seat(&mut room, 12);
        assert!(room.egg_too_small().is_empty(), "every Eggball map too small: none left out");
        close(room);
    }

    /// egg-seats: 12 people play an Eggball game to its end on a 6-spawn field and on a 3-spawn one: no ball ever
    /// spawns touching another; three leave from one side (their stand-ins hold the seats: balls within one), then
    /// three join and take the side with fewer people
    #[test]
    fn twelve_play_to_the_end() {
        for spawns in [6usize, 3] {
            let egg = field("big", spawns);
            let mut room = line_room(6, "egg", &[egg.clone()], &egg);
            for k in 0..12 {
                room.join(&format!("P{k}"), None, None, Some(format!("g:{k}")), true).unwrap();
            }
            assert_eq!(sides(&room, false), (6, 6));
            let keys = [0u32, 1, 2, 4, 8, 5, 10, 6, 9];
            let (mut checked, mut left) = (0, false);
            let mut was: Vec<(u8, bool)> = vec![];
            let mut ticks = 0;
            while room.phase != super::super::PHASE_ENDED && ticks < 60 * 60 * 4 {
                let t = room.tick;
                for (k, p) in room.players.iter_mut().enumerate() {
                    if p.bot.is_none() {
                        p.keys = keys[(k + ticks / 30) % keys.len()];
                        p.ext.keys_at = Some(t);
                    }
                }
                room.step();
                ticks += 1;
                let r = room.ball_radius;
                for (i, p) in room.players.iter().enumerate() {
                    let fresh = p.alive && p.h >= 0 && !was.iter().any(|(id, a)| *id == p.id && *a);
                    if !fresh {
                        continue;
                    }
                    checked += 1;
                    let b = room.sim.body(p.h);
                    for (j, o) in room.players.iter().enumerate() {
                        if j != i && o.alive && o.h >= 0 {
                            let c = room.sim.body(o.h);
                            let d = ((b.px - c.px).powi(2) + (b.py - c.py).powi(2)).sqrt();
                            assert!(d >= 2.0 * r - 1e-6, "{spawns} spawns, tick {ticks}: {} spawned {d:.3} from {}", p.name, o.name);
                        }
                    }
                }
                was = room.players.iter().map(|p| (p.id, p.alive && p.h >= 0)).collect();
                if !left && ticks == 60 * 20 {
                    left = true;
                    for _ in 0..3 {
                        let i = room.players.iter().position(|p| p.team == 2 && p.bot.is_none()).unwrap();
                        room.remove_player(i);
                    }
                    // (a stand-in holds each seat of a player who was playing)
                    let (r, b) = sides(&room, true);
                    assert!(r.abs_diff(b) <= 1, "after 3 left: balls {r} v {b}");
                    for k in 20..23 {
                        room.join(&format!("P{k}"), None, None, Some(format!("g:{k}")), true).unwrap();
                    }
                    assert_eq!(sides(&room, false), (6, 6), "the three joins take the side with fewer people");
                }
            }
            assert_eq!(room.phase, super::super::PHASE_ENDED, "{spawns} spawns: the game ends ({ticks} ticks)");
            assert!(checked >= 12, "{spawns} spawns: {checked} spawns checked");
            eprintln!("egg-seats: {spawns} spawn tiles a side, 12 people, {ticks} ticks, {checked} spawns, none touching");
            close(room);
        }
    }

    /// eggball-win-test: a page's game (base.rs game) opened on an Eggball map plays to 10 with no mercy, and on a
    /// Capture map after it the defaults again (cap 0, mercy 3), public and custom; a line base asked for 0 and 3 the same
    #[test]
    fn egg_then_capture_plays_the_defaults() {
        let map = |f: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{f}", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap() };
        let ctf = map("flat-ctf.json");
        for private in [false, true] {
            let b = super::super::base::game(&json!({ "map": map("egg-bank.json"), "isPrivate": private }));
            let mut room = Room::from_map(&b["map"], &b, &[]).expect("map engine");
            assert_eq!(room.win_now(), EGG_WIN, "an Eggball map: first to 10, no mercy (private {private})");
            assert_eq!(room.admin.line_win, DEFAULT_WIN, "the room's own win: the defaults (private {private})");
            room.map_def = ctf.clone();
            room.follow_win(true);
            assert_eq!(room.win_now(), DEFAULT_WIN, "then a Capture map: cap 0, mercy 3 (private {private})");
            room.sim.free_world();
        }
    }
}
