//! The room's side of its bot brain (src/server/botBrainLink.ts, the wire in botBrainWire.ts): who's who and the map
//! when they change, the state after every tick, the bots' keys back. The Rust room has no bot thinking of its own, so
//! its bots play on the brain's keys alone: a bot with no fresh keys holds still (the TypeScript room thinks for it
//! then), and that's counted (`fallback`).
//!
//! A server room (`serve`, net.rs; not a recording's room, compare.rs, which keeps the TypeScript room's rules) has its
//! brain a network round trip away (the site Worker's BotBrain, through the box's proxy) and nobody to think for a bot
//! whose keys are late. So there: keys up to KEEP ticks old drive the bot as they are (the TypeScript room would think
//! for it after STALE); from KEEP to EASE only their direction keys, every other tick (half the push, no actions,
//! no new jumps); after that it coasts (held). And the states in flight follow the round trip (`cap`): the brain's
//! quickest recent answer plus 2, from INFLIGHT up to INFLIGHT_MAX, so a brain 5 ticks away gets a state every tick
//! instead of 2 every 5 ticks; a brain slower than a state a tick still gets no queue past the cap, each state the
//! newest when it goes. TB_BRAIN_LATE=0 keeps the TypeScript room's rules there too. The books (`BOOKS`, /healthz
//! `brain`) count what every link did in this process.
use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};

/// a string as JSON text, escaped as serde_json escapes a string value
fn json_str(s: &str) -> String {
    serde_json::to_string(s).expect("a string")
}
/// The roster as the brain's roster message lists it, as JSON text: `[{"id", "team", "name", "bot"}...]`, the same bytes
/// as those values (serde_json::json!, keys in that order) turned to text (tests: roster_text_is_the_values_text)
fn roster_text(roster: &[(u8, u8, &str, Option<String>)]) -> String {
    use std::fmt::Write;
    let mut s = String::with_capacity(16 + roster.len() * 48);
    s.push('[');
    for (k, (id, team, name, bot)) in roster.iter().enumerate() {
        let _ = write!(s, "{}{{\"id\":{id},\"team\":{team},\"name\":{},\"bot\":{}}}", if k > 0 { "," } else { "" }, json_str(name), bot.as_deref().map_or("null".to_string(), json_str));
    }
    s.push(']');
    s
}

/// botBrain.ts BRAIN
pub const STALE: u32 = 4;
pub const INFLIGHT: usize = 2;
pub const PROBE: u32 = 30;
pub const HOLD: u32 = 120;
pub const NEW_BOT: u32 = 30;
/// a server room's late keys (above): as they are up to KEEP ticks (200 ms), their direction on every other tick up
/// to EASE (400 ms), and at most INFLIGHT_MAX states in flight (the KEEP window: a state older than that when its keys
/// come is worth nothing)
pub const KEEP: u32 = 12;
pub const EASE: u32 = 24;
pub const INFLIGHT_MAX: usize = 12;
/// the round trips kept for `cap` (the quickest of the last this many answers)
const RTTS: usize = 32;
const KEY_UP: u32 = 1;
const KEY_DOWN: u32 = 2;
const KEY_LEFT: u32 = 4;
const KEY_RIGHT: u32 = 8;

