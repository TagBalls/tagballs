//! Stomp's scenario tests (the rule is stomp.rs's): a ball dropped on a parked ball on a gravity map, under each pick,
//! with the spawn grace, the rate limit, teammates, side contact and Infection.
use super::stomp::{StompMode, STOMP_EVERY, STOMP_GRACE, STOMP_STUN, STOMP_UP};
use super::{base, Event, Room, PHASE_PLAYING};
use serde_json::{json, Value};

const W: usize = 24;
/// the ball's radius on a gravity map, and the floor's top
const R: f64 = 0.475;
const FLOOR: f64 = 15.0;

/// gravity 11 (or a top-down map: 0), 24 by 16, a floor at row 15, a spawn each side; `stomp`: MapDef.stomp
fn map(mode: &str, gravity: f64, stomp: Option<i64>) -> Value {
    let mut rows = vec!["#".repeat(W)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W - 2)).chars().collect();
        if y == 14 {
            r[2] = 'r';
            r[21] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(W));
    let mut m = json!({ "id": "stomp-lab", "name": "Stomp lab", "author": "test", "mode": mode, "gravity": gravity, "tiles": rows });
    if let Some(s) = stomp {
        m["stomp"] = s.into();
    }
    m
}
/// a private game, playing, with these players and teams; `rules` the host's
fn room_of(map: &Value, teams: &[u8], rules: Value) -> Room {
    let names: Vec<String> = (0..teams.len()).map(|k| format!("P{k}")).collect();
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": rules.clone() } }));
    b["players"] = Value::Array(names.iter().zip(teams).map(|(n, t)| json!({ "name": n, "team": t })).collect());
    let mut room = Room::from_map(map, &b, teams).expect("map engine");
    room.is_private = true;
    room.settings["rules"] = rules;
    room.start_countdown();
    room.phase_ends = room.tick + 1;
    for _ in 0..3000 {
        if room.phase == PHASE_PLAYING {
            break;
        }
        room.step();
    }
    room.step();
    room
}
fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}
/// a tick with nobody pressing anything; the stomp events it made
fn step_still(room: &mut Room) -> Vec<String> {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    room.step();
    room.events.iter().filter_map(|e| match e { Event::Json(j) if j.contains("\"k\":\"stomp\"") => Some(j.clone()), _ => None }).collect()
}
/// everyone still, past the spawn grace
fn settle(room: &mut Room) {
    for _ in 0..STOMP_GRACE + 10 {
        step_still(room);
    }
}
fn vy_of(room: &Room, i: usize) -> f64 {
    room.sim.body(room.players[i].h).vy
}
/// ball `top` dropped from 2.2 tiles over ball `bot` parked on the floor (at x, offset dx), falling at `vy`; stepped
/// until they meet or 60 ticks: the stomp events, and the top ball's least vy after the meeting
fn drop_on(room: &mut Room, top: usize, bot: usize, dx: f64, vy: f64) -> (Vec<String>, f64) {
    place(room, bot, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
    place(room, top, 12.5 + dx, FLOOR - R - 2.2, 0.0, vy);
    let mut evs = vec![];
    let mut up = f64::INFINITY;
    for _ in 0..60 {
        evs.extend(step_still(room));
        if !evs.is_empty() || !room.players[bot].alive {
            if room.players[top].alive {
                up = up.min(vy_of(room, top));
            }
            break;
        }
    }
    (evs, up)
}

/// Pop: the parked ball pops (cause stomp), the stomper bounces up at STOMP_UP
#[test]
fn pop_pops_the_parked_ball() {
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    assert_eq!(room.stomp_mode(), StompMode::Pop);
    settle(&mut room);
    let (evs, up) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert_eq!(evs.len(), 1, "one stomp: {evs:?}");
    assert!(evs[0].contains("\"pop\":true"), "{evs:?}");
    assert!(!room.players[1].alive, "the parked ball popped");
    assert!(room.players[0].alive);
    assert!(up <= -STOMP_UP + 0.5, "the stomper bounced up: vy {up}");
    // (its pop says stomp, by the stomper)
    let (bid, tid) = (room.players[1].id, room.players[0].id);
    assert!(room.events.iter().any(|e| matches!(e, Event::Pop { id, by: Some(b), cause: "stomp" } if *id == bid && *b == tid)), "a pop event with cause stomp");
}

/// Bounce only: the parked ball lives, stunned STOMP_STUN ticks; the stomper bounces up
#[test]
fn bounce_only_stuns() {
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 3 }));
    settle(&mut room);
    let (evs, up) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert_eq!(evs.len(), 1, "one stomp: {evs:?}");
    assert!(evs[0].contains("\"pop\":false"), "{evs:?}");
    assert!(room.players[1].alive, "Bounce only pops nobody");
    let st = room.players[1].stun;
    assert!(st > STOMP_STUN - 3 && st <= STOMP_STUN, "stunned: {st}");
    assert!(up <= -STOMP_UP + 0.5, "the stomper bounced up: vy {up}");
}

/// the map's default plays when the host leaves it, the host's Off wins over it, and nothing plays by default, in a
/// public game or on a top-down map
#[test]
fn map_default_and_off() {
    let mut room = room_of(&map("ctf", 11.0, Some(2)), &[1, 2], json!({}));
    assert_eq!(room.stomp_mode(), StompMode::Bounce);
    settle(&mut room);
    let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert_eq!(evs.len(), 1);
    assert!(room.players[1].alive && room.players[1].stun > 0);
    for (m, rules, public) in [(map("ctf", 11.0, Some(1)), json!({ "stomp": 1 }), false), (map("ctf", 11.0, None), json!({}), false), (map("ctf", 11.0, Some(1)), json!({ "stomp": 2 }), true), (map("ctf", 0.0, Some(1)), json!({ "stomp": 2 }), false)] {
        let mut room = room_of(&m, &[1, 2], rules.clone());
        room.is_private = !public;
        assert_eq!(room.stomp_mode(), StompMode::Off, "{rules} public {public}");
        if m["gravity"].as_f64() == Some(0.0) {
            continue;
        }
        settle(&mut room);
        let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
        assert!(evs.is_empty() && room.players[1].alive && room.players[1].stun == 0, "{rules} public {public}: nothing");
    }
}

