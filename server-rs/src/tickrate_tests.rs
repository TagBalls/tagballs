//! tickrate.rs tests: the switch's values, the sub-steps' movement against 60, the touches of a tick, the wire
use super::*;
#[allow(unused_imports)] use crate::ticknum::{t::*, Num, Tick};
use crate::room::{Room, PHASE_PLAYING};
use crate::session::{keys_from_room, on_text, play_inputs, queue_input, Seat, TextCtx, View};
use serde_json::{json, Value};

/// a room from `map` as net.rs makes a custom game, private, with `people` seated and nobody else
fn made(map: &str, people: usize) -> (Room, Vec<Seat>) {
    made_as(map, people, true)
}
fn made_as(map: &str, people: usize, private: bool) -> (Room, Vec<Seat>) {
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{map}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = json!([]);
    base["isPrivate"] = json!(private);
    let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
    let mut seats = vec![];
    for j in 0..people {
        let id = room.join_seat(&format!("P{j}"), None, Some(1 + (j as u8 % 2)), Some(format!("k:{j}")), false, None, None, false).unwrap();
        seats.push(Seat::new(id, room.players[room.index_of(id).unwrap()].joined, Some(j)));
    }
    (room, seats)
}

/// through the countdown at 60, inputs none
fn to_play(room: &mut Room) {
    for _ in 0..2000 {
        if room.phase == PHASE_PLAYING {
            return;
        }
        room.step();
    }
    panic!("never playing");
}

/// one tick of `room` with ball `i`'s keys `keys` at every sub-step (no seats: the keys set as play_inputs would)
fn tick_keys(room: &mut Room, i: usize, keys: u32) {
    room.players[i].keys = keys;
    room.step();
    while owed(room).is_some() {
        room.players[i].keys = keys;
        room.step_sub();
    }
}

fn state(room: &Room, i: usize) -> (f64, f64, f64, f64) {
    let b = &room.sim.bodies[room.players[i].h as usize];
    (b.px, b.py, b.vx, b.vy)
}

/// One ball on an open map, keys right for 2 s then none for 1 s, at 60 and at n sub-steps (each solver option): the
/// position and speed after the drive and after the coast, against 60. Prints the table the state file quotes.
fn drive(n: u32, full: bool) -> [(f64, f64, f64, f64); 2] {
    let (mut room, _) = made("flat-ctf", 1);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full, snaps_sub: false });
    }
    let i = 0;
    // (somewhere open: the middle of the map, still)
    let (mut out, h) = ([(0.0, 0.0, 0.0, 0.0); 2], room.players[i].h);
    let (x0, y0) = (room.sim.bodies[h as usize].px, room.sim.bodies[h as usize].py);
    for _ in 0..120 {
        tick_keys(&mut room, i, 8);
    }
    let s = state(&room, i);
    out[0] = (s.0 - x0, s.1 - y0, s.2, s.3);
    for _ in 0..60 {
        tick_keys(&mut room, i, 0);
    }
    let s = state(&room, i);
    out[1] = (s.0 - x0, s.1 - y0, s.2, s.3);
    out
}

#[test]
fn movement_against_60() {
    let base = drive(1, false);
    for (n, full) in [(2, false), (3, false), (4, false), (2, true), (3, true), (4, true)] {
        let got = drive(n, full);
        for (k, what) in ["after 2 s of keys", "after 1 s more coasting"].iter().enumerate() {
            let (b, g) = (base[k], got[k]);
            let (db, dg) = (b.0.hypot(b.1), g.0.hypot(g.1));
            let (sb, sg) = (b.2.hypot(b.3), g.2.hypot(g.3));
            let dd = dg - db;
            let ds = sg - sb;
            println!("tickrate {} {} {what}: distance {:.4} against {:.4} tiles ({:+.4} tiles, {:+.3}%), speed {:.4} against {:.4} t/s ({:+.3}%)", n * 60, if full { "full" } else { "same" }, dg, db, dd, 100.0 * dd / db, sg, sb, if sb > 1e-9 { 100.0 * ds / sb } else { 0.0 });
            assert!(db > 1.0, "the ball moved at 60: {db}");
            assert!((dd / db).abs() < 0.01, "{n} {full} {what}: distance {dg} against {db}");
            if k == 0 {
                assert!((ds / sb).abs() < 0.005, "{n} {full} {what}: speed {sg} against {sb}");
            }
        }
    }
}

#[test]
fn values_allowed_and_refused() {
    assert_eq!(parse(&Value::Null), Ok(None));
    assert_eq!(parse(&json!(60)), Ok(None));
    assert_eq!(parse(&json!(120)), Ok(Some(Ask { n: 2, full: false, snaps_sub: true })));
    assert_eq!(parse(&json!(180)), Ok(Some(Ask { n: 3, full: false, snaps_sub: false })));
    assert_eq!(parse(&json!({"rate": 240, "solver": "full", "snaps": 240})), Ok(Some(Ask { n: 4, full: true, snaps_sub: true })));
    assert_eq!(parse(&json!({"rate": 120, "snaps": 60})), Ok(Some(Ask { n: 2, full: false, snaps_sub: false })));
    for bad in [json!(90), json!(144), json!(30), json!(0), json!(-120), json!(120.5), json!("120"), json!(true), json!({"rate": 100}), json!(4294967416u64), json!({"rate": 4294967476u64})] {
        assert_eq!(parse(&bad), Err("Tick rate is 60, 120, 180 or 240.".to_string()), "{bad}");
    }
    assert!(parse(&json!({"rate": 120, "solver": "fast"})).is_err());
    assert!(parse(&json!({"rate": 180, "snaps": 120})).is_err());
    // (solver sub-steps: the same work a tick, or 4 each)
    assert_eq!([1, 2, 3, 4].map(|n| solver_steps(n, false)), [4, 2, 2, 1]);
    assert_eq!([1, 2, 3, 4].map(|n| solver_steps(n, true)), [4, 4, 4, 4]);
    // (the sub-step damping slows over n sub-steps as one 60 Hz step does)
    for d in [0.0, 60.0 / 119.0, 2.0, 7.5] {
        for n in 2..=4 {
            let one = 1.0 / (1.0 + d / 60.0);
            let subs = (1.0 / (1.0 + crate::sim::sub_damping(d, n) / (60.0 * n as f64))).powi(n as i32);
            assert!((one - subs).abs() < 1e-12, "{d} {n}");
        }
    }
}

/// only at creation, only a plain private game: a public room's setup asking for it, or a Hangout's, gets 60; a
/// setup without it, or at 60, changes nothing
#[test]
fn only_private_and_only_at_creation() {
    let (mut room, _) = made("flat-ctf", 1);
    assert_eq!(from_setup(&mut room, &json!({})), Ok(None));
    assert_eq!(from_setup(&mut room, &json!({"tickRate": 60})), Ok(None));
    assert!(from_setup(&mut room, &json!({"tickRate": 90})).is_err());
    assert_eq!(from_setup(&mut room, &json!({"tickRate": 120, "hangout": true})), Ok(None));
    assert_eq!(room.sim.sub_n, 1);
    assert!(room.custom.rate.is_none());
    let (mut public, _) = made_as("flat-ctf", 1, false);
    assert_eq!(from_setup(&mut public, &json!({"tickRate": 120})), Ok(None));
    assert_eq!(public.sim.sub_n, 1);
    assert!(from_setup(&mut room, &json!({"tickRate": 240})).unwrap().is_some());
    assert_eq!((room.sim.sub_n, room.sim.opt.substeps), (4, 1));
    assert_eq!(room.custom_info(&json!({}), "local")["tickRate"], 240);
}

#[test]
fn at_most_rooms_most_test_rooms_a_process() {
    let mut held = vec![];
    while live() < ROOMS_MOST {
        let (mut room, _) = made("flat-ctf", 1);
        assert!(from_setup(&mut room, &json!({"tickRate": 180})).unwrap().is_some());
        held.push(room);
    }
    let (mut more, _) = made("flat-ctf", 1);
    assert_eq!(from_setup(&mut more, &json!({"tickRate": 180})), Err(BUSY.to_string()));
    assert_eq!(more.sim.sub_n, 1);
    let had = live();
    drop(held.pop());
    assert_eq!(live(), had - 1, "a room that goes frees its place");
    assert!(from_setup(&mut more, &json!({"tickRate": 180})).unwrap().is_some());
    assert_eq!(more.sim.sub_n, 3);
    // (a room's switch set again counts once)
    set_world(&mut more, Ask { n: 2, full: false, snaps_sub: false });
    assert_eq!(live(), had);
}

/// the hello: `tt` only in a room with sub-steps; the answer is today's otherwise
#[test]
fn hello_says_tt_only_in_a_switched_room() {
    let hello = |room: &mut Room, pid: u8, tt: bool| {
        let mut view = View::default();
        let (mut ping, mut wk) = (Default::default(), 0u64);
        let (clock, wt) = (|| 0.0, || None);
        let cx = TextCtx { name: "t", clock: &clock, wt: &wt };
        let m = if tt { json!({"t": "wire", "v": 4, "tt": 1}) } else { json!({"t": "wire", "v": 4}) };
        let a = on_text(&m, pid, &mut view, room, &mut ping, &mut wk, &cx);
        (view.tt, a)
    };
    let (mut room, seats) = made("flat-ctf", 1);
    let (t0, a0) = hello(&mut room, seats[0].pid, false);
    let (t1, a1) = hello(&mut room, seats[0].pid, true);
    assert!(!t0 && !t1 && a0 == a1, "a room without the switch answers as today");
    from_setup(&mut room, &json!({"tickRate": 120})).unwrap();
    let (t2, a2) = hello(&mut room, seats[0].pid, true);
    assert!(t2 && a2.unwrap().contains("\"tt\":1"));
}

/// A room without the switch: byte for byte what it was, tick for tick, with the sub-step calls made (step_sub, owed,
/// sub_snap: nothing), against an untouched twin. The keys-ahead control (keysahead::switch_off_sends_nothing_new)
/// compares the sockets' frames too, with this file's calls in the step.
#[test]
fn switch_off_is_today() {
    let (mut room, mut seats) = made("flat-ctf", 2);
    let (mut twin, mut twin_seats) = made("flat-ctf", 2);
    for t in 0..800u32 {
        for (j, (s, ts)) in seats.iter_mut().zip(twin_seats.iter_mut()).enumerate() {
            let keys = if (t / (7 + j as u32)) % 2 == 0 { 1 | 8 } else { 2 | 4 };
            queue_input(s, qn(t + 2), keys, room.tick);
            queue_input(ts, qn(t + 2), keys, twin.tick);
        }
        play_inputs(&mut room, &mut seats);
        room.step();
        assert!(owed(&room).is_none() && !room.step_sub());
        assert!(sub_snap(&room, seats[0].pid, 1).is_none());
        keys_from_room(&room, &mut seats);
        play_inputs(&mut twin, &mut twin_seats);
        twin.step();
        keys_from_room(&twin, &mut twin_seats);
        assert_eq!(room.body, twin.body, "tick {t}");
        assert_eq!(room.sim.steps, twin.sim.steps);
    }
    assert_eq!(room.sim.steps, 800);
}

/// A switched room: n sub-steps a tick, the tick counter once a tick, the rules once (the clock, the snapshot body
/// made once), inputs one a sub-step, a sub-step snapshot that reads back with every ball
#[test]
fn sub_steps_a_tick_and_inputs_a_sub_step() {
    for n in 2..=4u32 {
        let (mut room, mut seats) = made("flat-ctf", 2);
        set_world(&mut room, Ask { n, full: false, snaps_sub: true });
        let steps0 = room.sim.steps;
        let mut seq = 0;
        for t in 0..90u32 {
            for s in seats.iter_mut() {
                for k in 1..=n {
                    seq = t * n + k;
                    queue_input(s, qn(seq), if seq % 3 == 0 { 8 } else { 1 }, room.tick);
                }
            }
            play_inputs(&mut room, &mut seats);
            let tick = room.tick;
            room.step();
            assert_eq!(room.tick, tick + 1);
            for k in 1..n {
                assert_eq!(owed(&room), Some(k));
                let m = sub_snap(&room, seats[0].pid, k).unwrap();
                let (mt, mk, mn, balls) = decode(&m).unwrap();
                assert_eq!((mt, mk, mn, balls.len()), (room.tick, k, n, 2));
                play_inputs(&mut room, &mut seats);
                assert_eq!(room.step_sub(), k + 1 == n);
                assert_eq!(room.tick, tick + 1, "the tick counts once");
            }
            keys_from_room(&room, &mut seats);
            assert!(owed(&room).is_none());
        }
        assert_eq!(room.sim.steps - steps0, 90 * n as u64);
        // (inputs one a sub-step: every queued input played)
        assert!(seats.iter().all(|s| s.ack.wire() + n >= seq), "{n}: acks {:?} of {seq}", seats.iter().map(|s| s.ack.wire()).collect::<Vec<_>>());
    }
}

/// a bad sub-step frame is refused
#[test]
fn sub_snap_frames() {
    assert!(decode(&[BIN_SUB_SNAP, 1, 0, 0, 0, 0x12, 0]).is_some());
    assert!(decode(&[BIN_SUB_SNAP, 1, 0, 0, 0, 0x02, 0]).is_none(), "k 0");
    assert!(decode(&[BIN_SUB_SNAP, 1, 0, 0, 0, 0x22, 0]).is_none(), "k = n");
    assert!(decode(&[BIN_SUB_SNAP, 1, 0, 0, 0, 0x12, 1]).is_none(), "short");
    assert!(![2, crate::wire::BIN_SNAP_D, crate::wire::BIN_SNAP_S, crate::wire::BIN_SNAP_S2, crate::keysahead::BIN_KEYS_AHEAD].contains(&BIN_SUB_SNAP));
}