/// what every link in this process did since it started (/healthz `brain`, net.rs; the 10 s stats line)
pub struct Books {
    /// states sent, keys messages heard, links stuck (an answer HOLD ticks late: the keys forgotten)
    pub states: AtomicU64,
    pub heard: AtomicU64,
    pub stuck: AtomicU64,
    /// bot ticks: on keys STALE ticks old or newer, on late keys (to KEEP), eased (to EASE), held (none: still)
    pub fresh: AtomicU64,
    pub late: AtomicU64,
    pub eased: AtomicU64,
    pub held: AtomicU64,
    /// the round trip of each answer in ticks (its state's tick to the tick its keys first drive: 1 is no wait), 63 and
    /// over in the last
    pub rtt: [AtomicU64; 64],
    /// the bots' speed (alive, on a team) summed in thousandths, and how many ball ticks
    pub speed_milli: AtomicU64,
    pub speed_n: AtomicU64,
}
#[allow(clippy::declare_interior_mutable_const)]
const Z: AtomicU64 = AtomicU64::new(0);
pub static BOOKS: Books = Books { states: Z, heard: Z, stuck: Z, fresh: Z, late: Z, eased: Z, held: Z, rtt: [Z; 64], speed_milli: Z, speed_n: Z };
impl Books {
    /// /healthz `brain`: the counts, the round trip's p50, p99 and most in ticks, the share of bot ticks with no fresh
    /// keys (late, eased or held) and held still, and the bots' mean speed
    pub fn json(&self) -> serde_json::Value {
        let g = |a: &AtomicU64| a.load(Relaxed);
        let h: Vec<u64> = self.rtt.iter().map(g).collect();
        let n: u64 = h.iter().sum();
        let at = |p: f64| {
            if n == 0 {
                return 0;
            }
            let want = ((n - 1) as f64 * p) as u64;
            let mut c = 0;
            for (i, &x) in h.iter().enumerate() {
                c += x;
                if c > want {
                    return i;
                }
            }
            63
        };
        let max = h.iter().rposition(|&x| x > 0).unwrap_or(0);
        let (fresh, late, eased, held) = (g(&self.fresh), g(&self.late), g(&self.eased), g(&self.held));
        let all = (fresh + late + eased + held).max(1) as f64;
        let r3 = |x: f64| (x * 1000.0).round() / 1000.0;
        serde_json::json!({
            "states": g(&self.states), "heard": g(&self.heard), "stuck": g(&self.stuck),
            "botTicks": fresh + late + eased + held, "fresh": fresh, "late": late, "eased": eased, "held": held,
            "rttP50": at(0.5), "rttP99": at(0.99), "rttMax": max,
            "noFresh": r3((late + eased + held) as f64 / all), "heldShare": r3(held as f64 / all),
            "botSpeed": r3(g(&self.speed_milli) as f64 / 1000.0 / g(&self.speed_n).max(1) as f64),
            "speedTicks": g(&self.speed_n),
        })
    }
}
/// a server room's eased keys (KEEP to EASE ticks old): the direction keys on every other tick, nothing else (no
/// action, ability, boost or jump: a pass or a bomb decided that long ago is worse than none); on a side-view map not
/// up or down either (up is the jump there: pressed again it jumps again)
pub fn ease(keys: u32, t: u32, side_view: bool) -> u32 {
    if t % 2 == 1 {
        return 0;
    }
    keys & if side_view { KEY_LEFT | KEY_RIGHT } else { KEY_UP | KEY_DOWN | KEY_LEFT | KEY_RIGHT }
}
/// botBrainWire.ts PHASES
pub const PHASES: [&str; 5] = ["warmup", "countdown", "playing", "overtime", "ended"];

/// a message for the brain: the roster (JSON) or a state
pub enum Out {
    Text(String),
    Bin(Vec<u8>),
}

#[derive(Default)]
pub struct Link {
    roster_key: String,
    /// the map the brain has (its id; empty: none yet)
    map_sent: String,
    /// the host's rules the brain was last sent with the settings (botBrainLink.ts rulesSent): a change after the map
    /// went sends the settings again with the roster
    rules_sent: String,
    last_feat: Vec<Option<(u32, u32)>>,
    /// each bot's keys, the state they answer, and its aim with them (abilities: the keys' tail, modeBrain.ts modeAims;
    /// 0 none)
    keys: HashMap<u8, (u32, u32, u32)>,
    sent: VecDeque<u32>,
    /// the newest state any keys came back from
    pub last_from: i64,
    /// the channel is open (the server's, net.rs; a recording's brain outages, compare.rs)
    pub ready: bool,
    /// the bots sent away (botBrain.ts: the brain down and the room unable to think for them), and whether the bots
    /// have played on the brain's keys yet (a room that never had its brain never sends them away)
    pub away: bool,
    pub ever_on: bool,
    /// ticks in a row with bots out and no fresh keys (a server room whose brain never answered: no_thinking)
    pub waited: u32,
    /// the last tick with no bot out while the bots weren't sent away (a server room, no_thinking: bots that come out
    /// after a while with none get the brain's window from then, not from its last keys)
    pub idle_at: u32,
    /// the brain's messages this tick, for the socket
    pub out: Vec<Out>,
    /// the mode's block last sent (modebrain.rs), sent again with the map
    pub mode_sent: String,
    /// itemBrain.ts: the item block last sent
    pub items_sent: String,
    /// propsBrain.ts: the crates' block last sent (kind 9, contraptions.rs ct_props_x)
    pub props_sent: String,
    /// bot ticks played on no fresh keys (the room would think for them)
    pub fallback: u64,
    pub stuck: u64,
    /// Eggball (eggBrain.ts): the holder bots' passes the brain answered with, not played yet (who, the unit way, the
    /// state's tick they came from; eggbrain.rs egg_brain_pass), and the newest state each bot's pass came from
    pub passes: Vec<(u8, (f64, f64), u32)>,
    pass_from: HashMap<u8, u32>,
    /// (modeBrain.ts kind 3, brainx.rs) what the mode's bots did besides keys: the state's tick and the JSON, not
    /// taken yet; and whether the bots play on the brain's keys now (BrainLink.onBrain)
    pub mode_outs: Vec<(u32, String)>,
    pub on_brain: bool,
    /// a server room's link (net.rs; module comment): late keys drive, the states in flight follow the round trip
    pub serve: bool,
    /// the room is side-view (gravity): `ease` leaves up and down out
    pub side_view: bool,
    /// the tick of the last `tick`, and the last answers' round trips (ticks)
    now: u32,
    rtts: VecDeque<u32>,
}

