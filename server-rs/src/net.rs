//! `tb-rooms serve`: the room server. One thread, one event loop (mio), every room stepped at 60 Hz on one clock, as
//! host.ts does on Node. WebSockets by hand (the handshake, frames in and out). Each room is the flat map's room
//! (room.rs) built from the TypeScript room's setup (setup.rs). It speaks the game's wire: the ticket in the URL (signed
//! with ROOM_HOST_KEY, ticket.rs; this box's REGION only), JSON hello/ping/pong, binary inputs (classic and short), and
//! snapshots as classic bodies or wire 2/4 frames, coded once per room for every socket on the same base.
//! A socket closed without a goodbye holds its seat; the same account or browser id back (a reconnect, a second tab)
//! takes its ball over; an account is in one game at a time (the others here dropped, World told: 'seat'; World's
//! /__host/evict and /__host/mute with the host key). The guard (guard.rs), the box's room limit and several processes
//! on one box (boxinfo.rs).
use tb_room::sendprof as sp;
use crate::room::Room;
use crate::session::{Seat, TickOut};
use crate::setup::Setup;
use crate::wire;
use mio::net::{TcpListener, TcpStream};
use mio::{Events, Interest, Poll, Token};
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::io::{ErrorKind, Read, Write};
use std::time::{Duration, Instant};
// (replay-keep: every game's replay recorded here and sent to World; here so the browser's room never has it: room-wasm)
#[path = "replaykeep.rs"]
mod replaykeep;
#[path = "stream.rs"]
mod stream;
#[cfg(test)]
#[path = "stream_fuzz.rs"]
mod stream_fuzz;
#[cfg(test)]
#[path = "tick_stream_tests.rs"]
mod tick_stream_tests;
#[cfg(test)]
#[path = "tick_stream_fuzz.rs"]
mod tick_stream_fuzz;

const TICK: Duration = Duration::from_nanos(16_666_667);
const LISTEN: Token = Token(usize::MAX);
/// (game-tls: the TLS listener's thread has connections for this loop, gametls.rs)
#[cfg(feature = "game-tls")]
const TLS_WAKE: Token = Token(usize::MAX - 1);
/// the wt thread's wake: WebTransport sessions' messages came up by their pipes (wt.rs up_due)
const WT_UP_WAKE: Token = Token(usize::MAX - 2);
const MAX_OUT: usize = 1 << 20;
/// a room closes this long after its last person left (room.ts removePlayer: 20 s for a public one, just past a page
/// reload; 30 s for a private game)
const EMPTY_CLOSE_S: u64 = 20;
const EMPTY_CLOSE_PRIVATE_S: u64 = 30;
/// (a group playtest waits 10 minutes while everyone's back in the editor, room.ts)
const EMPTY_CLOSE_PLAYTEST_S: u64 = 600;

struct Conn {
    sock: TcpStream,
    rbuf: Vec<u8>,
    out: Vec<u8>,
    ws: bool,
    closing: bool,
    /// its room: the slot and the slot's generation (RoomRef, live)
    room: Option<RoomRef>,
    seat: usize,
    /// what the page asked of its snapshots (its wire hello, acked deltas, a snapshot rate: session.rs View)
    view: crate::session::View,
    /// the socket said readable (or is new) since a read last found it empty. A WebTransport session's socket with its
    /// pipe is read only then: its messages come up by the pipe, and a read of the empty socket is a system call for
    /// nothing (kpath-02; mio's readiness is edge-triggered, so new bytes or a close always bring an event that sets it)
    sock_rd: bool,
    writable_armed: bool,
    /// the socket's peer address, the address the guard counted it under (admitted: counted till it closes), when it
    /// came, its message budget once joined (guard.rs)
    peer: String,
    gip: String,
    admitted: bool,
    born: Instant,
    budget: Option<crate::guard::Budget>,
    rd: crate::guard::ReadBudget,
    late: bool,
    hup: bool,
    /// (well past its wakes: out of the loop's poll, read at its turn among the late ones until it is put back)
    parked: bool,
    parked_at: f64,
    full: bool,
    over: Option<f64>,
    woke: u32,
    serial: u64,
    pre: bool,
    hscan: usize,
    /// the page closed its side (end of stream); this side's close under way since (a lingering close: what the page
    /// sent meanwhile is read and dropped, so the last messages reach it rather than a reset); done with its room
    eof: bool,
    linger: Option<Instant>,
    detached: bool,
    /// a WebTransport session's socket that came by a handover key (ticket.rs WtKeys): the WebSocket the key was given
    /// to. Its move is for that socket's seat and no other (join_ws)
    handed: Option<crate::ticket::SockId>,
    /// a WebSocket that joined with a signed ticket while WebTransport listens and was given no handover key (the key
    /// store full, no random source, a ticket that has run out: a page back from a roll): it is not offered
    /// WebTransport, since without a key its session would be opened and then refused (ticket.rs TicketUses)
    no_wt: bool,
    /// (adapt-02, ticket.rs MoveKeys) a joined WebSocket's raw ticket while WebTransport listens, for the move key it
    /// may ask for (`{t:'wtmk'}`), and how many it asked; a session that came by a move key: what the key was issued to
    mv_raw: Option<Box<str>>,
    mv_asked: u8,
    mv_to: Option<crate::ticket::MoveFor>,
    /// a connection given a move's seat that has not yet said `{t:'sw'}` (session.rs Seat.moving):
    /// since when, and whether it is the move back (a WebSocket). Until then it is sent snapshots and nothing it
    /// sends but `sw` is read
    mv_wait: Option<(Instant, bool)>,
    /// (adapt-03) the Origin its upgrade named (a browser's WebSocket, or a session's CONNECT by wt.rs): a move key is
    /// held to the Origin of the socket that asked for it
    origin: Option<Box<str>>,
    /// (adapt-03) a session that came by a move key, before its seat: the join it will make, the key's second secret
    /// it must say as its first message (`{t:'wts', s}`), since when it waits, and (game-tls) how its socket is marked
    swait: Option<(GroupWait, String, Instant, u8)>,
    /// (tick room, stream.rs join) a join for a tick room that came mid-tick or behind waiting events: its Join event
    /// is in the room's stream, made when consumed; the socket's later bytes stay in rbuf until then
    twait: Option<(GroupWait, Option<Option<crate::room::groups::GroupSeat>>)>,
    /// (tick room) World's request naming a tick room that came mid-tick: its bytes back in rbuf, read again when its
    /// World event is consumed at the boundary
    held: bool,
    /// (tick room, stream.rs close) this socket's end is in its room's stream: nothing more is read, no second close is
    /// appended, and its slot is not given to another socket until the end is consumed (invariant 6)
    endq: bool,
    /// a WebTransport session's socket: from its upgrade on, what the room writes to it goes to
    /// the session's pipe, not to the loopback socket (flush); the socket still brings the page's messages and the close
    pipe: Option<std::sync::Arc<crate::wt::Pipe>>,
    /// bandwidth: what this socket was handed and read since its room last took the counts (nettally.rs; counted once
    /// it has a room, as host.ts meterConn)
    net: crate::nettally::SockMeter,
    /// a join waiting for World's `group-seat` (groups.rs): what it needs to go on, by its ask's number
    gwait: Option<GroupWait>,
    /// a join waiting for World's setup of its custom game (`config/<code>`, custom.rs): what it needs to go on
    cwait: Option<GroupWait>,
    /// a join to a private room waiting for World's scrim-seat (scrims.rs): what it needs to go on, the group's
    /// answer it had; and the answers so far (None: not asked; Some(None): the ask failed; Some(Some(seat)))
    kwait: Option<(GroupWait, Option<Option<crate::room::groups::GroupSeat>>)>,
    kscrim: Option<Option<Value>>,
    /// the SHA-256 of the ticket this socket joined with (the page's own, as it keeps it): a roll's swap token is bound to
    /// it (ticket.rs swap_sign)
    tk_hash: Option<[u8; 32]>,
    /// game-tls (gametls.rs): a socket the room's own TLS listener handed over, its TLS state, and how much of `out`
    /// is TLS records already (the rest is the room's output since the last flush)
    #[cfg(feature = "game-tls")]
    tls: Option<Box<rustls::ServerConnection>>,
    #[cfg(feature = "game-tls")]
    tlsm: crate::gametls::Meter,
    #[cfg(feature = "game-tls")]
    enc: usize,
    #[cfg(feature = "game-tls")]
    played: u8,
}
/// a socket's read: what the page sent (out of TLS for a socket of the room's own TLS listener)
#[inline]
fn sock_read(c: &mut Conn, buf: &mut [u8]) -> std::io::Result<usize> {
    #[cfg(feature = "game-tls")]
    if let Some(t) = c.tls.as_mut() {
        return crate::gametls::read(t, &mut c.tlsm, &mut c.sock, buf);
    }
    c.sock.read(buf)
}
fn pull(c: &mut Conn, on: bool, now: f64) -> bool {
    let _p = sp::t(sp::PULL);
    let mut buf = [0u8; 16384];
    #[cfg(feature = "game-tls")]
    let plain = c.tls.is_none();
    #[cfg(not(feature = "game-tls"))]
    let plain = true;
    let to_end = c.hup || c.parked;
    let mut more = false;
    #[cfg(feature = "game-tls")]
    c.tlsm.begin(on && !to_end, if on && c.parked { crate::guard::READ_SLOW_RECORDS } else { 0 });
    // (a pipe socket that said nothing since its last empty read: only the pipe, below; TB_WT_SKIPREAD=0 reads it anyway)
    let skip = c.pipe.is_some() && !c.sock_rd && !to_end && c.linger.is_none() && skip_read();
    while !skip {
        if on && c.ws && c.linger.is_none() && !c.rd.may_read(now) {
            READS.with(|r| r.borrow_mut().held += 1);
            more = true;
            break;
        }
        match sock_read(c, &mut buf) {
            Ok(0) => {
                // (r2 P1-1: a WebTransport pipe socket's end comes after the page's last messages, which wait in its
                // pipe: it closes once they are read and handled, read_and_handle; wt.rs session)
                if c.pipe.is_none() || c.linger.is_some() {
                    c.closing = true;
                }
                c.eof = true;
                break;
            }
            // (a lingering close: dropped unread)
            Ok(_) if c.linger.is_some() => {}
            Ok(n) => {
                c.rbuf.extend_from_slice(&buf[..n]);
                if on {
                    c.rd.took(n);
                    if plain && n < buf.len() && !to_end {
                        break;
                    }
                }
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => break,
            Err(_) => {
                c.closing = true;
                break;
            }
        }
    }
    // (read to empty, closed or broken: false; left with bytes by the read limits: true, the late list reads it again)
    if !skip {
        c.sock_rd = more;
    }
    // (a WebTransport session's messages up, by its pipe: whole frames in the order they came, read under the same
    // limits as the socket's bytes, after them: the socket carries none once the pipe is read, wt.rs Pipe::push_up)
    if let Some(p) = c.pipe.as_ref() {
        if c.linger.is_some() {
            p.drop_up();
        } else if !more {
            // (as the socket was read: UP_TAKE bytes a time while its read limits allow; the rest waits, late list)
            loop {
                if on && c.ws && !c.rd.may_read(now) {
                    if p.up_waiting() {
                        READS.with(|r| r.borrow_mut().held += 1);
                        more = true;
                    }
                    break;
                }
                let n = p.take_up(&mut c.rbuf, crate::wt::UP_TAKE);
                if on && n > 0 {
                    c.rd.took(n);
                }
                if n < crate::wt::UP_TAKE {
                    break;
                }
            }
        }
    }
    let woke = std::mem::take(&mut c.woke).max(1);
    #[cfg(feature = "game-tls")]
    if on && !plain && c.tlsm.turn_recs > woke {
        c.rd.charge((c.tlsm.turn_recs - woke) as f64);
    }
    let _ = woke;
    #[cfg(feature = "game-tls")]
    let cut = !plain && c.tlsm.cut();
    #[cfg(not(feature = "game-tls"))]
    let cut = false;
    c.full = on && (more || cut);
    more
}
/// a WebTransport pipe socket is read only after it said readable (kpath-02); TB_WT_SKIPREAD=0: read every turn, as before
fn skip_read() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("TB_WT_SKIPREAD").as_deref() != Ok("0"))
}
fn next_serial() -> u64 {
    static N: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
}
fn late_due(entry_serial: u64, now: Option<(bool, u64)>) -> bool {
    now.map_or(false, |(late, serial)| late && serial == entry_serial)
}
fn past_allowance(c: &mut Conn, now: f64) -> bool {
    c.parked || c.full || c.rd.owing(now)
}
#[derive(Default)]
struct Reads {
    now: u64,
    late: u64,
    tick: u64,
    held: u64,
    parked: u64,
    closed: u64,
    closed_min: u64,
    parked_now: u64,
    over_now: u64,
    tcp_mem: Option<[u64; 4]>,
}
fn tcp_mem(sockstat: Option<String>, marks: Option<String>) -> Option<[u64; 4]> {
    let st = sockstat?;
    let line = st.lines().find(|l| l.starts_with("TCP:"))?;
    let w: Vec<&str> = line.split_whitespace().collect();
    let used = w.iter().position(|x| *x == "mem").and_then(|i| w.get(i + 1)).and_then(|v| v.parse().ok())?;
    let m: Vec<u64> = marks?.split_whitespace().filter_map(|v| v.parse().ok()).collect();
    (m.len() == 3).then(|| [used, m[0], m[1], m[2]])
}
#[derive(Default)]
struct HeadCounts {
    late: u64,
    full_ip: u64,
    full_all: u64,
    stale: u64,
}
thread_local! {
    static READS: std::cell::RefCell<Reads> = std::cell::RefCell::new(Reads::default());
    static HEADS: std::cell::RefCell<crate::guard::Heads> = std::cell::RefCell::new(crate::guard::Heads::default());
    static HEADN: std::cell::RefCell<HeadCounts> = std::cell::RefCell::new(HeadCounts::default());
}
fn heads_done(c: &mut Conn) {
    if c.pre {
        c.pre = false;
        HEADS.with(|h| h.borrow_mut().done(&c.peer));
        // (a joined socket starts with a whole allowance)
        c.rd = crate::guard::ReadBudget::new(now_ms());
    }
}
fn read_limits(get: impl Fn(&str) -> Option<String>) -> (bool, Option<Duration>) {
    let on = get("TB_READ_LIMITS").map_or(true, |v| v != "0");
    let us = get("TB_READ_PACE_US").and_then(|v| v.parse::<u64>().ok()).unwrap_or(crate::guard::READ_PACE_US).min(1_000_000);
    (on, (on && us > 0).then(|| Duration::from_micros(us)))
}
/// (tests and measurements only, not a switch for a server: how long a socket may stay past its allowance, guard.rs
/// READ_OVER_MS, 1 to 60 s)
fn read_over_ms() -> f64 {
    std::env::var("TB_READ_OVER_MS").ok().and_then(|v| v.parse::<f64>().ok()).filter(|v| (1000.0..=60_000.0).contains(v)).unwrap_or(crate::guard::READ_OVER_MS)
}
/// (measurements only, not a switch for a server: every how many ticks a socket well past its wakes is read)
fn read_slow_ticks() -> u64 {
    std::env::var("TB_READ_SLOW_TICKS").ok().and_then(|v| v.parse::<u64>().ok()).filter(|v| (1..=60).contains(v)).unwrap_or(crate::guard::READ_SLOW_TICKS)
}
/// game-tls: after a socket's reads, what TLS itself has to answer (an alert, a key update) joins its output
#[cfg(feature = "game-tls")]
fn tls_after_read(c: &mut Conn) {
    if let Some(t) = c.tls.as_mut() {
        if t.wants_write() && !crate::gametls::seal(t, &mut c.out, &mut c.enc) {
            c.closing = true;
        }
    }
}
/// game-tls: the connections the TLS listener's thread passed (handshake done, request head checked there): each a
/// socket of this loop from here, its head handled as one read from the front would be
#[cfg(feature = "game-tls")]
#[allow(clippy::too_many_arguments)]
fn tls_adopt(rx: &std::sync::mpsc::Receiver<crate::gametls::Handed>, conns: &mut Vec<Option<Conn>>, free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    while let Ok(mut h) = rx.try_recv() {
        let id = free.pop().unwrap_or_else(|| { conns.push(None); conns.len() - 1 });
        if poll.registry().register(&mut h.sock, Token(id), Interest::READABLE).is_err() {
            free.push(id);
            continue;
        }
        crate::gametls::adopt(&mut h.tls);
        conns[id] = Some(Conn { sock: h.sock, rbuf: h.head, out: vec![], ws: false, closing: false, room: None, seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer: h.peer, gip: String::new(), admitted: false, born: Instant::now(), budget: None, rd: crate::guard::ReadBudget::new(now_ms()), late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial: next_serial(), pre: false, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, tls: Some(h.tls), tlsm: h.meter, enc: 0, played: 0 });
        let res = crate::panics::catch(|| {
            // (what came after the head, already read into TLS's buffers: no event will come for it)
            let mut buf = [0u8; 16384];
            loop {
                let Some(c) = conns[id].as_mut() else { break };
                match sock_read(c, &mut buf) {
                    Ok(0) => {
                        c.closing = true;
                        c.eof = true;
                        break;
                    }
                    Ok(n) => c.rbuf.extend_from_slice(&buf[..n]),
                    Err(e) if e.kind() == ErrorKind::WouldBlock => break,
                    Err(_) => {
                        c.closing = true;
                        break;
                    }
                }
            }
            if let Some(c) = conns[id].as_mut() {
                tls_after_read(c);
            }
            handle(id, conns, free, rooms, by_name, setup, js, init, poll, world);
            flush(conns, id, poll);
        });
        if let Err(e) = res {
            crashed(e, "a message", Some(id), conns, free, rooms, by_name, setup, js, init, poll, world);
        }
        if conns[id].as_ref().map_or(false, |c| c.closing && c.out.is_empty()) {
            if let Err(e) = crate::panics::catch(|| finish(id, conns, free, rooms, poll)) {
                crashed(e, "a leave", Some(id), conns, free, rooms, by_name, setup, js, init, poll, world);
            }
        }
    }
}

/// a group member's join while World says where the group put them (host.ts awaits services.groupSeat)
struct GroupWait {
    n: u64,
    head: String,
    path: String,
    t: String,
    ticket: Value,
}
/// the group asks' numbers (an answer for a socket that went, or a newer ask, is dropped)
static GROUP_ASKS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct RoomRef {
    i: usize,
    gen: u64,
}
static SLOT_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
/// the slot a reference names while its room is the one it was made for, else None
fn live(rooms: &[Slot], r: RoomRef) -> Option<usize> {
    live_gen(rooms.get(r.i).map(|s| s.gen), r)
}
/// (the slot's generation now, None past the end: the reference's slot while it matches)
fn live_gen(now: Option<u64>, r: RoomRef) -> Option<usize> {
    (now == Some(r.gen)).then_some(r.i)
}
/// a panic caught in a room, kept to the end of its batch, with that room's generation
fn stamp(e: crate::panics::Caught, rooms: &[Slot]) -> (crate::panics::Caught, u64) {
    let g = e.room.and_then(|i| rooms.get(i)).map_or(0, |r| r.gen);
    (e, g)
}
/// a kept panic at the batch's end: None when its room already closed and its slot holds a new room (said here)
fn unstamp((e, g): (crate::panics::Caught, u64), rooms: &[Slot]) -> Option<crate::panics::Caught> {
    let now = e.room.map(|i| rooms.get(i).map(|r| r.gen));
    unstamp_gen(e, g, now)
}
/// (now: the panic's room's generation now, None for a panic in no room)
fn unstamp_gen(e: crate::panics::Caught, g: u64, now: Option<Option<u64>>) -> Option<crate::panics::Caught> {
    if now.map_or(false, |n| n != Some(g)) {
        say!("room panic in a room already closed (its slot holds a new room now): {}", e.msg);
        return None;
    }
    Some(e)
}
struct Slot {
    /// its one ordered stream of events (stream.rs): the net layer appends, the room's consumer applies
    /// (outside Held: the append end; its queue is private to stream.rs, and only stream.rs pops it)
    stream: stream::Stream,
    /// this room's generation (SLOT_GEN): a RoomRef to the slot is good while it matches
    /// (outside Held: set once when the slot is made, never written; the identity RoomRefs check)
    gen: u64,
    /// (outside Held: set once when the slot is made, never written)
    name: String,
    /// (behind the consumer's capability, stream.rs Cap: readable here, changed only by stream::consume and the step)
    room: stream::Held<Room>,
    seats: stream::Held<Vec<Seat>>,
    /// (outside Held: net bookkeeping, the minute report's histograms; no rule of the room reads it)
    ops: Ops,
    /// the last full minute's ticks late and the most (for /healthz's tickP99 and tickMax, as roomHost.ts ticks())
    /// (outside Held: net bookkeeping for /healthz; no rule of the room reads it)
    last_late: Option<([u64; 30], f64)>,
    /// (outside Held: net bookkeeping, the report's pace to World; no rule of the room reads it)
    pace: crate::worldcalls::Pace,
    /// bandwidth (nettally.rs), sampled each 60 ticks, in the minute report
    /// (outside Held: net bookkeeping, the bandwidth tally; no rule of the room reads it)
    net: crate::nettally::NetTally,
    /// every other per-room field: room state, behind the consumer's capability (stream.rs Cap): read through Deref,
    /// changed only with a Cap (`slot.st.w(cap)`). A new per-room field goes in SlotSt unless the room's rules never read it
    st: stream::Held<SlotSt>,
}

/// a room slot's state past its Room and seats (stream.rs Held): changed only by stream.rs's entries and the tick pass
struct SlotSt {
    /// its tick budget (maplimits.rs) and whether it went over it for good (closed at the next look)
    budget: crate::maplimits::TickBudget,
    slow_close: bool,
    /// it again after it closed
    /// the bots' brain, in process (brain_rs): a game its gate refuses is played worse by it (degrade.rs), a panic in
    /// it gives the floor brain; there is no other brain
    brain_local: Option<Box<crate::brain_rs::world::World>>,
    /// (brain_rs degrade.rs) the degrades this room's brain took since the last look: said once and counted, brain_send
    brain_notes: Vec<String>,
    /// seats made by joining (a room from its map: a socket's join adds a ball, its close removes it), else the
    /// recorded setup's balls taken in turn (FROM_SETUP=1)
    owned: bool,
    /// nobody in it since (a room from its map): after a minute it closes, as botOnly.ts closes a Node room
    empty_since: Option<Instant>,
    closed: bool,
    /// the state and the players list last sent, and a join or a leave since (a 'players' message with the next tick:
    /// session.rs Sent); the report's pace
    sent: crate::session::Sent,
    /// key frames pages asked for since the last minute report (Room.wireKeys)
    wire_keys: u64,
    /// closing for a rolling deploy: World asked to forget it since (it closes on World's answer, or 2 s on)
    closing_since: Option<Instant>,
    /// R8 paced swap: its deploy close is waiting for a wave (swap_wave_take); tried again every turn
    swap_wait: bool,
    /// when it reads World's rotation again (publicRoom.ts weekTurn: a little after the week turns), epoch ms
    week_at: Option<f64>,
    /// the map its pages have (Room.changeMap sends each person a new init)
    map_seen: String,
    edits_seen: Option<String>,
    /// when it last ran something, for the pong's `w` (pingsplit.rs)
    ping: crate::pingsplit::PingSplit,
    /// moving to another server (room-handoff): since World took its checkpoint; its countdown holds until World says
    /// go (it closes, its pages dial its name again) or cancel, or HANDOFF_HOLD passes (it plays on here)
    handing: Option<Instant>,
    /// made from the pair's carry for a roll: it holds still from then until its carried people are back, SWAP_HOLD at
    /// most (roll-swap)
    hold: Option<Instant>,
    /// replay-keep: this room's replay recorder (replaykeep.rs), None while TB_REPLAY_KEEP is off
    keep: Option<Box<replaykeep::Rec>>,
}

impl std::ops::Deref for Slot {
    type Target = SlotSt;
    #[inline(always)]
    fn deref(&self) -> &SlotSt {
        &self.st
    }
}

/// a room's minute report (opsRoom.ts watchRoom, as roomHost.ts posts it to World's ops-room): ticks late (a step's
/// start after the one before, less 16.7 ms) and the room's step time (ms), as shared/ops.ts histograms
struct Ops {
    late: [u64; 30],
    tick: [u64; 30],
    late_max: f64,
    tick_max: f64,
    ticks: u64,
    last_start: Option<Instant>,
    since: Instant,
    /// the time between the loop's wakes for this room (gap), its most, the wakes 40 ms or more late (stalls), and the
    /// time between snapshot sends: its most and how many over 100 ms (opsRoom.ts)
    gap: [u64; 30],
    gap_max: f64,
    stalls: u64,
    last_snap: Option<Instant>,
    snap_gap_max: f64,
    snap_gap100: u64,
}
/// shared/ops.ts OPS_BOUNDS
const OPS_BOUNDS: [f64; 29] = [0.05, 0.1, 0.25, 0.5, 1.0, 2.0, 3.0, 5.0, 7.0, 10.0, 15.0, 20.0, 30.0, 50.0, 75.0, 100.0, 150.0, 200.0, 300.0, 500.0, 750.0, 1000.0, 1500.0, 2000.0, 3000.0, 5000.0, 10000.0, 30000.0, 60000.0];
fn ops_slot(ms: f64) -> usize {
    OPS_BOUNDS.iter().position(|&b| b >= ms).unwrap_or(OPS_BOUNDS.len())
}
/// shared/ops.ts histQuantile: the q-th quantile of a histogram over OPS_BOUNDS, linear inside its bucket, at most max
fn hist_quantile(h: &[u64], q: f64, max: f64) -> Option<f64> {
    let total: u64 = h.iter().sum();
    if total == 0 {
        return None;
    }
    let want = ((q * total as f64).ceil() as u64).max(1);
    let mut run = 0;
    for (i, &n) in h.iter().enumerate() {
        if n == 0 {
            continue;
        }
        if run + n >= want {
            let lo = if i == 0 { 0.0 } else { OPS_BOUNDS[i - 1] };
            let hi = if i < OPS_BOUNDS.len() { OPS_BOUNDS[i] } else { (lo * 2.0).max(if max.is_finite() { max } else { lo * 2.0 }) };
            return Some((lo + (want - run) as f64 / n as f64 * (hi - lo)).min(max));
        }
        run += n;
    }
    Some(max)
}
/// /healthz's tickP99 and tickMax (roomHost.ts ticks): every open room's last minute of ticks late merged (a room
/// younger than a minute: its minute so far), ms, two decimals
fn tick_health(rooms: &[Slot]) -> (Option<f64>, Option<f64>) {
    let mut h = [0u64; 30];
    let (mut max, mut any) = (0f64, false);
    for r in rooms.iter().filter(|r| !r.closed) {
        let (l, m) = r.last_late.unwrap_or((r.ops.late, r.ops.late_max));
        for (a, b) in h.iter_mut().zip(l.iter()) {
            *a += b;
        }
        max = max.max(m);
        any = true;
    }
    let r2 = |v: f64| (v * 100.0).round() / 100.0;
    (hist_quantile(&h, 0.99, max).map(r2), any.then(|| r2(max)))
}
fn hist_pack(h: &[u64]) -> String {
    h.iter().enumerate().filter(|(_, &n)| n > 0).map(|(i, n)| format!("{i}:{n}")).collect::<Vec<_>>().join(",")
}
impl Ops {
    fn new() -> Ops {
        Ops { late: [0; 30], tick: [0; 30], late_max: 0.0, tick_max: 0.0, ticks: 0, last_start: None, since: Instant::now(), gap: [0; 30], gap_max: 0.0, stalls: 0, last_snap: None, snap_gap_max: 0.0, snap_gap100: 0 }
    }
}

fn b64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in data.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() {
                s.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}