fn load(map: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{map}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap()
}

/// One tick as net.rs runs it (the main pass: play_inputs, step, keys_from_room; then sub_step for each owed: the same
/// three), with seat 0's n inputs of the tick queued first (`keys(k)`, k 1 to n): ball 0's keys and x speed after each
/// sub-step
fn net_tick(room: &mut Room, seats: &mut [Seat], seq: &mut u32, keys: impl Fn(u32) -> u32) -> Vec<(u32, f64)> {
    let n = room.sim.sub_n;
    for k in 1..=n {
        *seq += 1;
        queue_input(&mut seats[0], qn(*seq), keys(k), room.tick);
    }
    let i = room.index_of(seats[0].pid).unwrap();
    let mut out = vec![];
    play_inputs(room, seats);
    room.step();
    out.push((room.players[i].keys, state(room, i).2));
    keys_from_room(room, seats);
    while owed(room).is_some() {
        play_inputs(room, seats);
        room.step_sub();
        out.push((room.players[i].keys, state(room, i).2));
        keys_from_room(room, seats);
    }
    out
}

/// Fault (a) of the first cut: a key that changes between sub-steps. The arrows move the ball from the next sub-step;
/// every key is the ball's from then on, held into the next ticks until let go, and a key other than the arrows
/// pressed and let go inside one tick's later sub-steps is seen by the next tick's head once (the rules read keys once
/// a tick), then gone. Before the fix that press was lost (the head of the next tick saw nothing).
#[test]
fn a_key_between_sub_steps_counts_and_never_sticks() {
    let (mut room, mut seats) = made("flat-ctf", 1);
    to_play(&mut room);
    set_world(&mut room, Ask { n: 4, full: false, snaps_sub: false });
    // (numbers from 4: number t n + k belongs to sub-step k (the seat phase rule, session.rs play_number), so net_tick's
    // key k (1 to 4) plays at sub-step k - 1 of the tick it is sent for; numbered from 1, the first waited a sub-step)
    let mut seq = 3;
    net_tick(&mut room, &mut seats, &mut seq, |_| 0);
    let h = room.players[0].h;
    room.sim.set_velocity(h, 0.0, 0.0);
    let keys = |v: &[(u32, f64)]| v.iter().map(|x| x.0).collect::<Vec<_>>();
    // (Right and Space pressed at sub-step 2 of 4, let go at sub-step 3 of the next tick)
    let a = net_tick(&mut room, &mut seats, &mut seq, |k| if k >= 2 { 24 } else { 0 });
    assert_eq!(keys(&a), [0, 24, 24, 24]);
    // (the tick's snapshot reads the ball's keys: held)
    assert_eq!((room.players[0].keys, seats[0].keys & 0xffff), (24, 24));
    let b = net_tick(&mut room, &mut seats, &mut seq, |k| if k < 3 { 24 } else { 0 });
    assert_eq!(keys(&b), [24, 24, 0, 0]);
    let v: Vec<f64> = a.iter().chain(b.iter()).map(|x| x.1).collect();
    assert!(v[0].abs() < 1e-9, "no push before the press: {v:?}");
    for j in 1..6 {
        assert!(v[j] > v[j - 1], "pushed from the press's sub-step on: {v:?}");
    }
    assert!(v[6] < v[5] && v[7] < v[6], "no push after the release's sub-step: {v:?}");
    let c = net_tick(&mut room, &mut seats, &mut seq, |_| 0);
    assert_eq!(keys(&c), [0, 0, 0, 0], "nothing sticks");
    // (Space pressed at sub-step 2 and let go at 3 of one tick: the next tick's head sees it once)
    let d = net_tick(&mut room, &mut seats, &mut seq, |k| if k == 2 { 16 } else { 0 });
    assert_eq!(keys(&d), [0, 16, 0, 0]);
    let e = net_tick(&mut room, &mut seats, &mut seq, |_| 0);
    assert_eq!(keys(&e), [16, 0, 0, 0], "the press reaches the next tick's rules");
    assert_eq!(seats[0].keys & 0xffff, 0, "and is not the seat's keys after");
    let f = net_tick(&mut room, &mut seats, &mut seq, |_| 0);
    assert_eq!(keys(&f), [0, 0, 0, 0]);
    // (an arrow tapped inside a tick moved the ball at its sub-step and is not held over)
    let g = net_tick(&mut room, &mut seats, &mut seq, |k| if k == 2 { 8 } else { 0 });
    assert_eq!(keys(&g), [0, 8, 0, 0]);
    assert_eq!(keys(&net_tick(&mut room, &mut seats, &mut seq, |_| 0)), [0, 0, 0, 0]);
}

/// Fault (b): a gravity map's later sub-steps had no keys. The switch is refused on one (the room plays at 60), and
/// a test room admits no gravity map later; a room without the switch admits it as before
#[test]
fn gravity_maps_refused() {
    let (mut room, _) = made("bset-game-grav", 1);
    assert_eq!(from_setup(&mut room, &json!({"tickRate": 120})), Err(GRAVITY.to_string()));
    assert!(room.sim.sub_n == 1 && ask(&room).is_none());
    let grav = load("bset-game-grav");
    let (mut plain, _) = made("flat-ctf", 1);
    assert!(plain.custom_admit(&grav).is_ok());
    let (mut tr, _) = made("flat-ctf", 1);
    from_setup(&mut tr, &json!({"tickRate": 180})).unwrap();
    assert_eq!(tr.custom_admit(&grav), Err(GRAVITY));
}

/// A new map (change_map builds a new world at 60) keeps the room's sub-steps; one picked between sub-steps first
/// finishes the tick on the old world
#[test]
fn a_new_map_keeps_the_sub_steps() {
    for n in [2u32, 4] {
        let (mut room, mut seats) = made("flat-ctf", 2);
        from_setup(&mut room, &json!({"tickRate": n * 60})).unwrap();
        let id = room.custom_admit(&load("arrows-ctf")).unwrap();
        room.step();
        let between = owed(&room).is_some();
        room.change_map(&id);
        assert!(owed(&room).is_none(), "{n}: owed {between}");
        assert_eq!((room.sim.sub_n, room.sim.opt.dt, room.sim.opt.substeps), (n, 1.0 / (60.0 * n as f64), solver_steps(n, false)));
        let (steps, mut seq) = (room.sim.steps, 0);
        for _ in 0..30 {
            net_tick(&mut room, &mut seats, &mut seq, |_| 8);
        }
        assert_eq!(room.sim.steps - steps, 30 * n as u64);
    }
}

/// a gravity map that reaches a test room by any road other than custom_admit (a base list's next, the staff next-map
/// control, a vote: all change_map) is passed over: the room stays on its map, at its sub-steps
#[test]
fn a_gravity_map_from_a_list_or_staff_is_passed_over() {
    for n in [2u32, 4] {
        let (mut room, _) = made("flat-ctf", 1);
        // (in the catalog before the switch, as a base list's map is)
        let id = room.custom_admit(&load("bset-game-grav")).unwrap();
        let plain = room.custom_admit(&load("arrows-ctf")).unwrap();
        from_setup(&mut room, &json!({"tickRate": n * 60})).unwrap();
        let was = room.map_id();
        room.change_map(&id);
        assert_eq!((room.map_id(), room.sim.sub_n, room.grav.is_some()), (was.clone(), n, false), "{n}: gravity map passed over");
        room.change_map(&plain);
        assert!(room.map_id() != was && room.sim.sub_n == n, "{n}: a plain map still loads");
    }
    // (control: a room without the switch loads it)
    let (mut room, _) = made("flat-ctf", 1);
    let id = room.custom_admit(&load("bset-game-grav")).unwrap();
    room.change_map(&id);
    assert!(room.grav.is_some(), "a 60 room loads the gravity map");
}

/// two balls of the two teams meeting head on at the map's middle, ball 1 carrying team 1's flag; they start `gap` t
/// apart at `v` t/s each. (ball 1 popped, the ticks to it, the touch began after the tick's first sub-step, ball 0's
/// and ball 1's x speed 20 ticks on)
fn meet(n: u32, full: bool, gap: f64, v: f64, carry: bool) -> (bool, u32, bool, f64, f64) {
    let (mut room, _) = made("flat-ctf", 2);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full, snaps_sub: false });
    }
    let (mx, my) = ((room.flags[0].cx + room.flags[1].cx) / 2.0, (room.flags[0].cy + room.flags[1].cy) / 2.0);
    let r = room.radius_of(0);
    for (i, s) in [(0usize, -1.0), (1, 1.0)] {
        let h = room.players[i].h;
        room.sim.set_transform(h, mx + s * (r + gap / 2.0), my, 0.0);
        room.sim.set_velocity(h, -s * v, 0.0);
        room.players[i].shield_until = 0;
    }
    if carry {
        let fi = room.flags.iter().position(|f| f.team == room.players[0].team).unwrap();
        room.players[1].carrying = fi as i32;
        let id = room.players[1].id;
        room.carrier.push((fi as i32, id));
    }
    let (t0, id1) = (room.tick, room.players[1].id);
    let (mut popped, mut later) = (None, false);
    for _ in 0..20 {
        room.events.clear();
        room.players[0].keys = 0;
        room.step();
        let first = room.sim.touches.len();
        while owed(&room).is_some() {
            room.step_sub();
        }
        if popped.is_none() && room.events.iter().any(|e| matches!(e, crate::room::Event::Pop { id, .. } if *id == id1)) {
            popped = Some(room.tick - t0);
            later = first == 0 && !room.sim.touches.is_empty();
        }
    }
    let (s0, s1) = (state(&room, 0), state(&room, 1));
    (popped.is_some(), popped.unwrap_or(0), later, s0.2, s1.2)
}

/// Invariant 7: a touch that begins in a later sub-step (none at the tick's first) counts for that tick's rules: the
/// tag pops the flag carrier. With sub-steps the touch begins a tick sooner than at 60 (the world finds a new touch
/// one step after the balls overlap, and a sub-step is shorter); the control (keep_touches off) never pops
#[test]
fn a_touch_in_a_middle_sub_step_counts() {
    // (closing 30 t/s from 0.2 t apart)
    let base = meet(1, false, 0.2, 15.0, true);
    assert!(base.0, "60 pops: {base:?}");
    for (n, full) in [(2, false), (3, false), (4, false), (4, true)] {
        let m = meet(n, full, 0.2, 15.0, true);
        println!("tickrate touch: {} {}: popped {} after {} ticks (60: {}), begun after the first sub-step {}", n * 60, if full { "full" } else { "same" }, m.0, m.1, base.1, m.2);
        assert!(m.0 && m.2 && m.1 <= base.1 && m.1 + 1 >= base.1, "{n} {full}: {m:?} against 60 {base:?}");
    }
}

/// A wall bounce and a ball-to-ball hit at n sub-steps (solver same and full) against 60: printed for the state file,
/// held loosely (the bounce on the same tick, speeds after within 10%)
#[test]
fn bounce_and_hit_against_60() {
    let wall = |n: u32, full: bool| {
        let (mut room, _) = made("flat-ctf", 1);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full, snaps_sub: false });
        }
        // (Right held from the spawn into the wall: the tick it bounces and the rebound's speed, the most negative x
        // speed within 10 ticks)
        let (mut at, mut after) = (0, 0.0f64);
        for t in 1..=1200u32 {
            tick_keys(&mut room, 0, 8);
            let vx = state(&room, 0).2;
            if at == 0 && vx < 0.0 {
                at = t;
            }
            if at != 0 && t <= at + 10 {
                after = after.min(vx);
            }
        }
        (at, after)
    };
    let hit = |n: u32, full: bool| {
        let m = meet(n, full, 1.0, 6.0, false);
        (m.3, m.4)
    };
    let (w0, h0) = (wall(1, false), hit(1, false));
    println!("tickrate bounce: 60 wall bounce at tick {} speed 5 ticks after {:.4}; hit speeds 20 ticks on {:.4} {:.4}", w0.0, w0.1, h0.0, h0.1);
    assert!(w0.0 > 0, "the wall is met at 60");
    for (n, full) in [(2, false), (3, false), (4, false), (2, true), (3, true), (4, true)] {
        let (w, hh) = (wall(n, full), hit(n, full));
        let pct = |a: f64, b: f64| if b.abs() > 1e-9 { 100.0 * (a - b) / b.abs() } else { 0.0 };
        println!("tickrate bounce: {} {}: wall at tick {} ({:+}), speed after {:+.2}%; hit {:+.2}% {:+.2}%", n * 60, if full { "full" } else { "same" }, w.0, w.0 as i64 - w0.0 as i64, pct(w.1, w0.1), pct(hh.0, h0.0), pct(hh.1, h0.1));
        assert!((w.0 as i64 - w0.0 as i64).abs() <= 1, "{n} {full}: wall at {} against {}", w.0, w0.0);
        assert!(pct(w.1, w0.1).abs() < 10.0 && pct(hh.0, h0.0).abs() < 10.0 && pct(hh.1, h0.1).abs() < 10.0, "{n} {full}");
    }
}

