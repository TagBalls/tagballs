use super::*;
use std::net::{TcpListener as StdListener, TcpStream as StdStream};
const U: i64 = 6161;

fn cap() -> stream::Cap {
    stream::test_cap()
}
fn conn(sock: TcpStream) -> Conn {
    Conn { sock, rbuf: vec![], out: vec![], ws: true, closing: false, room: None, seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer: "127.0.0.1".into(), gip: String::new(), admitted: false, born: Instant::now(), budget: None, rd: crate::guard::ReadBudget::new(now_ms()), late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial: next_serial(), pre: false, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, #[cfg(feature = "game-tls")] tls: None, #[cfg(feature = "game-tls")] tlsm: Default::default(), #[cfg(feature = "game-tls")] enc: 0, #[cfg(feature = "game-tls")] played: 0 }
}
fn slot() -> Slot {
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = serde_json::json!([]);
    let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
    let pid = room.join_seat("Ann", None, Some(1), Some(format!("u:{U}")), false, Some(U), None, false).unwrap();
    let i = room.index_of(pid).unwrap();
    room.players[i].ext.user_id = Some(U);
    room.players[i].ext.key = Some(format!("k{U}"));
    Slot { gen: 0, name: "flat-ctf".into(), room: stream::Held::new(room, &cap()), seats: stream::Held::new(vec![], &cap()), ops: Ops::new(), last_late: None, pace: Default::default(), net: Default::default(), stream: Default::default(), st: stream::Held::new(SlotSt { brain_local: None, brain_notes: vec![], owned: true, empty_since: None, closed: false, sent: Default::default(), wire_keys: 0, closing_since: None, swap_wait: false, week_at: None, budget: Default::default(), slow_close: false, map_seen: String::new(), edits_seen: None, ping: Default::default(), handing: None, hold: None, keep: None }, &cap()) }
}
fn masked(op: u8, p: &[u8]) -> Vec<u8> {
    let mut b = vec![0x80 | op, 0x80 | p.len() as u8, 0, 0, 0, 0];
    b.extend_from_slice(p);
    b
}
/// a room at rate n*60, mid-tick when n > 1 (its first sub-step done)
fn room_at(n: u32) -> Vec<Slot> {
    let mut rooms = vec![slot()];
    let r = rooms[0].room.w(&cap());
    if n > 1 {
        crate::tickrate::set_world(r, crate::tickrate::Ask { n, full: false, snaps_sub: false });
        for _ in 0..3000 {
            r.step();
            if crate::tickrate::owed(r).is_some() {
                break;
            }
        }
        assert!(crate::tickrate::owed(r).is_some(), "setup: mid-tick");
    } else {
        for _ in 0..30 {
            r.step();
        }
    }
    rooms
}
fn sockets(k: usize, poll: &Poll, keep: &mut Vec<StdStream>) -> Vec<TcpStream> {
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    (0..k)
        .map(|t| {
            keep.push(StdStream::connect(l.local_addr().unwrap()).unwrap());
            let (s, _) = l.accept().unwrap();
            s.set_nonblocking(true).unwrap();
            let mut s = TcpStream::from_std(s);
            poll.registry().register(&mut s, Token(t), Interest::READABLE).unwrap();
            s
        })
        .collect()
}
fn ann(rooms: &[Slot]) -> (u8, u32) {
    let i0 = rooms[0].room.players.iter().position(|p| p.bot.is_none() && p.ext.user_id == Some(U)).unwrap();
    (rooms[0].room.players[i0].id, rooms[0].room.players[i0].joined)
}
/// the loop's boundary (consume point c): owed sub-steps, then the stream drained with the loop's context
fn boundary(rooms: &mut Vec<Slot>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, by_name: &mut HashMap<String, usize>, poll: &Poll) {
    while crate::tickrate::owed(&rooms[0].room).is_some() {
        rooms[0].room.w(&cap()).step_sub();
    }
    let (js, mut init) = (Value::Null, Value::Null);
    let mut ka = vec![];
    if let Some(x) = drain(0, conns, free, rooms, by_name, None, &js, &mut init, poll, None, &mut ka) {
        handle(x, conns, free, rooms, by_name, None, &js, &mut init, poll, None);
    }
    assert_eq!(rooms[0].stream.waiting(), 0, "invariant 4: a boundary drain ends with nothing waiting");
}
fn names() -> HashMap<String, usize> {
    let mut by_name = HashMap::new();
    by_name.insert("flat-ctf".to_string(), 0usize);
    by_name
}
const RATES: [u32; 4] = [1, 2, 3, 4];

/// R7 P7A: the old-page close (a kick) and the page's own close, mid-tick: the socket's end waits in the stream, its
/// slot is not given away before (invariant 6), and after the boundary no seat names the closed socket
#[test]
fn tick_r7_old_page_kick_frees_the_seat() {
    for n in [2u32, 3, 4] {
        for by_kick in [false, true] {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            let mut seat = Seat::new(pid, joined, Some(0));
            seat.keys = 5;
            *rooms[0].seats.w(&cap()) = vec![seat];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name) = (vec![], names());
            if by_kick {
                kick_seated(0, crate::tickrate::OLD_PAGE, &mut conns, &mut free, &mut rooms, &poll);
            } else {
                conns[0].as_mut().unwrap().closing = true;
                conns[0].as_mut().unwrap().out.clear();
                finish(0, &mut conns, &mut free, &mut rooms, &poll);
            }
            if let Some(c) = conns[0].as_mut() {
                c.eof = true;
            }
            finish(0, &mut conns, &mut free, &mut rooms, &poll);
            assert!(free.is_empty() && conns[0].is_some(), "rate {}: the slot was freed while its end waits", n * 60);
            assert_eq!(rooms[0].stream.waiting(), if by_kick { 2 } else { 1 }, "rate {}: the socket's ends in order", n * 60);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            // (the loop: what the close says flushed, then the socket finished)
            if let Some(c) = conns[0].as_mut() {
                c.out.clear();
                c.eof = true;
            }
            if conns[0].as_ref().map_or(false, |c| c.closing) {
                finish(0, &mut conns, &mut free, &mut rooms, &poll);
                boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            }
            let dangling = rooms[0].seats.iter().find(|s| s.conn == Some(0)).map(|s| (s.pid, s.keys));
            assert_eq!(dangling, None, "rate {} by kick {by_kick}: a seat names the closed socket", n * 60);
        }
    }
}