fn unb64u(s: &str) -> Vec<u8> {
    let v = |c: u8| match c {
        b'A'..=b'Z' => c - b'A',
        b'a'..=b'z' => c - b'a' + 26,
        b'0'..=b'9' => c - b'0' + 52,
        b'-' | b'+' => 62,
        _ => 63,
    };
    let b: Vec<u8> = s.bytes().filter(|c| *c != b'=').collect();
    let mut out = vec![];
    for c in b.chunks(4) {
        let mut n = 0u32;
        for (i, x) in c.iter().enumerate() {
            n |= (v(*x) as u32) << (18 - 6 * i);
        }
        for i in 0..c.len().saturating_sub(1) {
            out.push((n >> (16 - 8 * i)) as u8);
        }
    }
    out
}
fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = vec![];
    let mut i = 0;
    while i < b.len() {
        // (s.get: None when the two after the % cut a character of more than one byte; kept as it is then)
        if b[i] == b'%' && i + 2 < b.len() {
            if let Some(Ok(x)) = s.get(i + 1..i + 3).map(|h| u8::from_str_radix(h, 16)) {
                out.push(x);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into()
}
/// a WebSocket frame (server to client: never masked) appended to out
fn frame(out: &mut Vec<u8>, op: u8, payload: &[u8]) {
    // (/healthz totals: every payload byte to a page, on every transport: WebTransport's come through here too, wt.rs)
    crate::totals::add(&crate::totals::T.bytes_out, payload.len() as u64);
    out.push(0x80 | op);
    let n = payload.len();
    if n < 126 {
        out.push(n as u8);
    } else if n < 65536 {
        out.push(126);
        out.extend_from_slice(&(n as u16).to_be_bytes());
    } else {
        out.push(127);
        out.extend_from_slice(&(n as u64).to_be_bytes());
    }
    out.extend_from_slice(payload);
}
/// a message to a socket, counted for the bandwidth once the socket has a room (nettally.rs)
fn send(c: &mut Conn, op: u8, payload: &[u8]) {
    if c.room.is_some() {
        c.net.down(op, payload);
    }
    frame(&mut c.out, op, payload);
}

struct Stats {
    work: Vec<f64>,
    late: Vec<f64>,
    since: Instant,
    ticks: u64,
}

/// the host key (ROOM_HOST_KEY, as the Node box's: tickets and the brain channel) and this box's region (REGION);
/// TB_LOCAL=1 with no key: tickets not checked (a local test only)
static HOST: std::sync::OnceLock<(String, String)> = std::sync::OnceLock::new();
/// World through the Worker (worldcalls.rs), when WORLD_URL is set
static WORLD: std::sync::OnceLock<crate::worldcalls::World> = std::sync::OnceLock::new();
static PORT: std::sync::OnceLock<u16> = std::sync::OnceLock::new();
/// Rolling deploys (roomHost.ts drain and shutdown): the signal that came (SIGTERM 15: finish the games; SIGINT 2:
/// everyone out now), finishing games (no new rooms, /healthz 503; also World's drain), exiting once done, and
/// whether the rolling pair's other process (port ^ 1) takes rooms (asked every second while finishing)
static SIG: std::sync::atomic::AtomicI32 = std::sync::atomic::AtomicI32::new(0);
static DRAINING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static EXITING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static SIBLING_UP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// the pair's other process says roll-swap (its /healthz feats): a deploy's close gives each page its address and a swap
/// token (close_room), else the pages redial through World as before
static SIBLING_SWAP: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// room-lock: the pair's other process says room-lock (it keeps a carried game's password and takes World's lock): a
/// deploy's close of a game with a password, when it is up without it (a rollback to an older build), ends the game
/// instead of sending its pages to a process that would open it without its password
static SIBLING_LOCK: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// the pair's other process's own start id (its /healthz `boot`), for the swap tokens given for it (ticket.rs swap_sign)
static SIBLING_BOOT: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
/// this process's own start id: 96 bits from the machine's generator (else its start time and pid), in /healthz; a
/// swap token is for one run of a process
static BOOT: std::sync::OnceLock<String> = std::sync::OnceLock::new();
fn boot_id() -> &'static str {
    BOOT.get_or_init(|| {
        let mut b = [0u8; 12];
        match std::fs::File::open("/dev/urandom").and_then(|mut f| std::io::Read::read_exact(&mut f, &mut b)) {
            Ok(()) => crate::ticket::b64u(&b),
            Err(_) => format!("t{}p{}", now_ms() as u64, std::process::id()),
        }
    })
}
/// the pair's other process was asked at least once since the finishing began (a calm room's close waits for it)
static SIBLING_ASKED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn sibling_known() -> bool {
    SIBLING_ASKED.load(std::sync::atomic::Ordering::SeqCst)
}
/// roll-swap: how long a room made from its carry holds still for its people to come back
const SWAP_HOLD: Duration = Duration::from_millis(1000);
extern "C" {
    fn signal(sig: i32, handler: usize) -> usize;
}
extern "C" fn on_signal(sig: i32) {
    SIG.store(sig, std::sync::atomic::Ordering::SeqCst);
}
/// the finishing process said it waits for its writes (once)
static WAIT_SAID: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn draining() -> bool {
    DRAINING.load(std::sync::atomic::Ordering::SeqCst)
}
/// (tls-gate) what the 443 gate's hook in the TLS listener reads of this process: its port, and whether it is draining
#[cfg(feature = "game-tls")]
pub(crate) fn gate_view() -> (u16, bool) {
    (PORT.get().copied().unwrap_or(0), draining())
}
/// the unit's state directory (StateDirectory), for restarts
fn state_dir() -> String {
    std::env::var("STATE_DIRECTORY").ok().and_then(|s| s.split(':').next().map(String::from)).unwrap_or_default()
}
/// publicRoom.ts weekTurn's wake: a little after the week turns (weekEnds), spread over a minute so rooms don't all
/// ask at once, never sooner than 5 s nor later than 8 days (epoch ms); None without a week end
fn week_turn_at(saved: &Value) -> Option<f64> {
    let ends = saved["weekEnds"].as_f64().filter(|e| e.is_finite())?;
    let now = now_ms();
    Some(now + (ends - now).min(8.0 * 864e5).max(5000.0) + crate::room::golden::secure_random() * 60_000.0)
}
/// a room's "gone" report when it closes for a deploy (its calm moment, or the drain's limit). While the pair's other
/// process takes rooms it says `moved` too, with this room's server and port: World then keeps the room's name on this
/// server, at the other port where its carry file is, so a redial through World lands there and never on another
/// server's fresh room (roll-swap; worker.ts reportOne). An older World reads it as gone, as before
fn gone_body(name: &str) -> String {
    let mut b = serde_json::json!({ "id": name, "summary": null });
    if SIBLING_UP.load(std::sync::atomic::Ordering::SeqCst) {
        let port = PORT.get().copied().unwrap_or(0);
        b["host"] = BOX.get().map_or(Value::Null, |x| Value::from(x.id.clone()));
        b["port"] = port.into();
        b["moved"] = serde_json::json!({ "port": port ^ 1 });
    }
    b.to_string()
}
/// the process's end after a finished drain or a shutdown: the last writes out, this run noted as clean
fn exit_clean(conns: &mut [Option<Conn>], poll: &Poll, port: u16, started_ms: f64) -> ! {
    crate::health::note_run(&state_dir(), port, started_ms, true);
    for _ in 0..3 {
        for id in 0..conns.len() {
            if conns[id].as_ref().map_or(false, |c| !c.out.is_empty()) {
                flush(conns, id, poll);
            }
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    say!("finished, exiting");
    crate::logq::flush(Duration::from_millis(500));
    std::process::exit(0);
}
/// R8: at most this many sockets told to swap in one wave of rooms: 20 every 250 ms is at most 80 a second, inside the
/// sibling's TLS budget (gametls.rs Limits) with room for the joins that are not a swap;
/// rooms of 8 go two a wave, a full process (29 rooms) in 3.5 s. A swap join never takes the retry (ticket.rs)
pub(crate) const SWAP_WAVE: usize = 20;
/// R8: the shortest wait between two waves, process-wide
pub(crate) const SWAP_WAVE_EVERY: Duration = Duration::from_millis(250);
/// R8: the wait a wave's sockets add before the next wave, each (12.5 ms: 80 a second). A room larger than SWAP_WAVE
/// goes whole in a wave of its own, so a room of 40 holds the next wave 500 ms: the rate stays at 80 a second whatever
/// the rooms' size (rooms of 40 went every 250 ms before: 160 a second, 65 of 240 refused)
pub(crate) const SWAP_SOCKET_GAP: Duration = Duration::from_micros(12_500);
/// R8: the current wave: when its last room was told (a room with no live socket counts too) and the sockets in it
/// so far
#[derive(Default)]
pub(crate) struct SwapPace {
    at: Option<Instant>,
    n: usize,
}
thread_local! {
    static SWAP_PACE: std::cell::RefCell<SwapPace> = std::cell::RefCell::new(SwapPace::default());
}
/// R8: whether a room of `n` live sockets may swap now. A new wave starts max(SWAP_WAVE_EVERY, sockets in the last
/// wave x SWAP_SOCKET_GAP) after the last wave's LAST room was told, not its first: a room that joined a wave late and
/// a big room opening the next never reach the sibling together (verifier: 19 at 249 ms then 40 at 250 ms, measured
/// from the wave's start, got 8 of 100 refused). A room joins the current wave while it keeps the wave at SWAP_WAVE or
/// less (a room larger than a wave goes whole, alone in an empty one; a room with no live socket never waits)
pub(crate) fn swap_wave_take(p: &mut SwapPace, n: usize, now: Instant) -> bool {
    let gap = SWAP_WAVE_EVERY.max(SWAP_SOCKET_GAP * p.n as u32);
    if p.at.map_or(true, |a| now.saturating_duration_since(a) >= gap) {
        *p = SwapPace { at: Some(now), n: 0 };
    }
    if n > 0 && p.n > 0 && p.n + n > SWAP_WAVE {
        return false;
    }
    p.n += n;
    if n > 0 {
        p.at = Some(now);
    }
    true
}
/// a room out of play: everyone told (msg: {t:'error'} then a close) or, for a deploy, closed with 1012 "update"
/// (deployHandoff.ts HANDOFF_CLOSE: the pages dial the room again and land on the new process); the room closed.
/// Returns the sockets to flush and finish.
fn close_room_c(cap: &stream::Cap, r: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, msg: Option<&str>) -> Vec<usize> {
    // (R8: a server update's swap is paced, at most SWAP_WAVE sockets every SWAP_WAVE_EVERY for
    // the whole process, inside the sibling's TLS handshake budget; a room past the wave plays on and is tried again
    // next turn, run_loop's swap_wait sweep. Only the swap's close: a message close, a room already closed, or no
    // sibling taking swaps closes at once as before)
    if msg.is_none() && !r.closed && draining() && SIBLING_SWAP.load(std::sync::atomic::Ordering::SeqCst) {
        let n = r.seats.iter().filter_map(|s| s.conn).filter(|&cid| conns.get(cid).and_then(|c| c.as_ref()).map_or(false, |c| c.ws && !c.closing)).count();
        if !SWAP_PACE.with(|p| swap_wave_take(&mut p.borrow_mut(), n, Instant::now())) {
            r.st.w(cap).swap_wait = true;
            return vec![];
        }
    }
    r.st.w(cap).swap_wait = false;
    // (a deploy's close, at its calm moment or at the drain's limit: the game kept for the pair's other process first,
    // roomHost.ts endRoom: carry.rs; a failure there is only logged)
    // (a custom game with a password whose lock couldn't be kept never reopens open after the pages' redial: it ends,
    // carry.rs save)
    if msg.is_none() && !r.closed {
        let locked = r.room.keeps_lock();
        // (room-lock: the pair's other process is up on a build that doesn't keep a password, a rollback: the game ends
        // for its pages, never reopened there without it; World, which holds the lock, refuses the code to that build)
        if locked && draining() && SIBLING_UP.load(std::sync::atomic::Ordering::SeqCst) && !SIBLING_LOCK.load(std::sync::atomic::Ordering::SeqCst) {
            say!("carry: {} has a password and the other process doesn't keep one: it ends", r.name);
            return close_room_with_c(cap, r, conns, by_name, Some(crate::room::custom::ENDED_MSG), &[]);
        }
        let kept = match crate::panics::catch(|| crate::room::carry::save(&r.room, &r.name, now_ms())) {
            Ok(k) => k,
            Err(e) => {
                say!("carry: {} not saved (panic: {})", r.name, e.msg);
                !locked
            }
        };
        if !kept {
            say!("carry: {} has a password and was not carried: it ends", r.name);
            return close_room_with_c(cap, r, conns, by_name, Some(crate::room::custom::ENDED_MSG), &[]);
        }
        // (roll-swap: the pair's other process takes rooms and says roll-swap, so each page hears where to dial and gets
        // a swap token for its seat there, just before the 1012; ticket.rs swap_sign)
        if draining() && SIBLING_SWAP.load(std::sync::atomic::Ordering::SeqCst) {
            swap_out(r, conns);
        }
    }
    close_room_with_c(cap, r, conns, by_name, msg, &[0x03, 0xf4, b'u', b'p', b'd', b'a', b't', b'e'])
}
/// R2: whether a join's retry proof (`rt=`) is taken: a signed ticket, not a swap join, not a
/// session or its handover, while the TLS listener is on, with this ticket's own proof. On either port: with no front
/// the page's second dial goes to the same TLS port. The rest of the rule (once, the same account or browser id,
/// within RETRY_MS of the first join, the first socket closed first, never after a handover) is ticket.rs take_as
#[cfg(feature = "game-tls")]
fn retry_taken(key: &str, ticket: &Value, q: &str, swapped: bool, wt: bool, up: bool, on: bool) -> bool {
    !key.is_empty() && !swapped && !wt && !up && on && q.split('&').find_map(|kv| kv.strip_prefix("rt=")).map_or(false, |r| r.len() <= 64 && crate::ticket::retry_ok(key, ticket, r))
}
/// (R3) where a draining process sends a new room's join: through the front `<proto>://<Host>/p/<sib><path>`; for a
/// join on this process's own TLS port (`tls_port`), the sibling's TLS port `wss://<host name>:<sib + (tls - port)>`
fn sibling_url(tls_port: Option<u16>, host: &str, proto: &str, port: u16, sib: u16, path: &str) -> String {
    match tls_port {
        Some(tp) => {
            let name = host.rsplit_once(':').filter(|(_, p)| p.bytes().all(|b| b.is_ascii_digit())).map_or(host, |(n, _)| n);
            let to = (sib as i32 + tp as i32 - port as i32).clamp(1, 65535);
            format!("wss://{name}:{to}{path}")
        }
        None => format!("{proto}://{host}/p/{sib}{path}"),
    }
}
/// roll-swap: each page of a room closing for the deploy told `{t:'swap', from, port, k}`: the pair's other port and a
/// token for its own seat there (bound to this room, server, port, the seat's key and the page's own ticket; single use,
/// SWAP_MS). A page that knows it dials there at once with its ticket and the token; one that doesn't redials as before
fn swap_out(r: &Slot, conns: &mut [Option<Conn>]) {
    let key = HOST.get().map(|h| h.0.clone()).unwrap_or_default();
    let (Some(port), Some(host)) = (PORT.get().copied(), BOX.get().map(|b| b.id.clone())) else { return };
    // (the other process's own start id: a token is for that run of it; not known, or this server has no name of its
    // own (HOST_ID unset: every server of the region would read the token as its): no token, the pages redial)
    let boot = crate::panics::lock(&SIBLING_BOOT).clone();
    if key.is_empty() || boot.is_empty() || std::env::var("HOST_ID").map_or(true, |h| h.is_empty()) {
        return;
    }
    let mut n = 0;
    for s in r.seats.iter() {
        let Some(c) = s.conn.and_then(|cid| conns[cid].as_mut()).filter(|c| c.ws && !c.closing) else { continue };
        let (Some(th), Some(seat)) = (c.tk_hash, r.room.index_of(s.pid).and_then(|i| r.room.players[i].ext.key.clone())) else { continue };
        if let Some(k) = crate::ticket::swap_sign(&key, &r.name, &host, port ^ 1, &boot, &seat, &th, now_ms()) {
            send(c, 1, serde_json::json!({ "t": "swap", "from": port, "port": port ^ 1, "k": k }).to_string().as_bytes());
            n += 1;
        }
    }
    say!("swap: {} gave {n} pages the way to {}", r.name, port ^ 1);
}
/// close_room, the close frame's payload (code and reason) given for the case without a message
fn close_room_with_c(cap: &stream::Cap, r: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, msg: Option<&str>, close: &[u8]) -> Vec<usize> {
    let mut out = vec![];
    for s in r.seats.iter() {
        if let Some(cid) = s.conn {
            if let Some(c) = conns[cid].as_mut().filter(|c| c.ws && !c.closing) {
                match msg {
                    Some(m) => {
                        send(c, 1, serde_json::json!({ "t": "error", "msg": m }).to_string().as_bytes());
                        frame(&mut c.out, 8, &[]);
                    }
                    None => frame(&mut c.out, 8, close),
                }
                c.closing = true;
            }
            out.push(cid);
        }
    }
    r.st.w(cap).closed = true;
    crate::tickrate::closed(r.room.w(cap));
    r.st.w(cap).closing_since = None;
    r.seats.w(cap).clear();
    by_name.remove(&r.name);
    r.room.w(cap).sim.free_world();
    r.room.w(cap).players.clear();
    r.room.w(cap).brain = None;
    r.st.w(cap).brain_local = None;
    out
}
/// a room closed by a panic (1011, panics.rs): the page dials the same room again, as after a drop, and World, told
/// first that the room is gone, places it again: a new game (worker.ts match)
const CRASH_REASON: &str = "This game closed on a server error.";
fn crash_close() -> Vec<u8> {
    let mut p = vec![0x03, 0xf3];
    p.extend_from_slice(CRASH_REASON.as_bytes());
    p
}
/// A panic caught (panics.rs): the room it happened in closes alone, its state never used again (its physics world
/// freed: no Box2D call was cut short, tb2.rs), one line naming the room, its map, its tick and the panic; World told
/// the room is gone; its pages closed with 1011 and the reason. A panic outside any room closes only the connection it
/// came from (conn).
#[allow(clippy::too_many_arguments)]
fn crashed(e: crate::panics::Caught, what: &str, conn: Option<usize>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    // (the crashed room's sockets: they let go of it without asking it anything, detach never reads it)
    let mut out = vec![];
    match e.room.filter(|ri| rooms.get(*ri).map_or(false, |r| !r.closed)) {
        Some(ri) => {
            let r = &rooms[ri];
            let (map, tick) = crate::panics::catch(|| (r.room.map_def()["id"].as_str().unwrap_or("").to_string(), r.room.tick)).unwrap_or_default();
            let people = r.room.players.iter().filter(|p| p.bot.is_none()).count();
            say!("room panic: {} on {map} at tick {tick} ({what}, {people} people): {}; the room is closed, the server goes on", r.name, e.msg);
            if let Some(w) = WORLD.get() {
                w.post("report", serde_json::json!({ "id": r.name, "summary": null }).to_string());
            }
            // (a panic in the stream's own drain: what waits behind the event that panicked came after it, at 60 after
            // the crash, so it is not applied)
            out = crash_room(ri, conns, free, rooms, by_name, setup, js, init, poll, world, what == "its stream");
        }
        None => say!("panic ({what}), in no room: {}; only its connection is closed", e.msg),
    }
    if let Some(c) = conn.and_then(|id| conns.get_mut(id)).and_then(|c| c.as_mut()).filter(|c| !c.closing) {
        if c.ws {
            frame(&mut c.out, 8, &crash_close());
        } else {
            c.out.extend_from_slice(b"HTTP/1.1 500 Internal Server Error\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
        }
        c.rbuf.clear();
        c.closing = true;
    }
    for &cid in &out {
        if let Some(c) = conns[cid].as_mut() {
            c.room = None;
        }
    }
    // (the socket the panic came from, in another room or none, is detached as any close: its own room lets its seat go)
    for cid in out.into_iter().chain(conn) {
        flush(conns, cid, poll);
        if conns[cid].as_ref().map_or(false, |c| c.closing && c.out.is_empty()) {
            // (a second panic here, in the socket's own room, is only logged: the loop goes on)
            if let Err(e) = crate::panics::catch(|| finish(cid, conns, free, rooms, poll)) {
                say!("panic while closing a crashed room's socket: {}", e.msg);
            }
        }
    }
}
#[allow(clippy::too_many_arguments)]
pub(super) fn settle_stream(ri: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) -> Result<(), crate::panics::Caught> {
    if rooms[ri].closed || rooms[ri].stream.waiting() == 0 {
        return Ok(());
    }
    rooms[ri].stream.crash = true;
    let mut ka = vec![];
    let res = crate::panics::catch(|| {
        crate::panics::at_room(ri);
        if let Some(x) = drain(ri, conns, free, rooms, by_name, setup, js, init, poll, world, &mut ka) {
            handle(x, conns, free, rooms, by_name, setup, js, init, poll, world);
        }
    });
    rooms[ri].stream.crash = false;
    ka_flush(ka, conns, rooms, poll);
    res
}
/// close_empty for a room whose stream holds events: settle_stream first (a join may seat someone: not empty then, as at
/// 60 where it joined before this check), then the check. A panic there is the room's crash
#[allow(clippy::too_many_arguments)]
pub(super) fn close_empty_settled(cap: &stream::Cap, ri: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    if let Err(e) = settle_stream(ri, conns, free, rooms, by_name, setup, js, init, poll, world) {
        crashed(e, "its stream", None, conns, free, rooms, by_name, setup, js, init, poll, world);
        return;
    }
    close_empty(cap, &mut rooms[ri], by_name, world);
}
/// a room's crash (crashed; the tick fuzz's): what waited in a tick room's stream came before the crash, at 60 applied
/// as it came, so it is applied first, at the boundary (class T, fuzz seed 508: a held join then a crash answered the
/// join 503 where 60 had joined it and told the old tab "another tab"; a held frame's reply was dropped). Under a catch:
/// a second panic leaves what is left to crash_close's own handling. `drained`: the panic came from the stream's own
/// drain, nothing more is applied. Rate 60: the stream is always empty here, nothing changes
#[allow(clippy::too_many_arguments)]
pub(super) fn crash_room(ri: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>, drained: bool) -> Vec<usize> {
    if !drained {
        if let Err(e) = settle_stream(ri, conns, free, rooms, by_name, setup, js, init, poll, world) {
            say!("panic while applying what waited in a crashed room: {}", e.msg);
        }
    }
    // (a room close that waited ran first: at 60 the crash then found the room closed, crashed's own check)
    if rooms[ri].closed {
        return vec![];
    }
    stream::crash_close(&mut rooms[ri], conns, by_name, free, poll)
}
/// the box around this process: its room limit, the other processes' counts, the machine's numbers (boxinfo.rs)
static BOX: std::sync::OnceLock<crate::boxinfo::BoxInfo> = std::sync::OnceLock::new();
/// a socket's everyday buffer: a tick's messages for one page are a few hundred bytes, a TLS record of them a little more
const BUF_KEEP: usize = 4096;
fn trim_bufs(c: &mut Conn) {
    if c.out.is_empty() && c.out.capacity() > 4 * BUF_KEEP {
        c.out.shrink_to(BUF_KEEP);
    }
    if c.rbuf.is_empty() && c.rbuf.capacity() > 4 * BUF_KEEP {
        c.rbuf.shrink_to(BUF_KEEP);
    }
}

/// this process's counts: open rooms, and the people in them (Room.humans: held seats and watchers too)
fn counts(rooms: &[Slot]) -> crate::boxinfo::Counts {
    let open = rooms.iter().filter(|r| !r.closed);
    let n = open.clone().count();
    let people = open.map(|r| r.room.players.iter().filter(|p| p.bot.is_none()).count()).sum();
    let mut c = BOX.get().unwrap().counts(n, people);
    c.draining = draining();
    c
}
fn status(rooms: &[Slot]) -> Value {
    let (by, n) = REJECTS.with(|r| r.borrow().minute(now_ms()));
    let by: serde_json::Map<String, Value> = by.into_iter().map(|(k, v)| (k.to_string(), v.into())).collect();
    let mut h = BOX.get().unwrap().health(counts(rooms));
    let (p99, tmax) = tick_health(rooms);
    h["tickP99"] = p99.into();
    h["tickMax"] = tmax.into();
    // (roomHost.ts botsAt: rooms with bots on a team, and those whose bots think on the brain now: the brain in
    // process, so botBrain and brainRs are the same count)
    let (mut bot_rooms, mut bot_brain, mut bot_brain_rs) = (0, 0, 0);
    for r in rooms.iter().filter(|r| !r.closed) {
        if r.room.players.iter().any(|p| p.bot.is_some() && p.team != 0) {
            bot_rooms += 1;
            if r.brain_local.is_some() {
                bot_brain += 1;
            }
            if r.brain_local.is_some() {
                bot_brain_rs += 1;
            }
        }
    }
    h["botRooms"] = bot_rooms.into();
    h["botBrain"] = bot_brain.into();
    // (rooms whose bots think in process: brain_rs, every room with bots)
    h["brainRs"] = bot_brain_rs.into();
    // (games the brain played degraded since the start, by reason: degrade.rs; the ones reached are ported first)
    h["brainDegrade"] = crate::brain_rs::degrade::counts();
    // (what the rooms' brain links did since the start: states, answers, round trips, bot ticks on fresh, late, eased
    // or no keys, the bots' speed; brain.rs Books)
    h["brain"] = crate::brain::BOOKS.json();
    let (eld99, eldmax) = LOOPD.with(|d| d.borrow().read());
    h["eldP99"] = eld99.into();
    h["eldMax"] = eldmax.into();
    h["steal"] = STEAL.with(|s| s.borrow().pct()).into();
    // (cpuMachine: the share of every vCPU busy over the last 10 s, health.rs machine_pct; absent off Linux and in the
    // first 10 s; World's weighted capacity reads it, shared/capacity.ts)
    if let Some(c) = STEAL.with(|s| s.borrow().machine_pct()) {
        h["cpuMachine"] = c.into();
    }
    // (WebTransport listening here, wt.rs; its certificate's days left)
    h["wt"] = crate::wt::listening().into();
    h["proxy"] = "caddy".into();
    h["certDays"] = crate::wt::cert_days().map_or(Value::Null, Value::from);
    // (what the WebTransport listener holds and turned away, wt.rs; not in the Node room's answer)
    if let Some(v) = crate::wt::stats_json().and_then(|j| serde_json::from_str::<Value>(&j).ok()) {
        h["wtStats"] = v;
    }
    // (game-tls, only while TB_TLS=1: the room's own TLS listener, gametls.rs)
    #[cfg(feature = "game-tls")]
    if let Some(v) = crate::gametls::stats_json() {
        h["tls"] = v;
    }
    h["sockets"] = GUARD.with(|g| g.borrow().total).into();
    // (uring-01: the tick's send path, "uring" or "plain", why, and when the tick's first and last bytes went to the
    // kernel, sendring.rs)
    crate::sendring::health(&mut h);
    if crate::guard::exempt_count() > 0 {
        h["guardExempt"] = crate::guard::exempt_count().into();
    }
    READS.with(|r| {
        let r = r.borrow();
        if r.late + r.tick + r.held + r.closed > 0 {
            h["reads"] = serde_json::json!({ "now": r.now, "late": r.late, "tick": r.tick, "held": r.held, "parked": r.parked, "closed": r.closed, "closedMin": r.closed_min, "parkedNow": r.parked_now, "overNow": r.over_now });
        }
        if let Some([used, low, pressure, high]) = r.tcp_mem {
            h["tcpMem"] = serde_json::json!({ "pages": used, "low": low, "pressure": pressure, "high": high });
        }
    });
    HEADN.with(|n| {
        let n = n.borrow();
        if n.late + n.full_ip + n.full_all + n.stale > 0 {
            h["heads"] = serde_json::json!({ "open": HEADS.with(|x| x.borrow().total), "late": n.late, "fullIp": n.full_ip, "fullAll": n.full_all, "evicted": n.stale });
        }
    });
    h["rejects"] = Value::Object(by);
    h["rejectsMin"] = n.into();
    // (panics caught since the start: each closed one room, a connection or a call, never the process; panics.rs)
    h["panics"] = crate::panics::count().into();
    // (floor stops since the start: a game the floor could not play, each ended its one room, port M4; floor/mod.rs.
    // Not 0 means a map got past floor_gap's refusal: the ops watch flags it, scripts/roomsTls.ts)
    h["floorStops"] = crate::floor::stop_count().into();
    // (log lines dropped while stdout was blocked: logq.rs)
    h["logDropped"] = crate::logq::dropped().into();
    // (running totals since the start, health-totals: totals.rs)
    h["totals"] = crate::totals::json();
    // (the WebTransport socket's UDP buffers granted and what it dropped, null without one: wtio.rs udp_json)
    h["totals"]["udp"] = crate::wtio::udp_json();
    // (the physics' handle tables, every world of the process (tb2.c tb_counts): worlds, then bodies, shapes and joints
    // each as [in use, length, capacity]; with no rooms open only the brain's own worlds stay)
    h["tb2"] = crate::tb2::counts();
    // (room slots held, open and closed: as many as the most rooms open at once since the start, mem-leak)
    h["roomSlots"] = rooms.len().into();
    h["restarts"] = crate::health::restarts(&state_dir(), BOX.get().unwrap().port, now_ms()).into();
    // (what this process does as a Node room does, for World's placing: rustRooms.ts places public games here only once
    // `records` and `ranked` are both listed)
    h["feats"] = serde_json::json!(crate::feats::FEATS);
    h["tickRoomsFree"] = crate::tickrate::free().into();
    if tb_room::expgate::ROOM_EXPS.contains(&tb_room::expgate::RAPIER3D) {
        if let Some(f) = h["feats"].as_array_mut() {
            f.push(crate::feats::ONESPACE.into());
        }
    }
    // (game-tls: a build with the room's own TLS listener says so, gametls.rs; a build without it does not, L-4.
    // `tls-only`: this process takes a page's retry on its TLS port and sends a draining
    // process's joins to the sibling's TLS port, so the site needs no front for it)
    #[cfg(feature = "game-tls")]
    if let Some(f) = h["feats"].as_array_mut() {
        f.push(crate::gametls::FEAT.into());
        f.push(crate::feats::TLS_ONLY.into());
    }
    // (tls-gate: said only while this process is registered with the server's 443 gate, so the site names it
    // `p<port>.<server>` on 443 exactly while that name reaches it; `gate`: its numbers, gate.rs)
    #[cfg(feature = "game-tls")]
    if let Some(v) = crate::gate::stats_json() {
        if let (Some(n), Some(f)) = (crate::gate::feat_now(), h["feats"].as_array_mut()) {
            f.push(n.into());
        }
        h["gate"] = v;
    }
    // (away's test timers on, TB_AWAY_FAST: never on a real server; tools/health-check.ts fails on it)
    if crate::room::idle::away_fast() {
        h["awayFast"] = true.into();
    }
    if crate::room::idle::away_off() {
        h["awayOff"] = true.into();
    }
    // (this run of the process: the pair's other process binds its swap tokens to it, ticket.rs swap_sign)
    h["boot"] = boot_id().into();
    // (the line this process plays, TB_QUEUE: World places a line's games only on a process that says it, rustRooms.ts)
    h["line"] = std::env::var("TB_QUEUE").unwrap_or_else(|_| "ctf".into()).into();
    // (rooms over their tick budget in the last 10 minutes: id, map, the second's p99 and mean, ms; roomHost.ts status)
    let slow: Vec<Value> = SLOW.with(|l| l.borrow().iter().filter(|x| now_ms() - x.4 < 600_000.0).map(|x| serde_json::json!({ "id": x.0, "map": x.1, "p99": x.2, "mean": x.3, "at": x.4 })).collect());
    if !slow.is_empty() {
        h["slowRooms"] = Value::Array(slow);
    }
    h
}
thread_local! {
    /// the rooms warned of or closed for their tick budget (the last 20)
    static SLOW: std::cell::RefCell<Vec<(String, String, f64, f64, f64)>> = const { std::cell::RefCell::new(vec![]) };
}
/// (World's calls with the host key: a body up to this, a group's map or a playtest's draft; cowork.ts EDIT_MAX_MESSAGE)
const HOST_BODY_MAX: usize = 4_000_000;
/// room-handoff: how long a room that gave its checkpoint holds its countdown for World's go or cancel before it plays on
const HANDOFF_HOLD: Duration = Duration::from_secs(8);
/// why a room can't move now (room-handoff), or None: a room with someone in it, between games (the countdown before
/// its next game, or warmup: a custom game's lobby), on a process not finishing its games. A public room, or a custom
/// game (a group's private game too) with its lobby (carry.rs custom_carry). Kinds whose own state isn't carried stay
/// challenge, a sandbox, Party mode, a group's "Start private game" still gathering.
fn handoff_why(r: &Slot) -> Option<&'static str> {
    if r.closed || r.closing_since.is_some() || draining() {
        return Some("closing");
    }
    if r.room.private() {
        if let Some(why) = r.room.custom_stays() {
            return Some(why);
        }
        if !r.room.custom.code.as_deref().map_or(false, custom_code) || !custom_code(&r.name) {
            return Some("no code");
        }
    }
    if !r.room.players.iter().any(|p| p.bot.is_none()) {
        return Some("nobody");
    }
    if r.room.phase != crate::room::PHASE_COUNTDOWN && r.room.phase != crate::room::PHASE_WARMUP {
        return Some("mid-game");
    }
    None
}
thread_local! {
    /// the guard and the refused joins (guard.rs; the server is one thread)
    static GUARD: std::cell::RefCell<crate::guard::HostGuard> = std::cell::RefCell::new(crate::guard::room_guard(std::env::var("TB_HOST_GUARD").as_deref() != Ok("0"), crate::guard::GUARD));
    static REJECTS: std::cell::RefCell<crate::guard::Rejects> = std::cell::RefCell::new(Default::default());
    /// the loop's pause and the machine's steal (health.rs; hostGuard.ts LoopDelay and Steal), rolled every 10 s
    static LOOPD: std::cell::RefCell<crate::health::LoopDelay> = std::cell::RefCell::new(Default::default());
    static STEAL: std::cell::RefCell<crate::health::Steal> = std::cell::RefCell::new(Default::default());
}
thread_local! {
    /// rooms World said go to (room-handoff): closed by the loop, their pages dialing their names again
    static HANDOFF_GO: std::cell::RefCell<Vec<String>> = std::cell::RefCell::new(Vec::new());
}
thread_local! {
    /// custom games' setups from World by code (roomHost.ts ensureRoom's `config/<code>`): asked (None) or answered,
    /// until the room opens from it or its joins are refused
    static CONFIGS: std::cell::RefCell<HashMap<String, Option<Value>>> = std::cell::RefCell::new(HashMap::new());
}
/// a custom game's code (roomPlace.ts: World places a custom game, cup match or scrim on a server by its code)
fn custom_code(name: &str) -> bool {
    crate::room::custom::is_code(name)
}
fn now_ms() -> f64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64)
}
/// Room.info as the page gets it (init.room, {t: 'room'}): session.rs room_info, with this box's region and Dedicated (or
/// Backup) in the corner (roomHost.ts runsOn), and `sw` (switch-game: this process plays Switch game, adminset.rs; the
/// page offers it in a public game only then)
fn room_info(name: &str, room: &crate::room::Room) -> Value {
    let mut v = crate::session::room_info(name, room, &BOX.get().map_or_else(|| "local".to_string(), |b| b.region.clone()), Some(runs_on()));
    if v.is_object() {
        v["sw"] = 1.into();
    }
    v
}

fn bind_addr() -> &'static str {
    static B: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    B.get_or_init(|| match std::env::var("TB_BIND") {
        Ok(v) if v.parse::<std::net::IpAddr>().is_ok() => v,
        _ => "127.0.0.1".into(),
    })
}

/// TB_RUNS_ON: what the room tells pages it runs on (shared/roomRuns.ts RoomRuns): "dedicated" unless set to "cloud",
/// a Backup room in a Cloudflare container, which players see as a Backup Server. Read once.
pub use tb_room::net::runs_on;

/// a refused join, counted by reason
fn reject(why: &'static str) {
    REJECTS.with(|r| r.borrow_mut().add(why, now_ms()));
}

