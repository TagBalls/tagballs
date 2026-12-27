//! The bots' emotes (server/botEmotes.ts): now and then a bot emotes over its ball at a fitting moment (its cap, a
//! teammate's or the other team's, a return, a pop, the start, the end, a long hold; none goes out once the game is
//! over), from a personality picked by its name, never spammy (a gap per bot and for the room, a chance per moment, a
//! beat after it). Its dice are its own, seeded once from Math.random on the room's first tick (ownDice), so the room's
//! draws stay the TypeScript room's.
use super::*;

const GAP_MS: f64 = 20_000.0;
const QUIET_GAP_MS: f64 = 60_000.0;
const ROOM_GAP_MS: f64 = 8_000.0;
const QUIET_ROOM_GAP_MS: f64 = 20_000.0;
const HOLD_MS: f64 = 20_000.0;
const DELAY: (f64, f64) = (350.0, 1500.0);
const STALE: f64 = 2_500.0;
const PER_MOMENT: usize = 2;
const QUIET_CHANCE: f64 = 0.4;

#[derive(Clone, Copy, PartialEq)]
enum M {
    Start,
    Cap,
    MateCap,
    FoeCap,
    Return,
    Pop,
    Popped,
    Hold,
    Win,
    Lose,
}
fn chance(m: M) -> f64 {
    match m {
        M::Start => 0.2,
        M::Cap => 0.5,
        M::MateCap => 0.1,
        M::FoeCap => 0.08,
        M::Return => 0.1,
        M::Pop => 0.02,
        M::Popped => 0.03,
        M::Hold => 0.5,
        M::Win => 0.5,
        M::Lose => 0.4,
    }
}
/// BOT_PERSONALITIES (cheerful, cool, goofy, polite: the order botPersonality picks from)
fn set(kind: usize, m: M) -> &'static [&'static str] {
    match (kind, m) {
        (0, M::Start) => &["gg", "clap", "heart"],
        (0, M::Cap) => &["gg", "clap", "heart"],
        (0, M::MateCap) => &["gg", "clap", "heart"],
        (0, M::FoeCap) => &["sad", "eyes"],
        (0, M::Return) => &["gg", "clap", "heart"],
        (0, M::Pop) => &["gg", "clap", "heart"],
        (0, M::Popped) => &["sad", "eyes"],
        (0, M::Hold) => &["gg", "clap", "heart"],
        (0, M::Win) => &["gg", "clap", "heart"],
        (0, M::Lose) => &["sad", "eyes"],
        (1, M::Start) => &["gg", "clap", "heart"],
        (1, M::Cap) => &["gg", "clap", "heart"],
        (1, M::MateCap) => &["gg", "clap", "heart"],
        (1, M::FoeCap) => &["sad", "eyes"],
        (1, M::Return) => &["gg", "clap", "heart"],
        (1, M::Pop) => &["gg", "clap", "heart"],
        (1, M::Popped) => &["sad", "eyes"],
        (1, M::Hold) => &["gg", "clap", "heart"],
        (1, M::Win) => &["gg", "clap", "heart"],
        (1, M::Lose) => &["sad", "eyes"],
        (2, M::Start) => &["gg", "clap", "heart"],
        (2, M::Cap) => &["gg", "clap", "heart"],
        (2, M::MateCap) => &["gg", "clap", "heart"],
        (2, M::FoeCap) => &["sad", "eyes"],
        (2, M::Return) => &["gg", "clap", "heart"],
        (2, M::Pop) => &["gg", "clap", "heart"],
        (2, M::Popped) => &["sad", "eyes"],
        (2, M::Hold) => &["gg", "clap", "heart"],
        (2, M::Win) => &["gg", "clap", "heart"],
        (2, M::Lose) => &["sad", "eyes"],
        (3, M::Start) => &["gg", "clap", "heart"],
        (3, M::Cap) => &["gg", "clap", "heart"],
        (3, M::MateCap) => &["gg", "clap", "heart"],
        (3, M::FoeCap) => &["sad", "eyes"],
        (3, M::Return) => &["gg", "clap", "heart"],
        (3, M::Popped) => &["sad", "eyes"],
        (3, M::Hold) => &["gg", "clap", "heart"],
        (3, M::Win) => &["gg", "clap", "heart"],
        (3, M::Lose) => &["sad", "eyes"],
        _ => &[],
    }
}
/// botPersonality: a hash of the name (UTF-16 units, as charCodeAt)
pub(crate) fn personality(name: &str) -> usize {
    let mut h: u32 = 0;
    for u in name.encode_utf16() {
        h = h.wrapping_mul(31).wrapping_add(u as u32);
    }
    (h % 4) as usize
}