/// Invariant 3: a page in a test room whose hello did not say `tt` is closed with a plain line (net.rs sub_step kicks
/// it with OLD_PAGE); one that said it, and any page in a room without the switch, stays
#[test]
fn an_old_page_is_closed_with_a_plain_line() {
    let hello = |room: &mut Room, pid: u8, tt: bool| {
        let mut view = View::default();
        let (mut ping, mut wk) = (Default::default(), 0u64);
        let (clock, wt) = (|| 0.0, || None);
        let cx = TextCtx { name: "t", clock: &clock, wt: &wt };
        let m = if tt { json!({"t": "wire", "v": 4, "tt": 1}) } else { json!({"t": "wire", "v": 4}) };
        on_text(&m, pid, &mut view, room, &mut ping, &mut wk, &cx);
        view
    };
    let (mut room, seats) = made("flat-ctf", 1);
    let v = hello(&mut room, seats[0].pid, false);
    assert!(!old_page(&room, &v), "a room without the switch closes nobody");
    from_setup(&mut room, &json!({"tickRate": 120})).unwrap();
    let old = hello(&mut room, seats[0].pid, false);
    let new = hello(&mut room, seats[0].pid, true);
    assert!(old_page(&room, &old) && !old_page(&room, &new));
    assert!(!OLD_PAGE.contains('\u{2014}') && OLD_PAGE.len() < 60 && OLD_PAGE.ends_with('.'));
    // (the grace: the page's first hello goes before its init tells it the rate; it says `tt` again a round trip later.
    // Closed after 45 ticks without it (net.rs counts once a tick), never with it)
    let g = TT_GRACE.wire();
    let mut late = hello(&mut room, seats[0].pid, false);
    let due: Vec<bool> = (0..=g).map(|_| old_page_due(&room, &mut late)).collect();
    assert!(due[..g as usize].iter().all(|d| !d) && due[g as usize], "closed after the grace, not before");
    let mut first = hello(&mut room, seats[0].pid, false);
    for _ in 0..g {
        assert!(!old_page_due(&room, &mut first));
    }
    let mut again = hello(&mut room, seats[0].pid, true);
    again.tt_wait = first.tt_wait;
    assert!((0..1000).all(|_| !old_page_due(&room, &mut again)), "said tt within the grace: never closed");
}

/// each ball's id, x, y, vx, vy as the room has it (predict.rs sub_rows' shape)
fn rows_of(room: &Room) -> Vec<f64> {
    let mut o = vec![];
    for p in &room.players {
        let b = room.sim.body(p.h);
        o.extend_from_slice(&[p.id as f64, b.px, b.py, b.vx, b.vy]);
    }
    o
}

/// the page's own ball's keys at sub-step `g` (counted from the start, n a tick): a key change every 7 sub-steps, so
/// most changes fall inside a tick; back and forth so it stays mid-map
fn own_keys(g: u32) -> u32 {
    [8, 8, 1, 4, 4, 2, 0, 8 | 1, 4 | 2][(g / 7) as usize % 9]
}

#[test]
fn pred_and_room_step_the_same_sub_steps() {
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = json!([]);
    base["isPrivate"] = json!(true);
    for (n, full) in [(1, false), (2, false), (3, false), (4, false), (2, true), (3, true), (4, true)] {
        let (mut room, _) = made("flat-ctf", 2);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full, snaps_sub: false });
        }
        let mut pred = crate::room::predict::Pred::open(&m, &base);
        pred.subs(n, full);
        for p in &room.players {
            pred.ball(p.id, p.team);
            let b = room.sim.body(p.h);
            pred.set(p.id, true, b.px, b.py, b.angle, b.vx, b.vy, b.w);
        }
        let (a, b) = (room.players[0].id, room.players[1].id);
        let mut steps = 0;
        for t in 0..600u32 {
            let other = [0, 2, 2, 1, 4, 8, 8][(t / 20) as usize % 7];
            room.players[0].keys = own_keys(t * n);
            room.players[1].keys = other;
            room.step();
            let mut srv = vec![rows_of(&room)];
            while let Some(k) = owed(&room) {
                room.players[0].keys = own_keys(t * n + k);
                room.players[1].keys = other;
                room.step_sub();
                srv.push(rows_of(&room));
            }
            pred.keys(a, own_keys(t * n), 0);
            pred.keys(b, other, 0);
            for k in 1..n {
                pred.sub_keys.push((a, k, own_keys(t * n + k)));
            }
            pred.step(room.tick, PHASE_PLAYING);
            // (two balls: a sub-step's block is 2 SUB_ROWs; at 60 the step's rows, id enabled x y angle vx vy .. as id x y vx vy)
            let got: Vec<Vec<f64>> = if n > 1 { pred.sub_out.chunks(2 * crate::room::predict::SUB_ROW).map(|c| c.to_vec()).collect() } else { vec![pred.out.chunks(crate::room::predict::ROW).flat_map(|r| [r[0], r[2], r[3], r[5], r[6]]).collect()] };
            assert_eq!(got.len(), srv.len(), "n {n} tick {t}: sub-steps");
            for (k, (g, s)) in got.iter().zip(&srv).enumerate() {
                let same = g.len() == s.len() && g.iter().zip(s).all(|(x, y)| x.to_bits() == y.to_bits());
                assert!(same, "n {n} full {full} tick {t} sub-step {k}: page {g:?} room {s:?}");
                steps += 1;
            }
        }
        let moved = rows_of(&room);
        println!("both ways n {n} full {full}: {steps} sub-steps equal; balls at {:.3},{:.3} and {:.3},{:.3}", moved[1], moved[2], moved[6], moved[7]);
    }
}

#[test]
fn a_between_ticks_message_moves_the_others() {
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = json!([]);
    base["isPrivate"] = json!(true);
    for (n, full) in [(2, false), (3, false), (4, false), (2, true), (4, true)] {
        let (mut room, _) = made("flat-ctf", 2);
        to_play(&mut room);
        set_world(&mut room, Ask { n, full, snaps_sub: true });
        let mut pred = crate::room::predict::Pred::open(&m, &base);
        pred.subs(n, full);
        for p in &room.players {
            pred.ball(p.id, p.team);
        }
        let (a, b, viewer) = (room.players[0].id, room.players[1].id, room.players[0].id);
        let (mut worst_on, mut worst_off, mut checked) = (0f64, 0f64, 0);
        let mut rec = vec![];
        for t in 0..240u32 {
            // (the last full snapshot: every ball where the room has it, the other's keys as the snapshot shows them)
            let full_rows: Vec<(u8, [f64; 7])> = room.players.iter().map(|p| { let s = room.sim.body(p.h); (p.id, [s.px, s.py, s.angle, s.vx, s.vy, s.w, p.keys as f64]) }).collect();
            // (the other ball's keys: the tick's head keys k0, which the page never hears, then k1 from sub-step 1 on)
            let (k0, k1) = ([0, 2, 8, 1][(t / 15) as usize % 4], [8, 4, 1, 2][(t / 15) as usize % 4]);
            room.players[0].keys = own_keys(t * n);
            room.players[1].keys = k0;
            room.step();
            let mut srv = vec![rows_of(&room)];
            let mut msgs = vec![sub_snap(&room, viewer, 1).expect("a message after sub-step 1")];
            while let Some(k) = owed(&room) {
                room.players[0].keys = own_keys(t * n + k);
                room.players[1].keys = k1;
                room.step_sub();
                srv.push(rows_of(&room));
                if let Some(m) = sub_snap(&room, viewer, k + 1) {
                    msgs.push(m);
                }
            }
            assert_eq!(msgs.len() as u32, n - 1, "n {n}: one message a later sub-step");
            if !full && t < 40 {
                let hex = |m: &Vec<u8>| m.iter().map(|x| format!("{x:02x}")).collect::<String>();
                rec.push(json!({ "tick": room.tick, "full": full_rows.iter().map(|(id, r)| json!([id, r[0], r[1], r[3], r[4]])).collect::<Vec<_>>(), "msgs": msgs.iter().map(hex).collect::<Vec<_>>(), "rows": srv }));
            }
            // (each message in turn the newest the page has: 0 is the control, none)
            for k in 0..n {
                for &(id, r) in &full_rows {
                    pred.set(id, true, r[0], r[1], r[2], r[3], r[4], r[5]);
                }
                pred.keys(a, own_keys(t * n), 0);
                // (the other's keys as the page has them: what it holds from sub-step 1 on, a change at the head unheard)
                pred.keys(b, k1, 0);
                for j in 1..n {
                    pred.sub_keys.push((a, j, own_keys(t * n + j)));
                }
                if k > 0 {
                    let (tick, kk, nn, balls) = decode(&msgs[k as usize - 1]).expect("a message read");
                    assert_eq!((tick, kk, nn), (room.tick, k, n));
                    for (id, v) in balls.into_iter().filter(|x| x.0 != viewer) {
                        // (the message itself is the other ball at sub-step k - 1)
                        let s = &srv[k as usize - 1][5..10];
                        assert_eq!(id as f64, s[0]);
                        worst_on = worst_on.max((0..4).map(|q| (v[q] as f64 - s[q + 1]).abs()).fold(0f64, f64::max));
                        pred.sub_sets.push((id, kk, v.map(|x| x as f64)));
                    }
                }
                pred.step(room.tick, PHASE_PLAYING);
                let blocks: Vec<&[f64]> = pred.sub_out.chunks(2 * crate::room::predict::SUB_ROW).collect();
                // (from the sub-step the message speaks of on: the other ball against the room)
                for j in k.max(1) as usize..n as usize {
                    let (g, s) = (&blocks[j][5..10], &srv[j][5..10]);
                    assert_eq!(g[0], s[0], "the other ball's row");
                    let e = (1..5).map(|q| (g[q] - s[q]).abs()).fold(0f64, f64::max);
                    if k > 0 {
                        worst_on = worst_on.max(e);
                        checked += 1;
                    } else {
                        worst_off = worst_off.max(e);
                    }
                }
            }
        }
        if let (Ok(f), false) = (std::env::var("TT_RECORD"), full) {
            let path = format!("{f}.{n}.json");
            std::fs::write(&path, serde_json::to_string(&json!({ "n": n, "viewer": viewer, "ticks": rec })).unwrap()).unwrap();
        }
        println!("n {n} full {full}: {checked} sub-steps with the message, worst {worst_on:.2e}; without it worst {worst_off:.2e}");
        assert!(worst_on < 1e-4, "n {n} full {full}: with the message the other ball is off by {worst_on}");
        assert!(worst_off > 1e-3, "n {n} full {full}: the control should lag, worst {worst_off}");
    }
}

/// A touch that begins in a middle sub-step reaches the page's knock and tag guesses on that tick (brief item 2,
/// worker 5): two balls closing at 30 t/s from gaps chosen so the touch begins in each sub-step of the tick, at 60 and
/// at n 2, 3 and 4 (solver same, and full at 4). The room (with the flag carrier, as meet) pops on tick P; the page's
/// predictor (predict.rs read, the touch row client.ts's guesses read) must say both balls' touch began on that same
/// tick, with the speeds it began at. Its sub-step begun (0-based) is printed; sub-step 2 of 4 (k 1) must be among them.
/// Control: read()'s old `t.0 == steps` filter misses every touch begun before the last sub-step
#[test]
fn a_touch_in_a_middle_sub_step_reaches_the_page() {
    let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = json!([]);
    base["isPrivate"] = json!(true);
    let mut seen: Vec<(u32, bool, u32)> = vec![];
    for (n, full) in [(1, false), (2, false), (3, false), (4, false), (4, true)] {
        for g in 0..24 {
            let gap = 0.05 + 0.025 * g as f64;
            let (mut room, _) = made("flat-ctf", 2);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full, snaps_sub: false });
            }
            let (mx, my) = ((room.flags[0].cx + room.flags[1].cx) / 2.0, (room.flags[0].cy + room.flags[1].cy) / 2.0);
            let r = room.radius_of(0);
            for (i, s) in [(0usize, -1.0), (1, 1.0)] {
                let h = room.players[i].h;
                room.sim.set_transform(h, mx + s * (r + gap / 2.0), my, 0.0);
                room.sim.set_velocity(h, -s * 15.0, 0.0);
                room.players[i].shield_until = 0;
            }
            let fi = room.flags.iter().position(|f| f.team == room.players[0].team).unwrap();
            room.players[1].carrying = fi as i32;
            let id1 = room.players[1].id;
            room.carrier.push((fi as i32, id1));
            let mut pred = crate::room::predict::Pred::open(&m, &base);
            pred.subs(n, full);
            for p in &room.players {
                pred.ball(p.id, p.team);
                let b = room.sim.body(p.h);
                pred.set(p.id, true, b.px, b.py, b.angle, b.vx, b.vy, b.w);
            }
            let (mut popped, mut flagged, mut begun) = (None, None, None);
            for t in 0..20u32 {
                room.events.clear();
                room.players[0].keys = 0;
                room.players[1].keys = 0;
                room.step();
                let mut k = 0;
                let mut at = if room.sim.touches.is_empty() { None } else { Some(0) };
                while owed(&room).is_some() {
                    room.step_sub();
                    k += 1;
                    if at.is_none() && !room.sim.touches.is_empty() {
                        at = Some(k);
                    }
                }
                if popped.is_none() && room.events.iter().any(|e| matches!(e, crate::room::Event::Pop { id, .. } if *id == id1)) {
                    popped = Some(t);
                    begun = at;
                }
                for p in &room.players {
                    pred.keys(p.id, 0, 0);
                }
                pred.step(room.tick, PHASE_PLAYING);
                let rows: Vec<&[f64]> = pred.out.chunks(crate::room::predict::ROW).take(2).collect();
                if flagged.is_none() && rows.iter().all(|r| r[11] == 1.0) {
                    flagged = Some(t);
                    let speed = rows[0][12].abs() + rows[1][12].abs();
                    assert!(speed > 1.0, "n {n} gap {gap}: the touch's speeds as it began, {speed}");
                }
            }
            let (Some(p), Some(k)) = (popped, begun) else { continue };
            println!("tickrate page touch: {} {} gap {gap:.3}: room pops tick {p}, touch begun in sub-step {} of {n}, page guesses on tick {flagged:?}", n * 60, if full { "full" } else { "same" }, k + 1);
            assert_eq!(flagged, Some(p), "n {n} full {full} gap {gap}: the page's touch row against the room's pop (sub-step {} of {n})", k + 1);
            seen.push((n, full, k));
        }
    }
    for (n, full) in [(2, false), (3, false), (4, false), (4, true)] {
        let ks: Vec<u32> = seen.iter().filter(|s| s.0 == n && s.1 == full).map(|s| s.2).collect();
        assert!((0..n).all(|k| ks.contains(&k)), "n {n} full {full}: every sub-step covered, got {ks:?}");
    }
}

