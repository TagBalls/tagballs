//! A room's people as the room sees them, with no socket: what net.rs (a Dedicated room's sockets) and room-wasm (a
//! room in the player's own browser) share, so both speak the game's wire from one copy.
//! - `Seat`: a person's ball and its input queue (Room.queueInput, redundant inputs, the kick tap), played into the room
//!   at the start of each step (`play_inputs`).
//! - `View`: what a page asked of its snapshots (its wire hello: wire 1, 2 or 4, the props as float32, wire 4's age flag
//!   and wire 5, the scoreboard as changes, acked deltas, a snapshot rate).
//! - `on_text` / `on_binary`: a page's message (a text or binary frame's payload): inputs, acks, the wire hello, ping,
//!   and the rest to the room (msgs.rs). Socket matters (the frame's bytes, the message budget, close and ping
//!   frames) stay in net.rs.
//! - `TickOut`: one tick's messages after the step (what was said, the state when it changed, the events, the end and the
//!   play of the game, the scoreboard once a second, the players list when it changed) and the snapshot, each viewer's
//!   share of them (`texts`, `frame`): events it isn't sent left out, balls it can't see left out, its wire's coding.
//! - `init_msg`, `room_info`, `map_inits`: the init a joining page gets and again at a map change, Room.info.
use crate::room::Room;
use crate::wire;
use serde_json::Value;
use crate::ticknum::{Num, Rate, Tick};
use std::collections::HashMap;
use std::rc::Rc;

/// A person's seat: the ball it drives and its input queue
pub struct Seat {
    /// the ball this seat drives (its id) and when that player joined (an id is used again after a player goes)
    pub pid: u8,
    pub joined: u32,
    /// its socket (net.rs: the connection's index; room-wasm: the page's connection id)
    pub conn: Option<usize>,
    pub queue: Vec<(Num, u32)>,
    pub next_seq: Num,
    pub last_heard: Num,
    pub ack: Num,
    pub late: bool,
    pub starved: bool,
    pub keys: u32,
    /// the seq of the input in effect (Room's Player ranSeq, for redundant inputs: lossy.rs)
    pub ran_seq: Num,
    /// a fresh press of Space played since the last step, from that tick (Player.kickTap: Rally's kick, rally.rs)
    pub kick_tap: Option<u32>,
    /// (catch-up after a stall, play_inputs) the ticks this seat sat out past the last input it heard (the reach of 30);
    /// how far ahead of next_seq the page's inputs came when they last came in time; last_heard at the last step
    pub sat_out: Num,
    /// (a tick room, play_number) the seat passed its phase gate: its first number, or its first after sitting out,
    /// played at its own sub-step; after that a minimum-ping hold may shift numbers off their sub-step on purpose
    pub phased: bool,
    pub lead: Num,
    pub heard_was: Num,
    /// (catch-up) steps left to take a backlog that comes in more than one burst
    pub catch_for: Num,
    /// (catch-up) the numbers of the last TALK_MIN newer inputs heard (a ring; `talk_at` the oldest): a page that
    /// heartbeats (client.ts frame: an input at least every 15 ticks) has them HEARTBEAT apart (talking());
    /// whether it did when the seat began to sit out
    pub talk_seen: [Num; TALK_MIN],
    pub talk_at: usize,
    pub talked: bool,
    /// no network between the page and this seat: the page's own seat in a page-hosted game (room-wasm, room_connect
    /// without an `ip`): its silences are the page's, never a link's, so only a backlog that came in starts a catch-up
    pub local: bool,
    /// (adapt-02) a seat whose page moved onto WebTransport mid-game (net.rs, by a move key): the newest input number
    /// its old socket heard. That socket was a WebSocket, in order, so every input at or under it was heard: one sent
    /// again on the session is a copy and is dropped, whatever order the session's packets come in. 0: never moved
    pub moved_floor: Num,
    /// a seat whose page moved back from a WebTransport session to a WebSocket: the newest input
    /// number the session heard. Datagrams come in any order or not at all, so an input at or under it sent again on
    /// the WebSocket may be a copy or may be new to the room: each goes through the bundle's dedupe (accept_inputs:
    /// once each, a lost one put in its place), never the in-order path (which would take a copy for the newest and
    /// drop what is queued behind it). 0: never moved back
    pub moved_span: Num,
    /// the seat's moves by hand: ticket.rs MoveLimit
    pub mv_limit: crate::ticket::MoveLimit,
    /// a move on its way: the new connection that proved its key and has not yet said it took a
    /// snapshot (`{t:'sw'}`, net.rs). It is sent the snapshots too; `conn` stays the seat's connection, its inputs the
    /// only ones played, until then
    pub moving: Option<usize>,
    pub tt_press: u32,
    pub tt_shown: u32,
    pub rate: Rate,
}
impl Seat {
    /// a fresh seat: nothing heard yet
    pub fn new(pid: u8, joined: u32, conn: Option<usize>) -> Seat {
        Seat { pid, joined, conn, queue: vec![], next_seq: Num::ZERO, last_heard: Num::ZERO, ack: Num::ZERO, late: false, starved: false, keys: 0, ran_seq: Num::ZERO, kick_tap: None, sat_out: Num::ZERO, phased: false, lead: Num::ZERO, heard_was: Num::ZERO, catch_for: Num::ZERO, talk_seen: [Num::ZERO; TALK_MIN], talk_at: 0, talked: false, local: false, moved_floor: Num::ZERO, moved_span: Num::ZERO, mv_limit: Default::default(), moving: None, tt_press: 0, tt_shown: 0, rate: Rate::ONE }
    }
}

/// protocol.ts decodeInput (classic and short inputs)
pub fn decode_input(u: &[u8], heard: Num) -> Option<(Num, u32)> {
    // (wire decode: a short input's low 16 bits widened next to the newest number heard)
    let r = heard.wire();
    let n = u.len();
    if (4..=7).contains(&n) && (u[0] & 0xfc) == 0x10 {
        let t = u[0];
        // (its length as its type byte says, else nothing: protocol.ts; a short one of the wrong length read past its
        // end here before)
        if n != 4 + (t & 1) as usize + (t & 2) as usize {
            return None;
        }
        let hi = if t & 1 != 0 { u[4] as u32 } else { 0 };
        let low = u[1] as i32 | (u[2] as i32) << 8;
        let d = ((low - r as i32) << 16) >> 16;
        let s = r as i32 + d;
        let aim = if t & 2 != 0 { u[4 + (t & 1) as usize] as u32 | (u[5 + (t & 1) as usize] as u32) << 8 } else { 0 };
        return Some((Num::from_wire(if s >= 0 { s as u32 } else { low as u32 }), with_aim((u[3] as u32 | hi << 8) & INPUT_KEYS, aim)));
    }
    if !(6..=9).contains(&n) || u[0] != 1 {
        return None;
    }
    let aim = if n >= 8 { u[6] as u32 | (u[7] as u32) << 8 } else { 0 };
    let hi = if n == 7 { u[6] as u32 } else if n == 9 { u[8] as u32 } else { 0 };
    Some((Num::from_wire(u32::from_le_bytes([u[1], u[2], u[3], u[4]])), with_aim((u[5] as u32 | hi << 8) & INPUT_KEYS, aim)))
}
/// an input's keys with its aim above them (protocol.ts decodeInput's aim: abilities; past a full turn, none): the
/// queue and a seat carry both as one number, so a change of either is a change, as room.ts compares keys and aim
pub fn with_aim(keys: u32, aim: u32) -> u32 {
    keys | if aim <= 4096 { aim << 16 } else { 0 }
}
/// the key bits this room reads from an input (classic, short or in a bundle)
/// protocol.ts INPUT_KEYS (Ability 3, KEY_AB3 2048, included)
pub const INPUT_KEYS: u32 = 0xfff;
/// a seat's input queue, as lossy.rs reads and writes it
fn seat_in(s: &mut Seat) -> crate::lossy::SeatIn<'_> {
    crate::lossy::SeatIn { queue: &mut s.queue, next_seq: &mut s.next_seq, last_heard: &mut s.last_heard, keys: &mut s.keys, late: &mut s.late, ran_seq: &mut s.ran_seq, rate: s.rate }
}
/// Room.queueInput (lossy.rs); a late Space press played at once is a kick tap from this tick (rally.rs)
pub fn queue_input(s: &mut Seat, seq: Num, keys: u32, tick: u32) {
    // (adapt-02: a copy of what the seat's old socket heard before its move, moved_floor)
    if seq <= s.moved_floor {
        return;
    }
    if seq <= s.moved_span {
        return accept_inputs(s, &[(seq, keys)], tick);
    }
    let (k0, h0) = (s.keys, s.last_heard);
    crate::lossy::queue_input(&mut seat_in(s), seq, keys);
    late_tap(s, k0, tick);
    talk_note(s, h0);
}
/// acceptInputs (lossy.rs), an entry at a time so each late Space press is seen as inputDedupe.ts sees it
pub fn accept_inputs(s: &mut Seat, list: &[(Num, u32)], tick: u32) {
    for e in list {
        if e.0 <= s.moved_floor {
            continue;
        }
        let (k0, h0) = (s.keys, s.last_heard);
        crate::lossy::accept_inputs(&mut seat_in(s), std::slice::from_ref(e));
        late_tap(s, k0, tick);
        talk_note(s, h0);
    }
}
/// (catch-up) a newer input heard goes in the ring of the last TALK_MIN
fn talk_note(s: &mut Seat, h0: Num) {
    let n = s.rate.n().max(1);
    if s.last_heard > h0 && !h0.is_zero() && s.last_heard.wire() / n > h0.wire() / n {
        s.talk_seen[s.talk_at] = s.last_heard;
        s.talk_at = (s.talk_at + 1) % TALK_MIN;
    }
}
/// (catch-up) the page heartbeats: between its last TALK_MIN newer inputs, every gap in numbers is at most HEARTBEAT
/// but one, which is at most LOSS_GAP (one run of lost packets)
pub fn talking(s: &Seat) -> bool {
    if s.talk_seen[s.talk_at].is_zero() {
        return false;
    }
    let mut long = 0;
    for k in 1..TALK_MIN {
        let (a, b) = (s.talk_seen[(s.talk_at + k - 1) % TALK_MIN], s.talk_seen[(s.talk_at + k) % TALK_MIN]);
        let gap = b.wrapping_sub(a);
        if gap > s.rate.nums(LOSS_GAP) {
            return false;
        }
        long += (gap > s.rate.nums(HEARTBEAT)) as u32;
    }
    long <= 1
}
fn late_tap(s: &mut Seat, k0: u32, tick: u32) {
    if s.keys & 16 != 0 && k0 & 16 == 0 {
        s.kick_tap = Some(tick);
    }
}

/// how far past the last input it heard a seat's ticks run on its last keys; then it sits out until the next input
/// (Room.inputTick)
pub const REACH: Tick = Tick::from_wire(30);

pub const CATCH_SPARE: Tick = Tick::from_wire(2);
/// (catch-up) a page that heartbeats: between its last TALK_MIN newer inputs heard, each gap in numbers at most
/// HEARTBEAT (client.ts frame sends a heartbeat when 15 ticks went by with no input sent; numbers, so no link jitter in
/// it), except one gap of at most LOSS_GAP. As a streak, any loss of more than HEARTBEAT ticks (8 lost
/// WebTransport bundles, 270 ms) broke the evidence, and a long outage soon after was then not caught
///. One run of loss is now allowed among the last 8; a
/// page that sends key changes only (the page-room tests: a change every 37 or 41 ticks, else every 60) has every gap
/// over HEARTBEAT and never counts.
pub const HEARTBEAT: Tick = Tick::from_wire(15);
pub const TALK_MIN: usize = 8;
/// (catch-up) the longest gap in numbers taken as one run of lost packets inside a heartbeat: 1 s
pub const LOSS_GAP: Tick = Tick::from_wire(60);
/// Only a stall is caught up, never a page that sent nothing. A seat sits out after any REACH steps with
/// no newer input, also when its page had nothing to send: a page or a test that sends key changes only (the page-room
/// tests: a change every 37 or 41 ticks, else every 60) sits out at each long idle and its next input comes alone, at
/// the page's numbering; skipping then plays that input early, a change of play (rs-room-tutorial-test,
/// rs-room-sandbox-test: snapshots from tick 38 to 42). So at the first input back the seat catches up only on
/// evidence the link held inputs back:
/// - a backlog came in: a queued input older than the newest by more than the page's lead and CATCH_SPARE (the page
///   numbered and sent it inside the silence: a TCP stall hands its held inputs over in order, a WebTransport bundle
///   carries the last key changes); or
/// - the page heartbeats (`talked`: its last TALK_MIN inputs HEARTBEAT apart but one gap, when the seat
///   began to sit out) and went silent past REACH: a page that is open always sends, so the silence was the link's
///   (inputs lost with it). Never for a `local` seat, whose page and room share no link.
/// Without either the seat goes on exactly as before the catch-up existed (sat_out forgotten, nothing skipped).
pub fn catch_up(s: &mut Seat, kick_at: u32) {
    let heard = s.last_heard != s.heard_was;
    s.heard_was = s.last_heard;
    if s.sat_out.is_zero() {
        if heard && s.last_heard >= s.next_seq {
            s.lead = s.last_heard - s.next_seq;
        }
        return;
    }
    // (the backlog may come in more than one burst: REACH ticks from the first step back to take it all)
    if s.catch_for.is_zero() {
        let backlog = s.queue.iter().any(|q| q.0 + s.lead + s.rate.nums(CATCH_SPARE) < s.last_heard);
        if !backlog && (s.local || !s.talked) {
            s.sat_out = Num::ZERO;
            return;
        }
        // (a stall: the long gap in numbers was the link's, the page still talks)
        s.talk_seen = [s.last_heard; TALK_MIN];
        s.catch_for = s.rate.nums(REACH);
    }
    if heard {
        let skip = s.last_heard.saturating_sub(s.next_seq).saturating_sub(s.lead + s.rate.nums(CATCH_SPARE)).min(s.sat_out);
        // (a tick room skips whole ticks of numbers, so the seat stays in phase with the room's sub-steps; 60: as is)
        let skip = skip.saturating_sub(Num::from_wire(skip.wire() % s.rate.n().max(1)));
        s.sat_out -= skip;
        let to = s.next_seq + skip;
        let mut k = 0;
        while k < s.queue.len() && s.queue[k].0 < to {
            if s.queue[k].1 & 16 != 0 && s.keys & 16 == 0 {
                s.kick_tap = Some(kick_at);
            }
            s.keys = s.queue[k].1;
            s.ran_seq = s.queue[k].0;
            k += 1;
        }
        s.queue.drain(..k);
        s.next_seq = to;
    }
    s.catch_for -= Num::ONE;
    if s.catch_for.is_zero() || s.sat_out.is_zero() {
        s.sat_out = Num::ZERO;
        s.catch_for = Num::ZERO;
    }
}

