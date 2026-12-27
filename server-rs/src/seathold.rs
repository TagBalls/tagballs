//! Seats across a dropped connection and a leave (box list item 7), as src/server/room.ts has them: a dropped
//! connection's seat held for the page to come back (Room.dropped, holdTick; shared/seatHoldLive.ts), the same player
//! carried on by a new connection (Room.takeOver: a reconnect or a second tab), a leaver back within the rejoin window
//! (recentLeft: their team, their stats, the rejoin wait), and the bot takeover (shared/takeoverLive.ts: a leaver's
//! ball driven by a stand-in bot, "Name (bot)", where it is, until they come back for it or a newcomer takes it;
//! driveFor, drivenFor, openDriven, dropStaleDriven, takeDriven, swapBalls). A people-only public room (humanOnly,
//! shared/findGameLive.ts PUBLIC_NO_BOTS) has no other bots until a "Bots on" vote.
use super::*;

/// seatHoldLive.ts SEAT_HOLD_MS, SEAT_HOLD_HIDDEN_MS
const SEAT_HOLD_MS: u32 = 15_000;
const SEAT_HOLD_HIDDEN_MS: u32 = 60_000;
/// takeoverLive.ts TAKEOVER_GRACE_S, IDLE_LEAVER_S
const TAKEOVER_GRACE_S: u32 = 5 * 60;
const IDLE_LEAVER_S: u32 = 2 * 60;
/// room.ts REJOIN_WINDOW
const REJOIN_WINDOW: u32 = 60 * 60;
/// room.ts AFK: a live game's player without a key for 15 s is idle for vote kick's "playing now" (votekick.rs
/// vk_active, ext.afk_vk)
const AFK_TICKS: u32 = 15 * 60;
pub(crate) const AFK_SIGN_TICKS: u32 = 30 * 60;

/// recentLeft's entry: who left this live game, when, on what team, with what stats
#[derive(Clone, Debug)]
pub struct Left {
    pub at: u32,
    pub team: u8,
    pub stats: stats::Stats,
    pub name: String,
    pub helped: bool,
    pub help_spent: bool,
    /// left in the start countdown (a refresh before the game: no wait to come back)
    pub pre: bool,
    /// portal-route: their ball's Turn counts, theirs again when they are back in this game (portalroute.rs)
    pub turns: Vec<(u32, u8)>,
    /// portal-route Player: the (team, slot) the ball held, asked back on a rejoin to that team in the same game
    pub slot: Option<(u8, u8)>,
}
/// driven's entry: the bot driving a leaver's ball, since when, the leaver's stats
#[derive(Clone, Debug)]
pub struct Driven {
    pub bot: u8,
    pub at: u32,
    pub stats: stats::Stats,
}