struct Pending {
    id: u8,
    e: &'static str,
    at: f64,
    made: f64,
}

/// BotEmotes
#[derive(Default)]
pub struct Emotes {
    seed: u32,
    seeded: bool,
    last: Vec<(u8, f64)>,
    room_last: f64,
    phase: String,
    carry_since: Vec<(u8, f64)>,
    hold_done: Vec<(u8, f64)>,
    pending: Vec<Pending>,
}

impl Emotes {
    /// ownDice: seeded from one Math.random draw
    pub fn seed(&mut self, r: f64) {
        self.seed = (r * 4294967296.0) as u32;
        self.seeded = true;
        self.room_last = -1e12;
    }
    fn rand(&mut self) -> f64 {
        self.seed = self.seed.wrapping_add(0x6d2b79f5);
        let mut t = self.seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    fn last_of(&self, id: u8) -> f64 {
        self.last.iter().find(|l| l.0 == id).map_or(-1e12, |l| l.1)
    }
    /// offer: up to two of these bots, in a random order, each by chance, a beat later
    fn offer(&mut self, now: f64, quiet: bool, bots: &[(u8, String)], m: M) {
        let mut order: Vec<(f64, &(u8, String))> = bots.iter().map(|b| (self.rand(), b)).collect();
        order.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        let gap = if quiet { QUIET_GAP_MS } else { GAP_MS };
        let mut n = 0;
        for (_, (id, name)) in order {
            if n >= PER_MOMENT {
                break;
            }
            if now - self.last_of(*id) < gap || self.pending.iter().any(|p| p.id == *id) {
                continue;
            }
            let s = set(personality(name), m);
            if s.is_empty() {
                continue;
            }
            if self.rand() >= chance(m) * if quiet { QUIET_CHANCE } else { 1.0 } {
                continue;
            }
            let e = s[(self.rand() * s.len() as f64).floor() as usize];
            let at = now + DELAY.0 + self.rand() * (DELAY.1 - DELAY.0);
            self.pending.push(Pending { id: *id, e, at, made: now });
            n += 1;
        }
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// botEmoteTick: this tick's moments offered, the emotes due out as events
    pub(crate) fn bot_emote_tick(&mut self) {
        if !self.next.emotes.seeded {
            return;
        }
        let now = self.tick as f64 * 1000.0 / 60.0;
        let quiet = self.next.ranked_room;
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize].to_string();
        // the bots on teams: id, name, team, alive, carrying
        let bots: Vec<(u8, String, u8, bool, i32)> = self.players.iter().filter(|p| p.bot.is_some() && (p.team == 1 || p.team == 2)).map(|p| (p.id, p.name.clone(), p.team, p.alive, p.carrying)).collect();
        let pick = |f: &dyn Fn(&(u8, String, u8, bool, i32)) -> bool| -> Vec<(u8, String)> { bots.iter().filter(|b| f(b)).map(|b| (b.0, b.1.clone())).collect() };
        let em = &mut self.next.emotes;
        let was = std::mem::replace(&mut em.phase, phase.clone());
        let playing = phase == "playing" || phase == "overtime";
        if !bots.is_empty() {
            if phase == "playing" && was != "playing" && was != "overtime" && !was.is_empty() {
                let l = pick(&|b| b.3);
                em.offer(now, quiet, &l, M::Start);
            }
            if phase == "ended" && was != "ended" && !was.is_empty() {
                let won = if self.score[0] > self.score[1] { 1 } else if self.score[1] > self.score[0] { 2 } else { 0 };
                let w = pick(&|b| b.3 && b.2 == won);
                em.offer(now, quiet, &w, M::Win);
                let l = pick(&|b| b.3 && b.2 != won);
                em.offer(now, quiet, &l, M::Lose);
            }
            if playing {
                for ev in &self.events {
                    match ev {
                        Event::Cap { id, team } => {
                            if let Some(me) = bots.iter().find(|b| b.0 == *id && b.3) {
                                em.offer(now, quiet, &[(me.0, me.1.clone())], M::Cap);
                            }
                            let m = pick(&|b| b.3 && b.0 != *id && b.2 == *team);
                            em.offer(now, quiet, &m, M::MateCap);
                            let f = pick(&|b| b.3 && b.2 != *team);
                            em.offer(now, quiet, &f, M::FoeCap);
                        }
                        Event::Ret { by: Some(by), .. } => {
                            if let Some(me) = bots.iter().find(|b| b.0 == *by && b.3) {
                                em.offer(now, quiet, &[(me.0, me.1.clone())], M::Return);
                            }
                        }
                        Event::Pop { id, by, cause } if *cause != "leave" => {
                            if let Some(b) = by.and_then(|by| bots.iter().find(|b| b.0 == by && b.3)) {
                                if *cause == "tag" {
                                    em.offer(now, quiet, &[(b.0, b.1.clone())], M::Pop);
                                }
                            }
                            if let Some(me) = bots.iter().find(|b| b.0 == *id) {
                                em.offer(now, quiet, &[(me.0, me.1.clone())], M::Popped);
                            }
                        }
                        _ => {}
                    }
                }
                for b in &bots {
                    if b.4 < 0 || !b.3 {
                        em.carry_since.retain(|c| c.0 != b.0);
                        continue;
                    }
                    let since = em.carry_since.iter().find(|c| c.0 == b.0).map_or(now, |c| c.1);
                    if !em.carry_since.iter().any(|c| c.0 == b.0) {
                        em.carry_since.push((b.0, since));
                    }
                    if now - since >= HOLD_MS && em.hold_done.iter().find(|h| h.0 == b.0).map(|h| h.1) != Some(since) {
                        em.hold_done.retain(|h| h.0 != b.0);
                        em.hold_done.push((b.0, since));
                        em.offer(now, quiet, &[(b.0, b.1.clone())], M::Hold);
                    }
                }
            } else {
                em.carry_since.clear();
            }
        }
        // the emotes due: each a beat after its moment, if its bot is still out and the gaps allow (else it waits, or
        // goes once stale)
        let mut pend = std::mem::take(&mut em.pending);
        pend.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap_or(std::cmp::Ordering::Equal));
        let (gap, room_gap) = if quiet { (QUIET_GAP_MS, QUIET_ROOM_GAP_MS) } else { (GAP_MS, ROOM_GAP_MS) };
        let mut keep = vec![];
        let mut out = vec![];
        for p in pend {
            if p.at > now {
                keep.push(p);
                continue;
            }
            let Some(b) = bots.iter().find(|b| b.0 == p.id) else { continue };
            if now - p.made > STALE + DELAY.1 {
                continue;
            }
            if !b.3 || now - em.room_last < room_gap || now - em.last_of(p.id) < gap {
                keep.push(p);
                continue;
            }
            em.room_last = now;
            em.last.retain(|l| l.0 != p.id);
            em.last.push((p.id, now));
            if phase != "ended" {
                out.push(Event::Emote { id: p.id, e: p.e.to_string() });
            }
        }
        em.pending = keep;
        self.events.extend(out);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};