/// The seats' inputs into the room before its step: the client's next tick (Room.inputTick, hold 1); while the game is
/// paused they wait with it (staff.rs)
pub fn play_inputs(room: &mut Room, seats: &mut [Seat]) {
    // (a test room at n sub-steps a tick, tickrate.rs: `mid` a later sub-step's inputs, `head` a tick's first)
    let sub = room.sim.sub_n > 1;
    let mid = sub && crate::tickrate::owed(room).is_some();
    let hold = room.will_hold();
    // (a test room: sub-steps some path ran with no play_inputs before them (tickrate.rs feed: Room::step's owed ones,
    // a map change's, a still tick's) have their numbers played first, in order, so a seat's numbers always equal the
    // room's sub-steps; 0 at 60 and on net.rs's own path)
    let missed = if sub { crate::tickrate::feed(room, !hold) } else { 0 };
    // (the sub-step about to run, 0 to n - 1: number t n + k belongs to sub-step k; 0 at 60)
    let (n, cur) = (room.sim.sub_n.max(1), crate::tickrate::owed(room).unwrap_or(0));
    for s in seats.iter_mut() {
        s.rate = crate::ticknum::rate(room);
        if hold {
            continue;
        }
        let was = s.keys;
        for j in 0..=missed {
            play_number(room, s, (cur + n * (missed + 1) - (missed - j)) % n);
        }
        // (a test room: a late input at any of the tick's sub-steps is told in the tick's snapshot, made after its last
        //; the head starts the tick's afresh)
        if mid {
            s.starved |= s.late;
        } else {
            s.starved = s.late;
        }
        s.late = false;
        // (a test room: a key other than the arrows pressed at a later sub-step is kept for the next tick's head, where
        // the rules read keys; let go by then, the head still sees it pressed, once. The arrows move the ball at the
        // sub-step itself, tickrate.rs step_sub)
        let mut shown = 0;
        if sub && mid {
            s.tt_press |= s.keys & !was & TT_LATCH;
        } else if sub {
            shown = s.tt_press & !s.keys & TT_LATCH;
            s.tt_press = 0;
        }
        s.tt_shown = shown;
        if let Some(i) = room.index_of(s.pid).filter(|&i| room.players[i].bot.is_none()) {
            // (a change of keys is a sign of life: Room.queueInput's keysAt, here as the keys are played)
            if s.conn.is_some() {
                room.heard_keys(i, s.keys & 0xffff);
            }
            room.players[i].keys = (s.keys | shown) & 0xffff;
            // (the input's aim, abilities.rs: Player.aim; a change of it is a sign of life too, pointer steering: idle.rs away)
            if s.conn.is_some() && room.players[i].pw.aim != s.keys >> 16 {
                // (no mark: the players list doesn't read it, msgs.rs ExtCell)
                room.players[i].ext.quiet().last_active = room.tick;
            }
            room.players[i].pw.aim = s.keys >> 16;
            if let Some(at) = s.kick_tap.take() {
                room.rally_tap(s.pid, at);
            }
            // (Eggball: a throw waits for its input tick, egg.rs)
            // (a throw names the input number of its tick's head, client.ts eggThrew: compared with the last played)
            room.egg_ack(s.pid, s.ack);
        }
    }
}

/// play_inputs for one seat, one input number: the seat's next number's keys, or a step sat out
fn play_number(room: &mut Room, s: &mut Seat, at: u32) {
    let plays = !s.next_seq.is_zero() && s.next_seq <= s.last_heard + s.rate.nums(REACH);
    let n = s.rate.n();
    if plays && n > 1 && !s.phased && s.next_seq.wire() % n != at {
        return;
    }
    if plays {
        s.phased = true;
        catch_up(s, room.tick + 1);
        // (minimum ping: a tick more of hold skips a step, a tick less takes two; minping.rs)
        for _ in 0..room.hold_steps(s.pid) {
            let mut k = 0;
            while k < s.queue.len() && s.queue[k].0 <= s.next_seq {
                // (a fresh press of Space: the kick tap, at the step's tick)
                if s.queue[k].1 & 16 != 0 && s.keys & 16 == 0 {
                    s.kick_tap = Some(room.tick + 1);
                }
                s.keys = s.queue[k].1;
                s.ran_seq = s.queue[k].0;
                k += 1;
            }
            s.queue.drain(..k);
            s.ack = s.next_seq;
            s.next_seq += Num::ONE;
        }
    } else if !s.next_seq.is_zero() {
        if s.sat_out.is_zero() {
            s.talked = talking(s);
            s.phased = false;
        }
        s.sat_out += Num::ONE;
    }
}

/// After the room's step: each seat's keys are its ball's again. On the Node room they are one field (Player.keys), so
/// a step that stops a ball's keys (the game over's still field, Room.heldTick) stops them until the page's next input,
/// and a late input is compared with them. The seat keeps the input's aim (Player.aim: the step leaves it).
pub fn keys_from_room(room: &Room, seats: &mut [Seat]) {
    for s in seats.iter_mut() {
        if let Some(i) = room.index_of(s.pid).filter(|&i| room.players[i].bot.is_none()) {
            // (a test room's press held for one tick head, play_inputs: not the seat's own keys after it)
            s.keys = (s.keys & !0xffff) | (room.players[i].keys & 0xffff & !s.tt_shown);
        }
        s.tt_shown = 0;
    }
}

pub const TT_LATCH: u32 = 0xfff0;

/// What a page asked of its snapshots: its wire hello (room.ts 'wire')
#[derive(Default)]
pub struct View {
    /// 1 (plain bodies) until the hello; 2 or 4
    pub wire: u8,
    /// wire 3 or up: the contraptions' props block as float32 states (room.ts wire.f32, shared/wireLive.ts WIRE_PROPS_F32)
    pub f32: bool,
    /// the body the page has, for wire 2 and up's deltas
    pub prev: Option<Rc<Vec<u8>>>,
    /// (wire 7 SIDE, wire.rs) the body this socket got before `prev`; none after a key frame or a hello
    pub prev2: Option<Rc<Vec<u8>>>,
    /// wire 4's age flag and wire 5 (wire.rs Mode)
    pub mode: wire::Mode,
    /// the scoreboard as changes (STATS_DIFF): the rows it was last sent, shared with every page sent them that tick
    /// (Null before the first)
    pub sd: Option<Rc<Value>>,
    /// (`sp: 1` with `sd: 1`, bw-03) the scoreboard's seconds played counted by the page (stats_diff_secs)
    pub sp: Option<SecsWire>,
    /// acked deltas for a page that asked (`ack: 1`: a lossy link; lossy.rs)
    pub acked: Option<crate::lossy::Acked>,
    /// snapshots at the rate the page asked for (its wire hello's `rate`, while TB_SNAP_RATE is on: snaprate.rs)
    pub rate: Option<crate::room::snaprate::RateWire>,
    /// the players list as changes (`pd: 1`, shared/wireSizeLive.ts PLAYERS_DIFF): players_diff on the last list
    pub pd: bool,
    /// (wire 6, `sh: 1`: a page on a WebSocket, which never loses or reorders a frame) frames with the short head
    /// (wire.rs BIN_SNAP_S), but on acked deltas; the ack in the last frame sent this socket, which it carries the change from
    pub short: bool,
    pub last_ack: u32,
    /// (`s2: 1` with `sh: 1`, bw-03) the shorter head (wire.rs BIN_SNAP_S2): no base tick, the input buffer on change;
    /// the input buffer in the last frame sent this socket, which it is sent against
    pub s2: bool,
    pub last_q: u8,
    /// (spectators at 30 a second, snaprate.rs spec_half) the tick of the last snapshot this socket got
    pub spec_at: Option<u32>,
    /// (`ta: 1`, shared/teamAim.ts) the page reads teammates' aims: its team's block in its snapshots (teamaim.rs)
    pub ta: bool,
    /// keys ahead (keysahead.rs): this page said `ka: 1` in its wire hello and the room plays them; nothing else gets
    /// a BIN_KEYS_AHEAD message
    pub ka: bool,
    pub tt: bool,
    pub tt_wait: crate::ticknum::Tick,
    /// (`sb: 1`, shared/wireSizeLive.ts SB_DEMAND, client game/sbDemand.ts: the scoreboard on demand) the seconds
    /// between scoreboard sends the page wants: 1 (a board up, or you count in a ranked game), 10 (its match recorder
    /// records), 0 (never); None: a page that never said, every second as before. `sb_due`: the rate rose, a send owed;
    /// `sb_sent`: one went this tick; `sb_wait`: the steps before another send off the schedule may go (at most one a
    /// second: rows sent under a second ago are as fresh as the schedule's, so rises faster than that cost nothing
    /// more). Counted in steps, not room ticks: a pause holds the tick, and a second board opened in the same pause
    /// had to wait for play to resume, showing rows without a player who joined meanwhile
    pub sbe: Option<u8>,
    pub sb_due: bool,
    pub sb_sent: bool,
    pub sb_wait: u8,
    /// (sb pages) the tick rows last went to this page: statsp's `g`, rows_diff
    pub rows_at: Option<u32>,
}

/// The scoreboard on demand (`sb-demand`): on unless TB_SB_DEMAND=0, which answers no page's `sb` (every second for all)
pub fn sb_on() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("TB_SB_DEMAND").as_deref() != Ok("0"))
}

/// A page's scoreboard rate as it says it (`se`, `e`): 0 and 10 as said, anything else every second
fn sb_rate(v: &Value) -> u8 {
    match v.as_u64() {
        Some(0) => 0,
        Some(10) => 10,
        _ => 1,
    }
}

/// How often a rate sends, for "the rate rose": 1 over 10 over 0
fn sb_rank(e: u8) -> u8 {
    match e {
        1 => 2,
        10 => 1,
        _ => 0,
    }
}

/// A page's binary message (an input, a bundle of redundant inputs, an ack) for its seat: each tick applied once; the
/// newest snapshot tick the page expanded, for acked deltas (shared/inputBundle.ts, lossy.rs)
pub fn on_binary(p: &[u8], seat: &mut Seat, view: &mut View, tick: u32) {
    if crate::lossy::is_ack_only(p) || crate::lossy::is_bundle(p) {
        let ack = if crate::lossy::is_ack_only(p) {
            Some(p[1] as u16 | (p[2] as u16) << 8)
        } else {
            crate::lossy::decode_bundle(p, INPUT_KEYS).and_then(|(list, ack)| {
                accept_inputs(seat, &list, tick);
                ack
            })
        };
        if let (Some(ack), Some(a)) = (ack, view.acked.as_mut()) {
            a.note(ack, tick);
        }
    } else if let Some((seq, keys)) = decode_input(p, seat.last_heard) {
        queue_input(seat, seq, keys, tick);
    }
}

/// What a text message needs from the room's host
pub struct TextCtx<'a> {
    /// the room's name (tools/panic-check.ts's TB_TEST_PANIC names it)
    pub name: &'a str,
    /// the wall clock, epoch ms (read as each use reads it)
    pub clock: &'a dyn Fn() -> f64,
    /// the WebTransport offer for a page that can dial it (wt.rs), else None
    pub wt: &'a dyn Fn() -> Option<String>,
}

/// A page's JSON message from ball `pid`: the wire hello (wire 2 or 4 from the next tick; a page that lost a frame asks
/// for a key frame; wire 4's age flag and wire 5 and the scoreboard as changes for a page that says so
/// (shared/wireSizeLive.ts WIRE_AGE, WIRE5, STATS_DIFF); the answer says a Dedicated room's beat (PING_SLOW: one ping a
/// second will do)), ping, and the rest to the room (msgs.rs: what it says goes out with the next tick's). The answer to
/// send this socket at once, if any; `wire_keys` counts the key frames asked for.
pub fn on_text(m: &Value, pid: u8, view: &mut View, room: &mut Room, ping: &mut crate::pingsplit::PingSplit, wire_keys: &mut u64, cx: &TextCtx) -> Option<String> {
    // (room.ts onMessage: the room runs now, pingsplit.rs)
    if m["t"].is_string() {
        ping.note_run((cx.clock)());
    }
    match m["t"].as_str() {
        Some("wire") => {
            let v = m["v"].as_u64().unwrap_or(0);
            if v < 2 {
                return None;
            }
            if m["key"].as_u64() == Some(1) && view.wire >= 2 {
                view.prev = None;
                view.prev2 = None;
                if let Some(a) = view.acked.as_mut() {
                    a.at = 0;
                }
                *wire_keys += 1;
                return None;
            }
            view.wire = if v >= 4 { 4 } else { 2 };
            view.f32 = v >= 3;
            view.prev = None;
            view.prev2 = None;
            let w5 = v >= 4 && m["w5"].as_u64() == Some(1);
            // (wire 6, shared/wireSizeLive.ts WIRE6: wire.rs W6 and the short frame head, with wire 5 only; wire 7,
            // WIRE7: wire.rs W7, with wire 6 only)
            let w6 = w5 && m["w6"].as_u64() == Some(1);
            view.mode = wire::Mode { field: v >= 4, age: v >= 4 && m["age"].as_u64() == Some(1), w5, w6, w7: w6 && m["w7"].as_u64() == Some(1) };
            view.sd = (m["sd"].as_u64() == Some(1)).then(Rc::default);
            view.sp = (view.sd.is_some() && m["sp"].as_u64() == Some(1)).then(SecsWire::default);
            view.pd = m["pd"].as_u64() == Some(1);
            view.short = view.mode.w6 && m["sh"].as_u64() == Some(1);
            view.s2 = view.short && m["s2"].as_u64() == Some(1);
            view.ta = m["ta"].as_u64() == Some(1);
            // (`ka: 1`: other balls' keys ahead, only in a room made with the switch: keysahead.rs)
            view.ka = m["ka"].as_u64() == Some(1) && crate::keysahead::live(room);
            // (`tt: 1`: the page steps a test room's sub-steps, tickrate.rs; only in a room made with the switch)
            view.tt = m["tt"].as_u64() == Some(1) && crate::tickrate::subs(room) > 1;
            // (`sb: 1`: this page says how often it wants the scoreboard, `se` the rate now; a new socket's rows start
            // empty, so its first send is every row)
            view.sbe = (sb_on() && m["sb"].as_u64() == Some(1)).then(|| sb_rate(&m["se"]));
            // (a send owed to a rise just before a re-hello on the same socket (wire6Fallback) still goes)
            view.sb_due &= view.sbe.is_some();
            // (shared/lossyLive.ts: bundles read here (`r`); acked deltas for a page on a lossy link that asks;
            // shared/transportLive.ts: while WebTransport listens here, its port for a page that can dial it)
            view.acked = (m["ack"].as_u64() == Some(1)).then(Default::default);
            // (room.ts 'wire': a page's `rate`, granted while SNAP_RATE is on: snaprate.rs)
            view.rate = crate::room::snaprate::RateWire::asked(m);
            let wt = if m["wt"].as_u64() == Some(1) { (cx.wt)() } else { None };
            // (`ta`: this room takes the page's aims and sends teammates', teamaim.rs; a page sends none without it)
            // (`sb`: this room takes the page's rate; a page sends no `sb` message without it)
            Some(format!("{{\"t\":\"wire\",\"v\":4,\"r\":1{}{}{}{}{}{},\"beat\":1000}}", if view.acked.is_some() { ",\"ack\":1" } else { "" }, if view.ta { ",\"ta\":1" } else { "" }, if view.ka { ",\"ka\":1" } else { "" }, if view.tt { ",\"tt\":1" } else { "" }, if view.sbe.is_some() { ",\"sb\":1" } else { "" }, wt.map_or(String::new(), |o| format!(",\"wt\":{o}"))))
        }
        // (the page's scoreboard rate changed: a rise owes a send on the next tick, so an opened board is fresh at once.
        // The socket's own, never the room's: no sign of activity, never in the recorded games' inputs)
        Some("sb") => {
            if let Some(old) = view.sbe {
                let e = sb_rate(&m["e"]);
                view.sb_due = sb_rank(e) > sb_rank(old) || (view.sb_due && e != 0);
                view.sbe = Some(e);
            }
            None
        }
        Some("ping") => {
            // (the round trip the page measured, for the scoreboard until the room measures its own; a counted ping's
            // pong asks for an echo of `at`: floods.rs)
            let at = (cx.clock)() as u64;
            let q = if room.ping_seen(pid, m, at as f64) { ",\"q\":1" } else { "" };
            // (how long it may have waited in a stalled room, so the page can say "Server behind": pingsplit.rs)
            let w = match ping.wait(at as f64) {
                0 => String::new(),
                w => format!(",\"w\":{w}"),
            };
            // (minimum ping: the hold the room keeps their inputs at, minping.rs)
            // (wire encode: ticks, as the page reads them)
            let hold = match room.input_hold_of(pid).wire() {
                0 => String::new(),
                h => format!(",\"hold\":{h}"),
            };
            Some(format!("{{\"t\":\"pong\",\"c\":{},\"tick\":{},\"at\":{at}{q}{w}{hold}}}", m["c"], room.tick))
        }
        // (the rest: the room's messages, msgs.rs; what it says goes out with the next tick's)
        Some(_) => {
            // (tools/panic-check.ts only: TB_TEST_PANIC, never set on a box)
            if crate::panics::test_due(cx.name, room.tick, "msg") {
                panic!("test panic in a room message (TB_TEST_PANIC)");
            }
            room.now_ms = (cx.clock)();
            room.on_message(pid, m);
            None
        }
        _ => None,
    }
}