/// the switch that once sent bots to the network brain, if one is set: TB_BRAIN_RS other than 1 (off; named as =0),
/// TB_BRAIN_RS_ROOMS (only the rooms it names in process), TB_BRAIN_DEGRADE=0 (a refused game to the network brain). An
/// empty value is unset (how a drop-in clears the settings file's)
fn net_brain_switch(get: impl Fn(&str) -> Option<String>) -> Option<&'static str> {
    let set = |k: &str| get(k).map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    if set("TB_BRAIN_RS").is_some_and(|v| v != "1") {
        Some("TB_BRAIN_RS=0")
    } else if set("TB_BRAIN_RS_ROOMS").is_some() {
        Some("TB_BRAIN_RS_ROOMS")
    } else if set("TB_BRAIN_DEGRADE").is_some_and(|v| v == "0") {
        Some("TB_BRAIN_DEGRADE=0")
    } else {
        None
    }
}
pub fn serve(drv: crate::tickdrive::Tick, port: u16, trace: &str, shapes: &str) {
    // (the tick pass's Cap: made from the one Tick, which never leaves this function; handle() and a socket's read hold
    // neither, so they cannot step a room or change one outside stream.rs's entries)
    let cap_t = stream::tick_cap(&drv);
    let cap = &cap_t;
    // (every line from here through logq.rs's writer: a closed or stalled stdout never ends or stops the server)
    crate::logq::start();
    // (the engine every room of this process runs on, once at start: since the switch, port M4, the floor solver alone;
    // tb2.rs ENGINE. A build that says box2d here is a test build, never one for a box)
    say!("physics engine: {}", crate::tb2::ENGINE);
    // (TB_GUARD_EXEMPT read once, at start: guard.rs room_guard)
    crate::guard::exempt_count();
    let key = std::env::var("ROOM_HOST_KEY").unwrap_or_default();
    let local = std::env::var("TB_LOCAL").as_deref() == Ok("1");
    if key.len() < 32 && !(local && key.is_empty()) {
        // (roomHost.ts: 78, a setting missing, so systemd doesn't start it again and again)
        warn_line!("ROOM_HOST_KEY is missing or short");
        crate::logq::flush(Duration::from_millis(500));
        std::process::exit(78);
    }
    if key.is_empty() {
        warn_line!("tickets not checked (TB_LOCAL=1, no ROOM_HOST_KEY): a local test only");
    }
    // (the old ways back to the network brain, which is gone: they would leave bots with no brain; 78 as above)
    if let Some(n) = net_brain_switch(|k| std::env::var(k).ok()) {
        warn_line!("{n} is set: it meant the network brain, which is gone, so bots would have no brain; take it out of the settings (the way back is rust-room.sh rollback to the previous build)");
        crate::logq::flush(Duration::from_millis(500));
        std::process::exit(78);
    }
    crate::ticket::set_lock_key(&key);
    let _ = HOST.set((key, std::env::var("REGION").unwrap_or_else(|_| "wnam".into())));
    let _ = PORT.set(port);
    let _ = boot_id();
    // (room-lock: carry files nobody came for, swept now and each minute)
    crate::room::carry::sweep();
    // (a panic closes one room, not the process: panics.rs)
    crate::panics::install_hook();
    crate::guard::set_read_limits(read_limits(|k| std::env::var(k).ok()).0);
    let _ = BOX.set(crate::boxinfo::BoxInfo::from_env(port));
    // WebTransport on this process's own UDP port, on a thread of its own (wt.rs)
    crate::wt::start(port, draining);
    let js: Value = serde_json::from_str(&std::fs::read_to_string(shapes).expect("shapes")).unwrap();
    // (the recorded setup only for FROM_SETUP=1; a room from its map needs none: '-')
    let setup = if std::env::var("FROM_SETUP").is_ok() { Some(Setup::read(trace)) } else { None };
    let mut init = js["init"].clone();
    let mut poll = Poll::new().unwrap();
    let mut listener = TcpListener::bind(format!("{}:{port}", bind_addr()).parse().unwrap()).unwrap();
    {
        use std::os::fd::AsRawFd;
        extern "C" {
            fn listen(fd: i32, backlog: i32) -> i32;
        }
        unsafe { listen(listener.as_raw_fd(), 1024) };
    }
    poll.registry().register(&mut listener, LISTEN, Interest::READABLE).unwrap();
    // game-tls (off unless TB_TLS=1): the room's own TLS listener for players, on a thread and a port of its own
    #[cfg(feature = "game-tls")]
    let tls_rx = mio::Waker::new(poll.registry(), TLS_WAKE).ok().and_then(|w| crate::gametls::start(port, w));
    // (WebTransport sessions' messages up come by their pipes once this is set; without it, by their sockets: wt.rs)
    if let Ok(w) = mio::Waker::new(poll.registry(), WT_UP_WAKE) {
        crate::wt::set_up_waker(w);
    }
    let mut up_due: Vec<(usize, u64)> = vec![];
    let mut conns: Vec<Option<Conn>> = vec![];
    let mut free: Vec<usize> = vec![];
    let mut rooms: Vec<Slot> = vec![];
    let mut by_name: HashMap<String, usize> = HashMap::new();
    let mut events = Events::with_capacity(4096);
    let mut next = Instant::now() + TICK;
    // (two-seats: when the places' "in a game" marks were last looked at, mark_in_game)
    let mut in_game_at = Instant::now();
    let mut st = Stats { work: vec![], late: vec![], since: Instant::now(), ticks: 0 };
    let mut coded = vec![];
    let mut scratch = wire::Scratch::default();
    let mut fr = vec![];
    // (the rooms stepped this tick, with their step's ms, for the message pass: kept between ticks)
    let mut stepped: Vec<(usize, f64, bool)> = vec![];
    // World (worldcalls.rs): the rooms' reports, their ops minutes, the maintenance switch
    // (the built-in maps the base carries: every other id in World's saved rotation is asked of World's `mapdefs`)
    let known: std::collections::HashSet<String> = js["catalog"].as_object().map_or_else(Default::default, |c| c.keys().cloned().collect());
    if let Some(w) = crate::worldcalls::World::start(HOST.get().map(|h| h.0.clone()).unwrap_or_default(), known) {
        let _ = WORLD.set(w);
        // (replay-keep: on with TB_REPLAY_KEEP=1 only; replaykeep.rs)
        replaykeep::start(&HOST.get().map(|h| h.0.clone()).unwrap_or_default());
    }
    let world: Option<&crate::worldcalls::World> = WORLD.get();
    // (the box's name, as roomHost.ts HOST_ID; World's RUST_ROOMS names the process by it)
    let host_id = std::env::var("HOST_ID").unwrap_or_else(|_| format!("box-{}", std::env::var("REGION").unwrap_or_else(|_| "wnam".into())));
    let queue = std::env::var("TB_QUEUE").unwrap_or_else(|_| "ctf".into());
    let region = std::env::var("REGION").unwrap_or_else(|_| "wnam".into());
    let mut last_report = Instant::now();
    let mut batch_off: Option<Instant> = None;
    let mut last_roll = Instant::now();
    STEAL.with(|s| s.borrow_mut().sample(std::fs::read_to_string("/proc/stat").ok()));
    let net_build = crate::nettally::net_build();
    // (the minute report's period: TB_OPS_MS for a check, else a minute as opsRoom.ts)
    let ops_every = Duration::from_millis(std::env::var("TB_OPS_MS").ok().and_then(|v| v.parse().ok()).unwrap_or(60_000));
    let mut last_sweep = Instant::now();
    let t0 = Instant::now();
    let mut accept_retry = false;
    let mut accept_errs = 0u64;
    let nofile = raise_nofile();
    // rolling deploys (roomHost.ts): SIGTERM finishes the games, SIGINT ends them now; this start noted (restarts)
    unsafe {
        signal(15, on_signal as extern "C" fn(i32) as usize);
        signal(2, on_signal as extern "C" fn(i32) as usize);
    }
    let started_ms = now_ms();
    crate::totals::start();
    crate::health::note_run(&state_dir(), port, started_ms, false);
    crate::ticket::keep_uses(&state_dir(), port);
    say!("tb-rooms serving on {}:{port} (descriptors {nofile})", bind_addr());
    // (uring-01: the send path, off unless TB_URING=1 or the flag file says on; one line says which and why)
    crate::sendring::init(
        std::env::var("TB_URING").as_deref() == Ok("1"),
        // (the box's run folder, STATE_DIR as boxinfo.rs: one file for every port of the box, gone at a reboot, when
        // the setting decides again)
        Some(std::env::var("TB_URING_FILE").map(std::path::PathBuf::from).unwrap_or_else(|_| std::path::Path::new(&std::env::var("STATE_DIR").unwrap_or_else(|_| "/run/tagballs-rooms".into())).join("uring"))),
    );
    let drain_max = Duration::from_secs_f64(std::env::var("DRAIN_MAX_MIN").ok().and_then(|v| v.parse::<f64>().ok()).filter(|m| *m > 0.0).unwrap_or(45.0) * 60.0);
    let mut drain_at: Option<Instant> = None;
    let mut shutdown_at: Option<Instant> = None;
    // (the rolling pair's other process, asked every second while this one finishes its games)
    // (at once when the finishing starts, then every second: a room calm at that moment waits for the first answer, so
    // its close knows whether to give its pages the way there: sibling_known)
    let mut asked_at: Option<Instant> = None;
    std::thread::spawn(move || loop {
        if draining() && asked_at.map_or(true, |a| a.elapsed() >= Duration::from_secs(1)) {
            asked_at = Some(Instant::now());
            // (and whether it takes a roll's swap: its feats name roll-swap; the whole answer read, 256 KB at most)
            let (up, swap, lock, boot) = (|| {
                let addr: std::net::SocketAddr = format!("127.0.0.1:{}", port ^ 1).parse().ok()?;
                let mut s = std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(500)).ok()?;
                let _ = s.set_read_timeout(Some(Duration::from_millis(500)));
                s.write_all(b"GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nconnection: close\r\n\r\n").ok()?;
                let mut b = vec![];
                let _ = (&mut s).take(256 * 1024).read_to_end(&mut b);
                let up = b.starts_with(b"HTTP/1.1 200");
                // (its feats and its start id, from the answer's JSON)
                let h: Value = b.windows(4).position(|w| w == b"\r\n\r\n").and_then(|at| serde_json::from_slice(&b[at + 4..]).ok()).unwrap_or(Value::Null);
                let says = |f: &str| up && h["feats"].as_array().map_or(false, |a| a.iter().any(|x| x == f));
                let boot = h["boot"].as_str().filter(|x| up && !x.is_empty() && x.len() <= 64).unwrap_or("").to_string();
                Some((up, says("roll-swap"), says("room-lock"), boot))
            })()
            .unwrap_or((false, false, false, String::new()));
            SIBLING_UP.store(up, std::sync::atomic::Ordering::SeqCst);
            *crate::panics::lock(&SIBLING_BOOT) = boot;
            SIBLING_LOCK.store(lock, std::sync::atomic::Ordering::SeqCst);
            SIBLING_SWAP.store(swap, std::sync::atomic::Ordering::SeqCst);
            SIBLING_ASKED.store(true, std::sync::atomic::Ordering::SeqCst);
        }
        std::thread::sleep(Duration::from_millis(25));
    });
    let mut swept = Instant::now();
    let (rd_on, rd_pace) = read_limits(|k| std::env::var(k).ok());
    let mut turned = Instant::now();
    let mut late: Vec<(usize, u64)> = vec![];
    let (rd_slow, mut rd_tick, rd_over) = (read_slow_ticks(), 0u64, read_over_ms());
    let mut heads_q: VecDeque<(usize, u64, Instant)> = VecDeque::new();
    let mut closed_hist: VecDeque<u64> = VecDeque::new();
    // a socket's reads and what they held: read, handled, answered (inside panics::catch at both places it is used)
    macro_rules! read_and_handle {
        ($id:expr, $ms:expr) => {{
            let id: usize = $id;
            sp::count(sp::WAKE, 1);
            let more = conns[id].as_mut().map_or(false, |c| pull(c, rd_on, $ms));
            if let Some(c) = conns[id].as_mut().filter(|c| more && !c.late) {
                c.late = true;
                late.push((id, c.serial));
            }
            #[cfg(feature = "game-tls")]
            if let Some(c) = conns[id].as_mut() {
                let _p = sp::t(sp::AFTER_READ);
                tls_after_read(c);
            }
            let hd = sp::t(sp::HANDLE);
            handle(id, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            drop(hd);
            // (r2 P1-1: a pipe socket's end, once its pipe is read and handled: pull)
            if let Some(c) = conns[id].as_mut().filter(|c| c.eof && !c.closing && !more) {
                c.closing = true;
            }
            // (what the reads made, a pong or a join's init, goes now in one write, as cork does; the rest with the tick)
            if conns[id].as_ref().map_or(false, |c| !c.out.is_empty() && !c.writable_armed) {
                flush(&mut conns, id, &poll);
            }
        }};
    }
    // a socket's event: writable, readable (read now, or before the next tick: its read limits), closed by its peer;
    // then its finish once closing and written (a WebTransport pipe's messages up come here as readable: wt.rs up_due)
    macro_rules! socket_turn {
        ($id:expr, $writable:expr, $readable:expr, $hup:expr, $ms:expr) => {{
            let id: usize = $id;
            let turn_ms = $ms;
            // (a panic in what the socket said closes the room it was in, or only the socket: panics.rs)
            let res = crate::panics::catch(|| {
                if $writable {
                    flush(&mut conns, id, &poll);
                }
                if $readable {
                    let put_off = conns[id].as_mut().map_or(false, |c| {
                        c.hup |= $hup;
                        c.woke = c.woke.saturating_add(rd_on as u32);
                        rd_on && (!c.rd.wake(turn_ms) || c.late)
                    });
                    if put_off {
                        READS.with(|r| r.borrow_mut().late += 1);
                        if let Some(c) = conns[id].as_mut().filter(|c| !c.late) {
                            c.late = true;
                            late.push((id, c.serial));
                        }
                    } else {
                        READS.with(|r| r.borrow_mut().now += 1);
                        read_and_handle!(id, turn_ms);
                    }
                }
            });
            if let Err(e) = res {
                crashed(e, "a message", Some(id), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            }
            let closing = conns[id].as_ref().map(|c| c.closing && c.out.is_empty()).unwrap_or(false);
            if closing {
                if let Err(e) = crate::panics::catch(|| finish(id, &mut conns, &mut free, &mut rooms, &poll)) {
                    crashed(e, "a leave", Some(id), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                }
            }
        }};
    }
    loop {
        let mut now = Instant::now();
        if now.duration_since(swept) >= Duration::from_secs(60) {
            swept = now;
            crate::room::carry::sweep();
        }
        // (whatever this loop put in a WebTransport session's pipe outside the tick, a pong or a join's init from the read
        // turn among it, before the pace sleep: wt.rs wake. After the sleep it reached a WebTransport player up to
        // READ_PACE_US later than the WebSocket write in the read turn, srv1205 P3-7)
        crate::wt::wake();
        // (the pace: not before READ_PACE_US after the last turn for sockets, and never past the tick)
        if let Some(p) = rd_pace {
            let hold = (turned + p).min(next);
            if now < hold {
                let _i = sp::t(sp::IDLE);
                if sp::knob(sp::SPIN) {
                    while Instant::now() < hold {
                        std::hint::spin_loop();
                    }
                } else {
                    std::thread::sleep(hold - now);
                }
                now = Instant::now();
            }
        }
        let wake = sub_due(&rooms, next).map_or(next, |d| d.min(next));
        let wait = if sp::knob(sp::SPIN) { Duration::ZERO } else { wake.saturating_duration_since(now) };
        let _i = sp::t(sp::IDLE);
        if let Err(e) = poll.poll(&mut events, Some(wait)) {
            if e.kind() != ErrorKind::Interrupted {
                panic!("poll: {e}");
            }
        }
        drop(_i);
        if !events.is_empty() {
            turned = Instant::now();
        }
        sp::count(sp::EVENTS, events.iter().count() as u64);
        sp::dump();
        let turn_ms = now_ms();
        // a signal: SIGTERM (systemctl stop, a deploy) finishes the games, then exits; SIGINT ends them now
        match SIG.swap(0, std::sync::atomic::Ordering::SeqCst) {
            15 if !EXITING.load(std::sync::atomic::Ordering::SeqCst) => {
                EXITING.store(true, std::sync::atomic::Ordering::SeqCst);
                DRAINING.store(true, std::sync::atomic::Ordering::SeqCst);
                drain_at = Some(Instant::now());
                say!("finishing {} rooms, then exiting", rooms.iter().filter(|r| !r.closed).count());
            }
            2 => {
                shutdown_at.get_or_insert_with(Instant::now);
            }
            _ => {}
        }
        // (finishing without World, a local run: a calm room closes at once, nobody to tell)
        if draining() && world.is_none() && sibling_known() {
            let mut out = vec![];
            for r in rooms.iter_mut().filter(|r| !r.closed) {
                if r.room.players.iter().all(|p| p.bot.is_some()) || r.room.phase == crate::room::PHASE_COUNTDOWN || r.room.phase == crate::room::PHASE_WARMUP {
                    out.extend(stream::close_room(r, &mut conns, &mut by_name, None, None));
                }
            }
            for cid in out {
                flush(&mut conns, cid, &poll);
            }
        }
        // (R8: a deploy close held for its wave, close_room: tried again each turn until its wave comes)
        if draining() && rooms.iter().any(|r| r.swap_wait && !r.closed) {
            let mut out = vec![];
            for r in rooms.iter_mut().filter(|r| r.swap_wait && !r.closed) {
                out.extend(stream::close_room(r, &mut conns, &mut by_name, None, None));
            }
            for cid in out {
                flush(&mut conns, cid, &poll);
                if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                    finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                }
            }
        }
        // finishing: gone once no room is left and no counted write (a game's record) is still on its way to World
        // (worldcalls.rs); past DRAIN_MAX_MIN, everyone out now
        if let Some(at) = drain_at {
            let writes = world.map_or(0, |w| w.pending());
            if !rooms.iter().any(|r| !r.closed) {
                if writes == 0 {
                    exit_clean(&mut conns, &poll, port, started_ms);
                }
                if !WAIT_SAID.swap(true, std::sync::atomic::Ordering::SeqCst) {
                    say!("finishing: no rooms left, waiting for {writes} counted writes to World");
                }
            }
            if at.elapsed() > drain_max {
                shutdown_at.get_or_insert_with(Instant::now);
            }
        }
        // everyone out now (SIGINT, or the drain's limit): World forgets each room first (at most 2 s for its answers;
        // otherwise it kept routing the pages' redials here), then every room closes with 1012 and the process exits
        if let Some(at) = shutdown_at {
            DRAINING.store(true, std::sync::atomic::Ordering::SeqCst);
            for r in rooms.iter_mut().filter(|r| !r.closed && r.closing_since.is_none()) {
                r.st.w(cap).closing_since = Some(Instant::now());
                if let Some(w) = world {
                    w.ask("report", gone_body(&r.name), format!("gone\t{}", r.name));
                }
            }
            if world.is_none() || at.elapsed() >= Duration::from_secs(2) || !rooms.iter().any(|r| !r.closed) {
                let mut out = vec![];
                for r in rooms.iter_mut().filter(|r| !r.closed) {
                    out.extend(stream::close_room(r, &mut conns, &mut by_name, None, None));
                }
                for cid in out {
                    flush(&mut conns, cid, &poll);
                }
                // (R8: rooms held for their swap wave play on; the process goes once the last wave is out)
                if !rooms.iter().any(|r| !r.closed) {
                    // (a counted write still waiting for World is lost now: said once, for the operator)
                    if let Some(n) = world.map(|w| w.pending()).filter(|n| *n > 0) {
                        say!("world retry: {n} counted writes not sent at exit");
                    }
                    exit_clean(&mut conns, &poll, port, started_ms);
                }
            }
        }
        // (connections the last try couldn't take, out of descriptors: tried again every turn of the loop, since the
        // listener's readiness is edge-triggered and won't come again for those already waiting)
        if accept_retry {
            accept_retry = accept_all(&listener, &mut conns, &mut free, &poll, &mut accept_errs, rd_on, &mut heads_q);
        }
        for ev in events.iter() {
            if ev.token() == LISTEN {
                accept_retry = accept_all(&listener, &mut conns, &mut free, &poll, &mut accept_errs, rd_on, &mut heads_q);
                continue;
            }
            #[cfg(feature = "game-tls")]
            if ev.token() == TLS_WAKE {
                if let Some(rx) = tls_rx.as_ref() {
                    tls_adopt(rx, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                }
                continue;
            }
            // (its sockets are read below, from the list: wt.rs up_due)
            if ev.token() == WT_UP_WAKE {
                continue;
            }
            let id = ev.token().0;
            if ev.is_readable() || ev.is_read_closed() || ev.is_error() {
                if let Some(c) = conns.get_mut(id).and_then(|c| c.as_mut()) {
                    c.sock_rd = true;
                }
            }
            socket_turn!(id, ev.is_writable(), ev.is_readable(), ev.is_read_closed() || ev.is_error(), turn_ms);
        }
        // (WebTransport sessions whose messages came up by their pipes: each socket read as if it said readable, its
        // read limits and late list as any socket's; an entry whose socket closed, or whose slot has a new one, skipped)
        crate::wt::up_due(&mut up_due);
        if !up_due.is_empty() {
            turned = Instant::now();
            for (id, serial) in up_due.drain(..) {
                if conns.get(id).and_then(|c| c.as_ref()).map_or(true, |c| c.serial != serial || c.pipe.is_none()) {
                    continue;
                }
                socket_turn!(id, false, true, false, turn_ms);
            }
        }
        // (tools/log-check.ts only: TB_TEST_LOG lines a turn of the loop, never set on a box)
        for k in 0..crate::logq::test_lines() {
            say!("test log line {k} of a flood (TB_TEST_LOG)");
        }
        if !late.is_empty() && Instant::now() >= next {
            rd_tick += 1;
            for (id, serial) in std::mem::take(&mut late) {
                if !late_due(serial, conns[id].as_ref().map(|c| (c.late, c.serial))) {
                    continue;
                }
                let Some(c) = conns[id].as_mut() else { continue };
                // (a socket well past its wakes is taken out of the poll, guard.rs park: no event comes for it, and
                // its turn is every READ_SLOW_TICKS ticks, the sockets spread over them)
                if !c.parked && rd_slow > 1 && !c.hup && c.rd.slow(turn_ms) && poll.registry().deregister(&mut c.sock).is_ok() {
                    c.parked = true;
                    c.parked_at = turn_ms;
                    c.rd.park();
                    READS.with(|r| r.borrow_mut().parked += 1);
                }
                if c.parked && (rd_tick + id as u64) % rd_slow != 0 {
                    late.push((id, serial));
                    continue;
                }
                c.late = false;
                // (out of the poll no writable event comes: what waits to go is tried here)
                if c.parked && !c.out.is_empty() {
                    flush(&mut conns, id, &poll);
                }
                READS.with(|r| r.borrow_mut().tick += 1);
                if let Err(e) = crate::panics::catch(|| read_and_handle!(id, turn_ms)) {
                    crashed(e, "a message", Some(id), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                }
                if let Some(c) = conns[id].as_mut().filter(|c| c.parked && c.serial == serial) {
                    if !c.full && turn_ms - c.parked_at >= crate::guard::READ_PARK_MS {
                        c.parked = false;
                        c.rd.unpark(turn_ms);
                        let i = if c.writable_armed { Interest::READABLE | Interest::WRITABLE } else { Interest::READABLE };
                        if poll.registry().register(&mut c.sock, Token(id), i).is_err() {
                            c.closing = true;
                        }
                    }
                    if !c.late {
                        c.late = true;
                        late.push((id, serial));
                    }
                }
                if conns[id].as_ref().map_or(false, |c| c.closing && c.out.is_empty()) {
                    if let Err(e) = crate::panics::catch(|| finish(id, &mut conns, &mut free, &mut rooms, &poll)) {
                        crashed(e, "a leave", Some(id), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                    }
                }
            }
        }
        // (the test rooms' sub-steps due: their inputs, the sub-step, a sub-step snapshot or after the last the tick's
        // messages, tickrate.rs; consume point b, stream::sub_step)
        if sub_due(&rooms, next).map_or(false, |d| Instant::now() >= d) {
            let mut broke = vec![];
            for (ri, r) in rooms.iter_mut().enumerate() {
                if r.closed || crate::tickrate::owed(&r.room).is_none() {
                    continue;
                }
                if sub_at(&r.room, next).map_or(true, |d| Instant::now() < d) {
                    continue;
                }
                if let Err(e) = crate::panics::catch(|| {
                    crate::panics::at_room(ri);
                    stream::sub_step(&drv, r, &mut conns, &mut coded, &mut scratch, &mut fr, &poll);
                }) {
                    broke.push((e, r.gen));
                }
            }
            let broke: Vec<_> = broke.into_iter().filter_map(|e| unstamp(e, &rooms)).collect();
            for e in broke {
                crashed(e, "its step", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            }
            crate::wt::wake();
        }
        // the ticks due (up to 5 at once, as host.ts)
        let mut n = 0;
        while Instant::now() >= next && n < 5 {
            let late = Instant::now().duration_since(next).as_secs_f64() * 1000.0;
            LOOPD.with(|d| d.borrow_mut().note(late));
            let w0 = Instant::now();
            let _ta = sp::t(sp::TICK_ALL);
            // (send-prof research only: TB_SP_ONEPASS gives the old order, sendprof.rs onepass)
            let one = sp::onepass(st.ticks);
            let _tm = sp::t(if one { sp::T_ONE } else { sp::T_TWO });
            let mut broke = vec![];
            // (step 2, consume point c: each tick room's boundary, before the tick's first sub-step: its owed sub-steps
            // first (a late loop), then every event its stream holds, in order. No tick room here: nothing)
            if crate::tickrate::live() > 0 {
                for ri in 0..rooms.len() {
                    if rooms[ri].closed || rooms[ri].room.sim.sub_n <= 1 {
                        continue;
                    }
                    let r = &mut rooms[ri];
                    if let Err(e) = crate::panics::catch(|| {
                        crate::panics::at_room(ri);
                        while crate::tickrate::owed(&r.room).is_some() {
                            stream::sub_step(&drv, r, &mut conns, &mut coded, &mut scratch, &mut fr, &poll);
                        }
                    }) {
                        broke.push((e, r.gen));
                        continue;
                    }
                    if rooms[ri].stream.waiting() == 0 {
                        continue;
                    }
                    let mut ka = vec![];
                    let res = crate::panics::catch(|| {
                        crate::panics::at_room(ri);
                        if let Some(x) = drain(ri, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world, &mut ka) {
                            handle(x, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        }
                    });
                    if let Err(e) = res {
                        crashed(e, "its stream", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        continue;
                    }
                    ka_flush(ka, &mut conns, &rooms, &poll);
                }
            }
            if in_game_at.elapsed() >= Duration::from_secs(1) {
                in_game_at = Instant::now();
                // (ranked is alone: a place goes once its account plays a ranked game here, ranked_alone)
                for cid in stream::ranked_alone(&drv, &mut rooms) {
                    kick(cid, JOINED_ELSEWHERE, &mut conns, &mut free, &mut rooms, &poll);
                }
                stream::mark_in_game(&drv, &mut rooms);
            }
            // (two passes, room-eff-10: every room due steps first, then every stepped room makes its messages in the
            // same order; then every socket's writes below. Rooms share no game state, so each room's step and
            // messages are what they were; the step code and data stay in cache from one room to the next instead of
            // being pushed out by the message code between steps. A room's sockets are written after the last room
            // either way.)
            stepped.clear();
            let mut settle_q: Vec<usize> = vec![];
            let ph = sp::t(sp::PH_SIM);
            for (ri, r) in rooms.iter_mut().enumerate() {
                if r.closed {
                    continue;
                }
                // (a sandbox in slow motion steps on some loop ticks only: host.ts stepOne's owed steps, sandbox.rs)
                if stream::steps_due(&drv, r) == 0 {
                    continue;
                }
                if park(r) {
                    // (no wake gap or snapshot gap counted across the wait: opsRoom.ts's stalls are a busy loop's)
                    r.ops.last_start = None;
                    r.ops.last_snap = None;
                    // (a tick room's stream holds events: applied first, after this pass, close_empty_settled)
                    if r.stream.waiting() > 0 {
                        settle_q.push(ri);
                    } else {
                        stream::close_empty(&drv, r, &mut by_name, world);
                    }
                    continue;
                }
                // (made from its carry for a roll: still until its people are back, SWAP_HOLD at most, so the first one
                // back never plays while another's ball is missing; roll-swap)
                if let Some(at) = r.hold {
                    if at.elapsed() < SWAP_HOLD && !r.room.carry.balls.is_empty() {
                        continue;
                    }
                    r.st.w(cap).hold = None;
                }
                let s0 = Instant::now();
                // (opsRoom.ts: a new wake of the loop, 1 ms or more after the last one this room counted; a wake
                // under 10 s apart gives the gap, how late it was, and a stall at 40 ms late or more)
                let g = r.ops.last_start.map(|l| s0.duration_since(l).as_secs_f64() * 1000.0);
                if g.map_or(true, |g| g >= 1.0) {
                    if let Some(g) = g.filter(|g| *g < 10_000.0) {
                        r.ops.gap[ops_slot(g)] += 1;
                        r.ops.gap_max = r.ops.gap_max.max(g);
                        let behind = (g - 1000.0 / 60.0).max(0.0);
                        r.ops.late[ops_slot(behind)] += 1;
                        r.ops.late_max = r.ops.late_max.max(behind);
                        if behind >= 40.0 {
                            r.ops.stalls += 1;
                        }
                    }
                    r.ops.last_start = Some(s0);
                }
                // (the time between this room's snapshot sends: one a step)
                if let Some(l) = r.ops.last_snap {
                    let sg = s0.duration_since(l).as_secs_f64() * 1000.0;
                    if sg < 10_000.0 {
                        r.ops.snap_gap_max = r.ops.snap_gap_max.max(sg);
                        if sg > 100.0 {
                            r.ops.snap_gap100 += 1;
                        }
                    }
                }
                r.ops.last_snap = Some(s0);
                // (a panic in the room's step closes that room alone, after the others' steps: panics.rs)
                if let Err(e) = crate::panics::catch(|| {
                    crate::panics::at_room(ri);
                    let _s = sp::t(if one { sp::S_ONE } else { sp::S_TWO });
                    stream::step_sim(&drv, r);
                }) {
                    broke.push((e, r.gen));
                    continue;
                }
                let mut d_sim = s0.elapsed().as_secs_f64() * 1000.0;
                // (send-prof research only, TB_SP_ONEPASS: the old order, each room's messages right after its step)
                if one {
                    let s1 = Instant::now();
                    if let Err(e) = crate::panics::catch(|| {
                        crate::panics::at_room(ri);
                        let _o = sp::t(sp::O_ONE);
                        stream::step_out(&drv, r, &mut conns, &mut coded, &mut scratch, &mut fr);
                    }) {
                        broke.push((e, r.gen));
                        continue;
                    }
                    d_sim += s1.elapsed().as_secs_f64() * 1000.0;
                }
                stepped.push((ri, d_sim, one));
            }
            drop(ph);
            let ph = sp::t(sp::PH_OUT);
            let mut out_of_date = vec![];
            for &(ri, d_sim, done) in &stepped {
                let r = &mut rooms[ri];
                // (a test room: a page that did not say `tt` is closed after the grace, counted once a 60 Hz tick of the
                // loop, so the same wall time at every rate; its close is the room's
                // event, at the boundary)
                if r.room.sim.sub_n > 1 {
                    for s in r.seats.iter() {
                        if let Some(c) = s.conn.and_then(|cid| conns[cid].as_mut()) {
                            if c.ws && !c.closing && crate::tickrate::old_page_due(&r.room, &mut c.view) {
                                out_of_date.push(s.conn.unwrap());
                            }
                        }
                    }
                }
                let s1 = Instant::now();
                if done {
                } else if let Err(e) = crate::panics::catch(|| {
                    crate::panics::at_room(ri);
                    let _o = sp::t(sp::O_TWO);
                    // (a test room's tick is whole after its last sub-step: now only the first sub-step's snapshot,
                    // tickrate.rs; sub_step sends the tick's messages)
                    if crate::tickrate::owed(&r.room).is_some() {
                        stream::sub_out(&drv, r, &mut conns, 1);
                    } else {
                        stream::step_out(&drv, r, &mut conns, &mut coded, &mut scratch, &mut fr);
                    }
                }) {
                    broke.push((e, r.gen));
                    continue;
                }
                // (the room's tick: its step and its messages, not the other rooms' steps between them)
                let d = d_sim + if done { 0.0 } else { s1.elapsed().as_secs_f64() * 1000.0 };
                // (/healthz totals: the room's tick, its people with a socket and its bots, the step's time; totals.rs)
                {
                    use crate::totals::{add, T};
                    add(&T.room_ticks, 1);
                    add(&T.person_ticks, r.seats.iter().filter(|s| s.conn.is_some()).count() as u64);
                    add(&T.bot_ticks, r.room.players.iter().filter(|p| p.bot.is_some()).count() as u64);
                    add(&T.tick_us, (d * 1000.0) as u64);
                    // (live-cost-room: the same tick by kind of room, totals.rs kind_tick)
                    let (mut people, mut watchers, mut on_wt) = (0u64, 0u64, 0u64);
                    for c in r.seats.iter().filter_map(|s| s.conn).filter_map(|cid| conns.get(cid).and_then(|c| c.as_ref())) {
                        if c.net.spec { watchers += 1 } else { people += 1 }
                        on_wt += c.net.wt as u64;
                    }
                    let class = if r.room.hangout { 2 } else if r.room.eggs.egg.is_some() { 1 } else { 0 };
                    let bots = r.room.players.iter().filter(|p| p.bot.is_some()).count() as u64;
                    crate::totals::kind_tick(class, people, watchers, bots, on_wt, (d * 1000.0) as u64, r.net.down_moved());
                }
                // (its tick budget, tickBudget.ts: a slow room logged and listed, one on a map that isn't built in closed)
                let custom = r.room.next.published.iter().any(|m| r.room.map_def()["id"].as_str() == Some(m.as_str()));
                if let Some(v) = r.st.w(cap).budget.add(d, now_ms(), custom) {
                    let map = r.room.map_def()["id"].as_str().unwrap_or("").to_string();
                    let close = v == crate::maplimits::Verdict::Close;
                    say!("map-limits: slow room {} on {map}: p99 {:.1} ms, mean {:.1} ms{}", r.name, r.budget.p99, r.budget.mean, if close { ", closed" } else { "" });
                    SLOW.with(|l| {
                        let mut l = l.borrow_mut();
                        l.retain(|x| x.0 != r.name);
                        l.push((r.name.clone(), map, (r.budget.p99 * 10.0).round() / 10.0, (r.budget.mean * 10.0).round() / 10.0, now_ms()));
                        if l.len() > 20 {
                            l.remove(0);
                        }
                    });
                    r.st.w(cap).slow_close |= close;
                }
                r.ops.tick[ops_slot(d)] += 1;
                r.ops.tick_max = r.ops.tick_max.max(d);
                r.ops.ticks += 1;
                if r.ops.since.elapsed() >= ops_every {
                    if let Some(w) = &world {
                        let o = &r.ops;
                        let humans = r.room.players.iter().filter(|p| p.bot.is_none()).count();
                        let body = serde_json::json!({ "id": r.name, "kind": queue.chars().take(24).collect::<String>(), "players": humans, "bots": r.room.players.len() - humans, "ticks": o.ticks, "tick": hist_pack(&o.tick), "tickMax": (o.tick_max * 100.0).round() / 100.0, "gap": hist_pack(&o.gap), "gapMax": o.gap_max.round(), "stalls": o.stalls, "frozen": false, "region": std::env::var("REGION").unwrap_or_else(|_| "wnam".into()), "map": r.room.map_def()["name"], "runsOn": "rust", "late": hist_pack(&o.late), "lateMax": o.late_max.round(), "snapGapMax": o.snap_gap_max.round(), "snapGap100": o.snap_gap100, "host": host_id });
                        let mut body = body;
                        if r.wire_keys > 0 {
                            body["wireKeys"] = r.wire_keys.into();
                        }
                        // (bandwidth this minute, nettally.rs: absent with nothing counted)
                        if let Some(v) = r.net.take() {
                            body["net"] = v.into();
                            body["netSw"] = crate::nettally::net_sw().into();
                            if !net_build.is_empty() {
                                body["netBuild"] = net_build.as_str().into();
                            }
                        }
                        w.post("ops-room", body.to_string());
                    }
                    let (last, last_snap) = (r.ops.last_start, r.ops.last_snap);
                    r.last_late = Some((r.ops.late, r.ops.late_max));
                    r.st.w(cap).wire_keys = 0;
                    r.ops = Ops::new();
                    r.ops.last_start = last;
                    r.ops.last_snap = last_snap;
                }
                if r.stream.waiting() > 0 {
                    settle_q.push(ri);
                } else {
                    stream::close_empty(&drv, r, &mut by_name, world);
                }
            }
            drop(ph);
            for ri in std::mem::take(&mut settle_q) {
                close_empty_settled(&stream::tick_cap(&drv), ri, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            }
            let broke: Vec<_> = broke.into_iter().filter_map(|e| unstamp(e, &rooms)).collect();
            for e in broke {
                crashed(e, "its step", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            }
            for cid in out_of_date {
                kick_seated(cid, crate::tickrate::OLD_PAGE, &mut conns, &mut free, &mut rooms, &poll);
            }
            // every socket's writes for the tick; a closing one whose last bytes went is gone (no event may come for it)
            let _fa = sp::t(sp::FLUSH_ALL);
            tick_sends(&mut conns, &poll, st.ticks, |conns, id| {
                if conns[id].as_ref().map_or(false, |c| c.closing && c.out.is_empty() && c.linger.is_none()) {
                    if let Err(e) = crate::panics::catch(|| finish(id, conns, &mut free, &mut rooms, &poll)) {
                        crashed(e, "a leave", Some(id), conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                    }
                }
            });
            // (the tick's bytes for WebTransport sessions, put in their pipes above: one wake of the wt thread, wt.rs)
            crate::wt::wake();
            st.work.push(w0.elapsed().as_secs_f64() * 1000.0);
            st.late.push(late);
            st.ticks += 1;
            next += TICK;
            n += 1;
        }
        // (rooms World moved to another server, room-handoff: closed with 1012 as for a deploy, without the pair's carry
        // file (World handed the checkpoint to where its name is now); their pages dial the name again)
        for name in HANDOFF_GO.with(|g| std::mem::take(&mut *g.borrow_mut())) {
            if let Some(&ri) = by_name.get(&name) {
                say!("handoff: {name} moved, its pages dial again");
                let out = stream::close_room(&mut rooms[ri], &mut conns, &mut by_name, None, Some(&[0x03, 0xf4, b'u', b'p', b'd', b'a', b't', b'e']));
                for cid in out {
                    flush(&mut conns, cid, &poll);
                    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                        finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                    }
                }
            }
        }
        // World's answers to the rooms' asks: the golden ball's grants (golden.rs: {result: {credits} | null})
        if let Some(w) = world {
            let got = std::mem::take(&mut *crate::panics::lock(&w.answers));
            // (a panic in a room taking its answer closes that room alone: panics.rs)
            let mut broke = vec![];
            for (tag, ans) in got {
                let f: Vec<&str> = tag.split('\t').collect();
                // (World forgot a room closing for a deploy: it closes now, its pages dialing it again)
                if f.len() == 2 && f[0] == "gone" {
                    let _ = ans;
                    if let Some(&ri) = by_name.get(f[1]) {
                        let out = stream::close_room(&mut rooms[ri], &mut conns, &mut by_name, None, None);
                        for cid in out {
                            flush(&mut conns, cid, &poll);
                            if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                                finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                            }
                        }
                    }
                    continue;
                }
                // (a report's answer: World's next scheduled site update, or none; no answer: the next report goes whatever
                // it says, roomHost.ts pace.failed)
                if f.len() == 2 && f[0] == "report" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    match ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()) {
                        Some(v) => {
                            // (the beat, guest chat setting and rotation version a newer World names: worldcalls.rs)
                            rooms[ri].pace.set_beat(&v);
                            w.note_answer(&v);
                            broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Update(v.clone())); }).err().map(|e| stamp(e, &rooms)))
                        }
                        None => rooms[ri].pace.failed(),
                    }
                    continue;
                }
                // (the rooms' reports in one call: the one answer to each of them; none (an older World or Worker that
                // doesn't take 'reports', or no answer): each room's next report goes whatever it says, alone for
                // BATCH_OFF, reportPace.ts ReportBatch)
                if f.len() >= 2 && f[0] == "reports" {
                    let v = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok());
                    if v.is_none() {
                        batch_off = Some(Instant::now() + Duration::from_secs(600));
                    }
                    for name in &f[1..] {
                        let Some(&ri) = by_name.get(*name) else { continue };
                        match &v {
                            Some(v) => {
                                rooms[ri].pace.set_beat(v);
                                w.note_answer(v);
                                broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Update(v.clone())); }).err().map(|e| stamp(e, &rooms)))
                            }
                            None => rooms[ri].pace.failed(),
                        }
                    }
                    continue;
                }
                // (a game's record saved: each person's own end; no answer, nothing more, as roomHost.ts's results {})
                if f.len() == 3 && f[0] == "record" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    let res = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()).map(|v| v["results"].clone()).unwrap_or(Value::Null);
                    if let Ok(n) = f[2].parse() {
                        broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Record(n, res.clone())); }).err().map(|e| stamp(e, &rooms)));
                    }
                    continue;
                }
                // (a write's answer, kudos.rs: none (a failed call) as roomHost.ts's post throwing)
                if f.len() == 3 && f[0] == "w" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    let v = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok());
                    if let Ok(n) = f[2].parse() {
                        broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::WorldAns(n, v.clone())); }).err().map(|e| stamp(e, &rooms)));
                    }
                    continue;
                }
                // (a scrim's seat for a join waiting on it: kept on the socket, the join goes on, scrims.rs; no
                // answer: unknown, as host.ts's catch, and the next join asks again)
                if f.len() == 4 && f[0] == "ks" {
                    let (Ok(cid), Ok(n)) = (f[2].parse::<usize>(), f[3].parse::<u64>()) else { continue };
                    let ok = conns.get(cid).and_then(|c| c.as_ref()).map_or(false, |c| !c.closing && !c.eof && c.kwait.as_ref().map_or(false, |g| g.0.n == n));
                    if !ok {
                        continue;
                    }
                    let c = conns[cid].as_mut().unwrap();
                    let (g, gs) = c.kwait.take().unwrap();
                    let a = Some(ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()));
                    c.kscrim = a;
                    let res = crate::panics::catch(|| {
                        if stream::join(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world, &g.head, &g.path, &g.t, g.ticket, gs) {
                            handle(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        }
                    });
                    if let Err(e) = res {
                        crashed(e, "a message", Some(cid), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                    }
                    if conns[cid].as_ref().map_or(false, |c| c.closing && c.out.is_empty() && c.linger.is_none()) {
                        finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                    }
                    continue;
                }
                // (a custom game's setup from World: the joins waiting for it go on, then what their pages sent
                // meanwhile; custom.rs)
                if f.len() == 2 && f[0] == "config" {
                    let name = f[1].to_string();
                    let cfg = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()).unwrap_or(Value::Null);
                    CONFIGS.with(|m| m.borrow_mut().insert(name.clone(), Some(cfg)));
                    let waiting: Vec<usize> = conns.iter().enumerate().filter(|(_, c)| c.as_ref().map_or(false, |c| !c.closing && !c.eof && c.cwait.as_ref().map_or(false, |g| g.ticket["room"].as_str() == Some(name.as_str())))).map(|(k, _)| k).collect();
                    for cid in waiting {
                        let g = conns[cid].as_mut().unwrap().cwait.take().unwrap();
                        // (a panic here is the join's room's, as a message's: panics.rs)
                        let res = crate::panics::catch(|| {
                            if stream::join(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world, &g.head, &g.path, &g.t, g.ticket, None) {
                                handle(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                            }
                        });
                        if let Err(e) = res {
                            crashed(e, "a custom game's setup", Some(cid), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        }
                        if conns[cid].as_ref().map_or(false, |c| c.closing && c.out.is_empty() && c.linger.is_none()) {
                            if let Err(e) = crate::panics::catch(|| finish(cid, &mut conns, &mut free, &mut rooms, &poll)) {
                                crashed(e, "a leave", Some(cid), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                            }
                        }
                    }
                    // (a setup that opened no room is asked again by the next join, as roomHost.ts ensureRoom)
                    CONFIGS.with(|m| m.borrow_mut().remove(&name));
                    continue;
                }
                // (Party mode's community maps: party.rs)
                if f.len() == 2 && f[0] == "party" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    let v = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok());
                    broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Pool(v.clone())); }).err().map(|e| stamp(e, &rooms)));
                    continue;
                }
                // (a map a custom game asked for by id: custom.rs)
                if f.len() == 3 && f[0] == "map" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    let def = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()).map(|v| v["map"].clone()).filter(|m| m.is_object());
                    if let Ok(n) = f[2].parse() {
                        broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Map(n, def)); }).err().map(|e| stamp(e, &rooms)));
                    }
                    continue;
                }
                // (a group member's seat: the join goes on, then what its page sent meanwhile; a socket gone or a newer
                // ask: dropped. No answer: no seat, as host.ts's catch)
                if f.len() == 3 && f[0] == "gs" {
                    let (Ok(cid), Ok(n)) = (f[1].parse::<usize>(), f[2].parse::<u64>()) else { continue };
                    let ok = conns.get(cid).and_then(|c| c.as_ref()).map_or(false, |c| !c.closing && !c.eof && c.gwait.as_ref().map_or(false, |g| g.n == n));
                    if !ok {
                        continue;
                    }
                    let g = conns[cid].as_mut().unwrap().gwait.take().unwrap();
                    // (a panic here, World's answer read included, is the join's room's, as a message's: panics.rs)
                    let res = crate::panics::catch(|| {
                        let seat = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()).and_then(|v| crate::room::groups::parse_seat(&v));
                        if stream::join(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world, &g.head, &g.path, &g.t, g.ticket, Some(seat)) {
                            handle(cid, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        }
                    });
                    if let Err(e) = res {
                        crashed(e, "a group seat", Some(cid), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                    }
                    if conns[cid].as_ref().map_or(false, |c| c.closing && c.out.is_empty() && c.linger.is_none()) {
                        if let Err(e) = crate::panics::catch(|| finish(cid, &mut conns, &mut free, &mut rooms, &poll)) {
                            crashed(e, "a leave", Some(cid), &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                        }
                    }
                    continue;
                }
                if f.len() == 5 && f[0] == "golden" {
                    let Some(&ri) = by_name.get(f[1]) else { continue };
                    let cr = ans.and_then(|a| serde_json::from_str::<Value>(&a).ok()).and_then(|v| v["result"]["credits"].as_f64()).map(|c| c.max(0.0) as u32);
                    if let (Ok(id), Ok(joined), Ok(life)) = (f[2].parse(), f[3].parse(), f[4].parse()) {
                        broke.extend(crate::panics::in_room(ri, || { stream::call(&mut rooms[ri], ri, stream::Call::Golden(id, joined, life, cr)); }).err().map(|e| stamp(e, &rooms)));
                    }
                }
            }
            let broke: Vec<_> = broke.into_iter().filter_map(|e| unstamp(e, &rooms)).collect();
            for e in broke {
                crashed(e, "a World answer", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
            }
        }
        // (a room over its tick budget: its players told why and the room closed, as roomHost.ts endRoom)
        if rooms.iter().any(|r| r.slow_close && !r.closed) {
            let mut out_conns = vec![];
            for r in rooms.iter_mut().filter(|r| r.slow_close && !r.closed) {
                r.st.w(cap).slow_close = false;
                out_conns.extend(stream::close_room(r, &mut conns, &mut by_name, Some(crate::maplimits::SLOW_ROOM_MSG), None));
                if let Some(w) = &world {
                    w.post("report", serde_json::json!({ "id": r.name, "summary": null }).to_string());
                }
            }
            for cid in out_conns {
                flush(&mut conns, cid, &poll);
                if let Some(c) = conns[cid].as_mut() {
                    c.room = None;
                }
                if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                    finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                }
            }
        }
        // each room's report for the rooms list and matchmaking, every 2 s when it changed (else every 8 s); the
        // maintenance switch: everyone out with its message
        // (and at once when a room's last person left: reportPace.ts reportEvery)
        let gone = rooms.iter_mut().fold(false, |a, r| stream::people_gone(&drv, r) | a);
        if gone || last_report.elapsed() >= Duration::from_millis(crate::worldcalls::REPORT_CHECK_MS) {
            last_report = Instant::now();
            if let Some(w) = &world {
                // (the rooms open here: none, and the state thread's reads slow down, worldcalls.rs)
                w.busy.store(rooms.iter().filter(|r| !r.closed).count(), std::sync::atomic::Ordering::SeqCst);
                let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
                let maint = crate::panics::lock(&w.maintenance).clone();
                // (the staff's guest chat setting, for every room here: chat.rs)
                let gchat = crate::panics::lock(&w.guest_chat).clone();
                // (World's saved rotation, read once: no lock held while a room reads it)
                let saved = crate::panics::lock(&w.saved).clone();
                let mut out_conns = vec![];
                // (a panic in a room's report or its maps closes that room alone: panics.rs)
                let mut broke = vec![];
                let mut due: Vec<(String, String)> = vec![];
                for (ri, r) in rooms.iter_mut().enumerate().filter(|(_, r)| !r.closed) {
                    if let Some(m) = &gchat {
                        stream::call(r, ri, stream::Call::GuestChat(m.clone()));
                    }
                    if let Some(msg) = &maint {
                        // (roomHost.ts endRoom: everyone out with the message, the room closed)
                        out_conns.extend(stream::close_room(r, &mut conns, &mut by_name, Some(msg), None));
                        w.post("report", serde_json::json!({ "id": r.name, "summary": null }).to_string());
                        continue;
                    }
                    // (closing: World has been told it's gone; no report may list it again; no answer in 2 s: closed)
                    if let Some(since) = r.closing_since {
                        if since.elapsed() >= Duration::from_secs(2) {
                            out_conns.extend(stream::close_room(r, &mut conns, &mut by_name, None, None));
                        }
                        continue;
                    }
                    if let Some(sv) = saved.as_ref() {
                        let edits = sv["overrides"].to_string();
                        match &r.edits_seen {
                            None => r.st.w(cap).edits_seen = Some(edits),
                            Some(e) if *e != edits => {
                                if !r.room.next.rotations.is_empty() {
                                    if let Err(e) = crate::panics::in_room(ri, || { stream::call(r, ri, stream::Call::TakeMaps(sv.clone())); }) {
                                        broke.push((e, r.gen));
                                        continue;
                                    }
                                }
                                r.st.w(cap).edits_seen = Some(edits);
                            }
                            _ => {}
                        }
                    }
                    // (the week turned: World's saved rotation read again, the new week's maps from the next pick)
                    if r.week_at.map_or(false, |at| now_ms >= at) {
                        r.st.w(cap).week_at = None;
                        if let Some(sv) = saved.as_ref() {
                            if let Err(e) = crate::panics::in_room(ri, || { stream::call(r, ri, stream::Call::ApplySaved(sv.clone())); }) {
                                broke.push((e, r.gen));
                                continue;
                            }
                            r.st.w(cap).week_at = week_turn_at(sv).filter(|_| sv["weekEnds"].as_f64().map_or(false, |e| e > now_ms));
                        }
                    }
                    // a rolling deploy: at a calm moment (nobody in it, or between games: deployHandoff.ts
                    // calmForHandoff) the room closes and its players rejoin on the new process
                    // (free play and Hangout rooms are calm whenever: no game to finish, hangrooms.rs)
                    let calm = r.room.players.iter().all(|p| p.bot.is_some()) || r.room.phase == crate::room::PHASE_COUNTDOWN || r.room.phase == crate::room::PHASE_WARMUP || r.room.free_playing || r.room.hangout || r.room.sandbox.is_some();
                    if draining() && calm && sibling_known() {
                        say!("room {} closes for the deploy", r.name);
                        r.st.w(cap).closing_since = Some(Instant::now());
                        w.ask("report", gone_body(&r.name), format!("gone\t{}", r.name));
                        continue;
                    }
                    // (finishing its games: World sends it no one new, roomHost.ts `drain`, worker.ts boxOk)
                    let mut rep = match crate::panics::in_room(ri, || {
                        let mut rep = r.room.report_json(&r.name, &host_id, port, &region, &queue, now_ms);
                        // (a custom game's own parts: its code, title, password, listed; custom.rs)
                        r.room.custom_summary(&mut rep);
                        // (room-lock: its password's hash, "" for none: World keeps it with the code's setup and gives
                        // it to every room made for the code, config/<code>)
                        if r.room.private() && r.room.custom.code.is_some() {
                            rep["lock"] = r.room.lock_now().into();
                        }
                        rep
                    }) {
                        Ok(rep) => rep,
                        Err(e) => {
                            broke.push((e, r.gen));
                            continue;
                        }
                    };
                    if draining() {
                        rep["drain"] = true.into();
                    }
                    let body = rep.to_string();
                    if r.pace.due(&body) {
                        // (the answer carries the next site update, for the room's hold: updatehold.rs)
                        due.push((r.name.clone(), body));
                    }
                }
                // (one alone as 'report', as before; two or more in one 'reports' call, one answer for all of them)
                if due.len() == 1 || batch_off.map_or(false, |t| t > Instant::now()) {
                    for (name, body) in due {
                        w.ask("report", body, format!("report\t{name}"));
                    }
                } else if !due.is_empty() {
                    let names: Vec<String> = due.iter().map(|d| d.0.clone()).collect();
                    let bodies: Vec<String> = due.into_iter().map(|d| d.1).collect();
                    w.ask("reports", format!("{{\"reports\":[{}]}}", bodies.join(",")), format!("reports\t{}", names.join("\t")));
                }
                for cid in out_conns {
                    flush(&mut conns, cid, &poll);
                    if let Some(c) = conns[cid].as_mut() {
                        c.room = None;
                    }
                    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                        finish(cid, &mut conns, &mut free, &mut rooms, &poll);
                    }
                }
                let broke: Vec<_> = broke.into_iter().filter_map(|e| unstamp(e, &rooms)).collect();
                for e in broke {
                    crashed(e, "its report", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                }
            }
        }
        if Instant::now().duration_since(next) > Duration::from_millis(250) {
            next = Instant::now() + TICK;
        }
        // (a request's headers in 20 s, roomHost.ts headersTimeout; the guard's full buckets forgotten)
        if last_sweep.elapsed() >= Duration::from_secs(1) {
            last_sweep = Instant::now();
            let head_ms = Duration::from_millis(crate::guard::HEAD_MS);
            let late: Vec<usize> = conns.iter().enumerate().filter_map(|(i, c)| c.as_ref().filter(|c| (!c.ws && c.born.elapsed() >= Duration::from_millis(crate::guard::HEADERS_MS)) || (rd_on && c.pre && c.born.elapsed() >= head_ms) || c.linger.map_or(false, |l| l.elapsed() >= Duration::from_secs(2))).map(|_| i)).collect();
            for cid in late {
                if conns[cid].as_ref().map_or(false, |c| c.pre) {
                    HEADN.with(|n| n.borrow_mut().late += 1);
                }
                if let Err(e) = crate::panics::catch(|| drop_conn(cid, &mut conns, &mut free, &mut rooms, &poll)) {
                    crashed(e, "a leave", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                }
            }
            heads_q.retain(|&(id, serial, _)| conns[id].as_ref().map_or(false, |c| c.pre && c.serial == serial));
            if rd_on {
                let t = now_ms();
                let (mut parked_now, mut over_now, mut cut) = (0u64, 0u64, vec![]);
                for (i, c) in conns.iter_mut().enumerate() {
                    let Some(c) = c.as_mut().filter(|c| c.linger.is_none()) else { continue };
                    parked_now += c.parked as u64;
                    if past_allowance(c, t) {
                        over_now += 1;
                        if t - *c.over.get_or_insert(t) >= rd_over {
                            cut.push(i);
                        }
                    } else {
                        c.over = None;
                    }
                }
                READS.with(|r| {
                    let mut r = r.borrow_mut();
                    (r.parked_now, r.over_now) = (parked_now, over_now);
                    r.closed += cut.len() as u64;
                    closed_hist.push_back(r.closed);
                    if closed_hist.len() > 61 {
                        closed_hist.pop_front();
                    }
                    r.closed_min = r.closed - closed_hist.front().copied().unwrap_or(0);
                });
                for cid in cut {
                    if let Err(e) = crate::panics::catch(|| cut_off(cid, &mut conns, &mut free, &mut rooms, &poll)) {
                        crashed(e, "a leave", None, &mut conns, &mut free, &mut rooms, &mut by_name, setup.as_ref(), &js, &mut init, &poll, world);
                    }
                }
            }
            GUARD.with(|g| g.borrow_mut().sweep(now_ms()));
            // (memory, mem-01: a socket's buffers back to their everyday size once empty)
            for c in conns.iter_mut().flatten() {
                trim_bufs(c);
            }
            // (adapt-03: a session that came by a move key and did not say its second secret in MOVE_PROOF_MS: gone)
            let late: Vec<usize> = conns.iter().enumerate().filter(|(_, c)| c.as_ref().map_or(false, |c| c.swait.as_ref().map_or(false, |w| w.2.elapsed().as_secs_f64() * 1000.0 > crate::ticket::MOVE_PROOF_MS))).map(|(k, _)| k).collect();
            for k in late {
                drop_conn(k, &mut conns, &mut free, &mut rooms, &poll);
            }
            let stuck: Vec<usize> = conns.iter().enumerate().filter(|(_, c)| c.as_ref().map_or(false, |c| c.mv_wait.map_or(false, |w| w.0.elapsed().as_secs_f64() * 1000.0 > crate::ticket::MOVE_SWITCH_MS))).map(|(k, _)| k).collect();
            for k in stuck {
                say!("move: no `sw` on the new connection in time; dropped, the game stays where it was");
                drop_conn(k, &mut conns, &mut free, &mut rooms, &poll);
            }
            #[cfg(feature = "game-tls")]
            if crate::gametls::on() {
                for c in conns.iter_mut().flatten() {
                    if c.played != 0 && c.played != 3 && c.room.is_some() && !c.closing && c.born.elapsed() >= crate::gametls::played_need(c.played == 2) && crate::gametls::seated(&c.gip, c.played == 2) {
                        c.played = 3;
                    }
                }
            }
            // (several processes on a box: this one's counts for the others' /healthz, roomProcs.ts)
            let c = counts(&rooms);
            // (/healthz totals: the most rooms and people, a second's look; totals.rs)
            crate::totals::peak(&crate::totals::T.peak_rooms, c.rooms as u64);
            crate::totals::peak(&crate::totals::T.peak_people, c.players as u64);
            BOX.get().unwrap().share(c);
        }
        // (the loop's pause and the machine's steal, every 10 s: health.rs)
        if last_roll.elapsed() >= Duration::from_secs(10) {
            last_roll = Instant::now();
            LOOPD.with(|d| d.borrow_mut().roll());
            STEAL.with(|s| s.borrow_mut().sample(std::fs::read_to_string("/proc/stat").ok()));
            if rd_on {
                let m = tcp_mem(std::fs::read_to_string("/proc/net/sockstat").ok(), std::fs::read_to_string("/proc/sys/net/ipv4/tcp_mem").ok());
                READS.with(|r| r.borrow_mut().tcp_mem = m);
            }
        }
        // (no host report: World reads this process's /healthz itself for its `<HOST_ID>-rust` row and refuses
        // `ops-host` from it, rustTest.ts)
        if st.since.elapsed() >= Duration::from_secs(10) {
            report(&mut st, rooms.iter().filter(|r| !r.closed).count(), conns.iter().filter(|c| c.is_some()).count(), t0);
        }
        let _ = t0;
    }
}

