//! The Jump 3D rule's ways out of the air and its flips:
//! A. every way a ball stops being in the engine's air (a landing, a fall, a pop by a spike, a tag or a bomb, a
//!    mode's own knock-out, a respawn in the air, a team switch, leaving) leaves it the floor's: no Space body, its floor
//!    body enabled, no in-the-air mark, its keys moving it and a fresh air jump in its next flight (Room::j3_release);
//! B. the rule flipped either way at every phase of a flight leaves the flight bit-identical to the same flight with
//!    no flip until it lands.
//! `cargo test -p tb-room --release --features space --lib jump3d_exits_test -- --test-threads=4 --nocapture`
use super::ball_stand_test::{place, room_feel};
use super::{base, Room, PHASE_PLAYING};
use crate::sim::KEY_RIGHT;
use serde_json::{json, Value};

const KEY_JUMP: u32 = 128;

fn step_keys(room: &mut Room, k0: u32) {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    room.players[0].keys = k0;
    room.step();
}

/// a floor with an open end on the right (the outside ' '), spawns at x 2 and 5
fn edge_map() -> Value {
    let mut rows = vec![format!("{}{}", "#".repeat(14), " ".repeat(10))];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}{}", ".".repeat(13), " ".repeat(10)).chars().collect();
        if y == 14 {
            r[2] = 'r';
            r[5] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push(format!("{}{}", "#".repeat(14), " ".repeat(10)));
    json!({ "id": "edge-lab", "name": "Edge lab", "author": "test", "mode": "ctf", "tiles": rows, "jump": true })
}

