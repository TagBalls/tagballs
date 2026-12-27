//! The Jump 3D rule in a real room (handover-01): the room's jump requests go to engine/, today's hop flight is never
//! called, the keys steer in the air, the double jump (and the doubleJump rule), and a fall off an open edge pops as
//! a spike does. `cargo test -p tb-room --release --features space --lib jump3d_room_test -- --test-threads=1`
use super::ball_stand_test::{place, room_feel};
use super::{base, Event, Room, PHASE_PLAYING};
use crate::sim::KEY_RIGHT;
use serde_json::{json, Value};

const KEY_JUMP: u32 = 128;

fn air_jumps(room: &Room) -> usize {
    room.eng.as_ref().map_or(0, |e| e.jumps.iter().filter(|j| j.1).count())
}

/// runs `ticks` ticks with P0's keys from `keys(t)`; per tick (flying, air jumps this tick)
fn run(room: &mut Room, ticks: u32, keys: impl Fn(u32) -> u32) -> Vec<(bool, usize)> {
    (0..ticks)
        .map(|t| {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            room.players[0].keys = keys(t);
            room.step();
            (room.flying(0), air_jumps(room))
        })
        .collect()
}

#[test]
fn jump3d_room_jumps_steers_lands_and_never_hops() {
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": 1 }), 6);
    assert!(room.jump_on() && room.j3_jumps());
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    place(&mut room, 1, 18.5, 3.5, 0.0, 0.0);
    let x0 = room.sim.body(room.players[0].h).px;
    // jump at t 0 holding Right; a fresh press at t 12 is the air jump
    let out = run(&mut room, 120, |t| KEY_RIGHT | if t < 2 || (12..14).contains(&t) { KEY_JUMP } else { 0 });
    let first = out.iter().position(|o| o.0).expect("in the air");
    let landed = out.iter().skip(first).position(|o| !o.0).expect("landed") + first;
    let n_air: usize = out.iter().map(|o| o.1).sum();
    eprintln!("jump3d room: up at t{first}, landed t{landed}, air jumps {n_air}, x {x0:.3} -> {:.3}", room.sim.body(room.players[0].h).px);
    assert!(first <= 1, "the jump starts at once");
    assert_eq!(n_air, 1, "one air jump on the fresh press");
    assert!(room.sim.body(room.players[0].h).px > x0 + 1.0, "the keys steer in the air");
    assert_eq!((room.hops, room.hop_steps), (0, 0), "today's hop code is never called with the rule on");
    assert!(room.eng.as_ref().unwrap().air.is_empty() && crate::engine::floor_enabled(room.players[0].h));
    // doubleJump 0: no air jump
    let mut room = room_feel(0.0, &[1, 2], json!({ "jump3d": 1, "doubleJump": 0 }), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    let out = run(&mut room, 60, |t| if t < 2 || (12..14).contains(&t) { KEY_JUMP } else { 0 });
    assert!(out.iter().any(|o| o.0));
    assert_eq!(out.iter().map(|o| o.1).sum::<usize>(), 0, "doubleJump 0: no air jump");
    // the rule off: today's hop, the engine never made
    let mut room = room_feel(0.0, &[1, 2], json!({}), 6);
    place(&mut room, 0, 4.5, 8.5, 0.0, 0.0);
    run(&mut room, 40, |t| if t < 2 { KEY_JUMP } else { 0 });
    assert!(room.hops >= 1 && room.hop_steps > 0 && room.eng.is_none());
}

/// a floor with an open end on the right (no wall, the outside ' ')
fn edge_room() -> Room {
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
    let m = json!({ "id": "edge-lab", "name": "Edge lab", "author": "test", "mode": "ctf", "tiles": rows, "jump": true });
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

#[test]
fn jump3d_room_edge_fall_pops_as_a_spike() {
    let mut room = edge_room();
    place(&mut room, 0, 12.0, 8.5, 6.25, 0.0);
    place(&mut room, 1, 3.5, 3.5, 0.0, 0.0);
    let (mut left, mut popped) = (None, None);
    for t in 0..120 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.players[0].keys = KEY_RIGHT;
        room.step();
        if left.is_none() && room.flying(0) {
            left = Some(t);
        }
        if let Some(c) = room.events.iter().find_map(|e| match e { Event::Pop { id, cause, .. } if *id == room.players[0].id => Some(*cause), _ => None }) {
            popped = Some((t, c));
            break;
        }
    }
    eprintln!("edge: left at t{left:?}, popped {popped:?}");
    assert!(left.is_some(), "rolled off the open end into the air");
    assert_eq!(popped.map(|p| p.1), Some("spike"), "a fall pops as a spike does");
    assert!(!room.players[0].alive && room.players[0].respawn_at > room.tick);
    // (the engine lets it go on its next tick: the room's list no longer has it)
    room.step();
    assert!(room.eng.as_ref().unwrap().air.is_empty(), "the Space let it go");
}

#[test]
fn jump3d_room_hanging_over_the_edge_never_pops() {
    let mut room = edge_room();
    place(&mut room, 0, 13.9, 8.5, 0.0, 0.0);
    place(&mut room, 1, 3.5, 3.5, 0.0, 0.0);
    for t in 0..120 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.step();
        let x = room.sim.body(room.players[0].h).px;
        assert!(x < 14.0, "t{t}: the centre stays over the floor (x {x:.3})");
        assert!(!room.flying(0), "t{t}: never in the air");
        assert!(room.players[0].alive, "t{t}: never popped");
        assert!(!room.events.iter().any(|e| matches!(e, Event::Pop { id, .. } if *id == room.players[0].id)), "t{t}: no pop");
        assert!(room.eng.as_ref().unwrap().air.is_empty() && crate::engine::floor_enabled(room.players[0].h), "t{t}: floor-owned");
    }
}

