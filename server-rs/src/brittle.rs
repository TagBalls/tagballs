//! Brittle platforms (grav-brittle, traps.rs): a crumbling tile with TrapOpt `brittle` on a gravity map. Tests only: the
//! rule lives in traps.rs (the slab, brittle_back, brittle_reset), the resets in room.rs reset_game and runs.rs.
use super::predict::Pred;
use super::{base, Room, PHASE_PLAYING};
use crate::sim::KEY_UP;
use serde_json::{json, Value};

const W: i64 = 24;
/// the ball's radius on this map
const R: f64 = 0.475;

/// gravity 11, 24 by 16, a floor at row 15; brittle tiles at row 10, x 10 to 12 and x 16 (each on its own unless
/// `grouped`: x 10 to 12 one patch), Breaks after `warn`, Returns after `back` (None: never; regrow the default 0.8)
fn map(warn: f64, back: Option<f64>, grouped: bool, brittle: bool) -> Value {
    let mut rows = vec!["#".repeat(W as usize)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(W as usize - 2)).chars().collect();
        if y == 10 {
            for x in [10, 11, 12, 16] {
                r[x] = '÷';
            }
        }
        if y == 14 {
            r[2] = 'r';
            r[21] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(W as usize));
    let mut traps = serde_json::Map::new();
    for x in [10, 11, 12, 16] {
        let mut o = json!({ "warn": warn, "off": back.map_or(-1.0, |b| b - 0.8) });
        if brittle {
            o["brittle"] = true.into();
        }
        if !grouped || x == 16 {
            o["single"] = true.into();
        }
        traps.insert(format!("{x},10"), o);
    }
    json!({ "id": "brittle-lab", "name": "Brittle lab", "author": "test", "mode": "ctf", "gravity": 11, "tiles": rows, "traps": traps })
}

fn room_of(map: &Value, names: &[&str]) -> Room {
    room_teams(map, names, &vec![1u8; names.len()])
}
fn room_teams(map: &Value, names: &[&str], teams: &[u8]) -> Room {
    let mut b: Value = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false } }));
    b["players"] = Value::Array(names.iter().zip(teams).map(|(n, t)| json!({ "name": n, "team": t })).collect());
    let mut room = Room::from_map(map, &b, teams).expect("map engine");
    room.is_private = true;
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
fn who(room: &Room, name: &str) -> usize {
    room.players.iter().position(|p| p.name == name).unwrap()
}
fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}
/// the brittle tile at (x, 10): its crumble, feature and body
fn tile(room: &Room, x: i64) -> (usize, usize, i32) {
    let n = *room.traps.at.get(&(10 * W + x)).expect("a crumbling tile");
    (n, room.traps.crumbles[n].feat, room.traps.bodies[n])
}
fn step_still(room: &mut Room) {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    room.step();
}
/// a ball put standing on the tile at (x, 10), then stepped until it sets it off: the set-off tick
fn stand_until_set_off(room: &mut Room, i: usize, x: i64) -> u32 {
    let (_, fi, _) = tile(room, x);
    place(room, i, x as f64 + 0.5, 10.0 - R - 0.01, 0.0, 0.0);
    for _ in 0..30 {
        step_still(room);
        if room.feats[fi].s != 0 {
            return room.feats[fi].u;
        }
    }
    panic!("standing on its top never set it off");
}
fn y_of(room: &Room, i: usize) -> f64 {
    room.sim.body(room.players[i].h).py
}

