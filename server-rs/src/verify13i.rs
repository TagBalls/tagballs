//! verify13i: the independent verifier's probes for server update 13i (brittle platforms, Rocket and Spin dash). Tests
//! only. Run: cargo test --release -p tb-room --lib verify13i -- --include-ignored --test-threads=1 --nocapture
use super::predict::Pred;
use super::spinrocket::*;
use super::traps::BallQ;
use super::{base, Room, PHASE_PLAYING, POWERUPS};
use crate::sim::{KEY_RIGHT, KEY_UP};
use serde_json::{json, Value};

const W: i64 = 24;
const R: f64 = 0.475;
const SPACE: u32 = 16;
const TAU: f64 = std::f64::consts::PI * 2.0;

/// gravity 11, 24 by 16, floor row 15; brittle tiles (single) at row 10, x 10, 11, 12, 16. `under`: row 11 solid from
/// x 9 to 17 (a slab sitting on a floor: a ball in its gap stands on that floor). `plain15`: x 15 a plain crumbling tile
/// (not single) and x 16 single only when `single16`. `flip`: every open cell a flip zone ('|')
fn bmap(back: Option<f64>, under: bool, plain15: bool, single16: bool, flip: bool) -> Value {
    let open = if flip { '|' } else { '.' };
    let mut rows = vec!["#".repeat(W as usize)];
    for y in 1..15 {
        let mut r: Vec<char> = format!("#{}#", open.to_string().repeat(W as usize - 2)).chars().collect();
        if y == 10 {
            for x in [10, 11, 12, 16] {
                r[x] = '÷';
            }
            if plain15 {
                r[15] = '÷';
            }
        }
        if y == 11 && under {
            for c in r.iter_mut().take(18).skip(9) {
                *c = '#';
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
        let mut o = json!({ "warn": 0.8, "off": back.map_or(-1.0, |b| b - 0.8), "brittle": true });
        if x != 16 || single16 {
            o["single"] = true.into();
        }
        traps.insert(format!("{x},10"), o);
    }
    if plain15 {
        traps.insert("15,10".into(), json!({ "warn": 0.8, "off": back.map_or(-1.0, |b| b - 0.8) }));
    }
    json!({ "id": "v13i-brittle", "name": "V13i brittle", "author": "verifier", "mode": "ctf", "gravity": 11, "tiles": rows, "traps": traps })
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
    room.sim.set_angular_velocity(h, 0.0);
    let p = &mut room.players[i];
    (p.ppx, p.ppy, p.pvx, p.pvy) = (x, y, vx, vy);
}
fn tile(room: &Room, x: i64) -> (usize, usize, i32) {
    let n = *room.traps.at.get(&(10 * W + x)).expect("a crumbling tile");
    (n, room.traps.crumbles[n].feat, room.traps.bodies[n])
}
fn step_keys(room: &mut Room, keys: &[(usize, u32)]) {
    for p in room.players.iter_mut() {
        p.keys = 0;
    }
    for &(i, k) in keys {
        room.players[i].keys = k;
    }
    room.step();
}
fn bxy(room: &Room, i: usize) -> (f64, f64, f64, f64) {
    let b = room.sim.body(room.players[i].h);
    (b.px, b.py, b.vx, b.vy)
}
/// the ball overlaps the slab of tile (x, 10) by more than 0.02 (the room's own "in its way" test, traps.rs brittle_blocked)
fn in_slab(room: &Room, i: usize, x: i64) -> bool {
    let (px, py, _, _) = bxy(room, i);
    let (nx, ny) = (px.clamp(x as f64, x as f64 + 1.0), py.clamp(10.0, 10.5));
    (px - nx).powi(2) + (py - ny).powi(2) < (R - 0.02) * (R - 0.02)
}
fn stand_until_set_off(room: &mut Room, i: usize, x: i64) -> u32 {
    let (_, fi, _) = tile(room, x);
    place(room, i, x as f64 + 0.5, 10.0 - R - 0.01, 0.0, 0.0);
    for _ in 0..30 {
        step_keys(room, &[]);
        if room.feats[fi].s != 0 {
            return room.feats[fi].u;
        }
    }
    panic!("standing on its top never set it off");
}

/// BRITTLE 1: the 45-degree rule at exactly 45 degrees and a hair either side, both corners, called as the room calls it
#[test]
fn v13i_touch_45() {
    let room = room_teams(&bmap(Some(3.0), false, false, true, false), &["A"], &[1]);
    let (_, f16, _) = tile(&room, 16);
    let tk = room.tick as f64;
    let hit = |x: f64, y: f64| room.traps.trap_steps(tk, &room.feats, BallQ { x, y, r: R, team: 1, carrier: false }, 0).contains(&f16);
    let d = 0.375;
    for (side, cx) in [("left", 16.0 - d), ("right", 17.0 + d)] {
        assert!(hit(cx, 10.0 - d), "{side}: exactly 45 degrees counts (fy - y == |dx|)");
        assert!(!hit(cx, 10.0 - d + 1e-4), "{side}: 45 degrees and a hair flatter never counts");
        assert!(hit(cx, 10.0 - d - 1e-4), "{side}: a hair steeper counts");
    }
    assert!(hit(16.5, 10.0 - R), "straight down counts");
    assert!(!hit(16.0 - 0.5, 10.0 - 0.05), "side: never");
    // (control: a plain crumbling tile at the same flat corner is set off)
    let m = bmap(Some(3.0), false, true, false, false);
    let room = room_teams(&m, &["A"], &[1]);
    let n15 = *room.traps.at.get(&(10 * W + 15)).unwrap();
    let f15 = room.traps.crumbles[n15].feat;
    let hit15 = room.traps.trap_steps(room.tick as f64, &room.feats, BallQ { x: 15.0 - d, y: 10.0 - d + 1e-4, r: R, team: 1, carrier: false }, 0).contains(&f15);
    eprintln!("v13i touch: plain crumbling corner at 44.98 deg sets off: {hit15} (brittle: no)");
}

/// BRITTLE 2: a slab sitting on a floor: the ball that broke it stands in its gap; the slab waits as long as it stays
/// (camping denies it), pushes nothing, events at most one each BRITTLE_WAIT ticks; back within 7 ticks once clear
#[test]
fn v13i_gap_camp() {
    let mut room = room_teams(&bmap(Some(1.0), true, false, true, false), &["A"], &[1]);
    let a = who(&room, "A");
    let (_, fi, h) = tile(&room, 11);
    let u = stand_until_set_off(&mut room, a, 11);
    let due = u + 48 + 60;
    let (mut changes, mut last, mut vmax, mut active_in) = (0, (room.feats[fi].s, room.feats[fi].u), 0f64, 0);
    let (mut ymin, mut ymax) = (f64::MAX, f64::MIN);
    while room.tick < due + 600 {
        step_keys(&mut room, &[]);
        let (_, y, vx, vy) = bxy(&room, a);
        // (from the tick it is due: the 1-tile drop onto the floor below is over by then)
        if room.tick > due {
            if vx.hypot(vy) > 1.0 && vmax <= 1.0 {
                let (x, _, _, _) = bxy(&room, a);
                let (n10, n12) = (tile(&room, 10), tile(&room, 12));
                eprintln!("v13i camp: first fast tick {} (u {u}, due {due}): at ({x:.3}, {y:.3}) v ({vx:.3}, {vy:.3}); slab 11 {:?} active {}; 10 {:?} {}; 12 {:?} {}", room.tick, (room.feats[fi].s, room.feats[fi].u), room.sim.body(h).active, (room.feats[n10.1].s, room.feats[n10.1].u), room.sim.body(n10.2).active, (room.feats[n12.1].s, room.feats[n12.1].u), room.sim.body(n12.2).active);
            }
            vmax = vmax.max(vx.hypot(vy));
            ymin = ymin.min(y);
            ymax = ymax.max(y);
        }
        if room.sim.body(h).active && in_slab(&room, a, 11) {
            active_in += 1;
        }
        let now = (room.feats[fi].s, room.feats[fi].u);
        if now != last {
            changes += 1;
            last = now;
        }
    }
    eprintln!("v13i camp: 600 ticks past due: slab active round the ball {active_in} ticks, feature changes {changes}, ball y {ymin:.3}..{ymax:.3}, top speed {vmax:.3}");
    assert!(!room.sim.body(h).active, "camped: still gone");
    assert_eq!(active_in, 0, "never solid round the ball");
    assert!(vmax < 1.0, "never pushed or launched ({vmax})");
    assert!(changes <= 600 / 6 + 2, "at most one push-back each 6 ticks ({changes})");
    // (out: jump right onto the next slab; back within 7 ticks of the space clearing)
    let mut clear = None;
    let mut back = None;
    for _ in 0..120 {
        step_keys(&mut room, &[(a, KEY_UP | KEY_RIGHT)]);
        if clear.is_none() && !in_slab(&room, a, 11) {
            clear = Some(room.tick);
        }
        if back.is_none() && room.sim.body(h).active {
            back = Some(room.tick);
        }
    }
    eprintln!("v13i camp: clear at {clear:?}, back at {back:?}");
    assert!(back.is_some() && back.unwrap() <= clear.unwrap() + 7, "back once clear");
}

/// BRITTLE 3: a reset (brittle_reset: reset_game, restart_run, run_spawned, goal_restart) with a ball inside a slab's
/// space: the clear-space rule says a slab never comes back round a ball. goal_restart (runs.rs 463) respawns only the
/// one who restarted, and run_spawned (runs.rs 290) only the one spawned, so a team-mate can be in the space
#[test]
fn v13i_reset_around_ball() {
    let mut worst = vec![];
    for y in [10.25, 10.6, 9.75] {
        let mut room = room_teams(&bmap(Some(3.0), false, false, true, false), &["A"], &[1]);
        let a = who(&room, "A");
        let (_, _, h) = tile(&room, 16);
        stand_until_set_off(&mut room, a, 16);
        for _ in 0..60 {
            step_keys(&mut room, &[]);
        }
        assert!(!room.sim.body(h).active);
        place(&mut room, a, 16.5, y, 0.0, 2.0);
        let inside0 = in_slab(&room, a, 16);
        room.brittle_reset();
        let t_reset = room.tick;
        let (mut vmax, mut both, mut vpush) = (0f64, 0, 0f64);
        for _ in 0..60 {
            step_keys(&mut room, &[]);
            let (_, _, vx, vy) = bxy(&room, a);
            vmax = vmax.max(vx.hypot(vy));
            if room.tick <= t_reset + 8 {
                vpush = vpush.max(vx.hypot(vy));
            }
            if room.sim.body(h).active && in_slab(&room, a, 16) {
                both += 1;
            }
        }
        let (x1, y1, _, _) = bxy(&room, a);
        eprintln!("v13i reset: ball at y {y} (in the space {inside0}): slab solid round it {both} ticks, top speed {vmax:.2} (first 8 ticks {vpush:.2}), after 60 ticks at ({x1:.2}, {y1:.2})");
        worst.push((y, inside0, both, vmax, y1));
    }
    for (y, inside0, both, _, _) in &worst {
        assert!(!*inside0 || *both == 0, "a reset brings the slab back round a ball in its space (ball y {y}): {worst:?}");
    }
}

/// BRITTLE 4: a brittle tile not marked single beside a plain crumbling tile (hand-edited: the editor sets single): one
/// patch, whose settings are its first tile's; and with single, a plain tile breaking under a ball never chains to it
#[test]
fn v13i_plain_beside() {
    let room = room_teams(&bmap(Some(3.0), false, true, false, false), &["A"], &[1]);
    let n15 = *room.traps.at.get(&(10 * W + 15)).unwrap();
    let n16 = *room.traps.at.get(&(10 * W + 16)).unwrap();
    eprintln!("v13i beside, 16 not single: one patch {}, patch brittle {}", n15 == n16, room.traps.crumbles[n15].brittle);
    let mut room = room_teams(&bmap(Some(3.0), false, true, true, false), &["A"], &[1]);
    let a = who(&room, "A");
    let n15 = *room.traps.at.get(&(10 * W + 15)).unwrap();
    let (f15, h15) = (room.traps.crumbles[n15].feat, room.traps.bodies[n15]);
    let (_, f16, h16) = tile(&room, 16);
    assert!(n15 != *room.traps.at.get(&(10 * W + 16)).unwrap() && !room.traps.crumbles[n15].brittle);
    // (the ball on the plain tile, 0.3 from the brittle edge: the plain one breaks, the ball drops past the brittle edge)
    place(&mut room, a, 15.2, 10.0 - R - 0.01, 0.0, 0.0);
    for _ in 0..200 {
        step_keys(&mut room, &[]);
    }
    let _ = h15;
    assert!(room.feats[f15].s != 0, "plain set off");
    assert!(room.feats[f16].s == 0 && room.sim.body(h16).active, "brittle beside never set off by the plain tile's fall");
}

/// BRITTLE 5: flip zones: which face is the top. A ball held against a slab's underside by flipped gravity never sets it
/// off (the plain crumbling floor the same: the top is the screen's); reports only
#[test]
fn v13i_flip_brittle() {
    for plain in [false, true] {
        let mut m = bmap(Some(3.0), false, false, true, true);
        if plain {
            m["traps"]["16,10"].as_object_mut().unwrap().remove("brittle");
        }
        let mut room = room_teams(&m, &["A"], &[1]);
        let a = who(&room, "A");
        let (_, f16, _) = tile(&room, 16);
        place(&mut room, a, 16.5, 12.0, 0.0, 0.0);
        for _ in 0..120 {
            step_keys(&mut room, &[]);
        }
        let (_, y, _, _) = bxy(&room, a);
        eprintln!("v13i flip ({}): ball rests at y {y:.3} (slab underside 10.5 + r = {:.3}), set off {}", if plain { "plain" } else { "brittle" }, 10.5 + R, room.feats[f16].s != 0);
        assert!(y < 12.0, "flipped gravity lifts the ball (control)");
    }
}

/// BRITTLE 6: the predictor deciding "in the way" from a remote ball's stale position: A (local, exact keys) camps in
/// tile 11's gap and leaves; B (remote, keys unknown, position and hazards re-sent every 6 ticks) camps in 16's and
/// leaves. 600 ticks: ticks the predicted slab differs from the room's, A's drift
#[test]
fn v13i_pred_drift() {
    let m = bmap(Some(1.0), true, false, true, false);
    let mut room = room_teams(&m, &["A", "B"], &[1, 2]);
    let (a, b) = (who(&room, "A"), who(&room, "B"));
    let (ida, idb) = (room.players[a].id, room.players[b].id);
    place(&mut room, b, 16.5, 10.0 - R - 0.01, 0.0, 0.0);
    stand_until_set_off(&mut room, a, 11);
    let bb: Value = base::game(&json!({ "map": m, "isPrivate": true, "settings": { "bots": false } }));
    let mut pred = Pred::open(&m, &bb);
    pred.ball(ida, room.players[a].team);
    pred.ball(idb, room.players[b].team);
    let sync = |room: &Room, pred: &mut Pred, i: usize, id: u8| {
        let p = room.sim.body(room.players[i].h).clone();
        pred.set(id, true, p.px, p.py, p.angle, p.vx, p.vy, p.w);
    };
    let hz = |room: &Room| -> Vec<f64> { (0..room.feats.len()).filter(|&k| room.feats[k].kind.hazard()).flat_map(|k| [room.feats[k].s as f64, room.feats[k].u as f64]).collect() };
    sync(&room, &mut pred, a, ida);
    sync(&room, &mut pred, b, idb);
    pred.hazard_states(&hz(&room));
    let (_, _, h11) = tile(&room, 11);
    let (n16, _, h16) = tile(&room, 16);
    let n11 = *room.traps.at.get(&(10 * W + 11)).unwrap();
    let (p11, p16) = (pred.room.traps.bodies[n11], pred.room.traps.bodies[n16]);
    let pa = pred.room.players.iter().position(|p| p.id == ida).unwrap();
    let (mut mis11, mut mis16, mut drift) = (0, 0, 0f64);
    let t0 = room.tick;
    for k in 0..600u32 {
        // (A, local, stays camped: a jump needs the page's ground hint and jump state, which a unit test cannot give,
        // brittle.rs predictor_agrees_with_the_room says the same)
        let ka = 0;
        let kb = if (420..450).contains(&k) { KEY_UP | KEY_RIGHT } else { 0 };
        step_keys(&mut room, &[(a, ka), (b, kb)]);
        pred.keys(ida, ka, 0);
        pred.step(room.tick, PHASE_PLAYING);
        if k % 6 == 5 {
            sync(&room, &mut pred, b, idb);
            pred.hazard_states(&hz(&room));
        }
        mis11 += (pred.room.sim.body(p11).active != room.sim.body(h11).active) as u32;
        mis16 += (pred.room.sim.body(p16).active != room.sim.body(h16).active) as u32;
        let (ra, pa_) = (room.sim.body(room.players[a].h), pred.room.sim.body(pred.room.players[pa].h));
        drift = drift.max((ra.px - pa_.px).hypot(ra.py - pa_.py));
    }
    eprintln!("v13i pred: 600 ticks from {t0}: slab 11 (local A) differs {mis11} ticks, slab 16 (remote B) differs {mis16} ticks, A drift {drift:.4} tiles");
    assert_eq!(mis11, 0, "the local ball's own slab the room's");
    assert!(drift < 0.05, "A drifts {drift}");
    assert!(mis16 <= 12, "remote slab off by more than two resends ({mis16})");
}

/// BRITTLE 7: maker values out of range in a hand-edited map: no panic, the ball inside the map
#[test]
fn v13i_bad_values() {
    let bad: Vec<Value> = vec![json!(-1), json!(0), json!(1e300), json!(-1e300), json!("NaN"), json!(null), json!([1]), json!({}), json!(true), json!(1e-300)];
    let mut n = 0;
    for key in ["warn", "off", "regrow"] {
        for v in &bad {
            let mut m = bmap(Some(1.0), true, false, true, false);
            m["traps"]["11,10"][key] = v.clone();
            m["traps"]["16,10"]["brittle"] = json!("true");
            m["traps"]["12,10"]["brittle"] = json!(1);
            let r = std::panic::catch_unwind(|| {
                let mut room = room_teams(&m, &["A"], &[1]);
                let a = who(&room, "A");
                place(&mut room, a, 11.5, 10.0 - R - 0.01, 0.0, 0.0);
                for k in 0..900 {
                    step_keys(&mut room, &[(a, if k % 200 > 150 { KEY_UP | KEY_RIGHT } else { 0 })]);
                }
                let (x, y, _, _) = bxy(&room, a);
                assert!((0.0..W as f64).contains(&x) && (0.0..16.0).contains(&y), "{key}={v}: ball at ({x}, {y})");
                let c = &room.traps.crumbles[*room.traps.at.get(&(10 * W + 11)).unwrap()];
                (c.warn, c.off, c.regrow)
            });
            match r {
                Ok(t) => {
                    n += 1;
                    if !matches!(v, Value::Number(_)) || v.as_f64().map_or(false, |f| f.abs() > 100.0 || f <= 0.0) {
                        eprintln!("v13i bad {key}={v}: warn/off/regrow ticks {t:?}");
                    }
                }
                Err(_) => panic!("{key}={v}: panicked"),
            }
        }
    }
    eprintln!("v13i bad values: {n} maps, no panic");
}

// ---- Rocket and Spin dash

fn lab(g: f64, col: Option<char>, flip: bool) -> (Room, usize) {
    let room = room_teams(&lab_map(g, col, flip), &["A"], &[1]);
    let i = who(&room, "A");
    (room, i)
}
fn lab_map(g: f64, col: Option<char>, flip: bool) -> Value {
    let open = if flip { "|" } else { "." };
    let mut rows = vec!["#".repeat(62)];
    for _ in 1..30 {
        rows.push(format!("#{}##", open.repeat(59)));
    }
    rows.push("#".repeat(62));
    rows[3] = format!("#r{}b#", open.repeat(58));
    if let Some(c) = col {
        for row in rows.iter_mut().take(30).skip(1) {
            let mut cs: Vec<char> = row.chars().collect();
            cs[40] = c;
            *row = cs.into_iter().collect();
        }
    }
    let mut map = json!({ "id": "v13i-sr", "name": "V13i SR", "author": "verifier", "mode": "ctf", "tiles": rows, "powerups": ["rocket", "spin"] });
    if g != 0.0 {
        map["gravity"] = json!(g);
    }
    map
}
fn aim_of(ang: f64) -> u32 {
    ((ang.rem_euclid(TAU) / TAU * 4096.0).round() as u32) % 4096 + 1
}
/// a rocket steered so the speed along the thrust stays just under RK_TOP (the aim turned off the way it moves as the
/// speed grows: a pointer circling): the top speed over one full gauge
fn rocket_sweep(g: f64) -> f64 {
    let (mut room, i) = lab(g, None, false);
    place(&mut room, i, 30.0, if g == 0.0 { 15.0 } else { 29.4 }, 0.0, 0.0);
    for _ in 0..40 {
        step_keys(&mut room, &[]);
    }
    room.give_powerup(i, PU_ROCKET);
    let mut top = 0f64;
    for _ in 0..RK_FUEL + 10 {
        let (px, py, vx, vy) = bxy(&room, i);
        let s = vx.hypot(vy);
        let mv = if s < 0.1 { if g == 0.0 { 0.0 } else { -std::f64::consts::FRAC_PI_4 } } else { vy.atan2(vx) };
        // (turn toward the map's centre so it never hits a wall)
        let side = if (px - 31.0) * vy - (py - 15.0) * vx > 0.0 { -1.0 } else { 1.0 };
        let ang = if s <= 10.5 { mv } else { mv + side * (10.5 / s).acos() };
        room.players[i].pw.aim = aim_of(ang);
        step_keys(&mut room, &[(i, SPACE)]);
        room.players[i].pw.aim = aim_of(ang);
        let (_, _, vx, vy) = bxy(&room, i);
        top = top.max(vx.hypot(vy));
    }
    top
}

/// ROCKET 1: speed past RK_TOP by turning the aim (the doc: "it can't build past it however long it burns"), and the
/// thinnest wall at that speed
#[test]
fn v13i_rocket_sweep() {
    let td = rocket_sweep(0.0);
    let gv = rocket_sweep(10.0);
    eprintln!("v13i rocket sweep: top speed top-down {td:.2}, gravity 10 {gv:.2} tiles/s (RK_TOP {RK_TOP})");
    // (the thinnest wall at that speed, top-down, centre never past 41)
    for c in ['#', '1', '7'] {
        let (mut room, i) = lab(0.0, Some(c), false);
        let v = td.max(gv).max(12.0);
        place(&mut room, i, 30.0, 15.0, v, 0.0);
        let mut far = 0f64;
        for _ in 0..120 {
            step_keys(&mut room, &[]);
            far = far.max(bxy(&room, i).0);
        }
        eprintln!("v13i rocket wall '{c}' at {v:.2}: furthest x {far:.3}");
        assert!(far <= 41.0, "through the thin wall '{c}' at {v} ({far})");
    }
    assert!(td <= RK_TOP + 0.5 && gv <= RK_TOP + 2.0, "a steered rocket builds past RK_TOP: top-down {td:.2}, gravity {gv:.2}");
}

/// ROCKET 2: flip zones: Rocket's default thrust is against the map's gravity, its refill and Spin dash's charge need
/// the ground by the map's gravity: in a flip zone (the ball on the ceiling) the thrust pushes it into the ceiling, the
/// gauge never refills there and Spin dash never charges
#[test]
fn v13i_flip_powerups() {
    let mut out = vec![];
    for flip in [false, true] {
        let (mut room, i) = lab(10.0, None, flip);
        let y0 = if flip { 1.6 } else { 29.4 };
        place(&mut room, i, 30.0, y0, 0.0, 0.0);
        for _ in 0..60 {
            step_keys(&mut room, &[]);
        }
        let rest = bxy(&room, i).1;
        room.give_powerup(i, PU_ROCKET);
        for _ in 0..30 {
            step_keys(&mut room, &[(i, SPACE)]);
        }
        let lift = (bxy(&room, i).1 - rest).abs();
        // (gauge used: rest on the ground 60 ticks)
        for _ in 0..120 {
            step_keys(&mut room, &[]);
        }
        let fuel = room.players[i].pw.sr.fuel;
        room.give_powerup(i, PU_SPIN);
        for _ in 0..20 {
            step_keys(&mut room, &[(i, SPACE | KEY_RIGHT)]);
        }
        let chg = room.players[i].pw.sr.chg;
        eprintln!("v13i flip={flip}: rest y {rest:.3}, rocket 30 ticks moved {lift:.3}, gauge after 120 ticks resting {fuel} of {RK_FUEL}, spin charge after 20 held {chg}");
        out.push((flip, lift, fuel, chg));
    }
    let (_, lift, fuel, chg) = out[1];
    assert!(out[0].1 > 0.5 && out[0].3 > 0, "control (no flip): the rocket lifts, spin charges: {out:?}");
    assert!(lift > 0.5 && fuel == RK_FUEL && chg > 0, "in a flip zone: rocket moved {lift:.3}, gauge {fuel}, spin charge {chg}: {out:?}");
}

/// SPIN 1: launch speed is the charge's only (the body's capped spin, or none, makes no difference); a charge dropped
/// on stun or a flag pickup launches nothing; garbage aims under both never give a non-finite speed or a panic
#[test]
fn v13i_spin_rules() {
    let launch = |zero_w: bool, hold: u32, cut: Option<&str>| -> (f64, u32) {
        let trace = cut.is_some();
        let (mut room, i) = lab(10.0, None, false);
        place(&mut room, i, 20.0, 29.4, 0.0, 0.0);
        for _ in 0..40 {
            step_keys(&mut room, &[]);
        }
        room.give_powerup(i, PU_SPIN);
        for k in 0..hold {
            if k == hold / 2 {
                match cut {
                    Some("stun") => room.players[i].stun = 1000,
                    Some("flag") => room.players[i].carrying = 0,
                    _ => {}
                }
            }
            step_keys(&mut room, &[(i, SPACE | KEY_RIGHT)]);
            if trace && (k == hold / 2 - 1 || k == hold / 2 || k == hold / 2 + 1 || k == hold / 2 + 5 || k == hold / 2 + 15 || k + 1 == hold) {
                let b = room.sim.body(room.players[i].h);
                eprintln!("v13i spin {cut:?} k {k}: chg {} v ({:.3}, {:.3}) w {:.2}", room.players[i].pw.sr.chg, b.vx, b.vy, b.w);
            }
        }
        let chg = room.players[i].pw.sr.chg;
        if zero_w {
            room.sim.set_angular_velocity(room.players[i].h, 0.0);
        }
        if cut == Some("flag") {
            room.players[i].carrying = -1;
        }
        step_keys(&mut room, &[(i, KEY_RIGHT)]);
        let (_, _, vx, vy) = bxy(&room, i);
        (vx.hypot(vy), chg)
    };
    let (full, c) = launch(false, 80, None);
    let (full0, _) = launch(true, 80, None);
    eprintln!("v13i spin: full charge {c}: launch {full:.4}, with the body's spin zeroed first {full0:.4}");
    assert_eq!(full, full0, "launch depends on the charge only");
    for cut in ["stun", "flag"] {
        let (v, chg) = launch(false, 60, Some(cut));
        eprintln!("v13i spin: {cut} mid-charge: charge at release {chg}, speed after release {v:.3}");
        if !(chg == 0 && v < SP_VMIN * 0.5) {
            eprintln!("v13i spin FAIL {cut}: a dropped charge still moves the ball ({chg}, {v})");
        }
    }
    // (garbage aims)
    for kind in [PU_ROCKET, PU_SPIN] {
        let (mut room, i) = lab(10.0, None, false);
        place(&mut room, i, 20.0, 29.4, 0.0, 0.0);
        room.give_powerup(i, kind);
        let mut s = 0x9e3779b9u32;
        for k in 0..600 {
            s ^= s << 13;
            s ^= s >> 17;
            s ^= s << 5;
            room.players[i].pw.aim = [s, u32::MAX, 0, 1, 4097, s % 5000][k % 6];
            step_keys(&mut room, &[(i, if k % 7 < 5 { SPACE | (s & 15) } else { s & 15 })]);
            let (x, y, vx, vy) = bxy(&room, i);
            assert!(x.is_finite() && y.is_finite() && vx.is_finite() && vy.is_finite() && (0.0..62.0).contains(&x) && (0.0..31.0).contains(&y), "kind {kind} tick {k}");
            if kind == PU_SPIN && k % 50 == 0 {
                room.give_powerup(i, kind);
            }
        }
    }
}

/// FUEL: across death (powers cleared), a replacement in the move group, a new pickup
#[test]
fn v13i_fuel() {
    let (mut room, i) = lab(0.0, None, false);
    place(&mut room, i, 30.0, 15.0, 0.0, 0.0);
    room.give_powerup(i, PU_ROCKET);
    room.players[i].pw.aim = aim_of(0.0);
    for _ in 0..100 {
        step_keys(&mut room, &[(i, SPACE)]);
    }
    let f1 = room.players[i].pw.sr.fuel;
    // (a death clears the powers: room.rs p.pu = [0; 29])
    room.players[i].pu = [0; 29];
    step_keys(&mut room, &[]);
    let (f2, w2) = (room.players[i].pw.sr.fuel, room.sr_wire(i));
    room.give_powerup(i, PU_ROCKET);
    let f3 = room.players[i].pw.sr.fuel;
    for _ in 0..30 {
        step_keys(&mut room, &[(i, SPACE)]);
    }
    room.give_powerup(i, PU_SPIN);
    step_keys(&mut room, &[]);
    let t = room.tick;
    let (rk, sp, f4, ch) = (room.players[i].pu[PU_ROCKET] > t, room.players[i].pu[PU_SPIN] > t, room.players[i].pw.sr.fuel, room.players[i].pw.sr.charges);
    eprintln!("v13i fuel: after 100 burn {f1}; after death {f2} wire {w2:?}; new pickup {f3}; Spin dash replaces: rocket held {rk}, spin held {sp}, gauge {f4}, charges {ch}");
    assert_eq!(f1, RK_FUEL - 100);
    assert!(f2 == 0 && w2.is_none() && f3 == RK_FUEL);
    assert!(!rk && sp && f4 == 0 && ch == SP_CHARGES);
}

/// MAP ONLY: no default pool, rule switch (every pu_* on, extras, physics) or public default hands either out; a map's
/// own pool does
#[test]
fn v13i_map_only() {
    let only = ["rocket", "spin"];
    let others: Vec<&str> = POWERUPS.iter().copied().filter(|k| !only.contains(k)).collect();
    let mut rules = serde_json::Map::new();
    for k in POWERUPS.iter() {
        rules.insert(format!("pu_{k}"), json!(1));
    }
    let r_all = Value::Object(rules.clone());
    let mut r_x = rules.clone();
    r_x.insert("extraPu".into(), json!(1));
    r_x.insert("physics".into(), json!(1));
    let r_x = Value::Object(r_x);
    let r_none = json!({});
    let pools = [Value::Null, json!([]), json!(["dash"]), json!(others), json!(["bogus"])];
    let mut checked = 0;
    for grav in [false, true] {
        for pool in &pools {
            for r in [None, Some(&r_all), Some(&r_x), Some(&r_none)] {
                let got = super::base::powerups_for(r, grav, pool);
                assert!(!got.iter().any(|k| only.contains(k)), "base::powerups_for({r:?}, {grav}, {pool}) = {got:?}");
                let mut def = json!({ "powerups": pool });
                if grav {
                    def["gravity"] = json!(10);
                }
                let got = super::rules::powerups_for(r.unwrap_or(&r_none), &def);
                assert!(!got.iter().any(|k| only.contains(k)), "rules::powerups_for({r:?}, {def}) = {got:?}");
                let got = super::custom::custom_pu_kinds(&def);
                assert!(!got.as_array().unwrap().iter().any(|k| only.contains(&k.as_str().unwrap())), "custom_pu_kinds({def}) = {got}");
                let got = super::rotations::pu_kinds(&def, &json!(others));
                assert!(!got.as_array().unwrap().iter().any(|k| only.contains(&k.as_str().unwrap())), "pu_kinds({def}) = {got}");
                checked += 4;
            }
        }
    }
    // (positive control: a map's own pool gives them)
    let def = json!({ "powerups": ["rocket", "spin"], "gravity": 10 });
    let pos = super::rules::powerups_for(&r_none, &def);
    let pos_off = super::rules::powerups_for(&json!({ "pu_rocket": 0 }), &def);
    let pos_pk = super::rotations::pu_kinds(&def, &json!(others));
    eprintln!("v13i map only: {checked} calls, none gives either; a map's own pool: rules {pos:?}, with pu_rocket 0 {pos_off:?}, public {pos_pk}");
    assert!(pos.contains(&"rocket") && pos.contains(&"spin"));
}

/// SNAPSHOT: the 0xba block's row as the predictor reads it back; a hidden (Invisible) ball's row cut with its ball
#[test]
fn v13i_snapshot_block() {
    let (mut room, i) = lab(10.0, None, false);
    let id = room.players[i].id;
    room.snapshot_body();
    let plain = room.body.len();
    room.give_powerup(i, PU_ROCKET);
    room.give_powerup(i, PU_SPIN);
    room.give_powerup(i, PU_ROCKET);
    step_keys(&mut room, &[(i, SPACE)]);
    room.snapshot_body();
    let b = room.body.clone();
    let w = room.sr_wire(i).unwrap();
    let row = [0xba, 4, 0, id, w[0], w[1], w[2]];
    let at = b.windows(7).position(|x| x == row);
    let cut = room.body_without(&[id]);
    let cut_has = cut.windows(4).any(|x| x == [0xba, 4, 0, id]);
    eprintln!("v13i snapshot: body {plain} -> {} bytes, row {row:?} at {at:?}; hidden: {} bytes, row left {cut_has}", b.len(), cut.len());
    assert!(at.is_some() && !cut_has);
    // (the predictor reads the row back to the same state)
    let lm = lab_map(10.0, None, false);
    let mut p = Pred::open(&lm, &base::game(&json!({ "map": lm, "isPrivate": true, "settings": { "bots": false } })));
    p.ball(id, 1);
    p.pw_sr(id, w[0] as u32, w[1] as u32, w[2] as u32);
    let pi = p.room.players.iter().position(|q| q.id == id).unwrap();
    let mut s = room.players[i].pw.sr;
    s.fuel = s.fuel.min(255);
    let mut q = p.room.players[pi].pw.sr;
    eprintln!("v13i snapshot: room dir {} predictor dir {} (chg {}: dir is read only while charging)", s.dir, q.dir, s.chg);
    if s.chg == 0 {
        q.dir = s.dir;
    }
    assert_eq!(q, s);
}

/// PERF: 500 brittle tiles and 16 balls against the same map with plain crumbling tiles: tick cost, snapshot size
#[test]
#[ignore]
fn v13i_perf_500() {
    let mk = |brittle: bool| -> Value {
        let (w, h) = (64usize, 44usize);
        let mut rows = vec!["#".repeat(w)];
        let mut traps = serde_json::Map::new();
        for y in 1..h - 1 {
            let mut r: Vec<char> = format!("#{}#", ".".repeat(w - 2)).chars().collect();
            if y % 4 == 0 && y <= 40 {
                for (x, c) in r.iter_mut().enumerate().take(57).skip(7) {
                    *c = '÷';
                    let mut o = json!({ "warn": 0.5, "off": 1.2, "single": true });
                    if brittle {
                        o["brittle"] = true.into();
                    }
                    traps.insert(format!("{x},{y}"), o);
                }
            }
            if y == 2 {
                r[2] = 'r';
                r[w - 3] = 'b';
            }
            rows.push(r.into_iter().collect());
        }
        rows.push("#".repeat(w));
        assert_eq!(traps.len(), 500);
        json!({ "id": "v13i-500", "name": "V13i 500", "author": "verifier", "mode": "ctf", "gravity": 11, "tiles": rows, "traps": traps })
    };
    let names: Vec<String> = (0..16).map(|k| format!("P{k}")).collect();
    let nm: Vec<&str> = names.iter().map(|s| s.as_str()).collect();
    let teams: Vec<u8> = (0..16).map(|k| 1 + (k % 2) as u8).collect();
    let mut res = vec![];
    for run in 0..6 {
        let brittle = run % 2 == 1;
        let m = mk(brittle);
        let mut room = room_teams(&m, &nm, &teams);
        for k in 0..16 {
            place(&mut room, k, 8.5 + 3.0 * k as f64, 3.4, 0.0, 0.0);
        }
        let (mut ns, mut bytes, mut snaps) = (0u128, 0usize, 0usize);
        let mut s = 12345u32;
        for t in 0..3600u32 {
            if t % 900 == 899 {
                for k in 0..16 {
                    place(&mut room, k, 8.5 + 3.0 * k as f64, 3.4, 0.0, 0.0);
                }
            }
            for k in 0..16 {
                s ^= s << 13;
                s ^= s >> 17;
                s ^= s << 5;
                room.players[k].keys = if t % 30 < 25 { [0, 4, 8, 1 | 8, 1 | 4][(s % 5) as usize] } else { room.players[k].keys };
            }
            let t0 = std::time::Instant::now();
            room.step();
            ns += t0.elapsed().as_nanos();
            if t % 2 == 0 {
                room.snapshot_body();
                bytes += room.body.len();
                snaps += 1;
            }
        }
        let gone = (0..room.traps.bodies.len()).filter(|&n| !room.sim.body(room.traps.bodies[n]).active).count();
        let r = (brittle, ns as f64 / 3600.0 / 1e3, bytes as f64 / snaps as f64, gone);
        eprintln!("v13i perf run {run}: brittle {} tick {:.1} us, snapshot {:.0} bytes, gone at end {}", r.0, r.1, r.2, r.3);
        res.push(r);
    }
}