/// R7 P7B: a move's new socket says `sw` then, in the same read, its inputs: taken over and the inputs queued, as at 60
#[test]
fn tick_r7_sw_then_inputs_in_one_read_keeps_the_inputs() {
    let mut rows = vec![];
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        let mut seat = Seat::new(pid, joined, Some(0));
        seat.moving = Some(1);
        *rooms[0].seats.w(&cap()) = vec![seat];
        let mut conns = vec![];
        for s in sockets(2, &poll, &mut keep) {
            let mut c = conn(s);
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            conns.push(Some(c));
        }
        conns[1].as_mut().unwrap().mv_wait = Some((Instant::now(), false));
        let base = (rooms[0].room.tick + 2) * n;
        let mut rb = masked(1, br#"{"t":"sw","tick":1}"#);
        for k in 0..3u32 {
            let num = base + k * n;
            rb.extend(masked(2, &[0x10, (num & 0xff) as u8, ((num >> 8) & 0xff) as u8, 1 + k as u8]));
        }
        conns[1].as_mut().unwrap().rbuf = rb;
        let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
        handle(1, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        let s = rooms[0].seats.iter().find(|s| s.pid == pid).unwrap();
        rows.push((n * 60, s.conn == Some(1), s.queue.len()));
    }
    let at60 = rows[0];
    assert!(at60.1 && at60.2 > 0, "control: at 60 sw takes over and the inputs are queued: {at60:?}");
    assert!(rows.iter().all(|r| (r.1, r.2) == (at60.1, at60.2)), "inputs after sw in one read: {rows:?}");
}

/// R7 P7B control: the same inputs on a plain seated socket mid-tick are consumed at once (class I at the head)
#[test]
fn tick_r7_inputs_on_a_seated_socket_go_in_mid_tick() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let base = (rooms[0].room.tick + 2) * n;
        for k in 0..3u32 {
            let num = base + k * n;
            c.rbuf.extend(masked(2, &[0x10, (num & 0xff) as u8, ((num >> 8) & 0xff) as u8, 1 + k as u8]));
        }
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
        handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        assert_eq!(rooms[0].seats[0].queue.len(), 3, "rate {}: inputs queue mid-tick", n * 60);
        assert_eq!(rooms[0].stream.waiting(), 0);
    }
}

/// R7 P7C and R6's flood: an honest page's burst within its own budget (30 aims) in a room of 9 sockets is never closed,
/// and a flooding page (300 aims, past its 120 tokens at half a token) closes only itself: the stream refuses nothing (invariant 9)
#[test]
fn tick_r7_honest_burst_and_a_flood_in_a_room_of_nine() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let pid = rooms[0].room.players[0].id;
        let mut conns = vec![];
        for s in sockets(9, &poll, &mut keep) {
            let mut c = conn(s);
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            c.budget = Some(crate::guard::Budget::new(now_ms()));
            conns.push(Some(c));
        }
        conns[0].as_mut().unwrap().rbuf = masked(2, &[crate::room::teamaim::BIN_AIM, 7]).repeat(30);
        conns[1].as_mut().unwrap().rbuf = masked(2, &[crate::room::teamaim::BIN_AIM, 7]).repeat(300);
        conns[2].as_mut().unwrap().rbuf = masked(1, br#"{"t":"ping","c":1}"#);
        let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
        for id in 0..3 {
            handle(id, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        }
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        let closed: Vec<bool> = (0..3).map(|i| conns[i].as_ref().map_or(true, |c| c.closing)).collect();
        assert_eq!(closed, vec![false, true, false], "rate {}: honest burst, flood, honest ping", n * 60);
    }
}