fn edge_room() -> Room {
    let m = edge_map();
    let rules = json!({ "jump3d": 1 });
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": rules.clone() } }));
    b["players"] = json!([{ "name": "P0", "team": 1 }, { "name": "P1", "team": 2 }]);
    let mut room = Room::from_map(&m, &b, &[1, 2]).expect("map engine");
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

fn flat_room() -> Room {
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": 1 }), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut room, 1, 18.5, 3.5, 0.0, 0.0);
    room
}

/// the four things every way out leaves (and none in the air): (Space body gone, floor owns it, no mark, keys move it,
/// a fresh air jump in its next flight)
fn owned_by_floor(room: &mut Room, name: &str) {
    let h = room.players[0].h;
    let e = room.eng.as_ref().unwrap();
    let dynamic = e.space.w.bodies.iter().filter(|(_, b)| b.is_dynamic()).count();
    assert!(e.airborne(h).is_none() && dynamic == e.air.len(), "{name}: the Space body is gone ({dynamic} dynamic, {} flying)", e.air.len());
    assert!(crate::engine::floor_enabled(h) && room.sim.bodies[h as usize].active, "{name}: the floor owns it");
    let z = room.sim.ground.as_ref().unwrap().air_of(h).z;
    assert!(!room.sim.bodies[h as usize].air3d && z == 0.0, "{name}: no in-the-air mark (air3d, z {z})");
    let x0 = room.sim.body(h).px;
    for _ in 0..60 {
        step_keys(room, KEY_RIGHT);
    }
    let moved = room.sim.body(room.players[0].h).px - x0;
    eprintln!("exit {name}: moved {moved:.3} after");
    assert!(moved > 1.0, "{name}: its keys move it on the floor (moved {moved:.3})");
    for _ in 0..30 {
        step_keys(room, 0);
    }
    let mut air = 0;
    for t in 0..80 {
        step_keys(room, if t < 2 || (12..14).contains(&t) { KEY_JUMP } else { 0 });
        air += room.eng.as_ref().unwrap().jumps.iter().filter(|j| j.1).count();
    }
    assert_eq!(air, 1, "{name}: its next flight has its air jump");
}

/// the table: each way out, from a ball in the air at t4 of a jump (the edge fall: rolling off the open end)
#[test]
fn jump3d_exits_every_way_out_of_the_air() {
    type Act = fn(&mut Room);
    let cases: [(&str, bool, Act); 9] = [
        ("landing", false, |_| {}),
        ("edge fall and pop", true, |_| {}),
        ("spike", false, |r| r.pop(0, None, "spike", None)),
        ("tag", false, |r| r.pop(0, Some(1), "tag", None)),
        ("bomb at a spot", false, |r| {
            let b = r.sim.body(r.players[0].h);
            let at = (b.px, b.py);
            r.pop(0, None, "bomb", Some(at))
        }),
        ("a mode's knock-out (not alive, switched off)", false, |r| {
            let h = r.players[0].h;
            r.players[0].alive = false;
            r.sim.set_active(h, false);
            r.players[0].respawn_at = r.tick + 30;
        }),
        ("respawned in the air", false, |r| r.spawn(0)),
        ("team switch", false, |r| r.set_team(0, 2, true)),
        ("leaving", false, |r| r.remove_player(0)),
    ];
    for (name, edge, act) in cases {
        let mut room = if edge { edge_room() } else { flat_room() };
        if edge {
            place(&mut room, 0, 13.0, 8.5, 6.25, 0.0);
            place(&mut room, 1, 3.5, 3.5, 0.0, 0.0);
            let mut n = 0;
            while !room.j3_air(0) {
                step_keys(&mut room, 0);
                n += 1;
                assert!(n < 100, "{name}: off the edge");
            }
        } else {
            for t in 0..4 {
                step_keys(&mut room, if t < 2 { KEY_JUMP } else { 0 });
            }
            assert!(room.j3_air(0), "{name}: in the air at t4");
        }
        let (id, h) = (room.players[0].id, room.players[0].h);
        act(&mut room);
        if name == "leaving" {
            let e = room.eng.as_ref().unwrap();
            assert!(room.players.iter().all(|p| p.id != id), "left");
            // (its Space body parked to the next tick: out of play, then gone)
            assert!(e.airborne(h).is_none() && e.air.is_empty() && e.space.w.bodies.iter().all(|(_, b)| !b.is_dynamic() || !b.is_enabled()), "leaving: the Space body is out of play");
            assert!(room.sim.bodies.get(h as usize).map_or(true, |b| !b.air3d), "leaving: no in-the-air mark");
            step_keys(&mut room, 0);
            assert!(room.eng.as_ref().unwrap().space.w.bodies.iter().all(|(_, b)| !b.is_dynamic()), "leaving: the Space body gone the next tick");
            continue;
        }
        if name != "landing" && name != "edge fall and pop" {
            // (at once: the engine holds no flight for it, its floor body has no mark; a mode that knocks a ball out
            // itself, not by a pop, is caught by the next tick's sweep, before that tick's inputs)
            if name.starts_with("a mode's") {
                assert!(room.eng.as_ref().unwrap().airborne(h).is_some(), "{name}: still flying until the sweep");
                step_keys(&mut room, 0);
            }
            let h = room.players[0].h;
            assert!(room.eng.as_ref().unwrap().airborne(h).is_none() && !room.sim.bodies[h as usize].air3d, "{name}: out of the air at once");
        }
        let mut n = 0;
        while !room.players[0].alive || room.j3_air(0) {
            step_keys(&mut room, 0);
            n += 1;
            assert!(n < 3000, "{name}: back on the floor");
        }
        for _ in 0..10 {
            step_keys(&mut room, 0);
        }
        owned_by_floor(&mut room, name);
    }
}

type Tick = (u64, u64, u64, u64, u64, bool, bool);
const FLIGHT_HASH: u64 = 0x05604b4b4d15e228;

/// an edge fall pops when the centre is 1 tile under the floor's top: pinned at
/// 6.25 and 18.75 tiles/s: popped on the tick its centre passes 1 tile under (the last centre seen in the air, the tick
/// before, between 0.8 and 1.0 under: one tick's fall there is 0.155)
#[test]
fn jump3d_fall_pops_one_tile_under() {
    for v in [6.25f64, 18.75] {
        let mut room = edge_room();
        place(&mut room, 0, 13.0, 8.5, v, 0.0);
        place(&mut room, 1, 3.5, 3.5, 0.0, 0.0);
        let (h, id) = (room.players[0].h, room.players[0].id);
        let mut last = f32::MAX;
        for t in 0..400 {
            step_keys(&mut room, 0);
            if room.events.iter().any(|e| matches!(e, super::Event::Pop { id: p, .. } if *p == id)) {
                eprintln!("fall at {v}: popped t{t}, last centre {last:.4}");
                assert!(last >= -1.0 && last < -0.8, "pops 1 tile under (last centre {last})");
                break;
            }
            if let Some(s) = room.eng.as_ref().unwrap().air_state(h) {
                last = s[5];
                assert!(t < 399 && s[5] >= -1.0, "popped once 1 tile under");
            }
        }
        assert!(last < 0.0, "fell");
    }
}
/// a jump at t0 with a fresh press at t12 (the air jump), keys from `keys`; the rule set to `flip.1` before tick
/// `flip.0`; per tick (x, y, vx, vy, z bits, on the engine, flying), today's hop's ball steps and hops
fn flight(rules: Value, flip: Option<(u32, u32)>, keys: fn(u32) -> u32) -> (Vec<Tick>, u32, u32) {
    let mut room = room_feel(0.0, &[1, 2], rules, 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut room, 1, 18.5, 3.5, 0.0, 0.0);
    let mut tr = vec![];
    for t in 0..120 {
        if let Some((_, v)) = flip.filter(|f| f.0 == t) {
            room.settings["rules"]["jump3d"] = json!(v);
        }
        step_keys(&mut room, keys(t));
        let h = room.players[0].h;
        let b = room.sim.body(h);
        let z = room.sim.ground.as_ref().unwrap().air_of(h).z;
        tr.push((b.px.to_bits(), b.py.to_bits(), b.vx.to_bits(), b.vy.to_bits(), z.to_bits(), room.j3_air(0), room.flying(0)));
    }
    (tr, room.hop_steps, room.hops)
}

fn first_diff(a: &[Tick], b: &[Tick]) -> Option<usize> {
    a.iter().zip(b).position(|(p, q)| p != q)
}

/// B: the rule off at each phase of an engine flight (the first tick after the hand-over, rising, the peak, falling,
/// the landing tick, the air jump's press and the tick after), and on during today's hop: the flight is the same bits
/// as with no flip, tick by tick, until well after it lands
#[test]
fn jump3d_rule_flip_at_every_phase() {
    let keys: fn(u32) -> u32 = |t| KEY_RIGHT | if t < 2 || (12..14).contains(&t) { KEY_JUMP } else { 0 };
    let (straight, hs, hops) = flight(json!({ "jump3d": 1 }), None, keys);
    assert_eq!((hs, hops), (0, 0));
    let up: Vec<usize> = (0..straight.len()).filter(|&t| straight[t].5).collect();
    let (rise, land) = (up[0], *up.last().unwrap() + 1);
    let peak = up.iter().copied().max_by(|&a, &b| f64::from_bits(straight[a].4).total_cmp(&f64::from_bits(straight[b].4))).unwrap();
    let phases = [("after the hand-over", rise as u32 + 1), ("rising", rise as u32 + 4), ("air jump press", 12), ("after the press", 13), ("peak", peak as u32), ("falling", (peak + land) as u32 / 2), ("landing tick", land as u32), ("hand-over tick (a hop)", rise as u32)];
    // (the flight itself pinned: every constant the hand-over and the flight read (JUMP_SPEED, AIR_JUMP_SPEED, GRAVITY,
    // LAND_TOL_Z, LAND_TOL_VZ, the damping kept in the air) moves these bits)
    let mut fh = 0xcbf29ce484222325u64;
    for t in &straight {
        for v in [t.0, t.1, t.2, t.3, t.4, t.5 as u64, t.6 as u64] {
            fh = (fh ^ v).wrapping_mul(0x100000001b3);
        }
    }
    eprintln!("flip: straight up t{rise} peak t{peak} lands t{land} flight hash {fh:016x}");
    assert_eq!((rise, peak, land, fh), (0, 24, 44, FLIGHT_HASH), "the pinned flight");
    for (name, at) in phases {
        let (b, hs, hops) = flight(json!({ "jump3d": 1 }), Some((at, 0)), keys);
        let d = first_diff(&straight, &b);
        eprintln!("flip off at {name} (t{at}): first differing tick {d:?}, hop steps {hs}, hops {hops}");
        if name.starts_with("hand-over tick") {
            // (the rule already off at the jump's tick: today's hop takes it, never the engine)
            assert!(hops >= 1 && b.iter().all(|t| !t.5), "{name}: a hop, not the engine's");
            continue;
        }
        assert_eq!(d.filter(|&k| k < land + 20), None, "{name}: the same flight to its landing");
        assert_eq!((hs, hops), (0, 0), "{name}: today's hop never moved it");
    }
    // today's hop with the rule turned on mid-hop: the hop flies it to its landing, the engine never takes it
    let keys: fn(u32) -> u32 = |t| KEY_RIGHT | if t < 2 { KEY_JUMP } else { 0 };
    let (hop, hs, hops) = flight(json!({ "jump3d": 0 }), None, keys);
    let up = hop.iter().filter(|t| t.6).count();
    assert!(hops >= 1 && hs > 0 && up > 4, "the control hops");
    for at in [1u32, 3, up as u32 / 2, up as u32] {
        let (b, hs2, hops2) = flight(json!({ "jump3d": 0 }), Some((at, 1)), keys);
        let d = first_diff(&hop, &b);
        eprintln!("flip on mid-hop at t{at}: first differing tick {d:?} (hop steps {hs} vs {hs2})");
        assert_eq!(d.filter(|&k| k < up + 1), None, "flip on at t{at}: the same hop to its landing");
        assert!(b.iter().all(|t| !t.5) && (hs2, hops2) == (hs, hops), "flip on at t{at}: the engine never took it");
    }
}

/// C (round 3): the ways out the table above has no row for: the game's end, a map change, a body handle given to a
/// new ball, the page's rewind and replay. Each runs with the rule on (the engine flies the jump) and off (today's hop,
/// the control): after the way out the ball is put at the same spot at rest and Right held 60 ticks; its x, y, vx, vy
/// must be the control's bits each tick (a ball the engine kept a hold on, air3d stuck or its floor body off, does not
/// move or moves otherwise)
fn after_exit(room: &mut Room, name: &str) -> Vec<[u64; 4]> {
    let i = 0;
    let h = room.players[i].h;
    if let Some(e) = room.eng.as_ref() {
        assert!(e.air.is_empty(), "{name}: no flight left in the engine");
    }
    assert!(!room.sim.bodies[h as usize].air3d && room.sim.bodies[h as usize].active, "{name}: the floor owns it");
    place(room, i, 6.5, 8.5, 0.0, 0.0);
    room.sim.set_angular_velocity(h, 0.0);
    let mut tr = vec![];
    for _ in 0..60 {
        step_keys(room, KEY_RIGHT);
        let b = room.sim.body(h);
        tr.push([b.px, b.py, b.vx, b.vy].map(f64::to_bits));
    }
    let moved = f64::from_bits(tr[59][0]) - 6.5;
    eprintln!("exit {name} ({}): moved {moved:.4} after", if room.j3_live() { "rule on" } else { "rule off" });
    assert!(moved > 1.0, "{name}: its keys move it (moved {moved:.4})");
    tr
}

fn to_play(room: &mut Room, name: &str) {
    for _ in 0..40 {
        step_keys(room, 0);
    }
    if room.phase != PHASE_PLAYING {
        room.start_countdown();
        room.phase_ends = room.tick + 1;
    }
    let mut n = 0;
    while room.phase != PHASE_PLAYING || !room.players[0].alive {
        step_keys(room, 0);
        n += 1;
        assert!(n < 6000, "{name}: back to play");
    }
    for _ in 0..10 {
        step_keys(room, 0);
    }
}

fn jumped(rule: u32) -> Room {
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": rule }), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut room, 1, 18.5, 3.5, 0.0, 0.0);
    for t in 0..4 {
        step_keys(&mut room, if t < 2 { KEY_JUMP } else { 0 });
    }
    assert!(room.flying(0), "in the air at t4 (rule {rule})");
    assert_eq!(room.j3_air(0), rule == 1, "the engine flies it only with the rule on");
    room
}

fn same_as_control(name: &str, act: fn(&mut Room)) {
    let mut tr = vec![];
    for rule in [1u32, 0] {
        let mut room = jumped(rule);
        act(&mut room);
        to_play(&mut room, name);
        tr.push(after_exit(&mut room, name));
    }
    assert_eq!(tr[0].iter().zip(&tr[1]).position(|(a, b)| a != b), None, "{name}: first tick off the rule-off control's bits");
}

#[test]
fn jump3d_exit_game_end() {
    same_as_control("game end", |r| r.end_game());
}

#[test]
fn jump3d_exit_map_change() {
    same_as_control("map change", |r| {
        // (straight into the catalog, no powerups: custom_admit's checks are not this test's)
        let mut m = edge_map();
        m["id"] = json!("edge-two");
        r.next.catalog.insert("edge-two".into(), super::nextgame::MapEntry { map: std::rc::Rc::new(m), pu_kinds: json!([]), mode: "ctf".into() });
        r.change_map("edge-two");
        assert_eq!(r.map_id(), "edge-two");
        assert!(!r.j3_live(), "the old map's engine is gone");
    });
}

#[test]
fn jump3d_exit_reused_handle() {
    same_as_control("reused handle", |r| {
        let h = r.players[0].h;
        r.remove_player(0);
        let id = r.add_player("N", None, Some(1)).expect("joined");
        let k = r.players.iter().position(|p| p.id == id).unwrap();
        r.players.swap(0, k);
        let mut n = 0;
        while r.players[0].h < 0 {
            step_keys(r, 0);
            n += 1;
            assert!(n < 600, "spawned");
        }
        eprintln!("reused handle: old {h} new {}", r.players[0].h);
        assert_eq!(r.players[0].h, h, "the new ball has the old handle");
    });
}

/// the page's rewind from the middle of an engine flight to a tick before the jump, then a replay without it: the
/// predictor's engine and floor are put back as they were (predict_j3.rs j3_rewind), and the ball rolls on Right as a
/// rule-off predictor's ball that never jumped does, bit for bit (the control has no jump: today's hop predictor keeps
/// a rewound hop's height, predict_back.rs, not this rule's)
#[test]
fn jump3d_exit_rewind_and_replay() {
    use super::predict::Pred;
    let map = super::ball_stand_test::map(0.0);
    let mut tr = vec![];
    for on in [true, false] {
        let b = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": on as u32 } } }));
        let mut p = Pred::open(&map, &b);
        p.jump3d(on);
        p.ball(1, 1);
        p.set(1, true, 4.5, 8.5, 0.0, 0.0, 0.0, 0.0);
        let damping = p.room.sim.bodies[p.room.players[0].h as usize].damping;
        let t0 = 100u32;
        for t in 0..12u32 {
            p.keys(1, if on && (5..7).contains(&t) { KEY_JUMP } else { 0 }, 0);
            p.step(t0 + t, PHASE_PLAYING);
        }
        assert_eq!((p.room.flying(0), p.room.j3_air(0)), (on, on), "the engine flies it mid-flight (rule {on}); the control never jumped");
        // (back to the tick before the jump: the ball where it was then, at rest, corrected as the page corrects: the
        // floor's height row goes only where the page's newest flies, j3_page_test.rs)
        let sent = super::j3_page_test::page_fix(&mut p, 1, true, [4.5, 8.5, 0.0, 0.0, 0.0, 0.0], super::j3_page_test::floor_row(damping, false));
        assert_eq!(sent, on, "a height row sent only where the page's newest flies");
        let mut r = vec![];
        for t in 3..63u32 {
            p.keys(1, KEY_RIGHT, 0);
            p.step(t0 + t, PHASE_PLAYING);
            let h = p.room.players[0].h;
            assert!(!p.room.flying(0) && !p.room.sim.bodies[h as usize].air3d, "replayed without the jump: on the floor (t{t}, rule {on})");
            let b = p.room.sim.body(h);
            r.push([b.px, b.py, b.vx, b.vy].map(f64::to_bits));
        }
        let moved = f64::from_bits(r[59][0]) - 4.5;
        eprintln!("exit rewind and replay (rule {on}): moved {moved:.4}");
        assert!(moved > 1.0);
        tr.push(r);
    }
    assert_eq!(tr[0].iter().zip(&tr[1]).position(|(a, b)| a != b), None, "rewind: first tick off the rule-off control's bits");
}

/// a jump pressed on the very first tick the rule is on (the tick the engine is made) is the engine's flight
#[test]
fn jump3d_jump_on_the_engines_first_tick() {
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": 0 }), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    step_keys(&mut room, 0);
    assert!(!room.j3_live());
    room.settings["rules"]["jump3d"] = json!(1);
    step_keys(&mut room, KEY_JUMP);
    assert!(room.j3_live() && room.j3_air(0), "the first tick's jump is the engine's");
    assert_eq!(room.hops, 0, "not today's hop");
}

/// the rule off: the page's rewind across today's hop. A rewind is the snapshot's place (Pred::set) AND its height
/// (Pred::air, rustPredictMaps.ts push: sent whenever the page's height differs from the predictor's last row). With
/// both, the replay rolls as a predictor that never hopped, bit for bit; with the place only (the height left as the hop
/// had it) the ball is still in the air: what round 3's rewind test first saw, a test that skipped the height, not a
/// bug in the room or the page
#[test]
fn jump3d_rule_off_rewind_across_a_hop() {
    use super::predict::Pred;
    let map = super::ball_stand_test::map(0.0);
    let run = |hop: bool, height: bool| -> (Vec<[u64; 4]>, bool) {
        let b = base::game(&json!({ "map": map, "isPrivate": true, "settings": { "bots": false, "rules": { "jump3d": 0 } } }));
        let mut p = Pred::open(&map, &b);
        p.jump3d(false);
        p.ball(1, 1);
        p.set(1, true, 4.5, 8.5, 0.0, 0.0, 0.0, 0.0);
        let h = p.room.players[0].h;
        let damping = p.room.sim.bodies[h as usize].damping;
        let t0 = 100u32;
        for t in 0..12u32 {
            p.keys(1, if hop && (5..7).contains(&t) { KEY_JUMP } else { 0 }, 0);
            p.step(t0 + t, PHASE_PLAYING);
        }
        let up = p.room.sim.ground.as_ref().map_or(false, |g| g.air_of(h).up || g.air_of(h).z > 0.0);
        assert_eq!(up, hop, "mid-hop after 12 ticks only when it hopped");
        if height {
            // (as the page corrects, j3_page_test.rs)
            super::j3_page_test::page_fix(&mut p, 1, true, [4.5, 8.5, 0.0, 0.0, 0.0, 0.0], super::j3_page_test::floor_row(damping, false));
        } else {
            // (place only: not the page's correction, kept to show what a harness without the height sees)
            p.set(1, true, 4.5, 8.5, 0.0, 0.0, 0.0, 0.0);
        }
        let mut r = vec![];
        let mut flew = false;
        for t in 3..63u32 {
            p.keys(1, KEY_RIGHT, 0);
            p.step(t0 + t, PHASE_PLAYING);
            let g = p.room.sim.ground.as_ref().unwrap().air_of(h);
            flew |= g.up || g.z > 0.0;
            let b = p.room.sim.body(h);
            r.push([b.px, b.py, b.vx, b.vy].map(f64::to_bits));
        }
        (r, flew)
    };
    let (ctl, ctl_flew) = run(false, true);
    let (rew, rew_flew) = run(true, true);
    let (_, half_flew) = run(true, false);
    let first = ctl.iter().zip(&rew).position(|(a, b)| a != b);
    eprintln!("rewind across a hop (rule off): first differing {first:?}, flew control {ctl_flew} rewound {rew_flew} place-only {half_flew}");
    assert!(!ctl_flew && !rew_flew, "replayed on the floor");
    assert_eq!(first, None, "the rewound replay is the never-hopped control's, bit for bit");
    assert!(half_flew, "a rewind without the height keeps the hop (the test's artifact this pins)");
}
