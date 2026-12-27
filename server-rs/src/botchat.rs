//! Bot chat (server/botChat.ts, shared/botChatLive.ts): now and then a bot says a short sporting line in game chat ("gl
//! hf" rarely at the start, "nice cap" after a person's cap, "gg" at the end, once in a while something odd mid-game),
//! each sent to every person as a chat line with `bot: true`. At most 2 a game (one kept back for the end), never two
//! within 6 s, each a beat after its moment; much likelier with one person alone with bots; a ranked room only says
//! the end, half as often. The dice are the room's own (botChat.ts ownDice: seeded from the clock when a person first
//! plays here and a count of rooms in the process), never Math.random, so nothing in play depends on them; the bots'
//! wording follows their personality (botEmotes.ts, emotes.rs).
use super::*;
use serde_json::json;
use std::sync::atomic::{AtomicU32, Ordering};

/// botChat.ts BOT_CHAT
const MAX_PER_GAME: u32 = 2;
const GAP_MS: f64 = 6_000.0;
const DELAY: (f64, f64) = (1_200.0, 3_200.0);
const STALE: f64 = 6_000.0;
const WEIRD_AT: (f64, f64) = (25_000.0, 150_000.0);
const RANKED_SHARE: f64 = 0.5;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Moment {
    Start,
    Cap,
    End,
    EndMore,
    Weird,
}
/// BOT_CHAT_CHANCE: [with other people (or nobody alone), one person alone with bots]
fn chance_of(m: Moment) -> [f64; 2] {
    match m {
        Moment::Start => [0.04, 0.15],
        Moment::Cap => [0.05, 0.22],
        Moment::End => [0.45, 0.85],
        Moment::EndMore => [0.12, 0.35],
        Moment::Weird => [0.03, 0.08],
    }
}
const WEIRD_LINES: [&str; 18] = [
    "i can taste colors when i boost", "does anyone else hear the floor humming", "spikes are just floor with opinions",
    "i was a bowling ball in a past life", "the portal knows what you did", "one day i will be a square",
    "who keeps moving the walls", "i dreamt in 60 frames a second", "my wheels are tired. i have no wheels",
    "error 404: juke not found", "remember to drink water", "i saw the edge of the map. it was quiet",
    "brb thinking about circles", "every ball is round if you believe", "the bombs are friends. sometimes",
    "what if the flag is capturing us", "i rolled here from a different map", "beep. i mean, nice weather today",
];
/// BOT_LINES by personality (botEmotes.ts BOT_PERSONALITIES' order: cheerful, cool, goofy, polite): start, cap, won,
/// lost, close
const LINES: [[&[&str]; 5]; 4] = [
    [&["gl hf", "glhf!"], &["nice cap", "nice!"], &["gg!", "gg wp", "ggs"], &["gg wp", "gg!", "wp"], &["close one", "gg, close one"]],
    [&["gl"], &["nice cap", "clean"], &["gg", "ggs"], &["gg", "wp"], &["close one", "gg close"]],
    [&["glhf", "gl hf"], &["nice cap", "wow nice"], &["ggs", "gg"], &["ggs", "gg wp"], &["that was close", "close one"]],
    [&["gl hf", "good luck all"], &["nice cap", "wp"], &["gg wp", "gg"], &["gg wp", "wp all"], &["close one", "gg wp, close"]],
];

#[derive(Clone, Debug)]
struct Pending {
    id: u8,
    text: &'static str,
    at: f64,
    moment: Moment,
}

/// BotChat: the phase it last saw, the room's last line, lines said this game, the ones waiting; its dice
#[derive(Debug)]
pub struct BotChat {
    phase: &'static str,
    room_last: f64,
    said: u32,
    pending: Vec<Pending>,
    seed: u32,
}

/// botChat.ts's `made`: rooms in this process that have had bot chat
static MADE: AtomicU32 = AtomicU32::new(0);
/// (goldens.rs: each recorded game played as the first room of its process, as `tb-rooms compare` plays it, so a
/// golden doesn't depend on the games played before it in the same process)
pub fn golden_first_room() {
    MADE.store(0, Ordering::Relaxed);
}