/// one ball as the state carries it
pub struct BallState {
    pub id: u8,
    /// a spare ball nobody drives (spares.rs)
    pub spare: bool,
    /// in the air (air.rs: its height over the ground above 0)
    pub air: bool,
    pub alive: bool,
    pub carrying: i32,
    pub x: f64,
    pub y: f64,
    pub vx: f64,
    pub vy: f64,
    pub keys: u32,
    pub portal_lock: i32,
    pub shield_until: u32,
    pub respawn_at: u32,
    pub pu: [u32; 27],
    /// Player.portalReady (a swap's landing)
    pub portal_ready: u32,
    /// Player.slingReady (Team sling, teammech.rs)
    pub sling_ready: u32,
    /// ticks still frozen solid (physics.ts powerOf frozen: a Freeze Bomb, Freeze tag; the record's flags byte 1 while
    /// over 0, and the count after the floor) and still stunned (powerOf stun: a Shock), every room; the action key
    /// held last tick (powerOf action, for a fresh press), the flags' 8: a mode's room only (modebrain.rs; false in a
    /// flag room, whose flags byte stays as before)
    pub frozen: u32,
    pub stun: u32,
    pub action: bool,
    /// the ball's floor (a multi-layer map's layer, layers.rs; 0 elsewhere, so a flag room's bytes stay as before)
    pub floor: u8,
}