/// standing on its top: still solid while it cracks, gone at exactly Breaks after, and the ball falls through; its
/// neighbour (a tile on its own) untouched; a thin slab (the top half of its tile)
#[test]
fn top_touch_breaks_at_break_after() {
    for warn in [0.2, 0.8, 5.0] {
        let mut room = room_of(&map(warn, Some(3.0), false, true), &["A"]);
        let i = who(&room, "A");
        let (n, fi, h) = tile(&room, 11);
        let u = stand_until_set_off(&mut room, i, 11);
        let ticks = (warn * 60.0).round() as u32;
        assert_eq!(room.traps.crumbles[n].warn as u32, ticks);
        let mut gone = None;
        for _ in 0..ticks + 5 {
            step_still(&mut room);
            if !room.sim.body(h).active && gone.is_none() {
                gone = Some(room.tick);
            }
            if gone.is_none() {
                assert!(y_of(&room, i) < 10.0 - R + 0.02, "warn {warn}: still standing while it cracks");
            }
        }
        assert_eq!(gone, Some(u + ticks), "warn {warn}: gone at exactly Breaks after");
        for _ in 0..60 {
            step_still(&mut room);
        }
        assert!(y_of(&room, i) > 11.0, "warn {warn}: fell through");
        let (_, f10, h10) = tile(&room, 10);
        assert!(room.feats[f10].s == 0 && room.sim.body(h10).active, "warn {warn}: its neighbour on its own untouched");
        let _ = fi;
    }
    // (the slab: its shapes' boxes span y 10 to 10.5)
    let room = room_of(&map(0.8, Some(3.0), false, true), &["A"]);
    let (_, _, h) = tile(&room, 11);
    let ys: Vec<f64> = room.sim.shapes.iter().flatten().filter(|s| s.body == h).flat_map(|s| s.poly.clone().unwrap().into_iter().map(|q| q.1)).collect();
    assert!(ys.iter().all(|&y| y == 10.0 || y == 10.5), "{ys:?}");
    // (control: a plain crumbling tile keeps its whole tile)
    let room = room_of(&map(0.8, Some(3.0), false, false), &["A"]);
    let (_, _, h) = tile(&room, 11);
    assert!(room.sim.shapes.iter().flatten().filter(|s| s.body == h).any(|s| s.poly.as_ref().unwrap().iter().any(|q| q.1 == 11.0)));
}

/// a ball against its side (sliding down it, or pressing into it) or hitting its underside never starts the crack
#[test]
fn side_and_underside_do_not_start_it() {
    let cases = [("left side", 10.0 - R - 0.005, 10.25, 3.0, 0.0), ("right side", 13.0 + R + 0.005, 10.25, -3.0, 0.0), ("underside", 11.5, 10.5 + R + 0.3, 0.0, -9.0)];
    for (name, x, y, vx, vy) in cases {
        let mut room = room_of(&map(0.8, Some(3.0), false, true), &["A"]);
        let i = who(&room, "A");
        place(&mut room, i, x, y, vx, vy);
        for _ in 0..40 {
            step_still(&mut room);
        }
        for tx in [10, 11, 12] {
            let (_, fi, h) = tile(&room, tx);
            assert!(room.feats[fi].s == 0 && room.sim.body(h).active, "{name}: tile {tx} not set off");
        }
    }
}

/// gone for Returns after (off + regrow), then back, whole and ready (feature 0, 0); one touch only: standing on it
/// while it cracks never moves the set-off tick
#[test]
fn returns_after_and_one_touch() {
    let mut room = room_of(&map(0.8, Some(3.0), false, true), &["A"]);
    let i = who(&room, "A");
    let (n, fi, h) = tile(&room, 11);
    let u = stand_until_set_off(&mut room, i, 11);
    let c = room.traps.crumbles[n].clone();
    assert_eq!((c.warn, c.off, c.regrow), (48, 132, 48));
    let mut back = None;
    for _ in 0..400 {
        step_still(&mut room);
        if room.tick < u + 48 {
            assert_eq!(room.feats[fi].u, u, "one touch: the set-off tick stays");
        }
        if room.tick > u + 48 && room.sim.body(h).active && back.is_none() {
            back = Some(room.tick);
        }
    }
    assert_eq!(back, Some(u + 48 + 132 + 48), "back at exactly Breaks after + Returns after");
    assert_eq!((room.feats[fi].s, room.feats[fi].u), (0, 0), "whole and ready again");
    // (and it breaks again under a ball, as the first time)
    let u2 = stand_until_set_off(&mut room, i, 11);
    assert!(u2 > u + 228);
}

