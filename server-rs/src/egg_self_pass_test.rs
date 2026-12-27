use super::*;
use crate::room::predict::Pred;

const UP: u32 = 1;
const RIGHT: u32 = 8;

/// a room on bst-egg: red 1 and blue 1, playing, the egg in play; blue parked in the bottom corner unless a case
/// moves them
fn room() -> (Room, usize, usize, Value, Value) {
    let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/bst-egg.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }, { "name": "B1", "team": 2 }]);
    let mut room = Room::from_map(&map, &base, &[1, 2]).expect("map engine");
    room.time_limit_ticks = 0;
    room.phase = PHASE_COUNTDOWN;
    room.egg_pregame();
    room.phase = PHASE_PLAYING;
    room.next.game_start = room.tick;
    room.eggs.egg.as_mut().unwrap().st.phase = Phase::Play;
    for _ in 0..5 {
        room.step();
    }
    let r = room.players.iter().position(|p| p.team == 1).unwrap();
    let b = room.players.iter().position(|p| p.team == 2).unwrap();
    assert!(room.players[r].alive && room.players[r].h >= 0 && room.players[b].alive && room.players[b].h >= 0);
    // (the seats' bots, and blue, parked along the bottom; nobody steers them here)
    let mut x = 24.5;
    for k in 0..room.players.len() {
        if k != r && room.players[k].h >= 0 {
            put(&mut room, k, x, 17.5, 0.0, 0.0);
            x += 2.0;
        }
    }
    (room, r, b, map, base)
}
fn put(room: &mut Room, i: usize, x: f64, y: f64, vx: f64, vy: f64) {
    let h = room.players[i].h;
    room.sim.set_transform(h, x, y, 0.0);
    room.sim.set_velocity(h, vx, vy);
    room.sim.set_angular_velocity(h, 0.0);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}

/// what a case saw: the tick after the throw each holder change came (who), the events of the egg and the pops, the
/// score, and per tick red's ball (bits) and the egg state its next step reads (holder, thrower, thrownAt), with the
/// keys of that step
#[derive(Debug, Default, Clone, PartialEq)]
struct Run {
    holds: Vec<(u32, u8)>,
    events: Vec<String>,
    score: [u32; 2],
    balls: Vec<[u64; 6]>,
    st: Vec<(u8, u8, i64, u32)>,
    t0: u32,
    red: u8,
    /// (every 20 ticks: red's place, the egg's place and speed; read on a failure)
    trace: Vec<String>,
}
impl Run {
    /// the first tick after the throw red caught it again (a catch of nobody's pass: their own)
    fn back(&self) -> Option<u32> {
        let me = format!(" catch {} None", self.red);
        self.events.iter().find(|e| e.ends_with(&me)).and_then(|e| e[2..e.find(' ').unwrap()].parse().ok())
    }
}

fn bits(b: &crate::sim::Body) -> [u64; 6] {
    [b.px.to_bits(), b.py.to_bits(), b.angle.to_bits(), b.vx.to_bits(), b.vy.to_bits(), b.w.to_bits()]
}

