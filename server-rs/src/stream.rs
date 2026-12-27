
use super::*;

/// one kind of event in the spec's table (section 6). The page's frames enter as Bin, Aim, Text, ClosePage or Flood;
/// the rest name the table's other rows (`Routed::Entry`: appended and consumed by their own entry in this file)
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Kind {
    /// op 2: an input, a bundle or an ack only (class I)
    Bin,
    /// op 2, teamaim: kept beside the room's state, read by the step
    Aim,
    /// op 1: every text message (wire, sb, ping, wtmk, sw, and msgs.rs on_message's `t`s)
    Text,
    /// op 8 from the page
    ClosePage,
    /// the socket's message budget spent: closed behind its earlier frames
    Flood,
    /// eof, hup, read error; past READ_OVER_MS; kick (evict, elsewhere, banned, old page, old socket after `sw`)
    CloseNet,
    /// join, rejoin, reconnect, spectate, move-key join, group seat, custom setup, cup, scrim
    Join,
    /// a World call naming a room, process-wide calls (one a room), mark_in_game
    World,
    /// World's answers to a room's own calls (serve loop: update, record, world, party pool, map, golden)
    Answer,
    /// a room's close (bots only, drain, swap_wait, maint, closing, slow_close, handoff go, World gone)
    RoomClose,
}

/// the consumer's capability (invariant 1, enforced by the compiler): every way to change a room or its seats asks for
/// `&Cap`, and only this file can make one (its field is private to this module). The net layer holds none: it can
/// read a room and its seats (`Held` derefs to `&T`), never change them, except by appending an event that `consume`
/// (or the room's own step, `step`) applies
pub(super) struct Cap(());

/// a room's or its seats' state behind the consumer's capability: `&T` for anyone, `&mut T` only with a `Cap`, and a
/// new one (a room made by a join) only with a `Cap`
pub(super) struct Held<T>(T);

impl<T> Held<T> {
    pub(super) fn new(t: T, _: &Cap) -> Self {
        Held(t)
    }
    #[inline(always)]
    pub(super) fn w(&mut self, _: &Cap) -> &mut T {
        &mut self.0
    }
}

impl<T> std::ops::Deref for Held<T> {
    type Target = T;
    #[inline(always)]
    fn deref(&self) -> &T {
        &self.0
    }
}

/// (tests only: the server's build has no way to make a Cap outside this file)
#[cfg(test)]
pub(super) const fn test_cap() -> Cap {
    Cap(())
}

/// I: consumed at any point, in order. B: at a boundary only. N: never enters the stream
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Class {
    I,
    B,
    N,
}

/// (lint part 1: exhaustive, the compiler's)
pub(super) fn class(k: Kind) -> Class {
    match k {
        Kind::Bin => Class::I,
        Kind::Aim | Kind::Text | Kind::ClosePage | Kind::Flood | Kind::CloseNet | Kind::Join | Kind::World | Kind::Answer | Kind::RoomClose => Class::B,
    }
}

/// whether a kind's path goes through the stream on this tree
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Routed {
    /// appended by the net layer, applied only by `consume`
    Stream,
    /// appended and consumed by its own entry here (close, call, close_room, crash_close, join), not by `consume`:
    /// at 60 the same as `consume` (the stream is empty at every append, `Stream::pass` asserts it); step 2 makes one
    /// consumer of them
    Entry,
    /// never enters (class N): the reason is the row's
    Never,
}

/// the spec's event table: (row, the kind that carries it, routed). Class N rows carry None
pub(super) const ROWS: &[(&str, Option<Kind>, Routed)] = &[
    ("input, bundle, ack-only (op 2)", Some(Kind::Bin), Routed::Stream),
    ("aim (op 2, teamaim)", Some(Kind::Aim), Routed::Stream),
    ("text wire, sb", Some(Kind::Text), Routed::Stream),
    ("text ping", Some(Kind::Text), Routed::Stream),
    ("text, every other t (msgs.rs on_message)", Some(Kind::Text), Routed::Stream),
    ("text wtmk", Some(Kind::Text), Routed::Stream),
    ("text sw on a move socket", Some(Kind::Text), Routed::Stream),
    ("close frame (op 8)", Some(Kind::ClosePage), Routed::Stream),
    ("flood (budget spent)", Some(Kind::Flood), Routed::Stream),
    ("eof, hup, read error", Some(Kind::CloseNet), Routed::Entry),
    ("past READ_OVER_MS", Some(Kind::CloseNet), Routed::Entry),
    ("kick", Some(Kind::CloseNet), Routed::Entry),
    ("join (all kinds, incl. restore from carry)", Some(Kind::Join), Routed::Entry),
    ("World call naming a room", Some(Kind::World), Routed::Entry),
    ("process-wide (plus, mute, hide-online, voice-block): one event a room; seat_evict is the join's", Some(Kind::World), Routed::Entry),
    ("World's answers to a room's calls: update, record, world, party pool, map, golden", Some(Kind::Answer), Routed::Entry),
    ("report pass: World's guest chat setting, an admin's map edits, the week's rotation", Some(Kind::World), Routed::Entry),
    ("room close", Some(Kind::RoomClose), Routed::Entry),
    // (class N, with why)
    ("finish (its close sent), linger end", Some(Kind::CloseNet), Routed::Entry),
    ("crash (panic): immediate by need, empties the stream", None, Routed::Never),
    ("socket open, TLS adopt, WT upgrade, wts: no room yet, becomes a Join", None, Routed::Never),
    ("ws ping (op 9): socket only", None, Routed::Never),
    ("process drain flag, status, ops reports: process or read only", None, Routed::Never),
    ("held seat expiry, countdowns: in the room's step", None, Routed::Never),
    // (the spec's unknown 2, read on main: brain_send and brain_pump (the brain in process) and champ_pump (a champion's
    // channel) run only in the tick pass, step_sim and step_out, never from a socket's read: in-step)
    ("bot brain answers (brain_send, brain_pump, champ_pump): in the tick pass only (its Tick)", None, Routed::Never),
    // (the spec had mark_in_game as B; it and ranked_alone run in the serve loop's once-a-second pass, never from a
    // socket or World: the process's own step, under the step's Cap: stream::mark_in_game, stream::ranked_alone)
    ("two-seats passes (mark_in_game, ranked_alone): the loop's once-a-second pass", None, Routed::Never),
    ("report pass people_gone: a flag the room's step set, read and cleared", None, Routed::Never),
];