#[test]
#[ignore]
fn cost_table() {
    let mut rows = vec![];
    for (n, full) in [(1, false), (2, false), (2, true), (3, false), (3, true), (4, false), (4, true)] {
        let mut runs = vec![];
        for run in 0..3u64 {
            let (mut room, _) = made("boost-ctf", 8);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full, snaps_sub: true });
            }
            let mut rng = 0x9e37_79b9_7f4a_7c15u64 ^ run;
            let mut next = |m: u64| {
                rng ^= rng << 13;
                rng ^= rng >> 7;
                rng ^= rng << 17;
                rng % m
            };
            let arrows = [0u32, 1, 2, 4, 8, 1 | 4, 1 | 8, 2 | 4, 2 | 8];
            let mut keys = [0u32; 8];
            let mut until = [0u32; 8];
            let t0 = std::time::Instant::now();
            for t in 0..1200u32 {
                for i in 0..8 {
                    if t >= until[i] {
                        keys[i] = arrows[next(arrows.len() as u64) as usize];
                        until[i] = t + 20 + next(26) as u32;
                    }
                    room.players[i].keys = keys[i];
                }
                room.step();
                while owed(&room).is_some() {
                    for i in 0..8 {
                        room.players[i].keys = keys[i];
                    }
                    room.step_sub();
                }
            }
            runs.push(t0.elapsed().as_secs_f64() * 1e6 / 1200.0);
        }
        runs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        let sub_bps = if n > 1 { (n as u64 - 1) * 60 * (7 + 17 * 8) } else { 0 };
        rows.push((n * 60, if full { "full" } else { "same" }, runs[1], runs[0], runs[2], sub_bps));
    }
    println!("COST rate solver median_us_per_tick min max sub_msg_bytes_per_s_per_player(snaps at rate, 8 balls)");
    for r in &rows {
        println!("COST {} {} {:.1} {:.1} {:.1} {}", r.0, r.1, r.2, r.3, r.4, r.5);
    }
}

/// What a link and a page do to the inputs before the measured key changes (page_lags)
#[derive(Clone, Copy, PartialEq, Debug)]
enum Upset {
    /// nothing: keys held 10 s, then the changes
    Steady,
    /// keys held 2 minutes first
    LongHold,
    /// the heartbeats sent from 5 s to 5.75 s lost (a run of loss: three in a row, a gap of 60 page ticks)
    Loss,
    /// from 5 s to 7 s every other message held back 3 ticks (others overtake it), and a key toggled in that time
    Reorder,
    /// a background tab: no frame from 5 s to 7 s, then frames again, each numbering at most 8 page ticks (client.ts)
    Pause,
    /// a stalled link: what the page sent from 5 s to 6 s comes in one burst at 6 s (a TCP retransmit)
    Stall,
    /// the page's numbering steps back 2 ticks at 5 s and forward 2 at 8 s (its clock trim, a resync)
    ClockStep,
}
const UPSETS: [Upset; 7] = [Upset::Steady, Upset::LongHold, Upset::Loss, Upset::Reorder, Upset::Pause, Upset::Stall, Upset::ClockStep];

/// One page in a room of n sub-steps a tick, as client.ts sends its inputs there: its 60 Hz input ticks numbered in
/// sub-steps (tickTrial.ts wireSeq: seq n + k), a key change sent at the sub-step it happens (ttSubs), a heartbeat when
/// 15 page ticks went by with nothing sent, the page LEAD ticks ahead of the room and each message ONE_WAY ticks on
/// the link. The room runs as net.rs does (play_inputs, then the step or sub-step, then keys_from_room). Keys Right
/// are held, then four changes a second apart (Left, Right, ...) at sub-steps 0, 1, 2, 3 of their tick (mod n), after
/// `u`. Each change's lateness in sub-steps: when the ball's keys show it, less when the room could first play it (its
/// arrival, or its number on the room's clock as it was set at the start, whichever is later). 0: no lag added.
fn page_lags(n: u32, u: Upset) -> Vec<i64> {
    const LEAD: u32 = 3;
    const ONE_WAY: u32 = 2;
    let (mut room, mut seats) = made("flat-ctf", 1);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full: false, snaps_sub: false });
    }
    let i = room.index_of(seats[0].pid).unwrap();
    let s = |sec: f64| (sec * 60.0 * n as f64).round() as u32;
    let (lead, d) = (LEAD * n, ONE_WAY * n);
    // (the room's clock: it plays number q at sub-step q - off, set by the first input heard)
    let mut off = None::<i64>;
    let t0 = s(if u == Upset::LongHold { 120.0 } else { 10.0 });
    // (the measured changes: page sub-step w where the keys change, their keys; the change j at sub-step j mod n)
    let at: Vec<(u32, u32)> = (0..4u32).map(|j| (t0 + s(j as f64) + (j % n), if j % 2 == 0 { 4 } else { 8 })).collect();
    let keys_at = |w: u32| -> u32 {
        let mut k = 8;
        for &(a, v) in &at {
            if w >= a {
                k = v;
            }
        }
        // (Reorder: Right and Up for a half second inside the upset)
        if u == Upset::Reorder && (s(5.5)..s(6.0)).contains(&w) {
            k = 9;
        }
        k
    };
    let shift = |w: u32| -> i64 { if u == Upset::ClockStep && (s(5.0)..s(8.0)).contains(&w) { -2 * n as i64 } else { 0 } };
    // (page: input ticks numbered (pt), the open tick's sub-steps done, the keys and tick last sent, frame budget)
    let (mut pt, mut done, mut sent, mut sent_t, mut budget) = (0u32, n, u32::MAX, 0u32, 8u32);
    // (link: arrival sub-step, send order, number, keys, the page sub-step it was made at)
    let mut wire: Vec<(u32, u32, u32, u32)> = vec![];
    let mut order = 0u32;
    let mut held = 0u32;
    let mut lags = vec![None::<i64>; at.len()];
    let mut due = vec![None::<i64>; at.len()];
    let end = at[3].0 + s(1.0);
    for w in 1..end {
        // (the page's frame at this sub-step: a 60 n Hz screen; none in a background tab)
        let paused = u == Upset::Pause && (s(5.0)..s(7.0)).contains(&w);
        if w % n == 0 {
            budget = 8;
        }
        if !paused {
            let tn = (w as i64 + lead as i64 + shift(w)).max(0) as u32;
            let keys = keys_at(w);
            let mut out = vec![];
            if pt == 0 {
                // (the page's first input tick is its clock's)
                pt = tn / n - 1;
            }
            while (pt + 1) * n <= tn && budget > 0 {
                pt += 1;
                budget -= 1;
                done = 1;
                if keys != sent || pt - sent_t >= 15 {
                    out.push((pt * n, keys));
                    sent = keys;
                    sent_t = pt;
                }
            }
            while done < n && pt * n + done <= tn {
                if keys != sent {
                    out.push((pt * n + done, keys));
                    sent = keys;
                    sent_t = pt;
                }
                done += 1;
            }
            for (q, k) in out {
                let mut arrive = w + d;
                if u == Upset::Loss && (s(5.0)..s(5.75)).contains(&w) && k == 8 && keys_at(w - 1) == 8 {
                    continue;
                }
                if u == Upset::Reorder && (s(5.0)..s(7.0)).contains(&w) {
                    held += 1;
                    if held % 2 == 1 {
                        arrive += 3 * n;
                    }
                }
                if u == Upset::Stall && (s(5.0)..s(6.0)).contains(&w) {
                    arrive = s(6.0);
                }
                for (j, &(a, v)) in at.iter().enumerate() {
                    if a == w && v == k {
                        due[j] = Some((arrive as i64).max(q as i64 - off.expect("clock set")));
                    }
                }
                order += 1;
                wire.push((arrive, order, q, k));
            }
        }
        wire.sort_by_key(|m| (m.0, m.1));
        let k = wire.iter().take_while(|m| m.0 <= w).count();
        for m in wire.drain(..k) {
            off.get_or_insert(m.2 as i64 - w as i64);
            queue_input(&mut seats[0], qn(m.2), m.3, room.tick);
        }
        play_inputs(&mut room, &mut seats);
        if owed(&room).is_some() {
            room.step_sub();
        } else {
            room.step();
        }
        keys_from_room(&mut room, &mut seats);
        for j in 0..at.len() {
            if lags[j].is_none() && w >= at[j].0 && (j == 0 || lags[j - 1].is_some()) && room.players[i].keys & 15 == at[j].1 {
                lags[j] = Some(w as i64 - due[j].expect("change sent"));
            }
        }
    }
    lags.iter().map(|l| l.unwrap_or(i64::MAX)).collect()
}

#[test]
fn key_changes_play_on_time_at_every_rate() {
    let mut base: Vec<f64> = vec![];
    let mut bad = vec![];
    for &u in &UPSETS {
        for &rate in &RATES {
            let n = rate / 60;
            let lags = page_lags(n, u);
            let ms: Vec<f64> = lags.iter().map(|&l| if l == i64::MAX { f64::INFINITY } else { l as f64 * 1000.0 / rate as f64 }).collect();
            let worst = ms.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
            println!("LAG {u:?} rate {rate}: sub-steps late {lags:?}, ms {:?}, worst {worst:.1} ms", ms.iter().map(|m| format!("{m:.1}")).collect::<Vec<_>>());
            if n == 1 {
                base = ms.clone();
            }
            let step = 1000.0 / rate as f64;
            let b = base.iter().cloned().fold(f64::NEG_INFINITY, f64::max).max(0.0);
            if !(worst <= b + step + 1e-6) || ((u == Upset::Steady || u == Upset::LongHold) && worst > 0.0) {
                bad.push(format!("{u:?} at {rate}: {worst:.1} ms against {b:.1} at 60"));
            }
        }
    }
    assert!(bad.is_empty(), "key changes play late: {bad:?}");
}

#[test]
fn magnet_pull_same_at_every_rate() {
    let def = json!({ "mode": "ctf", "tiles": ["##########", "#........#", "#........#", "#........#", "##########"], "objects": [
        { "id": "m", "kind": "magnet", "x": 6, "y": 1.5, "w": 2 }
    ] });
    let mut base = 0.0;
    for &rate in &RATES {
        let n = rate / 60;
        let mut vy = [0.0; 2];
        for (j, on) in [false, true].into_iter().enumerate() {
            let (mut room, _) = made("flat-ctf", 1);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            }
            room.sim.magnets = if on { crate::freeobjs::Magnets::of(crate::freeobjs::index(&def).as_ref()) } else { None };
            let h = room.players[0].h;
            room.sim.set_transform(h, 6.0, 2.8, 0.0);
            room.sim.set_velocity(h, 0.0, 0.0);
            for _ in 0..6 {
                tick_keys(&mut room, 0, 0);
            }
            vy[j] = state(&room, 0).3;
        }
        let pull = vy[0] - vy[1];
        if n == 1 {
            base = pull;
        }
        println!("MAGNET rate {rate}: pull after 6 ticks {pull:.5} t/s, {:.4} x the 60 room's", pull / base);
        assert!(base > 0.01, "the magnet pulls at 60: {base}");
        assert!((pull / base - 1.0).abs() < 0.02, "rate {rate}: pull {pull} against {base} at 60");
    }
}

// ===== round 3: the two R2 blockers, kept at every rate