pub fn stats_diff(rows: &Value, had: &mut HashMap<i64, Vec<Value>>) -> String {
    let rows = rows.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let id = |r: &Value| r[0].as_i64().unwrap_or(-1);
    let mut d: Vec<Value> = vec![];
    for r in rows {
        let cells = r.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
        let was = had.get(&id(r));
        let mut c = vec![r[0].clone()];
        for (i, v) in cells.iter().enumerate().skip(1) {
            if was.map_or(true, |w| w.get(i) != Some(v)) {
                c.push(i.into());
                c.push(v.clone());
            }
        }
        if c.len() > 1 {
            d.push(Value::Array(c));
        }
    }
    had.clear();
    for r in rows {
        had.insert(id(r), r.as_array().cloned().unwrap_or_default());
    }
    let o: Vec<Value> = rows.iter().map(|r| r[0].clone()).collect();
    format!("{{\"t\":\"statsd\",\"o\":{},\"d\":{}}}", Value::Array(o), Value::Array(d))
}

/// a list's items (anything else: none)
fn list(v: &Value) -> &[Value] {
    v.as_array().map(|a| a.as_slice()).unwrap_or(&[])
}
fn row_id(r: &Value) -> i64 {
    r[0].as_i64().unwrap_or(-1)
}
fn had_row(had: &[Value], id: i64) -> Option<&[Value]> {
    had.iter().rev().find(|w| row_id(w) == id).map(list)
}

/// shared/statsWire.ts statsDiff: {t:'statsd', o: the rows' ids in order, d: for each changed row its id, then each
/// changed cell's index and value}, against `had`, the rows the page was last sent (shared, never copied: the same rows
/// for every page sent them that tick; Null before the first), left as it is: the same text for every page that had the
/// same rows (rows_diff then hands the page these rows)
pub fn stats_diff_text(rows: &Value, had: &Value) -> String {
    let (rows, had) = (list(rows), list(had));
    let mut d: Vec<Value> = vec![];
    for r in rows {
        let was = had_row(had, row_id(r));
        let mut c = vec![r[0].clone()];
        for (i, v) in list(r).iter().enumerate().skip(1) {
            if was.map_or(true, |w| w.get(i) != Some(v)) {
                c.push(i.into());
                c.push(v.clone());
            }
        }
        if c.len() > 1 {
            d.push(Value::Array(c));
        }
    }
    let o: Vec<Value> = rows.iter().map(|r| r[0].clone()).collect();
    format!("{{\"t\":\"statsd\",\"o\":{},\"d\":{}}}", Value::Array(o), Value::Array(d))
}

/// (`sp: 1`, bw-03) per row the step its seconds played (cell SECS_CELL) is predicted to move by each message (0 or 1;
/// none: 1), and the rows' ids last sent (none: send them)
#[derive(Default)]
pub struct SecsWire {
    pub step: HashMap<i64, f64>,
    pub o: Option<Vec<Value>>,
}
/// the scoreboard row's seconds played (stats.rs stats_json: play_ticks / 60)
pub const SECS_CELL: usize = 14;
/// a row's change lists every cell from 1 up to at least SECS_CELL, in order (a row the page did not have, or one whose
/// every cell moved): its step starts again at 1. Read off the change alone, so both ends agree.
fn secs_full(c: &[Value]) -> bool {
    let n = (c.len().saturating_sub(1)) / 2;
    n >= SECS_CELL && (1..=n).all(|j| c[2 * j - 1].as_u64() == Some(j as u64))
}
fn whole(v: Option<&Value>) -> Option<f64> {
    v.and_then(Value::as_f64).filter(|x| x.fract() == 0.0)
}
/// stats_diff_text for a page that counts the seconds played itself (shared/statsWire.ts statsSecsApply): {t:'statsp', o:
/// the rows' ids only when they changed, d: as statsd's}. Each message, a row the page has gets its seconds played
/// moved by its step before the changes apply, so cell SECS_CELL is sent only when it moved otherwise (a game's start
/// or end, a carried-in count). The step: the cell's last move when that was 0 or 1, kept otherwise; 1 for a full row.
/// `g` (scoreboard-01, a page that also says `sb`): the room's seconds between this message and the last rows sent
/// (whole 1 Hz marks passed), sent as `"g":n` when not 1; the cell moves by step x g and the step is learnt from a
/// move of 0 or g (g 0: kept). g 1 is bw-03's message to the byte. `had` as stats_diff_text's (shared rows), then these
/// rows; the steps are the page's own.
pub fn stats_diff_secs(all: &Rc<Value>, had: &mut Rc<Value>, sp: &mut SecsWire, g: u32) -> String {
    let (rows, was_rows) = (list(all), list(had));
    let id = row_id;
    let mut d: Vec<Value> = vec![];
    for r in rows {
        let cells = list(r);
        let was = had_row(was_rows, id(r));
        let old = whole(was.and_then(|w| w.get(SECS_CELL)));
        let pred = old.map(|n| n + sp.step.get(&id(r)).copied().unwrap_or(1.0) * g as f64);
        let mut c = vec![r[0].clone()];
        for (i, v) in cells.iter().enumerate().skip(1) {
            let same = match (was, pred) {
                (None, _) => false,
                (Some(_), Some(p)) if i == SECS_CELL => v.as_f64() == Some(p),
                (Some(w), _) => w.get(i) == Some(v),
            };
            if !same {
                c.push(i.into());
                c.push(v.clone());
            }
        }
        let new = whole(cells.get(SECS_CELL));
        if secs_full(&c) {
            sp.step.insert(id(r), 1.0);
        } else if let (Some(a), Some(b), true) = (old, new, g >= 1) {
            if b - a == 0.0 {
                sp.step.insert(id(r), 0.0);
            } else if b - a == g as f64 {
                sp.step.insert(id(r), 1.0);
            }
        }
        if c.len() > 1 {
            d.push(Value::Array(c));
        }
    }
    sp.step.retain(|k, _| rows.iter().any(|r| id(r) == *k));
    *had = all.clone();
    let o: Vec<Value> = rows.iter().map(|r| r[0].clone()).collect();
    let gap = if g == 1 { String::new() } else { format!(",\"g\":{g}") };
    if sp.o.as_ref() == Some(&o) {
        format!("{{\"t\":\"statsp\"{gap},\"d\":{}}}", Value::Array(d))
    } else {
        let s = format!("{{\"t\":\"statsp\"{gap},\"o\":{},\"d\":{}}}", Value::Array(o.clone()), Value::Array(d));
        sp.o = Some(o);
        s
    }
}

/// (TickOut) the scoreboard's changes made this tick: the rows, the rows the pages had, the text
type SdMemo = std::cell::RefCell<Vec<(Rc<Value>, Rc<Value>, String)>>;

/// The scoreboard's rows as changes for a page that asked (`sd`), as it reads them: `statsp` for a page that counts the
/// seconds played itself (`sp`, bw-03), else `statsd`. Every send of rows to a
/// page goes through here (the 1 Hz schedule's and the scoreboard on demand's, sb-demand, off it), so the room's copy
/// of the page's rows and steps moves on exactly the messages the page reads, however far apart they come: the
/// seconds-played step is per message, never per second, and a cell it does not predict is sent. A statsd is made once a
/// tick for every page that had the same rows (`memo`: the rows, what the pages had, the text); a statsp is the page's
/// own (its steps). False, nothing sent: a page that takes whole rows.
fn rows_diff(view: &mut View, rows: &Rc<Value>, tick: u32, memo: &SdMemo, send: &mut dyn FnMut(&[u8])) -> bool {
    let Some(had) = view.sd.as_mut() else { return false };
    // (a page that says its scoreboard rate: the seconds since the rows it last got, so its seconds played move by them)
    let g = match (view.sbe, view.rows_at) {
        (Some(_), Some(t)) => (tick / 60).saturating_sub(t / 60),
        _ => 1,
    };
    view.rows_at = Some(tick);
    match view.sp.as_mut() {
        Some(sp) => send(stats_diff_secs(rows, had, sp, g).as_bytes()),
        None => {
            let mut memo = memo.borrow_mut();
            let at = match memo.iter().position(|(r, h, _)| Rc::ptr_eq(r, rows) && Rc::ptr_eq(h, had)) {
                Some(at) => at,
                None => {
                    memo.push((rows.clone(), had.clone(), stats_diff_text(rows, had)));
                    memo.len() - 1
                }
            };
            send(memo[at].2.as_bytes());
            *had = rows.clone();
        }
    }
    true
}

/// Is the state `st` news after `last`, the one last sent? Any change is, except the neutral flag's lock running out by
/// itself: on the Node room nothing marks the state dirty then (stateMsg only writes a lock that has run out as 0), so
/// the 0 goes with the next state sent for another reason, as here (a game won on a cap whose lock runs out in the end's
/// still field sends none).
pub fn state_news(st: &str, last: &str, room: &Room) -> bool {
    if st == last {
        return false;
    }
    let lock = room.flag_lock;
    if lock == 0 || lock > room.tick || last.is_empty() {
        return true;
    }
    let was = format!("\"flagLock\":{lock}");
    !(last.matches(was.as_str()).count() == 1 && last.replacen(was.as_str(), "\"flagLock\":0", 1) == st)
}

/// What a room's host keeps between ticks for the tick's messages: the state and the players list last sent, and a
/// join or a leave since (a players message with the next tick)
#[derive(Default)]
pub struct Sent {
    pub last_state: String,
    pub last_players: String,
    pub players_dirty: bool,
    /// gates and button walls whose change waits for a later tick's message (maplimits.rs GATE_WIRE_CAP), oldest first,
    /// and the same as a set
    pub gate_wait: std::collections::VecDeque<usize>,
    pub gate_waiting: std::collections::HashSet<usize>,
    /// (the tick's state text is written here, reused tick after tick; it becomes last_state when it is news)
    st_buf: String,
    /// (the players list's buffer, kept between ticks while the list is unchanged)
    pl_buf: String,
}

/// A JSON value as text: the same bytes as its Display (`to_string`), written by serde_json's own writer into a String
/// (Display goes through the formatter, a call per piece: most of a tick's text cost)
pub fn json_text(v: &Value) -> String {
    serde_json::to_string(v).expect("a JSON value")
}
/// json_text appended to `out` (the same bytes), into a String kept between calls
pub fn json_into(v: &Value, out: &mut String) {
    // SAFETY: serde_json writes only whole UTF-8 (its own to_string makes a String of these bytes unchecked); the Vec
    // is a String again before anything reads it
    serde_json::to_writer(unsafe { out.as_mut_vec() }, v).expect("a JSON value");
}

/// The players list's changes (shared/playersWire.ts playersDiff, the same bytes): `{"t":"pd"}` with `ids` (every id in
/// order) when who is in the list or their order changed, `s` ([id, fields]: a newcomer's whole entry, else the fields
/// added or changed, in the new entry's order) and `u` ([id, keys]: the fields gone, in the old entry's order), each
/// left out when empty. `prev` and `next` are the lists' JSON texts; a field's value is compared as its text.
pub fn players_diff(prev: &str, next: &str) -> String {
    let p: Vec<Value> = serde_json::from_str(prev).unwrap_or_default();
    let n: Vec<Value> = serde_json::from_str(next).unwrap_or_default();
    let key = |k: &str| json_text(&Value::String(k.to_string()));
    let mut out = String::from("{\"t\":\"pd\"");
    if p.len() != n.len() || p.iter().zip(&n).any(|(a, b)| json_text(&a["id"]) != json_text(&b["id"])) {
        out.push_str(",\"ids\":");
        out.push_str(&json_text(&Value::Array(n.iter().map(|x| x["id"].clone()).collect())));
    }
    let (mut s, mut u): (Vec<String>, Vec<String>) = (vec![], vec![]);
    for x in &n {
        let Some(xo) = x.as_object() else { continue };
        let id = json_text(&x["id"]);
        match p.iter().find(|y| json_text(&y["id"]) == id).and_then(|y| y.as_object()) {
            None => s.push(format!("[{id},{}]", json_text(x))),
            Some(yo) => {
                let ch: Vec<String> = xo.iter().filter(|(k, v)| yo.get(k.as_str()).map_or(true, |w| json_text(w) != json_text(v))).map(|(k, v)| format!("{}:{}", key(k), json_text(v))).collect();
                if !ch.is_empty() {
                    s.push(format!("[{id},{{{}}}]", ch.join(",")));
                }
                let gone: Vec<String> = yo.keys().filter(|k| !xo.contains_key(k.as_str())).map(|k| key(k)).collect();
                if !gone.is_empty() {
                    u.push(format!("[{id},[{}]]", gone.join(",")));
                }
            }
        }
    }
    if !s.is_empty() {
        out.push_str(&format!(",\"s\":[{}]", s.join(",")));
    }
    if !u.is_empty() {
        out.push_str(&format!(",\"u\":[{}]", u.join(",")));
    }
    out.push('}');
    out
}