/// the recorded Sumo ring over the void (gap12-items-knock, the one recorded game that differed with the rule forced
/// on): balls pushed off the ring are scored out by the mode's own ring-out (the "fall" pop) with the rule on as with it
/// off, the engine's fall only adding its ticks; runs (ball, tick, cause) of every pop in 160 ticks
fn knock_ring_outs(rules: Value) -> (Vec<(u8, u32, &'static str)>, usize) {
    let m: Value = serde_json::from_str(include_str!("../maps/gap12-items-knock.json")).unwrap();
    let teams = [1u8, 2, 1, 2];
    let mut b: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false, "rules": rules.clone() } }));
    b["players"] = Value::Array(teams.iter().enumerate().map(|(k, t)| json!({ "name": format!("P{k}"), "team": t })).collect());
    let mut room = Room::from_map(&m, &b, &teams).expect("map engine");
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
    assert_eq!(room.phase, PHASE_PLAYING);
    // two pushed off (north, west), two stay in the middle
    place(&mut room, 0, 16.5, 8.5, 0.0, -7.0);
    place(&mut room, 1, 9.5, 15.5, -7.0, 0.0);
    place(&mut room, 2, 14.5, 15.5, 0.0, 0.0);
    place(&mut room, 3, 18.5, 15.5, 0.0, 0.0);
    let start = room.tick;
    let (mut pops, mut leaves) = (vec![], 0);
    for _ in 0..160 {
        for p in room.players.iter_mut() {
            p.keys = 0;
        }
        room.step();
        leaves += room.eng.as_ref().map_or(0, |e| e.leaves.len());
        for e in &room.events {
            if let Event::Pop { id, cause, .. } = e {
                pops.push((*id, room.tick - start, *cause));
            }
        }
    }
    (pops, leaves)
}

#[test]
fn jump3d_room_knock_ring_out_is_the_modes() {
    let (off, l0) = knock_ring_outs(json!({}));
    let (on, l1) = knock_ring_outs(json!({ "jump3d": 1 }));
    eprintln!("knock ring-outs: off {off:?} (engine leaves {l0}); on {on:?} (engine leaves {l1})");
    assert_eq!(l0, 0);
    assert!(l1 >= 2, "with the rule on the engine took the pushed balls off the edge");
    assert_eq!(off.len(), 2, "the two pushed balls ring out with the rule off");
    assert!(off.iter().all(|p| p.2 == "fall"));
    let ids = |v: &[(u8, u32, &str)]| { let mut i: Vec<u8> = v.iter().map(|p| p.0).collect(); i.sort(); i };
    assert_eq!(ids(&on), ids(&off), "the same balls are scored out");
    assert!(on.iter().all(|p| p.2 == "fall"), "by the mode's ring-out, not a spike pop");
    for p in &on {
        let t0 = off.iter().find(|q| q.0 == p.0).unwrap().1;
        assert!(p.1 <= t0 + 30, "within the fall's extra ticks: ball {} on t{} off t{t0}", p.0, p.1);
    }
}