/// R6: the page says bye then closes in one read mid-tick: at the boundary the seat is gone (a bye), or held (no bye),
/// as at 60
#[test]
fn tick_r6_bye_then_close_in_one_tick() {
    for n in RATES {
        for said_bye in [false, true] {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            c.rbuf = if said_bye { [masked(1, br#"{"t":"bye"}"#), masked(8, &[])].concat() } else { masked(8, &[]) };
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
            handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            conns[0].as_mut().unwrap().out.clear();
            finish(0, &mut conns, &mut free, &mut rooms, &poll);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            let i = rooms[0].room.index_of(pid);
            assert_eq!(i.is_some(), !said_bye, "rate {} bye {said_bye}: player kept {:?}", n * 60, i);
            assert!(rooms[0].seats.iter().all(|s| s.conn != Some(0)), "rate {}: a seat names the closed socket", n * 60);
        }
    }
}

/// R5: World's evict (an account joined elsewhere) for a busy tick room is the room's event: at the boundary the player
/// is out and its socket told, in one drain (invariant 4); at 60 at once
#[test]
fn tick_r5_evict_mid_tick_ends_at_the_boundary() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name) = (vec![], names());
        let kicks = evict(&cap(), U, None, None, false, &mut rooms);
        for k in kicks {
            kick(k, JOINED_ELSEWHERE, &mut conns, &mut free, &mut rooms, &poll);
        }
        assert_eq!(rooms[0].room.index_of(pid).is_some(), n > 1, "rate {}: out at once only at 60", n * 60);
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert!(rooms[0].room.index_of(pid).is_none(), "rate {}: evicted at the boundary", n * 60);
        assert!(conns[0].as_ref().map_or(true, |c| c.closing), "rate {}: its socket told and closed", n * 60);
    }
}