impl BotChat {
    /// ownDice: seeded from the clock (Date.now(), ms) and the count of rooms so far
    fn new(now_ms: f64) -> BotChat {
        let made = MADE.fetch_add(1, Ordering::Relaxed) + 1;
        let x = now_ms + (made.wrapping_mul(0x9e37_79b1) as i32) as f64;
        // (ToUint32 of a double: its integer part modulo 2^32)
        let seed = x.trunc().rem_euclid(4_294_967_296.0) as u32;
        BotChat { phase: "", room_last: -1e12, said: 0, pending: vec![], seed }
    }
    fn rand(&mut self) -> f64 {
        self.seed = self.seed.wrapping_add(0x6d2b_79f5);
        let mut t = self.seed;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        (t ^ (t >> 14)) as f64 / 4_294_967_296.0
    }
    fn chance(m: Moment, alone: bool, quiet: bool) -> f64 {
        if quiet && matches!(m, Moment::Start | Moment::Cap | Moment::Weird) {
            return 0.0;
        }
        chance_of(m)[alone as usize] * if quiet { RANKED_SHARE } else { 1.0 }
    }
    /// a line from one of `bots` (id, name, team) by chance, a beat later; `extra` ms more on top
    #[allow(clippy::too_many_arguments)]
    fn offer(&mut self, now: f64, quiet: bool, score: [u32; 2], bots: &[(u8, String, u8)], m: Moment, alone: bool, extra: f64, avoid: &str) {
        if bots.is_empty() {
            return;
        }
        let queued = self.said + self.pending.len() as u32;
        if queued >= MAX_PER_GAME {
            return;
        }
        if matches!(m, Moment::Start | Moment::Cap | Moment::Weird) && queued >= MAX_PER_GAME - 1 {
            return;
        }
        if self.rand() >= Self::chance(m, alone, quiet) {
            return;
        }
        let k = (self.rand() * bots.len() as f64).floor() as usize;
        let (id, name, team) = &bots[k];
        let lines = &LINES[super::emotes::personality(name)];
        let (r, bl) = (score[0], score[1]);
        let close = (r as i64 - bl as i64).abs() <= 1;
        let won = (*team == 1 && r > bl) || (*team == 2 && bl > r);
        let pool: &[&'static str] = match m {
            Moment::Weird => &WEIRD_LINES,
            Moment::Start => lines[0],
            Moment::Cap => lines[1],
            _ => {
                if close && self.rand() < 0.5 { lines[4] } else if won { lines[2] } else { lines[3] }
            }
        };
        let mut text = pool[(self.rand() * pool.len() as f64).floor() as usize];
        // (a second end line never repeats the first word for word)
        if text == avoid {
            text = pool.iter().copied().find(|x| *x != avoid).or_else(|| lines[2].iter().chain(lines[3].iter()).copied().find(|x| *x != avoid)).unwrap_or(text);
        }
        let at = now + extra + DELAY.0 + self.rand() * (DELAY.1 - DELAY.0);
        self.pending.push(Pending { id: *id, text, at, moment: m });
    }
    /// a tick in a room with no bots: false when something waits (tick must run), else the phase noted
    fn idle(&mut self, phase: &'static str) -> bool {
        if !self.pending.is_empty() {
            return false;
        }
        let was = self.phase;
        self.phase = phase;
        if phase == "playing" && was != "playing" && was != "overtime" {
            self.said = 0;
        }
        true
    }
    /// this tick's lines (at most one): (bot id, text)
    #[allow(clippy::too_many_arguments)]
    fn tick(&mut self, now: f64, phase: &'static str, quiet: bool, score: [u32; 2], bots: &[(u8, String, u8)], people: usize, caps: &[u8]) -> Vec<(u8, &'static str)> {
        let was = self.phase;
        self.phase = phase;
        let playing = phase == "playing" || phase == "overtime";
        if phase == "playing" && was != "playing" && was != "overtime" {
            self.said = 0;
            self.pending.clear();
        }
        // (only for people: a room of bots alone says nothing)
        if !bots.is_empty() && people > 0 {
            let alone = people == 1;
            if phase == "playing" && was != "playing" && was != "overtime" && !was.is_empty() {
                self.offer(now, quiet, score, bots, Moment::Start, alone, 0.0, "");
                let extra = WEIRD_AT.0 + self.rand() * (WEIRD_AT.1 - WEIRD_AT.0);
                self.offer(now, quiet, score, bots, Moment::Weird, alone, extra, "");
            }
            if playing {
                for c in caps {
                    if bots.iter().any(|b| b.0 == *c) {
                        continue;
                    }
                    self.offer(now, quiet, score, bots, Moment::Cap, alone, 0.0, "");
                }
            }
            if phase == "ended" && was != "ended" && !was.is_empty() {
                self.offer(now, quiet, score, bots, Moment::End, alone, 0.0, "");
                // (a second bot, a few seconds after the first, only if the first spoke)
                if let Some(first) = self.pending.last().filter(|p| p.moment == Moment::End).cloned() {
                    let others: Vec<(u8, String, u8)> = bots.iter().filter(|b| b.0 != first.id).cloned().collect();
                    self.offer(now, quiet, score, &others, Moment::EndMore, alone, GAP_MS, first.text);
                }
            }
        }
        let mut out = vec![];
        let mut keep = vec![];
        let mut list = std::mem::take(&mut self.pending);
        list.sort_by(|a, b| a.at.partial_cmp(&b.at).unwrap_or(std::cmp::Ordering::Equal));
        for p in list {
            if p.at > now {
                keep.push(p);
                continue;
            }
            // (gone, or waited too long; an odd line only while the game is on)
            if !bots.iter().any(|b| b.0 == p.id) || now - p.at > STALE || (p.moment == Moment::Weird && !playing) {
                continue;
            }
            if !out.is_empty() || now - self.room_last < GAP_MS {
                keep.push(p);
                continue;
            }
            self.room_last = now;
            self.said += 1;
            out.push((p.id, p.text));
        }
        self.pending = keep;
        out
    }
}