/// every kind, for the row check
pub(super) const KINDS: &[Kind] = &[Kind::Bin, Kind::Aim, Kind::Text, Kind::ClosePage, Kind::Flood, Kind::CloseNet, Kind::Join, Kind::World, Kind::Answer, Kind::RoomClose];

/// one event: its socket (slot and serial) and seat at append, and its payload moved, not copied (invariant 6): a
/// page's frame in `p`, any other event's in `d`
pub(super) struct Ev {
    pub seq: u64,
    pub sock: usize,
    pub serial: u64,
    pub seat: usize,
    pub kind: Kind,
    pub p: Vec<u8>,
    pub d: Do,
}

/// an event's payload past a page's frame
pub(super) enum Do {
    /// a page's frame (in `p`)
    Frame,
    Close(Close),
    Call(Box<Call>),
    /// a room's close: its message, and the close frame's code and reason (None: close_room picks, a deploy's)
    RoomClose(Box<(Option<String>, Option<Vec<u8>>)>),
    /// (step 2, a tick room) a join held behind the room's waiting events or its sub-steps: the socket's Conn.twait
    Join,
    /// (step 2, a tick room) World's request naming the room, held: its bytes back in the socket's rbuf (Conn.held),
    /// read again by handle() when consumed
    Replay,
    /// (step 2, a tick room) a page's bytes (in `p`) that came while its join waited: read in their turn, behind the
    /// join and before what came after them, as at 60 where the join had run and they were read as they came
    Read,
}

/// how a socket ends (CloseNet: eof, hup, read error, cut, kick; and the page's own end once its out is sent)
pub(super) enum Close {
    /// its close is sent (or never will be): the seat held or let go, then the socket lingers or goes
    Finish,
    /// gone now (eof, hup, read error, the process's limits)
    Drop,
    /// past READ_OVER_MS
    Cut,
    /// told why (an empty message: none) and closed
    Kick(String),
    /// a socket whose seat is still its own: the seat let
    /// go or held first, as the socket's own close does, then Kick. Any other kick is the same at every rate (60's: its
    /// callers free the seat first, evict and `sw`)
    KickSeated(String),
}

/// a World call or answer naming one room. A process-wide call (plus, mute, hide-online, voice-block) is one a room
pub(super) enum Call {
    Evict { user: i64, block: bool },
    Move { to: String, n: u32 },
    Host { what: String, b: Value },
    Plus { user: i64, on: bool },
    Mute { user: i64, until: f64 },
    Hide { user: i64, on: bool, at: Option<u64> },
    VoiceBlock { user: i64, other: i64, on: bool },
    Update(Value),
    Record(u32, Value),
    WorldAns(u32, Option<Value>),
    Pool(Option<Value>),
    Map(u32, Option<Value>),
    Golden(u8, u32, u32, Option<u32>),
    GuestChat(String),
    TakeMaps(Value),
    ApplySaved(Value),
    /// World's handoff: its checkpoint taken, the room's countdown held (on), or World's cancel (off: Out::Was says
    /// whether it was held)
    Handoff { on: bool },
}

/// what a World call answers
pub(super) enum Out {
    None,
    Kicks(Vec<usize>),
    Moved(usize),
    Host(Option<Value>),
    Was(bool),
}

/// a room's stream: refuses nothing (invariant 9: the socket's budget bounds what a page appends)
#[derive(Default)]
pub(super) struct Stream {
    q: VecDeque<Ev>,
    /// the next event's seq (strictly increasing, invariant 2)
    next: u64,
    /// events consumed, and events dropped because their socket had closed first (invariant 8)
    pub done: u64,
    pub dropped: u64,
    /// (step 2) the head event's own handling is under way (a held join or World request, consumed by apply_ctx): what
    /// it does to this room through an entry is part of it, applied at once, not appended behind later events
    pub replay: bool,
    /// (step 2) a RoomClose waits in the stream: the loop's sweeps that close a room each turn append it once
    closing_q: bool,
    /// (criterion 7) inputs consumed after waiting behind a non-input event, and inputs consumed in all
    pub held_late: u64,
    pub inputs: u64,
    /// non-input events consumed mid-tick: always 0 (invariant 3; tests' end check, TT_FUZZ_PLANT=3 breaks it)
    pub mid_b: u64,
    /// (step 2) a crash's last drain (net.rs crash_room): the room is at its boundary for good, what waited is applied
    pub crash: bool,
}

impl Stream {
    pub(super) fn push(&mut self, mut ev: Ev) {
        ev.seq = self.next;
        self.next += 1;
        self.q.push_back(ev);
    }
    fn pop(&mut self) -> Option<Ev> {
        let ev = self.q.pop_front()?;
        debug_assert!(ev.seq + self.q.len() as u64 + 1 == self.next);
        self.done += 1;
        Some(ev)
    }
    pub(super) fn front_kind(&self) -> Option<Kind> {
        self.q.front().map(|e| e.kind)
    }
    pub(super) fn waiting(&self) -> usize {
        self.q.len()
    }
}