/// invariant 3, for every page-borne class-B kind and the entries: mid-tick the room applies none of them (the stream
/// holds it, an input behind it waits too); at the boundary all, in order. At 60 nothing waits
#[test]
fn tick_every_b_kind_waits_mid_tick() {
    let kinds: [(&str, Vec<u8>); 5] = [("text", masked(1, br#"{"t":"ping","c":1}"#)), ("aim", masked(2, &[crate::room::teamaim::BIN_AIM, 7])), ("close", masked(8, &[])), ("team", masked(1, br#"{"t":"team","team":2}"#)), ("chat", masked(1, br#"{"t":"chat","msg":"hi"}"#))];
    for n in RATES {
        for (name, b) in kinds.iter() {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            let num = (rooms[0].room.tick + 2) * n;
            c.rbuf = [b.clone(), masked(2, &[0x10, (num & 0xff) as u8, ((num >> 8) & 0xff) as u8, 1])].concat();
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
            handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
            let waiting = rooms[0].stream.waiting();
            assert_eq!(waiting, if n > 1 { 2 } else { 0 }, "rate {} {name}: the B event and the input behind it wait", n * 60);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            let done = rooms[0].stream.done;
            // (at 60 a close ends the read: the input behind it is never read, as before)
            assert!(done >= if n > 1 || *name != "close" { 2 } else { 1 }, "rate {} {name}: both consumed", n * 60);
        }
        // (the entries: a kick, a World call for every room, a room's close)
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name) = (vec![], names());
        stream::call(&mut rooms[0], 0, stream::Call::Plus { user: U, on: true });
        let plus = |rooms: &[Slot]| rooms[0].room.players.iter().any(|p| p.ext.user_id == Some(U) && p.ext.plus);
        assert_eq!(plus(&rooms), n == 1, "rate {}: plus at once only at 60", n * 60);
        let out = stream::close_room(&mut rooms[0], &mut conns, &mut by_name, Some("bye"), None);
        let out2 = if n > 1 { stream::close_room(&mut rooms[0], &mut conns, &mut by_name, Some("bye"), None) } else { vec![] };
        assert_eq!((rooms[0].closed, out.is_empty() && out2.is_empty()), (n == 1, n > 1 || out.is_empty()), "rate {}: closed at once only at 60", n * 60);
        if n > 1 {
            assert_eq!(rooms[0].stream.waiting(), 2, "rate {}: one RoomClose however often the sweep calls", n * 60);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            assert!(rooms[0].closed, "rate {}: closed at the boundary, after the plus", n * 60);
        }
    }
}

/// the purity rule's base (invariant 13, at the room level): the same consume trace into a fresh room at the same rate
/// gives the same tick state (two rooms, the same frames at the same points)
#[test]
fn tick_same_trace_same_room() {
    for n in [2u32, 3, 4] {
        let mut seen = vec![];
        for _ in 0..2 {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
            for t in 0..20u32 {
                let num = (rooms[0].room.tick + 2) * n;
                let mut rb = masked(2, &[0x10, (num & 0xff) as u8, ((num >> 8) & 0xff) as u8, (t % 5) as u8]);
                if t % 4 == 1 {
                    rb.extend(masked(1, br#"{"t":"ping","c":1}"#));
                }
                conns[0].as_mut().unwrap().rbuf = rb;
                handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
                boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
                let s = &mut rooms[0];
                crate::session::play_inputs(s.room.w(&cap()), &mut s.seats.w(&cap()));
                s.room.w(&cap()).step();
                crate::session::keys_from_room(&s.room, &mut s.seats.w(&cap()));
            }
            seen.push(rooms[0].room.tick_state_text());
        }
        assert_eq!(seen[0], seen[1], "rate {}: one trace, one state", n * 60);
    }
}

/// R4 (net level): the host's pause read mid-tick waits in the stream with the input behind it; the tick under way
/// finishes unpaused (its sub-steps all run) and the room is paused at the boundary, before the next tick. At 60 at once
#[test]
fn tick_r4_pause_mid_tick_waits_for_the_boundary() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        {
            // (Ann an admin: an admin may pause any game, staff.rs pause_msg)
            let r = rooms[0].room.w(&cap());
            let i = r.index_of(pid).unwrap();
            r.players[i].ext.admin = true;
            r.phase = crate::room::PHASE_PLAYING;
        }
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let num = (rooms[0].room.tick + 2) * n;
        c.rbuf = [masked(1, br#"{"t":"pause","on":true}"#), masked(2, &[0x10, (num & 0xff) as u8, ((num >> 8) & 0xff) as u8, 1])].concat();
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
        handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        let paused = |rooms: &[Slot]| rooms[0].room.staff.pause.is_some();
        assert_eq!(paused(&rooms), n == 1, "rate {}: paused at once only at 60", n * 60);
        assert_eq!(rooms[0].stream.waiting(), if n > 1 { 2 } else { 0 }, "rate {}: the pause and the input behind it wait", n * 60);
        if n > 1 {
            // (the tick under way runs its owed sub-steps unpaused: the pause is not in the room yet)
            let owed = n - 1 - crate::tickrate::owed(&rooms[0].room).map_or(n - 1, |k| k - 1);
            assert!(owed >= 1, "rate {}: sub-steps still owed mid-tick", n * 60);
            assert!(rooms[0].room.w(&cap()).step_sub() || n > 2, "rate {}: a sub-step runs", n * 60);
            assert!(!paused(&rooms), "rate {}: not paused between sub-steps", n * 60);
        }
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert!(paused(&rooms), "rate {}: paused at the boundary", n * 60);
        assert!(rooms[0].stream.done >= 2 || n == 1, "rate {}: the pause and the input consumed", n * 60);
    }
}

/// World's /evict on a busy tick room (net.rs world_evict): held, then at the boundary the page is told why before the
/// close, as at 60 (the tick fuzz's seed 1: a held evict closed the page bare, stream::call's empty message)
#[test]
fn tick_world_evict_held_tells_the_page() {
    for n in RATES {
        for (why, said) in [("kick", KICKED_MSG), ("ban", BANNED_MSG), ("", JOINED_ELSEWHERE)] {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name) = (vec![], names());
            let kicks = world_evict(&mut rooms[0], 0, U, why);
            assert_eq!(kicks.is_empty(), n > 1, "rate {} {why:?}: held only in a tick room", n * 60);
            for (k, m) in kicks {
                kick(k, m, &mut conns, &mut free, &mut rooms, &poll);
            }
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            assert!(rooms[0].room.index_of(pid).is_none(), "rate {} {why:?}: evicted", n * 60);
            let mut got = vec![];
            keep[0].set_nonblocking(true).unwrap();
            let mut b = [0u8; 4096];
            while let Ok(k) = std::io::Read::read(&mut keep[0], &mut b) {
                if k == 0 {
                    break;
                }
                got.extend_from_slice(&b[..k]);
            }
            let text = String::from_utf8_lossy(&got);
            assert!(text.contains(said), "rate {} {why:?}: the page is told {said:?}, got {text:?}", n * 60);
        }
    }
}

/// a tick room closed mid-tick (a crash) is never busy after: a socket that still names it closes at once, never held
/// in a stream no boundary drains (the tick fuzz's seed 13: the socket's close waited for ever)
#[test]
fn tick_closed_mid_tick_holds_nothing() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut socks = sockets(2, &poll, &mut keep);
        let mut c1 = conn(socks.pop().unwrap());
        let mut c0 = conn(socks.pop().unwrap());
        c0.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c0.seat = pid as usize;
        // (socket 1: a move's socket, naming the room with no seat of its own)
        c1.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        let mut conns = vec![Some(c0), Some(c1)];
        let (mut free, mut by_name) = (vec![], names());
        assert_eq!(stream::busy(&rooms[0]), n > 1, "rate {}: mid-tick before the crash", n * 60);
        stream::crash_close(&mut rooms[0], &mut conns, &mut by_name, &mut free, &poll);
        assert!(rooms[0].closed, "rate {}: closed", n * 60);
        assert!(!stream::busy(&rooms[0]), "rate {}: a closed room is never busy", n * 60);
        // (a socket the close left naming the room, as the fuzz saw: its own close comes later)
        let gen = rooms[0].gen;
        if let Some(c) = conns[1].as_mut() {
            c.room = Some(RoomRef { i: 0, gen });
            c.closing = false;
            c.endq = false;
        }
        // (and a frame on it first: consumed at once, never left at the head of the closed room's stream)
        if let Some(c) = conns[1].as_mut() {
            c.rbuf = masked(2, &[crate::room::teamaim::BIN_AIM, 7]);
        }
        let (js, mut init) = (Value::Null, Value::Null);
        handle(1, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        assert_eq!(rooms[0].stream.waiting(), 0, "rate {}: a frame on a closed room is not held", n * 60);
        stream::close(stream::Close::Drop, 1, &mut conns, &mut free, &mut rooms, &poll);
        assert_eq!(rooms[0].stream.waiting(), 0, "rate {}: nothing held in a closed room", n * 60);
        assert!(conns[1].as_ref().map_or(true, |c| !c.endq), "rate {}: the socket's end ran, not queued", n * 60);
    }
}

#[test]
fn tick_seat_first_input_mid_tick_is_in_phase() {
    for n in [2u32, 3, 4] {
        for arrive in 1..n {
            let mut rooms = room_at(n);
            let (a, aj) = ann(&rooms);
            let r = &mut rooms[0];
            let rm = r.room.w(&cap());
            let b = rm.join_seat("Bea", None, Some(2), Some("u:6262".into()), false, Some(6262), None, false).unwrap();
            let bj = rm.players[rm.index_of(b).unwrap()].joined;
            let mut seats = vec![crate::session::Seat::new(a, aj, Some(0)), crate::session::Seat::new(b, bj, Some(1))];
            // (to the boundary)
            while crate::tickrate::owed(&r.room).is_some() {
                crate::session::play_inputs(r.room.w(&cap()), &mut seats);
                r.room.w(&cap()).step_sub();
            }
            let t = r.room.tick;
            let nums = |s: &mut crate::session::Seat, tick: u32| {
                for q in (t + 2) * n..(t + 14) * n {
                    crate::session::queue_input(s, crate::ticknum::Num::from_wire(q), q & 15, tick);
                }
            };
            // (seat A: its first input at the boundary, as a seat there from tick 0)
            nums(&mut seats[0], t);
            let mut seen: Vec<(u32, u32, u32)> = vec![];
            for tk in 0..8 {
                for k in 0..n {
                    if tk == 0 && k == arrive {
                        // (seat B: its first input mid-tick, before sub-step `arrive`)
                        nums(&mut seats[1], r.room.tick);
                    }
                    let cur = crate::tickrate::owed(&r.room).unwrap_or(0);
                    assert_eq!(cur, k, "rate {}: the harness's sub-step", n * 60);
                    let was = (seats[0].ack, seats[1].ack);
                    crate::session::play_inputs(r.room.w(&cap()), &mut seats);
                    for (i, w) in [was.0, was.1].into_iter().enumerate() {
                        if seats[i].ack != w {
                            seen.push((i as u32, cur, seats[i].ack.wire()));
                        }
                    }
                    if k == 0 {
                        r.room.w(&cap()).step();
                    } else {
                        r.room.w(&cap()).step_sub();
                    }
                }
            }
            for &(i, cur, num) in &seen {
                assert_eq!(num % n, cur, "rate {} first input at sub-step {arrive}: seat {i} played number {num} at sub-step {cur} (seen {seen:?})", n * 60);
            }
            let first_b = seen.iter().find(|x| x.0 == 1).expect("seat B played");
            assert_eq!(first_b.1, 0, "rate {}: seat B starts at the next tick's boundary", n * 60);
            assert!(seen.iter().filter(|x| x.0 == 1).count() >= 6 * n as usize, "rate {}: seat B plays every sub-step after", n * 60);
        }
    }
}

#[test]
fn tick_reply_then_finish_in_one_tick_goes_out() {
    use std::io::Read;
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        c.rbuf = masked(1, br#"{"t":"ping","c":7}"#);
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
        handle(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None);
        finish(0, &mut conns, &mut free, &mut rooms, &poll);
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        for i in 0..conns.len() {
            if conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
                flush(&mut conns, i, &poll);
            }
        }
        let c = conns[0].as_ref().expect("the socket lingers");
        assert!(!c.closing && c.linger.is_some(), "rate {}: closing {} linger {}", n * 60, c.closing, c.linger.is_some());
        keep[0].set_read_timeout(Some(std::time::Duration::from_millis(200))).unwrap();
        let mut got = vec![0u8; 4096];
        let k = keep[0].read(&mut got).unwrap_or(0);
        assert!(String::from_utf8_lossy(&got[..k]).contains("\"pong\""), "rate {}: the pong reached the page", n * 60);
    }
}

#[test]
fn tick_join_on_a_seated_socket_is_refused() {
    for n in RATES {
        for how in 0..3 {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            if how == 1 {
                c.room = None;
                c.closing = true;
            }
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name, js, mut init) = (vec![], names(), Value::Null, Value::Null);
            if how == 2 {
                finish(0, &mut conns, &mut free, &mut rooms, &poll);
                if n == 1 {
                    continue;
                }
                assert!(conns[0].as_ref().unwrap().endq, "rate {}: the finish waits mid-tick", n * 60);
            }
            let players = rooms[0].room.players.len();
            let waiting = rooms[0].stream.waiting();
            let ticket = serde_json::json!({ "room": "flat-ctf", "user": { "name": "Guest" } });
            let ok = stream::join(0, &mut conns, &mut free, &mut rooms, &mut by_name, None, &js, &mut init, &poll, None, "", "/ws?gid=g1", "", ticket, None);
            assert!(!ok, "rate {} case {how}: refused", n * 60);
            assert_eq!((rooms[0].room.players.len(), rooms[0].stream.waiting()), (players, waiting), "rate {} case {how}: nothing changed", n * 60);
            assert!(conns[0].as_ref().unwrap().twait.is_none(), "rate {} case {how}: no join waits", n * 60);
        }
    }
}