/// red holds the egg at (x, y) moving at v, presses `keys` every tick, throws along d on the next tick; n ticks; the
/// minimum planted at `min`; `blue`: where blue stands (else parked); `stop`: end once red holds it again
#[allow(clippy::too_many_arguments)]
fn play(min: i64, x: f64, y: f64, v: (f64, f64), keys: u32, d: (f64, f64), n: u32, blue: Option<(f64, f64)>, stop: bool) -> Run {
    let (mut room, r, b, _, _) = room();
    room.eggs.egg.as_mut().unwrap().self_pass = min;
    room.egg_give(r, "catch", None);
    put(&mut room, r, x, y, v.0, v.1);
    if let Some((bx, by)) = blue {
        put(&mut room, b, bx, by, 0.0, 0.0);
    }
    let red = room.players[r].id;
    room.players[r].keys = keys;
    room.players[b].keys = 0;
    room.step();
    room.egg_want_throw(red, d.0, d.1, crate::ticknum::Num::ZERO);
    let mut out = Run { t0: room.tick, red, ..Default::default() };
    let mut last = room.eggs.egg.as_ref().unwrap().st.holder;
    room.events.clear();
    for _ in 0..n {
        let st = room.eggs.egg.as_ref().unwrap().st.clone();
        out.st.push((st.holder, st.thrower, st.thrown_at, keys));
        room.players[r].keys = keys;
        room.players[b].keys = 0;
        room.step();
        let t = room.tick - out.t0;
        for e in room.events.drain(..) {
            match e {
                Event::Egg { how, id, by } => out.events.push(format!("t+{t} {how} {id} {by:?}")),
                Event::Pop { id, by, cause } => out.events.push(format!("t+{t} pop {id} {by:?} {cause}")),
                Event::Cap { id, team } => out.events.push(format!("t+{t} goal {id} {team}")),
                _ => {}
            }
        }
        let h = room.eggs.egg.as_ref().unwrap().st.holder;
        if h != last {
            out.holds.push((t, h));
            last = h;
        }
        let rb = room.players.iter().find(|p| p.id == red).map(|p| p.h).filter(|&h| h >= 0);
        out.balls.push(rb.map_or([0; 6], |h| bits(room.sim.body(h))));
        if t % 20 == 0 {
            let eb = room.sim.body(room.eggs.egg.as_ref().unwrap().h);
            let me = rb.map(|h| { let b = room.sim.body(h); (b.px, b.py) });
            out.trace.push(format!("t+{t} red {me:.2?} egg ({:.2}, {:.2}) v {:.2} on {}", eb.px, eb.py, js_hypot(eb.vx, eb.vy), eb.active));
        }
        if stop && h == red {
            break;
        }
    }
    out.score = room.score;
    out
}

/// thrown into a wall the thrower touches: back in their hands at t+1 before (no tick to tackle them in); with the rule
/// it passes them by and is theirs only after 0.35 s
#[test]
fn self_pass_point_blank_wall() {
    // (under the block's bottom face, y 3: x 20 to 25 of row 2)
    let (x, y) = (22.5, 3.0 + 0.476);
    let old = play(0, x, y, (0.0, 0.0), 0, (0.0, -1.0), 240, None, true);
    assert_eq!(old.back(), Some(1), "planted 0 (the rule before): {:?}", old.events);
    let new = play(SELF_PASS_TICKS, x, y, (0.0, 0.0), 0, (0.0, -1.0), 240, None, true);
    assert!(new.back().map_or(true, |t| t >= SELF_PASS_TICKS as u32), "caught back at {:?}: {:?}", new.back(), new.events);
    assert!(new.holds.iter().all(|h| h.1 == 0 || h.1 == new.red), "nobody else: {:?}", new.holds);
}

/// off a wall 2 tiles off: back at t+18 before, refused now (0.30 s < 0.35 s); 4 tiles off: t+51, the same now
#[test]
fn self_pass_off_a_wall() {
    let old2 = play(0, 22.5, 5.5, (0.0, 0.0), 0, (0.0, -1.0), 120, None, true);
    assert_eq!(old2.back(), Some(18), "planted 0, 2 tiles");
    let new2 = play(SELF_PASS_TICKS, 22.5, 5.5, (0.0, 0.0), 0, (0.0, -1.0), 120, None, true);
    assert_ne!(new2.back(), Some(18), "2 tiles: refused at 0.30 s");
    assert!(new2.back().map_or(true, |t| t >= 21));
    let old4 = play(0, 22.5, 7.5, (0.0, 0.0), 0, (0.0, -1.0), 120, None, true);
    let new4 = play(SELF_PASS_TICKS, 22.5, 7.5, (0.0, 0.0), 0, (0.0, -1.0), 120, None, true);
    assert_eq!((old4.back(), new4.back()), (Some(51), Some(51)), "4 tiles: the same tick either way");
    assert_eq!(old4, new4, "4 tiles: the same game to the bit");
    assert!(new4.events.iter().any(|e| e == &format!("t+51 catch {} None", new4.red)), "a plain catch: {:?}", new4.events);
}

/// in the open: running, throw ahead, keep running onto it (no wall): the egg outruns a thrower at half speed for a
/// second; the rule changes nothing there (the same game to the bit, planted or not)
#[test]
fn self_pass_open_field() {
    let old = play(0, 6.5, 8.5, (5.0, 0.0), RIGHT, (1.0, 0.0), 600, None, true);
    let new = play(SELF_PASS_TICKS, 6.5, 8.5, (5.0, 0.0), RIGHT, (1.0, 0.0), 600, None, true);
    assert_eq!(old, new, "the open field: the same either way");
    let t = new.back().unwrap_or_else(|| panic!("ran onto their own throw: {:?} {:?}", new.events, new.trace));
    eprintln!("open field: caught back at t+{t} ({:.2} s)", t as f64 / 60.0);
    assert!(t > 60, "not before the slow ends: t+{t}");
}