impl Link {
    pub fn new() -> Link {
        Link { last_from: -1_000_000_000, ready: true, ..Default::default() }
    }
    /// a channel gone (or not open): what was sent is forgotten, the roster and map go again on the next open
    pub fn reset(&mut self) {
        self.roster_key.clear();
        self.map_sent.clear();
        self.rules_sent.clear();
        self.last_feat.clear();
        self.keys.clear();
        self.sent.clear();
        self.out.clear();
        self.passes.clear();
        self.pass_from.clear();
        self.mode_sent.clear();
        self.items_sent.clear();
        self.props_sent.clear();
        self.mode_outs.clear();
        self.on_brain = false;
        self.rtts.clear();
    }
    /// keys this many ticks old or newer are the brain's as they are (STALE; a server room's: KEEP)
    pub fn window(&self) -> u32 {
        if self.serve { KEEP } else { STALE }
    }
    /// the most states in flight: INFLIGHT; a server room's: its brain's quickest recent round trip plus 2, from
    /// INFLIGHT to INFLIGHT_MAX
    pub fn cap(&self) -> usize {
        match self.rtts.iter().min() {
            Some(&r) if self.serve => (r as usize + 2).clamp(INFLIGHT, INFLIGHT_MAX),
            _ => INFLIGHT,
        }
    }
    /// BrainLink.tick at the end of a room tick: the roster when it changed (the map and settings with it when the
    /// brain hasn't this map yet; the settings alone when the host's rules changed since they went),
    /// then the state, held at INFLIGHT unanswered states but for a probe every PROBE ticks; an Eggball room's state
    /// ends with the egg (eggBrain.ts encodeEgg: `egg`, eggbrain.rs egg_wire)
    #[allow(clippy::too_many_arguments)]
    pub fn tick(&mut self, t: u32, bots: usize, roster: &[(u8, u8, &str, Option<String>)], map: &serde_json::Value, settings: &serde_json::Value, phase: &str, phase_ends: u32, score: [u32; 2], balls: &[BallState], feat: &[(u32, u32)], egg: Option<Vec<u8>>) {
        self.now = t;
        if bots > 0 {
            // (the books: the bots' speed, alive on a team)
            let (mut sum, mut n) = (0.0, 0);
            for b in balls.iter().filter(|b| b.alive && !b.spare) {
                if roster.iter().any(|r| r.0 == b.id && r.1 != 0 && r.3.is_some()) {
                    sum += (b.vx * b.vx + b.vy * b.vy).sqrt();
                    n += 1;
                }
            }
            if n > 0 && sum.is_finite() {
                BOOKS.speed_milli.fetch_add((sum * 1000.0) as u64, Relaxed);
                BOOKS.speed_n.fetch_add(n, Relaxed);
            }
        }
        // (the roster as its JSON text, written straight out: the same bytes as the list of {id, team, name, bot} values
        // turned to text, which this was until the values were made every tick only to be compared; made now only
        // when the text changed)
        let mut key = roster_text(roster);
        key.push_str(map["id"].as_str().unwrap_or(""));
        // (the host's rules: sent again with the settings when they change after the map went)
        let rules = if settings["rules"].is_null() { "{}".to_string() } else { crate::session::json_text(&settings["rules"]) };
        let id = map["id"].as_str().unwrap_or("");
        let new_rules = self.map_sent == id && rules != self.rules_sent;
        if key != self.roster_key || new_rules {
            let list: Vec<serde_json::Value> = roster.iter().map(|(id, team, name, bot)| serde_json::json!({ "id": id, "team": team, "name": name, "bot": bot })).collect();
            let mut msg = serde_json::json!({ "t": "roster", "balls": list });
            if self.map_sent != id {
                msg["map"] = map.clone();
                msg["settings"] = settings.clone();
                self.map_sent = id.to_string();
                self.last_feat.clear();
                self.mode_sent.clear();
                self.items_sent.clear();
                self.props_sent.clear();
            } else if new_rules {
                msg["settings"] = settings.clone();
            }
            if msg.get("settings").is_some() {
                self.rules_sent = rules;
            }
            self.out.push(Out::Text(msg.to_string()));
            self.roster_key = key;
        }
        if bots == 0 {
            return;
        }
        if self.sent.len() >= self.cap() {
            if t - self.sent[0] > HOLD {
                // (stuck: the TypeScript room closes the channel and opens it again later)
                self.stuck += 1;
                BOOKS.stuck.fetch_add(1, Relaxed);
                self.sent.clear();
                self.keys.clear();
                return;
            }
            if t - self.sent[self.sent.len() - 1] < PROBE {
                return;
            }
        }
        let mut buf = encode_state(t, phase, phase_ends, score, balls, feat, &mut self.last_feat);
        if let Some(e) = egg {
            buf.extend_from_slice(&e);
        }
        self.out.push(Out::Bin(buf));
        self.sent.push_back(t);
        BOOKS.states.fetch_add(1, Relaxed);
    }
    /// modeBrain.ts: the mode's block (u8 2, u32 length, the JSON) on the end of the state queued this tick, when it
    /// changed since the last one sent; no state this tick (held): it waits for the next
    pub fn mode_block(&mut self, json: String) {
        if json == self.mode_sent {
            return;
        }
        let Some(Out::Bin(b)) = self.out.last_mut() else { return };
        b.push(2);
        b.extend_from_slice(&(json.len() as u32).to_le_bytes());
        b.extend_from_slice(json.as_bytes());
        self.mode_sent = json;
    }
    /// itemBrain.ts: the item block (u8 5, u32 length, the JSON) on the end of the state queued this tick, when it changed
    /// since the last one sent; no state this tick (held): it waits for the next
    pub fn items_block(&mut self, json: String) {
        if json == self.items_sent {
            return;
        }
        let Some(Out::Bin(b)) = self.out.last_mut() else { return };
        b.push(5);
        b.extend_from_slice(&(json.len() as u32).to_le_bytes());
        b.extend_from_slice(json.as_bytes());
        self.items_sent = json;
    }
    /// botBrainWire.ts lockBlock: a private neutral flag game's lock after a cap (Room.flagLock), u8 6 and u16 ticks
    /// until it can be grabbed again, on the end of the state queued this tick while it lasts; last of the blocks (a
    /// brain from before it stops reading at it)
    pub fn lock_block(&mut self, t: u32, flag_lock: u32) {
        if flag_lock > t {
            let mut b = vec![6u8];
            b.extend_from_slice(&((flag_lock - t).min(65535) as u16).to_le_bytes());
            self.append_block(&b);
        }
    }
    /// propsBrain.ts: the crates where the room has them (u8 9, u32 length, the JSON: contraptions.rs ct_props_x) on the
    /// end of the state queued this tick, when it changed since the last one sent; the very last block (after a gravity
    /// map's egg: a brain from before it stops reading at it); no state this tick (held): it waits for the next
    pub fn props_block(&mut self, json: String) {
        if json == self.props_sent {
            return;
        }
        let Some(Out::Bin(b)) = self.out.last_mut() else { return };
        b.push(9);
        b.extend_from_slice(&(json.len() as u32).to_le_bytes());
        b.extend_from_slice(json.as_bytes());
        self.props_sent = json;
    }
    /// a block on the end of the state queued this tick (gravbrain.rs); no state this tick (held): nothing
    pub fn append_block(&mut self, block: &[u8]) {
        if let Some(Out::Bin(b)) = self.out.last_mut() {
            b.extend_from_slice(block);
        }
    }
    /// the ladder's scenes only (tb-rooms ladder-scene, JUKE): drive bot `id` with keys `k` from tick `t`, a scripted ball
    pub fn force_keys(&mut self, id: u8, k: u32, t: u32) {
        self.keys.insert(id, (k, t, 0));
    }
    /// BrainLink.keysFor: the brain's keys for this bot now, or None (the TypeScript room would think for it)
    pub fn keys_for(&mut self, id: u8, t: u32, joined: u32) -> Option<u32> {
        // (keys from before this ball joined were another ball's of the same id: none yet. The TypeScript link takes
        // them, stale, and thinks for the bot itself:)
        let e = self.keys.get(&id).copied().filter(|e| e.1 >= joined);
        if e.is_none() && t.saturating_sub(joined) < NEW_BOT {
            return Some(0);
        }
        let win = self.window();
        match e {
            Some((k, from, _)) if t - from <= win => {
                self.ever_on = true;
                self.on_brain = true;
                (if t - from <= STALE { &BOOKS.fresh } else { &BOOKS.late }).fetch_add(1, Relaxed);
                Some(k)
            }
            _ => {
                // (BrainLink.note(false): the brain had been playing, and its keys are stale for all)
                if self.on_brain && t as i64 - self.last_from > win as i64 {
                    self.on_brain = false;
                }
                // (a server room: keys to EASE ticks old, eased)
                if let Some((k, _, _)) = e.filter(|e| self.serve && t - e.1 <= EASE) {
                    BOOKS.eased.fetch_add(1, Relaxed);
                    return Some(ease(k, t, self.side_view));
                }
                self.fallback += 1;
                BOOKS.held.fetch_add(1, Relaxed);
                None
            }
        }
    }
    /// keys_for without its counts: the brain's own keys for this bot at tick `t` while fresh (not eased, not held);
    /// keys ahead reads them (keysahead.rs)
    pub fn peek_keys(&self, id: u8, t: u32, joined: u32) -> Option<u32> {
        let e = self.keys.get(&id).copied().filter(|e| e.1 >= joined)?;
        (t.saturating_sub(e.1) <= self.window()).then_some(e.0)
    }
    /// BrainLink.keysFor's aim (abilities): the aim that came with the keys keys_for gives now (Player.aim for the tick),
    /// None where it gives none of the brain's (a new bot's still keys, or the room thinks)
    pub fn aim_for(&self, id: u8, t: u32, joined: u32) -> Option<u32> {
        let win = self.window();
        self.keys.get(&id).copied().filter(|e| e.1 >= joined && t - e.1 <= win).map(|e| e.2)
    }
    /// BrainLink.heard: a keys message
    pub fn heard(&mut self, d: &[u8]) {
        if d.len() < 6 || d[0] != 2 {
            return;
        }
        let tick = u32::from_le_bytes(d[1..5].try_into().unwrap());
        let n = d[5] as usize;
        if tick as i64 > self.last_from {
            self.last_from = tick as i64;
        }
        // (the books, and a server room's round trips for `cap`: its keys drive from the tick after the last state)
        BOOKS.heard.fetch_add(1, Relaxed);
        if self.sent.front().map_or(false, |&s| s <= tick) {
            let rtt = (self.now + 1).saturating_sub(tick);
            BOOKS.rtt[(rtt as usize).min(63)].fetch_add(1, Relaxed);
            if self.serve {
                self.rtts.push_back(rtt);
                if self.rtts.len() > RTTS {
                    self.rtts.pop_front();
                }
            }
        }
        while self.sent.front().map_or(false, |&s| s <= tick) {
            self.sent.pop_front();
        }
        let mut o = 6;
        let mut got = vec![];
        for _ in 0..n {
            if o + 3 > d.len() {
                break;
            }
            got.push((d[o], u16::from_le_bytes([d[o + 1], d[o + 2]]) as u32));
            o += 3;
        }
        // (the keys' tail, botBrainWire.ts decodeKeys: after the passes, u8 3, u32 length, the JSON; abilities: its
        // "aim" [[id, aim code], ...], modeBrain.ts modeAims)
        let aims = keys_tail(d, o).map(|j| tail_aims(&j)).unwrap_or_default();
        for (id, k) in got {
            let ok = self.keys.get(&id).map_or(true, |e| e.1 <= tick);
            if ok {
                self.keys.insert(id, (k, tick, aims.iter().find(|a| a.0 == id).map_or(0, |a| a.1)));
            }
        }
        // (Eggball, eggBrain.ts decodePasses: u8 m, then per pass u8 id, f64 dx, f64 dy; a pass from a state no newer
        // than one already heard for that bot is the same answer again)
        if o >= d.len() {
            return;
        }
        let m = d[o] as usize;
        o += 1;
        for _ in 0..m {
            if o + 17 > d.len() {
                break;
            }
            let id = d[o];
            let dx = f64::from_le_bytes(d[o + 1..o + 9].try_into().unwrap());
            let dy = f64::from_le_bytes(d[o + 9..o + 17].try_into().unwrap());
            o += 17;
            if self.pass_from.get(&id).map_or(false, |&f| f >= tick) || !dx.is_finite() || !dy.is_finite() {
                continue;
            }
            self.pass_from.insert(id, tick);
            self.passes.retain(|p| p.0 != id);
            self.passes.push((id, (dx, dy), tick));
        }
        // (modeBrain.ts kind 3 after the passes: u8 3, u32 length, the JSON; the room's mode takes it, brainx.rs)
        if o + 5 <= d.len() && d[o] == 3 {
            let n = u32::from_le_bytes(d[o + 1..o + 5].try_into().unwrap()) as usize;
            if let Some(b) = d.get(o + 5..o + 5 + n) {
                if let Ok(s) = std::str::from_utf8(b) {
                    self.mode_outs.push((tick, s.to_string()));
                    if self.mode_outs.len() > 8 {
                        self.mode_outs.remove(0);
                    }
                }
            }
        }
    }
}