#[test]
fn tick_finish_then_drop_in_one_tick() {
    for n in RATES {
        for again in [false, true] {
            let poll = Poll::new().unwrap();
            let mut keep = vec![];
            let mut rooms = room_at(n);
            let (pid, joined) = ann(&rooms);
            *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
            let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
            c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
            c.seat = pid as usize;
            let mut conns = vec![Some(c)];
            let (mut free, mut by_name) = (vec![], names());
            finish(0, &mut conns, &mut free, &mut rooms, &poll);
            if again {
                finish(0, &mut conns, &mut free, &mut rooms, &poll);
                if n > 1 {
                    assert_eq!(rooms[0].stream.waiting(), 1, "rate {}: a second finish adds nothing", n * 60);
                }
            }
            drop_conn(0, &mut conns, &mut free, &mut rooms, &poll);
            boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
            assert!(conns[0].is_none(), "rate {} (finish twice {again}): the socket is gone, not lingering", n * 60);
            assert_eq!(rooms[0].stream.waiting(), 0, "rate {}: nothing left waiting", n * 60);
        }
    }
}

#[test]
fn tick_held_finish_then_crash() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name) = (vec![], names());
        finish(0, &mut conns, &mut free, &mut rooms, &poll);
        stream::crash_close(&mut rooms[0], &mut conns, &mut by_name, &mut free, &poll);
        let c = conns[0].as_ref().expect("the socket lingers");
        assert!(!c.closing && c.linger.is_some(), "rate {}: closing {} linger {}", n * 60, c.closing, c.linger.is_some());
    }
}