/// a thrower faster than the egg (a boost: 20 tiles/s) running through their own throw: before, at once; now not
/// before 0.35 s
#[test]
fn self_pass_faster_than_the_egg() {
    let old = play(0, 6.5, 8.5, (20.0, 0.0), RIGHT, (1.0, 0.0), 120, None, true);
    let new = play(SELF_PASS_TICKS, 6.5, 8.5, (20.0, 0.0), RIGHT, (1.0, 0.0), 120, None, true);
    eprintln!("boosted: before t+{:?}, now t+{:?}", old.back(), new.back());
    assert!(old.back().is_some_and(|t| t < 21), "planted 0: back at once ({:?})", old.back());
    assert!(new.back().map_or(true, |t| t >= 21), "now: {:?}", new.back());
}

/// an enemy in the throw's path catches it exactly as before (same tick, an intercept, the thrower popped), and a
/// tackle of the thrower in flight pops nobody (they don't hold it), as before
#[test]
fn self_pass_interception_unchanged() {
    let blue = Some((14.5, 8.5));
    let old = play(0, 8.5, 8.5, (0.0, 0.0), 0, (1.0, 0.0), 90, blue, false);
    let new = play(SELF_PASS_TICKS, 8.5, 8.5, (0.0, 0.0), 0, (1.0, 0.0), 90, blue, false);
    assert_eq!(old, new, "an interception: the same game to the bit");
    assert!(new.events.iter().any(|e| e.contains(" intercept ")) && new.events.iter().any(|e| e.contains(" pop ")), "{:?}", new.events);
    // (blue on top of red the tick after the throw: no pop, the egg flies on)
    let close = Some((9.3, 8.5));
    let old = play(0, 8.5, 8.5, (0.0, 0.0), 0, (0.0, 1.0), 30, close, false);
    let new = play(SELF_PASS_TICKS, 8.5, 8.5, (0.0, 0.0), 0, (0.0, 1.0), 30, close, false);
    assert_eq!(old, new);
    assert!(!new.events.iter().any(|e| e.contains(" pop ")), "{:?}", new.events);
}

/// a self-pass into the zone scores as a carry-in, 1 point (never a bank shot's 2), the same tick as before
#[test]
fn self_pass_scores_as_a_carry() {
    // (the zone red scores in: right or left)
    let (mut room, r, ..) = room();
    put(&mut room, r, 42.5, 10.5, 0.0, 0.0);
    let right = room.egg_in_goal(r);
    let mx = |x: f64| if right { x } else { 45.0 - x };
    let dir = if right { 1.0 } else { -1.0 };
    let keys = if right { RIGHT } else { 4 };
    let old = play(0, mx(39.5), 8.5, (3.0 * dir, 0.0), keys, (dir, 0.0), 180, None, false);
    let new = play(SELF_PASS_TICKS, mx(39.5), 8.5, (3.0 * dir, 0.0), keys, (dir, 0.0), 180, None, false);
    eprintln!("carry: {:?} score {:?}", new.events, new.score);
    let t = new.back().expect("caught back");
    assert!(t >= 21);
    assert!(new.events.iter().any(|e| e == &format!("t+{t} catch {} None", new.red)), "a plain catch, no pass or bank");
    assert!(new.events.iter().any(|e| e.contains(" goal ")) && new.score == [1, 0], "1 point: {:?}", new.score);
    assert_eq!(old.score, new.score, "the same score as before");
}

