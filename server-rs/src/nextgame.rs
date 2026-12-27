//! A public room's next game (src/server/room.ts: endGame's next map and vote, phaseTick's vote close and next game,
//! nextMapId, drawVoteOptions, voteWinner, changeMap and loadMap, remixTeams with shared/remix.ts, swapSides,
//! startCountdown). The rotation is the room's maps; the base's catalog holds each one's MapDef and what the
//! TypeScript room works out from it (the powerups it gives, its mode), so the Rust room plays every map of it from its
//! MapDef. The test room's line plays only its rotation: no "For fun" pick and no other mode's card in the vote (a
//! Node room on the CTF line offers Eggball and the fun pick), so its vote is drawVoteOptions' own: the next map, the
//! others shuffled, a rematch.
use super::*;
use std::collections::HashMap;

/// constants.ts TIMING.firstCountdown and startCountdown
pub const FIRST_COUNTDOWN: u32 = 10 * 60;
pub const START_COUNTDOWN: u32 = 10 * 60;
pub const CASUAL_COUNTDOWN: u32 = 20 * 60;
/// room.ts REVEAL_TICKS (the vote's result shown before the countdown) and REMATCH_MAX
pub const REVEAL_TICKS: u32 = 4 * 60;
const REMATCH_MAX: u32 = 2;
/// protocol.ts REMATCH_VOTE
pub const REMATCH: &str = "rematch";
/// ranks.ts START_RATING less remix.ts GUEST_GAP: the skill of anyone without a rating in the room's queue
const GUEST_SKILL: f64 = 1000.0 - 50.0;
/// room.ts TEST_CHANCE: how often a map under test comes up instead of the next rotation map
const TEST_CHANCE: f64 = 0.1;

/// one map the room may play: its MapDef, the powerups a public game of it gives, its mode (queueOf)
pub struct MapEntry {
    /// (shared by every room of a process that has the same base, base_shared)
    pub map: std::rc::Rc<Value>,
    pub pu_kinds: Value,
    pub mode: String,
}

#[derive(Default)]
pub struct Next {
    /// the recording's base (physics, timing, settings) a new map is built with (one copy for every room made from the
    /// same base: base_shared)
    pub base: std::rc::Rc<Value>,
    /// map changes so far (Room.changeMap sends every page an init each time, the same map again too: a restart, a
    /// rematch; net.rs step_room)
    pub map_gen: u64,
    pub rotation: Vec<String>,
    pub catalog: HashMap<String, MapEntry>,
    /// the line's built-in rotation per saved list (shared/maps lineKeys and rotationFor: capture the flag's are ctf
    /// and nf), from the base recording; empty for an older one
    pub rotations: Vec<(String, Vec<String>)>,
    /// a home-mode line's room (shared/maps MIX_LINES: capture the flag's, serve's TB_QUEUE ctf): its vote is
    /// drawMixedOptions' less the cards tb-rooms can't play; the alternate mode's built-in rotation's length (Eggball's:
    /// the vote still shuffles it, then finds none it can play); built-in maps World removed (isRemovedBuiltin)
    pub mix_line: bool,
    /// the alternate card's rotation (Eggball's built-in maps): its maps the catalog holds can be played
    pub alt: Vec<String>,
    /// the room's line (Room.queue) as the base names it: 'duel' (duel.rs), 'egg6' (eggline.rs); empty for the others
    pub queue: String,
    pub removed: Vec<String>,
    pub mode_added: Vec<String>,
    /// someone came in on a region of their own choosing (host.ts connect: Room.regionPinned): gathering never moves
    /// this room across regions (the report's `pinned`)
    pub region_pinned: bool,
    /// an Any line's room: its home mode, its first game's (Room.homeAt)
    pub home_at: Option<String>,
    /// published maps World's `mapdefs` gave that this room can play (rotations.rs), and the maps under test in the
    /// line not in its rotation (Room.testPool)
    pub published: Vec<String>,
    pub test_pool: Vec<String>,
    pub originals: Vec<(String, MapEntry)>,
    /// nextMapId's shuffled deck and the last few maps played
    deck: Vec<String>,
    last_maps: Vec<String>,
    /// the vote: its choices, and each voter's (in the order they first voted)
    pub options: Vec<String>,
    votes: Vec<(u8, Vec<String>)>,
    /// what the vote chose once it closed: the map, and whether it's the rematch
    pub next_up: Option<(String, bool)>,
    /// endGame's next map (the vote's fallback)
    pub(crate) pending_next: String,
    rematch_run: u32,
    remix_next: bool,
    /// the next body's birth number (Player.born)
    pub born: i64,
    /// stay and chat (Room.chill) and skip wait (Room.waitSkip), end screens in a row that stayed, a revote's first
    /// choice (voteFallback)
    pub chill: Chill,
    pub chill_run: u32,
    pub wait_votes: Vec<u8>,
    pub wait_go: bool,
    pub vote_fallback: String,
    /// bots off by vote (Room.botMode 'backfill'), the votes, the smaller side's most people this game (botPeak), the
    /// people seen and when more came (humansSeen, humansAt)
    pub bots_off: bool,
    pub bot_votes: Vec<u8>,
    /// the bots vote's chat lines (Room.botRound less 1, botVoteLive, botSaid: who has had their line this round)
    pub bot_round: u32,
    pub bot_live: bool,
    pub bot_said: Vec<u8>,
    pub bot_peak: usize,
    pub humans_seen: usize,
    pub humans_at: u32,
    /// Room.hostId, and the no-team colors' join counter (ffaSeqN)
    pub host_id: u8,
    pub ffa_seq_n: u32,
    /// the match stats' tracker (stats.rs) and the game's first tick in play (gameStartTick)
    pub tracker: super::stats::Tracker,
    pub game_start: u32,
    /// the bots' emotes (emotes.rs), and whether the TypeScript room counts this one a ranked room (its bots quieter)
    pub emotes: super::emotes::Emotes,
    pub ranked_room: bool,
    /// the For fun pick (funVote.ts): drawn at all (a recording without FUN=1 never drew it), this vote's, and a fun game
    /// being played now (once: no rematch, no detour, not one of the recent maps)
    pub fun_on: bool,
    /// the For fun card as a TypeScript room draws it, bots not holding a card back (a page's public local game, base.rs
    /// local_vote; tb-rooms never sets it: funvote.rs)
    pub fun_bots: bool,
    pub fun_vote: String,
    pub fun_playing: bool,
    /// the vote lines said this game, "<kind>:<player id>" (Room.voteSaid, floods.rs)
    pub vote_said: Vec<String>,
    /// casual-count: a served public room on the CTF, NF or Any line (net.rs); its capture the flag and neutral flag
    /// games count CASUAL_COUNTDOWN (Room::count_len). Never set in a recording, a custom game or the page's own room
    pub casual: bool,
}

/// Room.chillFresh: the votes to stay, to be ready, to revote, for more time (ids in the order they voted), whether
/// it's on and going, when the map vote closes, revotes so far, when the break began
#[derive(Default, Clone)]
pub struct Chill {
    pub votes: Vec<u8>,
    pub ready: Vec<u8>,
    pub revote: Vec<u8>,
    pub more: Vec<u8>,
    pub on: bool,
    pub go: bool,
    pub vote_closes: u32,
    pub revotes: u32,
    pub start: u32,
}

impl Next {
    /// a voter's backing of any choice
    pub fn has_voted(&self, id: u8) -> bool {
        self.votes.iter().any(|v| v.0 == id)
    }
    /// the base's rotation and catalog (trace-record.ts ROTATION; none: the room plays its one map again)
    pub fn load(&mut self, base: &Value) {
        let (shared, maps) = base_shared(base);
        self.base = shared;
        self.born = 1 << 32;
        for id in base["rotation"].as_array().cloned().unwrap_or_default() {
            if let Some(id) = id.as_str() {
                self.rotation.push(id.to_string());
            }
        }
        if let Some(r) = base["rotations"].as_object() {
            self.rotations = r.iter().map(|(k, v)| (k.clone(), v.as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect()).unwrap_or_default())).collect();
        }
        // (MIX recordings: the room is on its home-mode line, and the alternate's rotation)
        self.mix_line = base["mixLine"] == true;
        self.queue = base["queue"].as_str().unwrap_or("").to_string();
        self.fun_on = base["funPick"] == true;
        self.fun_bots = base["funBots"] == true;
        self.alt = base["altRotation"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
        if let Some(c) = base["catalog"].as_object() {
            for ((id, e), map) in c.iter().zip(maps.iter()) {
                self.catalog.insert(id.clone(), MapEntry { map: map.clone(), pu_kinds: e["puKinds"].clone(), mode: e["mode"].as_str().unwrap_or("ctf").to_string() });
            }
        }
    }
}

thread_local! {
    /// base_shared's bases: each base's JSON text, the one copy, and its catalog's maps in order (the last 4 bases)
    static BASES: std::cell::RefCell<Vec<(String, std::rc::Rc<Value>, std::rc::Rc<Vec<std::rc::Rc<Value>>>)>> = const { std::cell::RefCell::new(Vec::new()) };
}
/// One copy of a base (and of each map in its catalog) for every room a process makes from it: a public line's base
/// carries its rotation's maps, about a megabyte as values, which every room held its own two copies of (base and
/// catalog). Nothing changes a base or a catalog map after it is read: a room's own catalog entries (published,
/// custom maps) are its own.
pub fn base_shared(base: &Value) -> (std::rc::Rc<Value>, std::rc::Rc<Vec<std::rc::Rc<Value>>>) {
    let key = crate::session::json_text(base);
    BASES.with(|b| {
        let mut b = b.borrow_mut();
        if let Some(e) = b.iter().find(|e| e.0 == key) {
            return (e.1.clone(), e.2.clone());
        }
        let maps: Vec<std::rc::Rc<Value>> = base["catalog"].as_object().map_or(vec![], |c| c.values().map(|e| std::rc::Rc::new(e["map"].clone())).collect());
        let e = (key, std::rc::Rc::new(base.clone()), std::rc::Rc::new(maps));
        if b.len() >= 4 {
            b.remove(0);
        }
        b.push(e);
        let e = b.last().unwrap();
        (e.1.clone(), e.2.clone())
    })
}

impl Next {
    pub fn apply_saved(&mut self, saved: &Value, open: bool) {
        if self.rotations.is_empty() {
            return;
        }
        self.take_maps(saved);
        let set = |k: &str| saved[k].as_array().map(|a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect::<std::collections::HashSet<_>>()).unwrap_or_default();
        // (publicRoom.ts: the removed built-ins are set only when the answer lists them; the report's answer sets them
        // too, updatehold.rs set_update)
        if saved["removed"].is_array() {
            self.removed = { let mut r: Vec<String> = set("removed").into_iter().collect(); r.sort(); r };
        }
        let (hidden, removed) = (set("hidden"), self.removed.iter().cloned().collect::<std::collections::HashSet<_>>());
        let mut any_custom = false;
        let mut list: Vec<String> = vec![];
        for (k, builtin) in &self.rotations {
            let custom: Vec<String> = saved["rotation"][k].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).filter(|id| self.catalog.contains_key(*id) && !hidden.contains(*id)).map(String::from).collect()).unwrap_or_default();
            let unremoved: Vec<String> = builtin.iter().filter(|id| !removed.contains(*id)).cloned().collect();
            let fallback: Vec<String> = unremoved.iter().filter(|id| !hidden.contains(*id)).cloned().collect();
            any_custom |= !custom.is_empty();
            let chosen = if !custom.is_empty() { custom } else if !fallback.is_empty() { fallback } else { unremoved };
            for id in chosen {
                if !list.contains(&id) {
                    list.push(id);
                }
            }
        }
        if (open || any_custom) && !list.is_empty() {
            self.rotation = list;
        }
        // (maps under test in the line, loaded and not in the rotation: Room.testPool)
        self.test_pool = self.tests_of(saved).into_iter().filter(|id| self.published.contains(id) && !self.rotation.contains(id)).collect();
    }
}