#[test]
fn tick_held_evict_then_crash() {
    use std::io::Read;
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let (pid, joined) = ann(&rooms);
        let i = rooms[0].room.index_of(pid).unwrap();
        rooms[0].room.w(&cap()).players[i].ext.user_id = Some(10);
        *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
        let mut c = conn(sockets(1, &poll, &mut keep).pop().unwrap());
        c.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        c.seat = pid as usize;
        let mut conns = vec![Some(c)];
        let (mut free, mut by_name) = (vec![], names());
        if let stream::Out::Kicks(k) = stream::call_kick(&mut rooms[0], 0, stream::Call::Evict { user: 10, block: false }, "Removed here.") {
            for cid in k {
                kick(cid, "Removed here.", &mut conns, &mut free, &mut rooms, &poll);
            }
        }
        stream::crash_close(&mut rooms[0], &mut conns, &mut by_name, &mut free, &poll);
        for i in 0..conns.len() {
            if conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
                flush(&mut conns, i, &poll);
            }
        }
        keep[0].set_read_timeout(Some(std::time::Duration::from_millis(200))).unwrap();
        let mut got = vec![0u8; 4096];
        let k = keep[0].read(&mut got).unwrap_or(0);
        assert!(String::from_utf8_lossy(&got[..k]).contains("Removed here."), "rate {}: the page was told", n * 60);
    }
}