/// a new game, a goal or a drop ends the flight: the last thrower picks the loose egg up at once (no 0.35 s)
#[test]
fn self_pass_reset_clears() {
    let (mut room, r, ..) = room();
    let red = room.players[r].id;
    room.egg_give(r, "catch", None);
    put(&mut room, r, 10.5, 8.5, 0.0, 0.0);
    room.step();
    room.egg_want_throw(red, 1.0, 0.0, crate::ticknum::Num::ZERO);
    room.step();
    assert!(room.eggs.egg.as_ref().unwrap().in_flight() && room.eggs.egg.as_ref().unwrap().st.thrower == red);
    room.egg_reset();
    assert!(!room.eggs.egg.as_ref().unwrap().in_flight());
    let spot = room.eggs.egg.as_ref().unwrap().spot;
    put(&mut room, r, spot.0, spot.1, 0.0, 0.0);
    room.egg_after_step();
    assert_eq!(room.eggs.egg.as_ref().unwrap().st.holder, red, "the reset egg is anyone's at once");
    // (a drop mid-flight: the same)
    room.step();
    room.egg_want_throw(red, 1.0, 0.0, crate::ticknum::Num::ZERO);
    room.step();
    let e = room.eggs.egg.as_ref().unwrap();
    assert!(e.in_flight() && e.st.thrower == red);
    let (x, y) = room.egg_pos(r);
    room.egg_drop(x, y, None);
    room.egg_after_step();
    assert_eq!(room.eggs.egg.as_ref().unwrap().st.holder, red, "a dropped egg is anyone's at once");
}

/// the room says sp (the minimum's ticks) on Eggball only, for the page's catch guess
#[test]
fn self_pass_room_info() {
    let (room, ..) = room();
    assert_eq!(crate::session::room_info("x", &room, "local", None)["sp"], SELF_PASS_TICKS);
    for file in ["bpe-disc-f-keyterrain", "bpe-hoops-f-keygoal", "bpe-egg-f-keyterrain"] {
        let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/{file}.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
        let mut base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
        base["players"] = serde_json::json!([{ "name": "R1", "team": 1 }]);
        let room = Room::from_map(&map, &base, &[1]).expect("map engine");
        let sp = crate::session::room_info("x", &room, "local", None).get("sp").cloned();
        assert_eq!(sp, if file.contains("-egg-") { Some(SELF_PASS_TICKS.into()) } else { None }, "{file}");
    }
    let base: Value = serde_json::from_str(include_str!("../tests/room-base.json")).unwrap();
    let map: Value = serde_json::from_str(&std::fs::read_to_string(format!("{}/maps/abgame-ctf.json", env!("CARGO_MANIFEST_DIR"))).unwrap()).unwrap();
    let ctf = Room::from_map(&map, &base, &[]).expect("map engine");
    assert!(crate::session::room_info("x", &ctf, "local", None).get("sp").is_none());
}

/// the page's predictor through a self-pass (red running up, the egg off the block above and back into red's hands,
/// half speed after the throw, 0.9 holding it): put back where the room had red 1, 2, 4 or 8 ticks before and the
/// ticks since replayed, each with the egg's answer the page gives (shared/eggball.ts eggSpeedScale of the egg state
/// that step reads), every tick ends on the room's bits. Control: with no answer sent (scale 1) it leaves them
#[test]
fn self_pass_predictor_replay() {
    let run = play(SELF_PASS_TICKS, 22.5, 9.5, (0.0, -3.0), UP, (0.0, -1.0), 140, None, false);
    let t = run.back().expect("caught back");
    assert!(t >= 21 && (t as usize) + 30 < run.balls.len(), "the catch at t+{t}");
    let (_, _, _, map, base) = room();
    let red = run.red;
    let scale = |k: usize| -> f64 {
        // (eggSpeedScale: holder 0.9; the thrower under 60 ticks since the throw 0.5; else 1)
        let (holder, thrower, at, _) = run.st[k];
        let tick = (run.t0 + k as u32 + 1) as i64;
        if holder == red {
            0.9
        } else if thrower == red && (0..60).contains(&(tick - at)) {
            0.5
        } else {
            1.0
        }
    };
    let replay = |lag: usize, send: bool| -> Option<usize> {
        let mut p = Pred::open(&map, &base);
        p.ball(red, 1);
        for t in lag..run.balls.len() {
            let k0 = t + 1 - lag;
            let s = run.balls[k0 - 1].map(f64::from_bits);
            p.set(red, true, s[0], s[1], s[2], s[3], s[4], s[5]);
            for k in k0..=t {
                p.keys(red, run.st[k].3, 1 << 8);
                p.scale(red, if send { scale(k) } else { 1.0 });
                p.step(run.t0 + k as u32 + 1, PHASE_PLAYING);
            }
            if bits(p.room.sim.body(p.room.players[0].h)) != run.balls[t] {
                return Some(t);
            }
        }
        None
    };
    for lag in [1, 2, 4, 8] {
        assert_eq!(replay(lag, true), None, "lag {lag}: the replay left the room's bits");
        assert!(replay(lag, false).is_some(), "lag {lag}: the control saw nothing");
    }
}
