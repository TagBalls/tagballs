use super::*;
use std::io::Read as _;
use std::net::{TcpListener as StdListener, TcpStream as StdStream};

/// main's frame loop, the direct path: every room and seat call made in place
fn ref_frames(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut Vec<Slot>, poll: &Poll) {
    if conns[id].as_ref().map_or(true, |c| c.linger.is_some()) {
        if let Some(c) = conns[id].as_mut() {
            c.rbuf.clear();
        }
        return;
    }
    let Some(c) = conns[id].as_mut() else { return };
    // (a join waiting for World's group-seat, a custom game's setup or a cup's or scrim's seat: its frames wait, join_ws)
    if c.gwait.is_some() || c.cwait.is_some() || c.kwait.is_some() {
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
        assert!(c.swait.is_none());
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
                    crate::totals::add(&crate::totals::T.kick_flood, 1);
                    send(c, 1, br#"{"t":"error","msg":"Too many messages. Disconnected."}"#);
                    frame(&mut c.out, 8, &[]);
                    c.closing = true;
                    c.rbuf.clear();
                    break;
                }
            }
        }
        let slot = &mut rooms[r];
        if let Some((_, back)) = c.mv_wait {
            if op == 8 {
                c.closing = true;
                frame(&mut c.out, 8, &[]);
                continue;
            }
            if op != 1 || !serde_json::from_slice::<Value>(&p).map_or(false, |m| m["t"] == "sw") {
                continue;
            }
            let pid = c.seat as u8;
            let Some(k) = slot.seats.iter().position(|s| s.pid == pid && s.moving == Some(id)) else {
                c.mv_wait = None;
                c.room = None;
                c.closing = true;
                frame(&mut c.out, 8, &[]);
                continue;
            };
            c.mv_wait = None;
            let s = &mut slot.seats.w(&super::stream::test_cap())[k];
            if back {
                s.moved_span = s.last_heard;
            } else {
                s.moved_floor = s.last_heard;
            }
            s.moving = None;
            let old = s.conn.replace(id);
            if let Some(i) = slot.room.index_of(pid) {
                slot.room.w(&super::stream::test_cap()).take_over_moved(i);
            }
            slot.st.w(&super::stream::test_cap()).sent.players_dirty = true;
            send(c, 1, br#"{"t":"swd"}"#);
            flush(conns, id, poll);
            if let Some(old) = old {
                kick(old, "", conns, free, rooms, poll);
            }
            return ref_frames(id, conns, free, rooms, poll);
        }
        match op {
            // (inputs, bundles and acks; the wire hello, ping and the room's messages: session.rs)
            2 => {
                let Some(seat) = slot.seats.w(&super::stream::test_cap()).iter_mut().find(|s| s.pid as usize == c.seat) else { continue };
                // (a teammates' aim message: kept beside the room's state, never an input: teamaim.rs)
                if crate::room::teamaim::is_aim(&p) {
                    slot.room.w(&super::stream::test_cap()).team_aim_in(c.seat as u8, &p);
                    continue;
                }
                crate::session::on_binary(&p, seat, &mut c.view, slot.room.tick);
                // (keys ahead: this input's key changes, with the tick each first plays on, to the other pages that
                // asked, once this socket's frames are read: keysahead.rs)
                for m in crate::keysahead::on_heard(slot.room.w(&super::stream::test_cap()), seat) {
                    ka_out.push((r, m, seat.pid));
                }
            }
            1 => {
                let Ok(m) = serde_json::from_slice::<Value>(&p) else { continue };
                // (adapt-02: the page asks for a move key on its live socket; a player's WebSocket only, at most
                // MOVE_KEYS_A_SOCKET given a socket; `mv:0` when none is given)
                if m["t"] == "wtmk" {
                    let playing = slot.room.index_of(c.seat as u8).map_or(false, |i| slot.room.players[i].team != 0);
                    let to_ws = c.net.wt;
                    let (game, rated, left, overtime) = slot.room.move_ctx();
                    let now = now_ms();
                    let pid = c.seat as u8;
                    let lim = slot.seats.iter().position(|s| s.pid == pid && s.conn == Some(id));
                    let may = lim.map(|k| slot.seats[k].mv_limit.may(game, now, rated, left, overtime));
                    let a = match (c.mv_raw.as_deref(), c.room, may) {
                        (Some(raw), Some(r), Some(Ok(()))) if playing && crate::wt::listening() && c.mv_asked < crate::ticket::MOVE_KEYS_A_SOCKET => {
                            // (only a key given counts against the socket: an ask the second's share refused may come again)
                            // (adapt-03: the key's second secret first, in a message of its own; the key is held to this socket's Origin)
                            let (s, a) = crate::ticket::move_key_msgs(raw, (id, c.born), crate::ticket::MoveFor { room: (r.i, r.gen), seat: c.seat }, c.origin.as_deref(), to_ws);
                            c.mv_asked += s.is_some() as u8;
                            if let Some(s) = s {
                                slot.seats.w(&super::stream::test_cap())[lim.unwrap()].mv_limit.gave(game, now);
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
                let st = slot.st.w(&super::stream::test_cap());
                if let Some(a) = crate::session::on_text(&m, c.seat as u8, &mut c.view, slot.room.w(&super::stream::test_cap()), &mut st.ping, &mut st.wire_keys, &cx) {
                    send(c, 1, a.as_bytes());
                }
            }
            8 => {
                c.closing = true;
                frame(&mut c.out, 8, &[]);
            }
            9 => frame(&mut c.out, 10, &p),
            _ => {}
        }
    }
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

// ---- main's socket-end and room-close family, the direct path (ca97dee847), for the reference side ----
fn ref_finish(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let Some(c) = conns[id].as_mut() else { return };
    if c.ws && !c.eof && c.linger.is_none() {
        ref_detach(id, c, rooms);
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
    ref_drop_conn(id, conns, free, rooms, poll);
}

fn ref_drop_conn(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    if let Some(mut c) = conns[id].take() {
        heads_done(&mut c);
        let _ = poll.registry().deregister(&mut c.sock);
        ref_detach(id, &mut c, rooms);
        free.push(id);
    }
}

fn ref_cut_off(id: usize, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
    let Some(c) = conns[id].as_mut() else { return };
    if c.ws {
        frame(&mut c.out, 8, &[0x03, 0xf0]);
        c.closing = true;
        flush(conns, id, poll);
    }
    ref_drop_conn(id, conns, free, rooms, poll);
}

fn ref_detach(id: usize, c: &mut Conn, rooms: &mut [Slot]) {
    if c.mv_wait.take().is_some() {
        if let Some(r) = c.room.and_then(|r| live(rooms, r)) {
            for s in rooms[r].seats.w(&super::stream::test_cap()).iter_mut().filter(|s| s.moving == Some(id)) {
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
                    let held = slot.room.index_of(c.seat as u8).map_or(false, |i| slot.room.w(&super::stream::test_cap()).dropped(i));
                    if held {
                        let s = &mut slot.seats.w(&super::stream::test_cap())[k];
                        s.conn = None;
                        s.keys = 0;
                        s.queue.clear();
                    } else {
                        slot.seats.w(&super::stream::test_cap()).remove(k);
                    }
                    slot.st.w(&super::stream::test_cap()).sent.players_dirty = true;
                } else {
                    let s = &mut slot.seats.w(&super::stream::test_cap())[k];
                    s.conn = None;
                    s.keys = 0;
                    s.queue.clear();
                }
            }
        }
    }
}

fn ref_kick(cid: usize, msg: &str, conns: &mut [Option<Conn>], free: &mut Vec<usize>, rooms: &mut [Slot], poll: &Poll) {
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
    if let Some(r) = c.room.take().and_then(|r| live(rooms, r)) {
        rooms[r].net.take_from(&mut c.net);
    }
    c.closing = true;
    flush(conns, cid, poll);
    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
        ref_finish(cid, conns, free, rooms, poll);
    }
}

fn ref_evict(user: i64, keep: Option<usize>, only: Option<usize>, block: bool, rooms: &mut [Slot]) -> Vec<usize> {
    let mut out = vec![];
    for (ri, r) in rooms.iter_mut().enumerate() {
        if r.closed || Some(ri) == keep || only.map_or(false, |o| o != ri) {
            continue;
        }
        crate::panics::at_room(ri);
        while let Some(i) = r.room.players.iter().position(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
            if block && !r.room.seats.banned.contains(&user) {
                r.room.w(&super::stream::test_cap()).seats.banned.push(user);
            }
            let pid = r.room.players[i].id;
            if let Some(k) = r.seats.iter().position(|s| s.pid == pid) {
                if let Some(cid) = r.seats.w(&super::stream::test_cap()).remove(k).conn {
                    out.push(cid);
                }
            }
            r.room.w(&super::stream::test_cap()).remove_player(i);
            r.st.w(&super::stream::test_cap()).sent.players_dirty = true;
        }
    }
    // (no room's now: panics.rs)
    crate::panics::at_room(usize::MAX);
    out
}

fn ref_close_room(r: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, msg: Option<&str>) -> Vec<usize> {
    // (R8: a server update's swap is paced, at most SWAP_WAVE sockets every SWAP_WAVE_EVERY for
    // the whole process, inside the sibling's TLS handshake budget; a room past the wave plays on and is tried again
    // next turn, run_loop's swap_wait sweep. Only the swap's close: a message close, a room already closed, or no
    // sibling taking swaps closes at once as before)
    if msg.is_none() && !r.closed && draining() && SIBLING_SWAP.load(std::sync::atomic::Ordering::SeqCst) {
        let n = r.seats.iter().filter_map(|s| s.conn).filter(|&cid| conns.get(cid).and_then(|c| c.as_ref()).map_or(false, |c| c.ws && !c.closing)).count();
        if !SWAP_PACE.with(|p| swap_wave_take(&mut p.borrow_mut(), n, Instant::now())) {
            r.st.w(&super::stream::test_cap()).swap_wait = true;
            return vec![];
        }
    }
    r.st.w(&super::stream::test_cap()).swap_wait = false;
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
            return ref_close_room_with(r, conns, by_name, Some(crate::room::custom::ENDED_MSG), &[]);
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
            return ref_close_room_with(r, conns, by_name, Some(crate::room::custom::ENDED_MSG), &[]);
        }
        // (roll-swap: the pair's other process takes rooms and says roll-swap, so each page hears where to dial and gets
        // a swap token for its seat there, just before the 1012; ticket.rs swap_sign)
        if draining() && SIBLING_SWAP.load(std::sync::atomic::Ordering::SeqCst) {
            swap_out(r, conns);
        }
    }
    ref_close_room_with(r, conns, by_name, msg, &[0x03, 0xf4, b'u', b'p', b'd', b'a', b't', b'e'])
}

fn ref_close_room_with(r: &mut Slot, conns: &mut [Option<Conn>], by_name: &mut HashMap<String, usize>, msg: Option<&str>, close: &[u8]) -> Vec<usize> {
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
    r.st.w(&super::stream::test_cap()).closed = true;
    r.st.w(&super::stream::test_cap()).closing_since = None;
    r.seats.w(&super::stream::test_cap()).clear();
    by_name.remove(&r.name);
    r.room.w(&super::stream::test_cap()).sim.free_world();
    r.room.w(&super::stream::test_cap()).players.clear();
    r.room.w(&super::stream::test_cap()).brain = None;
    r.st.w(&super::stream::test_cap()).brain_local = None;
    out
}

const TC: &super::stream::Cap = &super::stream::test_cap();

/// one net or World event, the same on both sides: stream-60's entries, or main's direct code
pub(super) fn net_ev(e: u64, id: usize, arg: u64, conns: &mut [Option<Conn>], rooms: &mut Vec<Slot>, poll: &Poll, stream: bool) {
    let mut free = vec![];
    let mut by_name: HashMap<String, usize> = HashMap::new();
    let user = 10 + (arg % 3) as i64;
    let on = arg & 4 == 0;
    match (e, stream) {
        (0, true) => drop_conn(id, conns, &mut free, rooms, poll),
        (0, false) => ref_drop_conn(id, conns, &mut free, rooms, poll),
        (1, true) => cut_off(id, conns, &mut free, rooms, poll),
        (1, false) => ref_cut_off(id, conns, &mut free, rooms, poll),
        (2, true) => kick(id, KICKED_MSG, conns, &mut free, rooms, poll),
        (2, false) => ref_kick(id, KICKED_MSG, conns, &mut free, rooms, poll),
        (3, true) => finish(id, conns, &mut free, rooms, poll),
        (3, false) => ref_finish(id, conns, &mut free, rooms, poll),
        (4, _) => {
            let kicks = if stream {
                // (net.rs world_evict: a held evict tells its sockets when applied)
                match super::stream::call_kick(&mut rooms[0], 0, super::stream::Call::Evict { user, block: on }, KICKED_MSG) {
                    super::stream::Out::Kicks(k) => k,
                    _ => vec![],
                }
            } else {
                ref_evict(user, None, Some(0), on, rooms)
            };
            for cid in kicks {
                if stream {
                    kick(cid, KICKED_MSG, conns, &mut free, rooms, poll);
                } else {
                    ref_kick(cid, KICKED_MSG, conns, &mut free, rooms, poll);
                }
            }
        }
        (5, true) => {
            for (r, slot) in rooms.iter_mut().enumerate() {
                super::stream::call(slot, r, super::stream::Call::Plus { user, on });
            }
        }
        (5, false) => {
            for p in rooms.iter_mut().flat_map(|r| r.room.w(TC).players.iter_mut()).filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                p.ext.plus = on;
            }
        }
        (6, true) => {
            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                super::stream::call(slot, r, super::stream::Call::Mute { user, until: arg as f64 });
            }
        }
        (6, false) => {
            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                let mut had = false;
                for p in slot.room.w(TC).players.iter_mut().filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                    p.ext.muted_until = arg as f64;
                    had = true;
                }
                if had {
                    crate::panics::at_room(r);
                    slot.room.w(TC).voice_sync();
                }
            }
        }
        (7, true) => {
            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                super::stream::call(slot, r, super::stream::Call::Hide { user, on, at: Some(arg) });
            }
        }
        (7, false) => {
            for p in rooms.iter_mut().filter(|s| !s.closed).flat_map(|s| s.room.w(TC).players.iter_mut()).filter(|p| p.bot.is_none() && p.ext.user_id == Some(user)) {
                if arg < p.ext.hide_at {
                    continue;
                }
                p.ext.hide_at = arg;
                p.ext.hide_online = on;
            }
        }
        (8, true) => {
            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                crate::panics::at_room(r);
                super::stream::call(slot, r, super::stream::Call::VoiceBlock { user, other: 10 + ((arg + 1) % 3) as i64, on });
            }
        }
        (8, false) => {
            for (r, slot) in rooms.iter_mut().enumerate().filter(|(_, s)| !s.closed) {
                crate::panics::at_room(r);
                slot.room.w(TC).voice_block(user, 10 + ((arg + 1) % 3) as i64, on);
            }
        }
        (9, true) => {
            super::stream::call(&mut rooms[0], 0, super::stream::Call::GuestChat(format!("m{}", arg % 3)));
        }
        (9, false) => rooms[0].room.w(TC).guard.mode = format!("m{}", arg % 3),
        // (a room's close: maintenance's message close, or a crash's)
        // (maintenance's close as net.rs's deploy and update closes call it: each socket told, flushed and finished when
        // its write is done. The tick room's held close (stream::apply_ctx) does the same at the boundary)
        (10, true) => {
            if arg & 1 == 0 {
                for cid in super::stream::close_room(&mut rooms[0], conns, &mut by_name, Some("maint"), None) {
                    flush(conns, cid, poll);
                    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                        finish(cid, conns, &mut free, rooms, poll);
                    }
                }
            } else {
                // (net.rs crashed's path: what waited in a tick room's stream is applied first, class T)
                // (a held join names its room: found by name, as the loop's by_name has it)
                by_name.insert(rooms[0].name.clone(), 0);
                super::crash_room(0, conns, &mut free, rooms, &mut by_name, None, &Value::Null, &mut Value::Null, poll, None, false);
            }
        }
        (10, false) => {
            if arg & 1 == 0 {
                for cid in ref_close_room(&mut rooms[0], conns, &mut by_name, Some("maint")) {
                    flush(conns, cid, poll);
                    if conns[cid].as_ref().map_or(false, |c| c.out.is_empty()) {
                        ref_finish(cid, conns, &mut free, rooms, poll);
                    }
                }
            } else {
                ref_close_room_with(&mut rooms[0], conns, &mut by_name, None, &crash_close());
            }
        }
        (11, _) => {
            // (a join on socket `id`, as a page's new socket: room "fuzz" by its ticket; an account by id (10..13: one
            // already seated, a reconnect), a guest, a banned account, or a spectator. A closed room or a gone socket:
            // no join, the same on both sides. The reference is join_ws_c called directly, main's join_ws body with the
            // capability only (40 lines, each a cap wrapper)
            // (a closing socket: stream::join refuses it before any stream, and main's callers never gave one (the
            // handshake, kwait's !closing): no join on either side. A finished (lingering) socket the same: it reads
            // nothing more (handle() clears its rbuf), so main never joined one; stream::join refuses it (class O))
            if rooms[0].closed || conns[id].as_ref().map_or(true, |c| c.closing || c.linger.is_some()) {
                return;
            }
            let c = conns[id].as_mut().unwrap();
            c.room = None;
            c.seat = 0;
            c.mv_wait = None;
            by_name.insert("fuzz".into(), 0);
            let user = match arg % 5 {
                0 => serde_json::json!({ "name": "Guest" }),
                1 => serde_json::json!({ "id": 10 + (arg >> 3) % 4, "name": "Back", "banned": true }),
                _ => serde_json::json!({ "id": 10 + (arg >> 3) % 4, "name": format!("J{}", (arg >> 3) % 4) }),
            };
            let path = if arg & 64 == 0 { "/ws?gid=fuzzguest01".to_string() } else { "/ws?spectate=1".to_string() };
            let ticket = serde_json::json!({ "room": "fuzz", "user": user });
            let (js, mut init) = (Value::Null, Value::Null);
            let ok = if stream {
                super::stream::join(id, conns, &mut free, rooms, &mut by_name, None, &js, &mut init, poll, None, "", &path, "", ticket, None)
            } else {
                super::join_ws_c(TC, id, conns, &mut free, rooms, &mut by_name, None, &js, &mut init, poll, None, "", &path, "", ticket, None)
            };
            JOINED.with(|j| j.set(j.get() + ok as u64));
        }
        _ => {}
    }
}