/// One tick's messages and snapshot, made once after the step for every viewer
pub struct TickOut {
    /// what was said this tick (to everyone, or to one ball)
    pub said: Vec<(Option<u8>, String)>,
    /// the tick's JSON messages but what was said: the state, events, end, potg, scoreboard, players
    pub msgs: Vec<String>,
    /// each event with its place among the room's events (viewfilter.rs), and the events message's place in msgs
    pub ev: Vec<(usize, String)>,
    pub ev_at: Option<usize>,
    /// the scoreboard's place in msgs and its rows (for a page that asked for changes)
    pub stats_at: Option<usize>,
    pub rows: Rc<Value>,
    /// (the scoreboard on demand) the end message goes out this tick, and the rows built off the schedule for a page
    /// that opened its board or the end, once a tick however many need them; never in msgs
    end_now: bool,
    rows_late: std::cell::OnceCell<Rc<Value>>,
    sd_memo: SdMemo,
    pub st_sent: bool,
    pub pl_sent: bool,
    /// the players list's place in msgs, the list before it (when every page has that one: no init since), and its
    /// changes from that one, made on first ask (players_diff)
    pl_at: Option<usize>,
    pl_prev: Option<String>,
    pd: std::cell::OnceCell<String>,
    /// a held step, the game paused: no snapshot
    pub held: bool,
    pub tick: u32,
    /// the snapshot: one body for the room, coded once for every socket on the same base; for pages on wire 3 the
    /// props block as float32 states, when the tick has one (contraptions.rs)
    pub body: Rc<Vec<u8>>,
    pub body3: Option<Rc<Vec<u8>>>,
    memo: Option<(*const Vec<u8>, *const Vec<u8>, u8, wire::Mode, *const Vec<u8>)>,
    /// (Cloak, cloak.rs: a viewer who can't see a cloaked ball gets the body without it, made once per set of balls left
    /// out)
    bodies_for: Vec<(Vec<u8>, bool, Rc<Vec<u8>>)>,
    /// spectators at 30 a second (snaprate.rs spec_switch_on): set by tb-rooms after make; false everywhere else
    pub spec_rate: bool,
}

impl TickOut {
    /// The tick's JSON (events, and the state when a flag or the score changed) and the snapshot, after the step. `held`:
    /// the game paused this step (staff.rs)
    pub fn make(room: &mut Room, sent: &mut Sent, held: bool) -> TickOut {
        let mut msgs = vec![];
        let mut ev = vec![];
        // (a mass gate change, big-maps: at most GATE_WIRE_CAP gate and button wall changes a tick, the rest on the next
        // ticks, oldest first, each as it is then (usize::MAX: no place in this tick's, never withheld); a waiting one
        // changed again goes out once, as it is when its turn comes. Play is not held: room.events, scripts and clips
        // see every change on its tick)
        let mk_ev = crate::sendprof::t(crate::sendprof::MK_EV);
        let cap = crate::maplimits::GATE_WIRE_CAP;
        let switched = |room: &Room, i: usize| matches!(room.feats.get(i).map(|f| f.kind), Some(crate::room::FeatKind::Gate | crate::room::FeatKind::Bwall));
        let mut gates = 0;
        while gates < cap {
            let Some(i) = sent.gate_wait.pop_front() else { break };
            sent.gate_waiting.remove(&i);
            // (the map changed under it: a new map's features went out whole in its init)
            if !switched(room, i) {
                continue;
            }
            let f = &room.feats[i];
            ev.extend(crate::room::event_json(&crate::room::Event::Feat { i, s: room.feat_wire(i, f.s), u: f.u }).map(|j| (usize::MAX, j)));
            gates += 1;
        }
        // (every event as the room writes it: room.rs event_json; with its place in the tick's, for what a viewer isn't
        // sent: viewfilter.rs)
        for (n, e) in room.tick_events().iter().enumerate() {
            if let crate::room::Event::Feat { i, .. } = e {
                if switched(room, *i) {
                    if sent.gate_waiting.contains(i) {
                        continue;
                    }
                    if gates >= cap {
                        sent.gate_wait.push_back(*i);
                        sent.gate_waiting.insert(*i);
                        continue;
                    }
                    gates += 1;
                }
            }
            ev.extend(crate::room::event_json(e).map(|j| (n, j)));
        }
        drop(mk_ev);
        let mk_st = crate::sendprof::t(crate::sendprof::MK_STATE);
        let mut ev_at = None;
        // the state (statemsg.rs), whenever it changed
        // (written straight as text into a String kept between ticks: statemsg.rs state_write, no tree of values; this
        // runs every tick)
        let mut st = std::mem::take(&mut sent.st_buf);
        st.clear();
        // SAFETY: the writer appends only whole UTF-8 (serde_json's own text and Rust strings); a String again before
        // anything reads it
        room.tick_state_into(unsafe { st.as_mut_vec() });
        // (send-check: the text the tree of values gave, every tick)
        #[cfg(feature = "send-check")]
        crate::room::statemsg::send_check::compare("state", room.tick, &st, &json_text(&room.tick_state_ref()));
        let st_sent = state_news(&st, &sent.last_state, room);
        if st_sent {
            msgs.push(format!("{{\"t\":\"state\",\"state\":{st}}}"));
            std::mem::swap(&mut sent.last_state, &mut st);
        }
        sent.st_buf = st;
        drop(mk_st);
        if !ev.is_empty() {
            ev_at = Some(msgs.len());
            msgs.push(format!("{{\"t\":\"ev\",\"tick\":{},\"ev\":[{}]}}", room.tick, ev.iter().map(|x| x.1.as_str()).collect::<Vec<_>>().join(",")));
        }
        // the end's result and the play of the game, when they come
        let end_now = room.end_out.is_some();
        if let Some(m) = room.end_out.take() {
            msgs.push(m);
        }
        if let Some(m) = room.potg_out.take() {
            msgs.push(m);
        }
        // the scoreboard once a second (stats.rs: Room.sendStats); a page that asked gets the changes (statsd)
        let mk_stats = crate::sendprof::t(crate::sendprof::MK_STATS);
        let mut stats_at = None;
        let mut rows = Value::Null;
        if !held && room.tick % 60 == 0 && room.phase != crate::room::PHASE_ENDED {
            rows = room.tick_stats();
            stats_at = Some(msgs.len());
            msgs.push(format!("{{\"t\":\"stats\",\"s\":{rows}}}"));
        }
        drop(mk_stats);
        let mk_pl = crate::sendprof::t(crate::sendprof::MK_PL);
        // the players list (statemsg.rs), whenever it changed (written into a String kept between ticks)
        let mut pl = std::mem::take(&mut sent.pl_buf);
        pl.clear();
        // SAFETY: as the state's above
        room.tick_players_into(unsafe { pl.as_mut_vec() });
        #[cfg(feature = "send-check")]
        crate::room::statemsg::send_check::compare("players", room.tick, &pl, &json_text(&room.tick_players_ref()));
        // (send-prof's TB_SEND_CHECK: the list again with every key searched, as before the filter)
        #[cfg(feature = "send-prof")]
        if crate::sendprof::checking() {
            crate::room::statemsg::OBJ_SEARCH_ALL.with(|f| f.set(true));
            let want = room.tick_players_text();
            crate::room::statemsg::OBJ_SEARCH_ALL.with(|f| f.set(false));
            crate::sendprof::count(crate::sendprof::CHECK, 1);
            crate::sendprof::count(crate::sendprof::CHECK_BAD, (want != pl) as u64);
        }
        let pl_sent = std::mem::take(&mut sent.players_dirty) || pl != sent.last_players;
        let (mut pl_at, mut pl_prev) = (None, None);
        if pl_sent {
            pl_at = Some(msgs.len());
            msgs.push(format!("{{\"t\":\"players\",\"players\":{pl}}}"));
            let prev = std::mem::replace(&mut sent.last_players, pl);
            // (an init since the last list: that page's list is newer than it, so this one goes whole to everyone)
            pl_prev = (!std::mem::take(&mut room.pd_full) && !prev.is_empty()).then_some(prev);
        } else {
            sent.pl_buf = pl;
        }
        drop(mk_pl);
        let _mk_body = crate::sendprof::t(crate::sendprof::MK_BODY);
        let body = Rc::new(room.body.clone());
        let body3 = room.body_f32().map(Rc::new);
        let said = std::mem::take(&mut room.out);
        let rows = Rc::new(rows);
        TickOut { said, msgs, ev, ev_at, stats_at, rows, end_now, rows_late: Default::default(), sd_memo: Default::default(), st_sent, pl_sent, pl_at, pl_prev, pd: Default::default(), held, tick: room.tick, body, body3, memo: None, bodies_for: vec![], spec_rate: false }
    }

    /// The tick's text messages for ball `me`, each handed to `send` in order: what was said to everyone or to it, then
    /// the tick's messages, its events less what it isn't sent (room.ts broadcastTick: viewfilter.rs; none left, no
    /// message), the scoreboard as changes for a page that asked, at the rate it asked (`sb`). True when every event this
    /// tick was withheld from it.
    pub fn texts(&self, room: &Room, me: u8, view: &mut View, send: &mut dyn FnMut(&[u8])) -> bool {
        let mut ev_none = false;
        view.sb_sent = false;
        view.sb_wait = view.sb_wait.saturating_sub(1);
        for (to, m) in &self.said {
            if to.is_none() || *to == Some(me) {
                send(m.as_bytes());
            }
        }
        for (k, m) in self.msgs.iter().enumerate() {
            if self.ev_at == Some(k) {
                let hide = room.withheld(me);
                if !hide.is_empty() {
                    let left: Vec<&str> = self.ev.iter().filter(|x| !hide.contains(&x.0)).map(|x| x.1.as_str()).collect();
                    if !left.is_empty() {
                        send(format!("{{\"t\":\"ev\",\"tick\":{},\"ev\":[{}]}}", self.tick, left.join(",")).as_bytes());
                    } else {
                        ev_none = true;
                    }
                    continue;
                }
            }
            // (a page that asked for the players list as changes, on the list everyone has: players_diff)
            if self.pl_at == Some(k) && view.pd {
                if let Some(prev) = &self.pl_prev {
                    let d = self.pd.get_or_init(|| players_diff(prev, m.strip_prefix("{\"t\":\"players\",\"players\":").and_then(|r| r.strip_suffix('}')).unwrap_or("[]")));
                    send(d.as_bytes());
                    continue;
                }
            }
            if self.stats_at == Some(k) {
                // (the scoreboard on demand: a page at 10 s gets the second its ball id picks of every ten, one at 0
                // none; one that never said, every second)
                let due = match view.sbe {
                    None | Some(1) => true,
                    Some(e) => view.sb_due || (e == 10 && (self.tick / 60 + me as u32) % 10 == 0),
                };
                if !due {
                    continue;
                }
                view.sb_sent = true;
                view.sb_due = false;
            }
            if !(self.stats_at == Some(k) && rows_diff(view, &self.rows, self.tick, &self.sd_memo, send)) {
                send(m.as_bytes());
            }
        }
        // (off the schedule, for a page that says its rate: the board just opened (the rate rose), or the game's end to
        // a page not getting every second, so nothing it shows after is stale; rows built once this tick)
        if let Some(e) = view.sbe {
            let rise = view.sb_due && view.sb_wait == 0;
            if !view.sb_sent && (rise || (self.end_now && e != 1)) {
                // (on a scoreboard tick the rows are built already)
                let rows = if self.stats_at.is_some() { &self.rows } else { self.rows_late.get_or_init(|| Rc::new(room.tick_stats())) };
                if !rows_diff(view, rows, self.tick, &self.sd_memo, send) {
                    send(format!("{{\"t\":\"stats\",\"s\":{rows}}}").as_bytes());
                }
                view.sb_sent = true;
                view.sb_due = false;
                view.sb_wait = 60;
            }
        }
        ev_none
    }

    /// The tick's text messages for no one seat: the lines to everyone, every message of the tick
    pub fn texts_all(&self, send: &mut dyn FnMut(&[u8])) {
        for (to, m) in &self.said {
            if to.is_none() {
                send(m.as_bytes());
            }
        }
        for m in self.msgs.iter() {
            send(m.as_bytes());
        }
    }

    /// The tick's snapshot frame for a seat's page into `fr` (its wire's coding, the balls it can't see left out); false
    /// when it gets none this tick (held, or a page on a snapshot rate that isn't due: any message for it this tick (the
    /// state, the players list, its events, the scoreboard) makes it due, snaprate.rs). `ev_none`: texts' answer.
    pub fn frame(&mut self, room: &Room, s: &Seat, view: &mut View, ev_none: bool, coded: &mut Vec<u8>, scratch: &mut wire::Scratch, fr: &mut Vec<u8>) -> bool {
        if self.held {
            return false;
        }
        // (spectators at 30 a second: every second tick for a spectator without Plus; a tick with the props block, which
        // holds only what changed, goes to everyone: snaprate.rs spec_half)
        let half = self.spec_rate && room.spec_half(s.pid);
        if !room.spec_due(half, self.body3.is_some(), view.spec_at) {
            return false;
        }
        if let Some(w) = view.rate.as_mut() {
            // (a page that says its scoreboard rate: whether one went to it this tick, texts)
            let sb = if view.sbe.is_some() { view.sb_sent } else { self.stats_at.is_some() };
            let json = self.st_sent || self.pl_sent || sb || (self.ev_at.is_some() && !ev_none);
            if !room.snap_now(s.pid, w, json) {
                return false;
            }
        }
        view.spec_at = Some(self.tick);
        // (and on half, field-coded frames predict over the base's age, two ticks: wire.rs AGE, which every page's
        // decoder reads from the frame's own flag)
        let mode = if half && view.mode.field { wire::Mode { age: true, ..view.mode } } else { view.mode };
        let q = (s.last_heard.saturating_sub(s.ack)).wire().min(127) as u8 | if s.starved { 128 } else { 0 };
        let hidden = room.hidden_balls(s.pid);
        let f3 = view.f32 && self.body3.is_some();
        let body = if hidden.is_empty() {
            if f3 { self.body3.clone().unwrap() } else { self.body.clone() }
        } else {
            match self.bodies_for.iter().find(|x| x.0 == hidden && x.1 == f3) {
                Some(x) => x.2.clone(),
                None => {
                    let b = Rc::new(room.body_without_v(&hidden, f3));
                    self.bodies_for.push((hidden, f3, b.clone()));
                    b
                }
            }
        };
        // (teammates' aims for a page that asked: its team's block less its own, after the tagged blocks, teamaim.rs; a
        // body of its own, so no other socket's coding is reused for it)
        let body = match view.ta.then(|| room.team_aim_for(s.pid)).flatten().and_then(|pairs| crate::room::teamaim::with_block(&body, &pairs)) {
            Some(b) => {
                self.memo = None;
                Rc::new(b)
            }
            None => body,
        };
        if view.wire >= 2 {
            // (acked deltas, lossy.rs: on the newest body the page said it has, not the last one sent)
            if let Some(a) = view.acked.as_ref() {
                view.prev = a.base(self.tick);
            }
            // (wire 7 SIDE: on a side-view map, on a socket with the short head, the body it got before the base)
            let side = if mode.w7 && view.short && view.acked.is_none() && room.grav.is_some() { view.prev2.as_ref() } else { None };
            let key = (view.prev.as_ref().map(Rc::as_ptr).unwrap_or(std::ptr::null()), Rc::as_ptr(&body), view.wire, mode, side.map(Rc::as_ptr).unwrap_or(std::ptr::null()));
            if self.memo != Some(key) {
                let _p = crate::sendprof::t(crate::sendprof::CODE);
                wire::code_body_side(view.prev.as_deref().map(|v| v.as_slice()), side.map(|v| v.as_slice()), &body, mode, coded, scratch);
                self.memo = Some(key);
            } else {
                crate::sendprof::count(crate::sendprof::MEMO_HIT, 1);
            }
            let _hd = crate::sendprof::t(crate::sendprof::HEAD);
            fr.clear();
            // (wire 6 on a socket without acked deltas, which never loses or reorders a frame: the short head)
            // (and `s2: 1`: the shorter head, no base tick and the input buffer on change)
            if view.short && view.acked.is_none() && view.s2 {
                wire::snap_frame_short2(fr, coded, view.prev.as_deref().map(|v| v.as_slice()), s.ack.wire(), view.last_ack, q, view.last_q);
            } else if view.short && view.acked.is_none() {
                wire::snap_frame_short(fr, coded, view.prev.as_deref().map(|v| v.as_slice()), s.ack.wire(), view.last_ack, q);
            } else {
                wire::snap_frame(fr, coded, view.prev.as_deref().map(|v| v.as_slice()), s.ack.wire(), q);
            }
            view.last_ack = s.ack.wire();
            view.last_q = q;
            view.prev2 = if coded[0] & 1 != 0 { None } else { view.prev.take() };
            view.prev = Some(body.clone());
            if let Some(a) = view.acked.as_mut() {
                a.sent(self.tick, body);
            }
        } else {
            fr.clear();
            fr.extend_from_slice(&body);
            fr[5..9].copy_from_slice(&s.ack.wire().to_le_bytes());
            fr[10] = q;
        }
        true
    }

}