/// `list.sort(() => Math.random() - 0.5)` as V8 runs it (third_party/v8/builtins/array-sort.tq, TimSort): runs of at
/// least ComputeMinRunLength (CountAndMakeRun, then BinaryInsertionSort up to it), merged as they are pushed
/// (MergeCollapse) and at the end (MergeForceCollapse) with galloping (GallopLeft, GallopRight, MergeLow, MergeHigh;
/// minGallop kept across merges). Each comparison is one draw; the comparator never looks at the items, so only the
/// order of the draws and what each result does matter. Under 64 items it is one run and no merge. Any length works
/// (tools/sort-check.ts compares it with Node's sort, 2 to 500 items).
pub fn v8_random_sort<T: Clone>(list: &mut [T], rnd: &mut dyn FnMut() -> f64) {
    let n = list.len();
    if n < 2 {
        return;
    }
    let mut ts = TimSort { a: list, rnd, runs: vec![], min_gallop: MIN_GALLOP_WINS };
    let min_run = min_run_length(n);
    let (mut low, mut remaining) = (0usize, n);
    while remaining != 0 {
        let mut run = ts.count_and_make_run(low, low + remaining);
        if run < min_run {
            let forced = min_run.min(remaining);
            ts.binary_insertion_sort(low, low + run, low + forced);
            run = forced;
        }
        ts.runs.push((low, run));
        ts.merge_collapse();
        low += run;
        remaining -= run;
    }
    ts.merge_force_collapse();
}

/// `tb-rooms vsort <n> <seed>` (tools/sort-check.ts): 0..n shuffled by v8_random_sort with trace-record.ts's seeded
/// Math.random (mulberry32); prints the order and how many draws it took
pub fn sort_check(n: usize, seed: u32) {
    let mut s = seed;
    let mut draws = 0u64;
    let mut rnd = || {
        draws += 1;
        s = s.wrapping_add(0x6d2b79f5);
        let mut t = s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4294967296.0
    };
    let mut list: Vec<usize> = (0..n).collect();
    v8_random_sort(&mut list, &mut rnd);
    let order: Vec<String> = list.iter().map(|x| x.to_string()).collect();
    say!("{} {}", draws, order.join(","));
}

/// array-sort.tq kMinGallopWins
const MIN_GALLOP_WINS: usize = 7;

/// array-sort.tq ComputeMinRunLength
fn min_run_length(mut n: usize) -> usize {
    let mut r = 0;
    while n >= 64 {
        r |= n & 1;
        n >>= 1;
    }
    n + r
}

/// array-sort.tq's sort state: the work array, the comparator, the pending runs (base, length), minGallop
struct TimSort<'a, 'r, T> {
    a: &'a mut [T],
    rnd: &'r mut dyn FnMut() -> f64,
    runs: Vec<(usize, usize)>,
    min_gallop: usize,
}

impl<T: Clone> TimSort<'_, '_, T> {
    /// the comparator's answer, `Math.random() - 0.5`
    fn cmp(&mut self) -> f64 {
        (self.rnd)() - 0.5
    }
    fn count_and_make_run(&mut self, low_arg: usize, high: usize) -> usize {
        let low = low_arg + 1;
        if low == high {
            return 1;
        }
        let mut run = 2;
        let desc = self.cmp() < 0.0;
        for _ in low + 1..high {
            let o = self.cmp();
            if (desc && o >= 0.0) || (!desc && o < 0.0) {
                break;
            }
            run += 1;
        }
        if desc {
            self.a[low_arg..low_arg + run].reverse();
        }
        run
    }
    fn binary_insertion_sort(&mut self, low: usize, start_arg: usize, high: usize) {
        let mut start = if low == start_arg { start_arg + 1 } else { start_arg };
        while start < high {
            let (mut left, mut right) = (low, start);
            let pivot = self.a[start].clone();
            while left < right {
                let mid = left + ((right - left) >> 1);
                if self.cmp() < 0.0 {
                    right = mid;
                } else {
                    left = mid + 1;
                }
            }
            let mut p = start;
            while p > left {
                self.a[p] = self.a[p - 1].clone();
                p -= 1;
            }
            self.a[left] = pivot;
            start += 1;
        }
    }
    fn len(&self, i: usize) -> usize {
        self.runs[i].1
    }
    /// RunInvariantEstablished
    fn invariant(&self, n: usize) -> bool {
        n < 2 || self.len(n - 2) > self.len(n - 1) + self.len(n)
    }
    fn merge_collapse(&mut self) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            if !self.invariant(n + 1) || !self.invariant(n) {
                if self.len(n - 1) < self.len(n + 1) {
                    n -= 1;
                }
                self.merge_at(n);
            } else if self.len(n) <= self.len(n + 1) {
                self.merge_at(n);
            } else {
                break;
            }
        }
    }
    fn merge_force_collapse(&mut self) {
        while self.runs.len() > 1 {
            let mut n = self.runs.len() - 2;
            if n > 0 && self.len(n - 1) < self.len(n + 1) {
                n -= 1;
            }
            self.merge_at(n);
        }
    }
    fn merge_at(&mut self, i: usize) {
        let (mut base_a, mut len_a) = self.runs[i];
        let (base_b, mut len_b) = self.runs[i + 1];
        self.runs[i].1 = len_a + len_b;
        self.runs.remove(i + 1);
        let k = self.gallop_right(base_a, len_a, 0);
        base_a += k;
        len_a -= k;
        if len_a == 0 {
            return;
        }
        len_b = self.gallop_left(base_b, len_b, len_b - 1);
        if len_b == 0 {
            return;
        }
        if len_a <= len_b {
            self.merge_low(base_a, len_a, base_b, len_b);
        } else {
            self.merge_high(base_a, len_a, base_b, len_b);
        }
    }
    /// GallopLeft(array, key, base, length, hint): `order` is Compare(element, key)
    fn gallop_left(&mut self, _base: usize, length: usize, hint: usize) -> usize {
        let (mut last, mut ofs) = (0usize, 1usize);
        if self.cmp() < 0.0 {
            let max = length - hint;
            while ofs < max {
                if self.cmp() >= 0.0 {
                    break;
                }
                last = ofs;
                ofs = (ofs << 1) + 1;
            }
            ofs = ofs.min(max);
            last += hint;
            ofs += hint;
        } else {
            let max = hint + 1;
            while ofs < max {
                if self.cmp() < 0.0 {
                    break;
                }
                last = ofs;
                ofs = (ofs << 1) + 1;
            }
            ofs = ofs.min(max);
            let tmp = last;
            // (hint - ofs is -1 at the far end: lastOfs then goes up by one below)
            last = (hint + 1).wrapping_sub(ofs);
            ofs = hint - tmp;
            return self.gallop_binary_left(last, ofs);
        }
        self.gallop_binary_left(last + 1, ofs)
    }
    fn gallop_binary_left(&mut self, mut last: usize, mut ofs: usize) -> usize {
        while last < ofs {
            let m = last + ((ofs - last) >> 1);
            if self.cmp() < 0.0 {
                last = m + 1;
            } else {
                ofs = m;
            }
        }
        ofs
    }
    /// GallopRight(array, key, base, length, hint): `order` is Compare(key, element)
    fn gallop_right(&mut self, _base: usize, length: usize, hint: usize) -> usize {
        let (mut last, mut ofs) = (0usize, 1usize);
        if self.cmp() < 0.0 {
            let max = hint + 1;
            while ofs < max {
                if self.cmp() >= 0.0 {
                    break;
                }
                last = ofs;
                ofs = (ofs << 1) + 1;
            }
            ofs = ofs.min(max);
            let tmp = last;
            last = (hint + 1).wrapping_sub(ofs);
            ofs = hint - tmp;
            return self.gallop_binary_right(last, ofs);
        } else {
            let max = length - hint;
            while ofs < max {
                if self.cmp() < 0.0 {
                    break;
                }
                last = ofs;
                ofs = (ofs << 1) + 1;
            }
            ofs = ofs.min(max);
            last += hint;
            ofs += hint;
        }
        self.gallop_binary_right(last + 1, ofs)
    }
    fn gallop_binary_right(&mut self, mut last: usize, mut ofs: usize) -> usize {
        while last < ofs {
            let m = last + ((ofs - last) >> 1);
            if self.cmp() < 0.0 {
                ofs = m;
            } else {
                last = m + 1;
            }
        }
        ofs
    }
    fn merge_low(&mut self, base_a: usize, len_a0: usize, base_b: usize, len_b0: usize) {
        let (mut len_a, mut len_b) = (len_a0, len_b0);
        let temp: Vec<T> = self.a[base_a..base_a + len_a].to_vec();
        let (mut dest, mut ct, mut cb) = (base_a, 0usize, base_b);
        self.a[dest] = self.a[cb].clone();
        dest += 1;
        cb += 1;
        // (0 Succeed, 1 CopyB)
        let end;
        len_b -= 1;
        if len_b == 0 {
            end = 0;
        } else if len_a == 1 {
            end = 1;
        } else {
            let mut min_gallop = self.min_gallop;
            end = 'outer: loop {
                let (mut wins_a, mut wins_b) = (0usize, 0usize);
                loop {
                    if self.cmp() < 0.0 {
                        self.a[dest] = self.a[cb].clone();
                        dest += 1;
                        cb += 1;
                        wins_b += 1;
                        len_b -= 1;
                        wins_a = 0;
                        if len_b == 0 {
                            break 'outer 0;
                        }
                        if wins_b >= min_gallop {
                            break;
                        }
                    } else {
                        self.a[dest] = temp[ct].clone();
                        dest += 1;
                        ct += 1;
                        wins_a += 1;
                        len_a -= 1;
                        wins_b = 0;
                        if len_a == 1 {
                            break 'outer 1;
                        }
                        if wins_a >= min_gallop {
                            break;
                        }
                    }
                }
                min_gallop += 1;
                let mut first = true;
                while wins_a >= MIN_GALLOP_WINS || wins_b >= MIN_GALLOP_WINS || first {
                    first = false;
                    min_gallop = 1.max(min_gallop - 1);
                    self.min_gallop = min_gallop;
                    wins_a = self.gallop_right(ct, len_a, 0);
                    if wins_a > 0 {
                        for j in 0..wins_a {
                            self.a[dest + j] = temp[ct + j].clone();
                        }
                        dest += wins_a;
                        ct += wins_a;
                        len_a -= wins_a;
                        if len_a == 1 {
                            break 'outer 1;
                        }
                        if len_a == 0 {
                            break 'outer 0;
                        }
                    }
                    self.a[dest] = self.a[cb].clone();
                    dest += 1;
                    cb += 1;
                    len_b -= 1;
                    if len_b == 0 {
                        break 'outer 0;
                    }
                    wins_b = self.gallop_left(cb, len_b, 0);
                    if wins_b > 0 {
                        for j in 0..wins_b {
                            self.a[dest + j] = self.a[cb + j].clone();
                        }
                        dest += wins_b;
                        cb += wins_b;
                        len_b -= wins_b;
                        if len_b == 0 {
                            break 'outer 0;
                        }
                    }
                    self.a[dest] = temp[ct].clone();
                    dest += 1;
                    ct += 1;
                    len_a -= 1;
                    if len_a == 1 {
                        break 'outer 1;
                    }
                }
                min_gallop += 1;
                self.min_gallop = min_gallop;
            };
        }
        if end == 0 {
            for j in 0..len_a {
                self.a[dest + j] = temp[ct + j].clone();
            }
        } else {
            for j in 0..len_b {
                self.a[dest + j] = self.a[cb + j].clone();
            }
            self.a[dest + len_b] = temp[ct].clone();
        }
    }
    fn merge_high(&mut self, base_a: usize, len_a0: usize, base_b: usize, len_b0: usize) {
        let (mut len_a, mut len_b) = (len_a0, len_b0);
        let temp: Vec<T> = self.a[base_b..base_b + len_b].to_vec();
        // (cursors one past, as usize: the TypeScript's cursor is ours less one)
        let mut dest = base_b + len_b; // dest + 1
        let mut ct = len_b; // cursorTemp + 1
        let mut ca = base_a + len_a; // cursorA + 1
        self.a[dest - 1] = self.a[ca - 1].clone();
        dest -= 1;
        ca -= 1;
        // (0 Succeed, 1 CopyA)
        let end;
        len_a -= 1;
        if len_a == 0 {
            end = 0;
        } else if len_b == 1 {
            end = 1;
        } else {
            let mut min_gallop = self.min_gallop;
            end = 'outer: loop {
                let (mut wins_a, mut wins_b) = (0usize, 0usize);
                loop {
                    if self.cmp() < 0.0 {
                        self.a[dest - 1] = self.a[ca - 1].clone();
                        dest -= 1;
                        ca -= 1;
                        wins_a += 1;
                        len_a -= 1;
                        wins_b = 0;
                        if len_a == 0 {
                            break 'outer 0;
                        }
                        if wins_a >= min_gallop {
                            break;
                        }
                    } else {
                        self.a[dest - 1] = temp[ct - 1].clone();
                        dest -= 1;
                        ct -= 1;
                        wins_b += 1;
                        len_b -= 1;
                        wins_a = 0;
                        if len_b == 1 {
                            break 'outer 1;
                        }
                        if wins_b >= min_gallop {
                            break;
                        }
                    }
                }
                min_gallop += 1;
                let mut first = true;
                while wins_a >= MIN_GALLOP_WINS || wins_b >= MIN_GALLOP_WINS || first {
                    first = false;
                    min_gallop = 1.max(min_gallop - 1);
                    self.min_gallop = min_gallop;
                    let k = self.gallop_right(base_a, len_a, len_a - 1);
                    wins_a = len_a - k;
                    if wins_a > 0 {
                        dest -= wins_a;
                        ca -= wins_a;
                        // (Copy: an overlap with the target past the source, so from the end)
                        for j in (0..wins_a).rev() {
                            self.a[dest + j] = self.a[ca + j].clone();
                        }
                        len_a -= wins_a;
                        if len_a == 0 {
                            break 'outer 0;
                        }
                    }
                    self.a[dest - 1] = temp[ct - 1].clone();
                    dest -= 1;
                    ct -= 1;
                    len_b -= 1;
                    if len_b == 1 {
                        break 'outer 1;
                    }
                    let k = self.gallop_left(0, len_b, len_b - 1);
                    wins_b = len_b - k;
                    if wins_b > 0 {
                        dest -= wins_b;
                        ct -= wins_b;
                        for j in 0..wins_b {
                            self.a[dest + j] = temp[ct + j].clone();
                        }
                        len_b -= wins_b;
                        if len_b == 1 {
                            break 'outer 1;
                        }
                        if len_b == 0 {
                            break 'outer 0;
                        }
                    }
                    self.a[dest - 1] = self.a[ca - 1].clone();
                    dest -= 1;
                    ca -= 1;
                    len_a -= 1;
                    if len_a == 0 {
                        break 'outer 0;
                    }
                }
                min_gallop += 1;
                self.min_gallop = min_gallop;
            };
        }
        if end == 0 {
            // (Copy(tempArray, 0, workArray, dest - (lengthB - 1), lengthB))
            for j in 0..len_b {
                self.a[dest - len_b + j] = temp[j].clone();
            }
        } else {
            // (CopyA: dest -= lengthA; cursorA -= lengthA; copy; workArray[dest] = tempArray[cursorTemp])
            dest -= len_a;
            ca -= len_a;
            for j in (0..len_a).rev() {
                self.a[dest + j] = self.a[ca + j].clone();
            }
            self.a[dest - 1] = temp[ct - 1].clone();
        }
    }
}