/// decodeKeys's tail: the JSON of the kind 3 block after the passes (their count u8, 17 bytes each), if there is one
pub fn keys_tail(d: &[u8], o: usize) -> Option<String> {
    let m = *d.get(o)? as usize;
    let at = o + 1 + m * 17;
    if at + 5 > d.len() || d[at] != 3 {
        return None;
    }
    let n = u32::from_le_bytes(d[at + 1..at + 5].try_into().ok()?) as usize;
    let j = d.get(at + 5..at + 5 + n)?;
    String::from_utf8(j.to_vec()).ok()
}
/// modeBrain.ts modeAims: the tail's "aim" rows (two whole numbers each; anything else left out), in order
pub fn tail_aims(json: &str) -> Vec<(u8, u32)> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(json) else { return vec![] };
    let Some(a) = v["aim"].as_array() else { return vec![] };
    let int = |x: &serde_json::Value| x.as_f64().filter(|f| f.fract() == 0.0);
    // (a Map from the rows: the last row of an id wins)
    let mut out: Vec<(u8, u32)> = vec![];
    for r in a {
        let Some(r) = r.as_array().filter(|r| r.len() == 2) else { continue };
        let (Some(id), Some(aim)) = (int(&r[0]), int(&r[1])) else { continue };
        if !(0.0..256.0).contains(&id) || !(0.0..=4096.0).contains(&aim) {
            continue;
        }
        out.retain(|x| x.0 != id as u8);
        out.push((id as u8, aim as u32));
    }
    out
}