#[allow(clippy::too_many_arguments)]
fn accept_all(listener: &TcpListener, conns: &mut Vec<Option<Conn>>, free: &mut Vec<usize>, poll: &Poll, errs: &mut u64, on: bool, heads_q: &mut VecDeque<(usize, u64, Instant)>) -> bool {
    let mut accepts = 0u32;
    loop {
        if on && accepts >= crate::guard::ACCEPTS_PER_TURN {
            return true;
        }
        accepts += 1;
        match listener.accept() {
            Ok((mut sock, addr)) => {
                let _ = sock.set_nodelay(true);
                let peer = match addr.ip() { std::net::IpAddr::V6(v) => v.to_ipv4_mapped().map_or(v.to_string(), |a| a.to_string()), a => a.to_string() };
                if on {
                    use std::os::fd::AsRawFd;
                    crate::guard::small_rcvbuf(sock.as_raw_fd());
                    let mut took = HEADS.with(|h| h.borrow_mut().open(&peer));
                    if took == Err(crate::guard::HeadsFull::All) {
                        // (the oldest socket still before its headers' end makes room)
                        while heads_q.front().map_or(false, |&(i, serial, _)| !conns[i].as_ref().map_or(false, |c| c.pre && c.serial == serial)) {
                            heads_q.pop_front();
                        }
                        if !heads_q.is_empty() {
                            let old = heads_q.pop_front().map_or(usize::MAX, |e| e.0);
                            if let Some(mut c) = conns.get_mut(old).and_then(|c| c.take()) {
                                heads_done(&mut c);
                                let _ = poll.registry().deregister(&mut c.sock);
                                free.push(old);
                            }
                            HEADN.with(|n| n.borrow_mut().stale += 1);
                            took = HEADS.with(|h| h.borrow_mut().open(&peer));
                        }
                    }
                    match took {
                        Ok(()) => {}
                        Err(why) => {
                            HEADN.with(|n| match why {
                                crate::guard::HeadsFull::Address => n.borrow_mut().full_ip += 1,
                                crate::guard::HeadsFull::All => n.borrow_mut().full_all += 1,
                            });
                            continue;
                        }
                    }
                }
                let id = free.pop().unwrap_or_else(|| { conns.push(None); conns.len() - 1 });
                if poll.registry().register(&mut sock, Token(id), Interest::READABLE).is_err() {
                    free.push(id);
                    if on {
                        HEADS.with(|h| h.borrow_mut().done(&peer));
                    }
                    continue;
                }
                let serial = next_serial();
                if on {
                    heads_q.push_back((id, serial, Instant::now()));
                }
                let rd = if on { crate::guard::ReadBudget::new_pre(now_ms()) } else { crate::guard::ReadBudget::new(now_ms()) };
                conns[id] = Some(Conn { sock, rbuf: vec![], out: vec![], ws: false, closing: false, room: None, seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer, gip: String::new(), admitted: false, born: Instant::now(), budget: None, rd, late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial, pre: on, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, #[cfg(feature = "game-tls")] tls: None, #[cfg(feature = "game-tls")] tlsm: Default::default(), #[cfg(feature = "game-tls")] enc: 0, #[cfg(feature = "game-tls")] played: 0 });
            }
            Err(e) if e.kind() == ErrorKind::WouldBlock => return false,
            Err(e) if e.kind() == ErrorKind::Interrupted || e.kind() == ErrorKind::ConnectionAborted => continue,
            Err(e) => {
                // (the first and then every 1000th, so a long spell doesn't flood the log)
                if *errs % 1000 == 0 {
                    warn_line!("accept failed ({} so far): {e}", *errs + 1);
                }
                *errs += 1;
                return true;
            }
        }
    }
}
#[repr(C)]
struct Rlimit {
    cur: u64,
    max: u64,
}
extern "C" {
    fn getrlimit(res: i32, r: *mut Rlimit) -> i32;
    fn setrlimit(res: i32, r: *const Rlimit) -> i32;
}
/// the open-file limit's soft value up to its hard one (65,536 at most): every socket is a descriptor, and a low soft
/// limit (1,024 by default, less in some units) stops the accepts well under the guard's 2,000. Returns the limit now.
fn raise_nofile() -> u64 {
    let res = if cfg!(target_os = "linux") { 7 } else { 8 };
    let mut r = Rlimit { cur: 0, max: 0 };
    if unsafe { getrlimit(res, &mut r) } != 0 {
        return 0;
    }
    let want = r.max.min(65_536);
    if r.cur < want {
        let n = Rlimit { cur: want, max: r.max };
        if unsafe { setrlimit(res, &n) } == 0 {
            r.cur = want;
        }
    }
    r.cur
}

fn report(st: &mut Stats, rooms: usize, conns: usize, t0: Instant) {
    let q = |v: &mut Vec<f64>, p: f64| { v.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal)); if v.is_empty() { 0.0 } else { v[((v.len() - 1) as f64 * p) as usize] } };
    let mut ru: libc_rusage = unsafe { std::mem::zeroed() };
    unsafe { getrusage(0, &mut ru) };
    let cpu = ru.utime.0 as f64 + ru.utime.1 as f64 / 1e6 + ru.stime.0 as f64 + ru.stime.1 as f64 / 1e6;
    let (wp50, wp99, wmax) = (q(&mut st.work, 0.5), q(&mut st.work, 0.99), q(&mut st.work, 1.0));
    let (lp50, lp99, lmax) = (q(&mut st.late, 0.5), q(&mut st.late, 0.99), q(&mut st.late, 1.0));
    say!(
        "RS_JSON {{\"t\":{:.1},\"rooms\":{rooms},\"conns\":{conns},\"ticks\":{},\"cpuS\":{cpu:.3},\"maxrssMb\":{:.1},\"work\":{{\"p50\":{wp50:.3},\"p99\":{wp99:.3},\"max\":{wmax:.3}}},\"late\":{{\"p50\":{lp50:.3},\"p99\":{lp99:.3},\"max\":{lmax:.3}}},\"brain\":{}}}",
        t0.elapsed().as_secs_f64(),
        st.ticks,
        ru.maxrss as f64 / if cfg!(target_os = "macos") { 1048576.0 } else { 1024.0 },
        crate::brain::BOOKS.json()
    );
    st.work.clear();
    st.late.clear();
    st.ticks = 0;
    st.since = Instant::now();
}
#[repr(C)]
struct libc_rusage {
    utime: (i64, i64),
    stime: (i64, i64),
    maxrss: i64,
    rest: [i64; 13],
}
extern "C" {
    fn getrusage(who: i32, r: *mut libc_rusage) -> i32;
}

/// the tick's writes (serve, FLUSH_ALL), each socket's `done` after them (its finish once closing and written): through
/// io_uring while it is on (sendring.rs), else socket by socket. The tick's first hand-off to the kernel and its last, by
/// path, go to /healthz sendTick (the plain path's last is the loop's end, finishes included: a few a second). true:
/// io_uring sent them
fn tick_sends(conns: &mut [Option<Conn>], poll: &Poll, tick: u64, mut done: impl FnMut(&mut [Option<Conn>], usize)) -> bool {
    // (uring-00: the loop starts at another socket each tick, so no player's bytes always go last; the same sends, in
    // the same order a socket)
    let (nc, rot) = (conns.len(), send_start(tick, conns.len()));
    // (the flag file on sendring's own clock: `tick` is the report window's count, reset every 10 s, uring-02)
    crate::sendring::check();
    let sends_at = Instant::now();
    let mut tm = crate::sendring::Tm::default();
    #[cfg(target_os = "linux")]
    let uring = crate::sendring::on() && {
        flush_all_uring(conns, poll, rot, &mut tm);
        true
    };
    #[cfg(not(target_os = "linux"))]
    let uring = false;
    if uring && tm.first.is_some() {
        tm.last = Some(Instant::now());
    }
    for k in 0..nc {
        let id = (rot + k) % nc;
        if !uring && conns[id].as_ref().map(|c| !c.out.is_empty() && !c.writable_armed).unwrap_or(false) {
            flush_at(conns, id, poll, &mut tm.first);
        }
        done(conns, id);
    }
    if !uring && tm.first.is_some() {
        tm.last = Some(Instant::now());
    }
    crate::sendring::note(uring, sends_at, &tm);
    uring
}

/// (uring-00) the tick's sends start at this socket and wrap: a multiplicative hash of the tick, so each socket's place
/// in the order is spread evenly within a few ticks, not moved one place a tick
fn send_start(tick: u64, n: usize) -> usize {
    if n == 0 {
        return 0;
    }
    ((tick.wrapping_mul(0x9E37_79B9_7F4A_7C15) >> 32) % n as u64) as usize
}

fn flush(conns: &mut [Option<Conn>], id: usize, poll: &Poll) {
    flush_at(conns, id, poll, &mut None);
}

/// flush, noting when its first write went to the kernel (the tick's sends: sendring.rs Tm)
fn flush_at(conns: &mut [Option<Conn>], id: usize, poll: &Poll, first: &mut Option<Instant>) {
    let Some(c) = conns[id].as_mut() else { return };
    let _p = sp::t(if c.net.spec { sp::FLUSH_S } else { sp::FLUSH_P });
    if !flush_pre(c) {
        return;
    }
    flush_write(c, first);
    flush_post(c, id, poll);
}

/// (uring-01: flush in three steps, the same steps in the same order; the io_uring path does the middle one for every
/// socket in one submission) the TLS seal and a WebTransport pipe's push; false: done (a pipe took the bytes: no write
/// and no writable interest)
fn flush_pre(c: &mut Conn) -> bool {
    // (game-tls: the room's output since the last flush becomes TLS records in place, gametls.rs seal; the loop below
    // then writes them as it writes a plain socket's bytes, in one write)
    #[cfg(feature = "game-tls")]
    if let Some(t) = c.tls.as_mut() {
        let _p = sp::t(sp::SEAL);
        if !crate::gametls::seal(t, &mut c.out, &mut c.enc) {
            c.closing = true;
            c.out.clear();
            c.enc = 0;
        }
    }
    // (a WebTransport session's socket with its pipe: the bytes go there at once, no write and no writable interest;
    // past the pipe's limit the socket is closed, as past MAX_OUT; send-prof counts the push as the write)
    if let Some(p) = c.pipe.as_ref() {
        let _wr = sp::t(sp::WRITE);
        if !c.out.is_empty() && !p.push(&c.out) {
            c.closing = true;
        }
        c.out.clear();
        return false;
    }
    true
}

/// the socket's writes until its bytes are gone or it would block; an error breaks it
fn flush_write(c: &mut Conn, first: &mut Option<Instant>) {
    let _wr = sp::t(sp::WRITE);
    while !c.out.is_empty() {
        if first.is_none() {
            *first = Some(Instant::now());
        }
        match c.sock.write(&c.out) {
            Ok(n) => flush_took(c, n),
            Err(e) if e.kind() == ErrorKind::WouldBlock => break,
            Err(_) => {
                flush_broke(c);
                break;
            }
        }
    }
}

/// n bytes of the socket's output went to the kernel
#[inline]
fn flush_took(c: &mut Conn, n: usize) {
    c.out.drain(..n);
    #[cfg(feature = "game-tls")]
    {
        c.enc = c.enc.saturating_sub(n);
    }
}

/// the socket's stream is broken: closed, its output dropped
#[inline]
fn flush_broke(c: &mut Conn) {
    c.closing = true;
    c.out.clear();
    #[cfg(feature = "game-tls")]
    {
        c.enc = 0;
    }
}

/// writable interest while bytes wait (the slow reader's path: the rest goes at its writable event); past MAX_OUT the
/// socket closes
fn flush_post(c: &mut Conn, id: usize, poll: &Poll) {
    let want = !c.out.is_empty();
    if want != c.writable_armed {
        let _p = sp::t(sp::REREG);
        c.writable_armed = want;
        if !c.parked {
            let i = if want { Interest::READABLE | Interest::WRITABLE } else { Interest::READABLE };
            let _ = poll.registry().reregister(&mut c.sock, Token(id), i);
        }
    }
    if c.out.len() > MAX_OUT {
        flush_broke(c);
    }
}

/// (uring-01) the tick's writes of every socket that has bytes and is not waiting to be writable, in the tick's order
/// (send_start), as one io_uring submission (sendring.rs: MSG_DONTWAIT sends, all reaped before it returns). Each
/// socket then goes on exactly as after a plain write: a short send writes the rest plainly until it would block, EAGAIN
/// leaves its bytes for its writable event, an error breaks it, flush_post sets its interest and the MAX_OUT rule.
/// false: the ring failed (sendring said so; every socket was still written, plainly where the ring did not)
#[cfg(target_os = "linux")]
fn flush_all_uring(conns: &mut [Option<Conn>], poll: &Poll, rot: usize, tm: &mut crate::sendring::Tm) -> bool {
    use crate::sendring::Got;
    use std::os::fd::AsRawFd;
    let nc = conns.len();
    // (the three lists kept between ticks, emptied: no allocation a tick)
    let (mut q, mut v, mut got) = URING_BUFS.with(|b| std::mem::take(&mut *b.borrow_mut()));
    q.clear();
    for k in 0..nc {
        let id = (rot + k) % nc;
        let Some(c) = conns[id].as_mut() else { continue };
        if c.out.is_empty() || c.writable_armed {
            continue;
        }
        let _p = sp::t(if c.net.spec { sp::FLUSH_S } else { sp::FLUSH_P });
        if !flush_pre(c) {
            continue;
        }
        if c.out.is_empty() {
            flush_post(c, id, poll);
            continue;
        }
        q.push(id);
    }
    if q.is_empty() {
        URING_BUFS.with(|b| *b.borrow_mut() = (q, v, got));
        return true;
    }
    // (each send's buffer is its Conn's `out`, not touched again until send_all has every completion)
    v.clear();
    v.extend(q.iter().map(|&id| {
        let c = conns[id].as_ref().unwrap();
        crate::sendring::Send { fd: c.sock.as_raw_fd(), ptr: c.out.as_ptr(), len: c.out.len() }
    }));
    tm.first = Some(Instant::now());
    let ok = {
        let _wr = sp::t(sp::WRITE);
        crate::sendring::send_all(&v, &mut got)
    };
    // (no pointer into a Conn's `out` is kept past the sends)
    v.clear();
    let mut dummy = None;
    for (k, &id) in q.iter().enumerate() {
        let c = conns[id].as_mut().unwrap();
        match got[k] {
            Got::Done(r) if r >= 0 => {
                flush_took(c, r as usize);
                if !c.out.is_empty() {
                    flush_write(c, &mut dummy);
                }
            }
            Got::Done(r) if r == -libc::EAGAIN => {}
            // (cancelled before it ran, or never handed over: nothing of it was sent)
            Got::Done(r) if r == -libc::ECANCELED => flush_write(c, &mut dummy),
            Got::NotSent => flush_write(c, &mut dummy),
            Got::Done(_) => flush_broke(c),
            Got::Lost => {
                // (the kernel may still read this buffer: it is never freed or reused; the socket is closed, its stream
                // past repair)
                std::mem::forget(std::mem::take(&mut c.out));
                flush_broke(c);
            }
        }
        flush_post(c, id, poll);
    }
    URING_BUFS.with(|b| *b.borrow_mut() = (q, v, got));
    ok
}

#[cfg(target_os = "linux")]
thread_local! {
    /// flush_all_uring's lists (sockets, sends, results), kept for the next tick
    static URING_BUFS: std::cell::RefCell<(Vec<usize>, Vec<crate::sendring::Send>, Vec<crate::sendring::Got>)> = const { std::cell::RefCell::new((Vec::new(), Vec::new(), Vec::new())) };
}

/// a closing socket whose last bytes went: a WebSocket whose page hasn't closed its side shuts this side and lingers (its
/// room let go now), so a page still sending gets the last messages rather than a reset; else gone
fn finish(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    stream::close(stream::Close::Finish, id, conns, free, rooms, poll)
}
fn drop_conn(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    stream::close(stream::Close::Drop, id, conns, free, rooms, poll)
}
fn cut_off(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    stream::close(stream::Close::Cut, id, conns, free, rooms, poll)
}
fn kick(cid: usize, msg: &str, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    stream::close(stream::Close::Kick(msg.to_string()), cid, conns, free, rooms, poll)
}
/// (the socket-end family below runs only as the consumer: stream::close, or a handler that holds the Cap)
fn finish_c(cap: &stream::Cap, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let Some(c) = conns[id].as_mut() else { return };
    if c.ws && !c.eof && c.linger.is_none() {
        detach(cap, id, c, rooms);
        if !c.out.is_empty() && flush_pre(c) {
            flush_write(c, &mut None);
        }
        // (game-tls: TLS's own goodbye first, one try)
        #[cfg(feature = "game-tls")]
        if let Some(t) = c.tls.as_mut() {
            t.send_close_notify();
            if crate::gametls::seal(t, &mut c.out, &mut c.enc) {
                let _ = c.sock.write(&c.out);
            }
            c.out.clear();
            c.enc = 0;
        }
        let _ = c.sock.shutdown(std::net::Shutdown::Write);
        c.linger = Some(Instant::now());
        c.rbuf.clear();
        return;
    }
    if c.linger.is_some() && !c.eof {
        return;
    }
    drop_conn_c(cap, id, conns, free, rooms, poll);
}
fn drop_conn_c(cap: &stream::Cap, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    if let Some(mut c) = conns[id].take() {
        heads_done(&mut c);
        let _ = poll.registry().deregister(&mut c.sock);
        detach(cap, id, &mut c, rooms);
        free.push(id);
    }
}
fn cut_off_c(cap: &stream::Cap, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let Some(c) = conns[id].as_mut() else { return };
    if c.ws {
        frame(&mut c.out, 8, &[0x03, 0xf0]);
        c.closing = true;
        flush(conns, id, poll);
    }
    drop_conn_c(cap, id, conns, free, rooms, poll);
}
/// a socket done with its room and the guard (once): the seat held or let go (host.ts onClose)
fn detach(cap: &stream::Cap, id: usize, c: &mut Conn, rooms: &mut [Slot]) {
    if c.mv_wait.take().is_some() {
        if let Some(r) = c.room.and_then(|r| live(rooms, r)) {
            for s in rooms[r].seats.w(cap).iter_mut().filter(|s| s.moving == Some(id)) {
                s.moving = None;
            }
        }
    }
    if c.detached {
        return;
    }
    c.detached = true;
    {
        if c.admitted {
            GUARD.with(|g| g.borrow_mut().release(&c.gip));
        }
        if let Some(r) = c.room.take().and_then(|r| live(rooms, r)) {
            crate::panics::at_room(r);
            let slot = &mut rooms[r];
            slot.net.take_from(&mut c.net);
            if let Some(k) = slot.seats.iter().position(|s| s.pid as usize == c.seat && s.conn == Some(id)) {
                if slot.owned {
                    // (host.ts onClose, Room.dropped: a close without a goodbye keeps the seat a while for the page to
                    // come back, the ball still; else the ball leaves with its socket)
                    let held = slot.room.index_of(c.seat as u8).map_or(false, |i| slot.room.w(cap).dropped(i));
                    if held {
                        let s = &mut slot.seats.w(cap)[k];
                        s.conn = None;
                        s.keys = 0;
                        s.queue.clear();
                    } else {
                        slot.seats.w(cap).remove(k);
                    }
                    slot.st.w(cap).sent.players_dirty = true;
                } else {
                    let s = &mut slot.seats.w(cap)[k];
                    s.conn = None;
                    s.keys = 0;
                    s.queue.clear();
                }
            }
        }
    }
}

/// host.ts JOINED_ELSEWHERE and JOINED_AGAIN; social.ts KICKED_MSG and BANNED_MSG
const JOINED_ELSEWHERE: &str = "You joined another game.";
const JOINED_AGAIN: &str = "You opened this game in another tab.";
/// a close whose reason is what the room told the player (game/client.ts CLOSE_SAID)
const CLOSE_SAID: u16 = 4000;
/// leave-to: a WebTransport move for a seat that isn't here (join_ws), "move refused"
const CLOSE_MOVE_REFUSED: u16 = 4001;
const KICKED_MSG: &str = "You were removed from this game.";
const BANNED_MSG: &str = "This account is banned.";

/// GameHost.evict: an account out of every room here but `keep` (or only `only`), as a leave (its ball may go to a
/// bot); `block` keeps it out of those games. Returns the sockets to tell and close (kick).
fn evict(cap: &stream::Cap, user: i64, keep: Option<usize>, only: Option<usize>, block: bool, rooms: &mut [Slot]) -> Vec<usize> {
    let mut out = vec![];
    for (ri, r) in rooms.iter_mut().enumerate() {
        if r.closed || Some(ri) == keep || only.map_or(false, |o| o != ri) {
            continue;
        }
        // (step 2: a tick room that is busy takes it in its turn, its sockets told then)
        if stream::busy(r) {
            stream::call_kick(r, ri, stream::Call::Evict { user, block }, JOINED_ELSEWHERE);
            continue;
        }
        out.extend(evict_c(cap, user, ri, block, r));
    }
    crate::panics::at_room(usize::MAX);
    out
}
fn world_evict(slot: &mut Slot, r: usize, user: i64, why: &str) -> Vec<(usize, &'static str)> {
    let msg = match why { "kick" | "block" => KICKED_MSG, "ban" => BANNED_MSG, _ => JOINED_ELSEWHERE };
    match stream::call_kick(slot, r, stream::Call::Evict { user, block: why == "block" }, msg) {
        stream::Out::Kicks(k) => k.into_iter().map(|c| (c, msg)).collect(),
        _ => vec![],
    }
}