thread_local! {
    /// events found waiting at an entry's append (Stream::pass): never at 60; drained, dropped and counted here
    pub(super) static LATE: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

/// the tick pass's Cap: only `net::serve` holds the one `Tick` (tickdrive.rs makes it, and nothing in `net` can), so
/// only the serve loop's own passes get a Cap this way; handle() and a socket's read have no Tick
pub(super) fn tick_cap(_: &crate::tickdrive::Tick) -> Cap {
    Cap(())
}

// ---- the consumer's other entries (each makes the Cap; nothing else in the crate can) ----

/// (step 2) whether an entry for this room waits in its stream: the room is mid-tick (a tick room between its
/// sub-steps), or events wait ahead of it (the order is the stream's). Never at rate 60 (never mid-tick, and the stream
/// is empty outside `consume`), never for the head event's own effects (`replay`)
pub(super) fn busy(slot: &Slot) -> bool {
    // (a closed room is never busy: it has no boundary to come (net.rs's boundary skips closed rooms), so an event held
    // there would wait for ever. A tick room closed mid-tick (a crash, or maintenance's close) still owes its sub-steps,
    // and the closes of sockets still naming it were held and never consumed: the tick fuzz found the sockets left open)
    !slot.closed && !slot.stream.replay && (crate::tickrate::mid_tick(&slot.room) || !slot.stream.q.is_empty())
}

/// an entry's event (closes, World calls and answers, room close): applied now (Some) when the room is at a boundary
/// with nothing waiting, else appended (None) and applied by `consume` in its turn. Rate 60 is always the first case:
/// the event applied is the one appended, "every event present, in order" is this one. Checked, not assumed
fn enter(slot: &mut Slot, kind: Kind, sock: usize, serial: u64, seat: usize, p: Vec<u8>, d: Do) -> Option<Ev> {
    let held = busy(slot);
    let replay = slot.stream.replay;
    let st = &mut slot.stream;
    // (never at 60. A release panic here would take every room on the process down, so: a debug stop, and in a
    // release build the waiting events drained in order, counted as dropped and as LATE, and said once each time)
    debug_assert!(slot.room.sim.sub_n > 1 || st.q.is_empty(), "stream-60: an event waited past its consume ({} waiting)", st.q.len());
    if slot.room.sim.sub_n <= 1 && !st.q.is_empty() {
        let n = st.q.len() as u64;
        while st.pop().is_some() {}
        st.done -= n;
        st.dropped += n;
        LATE.with(|l| l.set(l.get() + n));
        warn_line!("stream-60: {n} events waited past their consume at a {kind:?}; drained in order, dropped");
    }
    if replay {
        // (the head's own effect: no seq of its own, nothing appended)
        st.done += 1;
        return Some(Ev { seq: u64::MAX, sock, serial, seat, kind, p, d });
    }
    st.push(Ev { seq: 0, sock, serial, seat, kind, p, d });
    if held {
        return None;
    }
    st.pop()
}

/// a socket's end (CloseNet rows): appended to its room's stream and consumed; a socket in no room changes no room
/// (class N: socket only) and runs the same code, which finds no room to touch
pub(super) fn close(how: Close, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let cap = Cap(());
    let at = conns.get(id).and_then(|c| c.as_ref()).and_then(|c| c.room.and_then(|rr| live(rooms, rr)).map(|r| (r, c.serial, c.seat)));
    let at = at.or_else(|| {
        let c = conns.get(id)?.as_ref().filter(|c| c.twait.is_some() && c.room.is_none())?;
        let serial = c.serial;
        let r = rooms.iter().position(|s| !s.closed && s.stream.q.iter().any(|e| e.sock == id && e.serial == serial && matches!(e.d, Do::Join)))?;
        Some((r, serial, 0))
    });
    if let Some((r, serial, seat)) = at.filter(|_| conns[id].as_ref().map_or(false, |c| c.twait.is_some() && c.room.is_none() && !c.endq)) {
        rooms[r].stream.push(Ev { seq: 0, sock: id, serial, seat, kind: Kind::CloseNet, p: Vec::new(), d: Do::Close(how) });
        conns[id].as_mut().unwrap().endq = true;
        return;
    }
    // (step 2: one end a socket in the stream; until it is consumed the socket reads nothing more. An end that an
    // earlier event causes as it is consumed (a join's take-over kick of the old socket, replay) is that event's and
    // runs now, in order, before the waiting end: dropped, the page lost the kick's message (fuzz seed 57))
    if conns.get(id).and_then(|c| c.as_ref()).map_or(false, |c| c.endq) && !at.map_or(false, |(r, ..)| rooms[r].stream.replay) {
        if let Some((r, serial, seat)) = at.filter(|&(r, ..)| busy(&rooms[r])) {
            let same = rooms[r].stream.q.iter().rev().find(|e| e.sock == id && e.serial == serial && matches!(e.d, Do::Close(_))).map_or(false, |e| matches!(&e.d, Do::Close(w) if std::mem::discriminant(w) == std::mem::discriminant(&how)));
            if !same {
                rooms[r].stream.push(Ev { seq: 0, sock: id, serial, seat, kind: Kind::CloseNet, p: Vec::new(), d: Do::Close(how) });
            }
        }
        return;
    }
    let how = match at {
        Some((r, serial, seat)) => match enter(&mut rooms[r], Kind::CloseNet, id, serial, seat, Vec::new(), Do::Close(how)) {
            Some(Ev { d: Do::Close(how), .. }) => how,
            // (enter gives back the event it was given: never. Not a panic in the net layer: counted, said, and the
            // socket ended as asked)
            Some(_) => {
                debug_assert!(false, "enter gave back another event");
                odd(&mut rooms[r].stream, "enter gave back another event at a socket's end; the socket dropped");
                Close::Drop
            }
            None => {
                conns[id].as_mut().unwrap().endq = true;
                return;
            }
        },
        None => how,
    };
    run_close(&cap, how, id, conns, free, rooms, poll);
}
fn run_close(cap: &Cap, how: Close, id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    match how {
        Close::Finish => finish_c(&cap, id, conns, free, rooms, poll),
        Close::Drop => drop_conn_c(&cap, id, conns, free, rooms, poll),
        Close::Cut => cut_off_c(&cap, id, conns, free, rooms, poll),
        #[cfg(test)]
        Close::Kick(_) if PLANT.with(|p| p.get()) == 2 => kick_c(&cap, id, "", conns, free, rooms, poll),
        Close::Kick(msg) => kick_c(&cap, id, &msg, conns, free, rooms, poll),
        Close::KickSeated(msg) => kick_seated_c(&cap, id, &msg, conns, free, rooms, poll),
    }
}

/// a World call or answer naming room `slot` (World, process-wide and answer rows). Held in a tick room (busy): applied
/// when consumed, its answer Out::None (World's request naming a busy room is held whole, handle(): Move and Host
/// never come here held)
pub(super) fn call(slot: &mut Slot, ri: usize, c: Call) -> Out {
    call_kick(slot, ri, c, "")
}
/// call, an evict's sockets told `msg` when it is applied held
pub(super) fn call_kick(slot: &mut Slot, ri: usize, c: Call, msg: &str) -> Out {
    let cap = Cap(());
    let kind = match c {
        Call::Update(_) | Call::Record(..) | Call::WorldAns(..) | Call::Pool(_) | Call::Map(..) | Call::Golden(..) => Kind::Answer,
        _ => Kind::World,
    };
    debug_assert!(!busy(slot) || !matches!(c, Call::Move { .. } | Call::Host { .. }), "a Move or Host call held: its request should have been");
    let Some(Ev { d: Do::Call(c), .. }) = enter(slot, kind, usize::MAX, 0, 0, msg.as_bytes().to_vec(), Do::Call(Box::new(c))) else { return Out::None };
    apply_call(&cap, slot, ri, *c)
}
fn apply_call(cap: &Cap, slot: &mut Slot, ri: usize, c: Call) -> Out {
    let c = match c {
        Call::Evict { user, block } => return Out::Kicks(evict_c(&cap, user, ri, block, slot)),
        Call::Handoff { on } => {
            let st = slot.st.w(&cap);
            return if on {
                st.handing = Some(Instant::now());
                Out::None
            } else {
                Out::Was(st.handing.take().is_some())
            };
        }
        Call::Move { to, n } => {
            let own = slot.name.clone();
            return Out::Moved(slot.room.w(&cap).move_to(&own, &to, n));
        }
        c => c,
    };
    let room = slot.room.w(&cap);
    match c {
        Call::Evict { .. } | Call::Move { .. } | Call::Handoff { .. } => unreachable!(),
        Call::Host { what, b } => return Out::Host(room.host_call(&what, &b)),
        Call::Plus { user, on } => {
            #[cfg(test)]
            let on = on ^ (PLANT.with(|p| p.get()) == 2);
            for p in room.players.iter_mut().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                p.ext.plus = on;
            }
        }
        Call::Mute { user, until } => {
            let mut had = false;
            for p in room.players.iter_mut().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                p.ext.muted_until = until;
                had = true;
            }
            // (voice-blocks: everyone's voice list at once, the muted player listen only: voice.rs)
            if had {
                crate::panics::at_room(ri);
                room.voice_sync();
            }
        }
        Call::Hide { user, on, at } => {
            for p in room.players.iter_mut().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                if let Some(at) = at {
                    if at < p.ext.hide_at {
                        continue;
                    }
                    p.ext.hide_at = at;
                }
                p.ext.hide_online = on;
            }
        }
        Call::VoiceBlock { user, other, on } => {
            room.voice_block(user, other, on);
        }
        Call::Update(v) => room.set_update(&v),
        Call::Record(n, v) => room.record_answer(n, &v),
        Call::WorldAns(n, v) => room.world_answer(n, v.as_ref()),
        Call::Pool(v) => room.party.pool_answer(v.as_ref()),
        Call::Map(n, def) => room.custom_map_answer(n, def),
        Call::Golden(id, joined, life, cr) => room.golden_answer(id, joined, life, cr),
        Call::GuestChat(m) => room.guard.mode = m,
        Call::TakeMaps(sv) => room.next.take_maps(&sv),
        Call::ApplySaved(sv) => room.next.apply_saved(&sv, false),
    }
    Out::None
}