/// An Eggball throw waits for its tick's input number (blocker 1). The page sends the input number of the tick's head
/// (client.ts eggThrew, ttWire), the room compares it with the number it last played (egg_ack) through
/// ticknum::throw_waits, which Dodgeball (dodge.rs) and Dungeon (dungeon.rs) call the same way. The room has played the
/// page's tick 1000 to its last sub-step; throws on ticks 1004 and 1020 (inside the 30 tick window) wait, then go once
/// their number is played; one 31 ticks on is thrown at once as at 60.
#[test]
fn a_throw_waits_for_its_input_tick_at_every_rate() {
    let mut bad = vec![];
    for &rate in &RATES {
        let r = crate::ticknum::Rate::of(rate / 60);
        let tk = Tick::from_wire;
        for (ahead, want_wait) in [(4u32, true), (20, true), (31, false)] {
            let (mut room, seats) = made("egg-bank", 1);
            to_play(&mut room);
            if r.n() > 1 {
                set_world(&mut room, Ask { n: r.n(), full: false, snaps_sub: false });
            }
            assert_eq!(crate::ticknum::rate(&room).n(), r.n());
            let id = seats[0].pid;
            assert!(room.eggs.egg.is_some(), "an egg on egg-bank");
            room.eggs.egg.as_mut().unwrap().st.holder = id;
            room.egg_ack(id, r.at(tk(1000), r.n() - 1));
            room.egg_want_throw(id, 1.0, 0.0, r.nums(tk(1000 + ahead)));
            room.egg_before_step();
            let waits = |room: &Room| room.eggs.egg.as_ref().map_or(false, |e| e.wants.iter().any(|w| w.0 == id));
            let w = waits(&room);
            // (and the shared check Dodgeball and Dungeon use, on the same numbers)
            let shared = crate::ticknum::throw_waits(r.nums(tk(1000 + ahead)), r.at(tk(1000), r.n() - 1), r);
            println!("THROW rate {rate}: {ahead} ticks ahead: {}", if w { "waits" } else { "thrown at once" });
            if w != want_wait || shared != want_wait {
                bad.push(format!("{rate} {ahead} ahead: waits {w} (shared {shared}), want {want_wait}"));
            }
            if want_wait {
                room.egg_ack(id, r.nums(tk(1000 + ahead)));
                room.egg_before_step();
                if waits(&room) {
                    bad.push(format!("{rate} {ahead} ahead: still waits once its number is played"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "{bad:?}");
}

/// A page and link for min_ping_lags: one change of keys at a sub-step phase after 10 s, sent at once, 2 ticks one way.
/// Its lateness in sub-steps: when the ball's keys show it, less max(arrival, its number on the room's clock)
fn min_ping_lag(n: u32, minping: Option<(f64, f64)>) -> i64 {
    let (mut room, mut seats) = made("flat-ctf", 1);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full: false, snaps_sub: false });
    }
    let i = room.index_of(seats[0].pid).unwrap();
    if let Some((floor, rtt)) = minping {
        room.set_min_ping(floor);
        room.hold_plan(i, Some(rtt), true);
    }
    let (lead, d) = (3 * n, 2 * n);
    let change = 600 * n + 1 % n;
    let keys_at = |w: u32| if w >= change { 4 } else { 8 };
    let (mut pt, mut done, mut sent, mut sent_t) = (0u32, n, u32::MAX, 0u32);
    let mut wire: Vec<(u32, u32, u32)> = vec![];
    let (mut off, mut due) = (None::<i64>, None::<i64>);
    for w in 1..change + 120 * n {
        let tn = w + lead;
        let keys = keys_at(w);
        let mut out = vec![];
        if pt == 0 {
            pt = tn / n - 1;
        }
        while (pt + 1) * n <= tn {
            pt += 1;
            done = 1;
            if keys != sent || pt - sent_t >= 15 {
                out.push((pt * n, keys));
                (sent, sent_t) = (keys, pt);
            }
        }
        while done < n && pt * n + done <= tn {
            if keys != sent {
                out.push((pt * n + done, keys));
                (sent, sent_t) = (keys, pt);
            }
            done += 1;
        }
        for (q, k) in out {
            if w == change && k == 4 {
                due = Some(((w + d) as i64).max(q as i64 - off.expect("clock set")));
            }
            wire.push((w + d, q, k));
        }
        let k = wire.iter().take_while(|m| m.0 <= w).count();
        for m in wire.drain(..k) {
            off.get_or_insert(m.1 as i64 - w as i64);
            queue_input(&mut seats[0], qn(m.1), m.2, room.tick);
        }
        play_inputs(&mut room, &mut seats);
        if owed(&room).is_some() {
            room.step_sub();
        } else {
            room.step();
        }
        keys_from_room(&mut room, &mut seats);
        if w >= change && room.players[i].keys & 15 == 4 {
            return w as i64 - due.expect("change sent");
        }
    }
    i64::MAX
}

/// A minimum ping holds the same wall time at every rate (blocker 2): floor 250 ms, round trip 50 ms is 12 ticks, 200 ms;
/// minping.rs holds rate.nums(12 ticks) input numbers, one played a sub-step. It held 12 sub-steps (200/100/66.7/50 ms).
#[test]
fn a_min_ping_hold_is_the_same_wall_time_at_every_rate() {
    let mut bad = vec![];
    for &rate in &RATES {
        let n = rate / 60;
        let (base, held) = (min_ping_lag(n, None), min_ping_lag(n, Some((250.0, 50.0))));
        let add_ms = (held - base) as f64 * 1000.0 / rate as f64;
        println!("HOLD rate {rate}: base {base} held {held} sub-steps: the hold adds {add_ms:.1} ms (want 200.0)");
        if base == i64::MAX || held == i64::MAX || (add_ms - 200.0).abs() > 1000.0 / rate as f64 + 1e-9 {
            bad.push(format!("{rate}: {add_ms:.1} ms"));
        }
    }
    assert!(bad.is_empty(), "min ping hold not 200 ms: {bad:?}");
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Case {
    /// nothing
    Steady,
    /// the loop stalled 20, 50, 100 ms at 5 s (a carry write, a page of other rooms, a loaded box), then runs as net.rs
    Stall20,
    Stall50,
    Stall100,
    /// 400 ms: past 250 ms behind after a pass the loop's clock steps (net.rs), those ticks never run
    Stall400,
    /// from 5 s to 7 s every sub-step wake slips past the next head (a slow tick, timer slack): owed ones run there
    LateWakes,
    /// a background tab: no frame from 5 s to 7 s, then at most 8 page ticks a frame (client.ts)
    BgTab,
    /// heartbeats from 5 s to 5.75 s lost
    Loss,
    /// every other message 3 ticks late from 5 s to 7 s
    Reorder,
    /// the link holds what the page sent from 5 s to 6 s, then gives it in one burst
    LinkStall,
    /// the page's numbering steps back 2 ticks at 5 s, forward again at 8 s
    ClockStep,
    /// the socket drops at 5 s, the page is back on a new seat 0.5 s later (messages in flight lost)
    Rejoin,
    /// the game carried across a restart at 5 s: a new room at the same rate from World's setup, new seats, 0.5 s gap
    Carried,
    /// the player's first input at 5 s and one sub-step (between sub-steps of the room's tick)
    JoinMid,
    /// the measured changes start 0.5 s after the first input (the first second of a game)
    FirstSecond,
    /// a map change between sub-steps at 5 s (nextgame before_new_world: owed sub-steps with no inputs)
    MapChange,
    /// the game over's still field from 5 s to 7 s (a tick with no sub-step)
    StillField,
}
const CASES: [Case; 17] = [Case::Steady, Case::Stall20, Case::Stall50, Case::Stall100, Case::Stall400, Case::LateWakes, Case::BgTab, Case::Loss, Case::Reorder, Case::LinkStall, Case::ClockStep, Case::Rejoin, Case::Carried, Case::JoinMid, Case::FirstSecond, Case::MapChange, Case::StillField];

/// how the loop runs a room's sub-steps still owed when a tick's head is due: Net as net.rs runs them now (each through
/// sub_step: its own play_inputs), Bare as R3's net.rs did (Room::step ran them with no inputs; the probe's loop)
#[derive(Clone, Copy, PartialEq, Debug)]
enum Order {
    Net,
    Bare,
}

/// One page and one room driven as net.rs's loop drives it, wall time in sub-steps w (1/(60 n) s): the sub-step wake
/// (one owed sub-step a pass when due: play_inputs, step_sub), then the ticks due, up to 5 a pass (Order's owed
/// sub-steps, then play_inputs and the head), the clock stepped when still over 250 ms behind; passes until nothing is
/// due. The page as page_lags: numbered in sub-steps, LEAD ticks ahead, ONE_WAY ticks on the link, heartbeat each 15
/// ticks, a change sent at the sub-step it happens. Measured: 61 key changes a second apart from t0 (10 s; 0.5 s after
/// the first input for FirstSecond), each at sub-step j mod n of its tick; each one's lateness in sub-steps (seen in
/// the room less when the room could first play it). Also returns the sub-steps the room ran with no inputs of their own.
fn case_lags(n: u32, c: Case, order: Order) -> (Vec<i64>, u64) {
    const LEAD: u32 = 3;
    const ONE_WAY: u32 = 2;
    let fresh = || {
        let (mut room, seats) = made("flat-ctf", 1);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        }
        (room, seats)
    };
    let (mut room, mut seats) = fresh();
    let mut unfed_gone = 0u64;
    let s = |sec: f64| (sec * 60.0 * n as f64).round() as u32;
    let (lead, d) = (LEAD * n, ONE_WAY * n);
    let first_w = if c == Case::JoinMid { s(5.0) + 1 } else { 1 };
    let t0 = if c == Case::FirstSecond { first_w + d + s(0.5) } else { s(10.0) };
    let at: Vec<(u32, u32)> = (0..61u32).map(|j| (t0 + s(j as f64) + (j % n), if j % 2 == 0 { 4 } else { 8 })).collect();
    let keys_at = |w: u32| -> u32 {
        let mut k = 8;
        for &(a, v) in &at {
            if w >= a {
                k = v;
            }
        }
        if c == Case::Reorder && (s(5.5)..s(6.0)).contains(&w) {
            k = 9;
        }
        k
    };
    let in5 = |w: u32, b: f64| (s(5.0)..s(b)).contains(&w);
    let shift = |w: u32| -> i64 { if c == Case::ClockStep && in5(w, 8.0) { -2 * n as i64 } else { 0 } };
    let stall = match c {
        Case::Stall20 => s(0.02),
        Case::Stall50 => s(0.05),
        Case::Stall100 => s(0.1),
        Case::Stall400 => s(0.4),
        _ => 0,
    };
    let (mut pt, mut done, mut sent, mut sent_t, mut budget) = (0u32, n, u32::MAX, 0u32, 8u32);
    let mut wire: Vec<(u32, u32, u32, u32)> = vec![];
    let mut order_no = 0u32;
    let mut held = 0u32;
    let mut off = None::<i64>;
    let mut lags = vec![None::<i64>; at.len()];
    let mut due = vec![None::<i64>; at.len()];
    let mut next_head: Option<u32> = None;
    let mut map_changed = false;
    let end = at[at.len() - 1].0 + s(1.0);
    let sub = |room: &mut Room, seats: &mut Vec<Seat>| {
        play_inputs(room, seats);
        room.step_sub();
        keys_from_room(room, seats);
    };
    for w in 1..end {
        // (seat lifecycle at 5 s: a new seat, or a new room and seat; the link's messages in flight lost)
        if w == s(5.0) && (c == Case::Rejoin || c == Case::Carried) {
            if c == Case::Carried {
                unfed_gone += room.custom.rate.as_ref().map_or(0, |r| r.unfed_all);
                let (r2, s2) = fresh();
                room = r2;
                seats = s2;
            } else {
                let pid = seats[0].pid;
                seats[0] = Seat::new(pid, room.players[room.index_of(pid).unwrap()].joined, Some(0));
            }
            off = None;
            wire.clear();
        }
        let gone = (c == Case::Rejoin || c == Case::Carried) && in5(w, 5.5);
        let paused = (c == Case::BgTab && in5(w, 7.0)) || w < first_w || gone;
        if w % n == 0 {
            budget = 8;
        }
        if gone {
            sent = u32::MAX;
        }
        if !paused {
            let tn = (w as i64 + lead as i64 + shift(w)).max(0) as u32;
            let keys = keys_at(w);
            let mut out = vec![];
            if pt == 0 {
                pt = tn / n - 1;
            }
            while (pt + 1) * n <= tn && budget > 0 {
                pt += 1;
                budget -= 1;
                done = 1;
                if keys != sent || pt - sent_t >= 15 {
                    out.push((pt * n, keys));
                    sent = keys;
                    sent_t = pt;
                }
            }
            while done < n && pt * n + done <= tn {
                if keys != sent {
                    out.push((pt * n + done, keys));
                    sent = keys;
                    sent_t = pt;
                }
                done += 1;
            }
            for (q, k) in out {
                let mut arrive = w + d;
                if c == Case::Loss && in5(w, 5.75) && k == 8 && keys_at(w - 1) == 8 {
                    continue;
                }
                if c == Case::Reorder && in5(w, 7.0) {
                    held += 1;
                    if held % 2 == 1 {
                        arrive += 3 * n;
                    }
                }
                if c == Case::LinkStall && in5(w, 6.0) {
                    arrive = s(6.0);
                }
                order_no += 1;
                wire.push((arrive, order_no, q, k));
                for (j, &(a, v)) in at.iter().enumerate() {
                    if a == w && v == k {
                        // (the room's clock for this page: set by the first message heard; one still in flight
                        // (FirstSecond's first change, JoinMid) counts from its own arrival)
                        due[j] = Some((arrive as i64).max(off.map_or(arrive as i64, |o| q as i64 - o)));
                    }
                }
            }
        }
        // (the loop does nothing while it stalls: the link's messages wait in the socket)
        if stall > 0 && (s(5.0)..s(5.0) + stall).contains(&w) {
            continue;
        }
        wire.sort_by_key(|m| (m.0, m.1));
        let k = wire.iter().take_while(|m| m.0 <= w).count();
        for m in wire.drain(..k) {
            off.get_or_insert(m.2 as i64 - w as i64);
            queue_input(&mut seats[0], qn(m.2), m.3, room.tick);
        }
        if c == Case::StillField {
            if w == s(5.0) {
                room.phase = crate::room::PHASE_ENDED;
            } else if w == s(7.0) {
                room.phase = PHASE_PLAYING;
            }
        }
        let late_wakes = c == Case::LateWakes && in5(w, 7.0);
        let mut nh = *next_head.get_or_insert(w);
        loop {
            let mut did = false;
            if let Some(kk) = owed(&room) {
                if nh - n + kk <= w && !late_wakes {
                    sub(&mut room, &mut seats);
                    did = true;
                }
            }
            let mut cnt = 0;
            while w >= nh && cnt < 5 {
                if order == Order::Net {
                    while owed(&room).is_some() {
                        sub(&mut room, &mut seats);
                    }
                }
                play_inputs(&mut room, &mut seats);
                room.step();
                keys_from_room(&mut room, &mut seats);
                nh += n;
                cnt += 1;
                did = true;
            }
            // (net.rs: over 250 ms behind after a pass, next = now + TICK)
            if w > nh && w - nh > 15 * n {
                nh = w + n;
            }
            if !did {
                break;
            }
        }
        next_head = Some(nh);
        if c == Case::MapChange && !map_changed && w >= s(5.0) && owed(&room).is_some() {
            before_new_world(&mut room);
            map_changed = true;
        }
        let i = room.index_of(seats[0].pid).unwrap();
        for j in 0..at.len() {
            if lags[j].is_none() && w >= at[j].0 && (j == 0 || lags[j - 1].is_some()) && room.players[i].keys & 15 == at[j].1 {
                lags[j] = Some(w as i64 - due[j].expect("change sent"));
            }
        }
    }
    let unfed = unfed_gone + room.custom.rate.as_ref().map_or(0, |r| r.unfed_all);
    (lags.iter().map(|l| l.unwrap_or(i64::MAX)).collect(), unfed)
}

#[test]
fn every_way_to_fall_behind_plays_on_time_at_every_rate() {
    let mut bad = vec![];
    for &order in &[Order::Net, Order::Bare] {
        for &c in &CASES {
            let mut base: Vec<f64> = vec![];
            for &rate in &RATES {
                let n = rate / 60;
                let (lags, unfed) = case_lags(n, c, order);
                let ms: Vec<f64> = lags.iter().map(|&l| if l == i64::MAX { f64::INFINITY } else { l as f64 * 1000.0 / rate as f64 }).collect();
                if n == 1 {
                    base = ms.clone();
                }
                let step = 1000.0 / rate as f64;
                let extra = ms.iter().zip(&base).map(|(m, b)| m - b).fold(f64::NEG_INFINITY, f64::max);
                let worst = ms.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
                let last = ms[ms.len() - 1] - base[base.len() - 1];
                println!("CASE {order:?} {c:?} rate {rate}: worst {worst:.1} ms, most over 60 {extra:.1} ms, at 70 s over 60 {last:.1} ms, sub-steps with no inputs of their own {unfed}");
                if !(extra <= step + 1e-6) || (c == Case::Steady && worst > 0.0) {
                    bad.push(format!("{order:?} {c:?} at {rate}: {extra:.1} ms over 60"));
                }
                if order == Order::Net && unfed > 0 && !matches!(c, Case::MapChange | Case::StillField) {
                    bad.push(format!("Net {c:?} at {rate}: {unfed} sub-steps ran with no inputs of their own"));
                }
            }
        }
    }
    assert!(bad.is_empty(), "input delay over 60's: {bad:?}");
}

#[test]
fn numbers_played_equal_sub_steps_after_a_stall() {
    let mut bad = vec![];
    for &rate in &RATES {
        let n = rate / 60;
        let (mut room, mut seats) = made("flat-ctf", 1);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        }
        let fed = std::cell::Cell::new(0u32);
        let feed = |seats: &mut Vec<Seat>, tick: u32| {
            let want = seats[0].next_seq.wire().max(1) + 3 * n;
            while fed.get() < want {
                fed.set(fed.get() + 1);
                queue_input(&mut seats[0], qn(fed.get()), 8, tick);
            }
        };
        let mut subs = 0u32;
        let step_head = |room: &mut Room, seats: &mut Vec<Seat>, subs: &mut u32| {
            let owed_before = owed(room).map_or(0, |kk| n - kk);
            feed(seats, room.tick);
            play_inputs(room, seats);
            room.step();
            keys_from_room(room, seats);
            *subs += owed_before + 1;
        };
        let step_one_sub = |room: &mut Room, seats: &mut Vec<Seat>, subs: &mut u32| {
            feed(seats, room.tick);
            play_inputs(room, seats);
            room.step_sub();
            keys_from_room(room, seats);
            *subs += 1;
        };
        for _ in 0..60 {
            step_head(&mut room, &mut seats, &mut subs);
            while owed(&room).is_some() {
                step_one_sub(&mut room, &mut seats, &mut subs);
            }
        }
        let first = seats[0].next_seq.wire() as i64 - subs as i64;
        step_head(&mut room, &mut seats, &mut subs);
        if owed(&room).is_some() {
            step_one_sub(&mut room, &mut seats, &mut subs);
        }
        for _ in 0..5 {
            step_head(&mut room, &mut seats, &mut subs);
        }
        while owed(&room).is_some() {
            step_one_sub(&mut room, &mut seats, &mut subs);
        }
        // (the made-up numbers are played at the next play_inputs: one more sub-step on time)
        step_head(&mut room, &mut seats, &mut subs);
        let behind = subs as i64 - (seats[0].next_seq.wire() as i64 - first);
        println!("NUMS rate {rate}: after a 100 ms stall the seat played {behind} numbers fewer than the room ran sub-steps");
        if behind != 0 {
            bad.push(format!("{rate}: {behind}"));
        }
    }
    assert!(bad.is_empty(), "seat numbers fall behind the room's sub-steps: {bad:?}");
}

#[test]
fn an_old_page_is_closed_within_one_second_at_every_rate() {
    let mut bad = vec![];
    let mut seen = vec![];
    for &rate in &[120u32, 180, 240] {
        let (mut room, seats) = made("flat-ctf", 1);
        from_setup(&mut room, &json!({"tickRate": rate})).unwrap();
        let mut view = View::default();
        let (mut ping, mut wk) = (Default::default(), 0u64);
        let (clock, wt) = (|| 0.0, || None);
        let cx = TextCtx { name: "t", clock: &clock, wt: &wt };
        on_text(&json!({"t": "wire", "v": 4}), seats[0].pid, &mut view, &mut room, &mut ping, &mut wk, &cx);
        assert!(old_page(&room, &view));
        let mut ticks = 0u32;
        loop {
            ticks += 1;
            if old_page_due(&room, &mut view) {
                break;
            }
            assert!(ticks < 10_000);
        }
        let ms = ticks as f64 * 1000.0 / 60.0;
        println!("OLDPAGE rate {rate}: closed after {ticks} ticks, {ms:.0} ms");
        seen.push(ticks);
        if ms > 1000.0 {
            bad.push(format!("{rate}: {ms:.0} ms"));
        }
    }
    assert!(bad.is_empty() && seen.iter().all(|&t| t == seen[0]), "old page kept past 1 s or not the same at every rate: {bad:?} {seen:?}");
}

/// net.rs's tick pass runs a test room's owed sub-steps through sub_step (each its own play_inputs) before the tick's
/// head (step_sim), and counts the old-page grace in its messages pass, once a tick (Order::Net above is that loop)
#[test]
fn net_rs_runs_owed_sub_steps_with_their_inputs() {
    let src = include_str!("net.rs");
    let finish = src.find("while crate::tickrate::owed(&r.room).is_some() {\n                            stream::sub_step(&drv, r,").expect("net.rs finishes owed sub-steps through sub_step (the stream's boundary)");
    let head = src[finish..].find("stream::step_sim(&drv, r);").expect("then the head") + finish;
    assert!(head > finish);
    let sub = &src[src.find("fn sub_step(").unwrap()..];
    let sub = &sub[..sub.find("\n}\n").unwrap()];
    assert!(sub.contains("play_inputs") && !sub.contains("old_page_due"), "sub_step plays inputs and counts no grace");
    assert_eq!(src.matches("old_page_due(").count(), 1, "the grace is counted in one place");
}

/// R4 cost: 8 seats on boost-ctf, inputs queued a tick ahead, play_inputs before every sub-step as net.rs runs them
/// (the head after the owed ones), us a 60 Hz tick, median of 5 runs of 1200 ticks, at 60 and 240. Run against the
/// tree before R4 for the before/after (same box, same load). Run: cargo test --release --lib
/// tickrate::tests::cost_with_seats -- --ignored --nocapture
#[test]
#[ignore]
fn cost_with_seats() {
    for n in [1u32, 4] {
        let mut runs = vec![];
        for run in 0..5u64 {
            let (mut room, mut seats) = made("boost-ctf", 8);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full: false, snaps_sub: true });
            }
            let mut rng = 0x9e37_79b9_7f4a_7c15u64 ^ run;
            let mut next = |m: u64| {
                rng ^= rng << 13;
                rng ^= rng >> 7;
                rng ^= rng << 17;
                rng % m
            };
            let arrows = [0u32, 1, 2, 4, 8, 1 | 4, 1 | 8, 2 | 4, 2 | 8];
            let mut keys = [0u32; 8];
            let mut until = [0u32; 8];
            let t0 = std::time::Instant::now();
            for t in 0..1200u32 {
                for i in 0..8 {
                    if t >= until[i] {
                        keys[i] = arrows[next(arrows.len() as u64) as usize];
                        until[i] = t + 20 + next(26) as u32;
                    }
                    for k in 0..n {
                        queue_input(&mut seats[i], qn((t + 2) * n + k + 1), keys[i], room.tick);
                    }
                }
                while owed(&room).is_some() {
                    play_inputs(&mut room, &mut seats);
                    room.step_sub();
                    keys_from_room(&mut room, &mut seats);
                }
                play_inputs(&mut room, &mut seats);
                room.step();
                keys_from_room(&mut room, &mut seats);
            }
            while owed(&room).is_some() {
                play_inputs(&mut room, &mut seats);
                room.step_sub();
                keys_from_room(&mut room, &mut seats);
            }
            runs.push(t0.elapsed().as_secs_f64() * 1e6 / 1200.0);
        }
        runs.sort_by(|a, b| a.partial_cmp(b).unwrap());
        println!("SEATCOST rate {}: median {:.2} us a tick (min {:.2}, max {:.2})", n * 60, runs[2], runs[0], runs[4]);
    }
}