/// remix.ts remixSides: each player's new side (0 red, 1 blue), the sides' sizes kept. Units: a group (its number here,
/// 0 none) on one side moves as one, else one player; biggest units first, then strongest, onto the side with less
/// skill (a group too big for either side's seats keeps its side); then single players (not in a group of two or more)
/// swapped while it brings the totals closer
pub fn remix_sides(players: &[(u8, f64, u8, u32)]) -> HashMap<u8, u8> {
    let mut out = HashMap::new();
    let mut seats = [0i64; 2];
    for p in players {
        seats[p.2 as usize] += 1;
    }
    struct Unit {
        ids: Vec<u8>,
        skill: f64,
        size: i64,
        fixed: bool,
    }
    let mut units: Vec<Unit> = vec![];
    let mut by_group: Vec<((u32, u8), usize)> = vec![];
    let mut sorted: Vec<&(u8, f64, u8, u32)> = players.iter().collect();
    sorted.sort_by(|a, b| a.0.cmp(&b.0));
    for p in sorted {
        let key = (p.3 > 0).then_some((p.3, p.2));
        match key.and_then(|k| by_group.iter().find(|x| x.0 == k).map(|x| x.1)) {
            Some(at) => {
                let u = &mut units[at];
                u.ids.push(p.0);
                u.skill += p.1;
                u.size += 1;
                u.fixed = true;
            }
            None => {
                if let Some(k) = key {
                    by_group.push((k, units.len()));
                }
                units.push(Unit { ids: vec![p.0], skill: p.1, size: 1, fixed: false });
            }
        }
    }
    let mut left = seats;
    let mut sum = [0.0f64; 2];
    let side_of: HashMap<u8, u8> = players.iter().map(|p| (p.0, p.2)).collect();
    let mut order: Vec<usize> = (0..units.len()).collect();
    order.sort_by(|&a, &b| {
        let (ua, ub) = (&units[a], &units[b]);
        let d = (ub.size - ua.size) as f64;
        let d = if d != 0.0 { d } else { ub.skill - ua.skill };
        if d != 0.0 { d.partial_cmp(&0.0).unwrap_or(std::cmp::Ordering::Equal) } else { ua.ids[0].cmp(&ub.ids[0]) }
    });
    for i in order {
        let u = &units[i];
        let fits: Vec<usize> = (0..2).filter(|&s| left[s] >= u.size).collect();
        let s = if fits.is_empty() { side_of[&u.ids[0]] as usize } else if fits.len() == 1 { fits[0] } else if sum[0] - sum[1] < 0.0 || (sum[0] == sum[1] && left[0] >= left[1]) { 0 } else { 1 };
        for id in &u.ids {
            out.insert(*id, s as u8);
        }
        left[s] -= u.size;
        sum[s] += u.skill;
    }
    let solo: Vec<&(u8, f64, u8, u32)> = players.iter().filter(|p| !units.iter().find(|u| u.ids.contains(&p.0)).map_or(false, |u| u.fixed)).collect();
    for _ in 0..4 {
        let mut best = (sum[0] - sum[1]).abs();
        let mut pick = None;
        for a in &solo {
            if out[&a.0] != 0 {
                continue;
            }
            for b in &solo {
                if out[&b.0] != 1 {
                    continue;
                }
                let d = (sum[0] - a.1 + b.1 - (sum[1] - b.1 + a.1)).abs();
                if d < best - 1e-9 {
                    best = d;
                    pick = Some((a.0, a.1, b.0, b.1));
                }
            }
        }
        let Some((a, sa, b, sb)) = pick else { break };
        out.insert(a, 1);
        out.insert(b, 0);
        sum[0] += sb - sa;
        sum[1] += sa - sb;
    }
    out
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    pub(crate) fn map_id(&self) -> String {
        self.map_def["id"].as_str().unwrap_or("").to_string()
    }
    /// Room.nextMapId (no maps under test): the next card of a shuffled deck of the rotation, never the map just
    /// played nor (with maps enough) the last few
    /// room.ts publicOk for a catalog map on the Mini-games line (queue 'mini'): never one ballRules.ts customOnlyMap names
    /// (Arrows, Death arrows and Ledge arrows have abilities), so the line's rotation and vote leave them out, as Node's;
    /// a room may still open on one asked for. Every other line's catalog holds only maps it plays (admit, the base)
    fn line_ok(&self, id: &str) -> bool {
        self.next.queue != "mini" || self.next.catalog.get(id).map_or(false, |e| !super::ballrules::custom_only_map(&e.map))
    }
    pub(crate) fn next_map_id(&mut self) -> String {
        let cur = self.map_id();
        // (a map under test, about 1 game in 10 with 4 or more people here: not this one or the last few)
        if !self.next.test_pool.is_empty() && self.players.iter().filter(|p| p.bot.is_none()).count() >= 4 && self.random() < TEST_CHANCE {
            let fresh: Vec<String> = self.next.test_pool.iter().filter(|id| **id != cur && !self.next.last_maps.contains(id) && self.next.catalog.contains_key(*id) && !self.next.removed.contains(id)).cloned().collect();
            if !fresh.is_empty() {
                let pick = fresh[(self.random() * fresh.len() as f64).floor() as usize].clone();
                let mut last: Vec<String> = self.next.last_maps.iter().filter(|id| **id != cur).cloned().collect();
                last.push(cur.clone());
                self.next.last_maps = last[last.len().saturating_sub(3)..].to_vec();
                return pick;
            }
        }
        let list: Vec<String> = self.next.rotation.iter().filter(|id| self.next.catalog.contains_key(*id) && self.line_ok(id)).cloned().collect();
        // (egg-seats: with 5 or 6 people a side, no Eggball map too small for them while another remains, eggline.rs)
        let small = self.egg_too_small();
        let list: Vec<String> = if small.is_empty() || list.iter().all(|id| small.contains(id)) { list } else { list.into_iter().filter(|id| !small.contains(id)).collect() };
        let list = if list.is_empty() { vec![cur.clone()] } else { list };
        if list.len() == 1 {
            return list[0].clone();
        }
        // (a fun game isn't one of the recent maps)
        if !self.next.fun_playing {
            let mut last: Vec<String> = self.next.last_maps.iter().filter(|id| **id != cur).cloned().collect();
            last.push(cur.clone());
            let keep = 3.min(list.len() - 1);
            self.next.last_maps = last[last.len().saturating_sub(keep)..].to_vec();
        }
        self.next.deck.retain(|id| list.contains(id));
        let fresh = |d: &Vec<String>, last: &Vec<String>| d.iter().position(|id| !last.contains(id));
        let mut i = fresh(&self.next.deck, &self.next.last_maps);
        if i.is_none() {
            let mut next = list.clone();
            for k in (1..next.len()).rev() {
                let j = (self.random() * (k + 1) as f64).floor() as usize;
                next.swap(k, j);
            }
            self.next.deck.extend(next);
            i = fresh(&self.next.deck, &self.next.last_maps);
        }
        match i {
            Some(i) => self.next.deck.remove(i),
            None => list.iter().find(|id| **id != cur).cloned().unwrap_or_else(|| list[0].clone()),
        }
    }
    /// Room.drawVoteOptions for a line that plays only its rotation: up to five maps (the next in line first, the
    /// others shuffled and spread across modes), none of them this one, then a rematch
    pub(crate) fn draw_vote_options(&mut self, next_id: &str, avoid: &[String], rematch_ok: bool) { #[cfg(tb_test_acts)] if let Some((o, f)) = super::test_room::vote_fixed() { (self.next.options, self.next.fun_vote) = (o, f); return; }
        // (egg-seats: with 5 or 6 people a side, no Eggball map too small for them, eggline.rs)
        let small = self.egg_too_small();
        let avoid_all: Vec<String>;
        let avoid = if small.is_empty() {
            avoid
        } else {
            avoid_all = avoid.iter().cloned().chain(small).collect();
            &avoid_all[..]
        };
        if self.next.mix_line {
            return self.draw_mixed_options(next_id, avoid, rematch_ok);
        }
        let cur = self.map_id();
        let mut pool: Vec<String> = vec![];
        for id in std::iter::once(next_id.to_string()).chain(self.next.rotation.iter().cloned()) {
            if !pool.contains(&id) {
                pool.push(id);
            }
        }
        pool.retain(|id| *id != cur && !avoid.contains(id) && self.next.catalog.contains_key(id) && self.line_ok(id));
        let mut rest: Vec<String> = pool.iter().filter(|id| *id != next_id).cloned().collect();
        v8_random_sort(&mut rest, &mut || self.random());
        let mut by_mode: Vec<(String, Vec<String>)> = vec![];
        for id in &rest {
            let m = self.next.catalog[id].mode.clone();
            match by_mode.iter_mut().find(|e| e.0 == m) {
                Some(e) => e.1.push(id.clone()),
                None => by_mode.push((m, vec![id.clone()])),
            }
        }
        // (round-robin through the modes, the next map's mode last)
        let first = if pool.iter().any(|id| id == next_id) { self.next.catalog[next_id].mode.clone() } else { String::new() };
        let mut modes: Vec<&(String, Vec<String>)> = by_mode.iter().filter(|e| e.0 != first).collect();
        modes.extend(by_mode.iter().filter(|e| e.0 == first));
        let mut mixed: Vec<String> = vec![];
        let mut i = 0;
        while mixed.len() < rest.len() {
            for m in &modes {
                if let Some(id) = m.1.get(i) {
                    mixed.push(id.clone());
                }
            }
            i += 1;
        }
        let mut opts: Vec<String> = if pool.iter().any(|id| id == next_id) { vec![next_id.to_string()] } else { vec![] };
        opts.extend(mixed);
        opts.truncate(5);
        // (room.ts drawVoteOptions: never a rematch of a For fun game, played once, nor of a removed built-in map)
        if rematch_ok && !opts.is_empty() && self.next.rematch_run < REMATCH_MAX && !self.next.fun_playing && !self.next.removed.contains(&cur) {
            opts.push(REMATCH.to_string());
        }
        self.next.options = opts;
    }
    /// a home-mode room's home maps (homeModeOf against Room.homeMode): Eggball's on the Eggball line (the base's
    /// queue 'egg', eggline.rs), else capture the flag's, both kinds of flag map
    pub(crate) fn mix_home(&self, mode: &str, map: &Value) -> bool {
        match self.next.queue.as_str() {
            "egg" => mode == "egg",
            // (Boostball's line: its arenas, shared/maps queueOwnsMap)
            "boost" => super::boostball::bb_map(map),
            _ => matches!(mode, "ctf" | "nf"),
        }
    }
    /// Room.drawMixedOptions for a home-mode room: on a home map, three home maps (the next in line first, the rest
    /// shuffled) and the alternate card, from the alternate's rotation (capture the flag's room: an Eggball map; the
    /// Eggball line's: a flag map; shuffled; the first this room can play, not this map, a removed one or one left out);
    /// after the alternate's game (a detour), four home maps and no alternate; then the rematch; now and then a For fun
    /// pick (funvote.rs).
    fn draw_mixed_options(&mut self, next_id: &str, avoid: &[String], rematch_ok: bool) {
        let cur = self.map_id();
        let home = |e: &MapEntry| self.mix_home(&e.mode, &e.map);
        let detour = !self.next.fun_playing && self.next.catalog.get(&cur).map_or(!self.mix_home(self.mode_name(), &self.map_def), |e| !home(e));
        let mut home_ids: Vec<String> = vec![];
        for id in self.next.rotation.iter().chain(self.next.rotations.iter().flat_map(|r| r.1.iter())) {
            if !home_ids.contains(id) && self.next.catalog.get(id).map_or(false, home) && !self.next.removed.contains(id) {
                home_ids.push(id.clone());
            }
        }
        let mut own: Vec<String> = home_ids.iter().filter(|id| **id != cur && !avoid.contains(id)).cloned().collect();
        v8_random_sort(&mut own, &mut || self.random());
        if own.iter().any(|id| id == next_id) {
            own.retain(|id| id != next_id);
            own.insert(0, next_id.to_string());
        }
        if own.is_empty() {
            own = home_ids.iter().filter(|id| !avoid.contains(id)).take(1).cloned().collect();
        }
        let mut alt: Vec<String> = vec![];
        if !detour {
            alt = self.next.alt.clone();
            v8_random_sort(&mut alt, &mut || self.random());
            alt.retain(|id| *id != cur && !avoid.contains(id) && self.next.catalog.contains_key(id) && !self.next.removed.contains(id));
            alt.truncate(1);
        }
        own.truncate(if detour { 4 } else { 3 });
        own.extend(alt);
        // (now and then a For fun pick, after the cards: one tb-rooms can play, funvote.rs)
        let fun = if own.is_empty() { None } else { self.pick_fun() };
        self.next.fun_vote = fun.filter(|f| !own.contains(f) && !avoid.contains(f)).unwrap_or_default();
        if !self.next.fun_vote.is_empty() {
            own.push(self.next.fun_vote.clone());
        }
        if rematch_ok && !own.is_empty() && self.next.rematch_run < REMATCH_MAX && !self.next.fun_playing && !self.next.removed.contains(&cur) {
            own.push(REMATCH.to_string());
        }
        self.next.options = own;
    }
    /// Room.voteWinner: the choice most backed (a tie: a random one of the leaders); no votes: a random one of the
    /// maps (never the rematch); fewer than two choices: the rotation's pick
    fn vote_winner(&mut self) -> String {
        let opts = self.next.options.clone();
        let votes = self.counted_votes();
        if votes.is_empty() || opts.len() < 2 {
            let all: Vec<String> = if opts.len() < 2 { vec![] } else { opts.iter().filter(|id| *id != REMATCH && **id != self.next.fun_vote && self.next.catalog.contains_key(*id)).cloned().collect() };
            // (a home-mode room nobody voted in: one of its home maps, never the alternate card)
            let own: Vec<String> = all.iter().filter(|id| !self.next.mix_line || self.mix_home(&self.next.catalog[*id].mode, &self.next.catalog[*id].map)).cloned().collect();
            let pool = if own.is_empty() { all } else { own };
            let fb = if self.next.vote_fallback.is_empty() { self.next.pending_next.clone() } else { self.next.vote_fallback.clone() };
            return if pool.is_empty() { fb } else { pool[(self.random() * pool.len() as f64).floor() as usize].clone() };
        }
        let counts: Vec<usize> = opts.iter().map(|id| votes.iter().filter(|v| v.1.contains(id)).count()).collect();
        let top = *counts.iter().max().unwrap();
        let leaders: Vec<String> = opts.iter().zip(&counts).filter(|(_, &c)| c == top).map(|(id, _)| id.clone()).collect();
        leaders[(self.random() * leaders.len() as f64).floor() as usize].clone()
    }
    /// the 'vote' message: a player backs a choice (on false: takes it back), while the vote is open; whether it
    /// counted
    pub fn vote(&mut self, id: u8, map_id: &str, on: bool) -> bool {
        let Some(i) = self.idx(id) else { return false };
        if self.phase != PHASE_ENDED || self.next.next_up.is_some() || !self.next.options.iter().any(|o| o == map_id) {
            return false;
        }
        // (the players pick the next map and a rematch: a spectator's or a bot's vote doesn't count)
        if self.players[i].team == 0 || self.players[i].bot.is_some() {
            self.tell(id, "The players pick the next map.");
            return false;
        }
        let k = match self.next.votes.iter().position(|v| v.0 == id) {
            Some(k) => k,
            None => {
                self.next.votes.push((id, vec![]));
                self.next.votes.len() - 1
            }
        };
        let mine = &mut self.next.votes[k].1;
        if !on {
            mine.retain(|m| m != map_id);
        } else if !mine.iter().any(|m| m == map_id) {
            mine.push(map_id.to_string());
        }
        if mine.is_empty() {
            self.next.votes.remove(k);
        }
        true
    }
    /// countedVotes: the map votes that count, from players on a team now (a voter gone to watch drops out), one per
    /// account or guest network (votekick.rs counted)
    fn counted_votes(&self) -> Vec<(u8, Vec<String>)> {
        let ids: Vec<u8> = self.next.votes.iter().map(|v| v.0).filter(|&id| self.idx(id).map_or(false, |k| self.players[k].bot.is_none() && self.players[k].team != 0)).collect();
        self.counted(&ids).into_iter().filter_map(|id| self.next.votes.iter().find(|v| v.0 == id).cloned()).collect()
    }
    /// voteCounts and voteWho: each choice's count and voters (the choices in order, then any other), the votes that
    /// count
    pub(crate) fn vote_view(&self) -> (Vec<(String, usize)>, Vec<(String, Vec<u8>)>) {
        let mut counts: Vec<(String, usize)> = self.next.options.iter().map(|o| (o.clone(), 0)).collect();
        let mut who: Vec<(String, Vec<u8>)> = self.next.options.iter().map(|o| (o.clone(), vec![])).collect();
        for (pid, mine) in &self.counted_votes() {
            for m in mine {
                match counts.iter_mut().find(|c| c.0 == *m) {
                    Some(c) => c.1 += 1,
                    None => counts.push((m.clone(), 1)),
                }
                match who.iter_mut().find(|c| c.0 == *m) {
                    Some(c) => c.1.push(*pid),
                    None => who.push((m.clone(), vec![*pid])),
                }
            }
        }
        (counts, who)
    }
    /// endGame's next map for a public room: the rotation's pick, and the vote over it
    pub(crate) fn end_next(&mut self) {
        if self.is_private {
            // (a custom game's next map: its list's when loaded, lists.rs)
            self.lists_end();
            return;
        }
        let next_id = self.next_map_id();
        self.next.options.clear();
        self.next.votes.clear();
        self.draw_vote_options(&next_id, &[], true);
        self.next.pending_next = next_id;
    }
    /// phaseTick: the vote closes, its winner the next game
    pub(crate) fn vote_close(&mut self) {
        let id = match self.admin.next.clone().filter(|d| self.next.catalog.contains_key(d)) {
            Some(d) => d,
            None => self.vote_winner(),
        };
        let rematch = id == REMATCH;
        let d = if rematch { Some(self.map_id()) } else { self.next.catalog.contains_key(&id).then_some(id) };
        if let Some(d) = d {
            self.next.next_up = Some((d, rematch));
        }
    }
    /// phaseTick: the end screen over, the next game: the vote's map (a rematch: this one, sides swapped; else fresh
    /// teams), then the countdown
    pub(crate) fn next_game(&mut self) {
        let pick = match self.next.next_up.take() {
            Some((_, true)) => REMATCH.to_string(),
            Some((id, false)) => id,
            None => self.vote_winner(),
        };
        let rematch = pick == REMATCH;
        let cur = self.map_id();
        let to = match self.take_admin_next() {
            Some(d) => d,
            None if rematch || !self.next.catalog.contains_key(&pick) => cur.clone(),
            None => pick.clone(),
        };
        // (a For fun win plays once: the next vote is the room's usual maps)
        let fun = !self.is_private && !rematch && !self.next.fun_vote.is_empty() && pick == self.next.fun_vote && to == self.next.fun_vote;
        self.next.fun_vote.clear();
        if to != cur {
            self.change_map(&to);
        }
        self.next.fun_playing = fun;
        if rematch {
            self.swap_sides();
        } else {
            self.next.remix_next = true;
        }
        self.start_countdown();
    }
    /// Room.changeMap and loadMap: the old world gone, the new map's world and features, every orb's first powerup
    /// picked, everyone on a team at a spawn on it (quietly)
    pub(crate) fn change_map(&mut self, id: &str) {
        if crate::tickrate::ask(self).is_some() && self.next.catalog.get(id).is_some_and(|e| super::gravity::map_gravity(&e.map) > 0.0) {
            return;
        }
        // (a gated experiment's mode from any road only in a room marked for it; the room stays on its map, expgate.rs)
        if self.next.catalog.get(id).is_some_and(|e| crate::expgate::room_problem(self, &e.map).is_some()) {
            return;
        }
        let was = self.map_id();
        // (a group playtest's push takes the map's own settings only when they changed: playtest.rs)
        let was_game = self.map_def["game"].clone();
        let was_egg = super::eggline::egg_map(&self.map_def);
        self.next.map_gen += 1;
        self.pause_off();
        self.next.rematch_run = 0;
        // (a new map starts with no skip votes)
        self.skip_votes.clear();
        // (room.ts loadMap: a public mini-game room on the Mini-games line seats its game's own size, shared/minis
        // miniTeamSize, from the base's miniSizes)
        if !self.is_private && self.next.queue == "mini" {
            if let Some(n) = self.next.base["miniSizes"][id].as_u64() {
                self.team_size = n as usize;
                self.settings["teamSize"] = serde_json::json!(n);
            }
        }
        // (egg-seats: a Capture the flag or Any room's Eggball game seats 6 a side, its line's size after it, eggline.rs)
        self.egg_seats(id);
        crate::tickrate::before_new_world(self);
        self.sim.free_world();
        for p in self.players.iter_mut() {
            p.h = -1;
            p.shape = -1;
        }
        let e = &self.next.catalog[id];
        let mut base = (*self.next.base).clone();
        // (a custom game's rules choose its powerups: rules.rs)
        base["puKinds"] = self.custom_pu_for(&e.map).unwrap_or_else(|| e.pu_kinds.clone());
        // (the world built with the rules' restitutions: bounce.rs)
        self.bounce_base(&mut base);
        // (the gate every room passes, room.rs room_gate: a map this engine can't play is never stepped. The catalog's
        // maps passed map_problem; were one refused here, the room goes on with the map it had)
        let mut fresh = match Room::build(&e.map, &base) {
            Ok(r) => r,
            Err(_) => Room::build(&self.map_def, &base).expect("map engine: the map it had"),
        };
        // (Mystery powerups on the new map: powers.rs)
        // (the room's rules now, purules.rs)
        self.pz.mystery = self.mystery_for(&e.map);
        self.pr.shown.clear();
        fresh.tick = self.tick;
        fresh.seed = self.seed;
        // (a custom game's timers, its rules': the orbs' first spawn, rules.rs)
        fresh.phys.powerup_first = self.phys.powerup_first;
        // (loadMap's makeMode before the orbs' first picks: Wisp's seed, wisp.rs)
        fresh.wisp_load();
        fresh.reset_orbs();
        fresh.events.clear();
        self.seed = fresh.seed;
        self.sim = fresh.sim;
        // (the Jump 3D engine is the old map's: its Space and its flights go with the old world; the next tick the rule
        // is on makes the new map's, Room::j3_begin)
        #[cfg(all(feature = "space", floor_only))]
        {
            self.eng = None;
        }
        // (a test room's sub-steps on the new world too, tickrate.rs)
        crate::tickrate::new_world(self);
        self.mars = fresh.mars;
        self.eggs.egg = fresh.eggs.egg.take();
        self.rally_take(fresh.rally.puck.take());
        self.infect = fresh.infect.take();
        self.trails = fresh.trails.take();
        // (Knockout: its rounds, void and edge, knock.rs)
        self.knock = fresh.knock.take();
        self.mini = fresh.mini.take();
        self.bumpers = std::mem::take(&mut fresh.bumpers);
        self.belts = fresh.belts.take();
        self.water = fresh.water.take();
        self.ct = fresh.ct.take();
        self.pit = fresh.pit.take();
        self.holes = fresh.holes.take();
        // (the room's physics set, not the base's: createWorld(this.phys), physset.rs)
        let ph = self.phys_base();
        if let Some(h) = self.holes.as_mut() {
            h.set_law(&ph);
        }
        self.bwalls = std::mem::take(&mut fresh.bwalls);
        self.deadly = fresh.deadly.take();
        self.traps = std::mem::take(&mut fresh.traps);
        self.race = fresh.race.take();
        self.goal = fresh.goal.take();
        self.grav = fresh.grav.take();
        // (the rules' scaling carries over to the new map's world, gravity.rs)
        self.grav_retune();
        // (the new map's world takes the game's ball shape, boxy.rs)
        self.set_ball_shape();
        self.checkpoints_new_map();
        self.pieces = fresh.pieces.take();
        // (a multi-layer map's layers, layers.rs)
        self.layers = fresh.layers.take();
        self.damping = fresh.damping;
        self.script = fresh.script.take();
        self.sim.balls_pass = self.race_no_bump();
        self.flags = fresh.flags;
        self.feats = fresh.feats;
        self.by_cell = fresh.by_cell;
        self.w = fresh.w;
        self.h = fresh.h;
        self.spawns = fresh.spawns;
        self.spawn_fi = fresh.spawn_fi;
        self.grid = fresh.grid;
        self.nf = fresh.nf;
        self.score_in_own = fresh.score_in_own;
        self.pu_kinds = fresh.pu_kinds;
        self.pu_next = fresh.pu_next;
        self.gate_buttons = fresh.gate_buttons;
        self.pressed = fresh.pressed;
        self.press_since = fresh.press_since;
        self.gate_by = fresh.gate_by;
        self.map_def = fresh.map_def;
        self.fo = std::mem::take(&mut fresh.fo);
        self.doors = std::mem::take(&mut fresh.doors);
        self.cannons = std::mem::take(&mut fresh.cannons);
        self.cannon_pre = std::mem::take(&mut fresh.cannon_pre);
        self.spawn_w = std::mem::take(&mut fresh.spawn_w);
        self.settings["mapId"] = serde_json::json!(id);
        self.carrier.clear();
        self.sitters.clear();
        self.oil.clear();
        self.pz.mines.clear();
        // (the new world's abilities: no arrows, their numbers from 1 again, arrows.rs)
        self.pz.abw = Default::default();
        self.pz.boost = Default::default();
        self.pz.items = Default::default();
        self.drops.clear();
        self.touch_vel.clear();
        self.touch_pair.clear();
        self.contacts.clear();
        let from = self.events.len();
        for i in 0..self.players.len() {
            self.players[i].carrying = -1;
            if self.players[i].team != 0 {
                self.spawn(i);
            }
        }
        self.quiet_spawns(from);
        // (loadMap's syncMapBalls: the old map's balls go, the new map's come in, spares.rs)
        self.sync_map_balls();
        // (the caps and mercy follow the map's, Eggball's first to 10, unless someone chose others: eggline.rs)
        self.follow_win(was_egg);
        // (a custom game: a new map's own settings (MapDef.game), and its limits and flag reset: custom.rs)
        if self.is_private {
            if was != id && (self.playtest.is_none() || was_game != self.map_def["game"]) && self.take_map_game() {
                self.balance_bots();
            }
            self.custom_sync();
            self.sync_list();
        }
        // (a map under test says so, rotations.rs)
        if self.testing() {
            let (name, author) = (self.map_def["name"].as_str().unwrap_or("").to_string(), self.map_def["author"].as_str().unwrap_or("").to_string());
            let by = if author.is_empty() { String::new() } else { format!(" by {author}") };
            self.system(&format!("Testing a new map: {name}{by}. Rate it at the end, or vote to skip."), None);
        }
        // (a Rapier 3D room: the new map's world before its first tick, as at the room's making, Room::j3_make)
        self.j3_make();
    }
    /// Room.testing: a public game on a map under test
    pub(crate) fn testing(&self) -> bool {
        !self.is_private && self.next.test_pool.iter().any(|t| self.map_def["id"].as_str() == Some(t.as_str()))
    }
    /// Room.remixTeams: the people on teams mixed by skill (three or more), sizes kept; a moved player's ball goes
    fn remix_teams(&mut self) {
        // (not in a duel: isSoloQueue)
        if self.duel.line {
            return;
        }
        // (each account's rating in this room's queue, from its ticket: host.ts setRatings)
        let q = self.rated_queue().as_str().unwrap_or("ctf").to_string();
        // (and its group here, groups.rs: a group on one side stays together)
        let people: Vec<(u8, f64, u8, u32)> = self.players.iter().filter(|p| p.bot.is_none() && !p.spare && (p.team == 1 || p.team == 2)).map(|p| (p.id, p.ext.ratings.iter().find(|r| r.0 == q).map_or(GUEST_SKILL, |r| r.1), p.team - 1, p.ext.grp.n)).collect();
        if people.len() < 3 {
            return;
        }
        let sides = remix_sides(&people);
        let mut moved = 0;
        for &(id, _, _, _) in &people {
            let Some(i) = self.idx(id) else { continue };
            let team = if sides.get(&id) == Some(&1) { 2 } else { 1 };
            if team == self.players[i].team {
                continue;
            }
            moved += 1;
            self.drop_ball(i);
            self.players[i].team = team;
            self.tell(id, &format!("New teams: you're on {} this game.", if team == 1 { "Red" } else { "Blue" }));
        }
        if moved > 0 {
            self.carrier.clear();
            self.system("New teams, mixed by skill.", None);
        }
    }
    /// Room.swapSides: a rematch, the same players with the sides swapped
    pub(crate) fn swap_sides(&mut self) {
        self.next.rematch_run += 1;
        // (a public rematch is the same people again: not ranked)
        self.rec_rematch();
        for i in 0..self.players.len() {
            let t = self.players[i].team;
            if t == 0 {
                continue;
            }
            self.drop_ball(i);
            self.players[i].team = if t == 1 { 2 } else if t == 2 { 1 } else { t };
        }
        // (someone who left the last game and comes back now returns to their team's new color)
        for (_, v) in self.seats.recent_left.iter_mut() {
            v.team = if v.team == 1 { 2 } else if v.team == 2 { 1 } else { v.team };
        }
        self.carrier.clear();
        let name = self.map_def()["name"].as_str().unwrap_or("").to_string();
        self.system(&format!("Rematch on {name}. Sides swapped."), None);
    }
    /// a ball taken off the field for a team change: its body destroyed, not alive, no flag, no spawn picked
    fn drop_ball(&mut self, i: usize) {
        if self.players[i].h >= 0 {
            let (h, sh) = (self.players[i].h, self.players[i].shape);
            self.sim.destroy_ball(h, sh);
        }
        let p = &mut self.players[i];
        p.h = -1;
        p.shape = -1;
        p.alive = false;
        p.carrying = -1;
        p.next_spawn = None;
    }
    /// Room.startCountdown for a public room: fresh teams when due, the bots balanced, the field reset, the countdown
    /// Room.leaveEnd: the end screen's chill and skip wait over; each person who ticked "Don't auto-join next game"
    /// watches this one
    pub(crate) fn leave_end(&mut self) {
        self.next.chill_run = if self.next.chill.on { self.next.chill_run + 1 } else { 0 };
        self.next.chill = Chill::default();
        self.next.vote_fallback.clear();
        self.next.wait_votes.clear();
        self.next.wait_go = false;
        // (a scrim keeps its people where they are, scrims.rs)
        if self.is_scrim() {
            return;
        }
        // (each person who ticked "Don't auto-join next game" watches this one; the box unticks: one game only)
        // (by id: a move can take a stand-in out of the list)
        let out: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.ext.sit_out && p.team != 0).map(|p| p.id).collect();
        for id in out {
            let Some(i) = self.idx(id) else { continue };
            self.set_team_why(i, 0, true, Some("sitting out"));
            self.tell(id, "Sitting out this game. Join game when you want to play.");
            if let Some(i) = self.idx(id) {
                self.players[i].ext.sit_out = false;
            }
            self.say_to(id, serde_json::json!({ "t": "sitOut", "on": false }));
        }
    }
    pub fn start_countdown(&mut self) {
        // (a sandbox never starts a game: it's always on, free play; sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        if !crate::expgate::may_start(self, None) {
            if self.phase == PHASE_ENDED {
                self.phase = PHASE_WARMUP;
                self.phase_ends = 0;
            }
            return;
        }
        // (a new game: the group's settings waiting for it, grouplive.rs)
        self.group_next_apply();
        self.pause_off();
        // (a new game: the last one's thumbs-up and claps close, kudos.rs)
        self.kudos_new_game();
        // (stand-ins become ordinary bots: seathold.rs)
        self.seat_reset();
        self.rec_new_game();
        // (backfill starts over each game: from the players here now)
        self.next.bot_peak = self.team_count(1, false).min(self.team_count(2, false));
        // (straight from an end screen: Room.leaveEnd)
        let lobby_or_end = self.phase == PHASE_ENDED || self.phase == PHASE_WARMUP;
        if self.phase == PHASE_ENDED {
            self.leave_end();
        }
        // (a custom game: people waiting for a seat play for the ones who played longest, custom.rs)
        if self.is_private {
            if lobby_or_end {
                self.rotate_seats();
            }
            self.count_games_in_row();
        }
        if self.next.remix_next {
            self.next.remix_next = false;
            self.remix_teams();
        }
        // (a custom game's bots are balanced as people come and go, not at its start)
        if !self.is_private {
            self.balance_bots();
        }
        // (Party mode: a new party at its first round, each round its own game: party.rs)
        self.party_round_start();
        self.reset_game();
        {
            self.lives_begin();
        }
        self.phase = PHASE_COUNTDOWN;
        // (casual-count: a public Casual capture the flag or neutral flag game counts 20 s, count_len)
        self.phase_ends = self.tick + self.count_len();
        // (a real countdown ends free play, hangrooms.rs)
        self.free_playing = false;
        // (the mode's countdown: infect.rs, mini.rs)
        self.infect_countdown();
        self.mini_countdown();
        self.hang_countdown();
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// casual-count: the start countdown's length in ticks: CASUAL_COUNTDOWN in a public Casual room (Next.casual) whose
    /// game now is capture the flag or neutral flag (an Eggball card or a For fun map of another mode on those lines
    /// keeps the 10 s), else START_COUNTDOWN. Read after the next map is loaded (next_game: change_map, then
    /// start_countdown), so it is the coming game's
    pub fn count_len(&self) -> u32 {
        if self.next.casual && !self.is_private && matches!(self.map_def()["mode"].as_str().unwrap_or("ctf"), "ctf" | "nf") {
            CASUAL_COUNTDOWN
        } else {
            START_COUNTDOWN
        }
    }
}