/// a room's close (RoomClose row): the events before it consumed first (at 60: none wait), then the carry and the
/// sockets' closes. `with`: the close frame's code and reason (None: close_room's own pick)
pub(super) fn close_room(slot: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, msg: Option<&str>, with: Option<&[u8]>) -> Vec<usize> {
    let cap = Cap(());
    // (step 2: a tick room's close waits for the events before it; the loop's sweeps call again each turn: once)
    if busy(slot) && slot.stream.closing_q {
        return vec![];
    }
    let Some(Ev { d: Do::RoomClose(b), .. }) = enter(slot, Kind::RoomClose, usize::MAX, 0, 0, Vec::new(), Do::RoomClose(Box::new((msg.map(str::to_string), with.map(<[u8]>::to_vec))))) else {
        slot.stream.closing_q = true;
        return vec![];
    };
    match *b {
        (msg, None) => close_room_c(&cap, slot, conns, by_name, msg.as_deref()),
        (msg, Some(close)) => close_room_with_c(&cap, slot, conns, by_name, msg.as_deref(), &close),
    }
}

/// a crash (class N, immediate by need): the stream emptied at once, counted, then the room closed
pub(super) fn crash_close(slot: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, free: &mut Vec<usize>, poll: &Poll) -> Vec<usize> {
    let cap = Cap(());
    // (a socket's end that waited came before the crash: it ends as it would have, out of the room first (the room is
    // not asked anything: crashed() lets every socket go of it), not closed bare. Before, a held finish left the
    // socket closing and still in the room, where 60 had finished it (fuzz seed 117))
    let mut ends = vec![];
    slot.st.w(&cap).slow_close = false;
    // (step 2: what waited is not applied. A socket's end: closed now (its slot freed by the loop's finish); a held
    // join or World request: 503, as World and the page try again)
    let mut out = vec![];
    let mut kicks: Vec<(usize, usize, String)> = vec![];
    for ev in slot.stream.q.drain(..) {
        slot.stream.dropped += 1;
        // (a held evict came before the crash: at 60 its sockets were told and closed, their seats gone, so the crash's
        // close did not reach them (fuzz seed 432, class S: the page lost "You were removed"). Its sockets are found
        // here, reading the room only; each is kicked in its turn among the ends)
        if let Do::Call(c) = &ev.d {
            if let Call::Evict { user, .. } = **c {
                let msg = String::from_utf8_lossy(&ev.p).into_owned();
                let pids: Vec<u8> = slot.room.players.iter().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)).map(|p| p.id).collect();
                for s in slot.seats.w(&cap).iter_mut().filter(|s| pids.contains(&s.pid)) {
                    if let Some(cid) = s.conn.take() {
                        if let Some(c) = conns.get_mut(cid).and_then(|c| c.as_mut()) {
                            c.room = None;
                        }
                        kicks.push((ends.len(), cid, msg.clone()));
                    }
                }
            }
            continue;
        }
        let Some(c) = conns.get_mut(ev.sock).and_then(|c| c.as_mut()).filter(|c| c.serial == ev.serial) else { continue };
        match ev.d {
            Do::Close(how) => {
                c.endq = false;
                c.room = None;
                // (at 60 the end ran before the crash: every end but a plain kick let the seat go of the socket
                // (detach), so the crash's close did not reach it. Fuzz seed 359 (class R): a held finish then a crash
                // sent the page the crash's close and left the socket closing, where 60 had it lingering)
                if !matches!(how, Close::Kick(_)) {
                    for s in slot.seats.w(&cap).iter_mut().filter(|s| s.conn == Some(ev.sock)) {
                        s.conn = None;
                    }
                }
                ends.push((ev.sock, how));
            }
            Do::Join | Do::Replay => {
                c.twait = None;
                c.held = false;
                c.rbuf.clear();
                c.out.extend_from_slice(b"HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
                c.closing = true;
                out.push(ev.sock);
            }
            _ => {}
        }
    }
    slot.stream.closing_q = false;
    // (the ends first, as at 60 they came before the crash; each socket is out of the room already (room None), so its
    // end asks the crashed room nothing. A kick's message then goes before the crash's close, as at 60)
    let mut kicks = kicks.into_iter().peekable();
    for (k, (id, how)) in ends.into_iter().enumerate() {
        while let Some((_, cid, msg)) = kicks.next_if(|x| x.0 <= k) {
            kick_c(&cap, cid, &msg, conns, free, std::slice::from_mut(slot), poll);
        }
        run_close(&cap, how, id, conns, free, std::slice::from_mut(slot), poll);
    }
    for (_, cid, msg) in kicks {
        kick_c(&cap, cid, &msg, conns, free, std::slice::from_mut(slot), poll);
    }
    out.extend(close_room_with_c(&cap, slot, conns, by_name, None, &super::crash_close()));
    out
}

