use super::stream_fuzz::{net_ev, side, ws, Rng, Side, SOCKS};
use super::*;

fn set_rate(s: &mut Side, n: u32) {
    for c in s.conns.iter_mut().flatten() {
        c.budget = None;
    }
    if n > 1 {
        crate::tickrate::set_world(s.rooms[0].room.w(&stream::test_cap()), crate::tickrate::Ask { n, full: false, snaps_sub: false });
    }
}

/// one arrival: a socket's bytes (the 60 room's, the N room's: inputs numbered n to a tick) or a net or World event
enum Arr {
    /// (socket, the 60 room's bytes, the N room's bytes, a label for traces)
    Bytes(usize, Vec<u8>, Vec<u8>, String),
    Net(u64, usize, u64),
}

fn label(a: &Arr) -> String {
    match a {
        Arr::Bytes(id, _, _, l) => format!("sock {id}: {l}"),
        Arr::Net(e, id, arg) => format!("net ev {e} sock {id} arg {arg}"),
    }
}

fn input(num: u32, keys: u8, out: &mut Vec<u8>) {
    let mut b = vec![1u8];
    b.extend_from_slice(&num.to_le_bytes());
    b.push(keys);
    ws(2, &b, out);
}

fn arrivals(g: &mut Rng, tick: u32, n: u32, socks: usize) -> Vec<Arr> {
    let mut v = vec![];
    for _ in 0..g.n(6) {
        let id = g.n(socks as u64) as usize;
        // (joins in most seeds: about one arrival in 40, on any socket)
        if g.n(40) == 0 {
            v.push(Arr::Net(11, id, g.n(1 << 20)));
            continue;
        }
        if g.n(9) == 0 {
            let e = g.n(12);
            // (a room's close, rarely: the run's end)
            let e = if e == 10 && g.n(10) != 0 { 4 } else { e };
            v.push(Arr::Net(e, id, g.n(1 << 20)));
            continue;
        }
        let (mut a, mut b, mut l) = (vec![], vec![], String::new());
        for _ in 0..1 + g.n(3) {
            match g.n(12) {
                0..=4 => {
                    // (the input for two ticks on: one number at 60, n at rate N, the same keys)
                    let keys = g.n(64) as u8;
                    l += &format!("IN{}k{keys} ", tick + 2);
                    input(tick + 2, keys, &mut a);
                    for k in 0..n {
                        input((tick + 2) * n + k, keys, &mut b);
                    }
                }
                5 => {
                    l += "aim ";
                    ws(2, &[crate::room::teamaim::BIN_AIM, g.n(20) as u8], &mut a);
                    ws(2, &[crate::room::teamaim::BIN_AIM, g.n(20) as u8], &mut b);
                }
                k => {
                    let m: Vec<u8> = match k {
                        6 => br#"{"t":"chat","text":"hi"}"#.to_vec(),
                        7 => format!(r#"{{"t":"team","team":{}}}"#, 1 + g.n(2)).into_bytes(),
                        8 => format!(r#"{{"t":"pause","on":{}}}"#, g.n(2) == 0).into_bytes(),
                        9 => br#"{"t":"sw","tick":1}"#.to_vec(),
                        10 => br#"{"t":"ping","c":1}"#.to_vec(),
                        _ if g.n(6) == 0 => vec![],
                        _ => br#"{"t":"bye"}"#.to_vec(),
                    };
                    let op = if m.is_empty() { 8 } else { 1 };
                    l += &format!("{} ", if m.is_empty() { "CLOSE".to_string() } else { String::from_utf8_lossy(&m).to_string() });
                    ws(op, &m, &mut a);
                    ws(op, &m, &mut b);
                }
            }
        }
        v.push(Arr::Bytes(id, a, b, l));
    }
    v
}

fn feed(s: &mut Side, a: &Arr, rate_n: bool) {
    // (harness limit: a joined socket's message budget refills by the wall clock (guard.rs spend_n), and the two rooms
    // read the same arrival at different instants, so a socket near its budget flooded in one room only (seed 90 at 240,
    // class Q). Every budget is cleared, as set_rate does for the first sockets; a flood is a B event like any other)
    for c in s.conns.iter_mut().flatten() {
        c.budget = None;
    }
    match a {
        Arr::Bytes(id, x, y, _) => {
            let Some(c) = s.conns[*id].as_mut() else { return };
            c.rbuf.extend_from_slice(if rate_n { y } else { x });
            let (mut free, mut by_name, js, mut init) = (vec![], HashMap::new(), Value::Null, Value::Null);
            by_name.insert("fuzz".to_string(), 0usize);
            handle(*id, &mut s.conns, &mut free, &mut s.rooms, &mut by_name, None, &js, &mut init, &s.poll, None);
        }
        Arr::Net(11, id, arg) => join_ev(s, *id, *arg),
        Arr::Net(e, id, arg) => net_ev(*e, *id, *arg, &mut s.conns, &mut s.rooms, &s.poll, true),
    }
    for i in 0..s.conns.len() {
        if s.conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
            flush(&mut s.conns, i, &s.poll);
        }
    }
}

/// most sockets a run makes: the first SOCKS and one a join
const MOST: usize = SOCKS + 6;

thread_local! {
    /// (one listener for every join's socket: a listener each ran the box out of ports in a 2000-seed run)
    static JL: std::net::TcpListener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
}

/// a join, as net.rs makes one: a NEW socket's (a new connection, its own serial, in no room), its ticket as
/// stream_fuzz's net_ev 11 draws it. One arrival in four instead names socket `id` as it is (seated, closing, its end
/// waiting or gone): stream::join refuses it before any stream, the same in both rooms. Past MOST sockets: nothing
fn join_ev(s: &mut Side, id: usize, arg: u64) {
    let id = if arg >> 12 & 3 == 0 {
        id
    } else {
        if s.conns.len() >= MOST {
            return;
        }
        let page = std::net::TcpStream::connect(JL.with(|l| l.local_addr().unwrap())).unwrap();
        page.set_nonblocking(true).unwrap();
        let (k, _) = JL.with(|l| l.accept().unwrap());
        k.set_nonblocking(true).unwrap();
        let i = s.conns.len();
        let mut sock = TcpStream::from_std(k);
        s.poll.registry().register(&mut sock, Token(i), Interest::READABLE).unwrap();
        s.conns.push(Some(Conn { sock, rbuf: vec![], out: vec![], ws: true, closing: false, room: None, seat: 0, view: Default::default(), writable_armed: false, sock_rd: true, peer: "127.0.0.1".into(), gip: String::new(), admitted: true, born: Instant::now(), budget: None, rd: crate::guard::ReadBudget::new(now_ms()), late: false, hup: false, parked: false, parked_at: 0.0, full: false, over: None, woke: 0, serial: next_serial(), pre: false, hscan: 0, eof: false, linger: None, detached: false, handed: None, no_wt: false, mv_raw: None, mv_asked: 0, mv_wait: None, mv_to: None, origin: None, swait: None, twait: None, held: false, endq: false, pipe: None, net: Default::default(), gwait: None, cwait: None, kwait: None, kscrim: None, tk_hash: None, #[cfg(feature = "game-tls")] tls: None, #[cfg(feature = "game-tls")] tlsm: Default::default(), #[cfg(feature = "game-tls")] enc: 0, #[cfg(feature = "game-tls")] played: 0 }));
        s.pages.push(page);
        s.got.push(vec![]);
        i
    };
    if s.rooms[0].closed {
        return;
    }
    let user = match arg % 5 {
        0 => serde_json::json!({ "name": "Guest" }),
        1 => serde_json::json!({ "id": 10 + (arg >> 3) % 4, "name": "Back", "banned": true }),
        _ => serde_json::json!({ "id": 10 + (arg >> 3) % 4, "name": format!("J{}", (arg >> 3) % 4) }),
    };
    let path = if arg & 64 == 0 { "/ws?gid=fuzzguest01" } else { "/ws?spectate=1" };
    let ticket = serde_json::json!({ "room": "fuzz", "user": user });
    let (mut free, mut by_name, js, mut init) = (vec![], HashMap::new(), Value::Null, Value::Null);
    by_name.insert("fuzz".to_string(), 0usize);
    if stream::join(id, &mut s.conns, &mut free, &mut s.rooms, &mut by_name, None, &js, &mut init, &s.poll, None, "", path, "", ticket, None) {
        handle(id, &mut s.conns, &mut free, &mut s.rooms, &mut by_name, None, &js, &mut init, &s.poll, None);
    }
}

fn boundary(s: &mut Side) {
    let (mut free, mut by_name, js, mut init) = (vec![], HashMap::new(), Value::Null, Value::Null);
    by_name.insert("fuzz".to_string(), 0usize);
    let mut ka = vec![];
    if let Some(x) = drain(0, &mut s.conns, &mut free, &mut s.rooms, &mut by_name, None, &js, &mut init, &s.poll, None, &mut ka) {
        handle(x, &mut s.conns, &mut free, &mut s.rooms, &mut by_name, None, &js, &mut init, &s.poll, None);
    }
    for i in 0..s.conns.len() {
        if s.conns[i].as_ref().map_or(false, |c| !c.out.is_empty()) {
            flush(&mut s.conns, i, &s.poll);
        }
    }
}

/// the tick's first part: inputs, the step (a rate-N room's first sub-step)
fn step(s: &mut Side) {
    let r = &mut s.rooms[0];
    if r.closed {
        return;
    }
    let cap = stream::test_cap();
    crate::session::play_inputs(r.room.w(&cap), &mut r.seats.w(&cap));
    r.room.w(&cap).step();
    crate::session::keys_from_room(&r.room, &mut r.seats.w(&cap));
}

/// a rate-N room's next owed sub-step, as the loop's wake (net.rs sub_step without the messages)
fn sub(s: &mut Side) {
    let r = &mut s.rooms[0];
    if r.closed || crate::tickrate::owed(&r.room).is_none() {
        return;
    }
    let cap = stream::test_cap();
    crate::session::play_inputs(r.room.w(&cap), &mut r.seats.w(&cap));
    r.room.w(&cap).step_sub();
    crate::session::keys_from_room(&r.room, &mut r.seats.w(&cap));
}

/// the comparable set; `n` the rate's sub-steps (queue lengths at 60 times n)
fn seen(s: &mut Side, n: usize) -> String {
    for (i, p) in s.pages.iter_mut().enumerate() {
        let mut b = [0u8; 65536];
        while let Ok(k) = p.read(&mut b) {
            if k == 0 {
                break;
            }
            s.got[i].extend_from_slice(&b[..k]);
        }
    }
    let r = &s.rooms[0];
    let mut o = format!("closed {} players {}\n", r.closed, r.room.players.iter().map(|p| format!("{}:{}:{}:{} ", p.id, p.team, p.name, p.ext.plus)).collect::<String>());
    for x in r.seats.iter() {
        o += &format!("seat {} q {} keys {} moving {:?} conn {:?}\n", x.pid, x.queue.len() / n.max(1), x.keys, x.moving, x.conn);
        if x.queue.len() % n != 0 {
            o += &format!("seat {} queue {} not whole ticks\n", x.pid, x.queue.len());
        }
    }
    for (i, c) in s.conns.iter().enumerate() {
        // (the text frames this page got, pongs aside: they carry the clock)
        let mut texts = vec![];
        let g = &s.got[i];
        let mut o2 = 0;
        while o2 + 2 <= g.len() {
            let op = g[o2] & 15;
            let (len, h) = match g[o2 + 1] & 127 {
                126 if o2 + 4 <= g.len() => (u16::from_be_bytes([g[o2 + 2], g[o2 + 3]]) as usize, 4),
                127 if o2 + 10 <= g.len() => (u64::from_be_bytes(g[o2 + 2..o2 + 10].try_into().unwrap()) as usize, 10),
                126 | 127 => break,
                l => (l as usize, 2),
            };
            if o2 + h + len > g.len() {
                break;
            }
            if op == 1 {
                let t = String::from_utf8_lossy(&g[o2 + h..o2 + h + len]).to_string();
                if !t.contains("\"pong\"") {
                    texts.push(t);
                }
            }
            if op == 8 {
                texts.push("close".into());
            }
            o2 += h + len;
        }
        match c {
            Some(c) => o += &format!("sock {i} closing {} room {} texts {:?}\n", c.closing, c.room.is_some(), texts),
            None => o += &format!("sock {i} gone texts {texts:?}\n"),
        }
    }
    o
}

/// (the head rule seen directly: between a tick's sub-steps a room does only physics and input, so an arrival taken
/// mid-tick changes none of this: who plays and on what team, names, plus, mutes, each seat's socket and move, each
/// socket's room and close, and what each page was sent. Only an input frame may go in there, into a seat's queue)
fn mid_digest(s: &mut Side) -> String {
    for (i, p) in s.pages.iter_mut().enumerate() {
        let mut b = [0u8; 65536];
        while let Ok(k) = p.read(&mut b) {
            if k == 0 {
                break;
            }
            s.got[i].extend_from_slice(&b[..k]);
        }
    }
    let r = &s.rooms[0];
    let mut o = format!("closed {} players {}", r.closed, r.room.players.iter().map(|p| format!("{}:{}:{}:{}:{} ", p.id, p.team, p.name, p.ext.plus, p.ext.muted_until)).collect::<String>());
    for x in r.seats.iter() {
        o += &format!("[seat {} conn {:?} moving {:?}] ", x.pid, x.conn, x.moving);
    }
    for (i, c) in s.conns.iter().enumerate() {
        // (the room's sockets: one in no room ends at once at every rate, class N, and is not the room's)
        if let Some(c) = c.as_ref().filter(|c| c.room.is_some()) {
            o += &format!("[sock {i} closing {} sent {}] ", c.closing, s.got[i].len() + c.out.len());
        }
    }
    o
}

thread_local! {
    /// (ticks where the room was closed with sub-steps owed: where the old `while owed` loop spun for ever)
    static SPUN: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    /// (joins fed to both rooms: the alphabet still has them)
    static JOINS_FED: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    /// (TT_FUZZ_TRACE=1: each arrival kept, with the phase it reached the N room at)
    static TRACE: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

/// (traces) what the comparison does not show: each socket's room, seat, closing, move wait, held join; each seat's
/// player, socket and move
fn deep(s: &Side) -> String {
    let mut o = String::new();
    for (i, c) in s.conns.iter().enumerate() {
        match c {
            Some(c) => o += &format!("[s{i} room {:?} seat {} closing {} mv {:?} twait {} held {} endq {}] ", c.room.as_ref().map(|r| r.i), c.seat, c.closing, c.mv_wait.map(|m| m.1), c.twait.is_some(), c.held, c.endq),
            None => o += &format!("[s{i} gone] "),
        }
    }
    for x in s.rooms[0].seats.iter() {
        o += &format!("<seat {} conn {:?} mv {:?} q {:?} next {} heard {} sat {} catch {} lead {} talked {}> ", x.pid, x.conn, x.moving, x.queue.iter().map(|q| (q.0.wire(), q.1)).collect::<Vec<_>>(), x.next_seq.wire(), x.last_heard.wire(), x.sat_out.wire(), x.catch_for.wire(), x.lead.wire(), x.talked);
    }
    o += &format!("players {}", s.rooms[0].room.players.iter().map(|p| format!("{}:{}:{} ", p.id, p.team, p.name)).collect::<String>());
    o
}

/// one seed's run; `drop`: arrivals left out, as (loop turn, index) (the minimiser's). The arrivals are drawn the same
/// whatever is left out (a left-out arrival still draws its numbers), so a smaller run is the same run with less in it
fn run(seed: u64, n: u32, ticks: u32, drop: &[(u32, usize)]) -> Result<u64, String> {
    let (mut a, mut b) = (side(), side());
    set_rate(&mut a, n);
    set_rate(&mut b, 1);
    let mut g = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut held = 0u64;
    let plant = stream::PLANT.with(|p| p.get());
    let trace = TRACE.with(|t| t.get());
    let (mut last_a, mut last_b) = (String::new(), String::new());
    for turn in 0..ticks {
        let tick = b.rooms[0].room.tick;
        let all = arrivals(&mut g, tick, n, b.conns.len());
        // (the N room: each arrival at a phase of the tick before; phase n is after its last sub-step, at the boundary.
        // Phases never go back down the list, so both rooms get the arrivals in one order, the list's: the N room's
        // only difference is WHEN (between which sub-steps) each one comes. TT_FUZZ_PLANT=5 leaves them unsorted, the
        // first harness's mistake: two arrivals swapped in the N room, which the comparison must catch)
        let mut phase: Vec<u32> = all.iter().map(|_| 1 + g.n(n as u64) as u32).collect();
        if plant != 5 {
            phase.sort();
        }
        let mut keep: Vec<bool> = (0..all.len()).map(|i| !drop.contains(&(turn, i))).collect();
        // (the one harness limit: a join after the room's close in the same turn. Held behind the close at N, it is
        // applied on the closed room, where join_ws_c opens a new room (or sends the page to the sibling): the same code
        // as a join after a close at 60, but the harness has one room and no BOX, and at 60 it saw the room closed and
        // made no join. So neither room gets it; a join in a turn before the close, or after it in a later turn (closed
        // in both: no join), stays)
        for i in 0..all.len() {
            if matches!(all[i], Arr::Net(11, ..)) && all[..i].iter().zip(&keep).any(|(y, &k)| k && matches!(y, Arr::Net(10, ..))) {
                keep[i] = false;
            }
        }
        for (i, x) in all.iter().enumerate() {
            if keep[i] && matches!(x, Arr::Net(11, ..)) {
                JOINS_FED.with(|j| j.set(j.get() + 1));
            }
        }
        if trace {
            for (i, x) in all.iter().enumerate().filter(|(i, _)| keep[*i]) {
                println!("TTTRACE turn {turn} tick {tick} #{i} phase {}/{n}: {}", phase[i], label(x));
            }
        }
        for k in 1..=n {
            for (i, x) in all.iter().enumerate() {
                if phase[i] == k && keep[i] {
                    let mid = !a.rooms[0].closed && crate::tickrate::mid_tick(&a.rooms[0].room);
                    let was = if mid { mid_digest(&mut a) } else { String::new() };
                    feed(&mut a, x, true);
                    if mid && !a.rooms[0].closed {
                        let now = mid_digest(&mut a);
                        if now != was {
                            return Err(format!("seed {seed} tick {tick}: an arrival taken mid-tick changed the room ({}):\nbefore {}\nafter  {}", label(x), was.chars().take(400).collect::<String>(), now.chars().take(400).collect::<String>()));
                        }
                    }
                    if trace {
                        println!("TTTRACE   N room took #{i} at phase {k}: mid-tick {} waiting {}", crate::tickrate::mid_tick(&a.rooms[0].room), a.rooms[0].stream.waiting());
                    }
                }
            }
            held += a.rooms[0].stream.waiting() as u64;
            if k < n {
                sub(&mut a);
            }
        }
        // (the tick's owed sub-steps: at most n - 1, as each sub-step moves `done` on by one toward sub_n. A closed room
        // steps no more (sub returns at once), so the loop ends there too: before, `while owed` spun for ever on a room
        // closed mid-tick, the run that never finished)
        if a.rooms[0].closed && crate::tickrate::owed(&a.rooms[0].room).is_some() {
            SPUN.with(|x| x.set(x.get() + 1));
        }
        for _ in 0..n {
            if a.rooms[0].closed || crate::tickrate::owed(&a.rooms[0].room).is_none() {
                break;
            }
            sub(&mut a);
        }
        if !a.rooms[0].closed && crate::tickrate::owed(&a.rooms[0].room).is_some() {
            return Err(format!("seed {seed} tick {tick}: sub-steps still owed after n"));
        }
        boundary(&mut a);
        for (i, x) in all.iter().enumerate() {
            if keep[i] {
                feed(&mut b, x, false);
            }
        }
        let (x, y) = (seen(&mut a, n as usize), seen(&mut b, 1));
        if trace {
            for (side, s, last) in [("N ", &a, &mut last_a), ("60", &b, &mut last_b)] {
                let d = deep(s);
                if d != *last {
                    println!("TTTRACE turn {turn} after boundary {side}: {d}");
                    *last = d;
                }
            }
        }
        if x != y {
            let at = x.lines().zip(y.lines()).find(|(p, q)| p != q).map(|(p, q)| format!("rate {}: {}\nrate 60:  {}", n * 60, p.chars().take(300).collect::<String>(), q.chars().take(300).collect::<String>())).unwrap_or_else(|| "line count".into());
            return Err(format!("seed {seed} tick {tick}:\n{at}"));
        }
        if a.rooms[0].stream.mid_b > 0 {
            return Err(format!("seed {seed} tick {tick}: {} non-input events consumed mid-tick", a.rooms[0].stream.mid_b));
        }
        step(&mut a);
        step(&mut b);
    }
    Ok(held)
}

/// a failing seed made smaller: each arrival left out while the run still fails; then its trace
fn smaller(seed: u64, n: u32, ticks: u32) -> String {
    let mut drop: Vec<(u32, usize)> = vec![];
    // (the arrivals, as drawn: re-drawn by a run with a trace off; at most 6 a turn)
    for turn in 0..ticks {
        for i in 0..6 {
            drop.push((turn, i));
            if run(seed, n, ticks, &drop).is_ok() {
                drop.pop();
            }
        }
    }
    TRACE.with(|t| t.set(true));
    let e = run(seed, n, ticks, &drop).err().unwrap_or_default();
    TRACE.with(|t| t.set(false));
    e
}

#[test]
fn tick_stream_fuzz_rates() {
    let seeds: u64 = std::env::var("TT_FUZZ_SEEDS").ok().and_then(|v| v.parse().ok()).unwrap_or(2000);
    let plant: u8 = std::env::var("TT_FUZZ_PLANT").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    stream::PLANT.with(|p| p.set(plant));
    // (TT_FUZZ_FROM: the first seed; TT_FUZZ_RATES: e.g. "2" for 120 only)
    let from: u64 = std::env::var("TT_FUZZ_FROM").ok().and_then(|v| v.parse().ok()).unwrap_or(0);
    let rates: Vec<u32> = std::env::var("TT_FUZZ_RATES").ok().map(|v| v.split(',').filter_map(|x| x.trim().parse().ok()).collect()).unwrap_or_else(|| vec![2, 3, 4]);
    let mut fails = 0;
    for n in rates {
        let (mut bad, mut held, mut first) = (0, 0u64, None);
        let t0 = std::time::Instant::now();
        for seed in from..from + seeds {
            match run(seed, n, 60, &[]) {
                Ok(h) => held += h,
                Err(e) => {
                    bad += 1;
                    if first.is_none() && std::env::var("TT_FUZZ_MIN").is_ok() {
                        println!("TTFUZZ MINIMISED (rate {}, seed {seed}):", n * 60);
                        println!("TTFUZZ MINIMISED END {}", smaller(seed, n, 60));
                    }
                    first.get_or_insert(e);
                }
            }
        }
        println!("TTFUZZ rate {}: {bad} of {seeds} seeds differ (plant {plant}); events waiting at consume points {held}; closed with sub-steps owed {} (the old loop's hang); joins fed {}; {:.1} ms a seed", n * 60, SPUN.with(|x| x.replace(0)), JOINS_FED.with(|x| x.replace(0)), t0.elapsed().as_secs_f64() * 1000.0 / seeds.max(1) as f64);
        if let Some(f) = first {
            println!("TTFUZZ FIRST {f}");
        }
        fails += bad;
    }
    stream::PLANT.with(|p| p.set(0));
    assert_eq!(fails, 0, "a rate-N room differs from the rate-60 room fed the same arrivals");
}