/// shared/chatBreakLive.ts and skipWait.ts, room.ts CHILL_*
const CHILL_GO: u32 = 3 * 60;
pub(crate) const STAY_STEP: u32 = 300 * 60;
pub(crate) const STAY_TOTAL: u32 = 30 * 60 * 60;
const CHILL_MAX: u32 = 2;
const REVOTE_TICKS: u32 = 20 * 60;
const REVOTE_MAX: u32 = 2;
const MORE_MIN: u32 = 30 * 60;
const SKIP_WAIT_GO: u32 = 3 * 60;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// chillNeed: more than half of the people on teams
    fn chill_need(&self) -> usize {
        self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).count() / 2 + 1
    }
    /// chillRefuses ('' if they may)
    pub(crate) fn chill_refuses(&self, i: usize, chill: bool) -> String {
        let p = &self.players[i];
        let c = &self.next.chill;
        if self.is_private {
            "In custom games the host starts the next game.".into()
        } else if self.phase != PHASE_ENDED {
            "Stay and chat is for the end screen.".into()
        } else if p.bot.is_some() || p.team == 0 {
            "Players on a team vote.".into()
        } else if chill {
            if c.on {
                "Staying to chat already. Type /ready when you are.".into()
            } else if self.next.chill_run >= CHILL_MAX {
                "No chat break this time. The next game plays.".into()
            } else if self.next.wait_go {
                "Starting already.".into()
            } else {
                String::new()
            }
        } else if !c.on {
            "Ready is for stay and chat. Type /chill to vote for it.".into()
        } else if c.go {
            "Starting already.".into()
        } else {
            String::new()
        }
    }
    /// chatBreakRefuses with revoteWhy and moreWhy
    pub(crate) fn break_refuses(&self, i: usize, revote: bool) -> String {
        let p = &self.players[i];
        let c = &self.next.chill;
        if self.is_private {
            return "In custom games the host starts the next game.".into();
        }
        if self.phase != PHASE_ENDED {
            return "Stay and chat is for the end screen.".into();
        }
        if p.bot.is_some() || p.team == 0 {
            return "Players on a team vote.".into();
        }
        if revote {
            self.revote_why()
        } else if !c.on {
            "More time is for stay and chat.".into()
        } else if c.go {
            "Starting already.".into()
        } else if (c.start + STAY_TOTAL) as i64 - (self.phase_ends as i64) < MORE_MIN as i64 {
            format!("At the {} minute limit.", STAY_TOTAL / 60 / 60)
        } else {
            String::new()
        }
    }
    fn revote_why(&self) -> String {
        let c = &self.next.chill;
        if !c.on {
            "Revote is for stay and chat.".into()
        } else if c.go {
            "Starting already.".into()
        } else if self.next.options.len() < 2 {
            "No map vote this time.".into()
        } else if c.revotes >= REVOTE_MAX {
            "No revotes left.".into()
        } else if self.next.next_up.is_none() {
            "Vote still open.".into()
        } else {
            String::new()
        }
    }
    /// skipWaitRefuses
    pub(crate) fn skip_wait_refuses(&self, i: usize) -> String {
        let p = &self.players[i];
        if self.is_private {
            "In custom games the host starts the next game.".into()
        } else if self.phase != PHASE_ENDED {
            "Skip wait is for the end screen.".into()
        } else if self.next.chill.on {
            self.chill_refuses(i, false)
        } else if p.bot.is_some() || p.team == 0 {
            "Players on a team vote.".into()
        } else if self.next.wait_go {
            "Starting already.".into()
        } else {
            String::new()
        }
    }
    /// the 'chill', 'ready', 'revote', 'more' and 'skipWait' messages
    pub(crate) fn end_vote(&mut self, i: usize, kind: &str, on: bool) {
        let id = self.players[i].id;
        if kind == "skipWait" && self.next.chill.on && !self.is_private && self.phase == PHASE_ENDED {
            return self.end_vote(i, "ready", on);
        }
        let ok = match kind {
            "chill" => self.chill_refuses(i, true).is_empty(),
            "ready" => self.chill_refuses(i, false).is_empty(),
            "revote" => self.break_refuses(i, true).is_empty(),
            "more" => self.break_refuses(i, false).is_empty(),
            _ => self.skip_wait_refuses(i).is_empty(),
        };
        if !ok {
            return;
        }
        // (stay-longer: More time is one press by anyone on a team, no vote)
        if kind == "more" {
            if on {
                self.more_time(Some(i));
            }
            return;
        }
        let need = self.chill_need();
        let set = match kind {
            "chill" => &mut self.next.chill.votes,
            "ready" => &mut self.next.chill.ready,
            "revote" => &mut self.next.chill.revote,
            "more" => &mut self.next.chill.more,
            _ => &mut self.next.wait_votes,
        };
        let had = set.contains(&id);
        if on && !had {
            set.push(id);
        } else if !on && had {
            set.retain(|&v| v != id);
        } else {
            return;
        }
        let n = set.len();
        if on {
            let name = self.players[i].name.clone();
            let text = match kind {
                "chill" => format!("{name} voted to stay and chat ({n}/{need}). Type /chill to vote too."),
                "ready" => format!("{name} is ready ({n}/{need})."),
                "revote" => format!("{name} voted to revote the map ({n}/{need}). Type /revote to vote too."),
                "more" => format!("{name} voted for more time ({n}/{need}). Type /more to vote too."),
                _ => format!("{name} voted to skip the wait ({n}/{need}). Type /go to vote too."),
            };
            // (once a kind a game, never from a muted player: floods.rs)
            self.vote_line(i, kind, &text);
        }
        if kind == "skipWait" {
            self.check_skip_wait();
        } else {
            self.check_chill();
        }
    }
    /// Room.checkChill
    pub(crate) fn check_chill(&mut self) {
        if self.is_private || self.phase != PHASE_ENDED {
            return;
        }
        let on_team: Vec<u8> = self.players.iter().filter(|p| p.team != 0).map(|p| p.id).collect();
        let c = &mut self.next.chill;
        for set in [&mut c.votes, &mut c.ready, &mut c.revote, &mut c.more] {
            set.retain(|v| on_team.contains(v));
        }
        let need = self.chill_need();
        let c = &self.next.chill;
        if !c.on && self.next.chill_run < CHILL_MAX && c.votes.len() >= need {
            let c = &mut self.next.chill;
            c.on = true;
            c.vote_closes = self.phase_ends.saturating_sub(REVEAL_TICKS);
            self.phase_ends = self.tick + STAY_STEP;
            c.start = self.tick;
            let w = std::mem::take(&mut self.next.wait_votes);
            for v in w {
                if !self.next.chill.ready.contains(&v) {
                    self.next.chill.ready.push(v);
                }
            }
            self.system(&format!("Staying to chat. Chatting or /more keeps it open, up to {} minutes. Type /ready to play.", STAY_TOTAL / 60 / 60), None);
        } else if c.on && !c.go && c.ready.len() >= need {
            self.next.chill.go = true;
            if self.next.next_up.is_none() && self.next.options.len() > 1 {
                self.next.chill.vote_closes = self.next.chill.vote_closes.min(self.tick);
                self.phase_ends = self.phase_ends.min(self.tick + REVEAL_TICKS);
            } else {
                self.phase_ends = self.phase_ends.min(self.tick + CHILL_GO);
            }
            self.system(&format!("Enough are ready. Starting in {}.", CHILL_GO / 60), None);
        }
        let c = &self.next.chill;
        if c.on && !c.go {
            if !c.revote.is_empty() && c.revote.len() >= need && self.revote_why().is_empty() {
                self.revote();
            }
        }
    }
    /// Room.revote: fresh choices (not this map, not the one just chosen), the vote open again for 20 s
    fn revote(&mut self) {
        self.next.chill.revote.clear();
        let chose = self.next.next_up.clone();
        let prev = self.next.options.clone();
        let avoid: Vec<String> = match &chose {
            Some((id, false)) => vec![id.clone()],
            _ => vec![],
        };
        let rematch_ok = !matches!(chose, Some((_, true)));
        let pending = self.next.pending_next.clone();
        self.draw_vote_options(&pending, &avoid, rematch_ok);
        if self.next.options.len() < 2 {
            self.next.options = prev;
            self.system("No other maps to vote for.", None);
            return;
        }
        let c = &mut self.next.chill;
        c.revotes += 1;
        self.next.next_up = None;
        self.next.votes.clear();
        self.next.vote_fallback = self.next.options[0].clone();
        self.next.chill.vote_closes = self.tick + REVOTE_TICKS;
        self.phase_ends = self.phase_ends.max(self.next.chill.vote_closes + REVEAL_TICKS);
        let m = self.votes_msg();
        self.say_all(m);
        self.system(&format!("Revoting the map. The vote closes in {} s.", REVOTE_TICKS / 60), None);
    }
    /// Room.moreTime: STAY_STEP more (`by`: who pressed it, named in the line), up to STAY_TOTAL after the stay began
    fn more_time(&mut self, by: Option<usize>) {
        self.next.chill.more.clear();
        let was = self.phase_ends;
        self.phase_ends = (self.phase_ends + STAY_STEP).min(self.next.chill.start + STAY_TOTAL);
        let min = ((self.phase_ends as f64 - was as f64) / 60.0 / 60.0 * 2.0).round() / 2.0;
        let words = if min == 1.0 { "1 more minute".to_string() } else { format!("{} more minutes", js_num(min)) };
        match by {
            Some(i) => {
                let name = self.players[i].name.clone();
                self.system(&format!("{name} added {words} to chat."), None);
            }
            None => self.system(&format!("More time: {words} to chat."), None),
        }
    }
    /// a chat line while staying (chat.rs): at least STAY_STEP left, up to STAY_TOTAL after the stay began. Bots never
    /// keep a room open; neither does a room that isn't staying or is already starting
    pub(crate) fn stay_active(&mut self, i: usize) {
        let c = &self.next.chill;
        if self.is_private || self.phase != PHASE_ENDED || !c.on || c.go || self.players[i].bot.is_some() {
            return;
        }
        self.phase_ends = self.phase_ends.max((self.tick + STAY_STEP).min(c.start + STAY_TOTAL));
    }
    /// Room.checkSkipWait
    pub(crate) fn check_skip_wait(&mut self) {
        if self.is_private || self.phase != PHASE_ENDED || self.next.wait_go {
            return;
        }
        let ok: Vec<u8> = self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).map(|p| p.id).collect();
        self.next.wait_votes.retain(|v| ok.contains(v));
        if self.next.chill.on || self.next.wait_votes.is_empty() || self.next.wait_votes.len() < self.chill_need() {
            return;
        }
        self.next.wait_go = true;
        self.phase_ends = self.phase_ends.min(self.tick + SKIP_WAIT_GO);
        self.system(&format!("Skipping the wait. Next game in {}.", SKIP_WAIT_GO / 60), None);
    }
}