/// what a test page got so far (its socket's peer), as text
fn got(k: &mut StdStream) -> String {
    use std::io::Read;
    k.set_read_timeout(Some(std::time::Duration::from_millis(150))).unwrap();
    let mut all = vec![];
    let mut b = vec![0u8; 65536];
    while let Ok(n) = k.read(&mut b) {
        if n == 0 {
            break;
        }
        all.extend_from_slice(&b[..n]);
    }
    String::from_utf8_lossy(&all).into_owned()
}
fn flush_all(conns: &mut [Option<Conn>], poll: &Poll) {
    for i in 0..conns.len() {
        if conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
            flush(conns, i, poll);
        }
    }
}
/// a room with Ann seated on socket 0, and socket 1 new (in no room); rate n*60, mid-tick when n > 1
fn ann_and_new(n: u32, poll: &Poll, keep: &mut Vec<StdStream>) -> (Vec<Slot>, Vec<Option<Conn>>) {
    let mut rooms = room_at(n);
    let (pid, joined) = ann(&rooms);
    *rooms[0].seats.w(&cap()) = vec![Seat::new(pid, joined, Some(0))];
    let mut socks = sockets(2, poll, keep);
    let mut c1 = conn(socks.pop().unwrap());
    c1.admitted = true;
    let mut c0 = conn(socks.pop().unwrap());
    c0.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
    c0.seat = pid as usize;
    (rooms, vec![Some(c0), Some(c1)])
}
fn join_on(id: usize, user: Value, rooms: &mut Vec<Slot>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, by_name: &mut HashMap<String, usize>, poll: &Poll) {
    let (js, mut init) = (Value::Null, Value::Null);
    let ticket = serde_json::json!({ "room": "flat-ctf", "user": user });
    if stream::join(id, conns, free, rooms, by_name, None, &js, &mut init, poll, None, "", "/ws", "", ticket, None) {
        handle(id, conns, free, rooms, by_name, None, &js, &mut init, poll, None);
    }
}
fn bytes_on(id: usize, b: &[u8], rooms: &mut Vec<Slot>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, by_name: &mut HashMap<String, usize>, poll: &Poll) {
    let (js, mut init) = (Value::Null, Value::Null);
    conns[id].as_mut().unwrap().rbuf.extend_from_slice(b);
    handle(id, conns, free, rooms, by_name, None, &js, &mut init, poll, None);
}
fn crash_now(rooms: &mut Vec<Slot>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, by_name: &mut HashMap<String, usize>, poll: &Poll) {
    let (js, mut init) = (Value::Null, Value::Null);
    crash_room(0, conns, free, rooms, by_name, None, &js, &mut init, poll, None, false);
    flush_all(conns, poll);
}

#[test]
fn tick_held_join_then_crash() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let (mut rooms, mut conns) = ann_and_new(n, &poll, &mut keep);
        let (mut free, mut by_name) = (vec![], names());
        join_on(1, serde_json::json!({ "id": U, "name": "Ann" }), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert_eq!(conns[1].as_ref().unwrap().twait.is_some(), n > 1, "rate {}: the join waits mid-tick", n * 60);
        crash_now(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert!(rooms[0].closed, "rate {}: closed", n * 60);
        assert!(got(&mut keep[0]).contains("another tab"), "rate {}: the old tab was told", n * 60);
        let new = got(&mut keep[1]);
        assert!(new.starts_with("HTTP/1.1 101") || !new.contains("503"), "rate {}: the new socket joined, not 503: {:?}", n * 60, &new[..new.len().min(40)]);
    }
}