/// The init a page gets on joining as ball `pid` (and again at a map change), written over `init` (the base's init
/// message): the room's info (`info`, when the base's init has a room), the room's own feature states (Room.featStates:
/// what the page shows orbs, boosts and bombs by and predicts gates with; never the base's, which are another map's),
/// who it is, the players, the map, the state, the tick
pub fn init_msg(init: &mut Value, room: &mut Room, pid: u8, info: &dyn Fn(&Room) -> Value) {
    if init["room"].is_object() {
        init["room"] = info(room);
    }
    init["feats"] = room.feats_json();
    init["you"] = pid.into();
    init["players"] = room.players_json();
    // (this page's list is the room's now: the next players list goes whole, players_diff's base being the last one)
    room.pd_full = true;
    init["map"] = room.map_def().clone();
    init["state"] = room.state_json();
    init["tick"] = room.tick.into();
}

/// Room.changeMap: each person's page gets an init for the new map, the room's mode with it (an Eggball game's), when
/// the map (or its generation) changed since `seen`: each seat's socket with its init
pub fn map_inits(room: &mut Room, seats: &[Seat], seen: &mut String, info: &dyn Fn(&Room) -> Value) -> Vec<(usize, String)> {
    let map_id = room.map_def()["id"].as_str().unwrap_or("").to_string();
    let now = format!("{map_id}#{}", room.next.map_gen);
    let mut out = vec![];
    if now != *seen {
        if !seen.is_empty() && room.next.base["init"]["room"].is_object() {
            for s in seats {
                let (Some(cid), Some(i)) = (s.conn, room.index_of(s.pid)) else { continue };
                if room.players[i].bot.is_some() || room.players[i].joined != s.joined {
                    continue;
                }
                let mut init = room.next.base["init"].clone();
                init_msg(&mut init, room, s.pid, info);
                out.push((cid, init.to_string()));
            }
        }
        *seen = now;
    }
    out
}

/// An admin changed the room's settings: every page gets {t: 'room'} (room.ts info())
pub fn room_changed(room: &mut Room, info: &dyn Fn(&Room) -> Value) -> Option<String> {
    (std::mem::take(&mut room.admin.room_dirty) && room.next.base["init"]["room"].is_object()).then(|| serde_json::json!({ "t": "room", "room": info(room) }).to_string())
}

pub fn room_info(name: &str, room: &Room, region: &str, runs_on: Option<&str>) -> Value {
    let mut v = room_info_of(name, room, region, runs_on);
    // (the gravity feel the room plays on its map now, for the page's predictor: gravfeel.rs; none on a map it doesn't
    // change, so every other room's info is as before)
    if room.grav.as_ref().map_or(false, |g| g.feel2) && v.is_object() {
        v["gf"] = crate::room::gravfeel::feel_of(&room.next.base["phys"]).into();
    }
    // (thrust-feel: the Thrusters feel the room plays on a gravity map with Thrusters, for the page's predictor:
    // thrustfeel.rs; none elsewhere, so every other room's info is as before)
    if room.grav.is_some() && room.pz.ab.as_ref().is_some_and(|c| c.thrusters()) && v.is_object() {
        v["tf"] = room.thrust_feel().into();
    }
    // (leave-to: a Hangout room says where a leaver went when their page names it, leaveto.rs; the page sends `to` only
    // where this says so. Said only in a Hangout room, so every other room's info is as before)
    if room.hangout && room.seats.leave_frees && v.is_object() {
        v["lt"] = 1.into();
    }
    // (go-to: a Hangout or the Sandbox takes "go to a player", hang.rs go_to_ball; the page offers it where this says
    // so. Said only there, so every other room's info is as before)
    if (room.hang_on() || room.sandbox.is_some()) && v.is_object() {
        v["gt"] = 1.into();
    }
    // (rubber-soft: the room bounces slow hits on rubber and on moving bouncy walls, for the page's predictor:
    // softbounce.rs; said only on a map with such a wall, so every other room's info is as before)
    if room.sim.rubber_soft && room.sim.rubber_here() && v.is_object() {
        v["rs"] = 1.into();
    }
    // (bouncy-level: a bouncy hit straight back from a facing bouncy or rubber wall bounces level, for the page's
    // predictor: softbounce.rs; said only on a map with a bouncy wall, so every other room's info is as before)
    // (bouncy-box: 2, every face a body hit within the streak read, not only the last; a page's module before it reads
    // any bl but 0 as bouncy-level's last hit)
    if room.sim.bouncy_level && room.sim.bouncy_here() && v.is_object() {
        v["bl"] = if room.sim.bouncy_box { 2 } else { 1 }.into();
    }
    // (grapple-jump: a rope caught above gives back the air jump, for the page's predictor: abilities.rs; said only on a
    // gravity map with Grapple, so every other room's info is as before)
    if room.sim.grapple_jump && room.grav.is_some() && room.pz.ab.as_ref().is_some_and(|c| c.grapple != 0) && v.is_object() {
        v["gj"] = 1.into();
    }
    // (portal-shove-4: the Classic set's portal exit shove is 4 tiles, 5.5, for the page's predictor (constants.ts
    // PORTAL_SHOVE_BEFORE where a room says none); said only in a room with a portal and a shove, so every other room's
    // info is as before)
    if room.portal_shove_room() && v.is_object() {
        v["ps"] = 1.into();
        // (portal-sit's version, for the page's guess of its own trip onto a covered exit (client/game/portalSit.ts): 2,
        // the ball beside the exit and no speed toward the sitter (portal-sit-2, portalsit.rs); none from a room before
        // it, where the page guesses the exit's middle as before. Said only on a map where the room places it at all
        // (portalsit.rs sit_map_ok: no layers, gravity, pieces, Jump, ramps, rally balls, cannons, ...); elsewhere the
        // info is as before 14c and the page guesses the middle, as the room plays it)
        if room.sit_map_ok() {
            v["sit"] = 2.into();
        }
    }
    // (bomb-reach-5: the Rolling Bomb reaches 5 tiles, phys.blastRadius, for the page's predictor and its rings (constants.ts
    // ROLLING_BOMB_BEFORE where a room says none); said only in a game that gives the Rolling Bomb, so every other room's
    // info is as before)
    if room.rolling_bomb_room() && v.is_object() {
        v["br"] = 1.into();
    }
    // (egg-self-pass: an Eggball room's thrower catches their own throw once it has flown egg.rs SELF_PASS_TICKS; the page
    // guesses catches by the same rule only where the room says so. None in Frisbee, Basketball or any other room, so
    // their info is as before)
    if room.eggs.egg.as_ref().is_some_and(|e| !e.disc && !e.hoop) && v.is_object() {
        v["sp"] = crate::room::egg::SELF_PASS_TICKS.into();
    }
    // (score-blast: a Boostball room's goal shockwave, for the page's predictor: boostball.rs; none elsewhere)
    if room.bb_blast_room() && v.is_object() {
        v["sb"] = 1.into();
    }
    // (blast-air: that shockwave throws the balls up too, for the page's predictor: boostball.rs; said only in a Boostball
    // room with air, so every other room's info is as before)
    if room.bb_blast_air_room() && v.is_object() {
        v["ba"] = 1.into();
    }
    // (casual-count: a public Casual game's start countdown when it is not TIMING.startCountdown, ticks; the page's count
    // to the next game reads it, lib/nextStart.ts. Said only then, so every other room's info is as before)
    if room.count_len() != crate::room::nextgame::START_COUNTDOWN && v.is_object() {
        v["countLen"] = room.count_len().into();
    }
    // (tag-met: a tag counted while the two balls still touch from an earlier step pushes the popper as one on the step
    // they met, room.rs touch_met; the page's guess does the same where the room says so. Said on maps with a flag, where
    // a carrier's grab shield runs out on a toucher, so every other room's info is as before)
    if room.tag_met && room.feats.iter().any(|f| f.kind == crate::room::FeatKind::Flag) && v.is_object() {
        v["tm"] = 1.into();
    }
    // (ranked-score: a ranked match's score while it is played, [red, blue], so World seats a lone waiter on the side
    // that is behind (rankedLine.ts offerBots); none in any other room, so their info is as before)
    if room.lr_on() && room.lr_live() && v.is_object() {
        v["rankedScore"] = serde_json::json!([room.score[0], room.score[1]]);
    }
    v
}
fn room_info_of(name: &str, room: &Room, region: &str, runs_on: Option<&str>) -> Value {
    // (a custom game: room.ts info() for a private room, custom.rs)
    if room.custom.code.is_some() {
        return room.custom_info(&room.next.base["init"]["room"], region);
    }
    let mut info = room.next.base["init"]["room"].clone();
    info["id"] = name.into();
    // (host.ts makeRoom's name: a Duel room's is Duel, an OFM room's OFM, duel.rs)
    info["name"] = if room.duel.ofm { "OFM" } else if room.duel.line { "Duel" } else { "Public game" }.into();
    info["region"] = region.into();
    info["mapId"] = room.map_def()["id"].clone();
    info["mapName"] = room.map_def()["name"].clone();
    info["mode"] = room.map_def()["mode"].clone();
    if info["settings"].is_object() {
        let (t, c, m) = room.limits();
        info["settings"]["timeLimitMin"] = t.into();
        info["settings"]["capLimit"] = c.into();
        info["settings"]["mercy"] = m.into();
        info["settings"]["mapId"] = room.map_def()["id"].clone();
        // (a public room as GameHost.makeRoom makes it: its title the room's name (Public game, Duel), bots on (its
        // people vote them in), never the base recording's)
        if !room.private() {
            info["settings"]["title"] = info["name"].clone();
            info["settings"]["bots"] = true.into();
        }
    }
    if room.testing() {
        info["testing"] = true.into();
    }
    if let Some(r) = runs_on {
        info["runsOn"] = r.into();
    }
    // (wall jump on: RoomInfo.wj, walljump.rs)
    room.wall_jump_info(&mut info);
    info
}

/// an account's player info as World's ticket has it (host.ts: its level from its XP, its looks, mute and age)
pub fn apply_user(e: &mut crate::room::msgs::PlayerExt, user: &Value) {
    e.user_id = user["id"].as_i64();
    // (setStaff: a moderator or staff account; an admin)
    e.staff = user["mod"].as_bool() == Some(true) || user["staff"].as_bool() == Some(true);
    e.is_mod = user["mod"].as_bool() == Some(true);
    e.hide_watching = user["hideWatching"].as_bool() == Some(true);
    // (two-seats: never "in a game" in a place for others to see, net.rs mark_in_game)
    e.hide_online = user["hideOnline"].as_bool() == Some(true);
    e.admin = user["admin"].as_bool() == Some(true);
    e.account = user["name"].as_str().map(String::from);
    e.flair = user["flair"].clone();
    e.level = crate::worldcalls::level_for_xp(user["xp"].as_f64().unwrap_or(0.0));
    e.plus = user["plus"].as_bool() == Some(true);
    e.hide_level = user["hideDegree"].as_bool() == Some(true);
    e.avatar = Some(user["avatar"].clone()).filter(|a| !a.is_null());
    if crate::room::msgs::truthy(&user["petNames"]) {
        e.pet_names = Some(user["petNames"].clone());
    }
    // (your color in games without teams, as host.ts sets ffaWant and ffaOk from World's account: statemsg.rs)
    e.ffa_want = user["ffaWant"].as_u64().map(|w| w as u32);
    e.ffa_ok = user["ffaOk"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_u64().map(|v| v as u32)).collect());
    e.muted_until = user["mutedUntil"].as_f64().unwrap_or(0.0);
    e.kid = user["kid"].as_bool() == Some(true);
    // (host.ts and room.ts addPlayer: an account under 13 shows no flag, whatever the ticket says)
    e.extra = ["prestige", "board", "flag"].iter().filter(|k| !user[**k].is_null()).filter(|k| !(e.kid && **k == "flag")).map(|k| (k.to_string(), user[*k].clone())).collect();
    let c = &user["cosmetics"];
    for (k, slot) in [("skin", &mut e.skin), ("celeb", &mut e.celeb), ("trail", &mut e.trail), ("pop", &mut e.pop), ("spawn", &mut e.spawn), ("splat", &mut e.splat), ("horn", &mut e.horn)] {
        if let Some(v) = c[k].as_str() {
            *slot = v.to_string();
        }
    }
    e.pet = c["pet"].as_str().filter(|p| *p != "none").map(String::from);
    // (the ground tag and its tint, as cleanCosmetics keeps them: marks.rs)
    e.mark = crate::marks::mark_of(c, &user["owned"]);
    e.mark_tint = crate::marks::tint_of(c);
    for k in ["color", "title"] {
        if let Some(v) = c[k].as_str().filter(|v| !v.is_empty()) {
            e.extra.push((k.to_string(), serde_json::json!(v)));
        }
    }
    if let Some(em) = c["emotes"].as_array() {
        e.emotes = em.iter().map(|x| x.as_str().unwrap_or("").to_string()).collect();
    }
    // (setRatings: the account's rating per ranked queue, for fresh teams)
    if let Some(m) = user["ratings"].as_object() {
        e.ratings = m.iter().filter_map(|(k, v)| v.as_f64().map(|r| (k.clone(), r))).collect();
    }
    e.rec.stats_off = user["statsOff"].as_bool() == Some(true);
    // (when the account was made, chatGuard.ts setAccountFacts: a new account can't start a vote kick)
    e.created = user["created"].as_f64();
    e.friends = user["friends"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).collect());
    // (voice-blocks: the accounts it blocked, newest first; voice links it with none of them, voice.rs voice_apart)
    e.blocks = user["blocks"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_i64()).take(crate::room::voice::BLOCKS_MAX).collect());
    e.taunts = user["taunts"].as_array().map_or(vec![], |a| a.iter().filter_map(|x| x.as_str().map(String::from)).collect());
    e.taunts_on = match user["tauntsOn"].as_str() { Some("none") => 2, Some("mates") => 1, _ => 0 }.max(if e.kid { 1 } else { 0 });
    if let Some(m) = user["petLvs"].as_object() {
        e.rec.pet_lvs = m.iter().filter_map(|(k, v)| v.as_f64().map(|l| (k.clone(), l))).collect();
    }
    if let Some(a) = user["petHappy"].as_array() {
        e.rec.pet_happy = a.iter().filter_map(|x| x.as_str().map(String::from)).collect();
    }
}