/// a join of any kind (Join row). The room it names may not exist yet (a join makes it), so the join is not held on a
/// room's stream: it is consumed where it arrives, at 60 the same turn and order as before; step 2 gives joins a
/// head of their own before they reach a room
#[allow(clippy::too_many_arguments)]
pub(super) fn join(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>, head: &str, path: &str, t: &str, ticket: Value, gs: Option<Option<crate::room::groups::GroupSeat>>) -> bool {
    let cap = Cap(());
    if conns.get(id).and_then(|c| c.as_ref()).map_or(true, |c| c.room.is_some() || c.closing || c.endq || c.twait.is_some() || c.linger.is_some()) {
        REFUSED.with(|j| j.set(j.get() + 1));
        return false;
    }
    // (step 2: a join for a tick room that is busy waits in its stream, made when consumed, apply_ctx)
    let named = ticket["room"].as_str().unwrap_or("local");
    if let Some(&ri) = by_name.get(named) {
        if !rooms[ri].closed && rooms[ri].room.sim.sub_n > 1 && busy(&rooms[ri]) {
            if let Some(c) = conns.get_mut(id).and_then(|c| c.as_mut()) {
                c.twait = Some((GroupWait { n: 0, head: head.to_string(), path: path.to_string(), t: t.to_string(), ticket }, gs));
                let serial = c.serial;
                rooms[ri].stream.push(Ev { seq: 0, sock: id, serial, seat: 0, kind: Kind::Join, p: Vec::new(), d: Do::Join });
                // (frames that came with the handshake are the join's own: read right after it)
                hold_read(&mut rooms[ri], conns, id);
            }
            return false;
        }
    }
    JOINS.with(|j| j.set(j.get() + 1));
    join_ws_c(&cap, id, conns, free, rooms, by_name, setup, js, init, poll, world, head, path, t, ticket, gs)
}
thread_local! {
    /// joins consumed (the Join row's count: joins have no room stream in step 1)
    pub(super) static JOINS: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    /// joins refused before any stream: on a socket in a room, closing, or with its end or a join waiting
    pub(super) static REFUSED: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

use crate::tickdrive::Tick;

// ---- the room's own step and the process's once-a-second pass (class N rows "held seat expiry, countdowns",
// "bot brain answers", "two-seats passes"): consume point (c), the tick boundary. Named entries, never a closure ----

pub(super) fn steps_due(t: &Tick, slot: &mut Slot) -> u32 {
    debug_assert_eq!(slot.stream.waiting(), 0);
    slot.room.w(&tick_cap(t)).steps_due()
}
pub(super) fn step_sim(t: &Tick, slot: &mut Slot) {
    debug_assert_eq!(slot.stream.waiting(), 0);
    super::step_sim(&tick_cap(t), slot)
}
pub(super) fn step_out(t: &Tick, slot: &mut Slot, conns: &mut [Option<Conn>], coded: &mut Vec<u8>, scratch: &mut wire::Scratch, fr: &mut Vec<u8>) {
    super::step_out(&tick_cap(t), slot, conns, coded, scratch, fr)
}
pub(super) fn close_empty(t: &Tick, slot: &mut Slot, by_name: &mut HashMap<String, usize>, world: Option<&crate::worldcalls::World>) {
    super::close_empty(&tick_cap(t), slot, by_name, world)
}
/// (the report pass reads and clears the flag the room's step set)
pub(super) fn people_gone(t: &Tick, slot: &mut Slot) -> bool {
    std::mem::take(&mut slot.room.w(&tick_cap(t)).people_gone)
}
pub(super) fn ranked_alone(t: &Tick, rooms: &mut [Slot]) -> Vec<usize> {
    super::ranked_alone(&tick_cap(t), rooms)
}
pub(super) fn mark_in_game(t: &Tick, rooms: &mut [Slot]) {
    super::mark_in_game(&tick_cap(t), rooms)
}

#[cfg(test)]
thread_local! {
    /// (stream_fuzz.rs's planted difference, TT_FUZZ_PLANT=1: every seventh event, when an input, is dropped)
    pub(super) static PLANT: std::cell::Cell<u8> = const { std::cell::Cell::new(0) };
}

/// (step 2) a broken internal rule met in a release build: counted (dropped, LATE) and said, never a panic, as a panic
/// in the net layer takes every room on the process down
fn odd(st: &mut Stream, what: &str) {
    st.dropped += 1;
    LATE.with(|l| l.set(l.get() + 1));
    warn_line!("stream: {what}");
}

/// (step 2) a held join, World request or room close at the head, with the loop's context (net.rs drain)
#[allow(clippy::too_many_arguments)]
pub(super) fn apply_ctx(ev: Ev, r: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    let cap = Cap(());
    match ev.d {
        Do::RoomClose(b) => {
            rooms[r].stream.closing_q = false;
            if rooms[r].closed {
                return;
            }
            let out = match *b {
                (msg, None) => close_room_c(&cap, &mut rooms[r], conns, by_name, msg.as_deref()),
                (msg, Some(close)) => close_room_with_c(&cap, &mut rooms[r], conns, by_name, msg.as_deref(), &close),
            };
            for cid in out {
                flush(conns, cid, poll);
                if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                    finish_c(&cap, cid, conns, free, rooms, poll);
                }
            }
        }
        Do::Join | Do::Replay => {
            let id = ev.sock;
            let Some(c) = conns.get_mut(id).and_then(|c| c.as_mut()).filter(|c| c.serial == ev.serial && !c.closing) else {
                rooms[r].stream.dropped += 1;
                return;
            };
            if matches!(ev.d, Do::Replay) {
                c.held = false;
                rooms[r].stream.replay = true;
                super::handle(id, conns, free, rooms, by_name, setup, js, init, poll, world);
                rooms[r].stream.replay = false;
                return;
            }
            let Some((g, gs)) = c.twait.take() else { return };
            JOINS.with(|j| j.set(j.get() + 1));
            rooms[r].stream.replay = true;
            let go = join_ws_c(&cap, id, conns, free, rooms, by_name, setup, js, init, poll, world, &g.head, &g.path, &g.t, g.ticket, gs);
            rooms[r].stream.replay = false;
            if go {
                // (its bytes that came while it waited are Read events behind it, each in its turn; what is in its
                // rbuf now came with nothing between)
                read_now(id, ev.serial, r, conns, free, rooms, by_name, setup, js, init, poll, world);
            }
        }
        Do::Read => {
            let id = ev.sock;
            let Some(c) = conns.get_mut(id).and_then(|c| c.as_mut()).filter(|c| c.serial == ev.serial && !c.closing && c.twait.is_none()) else {
                rooms[r].stream.dropped += 1;
                return;
            };
            // (a frame cut by the read before is in rbuf: these bytes go after it)
            c.rbuf.extend_from_slice(&ev.p);
            read_now(id, ev.serial, r, conns, free, rooms, by_name, setup, js, init, poll, world);
        }
        // (consume returns only those three: never. Not a panic in the net layer: counted as dropped, said)
        _ => {
            debug_assert!(false, "only held joins, World requests and room closes need the loop");
            odd(&mut rooms[r].stream, "apply_ctx was given an event that needs no loop context; dropped");
        }
    }
}