thread_local! {
    /// joins that seated or reconnected someone (join returned true), both sides summed
    static JOINED: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
}

pub(super) struct Rng(pub(super) u64);
impl Rng {
    pub(super) fn n(&mut self, k: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % k
    }
}

/// a page's frame: masked, as a browser sends it
pub(super) fn ws(op: u8, p: &[u8], out: &mut Vec<u8>) {
    let m = [7u8, 99, 13, 200];
    out.push(0x80 | op);
    if p.len() < 126 {
        out.push(0x80 | p.len() as u8);
    } else {
        out.push(0x80 | 126);
        out.extend_from_slice(&(p.len() as u16).to_be_bytes());
    }
    out.extend_from_slice(&m);
    out.extend(p.iter().enumerate().map(|(i, b)| b ^ m[i % 4]));
}

/// the event alphabet at rate 60: inputs, aims, texts (wire, chat, team, pause, wtmk, sw, junk), close, ws ping, bursts
fn frames(g: &mut Rng, seq: &mut u32, out: &mut Vec<u8>) {
    for _ in 0..1 + g.n(4) {
        match g.n(14) {
            0..=3 => {
                *seq = seq.wrapping_add(g.n(3) as u32);
                let mut b = vec![1u8];
                b.extend_from_slice(&seq.to_le_bytes());
                b.push(g.n(64) as u8);
                ws(2, &b, out);
            }
            4 => ws(2, &[crate::room::teamaim::BIN_AIM, g.n(20) as u8], out),
            5 => ws(1, br#"{"t":"chat","text":"hi"}"#, out),
            6 => ws(1, format!(r#"{{"t":"team","team":{}}}"#, 1 + g.n(2)).as_bytes(), out),
            7 => ws(1, format!(r#"{{"t":"pause","on":{}}}"#, g.n(2) == 0).as_bytes(), out),
            8 => ws(1, br#"{"t":"wtmk"}"#, out),
            9 => ws(1, br#"{"t":"sw","tick":1}"#, out),
            10 => ws(1, b"{junk", out),
            11 => ws(9, b"pp", out),
            12 if g.n(12) == 0 => ws(8, &[], out),
            12 => ws(1, br#"{"t":"wire","v":4,"sd":1,"sb":1,"se":0}"#, out),
            _ => {
                // (a burst: the socket's budget, 120 at half a token an input, runs out on the longer ones)
                for _ in 0..g.n(300) {
                    *seq = seq.wrapping_add(1);
                    let mut b = vec![1u8];
                    b.extend_from_slice(&seq.to_le_bytes());
                    b.push(3);
                    ws(2, &b, out);
                }
            }
        }
    }
}

pub(super) const SOCKS: usize = 4;

/// one side of the fuzz: a room of 3 seats on sockets 0..3, and socket 3 a move's new socket for seat 2's ball
pub(super) struct Side {
    pub(super) conns: Vec<Option<Conn>>,
    pub(super) rooms: Vec<Slot>,
    pub(super) pages: Vec<StdStream>,
    pub(super) got: Vec<Vec<u8>>,
    pub(super) poll: Poll,
}

pub(super) fn side() -> Side {
    let poll = Poll::new().unwrap();
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = serde_json::json!([]);
    let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
    let l = StdListener::bind("127.0.0.1:0").unwrap();
    let (mut conns, mut pages, mut seats) = (vec![], vec![], vec![]);
    for i in 0..SOCKS {
        let page = StdStream::connect(l.local_addr().unwrap()).unwrap();
        page.set_nonblocking(true).unwrap();
        let (s, _) = l.accept().unwrap();
        s.set_nonblocking(true).unwrap();
        let mut sock = TcpStream::from_std(s);
        poll.registry().register(&mut sock, Token(i), Interest::READABLE).unwrap();
        let mut c = Conn { sock, rbuf: vec![], out: vec![], ws: true, closing: false, room: Some(RoomRef { i: 0, gen: 0 }), seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer: "127.0.0.1".into(), gip: String::new(), admitted: true, born: Instant::now(), budget: Some(crate::guard::Budget::new(now_ms())), rd: crate::guard::ReadBudget::new(now_ms()), late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial: next_serial(), pre: false, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, #[cfg(feature = "game-tls")] tls: None, #[cfg(feature = "game-tls")] tlsm: Default::default(), #[cfg(feature = "game-tls")] enc: 0, #[cfg(feature = "game-tls")] played: 0 };
        if i < 3 {
            let pid = room.join_seat(&format!("P{i}"), None, Some(1 + (i % 2) as u8), Some(format!("u:{i}")), false, Some(10 + i as i64), None, false).unwrap();
            c.seat = pid as usize;
            seats.push(Seat::new(pid, 0, Some(i)));
        } else {
            c.seat = seats[2].pid as usize;
            c.mv_wait = Some((Instant::now(), false));
            seats[2].moving = Some(3);
        }
        conns.push(Some(c));
        pages.push(page);
    }
    let slot = Slot { gen: 0, name: "fuzz".into(), room: super::stream::Held::new(room, &super::stream::test_cap()), seats: super::stream::Held::new(seats, &super::stream::test_cap()), ops: Ops::new(), last_late: None, pace: Default::default(), net: Default::default(), stream: Default::default(), st: super::stream::Held::new(SlotSt { brain_local: None, brain_notes: vec![], owned: true, empty_since: None, closed: false, sent: Default::default(), wire_keys: 0, closing_since: None, swap_wait: false, week_at: None, budget: Default::default(), slow_close: false, map_seen: String::new(), edits_seen: None, ping: Default::default(), handing: None, hold: None, keep: None }, &super::stream::test_cap()) };
    Side { conns, rooms: vec![slot], pages, got: vec![vec![]; SOCKS], poll }
}

impl Side {
    fn feed(&mut self, id: usize, bytes: &[u8], stream: bool) {
        let Some(c) = self.conns[id].as_mut() else { return };
        c.rbuf.extend_from_slice(bytes);
        let mut free = vec![];
        if stream {
            let (mut by_name, js, mut init) = (HashMap::new(), Value::Null, Value::Null);
            handle(id, &mut self.conns, &mut free, &mut self.rooms, &mut by_name, None, &js, &mut init, &self.poll, None);
        } else {
            ref_frames(id, &mut self.conns, &mut free, &mut self.rooms, &self.poll);
        }
        for i in 0..SOCKS {
            if self.conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
                flush(&mut self.conns, i, &self.poll);
            }
        }
    }
    fn flush_all(&mut self) {
        for i in 0..SOCKS {
            if self.conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
                flush(&mut self.conns, i, &self.poll);
            }
        }
    }
    fn tick(&mut self) {
        let s = &mut self.rooms[0];
        // (a closed room is never stepped: its physics world is gone, close_room_with; the serve loop skips it too)
        if s.closed {
            return;
        }
        crate::session::play_inputs(s.room.w(&super::stream::test_cap()), &mut s.seats.w(&super::stream::test_cap()));
        s.room.w(&super::stream::test_cap()).step();
        crate::session::keys_from_room(&s.room, &mut s.seats.w(&super::stream::test_cap()));
    }
    /// the comparable set
    fn seen(&mut self) -> String {
        for (i, p) in self.pages.iter_mut().enumerate() {
            let mut b = [0u8; 65536];
            while let Ok(n) = p.read(&mut b) {
                if n == 0 {
                    break;
                }
                self.got[i].extend_from_slice(&b[..n]);
            }
        }
        let s = &self.rooms[0];
        let mut o = format!("tick {} state {} players {}\n", s.room.tick, s.room.tick_state_text(), s.room.players.iter().map(|p| format!("{}:{}:{} ", p.id, p.team, p.name)).collect::<String>());
        for x in s.seats.iter() {
            o += &format!("seat {} q {:?} next {} heard {} ack {} keys {} late {} moving {:?} floor {} span {} conn {:?}\n", x.pid, x.queue, x.next_seq, x.last_heard, x.ack, x.keys, x.late, x.moving, x.moved_floor, x.moved_span, x.conn);
        }
        for (i, c) in self.conns.iter().enumerate() {
            match c {
                Some(c) => o += &format!("sock {i} closing {} mv {} room {} rbuf {} got {}\n", c.closing, c.mv_wait.is_some(), c.room.is_some(), c.rbuf.len(), String::from_utf8_lossy(&self.got[i])),
                None => o += &format!("sock {i} gone got {}\n", String::from_utf8_lossy(&self.got[i])),
            }
        }
        o
    }
}

/// one seed: the same arrival order to both sides; the first step where they differ, if any
fn run(seed: u64, steps: usize, cover: &mut [u64; 16]) -> Option<String> {
    let (mut a, mut b) = (side(), side());
    let mut g = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut seqs = [0u32; SOCKS];
    for step in 0..steps {
        if g.n(5) == 0 {
            a.tick();
            b.tick();
        } else if g.n(6) == 0 {
            // (a net or World event; a room's close rarely, as its end)
            let e = g.n(12);
            let e = if e == 10 && g.n(8) != 0 { 9 } else { e };
            let (id, arg) = (g.n(SOCKS as u64) as usize, g.n(1 << 20));
            net_ev(e, id, arg, &mut a.conns, &mut a.rooms, &a.poll, true);
            net_ev(e, id, arg, &mut b.conns, &mut b.rooms, &b.poll, false);
            a.flush_all();
            b.flush_all();
            cover[4 + e as usize] += 1;
        } else {
            let id = g.n(SOCKS as u64) as usize;
            let mut bytes = vec![];
            frames(&mut g, &mut seqs[id], &mut bytes);
            // (a read may end mid-frame: the rest comes with the next)
            a.feed(id, &bytes, true);
            b.feed(id, &bytes, false);
        }
        let (x, y) = (a.seen(), b.seen());
        if x != y {
            let at = x.lines().zip(y.lines()).find(|(p, q)| p != q).map(|(p, q)| format!("stream:    {}\nreference: {}", p.chars().take(300).collect::<String>(), q.chars().take(300).collect::<String>())).unwrap_or_default();
            return Some(format!("seed {seed} step {step}:\n{at}"));
        }
    }
    // (what the seeds reached: a move taken over, a flood closed, a page's close, a socket kicked or gone)
    let x = a.seen();
    for (k, w) in ["swd", "Too many messages", "closing true", "sock 2 gone"].iter().enumerate() {
        cover[k] += x.contains(w) as u64;
    }
    None
}

#[test]
fn stream_fuzz_60() {
    let n: u64 = std::env::var("TT_FUZZ_SEEDS").ok().and_then(|v| v.parse().ok()).unwrap_or(2000);
    let plant = std::env::var("TT_FUZZ_PLANT").ok().and_then(|v| v.parse::<u8>().ok()).unwrap_or(0);
    super::stream::PLANT.with(|p| p.set(plant));
    let (mut bad, mut cover) = (vec![], [0u64; 16]);
    for seed in 1..=n {
        if let Some(d) = run(seed, 120, &mut cover) {
            bad.push(d);
        }
    }
    println!("stream_fuzz_60: {} of {n} seeds differ (plant {plant}); seeds reaching a take-over {}, a flood {}, a close {}, seat 2's old socket gone {}", bad.len(), cover[0], cover[1], cover[2], cover[3]);
    println!("stream_fuzz_60: net and World events: eof {} cut {} kick {} finish {} evict {} plus {} mute {} hide {} voice-block {} guest-chat {} room close {} join {} (seated or back: {})", cover[4], cover[5], cover[6], cover[7], cover[8], cover[9], cover[10], cover[11], cover[12], cover[13], cover[14], cover[15], JOINED.with(|j| j.get()));
    assert!(bad.is_empty(), "{}", bad.iter().take(3).cloned().collect::<Vec<_>>().join("\n"));
}