/// the room's seats across leaves (Room.recentLeft and Room.driven, in JavaScript's Map order) and whether it is a
/// people-only public room (Room.humanOnly)
#[derive(Default)]
pub struct Seats {
    pub recent_left: Vec<(String, Left)>,
    pub driven: Vec<(String, Driven)>,
    pub human_only: bool,
    pub banned: Vec<i64>,
    /// spectators in line for the next open spot, first in line first (Room.joinQueue: "Join when a spot opens")
    pub join_queue: Vec<u8>,
    /// join-in-place: the person whose seat the bots' balance fills with a bot's ball (joinplace.rs), while it runs
    pub in_place: Option<u8>,
    /// join-in-place: people sitting down from watching who wait for a calm moment (id, team, until tick)
    pub join_waits: Vec<(u8, u8, u32)>,
    /// away-spectate: the tick someone was last moved to watch for being away (0: nobody), idle.rs
    pub away_moved_at: u32,
    /// leave-to: a deliberate leave frees the seat when its connection closes, bye or not (a room net.rs serves only;
    /// leaveto.rs)
    pub leave_frees: bool,
    /// join-count: a takeover shows a 3 2 1 on the ball first (a room net.rs serves only; joincount.rs)
    pub count_on: bool,
    /// join-count: the balls counting down to a takeover
    pub counts: Vec<super::joincount::TakeCount>,
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.dropped: a connection closed. Leaving on purpose (a goodbye), a bot, or no key to come back by: gone now;
    /// otherwise the seat is held, the ball still (no keys). Returns whether the seat is held.
    pub fn dropped(&mut self, i: usize) -> bool {
        let p = &self.players[i];
        // (leave-to: a deliberate leave, `leave` heard, frees the seat too when its bye was lost; leaveto.rs)
        if p.ext.bye || (p.ext.quit && self.seats.leave_frees) || p.bot.is_some() || p.ext.key.is_none() {
            self.remove_player(i);
            return false;
        }
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.dropped_at = Some(t);
        p.keys = 0;
        p.ext.sent_keys = 0;
        // (its voice is gone with its connection: voice.rs)
        self.voice_dropped(i);
        true
    }
    /// Room.takeOver, the room's part: a new connection carries on as this player (its seat no longer held; the
    /// client counts its inputs afresh). The old connection's message and close, and the init, are the server's.
    pub fn take_over(&mut self, i: usize) {
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.dropped_at = None;
        p.ext.bye = false;
        // (a new connection hears its `rated` again)
        p.ext.rk.rated_sent.clear();
        p.keys = 0;
        p.ext.sent_keys = 0;
        p.ext.last_active = t;
        // (the mode's sync for the new page: Light trails' points, trails.rs)
        let id = p.id;
        self.trails_sync_to(id);
    }
    /// (adapt-02) take_over for a page that moved its own live game onto WebTransport by a move key: the same page, so
    /// its keys stay held (take_over zeroed them until the page's next input, 8 to 9 snapshots of a stopped ball) and
    /// nothing is said again; only the hold, were there one, ends
    pub fn take_over_moved(&mut self, i: usize) {
        let t = self.tick;
        let p = &mut self.players[i];
        p.ext.dropped_at = None;
        p.ext.bye = false;
        p.ext.last_active = t;
    }
    /// what the limit on moves by hand reads (ticket.rs MoveLimit): the game (its first tick in
    /// play), whether it is a rated room's, the ms of play left on its clock (None: no clock running), overtime
    pub fn move_ctx(&self) -> (u32, bool, Option<f64>, bool) {
        let left = (self.phase == crate::room::PHASE_PLAYING && self.phase_ends > self.tick).then(|| (self.phase_ends - self.tick) as f64 * 1000.0 / 60.0);
        (self.next.game_start, self.ranked_room(), left, self.phase == crate::room::PHASE_OVERTIME)
    }
    /// Room.queueInput's bookkeeping: keys that differ from the last ones sent make the player active (keysAt)
    pub fn heard_keys(&mut self, i: usize, keys: u32) {
        let t = self.tick;
        // (every seat's input, every tick: nothing the players list reads, so no mark: msgs.rs ExtCell)
        let e = self.players[i].ext.quiet();
        if keys != e.sent_keys {
            e.last_active = t;
            e.keys_at = Some(t);
        }
        e.sent_keys = keys;
    }
    /// Room.holdTick (once a second): held seats whose time is up go, as a close always did
    pub(crate) fn hold_tick(&mut self) {
        let ids: Vec<u8> = self.players.iter().filter(|p| p.ext.dropped_at.is_some()).map(|p| p.id).collect();
        for id in ids {
            let Some(i) = self.idx(id) else { continue };
            let e = &self.players[i].ext;
            let Some(at) = e.dropped_at else { continue };
            let ms = if e.page_hidden { SEAT_HOLD_HIDDEN_MS } else { SEAT_HOLD_MS };
            if self.tick - at < ms * 60 / 1000 {
                continue;
            }
            self.players[i].ext.dropped_at = None;
            self.remove_player(i);
        }
    }
    /// the bubbles (once a second): typing ends 30 s after the last message; a live game's player on a team without a
    /// key for 30 s shows as away (AFK_SIGN_TICKS), and from 15 s counts as idle for vote kick (AFK_TICKS)
    pub(crate) fn afk_tick(&mut self) {
        let t = self.tick;
        let live = self.phase == PHASE_PLAYING || self.phase == PHASE_OVERTIME;
        let start = self.next.game_start;
        for p in self.players.iter_mut() {
            // (nor a spare ball: nobody drives it, so it never shows as away; spares.rs)
            if p.bot.is_some() || p.spare {
                continue;
            }
            // (typing ends after 30 s with no message: room.ts timerTick)
            if p.ext.typing_at != 0 && t - p.ext.typing_at > 30 * 60 {
                p.ext.typing_at = 0;
            }
            // (the same sum as before, only where it was worked out: live, on a team)
            let idle = if live && p.team != 0 { t - p.ext.last_active.max(start) } else { 0 };
            // (written only when they change: a write marks the players list's ExtCell, msgs.rs)
            let (afk, afk_vk) = (live && p.team != 0 && idle >= AFK_SIGN_TICKS, live && p.team != 0 && idle >= AFK_TICKS);
            if (p.ext.afk, p.ext.afk_vk) != (afk, afk_vk) {
                p.ext.afk = afk;
                p.ext.afk_vk = afk_vk;
            }
        }
    }
    /// removePlayer's first part for a person leaving a live game: their recentLeft entry (the old ones pruned), a
    /// ranked seat held for them (ranked.rs), else a bot to drive their ball when a takeover is on and nobody waits for
    /// the seat (Room.driven)
    pub(crate) fn seat_left(&mut self, i: usize) {
        let p = &self.players[i];
        if p.bot.is_some() || p.team == 0 {
            return;
        }
        let Some(key) = p.ext.key.clone() else { return };
        let quit = p.ext.quit;
        if !quit && self.live() {
            let t = self.tick;
            self.seats.recent_left.retain(|(_, v)| t - v.at <= REJOIN_WINDOW);
            let p = &self.players[i];
            let e = Left { at: t, team: p.team, stats: p.ext.stats.clone(), name: p.name.clone(), helped: p.ext.helped, help_spent: p.ext.help_spent, pre: self.phase == PHASE_COUNTDOWN, turns: p.ext.turns.clone(), slot: p.ext.slot.map(|s| (p.ext.slot_team, s)) };
            // (Map.set: a key already there keeps its place)
            match self.seats.recent_left.iter_mut().find(|x| x.0 == key) {
                Some(x) => x.1 = e,
                None => self.seats.recent_left.push((key.clone(), e)),
            }
            // (left a public game while it was played: their win streak ends unless they're back by the end)
            self.rec_quit(i);
        }
        // (a ranked game: a bot holds the seat, seatLeft)
        self.rk_seat_left(i, false);
        if !quit && !self.held(Some(&key)) && self.takeover_ok() && !self.seat_wanted() {
            let stats = self.players[i].ext.stats.clone();
            if let Some(bot) = self.drive_for(i) {
                let e = Driven { bot, at: self.tick, stats };
                match self.seats.driven.iter_mut().find(|x| x.0 == key) {
                    Some(x) => x.1 = e,
                    None => self.seats.driven.push((key, e)),
                }
            }
        }
    }
    /// Room.takeoverOk: a leaver's ball goes to a bot in a public game (not a duel's) or a custom game with bots on,
    /// while a game is on
    pub(crate) fn takeover_ok(&self) -> bool {
        // (never in a scrim: scrims.rs)
        !self.is_match() && self.live() && if self.is_private { self.private_bots } else { !self.duel.line }
    }
    /// Room.seatWanted: someone watching only because the teams were full gets the seat
    fn seat_wanted(&self) -> bool {
        !self.seats.join_queue.is_empty() || self.players.iter().any(|p| p.bot.is_none() && p.ext_waiting())
    }
    /// the 'queue' message: a spectator in line for the next open spot, or out of it
    pub(crate) fn on_queue(&mut self, i: usize, on: bool) {
        let p = &self.players[i];
        if p.bot.is_some() {
            return;
        }
        let (id, team) = (p.id, p.team);
        // (group-hold: a group's member who leaves the line watches by choice: held or first no more, groups.rs)
        if !on && (p.ext.grp.wait.is_some() || p.ext.grp.first) {
            let p = &mut self.players[i];
            p.ext.grp.wait = None;
            p.ext.grp.first = false;
            p.waiting = false;
        }
        let has = self.seats.join_queue.contains(&id);
        // (8 changes in 5 s at most, leaving always works; nothing changed: nothing at all, floods.rs)
        if on && !has && team == 0 {
            if !self.list_flip(i) {
                return;
            }
            self.seats.join_queue.push(id);
        } else if !on && has {
            self.list_flip(i);
            self.seats.join_queue.retain(|q| *q != id);
        } else {
            return;
        }
        self.fill_from_queue();
    }
    /// Room.fillFromQueue (twice a second while anyone's in line, and on each 'queue'): a team with fewer people than
    /// its size takes the first in line (as their own switch, so its rules hold); not in a ranked game, whose seats come
    /// from the ranked line
    pub(crate) fn fill_from_queue(&mut self) {
        while let Some(&id) = self.seats.join_queue.first() {
            if self.ranked_live() {
                return;
            }
            let Some(i) = self.idx(id).filter(|&i| self.players[i].bot.is_none() && self.players[i].team == 0) else {
                self.seats.join_queue.remove(0);
                continue;
            };
            let (r, b, size) = (self.team_count(1, false), self.team_count(2, false), self.team_size);
            let team = if self.n_teams() > 2 {
                // (3 or 4 teams: the emptiest with a seat, fourteams.rs)
                match self.emptiest_team(true) {
                    Some(t) => t,
                    None => return,
                }
            } else if r < size && (r <= b || b >= size) {
                1
            } else if b < size {
                2
            } else {
                return;
            };
            // (nor into a seat a group's hold keeps for its members on the way: groups.rs held_seat; the emptiest team's
            // seat is the last any hold keeps)
            if self.held_seat(team) {
                return;
            }
            self.set_team(i, team, false);
            // (refused, a rule held them back: tried again later)
            if self.idx(id).map_or(true, |i| self.players[i].team == 0) {
                return;
            }
            self.seats.join_queue.remove(0);
        }
    }
    /// Room.driveFor: a bot takes over the leaver's ball where it is (swapBalls: flag, powerups, popped or not); the
    /// leaver is left with the bot's fresh ball, gone at once (no pop). None: a leaver who never pressed a key, or
    /// none for IDLE_LEAVER_S, leaves their seat free (not a ranked seat's stand-in: those are held for anyone).
    pub(crate) fn drive_for(&mut self, i: usize) -> Option<u8> {
        // (no stand-in in a game nothing here thinks for bots in: eggbrain.rs no_bots_here)
        if self.no_bots_here() {
            return None;
        }
        let p = &self.players[i];
        if p.team == 0 || p.ext.key.is_none() {
            return None;
        }
        if p.ext.keys_at.map_or(true, |k| self.tick - k > IDLE_LEAVER_S * 60) && !self.ranked_live() {
            return None;
        }
        let (team, pname, pid) = (p.team, p.name.clone(), p.id);
        let name = self.bot_name();
        let bot = self.add_bot(team, &name)?;
        let b = self.idx(bot)?;
        let level = if self.is_private { self.settings["botLevel"].as_str().unwrap_or("expert").to_string() } else { "expert".to_string() };
        self.players[b].bot = Some(level);
        self.swap_balls(i, b);
        let key = self.players[i].ext.key.clone();
        let bp = &mut self.players[b];
        bp.ext.stand_key = key;
        bp.ext.stand_for = Some(pname.clone());
        bp.name = format!("{pname} (bot)");
        // (the leaver's ball now is the bot's fresh one: gone)
        if self.players[i].h >= 0 {
            let (h, sh) = (self.players[i].h, self.players[i].shape);
            self.sim.destroy_ball(h, sh);
            self.players[i].h = -1;
            self.players[i].shape = -1;
        }
        self.players[i].alive = false;
        if self.players[b].h >= 0 {
            let body = self.sim.body(self.players[b].h);
            let (x, y) = (body.px, body.py);
            self.events.push(Event::Spare { id: bot, from: pid, x, y, pu: vec![] });
        }
        // (join-count: the ball holds still while it counts 3 2 1, then the stand-in plays; joincount.rs)
        if self.count_here() {
            self.count_start(bot, 0, true);
        }
        Some(bot)
    }
    /// Room.drivenFor: the bot driving this key's ball (a takeover, or a ranked seat's stand-in), if it's still on
    pub(crate) fn driven_for(&mut self, key: &str) -> Option<u8> {
        self.drop_stale_driven();
        let bot = self.players.iter().find(|p| p.bot.is_some() && p.ext.stand_key.as_deref() == Some(key))?;
        (self.seats.driven.iter().any(|d| d.0 == key) || self.ranked.holds.iter().any(|h| h.key == key && h.bot_id == bot.id)).then_some(bot.id)
    }
    /// Room.settleStandIns: someone back on a team (a join, a team change): a bot still standing in for them (a ranked
    /// seat's stand-in or a takeover bot) that isn't held or driven for them any more, or drives for them on this same
    /// team, wasn't handed back: it goes now, so the team never keeps an extra ball. Not a bot driving their old ball on
    /// the other team.
    pub(crate) fn settle_stand_ins(&mut self, pid: u8) {
        let Some(i) = self.idx(pid) else { return };
        let p = &self.players[i];
        let Some(key) = p.ext.key.clone().filter(|k| !k.is_empty() && p.bot.is_none() && p.team != 0) else { return };
        if self.ranked.holds.iter().any(|h| h.key == key) || self.duel_held_key(Some(&key)) {
            return;
        }
        let team = p.team;
        let bots: Vec<u8> = self.players.iter().filter(|o| o.bot.is_some() && o.ext.stand_key.as_deref() == Some(key.as_str())).map(|o| o.id).collect();
        for b in bots {
            let Some(k) = self.idx(b) else { continue };
            let d = self.seats.driven.iter().position(|d| d.0 == key && d.1.bot == b);
            if d.is_some() && self.players[k].team != team {
                continue;
            }
            if let Some(d) = d {
                self.seats.driven.remove(d);
            }
            self.remove_player(k);
        }
    }
    /// Room.openDriven: the oldest ball a bot drives for someone who hasn't come back
    pub(crate) fn open_driven(&mut self) -> Option<u8> {
        self.drop_stale_driven();
        let mut list: Vec<(u32, u8)> = self.seats.driven.iter().map(|d| (d.1.at, d.1.bot)).collect();
        list.sort_by_key(|x| x.0);
        list.into_iter().find(|&(_, b)| self.idx(b).map_or(false, |i| self.players[i].bot.is_some())).map(|x| x.1)
    }
    /// Room.dropStaleDriven: past the grace the bot plays on as itself (its own name back); in a people-only public
    /// room without "Bots on" it goes and the seat is free
    pub(crate) fn drop_stale_driven(&mut self) {
        let keys: Vec<String> = self.seats.driven.iter().map(|d| d.0.clone()).collect();
        for k in keys {
            let Some(d) = self.seats.driven.iter().find(|d| d.0 == k).map(|d| d.1.clone()) else { continue };
            let b = self.idx(d.bot).filter(|&b| self.players[b].bot.is_some());
            if b.is_some() && self.tick - d.at < TAKEOVER_GRACE_S * 60 {
                continue;
            }
            self.seats.driven.retain(|x| x.0 != k);
            let Some(b) = b.filter(|&b| self.players[b].ext.stand_key.as_deref() == Some(k.as_str())) else { continue };
            // (a ranked seat held for them: its stand-in stays)
            if self.held(Some(&k)) {
                continue;
            }
            if self.seats.human_only && !self.is_private && self.next.bots_off {
                self.remove_player(b);
                continue;
            }
            self.players[b].ext.stand_key = None;
            self.players[b].ext.stand_for = None;
            self.players[b].name = self.bot_name();
        }
    }
    /// Room.takeDriven: p takes over the bot's ball where it is (their own back, or a bot-driven one as a newcomer);
    /// the bot goes
    pub(crate) fn take_driven(&mut self, pid: u8, bot: u8, own: bool) {
        self.seats.driven.retain(|d| d.1.bot != bot);
        let (Some(i), Some(b)) = (self.idx(pid), self.idx(bot)) else { return };
        self.swap_balls(i, b);
        if self.players[i].h >= 0 {
            let body = self.sim.body(self.players[i].h);
            let (x, y) = (body.px, body.py);
            self.events.push(Event::Spare { id: pid, from: bot, x, y, pu: vec![] });
        }
        // (join-count: the ball holds still while it counts 3 2 1, then its person plays; joincount.rs)
        if self.count_here() {
            self.count_start(pid, 0, true);
        }
        if self.players[b].h >= 0 {
            let (h, sh) = (self.players[b].h, self.players[b].shape);
            self.sim.destroy_ball(h, sh);
            self.players[b].h = -1;
            self.players[b].shape = -1;
        }
        self.players[b].alive = false;
        self.players[b].ext.stand_key = None;
        let stand_for = self.players[b].ext.stand_for.clone();
        self.remove_player(b);
        if !own {
            self.tell(pid, &format!("You took over {}\u{2019}s ball.", stand_for.as_deref().unwrap_or("a bot")));
        }
    }
    pub(crate) fn swap_turns(&mut self, a: usize, b: usize) {
        let ta = std::mem::take(&mut self.players[a].ext.quiet().turns);
        let tb = std::mem::replace(&mut self.players[b].ext.quiet().turns, ta);
        self.players[a].ext.quiet().turns = tb;
    }
    pub(crate) fn swap_balls(&mut self, a: usize, b: usize) {
        assert!(a != b);
        let (lo, hi) = if a < b { (a, b) } else { (b, a) };
        let (x, y) = self.players.split_at_mut(hi);
        let (p, q) = (&mut x[lo], &mut y[0]);
        macro_rules! sw {
            ($($f:ident),*) => { $(std::mem::swap(&mut p.$f, &mut q.$f);)* };
        }
        sw!(h, alive, respawn_at, carrying, pu, pu_at, portal_lock, next_spawn, spawn_shown, shield_until, ppx, ppy, pvx, pvy, gate_pass, spike_pass, swap_safe, pu_in, pad_in, born, shape, cat, mask, group, mass, inertia, base_mass, base_inertia, stun, slow, frozen, iced, dash, dash_cd, oil, oily, sit, grapple, hook, pw);
        // (the gravity state goes with the ball: Player.jump and checkpoints are in BALL_KEYS, the gravity powers ride
        // the body; which checkpoint a popped player picked stays theirs. Before bots could stand in on a gravity map,
        // gravbrain.rs, nothing swapped a ball there)
        std::mem::swap(&mut p.gj, &mut q.gj);
        // (guardReady goes with the ball, BALL_KEYS: teammech.rs)
        std::mem::swap(&mut p.tm.guard_ready, &mut q.tm.guard_ready);
        std::mem::swap(&mut p.gj.cp_choice, &mut q.gj.cp_choice);
        if p.ext.rpin != q.ext.rpin {
            std::mem::swap(&mut p.ext.rpin, &mut q.ext.rpin);
        }
        if p.ext.slot != q.ext.slot || p.ext.slot_team != q.ext.slot_team {
            std::mem::swap(&mut p.ext.slot, &mut q.ext.slot);
            std::mem::swap(&mut p.ext.slot_team, &mut q.ext.slot_team);
        }
        for k in [a, b] {
            let p = &mut self.players[k];
            if p.h < 0 {
                continue;
            }
            // (the body's user data names its new player; a key held through the switch isn't a fresh press)
            p.action = p.keys & 16 != 0;
            let (sh, id) = (p.shape, p.id);
            if let Some(Some(s)) = self.sim.shapes.get_mut(sh as usize) {
                s.ball_id = id;
            }
        }
        let (ia, ib) = (self.players[a].id, self.players[b].id);
        for c in self.carrier.iter_mut() {
            c.1 = if c.1 == ia { ib } else if c.1 == ib { ia } else { c.1 };
        }
        // (the egg's holder and thrower go with the ball: eggbrain.rs)
        self.egg_swap(ia, ib);
        // (bodyguard links on either let go: teammech.rs)
        self.guard_swapped(ia, ib);
    }
    /// Room.seatReset at a new game: stand-ins become ordinary bots (their own names back)
    pub(crate) fn seat_reset(&mut self) {
        self.seats.driven.clear();
        // (a new game's ranked marks: ranked.rs)
        self.rk_reset();
        for i in 0..self.players.len() {
            if self.players[i].bot.is_none() || self.players[i].ext.stand_key.is_none() {
                continue;
            }
            self.players[i].ext.stand_key = None;
            self.players[i].ext.stand_for = None;
            if self.players[i].name.ends_with(" (bot)") {
                self.players[i].name = self.bot_name();
            }
        }
    }
}

impl Player {
    /// watching only because the teams were full (Player.waiting on a spectator)
    fn ext_waiting(&self) -> bool {
        self.waiting && self.team == 0
    }
}