/// (step 2) World's request naming a busy tick room: held whole (its bytes are back in the socket's rbuf, Conn.held)
pub(super) fn hold_request(slot: &mut Slot, id: usize, serial: u64) {
    slot.stream.push(Ev { seq: 0, sock: id, serial, seat: 0, kind: Kind::World, p: Vec::new(), d: Do::Replay });
}

pub(super) fn hold_read_any(rooms: &mut [Slot], conns: &mut [Option<Conn>], id: usize) -> bool {
    let Some(c) = conns.get(id).and_then(|c| c.as_ref()).filter(|c| !c.closing && !c.endq) else { return false };
    if READING.with(|x| x.get()) == id {
        return false;
    }
    let (serial, wait) = (c.serial, c.twait.is_some() && c.room.is_none());
    let has = |s: &Slot| !s.closed && s.stream.q.iter().any(|e| e.sock == id && e.serial == serial && (matches!(e.d, Do::Read) || wait && matches!(e.d, Do::Join)));
    // (a socket in a room looks only there, its queue empty at 60; one waiting to join, rare, looks in each)
    let at = match c.room {
        Some(rr) if !wait => Some(rr.i).filter(|&r| rooms.get(r).map_or(false, |s| has(s))),
        _ if wait => rooms.iter().position(has),
        _ => None,
    };
    if let Some(r) = at {
        hold_read(&mut rooms[r], conns, id);
    }
    wait || at.is_some()
}
thread_local! {
    /// the socket whose held bytes are being read (read_now): not held again
    static READING: std::cell::Cell<usize> = const { std::cell::Cell::new(usize::MAX) };
}
/// a joined socket's bytes read in their event's turn: applied at once, ahead of what came after them; its end
/// waiting behind them is put back after
#[allow(clippy::too_many_arguments)]
fn read_now(id: usize, serial: u64, r: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, by_name: &mut HashMap<String, usize>, setup: Option<&Setup>, js: &Value, init: &mut Value, poll: &Poll, world: Option<&crate::worldcalls::World>) {
    let ends = rooms[r].stream.q.iter().any(|e| e.sock == id && e.serial == serial && matches!(e.d, Do::Close(_)));
    if let Some(c) = conns[id].as_mut() {
        c.endq = false;
    }
    let was = READING.with(|x| x.replace(id));
    // (handle appends each frame and drains: what came after this event is taken out meanwhile, so the frames are
    // consumed now, ahead of it, then put back behind them with new seqs, one run ending at next: invariant 2)
    let rest = std::mem::take(&mut rooms[r].stream.q);
    rooms[r].stream.replay = true;
    super::handle(id, conns, free, rooms, by_name, setup, js, init, poll, world);
    rooms[r].stream.replay = false;
    for e in rest {
        let Ev { sock, serial, seat, kind, p, d, .. } = e;
        rooms[r].stream.push(Ev { seq: 0, sock, serial, seat, kind, p, d });
    }
    READING.with(|x| x.set(was));
    if let Some(c) = conns[id].as_mut().filter(|c| c.serial == serial && ends) {
        c.endq = true;
    }
}
fn hold_read(slot: &mut Slot, conns: &mut [Option<Conn>], id: usize) {
    let Some(c) = conns.get_mut(id).and_then(|c| c.as_mut()).filter(|c| !c.rbuf.is_empty() && !c.closing && !c.endq) else { return };
    let p = std::mem::take(&mut c.rbuf);
    slot.stream.push(Ev { seq: 0, sock: id, serial: c.serial, seat: 0, kind: Kind::Join, p, d: Do::Read });
}

/// (step 2) a tick room's next sub-step (consume point b: mid-tick, the head is never an input here, since every
/// append is consumed at once by the head rule)
pub(super) fn sub_step(t: &Tick, slot: &mut Slot, conns: &mut [Option<Conn>], coded: &mut Vec<u8>, scratch: &mut wire::Scratch, fr: &mut Vec<u8>, poll: &Poll) {
    debug_assert!(slot.stream.front_kind().map_or(true, |k| class(k) != Class::I), "an input waited past a consume point");
    super::sub_step(&tick_cap(t), slot, conns, coded, scratch, fr, poll)
}
pub(super) fn sub_out(t: &Tick, slot: &mut Slot, conns: &mut [Option<Conn>], k: u32) -> Vec<usize> {
    super::sub_out(&tick_cap(t), slot, conns, k)
}

/// (tests only, TT_FUZZ_PLANT=3: the head rule broken, a non-input event consumed mid-tick; =4 the same, uncounted in
/// mid_b, so only the fuzz's state comparison can catch it)
#[inline(always)]
fn bypass() -> bool {
    #[cfg(test)]
    return matches!(PLANT.with(|p| p.get()), 3 | 4);
    #[cfg(not(test))]
    false
}