/// eggBrain.ts EGG_BYTES: the egg on the end of a state
pub const EGG_BYTES: usize = 30;

/// botBrainWire.ts encodeState
pub fn encode_state(t: u32, phase: &str, phase_ends: u32, score: [u32; 2], balls: &[BallState], feat: &[(u32, u32)], last: &mut Vec<Option<(u32, u32)>>) -> Vec<u8> {
    let rel = |at: u32| if at > t { (at - t).min(65535) as u16 } else { 0 };
    let mut b = vec![1u8];
    b.extend_from_slice(&t.to_le_bytes());
    b.push(PHASES.iter().position(|p| *p == phase).unwrap_or(0) as u8);
    b.extend_from_slice(&((phase_ends as i64 - t as i64) as i32).to_le_bytes());
    b.extend_from_slice(&(score[0] as i16).to_le_bytes());
    b.extend_from_slice(&(score[1] as i16).to_le_bytes());
    b.push(balls.len() as u8);
    for s in balls {
        b.push(s.id);
        b.push(if s.alive { 1 } else { 0 } | if s.spare { 2 } else { 0 } | if s.air { 4 } else { 0 } | if s.action { 8 } else { 0 });
        b.extend_from_slice(&(s.carrying as i16).to_le_bytes());
        for v in [s.x, s.y, s.vx, s.vy] {
            b.extend_from_slice(&(v as f32).to_le_bytes());
        }
        b.extend_from_slice(&(s.keys as u16).to_le_bytes());
        b.extend_from_slice(&(s.portal_lock as i16).to_le_bytes());
        b.extend_from_slice(&rel(s.shield_until).to_le_bytes());
        // (portalReady, set by a swap's landing; slingReady: Team sling, teammech.rs)
        b.extend_from_slice(&rel(s.portal_ready).to_le_bytes());
        b.extend_from_slice(&rel(s.sling_ready).to_le_bytes());
        b.extend_from_slice(&rel(s.respawn_at).to_le_bytes());
        let mut mask = 0u32;
        let mut left = vec![];
        for (i, &e) in s.pu.iter().enumerate() {
            let r = rel(e);
            if r != 0 {
                mask |= 1 << i;
                left.push(r);
            }
        }
        b.extend_from_slice(&mask.to_le_bytes());
        // (the record is 42 bytes: the ball's flags byte (1: frozen), its floor, then the ticks still frozen and still
        // stunned)
        b.push(if s.frozen > 0 { 1 } else { 0 });
        b.push(s.floor);
        b.extend_from_slice(&(s.frozen.min(65535) as u16).to_le_bytes());
        b.extend_from_slice(&(s.stun.min(65535) as u16).to_le_bytes());
        for r in left {
            b.extend_from_slice(&r.to_le_bytes());
        }
    }
    if last.len() < feat.len() {
        last.resize(feat.len(), None);
    }
    let mut changed = vec![];
    for (i, &f) in feat.iter().enumerate() {
        if last[i] != Some(f) {
            changed.push(i);
            last[i] = Some(f);
        }
    }
    b.extend_from_slice(&(changed.len() as u16).to_le_bytes());
    for i in changed {
        b.extend_from_slice(&(i as u16).to_le_bytes());
        b.push(feat[i].0 as i8 as u8);
        b.extend_from_slice(&((feat[i].1 as i64 - t as i64) as i32).to_le_bytes());
    }
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    /// botBrainWire.ts encodeKeys with a tail (no passes: their count 0, then u8 3, u32 length, the JSON): each bot's
    /// aim with its keys, 0 for a bot the tail doesn't list, the last row of an id winning, bad rows left out
    #[test]
    fn keys_with_aims() {
        let mut d = vec![2u8];
        d.extend_from_slice(&700u32.to_le_bytes());
        d.push(2);
        d.push(5);
        d.extend_from_slice(&(32u16 | 2048).to_le_bytes());
        d.push(6);
        d.extend_from_slice(&64u16.to_le_bytes());
        let j = br#"{"t":[[5,1,0]],"aim":[[5,7],[9,"x"],[5,1025],[7,4097]]}"#;
        d.push(0);
        d.push(3);
        d.extend_from_slice(&(j.len() as u32).to_le_bytes());
        d.extend_from_slice(j);
        let mut l = Link::new();
        l.heard(&d);
        assert_eq!(l.keys_for(5, 701, 0), Some(32 | 2048));
        assert_eq!(l.aim_for(5, 701, 0), Some(1025));
        assert_eq!(l.aim_for(6, 701, 0), Some(0));
        assert_eq!(l.aim_for(6, 701, 702), None);
        assert_eq!(keys_tail(&d[..d.len() - 1], 12), None);
        assert_eq!(tail_aims("{}"), vec![]);
    }
    /// a brain `d` ticks away (its keys for a state first drive `d` ticks after it) answering each state at once: the
    /// bot's ticks on fresh or late keys, eased and held, over 600 ticks after the first 60
    fn round_trip(d: u32, serve: bool) -> ([u32; 4], usize) {
        let mut l = Link::new();
        l.serve = serve;
        let roster = [(1u8, 1u8, "b", Some("x".to_string()))];
        let (map, set) = (serde_json::json!({ "id": "m" }), serde_json::json!({}));
        let mut due: Vec<(u32, u32)> = vec![];
        let mut n = [0u32; 4];
        let mut cap = 0;
        for t in 1..=660u32 {
            for &(at, from) in due.iter().filter(|x| x.0 == t) {
                let mut m = vec![2u8];
                m.extend_from_slice(&from.to_le_bytes());
                m.push(1);
                m.push(1);
                m.extend_from_slice(&1u16.to_le_bytes());
                let _ = at;
                l.heard(&m);
            }
            due.retain(|x| x.0 > t);
            let k = l.keys_for(1, t, 0);
            if t > 60 {
                let age = l.keys.get(&1).map_or(99, |e| t - e.1);
                n[match k { None => 3, Some(_) if age <= STALE => 0, Some(_) if age <= l.window() => 1, Some(_) => 2 }] += 1;
            }
            l.out.clear();
            l.tick(t, 1, &roster, &map, &set, "playing", 9999, [0, 0], &[], &[], None);
            if l.out.iter().any(|o| matches!(o, Out::Bin(_))) {
                due.push((t + d, t));
            }
            cap = cap.max(l.cap());
        }
        (n, cap)
    }
    /// a server room's bots on late keys (module comment): a brain 1 to 3 ticks away is fresh either way; at 4 the
    /// TypeScript rules (a recording's room) hold the bot still half the time and from 5 always, where a server room's
    /// link sends a state every tick and drives on the keys
    #[test]
    fn late_keys_follow_the_round_trip() {
        for d in 1..=3 {
            assert_eq!(round_trip(d, false).0[0], 600, "{d}");
            assert_eq!(round_trip(d, true).0[0], 600, "{d}");
        }
        for d in [4, 5, 7, 8, 12, 16, 30] {
            let (old, oc) = round_trip(d, false);
            let (new, nc) = round_trip(d, true);
            eprintln!("round trip {d} ticks: TypeScript rules fresh/late/eased/held {old:?} cap {oc}; server room {new:?} cap {nc}");
            assert_eq!(oc, INFLIGHT);
            if d <= KEEP {
                assert_eq!(new[3], 0, "{d}");
            }
        }
        assert!(round_trip(4, false).0[3] >= 290);
        assert_eq!(round_trip(5, false).0[3], 600);
        assert_eq!(round_trip(5, true).0, [0, 600, 0, 0]);
        assert_eq!(round_trip(5, true).1, 7);
    }
    /// botBrainWire.ts encodeState: a ball's frozen flag and its frozen and stunned ticks (any room); lockBlock: the
    /// neutral flag's lock on the end while it lasts, nothing after
    #[test]
    fn frozen_stun_and_lock() {
        let ball = BallState { id: 3, spare: false, air: false, alive: true, carrying: -1, x: 0.0, y: 0.0, vx: 0.0, vy: 0.0, keys: 0, portal_lock: -1, shield_until: 0, respawn_at: 0, pu: [0; 27], portal_ready: 0, sling_ready: 0, frozen: 90, stun: 70000, action: false, floor: 0 };
        let b = encode_state(100, "playing", 0, [0, 0], &[ball], &[], &mut vec![]);
        let r = 15;
        assert_eq!(b[r + 1], 1);
        assert_eq!((b[r + 36], u16::from_le_bytes([b[r + 38], b[r + 39]]), u16::from_le_bytes([b[r + 40], b[r + 41]])), (1, 90, 65535));
        let mut l = Link::new();
        l.out.push(Out::Bin(vec![1]));
        l.lock_block(100, 100);
        l.lock_block(100, 400);
        let Some(Out::Bin(o)) = l.out.last() else { panic!() };
        assert_eq!(o, &vec![1, 6, 44, 1]);
    }
    /// propsBrain.ts: the crates' block (u8 9, u32 length, the JSON) on the end of the state queued this tick when it
    /// changed; the same again: nothing; after a reset (or the map sent again): again; no state queued: nothing
    #[test]
    fn crates_block() {
        let j = r#"{"c":[[0,1.5,2,0,0,0,0]],"g":[],"t":[]}"#.to_string();
        let mut l = Link::new();
        l.out.push(Out::Text("roster".into()));
        l.props_block(j.clone());
        assert!(l.props_sent.is_empty());
        l.out = vec![Out::Bin(vec![1, 6, 44, 1])];
        l.props_block(j.clone());
        let Some(Out::Bin(o)) = l.out.last() else { panic!() };
        assert_eq!(&o[..5], &[1, 6, 44, 1, 9]);
        assert_eq!(u32::from_le_bytes(o[5..9].try_into().unwrap()) as usize, j.len());
        assert_eq!(&o[9..], j.as_bytes());
        l.out = vec![Out::Bin(vec![1])];
        l.props_block(j.clone());
        let Some(Out::Bin(o)) = l.out.last() else { panic!() };
        assert_eq!(o.len(), 1);
        l.reset();
        l.out = vec![Out::Bin(vec![1])];
        l.props_block(j.clone());
        let Some(Out::Bin(o)) = l.out.last() else { panic!() };
        assert_eq!(o.len(), 1 + 5 + j.len());
    }
    /// eased keys: the direction on every other tick, nothing else; on a side-view map left and right only
    #[test]
    fn eased_keys() {
        assert_eq!(ease(1 | 4 | 16 | 32 | 256, 10, false), 1 | 4);
        assert_eq!(ease(1 | 4 | 16, 11, false), 0);
        assert_eq!(ease(1 | 2 | 8 | 128, 10, true), 8);
    }
    /// eggBrain.ts encodePasses on the end of a keys message: read once, the same answer heard again not played twice
    #[test]
    fn keys_with_a_pass() {
        let mut d = vec![2u8];
        d.extend_from_slice(&700u32.to_le_bytes());
        d.push(1);
        d.push(5);
        d.extend_from_slice(&9u16.to_le_bytes());
        d.push(1);
        d.push(5);
        d.extend_from_slice(&0.6f64.to_le_bytes());
        d.extend_from_slice(&(-0.8f64).to_le_bytes());
        let mut l = Link::new();
        l.heard(&d);
        assert_eq!(l.keys_for(5, 701, 0), Some(9));
        assert_eq!(l.passes, vec![(5, (0.6, -0.8), 700)]);
        l.passes.clear();
        l.heard(&d);
        assert!(l.passes.is_empty());
        // (a keys message without the tail: no pass)
        let mut l = Link::new();
        l.heard(&d[..9]);
        assert!(l.passes.is_empty());
    }

    /// roster_text writes exactly what the roster's values turned to text wrote (the key the link compares each tick)
    #[test]
    fn roster_text_is_the_values_text() {
        let rosters: Vec<Vec<(u8, u8, &str, Option<String>)>> = vec![
            vec![],
            vec![(1, 1, "You", None)],
            vec![(3, 2, "Ball \"q\" \\ é 🙂 \u{1}\n\t", Some("expert".into())), (255, 0, "", Some("ro\"ok".into())), (7, 4, "</script>", None)],
        ];
        for r in rosters {
            let list: Vec<serde_json::Value> = r.iter().map(|(id, team, name, bot)| serde_json::json!({ "id": id, "team": team, "name": name, "bot": bot })).collect();
            assert_eq!(super::roster_text(&r), serde_json::Value::Array(list).to_string());
        }
    }
}