/// one wake as net.rs runs it: play_inputs, then the tick's head (`head`) or its next owed sub-step; true when a
/// sub-step ran
thread_local!(static NET: std::cell::RefCell<std::collections::VecDeque<Box<dyn FnOnce(&mut Room)>>> = Default::default());
/// net.rs's inbox for a call from outside the room (tickrate::defers): it waits for the boundary, or runs now
fn at_net(room: &mut Room, f: impl FnOnce(&mut Room) + 'static) {
    // (the stream's rule, stream.rs busy: a tick room mid-tick, or events waiting ahead)
    if room.sim.sub_n > 1 && (NET.with(|q| q.borrow().len()) > 0 || mid_tick(room)) {
        NET.with(|q| q.borrow_mut().push_back(Box::new(f)));
    } else {
        f(room);
    }
}
/// net.rs's drain at a tick's boundary, before its head: the inbox in the order it came
fn net_drain(room: &mut Room) {
    while let Some(f) = NET.with(|q| q.borrow_mut().pop_front()) {
        f(room);
    }
}

fn r5_wake(room: &mut Room, seats: &mut Vec<Seat>, head: bool) -> bool {
    if head {
        net_drain(room);
    }
    play_inputs(room, seats);
    let ran = if head {
        room.step();
        !room.staff.held
    } else {
        room.step_sub()
    };
    keys_from_room(room, seats);
    ran
}

