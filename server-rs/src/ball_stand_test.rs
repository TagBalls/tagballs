//! Standing on another ball (ball-stand, gravity feel 6: ballstand.rs): a ball dropped onto another on a gravity map,
//! and hopped onto one on a top-down map with Jump on. How far the two circles overlap and for how long, whether the top
//! ball stays, rolls off, jumps off; each against feel 5 (before) and feel 6 with its early hit off (the control).
//! `STAND` lines print the numbers (`cargo test ball_stand -- --nocapture`; STAND_LINES=<part of a name>: its ticks).
use super::{base, Event, Room, PHASE_PLAYING};
use crate::sim::{KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

const W: usize = 24;
/// a tile on the page (constants.ts TILE_PX)
pub(crate) const PX: f64 = 40.0;
const R: f64 = 0.475;
const FLOOR: f64 = 15.0;
const G: f64 = 11.0;
const KEY_JUMP: u32 = 128;

/// gravity `g` (0: top-down, Jump on), 24 by 16, a floor at row 15
pub(crate) fn map(g: f64) -> Value {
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
    let mut m = json!({ "id": "stand-lab", "name": "Stand lab", "author": "test", "mode": "ctf", "gravity": g, "tiles": rows });
    if g == 0.0 {
        m["jump"] = true.into();
    }
    m
}
/// a private game on gravity `g` playing feel `feel` (5: before ball-stand), playing; `rules` the host's
pub(crate) fn room_feel(g: f64, teams: &[u8], rules: Value, feel: u32) -> Room {
    let m = map(g);
    let names: Vec<String> = (0..teams.len()).map(|k| format!("P{k}")).collect();
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": rules.clone() } }));
    b["phys"]["gravityFeel"] = feel.into();
    b["players"] = Value::Array(names.iter().zip(teams).map(|(n, t)| json!({ "name": n, "team": t })).collect());
    let mut room = Room::from_map(&m, &b, teams).expect("map engine");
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
pub(crate) fn place(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.sim.set_angular_velocity(h, 0.0);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}
fn pos(room: &Room, i: usize) -> (f64, f64, f64, f64) {
    let b = room.sim.body(room.players[i].h);
    (b.px, b.py, b.vx, b.vy)
}
/// how far the two balls' circles overlap (tiles; under 0 apart)
pub(crate) fn overlap(room: &Room, a: usize, b: usize) -> f64 {
    let ((ax, ay, ..), (bx, by, ..)) = (pos(room, a), pos(room, b));
    room.radius_of(a) + room.radius_of(b) - (ax - bx).hypot(ay - by)
}
/// is `a` on top of `b` (its middle above b's by more than half the sum of the radii)?
fn on_top(room: &Room, a: usize, b: usize) -> bool {
    let ((_, ay, ..), (_, by, ..)) = (pos(room, a), pos(room, b));
    by - ay > 0.5 * (room.radius_of(a) + room.radius_of(b))
}
fn pops(room: &Room) -> usize {
    room.events.iter().filter(|e| matches!(e, Event::Pop { .. })).count()
}
/// every ball's body to the bit, for runs that must be the same
fn bodies(room: &Room) -> Vec<[u64; 6]> {
    room.players.iter().filter(|p| p.h >= 0).map(|p| {
        let b = room.sim.body(p.h);
        [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
    }).collect()
}

/// a run's numbers: the most overlap (tiles) and when, the top ball's fall speed the tick before the first touch, ticks over
/// 1 px and over 3 px, ticks over 1 px from the third tick after the first touch on, the overlap after settling (mean of
/// the last 30 ticks on top), ticks on top, pops, every tick's bodies
#[derive(Debug, Default, Clone)]
pub(crate) struct Run {
    pub most: f64,
    pub most_at: usize,
    pub fall: f64,
    pub over1: usize,
    pub over3: usize,
    pub late1: usize,
    /// the top ball's fastest rise in the 6 ticks after the first touch (tiles/s, up positive)
    pub rebound: f64,
    pub rest: f64,
    pub stayed: usize,
    pub pops: usize,
    pub lines: Vec<String>,
    pub bodies: Vec<Vec<[u64; 6]>>,
}
/// steps the room `n` ticks with keys from `keys(tick, room)` for (top, bottom)
fn run(room: &mut Room, top: usize, bot: usize, n: usize, keys: &dyn Fn(usize, &Room) -> (u32, u32)) -> Run {
    let mut r = Run::default();
    let mut tail = vec![];
    let mut left = false;
    let mut first: Option<usize> = None;
    let mut vy_before = 0.0;
    for t in 0..n {
        let (kt, kb) = keys(t, room);
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.players[top].keys = kt;
        room.players[bot].keys = kb;
        room.step();
        r.pops += pops(room);
        r.bodies.push(bodies(room));
        if !room.players[top].alive || !room.players[bot].alive {
            r.lines.push(format!("t{t} a ball popped"));
            break;
        }
        let o = overlap(room, top, bot);
        if o > -0.5 / PX && first.is_none() {
            first = Some(t);
        }
        if first == Some(t) {
            r.fall = vy_before;
        }
        if o > r.most {
            r.most = o;
            r.most_at = t;
        }
        vy_before = pos(room, top).3;
        if first.is_some_and(|f| t <= f + 6) {
            r.rebound = r.rebound.max(-vy_before);
        }
        if o * PX > 1.0 {
            r.over1 += 1;
            if first.is_some_and(|f| t >= f + 3) {
                r.late1 += 1;
            }
        }
        if o * PX > 3.0 {
            r.over3 += 1;
        }
        let up = on_top(room, top, bot);
        if up && !left && o > -0.02 {
            r.stayed = t + 1;
            tail.push(o);
        } else if r.stayed > 0 {
            left = true;
        }
        let ((ax, ay, avx, avy), (bx, by, ..)) = (pos(room, top), pos(room, bot));
        if t < 60 || t % 10 == 0 {
            r.lines.push(format!("t{t:3} keys {kt:3} ovl {:+6.2}px dx {:+.3} dy {:+.3} vtop ({:+.2},{:+.2}) top {}", o * PX, ax - bx, ay - by, avx, avy, up as u8));
        }
    }
    let k = tail.len().saturating_sub(30);
    if !tail[k..].is_empty() {
        r.rest = tail[k..].iter().sum::<f64>() / tail[k..].len() as f64;
    }
    r
}
fn none(_: usize, _: &Room) -> (u32, u32) {
    (0, 0)
}
fn show(name: &str, r: &Run) {
    eprintln!("STAND {name}: most {:.2} px at t{} (falling {:.2} t/s, {:.2} px a tick), over 1 px {} ticks ({} from the 3rd tick of the touch), over 3 px {}, rebound {:.2} t/s, resting {:.2} px, on top {} ticks ({:.2} s), pops {}", r.most * PX, r.most_at, r.fall, r.fall / 60.0 * PX, r.over1, r.late1, r.over3, r.rebound, r.rest * PX, r.stayed, r.stayed as f64 / 60.0, r.pops);
    if std::env::var("STAND_LINES").is_ok_and(|v| name.contains(v.as_str())) {
        for l in &r.lines {
            eprintln!("  {l}");
        }
    }
}
/// a gravity map: `top` dropped from `h` tiles over `bot` resting on the floor, offset `dx`
fn drop(room: &mut Room, top: usize, bot: usize, h: f64, dx: f64) {
    place(room, bot, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
    place(room, top, 4.5, FLOOR - R - 0.001, 0.0, 0.0);
    for _ in 0..30 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.step();
    }
    let (bx, by, ..) = pos(room, bot);
    place(room, top, bx + dx, by - 2.0 * R - h, 0.0, 0.0);
}
/// small corrections, as a player balancing: toward the bottom ball's middle when off it by more than `dead` tiles
fn balance(dead: f64) -> impl Fn(usize, &Room) -> (u32, u32) {
    move |_, room: &Room| {
        let ((ax, ..), (bx, ..)) = (pos(room, 0), pos(room, 1));
        let d = ax - bx;
        (if d > dead { KEY_LEFT } else if d < -dead { KEY_RIGHT } else { 0 }, 0)
    }
}
/// a case on feel 6 (the control `off`: the early hit off) or feel 5
fn case(feel: u32, off: bool, coll: u32, teams: &[u8], f: impl FnOnce(&mut Room) -> Run) -> Run {
    super::ballstand::TRY_OFF.with(|c| c.set(off));
    let mut room = room_feel(G, teams, json!({ "collide": coll }), feel);
    let r = f(&mut room);
    super::ballstand::TRY_OFF.with(|c| c.set(false));
    r
}
fn drop_case(feel: u32, off: bool, coll: u32, h: f64, dx: f64, n: usize, keys: &dyn Fn(usize, &Room) -> (u32, u32)) -> Run {
    case(feel, off, coll, &[1, 1], |room| {
        drop(room, 0, 1, h, dx);
        run(room, 0, 1, n, keys)
    })
}
/// (name, feel, ballstand.rs TRY_OFF): feel 5, the control (feel 6 with the early hit off), feel 6 as built
const VARIANTS: [(&str, u32, bool); 3] = [("feel 5", 5, false), ("feel 6 control (no early hit)", 6, true), ("feel 6", 6, false)];

/// landing on a still ball: on feel 6 the balls are never over 1 px into each other (most under 0.5 px), a resting ball
/// is in by under 0.25 px and the rebound is the bounce's (0.2 of the speed in, plus a quarter tile a second); feel 5 and
/// the control sink by up to a tick of the fall, stay over 1 px in for a third of a second or more and rest 0.5 px or
/// more in. Drops of 0.5 to 5 tiles, straight and off-centre, and a fast fall.
#[test]
fn ball_stand_lands_solid() {
    let down = |t: usize, _: &Room| (if t < 40 { KEY_DOWN } else { 0 }, 0);
    let cases: [(&str, f64, f64, &dyn Fn(usize, &Room) -> (u32, u32)); 5] = [("drop 0.5", 0.5, 0.03, &none), ("drop 2", 2.0, 0.03, &none), ("drop 2 off-centre", 2.0, 0.2, &none), ("drop 5", 5.0, 0.03, &none), ("drop 3 fast fall", 3.0, 0.03, &down)];
    for (name, h, dx, keys) in cases {
        // (the same drop onto the floor, for reference: how far in and how fast back up)
        let mut room = room_feel(G, &[1, 1], json!({}), 6);
        place(&mut room, 1, 4.5, FLOOR - R - 0.001, 0.0, 0.0);
        place(&mut room, 0, 12.5, FLOOR - R - h, 0.0, 0.0);
        let (mut deep, mut up, mut hit) = (0.0f64, 0.0f64, None);
        for t in 0..120 {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            room.players[0].keys = keys(t, &room).0;
            room.step();
            let (_, y, _, vy) = pos(&room, 0);
            deep = deep.max(y - (FLOOR - R));
            if hit.is_none() && y - (FLOOR - R) > -0.01 {
                hit = Some(t);
            }
            if hit.is_some_and(|k| t <= k + 6) {
                up = up.max(-vy);
            }
        }
        eprintln!("STAND floor {name}: in by up to {:.2} px, rebound {up:.2} t/s", deep * PX);
        let mut seen = vec![];
        for (vn, feel, off) in VARIANTS {
            let r = drop_case(feel, off, 0, h, dx, 240, keys);
            show(&format!("{vn} {name}"), &r);
            seen.push(r);
        }
        let (old, ctl, new) = (&seen[0], &seen[1], &seen[VARIANTS.len() - 1]);
        assert!(new.most * PX < 0.5 && new.over1 == 0, "{name}: in by up to {:.2} px, over 1 px {} ticks", new.most * PX, new.over1);
        assert!(new.rebound <= 0.2 * new.fall + 0.25, "{name}: rebound {:.2} t/s after a fall at {:.2}", new.rebound, new.fall);
        assert!(new.rest * PX < 0.25 || new.stayed < 40, "{name}: resting {:.2} px in", new.rest * PX);
        if h >= 2.0 && dx < 0.1 {
            for (c, r) in [("feel 5", old), ("control", ctl)] {
                assert!(r.late1 >= 20 && r.rest * PX >= 0.5, "{name}: {c} sank as before: {} late ticks, resting {:.2} px", r.late1, r.rest * PX);
            }
        }
    }
}

/// standing: with no key the top ball stays a moment and rolls off (0.5 to 3 s); with small corrections it stays the
/// whole 4 s
#[test]
fn ball_stand_stays_and_rolls_off() {
    let still = drop_case(6, false, 0, 1.0, 0.03, 240, &none);
    show("feel 6 drop 1 no key", &still);
    assert!(still.stayed >= 30 && still.stayed < 200, "rolled off after {} ticks", still.stayed);
    for dead in [0.03, 0.08] {
        let r = drop_case(6, false, 0, 1.0, 0.03, 240, &balance(dead));
        show(&format!("feel 6 drop 1 balancing {dead}"), &r);
        assert_eq!(r.stayed, 240, "balancing at {dead}: stayed {} ticks", r.stayed);
        assert!(r.late1 == 0, "balancing at {dead}: over 1 px {} ticks", r.late1);
    }
    // (a moving lower ball: the rider stays a while, the overlap bound holds; the lower ball carries the weight)
    let r = case(6, false, 0, &[1, 1], |room| {
        drop(room, 0, 1, 0.5, 0.0);
        let mut r = run(room, 0, 1, 70, &|t, _| (0, if t > 30 { KEY_RIGHT } else { 0 }));
        r.fall = pos(room, 1).2;
        r
    });
    show("feel 6 bottom moves right", &r);
    assert!(r.late1 == 0 && r.stayed >= 40, "a moving ball under: {} late ticks, on top {}", r.late1, r.stayed);
    let alone = case(6, false, 0, &[1, 1], |room| {
        place(room, 1, 12.5, FLOOR - R - 0.001, 0.0, 0.0);
        place(room, 0, 3.5, FLOOR - R - 0.001, 0.0, 0.0);
        let mut r = run(room, 0, 1, 70, &|t, _| (0, if t > 30 { KEY_RIGHT } else { 0 }));
        r.fall = pos(room, 1).2;
        r
    });
    eprintln!("STAND the lower ball's speed after 39 ticks of right: ridden {:.3}, alone {:.3}", r.fall, alone.fall);
    assert!(r.fall < alone.fall * 0.8 && r.fall > alone.fall * 0.2, "the lower ball feels the weight: {:.3} against {:.3}", r.fall, alone.fall);
}

/// jumping off the top: standing on a ball is footing, and the jump off it rises as one off the floor
#[test]
fn ball_stand_jump_off() {
    let jump = |on_ball: bool| {
        let mut room = room_feel(G, &[1, 1], json!({}), 6);
        if on_ball {
            drop(&mut room, 0, 1, 0.5, 0.0);
        } else {
            place(&mut room, 0, 6.5, FLOOR - R - 0.001, 0.0, 0.0);
        }
        let (mut up, mut ground) = (0.0f64, false);
        for t in 0..80 {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            if t == 59 {
                ground = room.is_grounded_now(room.players[0].h, 1.0) && (!on_ball || on_top(&room, 0, 1));
            }
            room.players[0].keys = if (60..64).contains(&t) { KEY_UP } else { 0 };
            room.step();
            if t >= 60 {
                up = up.min(pos(&room, 0).3);
            }
        }
        (ground, -up)
    };
    let (g1, u1) = jump(true);
    let (g2, u2) = jump(false);
    eprintln!("STAND jump off a ball: footing {g1}, fastest rise {u1:.3}; off the floor {g2}, {u2:.3}");
    assert!(g1 && g2, "footing on the ball {g1}, on the floor {g2}");
    assert!((u1 - u2).abs() < 0.05, "the jump off a ball rises at {u1:.3}, off the floor {u2:.3}");
}

/// an enemy under you: today's touch rule decides (CTF, nobody carrying: nobody pops); feel 6 lands as on a teammate.
/// Collisions off: feel 5 and feel 6 to the bit (the balls pass through: nothing to stand on)
#[test]
fn ball_stand_enemy_and_collisions_off() {
    let r = case(6, false, 0, &[1, 2], |room| {
        drop(room, 0, 1, 2.0, 0.03);
        run(room, 0, 1, 120, &none)
    });
    show("feel 6 drop 2 on an enemy", &r);
    assert_eq!(r.pops, 0);
    assert!(r.late1 == 0 && r.stayed >= 30, "on an enemy: {} late ticks, on top {}", r.late1, r.stayed);
    let bal = balance(0.03);
    for (name, h, keys) in [("drop 2", 2.0, &none as &dyn Fn(usize, &Room) -> (u32, u32)), ("drop 1 balancing", 1.0, &bal)] {
        let a = drop_case(5, false, 2, h, 0.03, 120, keys);
        let b = drop_case(6, false, 2, h, 0.03, 120, keys);
        show(&format!("collisions off feel 6 {name}"), &b);
        assert!(b.most * PX > 30.0, "collisions off: they pass through ({:.2} px)", b.most * PX);
        assert!(a.bodies == b.bodies, "collisions off, {name}: feel 6 moved a ball");
    }
}

/// top-down with Jump on: a hop comes down on a still ball put under it in the air. Feel 6 changes nothing there (to the
/// bit); the overlap is pushed out smoothly (under 6 px in any one tick), with no pop between teammates or enemies
/// carrying nothing; collisions off: they stay overlapped
#[test]
fn ball_stand_top_down_hop() {
    for (coll, teams) in [(0, [1u8, 1u8]), (0, [1, 2]), (2, [1, 1])] {
        let mut runs = vec![];
        for feel in [5, 6] {
            let mut room = room_feel(0.0, &teams, json!({ "collide": coll }), feel);
            assert!(room.jump_on());
            place(&mut room, 1, 5.5, 8.5, 0.0, 0.0);
            place(&mut room, 0, 12.5, 8.5, 0.0, 0.0);
            let mut r = Run::default();
            let (mut last, mut snap, mut landed, mut gone) = (0.0, 0.0f64, None, None);
            for t in 0..120 {
                for p in room.players.iter_mut() {
                    p.keys = 0;
                }
                room.players[0].keys = if t == 0 { KEY_JUMP } else { 0 };
                if t == 4 {
                    place(&mut room, 1, 12.6, 8.5, 0.0, 0.0);
                }
                room.step();
                r.pops += pops(&room);
                r.bodies.push(bodies(&room));
                let o = overlap(&room, 0, 1);
                if t > 4 {
                    if landed.is_none() && !room.flying(0) {
                        landed = Some(t);
                    }
                    if landed.is_some() {
                        snap = snap.max((last - o) * PX);
                        if gone.is_none() && o * PX <= 1.0 {
                            gone = Some(t);
                        }
                    }
                    r.most = r.most.max(o);
                }
                last = o;
                if t % 3 == 0 || landed.is_some_and(|l| t < l + 8) {
                    r.lines.push(format!("t{t:3} ovl {:+6.2}px air {}", o * PX, room.flying(0) as u8));
                }
            }
            let name = format!("feel {feel} top-down hop onto a ball, collide {coll} teams {teams:?}");
            eprintln!("STAND {name}: landed t{landed:?} {:.2} px in, under 1 px at t{gone:?}, most pushed out in a tick {snap:.2} px, pops {}", r.most * PX, r.pops);
            if std::env::var("STAND_LINES").is_ok_and(|v| name.contains(v.as_str())) {
                for l in &r.lines {
                    eprintln!("  {l}");
                }
            }
            assert_eq!(r.pops, 0, "{name}");
            assert!(snap < 6.0, "{name}: pushed out by {snap:.2} px in one tick");
            if coll == 0 {
                assert!(gone.is_some(), "{name}: still overlapped");
            }
            runs.push(r);
        }
        assert!(runs[0].bodies == runs[1].bodies, "top-down: feel 6 moved a ball");
    }
}