#[test]
fn tick_held_reply_then_crash() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let (mut rooms, mut conns) = ann_and_new(n, &poll, &mut keep);
        let (mut free, mut by_name) = (vec![], names());
        bytes_on(0, &masked(1, br#"{"t":"ping","c":7}"#), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert_eq!(rooms[0].stream.waiting() > 0, n > 1, "rate {}: the ping waits mid-tick", n * 60);
        crash_now(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        assert!(got(&mut keep[0]).contains("\"pong\""), "rate {}: the pong reached the page", n * 60);
    }
}

#[test]
fn tick_held_join_frames_in_their_turn() {
    let mut want = None;
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let (mut rooms, mut conns) = ann_and_new(n, &poll, &mut keep);
        let (mut free, mut by_name) = (vec![], names());
        // (the order is read from the game's chat record: the room's lines reach pages with the tick's sends)
        rooms[0].room.w(&cap()).rec.chat_on = true;
        join_on(1, serde_json::json!({ "id": 77, "name": "Bea" }), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        // (a frame cut in two by the reads: it stays whole)
        let a = masked(1, br#"{"t":"chat","text":"alpha1"}"#);
        bytes_on(1, &a[..5], &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        bytes_on(1, &a[5..], &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        bytes_on(0, &masked(1, br#"{"t":"chat","text":"bravo2"}"#), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        let page = serde_json::to_string(&rooms[0].room.rec.chat).unwrap();
        let order = (page.find("alpha1"), page.find("bravo2"));
        let order = (order.0.is_some(), order.1.is_some(), order.0 < order.1);
        match want {
            None => {
                assert!(order.0 && order.1, "rate 60 (control): both chats recorded: {order:?} {page}");
                want = Some(order);
            }
            Some(w) => assert_eq!(order, w, "rate {}: the order rate 60 hears", n * 60),
        }
    }
}

#[test]
fn tick_end_behind_held_join() {
    let mut want = None;
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let (mut rooms, mut conns) = ann_and_new(n, &poll, &mut keep);
        let (mut free, mut by_name) = (vec![], names());
        join_on(1, serde_json::json!({ "id": 77, "name": "Bea" }), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        drop_conn(1, &mut conns, &mut free, &mut rooms, &poll);
        if n > 1 {
            assert!(conns[1].as_ref().map_or(false, |c| c.endq), "rate {}: the end waits behind the join", n * 60);
        }
        boundary(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        let bea = rooms[0].room.players.iter().any(|p| p.ext.user_id == Some(77));
        let seats = rooms[0].seats.iter().map(|s| (s.pid, s.conn)).collect::<Vec<_>>();
        let got = (bea, conns[1].is_none(), seats);
        match &want {
            None => {
                assert!(got.0, "rate 60 (control): Bea joined before her end");
                want = Some(got);
            }
            Some(w) => assert_eq!(&got, w, "rate {}: as rate 60", n * 60),
        }
    }
}

#[test]
fn tick_talk_ring_counts_ticks_not_numbers() {
    let pats: Vec<(&str, Vec<u32>)> = vec![
        ("3 ticks in a row", (2..=4).collect()),
        ("8 ticks in a row", (2..=9).collect()),
        ("10 ticks in a row", (2..=11).collect()),
        ("every 10 ticks", (1..=10).map(|k| k * 10).collect()),
        ("two gaps of 20", vec![10, 20, 30, 50, 70, 80, 90, 100, 110, 120]),
    ];
    for (name, ticks) in &pats {
        let mut want = None;
        for n in [1u32, 2, 3, 4] {
            let mut s = crate::session::Seat::new(1, 0, Some(0));
            s.rate = crate::ticknum::Rate::of(n);
            for &t in ticks {
                let list: Vec<(crate::ticknum::Num, u32)> = (0..n).map(|k| (crate::ticknum::Num::from_wire(t * n + k), 1)).collect();
                crate::session::accept_inputs(&mut s, &list, t);
            }
            let got = crate::session::talking(&s);
            let w = *want.get_or_insert(got);
            assert_eq!(got, w, "{name}: rate {n} says talking {got}, 60 says {w}");
        }
        if *name == "3 ticks in a row" {
            assert_eq!(want, Some(false), "{name}: 60 is not yet sure the page heartbeats");
        }
        if *name == "10 ticks in a row" {
            assert_eq!(want, Some(true), "{name}: 60 hears a heartbeat");
        }
    }
}

fn close_empty_now(rooms: &mut Vec<Slot>, conns: &mut [Option<Conn>], free: &mut Vec<usize>, by_name: &mut HashMap<String, usize>, poll: &Poll) {
    let (js, mut init) = (Value::Null, Value::Null);
    rooms[0].st.w(&cap()).empty_since = Some(Instant::now() - Duration::from_secs(100_000));
    // (the loop's way: close_empty_settled when the stream holds events, close_empty itself refuses then)
    close_empty(&cap(), &mut rooms[0], by_name, None);
    if !rooms[0].closed {
        close_empty_settled(&cap(), 0, conns, free, rooms, by_name, None, &js, &mut init, poll, None);
    }
}

#[test]
fn tick_close_empty_mid_tick_runs_a_held_end() {
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let mut socks = sockets(1, &poll, &mut keep);
        // (a socket in the room with no seat: a spectator, or a page whose seat already went)
        let mut c0 = conn(socks.pop().unwrap());
        c0.room = Some(RoomRef { i: 0, gen: rooms[0].gen });
        let mut conns = vec![Some(c0)];
        let (mut free, mut by_name) = (vec![], names());
        stream::close(stream::Close::Drop, 0, &mut conns, &mut free, &mut rooms, &poll);
        close_empty_now(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        stream::close(stream::Close::Drop, 0, &mut conns, &mut free, &mut rooms, &poll);
        stream::close(stream::Close::Finish, 0, &mut conns, &mut free, &mut rooms, &poll);
        let left = conns[0].as_ref().map(|c| (c.endq, c.closing));
        assert_eq!(rooms[0].stream.waiting(), 0, "rate {}: events left in the stream", n * 60);
        assert!(left.is_none(), "rate {}: the socket's end is stranded ({left:?}); 60 frees it", n * 60);
    }
}

#[test]
fn tick_close_empty_mid_tick_answers_a_held_join() {
    let mut want = None;
    for n in RATES {
        let poll = Poll::new().unwrap();
        let mut keep = vec![];
        let mut rooms = room_at(n);
        let mut socks = sockets(1, &poll, &mut keep);
        let mut c0 = conn(socks.pop().unwrap());
        c0.admitted = true;
        let mut conns = vec![Some(c0)];
        let (mut free, mut by_name) = (vec![], names());
        join_on(0, serde_json::json!({ "id": U + 1, "name": "Bea" }), &mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        close_empty_now(&mut rooms, &mut conns, &mut free, &mut by_name, &poll);
        let tw = conns[0].as_ref().map_or(false, |c| c.twait.is_some());
        assert!(!tw, "rate {}: a join held in a room closed mid-tick is never answered", n * 60);
        let got = (rooms[0].closed, conns[0].as_ref().map(|c| c.room.is_some()));
        assert_eq!(got, *want.get_or_insert(got), "rate {}: closed and joined differ from 60", n * 60);
    }
}