/// room.ts BOTS_BACK_TICKS
const BOTS_BACK_TICKS: u32 = 60 * 60;

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// botNeed: more than half of the people on teams
    fn bot_need(&self) -> usize {
        1.max(self.players.iter().filter(|p| p.bot.is_none() && p.team != 0).count() / 2 + 1)
    }
    /// the 'bots' message: a vote to switch bots between filling every seat and standing in for leavers only
    pub(crate) fn bots_vote(&mut self, i: usize, on: bool) {
        let p = &self.players[i];
        if self.is_private || p.team == 0 || p.bot.is_some() {
            return;
        }
        let id = p.id;
        let had = self.next.bot_votes.contains(&id);
        if on && !had {
            self.next.bot_votes.push(id);
            self.bot_vote_line(i);
        } else if !on && had {
            self.next.bot_votes.retain(|&v| v != id);
        } else {
            return;
        }
        self.check_bot_vote();
    }
    /// Room.checkBotVote
    pub(crate) fn check_bot_vote(&mut self) {
        let ok: Vec<u8> = self.players.iter().filter(|p| p.team != 0).map(|p| p.id).collect();
        let had = self.next.bot_votes.len();
        self.next.bot_votes.retain(|v| ok.contains(v));
        // (its voters all left or went to watch: one quiet line; votes taken back keep it open)
        if self.next.bot_votes.len() < had && self.next.bot_votes.is_empty() && self.next.bot_live {
            return self.bot_vote_end("lapsed", "The bots vote ended.");
        }
        if self.is_private || self.next.bot_votes.is_empty() || self.counted(&self.next.bot_votes).len() < self.bot_need() {
            return;
        }
        self.next.bot_votes.clear();
        self.next.bots_off = !self.next.bots_off;
        self.bot_vote_end("passed", if !self.next.bots_off { "Bots are on." } else { "Bots are off." });
        self.balance_bots();
    }
    /// Room.botVoteLine: a voter's line, once a round, carrying the vote (ChatVote) the page draws its button from
    fn bot_vote_line(&mut self, i: usize) {
        self.next.bot_live = true;
        let id = self.players[i].id;
        if self.next.bot_said.contains(&id) {
            return;
        }
        self.next.bot_said.push(id);
        let to = if self.next.bots_off { "on" } else { "off" };
        // (the votes that count: one per account or guest network)
        let counted = self.counted(&self.next.bot_votes);
        let (n, need) = (counted.len(), self.bot_need());
        let names: Vec<String> = counted.iter().filter_map(|v| self.idx(*v).map(|k| self.players[k].name.clone())).collect();
        let text = format!("{} voted to turn bots {to} ({n} of {need}).", self.players[i].name);
        let vote = serde_json::json!({ "k": "bots", "r": self.next.bot_round + 1, "to": to, "n": n, "need": need, "names": names });
        self.say_all(serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": text, "toTeam": false, "system": true, "vote": vote }));
    }
    /// Room.botVoteEnd: the round's end line (passed: what bots are now; lapsed: as it was voted), then the next round
    fn bot_vote_end(&mut self, end: &str, text: &str) {
        let to = if end == "passed" { if self.next.bots_off { "off" } else { "on" } } else if self.next.bots_off { "on" } else { "off" };
        let vote = serde_json::json!({ "k": "bots", "r": self.next.bot_round + 1, "to": to, "n": 0, "need": 0, "end": end });
        self.say_all(serde_json::json!({ "t": "chat", "id": 0, "name": "", "team": 0, "text": text, "toTeam": false, "system": true, "vote": vote }));
        self.bot_round_next();
    }
    /// Room.botRoundNext: whatever ends or clears the votes starts the next round
    pub(crate) fn bot_round_next(&mut self) {
        self.next.bot_round += 1;
        self.next.bot_live = false;
        self.next.bot_said.clear();
    }
    /// Room.botsCommand: /bots, /bots on, /bots off from the chat box (only whoever typed it hears why nothing happens)
    pub(crate) fn bots_command(&mut self, i: usize, want: Option<bool>) {
        let p = &self.players[i];
        if p.bot.is_some() {
            return;
        }
        if self.sandbox.is_some() {
            let id = p.id;
            return self.tell(id, "Bots are set another way here.");
        }
        let id = p.id;
        if self.is_private {
            // (a custom game's host or co-host switches its bots, as the lobby's settings message does: custom.rs)
            if !self.hosts(i) {
                return self.tell(id, "Only the host can change bots here.");
            }
            let cur = self.settings["bots"] == true;
            let on = want.unwrap_or(!cur);
            if on == cur {
                return self.tell(id, &format!("Bots are already {}.", if cur { "on" } else { "off" }));
            }
            self.custom_settings(i, &serde_json::json!({ "bots": on }));
            if (self.settings["bots"] == true) == on {
                let name = self.players[i].name.clone();
                self.system(&format!("{name} turned bots {}.", if on { "on" } else { "off" }), None);
            }
            return;
        }
        if p.team == 0 {
            return self.tell(id, "Join a team to vote.");
        }
        let had = self.next.bot_votes.contains(&id);
        if let Some(w) = want {
            if w == !self.next.bots_off {
                if had {
                    self.bots_vote(i, false);
                }
                return self.tell(id, &format!("Bots are already {}.", if w { "on" } else { "off" }));
            }
            if had {
                return self.tell(id, "You voted already.");
            }
        }
        if had {
            self.tell(id, "Your bots vote is taken back.");
        }
        self.bots_vote(i, !had);
    }
    /// Room.forgetVotes: a ball given an id another ball had starts with none of that ball's votes or vote lines (the
    /// map vote, skip, bots, skip wait, stay and chat's four, a concede, a Hangout map vote, a vote kick), so a bot or a
    /// newcomer filling a leaver's id never carries the leaver's vote. Where the id isn't reused,
    /// nothing here runs and the once-a-second checks drop a leaver's votes as before. A bots vote that empties so
    /// lapses as check_bot_vote lapses it.
    pub(crate) fn votes_forget(&mut self, id: u8) {
        let n = &mut self.next;
        n.votes.retain(|v| v.0 != id);
        let had = n.bot_votes.len();
        for l in [&mut n.wait_votes, &mut n.bot_votes, &mut n.bot_said, &mut n.chill.votes, &mut n.chill.ready, &mut n.chill.revote, &mut n.chill.more] {
            l.retain(|&v| v != id);
        }
        let tail = format!(":{id}");
        n.vote_said.retain(|k| !k.ends_with(&tail));
        let lapsed = n.bot_votes.len() < had && n.bot_votes.is_empty() && n.bot_live;
        self.skip_votes.retain(|&v| v != id);
        self.ranked.concede_forget(id);
        if let Some(v) = self.hang_maps.as_mut().and_then(|h| h.vote.as_mut()) {
            v.yes.retain(|&x| x != id);
            v.no.retain(|&x| x != id);
        }
        self.vk.forget(id);
        if lapsed {
            self.bot_vote_end("lapsed", "The bots vote ended.");
        }
    }
    /// Room.botsBack
    pub(crate) fn bots_back(&mut self) {
        // (a people-only room: never; only a vote brings them)
        if self.is_private || self.seats.human_only || !self.next.bots_off {
            return;
        }
        let (red, blue) = (self.team_count(1, false), self.team_count(2, false));
        if red.max(blue) > 2 || self.tick.saturating_sub(self.next.humans_at) < BOTS_BACK_TICKS {
            return;
        }
        self.next.bots_off = false;
        self.next.bot_votes.clear();
        self.bot_round_next();
        self.system("Bots are back on: not enough players joined.", None);
        self.balance_bots();
    }
}

