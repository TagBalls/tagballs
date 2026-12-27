use super::portalsit::{SIT_WINDOW, SIT_WINDOW_OFF_TRY, STILL_OFF_TRY};
use super::{base, Event, FeatKind, Room, PHASE_PLAYING, PU_BLAST, PU_FREEZE, PU_GRIP, PU_HUNTER, PU_SHOCK};
use serde_json::{json, Value};

const W: usize = 24;
const EXIT: (f64, f64) = (14.5, 7.5);
const K_UP: u32 = 1;
const K_DOWN: u32 = 2;
const K_LEFT: u32 = 4;
const K_RIGHT: u32 = 8;
/// walls right of, above and below the exit: only the way back (4th side) is clear
const WALLS3: [(usize, usize, char); 3] = [(15, 7, '#'), (14, 6, '#'), (14, 8, '#')];
/// walls right of and above the exit: in at (3, -2.9) the other perpendicular (3rd side, below) is the first clear one
const WALLS2: [(usize, usize, char); 2] = [(15, 7, '#'), (14, 6, '#')];

fn sit_map(extra: &[(usize, usize, char)]) -> Value {
    let mut rows: Vec<Vec<char>> = vec!["#".repeat(W).chars().collect()];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W - 2)).chars().collect();
        if y == 7 {
            r[4] = 'p';
            r[14] = 'p';
        }
        if y == 2 {
            r[2] = 'R';
            r[21] = 'B';
        }
        if y == 12 {
            r[2] = 'r';
            r[21] = 'b';
        }
        rows.push(r);
    }
    rows.push("#".repeat(W).chars().collect());
    for &(x, y, c) in extra {
        rows[y][x] = c;
    }
    let tiles: Vec<String> = rows.into_iter().map(|r| r.into_iter().collect()).collect();
    json!({ "id": "sit-lab", "name": "Sit lab", "author": "test", "mode": "ctf", "tiles": tiles, "portals": [[[4, 7], [14, 7]]] })
}
/// a private game on `m`, playing, `n` balls (red, blue, red, blue)
fn room_n(m: &Value, n: usize) -> Room {
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": {} } }));
    b["players"] = Value::Array((0..n).map(|k| json!({ "name": format!("P{k}"), "team": if k % 2 == 0 { 1 } else { 2 } })).collect());
    let teams: Vec<u8> = (0..n).map(|k| if k % 2 == 0 { 1 } else { 2 }).collect();
    let mut room = Room::from_map(m, &b, &teams).expect("map engine");
    room.is_private = true;
    room.set_rules(Default::default());
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    assert_eq!(room.phase, PHASE_PLAYING);
    room
}
fn feat_at(room: &Room, kind: FeatKind, x: i32, y: i32) -> usize {
    room.feats.iter().position(|f| f.kind == kind && f.x == x && f.y == y).expect("the feature")
}
fn put(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.players[i].keys = 0;
    room.players[i].ppx = x - vx / 60.0;
    room.players[i].ppy = y - vy / 60.0;
}
/// ball i takes the flag at tile (fx, fy), its grab shield off
fn take_flag(room: &mut Room, i: usize, fx: i32, fy: i32) {
    let f = feat_at(room, FeatKind::Flag, fx, fy);
    for _ in 0..30 {
        put(room, i, fx as f64 + 0.5, fy as f64 + 0.5, 0.0, 0.0);
        room.step();
        if room.players[i].carrying == f as i32 {
            break;
        }
    }
    assert_eq!(room.players[i].carrying, f as i32, "P{i} holds the flag at ({fx}, {fy})");
    room.players[i].shield_until = 0;
}
fn hold(room: &mut Room, i: usize, pu: usize) {
    let t = room.tick;
    room.players[i].pu[pu] = t + 1200;
    room.apply_power(i);
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Mode {
    /// the rule as shipped
    On,
    /// the window alone off (SIT_WINDOW_OFF_TRY)
    NoWindow,
    /// all of portal-sit-2 off (STILL_OFF_TRY, 13s)
    Still,
}
/// what a run did: P0's place and speed just after the trip, the window the room opened, the first tick (after the
/// trip's tick 0) each ball popped, the first tick of each effect between balls, every ball's (x, y, vx, vy) each tick
#[derive(Debug, Clone)]
struct Run {
    out: (f64, f64, f64, f64),
    window: Vec<(u8, u8, u32)>,
    pop: Vec<Option<u32>>,
    blast: Option<u32>,
    freeze: Option<u32>,
    shock: Option<u32>,
    trace: Vec<Vec<(f64, f64, f64, f64)>>,
}
/// P0 goes in at (4.5, 7.5) at speed v (after `prep` set the sitter up); `keys(k, room)` sets the keys (or anything
/// else) before step k (0: the trip's own step); `after` steps after the trip
fn run(extra: &[(usize, usize, char)], n: usize, prep: &dyn Fn(&mut Room), v: (f64, f64), keys: &dyn Fn(u32, &mut Room), after: u32, mode: Mode) -> Run {
    STILL_OFF_TRY.with(|c| c.set(mode == Mode::Still));
    SIT_WINDOW_OFF_TRY.with(|c| c.set(mode == Mode::NoWindow));
    let mut room = room_n(&sit_map(extra), n);
    let exit = feat_at(&room, FeatKind::Portal, 14, 7);
    prep(&mut room);
    room.players[1].portal_lock = exit as i32;
    room.players[0].pw.portal_ready = 0;
    room.players[0].portal_lock = -1;
    put(&mut room, 0, 4.5, 7.5, v.0, v.1);
    let ids: Vec<u8> = room.players.iter().map(|p| p.id).collect();
    let mut r = Run { out: (0.0, 0.0, 0.0, 0.0), window: vec![], pop: vec![None; n], blast: None, freeze: None, shock: None, trace: vec![] };
    for k in 0..=after {
        room.events.clear();
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        keys(k, &mut room);
        room.step();
        if k == 0 {
            let b = room.sim.body(room.players[0].h);
            r.out = (b.px, b.py, b.vx, b.vy);
            assert!((b.px - 4.5).abs() > 2.0, "P0 went through the portal");
            r.window = room.sit_window.clone();
        }
        for e in &room.events {
            match e {
                Event::Pop { id, .. } => {
                    let i = ids.iter().position(|x| x == id).unwrap();
                    r.pop[i] = r.pop[i].or(Some(k));
                }
                Event::Blast { .. } => r.blast = r.blast.or(Some(k)),
                Event::Freeze { .. } => r.freeze = r.freeze.or(Some(k)),
                Event::Area { kind: "shock", .. } => r.shock = r.shock.or(Some(k)),
                _ => {}
            }
        }
        r.trace.push(room.players.iter().map(|p| if p.h >= 0 { let b = room.sim.body(p.h); (b.px, b.py, b.vx, b.vy) } else { (f64::NAN, 0.0, 0.0, 0.0) }).collect());
    }
    STILL_OFF_TRY.with(|c| c.set(false));
    SIT_WINDOW_OFF_TRY.with(|c| c.set(false));
    r
}
/// P1 takes the red flag and sits on the exit
fn carrier_sits(room: &mut Room) {
    take_flag(room, 1, 2, 2);
    put(room, 1, EXIT.0, EXIT.1, 0.0, 0.0);
}
/// P0 holds `k` from the trip's step for `n` steps (the trip's counted)
fn held(key: u32, n: u32) -> impl Fn(u32, &mut Room) {
    move |k, room: &mut Room| {
        if k < n {
            room.players[0].keys = key;
        }
    }
}
fn gap(t: &[(f64, f64, f64, f64)], a: usize, b: usize) -> f64 {
    ((t[a].0 - t[b].0).powi(2) + (t[a].1 - t[b].1).powi(2)).sqrt() - 0.95
}

/// the verifier's F1: on the way back, Right (the key it went in with) held toward an enemy carrier sitter. Window: no
/// pop before tick 30. Held throughout, still pressed together at 30: the window's end is the touch and it pops then.
/// Let go inside the window after pressing: the arrival rests against or eases off the sitter, nothing at 30 unless
/// they still touch. One tick of key (held 2: the trip's step and one more) creeps the gap and pops on tick 45, after
/// the window, as without it. Control (the window off): tick 10, ..., 45; 13s: tick 2
#[test]
fn way_back_key_held_no_pop_in_the_window() {
    let mut lines = vec![];
    let mut rows = vec![];
    for sp in [1.0, 6.0, 14.0] {
        for n in [999u32, 20, 8, 4, 3, 2] {
            let on = run(&WALLS3, 2, &carrier_sits, (sp, 0.0), &held(K_RIGHT, n), 90, Mode::On);
            let off = run(&WALLS3, 2, &carrier_sits, (sp, 0.0), &held(K_RIGHT, n), 90, Mode::NoWindow);
            let g30 = gap(&on.trace[SIT_WINDOW as usize], 0, 1);
            let min = on.trace.iter().map(|t| gap(t, 0, 1)).fold(f64::INFINITY, f64::min);
            lines.push(format!("in {sp} held {n}: pop {:?} (no window {:?}) gap at 30 {g30:.4} min gap {min:.4} window {:?}", on.pop[1], off.pop[1], on.window));
            assert!((on.out.0 - (EXIT.0 - 1.0)).abs() < 1e-9 && on.out.2 == 0.0, "the way back, no speed toward the sitter: {:?}", on.out);
            assert_eq!(on.window.len(), 1, "a window for the pair");
            rows.push((sp, n, on.pop[1], off.pop[1], min));
        }
    }
    println!("WINDOW way back:\n{}", lines.join("\n"));
    for &(sp, n, p, q, min) in &rows {
        let q = q.expect("control: the carrier pops");
        assert!(p.map_or(true, |p| p >= SIT_WINDOW), "in {sp} held {n}: no pop inside the window: {p:?}");
        if n == 999 {
            assert_eq!(p, Some(SIT_WINDOW), "in {sp} held {n}: pressed together, the window's end pops it");
        }
        if q >= SIT_WINDOW {
            assert_eq!(p, Some(q), "in {sp} held {n}: after the window as without it");
        }
        // (they still collide: never more than a hair into each other)
        assert!(min > -0.02, "in {sp} held {n}: no pass-through: {min}");
    }
    // (the verifier's numbers: held 8 or more pops on tick 10, held 2 on tick 45, without the window)
    let off8 = run(&WALLS3, 2, &carrier_sits, (6.0, 0.0), &held(K_RIGHT, 999), 90, Mode::NoWindow);
    let off2 = run(&WALLS3, 2, &carrier_sits, (6.0, 0.0), &held(K_RIGHT, 2), 90, Mode::NoWindow);
    let still = run(&WALLS3, 2, &carrier_sits, (6.0, 0.0), &held(K_RIGHT, 999), 90, Mode::Still);
    println!("WINDOW control at 6: held 999 {:?}, held 2 {:?}, 13s {:?}", off8.pop[1], off2.pop[1], still.pop[1]);
    assert_eq!(off8.pop[1], Some(10));
    assert_eq!(off2.pop[1], Some(45));
    assert!(still.pop[1].unwrap() <= 2);
}

/// no key at all: as 14c's first cut, the carrier untouched for 90 ticks, the window or not
#[test]
fn way_back_no_key_untouched() {
    for mode in [Mode::On, Mode::NoWindow] {
        let r = run(&WALLS3, 2, &carrier_sits, (6.0, 0.0), &held(0, 0), 90, mode);
        assert_eq!(r.pop[1], None, "{mode:?}");
    }
}

/// tp-holdup's notch: the exit (11, 9) has only its below side clear; in going up with Up held, out under the sitter
/// with Up pointing at it. TagBall on the arrival makes any touch a pop. Window: no pop before 30; control: tick 10
fn holdup(v: (f64, f64), n: u32, mode: Mode) -> Option<u32> {
    STILL_OFF_TRY.with(|c| c.set(mode == Mode::Still));
    SIT_WINDOW_OFF_TRY.with(|c| c.set(mode == Mode::NoWindow));
    let dir = env!("CARGO_MANIFEST_DIR");
    let imp: Value = serde_json::from_str(&std::fs::read_to_string(format!("{dir}/../src/shared/maps/imported.json")).expect("imported.json")).unwrap();
    let m = imp.as_array().unwrap().iter().find(|m| m["id"] == "tp-holdup").expect("tp-holdup").clone();
    let sit = (11.5, 9.5);
    let mut room = room_n(&m, 2);
    let ent = room.feats.iter().position(|f| f.kind == FeatKind::Portal && f.x == 24 && f.y == 34).expect("the entrance");
    room.players[1].shield_until = 0;
    room.players[1].portal_lock = ent as i32;
    put(&mut room, 1, sit.0, sit.1, 0.0, 0.0);
    hold(&mut room, 0, PU_HUNTER);
    room.players[0].pw.portal_ready = 0;
    room.players[0].portal_lock = -1;
    put(&mut room, 0, 24.5, 34.5, v.0, v.1);
    let id1 = room.players[1].id;
    let mut pop = None;
    for k in 0..=90u32 {
        room.events.clear();
        room.players[0].keys = if k < n { K_UP } else { 0 };
        room.players[1].keys = 0;
        room.step();
        if k == 0 {
            let b = room.sim.body(room.players[0].h);
            assert!((b.px - sit.0).abs() < 1e-9 && (b.py - (sit.1 + 1.0)).abs() < 1e-9, "below the sitter: {} {}", b.px, b.py);
            assert_eq!(room.sit_window.len(), usize::from(mode == Mode::On), "{mode:?}: the window");
        }
        if pop.is_none() && room.events.iter().any(|e| matches!(e, Event::Pop { id, .. } if *id == id1)) {
            pop = Some(k);
        }
    }
    STILL_OFF_TRY.with(|c| c.set(false));
    SIT_WINDOW_OFF_TRY.with(|c| c.set(false));
    pop
}
#[test]
fn holdup_up_held_no_pop_in_the_window() {
    let mut lines = vec![];
    for v in [(0.4, -5.0), (-0.3, -9.0)] {
        for n in [999u32, 8] {
            let (on, off) = (holdup(v, n, Mode::On), holdup(v, n, Mode::NoWindow));
            lines.push(format!("in {v:?} Up held {n}: pop {on:?} (no window {off:?})"));
            let q = off.expect("control: popped");
            assert!(q < SIT_WINDOW, "control pops inside the window's time: {q}");
            assert!(on.map_or(true, |p| p >= SIT_WINDOW), "in {v:?} held {n}: no pop inside the window: {on:?}");
        }
    }
    let still = holdup((0.4, -5.0), 999, Mode::Still);
    lines.push(format!("13s: {still:?}"));
    assert!(still.unwrap() <= 2);
    println!("WINDOW holdup:\n{}", lines.join("\n"));
}

/// each powerup on either ball (Rolling Bomb, TagBall, Freeze, Shock, Grip), the arrival on the way back with Right
/// held: nothing between them inside the window (no pop, blast, freeze or shock); control (the window off): the
/// verifier's tick 9 or 10 in all 10
#[test]
fn powerups_nothing_between_them_in_the_window() {
    let names = [(PU_BLAST, "rolling bomb"), (PU_HUNTER, "tagball"), (PU_FREEZE, "freeze"), (PU_SHOCK, "shock"), (PU_GRIP, "grip")];
    let mut lines = vec![];
    for &(pu, name) in &names {
        for holder in [1usize, 0] {
            let prep = move |room: &mut Room| {
                carrier_sits(room);
                hold(room, holder, pu);
            };
            let first = |r: &Run| [r.pop[0], r.pop[1], r.blast, r.freeze, r.shock].into_iter().flatten().min();
            let on = run(&WALLS3, 2, &prep, (6.0, 0.0), &held(K_RIGHT, 999), 90, Mode::On);
            let off = run(&WALLS3, 2, &prep, (6.0, 0.0), &held(K_RIGHT, 999), 90, Mode::NoWindow);
            let who = if holder == 1 { "sitter" } else { "arrival" };
            lines.push(format!("{name} on the {who}: first effect {:?} (no window {:?}); pops {:?} blast {:?} freeze {:?} shock {:?}", first(&on), first(&off), on.pop, on.blast, on.freeze, on.shock));
            let q = first(&off).expect("control: something happens");
            assert!(q <= 10, "{name} on the {who}: control at the verifier's tick: {q}");
            assert!(first(&on).map_or(true, |p| p >= SIT_WINDOW), "{name} on the {who}: nothing inside the window: {:?}", first(&on));
        }
    }
    println!("WINDOW powerups:\n{}", lines.join("\n"));
}

/// anyone else still tags either ball inside the window, the same tick as without it: a red ball rolls into the blue
/// carrier sitter (its arrival below it, the other perpendicular, its window open); a blue TagBall rolls into the red
/// arrival (the way back)
#[test]
fn third_ball_still_tags_in_the_window() {
    // (P2 red, from the left, into P1 the carrier; P0 came out below P1)
    let prep2 = |room: &mut Room| {
        carrier_sits(room);
        put(room, 2, 12.0, 7.5, 5.0, 0.0);
    };
    let keys2 = |_k: u32, room: &mut Room| room.players[2].keys = K_RIGHT;
    let mut res = vec![];
    for mode in [Mode::On, Mode::NoWindow] {
        let r = run(&WALLS2, 3, &prep2, (3.0, -2.9), &keys2, 40, mode);
        if mode == Mode::On {
            assert!((r.out.0 - EXIT.0).abs() < 1e-9 && (r.out.1 - (EXIT.1 + 1.0)).abs() < 1e-9, "below the sitter: {:?}", r.out);
            assert_eq!(r.window.len(), 1, "the window is open");
        }
        res.push(r.pop[1]);
    }
    println!("WINDOW third ball on the sitter: {:?} (no window {:?})", res[0], res[1]);
    assert!(res[0].map_or(false, |p| p < SIT_WINDOW), "the third ball pops the carrier inside the window: {res:?}");
    assert_eq!(res[0], res[1]);
    // (P3 blue with TagBall, from above, into P0 the arrival on the way back)
    let prep3 = |room: &mut Room| {
        carrier_sits(room);
        put(room, 2, 18.5, 12.5, 0.0, 0.0);
        put(room, 3, 13.5, 5.0, 0.0, 5.0);
        hold(room, 3, PU_HUNTER);
    };
    let keys3 = |_k: u32, room: &mut Room| room.players[3].keys = K_DOWN;
    let mut res = vec![];
    for mode in [Mode::On, Mode::NoWindow] {
        let r = run(&WALLS3, 4, &prep3, (6.0, 0.0), &keys3, 40, mode);
        if mode == Mode::On {
            assert_eq!(r.window.len(), 1, "the window is open");
        }
        res.push(r.pop[0]);
    }
    println!("WINDOW third ball on the arrival: {:?} (no window {:?})", res[0], res[1]);
    assert!(res[0].map_or(false, |p| p < SIT_WINDOW), "the third ball pops the arrival inside the window: {res:?}");
    assert_eq!(res[0], res[1]);
}

/// the window ends early once the two centres are over 2 tiles apart: P0 is moved 2.2 tiles from the sitter at tick 1,
/// then sent back at it at 8 tiles/s from tick 3: it pops the carrier well inside 30 ticks. Control: moved to 1.9
/// tiles (the window holds), the same throw: no pop inside the window; the window off: pops
#[test]
fn two_tiles_apart_ends_the_window() {
    let mut res = vec![];
    for (d, mode) in [(2.2, Mode::On), (1.9, Mode::On), (1.9, Mode::NoWindow)] {
        let keys = move |k: u32, room: &mut Room| {
            if k == 1 {
                put(room, 0, EXIT.0 - d, EXIT.1, 0.0, 0.0);
            }
            if k == 3 {
                let (x, y) = { let b = room.sim.body(room.players[0].h); (b.px, b.py) };
                put(room, 0, x, y, 8.0, 0.0);
            }
            if k >= 3 {
                room.players[0].keys = K_RIGHT;
            }
        };
        let r = run(&WALLS3, 2, &carrier_sits, (6.0, 0.0), &keys, 60, mode);
        res.push((d, mode, r.pop[1]));
    }
    println!("WINDOW apart: {res:?}");
    assert!(res[0].2.map_or(false, |p| p < SIT_WINDOW), "over 2 tiles apart ends it: {res:?}");
    assert!(res[1].2.map_or(true, |p| p >= SIT_WINDOW), "1.9 tiles apart: the window holds: {res:?}");
    assert!(res[2].2.map_or(false, |p| p < SIT_WINDOW), "control, the window off: pops: {res:?}");
}

/// the main side and the first perpendicular open no window and play as before to the bit: with Left (toward the
/// sitter) held, every ball's place and speed each tick and every pop equal the window-off run's
#[test]
fn front_sides_no_window() {
    // (main side: in at (6, 0), out right of the sitter; first perpendicular: right walled, in at (3, -2.9), out above)
    for (what, extra, v, key) in [("main side", vec![], (1.5, 0.0), K_LEFT), ("first perpendicular", vec![(15usize, 7usize, '#')], (3.0, -2.9), K_DOWN | K_LEFT)] {
        let on = run(&extra, 2, &carrier_sits, v, &held(key, 999), 90, Mode::On);
        let off = run(&extra, 2, &carrier_sits, v, &held(key, 999), 90, Mode::NoWindow);
        println!("WINDOW {what}: out {:?} pop {:?} (no window {:?})", on.out, on.pop[1], off.pop[1]);
        assert!(on.window.is_empty(), "{what}: no window");
        assert_eq!(on.pop, off.pop, "{what}: the same pops");
        assert!(on.trace.iter().zip(&off.trace).all(|(a, b)| a.iter().zip(b).all(|(p, q)| p.0.to_bits() == q.0.to_bits() && p.1.to_bits() == q.1.to_bits() && p.2.to_bits() == q.2.to_bits() && p.3.to_bits() == q.3.to_bits())), "{what}: every tick the same to the bit");
        assert!(on.pop[1].is_some(), "{what}: the key toward the sitter pops it, as before");
    }
}

/// abuse: a carrier going in on purpose where an enemy sits on the exit and coming out behind it gets the window
/// against that one enemy. P0 (red) holds the blue flag, P1 (blue, no flag) sits on the exit; P0 comes out on the way
/// back; P1 chases it (Left held from the trip), P0 flees (Left held). Printed: when P1 pops P0, with and without the
/// window and under 13s (shoved into the enemy, popped at once)
#[test]
fn abuse_carrier_behind_an_enemy() {
    let prep = |room: &mut Room| {
        take_flag(room, 0, 21, 2);
        room.players[0].shield_until = 0;
        put(room, 1, EXIT.0, EXIT.1, 0.0, 0.0);
    };
    let mut lines = vec![];
    for (flee, what) in [(K_LEFT, "flees"), (0, "stays")] {
        let keys = move |_k: u32, room: &mut Room| {
            room.players[0].keys = flee;
            room.players[1].keys = K_LEFT;
        };
        let mut pops = vec![];
        for mode in [Mode::On, Mode::NoWindow, Mode::Still] {
            let r = run(&WALLS3, 2, &prep, (6.0, 0.0), &keys, 120, mode);
            let first_apart = r.trace.iter().position(|t| ((t[0].0 - t[1].0).powi(2) + (t[0].1 - t[1].1).powi(2)) > 4.0);
            pops.push(r.pop[0]);
            lines.push(format!("carrier {what}, {mode:?}: carrier popped {:?}, first over 2 tiles apart {first_apart:?}", r.pop[0]));
        }
        assert!(pops[0].map_or(true, |p| p >= SIT_WINDOW), "carrier {what}: the enemy sitter cannot pop it inside the window: {pops:?}");
    }
    println!("WINDOW abuse:\n{}", lines.join("\n"));
}