/// a WebTransport move's take-over (net.rs, up=1 by the handover key): the ticket is the one this seat joined with, so
/// the voice blocks World sent since (voice-block) stay; the rest as apply_user
pub fn apply_user_moved(e: &mut crate::room::msgs::PlayerExt, user: &Value) {
    let blocks = std::mem::take(&mut e.blocks);
    apply_user(e, user);
    e.blocks = blocks;
}

#[cfg(test)]
mod tests {
    #[allow(unused_imports)] use crate::ticknum::{t::*, Num, Tick};
    /// (adapt-02) inputs across a move onto WebTransport: what the old socket heard is never queued twice or out of
    /// order when the page sends it again on the session; newer ones go in as ever. Without the floor the copy of 100
    /// after 103 empties the queue of 103 (lossy.rs queue_input keeps only what is older than a number heard again)
    /// after a move back from a session: an input the session heard, sent again on the WebSocket, is
    /// played once; one the session lost is put in its place; the queue behind a copy stays; a copy of a played input
    /// with other keys does not change the keys held. Control: the same sends with no span take the copy for the newest
    #[test]
    fn moved_span_dedupes() {
        use super::*;
        let build = || {
            let mut s = Seat::new(1, 0, Some(0));
            // (the session heard 10, 11, 13, 14: 12 lost; 10 was played)
            for (q, k) in [(10u32, 1u32), (11, 1), (13, 2), (14, 3)] {
                accept_inputs(&mut s, &nl(&[(q, k)]), 100);
            }
            s.next_seq = qn(11);
            s.keys = 1;
            s.ran_seq = qn(10);
            s.queue.retain(|e| e.0 >= qn(11));
            s
        };
        let mut s = build();
        s.moved_span = qn(s.last_heard.wire());
        // (the page sends its unplayed again, in order, in the long form, then a new one)
        for (q, k) in [(10u32, 4u32), (11, 1), (12, 5), (13, 2), (14, 3), (15, 6)] {
            queue_input(&mut s, qn(q), k, 101);
        }
        assert_eq!(ql(&s.queue), vec![(11, 1), (12, 5), (13, 2), (14, 3), (15, 6)]);
        assert_eq!((s.keys, s.last_heard.wire()), (1, 15));
        // (copies again, backwards: nothing changes)
        for (q, k) in [(14u32, 3u32), (13, 2), (12, 5), (11, 1)] {
            queue_input(&mut s, qn(q), k, 102);
        }
        assert_eq!(ql(&s.queue), vec![(11, 1), (12, 5), (13, 2), (14, 3), (15, 6)]);
        // (control, the span left at 0: the copy of 11 is taken for the newest and what was queued behind it goes)
        let mut c = build();
        queue_input(&mut c, qn(11), 1, 101);
        assert_eq!(ql(&c.queue), vec![(11, 1)]);
        // (a floor from an earlier move up still drops what is at or under it)
        let mut f = build();
        f.moved_floor = qn(11);
        f.moved_span = qn(f.last_heard.wire());
        queue_input(&mut f, qn(11), 9, 101);
        queue_input(&mut f, qn(12), 5, 101);
        assert_eq!(ql(&f.queue), vec![(11, 1), (12, 5), (13, 2), (14, 3)]);
    }
    #[test]
    fn moved_floor_drops_copies() {
        use super::*;
        let mut s = Seat::new(1, 0, Some(1));
        queue_input(&mut s, qn(100), 1, 0);
        queue_input(&mut s, qn(103), 2, 0);
        let q = ql(&s.queue);
        s.moved_floor = qn(s.last_heard.wire());
        s.conn = Some(2);
        queue_input(&mut s, qn(103), 2, 0);
        queue_input(&mut s, qn(100), 1, 0);
        assert_eq!(ql(&s.queue), q, "copies change nothing");
        accept_inputs(&mut s, &nl(&[(100, 1), (103, 2)]), 0);
        assert_eq!(ql(&s.queue), q, "nor a bundle's copies");
        queue_input(&mut s, qn(105), 4, 0);
        assert_eq!(s.queue.iter().map(|x| x.0.wire()).collect::<Vec<_>>(), vec![100, 103, 105]);
        assert_eq!(s.last_heard.wire(), 105);
        // (a seat that never moved: floor 0, nothing dropped)
        let mut n = Seat::new(1, 0, Some(1));
        queue_input(&mut n, qn(1), 1, 0);
        assert_eq!(n.queue.len(), 1);
    }

    /// host.ts and room.ts addPlayer: an account under 13 shows no flag in the room, whatever World's ticket names; the
    /// same account not marked under 13 shows it (the control)
    #[test]
    fn kid_ticket_shows_no_flag() {
        let kid = serde_json::json!({ "id": 7, "name": "Kiddo", "kid": true, "flag": "US", "prestige": 2 });
        let mut e = crate::room::msgs::PlayerExt::default();
        super::apply_user(&mut e, &kid);
        assert!(e.kid);
        assert!(!e.extra.iter().any(|(k, _)| k == "flag"), "a kid's flag is dropped: {:?}", e.extra);
        assert!(e.extra.iter().any(|(k, v)| k == "prestige" && v == 2), "the rest stays");
        let mut adult = kid.clone();
        adult["kid"] = serde_json::json!(false);
        let mut a = crate::room::msgs::PlayerExt::default();
        super::apply_user(&mut a, &adult);
        assert!(a.extra.iter().any(|(k, v)| k == "flag" && v == "US"), "an adult's flag stays: {:?}", a.extra);
    }

    /// json_text writes the bytes Display wrote (what TickOut compares and sends each tick)
    #[test]
    fn json_text_is_display() {
        let base: serde_json::Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        let odd = serde_json::json!({ "s": "q\"\\ é 🙂 \u{1}\n</", "f": [0.1, -0.0, 1e300, 2.5e-7, 3.0], "n": null, "b": [true, false], "o": { "z": 1, "a": -2 } });
        for v in [base, odd, serde_json::json!([]), serde_json::json!({})] {
            assert_eq!(super::json_text(&v), v.to_string());
        }
    }