#[cfg(test)]
mod saved_tests {
    use super::*;
    use serde_json::json;

    /// publicRoom.ts: each saved list (the maps here, less hidden ones), else the built-in list less hidden and removed
    /// ones, else the built-in; at the week's turn only when a list is saved
    #[test]
    fn saved_rotation() {
        let mut n = Next::default();
        n.load(&json!({ "rotation": ["a", "b", "c", "x"], "rotations": { "ctf": ["a", "b", "c"], "nf": ["x", "y"] }, "catalog": { "a": {}, "b": {}, "c": {}, "x": {}, "y": {} } }));
        assert_eq!(n.rotation, ["a", "b", "c", "x"]);
        n.apply_saved(&json!({ "rotation": { "ctf": ["c", "pub1", "b", "a"] }, "hidden": ["a"], "removed": ["y"] }), true);
        assert_eq!(n.rotation, ["c", "b", "x"]);
        // (nothing saved at the week's turn: kept; at the open: the built-in less hidden and removed)
        n.apply_saved(&json!({ "hidden": ["b"] }), false);
        assert_eq!(n.rotation, ["c", "b", "x"]);
        n.apply_saved(&json!({ "hidden": ["b"], "removed": ["x"] }), true);
        assert_eq!(n.rotation, ["a", "c", "y"]);
        // (every built-in hidden: the built-in list, less removed; an answer that names no removed list leaves the
        // one there is, as publicRoom.ts sets it only from a list)
        n.apply_saved(&json!({ "hidden": ["a", "b", "c"] }), true);
        assert_eq!(n.rotation, ["a", "b", "c", "y"]);
        n.apply_saved(&json!({ "hidden": ["a", "b", "c"], "removed": [] }), true);
        assert_eq!(n.rotation, ["a", "b", "c", "x", "y"]);
    }
}