#[inline(always)]
fn silent_plant() -> bool {
    #[cfg(test)]
    return PLANT.with(|p| p.get()) == 4;
    #[cfg(not(test))]
    false
}

/// what the net layer does after a consume
pub(super) enum After {
    Go,
    /// a move's socket took its seat (`sw`), nothing behind it in the stream: its rbuf is read again from the top
    Again(usize),
    /// (step 2) the head is a held join, World request or room close: its handler needs the loop's context (net.rs
    /// drain gives it to apply_ctx), then consume goes on
    Ctx(Ev),
}

/// the room's consumer: every event present, in order (rate 60: the room is always at a boundary). The only code that
/// applies a page's frame to a room or its seats
pub(super) fn consume(r: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll, ka_out: &mut Vec<(usize, Vec<u8>, u8)>) -> After {
    let a = consume_in(r, conns, free, rooms, poll, ka_out);
    rooms[r].stream.replay = false;
    a
}
fn consume_in(r: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll, ka_out: &mut Vec<(usize, Vec<u8>, u8)>) -> After {
    let cap = Cap(());
    // (the one rule, at every point: at a boundary (always at rate 60) every event present, in order; mid-tick (a tick
    // room between its sub-steps) only inputs at the head, stopping at the first other event: invariant 3)
    let mut behind = false;
    loop {
        // (a closed room is at its boundary for good: what reaches its stream goes at once, as busy())
        let mid = !rooms[r].closed && !rooms[r].stream.crash && crate::tickrate::mid_tick(&rooms[r].room);
        match rooms[r].stream.front_kind() {
            None => break,
            Some(k) if mid && class(k) != Class::I && !bypass() => break,
            Some(k) if mid && class(k) != Class::I => {
                rooms[r].stream.mid_b += !silent_plant() as u64;
                behind = true;
            }
            Some(Kind::Bin) => {
                rooms[r].stream.inputs += 1;
                rooms[r].stream.held_late += behind as u64;
            }
            Some(_) => behind = true,
        }
        // (what the event causes as it is applied (a kick, a call, a join's take-over) is its own effect: applied at
        // once, in order, never appended behind events that came after it; consume() ends it)
        rooms[r].stream.replay = false;
        let Ev { seq, sock, serial, seat, kind, p, d } = rooms[r].stream.pop().unwrap();
        rooms[r].stream.replay = true;
        let ev = Ev { seq, sock, serial, seat, kind, p, d: Do::Frame };
        let id = ev.sock;
        match d {
            Do::Frame => {}
            Do::Close(how) => {
                // (a socket's end: its earlier events were consumed before it, its later ones are dropped; a later end of
                // its own still waiting keeps endq)
                let more = rooms[r].stream.q.iter().any(|e| e.sock == id && e.serial == ev.serial && matches!(e.d, Do::Close(_)));
                match conns.get_mut(id).and_then(|c| c.as_mut()).filter(|c| c.serial == ev.serial) {
                    Some(c) => c.endq = more,
                    None => {
                        rooms[r].stream.dropped += 1;
                        continue;
                    }
                }
                // (what the room said to the socket before its end goes first, as at 60, where the loop flushed it in
                // the turn it was said: a held drop lost a pong the same drain made. Only held ends come here)
                if conns[id].as_ref().map_or(false, |c| !c.out.is_empty()) {
                    flush(conns, id, poll);
                }
                run_close(&cap, how, id, conns, free, rooms, poll);
                continue;
            }
            Do::Call(c) => {
                let msg = String::from_utf8(ev.p).unwrap_or_default();
                if let Out::Kicks(k) = apply_call(&cap, &mut rooms[r], r, *c) {
                    for cid in k {
                        kick_c(&cap, cid, &msg, conns, free, rooms, poll);
                    }
                }
                continue;
            }
            d => return After::Ctx(Ev { d, ..ev }),
        }
        // (invariant 8: a socket closed by an event before this one reads nothing more, as its rbuf was cleared)
        let Some(c) = conns[id].as_mut().filter(|c| c.serial == ev.serial && !c.closing) else {
            rooms[r].stream.dropped += 1;
            continue;
        };
        #[cfg(test)]
        if ev.kind == Kind::Bin && ev.seq % 7 == 3 && PLANT.with(|p| p.get()) == 1 {
            continue;
        }
        let slot = &mut rooms[r];
        let (op, p) = match ev.kind {
            Kind::Flood => {
                crate::totals::add(&crate::totals::T.kick_flood, 1);
                send(c, 1, br#"{"t":"error","msg":"Too many messages. Disconnected."}"#);
                frame(&mut c.out, 8, &[]);
                c.closing = true;
                c.rbuf.clear();
                continue;
            }
            Kind::Bin | Kind::Aim => (2, ev.p),
            Kind::Text => (1, ev.p),
            Kind::ClosePage => (8, ev.p),
            k => unreachable!("{k:?} is not appended on this tree"),
        };
        if let Some((_, back)) = c.mv_wait {
            if op == 8 {
                c.closing = true;
                frame(&mut c.out, 8, &[]);
                continue;
            }
            if op != 1 || !serde_json::from_slice::<Value>(&p).map_or(false, |m| m["t"] == "sw") {
                continue;
            }
            let pid = ev.seat as u8;
            let Some(k) = slot.seats.iter().position(|s| s.pid == pid && s.moving == Some(id)) else {
                c.mv_wait = None;
                c.room = None;
                c.closing = true;
                frame(&mut c.out, 8, &[]);
                continue;
            };
            c.mv_wait = None;
            let s = &mut slot.seats.w(&cap)[k];
            if back {
                s.moved_span = s.last_heard;
            } else {
                s.moved_floor = s.last_heard;
            }
            s.moving = None;
            let old = s.conn.replace(id);
            if let Some(i) = slot.room.index_of(pid) {
                slot.room.w(&cap).take_over_moved(i);
            }
            slot.st.w(&cap).sent.players_dirty = true;
            send(c, 1, br#"{"t":"swd"}"#);
            flush(conns, id, poll);
            if let Some(old) = old {
                kick_c(&cap, old, "", conns, free, rooms, poll);
            }
            // (step 2: the frames behind the `sw` already in the stream are consumed next, now the seat's; at 60 none
            // are, and the rest of rbuf is read again)
            if rooms[r].stream.waiting() == 0 {
                return After::Again(id);
            }
            continue;
        }
        match op {
            // (inputs, bundles and acks; the wire hello, ping and the room's messages: session.rs)
            2 => {
                let Some(seat) = slot.seats.w(&cap).iter_mut().find(|s| s.pid as usize == ev.seat) else { continue };
                // (a teammates' aim message: kept beside the room's state, never an input: teamaim.rs)
                if ev.kind == Kind::Aim {
                    slot.room.w(&cap).team_aim_in(ev.seat as u8, &p);
                    continue;
                }
                crate::session::on_binary(&p, seat, &mut c.view, slot.room.tick);
                // (keys ahead: this input's key changes, with the tick each first plays on, to the other pages that
                // asked, once this socket's frames are read: keysahead.rs)
                for m in crate::keysahead::on_heard(slot.room.w(&cap), seat) {
                    ka_out.push((r, m, seat.pid));
                }
            }
            1 => {
                let Ok(m) = serde_json::from_slice::<Value>(&p) else { continue };
                // (adapt-02: the page asks for a move key on its live socket; a player's WebSocket only, at most
                // MOVE_KEYS_A_SOCKET given a socket; `mv:0` when none is given)
                if m["t"] == "wtmk" {
                    let playing = slot.room.index_of(ev.seat as u8).map_or(false, |i| slot.room.players[i].team != 0);
                    let to_ws = c.net.wt;
                    let (game, rated, left, overtime) = slot.room.move_ctx();
                    let now = now_ms();
                    let pid = ev.seat as u8;
                    let lim = slot.seats.iter().position(|s| s.pid == pid && s.conn == Some(id));
                    let may = lim.map(|k| slot.seats[k].mv_limit.may(game, now, rated, left, overtime));
                    let a = match (c.mv_raw.as_deref(), c.room, may) {
                        (Some(raw), Some(rr), Some(Ok(()))) if playing && crate::wt::listening() && c.mv_asked < crate::ticket::MOVE_KEYS_A_SOCKET => {
                            // (only a key given counts against the socket: an ask the second's share refused may come again)
                            // (adapt-03: the key's second secret first, in a message of its own; the key is held to this socket's Origin)
                            let (s, a) = crate::ticket::move_key_msgs(raw, (id, c.born), crate::ticket::MoveFor { room: (rr.i, rr.gen), seat: ev.seat }, c.origin.as_deref(), to_ws);
                            c.mv_asked += s.is_some() as u8;
                            if let Some(s) = s {
                                slot.seats.w(&cap)[lim.unwrap()].mv_limit.gave(game, now);
                                send(c, 1, s.as_bytes());
                            }
                            a
                        }
                        (_, _, Some(Err(no))) => {
                            let wait = if no == crate::ticket::MoveNo::Wait { (crate::ticket::move_gap_ms() - (now - slot.seats[lim.unwrap()].mv_limit.last)).max(0.0) as u64 } else { 0 };
                            format!("{{\"t\":\"wtk\",\"mv\":0,\"why\":\"{}\",\"in\":{wait}}}", no.word())
                        }
                        _ => "{\"t\":\"wtk\",\"mv\":0}".to_string(),
                    };
                    send(c, 1, a.as_bytes());
                    continue;
                }
                // (no offer of WebTransport to a socket that was given no handover key)
                let no_wt = c.no_wt;
                let cx = crate::session::TextCtx { name: &slot.name, clock: &now_ms, wt: &|| if no_wt { None } else { crate::wt::offer_json() } };
                let st = slot.st.w(&cap);
                if let Some(a) = crate::session::on_text(&m, ev.seat as u8, &mut c.view, slot.room.w(&cap), &mut st.ping, &mut st.wire_keys, &cx) {
                    send(c, 1, a.as_bytes());
                }
            }
            8 => {
                c.closing = true;
                frame(&mut c.out, 8, &[]);
            }
            _ => {}
        }
    }
    After::Go
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_event_kind_has_a_row() {
        for k in KINDS {
            assert!(ROWS.iter().any(|r| r.1 == Some(*k)), "{k:?} has no row in stream::ROWS");
            // (and KINDS is whole: class's match is exhaustive, so a new kind fails to compile there, and here unless listed)
            let _ = class(*k);
        }
        for r in ROWS {
            assert_eq!(r.1.is_none(), r.2 == Routed::Never, "{}: class N rows carry no kind", r.0);
        }
    }

    /// invariant 1 is the compiler's (Cap, Held): no room or seat is changed outside this file's entries. Its proof is
    /// tools/stream-plants.sh (three planted calls that must not compile); nothing here scans source text
    /// cost (acceptance 3): 10^6 events appended and consumed, the ring grown once; ns an event and allocations after
    /// the first growth, printed (release: cargo test --release stream_cost -- --nocapture)
    #[test]
    fn stream_cost() {
        let mut s = Stream::default();
        let n: u64 = if cfg!(debug_assertions) { 100_000 } else { 1_000_000 };
        // (the ring's first growth, then a payload made outside the timed part: the net layer already owns it)
        s.push(Ev { seq: 0, sock: 0, serial: 0, seat: 0, kind: Kind::Bin, p: Vec::new(), d: Do::Frame });
        s.pop();
        #[cfg(feature = "heap-count")]
        let a0 = crate::heapcount::allocs();
        let t = std::time::Instant::now();
        let mut sum = 0u64;
        for i in 0..n {
            s.push(Ev { seq: 0, sock: (i & 7) as usize, serial: i, seat: 1, kind: if i & 3 == 0 { Kind::Text } else { Kind::Bin }, p: Vec::new(), d: Do::Frame });
            let ev = s.pop().unwrap();
            sum = sum.wrapping_add(ev.seq ^ ev.serial);
        }
        let ns = t.elapsed().as_nanos() as f64 / n as f64;
        // (allocations counted with the heap-count feature's allocator: cargo test --release --features heap-count)
        #[cfg(feature = "heap-count")]
        let allocs = (crate::heapcount::allocs() - a0).to_string();
        #[cfg(not(feature = "heap-count"))]
        let allocs = "unknown (no heap-count)".to_string();
        std::hint::black_box(sum);
        println!("stream_cost: {n} events, {ns:.1} ns an event, {allocs} allocations");
        #[cfg(feature = "heap-count")]
        assert_eq!(allocs, "0", "the stream allocated on its hot path");
        assert_eq!(s.done, n + 1);
        if !cfg!(debug_assertions) {
            assert!(ns <= 100.0, "{ns} ns an event, over the 100 ns budget");
        }
    }
}