/// due back with a ball in its space: it waits (gone, never solid round the ball) and comes back within BRITTLE_WAIT
/// ticks of the space clearing, never pushing the ball
#[test]
fn waits_for_a_clear_space() {
    let mut room = room_of(&map(0.8, Some(1.0), false, true), &["A"]);
    let i = who(&room, "A");
    let (_, fi, h) = tile(&room, 11);
    let u = stand_until_set_off(&mut room, i, 11);
    let due = u + 48 + 60;
    // (held in the slab's space from before it is due until well after)
    while room.tick < due + 90 {
        if room.tick + 20 >= due {
            place(&mut room, i, 11.5, 10.25, 0.0, 0.0);
        }
        step_still(&mut room);
        if room.tick + 19 >= due {
            assert!(!room.sim.body(h).active, "never back round the ball (tick {})", room.tick);
            assert!(room.feats[fi].s != 0);
        }
    }
    // (moved to the floor: back within 6 ticks)
    place(&mut room, i, 4.5, 15.0 - R - 0.01, 0.0, 0.0);
    let clear = room.tick;
    for _ in 0..7 {
        step_still(&mut room);
    }
    assert!(room.sim.body(h).active && room.feats[fi].s == 0, "back once clear (from tick {clear})");
    // (control: a ball standing beside it on solid ground right at its edge doesn't hold it)
    let mut room = room_of(&map(0.8, Some(1.0), false, true), &["A", "B"]);
    let (a, b) = (who(&room, "A"), who(&room, "B"));
    let (_, _, h16) = tile(&room, 16);
    let u = stand_until_set_off(&mut room, a, 16);
    place(&mut room, a, 4.5, 15.0 - R - 0.01, 0.0, 0.0);
    let mut back = None;
    while room.tick < u + 48 + 60 + 30 {
        // (B just above the slab's top, a hair over it, as a ball resting on it would be)
        place(&mut room, b, 16.5, 10.0 - R - 0.005, 0.0, 0.0);
        step_still(&mut room);
        if room.sim.body(h16).active && back.is_none() && room.tick > u + 48 {
            back = Some(room.tick);
        }
    }
    assert_eq!(back, Some(u + 108), "a ball resting where its top will be doesn't hold it");
}

/// Never: gone for good, until the round starts again (reset_game) or brittle_reset
#[test]
fn never_returns_until_reset() {
    let mut room = room_of(&map(0.8, None, false, true), &["A"]);
    let i = who(&room, "A");
    let (_, fi, h) = tile(&room, 11);
    stand_until_set_off(&mut room, i, 11);
    for _ in 0..1500 {
        step_still(&mut room);
        if room.tick % 100 == 0 {
            place(&mut room, i, 4.5, 15.0 - R - 0.01, 0.0, 0.0);
        }
    }
    assert!(!room.sim.body(h).active && room.feats[fi].s != 0, "still gone after 25 s");
    room.reset_game();
    assert_eq!((room.feats[fi].s, room.feats[fi].u), (0, 0));
    step_still(&mut room);
    assert!(room.sim.body(h).active, "whole at the round's start");
    // (control: a plain crumbling floor that never grows back is left as it was by a reset, as before)
    let mut room = room_of(&map(0.8, None, false, false), &["A"]);
    let i = who(&room, "A");
    let (_, fi, _) = tile(&room, 11);
    let u = stand_until_set_off(&mut room, i, 11);
    room.reset_game();
    assert_eq!((room.feats[fi].s, room.feats[fi].u), (1, u), "a plain crumbling floor: unchanged");
}

/// a reset (brittle_reset: a run started over, a respawn's restart) with a ball in a gone slab's space keeps the
/// clear-space rule: the slab stays gone while the ball is in it, and is whole the first tick the space is clear
#[test]
fn reset_waits_for_a_clear_space() {
    let mut room = room_of(&map(0.8, None, false, true), &["A"]);
    let i = who(&room, "A");
    let (n, fi, h) = tile(&room, 11);
    stand_until_set_off(&mut room, i, 11);
    for _ in 0..120 {
        step_still(&mut room);
    }
    assert!(!room.sim.body(h).active);
    place(&mut room, i, 11.5, 10.25, 0.0, 0.0);
    room.brittle_reset();
    assert!(room.feats[fi].s != 0 && room.traps.crumbles[n].owed, "owed, not whole round the ball");
    for _ in 0..30 {
        place(&mut room, i, 11.5, 10.25, 0.0, 0.0);
        step_still(&mut room);
        assert!(!room.sim.body(h).active && room.feats[fi].s != 0, "never back round the ball (tick {})", room.tick);
    }
    place(&mut room, i, 4.5, 15.0 - R - 0.01, 0.0, 0.0);
    step_still(&mut room);
    assert!(room.sim.body(h).active && room.feats[fi].s == 0 && !room.traps.crumbles[n].owed, "whole the first tick it is clear");
    // (control: the same reset with the space clear: whole at once)
    stand_until_set_off(&mut room, i, 11);
    for _ in 0..120 {
        step_still(&mut room);
    }
    place(&mut room, i, 4.5, 15.0 - R - 0.01, 0.0, 0.0);
    room.brittle_reset();
    assert_eq!((room.feats[fi].s, room.traps.crumbles[n].owed), (0, false));
}