#[cfg(test)]
mod bots_command_tests {
    use super::*;
    use serde_json::json;

    /// a custom game on a flat map, between games: H hosts, C a co-host, O a player
    fn game() -> (Room, [usize; 3]) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "H", "team": 1 }, { "name": "C", "team": 2 }, { "name": "O", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 2, 2]).expect("map engine");
        room.is_private = true;
        let at = |room: &Room, n: &str| room.players.iter().position(|p| p.name == n).unwrap();
        let (h, c, o) = (at(&room, "H"), at(&room, "C"), at(&room, "O"));
        room.next.host_id = room.players[h].id;
        for (i, k) in [(h, "g:h"), (c, "g:c"), (o, "g:o")] {
            room.players[i].ext.key = Some(k.into());
        }
        room.custom.co_hosts.push("g:c".into());
        room.host_settings(h, &json!({ "bots": true }));
        (room, [h, c, o])
    }
    fn say(room: &mut Room, i: usize, text: &str) {
        let pid = room.players[i].id;
        room.on_message(pid, &json!({ "t": "chat", "text": text, "toTeam": false }));
    }
    fn lines(room: &Room) -> Vec<String> {
        room.out.iter().filter_map(|(_, s)| serde_json::from_str::<Value>(s).ok()).filter_map(|v| v["text"].as_str().map(String::from)).collect()
    }
    fn idx(room: &Room, n: &str) -> usize {
        room.players.iter().position(|p| p.name == n).unwrap()
    }

    /// room.ts botsCommand in a custom game: the host's (or a co-host's) /bots switches its bots as the lobby's
    /// settings do and says so to the room; anyone else is told; asking for what it is already is told
    #[test]
    fn host_bots_switches() {
        let (mut room, _) = game();
        assert!(room.settings["bots"] == true && room.private_bots);
        let o = idx(&room, "O");
        say(&mut room, o, "/bots");
        assert!(room.settings["bots"] == true, "a player's /bots changes nothing");
        assert!(lines(&room).contains(&"Only the host can change bots here.".to_string()));
        let h = idx(&room, "H");
        say(&mut room, h, "/bots on");
        assert!(lines(&room).contains(&"Bots are already on.".to_string()));
        let h = idx(&room, "H");
        say(&mut room, h, "/bots");
        assert!(room.settings["bots"] == false && !room.private_bots, "the host's /bots turns them off");
        assert!(!room.players.iter().any(|p| p.bot.is_some()), "and the bots go");
        assert!(lines(&room).contains(&"H turned bots off.".to_string()));
        let c = idx(&room, "C");
        say(&mut room, c, "/bots on");
        assert!(room.settings["bots"] == true, "a co-host's /bots on");
        assert!(lines(&room).contains(&"C turned bots on.".to_string()));
    }
}