    /// players_diff writes what shared/playersWire.ts playersDiff writes, on the 60 pairs scripts/players-diff-test.ts
    /// keeps in tests/players-diff.json
    #[test]
    fn players_diff_is_the_typescript_one() {
        let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!("../tests/players-diff.json")).unwrap();
        assert_eq!(cases.len(), 60);
        for c in &cases {
            assert_eq!(super::players_diff(c["prev"].as_str().unwrap(), c["next"].as_str().unwrap()), c["diff"].as_str().unwrap());
        }
    }

    /// a page that asked for the players list as changes (`pd: 1`) puts together, after every tick's messages, the list a
    /// plain page has: through typing, joins with their init (that page's list is the room's at once), leaves and teams
    #[test]
    fn players_diff_pages_have_the_plain_list() {
        use super::*;
        use serde_json::json;
        fn apply(prev: &[Value], d: &Value) -> Vec<Value> {
            let mut by: Vec<(Value, Value)> = prev.iter().map(|p| (p["id"].clone(), p.clone())).collect();
            for e in d["s"].as_array().into_iter().flatten() {
                let (id, f) = (&e[0], e[1].as_object().unwrap());
                match by.iter_mut().find(|x| x.0 == *id) {
                    Some(x) => f.iter().for_each(|(k, v)| x.1[k.as_str()] = v.clone()),
                    None => by.push((id.clone(), e[1].clone())),
                }
            }
            for e in d["u"].as_array().into_iter().flatten() {
                if let Some(x) = by.iter_mut().find(|x| x.0 == e[0]) {
                    for k in e[1].as_array().unwrap() {
                        x.1.as_object_mut().unwrap().shift_remove(k.as_str().unwrap());
                    }
                }
            }
            let ids: Vec<Value> = d.get("ids").and_then(|v| v.as_array().cloned()).unwrap_or_else(|| prev.iter().map(|p| p["id"].clone()).collect());
            ids.iter().filter_map(|id| by.iter().find(|x| x.0 == *id).map(|x| x.1.clone())).collect()
        }
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
        base["fillTo"] = json!(2);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        let mut sent = Sent::default();
        // (two pages: plain and asking; each its list, put together from what it gets)
        let mut views = [View::default(), View { pd: true, ..Default::default() }];
        let mut lists: [Vec<Value>; 2] = [vec![], vec![]];
        let (mut diffs, mut whole) = (0, 0);
        let mut seed = 7u32;
        let mut rnd = |n: u32| {
            seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
            (seed >> 8) % n
        };
        for t in 0..3000u32 {
            if t % 5 == 0 {
                let k = rnd(room.players.len() as u32) as usize;
                room.players[k].ext.typing_at = if room.players[k].ext.typing_at == 0 { t + 1 } else { 0 };
            }
            if t % 211 == 100 && room.players.len() < 8 {
                room.add_player(&format!("J{t}"), None, Some(1 + (t % 2) as u8));
                // (the joining page's init: the page holding it has the room's list now)
                let mut init = json!({});
                let pid = room.players.last().unwrap().id;
                init_msg(&mut init, &mut room, pid, &|_: &Room| Value::Null);
                lists[(t / 211 % 2) as usize] = init["players"].as_array().unwrap().clone();
            }
            if t % 307 == 150 && room.players.len() > 3 {
                let k = rnd(room.players.len() as u32) as usize;
                room.remove_player(k);
                sent.players_dirty = true;
            }
            if t % 97 == 50 {
                let k = rnd(room.players.len() as u32) as usize;
                room.players[k].team = 3 - room.players[k].team.clamp(1, 2);
                sent.players_dirty = true;
            }
            room.step();
            let to = TickOut::make(&mut room, &mut sent, false);
            for (k, view) in views.iter_mut().enumerate() {
                let mut got: Vec<Value> = vec![];
                to.texts(&room, 1, view, &mut |m| got.push(serde_json::from_slice(m).unwrap()));
                for m in got {
                    match m["t"].as_str() {
                        Some("players") => {
                            whole += 1;
                            lists[k] = m["players"].as_array().unwrap().clone();
                        }
                        Some("pd") => {
                            diffs += 1;
                            lists[k] = apply(&lists[k], &m);
                        }
                        _ => {}
                    }
                }
            }
            assert_eq!(lists[1], lists[0], "tick {t}");
            assert_eq!(serde_json::to_string(&lists[0]).unwrap(), room.tick_players_text(), "tick {t}: the plain page's list is the room's");
        }
        assert!(diffs > 100 && whole > 100, "{diffs} changes, {whole} whole lists");
    }

    /// big-maps: one button switching 3,000 gates; its press goes out GATE_WIRE_CAP gates a tick, the rest on the next
    /// ticks, every gate's last word its state; play is not held (the room's own events have all 3,000 on the press's
    /// tick). The control: 300 gates go out in one tick, as before
    #[test]
    fn gate_wire_cap_spreads_a_mass_change() {
        use super::{Sent, TickOut};
        use crate::room::{FeatKind, Room, PHASE_PLAYING};
        use serde_json::{json, Value};
        let cap = crate::maplimits::GATE_WIRE_CAP;
        for n in [300usize, 3000] {
            let (w, h) = (130usize, 64usize);
            let mut rows: Vec<Vec<char>> = (0..h).map(|y| (0..w).map(|x| if x == 0 || y == 0 || x == w - 1 || y == h - 1 { '#' } else { '.' }).collect()).collect();
            let my = h / 2;
            (rows[my][3], rows[my][w - 4], rows[my - 2][3], rows[my - 2][w - 4]) = ('R', 'B', 'r', 'b');
            rows[my][20] = 'x';
            let mut targets = vec![];
            'fill: for y in 2..h - 2 {
                if (y as i64 - my as i64).abs() <= 3 {
                    continue;
                }
                for x in 6..w - 6 {
                    if targets.len() == n {
                        break 'fill;
                    }
                    rows[y][x] = 'g';
                    targets.push(json!([x, y]));
                }
            }
            let tiles: Vec<String> = rows.iter().map(|r| r.iter().collect()).collect();
            let map = json!({ "id": "gate-cap", "name": "gate-cap", "author": "test", "mode": "ctf", "tiles": tiles, "links": [{ "button": [20, my], "targets": targets }], "portals": [] });
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = json!(true);
            base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
            base["fillTo"] = json!(2);
            let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
            let mut sent = Sent::default();
            room.start_countdown();
            room.phase_ends = room.tick + 1;
            for _ in 0..600 {
                if room.phase == PHASE_PLAYING {
                    break;
                }
                room.step();
                TickOut::make(&mut room, &mut sent, false);
            }
            assert_eq!(room.phase, PHASE_PLAYING);
            let gates: Vec<usize> = (0..room.feats.len()).filter(|&i| room.feats[i].kind == FeatKind::Gate).collect();
            assert_eq!(gates.len(), n);
            let before: Vec<u32> = gates.iter().map(|&i| room.feats[i].s).collect();
            // (A onto the button, held there)
            let mut per_tick = vec![];
            let mut said: std::collections::HashMap<usize, u32> = Default::default();
            let mut room_saw = 0;
            for t in 0..12 {
                let hd = room.players[0].h;
                room.sim.set_transform(hd, 20.5, my as f64 + 0.5, 0.0);
                room.sim.set_velocity(hd, 0.0, 0.0);
                room.step();
                room_saw += room.tick_events().iter().filter(|e| matches!(e, crate::room::Event::Feat { i, .. } if room.feats[*i].kind == FeatKind::Gate)).count();
                let out = TickOut::make(&mut room, &mut sent, false);
                let k = out.ev.iter().filter(|(_, j)| j.starts_with("{\"k\":\"feat\"") && { let v: Value = serde_json::from_str(j).unwrap(); let i = v["i"].as_u64().unwrap() as usize; if room.feats[i].kind == FeatKind::Gate { said.insert(i, v["s"].as_u64().unwrap() as u32); true } else { false } }).count();
                per_tick.push(k);
                if t == 0 {
                    assert_eq!(room_saw, n, "the room switched every gate on the press's tick (play not held)");
                }
            }
            let after: Vec<u32> = gates.iter().map(|&i| room.feats[i].s).collect();
            assert!(before.iter().zip(&after).all(|(a, b)| a != b), "every gate switched");
            assert!(per_tick.iter().all(|&k| k <= cap), "at most {cap} a tick: {per_tick:?}");
            assert_eq!(per_tick.iter().sum::<usize>(), n, "each gate's change sent once: {per_tick:?}");
            assert!(gates.iter().all(|i| said.get(i) == Some(&room.feats[*i].s)), "each gate's last word is its state");
            if n <= cap {
                assert_eq!(per_tick[0], n, "under the cap: all on the press's tick, as before");
            } else {
                assert_eq!(&per_tick[..3], &[cap, cap, n - 2 * cap], "{per_tick:?}");
            }
            assert!(sent.gate_wait.is_empty() && sent.gate_waiting.is_empty());
        }
    }

    #[test]
    fn input_lag_after_stall() {
        use super::*;
        fn run(mode: u8, local: bool) -> (u32, u32, u32) {
            let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = serde_json::json!(true);
            base["players"] = serde_json::json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
            base["fillTo"] = serde_json::json!(2);
            let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
            let pid = room.players.iter().find(|p| p.bot.is_none()).unwrap().id;
            let mut seats = vec![Seat::new(pid, 0, Some(0))];
            seats[0].local = local;
            let (out0, out1) = if mode == 3 { (0, 0) } else { (300u32, 390u32) };
            // (the first input sets the seat's numbering; the page's lead then grows by 3, as after its first ping)
            let mut page = 1000u32;
            let (mut wire, mut keys, mut skipped) = (0u32, 1u32, 0u32);
            let mut held: Vec<(u32, u32)> = vec![];
            let mut changes: std::collections::VecDeque<(u32, u32, bool)> = Default::default();
            let (mut before, mut after) = (0u32, 0u32);
            let mut sat_seen = false;
            for i in 0..700u32 {
                if i == 1 {
                    page += 3;
                }
                let stalled = (out0..out1).contains(&i);
                if mode == 2 && i == out1 {
                    page = wire + 33;
                }
                let change = if mode == 3 { i % 41 == 0 } else { i % 10 == 0 };
                if change {
                    keys = 3 - keys;
                }
                let beat = if mode == 3 { i % 60 == 0 } else { i % 15 == 0 };
                if !(mode == 2 && stalled) && (change || beat) {
                    wire = page;
                    if stalled && mode == 0 {
                        held.push((page, keys));
                    } else if !stalled {
                        for (q, k) in held.drain(..) {
                            queue_input(&mut seats[0], qn(q), k, room.tick);
                        }
                        queue_input(&mut seats[0], qn(page), keys, room.tick);
                    }
                    if change && ((100..290).contains(&i) || (450..560).contains(&i)) {
                        changes.push_back((i, page, i < out0));
                    }
                }
                if !(mode == 2 && stalled) {
                    page += 1;
                }
                let n0 = seats[0].next_seq.wire();
                play_inputs(&mut room, &mut seats);
                if n0 != 0 && seats[0].next_seq.wire() > n0 + 1 {
                    skipped += seats[0].next_seq.wire() - n0 - 1;
                }
                sat_seen |= seats[0].sat_out.wire() > 0;
                room.step();
                keys_from_room(&room, &mut seats);
                while let Some(&(t, q, pre)) = changes.front() {
                    if seats[0].ran_seq.wire() < q {
                        break;
                    }
                    let e = i - t;
                    if pre {
                        before = before.max(e);
                    } else {
                        after = after.max(e);
                    }
                    changes.pop_front();
                }
            }
            assert!(changes.is_empty(), "every change played: {} left", changes.len());
            assert!(sat_seen, "mode {mode}: the seat sat out (the case under test happened)");
            (before, after, skipped)
        }
        for (mode, local) in [(0u8, false), (1, false), (0, true)] {
            let (b, a, sk) = run(mode, local);
            assert_eq!(b, 3, "mode {mode} local {local}: the echo before the stall is the page's lead");
            assert!(a <= b + CATCH_SPARE.wire(), "mode {mode} local {local}: echo {a} ticks after the stall against {b} before (skipped {sk})");
            assert!(sk >= 55, "mode {mode} local {local}: the seat caught up ({sk} ticks skipped)");
        }
        let (b, a, sk) = run(2, false);
        assert!(b == 3 && a <= b && sk == 0, "a page that froze itself: nothing skipped (echo {b} then {a}, skipped {sk})");
        for local in [false, true] {
            let (_, _, sk) = run(3, local);
            assert_eq!(sk, 0, "a page that sends key changes only (local {local}): its idles are no stall, nothing skipped");
        }
        let (_, _, sk) = run(1, true);
        assert_eq!(sk, 0, "a local seat: a silence with nothing held back is the page's, nothing skipped");
    }

    #[test]
    fn heartbeat_survives_loss() {
        use super::*;
        fn run(burst: u32, gap: u32) -> (i64, u32) {
            let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["isPrivate"] = serde_json::json!(true);
            base["players"] = serde_json::json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
            base["fillTo"] = serde_json::json!(2);
            let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
            let pid = room.players.iter().find(|p| p.bot.is_none()).unwrap().id;
            let mut seats = vec![Seat::new(pid, 0, Some(0))];
            let (a0, a1) = (300u32, 300 + burst);
            let (b0, b1) = (a1 + gap, a1 + gap + 100);
            let mut skipped = 0u32;
            for i in 0..700u32 {
                // (the page's number for this tick: its first input sets the seat's numbering, then 3 ahead)
                let seq = 1000 + i + if i > 0 { 3 } else { 0 };
                let lost = (a0..a1).contains(&i) || (b0..b1).contains(&i);
                if (i == 0 || seq % 2 == 0) && !lost {
                    let s = &mut seats[0];
                    if i == 0 { queue_input(s, qn(seq), 1, room.tick) } else { accept_inputs(s, &nl(&[(1000, 1), (seq, 1)]), room.tick) }
                }
                let n0 = seats[0].next_seq.wire();
                play_inputs(&mut room, &mut seats);
                if n0 != 0 && seats[0].next_seq.wire() > n0 + 1 {
                    skipped += seats[0].next_seq.wire() - n0 - 1;
                }
            }
            (seats[0].last_heard.wire() as i64 - seats[0].next_seq.wire() as i64, skipped)
        }
        let mut kept = vec![];
        for burst in [16u32, 20, 24, 29] {
            for gap in [0u32, 2, 4, 6, 8, 10, 12, 14, 16, 20, 24, 30, 36, 39] {
                let (backlog, sk) = run(burst, gap);
                if backlog > 3 + CATCH_SPARE.wire() as i64 + 1 {
                    kept.push(format!("burst {burst} gap {gap}: backlog {backlog}, skipped {sk}"));
                }
            }
        }
        assert!(kept.is_empty(), "the outage after a loss burst was not caught up in {} of 56 cases: {:?}", kept.len(), kept);
    }

    /// The scoreboard on demand (sb-demand): a page that never says `sb` gets every second as before, and one at rate 1
    /// the same bytes; rate 10 the second its ball id picks of every ten, rate 0 none; a rise (the board opened) sends
    /// at once and an end sends to every page not at rate 1; every scoreboard a page gets puts its rows back to the
    /// room's rows that tick, after any gap (nothing stale); an `sb` message from a page that never said `sb` in its
    /// hello changes nothing and is no sign of activity
    #[test]
    fn sb_demand_rates() {
        use super::*;
        use serde_json::json;
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
        base["fillTo"] = json!(2);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        let mut sent = Sent::default();
        let mut ping = crate::pingsplit::PingSplit::default();
        let mut keys = 0u64;
        let clock = || 0.0;
        let cx = TextCtx { name: "sb-test", clock: &clock, wt: &|| None };
        // (0: changes, never says sb; 1: sb at 1; 2: sb at 10; 3: sb at 0, opens at 700, closes at 1000; 4: sb at 0
        // without changes (whole rows), opens at 700; 5: sb at 0, opens at 1120, closes at 1121, opens again at 1122
        // (one send off the schedule a second); 6: sb at 0, opens at 1360 and says its hello again in the same tick)
        let h0 = json!({"t":"wire","v":4,"sd":1,"sb":1,"se":0});
        let hellos = [json!({"t":"wire","v":4,"sd":1}), json!({"t":"wire","v":4,"sd":1,"sb":1,"se":1}), json!({"t":"wire","v":4,"sd":1,"sb":1,"se":10}), h0.clone(), json!({"t":"wire","v":4,"sb":1,"se":0}), h0.clone(), h0.clone()];
        let mut views: Vec<View> = (0..hellos.len()).map(|_| View::default()).collect();
        for (k, h) in hellos.iter().enumerate() {
            let a = on_text(h, 1, &mut views[k], &mut room, &mut ping, &mut keys, &cx).unwrap();
            assert_eq!(a.contains("\"sb\":1"), k > 0, "the answer says sb only to a page that did: {a}");
        }
        let mut streams: Vec<Vec<(u32, String)>> = vec![vec![]; hellos.len()];
        let mut rows: Vec<HashMap<i64, Vec<Value>>> = vec![HashMap::new(); hellos.len()];
        let mut say = |room: &mut Room, views: &mut Vec<View>, k: usize, m: Value| on_text(&m, 1, &mut views[k], room, &mut ping, &mut keys, &cx);
        let mut stale = vec![];
        // (the room's tick at each turn of the loop)
        let mut at: Vec<u32> = vec![];
        for t in 0..1500u32 {
            match t {
                700 => {
                    say(&mut room, &mut views, 3, json!({"t":"sb","e":1}));
                    say(&mut room, &mut views, 4, json!({"t":"sb","e":1}));
                }
                1000 => {
                    say(&mut room, &mut views, 3, json!({"t":"sb","e":0}));
                    say(&mut room, &mut views, 1, json!({"t":"sb","e":1}));
                    let i = room.index_of(1).unwrap();
                    let was = room.players[i].ext.last_active;
                    say(&mut room, &mut views, 0, json!({"t":"sb","e":1}));
                    assert!(views[0].sbe.is_none() && !views[0].sb_due && room.players[i].ext.last_active == was, "an sb message from a page that never said sb changed something");
                }
                1120 | 1122 => {
                    say(&mut room, &mut views, 5, json!({"t":"sb","e":1}));
                }
                1121 => {
                    say(&mut room, &mut views, 5, json!({"t":"sb","e":0}));
                }
                1360 => {
                    say(&mut room, &mut views, 6, json!({"t":"sb","e":1}));
                    let h = json!({"t":"wire","v":4,"sd":1,"sb":1,"se":1});
                    say(&mut room, &mut views, 6, h);
                }
                _ => {}
            }
            room.step();
            if t == 1210 {
                room.end_out = Some("{\"t\":\"end\"}".into());
            }
            let to = TickOut::make(&mut room, &mut sent, false);
            at.push(to.tick);
            let now: Vec<Value> = room.tick_stats().as_array().cloned().unwrap_or_default();
            for (k, view) in views.iter_mut().enumerate() {
                let mut got: Vec<String> = vec![];
                to.texts(&room, 1, view, &mut |m| got.push(String::from_utf8(m.to_vec()).unwrap()));
                for m in got {
                    let v: Value = serde_json::from_str(&m).unwrap();
                    match v["t"].as_str() {
                        Some("statsd") => {
                            let mut next = HashMap::new();
                            for id in v["o"].as_array().unwrap() {
                                let id = id.as_i64().unwrap();
                                next.insert(id, rows[k].get(&id).cloned().unwrap_or_else(|| vec![json!(id)]));
                            }
                            for d in v["d"].as_array().unwrap() {
                                let d = d.as_array().unwrap();
                                let r = next.get_mut(&d[0].as_i64().unwrap()).unwrap();
                                for c in d[1..].chunks(2) {
                                    let i = c[0].as_u64().unwrap() as usize;
                                    if r.len() <= i {
                                        r.resize(i + 1, Value::Null);
                                    }
                                    r[i] = c[1].clone();
                                }
                            }
                            rows[k] = next;
                        }
                        Some("stats") => rows[k] = v["s"].as_array().unwrap().iter().map(|r| (r[0].as_i64().unwrap(), r.as_array().unwrap().clone())).collect(),
                        _ => continue,
                    }
                    let want: HashMap<i64, Vec<Value>> = now.iter().map(|r| (r[0].as_i64().unwrap(), r.as_array().unwrap().clone())).collect();
                    if rows[k] != want {
                        stale.push((k, t));
                    }
                    streams[k].push((to.tick, m));
                }
            }
        }
        assert!(stale.is_empty(), "a page's rows after a scoreboard were not the room's: {stale:?}");
        let ticks = |k: usize| streams[k].iter().map(|x| x.0).collect::<Vec<_>>();
        let every: Vec<u32> = at.iter().copied().filter(|t| t % 60 == 0).collect();
        let (open, close, end) = (at[700], at[1000], at[1210]);
        assert!(every.len() >= 24 && end % 60 != 0 && open % 60 != 0, "the schedule: {every:?}, open {open}, end {end}");
        assert_eq!(ticks(0), every, "a page that never said sb: every second");
        assert_eq!(streams[1], streams[0], "rate 1: the same bytes as a page that never said sb");
        let mut two: Vec<u32> = every.iter().copied().filter(|t| (t / 60 + 1) % 10 == 0).collect();
        two.push(end);
        two.sort();
        assert!(two.len() >= 3, "rate 10 has at least two of its seconds here: {two:?}");
        assert_eq!(ticks(2), two, "rate 10: its second of every ten, and the end");
        let mut three: Vec<u32> = vec![open];
        three.extend(every.iter().filter(|&&t| t > open && t < close));
        three.push(end);
        assert_eq!(ticks(3), three, "rate 0: none; opened: at once, then every second; closed: none; the end");
        assert!(streams[4][0].0 == open && streams[4][0].1.starts_with("{\"t\":\"stats\""), "an open without changes gets whole rows: {:?}", streams[4].first());
        assert!(streams[3][0].1.starts_with("{\"t\":\"statsd\""), "an open with changes gets changes");
        assert!(views[1].sbe == Some(1) && views[3].sbe == Some(0));
        // (abuse bound: rises faster than one a second get one send off the schedule; the rest wait for the schedule)
        assert!(at[1120] % 60 != 0 && at[1360] % 60 != 0, "the opens are off the schedule: {} {}", at[1120], at[1360]);
        let off5: Vec<u32> = ticks(5).into_iter().filter(|t| t % 60 != 0).collect();
        assert!(off5.first() == Some(&at[1120]) && off5.len() <= 2 && off5.windows(2).all(|w| w[1] - w[0] >= 60), "rate 0 opened, closed and opened again within a second: one send off the schedule a second: {off5:?} from {}", at[1120]);
        assert!(ticks(5).iter().any(|&t| t > at[1122] && t % 60 == 0), "opened again: the schedule's seconds");
        // (a re-hello in the tick of an open keeps the send the open owes)
        assert_eq!(ticks(6), vec![end, at[1360]].into_iter().chain(every.iter().copied().filter(|&t| t > at[1360])).collect::<Vec<_>>(), "rate 0: the end; opened with a re-hello: at once, then every second");
    }

    #[test]
    fn sb_open_in_a_pause() {
        use super::*;
        use serde_json::json;
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }]);
        base["fillTo"] = json!(2);
        let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
        let mut sent = Sent::default();
        let mut ping = crate::pingsplit::PingSplit::default();
        let mut keys = 0u64;
        let clock = || 0.0;
        let cx = TextCtx { name: "sb-pause", clock: &clock, wt: &|| None };
        let mut view = View::default();
        on_text(&json!({"t":"wire","v":4,"sd":1,"sb":1,"se":0}), 1, &mut view, &mut room, &mut ping, &mut keys, &cx).unwrap();
        // (steps 0..300 play, 300..800 paused, then play; at pause steps 10 open, 12 close, 100 a player joins, 150 open
        // (fresh rows, the joiner in them), 200 close, 201 open (51 steps after 150's send: waits to 210), 230 close,
        // 231 open (waits to 270); rate 0 otherwise, so no send after 270 until the next open)
        let (p0, p1) = (300u32, 800u32);
        let mut got: Vec<(u32, Vec<Value>, bool)> = vec![];
        let mut rows: Vec<Value> = vec![];
        for t in 0..900u32 {
            let held = (p0..p1).contains(&t);
            let e = match t.wrapping_sub(p0) {
                10 | 150 | 201 | 231 => Some(1),
                12 | 200 | 230 => Some(0),
                _ => None,
            };
            if let Some(e) = e {
                on_text(&json!({"t":"sb","e":e}), 1, &mut view, &mut room, &mut ping, &mut keys, &cx);
            }
            if t == p0 + 100 {
                room.join("C", None, Some(1), None, false).unwrap();
            }
            if !held {
                room.step();
            }
            let to = TickOut::make(&mut room, &mut sent, held);
            let now: Vec<Value> = room.tick_stats().as_array().cloned().unwrap_or_default();
            to.texts(&room, 1, &mut view, &mut |m| {
                let v: Value = serde_json::from_slice(m).unwrap();
                match v["t"].as_str() {
                    Some("stats") => rows = v["s"].as_array().unwrap().clone(),
                    Some("statsd") => {
                        let mut next = vec![];
                        for id in v["o"].as_array().map(|o| o.iter().map(|x| x.as_i64().unwrap()).collect::<Vec<_>>()).unwrap_or_else(|| rows.iter().map(|r| r[0].as_i64().unwrap()).collect()) {
                            next.push(rows.iter().find(|r| r[0].as_i64() == Some(id)).cloned().unwrap_or_else(|| json!([id])));
                        }
                        for d in v["d"].as_array().unwrap() {
                            let d = d.as_array().unwrap();
                            let r = next.iter_mut().find(|r| r[0] == d[0]).unwrap().as_array_mut().unwrap();
                            for c in d[1..].chunks(2) {
                                let i = c[0].as_u64().unwrap() as usize;
                                if r.len() <= i {
                                    r.resize(i + 1, Value::Null);
                                }
                                r[i] = c[1].clone();
                            }
                        }
                        rows = next;
                    }
                    _ => return,
                }
                got.push((t, rows.clone(), rows == now));
            });
        }
        let at = |s: u32| p0 + s;
        let paused: Vec<u32> = got.iter().filter(|g| (p0..p1).contains(&g.0)).map(|g| g.0).collect();
        assert_eq!(paused, vec![at(10), at(150), at(210), at(270)], "opens in a pause: at once, then at most one a second (counted in steps), never otherwise");
        assert!(got.iter().all(|g| g.2), "every send's rows are the room's");
        let c = got.iter().find(|g| g.0 == at(150)).unwrap();
        assert_eq!(c.1.len(), 3, "the second open in the pause shows the player who joined in it");
    }

    /// stats_diff_secs as it was before the rows were shared (each page its own map of every row's cells
    /// by id, as stats_diff): the reference the two tests below compare with
    fn stats_diff_secs_copy(rows: &serde_json::Value, had: &mut std::collections::HashMap<i64, Vec<serde_json::Value>>, sp: &mut super::SecsWire, g: u32) -> String {
        use super::{secs_full, whole, SECS_CELL};
        use serde_json::Value;
        let rows = rows.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
        let id = |r: &Value| r[0].as_i64().unwrap_or(-1);
        let mut d: Vec<Value> = vec![];
        for r in rows {
            let cells = r.as_array().map(|a| a.as_slice()).unwrap_or(&[]);
            let was = had.get(&id(r));
            let old = whole(was.and_then(|w| w.get(SECS_CELL)));
            let pred = old.map(|n| n + sp.step.get(&id(r)).copied().unwrap_or(1.0) * g as f64);
            let mut c = vec![r[0].clone()];
            for (i, v) in cells.iter().enumerate().skip(1) {
                let same = match (was, pred) {
                    (None, _) => false,
                    (Some(_), Some(p)) if i == SECS_CELL => v.as_f64() == Some(p),
                    (Some(w), _) => w.get(i) == Some(v),
                };
                if !same {
                    c.push(i.into());
                    c.push(v.clone());
                }
            }
            let new = whole(cells.get(SECS_CELL));
            if secs_full(&c) {
                sp.step.insert(id(r), 1.0);
            } else if let (Some(a), Some(b), true) = (old, new, g >= 1) {
                if b - a == 0.0 {
                    sp.step.insert(id(r), 0.0);
                } else if b - a == g as f64 {
                    sp.step.insert(id(r), 1.0);
                }
            }
            if c.len() > 1 {
                d.push(Value::Array(c));
            }
        }
        had.clear();
        for r in rows {
            had.insert(id(r), r.as_array().cloned().unwrap_or_default());
        }
        sp.step.retain(|k, _| had.contains_key(k));
        let o: Vec<Value> = rows.iter().map(|r| r[0].clone()).collect();
        let gap = if g == 1 { String::new() } else { format!(",\"g\":{g}") };
        if sp.o.as_ref() == Some(&o) {
            format!("{{\"t\":\"statsp\"{gap},\"d\":{}}}", Value::Array(d))
        } else {
            let s = format!("{{\"t\":\"statsp\"{gap},\"o\":{},\"d\":{}}}", Value::Array(o.clone()), Value::Array(d));
            sp.o = Some(o);
            s
        }
    }

    /// stats_diff_text and stats_diff_secs against the rows a page was last sent (shared) write, message by message, what the
    /// per-page copies wrote, and leave the same steps: rows changing, added, gone, reordered, a repeated id, a row that
    /// is not a list, an empty scoreboard, seconds played moving by 0, 1, a jump or back to 0; pages starting at
    /// different seconds and skipping seconds, statsp's g 0, 1, the gap or anything up to 60
    #[test]
    fn stats_diff_shared_rows_is_the_copy() {
        use super::*;
        use serde_json::json;
        let mut seed = 11u32;
        let mut rnd = |n: u32| {
            seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
            (seed >> 8) % n
        };
        let mk = |id: u32| Value::Array([json!(id), json!("n")].into_iter().chain((2..16).map(|_| json!(0))).collect());
        let mut rows: Vec<Value> = (1..=6).map(mk).collect();
        // (each page: its copy, its shared rows, its steps in each, the second it last got rows)
        struct Page {
            copy: HashMap<i64, Vec<Value>>,
            had: Rc<Value>,
            sp: Option<(SecsWire, SecsWire)>,
            last: u32,
        }
        let mut pages: Vec<Page> = vec![];
        let (mut same, mut sp_same) = (0, 0);
        for t in 0..4000u32 {
            for r in rows.iter_mut().filter_map(|r| r.as_array_mut()).filter(|r| r.len() > SECS_CELL) {
                let s = r[SECS_CELL].as_u64().unwrap_or(0);
                r[SECS_CELL] = json!(match rnd(10) { 0..=5 => s + 1, 6 | 7 => s, 8 => s + rnd(5) as u64, _ => 0 });
            }
            for _ in 0..rnd(4) {
                let k = rnd(rows.len().max(1) as u32) as usize;
                if let Some(r) = rows.get_mut(k).and_then(|r| r.as_array_mut()) {
                    let c = 1 + rnd(r.len() as u32 - 1) as usize;
                    r[c] = match rnd(4) { 0 => json!(rnd(9)), 1 => json!(format!("s{}", rnd(5))), 2 => json!(rnd(3) as f64 / 2.0), _ => json!(rnd(2) == 0) };
                }
            }
            match rnd(40) {
                0 if rows.len() < 12 => rows.push(mk(100 + t)),
                1 if !rows.is_empty() => {
                    let k = rnd(rows.len() as u32) as usize;
                    rows.remove(k);
                }
                2 if rows.len() > 1 => {
                    let last = rows.len() - 1;
                    rows.swap(0, last);
                }
                3 if !rows.is_empty() => {
                    // (a repeated id whose cells differ: a page's earlier cells are the last row with the id)
                    let mut c = rows[0].clone();
                    if let Some(a) = c.as_array_mut().filter(|a| a.len() > 2) {
                        a[2] = json!(format!("again{t}"));
                    }
                    rows.push(c);
                }
                4 => rows.push(json!("not a row")),
                6 if t % 7 == 0 => rows.clear(),
                _ => {}
            }
            if t % 50 == 0 && pages.len() < 8 {
                pages.push(Page { copy: HashMap::new(), had: Rc::default(), sp: (pages.len() % 2 == 1).then(Default::default), last: t });
            }
            let now = Rc::new(Value::Array(rows.clone()));
            for p in pages.iter_mut() {
                if rnd(3) == 0 {
                    continue;
                }
                let g = match rnd(5) { 0 => 0, 1 => t - p.last, 2 => rnd(61), _ => 1 };
                p.last = t;
                match p.sp.as_mut() {
                    Some((a, b)) => {
                        let want = stats_diff_secs_copy(&now, &mut p.copy, a, g);
                        assert_eq!(stats_diff_secs(&now, &mut p.had, b, g), want, "second {t}, g {g}");
                        assert!(a.step == b.step && a.o == b.o, "second {t}: the steps differ");
                        sp_same += 1;
                    }
                    None => {
                        assert_eq!(stats_diff_text(&now, &p.had), stats_diff(&now, &mut p.copy), "second {t}");
                        p.had = now.clone();
                    }
                }
                assert!(Rc::ptr_eq(&p.had, &now));
                same += 1;
            }
            rows.retain(|r| r.is_array());
            let mut seen = vec![];
            rows.retain(|r| {
                let i = r[0].as_i64().unwrap_or(-1);
                let keep = !seen.contains(&i);
                seen.push(i);
                keep
            });
        }
        assert!(same > 15_000 && sp_same > 7_000, "{same} compared, {sp_same} statsp");
    }

    /// TickOut: every page's scoreboard changes, on the schedule and off it (a board opened, the end), are what the
    /// per-page copies made for it (statsd and statsp, rates 1, 10 and 0, pages without sb, pages joining late); a page
    /// sent rows holds the room's rows of that tick, not a copy; pages that had the same rows get one statsd made for them
    #[test]
    fn stats_diff_made_once_per_rows_had() {
        use super::*;
        use serde_json::json;
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["isPrivate"] = json!(true);
        base["players"] = json!([{ "name": "A", "team": 1 }, { "name": "B", "team": 2 }, { "name": "C", "team": 1 }]);
        base["fillTo"] = json!(3);
        let mut room = Room::from_map(&map, &base, &[1, 2, 3]).expect("map engine");
        let mut sent = Sent::default();
        let mut ping = crate::pingsplit::PingSplit::default();
        let mut keys = 0u64;
        let clock = || 0.0;
        let cx = TextCtx { name: "sd-share-test", clock: &clock, wt: &|| None };
        let kinds = [
            json!({"t":"wire","v":4,"sd":1}),
            json!({"t":"wire","v":4,"sd":1,"sb":1,"se":1}),
            json!({"t":"wire","v":4,"sd":1,"sb":1,"se":10}),
            json!({"t":"wire","v":4,"sd":1,"sb":1,"se":0}),
            json!({"t":"wire","v":4,"sd":1,"sp":1}),
            json!({"t":"wire","v":4,"sd":1,"sp":1,"sb":1,"se":10}),
            json!({"t":"wire","v":4,"sd":1,"sp":1,"sb":1,"se":0}),
        ];
        struct Page {
            view: View,
            me: u8,
            copy: HashMap<i64, Vec<Value>>,
            sp: Option<SecsWire>,
            at: Option<u32>,
            zero: bool,
        }
        let mut pages: Vec<Page> = vec![];
        let (mut checked, mut shared_ticks, mut late) = (0, 0, 0);
        for t in 0..1500u32 {
            if t % 300 == 0 {
                for (k, h) in kinds.iter().enumerate() {
                    let mut view = View::default();
                    on_text(h, 1, &mut view, &mut room, &mut ping, &mut keys, &cx).unwrap();
                    pages.push(Page { view, me: 1 + (pages.len() % 3) as u8, copy: HashMap::new(), sp: (h["sp"] == 1).then(SecsWire::default), at: None, zero: k == 3 || k == 6 });
                }
            }
            if t % 300 == 130 || t % 300 == 170 {
                let e = if t % 300 == 130 { 1 } else { 0 };
                for p in pages.iter_mut().filter(|p| p.zero) {
                    on_text(&json!({"t":"sb","e":e}), 1, &mut p.view, &mut room, &mut ping, &mut keys, &cx);
                }
            }
            if t % 90 == 45 {
                let k = (t as usize / 90) % room.players.len();
                room.players[k].team = 3 - room.players[k].team.clamp(1, 2);
                sent.players_dirty = true;
            }
            room.step();
            if t == 1210 {
                room.end_out = Some("{\"t\":\"end\"}".into());
            }
            let to = TickOut::make(&mut room, &mut sent, false);
            let mut sd_sent = 0;
            for p in pages.iter_mut() {
                let mut got: Vec<String> = vec![];
                to.texts(&room, p.me, &mut p.view, &mut |m| got.push(String::from_utf8(m.to_vec()).unwrap()));
                for m in got.iter().filter(|m| m.starts_with("{\"t\":\"statsd\"") || m.starts_with("{\"t\":\"statsp\"")) {
                    let rows = if to.stats_at.is_some() { &to.rows } else { to.rows_late.get().expect("rows built off the schedule") };
                    late += to.stats_at.is_none() as u32;
                    let g = match (p.view.sbe, p.at) {
                        (Some(_), Some(a)) => (to.tick / 60).saturating_sub(a / 60),
                        _ => 1,
                    };
                    p.at = Some(to.tick);
                    let want = match p.sp.as_mut() {
                        Some(sp) => stats_diff_secs_copy(rows, &mut p.copy, sp, g),
                        None => {
                            sd_sent += 1;
                            stats_diff(rows, &mut p.copy)
                        }
                    };
                    assert_eq!(*m, want, "tick {t}");
                    assert!(Rc::ptr_eq(p.view.sd.as_ref().unwrap(), rows), "tick {t}: the page holds the room's rows, not a copy");
                    checked += 1;
                }
            }
            let made = to.sd_memo.borrow().len();
            assert!(made <= sd_sent, "tick {t}: {made} made for {sd_sent} pages");
            shared_ticks += (made < sd_sent) as u32;
        }
        assert!(checked >= 250 && shared_ticks >= 20 && late >= 10, "{checked} checked, {shared_ticks} ticks shared, {late} off the schedule");
    }
}