/// rising into a ball from below, landing too slowly, and side contact: no stomp
#[test]
fn rising_slow_and_side_do_not() {
    // (the lower ball jumps up into one resting on a ledge-free spot above it: the upper ball is "falling" slower than
    // the minimum, the lower one rises)
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    settle(&mut room);
    place(&mut room, 1, 12.5, FLOOR - R - 0.001, 0.0, -9.0);
    place(&mut room, 0, 12.5, FLOOR - R - 1.5, 0.0, 0.0);
    let mut evs = vec![];
    for _ in 0..20 {
        evs.extend(step_still(&mut room));
    }
    assert!(evs.is_empty() && room.players[0].alive && room.players[1].alive, "rising into a ball is no stomp: {evs:?}");
    // (a slow landing: under STOMP_MIN_VY when they meet)
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    settle(&mut room);
    place(&mut room, 1, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
    place(&mut room, 0, 12.5, FLOOR - R - 2.0 * R - 0.02, 0.0, 0.0);
    let mut evs = vec![];
    for _ in 0..20 {
        evs.extend(step_still(&mut room));
    }
    assert!(evs.is_empty() && room.players[1].alive, "a ball settling onto another is no stomp: {evs:?}");
    // (side by side on the floor, one rolling into the other)
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    settle(&mut room);
    place(&mut room, 1, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
    place(&mut room, 0, 10.5, FLOOR - R - 0.001, 6.0, 0.0);
    let mut evs = vec![];
    for _ in 0..30 {
        evs.extend(step_still(&mut room));
    }
    assert!(evs.is_empty() && room.players[1].alive && room.players[1].stun == 0, "side contact is no stomp: {evs:?}");
}

/// teammates are safe, except in a Free for all
#[test]
fn teammates_only_in_free_for_all() {
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 1], json!({ "stomp": 2 }));
    settle(&mut room);
    let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert!(evs.is_empty() && room.players[1].alive, "a teammate: no stomp");
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 1], json!({ "stomp": 2, "ffa": 1 }));
    settle(&mut room);
    let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert_eq!(evs.len(), 1, "Free for all: a teammate is stomped");
    assert!(!room.players[1].alive);
}

/// no stomp on a ball in its first STOMP_GRACE ticks after a spawn
#[test]
fn spawn_grace() {
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    let spawned = room.stomp.spawned.iter().find(|x| x.0 == room.players[1].id).map(|x| x.1).expect("its spawn noted");
    assert!(room.tick < spawned + STOMP_GRACE - 70);
    let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert!(room.tick < spawned + STOMP_GRACE);
    assert!(evs.is_empty() && room.players[1].alive && room.players[1].stun == 0, "just spawned: no stomp");
    // (and past it, the same drop stomps)
    settle(&mut room);
    let (evs, _) = drop_on(&mut room, 0, 1, 0.0, 5.0);
    assert_eq!(evs.len(), 1);
}

/// one stomp per STOMP_EVERY ticks per stomper (the touch test called directly, the balls put in place)
#[test]
fn rate_limit() {
    let mut room = room_of(&map("ctf", 11.0, None), &[1, 2, 2], json!({ "stomp": 3 }));
    settle(&mut room);
    let set = |room: &mut Room, bot: usize| {
        place(room, bot, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
        place(room, 0, 12.5, FLOOR - R - 2.0 * R + 0.02, 0.0, 4.0);
    };
    set(&mut room, 1);
    assert!(room.stomp_touch(0, 1), "the first stomp");
    set(&mut room, 2);
    assert!(!room.stomp_touch(0, 2), "a second within STOMP_EVERY ticks: not a stomp");
    for _ in 0..STOMP_EVERY {
        step_still(&mut room);
    }
    set(&mut room, 2);
    assert!(room.stomp_touch(0, 2), "STOMP_EVERY ticks later: a stomp again");
    // (the other way round: the lower ball's own limit is not the stomper's)
    set(&mut room, 1);
    room.tick += STOMP_EVERY;
    assert!(room.stomp_touch(1, 0), "found whichever order the touch names them");
}

/// Infection: a zombie's stomp turns a survivor (no pop); a survivor's stomp on a zombie only squashes
#[test]
fn infection_turns() {
    let mut room = room_of(&map("infect", 11.0, None), &[1, 2], json!({ "stomp": 2 }));
    settle(&mut room);
    let z = room.players.iter().position(|p| p.team == 1).expect("a zombie");
    let h = 1 - z;
    assert_eq!(room.players[h].team, 2, "a survivor");
    let (evs, _) = drop_on(&mut room, h, z, 0.0, 5.0);
    assert_eq!(evs.len(), 1, "a survivor stomping a zombie: {evs:?}");
    assert!(room.players[z].alive && room.players[z].stun > 0 && room.players[z].team == 1, "only squashed");
    for _ in 0..STOMP_EVERY + 40 {
        step_still(&mut room);
    }
    let (evs, _) = drop_on(&mut room, z, h, 0.0, 5.0);
    assert_eq!(evs.len(), 1, "a zombie stomping a survivor: {evs:?}");
    assert!(room.players[h].alive && room.players[h].team == 1, "turned, not popped");
}