/// (evict's one room: World's /evict names one, stream::Call::Evict)
fn evict_c(cap: &stream::Cap, user: i64, ri: usize, block: bool, r: &mut Slot) -> Vec<usize> {
    let mut out = vec![];
    if !r.closed {
        crate::panics::at_room(ri);
        while let Some(i) = r.room.players.iter().position(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
            if block && !r.room.seats.banned.contains(&user) {
                r.room.w(cap).seats.banned.push(user);
            }
            let pid = r.room.players[i].id;
            if let Some(k) = r.seats.iter().position(|s| s.pid == pid) {
                if let Some(cid) = r.seats.w(cap).remove(k).conn {
                    out.push(cid);
                }
            }
            r.room.w(cap).remove_player(i);
            r.st.w(cap).sent.players_dirty = true;
        }
    }
    // (no room's now: panics.rs)
    crate::panics::at_room(usize::MAX);
    out
}
/// two-seats: account `user` joins room `r` here. A place takes it out of the other places here, a game out of the
/// other games, a ranked room out of every room (as World's seat call: seatKinds.ts takeSeat, a ranked seat, a
/// watcher's too); a place while the account plays a ranked game here (on a team: watching one is not playing it) is
/// refused (None), as World's place seat loses to a ranked game under way. Kicks, bans and blocks (World's /evict)
/// still go by room. Returns the sockets to tell and close.
fn seat_evict(cap: &stream::Cap, user: i64, r: usize, rooms: &mut [Slot]) -> Option<Vec<usize>> {
    let place = rooms[r].room.seat_place();
    if place && rooms.iter().enumerate().any(|(ri, s)| ri != r && !s.closed && !s.room.seat_place() && s.room.ranked_in_play() && s.room.players.iter().any(|p| p.bot.is_none() && p.team != 0 && p.ext.user_id == Some(user))) {
        return None;
    }
    if rooms[r].room.seat_ranked() {
        return Some(evict(cap, user, Some(r), None, false, rooms));
    }
    let mut out = vec![];
    for ri in 0..rooms.len() {
        if ri != r && !rooms[ri].closed && rooms[ri].room.seat_place() == place {
            out.extend(evict(cap, user, None, Some(ri), false, rooms));
        }
    }
    Some(out)
}
/// two-seats, ranked is alone: once a second, an account on a
/// team in a ranked game in play here (a ranked match past its countdown, a public game rated now) is taken out of
/// every place here, never out of the game; the place records no leave (a Hangout counts none; game_out says the game
/// removed them). Watching a ranked game is not playing it: a watcher keeps the place until they take a seat. Returns
/// the sockets to tell and close.
fn ranked_alone(cap: &stream::Cap, rooms: &mut [Slot]) -> Vec<usize> {
    let mut ranked: Vec<i64> = rooms.iter().filter(|s| !s.closed && !s.room.seat_place() && s.room.ranked_in_play()).flat_map(|s| s.room.players.iter().filter(|p| p.bot.is_none() && p.team != 0).filter_map(|p| p.ext.user_id)).collect();
    if ranked.is_empty() {
        return vec![];
    }
    ranked.sort_unstable();
    let mut out = vec![];
    for ri in 0..rooms.len() {
        if rooms[ri].closed || !rooms[ri].room.seat_place() {
            continue;
        }
        let here: Vec<i64> = rooms[ri].room.players.iter().filter(|p| p.bot.is_none()).filter_map(|p| p.ext.user_id).filter(|u| ranked.binary_search(u).is_ok()).collect();
        for u in here {
            for p in rooms[ri].room.w(cap).players.iter_mut().filter(|p| p.ext.user_id == Some(u)) {
                p.ext.rec.game_out = true;
            }
            out.extend(evict(cap, u, None, Some(ri), false, rooms));
        }
    }
    out
}
fn mark_in_game(cap: &stream::Cap, rooms: &mut [Slot]) {
    let mut gamers: Vec<i64> = rooms.iter().filter(|s| !s.closed && !s.room.seat_place()).flat_map(|s| s.room.players.iter().filter(|p| p.bot.is_none() && p.team != 0).filter_map(|p| p.ext.user_id)).collect();
    if gamers.is_empty() && !rooms.iter().any(|s| s.room.players.iter().any(|p| p.ext.in_game)) {
        return;
    }
    gamers.sort_unstable();
    for s in rooms.iter_mut().filter(|s| !s.closed && s.room.seat_place()) {
        for p in s.room.w(cap).players.iter_mut().filter(|p| p.bot.is_none()) {
            let on = p.ext.page_hidden && !p.ext.hide_online && p.ext.user_id.map_or(false, |u| gamers.binary_search(&u).is_ok());
            if p.ext.in_game != on {
                p.ext.in_game = on;
                s.st.w(cap).sent.players_dirty = true;
            }
        }
    }
}
/// hide-online: World says an account now hides, or shows, when it is online (its ticket's hideOnline,
/// read at a join, is stale once Settings change): every ball of that account here takes it. With the save's time
/// `at` (ms) a ball keeps the newest save it was told of and drops an older one arriving late; a call
/// without one (an older World) is taken as before
/// (tests: hide-online's process-wide call, one event a room, as handle makes it)
#[cfg(test)]
fn set_hide_online(rooms: &mut [Slot], user: i64, on: bool, at: Option<u64>) {
    for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
        stream::call(slot, r, stream::Call::Hide { user, on, at });
    }
}
/// a socket told why it's out ({t:'error'}) and closed; it no longer speaks for any ball
fn kick_c(cap: &stream::Cap, cid: usize, msg: &str, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let Some(c) = conns[cid].as_mut() else { return };
    if c.ws && !c.closing {
        // (no message: a page that moved its own game onto WebTransport, Room.takeOver)
        if !msg.is_empty() {
            send(c, 1, serde_json::json!({ "t": "error", "msg": msg }).to_string().as_bytes());
            let mut p = CLOSE_SAID.to_be_bytes().to_vec();
            p.extend_from_slice(&msg.as_bytes()[..msg.len().min(120)]);
            frame(&mut c.out, 8, &p);
        } else {
            frame(&mut c.out, 8, &[]);
        }
    }
    // (a kick is the same at every rate: a seat still bound to the socket keeps it, as at 60. The tick room's old-page
    // grace, which names a socket whose seat is its own, is kick_seated_c. Before, a tick room let every kicked
    // socket's seat go here, so a kick of a seated or moving socket ended differently at 60 and at N (fuzz seed 10))
    if let Some(r) = c.room.take().and_then(|r| live(rooms, r)) {
        rooms[r].net.take_from(&mut c.net);
    }
    c.closing = true;
    flush(conns, cid, poll);
    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
        finish_c(cap, cid, conns, free, rooms, poll);
    }
}
/// a tick room's old-page grace: the socket's seat is still its own, so it is let
/// go or held here, before the room is taken, as the socket's own close does; then the kick
fn kick_seated_c(cap: &stream::Cap, cid: usize, msg: &str, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    if let Some(c) = conns[cid].as_mut() {
        detach(cap, cid, c, rooms);
    }
    kick_c(cap, cid, msg, conns, free, rooms, poll);
}
fn kick_seated(cid: usize, msg: &str, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    stream::close(stream::Close::KickSeated(msg.to_string()), cid, conns, free, rooms, poll)
}
/// a room's name for a query (encodeURIComponent: World names rooms with letters, digits, - and _ only)
fn url_enc(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

fn addr_of(peer: &str, fwd: Option<&str>) -> String {
    let local = matches!(peer, "127.0.0.1" | "::1" | "::ffff:127.0.0.1");
    let f = if std::env::var("TRUST_PROXY").as_deref() == Ok("1") || local { fwd.and_then(|f| f.split(',').next()).map(|f| f.trim().to_string()).unwrap_or_default() } else { String::new() };
    if f.is_empty() { peer.to_string() } else { f }
}

#[allow(clippy::too_many_arguments)]
fn handle(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    let Some(c) = conns[id].as_mut() else { return };
    // (step 2, a tick room: World's request held in the room's stream, or this socket's end waiting there: read when
    // consumed, stream.rs apply_ctx and consume)
    if c.held || c.endq {
        return;
    }
    // (a lingering close reads nothing more)
    if c.linger.is_some() {
        c.rbuf.clear();
        return;
    }
    if !c.ws {
        let from = c.hscan.saturating_sub(3).min(c.rbuf.len());
        let found = c.rbuf[from..].windows(4).position(|w| w == b"\r\n\r\n").map(|at| from + at);
        c.hscan = found.unwrap_or(c.rbuf.len());
        if found.is_some() {
            heads_done(c);
        }
        let Some(end) = found else {
            // (headers past 1 MB: refused, as Node's maxHeaderSize)
            if c.rbuf.len() > crate::guard::HEADERS_MAX {
                c.rbuf.clear();
                c.out.extend_from_slice(b"HTTP/1.1 431 Request Header Fields Too Large\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
                c.closing = true;
                flush(conns, id, poll);
            }
            return;
        };
        let head = String::from_utf8_lossy(&c.rbuf[..end]).to_string();
        // (a call from World with a body, roomHost.ts fromWorld: read whole first, up to 4 KB; World's own calls with the
        // host key up to HOST_BODY_MAX, a group's map or a playtest's draft: grouplive.rs)
        let clen: usize = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("content-length").then(|| v.trim().parse().ok())? }).unwrap_or(0);
        let keyed = || {
            let given = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-tb-host-key").then(|| v.trim().to_string()) }).unwrap_or_default();
            let real = HOST.get().map(|h| h.0.clone()).unwrap_or_default();
            head.starts_with("POST ") && head.split_whitespace().nth(1).map_or(false, |p| p.starts_with("/__host/") || p.strip_prefix(&format!("/p/{}", PORT.get().copied().unwrap_or(0))).map_or(false, |q| q.starts_with("/__host/"))) && crate::ticket::key_ok(&given, &real)
        };
        if clen > 4096 && (clen > HOST_BODY_MAX || !keyed()) {
            c.out.extend_from_slice(b"HTTP/1.1 413 Payload Too Large\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
            c.closing = true;
            flush(conns, id, poll);
            return;
        }
        if c.rbuf.len() < end + 4 + clen {
            return;
        }
        c.rbuf.drain(..end + 4);
        c.hscan = 0;
        let req_body: Vec<u8> = c.rbuf.drain(..clen).collect();
        let path = head.split_whitespace().nth(1).unwrap_or("/").to_string();
        // (roomHost.ts own: /p/<this port>/... is this process's)
        let path = path.strip_prefix(&format!("/p/{}", PORT.get().copied().unwrap_or(0))).filter(|p| p.starts_with('/')).map(String::from).unwrap_or(path);
        if path.starts_with("/healthz") {
            // (the guard's numbers: open sockets, joins refused in the last minute by reason, hostGuard.ts)
            let body = status(rooms).to_string();
            let code = if draining() { "503 Service Unavailable" } else { "200 OK" };
            c.out.extend_from_slice(format!("HTTP/1.1 {code}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes());
            c.closing = true;
            flush(conns, id, poll);
            return;
        }
        // World telling this box something (roomHost.ts fromWorld, the host key in x-tb-host-key): an account out of a
        // room (it joined another game, or an admin kicked or banned it), an account's mute
        if let Some(what) = path.split('?').next().and_then(|p| p.strip_prefix("/__host/")) {
            let given = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-tb-host-key").then(|| v.trim().to_string()) }).unwrap_or_default();
            let real = HOST.get().map(|h| h.0.clone()).unwrap_or_default();
            let ok = head.starts_with("POST ") && crate::ticket::key_ok(&given, &real);
            // (step 2: World's request naming a tick room that is busy (mid-tick, or events waiting) is held in the
            // room's stream, its bytes back in rbuf, and read again when consumed at the boundary; World's answer goes
            // then, up to a tick later. Never at 60)
            if ok {
                let named = path.split_once('?').and_then(|x| x.1.split('&').find_map(|kv| kv.strip_prefix("room=")).map(|v| pct_decode(&v.replace('+', " ")))).or_else(|| serde_json::from_slice::<Value>(&req_body).ok().and_then(|b| b["code"].as_str().map(String::from)));
                if let Some(ri) = named.and_then(|n| by_name.get(&n).copied()).filter(|&ri| !rooms[ri].closed && rooms[ri].room.sim.sub_n > 1 && stream::busy(&rooms[ri])) {
                    let c = conns[id].as_mut().unwrap();
                    let mut back = head.clone().into_bytes();
                    back.extend_from_slice(b"\r\n\r\n");
                    back.extend_from_slice(&req_body);
                    back.append(&mut c.rbuf);
                    c.rbuf = back;
                    c.hscan = 0;
                    c.held = true;
                    let serial = c.serial;
                    stream::hold_request(&mut rooms[ri], id, serial);
                    return;
                }
            }
            let q = path.split_once('?').map(|x| x.1).unwrap_or("");
            let arg = |k: &str| q.split('&').find_map(|kv| kv.strip_prefix(&format!("{k}="))).map(|v| pct_decode(&v.replace('+', " "))).unwrap_or_default();
            let mut kicks = vec![];
            let mut answer: Option<String> = None;
            let open_rooms = rooms.iter().filter(|r| !r.closed).count();
            let status = if !ok {
                "403 Forbidden"
            } else {
                let user: i64 = arg("user").parse().unwrap_or(0);
                match what {
                    "evict" => {
                        let why = arg("why");
                        // (out of the room World named, never another here: one it just joined may be on this process)
                        if let (true, Some(&r)) = (user > 0, by_name.get(&arg("room"))) {
                            kicks = world_evict(&mut rooms[r], r, user, &why);
                        }
                        "200 OK"
                    }
                    "drain" => {
                        if !draining() {
                            say!("World asked: finishing {open_rooms} rooms, no new ones");
                        }
                        DRAINING.store(true, std::sync::atomic::Ordering::SeqCst);
                        answer = Some(serde_json::json!({ "rooms": open_rooms }).to_string());
                        "200 OK"
                    }
                    "undrain" => {
                        if !EXITING.load(std::sync::atomic::Ordering::SeqCst) {
                            DRAINING.store(false, std::sync::atomic::Ordering::SeqCst);
                        }
                        answer = Some(serde_json::json!({ "rooms": open_rooms, "draining": draining() }).to_string());
                        "200 OK"
                    }
                    // a Backup room moving to its region's Dedicated server (room-handoff; worker.ts backupMove): its
                    // checkpoint now, between games, its countdown held for World's go or cancel (refused, with why:
                    // mid-game, private, nobody, closing, not here)
                    "handoff" => {
                        let got = by_name.get(&arg("room")).copied().map(|r| {
                            let s = &mut rooms[r];
                            // (World's call naming the room: its hold begins through the stream, stream::Call::Handoff)
                            match handoff_why(s) {
                                Some(why) => serde_json::json!({ "refused": why }),
                                None => match crate::panics::catch(|| crate::room::carry::handoff_text(&s.room, now_ms())) {
                                    Ok(Some(cp)) => {
                                        stream::call(s, r, stream::Call::Handoff { on: true });
                                        say!("handoff: {} gave its checkpoint ({} bytes)", s.name, cp.len());
                                        serde_json::json!({ "cp": cp })
                                    }
                                    Ok(None) => serde_json::json!({ "refused": "too big" }),
                                    Err(_) => serde_json::json!({ "refused": "error" }),
                                },
                            }
                        });
                        answer = Some(got.unwrap_or_else(|| serde_json::json!({ "refused": "not here" })).to_string());
                        "200 OK"
                    }
                    // (World put the room's name on the other server: it closes with 1012, its pages dial again; false: its
                    // hold ran out, it plays on here)
                    "handoff-go" => {
                        let name = arg("room");
                        let go = by_name.get(&name).map_or(false, |&r| rooms[r].handing.map_or(false, |at| at.elapsed() < HANDOFF_HOLD) && !rooms[r].closed);
                        if go {
                            HANDOFF_GO.with(|g| g.borrow_mut().push(name));
                        }
                        answer = Some(serde_json::json!({ "closing": go }).to_string());
                        "200 OK"
                    }
                    "handoff-cancel" => {
                        if let Some(&r) = by_name.get(&arg("room")) {
                            if matches!(stream::call(&mut rooms[r], r, stream::Call::Handoff { on: false }), stream::Out::Was(true)) {
                                say!("handoff: {} stays", rooms[r].name);
                            }
                        }
                        "200 OK"
                    }
                    // (the other end: a room moving here, its checkpoint kept for the room of that name its pages make
                    // when they dial in, carry.rs hand; never over a room already here)
                    "carry" => {
                        let name = arg("room");
                        // (a public room, or a custom game by its code: carry.rs take_handed)
                        let ok_name = (name.starts_with("pub-") && name.len() <= 100) || custom_code(&name);
                        let got = if !ok_name {
                            Err("not a room name")
                        } else if by_name.contains_key(&name) {
                            Err("already here")
                        } else if draining() {
                            Err("closing")
                        } else {
                            std::str::from_utf8(&req_body).map_err(|_| "not text").and_then(|t| crate::room::carry::hand(&name, t, now_ms()))
                        };
                        if got.is_ok() {
                            say!("handoff: {name} handed here ({} bytes)", req_body.len());
                        }
                        answer = Some(match got { Ok(()) => serde_json::json!({ "ok": true }), Err(why) => serde_json::json!({ "refused": why }) }.to_string());
                        "200 OK"
                    }
                    // bot games gathered (merge.ts): the people here move to the fresh room
                    "move" => {
                        let b: Value = serde_json::from_slice(&req_body).unwrap_or(Value::Null);
                        let told = match (b["to"].as_str(), by_name.get(&arg("room"))) {
                            (Some(to), Some(&r)) => {
                                let n = b["n"].as_f64().filter(|n| n.is_finite()).map_or(1, |n| n.floor().max(1.0) as u32);
                                match stream::call(&mut rooms[r], r, stream::Call::Move { to: to.to_string(), n }) { stream::Out::Moved(k) => k, _ => 0 }
                            }
                            _ => 0,
                        };
                        answer = Some(serde_json::json!({ "told": told }).to_string());
                        "200 OK"
                    }
                    // (a group's custom game while its group lives on: the leader's map, map queue, settings and co-leaders,
                    // as gameRoom.ts's /__internal paths; 409 when the room isn't here or says no: grouplive.rs)
                    // (and a group playtest's draft from its editing session, gameRoom.ts /__internal/playtest-map: playtest.rs)
                    "group-map" | "group-queue" | "group-settings" | "group-cohosts" | "playtest-map" => {
                        let b: Value = serde_json::from_slice(&req_body).unwrap_or(Value::Null);
                        let code = b["code"].as_str().unwrap_or("").to_string();
                        // (a panic here is that room's, as a message's: the loop's catch closes it)
                        let got = by_name.get(&code).copied().filter(|&r| !rooms[r].closed && rooms[r].room.private()).and_then(|r| {
                            crate::panics::at_room(r);
                            match stream::call(&mut rooms[r], r, stream::Call::Host { what: what.to_string(), b: b.clone() }) { stream::Out::Host(v) => v, _ => None }
                        });
                        match got {
                            Some(v) => {
                                answer = Some(v.to_string());
                                "200 OK"
                            }
                            None => "409 Conflict",
                        }
                    }
                    // (an account's Plus began or ended: its spectators' snapshot rate follows on the next tick,
                    // snaprate.rs spec_half; its players list entry too)
                    "plus" => {
                        if user > 0 {
                            let on = arg("on") == "1";
                            for (r, slot) in rooms.iter_mut().enumerate() {
                                stream::call(slot, r, stream::Call::Plus { user, on });
                            }
                        }
                        "200 OK"
                    }
                    "mute" => {
                        if let (true, Ok(until)) = (user > 0, arg("until").parse::<f64>()) {
                            // (voice-blocks: everyone's voice list at once, the muted player listen only: voice.rs)
                            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                                stream::call(slot, r, stream::Call::Mute { user, until });
                            }
                        }
                        "200 OK"
                    }
                    "hide-online" => {
                        if user > 0 {
                            let (on, at) = (arg("on") == "1", arg("at").parse().ok());
                            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                                stream::call(slot, r, stream::Call::Hide { user, on, at });
                            }
                        }
                        "200 OK"
                    }
                    // (voice-blocks: an account blocked, or unblocked, another during the game: voice links them
                    // neither way from now, voice.rs voice_block)
                    "voice-block" => {
                        let other: i64 = arg("other").parse().unwrap_or(0);
                        if user > 0 && other > 0 && user != other {
                            let on = arg("on") != "0";
                            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                                crate::panics::at_room(r);
                                stream::call(slot, r, stream::Call::VoiceBlock { user, other, on });
                            }
                        }
                        "200 OK"
                    }
                    _ => "404 Not Found",
                }
            };
            let body = if status.starts_with("200") { answer.unwrap_or_else(|| "{\"ok\":true}".into()) } else { String::new() };
            c.out.extend_from_slice(format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes());
            c.closing = true;
            flush(conns, id, poll);
            for (cid, msg) in kicks {
                kick(cid, msg, conns, free, rooms, poll);
            }
            return;
        }
        let key = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("sec-websocket-key").then(|| v.trim().to_string()) });
        let (Some(key), true) = (key.clone(), path.starts_with("/ws?")) else {
            // (a WebSocket for another path: counted)
            if key.is_some() {
                reject("path");
            }
            c.out.extend_from_slice(b"HTTP/1.1 404 Not Found\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
            c.closing = true;
            flush(conns, id, poll);
            return;
        };
        // before any work: this address's sockets (open, and new ones a second) and the process's (guard.rs); a direct
        // local socket isn't counted. Refused: an HTTP answer and closed (the page joins again on Cloud)
        let fwd = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-forwarded-for").then(|| v.trim().to_string()) });
        let gip = crate::guard::guard_ip(&c.peer, fwd.as_deref(), std::env::var("TRUST_PROXY").as_deref() == Ok("1"));
        if let Some(why) = GUARD.with(|g| g.borrow_mut().admit(&gip, now_ms())) {
            reject(why);
            c.out.extend_from_slice(b"HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
            c.closing = true;
            flush(conns, id, poll);
            return;
        }
        c.admitted = true;
        c.gip = gip;
        // (a WebTransport session's socket, made by this process: wt.rs)
        c.net.wt = crate::wt::marked(head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-tb-wt").then(|| v.trim()) }));
        // (and its pipe: from here on, the 101 first, the room's bytes for it go there; wt.rs Pipe)
        if c.net.wt {
            c.pipe = crate::wt::take_pipe(head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-tb-wt-pipe").then(|| v.trim()) }));
            // (what the page sends comes up by it too, named to this socket: wt.rs Pipe::push_up, the loop's up_due)
            if let Some(p) = c.pipe.as_ref() {
                p.bind(id, c.serial);
            }
        }
        let mut h = sha1_smol::Sha1::new();
        h.update(key.as_bytes());
        h.update(b"258EAFA5-E914-47DA-95CA-C5AB0DC85B11");
        let acc = b64(&h.digest().bytes());
        c.out.extend_from_slice(format!("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acc}\r\n\r\n").as_bytes());
        c.ws = true;
        // the ticket (roomHost.ts): signed, not run out, for a public room of this box's region; else the page hears
        // its join ran out (the ticket itself is never logged)
        let q = path.split_once('?').map(|x| x.1).unwrap_or("");
        let mut t = q.split('&').find_map(|kv| kv.strip_prefix("t=")).map(|v| pct_decode(&v.replace('+', " "))).unwrap_or_default();
        // (a WebTransport session's handover key stands for the ticket its page joined with: ticket.rs WtKeys)
        // (and is the only thing that makes a join that page's handover: `handed` is the WebSocket the key was given to)
        let mut handed = None;
        let wk = q.split('&').find_map(|kv| kv.strip_prefix("wk=")).map(|v| pct_decode(&v.replace('+', " "))).filter(|k| !k.is_empty());
        let on_wt = c.net.wt;
        let mut moved = false;
        // (adapt-03: the upgrade's Origin. A session's is its CONNECT's, passed by wt.rs; a move key is good only for
        // the Origin of the WebSocket that asked for it, and the seat waits for the key's second secret: `need`)
        let origin: Option<String> = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("origin").then(|| v.trim().to_string()) }).filter(|v| !v.is_empty() && v.len() <= 200);
        c.origin = origin.as_deref().map(Into::into);
        let mut need: Option<String> = None;
        if let Some(mk) = wk.as_deref().and_then(crate::ticket::move_key_take) {
            // (shown is used, whatever the join says of itself; without up=1, or from another Origin than the socket
            // that asked, it stands for nothing: refused below)
            if q.split('&').any(|kv| kv == "up=1") && mk.origin == origin && mk.to_ws != on_wt {
                t = mk.raw;
                handed = Some(mk.sock);
                c.mv_to = Some(mk.to);
                moved = true;
                need = Some(mk.secret);
            } else {
                if mk.origin != origin {
                    say!("move key: another Origin than its socket's; refused");
                } else if mk.to_ws == on_wt {
                    say!("move key: shown the wrong way; refused");
                }
                t = String::new();
            }
        } else if let Some((raw, from)) = wk.filter(|_| on_wt).and_then(|k| crate::ticket::wt_key_take(&k)) {
            t = raw;
            handed = Some(from);
        }
        let (key, region) = HOST.get().cloned().unwrap_or_default();
        // (a page back from a roll on the pair's other port, roll-swap: its own ticket with the swap token it was given
        // there, ticket.rs swap_read, which also takes the token's one use; a WebSocket only)
        let sw = q.split('&').find_map(|kv| kv.strip_prefix("sw=")).map(|v| pct_decode(&v.replace('+', " "))).filter(|v| !v.is_empty() && !c.net.wt && !key.is_empty());
        let swapped = sw.is_some();
        let ticket = if key.is_empty() {
            serde_json::from_slice::<Value>(&unb64u(t.split('.').next().unwrap_or(""))).ok()
        } else if let Some(sw) = sw.as_deref() {
            let gid = q.split('&').find_map(|kv| kv.strip_prefix("gid="));
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
            let me = (BOX.get().map(|b| b.id.as_str()).unwrap_or(""), PORT.get().copied().unwrap_or(0), boot_id());
            let got = crate::ticket::swap_read(&key, &t, sw, now, me, gid);
            if got.is_some() {
                say!("swap: a page back by its token");
            }
            got
        } else {
            let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
            // (a move key's ticket: its signature, not its age; the key was the one-use, short-lived thing)
            if moved { crate::ticket::read_moved(&key, &t) } else { crate::ticket::read(&key, &t, now) }
        };
        // (refused joins by reason: a bad or expired ticket, another region's)
        let other_region = ticket.as_ref().map_or(false, |v| !key.is_empty() && v["region"].as_str() != Some(region.as_str()));
        // (room-lock: a ticket World made for another process, the pair's other port or another server, is not this
        // one's: a room is opened only where World placed it. A swap join aside: its token names this process itself)
        let elsewhere = !swapped && !key.is_empty() && ticket.as_ref().map_or(false, |v| crate::ticket::elsewhere(v, (BOX.get().map(|b| b.id.as_str()).unwrap_or(""), PORT.get().copied().unwrap_or(0))));
        let ticket = ticket.filter(|_| !other_region && !elsewhere);
        let Some(ticket) = ticket else {
            reject(if other_region { "region" } else if elsewhere { "process" } else { "ticket" });
            frame(&mut c.out, 1, br#"{"t":"error","msg":"That join has run out. Try again."}"#);
            c.closing = true;
            flush(conns, id, poll);
            return;
        };
        let born = c.born;
        let up = handed.filter(|_| (c.net.wt || moved) && q.split('&').any(|kv| kv == "up=1"));
        c.handed = up;
        // (a swap join's own ticket is noted as used here too, so it can't join this process again by itself; its token
        // was the one use that counted, ticket.rs swap_read)
        // (GAME-TLS, ticket.rs TicketUses, only while TB_TLS=1: the page's one retry through the front after a dial to
        // the room's own TLS port that did not open: the same ticket with its retry proof, from the same account or
        // browser id; the socket that took the ticket first is closed before this one joins, its seat held or let go
        // as for any dropped socket, and join_ws below takes that seat over)
        let who = match ticket["user"]["id"].as_i64() {
            Some(u) => format!("u:{u}"),
            None => q.split('&').find_map(|kv| kv.strip_prefix("gid=")).filter(|g| (8..=40).contains(&g.len()) && g.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).map_or(String::new(), |g| format!("g:{g}")),
        };
        #[cfg(feature = "game-tls")]
        let retry = retry_taken(&key, &ticket, q, swapped, c.net.wt, up.is_some(), crate::gametls::on());
        #[cfg(not(feature = "game-tls"))]
        let retry = false;
        #[cfg(feature = "game-tls")]
        let fell = (!key.is_empty() && !c.net.wt && crate::gametls::on()).then(|| (q.split('&').find_map(|kv| kv.strip_prefix("df=")).unwrap_or("").to_string(), c.tls.is_some()));
        let took = if key.is_empty() || moved { crate::ticket::Take::Yes } else { crate::ticket::take_ticket(&t, &ticket, up, (id, born), &who, retry, |(k, b)| conns.get(k).and_then(|x| x.as_ref()).map_or(false, |x| x.born == b && !x.closing && !x.eof && x.linger.is_none())) };
        match took {
            crate::ticket::Take::No if !swapped => {
                reject("ticket");
                let c = conns[id].as_mut().unwrap();
                frame(&mut c.out, 1, br#"{"t":"error","msg":"That join has run out. Try again."}"#);
                c.closing = true;
                flush(conns, id, poll);
                return;
            }
            crate::ticket::Take::Retry((old, at)) if old != id && conns.get(old).and_then(|x| x.as_ref()).map_or(false, |x| x.born == at) => {
                say!("game TLS: a page's retry; its first socket closed");
                drop_conn(old, conns, free, rooms, poll);
            }
            _ => {}
        }
        #[cfg(feature = "game-tls")]
        if let Some((f, on_tls)) = fell {
            let net = conns[id].as_ref().map(|c| crate::guard::network_of(&c.gip)).unwrap_or_default();
            crate::gametls::fell_back(&f, &net, on_tls);
        }
        // (the join itself: the room by the ticket's name, who this is, their seat; join_ws)
        // (game-tls M-1: a join by a signed ticket from this address, for the listener's reserve; the guard's address)
        #[cfg(feature = "game-tls")]
        let (signed, user_join) = (!key.is_empty(), ticket["user"]["id"].as_i64().is_some());
        #[cfg(feature = "game-tls")]
        let played_as: u8 = if signed && crate::gametls::on() { if user_join { 2 } else { 1 } } else { 0 };
        #[cfg(not(feature = "game-tls"))]
        let played_as: u8 = 0;
        // (adapt-03: a session that came by a move key is answered, and has no seat yet: the join waits for its first
        // message, the key's second secret, below. The key is spent already; the WebSocket keeps the seat meanwhile)
        let waits = need.is_some();
        if let Some(secret) = need {
            let c = conns[id].as_mut().unwrap();
            c.swait = Some((GroupWait { n: 0, head: head.clone(), path: path.clone(), t: t.clone(), ticket }, secret, Instant::now(), played_as));
            flush(conns, id, poll);
        } else if !stream::join(id, conns, free, rooms, by_name, setup, js, init, poll, world, &head, &path, &t, ticket, None) {
            return;
        }
        #[cfg(feature = "game-tls")]
        if !waits && signed && crate::gametls::on() {
            if let Some(c) = conns[id].as_mut().filter(|c| c.room.is_some() && !c.closing) {
                c.played = if user_join { 2 } else { 1 };
            }
        }
    }
    // (step 2: a join waiting in a tick room's stream: its bytes wait behind it in their turn, stream.rs hold_read_any)
    if stream::hold_read_any(rooms, conns, id) {
        return;
    }
    let Some(mut c) = conns[id].as_mut() else { return };
    // (a join waiting for World's group-seat, a custom game's setup or a cup's or scrim's seat: its frames wait, join_ws)
    if c.gwait.is_some() || c.cwait.is_some() || c.kwait.is_some() || c.twait.is_some() {
        return;
    }
    // (keys ahead heard in these frames: sent to the room's other pages after them, ka_send)
    let mut ka_out: Vec<(usize, Vec<u8>, u8)> = vec![];
    // frames from the page (always masked); none once it's closing
    loop {
        if c.closing {
            c.rbuf.clear();
            break;
        }
        let b = &c.rbuf;
        if b.len() < 2 {
            break;
        }
        let op = b[0] & 15;
        let mut len = (b[1] & 127) as usize;
        let mut o = 2;
        if len == 126 {
            if b.len() < 4 {
                break;
            }
            len = u16::from_be_bytes([b[2], b[3]]) as usize;
            o = 4;
        } else if len == 127 {
            c.closing = true;
            break;
        }
        if len > 4096 {
            c.closing = true;
            break;
        }
        let masked = b[1] & 128 != 0;
        let mo = o;
        if masked {
            o += 4;
        }
        if b.len() < o + len {
            break;
        }
        let mut p = b[o..o + len].to_vec();
        crate::totals::add(&crate::totals::T.bytes_in, len as u64);
        if masked {
            for (i, x) in p.iter_mut().enumerate() {
                *x ^= b[mo + i % 4];
            }
        }
        c.rbuf.drain(..o + len);
        // (adapt-03: a session that came by a move key: its first message is the key's second secret, which the page
        // was told on its live WebSocket in a message of its own and which is in no address; then the join, and the
        // seat. Anything else first: refused, and the key is spent)
        if let Some((g, secret, _, _played_as)) = c.swait.take() {
            let said = (op == 1).then(|| serde_json::from_slice::<Value>(&p).ok()).flatten().filter(|m| m["t"] == "wts").and_then(|m| m["s"].as_str().map(str::to_string));
            if !said.as_deref().map_or(false, |s| crate::ticket::MoveKeys::proves(&secret, s)) {
                say!("move key: no second secret as the session's first message; refused");
                frame(&mut c.out, 1, br#"{"t":"error","msg":"That join has run out. Try again."}"#);
                c.closing = true;
                c.rbuf.clear();
                flush(conns, id, poll);
                return;
            }
            if !stream::join(id, conns, free, rooms, by_name, setup, js, init, poll, world, &g.head, &g.path, &g.t, g.ticket, None) {
                return;
            }
            #[cfg(feature = "game-tls")]
            if _played_as != 0 {
                if let Some(c) = conns[id].as_mut().filter(|c| c.room.is_some() && !c.closing) {
                    c.played = _played_as;
                }
            }
            return handle(id, conns, free, rooms, by_name, setup, js, init, poll, world);
        }
        let Some(r) = c.room.and_then(|r| live(rooms, r)) else { continue };
        crate::panics::at_room(r);
        // (host.ts handlers: what it reads counted for the bandwidth, then a joined socket's message budget; a flood
        // gets cut off)
        if op == 1 || op == 2 {
            c.net.spec = rooms[r].room.index_of(c.seat as u8).map_or(false, |i| rooms[r].room.players[i].team == 0);
            c.net.up(op, &p);
            // (a page on a lossy link sends a bundle or an ack every tick, shared/lossyLive.ts: half a token each)
            // (and an aim, teamaim.rs: at most 10 a second from a page that keeps to its pace)
            let tick = op == 2 && (crate::lossy::is_bundle(&p) || crate::lossy::is_ack_only(&p) || crate::room::teamaim::is_aim(&p));
            if let Some(b) = c.budget.as_mut() {
                if !b.spend_n(now_ms(), if tick { 0.5 } else { 1.0 }) {
                    // (closed behind this socket's earlier frames: stream::consume)
                    rooms[r].stream.push(stream::Ev { seq: 0, sock: id, serial: c.serial, seat: c.seat, kind: stream::Kind::Flood, p, d: stream::Do::Frame });
                    if let Some(x) = drain(r, conns, free, rooms, by_name, setup, js, init, poll, world, &mut ka_out).filter(|&x| x != id) {
                        handle(x, conns, free, rooms, by_name, setup, js, init, poll, world);
                    }
                    break;
                }
            }
        }
        // (one stream a room, stream.rs: the frame is appended, then consumed at once, rate 60's only point; what it
        // does to the room or its seats is stream::consume's. A ws ping is the socket's own, as before: none while a
        // move waits for its `sw`)
        let kind = match op {
            2 if crate::room::teamaim::is_aim(&p) => stream::Kind::Aim,
            2 => stream::Kind::Bin,
            1 => stream::Kind::Text,
            8 => stream::Kind::ClosePage,
            9 if c.mv_wait.is_none() => {
                frame(&mut c.out, 10, &p);
                continue;
            }
            _ => continue,
        };
        rooms[r].stream.push(stream::Ev { seq: 0, sock: id, serial: c.serial, seat: c.seat, kind, p, d: stream::Do::Frame });
        match drain(r, conns, free, rooms, by_name, setup, js, init, poll, world, &mut ka_out) {
            Some(x) if x == id => {
                ka_flush(std::mem::take(&mut ka_out), conns, rooms, poll);
                return handle(id, conns, free, rooms, by_name, setup, js, init, poll, world);
            }
            Some(x) => handle(x, conns, free, rooms, by_name, setup, js, init, poll, world),
            None => {}
        }
        let Some(cc) = conns[id].as_mut() else { break };
        c = cc;
    }
    ka_flush(ka_out, conns, rooms, poll);
}

/// keys ahead heard in consumed frames, to the room's other pages (after the frames, as before)
fn ka_flush(ka_out: Vec<(usize, Vec<u8>, u8)>, conns: &mut [Option<Conn>], rooms: &[Slot], poll: &Poll) {
    for (r, m, from) in ka_out {
        if let Some(slot) = rooms.get(r) {
            for cid in ka_send(conns, &slot.room, &slot.seats, &m, Some(from)) {
                if conns[cid].as_ref().map_or(false, |c| !c.out.is_empty() && !c.writable_armed) {
                    flush(conns, cid, poll);
                }
            }
        }
    }
}

/// room `r`'s consumer with the loop's context (stream.rs consume, and apply_ctx for a held join, World request or
/// room close at the head). Some(socket): a move's socket took its seat with nothing behind it, its rbuf to read again
#[allow(clippy::too_many_arguments)]
fn drain(r: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>, ka_out: &mut Vec<(usize, Vec<u8>, u8)>) -> Option<usize> {
    loop {
        match stream::consume(r, conns, free, rooms, poll, ka_out) {
            stream::After::Go => return None,
            stream::After::Again(x) => return Some(x),
            stream::After::Ctx(ev) => stream::apply_ctx(ev, r, conns, free, rooms, by_name, setup, js, init, poll, world),
        }
    }
}

fn sub_at(room: &crate::room::Room, next: Instant) -> Option<Instant> {
    let k = crate::tickrate::owed(room)?;
    let n = crate::tickrate::subs(room).max(1);
    Some(next - TICK + TICK * k / n)
}

/// the soonest sub-step any room owes (None in a process with no test room at 120 ticks or more, or none owed)
fn sub_due(rooms: &[Slot], next: Instant) -> Option<Instant> {
    rooms.iter().filter(|r| !r.closed && r.room.sim.sub_n > 1).filter_map(|r| sub_at(&r.room, next)).min()
}

/// a test room's next sub-step as the loop wakes for it (stream::sub_step): the seats' inputs for its number, the
/// sub-step, then a sub-step snapshot, or after the tick's last the tick's messages (step_out) as any room's
fn sub_step(cap: &stream::Cap, r: &mut Slot, conns: &mut [Option<Conn>], coded: &mut Vec<u8>, scratch: &mut wire::Scratch, fr: &mut Vec<u8>, poll: &Poll) {
    let _p = sp::t(sp::STEP_ROOM);
    crate::session::play_inputs(r.room.w(cap), &mut r.seats.w(cap));
    let k = crate::tickrate::owed(&r.room).unwrap_or(0);
    let whole = r.room.w(cap).step_sub();
    crate::session::keys_from_room(&r.room, &mut r.seats.w(cap));
    let to = if whole {
        step_out(cap, r, conns, coded, scratch, fr);
        r.seats.iter().filter_map(|s| s.conn).collect()
    } else {
        sub_out(cap, r, conns, k + 1)
    };
    for cid in to {
        if conns[cid].as_ref().map_or(false, |c| !c.out.is_empty() && !c.writable_armed) {
            flush(conns, cid, poll);
        }
    }
}

/// a test room's sub-step snapshot after its sub-step `k` to every page that said `tt` (none at a snapshot rate of
/// 60); the sockets it went to
fn sub_out(cap: &stream::Cap, r: &mut Slot, conns: &mut [Option<Conn>], k: u32) -> Vec<usize> {
    let mut to = vec![];
    for s in r.seats.iter() {
        let Some(cid) = s.conn else { continue };
        let Some(c) = conns[cid].as_mut() else { continue };
        if c.ws && !c.closing && c.view.tt {
            let Some(m) = crate::tickrate::sub_snap(&r.room, s.pid, k) else { continue };
            if let Some(x) = r.room.w(cap).custom.rate.as_mut() {
                x.snap_bytes += m.len() as u64;
            }
            send(c, 2, &m);
            to.push(cid);
        }
    }
    to
}

/// keys ahead (keysahead.rs): a BIN_KEYS_AHEAD message to every page of the room's seats that asked for it (View.ka),
/// each with what its snapshot shows (keysahead::for_seat: never its own ball's keys, never a ball hidden from it);
/// the sockets it went to
fn ka_send(conns: &mut [Option<Conn>], room: &crate::room::Room, seats: &[Seat], m: &[u8], from: Option<u8>) -> Vec<usize> {
    let mut to = vec![];
    for s in seats.iter() {
        let Some(cid) = s.conn else { continue };
        let Some(c) = conns[cid].as_mut() else { continue };
        if c.ws && !c.closing && c.view.ka {
            let Some(mine) = crate::keysahead::for_seat(room, s.pid, m, from) else { continue };
            send(c, 2, &mine);
            to.push(cid);
        }
    }
    to
}

/// a WebSocket join once its ticket is good (host.ts connect from the room's pick on): the room by the ticket's name,
/// the checks, the group's seat (World's `group-seat`, asked first when the join names a group: the join waits for the
/// answer, groups.rs), the player and its init. `gs`: the group's answer once it came (None: not asked yet). False when
/// the join ended here (refused, closed, or waiting for World): nothing more to read now
#[allow(clippy::too_many_arguments)]
fn join_ws_c(cap: &stream::Cap, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>, head: &str, path: &str, t: &str, ticket: Value, gs: Option<Option<crate::room::groups::GroupSeat>>) -> bool {
    // (a move by a handover key, ticket.rs WtKeys: the socket the key was given to, none once that socket has gone)
    let moved_from = conns[id].as_ref().and_then(|c| c.handed).map(|(k, b)| conns.get(k).and_then(|x| x.as_ref()).filter(|x| x.born == b).map(|_| k));
    // (adapt-02: a move key is good only while its socket is still connected and holds the room and seat the key was
    // issued for; anything else is a move refused, below)
    let mv_to = conns[id].as_ref().and_then(|c| c.mv_to);
    let mv_fits = mv_to.map(|to| {
        let at = conns[id].as_ref().and_then(|c| c.handed).and_then(|(k, b)| conns.get(k).and_then(|x| x.as_ref()).filter(|x| x.born == b && !x.closing && !x.eof && x.linger.is_none())).and_then(|x| x.room.map(|r| crate::ticket::MoveFor { room: (r.i, r.gen), seat: x.seat }));
        crate::ticket::MoveKeys::fits(to, at)
    });
    let q = path.split_once('?').map(|x| x.1).unwrap_or("");
    let fwd = head.lines().find_map(|l| { let (k, v) = l.split_once(':')?; k.trim().eq_ignore_ascii_case("x-forwarded-for").then(|| v.trim().to_string()) });
    // (the room slots a socket points at: a closed one among them is not used again for a new room, below)
    let held: std::collections::HashSet<usize> = conns.iter().flatten().filter_map(|c| c.room.map(|r| r.i)).collect();
    let c = conns[id].as_mut().unwrap();
    let name = ticket["room"].as_str().map(String::from).unwrap_or_else(|| "local".into());
    // a new room in maintenance: closed before any message (the page joins again on Cloud); rooms here take joins
    // until they close
    // (a new room past the process's MAX_ROOMS, or the machine short of memory, the same: boxinfo.rs)
    if !by_name.contains_key(&name) {
        let open = rooms.iter().filter(|r| !r.closed).count();
        let maint = world.map_or(false, |w| crate::panics::lock(&w.maintenance).is_some());
        if draining() && !maint && SIBLING_UP.load(std::sync::atomic::Ordering::SeqCst) {
            let sib = PORT.get().copied().unwrap_or(0) ^ 1;
            let hv = |k: &str| head.lines().find_map(|l| { let (a, b) = l.split_once(':')?; a.trim().eq_ignore_ascii_case(k).then(|| b.trim().to_string()) }).unwrap_or_default();
            let proto = if hv("x-forwarded-proto").contains("https") { "wss" } else { "ws" };
            // (room-lock: the ticket names this process; signed again for the other port, which would refuse it as it is)
            let key = HOST.get().map(|h| h.0.clone()).unwrap_or_default();
            let path = match crate::ticket::resign(&key, &ticket, sib) {
                Some(again) => {
                    let (base, q) = path.split_once('?').unwrap_or((path, ""));
                    let rest: Vec<&str> = q.split('&').filter(|kv| !kv.is_empty() && !kv.starts_with("t=") && !kv.starts_with("wk=")).collect();
                    format!("{base}?t={again}{}{}", if rest.is_empty() { "" } else { "&" }, rest.join("&"))
                }
                None => path.to_string(),
            };
            // (R3: a join that came in on this process's own TLS port goes to the sibling's TLS port, not the front's path)
            #[cfg(feature = "game-tls")]
            let tls_port = c.tls.is_some().then(crate::gametls::tls_port).flatten();
            #[cfg(not(feature = "game-tls"))]
            let tls_port: Option<u16> = None;
            let to = sibling_url(tls_port, &hv("host"), proto, PORT.get().copied().unwrap_or(0), sib, &path);
            // (tls-gate: a join that came through the 443 gate goes to the sibling by its own name on that port)
            #[cfg(feature = "game-tls")]
            let to = if c.tls.is_some() && crate::gate::on() { crate::gate::sibling_url(&hv("host"), crate::gate::public_port(), PORT.get().copied().unwrap_or(0), sib, &path).unwrap_or(to) } else { to };
            say!("new room {name} sent to the new process on {sib}");
            frame(&mut c.out, 1, serde_json::json!({ "t": "goto", "url": to }).to_string().as_bytes());
            let mut p = vec![0x03, 0xe8];
            p.extend_from_slice(b"goto");
            frame(&mut c.out, 8, &p);
            c.closing = true;
            flush(conns, id, poll);
            return false;
        }
        let no = if draining() { Some(("draining", "finishing games".to_string())) } else if maint { Some(("maintenance", "maintenance".to_string())) } else { BOX.get().unwrap().refuse_new(open) };
        if let Some((why, text)) = no {
            reject(why);
            let mut p = vec![0x03, 0xf5];
            p.extend_from_slice(text.as_bytes());
            frame(&mut c.out, 8, &p);
            c.closing = true;
            flush(conns, id, poll);
            return false;
        }
    }
    // a custom game by its code (roomHost.ts ensureRoom): World's setup for it first (`config/<code>`); the join waits
    // for the answer, its page's messages kept till then. None, or a kind a server never plays: "That game has ended or
    // the link is wrong."; a map this room can't play: closed before any message, so the page plays the game on Backup
    // (custom.rs map_problem)
    let mut custom: Option<Value> = None;
    if !by_name.contains_key(&name) && custom_code(&name) && setup.is_none() {
        if let Some(w) = world.filter(|_| HOST.get().map_or(false, |h| !h.0.is_empty())) {
            let got = CONFIGS.with(|m| m.borrow().get(&name).cloned());
            match got {
                // (asked: this join waits with the others)
                None | Some(None) => {
                    if got.is_none() {
                        CONFIGS.with(|m| m.borrow_mut().insert(name.clone(), None));
                        w.fetch(&format!("config/{}", url_enc(&name)), format!("config\t{name}"));
                    }
                    c.cwait = Some(GroupWait { n: 0, head: head.to_string(), path: path.to_string(), t: t.to_string(), ticket: ticket.clone() });
                    return false;
                }
                Some(Some(cfg)) => {
                    let hang = crate::objects::truthy(&cfg["hangout"]) || cfg["place"].is_object();
                    // (a group playtest: its session's name, playtest.rs)
                    let why = if !cfg["map"].is_object() || (!cfg["playtest"].is_null() && !cfg["playtest"].is_string()) || (!cfg["place"].is_null() && !cfg["place"].is_object()) {
                        Some(None)
                    } else if hang {
                        crate::room::Room::hang_map_problem(&cfg).map(Some)
                    } else {
                        crate::room::custom::map_problem(&cfg["map"]).map(Some)
                    }
                    .or_else(|| crate::expgate::setup_problem(&cfg).map(Some));
                    match why {
                        Some(None) => {
                            reject("room");
                            frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": crate::room::custom::ENDED_MSG }).to_string().as_bytes());
                            frame(&mut c.out, 8, &[]);
                            c.closing = true;
                            flush(conns, id, poll);
                            return false;
                        }
                        Some(Some(map_why)) => {
                            reject("room");
                            say!("custom game {name} not here: {map_why}");
                            let mut p = vec![0x03, 0xf5];
                            p.extend_from_slice(map_why.as_bytes());
                            frame(&mut c.out, 8, &p);
                            c.closing = true;
                            flush(conns, id, poll);
                            return false;
                        }
                        None => custom = Some(cfg),
                    }
                }
            }
        }
    }
    // (a custom game the pair's other process carried here for a deploy, carry.rs take_custom: its lobby, or its lock
    // alone; a file that can't be read keeps the code shut, so a game that had a password never reopens open. One handed
    // from another server (room-handoff) comes first)
    let mut handed: Option<Value> = None;
    // (from the pair's own file, a roll's: its room holds still for its people, roll-swap; a handed one doesn't)
    let mut from_pair = false;
    let mut lock = crate::room::carry::CustomCarry::None;
    if custom.is_some() {
        // (a handed lobby on a gated experiment's map only under this config's own mark, expgate.rs)
        let mark = custom.as_ref().and_then(|c| crate::expgate::mark_of(c).ok().flatten());
        let ok_map = |cp: &Value| cp["custom"]["map"].is_object() && crate::room::custom::map_problem_with(&cp["custom"]["map"], cp["settings"]["bots"] != false).is_none() && crate::expgate::map_problem(&cp["custom"]["map"], mark.as_deref()).is_none();
        // (room-lock: a handed lobby that is late or whose map this server refuses gives its lock, as the pair's does)
        match crate::room::carry::take_handed_custom(&name, now_ms()) {
            crate::room::carry::CustomCarry::Lobby(cp) if ok_map(&cp) => handed = Some(cp),
            crate::room::carry::CustomCarry::Lobby(cp) => lock = crate::room::carry::lock_of(&cp),
            l => lock = l,
        }
        if handed.is_none() && lock == crate::room::carry::CustomCarry::None {
            match crate::room::carry::take_custom(&name, now_ms()) {
                crate::room::carry::CustomCarry::Lobby(cp) if ok_map(&cp) => {
                    handed = Some(cp);
                    from_pair = true;
                }
                crate::room::carry::CustomCarry::Lobby(cp) => lock = crate::room::carry::lock_of(&cp),
                l => lock = l,
            }
        }
        if lock == crate::room::carry::CustomCarry::Shut {
            reject("room");
            CONFIGS.with(|m| m.borrow_mut().remove(&name));
            frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": crate::room::custom::ENDED_MSG }).to_string().as_bytes());
            frame(&mut c.out, 8, &[]);
            c.closing = true;
            flush(conns, id, poll);
            return false;
        }
    }
    // (World's saved rotation; none, World not asked, not answered yet or refusing (the Worker answers the Rust test
    // room's `rotation` 403: rustTest.ts RUST_HOST_PATHS): the line's built-in lists, as publicRoom.ts with saved
    // null, never the recording's one list)
    let saved: Option<Value> = Some(world.and_then(|w| crate::panics::lock(&w.saved).clone()).unwrap_or_else(|| serde_json::json!({})));
    let mut built = false;
    let r = *by_name.entry(name.clone()).or_insert_with(|| {
        let setup_mode = setup.is_some();
        // (a game the pair's other process carried here for a deploy, under CARRY_MS old: its map, then the rest;
        // carry.rs, roomHost.ts ensureRoom's takeCarry)
        let mut carried: Option<Value> = None;
        let mut room = if let Some(cfg) = custom.as_ref() {
            // (a custom game: World's map, a new custom game's settings, the lobby; the room holds the base's maps and
            // any it is given: custom.rs)
            CONFIGS.with(|m| m.borrow_mut().remove(&name));
            // (a custom game moved here from another server between games, room-handoff, or carried from the pair's other
            // process for a deploy: its checkpoint, on the map it was on (carry.rs custom_carry, taken above); one whose map
            // this room can't play opens from World's setup with its lock)
            let handed = handed.take();
            let map = handed.as_ref().map_or(&cfg["map"], |cp| &cp["custom"]["map"]);
            let title = cfg["name"].as_str().filter(|n| !n.is_empty()).unwrap_or("Custom game").to_string();
            let mut base = js.clone();
            base["isPrivate"] = Value::Bool(true);
            base["humanOnly"] = Value::Bool(false);
            base["rankedRoom"] = Value::Bool(false);
            base["lobby"] = Value::Bool(true);
            base["settings"] = crate::room::custom::new_settings(&map["id"], &title);
            base["timeLimitMin"] = 6.into();
            base["capLimit"] = 0.into();
            base["mercy"] = 3.into();
            base["flagReset"] = if map["mode"] == "nf" { 5 } else { 0 }.into();
            base["puKinds"] = crate::room::custom::custom_pu_kinds(map);
            // (the map's own game is taken below, take_map_game, as the constructor's takeMapGame: not by from_map too)
            base["mapGameLater"] = Value::Bool(true);
            // (map_problem refused a map this engine can't play before any of this, above, with the same gate: room.rs
            // room_gate; a refusal here would be a disagreement between them, a bug, never a game started)
            let mut room = Room::from_map(map, &base, &[]).unwrap_or_else(|e| panic!("custom game {name}: {e} after map_problem passed"));
            room.custom.code = Some(name.clone());
            let _ = room.custom_admit(map);
            room.take_map_game();
            // (Home's Hangout room: on from the start, nobody hosts; a player's place: the same, behind its password:
            // gameRoom.ts, hangrooms.rs)
            room.make_hang_from(cfg);
            // (a group playtest's room: its session pushes drafts in, unlisted; playtest.rs)
            if let Some(s) = cfg["playtest"].as_str() {
                room.make_playtest(s);
            }
            crate::expgate::from_setup(&mut room, cfg);
            if crate::keysahead::from_setup(&mut room, cfg) {
                say!("keys ahead: {name} plays them");
            }
            match crate::tickrate::from_setup(&mut room, cfg) {
                Ok(Some(a)) => say!("tick rate: {name} at {} ticks, snapshots {}, solver {}", a.n * 60, if a.snaps_sub { a.n * 60 } else { 60 }, if a.full { "full" } else { "same" }),
                Ok(None) => {}
                Err(line) => {
                    say!("tick rate: {name} plays at 60 ({line})");
                    crate::tickrate::refused(&mut room, &line);
                }
            }
            // (the moved game's lobby now; its clock, score and people below with a public room's (restore), its bots
            // left to the room's own settings, as a custom game seats them)
            if let Some(mut cp) = handed {
                room.restore_custom(&cp);
                if let Some(b) = cp["balls"].as_array_mut() {
                    b.retain(|x| x["bot"] != true);
                }
                say!("handoff: {name} opens from its handed lobby");
                carried = Some(cp);
            } else if let crate::room::carry::CustomCarry::Lock { password, host, keys, mods, at } = std::mem::replace(&mut lock, crate::room::carry::CustomCarry::None) {
                // (its lock alone: World's setup with its password, its host and people back as they come, carry.rs)
                room.restore_lock(password, host, keys, &mods, at, now_ms());
                say!("carry: {name} opens from World's setup, its lock kept");
            }
            // (room-lock: World's own lock for the code, on a room with no password from its carry or with no carry at
            // all: another server, a crash, a carry lost or late. Locked wherever it is made)
            if room.world_lock(&cfg["lock"], now_ms()) {
                say!("lock: {name} opens with World's lock");
            }
            room
        } else if let Some(setup) = setup {
            let m = setup.build();
            Room::from_setup(m.world, js, Some(&m)).expect("map engine: a recorded setup")
        } else {
            // (the map the room's name ends with, pub-<region>-<mode>-<id>_<map id, '-' as '_'>, when the recording's
            // catalog has it; else the recording's map. Nobody in it yet: a public room's bots fill the seats)
            let want = name.rsplit('-').next().and_then(|t| t.split_once('_')).map(|(_, m)| m.replace('_', "-"));
            // (public rooms are people only, as GameHost.makeRoom makes them (findGameLive.ts NO_BOTS_ON): bots only
            // stand in for leavers until the people vote them on; TB_NOBOTS=0, as on Node, fills every seat)
            let mut base = js.clone();
            base["humanOnly"] = Value::Bool(std::env::var("TB_NOBOTS").as_deref() != Ok("0"));
            // (no map in its name: one of the line's maps at random, from World's saved rotation when there is
            // one, as publicRoom.ts openPublicRoom)
            // (the line's maps with World's published ones it can play, rotations.rs)
            let mut nx = crate::room::nextgame::Next::default();
            nx.load(&base);
            if let Some(sv) = saved.as_ref() {
                nx.apply_saved(sv, true);
            }
            let handed_here = crate::room::carry::take_handed(&name, now_ms());
            from_pair = handed_here.is_none();
            carried = handed_here.or_else(|| crate::room::carry::take(&name, now_ms())).filter(|cp| cp["map"]["id"].as_str().map_or(false, |m| nx.catalog.contains_key(m)));
            let want = match carried.as_ref().and_then(|cp| cp["map"]["id"].as_str().map(String::from)) {
                Some(m) => Some(m),
                None => want.filter(|m| js["catalog"].get(m).is_some()),
            };
            let want = want.or_else(|| {
                let list: Vec<&String> = nx.rotation.iter().filter(|id| nx.catalog.contains_key(id.as_str())).collect();
                (!list.is_empty()).then(|| list[((crate::room::golden::secure_random() * list.len() as f64) as usize).min(list.len() - 1)].clone())
            });
            match want.as_ref().and_then(|m| nx.catalog.get(m)) {
                Some(e) => {
                    base["puKinds"] = e.pu_kinds.clone();
                    base["settings"]["mapId"] = e.map["id"].clone();
                    // (host.ts makeRoom: a public room on the Mini-games line seats its first game's own size,
                    // miniTeamSize, from the base's miniSizes)
                    if base["queue"].as_str() == Some("mini") {
                        if let Some(n) = base["miniSizes"][e.map["id"].as_str().unwrap_or("")].as_u64() {
                            base["settings"]["teamSize"] = serde_json::json!(n);
                        }
                    }
                    // (a line's map this engine can't play: the recording's own map instead, never a game that stops)
                    Room::from_map(&e.map, &base, &[]).or_else(|why| {
                        say!("public room {name}: map {} not opened ({why}), the base map instead", e.map["id"]);
                        Room::from_map(&js["map"], &base, &[])
                    }).expect("map engine: the base map")
                }
                None => Room::from_map(&js["map"], &base, &[]).expect("map engine: the base map"),
            }
        };
        // (bots: their keys come from the bot brain in process, brain_rs, which never goes down: a refused game plays
        // degraded, a panic gives the floor brain; botBrain.ts botsWhere with the room always busy stays as the rule)
        room.brain_busy = true;
        room.no_thinking = true;
        // (the bot policy, as host.ts makeRoom turns it on for every room the server hosts: botcaps.rs)
        room.caps.on = true;
        // (join-count: a takeover in a game shows everyone a 3 2 1 on the ball first, joincount.rs; every room this
        // process serves, never a recording's; TB_JOIN_COUNT=0 turns it off for a check)
        room.seats.count_on = !setup_mode && std::env::var("TB_JOIN_COUNT").as_deref() != Ok("0");
        // (the featured mode's day by the machine's clock, records.rs)
        room.rec.wall = true;
        room.rec.chat_on = world.is_some() && std::env::var("TB_REPLAY_CHAT").as_deref() == Ok("1");
        // (thumbs-up and claps on the end screen are saved at World, kudos.rs: taken when World is there, as host.ts
        // sets onThumb and onClap; the game's ref is the room's name and the clock at its new game)
        room.kudos.on = world.is_some();
        // (leave-to: a deliberate leave frees its seat when the connection closes, bye or not, leaveto.rs)
        room.seats.leave_frees = !setup_mode;
        // (timed runs are saved at World, host.ts room.onRun: runs.rs)
        room.runs.on = world.is_some();
        // (a private room's clears for publishing go to World too, host.ts room.clears: clears.rs)
        room.clears.on = world.is_some() && room.private();
        room.kudos.room_id = name.clone();
        room.kudos.fun_game = now_ms();
        // (a ranked line, as a Node room's (rankedRoom: a public room in a ranked mode with its normal rules): ranked.rs;
        // TB_RANKED=0 leaves it unranked for a check; the Gravity line never is: ranks.ts ratedQueueOf, gravity.rs; nor
        // the Knockout line, whose games have no rating: knock.rs; nor Boostball's, shared/ranks.ts has no mini-game rating;
        // nor the Mini-games line's, for the same reason)
        room.next.ranked_room = custom.is_none() && std::env::var("TB_RANKED").as_deref() != Ok("0") && !matches!(std::env::var("TB_QUEUE").as_deref(), Ok("gravity") | Ok("knock") | Ok("boost") | Ok("mini"));
        // (a home-mode line, shared/maps MIX_LINES: the vote is drawMixedOptions', nextgame.rs)
        room.next.mix_line = custom.is_none() && matches!(std::env::var("TB_QUEUE").as_deref().unwrap_or("ctf"), "any" | "ctf" | "nf" | "egg" | "boost");
        // (the For fun pick, as a Node room on these lines draws it: funvote.rs)
        room.next.fun_on = custom.is_none() && matches!(std::env::var("TB_QUEUE").as_deref().unwrap_or("ctf"), "any" | "ctf" | "nf");
        // (casual-count: a public Casual room on these lines counts 20 s before its capture the flag and neutral flag
        // games, nextgame.rs count_len; its first countdown too, still untouched here (tick 0, FIRST_COUNTDOWN), before
        // a carried game's own phase is restored below. TB_CASUAL_COUNT=0 keeps the 10 s for a check)
        room.next.casual = custom.is_none() && !setup_mode && std::env::var("TB_CASUAL_COUNT").as_deref() != Ok("0") && matches!(std::env::var("TB_QUEUE").as_deref().unwrap_or("ctf"), "any" | "ctf" | "nf");
        if room.next.casual && room.phase == crate::room::PHASE_COUNTDOWN && room.tick == 0 && room.phase_ends == crate::room::nextgame::FIRST_COUNTDOWN {
            room.phase_ends = room.count_len();
        }
        // (an Any line's home mode is its first game's, Room.homeMode)
        room.next.home_at = room.map_def()["mode"].as_str().map(|m| if m == "nf" { "ctf".to_string() } else { m.to_string() });
        // (the golden ball, golden.rs: 1 in 5,000 spawns; TB_GOLDEN_ODDS for a check, 0 off)
        room.golden_odds = std::env::var("TB_GOLDEN_ODDS").ok().and_then(|v| v.parse().ok()).unwrap_or(crate::room::golden::GOLDEN_ODDS);
        // (World's saved rotation for this line, publicRoom.ts; read again a little after the week turns)
        let mut week_at = None;
        if let (Some(sv), false, None) = (saved.as_ref(), setup_mode, custom.as_ref()) {
            room.next.apply_saved(sv, true);
            week_at = week_turn_at(sv);
        }
        if let Some(cp) = carried.as_ref() {
            room.restore_carried(cp, now_ms());
            say!("carry: {name} taken ({} balls, tick {})", cp["balls"].as_array().map_or(0, |b| b.len()), room.tick);
        }
        if room.brain.is_none() && room.players.iter().any(|p| p.bot.is_some()) {
            room.brain = Some(crate::brain::Link::new());
        }
        let seats = if setup_mode { room.players.iter().map(|p| Seat::new(p.id, p.joined, None)).collect() } else { vec![] };
        // (roll-swap: a room from the pair's carry, a roll's, holds still for its people; one handed from another server
        // (room-handoff) plays on as its pages come through World, as before)
        let hold_from_carry = carried.as_ref().filter(|_| from_pair && !room.carry.balls.is_empty()).map(|_| Instant::now());
        crate::totals::add(&crate::totals::T.rooms_created, 1);
        // (a keys-ahead test room keeps no replay: keysahead.rs)
        let keep = if room.custom.keys_ahead.is_some() || room.custom.rate.is_some() || room.custom.exp.is_some() { None } else { replaykeep::Rec::new_if_on() };
        if room.custom.keys_ahead.is_some() || room.custom.rate.is_some() || room.custom.exp.is_some() {
            crate::worldcalls::mark_test_room(&name);
        }
        let slot = Slot { gen: SLOT_GEN.fetch_add(1, std::sync::atomic::Ordering::Relaxed), name: name.clone(), room: stream::Held::new(room, cap), seats: stream::Held::new(seats, cap), ops: Ops::new(), last_late: None, pace: Default::default(), net: Default::default(), stream: Default::default(), st: stream::Held::new(SlotSt { brain_local: None, brain_notes: vec![], owned: !setup_mode, empty_since: None, closed: false, sent: Default::default(), wire_keys: 0, closing_since: None, swap_wait: false, week_at, budget: Default::default(), slow_close: false, map_seen: String::new(), edits_seen: None, ping: Default::default(), handing: None, hold: hold_from_carry, keep }, cap) };
        // (mem-leak: a closed room's slot is used again once no socket points at it (held, above), so the process
        // keeps as many slots as it had rooms at once; each closed slot kept its whole room before)
        built = true;
        match (0..rooms.len()).find(|&i| rooms[i].closed && !held.contains(&i) && rooms[i].stream.waiting() == 0) {
            Some(i) => {
                rooms[i] = slot;
                i
            }
            None => {
                rooms.push(slot);
                rooms.len() - 1
            }
        }
    });
    // (room-lock: the pair's file for a custom game is used only now that its room is built: a build that failed left
    // it for the next dial)
    if custom.is_some() && built {
        crate::room::carry::done(&name);
    }
    // (from here a panic is this room's: panics.rs)
    crate::panics::at_room(r);
    // (the socket's hold on the room: this room's generation, so a slot used again later never takes it)
    let rref = RoomRef { i: r, gen: rooms[r].gen };
    // (host.ts connect) who this is across reconnects: the account, or the browser's own id; banned from this game
    let user = ticket["user"].clone();
    // (host.ts connect: an account banned from the site, as World's ticket marks it, is refused with the reason)
    if user["banned"] == true {
        reject("banned");
        frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": BANNED_MSG }).to_string().as_bytes());
        frame(&mut c.out, 8, &[]);
        c.closing = true;
        flush(conns, id, poll);
        return false;
    }
    let uid = user["id"].as_i64();
    let gid = q.split('&').find_map(|kv| kv.strip_prefix("gid=")).filter(|g| (8..=40).contains(&g.len()) && g.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')).map(String::from);
    let traffic = (gid.clone().unwrap_or_default(), q.split('&').any(|kv| kv == "auto=1"));
    let addr = addr_of(&c.peer, fwd.as_deref());
    let spectate = q.split('&').any(|kv| kv == "spectate=1");
    let upgrade = (c.net.wt || c.mv_to.is_some()) && q.split('&').any(|kv| kv == "up=1");
    let back = !c.net.wt && c.mv_to.is_some();

    // (host.ts connect: someone came in on a region of their own choosing (a fixed Server, the Joiner settings'
    // regions, My region only): gathering never moves this room across regions)
    if q.split('&').any(|kv| kv == "home=1" || kv == "region" || kv == "regions" || kv.starts_with("region=") || kv.starts_with("regions=")) {
        rooms[r].room.w(cap).next.region_pinned = true;
    }
    let mut kicks: Vec<(usize, &str)> = vec![];
    if rooms[r].owned {
        // (room.ts mayEnter: banned from this game by staff, accounts by account and guests by network (staff.rs), or
        // voted out a few minutes ago (votekick.rs))
        if let Some(why) = rooms[r].room.may_enter(uid, &addr, now_ms()) {
            reject("room");
            frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": why }).to_string().as_bytes());
            c.closing = true;
            flush(conns, id, poll);
            return false;
        }
        // (a custom game's password: a moderator or an admin needs none, custom.rs)
        let pw = q.split('&').find_map(|kv| kv.strip_prefix("pw=")).map(|v| pct_decode(&v.replace('+', " "))).unwrap_or_default();
        // (nor does someone coming back to a custom game moved here, room-handoff: carry.rs carried_has)
        let back_key = uid.map(|u| format!("u:{u}")).or_else(|| gid.as_ref().map(|g| format!("g:{g}")));
        if let Some(why) = rooms[r].room.custom_refuses(&pw, user["admin"] == true || user["mod"] == true).filter(|_| !rooms[r].room.carried_has(back_key.as_deref())) {
            reject("room");
            frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": why, "need": "password" }).to_string().as_bytes());
            c.closing = true;
            flush(conns, id, poll);
            return false;
        }
        // (groups: where the group put this member, host.ts connect: World's `group-seat`, asked before the seat is
        // taken; the join waits for the answer, its page's messages kept till then: groups.rs; `hold`: this
        // room holds its lines for a member sent to watch with `wait`, so World may send it: group-hold)
        if gs.is_none() {
            if let (Some(w), Some((code, key))) = (world, crate::room::groups::wanted(q, uid, gid.as_deref())) {
                let n = GROUP_ASKS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                c.gwait = Some(GroupWait { n, head: head.to_string(), path: path.to_string(), t: t.to_string(), ticket: ticket.clone() });
                w.ask("group-seat", serde_json::json!({ "code": code, "key": key, "room": rooms[r].name, "hold": 1 }).to_string(), format!("gs\t{id}\t{n}"));
                return false;
            }
        }
        // (a scrim: World's scrim-seat on each join to a private room until it knows the
        // room is neither; the join waits for each answer, as host.ts awaits them: scrims.rs)
        if let Some(w) = world.filter(|_| rooms[r].room.private()) {
            let code = rooms[r].name.clone();
            let ask = if rooms[r].room.wants_scrim_seat() && c.kscrim.is_none() { Some("scrim") } else { None };
            if let Some(what) = ask {
                let n = GROUP_ASKS.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                c.kwait = Some((GroupWait { n, head: head.to_string(), path: path.to_string(), t: t.to_string(), ticket: ticket.clone() }, gs.clone()));
                w.ask(&format!("{what}-seat"), serde_json::json!({ "code": code, "user": uid }).to_string(), format!("ks\t{what}\t{id}\t{n}"));
                return false;
            }
        }
        // one game and one place per account (guests can't be told apart; two-seats, seatKinds.ts): out of every other
        // room of its kind here, and World drops it from any room elsewhere (its 'seat' call). A place while it plays a
        // ranked game here is refused, as World's place seat loses then
        if let Some(u) = uid {
            let Some(out) = seat_evict(cap, u, r, rooms) else {
                reject("room");
                frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": JOINED_ELSEWHERE }).to_string().as_bytes());
                c.closing = true;
                flush(conns, id, poll);
                return false;
            };
            kicks = out.into_iter().map(|c| (c, JOINED_ELSEWHERE)).collect();
            crate::panics::at_room(r);
            if let Some(w) = world {
                let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64);
                w.post("seat", serde_json::json!({ "user": u, "room": rooms[r].name, "at": at }).to_string());
            }
        }
    }
    // (the group's answer, once it came: groups.rs)
    let gcode = crate::room::groups::wanted(q, uid, gid.as_deref());
    // (tools/panic-check.ts only: TB_TEST_PANIC, never set on a box; a join resumed by World's group-seat answer)
    if gs.is_some() && crate::panics::test_due(&rooms[r].name, rooms[r].room.tick, "group") {
        panic!("test panic in a group seat's join (TB_TEST_PANIC)");
    }
    let gseat = gs.flatten().filter(|_| rooms[r].owned);
    let kscrim = c.kscrim.take();
    let mut kteam: Option<u8> = None;
    if rooms[r].owned && rooms[r].room.private() {
        let room = rooms[r].room.w(cap);
        let sa = match kscrim { Some(Some(v)) => Some(v["seat"].clone()), Some(None) => None, None => Some(Value::Null) };
        kteam = room.scrim_seat(sa, uid);
    }
    let slot = &mut rooms[r];
    // (a group's private game: its settings, as its host would set them; custom.rs applyAsHost)
    if let Some(s) = gseat.as_ref().and_then(|g| g.settings.as_ref()) {
        slot.room.w(cap).apply_as_host(s);
    }
    // a second tab, or the page back after a dropped connection: the same account (or a guest's same browser id)
    // takes over the ball that's already here (Room.takeOver); the old socket is told why and closed
    let here = if !slot.owned {
        None
    } else if let Some(u) = uid {
        slot.room.players.iter().find(|p| p.bot.is_none() && p.ext.user_id == Some(u)).map(|p| p.id)
    } else if let Some(g) = &gid {
        let k = format!("g:{g}");
        slot.room.players.iter().find(|p| p.bot.is_none() && p.ext.user_id.is_none() && p.ext.key.as_deref() == Some(k.as_str())).map(|p| p.id)
    } else {
        None
    };
    // (one ticket, one seat: a move by a handover key takes the seat of the socket the key was given to; naming anyone
    // else's is a move for a seat that isn't here, below. leave-to: that socket gone (the page closed it before this
    // join was heard), the seat it held, if nothing holds it now (held for its page: no socket on it); another socket
    // on it, refused as before)
    let here = match moved_from.filter(|_| upgrade) {
        // (a move key: its socket alive on the very room and seat it was issued for, and that seat this ticket's)
        Some(from) if mv_to.is_some() => here.filter(|&pid| mv_fits == Some(true) && from.is_some() && mv_to.map_or(false, |to| to.seat == pid as usize && to.room == (r, slot.gen)) && slot.seats.iter().any(|s| s.pid == pid && s.conn == from)),
        Some(from) => here.filter(|&pid| slot.seats.iter().any(|s| s.pid == pid && if from.is_some() { s.conn == from } else { s.conn.is_none() })),
        None => here,
    };
    // (a move key shown on anything but its own session's up=1 join never seats anyone)
    let here = if mv_to.is_some() && !upgrade { None } else { here };
    let mv = mv_to.is_some() && upgrade && here.is_some();
    let pid = if let Some(pid) = here {
        let i = slot.room.index_of(pid).unwrap();
        let joined = slot.room.players[i].joined;
        let mut fresh = Seat::new(pid, joined, Some(id));
        match slot.seats.iter().position(|s| s.pid == pid) {
            // (adapt-02, a move by a move key: the same page carries on mid-game, so the seat's input queue, counts and
            // keys stay as they are; what the old socket heard is the floor: an input the page sends again on the
            // session at or under it is a copy, session.rs moved_floor)
            Some(k) if mv => {
                let s = &mut slot.seats.w(cap)[k];
                if let Some(other) = s.moving.replace(id) {
                    kicks.push((other, ""));
                }
            }
            Some(k) => {
                // (Room.takeOver starts the input counts over, but not ranSeq)
                fresh.ran_seq = slot.seats[k].ran_seq;
                fresh.mv_limit = slot.seats[k].mv_limit;
                if let Some(old) = std::mem::replace(&mut slot.seats.w(cap)[k], fresh).conn {
                    // (no message: the page moved its own game onto WebTransport, shared/transportLive.ts)
                    kicks.push((old, if upgrade { "" } else { JOINED_AGAIN }));
                }
            }
            None => slot.seats.w(cap).push(fresh),
        }
        crate::totals::add(&crate::totals::T.joins, 1);
        // (a move: Room::take_over_moved at its `sw`)
        if !mv {
            slot.room.w(cap).take_over(i);
        }
        if uid.is_some() {
            // (the look as the account has it now, its mute and age; a WebTransport move keeps the voice blocks World
            // sent since its ticket: session.rs apply_user_moved)
            if upgrade {
                crate::session::apply_user_moved(&mut slot.room.w(cap).players[i].ext, &user);
            } else {
                crate::session::apply_user(&mut slot.room.w(cap).players[i].ext, &user);
            }
        }
        // (room-lock: a mute given in the game this room was carried from, whatever the ticket says)
        slot.room.w(cap).carried_mute(i);
        // (the group's leader, and its tag: groups.rs)
        if let Some(g) = &gseat {
            if g.leader && uid.is_some() {
                slot.room.w(cap).group_lead(i);
            }
            // (a co-leader: the host's controls, custom.rs)
            if g.cohost {
                slot.room.w(cap).add_cohost(i);
            }
            if let Some((code, _)) = &gcode {
                slot.room.w(cap).group_tag(i, code, g.open.clone());
            }
        }
        slot.room.w(cap).players[i].ext.rec.traffic = Some(traffic.clone());
        slot.room.w(cap).players[i].ext.rec.ip = addr.clone();
        // (setNet: who shares a network or a browser, salted hashes, ranked.rs)
        slot.room.w(cap).set_net(i, &addr, &traffic.0);
        if spectate && slot.room.players[i].team != 0 {
            slot.room.w(cap).set_team(i, 0, false);
        }
        slot.st.w(cap).sent.players_dirty = true;
        Some(pid)
    } else if upgrade {
        // (host.ts connect: a move for a seat that isn't here is closed, no player made; leave-to: a move by a handover
        // key with its own code and reason, so the page never reads it as its seat taken elsewhere; a move with no key,
        // nobody's seat, closes bare as before: tests/wt.rs, tools/wt-check.ts)
        if moved_from.is_some() {
            let mut p = CLOSE_MOVE_REFUSED.to_be_bytes().to_vec();
            p.extend_from_slice(b"move refused");
            frame(&mut c.out, 8, &p);
        } else {
            frame(&mut c.out, 8, &[]);
        }
        c.closing = true;
        flush(conns, id, poll);
        for (cid, msg) in kicks {
            kick(cid, msg, conns, free, rooms, poll);
        }
        return false;
    } else if slot.owned {
        // a person joins: a ball of its own (the team with fewer people; a spectator once the teams are full; a bot's
        // ball when one drives a leaver's: seathold.rs) (an account by its ticket's name, its display name first; a
        // guest "Some Ball NN", host.ts guestName)
        // (a guest in a group: the name the group knows them by, if nobody here has it: host.ts)
        let name = match user["display"].as_str().filter(|d| !d.is_empty()).or_else(|| user["name"].as_str()) {
            Some(n) => n.to_string(),
            None => match gseat.as_ref().and_then(|g| g.name.clone()).filter(|n| slot.room.group_name_free(n)) {
                Some(n) => n,
                // (a guest back from a game carried across a roll: the name they had there, carry.rs carried_name)
                None => slot.room.carried_name(gid.as_ref().map(|g| format!("g:{g}")).as_deref()).unwrap_or_else(|| slot.room.w(cap).guest_name()),
            },
        };
        let key = uid.map(|u| format!("u:{u}")).or_else(|| gid.as_ref().map(|g| format!("g:{g}")));
        // (the spectator limit holds for everyone but staff: host.ts specFull)
        let staff = [user["admin"].as_bool(), user["mod"].as_bool(), user["staff"].as_bool()].iter().any(|b| *b == Some(true));
        // (a ranked seat the waiting line offered, and whether Quick Play picked the room: ranked.rs seatPlan)
        let seat = q.split('&').find_map(|kv| kv.strip_prefix("seat=")).filter(|s| (8..=32).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()));
        let matched = ticket["matched"].as_bool() == Some(true);
        // (a group's seat, if that team still has one: host.ts seatTeam)
        let team = if spectate { Some(0) } else { kteam.or_else(|| gseat.as_ref().and_then(|g| slot.room.group_team(g, gcode.as_ref().map_or("", |c| c.0.as_str())))) };
        match slot.room.w(cap).join_seat(&name, None, team, key, !staff, uid, seat, matched) {
            Err("spectators") => {
                reject("room");
                frame(&mut c.out, 1, serde_json::json!({ "t": "error", "msg": crate::room::spectators::SPECTATORS_FULL_MSG }).to_string().as_bytes());
                frame(&mut c.out, 8, &[]);
                c.closing = true;
                flush(conns, id, poll);
                return false;
            }
            Ok(pid) => {
                let i = slot.room.index_of(pid).unwrap();
                let e = &mut slot.room.w(cap).players[i].ext;
                // (the browser's id, for the rooms list's people: the page's gid)
                e.gid = gid.clone();
                if uid.is_some() {
                    crate::session::apply_user(e, &user);
                } else {
                    // (host.ts: a guest's level is 0)
                    e.level = 0;
                }
                // (room-lock: a mute given in the game this room was carried from, whatever the ticket says; and the
                // game has someone in it again: its lock is dated from its last person, carry.rs save_lock)
                slot.room.w(cap).carried_mute(i);
                // (a room asked a tick rate that plays at 60: the joiner is told, tickrate.rs refused)
                crate::tickrate::joined(slot.room.w(cap), pid);
                // (a join through a world door: beside that door, door.rs)
                if let Some(d) = q.split('&').find_map(|kv| kv.strip_prefix("door=")) {
                    slot.room.w(cap).door_arrive(i, d);
                }
                slot.room.w(cap).carry.lock_at = 0.0;
                let e = &mut slot.room.w(cap).players[i].ext;
                e.rec.traffic = Some(traffic.clone());
                e.rec.ip = addr.clone();
                slot.room.w(cap).set_net(i, &addr, &traffic.0);
                let joined = slot.room.players[i].joined;
                // (the group's leader, and its tag: groups.rs)
                if let Some(g) = &gseat {
                    if g.leader {
                        slot.room.w(cap).group_lead(i);
                    }
                    if g.cohost {
                        slot.room.w(cap).add_cohost(i);
                    }
                    if let Some((code, _)) = &gcode {
                        slot.room.w(cap).group_tag(i, code, g.open.clone());
                    }
                    if let Some(n) = g.start {
                        slot.room.w(cap).start_when(n);
                    }
                    // (group-wait: sent to watch for want of a seat, in the room's own seat line: groups.rs)
                    slot.room.w(cap).group_wait(i, g);
                }
                // (a group's "Start private game": everyone in, or the timer: custom.rs)
                slot.room.w(cap).group_arrived(false);
                // (a scrim's sides: scrims.rs)
                slot.room.w(cap).scrim_arrived();
                slot.seats.w(cap).push(Seat::new(pid, joined, Some(id)));
                crate::totals::add(&crate::totals::T.joins, 1);
                slot.st.w(cap).sent.players_dirty = true;
                Some(pid)
            }
            Err(_) => None,
        }
    } else {
        // (a recorded person's ball nobody drives yet; a bot's seat isn't anyone's)
        let k = slot.seats.iter().position(|s| s.conn.is_none() && slot.room.index_of(s.pid).map_or(false, |i| slot.room.players[i].bot.is_none()));
        k.map(|k| {
            slot.seats.w(cap)[k] = Seat::new(slot.seats[k].pid, slot.seats[k].joined, Some(id));
            slot.seats[k].pid
        })
    };
    let Some(pid) = pid else {
        reject("room");
        frame(&mut c.out, 1, br#"{"t":"error","msg":"That game is full."}"#);
        c.closing = true;
        flush(conns, id, poll);
        return false;
    };
    c.room = Some(rref);
    c.seat = pid as usize;
    if mv {
        c.mv_wait = Some((Instant::now(), back));
    }
    c.budget = Some(crate::guard::Budget::new(now_ms()));
    // (the page's own ticket, which a roll's swap token is bound to: ticket.rs swap_sign)
    c.tk_hash = (!t.is_empty()).then(|| crate::ticket::sha256(&[t.as_bytes()]));
    // (the room as World named it, pub-<region>-<mode>-<id>, and its region and map now: the page's redial and
    // reload ask for it by that name, the corner names the region; the recording's own say otherwise)
    // (and the room's own feature states, who it is, the players, the map, the state, the tick: session.rs init_msg)
    let name = slot.name.clone();
    crate::session::init_msg(init, slot.room.w(cap), pid, &|room: &Room| room_info(&name, room));
    // (adapt-02: a page that moved by a move key has the game already: the seat is the session's, said in a few bytes;
    // its snapshots start with a key frame as on any new socket)
    let txt = if mv { format!("{{\"t\":\"mv\",\"tick\":{},\"ack\":1}}", slot.room.tick) } else { init.to_string() };
    send(c, 1, txt.as_bytes());
    // (a shuffled look's note, "Today: Flame trail", for a new ball after its init: host.ts wearRoll)
    if here.is_none() && slot.owned {
        if let Some(n) = user["shuffle"]["note"].as_str().filter(|n| !n.is_empty()) {
            send(c, 1, serde_json::json!({ "t": "look", "note": n }).to_string().as_bytes());
        }
    }
    if crate::wt::listening() && !t.is_empty() {
        if !c.net.wt && !mv {
            match crate::ticket::wt_key_msg(&t, &ticket, (id, c.born)) {
                Some(m) => send(c, 1, m.as_bytes()),
                None => c.no_wt = HOST.get().map_or(false, |h| !h.0.is_empty()),
            }
        }
        c.mv_raw = Some(t.into());
    }
    flush(conns, id, poll);
    for (cid, msg) in kicks {
        kick(cid, msg, conns, free, rooms, poll);
    }
    true
}

fn brain_pump(cap: &stream::Cap, r: &mut Slot) {
    brain_pump_inner(cap, r);
    // (whether the brain is there: the bots' keys, and botsWhere's fresh, need it)
    let open = r.brain_local.is_some();
    if let Some(link) = r.room.w(cap).brain.as_mut() {
        link.ready = open;
    }
}
/// the bots' brain in process (brain_rs), made when the room first has a brain link; it answers as it hears,
/// brain_send. A game its gate refuses is played worse by it, never handed on (degrade.rs: always on in a server room)
fn brain_pump_inner(cap: &stream::Cap, r: &mut Slot) {
    let Some(link) = r.room.w(cap).brain.as_mut() else { return };
    if r.st.brain_local.is_none() {
        link.reset();
        let mut w = crate::brain_rs::world::World::new(crate::brain_rs::seed());
        w.degrade_on = true;
        r.st.w(cap).brain_local = Some(Box::new(w));
    }
    // (the late keys' rules, brain.rs; TB_BRAIN_LATE=0: the TypeScript room's rules)
    link.serve = brain_late();
}
/// TB_TEST_BOTS_STILL=<file> (tools/waitline-check.ts only, never set on a box): while that file exists every bot's keys
/// from the brain are 0, as the check's still brain did when the bots thought over the network, so a cap can't end a game
/// on one side only; the check removes the file for the game's end, when the bots play it out
fn test_bots_still() -> bool {
    static F: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();
    F.get_or_init(|| std::env::var("TB_TEST_BOTS_STILL").ok().filter(|f| !f.is_empty())).as_ref().is_some_and(|f| std::path::Path::new(f).exists())
}
/// a keys answer (brain.rs heard: 2, the state's tick, n, then n of id and keys) with every bot's keys 0 and nothing
/// after them (no passes, no tail), as the check's still brain encoded it
fn still_keys(a: &mut Vec<u8>) {
    if a.len() < 6 || a[0] != 2 {
        return;
    }
    let n = (a[5] as usize).min((a.len() - 6) / 3);
    a[5] = n as u8;
    a.truncate(6 + n * 3);
    for i in 0..n {
        a[6 + i * 3 + 1] = 0;
        a[6 + i * 3 + 2] = 0;
    }
}
/// TB_BRAIN_LATE (unset or anything but 0: on), read once
fn brain_late() -> bool {
    static ON: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ON.get_or_init(|| std::env::var("TB_BRAIN_LATE").map_or(true, |v| v != "0"))
}
/// this tick's messages for the brain in process, each answered at once
fn brain_send(cap: &stream::Cap, r: &mut Slot) {
    // (degrade.rs: the brain plays this map's game worse than the gate's games: one line to the room, once a map, and
    // the reason counted for /healthz brainDegrade)
    for why in std::mem::take(&mut r.st.w(cap).brain_notes) {
        crate::brain_rs::degrade::count(&why);
        say!("room {}: bot brain degraded ({why}) on {} at tick {}", r.name, r.room.map_def()["id"].as_str().unwrap_or(""), r.room.tick);
        if why != crate::brain_rs::degrade::PANIC_COPY {
            r.room.w(cap).system(crate::brain_rs::degrade::NOTE, None);
        }
    }
    let tick = r.room.tick;
    let Some(link) = r.room.w(cap).brain.as_mut() else { return };
    let outs = std::mem::take(&mut link.out);
    // (the brain in process hears each message and answers at once, as the recorder's brain does)
    let st = r.st.w(cap);
    let Some(w) = st.brain_local.as_mut() else { return };
    for o in outs {
        // (a panic in the brain costs the room this map's thinking, not the room or its bots: caught, counted in
        // /healthz panics, one line, and a brain with no copy, the floor, plays until the next map; the room marker is
        // put back for the step's own catch, panics.rs)
        let at = crate::panics::room_now();
        let res = crate::panics::catch(|| {
            // (tools/brain-down-check.ts only: TB_TEST_PANIC, never set on a box; a panic in the brain's think)
            if matches!(o, crate::brain::Out::Bin(_)) && crate::panics::test_due(&r.name, tick, "brain") {
                panic!("test panic in the bot brain (TB_TEST_PANIC)");
            }
            match &o {
                crate::brain::Out::Text(s) => w.on_message(true, s.as_bytes()),
                crate::brain::Out::Bin(b) => w.on_message(false, b),
            }
        });
        if let Some(a) = at {
            crate::panics::at_room(a);
        }
        if let Some(why) = w.degrade_take() {
            st.brain_notes.push(why);
        }
        match res {
            // (World.ok is false only before its first roster with a map: nothing to answer yet)
            Ok(ans) => {
                if let (Some(mut a), true) = (ans, w.ok) {
                    if test_bots_still() {
                        still_keys(&mut a);
                    }
                    link.heard(&a);
                }
            }
            Err(e) => {
                link.reset();
                let id = r.room.map_def()["id"].as_str().unwrap_or("").to_string();
                // (counted once, as floor:panic, when the floor World takes the map's roster: its note, above)
                r.st.w(cap).brain_local = Some(Box::new(crate::brain_rs::world::World::new_floor(crate::brain_rs::seed(), &id)));
                say!("room {}: bot brain in process panicked ({}) on {id} at tick {tick}; the floor brain until the next map", r.name, e.msg);
                return;
            }
        }
    }
}
/// a room's tick, part 1: its inputs, the bots' answers so far and the step (the tick loop's first pass)
fn step_sim(cap: &stream::Cap, r: &mut Slot) {
    let _p = sp::t(sp::STEP_ROOM);
    // (room.ts step: the room runs now, pingsplit.rs)
    r.st.w(cap).ping.note_run(now_ms());
    // inputs: the client's next tick (session.rs play_inputs)
    crate::session::play_inputs(r.room.w(cap), &mut r.seats.w(cap));
    brain_pump(cap, r);
    // (tools/panic-check.ts only: TB_TEST_PANIC, never set on a box; a physics callback's panic is armed for this step)
    if crate::panics::test_due(&r.name, r.room.tick, "step") {
        panic!("test panic in a room's step (TB_TEST_PANIC)");
    }
    let ffi = crate::panics::test_due(&r.name, r.room.tick, "ffi");
    if ffi {
        crate::panics::FFI_ARMED.store(true, std::sync::atomic::Ordering::Relaxed);
    }
    // (moving to another server, room-handoff: its countdown holds while World puts its name there; past HANDOFF_HOLD
    // with no word it plays on here)
    if let Some(at) = r.handing {
        if at.elapsed() >= HANDOFF_HOLD {
            r.st.w(cap).handing = None;
            say!("handoff: {} heard nothing, plays on", r.name);
        } else if r.room.phase == crate::room::PHASE_COUNTDOWN {
            r.room.w(cap).phase_ends = r.room.phase_ends.max(r.room.tick + 2);
        }
    }
    {
        let _p = sp::t(sp::SIM);
        r.room.w(cap).step();
    }
    if sp::knob(sp::TWICE) {
        let _p = sp::t(sp::SIM2);
        r.room.w(cap).step();
    }
    if ffi {
        crate::panics::FFI_ARMED.store(false, std::sync::atomic::Ordering::Relaxed);
    }
    // (keys the step stopped stay stopped until the next input, as on the Node room: session.rs keys_from_room)
    crate::session::keys_from_room(&r.room, &mut r.seats.w(cap));
}

fn park(r: &Slot) -> bool {
    r.owned && r.room.hangout && r.seats.is_empty() && r.empty_since.is_some() && r.handing.is_none() && r.hold.is_none() && !r.closed
}

fn close_empty(cap: &stream::Cap, r: &mut Slot, by_name: &mut HashMap<String, usize>, world: Option<&crate::worldcalls::World>) {
    // (never with events held in its stream: they would be stranded; close_empty_settled applies them first. Rate 60:
    // never true)
    if !r.closed && r.stream.waiting() > 0 {
        return;
    }
    if r.owned {
        if !r.seats.is_empty() {
            r.st.w(cap).empty_since = None;
        } else if r.room.staff.closed || r.st.w(cap).empty_since.get_or_insert(Instant::now()).elapsed() >= Duration::from_secs(if r.room.playtest.is_some() { EMPTY_CLOSE_PLAYTEST_S } else if r.room.private() { EMPTY_CLOSE_PRIVATE_S } else { EMPTY_CLOSE_S }) {
            // (an admin closed it: gone at once, room.ts closeEmpty)
            r.st.w(cap).closed = true;
            crate::tickrate::closed(r.room.w(cap));
            by_name.remove(&r.name);
            // (room-lock: a game with a password leaves its lock, dated at its last person, so the code
            // doesn't open without it the moment its room is gone; carry.rs save_lock, LOCK_MS)
            if r.room.keeps_lock() {
                let at = if r.room.carry.lock_at > 0.0 { r.room.carry.lock_at } else { now_ms() - r.empty_since.map_or(0.0, |e| e.elapsed().as_secs_f64() * 1000.0) };
                if let Err(e) = crate::panics::catch(|| crate::room::carry::save_lock(&r.room, &r.name, at)) {
                    say!("carry: {}'s lock not saved (panic: {})", r.name, e.msg);
                }
            }
            // (World forgets it)
            if let Some(w) = &world {
                w.post("report", serde_json::json!({ "id": r.name, "summary": null }).to_string());
            }
            r.room.w(cap).players.clear();
            r.room.w(cap).sim.free_world();
            r.room.w(cap).brain = None;
            r.st.w(cap).brain_local = None;
        }
    }
}

/// a room's tick, part 2: what the step made goes out (messages into each socket's output, World's asks, the bots'
/// state); the tick loop's second pass, after every room due has stepped
fn step_out(cap: &stream::Cap, r: &mut Slot, conns: &mut [Option<Conn>], coded: &mut Vec<u8>, scratch: &mut wire::Scratch, fr: &mut Vec<u8>) {
    let _p = sp::t(sp::STEP_ROOM);
    // (Room.changeMap: each person's page gets an init for the new map, the room's mode with it: session.rs)
    let name = r.name.clone();
    let info = |room: &Room| room_info(&name, room);
    for (cid, init) in crate::session::map_inits(r.room.w(cap), &r.seats, &mut r.st.w(cap).map_seen, &info) {
        if let Some(c) = conns[cid].as_mut().filter(|c| c.ws && !c.closing) {
            send(c, 1, init.as_bytes());
        }
    }
    // (an admin changed the room's settings: every page gets {t: 'room'}, room.ts info())
    if let Some(msg) = crate::session::room_changed(r.room.w(cap), &info) {
        if let Some(k) = r.st.w(cap).keep.as_mut() {
            k.on_room_msg(r.room.tick, &msg);
        }
        for s in r.seats.iter() {
            let Some(cid) = s.conn else { continue };
            if let Some(c) = conns[cid].as_mut().filter(|c| c.ws && !c.closing) {
                send(c, 1, msg.as_bytes());
            }
        }
    }
    // (the game's record: World saves it and answers with each person's end, records.rs; roomHost.ts record)
    if let Some((n, mut body)) = r.room.w(cap).rec.out.take() {
        // (replay-keep: the key of the replay this game's recorder will send, when it will: replaykeep.rs)
        if let Some(k) = r.st.w(cap).keep.as_mut() {
            k.on_record(&mut body);
        }
        if let Some(w) = WORLD.get() {
            // (World takes a Rust room's writes only for a room it placed there: `?room=`)
            w.ask(&format!("record?room={}", url_enc(&r.name)), body, format!("record\t{}\t{n}", r.name));
        }
    }
    // (a released ranked seat for the waiting line: World's `wait-seat`, as host.ts onOpenSeat; ranked.rs)
    for o in std::mem::take(&mut r.room.w(cap).ranked.open_seats) {
        // (an admin closed the room: no more seats offered, onOpenSeat = null)
        if r.room.staff.closed {
            continue;
        }
        if let Some(w) = WORLD.get() {
            let mut body = o;
            body["room"] = serde_json::json!(r.name);
            body["region"] = serde_json::json!(std::env::var("REGION").unwrap_or_else(|_| "wnam".into()));
            w.post(&format!("wait-seat?room={}", url_enc(&r.name)), body.to_string());
        }
    }
    // (the room's writes for World: thumbs-up and claps, kudos.rs; each answer comes back by its number)
    for a in std::mem::take(&mut r.room.w(cap).kudos.asks) {
        if let Some(w) = WORLD.get() {
            w.ask(&format!("{}?room={}", a.path, url_enc(&r.name)), a.body.to_string(), format!("w\t{}\t{}", r.name, a.n));
        }
    }
    // (the golden ball's grants for accounts: World says, golden.rs; the answer comes back by its tag)
    for (id, joined, life, user) in std::mem::take(&mut r.room.w(cap).golden_asks) {
        if let Some(w) = WORLD.get() {
            w.ask(&format!("golden?room={}", url_enc(&r.name)), serde_json::json!({ "user": user }).to_string(), format!("golden\t{}\t{id}\t{joined}\t{life}", r.name));
        }
    }
    // (a scrim's no-show for World's team pages: a write that counts, scrims.rs)
    for b in std::mem::take(&mut r.room.w(cap).custom.m.noshow) {
        if let Some(w) = WORLD.get() {
            w.post(&format!("scrim-noshow?room={}", url_enc(&r.name)), b.to_string());
        }
    }
    // (a ranked match's idle player: World's line offers their seat to a substitute, rankedLine.ts seekSub; once each,
    // rankedmatch.rs)
    if let Some(m) = r.room.w(cap).custom.m.ranked.as_mut() {
        for b in std::mem::take(&mut m.asks) {
            if let Some(w) = WORLD.get() {
                w.post(&format!("ranked-sub?room={}", url_enc(&r.name)), b.to_string());
            }
        }
    }
    // (Party mode's community maps asked of World, party.rs; the answer comes back by the room's name)
    if std::mem::take(&mut r.room.w(cap).party.ask) {
        if let Some(w) = WORLD.get() {
            w.fetch("party-maps", format!("party\t{}", r.name));
        }
    }
    // (a custom game's maps asked of World by id, custom.rs; the answer comes back by its number)
    for (n, mid, user) in r.room.w(cap).custom_asks() {
        match WORLD.get() {
            Some(w) => w.fetch(&format!("map/{}?soft=1&big=1{}", url_enc(&mid), user.map_or(String::new(), |u| format!("&u={u}"))), format!("map\t{}\t{n}", r.name)),
            None => r.room.w(cap).custom_map_answer(n, None),
        }
    }
    // (players the room put out, idle.rs: told why and closed; their seats go below)
    for (pid, joined, msg) in std::mem::take(&mut r.room.w(cap).closes) {
        let Some(cid) = r.seats.iter().find(|s| s.pid == pid && s.joined == joined).and_then(|s| s.conn) else { continue };
        if let Some(c) = conns[cid].as_mut().filter(|c| c.ws && !c.closing) {
            // (away's words by code too, for the page's language: idle.rs close_code)
            let mut m = serde_json::json!({ "t": "error", "msg": msg });
            if let Some(code) = crate::room::idle::close_code(msg) {
                m["c"] = code.into();
            }
            send(c, 1, m.to_string().as_bytes());
            frame(&mut c.out, 8, &[]);
            c.closing = true;
        }
    }
    // (a held seat whose time ran out, or a ball the room let go: its seat goes; seathold.rs)
    if r.owned {
        let room = &r.room;
        let before = r.seats.len();
        r.seats.w(cap).retain(|s| room.index_of(s.pid).map_or(false, |i| room.players[i].bot.is_none() && room.players[i].joined == s.joined));
        if r.seats.len() != before {
            r.st.w(cap).sent.players_dirty = true;
        }
    }
    // (a held step, the game paused: the tick didn't move, so no state for the brain, no scoreboard and no snapshot
    // this turn; the chat, the state and the players list go out as they change, as Room.pauseStep sends them)
    let held = r.room.staff.held;
    if !held {
        brain_send(cap, r);
    }
    brain_pump(cap, r);
    // (the thinks this step asked go out now, the answers heard so far come in)
    // the tick's JSON and the snapshot, made once; each socket's share of them (session.rs TickOut)
    let mk = sp::t(sp::MAKE);
    let mut t = TickOut::make(r.room.w(cap), &mut r.st.w(cap).sent, held);
    drop(mk);
    // (replay-keep: what a spectator gets this tick, into the game's replay: replaykeep.rs)
    let st = r.st.w(cap);
    if let Some(k) = st.keep.as_mut() {
        k.on_tick(&r.room, &t, &st.sent, &name, &info);
    }
    // (spectators at 30 a second, snaprate.rs: on here unless TB_SPEC_RATE=0)
    t.spec_rate = crate::room::snaprate::spec_switch_on();
    for (s, cid) in r.seats.iter().flat_map(|s| s.conn.into_iter().chain(s.moving).map(move |cid| (s, cid))) {
        let Some(c) = conns[cid].as_mut() else { continue };
        if !c.ws || c.closing {
            continue;
        }
        c.net.spec = r.room.index_of(s.pid).map_or(false, |i| r.room.players[i].team == 0);
        let sp_s = c.net.spec;
        let _seat = sp::t(if sp_s { sp::SEAT_S } else { sp::SEAT_P });
        let mut view = std::mem::take(&mut c.view);
        let tx = sp::t(if sp_s { sp::TEXTS_S } else { sp::TEXTS_P });
        let ev_none = t.texts(&r.room, s.pid, &mut view, &mut |m| send(c, 1, m));
        drop(tx);
        let fm = sp::t(if sp_s { sp::FRAME_S } else { sp::FRAME_P });
        let due = t.frame(&r.room, s, &mut view, ev_none, coded, scratch, fr);
        drop(fm);
        if due {
            crate::totals::add(&crate::totals::T.snapshots_out, 1);
            let _p = sp::t(if sp_s { sp::SEND_S } else { sp::SEND_P });
            send(c, 2, fr);
        }
        c.view = view;
    }
    // (keys ahead: what the pages know after this snapshot, then the balls' keys for the next tick that are news: the
    // inputs heard early, the bots' answers; keysahead.rs)
    for (m, from) in crate::keysahead::after_step(r.room.w(cap), &r.seats) {
        ka_send(conns, &r.room, &r.seats, &m, from);
    }
    // (bandwidth, nettally.rs: once a second the sockets' counts into the room's totals, filed under its size with
    // the seconds of each open socket, as netTally.ts after the room's step)
    if r.net.due() {
        let mut open = [0u32; 4];
        for s in r.seats.iter() {
            let Some(c) = s.conn.and_then(|cid| conns[cid].as_mut()) else { continue };
            r.net.take_from(&mut c.net);
            if c.ws && !c.closing && r.room.index_of(s.pid).map_or(false, |i| r.room.players[i].bot.is_none()) {
                open[if c.net.spec { 2 } else { 0 } + c.net.wt as usize] += 1;
            }
        }
        r.net.sample(open, 1.0);
    }
}


#[cfg(test)]
mod tests {
    /// uring-00: the tick's sends start at a socket spread over the table, so over 10 s (600 ticks) every socket's mean
    /// place is within 10% of the middle and no socket is last more than a few times (control: starting at 0 every
    /// tick, the last socket is last 600 times)
    #[test]
    fn send_start_spreads() {
        use super::send_start;
        assert_eq!(send_start(5, 0), 0);
        for n in [8usize, 41 * 8, 640, 960] {
            let mut place = vec![0u64; n];
            let mut last = vec![0u32; n];
            for t in 0..600u64 {
                let r = send_start(t, n);
                assert!(r < n);
                for k in 0..n {
                    place[(r + k) % n] += k as u64;
                }
                last[(r + n - 1) % n] += 1;
            }
            let mid = (n as f64 - 1.0) / 2.0;
            for (id, p) in place.iter().enumerate() {
                let m = *p as f64 / 600.0;
                assert!((m - mid).abs() <= 0.1 * n as f64, "n {n} socket {id}: mean place {m:.1}, middle {mid:.1}");
            }
            assert!(*last.iter().max().unwrap() <= (600 / n as u32).max(1) * 4 + 4, "n {n}: one socket last {} times", last.iter().max().unwrap());
        }
    }

    /// R3: a draining process's goto for a join that came on its TLS port names the sibling's TLS port; the
    /// front's form is unchanged (control: main always built the front's /p/<sib> path)
    #[test]
    fn r3_sibling_redirect_over_tls() {
        use super::sibling_url;
        let p = "/ws?t=abc&gid=1";
        assert_eq!(sibling_url(Some(9891), "p1.example.test:9891", "ws", 8891, 8890, p), "wss://p1.example.test:9890/ws?t=abc&gid=1");
        assert_eq!(sibling_url(Some(9890), "p1.example.test:9890", "ws", 8890, 8891, p), "wss://p1.example.test:9891/ws?t=abc&gid=1");
        assert_eq!(sibling_url(Some(443), "p1.example.test", "ws", 8890, 8891, p), "wss://p1.example.test:444/ws?t=abc&gid=1");
        assert_eq!(sibling_url(None, "p1.example.test", "wss", 8890, 8891, p), "wss://p1.example.test/p/8891/ws?t=abc&gid=1");
    }
    /// R2: the retry proof is taken whatever the port the join came by (with no front the page's second dial goes to
    /// the same TLS port); every other part of the rule as before. Control: main refused it on a TLS socket
    /// (`c.tls.is_none()` in the join's rule), so a page with no front had no retry at all
    #[cfg(feature = "game-tls")]
    #[test]
    fn r2_retry_taken_on_either_port() {
        use super::retry_taken;
        let t = serde_json::json!({ "room": "x", "nonce": "abcDEF123456", "exp": 1e12 });
        let p = crate::ticket::retry_proof("k", &t).unwrap();
        let q = format!("t=abc&gid=page0001&rt={p}");
        assert!(retry_taken("k", &t, &q, false, false, false, true), "the ticket's own proof");
        assert!(!retry_taken("k", &t, "t=abc&gid=page0001", false, false, false, true), "no proof");
        assert!(!retry_taken("k", &t, &q, true, false, false, true), "a swap join");
        assert!(!retry_taken("k", &t, &q, false, true, false, true), "a session");
        assert!(!retry_taken("k", &t, &q, false, false, true, true), "a handover");
        assert!(!retry_taken("k", &t, &q, false, false, false, false), "listener off");
        assert!(!retry_taken("", &t, &q, false, false, false, true), "no host key");
        assert!(!retry_taken("k2", &t, &q, false, false, false, true), "another key's");
        assert!(!retry_taken("k", &t, &format!("rt={p}{p}{p}"), false, false, false, true), "over 64");
        let other = serde_json::json!({ "room": "x", "nonce": "zzzDEF123456", "exp": 1e12 });
        assert!(!retry_taken("k", &other, &q, false, false, false, true), "another ticket's");
        // (the join's call passes nothing about the port: the TLS socket's retry is the front's)
        let src = include_str!("net.rs");
        let src = &src[..src.find("#[cfg(test)]\nmod tests {").unwrap()];
        let call = src.lines().find(|l| l.contains("let retry = retry_taken(")).unwrap();
        assert!(!call.contains("c.tls"), "{call}");
        let body = &src[src.find("fn retry_taken").unwrap()..];
        assert!(!body[..body.find("\n}\n").unwrap()].contains(".tls"));
    }
    /// R8 paced swap: a full process (29 rooms of 8, 232 sockets) swaps in waves of at most 20 sockets every 250 ms:
    /// two rooms a wave, 15 waves, all out by 3.5 s (64 a second, inside the sibling's TLS budget of 50 then 100 a
    /// second). Control: main closed all 29 rooms in the same turn (no pacer), 232 joins at the sibling at once
    #[test]
    fn r8_swap_waves() {
        use super::{swap_wave_take, SwapPace, SWAP_WAVE, SWAP_WAVE_EVERY};
        let t0 = std::time::Instant::now();
        let mut p = SwapPace::default();
        let mut left = 29;
        let mut waves = vec![];
        for w in 0..20u32 {
            let now = t0 + SWAP_WAVE_EVERY * w + std::time::Duration::from_millis(3);
            let mut took = 0;
            while left > 0 && swap_wave_take(&mut p, 8, now) {
                took += 1;
                left -= 1;
            }
            // (later turns inside the same wave add nothing)
            assert!(left == 0 || !swap_wave_take(&mut p, 8, now + std::time::Duration::from_millis(100)));
            waves.push(took);
            if left == 0 {
                break;
            }
        }
        assert_eq!(waves, [vec![2; 14], vec![1]].concat());
        assert_eq!(SWAP_WAVE, 20, "the wave is fixed here, not read from itself");
        assert!(waves.iter().all(|w| w * 8 <= SWAP_WAVE));
        // (a room larger than a wave goes alone, in a wave of its own, and holds the next one 12.5 ms a socket)
        let mut p = SwapPace::default();
        assert!(swap_wave_take(&mut p, 150, t0) && !swap_wave_take(&mut p, 1, t0));
        assert!(!swap_wave_take(&mut p, 1, t0 + std::time::Duration::from_micros(150 * 12_500 - 1)));
        assert!(swap_wave_take(&mut p, 1, t0 + std::time::Duration::from_micros(150 * 12_500)));
        // (an empty room never waits)
        let mut p = SwapPace::default();
        assert!(swap_wave_take(&mut p, 100, t0) && swap_wave_take(&mut p, 0, t0));
    }
    #[test]
    fn r8_swap_waves_big_rooms() {
        use super::{swap_wave_take, SwapPace};
        use std::time::Duration;
        // (each room's swap time and size, a turn every 1 ms; `old`: every wave 250 ms apart, the pace before)
        let sweep = |rooms: &[usize], old: bool| -> Vec<(Duration, usize)> {
            let t0 = std::time::Instant::now();
            let (mut p, mut left, mut out) = (SwapPace::default(), rooms.to_vec(), vec![]);
            let mut last: Option<Duration> = None;
            for ms in 0..60_000u64 {
                let now = Duration::from_millis(ms);
                if old && last.map_or(false, |l| now - l < Duration::from_millis(250)) {
                    continue;
                }
                let mut i = 0;
                let mut went = false;
                while i < left.len() {
                    let n = left[i];
                    let ok = if old { !went || out.iter().filter(|(t, _)| *t == now).map(|(_, n)| n).sum::<usize>() + n <= 20 } else { swap_wave_take(&mut p, n, t0 + now) };
                    if ok {
                        out.push((now, n));
                        left.remove(i);
                        went = true;
                    } else {
                        i += 1;
                    }
                }
                if went {
                    last = Some(now);
                }
                if left.is_empty() {
                    break;
                }
            }
            assert!(left.is_empty(), "every room out");
            out
        };
        // (the sibling's budget: the lowest level it reaches and the sockets it refuses)
        let budget = |out: &[(Duration, usize)]| -> (f64, usize) {
            let (mut level, mut at, mut low, mut refused) = (50.0f64, Duration::ZERO, 50.0f64, 0);
            for &(t, n) in out {
                level = (level + (t - at).as_secs_f64() * 100.0).min(50.0);
                at = t;
                for _ in 0..n {
                    if level >= 1.0 { level -= 1.0 } else { refused += 1 }
                }
                low = low.min(level);
            }
            (low, refused)
        };
        let waves = |out: &[(Duration, usize)]| -> Vec<(Duration, usize)> {
            let mut w: Vec<(Duration, usize)> = vec![];
            for &(t, n) in out {
                match w.last_mut() {
                    Some(l) if l.0 == t => l.1 += n,
                    _ => w.push((t, n)),
                }
            }
            w
        };
        let mixed: Vec<usize> = (0..24).map(|i| if i % 8 == 3 { 40 } else { 8 }).collect();
        for (what, rooms) in [("six rooms of 40", vec![40; 6]), ("rooms of 8 with rooms of 40 among them", mixed), ("29 rooms of 8", vec![8; 29])] {
            let out = sweep(&rooms, false);
            let w = waves(&out);
            for pair in w.windows(2) {
                let gap = pair[1].0 - pair[0].0;
                assert!(gap >= Duration::from_millis(250).max(Duration::from_micros(12_500) * pair[0].1 as u32), "{what}: {pair:?}");
            }
            let (low, refused) = budget(&out);
            let total: usize = rooms.iter().sum();
            let span = w.last().unwrap().0.as_secs_f64() + 0.25;
            println!("r8 swap {what}: {total} sockets in {} waves, last at {:?}, {:.0} a second, budget low {low:.0}, refused {refused}", w.len(), w.last().unwrap().0, total as f64 / span);
            assert_eq!(refused, 0, "{what}: none refused");
            assert!(low >= 10.0, "{what}: the budget keeps 10 for other joins (low {low:.1})");
        }
        assert_eq!(waves(&sweep(&[40; 6], false)).iter().map(|w| w.0.as_millis()).collect::<Vec<_>>(), [0, 500, 1000, 1500, 2000, 2500]);
        // (the verifier's late joiner: rooms come calm at set times (ms, sockets); every waiting room is tried each 1 ms
        // turn in the order they came calm. The gap runs from the wave's last room: 1 at 0 and 19 at 249 make one wave,
        // so the 40 that came calm at 250 waits until 499 and the next 40 until 999; none refused. Control: the gap
        // measured from the wave's start (the pace before) lets the 40 go at 250, beside the 19: refused)
        let timed = |rooms: &[(u64, usize)], take: &mut dyn FnMut(usize, std::time::Instant) -> bool| -> Vec<(Duration, usize)> {
            let t0 = std::time::Instant::now();
            let (mut waiting, mut out): (Vec<usize>, Vec<(Duration, usize)>) = (vec![], vec![]);
            for ms in 0..60_000u64 {
                waiting.extend(rooms.iter().filter(|r| r.0 == ms).map(|r| r.1));
                let mut i = 0;
                while i < waiting.len() {
                    if take(waiting[i], t0 + Duration::from_millis(ms)) {
                        out.push((Duration::from_millis(ms), waiting.remove(i)));
                    } else {
                        i += 1;
                    }
                }
                if out.len() == rooms.len() {
                    break;
                }
            }
            out
        };
        for case in [vec![(0, 1), (249, 19), (250, 40), (750, 40)], vec![(0, 0), (249, 20), (250, 40)]] {
            let mut p = SwapPace::default();
            let out = timed(&case, &mut |n, now| swap_wave_take(&mut p, n, now));
            let (low, refused) = budget(&out);
            println!("r8 swap late joiner {case:?}: told at {out:?}, budget low {low:.0}, refused {refused}");
            assert_eq!(out.len(), case.len());
            assert_eq!(refused, 0, "{case:?}: none refused");
            assert!(low >= 10.0, "{case:?}: budget low {low:.1}");
            let fortys: Vec<u128> = out.iter().filter(|r| r.1 == 40).map(|r| r.0.as_millis()).collect();
            assert_eq!(fortys[0], 499, "{case:?}: the 40 waits 250 ms after the wave's last room");
            // (control: the same rooms, the gap from the wave's start)
            let (mut at, mut wn): (Option<std::time::Instant>, usize) = (None, 0);
            let old = timed(&case, &mut |n, now| {
                if at.map_or(true, |a| now - a >= Duration::from_millis(250).max(Duration::from_micros(12_500) * wn as u32)) {
                    (at, wn) = (Some(now), 0);
                }
                if n > 0 && wn > 0 && wn + n > 20 {
                    return false;
                }
                wn += n;
                true
            });
            let (_, orefused) = budget(&old);
            assert!(orefused > 0, "control {case:?}: the gap from the wave's start lets the 40 in beside the late room ({orefused} refused)");
        }

        let (_, refused) = budget(&sweep(&[40; 6], true));
        assert!(refused > 0, "control: rooms of 40 every 250 ms are refused ({refused})");
    }
    #[test]
    fn every_reject_reason_is_listed() {
        // (each reason a `reject(...)` here counts must be in guard.rs REJECT_WHYS, or /healthz `rejects` drops it while
        // `rejectsMin` counts it)
        let src = include_str!("net.rs");
        let src = &src[..src.find("#[cfg(test)]\nmod tests {").unwrap()];
        let mut seen = Vec::new();
        for (i, _) in src.match_indices("reject(") {
            if src[..i].ends_with("fn ") || src[..i].ends_with(".") { continue; }
            let call = &src[i..i + src[i..].find(");").unwrap()];
            for lit in call.split('"').skip(1).step_by(2) {
                assert!(crate::guard::REJECT_WHYS.contains(&lit), "reject(\"{lit}\") is not in guard.rs REJECT_WHYS");
                seen.push(lit);
            }
        }
        for w in ["process", "banned", "ticket", "region", "room", "path"] { assert!(seen.contains(&w), "{w} found"); }
    }
    /// two-seats: rooms on one process for the account's seats (a place, games, a ranked match)
    fn seat_slot(map: &str, user: i64) -> super::Slot {
        use super::*;
        let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{map}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([]);
        let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
        // (a Hangout room, as World's room_configs.hangout makes one: hangrooms.rs make_hangout)
        room.hangout = m["mode"] == "hang";
        let pid = room.join_seat("Ann", None, Some(1), Some(format!("u:{user}")), false, Some(user), None, false).unwrap();
        let i = room.index_of(pid).unwrap();
        room.players[i].ext.user_id = Some(user);
        Slot { gen: 0, name: map.into(), room: super::stream::Held::new(room, &super::stream::test_cap()), seats: super::stream::Held::new(vec![], &super::stream::test_cap()), ops: Ops::new(), last_late: None, pace: Default::default(), net: Default::default(), stream: Default::default(), st: super::stream::Held::new(SlotSt { brain_local: None, brain_notes: vec![], owned: true, empty_since: None, closed: false, sent: Default::default(), wire_keys: 0, closing_since: None, swap_wait: false, week_at: None, budget: Default::default(), slow_close: false, map_seen: String::new(), edits_seen: None, ping: Default::default(), handing: None, hold: None, keep: None }, &super::stream::test_cap()) }
    }
    #[test]
    fn hangout_parks_only_when_nobody_is_in_it() {
        use super::*;
        let mut s = seat_slot("bi-hangout", 7);
        assert!(s.room.hangout && s.owned);
        let (pid, joined) = (s.room.players[0].id, s.room.players[0].joined);
        // (a seat, its page connected or held for it: steps as before)
        s.seats = super::stream::Held::new(vec![Seat::new(pid, joined, None)], &super::stream::test_cap());
        s.st.w(&super::stream::test_cap()).empty_since = Some(Instant::now());
        assert!(!park(&s), "a seat held for a page");
        s.seats = super::stream::Held::new(vec![], &super::stream::test_cap());
        s.st.w(&super::stream::test_cap()).empty_since = None;
        assert!(!park(&s), "its first empty tick runs whole (the leave's lines go out)");
        s.st.w(&super::stream::test_cap()).empty_since = Some(Instant::now());
        assert!(park(&s), "nobody in it");
        s.st.w(&super::stream::test_cap()).handing = Some(Instant::now());
        assert!(!park(&s), "handing off");
        s.st.w(&super::stream::test_cap()).handing = None;
        s.st.w(&super::stream::test_cap()).hold = Some(Instant::now());
        assert!(!park(&s), "held for a roll");
        s.st.w(&super::stream::test_cap()).hold = None;
        s.st.w(&super::stream::test_cap()).owned = false;
        assert!(!park(&s), "a setup room (not owned)");
        s.st.w(&super::stream::test_cap()).owned = true;
        s.room.w(&super::stream::test_cap()).hangout = false;
        assert!(!park(&s), "a game");
        s.room.w(&super::stream::test_cap()).hangout = true;
        // (a seat back: steps; close_empty forgets the empty time)
        let mut by_name: HashMap<String, usize> = HashMap::new();
        s.seats = super::stream::Held::new(vec![Seat::new(pid, joined, None)], &super::stream::test_cap());
        close_empty(&super::stream::test_cap(), &mut s, &mut by_name, None);
        assert!(s.empty_since.is_none() && !park(&s) && !s.closed);
        // (empty again, past its time: closes, parked or not)
        s.seats = super::stream::Held::new(vec![], &super::stream::test_cap());
        by_name.insert(s.name.clone(), 0);
        close_empty(&super::stream::test_cap(), &mut s, &mut by_name, None);
        assert!(park(&s) && !s.closed, "parked, inside its time");
        s.st.w(&super::stream::test_cap()).empty_since = Some(Instant::now() - Duration::from_secs(EMPTY_CLOSE_PRIVATE_S + 1));
        close_empty(&super::stream::test_cap(), &mut s, &mut by_name, None);
        assert!(s.closed && !by_name.contains_key(&s.name) && !park(&s), "closed on time");
    }
    fn seated(s: &super::Slot, user: i64) -> bool {
        s.room.players.iter().any(|p| p.ext.user_id == Some(user))
    }
    /// two-seats: one account holds a place and a game on one process. A second game takes it out of
    /// the first game only, a second place out of the first place only, a ranked match out of every room, and a place
    /// while it plays a ranked match here is refused. Control: the join before two-seats (evict with `keep`) takes it
    /// out of every other room, the place included.
    #[test]
    fn two_seats_on_one_process() {
        use super::*;
        const U: i64 = 42;
        let mk = || vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
        // (control: the old join of the game, 1, takes the place, 0)
        let mut rooms = mk();
        evict(&super::stream::test_cap(), U, Some(1), None, false, &mut rooms);
        assert!(!seated(&rooms[0], U), "control: the place goes");
        // both held
        let mut rooms = mk();
        assert!(rooms[0].room.seat_place() && !rooms[1].room.seat_place());
        seat_evict(&super::stream::test_cap(), U, 1, &mut rooms).unwrap();
        assert!(seated(&rooms[0], U) && seated(&rooms[1], U), "place and game both held");
        seat_evict(&super::stream::test_cap(), U, 0, &mut rooms).unwrap();
        assert!(seated(&rooms[0], U) && seated(&rooms[1], U), "the place's join keeps the game");
        // a second game: the first game goes, the place stays
        rooms.push(seat_slot("flat-ctf", U));
        seat_evict(&super::stream::test_cap(), U, 2, &mut rooms).unwrap();
        assert!(seated(&rooms[0], U) && !seated(&rooms[1], U) && seated(&rooms[2], U), "game for game");
        // a second place: the first place goes, the game stays
        rooms.push(seat_slot("bi-hangout", U));
        seat_evict(&super::stream::test_cap(), U, 3, &mut rooms).unwrap();
        assert!(!seated(&rooms[0], U) && seated(&rooms[2], U) && seated(&rooms[3], U), "place for place");
        // a ranked match: every other room goes
        let mut rooms = mk();
        rooms.push(seat_slot("flat-ctf", U));
        rooms[2].room.w(&super::stream::test_cap()).custom.m.ranked = Some(Default::default());
        assert!(rooms[2].room.seat_ranked());
        seat_evict(&super::stream::test_cap(), U, 2, &mut rooms).unwrap();
        assert!(!seated(&rooms[0], U) && !seated(&rooms[1], U) && seated(&rooms[2], U), "ranked is alone");
        // a place while the ranked match plays: refused, nothing taken; a ranked match not playing yet, or over: let in
        let mut rooms = mk();
        rooms[1].room.w(&super::stream::test_cap()).custom.m.ranked = Some(Default::default());
        rooms[1].room.w(&super::stream::test_cap()).phase = crate::room::PHASE_PLAYING;
        assert!(seat_evict(&super::stream::test_cap(), U, 0, &mut rooms).is_none(), "no place beside a ranked game in play");
        assert!(seated(&rooms[0], U) && seated(&rooms[1], U), "the refusal takes nobody out");
        rooms[1].room.w(&super::stream::test_cap()).phase = crate::room::PHASE_ENDED;
        assert!(seat_evict(&super::stream::test_cap(), U, 0, &mut rooms).is_some(), "a ranked game over: the place is let in");
        // another account is never touched
        let mut rooms = mk();
        rooms.push(seat_slot("flat-ctf", 7));
        seat_evict(&super::stream::test_cap(), U, 1, &mut rooms).unwrap();
        assert!(seated(&rooms[2], 7));
    }
    #[test]
    fn in_game_mark() {
        use super::*;
        const U: i64 = 42;
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
        let shown = |rooms: &mut Vec<Slot>| rooms[0].room.w(&super::stream::test_cap()).players_json().as_array().unwrap().iter().any(|v| v["inGame"] == true);
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!shown(&mut rooms), "page shown: no mark");
        let ann = rooms[0].room.players.iter().position(|p| p.ext.user_id == Some(U)).unwrap();
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.page_hidden = true;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(shown(&mut rooms) && rooms[0].sent.players_dirty, "parked place, game here: in a game");
        evict(&super::stream::test_cap(), U, None, Some(1), false, &mut rooms);
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!shown(&mut rooms), "out of the game: the mark goes");
        rooms.push(seat_slot("bi-hangout", U));
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!shown(&mut rooms), "another place is not a game");
    }
    #[test]
    fn two_seats_place_is_worlds_rule() {
        use super::*;
        const U: i64 = 42;
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("bi-hangout", U)];
        rooms[1].room.w(&super::stream::test_cap()).hangout = false;
        assert!(rooms[1].room.map_def()["mode"] == "hang", "control: a Hangout-mode map");
        assert!(rooms[0].room.seat_place() && !rooms[1].room.seat_place(), "a custom game on it is a game");
        seat_evict(&super::stream::test_cap(), U, 1, &mut rooms).unwrap();
        assert!(seated(&rooms[0], U) && seated(&rooms[1], U), "the place stays");
        let ann = rooms[0].room.players.iter().position(|p| p.ext.user_id == Some(U)).unwrap();
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.page_hidden = true;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(rooms[0].room.players[ann].ext.in_game, "in a game");
        // (someone's place: a place)
        rooms[1].room.w(&super::stream::test_cap()).place_owner = Some(7);
        assert!(rooms[1].room.seat_place());
    }
    #[test]
    fn ranked_alone_drops_the_place() {
        use super::*;
        const U: i64 = 42;
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
        rooms[1].room.w(&super::stream::test_cap()).custom.m.ranked = Some(Default::default());
        rooms[1].room.w(&super::stream::test_cap()).phase = crate::room::PHASE_COUNTDOWN;
        seat_evict(&super::stream::test_cap(), U, 0, &mut rooms).unwrap();
        ranked_alone(&super::stream::test_cap(), &mut rooms);
        assert!(seated(&rooms[0], U) && seated(&rooms[1], U), "control: a match counting down, both held");
        rooms[1].room.w(&super::stream::test_cap()).phase = crate::room::PHASE_PLAYING;
        ranked_alone(&super::stream::test_cap(), &mut rooms);
        assert!(!seated(&rooms[0], U) && seated(&rooms[1], U), "the match plays: the place goes, the match stays");
        // (watching the match: not playing it; then a seat in it)
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", 7)];
        rooms[1].room.w(&super::stream::test_cap()).custom.m.ranked = Some(Default::default());
        rooms[1].room.w(&super::stream::test_cap()).phase = crate::room::PHASE_PLAYING;
        let pid = rooms[1].room.w(&super::stream::test_cap()).join_seat("Zed", None, Some(0), Some(format!("u:{U}")), false, Some(U), None, false).unwrap();
        let zi = rooms[1].room.index_of(pid).unwrap();
        rooms[1].room.w(&super::stream::test_cap()).players[zi].ext.user_id = Some(U);
        assert!(seat_evict(&super::stream::test_cap(), U, 0, &mut rooms).is_some(), "a watcher of a ranked match in play may join a place");
        ranked_alone(&super::stream::test_cap(), &mut rooms);
        assert!(seated(&rooms[0], U), "watching keeps the place");
        rooms[1].room.w(&super::stream::test_cap()).players[zi].team = 2;
        ranked_alone(&super::stream::test_cap(), &mut rooms);
        assert!(!seated(&rooms[0], U) && seated(&rooms[1], 7), "seated in it: the place goes");
    }
    #[test]
    fn in_game_mark_hidden_or_watching() {
        use super::*;
        const U: i64 = 42;
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
        let ann = rooms[0].room.players.iter().position(|p| p.ext.user_id == Some(U)).unwrap();
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.page_hidden = true;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(rooms[0].room.players[ann].ext.in_game, "control: marked");
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.hide_online = true;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!rooms[0].room.players[ann].ext.in_game, "Invisible: no mark");
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.hide_online = false;
        let gi = rooms[1].room.players.iter().position(|p| p.ext.user_id == Some(U)).unwrap();
        rooms[1].room.w(&super::stream::test_cap()).players[gi].team = 0;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!rooms[0].room.players[ann].ext.in_game, "watching: no mark");
        // (World's ticket: hideOnline)
        let mut e = crate::room::msgs::PlayerExt::default();
        crate::session::apply_user(&mut e, &serde_json::json!({ "id": U, "hideOnline": true }));
        assert!(e.hide_online);
    }
    #[test]
    fn in_game_mark_follows_hide_online() {
        use super::*;
        const U: i64 = 42;
        let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
        let ann = rooms[0].room.players.iter().position(|p| p.ext.user_id == Some(U)).unwrap();
        rooms[0].room.w(&super::stream::test_cap()).players[ann].ext.page_hidden = true;
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(rooms[0].room.players[ann].ext.in_game, "marked");
        set_hide_online(&mut rooms, U + 1, true, None);
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(rooms[0].room.players[ann].ext.in_game, "control: another account's call");
        rooms[0].st.w(&super::stream::test_cap()).sent.players_dirty = false;
        set_hide_online(&mut rooms, U, true, None);
        assert!(rooms.iter().flat_map(|s| s.room.players.iter()).filter(|p| p.ext.user_id == Some(U)).all(|p| p.ext.hide_online), "every ball of it");
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(!rooms[0].room.players[ann].ext.in_game, "Invisible now: no mark");
        assert!(rooms[0].sent.players_dirty, "the players list goes out again");
        set_hide_online(&mut rooms, U, false, None);
        mark_in_game(&super::stream::test_cap(), &mut rooms);
        assert!(rooms[0].room.players[ann].ext.in_game, "shown again: marked");
    }
    #[test]
    fn hide_online_newest_save_wins() {
        use super::*;
        const U: i64 = 42;
        for timed in [true, false] {
            let mut rooms = vec![seat_slot("bi-hangout", U), seat_slot("flat-ctf", U)];
            let at = |t: u64| timed.then_some(t);
            set_hide_online(&mut rooms, U, true, at(2));
            set_hide_online(&mut rooms, U, false, at(1));
            let hidden = |rooms: &[Slot]| rooms.iter().flat_map(|s| s.room.players.iter()).filter(|p| p.ext.user_id == Some(U)).map(|p| p.ext.hide_online).collect::<Vec<_>>();
            assert_eq!(hidden(&rooms), vec![timed; 2], "timed {timed}: every ball");
            set_hide_online(&mut rooms, U, false, at(3));
            assert_eq!(hidden(&rooms), vec![false; 2], "timed {timed}: a newer save shows it");
        }
    }
    #[test]
    fn stale_room_refs_are_no_ops() {
        let r = super::RoomRef { i: 3, gen: 5 };
        assert_eq!(super::live_gen(Some(5), r), Some(3));
        assert_eq!(super::live_gen(Some(6), r), None, "the slot used again");
        assert_eq!(super::live_gen(None, r), None);
        let c = |room| crate::panics::Caught { room, msg: "x".into() };
        assert!(super::unstamp_gen(c(Some(3)), 5, Some(Some(5))).is_some(), "its room still there: closed now");
        assert!(super::unstamp_gen(c(Some(3)), 5, Some(Some(6))).is_none(), "a new room in its slot: left alone");
        assert!(super::unstamp_gen(c(None), 0, None).is_some(), "a panic in no room: its connection closed");
        // (every kept crash and every socket's hold in this file goes through them)
        let src = include_str!("net.rs");
        let src = &src[..src.find("#[cfg(test)]\nmod tests {").unwrap()];
        let batches = src.matches("let mut broke = vec![];").count();
        assert!(batches >= 3);
        assert_eq!(src.matches("let broke: Vec<_> = broke.into_iter().filter_map(|e| unstamp(e, &rooms)).collect();").count(), batches, "each batch's crashes checked");
        assert_eq!(src.matches("broke.push(").count(), src.matches("broke.push((e, r.gen))").count());
        assert_eq!(src.matches("broke.extend(").count(), src.matches(".err().map(|e| stamp(e, &rooms)))").count());
        assert_eq!(src.matches("c.room = Some(").count(), src.matches("c.room = Some(rref)").count());
        assert_eq!(src.matches("c.room.take()").count(), src.matches("c.room.take().and_then(|r| live(rooms, r))").count());
    }
    #[test]
    fn still_keys_zeroes_every_bot() {
        let mut a = vec![2, 9, 0, 0, 0, 2, 3, 5, 0, 4, 1, 2, 1, 7];
        super::still_keys(&mut a);
        assert_eq!(a, vec![2, 9, 0, 0, 0, 2, 3, 0, 0, 4, 0, 0]);
    }
    #[test]
    fn net_brain_switches_refused() {
        let with = |kv: &[(&str, &str)]| {
            let kv: Vec<(String, String)> = kv.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            super::net_brain_switch(move |k| kv.iter().find(|e| e.0 == k).map(|e| e.1.clone()))
        };
        assert_eq!(with(&[]), None);
        assert_eq!(with(&[("TB_BRAIN_RS", "1"), ("TB_BRAIN_DEGRADE", "1"), ("TB_BRAIN_RS_ROOMS", "")]), None);
        assert_eq!(with(&[("TB_BRAIN_RS", "0")]), Some("TB_BRAIN_RS=0"));
        assert_eq!(with(&[("TB_BRAIN_RS", "false")]), Some("TB_BRAIN_RS=0"));
        assert_eq!(with(&[("TB_BRAIN_RS_ROOMS", "pub-wnam-")]), Some("TB_BRAIN_RS_ROOMS"));
        assert_eq!(with(&[("TB_BRAIN_DEGRADE", "0")]), Some("TB_BRAIN_DEGRADE=0"));
    }
    #[test]
    fn read_limits_switch() {
        let with = |kv: &[(&str, &str)]| {
            let kv: Vec<(String, String)> = kv.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
            super::read_limits(move |k| kv.iter().find(|e| e.0 == k).map(|e| e.1.clone()))
        };
        let us = std::time::Duration::from_micros;
        assert_eq!(with(&[]), (true, Some(us(crate::guard::READ_PACE_US))));
        assert_eq!(with(&[("TB_READ_LIMITS", "1")]), (true, Some(us(crate::guard::READ_PACE_US))));
        assert_eq!(with(&[("TB_READ_LIMITS", "0")]), (false, None));
        assert_eq!(with(&[("TB_READ_LIMITS", "0"), ("TB_READ_PACE_US", "500")]), (false, None));
        assert_eq!(with(&[("TB_READ_PACE_US", "250")]), (true, Some(us(250))));
        assert_eq!(with(&[("TB_READ_PACE_US", "0")]), (true, None));
        assert_eq!(with(&[("TB_READ_PACE_US", "x")]), (true, Some(us(crate::guard::READ_PACE_US))));
    }
    fn park_model(rate: f64, stall: f64, secs: f64, old: bool) -> (f64, f64, bool, Option<f64>, f64) {
        use crate::guard::*;
        let tick_ms = 1000.0 / 60.0;
        let cap = if old { 4 } else { READ_SLOW_RECORDS as usize };
        let mut rd = ReadBudget::new(0.0);
        let (mut parked, mut late, mut full, mut parked_at) = (false, false, false, 0.0);
        let mut queue: std::collections::VecDeque<f64> = Default::default();
        let (t_stall, stall_ms) = (10_000.0, stall * 1000.0);
        let (mut next_send, mut tick, mut tick_n) = (0.0, tick_ms, 0u64);
        let (mut parked_ms, mut worst, mut released) = (0.0, 0.0f64, false);
        let (mut over, mut closed, mut max_over, mut look) = (None::<f64>, None, 0.0f64, 1000.0);
        let (mut t, mut woke) = (0.0, 0usize);
        let read = |queue: &mut std::collections::VecDeque<f64>, rd: &mut ReadBudget, worst: &mut f64, woke: &mut usize, now: f64, cap: usize| -> bool {
            let n = if cap == 0 { queue.len() } else { cap.min(queue.len()) };
            for _ in 0..n {
                let a = queue.pop_front().unwrap();
                if a >= t_stall + stall_ms {
                    *worst = worst.max(now - a);
                }
            }
            let k = if old { 1 } else { std::mem::take(woke).max(1) };
            if n > k {
                rd.charge((n - k) as f64);
            }
            cap > 0 && n >= cap
        };
        while t < secs * 1000.0 && closed.is_none() {
            let mut got = vec![];
            while next_send <= t {
                if !(stall > 0.0 && next_send >= t_stall && next_send < t_stall + stall_ms) {
                    got.push(next_send);
                }
                next_send += 1000.0 / rate;
            }
            if stall > 0.0 && !released && t >= t_stall + stall_ms {
                released = true;
                let k = (stall * rate) as usize;
                let mut back: Vec<f64> = (0..k).map(|i| t_stall + i as f64 * 1000.0 / rate).collect();
                back.extend(got);
                got = back;
            }
            if !got.is_empty() {
                queue.extend(got);
                if !parked {
                    woke += 1;
                    if rd.wake(t) && !late {
                        full = read(&mut queue, &mut rd, &mut worst, &mut woke, t, 0);
                    } else {
                        late = true;
                    }
                }
            }
            if t >= tick {
                tick_n += 1;
                if late {
                    if old {
                        let slow = rd.slow(t);
                        if slow && !parked {
                            parked = true;
                            rd.park();
                        }
                        if !(parked && slow && tick_n % READ_SLOW_TICKS != 0) {
                            let back = parked && !slow;
                            late = false;
                            full = read(&mut queue, &mut rd, &mut worst, &mut woke, t, if parked { cap } else { 0 });
                            if parked {
                                parked = !back;
                                late = true;
                            }
                        }
                    } else {
                        if !parked && rd.slow(t) {
                            parked = true;
                            parked_at = t;
                            rd.park();
                        }
                        if !(parked && tick_n % READ_SLOW_TICKS != 0) {
                            late = false;
                            full = read(&mut queue, &mut rd, &mut worst, &mut woke, t, if parked { cap } else { 0 });
                            if parked {
                                if !full && t - parked_at >= READ_PARK_MS {
                                    parked = false;
                                    rd.unpark(t);
                                }
                                late = true;
                            }
                        }
                    }
                }
                tick += tick_ms;
            }
            // (net.rs's once-a-second look: past its allowance READ_OVER_MS without a break, closed)
            if t >= look {
                look += 1000.0;
                if parked || full || rd.owing(t) {
                    let since = *over.get_or_insert(t);
                    max_over = max_over.max(t - since);
                    if !old && t - since >= READ_OVER_MS {
                        closed = Some(t);
                    }
                } else {
                    over = None;
                }
            }
            if parked && t >= t_stall + stall_ms {
                parked_ms += 1.0;
            }
            t += 1.0;
        }
        (parked_ms, worst, parked, closed, max_over)
    }
    #[test]
    fn r5_a_page_put_back_reads_normally_again() {
        // (the reviewer's busiest page model above 60 records a second after a 3.5 s stall: out of the poll for 46 s of
        // the 50 after it before this fix, records up to 0.5 and 3.3 s late; at 58 a second it came back on both)
        for rate in [62.0, 66.0] {
            let (parked, worst, _, closed, _) = park_model(rate, 3.5, 60.0, true);
            assert!(parked >= 40_000.0 && worst >= 400.0 && closed.is_none(), "control, the old rules: {rate} a second out {parked} ms, {worst} ms late");
            let (parked, worst, stuck, closed, max_over) = park_model(rate, 3.5, 60.0, false);
            assert!(!stuck && closed.is_none(), "{rate} a second: put back and kept, never closed");
            assert!(parked <= 1_500.0 && worst <= 150.0 && max_over <= 2_000.0, "{rate} a second: out {parked} ms, a record waited {worst} ms at most, past its allowance {max_over} ms");
        }
        let (parked, _, _, _, _) = park_model(58.0, 3.5, 60.0, true);
        assert!(parked == 0.0, "control: 58 a second came back under the old rules too");
        // (every page pace up to the allowance, with no stall and stalls of 2, 3.5 and 5 s: never closed, out of the
        // poll a second at most)
        for rate in [58.0, 60.0, 62.0, 64.0, 66.0, 68.0, 70.0] {
            for stall in [0.0, 2.0, 3.5, 5.0] {
                let (parked, worst, stuck, closed, max_over) = park_model(rate, stall, 60.0, false);
                assert!(!stuck && closed.is_none() && parked <= 1_500.0 && worst <= 150.0 && max_over <= 2_000.0, "{rate} a second, a {stall} s stall: out {parked} ms, {worst} ms late, past {max_over} ms, closed {closed:?}");
            }
        }
        let (parked, _, stuck, closed, max_over) = park_model(65.0, 0.0, 120.0, false);
        assert!(parked == 0.0 && !stuck && closed.is_none() && max_over == 0.0, "{parked} {max_over}");
    }
    #[test]
    fn r1_r5_a_tiny_record_flood_ends_closed() {
        let (parked, _, stuck, closed, _) = park_model(1900.0, 0.0, 40.0, true);
        assert!(stuck && parked >= 25_000.0 && closed.is_none(), "control, the old rules: kept, never closed");
        let (_, _, _, closed, _) = park_model(1900.0, 0.0, 40.0, false);
        assert!(closed.map_or(false, |t| t <= crate::guard::READ_OVER_MS + 2_000.0), "closed at {closed:?}");
        // (sockets past the allowance that drain at each turn out of the poll: closed too, within 10 s of being past it)
        for rate in [75.0, 85.0, 115.0, 400.0] {
            let (_, _, _, closed, _) = park_model(rate, 0.0, 90.0, false);
            assert!(closed.is_some(), "{rate} a second: closed at {closed:?}");
            let (_, _, _, closed, _) = park_model(rate, 0.0, 90.0, true);
            assert!(closed.is_none(), "control, the old rules: {rate} a second never closed");
        }
    }
    #[test]
    fn tcp_mem_read() {
        let st = "sockets: used 812\nTCP: inuse 504 orphan 0 tw 12 alloc 530 mem 309183\nUDP: inuse 3 mem 2\n";
        assert_eq!(super::tcp_mem(Some(st.into()), Some("479688\t639586\t959376\n".into())), Some([309183, 479688, 639586, 959376]));
        assert_eq!(super::tcp_mem(None, Some("1 2 3".into())), None);
        assert_eq!(super::tcp_mem(Some(st.into()), None), None);
        assert_eq!(super::tcp_mem(Some("TCP: inuse 5\n".into()), Some("1 2 3".into())), None);
    }
    #[test]
    fn r8_a_reused_slot_is_read_once_a_turn() {
        // slot 5: socket 1 waits for the tick (entry (5, 1)), closes; socket 2 takes slot 5 and waits too (entry (5, 2))
        let list = [(5usize, 1u64), (5, 2)];
        let now = Some((true, 2u64));
        let due = list.iter().filter(|e| super::late_due(e.1, now)).count();
        assert_eq!(due, 1, "read once a turn");
        // control: by its slot alone (the rule before), both entries are read and both stay in the list for good
        let by_slot = list.iter().filter(|_| now.map_or(false, |n| n.0)).count();
        assert_eq!(by_slot, 2);
        assert!(!super::late_due(1, None) && !super::late_due(2, Some((false, 2))), "a closed slot, and a socket no longer waiting");
    }
    /// a % before a character of more than one byte (a request line sent by hand) is kept, never cut inside it
    #[test]
    fn pct_decode_never_cuts_a_character() {
        assert_eq!(super::pct_decode("a%20b%41"), "a bA");
        assert_eq!(super::pct_decode("%a\u{e9}x"), "%a\u{e9}x");
        assert_eq!(super::pct_decode("%\u{e9}"), "%\u{e9}");
        assert_eq!(super::pct_decode("t=%"), "t=%");
    }
    /// protocol.ts decodeInput: classic and short inputs with their aim above bit 16 (encodeInput's bytes); a short
    /// input whose length isn't its type byte's is nothing (it read past its end before), an aim past a turn none
    #[test]
    fn inputs_with_aims() {
        // (the number back as the wire carried it)
        let d = |u: &[u8], r: u32| crate::session::decode_input(u, tb_room::ticknum::Num::from_wire(r)).map(|(q, k)| (q.wire(), k));
        assert_eq!(d(&[1, 7, 0, 0, 0, 33], 0), Some((7, 33)));
        assert_eq!(d(&[1, 7, 0, 0, 0, 33, 0x01, 0x02], 0), Some((7, 33 | 0x201 << 16)));
        assert_eq!(d(&[1, 7, 0, 0, 0, 1, 0x00, 0x10, 0x08], 0), Some((7, 0x801 | 0x1000 << 16)));
        assert_eq!(d(&[1, 7, 0, 0, 0, 1, 0x01, 0x10], 0), Some((7, 1)));
        assert_eq!(d(&[0x12, 9, 0, 32, 5, 0], 0), Some((9, 32 | 5 << 16)));
        assert_eq!(d(&[0x13, 9, 0, 32, 8, 5, 0], 0), Some((9, 32 | 0x800 | 5 << 16)));
        assert_eq!(d(&[0x11, 9, 0, 32], 0), None);
        assert_eq!(d(&[0x12, 9, 0, 32], 0), None);
        assert_eq!(d(&[0x10, 9, 0, 32, 1], 0), None);
    }
}

// (uring-01: the io_uring send path against plain sends, on real sockets)
#[cfg(all(test, target_os = "linux"))]
#[path = "net_uring_test.rs"]
mod uring_test;