#[cfg_attr(tb_units, tb_units::units)] impl Room {
    /// Room.sendTick's bot chat: a room without bots only notes the phase (botChatIdle) until a line waits; the lines
    /// to every person
    pub(crate) fn bot_chat_tick(&mut self) {
        // (never in a sandbox: sandbox.rs)
        if self.sandbox.is_some() {
            return;
        }
        let phase = ["countdown", "playing", "overtime", "ended", "warmup"][self.phase as usize];
        let mut no_bots = true;
        let mut person = false;
        for p in &self.players {
            if p.bot.is_some() {
                no_bots = false;
                break;
            }
            if p.team == 1 || p.team == 2 {
                person = true;
            }
        }
        let now_clock = self.date_now();
        if no_bots {
            match self.bot_chat.as_mut() {
                None if !person => return,
                None => {
                    let mut b = BotChat::new(now_clock);
                    let idle = b.idle(phase);
                    self.bot_chat = Some(b);
                    if idle {
                        return;
                    }
                }
                Some(b) => {
                    if b.idle(phase) {
                        return;
                    }
                }
            }
        }
        if self.bot_chat.is_none() {
            if !self.players.iter().any(|p| p.bot.is_none() && (p.team == 1 || p.team == 2)) {
                return;
            }
            self.bot_chat = Some(BotChat::new(now_clock));
        }
        let bots: Vec<(u8, String, u8)> = self.players.iter().filter(|p| p.bot.is_some() && (p.team == 1 || p.team == 2)).map(|p| (p.id, p.name.clone(), p.team)).collect();
        let people = self.players.iter().filter(|p| p.bot.is_none() && (p.team == 1 || p.team == 2)).count();
        let caps: Vec<u8> = self.events.iter().filter_map(|e| if let Event::Cap { id, .. } = e { Some(*id) } else { None }).collect();
        let (now, quiet, score) = (self.tick as f64 * 1000.0 / 60.0, self.ranked_room(), self.score);
        let lines = self.bot_chat.as_mut().unwrap().tick(now, phase, quiet, score, &bots, people, &caps);
        for (id, text) in lines {
            let Some(b) = self.idx(id).filter(|&b| self.players[b].bot.is_some()) else { continue };
            let p = &self.players[b];
            let m = json!({ "t": "chat", "id": p.id, "name": p.name, "team": p.team, "text": text, "toTeam": false, "bot": true });
            let to: Vec<u8> = self.players.iter().filter(|o| o.bot.is_none()).map(|o| o.id).collect();
            // (kept with the game's replay, records.rs note_chat)
            self.note_chat(b, 0, &text, None, &[]);
            for o in to {
                self.say_to(o, m.clone());
            }
        }
    }
}