    /// four bots on flat-ctf in play, the emote dice seeded with `r`, one emote of bot 0's due 400 ms on
    fn bots_in_play(r: f64) -> (Room, u8) {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = json!([]);
        let mut room = Room::from_map(&map, &base, &[]).expect("map engine");
        let ids: Vec<u8> = [(1, "Ace"), (1, "Bee"), (2, "Cid"), (2, "Dot")].iter().map(|(t, n)| room.add_bot(*t, n).unwrap()).collect();
        for p in room.players.iter_mut() {
            p.alive = true;
        }
        room.phase = PHASE_PLAYING;
        room.next.emotes.seed(r);
        room.bot_emote_tick();
        let now = room.tick as f64 * 1000.0 / 60.0;
        room.next.emotes.pending.push(Pending { id: ids[0], e: "gg", at: now + 400.0, made: now });
        (room, ids[0])
    }
    /// the emotes the bots send over `n` ticks
    fn emotes(room: &mut Room, n: u32) -> Vec<u8> {
        let mut out = vec![];
        for _ in 0..n {
            room.tick += 1;
            room.events.clear();
            room.bot_emote_tick();
            out.extend(room.events.iter().filter_map(|e| if let Event::Emote { id, .. } = e { Some(*id) } else { None }));
        }
        out
    }

    #[test]
    fn no_bot_emotes_once_the_game_is_over() {
        for k in 0..40 {
            let r = (k as f64 + 0.5) / 40.0;
            let (mut on, bot) = bots_in_play(r);
            assert_eq!(emotes(&mut on, 60), vec![bot], "seed {k}: control, the game on: the due emote");
            let (mut over, _) = bots_in_play(r);
            over.phase = PHASE_ENDED;
            assert_eq!(emotes(&mut over, 600), Vec::<u8>::new(), "seed {k}: the game over: no emote");
            assert!(over.next.emotes.pending.is_empty(), "seed {k}: nothing left due");
        }
    }
}