/// The seat's host pauses and resumes `times` times, each message arriving before wake `k` of its tick (k 0: before
/// the head, a boundary; else between sub-steps). The page numbers on its own clock, as client.ts frame(): n numbers a
/// 60 Hz tick the room did not hold (a still tick's too, whose sub-steps no step_sub runs), LEAD ticks ahead, frozen
/// while paused (the 3-2-1 too). Round 5's first model numbered on sub-steps run: it fell behind the seat by every still
/// tick's numbers (101 at 180), past REACH at 180 and 240, so the seat sat out, caught up and read -550 ms on both trees
/// (W19 diag). Returns (numbers played less sub-steps run, key-change delay before the first pause in ms, the most 20 s
/// after the last resume in ms, unfed_all, pauses that took hold, whether the seat ever sat out: the model's own check)
fn r5_pause_phase(n: u32, k: u32, times: u32) -> (i64, f64, f64, u64, u32, bool, (u32, u32, u32)) {
    let (mut room, mut seats) = made("flat-ctf", 1);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full: false, snaps_sub: false });
    }
    const LEAD: u32 = 3;
    let pid = seats[0].pid;
    let i = room.index_of(pid).unwrap();
    let key_of = |q: u32| -> u32 { if (q / (n * 60)) % 2 == 0 { 4 } else { 8 } };
    // (c: sub-steps run; pc: the page's clock, n a tick the room's head did not hold)
    let (mut c, mut pc, mut sent, mut last_keys) = (0u32, 0u32, 0u32, 0u32);
    let mut sat = false;
    let mut origin: Option<i64> = None;
    let mut lags: Vec<(u32, i64)> = vec![];
    let (first, every) = (600u32, 240u32);
    let last_resume = first + (times - 1) * every + 60;
    let end = last_resume + 1500;
    // (tick, on, at the head: a message whose wake never came in its tick (a held or still tick has no sub-steps) is
    // there for the next tick's head, as net.rs's next wake; a rate-60 room takes it there too)
    let mut events: Vec<(u32, bool, bool)> = vec![];
    for j in 0..times {
        events.push((first + j * every, true, false));
        events.push((first + j * every + 60, false, false));
    }
    let (mut subs_run, mut took) = (0u32, 0u32);
    let mut was_held = false;
    let mut mark: Option<(u32, u32)> = None;
    // (the game clock: the room's ticks played, its time left; wall ticks a held head (paused) did not play)
    let (tick0, left0) = (room.tick, room.phase_ends.saturating_sub(room.tick));
    let mut still = 0u32;
    for t in 0..end {
        let mut head_ran = false;
        for w in 0..n {
            if w > 0 && owed(&room).is_none() {
                break;
            }
            // (this tick's message, before wake k; one carried from a tick with no wake k, before the head)
            let due = |e: &(u32, bool, bool)| e.0 == t && (if e.2 { w == 0 } else { w == k });
            for &(_, on, _) in events.iter().filter(|e| due(e)) {
                room.now_ms = t as f64 * 1000.0 / 60.0;
                at_net(&mut room, move |r| r.on_message(pid, &json!({ "t": "pause", "on": on })));
            }
            events.retain(|e| !due(e));
            if w == 0 && t == first - 60 {
                mark = Some((seats[0].next_seq.wire(), pc));
            }
            if room.staff.pause.is_none() {
                while sent < pc + w + LEAD * n + 1 {
                    sent += 1;
                    queue_input(&mut seats[0], qn(sent), key_of(sent), room.tick);
                }
            }
            let ran = r5_wake(&mut room, &mut seats, w == 0);
            sat |= !seats[0].sat_out.is_zero();
            if w == 0 {
                head_ran = ran;
            }
            if ran {
                let kk = room.players[i].keys & 15;
                if kk != last_keys {
                    let q = seats[0].ack.wire() as i64;
                    let now = (pc + w) as i64;
                    let o = *origin.get_or_insert(q - now);
                    // (kept by the tick it played at: the page's clock stops while paused)
                    lags.push((t, now - (q - o)));
                    last_keys = kk;
                }
                c += 1;
                subs_run += 1;
            }
            if room.staff.held && !was_held {
                took += 1;
            }
            was_held = room.staff.held;
        }
        if head_ran {
            pc += n;
        } else {
            still += 1;
        }
        // (a message whose wake never came this tick: the tick ended first; it comes at the next head)
        if owed(&room).is_none() {
            for e in events.iter_mut().filter(|e| e.0 == t) {
                *e = (t + 1, e.1, true);
            }
        }
    }
    // (numbers played less the page's clock: a still tick's n numbers count on both sides; sub-steps run did not)
    let (seq0, pc0) = mark.unwrap();
    let behind = (seats[0].next_seq.wire() - seq0) as i64 - (pc - pc0) as i64;
    let step_ms = 1000.0 / (60.0 * n as f64);
    let before = lags.iter().filter(|l| l.0 < first).map(|l| l.1).max().unwrap_or(i64::MAX) as f64 * step_ms;
    let after = lags.iter().filter(|l| l.0 > last_resume + 300).map(|l| l.1).max().unwrap_or(i64::MAX) as f64 * step_ms;
    let played = room.tick - tick0;
    let left = room.phase_ends.saturating_sub(room.tick);
    assert_eq!(played + still, end, "rate {} k {k}: every wall tick is a played tick or a held one", n * 60);
    (behind, before, after, room.custom.rate.as_ref().map_or(0, |r| r.unfed_all), took, sat, (played, still, left0 - left))
}

/// R4 blocker 1, kept: a pause and resume at every sub-step phase, 20 times: no number lost, no extra delay after, at
/// every rate (the rule: a page's message mid-tick waits for the tick's boundary)
#[test]
fn pause_and_resume_at_every_sub_step_phase_20_times() {
    let mut bad = vec![];
    let mut clock60 = None;
    for &rate in &RATES {
        let n = rate / 60;
        for k in 0..n {
            let (behind, b, a, unfed, took, sat, clock) = r5_pause_phase(n, k, 20);
            println!("PAUSE20 rate {rate} phase {k}: played less run {behind}, delay {b:.1} ms before, {a:.1} ms after (extra {:.1}), unfed_all {unfed}, pauses {took}, sat out {sat}", a - b);
            // (the game clock against wall time: ticks played, ticks held, time used off the clock; a tick room's the
            // same as 60's, whatever sub-step each pause came at)
            let (played, still, used) = clock;
            println!("CLOCK20 rate {rate} phase {k}: wall {} ticks ({:.3} s), played {played}, held {still}, clock used {used} ticks ({:.3} s)", played + still, (played + still) as f64 / 60.0, used as f64 / 60.0);
            let c60 = *clock60.get_or_insert(clock);
            if clock != c60 || used != played {
                bad.push(format!("{rate} phase {k}: clock {clock:?} against 60's {c60:?}"));
            }
            // (sound only if the page kept up: a seat that sat out caught up and hid the lag, round 5's -550 ms)
            if took != 20 || behind != 0 || (a - b).abs() > 1e-6 || unfed != 0 || sat {
                bad.push(format!("{rate} phase {k}: pauses {took}, behind {behind}, extra {:.1} ms, unfed {unfed}, sat out {sat}", a - b));
            }
        }
    }
    assert!(bad.is_empty(), "pause between sub-steps: {bad:?}");
}

/// Each kind of event from outside the room's step, arriving before wake k (1 to n - 1) of a tick, takes effect at the
/// tick's boundary (the next head's play_inputs), as at 60 between ticks: a pause, a host's End game, a leave (bye: the
/// player goes), a join (no ball in the world until the rules spawn it). Returns the kinds that took effect mid-tick
fn r5_event_kinds(n: u32, k: u32) -> Vec<String> {
    let mut bad = vec![];
    for kind in ["pause", "endGame", "leave", "join"] {
        let (mut room, mut seats) = made("flat-ctf", 2);
        to_play(&mut room);
        set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        let host = seats[0].pid;
        let other = seats[1].pid;
        let mut seq = 0u32;
        let mut tick_once = |room: &mut Room, seats: &mut Vec<Seat>, until: u32| {
            for w in 0..until {
                if w > 0 && owed(room).is_none() {
                    break;
                }
                for s in seats.iter_mut() {
                    queue_input(s, qn(seq + 1), 8, room.tick);
                }
                seq += 1;
                r5_wake(room, seats, w == 0);
            }
        };
        for _ in 0..60 {
            tick_once(&mut room, &mut seats, n);
        }
        tick_once(&mut room, &mut seats, k);
        assert!(owed(&room).is_some(), "setup: mid-tick");
        let look = |room: &Room| -> String {
            match kind {
                "pause" => format!("{}", room.staff.pause.is_some()),
                "endGame" => format!("{}", room.phase),
                "leave" => format!("{}", room.index_of(other).is_some()),
                _ => format!("{}", room.players.iter().any(|p| p.name == "J" && p.h >= 0)),
            }
        };
        let was = look(&room);
        room.now_ms = 1.0e6;
        match kind {
            "pause" | "endGame" => { let kind = kind.to_string(); at_net(&mut room, move |r| r.on_message(host, &json!({ "t": kind, "on": true }))) }
            "leave" => {
                at_net(&mut room, move |r| { let i = r.index_of(other).unwrap(); r.players[i].ext.bye = true; r.dropped(i); });
                
                
                seats.retain(|s| s.pid != other);
            }
            _ => {
                at_net(&mut room, |r| { r.join_seat("J", None, Some(1), Some("k:J".into()), false, None, None, false).unwrap(); });
            }
        }
        let mut mid = vec![look(&room)];
        // (the tick's other sub-steps, each a sub-step wake with its inputs)
        while owed(&room).is_some() {
            seq += 1;
            for s in seats.iter_mut() {
                queue_input(s, qn(seq), 8, room.tick);
            }
            r5_wake(&mut room, &mut seats, false);
            mid.push(look(&room));
        }
        // (the boundary: the next head's inputs)
        net_drain(&mut room); play_inputs(&mut room, &mut seats);
        let after = look(&room);
        let changed_mid = mid.iter().any(|m| *m != was);
        println!("EVENT n {n} k {k} {kind}: before {was}, mid-tick {mid:?}, at the boundary {after}");
        if changed_mid || (kind != "join" && kind != "endGame" && after == was) {
            bad.push(format!("{kind} at k {k}: before {was}, mid-tick {mid:?}, boundary {after}"));
        }
    }
    bad
}

#[test]
fn each_event_kind_mid_tick_waits_for_the_boundary() {
    let mut bad = vec![];
    for &rate in &RATES[1..] {
        let n = rate / 60;
        for k in 1..n {
            for b in r5_event_kinds(n, k) {
                bad.push(format!("{rate}: {b}"));
            }
        }
    }
    assert!(bad.is_empty(), "events that took effect between sub-steps: {bad:?}");
}

/// R4 blocker 2, kept (the reviewer's probe): a late input arriving before any wake of a tick is told in the tick's
/// snapshot (Seat.starved as step_out reads it): n of n at every rate
#[test]
fn a_late_input_at_any_sub_step_is_told_to_the_page() {
    let mut bad = vec![];
    for &rate in &RATES {
        let n = rate / 60;
        let mut seen = vec![];
        for k in 0..n {
            let (mut room, mut seats) = made("flat-ctf", 1);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            }
            let mut sent = 0u32;
            let mut reported = None;
            for t in 0..120u32 {
                for w in 0..n {
                    if t == 100 && w == k {
                        let old = seats[0].next_seq.wire() - 1;
                        let nx = seats[0].next_seq;
                        seats[0].queue.retain(|q| q.0 > nx);
                        queue_input(&mut seats[0], qn(old), 4, room.tick);
                        assert!(seats[0].late, "setup: the input was not late");
                    }
                    let want = seats[0].next_seq.wire().max(1) + 3 * n;
                    while sent < want {
                        sent += 1;
                        queue_input(&mut seats[0], qn(sent), 8, room.tick);
                    }
                    r5_wake(&mut room, &mut seats, w == 0);
                }
                if t == 100 {
                    reported = Some(seats[0].starved);
                }
            }
            seen.push(reported.unwrap());
        }
        let told = seen.iter().filter(|&&b| b).count();
        println!("LATE rate {rate}: told {seen:?} ({told} of {n})");
        if told != n as usize {
            bad.push(format!("{rate}: {told} of {n}"));
        }
    }
    assert!(bad.is_empty(), "late inputs the page is never told of: {bad:?}");
}

/// R4 blocker 2's effect: the page's lead under the same jitter at every rate. A key change every 100 ms (each at a
/// different point of a tick), each on the link 0 to 40 ms (the same draw for message j at every rate), numbered for
/// the sub-step LEAD ahead; the room marks one late when its number has played; each tick's snapshot that says
/// starved adds a tick to the page's lead (client.ts onSnapshot: leadAdj + 1, at most 12; easing back not modelled).
/// Returns the wall time of the last late input in ms (the lead has converged after it) and the late inputs
fn r5_lead_converges(n: u32) -> (f64, u32) {
    let (mut room, mut seats) = made("flat-ctf", 1);
    to_play(&mut room);
    if n > 1 {
        set_world(&mut room, Ask { n, full: false, snaps_sub: false });
    }
    let step = 1000.0 / (60.0 * n as f64);
    let mut adj = 0.0f64;
    let mut wire: Vec<(f64, u32, u32)> = vec![];
    let mut rng = 0x2545f491u32;
    let mut j = 0u32;
    let (mut last_late, mut lates) = (0.0f64, 0u32);
    let mut next_msg = 0.0f64;
    let end = 30_000.0;
    let mut w = 0u32;
    // (the room's sub-step w plays at w * step; the page's number for wall time t is the sub-step then plus its lead)
    while (w as f64) * step < end {
        let now = w as f64 * step;
        while next_msg <= now {
            rng ^= rng << 13;
            rng ^= rng >> 17;
            rng ^= rng << 5;
            // (the first message, which sets the seat's origin, on time: the rest 0 to 40 ms on the link)
            let jit = if j == 0 { 0.0 } else { (rng % 4000) as f64 / 100.0 };
            // (the page numbers the sub-step it is in plus its lead, client.ts: lead in ticks, n sub-steps each)
            let q = (next_msg / step).floor() as u32 + ((1.0 + adj) * n as f64).round() as u32 + 1;
            wire.push((next_msg + jit, q, if j % 2 == 0 { 4 } else { 8 }));
            j += 1;
            // (the next change: 100 ms on, plus a 7 ms walk so each lands at another point of a tick)
            next_msg += 100.0 + (j % 7) as f64;
        }
        wire.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap());
        let k = wire.iter().take_while(|m| m.0 <= now).count();
        for m in wire.drain(..k) {
            queue_input(&mut seats[0], qn(m.1), m.2, room.tick);
            if seats[0].late {
                last_late = now;
                lates += 1;
            }
        }
        let head = owed(&room).is_none();
        r5_wake(&mut room, &mut seats, head);
        // (the tick's snapshot, after its last sub-step)
        if owed(&room).is_none() && seats[0].starved {
            adj = (adj + 1.0).min(12.0);
        }
        w += 1;
    }
    (last_late, lates)
}