#[cfg(test)]
mod reused_id_tests {
    use super::*;
    use serde_json::json;

    /// a public room's end screen, bots filling: Ann and Bo on red, Cy and Di on blue, every one of them voting
    fn ended() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 1 }, { "name": "Cy", "team": 2 }, { "name": "Di", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2, 2]).expect("map engine");
        assert!(!room.is_private);
        room.step();
        room.end_game();
        assert_eq!(room.phase, PHASE_ENDED);
        room
    }
    fn id(room: &Room, n: &str) -> u8 {
        room.players.iter().find(|p| p.name == n).unwrap().id
    }

    /// chill-test's "a voter leaving: vote dropped, seat freed", with bots on: the bot that takes the leaver's id
    /// holds none of their votes (stay and chat, skip wait, the map vote, the bots vote), and their vote lines go
    #[test]
    fn a_leavers_votes_are_not_the_next_balls() {
        let mut room = ended();
        // (the leaver: a voter whose id is below every free one, so the bot filling their seat takes it)
        let free = (1..250u8).find(|&k| !room.players.iter().any(|p| p.id == k)).unwrap();
        let (ann, cy) = (id(&room, "Ann"), id(&room, "Cy"));
        assert!(cy < free, "Cy's id {cy} is taken again before {free}");
        for v in [ann, cy] {
            room.on_message(v, &json!({ "t": "chill", "on": true }));
        }
        if let Some(o) = room.next.options.first().cloned() {
            room.on_message(cy, &json!({ "t": "vote", "mapId": o }));
        }
        room.on_message(cy, &json!({ "t": "bots", "on": true }));
        room.on_message(cy, &json!({ "t": "skipWait", "on": true }));
        assert_eq!(room.next.chill.votes, [ann, cy]);
        room.remove_player(room.idx(cy).unwrap());
        assert!(room.players.iter().any(|p| p.id == cy && p.bot.is_some()), "a bot took the freed id {cy}");
        for _ in 0..61 {
            room.step();
        }
        assert_eq!(room.next.chill.votes, [ann], "a voter leaving: vote dropped");
        assert!(!room.next.wait_votes.contains(&cy) && !room.next.bot_votes.contains(&cy), "skip wait and bots votes dropped");
        assert!(!room.next.votes.iter().any(|v| v.0 == cy), "the map vote dropped");
        assert!(!room.next.vote_said.iter().any(|k| k.ends_with(&format!(":{cy}"))), "their vote lines go");
    }
}

#[cfg(test)]
mod stay_longer_tests {
    use super::*;
    use serde_json::json;

    /// a public room's end screen with four people on teams (as reused_id_tests' ended)
    fn ended() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([{ "name": "Ann", "team": 1 }, { "name": "Bo", "team": 1 }, { "name": "Cy", "team": 2 }, { "name": "Di", "team": 2 }]);
        let mut room = Room::from_map(&map, &base, &[1, 1, 2, 2]).expect("map engine");
        room.step();
        room.end_game();
        assert_eq!(room.phase, PHASE_ENDED);
        room
    }
    fn ids(room: &Room) -> Vec<u8> {
        room.players.iter().filter(|p| p.bot.is_none() && p.team != 0).map(|p| p.id).collect()
    }
    fn staying() -> Room {
        let mut room = ended();
        for v in ids(&room) {
            room.on_message(v, &json!({ "t": "chill", "on": true }));
        }
        assert!(room.next.chill.on, "the stay vote passed");
        room
    }
    fn steps(room: &mut Room, n: u32) {
        for _ in 0..n {
            room.step();
        }
    }
    fn say(room: &mut Room, id: u8) {
        room.on_message(id, &json!({ "t": "chat", "text": "still here" }));
    }

    /// a stay starts at STAY_STEP (5 minutes), not the old 3
    #[test]
    fn a_stay_starts_at_five_minutes() {
        let room = staying();
        assert_eq!(room.phase_ends, room.next.chill.start + STAY_STEP);
    }

    /// a chat line while staying puts STAY_STEP back; the control: the same line before the stay changes nothing
    #[test]
    fn a_chat_line_keeps_the_room_open() {
        let mut room = ended();
        let ann = ids(&room)[0];
        let before = room.phase_ends;
        say(&mut room, ann);
        assert_eq!(room.phase_ends, before, "not staying: a chat line moves nothing");
        let mut room = staying();
        steps(&mut room, 90 * 60);
        assert_eq!(room.phase_ends - room.tick, STAY_STEP - 90 * 60, "the clock runs");
        say(&mut room, ann);
        assert_eq!(room.phase_ends, room.tick + STAY_STEP, "a line: 5 minutes left again");
    }

    /// one press of More time adds STAY_STEP (no vote); never past STAY_TOTAL after the stay began; at the limit refused
    #[test]
    fn more_time_is_one_press_up_to_the_cap() {
        let mut room = staying();
        let ann = ids(&room)[0];
        let start = room.next.chill.start;
        let was = room.phase_ends;
        room.on_message(ann, &json!({ "t": "more", "on": true }));
        assert_eq!(room.phase_ends, was + STAY_STEP, "one press, no vote");
        for _ in 0..10 {
            room.on_message(ann, &json!({ "t": "more", "on": true }));
        }
        assert_eq!(room.phase_ends, start + STAY_TOTAL, "capped at 30 minutes");
        assert_eq!(room.break_refuses(room.idx(ann).unwrap(), false), "At the 30 minute limit.");
        say(&mut room, ann);
        assert_eq!(room.phase_ends, start + STAY_TOTAL, "a chat line never passes the cap either");
    }

    #[test]
    fn a_chat_line_near_the_cap() {
        let mut room = staying();
        let ann = ids(&room)[0];
        // (the cap a minute closer than STAY_STEP away, a minute on the clock)
        room.tick = room.next.chill.start + STAY_TOTAL - STAY_STEP + 60 * 60;
        room.phase_ends = room.tick + 60 * 60;
        say(&mut room, ann);
        assert_eq!(room.phase_ends, room.next.chill.start + STAY_TOTAL);
    }

    /// five quiet minutes: the next game plays
    #[test]
    fn quiet_the_next_game_plays() {
        let mut room = staying();
        steps(&mut room, STAY_STEP + 30 * 60);
        assert_ne!(room.phase, PHASE_ENDED, "the stay ended and the next game began");
    }

    /// Ready (more than half) still starts it early
    #[test]
    fn ready_still_starts_early() {
        let mut room = staying();
        for v in ids(&room).into_iter().take(3) {
            room.on_message(v, &json!({ "t": "ready", "on": true }));
        }
        assert!(room.next.chill.go);
        assert!(room.phase_ends <= room.tick + REVEAL_TICKS.max(CHILL_GO));
    }
}

#[cfg(test)]
mod rematch_tests {
    use super::*;
    use serde_json::json;

    /// a public room on a line with no mixed vote (duel, ofm, knock, gravity, mini, egg6), at its vote
    fn room() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        room.next.load(&json!({ "rotation": ["a", "b", "c"], "catalog": { "a": {}, "b": {}, "c": {} } }));
        room.next.mix_line = false;
        room
    }

    /// room.ts drawVoteOptions: the rematch is offered after an ordinary game (the control), never after a For fun game
    /// (played once) nor on a removed built-in map
    #[test]
    fn no_rematch_of_fun_or_removed() {
        let has = |r: &Room| r.next.options.iter().any(|o| o == REMATCH);
        let mut r = room();
        r.draw_vote_options("a", &[], true);
        assert!(has(&r), "an ordinary game offers the rematch: {:?}", r.next.options);
        let mut r = room();
        r.next.fun_playing = true;
        r.draw_vote_options("a", &[], true);
        assert!(!has(&r), "no rematch of a For fun game: {:?}", r.next.options);
        let mut r = room();
        let cur = r.map_id();
        r.next.removed.push(cur);
        r.draw_vote_options("a", &[], true);
        assert!(!has(&r), "no rematch of a removed map: {:?}", r.next.options);
    }
}

#[cfg(test)]
mod casual_count_tests {
    use super::*;
    use crate::room::updatehold::HoldRoom;

    /// a public room on flat-ctf (tests/room-base.json), not yet marked casual
    fn public() -> Room {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        assert!(!room.is_private);
        room
    }
    fn counted(room: &mut Room) -> u32 {
        room.start_countdown();
        assert_eq!(room.phase, PHASE_COUNTDOWN);
        room.phase_ends - room.tick
    }

    /// casual-count: a public Casual capture the flag game counts 20 s and says so in its info; the same room unmarked
    /// (a recording, the page's own room, TB_CASUAL_COUNT=0) counts 10 s and its info has no countLen (the control)
    #[test]
    fn casual_counts_twenty() {
        let mut off = public();
        assert_eq!(counted(&mut off), START_COUNTDOWN, "control: unmarked, 10 s");
        assert!(crate::session::room_info("r", &off, "local", None).get("countLen").is_none(), "control: no countLen");
        assert_eq!(off.hold_count_ms(), 10_000.0);
        let mut on = public();
        on.next.casual = true;
        assert_eq!(counted(&mut on), CASUAL_COUNTDOWN);
        assert_eq!(crate::session::room_info("r", &on, "local", None)["countLen"], serde_json::json!(CASUAL_COUNTDOWN));
        assert_eq!(on.hold_count_ms(), 20_000.0);
        // (neutral flag too)
        on.map_def["mode"] = "nf".into();
        assert_eq!(on.count_len(), CASUAL_COUNTDOWN, "neutral flag");
    }

    /// casual-count keeps 10 s for an Eggball card (or any other mode) on a casual line, and for a private room
    #[test]
    fn other_modes_and_private_keep_ten() {
        let mut egg = public();
        egg.next.casual = true;
        egg.map_def["mode"] = "egg".into();
        assert_eq!(egg.count_len(), START_COUNTDOWN, "Eggball on a casual line");
        let mut private = public();
        private.next.casual = true;
        private.is_private = true;
        assert_eq!(private.count_len(), START_COUNTDOWN, "a private room");
    }
}
