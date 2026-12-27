use super::*;

/// a free bot with no enemy ball nearer than this many tiles is calm enough to take at once
const CALM_TILES: i64 = 5;
/// how long a join from watching may wait for a calm moment: 3 s
pub(crate) const JOIN_WAIT_TICKS: u32 = 3 * 60;
/// positions in sixteenths of a tile for the choice's integer distances
const Q: f64 = 16.0;

fn q(v: f64) -> i64 {
    (v * Q).round() as i64
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// a game and moment where a person's seat on a team is a bot's ball in place
    pub(crate) fn in_place_on(&self) -> bool {
        matches!(self.phase, PHASE_PLAYING | PHASE_OVERTIME)
            && self.takeover_ok()
            && !self.no_bots_here()
            && matches!(self.mode_name(), "ctf" | "nf" | "egg" | "disc")
            && self.goal.is_none()
            && !self.lives.on()
            && self.sandbox.is_none()
            && self.scenario.is_none()
            && !self.ranked_live()
            && !self.lr_on()
    }
    /// the seat-filling bots of a team, oldest first (balance_bots' list: not a leaver's stand-in, not a tether buddy)
    pub(crate) fn seat_bots(&self, team: u8) -> Vec<u8> {
        self.players.iter().filter(|p| p.bot.is_some() && p.team == team && p.ext.stand_key.is_none() && !p.tm.buddy && !p.spare).map(|p| p.id).collect()
    }
    /// the ball holds a team objective: a flag, or the egg or disc
    fn holds_objective(&self, i: usize) -> bool {
        let p = &self.players[i];
        p.carrying >= 0 || self.carrier.iter().any(|c| c.1 == p.id) || self.eggs.egg.as_ref().map_or(false, |e| e.st.holder == p.id)
    }
    /// the squared distance (sixteenths of a tile) from ball i to the nearest of `marks`: every flag spot, every other
    /// carrier, every enemy ball in play when `all`; only enemy balls otherwise. i64::MAX when there is none
    fn nearest_d2(&self, i: usize, all: bool) -> i64 {
        let p = &self.players[i];
        if p.h < 0 {
            return i64::MAX;
        }
        let b = self.sim.body(p.h);
        let (x, y) = (q(b.px), q(b.py));
        let d2 = |ox: i64, oy: i64| (ox - x) * (ox - x) + (oy - y) * (oy - y);
        let mut best = i64::MAX;
        for o in self.players.iter() {
            if o.id == p.id || !o.alive || o.h < 0 || o.team == 0 || o.spare {
                continue;
            }
            let carrier = o.carrying >= 0;
            if o.team != p.team || (all && carrier) {
                let c = self.sim.body(o.h);
                best = best.min(d2(q(c.px), q(c.py)));
            }
        }
        if all {
            for f in self.feats.iter().filter(|f| f.kind == FeatKind::Flag) {
                best = best.min(d2(q(f.cx), q(f.cy)));
            }
        }
        best
    }
    /// the bot least in the play among `bots` (ids, oldest first) and whether it is calm enough to take now: a ball
    /// holding no objective before one that does, a popped one first, else the farthest from flags, carriers and
    /// enemies, the newest on a tie
    pub(crate) fn calm_pick(&self, bots: &[u8]) -> Option<(u8, bool)> {
        let mut best: Option<((bool, bool, i64, usize), u8)> = None;
        for (n, &id) in bots.iter().enumerate() {
            let Some(i) = self.idx(id) else { continue };
            let free = !self.holds_objective(i);
            let dead = !self.players[i].alive;
            let d = if dead { 0 } else { self.nearest_d2(i, true) };
            let key = (free, dead, d, n);
            if best.as_ref().map_or(true, |b| key > b.0) {
                best = Some((key, id));
            }
        }
        let ((free, dead, _, _), id) = best?;
        let i = self.idx(id)?;
        let calm = dead || (free && self.nearest_d2(i, false) >= (CALM_TILES * Q as i64).pow(2));
        Some((id, calm))
    }
    /// p, with no ball of their own yet, takes bot b's ball where it is (swap_balls: place, speed, flag, powerups,
    /// popped or not); the bot goes with the empty one, no pop
    pub fn take_bot_ball(&mut self, pid: u8, bot: u8) {
        let (Some(i), Some(b)) = (self.idx(pid), self.idx(bot)) else { return };
        self.swap_balls(i, b);
        let t = self.tick;
        // (a popped bot's ball shows nothing: the person comes in at its respawn)
        if self.players[i].h >= 0 && self.players[i].alive {
            let body = self.sim.body(self.players[i].h);
            let (x, y) = (body.px, body.py);
            let pu: Vec<(usize, u32)> = (0..POWERUPS.len()).filter(|&k| self.players[i].pu[k] > t).map(|k| (k, self.players[i].pu[k] - t)).collect();
            self.swap_turns(i, b);
            self.events.push(Event::Spare { id: pid, from: bot, x, y, pu });
        }
        if self.players[b].h >= 0 {
            let (h, sh) = (self.players[b].h, self.players[b].shape);
            self.sim.destroy_ball(h, sh);
            self.players[b].h = -1;
            self.players[b].shape = -1;
        }
        self.players[b].alive = false;
        self.remove_player(b);
    }
    /// away-spectate: the room is moving person i off their team (away, idle): a new seat-filling bot takes their ball
    /// where it is (place, speed, flag, powerups, popped or not), the person keeps no ball, so the move pops nothing.
    /// Where bots may play (takeover_ok, not a people-only room with bots off, not ranked); false: nothing done, the
    /// move pops the ball as before. The bot's own spawn is not shown (its Spawn event dropped): only the hand-over.
    pub(crate) fn bot_takes_ball(&mut self, i: usize) -> bool {
        let p = &self.players[i];
        if p.bot.is_some() || p.spare || p.team == 0 || !self.takeover_ok() || self.no_bots_here() || self.ranked_live() || self.lr_on() || (self.seats.human_only && !self.is_private && self.next.bots_off) {
            return false;
        }
        let (team, pid) = (p.team, p.id);
        let n = self.events.len();
        let name = self.bot_name();
        let Some(bot) = self.add_bot(team, &name) else { return false };
        let (Some(i), Some(b)) = (self.idx(pid), self.idx(bot)) else { return false };
        let mut k = n.min(self.events.len());
        while k < self.events.len() {
            if matches!(self.events[k], Event::Spawn { id, .. } if id == bot) {
                self.events.remove(k);
            } else {
                k += 1;
            }
        }
        self.swap_balls(i, b);
        if self.players[i].h >= 0 {
            let (h, sh) = (self.players[i].h, self.players[i].shape);
            self.sim.destroy_ball(h, sh);
            self.players[i].h = -1;
            self.players[i].shape = -1;
        }
        self.players[i].alive = false;
        self.players[i].respawn_at = 0;
        if self.players[b].h >= 0 && self.players[b].alive {
            let body = self.sim.body(self.players[b].h);
            let (x, y) = (body.px, body.py);
            self.swap_turns(i, b);
            self.events.push(Event::Spare { id: bot, from: pid, x, y, pu: vec![] });
        }
        // (join-count: the ball holds still while it counts 3 2 1, then the bot plays; joincount.rs)
        if self.count_here() {
            self.count_start(bot, 0, true);
        }
        true
    }
    /// after the bots are balanced for a join: a seat that no bot's ball filled spawns as before
    pub(crate) fn in_place_done(&mut self) {
        let Some(pid) = self.seats.in_place.take() else { return };
        let Some(i) = self.idx(pid) else { return };
        let p = &self.players[i];
        if p.team != 0 && !p.alive && p.h < 0 && p.respawn_at == 0 {
            self.spawn(i);
        }
    }
    /// a join from watching (set_team): Some(()) when it waits for a calm moment instead of sitting down now
    pub(crate) fn join_waits(&mut self, i: usize, team: u8) -> bool {
        let id = self.players[i].id;
        let at = self.seats.join_waits.iter().position(|w| w.0 == id);
        if let Some(k) = at {
            let (_, t, until) = self.seats.join_waits[k];
            // (join-count: the whole count, a calm moment or not)
            if t == team && self.tick < until && (self.seats.count_on || !self.calm_now(team)) {
                return true;
            }
            self.seats.join_waits.remove(k);
            if t == team || !self.count_here() {
                return false;
            }
            // (join-count: the other team asked mid-count: that count is called off, a new one for this team below)
            self.count_cancel_by(id);
        }
        // (join-count: the bot this person will take counts 3 2 1 for everyone while it plays on; at zero they take it,
        // the bots' balance; joincount.rs)
        if self.count_here() {
            let Some((bot, _)) = self.calm_pick(&self.seat_bots(team)) else { return false };
            let until = self.count_start(bot, id, false);
            self.seats.join_waits.push((id, team, until));
            self.tell(id, "Joining");
            return true;
        }
        if self.calm_now(team) || self.seat_bots(team).is_empty() {
            return false;
        }
        self.seats.join_waits.push((id, team, self.tick + JOIN_WAIT_TICKS));
        self.tell(id, "Joining");
        true
    }
    /// a calm bot to take on this team now (or none to take: nothing to wait for)
    fn calm_now(&self, team: u8) -> bool {
        self.calm_pick(&self.seat_bots(team)).map_or(true, |c| c.1)
    }
    /// each tick while anyone waits to sit down: a calm moment, or the wait's end, seats them; a game no longer played
    /// (or a person no longer watching) ends the wait
    pub(crate) fn join_wait_tick(&mut self) {
        if self.seats.join_waits.is_empty() {
            return;
        }
        let on = self.in_place_on();
        let waits = self.seats.join_waits.clone();
        for (id, team, until) in waits {
            let Some(i) = self.idx(id).filter(|&i| self.players[i].team == 0 && self.players[i].bot.is_none()) else {
                self.seats.join_waits.retain(|w| w.0 != id);
                // (join-count: their count is called off for everyone)
                self.count_cancel_by(id);
                continue;
            };
            if !on {
                // (the game's own rules for that moment: a spawn, or no seat at the end)
                self.seats.join_waits.retain(|w| w.0 != id);
                self.count_cancel_by(id);
                self.set_team(i, team, false);
                continue;
            }
            if self.tick >= until || (!self.seats.count_on && self.calm_now(team)) {
                self.set_team(i, team, false);
                self.seats.join_waits.retain(|w| w.0 != id);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn room4(mode: &str) -> Room {
        let mut base: serde_json::Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["settings"] = json!({ "teamSize": 4, "timeLimitMin": 10, "capLimit": 0, "mercy": 0, "bots": true });
        base["timeLimitMin"] = json!(10);
        let mut map: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        if mode == "nf" {
            map["mode"] = json!("nf");
        }
        Room::from_map(&map, &base, &[]).expect("map engine")
    }
    /// one person on red, the bots filling the rest, played on into the game
    fn started(mode: &str) -> Room {
        let mut room = room4(mode);
        room.join("Red1", None, Some(1), Some("g:r1".into()), false).unwrap();
        let mut n = 0;
        while room.phase != PHASE_PLAYING && n < 60 * 30 {
            room.step();
            n += 1;
        }
        for _ in 0..30 {
            room.step();
        }
        assert_eq!(room.phase, PHASE_PLAYING);
        assert_eq!(room.seat_bots(2).len(), 4, "blue: four bots");
        room
    }
    fn flag_of(room: &Room, team: u8) -> usize {
        room.feats.iter().position(|f| f.kind == FeatKind::Flag && f.team == team).unwrap()
    }
    fn place(room: &mut Room, id: u8, x: f64, y: f64) {
        let i = room.idx(id).unwrap();
        let h = room.players[i].h;
        room.sim.set_transform(h, x, y, 0.0);
        room.sim.set_velocity(h, 0.0, 0.0);
    }
    fn at(room: &Room, id: u8) -> (f64, f64, f64, f64) {
        let p = &room.players[room.idx(id).unwrap()];
        let b = room.sim.body(p.h);
        (b.px, b.py, b.vx, b.vy)
    }
    fn pops(room: &Room) -> Vec<u8> {
        room.events.iter().filter_map(|e| if let Event::Pop { id, .. } = e { Some(*id) } else { None }).collect()
    }
    /// the blue bot carrying red's flag never pops or drops it when a person joins blue, from the lobby or from
    /// watching, in capture the flag and neutral flag; the person takes a calm bot's ball where it was
    #[test]
    fn carrier_never_pops_on_a_join() {
        for mode in ["ctf"] {
            for from_watching in [false, true] {
                let mut room = started(mode);
                let blue = room.seat_bots(2);
                // (the newest blue bot carries: the one the old balance took away)
                let fc = *blue.last().unwrap();
                let fi = flag_of(&room, 1);
                let k = room.idx(fc).unwrap();
                room.grab(k, fi);
                let fc_at = at(&room, fc);
                let watcher = if from_watching { Some(room.join("Joiner", None, Some(0), Some("g:j".into()), false).unwrap()) } else { None };
                // (the other bots calm and far from everything but one: blue[0] far from every flag and enemy)
                let n = room.events.len();
                let calm_place = (17.0, 1.5);
                place(&mut room, blue[0], calm_place.0, calm_place.1);
                let before = at(&room, blue[0]);
                let id = match watcher {
                    Some(w) => {
                        let i = room.idx(w).unwrap();
                        room.set_team(i, 2, false);
                        w
                    }
                    None => room.join("Joiner", None, Some(2), Some("g:j".into()), false).unwrap(),
                };
                let tag = format!("{mode} from watching {from_watching}");
                // (the wait, if any, ends within its limit)
                let mut waited = 0;
                while room.players[room.idx(id).unwrap()].team == 0 && waited <= JOIN_WAIT_TICKS + 1 {
                    room.step();
                    waited += 1;
                }
                assert!(waited <= JOIN_WAIT_TICKS, "{tag}: seated within the wait ({waited} ticks)");
                let _ = n;
                assert!(!pops(&room).contains(&fc), "{tag}: the carrier never pops");
                let k = room.idx(fc).expect("the carrier stays");
                assert!(room.players[k].carrying >= 0 && room.carrier.iter().any(|c| c.1 == fc), "{tag}: still carrying");
                let fc_now = at(&room, fc);
                if waited == 0 {
                    assert_eq!((fc_now.0, fc_now.1), (fc_at.0, fc_at.1), "{tag}: the carrier where it was");
                }
                assert!(room.idx(blue[0]).is_none(), "{tag}: the calm bot is the one replaced");
                let me = &room.players[room.idx(id).unwrap()];
                assert!(me.alive && me.team == 2, "{tag}: the person plays on blue");
                if waited == 0 {
                    let now = at(&room, id);
                    assert_eq!((now.0, now.1, now.2, now.3), before, "{tag}: in the bot's place and speed");
                }
                assert_eq!(room.team_count(2, true), 4, "{tag}: blue still four balls");
                room.sim.free_world();
            }
        }
    }
    /// a popped bot is taken first: the person comes back at its respawn, nothing pops
    #[test]
    fn a_popped_bot_is_preferred() {
        let mut room = started("ctf");
        let blue = room.seat_bots(2);
        let k = room.idx(blue[1]).unwrap();
        room.pop(k, None, "spike", None);
        let respawn = room.players[k].respawn_at;
        assert!(respawn > room.tick);
        room.events.clear();
        let id = room.join("Joiner", None, Some(2), Some("g:j".into()), false).unwrap();
        assert!(room.idx(blue[1]).is_none(), "the popped bot went");
        let me = &room.players[room.idx(id).unwrap()];
        assert!(!me.alive && me.respawn_at == respawn, "waiting for the bot's respawn");
        assert!(pops(&room).is_empty(), "nothing popped");
        while room.tick <= respawn + 1 {
            room.step();
        }
        assert!(room.players[room.idx(id).unwrap()].alive, "back at the respawn");
        room.sim.free_world();
    }
    /// the choice table: 20 scripted situations, each the bot the rule must pick
    #[test]
    fn choice_table() {
        // (each: what the four blue bots (oldest first) are doing, and which of them the rule takes). F: the far top
        // middle; M: mid field near red's flag; H: on red's flag spot; N: next to an enemy ball; D: popped; C: carrying
        // red's flag, top right. The four red balls (the enemies) sit at the bottom middle.
        let rows: [(&str, [char; 4], usize); 20] = [
            ("all mid: the newest", ['M', 'M', 'M', 'M'], 3),
            ("one far", ['M', 'F', 'M', 'M'], 1),
            ("popped beats far", ['F', 'M', 'D', 'M'], 2),
            ("never the carrier", ['C', 'M', 'M', 'M'], 3),
            ("the carrier newest: the next newest", ['M', 'M', 'M', 'C'], 2),
            ("carrier and near: the newest free", ['M', 'M', 'C', 'N'], 1),
            ("all near but the carrier", ['N', 'N', 'N', 'C'], 2),
            ("two popped: the newest popped", ['D', 'M', 'D', 'M'], 2),
            ("popped and a carrier", ['C', 'D', 'M', 'M'], 1),
            ("near an enemy loses to mid", ['N', 'M', 'N', 'N'], 1),
            ("on the flag spot loses to mid", ['H', 'H', 'M', 'H'], 2),
            ("far beats mid and the flag spot", ['H', 'M', 'F', 'M'], 2),
            ("far, the oldest", ['F', 'M', 'M', 'M'], 0),
            ("far twice: the newest far", ['F', 'F', 'M', 'N'], 1),
            ("all near: the newest", ['N', 'N', 'N', 'N'], 3),
            ("popped, the oldest", ['D', 'F', 'F', 'F'], 0),
            ("all popped: the newest", ['D', 'D', 'D', 'D'], 3),
            ("mid and near", ['M', 'N', 'N', 'N'], 0),
            ("near an enemy beats on the flag spot", ['H', 'N', 'H', 'N'], 3),
            ("far, popped newest", ['F', 'F', 'F', 'D'], 3),
        ];
        let mut room = started("ctf");
        let blue = room.seat_bots(2);
        let red_flag = flag_of(&room, 1);
        let (fx, fy) = (room.feats[red_flag].cx, room.feats[red_flag].cy);
        let reds: Vec<u8> = room.players.iter().filter(|p| p.team == 1).map(|p| p.id).collect();
        assert_eq!(reds.len(), 4);
        let mut out = vec![];
        for (what, row, want) in rows.iter() {
            // (everyone up, nobody carrying)
            for p in room.players.iter_mut() {
                p.carrying = -1;
            }
            room.carrier.clear();
            for &id in blue.iter().chain(reds.iter()) {
                let i = room.idx(id).unwrap();
                if !room.players[i].alive {
                    room.spawn(i);
                }
            }
            for (n, &r) in reds.iter().enumerate() {
                place(&mut room, r, 16.5 + n as f64, 15.5);
            }
            for (&id, &c) in blue.iter().zip(row.iter()) {
                let i = room.idx(id).unwrap();
                match c {
                    'F' => place(&mut room, id, 17.0, 1.5),
                    'M' => place(&mut room, id, 10.5, 8.5),
                    'H' => place(&mut room, id, fx, fy),
                    'N' => place(&mut room, id, 17.1, 15.5),
                    'D' => room.pop(i, None, "spike", None),
                    'C' => {
                        place(&mut room, id, 24.0, 1.5);
                        room.grab(i, red_flag);
                    }
                    _ => unreachable!(),
                }
            }
            let got = room.calm_pick(&blue).map(|c| c.0);
            out.push(format!("{what}: {} -> {:?}", row.iter().collect::<String>(), got.and_then(|g| blue.iter().position(|&b| b == g))));
            assert_eq!(got, Some(blue[*want]), "{what}: {row:?}");
        }
        eprintln!("join-in-place choice table:\n  {}", out.join("\n  "));
        room.sim.free_world();
    }
    /// a join from watching with no calm bot (every blue bot next to an enemy) waits, watching, and is seated on a bot's
    /// ball when the wait ends, within JOIN_WAIT_TICKS; a calm moment sooner (a bot popped) seats them at once
    #[test]
    fn the_wait_ends_within_its_limit() {
        for pop_one in [false, true] {
            let mut room = started("ctf");
            let blue = room.seat_bots(2);
            let reds: Vec<u8> = room.players.iter().filter(|p| p.team == 1).map(|p| p.id).collect();
            for (n, &r) in reds.iter().enumerate() {
                place(&mut room, r, 16.5 + n as f64 * 1.2, 15.5);
            }
            for (n, &b) in blue.iter().enumerate() {
                place(&mut room, b, 16.5 + n as f64 * 1.2, 14.4);
            }
            let w = room.join("Watcher", None, Some(0), Some("g:w".into()), false).unwrap();
            let i = room.idx(w).unwrap();
            room.set_team(i, 2, false);
            assert_eq!(room.players[room.idx(w).unwrap()].team, 0, "pop {pop_one}: watching while it waits");
            assert_eq!(room.seats.join_waits.len(), 1);
            let t0 = room.tick;
            let mut popped = None;
            while room.players[room.idx(w).unwrap()].team == 0 && room.tick - t0 <= JOIN_WAIT_TICKS + 2 {
                if pop_one && room.tick - t0 == 30 {
                    let k = room.idx(blue[1]).unwrap();
                    room.pop(k, None, "spike", None);
                    popped = Some(blue[1]);
                }
                // (the balls held where they are)
                for (n, &r) in reds.iter().enumerate() {
                    place(&mut room, r, 16.5 + n as f64 * 1.2, 15.5);
                }
                for (n, &b) in blue.iter().enumerate() {
                    if Some(b) != popped && room.idx(b).map_or(false, |k| room.players[k].alive) {
                        place(&mut room, b, 16.5 + n as f64 * 1.2, 14.4);
                    }
                }
                room.step();
            }
            let waited = room.tick - t0;
            let me = &room.players[room.idx(w).unwrap()];
            assert_eq!(me.team, 2, "pop {pop_one}: seated");
            assert!(room.seats.join_waits.is_empty());
            if pop_one {
                assert!(waited <= 32, "pop {pop_one}: the popped bot taken at once ({waited} ticks)");
                assert!(room.idx(blue[1]).is_none(), "the popped bot is the one taken");
            } else {
                assert!(waited >= JOIN_WAIT_TICKS && waited <= JOIN_WAIT_TICKS + 1, "the wait's end ({waited} ticks)");
                assert!(me.alive, "seated on a live ball");
            }
            assert_eq!(room.team_count(2, true), 4, "blue still four balls");
            room.sim.free_world();
        }
    }
    /// a person leaving: a bot takes their ball where it is, the flag with it (drive_for, as before)
    #[test]
    fn a_leave_hands_the_ball_to_a_bot_in_place() {
        let mut room = started("ctf");
        let me = room.players.iter().find(|p| p.bot.is_none()).unwrap().id;
        let i = room.idx(me).unwrap();
        room.players[i].ext.keys_at = Some(room.tick);
        room.grab(i, flag_of(&room, 2));
        let was = at(&room, me);
        room.events.clear();
        room.remove_player(room.idx(me).unwrap());
        let bot = room.players.iter().find(|p| p.carrying >= 0).expect("a bot carries the flag on");
        assert!(bot.bot.is_some() && bot.team == 1);
        let now = at(&room, bot.id);
        assert_eq!((now.0, now.1), (was.0, was.1), "where the leaver was");
        assert!(pops(&room).is_empty(), "nothing popped");
        room.sim.free_world();
    }
    /// outside a played game (the countdown) a join spawns as before; a bots-off room has nothing to take
    #[test]
    fn countdown_join_spawns_as_before() {
        let mut room = room4("ctf");
        room.join("Red1", None, Some(1), Some("g:r1".into()), false).unwrap();
        assert_eq!(room.phase, PHASE_COUNTDOWN);
        assert!(!room.in_place_on());
        let id = room.join("Blue1", None, Some(2), Some("g:b1".into()), false).unwrap();
        assert!(room.players[room.idx(id).unwrap()].alive, "spawned");
        assert!(room.events.iter().all(|e| !matches!(e, Event::Spare { .. })), "no takeover");
        room.sim.free_world();
    }
}