/// a closed room 30 x 16 with a 3 x 8 wall block (x 14 to 17, y 4 to 12) in the middle (worker 13's wall measures)
fn block_room() -> Room {
    let mut rows = vec!["#".repeat(30)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", ".".repeat(28)).chars().collect();
        if (4..12).contains(&y) {
            r[14] = '#';
            r[15] = '#';
            r[16] = '#';
        }
        if y == 14 {
            r[2] = 'r';
            r[5] = 'b';
        }
        rows.push(r.into_iter().collect());
    }
    rows.push("#".repeat(30));
    let m = json!({ "id": "block-lab", "name": "Block lab", "author": "test", "mode": "ctf", "tiles": rows, "jump": true });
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

/// P0's (x, y, z of the bottom, vx, vy, vz, flying): the Space's body in the air, the floor's on it
fn st(room: &Room) -> (f32, f32, f32, f32, f32, f32, bool) {
    let h = room.players[0].h;
    match room.eng.as_ref().and_then(|e| e.airborne(h).map(|a| &e.space.w.bodies[a.rb])) {
        Some(rb) => {
            let (t, v) = (rb.translation(), rb.linvel());
            (t.x, t.y, t.z - crate::space::BALL_RADIUS, v.x, v.y, v.z, true)
        }
        None => {
            let b = room.sim.body(h);
            (b.px as f32, b.py as f32, 0.0, b.vx as f32, b.vy as f32, 0.0, false)
        }
    }
}

/// steps with P0's keys(t); per tick its state after the tick
fn trace(room: &mut Room, ticks: u32, keys: impl Fn(u32) -> u32) -> Vec<(f32, f32, f32, f32, f32, f32, bool)> {
    (0..ticks)
        .map(|t| {
            for p in room.players.iter_mut() {
                p.keys = 0;
            }
            room.players[0].keys = keys(t);
            room.step();
            st(room)
        })
        .collect()
}

/// the peak height and its tick, the air ticks of the first flight
fn peak(tr: &[(f32, f32, f32, f32, f32, f32, bool)]) -> (f32, usize, usize) {
    let (k, p) = tr.iter().enumerate().fold((0, 0f32), |m, (k, s)| if s.2 > m.1 { (k, s.2) } else { m });
    let up = tr.iter().position(|s| s.6).unwrap_or(0);
    let air = tr.iter().skip(up).position(|s| !s.6).unwrap_or(tr.len() - up);
    (p, k + 1, air)
}

#[test]
fn jump3d_walls_measures() {
    let wall = |r: &mut Room, x: f64, y: f64, vx: f64, vy: f64| {
        place(r, 0, x, y, vx, vy);
        place(r, 1, 3.5, 14.0, 0.0, 0.0);
    };
    // jump and double jump on open floor
    let mut r = block_room();
    wall(&mut r, 5.5, 3.0, 0.0, 0.0);
    let (p, k, air) = peak(&trace(&mut r, 60, |t| if t < 2 { KEY_JUMP } else { 0 }));
    eprintln!("W13 jump: peak {p:.3} tiles at tick {k}, {air} ticks in the air");
    let mut r = block_room();
    wall(&mut r, 5.5, 3.0, 0.0, 0.0);
    let (p, k, air) = peak(&trace(&mut r, 90, |t| if t < 2 || (12..14).contains(&t) { KEY_JUMP } else { 0 }));
    eprintln!("W13 double jump (second press at tick 12): peak {p:.3} at tick {k}, {air} ticks in the air");
    // a jump into the block's left face (x 14) at 6.25 and 18.75 tiles/s, and the same run on the ground
    for v in [6.25f32, 18.75] {
        for jump in [true, false] {
            let mut r = block_room();
            let x0 = 14.0 - 0.475 - v as f64 * 0.15;
            wall(&mut r, x0, 8.0, v as f64, 0.0);
            let tr = trace(&mut r, 120, |t| KEY_RIGHT | if jump && t < 2 { KEY_JUMP } else { 0 });
            let hit = tr.iter().position(|s| s.3 < 0.0).unwrap_or(0);
            let (b, e) = (tr[hit.saturating_sub(1)], tr[hit]);
            let maxx = tr.iter().map(|s| s.0).fold(0f32, f32::max);
            let top = tr.iter().filter(|s| s.2 > 0.9).count();
            let end = tr[tr.len() - 1];
            eprintln!("W13 into the face at {v} {}: hit tick {hit}, before vx {:.3} z {:.3}, after vx {:.3} vy {:.3} vz {:.3}, furthest x {maxx:.3}, ticks with bottom over 0.9: {top}, end x {:.3} z {:.3} flying {}", if jump { "jumping" } else { "on the ground" }, b.3, b.2, e.3, e.4, e.5, end.0, end.2, end.6);
            assert!(end.0 < 14.0 && end.2 < 0.5, "a jump into the side does not end on the top");
        }
    }
    // the same hit at 45 degrees (6.25 tiles/s): speed away and along, mid-air against the ground
    for jump in [true, false] {
        let mut r = block_room();
        let s = 6.25f64 / 2f64.sqrt();
        wall(&mut r, 14.0 - 0.475 - s * 0.2, 6.0, s, s);
        let tr = trace(&mut r, 40, |t| if jump && t < 2 { KEY_JUMP } else { 0 });
        let hit = tr.iter().position(|q| q.3 < 0.0).unwrap_or(0);
        let (b, e) = (tr[hit.saturating_sub(1)], tr[hit]);
        eprintln!("W13 45 degrees at 6.25 {}: before away {:.3} along {:.3}, after away {:.3} along {:.3} (z {:.3})", if jump { "mid-air" } else { "ground" }, b.3, b.4, -e.3, e.4, e.2);
    }
    // a double jump onto the block's top, Down held to roll along it, then Right to roll off its right side (x 17)
    let mut r = block_room();
    wall(&mut r, 12.6, 6.0, 2.0, 0.0);
    let tr = trace(&mut r, 400, |t| match t {
        0..=1 | 14..=15 => KEY_JUMP | KEY_RIGHT,
        2..=40 => KEY_RIGHT,
        41..=80 => crate::sim::KEY_DOWN,
        _ => KEY_RIGHT,
    });
    let on_top: Vec<usize> = tr.iter().enumerate().filter(|q| q.1 .2 > 0.95 && q.1 .2 < 1.05 && q.1 .0 > 14.0 && q.1 .0 < 17.0).map(|q| q.0).collect();
    let (a, z) = (on_top.first().copied(), on_top.last().copied());
    eprintln!("W13 double jump onto the top: {} ticks on the top (first {a:?}, last {z:?}); at 80 x {:.3} y {:.3} z {:.3}", on_top.len(), tr[80].0, tr[80].1, tr[80].2);
    let off = z.map(|z| tr.iter().skip(z).position(|q| !q.6).map(|k| k + z));
    eprintln!("W13 roll off the top: left the top after tick {z:?}, back on the floor at {off:?}, end x {:.3} y {:.3} z {:.3} flying {}", tr[399].0, tr[399].1, tr[399].2, tr[399].6);
    assert!(on_top.len() > 30, "a double jump reaches the top and rolls along it");
    assert!(!tr[399].6 && tr[399].0 > 17.0, "rolled off the top back to the floor");
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct WallMat {
    pub e: f32,
    pub er: rapier3d::prelude::CoefficientCombineRule,
    pub f: f32,
    pub fr: rapier3d::prelude::CoefficientCombineRule,
}

fn wall_mat(room: &mut Room, m: WallMat) {
    let e = room.eng.as_mut().unwrap();
    for (_, c) in e.space.w.colliders.iter_mut() {
        if c.parent().is_none() && (c.user_data == 4 || c.user_data >= 16) {
            c.set_restitution(m.e);
            c.set_restitution_combine_rule(m.er);
            c.set_friction(m.f);
            c.set_friction_combine_rule(m.fr);
        }
    }
}

/// one hit on the block's left face (x 14, y 4 to 12), `deg` from the face's normal at speed v, spin w (about the
/// vertical, rad/s), no keys, started `ticks` ticks of travel from the face. On the ground, or (`air`) jumping on tick
/// 0: at 4.5 the ball meets the face with its centre under the wall's top (a face hit), at 9.5 with its centre over the
/// top (0.07 to 0.14 above it: the top's rim). Returns the speed away from the
/// face, along it and the spin one tick after the hit tick (the first tick the speed into the face is under a quarter
/// of the start's), the centre's height at the hit (0.475 on the ground), and whether the ball was in the air then
fn wall_hit(air: bool, deg: f32, v: f32, w: f32, m: Option<WallMat>, ticks: f64) -> [f32; 5] {
    let mut r = block_room();
    if let Some(m) = m {
        wall_mat(&mut r, m);
    }
    let (c, s) = (deg.to_radians().cos() as f64, deg.to_radians().sin() as f64);
    let k = ticks / 60.0;
    place(&mut r, 0, 14.0 - 0.475 - v as f64 * c * k, 8.0 - v as f64 * s * k, v as f64 * c, v as f64 * s);
    let h = r.players[0].h;
    r.sim.set_angular_velocity(h, w as f64);
    place(&mut r, 1, 3.5, 14.0, 0.0, 0.0);
    let read = |r: &Room| -> [f32; 5] {
        match r.eng.as_ref().and_then(|e| e.airborne(h).map(|a| &e.space.w.bodies[a.rb])) {
            Some(rb) => [rb.linvel().x, rb.linvel().y, rb.angvel().z, rb.translation().z, 1.0],
            None => {
                let b = r.sim.body(h);
                [b.vx as f32, b.vy as f32, b.w as f32, crate::space::BALL_RADIUS, 0.0]
            }
        }
    };
    let mut hit: Option<[f32; 5]> = None;
    for t in 0..40u32 {
        for p in r.players.iter_mut() {
            p.keys = 0;
        }
        if air && t < 2 {
            r.players[0].keys = KEY_JUMP;
        }
        r.step();
        let q = read(&r);
        if let Some(at) = hit {
            return [-q[0], q[1], q[2], at[3], at[4]];
        }
        if q[0] < 0.25 * v * c as f32 {
            hit = Some(q);
        }
    }
    [f32::NAN; 5]
}

const TUNE_DEG: [f32; 5] = [0.0, 30.0, 45.0, 60.0, 75.0];
const TUNE_V: [f32; 3] = [6.25, 18.75, 33.75];
const TUNE_W: [f32; 2] = [0.0, 8.0];

/// the table's rows (deg, v, w) and the ground's answers
fn tune_ground(k: f64) -> Vec<((f32, f32, f32), [f32; 5])> {
    let mut out = vec![];
    for &d in &TUNE_DEG {
        for &v in &TUNE_V {
            for &w in &TUNE_W {
                out.push(((d, v, w), wall_hit(false, d, v, w, None, k)));
            }
        }
    }
    out
}

/// per row the air's difference from the ground: |away| / v, |along| / v, |spin| / (v / R); returns (mean, worst) of
/// away and along together, and of spin
fn tune_score(g: &[((f32, f32, f32), [f32; 5])], m: Option<WallMat>, show: bool, k: f64) -> (f32, f32, f32, f32) {
    let (mut sum, mut worst, mut ssum, mut sworst, mut n) = (0f32, 0f32, 0f32, 0f32, 0f32);
    for &((d, v, w), gq) in g {
        let a = wall_hit(true, d, v, w, m, k);
        let (da, dl, ds) = ((a[0] - gq[0]).abs() / v, (a[1] - gq[1]).abs() / v, (a[2] - gq[2]).abs() / (v / crate::space::BALL_RADIUS));
        let (da, dl, ds) = (if da.is_nan() { 1.0 } else { da }, if dl.is_nan() { 1.0 } else { dl }, if ds.is_nan() { 1.0 } else { ds });
        if show {
            eprintln!("TUNE {k} row {d:>2} deg {v:>5} w {w}: ground away {:.3} along {:.3} spin {:.3} | air away {:.3} along {:.3} spin {:.3} (centre z {:.3} air {}) | diff {:.1}% {:.1}% spin {:.1}%", gq[0], gq[1], gq[2], a[0], a[1], a[2], a[3], a[4], da * 100.0, dl * 100.0, ds * 100.0);
        }
        sum += da + dl;
        worst = worst.max(da).max(dl);
        ssum += ds;
        sworst = sworst.max(ds);
        n += 1.0;
    }
    (sum / (2.0 * n), worst, ssum / n, sworst)
}

#[test]
fn jump3d_wall_tune_table() {
    use rapier3d::prelude::CoefficientCombineRule as Rule;
    let mk = |e: f32, f: f32| WallMat { e, er: if e >= crate::space::RESTITUTION { Rule::Max } else { Rule::Min }, f, fr: if f >= crate::space::FLOOR_FRICTION { Rule::Max } else { Rule::Min } };
    let gs = [(4.5, tune_ground(4.5)), (9.5, tune_ground(9.5))];
    for (k, g) in &gs {
        let (m, w, sm, sw) = tune_score(g, None, true, *k);
        eprintln!("TUNE now {k}: away/along mean {:.2}% worst {:.2}%; spin mean {:.2}% worst {:.2}%", m * 100.0, w * 100.0, sm * 100.0, sw * 100.0);
    }
    if std::env::var("TB_WALL_TUNE").is_err() {
        return;
    }
    for (k, g) in &gs {
        let (mut be, mut bf) = (crate::space::RESTITUTION, crate::space::WALL_FRICTION);
        for pass in 0..3 {
            let cands: Vec<f32> = if pass == 1 { (0..=24).map(|i| i as f32 * 0.05).collect() } else { (0..=25).map(|i| i as f32 * 0.04).collect() };
            let mut best = (f32::MAX, be, bf);
            for c in cands {
                let (e, f) = if pass == 1 { (be, c) } else { (c, bf) };
                let s = tune_score(g, Some(mk(e, f)), false, *k);
                eprintln!("TUNE {k} pass {pass} e {e:.2} f {f:.2}: mean {:.2}% worst {:.2}% spin {:.2}% / {:.2}%", s.0 * 100.0, s.1 * 100.0, s.2 * 100.0, s.3 * 100.0);
                if s.0 + s.1 * 0.25 < best.0 {
                    best = (s.0 + s.1 * 0.25, e, f);
                }
            }
            (be, bf) = (best.1, best.2);
        }
        for (k2, g2) in &gs {
            let (m, w, sm, sw) = tune_score(g2, Some(mk(be, bf)), k2 == k, *k2);
            eprintln!("TUNE best for {k} {:?} on table {k2}: away/along mean {:.2}% worst {:.2}%; spin mean {:.2}% worst {:.2}%", mk(be, bf), m * 100.0, w * 100.0, sm * 100.0, sw * 100.0);
        }
    }
}

#[test]
fn jump3d_never_sunk_in_a_wall() {
    let mut seed = 0x2545_f491_4f6c_dd1du64;
    let mut rnd = move |a: f64, b: f64| {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        a + (b - a) * ((seed >> 11) as f64 / (1u64 << 53) as f64)
    };
    let (mut ticks_air, mut over_wall, mut worst, mut outside) = (0u32, 0u32, f32::MAX, 0u32);
    let mut out_runs: Vec<String> = vec![];
    let (mut out_block, mut out_edge_end, mut out_edge_wall, mut out_dj, mut out_no_dj) = (0u32, 0u32, 0u32, 0u32, 0u32);
    for i in 0..1000 {
        let block = i % 2 == 0;
        let mut r = if block { block_room() } else { edge_room() };
        let wall = |x: f32, y: f32| -> bool {
            let (tx, ty) = (x.floor() as i32, y.floor() as i32);
            // map tiles only: outside the map (past an outer wall's top, or the edge room's open end) is no wall
            if block {
                (0..30).contains(&tx) && (0..16).contains(&ty) && (tx == 0 || ty == 0 || tx == 29 || ty == 15 || ((14..17).contains(&tx) && (4..12).contains(&ty)))
            } else {
                (0..16).contains(&ty) && ((tx == 0) || ((ty == 0 || ty == 15) && (0..14).contains(&tx)))
            }
        };
        let (x, y) = if block { (rnd(9.0, 13.4), rnd(2.0, 14.0)) } else { (rnd(10.0, 13.4), if i % 4 == 1 { rnd(1.5, 3.0) } else { rnd(12.0, 13.5) }) };
        let a = rnd(-1.2, 1.2);
        let v = rnd(1.0, 30.0);
        place(&mut r, 0, x, y, v * a.cos(), v * a.sin());
        place(&mut r, 1, 3.5, if block { 2.0 } else { 8.0 }, 0.0, 0.0);
        let (j1, j2) = (rnd(0.0, 10.0) as u32, rnd(4.0, 30.0) as u32);
        let hold = if rnd(0.0, 1.0) < 0.5 { KEY_RIGHT } else { crate::sim::KEY_DOWN };
        let h = r.players[0].h;
        let (mut first_out, mut air_at_second, mut peak, mut on_outer_top) = (None, false, 0f32, false);
        for t in 0..70u32 {
            for p in r.players.iter_mut() {
                p.keys = 0;
            }
            let jump = block && (t == j1 || t == j1 + 1 || t == j1 + j2 || t == j1 + j2 + 1);
            r.players[0].keys = hold | if jump { KEY_JUMP } else { 0 };
            r.step();
            let air = r.eng.as_ref().and_then(|e| e.airborne(h).map(|a| e.space.w.bodies[a.rb].translation()));
            let (cx, cy, cz) = match air {
                Some(p) => {
                    ticks_air += 1;
                    (p.x, p.y, p.z)
                }
                None => {
                    let b = r.sim.body(h);
                    (b.px as f32, b.py as f32, crate::space::BALL_RADIUS)
                }
            };
            if !(0.0..30.0).contains(&cx) || !(0.0..16.0).contains(&cy) {
                outside += 1;
                if first_out.is_none() {
                    first_out = Some((t, cx, cy));
                }
            }
            if block && t + 1 == j1 + j2 {
                air_at_second = air.is_some();
            }
            if first_out.is_none() {
                peak = peak.max(cz);
                let (tx, ty) = (cx.floor() as i32, cy.floor() as i32);
                let outer = if block { tx == 0 || ty == 0 || tx == 29 || ty == 15 } else { tx == 0 || ty == 0 || ty == 15 };
                if outer && wall(cx, cy) && cz >= crate::space::WALL_HEIGHT - 0.02 {
                    on_outer_top = true;
                }
            }
            if wall(cx, cy) {
                over_wall += 1;
                worst = worst.min(cz);
                assert!(cz >= crate::space::WALL_HEIGHT - 0.02, "run {i} tick {t}: centre ({cx:.3}, {cy:.3}, {cz:.3}) inside a wall tile under its top (air {})", air.is_some());
            }
        }
        if let Some((t, cx, cy)) = first_out {
            let end = !block && cx >= 14.0 && (0.0..16.0).contains(&cy);
            match (block, end) {
                (true, _) => {
                    out_block += 1;
                    if air_at_second {
                        out_dj += 1;
                    } else {
                        out_no_dj += 1;
                    }
                }
                (false, true) => out_edge_end += 1,
                (false, false) => out_edge_wall += 1,
            }
            out_runs.push(format!("run {i} {} start ({x:.2}, {y:.2}) speed {v:.2} heading {:.0} deg hold {} jumps t{j1} t{} (second in the air {air_at_second}); out at t{t} ({cx:.2}, {cy:.2}), peak centre {peak:.3}, on an outer wall's top first {on_outer_top}", if block { "block" } else if end { "edge, open end" } else { "edge, outer wall" }, a.to_degrees(), if hold == KEY_RIGHT { "right" } else { "down" }, j1 + j2));
        }
    }
    eprintln!("OUTSIDE runs: block room {out_block} (double jump in the air {out_dj}, without {out_no_dj}); edge room past its open end {out_edge_end}, over an outer wall {out_edge_wall}");
    for l in out_runs.iter().take(40) {
        eprintln!("OUTSIDE {l}");
    }
    eprintln!("SUNK 1000 runs: {ticks_air} ticks in the air, {over_wall} ticks with the centre over a wall tile, lowest centre there {worst:.4}; {outside} ticks with the centre outside the map");
    assert!(ticks_air > 5000 && over_wall > 0, "the runs reach the air and the tops");
}