/// two players: one's touch breaks a platform for both; a grouped patch (not on its own) breaks as one, so a ball on
/// its far end falls at the same tick; a tile on its own beside is untouched by either
#[test]
fn two_players_and_a_grouped_patch() {
    let mut room = room_of(&map(0.8, Some(3.0), true, true), &["A", "B"]);
    let (a, b) = (who(&room, "A"), who(&room, "B"));
    let (n10, fi, h) = tile(&room, 10);
    assert_eq!(tile(&room, 12).0, n10, "grouped: one patch");
    place(&mut room, b, 12.5, 10.0 - R - 0.01, 0.0, 0.0);
    let u = stand_until_set_off(&mut room, a, 10);
    for _ in 0..48 {
        step_still(&mut room);
    }
    assert_eq!(room.tick, u + 48);
    assert!(!room.sim.body(h).active && room.feats[fi].s != 0);
    for _ in 0..40 {
        step_still(&mut room);
    }
    assert!(y_of(&room, a) > 11.0 && y_of(&room, b) > 11.0, "both fell");
    let (_, f16, h16) = tile(&room, 16);
    assert!(room.feats[f16].s == 0 && room.sim.body(h16).active);
}

/// the predictor, fed the room's hazard states as the page is, has the platform gone at the same tick and the ball
/// falling through with the room's to the bit; with a jump off it just before it breaks, the platform the same
#[test]
fn predictor_agrees_with_the_room() {
    for jump in [false, true] {
        let m = map(0.8, Some(3.0), false, true);
        let mut room = room_of(&m, &["A"]);
        let i = who(&room, "A");
        let (id, team) = (room.players[i].id, room.players[i].team);
        let (n, fi, h) = tile(&room, 11);
        let u = stand_until_set_off(&mut room, i, 11);
        let b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false } }));
        let mut pred = Pred::open(&m, &b);
        pred.ball(id, team);
        let pb = room.sim.body(room.players[i].h).clone();
        pred.set(id, true, pb.px, pb.py, pb.angle, pb.vx, pb.vy, pb.w);
        let hz: Vec<f64> = (0..room.feats.len()).filter(|&k| room.feats[k].kind.hazard()).flat_map(|k| [room.feats[k].s as f64, room.feats[k].u as f64]).collect();
        pred.hazard_states(&hz);
        let ph = pred.room.traps.bodies[n];
        let pi = pred.room.players.iter().position(|p| p.id == id).unwrap();
        let mut worst: f64 = 0.0;
        for k in 0..120u32 {
            let keys = if jump && room.tick + 3 == u + 48 { KEY_UP } else { 0 };
            room.players[i].keys = keys;
            room.step();
            pred.keys(id, keys, 0);
            pred.step(room.tick, PHASE_PLAYING);
            assert_eq!(pred.room.sim.body(ph).active, room.sim.body(h).active, "jump {jump}: the platform the same at step {k}");
            let (ry, py) = (room.sim.body(room.players[i].h).py, pred.room.sim.body(pred.room.players[pi].h).py);
            worst = worst.max((ry - py).abs());
        }
        assert_eq!(room.feats[fi].u, u);
        eprintln!("brittle predictor: jump {jump}, worst {worst}");
        // (a jump: the page tells the predictor its jump state, ground_hint and jump, which this test doesn't: only the
        // platform is compared)
        assert!(jump || worst == 0.0, "the predictor's ball the room's to the bit as it falls through (worst {worst})");
    }
}

/// a run started over (the restart key) with only the runner's team on the field: every brittle platform whole again,
/// a Never one too; with someone of another team on the field nothing starts over and nothing is mended
#[test]
fn run_restart_mends_only_when_alone() {
    for others in [false, true] {
        let m = map(0.8, None, false, true);
        let mut room = if others { room_teams(&m, &["A", "B"], &[1, 2]) } else { room_of(&m, &["A"]) };
        let i = who(&room, "A");
        let (_, fi, h) = tile(&room, 11);
        let u = stand_until_set_off(&mut room, i, 11);
        for _ in 0..120 {
            step_still(&mut room);
        }
        assert!(!room.sim.body(h).active);
        room.restart_run(i);
        if others {
            assert_eq!((room.feats[fi].s, room.feats[fi].u), (1, u), "others on the field: as it was");
        } else {
            assert_eq!((room.feats[fi].s, room.feats[fi].u), (0, 0), "alone: whole again");
            step_still(&mut room);
            assert!(room.sim.body(h).active);
        }
    }
}