#[test]
fn the_page_lead_converges_as_fast_at_every_rate() {
    let mut bad = vec![];
    let (base, base_n) = r5_lead_converges(1);
    for &rate in &RATES {
        let (t, lates) = r5_lead_converges(rate / 60);
        println!("LEAD rate {rate}: last late input at {t:.0} ms ({lates} late; 60: {base:.0} ms, {base_n} late)");
        if t > base + 250.0 {
            bad.push(format!("{rate}: last late at {t:.0} ms against 60's {base:.0} ms"));
        }
    }
    assert!(bad.is_empty(), "the page's lead converges slower than at 60: {bad:?}");
}

#[test]
fn a_closed_test_room_no_longer_counts() {
    let (mut room, _) = made("flat-ctf", 1);
    set_world(&mut room, Ask { n: 4, full: false, snaps_sub: false });
    assert!(room.custom.rate.as_ref().unwrap().live.is_some());
    closed(&mut room);
    assert!(room.custom.rate.as_ref().unwrap().live.is_none(), "still counted after close");
    let (mut plain, _) = made("flat-ctf", 1);
    closed(&mut plain);
    assert!(plain.custom.rate.as_ref().map_or(true, |r| r.live.is_none()));
    let src = include_str!("net.rs");
    assert_eq!(src.matches("r.st.w(cap).closed = true;\n    crate::tickrate::closed(r.room.w(cap));").count() + src.matches("r.st.w(cap).closed = true;\n            crate::tickrate::closed(r.room.w(cap));").count(), 2, "both close paths drop the count");
}

#[test]
fn a_room_refused_its_rate_tells_each_joiner() {
    let told = |room: &Room, pid: u8| room.out.iter().any(|(to, m)| *to == Some(pid) && m.contains("This game plays at 60 ticks. This server has its most tick rate test rooms."));
    let (mut room, seats) = made("flat-ctf", 2);
    room.out.clear();
    joined(&mut room, seats[0].pid);
    assert!(!told(&room, seats[0].pid), "no line in a room nothing was refused in");
    refused(&mut room, BUSY);
    for s in &seats {
        joined(&mut room, s.pid);
        assert!(told(&room, s.pid), "each joiner is told");
    }
    let src = include_str!("net.rs");
    assert!(src.contains("crate::tickrate::refused(&mut room, &line);") && src.contains("crate::tickrate::joined(slot.room.w(cap), pid);"), "net.rs: refused at from_setup's Err, joined on each join");
}

#[test]
fn a_test_room_writes_no_stats_row() {
    for n in [1u32, 2, 4] {
        let (mut room, _seats) = made("flat-ctf", 2);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        }
        room.record_payload(&json!({ "winner": 1, "score": [0, 0] }), &[], false);
        let (_, body) = room.rec.out.take().expect("a record");
        let v: Value = serde_json::from_str(&body).unwrap();
        let off: Vec<bool> = v["players"].as_array().unwrap().iter().map(|p| p["statsOff"] == Value::Bool(true)).collect();
        println!("STATSOFF rate {}: {off:?}", n * 60);
        assert!(!off.is_empty() && off.iter().all(|&o| o == (n > 1)), "rate {}: {off:?}", n * 60);
    }
}

#[test]
fn a_joiner_taking_a_bots_ball_mid_tick_waits_for_the_boundary() {
    let mut bad = vec![];
    for &rate in &RATES[1..] {
        let n = rate / 60;
        for k in 1..n {
            let m: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/flat-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
            let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
            base["players"] = json!([]);
            base["isPrivate"] = json!(true);
            base["settings"] = json!({ "teamSize": 4, "timeLimitMin": 10, "capLimit": 0, "mercy": 0, "bots": true });
            let mut room = Room::from_map(&m, &base, &[]).expect("map engine");
            let id = room.join_seat("P0", None, Some(1), Some("k:0".into()), false, None, None, false).unwrap();
            let mut seats = vec![Seat::new(id, room.players[room.index_of(id).unwrap()].joined, Some(0))];
            to_play(&mut room);
            for _ in 0..30 {
                room.step();
            }
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            let mut seq = 0u32;
            for w in 0..(60 * n + k) {
                if w % n != 0 && owed(&room).is_none() {
                    continue;
                }
                seq += 1;
                queue_input(&mut seats[0], qn(seq), 8, room.tick);
                r5_wake(&mut room, &mut seats, w % n == 0);
            }
            if owed(&room).is_none() {
                continue;
            }
            room.events.clear();
            let bots = room.players.iter().filter(|p| p.bot.is_some()).count();
            let take = |room: &Room| room.events.iter().any(|e| matches!(e, crate::room::Event::Spare { .. }));
            room.now_ms = 1.0e6;
            at_net(&mut room, |r| { r.join_seat("J", None, Some(1), Some("k:J".into()), false, None, None, false).unwrap(); }); let jball = |room: &Room| room.players.iter().any(|p| p.ext.key.as_deref() == Some("k:J") && p.h >= 0);
            let mut mid = vec![(take(&room), room.players.iter().filter(|p| p.bot.is_some()).count(), jball(&room))];
            while owed(&room).is_some() {
                seq += 1;
                queue_input(&mut seats[0], qn(seq), 8, room.tick);
                r5_wake(&mut room, &mut seats, false);
                mid.push((take(&room), room.players.iter().filter(|p| p.bot.is_some()).count(), jball(&room)));
            }
            net_drain(&mut room); play_inputs(&mut room, &mut seats);
            let after = (take(&room), room.players.iter().filter(|p| p.bot.is_some()).count(), jball(&room));
            println!("INPLACE rate {rate} k {k}: bots {bots}, mid-tick (took, bots, joiner ball) {mid:?}, at the boundary {after:?}");
            if mid.iter().any(|m| m.0 || m.1 != bots || m.2) || !after.0 {
                bad.push(format!("{rate} k {k}: mid {mid:?} boundary {after:?}"));
            }
        }
    }
    assert!(bad.is_empty(), "a joiner's take of a bot's ball showed between sub-steps, or never came: {bad:?}");
}

#[test]
fn a_maps_answer_from_world_mid_tick_waits_for_the_boundary() {
    let mut bad = vec![];
    for &rate in &RATES[1..] {
        let n = rate / 60;
        for k in 1..n {
            let (mut room, mut seats) = made("flat-ctf", 1);
            to_play(&mut room);
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            let mut seq = 0u32;
            for w in 0..(60 * n + k) {
                if w % n != 0 && owed(&room).is_none() {
                    continue;
                }
                seq += 1;
                queue_input(&mut seats[0], qn(seq), 8, room.tick);
                r5_wake(&mut room, &mut seats, w % n == 0);
            }
            assert!(owed(&room).is_some(), "setup: mid-tick");
            room.custom.pending.push((77, crate::room::custom::MapFor::Hold));
            at_net(&mut room, |r| r.custom_map_answer(77, None));
            let mut mid = vec![room.custom.pending.len()];
            while owed(&room).is_some() {
                seq += 1;
                queue_input(&mut seats[0], qn(seq), 8, room.tick);
                r5_wake(&mut room, &mut seats, false);
                mid.push(room.custom.pending.len());
            }
            net_drain(&mut room); play_inputs(&mut room, &mut seats);
            let after = room.custom.pending.len();
            println!("MAPANS rate {rate} k {k}: pending mid-tick {mid:?}, at the boundary {after}");
            if mid.iter().any(|&m| m != 1) || after != 0 {
                bad.push(format!("{rate} k {k}: {mid:?} {after}"));
            }
        }
    }
    assert!(bad.is_empty(), "a map answer took effect between sub-steps: {bad:?}");
}


#[test]
fn probe_free_bodies_coast_the_same() {
    let map = "mhl-rink";
    let mut base: Vec<((i64, i64), f64, f64)> = vec![];
    let (mut worst_free, mut worst_hit) = (0f64, 0f64);
    for n in [1u32, 2, 3, 4] {
        let (mut room, _) = made(map, 1);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        }
        let mine: Vec<i32> = room.players.iter().map(|p| p.h).collect();
        let hs: Vec<i32> = room.sim.moving.iter().copied().filter(|h| !mine.contains(h) && room.sim.bodies[*h as usize].dynamic).collect();
        assert_eq!(hs.len(), 3, "mhl-rink has three pucks");
        let keys: Vec<(i64, i64)> = hs.iter().map(|&h| (room.sim.bodies[h as usize].px.round() as i64, room.sim.bodies[h as usize].py.round() as i64)).collect();
        for &h in &hs {
            room.sim.set_velocity(h, 4.0, 0.0);
        }
        let mut at5 = vec![];
        for t in 1..=30 {
            tick_keys(&mut room, 0, 0);
            if t == 5 {
                at5 = hs.iter().map(|&h| room.sim.bodies[h as usize].vx.hypot(room.sim.bodies[h as usize].vy)).collect::<Vec<_>>();
            }
        }
        let at30: Vec<f64> = hs.iter().map(|&h| room.sim.bodies[h as usize].vx.hypot(room.sim.bodies[h as usize].vy)).collect();
        println!("probe free bodies {map} rate {}: at 5 {at5:?} at 30 {at30:?} start {keys:?}", n * 60);
        if n == 1 {
            base = keys.iter().zip(at5.iter().zip(at30.iter())).map(|(k, (a, b))| (*k, *a, *b)).collect();
            continue;
        }
        for (k, a30) in keys.iter().copied().zip(at30.iter().copied()) {
            let b = base.iter().find(|b| b.0 == k).expect("the same puck at 60");
            // (a puck that kept the most speed at 5 ticks touched nothing: the damped coast alone)
            let free = b.1 >= 0.999 * base.iter().map(|b| b.1).fold(0.0, f64::max);
            let d30 = (a30 / b.2 - 1.0).abs();
            if free {
                worst_free = worst_free.max(d30);
            } else {
                worst_hit = worst_hit.max(d30);
            }
        }
    }
    assert!(worst_free < 0.001, "a puck no wall touches coasts differently from 60 by {:.3}%", 100.0 * worst_free);
    assert!(worst_hit < 0.02, "a puck that hits a wall differs from 60 by {:.2}%", 100.0 * worst_hit);
}

#[test]
fn probe_magnet_pull_same_at_every_rate() {
    for (dx, dy) in [(0.0, 1.2), (0.0, 1.5), (1.2, 0.0), (-1.2, 1.2)] {
        let mut base = 0.0;
        for n in [1u32, 2, 3, 4] {
            let (mut room, _) = made("abgame-ctf", 1);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            }
            let h = room.players[0].h;
            room.sim.set_transform(h, 16.0 + dx, 6.5 + dy, 0.0);
            room.sim.set_velocity(h, 0.0, 0.0);
            for _ in 0..6 {
                tick_keys(&mut room, 0, 0);
            }
            let s = state(&room, 0);
            let sp = s.2.hypot(s.3);
            if n == 1 {
                base = sp;
                assert!(base > 0.1, "({dx}, {dy}): no pull at 60: {base}");
            }
            assert!((sp / base - 1.0).abs() < 0.01, "({dx}, {dy}) rate {}: pull {sp} against {base} at 60", n * 60);
        }
    }
}

/// R2 blocker 1 (kept as a test since round 3): a throw's seq is the input NUMBER of the throw tick's head (client.ts
/// eggThrew: ttWire, tick t at rate n is number t n), the room compares it with the numbers it played. The old probe
/// sent 1004, a tick, where a number is owed: at 120 and up that is 4 ticks early (4 numbers of 4 n). Page tick 1004
/// is number 1004 n.
#[test]
fn probe_r2_egg_throw_waits_for_its_input_tick() {
    for rate in [60u32, 120, 180, 240] {
        let n = rate / 60;
        let (mut room, seats) = made("egg-bank", 1);
        to_play(&mut room);
        if n > 1 {
            set_world(&mut room, Ask { n, full: false, snaps_sub: false });
        }
        let id = seats[0].pid;
        room.eggs.egg.as_mut().expect("an egg on egg-bank").st.holder = id;
        room.egg_ack(id, qn(1000 * n));
        room.egg_want_throw(id, 1.0, 0.0, qn(1004 * n));
        room.egg_before_step();
        let waits = room.eggs.egg.as_ref().map_or(false, |e| e.wants.iter().any(|w| w.0 == id));
        assert!(waits, "rate {rate}: a throw on page tick 1004 (number {}) with 1000 played did not wait", 1004 * n);
    }
}

#[test]
fn tickrate_level_streak_counts_game_ticks() {
    use crate::room::softbounce::{level_note, level_of};
    for n in [1u32, 2, 3, 4] {
        for (secs, want) in [(1u32, true), (4, false)] {
            let (mut room, _) = made("flat-ctf", 1);
            to_play(&mut room);
            if n > 1 {
                set_world(&mut room, Ask { n, full: false, snaps_sub: false });
            }
            let b = room.players[0].h;
            let t0 = room.sim.steps;
            let pt = room.sim.sub_n.max(1) as u64;
            level_note(&mut room.sim.level_last, b, t0, 10.0, 1.0, 0.0, false, false, pt);
            for _ in 0..60 * secs {
                tick_keys(&mut room, 0, 0);
            }
            let now = room.sim.steps;
            let got = level_of(&room.sim.level_last, b, now, -1.0, 0.0, false, pt);
            assert_eq!(got, want, "rate {}: a bouncy hit {secs} s ago remembered {got} ({} steps)", n * 60, now - t0);
        }
    }
}
